//! 管理同窗网页登录和独立的应用授权流程。
use crate::login_view::{self, LoginResult, CALLBACK};
use crate::web_feed::Reader;
use oauth2::{
    basic::BasicClient, AccessToken, AuthType, AuthUrl, AuthorizationCode, ClientId,
    CsrfToken, PkceCodeChallenge, RedirectUrl, Scope, TokenResponse, TokenUrl,
};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex as PendingMutex,
    },
    time::Duration,
};
use tauri::{ipc::Channel, State, Url, Window};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::{mpsc, watch, Mutex},
    time::timeout,
};

pub struct Login {
    pub access: AccessToken,
    pub account: Option<serde_json::Value>,
}

#[derive(Default)]
pub struct Session {
    pub current: Mutex<LoginState>,
    pub database: PendingMutex<crate::storage::Database>,
    pending: PendingMutex<Option<PendingLogin>>,
    reading: AtomicBool,
}

#[derive(Default)]
pub enum LoginState {
    #[default]
    SignedOut,
    Web(Arc<Reader>),
    Authorized(Login),
}

impl LoginState {
    /// 只把页面需要的登录类型交给 React。
    fn kind(&self) -> Option<&'static str> {
        match self {
            Self::SignedOut => None,
            Self::Web(_) => Some("web"),
            Self::Authorized(_) => Some("authorized"),
        }
    }
}

struct PendingLogin {
    cancel: watch::Sender<bool>,
    browser: mpsc::Sender<bool>,
}

impl Session {
    /// 账号切换时解除数据库绑定，旧连接由最后一个在途操作释放。
    pub fn reset_database(&self) {
        if let Ok(mut database) = self.database.lock() {
            *database = Default::default();
        }
    }

    /// 标记阅读页是否仍在屏外运行，窗口缩放时据此保持它不可见。
    pub fn set_reading(&self, reading: bool) {
        self.reading.store(reading, Ordering::Relaxed);
    }

    /// 供窗口事件同步查询，不参与登录状态的异步锁。
    pub fn is_reading(&self) -> bool {
        self.reading.load(Ordering::Relaxed)
    }

    /// 通知正在等待的登录任务收起子页面，清理完成前不允许再次打开。
    pub fn cancel_login(&self) {
        if let Ok(pending) = self.pending.lock() {
            if let Some(login) = pending.as_ref() {
                let _ = login.cancel.send(true);
            }
        }
    }
}

/// 在同一次登录中切换浏览器和应用内表单，不改动当前账号。
#[tauri::command]
pub fn switch_login(session: State<'_, Session>, browser: bool) -> Result<(), &'static str> {
    let pending = session.pending.lock().map_err(|_| "无法切换登录方式")?;
    let login = pending.as_ref().ok_or("登录已结束")?;
    login.browser.try_send(browser).map_err(|_| "正在切换登录方式")
}

/// 复用当前阅读页，冷启动时由原站点存储恢复首页，登录是否过期由页面确认。
#[tauri::command]
pub async fn connected(
    window: Window,
    resume_web: bool,
    session: State<'_, Session>,
) -> Result<Option<&'static str>, &'static str> {
    let mut current = session.current.lock().await;
    if resume_web && matches!(*current, LoginState::SignedOut) {
        let url = Url::parse("https://x.com/home").unwrap();
        let mut page = login_view::open(&window, url, None)?;
        session.reset_database();
        *current = LoginState::Web(Arc::new(Reader::new(page.finish_login()?)));
    }
    Ok(current.kind())
}

/// 返回登录入口时只取消本次等待。
#[tauri::command]
pub fn cancel_login(session: State<'_, Session>) {
    session.cancel_login();
}

/// 用户主动退出时清理专用登录存储，失败时保留退出入口。
#[tauri::command]
pub async fn disconnect(window: Window, session: State<'_, Session>) -> Result<(), &'static str> {
    let mut current = session.current.lock().await;
    if matches!(*current, LoginState::SignedOut) {
        return Ok(());
    }
    if matches!(*current, LoginState::Web(_)) {
        login_view::close_reader(&window)?;
    }
    login_view::clear_profile(&window).await?;
    session.reset_database();
    *current = LoginState::SignedOut;
    Ok(())
}

/// 只接收本次授权的本地回调，忽略错误地址和无关的浏览器请求。
async fn browser_callback(stream: &mut TcpStream, state: &str) -> Option<Result<String, &'static str>> {
    let mut reader = BufReader::new(stream.take(16384));
    let mut line = String::new();
    reader.read_line(&mut line).await.ok()?;
    let target = line.strip_prefix("GET ")?.split_whitespace().next()?;
    let query = target.strip_prefix("/oauth/callback?")?;
    let url = Url::parse(&format!("{CALLBACK}?{query}")).ok()?;
    let mut host = false;
    loop {
        line.clear();
        if reader.read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        if line == "\r\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("host") {
                host = value.trim() == "127.0.0.1:43827";
            }
        }
    }
    if !host {
        return None;
    }
    login_view::callback_code(&url, state)
}

/// 第三方登录从 X 官方授权页重新发起，浏览器完成后返回同一主窗口。
async fn browser_login(
    window: &Window,
    url: Url,
    state: &str,
    progress: &Channel<&'static str>,
) -> Result<String, &'static str> {
    let listener = TcpListener::bind("127.0.0.1:43827").await.map_err(|_| "无法接收登录结果，请稍后重试")?;
    webbrowser::open(url.as_str()).map_err(|_| "无法打开默认浏览器")?;
    let _ = progress.send("browser");
    loop {
        let (mut stream, _) = listener.accept().await.map_err(|_| "无法接收登录结果")?;
        let Ok(Some(code)) = timeout(Duration::from_secs(3), browser_callback(&mut stream, state)).await else {
            continue;
        };
        let reply = "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n请返回 XMan。可以关闭此标签页。";
        let _ = stream.write_all(reply.as_bytes()).await;
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return code;
    }
}

/// 无应用标识时仅提供 X 站点登录，有标识时用 PKCE 完成应用授权。
async fn authorize(
    client_id: String,
    mut browser: mpsc::Receiver<bool>,
    window: &Window,
    progress: Channel<&'static str>,
) -> Result<LoginState, &'static str> {
    if client_id.is_empty() {
        let url = Url::parse("https://x.com/i/flow/login").unwrap();
        let mut page = login_view::open(window, url, None)?;
        page.wait(&progress).await?;
        return Ok(LoginState::Web(Arc::new(Reader::new(page.finish_login()?))));
    }
    let client = BasicClient::new(ClientId::new(client_id))
        .set_auth_type(AuthType::RequestBody)
        .set_auth_uri(AuthUrl::new("https://x.com/i/oauth2/authorize".into()).unwrap())
        .set_token_uri(TokenUrl::new("https://api.x.com/2/oauth2/token".into()).unwrap())
        .set_redirect_uri(RedirectUrl::new(CALLBACK.into()).unwrap());
    let request = || {
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (url, state) = client.authorize_url(CsrfToken::new_random)
            .add_scope(Scope::new("tweet.read".into()))
            .add_scope(Scope::new("users.read".into()))
            .set_pkce_challenge(challenge)
            .url();
        (url, state, verifier)
    };
    let (url, state, embedded_verifier) = request();
    let mut page = login_view::open(window, url, Some(state.secret().clone()))?;
    let (code, verifier) = loop {
        tokio::select! {
            outcome = page.wait(&progress) => match outcome? {
                LoginResult::Code(code) => break (code, embedded_verifier),
                LoginResult::Home => return Err("X 未返回授权结果"),
            },
            mode = browser.recv() => match mode {
                Some(true) => {}
                Some(false) => continue,
                None => return Err("cancelled"),
            }
        }
        page.set_visible(false)?;
        let (url, state, browser_verifier) = request();
        let outcome = tokio::select! {
            biased;
            _ = browser.recv() => None,
            result = browser_login(window, url, state.secret(), &progress) => Some(result),
        };
        match outcome {
            Some(Ok(code)) => break (code, browser_verifier),
            Some(Err(reason)) => {
                let _ = progress.send("browser");
                let _ = progress.send(reason);
                browser.recv().await.ok_or("cancelled")?;
            }
            None => {}
        }
        page.set_visible(true)?;
        let _ = progress.send("ready");
    };
    drop(page);
    let _ = progress.send("confirming");
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build().map_err(|_| "无法初始化授权连接")?;
    let response = client.exchange_code(AuthorizationCode::new(code))
        .set_pkce_verifier(verifier)
        .request_async(&http).await
        .map_err(|_| "未能完成登录，请重新登录")?;
    Ok(LoginState::Authorized(Login { access: response.access_token().clone(), account: None }))
}

/// 同时只允许一次登录，取消或超时后销毁页面并丢弃未完成的授权。
#[tauri::command]
pub async fn connect(
    window: Window,
    client_id: String,
    progress: Channel<&'static str>,
    session: State<'_, Session>,
) -> Result<&'static str, &'static str> {
    if client_id.len() > 512 {
        return Err("当前版本无法完成 X 授权");
    }
    let (cancel, mut cancelled) = watch::channel(false);
    let (browser, mode) = mpsc::channel(1);
    {
        let mut pending = session.pending.lock().map_err(|_| "无法开始登录")?;
        if pending.is_some() {
            return Err("已有登录在进行中");
        }
        *pending = Some(PendingLogin { cancel, browser });
    }
    let outcome = tokio::select! {
        biased;
        _ = cancelled.changed() => Err("cancelled"),
        result = timeout(Duration::from_secs(300), authorize(client_id, mode, &window, progress)) => {
            result.unwrap_or(Err("登录已超时，请重试"))
        }
    };
    let mut current = session.current.lock().await;
    let mut pending = session.pending.lock().map_err(|_| "无法完成登录")?;
    pending.take();
    if *cancelled.borrow() {
        if matches!(outcome, Ok(LoginState::Web(_))) {
            login_view::close_reader(&window)?;
        }
        return Err("cancelled");
    }
    *current = outcome?;
    session.reset_database();
    current.kind().ok_or("登录已结束")
}

//! 管理主窗口内的 X 登录区域、第三方弹窗和登录后的阅读页面。
use crate::auth::Session;
use crate::login_chrome::LoginChrome;
use std::time::Duration;
use tauri::{
    ipc::Channel,
    webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent, PageLoadPayload, PermissionResponse},
    AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Url, Webview, WebviewBuilder,
    WebviewUrl, WebviewWindowBuilder, Window, WindowEvent, Wry,
};
use tokio::sync::{mpsc, watch};

const LABEL: &str = "x-login";
const POPUP: &str = "x-login-provider";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const PROFILE: [u8; 16] = *b"xman-login-store";
const ACTIONS_HEIGHT: f64 = if cfg!(target_os = "macos") { 0.0 } else { 32.0 };
pub const CALLBACK: &str = "http://127.0.0.1:43827/oauth/callback";

/// 区分网页到达首页与真正收到应用授权码。
pub enum LoginResult {
    Home,
    Code(String),
}

type LoginResponse = Result<LoginResult, &'static str>;

/// 登录页从窗口顶端开始，后台阅读页始终位于可视区外。
fn bounds(window: &Window, reading: bool) -> Result<Rect, &'static str> {
    let scale = window.scale_factor().map_err(|_| "无法获取窗口缩放比例")?;
    let size = window.inner_size().map_err(|_| "无法获取窗口大小")?.to_logical::<f64>(scale);
    let height = if reading { size.height } else { size.height - ACTIONS_HEIGHT };
    Ok(Rect {
        position: LogicalPosition::new(0.0, if reading { -size.height } else { 0.0 }).into(),
        size: LogicalSize::new(size.width.max(1.0), height.max(1.0)).into(),
    })
}

/// 窗口尺寸或屏幕缩放变化时，只调整存在的登录区域。
pub fn resize(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
        window.state::<Session>().cancel_login();
        return;
    }
    if !matches!(event, WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }) {
        return;
    }
    if let Some(view) = window.get_webview(LABEL) {
        let reading = window.state::<Session>().is_reading();
        if let Ok(rect) = bounds(window, reading) {
            let _ = view.set_bounds(rect);
        }
    }
}

/// 主界面整页重载时结束旧的等待，避免失去控制按钮的子页面残留。
pub fn reset_on_reload(view: &Webview, payload: &PageLoadPayload<'_>) {
    if view.label() == "main" && matches!(payload.event(), PageLoadEvent::Started) {
        view.state::<Session>().cancel_login();
    }
}

/// 仅重新加载当前登录页，不重建授权请求。
#[tauri::command]
pub async fn reload_login(window: Window) -> Result<(), &'static str> {
    if let Some(view) = window.get_webview(LABEL) {
        close_popup(window.app_handle());
        view.reload().map_err(|_| "无法重新加载登录页")?;
    }
    Ok(())
}

/// 忽略与本次授权无关的跳转，拒绝重复或缺失的回调参数。
pub(super) fn callback_code(url: &Url, state: &str) -> Option<Result<String, &'static str>> {
    if url.as_str().split_once('?')?.0 != CALLBACK || url.fragment().is_some() {
        return None;
    }
    let params = url.query_pairs().collect::<Vec<_>>();
    let mut states = params.iter().filter(|(key, _)| key == "state");
    if states.next()?.1 != state || states.next().is_some() {
        return None;
    }
    if params.iter().any(|(key, _)| key == "error") {
        return Some(Err("已取消 X 授权"));
    }
    let mut codes = params.iter().filter(|(key, _)| key == "code");
    let code = codes.next()?.1.to_string();
    if code.is_empty() || codes.next().is_some() {
        return None;
    }
    Some(Ok(code))
}

/// 网页首页只表示离开登录流程，不能作为客户端已授权的凭据。
pub fn reached_home(url: &Url) -> bool {
    on_x(url) && url.path().trim_end_matches('/') == "/home"
}

/// 只将校验通过的回调交给等待任务，避免把授权码传到本地网页。
fn handle_callback(url: &Url, state: Option<&str>, result: &mpsc::Sender<Result<String, &'static str>>) -> bool {
    let Some(code) = state.and_then(|expected| callback_code(url, expected)) else {
        return false;
    };
    let _ = result.try_send(code);
    true
}

/// 限定登录页来源，拒绝其他协议、端口和带账号信息的地址。
pub fn on_x(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some("x.com") && url.port().is_none()
        && url.username().is_empty() && url.password().is_none()
}

/// 仅允许登录服务的 HTTPS 页面参与网页发起的跳转。
fn provider_host(url: &Url) -> Option<&'static str> {
    if url.scheme() != "https" || url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    match url.host_str()? {
        "accounts.google.com" => Some("accounts.google.com"),
        "appleid.apple.com" => Some("appleid.apple.com"),
        "account.apple.com" => Some("account.apple.com"),
        _ => None,
    }
}

/// 记录被拒绝的导航来源，不输出登录路径、参数或验证码。
fn allow_login_navigation(url: &Url) -> bool {
    if url.as_str() == "about:blank" || on_x(url) || provider_host(url).is_some() {
        return true;
    }
    eprintln!("登录导航被拒绝：{}://{}", url.scheme(), url.host_str().unwrap_or_default());
    false
}

/// 为网页原本的 window.open 提供关联子窗口，保留浏览器管理的 opener。
fn open_popup(
    app: &AppHandle,
    target: &Url,
    features: NewWindowFeatures,
    state: Option<String>,
    result: mpsc::Sender<Result<String, &'static str>>,
) -> NewWindowResponse<Wry> {
    if result.is_closed() {
        return NewWindowResponse::Deny;
    }
    if provider_host(target).is_none() && target.as_str() != "about:blank" {
        eprintln!("登录弹窗被拒绝：{}://{}", target.scheme(), target.host_str().unwrap_or_default());
        return NewWindowResponse::Deny;
    }
    if let Some(existing) = app.get_webview_window(POPUP) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return NewWindowResponse::Deny;
    }
    let callback = result.clone();
    let builder = WebviewWindowBuilder::new(app, POPUP, WebviewUrl::External("about:blank".parse().unwrap()))
        .window_features(features)
        .title(provider_host(target).unwrap_or("登录"))
        .inner_size(500.0, 640.0)
        .center()
        .resizable(true)
        .devtools(false)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_navigation(move |url| {
            if handle_callback(url, state.as_deref(), &callback) {
                return false;
            }
            allow_login_navigation(url)
        })
        .on_page_load(|window, page| {
            if let Some(host) = provider_host(page.url()).or_else(|| on_x(page.url()).then_some("x.com")) {
                let _ = window.set_title(host);
            }
        });
    #[cfg(target_os = "windows")]
    let builder = builder.profile_identifier(PROFILE);
    match builder.build() {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => {
            let _ = result.try_send(Err("无法打开登录窗口，请重试"));
            NewWindowResponse::Deny
        }
    }
}

/// 原登录页退出或切换时，一并关闭它创建的登录窗口。
fn close_popup(app: &AppHandle) {
    if let Some(popup) = app.get_webview_window(POPUP) {
        let _ = popup.close();
    }
}

/// 退出或登录失效时释放原页面，避免下个账号沿用旧内容。
pub fn close_reader(window: &Window) -> Result<(), &'static str> {
    if let Some(view) = window.get_webview(LABEL) {
        view.close().map_err(|_| "无法关闭阅读页面")?;
    }
    window.state::<Session>().set_reading(false);
    Ok(())
}

/// 仅移除登录专用的浏览器配置，等待刚关闭的登录窗口释放占用。
#[cfg(any(target_os = "macos", target_os = "windows"))]
pub async fn clear_profile(window: &Window) -> Result<(), &'static str> {
    #[cfg(target_os = "macos")]
    if !objc2::available!(macos = 14.0) {
        return Ok(());
    }
    let app = window.app_handle();
    let profiles = app.fetch_profile_identifiers().await.map_err(|_| "无法检查登录存储")?;
    if !profiles.contains(&PROFILE) {
        return Ok(());
    }
    for delay in [0, 150, 400, 900] {
        tokio::time::sleep(Duration::from_millis(delay)).await;
        if app.remove_profile(PROFILE).await.is_ok() {
            return Ok(());
        }
    }
    Err("无法清除登录数据，请重试")
}

/// Linux 通过独立目录定位登录上下文，避免清除主页面的本地偏好。
#[cfg(target_os = "linux")]
pub async fn clear_profile(window: &Window) -> Result<(), &'static str> {
    let directory = window.path().app_local_data_dir().map_err(|_| "无法打开本地登录目录")?.join(LABEL);
    let builder = WebviewBuilder::new("x-login-clear", WebviewUrl::External("about:blank".parse().unwrap()))
        .data_directory(directory)
        .focused(false);
    let view = window.add_child(builder, LogicalPosition::new(-2.0, -2.0), LogicalSize::new(1.0, 1.0))
        .map_err(|_| "无法打开登录存储")?;
    let result = view.clear_all_browsing_data();
    let _ = view.close();
    result.map_err(|_| "无法清除登录数据，请重试")
}

/// 原生回调只写入队列，避免 WebView 析构期间同步访问主窗口。
pub struct LoginView {
    view: Webview,
    chrome: Option<LoginChrome>,
    loaded: watch::Receiver<bool>,
    response: mpsc::Receiver<Result<String, &'static str>>,
    authorization_url: Option<Url>,
    observed_home: bool,
    reading: bool,
}

impl Drop for LoginView {
    /// 关闭当前子页面，保留主窗口。
    fn drop(&mut self) {
        if self.reading {
            return;
        }
        close_popup(self.view.app_handle());
        let _ = self.view.close();
        if let Some(main) = self.view.get_webview("main") {
            let _ = main.set_focus();
        }
    }
}

/// 在同窗独立站点存储中加载官方页面，只有匹配的 OAuth 回调能返回授权码。
pub fn open(
    window: &Window,
    url: Url,
    state: Option<String>,
) -> Result<LoginView, &'static str> {
    let (result, response) = mpsc::channel(1);
    let (updates, loaded) = watch::channel(false);
    let popup_result = result.clone();
    let popup_state = state.clone();
    let authorization_url = state.as_ref().map(|_| url.clone());
    let app = window.app_handle().clone();
    let restoring = reached_home(&url);
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .devtools(false)
        .focused(!restoring)
        .on_new_window(move |target, features| {
            open_popup(&app, &target, features, popup_state.clone(), popup_result.clone())
        })
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_navigation(move |target| {
            if result.is_closed() {
                return on_x(target);
            }
            if handle_callback(target, state.as_deref(), &result) {
                return false;
            }
            allow_login_navigation(target)
        })
        .on_page_load(move |_, page| {
            let _ = updates.send(matches!(page.event(), PageLoadEvent::Finished));
        });
    #[cfg(target_os = "macos")]
    let builder = builder.profile_identifier(PROFILE)
        .incognito(!objc2::available!(macos = 14.0))
        .allow_link_preview(false);
    #[cfg(target_os = "windows")]
    let builder = builder.profile_identifier(PROFILE);
    #[cfg(target_os = "linux")]
    let builder = builder.data_directory(
        window.path().app_local_data_dir().map_err(|_| "无法打开本地登录目录")?.join(LABEL)
    );
    let chrome = if restoring {
        None
    } else {
        Some(LoginChrome::enter(window, authorization_url.is_some())?)
    };
    let rect = bounds(window, restoring)?;
    window.state::<Session>().set_reading(restoring);
    let view = window.add_child(builder, rect.position, rect.size).map_err(|_| {
        window.state::<Session>().set_reading(false);
        "无法打开 X 登录页，请重试"
    })?;
    if !restoring {
        let _ = view.set_focus();
    }
    Ok(LoginView { view, chrome, loaded, response, authorization_url, observed_home: false, reading: false })
}

impl LoginView {
    /// 将同一页面移到窗口外继续运行，保留可见页面状态并禁用后续登录弹窗。
    pub fn finish_login(&mut self) -> Result<Webview, &'static str> {
        let rect = bounds(&self.view.window(), true)?;
        self.view.state::<Session>().set_reading(true);
        if self.view.set_bounds(rect).is_err() {
            self.view.state::<Session>().set_reading(false);
            return Err("无法收起登录页");
        }
        close_popup(self.view.app_handle());
        self.response.close();
        self.chrome = None;
        self.reading = true;
        if let Some(main) = self.view.get_webview("main") {
            let _ = main.set_focus();
        }
        Ok(self.view.clone())
    }

    /// 切换系统授权时隐藏表单，返回后继续使用原来的页面。
    pub fn set_visible(&mut self, visible: bool) -> Result<(), &'static str> {
        if visible {
            self.chrome = Some(LoginChrome::enter(&self.view.window(), true)?);
            self.view.show().map_err(|_| "无法恢复登录页")?;
            let _ = self.view.set_focus();
            return Ok(());
        }
        self.view.hide().map_err(|_| "无法切换登录方式")?;
        self.chrome = None;
        close_popup(self.view.app_handle());
        if let Some(main) = self.view.get_webview("main") {
            let _ = main.set_focus();
        }
        Ok(())
    }

    /// 第三方登录可能先回到 X 首页，沿用本次请求继续授权一次，避免循环跳转。
    fn resume_authorization(&mut self) -> Result<bool, &'static str> {
        let Some(url) = self.authorization_url.take() else {
            return Ok(false);
        };
        self.observed_home = true;
        close_popup(self.view.app_handle());
        self.view.navigate(url).map_err(|_| "无法继续授权")?;
        Ok(true)
    }

    /// 优先处理授权回调；普通导航与单页路由都等页面加载完且首页地址稳定后再切换。
    pub async fn wait(&mut self, progress: &Channel<&'static str>) -> LoginResponse {
        let mut home_candidate = false;
        loop {
            let ready = *self.loaded.borrow();
            tokio::select! {
                biased;
                outcome = self.response.recv() => {
                    return outcome.ok_or("登录页已关闭")?.map(LoginResult::Code);
                },
                change = self.loaded.changed() => {
                    change.map_err(|_| "登录页已关闭")?;
                    home_candidate = false;
                    let phase = if *self.loaded.borrow_and_update() { "ready" } else { "loading" };
                    let _ = progress.send(phase);
                }
                _ = tokio::time::sleep(Duration::from_millis(250)), if ready => {
                    let Ok(url) = self.view.url() else {
                        home_candidate = false;
                        continue;
                    };
                    if !reached_home(&url) {
                        self.observed_home = false;
                        home_candidate = false;
                        continue;
                    }
                    if self.observed_home || self.loaded.has_changed().unwrap_or(true) {
                        continue;
                    }
                    if !home_candidate {
                        home_candidate = true;
                        continue;
                    }
                    if !self.resume_authorization()? {
                        return Ok(LoginResult::Home);
                    }
                }
            }
        }
    }
}

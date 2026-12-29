//! 只在主窗口展示登录表单时收起窗控，离开表单即恢复。
#[cfg(target_os = "macos")]
use crate::{auth, login_view};
#[cfg(target_os = "macos")]
use objc2_app_kit::{NSWindow, NSWindowButton};
#[cfg(target_os = "macos")]
use tauri::{menu::{MenuEvent, MenuItem, Submenu}, AppHandle, Manager, Wry};
use tauri::Window;

pub struct LoginChrome {
    window: Window,
    #[cfg(target_os = "macos")]
    menu: Submenu<Wry>,
}

/// 网页获得键盘焦点后，仍由系统菜单处理客户端操作。
#[cfg(target_os = "macos")]
pub fn handle_menu(app: &AppHandle, event: MenuEvent) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    if !window.is_focused().unwrap_or(false) {
        return;
    }
    match event.id().as_ref() {
        "login-cancel" => app.state::<auth::Session>().cancel_login(),
        "login-reload" => {
            tauri::async_runtime::spawn(login_view::reload_login(window));
        }
        "login-browser" => {
            let _ = auth::switch_login(app.state(), true);
        }
        _ => {}
    }
}

/// 在主线程切换红绿灯，保留透明标题栏的布局和原始位置。
#[cfg(target_os = "macos")]
fn hide_buttons(window: &Window, hidden: bool) -> tauri::Result<()> {
    let main = window.clone();
    window.run_on_main_thread(move || {
        let Ok(handle) = main.ns_window() else {
            return;
        };
        let native = unsafe { &*handle.cast::<NSWindow>() };
        for kind in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
            if let Some(button) = native.standardWindowButton(kind) {
                button.setHidden(hidden);
            }
        }
    })
}

impl LoginChrome {
    /// 将表单操作放入 macOS 菜单栏，不在网页上覆盖按钮。
    #[cfg(target_os = "macos")]
    pub fn enter(window: &Window, browser: bool) -> Result<Self, &'static str> {
        let app = window.app_handle();
        let bar = app.menu().ok_or("无法打开登录菜单")?;
        let menu = Submenu::new(app, "登录", true).map_err(|_| "无法打开登录菜单")?;
        let mut actions = vec![
            ("login-cancel", "取消登录", Some("Cmd+Period")),
            ("login-reload", "重新加载登录页", Some("Cmd+R")),
        ];
        if browser {
            actions.push(("login-browser", "在浏览器中继续登录", None));
        }
        for (id, label, shortcut) in actions {
            let item = MenuItem::with_id(app, id, label, true, shortcut).map_err(|_| "无法创建登录操作")?;
            menu.append(&item).map_err(|_| "无法添加登录操作")?;
        }
        bar.insert(&menu, 1).map_err(|_| "无法显示登录菜单")?;
        let chrome = Self { window: window.clone(), menu };
        hide_buttons(window, true).map_err(|_| "无法隐藏窗口按钮")?;
        Ok(chrome)
    }

    /// 其他平台在表单底部保留拖动和取消入口。
    #[cfg(not(target_os = "macos"))]
    pub fn enter(window: &Window, _browser: bool) -> Result<Self, &'static str> {
        window.set_decorations(false).map_err(|_| "无法隐藏标题栏")?;
        Ok(Self { window: window.clone() })
    }
}

impl Drop for LoginChrome {
    /// 退出、切换或取消任务时一并恢复主窗口。
    fn drop(&mut self) {
        #[cfg(target_os = "macos")]
        {
            let _ = hide_buttons(&self.window, false);
            if let Some(bar) = self.window.app_handle().menu() {
                let _ = bar.remove(&self.menu);
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = self.window.set_decorations(true);
    }
}

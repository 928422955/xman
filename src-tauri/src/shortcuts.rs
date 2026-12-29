//! 系统级窗口快捷键属于本机，不跟随登录账号切换。
use std::{fs, sync::Mutex};
use tauri::{AppHandle, Manager, State, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcut, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Default)]
pub struct WindowShortcut(Mutex<Option<Shortcut>>);

/// 已在前台时收起，后台、最小化或隐藏时恢复到原位置。
fn toggle(app: &AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
        && window.is_focused().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

/// 禁止单键及仅带 Shift 的组合占用正常输入。
fn parse(value: &str) -> Result<Shortcut, &'static str> {
    let shortcut = value.parse::<Shortcut>().map_err(|_| "不支持此组合键")?;
    if !shortcut.mods.intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER) {
        return Err("请加上修饰键");
    }
    Ok(shortcut)
}

/// 系统不支持全局快捷键或已被占用时，仍允许主窗口正常启动。
pub fn restore(app: &AppHandle) {
    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state == ShortcutState::Pressed {
                toggle(app);
            }
        }).build();
    if app.plugin(plugin).is_err() {
        return;
    }
    let Ok(directory) = app.path().app_config_dir() else {
        return;
    };
    let Ok(value) = fs::read_to_string(directory.join("toggle-window.txt")) else {
        return;
    };
    let Ok(shortcut) = parse(value.trim()) else {
        return;
    };
    if app.global_shortcut().register(shortcut).is_ok() {
        if let Ok(mut current) = app.state::<WindowShortcut>().0.lock() {
            *current = Some(shortcut);
        }
    }
}

/// 返回当前真正注册成功的快捷键。
#[tauri::command]
pub fn window_shortcut(state: State<'_, WindowShortcut>) -> Result<Option<String>, &'static str> {
    let current = state.0.lock().map_err(|_| "无法读取快捷键")?;
    Ok(current.as_ref().map(ToString::to_string))
}

/// 先注册新组合，注册失败时不移除旧组合；清除后下次启动不再注册。
#[tauri::command]
pub fn set_window_shortcut(
    app: AppHandle,
    state: State<'_, WindowShortcut>,
    value: Option<String>,
) -> Result<Option<String>, &'static str> {
    let manager = app.try_state::<GlobalShortcut<Wry>>().ok_or("当前桌面不支持全局快捷键")?;
    let mut current = state.0.lock().map_err(|_| "无法修改快捷键")?;
    let next = value.as_deref().map(parse).transpose()?;
    if next == *current && next.is_some() {
        return Ok(next.map(|shortcut| shortcut.to_string()));
    }
    let directory = app.path().app_config_dir().map_err(|_| "无法读取配置目录")?;
    fs::create_dir_all(&directory).map_err(|_| "无法创建配置目录")?;
    let file = directory.join("toggle-window.txt");
    if let Some(shortcut) = next {
        manager.register(shortcut).map_err(|_| "组合键不可用，请换一个")?;
    }
    let saved = next.map(|shortcut| shortcut.to_string());
    if fs::write(&file, saved.as_deref().unwrap_or_default()).is_err() {
        if let Some(shortcut) = next {
            let _ = manager.unregister(shortcut);
        }
        return Err("无法保存快捷键");
    }
    if let Some(previous) = *current {
        if manager.unregister(previous).is_err() {
            if let Some(shortcut) = next {
                let _ = manager.unregister(shortcut);
            }
            let _ = fs::write(file, previous.to_string());
            return Err("无法取消原快捷键");
        }
    }
    *current = next;
    Ok(saved)
}

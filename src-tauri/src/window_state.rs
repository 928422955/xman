//! 记录主窗口正常尺寸、位置和最大化状态，启动时恢复并避免窗口落到已断开的屏幕外。
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{
    App, AppHandle, LogicalPosition, LogicalSize, Manager, Window, WindowEvent,
};

const FILE: &str = "window.json";
const MIN_WIDTH: f64 = 420.0;
const MIN_HEIGHT: f64 = 520.0;
const MAX_SIZE: f64 = 10_000.0;
const DEBOUNCE: Duration = Duration::from_millis(420);

#[derive(Clone, Serialize, Deserialize)]
struct SavedWindow {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    maximized: bool,
}

#[derive(Default)]
pub struct WindowState {
    normal: Mutex<Option<SavedWindow>>,
    generation: AtomicU64,
    scheduled: AtomicBool,
}

/// 返回窗口状态文件位置，路径不可用时放弃本次读写。
fn state_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(FILE))
}

/// 只接受数值完整的历史状态，损坏文件按首次启动处理。
fn read(app: &AppHandle) -> Option<SavedWindow> {
    let raw = fs::read_to_string(state_path(app)?).ok()?;
    let saved: SavedWindow = serde_json::from_str(&raw).ok()?;
    if !saved.x.is_finite() || !saved.y.is_finite()
        || !saved.width.is_finite() || !saved.height.is_finite()
        || saved.width < MIN_WIDTH || saved.height < MIN_HEIGHT {
        return None;
    }
    Some(saved)
}

/// 写入最新窗口状态，目录或文件不可写时不影响当前界面。
fn write(app: &AppHandle, saved: &SavedWindow) {
    let Some(path) = state_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(raw) = serde_json::to_string(saved) {
        let _ = fs::write(path, raw);
    }
}

/// 把正常态窗口边界写入内存，最大化或最小化时仍保留恢复目标。
fn remember_normal(app: &AppHandle, saved: SavedWindow) {
    if let Ok(mut normal) = app.state::<WindowState>().normal.lock() {
        *normal = Some(saved);
    }
}

/// 读取当前正常态窗口边界，最大化、最小化或无法取得有效尺寸时返回空。
fn current_bounds(window: &Window) -> Option<SavedWindow> {
    if window.is_minimized().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        return None;
    }
    let scale = window.scale_factor().ok()?;
    let position = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    if !position.x.is_finite() || !position.y.is_finite()
        || !size.width.is_finite() || !size.height.is_finite() {
        return None;
    }
    Some(SavedWindow {
        x: position.x,
        y: position.y,
        width: size.width.clamp(MIN_WIDTH, MAX_SIZE),
        height: size.height.clamp(MIN_HEIGHT, MAX_SIZE),
        maximized: false,
    })
}

/// 窗口与任一显示器工作区保留足够重叠时，才认为保存的位置仍可使用。
fn visible(window: &Window) -> bool {
    let Ok(position) = window.outer_position() else {
        return false;
    };
    let Ok(size) = window.inner_size() else {
        return false;
    };
    let Ok(monitors) = window.available_monitors() else {
        return false;
    };
    let left = position.x;
    let top = position.y;
    let right = left.saturating_add(size.width as i32);
    let bottom = top.saturating_add(size.height as i32);
    monitors.iter().any(|monitor| {
        let area = monitor.work_area();
        let monitor_left = area.position.x;
        let monitor_top = area.position.y;
        let monitor_right = monitor_left.saturating_add(area.size.width as i32);
        let monitor_bottom = monitor_top.saturating_add(area.size.height as i32);
        let overlap_width = right.min(monitor_right) - left.max(monitor_left);
        let overlap_height = bottom.min(monitor_bottom) - top.max(monitor_top);
        overlap_width >= 80 && overlap_height >= 48
    })
}

/// 启动时应用上次窗口状态；位置已失效则居中，恢复正常窗口后再最大化。
pub fn restore(app: &mut App) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    if let Some(saved) = read(app.handle()) {
        let mut normal = SavedWindow {
            x: saved.x,
            y: saved.y,
            width: saved.width.clamp(MIN_WIDTH, MAX_SIZE),
            height: saved.height.clamp(MIN_HEIGHT, MAX_SIZE),
            maximized: false,
        };
        let _ = window.set_size(LogicalSize::new(normal.width, normal.height));
        let _ = window.set_position(LogicalPosition::new(normal.x, normal.y));
        if !visible(&window) {
            let _ = window.center();
            if let Some(bounds) = current_bounds(&window) {
                normal = bounds;
            }
        }
        remember_normal(app.handle(), normal);
        if saved.maximized {
            let _ = window.maximize();
        }
    } else if let Some(bounds) = current_bounds(&window) {
        remember_normal(app.handle(), bounds);
    }
    let _ = window.show();
}

/// 读取当前窗口边界和最大化状态并写入磁盘，无法取得边界时保留上次记录。
fn persist(window: &Window) {
    let state = window.state::<WindowState>();
    let maximized = window.is_maximized().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    let Ok(mut normal) = state.normal.lock() else {
        return;
    };
    if !minimized {
        if let Some(bounds) = current_bounds(window) {
            *normal = Some(bounds);
        }
    }
    let Some(mut saved) = normal.clone() else {
        return;
    };
    saved.maximized = maximized;
    write(window.app_handle(), &saved);
}

/// 把当前正常态边界和最大化标记同步写入磁盘。
fn save_now(window: &Window) {
    if window.label() != "main" {
        return;
    }
    persist(window);
}

/// 应用退出前立即落盘窗口状态，避免最后一次移动或缩放还在防抖等待中。
pub fn flush(app: &AppHandle) {
    if let Some(window) = app.get_window("main") {
        persist(&window);
    }
}

/// 连续移动或缩放时只保留最后一次变化，延迟落盘减少磁盘写入。
fn schedule_save(window: &Window) {
    let state = window.state::<WindowState>();
    state.generation.fetch_add(1, Ordering::Relaxed);
    if state.scheduled.swap(true, Ordering::AcqRel) {
        return;
    }
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let generation = window.state::<WindowState>().generation.load(Ordering::Acquire);
            tokio::time::sleep(DEBOUNCE).await;
            let state = window.state::<WindowState>();
            if state.generation.load(Ordering::Acquire) != generation {
                continue;
            }
            state.scheduled.store(false, Ordering::Release);
            save_now(&window);
            break;
        }
    });
}

/// 监听主窗口移动、缩放与关闭事件，及时记录可恢复的窗口状态。
pub fn track(window: &Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    match event {
        WindowEvent::CloseRequested { .. } => {
            window.state::<WindowState>().generation.fetch_add(1, Ordering::Relaxed);
            save_now(window);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
            schedule_save(window);
        }
        _ => {}
    }
}

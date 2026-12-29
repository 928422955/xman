//! 预热多媒体预览窗口池，主窗口打开图片或视频时立即复用待命窗口。
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};

const LABELS: [&str; 2] = ["media-0", "media-1"];
const MAX_ITEMS: usize = 8;
const MAX_ALT_CHARS: usize = 2000;
const MAX_DIMENSION: u32 = 8192;
const MAX_VIDEO_BYTES: usize = 256 * 1024 * 1024;
const DEFAULT_WIDTH: f64 = 860.0;
const DEFAULT_HEIGHT: f64 = 680.0;
const MIN_WIDTH: f64 = 480.0;
const MIN_HEIGHT: f64 = 360.0;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    #[serde(rename = "type")]
    kind: String,
    url: String,
    #[serde(default)]
    poster: Option<String>,
    #[serde(default)]
    alt: Option<String>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaPayload {
    token: u64,
    index: usize,
    items: Vec<MediaItem>,
}

#[derive(Clone, Copy)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Default)]
struct Slot {
    label: String,
    visible: bool,
    payload: Option<MediaPayload>,
    bounds: Option<Bounds>,
    last_used: u64,
}

struct PoolState {
    slots: Vec<Slot>,
    sequence: u64,
    token: u64,
}

/// 窗口池只保存待命窗口的状态和位置，真正的 WebView 常驻在应用中。
pub struct MediaPool {
    state: Mutex<PoolState>,
}

impl Default for MediaPool {
    fn default() -> Self {
        let slots = LABELS
            .iter()
            .map(|label| Slot { label: (*label).to_string(), ..Slot::default() })
            .collect();
        Self {
            state: Mutex::new(PoolState { slots, sequence: 0, token: 0 }),
        }
    }
}

/// 校验媒体地址只来自 X 的图片或视频域名，并区分图片与视频用途。
pub(crate) fn valid_source(value: &str, video: bool) -> bool {
    let Ok(url) = tauri::Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https" || url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (video, url.host_str()) {
        (true, Some("video.twimg.com")) => true,
        (false, Some("pbs.twimg.com")) => true,
        _ => false,
    }
}

/// 校验媒体列表的类型、地址和尺寸，拒绝非 X 来源或异常数量。
fn validate(items: &[MediaItem]) -> Result<(), &'static str> {
    if items.is_empty() || items.len() > MAX_ITEMS {
        return Err("媒体列表无效");
    }
    for item in items {
        let video = item.kind == "video" || item.kind == "animated_gif";
        if !video && item.kind != "photo" {
            return Err("媒体类型不支持");
        }
        if !valid_source(&item.url, video) {
            return Err("媒体地址无效");
        }
        if let Some(poster) = &item.poster {
            if !valid_source(poster, false) {
                return Err("媒体封面无效");
            }
        }
        if item.alt.as_ref().is_some_and(|alt| alt.chars().count() > MAX_ALT_CHARS) {
            return Err("媒体描述过长");
        }
        if item.width.is_some_and(|value| value > MAX_DIMENSION)
            || item.height.is_some_and(|value| value > MAX_DIMENSION)
        {
            return Err("媒体尺寸无效");
        }
    }
    Ok(())
}

/// 创建隐藏的媒体窗口，复用主界面的前端资源和液态玻璃样式。
fn create_window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("XMan")
        .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .visible(false)
        .focused(false)
        .resizable(true)
        .shadow(true)
        .theme(Some(tauri::Theme::Dark))
        .background_color(tauri::window::Color(10, 11, 13, 255));
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(14.0, 34.0));
    builder.build()
}

/// 在启动阶段预热所有待命窗口，后续打开图片和视频无需等待 WebView 初始化。
pub fn warm(app: &AppHandle) {
    for label in LABELS {
        if app.get_webview_window(label).is_some() {
            continue;
        }
        let _ = create_window(app, label);
    }
}

/// 判断媒体窗口上次的边界是否仍与任一显示器工作区保持足够重叠。
fn bounds_visible(window: &WebviewWindow, bounds: Bounds) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return false;
    };
    monitors.iter().any(|monitor| {
        let area = monitor.work_area();
        let right = bounds.x.saturating_add(bounds.width as i32);
        let bottom = bounds.y.saturating_add(bounds.height as i32);
        let monitor_right = area.position.x.saturating_add(area.size.width as i32);
        let monitor_bottom = area.position.y.saturating_add(area.size.height as i32);
        let overlap_width = right.min(monitor_right) - bounds.x.max(area.position.x);
        let overlap_height = bottom.min(monitor_bottom) - bounds.y.max(area.position.y);
        overlap_width >= 80 && overlap_height >= 48
    })
}

/// 以主窗口中心为基准计算媒体窗口尺寸，首次打开时限制在主窗口所在显示器内。
fn default_bounds(main: &Window, media: &WebviewWindow) -> Bounds {
    let fallback = Bounds {
        x: 80,
        y: 80,
        width: DEFAULT_WIDTH as u32,
        height: DEFAULT_HEIGHT as u32,
    };
    let Ok(main_position) = main.outer_position() else {
        return fallback;
    };
    let Ok(main_size) = main.inner_size() else {
        return fallback;
    };
    let center_x = main_position.x as f64 + main_size.width as f64 / 2.0;
    let center_y = main_position.y as f64 + main_size.height as f64 / 2.0;
    let monitor_area = media
        .available_monitors()
        .ok()
        .and_then(|monitors| {
            monitors
                .iter()
                .find(|monitor| {
                    let area = monitor.work_area();
                    center_x >= area.position.x as f64
                        && center_x <= (area.position.x as f64 + area.size.width as f64)
                        && center_y >= area.position.y as f64
                        && center_y <= (area.position.y as f64 + area.size.height as f64)
                })
                .map(|monitor| *monitor.work_area())
        })
        .or_else(|| media.current_monitor().ok().flatten().map(|monitor| *monitor.work_area()));
    let Some(area) = monitor_area else {
        return Bounds {
            x: (center_x - DEFAULT_WIDTH / 2.0).round() as i32,
            y: (center_y - DEFAULT_HEIGHT / 2.0).round() as i32,
            width: DEFAULT_WIDTH as u32,
            height: DEFAULT_HEIGHT as u32,
        };
    };
    let max_width = area.size.width as f64 * 0.9;
    let max_height = area.size.height as f64 * 0.9;
    let width = (main_size.width as f64 * 1.35).clamp(720.0, 1320.0).min(max_width);
    let height = (main_size.height as f64 * 1.25).clamp(520.0, 940.0).min(max_height);
    let min_x = area.position.x as f64;
    let min_y = area.position.y as f64;
    let max_x = (area.position.x as f64 + area.size.width as f64 - width).max(min_x);
    let max_y = (area.position.y as f64 + area.size.height as f64 - height).max(min_y);
    Bounds {
        x: (center_x - width / 2.0).clamp(min_x, max_x).round() as i32,
        y: (center_y - height / 2.0).clamp(min_y, max_y).round() as i32,
        width: width.round() as u32,
        height: height.round() as u32,
    }
}

/// 选择空闲窗口，全部占用时复用最久未使用的窗口。
fn pick(state: &PoolState) -> usize {
    if let Some(index) = state.slots.iter().position(|slot| !slot.visible) {
        return index;
    }
    state
        .slots
        .iter()
        .enumerate()
        .min_by_key(|(_, slot)| slot.last_used)
        .map(|(index, _)| index)
        .unwrap_or(0)
}

/// 调整媒体窗口的位置和尺寸，返回本次使用并记住的边界。
fn place(main: &Window, media: &WebviewWindow, saved: Option<Bounds>) -> Bounds {
    let bounds = match saved {
        Some(bounds) if bounds_visible(media, bounds) => bounds,
        _ => default_bounds(main, media),
    };
    let _ = media.set_size(PhysicalSize::new(bounds.width, bounds.height));
    let _ = media.set_position(PhysicalPosition::new(bounds.x, bounds.y));
    bounds
}

/// 记录当前边界后隐藏媒体窗口，并通知前端卸载视频和预览内容。
fn hide_and_reset(window: &WebviewWindow, pool: &MediaPool) {
    let label = window.label().to_string();
    let bounds = match (window.outer_position(), window.inner_size()) {
        (Ok(position), Ok(size)) => Some(Bounds {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
        }),
        _ => None,
    };
    if let Ok(mut state) = pool.state.lock() {
        if let Some(slot) = state.slots.iter_mut().find(|slot| slot.label == label) {
            slot.visible = false;
            slot.payload = None;
            if let Some(bounds) = bounds {
                slot.bounds = Some(bounds);
            }
        }
    }
    let _ = window.emit_to(EventTarget::webview_window(label.as_str()), "media:close", ());
    let _ = window.hide();
}

/// 主窗口点击图片或视频时复用待命窗口，立即展示对应媒体。
#[tauri::command]
pub fn media_open(
    window: Window,
    pool: State<'_, MediaPool>,
    index: usize,
    items: Vec<MediaItem>,
) -> Result<(), &'static str> {
    validate(&items)?;
    let index = index.min(items.len() - 1);
    let app = window.app_handle();
    let (slot_index, label, payload, saved) = {
        let mut state = pool.state.lock().map_err(|_| "多媒体窗口暂不可用")?;
        let slot_index = pick(&state);
        state.sequence = state.sequence.saturating_add(1);
        state.token = state.token.saturating_add(1);
        let token = state.token;
        let sequence = state.sequence;
        let slot = &mut state.slots[slot_index];
        slot.visible = true;
        slot.last_used = sequence;
        slot.payload = Some(MediaPayload { token, index, items });
        let payload = slot.payload.clone().ok_or("多媒体窗口暂不可用")?;
        (slot_index, slot.label.clone(), payload, slot.bounds)
    };
    let media = match app.get_webview_window(&label) {
        Some(window) => window,
        None => create_window(app, &label).map_err(|_| "多媒体窗口暂不可用")?,
    };
    let bounds = place(&window, &media, saved);
    if let Ok(mut state) = pool.state.lock() {
        state.slots[slot_index].bounds = Some(bounds);
    }
    let _ = media.show();
    let _ = media.unminimize();
    let _ = media.set_focus();
    let _ = media.emit_to(EventTarget::webview_window(label.as_str()), "media:open", &payload);
    Ok(())
}

/// 前端挂载时查询当前应显示的媒体，补上预热期间错过的事件。
#[tauri::command]
pub fn media_state(
    window: WebviewWindow,
    pool: State<'_, MediaPool>,
) -> Result<Option<MediaPayload>, &'static str> {
    let label = window.label();
    let state = pool.state.lock().map_err(|_| "多媒体窗口暂不可用")?;
    let slot = state
        .slots
        .iter()
        .find(|slot| slot.label == label)
        .ok_or("多媒体窗口不存在")?;
    if !slot.visible {
        return Ok(None);
    }
    Ok(slot.payload.clone())
}

/// 关闭当前媒体窗口，窗口隐藏后留在池中等待下一次复用。
#[tauri::command]
pub fn media_close(window: WebviewWindow, pool: State<'_, MediaPool>) -> Result<(), &'static str> {
    hide_and_reset(&window, &pool);
    Ok(())
}

/// 通过宿主网络栈读取受信任视频地址的原始字节，供媒体窗口生成 Blob 播放。
#[tauri::command]
pub async fn media_video(url: String) -> Result<tauri::ipc::Response, &'static str> {
    if !valid_source(&url, true) {
        return Err("视频地址无效");
    }
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "无法初始化视频请求")?;
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "视频下载失败")?;
    if !response.status().is_success() {
        return Err("视频下载失败");
    }
    if response
        .content_length()
        .is_some_and(|size| size > MAX_VIDEO_BYTES as u64)
    {
        return Err("视频过大");
    }
    let bytes = response.bytes().await.map_err(|_| "视频读取失败")?;
    if bytes.len() > MAX_VIDEO_BYTES {
        return Err("视频过大");
    }
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

/// 应用退出时销毁所有媒体窗口，避免隐藏窗口延长应用生命周期。
pub fn shutdown(app: &AppHandle) {
    let pool = app.state::<MediaPool>();
    if let Ok(mut state) = pool.state.lock() {
        for slot in &mut state.slots {
            slot.visible = false;
            slot.payload = None;
        }
    }
    for label in LABELS {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.destroy();
        }
    }
}

/// 监听主窗口退出和媒体窗口关闭请求，关闭媒体窗口时只收进池中。
pub fn track(window: &Window, event: &WindowEvent) {
    let label = window.label();
    if label == "main" {
        if let WindowEvent::CloseRequested { .. } = event {
            shutdown(window.app_handle());
        }
        return;
    }
    if !label.starts_with("media-") {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let app = window.app_handle();
        if let Some(webview) = app.get_webview_window(label) {
            let pool = app.state::<MediaPool>();
            hide_and_reset(&webview, &pool);
        }
    }
}

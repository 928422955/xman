#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod external;
mod login_chrome;
mod login_view;
mod media;
mod media_files;
mod resource;
mod shortcuts;
mod storage;
mod timeline;
mod translate;
mod updates;
mod web_feed;
mod window_state;
mod x_api;
mod x_parser;

/// 只有本地 React 页面可调用应用命令，登录页随原窗口调整尺寸。
fn main() {
    let main_commands: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        auth::connected,
        auth::connect,
        auth::cancel_login,
        auth::switch_login,
        auth::disconnect,
        storage::user_storage,
        shortcuts::window_shortcut,
        shortcuts::set_window_shortcut,
        login_view::reload_login,
        timeline::timeline,
        timeline::connections,
        timeline::react,
        timeline::compose,
        timeline::delete_post,
        timeline::pin_post,
        timeline::upload_media,
        timeline::relationship,
        timeline::remove_follower,
        timeline::update_profile,
        timeline::unread_notifications,
        timeline::mark_notifications_read,
        translate::translate,
        updates::check_update,
        updates::download_update,
        updates::install_update,
        media::media_open,
        media_files::media_image,
        media_files::save_media,
        external::open_external
    ];
    let media_commands: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
        media::media_state,
        media_files::media_image,
        media_files::save_media,
        media::media_close,
        media::media_video
    ];
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(shortcuts::WindowShortcut::default())
        .manage(auth::Session::default())
        .manage(window_state::WindowState::default())
        .manage(media::MediaPool::default())
        .manage(updates::PendingUpdate::default())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.on_menu_event(login_chrome::handle_menu);
            if updates::enabled(app.handle()) {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            window_state::restore(app);
            shortcuts::restore(app.handle());
            media::warm(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            login_view::resize(window, event);
            window_state::track(window, event);
            media::track(window, event);
        })
        .on_page_load(login_view::reset_on_reload)
        .invoke_handler(move |invoke| {
            let label = invoke.message.webview_ref().label().to_string();
            if label == "main" {
                return main_commands(invoke);
            }
            if label.starts_with("media-") {
                return media_commands(invoke);
            }
            false
        })
        .build(tauri::generate_context!())
        .expect("无法启动 XMan");
    app.run(|handle, event| {
        if let tauri::RunEvent::ExitRequested { .. } = event {
            media::shutdown(handle);
            window_state::flush(handle);
        }
    });
}

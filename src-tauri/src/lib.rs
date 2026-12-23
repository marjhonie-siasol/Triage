mod overlay;
mod storage;

use storage::RecorderState;
use tauri::{Emitter, Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(RecorderState::default())
        .on_window_event(|window, event| {
            let app = window.app_handle();
            if window.label() == overlay::PILL_LABEL {
                // Keep the statically pre-created recording pill alive if closed
                // directly while the main window is still open.
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if app.get_webview_window("main").is_some() {
                        api.prevent_close();
                        let was_open = overlay::overlays_open(app);
                        let _ = window.hide();
                        if was_open {
                            overlay::close_recording_overlays(app);
                            let _ = app.emit("triage://stop-recording", ());
                        }
                    }
                }
                return;
            }
            if window.label() != "main" {
                return;
            }
            match event {
                // Closing Triage mid-recording: tear the border down and save the video
                // first. A second close request goes through normally.
                WindowEvent::CloseRequested { api, .. } if overlay::overlays_open(app) => {
                    api.prevent_close();
                    overlay::close_recording_overlays(app);
                    let _ = app.emit("triage://stop-recording", ());
                }
                // Normal main-window close: destroy the hidden pre-created pill and
                // native Win32 border strips so the process exits cleanly.
                WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                    overlay::shutdown_recording_overlays(app);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            storage::start_session_recording,
            storage::append_recording_chunk,
            storage::finish_session_recording,
            storage::abort_session_recording,
            storage::list_sessions,
            storage::save_session,
            storage::delete_session,
            storage::export_ai_bundle,
            storage::open_in_explorer,
            overlay::start_recording_overlays,
            overlay::stop_recording_overlays,
            overlay::request_stop_recording,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Triage");
}

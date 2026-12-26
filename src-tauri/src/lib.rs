mod capture;
mod overlay;
mod storage;

use capture::NativeCaptureState;
use storage::RecorderState;
use tauri::{Emitter, Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(RecorderState::default())
        .manage(NativeCaptureState::default())
        .on_window_event(|window, event| {
            let app = window.app_handle();
            if window.label() == overlay::PILL_LABEL {
                // Keep the statically pre-created recording pill alive if closed
                // directly while the main window is still open.
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if app.get_webview_window("main").is_some() {
                        api.prevent_close();
                        let was_active =
                            overlay::overlays_open(app) || capture::is_native_recording_active(app);
                        let _ = window.hide();
                        if was_active {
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
                // First close mid-recording: tear overlays down and ask the recorder to stop
                // and save cleanly. A second close request forces teardown and exits cleanly.
                WindowEvent::CloseRequested { api, .. }
                    if (overlay::overlays_open(app) || capture::is_native_recording_active(app))
                        && capture::mark_close_stop_requested(app) =>
                {
                    api.prevent_close();
                    overlay::close_recording_overlays(app);
                    let _ = app.emit("triage://stop-recording", ());
                }
                // Normal or second main-window close: abort/join any active native capture
                // thread and destroy the pre-created pill and native Win32 border strips so
                // the process exits cleanly with zero lingering handles.
                WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                    capture::reset_close_stop_requested(app);
                    capture::shutdown_active_native_recording(app);
                    overlay::shutdown_recording_overlays(app);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            capture::list_capture_sources,
            capture::start_native_recording,
            capture::stop_native_recording,
            storage::start_session_recording,
            storage::append_recording_chunk,
            storage::finish_session_recording,
            storage::abort_session_recording,
            storage::list_sessions,
            storage::save_session,
            storage::delete_session,
            storage::open_videos_folder,
            overlay::start_recording_overlays,
            overlay::stop_recording_overlays,
            overlay::request_stop_recording,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Triage");
}

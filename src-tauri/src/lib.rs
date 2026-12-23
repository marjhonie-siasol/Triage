mod overlay;
mod storage;

use storage::RecorderState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(RecorderState::default())
        .invoke_handler(tauri::generate_handler![
            storage::start_session_recording,
            storage::append_recording_chunk,
            storage::finish_session_recording,
            storage::list_sessions,
            storage::save_session,
            storage::delete_session,
            storage::export_ai_bundle,
            storage::open_in_explorer,
            overlay::start_recording_overlays,
            overlay::stop_recording_overlays,
            overlay::request_stop_recording,
            overlay::request_drop_pin,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Triage");
}

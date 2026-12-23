use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

const BORDER_LABEL: &str = "border-overlay";
const PILL_LABEL: &str = "recording-pill";

#[tauri::command]
pub fn start_recording_overlays(app: AppHandle) -> Result<(), String> {
    // Clean up any stale overlay windows first
    close_overlay(&app, BORDER_LABEL);
    close_overlay(&app, PILL_LABEL);

    let monitor = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    let (x, y, width, height) = if let Some(m) = monitor {
        let scale = m.scale_factor();
        let pos = m.position();
        let size = m.size();
        (
            pos.x as f64 / scale,
            pos.y as f64 / scale,
            size.width as f64 / scale,
            size.height as f64 / scale,
        )
    } else {
        (0.0, 0.0, 1920.0, 1080.0)
    };

    // Full-screen transparent red border — click-through and excluded from screen capture
    let border = WebviewWindowBuilder::new(&app, BORDER_LABEL, WebviewUrl::App("index.html?view=border".into()))
        .title("Triage Recording Border")
        .position(x, y)
        .inner_size(width, height)
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .build()
        .map_err(|e| format!("Failed creating border overlay: {e}"))?;

    let _ = border.set_ignore_cursor_events(true);
    let _ = border.set_content_protected(true);

    // Compact floating pill near top-center — excluded from screen capture
    let pill_w = 276.0;
    let pill_h = 46.0;
    let pill_x = x + (width - pill_w) / 2.0;
    let pill_y = y + 18.0;

    let pill = WebviewWindowBuilder::new(&app, PILL_LABEL, WebviewUrl::App("index.html?view=pill".into()))
        .title("Triage Controls")
        .position(pill_x, pill_y)
        .inner_size(pill_w, pill_h)
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .build()
        .map_err(|e| format!("Failed creating recording pill: {e}"))?;

    let _ = pill.set_content_protected(true);

    // Register global F9 (pin) and F10 (stop) only while recording
    let pin_key = Shortcut::new(None, Code::F9);
    let stop_key = Shortcut::new(None, Code::F10);
    let _ = app.global_shortcut().on_shortcut(pin_key, |app_handle, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            let _ = app_handle.emit("triage://drop-pin", ());
        }
    });
    let _ = app.global_shortcut().on_shortcut(stop_key, |app_handle, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            let _ = app_handle.emit("triage://stop-recording", ());
        }
    });

    // Hide main window so user tests their app unobstructed
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }

    Ok(())
}

#[tauri::command]
pub fn stop_recording_overlays(app: AppHandle) -> Result<(), String> {
    let _ = app.global_shortcut().unregister_all();
    close_overlay(&app, BORDER_LABEL);
    close_overlay(&app, PILL_LABEL);

    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }

    Ok(())
}

#[tauri::command]
pub fn request_stop_recording(app: AppHandle) -> Result<(), String> {
    app.emit("triage://stop-recording", ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn request_drop_pin(app: AppHandle) -> Result<(), String> {
    app.emit("triage://drop-pin", ())
        .map_err(|e| e.to_string())
}

fn close_overlay(app: &AppHandle, label: &str) {
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.close();
    }
}

use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
};

/// Four thin solid strips along the monitor edges. The centre of the screen has no
/// overlay window at all, so nothing can trap clicks, keyboard focus, or Alt+Tab.
pub const EDGE_LABELS: [&str; 4] = ["rec-edge-top", "rec-edge-bottom", "rec-edge-left", "rec-edge-right"];
pub const PILL_LABEL: &str = "recording-pill";

/// Edge strip thickness in logical pixels.
const EDGE_THICKNESS: f64 = 4.0;
const EDGE_COLOR: Color = Color(0xFF, 0x65, 0x68, 0xFF);

/// WebView2 refuses to create webviews that share a profile but use different browser
/// arguments, so this MUST stay identical to `additionalBrowserArgs` of the `main`
/// window in `tauri.conf.json`. The flags keep the recorder webview running at full
/// speed while the main window is minimized or covered by the app being tested.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EdgeRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Physical-pixel rects for the top, bottom, left and right strips (in `EDGE_LABELS` order).
/// Top/bottom span the full width; left/right fill the gap between them so nothing overlaps.
pub fn edge_rects(x: i32, y: i32, width: u32, height: u32, thickness: u32) -> [EdgeRect; 4] {
    let t = thickness.min(width / 2).min(height / 2).max(1);
    let side_h = height.saturating_sub(t * 2).max(1);
    [
        EdgeRect { x, y, width, height: t },
        EdgeRect { x, y: y + height.saturating_sub(t) as i32, width, height: t },
        EdgeRect { x, y: y + t as i32, width: t, height: side_h },
        EdgeRect { x: x + width.saturating_sub(t) as i32, y: y + t as i32, width: t, height: side_h },
    ]
}

#[tauri::command]
pub fn start_recording_overlays(app: AppHandle) -> Result<(), String> {
    close_recording_overlays(&app);

    let monitor = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    let (pos, size, scale) = match monitor {
        Some(m) => (*m.position(), *m.size(), m.scale_factor()),
        None => (PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1080), 1.0),
    };

    let built = build_overlays(&app, pos, size, scale);
    if let Err(e) = built {
        close_recording_overlays(&app);
        return Err(e);
    }

    // Minimize (not hide) so the recorder webview stays visible to WebView2 and keeps
    // MediaRecorder running at full speed. Triage stays in the taskbar, so switching back
    // shows the live recording screen with a Stop button.
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.minimize();
    }

    Ok(())
}

fn build_overlays(
    app: &AppHandle,
    pos: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    scale: f64,
) -> Result<(), String> {
    let thickness = (EDGE_THICKNESS * scale).round().max(1.0) as u32;
    let rects = edge_rects(pos.x, pos.y, size.width, size.height, thickness);

    for (label, rect) in EDGE_LABELS.iter().zip(rects) {
        let strip = WebviewWindowBuilder::new(app, *label, WebviewUrl::App("index.html?view=edge".into()))
            .title("Triage recording border")
            .position(rect.x as f64 / scale, rect.y as f64 / scale)
            .inner_size(rect.width as f64 / scale, rect.height as f64 / scale)
            .transparent(false)
            .background_color(EDGE_COLOR)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .focused(false)
            .focusable(false)
            .additional_browser_args(BROWSER_ARGS)
            .build()
            .map_err(|e| format!("Failed creating recording border: {e}"))?;

        let _ = strip.set_ignore_cursor_events(true);
        let _ = strip.set_content_protected(true);
        // Snap to exact physical pixels so strips sit flush with the monitor edge.
        let _ = strip.set_position(PhysicalPosition::new(rect.x, rect.y));
        let _ = strip.set_size(PhysicalSize::new(rect.width, rect.height));
    }

    // Compact floating pill near top-center, excluded from screen capture.
    let width = size.width as f64 / scale;
    let pill_w = 196.0;
    let pill_h = 44.0;
    let pill_x = pos.x as f64 / scale + (width - pill_w) / 2.0;
    let pill_y = pos.y as f64 / scale + 18.0;

    let pill = WebviewWindowBuilder::new(app, PILL_LABEL, WebviewUrl::App("index.html?view=pill".into()))
        .title("Triage recording")
        .position(pill_x, pill_y)
        .inner_size(pill_w, pill_h)
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .additional_browser_args(BROWSER_ARGS)
        .build()
        .map_err(|e| format!("Failed creating recording pill: {e}"))?;

    let _ = pill.set_content_protected(true);
    Ok(())
}

#[tauri::command]
pub fn stop_recording_overlays(app: AppHandle) -> Result<(), String> {
    close_recording_overlays(&app);

    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }

    Ok(())
}

#[tauri::command]
pub fn request_stop_recording(app: AppHandle) -> Result<(), String> {
    app.emit("triage://stop-recording", ())
        .map_err(|e| e.to_string())
}

pub fn overlays_open(app: &AppHandle) -> bool {
    EDGE_LABELS
        .iter()
        .chain(std::iter::once(&PILL_LABEL))
        .any(|label| app.get_webview_window(label).is_some())
}

/// Closes all four edge strips and the recording pill (safe to call repeatedly).
pub fn close_recording_overlays(app: &AppHandle) {
    for label in EDGE_LABELS.iter().chain(std::iter::once(&PILL_LABEL)) {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edge_strips_hug_edges_and_leave_centre_empty() {
        let [top, bottom, left, right] = edge_rects(0, 0, 1920, 1080, 4);
        assert_eq!(top, EdgeRect { x: 0, y: 0, width: 1920, height: 4 });
        assert_eq!(bottom, EdgeRect { x: 0, y: 1076, width: 1920, height: 4 });
        assert_eq!(left, EdgeRect { x: 0, y: 4, width: 4, height: 1072 });
        assert_eq!(right, EdgeRect { x: 1916, y: 4, width: 4, height: 1072 });

        // A point in the middle of the screen is covered by no strip.
        let inside = |r: &EdgeRect, px: i32, py: i32| {
            px >= r.x && px < r.x + r.width as i32 && py >= r.y && py < r.y + r.height as i32
        };
        assert!(![top, bottom, left, right].iter().any(|r| inside(r, 960, 540)));
    }

    #[test]
    fn edge_strips_follow_offset_monitors() {
        let [top, bottom, left, right] = edge_rects(-2560, 120, 2560, 1440, 8);
        assert_eq!(top.x, -2560);
        assert_eq!(top.y, 120);
        assert_eq!(bottom.y, 120 + 1440 - 8);
        assert_eq!(left.x, -2560);
        assert_eq!(right.x, -8);
        assert_eq!(left.height, 1440 - 16);
    }
}

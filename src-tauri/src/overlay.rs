use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition};

/// Shared physical monitor bounds passed between native capture and recording overlays.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

/// Label of the statically pre-created floating recording pill window in `tauri.conf.json`.
pub const PILL_LABEL: &str = "recording-pill";

/// Edge strip thickness in logical pixels.
const EDGE_THICKNESS: f64 = 4.0;
const PILL_WIDTH: f64 = 248.0;
const PILL_HEIGHT: f64 = 44.0;
const PILL_TOP_MARGIN: f64 = 18.0;

/// Triage coral accent (`#FF6568`) for the 4 native border strips.
const CORAL_R: u8 = 0xFF;
const CORAL_G: u8 = 0x65;
const CORAL_B: u8 = 0x68;

/// Converts RGB bytes into a Win32 GDI `COLORREF` (`0x00BBGGRR`).
pub const fn rgb_to_colorref(r: u8, g: u8, b: u8) -> u32 {
    (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EdgeRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Physical-pixel rects for the top, bottom, left and right border strips.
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

/// Computes the physical top-center position of the pre-created recording pill on the active monitor.
pub fn pill_position(
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    scale: f64,
) -> PhysicalPosition<i32> {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let pill_w_phys = (PILL_WIDTH * scale).round() as i32;
    let top_margin_phys = (PILL_TOP_MARGIN * scale).round() as i32;
    let x = monitor_x + (monitor_width as i32 - pill_w_phys) / 2;
    let y = monitor_y + top_margin_phys;
    PhysicalPosition::new(x, y)
}

fn resolve_fallback_monitor_bounds(app: &AppHandle) -> MonitorBounds {
    let monitor = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    match monitor {
        Some(m) => {
            let pos = *m.position();
            let size = *m.size();
            MonitorBounds {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                scale_factor: m.scale_factor(),
            }
        }
        None => MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale_factor: 1.0,
        },
    }
}

/// Shows the native recording border and floating pill on the exact target monitor,
/// then minimizes the main window cleanly.
pub fn show_overlays_for_monitor(app: &AppHandle, bounds: MonitorBounds) -> Result<(), String> {
    close_recording_overlays(app);

    let scale = if bounds.scale_factor.is_finite() && bounds.scale_factor > 0.0 {
        bounds.scale_factor
    } else {
        1.0
    };
    let width = bounds.width.max(1);
    let height = bounds.height.max(1);

    let thickness = (EDGE_THICKNESS * scale).round().max(1.0) as u32;
    let rects = edge_rects(bounds.x, bounds.y, width, height, thickness);

    if let Err(err) = native_border::show(rects) {
        close_recording_overlays(app);
        return Err(err);
    }

    if let Some(pill) = app.get_webview_window(PILL_LABEL) {
        let pill_pos = pill_position(bounds.x, bounds.y, width, scale);
        let _ = pill.set_size(LogicalSize::new(PILL_WIDTH, PILL_HEIGHT));
        let _ = pill.set_position(pill_pos);
        if let Err(err) = pill.set_content_protected(true) {
            eprintln!("Warning: could not set recording pill content protection: {err}");
        }
        let _ = pill.set_always_on_top(true);
        if let Err(err) = pill.show() {
            close_recording_overlays(app);
            return Err(format!("Failed showing recording pill: {err}"));
        }
    } else {
        close_recording_overlays(app);
        return Err("Pre-created recording pill window is missing".to_string());
    }

    if let Some(main) = app.get_webview_window("main") {
        let _ = main.minimize();
    }

    Ok(())
}

/// Closes the recording overlays and restores/focuses the main window.
pub fn hide_overlays_and_restore_main(app: &AppHandle) {
    close_recording_overlays(app);

    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

#[tauri::command]
pub async fn start_recording_overlays(
    app: AppHandle,
    bounds: Option<MonitorBounds>,
) -> Result<(), String> {
    let target = bounds.unwrap_or_else(|| resolve_fallback_monitor_bounds(&app));
    show_overlays_for_monitor(&app, target)
}

#[tauri::command]
pub async fn stop_recording_overlays(app: AppHandle) -> Result<(), String> {
    hide_overlays_and_restore_main(&app);
    Ok(())
}

#[tauri::command]
pub fn request_stop_recording(app: AppHandle) -> Result<(), String> {
    app.emit("triage://stop-recording", ())
        .map_err(|e| e.to_string())
}

/// Returns `true` when recording overlays (native border strips or the pill) are actively shown.
pub fn overlays_open(app: &AppHandle) -> bool {
    let pill_visible = app
        .get_webview_window(PILL_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    native_border::is_active() || pill_visible
}

/// Destroys the 4 native border strips and hides the pre-created recording pill
/// (safe to call repeatedly; keeps the pill pre-created for future recordings).
pub fn close_recording_overlays(app: &AppHandle) {
    native_border::hide();
    if let Some(pill) = app.get_webview_window(PILL_LABEL) {
        let _ = pill.hide();
    }
}

/// Full teardown for app exit: shuts down the native border thread and destroys the
/// statically pre-created recording pill window so the process never lingers in the background.
pub fn shutdown_recording_overlays(app: &AppHandle) {
    native_border::shutdown();
    if let Some(pill) = app.get_webview_window(PILL_LABEL) {
        let _ = pill.destroy();
    }
}

#[cfg(windows)]
mod native_border {
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Mutex};
    use std::thread::{self, JoinHandle};

    use windows_sys::Win32::Foundation::{
        COLORREF, ERROR_CLASS_ALREADY_EXISTS, GetLastError, HWND, LPARAM, LRESULT, WPARAM,
    };
    use windows_sys::Win32::Graphics::Gdi::{CreateSolidBrush, DeleteObject, UpdateWindow};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        HTTRANSPARENT, HWND_MESSAGE, LWA_ALPHA, MA_NOACTIVATE, MSG, PostMessageW, PostQuitMessage,
        RegisterClassW, SetLayeredWindowAttributes, SetWindowDisplayAffinity, ShowWindow,
        SW_SHOWNOACTIVATE, TranslateMessage, UnregisterClassW, WDA_EXCLUDEFROMCAPTURE, WM_APP,
        WM_MOUSEACTIVATE, WM_NCHITTEST, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP, WS_VISIBLE,
    };

    use super::{rgb_to_colorref, CORAL_B, CORAL_G, CORAL_R, EdgeRect};

    const WM_APP_BORDER_CMD: u32 = WM_APP + 1;
    const CORAL_COLORREF: COLORREF = rgb_to_colorref(CORAL_R, CORAL_G, CORAL_B);
    const BORDER_STYLE: u32 = WS_POPUP | WS_VISIBLE;
    const BORDER_EX_STYLE: u32 =
        WS_EX_TOPMOST | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;

    static ACTIVE: AtomicBool = AtomicBool::new(false);
    static CONTROLLER: Mutex<Option<BorderController>> = Mutex::new(None);

    enum BorderCommand {
        Show([EdgeRect; 4], mpsc::SyncSender<Result<(), String>>),
        Hide(mpsc::SyncSender<()>),
        Shutdown,
    }

    struct BorderController {
        msg_hwnd: usize,
        cmd_tx: mpsc::Sender<BorderCommand>,
        thread: JoinHandle<()>,
    }

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe extern "system" fn strip_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_NCHITTEST => HTTRANSPARENT as LRESULT,
            WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    unsafe extern "system" fn ctrl_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    unsafe fn destroy_strips(strips: &mut Vec<HWND>) {
        for hwnd in strips.drain(..) {
            if !hwnd.is_null() {
                let _ = DestroyWindow(hwnd);
            }
        }
    }

    unsafe fn create_strips(
        hinstance: windows_sys::Win32::Foundation::HINSTANCE,
        strip_class: *const u16,
        rects: [EdgeRect; 4],
        strips: &mut Vec<HWND>,
    ) -> Result<(), String> {
        destroy_strips(strips);

        for rect in rects {
            let hwnd = CreateWindowExW(
                BORDER_EX_STYLE,
                strip_class,
                null(),
                BORDER_STYLE,
                rect.x,
                rect.y,
                rect.width as i32,
                rect.height as i32,
                null_mut(),
                null_mut(),
                hinstance,
                null(),
            );
            if hwnd.is_null() {
                let err = GetLastError();
                destroy_strips(strips);
                return Err(format!(
                    "Failed creating native Win32 border strip (error {err})"
                ));
            }
            strips.push(hwnd);
            // Exclude from screen capture before setting alpha so the strip never appears in recordings.
            let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
            let _ = SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = UpdateWindow(hwnd);
        }

        Ok(())
    }

    fn spawn_controller() -> Result<BorderController, String> {
        let (cmd_tx, cmd_rx) = mpsc::channel::<BorderCommand>();
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<usize, String>>(1);

        let thread = thread::Builder::new()
            .name("triage-native-border".to_string())
            .spawn(move || unsafe {
                let hinstance = GetModuleHandleW(null());
                let brush = CreateSolidBrush(CORAL_COLORREF);
                if brush.is_null() {
                    let _ = ready_tx.send(Err(format!(
                        "CreateSolidBrush failed (error {})",
                        GetLastError()
                    )));
                    return;
                }

                let strip_class = wide_null("TriageRecordingBorderStrip");
                let ctrl_class = wide_null("TriageRecordingBorderCtrl");

                let mut strip_wc: WNDCLASSW = std::mem::zeroed();
                strip_wc.lpfnWndProc = Some(strip_wnd_proc);
                strip_wc.hInstance = hinstance;
                strip_wc.hbrBackground = brush;
                strip_wc.lpszClassName = strip_class.as_ptr();
                if RegisterClassW(&strip_wc) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                    let err = GetLastError();
                    DeleteObject(brush as _);
                    let _ = ready_tx.send(Err(format!(
                        "RegisterClassW failed for border strip (error {err})"
                    )));
                    return;
                }

                let mut ctrl_wc: WNDCLASSW = std::mem::zeroed();
                ctrl_wc.lpfnWndProc = Some(ctrl_wnd_proc);
                ctrl_wc.hInstance = hinstance;
                ctrl_wc.lpszClassName = ctrl_class.as_ptr();
                if RegisterClassW(&ctrl_wc) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                    let err = GetLastError();
                    UnregisterClassW(strip_class.as_ptr(), hinstance);
                    DeleteObject(brush as _);
                    let _ = ready_tx.send(Err(format!(
                        "RegisterClassW failed for border controller (error {err})"
                    )));
                    return;
                }

                let msg_hwnd = CreateWindowExW(
                    0,
                    ctrl_class.as_ptr(),
                    null(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    null_mut(),
                    hinstance,
                    null(),
                );
                if msg_hwnd.is_null() {
                    let err = GetLastError();
                    UnregisterClassW(ctrl_class.as_ptr(), hinstance);
                    UnregisterClassW(strip_class.as_ptr(), hinstance);
                    DeleteObject(brush as _);
                    let _ = ready_tx.send(Err(format!(
                        "CreateWindowExW failed for border controller (error {err})"
                    )));
                    return;
                }

                if ready_tx.send(Ok(msg_hwnd as usize)).is_err() {
                    DestroyWindow(msg_hwnd);
                    UnregisterClassW(ctrl_class.as_ptr(), hinstance);
                    UnregisterClassW(strip_class.as_ptr(), hinstance);
                    DeleteObject(brush as _);
                    return;
                }

                let mut strips: Vec<HWND> = Vec::with_capacity(4);
                let mut msg: MSG = std::mem::zeroed();

                while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                    if msg.message == WM_APP_BORDER_CMD {
                        while let Ok(cmd) = cmd_rx.try_recv() {
                            match cmd {
                                BorderCommand::Show(rects, reply) => {
                                    let res = create_strips(
                                        hinstance,
                                        strip_class.as_ptr(),
                                        rects,
                                        &mut strips,
                                    );
                                    ACTIVE.store(res.is_ok(), Ordering::Release);
                                    let _ = reply.send(res);
                                }
                                BorderCommand::Hide(reply) => {
                                    destroy_strips(&mut strips);
                                    ACTIVE.store(false, Ordering::Release);
                                    let _ = reply.send(());
                                }
                                BorderCommand::Shutdown => {
                                    destroy_strips(&mut strips);
                                    ACTIVE.store(false, Ordering::Release);
                                    PostQuitMessage(0);
                                    break;
                                }
                            }
                        }
                        continue;
                    }
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                destroy_strips(&mut strips);
                ACTIVE.store(false, Ordering::Release);
                DestroyWindow(msg_hwnd);
                UnregisterClassW(ctrl_class.as_ptr(), hinstance);
                UnregisterClassW(strip_class.as_ptr(), hinstance);
                DeleteObject(brush as _);
            })
            .map_err(|e| format!("Failed spawning native border thread: {e}"))?;

        match ready_rx.recv() {
            Ok(Ok(msg_hwnd)) => Ok(BorderController {
                msg_hwnd,
                cmd_tx,
                thread,
            }),
            Ok(Err(err)) => {
                let _ = thread.join();
                Err(err)
            }
            Err(_) => {
                let _ = thread.join();
                Err("Native border thread exited before initialization".to_string())
            }
        }
    }

    pub fn show(rects: [EdgeRect; 4]) -> Result<(), String> {
        let mut guard = CONTROLLER.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            *guard = Some(spawn_controller()?);
        }

        let Some(ctrl) = guard.as_ref() else {
            return Err("Native border controller unavailable".to_string());
        };

        let (reply_tx, reply_rx) = mpsc::sync_channel::<Result<(), String>>(1);
        if ctrl.cmd_tx.send(BorderCommand::Show(rects, reply_tx)).is_err() {
            *guard = None;
            return Err("Native border thread is no longer running".to_string());
        }

        let posted = unsafe { PostMessageW(ctrl.msg_hwnd as HWND, WM_APP_BORDER_CMD, 0, 0) };
        if posted == 0 {
            *guard = None;
            return Err(format!(
                "PostMessageW failed for native border (error {})",
                unsafe { GetLastError() }
            ));
        }

        match reply_rx.recv() {
            Ok(res) => res,
            Err(_) => {
                *guard = None;
                Err("Native border thread stopped before showing strips".to_string())
            }
        }
    }

    pub fn hide() {
        let mut guard = CONTROLLER.lock().unwrap_or_else(|e| e.into_inner());
        let Some(ctrl) = guard.as_ref() else {
            ACTIVE.store(false, Ordering::Release);
            return;
        };

        let (reply_tx, reply_rx) = mpsc::sync_channel::<()>(1);
        if ctrl.cmd_tx.send(BorderCommand::Hide(reply_tx)).is_ok() {
            let posted = unsafe { PostMessageW(ctrl.msg_hwnd as HWND, WM_APP_BORDER_CMD, 0, 0) };
            if posted != 0 {
                let _ = reply_rx.recv();
                return;
            }
        }

        *guard = None;
        ACTIVE.store(false, Ordering::Release);
    }

    pub fn shutdown() {
        let ctrl = {
            let mut guard = CONTROLLER.lock().unwrap_or_else(|e| e.into_inner());
            guard.take()
        };

        if let Some(ctrl) = ctrl {
            let _ = ctrl.cmd_tx.send(BorderCommand::Shutdown);
            unsafe {
                let _ = PostMessageW(ctrl.msg_hwnd as HWND, WM_APP_BORDER_CMD, 0, 0);
            }
            let _ = ctrl.thread.join();
        }
        ACTIVE.store(false, Ordering::Release);
    }

    pub fn is_active() -> bool {
        ACTIVE.load(Ordering::Acquire)
    }
}

#[cfg(not(windows))]
mod native_border {
    use std::sync::atomic::{AtomicBool, Ordering};

    use super::EdgeRect;

    static ACTIVE: AtomicBool = AtomicBool::new(false);

    pub fn show(_rects: [EdgeRect; 4]) -> Result<(), String> {
        ACTIVE.store(true, Ordering::Release);
        Ok(())
    }

    pub fn hide() {
        ACTIVE.store(false, Ordering::Release);
    }

    pub fn shutdown() {
        ACTIVE.store(false, Ordering::Release);
    }

    pub fn is_active() -> bool {
        ACTIVE.load(Ordering::Acquire)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coral_colorref_uses_win32_bgr_byte_order() {
        // #FF6568 -> R=0xFF, G=0x65, B=0x68 -> BGR COLORREF 0x006865FF
        assert_eq!(rgb_to_colorref(0xFF, 0x65, 0x68), 0x0068_65FF);
        assert_eq!(rgb_to_colorref(0xFF, 0x00, 0x00), 0x0000_00FF);
        assert_eq!(rgb_to_colorref(0x00, 0xFF, 0x00), 0x0000_FF00);
        assert_eq!(rgb_to_colorref(0x00, 0x00, 0xFF), 0x00FF_0000);
    }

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

    #[test]
    fn native_border_geometry_has_positive_dims_full_coverage_and_zero_overlap() {
        let cases = [
            (0, 0, 1920, 1080, 4),
            (-1920, 0, 1920, 1080, 6),
            (0, 0, 3840, 2160, 8),
            (100, 50, 640, 480, 4),
        ];

        let rects_overlap = |a: &EdgeRect, b: &EdgeRect| {
            let ax2 = a.x + a.width as i32;
            let ay2 = a.y + a.height as i32;
            let bx2 = b.x + b.width as i32;
            let by2 = b.y + b.height as i32;
            a.x < bx2 && ax2 > b.x && a.y < by2 && ay2 > b.y
        };

        let contains = |r: &EdgeRect, px: i32, py: i32| {
            px >= r.x && px < r.x + r.width as i32 && py >= r.y && py < r.y + r.height as i32
        };

        for (mx, my, mw, mh, t) in cases {
            let strips = edge_rects(mx, my, mw, mh, t);
            // Every strip has strictly positive dimensions.
            for strip in &strips {
                assert!(strip.width > 0, "strip width must be positive: {strip:?}");
                assert!(strip.height > 0, "strip height must be positive: {strip:?}");
            }

            // No two strips overlap each other.
            for i in 0..strips.len() {
                for j in (i + 1)..strips.len() {
                    assert!(
                        !rects_overlap(&strips[i], &strips[j]),
                        "strips {i} and {j} overlap: {:?} vs {:?}",
                        strips[i],
                        strips[j]
                    );
                }
            }

            // Full perimeter coverage: all 4 outer corners and mid-edges are covered.
            let perimeter_points = [
                (mx, my),
                (mx + mw as i32 - 1, my),
                (mx, my + mh as i32 - 1),
                (mx + mw as i32 - 1, my + mh as i32 - 1),
                (mx + mw as i32 / 2, my),
                (mx + mw as i32 / 2, my + mh as i32 - 1),
                (mx, my + mh as i32 / 2),
                (mx + mw as i32 - 1, my + mh as i32 / 2),
            ];
            for (px, py) in perimeter_points {
                assert!(
                    strips.iter().any(|r| contains(r, px, py)),
                    "perimeter point ({px}, {py}) not covered for monitor ({mx},{my},{mw}x{mh})"
                );
            }

            // Center is completely uncovered.
            let cx = mx + mw as i32 / 2;
            let cy = my + mh as i32 / 2;
            assert!(
                !strips.iter().any(|r| contains(r, cx, cy)),
                "center ({cx}, {cy}) must not be covered"
            );
        }

        // Degenerate tiny monitor still clamps to positive non-zero strip dimensions.
        for strip in edge_rects(0, 0, 20, 20, 50) {
            assert!(strip.width > 0 && strip.height > 0);
        }
    }

    #[test]
    fn pill_position_centers_horizontally_across_scale_and_offsets() {
        // 1920x1080 @ 1.0x -> (1920 - 248) / 2 = 836, y = 18
        assert_eq!(pill_position(0, 0, 1920, 1.0), PhysicalPosition::new(836, 18));
        // 3840x2160 @ 1.5x -> pill_w_phys = 372, (3840 - 372) / 2 = 1734, y = 27
        assert_eq!(pill_position(0, 0, 3840, 1.5), PhysicalPosition::new(1734, 27));
        // Secondary offset monitor at (-2560, 120) width 2560 @ 2.0x -> pill_w_phys = 496, x = -2560 + 1032 = -1528, y = 156
        assert_eq!(
            pill_position(-2560, 120, 2560, 2.0),
            PhysicalPosition::new(-1528, 156)
        );
    }

    #[cfg(windows)]
    #[test]
    fn win32_capture_exclusion_constant_matches_wda_excludefromcapture() {
        assert_eq!(
            windows_sys::Win32::UI::WindowsAndMessaging::WDA_EXCLUDEFROMCAPTURE,
            0x0000_0011
        );
    }

    #[cfg(windows)]
    #[test]
    fn native_border_show_hide_restart_shutdown_lifecycle() {
        let rects = edge_rects(0, 0, 320, 240, 4);
        assert!(!native_border::is_active());

        native_border::show(rects).expect("first show should succeed");
        assert!(native_border::is_active());

        native_border::hide();
        assert!(!native_border::is_active());

        // Repeated start -> stop cycle reuses the Win32 message-loop thread cleanly.
        native_border::show(rects).expect("second show should succeed");
        assert!(native_border::is_active());

        native_border::shutdown();
        assert!(!native_border::is_active());

        // Idempotent teardown when already shut down.
        native_border::hide();
        native_border::shutdown();
        assert!(!native_border::is_active());
    }
}

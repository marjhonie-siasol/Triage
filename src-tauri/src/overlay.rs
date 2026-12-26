use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};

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

/// Logical glow band width (~12 logical px scaled by DPI) so the bezel stays sleek and unobtrusive.
const BEZEL_LOGICAL_BAND: f64 = 12.0;
const BEZEL_MIN_PHYS_BAND: u32 = 6;
const BEZEL_MAX_PHYS_BAND: u32 = 48;

/// Soft translucent peak opacity (~62%) at the outer screen edge so the bezel glows cleanly
/// without forming an opaque solid bar.
pub const BEZEL_MAX_ALPHA: u8 = 158;
const BEZEL_FALLOFF_EXPONENT: f64 = 1.6;

/// Logical dimensions and top offset of the floating recording pill (synced with `tauri*.conf.json`).
pub const PILL_WIDTH: f64 = 364.0;
pub const PILL_HEIGHT: f64 = 44.0;
const PILL_TOP_MARGIN: f64 = 18.0;

/// Triage coral accent (`#FF6568`) for the 4-side + corner faded bezel glow.
pub const CORAL_R: u8 = 0xFF;
pub const CORAL_G: u8 = 0x65;
pub const CORAL_B: u8 = 0x68;

/// Which side of the monitor perimeter a non-overlapping bezel band occupies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BandSide {
    Top,
    Bottom,
    Left,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EdgeRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Geometry and pixel falloff parameters for rendering the 4-band faded bezel glow.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BezelSpec {
    pub rects: [EdgeRect; 4],
    pub thickness: u32,
}

/// Normalizes a monitor DPI scale factor to a safe positive finite value.
pub fn sanitize_scale_factor(scale: f64) -> f64 {
    if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    }
}

/// Computes the physical bezel glow band thickness in pixels for a monitor's dimensions and DPI.
/// Scales cleanly across 1080p, 16:10, ultrawide, 4K, and tiny monitors without crowding or overlapping.
pub fn bezel_band_thickness(monitor_width: u32, monitor_height: u32, scale: f64) -> u32 {
    let scale = sanitize_scale_factor(scale);
    let scaled = (BEZEL_LOGICAL_BAND * scale)
        .round()
        .clamp(BEZEL_MIN_PHYS_BAND as f64, BEZEL_MAX_PHYS_BAND as f64) as u32;
    let w = monitor_width.max(1);
    let h = monitor_height.max(1);
    let max_half = if w >= 3 && h >= 3 {
        ((w - 1) / 2).min((h - 1) / 2)
    } else {
        (w / 2).min(h / 2)
    };
    if max_half == 0 {
        1
    } else {
        scaled.min(max_half).max(1)
    }
}

/// Physical-pixel rects for the top, bottom, left, and right bezel glow bands.
/// Top and bottom span the full monitor width (including all 4 corner squares); left and right
/// strictly fill the vertical span between them so ZERO pixels overlap across bands.
pub fn edge_rects(x: i32, y: i32, width: u32, height: u32, thickness: u32) -> [EdgeRect; 4] {
    let w = width.max(1);
    let h = height.max(1);
    let max_t = if w >= 3 && h >= 3 {
        ((w - 1) / 2).min((h - 1) / 2)
    } else {
        (w / 2).min(h / 2)
    };
    let t = thickness.min(max_t).max(1);
    let side_h = h.saturating_sub(t * 2).max(1);
    [
        EdgeRect {
            x,
            y,
            width: w,
            height: t,
        },
        EdgeRect {
            x,
            y: y + h.saturating_sub(t) as i32,
            width: w,
            height: t,
        },
        EdgeRect {
            x,
            y: y + t as i32,
            width: t,
            height: side_h,
        },
        EdgeRect {
            x: x + w.saturating_sub(t) as i32,
            y: y + t as i32,
            width: t,
            height: side_h,
        },
    ]
}

/// Builds the full `BezelSpec` for a target monitor's physical bounds and DPI scale.
pub fn bezel_spec_for_monitor(bounds: MonitorBounds) -> BezelSpec {
    let scale = sanitize_scale_factor(bounds.scale_factor);
    let width = bounds.width.max(1);
    let height = bounds.height.max(1);
    let thickness = bezel_band_thickness(width, height, scale);
    let rects = edge_rects(bounds.x, bounds.y, width, height, thickness);
    BezelSpec { rects, thickness }
}

/// Computes the alpha (`0..=BEZEL_MAX_ALPHA`) at `dist` physical pixels inward from the nearest
/// outer screen edge.
/// - `dist == 0`: soft translucent `BEZEL_MAX_ALPHA` (~62% opacity) at the outermost pixel
/// - `0 < dist < thickness - 1`: smooth, continuous monotonic falloff straight from the outer edge
/// - `dist >= thickness - 1` (for `thickness > 1`): strictly `0` (completely transparent)
pub fn bezel_alpha(dist: u32, thickness: u32) -> u8 {
    if thickness <= 1 {
        return if dist == 0 { BEZEL_MAX_ALPHA } else { 0 };
    }
    let last = thickness - 1;
    if dist >= last {
        return 0;
    }
    let u = (dist as f64 / last as f64).clamp(0.0, 1.0);
    let falloff = (1.0 - u).powf(BEZEL_FALLOFF_EXPONENT);
    (falloff * BEZEL_MAX_ALPHA as f64)
        .round()
        .clamp(0.0, BEZEL_MAX_ALPHA as f64) as u8
}

/// Encodes `(r, g, b, alpha)` into Win32 32-bit premultiplied BGRA byte order (`[B, G, R, A]`)
/// required by `UpdateLayeredWindow` with `AC_SRC_ALPHA`.
/// Guarantees premultiplied invariants `b <= a`, `g <= a`, and `r <= a`.
pub const fn premultiply_bgra(r: u8, g: u8, b: u8, alpha: u8) -> [u8; 4] {
    let a = alpha as u16;
    let b_pm = ((b as u16 * a + 127) / 255) as u8;
    let g_pm = ((g as u16 * a + 127) / 255) as u8;
    let r_pm = ((r as u16 * a + 127) / 255) as u8;
    [b_pm, g_pm, r_pm, alpha]
}

/// Computes the exact distance (in physical pixels) from a band-local pixel `(px, py)` to the
/// nearest outer edge of the monitor perimeter.
///
/// For Top and Bottom bands, the 4 corner regions evaluate `min(dx_outer, dy_outer)`, producing
/// pixel-for-pixel continuity where Top/Bottom meet Left/Right with ZERO corner overlap or seams.
pub const fn band_pixel_distance(
    side: BandSide,
    px: u32,
    py: u32,
    band_w: u32,
    band_h: u32,
) -> u32 {
    match side {
        BandSide::Top => {
            let right_dist = band_w.saturating_sub(1).saturating_sub(px);
            let dx = if px < right_dist { px } else { right_dist };
            if dx < py { dx } else { py }
        }
        BandSide::Bottom => {
            let right_dist = band_w.saturating_sub(1).saturating_sub(px);
            let dx = if px < right_dist { px } else { right_dist };
            let dy = band_h.saturating_sub(1).saturating_sub(py);
            if dx < dy { dx } else { dy }
        }
        BandSide::Left => px,
        BandSide::Right => band_w.saturating_sub(1).saturating_sub(px),
    }
}

/// Fills a top-down 32-bit premultiplied BGRA pixel buffer (`band_w * band_h * 4` bytes)
/// for a single bezel glow band.
pub fn fill_band_bgra(
    side: BandSide,
    band_w: u32,
    band_h: u32,
    thickness: u32,
    out: &mut [u8],
) {
    let t = thickness.max(1) as usize;
    let expected_len = (band_w as usize)
        .saturating_mul(band_h as usize)
        .saturating_mul(4);
    debug_assert!(out.len() >= expected_len);
    if out.len() < expected_len {
        return;
    }

    // Precompute 1D premultiplied BGRA lookup table indexed by outer-edge distance.
    let mut lut = [[0u8; 4]; BEZEL_MAX_PHYS_BAND as usize + 1];
    let lut_len = t.min(lut.len());
    for (d, slot) in lut.iter_mut().take(lut_len).enumerate() {
        let alpha = bezel_alpha(d as u32, thickness.max(1));
        *slot = premultiply_bgra(CORAL_R, CORAL_G, CORAL_B, alpha);
    }

    let mut offset = 0usize;
    for py in 0..band_h {
        for px in 0..band_w {
            let dist = band_pixel_distance(side, px, py, band_w, band_h) as usize;
            let pixel = if dist < lut_len {
                lut[dist]
            } else {
                let alpha = bezel_alpha(dist as u32, thickness.max(1));
                premultiply_bgra(CORAL_R, CORAL_G, CORAL_B, alpha)
            };
            out[offset..offset + 4].copy_from_slice(&pixel);
            offset += 4;
        }
    }
}

/// Allocates and renders a top-down 32-bit premultiplied BGRA buffer for a bezel glow band.
#[cfg(test)]
pub fn render_band_bgra(
    side: BandSide,
    band_w: u32,
    band_h: u32,
    thickness: u32,
) -> Vec<u8> {
    let mut buf = vec![0u8; (band_w as usize) * (band_h as usize) * 4];
    fill_band_bgra(side, band_w, band_h, thickness, &mut buf);
    buf
}

/// Computes the physical size of the floating recording pill on a monitor with `scale`.
pub fn pill_physical_size(scale: f64) -> PhysicalSize<u32> {
    let scale = sanitize_scale_factor(scale);
    PhysicalSize::new(
        (PILL_WIDTH * scale).round().max(1.0) as u32,
        (PILL_HEIGHT * scale).round().max(1.0) as u32,
    )
}

/// Computes the physical top-center position of the pre-created recording pill on the active monitor.
pub fn pill_position(
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    scale: f64,
) -> PhysicalPosition<i32> {
    let scale = sanitize_scale_factor(scale);
    let pill_w_phys = (PILL_WIDTH * scale).round() as i32;
    let top_margin_phys = (PILL_TOP_MARGIN * scale).round() as i32;
    let x = monitor_x + (monitor_width as i32 - pill_w_phys) / 2;
    let y = monitor_y + top_margin_phys;
    PhysicalPosition::new(x, y)
}

/// Applies capture exclusion to the floating recording pill window using both Tauri's
/// `set_content_protected(true)` and a direct Win32 `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)`
/// (`0x11`) call so neither the pill nor any black box ever appears in recorded video.
fn exclude_pill_from_capture(pill: &tauri::WebviewWindow) {
    if let Err(err) = pill.set_content_protected(true) {
        eprintln!("Warning: could not set recording pill content protection: {err}");
    }
    #[cfg(windows)]
    match pill.hwnd() {
        Ok(hwnd) => {
            let ok = unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::SetWindowDisplayAffinity(
                    hwnd.0 as windows_sys::Win32::Foundation::HWND,
                    windows_sys::Win32::UI::WindowsAndMessaging::WDA_EXCLUDEFROMCAPTURE,
                )
            };
            if ok == 0 {
                let err = unsafe { windows_sys::Win32::Foundation::GetLastError() };
                eprintln!(
                    "Warning: SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) failed on recording pill (error {err})"
                );
            }
        }
        Err(err) => {
            eprintln!("Warning: could not read recording pill HWND for capture exclusion: {err}");
        }
    }
}

/// Shows the 4-side + corner faded bezel glow and invisible floating pill on the exact target
/// monitor, then minimizes the main window cleanly.
pub fn show_overlays_for_monitor(app: &AppHandle, bounds: MonitorBounds) -> Result<(), String> {
    close_recording_overlays(app);

    let scale = sanitize_scale_factor(bounds.scale_factor);
    let width = bounds.width.max(1);
    let spec = bezel_spec_for_monitor(bounds);

    if let Err(err) = native_border::show(spec) {
        close_recording_overlays(app);
        return Err(err);
    }

    if let Some(pill) = app.get_webview_window(PILL_LABEL) {
        let pill_pos = pill_position(bounds.x, bounds.y, width, scale);
        let pill_size = pill_physical_size(scale);
        // Move to the target monitor first, set exact physical dimensions for its DPI,
        // and re-apply position so mixed-DPI secondary monitors stay pixel-centered.
        let _ = pill.set_position(pill_pos);
        let _ = pill.set_size(pill_size);
        let _ = pill.set_position(pill_pos);
        exclude_pill_from_capture(&pill);
        let _ = pill.set_always_on_top(true);
        if let Err(err) = pill.show() {
            close_recording_overlays(app);
            return Err(format!("Failed showing recording pill: {err}"));
        }
        // Re-assert capture exclusion after ShowWindow so DWM applies WDA_EXCLUDEFROMCAPTURE reliably.
        exclude_pill_from_capture(&pill);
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
pub fn request_stop_recording(app: AppHandle) -> Result<(), String> {
    app.emit("triage://stop-recording", ())
        .map_err(|e| e.to_string())
}

/// Returns `true` when recording overlays (native bezel glow or the pill) are actively shown.
pub fn overlays_open(app: &AppHandle) -> bool {
    let pill_visible = app
        .get_webview_window(PILL_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    native_border::is_active() || pill_visible
}

/// Destroys the 4 native bezel glow windows and hides the pre-created recording pill
/// (safe to call repeatedly; keeps the pill pre-created for future recordings).
pub fn close_recording_overlays(app: &AppHandle) {
    native_border::hide();
    if let Some(pill) = app.get_webview_window(PILL_LABEL) {
        let _ = pill.hide();
    }
}

/// Full teardown for app exit: shuts down the native bezel thread and destroys the
/// statically pre-created recording pill window so the process never lingers in the background.
pub fn shutdown_recording_overlays(app: &AppHandle) {
    native_border::shutdown();
    if let Some(pill) = app.get_webview_window(PILL_LABEL) {
        let _ = pill.destroy();
    }
}

#[cfg(windows)]
mod native_border {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Mutex};
    use std::thread::{self, JoinHandle};

    use windows_sys::Win32::Foundation::{
        ERROR_CLASS_ALREADY_EXISTS, GetLastError, HINSTANCE, HWND, LPARAM, LRESULT, POINT, SIZE,
        WPARAM,
    };
    use windows_sys::Win32::Graphics::Gdi::{
        AC_SRC_ALPHA, AC_SRC_OVER, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BLENDFUNCTION,
        CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC,
        HBITMAP, HDC, HGDIOBJ, ReleaseDC, SelectObject,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
        HTTRANSPARENT, HWND_MESSAGE, MA_NOACTIVATE, MSG, PostMessageW, PostQuitMessage,
        RegisterClassW, SetWindowDisplayAffinity, ShowWindow, SW_SHOWNOACTIVATE, TranslateMessage,
        ULW_ALPHA, UnregisterClassW, UpdateLayeredWindow, WDA_EXCLUDEFROMCAPTURE, WM_APP,
        WM_MOUSEACTIVATE, WM_NCHITTEST, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    };

    use super::{fill_band_bgra, BandSide, BezelSpec, EdgeRect};

    const WM_APP_BORDER_CMD: u32 = WM_APP + 1;
    // Create hidden (`WS_POPUP` without `WS_VISIBLE`) so capture exclusion and the layered alpha
    // surface are configured before `ShowWindow(hwnd, SW_SHOWNOACTIVATE)` reveals the band.
    const BORDER_STYLE: u32 = WS_POPUP;
    const BORDER_EX_STYLE: u32 =
        WS_EX_TOPMOST | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;

    const BAND_SIDES: [BandSide; 4] = [
        BandSide::Top,
        BandSide::Bottom,
        BandSide::Left,
        BandSide::Right,
    ];

    static ACTIVE: AtomicBool = AtomicBool::new(false);
    static CONTROLLER: Mutex<Option<BorderController>> = Mutex::new(None);

    enum BorderCommand {
        Show(BezelSpec, mpsc::SyncSender<Result<(), String>>),
        Hide(mpsc::SyncSender<()>),
        Shutdown,
    }

    struct BorderController {
        msg_hwnd: usize,
        cmd_tx: mpsc::Sender<BorderCommand>,
        thread: JoinHandle<()>,
    }

    /// RAII guard for the screen DC (`ReleaseDC` on drop).
    struct ScreenDcGuard(HDC);
    impl Drop for ScreenDcGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = ReleaseDC(null_mut(), self.0);
                }
            }
        }
    }

    /// RAII guard for a memory DC (`DeleteDC` on drop).
    struct MemDcGuard(HDC);
    impl Drop for MemDcGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = DeleteDC(self.0);
                }
            }
        }
    }

    /// RAII guard that re-selects the previous `HGDIOBJ` into `mem_dc` before deleting the DIB `HBITMAP`.
    struct SelectedBitmapGuard {
        mem_dc: HDC,
        old_obj: HGDIOBJ,
        hbmp: HBITMAP,
    }
    impl Drop for SelectedBitmapGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.mem_dc.is_null() && !self.old_obj.is_null() {
                    let _ = SelectObject(self.mem_dc, self.old_obj);
                }
                if !self.hbmp.is_null() {
                    let _ = DeleteObject(self.hbmp as _);
                }
            }
        }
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

    /// Renders a single premultiplied BGRA faded glow band into `hwnd` via `UpdateLayeredWindow`,
    /// releasing every GDI handle (`HBITMAP`, old `HGDIOBJ`, `mem_dc`, `screen_dc`) immediately.
    unsafe fn upload_layered_band(
        hwnd: HWND,
        side: BandSide,
        rect: EdgeRect,
        thickness: u32,
    ) -> Result<(), String> {
        let screen_dc = ScreenDcGuard(GetDC(null_mut()));
        if screen_dc.0.is_null() {
            return Err(format!("GetDC failed (error {})", GetLastError()));
        }

        let mem_dc = MemDcGuard(CreateCompatibleDC(screen_dc.0));
        if mem_dc.0.is_null() {
            return Err(format!(
                "CreateCompatibleDC failed (error {})",
                GetLastError()
            ));
        }

        let mut bmi: BITMAPINFO = std::mem::zeroed();
        bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bmi.bmiHeader.biWidth = rect.width as i32;
        // Negative height creates a top-down DIB so row 0 corresponds to the top of the band.
        bmi.bmiHeader.biHeight = -(rect.height as i32);
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB;

        let mut bits: *mut c_void = null_mut();
        let hbmp = CreateDIBSection(
            mem_dc.0,
            &bmi,
            DIB_RGB_COLORS,
            &mut bits,
            null_mut(),
            0,
        );
        if hbmp.is_null() || bits.is_null() {
            let err = GetLastError();
            if !hbmp.is_null() {
                let _ = DeleteObject(hbmp as _);
            }
            return Err(format!("CreateDIBSection failed (error {err})"));
        }

        let old_obj = SelectObject(mem_dc.0, hbmp as HGDIOBJ);
        let hgdi_error = usize::MAX as HGDIOBJ;
        if old_obj.is_null() || old_obj == hgdi_error {
            let err = GetLastError();
            let _ = DeleteObject(hbmp as _);
            return Err(format!("SelectObject failed (error {err})"));
        }
        // Guard guarantees old_obj is re-selected before hbmp is deleted, then mem_dc, then screen_dc.
        let _bitmap_guard = SelectedBitmapGuard {
            mem_dc: mem_dc.0,
            old_obj,
            hbmp,
        };

        let byte_len = (rect.width as usize)
            .checked_mul(rect.height as usize)
            .and_then(|px| px.checked_mul(4))
            .ok_or_else(|| "Bezel DIB dimensions overflowed usize".to_string())?;
        let slice = std::slice::from_raw_parts_mut(bits as *mut u8, byte_len);
        fill_band_bgra(side, rect.width, rect.height, thickness, slice);

        let dst_pt = POINT {
            x: rect.x,
            y: rect.y,
        };
        let size = SIZE {
            cx: rect.width as i32,
            cy: rect.height as i32,
        };
        let src_pt = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };

        let ok = UpdateLayeredWindow(
            hwnd,
            screen_dc.0,
            &dst_pt,
            &size,
            mem_dc.0,
            &src_pt,
            0,
            &blend,
            ULW_ALPHA,
        );
        if ok == 0 {
            return Err(format!(
                "UpdateLayeredWindow failed for {:?} bezel band (error {})",
                side,
                GetLastError()
            ));
        }

        Ok(())
    }

    unsafe fn create_strips(
        hinstance: HINSTANCE,
        strip_class: *const u16,
        spec: BezelSpec,
        strips: &mut Vec<HWND>,
    ) -> Result<(), String> {
        destroy_strips(strips);

        for (side, rect) in BAND_SIDES.into_iter().zip(spec.rects) {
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
                    "Failed creating native Win32 bezel window (error {err})"
                ));
            }
            strips.push(hwnd);
            // Exclude from screen capture before uploading the layered alpha surface so the glow
            // never appears in recorded frames.
            if SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) == 0 {
                let err = GetLastError();
                eprintln!(
                    "Warning: SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE) failed on {:?} bezel band (error {err})",
                    side
                );
            }
            if let Err(err) = upload_layered_band(hwnd, side, rect, spec.thickness) {
                destroy_strips(strips);
                return Err(err);
            }
            // Reveal only after capture exclusion and the premultiplied alpha bitmap are ready,
            // then re-assert WDA_EXCLUDEFROMCAPTURE so DWM preserves exclusion on visibility change.
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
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

                let strip_class = wide_null("TriageRecordingBezelBand");
                let ctrl_class = wide_null("TriageRecordingBorderCtrl");

                let mut strip_wc: WNDCLASSW = std::mem::zeroed();
                strip_wc.lpfnWndProc = Some(strip_wnd_proc);
                strip_wc.hInstance = hinstance;
                strip_wc.lpszClassName = strip_class.as_ptr();
                if RegisterClassW(&strip_wc) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                    let err = GetLastError();
                    let _ = ready_tx.send(Err(format!(
                        "RegisterClassW failed for bezel band (error {err})"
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
                    let _ = ready_tx.send(Err(format!(
                        "RegisterClassW failed for bezel controller (error {err})"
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
                    let _ = ready_tx.send(Err(format!(
                        "CreateWindowExW failed for bezel controller (error {err})"
                    )));
                    return;
                }

                if ready_tx.send(Ok(msg_hwnd as usize)).is_err() {
                    DestroyWindow(msg_hwnd);
                    UnregisterClassW(ctrl_class.as_ptr(), hinstance);
                    UnregisterClassW(strip_class.as_ptr(), hinstance);
                    return;
                }

                let mut strips: Vec<HWND> = Vec::with_capacity(4);
                let mut msg: MSG = std::mem::zeroed();

                while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                    if msg.message == WM_APP_BORDER_CMD {
                        while let Ok(cmd) = cmd_rx.try_recv() {
                            match cmd {
                                BorderCommand::Show(spec, reply) => {
                                    let res = create_strips(
                                        hinstance,
                                        strip_class.as_ptr(),
                                        spec,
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
            })
            .map_err(|e| format!("Failed spawning native bezel thread: {e}"))?;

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
                Err("Native bezel thread exited before initialization".to_string())
            }
        }
    }

    pub fn show(spec: BezelSpec) -> Result<(), String> {
        let mut guard = CONTROLLER.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            *guard = Some(spawn_controller()?);
        }

        let Some(ctrl) = guard.as_ref() else {
            return Err("Native bezel controller unavailable".to_string());
        };

        let (reply_tx, reply_rx) = mpsc::sync_channel::<Result<(), String>>(1);
        if ctrl.cmd_tx.send(BorderCommand::Show(spec, reply_tx)).is_err() {
            *guard = None;
            return Err("Native bezel thread is no longer running".to_string());
        }

        let posted = unsafe { PostMessageW(ctrl.msg_hwnd as HWND, WM_APP_BORDER_CMD, 0, 0) };
        if posted == 0 {
            *guard = None;
            return Err(format!(
                "PostMessageW failed for native bezel (error {})",
                unsafe { GetLastError() }
            ));
        }

        match reply_rx.recv() {
            Ok(res) => res,
            Err(_) => {
                *guard = None;
                Err("Native bezel thread stopped before showing glow bands".to_string())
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

    use super::BezelSpec;

    static ACTIVE: AtomicBool = AtomicBool::new(false);

    pub fn show(_spec: BezelSpec) -> Result<(), String> {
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
    fn premultiplied_bgra_respects_invariants_and_coral_hex() {
        // #FF6568 -> R=0xFF, G=0x65, B=0x68
        assert_eq!(
            premultiply_bgra(CORAL_R, CORAL_G, CORAL_B, 255),
            [CORAL_B, CORAL_G, CORAL_R, 255]
        );
        assert_eq!(
            premultiply_bgra(CORAL_R, CORAL_G, CORAL_B, 0),
            [0, 0, 0, 0]
        );

        for alpha in 0u8..=255 {
            let [b, g, r, a] = premultiply_bgra(CORAL_R, CORAL_G, CORAL_B, alpha);
            assert_eq!(a, alpha);
            assert!(b <= a, "premultiplied B ({b}) must be <= A ({a})");
            assert!(g <= a, "premultiplied G ({g}) must be <= A ({a})");
            assert!(r <= a, "premultiplied R ({r}) must be <= A ({a})");
            if alpha == 0 {
                assert_eq!([b, g, r, a], [0, 0, 0, 0]);
            }
        }
    }

    #[test]
    fn bezel_alpha_has_soft_translucent_peak_strict_monotonic_decay_and_zero_inner_edge() {
        assert!(
            (120..255).contains(&BEZEL_MAX_ALPHA),
            "BEZEL_MAX_ALPHA ({BEZEL_MAX_ALPHA}) must be softly translucent (120 <= peak < 255)"
        );

        // Degenerate 1px band still respects translucent peak and zero outside.
        assert_eq!(bezel_alpha(0, 1), BEZEL_MAX_ALPHA);
        assert_eq!(bezel_alpha(1, 1), 0);

        // Typical DPI band thicknesses decay strictly monotonically at every single pixel step.
        for thickness in [6u32, 12, 15, 18, 24, 36] {
            let peak = bezel_alpha(0, thickness);
            assert_eq!(peak, BEZEL_MAX_ALPHA);
            assert!(
                (120..255).contains(&peak),
                "outer peak {peak} must be softly translucent (t={thickness})"
            );

            // Inner boundary is strictly 0% transparent.
            assert_eq!(
                bezel_alpha(thickness - 1, thickness),
                0,
                "inner edge must be 0% transparent (t={thickness})"
            );
            assert_eq!(bezel_alpha(thickness + 5, thickness), 0);

            // Strict monotonic decay from dist = 0 right down to dist = thickness - 1.
            let mut prev = peak;
            for d in 1..thickness {
                let cur = bezel_alpha(d, thickness);
                assert!(
                    cur < prev,
                    "alpha must strictly decrease at d={d}: {cur} >= {prev} (t={thickness})"
                );
                prev = cur;
            }
        }

        // Across the entire supported range up to BEZEL_MAX_PHYS_BAND, falloff starts immediately
        // at dist = 1 and remains non-increasing down to 0 at thickness - 1.
        for thickness in 2..=BEZEL_MAX_PHYS_BAND {
            let peak = bezel_alpha(0, thickness);
            assert_eq!(peak, BEZEL_MAX_ALPHA);
            assert!(bezel_alpha(1, thickness) < peak);
            assert_eq!(bezel_alpha(thickness - 1, thickness), 0);
            let mut prev = peak;
            for d in 1..thickness {
                let cur = bezel_alpha(d, thickness);
                assert!(cur <= prev, "alpha increased at d={d} (t={thickness})");
                prev = cur;
            }
        }
    }

    #[test]
    fn four_side_bezel_bands_have_seamless_corner_continuity_and_zero_seams() {
        let width = 320u32;
        let height = 200u32;
        let thickness = 12u32;
        let [top_r, bot_r, left_r, right_r] = edge_rects(0, 0, width, height, thickness);

        let top = render_band_bgra(BandSide::Top, top_r.width, top_r.height, thickness);
        let bot = render_band_bgra(BandSide::Bottom, bot_r.width, bot_r.height, thickness);
        let left = render_band_bgra(BandSide::Left, left_r.width, left_r.height, thickness);
        let right = render_band_bgra(BandSide::Right, right_r.width, right_r.height, thickness);

        let px = |buf: &[u8], w: u32, x: u32, y: u32| -> [u8; 4] {
            let idx = ((y * w + x) * 4) as usize;
            [buf[idx], buf[idx + 1], buf[idx + 2], buf[idx + 3]]
        };

        // All 4 outer corners are softly translucent premultiplied coral-red (never opaque 255).
        let peak_coral = premultiply_bgra(CORAL_R, CORAL_G, CORAL_B, BEZEL_MAX_ALPHA);
        assert!(peak_coral[3] < 255 && peak_coral[3] >= 120);
        assert_eq!(px(&top, top_r.width, 0, 0), peak_coral);
        assert_eq!(px(&top, top_r.width, width - 1, 0), peak_coral);
        assert_eq!(px(&bot, bot_r.width, 0, thickness - 1), peak_coral);
        assert_eq!(px(&bot, bot_r.width, width - 1, thickness - 1), peak_coral);

        // Inner boundary facing screen center is completely transparent [0,0,0,0] on all 4 sides.
        assert_eq!(px(&top, top_r.width, width / 2, thickness - 1), [0, 0, 0, 0]);
        assert_eq!(px(&bot, bot_r.width, width / 2, 0), [0, 0, 0, 0]);
        assert_eq!(
            px(&left, left_r.width, thickness - 1, left_r.height / 2),
            [0, 0, 0, 0]
        );
        assert_eq!(px(&right, right_r.width, 0, right_r.height / 2), [0, 0, 0, 0]);

        // Exact pixel-for-pixel continuity across all 4 corner seams (Top<->Left, Top<->Right,
        // Bottom<->Left, Bottom<->Right) with zero jumps and zero overlap.
        for k in 0..thickness {
            // Top-Left seam: last row of Top (y = t-1, x = k) == first row of Left (y = 0, x = k)
            assert_eq!(
                px(&top, top_r.width, k, thickness - 1),
                px(&left, left_r.width, k, 0),
                "top-left seam mismatch at k={k}"
            );
            // Top-Right seam: last row of Top (y = t-1, x = W-t+k) == first row of Right (y = 0, x = k)
            assert_eq!(
                px(&top, top_r.width, width - thickness + k, thickness - 1),
                px(&right, right_r.width, k, 0),
                "top-right seam mismatch at k={k}"
            );
            // Bottom-Left seam: first row of Bottom (y = 0, x = k) == last row of Left (y = h-1, x = k)
            assert_eq!(
                px(&bot, bot_r.width, k, 0),
                px(&left, left_r.width, k, left_r.height - 1),
                "bottom-left seam mismatch at k={k}"
            );
            // Bottom-Right seam: first row of Bottom (y = 0, x = W-t+k) == last row of Right (y = h-1, x = k)
            assert_eq!(
                px(&bot, bot_r.width, width - thickness + k, 0),
                px(&right, right_r.width, k, right_r.height - 1),
                "bottom-right seam mismatch at k={k}"
            );
        }

        // Verify premultiplied invariants and translucent ceiling across every rendered pixel.
        for buf in [&top, &bot, &left, &right] {
            for chunk in buf.chunks_exact(4) {
                let [b, g, r, a] = [chunk[0], chunk[1], chunk[2], chunk[3]];
                assert!(b <= a && g <= a && r <= a);
                assert!(a <= BEZEL_MAX_ALPHA);
            }
        }
    }

    #[test]
    fn bezel_and_pill_geometry_handles_multi_monitor_aspect_ratios_offsets_and_dpi() {
        let monitors = [
            // 16:9 primary 1080p @ 1.0x
            MonitorBounds {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
            },
            // 16:10 laptop @ 1.25x
            MonitorBounds {
                x: 0,
                y: 0,
                width: 2560,
                height: 1600,
                scale_factor: 1.25,
            },
            // 21:9 ultrawide @ 1.0x positioned right of primary
            MonitorBounds {
                x: 1920,
                y: -180,
                width: 3440,
                height: 1440,
                scale_factor: 1.0,
            },
            // 4K secondary @ 2.0x positioned at negative coordinates
            MonitorBounds {
                x: -3840,
                y: -240,
                width: 3840,
                height: 2160,
                scale_factor: 2.0,
            },
            // 4K @ 1.5x
            MonitorBounds {
                x: 0,
                y: 0,
                width: 3840,
                height: 2160,
                scale_factor: 1.5,
            },
            // Tiny degenerate display
            MonitorBounds {
                x: 100,
                y: 50,
                width: 20,
                height: 20,
                scale_factor: 2.0,
            },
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

        for m in monitors {
            let spec = bezel_spec_for_monitor(m);
            assert!(spec.thickness >= 1 && spec.thickness <= BEZEL_MAX_PHYS_BAND);

            // Positive dims & zero overlap across all 4 bands.
            for (i, band) in spec.rects.iter().enumerate() {
                assert!(band.width > 0 && band.height > 0);
                for other in &spec.rects[(i + 1)..] {
                    assert!(
                        !rects_overlap(band, other),
                        "bands overlapped on monitor {m:?}: {band:?} vs {other:?}"
                    );
                }
            }

            // Full perimeter coverage (4 outer corners + 4 mid-edges) and empty center.
            let perimeter = [
                (m.x, m.y),
                (m.x + m.width as i32 - 1, m.y),
                (m.x, m.y + m.height as i32 - 1),
                (m.x + m.width as i32 - 1, m.y + m.height as i32 - 1),
                (m.x + m.width as i32 / 2, m.y),
                (m.x + m.width as i32 / 2, m.y + m.height as i32 - 1),
                (m.x, m.y + m.height as i32 / 2),
                (m.x + m.width as i32 - 1, m.y + m.height as i32 / 2),
            ];
            for (px, py) in perimeter {
                assert!(
                    spec.rects.iter().any(|r| contains(r, px, py)),
                    "perimeter point ({px},{py}) uncovered on {m:?}"
                );
            }
            let cx = m.x + m.width as i32 / 2;
            let cy = m.y + m.height as i32 / 2;
            assert!(!spec.rects.iter().any(|r| contains(r, cx, cy)));

            // Pill stays horizontally centered on the target monitor.
            let pill_pos = pill_position(m.x, m.y, m.width, m.scale_factor);
            let pill_size = pill_physical_size(m.scale_factor);
            if m.width >= pill_size.width {
                assert!(pill_pos.x >= m.x);
                assert!(pill_pos.x + pill_size.width as i32 <= m.x + m.width as i32);
            }
            assert_eq!(
                pill_pos.y,
                m.y + (PILL_TOP_MARGIN * sanitize_scale_factor(m.scale_factor)).round() as i32
            );
        }
    }

    #[test]
    fn pill_position_centers_horizontally_across_scale_and_offsets() {
        // 1920x1080 @ 1.0x -> pill_w_phys = 364, (1920 - 364) / 2 = 778, y = 18
        assert_eq!(
            pill_position(0, 0, 1920, 1.0),
            PhysicalPosition::new(778, 18)
        );
        // 3840x2160 @ 1.5x -> pill_w_phys = 546, (3840 - 546) / 2 = 1647, y = 27
        assert_eq!(
            pill_position(0, 0, 3840, 1.5),
            PhysicalPosition::new(1647, 27)
        );
        // Secondary offset monitor at (-2560, 120) width 2560 @ 2.0x -> pill_w_phys = 728, x = -2560 + 916 = -1644, y = 156
        assert_eq!(
            pill_position(-2560, 120, 2560, 2.0),
            PhysicalPosition::new(-1644, 156)
        );
        // Ultrawide 3440x1440 @ 1.0x -> (3440 - 364) / 2 = 1538, y = 18
        assert_eq!(
            pill_position(1920, 0, 3440, 1.0),
            PhysicalPosition::new(1920 + 1538, 18)
        );
    }

    #[test]
    fn pill_dimensions_stay_synced_with_tauri_configs() {
        for (name, raw) in [
            ("tauri.conf.json", include_str!("../tauri.conf.json")),
            ("tauri.dev.conf.json", include_str!("../tauri.dev.conf.json")),
        ] {
            let parsed: serde_json::Value =
                serde_json::from_str(raw).unwrap_or_else(|e| panic!("parse {name}: {e}"));
            let windows = parsed["app"]["windows"]
                .as_array()
                .unwrap_or_else(|| panic!("{name} missing app.windows"));
            let pill = windows
                .iter()
                .find(|w| w["label"].as_str() == Some(PILL_LABEL))
                .unwrap_or_else(|| panic!("{name} missing {PILL_LABEL} window"));
            assert_eq!(
                pill["width"].as_f64(),
                Some(PILL_WIDTH),
                "{name} pill width out of sync with overlay::PILL_WIDTH"
            );
            assert_eq!(
                pill["height"].as_f64(),
                Some(PILL_HEIGHT),
                "{name} pill height out of sync with overlay::PILL_HEIGHT"
            );
        }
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
        let spec = bezel_spec_for_monitor(MonitorBounds {
            x: 0,
            y: 0,
            width: 320,
            height: 240,
            scale_factor: 1.0,
        });
        assert!(!native_border::is_active());

        native_border::show(spec).expect("first show should succeed");
        assert!(native_border::is_active());

        native_border::hide();
        assert!(!native_border::is_active());

        // Repeated start -> stop cycle reuses the Win32 message-loop thread cleanly.
        native_border::show(spec).expect("second show should succeed");
        assert!(native_border::is_active());

        native_border::shutdown();
        assert!(!native_border::is_active());

        // Idempotent teardown when already shut down.
        native_border::hide();
        native_border::shutdown();
        assert!(!native_border::is_active());
    }
}

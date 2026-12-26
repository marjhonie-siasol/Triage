use serde::{Deserialize, Serialize};

use crate::overlay::MonitorBounds;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaptureMonitor {
    pub id: String,
    pub name: String,
    pub is_primary: bool,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaptureWindow {
    pub id: String,
    pub title: String,
    pub app_name: String,
    pub monitor_x: i32,
    pub monitor_y: i32,
    pub monitor_width: u32,
    pub monitor_height: u32,
    pub monitor_scale_factor: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSources {
    pub monitors: Vec<CaptureMonitor>,
    pub windows: Vec<CaptureWindow>,
}

/// Platform handle and target monitor geometry for starting a native capture.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ResolvedHandle {
    Monitor(isize),
    Window(isize),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedCaptureTarget {
    pub handle: ResolvedHandle,
    pub monitor_bounds: MonitorBounds,
}

/// Shell desktop and taskbar window classes excluded from the user-facing window picker.
const EXCLUDED_WINDOW_CLASSES: &[&str] = &[
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
];

/// Inputs evaluated by `should_include_window` for deterministic unit testing.
#[derive(Debug, Clone)]
pub struct WindowFilterInput<'a> {
    pub pid: u32,
    pub own_pid: u32,
    pub is_visible: bool,
    pub is_iconic: bool,
    pub is_cloaked: bool,
    pub is_tool_window: bool,
    pub class_name: &'a str,
    pub title: &'a str,
    pub width: i32,
    pub height: i32,
}

/// Returns `true` only for user-facing, visible, non-minimized, non-cloaked, non-tool,
/// non-shell, non-Triage windows with a non-empty title and positive dimensions.
pub fn should_include_window(input: &WindowFilterInput<'_>) -> bool {
    if input.pid == 0 || input.pid == input.own_pid {
        return false;
    }
    if !input.is_visible || input.is_iconic || input.is_cloaked || input.is_tool_window {
        return false;
    }
    if EXCLUDED_WINDOW_CLASSES.contains(&input.class_name) {
        return false;
    }
    if input.width <= 0 || input.height <= 0 {
        return false;
    }
    !input.title.trim().is_empty()
}

/// Converts Win32 effective DPI (standard 96 DPI = 1.0) into a positive scale factor.
pub fn normalize_scale_factor(dpi: u32) -> f64 {
    if dpi == 0 {
        1.0
    } else {
        (dpi as f64) / 96.0
    }
}

/// Extracts a clean displayable executable name (without `.exe` suffix) from a full path.
pub fn extract_exe_name(full_path: &str) -> String {
    let trimmed = full_path.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let basename = trimmed
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(trimmed);
    basename
        .strip_suffix(".exe")
        .or_else(|| basename.strip_suffix(".EXE"))
        .unwrap_or(basename)
        .to_string()
}

#[cfg(windows)]
mod platform {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, MonitorFromWindow, HDC, HMONITOR, MONITORINFOEXW,
        MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
        GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
        GWL_EXSTYLE, MONITORINFOF_PRIMARY, WS_EX_TOOLWINDOW,
    };
    use windows::core::{BOOL, PWSTR};

    use super::{
        extract_exe_name, normalize_scale_factor, should_include_window, CaptureMonitor,
        CaptureSources, CaptureWindow, ResolvedCaptureTarget, ResolvedHandle, WindowFilterInput,
    };
    use crate::overlay::MonitorBounds;

    /// RAII guard for Win32 `HANDLE` so process handles never leak on early return.
    struct OwnedHandle(HANDLE);

    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = CloseHandle(self.0);
                }
            }
        }
    }

    fn monitor_id(hmon: HMONITOR) -> String {
        format!("monitor:{:x}", hmon.0 as usize)
    }

    fn window_id(hwnd: HWND) -> String {
        format!("window:{:x}", hwnd.0 as usize)
    }

    fn query_monitor_dpi(hmon: HMONITOR) -> f64 {
        let mut dpi_x: u32 = 0;
        let mut dpi_y: u32 = 0;
        let res = unsafe { GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };
        if res.is_ok() && dpi_x > 0 {
            normalize_scale_factor(dpi_x)
        } else {
            1.0
        }
    }

    fn query_monitor_info(hmon: HMONITOR) -> Option<(MonitorBounds, bool, String)> {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        let ok = unsafe { GetMonitorInfoW(hmon, &mut info.monitorInfo as *mut _) };
        if !ok.as_bool() {
            return None;
        }
        let rc = info.monitorInfo.rcMonitor;
        let width = (rc.right - rc.left).max(1) as u32;
        let height = (rc.bottom - rc.top).max(1) as u32;
        let is_primary = (info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0;
        let scale_factor = query_monitor_dpi(hmon);

        let dev_len = info
            .szDevice
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(info.szDevice.len());
        let device_name = OsString::from_wide(&info.szDevice[..dev_len])
            .to_string_lossy()
            .to_string();

        Some((
            MonitorBounds {
                x: rc.left,
                y: rc.top,
                width,
                height,
                scale_factor,
            },
            is_primary,
            device_name,
        ))
    }

    struct EnumMonitorEntry {
        hmon: HMONITOR,
        bounds: MonitorBounds,
        is_primary: bool,
    }

    unsafe extern "system" fn enum_monitors_proc(
        hmon: HMONITOR,
        _hdc: HDC,
        _rc: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let entries = &mut *(lparam.0 as *mut Vec<EnumMonitorEntry>);
        if let Some((bounds, is_primary, _device)) = query_monitor_info(hmon) {
            entries.push(EnumMonitorEntry {
                hmon,
                bounds,
                is_primary,
            });
        }
        BOOL(1)
    }

    fn enumerate_monitor_entries() -> Vec<EnumMonitorEntry> {
        let mut entries: Vec<EnumMonitorEntry> = Vec::new();
        let ptr = &mut entries as *mut Vec<EnumMonitorEntry> as isize;
        unsafe {
            let _ = EnumDisplayMonitors(None, None, Some(enum_monitors_proc), LPARAM(ptr));
        }
        // Sort primary monitor first, then left-to-right, top-to-bottom for deterministic display order.
        entries.sort_by(|a, b| {
            b.is_primary
                .cmp(&a.is_primary)
                .then_with(|| a.bounds.x.cmp(&b.bounds.x))
                .then_with(|| a.bounds.y.cmp(&b.bounds.y))
        });
        entries
    }

    fn query_process_app_name(pid: u32) -> String {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) };
        let Ok(raw_handle) = handle else {
            return String::new();
        };
        let owned = OwnedHandle(raw_handle);
        let mut buf = vec![0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = unsafe {
            QueryFullProcessImageNameW(
                owned.0,
                PROCESS_NAME_FORMAT(0),
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
        };
        if ok.is_err() || len == 0 {
            return String::new();
        }
        let path = OsString::from_wide(&buf[..(len as usize)])
            .to_string_lossy()
            .to_string();
        extract_exe_name(&path)
    }

    fn is_window_cloaked(hwnd: HWND) -> bool {
        let mut cloaked: u32 = 0;
        let res = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut _,
                std::mem::size_of::<u32>() as u32,
            )
        };
        res.is_ok() && cloaked != 0
    }

    struct EnumWindowCtx {
        own_pid: u32,
        entries: Vec<(HWND, CaptureWindow)>,
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut EnumWindowCtx);

        let is_visible = IsWindowVisible(hwnd).as_bool();
        if !is_visible {
            return BOOL(1);
        }

        let mut pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let is_iconic = IsIconic(hwnd).as_bool();
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        let is_tool_window = (ex_style & WS_EX_TOOLWINDOW.0) != 0;

        let title_len = GetWindowTextLengthW(hwnd);
        if title_len <= 0 {
            return BOOL(1);
        }
        let mut title_buf = vec![0u16; (title_len as usize) + 1];
        let copied = GetWindowTextW(hwnd, &mut title_buf);
        if copied <= 0 {
            return BOOL(1);
        }
        let title = OsString::from_wide(&title_buf[..(copied as usize)])
            .to_string_lossy()
            .trim()
            .to_string();

        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return BOOL(1);
        }

        let mut class_buf = [0u16; 256];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        let class_name = if class_len > 0 {
            OsString::from_wide(&class_buf[..(class_len as usize)])
                .to_string_lossy()
                .to_string()
        } else {
            String::new()
        };

        let is_cloaked = is_window_cloaked(hwnd);
        let filter = WindowFilterInput {
            pid,
            own_pid: ctx.own_pid,
            is_visible,
            is_iconic,
            is_cloaked,
            is_tool_window,
            class_name: &class_name,
            title: &title,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
        };
        if !should_include_window(&filter) {
            return BOOL(1);
        }

        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let bounds = query_monitor_info(hmon)
            .map(|(b, _, _)| b)
            .unwrap_or(MonitorBounds {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale_factor: 1.0,
            });

        let app_name = query_process_app_name(pid);
        ctx.entries.push((
            hwnd,
            CaptureWindow {
                id: window_id(hwnd),
                title,
                app_name,
                monitor_x: bounds.x,
                monitor_y: bounds.y,
                monitor_width: bounds.width,
                monitor_height: bounds.height,
                monitor_scale_factor: bounds.scale_factor,
            },
        ));

        BOOL(1)
    }

    pub fn list_sources() -> Result<CaptureSources, String> {
        let monitor_entries = enumerate_monitor_entries();
        let monitors = monitor_entries
            .iter()
            .enumerate()
            .map(|(idx, entry)| CaptureMonitor {
                id: monitor_id(entry.hmon),
                name: format!("Display {}", idx + 1),
                is_primary: entry.is_primary,
                x: entry.bounds.x,
                y: entry.bounds.y,
                width: entry.bounds.width,
                height: entry.bounds.height,
                scale_factor: entry.bounds.scale_factor,
            })
            .collect();

        let mut ctx = EnumWindowCtx {
            own_pid: unsafe { GetCurrentProcessId() },
            entries: Vec::new(),
        };
        let ptr = &mut ctx as *mut EnumWindowCtx as isize;
        unsafe {
            let _ = EnumWindows(Some(enum_windows_proc), LPARAM(ptr));
        }

        let windows = ctx.entries.into_iter().map(|(_, w)| w).collect();
        Ok(CaptureSources { monitors, windows })
    }

    pub fn resolve_monitor_target(source_id: &str) -> Result<ResolvedCaptureTarget, String> {
        let entries = enumerate_monitor_entries();
        for entry in entries {
            if monitor_id(entry.hmon) == source_id {
                return Ok(ResolvedCaptureTarget {
                    handle: ResolvedHandle::Monitor(entry.hmon.0 as isize),
                    monitor_bounds: entry.bounds,
                });
            }
        }
        Err(format!("Selected monitor '{source_id}' is no longer available"))
    }

    pub fn resolve_window_target(source_id: &str) -> Result<ResolvedCaptureTarget, String> {
        let mut ctx = EnumWindowCtx {
            own_pid: unsafe { GetCurrentProcessId() },
            entries: Vec::new(),
        };
        let ptr = &mut ctx as *mut EnumWindowCtx as isize;
        unsafe {
            let _ = EnumWindows(Some(enum_windows_proc), LPARAM(ptr));
        }

        for (hwnd, win) in ctx.entries {
            if win.id == source_id {
                if !unsafe { IsWindow(Some(hwnd)).as_bool() } {
                    return Err("Selected window was closed before recording started".to_string());
                }
                return Ok(ResolvedCaptureTarget {
                    handle: ResolvedHandle::Window(hwnd.0 as isize),
                    monitor_bounds: MonitorBounds {
                        x: win.monitor_x,
                        y: win.monitor_y,
                        width: win.monitor_width,
                        height: win.monitor_height,
                        scale_factor: win.monitor_scale_factor,
                    },
                });
            }
        }

        Err(format!(
            "Selected window '{source_id}' is no longer available or was minimized"
        ))
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{CaptureSources, ResolvedCaptureTarget};

    pub fn list_sources() -> Result<CaptureSources, String> {
        Ok(CaptureSources {
            monitors: Vec::new(),
            windows: Vec::new(),
        })
    }

    pub fn resolve_monitor_target(_source_id: &str) -> Result<ResolvedCaptureTarget, String> {
        Err("Native Windows capture is only supported on Windows".to_string())
    }

    pub fn resolve_window_target(_source_id: &str) -> Result<ResolvedCaptureTarget, String> {
        Err("Native Windows capture is only supported on Windows".to_string())
    }
}

pub fn list_sources() -> Result<CaptureSources, String> {
    platform::list_sources()
}

pub fn resolve_monitor_target(source_id: &str) -> Result<ResolvedCaptureTarget, String> {
    platform::resolve_monitor_target(source_id)
}

pub fn resolve_window_target(source_id: &str) -> Result<ResolvedCaptureTarget, String> {
    platform::resolve_window_target(source_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_window<'a>() -> WindowFilterInput<'a> {
        WindowFilterInput {
            pid: 4242,
            own_pid: 1000,
            is_visible: true,
            is_iconic: false,
            is_cloaked: false,
            is_tool_window: false,
            class_name: "Chrome_WidgetWin_1",
            title: "Visual Studio Code",
            width: 1440,
            height: 900,
        }
    }

    #[test]
    fn window_filter_accepts_normal_user_window() {
        assert!(should_include_window(&valid_window()));
    }

    #[test]
    fn window_filter_rejects_own_pid_cloaked_tool_minimized_hidden_and_zero_area() {
        let mut w = valid_window();
        w.pid = w.own_pid;
        assert!(!should_include_window(&w), "own PID must be excluded");

        let mut w = valid_window();
        w.pid = 0;
        assert!(!should_include_window(&w), "PID 0 must be excluded");

        let mut w = valid_window();
        w.is_visible = false;
        assert!(!should_include_window(&w), "invisible window must be excluded");

        let mut w = valid_window();
        w.is_iconic = true;
        assert!(!should_include_window(&w), "minimized window must be excluded");

        let mut w = valid_window();
        w.is_cloaked = true;
        assert!(!should_include_window(&w), "cloaked DWM window must be excluded");

        let mut w = valid_window();
        w.is_tool_window = true;
        assert!(!should_include_window(&w), "WS_EX_TOOLWINDOW must be excluded");

        let mut w = valid_window();
        w.title = "   ";
        assert!(!should_include_window(&w), "blank title must be excluded");

        let mut w = valid_window();
        w.width = 0;
        assert!(!should_include_window(&w), "zero width must be excluded");

        let mut w = valid_window();
        w.height = -10;
        assert!(!should_include_window(&w), "non-positive height must be excluded");

        for shell_class in ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"] {
            let mut w = valid_window();
            w.class_name = shell_class;
            assert!(
                !should_include_window(&w),
                "shell class '{shell_class}' must be excluded"
            );
        }
    }

    #[test]
    fn scale_factor_and_exe_name_helpers_behave_cleanly() {
        assert!((normalize_scale_factor(96) - 1.0).abs() < 1e-6);
        assert!((normalize_scale_factor(144) - 1.5).abs() < 1e-6);
        assert!((normalize_scale_factor(192) - 2.0).abs() < 1e-6);
        assert!((normalize_scale_factor(0) - 1.0).abs() < 1e-6);

        assert_eq!(extract_exe_name("C:\\Program Files\\App\\Code.exe"), "Code");
        assert_eq!(extract_exe_name("C:\\Windows\\System32\\NOTEPAD.EXE"), "NOTEPAD");
        assert_eq!(extract_exe_name(""), "");
    }

    #[cfg(windows)]
    #[test]
    fn enumerates_at_least_one_monitor_on_windows() {
        let sources = list_sources().expect("enumerate capture sources");
        assert!(!sources.monitors.is_empty(), "expected at least one display");
        let primary_count = sources.monitors.iter().filter(|m| m.is_primary).count();
        assert!(primary_count >= 1, "expected a primary monitor");
        for m in &sources.monitors {
            assert!(m.width > 0 && m.height > 0);
            assert!(m.scale_factor > 0.0);
        }
    }
}

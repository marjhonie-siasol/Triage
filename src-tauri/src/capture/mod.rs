pub mod audio;
pub mod scaling;
pub mod sources;
pub mod thumbnail;
pub mod video;

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::Local;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::overlay;
use crate::storage::{self, SessionData};

use self::sources::CaptureSources;
use self::video::{start_capture_pipeline, CapturePipelineHandle, PipelineConfig};

/// Supported recording output presets with exact dimensions and H.264 target bitrates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResolutionPreset {
    P1080,
    P1440,
    P2160,
}

impl ResolutionPreset {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "1080p" => Ok(Self::P1080),
            "1440p" => Ok(Self::P1440),
            "2160p" => Ok(Self::P2160),
            other => Err(format!(
                "Unsupported resolution '{other}': expected '1080p', '1440p', or '2160p'"
            )),
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::P1080 => "1080p",
            Self::P1440 => "1440p",
            Self::P2160 => "2160p",
        }
    }

    pub const fn dimensions(self) -> (u32, u32) {
        match self {
            Self::P1080 => (1920, 1080),
            Self::P1440 => (2560, 1440),
            Self::P2160 => (3840, 2160),
        }
    }

    pub const fn bitrate_bps(self) -> u32 {
        match self {
            Self::P1080 => 4_000_000,
            Self::P1440 => 7_000_000,
            Self::P2160 => 12_000_000,
        }
    }
}

/// Supported native capture source kinds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceKind {
    Monitor,
    Window,
}

impl SourceKind {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "monitor" => Ok(Self::Monitor),
            "window" => Ok(Self::Window),
            other => Err(format!(
                "Unsupported sourceKind '{other}': expected 'monitor' or 'window'"
            )),
        }
    }
}

/// Validates requested capture frame rate (`30` or `60` fps only).
pub fn validate_frame_rate(frame_rate: u32) -> Result<u32, String> {
    storage::validate_frame_rate(Some(frame_rate))?
        .ok_or_else(|| "Unsupported frameRate: expected 30 or 60".to_string())
}

/// Enforces strictly non-decreasing byte telemetry reported to the UI and pill.
#[derive(Debug, Default, Clone, Copy)]
pub struct MonotonicByteTracker {
    max_bytes: u64,
}

impl MonotonicByteTracker {
    pub fn update(&mut self, observed: u64) -> u64 {
        if observed > self.max_bytes {
            self.max_bytes = observed;
        }
        self.max_bytes
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StartedNativeRecording {
    pub session_id: String,
    pub started_at: u64,
    pub resolution: String,
    pub frame_rate: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatusPayload {
    pub elapsed_ms: u64,
    pub bytes_written: u64,
    pub resolution: String,
    pub frame_rate: u32,
    pub active: bool,
}

struct ActiveNativeSession {
    session_id: String,
    video_path: PathBuf,
    resolution: ResolutionPreset,
    frame_rate: u32,
    system_audio: bool,
    pipeline: CapturePipelineHandle,
}

/// Managed Tauri state tracking the single active native recording session.
pub struct NativeCaptureState {
    active_flag: AtomicBool,
    close_stop_requested: AtomicBool,
    session: Mutex<Option<ActiveNativeSession>>,
}

impl Default for NativeCaptureState {
    fn default() -> Self {
        Self {
            active_flag: AtomicBool::new(false),
            close_stop_requested: AtomicBool::new(false),
            session: Mutex::new(None),
        }
    }
}

impl NativeCaptureState {
    pub fn is_active(&self) -> bool {
        self.active_flag.load(Ordering::Acquire)
    }

    pub fn active_session_id(&self) -> Option<String> {
        self.session
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|s| s.session_id.clone())
    }
}

/// Returns `true` when a native Windows capture session is currently running.
pub fn is_native_recording_active(app: &AppHandle) -> bool {
    app.try_state::<NativeCaptureState>()
        .map(|s| s.is_active())
        .unwrap_or(false)
}

/// Marks a graceful stop-on-close attempt and returns `true` on the first close
/// while recording (so a second close request forces immediate shutdown).
pub fn mark_close_stop_requested(app: &AppHandle) -> bool {
    app.try_state::<NativeCaptureState>()
        .map(|s| !s.close_stop_requested.swap(true, Ordering::AcqRel))
        .unwrap_or(false)
}

/// Resets the stop-on-close flag after recording stops or the window closes.
pub fn reset_close_stop_requested(app: &AppHandle) {
    if let Some(state) = app.try_state::<NativeCaptureState>() {
        state.close_stop_requested.store(false, Ordering::Release);
    }
}

/// Aborts and joins any active native capture cleanly on application exit so
/// zero threads, COM/D3D11/WGC/WASAPI/MF handles, or 0-byte orphan files linger.
pub fn shutdown_active_native_recording(app: &AppHandle) {
    let Some(state) = app.try_state::<NativeCaptureState>() else {
        return;
    };
    let active = {
        let mut guard = state.session.lock().unwrap_or_else(|e| e.into_inner());
        let taken = guard.take();
        state.active_flag.store(false, Ordering::Release);
        taken
    };

    if let Some(session) = active {
        let _ = session.pipeline.stop();
        if session.video_path.exists() {
            let _ = fs::remove_file(&session.video_path);
        }
        let _ = app.emit(
            "triage://recording-status",
            RecordingStatusPayload {
                elapsed_ms: 0,
                bytes_written: 0,
                resolution: session.resolution.as_str().to_string(),
                frame_rate: session.frame_rate,
                active: false,
            },
        );
    }
}

#[tauri::command]
pub fn list_capture_sources() -> Result<CaptureSources, String> {
    sources::list_sources()
}

#[tauri::command]
pub async fn start_native_recording(
    app: AppHandle,
    capture_state: tauri::State<'_, NativeCaptureState>,
    source_kind: String,
    source_id: String,
    resolution: String,
    frame_rate: u32,
    system_audio: bool,
) -> Result<StartedNativeRecording, String> {
    let kind = SourceKind::parse(&source_kind)?;
    let preset = ResolutionPreset::parse(&resolution)?;
    let fps = validate_frame_rate(frame_rate)?;

    // Atomically reserve active state before resolving/spawning so concurrent calls cannot race.
    if capture_state
        .active_flag
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("A recording is already in progress".to_string());
    }

    let resolved = match kind {
        SourceKind::Monitor => sources::resolve_monitor_target(&source_id),
        SourceKind::Window => sources::resolve_window_target(&source_id),
    };
    let target = match resolved {
        Ok(t) => t,
        Err(err) => {
            capture_state.active_flag.store(false, Ordering::Release);
            return Err(err);
        }
    };

    let root = match storage::sessions_root(&app) {
        Ok(r) => r,
        Err(err) => {
            capture_state.active_flag.store(false, Ordering::Release);
            return Err(err);
        }
    };
    let videos_dir = match storage::videos_sessions_dir(&app) {
        Ok(v) => v,
        Err(err) => {
            capture_state.active_flag.store(false, Ordering::Release);
            return Err(err);
        }
    };
    let now = Local::now();
    let base_id = now.format("%Y-%m-%d_%H-%M-%S").to_string();
    let session_id = storage::unique_session_id(&root, &base_id);
    let video_path = storage::unique_video_path(
        &videos_dir,
        now,
        Some(preset.as_str()),
        Some(fps),
        "mp4",
    );

    let config = PipelineConfig {
        target: target.handle,
        output_path: video_path.clone(),
        resolution: preset,
        frame_rate: fps,
        system_audio,
    };

    let app_for_worker = app.clone();
    let start_res =
        tauri::async_runtime::spawn_blocking(move || start_capture_pipeline(app_for_worker, config))
            .await
            .map_err(|e| format!("Failed joining native capture startup task: {e}"))?;

    let pipeline = match start_res {
        Ok(handle) => handle,
        Err(err) => {
            capture_state.active_flag.store(false, Ordering::Release);
            if video_path.exists() {
                let _ = fs::remove_file(&video_path);
            }
            return Err(err);
        }
    };

    let started_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    // Re-check `active_flag` under the session lock to guard against mid-startup app shutdown.
    let aborted_during_startup = {
        let mut guard = capture_state
            .session
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if !capture_state.active_flag.load(Ordering::Acquire) {
            Some((pipeline, video_path))
        } else {
            capture_state
                .close_stop_requested
                .store(false, Ordering::Release);
            *guard = Some(ActiveNativeSession {
                session_id: session_id.clone(),
                video_path,
                resolution: preset,
                frame_rate: fps,
                system_audio,
                pipeline,
            });
            None
        }
    };

    if let Some((pipeline, aborted_video_path)) = aborted_during_startup {
        let _ = tauri::async_runtime::spawn_blocking(move || {
            let _ = pipeline.stop();
        })
        .await;
        if aborted_video_path.exists() {
            let _ = fs::remove_file(&aborted_video_path);
        }
        return Err("Recording cancelled during application shutdown".to_string());
    }

    let _ = app.emit(
        "triage://recording-status",
        RecordingStatusPayload {
            elapsed_ms: 0,
            bytes_written: 0,
            resolution: preset.as_str().to_string(),
            frame_rate: fps,
            active: true,
        },
    );

    // Show border and floating pill on the exact recorded monitor and minimize main cleanly.
    if let Err(err) = overlay::show_overlays_for_monitor(&app, target.monitor_bounds) {
        eprintln!("Warning: could not show recording overlays: {err}");
    }

    Ok(StartedNativeRecording {
        session_id,
        started_at,
        resolution: preset.as_str().to_string(),
        frame_rate: fps,
    })
}

#[tauri::command]
pub async fn stop_native_recording(
    app: AppHandle,
    capture_state: tauri::State<'_, NativeCaptureState>,
) -> Result<SessionData, String> {
    let active = {
        let mut guard = capture_state
            .session
            .lock()
            .map_err(|_| "Native capture mutex poisoned".to_string())?;
        let taken = guard.take();
        capture_state.active_flag.store(false, Ordering::Release);
        capture_state
            .close_stop_requested
            .store(false, Ordering::Release);
        taken
    };

    let Some(session) = active else {
        return Err("No active native recording to stop".to_string());
    };

    // Tear down overlays and restore main right away while Media Foundation finalizes the MP4.
    overlay::hide_overlays_and_restore_main(&app);

    let finished = tauri::async_runtime::spawn_blocking(move || {
        let res = session.pipeline.stop();
        (
            session.session_id,
            session.video_path,
            session.resolution,
            session.frame_rate,
            session.system_audio,
            res,
        )
    })
    .await
    .map_err(|e| format!("Failed finalizing native recording: {e}"))?;

    let (session_id, video_path, preset, frame_rate, system_audio, result) = finished;

    let _ = app.emit(
        "triage://recording-status",
        RecordingStatusPayload {
            elapsed_ms: 0,
            bytes_written: 0,
            resolution: preset.as_str().to_string(),
            frame_rate,
            active: false,
        },
    );

    // Propagate Finalize() / 0-frame failure even when a partial unfinalized file has size > 0,
    // cleaning up the corrupt/unplayable MP4 instead of persisting a broken session.json.
    if let Some(fin_err) = result.finalize_error {
        if video_path.exists() {
            let _ = fs::remove_file(&video_path);
        }
        return Err(fin_err);
    }

    let file_size = fs::metadata(&video_path).map(|m| m.len()).unwrap_or(0);
    if file_size == 0 {
        if video_path.exists() {
            let _ = fs::remove_file(&video_path);
        }
        return Err(result.error.unwrap_or_else(|| {
            "No video frames were recorded (0 bytes written). Please try recording again."
                .to_string()
        }));
    }

    let validated_resolution = storage::validate_recording_resolution(Some(preset.as_str()))?;
    let validated_frame_rate = storage::validate_frame_rate(Some(frame_rate))?;

    let root = storage::sessions_root(&app)?;
    let dir = root.join(&session_id);
    if let Err(e) = fs::create_dir_all(&dir) {
        return Err(format!("Failed creating session directory: {e}"));
    }

    let thumb_path = if let Some(png_bytes) = result.thumbnail_png {
        let p = dir.join("thumb.png");
        fs::write(&p, png_bytes)
            .ok()
            .map(|_| p.to_string_lossy().to_string())
    } else {
        None
    };

    let now = Local::now();
    let session_data = SessionData {
        id: session_id,
        title: format!("Session {}", now.format("%b %d, %H:%M")),
        created_at: now.to_rfc3339(),
        duration_ms: result.duration_ms.max(500),
        video_path: video_path.to_string_lossy().to_string(),
        thumb_path,
        resolution: validated_resolution,
        frame_rate: validated_frame_rate,
        system_audio: Some(system_audio),
        ranges: Vec::new(),
    };

    if let Err(err) = storage::write_json_atomic(&dir.join("session.json"), &session_data) {
        let _ = fs::remove_dir_all(&dir);
        return Err(err);
    }

    Ok(session_data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolution_presets_map_to_exact_dimensions_and_bitrates() {
        let p1080 = ResolutionPreset::parse("1080p").expect("1080p");
        assert_eq!(p1080.dimensions(), (1920, 1080));
        assert_eq!(p1080.bitrate_bps(), 4_000_000);
        assert_eq!(p1080.as_str(), "1080p");

        let p1440 = ResolutionPreset::parse("1440p").expect("1440p");
        assert_eq!(p1440.dimensions(), (2560, 1440));
        assert_eq!(p1440.bitrate_bps(), 7_000_000);
        assert_eq!(p1440.as_str(), "1440p");

        let p2160 = ResolutionPreset::parse("2160p").expect("2160p");
        assert_eq!(p2160.dimensions(), (3840, 2160));
        assert_eq!(p2160.bitrate_bps(), 12_000_000);
        assert_eq!(p2160.as_str(), "2160p");

        for invalid in ["", "720p", "4k", "4K", "1080P", "480p"] {
            assert!(
                ResolutionPreset::parse(invalid).is_err(),
                "expected '{invalid}' to be rejected"
            );
        }
    }

    #[test]
    fn validates_frame_rate_and_source_kind_strictly() {
        assert_eq!(validate_frame_rate(30).expect("30 fps"), 30);
        assert_eq!(validate_frame_rate(60).expect("60 fps"), 60);
        for bad_fps in [0, 15, 24, 29, 45, 59, 120, 144] {
            assert!(
                validate_frame_rate(bad_fps).is_err(),
                "expected {bad_fps} fps to be rejected"
            );
        }

        assert_eq!(SourceKind::parse("monitor").expect("monitor"), SourceKind::Monitor);
        assert_eq!(SourceKind::parse("window").expect("window"), SourceKind::Window);
        assert!(SourceKind::parse("screen").is_err());
        assert!(SourceKind::parse("").is_err());
    }

    #[test]
    fn monotonic_byte_tracker_never_decreases() {
        let mut tracker = MonotonicByteTracker::default();
        assert_eq!(tracker.update(0), 0);
        assert_eq!(tracker.update(1024), 1024);
        assert_eq!(tracker.update(512), 1024);
        assert_eq!(tracker.update(0), 1024);
        assert_eq!(tracker.update(8192), 8192);
        assert_eq!(tracker.update(4096), 8192);
    }

    #[test]
    fn serde_contracts_use_exact_camel_case_keys() {
        let payload = RecordingStatusPayload {
            elapsed_ms: 1200,
            bytes_written: 65536,
            resolution: "1440p".to_string(),
            frame_rate: 60,
            active: true,
        };
        let json = serde_json::to_value(&payload).expect("serialize status");
        assert_eq!(json["elapsedMs"], 1200);
        assert_eq!(json["bytesWritten"], 65536);
        assert_eq!(json["resolution"], "1440p");
        assert_eq!(json["frameRate"], 60);
        assert_eq!(json["active"], true);

        let started = StartedNativeRecording {
            session_id: "2026-12-27_01-00-00".to_string(),
            started_at: 1798333200000,
            resolution: "2160p".to_string(),
            frame_rate: 30,
        };
        let started_json = serde_json::to_value(&started).expect("serialize started");
        assert_eq!(started_json["sessionId"], "2026-12-27_01-00-00");
        assert_eq!(started_json["startedAt"], 1798333200000u64);
        assert_eq!(started_json["resolution"], "2160p");
        assert_eq!(started_json["frameRate"], 30);

        let bounds = overlay::MonitorBounds {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
            scale_factor: 1.5,
        };
        let bounds_json = serde_json::to_value(bounds).expect("serialize bounds");
        assert_eq!(bounds_json["scaleFactor"], 1.5);
    }
}

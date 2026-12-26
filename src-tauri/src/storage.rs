use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub struct ActiveWriter {
    pub file: File,
    pub video_path: PathBuf,
    pub bytes_written: u64,
}

pub enum RecordingEntry {
    Active(ActiveWriter),
    /// Keeps the session ID protected from orphan pruning while closing/finalizing on disk.
    Finalizing(PathBuf),
}

pub type ActiveRecordings = HashMap<String, RecordingEntry>;

pub struct RecorderState {
    pub active: Mutex<ActiveRecordings>,
}

impl Default for RecorderState {
    fn default() -> Self {
        Self {
            active: Mutex::new(HashMap::new()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackRange {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub tag: Option<String>, // "Bug" | "UI" | "Behavior"
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionData {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub duration_ms: u64,
    pub video_path: String,
    pub thumb_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolution: Option<String>,
    #[serde(default)]
    pub ranges: Vec<FeedbackRange>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedRecording {
    pub id: String,
    pub video_path: String,
}

pub(crate) fn sessions_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?
        .join("sessions");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create sessions dir: {e}"))?;
    Ok(dir)
}

pub(crate) const VIDEOS_APP_DIR: &str = if cfg!(debug_assertions) {
    "Triage-Dev"
} else {
    "Triage"
};

pub(crate) fn videos_sessions_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = match app.path().video_dir() {
        Ok(base) => base.join(VIDEOS_APP_DIR).join("Sessions"),
        Err(_) => app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve video or app data dir: {e}"))?
            .join("videos"),
    };
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create video sessions dir: {e}"))?;
    Ok(dir)
}

pub(crate) fn validate_video_extension(ext: Option<&str>) -> Result<&'static str, String> {
    match ext {
        None => Ok("mp4"),
        Some(raw) => match raw.to_ascii_lowercase().as_str() {
            "mp4" => Ok("mp4"),
            "webm" => Ok("webm"),
            other => Err(format!(
                "Unsupported video extension '{other}': only 'mp4' and 'webm' are allowed"
            )),
        },
    }
}

pub(crate) fn validate_recording_resolution(
    resolution: Option<&str>,
) -> Result<Option<String>, String> {
    match resolution {
        None => Ok(None),
        Some("1080p") => Ok(Some("1080p".to_string())),
        Some("1440p") => Ok(Some("1440p".to_string())),
        Some("2160p") => Ok(Some("2160p".to_string())),
        Some(other) => Err(format!(
            "Unsupported recording resolution '{other}': only '1080p', '1440p', and '2160p' are allowed"
        )),
    }
}

pub(crate) fn format_video_stem(dt: DateTime<Local>) -> String {
    dt.format("triage_%m-%d-%Y_%I-%M-%S%p").to_string()
}

pub(crate) fn unique_video_path(videos_dir: &Path, dt: DateTime<Local>, ext: &str) -> PathBuf {
    let stem = format_video_stem(dt);
    let base = videos_dir.join(format!("{stem}.{ext}"));
    if !base.exists() {
        return base;
    }
    let mut suffix: u32 = 2;
    loop {
        let candidate = videos_dir.join(format!("{stem}-{suffix}.{ext}"));
        if !candidate.exists() {
            return candidate;
        }
        suffix = suffix.saturating_add(1);
    }
}

pub(crate) fn resolve_contained_video_path(
    candidate: &Path,
    allowed_dirs: &[&Path],
) -> Option<PathBuf> {
    if candidate.as_os_str().is_empty() {
        return None;
    }
    let canon_candidate = fs::canonicalize(candidate).ok()?;
    if !canon_candidate.is_file() {
        return None;
    }
    for allowed_dir in allowed_dirs {
        if let Ok(canon_allowed) = fs::canonicalize(allowed_dir) {
            if canon_candidate != canon_allowed && canon_candidate.starts_with(&canon_allowed) {
                return Some(canon_candidate);
            }
        }
    }
    None
}

pub(crate) fn unique_session_id(root: &Path, base_id: &str) -> String {
    if !root.join(base_id).exists() {
        return base_id.to_string();
    }
    let mut suffix: u32 = 2;
    loop {
        let candidate = format!("{base_id}-{suffix}");
        if !root.join(&candidate).exists() {
            return candidate;
        }
        suffix = suffix.saturating_add(1);
    }
}

fn validate_segment(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 120
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
        || name.contains("..")
    {
        return Err(format!("Invalid path segment: {name}"));
    }
    Ok(())
}

fn session_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    validate_segment(id)?;
    Ok(sessions_root(app)?.join(id))
}

pub(crate) fn write_json_atomic(path: &Path, data: &SessionData) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| format!("Failed writing temp session file: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("Failed committing session file: {e}"))?;
    Ok(())
}

struct ActiveCleanupGuard<'a> {
    state: &'a RecorderState,
    session_id: String,
}

impl Drop for ActiveCleanupGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.state.active.lock() {
            guard.remove(&self.session_id);
        }
    }
}

fn start_recording_in(
    sessions_root: &Path,
    videos_dir: &Path,
    state: &RecorderState,
    id: String,
    started_at: DateTime<Local>,
    extension: Option<&str>,
) -> Result<StartedRecording, String> {
    validate_segment(&id)?;
    let ext = validate_video_extension(extension)?;
    let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;

    fs::create_dir_all(videos_dir)
        .map_err(|e| format!("Failed creating video sessions dir: {e}"))?;

    let video_path = unique_video_path(videos_dir, started_at, ext);
    let file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&video_path)
        .map_err(|e| format!("Failed creating recording file: {e}"))?;

    let dir = sessions_root.join(&id);
    if let Err(e) = fs::create_dir_all(&dir) {
        drop(file);
        let _ = fs::remove_file(&video_path);
        return Err(format!("Failed creating session dir: {e}"));
    }

    guard.insert(
        id.clone(),
        RecordingEntry::Active(ActiveWriter {
            file,
            video_path: video_path.clone(),
            bytes_written: 0,
        }),
    );

    Ok(StartedRecording {
        id,
        video_path: video_path.to_string_lossy().to_string(),
    })
}

fn append_chunk_bytes(
    state: &RecorderState,
    session_id: &str,
    bytes: &[u8],
) -> Result<u64, String> {
    let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
    match guard.get_mut(session_id) {
        Some(RecordingEntry::Active(writer)) => {
            writer
                .file
                .write_all(bytes)
                .map_err(|e| format!("Failed writing video chunk: {e}"))?;
            writer
                .file
                .flush()
                .map_err(|e| format!("Failed flushing video chunk: {e}"))?;
            writer.bytes_written = writer.bytes_written.saturating_add(bytes.len() as u64);
            Ok(writer.bytes_written)
        }
        _ => Err("No active recording for this session".into()),
    }
}

fn finish_recording_in(
    sessions_root: &Path,
    state: &RecorderState,
    session_id: String,
    duration_ms: u64,
    thumb_base64: Option<String>,
    resolution: Option<String>,
) -> Result<SessionData, String> {
    validate_segment(&session_id)?;
    let validated_resolution = validate_recording_resolution(resolution.as_deref())?;
    let _cleanup_guard = ActiveCleanupGuard {
        state,
        session_id: session_id.clone(),
    };

    let video_path = {
        let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
        match guard.remove(&session_id) {
            Some(RecordingEntry::Active(mut writer)) => {
                let _ = writer.file.flush();
                let _ = writer.file.sync_all();
                let path = writer.video_path.clone();
                // Drop writer here so the OS file handle closes before any file/dir removal.
                drop(writer);
                guard.insert(
                    session_id.clone(),
                    RecordingEntry::Finalizing(path.clone()),
                );
                path
            }
            Some(RecordingEntry::Finalizing(path)) => {
                guard.insert(
                    session_id.clone(),
                    RecordingEntry::Finalizing(path.clone()),
                );
                path
            }
            None => return Err("No active recording for this session".into()),
        }
    };

    let dir = sessions_root.join(&session_id);
    let file_size = fs::metadata(&video_path).map(|m| m.len()).unwrap_or(0);
    if file_size == 0 {
        if video_path.exists() {
            let _ = fs::remove_file(&video_path);
        }
        if dir.exists() {
            let _ = fs::remove_dir_all(&dir);
        }
        return Err(
            "No video frames were recorded (0 bytes written). Please try recording again.".into(),
        );
    }

    let thumb_path = if let Some(b64) = thumb_base64 {
        let cleaned = b64.strip_prefix("data:image/png;base64,").unwrap_or(&b64);
        if let Ok(bytes) = STANDARD.decode(cleaned) {
            let p = dir.join("thumb.png");
            fs::write(&p, bytes)
                .ok()
                .map(|_| p.to_string_lossy().to_string())
        } else {
            None
        }
    } else {
        None
    };

    let now = Local::now();
    let session = SessionData {
        id: session_id,
        title: format!("Session {}", now.format("%b %d, %H:%M")),
        created_at: now.to_rfc3339(),
        duration_ms,
        video_path: video_path.to_string_lossy().to_string(),
        thumb_path,
        resolution: validated_resolution,
        ranges: Vec::new(),
    };

    write_json_atomic(&dir.join("session.json"), &session)?;
    Ok(session)
}

fn abort_recording_in(
    sessions_root: &Path,
    state: &RecorderState,
    session_id: &str,
) -> Result<(), String> {
    validate_segment(session_id)?;
    let video_path = {
        let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
        match guard.remove(session_id) {
            Some(RecordingEntry::Active(mut writer)) => {
                let _ = writer.file.flush();
                let path = writer.video_path.clone();
                // Drop writer here so the OS file handle closes before removing the file/directory.
                drop(writer);
                Some(path)
            }
            Some(RecordingEntry::Finalizing(path)) => Some(path),
            None => None,
        }
    };

    let dir = sessions_root.join(session_id);
    if !dir.join("session.json").is_file() {
        if let Some(vp) = video_path {
            if vp.exists() {
                fs::remove_file(&vp)
                    .map_err(|e| format!("Failed cleaning up aborted video: {e}"))?;
            }
        }
        if dir.exists() {
            fs::remove_dir_all(&dir)
                .map_err(|e| format!("Failed cleaning up aborted session: {e}"))?;
        }
    }
    Ok(())
}

fn delete_session_in(
    sessions_root: &Path,
    videos_dir: &Path,
    session_id: &str,
) -> Result<(), String> {
    validate_segment(session_id)?;
    let dir = sessions_root.join(session_id);
    let meta_path = dir.join("session.json");
    if meta_path.is_file() {
        if let Ok(raw) = fs::read_to_string(&meta_path) {
            if let Ok(session) = serde_json::from_str::<SessionData>(&raw) {
                let video_path = PathBuf::from(&session.video_path);
                if let Some(safe_path) =
                    resolve_contained_video_path(&video_path, &[videos_dir, &dir])
                {
                    fs::remove_file(&safe_path)
                        .map_err(|e| format!("Failed deleting session video: {e}"))?;
                }
            }
        }
    }
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Failed deleting session: {e}"))?;
    }
    Ok(())
}

fn parse_session_local_timestamp(session: &SessionData, video_path: &Path) -> DateTime<Local> {
    if let Ok(parsed) = DateTime::parse_from_rfc3339(&session.created_at) {
        return parsed.with_timezone(&Local);
    }

    let id_candidates = [
        session.id.as_str(),
        session.id.get(..19).unwrap_or(session.id.as_str()),
    ];
    for candidate in id_candidates {
        if let Ok(naive) = NaiveDateTime::parse_from_str(candidate, "%Y-%m-%d_%H-%M-%S") {
            if let Some(dt) = Local.from_local_datetime(&naive).earliest() {
                return dt;
            }
        }
    }

    if let Ok(modified) = fs::metadata(video_path).and_then(|m| m.modified()) {
        return DateTime::<Local>::from(modified);
    }

    Local::now()
}

fn move_file_cross_device(src: &Path, dst: &Path) -> Result<(), String> {
    if fs::rename(src, dst).is_ok() {
        return Ok(());
    }
    fs::copy(src, dst).map_err(|e| {
        let _ = fs::remove_file(dst);
        format!("Failed copying legacy video to Videos folder: {e}")
    })?;
    if let Err(e) = fs::remove_file(src) {
        let _ = fs::remove_file(dst);
        return Err(format!("Failed removing original legacy video after copy: {e}"));
    }
    Ok(())
}

fn migrate_legacy_session_video(
    session: &mut SessionData,
    session_dir: &Path,
    meta_path: &Path,
    videos_dir: &Path,
) {
    let source_path = PathBuf::from(&session.video_path);
    let Some(canon_source) = resolve_contained_video_path(&source_path, &[session_dir]) else {
        return;
    };

    if let Ok(canon_videos) = fs::canonicalize(videos_dir) {
        if canon_source.starts_with(&canon_videos) {
            return;
        }
    }

    // Preserve the real container extension; never mislabel an unknown or WebM file as MP4.
    let Some(raw_ext) = source_path.extension().and_then(|e| e.to_str()) else {
        return;
    };
    let Ok(ext) = validate_video_extension(Some(raw_ext)) else {
        return;
    };

    if fs::create_dir_all(videos_dir).is_err() {
        return;
    }

    let timestamp = parse_session_local_timestamp(session, &source_path);
    let target_path = unique_video_path(videos_dir, timestamp, ext);

    if move_file_cross_device(&source_path, &target_path).is_err() {
        return;
    }

    let mut updated = session.clone();
    updated.video_path = target_path.to_string_lossy().to_string();

    if write_json_atomic(meta_path, &updated).is_ok() {
        *session = updated;
    } else {
        let _ = move_file_cross_device(&target_path, &source_path);
    }
}

fn list_sessions_in(
    root: &Path,
    videos_dir: &Path,
    state: &RecorderState,
) -> Result<Vec<SessionData>, String> {
    let mut sessions = Vec::new();

    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_str().map(str::to_string);
        let meta_path = path.join("session.json");
        if meta_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&meta_path) {
                if let Ok(mut session) = serde_json::from_str::<SessionData>(&raw) {
                    let is_active = {
                        let guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
                        dir_name
                            .as_deref()
                            .map(|name| guard.contains_key(name))
                            .unwrap_or(false)
                            || guard.contains_key(&session.id)
                    };
                    if !is_active {
                        migrate_legacy_session_video(&mut session, &path, &meta_path, videos_dir);
                    }
                    sessions.push(session);
                }
            }
        } else {
            let is_active = {
                let guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
                dir_name
                    .as_deref()
                    .map(|name| guard.contains_key(name))
                    .unwrap_or(false)
            };
            if !is_active && !meta_path.is_file() {
                let _ = fs::remove_dir_all(&path);
            }
        }
    }

    sessions.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(sessions)
}

#[tauri::command]
pub fn start_session_recording(
    app: AppHandle,
    state: tauri::State<'_, RecorderState>,
    extension: Option<String>,
) -> Result<StartedRecording, String> {
    let root = sessions_root(&app)?;
    let videos_dir = videos_sessions_dir(&app)?;
    let now = Local::now();
    let base_id = now.format("%Y-%m-%d_%H-%M-%S").to_string();
    let id = unique_session_id(&root, &base_id);
    start_recording_in(&root, &videos_dir, &state, id, now, extension.as_deref())
}

#[tauri::command]
pub fn append_recording_chunk(
    state: tauri::State<'_, RecorderState>,
    session_id: String,
    chunk_base64: String,
) -> Result<u64, String> {
    let bytes = STANDARD
        .decode(chunk_base64)
        .map_err(|e| format!("Invalid chunk encoding: {e}"))?;
    append_chunk_bytes(&state, &session_id, &bytes)
}

#[tauri::command]
pub fn finish_session_recording(
    app: AppHandle,
    state: tauri::State<'_, RecorderState>,
    session_id: String,
    duration_ms: u64,
    thumb_base64: Option<String>,
    resolution: Option<String>,
) -> Result<SessionData, String> {
    let root = sessions_root(&app)?;
    finish_recording_in(
        &root,
        &state,
        session_id,
        duration_ms,
        thumb_base64,
        resolution,
    )
}

#[tauri::command]
pub fn abort_session_recording(
    app: AppHandle,
    state: tauri::State<'_, RecorderState>,
    session_id: String,
) -> Result<(), String> {
    let root = sessions_root(&app)?;
    abort_recording_in(&root, &state, &session_id)
}

#[tauri::command]
pub fn list_sessions(
    app: AppHandle,
    state: tauri::State<'_, RecorderState>,
) -> Result<Vec<SessionData>, String> {
    let root = sessions_root(&app)?;
    let videos_dir = videos_sessions_dir(&app)?;
    list_sessions_in(&root, &videos_dir, &state)
}

#[tauri::command]
pub fn open_videos_folder(app: AppHandle) -> Result<String, String> {
    let dir = videos_sessions_dir(&app)?;

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open videos folder: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open videos folder: {e}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open videos folder: {e}"))?;
    }

    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn save_session(app: AppHandle, session: SessionData) -> Result<(), String> {
    validate_recording_resolution(session.resolution.as_deref())?;
    let dir = session_dir(&app, &session.id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_json_atomic(&dir.join("session.json"), &session)
}

#[tauri::command]
pub fn delete_session(app: AppHandle, session_id: String) -> Result<(), String> {
    let root = sessions_root(&app)?;
    let videos_dir = videos_sessions_dir(&app)?;
    delete_session_in(&root, &videos_dir, &session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    struct TempStorageEnv {
        base: PathBuf,
        sessions_root: PathBuf,
        videos_dir: PathBuf,
    }

    impl TempStorageEnv {
        fn new(label: &str) -> Self {
            let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let base = std::env::temp_dir().join(format!(
                "triage_storage_test_{}_{}_{}",
                label,
                std::process::id(),
                seq
            ));
            let _ = fs::remove_dir_all(&base);
            let sessions_root = base.join("appdata").join("sessions");
            let videos_dir = base.join("Videos").join("Triage").join("Sessions");
            fs::create_dir_all(&sessions_root).expect("create temp sessions root");
            fs::create_dir_all(&videos_dir).expect("create temp videos dir");
            Self {
                base,
                sessions_root,
                videos_dir,
            }
        }

        fn sessions_root(&self) -> &Path {
            &self.sessions_root
        }

        fn videos_dir(&self) -> &Path {
            &self.videos_dir
        }

        fn base(&self) -> &Path {
            &self.base
        }
    }

    impl Drop for TempStorageEnv {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.base);
        }
    }

    fn local_dt(year: i32, month: u32, day: u32, hour: u32, min: u32, sec: u32) -> DateTime<Local> {
        Local
            .with_ymd_and_hms(year, month, day, hour, min, sec)
            .single()
            .expect("valid local datetime")
    }

    #[test]
    fn videos_app_dir_uses_dev_sandbox_in_debug_builds() {
        if cfg!(debug_assertions) {
            assert_eq!(VIDEOS_APP_DIR, "Triage-Dev");
        } else {
            assert_eq!(VIDEOS_APP_DIR, "Triage");
        }
    }

    #[test]
    fn rejects_path_traversal_segments() {
        assert!(validate_segment("2026-12-23_10-30-00").is_ok());
        assert!(validate_segment("issue-01_start.png").is_ok());
        assert!(validate_segment("../evil").is_err());
        assert!(validate_segment("a/b").is_err());
        assert!(validate_segment("a\\b").is_err());
        assert!(validate_segment("").is_err());
    }

    #[test]
    fn validates_video_extensions_strictly() {
        assert_eq!(validate_video_extension(None).expect("default mp4"), "mp4");
        assert_eq!(validate_video_extension(Some("mp4")).expect("mp4"), "mp4");
        assert_eq!(validate_video_extension(Some("MP4")).expect("MP4"), "mp4");
        assert_eq!(validate_video_extension(Some("Mp4")).expect("Mp4"), "mp4");
        assert_eq!(
            validate_video_extension(Some("webm")).expect("webm"),
            "webm"
        );
        assert_eq!(
            validate_video_extension(Some("WEBM")).expect("WEBM"),
            "webm"
        );

        for invalid in ["", ".mp4", "mkv", "mov", "avi", "../mp4", "mp4/evil", "mp4\\evil"] {
            assert!(
                validate_video_extension(Some(invalid)).is_err(),
                "expected extension '{invalid}' to be rejected"
            );
        }
    }

    #[test]
    fn formats_12_hour_video_stem_and_handles_same_second_collisions() {
        let env = TempStorageEnv::new("naming");
        let pm_dt = local_dt(2026, 12, 24, 20, 5, 12);
        let am_dt = local_dt(2026, 1, 5, 9, 4, 3);

        assert_eq!(format_video_stem(pm_dt), "triage_12-24-2026_08-05-12PM");
        assert_eq!(format_video_stem(am_dt), "triage_01-05-2026_09-04-03AM");

        let first = unique_video_path(env.videos_dir(), pm_dt, "mp4");
        assert_eq!(
            first.file_name().and_then(|n| n.to_str()),
            Some("triage_12-24-2026_08-05-12PM.mp4")
        );
        fs::write(&first, b"first").expect("write first");

        let second = unique_video_path(env.videos_dir(), pm_dt, "mp4");
        assert_eq!(
            second.file_name().and_then(|n| n.to_str()),
            Some("triage_12-24-2026_08-05-12PM-2.mp4")
        );
        fs::write(&second, b"second").expect("write second");

        let third = unique_video_path(env.videos_dir(), pm_dt, "mp4");
        assert_eq!(
            third.file_name().and_then(|n| n.to_str()),
            Some("triage_12-24-2026_08-05-12PM-3.mp4")
        );
    }

    #[test]
    fn append_recording_chunk_flushes_and_writes_video_into_videos_dir_only() {
        let env = TempStorageEnv::new("bytes");
        let state = RecorderState::default();
        let id = "2026-12-24_20-05-12".to_string();
        let dt = local_dt(2026, 12, 24, 20, 5, 12);

        let started = start_recording_in(
            env.sessions_root(),
            env.videos_dir(),
            &state,
            id.clone(),
            dt,
            Some("mp4"),
        )
        .expect("start recording");
        assert_eq!(started.id, id);

        let expected_video = env
            .videos_dir()
            .join("triage_12-24-2026_08-05-12PM.mp4");
        assert_eq!(PathBuf::from(&started.video_path), expected_video);

        let total1 = append_chunk_bytes(&state, &id, b"ftyp").expect("chunk 1");
        assert_eq!(total1, 4);
        let total2 = append_chunk_bytes(&state, &id, b"0123456789").expect("chunk 2");
        assert_eq!(total2, 14);
        let total3 = append_chunk_bytes(&state, &id, b"abcdef").expect("chunk 3");
        assert_eq!(total3, 20);

        // Chunks are flushed immediately so on-disk file length matches accumulated bytes.
        let on_disk_len = fs::metadata(&expected_video)
            .expect("recording metadata")
            .len();
        assert_eq!(on_disk_len, 20);

        let thumb_b64 = STANDARD.encode(b"fake-png-bytes");
        let session = finish_recording_in(
            env.sessions_root(),
            &state,
            id.clone(),
            2500,
            Some(thumb_b64),
            None,
        )
        .expect("finish recording");
        assert_eq!(session.id, id);
        assert_eq!(PathBuf::from(&session.video_path), expected_video);
        assert!(env.sessions_root().join(&id).join("session.json").is_file());
        assert!(env.sessions_root().join(&id).join("thumb.png").is_file());
        assert!(state.active.lock().unwrap().is_empty());

        // Videos/Triage/Sessions must contain ONLY video files.
        let video_entries: Vec<String> = fs::read_dir(env.videos_dir())
            .expect("read videos dir")
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        assert_eq!(video_entries, vec!["triage_12-24-2026_08-05-12PM.mp4"]);
    }

    #[test]
    fn finish_session_recording_rejects_and_deletes_zero_byte_video_and_session() {
        let env = TempStorageEnv::new("zero_bytes");
        let state = RecorderState::default();
        let id = "2026-12-24_12-05-00".to_string();
        let dt = local_dt(2026, 12, 24, 12, 5, 0);

        let started = start_recording_in(
            env.sessions_root(),
            env.videos_dir(),
            &state,
            id.clone(),
            dt,
            Some("mp4"),
        )
        .expect("start recording");
        let dir = env.sessions_root().join(&id);
        let video_path = PathBuf::from(&started.video_path);
        assert!(dir.is_dir());
        assert!(video_path.is_file());

        let err = finish_recording_in(env.sessions_root(), &state, id.clone(), 1200, None, None)
            .expect_err("0-byte recording must be rejected");
        assert!(
            err.contains("0 bytes written"),
            "expected clear 0-byte error message, got: {err}"
        );
        assert!(
            !video_path.exists(),
            "0-byte video file in Videos/Triage/Sessions should be removed"
        );
        assert!(!dir.exists(), "0-byte session directory should be removed");
        assert!(state.active.lock().unwrap().is_empty());
    }

    #[test]
    fn abort_session_recording_removes_partial_video_and_orphan_dir() {
        let env = TempStorageEnv::new("abort");
        let state = RecorderState::default();
        let id = "2026-12-24_12-10-00".to_string();
        let dt = local_dt(2026, 12, 24, 12, 10, 0);

        let started = start_recording_in(
            env.sessions_root(),
            env.videos_dir(),
            &state,
            id.clone(),
            dt,
            Some("webm"),
        )
        .expect("start recording");
        append_chunk_bytes(&state, &id, b"partial").expect("partial chunk");
        let dir = env.sessions_root().join(&id);
        let video_path = PathBuf::from(&started.video_path);
        assert!(dir.is_dir());
        assert!(video_path.is_file());

        abort_recording_in(env.sessions_root(), &state, &id).expect("abort recording");
        assert!(
            !video_path.exists(),
            "aborted video file in Videos/Triage/Sessions should be deleted"
        );
        assert!(!dir.exists(), "aborted session directory should be deleted");
        assert!(state.active.lock().unwrap().is_empty());
    }

    #[test]
    fn delete_session_removes_video_and_metadata_and_guards_external_paths() {
        let env = TempStorageEnv::new("delete");
        let state = RecorderState::default();
        let id = "2026-12-24_20-15-00".to_string();
        let dt = local_dt(2026, 12, 24, 20, 15, 0);

        let started = start_recording_in(
            env.sessions_root(),
            env.videos_dir(),
            &state,
            id.clone(),
            dt,
            Some("mp4"),
        )
        .expect("start recording");
        append_chunk_bytes(&state, &id, b"video-payload").expect("write chunk");
        let session =
            finish_recording_in(env.sessions_root(), &state, id.clone(), 4000, None, None)
                .expect("finish recording");
        let video_path = PathBuf::from(&started.video_path);
        let meta_dir = env.sessions_root().join(&id);
        assert!(video_path.is_file());
        assert!(meta_dir.join("session.json").is_file());
        assert_eq!(PathBuf::from(&session.video_path), video_path);

        // Normal synced delete removes both the video in Videos/Triage/Sessions and the metadata dir.
        delete_session_in(env.sessions_root(), env.videos_dir(), &id).expect("delete session");
        assert!(!video_path.exists(), "video file should be deleted");
        assert!(!meta_dir.exists(), "session metadata dir should be deleted");

        // External file outside allowed directories must NEVER be deleted.
        let external_file = env.base().join("external-important.mp4");
        fs::write(&external_file, b"keep-me").expect("create external file");

        let other_session_dir = env.sessions_root().join("2026-12-24_19-00-00");
        fs::create_dir_all(&other_session_dir).expect("create other session dir");
        let other_video = other_session_dir.join("recording.webm");
        fs::write(&other_video, b"other-session-video").expect("create other session video");

        let malicious_id = "2026-12-24_20-20-00";
        let malicious_dir = env.sessions_root().join(malicious_id);
        fs::create_dir_all(&malicious_dir).expect("create malicious session dir");

        // Guard rejects direct external path, traversal path, and another session's folder.
        let traversal_path = env
            .videos_dir()
            .join("..")
            .join("..")
            .join("..")
            .join("external-important.mp4");
        assert!(resolve_contained_video_path(&external_file, &[env.videos_dir(), &malicious_dir]).is_none());
        assert!(resolve_contained_video_path(&traversal_path, &[env.videos_dir(), &malicious_dir]).is_none());
        assert!(resolve_contained_video_path(&other_video, &[env.videos_dir(), &malicious_dir]).is_none());

        let tampered_session = SessionData {
            id: malicious_id.to_string(),
            title: "Tampered".to_string(),
            created_at: dt.to_rfc3339(),
            duration_ms: 1000,
            video_path: traversal_path.to_string_lossy().to_string(),
            thumb_path: None,
            resolution: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&malicious_dir.join("session.json"), &tampered_session)
            .expect("write tampered session");

        delete_session_in(env.sessions_root(), env.videos_dir(), malicious_id)
            .expect("delete tampered session metadata");
        assert!(
            external_file.is_file(),
            "external file outside allowed directories must NEVER be deleted"
        );
        assert!(
            other_video.is_file(),
            "another session's video must NEVER be deleted"
        );
        assert!(
            !malicious_dir.exists(),
            "tampered session metadata dir should still be removed"
        );
    }

    #[test]
    fn list_sessions_prunes_stale_orphans_but_preserves_valid_and_active() {
        let env = TempStorageEnv::new("orphans");
        let state = RecorderState::default();
        let dt1 = local_dt(2026, 12, 24, 12, 15, 0);
        let dt2 = local_dt(2026, 12, 24, 12, 16, 0);

        // 1. Valid completed session
        let valid_id = "2026-12-24_12-15-00".to_string();
        start_recording_in(
            env.sessions_root(),
            env.videos_dir(),
            &state,
            valid_id.clone(),
            dt1,
            Some("mp4"),
        )
        .expect("start valid");
        append_chunk_bytes(&state, &valid_id, b"frame-data").expect("write valid");
        finish_recording_in(
            env.sessions_root(),
            &state,
            valid_id.clone(),
            3000,
            None,
            None,
        )
        .expect("finish valid");

        // 2. Currently active recording session (no session.json yet)
        let active_id = "2026-12-24_12-16-00".to_string();
        start_recording_in(
            env.sessions_root(),
            env.videos_dir(),
            &state,
            active_id.clone(),
            dt2,
            Some("mp4"),
        )
        .expect("start active");
        append_chunk_bytes(&state, &active_id, b"live-chunk").expect("write active");

        // 3. Stale orphan folders missing session.json (not in active map)
        let orphan_empty = env.sessions_root().join("2026-12-24_11-00-00");
        fs::create_dir_all(&orphan_empty).expect("create empty orphan");
        let orphan_zero_webm = env.sessions_root().join("2026-12-24_11-01-00");
        fs::create_dir_all(&orphan_zero_webm).expect("create zero-byte orphan");
        File::create(orphan_zero_webm.join("recording.webm")).expect("create 0-byte webm");

        let sessions =
            list_sessions_in(env.sessions_root(), env.videos_dir(), &state).expect("list sessions");
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, valid_id);

        assert!(
            env.sessions_root().join(&valid_id).is_dir(),
            "valid session preserved"
        );
        assert!(
            env.sessions_root().join(&active_id).is_dir(),
            "active recording directory must never be pruned"
        );
        assert!(!orphan_empty.exists(), "empty orphan directory should be pruned");
        assert!(
            !orphan_zero_webm.exists(),
            "0-byte orphan directory should be pruned"
        );
    }

    #[test]
    fn legacy_session_json_with_removed_fields_deserializes_cleanly() {
        let legacy_json = r#"{
            "id": "2026-12-20_09-15-00",
            "title": "Legacy Checkout Pass",
            "createdAt": "2026-12-20T09:15:00+00:00",
            "durationMs": 145000,
            "videoPath": "/recordings/2026-12-20_09-15-00/recording.webm",
            "thumbPath": "/recordings/2026-12-20_09-15-00/thumb.png",
            "lastExportDir": "/exports/old-bundle",
            "ranges": [
                {
                    "id": "range-1",
                    "startMs": 82000,
                    "endMs": 107000,
                    "tag": "Bug",
                    "comment": "Apply Coupon clears the shipping dropdown.",
                    "annotations": [
                        {
                            "id": "ann-1",
                            "timestampMs": 90000,
                            "kind": "rect",
                            "x1": 0.1,
                            "y1": 0.2,
                            "x2": 0.5,
                            "y2": 0.6
                        }
                    ],
                    "pinnedFrames": [85000, 96000]
                }
            ]
        }"#;

        let session: SessionData =
            serde_json::from_str(legacy_json).expect("legacy session.json must deserialize");
        assert_eq!(session.id, "2026-12-20_09-15-00");
        assert_eq!(session.title, "Legacy Checkout Pass");
        assert_eq!(session.duration_ms, 145_000);
        assert_eq!(session.resolution, None);
        assert_eq!(session.ranges.len(), 1);
        assert_eq!(session.ranges[0].id, "range-1");
        assert_eq!(session.ranges[0].start_ms, 82_000);
        assert_eq!(session.ranges[0].end_ms, 107_000);
        assert_eq!(session.ranges[0].tag.as_deref(), Some("Bug"));
        assert_eq!(
            session.ranges[0].comment,
            "Apply Coupon clears the shipping dropdown."
        );

        // Re-serializing omits removed legacy fields and unset optional resolution cleanly.
        let serialized = serde_json::to_string(&session).expect("re-serialize session");
        assert!(!serialized.contains("annotations"));
        assert!(!serialized.contains("pinnedFrames"));
        assert!(!serialized.contains("lastExportDir"));
        assert!(!serialized.contains("resolution"));
    }

    #[test]
    fn list_sessions_migrates_legacy_appdata_video_preserving_webm_and_is_idempotent() {
        let env = TempStorageEnv::new("legacy_migrate");
        let state = RecorderState::default();

        // Create a legacy AppData session whose recording.webm lives inside appdata/sessions/<id>/.
        let id = "2026-12-24_20-05-12".to_string();
        let dt = local_dt(2026, 12, 24, 20, 5, 12);
        let session_dir = env.sessions_root().join(&id);
        fs::create_dir_all(&session_dir).expect("create legacy session dir");
        let legacy_video = session_dir.join("recording.webm");
        let thumb_path = session_dir.join("thumb.png");
        fs::write(&legacy_video, b"legacy-webm-bytes").expect("write legacy webm");
        fs::write(&thumb_path, b"legacy-thumb-bytes").expect("write legacy thumb");

        let legacy_session = SessionData {
            id: id.clone(),
            title: "Legacy QA Pass".to_string(),
            created_at: dt.to_rfc3339(),
            duration_ms: 12_500,
            video_path: legacy_video.to_string_lossy().to_string(),
            thumb_path: Some(thumb_path.to_string_lossy().to_string()),
            resolution: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&session_dir.join("session.json"), &legacy_session)
            .expect("write legacy session.json");

        // First list_sessions migrates the video into Videos/Triage/Sessions and updates session.json.
        let sessions_first = list_sessions_in(env.sessions_root(), env.videos_dir(), &state)
            .expect("first list_sessions");
        assert_eq!(sessions_first.len(), 1);

        let expected_video = env.videos_dir().join("triage_12-24-2026_08-05-12PM.webm");
        assert_eq!(PathBuf::from(&sessions_first[0].video_path), expected_video);
        assert!(expected_video.is_file(), "migrated .webm must exist in Videos/Triage/Sessions");
        assert_eq!(
            fs::read(&expected_video).expect("read migrated video"),
            b"legacy-webm-bytes"
        );
        assert!(!legacy_video.exists(), "original legacy video in AppData should be moved");
        assert!(thumb_path.is_file(), "thumb.png must stay in AppData");

        // Verify persisted session.json was atomically updated.
        let persisted_raw =
            fs::read_to_string(session_dir.join("session.json")).expect("read updated session.json");
        let persisted: SessionData =
            serde_json::from_str(&persisted_raw).expect("parse updated session.json");
        assert_eq!(PathBuf::from(&persisted.video_path), expected_video);

        // Second list_sessions is completely idempotent (no duplicate file or rename).
        let sessions_second = list_sessions_in(env.sessions_root(), env.videos_dir(), &state)
            .expect("second list_sessions");
        assert_eq!(sessions_second.len(), 1);
        assert_eq!(PathBuf::from(&sessions_second[0].video_path), expected_video);

        let video_entries: Vec<String> = fs::read_dir(env.videos_dir())
            .expect("read videos dir")
            .filter_map(|e| e.ok())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        assert_eq!(video_entries, vec!["triage_12-24-2026_08-05-12PM.webm"]);
    }

    #[test]
    fn list_sessions_migration_skips_active_and_falls_back_to_session_id_timestamp() {
        let env = TempStorageEnv::new("legacy_migrate_edge");
        let state = RecorderState::default();

        // 1. Legacy session with unparseable created_at falls back to session.id local timestamp.
        let fallback_id = "2026-01-05_09-04-03".to_string();
        let fallback_dir = env.sessions_root().join(&fallback_id);
        fs::create_dir_all(&fallback_dir).expect("create fallback dir");
        let fallback_video = fallback_dir.join("recording.mp4");
        fs::write(&fallback_video, b"legacy-mp4-bytes").expect("write legacy mp4");
        let fallback_session = SessionData {
            id: fallback_id.clone(),
            title: "Fallback Timestamp".to_string(),
            created_at: "not-a-timestamp".to_string(),
            duration_ms: 5_000,
            video_path: fallback_video.to_string_lossy().to_string(),
            thumb_path: None,
            resolution: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&fallback_dir.join("session.json"), &fallback_session)
            .expect("write fallback session.json");

        // 2. Finalizing session in ActiveRecordings must NOT be migrated while in progress.
        let finalizing_id = "2026-01-05_09-05-00".to_string();
        let finalizing_dir = env.sessions_root().join(&finalizing_id);
        fs::create_dir_all(&finalizing_dir).expect("create finalizing dir");
        let finalizing_video = finalizing_dir.join("recording.webm");
        fs::write(&finalizing_video, b"still-finalizing").expect("write finalizing webm");
        let finalizing_session = SessionData {
            id: finalizing_id.clone(),
            title: "Finalizing".to_string(),
            created_at: local_dt(2026, 1, 5, 9, 5, 0).to_rfc3339(),
            duration_ms: 2_000,
            video_path: finalizing_video.to_string_lossy().to_string(),
            thumb_path: None,
            resolution: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&finalizing_dir.join("session.json"), &finalizing_session)
            .expect("write finalizing session.json");
        state
            .active
            .lock()
            .unwrap()
            .insert(finalizing_id.clone(), RecordingEntry::Finalizing(finalizing_video.clone()));

        let sessions = list_sessions_in(env.sessions_root(), env.videos_dir(), &state)
            .expect("list sessions");
        assert_eq!(sessions.len(), 2);

        let expected_fallback = env.videos_dir().join("triage_01-05-2026_09-04-03AM.mp4");
        assert!(expected_fallback.is_file(), "fallback session should migrate preserving .mp4");
        assert!(!fallback_video.exists());

        assert!(
            finalizing_video.is_file(),
            "finalizing session in ActiveRecordings must not be migrated"
        );
    }

    #[test]
    fn validates_recording_resolutions_strictly() {
        assert_eq!(validate_recording_resolution(None).expect("none"), None);
        assert_eq!(
            validate_recording_resolution(Some("1080p")).expect("1080p"),
            Some("1080p".to_string())
        );
        assert_eq!(
            validate_recording_resolution(Some("1440p")).expect("1440p"),
            Some("1440p".to_string())
        );
        assert_eq!(
            validate_recording_resolution(Some("2160p")).expect("2160p"),
            Some("2160p".to_string())
        );

        for invalid in ["", "720p", "4K", "1080P", "auto", "../1080p"] {
            assert!(
                validate_recording_resolution(Some(invalid)).is_err(),
                "expected resolution '{invalid}' to be rejected"
            );
        }
    }

    #[test]
    fn finish_session_recording_persists_resolution_and_rejects_invalid() {
        let env = TempStorageEnv::new("resolution");
        let state = RecorderState::default();
        let id = "2026-12-26_15-30-00".to_string();
        let dt = local_dt(2026, 12, 26, 15, 30, 0);

        start_recording_in(
            env.sessions_root(),
            env.videos_dir(),
            &state,
            id.clone(),
            dt,
            Some("mp4"),
        )
        .expect("start recording");
        append_chunk_bytes(&state, &id, b"video-data").expect("write chunk");

        // Invalid resolution is rejected cleanly without dropping the active recording.
        let err = finish_recording_in(
            env.sessions_root(),
            &state,
            id.clone(),
            5000,
            None,
            Some("720p".to_string()),
        )
        .expect_err("invalid resolution must fail");
        assert!(err.contains("Unsupported recording resolution"));

        // Valid 1440p resolution persists to session.json.
        let session = finish_recording_in(
            env.sessions_root(),
            &state,
            id.clone(),
            5000,
            None,
            Some("1440p".to_string()),
        )
        .expect("finish recording with 1440p");
        assert_eq!(session.resolution.as_deref(), Some("1440p"));

        let raw = fs::read_to_string(env.sessions_root().join(&id).join("session.json"))
            .expect("read persisted session.json");
        assert!(raw.contains("\"resolution\": \"1440p\""));
        let persisted: SessionData =
            serde_json::from_str(&raw).expect("deserialize persisted session");
        assert_eq!(persisted.resolution.as_deref(), Some("1440p"));
    }
}

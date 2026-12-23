use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub struct ActiveWriter {
    pub file: File,
    pub bytes_written: u64,
}

pub enum RecordingEntry {
    Active(ActiveWriter),
    /// Keeps the session ID protected from orphan pruning while closing/finalizing on disk.
    Finalizing,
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
pub struct FrameAnnotation {
    pub id: String,
    pub timestamp_ms: u64,
    pub kind: String, // "rect" | "arrow"
    pub x1: f64,      // normalized 0..1
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackRange {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub tag: Option<String>, // "Bug" | "UI" | "Behavior"
    pub comment: String,
    #[serde(default)]
    pub annotations: Vec<FrameAnnotation>,
    #[serde(default)]
    pub pinned_frames: Vec<u64>,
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
    #[serde(default)]
    pub ranges: Vec<FeedbackRange>,
    pub last_export_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedRecording {
    pub id: String,
    pub video_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFrame {
    pub filename: String,
    pub png_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub bundle_dir: String,
    pub feedback_path: String,
    pub frame_count: usize,
}

fn sessions_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?
        .join("sessions");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create sessions dir: {e}"))?;
    Ok(dir)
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

fn write_json_atomic(path: &Path, data: &SessionData) -> Result<(), String> {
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
    root: &Path,
    state: &RecorderState,
    id: String,
) -> Result<StartedRecording, String> {
    validate_segment(&id)?;
    let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;

    let dir = root.join(&id);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating session dir: {e}"))?;

    let video_path = dir.join("recording.webm");
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&video_path)
        .map_err(|e| format!("Failed creating recording file: {e}"))?;

    guard.insert(
        id.clone(),
        RecordingEntry::Active(ActiveWriter {
            file,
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
    root: &Path,
    state: &RecorderState,
    session_id: String,
    duration_ms: u64,
    thumb_base64: Option<String>,
) -> Result<SessionData, String> {
    validate_segment(&session_id)?;
    let _cleanup_guard = ActiveCleanupGuard {
        state,
        session_id: session_id.clone(),
    };

    {
        let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
        let previous = guard.insert(session_id.clone(), RecordingEntry::Finalizing);
        if let Some(RecordingEntry::Active(mut writer)) = previous {
            let _ = writer.file.flush();
            let _ = writer.file.sync_all();
            // Drop writer here so the OS file handle closes before any directory removal.
        }
    }

    let dir = root.join(&session_id);
    let video_path = dir.join("recording.webm");
    let file_size = fs::metadata(&video_path).map(|m| m.len()).unwrap_or(0);
    if file_size == 0 {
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
        ranges: Vec::new(),
        last_export_dir: None,
    };

    write_json_atomic(&dir.join("session.json"), &session)?;
    Ok(session)
}

fn abort_recording_in(
    root: &Path,
    state: &RecorderState,
    session_id: &str,
) -> Result<(), String> {
    validate_segment(session_id)?;
    {
        let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
        if let Some(RecordingEntry::Active(mut writer)) = guard.remove(session_id) {
            let _ = writer.file.flush();
            // Drop writer here so the OS file handle closes before removing the directory.
        }
    }

    let dir = root.join(session_id);
    if dir.exists() && !dir.join("session.json").is_file() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Failed cleaning up aborted session: {e}"))?;
    }
    Ok(())
}

fn list_sessions_in(root: &Path, state: &RecorderState) -> Result<Vec<SessionData>, String> {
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
        let meta_path = path.join("session.json");
        if meta_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&meta_path) {
                if let Ok(session) = serde_json::from_str::<SessionData>(&raw) {
                    sessions.push(session);
                }
            }
        } else {
            let guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
            let is_active = entry
                .file_name()
                .to_str()
                .map(|name| guard.contains_key(name))
                .unwrap_or(false);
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
) -> Result<StartedRecording, String> {
    let root = sessions_root(&app)?;
    let id = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    start_recording_in(&root, &state, id)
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
) -> Result<SessionData, String> {
    let root = sessions_root(&app)?;
    finish_recording_in(&root, &state, session_id, duration_ms, thumb_base64)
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
    list_sessions_in(&root, &state)
}

#[tauri::command]
pub fn save_session(app: AppHandle, session: SessionData) -> Result<(), String> {
    let dir = session_dir(&app, &session.id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_json_atomic(&dir.join("session.json"), &session)
}

#[tauri::command]
pub fn delete_session(app: AppHandle, session_id: String) -> Result<(), String> {
    let dir = session_dir(&app, &session_id)?;
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("Failed deleting session: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn export_ai_bundle(
    target_dir: String,
    folder_name: String,
    feedback_md: String,
    frames: Vec<ExportFrame>,
) -> Result<ExportResult, String> {
    validate_segment(&folder_name)?;
    let base = PathBuf::from(&target_dir);
    if !base.is_dir() {
        return Err("Export target directory does not exist".into());
    }

    let bundle_dir = base.join(&folder_name);
    let frames_dir = bundle_dir.join("frames");
    fs::create_dir_all(&frames_dir).map_err(|e| format!("Failed creating export folder: {e}"))?;

    for frame in &frames {
        validate_segment(&frame.filename)?;
        let cleaned = frame
            .png_base64
            .strip_prefix("data:image/png;base64,")
            .unwrap_or(&frame.png_base64);
        let bytes = STANDARD
            .decode(cleaned)
            .map_err(|e| format!("Invalid PNG data for {}: {e}", frame.filename))?;
        fs::write(frames_dir.join(&frame.filename), bytes)
            .map_err(|e| format!("Failed writing frame {}: {e}", frame.filename))?;
    }

    let feedback_path = bundle_dir.join("FEEDBACK.md");
    fs::write(&feedback_path, feedback_md)
        .map_err(|e| format!("Failed writing FEEDBACK.md: {e}"))?;

    Ok(ExportResult {
        bundle_dir: bundle_dir.to_string_lossy().to_string(),
        feedback_path: feedback_path.to_string_lossy().to_string(),
        frame_count: frames.len(),
    })
}

#[tauri::command]
pub fn open_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    struct TempSessionsRoot(PathBuf);

    impl TempSessionsRoot {
        fn new(label: &str) -> Self {
            let seq = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "triage_storage_test_{}_{}_{}",
                label,
                std::process::id(),
                seq
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("create temp sessions root");
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempSessionsRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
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
    fn append_recording_chunk_flushes_and_accumulates_bytes_written() {
        let root = TempSessionsRoot::new("bytes");
        let state = RecorderState::default();
        let id = "2026-12-23_12-00-01".to_string();

        let started = start_recording_in(root.path(), &state, id.clone()).expect("start recording");
        assert_eq!(started.id, id);

        let total1 = append_chunk_bytes(&state, &id, b"webm").expect("chunk 1");
        assert_eq!(total1, 4);
        let total2 = append_chunk_bytes(&state, &id, b"0123456789").expect("chunk 2");
        assert_eq!(total2, 14);
        let total3 = append_chunk_bytes(&state, &id, b"abcdef").expect("chunk 3");
        assert_eq!(total3, 20);

        // Chunks are flushed immediately so on-disk file length matches accumulated bytes.
        let on_disk_len = fs::metadata(root.path().join(&id).join("recording.webm"))
            .expect("recording metadata")
            .len();
        assert_eq!(on_disk_len, 20);

        let session = finish_recording_in(root.path(), &state, id.clone(), 2500, None)
            .expect("finish recording");
        assert_eq!(session.id, id);
        assert!(root.path().join(&id).join("session.json").is_file());
        assert!(state.active.lock().unwrap().is_empty());
    }

    #[test]
    fn finish_session_recording_rejects_and_deletes_zero_byte_session() {
        let root = TempSessionsRoot::new("zero_bytes");
        let state = RecorderState::default();
        let id = "2026-12-23_12-05-00".to_string();

        start_recording_in(root.path(), &state, id.clone()).expect("start recording");
        let dir = root.path().join(&id);
        assert!(dir.is_dir());

        let err = finish_recording_in(root.path(), &state, id.clone(), 1200, None)
            .expect_err("0-byte recording must be rejected");
        assert!(
            err.contains("0 bytes written"),
            "expected clear 0-byte error message, got: {err}"
        );
        assert!(!dir.exists(), "0-byte session directory should be removed");
        assert!(state.active.lock().unwrap().is_empty());
    }

    #[test]
    fn abort_session_recording_removes_partial_orphan_dir() {
        let root = TempSessionsRoot::new("abort");
        let state = RecorderState::default();
        let id = "2026-12-23_12-10-00".to_string();

        start_recording_in(root.path(), &state, id.clone()).expect("start recording");
        append_chunk_bytes(&state, &id, b"partial").expect("partial chunk");
        let dir = root.path().join(&id);
        assert!(dir.is_dir());

        abort_recording_in(root.path(), &state, &id).expect("abort recording");
        assert!(!dir.exists(), "aborted session directory should be deleted");
        assert!(state.active.lock().unwrap().is_empty());
    }

    #[test]
    fn list_sessions_prunes_stale_orphans_but_preserves_valid_and_active() {
        let root = TempSessionsRoot::new("orphans");
        let state = RecorderState::default();

        // 1. Valid completed session
        let valid_id = "2026-12-23_12-15-00".to_string();
        start_recording_in(root.path(), &state, valid_id.clone()).expect("start valid");
        append_chunk_bytes(&state, &valid_id, b"frame-data").expect("write valid");
        finish_recording_in(root.path(), &state, valid_id.clone(), 3000, None)
            .expect("finish valid");

        // 2. Currently active recording session (no session.json yet)
        let active_id = "2026-12-23_12-16-00".to_string();
        start_recording_in(root.path(), &state, active_id.clone()).expect("start active");
        append_chunk_bytes(&state, &active_id, b"live-chunk").expect("write active");

        // 3. Stale orphan folders missing session.json (not in active map)
        let orphan_empty = root.path().join("2026-12-23_11-00-00");
        fs::create_dir_all(&orphan_empty).expect("create empty orphan");
        let orphan_zero_webm = root.path().join("2026-12-23_11-01-00");
        fs::create_dir_all(&orphan_zero_webm).expect("create zero-byte orphan");
        File::create(orphan_zero_webm.join("recording.webm")).expect("create 0-byte webm");

        let sessions = list_sessions_in(root.path(), &state).expect("list sessions");
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, valid_id);

        assert!(root.path().join(&valid_id).is_dir(), "valid session preserved");
        assert!(
            root.path().join(&active_id).is_dir(),
            "active recording directory must never be pruned"
        );
        assert!(!orphan_empty.exists(), "empty orphan directory should be pruned");
        assert!(
            !orphan_zero_webm.exists(),
            "0-byte orphan directory should be pruned"
        );
    }
}

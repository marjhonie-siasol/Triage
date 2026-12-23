use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub struct RecorderState {
    pub active: Mutex<Option<(String, File)>>,
}

impl Default for RecorderState {
    fn default() -> Self {
        Self {
            active: Mutex::new(None),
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
    pub pins: Vec<u64>,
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

#[tauri::command]
pub fn start_session_recording(
    app: AppHandle,
    state: tauri::State<'_, RecorderState>,
) -> Result<StartedRecording, String> {
    let id = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    let dir = session_dir(&app, &id)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating session dir: {e}"))?;

    let video_path = dir.join("recording.webm");
    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&video_path)
        .map_err(|e| format!("Failed creating recording file: {e}"))?;

    let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
    *guard = Some((id.clone(), file));

    Ok(StartedRecording {
        id,
        video_path: video_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub fn append_recording_chunk(
    state: tauri::State<'_, RecorderState>,
    session_id: String,
    chunk_base64: String,
) -> Result<(), String> {
    let bytes = STANDARD
        .decode(chunk_base64)
        .map_err(|e| format!("Invalid chunk encoding: {e}"))?;

    let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
    match guard.as_mut() {
        Some((active_id, file)) if active_id == &session_id => {
            file.write_all(&bytes)
                .map_err(|e| format!("Failed writing video chunk: {e}"))?;
            Ok(())
        }
        _ => Err("No active recording for this session".into()),
    }
}

#[tauri::command]
pub fn finish_session_recording(
    app: AppHandle,
    state: tauri::State<'_, RecorderState>,
    session_id: String,
    duration_ms: u64,
    pins: Vec<u64>,
    thumb_base64: Option<String>,
) -> Result<SessionData, String> {
    {
        let mut guard = state.active.lock().map_err(|_| "Recorder mutex poisoned")?;
        if let Some((active_id, mut file)) = guard.take() {
            if active_id == session_id {
                let _ = file.flush();
            }
        }
    }

    let dir = session_dir(&app, &session_id)?;
    let video_path = dir.join("recording.webm");

    let thumb_path = if let Some(b64) = thumb_base64 {
        let cleaned = b64.strip_prefix("data:image/png;base64,").unwrap_or(&b64);
        if let Ok(bytes) = STANDARD.decode(cleaned) {
            let p = dir.join("thumb.png");
            fs::write(&p, bytes).ok().map(|_| p.to_string_lossy().to_string())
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
        pins,
        ranges: Vec::new(),
        last_export_dir: None,
    };

    write_json_atomic(&dir.join("session.json"), &session)?;
    Ok(session)
}

#[tauri::command]
pub fn list_sessions(app: AppHandle) -> Result<Vec<SessionData>, String> {
    let root = sessions_root(&app)?;
    let mut sessions = Vec::new();

    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        let meta_path = entry.path().join("session.json");
        if meta_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&meta_path) {
                if let Ok(session) = serde_json::from_str::<SessionData>(&raw) {
                    sessions.push(session);
                }
            }
        }
    }

    sessions.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(sessions)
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

    #[test]
    fn rejects_path_traversal_segments() {
        assert!(validate_segment("2026-12-23_10-30-00").is_ok());
        assert!(validate_segment("issue-01_start.png").is_ok());
        assert!(validate_segment("../evil").is_err());
        assert!(validate_segment("a/b").is_err());
        assert!(validate_segment("a\\b").is_err());
        assert!(validate_segment("").is_err());
    }
}

use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use serde::{Deserialize, Serialize};
use std::fmt::Write;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::capture::NativeCaptureState;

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame_rate: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system_audio: Option<bool>,
    #[serde(default)]
    pub ranges: Vec<FeedbackRange>,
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

pub fn validate_frame_rate(frame_rate: Option<u32>) -> Result<Option<u32>, String> {
    match frame_rate {
        None => Ok(None),
        Some(30) => Ok(Some(30)),
        Some(60) => Ok(Some(60)),
        Some(other) => Err(format!(
            "Unsupported recording frame rate '{other}': only 30 and 60 are allowed"
        )),
    }
}

pub(crate) fn format_video_stem(
    dt: DateTime<Local>,
    resolution: Option<&str>,
    frame_rate: Option<u32>,
) -> String {
    let mut stem = dt.format("triage_%m-%d-%Y_%I-%M-%S%p").to_string();
    if let Ok(Some(valid_res)) = validate_recording_resolution(resolution) {
        stem.push('_');
        stem.push_str(&valid_res);
    }
    if let Ok(Some(valid_fps)) = validate_frame_rate(frame_rate) {
        let _ = write!(stem, "_{valid_fps}fps");
    }
    stem
}

pub(crate) fn unique_video_path(
    videos_dir: &Path,
    dt: DateTime<Local>,
    resolution: Option<&str>,
    frame_rate: Option<u32>,
    ext: &str,
) -> PathBuf {
    let stem = format_video_stem(dt, resolution, frame_rate);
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

pub(crate) fn write_json_atomic(path: &Path, data: &SessionData) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| format!("Failed writing temp session file: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("Failed committing session file: {e}"))?;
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
    let target_path = unique_video_path(
        videos_dir,
        timestamp,
        session.resolution.as_deref(),
        session.frame_rate,
        ext,
    );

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
    active_session_id: Option<&str>,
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
                    let is_active = active_session_id
                        .map(|active| {
                            dir_name.as_deref() == Some(active) || session.id.as_str() == active
                        })
                        .unwrap_or(false);
                    if !is_active {
                        migrate_legacy_session_video(&mut session, &path, &meta_path, videos_dir);
                    }
                    sessions.push(session);
                }
            }
        } else {
            let is_active = active_session_id
                .map(|active| dir_name.as_deref() == Some(active))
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
pub fn list_sessions(
    app: AppHandle,
    capture_state: tauri::State<'_, NativeCaptureState>,
) -> Result<Vec<SessionData>, String> {
    let root = sessions_root(&app)?;
    let videos_dir = videos_sessions_dir(&app)?;
    let active_id = capture_state.active_session_id();
    list_sessions_in(&root, &videos_dir, active_id.as_deref())
}

fn save_session_in(sessions_root: &Path, session: &SessionData) -> Result<(), String> {
    validate_recording_resolution(session.resolution.as_deref())?;
    validate_frame_rate(session.frame_rate)?;
    validate_segment(&session.id)?;
    let dir = sessions_root.join(&session.id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_json_atomic(&dir.join("session.json"), session)
}

#[tauri::command]
pub fn save_session(app: AppHandle, session: SessionData) -> Result<(), String> {
    let root = sessions_root(&app)?;
    save_session_in(&root, &session)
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
    use std::fs::File;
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

    fn persist_session(
        env: &TempStorageEnv,
        id: &str,
        dt: DateTime<Local>,
        resolution: Option<&str>,
        frame_rate: Option<u32>,
    ) -> (SessionData, PathBuf) {
        let video_path = unique_video_path(env.videos_dir(), dt, resolution, frame_rate, "mp4");
        fs::write(&video_path, b"mp4-payload").expect("write video");
        let dir = env.sessions_root().join(id);
        fs::create_dir_all(&dir).expect("create session dir");
        let session = SessionData {
            id: id.to_string(),
            title: format!("Session {}", dt.format("%b %d, %H:%M")),
            created_at: dt.to_rfc3339(),
            duration_ms: 4_000,
            video_path: video_path.to_string_lossy().to_string(),
            thumb_path: None,
            resolution: resolution.map(str::to_string),
            frame_rate,
            system_audio: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&dir.join("session.json"), &session).expect("write session.json");
        (session, video_path)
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

        for invalid in [
            "",
            ".mp4",
            "mkv",
            "mov",
            "avi",
            "../mp4",
            "mp4/evil",
            "mp4\\evil",
        ] {
            assert!(
                validate_video_extension(Some(invalid)).is_err(),
                "expected extension '{invalid}' to be rejected"
            );
        }
    }

    #[test]
    fn formats_12_hour_video_stem_with_resolution_and_fps_and_handles_same_second_collisions() {
        let env = TempStorageEnv::new("naming");
        let pm_dt = local_dt(2026, 12, 24, 20, 5, 12);
        let am_dt = local_dt(2026, 12, 27, 3, 28, 29);

        // Legacy stem without resolution/FPS metadata preserves existing format.
        assert_eq!(
            format_video_stem(pm_dt, None, None),
            "triage_12-24-2026_08-05-12PM"
        );
        assert_eq!(
            format_video_stem(am_dt, None, None),
            "triage_12-27-2026_03-28-29AM"
        );

        // Every supported resolution x frame-rate combination produces exact <res>_<fps>fps stems.
        for resolution in ["1080p", "1440p", "2160p"] {
            for fps in [30u32, 60u32] {
                let stem = format_video_stem(am_dt, Some(resolution), Some(fps));
                assert_eq!(
                    stem,
                    format!("triage_12-27-2026_03-28-29AM_{resolution}_{fps}fps")
                );
            }
        }

        // Exact documented examples.
        assert_eq!(
            unique_video_path(env.videos_dir(), am_dt, Some("1440p"), Some(60), "mp4")
                .file_name()
                .and_then(|n| n.to_str()),
            Some("triage_12-27-2026_03-28-29AM_1440p_60fps.mp4")
        );
        assert_eq!(
            unique_video_path(env.videos_dir(), am_dt, Some("1080p"), Some(30), "mp4")
                .file_name()
                .and_then(|n| n.to_str()),
            Some("triage_12-27-2026_03-28-29AM_1080p_30fps.mp4")
        );

        // Partial metadata (e.g. Sprint 8 sessions with resolution only) avoids fabricating FPS.
        assert_eq!(
            format_video_stem(am_dt, Some("1440p"), None),
            "triage_12-27-2026_03-28-29AM_1440p"
        );
        assert_eq!(
            format_video_stem(am_dt, None, Some(60)),
            "triage_12-27-2026_03-28-29AM_60fps"
        );

        // Invalid tokens are ignored defensively and never injected into filenames.
        assert_eq!(
            format_video_stem(am_dt, Some("../evil"), Some(120)),
            "triage_12-27-2026_03-28-29AM"
        );

        // Same-second collision suffixes (-2, -3) work with resolution + FPS.
        let first = unique_video_path(env.videos_dir(), am_dt, Some("1440p"), Some(60), "mp4");
        assert_eq!(
            first.file_name().and_then(|n| n.to_str()),
            Some("triage_12-27-2026_03-28-29AM_1440p_60fps.mp4")
        );
        fs::write(&first, b"first").expect("write first");

        let second = unique_video_path(env.videos_dir(), am_dt, Some("1440p"), Some(60), "mp4");
        assert_eq!(
            second.file_name().and_then(|n| n.to_str()),
            Some("triage_12-27-2026_03-28-29AM_1440p_60fps-2.mp4")
        );
        fs::write(&second, b"second").expect("write second");

        let third = unique_video_path(env.videos_dir(), am_dt, Some("1440p"), Some(60), "mp4");
        assert_eq!(
            third.file_name().and_then(|n| n.to_str()),
            Some("triage_12-27-2026_03-28-29AM_1440p_60fps-3.mp4")
        );

        // Same-second collision suffixes also remain intact for legacy metadata-less paths.
        let legacy_first = unique_video_path(env.videos_dir(), pm_dt, None, None, "mp4");
        assert_eq!(
            legacy_first.file_name().and_then(|n| n.to_str()),
            Some("triage_12-24-2026_08-05-12PM.mp4")
        );
        fs::write(&legacy_first, b"legacy-first").expect("write legacy first");

        let legacy_second = unique_video_path(env.videos_dir(), pm_dt, None, None, "mp4");
        assert_eq!(
            legacy_second.file_name().and_then(|n| n.to_str()),
            Some("triage_12-24-2026_08-05-12PM-2.mp4")
        );
    }

    #[test]
    fn unique_session_id_suffixes_collisions() {
        let env = TempStorageEnv::new("session_id");
        let base = "2026-12-27_14-00-00";
        assert_eq!(unique_session_id(env.sessions_root(), base), base);

        fs::create_dir_all(env.sessions_root().join(base)).expect("create first dir");
        assert_eq!(
            unique_session_id(env.sessions_root(), base),
            "2026-12-27_14-00-00-2"
        );
    }

    #[test]
    fn delete_session_removes_video_and_metadata_and_guards_external_paths() {
        let env = TempStorageEnv::new("delete");
        let id = "2026-12-24_20-15-00";
        let dt = local_dt(2026, 12, 24, 20, 15, 0);

        let (session, video_path) = persist_session(&env, id, dt, Some("1440p"), Some(60));
        let meta_dir = env.sessions_root().join(id);
        assert!(video_path.is_file());
        assert_eq!(
            video_path.file_name().and_then(|n| n.to_str()),
            Some("triage_12-24-2026_08-15-00PM_1440p_60fps.mp4")
        );
        assert!(meta_dir.join("session.json").is_file());
        assert_eq!(PathBuf::from(&session.video_path), video_path);

        // Normal synced delete removes both the video in Videos/Triage/Sessions and the metadata dir.
        delete_session_in(env.sessions_root(), env.videos_dir(), id).expect("delete session");
        assert!(!video_path.exists(), "video file should be deleted");
        assert!(!meta_dir.exists(), "session metadata dir should be deleted");

        // Legacy filename without resolution/FPS suffix also deletes cleanly.
        let legacy_id = "2026-12-24_20-16-00";
        let legacy_dt = local_dt(2026, 12, 24, 20, 16, 0);
        let (_, legacy_video_path) = persist_session(&env, legacy_id, legacy_dt, None, None);
        assert_eq!(
            legacy_video_path.file_name().and_then(|n| n.to_str()),
            Some("triage_12-24-2026_08-16-00PM.mp4")
        );
        delete_session_in(env.sessions_root(), env.videos_dir(), legacy_id)
            .expect("delete legacy session");
        assert!(!legacy_video_path.exists(), "legacy video should be deleted");
        assert!(
            !env.sessions_root().join(legacy_id).exists(),
            "legacy session metadata dir should be deleted"
        );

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

        let traversal_path = env
            .videos_dir()
            .join("..")
            .join("..")
            .join("..")
            .join("external-important.mp4");
        assert!(
            resolve_contained_video_path(&external_file, &[env.videos_dir(), &malicious_dir])
                .is_none()
        );
        assert!(
            resolve_contained_video_path(&traversal_path, &[env.videos_dir(), &malicious_dir])
                .is_none()
        );
        assert!(
            resolve_contained_video_path(&other_video, &[env.videos_dir(), &malicious_dir])
                .is_none()
        );

        let tampered_session = SessionData {
            id: malicious_id.to_string(),
            title: "Tampered".to_string(),
            created_at: dt.to_rfc3339(),
            duration_ms: 1000,
            video_path: traversal_path.to_string_lossy().to_string(),
            thumb_path: None,
            resolution: None,
            frame_rate: None,
            system_audio: None,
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
        let dt1 = local_dt(2026, 12, 24, 12, 15, 0);

        // 1. Valid completed session
        let valid_id = "2026-12-24_12-15-00";
        persist_session(&env, valid_id, dt1, Some("1440p"), Some(60));

        // 2. Active session directory without session.json yet
        let active_id = "2026-12-24_12-16-00";
        fs::create_dir_all(env.sessions_root().join(active_id)).expect("create active dir");

        // 3. Stale orphan folders missing session.json
        let orphan_empty = env.sessions_root().join("2026-12-24_11-00-00");
        fs::create_dir_all(&orphan_empty).expect("create empty orphan");
        let orphan_zero_webm = env.sessions_root().join("2026-12-24_11-01-00");
        fs::create_dir_all(&orphan_zero_webm).expect("create zero-byte orphan");
        File::create(orphan_zero_webm.join("recording.webm")).expect("create 0-byte webm");

        let sessions = list_sessions_in(env.sessions_root(), env.videos_dir(), Some(active_id))
            .expect("list sessions");
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, valid_id);
        assert_eq!(sessions[0].resolution.as_deref(), Some("1440p"));
        assert_eq!(sessions[0].frame_rate, Some(60));

        assert!(
            env.sessions_root().join(valid_id).is_dir(),
            "valid session preserved"
        );
        assert!(
            env.sessions_root().join(active_id).is_dir(),
            "active recording directory must never be pruned"
        );
        assert!(
            !orphan_empty.exists(),
            "empty orphan directory should be pruned"
        );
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
        assert_eq!(session.frame_rate, None);
        assert_eq!(session.system_audio, None);
        assert_eq!(session.ranges.len(), 1);
        assert_eq!(session.ranges[0].id, "range-1");
        assert_eq!(session.ranges[0].start_ms, 82_000);
        assert_eq!(session.ranges[0].end_ms, 107_000);
        assert_eq!(session.ranges[0].tag.as_deref(), Some("Bug"));
        assert_eq!(
            session.ranges[0].comment,
            "Apply Coupon clears the shipping dropdown."
        );

        let serialized = serde_json::to_string(&session).expect("re-serialize session");
        assert!(!serialized.contains("annotations"));
        assert!(!serialized.contains("pinnedFrames"));
        assert!(!serialized.contains("lastExportDir"));
        assert!(!serialized.contains("resolution"));
        assert!(!serialized.contains("frameRate"));
        assert!(!serialized.contains("systemAudio"));

        let mut with_meta = session;
        with_meta.resolution = Some("1440p".to_string());
        with_meta.frame_rate = Some(60);
        with_meta.system_audio = Some(true);
        let value = serde_json::to_value(&with_meta).expect("serialize session with metadata");
        assert_eq!(value["resolution"], "1440p");
        assert_eq!(value["frameRate"], 60);
        assert_eq!(value["systemAudio"], true);
    }

    #[test]
    fn list_sessions_migrates_legacy_appdata_video_preserving_webm_and_is_idempotent() {
        let env = TempStorageEnv::new("legacy_migrate");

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
            frame_rate: None,
            system_audio: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&session_dir.join("session.json"), &legacy_session)
            .expect("write legacy session.json");

        let sessions_first = list_sessions_in(env.sessions_root(), env.videos_dir(), None)
            .expect("first list_sessions");
        assert_eq!(sessions_first.len(), 1);

        let expected_video = env.videos_dir().join("triage_12-24-2026_08-05-12PM.webm");
        assert_eq!(PathBuf::from(&sessions_first[0].video_path), expected_video);
        assert!(
            expected_video.is_file(),
            "migrated .webm must exist in Videos/Triage/Sessions"
        );
        assert_eq!(
            fs::read(&expected_video).expect("read migrated video"),
            b"legacy-webm-bytes"
        );
        assert!(
            !legacy_video.exists(),
            "original legacy video in AppData should be moved"
        );
        assert!(thumb_path.is_file(), "thumb.png must stay in AppData");

        let persisted_raw = fs::read_to_string(session_dir.join("session.json"))
            .expect("read updated session.json");
        let persisted: SessionData =
            serde_json::from_str(&persisted_raw).expect("parse updated session.json");
        assert_eq!(PathBuf::from(&persisted.video_path), expected_video);

        // Second list_sessions is completely idempotent.
        let sessions_second = list_sessions_in(env.sessions_root(), env.videos_dir(), None)
            .expect("second list_sessions");
        assert_eq!(sessions_second.len(), 1);
        assert_eq!(
            PathBuf::from(&sessions_second[0].video_path),
            expected_video
        );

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
            frame_rate: None,
            system_audio: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&fallback_dir.join("session.json"), &fallback_session)
            .expect("write fallback session.json");

        // 2. Active session must NOT be migrated while recording/finalizing.
        let active_id = "2026-01-05_09-05-00".to_string();
        let active_dir = env.sessions_root().join(&active_id);
        fs::create_dir_all(&active_dir).expect("create active dir");
        let active_video = active_dir.join("recording.webm");
        fs::write(&active_video, b"still-active").expect("write active webm");
        let active_session = SessionData {
            id: active_id.clone(),
            title: "Active".to_string(),
            created_at: local_dt(2026, 1, 5, 9, 5, 0).to_rfc3339(),
            duration_ms: 2_000,
            video_path: active_video.to_string_lossy().to_string(),
            thumb_path: None,
            resolution: None,
            frame_rate: None,
            system_audio: None,
            ranges: Vec::new(),
        };
        write_json_atomic(&active_dir.join("session.json"), &active_session)
            .expect("write active session.json");

        let sessions = list_sessions_in(env.sessions_root(), env.videos_dir(), Some(&active_id))
            .expect("list sessions");
        assert_eq!(sessions.len(), 2);

        let expected_fallback = env.videos_dir().join("triage_01-05-2026_09-04-03AM.mp4");
        assert!(
            expected_fallback.is_file(),
            "fallback session should migrate preserving .mp4"
        );
        assert!(!fallback_video.exists());

        assert!(
            active_video.is_file(),
            "active session must not be migrated"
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
    fn validates_frame_rates_strictly_and_enforces_in_save_session() {
        assert_eq!(validate_frame_rate(None).expect("none"), None);
        assert_eq!(validate_frame_rate(Some(30)).expect("30 fps"), Some(30));
        assert_eq!(validate_frame_rate(Some(60)).expect("60 fps"), Some(60));

        for invalid in [0u32, 15, 24, 29, 45, 59, 120, 144] {
            assert!(
                validate_frame_rate(Some(invalid)).is_err(),
                "expected frame rate {invalid} to be rejected"
            );
        }

        let env = TempStorageEnv::new("save_fps");
        let dt = local_dt(2026, 12, 27, 3, 28, 29);

        let valid = SessionData {
            id: "2026-12-27_03-28-29".to_string(),
            title: "Valid Session".to_string(),
            created_at: dt.to_rfc3339(),
            duration_ms: 3_000,
            video_path: env
                .videos_dir()
                .join("triage_12-27-2026_03-28-29AM_1440p_60fps.mp4")
                .to_string_lossy()
                .to_string(),
            thumb_path: None,
            resolution: Some("1440p".to_string()),
            frame_rate: Some(60),
            system_audio: Some(true),
            ranges: Vec::new(),
        };
        save_session_in(env.sessions_root(), &valid).expect("valid save_session");

        let saved_raw = fs::read_to_string(
            env.sessions_root()
                .join("2026-12-27_03-28-29")
                .join("session.json"),
        )
        .expect("read saved session.json");
        let saved: SessionData = serde_json::from_str(&saved_raw).expect("parse saved session");
        assert_eq!(saved.frame_rate, Some(60));
        assert_eq!(saved.system_audio, Some(true));

        let mut invalid_fps = valid.clone();
        invalid_fps.id = "2026-12-27_03-28-30".to_string();
        invalid_fps.frame_rate = Some(120);
        assert!(
            save_session_in(env.sessions_root(), &invalid_fps).is_err(),
            "save_session must reject unsupported frame rate"
        );
        assert!(
            !env.sessions_root().join("2026-12-27_03-28-30").exists(),
            "rejected save_session must not create session dir"
        );

        let mut invalid_res = valid;
        invalid_res.id = "2026-12-27_03-28-31".to_string();
        invalid_res.resolution = Some("720p".to_string());
        assert!(
            save_session_in(env.sessions_root(), &invalid_res).is_err(),
            "save_session must reject unsupported resolution"
        );
        assert!(
            !env.sessions_root().join("2026-12-27_03-28-31").exists(),
            "rejected save_session with invalid resolution must not create session dir"
        );
    }

    #[test]
    fn session_system_audio_round_trips_and_deserializes_none_for_legacy_json() {
        let env = TempStorageEnv::new("system_audio");
        let dt = local_dt(2026, 12, 27, 4, 15, 0);

        for (suffix, flag) in [("audio-on", true), ("audio-off", false)] {
            let id = format!("2026-12-27_04-15-00-{suffix}");
            let session = SessionData {
                id: id.clone(),
                title: format!("Session {suffix}"),
                created_at: dt.to_rfc3339(),
                duration_ms: 5_000,
                video_path: env
                    .videos_dir()
                    .join(format!("triage_{suffix}.mp4"))
                    .to_string_lossy()
                    .to_string(),
                thumb_path: None,
                resolution: Some("1080p".to_string()),
                frame_rate: Some(60),
                system_audio: Some(flag),
                ranges: Vec::new(),
            };
            save_session_in(env.sessions_root(), &session).expect("save session with systemAudio");

            let raw = fs::read_to_string(env.sessions_root().join(&id).join("session.json"))
                .expect("read persisted session.json");
            let json: serde_json::Value =
                serde_json::from_str(&raw).expect("parse persisted session json");
            assert_eq!(json["systemAudio"], serde_json::Value::Bool(flag));

            let decoded: SessionData =
                serde_json::from_str(&raw).expect("round-trip SessionData");
            assert_eq!(decoded.system_audio, Some(flag));
        }

        // Legacy session.json without `systemAudio` deserializes cleanly as `None` and omits the key on re-save.
        let legacy_raw = r#"{
            "id": "2026-12-26_20-00-00",
            "title": "Legacy Session",
            "createdAt": "2026-12-26T20:00:00+00:00",
            "durationMs": 8000,
            "videoPath": "/recordings/legacy.mp4",
            "thumbPath": null,
            "resolution": "1440p",
            "frameRate": 30,
            "ranges": []
        }"#;
        let legacy: SessionData =
            serde_json::from_str(legacy_raw).expect("deserialize legacy session without systemAudio");
        assert_eq!(legacy.system_audio, None);
        assert_eq!(legacy.resolution.as_deref(), Some("1440p"));
        assert_eq!(legacy.frame_rate, Some(30));

        let reserialized = serde_json::to_value(&legacy).expect("reserialize legacy session");
        assert!(reserialized.get("systemAudio").is_none());
    }
}

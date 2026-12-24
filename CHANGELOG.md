# Changelog

All notable changes to Triage are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`), and entries follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Added direct video storage under `Videos\Triage\Sessions\` with human-readable local 12-hour filenames (`triage_MM-DD-YYYY_hh-mm-ssAM/PM.<ext>`) and collision suffixing, while keeping `session.json` and `thumb.png` in internal app data (`$VIDEO/Triage/Sessions/**` added to Tauri `assetProtocol.scope`).
- Added automatic, idempotent legacy recording migration during `list_sessions` to move older app-data videos into `Videos\Triage\Sessions\` (cross-drive safe move, atomic `session.json` update, preserving original `.webm`/`.mp4` extensions, and skipping active recordings).
- Added the `open_videos_folder` Tauri command, uniform `src/assets/icons/folder.svg` icon, and quiet secondary **Videos folder** shortcut button in `HomeView`.
- Added TypeScript and Rust unit tests covering MP4-first capture format selection (`src/lib/capture.test.ts`), `Videos/Triage/Sessions` naming/containment/cleanup, legacy migration idempotency, and `.mp4`/`.webm` prompt formatting.
- Adopted a matte-graphite startup UI theme across `HomeView`, `RecordingView`, `EditorView`, `Timeline`, `RecordingPill`, `AnnotationOverlay`, and `src/index.css` with a monochrome `#0A0A0A`–`#262626` surface ramp, crisp `1px` structural hairlines, high-contrast `#E5E5E5` primary CTAs, restrained semantic accents (`#00BB7F` emerald, `#F59E0B` amber, `#FF6568` coral), `Segoe UI` + `Consolas` tabular typography, and a quiet `Triage v0.1.0` footer.
- Added SemVer versioning infrastructure with a root `VERSION` file (`0.1.0`) and `CHANGELOG.md` kept in sync with `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`.
- Added a local-recording setup notice in `HomeView` and a dedicated `RecordingView` with a live elapsed timer, live bytes-written indicator (`formatBytes`), local-disk status copy, and direct **Stop recording** control.
- Added `abort_session_recording` and Rust/TypeScript unit tests covering native Win32 border color/geometry/lifecycle, live byte accumulation, 0-byte session rejection, stale orphan pruning, and `formatBytes`.
- Added `PromptReadyModal` and `buildPlainPrompt` (`src/lib/prompt.ts`) to preview and copy a structured plain-text prompt (recording path, duration, AI timestamp/`ffmpeg` instruction, and chronologically sorted `[start – end]` feedback notes with zero raw Markdown symbols) directly to the clipboard for Claude Code, Antigravity, or Codex.
- Added unit tests for `buildPlainPrompt` and `sortFeedbackRanges` (`src/lib/prompt.test.ts`), plus a Rust unit test verifying backward-compatible deserialization of legacy `session.json` fields (`annotations`, `pinnedFrames`, `lastExportDir`).

### Changed
- Updated screen capture (`src/lib/capture.ts`) to prefer `.mp4` (`H.264/AVC1`) recording with automatic `.webm` fallback and strict extension validation (`"mp4"` / `"webm"`).
- Synchronized session cleanup so aborting a capture, rejecting 0-byte recordings, or deleting a session deletes both internal metadata and the corresponding video file in `Videos\Triage\Sessions\` under canonical path-containment guards.
- Updated `PromptReadyModal`, `buildPlainPrompt` (`src/lib/prompt.ts`), `HomeView`, `RecordingView`, and `README.md` with format-agnostic video review wording (`.mp4` primary / `.webm` fallback) and `Videos\Triage\Sessions\` storage documentation.
- Replaced `lucide-react` with a uniform 1:1 transparent monochrome SVG icon system (`<TriageIcon />` backed by `src/assets/icons/*.svg`) and standardized on `public/logo.svg`.
- Streamlined the floating `RecordingPill` (`248x44`, pre-created statically in `tauri.conf.json`) into a compact matte-graphite status bar with a coral `REC` indicator, `Consolas` tabular elapsed timer, live bytes saved readout, drag region permission (`core:window:allow-start-dragging`), and direct **Stop** button.
- Replaced the 4 WebView2 border-strip windows with 4 lightweight native Win32 layered click-through border windows (`#FF6568`, `WDA_EXCLUDEFROMCAPTURE`) managed on a dedicated Win32 message-loop thread, and removed the unused `?view=edge` route and `.overlay-edge` CSS.
- Streamlined `EditorView` around video playback, `[start, end]` timeline pinning (`I` / `O`), feedback notes, and a monochrome **Prompt Ready** primary action button (disabled cleanly when there are no ranges).
- Updated `HomeView` copy and `README.md` to document the silent-record → pin & write feedback → **Prompt Ready** & **Copy** workflow, including direct `.webm` reading for video-capable agents (Antigravity) and `ffmpeg` timestamp inspection for terminal agents (Claude Code, Codex).
- Simplified `SessionData` and `FeedbackRange` models in TypeScript and Rust while preserving backward-compatible loading of previously saved sessions.

### Fixed
- Eliminated the Windows WebView2 STA deadlock on recording start/stop by converting `start_recording_overlays` and `stop_recording_overlays` to `async` Tauri commands, eliminating runtime `WebviewWindowBuilder` calls for overlays, and shutting down the pre-created hidden pill and native border thread cleanly when the main window closes.
- Fixed stalled and 0-byte recording sessions by transitioning into `RecordingView` immediately when `MediaRecorder` starts, flushing and reporting live `bytes_written` on every chunk, rejecting and deleting 0-byte `recording.webm` folders in `finish_session_recording`, and pruning stale orphan directories missing `session.json` in `list_sessions` without touching active recordings.
- Fixed recording capture freezing after `Alt+Tab` window switches by replacing the fullscreen transparent border overlay with 4 thin `4px` click-through edge strips and preventing background WebView2 throttling when the main window minimizes during capture.

### Removed
- Removed the `F9` (live recording pin) and `F10` (stop recording) global shortcuts, `tauri-plugin-global-shortcut`, and their UI hints in favor of explicit on-screen recording controls and timeline pinning in the editor.
- Removed the folder-export AI bundle pipeline (`export_ai_bundle`, `open_in_explorer`, `ExportFrame`, `ExportResult`, `src/lib/exporter.ts`, `src/lib/exporter.test.ts`, and export formatting helpers in `src/lib/format.ts`) along with `tauri-plugin-dialog`, `@tauri-apps/plugin-dialog`, and the `dialog:default` capability.
- Removed frame drawing and pinning UI (`src/components/AnnotationOverlay.tsx`, Box, Arrow, and Pin frame tools) and pruned 6 unused SVG icons (`arrow-up-right`, `bookmark`, `box`, `download`, `flag`, `folder`) from `src/assets/icons/` and `src/lib/icons.ts`.

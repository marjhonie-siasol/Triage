# Changelog

All notable changes to Triage are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`), and entries follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

<!-- Upcoming changes targeting dev go here. -->

## [0.1.0] - 2026-12-24

Initial Beta release of **Triage** — a local QA screen recorder and timeline feedback tool for AI coding agents.

### Added
- **Matte-graphite desktop UI & uniform SVG icons:** Built a cohesive matte-graphite interface (`#0A0A0A`–`#262626` surface ramp, `1px` structural hairlines, high-contrast `#E5E5E5` primary CTAs, restrained semantic accents, `Segoe UI` + `Consolas` tabular typography, and quiet `Triage v0.1.0` footer) backed by a uniform `24x24` transparent monochrome SVG icon system (`<TriageIcon />` and `public/logo.svg`).
- **Native Win32 recording border & floating pill:** Added silent local screen/window capture with 4 lightweight native Win32 borderless click-through edge windows (`#FF6568`, excluded from capture via `WDA_EXCLUDEFROMCAPTURE`) running on a dedicated Win32 message-loop thread, paired with a draggable floating `RecordingPill` (`248x44`) and dedicated `RecordingView` showing live elapsed time, live bytes written, and direct **Stop** controls without WebView2 STA deadlocks or `Alt+Tab` capture throttling.
- **MP4-primary / WebM-fallback capture & `Videos/Triage/Sessions/` storage:** Added local recording preferring `.mp4` (`H.264/AVC1`) with automatic `.webm` fallback, saving playable videos directly to `Videos/Triage/Sessions/` with readable local 12-hour filenames (`triage_MM-DD-YYYY_hh-mm-ssAM/PM.<ext>`) and collision suffixing while keeping `session.json` and `thumb.png` in internal app data. Includes idempotent auto-migration of legacy app-data videos, canonical path-containment guards, synced video + metadata deletion (on delete, abort, or 0-byte rejection), stale orphan cleanup, and a **Videos folder** shortcut button in `HomeView`.
- **Minimal CapCut-style timeline editor:** Added local video playback (`Space` / arrow scrubbing, `1x` / `1.5x` / `2x` speed, optional selected-range looping), `[start, end]` feedback range pinning (`I` / `O` or **Add here**) with draggable timeline bounds, optional `Bug` / `UI` / `Behavior` tags, and debounced auto-save to `session.json`.
- **Prompt Ready modal & clipboard copy:** Added `PromptReadyModal` and `buildPlainPrompt` to preview and copy a structured, zero-Markdown plain-text prompt (recording path, duration, timestamp/`ffmpeg` inspection guidance, and chronologically sorted `[start – end]` feedback notes) ready to paste into Claude Code, Antigravity, or Codex.
- **Versioning, contributor standards & test coverage:** Added synchronized SemVer tracking (`VERSION`, `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, and `HomeView` footer), MIT `LICENSE`, `CONTRIBUTING.md`, `docs/RELEASING.md`, GitHub issue/PR templates, `CODEOWNERS`, and TypeScript + Rust unit test suites.

[Unreleased]: https://github.com/marjhonie-siasol/Triage/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/marjhonie-siasol/Triage/releases/tag/v0.1.0

# Changelog

All notable changes to Triage are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`), and entries follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- **System/computer audio capture (no microphone):** `getDisplayMedia` now requests optional system/loopback audio when **"Share system audio"** is checked in the screen picker (never accessing your microphone via `getUserMedia`), with `hasAudio` track detection, audio+video MP4 (`H.264 + AAC`) and WebM (`VP9/VP8 + Opus`) codec prioritization at `128 kbps`, safe runtime fallback to video-only capture, and expanded unit tests.
- **Editor playback volume & mute control:** Added a matte-graphite mute toggle (`volume` and `volume-mute` uniform `24x24` SVG icons), slim horizontal volume slider (`0%`–`100%`), and `tabular-nums` percentage readout in `EditorView`'s transport bar synced with the `<video>` element and persisted in `localStorage`.
- **Isolated `Triage (Dev)` dogfooding sandbox:** Added `src-tauri/tauri.dev.conf.json` (`Triage (Dev)`, `com.triage.desktop.dev`, `$VIDEO/Triage-Dev/Sessions/**`), automatic dev-config injection for `npm run tauri dev` via `scripts/tauri-cli.mjs` (leaving `npm run tauri build` 100% production), and `cfg!(debug_assertions)` storage isolation under `Videos/Triage-Dev/Sessions/`.

### Changed
- **Slim rail-based timeline range markers:** Redesigned `Timeline` to highlight pinned `[start, end]` segments directly on the slim horizontal scrub rail with draggable start/end edge ticks and compact clickable `#1`/`#2` chips above each segment instead of tall range boxes, while preserving the `#FAFAFA` playhead blade, amber `In` tick, and full-track scrubbing.
- **Recording notices & contributor documentation:** Updated `HomeView`, `RecordingView`, `README.md`, and `CONTRIBUTING.md` to document optional system audio capture (no microphone), Editor volume/mute controls, slim rail timeline markers, and side-by-side `Triage (Dev)` dogfooding.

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

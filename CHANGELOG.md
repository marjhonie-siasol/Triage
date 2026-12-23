# Changelog

All notable changes to Triage are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`), and entries follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Adopted a matte-graphite startup UI theme across `HomeView`, `RecordingView`, `EditorView`, `Timeline`, `RecordingPill`, `AnnotationOverlay`, and `src/index.css` with a monochrome `#0A0A0A`–`#262626` surface ramp, crisp `1px` structural hairlines, high-contrast `#E5E5E5` primary CTAs, restrained semantic accents (`#00BB7F` emerald, `#F59E0B` amber, `#FF6568` coral), `Segoe UI` + `Consolas` tabular typography, and a quiet `Triage v0.1.0` footer.
- Added SemVer versioning infrastructure with a root `VERSION` file (`0.1.0`) and `CHANGELOG.md` kept in sync with `package.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`.
- Added a local-recording setup notice in `HomeView` and a dedicated `RecordingView` with a live elapsed timer, local-disk status copy, and direct **Stop recording** control.

### Changed
- Replaced `lucide-react` with a uniform 1:1 transparent monochrome SVG icon system (`<TriageIcon />` backed by `src/assets/icons/*.svg`) and standardized on `public/logo.svg`.
- Streamlined the floating `RecordingPill` into a compact matte-graphite status bar with a coral `REC` indicator, tabular elapsed timer, and direct **Stop** button.

### Fixed
- Fixed recording capture freezing after `Alt+Tab` window switches by replacing the fullscreen transparent border overlay with 4 solid `#FF6568` `4px` click-through edge strips (`rec-edge-*`) and preventing background WebView2 throttling when the main window minimizes during capture.

### Removed
- Removed the `F9` (live recording pin) and `F10` (stop recording) global shortcuts, `tauri-plugin-global-shortcut`, and their UI hints in favor of explicit on-screen recording controls and timeline pinning in the editor.

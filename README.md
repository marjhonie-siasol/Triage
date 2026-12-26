<p align="center">
  <img src="public/logo.svg" alt="Triage logo" width="84" />
</p>

<h1 align="center">Triage</h1>

<p align="center">
  Lightweight local QA screen recorder and timeline feedback tool for AI coding agents.
</p>

## What It Does

1. **Record locally with a native Windows capture engine** — Click **New recording** to open Triage's native **Screens** (`Main` / `External` display badges and pixel dimensions) and **Windows** picker (no browser prompt and no browser "Stop sharing" bar). Triage captures via Windows Graphics Capture (WGC) and encodes H.264/AAC `.mp4` via Media Foundation (`GPU` hardware encoding first with automatic `CPU` software fallback) at exact **`1080p`** (default), **`1440p`**, or **`2160p`** dimensions with aspect-ratio-preserving scaling and steady **`30 fps`** / **`60 fps`** frame pacing. Computer/system audio is captured via WASAPI loopback by default (`ON` / `OFF` in Settings; Triage never accesses or records your microphone). While recording, a soft translucent 4-side + corner faded coral bezel glow and a `364×44` floating Stop pill (both excluded from capture via `WDA_EXCLUDEFROMCAPTURE`) appear on the exact recorded monitor with live timer, monotonic file size, active resolution badge, and active FPS badge. Clicking **Stop** saves the `.mp4` directly to `Videos\Triage\Sessions\triage_MM-DD-YYYY_hh-mm-ssAM/PM_<resolution>_<fps>fps.mp4` and opens it in the Editor.
2. **Pin `[start, end]` on the slim rail & write feedback** — Review the recording in an open, calm `Google Sans Flex` timeline editor supporting Dark and Light themes, click-to-play/pause over the video preview (with a centered play/pause flash HUD), playback speed, loop, mute/volume controls (`0%`–`100%`, persisted across sessions), and the session's recorded resolution, FPS, and `System audio ON` / `OFF` metadata right beside its title. Pinned `[start, end]` ranges (`I` / `O`) highlight directly on the slim horizontal scrub rail with draggable start/end edge ticks and compact numbered chips (`1`, `2`, …) above each segment; attach notes and optional tags (`Bug` / `UI` / `Behavior`).
3. **Click Prompt Ready & Copy** — Click **Prompt Ready** to preview the structured plain-text prompt (local recording path, duration, saved recording resolution when present, and chronologically sorted timestamped notes), then click **Copy** and paste directly into **Claude Code**, **Antigravity**, or **Codex**.

## Settings & Appearance

Open **Settings** from the gear button in either the **Home** or **Editor** header (changes apply immediately and stay synced across windows):

- **Recording resolution:** Choose **`1080p`** (default, `1920×1080`, 4 Mbps), **`1440p`** (`2560×1440`, 7 Mbps), or **`2160p`** (`3840×2160`, 12 Mbps). Applies to new recordings only; output scales cleanly to the selected size, and each session's resolution is saved onto its metadata and included in **Prompt Ready**.
- **Frame rate:** Choose **`30 fps`** or **`60 fps`** (default) with steady constant-frame-rate pacing even on static screens. Applies to new recordings only; each session's frame rate is saved onto its metadata.
- **System audio:** Choose **`ON`** (default) or **`OFF`** to capture computer and app audio via WASAPI loopback only (never your microphone). Applies to new recordings only.
- **Theme:** Switch cleanly between **Dark** (default) and **Light** themes built on calm, open `Google Sans Flex` surfaces and accessible contrast tokens.
- **UI size:** Choose **Small** (default), **Medium**, or **Large** for crisp `rem`-based layout, typography, and icon scaling.

## Download & Updates

Download the latest standalone Windows installer (`.exe` / `.msi`) from [GitHub Releases](https://github.com/marjhonie-siasol/Triage/releases).

Triage silently checks public GitHub Releases in the background (sending zero credentials or telemetry, and pausing while recording). When a newer release is available, a quiet coral-red dot appears beside the version in the bottom-left footer (with an `Update recommended` label when a release is marked recommended) — click it to open the GitHub Releases page in your default browser.

> `0.x` Beta builds show **`Triage (Beta)`** in the window title while keeping `Triage` as the installed product name.

## Where Recordings Are Saved

- **Visible video files:** Saved directly under your Videos folder in `Videos\Triage\Sessions\` as `triage_MM-DD-YYYY_hh-mm-ssAM/PM_<resolution>_<fps>fps.mp4` (with collision suffixing when multiple sessions start in the same second).
- **Separate internal metadata:** Session metadata (`session.json`) and native preview thumbnails (`thumb.png`) stay in Triage's internal app-data directory so `Videos\Triage\Sessions\` stays clean and contains only playable videos.
- **Auto-migration & synced deletion:** Older recordings previously stored inside app data are automatically moved into `Videos\Triage\Sessions\` on startup (preserving their original `.webm` or `.mp4` extension), and deleting a recording in Triage deletes both its video file and internal metadata.

## How AI Coding Agents Inspect Recordings

- **Video-capable agents (such as Antigravity)** can read the local `.mp4` recording directly using the exact `[start – end]` timestamps in the copied prompt.
- **Terminal agents (such as Claude Code or Codex)** that cannot read the video natively can use `ffmpeg` (when available on your `PATH`) to extract frames from those exact `[start – end]` timestamps.

## Stack

- **Desktop & Native Capture:** Rust, Tauri v2, Windows Graphics Capture (WGC), Media Foundation (`IMFSinkWriter`), WASAPI Loopback, Win32 Layered Windows
- **UI & Timeline Editor:** React 19, TypeScript, Vite, Tailwind CSS

## Development

```bash
npm install
npm run tauri dev
```

### Dogfooding `Triage (Dev)` Side-by-Side

`npm run tauri dev` automatically applies `src-tauri/tauri.dev.conf.json` so you can run and test **`Triage (Dev)`** side-by-side with an installed **`Triage`** (`Triage (Beta)` during `0.x`) app without colliding on window identity, app data, or recordings:

- **Dev identity:** Runs as `Triage (Dev)` (`productName: "Triage Dev"`, identifier `com.triage.desktop.dev`).
- **Isolated recordings:** Debug builds save sessions to `Videos\Triage-Dev\Sessions\` instead of `Videos\Triage\Sessions\`.

Build a standalone production desktop bundle (remains production `Triage`, `com.triage.desktop`, and `Videos\Triage\Sessions\`):

```bash
npm run tauri build
```

## Contributing & Releases

- See [CONTRIBUTING.md](CONTRIBUTING.md) for branching, issue/PR workflow, local checks, and icon conventions.
- See [CHANGELOG.md](CHANGELOG.md) for release history and upcoming `dev` changes.
- See [docs/RELEASING.md](docs/RELEASING.md) for the version-sync, tagging, and GitHub Release process.

## License

MIT — see [LICENSE](LICENSE) for details.

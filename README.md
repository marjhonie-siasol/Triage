<p align="center">
  <img src="public/logo.svg" alt="Triage logo" width="84" />
</p>

<h1 align="center">Triage</h1>

<p align="center">
  Lightweight local QA screen recorder and timeline feedback tool for AI coding agents.
</p>

## What It Does

1. **Record silently** — Start a local screen or window recording with a click-through 4-edge coral screen border and floating Stop pill (both excluded from the recorded video). Nothing is shared or uploaded; clicking **Stop** on the floating pill (or in the Triage window) saves an `.mp4` recording (`.webm` fallback if MP4 capture is unavailable) directly to `Videos\Triage\Sessions\triage_MM-DD-YYYY_hh-mm-ssPM.mp4` and opens it in the Editor.
2. **Pin `[start, end]` & write feedback** — Review the recording in a CapCut-style timeline editor, pin `[start, end]` ranges (`I` / `O`), write feedback notes, and optionally tag issues (`Bug` / `UI` / `Behavior`).
3. **Click Prompt Ready & Copy** — Click **Prompt Ready** to preview the structured plain-text prompt (local recording path, duration, and chronologically sorted timestamped notes), then click **Copy** and paste directly into **Claude Code**, **Antigravity**, or **Codex**.

## Download

Download the latest standalone Windows installer (`.exe` / `.msi`) from [GitHub Releases](https://github.com/marjhonie-siasol/Triage/releases).

## Where Recordings Are Saved

- **Visible video files:** Saved directly under your Videos folder in `Videos\Triage\Sessions\` as `triage_MM-DD-YYYY_hh-mm-ssAM.mp4` / `triage_MM-DD-YYYY_hh-mm-ssPM.mp4` (`.mp4` primary, `.webm` fallback, with collision suffixing when multiple sessions start in the same second). Click **Videos folder** in the Home top bar to open it directly.
- **Separate internal metadata:** Session metadata (`session.json`) and preview thumbnails (`thumb.png`) stay in Triage's internal app-data directory so `Videos\Triage\Sessions\` stays clean and contains only playable videos.
- **Auto-migration & synced deletion:** Older recordings previously stored inside app data are automatically moved into `Videos\Triage\Sessions\` on startup (preserving their original `.webm` or `.mp4` extension), and deleting a recording in Triage deletes both its video file and internal metadata.

## How AI Coding Agents Inspect Recordings

- **Video-capable agents (such as Antigravity)** can read the local `.mp4` (or `.webm`) recording directly using the exact `[start – end]` timestamps in the copied prompt.
- **Terminal agents (such as Claude Code or Codex)** that cannot read the video natively can use `ffmpeg` (when available on your `PATH`) to extract frames from those exact `[start – end]` timestamps.

## Stack

- **Desktop & Native OS:** Rust + Tauri v2
- **UI & Timeline Editor:** React 19, TypeScript, Vite, Tailwind CSS

## Development

```bash
npm install
npm run tauri dev
```

Build a standalone desktop bundle:

```bash
npm run tauri build
```

## Contributing & Releases

- See [CONTRIBUTING.md](CONTRIBUTING.md) for branching, issue/PR workflow, local checks, and icon conventions.
- See [CHANGELOG.md](CHANGELOG.md) for release history and upcoming `dev` changes.
- See [docs/RELEASING.md](docs/RELEASING.md) for the version-sync, tagging, and GitHub Release process.

## License

MIT — see [LICENSE](LICENSE) for details.

<p align="center">
  <img src="public/logo.svg" alt="Triage logo" width="84" />
</p>

<h1 align="center">Triage</h1>

<p align="center">
  Lightweight local QA screen recorder and timeline feedback tool for AI coding agents.
</p>

## What It Does

1. **Record silently** — Start a local screen or window recording with a click-through 4-edge coral screen border and floating Stop pill (both excluded from the recorded video). Nothing is shared or uploaded; clicking **Stop** on the floating pill (or in the Triage window) saves the `.webm` recording to local disk and opens it in the Editor.
2. **Pin `[start, end]` & write feedback** — Review the recording in a CapCut-style timeline editor, pin `[start, end]` ranges (`I` / `O`), write feedback notes, and optionally tag issues (`Bug` / `UI` / `Behavior`).
3. **Click Prompt Ready & Copy** — Click **Prompt Ready** to preview the structured plain-text prompt (local recording path, duration, and chronologically sorted timestamped notes), then click **Copy** and paste directly into **Claude Code**, **Antigravity**, or **Codex**.

## How AI Coding Agents Inspect Recordings

- **Video-capable agents (such as Antigravity)** can read the local `.webm` recording directly using the exact `[start – end]` timestamps in the copied prompt.
- **Terminal agents (such as Claude Code or Codex)** that cannot read `.webm` video natively can use `ffmpeg` (when available on your `PATH`) to extract frames from those exact `[start – end]` timestamps.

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

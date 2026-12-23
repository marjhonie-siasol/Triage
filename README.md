<p align="center">
  <img src="public/logo.svg" alt="Triage logo" width="84" />
</p>

<h1 align="center">Triage</h1>

<p align="center">
  Lightweight local QA screen recorder and timeline feedback tool for AI coding agents.
</p>

## What It Does

1. **Record locally** — Start a screen or window recording with a click-through 4-edge red screen border and floating Stop pill (both hidden from the recorded video). Click **Stop** on the floating pill (or in the Triage window) to save and open the recording in the Editor.
2. **Pin ranges & comment** — Review the recording in a CapCut-style timeline editor, pin `[start, end]` ranges (`I` / `O`), write feedback notes, tag issues (`Bug` / `UI` / `Behavior`), and draw optional box/arrow highlights on paused frames.
3. **Export for AI** — Exports `FEEDBACK.md` plus 3–5 extracted keyframe PNGs per range (no `ffmpeg` required) and copies a ready-to-paste prompt for Claude Code, Antigravity, Codex, or Cursor.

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

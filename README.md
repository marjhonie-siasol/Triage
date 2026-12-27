<div align="center">
  <img src="public/logo.svg" alt="Triage" width="80" />
  <h1>Triage</h1>
  <p>Record your screen, pin exact moments with notes, and copy a ready-to-paste prompt for your AI coding agent.</p>
  <p>
    <a href="https://github.com/marjhonie-siasol/Triage/releases/latest"><strong>Download for Windows</strong></a>
  </p>
</div>

https://github.com/user-attachments/assets/7cc9565f-580a-4e30-be33-0dd874d43744

## How It Works

1. **Record** — Pick any screen (`Main` or `External`) or open window and record locally as MP4 with optional system audio (never your mic).
2. **Pin feedback** — Review in the timeline editor, mark start/end moments (`I` / `O`), tag issues (`Bug`, `UI`, `Behavior`), and add quick notes.
3. **Copy a prompt** — Click **Prompt Ready**, copy the clean plain-text prompt, and paste it straight into **Claude Code**, **Antigravity**, or **Codex**.

## Highlights

- **Built-in Windows recorder:** Records smooth MP4 at `1080p`, `1440p`, or `2160p` (`30` or `60 fps`) with no browser popups or "Stop sharing" bars.
- **Stay focused while recording:** A subtle red edge glow and floating Stop pill appear on the screen you're recording — completely invisible in the saved video.
- **Fast timeline review:** Click-to-play/pause, playback speed, loop, volume/mute, and clean numbered pins along a slim timeline rail.
- **Fits your setup:** Dark & Light themes, `Small` / `Medium` / `Large` UI scaling, and `System audio ON / OFF` in Settings.
- **100% local & private:** Videos save directly to `Videos\Triage\Sessions\` with nothing uploaded; silent update alerts keep you notified of new releases.

## Download

Grab the latest Windows installer (`.exe` or `.msi`) from [GitHub Releases](https://github.com/marjhonie-siasol/Triage/releases/latest).

When you paste a copied prompt, video-capable agents like **Antigravity** can inspect the local `.mp4` directly at your pinned timestamps, while terminal agents like **Claude Code** or **Codex** can use `ffmpeg` (if installed on your `PATH`) to pull frames from those exact moments.

## Run From Source

```bash
npm install
npm run tauri dev
npm run tauri build
```

`npm run tauri dev` runs an isolated `Triage (Dev)` instance alongside your installed app so dev recordings stay separate.

## Links & License

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Releasing](docs/RELEASING.md) · MIT [License](LICENSE)

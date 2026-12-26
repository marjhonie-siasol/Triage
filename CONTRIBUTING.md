# Contributing to Triage

Thank you for contributing to Triage! This guide covers our branching model, review process, privacy rules, and local verification checks.

## Branching Workflow

- **`main`** — Released, stable code. Only updated via release merges from `dev`. Never push directly to `main`.
- **`dev`** — Active integration branch. All contributor pull requests target `dev`.
- **Short-lived working branches** — Branch off `dev` using a descriptive prefix:
  - `feat/<short-name>` for new features
  - `fix/<short-name>` for bug fixes
  - `docs/<short-name>` for documentation updates
  - `chore/<short-name>` for maintenance, tooling, or CI changes

## Issue-First & Pull Request Workflow

1. **Start with an issue** — Open (or pick up) a GitHub issue before implementing a change so scope and acceptance criteria are clear.
2. **Keep PRs focused** — One issue per PR when possible. Reference the issue in the PR description using `Closes #<issue-number>`.
3. **Cross-review before merge** — Every PR targeting `dev` requires review and approval before merging.
4. **Keep `CHANGELOG.md` updated** — When adding user-facing changes targeting `dev`, add a concise entry under `## [Unreleased]`.

## Privacy & Security Rules

- **No local paths or machine details** — Never commit personal directory paths, local usernames, machine names, or references to unrelated local projects in source code, comments, tests, commit messages, or PR descriptions.
- **No secrets or personal emails** — Never commit tokens, credentials, API keys, or personal email addresses.
- **Use GitHub noreply commit emails** — Configure git with your GitHub noreply address:
  ```bash
  git config user.email "<id>+<username>@users.noreply.github.com"
  ```

## Local Development

### Prerequisites

- Node.js (v22+ recommended for `--experimental-strip-types` test execution)
- Rust stable toolchain and Tauri v2 Windows prerequisites (WebView2, C++ build tools)

### Setup & Run

```bash
npm ci
npm run tauri dev
```

### Side-by-Side `Triage (Dev)` Dogfooding

You can run development builds alongside an installed production `Triage` app without touching production sessions or app data:

- **`npm run tauri dev`** automatically injects `--config src-tauri/tauri.dev.conf.json` via `scripts/tauri-cli.mjs` (unless `-c` / `--config` is passed explicitly), launching **`Triage (Dev)`** with bundle identifier `com.triage.desktop.dev` and asset scope `$VIDEO/Triage-Dev/Sessions/**`.
- **Debug storage isolation:** `src-tauri/src/storage.rs` routes debug builds (`cfg!(debug_assertions)`) to `Videos\Triage-Dev\Sessions\`, keeping production recordings in `Videos\Triage\Sessions\` untouched.
- **Production builds unchanged:** `npm run tauri build` runs with the standard production `src-tauri/tauri.conf.json` (`Triage`, `com.triage.desktop`, `Videos\Triage\Sessions\`).

### Capture & Editor Conventions

- **System audio only (no microphone):** Screen capture requests optional system/computer audio via `getDisplayMedia` (`systemAudio: "include"` when **"Share system audio"** is checked in the picker) and must never call `getUserMedia` or access the microphone.
- **Editor playback & timeline:** `EditorView` includes a persisted mute/volume control (`0%`–`100%`) beside speed/loop controls, and `Timeline` renders pinned `[start, end]` ranges inline on the slim horizontal scrub rail with draggable start/end edge ticks and compact `#1` / `#2` chips.

## Verification Checklist

Run these checks locally before opening or updating a pull request:

```bash
npm ci
npm run build
npm test
cargo test --manifest-path src-tauri/Cargo.toml
cargo build --manifest-path src-tauri/Cargo.toml
```

### UI & SVG Icon Standard

All UI icons live under `src/assets/icons/`, are registered in `src/lib/icons.ts`, and are automatically enforced by `npm test` (`src/lib/icons.test.ts`). Any new or modified SVG icon must follow the uniform spec:

- **Canvas:** `24x24` (`viewBox="0 0 24 24"`, `width="24"`, `height="24"`)
- **Safe box:** Centered both horizontally and vertically, filling the `2.5–21.5` safe box (`19x19` extent)
- **Stroke & fill:** `fill="none"`, `stroke="currentColor"`, `stroke-width="2"`, `stroke-linecap="round"`, `stroke-linejoin="round"`
- **Geometry:** Bare `<path d="..."/>` children only, using absolute SVG path commands (`M`, `L`, `H`, `V`, `Q`, `A`, `Z`)

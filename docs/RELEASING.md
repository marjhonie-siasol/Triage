# Releasing Triage

Triage follows [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`) and [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Day-to-Day Development (`dev`)

- All feature, fix, documentation, and chore PRs merge into `dev` (never directly into `main`).
- Any PR that introduces a user-facing change adds a concise bullet point under `## [Unreleased]` in `CHANGELOG.md` (using standard Keep a Changelog subsections such as `Added`, `Changed`, `Fixed`, or `Removed`).
- Keep `VERSION` and package manifests unchanged during routine `dev` work until it is time to cut a release.

## Window Title Conventions

- **`0.x` Beta builds (`src-tauri/tauri.conf.json`):** Use the main window title `"Triage (Beta)"` throughout the `0.x` Beta cycle while keeping `"productName": "Triage"` and `"identifier": "com.triage.desktop"`.
- **`1.0.0+` stable builds (`src-tauri/tauri.conf.json`):** Use the clean main window title `"Triage"` while keeping `"productName": "Triage"` and `"identifier": "com.triage.desktop"`.
- **Local development (`src-tauri/tauri.dev.conf.json`):** Always keep `"Triage (Dev)"` for `npm run tauri dev` so local dogfooding windows stay clearly separated from installed builds.

## Cutting a Release (`vX.Y.Z`)

### 1. Sync Version Files

Ensure all version declarations match `X.Y.Z` (the `HomeView` version footer reads `package.json` automatically):

- `VERSION`
- `package.json` (`"version"`)
- `src-tauri/Cargo.toml` (`[package] version`)
- `src-tauri/tauri.conf.json` (`"version"`)

If bumping to a new version, update lockfiles (`package-lock.json` and `src-tauri/Cargo.lock`) as needed and commit the version sync on `dev`.

### 2. Finalize `CHANGELOG.md`

1. Move the entries from `## [Unreleased]` into a new `## [X.Y.Z] - YYYY-MM-DD` section directly beneath it.
2. Leave a fresh, empty `## [Unreleased]` section at the top with its placeholder comment:
   ```markdown
   ## [Unreleased]

   <!-- Upcoming changes targeting dev go here. -->
   ```
3. Update the comparison links at the bottom of `CHANGELOG.md`:
   ```markdown
   [Unreleased]: https://github.com/marjhonie-siasol/Triage/compare/vX.Y.Z...HEAD
   [X.Y.Z]: https://github.com/marjhonie-siasol/Triage/compare/vPREV...vX.Y.Z
   ```
   (For the initial release, `[0.1.0]` links directly to `https://github.com/marjhonie-siasol/Triage/releases/tag/v0.1.0`.)

### 3. Verify Builds, Tests, and Standalone Installer

Run the full verification suite and build the Windows desktop bundle from a clean `dev` checkout:

```bash
npm ci
npm run build
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build
```

Before proceeding:

- Confirm the standalone Windows installer artifact(s) are generated under `src-tauri/target/release/bundle/` (e.g., NSIS `.exe` and/or `.msi`) and that no build outputs are tracked by git.
- Perform a quick launch and clean-exit smoke test of `src-tauri/target/release/triage.exe`.
- Verify `git diff origin/main..dev` and commit metadata contain no local paths, personal emails, or secrets.

### 4. Merge `dev` into `main`

1. Open a Release PR titled `Release vX.Y.Z` targeting `main` from `dev`, pasting the finalized `CHANGELOG.md` section as the release summary.
2. Obtain cross-review approval.
3. Merge using **`--merge`** (never `--squash`) so individual contributor commit history is preserved on `main`:
   ```bash
   gh pr merge <PR_NUMBER> --merge
   ```

### 5. Create Annotated Tag on `main`

Pull the merged `main` branch and create an annotated tag:

```bash
git fetch origin main
git checkout main
git merge --ff-only origin/main
git tag -a vX.Y.Z -m "Triage vX.Y.Z"
git push origin vX.Y.Z
```

### 6. Write Plain-English Release Notes & Publish GitHub Release

Every GitHub Release note **must** follow a clear, open-source plain-English standard written for everyday users (minimal coding jargon, easy to scan at a glance — avoid low-level implementation details such as OS API names, encoding internals, or internal module paths):

1. Start line 1 with the explicit update notice header, followed by a brief one-line plain-English explanation of whether users should upgrade now or can upgrade at their own pace:
   - `Update type: Optional` — default for routine features and polish (Triage shows a quiet coral-red dot beside the bottom-left footer version).
   - `Update type: Recommended` — use for important stability, capture, or security improvements (Triage quietly displays `Update recommended` beside the footer dot without blocking or showing a modal).
   Triage's silent background update checker reads line 1 automatically from GitHub Releases.
2. Follow with a clean, structured open-source release notes layout grouped by user workflow (omit any optional subsection such as `## Fixes` if it does not apply to a release):
   ```markdown
   Update type: Optional
   Existing users can upgrade whenever convenient; no immediate action is required.

   ## Highlights
   - Concise 1–2 sentence executive summary of what makes this release notable.

   ## What's New
   - **Workflow or feature name:** Plain-English description of what users can now do.

   ## Improvements
   - **Workflow or area:** Clear, informative summary of how an existing experience improved.

   ## Fixes
   - **Workflow or area:** Plain-English description of the issue that was resolved.

   ## Upgrading
   Download and run the installer below to update in place. Your existing recordings and settings stay intact.

   ## Downloads (Windows x64)
   - `Triage_X.Y.Z_x64-setup.exe` — Recommended Windows installer (NSIS)
   - `Triage_X.Y.Z_x64_en-US.msi` — Windows Installer package (MSI)
   - `SHA256SUMS.txt` — SHA-256 checksums to verify installer integrity

   ## Full Changelog
   https://github.com/marjhonie-siasol/Triage/compare/vPREV...vX.Y.Z
   ```
3. Generate `SHA256SUMS.txt` containing `<lowercase-sha256>  <filename>` entries for each installer file (filenames only — never include local directory paths).
4. Publish the GitHub Release attaching the Windows installer artifact(s) and `SHA256SUMS.txt`:
   - Pass **`--latest`** for `1.0.0+` stable production releases so GitHub marks the release as Latest.
   - Pass **`--prerelease`** only for `0.x` Beta builds or explicit pre-releases (e.g., `-rc.1`).
   ```bash
   gh release create vX.Y.Z \
     --latest \
     --title "Triage vX.Y.Z" \
     --notes-file release-notes.md \
     <installer-files...> SHA256SUMS.txt
   ```

### 7. Fast-Forward `dev` to `main`

Sync `dev` with the release merge commit on `main` so subsequent work starts cleanly from the latest release:

```bash
git checkout dev
git merge --ff-only main
git push origin dev
```

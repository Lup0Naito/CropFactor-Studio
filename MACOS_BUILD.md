# Building & Running Cropfactor Studio on macOS (Apple Silicon)

Cropfactor Studio is a cross-platform Electron + React/Vite desktop app supporting **macOS (Apple Silicon `arm64`)** and **Windows (`x64`)** from the same codebase.

## Prerequisites (Local Mac Build)

- Apple Silicon Mac (M1 / M2 / M3 / M4) running macOS 13 or newer
- [Node.js](https://nodejs.org/) 20 or 22 LTS (native `arm64` installer)

> **Architecture note:** `onnxruntime-node@1.31.1` only ships `darwin/arm64` binaries for macOS (no Intel `x64` binary). Run a native `arm64` Node.js / Electron environment rather than Rosetta.

## Running Locally on macOS

### Option A — Terminal
```bash
npm install
npm run electron:dev
```
Or build and launch the production bundle:
```bash
npm run electron:start
```

### Option B — Double-Click Launcher
Make the launcher executable once:
```bash
chmod +x Launch-Cropfactor.command
```
Then double-click `Launch-Cropfactor.command` in Finder.

## Packaging `.dmg` and `.zip` Installers

### On an Apple Silicon Mac (Unsigned / Local Testing)
```bash
npm run dist:mac:unsigned
```
Outputs are written to `release/`:
- `Cropfactor-Studio-<version>-mac-arm64.dmg`
- `Cropfactor-Studio-<version>-mac-arm64.zip`

For an unpacked `.app` bundle only:
```bash
npm run dist:mac:dir
```

### Signed Build (Apple Developer ID)
With a valid Developer ID Application certificate in your macOS Keychain:
```bash
npm run dist:mac
```
Hardened Runtime entitlements live in `build/entitlements.mac.plist` (includes `disable-library-validation` so `onnxruntime-node` native `.node` and `.dylib` binaries load cleanly).

### In the Cloud via GitHub Actions (No Mac Required)
Push this `Photo app` folder as the root of a GitHub repository (including `.github/workflows/build-mac.yml`). Then either:
- Open **Actions → Build macOS (Apple Silicon) → Run workflow**, or
- Push a version tag like `v0.8.2-beta.1.21`.

When the job finishes on `macos-15`, download the `cropfactor-studio-macos-arm64` artifact containing the `.dmg` and `.zip`.

## Opening an Unsigned Build (Gatekeeper)

If macOS reports that the app cannot be opened because it is from an unidentified developer, drag **Cropfactor Studio.app** into `/Applications` and run:
```bash
xattr -cr "/Applications/Cropfactor Studio.app"
```
Then launch normally.

## macOS Notes

- **AI Acceleration:** Local ONNX models (SCUNet, NAFNet, GaterV3, DAT, SwinIR, Real-ESRGAN, etc.) attempt **Apple CoreML (ANE/GPU)** first via `onnxruntime-node` and automatically fall back to **Apple Silicon NEON CPU** if a model graph hits a CoreML operator incompatibility.
- **Native macOS UI:** Uses an inset titlebar with traffic lights integrated into the toolbar, a native macOS menu bar (`⌘,` Settings, `⌘I` Import, `⇧⌘I` Import Folder, `⇧⌘E` Export, `⌘Z` / `⇧⌘Z` Undo/Redo, `⌘1`–`⌘3` view switching), and Finder labels.
- **Non-Destructive Data Paths:**
  - Catalog & settings: `~/Library/Application Support/cropfactor-studio/`
  - Downloaded ONNX models: `~/Library/Application Support/cropfactor-studio/models/`
  - Default edited export folder: `~/Pictures/Cropfactor Studio Edited/`

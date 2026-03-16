# Release Notes / Distribution Guide

This project can already be built into a local macOS app, but public distribution still has two separate tracks:

1. **GitHub readiness** — source repo, docs, license, screenshots, tags, releases
2. **Apple distribution readiness** — code signing, notarization, and final DMG trust flow

## What is already wired

- Electron shell around the local Express app
- `electron-builder` config in `package.json`
- `npm run dist:dir` for an unpacked `.app`
- `npm run dist` for `dmg` + `zip` artifacts
- `better-sqlite3` rebuild steps for Electron
- Local app-data storage under `~/Library/Application Support/Strava Dashboard`
- Legacy repo-root `data/` migration support
- In-app first-run settings flow for Strava credentials
- Placeholder app icon assets under `build/`

## Local verification before every release

```bash
npm install
npm run dist:dir
open dist/mac-arm64/Strava\ Dashboard.app
```

Smoke-test checklist:

- App launches
- Settings screen appears on first run if not configured
- Settings save correctly
- `Connect Strava` opens the browser
- OAuth callback returns to the app flow
- `Sync now` works with real credentials
- Dashboard data renders after sync

## Build release artifacts

```bash
npm run dist
```

Expected output:

- `dist/Strava Dashboard-<version>-arm64.dmg`
- `dist/Strava Dashboard-<version>-arm64.zip`

## GitHub release checklist

Before publishing the repository:

- [x] Add `LICENSE`
- [x] Add `.env.example`
- [x] Add release/build documentation
- [x] Ignore local secrets, DBs, and build output
- [ ] Review commit history for accidental secrets
- [ ] Add screenshots/GIFs for the README
- [ ] Create the GitHub repository
- [ ] Push source
- [ ] Create a version tag
- [ ] Draft a GitHub Release and upload DMG/ZIP

Suggested release assets:

- Source code (`git tag` / GitHub auto-generated archives)
- macOS DMG
- macOS ZIP
- Checksums (`shasum -a 256 dist/*.{dmg,zip}`)

## Apple signing / notarization checklist

Unsigned builds are fine for local use and testing, but public macOS distribution should use Apple signing and notarization.

Still required from the repository owner:

- [ ] Apple Developer account
- [ ] Developer ID Application certificate installed in Keychain
- [ ] Apple notarization credentials configured for `electron-builder`
- [ ] Final signing identity name confirmed

Typical environment variables (set locally, not in git):

```bash
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="app-specific-password"
export APPLE_TEAM_ID="TEAMID1234"
export CSC_NAME="Developer ID Application: Your Name (TEAMID1234)"
```

After signing credentials are configured, rebuild with:

```bash
npm run dist
```

Then validate:

```bash
spctl --assess --type open --context context:primary-signature -v dist/Strava\ Dashboard-*.dmg
codesign --verify --deep --strict dist/mac-arm64/Strava\ Dashboard.app
```

## Important note about signing

This repository does **not** include signing credentials, notarization secrets, or hardcoded signing config. That is intentional.

The current build setup is safe for:

- local development
- local testing
- sharing source code publicly
- making unsigned preview builds

The owner must provide Apple credentials to finish trusted public macOS distribution.

## Optional polish still worth adding later

- Real app icon export from final brand artwork
- README screenshots
- GitHub Actions CI for lint/build/release artifacts
- Auto-update strategy (only after a stable release channel exists)

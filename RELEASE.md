# Release Notes / Distribution Guide

This revision is intentionally **web-app-first**.

The recommended way to distribute/use it is:

- share the source/project folder
- run it locally with Node
- open it in the user's normal browser
- avoid macOS signing/notarization as the primary path

Electron packaging still exists as an optional extra, but it is no longer the main delivery strategy.

## Primary local distribution path

### Finder-friendly macOS launchers

- `Launch Strava Dashboard.command`
- `Stop Strava Dashboard.command`

### Terminal commands

```bash
npm install
npm run web:launch
```

Manual server-only path:

```bash
npm install
npm run web
```

Open:

```bash
http://localhost:4312
```

## Web-first local verification

Use this before sharing the revision:

```bash
npm install
npm run web
curl http://localhost:4312/health
```

Expected result: JSON with `ok: true`.

Launcher-based runs store writable app data under:

- `./local-data/`

and logs under:

- `./.run/server.log`

## Why this is the better default

Compared with a packaged Electron app, this path:

- avoids unsigned-app warnings as the main user experience
- avoids Apple signing/notarization requirements for casual local use
- keeps the same Strava features available
- is easier to debug when something goes wrong
- makes local data location explicit and portable

## Optional Electron release track

If a signed desktop app is still wanted later, the Electron track remains available.

### Local Electron verification

```bash
npm install
npm run dist:dir
open dist/mac-arm64/Strava\ Dashboard.app
```

### Packaged artifacts

```bash
npm run dist
```

Expected output:

- `dist/Strava Dashboard-<version>-arm64.dmg`
- `dist/Strava Dashboard-<version>-arm64.zip`

## Apple signing / notarization

Unsigned Electron builds are fine for internal/local testing, but public macOS app distribution still requires:

- Apple Developer account
- Developer ID certificate
- notarization credentials
- final signing validation

Typical environment variables:

```bash
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="app-specific-password"
export APPLE_TEAM_ID="TEAMID1234"
export CSC_NAME="Developer ID Application: Your Name (TEAMID1234)"
```

Validation commands:

```bash
spctl --assess --type open --context context:primary-signature -v dist/Strava\ Dashboard-*.dmg
codesign --verify --deep --strict dist/mac-arm64/Strava\ Dashboard.app
```

## Current recommendation

Use the web app path first.
Only use Electron packaging when there is a specific reason to ship a signed desktop bundle.

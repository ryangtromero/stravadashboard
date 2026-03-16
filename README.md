# Strava Dashboard

Local-first Strava ride dashboard with a desktop-ready Electron shell for macOS.

## Highlights

- Local SQLite storage for ride history and derived metrics
- Strava OAuth connect flow with in-app settings
- Desktop app packaging via Electron + `electron-builder`
- Ride map, yearly comparison, fitness/load trends, records, and milestones
- Background derived-analytics refresh after sync, with the UI auto-refreshing when caches finish rebuilding
- Lazy heatmap loading so the default dashboard path stays lighter and faster
- Local app-data storage instead of keeping working data in the repo

## Privacy / storage model

This project is designed to stay local-first:

- **Desktop app data:** `~/Library/Application Support/Strava Dashboard`
- **Override for testing:** `STRAVA_DASHBOARD_DATA_DIR=/some/path`
- **Legacy repo-root data:** existing `./data` files are migrated forward automatically if the app-data directory is empty
- `.env` is still supported as a legacy fallback for development, but the preferred path is the in-app Settings flow

## Development

### Browser mode

```bash
npm install
npm start
```

Open `http://localhost:4312`

### Desktop mode

```bash
npm install
npm run desktop
```

## First-run setup

1. Launch the app
2. Open **Settings** if the setup panel is not already visible
3. Paste your Strava API app values
4. Use this callback in your Strava app settings:
   - `http://localhost:4312/auth/strava/callback`
   - or the port-specific callback shown inside the app
5. Click **Save settings**
6. Click **Connect Strava**
7. After auth returns, click **Sync now**

## Build the Mac app

```bash
npm run dist:dir   # unpacked .app for local verification
npm run dist       # DMG + ZIP artifacts under dist/
```

See [RELEASE.md](./RELEASE.md) for release prep, GitHub publication, and Apple signing/notarization notes.

## Files that matter

- `electron-main.js` — Electron desktop wrapper and local server bootstrap
- `src/paths.js` — app-data path resolution and legacy data migration
- `src/server.js` — Express app + API routes + setup/settings endpoints
- `src/config.js` — local settings persistence and desktop-aware config
- `src/db.js` — SQLite persistence
- `src/strava.js` — Strava OAuth + API client using saved settings

## Current packaging status

Already wired:

- Electron builder config
- Mac build scripts for unpacked app, DMG, and ZIP
- `better-sqlite3` rebuild + packaging support
- Placeholder icon assets so packaged builds look sane before final branding
- Real app metadata (`productName`, `appId`, license)

Still required for polished public distribution:

1. Final branded app icon artwork
2. Developer ID signing + notarization setup
3. GitHub repository/release creation
4. README screenshots or demo media

## Environment fallback

Copy `.env.example` to `.env` only if you want the legacy development path:

```bash
cp .env.example .env
```

```dotenv
PORT=4312
STRAVA_CLIENT_ID=
STRAVA_CLIENT_SECRET=
STRAVA_REDIRECT_URI=http://localhost:4312/auth/strava/callback
STRAVA_SCOPES=read,activity:read_all
```

## License

[MIT](./LICENSE)

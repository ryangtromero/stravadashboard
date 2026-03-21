# Strava Dashboard Web App

Local-first Strava ride dashboard built to run best as a **local web app in your browser**, with the Electron wrapper kept as an optional secondary path.

This revision exists specifically to avoid the usual macOS unsigned-app friction. The easiest way to use it is:

1. keep the project folder local
2. launch the local server
3. let it open in your normal browser
4. keep all Strava data on your machine

## What changed in this revision

- Web app is now the **primary distribution path**
- The original `/Users/ryanromero/Desktop/strava-dashboard` project was left untouched
- This new revision lives in `/Users/ryanromero/Desktop/strava-dashboard-webapp`
- Added launcher scripts so people can run it locally without packaging/signing drama
- Added a repo-local data folder path for launcher-based runs: `local-data/`
- Electron packaging is still available, but it is no longer the recommended first path

## Best way to run it on macOS

### Double-click launcher

From Finder, open:

- `Launch Strava Dashboard.command`

That script will:

- install dependencies if needed
- start the local server on port `4312`
- store app data in `./local-data`
- open `http://localhost:4312` in your browser
- keep logs in `./.run/server.log`

To stop the background server later, use:

- `Stop Strava Dashboard.command`

## CLI usage

```bash
npm install
npm run web
```

Then open:

```bash
http://localhost:4312
```

If you want the browser to open for you:

```bash
npm run web:open
```

If you want the full launcher behavior from Terminal:

```bash
npm run web:launch
```

Stop it with:

```bash
npm run web:stop
```

## Storage model for this revision

For the new web-first launcher flow, the app defaults to a **project-local writable folder**:

- `./local-data/settings.json`
- `./local-data/strava.db`

The launcher sets:

```bash
STRAVA_DASHBOARD_DATA_DIR=./local-data
```

That makes the project easy to move, back up, and run locally without relying on Electron-specific storage behavior.

You can still override storage manually if you want:

```bash
STRAVA_DASHBOARD_DATA_DIR=/some/path npm run web
```

## First-run setup

1. Launch the app
2. Open the Settings panel if it is not already visible
3. Paste your Strava API app values
4. In Strava app settings, use:
   - Website: `http://localhost:4312`
   - Authorization Callback Domain: `localhost`
   - Callback URL: `http://localhost:4312/auth/strava/callback`
5. Save settings
6. Click **Connect Strava**
7. Run **Quick sync** for normal updates or **Full backfill** for the full archive

## Existing features kept working

This revision keeps the existing dashboard feature set intact:

- local settings + SQLite storage
- Strava OAuth connect flow
- quick sync and full backfill
- ride list and ride detail view
- route maps and heatmap
- yearly comparison
- fitness / load trends
- records and milestones
- browser mode and optional Electron mode

## Optional Electron path

If you still want the desktop wrapper:

```bash
npm install
npm run desktop
```

Build artifacts:

```bash
npm run dist:dir
npm run dist
```

But for sharing and day-to-day local use, the browser-based path is the better default.

## Files that matter

- `src/server.js` — Express app and API routes
- `public/` — browser UI
- `scripts/launch-webapp.sh` — web-first launcher
- `scripts/stop-webapp.sh` — stops launcher-started server
- `Launch Strava Dashboard.command` — Finder-friendly macOS launcher
- `Stop Strava Dashboard.command` — Finder-friendly stop script

## Verification notes for this revision

Verified locally in web mode:

- dependencies install successfully
- server starts on `http://localhost:4312`
- `/health` responds successfully
- launcher script opens the browser-facing local app path

## License

[MIT](./LICENSE)

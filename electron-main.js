import electron from 'electron';
const { app, BrowserWindow, dialog, shell, ipcMain } = electron;

const APP_PROTOCOL = 'strava-dashboard';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ensureDir,
  inspectStorageOptions,
  migrateDataFiles,
  resolveDataLocation,
  saveBootstrapConfig
} from './src/data-location.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
let serverHandle = null;
let appModulesPromise = null;
let currentDataLocation = null;
let storageSetupWindow = null;
let pendingProtocolUrl = null;

function logDesktop(message, error = null) {
  try {
    const logDir = currentDataLocation?.dataDir || (app?.isReady?.() ? app.getPath('userData') : process.cwd());
    fs.mkdirSync(logDir, { recursive: true });
    const payload = `[${new Date().toISOString()}] ${message}${error ? `\n${error.stack || error}` : ''}\n`;
    fs.appendFileSync(path.join(logDir, 'desktop.log'), payload);
  } catch {}
}

function getDefaultUserDataDir() {
  return app.getPath('userData');
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  app.focus({ steal: true });
  return true;
}

function handleProtocolUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return;
  pendingProtocolUrl = rawUrl;
  logDesktop(`protocol url received: ${rawUrl}`);
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== `${APP_PROTOCOL}:`) return;
    if (parsed.hostname !== 'oauth-complete') return;
    focusMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('oauth-browser-return', {
        ok: parsed.searchParams.get('ok') !== '0',
        source: 'protocol',
        url: rawUrl
      });
    }
  } catch (error) {
    logDesktop('failed to parse protocol url', error);
  }
}

function getStorageInspection() {
  return inspectStorageOptions({
    defaultUserDataDir: getDefaultUserDataDir(),
    appPath: app.getPath('exe')
  });
}

function resolveDesktopDataLocation() {
  currentDataLocation = resolveDataLocation({
    defaultUserDataDir: getDefaultUserDataDir(),
    appPath: app.getPath('exe')
  });
  process.env.STRAVA_DASHBOARD_RESOLVED_DATA_DIR = currentDataLocation.dataDir;
  ensureDir(currentDataLocation.dataDir);
  return currentDataLocation;
}

async function loadAppModules() {
  if (!appModulesPromise) {
    appModulesPromise = Promise.all([
      import('./src/server.js'),
      import('./src/config.js')
    ]).then(([serverModule, configModule]) => ({
      startServer: serverModule.startServer,
      getAppConfig: configModule.getAppConfig,
      saveSettings: configModule.saveSettings,
      getSettingsPath: configModule.getSettingsPath
    }));
  }
  return appModulesPromise;
}

function buildStorageSetupHtml(inspection) {
  const payload = JSON.stringify({
    resolved: inspection.resolved,
    legacyDir: inspection.legacyDir,
    legacyDataExists: inspection.legacyDataExists,
    hasDefaultData: inspection.hasDefaultData,
    hasPortableData: inspection.hasPortableData,
    hasCustomData: inspection.hasCustomData,
    isFirstRun: inspection.isFirstRun,
    envOverride: inspection.resolved.source === 'env'
  }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Choose data storage</title>
    <style>
      :root { color-scheme: dark; }
      body { margin: 0; font-family: -apple-system, system-ui, sans-serif; background: #070b16; color: #eef2ff; }
      .wrap { max-width: 860px; margin: 0 auto; padding: 32px; }
      h1 { margin: 0 0 8px; font-size: 32px; }
      p { color: #a8b1d1; line-height: 1.5; }
      .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin: 24px 0; }
      .card { border: 1px solid rgba(255,255,255,.1); border-radius: 18px; background: rgba(255,255,255,.03); padding: 18px; }
      .card.active { border-color: #fc4c02; box-shadow: 0 0 0 1px #fc4c02 inset; }
      .card h2 { margin: 0 0 8px; font-size: 18px; }
      .meta { font-size: 12px; color: #8b95b6; word-break: break-word; }
      .actions { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 16px; }
      button { border: 0; border-radius: 999px; padding: 12px 18px; font-weight: 600; cursor: pointer; }
      .primary { background: #fc4c02; color: white; }
      .secondary { background: rgba(255,255,255,.08); color: #eef2ff; }
      .danger { background: rgba(252,76,2,.18); color: #ffd2c4; }
      .notice { border-left: 3px solid #fc4c02; padding: 12px 14px; margin: 20px 0; background: rgba(252,76,2,.08); border-radius: 10px; }
      .row { display: flex; gap: 16px; flex-wrap: wrap; align-items: center; }
      .status { margin-top: 12px; min-height: 1.4em; color: #ffd166; }
      .hidden { display: none; }
      code { color: #fff; }
    </style>
  </head>
  <body>
    <div class="wrap">
      <h1>Choose where Strava Dashboard stores data</h1>
      <p>This app now asks before creating or using a data folder. Pick a storage location for settings and the local database.</p>
      <div id="legacy-notice" class="notice hidden">
        <strong>Legacy data found</strong>
        <p>Older versions kept data in <code id="legacy-path"></code>. Nothing will be imported unless you explicitly choose that below.</p>
      </div>
      <div class="grid" id="choices"></div>
      <div class="row">
        <label><input type="checkbox" id="import-legacy" /> Import legacy data into the selected folder</label>
      </div>
      <p id="import-hint" class="meta hidden"></p>
      <div class="actions">
        <button class="secondary" id="choose-custom">Choose custom folder…</button>
        <button class="primary" id="continue">Continue</button>
      </div>
      <div class="status" id="status"></div>
    </div>
    <script>
      const state = ${payload};
      const choicesEl = document.getElementById('choices');
      const statusEl = document.getElementById('status');
      const legacyNoticeEl = document.getElementById('legacy-notice');
      const legacyPathEl = document.getElementById('legacy-path');
      const importLegacyEl = document.getElementById('import-legacy');
      const importHintEl = document.getElementById('import-hint');
      let selectedMode = state.resolved.mode || 'appData';
      let selectedCustomPath = state.resolved.customPath || null;

      if (state.legacyDataExists) {
        legacyNoticeEl.classList.remove('hidden');
        legacyPathEl.textContent = state.legacyDir;
        importHintEl.classList.remove('hidden');
        importHintEl.textContent = 'If checked, the app copies supported files from the legacy folder into your chosen storage location. Existing files in the new location are left alone.';
      }

      function optionCard(key, title, description, pathText, hasExisting) {
        return [
          '<button class="card ' + (selectedMode === key ? 'active' : '') + '" data-mode="' + key + '">',
          '<h2>' + title + '</h2>',
          '<p>' + description + '</p>',
          '<div class="meta">' + pathText + '</div>',
          '<div class="meta" style="margin-top:8px">' + (hasExisting ? 'Existing data detected here.' : 'No data here yet.') + '</div>',
          '</button>'
        ].join('');
      }

      function render() {
        choicesEl.innerHTML = [
          optionCard('appData', 'Application Support', 'Recommended default. Keeps data in your standard per-user app folder.', state.resolved.defaultDir, state.hasDefaultData),
          optionCard('portable', 'Portable beside app', 'Stores data in a sibling “Strava Dashboard Data” folder next to the app.', state.resolved.portableDir, state.hasPortableData),
          optionCard('custom', 'Custom folder', selectedCustomPath ? 'Use a folder you choose.' : 'Pick any folder you want.', selectedCustomPath || 'No custom folder selected yet', state.hasCustomData)
        ].join('');
        document.querySelectorAll('[data-mode]').forEach((button) => {
          button.addEventListener('click', () => {
            selectedMode = button.dataset.mode;
            render();
          });
        });
        importLegacyEl.disabled = !state.legacyDataExists;
      }

      document.getElementById('choose-custom').addEventListener('click', async () => {
        statusEl.textContent = '';
        const selected = await window.desktopStorage.chooseCustomDir();
        if (!selected) return;
        selectedCustomPath = selected;
        selectedMode = 'custom';
        render();
      });

      document.getElementById('continue').addEventListener('click', async () => {
        statusEl.textContent = '';
        if (selectedMode === 'custom' && !selectedCustomPath) {
          statusEl.textContent = 'Choose a custom folder first.';
          return;
        }
        try {
          const result = await window.desktopStorage.completeFirstRun({
            mode: selectedMode,
            customPath: selectedCustomPath,
            importLegacy: Boolean(importLegacyEl.checked)
          });
          statusEl.textContent = result?.message || 'Starting app…';
        } catch (error) {
          statusEl.textContent = error.message || String(error);
        }
      });

      render();
    </script>
  </body>
</html>`;
}

async function showStorageSetupWindow() {
  const inspection = getStorageInspection();
  storageSetupWindow = new BrowserWindow({
    width: 920,
    height: 760,
    minWidth: 860,
    minHeight: 700,
    title: 'Strava Dashboard Setup',
    backgroundColor: '#070b16',
    autoHideMenuBar: true,
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  storageSetupWindow.on('closed', () => {
    storageSetupWindow = null;
    if (!mainWindow) app.quit();
  });
  await storageSetupWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(buildStorageSetupHtml(inspection))}`);
}

async function createWindow() {
  try {
    logDesktop('createWindow:start');
    const { startServer, getAppConfig, saveSettings, getSettingsPath } = await loadAppModules();
    const appConfig = getAppConfig();
    serverHandle = await startServer({
      port: appConfig.port || 4312,
      onAuthSuccess: () => {
        logDesktop('oauth success callback received');
        if (mainWindow && !mainWindow.isDestroyed()) {
          focusMainWindow();
          mainWindow.webContents.send('oauth-status', { ok: true });
        }
      },
      onAuthFailure: (error) => {
        logDesktop('oauth failure callback received', error);
        if (mainWindow && !mainWindow.isDestroyed()) {
          focusMainWindow();
          mainWindow.webContents.send('oauth-status', { ok: false, error: String(error?.message || error) });
        }
      }
    });
    saveSettings({ app: { desktopMode: true, port: serverHandle.port } });
    logDesktop(`server started at ${serverHandle.url}`);

    mainWindow = new BrowserWindow({
      width: 1440,
      height: 980,
      minWidth: 1120,
      minHeight: 760,
      title: 'Strava Dashboard',
      backgroundColor: '#070b16',
      autoHideMenuBar: true,
      show: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        preload: path.join(__dirname, 'preload.js')
      }
    });
    logDesktop('window created');

    mainWindow.loadURL(`data:text/html,<!doctype html><html><body style="background:%23070b16;color:white;font-family:-apple-system,system-ui;padding:24px">Launching Strava Dashboard…</body></html>`);
    mainWindow.show();
    mainWindow.focus();
    app.focus({ steal: true });

    mainWindow.webContents.on('did-fail-load', (_event, code, desc, url) => {
      logDesktop(`did-fail-load code=${code} url=${url}`, desc);
    });
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      logDesktop(`render-process-gone reason=${details.reason} code=${details.exitCode}`);
    });
    mainWindow.on('unresponsive', () => logDesktop('window unresponsive'));

    mainWindow.loadURL(serverHandle.url).then(() => {
      logDesktop('window loaded app url');
      focusMainWindow();
      if (pendingProtocolUrl) {
        handleProtocolUrl(pendingProtocolUrl);
      }
    }).catch((error) => {
      logDesktop('loadURL:error', error);
      mainWindow?.loadURL(`data:text/html,<!doctype html><html><body style="background:%23070b16;color:white;font-family:-apple-system,system-ui;padding:24px"><h2>Failed to load dashboard</h2><pre>${encodeURIComponent(String(error?.stack || error))}</pre></body></html>`);
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.webContents.on('will-navigate', (event, url) => {
      try {
        const parsed = new URL(url);
        if (parsed.pathname === '/auth/strava') {
          event.preventDefault();
          shell.openExternal(url);
          logDesktop(`redirected auth to external browser: ${url}`);
        }
      } catch {}
    });

    mainWindow.webContents.on('did-finish-load', () => {
      logDesktop('did-finish-load');
      mainWindow?.webContents.send('app-paths', {
        userData: app.getPath('userData'),
        settingsPath: getSettingsPath(),
        storagePath: currentDataLocation?.dataDir || null
      });
    });

    mainWindow.on('closed', () => {
      logDesktop('window closed');
      mainWindow = null;
    });
  } catch (error) {
    logDesktop('createWindow:error', error);
    dialog.showErrorBox('Strava Dashboard failed to open', String(error?.stack || error));
    throw error;
  }
}

ipcMain.handle('storage:get-info', async () => ({
  ...resolveDesktopDataLocation(),
  bootstrapConfigPath: path.join(getDefaultUserDataDir(), 'data-location.json'),
  isPackaged: app.isPackaged,
  ...getStorageInspection()
}));

ipcMain.handle('storage:choose-custom-dir', async () => {
  const result = await dialog.showOpenDialog(storageSetupWindow || mainWindow || undefined, {
    title: 'Choose Strava Dashboard data folder',
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Use this folder'
  });
  if (result.canceled || !result.filePaths?.[0]) return null;
  return result.filePaths[0];
});

ipcMain.handle('storage:open-current-dir', async () => {
  const info = resolveDesktopDataLocation();
  await shell.openPath(info.dataDir);
  return info.dataDir;
});

ipcMain.handle('app:open-external', async (_event, url) => {
  if (!url || typeof url !== 'string') throw new Error('URL is required');
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('storage:complete-first-run', async (_event, payload = {}) => {
  const inspection = getStorageInspection();
  const nextMode = payload.mode === 'portable' || payload.mode === 'custom' ? payload.mode : 'appData';
  const customPath = payload.customPath ? path.resolve(payload.customPath) : null;
  const targetDir = nextMode === 'portable'
    ? inspection.resolved.portableDir
    : nextMode === 'custom' && customPath
      ? customPath
      : inspection.resolved.defaultDir;

  if (nextMode === 'custom' && !customPath) {
    throw new Error('Custom folder path is required.');
  }

  saveBootstrapConfig(getDefaultUserDataDir(), {
    mode: nextMode,
    customPath: nextMode === 'custom' ? targetDir : null,
    updatedAt: new Date().toISOString()
  });

  if (payload.importLegacy && inspection.legacyDataExists) {
    migrateDataFiles(inspection.legacyDir, targetDir);
  }

  currentDataLocation = null;
  resolveDesktopDataLocation();

  if (storageSetupWindow) {
    const setupWindow = storageSetupWindow;
    storageSetupWindow = null;
    setupWindow.close();
  }

  await createWindow();
  return { ok: true, message: 'Storage saved. Starting app…' };
});

ipcMain.handle('storage:set-mode', async (_event, payload = {}) => {
  const current = resolveDesktopDataLocation();
  const nextMode = payload.mode === 'portable' || payload.mode === 'custom' ? payload.mode : 'appData';
  const customPath = payload.customPath ? path.resolve(payload.customPath) : null;
  const targetDir = nextMode === 'portable'
    ? current.portableDir
    : nextMode === 'custom' && customPath
      ? customPath
      : current.defaultDir;

  if (nextMode === 'custom' && !customPath) {
    throw new Error('Custom folder path is required.');
  }

  if (path.resolve(targetDir) !== path.resolve(current.dataDir)) {
    migrateDataFiles(current.dataDir, targetDir);
  }

  saveBootstrapConfig(getDefaultUserDataDir(), {
    mode: nextMode,
    customPath: nextMode === 'custom' ? targetDir : null,
    updatedAt: new Date().toISOString()
  });

  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 150);

  return { ok: true, relaunching: true, mode: nextMode, targetDir };
});

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const protocolUrl = commandLine.find((arg) => typeof arg === 'string' && arg.startsWith(`${APP_PROTOCOL}://`));
    if (protocolUrl) handleProtocolUrl(protocolUrl);
    focusMainWindow();
  });
}

app.on('open-url', (event, url) => {
  event.preventDefault();
  handleProtocolUrl(url);
});

app.whenReady().then(async () => {
  app.setAsDefaultProtocolClient(APP_PROTOCOL);
  const inspection = getStorageInspection();
  if (inspection.resolved.source === 'env' || !inspection.isFirstRun) {
    resolveDesktopDataLocation();
    await createWindow();
    return;
  }
  await showStorageSetupWindow();
});

app.on('activate', async () => {
  if (BrowserWindow.getAllWindows().length !== 0) return;
  const inspection = getStorageInspection();
  if (inspection.resolved.source === 'env' || !inspection.isFirstRun) {
    resolveDesktopDataLocation();
    await createWindow();
    return;
  }
  await showStorageSetupWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  if (serverHandle?.server) {
    await new Promise((resolve) => serverHandle.server.close(resolve));
  }
});

import electron from 'electron';
const { app, BrowserWindow, dialog, shell } = electron;
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow = null;
let serverHandle = null;
let appModulesPromise = null;

function logDesktop(message, error = null) {
  try {
    const logDir = app?.isReady?.() ? app.getPath('userData') : process.cwd();
    fs.mkdirSync(logDir, { recursive: true });
    const payload = `[${new Date().toISOString()}] ${message}${error ? `\n${error.stack || error}` : ''}\n`;
    fs.appendFileSync(path.join(logDir, 'desktop.log'), payload);
  } catch {}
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

async function createWindow() {
  try {
    logDesktop('createWindow:start');
    const { startServer, getAppConfig, saveSettings, getSettingsPath } = await loadAppModules();
    const appConfig = getAppConfig();
    serverHandle = await startServer({ port: appConfig.port || 4312 });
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
        sandbox: true
      }
    });
    logDesktop('window created');

    mainWindow.loadURL(`data:text/html,<!doctype html><html><body style="background:%23070b16;color:white;font-family:-apple-system,system-ui;padding:24px">Launching Strava Dashboard…</body></html>`);
    mainWindow.show();
    mainWindow.focus();

    mainWindow.webContents.on('did-fail-load', (_event, code, desc, url) => {
      logDesktop(`did-fail-load code=${code} url=${url}`, desc);
    });
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      logDesktop(`render-process-gone reason=${details.reason} code=${details.exitCode}`);
    });
    mainWindow.on('unresponsive', () => logDesktop('window unresponsive'));

    mainWindow.loadURL(serverHandle.url).then(() => {
      logDesktop('window loaded app url');
      mainWindow?.show();
      mainWindow?.focus();
    }).catch((error) => {
      logDesktop('loadURL:error', error);
      mainWindow?.loadURL(`data:text/html,<!doctype html><html><body style="background:%23070b16;color:white;font-family:-apple-system,system-ui;padding:24px"><h2>Failed to load dashboard</h2><pre>${encodeURIComponent(String(error?.stack || error))}</pre></body></html>`);
    });

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.webContents.on('did-finish-load', () => {
      logDesktop('did-finish-load');
      mainWindow?.webContents.send('app-paths', {
        userData: app.getPath('userData'),
        settingsPath: getSettingsPath()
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

app.whenReady().then(async () => {
  process.env.STRAVA_DASHBOARD_DATA_DIR = app.getPath('userData');
  await createWindow();
});

app.on('activate', async () => {
  if (BrowserWindow.getAllWindows().length === 0) await createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  if (serverHandle?.server) {
    await new Promise((resolve) => serverHandle.server.close(resolve));
  }
});

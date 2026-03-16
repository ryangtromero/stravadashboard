import fs from 'node:fs';
import { ensureDataDir, getDataPath, migrateLegacyDataIfNeeded } from './paths.js';

const settingsPath = getDataPath('settings.json');

const DEFAULT_PORT = Number(process.env.PORT || 4312);
const DEFAULTS = {
  app: {
    desktopMode: false,
    port: DEFAULT_PORT,
    launchOnStartup: false,
    openDashboardOnLaunch: true,
    setupComplete: false
  },
  strava: {
    clientId: process.env.STRAVA_CLIENT_ID || '',
    clientSecret: process.env.STRAVA_CLIENT_SECRET || '',
    redirectUri: process.env.STRAVA_REDIRECT_URI || `http://localhost:${DEFAULT_PORT}/auth/strava/callback`,
    scopes: process.env.STRAVA_SCOPES || 'read,activity:read_all'
  }
};

function deepMerge(base, override) {
  if (!override || typeof override !== 'object') return structuredClone(base);
  const result = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && result[key] && typeof result[key] === 'object' && !Array.isArray(result[key])) {
      result[key] = deepMerge(result[key], value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function normalizeSettings(raw = {}) {
  const merged = deepMerge(DEFAULTS, raw);
  merged.app.port = Number(merged.app.port || DEFAULT_PORT);
  merged.app.desktopMode = Boolean(merged.app.desktopMode);
  merged.app.launchOnStartup = Boolean(merged.app.launchOnStartup);
  merged.app.openDashboardOnLaunch = merged.app.openDashboardOnLaunch !== false;
  merged.app.setupComplete = Boolean(merged.app.setupComplete);
  merged.strava.clientId = String(merged.strava.clientId || '').trim();
  merged.strava.clientSecret = String(merged.strava.clientSecret || '').trim();
  merged.strava.redirectUri = String(merged.strava.redirectUri || `http://localhost:${merged.app.port}/auth/strava/callback`).trim();
  merged.strava.scopes = String(merged.strava.scopes || 'read,activity:read_all').trim();
  return merged;
}

export function getSettingsPath() {
  migrateLegacyDataIfNeeded();
  ensureDataDir();
  return settingsPath;
}

export function loadSettings() {
  migrateLegacyDataIfNeeded();
  ensureDataDir();
  if (!fs.existsSync(settingsPath)) {
    const defaults = normalizeSettings();
    fs.writeFileSync(settingsPath, `${JSON.stringify(defaults, null, 2)}\n`);
    return defaults;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const normalized = normalizeSettings(raw);
    if (JSON.stringify(raw) !== JSON.stringify(normalized)) {
      fs.writeFileSync(settingsPath, `${JSON.stringify(normalized, null, 2)}\n`);
    }
    return normalized;
  } catch {
    const fallback = normalizeSettings();
    fs.writeFileSync(settingsPath, `${JSON.stringify(fallback, null, 2)}\n`);
    return fallback;
  }
}

export function saveSettings(partial) {
  const next = normalizeSettings(deepMerge(loadSettings(), partial));
  fs.writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

export function getPublicSettings() {
  const settings = loadSettings();
  return {
    app: settings.app,
    strava: {
      clientId: settings.strava.clientId,
      clientSecretConfigured: Boolean(settings.strava.clientSecret),
      redirectUri: settings.strava.redirectUri,
      scopes: settings.strava.scopes
    }
  };
}

export function getStravaConfig() {
  const settings = loadSettings();
  return settings.strava;
}

export function getAppConfig() {
  return loadSettings().app;
}

export function hasStravaCredentials() {
  const strava = getStravaConfig();
  return Boolean(strava.clientId && strava.clientSecret && strava.redirectUri);
}

export function getSetupState({ connected = false, rideCount = 0 } = {}) {
  const settings = loadSettings();
  return {
    setupComplete: Boolean(settings.app.setupComplete || connected),
    connected,
    rideCount,
    needsCredentials: !hasStravaCredentials(),
    canConnect: hasStravaCredentials(),
    settings: getPublicSettings()
  };
}

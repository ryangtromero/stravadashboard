import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { APP_DIR_NAME, DATA_FILES } from './data-location.js';

const ENV_DATA_DIR = process.env.STRAVA_DASHBOARD_DATA_DIR?.trim();
const RESOLVED_DATA_DIR = process.env.STRAVA_DASHBOARD_RESOLVED_DATA_DIR?.trim();

function getLegacyDataDir() {
  return path.resolve(process.cwd(), 'data');
}

function getDefaultDataDir() {
  if (ENV_DATA_DIR) return path.resolve(ENV_DATA_DIR);
  if (RESOLVED_DATA_DIR) return path.resolve(RESOLVED_DATA_DIR);

  if (process.env.APPDATA) {
    return path.join(process.env.APPDATA, APP_DIR_NAME);
  }

  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', APP_DIR_NAME);
  }

  return path.join(os.homedir(), '.local', 'share', APP_DIR_NAME);
}

export function getDataDir() {
  return getDefaultDataDir();
}

export function getDataLocationSummary() {
  const dataDir = getDataDir();
  const legacyDir = getLegacyDataDir();
  return {
    dataDir,
    settingsPath: path.join(dataDir, 'settings.json'),
    dbPath: path.join(dataDir, 'strava.db'),
    envOverride: Boolean(ENV_DATA_DIR),
    legacyDir,
    usingLegacyDir: path.resolve(dataDir) === path.resolve(legacyDir)
  };
}

export function ensureDataDir() {
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

export function getDataPath(...parts) {
  return path.join(ensureDataDir(), ...parts);
}

export function legacyDataExists() {
  const legacyDir = getLegacyDataDir();
  if (!fs.existsSync(legacyDir)) return false;
  return DATA_FILES.some((fileName) => fs.existsSync(path.join(legacyDir, fileName)));
}

export function migrateLegacyDataIfNeeded() {
  return getDataDir();
}

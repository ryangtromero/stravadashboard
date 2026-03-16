import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const APP_DIR_NAME = 'Strava Dashboard';
const ENV_DATA_DIR = process.env.STRAVA_DASHBOARD_DATA_DIR?.trim();

function getLegacyDataDir() {
  return path.resolve(process.cwd(), 'data');
}

function getDefaultDataDir() {
  if (ENV_DATA_DIR) return path.resolve(ENV_DATA_DIR);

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

export function ensureDataDir() {
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

export function getDataPath(...parts) {
  return path.join(ensureDataDir(), ...parts);
}

export function migrateLegacyDataIfNeeded() {
  const targetDir = ensureDataDir();
  const legacyDir = getLegacyDataDir();

  if (path.resolve(targetDir) === path.resolve(legacyDir)) return targetDir;
  if (!fs.existsSync(legacyDir)) return targetDir;

  for (const fileName of ['settings.json', 'strava.db', 'strava.db-shm', 'strava.db-wal']) {
    const sourcePath = path.join(legacyDir, fileName);
    const targetPath = path.join(targetDir, fileName);
    if (fs.existsSync(sourcePath) && !fs.existsSync(targetPath)) {
      fs.copyFileSync(sourcePath, targetPath);
    }
  }

  return targetDir;
}

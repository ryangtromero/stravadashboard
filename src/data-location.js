import fs from 'node:fs';
import path from 'node:path';

export const APP_DIR_NAME = 'Strava Dashboard';
export const DATA_LOCATION_FILE = 'data-location.json';
export const DATA_FILES = ['settings.json', 'strava.db', 'strava.db-shm', 'strava.db-wal'];

export function getBootstrapConfigPath(defaultUserDataDir) {
  return path.join(defaultUserDataDir, DATA_LOCATION_FILE);
}

export function getPortableSiblingDir(appPath) {
  const appContainer = process.platform === 'darwin'
    ? path.dirname(appPath)
    : path.dirname(appPath);
  return path.join(appContainer, `${APP_DIR_NAME} Data`);
}

export function getLegacyDataDir(baseDir = process.cwd()) {
  return path.resolve(baseDir, 'data');
}

export function loadBootstrapConfig(defaultUserDataDir) {
  const configPath = getBootstrapConfigPath(defaultUserDataDir);
  if (!fs.existsSync(configPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return null;
  }
}

export function saveBootstrapConfig(defaultUserDataDir, config) {
  fs.mkdirSync(defaultUserDataDir, { recursive: true });
  fs.writeFileSync(getBootstrapConfigPath(defaultUserDataDir), `${JSON.stringify(config, null, 2)}\n`);
}

export function resolveDataLocation({ defaultUserDataDir, appPath, env = process.env } = {}) {
  const envDir = env.STRAVA_DASHBOARD_DATA_DIR?.trim();
  const bootstrap = loadBootstrapConfig(defaultUserDataDir);
  const portableDir = getPortableSiblingDir(appPath);

  if (envDir) {
    return {
      mode: 'custom',
      source: 'env',
      dataDir: path.resolve(envDir),
      defaultDir: defaultUserDataDir,
      portableDir,
      customPath: path.resolve(envDir),
      bootstrapComplete: true
    };
  }

  const mode = bootstrap?.mode === 'portable' || bootstrap?.mode === 'custom' ? bootstrap.mode : 'appData';
  const customPath = bootstrap?.customPath ? path.resolve(bootstrap.customPath) : null;
  const dataDir = mode === 'portable'
    ? portableDir
    : mode === 'custom' && customPath
      ? customPath
      : defaultUserDataDir;

  return {
    mode,
    source: bootstrap ? 'bootstrap' : 'default',
    dataDir,
    defaultDir: defaultUserDataDir,
    portableDir,
    customPath,
    bootstrapComplete: Boolean(bootstrap)
  };
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  return dirPath;
}

export function dataFilesPresent(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return false;
  return DATA_FILES.some((fileName) => fs.existsSync(path.join(dirPath, fileName)));
}

export function inspectStorageOptions({ defaultUserDataDir, appPath, cwd = process.cwd(), env = process.env } = {}) {
  const resolved = resolveDataLocation({ defaultUserDataDir, appPath, env });
  const legacyDir = getLegacyDataDir(cwd);
  return {
    resolved,
    bootstrapConfigPath: getBootstrapConfigPath(defaultUserDataDir),
    legacyDir,
    legacyDataExists: dataFilesPresent(legacyDir),
    hasDefaultData: dataFilesPresent(resolved.defaultDir),
    hasPortableData: dataFilesPresent(resolved.portableDir),
    hasCustomData: resolved.customPath ? dataFilesPresent(resolved.customPath) : false,
    isFirstRun: !resolved.bootstrapComplete && !env.STRAVA_DASHBOARD_DATA_DIR?.trim()
  };
}

export function migrateDataFiles(sourceDir, targetDir) {
  const from = path.resolve(sourceDir);
  const to = path.resolve(targetDir);
  ensureDir(to);
  if (from === to || !fs.existsSync(from)) return { copied: [] };

  const copied = [];
  for (const fileName of DATA_FILES) {
    const sourcePath = path.join(from, fileName);
    const targetPath = path.join(to, fileName);
    if (fs.existsSync(sourcePath) && !fs.existsSync(targetPath)) {
      fs.copyFileSync(sourcePath, targetPath);
      copied.push(fileName);
    }
  }

  return { copied };
}

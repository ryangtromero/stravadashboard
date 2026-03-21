import { DatabaseSync } from 'node:sqlite';
import { getDataPath, migrateLegacyDataIfNeeded } from './paths.js';

migrateLegacyDataIfNeeded();
const db = new DatabaseSync(getDataPath('strava.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
`);

const MILES_PER_METER = 0.000621371;
const FEET_PER_METER = 3.28084;
const MS_PER_DAY = 86400000;
const LOCAL_TIME_ZONE = 'America/Los_Angeles';
const RIDE_LIKE_SPORT_TYPES = new Set(['Ride', 'VirtualRide', 'GravelRide', 'MountainBikeRide', 'EBikeRide', 'EMountainBikeRide', 'Handcycle', 'Velomobile']);
const RIDE_LIKE_TYPES = new Set(['Ride', 'VirtualRide']);

const DEFAULT_FITNESS_RESPONSE = {
  overview: null,
  currentWeek: null,
  previousWeek: null,
  rolling: {
    current7DayLoad: 0,
    current28DayLoad: 0,
    ratio: 0,
    status: 'no baseline'
  },
  consistency: {
    activeDaysLast28: 0,
    longestDayStreak: 0,
    currentDayStreak: 0,
    weeksWithRidesLast12: 0,
    totalWeeks: 12,
    longestStreakWeeks: 0,
    currentWeekStreak: 0
  },
  sensorCoverage: {
    totalRides: 0,
    hrRideCount: 0,
    powerRideCount: 0,
    cadenceRideCount: 0,
    hrPercent: 0,
    powerPercent: 0,
    cadencePercent: 0,
    latestRideWithPower: null,
    latestRideWithHeartRate: null,
    latestRideWithCadence: null
  },
  daily: [],
  weekly: []
};

db.exec(`
  CREATE TABLE IF NOT EXISTS auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    athlete_id INTEGER,
    access_token TEXT,
    refresh_token TEXT,
    expires_at INTEGER,
    scope TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    sport_type TEXT,
    type TEXT,
    distance REAL,
    moving_time INTEGER,
    elapsed_time INTEGER,
    total_elevation_gain REAL,
    average_speed REAL,
    max_speed REAL,
    start_date TEXT,
    timezone TEXT,
    kudos_count INTEGER,
    achievement_count INTEGER,
    trainer INTEGER,
    commute INTEGER,
    manual INTEGER,
    private INTEGER,
    raw_json TEXT NOT NULL,
    synced_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS streams (
    activity_id INTEGER PRIMARY KEY,
    points_json TEXT NOT NULL,
    point_count INTEGER NOT NULL DEFAULT 0,
    bounds_json TEXT,
    fetched_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sync_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_sync_at TEXT,
    last_sync_status TEXT,
    last_sync_message TEXT,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  INSERT OR IGNORE INTO sync_state (id, last_sync_status, last_sync_message)
  VALUES (1, 'idle', 'Not synced yet');

  CREATE TABLE IF NOT EXISTS derived_yearly_stats (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload_json TEXT NOT NULL,
    refreshed_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS derived_insights (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload_json TEXT NOT NULL,
    refreshed_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS derived_fitness_trends (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload_json TEXT NOT NULL,
    refreshed_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS derived_heatmap (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload_json TEXT NOT NULL,
    refreshed_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS derived_meta (
    key TEXT PRIMARY KEY,
    dirty INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS derived_ride_details (
    activity_id INTEGER PRIMARY KEY,
    summary_json TEXT NOT NULL,
    refreshed_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (activity_id) REFERENCES activities(id) ON DELETE CASCADE
  );
`);

db.exec(`
  INSERT OR IGNORE INTO derived_meta (key, dirty) VALUES
    ('yearly', 1),
    ('insights', 1),
    ('fitness', 1),
    ('heatmap', 1);
`);

function getLocalDateParts(date) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: LOCAL_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short'
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: parts.weekday
  };
}

function formatDateKey(date) {
  const parts = getLocalDateParts(date);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function getDayOfYear(date) {
  const parts = getLocalDateParts(date);
  return Math.floor((Date.UTC(parts.year, parts.month - 1, parts.day) - Date.UTC(parts.year, 0, 0)) / MS_PER_DAY);
}

function getWeekStart(date) {
  const parts = getLocalDateParts(date);
  const localMidnightUtc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekdayMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 0 };
  const day = weekdayMap[parts.weekday] ?? 0;
  const diff = day === 0 ? -6 : 1 - day;
  localMidnightUtc.setUTCDate(localMidnightUtc.getUTCDate() + diff);
  localMidnightUtc.setUTCHours(0, 0, 0, 0);
  return localMidnightUtc;
}

function toIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

function titleCaseWords(value = '') {
  return String(value)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function roundNumber(value, digits = 1) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : 0;
}

function getLoadFromRide(ride) {
  const miles = (ride.distance ?? 0) * MILES_PER_METER;
  const hours = (ride.moving_time ?? 0) / 3600;
  const elevationFeet = (ride.total_elevation_gain ?? 0) * FEET_PER_METER;
  return miles * 0.7 + hours * 18 + elevationFeet / 900;
}

function parseRideSensors(rawJson) {
  if (!rawJson) return {};
  try {
    const raw = JSON.parse(rawJson);
    return {
      averageHeartrate: typeof raw.average_heartrate === 'number' ? raw.average_heartrate : null,
      maxHeartrate: typeof raw.max_heartrate === 'number' ? raw.max_heartrate : null,
      averageWatts: typeof raw.average_watts === 'number' ? raw.average_watts : null,
      weightedAverageWatts: typeof raw.weighted_average_watts === 'number' ? raw.weighted_average_watts : null,
      averageCadence: typeof raw.average_cadence === 'number' ? raw.average_cadence : null,
      sufferScore: typeof raw.suffer_score === 'number' ? raw.suffer_score : null,
      kilojoules: typeof raw.kilojoules === 'number' ? raw.kilojoules : null,
      deviceWatts: raw.device_watts === true || raw.device_watts === 1
    };
  } catch {
    return {};
  }
}

function buildMilestoneEvent({ category, title, detail, value, date, rideId, rideName, tone = 'milestone' }) {
  return {
    category,
    title,
    detail,
    value,
    date,
    rideId,
    rideName,
    tone,
    summary: `${title}${detail ? ` · ${detail}` : ''}`
  };
}

export function isRideLikeActivity(activity) {
  const sportType = activity?.sport_type ? String(activity.sport_type) : '';
  const type = activity?.type ? String(activity.type) : '';
  return RIDE_LIKE_SPORT_TYPES.has(sportType) || RIDE_LIKE_TYPES.has(type);
}

function getRideRows() {
  return db.prepare(`
    SELECT id, name, sport_type, type, start_date, distance, moving_time, elapsed_time, total_elevation_gain, average_speed, max_speed, kudos_count, achievement_count, raw_json
    FROM activities
    ORDER BY datetime(start_date) ASC
  `).all().filter(isRideLikeActivity);
}

export function getLatestRideLikeActivityTimestamp() {
  const row = db.prepare(`
    SELECT start_date, sport_type, type
    FROM activities
    ORDER BY datetime(start_date) DESC
    LIMIT 250
  `).all().find(isRideLikeActivity);
  if (!row?.start_date) return null;
  const timestamp = Math.floor(new Date(row.start_date).getTime() / 1000);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function markDerivedDirty(keys = []) {
  const stmt = db.prepare(`
    INSERT INTO derived_meta (key, dirty, updated_at)
    VALUES (?, 1, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET
      dirty=1,
      updated_at=CURRENT_TIMESTAMP
  `);
  for (const key of keys) stmt.run(key);
}

function clearDerivedDirty(keys = []) {
  const stmt = db.prepare(`
    UPDATE derived_meta
    SET dirty = 0,
        updated_at = CURRENT_TIMESTAMP
    WHERE key = ?
  `);
  for (const key of keys) stmt.run(key);
}

function isDerivedDirty(key) {
  const row = db.prepare('SELECT dirty FROM derived_meta WHERE key = ?').get(key);
  return !row || row.dirty === 1;
}

export function saveAuth(auth) {
  const stmt = db.prepare(`
    INSERT INTO auth (id, athlete_id, access_token, refresh_token, expires_at, scope, updated_at)
    VALUES (1, @athlete_id, @access_token, @refresh_token, @expires_at, @scope, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      athlete_id=excluded.athlete_id,
      access_token=excluded.access_token,
      refresh_token=excluded.refresh_token,
      expires_at=excluded.expires_at,
      scope=excluded.scope,
      updated_at=CURRENT_TIMESTAMP
  `);
  stmt.run({
    athlete_id: auth.athlete_id,
    access_token: auth.access_token,
    refresh_token: auth.refresh_token,
    expires_at: auth.expires_at,
    scope: auth.scope
  });
}

export function getAuth() {
  return db.prepare('SELECT * FROM auth WHERE id = 1').get() ?? null;
}

function toSqliteBool(value) {
  if (value === true) return 1;
  if (value === false) return 0;
  return value ?? null;
}

export function upsertActivity(activity) {
  const existing = db.prepare('SELECT raw_json FROM activities WHERE id = ?').get(activity.id);
  const nextRawJson = JSON.stringify(activity);
  const changed = !existing || existing.raw_json !== nextRawJson;
  const stmt = db.prepare(`
    INSERT INTO activities (
      id, name, sport_type, type, distance, moving_time, elapsed_time,
      total_elevation_gain, average_speed, max_speed, start_date, timezone,
      kudos_count, achievement_count, trainer, commute, manual, private, raw_json, synced_at
    ) VALUES (
      @id, @name, @sport_type, @type, @distance, @moving_time, @elapsed_time,
      @total_elevation_gain, @average_speed, @max_speed, @start_date, @timezone,
      @kudos_count, @achievement_count, @trainer, @commute, @manual, @private, @raw_json, CURRENT_TIMESTAMP
    )
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,
      sport_type=excluded.sport_type,
      type=excluded.type,
      distance=excluded.distance,
      moving_time=excluded.moving_time,
      elapsed_time=excluded.elapsed_time,
      total_elevation_gain=excluded.total_elevation_gain,
      average_speed=excluded.average_speed,
      max_speed=excluded.max_speed,
      start_date=excluded.start_date,
      timezone=excluded.timezone,
      kudos_count=excluded.kudos_count,
      achievement_count=excluded.achievement_count,
      trainer=excluded.trainer,
      commute=excluded.commute,
      manual=excluded.manual,
      private=excluded.private,
      raw_json=excluded.raw_json,
      synced_at=CURRENT_TIMESTAMP
  `);
  stmt.run({
    id: activity.id,
    name: activity.name,
    sport_type: activity.sport_type,
    type: activity.type,
    distance: activity.distance,
    moving_time: activity.moving_time,
    elapsed_time: activity.elapsed_time,
    total_elevation_gain: activity.total_elevation_gain,
    average_speed: activity.average_speed,
    max_speed: activity.max_speed,
    start_date: activity.start_date,
    timezone: activity.timezone,
    kudos_count: activity.kudos_count,
    achievement_count: activity.achievement_count,
    trainer: toSqliteBool(activity.trainer),
    commute: toSqliteBool(activity.commute),
    manual: toSqliteBool(activity.manual),
    private: toSqliteBool(activity.private),
    raw_json: nextRawJson
  });

  if (changed && isRideLikeActivity(activity)) {
    markDerivedDirty(['yearly', 'insights', 'fitness']);
    db.prepare('DELETE FROM derived_ride_details WHERE activity_id = ?').run(activity.id);
  }

  return changed;
}

export function getActivities(limit = 50) {
  return db.prepare(`
    SELECT id, name, sport_type, type, distance, moving_time, elapsed_time,
      total_elevation_gain, average_speed, max_speed, start_date, timezone,
      kudos_count, achievement_count, trainer, commute, manual, private, synced_at
    FROM activities
    ORDER BY datetime(start_date) DESC
    LIMIT ?
  `).all(limit);
}

export function hasStream(activityId) {
  const row = db.prepare('SELECT 1 AS present FROM streams WHERE activity_id = ?').get(activityId);
  return Boolean(row?.present);
}

function getCachedRideDetailSummary(activityId) {
  const row = db.prepare('SELECT summary_json FROM derived_ride_details WHERE activity_id = ?').get(activityId);
  if (!row?.summary_json) return null;
  try {
    return JSON.parse(row.summary_json);
  } catch {
    return null;
  }
}

function writeRideDetailSummary(activityId, summary) {
  db.prepare(`
    INSERT INTO derived_ride_details (activity_id, summary_json, refreshed_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(activity_id) DO UPDATE SET
      summary_json=excluded.summary_json,
      refreshed_at=CURRENT_TIMESTAMP
  `).run(activityId, JSON.stringify(summary));
}

function buildRideDetailSummary(activityId) {
  const activity = db.prepare(`
    SELECT id, name, sport_type, type, distance, moving_time, elapsed_time,
      total_elevation_gain, average_speed, max_speed, start_date, timezone,
      kudos_count, achievement_count, trainer, commute, manual, private, synced_at, raw_json
    FROM activities
    WHERE id = ?
  `).get(activityId);
  if (!activity) return null;

  const sensors = parseRideSensors(activity.raw_json);
  const streamRow = db.prepare(`
    SELECT point_count, bounds_json, fetched_at
    FROM streams
    WHERE activity_id = ?
  `).get(activityId);

  return {
    id: activity.id,
    name: activity.name,
    sport_type: activity.sport_type,
    type: activity.type,
    distance: activity.distance,
    moving_time: activity.moving_time,
    elapsed_time: activity.elapsed_time,
    total_elevation_gain: activity.total_elevation_gain,
    average_speed: activity.average_speed,
    max_speed: activity.max_speed,
    start_date: activity.start_date,
    timezone: activity.timezone,
    kudos_count: activity.kudos_count,
    achievement_count: activity.achievement_count,
    trainer: activity.trainer,
    commute: activity.commute,
    manual: activity.manual,
    private: activity.private,
    synced_at: activity.synced_at,
    sensors,
    stream: streamRow ? {
      pointCount: streamRow.point_count,
      bounds: streamRow.bounds_json ? JSON.parse(streamRow.bounds_json) : null,
      fetchedAt: streamRow.fetched_at
    } : null
  };
}

export function getActivityById(activityId) {
  const cached = getCachedRideDetailSummary(activityId);
  if (cached) return cached;
  const summary = buildRideDetailSummary(activityId);
  if (summary) writeRideDetailSummary(activityId, summary);
  return summary;
}

export function getSyncState() {
  return db.prepare('SELECT * FROM sync_state WHERE id = 1').get() ?? null;
}

export function getSummary() {
  const rides = db.prepare(`
    SELECT distance, moving_time, total_elevation_gain, sport_type, type
    FROM activities
  `).all().filter(isRideLikeActivity);

  const row = rides.reduce((acc, ride) => {
    acc.count += 1;
    acc.distance += ride.distance ?? 0;
    acc.movingTime += ride.moving_time ?? 0;
    acc.elevation += ride.total_elevation_gain ?? 0;
    return acc;
  }, { count: 0, distance: 0, movingTime: 0, elevation: 0 });

  const sync = getSyncState();
  return { ...row, lastSyncAt: sync?.last_sync_at ?? null, syncStatus: sync?.last_sync_status ?? 'idle', connected: !!getAuth() };
}

export function saveStream(activityId, stream) {
  const existing = db.prepare('SELECT points_json FROM streams WHERE activity_id = ?').get(activityId);
  const points = Array.isArray(stream?.points) ? stream.points : [];
  const bounds = points.length
    ? points.reduce((acc, point) => ({
        minLat: Math.min(acc.minLat, point.lat),
        maxLat: Math.max(acc.maxLat, point.lat),
        minLng: Math.min(acc.minLng, point.lng),
        maxLng: Math.max(acc.maxLng, point.lng)
      }), { minLat: points[0].lat, maxLat: points[0].lat, minLng: points[0].lng, maxLng: points[0].lng })
    : null;

  const pointsJson = JSON.stringify(points);
  db.prepare(`
    INSERT INTO streams (activity_id, points_json, point_count, bounds_json, fetched_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(activity_id) DO UPDATE SET
      points_json=excluded.points_json,
      point_count=excluded.point_count,
      bounds_json=excluded.bounds_json,
      fetched_at=CURRENT_TIMESTAMP
  `).run(activityId, pointsJson, points.length, bounds ? JSON.stringify(bounds) : null);

  if (!existing || existing.points_json !== pointsJson) {
    markDerivedDirty(['heatmap']);
    db.prepare('DELETE FROM derived_ride_details WHERE activity_id = ?').run(activityId);
    return true;
  }

  return false;
}

export function getStream(activityId) {
  const row = db.prepare(`
    SELECT activity_id, point_count, points_json, bounds_json, fetched_at
    FROM streams
    WHERE activity_id = ?
  `).get(activityId);

  if (!row) return null;
  return {
    activityId: row.activity_id,
    pointCount: row.point_count,
    points: JSON.parse(row.points_json),
    bounds: row.bounds_json ? JSON.parse(row.bounds_json) : null,
    fetchedAt: row.fetched_at
  };
}


function readDerivedPayload(tableName, fallbackFactory, options = {}) {
  if (options.dirtyKey && isDerivedDirty(options.dirtyKey)) {
    const payload = fallbackFactory();
    writeDerivedPayload(tableName, payload);
    clearDerivedDirty([options.dirtyKey]);
    return payload;
  }

  const row = db.prepare(`SELECT payload_json FROM ${tableName} WHERE id = 1`).get();
  if (row?.payload_json) {
    try {
      return JSON.parse(row.payload_json);
    } catch {
      // fall through and rebuild
    }
  }
  const payload = fallbackFactory();
  writeDerivedPayload(tableName, payload);
  return payload;
}

function writeDerivedPayload(tableName, payload) {
  db.prepare(`
    INSERT INTO ${tableName} (id, payload_json, refreshed_at)
    VALUES (1, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET
      payload_json=excluded.payload_json,
      refreshed_at=CURRENT_TIMESTAMP
  `).run(JSON.stringify(payload));
}

function computeHeatmapData() {
  const rows = db.prepare(`
    SELECT activity_id, point_count, points_json, bounds_json, fetched_at
    FROM streams
    WHERE point_count > 0
    ORDER BY activity_id DESC
  `).all();

  const activities = rows.map((row) => ({
    activityId: row.activity_id,
    pointCount: row.point_count,
    points: JSON.parse(row.points_json),
    bounds: row.bounds_json ? JSON.parse(row.bounds_json) : null,
    fetchedAt: row.fetched_at
  }));

  return {
    activities,
    coverage: {
      streamCount: activities.length,
      pointCount: activities.reduce((sum, row) => sum + (row.pointCount ?? 0), 0)
    }
  };
}

export function getHeatmapData() {
  return readDerivedPayload('derived_heatmap', computeHeatmapData, { dirtyKey: 'heatmap' }).activities ?? [];
}

export function getStreamCoverage() {
  const payload = readDerivedPayload('derived_heatmap', computeHeatmapData, { dirtyKey: 'heatmap' });
  return payload.coverage ?? { streamCount: 0, pointCount: 0 };
}

function computeYearlyStats() {
  const rows = getRideRows();

  const now = new Date();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const years = new Map();

  for (const row of rows) {
    const date = new Date(row.start_date);
    const year = date.getFullYear();
    if (!years.has(year)) {
      years.set(year, {
        year,
        rides: 0,
        distance: 0,
        movingTime: 0,
        elevation: 0,
        distanceToDate: 0,
        ridesToDate: 0,
        cumulativeMilesByDay: new Map()
      });
    }

    const stats = years.get(year);
    stats.rides += 1;
    stats.distance += row.distance ?? 0;
    stats.movingTime += row.moving_time ?? 0;
    stats.elevation += row.total_elevation_gain ?? 0;

    const dayOfYear = getDayOfYear(date);
    stats.cumulativeMilesByDay.set(dayOfYear, (stats.cumulativeMilesByDay.get(dayOfYear) ?? 0) + ((row.distance ?? 0) * MILES_PER_METER));

    const rideMonth = date.getMonth() + 1;
    const rideDay = date.getDate();
    if (rideMonth < month || (rideMonth === month && rideDay <= day)) {
      stats.distanceToDate += row.distance ?? 0;
      stats.ridesToDate += 1;
    }
  }

  const result = Array.from(years.values()).sort((a, b) => b.year - a.year).map((stats) => {
    let running = 0;
    const cumulative = [];
    const maxDay = Math.max(...stats.cumulativeMilesByDay.keys(), 0);
    for (let d = 1; d <= maxDay; d += 1) {
      running += stats.cumulativeMilesByDay.get(d) ?? 0;
      cumulative.push({ day: d, miles: Number(running.toFixed(2)) });
    }

    return {
      year: stats.year,
      rides: stats.rides,
      miles: Number((stats.distance * MILES_PER_METER).toFixed(1)),
      hours: Number((stats.movingTime / 3600).toFixed(1)),
      elevationFeet: Math.round(stats.elevation * FEET_PER_METER),
      ridesToDate: stats.ridesToDate,
      milesToDate: Number((stats.distanceToDate * MILES_PER_METER).toFixed(1)),
      cumulative
    };
  });

  return {
    asOf: `${now.getFullYear()}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    years: result
  };
}

export function getYearlyStats() {
  return readDerivedPayload('derived_yearly_stats', computeYearlyStats, { dirtyKey: 'yearly' });
}

function computeInsights() {
  const rides = getRideRows();
  const now = new Date();
  const currentYear = now.getFullYear();
  const dayOfYear = getDayOfYear(now);
  const startOfYear = Date.UTC(currentYear, 0, 1);
  const startOfNextYear = Date.UTC(currentYear + 1, 0, 1);
  const daysInYear = Math.round((startOfNextYear - startOfYear) / MS_PER_DAY);

  const yearlyMap = new Map();
  const lifetimeMilestones = [];
  let cumulativeMiles = 0;
  let rideCount = 0;
  let nextMileageMilestone = 500;
  let nextRideMilestone = 50;

  let longestRide = null;
  let biggestClimb = null;
  let fastestAverage = null;
  const recordEvents = [];

  for (const ride of rides) {
    const date = new Date(ride.start_date);
    const year = date.getUTCFullYear();
    const rideDayOfYear = getDayOfYear(date);
    const miles = (ride.distance ?? 0) * MILES_PER_METER;
    const feet = Math.round((ride.total_elevation_gain ?? 0) * FEET_PER_METER);
    const avgMph = (ride.average_speed ?? 0) * 2.23694;

    if (!yearlyMap.has(year)) {
      yearlyMap.set(year, { year, milesToDate: 0, ridesToDate: 0, fullYearMiles: 0, fullYearRides: 0 });
    }
    const yearStats = yearlyMap.get(year);
    yearStats.fullYearMiles += miles;
    yearStats.fullYearRides += 1;
    if (rideDayOfYear <= dayOfYear) {
      yearStats.milesToDate += miles;
      yearStats.ridesToDate += 1;
    }

    rideCount += 1;
    cumulativeMiles += miles;
    while (cumulativeMiles >= nextMileageMilestone) {
      lifetimeMilestones.push(buildMilestoneEvent({
        category: 'Distance milestone',
        title: `${nextMileageMilestone.toLocaleString()} lifetime miles`,
        detail: `Hit during ${ride.name}`,
        value: nextMileageMilestone,
        date: formatDateKey(date),
        rideId: ride.id,
        rideName: ride.name,
        tone: 'milestone'
      }));
      nextMileageMilestone += 500;
    }
    while (rideCount >= nextRideMilestone) {
      lifetimeMilestones.push(buildMilestoneEvent({
        category: 'Ride-count milestone',
        title: `Ride number ${nextRideMilestone}`,
        detail: `${nextRideMilestone} rides in the archive`,
        value: nextRideMilestone,
        date: formatDateKey(date),
        rideId: ride.id,
        rideName: ride.name,
        tone: 'milestone'
      }));
      nextRideMilestone += 50;
    }

    if (!longestRide || miles > longestRide.value) {
      longestRide = { value: Number(miles.toFixed(1)), rideId: ride.id, rideName: ride.name, date: formatDateKey(date), title: 'Longest ride', valueLabel: `${miles.toFixed(1)} mi` };
      recordEvents.push(buildMilestoneEvent({
        category: 'Distance PR',
        title: 'New longest ride',
        detail: `${miles.toFixed(1)} mi on ${ride.name}`,
        value: Number(miles.toFixed(1)),
        date: formatDateKey(date),
        rideId: ride.id,
        rideName: ride.name,
        tone: 'record'
      }));
    }
    if (!biggestClimb || feet > biggestClimb.value) {
      biggestClimb = { value: feet, rideId: ride.id, rideName: ride.name, date: formatDateKey(date), title: 'Biggest climb', valueLabel: `${feet.toLocaleString()} ft` };
      recordEvents.push(buildMilestoneEvent({
        category: 'Climbing PR',
        title: 'New climbing high',
        detail: `${feet.toLocaleString()} ft on ${ride.name}`,
        value: feet,
        date: formatDateKey(date),
        rideId: ride.id,
        rideName: ride.name,
        tone: 'record'
      }));
    }
    if (miles >= 10 && (!fastestAverage || avgMph > fastestAverage.value)) {
      fastestAverage = { value: Number(avgMph.toFixed(1)), rideId: ride.id, rideName: ride.name, date: formatDateKey(date), title: 'Fastest average speed', valueLabel: `${avgMph.toFixed(1)} mph` };
      recordEvents.push(buildMilestoneEvent({
        category: 'Speed PR',
        title: 'Fastest average speed',
        detail: `${avgMph.toFixed(1)} mph on ${ride.name}`,
        value: Number(avgMph.toFixed(1)),
        date: formatDateKey(date),
        rideId: ride.id,
        rideName: ride.name,
        tone: 'record'
      }));
    }
  }

  const years = Array.from(yearlyMap.values()).sort((a, b) => b.year - a.year).map((year) => ({
    ...year,
    milesToDate: Number(year.milesToDate.toFixed(1)),
    fullYearMiles: Number(year.fullYearMiles.toFixed(1))
  }));

  const current = years.find((year) => year.year === currentYear) ?? { year: currentYear, milesToDate: 0, ridesToDate: 0, fullYearMiles: 0, fullYearRides: 0 };
  const priorYears = years.filter((year) => year.year < currentYear).slice(0, 3);
  const paceComparisons = priorYears.map((year) => {
    const delta = Number((current.milesToDate - year.milesToDate).toFixed(1));
    return {
      year: year.year,
      currentMilesToDate: current.milesToDate,
      priorMilesToDate: year.milesToDate,
      deltaMiles: delta,
      ahead: delta >= 0,
      ridesDelta: current.ridesToDate - year.ridesToDate,
      headline: delta >= 0
        ? `${Math.abs(delta).toFixed(1)} mi ahead of ${year.year}`
        : `${Math.abs(delta).toFixed(1)} mi behind ${year.year}`
    };
  });

  const projectedMiles = dayOfYear > 0 ? Number(((current.milesToDate / dayOfYear) * daysInYear).toFixed(1)) : 0;
  const pace = {
    currentYear,
    asOfDay: dayOfYear,
    currentMilesToDate: current.milesToDate,
    currentRidesToDate: current.ridesToDate,
    projectedMiles,
    comparisons: paceComparisons,
    bestPriorYearToDate: priorYears.length ? priorYears.reduce((best, year) => (year.milesToDate > best.milesToDate ? year : best), priorYears[0]) : null
  };

  const records = { longestRide, biggestClimb, fastestAverage };
  const recordLeaders = Object.values(records)
    .filter(Boolean)
    .map((record) => ({
      category: titleCaseWords(record.title),
      title: record.title,
      valueLabel: record.valueLabel,
      rideName: record.rideName,
      date: record.date,
      rideId: record.rideId
    }));

  return {
    pace,
    records,
    recordLeaders,
    recordEvents: recordEvents.slice(-8).reverse(),
    milestones: lifetimeMilestones.slice(-8).reverse()
  };
}

export function getInsights() {
  return readDerivedPayload('derived_insights', computeInsights, { dirtyKey: 'insights' });
}

function computeFitnessTrends() {
  const rides = getRideRows().map((ride) => ({ ...ride, sensors: parseRideSensors(ride.raw_json) }));
  if (!rides.length) return DEFAULT_FITNESS_RESPONSE;

  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dailyMap = new Map();
  const weeklyMap = new Map();

  let hrRideCount = 0;
  let powerRideCount = 0;
  let cadenceRideCount = 0;
  let latestRideWithPower = null;
  let latestRideWithHeartRate = null;
  let latestRideWithCadence = null;

  for (const ride of rides) {
    const date = new Date(ride.start_date);
    const dayKey = formatDateKey(date);
    const weekKey = toIsoDate(getWeekStart(date));
    const miles = (ride.distance ?? 0) * MILES_PER_METER;
    const hours = (ride.moving_time ?? 0) / 3600;
    const elevationFeet = (ride.total_elevation_gain ?? 0) * FEET_PER_METER;
    const load = getLoadFromRide(ride);
    const { averageHeartrate, averageWatts, weightedAverageWatts, averageCadence } = ride.sensors;

    if (averageHeartrate != null) {
      hrRideCount += 1;
      latestRideWithHeartRate = { id: ride.id, name: ride.name, date: dayKey, averageHeartrate: roundNumber(averageHeartrate, 0) };
    }
    if (averageWatts != null || weightedAverageWatts != null) {
      powerRideCount += 1;
      latestRideWithPower = {
        id: ride.id,
        name: ride.name,
        date: dayKey,
        averageWatts: averageWatts != null ? roundNumber(averageWatts, 0) : null,
        weightedAverageWatts: weightedAverageWatts != null ? roundNumber(weightedAverageWatts, 0) : null
      };
    }
    if (averageCadence != null) {
      cadenceRideCount += 1;
      latestRideWithCadence = { id: ride.id, name: ride.name, date: dayKey, averageCadence: roundNumber(averageCadence, 1) };
    }

    if (!dailyMap.has(dayKey)) {
      dailyMap.set(dayKey, {
        date: dayKey,
        miles: 0,
        hours: 0,
        elevationFeet: 0,
        rides: 0,
        load: 0,
        hrRideCount: 0,
        powerRideCount: 0,
        cadenceRideCount: 0,
        averageHeartrate: null,
        averageWatts: null,
        weightedAverageWatts: null,
        averageCadence: null,
        peakRideMiles: 0
      });
    }
    const dayEntry = dailyMap.get(dayKey);
    dayEntry.miles += miles;
    dayEntry.hours += hours;
    dayEntry.elevationFeet += elevationFeet;
    dayEntry.rides += 1;
    dayEntry.load += load;
    dayEntry.peakRideMiles = Math.max(dayEntry.peakRideMiles, miles);
    if (averageHeartrate != null) dayEntry.hrRideCount += 1;
    if (averageWatts != null || weightedAverageWatts != null) dayEntry.powerRideCount += 1;
    if (averageCadence != null) dayEntry.cadenceRideCount += 1;

    if (!weeklyMap.has(weekKey)) {
      weeklyMap.set(weekKey, {
        weekStart: weekKey,
        miles: 0,
        rides: 0,
        hours: 0,
        elevationFeet: 0,
        load: 0,
        longestRideMiles: 0,
        activeDays: 0,
        hrRideCount: 0,
        powerRideCount: 0,
        cadenceRideCount: 0,
        averageHeartrate: null,
        averageWatts: null,
        weightedAverageWatts: null,
        averageCadence: null
      });
    }
    const weekEntry = weeklyMap.get(weekKey);
    weekEntry.miles += miles;
    weekEntry.rides += 1;
    weekEntry.hours += hours;
    weekEntry.elevationFeet += elevationFeet;
    weekEntry.load += load;
    weekEntry.longestRideMiles = Math.max(weekEntry.longestRideMiles, miles);
    if (averageHeartrate != null) weekEntry.hrRideCount += 1;
    if (averageWatts != null || weightedAverageWatts != null) weekEntry.powerRideCount += 1;
    if (averageCadence != null) weekEntry.cadenceRideCount += 1;
  }

  const earliestRideDate = new Date(rides[0].start_date);
  const firstDailyDate = new Date(Date.UTC(earliestRideDate.getUTCFullYear(), earliestRideDate.getUTCMonth(), earliestRideDate.getUTCDate()));
  const daily = [];
  for (let cursor = new Date(firstDailyDate); cursor <= todayUtc; cursor = new Date(cursor.getTime() + MS_PER_DAY)) {
    const key = formatDateKey(cursor);
    const base = dailyMap.get(key) || {
      date: key,
      miles: 0,
      hours: 0,
      elevationFeet: 0,
      rides: 0,
      load: 0,
      hrRideCount: 0,
      powerRideCount: 0,
      cadenceRideCount: 0,
      averageHeartrate: null,
      averageWatts: null,
      weightedAverageWatts: null,
      averageCadence: null,
      peakRideMiles: 0
    };
    daily.push(base);
  }

  const ridesByDay = new Map();
  for (const ride of rides) {
    const key = formatDateKey(new Date(ride.start_date));
    if (!ridesByDay.has(key)) ridesByDay.set(key, []);
    ridesByDay.get(key).push(ride);
  }

  for (const day of daily) {
    const ridesOnDay = ridesByDay.get(day.date) || [];
    const hrValues = ridesOnDay.map((ride) => ride.sensors.averageHeartrate).filter((value) => typeof value === 'number');
    const wattsValues = ridesOnDay.map((ride) => ride.sensors.averageWatts).filter((value) => typeof value === 'number');
    const weightedValues = ridesOnDay.map((ride) => ride.sensors.weightedAverageWatts).filter((value) => typeof value === 'number');
    const cadenceValues = ridesOnDay.map((ride) => ride.sensors.averageCadence).filter((value) => typeof value === 'number');
    day.averageHeartrate = hrValues.length ? roundNumber(hrValues.reduce((sum, value) => sum + value, 0) / hrValues.length, 0) : null;
    day.averageWatts = wattsValues.length ? roundNumber(wattsValues.reduce((sum, value) => sum + value, 0) / wattsValues.length, 0) : null;
    day.weightedAverageWatts = weightedValues.length ? roundNumber(weightedValues.reduce((sum, value) => sum + value, 0) / weightedValues.length, 0) : null;
    day.averageCadence = cadenceValues.length ? roundNumber(cadenceValues.reduce((sum, value) => sum + value, 0) / cadenceValues.length, 1) : null;
  }

  for (let index = 0; index < daily.length; index += 1) {
    const last7 = daily.slice(Math.max(0, index - 6), index + 1);
    const last28 = daily.slice(Math.max(0, index - 27), index + 1);
    const load7 = last7.reduce((sum, day) => sum + day.load, 0);
    const load28 = last28.reduce((sum, day) => sum + day.load, 0);
    const acute = load7 / 7;
    const chronic = load28 / 28;
    const ratio = chronic > 0 ? acute / chronic : 0;
    daily[index] = {
      ...daily[index],
      miles: roundNumber(daily[index].miles, 1),
      hours: roundNumber(daily[index].hours, 1),
      elevationFeet: Math.round(daily[index].elevationFeet),
      load: roundNumber(daily[index].load, 1),
      peakRideMiles: roundNumber(daily[index].peakRideMiles, 1),
      load7: roundNumber(load7, 1),
      load28: roundNumber(load28, 1),
      acuteLoad: roundNumber(acute, 1),
      chronicLoad: roundNumber(chronic, 1),
      acuteChronicRatio: roundNumber(ratio, 2)
    };
  }

  const dailyLookup = new Map(daily.map((day) => [day.date, day]));
  for (const week of weeklyMap.values()) {
    const start = new Date(`${week.weekStart}T00:00:00Z`);
    let activeDays = 0;
    const hrValues = [];
    const wattsValues = [];
    const weightedValues = [];
    const cadenceValues = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const key = formatDateKey(new Date(start.getTime() + offset * MS_PER_DAY));
      const day = dailyLookup.get(key);
      if (!day) continue;
      if ((day.rides ?? 0) > 0) activeDays += 1;
      if (day.averageHeartrate != null) hrValues.push(day.averageHeartrate);
      if (day.averageWatts != null) wattsValues.push(day.averageWatts);
      if (day.weightedAverageWatts != null) weightedValues.push(day.weightedAverageWatts);
      if (day.averageCadence != null) cadenceValues.push(day.averageCadence);
    }
    week.activeDays = activeDays;
    week.averageHeartrate = hrValues.length ? roundNumber(hrValues.reduce((sum, value) => sum + value, 0) / hrValues.length, 0) : null;
    week.averageWatts = wattsValues.length ? roundNumber(wattsValues.reduce((sum, value) => sum + value, 0) / wattsValues.length, 0) : null;
    week.weightedAverageWatts = weightedValues.length ? roundNumber(weightedValues.reduce((sum, value) => sum + value, 0) / weightedValues.length, 0) : null;
    week.averageCadence = cadenceValues.length ? roundNumber(cadenceValues.reduce((sum, value) => sum + value, 0) / cadenceValues.length, 1) : null;
  }

  const weeklyStart = getWeekStart(earliestRideDate);
  const weekly = [];
  const currentWeekStart = getWeekStart(todayUtc);
  for (let cursor = new Date(weeklyStart); cursor <= currentWeekStart; cursor = new Date(cursor.getTime() + 7 * MS_PER_DAY)) {
    const key = toIsoDate(cursor);
    const base = weeklyMap.get(key) || {
      weekStart: key,
      miles: 0,
      rides: 0,
      hours: 0,
      elevationFeet: 0,
      load: 0,
      longestRideMiles: 0,
      activeDays: 0,
      hrRideCount: 0,
      powerRideCount: 0,
      cadenceRideCount: 0,
      averageHeartrate: null,
      averageWatts: null,
      weightedAverageWatts: null,
      averageCadence: null
    };
    weekly.push({
      ...base,
      miles: roundNumber(base.miles, 1),
      hours: roundNumber(base.hours, 1),
      elevationFeet: Math.round(base.elevationFeet),
      load: roundNumber(base.load, 1),
      longestRideMiles: roundNumber(base.longestRideMiles, 1)
    });
  }

  let streakWeeks = 0;
  let bestWeekStreak = 0;
  let currentWeekStreak = 0;
  for (const week of weekly) {
    if (week.rides > 0) {
      streakWeeks += 1;
      bestWeekStreak = Math.max(bestWeekStreak, streakWeeks);
    } else {
      streakWeeks = 0;
    }
  }
  for (let index = weekly.length - 1; index >= 0; index -= 1) {
    if (weekly[index].rides > 0) currentWeekStreak += 1;
    else break;
  }

  let bestDayStreak = 0;
  let activeDayStreak = 0;
  let currentDayStreak = 0;
  for (const day of daily) {
    if (day.rides > 0) {
      activeDayStreak += 1;
      bestDayStreak = Math.max(bestDayStreak, activeDayStreak);
    } else {
      activeDayStreak = 0;
    }
  }
  for (let index = daily.length - 1; index >= 0; index -= 1) {
    if (daily[index].rides > 0) currentDayStreak += 1;
    else break;
  }

  const recent12Weeks = weekly.slice(-12);
  const currentWeek = weekly[weekly.length - 1] ?? null;
  const previousWeek = weekly[weekly.length - 2] ?? null;
  const todayMetrics = daily[daily.length - 1] ?? null;
  const last28 = daily.slice(-28);
  const rolling = {
    current7DayLoad: todayMetrics?.load7 ?? 0,
    current28DayLoad: todayMetrics?.load28 ?? 0,
    ratio: todayMetrics?.acuteChronicRatio ?? 0,
    status: (todayMetrics?.acuteChronicRatio ?? 0) >= 1.25 ? 'high' : (todayMetrics?.acuteChronicRatio ?? 0) >= 0.8 ? 'steady' : 'rebuilding'
  };

  const overview = currentWeek ? {
    weekStart: currentWeek.weekStart,
    weekMilesDelta: previousWeek ? roundNumber(currentWeek.miles - previousWeek.miles, 1) : null,
    weekHoursDelta: previousWeek ? roundNumber(currentWeek.hours - previousWeek.hours, 1) : null,
    weekElevationDelta: previousWeek ? Math.round(currentWeek.elevationFeet - previousWeek.elevationFeet) : null,
    loadDelta: previousWeek ? roundNumber(currentWeek.load - previousWeek.load, 1) : null,
    activeDaysLast28: last28.filter((day) => day.rides > 0).length,
    recentPeak7DayLoad: roundNumber(Math.max(...daily.slice(-56).map((day) => day.load7), 0), 1),
    recentPeak28DayLoad: roundNumber(Math.max(...daily.slice(-84).map((day) => day.load28), 0), 1)
  } : null;

  return {
    overview,
    currentWeek,
    previousWeek,
    rolling,
    consistency: {
      activeDaysLast28: last28.filter((day) => day.rides > 0).length,
      longestDayStreak: bestDayStreak,
      currentDayStreak,
      weeksWithRidesLast12: recent12Weeks.filter((week) => week.rides > 0).length,
      totalWeeks: 12,
      longestStreakWeeks: bestWeekStreak,
      currentWeekStreak
    },
    sensorCoverage: {
      totalRides: rides.length,
      hrRideCount,
      powerRideCount,
      cadenceRideCount,
      hrPercent: roundNumber((hrRideCount / rides.length) * 100, 0),
      powerPercent: roundNumber((powerRideCount / rides.length) * 100, 0),
      cadencePercent: roundNumber((cadenceRideCount / rides.length) * 100, 0),
      latestRideWithPower,
      latestRideWithHeartRate,
      latestRideWithCadence
    },
    daily: daily.slice(-112),
    weekly: weekly.slice(-32)
  };
}

export function getFitnessTrends() {
  return readDerivedPayload('derived_fitness_trends', computeFitnessTrends, { dirtyKey: 'fitness' });
}

export function refreshDerivedAnalytics(options = {}) {
  const dirtyKeys = new Set(options.keys || ['yearly', 'insights', 'fitness', 'heatmap']);
  const result = {};

  if (dirtyKeys.has('yearly')) {
    const yearly = computeYearlyStats();
    writeDerivedPayload('derived_yearly_stats', yearly);
    clearDerivedDirty(['yearly']);
    result.yearlyYears = yearly.years?.length ?? 0;
  }
  if (dirtyKeys.has('insights')) {
    const insights = computeInsights();
    writeDerivedPayload('derived_insights', insights);
    clearDerivedDirty(['insights']);
    result.insightRecords = insights.recordLeaders?.length ?? 0;
  }
  if (dirtyKeys.has('fitness')) {
    const trends = computeFitnessTrends();
    writeDerivedPayload('derived_fitness_trends', trends);
    clearDerivedDirty(['fitness']);
    result.trendWeeks = trends.weekly?.length ?? 0;
  }
  if (dirtyKeys.has('heatmap')) {
    const heatmap = computeHeatmapData();
    writeDerivedPayload('derived_heatmap', heatmap);
    clearDerivedDirty(['heatmap']);
    result.heatmapActivities = heatmap.activities?.length ?? 0;
  }

  return result;
}

export function getDirtyDerivedKeys() {
  return db.prepare('SELECT key FROM derived_meta WHERE dirty = 1 ORDER BY key ASC').all().map((row) => row.key);
}

export function updateSyncState(status, message) {
  db.prepare(`
    UPDATE sync_state
    SET last_sync_at = CURRENT_TIMESTAMP,
        last_sync_status = ?,
        last_sync_message = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = 1
  `).run(status, message);
}

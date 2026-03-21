import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getAuth, saveAuth } from './db.js';
import { getStravaConfig, hasStravaCredentials } from './config.js';

const tokenResponseSchema = z.object({
  token_type: z.string(),
  access_token: z.string(),
  expires_at: z.number(),
  expires_in: z.number().optional(),
  refresh_token: z.string(),
  athlete: z.object({ id: z.number() }).optional()
});

const activitySchema = z.object({
  id: z.number(),
  name: z.string(),
  sport_type: z.string().optional().nullable(),
  type: z.string().optional().nullable(),
  distance: z.number().optional().nullable(),
  moving_time: z.number().optional().nullable(),
  elapsed_time: z.number().optional().nullable(),
  total_elevation_gain: z.number().optional().nullable(),
  average_speed: z.number().optional().nullable(),
  max_speed: z.number().optional().nullable(),
  start_date: z.string(),
  timezone: z.string().optional().nullable(),
  kudos_count: z.number().optional().nullable(),
  achievement_count: z.number().optional().nullable(),
  trainer: z.union([z.boolean(), z.number()]).optional().nullable(),
  commute: z.union([z.boolean(), z.number()]).optional().nullable(),
  manual: z.boolean().optional().nullable(),
  private: z.boolean().optional().nullable()
}).passthrough();

let pendingOauthState = null;

function getRequiredConfig() {
  if (!hasStravaCredentials()) {
    throw new Error('Strava credentials are missing. Open Settings and add your client ID, client secret, and redirect URI.');
  }
  return getStravaConfig();
}

export function getAuthorizeUrl() {
  const config = getRequiredConfig();
  pendingOauthState = randomBytes(24).toString('hex');
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: config.scopes || 'read,activity:read_all',
    state: pendingOauthState
  });
  return `https://www.strava.com/oauth/authorize?${params.toString()}`;
}

export function validateOauthState(state) {
  if (!pendingOauthState) {
    throw new Error('No OAuth session is waiting for a callback. Start Connect Strava again from the app.');
  }
  if (!state || state !== pendingOauthState) {
    throw new Error('OAuth state mismatch. Start Connect Strava again from the app.');
  }
  pendingOauthState = null;
}

export async function exchangeCodeForToken(code) {
  const config = getRequiredConfig();
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      grant_type: 'authorization_code'
    })
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token exchange failed: ${text}`);
  }

  const parsed = tokenResponseSchema.parse(await res.json());
  saveAuth({
    athlete_id: parsed.athlete?.id ?? null,
    access_token: parsed.access_token,
    refresh_token: parsed.refresh_token,
    expires_at: parsed.expires_at,
    scope: config.scopes || 'read,activity:read_all'
  });

  return parsed;
}

export async function getValidAccessToken() {
  const auth = getAuth();
  if (!auth) throw new Error('Strava is not connected yet');

  const now = Math.floor(Date.now() / 1000);
  if (auth.expires_at && auth.expires_at > now + 120) {
    return auth.access_token;
  }

  const config = getRequiredConfig();
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: auth.refresh_token
    })
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token refresh failed: ${text}`);
  }

  const parsed = tokenResponseSchema.parse(await res.json());
  saveAuth({
    athlete_id: parsed.athlete?.id ?? auth.athlete_id ?? null,
    access_token: parsed.access_token,
    refresh_token: parsed.refresh_token,
    expires_at: parsed.expires_at,
    scope: auth.scope
  });

  return parsed.access_token;
}

export async function fetchActivities(page = 1, perPage = 100, options = {}) {
  const token = await getValidAccessToken();
  const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
  if (options.after) params.set('after', String(options.after));
  if (options.before) params.set('before', String(options.before));
  const res = await fetch(`https://www.strava.com/api/v3/athlete/activities?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to fetch activities: ${text}`);
  }

  const raw = await res.json();
  return z.array(activitySchema).parse(raw);
}

export async function fetchActivityStreams(activityId) {
  const token = await getValidAccessToken();
  const params = new URLSearchParams({
    keys: 'latlng,distance,time,altitude,velocity_smooth,watts,cadence,heartrate,grade_smooth',
    key_by_type: 'true'
  });

  const res = await fetch(`https://www.strava.com/api/v3/activities/${activityId}/streams?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to fetch streams for ${activityId}: ${text}`);
  }

  const raw = await res.json();
  const latlng = Array.isArray(raw?.latlng?.data) ? raw.latlng.data : [];
  const distance = Array.isArray(raw?.distance?.data) ? raw.distance.data : [];
  const time = Array.isArray(raw?.time?.data) ? raw.time.data : [];
  const altitude = Array.isArray(raw?.altitude?.data) ? raw.altitude.data : [];
  const velocity = Array.isArray(raw?.velocity_smooth?.data) ? raw.velocity_smooth.data : [];
  const watts = Array.isArray(raw?.watts?.data) ? raw.watts.data : [];
  const cadence = Array.isArray(raw?.cadence?.data) ? raw.cadence.data : [];
  const heartrate = Array.isArray(raw?.heartrate?.data) ? raw.heartrate.data : [];
  const grade = Array.isArray(raw?.grade_smooth?.data) ? raw.grade_smooth.data : [];

  const points = latlng
    .filter((point) => Array.isArray(point) && point.length === 2)
    .map((point, index) => ({
      lat: point[0],
      lng: point[1],
      distance: typeof distance[index] === 'number' ? distance[index] : null,
      time: typeof time[index] === 'number' ? time[index] : null,
      altitude: typeof altitude[index] === 'number' ? altitude[index] : null,
      speed: typeof velocity[index] === 'number' ? velocity[index] : null,
      watts: typeof watts[index] === 'number' ? watts[index] : null,
      cadence: typeof cadence[index] === 'number' ? cadence[index] : null,
      heartrate: typeof heartrate[index] === 'number' ? heartrate[index] : null,
      grade: typeof grade[index] === 'number' ? grade[index] : null
    }));

  return {
    activityId,
    points,
    pointCount: points.length
  };
}

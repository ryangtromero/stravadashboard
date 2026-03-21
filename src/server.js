import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exchangeCodeForToken, fetchActivities, fetchActivityStreams, getAuthorizeUrl, validateOauthState } from './strava.js';
import { getActivities, getActivityById, getAuth, getDirtyDerivedKeys, getFitnessTrends, getHeatmapData, getInsights, getLatestRideLikeActivityTimestamp, getStream, getStreamCoverage, getSummary, getSyncState, getYearlyStats, hasStream, isRideLikeActivity, refreshDerivedAnalytics, saveStream, updateSyncState, upsertActivity } from './db.js';
import { getAppConfig, getPublicSettings, getSettingsPath, getSetupState, hasStravaCredentials, loadSettings, saveSettings } from './config.js';
import { getDataLocationSummary } from './paths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


let derivedRefreshPromise = null;

function triggerDerivedRefresh(keys) {
  const uniqueKeys = Array.from(new Set((keys || []).filter(Boolean)));
  if (!uniqueKeys.length) return Promise.resolve(null);
  if (!derivedRefreshPromise) {
    updateSyncState('refreshing', `Refreshing ${uniqueKeys.join(', ')} derived analytics…`);
    derivedRefreshPromise = Promise.resolve().then(() => refreshDerivedAnalytics({ keys: uniqueKeys }))
      .then((result) => {
        updateSyncState('ok', `Sync complete · refreshed ${uniqueKeys.join(', ')} derived analytics`);
        return result;
      })
      .catch((error) => {
        updateSyncState('error', `Derived refresh failed: ${String(error.message || error)}`);
        throw error;
      })
      .finally(() => {
        derivedRefreshPromise = null;
      });
  }
  return derivedRefreshPromise;
}


function renderOauthResultPage({ ok, message, desktopMode = false, returnToAppUrl = '' }) {
  const title = ok ? 'Strava connected' : 'Strava connection failed';
  const description = ok
    ? 'You can return to Strava Dashboard. This browser tab can be closed.'
    : 'Strava Dashboard did not finish connecting. Keep the app open, then start Connect Strava again.';
  const tone = ok ? '#34d399' : '#f87171';
  const detail = String(message || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const safeReturnToAppUrl = String(returnToAppUrl || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const returnHint = desktopMode && safeReturnToAppUrl
    ? 'The app should jump to the front automatically. If it does not, use the button below.'
    : desktopMode
      ? 'Switch back to the Mac app if it stays behind your browser.'
      : '';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <style>
      :root { color-scheme: dark; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #070b16; color: #eef2ff; font-family: -apple-system, system-ui, sans-serif; }
      .card { width: min(560px, calc(100vw - 32px)); background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.1); border-radius: 22px; padding: 28px; box-shadow: 0 24px 80px rgba(0,0,0,.35); }
      .badge { display: inline-flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 999px; background: rgba(255,255,255,.06); color: #cbd5f5; font-size: 13px; margin-bottom: 14px; }
      .dot { width: 10px; height: 10px; border-radius: 999px; background: ${tone}; }
      h1 { margin: 0 0 10px; font-size: 32px; }
      p { color: #a8b1d1; line-height: 1.55; }
      code { display: block; margin-top: 18px; padding: 12px 14px; border-radius: 14px; background: rgba(255,255,255,.04); color: #f8fafc; white-space: pre-wrap; word-break: break-word; }
      button { margin-top: 20px; border: 0; border-radius: 999px; padding: 12px 16px; font-weight: 700; cursor: pointer; background: #fc4c02; color: white; }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="badge"><span class="dot"></span>${ok ? 'Success' : 'Needs attention'}</div>
      <h1>${title}</h1>
      <p>${description}</p>
      ${desktopMode ? `<p>${returnHint}</p>` : ''}
      <code>${detail}</code>
      ${desktopMode && safeReturnToAppUrl ? '<button type="button" id="return-to-app">Return to Strava Dashboard</button>' : '<button type="button" onclick="window.close()">Close this tab</button>'}
    </main>
    ${desktopMode && safeReturnToAppUrl ? `<script>
      const returnUrl = ${JSON.stringify(returnToAppUrl)};
      const returnButton = document.getElementById('return-to-app');
      const tryReturnToApp = () => {
        if (!returnUrl) return;
        window.location.href = returnUrl;
        window.setTimeout(() => {
          try { window.close(); } catch {}
        }, 300);
      };
      returnButton?.addEventListener('click', tryReturnToApp);
      window.setTimeout(tryReturnToApp, 150);
    </script>` : ''}
  </body>
</html>`;
}

function createApp(options = {}) {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.resolve(__dirname, '../public')));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, desktopMode: getAppConfig().desktopMode, settingsPath: getSettingsPath(), storage: getDataLocationSummary() });
  });

  app.get('/api/storage', (_req, res) => {
    res.json(getDataLocationSummary());
  });

  app.get('/api/setup', (_req, res) => {
    const summary = getSummary();
    res.json(getSetupState({ connected: summary.connected, rideCount: summary.count || 0 }));
  });

  app.get('/api/settings', (_req, res) => {
    res.json(getPublicSettings());
  });

  app.post('/api/settings', (req, res) => {
    const body = req.body || {};
    const current = loadSettings();
    const nextPort = Number(body?.app?.port || current.app.port || 4312);
    const redirectFallback = `http://localhost:${nextPort}/auth/strava/callback`;
    const settings = saveSettings({
      app: {
        ...body.app,
        port: nextPort,
        setupComplete: Boolean(body?.app?.setupComplete ?? current.app.setupComplete)
      },
      strava: {
        ...body.strava,
        redirectUri: body?.strava?.redirectUri?.trim() || current.strava.redirectUri || redirectFallback,
        clientSecret: body?.strava?.clientSecret === '' ? '' : (body?.strava?.clientSecret ?? current.strava.clientSecret)
      }
    });
    res.json({ ok: true, settings: { app: settings.app, strava: { clientId: settings.strava.clientId, clientSecretConfigured: Boolean(settings.strava.clientSecret), redirectUri: settings.strava.redirectUri, scopes: settings.strava.scopes } } });
  });

  app.get('/auth/strava', (_req, res) => {
    try {
      if (!hasStravaCredentials()) {
        res.redirect('/?setup=credentials');
        return;
      }
      res.redirect(getAuthorizeUrl());
    } catch (error) {
      res.status(500).send(String(error.message || error));
    }
  });

  app.get('/auth/strava/callback', async (req, res) => {
    const code = req.query.code;
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const desktopMode = Boolean(getAppConfig().desktopMode);
    const returnToAppUrl = desktopMode ? 'strava-dashboard://oauth-complete?ok=1' : '';

    if (!code || typeof code !== 'string') {
      res.status(400).send(renderOauthResultPage({ ok: false, message: 'Missing OAuth code from Strava.', desktopMode, returnToAppUrl: desktopMode ? 'strava-dashboard://oauth-complete?ok=0' : '' }));
      return;
    }

    try {
      validateOauthState(state);
      await exchangeCodeForToken(code);
      saveSettings({ app: { setupComplete: true } });
      if (typeof options.onAuthSuccess === 'function') {
        Promise.resolve().then(() => options.onAuthSuccess()).catch(() => {});
      }
      res.send(renderOauthResultPage({ ok: true, message: 'Account connected successfully. You can return to the app and run Sync now.', desktopMode, returnToAppUrl }));
    } catch (error) {
      if (typeof options.onAuthFailure === 'function') {
        Promise.resolve().then(() => options.onAuthFailure(error)).catch(() => {});
      }
      res.status(500).send(renderOauthResultPage({ ok: false, message: `OAuth failed: ${error.message || error}`, desktopMode, returnToAppUrl: desktopMode ? 'strava-dashboard://oauth-complete?ok=0' : '' }));
    }
  });

  app.get('/api/summary', (_req, res) => {
    const summary = getSummary();
    res.json({ ...summary, sync: getSyncState(), auth: { connected: Boolean(getAuth()), hasCredentials: hasStravaCredentials() }, derivedRefreshPending: Boolean(derivedRefreshPromise), dirtyDerivedKeys: getDirtyDerivedKeys() });
  });

  app.get('/api/bootstrap', (_req, res) => {
    const summary = getSummary();
    res.json({
      setup: getSetupState({ connected: summary.connected, rideCount: summary.count || 0 }),
      summary: { ...summary, sync: getSyncState(), auth: { connected: Boolean(getAuth()), hasCredentials: hasStravaCredentials() }, derivedRefreshPending: Boolean(derivedRefreshPromise), dirtyDerivedKeys: getDirtyDerivedKeys() },
      activities: getActivities(50),
      coverage: summary.derivedRefreshPending ? null : getStreamCoverage()
    });
  });

  app.get('/api/activities', (_req, res) => {
    res.json(getActivities(50));
  });

  app.get('/api/activities/:id', (req, res) => {
    const activity = getActivityById(Number(req.params.id));
    if (!activity) {
      res.status(404).json({ error: 'Activity not found' });
      return;
    }
    res.json(activity);
  });

  app.get('/api/activities/:id/stream', (req, res) => {
    const stream = getStream(Number(req.params.id));
    if (!stream) {
      res.status(404).json({ error: 'No stream data for this activity yet' });
      return;
    }
    res.json(stream);
  });

  app.get('/api/heatmap', (_req, res) => {
    res.json({
      activities: getHeatmapData(),
      coverage: getStreamCoverage()
    });
  });

  app.get('/api/yearly', (_req, res) => {
    res.json(getYearlyStats());
  });

  app.get('/api/insights', (_req, res) => {
    res.json(getInsights());
  });

  app.get('/api/trends', (_req, res) => {
    res.json(getFitnessTrends());
  });

  app.post('/api/sync', async (req, res) => {
    if (!hasStravaCredentials()) {
      res.status(400).json({ error: 'Open Settings and add your Strava client ID, secret, and redirect URI first.' });
      return;
    }

    if (!getAuth()) {
      res.status(400).json({ error: 'Connect your Strava account before syncing.' });
      return;
    }

    try {
      const requestedMode = String(req.body?.mode || req.query?.mode || 'incremental').toLowerCase();
      const mode = requestedMode === 'full' ? 'full' : 'incremental';
      const latestRideTimestamp = getLatestRideLikeActivityTimestamp();
      const overlapSeconds = 60 * 60 * 24 * 14;
      const fetchOptions = mode === 'incremental' && latestRideTimestamp
        ? { after: Math.max(1, latestRideTimestamp - overlapSeconds) }
        : {};

      let page = 1;
      let imported = 0;
      let streamsImported = 0;
      let processedActivities = 0;
      let changedRideData = false;
      let changedStreamData = false;

      while (true) {
        const activities = await fetchActivities(page, 100, fetchOptions);
        if (!activities.length) break;
        processedActivities += activities.length;

        let pageSawChanges = false;
        let pageSawRideLike = false;

        for (const activity of activities) {
          if (!isRideLikeActivity(activity)) continue;
          pageSawRideLike = true;
          const activityChanged = upsertActivity(activity);
          changedRideData = activityChanged || changedRideData;
          pageSawChanges = activityChanged || pageSawChanges;
          imported += 1;

          const needsStreamFetch = activityChanged || !hasStream(activity.id);
          if (!needsStreamFetch) continue;

          try {
            const stream = await fetchActivityStreams(activity.id);
            if (stream.pointCount > 0) {
              changedStreamData = saveStream(activity.id, stream) || changedStreamData;
              streamsImported += 1;
            }
          } catch (streamError) {
            console.warn(`Stream fetch failed for activity ${activity.id}:`, String(streamError.message || streamError));
          }
        }

        if (activities.length < 100) break;
        if (mode === 'incremental' && pageSawRideLike && !pageSawChanges) break;
        page += 1;
      }

      const refreshKeys = [];
      if (changedRideData) refreshKeys.push('yearly', 'insights', 'fitness');
      if (changedStreamData) refreshKeys.push('heatmap');

      saveSettings({ app: { setupComplete: true } });
      updateSyncState(refreshKeys.length ? 'refreshing' : 'ok', refreshKeys.length
        ? `${mode === 'full' ? 'Full backfill' : 'Quick sync'} imported ${imported} ride-like activities, ${streamsImported} location streams from ${processedActivities} fetched activities · refreshing derived analytics in background`
        : `${mode === 'full' ? 'Full backfill' : 'Quick sync'} scanned ${processedActivities} fetched activities and found no new derived changes`);

      if (refreshKeys.length) triggerDerivedRefresh(refreshKeys).catch((error) => {
        console.error('Derived refresh failed:', error);
      });

      res.json({ ok: true, mode, imported, streamsImported, processedActivities, coverage: getStreamCoverage(), derivedRefreshQueued: refreshKeys, derivedRefreshPending: refreshKeys.length > 0, fetchWindow: fetchOptions });
    } catch (error) {
      updateSyncState('error', String(error.message || error));
      res.status(500).json({ error: String(error.message || error) });
    }
  });

  return app;
}

export async function startServer(options = {}) {
  const app = createApp(options);
  const fallbackPort = getAppConfig().port || 4312;
  const requestedPort = Number(options.port || process.env.PORT || fallbackPort);
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(requestedPort, () => resolve(instance));
    instance.on('error', reject);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : requestedPort;
  return { app, server, port, url: `http://localhost:${port}` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer().then(({ url }) => {
    console.log(`Strava dashboard running at ${url}`);
  }).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

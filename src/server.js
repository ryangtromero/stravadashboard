import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exchangeCodeForToken, fetchActivities, fetchActivityStreams, getAuthorizeUrl } from './strava.js';
import { getActivities, getActivityById, getAuth, getDirtyDerivedKeys, getFitnessTrends, getHeatmapData, getInsights, getStream, getStreamCoverage, getSummary, getSyncState, getYearlyStats, hasStream, refreshDerivedAnalytics, saveStream, updateSyncState, upsertActivity } from './db.js';
import { getAppConfig, getPublicSettings, getSettingsPath, getSetupState, hasStravaCredentials, loadSettings, saveSettings } from './config.js';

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


function createApp() {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.resolve(__dirname, '../public')));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, desktopMode: getAppConfig().desktopMode, settingsPath: getSettingsPath() });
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
    if (!code || typeof code !== 'string') {
      res.status(400).send('Missing OAuth code');
      return;
    }

    try {
      await exchangeCodeForToken(code);
      saveSettings({ app: { setupComplete: true } });
      res.redirect('/?connected=1');
    } catch (error) {
      res.status(500).send(`OAuth failed: ${error.message || error}`);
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

  app.post('/api/sync', async (_req, res) => {
    if (!hasStravaCredentials()) {
      res.status(400).json({ error: 'Open Settings and add your Strava client ID, secret, and redirect URI first.' });
      return;
    }

    if (!getAuth()) {
      res.status(400).json({ error: 'Connect your Strava account before syncing.' });
      return;
    }

    try {
      let page = 1;
      let imported = 0;
      let streamsImported = 0;
      let changedRideData = false;
      let changedStreamData = false;

      while (true) {
        const activities = await fetchActivities(page, 100);
        if (!activities.length) break;

        let pageSawChanges = false;
        let pageSawRide = false;

        for (const activity of activities) {
          if (activity.type !== 'Ride' && activity.sport_type !== 'Ride') continue;
          pageSawRide = true;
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
        if (pageSawRide && !pageSawChanges) break;
        page += 1;
        if (page > 20) break;
      }

      const refreshKeys = [];
      if (changedRideData) refreshKeys.push('yearly', 'insights', 'fitness');
      if (changedStreamData) refreshKeys.push('heatmap');

      saveSettings({ app: { setupComplete: true } });
      updateSyncState(refreshKeys.length ? 'refreshing' : 'ok', refreshKeys.length
        ? `Imported ${imported} rides, ${streamsImported} location streams · refreshing derived analytics in background`
        : `Imported ${imported} rides, ${streamsImported} location streams · no derived changes needed`);

      if (refreshKeys.length) triggerDerivedRefresh(refreshKeys).catch((error) => {
        console.error('Derived refresh failed:', error);
      });

      res.json({ ok: true, imported, streamsImported, coverage: getStreamCoverage(), derivedRefreshQueued: refreshKeys, derivedRefreshPending: refreshKeys.length > 0 });
    } catch (error) {
      updateSyncState('error', String(error.message || error));
      res.status(500).json({ error: String(error.message || error) });
    }
  });

  return app;
}

export async function startServer(options = {}) {
  const app = createApp();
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

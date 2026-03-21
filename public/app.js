const metricsEl = document.getElementById('metrics');
const ridesEl = document.getElementById('rides');
const statusEl = document.getElementById('status');
const mapStatusEl = document.getElementById('map-status');
const mapLegendEl = document.getElementById('map-legend');
const mapOptionsNoteEl = document.getElementById('map-options-note');
const yearlyStatusEl = document.getElementById('yearly-status');
const yearCardsEl = document.getElementById('year-cards');
const syncButton = document.getElementById('sync-button');
const backfillButton = document.getElementById('backfill-button');
const connectButton = document.getElementById('connect-button');
const settingsToggleButton = document.getElementById('settings-toggle');
const setupPanelEl = document.getElementById('setup-panel');
const setupStatusEl = document.getElementById('setup-status');
const settingsFormEl = document.getElementById('settings-form');
const clientIdInputEl = document.getElementById('client-id-input');
const clientSecretInputEl = document.getElementById('client-secret-input');
const redirectUriInputEl = document.getElementById('redirect-uri-input');
const scopesInputEl = document.getElementById('scopes-input');
const portInputEl = document.getElementById('port-input');
const saveSettingsButton = document.getElementById('save-settings-button');
const setupConnectButton = document.getElementById('setup-connect-button');
const callbackPreviewEl = document.getElementById('callback-preview');
const paceStatusEl = document.getElementById('pace-status');
const paceCardsEl = document.getElementById('pace-cards');
const storageSummaryEl = document.getElementById('storage-summary');
const storageHintEl = document.getElementById('storage-hint');
const storagePanelEl = document.getElementById('storage-panel');
const storageAppDataButton = document.getElementById('storage-appdata-button');
const storagePortableButton = document.getElementById('storage-portable-button');
const storageCustomButton = document.getElementById('storage-custom-button');
const storageOpenButton = document.getElementById('storage-open-button');
const recordCardsEl = document.getElementById('record-cards');
const recordEventsEl = document.getElementById('record-events');
const milestoneEventsEl = document.getElementById('milestone-events');
const mapModeToggleEl = document.getElementById('map-mode-toggle');
const mapStyleSelectEl = document.getElementById('map-style-select');
const mapFocusSelectEl = document.getElementById('map-focus-select');
const mapLabelsToggleEl = document.getElementById('map-labels-toggle');
const snapshotCardsEl = document.getElementById('snapshot-cards');
const snapshotNotesEl = document.getElementById('snapshot-notes');
const trendCardsEl = document.getElementById('trend-cards');
const trendsStatusEl = document.getElementById('trends-status');
const trendsModeToggleEl = document.getElementById('trends-mode-toggle');
const trendsChartTitleEl = document.getElementById('trends-chart-title');
const consistencyCardsEl = document.getElementById('consistency-cards');
const sensorCardsEl = document.getElementById('sensor-cards');
const weeklyBreakdownEl = document.getElementById('weekly-breakdown');

let rideMap;
let routeLayer;
let selectedRideLine = null;
let detailMap;
let detailLayer;
let detailRouteLine = null;
let detailHoverMarker = null;
let currentRideId = null;
let currentDetailContainer = null;
let currentMapMode = 'lines';
let currentTrendMode = 'miles';
let currentHeatmapActivities = [];
let currentRides = [];
let currentTrends = null;
let currentDetailPoints = [];
let currentSetup = null;
let currentStorageInfo = null;
let dashboardLoadToken = 0;
let mainBaseLayer = null;
let detailBaseLayer = null;
let summaryPollHandle = null;
let backgroundRefreshHandled = false;
let heatmapRequestPromise = null;
let awaitingDesktopOauth = false;
const chartInstances = {};
const rideDetailCache = new Map();
const rideStreamCache = new Map();

const mapStyles = {
  dark: {
    label: 'Dark',
    note: 'Low-noise dark background for route density and night-friendly scanning.',
    base: {
      url: 'https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png',
      options: { subdomains: 'abcd', maxZoom: 20, attribution: '&copy; OpenStreetMap contributors &copy; CARTO' }
    },
    labels: {
      url: 'https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}{r}.png',
      options: { subdomains: 'abcd', maxZoom: 20, pane: 'labels', attribution: '&copy; OpenStreetMap contributors &copy; CARTO' }
    },
    emptyView: [37.77, -122.42],
    emptyZoom: 8
  },
  light: {
    label: 'Light',
    note: 'Cleaner daytime look when you want roads and labels to read faster.',
    base: {
      url: 'https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png',
      options: { subdomains: 'abcd', maxZoom: 20, attribution: '&copy; OpenStreetMap contributors &copy; CARTO' }
    },
    labels: {
      url: 'https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png',
      options: { subdomains: 'abcd', maxZoom: 20, pane: 'labels', attribution: '&copy; OpenStreetMap contributors &copy; CARTO' }
    },
    emptyView: [37.77, -122.42],
    emptyZoom: 8
  },
  terrain: {
    label: 'Terrain',
    note: 'Terrain tiles add contour context when you care more about climbing lines.',
    base: {
      url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
      options: { maxZoom: 17, attribution: '&copy; OpenStreetMap contributors, SRTM | &copy; OpenTopoMap' }
    },
    labels: null,
    emptyView: [37.77, -122.42],
    emptyZoom: 8
  }
};

const heatPalette = ['#20304c', '#32506f', '#3f7ea0', '#42b3b3', '#7fe08f', '#ffd166', '#ff7b4d', '#fc4c02'];

const crosshairPlugin = {
  id: 'crosshairPlugin',
  afterDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.() || [];
    if (!active.length) return;
    const { ctx, chartArea: { top, bottom } } = chart;
    const x = active[0].element.x;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.restore();
  }
};
Chart.register(crosshairPlugin);

function formatMiles(meters = 0) { return `${(meters * 0.000621371).toFixed(1)} mi`; }
function formatHours(seconds = 0) { return `${(seconds / 3600).toFixed(1)} hr`; }
function formatFeet(meters = 0) { return `${Math.round(meters * 3.28084).toLocaleString()} ft`; }
function formatMph(metersPerSecond = 0) { return `${(metersPerSecond * 2.23694).toFixed(1)} mph`; }
function formatElapsed(seconds = 0) { const h = Math.floor(seconds / 3600); const m = Math.floor((seconds % 3600) / 60); return h > 0 ? `${h}h ${m}m` : `${m}m`; }
function formatSigned(value, unit = '') { const sign = value > 0 ? '+' : ''; return `${sign}${value}${unit}`; }
function safeNumber(value, digits = 1) { return Number.isFinite(value) ? Number(value.toFixed(digits)) : 0; }
function escapeHtml(value = '') { return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;'); }
function formatSensorValue(value, suffix = '') { return typeof value === 'number' ? `${value}${suffix}` : '—'; }
function ratioStatusCopy(ratio) { return ratio >= 1.25 ? 'High load' : ratio >= 0.8 ? 'Steady build' : ratio > 0 ? 'Rebuilding' : 'No baseline'; }

function getSelectedMapStyleKey() { return mapStyleSelectEl?.value || 'dark'; }
function getMapStyle() { return mapStyles[getSelectedMapStyleKey()] || mapStyles.dark; }
function createTileLayer(config) { return L.tileLayer(config.url, config.options); }
function clearSummaryPolling() { if (summaryPollHandle) { window.clearTimeout(summaryPollHandle); summaryPollHandle = null; } }

function syncMapBaseLayers(map, target) {
  const style = getMapStyle();
  const nextBaseLayer = createTileLayer(style.base);
  const wantLabels = Boolean(mapLabelsToggleEl?.checked && style.labels);
  const nextLabelLayer = wantLabels ? createTileLayer(style.labels) : null;
  if (target.base) map.removeLayer(target.base);
  if (target.labels) map.removeLayer(target.labels);
  nextBaseLayer.addTo(map);
  if (nextLabelLayer) nextLabelLayer.addTo(map);
  target.base = nextBaseLayer;
  target.labels = nextLabelLayer;
}

function ensureMap() {
  if (rideMap) return rideMap;
  rideMap = L.map('ride-map', { preferCanvas: true, zoomControl: true });
  rideMap.createPane('labels');
  rideMap.getPane('labels').style.pointerEvents = 'none';
  syncMapBaseLayers(rideMap, mainBaseLayer = { base: null, labels: null });
  routeLayer = L.layerGroup().addTo(rideMap);
  return rideMap;
}
function ensureDetailMap() {
  if (detailMap) {
    setTimeout(() => detailMap.invalidateSize(), 0);
    return detailMap;
  }
  detailMap = L.map('detail-map', { preferCanvas: true, zoomControl: true });
  detailMap.createPane('labels');
  detailMap.getPane('labels').style.pointerEvents = 'none';
  syncMapBaseLayers(detailMap, detailBaseLayer = { base: null, labels: null });
  detailLayer = L.layerGroup().addTo(detailMap);
  return detailMap;
}

function removeInlineDetail() {
  if (detailMap) {
    detailMap.remove();
    detailMap = null;
    detailLayer = null;
    detailRouteLine = null;
    detailHoverMarker = null;
    detailBaseLayer = null;
  }
  currentDetailContainer?.remove();
  currentDetailContainer = null;
}

function createInlineDetail(rideEl) {
  removeInlineDetail();
  const wrap = document.createElement('div');
  wrap.className = 'inline-detail';
  wrap.innerHTML = `
    <div class="inline-detail-header">
      <h3 class="inline-detail-title" id="detail-title">Ride detail</h3>
      <p class="subtle" id="detail-status">Loading ride details…</p>
    </div>
    <div class="detail-grid">
      <div class="detail-main">
        <div id="detail-map"></div>
        <div class="detail-map-hint subtle">Hover the charts to scrub the route on the map.</div>
        <div class="detail-metrics" id="detail-metrics"></div>
      </div>
      <div class="detail-charts">
        <section class="chart-card"><h3>Altitude profile</h3><div class="chart-wrap"><canvas id="altitude-chart" height="220"></canvas></div></section>
        <section class="chart-card"><h3>Speed over time</h3><div class="chart-wrap"><canvas id="speed-chart" height="220"></canvas></div></section>
        <section class="chart-card"><h3>Power over time</h3><div class="chart-wrap"><canvas id="power-chart" height="220"></canvas></div></section>
        <section class="chart-card"><h3>Heart rate over time</h3><div class="chart-wrap"><canvas id="hr-chart" height="220"></canvas></div></section>
        <section class="chart-card"><h3>Cadence over time</h3><div class="chart-wrap"><canvas id="cadence-chart" height="220"></canvas></div></section>
      </div>
    </div>`;
  rideEl.insertAdjacentElement('afterend', wrap);
  currentDetailContainer = wrap;
  return wrap;
}

function samplePoints(points, max = 600) {
  if (!Array.isArray(points) || points.length <= max) return points || [];
  const step = Math.ceil(points.length / max);
  const sampled = [];
  for (let i = 0; i < points.length; i += step) sampled.push(points[i]);
  const last = points[points.length - 1];
  if (sampled[sampled.length - 1] !== last) sampled.push(last);
  return sampled;
}
function snapCoordinate(value, precision = 4) { return Number(value.toFixed(precision)); }
function getVisibleMapActivities() {
  const focus = mapFocusSelectEl?.value || 'all';
  if (focus === 'recent') return currentHeatmapActivities.slice(0, 12);
  if (focus === 'mapped') return currentHeatmapActivities.filter((activity) => (activity.pointCount || 0) > 0);
  return currentHeatmapActivities;
}

function buildWeightedSegments(activities = []) {
  const segments = new Map();
  let totalSegments = 0;
  for (const activity of activities) {
    const points = samplePoints(activity.points || [], 320);
    for (let i = 1; i < points.length; i += 1) {
      const start = points[i - 1];
      const end = points[i];
      if (![start?.lat, start?.lng, end?.lat, end?.lng].every(Number.isFinite)) continue;
      const aLat = snapCoordinate(start.lat); const aLng = snapCoordinate(start.lng); const bLat = snapCoordinate(end.lat); const bLng = snapCoordinate(end.lng);
      if (aLat === bLat && aLng === bLng) continue;
      const forward = `${aLat}:${aLng}|${bLat}:${bLng}`; const reverse = `${bLat}:${bLng}|${aLat}:${aLng}`; const key = forward < reverse ? forward : reverse;
      const existing = segments.get(key) || { count: 0, start: [aLat, aLng], end: [bLat, bLng] };
      existing.count += 1;
      segments.set(key, existing);
      totalSegments += 1;
    }
  }
  const ranked = Array.from(segments.values()).sort((a, b) => a.count - b.count);
  const maxCount = ranked[ranked.length - 1]?.count ?? 0;
  return { segments: ranked, totalSegments, maxCount };
}
function buildHeatScale(count, maxCount) {
  const normalized = maxCount > 1 ? Math.log1p(count) / Math.log1p(maxCount) : 1;
  const bucketIndex = Math.min(heatPalette.length - 1, Math.floor(normalized * heatPalette.length));
  return { normalized, color: heatPalette[bucketIndex], weight: 1.6 + normalized * 8, opacity: 0.14 + normalized * 0.82 };
}
function renderHeatLegend(maxCount) {
  const sampleCounts = [1, 2, 4, 8, Math.max(12, Math.round(maxCount / 2)), maxCount].filter((value, index, list) => value > 0 && list.indexOf(value) === index).sort((a, b) => a - b);
  mapLegendEl.innerHTML = sampleCounts.map((count) => {
    const scale = buildHeatScale(count, Math.max(maxCount, count));
    return `<span class="legend-pill"><span class="legend-swatch" style="background:${scale.color}; opacity:${scale.opacity}"></span>${count}x</span>`;
  }).join('');
}
function updateMapOptionsNote(activities) {
  const style = getMapStyle();
  const focus = mapFocusSelectEl?.value || 'all';
  const focusCopy = focus === 'recent' ? 'Showing the latest 12 mapped rides.' : focus === 'mapped' ? 'Showing rides that already have stream data.' : `Showing all ${activities.length} mapped rides.`;
  const labelCopy = mapLabelsToggleEl?.checked && style.labels ? 'Labels are on.' : 'Labels are off.';
  mapOptionsNoteEl.textContent = `${style.note} ${focusCopy} ${labelCopy}`;
}
async function ensureHeatmapData(force = false) {
  if (!force && currentHeatmapActivities.length) return currentHeatmapActivities;
  if (heatmapRequestPromise) return heatmapRequestPromise;
  heatmapRequestPromise = fetch('/api/heatmap').then(async (res) => {
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load heatmap');
    currentHeatmapActivities = data.activities || [];
    const cards = [
      ['Rides', window.__dashboardSummary?.count ?? 0],
      ['Distance', formatMiles(window.__dashboardSummary?.distance ?? 0)],
      ['Moving time', formatHours(window.__dashboardSummary?.movingTime ?? 0)],
      ['Elevation', formatFeet(window.__dashboardSummary?.elevation ?? 0)],
      ['Mapped rides', data.coverage?.streamCount ?? 0],
      ['Location points', (data.coverage?.pointCount ?? 0).toLocaleString()]
    ];
    metricsEl.innerHTML = cards.map(([label, value]) => `<article class="metric"><div class="label">${label}</div><div class="value">${value}</div></article>`).join('');
    return currentHeatmapActivities;
  }).finally(() => {
    heatmapRequestPromise = null;
  });
  return heatmapRequestPromise;
}

function scheduleBackgroundRefreshWatch() {
  clearSummaryPolling();
  summaryPollHandle = window.setTimeout(async () => {
    try {
      const res = await fetch('/api/summary');
      const summary = await res.json();
      if (!res.ok) throw new Error(summary.error || 'Failed to refresh summary');
      const isPending = Boolean(summary.derivedRefreshPending);
      statusEl.textContent = summary.lastSyncAt ? `Last sync: ${new Date(summary.lastSyncAt).toLocaleString()}${isPending ? ' · refreshing derived analytics…' : ''}` : 'Connected';
      if (isPending) {
        scheduleBackgroundRefreshWatch();
        return;
      }
      if (!backgroundRefreshHandled) {
        backgroundRefreshHandled = true;
        await loadDashboard();
      }
    } catch (error) {
      console.error(error);
      scheduleBackgroundRefreshWatch();
    }
  }, 2500);
}

function setMapMode(mode) { currentMapMode = mode; mapModeToggleEl?.querySelectorAll('[data-map-mode]').forEach((button) => button.classList.toggle('is-active', button.dataset.mapMode === mode)); if (mode === 'heat') { mapStatusEl.textContent = currentHeatmapActivities.length ? mapStatusEl.textContent : 'Loading route density…'; ensureHeatmapData().then(() => renderMainMap()).catch((error) => { console.error(error); mapStatusEl.textContent = error.message; }); } renderMainMap(); }
function setTrendMode(mode) { currentTrendMode = mode; trendsModeToggleEl?.querySelectorAll('[data-trend-mode]').forEach((button) => button.classList.toggle('is-active', button.dataset.trendMode === mode)); renderTrends(currentTrends); }

function renderMainMap() {
  ensureMap(); syncMapBaseLayers(rideMap, mainBaseLayer); routeLayer.clearLayers(); const activities = getVisibleMapActivities(); const allBounds = [];
  if (currentMapMode === 'heat') {
    if (!currentHeatmapActivities.length) {
      mapLegendEl.innerHTML = '';
      mapStatusEl.textContent = 'Heatmap data loads on demand. Switch back in a moment if this is your first time opening it.';
      const style = getMapStyle();
      rideMap.setView(style.emptyView, style.emptyZoom);
      updateMapOptionsNote(activities);
      return;
    }
    const { segments, totalSegments, maxCount } = buildWeightedSegments(activities);
    if (!segments.length) { mapLegendEl.innerHTML = ''; mapStatusEl.textContent = 'No mapped rides yet. Run sync again after streams finish loading.'; const style = getMapStyle(); rideMap.setView(style.emptyView, style.emptyZoom); updateMapOptionsNote(activities); return; }
    for (const segment of segments) {
      const scale = buildHeatScale(segment.count, maxCount);
      const line = L.polyline([segment.start, segment.end], { color: scale.color, weight: scale.weight, opacity: scale.opacity, smoothFactor: 0.5, lineCap: 'round' });
      line.bindTooltip(`${segment.count} repeat passes`); line.addTo(routeLayer); allBounds.push(segment.start, segment.end);
    }
    renderHeatLegend(maxCount);
    mapStatusEl.textContent = `${segments.length.toLocaleString()} road segments from ${activities.length.toLocaleString()} rides · hottest roads hit ${maxCount}x`;
    if (totalSegments > 0) mapStatusEl.textContent += ` after ${totalSegments.toLocaleString()} sampled segment passes`;
  } else {
    mapLegendEl.innerHTML = '<span class="legend-pill"><span class="legend-swatch" style="background:#fc4c02; opacity:.45"></span>ride traces</span><span class="legend-pill"><span class="legend-swatch" style="background:#7dd3fc; opacity:.95"></span>selected ride</span>';
    let rendered = 0;
    for (const activity of activities) {
      const points = Array.isArray(activity.points) ? activity.points : []; if (points.length < 2) continue;
      const latlngs = points.map((point) => [point.lat, point.lng]);
      const line = L.polyline(latlngs, { color: '#fc4c02', weight: 1.8, opacity: 0.12, smoothFactor: 1 });
      line.addTo(routeLayer); allBounds.push(...latlngs); rendered += 1;
    }
    if (!rendered) { mapStatusEl.textContent = 'No mapped rides yet. Run sync again after streams finish loading.'; const style = getMapStyle(); rideMap.setView(style.emptyView, style.emptyZoom); updateMapOptionsNote(activities); return; }
    mapStatusEl.textContent = `${rendered.toLocaleString()} rides drawn on the ${getMapStyle().label.toLowerCase()} base map`;
  }
  if (selectedRideLine) selectedRideLine.addTo(routeLayer); if (allBounds.length) rideMap.fitBounds(allBounds, { padding: [20, 20] }); updateMapOptionsNote(activities);
}
function highlightRideOnMainMap(points = []) { ensureMap(); if (selectedRideLine) routeLayer.removeLayer(selectedRideLine); if (points.length < 2) { selectedRideLine = null; return; } const latlngs = points.map((point) => [point.lat, point.lng]); selectedRideLine = L.polyline(latlngs, { color: '#7dd3fc', weight: 4, opacity: 0.95 }).addTo(routeLayer); }
function markActiveRideCard(id) { ridesEl.querySelectorAll('.ride').forEach((el) => el.classList.toggle('is-active', String(el.dataset.rideId) === String(id))); }
function updateDetailHover(point, shouldPan = false) { if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return; ensureDetailMap(); const latlng = [point.lat, point.lng]; if (!detailHoverMarker) { detailHoverMarker = L.circleMarker(latlng, { radius: 7, color: '#ffffff', weight: 2, fillColor: '#7dd3fc', fillOpacity: 0.9 }).addTo(detailLayer); } else { detailHoverMarker.setLatLng(latlng); } if (shouldPan) detailMap.panTo(latlng, { animate: false }); }
function destroyChart(id) { if (chartInstances[id]) { chartInstances[id].destroy(); delete chartInstances[id]; } }

function buildInteractiveChart(canvasId, points, valueKey, label, color, formatter) {
  const canvas = document.getElementById(canvasId); if (!canvas) return; destroyChart(canvasId); const ctx = canvas.getContext('2d');
  const baseSeries = points.filter((p) => typeof p[valueKey] === 'number' && Number.isFinite(p[valueKey]));
  const series = samplePoints(baseSeries).map((point) => ({ x: typeof point.time === 'number' ? point.time : 0, y: point[valueKey], distance: point.distance, altitude: point.altitude, speed: point.speed, watts: point.watts, heartrate: point.heartrate, cadence: point.cadence, lat: point.lat, lng: point.lng }));
  if (!series.length) { ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#a8b1d1'; ctx.font = '16px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`No ${label.toLowerCase()} data`, canvas.width / 2, 40); return; }
  chartInstances[canvasId] = new Chart(canvas, {
    type: 'line',
    data: { datasets: [{ label, data: series, borderColor: color, backgroundColor: `${color}33`, fill: true, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2, tension: 0.18 }] },
    options: {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'nearest', intersect: false },
      onHover(_event, activeElements, chart) { const active = activeElements?.[0]; if (!active) return; const point = chart.data.datasets[active.datasetIndex].data[active.index]; updateDetailHover(point, false); },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          title(items) { return `Time ${formatElapsed(items[0].raw.x)}`; },
          label(item) { return `${label}: ${formatter(item.raw.y)}`; },
          afterLabel(item) { const parts = []; if (typeof item.raw.distance === 'number') parts.push(`Distance: ${formatMiles(item.raw.distance)}`); if (typeof item.raw.altitude === 'number') parts.push(`Altitude: ${formatFeet(item.raw.altitude)}`); if (typeof item.raw.speed === 'number') parts.push(`Speed: ${formatMph(item.raw.speed)}`); if (typeof item.raw.watts === 'number') parts.push(`Power: ${Math.round(item.raw.watts)} W`); if (typeof item.raw.heartrate === 'number') parts.push(`Heart rate: ${Math.round(item.raw.heartrate)} bpm`); if (typeof item.raw.cadence === 'number') parts.push(`Cadence: ${item.raw.cadence.toFixed(1)} rpm`); return parts; } } }
      },
      scales: { x: { type: 'linear', ticks: { color: '#a8b1d1', callback(value) { return formatElapsed(value); } }, grid: { color: 'rgba(255,255,255,0.06)' } }, y: { ticks: { color: '#a8b1d1', callback(value) { return formatter(value); } }, grid: { color: 'rgba(255,255,255,0.06)' } } }
    }
  });
}

function buildYearlyChart(yearly) {
  const canvas = document.getElementById('yearly-chart'); if (!canvas) return; destroyChart('yearly-chart');
  const datasets = (yearly.years || []).map((year, index) => { const palette = ['#fc4c02', '#7dd3fc', '#34d399', '#f59e0b', '#a78bfa', '#f472b6', '#f87171']; return { label: String(year.year), data: (year.cumulative || []).map((p) => ({ x: p.day, y: p.miles })), borderColor: palette[index % palette.length], backgroundColor: `${palette[index % palette.length]}22`, pointRadius: 0, borderWidth: 2, tension: 0.15 }; });
  chartInstances['yearly-chart'] = new Chart(canvas, { type: 'line', data: { datasets }, options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false, axis: 'x' }, plugins: { legend: { labels: { color: '#eef2ff' } }, tooltip: { mode: 'index', intersect: false, callbacks: { title(items) { return `Day ${items[0].raw.x}`; }, label(item) { return `${item.dataset.label}: ${item.raw.y.toFixed(1)} mi`; } } } }, scales: { x: { type: 'linear', ticks: { color: '#a8b1d1' }, grid: { color: 'rgba(255,255,255,0.06)' }, title: { display: true, text: 'Day of year', color: '#a8b1d1' } }, y: { ticks: { color: '#a8b1d1', callback(value) { return `${value} mi`; } }, grid: { color: 'rgba(255,255,255,0.06)' }, title: { display: true, text: 'Cumulative miles', color: '#a8b1d1' } } } } });
}

function buildTrendsChart(trends) {
  const canvas = document.getElementById('trends-chart'); if (!canvas) return; destroyChart('trends-chart');
  const weeks = trends?.weekly || [];
  const mode = currentTrendMode;
  const field = mode === 'load' ? 'load' : mode === 'ratio' ? 'activeDays' : 'miles';
  const color = mode === 'load' ? '#34d399' : mode === 'ratio' ? '#f59e0b' : '#7dd3fc';
  trendsChartTitleEl.textContent = mode === 'load' ? 'Weekly load and volume' : mode === 'ratio' ? 'Weekly consistency (active days)' : 'Weekly volume';
  chartInstances['trends-chart'] = new Chart(canvas, {
    data: {
      labels: weeks.map((week) => week.weekStart.slice(5)),
      datasets: mode === 'miles'
        ? [{ type: 'bar', label: 'Miles', data: weeks.map((week) => week.miles), backgroundColor: weeks.map((week, index) => index === weeks.length - 1 ? '#fc4c02' : `${color}bb`), borderRadius: 8, maxBarThickness: 24 }, { type: 'line', label: 'Hours', data: weeks.map((week) => week.hours), borderColor: '#34d399', backgroundColor: '#34d39933', pointRadius: 0, borderWidth: 2, tension: 0.2, yAxisID: 'y1' }]
        : mode === 'load'
          ? [{ type: 'bar', label: 'Load', data: weeks.map((week) => week.load), backgroundColor: weeks.map((week, index) => index === weeks.length - 1 ? '#fc4c02' : `${color}bb`), borderRadius: 8, maxBarThickness: 24 }, { type: 'line', label: 'Elevation (k ft)', data: weeks.map((week) => safeNumber(week.elevationFeet / 1000, 1)), borderColor: '#7dd3fc', backgroundColor: '#7dd3fc33', pointRadius: 0, borderWidth: 2, tension: 0.2, yAxisID: 'y1' }]
          : [{ type: 'bar', label: 'Active days', data: weeks.map((week) => week.activeDays), backgroundColor: weeks.map((week, index) => index === weeks.length - 1 ? '#fc4c02' : `${color}bb`), borderRadius: 8, maxBarThickness: 24 }, { type: 'line', label: 'Rides', data: weeks.map((week) => week.rides), borderColor: '#7dd3fc', backgroundColor: '#7dd3fc33', pointRadius: 0, borderWidth: 2, tension: 0.2, yAxisID: 'y1' }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#eef2ff' } }, tooltip: { callbacks: { title(items) { return `Week of ${weeks[items[0].dataIndex]?.weekStart || ''}`; }, afterBody(items) { const week = weeks[items[0]?.dataIndex]; return week ? [`${week.miles} mi · ${week.hours} hr · ${week.elevationFeet.toLocaleString()} ft`, `Longest ride ${week.longestRideMiles} mi · ${week.activeDays} active days`, `${week.averageHeartrate ? `Avg HR ${week.averageHeartrate} bpm` : 'No HR summary'}${week.averageWatts ? ` · Avg power ${week.averageWatts} W` : ''}${week.averageCadence ? ` · Avg cadence ${week.averageCadence} rpm` : ''}`] : []; } } } },
      scales: { x: { ticks: { color: '#a8b1d1', maxRotation: 0, autoSkip: true }, grid: { display: false } }, y: { ticks: { color: '#a8b1d1' }, grid: { color: 'rgba(255,255,255,0.06)' } }, y1: { position: 'right', ticks: { color: '#8cd8c1' }, grid: { drawOnChartArea: false } } }
    }
  });
}

function buildLoadChart(trends) {
  const canvas = document.getElementById('load-chart'); if (!canvas) return; destroyChart('load-chart');
  const days = (trends?.daily || []).slice(-56);
  chartInstances['load-chart'] = new Chart(canvas, {
    type: 'line',
    data: { labels: days.map((day) => day.date.slice(5)), datasets: [
      { label: '7-day load', data: days.map((day) => day.load7), borderColor: '#fc4c02', backgroundColor: '#fc4c0222', pointRadius: 0, borderWidth: 2, tension: 0.18 },
      { label: '28-day load', data: days.map((day) => day.load28), borderColor: '#7dd3fc', backgroundColor: '#7dd3fc22', pointRadius: 0, borderWidth: 2, tension: 0.18 }
    ] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: '#eef2ff' } }, tooltip: { callbacks: { title(items) { return days[items[0].dataIndex]?.date || ''; }, afterBody(items) { const day = days[items[0]?.dataIndex]; return day ? [`${day.rides} rides · ${day.miles} mi · ${day.hours} hr`, `${day.averageHeartrate ? `Avg HR ${day.averageHeartrate} bpm` : 'No HR data'}${day.averageWatts ? ` · Avg power ${day.averageWatts} W` : ''}`] : []; } } } }, scales: { x: { ticks: { color: '#a8b1d1', maxRotation: 0, autoSkip: true }, grid: { display: false } }, y: { ticks: { color: '#a8b1d1' }, grid: { color: 'rgba(255,255,255,0.06)' } } } }
  });
}

function buildRatioChart(trends) {
  const canvas = document.getElementById('ratio-chart'); if (!canvas) return; destroyChart('ratio-chart');
  const days = (trends?.daily || []).slice(-56);
  chartInstances['ratio-chart'] = new Chart(canvas, {
    type: 'line',
    data: { labels: days.map((day) => day.date.slice(5)), datasets: [{ label: 'Acute : chronic ratio', data: days.map((day) => day.acuteChronicRatio), borderColor: '#f59e0b', backgroundColor: '#f59e0b22', pointRadius: 0, borderWidth: 2, tension: 0.18, fill: true }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { title(items) { return days[items[0].dataIndex]?.date || ''; }, afterBody(items) { const day = days[items[0]?.dataIndex]; return day ? [`7d ${day.load7} · 28d ${day.load28}`, `${ratioStatusCopy(day.acuteChronicRatio)} · ${day.rides} rides that day`] : []; } } }, annotation: {} }, scales: { x: { ticks: { color: '#a8b1d1', maxRotation: 0, autoSkip: true }, grid: { display: false } }, y: { ticks: { color: '#a8b1d1' }, suggestedMin: 0, suggestedMax: 1.6, grid: { color: 'rgba(255,255,255,0.06)' } } } }
  });
}

function renderYearCards(yearly) { const years = yearly.years || []; yearCardsEl.innerHTML = years.map((year) => `<article class="year-card"><h3>${year.year}</h3><div class="year-stat"><span>By this date</span><strong>${year.milesToDate.toFixed(1)} mi</strong></div><div class="year-stat"><span>Rides by this date</span><strong>${year.ridesToDate}</strong></div><div class="year-stat"><span>Full year miles</span><strong>${year.miles.toFixed(1)} mi</strong></div><div class="year-stat"><span>Rides</span><strong>${year.rides}</strong></div><div class="year-stat"><span>Hours</span><strong>${year.hours.toFixed(1)} hr</strong></div><div class="year-stat"><span>Elevation</span><strong>${year.elevationFeet.toLocaleString()} ft</strong></div></article>`).join(''); yearlyStatusEl.textContent = `As of ${yearly.asOf}`; }
function renderPace(insights) {
  const pace = insights?.pace || {}; const comparisons = pace.comparisons || []; const bestPrior = pace.bestPriorYearToDate; const lead = bestPrior ? Number((pace.currentMilesToDate - bestPrior.milesToDate).toFixed(1)) : 0;
  const cards = [{ eyebrow: `${pace.currentYear || ''} to date`, big: `${(pace.currentMilesToDate || 0).toFixed(1)} mi`, copy: `${pace.currentRidesToDate || 0} rides so far` }, { eyebrow: 'Projected full year', big: `${(pace.projectedMiles || 0).toFixed(1)} mi`, copy: `Simple pace projection from day ${pace.asOfDay || 0}` }, bestPrior ? { eyebrow: `Best prior pace (${bestPrior.year})`, big: `${Math.abs(lead).toFixed(1)} mi ${lead >= 0 ? 'ahead' : 'behind'}`, copy: `${bestPrior.milesToDate.toFixed(1)} mi was the best prior mark by this date` } : null, ...comparisons.map((comparison) => ({ eyebrow: `vs ${comparison.year}`, big: comparison.headline, copy: `${comparison.currentMilesToDate.toFixed(1)} vs ${comparison.priorMilesToDate.toFixed(1)} mi · ride delta ${comparison.ridesDelta >= 0 ? '+' : ''}${comparison.ridesDelta}` }))].filter(Boolean);
  paceCardsEl.innerHTML = cards.map((card) => `<article class="insight-card"><div class="eyebrow-mini">${escapeHtml(card.eyebrow)}</div><div class="big-number">${escapeHtml(card.big)}</div><div class="small-copy">${escapeHtml(card.copy)}</div></article>`).join('') || '<p class="subtle">No yearly pace data yet.</p>';
  paceStatusEl.textContent = comparisons.length ? `Compared against ${comparisons.length} prior year${comparisons.length === 1 ? '' : 's'}` : 'Need at least one previous year for pace comparison';
}
function renderRecords(insights) { const leaders = insights?.recordLeaders || []; recordCardsEl.innerHTML = leaders.map((record, index) => `<article class="leader-card"><div class="leader-number">${index + 1}</div><div class="leader-copy"><div class="leader-label">${escapeHtml(record.category || 'Leader')}</div><div class="leader-value">${escapeHtml(record.valueLabel || '')}</div><div class="leader-meta">${escapeHtml(record.rideName || '')} · ${escapeHtml(record.date || '')}</div></div></article>`).join('') || '<p class="subtle">No records yet.</p>'; }
function renderEventList(container, events, emptyText, tone = 'record') { container.innerHTML = (events || []).map((event) => `<article class="event-item ${escapeHtml(event.tone || tone)}"><div class="event-kicker">${escapeHtml(event.category || (tone === 'milestone' ? 'Milestone' : 'Record'))}</div><div class="event-title">${escapeHtml(event.title || event.label || 'Event')}</div><div class="event-meta">${escapeHtml(event.detail || '')}${event.detail ? ' · ' : ''}${escapeHtml(event.date || '')}</div></article>`).join('') || `<p class="subtle">${escapeHtml(emptyText)}</p>`; }

function renderSnapshot(summary, insights, trends) {
  const pace = insights?.pace || {}; const currentWeek = trends?.currentWeek; const previousWeek = trends?.previousWeek; const weekDelta = currentWeek && previousWeek ? safeNumber(currentWeek.miles - previousWeek.miles, 1) : null; const bestPrior = pace.bestPriorYearToDate; const paceLead = bestPrior ? safeNumber(pace.currentMilesToDate - bestPrior.milesToDate, 1) : null;
  const cards = [{ eyebrow: 'This week', big: currentWeek ? `${currentWeek.miles} mi` : '—', copy: currentWeek ? `${currentWeek.rides} rides · ${currentWeek.hours} hr` : 'No rides yet this week' }, { eyebrow: 'Vs last week', big: weekDelta === null ? '—' : `${formatSigned(weekDelta, ' mi')}`, copy: previousWeek ? `${previousWeek.miles} mi last week` : 'No previous week yet' }, { eyebrow: 'Year-to-date pace', big: paceLead === null ? '—' : `${paceLead >= 0 ? 'Ahead' : 'Behind'}`, copy: paceLead === null ? 'Need a prior year' : `${Math.abs(paceLead).toFixed(1)} mi versus best prior year` }, { eyebrow: 'Archive size', big: `${summary.count ?? 0}`, copy: `${summary.lastSyncAt ? `Synced ${new Date(summary.lastSyncAt).toLocaleDateString()}` : 'Waiting on first sync'}` }];
  snapshotCardsEl.innerHTML = cards.map((card) => `<article class="insight-card"><div class="eyebrow-mini">${escapeHtml(card.eyebrow)}</div><div class="big-number">${escapeHtml(card.big)}</div><div class="small-copy">${escapeHtml(card.copy)}</div></article>`).join('');
  const notes = []; if (currentWeek) notes.push({ title: 'Current week', copy: `${currentWeek.elevationFeet.toLocaleString()} ft climbed · longest ride ${currentWeek.longestRideMiles} mi` }); if (trends?.rolling) notes.push({ title: 'Training load', copy: `7d ${trends.rolling.current7DayLoad} · 28d ${trends.rolling.current28DayLoad} · ratio ${trends.rolling.ratio}` }); if (pace.currentYear) notes.push({ title: 'Pace check', copy: `${pace.currentMilesToDate?.toFixed?.(1) || 0} mi through day ${pace.asOfDay || 0} · projection ${(pace.projectedMiles || 0).toFixed(1)} mi` }); snapshotNotesEl.innerHTML = notes.map((note) => `<article class="mini-note"><strong>${escapeHtml(note.title)}</strong><span>${escapeHtml(note.copy)}</span></article>`).join('');
}

function renderConsistency(trends) {
  const c = trends?.consistency || {};
  const items = [
    { title: 'Current day streak', copy: `${c.currentDayStreak || 0} day${(c.currentDayStreak || 0) === 1 ? '' : 's'} with a ride` },
    { title: 'Best day streak', copy: `${c.longestDayStreak || 0} straight riding days` },
    { title: 'Current week streak', copy: `${c.currentWeekStreak || 0} straight active weeks` },
    { title: 'Last 12 weeks', copy: `${c.weeksWithRidesLast12 || 0}/${c.totalWeeks || 12} weeks had rides` },
    { title: 'Last 28 days', copy: `${c.activeDaysLast28 || 0} active days logged` }
  ];
  consistencyCardsEl.innerHTML = items.map((item) => `<article class="mini-note"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.copy)}</span></article>`).join('');
}

function renderSensors(trends) {
  const sensor = trends?.sensorCoverage || {};
  const latestPower = sensor.latestRideWithPower;
  const latestHr = sensor.latestRideWithHeartRate;
  const latestCadence = sensor.latestRideWithCadence;
  const items = [
    { title: 'Heart rate', copy: `${sensor.hrRideCount || 0}/${sensor.totalRides || 0} rides · ${sensor.hrPercent || 0}%${latestHr ? ` · latest ${latestHr.averageHeartrate} bpm` : ''}` },
    { title: 'Power', copy: `${sensor.powerRideCount || 0}/${sensor.totalRides || 0} rides · ${sensor.powerPercent || 0}%${latestPower ? ` · latest ${latestPower.averageWatts || latestPower.weightedAverageWatts} W` : ''}` },
    { title: 'Cadence', copy: `${sensor.cadenceRideCount || 0}/${sensor.totalRides || 0} rides · ${sensor.cadencePercent || 0}%${latestCadence ? ` · latest ${latestCadence.averageCadence} rpm` : ''}` }
  ];
  sensorCardsEl.innerHTML = items.map((item) => `<article class="mini-note"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.copy)}</span></article>`).join('');
}

function renderWeeklyBreakdown(trends) {
  const weeks = (trends?.weekly || []).slice(-6).reverse();
  weeklyBreakdownEl.innerHTML = weeks.map((week) => `<article class="week-row"><div><strong>${escapeHtml(week.weekStart)}</strong><span>${week.rides} rides · ${week.activeDays} active days</span></div><div class="week-metrics"><span>${week.miles} mi</span><span>${week.hours} hr</span><span>${week.elevationFeet.toLocaleString()} ft</span><span>Load ${week.load}</span>${week.averageHeartrate ? `<span>HR ${week.averageHeartrate}</span>` : ''}${week.averageWatts ? `<span>Pwr ${week.averageWatts} W</span>` : ''}${week.averageCadence ? `<span>Cad ${week.averageCadence}</span>` : ''}</div></article>`).join('') || '<p class="subtle">No weekly history yet.</p>';
}

function getDefaultRedirectUri(port = 4312) { return `http://localhost:${port}/auth/strava/callback`; }
function updateCallbackPreview() { callbackPreviewEl.textContent = redirectUriInputEl.value || getDefaultRedirectUri(portInputEl.value || 4312); }
async function handleOauthCompletion(payload = {}) {
  awaitingDesktopOauth = false;
  if (payload?.ok) {
    setupStatusEl.textContent = 'Strava connected. You can sync now.';
    statusEl.textContent = 'Strava connected. Ready to sync.';
    await loadDashboard();
    return;
  }
  const message = payload?.error || 'Strava connection did not complete. Start Connect Strava again.';
  setupStatusEl.textContent = message;
  statusEl.textContent = message;
}
function toggleSetupPanel(force) { const shouldShow = typeof force === 'boolean' ? force : setupPanelEl.hidden; setupPanelEl.hidden = !shouldShow; }
function renderStorageInfo(info) {
  currentStorageInfo = info || null;
  if (!storagePanelEl) return;
  const desktopApi = window.desktopStorage;
  if (!desktopApi?.available) {
    storageSummaryEl.textContent = 'Browser/dev mode: set STRAVA_DASHBOARD_DATA_DIR if you want a custom data folder.';
    storageHintEl.textContent = 'Desktop-only folder switching is unavailable here. For browser mode, use the STRAVA_DASHBOARD_DATA_DIR environment variable before launch.';
    [storageAppDataButton, storagePortableButton, storageCustomButton, storageOpenButton].forEach((button) => { if (button) button.disabled = true; });
    return;
  }
  if (!info) {
    storageSummaryEl.textContent = 'Loading storage location…';
    return;
  }
  const modeCopy = info.mode === 'portable' ? 'Portable beside app' : info.mode === 'custom' ? 'Custom folder' : 'Application Support';
  storageSummaryEl.textContent = `${modeCopy}: ${info.dataDir}`;
  storageHintEl.textContent = info.source === 'env'
    ? 'This launch is using STRAVA_DASHBOARD_DATA_DIR, so in-app storage switching is effectively overridden until you remove that environment variable.'
    : 'Changing this copies your local settings/database into the selected folder if needed, then restarts the app.';
  const envLocked = info.source === 'env';
  [storageAppDataButton, storagePortableButton, storageCustomButton].forEach((button) => { if (button) button.disabled = envLocked; });
}
async function refreshStorageInfo() {
  if (!window.desktopStorage?.available) {
    renderStorageInfo(null);
    return null;
  }
  try {
    const info = await window.desktopStorage.getInfo();
    renderStorageInfo(info);
    return info;
  } catch (error) {
    storageSummaryEl.textContent = error.message;
    return null;
  }
}
async function switchStorageMode(mode, customPath) {
  if (!window.desktopStorage?.available) return;
  const targetButton = mode === 'custom' ? storageCustomButton : mode === 'portable' ? storagePortableButton : storageAppDataButton;
  const originalText = targetButton?.textContent;
  if (targetButton) { targetButton.disabled = true; targetButton.textContent = 'Switching…'; }
  try {
    await window.desktopStorage.setMode({ mode, customPath });
    storageSummaryEl.textContent = 'Storage location updated. Restarting app…';
  } catch (error) {
    storageSummaryEl.textContent = error.message;
    await refreshStorageInfo();
  } finally {
    if (targetButton && originalText) targetButton.textContent = originalText;
  }
}
function applySettingsToForm(settings = {}) {
  clientIdInputEl.value = settings?.strava?.clientId || '';
  clientSecretInputEl.value = '';
  const port = settings?.app?.port || 4312;
  portInputEl.value = port;
  redirectUriInputEl.value = settings?.strava?.redirectUri || getDefaultRedirectUri(port);
  scopesInputEl.value = settings?.strava?.scopes || 'read,activity:read_all';
  updateCallbackPreview();
}
function applySetupState(setup) {
  currentSetup = setup;
  applySettingsToForm(setup.settings || {});
  const needsSetup = !setup.connected || setup.needsCredentials || !setup.setupComplete;
  toggleSetupPanel(needsSetup);
  setupStatusEl.textContent = setup.connected
    ? (setup.rideCount ? `Connected and tracking ${setup.rideCount} rides. You can still update local app settings here.` : 'Connected to Strava. Run your first sync when ready.')
    : (setup.needsCredentials ? 'Add your Strava API app settings first, then connect your account.' : 'Credentials are saved locally. Next step: connect your Strava account.');
  const desktopAuthHref = window.desktopStorage?.available ? '#desktop-auth' : '/auth/strava';
  connectButton.textContent = setup.connected ? 'Reconnect Strava' : 'Connect Strava';
  connectButton.classList.toggle('secondary', !setup.canConnect);
  connectButton.setAttribute('href', setup.canConnect ? desktopAuthHref : '#setup');
  connectButton.dataset.authUrl = '/auth/strava';
  syncButton.disabled = !setup.connected;
  if (backfillButton) backfillButton.disabled = !setup.connected;
  setupConnectButton.setAttribute('href', setup.canConnect ? desktopAuthHref : '#setup');
  setupConnectButton.dataset.authUrl = '/auth/strava';
}
async function loadSetupState() {
  const res = await fetch('/api/setup');
  const setup = await res.json();
  applySetupState(setup);
  await refreshStorageInfo();
}
async function saveSettings({ connectAfter = false } = {}) {
  saveSettingsButton.disabled = true;
  saveSettingsButton.textContent = 'Saving…';
  try {
    const payload = {
      app: { port: Number(portInputEl.value || 4312), setupComplete: currentSetup?.setupComplete || false },
      strava: {
        clientId: clientIdInputEl.value.trim(),
        clientSecret: clientSecretInputEl.value.trim() || undefined,
        redirectUri: redirectUriInputEl.value.trim() || getDefaultRedirectUri(portInputEl.value || 4312),
        scopes: scopesInputEl.value.trim() || 'read,activity:read_all'
      }
    };
    const res = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save settings');
    clientSecretInputEl.value = '';
    await loadSetupState();
    statusEl.textContent = 'Settings saved locally.';
    if (connectAfter && currentSetup?.canConnect) {
      if (window.desktopStorage?.available) {
        awaitingDesktopOauth = true;
        await window.desktopStorage.openExternal(`${window.location.origin}/auth/strava`);
        setupStatusEl.textContent = 'Complete login in your browser, then return to the app. The app will reconnect automatically when auth finishes.';
      } else {
        window.location.href = '/auth/strava';
      }
    }
  } catch (error) {
    setupStatusEl.textContent = error.message;
  } finally {
    saveSettingsButton.disabled = false;
    saveSettingsButton.textContent = 'Save settings';
  }
}

function renderTrends(trends) {
  currentTrends = trends;
  const currentWeek = trends?.currentWeek; const previousWeek = trends?.previousWeek; const rolling = trends?.rolling || {}; const consistency = trends?.consistency || {}; const overview = trends?.overview || {};
  const mileDelta = currentWeek && previousWeek ? safeNumber(currentWeek.miles - previousWeek.miles, 1) : 0; const loadDelta = currentWeek && previousWeek ? safeNumber(currentWeek.load - previousWeek.load, 1) : 0;
  const cards = [
    { eyebrow: 'Weekly volume', big: currentWeek ? `${currentWeek.miles} mi` : '—', copy: currentWeek ? `${currentWeek.hours} hr · ${currentWeek.elevationFeet.toLocaleString()} ft` : 'No rides this week' },
    { eyebrow: 'Week over week', big: currentWeek && previousWeek ? `${formatSigned(mileDelta, ' mi')}` : '—', copy: currentWeek && previousWeek ? `${formatSigned(loadDelta)} load · ${formatSigned(overview.weekHoursDelta ?? 0, ' hr')}` : 'Need another week to compare' },
    { eyebrow: 'Rolling load', big: `${rolling.current7DayLoad || 0} / ${(rolling.current28DayLoad || 0)}`, copy: `7-day vs 28-day total load` },
    { eyebrow: 'Acute : chronic', big: rolling.ratio ? rolling.ratio.toFixed(2) : '0.00', copy: `${ratioStatusCopy(rolling.ratio || 0)} · peak 7d ${overview.recentPeak7DayLoad || 0}` },
    { eyebrow: 'Consistency', big: `${consistency.currentDayStreak || 0}d / ${consistency.currentWeekStreak || 0}w`, copy: `${consistency.activeDaysLast28 || 0} active days in the last 28` }
  ];
  trendCardsEl.innerHTML = cards.map((card) => `<article class="insight-card"><div class="eyebrow-mini">${escapeHtml(card.eyebrow)}</div><div class="big-number">${escapeHtml(card.big)}</div><div class="small-copy">${escapeHtml(card.copy)}</div></article>`).join('');
  trendsStatusEl.textContent = currentWeek ? `Showing ${(trends.weekly || []).length} weeks and ${(trends.daily || []).length} days · current week begins ${currentWeek.weekStart}` : 'No weekly ride history yet';
  buildTrendsChart(trends); buildLoadChart(trends); buildRatioChart(trends); renderConsistency(trends); renderSensors(trends); renderWeeklyBreakdown(trends);
}

const deferred = (callback) => window.setTimeout(callback, 0);

async function loadRideDetail(id) {
  currentRideId = id;
  markActiveRideCard(id);
  const rideEl = ridesEl.querySelector(`.ride[data-ride-id="${id}"]`);
  if (!rideEl) return;
  createInlineDetail(rideEl);

  const detailTitleEl = document.getElementById('detail-title');
  const detailStatusEl = document.getElementById('detail-status');
  const detailMetricsEl = document.getElementById('detail-metrics');
  detailStatusEl.textContent = 'Loading ride details…';

  const activityPromise = rideDetailCache.has(id)
    ? Promise.resolve(rideDetailCache.get(id))
    : fetch(`/api/activities/${id}`).then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load ride');
        rideDetailCache.set(id, data);
        return data;
      });
  const streamPromise = rideStreamCache.has(id)
    ? Promise.resolve(rideStreamCache.get(id))
    : fetch(`/api/activities/${id}/stream`).then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load ride stream');
        rideStreamCache.set(id, data);
        return data;
      });

  const [activity, stream] = await Promise.all([activityPromise, streamPromise]);

  currentDetailPoints = stream.points || [];
  detailTitleEl.textContent = activity.name;
  detailStatusEl.textContent = new Date(activity.start_date).toLocaleString();
  detailMetricsEl.innerHTML = [['Distance', formatMiles(activity.distance)], ['Moving time', formatHours(activity.moving_time)], ['Elevation', formatFeet(activity.total_elevation_gain)], ['Avg speed', formatMph(activity.average_speed)], ['Max speed', formatMph(activity.max_speed)], ['Kudos', activity.kudos_count ?? 0], ['Achievements', activity.achievement_count ?? 0], ['Points', (stream.pointCount ?? 0).toLocaleString()], ['Avg HR', formatSensorValue(activity.sensors?.averageHeartrate, ' bpm')], ['Avg power', formatSensorValue(activity.sensors?.averageWatts, ' W')], ['Avg cadence', formatSensorValue(activity.sensors?.averageCadence, ' rpm')]].map(([label, value]) => `<article class="detail-metric"><div class="label">${label}</div><div class="value">${value}</div></article>`).join('');

  ensureDetailMap();
  syncMapBaseLayers(detailMap, detailBaseLayer);
  detailLayer.clearLayers();
  detailRouteLine = null;
  detailHoverMarker = null;
  const latlngs = currentDetailPoints.map((point) => [point.lat, point.lng]);
  if (latlngs.length > 1) {
    detailRouteLine = L.polyline(latlngs, { color: '#fc4c02', weight: 3, opacity: 0.9 });
    detailRouteLine.addTo(detailLayer);
    detailMap.fitBounds(latlngs, { padding: [20, 20] });
    updateDetailHover(currentDetailPoints[0], false);
  }
  setTimeout(() => detailMap.invalidateSize(), 0);

  highlightRideOnMainMap(currentDetailPoints);
  buildInteractiveChart('altitude-chart', currentDetailPoints, 'altitude', 'Altitude', '#7dd3fc', (v) => `${Math.round(v * 3.28084)} ft`);
  buildInteractiveChart('speed-chart', currentDetailPoints, 'speed', 'Speed', '#34d399', (v) => `${(v * 2.23694).toFixed(1)} mph`);
  buildInteractiveChart('power-chart', currentDetailPoints, 'watts', 'Power', '#f59e0b', (v) => `${Math.round(v)} W`);
  buildInteractiveChart('hr-chart', currentDetailPoints, 'heartrate', 'Heart rate', '#f87171', (v) => `${Math.round(v)} bpm`);
  buildInteractiveChart('cadence-chart', currentDetailPoints, 'cadence', 'Cadence', '#a78bfa', (v) => `${Number(v).toFixed(1)} rpm`);
}

async function loadDashboard() {
  clearSummaryPolling();
  const loadToken = ++dashboardLoadToken;
  statusEl.textContent = 'Loading…';

  const bootstrapRes = await fetch('/api/bootstrap');
  const bootstrap = await bootstrapRes.json();
  if (!bootstrapRes.ok) throw new Error(bootstrap.error || 'Failed to load dashboard');
  if (loadToken !== dashboardLoadToken) return;

  applySetupState(bootstrap.setup);
  await refreshStorageInfo();

  const summary = bootstrap.summary || {};
  const rides = bootstrap.activities || [];

  window.__dashboardSummary = summary;
  backgroundRefreshHandled = !summary.derivedRefreshPending;
  currentRides = rides || [];
  currentHeatmapActivities = summary.derivedRefreshPending ? [] : currentHeatmapActivities;

  const baseCards = [
    ['Rides', summary.count ?? 0],
    ['Distance', formatMiles(summary.distance ?? 0)],
    ['Moving time', formatHours(summary.movingTime ?? 0)],
    ['Elevation', formatFeet(summary.elevation ?? 0)],
    ['Mapped rides', bootstrap.coverage ? (bootstrap.coverage.streamCount ?? 0) : (summary.derivedRefreshPending ? 'Refreshing…' : '…')],
    ['Location points', bootstrap.coverage ? ((bootstrap.coverage.pointCount ?? 0).toLocaleString()) : (summary.derivedRefreshPending ? 'Refreshing…' : '…')]
  ];

  metricsEl.innerHTML = baseCards.map(([label, value]) => `<article class="metric"><div class="label">${label}</div><div class="value">${value}</div></article>`).join('');
  yearlyStatusEl.textContent = 'Loading yearly history…';
  paceStatusEl.textContent = summary.derivedRefreshPending ? 'Background refresh running…' : 'Loading pace and records…';
  trendsStatusEl.textContent = summary.derivedRefreshPending ? 'Background refresh running…' : 'Loading training trends…';
  mapStatusEl.textContent = summary.derivedRefreshPending ? 'Background refresh running…' : 'Loading route density…';

  if (!rides.length) { ridesEl.innerHTML = '<p class="subtle">No rides yet. Connect Strava, then sync.</p>'; statusEl.textContent = summary.connected ? 'Connected, waiting for first sync.' : 'Not connected to Strava yet.'; return; }
  removeInlineDetail();
  ridesEl.innerHTML = rides.map((ride) => `<article class="ride" data-ride-id="${ride.id}"><div><div class="name">${escapeHtml(ride.name)}</div><div class="meta">${new Date(ride.start_date).toLocaleString()}</div></div><div class="ride-stat"><span class="ride-stat-label">Distance</span><strong>${formatMiles(ride.distance)}</strong></div><div class="ride-stat"><span class="ride-stat-label">Time</span><strong>${formatHours(ride.moving_time)}</strong></div><div class="ride-stat"><span class="ride-stat-label">Climb</span><strong>${formatFeet(ride.total_elevation_gain)}</strong></div></article>`).join('');
  ridesEl.querySelectorAll('.ride').forEach((el) => { el.addEventListener('click', async () => { try { await loadRideDetail(el.dataset.rideId); } catch (error) { console.error(error); } }); });
  if (currentRideId && rides.some((ride) => String(ride.id) === String(currentRideId))) { deferred(() => { loadRideDetail(currentRideId).catch(() => {}); }); }
  statusEl.textContent = summary.lastSyncAt ? `Last sync: ${new Date(summary.lastSyncAt).toLocaleString()}${summary.derivedRefreshPending ? ' · refreshing derived analytics…' : ''}` : 'Connected';

  deferred(async () => {
    try {
      const [yearlyRes, insightsRes] = await Promise.all([fetch('/api/yearly'), fetch('/api/insights')]);
      if (loadToken !== dashboardLoadToken) return;
      const yearly = await yearlyRes.json();
      const insights = await insightsRes.json();
      renderYearCards(yearly);
      buildYearlyChart(yearly);
      renderPace(insights);
      renderRecords(insights);
      renderEventList(recordEventsEl, insights.recordEvents, 'No record-breaking rides yet.', 'record');
      renderEventList(milestoneEventsEl, insights.milestones, 'No milestones detected yet.', 'milestone');

      deferred(async () => {
        try {
          const trendsRes = await fetch('/api/trends');
          if (loadToken !== dashboardLoadToken) return;
          const trends = await trendsRes.json();
          renderSnapshot(summary, insights, trends);
          renderTrends(trends);
          renderMainMap();

          if (currentMapMode === 'heat' && !summary.derivedRefreshPending) {
            await ensureHeatmapData(true);
            if (loadToken !== dashboardLoadToken) return;
            renderMainMap();
          }

          if (summary.derivedRefreshPending) {
            scheduleBackgroundRefreshWatch();
          }
        } catch (error) {
          console.error(error);
        }
      });
    } catch (error) {
      console.error(error);
    }
  });
}

async function runSync(mode = 'incremental') {
  const isFull = mode === 'full';
  syncButton.disabled = true;
  if (backfillButton) backfillButton.disabled = true;
  syncButton.textContent = isFull ? 'Quick sync' : 'Syncing…';
  if (backfillButton) backfillButton.textContent = isFull ? 'Backfilling…' : 'Full backfill';
  statusEl.textContent = isFull ? 'Running full-history backfill…' : 'Running quick sync…';
  try {
    const res = await fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Sync failed');
    rideDetailCache.clear();
    rideStreamCache.clear();
    await loadDashboard();
  } catch (error) {
    statusEl.textContent = error.message;
  } finally {
    syncButton.disabled = false;
    if (backfillButton) backfillButton.disabled = false;
    syncButton.textContent = 'Quick sync';
    if (backfillButton) backfillButton.textContent = 'Full backfill';
  }
}

syncButton.addEventListener('click', async () => { await runSync('incremental'); });
backfillButton?.addEventListener('click', async () => { await runSync('full'); });
settingsToggleButton?.addEventListener('click', () => toggleSetupPanel());
settingsFormEl?.addEventListener('submit', async (event) => { event.preventDefault(); await saveSettings(); });
setupConnectButton?.addEventListener('click', async (event) => {
  if (setupConnectButton.getAttribute('href') !== '/auth/strava') {
    event.preventDefault();
    await saveSettings({ connectAfter: true });
    return;
  }
  await openStravaConnect(event, setupConnectButton);
});
portInputEl?.addEventListener('input', () => { if (!redirectUriInputEl.value || redirectUriInputEl.value.includes('/auth/strava/callback')) redirectUriInputEl.value = getDefaultRedirectUri(portInputEl.value || 4312); updateCallbackPreview(); });
redirectUriInputEl?.addEventListener('input', updateCallbackPreview);
async function openStravaConnect(event, sourceEl) {
  const authUrl = sourceEl?.dataset?.authUrl || '/auth/strava';
  const canConnect = currentSetup?.canConnect;
  if (!canConnect) {
    event?.preventDefault();
    toggleSetupPanel(true);
    setupStatusEl.textContent = 'Save your local Strava app settings first.';
    return;
  }
  if (window.desktopStorage?.available) {
    event?.preventDefault();
    awaitingDesktopOauth = true;
    await window.desktopStorage.openExternal(`${window.location.origin}${authUrl}`);
    statusEl.textContent = 'Opened Strava login in your default browser.';
    setupStatusEl.textContent = 'Complete login in your browser, then return to the app. The app will reconnect automatically when auth finishes.';
    return;
  }
  if (sourceEl?.getAttribute('href') !== authUrl) {
    event?.preventDefault();
    window.location.href = authUrl;
  }
}

connectButton?.addEventListener('click', (event) => openStravaConnect(event, connectButton));
mapModeToggleEl?.addEventListener('click', (event) => { const button = event.target.closest('[data-map-mode]'); if (!button) return; setMapMode(button.dataset.mapMode); });
trendsModeToggleEl?.addEventListener('click', (event) => { const button = event.target.closest('[data-trend-mode]'); if (!button) return; setTrendMode(button.dataset.trendMode); });
mapStyleSelectEl?.addEventListener('change', () => { renderMainMap(); if (detailMap) syncMapBaseLayers(detailMap, detailBaseLayer); });
mapFocusSelectEl?.addEventListener('change', renderMainMap);
mapLabelsToggleEl?.addEventListener('change', () => { renderMainMap(); if (detailMap) syncMapBaseLayers(detailMap, detailBaseLayer); });
storageAppDataButton?.addEventListener('click', async () => { await switchStorageMode('appData'); });
storagePortableButton?.addEventListener('click', async () => { await switchStorageMode('portable'); });
storageCustomButton?.addEventListener('click', async () => {
  if (!window.desktopStorage?.available) return;
  try {
    const selected = await window.desktopStorage.chooseCustomDir();
    if (!selected) return;
    await switchStorageMode('custom', selected);
  } catch (error) {
    storageSummaryEl.textContent = error.message;
  }
});
storageOpenButton?.addEventListener('click', async () => {
  if (!window.desktopStorage?.available) return;
  try {
    await window.desktopStorage.openCurrentDir();
  } catch (error) {
    storageSummaryEl.textContent = error.message;
  }
});
if (window.desktopStorage?.onOauthStatus) {
  window.desktopStorage.onOauthStatus((payload) => {
    handleOauthCompletion(payload).catch((error) => {
      console.error(error);
      const message = error?.message || String(error);
      setupStatusEl.textContent = message;
      statusEl.textContent = message;
    });
  });
}
if (window.desktopStorage?.onOauthBrowserReturn) {
  window.desktopStorage.onOauthBrowserReturn((payload) => {
    if (!awaitingDesktopOauth) return;
    statusEl.textContent = payload?.ok === false
      ? 'Returned from browser. The Strava connection needs attention.'
      : 'Returned from browser. Finishing Strava connection…';
    setupStatusEl.textContent = statusEl.textContent;
  });
}
setMapMode('lines'); setTrendMode('miles'); loadDashboard().catch((error) => { statusEl.textContent = error.message; });

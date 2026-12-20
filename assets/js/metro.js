// Melbourne train departures (metro.html)
// Data: /assets/data/trains/*.json   Live data: the Cloudflare Worker below (the API key lives there)

// ── Config ────────────────────────────────────────────────────────────────────
const DATA = '/assets/data/trains';
const RT   = 'https://melb-trains-rt.dj-mcsw-ee.workers.dev/';
const POLL = 30_000;

// Times are Melbourne time wherever the visitor is
const MEL_FMT = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' });

// Quick select stations (hardcoded heavy hitters)
// Note: Make sure these IDs exactly match the 'id' field in your stations.json
const QUICK_STATIONS = [
  { id: 'flinders-street', name: 'Flinders St' },
  { id: 'southern-cross', name: 'Southern Cross' },
  { id: 'richmond', name: 'Richmond' },
  { id: 'melbourne-central', name: 'Melb Central' },
  { id: 'footscray', name: 'Footscray' }
];

// ── State ─────────────────────────────────────────────────────────────────────
let stations    = [];
let stationData = null;
let openTrip    = null;
let patCache    = {};
let rtData      = null;
let rtLookup    = {};
let rtNumLookup = {};
let liveOnline  = null;          // null until the first poll
const expandedAlerts = new Set(); // alerts the visitor has opened

// ── Boot ──────────────────────────────────────────────────────────────────────
(async () => {
  tick();
  setInterval(tick, 15_000);
  pollRT();
  // no polling while the tab is hidden; catch up as soon as it is shown again
  setInterval(() => { if (!document.hidden) pollRT(); }, POLL);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); pollRT(); } });
  try {
    const r = await fetch(`${DATA}/stations.json`);
    const d = await r.json();
    stations = d.stations;
    buildDropdown(stations);
  } catch {
    setBoard('<p class="msg">Could not load station list.</p>');
  }
  initPicker();
  renderQuickStations(); // <-- Draws the quick select chips
})();

// Quick select stations (using actual names so we can look up the real IDs)
const QUICK_STATION_NAMES = ['Flinders Street', 'Southern Cross', 'Richmond', 'Melbourne Central', 'Footscray'];

function renderQuickStations() {
  const container = document.getElementById('quick-stations');
  if (!container) return;
  container.innerHTML = '';
  
  QUICK_STATION_NAMES.forEach(name => {
    // Find the actual station object from the loaded data
    const s = stations.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!s) return; // Skip if the name doesn't exactly match your data
    
    const btn = document.createElement('button');
    btn.className = 'quick-chip';
    btn.type = 'button';
    btn.textContent = s.name; 
    btn.addEventListener('click', () => {
      pickedId = s.id;
      document.getElementById('station-input').value = s.name;
      pickerClose();
      loadStation(s.id);
    });
    container.appendChild(btn);
  });
}

// ── Station picker ────────────────────────────────────────────────────────────
// A drop-down list you can also type into: typing jumps to the first matching station
// (name starts with what you typed, then name contains it). The list stays complete.
let pickedId = '';
let pickerItems = [];
let pickerActive = -1;

function pickerEls() {
  return { input: document.getElementById('station-input'), list: document.getElementById('station-list') };
}

function buildDropdown(list) {
  const { list: ul } = pickerEls();
  ul.textContent = '';
  pickerItems = list.map((s, i) => {
    const li = document.createElement('li');
    li.id = 'station-opt-' + i;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', 'false');
    li.textContent = s.name;
    ul.appendChild(li);
    return li;
  });
}

function stationName(id) {
  const s = stations.find(x => x.id === id);
  return s ? s.name : '';
}

function pickerOpen() {
  const { input, list } = pickerEls();
  if (!list.hidden) return;
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  const cur = stations.findIndex(s => s.id === pickedId);
  pickerSetActive(cur, true);
}

function pickerClose() {
  const { input, list } = pickerEls();
  list.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  pickerSetActive(-1);
}

function pickerSetActive(i, jump) {
  const { input, list } = pickerEls();
  if (pickerItems[pickerActive]) pickerItems[pickerActive].setAttribute('aria-selected', 'false');
  pickerActive = i;
  const li = pickerItems[i];
  if (!li) { input.removeAttribute('aria-activedescendant'); return; }
  li.setAttribute('aria-selected', 'true');
  input.setAttribute('aria-activedescendant', li.id);
  if (jump) list.scrollTop = li.offsetTop;          // match goes to the top of the list, clear of the on-screen keyboard
  else li.scrollIntoView({ block: 'nearest' });
}

function pickerMatch(q) {
  const f = q.trim().toLowerCase();
  if (!f) return -1;
  const i = stations.findIndex(s => s.name.toLowerCase().startsWith(f));
  return i >= 0 ? i : stations.findIndex(s => s.name.toLowerCase().includes(f));
}

function pickerChoose(i) {
  const s = stations[i];
  if (!s) return;
  const { input } = pickerEls();
  pickedId = s.id;
  input.value = s.name;
  pickerClose();
  input.blur();
  loadStation(s.id);
}

function initPicker() {
  const { input, list } = pickerEls();
  let t;
  input.addEventListener('focus', () => { input.select(); pickerOpen(); });
  input.addEventListener('click', pickerOpen);
  input.addEventListener('input', () => {
    pickerOpen();
    const i = pickerMatch(input.value);
    pickerSetActive(i, true);
    clearTimeout(t);
    if (i < 0 && input.value.trim()) t = setTimeout(() => announce('No stations match.'), 600);
  });
  input.addEventListener('keydown', e => {
    const open = !list.hidden;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { pickerOpen(); return; }
      const next = e.key === 'ArrowDown' ? pickerActive + 1 : pickerActive - 1;
      if (next >= 0 && next < pickerItems.length) pickerSetActive(next);
    } else if (e.key === 'Enter' && open && pickerActive >= 0) {
      e.preventDefault();
      pickerChoose(pickerActive);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      input.value = stationName(pickedId);
      pickerClose();
    }
  });
  input.addEventListener('blur', () => { input.value = stationName(pickedId); pickerClose(); });
  list.addEventListener('mousedown', e => e.preventDefault());      // keep focus in the box while choosing
  list.addEventListener('click', e => {
    const li = e.target.closest('li');
    if (li) pickerChoose(pickerItems.indexOf(li));
  });
}

// ── Load station ──────────────────────────────────────────────────────────────
async function loadStation(id) {
  if (!id) { setBoard('<p class="msg">Select a station to see upcoming departures.</p>'); return; }
  setBoard('<p class="msg">Loading…</p>');
  openTrip = null;
  try {
    const r = await fetch(`${DATA}/departures_${safeFn(id)}.json`);
    stationData = await r.json();
    render();
    const n = document.querySelectorAll('#board .dep').length;
    announce(n ? `Departures for ${stationData.name}: ${n} upcoming services shown.` : `No upcoming services for ${stationData.name} today.`);
  } catch {
    setBoard('<p class="msg">Could not load departures for this station.</p>');
  }
}

// ── Real-time ─────────────────────────────────────────────────────────────────
function stableKey(tripId) {
  if (tripId.startsWith('0')) {
    const p = tripId.split('-');
    if (p.length >= 6) return `${p[1]}|${p[5]}`;
    return null;
  }
  const m = tripId.match(/vic:0[12]([A-Z]+):.*?_(\d+)_\d{8}/);
  if (m) return `${m[1]}|${m[2]}`;
  return null;
}

function tripNum(tripId) {
  if (tripId.startsWith('0')) {
    const p = tripId.split('-');
    return p.length >= 6 ? p[5] : null;
  }
  const m = tripId.match(/_(\d+)_\d{8}/);
  return m ? m[1] : null;
}

function buildRtLookup() {
  rtLookup = {};
  rtNumLookup = {};
  if (!rtData?.trips) return;
  for (const [id, data] of Object.entries(rtData.trips)) {
    const key = stableKey(id);
    if (key !== null) rtLookup[key] = data.delay;
    const num = tripNum(id);
    if (num !== null) rtNumLookup[num] = data.delay;
  }
}

function rtDelay(tripId) {
  const exact = rtData?.trips?.[tripId];
  if (exact !== undefined) return exact.delay;
  const key = stableKey(tripId);
  if (key !== null && key in rtLookup) return rtLookup[key];
  const num = tripNum(tripId);
  if (num !== null && num in rtNumLookup) return rtNumLookup[num];
  return null;
}

async function pollRT() {
  try {
    const r = await fetch(RT);
    rtData = await r.json();
    buildRtLookup();
    const dot  = document.getElementById('live-dot');
    const text = document.getElementById('live-text');
    if (dot) {
      dot.classList.add('connected');
      dot.classList.remove('pulse');
      void dot.offsetWidth;            // restart the one-off pulse
      dot.classList.add('pulse');
    }
    if (text) text.textContent = 'Live';
    if (liveOnline === false) announce('Live data is back.');
    liveOnline = true;
    if (stationData) render();
  } catch {
    const dot  = document.getElementById('live-dot');
    const text = document.getElementById('live-text');
    if (dot)  dot.classList.remove('connected', 'pulse');
    if (text) text.textContent = 'Offline';
    if (liveOnline !== false) announce('Live data is offline. Showing scheduled times.');
    liveOnline = false;
  }
}

// ── Next Train Banner ─────────────────────────────────────────────────────────
function buildNextTrainBanner(nextDep) {
  if (!nextDep) return null;

  const nowMin = nowMins();
  const delay = rtDelay(nextDep.trip_id) ?? 0;
  const actualMin = hm2min(nextDep.departs) + Math.round(delay / 60);
  const minsAway = actualMin - nowMin;
  
  const timeText = minsAway <= 0 ? 'Now' : minsAway === 1 ? '1 min' : `${minsAway} min`;
  const platText = nextDep.plat ? `Plat ${nextDep.plat}` : 'TBA';
  
  // Get the line colour for the route chip
  const colour = nextDep.colour || '#cccccc';

  const banner = document.createElement('button');
  banner.className = 'next-train-banner';
  banner.type = 'button';
  banner.style.setProperty('--lc', colour);
  banner.style.setProperty('--lc-text', readableText(colour));
  banner.setAttribute('aria-label', `Next train: ${timeText}, Platform ${nextDep.plat || 'TBA'}, to ${nextDep.dest} on the ${nextDep.route} line. Click to view details.`);
  
  // The exact two-line layout you asked for
  banner.innerHTML = `
    <div class="ntb-row1">
      <span class="ntb-label">Next train</span>
      <span class="ntb-time chip chip-mins${minsAway <= 2 ? ' soon' : ''}">${timeText}</span>
      <span class="ntb-plat chip">${platText}</span>
    </div>
    <div class="ntb-row2">
      <span class="ntb-dest">${nextDep.dest}</span>
      <span class="chip chip-route">${nextDep.route}</span>
    </div>
  `;

  banner.addEventListener('click', async () => {
    openTrip = nextDep.trip_id;
    render();
    await ensurePattern(nextDep.route);
    render();
    
    setTimeout(() => {
      const platKey = nextDep.plat || '—';
      const platId = 'plat-' + safeFn(platKey);
      const target = document.getElementById(platId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      }
    }, 50);
  });

  return banner;
}

// ── Render ────────────────────────────────────────────────────────────────────
function render() {
  if (!stationData) return;

  const nowMin   = nowMins();
  const today    = dayType();
  const todayNum = todayDate();

  const raw = stationData.departures.filter(d => {
    if (!d.days[today]) return false;
    if (d.days.from  && todayNum < d.days.from)  return false;
    if (d.days.until && todayNum > d.days.until) return false;
    const t = hm2min(d.departs);
    if (t >= 1440) return false;
    const delay  = rtDelay(d.trip_id) ?? 0;
    const actual = t + Math.round(delay / 60);
    return actual >= nowMin - 1;
  });

  const bestVariant = {};
  raw.forEach(d => {
    const key = `${d.plat}|${d.departs}|${d.route}`;
    if (!bestVariant[key]) {
      bestVariant[key] = d;
    } else if (rtDelay(d.trip_id) !== null && rtDelay(bestVariant[key].trip_id) === null) {
      bestVariant[key] = d;
    }
  });
  const upcoming = Object.values(bestVariant)
    .sort((a, b) => hm2min(a.departs) - hm2min(b.departs));

  const byPlat = {};
  const vlineGroups = {};
  const isSouthernCross = stationData.name === 'Southern Cross';
  upcoming.forEach(d => {
    if (d.group === 'vline') {
      const dir = vlineDirection(d.route, d.dest);
      const key = isSouthernCross ? d.route : dir;
      if (!vlineGroups[key]) vlineGroups[key] = { route: d.route, dir, deps: [] };
      if (vlineGroups[key].deps.length < 3) vlineGroups[key].deps.push(d);
      return;
    }
    const p = d.plat || '—';
    if (!byPlat[p]) byPlat[p] = [];
    const cap = p === '—' ? 6 : 3;
    if (byPlat[p].length < cap) byPlat[p].push(d);
  });

  const plats = Object.keys(byPlat).sort(platSort);
  const vlineKeys = Object.keys(vlineGroups).sort((a, b) => {
    const A = vlineGroups[a], B = vlineGroups[b];
    if (isSouthernCross) return A.route.localeCompare(B.route);
    if (A.dir !== B.dir) return A.dir === 'up' ? -1 : 1;
    return 0;
  });
  const frag  = document.createDocumentFragment();

  const stationAlerts = alertsForStation();
  if (stationAlerts.length) frag.appendChild(buildAlerts(stationAlerts));

  // ---> Next Train Banner injected here <---
  if (upcoming.length > 0) {
    const banner = buildNextTrainBanner(upcoming[0]);
    if (banner) frag.appendChild(banner);
  }

  if (!plats.length && !vlineKeys.length) {
    const msg = el('p', 'msg');
    msg.textContent = stationAlerts.length
      ? 'No train services currently running — see alert above.'
      : 'No upcoming services for today.';
    frag.appendChild(msg);
    swapBoard(frag);
    return;
  }

  const grid = el('div', 'platforms');
  plats.forEach(p => grid.appendChild(buildPlatform(p, byPlat[p])));
  vlineKeys.forEach(k => {
    const g = vlineGroups[k];
    const label = isSouthernCross
      ? `V/Line: ${g.route}`
      : (g.dir === 'up' ? 'V/Line — to Southern Cross' : 'V/Line — Outbound');
    grid.appendChild(buildPlatform(label, g.deps, true));
  });
  frag.appendChild(grid);

  swapBoard(frag);
}

// ── Alerts ────────────────────────────────────────────────────────────────────
const ROUTE_CODES = {
  'Frankston': 'FKN', 'Stony Point': 'STY',
  'Belgrave': 'BEG', 'Lilydale': 'LIL', 'Alamein': 'ALM', 'Glen Waverley': 'GWY',
  'Craigieburn': 'CGB', 'Upfield': 'UFD',
  'Mernda': 'MDD', 'Hurstbridge': 'HBE',
  'Pakenham': 'PKM', 'Cranbourne': 'CBE', 'Sunbury': 'SUY',
  'Sandringham': 'SHM', 'Werribee': 'WER', 'Williamstown': 'WIL',
  'Flemington Racecourse': 'FGS',
};

const SHOW_EFFECTS = new Set([
  'NO_SERVICE', 'REDUCED_SERVICE', 'SIGNIFICANT_DELAYS', 'MODIFIED_SERVICE', 'OTHER_EFFECT'
]);

const VLINE_UP_TERMINI = new Set(['Southern Cross', 'Flinders Street']);

function vlineDirection(route, dest) {
  return VLINE_UP_TERMINI.has(dest) ? 'up' : 'down';
}

const ALERT_BOILERPLATE = [
  'Check information displays and listen for announcements as services may be altered at short notice.',
  'Check information displays and listen for announcements as some trains may be altered or delayed during recovery.',
  'Check information displays and listen for announcements.',
  'Plan your journey at transport.vic.gov.au or call 1800 800 007.',
  'Visit our Planned Works page for more information.',
  'Allow extra travel time.',
  'Allow extra travel time',
  'Replacement buses are subject to local traffic conditions.',
  'These critical safety works form part of Metro\u2019s annual works program to maintain and renew the rail network.',
  'Every effort will be made to carry out these works with respect for our valued neighbours.',
  'Works may be subject to change due to weather conditions and operational requirements.',
];

function cleanAlertText(desc) {
  let out = desc || '';
  ALERT_BOILERPLATE.forEach(s => { out = out.split(s).join(''); });
  return out
    .replace(/&amp;/g, '&')
    .replace(/\s*•\s*/g, ' • ')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s+([.,])/g, '$1')
    .replace(/^•\s*/, '')
    .trim();
}

const ALERT_CATEGORY = {
  'Cancellation':      'cancellation',
  'Major Delay':       'delay_major',
  'Minor Delay':       'delay_minor',
  'Suspended':         'suspended',
  'Planned Works':     'planned_works',
  'Other Information': 'info_other',
};
const ALERT_ICON_SVG = {
  cancellation: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/><line x1="5.5" y1="18.5" x2="18.5" y2="5.5"/>
  </svg>`,
  delay_major: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>
  </svg>`,
  delay_minor: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>
  </svg>`,
  suspended: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <polygon points="8 2 16 2 22 8 22 16 16 22 8 22 2 16 2 8"/>
    <line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="16.5" x2="12" y2="16.5"/>
  </svg>`,
  planned_works: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/>
  </svg>`,
  info_other: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/><line x1="12" y1="11" x2="12" y2="16"/><line x1="12" y1="7.5" x2="12" y2="7.5"/>
  </svg>`,
  other: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 3.5 21.5 20h-19z"/><line x1="12" y1="9.5" x2="12" y2="14"/><line x1="12" y1="17" x2="12" y2="17"/>
  </svg>`,
};
function categoriseAlert(header) {
  if (header.startsWith('Planned work:')) return 'planned_works';
  return ALERT_CATEGORY[header] || 'other';
}

const TUNNEL_TERMINI = { Pakenham: 'PKM', Cranbourne: 'CBE' };
const NAME_BY_CODE = Object.fromEntries(Object.entries(ROUTE_CODES).map(([n, c]) => [c, n]));

const alertCodes = a => a.routes.some(r => r.includes('vic-05-'))
  ? Object.entries(TUNNEL_TERMINI).filter(([n]) => a.description.includes(n)).map(([, c]) => c)
  : [...new Set(a.routes.map(r => r.match(/^aus:vic:vic-02-([A-Za-z0-9]+)/)?.[1]).filter(Boolean))];

function alertsForStation() {
  if (!rtData?.alerts?.length || !stationData) return [];
  const colourOf = {};
  stationData.departures.forEach(d => { colourOf[d.route] ??= d.colour || '#cccccc'; });
  const codes = new Set(
    stationData.departures.map(d => ROUTE_CODES[d.route]).filter(Boolean)
  );
  const matched = rtData.alerts
    .filter(a => {
      if (!SHOW_EFFECTS.has(a.effect)) return false;
      if (a.effect === 'OTHER_EFFECT' && a.header.startsWith('Planned work')) return false;
      return alertCodes(a).some(c => codes.has(c));
    })
    .map(a => ({
      ...a,
      description: cleanAlertText(a.description),
      category: categoriseAlert(a.header),
      lines: alertCodes(a)
        .filter(c => codes.has(c))
        .map(c => ({ name: NAME_BY_CODE[c], colour: colourOf[NAME_BY_CODE[c]] })),
    }));

  const merged = new Map();
  matched.forEach(a => {
    const key = `${a.header}|${a.description}`;
    const prev = merged.get(key);
    if (!prev) { merged.set(key, a); return; }
    a.lines.forEach(l => { if (!prev.lines.some(x => x.name === l.name)) prev.lines.push(l); });
  });
  const list = [...merged.values()].map(a => ({ ...a, lines: a.lines.sort((x, y) => x.name.localeCompare(y.name)) }));

  const live = list.filter(a => a.header === 'Planned Works' && a.effect === 'REDUCED_SERVICE');
  return list.filter(a => {
    if (!(a.header.startsWith('Planned work:') && a.effect === 'MODIFIED_SERVICE')) return true;
    const places = (a.header.replace(/^Planned work:\s*/, '').match(/\b[A-Z][a-z]+(?: [A-Z][a-z]+)*/g) || [])
      .filter(p => p !== 'Buses' && p !== 'Trains');
    if (!places.length) return true;
    return !live.some(l =>
      l.lines.some(x => a.lines.some(y => y.name === x.name)) &&
      places.every(p => l.description.includes(p)));
  });
}

function buildAlerts(alerts) {
  const container = el('div', 'alerts');
  alerts.forEach(a => {
    const key  = `${a.header}|${a.description}`;
    const open = expandedAlerts.has(key);
    const item = el('button', 'alert' + (open ? ' expanded' : ''));
    item.type = 'button';
    item.setAttribute('aria-expanded', open ? 'true' : 'false');
    item.dataset.focusKey = 'alert:' + key;
    const icon  = el('span', 'alert-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = ALERT_ICON_SVG[a.category] || ALERT_ICON_SVG.other;
    const main  = el('span', 'alert-main');
    const hdr   = el('span', 'alert-hdr');
    (a.lines || []).forEach(l => {
      const chip = el('span', 'alert-line');
      chip.style.setProperty('--lc', l.colour);
      chip.style.setProperty('--lc-text', readableText(l.colour));
      chip.textContent = l.name;
      hdr.append(chip, ' ');
    });
    hdr.append(a.header);
    const desc  = el('span', 'alert-desc');
    desc.textContent = a.description;
    main.append(hdr, desc);
    const caret = el('span', 'alert-caret');
    caret.setAttribute('aria-hidden', 'true');
    caret.textContent = open ? '▲' : '▼';
    item.append(icon, main, caret);
    item.addEventListener('click', () => {
      const nowOpen = item.classList.toggle('expanded');
      item.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
      caret.textContent = nowOpen ? '▲' : '▼';
      if (nowOpen) expandedAlerts.add(key); else expandedAlerts.delete(key);
    });
    container.appendChild(item);
  });
  return container;
}

// ── Platform ──────────────────────────────────────────────────────────────────
function buildPlatform(plat, services, rawLabel) {
  const sec = el('section', 'platform');
  sec.id = 'plat-' + safeFn(plat); // <-- Added ID for the Next Train scroll target
  const hdr = el('h2', 'platform-hdr');
  hdr.textContent = rawLabel ? plat : (plat === '—' ? 'No platform data' : `Platform ${plat}`);
  const list = el('ul', 'dep-list');
  services.forEach(dep => list.appendChild(buildDep(dep)));
  sec.append(hdr, list);
  return sec;
}

// ── Departure row ─────────────────────────────────────────────────────────────
function buildDep(dep) {
  const isOpen = openTrip === dep.trip_id;
  const colour = dep.colour || '#cccccc';

  const item = el('li', 'dep-item');
  item.style.setProperty('--lc', colour);
  item.style.setProperty('--lc-text', readableText(colour));

  const row = el('button', 'dep');
  row.type = 'button';
  row.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  if (isOpen) row.setAttribute('aria-controls', patternId(dep));
  row.dataset.focusKey = 'dep:' + dep.trip_id;

  const nowMin    = nowMins();
  const schedMin  = hm2min(dep.departs);
  const delay     = rtDelay(dep.trip_id);
  const delaySec  = delay ?? 0;
  const actualMin = schedMin + Math.round(delaySec / 60);
  const minsAway  = actualMin - nowMin;

  const schedDisplay  = dep.departs;
  const actualDisplay = toHHMM(actualMin);
  const minuteChanged = schedDisplay !== actualDisplay;
  const late = delay !== null && delaySec !== 0 && minuteChanged;

  const timeEl = el('span', 'dep-time');
  if (late) {
    const sr = el('span', 'sr-only');
    sr.textContent = `Scheduled ${schedDisplay}, expected `;
    timeEl.append(sr, actualDisplay);
  } else {
    timeEl.textContent = schedDisplay;
  }

  const dest = el('span', 'dep-dest');
  dest.textContent = dep.dest;

  const mins = el('span', 'chip chip-mins' + (minsAway <= 2 ? ' soon' : ''));
  mins.textContent = minsAway <= 0  ? 'Now'
                   : minsAway === 1 ? '1 min'
                   : minsAway >= 60 ? '1 hr +'
                   : `${minsAway} min`;

  row.append(timeEl, ' ', dest, ' ', mins, ' ');

  if (delay !== null) {
    const status = !minuteChanged ? el('span', 'chip chip-status chip-ontime')
                 : delaySec >= 0  ? el('span', 'chip chip-status chip-late')
                 :                  el('span', 'chip chip-status chip-early');
    status.textContent = !minuteChanged ? 'On time'
                       : delaySec >= 0  ? `${Math.max(1, Math.round(delaySec / 60))} min late`
                       :                  'Early';
    row.append(status, ' ');
  }

  const route = el('span', 'chip chip-route');
  route.textContent = dep.route;
  const stype = el('span', 'dep-stype');
  stype.textContent = dep.stype || '';
  const meta = el('span', 'dep-meta');
  meta.append(route, ' ', stype);
  row.appendChild(meta);

  row.addEventListener('click', async () => {
    if (openTrip === dep.trip_id) { openTrip = null; render(); return; }
    openTrip = dep.trip_id;
    render();
    await ensurePattern(dep.route);
    render();
  });

  item.appendChild(row);
  if (isOpen) item.appendChild(buildPattern(dep));
  return item;
}

// ── Stopping pattern ──────────────────────────────────────────────────────────
async function ensurePattern(route) {
  if (patCache[route]) return;
  try {
    const r = await fetch(`${DATA}/patterns_${safeFn(route)}.json`);
    patCache[route] = await r.json();
  } catch {
    patCache[route] = {};
  }
}

const LOOP_ONLY      = ['parliament', 'melbourne central', 'flagstaff'];
const DIRECT_PARTNER = { burnley: 'richmond', frankston: 'richmond', clifton_hill: 'jolimont', northern: 'southern cross' };

function markDirect(dep, full, stops) {
  const partner = DIRECT_PARTNER[dep.group];
  if (!partner) return stops;
  const real = full.map(([n]) => n.toLowerCase()).filter(n => n !== '__exp__');
  const viaLoop = real.some(n => LOOP_ONLY.includes(n)) || (dep.group !== 'northern' && real.includes('southern cross'));
  if (viaLoop) return stops;

  const out = [];
  let prev = null;                                    
  for (let i = 0; i < stops.length; i++) {
    const [name] = stops[i];
    if (name === '__EXP__') {
      const next = stops.slice(i + 1).find(([n]) => n !== '__EXP__');
      if (prev && next && isDirectHop(dep.group, prev, next[0], partner)) continue;
      out.push(stops[i]);
      continue;
    }
    if (prev && isDirectHop(dep.group, prev, name, partner)) out.push(['__DIRECT__', name]);
    out.push(stops[i]);
    prev = name;
  }
  return out;
}

function isDirectHop(group, a, b, partner) {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  if (group === 'northern') return y === 'southern cross' && (x === 'flinders street' || x === 'north melbourne');
  return (x === 'flinders street' && y.startsWith(partner)) || (y === 'flinders street' && x.startsWith(partner));
}

function buildPattern(dep) {
  const wrap = el('ul', 'pattern');
  wrap.id = patternId(dep);

  const trips = patCache[dep.route];
  const full  = trips && trips[dep.trip_id];

  if (!full) {
    const loading = el('li', 'pat-loading');
    loading.textContent = 'Loading stops…';
    wrap.appendChild(loading);
    return wrap;
  }

  let realIdx = 0, stopCount = 0;
  for (let i = 0; i < full.length; i++) {
    if (full[i][0] === '__EXP__') continue;
    if (stopCount === dep.pat_idx) { realIdx = i; break; }
    stopCount++;
  }

  const stops = full.slice(realIdx);
  const view  = markDirect(dep, full, stops);
  const last  = view.reduce((acc, [n], i) => n !== '__EXP__' && n !== '__DIRECT__' ? i : acc, 0);

  view.forEach(([name, time], i) => {
    if (name === '__DIRECT__') {
      const row = el('li', 'pat-express');
      row.textContent = `Direct to ${time}`;
      wrap.appendChild(row);
      return;
    }
    if (name === '__EXP__') {
      const row = el('li', 'pat-express');
      row.textContent = `Express: ${time}`;
      wrap.appendChild(row);
      return;
    }
    const row = el('li', 'pat-stop' +
      (i === 0    ? ' is-here' : '') +
      (i === last ? ' is-end'  : ''));
    const t = el('span', 'pat-time');
    t.textContent = time;
    const n = el('span', 'pat-name');
    n.textContent = name;
    row.append(t, n);
    wrap.appendChild(row);
  });

  const norm = n => n.trim().toLowerCase();
  if (!stops.some(([n]) => n !== '__EXP__' && norm(n) === norm(dep.dest))) {
    const more = el('li', 'pat-express');
    more.textContent = `Continues to ${dep.dest}`;
    wrap.appendChild(more);
  }

  return wrap;
}

// ── Clock ─────────────────────────────────────────────────────────────────────
function tick() {
  const now = melNow();
  document.getElementById('clock').textContent = pad(now.h) + ':' + pad(now.m);
  if (stationData) render();
}

// ── Utilities ─────────────────────────────────────────────────────────────────
function melNow() {
  const p = {};
  MEL_FMT.formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return { h: Number(p.hour), m: Number(p.minute), wd: p.weekday, y: Number(p.year), mo: Number(p.month), d: Number(p.day) };
}
function nowMins()  { const n = melNow(); return n.h * 60 + n.m; }
function dayType()  { const w = melNow().wd; return w === 'Sun' ? 'sunday' : w === 'Sat' ? 'saturday' : 'weekday'; }
function todayDate(){ const n = melNow(); return n.y * 10000 + n.mo * 100 + n.d; }
function hm2min(hhmm) { const [h,m] = hhmm.split(':').map(Number); return h*60+m; }
function toHHMM(mins) { return `${pad(Math.floor(mins/60))}:${pad(mins%60)}`; }

function platSort(a, b) {
  if (a === '—') return 1;
  if (b === '—') return -1;
  const na = parseInt(a), nb = parseInt(b);
  if (!isNaN(na) && !isNaN(nb)) return na - nb;
  return a.localeCompare(b, undefined, { numeric: true });
}

function safeFn(s)   { return s.replace(/[^A-Za-z0-9_\-]/g, '_'); }
function pad(n)      { return String(n).padStart(2, '0'); }
function el(t, c)    { const e = document.createElement(t); if (c) e.className = c; return e; }
function setBoard(h) {
  const board = document.getElementById('board');
  board.innerHTML = h;
  announce(board.textContent.trim());
}

function patternId(dep) { return 'pat-' + safeFn(dep.trip_id); }

function announce(message) {
  const region = document.getElementById('board-status');
  if (!region) return;
  region.textContent = '';
  setTimeout(() => { region.textContent = message; }, 30);
}

function swapBoard(frag) {
  const board = document.getElementById('board');
  const active = document.activeElement;
  const key = active && board.contains(active) && active.dataset ? active.dataset.focusKey : null;
  board.innerHTML = '';
  board.appendChild(frag);
  if (key) {
    const target = [...board.querySelectorAll('[data-focus-key]')].find(e => e.dataset.focusKey === key);
    if (target) target.focus({ preventScroll: true });
  }
}

function readableText(colour) {
  const m = /^#?([0-9a-f]{6})$/i.exec(colour || '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0556 ? '#ffffff' : '#111111';
}
function escHtml(s)  { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

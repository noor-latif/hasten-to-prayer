/**
 * Bönetider · Göteborg — the / page.
 *
 * One model, many renderings: the front (front.js) and every visible <article class="w"> (the slot
 * widget, the Home Screen previews) are drawn from the same model in model.js, computed from the
 * API's exact instants. The front's day follows the live list day or a day picked with ‹ ›. The
 * last answer is kept in localStorage: the page paints at once, and offline.
 */

import {
  API,
  CACHE_KEY,
  THEME_KEY,
  THIRD_KEY,
  UNAVAILABLE_TEXT,
  buildModel,
  countdownParts,
  shortMinutes,
  daylightText,
  yOf,
  toMinutes,
  stockholmClock,
  parseNowParam,
  isValidIsoDate,
  resolveTheme,
  createController,
  createDayNav,
  dayCardView,
  scriptWithBase,
  scriptWithSource,
  scriptWithTheme,
  snapView,
} from './model.js';
import { keyFor, pageSource, sourceById, sourceOfData, storeSource, withSource } from './sources.js';
import { renderSnap } from './widget/render.js';
// push.js is imported first and statically: its beforeinstallprompt listener must be in place
// before Chrome fires that event, which can happen as soon as the page has loaded.
import * as push from './push.js';
import { createFront } from './front.js';
import { createUpcoming } from './upcoming.js';
import { CALENDAR_PAGE, REMINDER_TIME } from './calendar.js';
import { flipTheme } from './theme-flip.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const params = new URLSearchParams(location.search);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Time travel for tests and QA: ?now=<ISO instant with offset> starts the clock there and lets
// it run. It reads and writes no cache.
const nowInstant = parseNowParam(params.get('now'));
const timeTravel = nowInstant != null;
let clockShift = timeTravel ? nowInstant - Date.now() : 0;
const nowMs = () => Date.now() + clockShift;

// ?date=YYYY-MM-DD opens the day card on that day (the live card stays today).
const initialDate = isValidIsoDate(params.get('date') ?? '') ? params.get('date') : null;

// Whose timetable the page follows: ?source= (links from the widgets carry it), else the device's
// choice in the toggle (sources.js). Every request, cache, link and the push subscription follow it.
let source = pageSource();

let data = null;
let lastModel = null;
let tickTimer = 0;
let lastHeroKey = '';
let skySettled = false;

/* ── DOM helpers ───────────────────────────────────────────────────────── */

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
}

function s(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

const setText = (el, text) => {
  if (el && el.textContent !== text) el.textContent = text;
};

/* ── Building a widget ─────────────────────────────────────────────────── */

let chartIds = 0;

/** The widget's skeleton. Filled and updated by paint(). */
function scaffold(root) {
  root.replaceChildren();
  const id = `c${++chartIds}`;
  const refs = {};

  // Small size: the progress ring around the next prayer.
  const glow = s('filter', { id: `${id}-glow`, x: '-20%', y: '-20%', width: '140%', height: '140%' });
  const merge = s('feMerge');
  merge.append(s('feMergeNode', { in: 'blur' }), s('feMergeNode', { in: 'SourceGraphic' }));
  glow.append(s('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: '2.2', result: 'blur' }), merge);
  const ringDefs = s('defs');
  ringDefs.append(glow);
  refs.ringTrack = s('circle', { class: 'w-ring-track', cx: 60, cy: 60, r: 52 });
  refs.ringProgress = s('circle', {
    class: 'w-ring-progress',
    cx: 60,
    cy: 60,
    r: 52,
    pathLength: 1,
    'stroke-dasharray': 1,
    'stroke-dashoffset': 1,
    filter: `url(#${id}-glow)`,
  });
  const ringSvg = s('svg', { class: 'w-ring-svg', viewBox: '0 0 120 120', 'aria-hidden': 'true' });
  ringSvg.append(ringDefs, refs.ringTrack, refs.ringProgress);
  refs.ring = h('div', { class: 'w-ring', 'aria-hidden': 'true' }, ringSvg);

  refs.top = h(
    'header',
    { class: 'w-top' },
    (refs.place = h('span', { class: 'w-place', text: 'Göteborg' })),
    (refs.date = h('span', { class: 'w-date' })),
  );

  refs.eyebrow = h('p', { class: 'w-eyebrow' });
  refs.nameSv = h('span', { class: 'w-name-sv' });
  refs.time = h('p', { class: 'w-time' });
  refs.count = h('p', { class: 'w-count', role: 'timer', 'aria-live': 'off' });
  refs.iqamah = h('p', { class: 'w-iqamah' });
  // The live card speaks through one polite status region (next prayer, or the error message);
  // the other roots announce the error themselves.
  refs.status = root.id === 'w-main' ? h('p', { class: 'w-status', role: 'status', 'aria-live': 'polite' }) : null;
  refs.error = h('p', { class: 'w-error', text: UNAVAILABLE_TEXT, ...(refs.status ? {} : { role: 'status' }) });
  refs.hero = h(
    'section',
    { class: 'w-hero' },
    refs.eyebrow,
    h('h2', { class: 'w-name' }, refs.nameSv),
    h('div', { class: 'w-when' }, refs.time, refs.count),
    refs.iqamah,
    refs.error,
    refs.status,
  );

  // The day's sky: the sun's real path over Göteborg on a fixed altitude scale, the horizon, the
  // five prayers as points on that path, the last third of the night highlighted on the path
  // itself, and the sun now.
  const svg = s('svg', { class: 'w-sky-svg', viewBox: '0 0 1440 120', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const defs = s('defs');
  const above = s('clipPath', { id: `${id}-above` });
  refs.aboveRect = s('rect', { x: 0, y: 0, width: 1440, height: 60 });
  above.append(refs.aboveRect);
  const elapsed = s('clipPath', { id: `${id}-elapsed` });
  refs.elapsedRect = s('rect', { x: 0, y: 0, width: 0, height: 120 });
  elapsed.append(refs.elapsedRect);
  const grad = s('linearGradient', { id: `${id}-day`, x1: 0, y1: 0, x2: 0, y2: 1 });
  grad.append(s('stop', { offset: '0', class: 'w-day-stop-a' }), s('stop', { offset: '1', class: 'w-day-stop-b' }));
  const third = s('clipPath', { id: `${id}-third` });
  refs.thirdRect = s('rect', { x: 0, y: 0, width: 0, height: 120 });
  third.append(refs.thirdRect);
  defs.append(above, elapsed, third, grad);
  refs.dayArea = s('path', { class: 'w-day-area', fill: `url(#${id}-day)`, 'clip-path': `url(#${id}-above)` });
  refs.horizon = s('line', { class: 'w-horizon', x1: 0, x2: 1440, y1: 60, y2: 60 });
  refs.pathFuture = s('path', { class: 'w-path w-path-future' });
  refs.pathPast = s('path', { class: 'w-path w-path-past', 'clip-path': `url(#${id}-elapsed)` });
  refs.pathSun = s('path', { class: 'w-path w-path-sun', 'clip-path': `url(#${id}-above)` });
  // The last third of the night: a second, wider stroke of the same path, clipped to its x-range.
  refs.pathThirdGlow = s('path', { class: 'w-path w-path-third-glow', 'clip-path': `url(#${id}-third)` });
  refs.pathThird = s('path', { class: 'w-path w-path-third', 'clip-path': `url(#${id}-third)` });
  svg.append(defs, refs.dayArea, refs.horizon, refs.pathFuture, refs.pathPast, refs.pathSun, refs.pathThirdGlow, refs.pathThird);

  refs.marks = h('div', { class: 'w-marks' });
  refs.sun = h('span', { class: 'w-sun' });
  refs.ticks = h(
    'div',
    { class: 'w-ticks', 'aria-hidden': 'true' },
    ['00', '06', '12', '18', '24'].map((t) => h('span', { text: t })),
  );
  refs.plot = h('div', { class: 'w-plot' }, svg, refs.marks, refs.sun);
  refs.chart = h('figure', { class: 'w-chart', 'aria-hidden': 'true' }, refs.plot, refs.ticks);

  refs.listHead = h(
    'div',
    { class: 'w-list-head' },
    (refs.listTitle = h('span', { class: 'w-list-title' })),
    h('span', { text: 'Börjar' }),
    h('span', { text: 'Iqamah' }),
  );
  refs.list = h('ol', { class: 'w-list' });
  refs.listWrap = h('section', { class: 'w-schedule', 'aria-label': 'Dagens böner' }, refs.listHead, refs.list);

  refs.foot = h('footer', { class: 'w-foot' }, (refs.hijri = h('span', { class: 'w-hijri' })), (refs.daylight = h('span', { class: 'w-daylight' })));

  root.append(h('div', { class: 'w-bg', 'aria-hidden': 'true' }), refs.ring, refs.top, refs.hero, refs.chart, refs.listWrap, refs.foot);
  root._refs = refs;
  root._built = { sunDate: null, listKey: null, heroKey: null };
  return refs;
}

/** Draws the parts of the chart that change once a day: the path and the prayer points. */
function drawSky(refs, d, m) {
  const alts = d.sun?.altitudes ?? [];
  const step = d.sun?.stepMinutes ?? 15;
  if (!alts.length) return;
  const pts = alts.map((a, i) => `${i * step},${yOf(a).toFixed(2)}`);
  const line = `M${pts.join('L')}`;
  refs.pathFuture.setAttribute('d', line);
  refs.pathPast.setAttribute('d', line);
  refs.pathSun.setAttribute('d', line);
  refs.pathThirdGlow.setAttribute('d', line);
  refs.pathThird.setAttribute('d', line);
  refs.dayArea.setAttribute('d', `${line}L1440,60L0,60Z`);

  refs.marks.replaceChildren(
    ...d.rows
      .filter((r) => r.key !== 'sunrise')
      .map((r) => {
        const min = toMinutes(r.begins);
        const alt = m.altitudeAt(min) ?? 0;
        const mark = h('span', { class: 'w-mark', 'data-key': r.key, title: `${r.label} ${r.begins}` });
        mark.style.setProperty('--x', `${(min / 1440) * 100}%`);
        mark.style.setProperty('--y', `${(yOf(alt) / 120) * 100}%`);
        return mark;
      }),
  );
}

/** One list row: a prayer, Soluppgång, or Sista tredjedelen. */
function rowEl(r) {
  const cls = r.key === 'sunrise' ? 'is-sunrise' : r.key === THIRD_KEY ? 'is-third' : null;
  return h(
    'li',
    { 'data-key': r.key, class: cls },
    h('span', { class: 'r-name' }, h('span', { class: 'r-sv', text: r.label })),
    h('span', { class: 'r-begins' }, h('span', { class: 'sr-only', text: 'Börjar ' }), r.begins),
    h('span', { class: 'r-iqamah' }, r.iqamah ? [h('span', { class: 'sr-only', text: 'Iqamah ' }), r.iqamah] : ''),
  );
}

/** A list row's live state: next / current / past / future. Sista tredjedelen is current inside it. */
function liveRowState(row, m) {
  if (!row) return 'future';
  if (row.key === THIRD_KEY) return m.inLastThird ? 'current' : row.t != null && row.t <= m.now ? 'past' : 'future';
  let state = row.t <= m.now ? 'past' : 'future';
  if (m.next && row.key === m.next.key && row.day === m.next.day) state = 'next';
  else if (m.iqamahPending && row.key === m.iqamahPending.key && row.day === m.iqamahPending.day) state = 'current';
  return state;
}

/* ── Painting a widget ─────────────────────────────────────────────────── */

function paint(root, d, m) {
  const refs = root._refs ?? scaffold(root);
  const built = root._built;
  root.dataset.state = m.unavailable ? 'unavailable' : 'ready';
  root.dataset.phase = m.phase;
  if (!root.dataset.tone) syncTones();
  root.dataset.source = d.source;

  // Header
  setText(refs.date, m.isTomorrowList ? `I morgon · ${m.listDate.shortDate}` : m.listDate.shortDate);

  // Hero: the next prayer, or placeholders when no future instant is left.
  const next = m.next;
  if (next) {
    const tomorrowFajr = next.day !== d.date && m.clock.date === d.date;
    let eyebrow = tomorrowFajr ? 'Nästa bön\u00a0· i morgon' : 'Nästa bön';
    if (m.iqamahPending) {
      const left = Math.max(0, Math.round((m.iqamahPending.iq - m.now) / 1000));
      eyebrow = `${m.iqamahPending.label}\u00a0· iqamah om ${shortMinutes(left)}`;
    }
    root.dataset.iqamah = m.iqamahPending ? 'pending' : 'none';
    setText(refs.eyebrow, eyebrow);
    setText(refs.nameSv, next.label);
    setText(refs.time, next.begins);
    setText(refs.iqamah, `Iqamah ${next.iqamah}`);

    const cd = countdownParts(m.remaining);
    const key = cd.parts.map((p) => p.n + p.u).join('|');
    if (refs.count._key !== key) {
      const minuteChanged = refs.count._key != null && !cd.live;
      refs.count._key = key;
      refs.count.replaceChildren(
        h('span', { class: 'c-om', text: 'om' }),
        ...cd.parts.map((p) => h('span', { class: 'c-part' }, h('b', { text: p.n }), p.u ? h('i', { text: p.u }) : null)),
      );
      refs.count.setAttribute('aria-label', `${next.label} om ${cd.text}`);
      root.dataset.soon = cd.live ? 'true' : 'false';
      if (minuteChanged && !reducedMotion.matches) {
        refs.count.animate(
          [
            { opacity: 0.25, transform: 'translateY(0.18em)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
    }
    if (built.heroKey !== `${next.key}@${next.at}`) {
      built.heroKey = `${next.key}@${next.at}`;
      root._glowDone = false;
      setText(refs.status, `${next.label} ${next.begins}`);
    }
  } else {
    root.dataset.iqamah = 'none';
    root.dataset.soon = 'false';
    setText(refs.eyebrow, 'Nästa bön');
    setText(refs.nameSv, '—');
    setText(refs.time, '--:--');
    setText(refs.iqamah, 'Iqamah --:--');
    if (refs.count._key !== 'none') {
      refs.count._key = 'none';
      refs.count.replaceChildren(h('span', { class: 'c-om', text: 'om' }), h('span', { class: 'c-part' }, h('b', { text: '–' })));
      refs.count.removeAttribute('aria-label');
    }
    if (built.heroKey !== '') {
      built.heroKey = '';
      root._glowDone = false;
      setText(refs.status, UNAVAILABLE_TEXT);
    }
  }

  // The ring: the elapsed share of the span from the previous prayer's Börjar to the next one's.
  refs.ringProgress.style.strokeDashoffset = String(1 - (next ? m.ringFraction : 0));

  // The sky
  if (built.sunDate !== d.date) {
    drawSky(refs, d, m);
    built.sunDate = d.date;
  }
  const x = (m.clock.minutes / 1440) * 100;
  root.style.setProperty('--sun-x', `${m.onSunDay ? x : 50}%`);
  refs.elapsedRect.setAttribute('width', m.onSunDay ? String(m.clock.minutes) : '1440');
  if (m.onSunDay && m.sunAlt != null) {
    refs.sun.hidden = false;
    refs.sun.style.setProperty('--x', `${x}%`);
    refs.sun.style.setProperty('--y', `${(yOf(m.sunAlt) / 120) * 100}%`);
    refs.sun.dataset.below = m.sunAlt < 0 ? 'true' : 'false';
  } else {
    refs.sun.hidden = true;
  }
  if (m.band) {
    refs.thirdRect.setAttribute('x', String(m.band.from));
    refs.thirdRect.setAttribute('width', String(m.band.to - m.band.from));
    refs.pathThirdGlow.style.display = '';
    refs.pathThird.style.display = '';
  } else {
    refs.pathThirdGlow.style.display = 'none';
    refs.pathThird.style.display = 'none';
  }
  for (const mark of refs.marks.children) {
    const key = mark.dataset.key;
    const row = d.rows.find((r) => r.key === key);
    const t = Date.parse(row.at);
    mark.dataset.state = next && next.key === key && next.day === d.date ? 'next' : t <= m.now ? 'past' : 'future';
  }
  // The list (large previews and slots): Sista tredjedelen first, then the day's rows.
  const listKey = `${m.listDate.date}:${m.schedule.length}`;
  if (built.listKey !== listKey) {
    refs.list.replaceChildren(...m.schedule.map(rowEl));
    built.listKey = listKey;
    root._glowDone = false;
  }
  setText(refs.listTitle, m.isTomorrowList ? 'I morgon' : 'I dag');
  refs.listWrap.setAttribute('aria-label', m.isTomorrowList ? 'Morgondagens böner' : 'Dagens böner');
  for (const li of refs.list.children) {
    const key = li.dataset.key;
    const row = key === THIRD_KEY ? m.schedule.find((r) => r.key === THIRD_KEY) : m.listRows.find((r) => r.key === key);
    const state = liveRowState(row, m);
    if (li.dataset.state !== state) li.dataset.state = state;
    if (state === 'next') li.setAttribute('aria-current', 'time');
    else li.removeAttribute('aria-current');
  }

  // Footer: the list day's Hijri date and daylight (tomorrow's after Isha).
  setText(refs.hijri, m.listHijri ?? '');
  setText(refs.daylight, daylightText(m.listSun));
}

/**
 * The glow rises from the horizon, under the sun: measure where the horizon is in each layout.
 * A root is measured once and then left alone, with no layout reads on ticks; `_glowDone` is
 * cleared only when something that moves the horizon changes (resize, mode or preview switch,
 * fonts, or a new hero / list / day structure).
 */
function placeGlow(roots) {
  const spots = roots.map((root) => {
    if (root._glowDone) return null;
    root._glowDone = true;
    const box = root.getBoundingClientRect();
    const plot = root._refs?.plot.getBoundingClientRect();
    if (!plot || box.height <= 0 || plot.height <= 0) return null;
    return ((plot.top + plot.height * (yOf(0) / 120) - box.top) / box.height) * 100;
  });
  roots.forEach((root, i) => {
    if (spots[i] != null) root.style.setProperty('--horizon-y', `${spots[i].toFixed(1)}%`);
  });
}

function invalidateGlow(roots = document.querySelectorAll('.w')) {
  for (const r of roots) r._glowDone = false;
}

const PLACEHOLDER_ROWS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'].map((key) => ({
  key,
  label: '—',
  begins: '--:--',
  iqamah: key === 'sunrise' ? null : '--:--',
}));

/** Before the first answer: the full skeleton with placeholder rows, so nothing moves when it lands. */
function placeholders() {
  for (const root of document.querySelectorAll('.w')) {
    const refs = scaffold(root);
    refs.list.replaceChildren(...PLACEHOLDER_ROWS.map(rowEl));
    setText(refs.eyebrow, 'Nästa bön');
    setText(refs.nameSv, '—');
    setText(refs.time, '--:--');
    setText(refs.iqamah, 'Iqamah --:--');
    setText(refs.hijri, ' ');
    setText(refs.count, 'om –');
  }
}

/** The visible widget roots, from explicit mode and pill state (no layout reads). */
function visibleWidgetRoots() {
  const main = document.getElementById('w-main');
  if (!main) return [];
  if (document.body.dataset.mode === 'slot') return [main];
  const preview = document.querySelector(`#preview-frame .w[data-size="${previewSize}"]`);
  return preview ? [preview] : [];
}

function paintAll() {
  if (!data) return;
  // Keep the slot/page mode in step with the viewport even if a resize slipped past the listener.
  if (applyMode()) invalidateGlow();
  const now = nowMs();
  const m = buildModel(data, now);
  lastModel = m;
  const heroKey = m.next ? `${m.next.key}@${m.next.at}` : '';
  const swap = () => {
    const roots = visibleWidgetRoots();
    for (const root of roots) paint(root, data, m);
    placeGlow(roots);
    paintFront(m);
    paintSource();
    paintSnapPreview(now);
  };
  // When a prayer begins the hero changes to the next one: a soft cross-fade where supported.
  if (lastHeroKey && heroKey !== lastHeroKey && document.startViewTransition && !reducedMotion.matches && !document.hidden) {
    document.startViewTransition(swap);
  } else {
    swap();
  }
  lastHeroKey = heroKey;
  // The first paint with real phase colours lands without a transition; after that frame the
  // sky eases between phases again (never between themes: see suppressSkyTransition).
  if (!skySettled) {
    skySettled = true;
    requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.removeAttribute('data-sky')));
  }

  // A new day, or a model that ran past its data: the controller fetches (one chain, backoff).
  if (m.unavailable) controller.trigger('exhaustion');
  else if (m.clock.date !== data.date) controller.trigger('dateChange');
  schedule(m);
}

/** The front of the page: today's model, and the day its list shows (live, or browsed with ‹ ›). */
function paintFront(m) {
  if (slotMode) return;
  const snap = nav.snapshot;
  front.paint(data, m, dayCardView(data, m, snap).view, snap.loading);
  upcoming.tick();
  setBarColor(front.topColor());
}

function paintSource() {
  if (!data) return;
  const source = document.getElementById('colophon-source');
  if (source) {
    setText(
      source,
      data.source === 'calculated'
        ? 'Moskén har inte publicerat sin tidtabell för det här året än: tiderna är beräknade med samma metod som tidtabellen (MWL 18°/17°, Göteborg) och kan skilja några minuter.'
        : `Tiderna följer ${sourceById(sourceOfData(data)).timetableOf} tidtabell.`,
    );
  }
  const api = document.getElementById('colophon-api');
  if (api) api.href = withSource(API, sourceOfData(data));
}

/** Next paint: when the visible countdown changes (every second under ten minutes, else per minute). */
function schedule(m) {
  clearTimeout(tickTimer);
  const now = nowMs();
  let delay = 60000 - (((now % 60000) + 60000) % 60000) + 20;
  const targets = [m.next?.t, m.iqamahPending?.iq].filter(Boolean);
  for (const t of targets) {
    const left = t - now;
    if (left <= 600000) delay = Math.min(delay, 1000 - (((now % 1000) + 1000) % 1000) + 10);
    else delay = Math.min(delay, (left % 60000) + 20);
  }
  tickTimer = setTimeout(paintAll, Math.max(50, delay));
}

/* ── Data ──────────────────────────────────────────────────────────────── */

/** The last answer of the followed timetable; another timetable's answer never stands in for it. */
function readCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(keyFor(CACHE_KEY, source)) ?? 'null');
    return cached?.rows && cached?.next && cached?.night && sourceOfData(cached) === source ? cached : null;
  } catch {
    return null;
  }
}

const controller = createController({
  fetchJson: async () => {
    // ?now= (QA) also asks for that day's times, or the page would show another day's list.
    const url = withSource(timeTravel ? `${API}?date=${stockholmClock(nowMs()).date}` : API, source);
    const res = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json || !Array.isArray(json.rows) || !json.next) throw new Error('unexpected payload');
    return json;
  },
  onData: (fresh) => {
    // An answer asked for before the timetable changed: drop it and ask again for the new one.
    if (sourceOfData(fresh) !== source) {
      setTimeout(() => controller.refresh(true), 0);
      return;
    }
    data = fresh;
    if (!timeTravel) {
      try {
        localStorage.setItem(keyFor(CACHE_KEY, source), JSON.stringify(fresh));
      } catch {
        /* private mode: fine without */
      }
    }
    document.body.dataset.offline = 'false';
    paintAll();
  },
  onError: (err) => {
    console.warn('Bönetider: kunde inte hämta tiderna', err);
    document.body.dataset.offline = 'true';
    if (data) paintAll();
    else {
      front.showEmpty();
      for (const root of document.querySelectorAll('.w')) root.dataset.state = 'unavailable';
    }
  },
});

const nav = createDayNav({
  fetchDay: async (date) => {
    const res = await fetch(withSource(`${API}?date=${encodeURIComponent(date)}`, source), { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
  onChange: () => {
    if (data && lastModel) paintFront(lastModel);
  },
});

/* ── Slot or page ──────────────────────────────────────────────────────── */

/** A viewport under 480×480 is a widget slot; ?size= forces one (for embedding and testing). */
function slotSize() {
  const forced = params.get('size');
  if (['small', 'medium', 'large'].includes(forced)) return forced;
  if (forced === 'page') return null;
  const w = innerWidth;
  const ht = innerHeight;
  if (w > 480 || ht > 480) return null;
  if (ht <= 240) return w <= 240 ? 'small' : 'medium';
  return w <= 240 ? 'small' : 'large';
}

let slotMode = null;

function applyMode() {
  const size = slotSize();
  const main = document.getElementById('w-main');
  const changed = slotMode !== size;
  slotMode = size;
  document.body.dataset.mode = size ? 'slot' : 'page';
  main.dataset.size = size ?? 'page';
  return changed;
}

/* ── Theme: Skymning (dusk, default) and Gryning (dawn) ────────────────── */

let themeOverride = params.get('theme');
let themeChoice = null; // chosen on this page, kept in memory; storage is best-effort
let activeTheme = 'dusk';

function storedTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'dawn' || v === 'dusk' ? v : null;
  } catch {
    return null;
  }
}

function storeTheme(v) {
  try {
    localStorage.setItem(THEME_KEY, v);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

function syncThemeUI() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(activeTheme === 'dusk'));
  btn.title = `Byt till ${activeTheme === 'dusk' ? 'Gryning' : 'Skymning'}`;
}

function applyTheme() {
  activeTheme =
    themeOverride === 'light' || themeOverride === 'dark' ? resolveTheme(themeOverride, null) : (themeChoice ?? storedTheme() ?? 'dusk');
  document.documentElement.dataset.theme = activeTheme;
  syncThemeUI();
  syncTones();
}

/* Each widget carries its own tone: the page's own card follows the page, and the iPhone previews
   show the Scriptable theme chosen under them (Mörkt, Ljust, or Som telefonen = the phone's own
   appearance), so the preview is what the copied script will look like. */
const phoneLight = matchMedia('(prefers-color-scheme: light)');

function scriptTone() {
  const choice = document.querySelector('input[name="script-theme"]:checked')?.value ?? 'mörkt';
  if (choice === 'ljus') return 'light';
  if (choice === 'auto') return phoneLight.matches ? 'light' : 'dark';
  return 'dark';
}

function syncTones() {
  const page = activeTheme === 'dawn' ? 'light' : 'dark';
  const preview = scriptTone();
  for (const w of document.querySelectorAll('.w')) {
    const tone = w.closest('#preview-frame') ? preview : page;
    if (w.dataset.tone !== tone) w.dataset.tone = tone;
  }
}

/** The browser's bar (and the installed app's status bar) continues the sky. */
function setBarColor(color) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (color && meta && meta.content !== color) meta.content = color;
}

/** A theme change after the first paint: the front also redraws its day sky. */
function changeTheme() {
  applyTheme();
  front.repaint();
  setBarColor(front.topColor());
}

/** Run a theme change with the sky's colour transition off for one frame: a theme switch is a
 *  swap, not a 2.4 s fade through the colours in between. */
function suppressSkyTransition(change) {
  const root = document.documentElement;
  root.dataset.sky = 'instant';
  change();
  requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute('data-sky')));
}

function wireTheme() {
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      const target = activeTheme === 'dusk' ? 'dawn' : 'dusk';
      themeChoice = target;
      storeTheme(target);
      themeOverride = null;
      flipTheme(btn, target, () => suppressSkyTransition(changeTheme));
    });
  }
  addEventListener('storage', (e) => {
    if (e.key === THEME_KEY && themeChoice == null) suppressSkyTransition(changeTheme);
  });
}

/* ── Wiring ────────────────────────────────────────────────────────────── */

function wirePreviewSize() {
  const tabs = [...document.querySelectorAll('.size-tab')];
  const previews = [...document.querySelectorAll('#preview-frame .w')];
  const select = (size, focus = false) => {
    previewSize = size;
    for (const p of previews) {
      const on = p.dataset.size === size;
      p.hidden = !on;
      if (on) p._glowDone = false;
    }
    for (const t of tabs) {
      const on = t.dataset.previewSize === size;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    const frame = document.getElementById('preview-frame');
    if (frame) frame.dataset.preview = size;
    if (data) paintAll();
  };
  for (const t of tabs) {
    t.addEventListener('click', () => select(t.dataset.previewSize));
    t.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(t);
      let next = null;
      if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (e.key === 'Home') next = tabs[0];
      else if (e.key === 'End') next = tabs[tabs.length - 1];
      if (next) {
        e.preventDefault();
        select(next.dataset.previewSize, true);
      }
    });
  }
  select(previewSize);
}

function wirePlatform() {
  const inputs = [...document.querySelectorAll('input[name="platform"]')];
  const panels = [...document.querySelectorAll('[data-platform-panel]')];
  if (!inputs.length || !panels.length) return;
  const apply = (platform) => {
    for (const p of panels) {
      const on = p.dataset.platformPanel === platform;
      p.hidden = !on;
      if (on) for (const r of p.querySelectorAll('.w')) r._glowDone = false;
    }
    if (data) paintAll();
  };
  if (/Android/i.test(navigator.userAgent)) {
    const android = inputs.find((i) => i.value === 'android');
    if (android) android.checked = true;
  }
  apply(inputs.find((i) => i.checked)?.value ?? 'iphone');
  for (const input of inputs) {
    input.addEventListener('change', () => {
      if (input.checked) apply(input.value);
    });
  }
}

/**
 * Copy the Scriptable script, with the theme chosen beside the buttons built in (scriptWithTheme
 * rewrites its one DEFAULT_THEME line). WebKit (Safari and Chrome on iOS) only lets a page write
 * to the clipboard inside the tap itself; an await before the write loses that permission. So the
 * write starts synchronously in the click handler: with a ClipboardItem whose content is the
 * pending fetch where supported, otherwise writeText with the text fetched ahead of time. Ladda ned
 * points at a blob of the same themed text once it is fetched (the plain file until then).
 */
/** The script as handed out: the theme chosen beside the buttons, the page's timetable and this deployment's address built in. */
const scriptFor = (text, theme) =>
  scriptWithBase(scriptWithSource(scriptWithTheme(text, theme), source), location.origin);

/** Called when the followed timetable changes. */
const sourceListeners = new Set();

function wireCopy() {
  const button = document.getElementById('copy-script');
  const download = document.getElementById('download-script');
  const status = document.getElementById('copy-status');
  if (!button) return;
  const url = '/Scriptable.js';
  const theme = () => document.querySelector('input[name="script-theme"]:checked')?.value ?? 'mörkt';
  const fetchText = () =>
    fetch(url).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    });
  let prefetched = null;
  let scriptText = null;
  let blobUrl = null;
  const syncDownload = () => {
    if (!download || scriptText == null) return;
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = URL.createObjectURL(new Blob([scriptFor(scriptText, theme())], { type: 'text/javascript' }));
    download.href = blobUrl;
  };
  // Fetched ahead of time, so browsers without ClipboardItem can write the text synchronously in
  // the tap; a failed fetch is tried again on the next tap.
  const prefetch = () => {
    prefetched ??= fetchText().then(
      (text) => {
        scriptText = text;
        syncDownload();
        return text;
      },
      () => {
        prefetched = null;
        return null;
      },
    );
    return prefetched;
  };
  prefetch();
  for (const input of document.querySelectorAll('input[name="script-theme"]')) {
    input.addEventListener('change', () => {
      syncDownload();
      status.textContent = '';
      suppressSkyTransition(syncTones);
    });
  }
  phoneLight.addEventListener?.('change', () => suppressSkyTransition(syncTones));
  sourceListeners.add(() => {
    syncDownload();
    status.textContent = '';
  });
  const done = (ok) => {
    status.textContent = ok ? 'Skriptet är kopierat. Klistra in det i Scriptable.' : 'Kunde inte kopiera. Använd Ladda ned i stället.';
  };
  button.addEventListener('click', () => {
    const chosen = theme();
    let write;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const blob = prefetch().then((text) => {
          if (text == null) throw new Error('script unavailable');
          return new Blob([scriptFor(text, chosen)], { type: 'text/plain' });
        });
        write = navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      } else if (navigator.clipboard?.writeText) {
        write = scriptText != null ? navigator.clipboard.writeText(scriptFor(scriptText, chosen)) : (prefetch(), Promise.reject());
      } else {
        write = Promise.reject();
      }
    } catch (e) {
      write = Promise.reject(e);
    }
    write.then(
      () => done(true),
      () => done(false),
    );
  });
}

/* ── The Android widget: the snapshot page for widget apps ─────────────── */

let snapTheme = 'dark';

function snapUrl() {
  const u = new URL(withSource('/widget', source), location.origin);
  if (snapTheme !== 'dark') u.searchParams.set('theme', snapTheme);
  return u.href;
}

/** The preview beside the Android steps: the same renderer the widget page uses. */
function paintSnapPreview(now) {
  const root = document.getElementById('snap-preview');
  if (!root || !data || root.closest('[hidden]')) return;
  renderSnap(root, snapView(data, now), { size: 'medium', theme: snapTheme });
}

function wireSnap() {
  const field = document.getElementById('snap-url');
  const button = document.getElementById('copy-url');
  const status = document.getElementById('url-status');
  if (!field || !button) return;
  const sync = () => {
    field.value = snapUrl();
    if (data) paintSnapPreview(nowMs());
  };
  for (const input of document.querySelectorAll('input[name="snap-theme"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      snapTheme = input.value;
      status.textContent = '';
      sync();
    });
  }
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => data && paintSnapPreview(nowMs()));
  field.addEventListener('focus', () => field.select());
  button.addEventListener('click', () => {
    const text = field.value;
    const fallback = () => {
      field.focus();
      field.select();
      status.textContent = 'Adressen är markerad. Kopiera den.';
    };
    try {
      if (!navigator.clipboard?.writeText) {
        fallback();
        return;
      }
      navigator.clipboard.writeText(text).then(() => (status.textContent = 'Adressen är kopierad.'), fallback);
    } catch {
      fallback();
    }
  });
  sync();
  sourceListeners.add(() => {
    sync();
    status.textContent = '';
  });
}

/* ── Install: the app first (the way to notifications) ────────────────── */

// QA only, and only over plain http (production is https): ?app=1 renders as the installed app,
// ?push=ok|needs-install|unsupported|denied forces a notification state, ?banner=1 shows the
// install card even after it was closed.
const qa = location.protocol === 'http:';
const qaApp = qa && params.get('app') === '1';
const qaPush = qa ? params.get('push') : null;
const qaBanner = qa && params.get('banner') === '1';

const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => qaApp || push.isStandalone();
const BANNER_KEY = 'hasten.prayer.installBanner';

function wireInstall() {
  const app = document.getElementById('home-app');
  const done = document.getElementById('home-installed');
  const actions = document.getElementById('install-actions');
  const manual = document.querySelector('[data-install-manual]');
  const status = document.getElementById('install-status');
  const banner = document.getElementById('install-banner');
  if (!app || !done) return;
  document.getElementById('banner-close')?.addEventListener('click', () => {
    // Closed on purpose: it stays away on this device. (Only the install card remembers; a note just goes.)
    if (banner.dataset.place === 'inline') {
      try {
        localStorage.setItem(BANNER_KEY, 'seen');
      } catch {
        /* private mode: closed for this visit */
      }
    }
    hideBanner(banner);
  });

  if (installed()) {
    // The step is done: say so, with the way to the notification settings, instead of dropping it.
    app.hidden = true;
    done.hidden = false;
    // Installing is the same on every phone from here: the phone choice moves down to the widget.
    const seg = document.querySelector('fieldset.seg');
    document.getElementById('widget-title')?.after(seg);
    return;
  }

  const sync = () => {
    const can = push.canPromptInstall();
    actions.hidden = !can;
    // With Chrome's own one-tap install on offer, the menu steps are only a fallback.
    if (manual) manual.classList.toggle('is-fallback', can);
  };
  sync();

  const install = async (from) => {
    const outcome = await push.promptInstall();
    sync();
    if (outcome === 'accepted') status.textContent = 'Klart. Öppna Hasten to Prayer från startskärmen och slå på notiser.';
    if (from === banner) hideBanner(banner);
  };
  document.getElementById('install-app')?.addEventListener('click', () => install(null));

  // The install card: in the page under the day, never over the prayer times (Noor, 22 Dec: the
  // floating banner "is intrusive and blocks prayer times"). It stays until it is closed or the
  // app is installed.
  let seen = qa && params.get('banner') === '0';
  try {
    seen ||= localStorage.getItem(BANNER_KEY) === 'seen';
  } catch {
    /* private mode: shown on this visit only */
  }
  const ios = isIos();
  document.getElementById('banner-install')?.addEventListener('click', () => install(banner));
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && banner && !banner.hidden) hideBanner(banner);
  });

  const offer = () => {
    sync();
    if (seen && !qaBanner) return;
    if (push.canPromptInstall()) showBanner('prompt');
  };
  addEventListener('beforeinstallprompt', () => queueMicrotask(offer));
  addEventListener('appinstalled', () => {
    sync();
    hideBanner(banner);
    status.textContent = 'Klart. Öppna Hasten to Prayer från startskärmen och slå på notiser.';
  });
  if ((!seen || qaBanner) && ios) showBanner('ios');
  else offer();
}

/**
 * `prompt` and `ios` say how to install, as a card in the page under the day; `note` carries a
 * short message (in the installed app), floating at the bottom.
 */
function showBanner(kind, note = '') {
  const banner = document.getElementById('install-banner');
  if (!banner || document.body.dataset.mode === 'slot') return;
  clearTimeout(banner._hide);
  const inline = kind !== 'note';
  banner.dataset.place = inline ? 'inline' : 'float';
  // Inline it opens the ground under the day, above Kommande.
  const ground = document.querySelector('#front .fr-up');
  if (inline && ground && ground.firstElementChild !== banner) ground.prepend(banner);
  else if (!inline && banner.parentElement !== document.body) document.body.append(banner);
  for (const el of banner.querySelectorAll('[data-banner]')) el.hidden = el.dataset.banner !== kind;
  setText(document.getElementById('install-banner-title'), kind === 'note' ? 'Notiser' : 'Installera Hasten to Prayer');
  setText(document.getElementById('install-banner-note'), note);
  banner.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => (banner.dataset.open = '')));
}

function hideBanner(banner) {
  if (!banner || banner.hidden) return;
  delete banner.dataset.open;
  const done = () => (banner.hidden = true);
  if (reducedMotion.matches) done();
  else banner._hide = setTimeout(done, 260);
}

/* ── Notifications (in the installed app) ──────────────────────────────── */

// One store for what is switched on: the bells in the day's list and the settings further down
// show and change the same thing.
// ?push=demo (QA, http only) keeps the choices in memory, so the bells can be tried on an address
// where browsers do not allow notifications.
// ?push=ask is the same, but starts before the phone has been asked for permission.
const demoPush = qaPush === 'demo' || qaPush === 'ask';
const pushApi = demoPush
  ? {
      getState: async () =>
        qaPush === 'ask' ? { subscribed: false, events: [] } : { subscribed: true, events: [...push.DEFAULT_EVENTS].filter((id) => id !== 'maghrib-begins') },
      enable: async (events) => ({ ok: true, events }),
      setEvents: async (events) => ({ ok: true, events }),
      setSource: async () => ({ ok: true }),
      syncedSource: () => source,
      disable: async () => ({ ok: true }),
    }
  : push;
const prefs = { subscribed: false, events: [], busy: false, listeners: new Set() };

function setPrefs(subscribed, events) {
  prefs.subscribed = subscribed;
  prefs.events = subscribed ? events : [];
  for (const fn of prefs.listeners) fn();
}

const readPrefs = () => pushApi.getState().then((st) => setPrefs(st.subscribed, st.events));

/** Turn notifications on with these events. Call it inside the tap: iOS needs the permission
 *  request there, so nothing may be awaited first. */
function enablePush(events) {
  prefs.busy = true;
  return pushApi
    .enable(events, source)
    .then((res) => {
      if (res.ok) setPrefs(true, res.events);
      return res;
    })
    .finally(() => {
      prefs.busy = false;
      for (const fn of prefs.listeners) fn();
    });
}

let saveTimer = 0;
/** Show the choice at once and save it a moment after the last tap; nothing left on turns
 *  notifications off. `said` hears whether it was saved. */
function savePrefs(events, said) {
  prefs.events = events;
  for (const fn of prefs.listeners) fn();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const save = events.length ? pushApi.setEvents(events, source) : pushApi.disable().then(() => setPrefs(false, []));
    save.then(
      () => said(true, events.length > 0),
      () => {
        said(false, events.length > 0);
        readPrefs().catch(() => undefined);
      },
    );
  }, 500);
}

const bells = {
  /** 'on', 'off' (notifications are in use, this one is not), or 'idle' (none are in use). */
  state: (id) => (prefs.subscribed ? (prefs.events.includes(id) ? 'on' : 'off') : 'idle'),
  toggle(id) {
    // Outside the app, or when the phone does not allow them: the Notiser dialog says what to do.
    if (notifyState() !== 'ok' && notifyState() !== 'ask') {
      openNotify();
      return;
    }
    if (prefs.busy) return;
    if (!prefs.subscribed) {
      enablePush([id])
        .then((res) => {
          if (!res.ok) showBanner('note', res.reason === 'denied' ? deniedText() : 'Tillåt notiser för att få dem.');
        })
        .catch(() => showBanner('note', 'Kunde inte slå på notiser. Försök igen.'));
      return;
    }
    const events = prefs.events.includes(id) ? prefs.events.filter((e) => e !== id) : [...prefs.events, id];
    savePrefs(events, (ok) => {
      if (!ok) showBanner('note', 'Kunde inte spara. Försök igen.');
    });
  },
};

const PUSH_TEXT = {
  ok: 'Få en notis när det är dags att be.',
  ask: 'Tillåt notiser, så får du en notis när det är dags att be.',
  'needs-install': 'Notiser fungerar när Hasten to Prayer är installerad på hemskärmen.',
  unsupported: 'Den här webbläsaren kan inte visa notiser.',
  'server-off': 'Notiser kräver en server som skickar dem, och den här installationen har ingen.',
  deniedIos: 'Notiser är avstängda. Slå på dem i Inställningar → Notiser → Hasten to Prayer.',
  deniedAndroid: 'Notiser är avstängda. Håll ned appikonen, tryck Appinfo → Notiser och slå på dem.',
  deniedOther: 'Notiser är avstängda. Tillåt dem i webbläsarens inställningar för den här sidan.',
};

function pushState() {
  if (demoPush) return 'ok';
  const forced = ['ok', 'needs-install', 'unsupported', 'server-off', 'denied'].includes(qaPush) ? qaPush : null;
  if (forced) return forced;
  const real = push.pushSupport();
  // ?app=1 on a desktop browser: it is not really standalone, but render as if it were.
  if (real === 'needs-install' && qaApp) return Notification.permission === 'denied' ? 'denied' : 'ok';
  return real;
}

function deniedText() {
  if (isIos()) return PUSH_TEXT.deniedIos;
  if (/Android/i.test(navigator.userAgent)) return PUSH_TEXT.deniedAndroid;
  return PUSH_TEXT.deniedOther;
}

/** The phone's notification permission ('granted', 'default' or 'denied'). */
function permission() {
  if (qaPush === 'ask') return prefs.subscribed ? 'granted' : 'default';
  if (demoPush) return 'granted';
  return typeof Notification === 'undefined' ? 'default' : Notification.permission;
}

/**
 * Where notifications stand, in the order a person meets the steps: `needs-install` (the browser
 * tab: install the app first), `unsupported`, `ask` (installed, the phone has not been asked),
 * `denied` (say where to turn them on), `ok` (the switches).
 */
function notifyState() {
  const support = pushState();
  if (support === 'unsupported' || support === 'server-off') return support;
  if (!installed()) return 'needs-install';
  if (support !== 'ok') return support;
  return !prefs.subscribed && permission() === 'default' ? 'ask' : 'ok';
}

let renderNotify = () => {};

/** Open the Notiser dialog, showing the state it is in right now. */
function openNotify() {
  const dialog = document.getElementById('notify');
  if (!dialog || dialog.open) return;
  document.getElementById('push-status').textContent = '';
  renderNotify();
  dialog.showModal();
}

function wireNotify() {
  const dialog = document.getElementById('notify');
  if (!dialog) return;
  const note = document.getElementById('push-note');
  const sw = document.getElementById('push-switch');
  const choices = document.getElementById('push-choices');
  const status = document.getElementById('push-status');
  const actions = document.getElementById('push-actions');
  const ask = document.getElementById('push-ask');
  const install = document.getElementById('push-install');
  const how = document.getElementById('push-how');
  const headBell = document.getElementById('notify-open');
  const follow = document.getElementById('push-follow');

  // The prayers are a grid; the extras a list under it. The fasting and events reminders are a
  // section of their own: they come the evening before, not at a prayer.
  const listGroups = push.EVENT_GROUPS.filter((g) => g.id === 'extras');
  const calGroup = push.EVENT_GROUPS.find((g) => g.id === 'calendar');
  const prayers = push.EVENT_GROUPS.filter((g) => !listGroups.includes(g) && g !== calGroup);
  const columns = prayers[0].events.map((e) => e.label);
  const boxes = [];
  const box = (group, event) => {
    const input = h('input', { type: 'checkbox', class: 'dot-check', 'data-event': event.id, 'aria-label': `${group.label}: ${event.label}` });
    boxes.push(input);
    return input;
  };
  const table = h(
    'table',
    { class: 'push-table' },
    h('caption', { class: 'sr-only', text: 'Notiser per bön' }),
    h('thead', {}, h('tr', {}, h('td'), ...columns.map((c) => h('th', { scope: 'col', text: c })))),
    h(
      'tbody',
      {},
      prayers.map((g) =>
        h('tr', {}, h('th', { scope: 'row', text: g.label }), ...g.events.map((e) => h('td', {}, h('label', { class: 'dot-cell' }, box(g, e))))),
      ),
    ),
  );
  const lists = listGroups.flatMap((group) => [
    h('p', { class: 'push-extras-title', 'aria-hidden': 'true', text: group.label }),
    h(
      'ul',
      { class: 'push-extras', 'aria-label': group.label },
      group.events.map((e) => h('li', {}, h('label', { class: 'extra-row' }, h('span', { text: e.label }), box(group, e)))),
    ),
  ]);
  const calendar = calGroup
    ? h(
        'section',
        { class: 'push-cal', id: 'push-cal', 'aria-labelledby': 'push-cal-title' },
        h('h3', { class: 'push-cal-title', id: 'push-cal-title', tabindex: '-1', text: calGroup.label }),
        h('p', { class: 'push-cal-note', text: `En påminnelse kvällen före, klockan ${REMINDER_TIME}.` }),
        h(
          'ul',
          { class: 'push-extras push-cal-list', 'aria-labelledby': 'push-cal-title' },
          calGroup.events.map((e) =>
            h(
              'li',
              {},
              h(
                'label',
                { class: 'extra-row cal-row' },
                h('span', { class: 'cal-text' }, h('span', { class: 'cal-label', text: e.label }), e.detail ? h('span', { class: 'cal-detail', text: e.detail }) : null),
                box(calGroup, e),
              ),
            ),
          ),
        ),
        h('a', { class: 'push-cal-link', href: CALENDAR_PAGE, text: 'Se alla dagar i kalendern' }),
      )
    : null;
  choices.replaceChildren(table, ...lists, calendar);

  renderNotify = () => {
    const state = notifyState();
    dialog.dataset.state = state;
    note.textContent = state === 'denied' ? deniedText() : PUSH_TEXT[state];
    const canPrompt = push.canPromptInstall();
    ask.hidden = state !== 'ask';
    install.hidden = !(state === 'needs-install' && canPrompt);
    how.hidden = !(state === 'needs-install' && !canPrompt);
    actions.hidden = ask.hidden && install.hidden && how.hidden;
    sw.hidden = state !== 'ok';
    sw.setAttribute('aria-checked', String(prefs.subscribed));
    sw.setAttribute('aria-busy', String(prefs.busy));
    choices.hidden = !(state === 'ok' && prefs.subscribed);
    follow.hidden = choices.hidden;
    follow.textContent = `Notiserna följer ${sourceById(source).timetableOf} tidtabell.`;
    const set = new Set(prefs.events);
    for (const b of boxes) b.checked = set.has(b.dataset.event);
    if (headBell) headBell.dataset.bell = prefs.subscribed ? 'on' : 'idle';
  };
  prefs.listeners.add(renderNotify);
  renderNotify();

  for (const btn of document.querySelectorAll('[data-notify-open]')) btn.addEventListener('click', openNotify);
  document.getElementById('notify-close')?.addEventListener('click', () => dialog.close());
  // Light dismiss where closedby="any" is not supported yet: a tap on the backdrop closes it.
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });
  addEventListener('appinstalled', renderNotify);

  // Installed, not yet asked: the button is the permission request itself (inside the tap).
  ask.addEventListener('click', () => {
    if (prefs.busy) return;
    status.textContent = '';
    enablePush(push.DEFAULT_EVENTS)
      .then((res) => {
        if (res.ok) status.textContent = 'Notiser är på.';
        else if (res.reason !== 'denied') status.textContent = 'Tillåt notiser för att få dem.';
        renderNotify();
      })
      .catch(() => (status.textContent = 'Kunde inte slå på notiser. Försök igen.'));
  });
  install.addEventListener('click', () => push.promptInstall().then(renderNotify));
  how.addEventListener('click', () => {
    dialog.close();
    const step = document.getElementById('home-app');
    step?.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
    document.getElementById('app-title')?.focus({ preventScroll: true });
  });

  sw.addEventListener('click', () => {
    if (prefs.busy) return;
    status.textContent = '';
    if (prefs.subscribed) {
      pushApi
        .disable()
        .then(() => {
          setPrefs(false, []);
          status.textContent = 'Notiser är avstängda.';
        })
        .catch(() => (status.textContent = 'Kunde inte stänga av. Försök igen.'));
      return;
    }
    enablePush(push.DEFAULT_EVENTS)
      .then((res) => {
        if (res.ok) status.textContent = 'Notiser är på.';
        else if (res.reason !== 'denied') status.textContent = 'Tillåt notiser för att få dem.';
        renderNotify();
      })
      .catch(() => (status.textContent = 'Kunde inte slå på notiser. Försök igen.'));
  });

  choices.addEventListener('change', () => {
    status.textContent = '';
    savePrefs(
      boxes.filter((b) => b.checked).map((b) => b.dataset.event),
      (ok, any) => (status.textContent = !ok ? 'Kunde inte spara. Försök igen.' : any ? 'Sparat.' : 'Notiser är avstängda.'),
    );
  });
}

/* ── Boot ──────────────────────────────────────────────────────────────── */

let previewSize = 'medium';

const front = createFront(document.getElementById('front'), {
  bells,
  nav: {
    step: (delta) => {
      const base = lastModel ? lastModel.listDate.date : data?.date;
      if (base) nav.step(delta, base);
    },
    today: () => nav.followLive(),
  },
});
prefs.listeners.add(front.paintBells);
// Whether this deployment carries the backend notifications need: a copy without one answers 501
// on /push/key, and Notiser then says so instead of failing on the first tap.
const pushReady = push.probeServer().then(() => renderNotify());
// Kommande follows the page's clock, so ?now= shows that day's fasts and countdowns.
const upcoming = createUpcoming(front.upcomingHost, {
  today: () => stockholmClock(nowMs()).date,
  from: timeTravel ? stockholmClock(nowMs()).date : null,
});
// The first time the installed app opens and the phone has not been asked yet, Notiser opens by
// itself at "Tillåt notiser" (Noor, 22 Dec: it should ask without hunting for the bells). The phone's
// own question needs a tap (iPhone allows it only inside one), so this is one tap away, not zero.
const ASK_KEY = 'hasten.prayer.askOffered';
function offerNotifyOnce() {
  if (notifyState() !== 'ask' || location.hash === '#paminnelser') return;
  try {
    if (localStorage.getItem(ASK_KEY) && !(qa && params.get('ask') === '1')) return;
    localStorage.setItem(ASK_KEY, '1');
  } catch {
    /* private mode: offered on this visit */
  }
  setTimeout(openNotify, 600);
}
if (installed()) {
  readPrefs()
    .then(() => pushReady)
    .then(() => {
      offerNotifyOnce();
      // A mosque change the server never heard of (offline at the time) is sent now.
      if (prefs.subscribed && pushApi.syncedSource() !== source) return pushApi.setSource(source);
      return null;
    })
    .catch(() => undefined);
}

/**
 * The toggle chose the city's other timetable: remember it on the device, then follow it everywhere: the
 * day and its ‹ › days, the cache, the links, the scripts and the push subscription.
 */
function changeSource(id, { undo = false } = {}) {
  if (id === source) return;
  const before = source;
  source = id;
  storeSource(id);
  // A ?source= in the address would win over the choice on the next load.
  if (params.has('source')) {
    params.delete('source');
    history.replaceState(history.state, '', `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`);
  }
  front.setSource(id);
  data = timeTravel ? null : readCache();
  controller.setData(data);
  nav.reset();
  if (data) paintAll();
  else front.setLoading();
  controller.refresh(true);
  for (const fn of sourceListeners) fn();
  if (prefs.subscribed) {
    pushApi.setSource(id).catch(() => undefined);
    if (undo) followToast.close();
    else followToast.open(id, before);
  }
  renderNotify();
}
front.setSource(source);
front.onSourceChange((id) => changeSource(id));
prefs.listeners.add(() => front.setFollowing(prefs.subscribed));

/**
 * The notifications follow the chosen timetable, so a switch while they are on says so, under the
 * toggle, with a way back: looking at the other mosque's times should never quietly move them.
 */
const followToast = (() => {
  const box = document.getElementById('follow-toast');
  const text = document.getElementById('follow-toast-text');
  const undo = document.getElementById('follow-toast-undo');
  let back = null;
  let timer = 0;
  const held = () => box.matches(':hover, :focus-within');
  const close = () => {
    clearTimeout(timer);
    if (box.dataset.open !== 'true') return;
    if (box.contains(document.activeElement)) document.querySelector('#fr-toggle input:checked')?.focus();
    box.dataset.open = 'false';
    undo.inert = true;
    text.textContent = '';
    back = null;
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (held() ? later() : close()), 6000);
  };
  undo.addEventListener('click', () => back && changeSource(back, { undo: true }));
  box.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  return {
    open(id, before) {
      back = before;
      text.textContent = `Notiserna följer nu ${sourceById(id).timetableOf} tidtabell.`;
      undo.inert = false;
      box.dataset.open = 'true';
      later();
    },
    close,
  };
})();

applyTheme();
applyMode();
placeholders();
document.body.dataset.ready = '';
wireCopy();
wireSnap();
wireInstall();
wireNotify();
// /#paminnelser (from the kalender page): open Notiser at the fasting and events reminders.
if (location.hash === '#paminnelser') {
  openNotify();
  requestAnimationFrame(() => document.getElementById('push-cal')?.scrollIntoView({ block: 'start' }));
}
wireTheme();
wirePreviewSize();
wirePlatform();
addEventListener('resize', () => {
  applyMode();
  invalidateGlow();
  if (data) paintAll();
});
// Web fonts can change the hero's height (and so the horizon's place): measure once they are in.
document.fonts?.ready.then(() => {
  invalidateGlow();
  if (data) paintAll();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (data) paintAll();
    controller.trigger('visibility');
  }
});
addEventListener('online', () => controller.trigger('online'));

// The service worker: offline start for the installed app, and push. Registered after load so it
// never competes with the first paint; a browser without service workers simply skips it.
if ('serviceWorker' in navigator && !timeTravel) {
  const register = () => push.registerServiceWorker().catch((err) => console.warn('Bönetider: service worker', err));
  if (document.readyState === 'complete') register();
  else addEventListener('load', register, { once: true });
}

if (initialDate) nav.show(initialDate);
const cached = timeTravel ? null : readCache();
if (cached) {
  data = cached;
  controller.setData(cached);
  paintAll();
}
controller.refresh(true);

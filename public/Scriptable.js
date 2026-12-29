// Bönetider · Göteborg — Scriptable-widget för iPhone.
// Hemskärmen: liten, mellan och stor. Låsskärmen: rad, cirkel och rektangel.
//
// Så här använder du den:
//  1. Installera Scriptable (gratis) från App Store.
//  2. Öppna Scriptable → + → klistra in hela den här filen → döp den till "Bönetider".
//  3. Tryck ▶ en gång för att kontrollera att den hämtar tiderna.
//  4. Hemskärmen (eller låsskärmen) → håll ned → + → Scriptable → välj storlek → lägg till.
//     Håll ned widgeten → Redigera widget → Script: "Bönetider".
//
// Den hämtar appens eget /api/prayer-times och sparar senaste svaret i telefonen. Nästa bön
// räknas fram i telefonen ur svarets exakta tidpunkter, så widgeten byter bön i rätt ögonblick
// även offline, och iOS ritar nedräkningen själv. Bakgrunden har himlens färg just nu, och
// kurvan är solens väg över Göteborg i dag med de fem bönerna där de infaller.

// Which mosque's timetable to follow. The page rewrites this one line in the copy it hands out
// (the mosque chosen on the page), so keep it on a single line in this exact form.
const SOURCE = 'sunnicentret';
// Sunnicentret is the default and never named in an address, so its cache file is the old one.
const QUERY = SOURCE === 'sunnicentret' ? '' : `?source=${encodeURIComponent(SOURCE)}`;
// The app's address. The page rewrites this one line in the copy it hands out, so a script
// downloaded from any deployment talks to that deployment. Keep it on a single line in this
// exact form.
const BASE = 'https://fajr.se';
const API = `${BASE}/api/prayer-times${QUERY}`;
const PAGE = `${BASE}${QUERY}`;
const CACHE_FILE = SOURCE === 'sunnicentret' ? 'bonetider-gbg.json' : `bonetider-gbg-${SOURCE}.json`;

// Tema: "mörkt", "ljus" eller "auto" (som telefonen). Sidan skriver in ditt val här när du kopierar.
// Theme when the Parameter field is empty. The page rewrites this one line in the copy it hands out
// (Mörkt / Ljust / Som telefonen), so keep it on a single line in this exact form.
const DEFAULT_THEME = 'mörkt';
// Widget parameter (overrides DEFAULT_THEME): "ljus" (or its old alias "gryning") = the light
// (dawn) palette, "auto" = follow the device appearance, "mörkt" (or "mörk") = dusk; empty or
// anything else = DEFAULT_THEME, which is dusk, the dark night-sky palette, unless the page set it.
const widgetParam = String((typeof config !== 'undefined' && config.widgetParameter) || '').trim().toLowerCase();
const THEME_WORDS = { ljus: 'light', gryning: 'light', auto: 'auto', 'mörkt': 'dark', 'mörk': 'dark' };
const themeMode = THEME_WORDS[widgetParam] ?? THEME_WORDS[DEFAULT_THEME] ?? 'dark';
const dark = themeMode === 'light' ? false : themeMode === 'auto' ? Device.isUsingDarkAppearance() : true;
const dyn = (light, darkHex) => new Color(dark ? darkHex : light);
const C = {
  ink: dyn('#1B2A4A', '#F7F4EE'),
  ink2: dyn('#4E616C', '#B9C5CE'),
  past: dyn('#8C96A8', '#7D879C'),
  gold: dyn('#8A6428', '#E0BD82'),
  goldFill: new Color(dark ? '#D8B173' : '#C49A5C'),
  goldSoft: new Color(dark ? '#D8B173' : '#C49A5C', dark ? 0.16 : 0.18),
  line: new Color(dark ? '#F5F0E6' : '#16223A', 0.13),
};

// Test hook: when a test harness puts an object here, the script records its model and decisions.
// On a phone globalThis.__BONETIDER_TEST__ is undefined, so this is inert.
const T =
  typeof globalThis !== 'undefined' && globalThis.__BONETIDER_TEST__ && typeof globalThis.__BONETIDER_TEST__ === 'object'
    ? globalThis.__BONETIDER_TEST__
    : null;

// The sky by phase: [top, horizon] in light and dark (the same palettes as the page).
const SKY = {
  night: [['#EFF1F6', '#DDE2EE'], ['#0B1226', '#15203D']],
  dawn: [['#F4F2F6', '#E4DCEC'], ['#101A36', '#24305A']],
  sunrise: [['#F8F3ED', '#F6DCC6'], ['#142040', '#3A3558']],
  low: [['#F9F5EC', '#F3E3C6'], ['#15233F', '#33344C']],
  day: [['#F8F6F0', '#DDE9EF'], ['#182C52', '#23426E']],
  sunset: [['#F8F1EC', '#F1D3C3'], ['#141D3A', '#3A2C4C']],
  dusk: [['#F2F0F5', '#DEDAEB'], ['#0F1832', '#1F2650']],
};

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);

// Redraw periods: every 15 minutes while the data is fresh; while offline the retry backs off
// (5, 10, 20, 40, then 60 minutes) so a phone without network does not ask too often.
const FRESH_PERIOD_MS = 15 * 60 * 1000;
const STALE_BASE_MS = 5 * 60 * 1000;
const STALE_MAX_MS = 60 * 60 * 1000;

function backoffMs(failures) {
  return Math.min(STALE_MAX_MS, STALE_BASE_MS * Math.pow(2, Math.max(0, failures - 1)));
}

/** A payload the widget can work from: every row has a dated instant, and `next.at` is one too. */
function isUsablePayload(p) {
  if (!p || !Array.isArray(p.rows) || !p.rows.length || !p.next) return false;
  if (typeof p.next.at !== 'string' || !Number.isFinite(Date.parse(p.next.at))) return false;
  return p.rows.every((r) => typeof r.at === 'string' && Number.isFinite(Date.parse(r.at)));
}

function readCache() {
  if (!fm.fileExists(cachePath)) return null;
  try {
    const raw = JSON.parse(fm.readString(cachePath));
    // Only the wrapper format is ours. A bare pre-redesign response (rows without `at`
    // instants) is ignored, so an old cache can never name an expired prayer as next.
    if (raw && typeof raw === 'object' && 'v' in raw && 'failures' in raw) {
      // An answer for another mosque's timetable is never shown as this one's.
      const ours = isUsablePayload(raw.data) && (raw.data.timetableSource ?? 'sunnicentret') === SOURCE;
      return { data: ours ? raw.data : null, failures: Math.max(0, Number(raw.failures) || 0) };
    }
  } catch (_) {
    /* faller igenom */
  }
  return null;
}

function writeCache(data, failures) {
  fm.writeString(cachePath, JSON.stringify({ v: 2, failures, data: data || null }));
}

async function loadData() {
  try {
    const req = new Request(API);
    req.timeoutInterval = 15;
    req.headers = { accept: 'application/json' };
    const json = await req.loadJSON();
    if (isUsablePayload(json)) {
      writeCache(json, 0);
      return { data: json, stale: false, failures: 0 };
    }
    throw new Error('ogiltigt svar');
  } catch (e) {
    const cached = readCache();
    const failures = (cached ? cached.failures : 0) + 1;
    const data = cached ? cached.data : null;
    writeCache(data, failures);
    return { data, stale: true, failures };
  }
}

/* ── Modellen ─────────────────────────────────────────────────────────── */

const toMinutes = (hhmm) => {
  const p = hhmm.split(':');
  return Number(p[0]) * 60 + Number(p[1]);
};

/** Klockan i Göteborg: datum ("2026-12-19") och minuter sedan midnatt. */
function stockholmClock(ms) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const p = {};
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** Minuten öst om UTC i Stockholm vid en tidpunkt (60 på vintern, 120 på sommaren). */
function stockholmOffsetMinutes(ms) {
  const name = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset' })
    .formatToParts(new Date(ms))
    .find((p) => p.type === 'timeZoneName').value;
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 60;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/** Tidpunkten (ms) för midnatt i Stockholm den dagen (ISO-datum "ÅÅÅÅ-MM-DD"). */
function stockholmMidnight(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const naive = Date.UTC(y, m - 1, d);
  const first = naive - stockholmOffsetMinutes(naive) * 60000;
  return naive - stockholmOffsetMinutes(first) * 60000;
}

function nextIsoDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Nästa bön, bönen som pågår (och dess iqamah), dagens lista och himlens fas – ur exakta tider. */
function buildModel(d, now) {
  const tag = (rows, day) =>
    (rows || [])
      .filter((r) => r.key !== 'sunrise' && r.at)
      .map((r) => Object.assign({}, r, { day, t: Date.parse(r.at) }))
      .filter((r) => Number.isFinite(r.t));
  const today = tag(d.rows, d.date);
  const tomorrow = d.tomorrow ? tag(d.tomorrow.rows, d.tomorrow.date) : [];
  const prev = d.previous ? tag([d.previous], 'previous') : [];
  const prayers = prev.concat(today, tomorrow).sort((a, b) => a.t - b.t);

  // Only dated instants count: when none lies ahead of `now` the widget shows the error card.
  const next = prayers.find((r) => r.t > now) || null;
  const current = prayers.filter((r) => r.t <= now).pop() || null;
  const iqamahAt = current && current.iqamahAt ? Date.parse(current.iqamahAt) : 0;

  const clock = stockholmClock(now);
  const showTomorrow = d.tomorrow && (clock.date === d.tomorrow.date || (next && next.day === d.tomorrow.date));
  const list = showTomorrow ? d.tomorrow.rows : d.rows;
  const listDay = showTomorrow ? d.tomorrow : d;
  const lastThirdBegins = listDay && listDay.night && listDay.night.lastThirdBegins ? listDay.night.lastThirdBegins : null;
  // Sky and footer follow the list day, so after midnight (offline) they never show the old day.
  const sun = listDay && listDay.sun && Array.isArray(listDay.sun.altitudes) ? listDay.sun : null;
  const hijri = listDay && listDay.hijri ? listDay.hijri : null;

  const alts = sun ? sun.altitudes : [];
  const step = (sun && sun.stepMinutes) || 15;
  const onSunDay = clock.date === listDay.date;
  const altAt = (min) => {
    if (!alts.length) return null;
    const i = Math.min(alts.length - 2, Math.max(0, Math.floor(min / step)));
    return alts[i] + (alts[i + 1] - alts[i]) * ((min - i * step) / step);
  };
  const alt = onSunDay ? altAt(clock.minutes) : null;
  const morning = clock.minutes < alts.indexOf(Math.max.apply(null, alts)) * step;
  let phase = 'day';
  if (alt == null) phase = clock.minutes < 300 || clock.minutes > 1260 ? 'night' : 'day';
  else if (alt >= 12) phase = 'day';
  else if (alt >= 3) phase = 'low';
  else if (alt >= -4) phase = morning ? 'sunrise' : 'sunset';
  else if (alt >= -12) phase = morning ? 'dawn' : 'dusk';
  else phase = 'night';

  return {
    next,
    current,
    iqamahPending: current && now < iqamahAt ? current : null,
    iqamahAt,
    list,
    listDay,
    sun,
    hijri,
    listDate: listDay.date,
    listIsTomorrow: Boolean(showTomorrow && clock.date === d.date),
    nextIsTomorrow: Boolean(next && next.day !== d.date && clock.date === d.date),
    lastThirdBegins,
    midnightAt: stockholmMidnight(nextIsoDate(clock.date)),
    clock,
    onSunDay,
    alt,
    altAt,
    phase,
  };
}

/* ── Ritning ──────────────────────────────────────────────────────────── */

function skyGradient(phase) {
  const pair = SKY[phase] || SKY.day;
  const g = new LinearGradient();
  g.colors = [dyn(pair[0][0], pair[1][0]), dyn(pair[0][1], pair[1][1])];
  g.locations = [0.25, 1];
  g.startPoint = new Point(0.5, 0);
  g.endPoint = new Point(0.5, 1);
  return g;
}

/** Solens väg i dag: kurvan, horisonten, bönerna som punkter och solen just nu. */
function skyImage(m, width, height, opts) {
  const o = opts || {};
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const alts = (m.sun && m.sun.altitudes) || [];
  const step = (m.sun && m.sun.stepMinutes) || 15;
  if (!alts.length) return ctx.getImage();
  const top = 58;
  const pad = o.pad || 6;
  const xOf = (min) => (min / 1440) * width;
  const yOf = (a) => pad + ((top - Math.max(-top, Math.min(top, a))) / (2 * top)) * (height - 2 * pad);
  const ink = new Color(dark ? '#F7F4EE' : '#1B2A4A', dark ? 0.75 : 0.65);
  const faint = new Color(dark ? '#F7F4EE' : '#1B2A4A', dark ? 0.28 : 0.25);

  // Horizon
  const horizon = new Path();
  horizon.move(new Point(0, yOf(0)));
  horizon.addLine(new Point(width, yOf(0)));
  ctx.addPath(horizon);
  ctx.setStrokeColor(faint);
  ctx.setLineWidth(1);
  ctx.strokePath();

  // The path: past solid, ahead faint, above the horizon gold.
  const nowMin = m.onSunDay ? m.clock.minutes : 1440;
  const segment = (from, to, color, width2, aboveOnly) => {
    let open = false;
    const p = new Path();
    for (let i = 0; i < alts.length; i++) {
      const min = i * step;
      if (min < from || min > to || (aboveOnly && alts[i] < 0)) {
        if (open) {
          ctx.addPath(p);
          ctx.setStrokeColor(color);
          ctx.setLineWidth(width2);
          ctx.strokePath();
        }
        open = false;
        continue;
      }
      const pt = new Point(xOf(min), yOf(alts[i]));
      if (!open) {
        p.move(pt);
        open = true;
      } else p.addLine(pt);
    }
    if (open) {
      ctx.addPath(p);
      ctx.setStrokeColor(color);
      ctx.setLineWidth(width2);
      ctx.strokePath();
    }
  };
  segment(nowMin, 1440, faint, 1.25, false);
  segment(0, nowMin, ink, 1.5, false);
  segment(0, 1440, C.goldFill, 2, true);

  // The prayers on the path
  const listRows = (m.listDay && m.listDay.rows) || [];
  for (const r of listRows) {
    if (r.key === 'sunrise') continue;
    const min = toMinutes(r.begins);
    const a = m.altAt(min);
    if (a == null) continue;
    // nosemgrep: ajinabraham.njsscan.generic.logic_bypass.node_logic_bypass -- compares prayer names, not credentials
    const isNext = m.next && m.next.key === r.key && m.next.day === m.listDay.date;
    const past = r.at && Date.parse(r.at) <= Date.now();
    const rad = isNext ? 4.5 : 3;
    const rect = new Rect(xOf(min) - rad, yOf(a) - rad, rad * 2, rad * 2);
    ctx.setFillColor(isNext ? C.goldFill : past ? ink : new Color(dark ? '#16223F' : '#FCFBF7'));
    ctx.fillEllipse(rect);
    if (!isNext && !past) {
      ctx.setStrokeColor(faint);
      ctx.setLineWidth(1.2);
      ctx.strokeEllipse(rect);
    }
  }

  // The sun now
  if (m.onSunDay && m.alt != null) {
    const x = xOf(m.clock.minutes);
    const y = yOf(m.alt);
    if (m.alt >= 0) {
      ctx.setFillColor(new Color('#F0C878', 0.3));
      ctx.fillEllipse(new Rect(x - 9, y - 9, 18, 18));
      ctx.setFillColor(new Color('#F0C878'));
      ctx.fillEllipse(new Rect(x - 5.5, y - 5.5, 11, 11));
    } else {
      ctx.setFillColor(new Color(dark ? '#16223F' : '#FCFBF7'));
      ctx.fillEllipse(new Rect(x - 4.5, y - 4.5, 9, 9));
      ctx.setStrokeColor(ink);
      ctx.setLineWidth(1.5);
      ctx.strokeEllipse(new Rect(x - 4.5, y - 4.5, 9, 9));
    }
  }
  return ctx.getImage();
}

/* ── Byggstenar ───────────────────────────────────────────────────────── */

const serif = (size) => new Font('Georgia-Bold', size);
const sans = (size, weight) =>
  weight === 'bold' ? Font.boldSystemFont(size) : weight === 'semibold' ? Font.semiboldSystemFont(size) : Font.mediumSystemFont(size);

function text(parent, string, font, color, opts) {
  const t = parent.addText(string);
  t.font = font;
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = (opts && opts.scale) || 0.7;
  if (opts && opts.right) t.rightAlignText();
  return t;
}

function eyebrow(m) {
  if (m.iqamahPending) return `${m.iqamahPending.label} · Iqamah ${m.iqamahPending.iqamah}`;
  return m.nextIsTomorrow ? 'NÄSTA BÖN · I MORGON' : 'NÄSTA BÖN';
}

function countdown(parent, next, size, right) {
  const t = parent.addDate(new Date(next.at));
  t.applyRelativeStyle();
  t.font = sans(size, 'semibold');
  t.textColor = C.ink2;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  if (right) t.rightAlignText();
  return t;
}

function nameRow(parent, next, size) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.bottomAlignContent();
  row.spacing = 6;
  text(row, next.label, serif(size), C.ink);
  return row;
}

// The large list: the Iqamah column is wide, so the gap between a name and its times is shared
// out instead of one long blank, and every row sits on a hairline.
const IQAMAH_COL = 96;

function hairline(parent) {
  const rule = parent.addStack();
  rule.layoutHorizontally();
  rule.size = new Size(0, 1);
  rule.backgroundColor = C.line;
  rule.addSpacer();
}

function listRow(parent, r, m, withIqamah, size) {
  const muted = r.key === 'sunrise' || r.key === 'third';
  const isNext = m.next && r.key === m.next.key && r.at === m.next.at;
  const past = r.at && Date.parse(r.at) <= Date.now() && !isNext;
  const line = parent.addStack();
  line.layoutHorizontally();
  line.centerAlignContent();
  line.setPadding(1, 8, 1, 8);
  if (isNext) {
    line.backgroundColor = C.goldSoft;
    line.cornerRadius = 8;
  }
  const color = isNext ? C.ink : past ? C.past : muted ? C.ink2 : C.ink;
  const fs = muted ? size - 1.5 : size;
  text(line, r.label, muted ? Font.regularSystemFont(fs) : serif(fs), color);
  line.addSpacer();
  text(line, r.begins, sans(fs, muted ? 'medium' : 'semibold'), isNext ? C.gold : color, { right: true });
  if (withIqamah) {
    const iqStack = line.addStack();
    iqStack.size = new Size(IQAMAH_COL, 0);
    iqStack.addSpacer();
    text(iqStack, r.iqamah || '', sans(fs - 1), past ? C.past : C.ink2, { right: true });
  }
  return line;
}

/* ── Storlekar ────────────────────────────────────────────────────────── */

function buildSmall(w, d, m) {
  w.setPadding(14, 15, 0, 15);
  const next = m.next;
  text(w, eyebrow(m), sans(9, 'bold'), C.gold, { scale: 0.6 });
  w.addSpacer(2);
  nameRow(w, next, 21);
  text(w, next.begins, sans(36, 'semibold'), C.ink, { scale: 0.8 });
  countdown(w, next, 12);
  w.addSpacer();
  const img = w.addImage(skyImage(m, 170, 40, { pad: 3 }));
  img.imageSize = new Size(170, 40);
  img.centerAlignImage();
}

function buildMedium(w, d, m) {
  w.setPadding(13, 16, 0, 14);
  const top = w.addStack();
  top.layoutHorizontally();
  top.spacing = 14;
  const left = top.addStack();
  left.layoutVertically();
  left.spacing = 1;
  const next = m.next;
  text(left, eyebrow(m), sans(9, 'bold'), C.gold, { scale: 0.6 });
  nameRow(left, next, 20);
  text(left, next.begins, sans(34, 'semibold'), C.ink, { scale: 0.8 });
  countdown(left, next, 12);
  top.addSpacer();
  const right = top.addStack();
  right.layoutVertically();
  right.size = new Size(160, 0);
  right.spacing = 0;
  for (const r of m.list) {
    if (r.key === 'sunrise') continue;
    if (T) T.rows.push({ kind: 'prayer', key: r.key });
    listRow(right, r, m, false, 13);
  }
  w.addSpacer();
  const img = w.addImage(skyImage(m, 360, 30, { pad: 2 }));
  img.imageSize = new Size(360, 30);
  img.centerAlignImage();
}

function buildLarge(w, d, m) {
  w.setPadding(15, 16, 13, 16);
  const head = w.addStack();
  head.layoutHorizontally();
  text(head, 'GÖTEBORG', sans(10, 'bold'), C.ink2);
  head.addSpacer();
  const day = m.listIsTomorrow ? `I morgon · ${d.tomorrow.shortDate}` : m.clock.date === (d.tomorrow && d.tomorrow.date) ? d.tomorrow.shortDate : d.shortDate;
  text(head, day, sans(11, 'semibold'), C.ink2);
  w.addSpacer(6);

  const next = m.next;
  text(w, eyebrow(m), sans(10, 'bold'), C.gold);
  const hero = w.addStack();
  hero.layoutHorizontally();
  hero.bottomAlignContent();
  const l = hero.addStack();
  l.layoutVertically();
  nameRow(l, next, 28);
  text(l, `Iqamah ${next.iqamah}`, sans(12, 'medium'), C.ink2);
  hero.addSpacer();
  const r = hero.addStack();
  r.layoutVertically();
  const time = text(r, next.begins, sans(36, 'semibold'), C.ink, { right: true });
  time.rightAlignText();
  countdown(r, next, 13, true);

  w.addSpacer(6);
  const img = w.addImage(skyImage(m, 360, 74, { pad: 5 }));
  img.imageSize = new Size(360, 74);
  img.centerAlignImage();
  w.addSpacer(6);

  const cols = w.addStack();
  cols.layoutHorizontally();
  cols.setPadding(0, 8, 2, 8);
  text(cols, m.listIsTomorrow ? 'I MORGON' : 'I DAG', sans(9, 'bold'), C.ink2);
  cols.addSpacer();
  text(cols, 'BÖRJAR', sans(9, 'bold'), C.ink2);
  const iq = cols.addStack();
  iq.size = new Size(IQAMAH_COL, 0);
  iq.addSpacer();
  text(iq, 'IQAMAH', sans(9, 'bold'), C.ink2);
  if (m.lastThirdBegins) {
    if (T) T.rows.push({ kind: 'third', begins: m.lastThirdBegins });
    listRow(w, { key: 'third', label: 'Sista tredjedelen', begins: m.lastThirdBegins, iqamah: null, at: null }, m, true, 15);
  }
  for (const row of m.list) {
    if (T) T.rows.push({ kind: 'prayer', key: row.key });
    hairline(w);
    listRow(w, row, m, true, 15);
  }
  w.addSpacer();
  if (m.hijri || m.sun) {
    const foot = w.addStack();
    foot.layoutHorizontally();
    if (m.hijri) text(foot, m.hijri, sans(10, 'medium'), C.ink2);
    if (m.hijri && m.sun) foot.addSpacer();
    if (m.sun) {
      const mins = toMinutes(m.sun.set) - toMinutes(m.sun.rise);
      text(foot, `${Math.floor(mins / 60)} tim ${mins % 60} min dagsljus`, sans(10, 'medium'), C.ink2);
    }
  }
}

/* Låsskärmen: iOS färgar själv, så bara text och form. */
function buildInline(w, m) {
  const t = w.addText(`${m.next.label} ${m.next.begins}`);
  t.font = Font.semiboldSystemFont(14);
}

function buildCircular(w, m) {
  w.addAccessoryWidgetBackground = true;
  const s = w.addStack();
  s.layoutVertically();
  s.centerAlignContent();
  const a = text(s, m.next.label, Font.semiboldSystemFont(11), Color.white(), { scale: 0.6 });
  a.centerAlignText();
  const b = text(s, m.next.begins, Font.boldSystemFont(15), Color.white(), { scale: 0.6 });
  b.centerAlignText();
}

function buildRectangular(w, m) {
  const head = w.addStack();
  head.layoutHorizontally();
  text(head, `${m.next.label} ${m.next.begins}`, Font.boldSystemFont(15), Color.white());
  const c = w.addDate(new Date(m.next.at));
  c.applyRelativeStyle();
  c.font = Font.mediumSystemFont(13);
  text(w, m.iqamahPending ? eyebrow(m) : `Iqamah ${m.next.iqamah}`, Font.regularSystemFont(12), Color.white(), { scale: 0.7 });
}

/* Utan tider: samma korta rader för låsskärmen, bara befintliga ord. */
function buildUnavailableInline(w) {
  const t = w.addText('Bönetider --:--');
  t.font = Font.semiboldSystemFont(14);
}

function buildUnavailableCircular(w) {
  w.addAccessoryWidgetBackground = true;
  const s = w.addStack();
  s.layoutVertically();
  s.centerAlignContent();
  const a = text(s, 'Bönetider', Font.semiboldSystemFont(11), Color.white(), { scale: 0.6 });
  a.centerAlignText();
  const b = text(s, '--:--', Font.boldSystemFont(15), Color.white(), { scale: 0.6 });
  b.centerAlignText();
}

function buildUnavailableRectangular(w) {
  text(w, 'Bönetider', Font.boldSystemFont(15), Color.white());
  text(w, '--:--', Font.regularSystemFont(12), Color.white(), { scale: 0.7 });
}

/* ── Kör ──────────────────────────────────────────────────────────────── */

const { data, stale, failures } = await loadData();
const widget = new ListWidget();
widget.url = PAGE;
const family = config.widgetFamily || 'medium';
const now = Date.now();
const model = data ? buildModel(data, now) : null;
if (T) T.rows = [];
let renderer = 'error';

if (!model || !model.next) {
  if (family === 'accessoryCircular') {
    renderer = 'error-circular';
    buildUnavailableCircular(widget);
  } else if (family === 'accessoryRectangular') {
    renderer = 'error-rectangular';
    buildUnavailableRectangular(widget);
  } else if (family.startsWith('accessory')) {
    renderer = 'error-inline';
    buildUnavailableInline(widget);
  } else {
    renderer = 'error';
    widget.backgroundGradient = skyGradient('day');
    widget.setPadding(14, 15, 14, 15);
    text(widget, 'Bönetider', serif(16), C.ink);
    const msg = widget.addText('Kunde inte hämta tiderna. Öppna Scriptable och kör skriptet igen.');
    msg.font = Font.regularSystemFont(12);
    msg.textColor = C.ink2;
  }
  // Retry on the same bounded backoff as the offline state: 5, 10, 20, 40, then 60 minutes.
  widget.refreshAfterDate = new Date(now + (stale ? backoffMs(failures) : FRESH_PERIOD_MS));
} else {
  if (!family.startsWith('accessory')) widget.backgroundGradient = skyGradient(model.phase);
  if (family === 'small') {
    renderer = 'small';
    buildSmall(widget, data, model);
  } else if (family === 'large' || family === 'extraLarge') {
    renderer = 'large';
    buildLarge(widget, data, model);
  } else if (family === 'accessoryInline') {
    renderer = 'inline';
    buildInline(widget, model);
  } else if (family === 'accessoryCircular') {
    renderer = 'circular';
    buildCircular(widget, model);
  } else if (family === 'accessoryRectangular') {
    renderer = 'rectangular';
    buildRectangular(widget, model);
  } else {
    renderer = 'medium';
    buildMedium(widget, data, model);
  }

  // Draw again just after the next change (a prayer begins, its iqamah), just after Stockholm
  // midnight (so the new day is fetched), and periodically for the sun: every 15 minutes while
  // the data is fresh, backing off while offline.
  const periodic = stale ? backoffMs(failures) : FRESH_PERIOD_MS;
  const changes = [model.next.t + 5000, model.iqamahPending ? model.iqamahAt + 5000 : 0, model.midnightAt + 5000].filter(
    (t) => t > now
  );
  widget.refreshAfterDate = new Date(Math.min(now + periodic, ...changes));
}

if (T) {
  T.family = family;
  T.theme = { parameter: widgetParam, mode: dark ? 'dark' : 'light' };
  T.stale = stale;
  T.failures = failures;
  T.error = renderer.startsWith('error');
  T.renderer = renderer;
  T.refreshAt = widget.refreshAfterDate ? widget.refreshAfterDate.getTime() : null;
  T.model = model
    ? {
        next: model.next ? { key: model.next.key, at: model.next.at, t: model.next.t, day: model.next.day } : null,
        current: model.current ? { key: model.current.key, at: model.current.at, t: model.current.t } : null,
        iqamahPending: model.iqamahPending
          ? { key: model.iqamahPending.key, iqamah: model.iqamahPending.iqamah, iqamahAt: model.iqamahAt }
          : null,
        iqamahAt: model.iqamahAt,
        listKeys: (model.list || []).map((r) => r.key),
        listDate: model.listDate,
        listIsTomorrow: model.listIsTomorrow,
        nextIsTomorrow: model.nextIsTomorrow,
        lastThirdBegins: model.lastThirdBegins,
        midnightAt: model.midnightAt,
        phase: model.phase,
        clock: model.clock,
        onSunDay: model.onSunDay,
        alt: model.alt,
      }
    : null;
  T.meta = model
    ? {
        hijri: model.hijri,
        sun: model.sun ? { rise: model.sun.rise, set: model.sun.set } : null,
      }
    : null;
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (family === 'large') {
  await widget.presentLarge();
} else if (family === 'small') {
  await widget.presentSmall();
} else {
  await widget.presentMedium();
}
Script.complete();

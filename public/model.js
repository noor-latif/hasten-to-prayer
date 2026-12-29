/**
 * Bönetider · Göteborg — the pure model, the data controller and the day navigator.
 *
 * No DOM and no globals: widget.js imports this in the browser, and the node behaviour tests
 * import it directly. Everything is derived from the API's dated instants (`at`, ISO with the
 * Stockholm offset), so the next prayer, the countdown, the ring and the sky stay right across
 * midnight and the daylight-saving switches without a new request.
 */

import { isSourceId } from './sources.js';

export const API = '/api/prayer-times';
export const CACHE_KEY = 'hasten.prayer.v4';
export const THEME_KEY = 'hasten_prayer_theme';
export const REFETCH_MS = 30 * 60 * 1000;
export const RETRY_MIN_MS = 30 * 1000;
export const RETRY_MAX_MS = 10 * 60 * 1000;
/** The chart's vertical range in degrees of sun altitude: the same scale all year. */
export const ALT_TOP = 58;
export const ALT_BOTTOM = -58;
export const THIRD_KEY = 'lastThird';
export const THIRD_LABEL = 'Sista tredjedelen';
export const UNAVAILABLE_TEXT = 'Kunde inte hämta tiderna. Försöker igen …';

/* ── Dates and time in Göteborg ────────────────────────────────────────── */

const stockholmParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** The Stockholm civil date ("2026-12-19") and wall-clock minutes for an instant. */
export function stockholmClock(ms) {
  const p = Object.fromEntries(stockholmParts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute) + Number(p.second) / 60,
  };
}

export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

const WEEKDAYS_SV = ['Söndag', 'Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag'];
const MONTHS_SV = [
  'januari',
  'februari',
  'mars',
  'april',
  'maj',
  'juni',
  'juli',
  'augusti',
  'september',
  'oktober',
  'november',
  'december',
];

/** "Lördag 19 december". */
export function fullDateSv(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WEEKDAYS_SV[dt.getUTCDay()]} ${d} ${MONTHS_SV[m - 1]}`;
}

/** True for a real calendar date in YYYY-MM-DD form. */
export function isValidIsoDate(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addIsoDays(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

/** True for a month in YYYY-MM form. */
export function isValidIsoMonth(month) {
  return typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

/** The month of an ISO date or month: "2026-12-19" → "2026-12". */
export function monthOfIso(iso) {
  return iso.slice(0, 7);
}

/** Shifts a YYYY-MM month by whole months, across year boundaries. */
export function shiftIsoMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** "december 2026". */
export function monthLabelSv(month) {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS_SV[m - 1]} ${y}`;
}

/**
 * `?now=<ISO instant with offset>`: the instant the widget's clock starts from. Returns epoch ms,
 * or null when the value is missing or not a real instant with an explicit offset.
 */
export function parseNowParam(raw) {
  if (typeof raw !== 'string') return null;
  // URLSearchParams turns an unencoded "+01:00" into " 01:00".
  const s = raw.trim().replace(/ (\d{2}:\d{2})$/, '+$1');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(s)) return null;
  if (!isValidIsoDate(s.slice(0, 10))) return null;
  const [hh, mm] = s.slice(11, 16).split(':').map(Number);
  if (hh > 23 || mm > 59) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** `dawn` (light) or `dusk` (dark); `?theme=light|dark` overrides without being stored. */
export function resolveTheme(queryTheme, storedTheme) {
  if (queryTheme === 'light') return 'dawn';
  if (queryTheme === 'dark') return 'dusk';
  return storedTheme === 'dawn' || storedTheme === 'dusk' ? storedTheme : 'dusk';
}

/* ── The model ─────────────────────────────────────────────────────────── */

/**
 * Everything the widgets show at one instant: which day's list, the next prayer and the
 * countdown, the prayer whose time it is (and its Iqamah window), the ring's progress, the
 * last third's band and where the sun is. When no future instant is left, `unavailable` is true
 * and `next` is null.
 */
export function buildModel(d, now) {
  const clock = stockholmClock(now);
  const withTimes = (rows, day) =>
    rows.map((r) => ({ ...r, day, t: Date.parse(r.at), iq: r.iqamahAt ? Date.parse(r.iqamahAt) : null }));
  const today = withTimes(d.rows, d.date);
  const tomorrow = d.tomorrow ? withTimes(d.tomorrow.rows, d.tomorrow.date) : [];
  // The answer's `previous` is yesterday's Isha before Fajr, else one of today's own rows: keep it
  // only in the first case, or a clock behind the server's (?now=) would find the row twice.
  const prev = d.previous && !d.rows.some((r) => r.at === d.previous.at) ? withTimes([d.previous], 'previous') : [];
  const prayers = [...prev, ...today, ...tomorrow].filter((r) => r.key !== 'sunrise').sort((a, b) => a.t - b.t);

  const next = prayers.find((r) => r.t > now) ?? null;
  const current = [...prayers].reverse().find((r) => r.t <= now) ?? null;
  const iqamahPending = current && current.iq && now < current.iq ? current : null;

  // The list shows today until Isha has begun; after that, tomorrow (what you plan for next).
  const showTomorrow = clock.date === d.tomorrow?.date || (next && next.day === d.tomorrow?.date && clock.date === d.date);
  const useTomorrow = Boolean(showTomorrow && tomorrow.length);
  const listRows = useTomorrow ? tomorrow : today;
  const listDate = useTomorrow && d.tomorrow ? d.tomorrow : d;
  const isTomorrowList = Boolean(showTomorrow && clock.date === d.date);
  const listNight = (useTomorrow ? d.tomorrow?.night : d.night) ?? null;
  // The list day's own Hijri date and sun (tomorrow carries both), so the footer and day card
  // never mix tomorrow's schedule with today's metadata.
  const listHijri = (useTomorrow ? d.tomorrow?.hijri : d.hijri) ?? d.hijri ?? '';
  const listSun = (useTomorrow ? d.tomorrow?.sun : d.sun) ?? d.sun ?? null;
  // Sista tredjedelen is "current" while now is inside it: from its start to the list day's Fajr.
  const thirdStart = listNight?.lastThird ? Date.parse(listNight.lastThird) : null;
  const thirdEnd = listNight?.end ? Date.parse(listNight.end) : null;
  const inLastThird = thirdStart != null && thirdEnd != null && now >= thirdStart && now < thirdEnd;

  // Sun: altitude now, by interpolating the day's samples (only meaningful on the data's own date).
  const alts = d.sun?.altitudes ?? [];
  const step = d.sun?.stepMinutes ?? 15;
  const onSunDay = clock.date === d.date;
  const altitudeAt = (min) => {
    if (!alts.length) return null;
    const i = Math.min(alts.length - 2, Math.max(0, Math.floor(min / step)));
    const f = (min - i * step) / step;
    return alts[i] + (alts[i + 1] - alts[i]) * f;
  };
  const sunAlt = onSunDay ? altitudeAt(clock.minutes) : null;
  const noonIndex = alts.indexOf(Math.max(...alts));
  const morning = clock.minutes < noonIndex * step;

  // The ring: elapsed share of the span from the previous prayer's Börjar to the next one's.
  const ringFraction =
    next && current && next.t > current.t ? Math.max(0, Math.min(1, (now - current.t) / (next.t - current.t))) : 0;

  return {
    now,
    clock,
    next,
    current,
    iqamahPending,
    remaining: next ? Math.max(0, Math.round((next.t - now) / 1000)) : null,
    ringFraction,
    listRows,
    listDate,
    isTomorrowList,
    listNight,
    listHijri,
    listSun,
    inLastThird,
    schedule: scheduleRows(listRows, listNight),
    band: bandOf(listNight),
    sunAlt,
    phase: phaseOf(sunAlt, morning, clock.minutes),
    onSunDay,
    altitudeAt,
    unavailable: !next,
  };
}

/** The sky's mood from the sun's altitude: the palette the widget wears. */
export function phaseOf(alt, morning, minutes) {
  if (alt == null) return minutes < 300 || minutes > 1260 ? 'night' : 'day';
  if (alt >= 12) return 'day';
  if (alt >= 3) return 'low';
  if (alt >= -4) return morning ? 'sunrise' : 'sunset';
  if (alt >= -12) return morning ? 'dawn' : 'dusk';
  return 'night';
}

/** The list rows with "Sista tredjedelen" first, from the night that ends at the list day's Fajr. */
export function scheduleRows(rows, night) {
  const third = night?.lastThirdBegins
    ? [
        {
          key: THIRD_KEY,
          label: THIRD_LABEL,
          begins: night.lastThirdBegins,
          iqamah: null,
          t: night.lastThird ? Date.parse(night.lastThird) : null,
        },
      ]
    : [];
  return [...third, ...rows];
}

/**
 * The last third on the 24-hour sun curve: from the start of the last third to Fajr, in minutes
 * of Stockholm wall-clock time (the curve's x axis), clamped to the day.
 */
export function bandOf(night) {
  if (!night?.lastThird || !night?.end) return null;
  const from = toMinutes(night.lastThird.slice(11, 16));
  let to = toMinutes(night.end.slice(11, 16));
  if (to <= from) to += 1440;
  const f = Math.max(0, from);
  const t = Math.min(1440, to);
  return t > f ? { from: f, to: t } : null;
}

/**
 * What the day card shows: the live list day (following the model) or an explicitly viewed day.
 * A viewed day is static: no next/current/past states and no countdown. `todayIso` is the
 * Stockholm civil date, used to tell whether a viewed day is today. `isToday` is true only when
 * the card's day is the current civil date (the live list is tomorrow after Isha).
 */
export function dayView(data, model, todayIso) {
  if (!model) {
    const isToday = todayIso != null && data.date === todayIso;
    return {
      live: false,
      date: data.date,
      dateLabel: fullDateSv(data.date),
      // Static: no live instants, so nothing can count down or mark past/next.
      rows: scheduleRows(data.rows, data.night ?? null).map(({ t: _t, ...row }) => row),
      hijri: data.hijri ?? '',
      sun: data.sun ?? null,
      isToday,
      daylight: dayCardDaylight(data.sun, isToday),
      title: 'Dagens böner',
    };
  }
  const isToday = model.listDate.date === model.clock.date;
  return {
    live: true,
    date: model.listDate.date,
    dateLabel: fullDateSv(model.listDate.date),
    rows: model.schedule,
    hijri: model.listHijri ?? '',
    sun: model.listSun,
    isToday,
    daylight: dayCardDaylight(model.listSun, isToday),
    title: model.isTomorrowList ? 'I morgon' : 'I dag',
  };
}

/**
 * What card 2 shows for the day navigator's snapshot. A viewed day is static unless its date is
 * the live list day: then the card follows live again, so "Idag" stays hidden after stepping away
 * and back (and after the midnight rollover moves the live list day).
 */
export function dayCardView(data, model, snap) {
  const liveDate = model.listDate.date;
  if (snap?.viewDate != null && snap.viewed && snap.viewed.date !== liveDate) {
    return { view: dayView(snap.viewed, null, model.clock.date), live: false };
  }
  return { view: dayView(data, model, model.clock.date), live: true };
}

/* ── Formatting ────────────────────────────────────────────────────────── */

/**
 * The countdown as parts: [{ n: '2', u: 'tim' }, { n: '14', u: 'min' }], or the live
 * minutes:seconds under ten minutes. Minutes round up, so the count agrees with the clock
 * (12:31 → 13:19 is 48 min, as you would subtract it).
 */
export function countdownParts(seconds) {
  if (seconds < 600) {
    const m = Math.floor(seconds / 60);
    const s = String(seconds % 60).padStart(2, '0');
    return { live: true, parts: [{ n: `${m}:${s}`, u: '' }], text: `${m} min ${Number(s)} s` };
  }
  const total = Math.ceil(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const parts = [];
  if (h) parts.push({ n: String(h), u: 'tim' });
  if (m || !h) parts.push({ n: String(m), u: 'min' });
  return { live: false, parts, text: parts.map((p) => `${p.n} ${p.u}`).join(' ') };
}

export const shortMinutes = (seconds) => (seconds < 60 ? 'under 1 min' : `${Math.ceil(seconds / 60)} min`);

/** Minutes of daylight between astronomical sunrise and sunset, or null without sun data. */
export function daylightMinutes(sun) {
  if (!sun?.rise || !sun?.set) return null;
  return toMinutes(sun.set) - toMinutes(sun.rise);
}

/** "6 tim 12 min", or "" without sun data. */
export function daylightDuration(sun) {
  const minutes = daylightMinutes(sun);
  if (minutes == null) return '';
  return `${Math.floor(minutes / 60)} tim ${minutes % 60} min`;
}

/** The top card's footer line: "6 tim 12 min dagsljus". */
export function daylightText(sun) {
  const duration = daylightDuration(sun);
  return duration ? `${duration} dagsljus` : '';
}

/** The day card's footer line: "Dagsljus idag: 6 tim 12 min" on today, else "Dagsljus: 6 tim 12 min". */
export function dayCardDaylight(sun, isToday) {
  const duration = daylightDuration(sun);
  return duration ? `${isToday ? 'Dagsljus idag' : 'Dagsljus'}: ${duration}` : '';
}

/** Where an altitude sits on the chart's 120-unit viewBox height. */
export const yOf = (alt) => ((ALT_TOP - Math.max(ALT_BOTTOM, Math.min(ALT_TOP, alt))) / (ALT_TOP - ALT_BOTTOM)) * 120;

/* ── The refresh / retry controller ────────────────────────────────────── */

/**
 * One request at a time, one retry timer, one backoff (30 s doubling to 10 min).
 *
 * - `lastAttempt` is when the last request started or failed; `lastSuccess` when data last
 *   arrived. Freshness (30 min) is measured from `lastSuccess`.
 * - On success the retry timer is cancelled and the backoff resets.
 * - On failure a single timer is armed for the current backoff, which then doubles.
 * - `trigger(reason)` is for automatic triggers: `dateChange`, `exhaustion`, `visibility` and
 *   `online`. While a retry is pending they do nothing (one chain only), except `online`, which
 *   tries at once and replaces the pending timer. The widget only calls the triggers from its
 *   minute ticks, so a successful answer that still leaves the date mismatched (time travel)
 *   is retried at most once a minute.
 */
export function createController({
  fetchJson,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  onData = (_data) => {},
  onError = (_err) => {},
  refetchMs = REFETCH_MS,
  retryMinMs = RETRY_MIN_MS,
  retryMaxMs = RETRY_MAX_MS,
}) {
  let data = null;
  let lastAttempt = 0;
  let lastSuccess = 0;
  let retryMs = retryMinMs;
  let retryTimer = null;
  let inflight = null;
  let fetches = 0;

  function clearRetry() {
    if (retryTimer != null) {
      clearTimer(retryTimer);
      retryTimer = null;
    }
  }

  function refresh(force = false) {
    if (inflight) return inflight;
    const t = now();
    if (!force && data && t - lastSuccess < refetchMs) return null;
    if (!force && retryTimer != null) return null;
    clearRetry();
    lastAttempt = t;
    inflight = (async () => {
      fetches++;
      try {
        const fresh = await fetchJson();
        data = fresh;
        const done = now();
        lastAttempt = done;
        lastSuccess = done;
        retryMs = retryMinMs;
        clearRetry();
        onData?.(fresh);
        return fresh;
      } catch (err) {
        lastAttempt = now();
        clearRetry();
        const wait = retryMs;
        retryTimer = setTimer(() => {
          retryTimer = null;
          refresh(true);
        }, wait);
        retryMs = Math.min(retryMs * 2, retryMaxMs);
        onError?.(err);
        return null;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  function trigger(reason) {
    // One chain only: while a retry is pending, automatic triggers wait for it (online tries at once).
    if (retryTimer != null && reason !== 'online') return null;
    if (reason === 'visibility') return refresh(false);
    return refresh(true);
  }

  return {
    refresh,
    trigger,
    setData(d) {
      data = d;
    },
    get data() {
      return data;
    },
    get lastAttempt() {
      return lastAttempt;
    },
    get lastSuccess() {
      return lastSuccess;
    },
    get retryMs() {
      return retryMs;
    },
    get retryPending() {
      return retryTimer != null;
    },
    get fetches() {
      return fetches;
    },
  };
}

/* ── The day navigator (card 2) ────────────────────────────────────────── */

/**
 * `viewDate = null` follows the live model's list day. Prev/next set it explicitly; "Idag"
 * clears it. Other days are fetched with `?date=`, cached in memory by date, and stale
 * responses are ignored through a request sequence number. A failed load restores the previous view.
 */
export function createDayNav({ fetchDay, onChange } = {}) {
  const cache = new Map();
  let viewDate = null;
  let viewed = null;
  let loading = false;
  let seq = 0;

  const snapshot = () => ({ viewDate, viewed, loading });
  const emit = () => onChange?.(snapshot());

  function followLive() {
    seq++;
    viewDate = null;
    viewed = null;
    loading = false;
    emit();
  }

  function show(date) {
    if (date == null) {
      followLive();
      return Promise.resolve(null);
    }
    const previous = { viewDate, viewed };
    const my = ++seq;
    if (cache.has(date)) {
      viewDate = date;
      viewed = cache.get(date);
      loading = false;
      emit();
      return Promise.resolve(viewed);
    }
    // Until the day arrives the day on screen stays (viewed keeps the previous day, or null for
    // the live one), so the card never flashes the live day in between.
    viewDate = date;
    loading = true;
    emit();
    return Promise.resolve()
      .then(() => fetchDay(date))
      .then((json) => {
        if (!json || !Array.isArray(json.rows) || json.date !== date) throw new Error('bad day');
        cache.set(date, json);
        if (my !== seq) return null;
        viewed = json;
        loading = false;
        emit();
        return json;
      })
      .catch(() => {
        if (my !== seq) return null;
        viewDate = previous.viewDate;
        viewed = previous.viewed;
        loading = false;
        emit();
        return null;
      });
  }

  function step(delta, liveListDate) {
    const base = viewDate ?? liveListDate;
    return show(addIsoDays(base, delta));
  }

  /**
   * Forget every fetched day (the timetable changed): answers still on their way are ignored, and
   * a browsed day is fetched again from the new timetable.
   */
  function reset() {
    cache.clear();
    seq++;
    const date = viewDate;
    viewDate = null;
    viewed = null;
    loading = false;
    if (date) return show(date);
    emit();
    return Promise.resolve(null);
  }

  return {
    show,
    step,
    followLive,
    reset,
    get snapshot() {
      return snapshot();
    },
    get cache() {
      return cache;
    },
  };
}

/* ── The Scriptable script's theme (the page's Mörkt / Ljust / Som telefonen choice) ──────── */

/** The theme words the script's DEFAULT_THEME line accepts: dark, light, follow the phone. */
export const SCRIPT_THEMES = ['mörkt', 'ljus', 'auto'];
const SCRIPT_THEME_LINE = /^const DEFAULT_THEME = '[^'\r\n]*';/m;

/**
 * The script with its default theme set to `theme` (one of SCRIPT_THEMES). Only the one
 * DEFAULT_THEME line changes; the widget's Parameter field still overrides it on the phone.
 * Unknown themes return the script unchanged.
 */
export function scriptWithTheme(text, theme) {
  if (typeof text !== 'string' || !SCRIPT_THEMES.includes(theme)) return text;
  return text.replace(SCRIPT_THEME_LINE, `const DEFAULT_THEME = '${theme}';`);
}

const SCRIPT_SOURCE_LINE = /^const SOURCE = '[^'\r\n]*';/m;

/**
 * The script set to follow `source` (a timetable id from sources.js): only its one SOURCE line
 * changes. Unknown sources return the script unchanged.
 */
export function scriptWithSource(text, source) {
  if (typeof text !== 'string' || !isSourceId(source)) return text;
  return text.replace(SCRIPT_SOURCE_LINE, `const SOURCE = '${source}';`);
}

const SCRIPT_BASE_LINE = /^const BASE = '[^'\r\n]*';/m;
const ORIGIN = /^https?:\/\/[^/'"\s]+$/;

/**
 * The script set to talk to `origin` (the address the page is served from): only its one BASE
 * line changes, so a script copied from any deployment fetches from that deployment. Anything
 * that is not a bare http(s) origin returns the script unchanged.
 */
export function scriptWithBase(text, origin) {
  if (typeof text !== 'string' || !ORIGIN.test(origin ?? '')) return text;
  return text.replace(SCRIPT_BASE_LINE, `const BASE = '${origin}';`);
}

/* ── The snapshot page (/widget) for Android "website widget" apps ─────────────── */

export const SNAP_SIZES = ['small', 'medium', 'large'];

/**
 * `?size=small|medium|large`, else from the viewport's shape, because the apps render the page
 * at the widget's own size: a wide slot (at least 1.5 : 1) is medium; a tall one (height at
 * least 1.25 × width) or a big square one (both sides 280 px or more) is large; else small.
 */
export function snapSize(raw, width, height) {
  if (SNAP_SIZES.includes(raw)) return raw;
  if (!(width > 0 && height > 0)) return 'small';
  if (width >= height * 1.5) return 'medium';
  if (height >= width * 1.25 || (width >= 280 && height >= 280)) return 'large';
  return 'small';
}

/** `?theme=light|dark|auto` for the snapshot; dark (the calm night sky) by default. */
export function snapTheme(raw) {
  return raw === 'light' || raw === 'auto' ? raw : 'dark';
}

/**
 * What the snapshot shows at one instant. It has no countdown, because the apps capture it on a
 * timer and a countdown would be stale at once: only absolute times, right whenever it is taken.
 * - `next`: the next prayer (name, Börjar, Iqamah); `tomorrow` when it is tomorrow's Fajr.
 * - `iqamahPending`: the prayer whose Iqamah has not come yet (between its Börjar and Iqamah).
 * - `rows`: the list day's five prayers (no Soluppgång) with past / next / future.
 * - `changesAt`: the next instant the snapshot would look different (a Börjar, an Iqamah, or the
 *   Stockholm midnight that turns the date), so a page left open can repaint exactly then.
 */
export function snapView(d, now) {
  const m = buildModel(d, now);
  const base = { phase: m.phase, dateLabel: m.listDate?.shortDate ?? d.shortDate, isTomorrowList: m.isTomorrowList };
  if (!m.next) {
    return { ...base, unavailable: true, next: null, tomorrow: false, iqamahPending: null, rows: [], changesAt: null };
  }
  const next = m.next;
  const rows = m.listRows
    .filter((r) => r.key !== 'sunrise')
    .map((r) => ({
      key: r.key,
      label: r.label,
      begins: r.begins,
      iqamah: r.iqamah,
      state: r.key === next.key && r.day === next.day ? 'next' : r.t <= now ? 'past' : 'future',
    }));
  // A second past the Stockholm midnight (the clock's minutes carry whole seconds).
  const midnight = Math.round(now + (1440 - m.clock.minutes) * 60000) + 1000;
  const changesAt = Math.min(next.t, m.iqamahPending?.iq ?? Infinity, midnight);
  return {
    ...base,
    unavailable: false,
    next: { key: next.key, label: next.label, begins: next.begins, iqamah: next.iqamah, at: next.t },
    tomorrow: next.day !== d.date && m.clock.date === d.date,
    iqamahPending: m.iqamahPending
      ? { key: m.iqamahPending.key, label: m.iqamahPending.label, iqamah: m.iqamahPending.iqamah, at: m.iqamahPending.iq }
      : null,
    rows,
    changesAt,
  };
}

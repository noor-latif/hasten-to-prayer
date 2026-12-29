/**
 * Bönetider · Göteborg — the fasting days and the significant days of the year, for the page.
 *
 * Pure ES module (no DOM): the front's "Kommande" card (upcoming.js), the year list at
 * /kalender (kalender/kalender.js) and the node tests import it. Everything comes from
 * one answer of GET /api/islamic-calendar (server/prayer/islamicCalendar.ts, Diyanet's calendar).
 *
 * An answer is for the day it was asked on (`from`). A saved one is still good on a later day
 * offline: `rebase` reads today, tomorrow, the next fast and the next events again from its days.
 *
 * Calendar dates are plain YYYY-MM-DD strings, and their arithmetic runs on UTC midnights, like
 * model.js: no time zone can move them.
 */

import { moonState } from './moon.js';

export const CALENDAR_API = '/api/islamic-calendar';
export const CALENDAR_CACHE_KEY = 'hasten.prayer.calendar.v1';
export const CALENDAR_PAGE = '/kalender';
/** The reminders come the evening before at this time (server/push/events.ts CALENDAR_REMINDER_TIME). */
export const REMINDER_TIME = '20.00';

/** The Hijri months as the page names them in titles and headings. */
export const HIJRI_MONTHS = [
  'Muharram',
  'Safar',
  'Rabi’ al-awwal',
  'Rabi’ al-akhir',
  'Jumada al-ula',
  'Jumada al-akhira',
  'Rajab',
  'Sha’ban',
  'Ramadan',
  'Shawwal',
  'Dhul-Qa’da',
  'Dhul-Hijjah',
];

const WEEKDAYS = ['söndag', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag'];
const WEEKDAYS_SHORT = ['sön', 'mån', 'tis', 'ons', 'tor', 'fre', 'lör'];
const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
const MONTHS_SHORT = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

export const EVENT_NAMES = {
  ramadan: 'Ramadan börjar',
  'last-ten-nights': 'De sista tio nätterna',
  'eid-al-fitr': 'Eid al-Fitr',
  dhulhijjah: 'Dhul-Hijjahs tio första dagar',
  arafah: 'Arafah-dagen',
  'eid-al-adha': 'Eid al-Adha',
  'new-year': 'Islamiskt nyår',
  ashura: 'Ashura',
};

export const FAST_NAMES = {
  'white-days': 'De vita dagarna',
  dhulhijjah: 'Dhul-Hijjahs första dagar',
  arafah: 'Arafah-dagen',
  'tasua-ashura': 'Tasu’a och Ashura',
  shawwal: 'Sex dagar i Shawwal',
};

export const FORBIDDEN_NAMES = {
  'eid-al-fitr': 'Eid al-Fitr',
  'eid-al-adha': 'Eid al-Adha',
  tashriq: 'Tashriq-dagarna',
};

const EIDS = new Set(['eid-al-fitr', 'eid-al-adha']);

/* ── Plain dates ──────────────────────────────────────────────────────── */

const utc = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const parts = (iso) => {
  const t = new Date(utc(iso));
  return { day: t.getUTCDate(), month: t.getUTCMonth(), weekday: t.getUTCDay() };
};

export const addDays = (iso, n) => new Date(utc(iso) + n * 86400000).toISOString().slice(0, 10);
/** Whole days from `a` to `b`. */
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Onsdag 23 december". */
export const longDate = (iso) => {
  const p = parts(iso);
  return `${cap(WEEKDAYS[p.weekday])} ${p.day} ${MONTHS[p.month]}`;
};

/** "ons 23 dec". */
export const shortDate = (iso) => {
  const p = parts(iso);
  return `${WEEKDAYS_SHORT[p.weekday]} ${p.day} ${MONTHS_SHORT[p.month]}`;
};

/** "22–24 dec", "29 dec – 2 jan", or one day: "ons 23 dec". */
export function rangeLabel(from, to) {
  if (!to || to === from) return shortDate(from);
  const a = parts(from);
  const b = parts(to);
  if (a.month === b.month) return `${a.day}–${b.day} ${MONTHS_SHORT[b.month]}`;
  return `${a.day} ${MONTHS_SHORT[a.month]} – ${b.day} ${MONTHS_SHORT[b.month]}`;
}

/** "Idag", "I morgon", "Om 48 dagar". */
export function relativeDays(n) {
  if (n <= 0) return 'Idag';
  if (n === 1) return 'I morgon';
  return `Om ${n} dagar`;
}

/** "14 Rajab", or a range in one month: "13–15 Rajab". */
export function hijriLabel(h, to) {
  const month = HIJRI_MONTHS[h.month - 1];
  return to && to.day !== h.day ? `${h.day}–${to.day} ${month}` : `${h.day} ${month}`;
}

/* ── Today, from any saved answer ─────────────────────────────────────── */

/** A usable answer of /api/islamic-calendar, or null. */
export function isCalendarAnswer(a) {
  return Boolean(a && typeof a.from === 'string' && a.today?.hijri && Array.isArray(a.days) && Array.isArray(a.events));
}

/** Ramadan as date ranges: from each 1 Ramadan to the day before its Eid al-Fitr. */
function ramadanRanges(answer) {
  const starts = answer.days.filter((d) => d.events.includes('ramadan')).map((d) => d.date);
  if (answer.today.ramadan) starts.unshift(addDays(answer.from, -(answer.today.hijri.day - 1)));
  const eids = answer.days.filter((d) => d.forbidden === 'eid-al-fitr').map((d) => d.date);
  return starts.map((start) => {
    const eid = eids.find((e) => e > start);
    return { start, end: eid ? addDays(eid, -1) : null, eid: eid ?? null };
  });
}

/**
 * What the answer says about `date`, also for a plain day it does not list (a day of Ramadan,
 * or a day with nothing on it).
 */
function dayOf(answer, date, ramadans) {
  if (date === answer.from) return answer.today;
  if (date === addDays(answer.from, 1) && answer.tomorrow) return answer.tomorrow;
  const listed = answer.days.find((d) => d.date === date);
  if (listed) return listed;
  const r = ramadans.find((x) => date >= x.start && (!x.end || date <= x.end));
  return {
    date,
    weekday: parts(date).weekday,
    hijri: r ? { month: 9, day: daysBetween(r.start, date) + 1, estimated: false } : null,
    fasts: [],
    forbidden: null,
    ramadan: Boolean(r),
    events: [],
  };
}

/**
 * The answer seen from `today`: today, tomorrow, the next fasting day and the next occurrence of
 * every event, each with `daysUntil` counted from `today`. Null when the answer is from a later
 * day than `today`, or when it has run out (offline for longer than it reaches).
 */
export function rebase(answer, today) {
  if (!isCalendarAnswer(answer) || today < answer.from) return null;
  const lastDay = addDays(answer.from, (answer.span ?? 400) - 1);
  if (today > lastDay) return null;
  const ramadans = ramadanRanges(answer);
  const ahead = answer.days.filter((d) => d.date >= today);
  const fast = ahead.find((d) => d.fasts.length > 0);
  const events = [];
  for (const e of answer.events) {
    const day = ahead.find((d) => d.events.includes(e.event));
    const date = day?.date ?? (e.date >= today ? e.date : null);
    if (!date) continue;
    events.push({ event: e.event, date, hijri: day?.hijri ?? null, estimated: day?.hijri?.estimated ?? e.estimated, daysUntil: daysBetween(today, date) });
  }
  events.sort((a, b) => a.daysUntil - b.daysUntil);
  const ramadan = ramadans.find((x) => today >= x.start && (!x.end || today <= x.end)) ?? null;
  return {
    today: dayOf(answer, today, ramadans),
    tomorrow: dayOf(answer, addDays(today, 1), ramadans),
    nextFast: fast ? { ...fast, daysUntil: daysBetween(today, fast.date) } : null,
    events,
    ramadan: ramadan && {
      ...ramadan,
      day: daysBetween(ramadan.start, today) + 1,
      length: ramadan.end ? daysBetween(ramadan.start, ramadan.end) + 1 : null,
    },
  };
}

/* ── The front's card ─────────────────────────────────────────────────── */

/**
 * The name of a day's fast: its own sunnah when it has one ("De vita dagarna", "Arafah-dagen och
 * ..."), else "Måndagsfasta" or "Torsdagsfasta". The weekday itself stands in the date under it.
 */
export function fastTitle(day) {
  const own = day.fasts.filter((k) => k !== 'monday-thursday').map((k) => FAST_NAMES[k]);
  if (own.length === 0) return day.weekday === 1 ? 'Måndagsfasta' : 'Torsdagsfasta';
  return own.map((name, i) => (i > 0 && (name.startsWith('De ') || name.startsWith('Sex ')) ? name.charAt(0).toLowerCase() + name.slice(1) : name)).join(' och ');
}

/** "Måndag 8 februari" and "1 Ramadan" apart, so a narrow line breaks between them, not inside the Hijri date. */
const subWithHijri = (date, hijri) => ({ sub: longDate(date), subHijri: hijri ? hijriLabel(hijri) : '' });

/**
 * What the "Kommande" card shows on `today`: under "Fasta", Ramadan while it lasts, a day when
 * fasting is forbidden (today or tomorrow), or the next fasting day; under "Högtider", the next
 * event, and the next Eid when the next event is not one.
 *
 * A row: { kind: 'fast' | 'ramadan' | 'forbidden' | 'event', title, sub, subHijri?, when, date, estimated }.
 */
export function cardView(answer, today) {
  const v = rebase(answer, today);
  if (!v) return null;
  const fast = [];
  if (v.ramadan) {
    fast.push({
      kind: 'ramadan',
      title: 'Ramadan pågår',
      sub: v.ramadan.length ? `Dag ${v.ramadan.day} av ${v.ramadan.length}` : `Dag ${v.ramadan.day}`,
      when: '',
      date: today,
      estimated: Boolean(v.today.hijri?.estimated),
    });
  }
  for (const [day, n] of [
    [v.today, 0],
    [v.tomorrow, 1],
  ]) {
    // A second day of tashriq tomorrow says nothing new.
    if (!day.forbidden || (n === 1 && v.today.forbidden === day.forbidden)) continue;
    fast.push({
      kind: 'forbidden',
      title: n === 0 ? 'Ingen fasta idag' : 'Ingen fasta i morgon',
      sub:
        day.forbidden === 'tashriq'
          ? `${FORBIDDEN_NAMES.tashriq}, ${hijriLabel({ day: 11, month: 12 }, { day: 13, month: 12 })}`
          : FORBIDDEN_NAMES[day.forbidden],
      when: '',
      date: day.date,
      estimated: Boolean(day.hijri?.estimated),
    });
  }
  // Voluntary fasts are not suggested while Ramadan lasts.
  if (!v.ramadan && v.nextFast) {
    const f = v.nextFast;
    fast.push({
      kind: 'fast',
      title: fastTitle(f),
      ...subWithHijri(f.date, f.hijri),
      when: relativeDays(f.daysUntil),
      date: f.date,
      estimated: Boolean(f.hijri?.estimated),
    });
  }

  const next = v.events[0];
  const picked = next ? [next] : [];
  if (next && !EIDS.has(next.event)) {
    const eid = v.events.find((e) => EIDS.has(e.event));
    if (eid) picked.push(eid);
  }
  const events = picked.map((e) => ({
    kind: 'event',
    event: e.event,
    title: EVENT_NAMES[e.event],
    ...(e.event === 'last-ten-nights'
      ? { sub: `Från kvällen ${longDate(addDays(e.date, -1)).toLowerCase()}` }
      : subWithHijri(e.date, e.hijri)),
    when: relativeDays(e.daysUntil),
    date: e.date,
    estimated: Boolean(e.estimated),
  }));
  return { fast, events };
}

/* ── The year, month by Hijri month ───────────────────────────────────── */

/** Consecutive days (by date) in runs. */
function runs(days) {
  const out = [];
  for (const d of days) {
    const last = out.at(-1);
    if (last && daysBetween(last.at(-1).date, d.date) === 1) last.push(d);
    else out.push([d]);
  }
  return out;
}

function rangeRow(kind, key, title, list, extra = {}) {
  const first = list[0];
  const last = list.at(-1);
  return {
    kind,
    key,
    title,
    from: first.date,
    to: last.date,
    hijri: hijriLabel(first.hijri, last.hijri),
    estimated: list.some((d) => d.hijri.estimated),
    ...extra,
  };
}

/**
 * The year from `today`, as one section per Hijri month:
 *   { key, title: "Rajab 1448", start, end, estimated, rows, weekly }
 * `rows` are the month's days and runs of days in date order, each
 *   { kind: 'fast' | 'ramadan' | 'forbidden' | 'event', key, title, note?, from, to, hijri,
 *     estimated, daysUntil }
 * and `weekly` the month's Mondays and Thursdays: [{ date, label }]. The last month the answer
 * only partly covers is left out, so a month never looks emptier than it is.
 */
export function yearSections(answer, today) {
  const v = rebase(answer, today);
  if (!v) return [];
  const ahead = answer.days.filter((d) => d.date >= today && d.hijri);
  const groups = [];
  for (const d of ahead) {
    const key = `${d.hijri.year}-${d.hijri.month}`;
    let g = groups.at(-1);
    if (!g || g.key !== key) {
      g = { key, year: d.hijri.year, month: d.hijri.month, start: addDays(d.date, -(d.hijri.day - 1)), days: [] };
      groups.push(g);
    }
    g.days.push(d);
  }
  // Late in Ramadan its remaining days list nothing (no voluntary fast, no event): it still opens the year.
  if (v.ramadan && v.today.hijri && (!groups[0] || groups[0].month !== 9 || groups[0].start !== v.ramadan.start)) {
    const year = answer.today.ramadan ? answer.today.hijri.year : (groups[0]?.year ?? answer.today.hijri.year);
    groups.unshift({ key: `${year}-9`, year, month: 9, start: v.ramadan.start, days: [] });
  }
  for (let i = 0; i < groups.length; i++) groups[i].end = groups[i + 1] ? addDays(groups[i + 1].start, -1) : null;
  const complete = groups.filter((g) => g.end);

  return complete.map((g) => {
    const rows = [];
    const ofKind = (k) => g.days.filter((d) => d.fasts.includes(k));
    if (g.month === 9) {
      const from = g.start > today ? g.start : today;
      const len = daysBetween(g.start, g.end) + 1;
      const startDay = daysBetween(g.start, from) + 1;
      rows.push({
        kind: 'ramadan',
        key: 'ramadan',
        title: from === g.start ? EVENT_NAMES.ramadan : 'Ramadan',
        note: 'Månadens fasta',
        from,
        to: g.end,
        hijri: hijriLabel({ day: startDay, month: 9 }, { day: len, month: 9 }),
        estimated: g.days.some((d) => d.hijri.estimated),
      });
    }
    for (const d of g.days) {
      for (const e of d.events) {
        if (e === 'ramadan' || e === 'dhulhijjah') continue; // the runs below carry them
        const row = { kind: d.forbidden ? 'forbidden' : 'event', key: e, title: EVENT_NAMES[e], from: d.date, to: d.date, hijri: hijriLabel(d.hijri), estimated: d.hijri.estimated };
        if (e === 'last-ten-nights') row.note = `Från kvällen ${shortDate(addDays(d.date, -1))}`;
        if (e === 'arafah') row.kind = 'fast';
        if (e === 'ashura') row.kind = 'fast';
        rows.push(row);
      }
      if (d.fasts.includes('tasua-ashura') && !d.events.includes('ashura')) {
        rows.push({ kind: 'fast', key: 'tasua', title: 'Tasu’a', from: d.date, to: d.date, hijri: hijriLabel(d.hijri), estimated: d.hijri.estimated });
      }
    }
    for (const run of runs(ofKind('dhulhijjah'))) {
      rows.push(rangeRow('fast', 'dhulhijjah', run[0].hijri.day === 1 ? EVENT_NAMES.dhulhijjah : FAST_NAMES.dhulhijjah, run, { note: 'Fasta dag 1–8' }));
    }
    for (const run of runs(ofKind('shawwal'))) rows.push(rangeRow('fast', 'shawwal', FAST_NAMES.shawwal, run, { note: 'Vilka sex dagar som helst' }));
    for (const run of runs(ofKind('white-days'))) rows.push(rangeRow('fast', 'white-days', FAST_NAMES['white-days'], run));
    for (const run of runs(g.days.filter((d) => d.forbidden === 'tashriq'))) rows.push(rangeRow('forbidden', 'tashriq', FORBIDDEN_NAMES.tashriq, run));

    for (const r of rows) r.daysUntil = daysBetween(today, r.from);
    rows.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
    const weekly = ofKind('monday-thursday').map((d, i, all) => {
      const p = parts(d.date);
      const showMonth = i === 0 || parts(all[i - 1].date).month !== p.month;
      return { date: d.date, label: `${WEEKDAYS_SHORT[p.weekday]} ${p.day}${showMonth ? ` ${MONTHS_SHORT[p.month]}` : ''}`, today: d.date === today };
    });
    return {
      key: g.key,
      title: `${HIJRI_MONTHS[g.month - 1]} ${g.year}`,
      span: rangeLabel(g.start, g.end),
      start: g.start,
      end: g.end,
      current: today >= g.start && today <= g.end,
      estimated: g.days.some((d) => d.hijri.estimated),
      rows,
      weekly,
    };
  });
}

/* ── The moon of a day ────────────────────────────────────────────────── */

/**
 * The moon as it is on the evening of `date` over Göteborg (about 20:00), as a small SVG: the
 * Hijri day is the moon's age, so the white days show it full and a month's first days a thin
 * crescent. Lit part `.mn-lit`, the rest `.mn-dark`, the outline `.mn-rim`.
 */
export function moonIcon(date) {
  const st = moonState(Date.parse(`${date}T19:00:00Z`));
  const r = 7.5;
  const c = 12;
  const f = Math.min(1, Math.max(0, st.fraction));
  const top = `${c} ${c - r}`;
  const bottom = `${c} ${c + r}`;
  const rx = (r * Math.abs(1 - 2 * f)).toFixed(2);
  const gibbous = f > 0.5;
  // Waxing: lit on the right (as seen from the north); waning: on the left.
  const limbSweep = st.waxing ? 1 : 0;
  const termSweep = st.waxing ? (gibbous ? 1 : 0) : gibbous ? 0 : 1;
  const lit =
    f < 0.02
      ? ''
      : f > 0.98
        ? `<circle class="mn-lit" cx="${c}" cy="${c}" r="${r}"/>`
        : `<path class="mn-lit" d="M${top}A${r} ${r} 0 0 ${limbSweep} ${bottom}A${rx} ${r} 0 0 ${termSweep} ${top}Z"/>`;
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle class="mn-dark" cx="${c}" cy="${c}" r="${r}"/>${lit}<circle class="mn-rim" cx="${c}" cy="${c}" r="${r}"/></svg>`;
}

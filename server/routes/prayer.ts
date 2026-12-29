import express, { type Router } from 'express';
import { serializeForInlineScript } from '../inline.ts';
import { computeTimes, sunAltitudes } from '../prayer/engine.ts';
import {
  calendarRange,
  LOOKAHEAD_DAYS,
  upcomingEvents,
  type CalendarDay,
  type FastKind,
  type UpcomingEvent,
} from '../prayer/islamicCalendar.ts';
import {
  addDays,
  buildDay,
  DEFAULT_TIMETABLE_SOURCE,
  daysInMonth,
  isTimetableSourceId,
  hijriDate,
  loadTimetable,
  nextPrayer,
  nightOf,
  parseIsoDate,
  parseIsoMonth,
  previousPrayer,
  shortDate,
  shortWeekday,
  sourceOf,
  stockholmInstant,
  stockholmNow,
  type NightInfo,
  type PrayerDay,
  type TimetableSourceId,
  type NextPrayer,
  type PreviousPrayer,
} from '../prayer/timetable.ts';

export interface SunInfo {
  rise: string;
  set: string;
  stepMinutes: number;
  altitudes: number[];
}

export interface PrayerTimesResponse {
  city: string;
  /** Which mosque's timetable this is (`?source=`; default sunnicentret). */
  timetableSource: TimetableSourceId;
  /** The mosque's display name, e.g. "Sunnicentret" or "Göteborgs moské". */
  mosque: string;
  date: string;
  weekday: string;
  shortDate: string;
  source: PrayerDay['source'];
  rows: PrayerDay['rows'];
  next: NextPrayer;
  generatedAt: string;
  // Added in the 2026-12 redesign (the original fields above keep their shape).
  /** The prayer whose time it is now (the last Börjar; before Fajr, yesterday's Isha). */
  previous: PreviousPrayer;
  /** Tomorrow's timetable, so a client can roll over at midnight without a new request. */
  tomorrow: {
    date: string;
    weekday: string;
    shortDate: string;
    source: PrayerDay['source'];
    rows: PrayerDay['rows'];
    night: NightInfo;
    hijri: string;
    sun: SunInfo;
  };
  /** The night that ends at this day's Fajr: sunset before, Fajr, and the last third's start. */
  night: NightInfo;
  /** Hijri date by Diyanet's calendar (Umm al-Qura outside it), e.g. "13 Rajab 1448". */
  hijri: string;
  /**
   * The sun over Göteborg today: astronomical sunrise and sunset (the Soluppgång row is the
   * mosque's earlier Shuruk) and its altitude in degrees every `stepMinutes` of wall-clock time
   * from 00:00 to 24:00.
   */
  sun: SunInfo;
}

export interface PrayerMonthDay {
  date: string;
  day: number;
  weekday: string;
  /** The short weekday ("Lör") for the month table's date column. */
  weekdayShort: string;
  shortDate: string;
  source: PrayerDay['source'];
  /** The day's six rows (Börjar and Iqamah); the month table shows Börjar only. */
  rows: PrayerDay['rows'];
  /** Hijri date by Diyanet's calendar (Umm al-Qura outside it). */
  hijri: string;
}

export interface PrayerMonthResponse {
  city: string;
  timetableSource: TimetableSourceId;
  mosque: string;
  /** The month in YYYY-MM form. */
  month: string;
  days: PrayerMonthDay[];
  generatedAt: string;
}

const SUN_STEP_MINUTES = 15;

function sunOf(date: Parameters<typeof computeTimes>[0]): SunInfo {
  const times = computeTimes(date);
  return { rise: times.Sunrise, set: times.Sunset, stepMinutes: SUN_STEP_MINUTES, altitudes: sunAltitudes(date, SUN_STEP_MINUTES) };
}

/**
 * Builds the prayer-times payload for a moment. `dateParam` (YYYY-MM-DD) previews another day;
 * `nowMs` is the moment the countdown is computed from.
 */
export function buildPrayerTimes(
  nowMs: number,
  dateParam?: string | null,
  timetableSource: TimetableSourceId = DEFAULT_TIMETABLE_SOURCE,
): PrayerTimesResponse | null {
  const data = loadTimetable(timetableSource);
  let date;
  if (dateParam) {
    date = parseIsoDate(dateParam);
    if (!date) return null;
  } else {
    date = stockholmNow(nowMs).date;
  }
  const now = stockholmNow(nowMs);
  const day = buildDay(date, data);
  // Live, the moment is the real instant. A previewed date runs at the same wall-clock time of
  // day, placed on real instants: the actual instant shifted by the real distance between that
  // time of day on the two dates (so previewing today is exactly live, and the switch nights
  // keep real elapsed time).
  const instant = dateParam
    ? nowMs + (stockholmInstant(date, now.seconds) - stockholmInstant(now.date, now.seconds))
    : nowMs;
  const next = nextPrayer(date, now.seconds, data, instant);
  const previous = previousPrayer(date, now.seconds, data, instant);
  const tomorrowDate = addDays(date, 1);
  const tomorrow = buildDay(tomorrowDate, data);
  return {
    city: sourceOf(data).city,
    timetableSource: sourceOf(data).id,
    mosque: sourceOf(data).mosque,
    date: day.date,
    weekday: day.weekday,
    shortDate: shortDate(date),
    source: day.source,
    rows: day.rows,
    next,
    generatedAt: new Date(nowMs).toISOString(),
    previous,
    tomorrow: {
      date: tomorrow.date,
      weekday: tomorrow.weekday,
      shortDate: shortDate(tomorrowDate),
      source: tomorrow.source,
      rows: tomorrow.rows,
      night: nightOf(tomorrowDate),
      hijri: hijriDate(tomorrowDate),
      sun: sunOf(tomorrowDate),
    },
    night: nightOf(date),
    hijri: hijriDate(date),
    sun: sunOf(date),
  };
}

/**
 * Builds a whole month's timetable for the month table: every day's six rows, short weekday and
 * Hijri date. `monthParam` is YYYY-MM; returns null when it is not a real month.
 */
export function buildPrayerMonth(
  monthParam: string | null | undefined,
  nowMs: number = Date.now(),
  timetableSource: TimetableSourceId = DEFAULT_TIMETABLE_SOURCE,
): PrayerMonthResponse | null {
  if (!monthParam) return null;
  const parsed = parseIsoMonth(monthParam);
  if (!parsed) return null;
  const data = loadTimetable(timetableSource);
  const total = daysInMonth(parsed.year, parsed.month);
  const days: PrayerMonthDay[] = [];
  for (let day = 1; day <= total; day++) {
    const date = { year: parsed.year, month: parsed.month, day };
    const d = buildDay(date, data);
    days.push({
      date: d.date,
      day,
      weekday: d.weekday,
      weekdayShort: shortWeekday(date),
      shortDate: shortDate(date),
      source: d.source,
      rows: d.rows,
      hijri: hijriDate(date),
    });
  }
  return {
    city: sourceOf(data).city,
    timetableSource: sourceOf(data).id,
    mosque: sourceOf(data).mosque,
    month: `${parsed.year}-${String(parsed.month).padStart(2, '0')}`,
    days,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

export interface IslamicCalendarResponse {
  /** The first day of the answer (Stockholm today unless `?from=`). */
  from: string;
  today: CalendarDay;
  tomorrow: CalendarDay;
  /** The first day from `from` (inclusive) with a recommended fast, or null. */
  nextFast: { date: string; daysUntil: number; fasts: FastKind[]; hijri: string; estimated: boolean } | null;
  /** The next occurrence of every event, soonest first. */
  events: UpcomingEvent[];
  /** Every day of the answer with a fast, a forbidden day or an event, in date order. */
  days: CalendarDay[];
  /** `days` covers this many days from `from`. */
  span: number;
  calendar: { name: 'Diyanet'; url: string };
  generatedAt: string;
}

export const DIYANET_URL = 'https://vakithesaplama.diyanet.gov.tr/dinigunler.php';

/**
 * Fasting days and Islamic events from `fromParam` (YYYY-MM-DD, default Stockholm today) for
 * `span` days (1–400, default 400). Returns null when the date or span is not valid.
 */
export function buildIslamicCalendar(
  nowMs: number = Date.now(),
  fromParam: string | null = null,
  spanParam: string | null = null,
): IslamicCalendarResponse | null {
  const from = fromParam === null ? stockholmNow(nowMs).date : parseIsoDate(fromParam);
  if (!from) return null;
  const span = spanParam === null ? LOOKAHEAD_DAYS : Number(spanParam);
  if (!/^\d{1,3}$/.test(spanParam ?? '400') || !Number.isInteger(span) || span < 1 || span > LOOKAHEAD_DAYS) return null;
  // Events always look a full year ahead, whatever the span.
  const all = calendarRange(from, LOOKAHEAD_DAYS);
  const nextFastIndex = all.findIndex((d) => d.fasts.length > 0);
  const nextFast = nextFastIndex === -1 ? null : all[nextFastIndex];
  return {
    from: all[0].date,
    today: all[0],
    tomorrow: all[1],
    nextFast: nextFast && {
      date: nextFast.date,
      daysUntil: nextFastIndex,
      fasts: nextFast.fasts,
      hijri: nextFast.hijri.text,
      estimated: nextFast.hijri.estimated,
    },
    events: upcomingEvents(from, all),
    days: all.slice(0, span).filter((d) => d.fasts.length > 0 || d.forbidden !== null || d.events.length > 0),
    span,
    calendar: { name: 'Diyanet', url: DIYANET_URL },
    generatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * GET /api/prayer-times — today's Sunnicentret Göteborg timetable and the next prayer.
 * Public, read-only, no personal data. `?date=YYYY-MM-DD` previews another day;
 * `?month=YYYY-MM` returns that whole month for the month table.
 */
export function createPrayerRouter(deps: { clock?: () => number } = {}): Router {
  const clock = deps.clock ?? Date.now;
  const router = express.Router();

  router.get('/api/prayer-times', (req, res) => {
    // `?source=` picks the Göteborg timetable; omitted means Sunnicentret (the original answer).
    const sourceParam = req.query.source === undefined ? DEFAULT_TIMETABLE_SOURCE : req.query.source;
    if (!isTimetableSourceId(sourceParam)) {
      res.status(400).json({ error: 'Okänd tidtabellskälla.', code: 'invalid_source' });
      return;
    }
    if (req.query.month !== undefined) {
      const monthParam = typeof req.query.month === 'string' ? req.query.month : null;
      const payload = buildPrayerMonth(monthParam, clock(), sourceParam);
      if (!payload) {
        res.status(400).json({ error: 'Ange månad som ÅÅÅÅ-MM.', code: 'invalid_month' });
        return;
      }
      res.set('Cache-Control', 'public, max-age=3600');
      res.json(payload);
      return;
    }
    const dateParam = typeof req.query.date === 'string' ? req.query.date : null;
    const payload = buildPrayerTimes(clock(), dateParam, sourceParam);
    if (!payload) {
      res.status(400).json({ error: 'Ange datum som ÅÅÅÅ-MM-DD.', code: 'invalid_date' });
      return;
    }
    res.set('Cache-Control', dateParam ? 'public, max-age=3600' : 'public, max-age=30');
    res.json(payload);
  });

  // Recommended fasting days and the Islamic events, on Diyanet's calendar. Public, no personal data.
  router.get('/api/islamic-calendar', (req, res) => {
    const fromParam = typeof req.query.from === 'string' ? req.query.from : req.query.from === undefined ? null : '';
    const spanParam = typeof req.query.days === 'string' ? req.query.days : req.query.days === undefined ? null : '';
    const payload = buildIslamicCalendar(clock(), fromParam, spanParam);
    if (!payload) {
      res.status(400).json({ error: 'Ange från-datum som ÅÅÅÅ-MM-DD och 1–400 dagar.', code: 'invalid_range' });
      return;
    }
    res.set('Cache-Control', fromParam ? 'public, max-age=3600' : 'public, max-age=300');
    res.json(payload);
  });

  // The snapshot widget page for Android "website widget" apps. The current answer is written
  // into the page, so it is complete the moment it loads: the apps capture it on their own timer
  // and may not wait for a fetch. Never cached, so every capture gets the server's now.
  router.get(['/widget', '/widget/'], (req, res) => {
    const sourceParam = req.query.source === undefined ? DEFAULT_TIMETABLE_SOURCE : req.query.source;
    if (!isTimetableSourceId(sourceParam)) {
      res.status(400).type('text').send('Okänd tidtabellskälla.');
      return;
    }
    const payload = buildPrayerTimes(clock(), null, sourceParam);
    res.set('Cache-Control', 'no-store');
    res.type('html').send(snapshotPage(payload, typeof req.query.theme === 'string' ? req.query.theme : null));
  });

  return router;
}

const SNAP_THEMES = new Set(['light', 'dark', 'auto']);

/** The //widget page: a skeleton, the answer as inert JSON, and the module that draws it. */
export function snapshotPage(payload: PrayerTimesResponse | null, themeParam: string | null): string {
  const theme = themeParam && SNAP_THEMES.has(themeParam) ? themeParam : 'dark';
  const json = serializeForInlineScript(payload);
  return `<!doctype html>
<html lang="sv">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark light" />
    <meta name="robots" content="noindex" />
    <title>Bönetider · Göteborg</title>
    <link rel="icon" href="/icons/icon-192.png" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@1,400&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap" />
    <link rel="stylesheet" href="/widget/snap.css" />
  </head>
  <body class="snap-page">
    <article class="snap" id="snap" data-size="small" data-theme="${theme}" data-tone="${theme === 'light' ? 'light' : 'dark'}" aria-label="Nästa bön i Göteborg"></article>
    <script type="application/json" id="prayer-data">${json}</script>
    <script type="module" src="/widget/main.js"></script>
  </body>
</html>
`;
}

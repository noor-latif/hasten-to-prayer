/**
 * Push events for the prayer-times page.
 *
 * Every notification is an occurrence of an event at a real instant (epoch ms), derived from the
 * same timetable the page serves (server/prayer/timetable.ts). The Stockholm wall clock, both
 * daylight-saving nights and a prayer that passes midnight are handled by the instants, never by
 * comparing wall-clock strings.
 */

import { toMinutes, type CivilDate } from '../prayer/engine.ts';
import { calendarDay, eveningReminder, type FastKind, type IslamicEvent } from '../prayer/islamicCalendar.ts';
import {
  addDays,
  buildDay,
  DEFAULT_TIMETABLE_SOURCE,
  loadTimetable,
  nightOf,
  PRAYER_KEYS,
  sourceOf,
  stockholmInstant,
  stockholmNow,
  TIMETABLE_SOURCE_IDS,
  type PrayerKey,
  type TimetableData,
  type TimetableSourceId,
} from '../prayer/timetable.ts';

export const PRAYER_MOMENTS = ['begins', 'iqamah-soon', 'iqamah'] as const;
export type PrayerMoment = (typeof PRAYER_MOMENTS)[number];

/** Minutes before Iqamah for the `*-iqamah-soon` event. */
export const IQAMAH_SOON_MINUTES = 10;

/**
 * Jumu'ah reminder rule (Noor, 2026-12-21): Sunnicentret's khutbah starts at a fixed 12:30
 * Europe/Stockholm, and the reminder fires a fixed offset before it: 30 minutes before (12:00).
 * One block so both values are easy to change.
 */
export const JUMUAH = {
  weekday: 5,
  khutbahTime: '12:30',
  minutesBeforeKhutbah: 30,
} as const;

/**
 * Default event set for a new subscription: at Börjar for the five prayers.
 * One constant so Noor can change it in one place.
 */
export const DEFAULT_EVENTS: readonly EventId[] = [
  'fajr-begins',
  'dhuhr-begins',
  'asr-begins',
  'maghrib-begins',
  'isha-begins',
];

/**
 * Fasting and Islamic-event reminders (Noor, 2026-12-22): all opt-in, sent the evening before at
 * this Europe/Stockholm time, the same for every timetable.
 */
export const CALENDAR_REMINDER_TIME = '20:00';

/** The calendar reminder settings, one switch each in Notiser. */
export const CALENDAR_EVENT_IDS = ['fast-monday-thursday', 'fast-white-days', 'fast-sunnah', 'islamic-events'] as const;
export type CalendarEventId = (typeof CALENDAR_EVENT_IDS)[number];

/**
 * The 22 event ids: three moments for each of the five prayers, three extras and the four
 * calendar reminders.
 */
export const EVENT_IDS = [
  ...PRAYER_KEYS.flatMap((prayer) => PRAYER_MOMENTS.map((moment) => `${prayer}-${moment}` as const)),
  'last-third',
  'sunrise',
  'jumuah',
  ...CALENDAR_EVENT_IDS,
] as const;
export type EventId = (typeof EVENT_IDS)[number];

export const MAX_EVENTS = EVENT_IDS.length;

/** How far back a tick looks for an occurrence a scheduler run may have missed. */
export const CATCH_UP_MINUTES = 2;

const EVENT_ID_SET: ReadonlySet<string> = new Set(EVENT_IDS);

export function isEventId(value: unknown): value is EventId {
  return typeof value === 'string' && EVENT_ID_SET.has(value);
}

export interface PushOccurrence {
  /**
   * Stable per occurrence: `<eventId>@<instant ms>` for Sunnicentret (the keys from before there
   * were two timetables), `<source>:<eventId>@<instant ms>` for any other source. Used as the sent
   * marker's doc id and the notification tag.
   */
  key: string;
  /** Whose timetable the occurrence comes from; only that source's subscribers get it. */
  source: TimetableSourceId;
  eventId: EventId;
  /** The real instant of the occurrence, epoch ms. */
  atMs: number;
  /** Stockholm date the occurrence belongs to (YYYY-MM-DD). */
  date: string;
  prayer?: PrayerKey;
  /** The prayer's Börjar and Iqamah as "HH:MM" (prayer events only). */
  begins?: string;
  iqamah?: string;
  /** "HH:MM" of the event itself: Börjar, Iqamah, sunrise, last-third start or Jumu'ah. */
  time?: string;
  /** Jumu'ah only: how many minutes before the khutbah (or the Jumu'ah azan) the reminder fires. */
  minutesBefore?: number;
  /** Calendar reminders only: what tomorrow brings, for this setting. */
  calendar?: { fasts: FastKind[]; events: IslamicEvent[]; hijri: string; weekday: number };
}

function eventIdFor(prayer: PrayerKey, moment: PrayerMoment): EventId {
  return `${prayer}-${moment}` as EventId;
}

function weekdayOf(date: CivilDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

/** Every push occurrence that belongs to one Stockholm day. */
export function occurrencesForDate(date: CivilDate, data: TimetableData = loadTimetable()): PushOccurrence[] {
  const day = buildDay(date, data);
  const source = sourceOf(data).id;
  const prefix = source === DEFAULT_TIMETABLE_SOURCE ? '' : `${source}:`;
  const out: PushOccurrence[] = [];
  const add = (eventId: EventId, atMs: number, extra: Partial<PushOccurrence> = {}) => {
    out.push({ key: `${prefix}${eventId}@${atMs}`, source, eventId, atMs, date: day.date, ...extra });
  };

  for (const row of day.rows) {
    if (row.key === 'sunrise') {
      add('sunrise', Date.parse(row.at), { time: row.begins });
      continue;
    }
    const prayer = row.key;
    const beginsMs = Date.parse(row.at);
    const iqamahMs = Date.parse(row.iqamahAt as string);
    const iqamah = row.iqamah as string;
    const extra = { prayer, begins: row.begins, iqamah };
    add(eventIdFor(prayer, 'begins'), beginsMs, { ...extra, time: row.begins });
    add(eventIdFor(prayer, 'iqamah-soon'), iqamahMs - IQAMAH_SOON_MINUTES * 60_000, { ...extra, time: iqamah });
    add(eventIdFor(prayer, 'iqamah'), iqamahMs, { ...extra, time: iqamah });
  }

  const night = nightOf(date);
  add('last-third', Date.parse(night.lastThird), { time: night.lastThirdBegins });

  const jumuah = sourceOf(data).jumuah;
  if (weekdayOf(date) === JUMUAH.weekday) {
    if (jumuah.kind === 'fixed') {
      const khutbahMs = stockholmInstant(date, toMinutes(jumuah.khutbahTime) * 60);
      const atMs = khutbahMs - jumuah.minutesBeforeKhutbah * 60_000;
      add('jumuah', atMs, { time: jumuah.khutbahTime, minutesBefore: jumuah.minutesBeforeKhutbah });
    } else {
      // The source's Friday Dhuhr row is the Jumu'ah azan (Göteborgs moské: 12:15 winter time,
      // 13:15 summer time, printed in its timetable).
      const dhuhr = day.rows.find((row) => row.key === 'dhuhr');
      if (dhuhr) {
        add('jumuah', Date.parse(dhuhr.at) - jumuah.minutesBefore * 60_000, { time: dhuhr.begins, minutesBefore: jumuah.minutesBefore });
      }
    }
  }

  // The evening before a fasting day or an event: one occurrence per calendar setting that has
  // something to say about tomorrow.
  const tomorrow = calendarDay(addDays(date, 1));
  const reminder = eveningReminder(tomorrow);
  const reminderMs = stockholmInstant(date, toMinutes(CALENDAR_REMINDER_TIME) * 60);
  const calendar = (fasts: FastKind[], events: IslamicEvent[]) => ({
    time: CALENDAR_REMINDER_TIME,
    calendar: { fasts, events, hijri: tomorrow.hijri.text, weekday: tomorrow.weekday },
  });
  if (reminder['fast-monday-thursday']) add('fast-monday-thursday', reminderMs, calendar(['monday-thursday'], []));
  if (reminder['fast-white-days']) add('fast-white-days', reminderMs, calendar(['white-days'], []));
  if (reminder['fast-sunnah'].length > 0) add('fast-sunnah', reminderMs, calendar(reminder['fast-sunnah'], []));
  if (reminder['islamic-events'].length > 0) add('islamic-events', reminderMs, calendar([], reminder['islamic-events']));

  return out;
}

/**
 * Occurrences that are due at `nowMs`: their instant has passed and is no more than `lookbackMs`
 * old, so a tick catches an occurrence missed by scheduler jitter. Days before and after the
 * current Stockholm day are scanned, so occurrences just across midnight are found too.
 */
export function dueOccurrences(
  nowMs: number,
  options: { lookbackMs?: number; data?: TimetableData } = {},
): PushOccurrence[] {
  const lookbackMs = options.lookbackMs ?? CATCH_UP_MINUTES * 60_000;
  const data = options.data ?? loadTimetable();
  const today = stockholmNow(nowMs).date;
  const from = nowMs - lookbackMs;
  const candidates = [addDays(today, -1), today, addDays(today, 1)].flatMap((date) => occurrencesForDate(date, data));
  return candidates
    .filter((occurrence) => occurrence.atMs <= nowMs && occurrence.atMs >= from)
    .sort((a, b) => a.atMs - b.atMs || a.eventId.localeCompare(b.eventId));
}

/**
 * Due occurrences of every timetable source (each subscriber gets only their own source's), or of
 * the given timetables only (a test seam).
 */
export function dueOccurrencesForSources(
  nowMs: number,
  options: { lookbackMs?: number; timetables?: TimetableData[] } = {},
): PushOccurrence[] {
  const timetables = options.timetables ?? TIMETABLE_SOURCE_IDS.map((id) => loadTimetable(id));
  return timetables
    .flatMap((data) => dueOccurrences(nowMs, { lookbackMs: options.lookbackMs, data }))
    .sort((a, b) => a.atMs - b.atMs || a.key.localeCompare(b.key));
}

/** A known prayer and moment's occurrence on a date, for tests and diagnostics. */
export function occurrencesForDateAndEvent(date: CivilDate, eventId: EventId): PushOccurrence[] {
  return occurrencesForDate(date).filter((occurrence) => occurrence.eventId === eventId);
}

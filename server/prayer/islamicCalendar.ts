/**
 * Recommended fasting days and the significant days of the Sunni year, on Diyanet's Hijri
 * calendar (hijri.ts). The lists are Noor's choice (2026-12-22):
 *
 *  Fasts:     Mondays and Thursdays; the white days (13–15 of each month); the first eight days
 *             of Dhu al-Hijjah; Arafah (9 Dhu al-Hijjah); Tasu'a and Ashura (9–10 Muharram);
 *             the six days of Shawwal (any six from 2 Shawwal).
 *  Forbidden: Eid al-Fitr (1 Shawwal), Eid al-Adha (10 Dhu al-Hijjah) and the days of tashriq
 *             (11–13 Dhu al-Hijjah), so 13 Dhu al-Hijjah is never a white day.
 *  Events:    start of Ramadan, the last ten nights, Eid al-Fitr, the first ten days of
 *             Dhu al-Hijjah, Arafah, Eid al-Adha, the Islamic new year and Ashura.
 *
 * In Ramadan the fast is obligatory, so no voluntary fast is listed for its days.
 */

import type { CivilDate } from './engine.ts';
import { formatHijri, hijriOf, type HijriDate } from './hijri.ts';
import { addDays, isoDate } from './timetable.ts';

export const FAST_KINDS = ['monday-thursday', 'white-days', 'dhulhijjah', 'arafah', 'tasua-ashura', 'shawwal'] as const;
export type FastKind = (typeof FAST_KINDS)[number];

export const FORBIDDEN_KINDS = ['eid-al-fitr', 'eid-al-adha', 'tashriq'] as const;
export type ForbiddenKind = (typeof FORBIDDEN_KINDS)[number];

export const ISLAMIC_EVENTS = [
  'ramadan',
  'last-ten-nights',
  'eid-al-fitr',
  'dhulhijjah',
  'arafah',
  'eid-al-adha',
  'new-year',
  'ashura',
] as const;
export type IslamicEvent = (typeof ISLAMIC_EVENTS)[number];

/** Where each event falls: Hijri month and day. The last ten nights begin the evening before 21 Ramadan. */
export const EVENT_HIJRI: Record<IslamicEvent, { month: number; day: number }> = {
  ramadan: { month: 9, day: 1 },
  'last-ten-nights': { month: 9, day: 21 },
  'eid-al-fitr': { month: 10, day: 1 },
  dhulhijjah: { month: 12, day: 1 },
  arafah: { month: 12, day: 9 },
  'eid-al-adha': { month: 12, day: 10 },
  'new-year': { month: 1, day: 1 },
  ashura: { month: 1, day: 10 },
};

export interface CalendarDay {
  date: string;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  hijri: HijriDate & { text: string };
  /** Recommended voluntary fasts on this day (empty in Ramadan and on forbidden days). */
  fasts: FastKind[];
  /** Fasting is forbidden on this day. */
  forbidden: ForbiddenKind | null;
  /** A day of Ramadan: the obligatory fast. */
  ramadan: boolean;
  /** Significant days that fall on this date. */
  events: IslamicEvent[];
}

function weekdayOf(date: CivilDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

function forbiddenOf(h: HijriDate): ForbiddenKind | null {
  if (h.month === 10 && h.day === 1) return 'eid-al-fitr';
  if (h.month === 12 && h.day === 10) return 'eid-al-adha';
  if (h.month === 12 && h.day >= 11 && h.day <= 13) return 'tashriq';
  return null;
}

function fastsOf(h: HijriDate, weekday: number): FastKind[] {
  const fasts: FastKind[] = [];
  if (weekday === 1 || weekday === 4) fasts.push('monday-thursday');
  if (h.day >= 13 && h.day <= 15) fasts.push('white-days');
  if (h.month === 12 && h.day <= 8) fasts.push('dhulhijjah');
  if (h.month === 12 && h.day === 9) fasts.push('arafah');
  if (h.month === 1 && (h.day === 9 || h.day === 10)) fasts.push('tasua-ashura');
  if (h.month === 10 && h.day >= 2) fasts.push('shawwal');
  return fasts;
}

/** Everything the calendar knows about one civil day. */
export function calendarDay(date: CivilDate): CalendarDay {
  const hijri = hijriOf(date);
  const weekday = weekdayOf(date);
  const forbidden = forbiddenOf(hijri);
  const ramadan = hijri.month === 9;
  const events = ISLAMIC_EVENTS.filter((e) => EVENT_HIJRI[e].month === hijri.month && EVENT_HIJRI[e].day === hijri.day);
  return {
    date: isoDate(date),
    weekday,
    hijri: { ...hijri, text: formatHijri(hijri) },
    fasts: forbidden || ramadan ? [] : fastsOf(hijri, weekday),
    forbidden,
    ramadan,
    events,
  };
}

/** `count` consecutive days from `from`. */
export function calendarRange(from: CivilDate, count: number): CalendarDay[] {
  return Array.from({ length: count }, (_, i) => calendarDay(addDays(from, i)));
}

export interface UpcomingEvent {
  event: IslamicEvent;
  date: string;
  hijri: string;
  /** Whole days from `from` (0 = that day). */
  daysUntil: number;
  /** The date is the Umm al-Qura estimate, not Diyanet's published calendar. */
  estimated: boolean;
}

/** How far ahead to look: more than a Hijri year, so every event has a next occurrence. */
export const LOOKAHEAD_DAYS = 400;

/** The next occurrence (from `from`, inclusive) of every event, soonest first. */
export function upcomingEvents(from: CivilDate, days: CalendarDay[] = calendarRange(from, LOOKAHEAD_DAYS)): UpcomingEvent[] {
  const out: UpcomingEvent[] = [];
  for (const event of ISLAMIC_EVENTS) {
    const index = days.findIndex((d) => d.events.includes(event));
    if (index === -1) continue;
    const day = days[index];
    out.push({ event, date: day.date, hijri: day.hijri.text, daysUntil: index, estimated: day.hijri.estimated });
  }
  return out.sort((a, b) => a.daysUntil - b.daysUntil || ISLAMIC_EVENTS.indexOf(a.event) - ISLAMIC_EVENTS.indexOf(b.event));
}

/**
 * What a reminder the evening before `tomorrow` announces, per reminder setting. The six days
 * of Shawwal are announced once, on the evening of Eid al-Fitr (tomorrow = 2 Shawwal), not on
 * every evening of the month.
 */
export interface EveningReminder {
  'fast-monday-thursday': boolean;
  'fast-white-days': boolean;
  /** Arafah, Tasu'a and Ashura, the first days of Dhu al-Hijjah, the six days of Shawwal. */
  'fast-sunnah': FastKind[];
  'islamic-events': IslamicEvent[];
}

export function eveningReminder(tomorrow: CalendarDay): EveningReminder {
  const sunnah = tomorrow.fasts.filter(
    (k) => k === 'arafah' || k === 'tasua-ashura' || k === 'dhulhijjah' || (k === 'shawwal' && tomorrow.hijri.day === 2),
  );
  return {
    'fast-monday-thursday': tomorrow.fasts.includes('monday-thursday'),
    'fast-white-days': tomorrow.fasts.includes('white-days'),
    'fast-sunnah': sunnah,
    'islamic-events': tomorrow.events,
  };
}

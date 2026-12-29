/**
 * Push notification text (Swedish DRAFTS, pending Noor's wording review) and the payload shape
 * the service worker receives: { title, body, url, tag }.
 *
 * Every string lives in PUSH_TEXT. No test checks any of this text.
 */

import { PRAYER_LABELS, type PrayerKey } from '../prayer/timetable.ts';
import type { FastKind, IslamicEvent } from '../prayer/islamicCalendar.ts';
import { IQAMAH_SOON_MINUTES, JUMUAH, type EventId, type PrayerMoment, type PushOccurrence } from './events.ts';

export const PUSH_TEXT = {
  url: '/',
  prayerLabel: PRAYER_LABELS satisfies Record<PrayerKey | 'sunrise', string>,
  messages: {
    begins: { title: '{prayer} {time}', body: 'Bönetiden börjar nu' },
    'iqamah-soon': { title: '{prayer} · Iqamah {time}', body: 'Iqamah om {minutes} min' },
    iqamah: { title: '{prayer} · Iqamah {time}', body: 'Iqamah nu' },
    'last-third': { title: 'Sista tredjedelen börjar', body: 'Sista tredjedelen av natten börjar nu' },
    sunrise: { title: 'Soluppgång {time}', body: 'Soluppgång {time} – Fajr-tiden slutar' },
    jumuah: { title: "Jumu'ah {time}", body: 'Fredagsbönen börjar om {minutes} min' },
  },
  /** The evening-before calendar reminders (fasting days and events). */
  calendar: {
    url: '/kalender',
    fastTitle: 'Fasta i morgon',
    fastBody: '{fasts} · {hijri}',
    eventBodyWithFast: 'Fasta i morgon: {fasts} · {hijri}',
    eventBody: '{hijri}',
    separator: ' · ',
    fastLabel: {
      'monday-thursday': '{weekday}',
      'white-days': 'De vita dagarna',
      dhulhijjah: 'Dhul-Hijjahs första dagar',
      arafah: 'Arafah-dagen',
      'tasua-ashura': "Tasu'a och Ashura",
      shawwal: 'Sex dagar i Shawwal',
    } satisfies Record<FastKind, string>,
    weekday: ['Söndag', 'Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag'],
    eventTitle: {
      ramadan: 'Ramadan börjar i morgon',
      'last-ten-nights': 'De sista tio nätterna börjar i kväll',
      'eid-al-fitr': 'Eid al-Fitr i morgon',
      dhulhijjah: 'Dhul-Hijjahs tio dagar börjar i morgon',
      arafah: 'Arafah-dagen i morgon',
      'eid-al-adha': 'Eid al-Adha i morgon',
      'new-year': 'Islamiskt nyår i morgon',
      ashura: 'Ashura i morgon',
    } satisfies Record<IslamicEvent, string>,
  },
} as const;

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

type TemplateKey = keyof typeof PUSH_TEXT.messages;

function templateKeyOf(eventId: EventId): TemplateKey {
  if (eventId.endsWith('-begins')) return 'begins';
  if (eventId.endsWith('-iqamah-soon')) return 'iqamah-soon';
  if (eventId.endsWith('-iqamah')) return 'iqamah';
  return eventId as 'last-third' | 'sunrise' | 'jumuah'; // calendar ids never get here (buildPayload)
}

/**
 * One push for the evening's calendar reminders a subscriber asked for: the events (if any) in
 * the title, the fasts in the body, with tomorrow's Hijri date.
 */
export function buildCalendarPayload(occurrences: PushOccurrence[]): PushPayload {
  const text = PUSH_TEXT.calendar;
  const withCalendar = occurrences.filter((o) => o.calendar);
  if (withCalendar.length === 0) throw new Error('no calendar occurrences');
  const first = withCalendar[0].calendar!;
  const fasts = [...new Set(withCalendar.flatMap((o) => o.calendar!.fasts))];
  const events = [...new Set(withCalendar.flatMap((o) => o.calendar!.events))];
  const fastText = fasts
    .map((kind) => fill(text.fastLabel[kind], { weekday: text.weekday[first.weekday] }))
    .join(text.separator);
  const values = { fasts: fastText, hijri: first.hijri };
  const title = events.length > 0 ? events.map((e) => text.eventTitle[e]).join(text.separator) : text.fastTitle;
  const body =
    events.length === 0 ? fill(text.fastBody, values) : fasts.length > 0 ? fill(text.eventBodyWithFast, values) : fill(text.eventBody, values);
  return { title, body, url: text.url, tag: withCalendar[0].key };
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

export function buildPayload(occurrence: PushOccurrence): PushPayload {
  if (occurrence.calendar) return buildCalendarPayload([occurrence]);
  const message = PUSH_TEXT.messages[templateKeyOf(occurrence.eventId)];
  const values: Record<string, string | number> = {
    prayer: occurrence.prayer ? PUSH_TEXT.prayerLabel[occurrence.prayer] : '',
    time: occurrence.time ?? occurrence.begins ?? '',
    minutes: occurrence.eventId === 'jumuah' ? (occurrence.minutesBefore ?? JUMUAH.minutesBeforeKhutbah) : IQAMAH_SOON_MINUTES,
  };
  return {
    title: fill(message.title, values),
    body: fill(message.body, values),
    url: PUSH_TEXT.url,
    tag: occurrence.key,
  };
}

/** Order of prayer moments when several fall in the same minute: begins > iqamah-soon > iqamah. */
const MOMENT_RANK: Record<PrayerMoment, number> = { begins: 0, 'iqamah-soon': 1, iqamah: 2 };

function rankOf(occurrence: PushOccurrence): number {
  const moment = (Object.keys(MOMENT_RANK) as PrayerMoment[]).find((m) => occurrence.eventId === `${occurrence.prayer}-${m}`);
  return moment ? MOMENT_RANK[moment] : 0;
}

/**
 * One push for several occurrences that share an instant (e.g. dhuhr-begins and
 * dhuhr-iqamah-soon): the title and tag come from the highest-ranked occurrence (begins), the
 * body from the lowest-ranked one (iqamah-soon). With a single occurrence this is buildPayload.
 */
export function buildCombinedPayload(occurrences: PushOccurrence[]): PushPayload {
  if (occurrences.length === 0) throw new Error('no occurrences to combine');
  if (occurrences.every((o) => o.calendar)) return buildCalendarPayload(occurrences);
  const ranked = [...occurrences].sort((a, b) => rankOf(a) - rankOf(b));
  const primary = buildPayload(ranked[0]);
  const secondary = buildPayload(ranked[ranked.length - 1]);
  return { title: primary.title, body: secondary.body, url: primary.url, tag: primary.tag };
}

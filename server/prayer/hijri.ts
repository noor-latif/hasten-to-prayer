/**
 * The Hijri calendar the Bönetider page follows: Diyanet's published month starts (Noor,
 * 2026-12-22), the calendar Göteborgs moské and Islamiska Förbundet use.
 *
 * data/diyanet-hijri.json lists the Gregorian date of day 1 of every month Diyanet has published
 * (1 Rajab 1446 = 2025-01-01 onwards). A date inside the table gets Diyanet's Hijri date. A date
 * outside it falls back to the Umm al-Qura calculation and is marked `estimated`: Diyanet and
 * Umm al-Qura differ by a day in about one month in nine.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { CivilDate } from './engine.ts';

export interface HijriDate {
  year: number;
  /** 1 = Muharram … 9 = Ramadan, 10 = Shawwal, 12 = Dhu al-Hijjah. */
  month: number;
  day: number;
  /** True when the date is the Umm al-Qura calculation (outside Diyanet's published table). */
  estimated: boolean;
}

/** Month names as every page, widget and push shows them ("13 Rajab 1448"). */
export const HIJRI_MONTHS_SV = [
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
] as const;

interface MonthStart {
  year: number;
  month: number;
  /** Day number since 1970-01-01 of day 1 of the month. */
  startDay: number;
}

interface DiyanetFile {
  monthStarts: { year: number; month: number; start: string }[];
}

const DAY_MS = 86_400_000;

function dayNumber(date: CivilDate): number {
  return Date.UTC(date.year, date.month - 1, date.day) / DAY_MS;
}

let table: MonthStart[] | null = null;

/** Diyanet's month starts in date order (loaded once per process). */
export function diyanetMonthStarts(): readonly MonthStart[] {
  if (table) return table;
  const file = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, 'data', 'diyanet-hijri.json'), 'utf8'),
  ) as DiyanetFile;
  table = file.monthStarts
    .map(({ year, month, start }) => {
      const [y, m, d] = start.split('-').map(Number);
      return { year, month, startDay: dayNumber({ year: y, month: m, day: d }) };
    })
    .sort((a, b) => a.startDay - b.startDay);
  return table;
}

const umalqura = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
  day: 'numeric',
  month: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

function umalquraOf(date: CivilDate): HijriDate {
  const parts = umalqura.formatToParts(new Date(Date.UTC(date.year, date.month - 1, date.day, 12)));
  const value = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: value('year'), month: value('month'), day: value('day'), estimated: true };
}

/** The Hijri date of a civil day: Diyanet's when published, else the Umm al-Qura estimate. */
export function hijriOf(date: CivilDate): HijriDate {
  const starts = diyanetMonthStarts();
  const n = dayNumber(date);
  // Index of the last month that starts on or before the date.
  let lo = 0;
  let hi = starts.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid].startDay <= n) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found === -1) return umalquraOf(date);
  const month = starts[found];
  const day = n - month.startDay + 1;
  // The table's last month has no known end: only days 1–29 are certain (a month has 29 or 30).
  if (found === starts.length - 1 && day > 29) return umalquraOf(date);
  if (day > 30) return umalquraOf(date);
  return { year: month.year, month: month.month, day, estimated: false };
}

/** "13 Rajab 1448". */
export function formatHijri(hijri: HijriDate): string {
  return `${hijri.day} ${HIJRI_MONTHS_SV[hijri.month - 1]} ${hijri.year}`;
}


/**
 * The Sunnicentret Göteborg timetable and the day model the prayer-times API serves.
 *
 * Data (both public, fetched 2026-12-19):
 *  - data/sunnicentret-2026.csv — the mosque plugin's export
 *    (https://www.sunnicentret.se/wp-json/dpt/v1/prayertime?filter=download_timetable).
 *    "*_jamah" columns are the mosque's jamaah times ("Börjar" on the wall display).
 *  - data/shuruk-2026.json — the Shuruk ("Soluppgång") column of the mosque's printed 2026
 *    monthly timetable posters, 5–9 minutes before the calculated sunrise.
 *
 * The wall display shows Börjar = jamah, Iqamah = Börjar + 30/10/5/5/5 minutes, Soluppgång =
 * Shuruk, and counts down to the next Börjar among the five prayers (Soluppgång is not a
 * prayer; after Isha the next is tomorrow's Fajr). Dates outside the published year use the
 * calculation in engine.ts, corrected with the timetable's own differences (correctedTimes).
 */

import fs from 'node:fs';
import path from 'node:path';
import { computeTimes, fromMinutes, toMinutes, type CivilDate } from './engine.ts';
import { formatHijri, hijriOf } from './hijri.ts';

export const PRAYER_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type PrayerKey = (typeof PRAYER_KEYS)[number];

export const PRAYER_LABELS: Record<PrayerKey | 'sunrise', string> = {
  fajr: 'Fajr',
  dhuhr: 'Dhuhr',
  asr: 'Asr',
  maghrib: 'Maghrib',
  isha: 'Isha',
  sunrise: 'Soluppgång',
};

/** Iqamah column offsets in minutes after Börjar (read off the wall display photo, 2026-12-19). */
export const IQAMAH_OFFSETS: Record<PrayerKey, number> = {
  fajr: 30,
  dhuhr: 10,
  asr: 5,
  maghrib: 5,
  isha: 5,
};

/** Göteborgs moské prints "Iqamah är cirka 10 minuter efter azan för alla böner" on its 2026 timetable. */
const GOTEBORGSMOSKE_IQAMAH_OFFSETS: Record<PrayerKey, number> = {
  fajr: 10,
  dhuhr: 10,
  asr: 10,
  maghrib: 10,
  isha: 10,
};

/**
 * The two Göteborg timetables the page can show. Both are for Göteborg; the choice is which
 * mosque's published timetable is followed.
 *  - sunnicentret: Islamiska Sunni Centret (the original source). Börjar is the mosque's jamah
 *    time, Soluppgång the printed posters' Shuruk, Iqamah Börjar + 30/10/5/5/5.
 *  - goteborgsmoske: Göteborgs moské (Myntgatan 4). Its 2026 PDF (data/goteborgsmoske-2026.csv,
 *    parsed from https://www.goteborgsmoske.se/bonetider/bonetider_2026.pdf, which names
 *    www.awqatsalah.com as its source) is the Diyanet / Islamiska Förbundet table: Fajr, sunrise,
 *    Dhuhr, Asr, Maghrib and Isha equal Islamiska Förbundet's 2026 Göteborg rows on every
 *    non-Friday (checked 2026-12-22), and the mosque sets Friday's Dhuhr to the Jumu'ah azan
 *    (12:15 winter time, 13:15 summer time) instead. Iqamah is 10 minutes after every azan.
 */
export const TIMETABLE_SOURCE_IDS = ['sunnicentret', 'goteborgsmoske'] as const;
export type TimetableSourceId = (typeof TIMETABLE_SOURCE_IDS)[number];
export const DEFAULT_TIMETABLE_SOURCE: TimetableSourceId = 'sunnicentret';

export interface TimetableSource {
  id: TimetableSourceId;
  /** City shown in the API and the picker. */
  city: string;
  /** Mosque whose published timetable this is. */
  mosque: string;
  iqamahOffsets: Record<PrayerKey, number>;
  /**
   * The Jumu'ah reminder rule. `fixed`: a khutbah time on every Friday (Sunnicentret, 12:30).
   * `friday-dhuhr`: Friday's Dhuhr row is the Jumu'ah azan (Göteborgs moské prints 12:15 winter
   * time, 13:15 summer time in the timetable itself).
   */
  jumuah:
    | { kind: 'fixed'; khutbahTime: string; minutesBeforeKhutbah: number }
    | { kind: 'friday-dhuhr'; minutesBefore: number };
}

export const TIMETABLE_SOURCES: Record<TimetableSourceId, TimetableSource> = {
  sunnicentret: {
    id: 'sunnicentret',
    city: 'Göteborg',
    mosque: 'Sunnicentret',
    iqamahOffsets: IQAMAH_OFFSETS,
    jumuah: { kind: 'fixed', khutbahTime: '12:30', minutesBeforeKhutbah: 30 },
  },
  goteborgsmoske: {
    id: 'goteborgsmoske',
    city: 'Göteborg',
    mosque: 'Göteborgs moské',
    iqamahOffsets: GOTEBORGSMOSKE_IQAMAH_OFFSETS,
    jumuah: { kind: 'friday-dhuhr', minutesBefore: 30 },
  },
};

export function isTimetableSourceId(value: unknown): value is TimetableSourceId {
  return typeof value === 'string' && (TIMETABLE_SOURCE_IDS as readonly string[]).includes(value);
}

export const WEEKDAYS_SV = ['Söndag', 'Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag'] as const;
export const WEEKDAYS_SV_SHORT = ['Sön', 'Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör'] as const;
export const MONTHS_SV = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'] as const;

export interface TimetableRow {
  key: PrayerKey | 'sunrise';
  label: string;
  begins: string;
  iqamah: string | null;
  /** The Börjar time as an exact instant, ISO with the Stockholm offset of that moment. */
  at: string;
  /** The Iqamah time as an exact instant (null for Soluppgång). */
  iqamahAt: string | null;
}

export interface PrayerDay {
  date: string;
  weekday: string;
  rows: TimetableRow[];
  source: 'timetable' | 'calculated';
}

export interface NextPrayer {
  key: PrayerKey;
  label: string;
  begins: string;
  iqamah: string;
  /** Local time of the next Börjar, as an ISO timestamp with the Stockholm offset. */
  at: string;
  /** Local time of its Iqamah, as an ISO timestamp with the Stockholm offset. */
  iqamahAt: string;
  /** Real seconds until `at` (correct across the daylight-saving switches). */
  remainingSeconds: number;
}

/** The prayer whose time it is now: the last Börjar at or before the moment (maybe yesterday's Isha). */
export interface PreviousPrayer {
  key: PrayerKey;
  label: string;
  begins: string;
  iqamah: string;
  at: string;
  iqamahAt: string;
  /** Real seconds since `at`. */
  elapsedSeconds: number;
}

/**
 * The night that ends at a day's Fajr: from astronomical sunset the evening before to the
 * calculated Fajr, with the start of its last third (two thirds of the night, rounded up to the
 * whole minute). Computed on real instants, so it is right on the nights the clocks change.
 */
export interface NightInfo {
  /** Astronomical sunset on the day before (engine computeTimes(D-1).Sunset). */
  start: string;
  /** Calculated Fajr on the day (engine computeTimes(D).Fajr). */
  end: string;
  /** start + 2/3 × (end − start), rounded up to the whole minute. */
  lastThird: string;
  /** Stockholm wall time of lastThird, "HH:MM". */
  lastThirdBegins: string;
}

export function nightOf(date: CivilDate): NightInfo {
  const before = addDays(date, -1);
  const startMs = stockholmInstant(before, toMinutes(computeTimes(before).Sunset) * 60);
  const endMs = stockholmInstant(date, toMinutes(computeTimes(date).Fajr) * 60);
  const thirdMs = startMs + Math.ceil(((endMs - startMs) * 2) / 3 / 60000) * 60000;
  const lastThird = stockholmIso(thirdMs);
  return { start: stockholmIso(startMs), end: stockholmIso(endMs), lastThird, lastThirdBegins: lastThird.slice(11, 16) };
}

/** The timetable source of a data set; hand-built fixtures without one are Sunnicentret. */
export function sourceOf(data: TimetableData): TimetableSource {
  return data.source ?? TIMETABLE_SOURCES.sunnicentret;
}

export interface TimetableData {
  /** Which mosque's timetable this is (absent in hand-built test fixtures: Sunnicentret). */
  source?: TimetableSource;
  csv: Record<string, Record<string, string>>;
  /** Printed Shuruk ("Soluppgång") where it differs from the table's own sunrise column. */
  shuruk: Record<string, string>;
}

export function parseCsv(text: string): Record<string, Record<string, string>> {
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0].split(',');
  const rows: Record<string, Record<string, string>> = {};
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const row: Record<string, string> = {};
    head.forEach((h, i) => (row[h] = cells[i]));
    rows[row.d_date] = row;
  }
  return rows;
}

const cached = new Map<TimetableSourceId, TimetableData>();

/**
 * Loads the bundled timetable files once per process. Both CSVs use the same column names
 * (`*_jamah` = the published prayer times, `sunrise`); Göteborgs moské has no separate poster
 * Shuruk, so its table's own sunrise column is used.
 */
export function loadTimetable(source: TimetableSourceId = DEFAULT_TIMETABLE_SOURCE): TimetableData {
  const hit = cached.get(source);
  if (hit) return hit;
  const dir = path.join(import.meta.dirname, 'data');
  const data: TimetableData =
    source === 'goteborgsmoske'
      ? { source: TIMETABLE_SOURCES.goteborgsmoske, csv: parseCsv(fs.readFileSync(path.join(dir, 'goteborgsmoske-2026.csv'), 'utf8')), shuruk: {} }
      : {
          source: TIMETABLE_SOURCES.sunnicentret,
          csv: parseCsv(fs.readFileSync(path.join(dir, 'sunnicentret-2026.csv'), 'utf8')),
          shuruk: JSON.parse(fs.readFileSync(path.join(dir, 'shuruk-2026.json'), 'utf8')) as Record<string, string>,
        };
  cached.set(source, data);
  return data;
}

export function isoDate(date: CivilDate): string {
  return `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

export function parseIsoDate(iso: string): CivilDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return { year, month, day };
}

/** Parses a month in YYYY-MM form (a real month 01–12, year 1000–9999). */
export function parseIsoMonth(iso: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(iso);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 1000) return null;
  return { year, month };
}

/** Number of days in a calendar month. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDays(date: CivilDate, days: number): CivilDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** The current civil date and seconds since local midnight in Europe/Stockholm. */
export function stockholmNow(nowMs: number = Date.now()): { date: CivilDate; seconds: number; iso: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(nowMs));
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const date: CivilDate = { year: get('year'), month: get('month'), day: get('day') };
  const seconds = get('hour') * 3600 + get('minute') * 60 + get('second');
  return { date, seconds, iso: isoDate(date) };
}

const OFFSET_FORMAT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset' });

/** Minutes east of UTC in Stockholm at an instant (60 in winter, 120 in summer). */
export function stockholmOffsetMinutesAt(ms: number): number {
  const name = OFFSET_FORMAT.formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+01:00';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 60;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/**
 * The instant (epoch ms) of a Stockholm wall-clock time: `seconds` after local midnight on `date`.
 * Correct on the daylight-saving switch days; seconds may exceed a day (they roll into the next date).
 */
export function stockholmInstant(date: CivilDate, seconds: number): number {
  const naive = Date.UTC(date.year, date.month - 1, date.day) + seconds * 1000;
  const first = naive - stockholmOffsetMinutesAt(naive) * 60000;
  return naive - stockholmOffsetMinutesAt(first) * 60000;
}

/** An instant as an ISO timestamp in Stockholm local time with its offset: "2026-12-19T13:19:00+01:00". */
export function stockholmIso(ms: number): string {
  const offset = stockholmOffsetMinutesAt(ms);
  const local = new Date(ms + offset * 60000).toISOString().slice(0, 19);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** Day of the week of a civil date, 0 = Sunday … 5 = Friday. */
function weekdayOf(date: CivilDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

/**
 * Göteborgs moské's Friday Dhuhr is its Jumu'ah azan: 12:15 in winter time, 13:15 in summer time
 * (as printed every Friday of its 2026 timetable).
 */
function jumuahAzan(date: CivilDate): string {
  const summer = stockholmOffsetMinutesAt(stockholmInstant(date, 12 * 3600)) === 120;
  return summer ? '13:15' : '12:15';
}

/** The year of the bundled timetable, which also corrects the calculation for every other year. */
const REFERENCE_YEAR = 2026;

/**
 * Times for a day outside the timetable. The bare calculation is not the mosque's timetable: it puts
 * Maghrib 5-9 minutes too early and sunrise 6-8 minutes too late, and summer Fajr and Isha up to 48
 * minutes off. So each time gets the difference the timetable had to the same calculation on that
 * calendar day in the reference year. Differences are wall clock against wall clock on one day, so
 * they carry no daylight-saving shift into a year that switches on other dates.
 * Checked 2026-12-21 against the published 2027 table for Göteborg: at most 1 minute off for sunrise,
 * Dhuhr, Asr and Maghrib and 4 for Fajr. Isha keeps the mosque's own later time.
 */
function correctedTimes(date: CivilDate, data: TimetableData): { begins: Record<PrayerKey, string>; sunrise: string } {
  const t = computeTimes(date);
  const reference: CivilDate = {
    year: REFERENCE_YEAR,
    month: date.month,
    day: Math.min(date.day, daysInMonth(REFERENCE_YEAR, date.month)),
  };
  const iso = isoDate(reference);
  const row = data.csv[iso];
  const jumuahRule = sourceOf(data).jumuah;
  // A timetable whose Friday Dhuhr is the Jumu'ah azan cannot correct Dhuhr from a reference Friday:
  // take the day before instead (still the same month's sun to within a minute).
  const dhuhrReference: CivilDate =
    jumuahRule.kind === 'friday-dhuhr' && weekdayOf(reference) === 5 ? addDays(reference, reference.day > 1 ? -1 : 1) : reference;
  const dhuhrRow = data.csv[isoDate(dhuhrReference)] ?? row;
  if (!row) {
    return { begins: { fajr: t.Fajr, dhuhr: t.Dhuhr, asr: t.Asr, maghrib: t.Maghrib, isha: t.Isha }, sunrise: t.Sunrise };
  }
  const r = computeTimes(reference);
  const rDhuhr = dhuhrReference === reference ? r : computeTimes(dhuhrReference);
  const correct = (time: string, published: string, calculated: string): string => {
    // Shortest way round the clock: a calculated summer Isha can lie after midnight.
    const difference = ((toMinutes(published) - toMinutes(calculated) + 2160) % 1440) - 720;
    return fromMinutes((toMinutes(time) + difference + 1440) % 1440);
  };
  return {
    begins: {
      fajr: correct(t.Fajr, row.fajr_jamah, r.Fajr),
      dhuhr:
        jumuahRule.kind === 'friday-dhuhr' && weekdayOf(date) === 5
          ? jumuahAzan(date)
          : correct(t.Dhuhr, dhuhrRow.zuhr_jamah, rDhuhr.Dhuhr),
      asr: correct(t.Asr, row.asr_jamah, r.Asr),
      maghrib: correct(t.Maghrib, row.maghrib_jamah, r.Maghrib),
      isha: correct(t.Isha, row.isha_jamah, r.Isha),
    },
    sunrise: correct(t.Sunrise, data.shuruk[iso] ?? row.sunrise, r.Sunrise),
  };
}

function buildRows(date: CivilDate, data: TimetableData): { rows: TimetableRow[]; source: PrayerDay['source'] } {
  const iso = isoDate(date);
  const row = data.csv[iso];
  let begins: Record<PrayerKey, string>;
  let sunrise: string;
  let source: PrayerDay['source'] = 'timetable';
  if (row) {
    begins = {
      fajr: row.fajr_jamah.slice(0, 5),
      dhuhr: row.zuhr_jamah.slice(0, 5),
      asr: row.asr_jamah.slice(0, 5),
      maghrib: row.maghrib_jamah.slice(0, 5),
      isha: row.isha_jamah.slice(0, 5),
    };
    sunrise = data.shuruk[iso] ?? row.sunrise.slice(0, 5);
  } else {
    ({ begins, sunrise } = correctedTimes(date, data));
    source = 'calculated';
  }
  // A late summer Isha could pass midnight in the calculation (e.g. "00:04"): it belongs to this day.
  const dhuhrMinutes = toMinutes(begins.dhuhr);
  const secondsOf = (hhmm: string, afterNoon: boolean): number =>
    (toMinutes(hhmm) + (afterNoon && toMinutes(hhmm) < dhuhrMinutes ? 1440 : 0)) * 60;
  const prayerRow = (key: PrayerKey): TimetableRow => {
    const afterNoon = key !== 'fajr';
    const beginsSeconds = secondsOf(begins[key], afterNoon);
    const iqamahSeconds = beginsSeconds + sourceOf(data).iqamahOffsets[key] * 60;
    return {
      key,
      label: PRAYER_LABELS[key],
      begins: begins[key],
      iqamah: fromMinutes(iqamahSeconds / 60),
      at: stockholmIso(stockholmInstant(date, beginsSeconds)),
      iqamahAt: stockholmIso(stockholmInstant(date, iqamahSeconds)),
    };
  };
  const rows: TimetableRow[] = [
    prayerRow('fajr'),
    {
      key: 'sunrise',
      label: PRAYER_LABELS.sunrise,
      begins: sunrise,
      iqamah: null,
      at: stockholmIso(stockholmInstant(date, toMinutes(sunrise) * 60)),
      iqamahAt: null,
    },
    prayerRow('dhuhr'),
    prayerRow('asr'),
    prayerRow('maghrib'),
    prayerRow('isha'),
  ];
  return { rows, source };
}

/** One day of the timetable. */
export function buildDay(date: CivilDate, data: TimetableData = loadTimetable()): PrayerDay {
  const { rows, source } = buildRows(date, data);
  const weekday = WEEKDAYS_SV[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()];
  return { date: isoDate(date), weekday, rows, source };
}

/** "Lör 19 dec" — the compact date for small widgets. */
export function shortDate(date: CivilDate): string {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day));
  return `${WEEKDAYS_SV_SHORT[d.getUTCDay()]} ${date.day} ${MONTHS_SV[date.month - 1]}`;
}

/** "Lör" — the short weekday for the month table. */
export function shortWeekday(date: CivilDate): string {
  return WEEKDAYS_SV_SHORT[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()];
}

/** The moment `nowSeconds` after local midnight on `date` (or the real moment, when given). */
function momentOf(date: CivilDate, nowSeconds: number, nowMs?: number): number {
  return nowMs ?? stockholmInstant(date, nowSeconds);
}

function prayersOf(day: PrayerDay): (TimetableRow & { key: PrayerKey })[] {
  return day.rows.filter((r): r is TimetableRow & { key: PrayerKey } => r.key !== 'sunrise');
}

/**
 * The next prayer (a Börjar time) strictly after the moment, looking into tomorrow when today's
 * are all past. The moment is `nowSeconds` after local midnight on `date`; pass `nowMs` (the real
 * instant) for the live countdown. `remainingSeconds` is real elapsed time, so it is right on the
 * nights the clocks change.
 */
export function nextPrayer(
  date: CivilDate,
  nowSeconds: number,
  data: TimetableData = loadTimetable(),
  nowMs?: number,
): NextPrayer {
  const now = momentOf(date, nowSeconds, nowMs);
  const candidates = [...prayersOf(buildDay(date, data)), prayersOf(buildDay(addDays(date, 1), data))[0]];
  const row = candidates.find((r) => Date.parse(r.at) > now) ?? candidates[candidates.length - 1];
  return {
    key: row.key,
    label: row.label,
    begins: row.begins,
    iqamah: row.iqamah as string,
    at: row.at,
    iqamahAt: row.iqamahAt as string,
    // Whole seconds rounded up: a positive sub-second interval shows 1, and 0 only at or after
    // the boundary.
    remainingSeconds: Math.max(0, Math.ceil((Date.parse(row.at) - now) / 1000)),
  };
}

/** The prayer whose time it is at the moment: the last Börjar at or before it (maybe yesterday's Isha). */
export function previousPrayer(
  date: CivilDate,
  nowSeconds: number,
  data: TimetableData = loadTimetable(),
  nowMs?: number,
): PreviousPrayer {
  const now = momentOf(date, nowSeconds, nowMs);
  const yesterday = prayersOf(buildDay(addDays(date, -1), data));
  const candidates = [yesterday[yesterday.length - 1], ...prayersOf(buildDay(date, data))];
  const row = candidates.filter((r) => Date.parse(r.at) <= now).pop() ?? candidates[0];
  return {
    key: row.key,
    label: row.label,
    begins: row.begins,
    iqamah: row.iqamah as string,
    at: row.at,
    iqamahAt: row.iqamahAt as string,
    elapsedSeconds: Math.round((now - Date.parse(row.at)) / 1000),
  };
}

/**
 * "13 Rajab 1448": the Hijri date by Diyanet's published calendar (hijri.ts), the Umm al-Qura
 * estimate outside it.
 */
export function hijriDate(date: CivilDate): string {
  return formatHijri(hijriOf(date));
}

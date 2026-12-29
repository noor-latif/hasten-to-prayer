/**
 * Prayer-time calculation for Islamiska Sunni Centret, Göteborg (Sunnicentret).
 *
 * A port of the calculation that produces the mosque's published timetable:
 * the WordPress plugin "Daily Prayer Time for Mosques" computes a year of times with
 * islamic-network/prayer-times (a PHP port of PrayTimes.js 2.3). The settings the mosque
 * stores, read from the plugin's public REST export on 2026-12-19:
 *
 *   location      Göteborg, latitude 57.75, longitude 12.00 (the plugin's city row)
 *   method        Muslim World League: Fajr 18°, Isha 17°
 *   Asr           standard (shadow factor 1)
 *   high latitude angle based (angle / 60 of the night)
 *   timezone      Europe/Stockholm
 *
 * With these settings the engine reproduces the plugin's stored adhan ("begins") times for
 * every day of 2026: Fajr, Sunrise, Dhuhr, Maghrib and Isha to the minute, Asr within ±3
 * minutes (the plugin computes Asr from a Julian date that includes the server clock's time of
 * day). The wall display shows the mosque's own jamaah times, not this adhan, so the engine is
 * the calculation behind the timetable and the fallback for dates the published table does not
 * cover.
 */

export interface PrayerLocation {
  latitude: number;
  longitude: number;
  /** Calculation method: Fajr and Isha angles in degrees. */
  fajrAngle: number;
  ishaAngle: number;
  /** Asr shadow factor: 1 standard, 2 Hanafi. */
  asrFactor: number;
  /** Angle-based high-latitude rule (angle / 60 of the night). */
  highLatitude: 'angle-based' | 'none';
}

export const GOTHENBURG: PrayerLocation = {
  latitude: 57.75,
  longitude: 12.0,
  fajrAngle: 18,
  ishaAngle: 17,
  asrFactor: 1,
  highLatitude: 'angle-based',
};

export interface PrayerTimes {
  Fajr: string;
  Sunrise: string;
  Dhuhr: string;
  Asr: string;
  Sunset: string;
  Maghrib: string;
  Isha: string;
}

export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

const dtr = (d: number): number => (d * Math.PI) / 180;
const rtd = (r: number): number => (r * 180) / Math.PI;
const dsin = (d: number): number => Math.sin(dtr(d));
const dcos = (d: number): number => Math.cos(dtr(d));
const dtan = (d: number): number => Math.tan(dtr(d));
const darcsin = (d: number): number => rtd(Math.asin(d));
const darccos = (d: number): number => rtd(Math.acos(d));
const darccot = (x: number): number => rtd(Math.atan(1 / x));
const darctan2 = (y: number, x: number): number => rtd(Math.atan2(y, x));

function fix(a: number, b: number): number {
  const r = a - b * Math.floor(a / b);
  return r < 0 ? r + b : r;
}
const fixAngle = (a: number): number => fix(a, 360);
const fixHour = (a: number): number => fix(a, 24);

/** Hours east of UTC for Europe/Stockholm on the given civil date. */
export function stockholmOffsetHours(date: CivilDate): number {
  const utcNoon = Date.UTC(date.year, date.month - 1, date.day, 12);
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset' }).formatToParts(
    new Date(utcNoon),
  );
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+01:00'; // "GMT+01:00"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 1;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) + Number(m[3]) / 60);
}

function julianDate(year: number, month: number, day: number): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + day + B - 1524.5;
}

function sunPosition(jd: number): { declination: number; equation: number } {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * dsin(g) + 0.02 * dsin(2 * g));
  const e = 23.439 - 0.00000036 * D;
  const RA = darctan2(dcos(e) * dsin(L), dcos(L)) / 15;
  const eqt = q / 15 - fixHour(RA);
  const decl = darcsin(dsin(e) * dsin(L));
  return { declination: decl, equation: eqt };
}

function formatHour(hours: number): string {
  const v = fixHour(hours + 0.5 / 60);
  const h = Math.floor(v);
  const m = Math.floor((v - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Compute the adhan times for a civil date at a location. */
export function computeTimes(date: CivilDate, loc: PrayerLocation = GOTHENBURG): PrayerTimes {
  const { year, month, day } = date;
  const lat = loc.latitude;
  const lng = loc.longitude;
  const tz = stockholmOffsetHours(date);
  const JD = julianDate(year, month, day);
  const jdBase = JD - lng / (15 * 24);

  const midDay = (time: number): number => {
    const eqt = sunPosition(jdBase + time).equation;
    return fixHour(12 - eqt);
  };

  const sunAngleTime = (angle: number, time: number, direction?: 'ccw'): number => {
    const decl = sunPosition(jdBase + time).declination;
    const noon = midDay(time);
    const p1 = -dsin(angle) - dsin(decl) * dsin(lat);
    const p2 = dcos(decl) * dcos(lat);
    let cosRange = p1 / p2;
    if (cosRange > 1) cosRange = 1;
    if (cosRange < -1) cosRange = -1;
    const t = (1 / 15) * darccos(cosRange);
    return noon + (direction === 'ccw' ? -t : t);
  };

  const asrTime = (factor: number, time: number): number => {
    const decl = sunPosition(jdBase + time).declination;
    const angle = -darccot(factor + dtan(Math.abs(lat - decl)));
    return sunAngleTime(angle, time);
  };

  const riseSetAngle = 0.833; // elevation 0
  const dayPortion = (h: number): number => h / 24;

  const times: Record<string, number> = {
    Fajr: sunAngleTime(loc.fajrAngle, dayPortion(5), 'ccw'),
    Sunrise: sunAngleTime(riseSetAngle, dayPortion(6), 'ccw'),
    Dhuhr: midDay(dayPortion(12)),
    Asr: asrTime(loc.asrFactor, dayPortion(13)),
    Sunset: sunAngleTime(riseSetAngle, dayPortion(18)),
    Maghrib: sunAngleTime(0, dayPortion(18)),
    Isha: sunAngleTime(loc.ishaAngle, dayPortion(18)),
  };

  // adjustTimes: longitude + timezone
  for (const k of Object.keys(times)) times[k] += tz - lng / 15;

  // High-latitude rule (angle / 60 of the night): Fajr before sunrise, Isha after sunset.
  // The library measures the "night" as timeDiff(Sunset, Sunrise) = fixHour(Sunrise - Sunset),
  // which is the length of the day; reproduced as is so the numbers match the plugin.
  if (loc.highLatitude === 'angle-based') {
    const nightTime = fixHour(times.Sunrise - times.Sunset);
    const adjust = (time: number, base: number, angle: number, direction?: 'ccw'): number => {
      const portion = (angle / 60) * nightTime;
      const diff = direction === 'ccw' ? fixHour(base - time) : fixHour(time - base);
      if (Number.isNaN(time) || diff > portion) return base + (direction === 'ccw' ? -portion : portion);
      return time;
    };
    times.Fajr = adjust(times.Fajr, times.Sunrise, loc.fajrAngle, 'ccw');
    times.Isha = adjust(times.Isha, times.Sunset, loc.ishaAngle);
    times.Maghrib = adjust(times.Maghrib, times.Sunset, 0);
  }

  const out = {} as Record<keyof PrayerTimes, string>;
  for (const k of Object.keys(times) as (keyof PrayerTimes)[]) out[k] = formatHour(times[k]);
  return out;
}

/** "HH:MM" to minutes since midnight. */
export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Minutes since midnight to "HH:MM" (wraps at 24h). */
export function fromMinutes(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Hours east of UTC in Stockholm at a real instant (60 in winter, 120 in summer). */
function stockholmOffsetHoursAt(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset' }).formatToParts(
    new Date(ms),
  );
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+01:00';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 1;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) + Number(m[3]) / 60);
}

/**
 * The real instant (epoch ms) of a Stockholm wall-clock time: `seconds` after local midnight on
 * `date`, resolved through the offset at that moment (two passes, so it is right on the nights
 * the clocks change). Mirrors `stockholmInstant` in timetable.ts.
 */
function stockholmInstantMs(date: CivilDate, seconds: number): number {
  const naive = Date.UTC(date.year, date.month - 1, date.day) + seconds * 1000;
  const first = naive - stockholmOffsetHoursAt(naive) * 3600000;
  return naive - stockholmOffsetHoursAt(first) * 3600000;
}

/** The sun's altitude in degrees at a real instant, at a location (refraction ignored). */
export function sunAltitudeAt(instantMs: number, loc: PrayerLocation = GOTHENBURG): number {
  const jd = instantMs / 86400000 + 2440587.5;
  const { declination, equation } = sunPosition(jd);
  const utcHours = (((instantMs % 86400000) + 86400000) % 86400000) / 3600000;
  const solar = utcHours + loc.longitude / 15 + equation;
  const hourAngle = 15 * (solar - 12);
  const sinAlt = dsin(loc.latitude) * dsin(declination) + dcos(loc.latitude) * dcos(declination) * dcos(hourAngle);
  return Math.round(darcsin(sinAlt) * 10) / 10;
}

const WALL = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** The Stockholm wall-clock date and time of an instant, "YYYY-MM-DD HH:MM". */
function stockholmWall(ms: number): string {
  const p = Object.fromEntries(WALL.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/**
 * The sun's altitude in degrees over the day at a location, sampled every `stepMinutes` of
 * Stockholm wall-clock time from 00:00 to 24:00 inclusive (refraction ignored). Each sample is
 * placed at its real instant, so the curve is right on the days the clocks change: in the spring
 * gap the nonexistent wall times sit at the instant the clocks jump, and in the autumn repeated
 * hour the samples take the second occurrence. Used to draw the day's sun path; the prayer times
 * above come from the same declination and equation of time.
 */
export function sunAltitudes(date: CivilDate, stepMinutes = 15, loc: PrayerLocation = GOTHENBURG): number[] {
  const iso = `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
  const out: number[] = [];
  for (let minutes = 0; minutes <= 1440; minutes += stepMinutes) {
    let instant = stockholmInstantMs(date, minutes * 60);
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    // A wall time that does not exist (the hour skipped when the clocks go forward): use the
    // instant the clocks jump to, so the curve stays continuous.
    if (minutes < 1440 && stockholmWall(instant) !== `${iso} ${hh}:${mm}`) {
      instant = stockholmInstantMs(date, (Math.floor(minutes / 60) + 1) * 3600);
    }
    out.push(sunAltitudeAt(instant, loc));
  }
  return out;
}

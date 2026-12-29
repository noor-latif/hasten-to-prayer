import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { computeTimes, sunAltitudeAt, sunAltitudes, toMinutes } from '../../server/prayer/engine.ts';
import {
  buildDay,
  loadTimetable,
  nextPrayer,
  nightOf,
  parseIsoDate,
  previousPrayer,
  shortDate,
  stockholmInstant,
  stockholmIso,
  stockholmNow,
  type NightInfo,
  type TimetableData,
} from '../../server/prayer/timetable.ts';
import { buildPrayerMonth, buildPrayerTimes, createPrayerRouter } from '../../server/routes/prayer.ts';

const data: TimetableData = loadTimetable();

// 2026-12-19 12:31:10 in Stockholm (CET, UTC+1) — the wall display photo.
const PHOTO_MOMENT = Date.UTC(2026, 11, 19, 11, 31, 10);

describe('prayer timetable: 2026-12-19 matches the Sunnicentret wall display', () => {
  it('builds the day with Börjar, Soluppgång and Iqamah', () => {
    const day = buildDay({ year: 2026, month: 12, day: 19 }, data);
    expect(day.source).toBe('timetable');
    expect(day.weekday).toBe('Lördag');
    const byKey = Object.fromEntries(day.rows.map((r) => [r.key, r]));
    expect(byKey.fajr).toMatchObject({ begins: '06:21', iqamah: '06:51' });
    expect(byKey.sunrise).toMatchObject({ begins: '08:46', iqamah: null });
    expect(byKey.dhuhr).toMatchObject({ begins: '12:14', iqamah: '12:24' });
    expect(byKey.asr).toMatchObject({ begins: '13:19', iqamah: '13:24' });
    expect(byKey.maghrib).toMatchObject({ begins: '15:32', iqamah: '15:37' });
    expect(byKey.isha).toMatchObject({ begins: '17:48', iqamah: '17:53' });
    expect(day.rows.map((r) => r.label)).toEqual(['Fajr', 'Soluppgång', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']);
  });

  it('at 12:31:10 the next prayer is Asr 13:19 with 47 min 50 s left', () => {
    const next = nextPrayer({ year: 2026, month: 12, day: 19 }, 12 * 3600 + 31 * 60 + 10, data);
    expect(next).toMatchObject({ key: 'asr', label: 'Asr', begins: '13:19', iqamah: '13:24', remainingSeconds: 2870 });
    expect(next.at).toBe('2026-12-19T13:19:00+01:00');
  });

  it('rolls over to tomorrow Fajr after Isha', () => {
    const next = nextPrayer({ year: 2026, month: 12, day: 19 }, 23 * 3600, data);
    expect(next.key).toBe('fajr');
    expect(next.at).toMatch(/^2026-12-20T06:2\d:00\+01:00$/);
    expect(next.remainingSeconds).toBeGreaterThan(0);
    expect(next.remainingSeconds).toBeLessThan(9 * 3600);
  });

  it('Soluppgång is never the next prayer', () => {
    const next = nextPrayer({ year: 2026, month: 12, day: 19 }, 7 * 3600, data);
    expect(next.key).toBe('dhuhr');
  });

  it('covers every day of 2026 with all six rows', () => {
    expect(Object.keys(data.csv)).toHaveLength(365);
    expect(Object.keys(data.shuruk)).toHaveLength(365);
    for (const iso of Object.keys(data.csv)) {
      const date = parseIsoDate(iso);
      expect(date, iso).not.toBeNull();
      const day = buildDay(date!, data);
      expect(day.rows, iso).toHaveLength(6);
      for (const r of day.rows) {
        expect(r.begins, `${iso} ${r.key}`).toMatch(/^\d{2}:\d{2}$/);
        if (r.key !== 'sunrise') expect(r.iqamah, `${iso} ${r.key}`).toMatch(/^\d{2}:\d{2}$/);
      }
    }
  });

  it('formats the compact date for small widgets', () => {
    expect(shortDate({ year: 2026, month: 12, day: 19 })).toBe('Lör 19 dec');
  });
});

describe('next prayer across midnight and the daylight-saving switches', () => {
  it('counts real time on the autumn night the clocks go back (25 Oct 2026)', () => {
    // 22:00 CEST on the 24th; Fajr on the 25th is 04:57 CET, after the extra hour: 7 h 57 min.
    const payload = buildPrayerTimes(Date.UTC(2026, 9, 24, 20, 0, 0))!;
    expect(payload.next).toMatchObject({ key: 'fajr', begins: '04:57', at: '2026-10-25T04:57:00+01:00' });
    expect(payload.next.remainingSeconds).toBe(7 * 3600 + 57 * 60);
    expect(Date.parse(payload.next.at) - Date.UTC(2026, 9, 24, 20, 0, 0)).toBe(payload.next.remainingSeconds * 1000);
  });

  it('counts real time on the spring night the clocks go forward (29 Mar 2026)', () => {
    // 23:00 CET on the 28th; Fajr on the 29th is 04:28 CEST, after the lost hour: 4 h 28 min.
    const evening = buildPrayerTimes(Date.UTC(2026, 2, 28, 22, 0, 0))!;
    expect(evening.next).toMatchObject({ key: 'fajr', at: '2026-03-29T04:28:00+02:00', remainingSeconds: 4 * 3600 + 28 * 60 });
    // 01:30 CET on the 29th, before the switch at 02:00: 1 h 58 min.
    const night = buildPrayerTimes(Date.UTC(2026, 2, 29, 0, 30, 0))!;
    expect(night.date).toBe('2026-03-29');
    expect(night.next.remainingSeconds).toBe(3600 + 58 * 60);
    expect(night.previous).toMatchObject({ key: 'isha', at: '2026-03-28T20:53:00+01:00' });
  });

  it('stamps each row with its exact instant and the offset of that moment', () => {
    const switchDay = buildDay({ year: 2026, month: 3, day: 29 }, data);
    expect(switchDay.rows.map((r) => r.at.slice(-6))).toEqual(Array(6).fill('+02:00'));
    const winter = buildDay({ year: 2026, month: 12, day: 19 }, data);
    expect(winter.rows[0]).toMatchObject({ at: '2026-12-19T06:21:00+01:00', iqamahAt: '2026-12-19T06:51:00+01:00' });
    expect(winter.rows[1].iqamahAt).toBeNull();
    expect(stockholmIso(stockholmInstant({ year: 2026, month: 10, day: 25 }, 3 * 3600))).toBe('2026-10-25T03:00:00+01:00');
  });

  it('after Isha on 31 December the next prayer is Fajr on 1 January, from the calculation', () => {
    const payload = buildPrayerTimes(Date.UTC(2026, 11, 31, 20, 0, 0))!;
    expect(payload.next.key).toBe('fajr');
    expect(payload.next.at).toMatch(/^2027-01-01T0\d:\d{2}:00\+01:00$/);
    expect(payload.tomorrow).toMatchObject({ date: '2027-01-01', source: 'calculated' });
    expect(payload.next.remainingSeconds).toBe((Date.parse(payload.next.at) - Date.UTC(2026, 11, 31, 20, 0, 0)) / 1000);
  });

  it('works on dates outside the published year (2027, summer and winter)', () => {
    for (const moment of [Date.UTC(2027, 5, 20, 21, 30), Date.UTC(2027, 0, 10, 4, 0), Date.UTC(2028, 2, 26, 0, 30)]) {
      const p = buildPrayerTimes(moment)!;
      expect(p.source).toBe('calculated');
      expect(p.next.remainingSeconds).toBeGreaterThan(0);
      expect(Date.parse(p.next.at) - moment).toBe(p.next.remainingSeconds * 1000);
      expect(Date.parse(p.previous.at)).toBeLessThanOrEqual(moment);
    }
  });

  it('keeps the mosque’s own differences from the bare calculation outside the published year', () => {
    const utcMinutes = (at: string) => (Date.parse(at) / 60000) % 1440;
    const apart = (a: number, b: number) => Math.abs(((a - b + 2160) % 1440) - 720);
    for (let ms = Date.UTC(2027, 0, 1); ms < Date.UTC(2028, 0, 1); ms += 86_400_000) {
      const d = new Date(ms);
      const [month, day] = [d.getUTCMonth() + 1, d.getUTCDate()];
      const next = buildDay({ year: 2027, month, day }, data);
      const published = buildDay({ year: 2026, month, day }, data);
      expect(next.source).toBe('calculated');
      // The sun repeats within a few minutes on the same date a year later.
      next.rows.forEach((row, i) => {
        expect(apart(utcMinutes(row.at), utcMinutes(published.rows[i].at)), `${next.date} ${row.key}`).toBeLessThanOrEqual(5);
      });
      // Never announce Maghrib before sunset, or leave Fajr time open past sunrise.
      const bare = computeTimes({ year: 2027, month, day });
      expect(toMinutes(next.rows[4].begins), next.date).toBeGreaterThanOrEqual(toMinutes(bare.Maghrib) + 4);
      expect(toMinutes(next.rows[1].begins), next.date).toBeLessThanOrEqual(toMinutes(bare.Sunrise) - 4);
      const at = next.rows.map((r) => Date.parse(r.at));
      expect([...at].sort((a, b) => a - b), next.date).toEqual(at);
    }
    expect(buildDay({ year: 2028, month: 2, day: 29 }, data).rows).toHaveLength(6);
  });

  it('knows the prayer whose time it is, including yesterday’s Isha before Fajr', () => {
    const date = { year: 2026, month: 12, day: 19 };
    expect(previousPrayer(date, 12 * 3600 + 20 * 60, data)).toMatchObject({ key: 'dhuhr', elapsedSeconds: 6 * 60 });
    expect(previousPrayer(date, 3 * 3600, data)).toMatchObject({ key: 'isha', at: '2026-12-18T17:48:00+01:00' });
  });

  it('rounds a positive sub-second remaining time up to 1 and shows 0 only at the boundary', () => {
    const before = buildPrayerTimes(Date.parse('2026-12-19T13:18:59.800+01:00'))!;
    expect(before.next).toMatchObject({ key: 'asr', at: '2026-12-19T13:19:00+01:00', remainingSeconds: 1 });
    const atBoundary = buildPrayerTimes(Date.parse('2026-12-19T13:19:00.000+01:00'))!;
    expect(atBoundary.next.key).toBe('maghrib');
    expect(atBoundary.previous).toMatchObject({ key: 'asr', elapsedSeconds: 0 });
  });

  it('a ?date= preview keeps real elapsed time on the switch nights', () => {
    // Spring: at the first and the last moments before Fajr on 29 March, previewing the same day.
    const early = buildPrayerTimes(Date.parse('2026-03-29T01:30:00+01:00'), '2026-03-29')!;
    expect(early.next).toMatchObject({ key: 'fajr', at: '2026-03-29T04:28:00+02:00' });
    expect(early.next.remainingSeconds).toBe(1 * 3600 + 58 * 60);
    const late = buildPrayerTimes(Date.parse('2026-03-29T03:30:00+02:00'), '2026-03-29')!;
    expect(late.next.remainingSeconds).toBe(58 * 60);
    // Autumn: the repeated 02:30 happens twice; each occurrence previews as its own real moment.
    const first = buildPrayerTimes(Date.parse('2026-10-25T02:30:00+02:00'), '2026-10-25')!;
    expect(first.next).toMatchObject({ key: 'fajr', at: '2026-10-25T04:57:00+01:00' });
    expect(first.next.remainingSeconds).toBe(3 * 3600 + 27 * 60);
    const second = buildPrayerTimes(Date.parse('2026-10-25T02:30:00+01:00'), '2026-10-25')!;
    expect(second.next.remainingSeconds).toBe(2 * 3600 + 27 * 60);
    // Previewing another season keeps the same wall-clock time of day.
    const june = buildPrayerTimes(PHOTO_MOMENT, '2026-06-19')!;
    expect(june.next.at).toBe('2026-06-19T13:18:00+02:00');
    expect(june.next.remainingSeconds).toBe(46 * 60 + 50);
  });
});

describe('night: the night that ends at a day’s Fajr', () => {
  const nightOn = (iso: string): NightInfo => nightOf(parseIsoDate(iso)!);
  /** The last third is start + 2/3 of the real duration, rounded up to the whole minute. */
  const thirdMinutes = (n: NightInfo) => (Date.parse(n.lastThird) - Date.parse(n.start)) / 60000;
  const durationMinutes = (n: NightInfo) => (Date.parse(n.end) - Date.parse(n.start)) / 60000;

  it('a winter night (2026-12-19): sunset the day before to Fajr, last third at 01:23', () => {
    const n = nightOn('2026-12-19');
    expect(n).toEqual({
      start: '2026-12-18T15:25:00+01:00',
      end: '2026-12-19T06:22:00+01:00',
      lastThird: '2026-12-19T01:23:00+01:00',
      lastThirdBegins: '01:23',
    });
    expect(durationMinutes(n)).toBe(897);
    expect(thirdMinutes(n)).toBe(598);
  });

  it('a summer night (2026-06-19): rounds the last third up to the whole minute', () => {
    const n = nightOn('2026-06-19');
    expect(n).toEqual({
      start: '2026-06-18T22:16:00+02:00',
      end: '2026-06-19T02:24:00+02:00',
      lastThird: '2026-06-19T01:02:00+02:00',
      lastThirdBegins: '01:02',
    });
    expect(durationMinutes(n)).toBe(248);
    // 2/3 × 248 = 165.33 min, rounded up to 166.
    expect(thirdMinutes(n)).toBe(166);
  });

  it('the spring switch night (2026-03-29) is computed on real instants, not wall clock', () => {
    const n = nightOn('2026-03-29');
    // Sunset 18:44 CET (+01:00), Fajr 04:28 CEST (+02:00): 8 h 44 min of real time, not 9 h 44 min.
    expect(n.start).toBe('2026-03-28T18:44:00+01:00');
    expect(n.end).toBe('2026-03-29T04:28:00+02:00');
    expect(durationMinutes(n)).toBe(524);
    expect(thirdMinutes(n)).toBe(350);
    expect(n).toMatchObject({ lastThird: '2026-03-29T00:34:00+01:00', lastThirdBegins: '00:34' });
    // A wall-clock computation would put it at 01:14.
    expect(n.lastThirdBegins).not.toBe('01:14');
  });

  it('the autumn switch night (2026-10-25) is computed on real instants, not wall clock', () => {
    const n = nightOn('2026-10-25');
    // Sunset 17:45 CEST (+02:00), Fajr 04:57 CET (+01:00): 12 h 12 min of real time, not 11 h 12 min.
    expect(n.start).toBe('2026-10-24T17:45:00+02:00');
    expect(n.end).toBe('2026-10-25T04:57:00+01:00');
    expect(durationMinutes(n)).toBe(732);
    expect(thirdMinutes(n)).toBe(488);
    expect(n).toMatchObject({ lastThird: '2026-10-25T01:53:00+02:00', lastThirdBegins: '01:53' });
    // A wall-clock computation would put it at 01:13.
    expect(n.lastThirdBegins).not.toBe('01:13');
  });

  it('works for a date in 2027 (outside the published timetable)', () => {
    const n = nightOn('2027-01-15');
    expect(n).toEqual({
      start: '2027-01-14T15:57:00+01:00',
      end: '2027-01-15T06:20:00+01:00',
      lastThird: '2027-01-15T01:33:00+01:00',
      lastThirdBegins: '01:33',
    });
    expect(thirdMinutes(n)).toBe(576);
    expect(durationMinutes(n)).toBe(863);
  });

  it('every day of 2026 has a night whose last third lies in its second half', () => {
    for (const iso of Object.keys(data.csv)) {
      const n = nightOn(iso);
      const dur = durationMinutes(n);
      const third = thirdMinutes(n);
      expect(third, iso).toBeGreaterThanOrEqual((dur * 2) / 3);
      expect(third, iso).toBeLessThan((dur * 2) / 3 + 1);
      expect(n.lastThirdBegins, iso).toMatch(/^\d{2}:\d{2}$/);
    }
  });

  it('is served on the day and on tomorrow, without changing rows', () => {
    const payload = buildPrayerTimes(PHOTO_MOMENT)!;
    expect(payload.rows).toHaveLength(6);
    expect(payload.tomorrow.rows).toHaveLength(6);
    expect(payload.night).toEqual({
      start: '2026-12-18T15:25:00+01:00',
      end: '2026-12-19T06:22:00+01:00',
      lastThird: '2026-12-19T01:23:00+01:00',
      lastThirdBegins: '01:23',
    });
    expect(payload.tomorrow.night).toEqual({
      start: '2026-12-19T15:25:00+01:00',
      end: '2026-12-20T06:22:00+01:00',
      lastThird: '2026-12-20T01:23:00+01:00',
      lastThirdBegins: '01:23',
    });
  });
});

describe('prayer calculation engine', () => {
  it('reproduces the mosque plugin adhan times for every day of 2026', () => {
    // The plugin's stored rows for the first day of the year and the two DST switch days carry a
    // one-hour offset error of its own; everything else matches to the minute, except Asr which
    // the plugin computes with the server clock (within ±3 minutes of the clean calculation).
    const pluginDstBugDays = new Set(['2026-01-01', '2026-03-29', '2026-10-25']);
    const mismatches: string[] = [];
    for (const [iso, row] of Object.entries(data.csv)) {
      if (pluginDstBugDays.has(iso)) continue;
      const date = parseIsoDate(iso)!;
      const t = computeTimes(date);
      const expected = {
        Fajr: row.fajr_begins.slice(0, 5),
        Sunrise: row.sunrise.slice(0, 5),
        Dhuhr: row.zuhr_begins.slice(0, 5),
        Maghrib: row.maghrib_begins.slice(0, 5),
        Isha: row.isha_begins.slice(0, 5),
      };
      for (const [k, v] of Object.entries(expected)) {
        if (t[k as keyof typeof t] !== v) mismatches.push(`${iso} ${k}: ${t[k as keyof typeof t]} != ${v}`);
      }
      if (Math.abs(toMinutes(t.Asr) - toMinutes(row.asr_mithl_1.slice(0, 5))) > 3) {
        mismatches.push(`${iso} Asr: ${t.Asr} != ${row.asr_mithl_1.slice(0, 5)}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('handles the summer high-latitude rule (2026-06-19)', () => {
    expect(computeTimes({ year: 2026, month: 6, day: 19 })).toMatchObject({
      Fajr: '02:24',
      Sunrise: '04:10',
      Dhuhr: '13:13',
      Maghrib: '22:16',
      Isha: '23:57',
    });
  });

  it('is DST aware', () => {
    expect(computeTimes({ year: 2026, month: 3, day: 28 }).Dhuhr).toBe('12:17');
    expect(computeTimes({ year: 2026, month: 3, day: 30 }).Dhuhr).toBe('13:16');
  });

  it('places every 15-minute sun sample at its real instant on the spring switch day (2026-03-29)', () => {
    const day = { year: 2026, month: 3, day: 29 };
    const alts = sunAltitudes(day);
    const before = sunAltitudes({ year: 2026, month: 3, day: 28 });
    expect(alts).toHaveLength(97);
    // 00:00 CET on the 29th is the same instant as 24:00 on the 28th.
    expect(alts[0]).toBe(before[96]);
    expect(alts[0]).toBe(sunAltitudeAt(Date.parse('2026-03-29T00:00:00+01:00')));
    // 02:00–02:45 do not exist; they sit at the instant the clocks jump to 03:00 CEST (01:00 UTC).
    for (const i of [8, 9, 10, 11]) expect(alts[i], `index ${i}`).toBe(sunAltitudeAt(Date.parse('2026-03-29T03:00:00+02:00')));
    expect(alts[12]).toBe(sunAltitudeAt(Date.parse('2026-03-29T03:00:00+02:00')));
    // 04:00 CEST is 02:00 UTC, two hours after midnight CET, not one.
    expect(alts[16]).toBe(sunAltitudeAt(Date.parse('2026-03-29T04:00:00+02:00')));
    expect(alts[16]).not.toBe(sunAltitudeAt(Date.parse('2026-03-29T02:00:00+01:00')));
  });

  it('places every 15-minute sun sample at its real instant on the autumn switch day (2026-10-25)', () => {
    const day = { year: 2026, month: 10, day: 25 };
    const alts = sunAltitudes(day);
    const before = sunAltitudes({ year: 2026, month: 10, day: 24 });
    expect(alts).toHaveLength(97);
    // 00:00 CEST on the 25th is the same instant as 24:00 on the 24th.
    expect(alts[0]).toBe(before[96]);
    expect(alts[0]).toBe(sunAltitudeAt(Date.parse('2026-10-25T00:00:00+02:00')));
    // The repeated 02:30 takes the second occurrence (CET, +01:00).
    expect(alts[10]).toBe(sunAltitudeAt(Date.parse('2026-10-25T02:30:00+01:00')));
    expect(alts[10]).not.toBe(sunAltitudeAt(Date.parse('2026-10-25T02:30:00+02:00')));
    // 04:00 CET is 03:00 UTC, five real hours after midnight CEST, not four.
    expect(alts[16]).toBe(sunAltitudeAt(Date.parse('2026-10-25T04:00:00+01:00')));
    expect(alts[16]).not.toBe(sunAltitudeAt(Date.parse('2026-10-25T03:00:00+01:00')));
  });
});

describe('GET /api/prayer-times', () => {
  it('returns today’s timetable and the next prayer as JSON', async () => {
    const app = express().use(createPrayerRouter({ clock: () => PHOTO_MOMENT }));
    const res = await request(app).get('/api/prayer-times');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.body).toMatchObject({
      city: 'Göteborg',
      date: '2026-12-19',
      weekday: 'Lördag',
      shortDate: 'Lör 19 dec',
      source: 'timetable',
      next: { key: 'asr', label: 'Asr', begins: '13:19', iqamah: '13:24', remainingSeconds: 2870 },
    });
    expect(res.body.rows).toHaveLength(6);
    expect(res.body.next.at).toBe('2026-12-19T13:19:00+01:00');
    expect(res.headers['cache-control']).toContain('max-age=30');
  });

  it('keeps the original fields and adds previous, tomorrow, hijri and the sun', async () => {
    const app = express().use(createPrayerRouter({ clock: () => PHOTO_MOMENT }));
    const res = await request(app).get('/api/prayer-times');
    for (const key of ['city', 'date', 'weekday', 'shortDate', 'source', 'rows', 'next', 'generatedAt']) {
      expect(res.body, key).toHaveProperty(key);
    }
    for (const row of res.body.rows) expect(Object.keys(row)).toEqual(expect.arrayContaining(['key', 'label', 'begins', 'iqamah']));
    expect(Object.keys(res.body.next)).toEqual(
      expect.arrayContaining(['key', 'label', 'begins', 'iqamah', 'at', 'remainingSeconds']),
    );
    expect(res.body.previous).toMatchObject({ key: 'dhuhr', begins: '12:14', iqamahAt: '2026-12-19T12:24:00+01:00' });
    expect(res.body.tomorrow).toMatchObject({ date: '2026-12-20', source: 'timetable' });
    expect(typeof res.body.tomorrow.weekday).toBe('string');
    expect(res.body.tomorrow.weekday.length).toBeGreaterThan(0);
    expect(typeof res.body.tomorrow.shortDate).toBe('string');
    expect(res.body.tomorrow.rows).toHaveLength(6);
    expect(typeof res.body.hijri).toBe('string');
    expect(res.body.hijri.length).toBeGreaterThan(0);
    expect(res.body.tomorrow.hijri).not.toBe(res.body.hijri);
    // tomorrow carries the same sun and night shapes as the day itself.
    expect(res.body.tomorrow.sun).toEqual({
      rise: expect.stringMatching(/^\d{2}:\d{2}$/),
      set: expect.stringMatching(/^\d{2}:\d{2}$/),
      stepMinutes: 15,
      altitudes: expect.any(Array),
    });
    expect(res.body.tomorrow.sun.altitudes).toHaveLength(97);
    expect(res.body.tomorrow.sun.altitudes).not.toEqual(res.body.sun.altitudes);
    expect(res.body.tomorrow.night).toMatchObject({
      start: expect.any(String),
      end: expect.any(String),
      lastThird: expect.any(String),
      lastThirdBegins: expect.stringMatching(/^\d{2}:\d{2}$/),
    });
    expect(res.body.sun.stepMinutes).toBe(15);
    expect(res.body.sun.altitudes).toHaveLength(97);
    // Göteborg at the winter solstice: the sun peaks under 9°, and is far below the horizon at midnight.
    expect(Math.max(...res.body.sun.altitudes)).toBeGreaterThan(8);
    expect(Math.max(...res.body.sun.altitudes)).toBeLessThan(9.5);
    expect(res.body.sun.altitudes[0]).toBeLessThan(-50);
    expect(res.body.sun.rise < res.body.sun.set).toBe(true);
  });

  it('previews another day with ?date= and caches it for an hour', async () => {
    const app = express().use(createPrayerRouter({ clock: () => PHOTO_MOMENT }));
    const res = await request(app).get('/api/prayer-times?date=2026-06-19');
    expect(res.status).toBe(200);
    expect(res.body.date).toBe('2026-06-19');
    expect(res.body.next.key).toBe('dhuhr');
    expect(res.headers['cache-control']).toContain('max-age=3600');
  });

  it('rejects a malformed date with 400', async () => {
    const app = express().use(createPrayerRouter({ clock: () => PHOTO_MOMENT }));
    for (const bad of ['2026-13-40', 'igår', '2026-02-30']) {
      const res = await request(app).get(`/api/prayer-times?date=${bad}`);
      expect(res.status, bad).toBe(400);
    }
  });

  it('falls back to the calculation outside the published year', () => {
    const payload = buildPrayerTimes(Date.UTC(2027, 0, 15, 9, 0, 0), '2027-01-15');
    expect(payload?.source).toBe('calculated');
    expect(payload?.rows).toHaveLength(6);
  });

  it('knows the Stockholm time of day across DST', () => {
    expect(stockholmNow(Date.UTC(2026, 6, 1, 12, 0, 0)).seconds).toBe(14 * 3600);
    expect(stockholmNow(Date.UTC(2026, 0, 1, 12, 0, 0)).seconds).toBe(13 * 3600);
  });
});

describe('month table: GET /api/prayer-times?month=YYYY-MM', () => {
  it('builds every day of a 31-day month with the day’s rows, short weekday and Hijri date', () => {
    const month = buildPrayerMonth('2026-12', PHOTO_MOMENT)!;
    expect(month.month).toBe('2026-12');
    expect(month.city).toBe('Göteborg');
    expect(month.days).toHaveLength(31);
    expect(month.days[0]).toMatchObject({ date: '2026-12-01', day: 1, weekdayShort: 'Tis' });
    expect(month.days[30]).toMatchObject({ date: '2026-12-31', day: 31, weekdayShort: 'Tor' });
    expect(month.days.map((d) => d.day)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    // Each day carries the same six rows as the single-day timetable.
    const day19 = month.days[18];
    expect(day19.date).toBe('2026-12-19');
    expect(day19.rows).toEqual(buildDay({ year: 2026, month: 12, day: 19 }, data).rows);
    expect(day19.rows).toHaveLength(6);
    expect(day19.rows.map((r) => r.key)).toEqual(['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha']);
    expect(day19.hijri.length).toBeGreaterThan(0);
    expect(day19.source).toBe('timetable');
    expect(day19.shortDate).toBe('Lör 19 dec');
  });

  it('handles month lengths: 28, 29 (leap), 30 and 31 days', () => {
    expect(buildPrayerMonth('2027-02', PHOTO_MOMENT)!.days).toHaveLength(28);
    expect(buildPrayerMonth('2028-02', PHOTO_MOMENT)!.days).toHaveLength(29);
    expect(buildPrayerMonth('2028-02', PHOTO_MOMENT)!.days[28].date).toBe('2028-02-29');
    expect(buildPrayerMonth('2026-04', PHOTO_MOMENT)!.days).toHaveLength(30);
    expect(buildPrayerMonth('2026-07', PHOTO_MOMENT)!.days).toHaveLength(31);
  });

  it('keeps the right offset on the DST switch days and falls back to the calculation in 2027', () => {
    const march = buildPrayerMonth('2026-03', PHOTO_MOMENT)!;
    const spring = march.days.find((d) => d.date === '2026-03-29')!;
    expect(spring.rows.every((r) => r.at.endsWith('+02:00'))).toBe(true);
    expect(march.days.find((d) => d.date === '2026-03-28')!.rows.every((r) => r.at.endsWith('+01:00'))).toBe(true);
    const october = buildPrayerMonth('2026-10', PHOTO_MOMENT)!;
    expect(october.days.find((d) => d.date === '2026-10-25')!.rows.every((r) => r.at.endsWith('+01:00'))).toBe(true);
    const jan = buildPrayerMonth('2027-01', PHOTO_MOMENT)!;
    expect(jan.days).toHaveLength(31);
    expect(jan.days.every((d) => d.source === 'calculated' && d.rows.length === 6)).toBe(true);
  });

  it('rejects a malformed month', () => {
    for (const bad of [null, undefined, '', '2026-13', '2026-00', '2026-1', '2026-12-01', 'december', '0999-12']) {
      expect(buildPrayerMonth(bad as string | null, PHOTO_MOMENT), String(bad)).toBeNull();
    }
  });

  it('serves a valid month with an hour-long cache and rejects bad input with 400', async () => {
    const app = express().use(createPrayerRouter({ clock: () => PHOTO_MOMENT }));
    const ok = await request(app).get('/api/prayer-times?month=2026-12');
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toMatch(/json/);
    expect(ok.headers['cache-control']).toContain('max-age=3600');
    expect(ok.body).toMatchObject({ month: '2026-12', city: 'Göteborg' });
    expect(ok.body.days).toHaveLength(31);

    // month takes precedence over date when both are given.
    const both = await request(app).get('/api/prayer-times?month=2026-06&date=2026-12-19');
    expect(both.status).toBe(200);
    expect(both.body.month).toBe('2026-06');

    for (const bad of ['2026-13', '2026-00', 'igår', '', '2026-12-01']) {
      const res = await request(app).get(`/api/prayer-times?month=${encodeURIComponent(bad)}`);
      expect(res.status, bad).toBe(400);
      expect(res.body.code, bad).toBe('invalid_month');
    }
    const repeated = await request(app).get('/api/prayer-times?month=2026-12&month=2027-01');
    expect(repeated.status).toBe(400);
  });
});

// The two Göteborg timetables: Sunnicentret (default) and Göteborgs moské (?source=goteborgsmoske).
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildDay, loadTimetable } from '../../server/prayer/timetable.ts';
import { occurrencesForDate } from '../../server/push/events.ts';
import { buildPrayerMonth, buildPrayerTimes, createPrayerRouter } from '../../server/routes/prayer.ts';

const hhmm = (rows: { key: string; begins: string }[]) => Object.fromEntries(rows.map((r) => [r.key, r.begins]));
const iqamah = (rows: { key: string; iqamah: string | null }[]) => Object.fromEntries(rows.map((r) => [r.key, r.iqamah]));

describe('Göteborgs moské timetable (source goteborgsmoske)', () => {
  const data = loadTimetable('goteborgsmoske');

  it('covers every day of 2026', () => {
    for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2027, 0, 1); ms += 86_400_000) {
      const d = new Date(ms);
      const day = buildDay({ year: 2026, month: d.getUTCMonth() + 1, day: d.getUTCDate() }, data);
      expect(day.source).toBe('timetable');
      expect(day.rows).toHaveLength(6);
    }
  });

  it('serves the mosque’s own 2026 times (21 Dec 2026: Isha 17:41, not Sunnicentret’s 17:49)', () => {
    const day = buildDay({ year: 2026, month: 12, day: 21 }, data);
    expect(hhmm(day.rows)).toEqual({ fajr: '06:23', sunrise: '08:47', dhuhr: '12:15', asr: '13:20', maghrib: '15:33', isha: '17:41' });
    expect(day.weekday).toBe('Måndag');
  });

  it('Iqamah is 10 minutes after every azan, as the mosque prints', () => {
    const day = buildDay({ year: 2026, month: 12, day: 21 }, data);
    expect(iqamah(day.rows)).toEqual({ fajr: '06:33', sunrise: null, dhuhr: '12:25', asr: '13:30', maghrib: '15:43', isha: '17:51' });
  });

  it('Friday Dhuhr is the Jumu’ah azan: 12:15 winter time, 13:15 summer time', () => {
    expect(buildDay({ year: 2026, month: 12, day: 25 }, data).rows.find((r) => r.key === 'dhuhr')?.begins).toBe('12:15');
    expect(buildDay({ year: 2026, month: 6, day: 19 }, data).rows.find((r) => r.key === 'dhuhr')?.begins).toBe('13:15');
    // A non-Friday keeps the solar Dhuhr of the table.
    expect(buildDay({ year: 2026, month: 12, day: 27 }, data).rows.find((r) => r.key === 'dhuhr')?.begins).toBe('12:18');
  });

  it('switches clock time on the right 2026 nights (29 Mar, 25 Oct)', () => {
    const spring = buildDay({ year: 2026, month: 3, day: 29 }, data).rows.find((r) => r.key === 'dhuhr');
    expect(spring?.begins).toBe('13:22');
    expect(spring?.at).toBe('2026-03-29T13:22:00+02:00');
    const autumn = buildDay({ year: 2026, month: 10, day: 25 }, data).rows.find((r) => r.key === 'dhuhr');
    expect(autumn?.at).toBe('2026-10-25T12:01:00+01:00');
  });

  it('outside 2026 falls back to the calculation corrected by its own 2026 differences', () => {
    const day = buildDay({ year: 2027, month: 1, day: 1 }, data);
    expect(day.source).toBe('calculated');
    // Islamiska Förbundet / Diyanet 2027 Göteborg, 1 Jan: 06:25 08:48 12:20 13:28 15:42 17:49.
    // The corrected calculation lands within one minute of it.
    // 1 Jan 2027 is a Friday, so Dhuhr is the mosque's Jumu'ah azan.
    expect(hhmm(day.rows)).toEqual({ fajr: '06:25', sunrise: '08:48', dhuhr: '12:15', asr: '13:27', maghrib: '15:42', isha: '17:50' });
  });

  it('outside 2026 a Friday Dhuhr is the Jumu’ah azan, and other days never copy a 2026 Friday', () => {
    const dhuhr = (d: { year: number; month: number; day: number }) => buildDay(d, data).rows.find((r) => r.key === 'dhuhr')?.at.slice(11, 16);
    // Friday 2 July 2027 (summer time) and Friday 3 Dec 2027 (winter time).
    expect(dhuhr({ year: 2027, month: 7, day: 2 })).toBe('13:15');
    expect(dhuhr({ year: 2027, month: 12, day: 3 })).toBe('12:15');
    // Saturday 6 Nov 2027: 6 Nov 2026 was a Friday (Jumu'ah 12:15), but the sun's Dhuhr is near 11:55.
    const saturday = dhuhr({ year: 2027, month: 11, day: 6 })!;
    const friday2026 = buildDay({ year: 2026, month: 11, day: 5 }, data).rows.find((r) => r.key === 'dhuhr')!.at.slice(11, 16);
    const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    expect(Math.abs(minutes(saturday) - minutes(friday2026))).toBeLessThanOrEqual(1);
  });
});

describe('Sunnicentret stays the default', () => {
  it('omitting the source keeps the original times', () => {
    const day = buildDay({ year: 2026, month: 12, day: 21 }, loadTimetable());
    expect(hhmm(day.rows)).toEqual({ fajr: '06:23', sunrise: '08:47', dhuhr: '12:15', asr: '13:20', maghrib: '15:33', isha: '17:49' });
    expect(iqamah(day.rows)).toEqual({ fajr: '06:53', sunrise: null, dhuhr: '12:25', asr: '13:25', maghrib: '15:38', isha: '17:54' });
  });

  it('a subscription’s Jumu’ah reminder follows its timetable: fixed 12:30 khutbah for Sunnicentret, Friday Dhuhr for Göteborgs moské', () => {
    const friday = { year: 2026, month: 12, day: 25 };
    const sunni = occurrencesForDate(friday, loadTimetable()).find((o) => o.eventId === 'jumuah');
    expect(sunni?.time).toBe('12:30');
    expect(new Date(sunni!.atMs).toISOString()).toBe('2026-12-25T11:00:00.000Z');
    const gm = occurrencesForDate(friday, loadTimetable('goteborgsmoske')).find((o) => o.eventId === 'jumuah');
    expect(gm?.time).toBe('12:15');
    expect(new Date(gm!.atMs).toISOString()).toBe('2026-12-25T10:45:00.000Z');
  });

  it('every notification the page offers happens for both mosques, the moské’s Iqamah 10 minutes after its azan', async () => {
    const client = await import(new URL('../../public/push.js', import.meta.url).href);
    const friday = { year: 2026, month: 12, day: 25 };
    for (const source of ['sunnicentret', 'goteborgsmoske'] as const) {
      // The calendar reminders happen on some evenings only: look over a whole Hijri year.
      const events = new Set(occurrencesForDate(friday, loadTimetable(source)).map((o) => o.eventId));
      for (let i = 0; i < 360; i++) {
        const d = new Date(Date.UTC(2026, 11, 1 + i));
        const civil = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
        for (const o of occurrencesForDate(civil, loadTimetable(source))) if (o.calendar) events.add(o.eventId);
      }
      for (const id of client.ALL_EVENTS as string[]) expect(events, `${source} ${id}`).toContain(id);
    }
    const gm = occurrencesForDate(friday, loadTimetable('goteborgsmoske'));
    const at = (id: string) => gm.find((o) => o.eventId === id)!.atMs;
    for (const prayer of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
      expect(at(`${prayer}-iqamah`) - at(`${prayer}-begins`)).toBe(10 * 60000);
      expect(at(`${prayer}-iqamah-soon`)).toBe(at(`${prayer}-iqamah`) - 10 * 60000);
    }
  });
});

describe('GET /api/prayer-times?source=', () => {
  const nowMs = Date.UTC(2026, 11, 21, 9, 0, 0);
  const app = () => {
    const a = express();
    a.use(createPrayerRouter({ clock: () => nowMs }));
    return a;
  };

  it('returns the Göteborgs moské day with its source named', async () => {
    const res = await request(app()).get('/api/prayer-times').query({ date: '2026-12-21', source: 'goteborgsmoske' });
    expect(res.status).toBe(200);
    expect(res.body.timetableSource).toBe('goteborgsmoske');
    expect(res.body.mosque).toBe('Göteborgs moské');
    expect(res.body.city).toBe('Göteborg');
    expect(res.body.source).toBe('timetable');
    expect(res.body.rows.map((r: { begins: string }) => r.begins)).toEqual(['06:23', '08:47', '12:15', '13:20', '15:33', '17:41']);
  });

  it('keeps the original answer without ?source=', async () => {
    const res = await request(app()).get('/api/prayer-times').query({ date: '2026-12-21' });
    expect(res.status).toBe(200);
    expect(res.body.timetableSource).toBe('sunnicentret');
    expect(res.body.mosque).toBe('Sunnicentret');
    expect(res.body.rows.map((r: { begins: string }) => r.begins)).toEqual(['06:23', '08:47', '12:15', '13:20', '15:33', '17:49']);
  });

  it('rejects an unknown source with 400', async () => {
    const res = await request(app()).get('/api/prayer-times').query({ source: 'stockholm' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('invalid_source');
  });

  it('serves the month table for a source', async () => {
    const res = await request(app()).get('/api/prayer-times').query({ month: '2026-12', source: 'goteborgsmoske' });
    expect(res.status).toBe(200);
    expect(res.body.timetableSource).toBe('goteborgsmoske');
    expect(res.body.days).toHaveLength(31);
    expect(res.body.days[24].rows.find((r: { key: string }) => r.key === 'dhuhr').begins).toBe('12:15');
    const built = buildPrayerMonth('2026-12', nowMs, 'goteborgsmoske');
    expect(built?.mosque).toBe('Göteborgs moské');
    expect(buildPrayerTimes(nowMs, '2026-12-21', 'goteborgsmoske')?.mosque).toBe('Göteborgs moské');
  });

  it('the snapshot widget page takes the source too', async () => {
    const res = await request(app()).get('/widget').query({ source: 'goteborgsmoske' });
    expect(res.status).toBe(200);
    expect(res.text).toContain('"mosque":"Göteborgs moské"');
  });
});

// Bake-off hidden tests: behaviour of GET /api/prayer-times only (no wording checks).
// Copied into a judge clone at judging time; contestants never see this file.
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPrayerRouter } from '../../server/routes/prayer.ts';

const TZ = 'Europe/Stockholm';
const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const ROW_KEYS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];

/** Offset of Stockholm from UTC (ms) at a given instant. */
function offsetAt(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - ms;
}

/** UTC ms for a Stockholm wall-clock time. */
function stockholm(iso: string, hhmm = '00:00'): number {
  const [y, m, d] = iso.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, h, mi);
  let ms = naive - offsetAt(naive);
  ms = naive - offsetAt(ms);
  return ms;
}

function addDay(iso: string, n = 1): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function appAt(nowMs: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(nowMs);
  const app = express();
  app.use(createPrayerRouter({ clock: () => nowMs }));
  return app;
}

afterEach(() => vi.useRealTimers());

async function get(nowMs: number, date?: string) {
  const res = await request(appAt(nowMs)).get('/api/prayer-times').query(date ? { date } : {});
  return res;
}

const hhmm = /^\d{2}:\d{2}$/;

describe('response shape stays compatible', () => {
  it('has the documented top-level fields and six rows', async () => {
    const res = await get(Date.UTC(2026, 11, 19, 11, 31, 10));
    expect(res.status).toBe(200);
    for (const k of ['city', 'date', 'weekday', 'shortDate', 'source', 'rows', 'next', 'generatedAt']) {
      expect(res.body).toHaveProperty(k);
    }
    expect(res.body.rows.map((r: { key: string }) => r.key)).toEqual(ROW_KEYS);
    for (const r of res.body.rows) expect(r.begins).toMatch(hhmm);
    expect(PRAYERS).toContain(res.body.next.key);
    expect(res.body.next.begins).toMatch(hhmm);
    expect(typeof res.body.next.remainingSeconds).toBe('number');
  });
});

describe('dates', () => {
  it.each(['abc', '2026-13-01', '2026-02-30', '2026-1-5'])('rejects ?date=%s with 400', async (bad) => {
    const res = await get(Date.UTC(2026, 11, 19, 11, 0, 0), bad);
    expect(res.status).toBe(400);
  });

  it.each(['2027-01-15', '2027-06-21', '2025-12-31'])('serves %s outside the 2026 timetable, marked as not from it', async (iso) => {
    const res = await get(Date.UTC(2026, 11, 19, 11, 0, 0), iso);
    expect(res.status).toBe(200);
    expect(res.body.date).toBe(iso);
    expect(res.body.source).not.toBe('timetable');
    expect(res.body.rows.map((r: { key: string }) => r.key)).toEqual(ROW_KEYS);
  });

  it.each(['2026-12-19', '2026-06-21', '2026-03-29', '2026-10-25', '2027-01-15'])('rows on %s are in time order', async (iso) => {
    const res = await get(Date.UTC(2026, 11, 19, 11, 0, 0), iso);
    const times = res.body.rows.map((r: { begins: string }) => r.begins);
    expect([...times].sort()).toEqual(times);
  });
});

/** The next prayer must be the earliest prayer start after now (today, else tomorrow), and the countdown must match the wall clock. */
async function expectConsistentNext(nowMs: number) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(nowMs));
  const res = await get(nowMs);
  expect(res.status).toBe(200);
  const tomorrow = (await get(nowMs, addDay(today))).body;
  const candidates = [
    ...res.body.rows.filter((r: { key: string }) => PRAYERS.includes(r.key)).map((r: { key: string; begins: string }) => ({ key: r.key, at: stockholm(today, r.begins) })),
    ...tomorrow.rows.filter((r: { key: string }) => PRAYERS.includes(r.key)).map((r: { key: string; begins: string }) => ({ key: r.key, at: stockholm(addDay(today), r.begins) })),
  ].filter((c) => c.at > nowMs).sort((a, b) => a.at - b.at);
  const expected = candidates[0];
  const next = res.body.next;
  expect(next.key).toBe(expected.key);
  expect(next.remainingSeconds).toBeGreaterThanOrEqual(0);
  expect(Math.abs(next.remainingSeconds - (expected.at - nowMs) / 1000)).toBeLessThanOrEqual(60);
}

describe('next prayer and countdown', () => {
  it('after Isha the next prayer is tomorrow\'s Fajr', async () => {
    const now = stockholm('2026-12-19', '22:00');
    const res = await get(now);
    expect(res.body.next.key).toBe('fajr');
    await expectConsistentNext(now);
  });

  it('just before midnight and just after', async () => {
    await expectConsistentNext(stockholm('2026-12-19', '23:59'));
    await expectConsistentNext(stockholm('2026-12-20', '00:01'));
  });

  it('across the spring DST switch (2026-03-29, 02:00 -> 03:00)', async () => {
    for (const t of ['00:30', '01:30', '01:59', '03:00', '03:30']) await expectConsistentNext(stockholm('2026-03-29', t));
    await expectConsistentNext(stockholm('2026-03-28', '22:30'));
  });

  it('across the autumn DST switch (2026-10-25, 03:00 -> 02:00)', async () => {
    for (const t of ['00:30', '01:30', '03:30', '04:00']) await expectConsistentNext(stockholm('2026-10-25', t));
    await expectConsistentNext(stockholm('2026-10-24', '22:30'));
  });

  it('never negative and always consistent through whole days', async () => {
    for (const iso of ['2026-12-19', '2026-06-21', '2026-12-31']) {
      for (let m = 0; m < 24 * 60; m += 53) {
        const h = String(Math.floor(m / 60)).padStart(2, '0');
        const mi = String(m % 60).padStart(2, '0');
        await expectConsistentNext(stockholm(iso, `${h}:${mi}`));
      }
    }
  });
});

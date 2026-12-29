/**
 * Behaviour of the / widget model and data controller (public/model.js) in
 * node: instants, keys, dates, states, refresh times and counts. No DOM, no wording checks.
 * API fixtures are real payloads from buildPrayerTimes.
 */
import { describe, expect, it } from 'vitest';
import {
  buildModel,
  countdownParts,
  dayView,
  dayCardView,
  dayCardDaylight,
  daylightText,
  addIsoDays,
  isValidIsoDate,
  isValidIsoMonth,
  shiftIsoMonth,
  monthLabelSv,
  parseNowParam,
  resolveTheme,
  scheduleRows,
  bandOf,
  createController,
  createDayNav,
  RETRY_MAX_MS,
  RETRY_MIN_MS,
  THIRD_KEY,
} from '../../public/model.js';
import { buildPrayerTimes } from '../../server/routes/prayer.ts';

const at = (iso: string) => Date.parse(iso);
const payloadAt = (iso: string) => buildPrayerTimes(at(iso))!;

describe('buildModel: one model from dated instants', () => {
  const data = payloadAt('2026-12-19T12:31:10+01:00');

  it('picks the next prayer, the current one and the countdown from instants', () => {
    const m = buildModel(data, at('2026-12-19T12:31:10+01:00'));
    expect(m.next).toMatchObject({ key: 'asr', begins: '13:19' });
    expect(m.current).toMatchObject({ key: 'dhuhr', begins: '12:14' });
    expect(m.remaining).toBe(2870);
    expect(m.iqamahPending).toBeNull();
    expect(m.unavailable).toBe(false);
    expect(m.clock.date).toBe('2026-12-19');
    // Midwinter noon in Göteborg: the sun peaks under 9°, so the sky is in the low phase.
    expect(m.phase).toBe('low');
  });

  it('marks the Iqamah window of the current prayer', () => {
    const m = buildModel(data, at('2026-12-19T12:15:00+01:00'));
    expect(m.iqamahPending).toMatchObject({ key: 'dhuhr' });
    expect(m.next).toMatchObject({ key: 'asr' });
  });

  it('computes the ring fraction from the previous Börjar to the next Börjar', () => {
    const m = buildModel(data, at('2026-12-19T12:31:10+01:00'));
    // Dhuhr 12:14 → Asr 13:19 is 65 min; 17 min 10 s have passed.
    expect(m.ringFraction).toBeCloseTo((17 * 60 + 10) / (65 * 60), 6);
    const later = buildModel(data, at('2026-12-19T13:00:00+01:00'));
    expect(later.ringFraction).toBeGreaterThan(m.ringFraction);
    expect(later.ringFraction).toBeCloseTo(46 / 65, 6);
  });

  it('restarts the ring at zero when a prayer begins', () => {
    const m = buildModel(data, at('2026-12-19T13:19:00+01:00'));
    expect(m.current).toMatchObject({ key: 'asr' });
    expect(m.next).toMatchObject({ key: 'maghrib' });
    expect(m.ringFraction).toBe(0);
  });

  it('puts Sista tredjedelen first in the schedule and gives the curve its band', () => {
    const m = buildModel(data, at('2026-12-19T12:31:10+01:00'));
    expect(m.schedule).toHaveLength(7);
    expect(m.schedule[0]).toMatchObject({ key: THIRD_KEY, begins: '01:23' });
    expect(m.schedule[0].iqamah).toBeNull();
    expect(m.schedule.slice(1).map((r: { key: string }) => r.key)).toEqual(['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha']);
    // 01:23 → 06:22 on the 24-hour curve.
    expect(m.band).toEqual({ from: 83, to: 382 });
  });

  it('flags when now is inside the last third of the list day', () => {
    const data = payloadAt('2026-12-20T21:00:00+01:00');
    const night = data.tomorrow.night;
    const start = Date.parse(night.lastThird);
    const end = Date.parse(night.end);
    const at = (iso: string) => buildModel(data, Date.parse(iso));
    // The list day is tomorrow (21 Dec); its last third runs 01:24 → 06:23.
    expect(at('2026-12-20T21:00:00+01:00').listDate.date).toBe('2026-12-21');
    expect(at('2026-12-20T21:00:00+01:00').inLastThird).toBe(false);
    expect(at('2026-12-21T01:23:59+01:00').inLastThird).toBe(false);
    expect(at('2026-12-21T01:24:00+01:00').inLastThird).toBe(true);
    expect(at('2026-12-21T04:00:00+01:00').inLastThird).toBe(true);
    expect(at('2026-12-21T06:22:59+01:00').inLastThird).toBe(true);
    expect(at('2026-12-21T06:23:00+01:00').inLastThird).toBe(false);
    // The schedule's third row carries the same start instant.
    const m = at('2026-12-21T02:00:00+01:00');
    expect(m.schedule[0]).toMatchObject({ key: THIRD_KEY });
    expect(m.schedule[0].t).toBe(start);
    expect(start).toBeGreaterThanOrEqual(Date.parse('2026-12-21T01:00:00+01:00'));
    expect(end).toBe(Date.parse('2026-12-21T06:23:00+01:00'));
    // Daytime on the 19th: the list day is the 20th and its last third has not begun.
    const evening = payloadAt('2026-12-19T20:00:00+01:00');
    expect(buildModel(evening, Date.parse('2026-12-19T20:00:00+01:00')).inLastThird).toBe(false);
  });

  it('uses tomorrow’s night, Hijri date and sun for the list after Isha', () => {
    const m = buildModel(data, at('2026-12-19T20:00:00+01:00'));
    expect(m.listDate.date).toBe('2026-12-20');
    expect(m.isTomorrowList).toBe(true);
    expect(m.schedule[0]).toMatchObject({ key: THIRD_KEY, begins: data.tomorrow.night.lastThirdBegins });
    expect(m.band).toEqual({ from: 83, to: 382 });
    // The list day's own metadata, not today's: the card and footer never mix days.
    expect(m.listHijri).toBe(data.tomorrow.hijri);
    expect(m.listHijri).not.toBe(data.hijri);
    expect(m.listSun).toEqual(data.tomorrow.sun);
    const view = dayView(data, m);
    expect(view.hijri).toBe(data.tomorrow.hijri);
    expect(view.isToday).toBe(false);
    expect(view.daylight).toBe(dayCardDaylight(data.tomorrow.sun, false));
    expect(view.daylight).not.toBe(daylightText(data.sun));
    // Before Isha the list is today, with today's metadata and the "idag" daylight line.
    const day = buildModel(data, at('2026-12-19T12:31:10+01:00'));
    expect(day.listHijri).toBe(data.hijri);
    expect(dayView(data, day).hijri).toBe(data.hijri);
    expect(dayView(data, day).isToday).toBe(true);
    expect(dayView(data, day).daylight).toBe(dayCardDaylight(data.sun, true));
    // The top card keeps its own daylight line (duration first, then "dagsljus").
    expect(daylightText(data.sun)).not.toBe(dayCardDaylight(data.sun, true));
  });

  it('reports the sun’s altitude and phase at the moment', () => {
    const noon = buildModel(data, at('2026-12-19T12:10:00+01:00'));
    const night = buildModel(data, at('2026-12-19T02:00:00+01:00'));
    expect(noon.phase).toBe('low');
    expect(night.phase).toBe('night');
    expect(noon.sunAlt).toBeGreaterThan(0);
    expect(night.sunAlt).toBeLessThan(-12);
    expect(noon.onSunDay).toBe(true);
  });
});

describe('exhausted data → unavailable', () => {
  const data = payloadAt('2026-12-19T22:00:00+01:00');

  it('has no next instant once today and tomorrow are spent', () => {
    const m = buildModel(data, at('2026-12-21T12:00:00+01:00'));
    expect(m.unavailable).toBe(true);
    expect(m.next).toBeNull();
    expect(m.remaining).toBeNull();
    expect(m.ringFraction).toBe(0);
  });

  it('is still available during tomorrow, then exhausted right after its last prayer', () => {
    const during = buildModel(data, at('2026-12-20T12:00:00+01:00'));
    expect(during.unavailable).toBe(false);
    expect(during.next).toMatchObject({ key: 'dhuhr', day: '2026-12-20' });
    const after = buildModel(data, at('2026-12-20T17:50:00+01:00'));
    expect(after.next).toBeNull();
    expect(after.unavailable).toBe(true);
  });

  it('fresh data restores the normal state', () => {
    const fresh = payloadAt('2026-12-21T12:00:00+01:00');
    const m = buildModel(fresh, at('2026-12-21T12:00:00+01:00'));
    expect(m.unavailable).toBe(false);
    expect(m.next).not.toBeNull();
  });
});

describe('midnight rollover', () => {
  const data = payloadAt('2026-12-19T22:00:00+01:00');

  it('offline: follows tomorrow’s rows into the new day, never staying on yesterday', () => {
    const before = buildModel(data, at('2026-12-19T23:59:00+01:00'));
    expect(before.listDate.date).toBe('2026-12-20');
    expect(before.isTomorrowList).toBe(true);
    expect(before.next).toMatchObject({ key: 'fajr', day: '2026-12-20' });

    const after = buildModel(data, at('2026-12-20T00:05:00+01:00'));
    expect(after.clock.date).toBe('2026-12-20');
    expect(after.listDate.date).toBe('2026-12-20');
    expect(after.isTomorrowList).toBe(false);
    expect(after.listRows.every((r: { day: string }) => r.day === '2026-12-20')).toBe(true);
    expect(after.next).toMatchObject({ key: 'fajr', day: '2026-12-20' });
    expect(after.current).toMatchObject({ key: 'isha', day: '2026-12-19' });
    expect(after.unavailable).toBe(false);
    expect(after.phase).toBe('night');
    expect(after.schedule[0]).toMatchObject({ key: THIRD_KEY, begins: data.tomorrow.night.lastThirdBegins });
  });

  it('online: the date change triggers a refetch and the list and curve follow the new day', async () => {
    let clock = at('2026-12-19T23:59:30+01:00');
    let timers: Array<{ fn: () => void; ms: number }> = [];
    const controller = createController({
      fetchJson: async () => buildPrayerTimes(clock)!,
      now: () => clock,
      setTimer: (fn: () => void, ms: number) => {
        const t = { fn, ms };
        timers.push(t);
        return t as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (t: ReturnType<typeof setTimeout> | null) => {
        timers = timers.filter((x) => x !== (t as unknown as { fn: () => void; ms: number }));
      },
    });
    await controller.refresh(true);
    let m = buildModel(controller.data!, clock);
    expect(controller.data!.date).toBe('2026-12-19');
    expect(m.listDate.date).toBe('2026-12-20');
    expect(m.isTomorrowList).toBe(true);

    // Midnight passes: the clock date is now the day after the data's date.
    clock = at('2026-12-20T00:00:05+01:00');
    m = buildModel(controller.data!, clock);
    expect(m.clock.date).not.toBe(controller.data!.date);
    await controller.trigger('dateChange');
    expect(controller.fetches).toBe(2);
    expect(controller.data!.date).toBe('2026-12-20');
    m = buildModel(controller.data!, clock);
    expect(m.listDate.date).toBe('2026-12-20');
    expect(m.isTomorrowList).toBe(false);
    expect(m.next).toMatchObject({ key: 'fajr', day: '2026-12-20' });
    expect(m.band).not.toBeNull();
    expect(timers).toHaveLength(0);
  });

  it('viewDate = null follows the live list day across midnight', () => {
    const nav = createDayNav({ fetchDay: async () => null });
    const live = (nowIso: string) => dayView(data, buildModel(data, at(nowIso)));
    expect(nav.snapshot.viewDate).toBeNull();
    expect(live('2026-12-19T23:59:00+01:00')).toMatchObject({ live: true, date: '2026-12-20' });
    const after = live('2026-12-20T00:05:00+01:00');
    expect(after).toMatchObject({ live: true, date: '2026-12-20' });
    expect(after.rows.every((r: { key: string; begins?: string }) => r.key !== 'fajr' || r.begins === data.tomorrow.rows[0].begins)).toBe(true);
  });
});

describe('DST nights: the countdown comes from instants across the switch', () => {
  it('spring night (2026-03-29, 02:00 → 03:00): Fajr 04:28 CEST', () => {
    // The cached payload is the evening before (28 Mar); the next prayer is the 29th's Fajr.
    const data = payloadAt('2026-03-28T22:00:00+01:00');
    expect(data.next).toMatchObject({ key: 'fajr', at: '2026-03-29T04:28:00+02:00' });
    const cases: Array<[string, string, number]> = [
      ['2026-03-28T22:00:00+01:00', '2026-03-28', 5 * 3600 + 28 * 60], // an hour is lost before Fajr
      ['2026-03-28T23:00:00+01:00', '2026-03-28', 4 * 3600 + 28 * 60],
      ['2026-03-29T00:30:00+01:00', '2026-03-29', 2 * 3600 + 58 * 60],
      ['2026-03-29T01:30:00+01:00', '2026-03-29', 1 * 3600 + 58 * 60], // before the switch (CET)
      ['2026-03-29T03:30:00+02:00', '2026-03-29', 58 * 60], // after the switch (CEST)
    ];
    for (const [iso, date, seconds] of cases) {
      const m = buildModel(data, at(iso));
      expect(m.clock.date, iso).toBe(date);
      expect(m.next, iso).toMatchObject({ key: 'fajr', at: '2026-03-29T04:28:00+02:00' });
      expect(m.remaining, iso).toBe(seconds);
      expect(Math.round((m.next.t - m.now) / 1000), iso).toBe(seconds);
    }
    // The ring runs on real time: Isha 20:53 CET → Fajr 04:28 CEST is 395 min.
    const m = buildModel(data, at('2026-03-29T01:30:00+01:00'));
    expect(m.ringFraction).toBeCloseTo((277 * 60) / (395 * 60), 6);
    // Under ten minutes it is live minutes:seconds.
    const near = buildModel(data, at('2026-03-29T04:20:00+02:00'));
    expect(countdownParts(near.remaining)).toMatchObject({ live: true, parts: [{ n: '8:00' }] });
  });

  it('autumn night (2026-10-25, 03:00 → 02:00): Fajr 04:57 CET', () => {
    const data = payloadAt('2026-10-24T22:00:00+02:00');
    expect(data.next).toMatchObject({ key: 'fajr', at: '2026-10-25T04:57:00+01:00' });
    const cases: Array<[string, string, number]> = [
      ['2026-10-24T22:00:00+02:00', '2026-10-24', 7 * 3600 + 57 * 60],
      ['2026-10-24T23:00:00+02:00', '2026-10-24', 6 * 3600 + 57 * 60],
      ['2026-10-25T02:30:00+02:00', '2026-10-25', 3 * 3600 + 27 * 60], // first 02:30 (CEST)
      ['2026-10-25T02:30:00+01:00', '2026-10-25', 2 * 3600 + 27 * 60], // second 02:30 (CET)
      ['2026-10-25T04:00:00+01:00', '2026-10-25', 57 * 60],
    ];
    for (const [iso, date, seconds] of cases) {
      const m = buildModel(data, at(iso));
      expect(m.clock.date, iso).toBe(date);
      expect(m.next, iso).toMatchObject({ key: 'fajr', at: '2026-10-25T04:57:00+01:00' });
      expect(m.remaining, iso).toBe(seconds);
    }
    // Isha 19:50 CEST → Fajr 04:57 CET is 10 h 07 min of real time (not 9 h 07 min):
    // the extra hour is included in the ring's span and its elapsed part.
    const m = buildModel(data, at('2026-10-25T02:30:00+01:00'));
    expect(m.next.t - m.current.t).toBe((10 * 60 + 7) * 60 * 1000);
    expect(m.ringFraction).toBeCloseTo((7 * 60 + 40) / (10 * 60 + 7), 5);
    // 3 h 27 min is shown as two structured parts (3 and 27), not as the live seconds.
    const cd = countdownParts(buildModel(data, at('2026-10-25T02:30:00+02:00')).remaining);
    expect(cd.live).toBe(false);
    expect(cd.parts.map((p: { n: string }) => p.n)).toEqual(['3', '27']);
  });
});

describe('the refresh / retry controller', () => {
  function fakeEnv() {
    let clock = 1_000_000;
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let nextId = 1;
    const env = {
      timers,
      get clock() {
        return clock;
      },
      advance(ms: number) {
        clock += ms;
        const due = [...timers.entries()].filter(([, t]) => t.ms <= ms).sort((a, b) => a[1].ms - b[1].ms);
        for (const [id, t] of due) {
          timers.delete(id);
          t.fn();
        }
      },
      now: () => clock,
      setTimer: (fn: () => void, ms: number) => {
        const id = nextId++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimer: (id: number | null) => {
        if (id != null) timers.delete(id);
      },
    };
    return env;
  }

  it('backs off 30 s doubling to 10 min on one timer, and records lastAttempt apart from lastSuccess', async () => {
    const env = fakeEnv();
    let fail = true;
    const errors: unknown[] = [];
    const c = createController({
      fetchJson: async () => {
        if (fail) throw new Error('offline');
        return { ok: true };
      },
      now: env.now,
      setTimer: env.setTimer as never,
      clearTimer: env.clearTimer as never,
      onError: (e: unknown) => errors.push(e),
    });

    await c.refresh(true);
    expect(errors).toHaveLength(1);
    expect(c.lastSuccess).toBe(0);
    expect(c.lastAttempt).toBe(env.clock);
    expect(c.retryPending).toBe(true);
    expect(env.timers.size).toBe(1);
    expect([...env.timers.values()][0].ms).toBe(RETRY_MIN_MS);

    const waits: number[] = [RETRY_MIN_MS];
    for (let i = 0; i < 6; i++) {
      const before = c.lastAttempt;
      env.advance([...env.timers.values()][0].ms);
      await Promise.resolve();
      await Promise.resolve();
      // One timer at a time, doubling, capped at 10 minutes.
      expect(env.timers.size).toBe(1);
      waits.push([...env.timers.values()][0].ms);
      expect(c.lastAttempt).toBeGreaterThan(before);
      expect(c.lastSuccess).toBe(0);
    }
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, RETRY_MAX_MS, RETRY_MAX_MS]);
    expect(c.retryMs).toBe(RETRY_MAX_MS);
    expect(errors.length).toBe(7);

    // Other automatic triggers do not start a parallel chain while a retry is pending.
    const pendingBefore = c.fetches;
    await c.trigger('dateChange');
    await c.trigger('exhaustion');
    await c.trigger('visibility');
    expect(c.fetches).toBe(pendingBefore);
    expect(env.timers.size).toBe(1);
  });

  it('cancels the retry timer on success and resets the backoff', async () => {
    const env = fakeEnv();
    let fail = true;
    const c = createController({
      fetchJson: async () => {
        if (fail) throw new Error('offline');
        return { ok: true };
      },
      now: env.now,
      setTimer: env.setTimer as never,
      clearTimer: env.clearTimer as never,
    });
    await c.refresh(true);
    env.advance(30_000);
    await Promise.resolve();
    await Promise.resolve();
    expect([...env.timers.values()][0].ms).toBe(60_000);
    expect(env.timers.size).toBe(1);

    fail = false;
    await c.trigger('online'); // tries at once and replaces the pending timer
    expect(c.data).toEqual({ ok: true });
    expect(c.retryPending).toBe(false);
    expect(env.timers.size).toBe(0);
    expect(c.retryMs).toBe(RETRY_MIN_MS);
    expect(c.lastSuccess).toBe(c.lastAttempt);
    expect(c.lastSuccess).toBe(env.clock);

    // The old timer cannot fire after success.
    const fetches = c.fetches;
    env.advance(20 * 60_000);
    await Promise.resolve();
    expect(c.fetches).toBe(fetches);
  });

  it('single-flight: overlapping refreshes share one request', async () => {
    const env = fakeEnv();
    let release!: (v: unknown) => void;
    const c = createController({
      fetchJson: () => new Promise((resolve) => (release = resolve)),
      now: env.now,
      setTimer: env.setTimer as never,
      clearTimer: env.clearTimer as never,
    });
    const a = c.refresh(true);
    const b = c.refresh(true);
    const d = c.trigger('online');
    expect(c.fetches).toBe(1);
    release({ ok: true });
    await Promise.all([a, b, d]);
    expect(c.fetches).toBe(1);
    expect(c.data).toEqual({ ok: true });
  });

  it('visibility only refetches when the data is older than 30 minutes', async () => {
    const env = fakeEnv();
    const c = createController({
      fetchJson: async () => ({ ok: true }),
      now: env.now,
      setTimer: env.setTimer as never,
      clearTimer: env.clearTimer as never,
    });
    await c.refresh(true);
    expect(c.fetches).toBe(1);
    env.advance(29 * 60_000);
    await c.trigger('visibility');
    expect(c.fetches).toBe(1);
    env.advance(2 * 60_000);
    await c.trigger('visibility');
    expect(c.fetches).toBe(2);
  });

  it('online retries at once during a backoff, still with one timer', async () => {
    const env = fakeEnv();
    let fail = true;
    const c = createController({
      fetchJson: async () => {
        if (fail) throw new Error('offline');
        return { ok: true };
      },
      now: env.now,
      setTimer: env.setTimer as never,
      clearTimer: env.clearTimer as never,
    });
    await c.refresh(true); // 30 s timer armed
    env.advance(30_000);
    await Promise.resolve();
    await Promise.resolve();
    expect([...env.timers.values()][0].ms).toBe(60_000);
    expect(c.fetches).toBe(2);
    const oldTimer = [...env.timers.keys()][0];
    fail = false;
    await c.trigger('online');
    expect(c.fetches).toBe(3);
    expect(env.timers.size).toBe(0);
    expect(env.timers.has(oldTimer)).toBe(false);
  });
});

describe('the day navigator', () => {
  const day = (iso: string) => buildPrayerTimes(at('2026-12-19T12:00:00+01:00'), iso)!;

  it('fetches another day with its date, caches it, and Idag returns to live', async () => {
    const asked: string[] = [];
    const nav = createDayNav({
      fetchDay: async (date: string) => {
        asked.push(date);
        return day(date);
      },
    });
    expect(nav.snapshot).toMatchObject({ viewDate: null, viewed: null, loading: false });

    await nav.step(1, '2026-12-20');
    expect(asked).toEqual(['2026-12-21']);
    expect(nav.snapshot.viewDate).toBe('2026-12-21');
    expect(nav.snapshot.viewed?.date).toBe('2026-12-21');
    expect(nav.snapshot.loading).toBe(false);

    await nav.step(-1, '2026-12-20'); // back to the cached 20th? not cached yet
    expect(asked).toEqual(['2026-12-21', '2026-12-20']);
    await nav.step(1, '2026-12-20'); // 21st comes from the cache
    expect(asked).toEqual(['2026-12-21', '2026-12-20']);
    expect(nav.snapshot.viewed?.date).toBe('2026-12-21');

    nav.followLive();
    expect(nav.snapshot).toMatchObject({ viewDate: null, viewed: null, loading: false });
  });

  it('ignores a stale response through the request token', async () => {
    const pending = new Map<string, (v: unknown) => void>();
    const nav = createDayNav({
      fetchDay: (date: string) =>
        new Promise((resolve) => {
          pending.set(date, resolve);
        }),
    });
    const first = nav.show('2026-12-21');
    const second = nav.show('2026-12-22');
    expect(nav.snapshot).toMatchObject({ viewDate: '2026-12-22', loading: true });
    await Promise.resolve();
    await Promise.resolve();
    // The newer day answers first, then the older one arrives late.
    pending.get('2026-12-22')!(day('2026-12-22'));
    await second;
    expect(nav.snapshot.viewed?.date).toBe('2026-12-22');
    pending.get('2026-12-21')!(day('2026-12-21'));
    await first;
    expect(nav.snapshot.viewDate).toBe('2026-12-22');
    expect(nav.snapshot.viewed?.date).toBe('2026-12-22');
    // The late day is cached for later but not shown.
    expect(nav.cache.has('2026-12-21')).toBe(true);
  });

  it('keeps the day on screen while the next one loads (never the live day in between)', async () => {
    const data = payloadAt('2026-12-19T12:31:10+01:00');
    const m = buildModel(data, at('2026-12-19T12:31:10+01:00'));
    const pending = new Map<string, (v: unknown) => void>();
    const nav = createDayNav({
      fetchDay: (date: string) => new Promise((resolve) => void pending.set(date, resolve)),
    });
    const flush = async () => {
      for (let n = 0; n < 5; n++) await Promise.resolve();
    };
    // From live: while the 20th loads, the card is still the live day.
    const first = nav.step(1, m.listDate.date);
    expect(nav.snapshot.loading).toBe(true);
    expect(dayCardView(data, m, nav.snapshot)).toMatchObject({ live: true, view: { date: '2026-12-19' } });
    await flush();
    pending.get('2026-12-20')!(day('2026-12-20'));
    await first;
    // From a viewed day: while the 21st loads, the card stays on the 20th, not the live 19th.
    const second = nav.step(1, m.listDate.date);
    expect(nav.snapshot).toMatchObject({ viewDate: '2026-12-21', loading: true });
    expect(dayCardView(data, m, nav.snapshot)).toMatchObject({ live: false, view: { date: '2026-12-20' } });
    // A second tap before it arrives asks for the day after the one asked for.
    const third = nav.step(1, m.listDate.date);
    expect(nav.snapshot.viewDate).toBe('2026-12-22');
    await flush();
    pending.get('2026-12-21')!(day('2026-12-21'));
    pending.get('2026-12-22')!(day('2026-12-22'));
    await Promise.all([second, third]);
    expect(dayCardView(data, m, nav.snapshot)).toMatchObject({ live: false, view: { date: '2026-12-22' } });
  });

  it('restores the previous view when a day fails to load', async () => {
    let failNext = false;
    const nav = createDayNav({
      fetchDay: async (date: string) => {
        if (failNext) throw new Error('offline');
        return day(date);
      },
    });
    await nav.show('2026-12-21');
    failNext = true;
    const result = await nav.step(1, '2026-12-20');
    expect(result).toBeNull();
    expect(nav.snapshot).toMatchObject({ viewDate: '2026-12-21', loading: false });
    expect(nav.snapshot.viewed?.date).toBe('2026-12-21');
  });

  it('reset (a new timetable) drops cached days, refetches the browsed day and ignores late answers', async () => {
    let timetable = 'a';
    const asked: string[] = [];
    const pending: { date: string; table: string; resolve: (v: unknown) => void }[] = [];
    const nav = createDayNav({
      fetchDay: (date: string) =>
        new Promise((resolve) => {
          asked.push(`${timetable}:${date}`);
          pending.push({ date, table: timetable, resolve: (v) => resolve(v) });
        }),
    });
    const answer = async (i: number) => {
      for (let n = 0; n < 5 && !pending[i]; n++) await Promise.resolve();
      pending[i].resolve({ ...day(pending[i].date), table: pending[i].table });
    };

    const first = nav.show('2026-12-23');
    await answer(0);
    await first;
    expect(nav.snapshot.viewed).toMatchObject({ date: '2026-12-23', table: 'a' });

    // A slow request for another day is in flight when the timetable changes.
    const slow = nav.show('2026-12-24');
    for (let n = 0; n < 5 && pending.length < 2; n++) await Promise.resolve();
    timetable = 'b';
    const refetch = nav.reset();
    expect(nav.snapshot).toMatchObject({ viewDate: '2026-12-24', loading: true });
    expect(nav.cache.size).toBe(0);
    await answer(1); // the old timetable's late answer
    await slow;
    expect(nav.snapshot.loading).toBe(true);
    expect(nav.snapshot.viewed?.table).not.toBe('a');
    await answer(2);
    await refetch;
    expect(asked).toEqual(['a:2026-12-23', 'a:2026-12-24', 'b:2026-12-24']);
    expect(nav.snapshot).toMatchObject({ viewDate: '2026-12-24', loading: false });
    expect(nav.snapshot.viewed).toMatchObject({ date: '2026-12-24', table: 'b' });

    // Days cached before the reset are fetched again from the new timetable.
    const back = nav.show('2026-12-23');
    await answer(3);
    await back;
    expect(asked.at(-1)).toBe('b:2026-12-23');
  });

  it('reset while following live stays live and fetches nothing', async () => {
    const asked: string[] = [];
    const nav = createDayNav({ fetchDay: async (date: string) => (asked.push(date), day(date)) });
    const result = await nav.reset();
    expect(result).toBeNull();
    expect(asked).toEqual([]);
    expect(nav.snapshot).toMatchObject({ viewDate: null, viewed: null, loading: false });
  });

  it('a viewed day is static: no next/current/past states and no countdown', () => {
    const viewed = day('2026-06-19');
    const view = dayView(viewed, null);
    expect(view.live).toBe(false);
    expect(view.date).toBe('2026-06-19');
    expect(typeof view.dateLabel).toBe('string');
    expect(view.dateLabel.length).toBeGreaterThan(0);
    expect(view.rows).toHaveLength(7);
    expect(view.rows[0]).toMatchObject({ key: THIRD_KEY, begins: viewed.night.lastThirdBegins });
    // No row carries a live instant or state, and the view has no next prayer or countdown.
    for (const row of view.rows) expect(row.t).toBeUndefined();
    expect(view).not.toHaveProperty('next');
    expect(view).not.toHaveProperty('remaining');
    expect(view.hijri).toBe(viewed.hijri);
    expect(view.isToday).toBe(false);
    expect(view.daylight).toBe(dayCardDaylight(viewed.sun, false));
    // The same viewed day is marked as today when it is the civil date.
    const asToday = dayView(viewed, null, '2026-06-19');
    expect(asToday.isToday).toBe(true);
    expect(asToday.daylight).toBe(dayCardDaylight(viewed.sun, true));
    expect(dayView(viewed, null, '2026-06-20').isToday).toBe(false);
  });

  it('stepping away and back to the live day follows live again (Idag stays hidden)', async () => {
    const data = payloadAt('2026-12-19T12:31:10+01:00');
    const m = buildModel(data, at('2026-12-19T12:31:10+01:00'));
    const nav = createDayNav({ fetchDay: async (date: string) => day(date) });
    // Prev then next back onto the live list day: the navigator still holds an explicit viewDate.
    await nav.step(-1, m.listDate.date);
    expect(nav.snapshot.viewDate).toBe('2026-12-18');
    expect(dayCardView(data, m, nav.snapshot).view.live).toBe(false);
    await nav.step(1, m.listDate.date);
    expect(nav.snapshot.viewDate).toBe('2026-12-19');
    expect(nav.snapshot.viewed?.date).toBe('2026-12-19');
    const back = dayCardView(data, m, nav.snapshot);
    expect(back.live).toBe(true);
    expect(back.view).toMatchObject({ live: true, date: '2026-12-19' });
    // A different viewed day stays static.
    await nav.show('2026-12-22');
    const other = dayCardView(data, m, nav.snapshot);
    expect(other.live).toBe(false);
    expect(other.view).toMatchObject({ live: false, date: '2026-12-22' });
  });

  it('after the midnight rollover, a previously live viewed day becomes another day', async () => {
    const data = payloadAt('2026-12-19T12:31:10+01:00');
    const nav = createDayNav({ fetchDay: async (date: string) => day(date) });
    // Noon on the 19th: the live list day is the 19th; viewing it explicitly follows live.
    const noon = buildModel(data, at('2026-12-19T12:00:00+01:00'));
    await nav.show(noon.listDate.date);
    expect(dayCardView(data, noon, nav.snapshot).live).toBe(true);
    // Midnight passes; the same snapshot now points at yesterday while the live list is the 20th.
    const after = buildModel(data, at('2026-12-20T00:05:00+01:00'));
    expect(after.listDate.date).toBe('2026-12-20');
    const view = dayCardView(data, after, nav.snapshot);
    expect(view.live).toBe(false);
    expect(view.view).toMatchObject({ live: false, date: '2026-12-19' });
    // Viewing the 20th after Isha on the 19th (the tomorrow list) is still the live day after midnight.
    const evening = buildModel(data, at('2026-12-19T23:59:00+01:00'));
    expect(evening.listDate.date).toBe('2026-12-20');
    await nav.show(evening.listDate.date);
    expect(dayCardView(data, evening, nav.snapshot).live).toBe(true);
    expect(dayCardView(data, after, nav.snapshot).live).toBe(true);
  });

  it('the live day view follows the model, with live rows', () => {
    const data = payloadAt('2026-12-19T12:31:10+01:00');
    const m = buildModel(data, at('2026-12-19T12:31:10+01:00'));
    const view = dayView(data, m);
    expect(view).toMatchObject({ live: true, date: '2026-12-19' });
    expect(view.rows).toHaveLength(7);
    expect(view.rows[0]).toMatchObject({ key: THIRD_KEY, begins: '01:23' });
    const asr = view.rows.find((r: { key: string }) => r.key === 'asr');
    expect(asr.t).toBe(m.next.t);
  });
});

describe('small pure helpers', () => {
  it('validates ?now= as a real instant with an explicit offset', () => {
    expect(parseNowParam('2026-12-19T23:59:40+01:00')).toBe(at('2026-12-19T23:59:40+01:00'));
    expect(parseNowParam('2026-12-19T23:59:40 01:00')).toBe(at('2026-12-19T23:59:40+01:00')); // unencoded +
    expect(parseNowParam('2026-03-29T01:30:00Z')).toBe(at('2026-03-29T01:30:00Z'));
    for (const bad of [null, '', 'nu', '2026-12-19', '2026-12-19T23:59:40', '2026-02-30T10:00:00+01:00', '2026-12-19T24:00:00+01:00', 'idag']) {
      expect(parseNowParam(bad as string), String(bad)).toBeNull();
    }
  });

  it('validates ?date= as a real calendar date', () => {
    expect(isValidIsoDate('2026-12-19')).toBe(true);
    for (const bad of ['', '2026-13-01', '2026-02-30', '2026-1-5', 'idag']) expect(isValidIsoDate(bad), bad).toBe(false);
  });

  it('resolves the theme: dusk by default, ?theme= overrides without storing', () => {
    expect(resolveTheme(null, null)).toBe('dusk');
    expect(resolveTheme(null, 'dawn')).toBe('dawn');
    expect(resolveTheme(null, 'dusk')).toBe('dusk');
    expect(resolveTheme(null, 'nonsense')).toBe('dusk');
    expect(resolveTheme('light', 'dusk')).toBe('dawn');
    expect(resolveTheme('dark', 'dawn')).toBe('dusk');
  });

  it('clamps the band to the day', () => {
    expect(bandOf(null)).toBeNull();
    expect(bandOf({ lastThird: '2026-01-14T23:50:00+01:00', end: '2026-01-15T06:19:00+01:00' })).toEqual({ from: 1430, to: 1440 });
    expect(bandOf({ lastThird: '2026-06-19T01:02:00+02:00', end: '2026-06-19T02:24:00+02:00' })).toEqual({ from: 62, to: 144 });
  });

  it('steps ISO dates across month, year and leap boundaries', () => {
    expect(addIsoDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addIsoDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addIsoDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addIsoDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addIsoDays('2026-10-25', 0)).toBe('2026-10-25');
  });

  it('validates and shifts YYYY-MM months for the month table', () => {
    expect(isValidIsoMonth('2026-12')).toBe(true);
    expect(isValidIsoMonth('2026-01')).toBe(true);
    for (const bad of ['', '2026-13', '2026-00', '2026-1', '2026-12-01', 'december']) {
      expect(isValidIsoMonth(bad), bad).toBe(false);
    }
    expect(shiftIsoMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftIsoMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftIsoMonth('2026-06', 0)).toBe('2026-06');
    expect(shiftIsoMonth('2028-02', 1)).toBe('2028-03');
    expect(monthLabelSv('2026-12')).toBe('december 2026');
  });

  it('builds schedule rows without a night when night data is missing', () => {
    const rows = [{ key: 'fajr', label: 'Fajr', begins: '06:21', iqamah: '06:51' }];
    expect(scheduleRows(rows, null)).toEqual(rows);
  });
});

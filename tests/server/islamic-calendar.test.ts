// Fasting days and Islamic events on Diyanet's Hijri calendar: rules and the API's behaviour.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hijriOf } from '../../server/prayer/hijri.ts';
import { calendarDay, eveningReminder, upcomingEvents } from '../../server/prayer/islamicCalendar.ts';
import { parseIsoDate } from '../../server/prayer/timetable.ts';
import { CALENDAR_EVENT_IDS, occurrencesForDate } from '../../server/push/events.ts';
import { buildCombinedPayload } from '../../server/push/messages.ts';
import { createPrayerRouter } from '../../server/routes/prayer.ts';

const date = (iso: string) => parseIsoDate(iso)!;
const day = (iso: string) => calendarDay(date(iso));

describe("Diyanet's Hijri calendar", () => {
  it('follows Diyanet where Umm al-Qura is a day off', () => {
    // Diyanet starts Ramadan 1447 on 2026-02-19; Umm al-Qura on 2026-02-18.
    expect(hijriOf(date('2026-02-19'))).toEqual({ year: 1447, month: 9, day: 1, estimated: false });
    expect(hijriOf(date('2026-12-22'))).toEqual({ year: 1448, month: 7, day: 13, estimated: false });
  });

  it('has the 30th day of a month whose next month is published', () => {
    // 1448 Jumada al-Ula starts 2026-10-12 and Jumada al-Akhira 2026-11-10: a 29-day month.
    expect(hijriOf(date('2026-11-09'))).toMatchObject({ month: 5, day: 29, estimated: false });
    expect(hijriOf(date('2026-11-10'))).toMatchObject({ month: 6, day: 1, estimated: false });
  });

  it('falls back to the Umm al-Qura estimate outside the published table', () => {
    expect(hijriOf(date('2024-06-01')).estimated).toBe(true);
    expect(hijriOf(date('2031-06-01')).estimated).toBe(true);
    // The last published month (Sha'ban 1451 from 2029-12-07): day 30 is not known.
    expect(hijriOf(date('2030-01-04'))).toMatchObject({ month: 8, day: 29, estimated: false });
    expect(hijriOf(date('2030-01-05')).estimated).toBe(true);
  });
});

describe('recommended fasting days', () => {
  it('marks the white days, 13–15 of the month', () => {
    expect(day('2026-12-21').fasts).not.toContain('white-days'); // 12 Rajab
    for (const iso of ['2026-12-22', '2026-12-23', '2026-12-24']) expect(day(iso).fasts).toContain('white-days');
    expect(day('2026-12-25').fasts).not.toContain('white-days'); // 16 Rajab
  });

  it('marks Mondays and Thursdays', () => {
    expect(day('2026-12-21').fasts).toContain('monday-thursday'); // Monday
    expect(day('2026-12-24').fasts).toEqual(['monday-thursday', 'white-days']); // Thursday, 15 Rajab
    expect(day('2026-12-23').fasts).not.toContain('monday-thursday'); // Wednesday
  });

  it('never lists a fast on Eid or the days of tashriq, so 13 Dhu al-Hijjah is no white day', () => {
    expect(day('2027-03-09')).toMatchObject({ forbidden: 'eid-al-fitr', fasts: [] }); // 1 Shawwal, Tuesday
    expect(day('2027-05-16')).toMatchObject({ forbidden: 'eid-al-adha', fasts: [] });
    expect(day('2027-05-17')).toMatchObject({ forbidden: 'tashriq', fasts: [] }); // 11 Dhu al-Hijjah, a Monday
    expect(day('2027-05-19')).toMatchObject({ forbidden: 'tashriq', fasts: [] }); // 13 Dhu al-Hijjah
  });

  it('lists no voluntary fast in Ramadan', () => {
    expect(day('2027-02-08')).toMatchObject({ ramadan: true, fasts: [] }); // 1 Ramadan, a Monday
    expect(day('2027-02-20')).toMatchObject({ ramadan: true, fasts: [] }); // 13 Ramadan
  });

  it('marks Dhu al-Hijjah, Arafah, Tasu\'a and Ashura, and Shawwal from its second day', () => {
    expect(day('2027-05-07').fasts).toContain('dhulhijjah'); // 1 Dhu al-Hijjah
    expect(day('2027-05-15').fasts).toContain('arafah'); // 9 Dhu al-Hijjah
    expect(day('2027-05-15').fasts).not.toContain('dhulhijjah');
    expect(day('2027-06-14').fasts).toContain('tasua-ashura'); // 9 Muharram 1449
    expect(day('2027-06-15').fasts).toContain('tasua-ashura'); // 10 Muharram
    expect(day('2027-03-10').fasts).toContain('shawwal'); // 2 Shawwal
  });
});

describe('Islamic events', () => {
  it('counts down to the next occurrence of every event, soonest first', () => {
    const events = upcomingEvents(date('2026-12-22'));
    const byEvent = Object.fromEntries(events.map((e) => [e.event, e]));
    expect(byEvent.ramadan).toMatchObject({ date: '2027-02-08', daysUntil: 48, estimated: false });
    expect(byEvent['last-ten-nights'].date).toBe('2027-02-28');
    expect(byEvent['eid-al-fitr'].date).toBe('2027-03-09');
    expect(byEvent.dhulhijjah.date).toBe('2027-05-07');
    expect(byEvent.arafah.date).toBe('2027-05-15');
    expect(byEvent['eid-al-adha'].date).toBe('2027-05-16');
    expect(byEvent['new-year'].date).toBe('2027-06-06');
    expect(byEvent.ashura.date).toBe('2027-06-15');
    expect(events).toHaveLength(8);
    expect(events.map((e) => e.daysUntil)).toEqual([...events.map((e) => e.daysUntil)].sort((a, b) => a - b));
  });

  it('counts the day itself as 0 days away', () => {
    expect(upcomingEvents(date('2027-03-09')).find((e) => e.event === 'eid-al-fitr')?.daysUntil).toBe(0);
  });
});

describe('evening-before reminders', () => {
  const at = (iso: string) => occurrencesForDate(date(iso)).filter((o) => o.calendar);

  it('fires at 20:00 Stockholm time the evening before, in winter and in summer time', () => {
    const winter = at('2026-12-21'); // tomorrow 13 Rajab
    expect(winter.map((o) => o.eventId)).toEqual(['fast-white-days']);
    expect(new Date(winter[0].atMs).toISOString()).toBe('2026-12-21T19:00:00.000Z');
    const summer = at('2027-06-14'); // tomorrow Ashura, a Tuesday
    expect(summer.map((o) => o.eventId).sort()).toEqual(['fast-sunnah', 'islamic-events']);
    expect(new Date(summer[0].atMs).toISOString()).toBe('2027-06-14T18:00:00.000Z');
  });

  it('says nothing on the evening before a forbidden day, even a Monday', () => {
    expect(at('2027-05-16')).toEqual([]); // tomorrow Monday 11 Dhu al-Hijjah (tashriq)
    expect(at('2027-05-18')).toEqual([]); // tomorrow 13 Dhu al-Hijjah
  });

  it('announces Eid as an event, and the six days of Shawwal once, on the evening of Eid', () => {
    expect(at('2027-03-08').map((o) => o.eventId)).toEqual(['islamic-events']);
    expect(at('2027-03-09').map((o) => o.eventId)).toContain('fast-sunnah'); // tomorrow 2 Shawwal
    expect(eveningReminder(day('2027-03-11'))['fast-sunnah']).toEqual([]); // 3 Shawwal: no repeat
  });

  it('gives every calendar reminder some evening in a year', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 360; i++) {
      const d = new Date(Date.UTC(2026, 11, 22 + i));
      for (const o of occurrencesForDate({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() })) {
        if (o.calendar) seen.add(o.eventId);
      }
    }
    expect([...seen].sort()).toEqual([...CALENDAR_EVENT_IDS].sort());
  });

  it('makes one payload of several reminders the same evening, tagged by the first', () => {
    const thursday = at('2026-12-23'); // tomorrow Thursday 15 Rajab
    expect(thursday.map((o) => o.eventId)).toEqual(['fast-monday-thursday', 'fast-white-days']);
    const payload = buildCombinedPayload(thursday);
    expect(payload.tag).toBe(thursday[0].key);
    expect(payload.url).toBe('/kalender');
  });
});

describe('GET /api/islamic-calendar', () => {
  const now = Date.parse('2026-12-22T10:00:00+01:00');
  const app = () => express().use(createPrayerRouter({ clock: () => now }));

  it("answers from Stockholm's today with the next fast, the events and the notable days", async () => {
    const res = await request(app()).get('/api/islamic-calendar');
    expect(res.status).toBe(200);
    expect(res.body.from).toBe('2026-12-22');
    expect(res.body.today.fasts).toContain('white-days');
    expect(res.body.nextFast).toMatchObject({ date: '2026-12-22', daysUntil: 0 });
    expect(res.body.events).toHaveLength(8);
    expect(res.body.calendar.name).toBe('Diyanet');
    const dates = res.body.days.map((d: { date: string }) => d.date);
    expect(dates).toEqual([...dates].sort());
    for (const d of res.body.days) expect(d.fasts.length > 0 || d.forbidden || d.events.length > 0).toBeTruthy();
  });

  it('takes ?from= and ?days=', async () => {
    const res = await request(app()).get('/api/islamic-calendar').query({ from: '2027-05-14', days: '7' });
    expect(res.status).toBe(200);
    expect(res.body.span).toBe(7);
    expect(res.body.days.every((d: { date: string }) => d.date >= '2027-05-14' && d.date <= '2027-05-20')).toBe(true);
    expect(res.body.days.find((d: { date: string }) => d.date === '2027-05-16').forbidden).toBe('eid-al-adha');
  });

  it('answers 400 on a bad date or span', async () => {
    for (const query of [{ from: '2027-02-30' }, { from: 'today' }, { days: '0' }, { days: '401' }, { days: '1.5' }, { days: 'x' }]) {
      const res = await request(app()).get('/api/islamic-calendar').query(query);
      expect(res.status, JSON.stringify(query)).toBe(400);
      expect(res.body.code).toBe('invalid_range');
    }
  });
});

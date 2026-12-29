/**
 * Behaviour of the page's fasting and events model (public/calendar.js) in node: which
 * rows the "Kommande" card and the year list hold, on which dates, and that a saved answer still
 * works on a later day offline. Fixtures are real answers from buildIslamicCalendar. No wording checks.
 */
import { describe, expect, it } from 'vitest';
import { buildIslamicCalendar } from '../../server/routes/prayer.ts';
import { addDays, cardView, daysBetween, moonIcon, rebase, yearSections } from '../../public/calendar.js';

const answer = (from: string) => buildIslamicCalendar(Date.parse('2026-12-22T09:00:00Z'), from, null)!;

type Row = { kind: string; date?: string; event?: string; key?: string; from?: string; to?: string; daysUntil?: number; when?: string };

describe('the Kommande card', () => {
  it('on a white day: today is the fast, then Ramadan and Eid al-Fitr', () => {
    const v = cardView(answer('2026-12-22'), '2026-12-22')!;
    expect(v.fast.map((r: Row) => [r.kind, r.date])).toEqual([['fast', '2026-12-22']]);
    expect(v.events.map((r: Row) => r.event)).toEqual(['ramadan', 'eid-al-fitr']);
  });

  it('in Ramadan: Ramadan instead of a voluntary fast, and its day of the month', () => {
    const a = answer('2027-02-20');
    const v = cardView(a, '2027-02-20')!;
    expect(v.fast.map((r: Row) => r.kind)).toEqual(['ramadan']);
    expect(rebase(a, '2027-02-20')!.ramadan).toMatchObject({ day: 13, start: '2027-02-08', end: '2027-03-08' });
    expect(v.events.map((r: Row) => r.event)).toEqual(['last-ten-nights', 'eid-al-fitr']);
  });

  it('on the eve of Eid al-Fitr: tomorrow is forbidden, and the next event is that Eid alone', () => {
    const v = cardView(answer('2027-03-08'), '2027-03-08')!;
    expect(v.fast.map((r: Row) => [r.kind, r.date])).toEqual([
      ['ramadan', '2027-03-08'],
      ['forbidden', '2027-03-09'],
    ]);
    expect(v.events.map((r: Row) => [r.event, r.date])).toEqual([['eid-al-fitr', '2027-03-09']]);
  });

  it('in tashriq: today is forbidden once (not again for tomorrow), then the next fast', () => {
    const v = cardView(answer('2027-05-17'), '2027-05-17')!;
    expect(v.fast.map((r: Row) => [r.kind, r.date])).toEqual([
      ['forbidden', '2027-05-17'],
      ['fast', '2027-05-20'],
    ]);
    // The next event is not an Eid, so the next Eid comes with it.
    expect(v.events.map((r: Row) => r.event)).toEqual(['new-year', 'eid-al-fitr']);
  });

  it('on Eid al-Adha: today and tomorrow are forbidden for two reasons, so both show', () => {
    const v = cardView(answer('2027-05-16'), '2027-05-16')!;
    expect(v.fast.filter((r: Row) => r.kind === 'forbidden').map((r: Row) => r.date)).toEqual(['2027-05-16', '2027-05-17']);
  });
});

describe('a saved answer on a later day (offline)', () => {
  it('reads today, the next fast and the countdowns again from its days', () => {
    const saved = answer('2026-12-22');
    const later = '2027-02-20';
    const fresh = cardView(answer(later), later)!;
    const rebased = cardView(saved, later)!;
    const pick = (v: { fast: Row[]; events: Row[] }) => [...v.fast, ...v.events].map((r) => [r.kind, r.date, r.when]);
    expect(pick(rebased)).toEqual(pick(fresh));
  });

  it('says nothing for a day before the answer or past its end', () => {
    const saved = answer('2026-12-22');
    expect(rebase(saved, '2026-12-21')).toBeNull();
    expect(rebase(saved, addDays('2026-12-22', 400))).toBeNull();
    expect(cardView(saved, addDays('2026-12-22', 400))).toBeNull();
  });
});

describe('the year list', () => {
  const sections = yearSections(answer('2026-12-22'), '2026-12-22');

  it('is one section per Hijri month, back to back, about a year', () => {
    expect(sections.length).toBeGreaterThanOrEqual(12);
    for (let i = 1; i < sections.length; i++) expect(daysBetween(sections[i - 1].end, sections[i].start)).toBe(1);
    expect(sections[0].current).toBe(true);
  });

  it('starts today: nothing before it', () => {
    for (const s of sections) for (const r of s.rows) expect(r.from >= '2026-12-22').toBe(true);
  });

  it('groups runs of days into one row: white days, Shawwal, the first days of Dhu al-Hijjah, tashriq', () => {
    const rows: Row[] = sections.flatMap((s: { rows: Row[] }) => s.rows);
    // Every month but Ramadan has its white days (no voluntary fast in Ramadan).
    const white = rows.filter((r) => r.key === 'white-days');
    expect(white.length).toBe(sections.filter((s: { key: string }) => !s.key.endsWith('-9')).length);
    const shawwal = rows.find((r) => r.key === 'shawwal')!;
    expect(daysBetween(shawwal.from!, shawwal.to!)).toBeGreaterThanOrEqual(27);
    const dhulhijjah = rows.find((r) => r.key === 'dhulhijjah')!;
    expect(daysBetween(dhulhijjah.from!, dhulhijjah.to!)).toBe(7);
    const tashriq = rows.find((r) => r.key === 'tashriq')!;
    expect([tashriq.kind, daysBetween(tashriq.from!, tashriq.to!)]).toEqual(['forbidden', 2]);
  });

  it('shows each event once, and the Eids as days without fasting', () => {
    const rows: Row[] = sections.flatMap((s: { rows: Row[] }) => s.rows);
    for (const key of ['last-ten-nights', 'eid-al-fitr', 'arafah', 'eid-al-adha', 'new-year', 'ashura', 'tasua']) {
      expect(rows.filter((r) => r.key === key).length, key).toBe(1);
    }
    expect(rows.find((r) => r.key === 'eid-al-fitr')!.kind).toBe('forbidden');
    expect(rows.find((r) => r.key === 'eid-al-adha')!.kind).toBe('forbidden');
    expect(rows.filter((r) => r.kind === 'ramadan').length).toBe(1);
  });

  it('lists every Monday and Thursday fast in its month, and none in Ramadan', () => {
    const a = answer('2026-12-22');
    const mt = a.days.filter((d) => d.fasts.includes('monday-thursday')).map((d) => d.date);
    const listed = sections.flatMap((s: { weekly: { date: string }[] }) => s.weekly.map((w) => w.date));
    expect(listed).toEqual(mt.slice(0, listed.length));
    expect(sections.find((s: { key: string }) => s.key.endsWith('-9'))!.weekly).toEqual([]);
  });

  it('late in Ramadan, with nothing listed for its last days, still opens with Ramadan', () => {
    const s = yearSections(answer('2027-03-01'), '2027-03-01');
    expect(s[0]).toMatchObject({ key: '1448-9', start: '2027-02-08', end: '2027-03-08', current: true });
    expect(s[0].rows.map((r: Row) => [r.kind, r.from, r.to])).toEqual([['ramadan', '2027-03-01', '2027-03-08']]);
  });
});

describe('the moon of a day', () => {
  it('is full on the white days and a thin crescent at most on the first of the month', () => {
    expect(moonIcon('2026-12-23')).toContain('<circle class="mn-lit"');
    const first = moonIcon('2027-02-08');
    expect(first).not.toContain('<circle class="mn-lit"');
    // A crescent's terminator is nearly as wide as the disc.
    const rx = Number(/A([\d.]+) 7\.5 0 0 0/.exec(first)?.[1] ?? 7.5);
    expect(rx).toBeGreaterThan(6);
  });
});

describe('Påminn mig: the calendar reminders alone', () => {
  it('adds or removes only the four calendar reminders and keeps the prayer choices', async () => {
    const { CALENDAR_EVENTS, withCalendarEvents } = await import('../../public/push.js');
    expect(CALENDAR_EVENTS).toHaveLength(4);
    expect(withCalendarEvents([], true)).toEqual(CALENDAR_EVENTS);
    const prayers = ['fajr-begins', 'isha-iqamah'];
    const on = withCalendarEvents([...prayers, 'fast-white-days'], true);
    expect(on.filter((id: string) => !CALENDAR_EVENTS.includes(id))).toEqual(prayers);
    expect(CALENDAR_EVENTS.every((id: string) => on.includes(id))).toBe(true);
    expect(withCalendarEvents(on, false)).toEqual(prayers);
  });
});

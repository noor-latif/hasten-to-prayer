/**
 * The snapshot widget page (/widget) for Android "website widget" apps: the server
 * writes the current answer into the page, and snapView()/snapSize()/snapTheme() decide what it
 * shows. Behaviour only: instants, keys, states and headers, never wording.
 */
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { snapSize, snapTheme, snapView } from '../../public/model.js';
import { buildPrayerTimes, createPrayerRouter } from '../../server/routes/prayer.ts';

const at = (iso: string) => Date.parse(iso);
const payloadAt = (iso: string) => buildPrayerTimes(at(iso))!;

function inlineData(html: string) {
  const match = html.match(/<script type="application\/json" id="prayer-data">([\s\S]*?)<\/script>/);
  return match ? JSON.parse(match[1]) : null;
}

describe('GET /widget', () => {
  const moment = at('2026-12-20T12:40:00+01:00');
  const app = express().use(createPrayerRouter({ clock: () => moment }));

  it('serves the page with the current answer inside, never cached', async () => {
    for (const path of ['/widget', '/widget/']) {
      const res = await request(app).get(path);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-store');
      const data = inlineData(res.text);
      expect(data).toEqual(JSON.parse(JSON.stringify(buildPrayerTimes(moment))));
      expect(res.text).toContain('src="/widget/main.js"');
    }
  });

  it('takes only known themes from the query, so nothing else reaches the markup', async () => {
    const light = await request(app).get('/widget?theme=light');
    expect(light.text).toMatch(/data-theme="light" data-tone="light"/);
    const auto = await request(app).get('/widget?theme=auto');
    expect(auto.text).toMatch(/data-theme="auto"/);
    const hostile = await request(app).get('/widget?theme=%22%3E%3Cscript%3Ealert(1)%3C/script%3E');
    expect(hostile.text).toMatch(/data-theme="dark" data-tone="dark"/);
    expect(hostile.text).not.toContain('alert(1)');
  });
});

describe('snapView: the still the apps capture', () => {
  it('shows the next prayer with absolute times and marks the list', () => {
    const now = at('2026-12-20T12:40:00+01:00');
    const v = snapView(payloadAt('2026-12-20T12:40:00+01:00'), now);
    expect(v.unavailable).toBe(false);
    expect(v.next!.key).toBe('asr');
    expect(v.next!.at).toBeGreaterThan(now);
    expect(v.tomorrow).toBe(false);
    expect(v.rows.map((r: { key: string }) => r.key)).toEqual(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']);
    expect(v.rows.map((r: { state: string }) => r.state)).toEqual(['past', 'past', 'next', 'future', 'future']);
    // It would next look different when Asr begins.
    expect(v.changesAt).toBe(v.next!.at);
  });

  it('names the prayer whose Iqamah is still to come, and changes at that Iqamah', () => {
    const d = payloadAt('2026-12-20T09:00:00+01:00');
    const dhuhr = d.rows.find((r) => r.key === 'dhuhr')!;
    const now = Date.parse(dhuhr.at) + 60000;
    const v = snapView(d, now);
    expect(v.iqamahPending!.key).toBe('dhuhr');
    expect(v.changesAt).toBe(Date.parse(dhuhr.iqamahAt!));
    expect(v.changesAt).toBeLessThan(v.next!.at);
  });

  it('after Isha it shows tomorrow’s Fajr and tomorrow’s list', () => {
    const now = at('2026-12-20T21:00:00+01:00');
    const v = snapView(payloadAt('2026-12-20T21:00:00+01:00'), now);
    expect(v.next!.key).toBe('fajr');
    expect(v.tomorrow).toBe(true);
    expect(v.isTomorrowList).toBe(true);
    expect(v.rows[0].state).toBe('next');
    // Midnight turns the date before tomorrow's Fajr: the page repaints (and refetches) then.
    expect(v.changesAt).toBeGreaterThan(at('2026-12-21T00:00:00+01:00'));
    expect(v.changesAt).toBeLessThanOrEqual(at('2026-12-21T00:00:01+01:00'));
  });

  it('is unavailable once the data runs out, with nothing to schedule', () => {
    const v = snapView(payloadAt('2026-12-20T12:00:00+01:00'), at('2026-12-23T12:00:00+01:00'));
    expect(v.unavailable).toBe(true);
    expect(v.next).toBeNull();
    expect(v.changesAt).toBeNull();
  });
});

describe('snapshot size and theme', () => {
  it('takes ?size= when valid, else the slot’s shape', () => {
    expect(snapSize('large', 170, 170)).toBe('large');
    expect(snapSize(null, 170, 170)).toBe('small');
    expect(snapSize(null, 360, 170)).toBe('medium');
    expect(snapSize(null, 250, 250)).toBe('small');
    expect(snapSize(null, 360, 380)).toBe('large');
    expect(snapSize(null, 300, 400)).toBe('large');
    expect(snapSize('huge', 0, 0)).toBe('small');
  });

  it('is dark unless light or auto is asked for', () => {
    expect(snapTheme(null)).toBe('dark');
    expect(snapTheme('light')).toBe('light');
    expect(snapTheme('auto')).toBe('auto');
    expect(snapTheme('blue')).toBe('dark');
  });
});

/**
 * Behaviour of the moon over Göteborg (public/moon.js): phase, position and the bright
 * limb, checked against astronomical events and physical facts rather than its own output.
 */
import { describe, expect, it } from 'vitest';
import { isMoonUp, moonState } from '../../public/moon.js';

const at = (iso: string) => Date.parse(iso);
const MIN = 60_000;

describe('moonState: phase', () => {
  it('is full at the full moon of 24 Dec 2026 (01:28 UTC)', () => {
    expect(moonState(at('2026-12-24T01:28:00Z')).fraction).toBeGreaterThan(0.99);
  });

  it('is new during the total solar eclipse of 8 Apr 2024', () => {
    expect(moonState(at('2024-04-08T18:18:00Z')).fraction).toBeLessThan(0.01);
  });

  it('is full during the total lunar eclipse of 14 Mar 2025', () => {
    expect(moonState(at('2025-03-14T06:58:00Z')).fraction).toBeGreaterThan(0.99);
  });

  it('waxes after new moon and wanes after full moon', () => {
    expect(moonState(at('2026-12-13T15:30:00Z')).waxing).toBe(true);
    expect(moonState(at('2026-12-28T12:00:00Z')).waxing).toBe(false);
  });

  it('is new again about half a lunar month after full', () => {
    const full = at('2026-12-24T01:28:00Z');
    expect(moonState(full + 14.77 * 86400_000).fraction).toBeLessThan(0.02);
  });
});

describe('moonState: position over Göteborg', () => {
  it('stands due south when it is highest', () => {
    const start = at('2026-12-20T12:00:00Z');
    let best = { t: start, alt: -90 };
    for (let t = start; t < start + 25 * 60 * MIN; t += MIN) {
      const alt = moonState(t).altitude;
      if (alt > best.alt) best = { t, alt };
    }
    expect(Math.abs(moonState(best.t).azimuth - 180)).toBeLessThan(1.5);
    // At 57.7° N the moon can never be higher than about 62°.
    expect(best.alt).toBeLessThan(62);
  });

  it('rises in the east half of the sky and sets in the west half', () => {
    const start = at('2026-12-20T00:00:00Z');
    let prev = moonState(start).altitude;
    const crossings: { up: boolean; azimuth: number }[] = [];
    for (let t = start + MIN; t < start + 30 * 60 * MIN; t += MIN) {
      const s = moonState(t);
      if (prev < 0 !== s.altitude < 0) crossings.push({ up: s.altitude >= 0, azimuth: s.azimuth });
      prev = s.altitude;
    }
    expect(crossings.length).toBeGreaterThanOrEqual(2);
    for (const c of crossings) {
      if (c.up) expect(c.azimuth).toBeLessThan(180);
      else expect(c.azimuth).toBeGreaterThan(180);
    }
  });

  it('is up on the evening of 20 Dec 2026 and down at the 2025 lunar eclipse morning', () => {
    expect(isMoonUp(moonState(at('2026-12-20T21:10:00Z')))).toBe(true);
    expect(isMoonUp(moonState(at('2025-03-14T06:58:00Z')))).toBe(false);
  });

  it('keeps azimuth in [0, 360)', () => {
    for (let t = at('2026-01-01T00:00:00Z'); t < at('2026-02-01T00:00:00Z'); t += 97 * MIN) {
      const { azimuth } = moonState(t);
      expect(azimuth).toBeGreaterThanOrEqual(0);
      expect(azimuth).toBeLessThan(360);
    }
  });
});

describe('moonState: the bright limb faces the sun', () => {
  it('a waxing crescent after sunset points right (west, towards the set sun)', () => {
    const s = moonState(at('2026-12-13T15:30:00Z'));
    expect(s.limbAngle).toBeGreaterThan(45);
    expect(s.limbAngle).toBeLessThan(135);
  });

  it('a waning crescent before sunrise points left (east, towards the coming sun)', () => {
    const s = moonState(at('2027-01-03T06:30:00Z'));
    expect(isMoonUp(s)).toBe(true);
    expect(s.waxing).toBe(false);
    expect(s.fraction).toBeLessThan(0.35);
    expect(s.limbAngle).toBeLessThan(-45);
    expect(s.limbAngle).toBeGreaterThan(-135);
  });
});

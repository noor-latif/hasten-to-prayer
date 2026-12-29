/**
 * Behaviour of the page's timetable sources (public/sources.js): the list matches the
 * server's, the default never reaches a URL or storage key, and the device's choice is read,
 * stored and overridden the way the page relies on. No wording checks.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOURCE,
  SOURCE_KEY,
  SOURCES,
  isSourceId,
  keyFor,
  pageSource,
  sourceById,
  sourceOfData,
  sourcesByCity,
  storeSource,
  storedSource,
  timetableToggle,
  timetablesOf,
  toggledSource,
  withSource,
} from '../../public/sources.js';
import { scriptWithSource, scriptWithTheme } from '../../public/model.js';
import { DEFAULT_TIMETABLE_SOURCE, TIMETABLE_SOURCE_IDS } from '../../server/prayer/timetable.ts';
import fs from 'node:fs';
import path from 'node:path';

const SCRIPT = fs.readFileSync(path.join(import.meta.dirname, '../../public/Scriptable.js'), 'utf8');

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const storage = {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  return storage as Storage & { map: Map<string, string> };
}

const OTHER = SOURCES.find((s) => s.id !== DEFAULT_SOURCE)!.id;

describe('the source list', () => {
  it('has the same ids and default as the server', () => {
    expect(SOURCES.map((s) => s.id).sort()).toEqual([...TIMETABLE_SOURCE_IDS].sort());
    expect(DEFAULT_SOURCE).toBe(DEFAULT_TIMETABLE_SOURCE);
  });

  it('groups every source under its city, in list order', () => {
    const groups = sourcesByCity();
    expect(groups.flatMap((g) => g.sources.map((s: { id: string }) => s.id))).toEqual(SOURCES.map((s) => s.id));
    for (const g of groups) for (const s of g.sources) expect(s.city).toBe(g.city);
  });

  it('falls back to the default for unknown ids and for answers without a source', () => {
    expect(isSourceId('nowhere')).toBe(false);
    expect(sourceById('nowhere').id).toBe(DEFAULT_SOURCE);
    expect(sourceOfData(null)).toBe(DEFAULT_SOURCE);
    expect(sourceOfData({})).toBe(DEFAULT_SOURCE);
    expect(sourceOfData({ timetableSource: 'nowhere' })).toBe(DEFAULT_SOURCE);
    expect(sourceOfData({ timetableSource: OTHER })).toBe(OTHER);
  });
});

describe('URLs and keys', () => {
  it('leaves URLs alone for the default and for unknown ids', () => {
    expect(withSource('/api/prayer-times?date=2026-12-23', DEFAULT_SOURCE)).toBe('/api/prayer-times?date=2026-12-23');
    expect(withSource('/api/prayer-times', 'nowhere')).toBe('/api/prayer-times');
    expect(withSource('/api/prayer-times', undefined)).toBe('/api/prayer-times');
  });

  it('adds ?source= to relative and absolute URLs, keeping the rest', () => {
    expect(withSource('/api/prayer-times', OTHER)).toBe(`/api/prayer-times?source=${OTHER}`);
    const rel = new URL(withSource('/manad?month=2026-12#t', OTHER), 'https://x.test');
    expect(rel.pathname).toBe('/manad');
    expect(rel.searchParams.get('month')).toBe('2026-12');
    expect(rel.searchParams.get('source')).toBe(OTHER);
    expect(rel.hash).toBe('#t');
    const abs = withSource('https://fajr.se/widget?size=small', OTHER);
    expect(abs.startsWith('https://fajr.se/widget?')).toBe(true);
    expect(new URL(abs).searchParams.get('source')).toBe(OTHER);
    // Setting it twice does not duplicate it.
    expect(new URL(withSource(abs, OTHER)).searchParams.getAll('source')).toEqual([OTHER]);
  });

  it('keeps the plain storage key for the default and suffixes the others', () => {
    expect(keyFor('hasten.prayer.v4', DEFAULT_SOURCE)).toBe('hasten.prayer.v4');
    expect(keyFor('hasten.prayer.v4', OTHER)).not.toBe('hasten.prayer.v4');
    expect(keyFor('hasten.prayer.v4', OTHER)).not.toBe(keyFor('hasten.prayer.v4', DEFAULT_SOURCE));
  });
});

describe("the device's choice", () => {
  it('reads the default when nothing or something unknown is stored', () => {
    expect(storedSource(memoryStorage())).toBe(DEFAULT_SOURCE);
    expect(storedSource(memoryStorage({ [SOURCE_KEY]: 'nowhere' }))).toBe(DEFAULT_SOURCE);
    expect(storedSource(undefined)).toBe(DEFAULT_SOURCE);
  });

  it('stores another source and removes the key for the default', () => {
    const storage = memoryStorage();
    storeSource(OTHER, storage);
    expect(storedSource(storage)).toBe(OTHER);
    storeSource('nowhere', storage);
    expect(storedSource(storage)).toBe(OTHER);
    storeSource(DEFAULT_SOURCE, storage);
    expect(storage.map.has(SOURCE_KEY)).toBe(false);
    expect(storedSource(storage)).toBe(DEFAULT_SOURCE);
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    } as unknown as Storage;
    expect(storedSource(broken)).toBe(DEFAULT_SOURCE);
    expect(() => storeSource(OTHER, broken)).not.toThrow();
  });

  it('lets ?source= override the stored choice without storing it', () => {
    const storage = memoryStorage({ [SOURCE_KEY]: OTHER });
    expect(pageSource('', storage)).toBe(OTHER);
    expect(pageSource(`?source=${DEFAULT_SOURCE}`, storage)).toBe(DEFAULT_SOURCE);
    expect(pageSource('?source=nowhere', storage)).toBe(OTHER);
    expect(storage.map.get(SOURCE_KEY)).toBe(OTHER);
    expect(pageSource(`?month=2026-12&source=${OTHER}`, memoryStorage())).toBe(OTHER);
  });
});

describe('the toggle between a city\'s two timetables', () => {
  it('offers the toggle only for a city with exactly two timetables, the same pair from either side', () => {
    for (const { city, sources } of sourcesByCity()) {
      expect(timetablesOf(city)).toEqual(sources);
      for (const src of sources) {
        const pair = timetableToggle(src.id);
        if (sources.length === 2) expect(pair?.map((s) => s.id)).toEqual(sources.map((s: { id: string }) => s.id));
        else expect(pair).toBeNull();
      }
    }
    expect(timetableToggle('nowhere')).toEqual(timetableToggle(DEFAULT_SOURCE));
  });

  it('flips to the other timetable in one tap, and back', () => {
    const pair = timetableToggle(DEFAULT_SOURCE)!;
    expect(pair).not.toBeNull();
    const [a, b] = pair.map((s) => s.id);
    expect(toggledSource(a)).toBe(b);
    expect(toggledSource(b)).toBe(a);
    expect(toggledSource(toggledSource(a))).toBe(a);
  });

  it('a flip is kept on the device under the same key, and the next visit follows it', () => {
    const storage = memoryStorage();
    expect(pageSource('', storage)).toBe(DEFAULT_SOURCE);
    const flipped = toggledSource(pageSource('', storage));
    storeSource(flipped, storage);
    expect(storage.map.get(SOURCE_KEY)).toBe(flipped);
    expect(pageSource('', storage)).toBe(flipped);
    storeSource(toggledSource(pageSource('', storage)), storage);
    expect(storage.map.has(SOURCE_KEY)).toBe(false);
    expect(pageSource('', storage)).toBe(DEFAULT_SOURCE);
  });
});

describe('the Scriptable script carries the source', () => {
  const lines = (t: string) => t.split('\n');
  const changedLines = (a: string, b: string) => lines(a).filter((l, i) => l !== lines(b)[i]);

  it('changes only the SOURCE line, and leaves the script alone for unknown ids', () => {
    expect(changedLines(scriptWithSource(SCRIPT, OTHER), SCRIPT)).toHaveLength(1);
    expect(scriptWithSource(SCRIPT, DEFAULT_SOURCE)).toBe(SCRIPT);
    expect(scriptWithSource(SCRIPT, 'nowhere')).toBe(SCRIPT);
    expect(scriptWithSource(SCRIPT, "x';alert(1)//")).toBe(SCRIPT);
  });

  it('combines with the theme choice, in either order', () => {
    const both = scriptWithSource(scriptWithTheme(SCRIPT, 'ljus'), OTHER);
    expect(changedLines(both, SCRIPT)).toHaveLength(2);
    expect(scriptWithTheme(scriptWithSource(SCRIPT, OTHER), 'ljus')).toBe(both);
    // Switching back restores the served script.
    expect(scriptWithSource(both, DEFAULT_SOURCE)).toBe(scriptWithTheme(SCRIPT, 'ljus'));
  });
});

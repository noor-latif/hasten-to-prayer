/**
 * Bönetider — the timetables the page can follow, and the device's choice.
 *
 * One entry per published timetable. The server has the same ids (server/prayer/timetable.ts,
 * TIMETABLE_SOURCES); adding a mosque or a city is one entry there and one here. The model is city →
 * timetables: a city appears once (a later city list chooses the city), and when it has exactly
 * two timetables the page shows a toggle between them, one tap from either to the other.
 *
 * The default source (Sunnicentret) never appears in a URL, so every address, cache key and
 * stored push subscription from before there were two timetables stays exactly as it was.
 */

/**
 * `mosque` is the short name (the toggle, the top of the page), `fullName` heads the printed month
 * table, and `timetableOf` is the genitive in "Tiderna följer … tidtabell."
 */
export const SOURCES = [
  { id: 'sunnicentret', city: 'Göteborg', mosque: 'Sunnicentret', fullName: 'Islamiska Sunni Centret', timetableOf: 'Sunnicentrets' },
  { id: 'goteborgsmoske', city: 'Göteborg', mosque: 'Göteborgs moské', fullName: 'Göteborgs moské', timetableOf: 'Göteborgs moskés' },
];

export const DEFAULT_SOURCE = 'sunnicentret';
export const SOURCE_KEY = 'hasten.prayer.source';

export const isSourceId = (id) => SOURCES.some((s) => s.id === id);
export const sourceById = (id) => SOURCES.find((s) => s.id === id) ?? SOURCES[0];

/** The cities in order, each with its timetables. */
export function sourcesByCity() {
  const cities = new Map();
  for (const s of SOURCES) {
    if (!cities.has(s.city)) cities.set(s.city, []);
    cities.get(s.city).push(s);
  }
  return [...cities].map(([city, sources]) => ({ city, sources }));
}

/** Every timetable of `city`, in list order. */
export const timetablesOf = (city) => SOURCES.filter((s) => s.city === city);

/**
 * The two timetables the toggle switches between for the city of `id`, in list order, or null
 * when that city has one timetable (or more than two: those are for a list, not a toggle).
 */
export function timetableToggle(id) {
  const both = timetablesOf(sourceById(id).city);
  return both.length === 2 ? both : null;
}

/** The other timetable of the toggle that holds `id`; `id` itself when there is no toggle. */
export function toggledSource(id) {
  const pair = timetableToggle(id);
  if (!pair) return sourceById(id).id;
  return pair[0].id === sourceById(id).id ? pair[1].id : pair[0].id;
}

/** The source of an API answer; answers from before there were two timetables are the default's. */
export const sourceOfData = (data) => (isSourceId(data?.timetableSource) ? data.timetableSource : DEFAULT_SOURCE);

/** `url` (a path or absolute URL string) with `?source=` set for any source but the default. */
export function withSource(url, source) {
  if (!source || source === DEFAULT_SOURCE || !isSourceId(source)) return url;
  let absolute = true;
  try {
    new URL(url);
  } catch {
    absolute = false;
  }
  const u = new URL(url, globalThis.location?.origin ?? 'http://localhost');
  u.searchParams.set('source', source);
  return absolute ? u.href : `${u.pathname}${u.search}${u.hash}`;
}

/** A per-source storage key: the default keeps the plain key it always had. */
export const keyFor = (key, source) => (source && source !== DEFAULT_SOURCE ? `${key}.${source}` : key);

/** The device's chosen source, or the default. */
export function storedSource(storage = globalThis.localStorage) {
  try {
    const id = storage?.getItem(SOURCE_KEY);
    return isSourceId(id) ? id : DEFAULT_SOURCE;
  } catch {
    return DEFAULT_SOURCE;
  }
}

export function storeSource(id, storage = globalThis.localStorage) {
  if (!isSourceId(id)) return;
  try {
    if (id === DEFAULT_SOURCE) storage?.removeItem(SOURCE_KEY);
    else storage?.setItem(SOURCE_KEY, id);
  } catch {
    /* private mode: the choice lasts this visit */
  }
}

/**
 * The source a page follows: `?source=` when it names a known source (links from the widgets and
 * the month table carry it), else the device's choice.
 */
export function pageSource(search = globalThis.location?.search ?? '', storage = globalThis.localStorage) {
  const asked = new URLSearchParams(search).get('source');
  return isSourceId(asked) ? asked : storedSource(storage);
}

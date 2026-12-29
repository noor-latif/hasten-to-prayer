/**
 * Runs the Bönetider service worker (public/sw.js) against stand-ins for the worker
 * globals, to check that each timetable's answer is kept apart: offline, a timetable only ever
 * gets its own last answer back, and answers the worker does not own are not cached.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const SW = fs.readFileSync(path.join(import.meta.dirname, '../../public/sw.js'), 'utf8');
const ORIGIN = 'https://fajr.se';

type Listener = (event: { request: Request; respondWith: (r: Promise<Response>) => void }) => void;

function worker() {
  const listeners = new Map<string, Listener>();
  const store = new Map<string, Response>();
  let online = true;
  /** While set, requests are accepted and never answered: what an offline phone or a weak signal looks like. */
  let hanging = false;
  /** How long an answer takes, in real ms. */
  let delay = 0;
  /** The time limits the worker asked for, in ms. They run 100 times faster here. */
  const waits: number[] = [];
  let served = 0;
  const keyOf = (k: Request | string) => new URL(typeof k === 'string' ? k : k.url, ORIGIN).href;
  const cache = {
    match: async (k: Request | string) => store.get(keyOf(k))?.clone(),
    put: async (k: Request | string, r: Response) => void store.set(keyOf(k), r),
    add: async () => undefined,
  };
  const context = vm.createContext({
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    },
    caches: { open: async () => cache, keys: async () => [], delete: async () => true },
    fetch: async (request: Request) => {
      if (!online) throw new TypeError('offline');
      if (hanging) return new Promise<Response>(() => undefined);
      if (delay) await new Promise((r) => setTimeout(r, delay));
      served++;
      return new Response(JSON.stringify({ url: request.url, n: served }), { status: 200 });
    },
    Request,
    Response,
    URL,
    setTimeout: (fn: () => void, ms = 0) => {
      waits.push(ms);
      return setTimeout(fn, ms / 100);
    },
    clearTimeout,
    Promise,
  });
  vm.runInContext(SW, context);

  async function get(pathAndQuery: string, { navigate = false } = {}): Promise<{ handled: boolean; body?: { url: string; n: number } | string }> {
    const responses: Promise<Response>[] = [];
    const url = `${ORIGIN}${pathAndQuery}`;
    // A Request with mode 'navigate' cannot be constructed, so a page load gets a stand-in.
    const request = navigate ? ({ method: 'GET', url, mode: 'navigate' } as Request) : new Request(url);
    listeners.get('fetch')!({ request, respondWith: (r) => void responses.push(r) });
    if (responses.length === 0) return { handled: false };
    const response = await responses[0];
    const text = await response.text();
    try {
      return { handled: true, body: JSON.parse(text) };
    } catch {
      return { handled: true, body: text };
    }
  }

  return {
    get,
    store,
    waits,
    setDelay: (ms: number) => {
      delay = ms;
    },
    setHanging: (v: boolean) => {
      hanging = v;
    },
    setOnline: (v: boolean) => {
      online = v;
    },
  };
}

describe('the service worker keeps each timetable apart', () => {
  it('offline, each timetable gets back its own last answer', async () => {
    const sw = worker();
    const plain = await sw.get('/api/prayer-times');
    const moske = await sw.get('/api/prayer-times?source=goteborgsmoske');
    expect(plain.handled && moske.handled).toBe(true);
    sw.setOnline(false);
    const plainOffline = await sw.get('/api/prayer-times');
    const moskeOffline = await sw.get('/api/prayer-times?source=goteborgsmoske');
    expect(plainOffline.body).toEqual(plain.body);
    expect(moskeOffline.body).toEqual(moske.body);
    expect(moskeOffline.body).not.toEqual(plainOffline.body);
  });

  it('a timetable never seen online has no offline answer, even when another one is cached', async () => {
    const sw = worker();
    await sw.get('/api/prayer-times');
    sw.setOnline(false);
    const moske = await sw.get('/api/prayer-times?source=goteborgsmoske');
    expect(moske.handled).toBe(true);
    expect(typeof moske.body).toBe('string'); // the offline 503, not Sunnicentret's answer
  });

  it('leaves other prayer-times requests (another day, time travel) to the network', async () => {
    const sw = worker();
    for (const q of ['?date=2026-12-23', '?source=goteborgsmoske&date=2026-12-23', '?now=2026-12-21T19:40:00%2B01:00']) {
      expect((await sw.get(`/api/prayer-times${q}`)).handled).toBe(false);
    }
    expect(sw.store.size).toBe(0);
  });
});

describe('the service worker keeps the calendar and its page for offline', () => {
  it("offline, the calendar's last answer comes back", async () => {
    const sw = worker();
    const online = await sw.get('/api/islamic-calendar');
    expect(online.handled).toBe(true);
    sw.setOnline(false);
    expect((await sw.get('/api/islamic-calendar')).body).toEqual(online.body);
  });

  it('leaves time travel and partial answers to the network', async () => {
    const sw = worker();
    for (const q of ['?from=2027-03-08', '?days=30']) expect((await sw.get(`/api/islamic-calendar${q}`)).handled).toBe(false);
    expect(sw.store.size).toBe(0);
  });
});

describe('the service worker does not wait for a network that never answers', () => {
  const page = { navigate: true };

  it.each(['/', '/kalender'])('opens the saved %s', async (path) => {
    const sw = worker();
    const saved = await sw.get(path, page);
    sw.setHanging(true);
    expect((await sw.get(path, page)).body).toEqual(saved.body);
  });

  it('waits once for the page, not again for each of its files', async () => {
    const sw = worker();
    const files = ['/widget.js', '/model.js', '/front.css'];
    await sw.get('/', page);
    const saved = [];
    for (const file of files) saved.push((await sw.get(file)).body);
    sw.setHanging(true);
    sw.waits.length = 0;
    await sw.get('/', page);
    const offline = [];
    for (const file of files) offline.push((await sw.get(file)).body);
    expect(offline).toEqual(saved);
    expect(sw.waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(5000);
  });

  it('a quick answer does not count as slow later on', async () => {
    const sw = worker();
    const first = await sw.get('/', page);
    await sw.get('/', page);
    await new Promise((r) => setTimeout(r, 60)); // twice the time limit, 100 times faster
    sw.setDelay(8); // an ordinary network, well within the limit
    const later = await sw.get('/', page);
    expect((later.body as { n: number }).n).toBe((first.body as { n: number }).n + 2);
  });

  it('gives fresh pages and files again once the network answers', async () => {
    const sw = worker();
    const first = await sw.get('/', page);
    await sw.get('/widget.js');
    sw.setHanging(true);
    await sw.get('/', page);
    sw.setHanging(false);
    // The first open after a timeout may still use the saved copy; the one after it may not.
    await sw.get('/', page);
    await new Promise((r) => setTimeout(r, 5));
    const later = await sw.get('/', page);
    expect((later.body as { n: number }).n).toBeGreaterThan((first.body as { n: number }).n + 1);
    expect(sw.store.size).toBe(2);
  });
});

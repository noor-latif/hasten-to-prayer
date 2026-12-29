/**
 * Bönetider service worker (scope /).
 *
 * - Push: shows the notification the server sends ({ title, body, url, tag }) and, on click,
 *   focuses an open / window or opens one.
 * - Offline: keeps the page shell (with /kalender), the last /api/islamic-calendar
 *   answer and the last /api/prayer-times answer, so the installed app opens without a network,
 *   for each timetable source apart (/api/prayer-times and
 *   /api/prayer-times?source=<id> are kept under their own keys). Everything is network first:
 *   fresh files and answers win when online (so a deploy reaches installed apps on their next
 *   open), and the cache is only the fallback. For the pages and static files, a network slower
 *   than SLOW_MS gives way to the cached copy: a phone without a connection may leave requests
 *   hanging instead of failing them.
 */

const VERSION = 'hasten-prayer-v1';
const SLOW_MS = 3000;
/** After a timeout, how long the cached copies are used without waiting again (unless the network answers). */
const SLOW_PAUSE_MS = 30_000;
const CACHE = VERSION;
const API_URL = '/api/prayer-times';
/** The year of fasting days and events: one answer, the same for both timetables. */
const CALENDAR_URL = '/api/islamic-calendar';
/** Pages the installed app opens offline (the calendar notifications open /kalender). */
const PAGES = ['/', '/kalender'];
const DEFAULT_URL = '/';

/** The page shell: the page, its scripts and styles, manifest and icons. */
const SHELL = [
  '/',
  '/widget.css',
  '/widget.js',
  '/model.js',
  '/sources.js',
  '/moon.js',
  '/moon-disc.js',
  '/sky.js',
  '/theme.js',
  '/theme-flip.js',
  '/front.css',
  '/front.js',
  '/push.js',
  '/calendar.js',
  '/upcoming.js',
  '/upcoming.css',
  '/kalender',
  '/kalender/kalender.js',
  '/kalender/remind.js',
  '/kalender/kalender.css',
  '/widget/snap.css',
  '/widget/render.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // One failed file must not stop the worker from installing.
      await Promise.allSettled(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' }))));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key.startsWith('hasten-prayer-') && key !== CACHE).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

/**
 * Network first, cache as the offline fallback. The fresh answer is kept under `cacheKey`.
 * `fresh` revalidates past the HTTP cache (static files carry max-age=3600). With `limit` and a
 * cached copy to fall back on, a network slower than SLOW_MS gives way to it. A page loads its
 * files one after another, so only the first of them waits: until the network answers again, the
 * rest take their cached copies at once.
 */
let slowUntil = 0;
async function networkFirst(request, cacheKey, { fresh = false, limit = false } = {}) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(cacheKey);
  const network = (async () => {
    const response = await fetch(fresh ? new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' }) : request);
    slowUntil = 0;
    if (response && response.ok) await cache.put(cacheKey, response.clone());
    return response;
  })();
  network.catch(() => undefined); // a timed-out fetch that fails later is not an unhandled rejection
  try {
    const response = await (cached && limit ? inTime(network) : network);
    if (response && response.ok) return response;
    return cached ?? response;
  } catch {
    if (cached) return cached;
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

/** The network's answer, or a rejection when it has had its time. */
async function inTime(network) {
  let timer;
  const slow = new Promise((_, reject) => {
    timer = setTimeout(
      () => {
        slowUntil = Date.now() + SLOW_PAUSE_MS;
        reject(new Error('slow'));
      },
      Date.now() < slowUntil ? 0 : SLOW_MS,
    );
  });
  try {
    return await Promise.race([network, slow]);
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    const page = url.pathname.replace(/\/$/, '') || '/';
    if (PAGES.includes(page)) event.respondWith(networkFirst(request, page, { limit: true }));
    return;
  }

  // The calendar (fasting days and events): today's answer, kept for offline. A ?from= answer
  // (time travel, tests) is never kept.
  if (url.pathname === CALENDAR_URL && url.search === '') {
    event.respondWith(networkFirst(request, CALENDAR_URL));
    return;
  }

  // Today's answer of a timetable: the default source has no query, another one only ?source=<id>.
  // Each is kept under its own key, so the two timetables never stand in for each other offline.
  if (url.pathname === API_URL && (url.search === '' || /^\?source=[a-z]+$/.test(url.search))) {
    event.respondWith(networkFirst(request, `${API_URL}${url.search}`));
    return;
  }

  // Static files only: never the push API under /push/, any other calendar or timetable answer
  // under /api/, or the worker itself. The app owns this whole origin, so everything else is its
  // own file; pages are navigations and never reach this branch.
  if (
    !url.pathname.startsWith('/push/') &&
    !url.pathname.startsWith('/api/') &&
    url.pathname !== '/sw.js' &&
    request.mode !== 'navigate'
  ) {
    event.respondWith(networkFirst(request, url.pathname, { fresh: true, limit: true }));
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const title = typeof payload.title === 'string' && payload.title ? payload.title : 'Bönetider';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    tag: typeof payload.tag === 'string' ? payload.tag : undefined,
    data: { url: typeof payload.url === 'string' ? payload.url : DEFAULT_URL },
    icon: '/icons/icon-192.png',
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const target = new URL(event.notification.data?.url || DEFAULT_URL, self.location.origin).href;
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => {
        try {
          // The app owns this whole origin, so any window on it is one to focus.
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });
      if (open) {
        try {
          const there = open.url === target ? open : await open.navigate(target);
          return (there ?? open).focus();
        } catch {
          // A window this worker cannot navigate falls through to opening a new one.
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});

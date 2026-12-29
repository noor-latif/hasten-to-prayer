/**
 * Bönetider push notifications — client module (ES module, no UI).
 *
 * The designer builds the visible controls on top of this module. Everything the server offers
 * is wrapped here; nothing in this file renders or touches the DOM.
 *
 * ── API ──────────────────────────────────────────────────────────────────────────────────────
 *
 *   EVENT_GROUPS          Array of { id, label, events: [{ id, label, detail? }] } grouped by prayer,
 *                         "Övrigt" and "Fasta och högtider" (the evening-before reminders), for
 *                         rendering the checkboxes. All ids are the server's.
 *   ALL_EVENTS            Every event id (array of strings).
 *   DEFAULT_EVENTS        The default set the server uses for a new subscription.
 *   CALENDAR_EVENTS       The four "Fasta och högtider" reminders.
 *   withCalendarEvents(events, on)  `events` with those four all on or all off, the rest kept.
 *
 *   pushSupport()         'ok' | 'needs-install' (iOS, not on the Home Screen) | 'unsupported'
 *                         | 'server-off' (this deployment carries no push backend)
 *                         | 'denied' (notifications blocked in browser settings).
 *   probeServer()         Promise<boolean>: asks GET /push/key whether this deployment carries the
 *                         push backend, and remembers the answer for pushSupport().
 *   isStandalone()        true when running as the installed app (Home Screen / standalone).
 *   registerServiceWorker()  Registers /sw.js with scope '/'; resolves to the
 *                         ServiceWorkerRegistration.
 *
 *   getState()            Promise<{ subscribed: boolean, events: string[] }>. The chosen events
 *                         are remembered per device in localStorage.
 *   enable(events?, source?)  Asks for notification permission, subscribes, and saves the chosen
 *                         events (default DEFAULT_EVENTS) for the timetable `source` (sources.js;
 *                         default Sunnicentret). Call it directly inside the click/tap
 *                         handler: requestPermission() runs synchronously before any await.
 *                         Resolves { ok: true, events } or { ok: false, reason } when permission
 *                         is not granted; throws on other failures.
 *   setEvents(events, source?)  Saves a new event list (and the source, when given) for the
 *                         existing subscription. Resolves { ok: true, events }; throws when not
 *                         subscribed or the server refuses.
 *   setSource(source)     Moves the existing subscription to another timetable (the same one
 *                         subscription, its events unchanged). Resolves { ok: true }.
 *   syncedSource()        The source the server last confirmed for this device's subscription.
 *   disable()             Unsubscribes on the server and in the browser and forgets the events.
 *                         Resolves { ok: true }.
 *
 *   Install helpers (Android's beforeinstallprompt; iOS uses the Share menu instead):
 *   canPromptInstall()    true when the browser offered an install prompt we captured.
 *   promptInstall()       Shows the captured prompt. Resolves 'accepted' | 'dismissed' | null.
 */

export const EVENT_GROUPS = [
  {
    id: 'fajr',
    label: 'Fajr',
    events: [
      { id: 'fajr-begins', label: 'När bönen börjar' },
      { id: 'fajr-iqamah-soon', label: '10 min före Iqamah' },
      { id: 'fajr-iqamah', label: 'Vid Iqamah' },
    ],
  },
  {
    id: 'dhuhr',
    label: 'Dhuhr',
    events: [
      { id: 'dhuhr-begins', label: 'När bönen börjar' },
      { id: 'dhuhr-iqamah-soon', label: '10 min före Iqamah' },
      { id: 'dhuhr-iqamah', label: 'Vid Iqamah' },
    ],
  },
  {
    id: 'asr',
    label: 'Asr',
    events: [
      { id: 'asr-begins', label: 'När bönen börjar' },
      { id: 'asr-iqamah-soon', label: '10 min före Iqamah' },
      { id: 'asr-iqamah', label: 'Vid Iqamah' },
    ],
  },
  {
    id: 'maghrib',
    label: 'Maghrib',
    events: [
      { id: 'maghrib-begins', label: 'När bönen börjar' },
      { id: 'maghrib-iqamah-soon', label: '10 min före Iqamah' },
      { id: 'maghrib-iqamah', label: 'Vid Iqamah' },
    ],
  },
  {
    id: 'isha',
    label: 'Isha',
    events: [
      { id: 'isha-begins', label: 'När bönen börjar' },
      { id: 'isha-iqamah-soon', label: '10 min före Iqamah' },
      { id: 'isha-iqamah', label: 'Vid Iqamah' },
    ],
  },
  {
    id: 'extras',
    label: 'Övrigt',
    events: [
      { id: 'last-third', label: 'Sista tredjedelen av natten' },
      { id: 'sunrise', label: 'Soluppgång' },
      { id: 'jumuah', label: "Jumu'ah (fredag)" },
    ],
  },
  {
    // The evening before, at 20:00 (server/push/events.ts CALENDAR_REMINDER_TIME). All off by default.
    id: 'calendar',
    label: 'Fasta och högtider',
    events: [
      { id: 'fast-monday-thursday', label: 'Måndagar och torsdagar', detail: 'Påminnelsen kommer söndag och onsdag kväll.' },
      { id: 'fast-white-days', label: 'De vita dagarna', detail: 'Den 13, 14 och 15 i varje islamisk månad.' },
      {
        id: 'fast-sunnah',
        label: 'Fler sunnahfastor',
        detail: 'Arafah-dagen, Tasu’a och Ashura, Dhul-Hijjahs första dagar och de sex dagarna i Shawwal.',
      },
      {
        id: 'islamic-events',
        label: 'Ramadan, Eid och andra högtider',
        detail: 'Ramadan, de sista tio nätterna, båda Eid, Dhul-Hijjah, Arafah, nyåret och Ashura.',
      },
    ],
  },
];

export const ALL_EVENTS = EVENT_GROUPS.flatMap((group) => group.events.map((event) => event.id));

export const DEFAULT_EVENTS = ['fajr-begins', 'dhuhr-begins', 'asr-begins', 'maghrib-begins', 'isha-begins'];

/** The evening-before reminders of fasting days and events ("Fasta och högtider"). */
export const CALENDAR_EVENTS = EVENT_GROUPS.find((group) => group.id === 'calendar').events.map((event) => event.id);

/**
 * `events` with the calendar reminders all on (`on`) or all off, every other choice kept: what
 * "Påminn mig" on /kalender saves.
 */
export function withCalendarEvents(events, on) {
  const rest = (Array.isArray(events) ? events : []).filter((id) => !CALENDAR_EVENTS.includes(id));
  return normaliseEvents(on ? [...rest, ...CALENDAR_EVENTS] : rest);
}

const SW_URL = '/sw.js';
const SW_SCOPE = '/';
const API = {
  key: '/push/key',
  subscribe: '/push/subscribe',
  prefs: '/push/prefs',
  unsubscribe: '/push/unsubscribe',
};
const EVENTS_STORAGE_KEY = 'hasten.prayer.push.events';
const SOURCE_STORAGE_KEY = 'hasten.prayer.push.source';

let deferredPrompt = null;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep the browser's mini-banner from showing; the page's own button asks later.
    event.preventDefault();
    deferredPrompt = event;
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
  });
}

function isIos() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS reports itself as a Mac with touch.
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  const byMedia = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  return Boolean(byMedia) || window.navigator?.standalone === true;
}

/**
 * Whether this deployment carries the backend notifications need (a stored subscription, VAPID
 * keys and a sender). A copy without one answers 501 on /push/key; until the probe says
 * otherwise, assume it is there.
 */
let serverPush = true;

/** Called by probeServer() and by the tests; `false` makes pushSupport() say 'server-off'. */
export function setServerPush(available) {
  serverPush = available !== false;
}

/** Asks this deployment whether it can send notifications. Resolves the answer. */
export async function probeServer() {
  try {
    const res = await fetch(API.key, { headers: { accept: 'application/json' }, cache: 'no-store' });
    // A deployment with no sender answers { key: null }: there is nothing to subscribe with.
    const { key } = res.ok ? await res.json() : { key: null };
    setServerPush(typeof key === 'string' && key.length > 0);
  } catch {
    setServerPush(false);
  }
  return serverPush;
}

export function pushSupport() {
  if (!serverPush) return 'server-off';
  const pushable =
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    typeof Notification !== 'undefined';
  if (!pushable) return 'unsupported';
  if (isIos() && !isStandalone()) return 'needs-install';
  if (Notification.permission === 'denied') return 'denied';
  return 'ok';
}

function normaliseEvents(events) {
  const wanted = new Set(Array.isArray(events) ? events : []);
  return ALL_EVENTS.filter((id) => wanted.has(id));
}

function loadEvents() {
  try {
    const raw = localStorage.getItem(EVENTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normaliseEvents(parsed) : null;
  } catch {
    return null;
  }
}

function saveEvents(events) {
  try {
    localStorage.setItem(EVENTS_STORAGE_KEY, JSON.stringify(events));
  } catch {
    // Private mode or storage full: the subscription still works; only the local memory is lost.
  }
}

function clearEvents() {
  try {
    localStorage.removeItem(EVENTS_STORAGE_KEY);
    localStorage.removeItem(SOURCE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** Subscriptions from before there were two timetables follow Sunnicentret. */
export function syncedSource() {
  try {
    return localStorage.getItem(SOURCE_STORAGE_KEY) ?? 'sunnicentret';
  } catch {
    return 'sunnicentret';
  }
}

function saveSource(source) {
  try {
    localStorage.setItem(SOURCE_STORAGE_KEY, source);
  } catch {
    // ignore: the next page load syncs again
  }
}

function urlBase64ToUint8Array(base64) {
  const padded = (base64 + '==='.slice((base64.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Push request failed: ${response.status}`);
  return response.json();
}

export async function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('Service workers are not supported');
  }
  return navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
}

export async function getState() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return { subscribed: false, events: [] };
  }
  const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (!registration) return { subscribed: false, events: [] };
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return { subscribed: false, events: [] };
  return { subscribed: true, events: loadEvents() ?? [...DEFAULT_EVENTS] };
}

/**
 * Ask for permission and subscribe. requestPermission() is the very first thing that runs, so
 * the call stays inside the browser's user-gesture window when called from a click handler.
 */
export async function enable(events = DEFAULT_EVENTS, source = 'sunnicentret') {
  if (typeof Notification === 'undefined') throw new Error('Notifications are not supported');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: permission };

  const chosen = normaliseEvents(events);
  const registration = await registerServiceWorker();
  await navigator.serviceWorker.ready;

  const keyResponse = await fetch(API.key);
  if (!keyResponse.ok) throw new Error(`Push key request failed: ${keyResponse.status}`);
  const { key } = await keyResponse.json();

  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key),
    }));

  const result = await postJson(API.subscribe, { subscription: subscription.toJSON(), events: chosen, source });
  saveEvents(result.events ?? chosen);
  saveSource(source);
  return { ok: true, events: result.events ?? chosen };
}

export async function setEvents(events, source) {
  const chosen = normaliseEvents(events);
  const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  if (!subscription) throw new Error('Not subscribed');
  const result = await postJson(API.prefs, { endpoint: subscription.endpoint, events: chosen, source });
  saveEvents(result.events ?? chosen);
  if (source) saveSource(source);
  return { ok: true, events: result.events ?? chosen };
}

export async function setSource(source) {
  await setEvents(loadEvents() ?? [...DEFAULT_EVENTS], source);
  return { ok: true };
}

export async function disable() {
  const registration =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? await navigator.serviceWorker.getRegistration(SW_SCOPE)
      : null;
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  if (subscription) {
    try {
      await postJson(API.unsubscribe, { endpoint: subscription.endpoint });
    } finally {
      await subscription.unsubscribe();
    }
  }
  clearEvents();
  return { ok: true };
}

export function canPromptInstall() {
  return deferredPrompt !== null;
}

export async function promptInstall() {
  if (!deferredPrompt) return null;
  const prompt = deferredPrompt;
  deferredPrompt = null;
  await prompt.prompt();
  const choice = await prompt.userChoice;
  return choice?.outcome ?? null;
}

/**
 * Bönetider · Göteborg — "Påminn mig" on /kalender: the fasting and events reminders
 * (the evening before, at 20.00) with one switch, without the prayer notifications.
 *
 * The same steps as Notiser on the front (widget.js notifyState), in the same order: install the
 * app first, then allow notifications, then the switch. Not subscribed yet: the switch subscribes
 * to the four calendar reminders alone. Already subscribed: it adds or removes only those four,
 * and keeps the prayer choices (turning them off when nothing else is on turns notifications off).
 *
 * QA only, over plain http (production is https): ?app=1 renders as the installed app and
 * ?push=demo keeps the choices in memory, as on the front.
 */

import * as push from '../push.js';
import { pageSource } from '../sources.js';

const NOTE = {
  'needs-install': 'Påminnelser fungerar när Hasten to Prayer är installerad på hemskärmen.',
  unsupported: 'Den här webbläsaren kan inte visa notiser.',
  deniedIos: 'Notiser är avstängda. Slå på dem i Inställningar → Notiser → Hasten to Prayer.',
  deniedAndroid: 'Notiser är avstängda. Håll ned appikonen, tryck Appinfo → Notiser och slå på dem.',
  deniedOther: 'Notiser är avstängda. Tillåt dem i webbläsarens inställningar för den här sidan.',
};

const qa = location.protocol === 'http:';
const params = new URLSearchParams(location.search);
const qaApp = qa && params.get('app') === '1';
const demo = qa && params.get('push') === 'demo';

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => qaApp || push.isStandalone();

/** In memory only: ?push=demo. */
const demoApi = (() => {
  let st = { subscribed: false, events: [] };
  return {
    getState: async () => st,
    enable: async (events) => ((st = { subscribed: true, events }), { ok: true, events }),
    setEvents: async (events) => ((st = { ...st, events }), { ok: true, events }),
    disable: async () => ((st = { subscribed: false, events: [] }), { ok: true }),
  };
})();
const api = demo ? demoApi : push;

function deniedText() {
  if (isIos()) return NOTE.deniedIos;
  if (/Android/i.test(navigator.userAgent)) return NOTE.deniedAndroid;
  return NOTE.deniedOther;
}

/** Where the reminders stand: needs-install, unsupported, denied or ok (the switch). */
function state() {
  const support = demo ? 'ok' : push.pushSupport();
  if (support === 'unsupported') return support;
  if (!installed()) return 'needs-install';
  return support === 'denied' ? 'denied' : 'ok';
}

export function wireRemind(root) {
  if (!root) return;
  const sw = root.querySelector('#remind-switch');
  const note = root.querySelector('#remind-note');
  const install = root.querySelector('#remind-install');
  const how = root.querySelector('#remind-how');
  const more = root.querySelector('#remind-more');
  const status = root.querySelector('#remind-status');
  const prefs = { subscribed: false, events: [], busy: false };

  const isOn = () => prefs.subscribed && push.CALENDAR_EVENTS.some((id) => prefs.events.includes(id));

  function render() {
    const st = state();
    root.dataset.state = st;
    note.textContent = st === 'ok' ? '' : st === 'denied' ? deniedText() : NOTE[st] ?? '';
    note.hidden = st === 'ok';
    sw.hidden = st !== 'ok';
    sw.setAttribute('aria-checked', String(isOn()));
    sw.setAttribute('aria-busy', String(prefs.busy));
    const canPrompt = push.canPromptInstall();
    install.hidden = !(st === 'needs-install' && canPrompt);
    how.hidden = !(st === 'needs-install' && !canPrompt);
    more.hidden = !isOn();
  }

  const read = () =>
    api
      .getState()
      .then((s) => {
        prefs.subscribed = s.subscribed;
        prefs.events = s.subscribed ? s.events : [];
      })
      .catch(() => undefined)
      .finally(render);

  sw.addEventListener('click', () => {
    if (prefs.busy) return;
    status.textContent = '';
    const turnOn = !isOn();
    prefs.busy = true;
    render();
    let work;
    if (!prefs.subscribed) {
      // Not subscribed: the calendar reminders alone. The permission request runs inside the tap.
      work = api.enable(push.CALENDAR_EVENTS, pageSource()).then((res) => {
        if (res.ok) {
          prefs.subscribed = true;
          prefs.events = res.events;
          status.textContent = 'Påminnelserna är på.';
        } else if (res.reason !== 'denied') status.textContent = 'Tillåt notiser för att få dem.';
      });
    } else {
      const events = push.withCalendarEvents(prefs.events, turnOn);
      work = (events.length ? api.setEvents(events) : api.disable().then(() => ({ ok: true, events: [] }))).then((res) => {
        prefs.subscribed = events.length > 0;
        prefs.events = res.events ?? events;
        status.textContent = turnOn ? 'Påminnelserna är på.' : 'Påminnelserna är avstängda.';
      });
    }
    work
      .catch(() => {
        status.textContent = turnOn ? 'Kunde inte slå på notiser. Försök igen.' : 'Kunde inte spara. Försök igen.';
        return read();
      })
      .finally(() => {
        prefs.busy = false;
        render();
      });
  });

  install.addEventListener('click', () => push.promptInstall().then(render));
  addEventListener('appinstalled', render);
  render();
  if (installed() || demo) read();
}

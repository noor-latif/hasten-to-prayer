/**
 * Bönetider · Göteborg — "Kommande": the next fasting day and the days to the next Eid or event.
 *
 * `renderUpcoming` draws the card from calendar.js's `cardView` (the front's card, and the top of
 * /kalender). `createUpcoming` keeps the front's card fed: the last answer of
 * /api/islamic-calendar is saved on the device, so the card paints at once and offline, and a new
 * one is asked for once the saved answer is from an earlier day.
 */

import { CALENDAR_API, CALENDAR_CACHE_KEY, CALENDAR_PAGE, cardView, isCalendarAnswer, moonIcon } from './calendar.js';

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
}

/** A circle struck through: fasting is not allowed on this day. */
const NO_FAST =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="7.5"/><path d="M6.7 17.3 17.3 6.7"/></svg>';
const CHEVRON =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 5.5 16 12l-6.5 6.5"/></svg>';

/** One row: the moon of that evening (or the struck circle), the name and date, and when. */
export function rowEl(row) {
  const now = row.when === 'Idag' || row.kind === 'ramadan';
  return h(
    'li',
    { class: 'up-row', 'data-kind': row.kind, 'data-now': now ? 'true' : null },
    h('span', { class: 'up-ico', html: row.kind === 'forbidden' ? NO_FAST : moonIcon(row.date) }),
    h(
      'span',
      { class: 'up-text' },
      h('span', { class: 'up-title', text: row.title }),
      h(
        'span',
        { class: 'up-sub' },
        row.sub,
        row.subHijri ? [', ', h('span', { class: 'up-hijri', text: row.subHijri })] : null,
        row.estimated ? h('span', { class: 'up-est', text: ' (beräknat)' }) : null,
      ),
    ),
    row.when ? h('span', { class: 'up-when', text: row.when }) : null,
  );
}

/**
 * Draws the card into `el` (a <section>). `link`: show the way to the whole year (the front).
 * `view` null: the answer has not come yet, or is too old to say anything; the card hides.
 */
export function renderUpcoming(el, view, { link = true, headingLevel = 2 } = {}) {
  el.hidden = !view;
  if (!view) return;
  el.classList.add('up');
  el.setAttribute('aria-labelledby', 'up-title');
  const head = h(
    'div',
    { class: 'up-head' },
    h(`h${headingLevel}`, { class: 'up-heading', id: 'up-title', text: 'Kommande' }),
    link ? h('a', { class: 'up-link', href: CALENDAR_PAGE }, 'Hela året', h('span', { class: 'up-chev', html: CHEVRON })) : null,
  );
  const group = (caption, rows) =>
    rows.length
      ? [
          h('p', { class: 'up-cap', 'aria-hidden': 'true', text: caption }),
          h('ul', { class: 'up-rows', 'aria-label': caption }, rows.map(rowEl)),
        ]
      : [];
  el.replaceChildren(head, ...group('Fasta', view.fast), ...group('Högtider', view.events));
}

/**
 * The front's card. `today()` is the Stockholm date the page lives in (it follows ?now=);
 * `from` asks the API for that day instead of today (time travel), and then nothing is saved.
 */
export function createUpcoming(el, { today, from = null }) {
  let answer = null;
  let painted = '';
  let asked = 0;
  let inFlight = false;

  if (!from) {
    try {
      const saved = JSON.parse(localStorage.getItem(CALENDAR_CACHE_KEY) ?? 'null');
      if (isCalendarAnswer(saved)) answer = saved;
    } catch {
      /* private mode or a broken entry: fetch instead */
    }
  }

  function paint() {
    const day = today();
    const key = `${day}|${answer?.generatedAt ?? ''}`;
    if (key === painted) return;
    painted = key;
    renderUpcoming(el, answer ? cardView(answer, day) : null);
  }

  async function load() {
    if (inFlight) return;
    inFlight = true;
    asked = Date.now();
    try {
      const url = from ? `${CALENDAR_API}?from=${encodeURIComponent(from)}` : CALENDAR_API;
      const res = await fetch(url, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!isCalendarAnswer(json)) throw new Error('unexpected payload');
      answer = json;
      if (!from) {
        try {
          localStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify(json));
        } catch {
          /* fine without */
        }
      }
      paint();
    } catch (err) {
      console.warn('Bönetider: kunde inte hämta kalendern', err);
    } finally {
      inFlight = false;
    }
  }

  /** Each paint of the front: redraw when the day changed, and ask again for an answer from an earlier day (at most every 10 min). */
  function tick() {
    paint();
    const stale = !answer || (from ? false : answer.from < today());
    if (stale && Date.now() - asked > 600000) load();
  }

  paint();
  load();
  addEventListener('online', () => {
    if (!answer || (!from && answer.from < today())) load();
  });
  return { tick };
}

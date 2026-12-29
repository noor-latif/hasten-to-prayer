/**
 * Bönetider · Göteborg — the year of fasting days and significant days (/kalender).
 *
 * One answer of /api/islamic-calendar (the same one the front's card keeps), drawn as the
 * "Kommande" card and then one section per Hijri month: its fasts and days in date order, each
 * with the moon of its evening, and its Mondays and Thursdays. The calendar notifications open
 * this page. Offline it draws the saved answer, seen from today (calendar.js `rebase`).
 *
 * ?now=<ISO instant with offset> shows the page as on that day (nothing is saved then).
 */

import { parseNowParam, stockholmClock } from '../model.js';
import {
  CALENDAR_API,
  CALENDAR_CACHE_KEY,
  cardView,
  isCalendarAnswer,
  moonIcon,
  rangeLabel,
  relativeDays,
  yearSections,
} from '../calendar.js';
import { renderUpcoming } from '../upcoming.js';
import { wireRemind } from './remind.js';

const params = new URLSearchParams(location.search);
const nowInstant = parseNowParam(params.get('now'));
const timeTravel = nowInstant != null;
const shift = timeTravel ? nowInstant - Date.now() : 0;
const today = () => stockholmClock(Date.now() + shift).date;

const card = document.getElementById('kl-up');
const year = document.getElementById('kl-year');
const status = document.getElementById('kl-status');
const estimatedNote = document.getElementById('kl-estimated');

/** Relative days are shown where they help: soon, and for the big days. */
const SOON = 14;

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

const NO_FAST =
  '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="7.5"/><path d="M6.7 17.3 17.3 6.7"/></svg>';

function rowEl(r, day) {
  const now = day >= r.from && day <= r.to;
  const showWhen = !now && (r.daysUntil <= SOON || r.kind === 'event' || r.kind === 'ramadan' || r.key === 'eid-al-fitr' || r.key === 'eid-al-adha' || r.key === 'arafah' || r.key === 'ashura');
  const sub = [r.hijri, r.note].filter(Boolean).join('. ');
  return h(
    'li',
    { class: 'up-row kl-row', 'data-kind': r.kind, 'data-now': now ? 'true' : null },
    h('span', { class: 'up-ico', html: r.kind === 'forbidden' ? NO_FAST : moonIcon(r.from) }),
    h(
      'span',
      { class: 'up-text' },
      h('span', { class: 'up-title' }, r.title, r.kind === 'forbidden' ? h('span', { class: 'kl-tag', text: 'Ingen fasta' }) : null),
      h('span', { class: 'up-sub' }, sub, r.estimated ? h('span', { class: 'up-est', text: ' (beräknat)' }) : null),
    ),
    h(
      'span',
      { class: 'kl-when' },
      h('span', { class: 'kl-date', text: rangeLabel(r.from, r.to) }),
      now ? h('span', { class: 'kl-rel', text: 'Idag' }) : showWhen ? h('span', { class: 'kl-rel', text: relativeDays(r.daysUntil) }) : null,
    ),
  );
}

function sectionEl(s, day) {
  const id = `m-${s.key}`;
  return h(
    'section',
    { class: 'kl-month', 'aria-labelledby': id, 'data-current': s.current ? 'true' : null },
    h('div', { class: 'kl-month-head' }, h('h2', { class: 'kl-month-title', id, text: s.title }), h('p', { class: 'kl-month-span', text: s.span })),
    s.rows.length ? h('ul', { class: 'up-rows kl-rows' }, s.rows.map((r) => rowEl(r, day))) : null,
    s.weekly.length
      ? h(
          'div',
          { class: 'kl-weekly' },
          h('p', { class: 'kl-weekly-cap', id: `${id}-w`, text: 'Måndagar och torsdagar' }),
          h(
            'ul',
            { class: 'kl-chips', 'aria-labelledby': `${id}-w` },
            s.weekly.map((w) => h('li', { 'data-now': w.today ? 'true' : null, 'aria-current': w.today ? 'date' : null, text: w.label })),
          ),
        )
      : null,
  );
}

let answer = null;
let drawn = '';

function draw() {
  const day = today();
  const key = `${day}|${answer?.generatedAt}`;
  if (!answer || key === drawn) return;
  drawn = key;
  renderUpcoming(card, cardView(answer, day), { link: false });
  const sections = yearSections(answer, day);
  year.replaceChildren(...sections.map((s) => sectionEl(s, day)));
  year.setAttribute('aria-busy', 'false');
  estimatedNote.hidden = !sections.some((s) => s.estimated);
  status.textContent = sections.length ? '' : 'Kunde inte hämta kalendern. Försöker igen …';
}

function readSaved() {
  if (timeTravel) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(CALENDAR_CACHE_KEY) ?? 'null');
    return isCalendarAnswer(saved) ? saved : null;
  } catch {
    return null;
  }
}

let retry = 30000;
async function load() {
  try {
    const url = timeTravel ? `${CALENDAR_API}?from=${today()}` : CALENDAR_API;
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!isCalendarAnswer(json)) throw new Error('unexpected payload');
    answer = json;
    retry = 30000;
    if (!timeTravel) {
      try {
        localStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify(json));
      } catch {
        /* fine without */
      }
    }
    draw();
  } catch (err) {
    console.warn('Bönetider: kunde inte hämta kalendern', err);
    if (!answer) status.textContent = 'Kunde inte hämta kalendern. Försöker igen …';
    setTimeout(load, retry);
    retry = Math.min(retry * 2, 600000);
  }
}

wireRemind(document.getElementById('kl-remind'));

answer = readSaved();
if (answer) draw();
else status.textContent = 'Hämtar kalendern …';
load();
addEventListener('online', load);
// The page may stay open past midnight: redraw for the new day.
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && draw());
setInterval(draw, 60000);

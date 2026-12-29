/**
 * Bönetider · Göteborg — the printable month table (/manad).
 *
 * Reads the month from /api/prayer-times?month=YYYY-MM (one request per month, cached in memory)
 * and draws one row per day: date, the five prayers' Börjar, Soluppgång and the Hijri date.
 * Prev/next shift the month; "Skriv ut" prints the table (one A4 portrait page).
 */

import {
  API,
  isValidIsoMonth,
  shiftIsoMonth,
  monthLabelSv,
  stockholmClock,
  parseNowParam,
} from '../model.js';
import { pageSource, sourceById, withSource } from '../sources.js';

const COLS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
const params = new URLSearchParams(location.search);
// ?now=<ISO instant with offset> travels the clock, so today's highlight can be checked any day.
const nowInstant = parseNowParam(params.get('now'));
const clockShift = nowInstant != null ? nowInstant - Date.now() : 0;
const nowMs = () => Date.now() + clockShift;
const todayIso = () => stockholmClock(nowMs()).date;

// The timetable: ?source= (the front's link carries it), else the device's choice.
const source = sourceById(pageSource());

let month = isValidIsoMonth(params.get('month') ?? '') ? params.get('month') : todayIso().slice(0, 7);
let seq = 0;
const cache = new Map();

const labelEl = document.getElementById('month-label');
const rowsEl = document.getElementById('month-rows');
const statusEl = document.getElementById('month-status');
const prevBtn = document.getElementById('month-prev');
const nextBtn = document.getElementById('month-next');
const printBtn = document.getElementById('month-print');
const sourceEl = document.getElementById('month-source');

function setStatus(text) {
  statusEl.textContent = text;
}

function renderRows(days) {
  const today = todayIso();
  const frag = document.createDocumentFragment();
  for (const day of days) {
    const tr = document.createElement('tr');
    if (day.date === today) {
      tr.dataset.today = 'true';
      tr.setAttribute('aria-current', 'date');
    }
    const dateTd = document.createElement('td');
    dateTd.className = 'mt-date';
    const weekday = document.createElement('span');
    weekday.className = 'mt-weekday';
    weekday.textContent = day.weekdayShort;
    const dayNum = document.createElement('span');
    dayNum.className = 'mt-day';
    dayNum.textContent = String(day.day);
    dateTd.append(weekday, ' ', dayNum);
    tr.append(dateTd);

    const byKey = Object.fromEntries(day.rows.map((r) => [r.key, r]));
    for (const key of COLS) {
      const td = document.createElement('td');
      td.className = 'mt-time';
      td.textContent = byKey[key]?.begins ?? '--:--';
      tr.append(td);
    }

    const hijriTd = document.createElement('td');
    hijriTd.className = 'mt-hijri';
    hijriTd.textContent = day.hijri;
    tr.append(hijriTd);
    frag.append(tr);
  }
  rowsEl.replaceChildren(frag);
}

function updateSource(days) {
  if (!sourceEl) return;
  const anyCalculated = days.some((d) => d.source === 'calculated');
  sourceEl.textContent = anyCalculated
    ? 'Moskén har inte publicerat sin tidtabell för det här året än: tiderna är beräknade med samma metod som tidtabellen (MWL 18°/17°, Göteborg) och kan skilja några minuter. Solens bana är beräknad för Göteborg.'
    : `Tiderna följer ${source.timetableOf} tidtabell. Solens bana följer ${source.city}.`;
}

/** Whose table it is, on the screen and on paper; the way back keeps the timetable. */
function showSource() {
  const kicker = document.getElementById('month-kicker');
  if (kicker) kicker.textContent = `${source.fullName} · ${source.city}`;
  const back = document.querySelector('.month-back');
  if (back) back.href = withSource('/', source.id);
}

async function load(target) {
  month = target;
  const my = ++seq;
  labelEl.textContent = monthLabelSv(month);
  document.title = `Månadstabell ${monthLabelSv(month)} · Bönetider · Göteborg — Hasten to Prayer`;
  prevBtn.disabled = true;
  nextBtn.disabled = true;
  if (printBtn) printBtn.disabled = true;
  const url = new URL(location.href);
  url.searchParams.set('month', month);
  history.replaceState(null, '', url);

  if (cache.has(month)) {
    const data = cache.get(month);
    renderRows(data.days);
    updateSource(data.days);
    setStatus('');
    prevBtn.disabled = false;
    nextBtn.disabled = false;
    if (printBtn) printBtn.disabled = false;
    return;
  }

  setStatus('Hämtar tider …');
  try {
    const res = await fetch(withSource(`${API}?month=${encodeURIComponent(month)}`, source.id), { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!json || json.month !== month || !Array.isArray(json.days)) throw new Error('unexpected payload');
    cache.set(month, json);
    if (my !== seq) return;
    renderRows(json.days);
    updateSource(json.days);
    setStatus('');
  } catch (err) {
    if (my !== seq) return;
    console.warn('Bönetider: kunde inte hämta månadstabellen', err);
    setStatus('Kunde inte hämta tiderna. Försök igen.');
  } finally {
    if (my === seq) {
      prevBtn.disabled = false;
      nextBtn.disabled = false;
      if (printBtn) printBtn.disabled = false;
    }
  }
}

prevBtn.addEventListener('click', () => load(shiftIsoMonth(month, -1)));
nextBtn.addEventListener('click', () => load(shiftIsoMonth(month, 1)));
printBtn.addEventListener('click', () => window.print());
showSource();
load(month);

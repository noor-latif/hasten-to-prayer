/**
 * Bönetider · Göteborg — the front of the page (Siluett): the city, one calm card with the next
 * prayer, Göteborg's skyline with the real moon over it, and on the ground below it the day: the
 * five prayers in one row with their bells, their Iqamah, the rest of the day and the sun's path.
 * Drawn from the same model as every widget (model.js).
 *
 * At 390×675 everything down to the five (and their Iqamah) is on the first screen: the skyline
 * gives way on a short screen, never the card or the five.
 */
import { THIRD_KEY, UNAVAILABLE_TEXT, countdownParts, shortMinutes, toMinutes, yOf } from './model.js';
import { syncSky } from './sky.js';
import { isMoonUp, moonState } from './moon.js';
import { drawMoon } from './moon-disc.js';
import { DEFAULT_SOURCE, sourceById, sourceOfData, timetableToggle, withSource } from './sources.js';

const NS = 'http://www.w3.org/2000/svg';
/** The moon's size in CSS px: small, but its phase still reads (16 px did not). */
const MOON_PX = 28;
/** The altitude at the top of the skyline's sky (the winter full moon stands ~59°). */
const MOON_TOP_ALT = 60;
const root = document.documentElement;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) el.append(c);
  return el;
}

function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

const setText = (el, text) => {
  if (el && el.textContent !== text) el.textContent = text;
};

/* ── Icons ─────────────────────────────────────────────────────────────────
   One idea for all of them: where the sun stands against the horizon at that prayer. Fajr is the
   first light with no sun yet, Dhuhr the sun at its highest, Asr the sun on its way down, Maghrib
   the sun going under, Isha the moon. */

const icon = (body) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const ICONS = {
  [THIRD_KEY]: icon('<path d="M4 17a8 8 0 0 1 12-6.93" opacity=".4"/><path d="M16 10.07A8 8 0 0 1 20 17" stroke-width="2.6"/>'),
  fajr: icon('<path d="M2.5 18h19"/><path d="M8.5 18a3.5 3.5 0 0 1 7 0"  opacity=".95"/><path d="M5.2 14.6A7.6 7.6 0 0 1 18.8 14.6" opacity=".55"/>'),
  sunrise: icon('<path d="M2.5 18h19"/><path d="M7.8 18a4.2 4.2 0 0 1 8.4 0Z" fill="currentColor"/><path d="M12 7.6v2.6M5.4 10.6l1.7 1.7M18.6 10.6l-1.7 1.7"/>'),
  dhuhr: icon(
    '<circle cx="12" cy="12" r="4.1" fill="currentColor"/><path d="M12 2.9v2.3M12 18.8v2.3M2.9 12h2.3M18.8 12h2.3M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>',
  ),
  asr: icon('<path d="M2.5 19h19"/><circle cx="12" cy="11.2" r="3.7" fill="currentColor"/><path d="M12 3.2v1.9M4 11.2h1.9M18.1 11.2H20M6.3 5.5l1.4 1.4M17.7 5.5l-1.4 1.4"/>'),
  maghrib: icon('<path d="M2.5 15h19"/><path d="M7.8 15a4.2 4.2 0 0 1 8.4 0Z" fill="currentColor"/><path d="M6.5 18.4h11M9.6 21.4h4.8" opacity=".6"/>'),
  isha: icon('<path d="M19.6 14.4A8.2 8.2 0 0 1 9.6 4.4a8.2 8.2 0 1 0 10 10Z" fill="currentColor"/>'),
};

const BELL = icon(
  '<g class="b-body"><path d="M6 16.6V11a6 6 0 0 1 12 0v5.6l1.5 1.7h-15Z"/><path d="M10.2 20.9a2 2 0 0 0 3.6 0"/></g><path class="b-slash" d="M4 4l16 16.6"/>',
);

function svgFrom(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup;
  return t.content.firstElementChild;
}

const chevron = (dir) => svgFrom(icon(dir < 0 ? '<path d="M14.5 5.5 8 12l6.5 6.5"/>' : '<path d="M9.5 5.5 16 12l-6.5 6.5"/>'));

/* ── The skyline: Göteborg from the river ─────────────────────────────────
   Älvsborgsbron's pylons and cables, the gantry crane at Eriksberg, houses along the quay, and a
   mosque on the hill. Our own drawing, in two depths. */

function skyline() {
  const cable = (x0, y0, x1, y1, sag) => `M${x0} ${y0}Q${(x0 + x1) / 2} ${Math.max(y0, y1) + sag} ${x1} ${y1}`;
  const hangers = (x0, y0, x1, y1, sag, n) => {
    let d = '';
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const cy = Math.max(y0, y1) + sag;
      const y = (1 - t) ** 2 * y0 + 2 * t * (1 - t) * cy + t * t * y1;
      const x = x0 + (x1 - x0) * t;
      if (y < 119) d += `M${x.toFixed(1)} ${y.toFixed(1)}V120`;
    }
    return d;
  };
  const pylon = (x) => `M${x - 6} 150L${x - 3.4} 40h2.2V62h2.4V40h2.2L${x + 6} 150h-3.4L${x + 1.9} 124h-3.8L${x - 2.6} 150Z`;
  let houses = '';
  const lit = [];
  // Quay houses: x, width, height, roof (0 flat, 1 gable).
  const row = [
    [20, 34, 24, 1], [56, 26, 32, 0], [84, 40, 22, 1], [330, 30, 20, 1], [362, 24, 28, 0], [388, 34, 19, 1],
    [424, 20, 26, 1], [452, 30, 20, 0], [488, 26, 24, 1], [812, 26, 24, 1], [838, 18, 34, 0], [856, 30, 26, 1],
    [888, 22, 20, 1], [1000, 34, 26, 1], [1036, 22, 36, 0], [1060, 40, 24, 1], [1104, 28, 30, 1], [1134, 46, 22, 0],
  ];
  for (const [x, w, hh, gable] of row) {
    houses += `M${x} 150V${150 - hh}${gable ? `L${x + w / 2} ${150 - hh - w * 0.28}L${x + w} ${150 - hh}` : `h${w}`}V150Z`;
    for (let i = 0; i < (hh > 24 ? 2 : 1); i++) if ((x * 7 + i * 13) % 5 < 3) lit.push([x + 5 + ((x * 3 + i * 11) % Math.max(4, w - 10)), 150 - hh + 6 + i * 7]);
  }
  // The mosque on its hill: body, drum, dome, finial, two small domes, a slender minaret.
  const hill = 'M548 150C566 147 574 139 584 137.5C606 134 640 131 676 128L772 127C796 131 822 144 852 150Z';
  const mosque =
    'M684 129V108H764V129Z M690 108v-3h68v3Z ' +
    'M705 105V97H743V105Z M702.5 97C702.5 84 712 79.5 724 69C736 79.5 745.5 84 745.5 97Z M723.3 70V61h1.4v9Z ' +
    'M686 108C686 102.4 690 100.6 693.5 97C697 100.6 701 102.4 701 108Z M747 108C747 102.4 751 100.6 754.5 97C758 100.6 762 102.4 762 108Z ' +
    'M658.6 129L659.4 73H666.6L667.4 129Z M656.6 73.5V70.5H669.4V73.5Z M660 70.5V58H666V70.5Z M658.8 58.2V56.4H667.2V58.2Z M659.6 56.4L663 40L666.4 56.4Z';
  const crescent = (x, y, r) => `M${x + r * 0.55} ${y - r * 0.85}A${r} ${r} 0 1 0 ${x + r * 0.95} ${y + r * 0.35}A${r * 0.82} ${r * 0.82} 0 0 1 ${x + r * 0.55} ${y - r * 0.85}Z`;
  const crane = 'M930 150L936 74H941L939 150ZM972 150L966 74H961L963 150ZM918 68H984V75H918ZM944 68V60H960V68Z';
  const windows = [
    ...lit.map(([x, y]) => `M${x.toFixed(1)} ${y.toFixed(1)}h2v2.8h-2Z`),
    ...[694, 705, 716, 728, 739, 750].map((x) => `M${x} 124V117.5A2.2 2.2 0 0 1 ${x + 4.4} 117.5V124Z`),
  ].join('');
  const deck = 'M150 119.5H598V123H150ZM584 119.5H602V140H584Z';
  return s(
    'svg',
    { class: 'fr-skyline', viewBox: '0 0 1200 150', preserveAspectRatio: 'xMidYMax slice', 'aria-hidden': 'true', focusable: 'false' },
    s('path', {
      class: 'sk-far',
      d: 'M0 150V122C60 112 120 118 190 110S330 96 410 106S540 120 620 108S760 92 850 100S1010 118 1090 106S1170 104 1200 108V150Z',
    }),
    s('g', { class: 'sk-near' },
      s('path', { d: pylon(250) + pylon(520) + deck }),
      s('path', { class: 'sk-line', d: cable(250, 41, 520, 41, 134) + cable(150, 119, 250, 41, -20) + cable(520, 41, 596, 119, -26) }),
      s('path', { class: 'sk-hair', d: hangers(250, 41, 520, 41, 134, 24) + hangers(520, 41, 596, 119, -26, 8) + hangers(150, 119, 250, 41, -20, 9) }),
      s('path', { d: hill + mosque + crescent(724, 55.4, 5) + crescent(663, 35.4, 3.5) + crane + houses }),
      s('path', { d: 'M0 150V146H1200V150Z' }),
    ),
    s('path', { class: 'sk-windows', d: windows }),
  );
}

/* ── The sun's path: the day's curve, with the next prayer named on it ───── */

function buildPath() {
  const svg = s('svg', { viewBox: '0 0 1440 120', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
  const refs = { svg };
  const clip = (id) => {
    const rect = s('rect', { x: 0, y: 0, width: 0, height: 120 });
    svg.append(s('clipPath', { id }, rect));
    return rect;
  };
  refs.elapsed = clip('fr-elapsed');
  refs.third = clip('fr-third');
  refs.lines = [
    s('path', { class: 'fp-rest' }),
    s('path', { class: 'fp-third', 'clip-path': 'url(#fr-third)' }),
    s('path', { class: 'fp-done', 'clip-path': 'url(#fr-elapsed)' }),
  ];
  svg.append(s('path', { class: 'fp-horizon', d: 'M0 60H1440' }), ...refs.lines);
  refs.marks = h('div', { class: 'fp-marks' });
  refs.sun = h('span', { class: 'fp-sun' });
  refs.el = h('figure', { class: 'fr-path', 'data-dc-id': 'sun-path', 'aria-hidden': 'true' }, svg, refs.marks, refs.sun);
  return refs;
}

const altitudeAt = (sun, min) => {
  const alts = sun?.altitudes ?? [];
  if (!alts.length) return null;
  const step = sun.stepMinutes ?? 15;
  const i = Math.min(alts.length - 2, Math.max(0, Math.floor(min / step)));
  return alts[i] + (alts[i + 1] - alts[i]) * Math.min(1, Math.max(0, (min - i * step) / step));
};

function paintPath(refs, view, m) {
  const sun = view.sun;
  refs.el.hidden = !sun?.altitudes?.length;
  if (refs.el.hidden) return;
  const step = sun.stepMinutes ?? 15;
  const d = `M${sun.altitudes.map((a, i) => `${i * step},${yOf(a).toFixed(2)}`).join('L')}`;
  for (const p of refs.lines) if (p.getAttribute('d') !== d) p.setAttribute('d', d);
  const today = view.live && view.isToday && m.onSunDay;
  refs.elapsed.setAttribute('width', today ? String(m.clock.minutes) : '0');
  refs.sun.hidden = !today || m.sunAlt == null;
  if (!refs.sun.hidden) {
    refs.sun.style.cssText = `left:${((m.clock.minutes / 1440) * 100).toFixed(2)}%;top:${((yOf(m.sunAlt) / 120) * 100).toFixed(2)}%`;
    refs.sun.dataset.below = String(m.sunAlt < 0);
  }
  const third = view.rows.find((r) => r.key === THIRD_KEY);
  const fajr = view.rows.find((r) => r.key === 'fajr');
  if (third && fajr) {
    const from = toMinutes(third.begins) > toMinutes(fajr.begins) ? 0 : toMinutes(third.begins);
    refs.third.setAttribute('x', String(from));
    refs.third.setAttribute('width', String(toMinutes(fajr.begins) - from));
  }
  const nextKey = view.live ? m.next?.key : null;
  refs.marks.replaceChildren(
    ...view.rows
      .filter((r) => r.key !== 'sunrise' && r.key !== THIRD_KEY)
      .map((r) => {
        const min = toMinutes(r.begins);
        const x = (min / 1440) * 100;
        const next = r.key === nextKey;
        // The next prayer is named: clear of the sun, and never off the edge.
        const mark = h('span', { class: 'fp-mark', 'data-next': next }, next ? h('b', { text: r.label }) : null);
        mark.dataset.side = x > 82 ? 'left' : 'mid';
        mark.style.cssText = `left:${x.toFixed(2)}%;top:${((yOf(altitudeAt(sun, min)) / 120) * 100).toFixed(2)}%`;
        return mark;
      }),
  );
}

/* ── The front ─────────────────────────────────────────────────────────── */

/**
 * `bells`: { state(eventId) → 'on' | 'off' | 'idle', toggle(eventId) }.
 * `nav`: { step(delta), today() }.
 */
export function createFront(el, { bells, nav }) {
  const refs = { el };
  const head = el.querySelector('.fr-head');
  refs.source = el.querySelector('#fr-source');
  refs.city = el.querySelector('#fr-city');
  refs.toggle = el.querySelector('#fr-toggle');
  refs.scene = h('div', { class: 'fr-scene', 'aria-hidden': 'true', 'data-phase': 'night' });

  // The card: the next prayer, always the live one, whichever day the ground below shows.
  refs.kicker = h('p', { class: 'fr-kicker' });
  refs.name = h('h2', { class: 'fr-name' });
  refs.time = h('p', { class: 'fr-time' });
  refs.count = h('p', { class: 'fr-count', role: 'timer', 'aria-live': 'off' });
  refs.iqamah = h('p', { class: 'fr-now-iqamah' });
  refs.status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  refs.hero = h(
    'section',
    { class: 'fr-hero', 'data-dc-id': 'hero' },
    h('div', { class: 'fr-next', 'data-dc-id': 'next-card' }, refs.kicker, refs.name, refs.time, refs.count),
    refs.iqamah,
    refs.status,
  );
  refs.empty = h('p', { class: 'fr-empty', text: UNAVAILABLE_TEXT, hidden: true });

  /* The skyline, and the moon over it where it really is: across is the azimuth (north, east,
     south, west, north, left to right, as the stars drift) and up is the altitude from the
     rooftops. It sets behind the city; below the horizon it is not there at all. */
  refs.moon = h('img', { class: 'fr-moon', alt: '', width: MOON_PX, height: MOON_PX, decoding: 'async', hidden: true });
  refs.horizon = h('div', { class: 'fr-horizon', 'data-dc-id': 'skyline' }, h('div', { class: 'fr-moonsky', 'data-dc-id': 'moon' }, refs.moon), skyline());

  // The ground: the day, its five prayers in one row, their Iqamah, and the rest of the day.
  refs.date = h('p', { class: 'fr-date' });
  refs.hijri = h('p', { class: 'fr-hijri' });
  refs.prev = h('button', { type: 'button', class: 'fr-step', 'aria-label': 'Föregående dag' }, chevron(-1));
  refs.next = h('button', { type: 'button', class: 'fr-step', 'aria-label': 'Nästa dag' }, chevron(1));
  refs.today = h('button', { type: 'button', class: 'fr-today', text: 'Idag', hidden: true });
  refs.bar = h('div', { class: 'fr-bar', 'data-dc-id': 'day-bar', role: 'group', 'aria-label': 'Välj dag' }, h('div', { class: 'fr-dates' }, refs.date, refs.hijri), refs.today, refs.prev, refs.next);
  refs.five = h('ol', { class: 'fr-five', 'data-dc-id': 'five' });
  refs.extras = h('ul', { class: 'fr-extras', 'data-dc-id': 'extras' });
  refs.path = buildPath();
  refs.daylight = h('span', {});
  // The month table opens in a new tab (it is for reading and printing beside the page), and says so.
  refs.month = h(
    'a',
    { class: 'fr-month', href: '/manad', target: '_blank', rel: 'noopener' },
    'Månadstabell',
    h('span', { class: 'sr-only', text: ' (öppnas i ny flik)' }),
    svgFrom(icon('<path d="M14 4h6v6"/><path d="M20 4l-8.5 8.5"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>')),
  );
  refs.foot = h('p', { class: 'fr-foot', 'data-dc-id': 'day-foot' }, refs.daylight, refs.month);
  refs.day = h('section', { class: 'fr-day', 'aria-label': 'Dagens böner' }, refs.bar, refs.five, refs.extras, refs.path.el, refs.foot);

  // Kommande: the next fasting day and the next Eid or event (upcoming.js fills it). Under the day,
  // so the five stay on the first screen.
  refs.upcomingCard = h('section', { class: 'fr-up-card', hidden: true });
  refs.upcoming = h('div', { class: 'fr-up', 'data-dc-id': 'upcoming' }, refs.upcomingCard);

  el.prepend(refs.scene);
  el.append(refs.empty, refs.hero, refs.horizon, refs.day, refs.upcoming);
  refs.head = head;

  /* ── The timetable toggle: one tap from one of the city's two timetables to the other ────────
     Only for a city with exactly two (sources.js); a later city list chooses the city, this stays
     beside it. Two native radios under one name, so the state is read out and the arrow keys
     work; a choice applies at once. With one timetable the mosque is plain text under the city.
     The chosen timetable is also the one the notifications follow: while they are on, a small bell
     sits in the chosen half and moves with the choice. */
  let current = DEFAULT_SOURCE;
  let toggleCity = null;
  let following = false;
  let onChange = () => {};
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  refs.toggle?.addEventListener('change', (e) => {
    const id = e.target?.value;
    if (id && id !== current) onChange(id);
  });
  // Read out with the toggle (aria-describedby), not as text of its own.
  const followNote = h('span', { id: 'fr-toggle-note', hidden: '' });

  function buildToggle(pair) {
    const legend = refs.toggle.querySelector('legend');
    refs.toggle.replaceChildren(
      legend,
      h('span', { class: 'fr-seg-thumb', 'aria-hidden': 'true' }),
      ...pair.map((src) =>
        h(
          'label',
          { class: 'fr-seg', 'data-dc-id': `toggle-${src.id}` },
          h('input', { type: 'radio', name: 'fr-source', value: src.id }),
          h('span', { class: 'fr-seg-bell', 'aria-hidden': 'true' }, svgFrom(BELL)),
          h('span', { class: 'fr-seg-name', text: src.mosque }),
        ),
      ),
      followNote,
    );
  }

  /** The thumb under the chosen half: the halves are as wide as their names, so it is measured. */
  function placeThumb() {
    const seg = refs.toggle?.querySelector('.fr-seg:has(input:checked)');
    if (!seg || refs.toggle.hidden) return;
    refs.toggle.style.setProperty('--x', `${seg.offsetLeft}px`);
    refs.toggle.style.setProperty('--w', `${seg.offsetWidth}px`);
    // No slide on the first placement: the thumb is simply there.
    if (!refs.toggle.dataset.ready) requestAnimationFrame(() => (refs.toggle.dataset.ready = ''));
  }
  addEventListener('resize', placeThumb);
  document.fonts?.ready.then(placeThumb);

  function paintFollow() {
    if (!refs.toggle) return;
    refs.toggle.dataset.follow = following ? 'on' : 'off';
    followNote.textContent = following ? `Notiserna följer ${sourceById(current).timetableOf} tidtabell.` : '';
    if (following) refs.toggle.setAttribute('aria-describedby', followNote.id);
    else refs.toggle.removeAttribute('aria-describedby');
    placeThumb();
  }

  /** Show `id` as the chosen timetable at once, before its times have arrived. */
  function setSource(id) {
    current = id;
    const src = sourceById(id);
    setText(refs.city, src.city);
    setText(refs.source, src.mosque);
    const pair = timetableToggle(id);
    if (refs.toggle) {
      refs.toggle.hidden = !pair;
      if (pair && toggleCity !== src.city) {
        toggleCity = src.city;
        buildToggle(pair);
      }
      for (const input of refs.toggle.querySelectorAll('input')) input.checked = input.value === id;
      paintFollow();
    }
    el.dataset.toggle = pair ? 'on' : 'off';
  }

  /** Whether notifications are on, and so follow the chosen timetable. */
  function setFollowing(on) {
    if (following === on) return;
    following = on;
    paintFollow();
  }

  /** The new timetable's times are on their way and none are saved: show nothing stale. */
  function setLoading() {
    el.dataset.state = 'loading';
  }

  refs.prev.addEventListener('click', () => nav.step(-1));
  refs.next.addEventListener('click', () => nav.step(1));
  refs.today.addEventListener('click', () => nav.today());

  const bellButtons = new Map();
  /* A prayer's Börjar notification: the whole column is the switch (one button laid over it), and
     a small bell in its top-right corner shows on, off or not in use at a glance. */
  const bellFor = (key, label) => {
    const id = `${key}-begins`;
    const b = h(
      'button',
      { type: 'button', class: 'fr-col-tap', 'aria-label': `Notis när ${label} börjar`, 'data-dc-id': `bell-${key}` },
      h('span', { class: 'fr-badge', 'aria-hidden': 'true' }, svgFrom(BELL)),
    );
    b.addEventListener('click', () => {
      const wasOn = b.dataset.bell === 'on';
      bells.toggle(id);
      if (!wasOn && b.dataset.bell === 'on') ring(b);
    });
    if (!bellButtons.has(id)) bellButtons.set(id, new Set());
    bellButtons.get(id).add(b);
    return b;
  };
  const ring = (b) => {
    if (reduced.matches) return;
    b.querySelector('svg').animate(
      [0, 15, -12, 8, -5, 0].map((deg) => ({ transform: `rotate(${deg}deg)` })),
      { duration: 620, easing: 'ease-out' },
    );
  };
  function paintBells() {
    for (const [id, set] of bellButtons) {
      const state = bells.state(id);
      for (const b of set) {
        if (!b.isConnected) set.delete(b);
        b.dataset.bell = state;
        b.setAttribute('aria-pressed', String(state === 'on'));
      }
    }
  }

  // One column of the five, a pill: icon, name, time, its own Iqamah in a tinted foot, and the bell
  // badge in its corner; a tap on the pill switches the notification. The Iqamah sits inside the
  // pill because a separate row under the five was not read as belonging to them (Noor, 22 Dec).
  function colEl(r) {
    return h(
      'li',
      { class: 'fr-col', 'data-key': r.key, 'data-dc-id': `col-${r.key}` },
      h('span', { class: 'fr-ico' }, svgFrom(ICONS[r.key])),
      h('span', { class: 'fr-prayer', text: r.label }),
      h('span', { class: 'fr-at', text: r.begins }),
      r.iqamah ? h('span', { class: 'sr-only', text: `, Iqamah ${r.iqamah}` }) : null,
      r.iqamah
        ? h('span', { class: 'fr-col-iq', 'aria-hidden': 'true' }, h('span', { class: 'fr-col-iq-cap', text: 'Iqamah' }), h('span', { class: 'fr-col-iq-at', text: r.iqamah }))
        : null,
      bellFor(r.key, r.label),
    );
  }

  function extraEl(r) {
    return h(
      'li',
      { class: 'fr-extra', 'data-key': r.key, 'data-dc-id': `row-${r.key}` },
      h('span', { class: 'fr-ico' }, svgFrom(ICONS[r.key])),
      h('span', { class: 'fr-prayer', text: r.label }),
      h('span', { class: 'fr-at', text: r.begins }),
    );
  }

  const rowState = (r, m) => {
    if (r.key === THIRD_KEY) return m.inLastThird ? 'current' : r.t != null && r.t <= m.now ? 'past' : 'future';
    if (m.next && r.key === m.next.key && r.day === m.next.day) return 'next';
    if (m.iqamahPending && r.key === m.iqamahPending.key && r.day === m.iqamahPending.day) return 'current';
    return r.t <= m.now ? 'past' : 'future';
  };

  const built = { day: '', hero: null, moon: '' };
  let last = null;
  let moonAt = null;

  function paintMoon(nowMs) {
    moonAt = nowMs;
    const state = moonState(nowMs);
    const up = isMoonUp(state);
    refs.moon.hidden = !up;
    if (!up) return;
    const day = root.dataset.theme === 'dawn';
    // Redraw only when what the eye could see changes: the theme, the phase or the tilt.
    const key = `${day}|${state.waxing}|${Math.round(state.fraction * 200)}|${Math.round(state.limbAngle / 3)}`;
    if (built.moon !== key) {
      built.moon = key;
      const canvas = document.createElement('canvas');
      drawMoon(canvas, state, MOON_PX, { day });
      // A data: URL, because the Content-Security-Policy allows img-src 'self' data: only.
      refs.moon.src = canvas.toDataURL('image/png');
    }
    refs.moon.alt = `Månen, ${Math.round(state.fraction * 100)} % belyst`;
    refs.moon.style.setProperty('--x', (state.azimuth / 360).toFixed(4));
    refs.moon.style.setProperty('--y', (1 - Math.min(1, Math.max(0, state.altitude) / MOON_TOP_ALT)).toFixed(4));
  }
  // Gryning shows the pale moon of a daylight sky, Skymning the moon of the night.
  new MutationObserver(() => moonAt != null && paintMoon(moonAt)).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  function paint(data, m, view, loading) {
    last = [data, m, view, loading];
    refs.empty.hidden = true;
    refs.scene.dataset.phase = m.phase;
    el.dataset.state = m.unavailable ? 'unavailable' : 'ready';
    // The line under the city: the mosque when there is no toggle to show it, or that these are
    // calculated times (the toggle keeps naming the mosque whose table they stand in for).
    const calculated = data.source === 'calculated';
    setText(refs.source, calculated ? 'Beräknade tider' : sourceById(sourceOfData(data)).mosque);
    refs.source.hidden = !calculated && el.dataset.toggle === 'on';

    // The card: the next prayer and its countdown; the iqamah that is running goes under it.
    const next = m.next;
    let countText = UNAVAILABLE_TEXT;
    let iqamahText = '';
    if (next) {
      const tomorrow = next.day !== m.clock.date;
      setText(refs.kicker, tomorrow ? 'Nästa bön\u00a0· i morgon' : 'Nästa bön');
      if (m.iqamahPending) {
        const left = Math.max(0, Math.round((m.iqamahPending.iq - m.now) / 1000));
        iqamahText = `${m.iqamahPending.label}\u00a0· Iqamah om ${shortMinutes(left)}`;
      }
      const cd = countdownParts(m.remaining);
      countText = `om ${cd.parts.map((p) => (p.u ? `${p.n}\u00a0${p.u}` : p.n)).join(' ')}`;
      refs.count.setAttribute('aria-label', `${next.label} om ${cd.text}`);
    } else {
      setText(refs.kicker, 'Nästa bön');
      refs.count.removeAttribute('aria-label');
    }
    el.dataset.iqamah = m.iqamahPending ? 'pending' : 'none';
    setText(refs.iqamah, iqamahText);
    setText(refs.name, next?.label ?? '—');
    setText(refs.time, next?.begins ?? '--:--');
    setText(refs.count, countText);
    const heroKey = next ? `${next.label} ${next.begins}` : UNAVAILABLE_TEXT;
    if (built.hero !== heroKey) {
      built.hero = heroKey;
      setText(refs.status, heroKey);
    }

    // The day on the ground. ‹ › browse it; the card above always stays with the live next prayer.
    setText(refs.date, view.dateLabel);
    setText(refs.hijri, view.live && !view.isToday ? `I morgon\u00a0· ${view.hijri}` : view.hijri);
    refs.today.hidden = view.live;
    // The arrows stay as they are while a day loads (dimming them for a moment read as a flicker);
    // the day on screen stays until the next has arrived.
    refs.day.setAttribute('aria-busy', String(Boolean(loading)));
    refs.month.href = withSource(`/manad?month=${view.date.slice(0, 7)}`, sourceOfData(data));
    setText(refs.daylight, view.daylight);

    const five = view.rows.filter((r) => r.key !== 'sunrise' && r.key !== THIRD_KEY);
    const extras = view.rows.filter((r) => r.key === 'sunrise' || r.key === THIRD_KEY);
    const dayKey = `${view.date}|${view.rows.map((r) => `${r.begins}/${r.iqamah ?? ''}`).join()}`;
    if (built.day !== dayKey) {
      built.day = dayKey;
      refs.five.replaceChildren(...five.map(colEl));
      refs.extras.replaceChildren(...extras.map(extraEl));
    }
    const paintState = (li, r) => {
      const state = view.live ? rowState(r, m) : 'none';
      if (li.dataset.state !== state) li.dataset.state = state;
      return state;
    };
    [...refs.five.children].forEach((li, i) => {
      const state = paintState(li, five[i]);
      if (state === 'next') li.setAttribute('aria-current', 'time');
      else li.removeAttribute('aria-current');
    });
    [...refs.extras.children].forEach((li, i) => paintState(li, extras[i]));

    paintBells();
    paintMoon(m.now);
    paintPath(refs.path, view, m);
    // The sky ends where the ground begins.
    refs.scene.style.height = `${refs.day.offsetTop}px`;
    syncSky(refs.scene);
  }

  /** The colour at the very top of the sky, for the browser's own bar above it. */
  const topColor = () => getComputedStyle(refs.scene).getPropertyValue('--s1').trim();
  /** Nothing to show: the first answer has not come and there is no saved one. */
  const showEmpty = () => (refs.empty.hidden = false);
  const repaint = () => last && paint(...last);
  return { upcomingHost: refs.upcomingCard, paint, repaint, paintBells, showEmpty, topColor, setSource, setFollowing, setLoading, onSourceChange: (fn) => (onChange = fn) };
}

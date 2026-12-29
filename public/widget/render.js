/**
 * The snapshot widget (/widget): one renderer for the page the Android "website widget"
 * apps capture and for its preview on /. It draws a snapView() from model.js: the next
 * prayer, its Börjar and Iqamah, and on the larger sizes the day's five prayers. No countdown and
 * no motion, because the apps capture a still on their own timer.
 */

export const SNAP_UNAVAILABLE = 'Kunde inte hämta tiderna';

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

/** `light` or `dark` for a requested theme; `auto` follows the device appearance. */
export function snapTone(theme, prefersLight = matchMedia('(prefers-color-scheme: light)').matches) {
  if (theme === 'light') return 'light';
  if (theme === 'auto') return prefersLight ? 'light' : 'dark';
  return 'dark';
}

/**
 * Paint `view` into `root` (an element with class "snap"). `size` is small | medium | large;
 * `theme` is light | dark | auto.
 */
export function renderSnap(root, view, { size = 'small', theme = 'dark' } = {}) {
  root.dataset.size = size;
  root.dataset.theme = theme;
  root.dataset.tone = snapTone(theme);
  root.dataset.phase = view?.phase ?? 'night';
  root.dataset.state = !view || view.unavailable ? 'unavailable' : view.iqamahPending ? 'iqamah' : 'ready';

  const hero = h('div', 'snap-hero');
  const eyebrow = h('p', 'snap-eyebrow');
  const name = h('p', 'snap-name');
  const time = h('p', 'snap-time');
  const iqamah = h('p', 'snap-iqamah');
  hero.append(eyebrow, name, time, iqamah);

  if (!view || view.unavailable) {
    eyebrow.textContent = SNAP_UNAVAILABLE;
    name.textContent = '—';
    time.textContent = '--:--';
    iqamah.textContent = 'Iqamah --:--';
    root.replaceChildren(body(hero));
    return;
  }

  const { next, iqamahPending } = view;
  eyebrow.textContent = iqamahPending
    ? `${iqamahPending.label} · iqamah ${iqamahPending.iqamah}`
    : view.tomorrow
      ? 'Nästa bön · i morgon'
      : 'Nästa bön';
  name.textContent = next.label;
  time.textContent = next.begins;
  iqamah.textContent = next.iqamah ? `Iqamah ${next.iqamah}` : '';
  if (next.iqamah) time.setAttribute('aria-label', `${next.label} börjar ${next.begins}`);

  const parts = [hero];
  if (size !== 'small' && view.rows.length) {
    const list = h('ol', 'snap-list');
    if (view.isTomorrowList) list.setAttribute('aria-label', `I morgon, ${view.dateLabel}`);
    if (size === 'large') {
      const head = h('li', 'snap-head');
      head.setAttribute('aria-hidden', 'true');
      head.append(h('span'), h('span', 'snap-row-time', 'Börjar'), h('span', 'snap-row-iqamah', 'Iqamah'));
      list.append(head);
    }
    for (const r of view.rows) {
      const li = h('li');
      li.dataset.state = r.state;
      li.append(h('span', 'snap-row-name', r.label), h('span', 'snap-row-time', r.begins));
      if (size === 'large') li.append(h('span', 'snap-row-iqamah', r.iqamah ?? ''));
      list.append(li);
    }
    parts.push(list);
  }
  if (size === 'large') parts.push(h('p', 'snap-date', view.isTomorrowList ? `I morgon · ${view.dateLabel}` : view.dateLabel));
  root.replaceChildren(body(...parts));
}

/** The laid-out content. It sits inside .snap (the size container) so every cq unit in its
 *  padding and type resolves against the widget itself, never against the page around a preview. */
function body(...parts) {
  const el = h('div', 'snap-body');
  el.append(...parts);
  return el;
}

/**
 * /widget — the page Android "website widget" apps (WebSnap, Widgetify …) capture.
 *
 * The server writes the current answer into the page (#prayer-data), so it is complete the moment
 * it loads, with no fetch to wait for. If the page stays open, it repaints at the next instant it
 * would look different (snapView's changesAt) and fetches a fresh answer when the date turns or the
 * data runs out. ?theme=light|dark|auto, ?size=small|medium|large, ?now=<ISO instant> (testing).
 */
import { API, parseNowParam, snapSize, snapTheme, snapView, stockholmClock } from '../model.js';
import { renderSnap } from './render.js';

const params = new URLSearchParams(location.search);
const root = document.getElementById('snap');
const theme = snapTheme(params.get('theme'));
const nowParam = parseNowParam(params.get('now'));
const shift = nowParam != null ? nowParam - Date.now() : 0;
const now = () => Date.now() + shift;

function readInline() {
  try {
    const json = JSON.parse(document.getElementById('prayer-data')?.textContent ?? 'null');
    return json?.rows && json?.next ? json : null;
  } catch {
    return null;
  }
}

let data = readInline();
let timer = 0;
let fetching = null;

async function refresh() {
  fetching ??= fetch(API, { headers: { accept: 'application/json' }, cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : null))
    .then((json) => {
      if (json?.rows && json?.next) data = json;
    })
    .catch(() => undefined)
    .finally(() => {
      fetching = null;
    });
  await fetching;
  paint();
}

function paint() {
  const t = now();
  const view = data ? snapView(data, t) : null;
  renderSnap(root, view, { size: snapSize(params.get('size'), innerWidth, innerHeight), theme });
  clearTimeout(timer);
  if (!view || view.unavailable) {
    timer = setTimeout(refresh, 60000);
    return;
  }
  // A new Stockholm date needs a new answer; anything else is a repaint of the data we have.
  const wait = Math.max(1000, Math.min(view.changesAt - t + 500, 30 * 60000));
  timer = setTimeout(() => (stockholmClock(now()).date !== data.date ? refresh() : paint()), wait);
}

addEventListener('resize', paint);
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', paint);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') paint();
});
if (data) paint();
else refresh();

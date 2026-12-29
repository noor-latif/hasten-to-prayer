/**
 * Bönetider · Göteborg — the living sky behind the page (.fr-scene). The widgets stay still.
 *
 * Skymning: stars that twinkle slowly and drift the way the real sky turns, a faint Milky Way,
 * now and then a shooting star, and thin moonlit clouds. Gryning: white clouds with a shaded
 * underside, drifting in two layers at two speeds.
 *
 * Battery: everything is drawn once per size and kept as images (live canvases cost a texture push
 * on every frame). The clouds are plain CSS animations on the compositor; the star layers are
 * moved with transform and opacity by one ticker about 12 times a second (their drift is under a
 * pixel a second, so 60 fps would only spend power). The ticker runs only while the tab is
 * visible, the scene is on screen and motion is allowed. With prefers-reduced-motion the sky is a
 * still picture of the same things.
 */

/** Randomness for visuals only (meteor timing and paths); nothing here is security-relevant. */
// nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- visual jitter, not a secret
const rand = () => Math.random();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const TICK_MS = 83;
const DRIFT_PX_S = 0.7;
// Two cloud layers, px per second: the far one slow, the near one faster.
const CLOUD_PX_S = [5, 9];
const STAR_PHASES = new Set(['night', 'dusk', 'dawn']);
// The bright stars twinkle in three groups, each on its own slow beat (seconds, phase).
const BRIGHT_GROUPS = [
  [4.7, 0],
  [6.9, 2.1],
  [9.3, 4.2],
];

const skies = new Set();
let timer = 0;
let lastTick = 0;
let clock = 0;

/* ── Small helpers ─────────────────────────────────────────────────────── */

function div(cls) {
  const el = document.createElement('div');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  return el;
}

/** A small seeded random generator, so the sky is the same sky on every visit. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const theme = () => document.documentElement.dataset.theme ?? 'dusk';

/* ── The live sky: drawing ─────────────────────────────────────────────── */

const STAR_TINTS = ['255 255 255', '214 226 255', '255 236 214', '236 240 255'];

/**
 * The star field, one tile W wide (drawn twice into a 2W canvas so the drift can wrap without a
 * seam). Group 0 and 1 breathe at different rates; the bright stars twinkle in three more groups.
 */
function starField(W, H) {
  const rand = seeded(1448);
  const stars = [];
  const count = Math.round((W * H) / 360);
  for (let i = 0; i < count; i++) {
    const u = rand();
    // Slightly more stars high up: the sky near the horizon is thicker air.
    const v = Math.pow(rand(), 1.25);
    const mag = rand();
    stars.push({
      x: u * W,
      y: v * H,
      r: mag > 0.97 ? 1.05 : mag > 0.85 ? 0.78 : 0.5,
      a: mag > 0.97 ? 0.95 : mag > 0.85 ? 0.75 : 0.35 + rand() * 0.35,
      tint: STAR_TINTS[Math.floor(rand() * STAR_TINTS.length)],
      group: i % 2,
    });
  }
  // The Milky Way: a soft, sinuous band of haze and many faint stars, periodic across the tile.
  const band = (x) => H * (0.42 + 0.2 * Math.sin((x / W) * Math.PI * 2 + 1.1));
  const haze = [];
  const dust = [];
  for (let i = 0; i < 26; i++) {
    const x = (i / 26) * W;
    haze.push({ x, y: band(x), r: Math.min(H, 520) * (0.15 + 0.06 * rand()) });
  }
  for (let i = 0; i < Math.round(count * 0.9); i++) {
    const x = rand() * W;
    const off = (rand() + rand() + rand() - 1.5) * H * 0.11;
    dust.push({ x, y: band(x) + off, r: 0.42, a: 0.18 + rand() * 0.28, group: i % 2 });
  }
  const bright = [];
  for (let i = 0; i < 9; i++) {
    bright.push({
      x: rand() * W,
      y: Math.pow(rand(), 1.4) * H * 0.82,
      size: 0.85 + rand() * 0.5,
      group: i % BRIGHT_GROUPS.length,
      spikes: i === 0,
      warm: i % 3 === 2,
    });
  }
  return { stars, haze, dust, bright };
}

function drawStars(canvas, field, group, W, H, dpr) {
  canvas.width = Math.round(W * 2 * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${W * 2}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const each = (x, r, fn) => {
    for (const dx of [-W, 0, W, 2 * W]) if (x + dx > -r * 4 && x + dx < W * 2 + r * 4) fn(x + dx);
  };
  if (group === 0) {
    for (const h of field.haze) {
      each(h.x, h.r, (x) => {
        const g = ctx.createRadialGradient(x, h.y, 0, x, h.y, h.r);
        g.addColorStop(0, 'rgb(190 205 255 / 0.05)');
        g.addColorStop(0.5, 'rgb(190 205 255 / 0.022)');
        g.addColorStop(1, 'rgb(190 205 255 / 0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - h.r, h.y - h.r, h.r * 2, h.r * 2);
      });
    }
  }
  for (const s of [...field.dust, ...field.stars]) {
    if (s.group !== group) continue;
    ctx.fillStyle = `rgb(${s.tint ?? '230 236 255'} / ${s.a})`;
    each(s.x, s.r, (x) => {
      ctx.beginPath();
      ctx.arc(x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    });
  }
}

function drawBright(canvas, field, group, W, H, dpr) {
  canvas.width = Math.round(W * 2 * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${W * 2}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  for (const s of field.bright) {
    if (s.group !== group) continue;
    const tint = s.warm ? '255 222 180' : '214 226 255';
    for (const x of [s.x, s.x + W]) {
      // A sharp point with a tight glow: a star, not an out-of-focus light.
      const r = 4 * s.size;
      const g = ctx.createRadialGradient(x, s.y, 0, x, s.y, r);
      g.addColorStop(0, 'rgb(255 255 255 / 1)');
      g.addColorStop(0.22, 'rgb(255 255 255 / 0.95)');
      g.addColorStop(0.36, `rgb(${tint} / 0.5)`);
      g.addColorStop(0.6, `rgb(${tint} / 0.12)`);
      g.addColorStop(1, `rgb(${tint} / 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x - r, s.y - r, r * 2, r * 2);
      if (s.spikes) {
        // Faint diffraction spikes on the brightest star.
        for (const [dx, dy] of [
          [1, 0],
          [0, 1],
        ]) {
          const len = 11 * s.size;
          const lg = ctx.createLinearGradient(x - dx * len, s.y - dy * len, x + dx * len, s.y + dy * len);
          lg.addColorStop(0, 'rgb(230 238 255 / 0)');
          lg.addColorStop(0.5, 'rgb(230 238 255 / 0.55)');
          lg.addColorStop(1, 'rgb(230 238 255 / 0)');
          ctx.fillStyle = lg;
          if (dx) ctx.fillRect(x - len, s.y - 0.3, len * 2, 0.6);
          else ctx.fillRect(x - 0.3, s.y - len, 0.6, len * 2);
        }
      }
    }
  }
}

/**
 * One cloud on its own small canvas: puffs piled on a flat base, softly lit from above, with a
 * blue-grey underside so its shape stands out against a pale sky.
 */
function cloudSprite(w, h, rand) {
  const c = document.createElement('canvas');
  const scale = 0.75;
  c.width = Math.ceil(w * scale);
  c.height = Math.ceil(h * scale);
  const ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  const base = h * 0.8;
  const puff = (x, y, r, a) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgb(255 255 255 / ${a})`);
    g.addColorStop(0.55, `rgb(255 255 255 / ${a * 0.72})`);
    g.addColorStop(1, 'rgb(255 255 255 / 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const n = Math.round(w / 7);
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    // Tallest a little off the middle, tapering to thin ends.
    const swell = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, f))), 0.8) * (0.65 + 0.35 * Math.sin(f * 9 + w));
    const r = h * (0.09 + 0.2 * swell) * (0.8 + rand() * 0.4);
    puff(w * (0.1 + 0.8 * f), base - r * (0.45 + rand() * 0.5) - swell * h * 0.18 * rand(), r, 0.8);
  }
  // The flat base: thin the cloud out below it.
  ctx.globalCompositeOperation = 'destination-out';
  const cut = ctx.createLinearGradient(0, base - h * 0.1, 0, base + h * 0.1);
  cut.addColorStop(0, 'rgb(0 0 0 / 0)');
  cut.addColorStop(1, 'rgb(0 0 0 / 1)');
  ctx.fillStyle = cut;
  ctx.fillRect(0, base - h * 0.1, w, h);
  // Shade from the middle down.
  ctx.globalCompositeOperation = 'source-atop';
  const shade = ctx.createLinearGradient(0, h * 0.3, 0, base + h * 0.05);
  shade.addColorStop(0, 'rgb(126 150 190 / 0)');
  shade.addColorStop(1, 'rgb(126 150 190 / 0.62)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  return c;
}

/** One cloud layer, a tile W wide drawn twice so its drift wraps without a seam. */
function drawClouds(canvas, layer, W, H) {
  canvas.width = Math.round(W * 2);
  canvas.height = Math.round(H);
  canvas.style.width = `${W * 2}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext('2d');
  const rand = seeded(layer ? 611 : 907);
  const count = Math.max(2, Math.round(W / (layer ? 260 : 170)));
  for (let i = 0; i < count; i++) {
    const w = (layer ? 190 : 105) * (0.8 + rand() * 0.6);
    const h = w * (layer ? 0.5 : 0.42);
    const sprite = cloudSprite(w, h, rand);
    const x = ((i + 0.15 + rand() * 0.6) / count) * W;
    // Even heights, so a phone always has one cloud high and one low.
    const y = H * (layer ? 0.1 + 0.62 * ((i * 0.618 + 0.1) % 1) : 0.04 + 0.8 * ((i * 0.618 + 0.45) % 1));
    ctx.globalAlpha = layer ? 0.95 : 0.7;
    for (const dx of [-W, 0, W, 2 * W]) ctx.drawImage(sprite, x + dx - w / 2, y - h / 2, w, h);
  }
}

/**
 * Draw once into a scratch canvas and show the result as an image. Live canvases are texture
 * layers that the compositor pushes on every frame; an image is uploaded once.
 */
function bake(img, draw) {
  const canvas = document.createElement('canvas');
  draw(canvas);
  img.style.width = canvas.style.width;
  img.style.height = canvas.style.height;
  // A data: URL, because the page's Content-Security-Policy allows img-src 'self' data: only.
  img.src = canvas.toDataURL('image/png');
}

function skyImage() {
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  return img;
}

function mountSky(root) {
  const el = div('sky');
  const stars = div('sky-stars');
  const drift = div('sky-drift');
  const a = skyImage();
  const b = skyImage();
  const brights = BRIGHT_GROUPS.map(skyImage);
  drift.append(a, b, ...brights);
  stars.append(drift);
  const clouds = div('sky-clouds');
  const cloudImgs = CLOUD_PX_S.map(() => {
    const layer = div('sky-cloud-layer');
    const img = skyImage();
    layer.append(img);
    clouds.append(layer);
    return img;
  });
  el.append(stars, clouds);
  root.prepend(el);

  const sky = { root, el, stars, drift, a, b, brights, clouds, cloudImgs, size: '', W: 0, onScreen: true, meteorAt: 0 };
  sky.io = new IntersectionObserver((entries) => {
    sky.onScreen = entries[entries.length - 1].isIntersecting;
    root.toggleAttribute('data-offscreen', !sky.onScreen);
    update();
  });
  sky.io.observe(root);
  skies.add(sky);
  return sky;
}

function layoutSky(sky) {
  const W = sky.root.clientWidth;
  const H = sky.root.clientHeight;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const size = `${W}x${H}@${dpr}`;
  if (!W || !H || size === sky.size) return;
  sky.size = size;
  sky.W = W;
  sky.H = H;
  const field = starField(W, H);
  bake(sky.a, (c) => drawStars(c, field, 0, W, H, dpr));
  bake(sky.b, (c) => drawStars(c, field, 1, W, H, dpr));
  sky.brights.forEach((img, i) => bake(img, (c) => drawBright(c, field, i, W, H, dpr)));
  sky.cloudImgs.forEach((img, i) => {
    bake(img, (c) => drawClouds(c, i, W, H));
    img.parentElement.style.setProperty('--w', `${W}px`);
    img.parentElement.style.setProperty('--t', `${(W / CLOUD_PX_S[i]).toFixed(1)}s`);
  });
  sky.drawn = true;
  frame(sky, 0);
}

/* ── The star layers' motion ───────────────────────────────────────────── */

const starsShown = (sky) => theme() === 'dusk' && (sky.root.dataset.stars === 'always' || STAR_PHASES.has(sky.root.dataset.phase));
const running = (sky) => !reduced.matches && !document.hidden && sky.onScreen && sky.drawn && starsShown(sky);

/** One frame of the stars at time t (seconds of motion so far). t = 0 is the still sky. */
function frame(sky, t) {
  if (!sky.W || !starsShown(sky)) return;
  // East to west is left to right on this chart (north, east, south, west, north).
  sky.drift.style.transform = `translate3d(${(((t * DRIFT_PX_S) % sky.W) - sky.W).toFixed(2)}px,0,0)`;
  sky.a.style.opacity = t ? (0.84 + 0.16 * Math.sin((t / 6.1) * Math.PI * 2)).toFixed(3) : '1';
  sky.b.style.opacity = t ? (0.78 + 0.22 * Math.sin((t / 8.7) * Math.PI * 2 + 1.7)).toFixed(3) : '1';
  sky.brights.forEach((img, i) => {
    const [period, phase] = BRIGHT_GROUPS[i];
    img.style.opacity = t ? (0.62 + 0.38 * Math.sin((t / period) * Math.PI * 2 + phase)).toFixed(3) : '0.9';
  });
}

function meteor(sky) {
  const W = sky.W;
  const H = Math.min(sky.H, innerHeight);
  if (!W || !H) return;
  const el = document.createElement('i');
  el.className = 'sky-meteor';
  const leftward = rand() < 0.5;
  const angle = 16 + rand() * 20;
  const length = 70 + rand() * 50;
  const x0 = W * (0.18 + rand() * 0.64);
  const y0 = H * (0.06 + rand() * 0.3);
  const dir = leftward ? -1 : 1;
  const rad = (angle * Math.PI) / 180;
  const travel = 110 + rand() * 70;
  const dx = Math.cos(rad) * travel * dir;
  const dy = Math.sin(rad) * travel;
  const rot = leftward ? 180 - angle : angle;
  el.style.width = `${length.toFixed(0)}px`;
  sky.stars.append(el);
  const anim = el.animate(
    [
      { transform: `translate(${x0}px, ${y0}px) rotate(${rot}deg) scaleX(0.2)`, opacity: 0 },
      { opacity: 1, offset: 0.18 },
      { opacity: 0.85, offset: 0.6 },
      { transform: `translate(${x0 + dx}px, ${y0 + dy}px) rotate(${rot}deg) scaleX(1)`, opacity: 0 },
    ],
    { duration: 900 + rand() * 350, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' },
  );
  anim.onfinish = anim.oncancel = () => el.remove();
}

/** Rare: the first within half a minute, then one every 40–120 s on average. */
function planMeteor(sky, first = false) {
  sky.meteorAt = clock + (first ? 9 + rand() * 18 : 40 + rand() * 80);
}

function tick() {
  timer = 0;
  const nowT = performance.now();
  // The sky's own clock only runs while it is shown, so it never jumps after a pause.
  clock += Math.min(0.25, (nowT - lastTick) / 1000);
  lastTick = nowT;
  let any = false;
  for (const sky of skies) {
    if (!sky.root.isConnected) {
      sky.io.disconnect();
      skies.delete(sky);
      continue;
    }
    if (!running(sky)) continue;
    any = true;
    frame(sky, clock);
    if (starsShown(sky)) {
      if (!sky.meteorAt) planMeteor(sky, true);
      else if (clock >= sky.meteorAt) {
        meteor(sky);
        planMeteor(sky);
      }
    }
  }
  if (any) timer = setTimeout(tick, TICK_MS);
}

/** Start or stop the ticker after anything that changes whether a sky may move. */
function update() {
  const any = [...skies].some(running);
  if (any && !timer) {
    lastTick = performance.now();
    timer = setTimeout(tick, TICK_MS);
  } else if (!any && timer) {
    clearTimeout(timer);
    timer = 0;
  }
  if (reduced.matches) for (const sky of skies) frame(sky, 0);
}

document.addEventListener('visibilitychange', update);
reduced.addEventListener?.('change', update);
// A theme switch shows the other sky's layers: draw their resting frame at once.
new MutationObserver(() => {
  for (const sky of skies) frame(sky, running(sky) ? clock : 0);
  update();
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

/* ── Entry point ───────────────────────────────────────────────────────── */

/** Called after every paint with the page's scene element: keeps its sky mounted, sized and running. */
export function syncSky(root) {
  const sky = [...skies].find((x) => x.root === root) ?? mountSky(root);
  layoutSky(sky);
  update();
}

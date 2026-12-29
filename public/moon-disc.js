/**
 * Bönetider · Göteborg — tonight's moon, drawn large enough to read its phase.
 *
 * The phase and the tilt are computed (moon.js); the face is our own drawing: the dark seas at
 * their real places on the near side, a few bright craters with rays, and fine noise. Drawn pixel
 * by pixel once per size, theme and phase, then left alone.
 */

// The seas: x east (right, as seen from Göteborg), y north, radii, depth. Unit disc. They run into
// each other as they do on the real moon: the great western ocean down the left side, and the
// chain from Serenity through Tranquillity on the right.
const SEAS = [
  [-0.26, 0.52, 0.31, 0.27, 1], // Imbrium
  [-0.6, 0.3, 0.22, 0.32, 0.82], // Procellarum, north
  [-0.66, -0.02, 0.22, 0.26, 0.78], // Procellarum, south
  [-0.38, -0.02, 0.2, 0.16, 0.62], // Insularum
  [-0.6, -0.4, 0.13, 0.13, 0.95], // Humorum
  [-0.26, -0.33, 0.25, 0.17, 0.72], // Nubium
  [0.26, 0.45, 0.19, 0.18, 1], // Serenitatis
  [0.42, 0.17, 0.26, 0.2, 1], // Tranquillitatis
  [0.05, 0.2, 0.12, 0.08, 0.55], // Vaporum
  [0.68, -0.04, 0.14, 0.2, 0.8], // Fecunditatis
  [0.52, -0.23, 0.11, 0.12, 0.75], // Nectaris
  [0.79, 0.29, 0.075, 0.12, 0.95], // Crisium
  [-0.05, 0.8, 0.42, 0.05, 0.5], // Frigoris
];
// Bright craters: x, y, radius, ray reach.
const CRATERS = [
  [-0.13, -0.68, 0.035, 0.75],
  [-0.33, 0.17, 0.035, 0.2],
  [-0.6, 0.14, 0.022, 0.14],
  [-0.67, 0.4, 0.022, 0.1],
  [0.55, 0.55, 0.018, 0.1],
  [0.82, -0.02, 0.02, 0.12],
];

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function hash(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0) * (1 - u) + hash(x0 + 1, y0) * u;
  const b = hash(x0, y0 + 1) * (1 - u) + hash(x0 + 1, y0 + 1) * u;
  return a * (1 - v) + b * v;
}

const fbm = (x, y) => noise(x, y) * 0.5 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.28 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.15 + noise(x * 9 + 4, y * 9) * 0.07;

/** How bright the ground is at (x, y) on the near side, 0…1. */
function albedo(x, y) {
  // Ragged shores: bend the coordinates before asking which sea we are in.
  const wx = x + (fbm(x * 4 + 11, y * 4 + 5) - 0.5) * 0.24 + (fbm(x * 17, y * 17 + 5) - 0.5) * 0.06;
  const wy = y + (fbm(x * 4 + 3, y * 4 + 17) - 0.5) * 0.24 + (fbm(x * 17 + 9, y * 17) - 0.5) * 0.06;
  // Soft hills added together, so neighbours melt into one sea instead of standing as islands.
  let depth = 0;
  for (const [cx, cy, rx, ry, k] of SEAS) depth += k * Math.exp(-1.15 * (((wx - cx) / rx) ** 2 + ((wy - cy) / ry) ** 2));
  const sea = smooth(0.2, 0.95, depth) * (0.8 + 0.4 * fbm(x * 6 + 21, y * 6 + 2));
  let light = 0.93 - 0.35 * sea + (fbm(x * 15, y * 15) - 0.5) * 0.13;
  for (const [cx, cy, r, reach] of CRATERS) {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d > reach) continue;
    const ray = Math.pow(noise(Math.atan2(dy, dx) * 4.2 + cx * 40, 1.5), 3) * (1 - d / reach);
    light += 0.34 * ray + 0.24 * (1 - smooth(r * 0.6, r * 1.6, d));
  }
  return Math.min(1, Math.max(0.3, light));
}

/**
 * Draw the moon `size` CSS px across. `state` comes from moonState(); `day` draws the pale moon of
 * a daylight sky, whose unlit part is simply the sky.
 */
export function drawMoon(canvas, state, size, { day = false } = {}) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const n = Math.round(size * dpr);
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(n, n);
  const R = n / 2 - 0.25;
  // In the moon's own frame north is up and a waxing moon is lit from the right (east limb first);
  // limbAngle says where that lit limb points on the sky, so the whole face turns with it.
  const lit = state.waxing ? 1 : -1;
  const turn = ((state.limbAngle - 90 * lit) * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const ci = 2 * state.fraction - 1;
  const si = Math.sqrt(Math.max(0, 1 - ci * ci)) * lit;
  const [r0, g0, b0] = day ? [255, 255, 255] : [250, 243, 226];
  for (let py = 0; py < n; py++) {
    for (let px = 0; px < n; px++) {
      const sx = (px + 0.5 - n / 2) / R;
      const sy = (py + 0.5 - n / 2) / R;
      const rr = sx * sx + sy * sy;
      if (rr > 1.02) continue;
      const x = sx * cos + sy * sin;
      const y = -(-sx * sin + sy * cos);
      const z = Math.sqrt(Math.max(0, 1 - rr));
      const sun = x * si + z * ci;
      const edge = 1 - smooth(1 - 1.5 / R, 1, Math.sqrt(rr));
      const a = albedo(x, y);
      // The real moon is nearly flat when lit; only the terminator falls off, over rough ground.
      const shade = smooth(-0.015, 0.2, sun + (a - 0.75) * 0.05) * (0.86 + 0.14 * Math.max(0, sun));
      const i = (py * n + px) * 4;
      if (day) {
        img.data[i] = r0;
        img.data[i + 1] = g0;
        img.data[i + 2] = b0;
        img.data[i + 3] = 255 * edge * shade * Math.pow(a, 1.7) * 0.96;
      } else {
        // Earthshine keeps the whole disc faintly there.
        const v = shade * a + (1 - shade) * 0.085 * a;
        img.data[i] = r0 * v + (1 - shade) * 6;
        img.data[i + 1] = g0 * v + (1 - shade) * 10;
        img.data[i + 2] = b0 * v + (1 - shade) * 22;
        img.data[i + 3] = 255 * edge;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

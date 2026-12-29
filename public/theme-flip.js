/**
 * Bönetider · Göteborg — the theme flip: the night grows out of the round toggle, and shrinks
 * back into it. After blogg.latif.se (latif-blog lib/theme-flip.ts): the circle centred on the
 * button and sized to cover the farthest corner, repeat presses ignored while it runs, and no
 * animation at all with prefers-reduced-motion.
 *
 * Two differences, on purpose:
 * - The blog's veil is a white circle with mix-blend-mode: difference, which shows the new theme
 *   only because the blog's dark palette is the exact inverse of its light one. Skymning and
 *   Gryning are not inverses, so the circle here is a View Transition clipping a picture of the
 *   real theme. Where View Transitions are missing, the theme simply switches.
 * - The blog's curve, cubic-bezier(1, -0.67, 0.5, 1), dips below zero for the first 61 % of the
 *   time. On the blog that is a scale, which stays visible; on a clip-path radius it is clamped to
 *   nothing, so the tap looked dead for half a second. This curve moves from the first frame.
 *
 * To Skymning the new, dark view is on top and its circle grows from the button's own size; to
 * Gryning the old, dark view stays on top and its circle shrinks back to the button.
 */

export const themeFlip = {
  durationMs: 1170,
  easing: 'cubic-bezier(0.45, 0, 0.2, 1)',
};

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let flipping = false;

/**
 * Switch to `target` ('dusk' or 'dawn') with the circle from `button`. `apply` makes the change
 * (sets data-theme and the rest) once, as the transition starts.
 */
export function flipTheme(button, target, apply) {
  if (flipping) return false;
  if (!document.startViewTransition || reduced.matches || document.hidden) {
    apply();
    return true;
  }
  const r = button?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : innerWidth / 2;
  const y = r ? r.top + r.height / 2 : innerHeight / 2;
  const from = r ? r.width / 2 : 0;
  const to = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const toDark = target === 'dusk';
  const root = document.documentElement;
  flipping = true;
  root.dataset.themeFlip = toDark ? 'dark' : 'light';
  const vt = document.startViewTransition(apply);
  const small = `circle(${from}px at ${x}px ${y}px)`;
  const large = `circle(${to}px at ${x}px ${y}px)`;
  let circle = null;
  vt.ready
    .then(() => {
      circle = root.animate(
        { clipPath: toDark ? [small, large] : [large, small] },
        {
          duration: themeFlip.durationMs,
          easing: themeFlip.easing,
          fill: 'forwards',
          pseudoElement: toDark ? '::view-transition-new(root)' : '::view-transition-old(root)',
        },
      );
    })
    .catch(() => {});
  // The flag keeps the default cross-fade off and the dark view on top; it may only go once the
  // whole transition is over, or the fade would start again on the finished view.
  vt.finished
    .catch(() => {})
    .finally(() => {
      // Held at its last frame until the transition is torn down (no flash of the unclipped
      // view), then removed so it cannot clip the next flip.
      circle?.cancel();
      flipping = false;
      delete root.dataset.themeFlip;
    });
  return true;
}

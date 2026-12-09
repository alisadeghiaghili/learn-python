/**
 * Boot splash lifecycle.
 *
 * The splash itself lives in index.html (pure HTML/CSS) so it paints before
 * the JS bundle and fonts arrive. This module dismisses it:
 *
 * - main.ts calls `hideBootSplash()` once the App shell is mounted, so the
 *   first statement a learner runs always reaches a live memory engine.
 * - `armBootFallback()` sets a hard timer so a failed mount can never wedge
 *   the page behind the splash.
 *
 * A minimum visible time keeps fast loads from flashing a half-typed
 * terminal for a few frames.
 */

declare global {
  interface Window {
    /** Splash start timestamp, stamped by the inline script in index.html. */
    __bsT0?: number;
  }
}

const MIN_VISIBLE_MS = 800;
const FADE_MS = 500;
/** Hard fallback: dismiss the splash even if the app never signals ready. */
const FALLBACK_MS = 6000;

let dismissing = false;

export function hideBootSplash(): void {
  const el = document.getElementById('boot-splash');
  if (!el || dismissing) return;
  dismissing = true;

  const startedAt = Number(window.__bsT0) || Date.now();
  const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - startedAt));

  window.setTimeout(() => {
    el.classList.add('bs-done');
    window.setTimeout(() => el.remove(), FADE_MS);
  }, wait);
}

/** Arm the never-wedge fallback timer. Call once at boot, before mounting. */
export function armBootFallback(): void {
  window.setTimeout(() => hideBootSplash(), FALLBACK_MS);
}
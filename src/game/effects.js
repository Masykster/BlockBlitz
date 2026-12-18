/**
 * Small DOM animation helpers shared by the game screens.
 * Everything here animates transform/opacity (GPU-composited) and respects both the
 * in-game "Efek Grafis: Hemat" setting and the OS reduced-motion preference.
 */

let lowGfx = false;
let reducedMotionQuery;

function getReducedMotionQuery() {
  if (reducedMotionQuery === undefined) {
    reducedMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
  }
  return reducedMotionQuery;
}

export function prefersReducedMotion() {
  const query = getReducedMotionQuery();
  return Boolean(query && query.matches);
}

/**
 * Subscribe to OS reduced-motion changes (no-op where unsupported).
 */
export function onReducedMotionChange(callback) {
  const query = getReducedMotionQuery();
  if (!query) return;
  if (typeof query.addEventListener === 'function') {
    query.addEventListener('change', callback);
  } else if (typeof query.addListener === 'function') {
    query.addListener(callback);
  }
}

export function setLowGfx(enabled) {
  lowGfx = Boolean(enabled);
}

export function isLowGfx() {
  return lowGfx;
}

/**
 * True when decorative extras (tilt, shockwaves, screen flash, intro waves) should run.
 */
export function richFx() {
  return !lowGfx && !prefersReducedMotion();
}

/**
 * Re-trigger a class-driven CSS animation on an element that may already carry the class.
 * Forces one style/layout flush between removing and re-adding the class.
 */
export function replayClass(el, className, alsoRemove = []) {
  if (!el) return;
  el.classList.remove(className, ...alsoRemove);
  void el.offsetWidth;
  el.classList.add(className);
}

/**
 * Web Animations API wrapper that collapses to an instant jump under reduced motion.
 * Returns the Animation (or null when unsupported).
 */
export function animateEl(el, keyframes, options) {
  if (!el || typeof el.animate !== 'function') return null;
  const opts = typeof options === 'number' ? { duration: options } : { ...options };
  if (prefersReducedMotion()) {
    opts.duration = 0;
    opts.delay = 0;
  }
  try {
    return el.animate(keyframes, opts);
  } catch {
    return null;
  }
}

/**
 * Brief full-screen light flash for big clears / explosions. `peak` is the starting opacity.
 */
export function flashScreen(flashEl, peak = 0.22, duration = 380) {
  if (!flashEl || !richFx()) return null;
  return animateEl(flashEl, [{ opacity: peak }, { opacity: 0 }], {
    duration,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  });
}

const countUpHandles = new WeakMap();

export function cancelCountUp(el) {
  const handle = el ? countUpHandles.get(el) : null;
  if (handle) {
    cancelAnimationFrame(handle);
    countUpHandles.delete(el);
  }
}

/**
 * Ease a number in an element's text from `from` to `to`.
 */
export function countUp(
  el,
  to,
  { from = 0, duration = 800, format = (n) => n.toLocaleString('id-ID') } = {}
) {
  if (!el) return;
  cancelCountUp(el);

  if (prefersReducedMotion() || duration <= 0 || to === from) {
    el.textContent = format(to);
    return;
  }

  const start = performance.now();
  el.textContent = format(from);
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = format(Math.round(from + (to - from) * eased));
    if (t < 1) {
      countUpHandles.set(el, requestAnimationFrame(step));
    } else {
      countUpHandles.delete(el);
    }
  };
  countUpHandles.set(el, requestAnimationFrame(step));
}

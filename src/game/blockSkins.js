/**
 * Procedural "Glossy 3D" block skins.
 *
 * Every block colour is painted once on a <canvas> (thick front wall, 4-sided bevel,
 * inner face glow, curved specular gloss, glint, rim light) and exposed to CSS as a
 * blob URL, so the board pays zero per-frame cost for the 3D look. A smaller atlas of
 * the same art feeds the particle system (shatter shards, confetti, glow sparks).
 *
 * The colour helpers are pure functions; nothing here touches the DOM at import time,
 * so the module can be unit-tested in Node.
 */

export const SKIN_TEXTURE_SIZE = 144;
export const PARTICLE_BLOCK_SIZE = 64;
export const PARTICLE_GLOW_SIZE = 32;
export const STONE_HEX = '#8e97aa';
/** Corner radius as a fraction of the block size; matches `.jewel-block { border-radius: 18% }`. */
export const BLOCK_RADIUS = 0.18;

export const WILL_CLEAR_GLOW =
  'radial-gradient(circle at 50% 40%, rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.08) 72%)';
const SKIN_STYLE_ID = 'block-skin-styles';

/* ---------------------------------------------------------------------------
 * Pure colour helpers
 * ------------------------------------------------------------------------- */

export function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

export function hexToRgb(hex) {
  let raw = String(hex || '').trim().replace(/^#/, '');
  if (raw.length === 3) {
    raw = raw
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) {
    return { r: 0, g: 0, b: 0 };
  }
  const num = Number.parseInt(raw, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

export function rgbToHex({ r, g, b }) {
  const toHex = (v) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsl({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) {
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
    } else if (max === gn) {
      h = (bn - rn) / d + 2;
    } else {
      h = (rn - gn) / d + 4;
    }
    h *= 60;
  }

  return { h, s, l };
}

export function hslToRgb({ h, s, l }) {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = l * 255;
    return { r: v, g: v, b: v };
  }

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  return {
    r: channel(hue + 1 / 3) * 255,
    g: channel(hue) * 255,
    b: channel(hue - 1 / 3) * 255,
  };
}

/**
 * Shift a colour's lightness / saturation (both as -1..1 deltas in HSL space).
 */
export function shadeHex(hex, lightness = 0, saturation = 0) {
  const hsl = rgbToHsl(hexToRgb(hex));
  return rgbToHex(
    hslToRgb({
      h: hsl.h,
      s: clamp01(hsl.s + saturation),
      l: clamp01(hsl.l + lightness),
    })
  );
}

/**
 * Linear RGB mix between two colours (t = 0 → a, t = 1 → b).
 */
export function mixHex(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const k = clamp01(t);
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * k,
    g: ca.g + (cb.g - ca.g) * k,
    b: ca.b + (cb.b - ca.b) * k,
  });
}

export function toRgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/* ---------------------------------------------------------------------------
 * Canvas painters
 * ------------------------------------------------------------------------- */

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function fillPolygon(ctx, points, fillStyle) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) {
    ctx.lineTo(points[i], points[i + 1]);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

/**
 * Paint one glossy 3D cube, seen from slightly above-front with light from the top-left.
 * The footprint is a square of `size` px whose rounded corners (18%) match the CSS radius.
 */
export function drawGlossyBlock(ctx, x, y, size, baseHex, { gloss = 1 } = {}) {
  const S = size;
  const R = S * BLOCK_RADIUS;
  const wall = S * 0.12;
  const faceH = S - wall;
  const bev = S * 0.1;
  const tone = (dl, ds = 0) => shadeHex(baseHex, dl, ds);
  const white = (a) => `rgba(255, 255, 255, ${Math.min(1, a * gloss)})`;
  let g;

  ctx.save();
  ctx.translate(x, y);

  // 1. Body silhouette = the thick front wall that peeks out under the top face.
  roundRectPath(ctx, 0, 0, S, S, R);
  g = ctx.createLinearGradient(0, faceH - R, 0, S);
  g.addColorStop(0, tone(-0.13, 0.04));
  g.addColorStop(1, tone(-0.3, 0.06));
  ctx.fillStyle = g;
  ctx.fill();

  // Soft horizontal sheen across the wall + ambient occlusion at the very bottom.
  ctx.save();
  roundRectPath(ctx, 0, 0, S, S, R);
  ctx.clip();
  g = ctx.createLinearGradient(0, faceH, 0, S);
  g.addColorStop(0, 'rgba(255, 255, 255, 0)');
  g.addColorStop(0.45, white(0.12));
  g.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
  ctx.fillStyle = g;
  ctx.fillRect(0, faceH - 1, S, wall + 1);
  ctx.restore();

  // 2. Top face base tone (diagonal light falloff).
  roundRectPath(ctx, 0, 0, S, faceH, R);
  g = ctx.createLinearGradient(0, 0, S * 0.72, faceH);
  g.addColorStop(0, tone(0.12, 0.02));
  g.addColorStop(0.55, tone(0.01, 0.02));
  g.addColorStop(1, tone(-0.08, 0.04));
  ctx.fillStyle = g;
  ctx.fill();

  // 3. Four bevel facets: lit top/left, shaded right/bottom.
  ctx.save();
  roundRectPath(ctx, 0, 0, S, faceH, R);
  ctx.clip();

  g = ctx.createLinearGradient(0, 0, 0, bev);
  g.addColorStop(0, white(0.52));
  g.addColorStop(1, white(0.12));
  fillPolygon(ctx, [0, 0, S, 0, S - bev, bev, bev, bev], g);

  g = ctx.createLinearGradient(0, 0, bev, 0);
  g.addColorStop(0, white(0.28));
  g.addColorStop(1, white(0.06));
  fillPolygon(ctx, [0, 0, bev, bev, bev, faceH - bev, 0, faceH], g);

  g = ctx.createLinearGradient(S - bev, 0, S, 0);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.04)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.2)');
  fillPolygon(ctx, [S, 0, S, faceH, S - bev, faceH - bev, S - bev, bev], g);

  g = ctx.createLinearGradient(0, faceH - bev, 0, faceH);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.06)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.3)');
  fillPolygon(ctx, [0, faceH, bev, faceH - bev, S - bev, faceH - bev, S, faceH], g);
  ctx.restore();

  // 4. Inner face, softened into the bevel with a same-colour halo.
  const ix = bev;
  const iy = bev * 0.92;
  const iw = S - bev * 2;
  const ih = faceH - bev * 1.84;
  const iR = Math.max(S * 0.02, R - bev * 0.6);

  ctx.save();
  ctx.shadowColor = tone(0.03, 0.02);
  ctx.shadowBlur = bev * 0.9;
  roundRectPath(ctx, ix, iy, iw, ih, iR);
  g = ctx.createLinearGradient(0, iy, 0, iy + ih);
  g.addColorStop(0, tone(0.07, 0.03));
  g.addColorStop(1, tone(-0.02, 0.05));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, ix, iy, iw, ih, iR);
  ctx.clip();

  // Subsurface-style glow pooling near the bottom of the face.
  const glowTone = tone(0.16, 0.1);
  g = ctx.createRadialGradient(S * 0.5, iy + ih * 0.8, 0, S * 0.5, iy + ih * 0.8, iw * 0.62);
  g.addColorStop(0, toRgba(glowTone, 0.55));
  g.addColorStop(1, toRgba(glowTone, 0));
  ctx.fillStyle = g;
  ctx.fillRect(ix, iy, iw, ih);

  // Curved specular gloss band over the upper half.
  const gh = ih * 0.56;
  ctx.beginPath();
  ctx.moveTo(ix - 1, iy - 1);
  ctx.lineTo(ix + iw + 1, iy - 1);
  ctx.lineTo(ix + iw + 1, iy + gh * 0.62);
  ctx.quadraticCurveTo(ix + iw * 0.5, iy + gh * 1.08, ix - 1, iy + gh * 0.62);
  ctx.closePath();
  g = ctx.createLinearGradient(0, iy, 0, iy + gh);
  g.addColorStop(0, white(0.55));
  g.addColorStop(0.6, white(0.16));
  g.addColorStop(1, white(0.03));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();

  // 5. Sharp glint near the top-left corner.
  const gx = ix + iw * 0.2;
  const gy = iy + ih * 0.17;
  const gr = S * 0.1;
  g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
  g.addColorStop(0, white(0.95));
  g.addColorStop(0.35, white(0.42));
  g.addColorStop(1, white(0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(gx, gy, gr, 0, Math.PI * 2);
  ctx.fill();

  // 6. Rim light running along the top edge.
  ctx.save();
  roundRectPath(ctx, 0, 0, S, faceH, R);
  ctx.clip();
  const lw = Math.max(1, S * 0.024);
  g = ctx.createLinearGradient(0, 0, 0, R);
  g.addColorStop(0, white(0.75));
  g.addColorStop(1, white(0));
  ctx.strokeStyle = g;
  ctx.lineWidth = lw;
  roundRectPath(ctx, lw / 2, lw / 2, S - lw, faceH - lw, R - lw / 2);
  ctx.stroke();
  ctx.restore();

  // 7. Crisp seam where the face meets the wall.
  g = ctx.createLinearGradient(0, faceH - R, 0, faceH + 1);
  g.addColorStop(0, 'rgba(0, 0, 0, 0)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.38)');
  ctx.strokeStyle = g;
  ctx.lineWidth = Math.max(1, S * 0.016);
  roundRectPath(ctx, 0, 0, S, faceH, R);
  ctx.stroke();

  // 8. Faint outer definition so same-coloured neighbours stay readable.
  const ow = Math.max(1, S * 0.012);
  ctx.lineWidth = ow;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
  roundRectPath(ctx, ow / 2, ow / 2, S - ow, S - ow, R);
  ctx.stroke();

  ctx.restore();
}

/**
 * Soft round glow sprite (white core tinted towards `hex`), used for sparks and dust.
 */
export function drawGlow(ctx, x, y, size, hex) {
  const r = size / 2;
  const g = ctx.createRadialGradient(x + r, y + r, 0, x + r, y + r, r);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.2, toRgba(shadeHex(hex, 0.22, 0.1), 0.95));
  g.addColorStop(0.5, toRgba(hex, 0.42));
  g.addColorStop(1, toRgba(hex, 0));
  ctx.fillStyle = g;
  ctx.fillRect(x, y, size, size);
}

/**
 * White block silhouette for the line-clear flash: same rounded shape as a block, bright
 * centre fading to a warm rim. Drawn on the particle canvas instead of a CSS ::after per
 * cell, so a clear costs no extra style recalculation.
 */
export function drawFlash(ctx, x, y, size) {
  const inset = size * 0.06;
  const s = size - inset * 2;
  const g = ctx.createRadialGradient(x + size / 2, y + size * 0.45, 0, x + size / 2, y + size * 0.45, s * 0.75);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.55, 'rgba(255, 250, 222, 0.9)');
  g.addColorStop(1, 'rgba(255, 236, 180, 0.6)');
  ctx.save();
  ctx.shadowColor = 'rgba(255, 244, 210, 0.9)';
  ctx.shadowBlur = inset * 1.6;
  ctx.fillStyle = g;
  roundRectPath(ctx, x + inset, y + inset, s, s, s * BLOCK_RADIUS);
  ctx.fill();
  ctx.restore();
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Tiny tileable noise texture that removes gradient banding from the backdrop.
 */
export function createGrainCanvas(size = 128, alpha = 0.04) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const img = ctx.createImageData(size, size);
  let seed = 1337;
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rand() > 0.5 ? 255 : 0;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = Math.round(rand() * alpha * 255);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function canvasToUrl(canvas) {
  return new Promise((resolve) => {
    const fallback = () => {
      try {
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    if (typeof canvas.toBlob !== 'function' || typeof URL === 'undefined' || !URL.createObjectURL) {
      fallback();
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(URL.createObjectURL(blob));
        } else {
          fallback();
        }
      }, 'image/png');
    } catch {
      fallback();
    }
  });
}

/**
 * Render every block skin once and inject CSS rules that point the colour classes at them.
 * Until this resolves, the gradient fallbacks in main.css stay visible.
 */
export async function installBlockSkins(colors, { size = SKIN_TEXTURE_SIZE } = {}) {
  if (typeof document === 'undefined') return false;

  const entries = [
    ...colors.map((color) => ({ cls: color.cls, selector: `.${color.cls}`, hex: color.hex, gloss: 1 })),
    { cls: null, selector: '.skin-stone, .petrify::after', hex: STONE_HEX, gloss: 0.55 },
  ];

  const rules = await Promise.all(
    entries.map(async (entry) => {
      const canvas = createCanvas(size, size);
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      drawGlossyBlock(ctx, 0, 0, size, entry.hex, { gloss: entry.gloss });
      const url = await canvasToUrl(canvas);
      if (!url) return '';
      let css = `${entry.selector}{background-image:url("${url}")}`;
      if (entry.cls) {
        // "About to clear" glow as an extra background layer over the skin: no ::after
        // per cell, so the drag preview restyles 24 elements instead of 48
        css += `.${entry.cls}.will-clear{background-image:${WILL_CLEAR_GLOW},url("${url}")}`;
      }
      return css;
    })
  );

  const grainUrl = await canvasToUrl(createGrainCanvas());
  if (grainUrl) {
    rules.push(
      `body{background-image:var(--vignette),url("${grainUrl}"),var(--bg-gradient);` +
        'background-size:auto,128px 128px,auto;background-repeat:no-repeat,repeat,no-repeat}'
    );
  }

  let styleEl = document.getElementById(SKIN_STYLE_ID);
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = SKIN_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = rules.filter(Boolean).join('\n');
  document.documentElement.classList.add('skins-ready');
  return true;
}

/**
 * Small sprite atlas for the particle canvas: one 3D block per colour (+ stone)
 * and one glow sprite per colour (+ white and gold).
 */
export function buildParticleAtlas(
  colors,
  { blockSize = PARTICLE_BLOCK_SIZE, glowSize = PARTICLE_GLOW_SIZE } = {}
) {
  if (typeof document === 'undefined') return null;

  const pad = 2;
  const blockEntries = [
    ...colors.map((color) => ({ key: color.cls, hex: color.hex, gloss: 1 })),
    { key: 'stone', hex: STONE_HEX, gloss: 0.55 },
  ];
  const glowEntries = [
    ...colors.map((color) => ({ key: color.cls, hex: color.hex })),
    { key: 'white', hex: '#fff6dc' },
    { key: 'gold', hex: '#ffc531' },
  ];

  // block row: every block skin, then one white flash silhouette
  const blockSlots = blockEntries.length + 1;
  const width =
    Math.max(blockSlots * (blockSize + pad), glowEntries.length * (glowSize + pad)) + pad;
  const height = blockSize + glowSize + pad * 3;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const blocks = new Map();
  const glows = new Map();

  blockEntries.forEach((entry, idx) => {
    const x = pad + idx * (blockSize + pad);
    drawGlossyBlock(ctx, x, pad, blockSize, entry.hex, { gloss: entry.gloss });
    blocks.set(entry.key, { x, y: pad, size: blockSize });
  });

  const flashX = pad + blockEntries.length * (blockSize + pad);
  drawFlash(ctx, flashX, pad, blockSize);
  const flash = { x: flashX, y: pad, size: blockSize };

  glowEntries.forEach((entry, idx) => {
    const x = pad + idx * (glowSize + pad);
    const y = pad * 2 + blockSize;
    drawGlow(ctx, x, y, glowSize, entry.hex);
    glows.set(entry.key, { x, y, size: glowSize });
  });

  return {
    canvas,
    blocks,
    glows,
    flash,
    colorKeys: colors.map((color) => color.cls),
  };
}

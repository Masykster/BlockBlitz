/**
 * Canvas particle system for block shatter, sparks, dust, confetti and shockwave rings.
 *
 * - Frame-rate independent (integrates with real `dt`, so 120Hz screens match 60Hz).
 * - Pooled particle objects, no per-frame allocations, `setTransform` instead of save/restore.
 * - Shards and confetti are cut from the same procedural block art as the board (atlas).
 * - The white "about to shatter" flash of a cleared block is drawn here too, so a clear adds
 *   no per-cell DOM/CSS work beyond the cell's own shatter animation.
 */

const TAU = Math.PI * 2;
const MAX_DT = 0.05;

const KIND_SHARD = 0;
const KIND_SPARK = 1;
const KIND_CONFETTI = 2;
const KIND_DUST = 3;
const KIND_RING = 4;
const KIND_FLASH = 5;

export class ParticleSystem {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.particles = [];
    this.pool = [];
    this.additive = [];
    this.atlas = null;
    this.dpr = 1;
    this.width = 0;
    this.height = 0;
    this.rafId = null;
    this.lastTime = 0;
    this.maxParticles = 420;
    this.density = 1;
    this.enabled = true;
    this.tick = this.tick.bind(this);
    this.resize();
  }

  setAtlas(atlas) {
    this.atlas = atlas || null;
  }

  /**
   * Turn particle spawning off entirely (OS reduced-motion preference).
   */
  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.clearAll();
    }
  }

  setLowQuality(low) {
    this.maxParticles = low ? 160 : 420;
    this.density = low ? 0.4 : 1;
  }

  resize() {
    // Cap DPR at 1.5 to keep particle canvas fill-rate fast on high-DPI mobile screens
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }

  scaled(count) {
    if (count <= 0) return 0;
    return Math.max(1, Math.round(count * this.density));
  }

  acquire(kind) {
    const p = this.pool.pop() || {};
    p.kind = kind;
    p.x = 0;
    p.y = 0;
    p.vx = 0;
    p.vy = 0;
    p.gravity = 0;
    p.drag = 0;
    p.life = 1;
    p.age = 0;
    p.w = 8;
    p.h = 8;
    p.rot = 0;
    p.vrot = 0;
    p.flip = 0;
    p.vflip = 0;
    p.alpha = 1;
    p.fadeStart = 0.6;
    p.grow = 0;
    p.wobble = 0;
    p.wobbleFreq = 0;
    p.phase = 0;
    p.radius = 0;
    p.lineWidth = 2;
    p.color = '#ffffff';
    p.hasFrame = false;
    p.sx = 0;
    p.sy = 0;
    p.sw = 0;
    p.sh = 0;
    return p;
  }

  setFrame(p, frame, qx = 0, qy = 0, parts = 1) {
    if (!frame) return;
    const part = frame.size / parts;
    p.hasFrame = true;
    p.sx = frame.x + qx * part;
    p.sy = frame.y + qy * part;
    p.sw = part;
    p.sh = part;
  }

  push(p) {
    if (!this.enabled) {
      this.pool.push(p);
      return;
    }
    if (this.particles.length >= this.maxParticles) {
      this.pool.push(this.particles.shift());
    }
    this.particles.push(p);
    if (this.rafId === null) {
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  /**
   * Break one board cell into tumbling quarter shards plus a couple of glow sparks.
   */
  spawnShatter(rect, colorKey, hexColor, { delay = 0, power = 1 } = {}) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const half = rect.width / 2;
    const frame = this.atlas ? this.atlas.blocks.get(colorKey) : null;
    const quads = this.density < 1 ? [[0, 0], [1, 1]] : [[0, 0], [1, 0], [0, 1], [1, 1]];

    for (const [qx, qy] of quads) {
      const p = this.acquire(KIND_SHARD);
      p.x = cx + (qx - 0.5) * half;
      p.y = cy + (qy - 0.5) * half;
      const dirX = qx - 0.5 + (Math.random() - 0.5) * 0.7;
      const dirY = qy - 0.5 + (Math.random() - 0.5) * 0.7;
      const len = Math.hypot(dirX, dirY) || 1;
      const speed = (170 + Math.random() * 210) * power;
      p.vx = (dirX / len) * speed;
      p.vy = (dirY / len) * speed - (230 + Math.random() * 170) * power;
      p.gravity = 1500;
      p.drag = 1.1;
      p.life = 0.55 + Math.random() * 0.3;
      p.age = -delay;
      p.w = half;
      p.h = half;
      p.vrot = (Math.random() - 0.5) * 12;
      p.flip = Math.random() * TAU;
      p.vflip = (Math.random() < 0.5 ? -1 : 1) * (7 + Math.random() * 7);
      p.fadeStart = 0.55;
      p.color = hexColor || '#ffd23f';
      this.setFrame(p, frame, qx, qy, 2);
      this.push(p);
    }

    const sparks = this.scaled(2);
    for (let i = 0; i < sparks; i++) {
      this.spawnSpark(cx, cy, colorKey, {
        delay,
        speed: 110 + Math.random() * 220,
        size: 10 + Math.random() * 10,
        life: 0.3 + Math.random() * 0.22,
      });
    }
  }

  spawnSpark(
    x,
    y,
    glowKey = 'white',
    { delay = 0, speed = 200, size = 14, life = 0.4, angle = Math.random() * TAU, gravity = 260 } = {}
  ) {
    const p = this.acquire(KIND_SPARK);
    p.x = x;
    p.y = y;
    p.vx = Math.cos(angle) * speed;
    p.vy = Math.sin(angle) * speed - 60;
    p.gravity = gravity;
    p.drag = 2.2;
    p.life = life;
    p.age = -delay;
    p.w = size;
    p.h = size;
    p.fadeStart = 0.3;
    const glows = this.atlas ? this.atlas.glows : null;
    this.setFrame(p, glows ? glows.get(glowKey) || glows.get('white') : null);
    this.push(p);
  }

  spawnBurst(x, y, glowKey, count, { delay = 0, speed = 260, size = 16, life = 0.45 } = {}) {
    const n = this.scaled(count);
    for (let i = 0; i < n; i++) {
      this.spawnSpark(x, y, glowKey, {
        delay,
        speed: speed * (0.45 + Math.random() * 0.75),
        size: size * (0.6 + Math.random() * 0.7),
        life: life * (0.7 + Math.random() * 0.6),
        angle: (i / n) * TAU + Math.random() * 0.6,
      });
    }
  }

  /**
   * Soft light puffs that slide sideways from where a piece lands.
   */
  spawnDust(x, y, { count = 2, delay = 0 } = {}) {
    const n = this.scaled(count);
    for (let i = 0; i < n; i++) {
      const p = this.acquire(KIND_DUST);
      const dir = i % 2 === 0 ? -1 : 1;
      p.x = x + dir * Math.random() * 6;
      p.y = y;
      p.vx = dir * (40 + Math.random() * 70);
      p.vy = -(10 + Math.random() * 30);
      p.gravity = -20;
      p.drag = 3;
      p.life = 0.36 + Math.random() * 0.18;
      p.age = -delay;
      p.w = 12 + Math.random() * 8;
      p.h = p.w;
      p.grow = 1.2;
      p.alpha = 0.3;
      p.fadeStart = 0.15;
      const glows = this.atlas ? this.atlas.glows : null;
      this.setFrame(p, glows ? glows.get('white') : null);
      this.push(p);
    }
  }

  /**
   * Party-popper burst of tiny glossy blocks that flutter down.
   */
  spawnConfetti(x, y, { count = 60, spread = 1.3, speed = 820, delay = 0 } = {}) {
    const keys = this.atlas ? this.atlas.colorKeys : null;
    const n = this.scaled(count);
    for (let i = 0; i < n; i++) {
      const p = this.acquire(KIND_CONFETTI);
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * spread;
      const sp = speed * (0.5 + Math.random() * 0.6);
      p.x = x + (Math.random() - 0.5) * 30;
      p.y = y;
      p.vx = Math.cos(angle) * sp;
      p.vy = Math.sin(angle) * sp;
      p.gravity = 900;
      p.drag = 1.7;
      p.life = 1.5 + Math.random() * 0.9;
      p.age = -(delay + Math.random() * 0.12);
      p.w = 9 + Math.random() * 6;
      p.h = p.w;
      p.rot = Math.random() * TAU;
      p.vrot = (Math.random() - 0.5) * 10;
      p.flip = Math.random() * TAU;
      p.vflip = 8 + Math.random() * 8;
      p.wobble = 50 + Math.random() * 80;
      p.wobbleFreq = 5 + Math.random() * 5;
      p.phase = Math.random() * TAU;
      p.fadeStart = 0.75;
      if (keys && keys.length > 0) {
        this.setFrame(p, this.atlas.blocks.get(keys[Math.floor(Math.random() * keys.length)]));
      } else {
        p.color = `hsl(${Math.floor(Math.random() * 360)}, 90%, 60%)`;
      }
      this.push(p);
    }
  }

  /**
   * White block-shaped flash over a cell that is about to shatter (additive, non-moving).
   * Ramps up fast, swells with the cell's pop, then shrinks away with it.
   */
  spawnFlash(rect, { delay = 0, life = 0.24, alpha = 0.95 } = {}) {
    const p = this.acquire(KIND_FLASH);
    p.x = rect.left + rect.width / 2;
    p.y = rect.top + rect.height / 2;
    p.life = life;
    p.age = -delay;
    p.alpha = alpha;
    // the sprite's silhouette is inset 6% per side, so scale up to cover the cell footprint
    p.w = rect.width / 0.88;
    p.h = rect.height / 0.88;
    const frame = this.atlas ? this.atlas.flash : null;
    if (frame) {
      this.setFrame(p, frame);
    } else {
      p.color = '#fffbe8';
    }
    this.push(p);
  }

  /**
   * Expanding shockwave ring (drawn additively).
   */
  spawnRing(x, y, { radius = 140, life = 0.45, width = 5, color = '#ffffff', delay = 0, alpha = 0.9 } = {}) {
    const p = this.acquire(KIND_RING);
    p.x = x;
    p.y = y;
    p.radius = radius;
    p.life = life;
    p.age = -delay;
    p.lineWidth = width;
    p.color = color;
    p.alpha = alpha;
    p.fadeStart = 0.1;
    this.push(p);
  }

  clearAll() {
    while (this.particles.length > 0) {
      this.pool.push(this.particles.pop());
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  drawParticle(ctx, p, image, dpr) {
    const t = p.age / p.life;
    if (p.kind === KIND_FLASH) {
      const fa = (t < 0.22 ? t / 0.22 : 1 - (t - 0.22) / 0.78) * p.alpha;
      if (fa <= 0.004) return;
      const fs = t < 0.3 ? 1 + 0.12 * (t / 0.3) : 1.12 - 0.5 * ((t - 0.3) / 0.7);
      ctx.globalAlpha = fa;
      ctx.setTransform(dpr * fs, 0, 0, dpr * fs, dpr * p.x, dpr * p.y);
      if (p.hasFrame && image) {
        ctx.drawImage(image, p.sx, p.sy, p.sw, p.sh, -p.w / 2, -p.h / 2, p.w, p.h);
      } else {
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      return;
    }

    let a = p.alpha;
    if (t > p.fadeStart) {
      a *= 1 - (t - p.fadeStart) / (1 - p.fadeStart);
    }
    if (a <= 0.004) return;
    ctx.globalAlpha = a;

    if (p.kind === KIND_RING) {
      const eased = 1 - Math.pow(1 - t, 3);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = Math.max(0.5, p.lineWidth * (1 - t * 0.85));
      ctx.strokeStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.5, p.radius * eased), 0, TAU);
      ctx.stroke();
      return;
    }

    let sx = 1;
    let sy = 1;
    if (p.kind === KIND_SHARD) {
      sy = Math.cos(p.flip);
    } else if (p.kind === KIND_CONFETTI) {
      sx = Math.cos(p.flip);
    } else if (p.kind === KIND_DUST) {
      sx = 1 + p.grow * t;
      sy = sx;
    } else if (p.kind === KIND_SPARK) {
      sx = 1 - t * 0.5;
      sy = sx;
    }

    const cos = Math.cos(p.rot);
    const sin = Math.sin(p.rot);
    ctx.setTransform(dpr * cos * sx, dpr * sin * sx, -dpr * sin * sy, dpr * cos * sy, dpr * p.x, dpr * p.y);

    const w = p.w;
    const h = p.h;
    if (p.hasFrame && image) {
      ctx.drawImage(image, p.sx, p.sy, p.sw, p.sh, -w / 2, -h / 2, w, h);
    } else {
      ctx.fillStyle = p.color;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
  }

  tick(now) {
    const ctx = this.ctx;
    let dt = (now - this.lastTime) / 1000;
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > MAX_DT) dt = MAX_DT;
    this.lastTime = now;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.globalCompositeOperation = 'source-over';

    const image = this.atlas ? this.atlas.canvas : null;
    const dpr = this.dpr;
    const list = this.particles;
    const additive = this.additive;
    additive.length = 0;

    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.pool.push(p);
        continue;
      }
      list[write++] = p;
      if (p.age < 0) continue;

      if (p.drag) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      p.vy += p.gravity * dt;
      if (p.wobble) {
        p.x += Math.sin(p.age * p.wobbleFreq + p.phase) * p.wobble * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      p.flip += p.vflip * dt;

      if (p.kind === KIND_SPARK || p.kind === KIND_RING || p.kind === KIND_FLASH) {
        additive.push(p);
      } else {
        this.drawParticle(ctx, p, image, dpr);
      }
    }
    list.length = write;

    if (additive.length > 0) {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < additive.length; i++) {
        this.drawParticle(ctx, additive[i], image, dpr);
      }
      ctx.globalCompositeOperation = 'source-over';
      additive.length = 0;
    }
    ctx.globalAlpha = 1;

    if (list.length > 0) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.rafId = null;
    }
  }
}

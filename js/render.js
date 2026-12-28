// Draws the finished print. The preview, the saved file and the GIF all come
// from here, so what you see is what you save, on both devices.

import { drawSticker } from './stickers.js';

const CELL_W = 1440; // two 720 x 960 halves side by side
const CELL_H = 960;

const INK = '#24110e';

export const LAYOUTS = {
  strip: { label: 'Strip', w: 600, h: 1800, cols: 1, rows: 4, margin: 30, gap: 12, sticker: 170, scale: 2, lines: 2, big: 76 },
  grid: { label: 'Grid', w: 900, h: 690, cols: 2, rows: 2, margin: 24, gap: 12, sticker: 130, scale: 2, lines: 1, big: 40 },
  card: { label: 'Postcard', w: 900, h: 720, cols: 1, rows: 1, margin: 30, gap: 0, sticker: 170, scale: 2, lines: 1, big: 50, one: true },
  gif: { label: 'GIF', w: 540, h: 432, cols: 1, rows: 1, margin: 18, gap: 0, sticker: 105, scale: 1, lines: 1, big: 30, one: true },
};

/** Where the photos and words go for a border width (1 is the normal one). */
export function plan(name, edge = 1) {
  const L = LAYOUTS[name];
  // Wide prints have less room under the photos, so thick grows more gently.
  const by = edge > 1 && L.lines === 1 ? 1 + (edge - 1) * 0.6 : edge;
  const m = L.margin * by;
  const gap = L.gap * by;
  const w = (L.w - 2 * m - (L.cols - 1) * gap) / L.cols;
  const h = (w * 2) / 3;
  const cells = [];
  for (let i = 0; i < L.cols * L.rows; i++) {
    cells.push([m + (i % L.cols) * (w + gap), m + Math.floor(i / L.cols) * (h + gap), w, h]);
  }
  const top = m + L.rows * h + (L.rows - 1) * gap + L.margin * 0.1;
  return { m, cells, foot: [m, top, L.w - 2 * m, L.h - top - m * 0.85] };
}

export const FILTERS = {
  booth: 'Booth',
  colour: 'Colour',
  warm: 'Warm',
  faded: 'Faded',
  sepia: 'Sepia',
};

export const FONTS = {
  sign: { label: 'Sign', css: '"Bowlby One"', size: 0.86 },
  hand: { label: 'Handwritten', css: '"Gochi Hand"', size: 1.3 },
  typed: { label: 'Typed', css: '"Special Elite"', size: 0.95 },
};

// ---- filters ----

const curve = (fn) => Uint8ClampedArray.from({ length: 256 }, (_, i) => fn(i));
const punch = (v, by) => 128 + (v - 128) * by;

const TONES = {
  booth: { grey: 1, r: curve((v) => punch(v, 1.16) + 2), g: curve((v) => punch(v, 1.16) - 1), b: curve((v) => punch(v, 1.16) - 7), grain: 15, edge: 0.34 },
  colour: { grey: 0, r: curve((v) => v), g: curve((v) => v), b: curve((v) => v), grain: 0, edge: 0 },
  warm: { grey: 0.12, r: curve((v) => punch(v, 1.05) + 13), g: curve((v) => punch(v, 1.02) + 3), b: curve((v) => v * 0.8 + 6), grain: 7, edge: 0.18 },
  faded: { grey: 0.34, r: curve((v) => v * 0.76 + 50), g: curve((v) => v * 0.76 + 45), b: curve((v) => v * 0.7 + 56), grain: 8, edge: 0.08 },
  sepia: { grey: 1, r: curve((v) => v * 0.93 + 26), g: curve((v) => v * 0.86 + 9), b: curve((v) => v * 0.68 + 1), grain: 11, edge: 0.28 },
};

// Fixed noise, so both devices make the same print.
const NOISE = (() => {
  const out = new Float32Array(65536);
  let s = 20261;
  for (let i = 0; i < out.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = (s >> 8) / 0x7fffff - 0.5;
  }
  return out;
})();

function applyFilter(ctx, w, h, name) {
  const tone = TONES[name] || TONES.colour;
  if (name === 'colour') return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const { grey, r: R, g: G, b: B, grain } = tone;
  for (let y = 0, p = 0; y < h; y++) {
    const row = Math.imul(y >> 1, 7919);
    for (let x = 0; x < w; x++, p += 4) {
      let r = d[p];
      let g = d[p + 1];
      let b = d[p + 2];
      if (grey) {
        const l = r * 0.32 + g * 0.56 + b * 0.12;
        r += (l - r) * grey;
        g += (l - g) * grey;
        b += (l - b) * grey;
      }
      const n = grain * NOISE[(row + (x >> 1)) & 65535];
      d[p] = R[r | 0] + n;
      d[p + 1] = G[g | 0] + n;
      d[p + 2] = B[b | 0] + n;
    }
  }
  ctx.putImageData(img, 0, 0);
  if (tone.edge) {
    const fade = ctx.createRadialGradient(w / 2, h / 2, h * 0.45, w / 2, h / 2, w * 0.62);
    fade.addColorStop(0, 'rgba(20, 8, 6, 0)');
    fade.addColorStop(1, `rgba(20, 8, 6, ${tone.edge})`);
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
  }
}

// ---- one frame: both people, side by side ----

const cells = new WeakMap();

/**
 * In the booth both people see a mirror: host on the left, guest on the right.
 * A print is turned round the way a real camera would see it, so signs and
 * shirts read the right way. `mirror` keeps the mirror view instead.
 */
export function drawCell(shot, { filter, mirror }, w = CELL_W, h = CELL_H, canvas = document.createElement('canvas')) {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(shot.guest.img, 0, 0, w / 2, h);
  ctx.drawImage(shot.host.img, w / 2, 0, w / 2, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  applyFilter(ctx, w, h, filter);
  return canvas;
}

// Finished photos, kept so moving a sticker doesn't redo the filters. Kept per
// shot, not per id: all four shots of one countdown have the same id.
function cellFor(shot, look) {
  const of = `${look.filter}|${look.mirror}`;
  let cell = cells.get(shot);
  if (cell?.of !== of) {
    cell = { of, canvas: drawCell(shot, look) };
    cells.set(shot, cell);
  }
  return cell.canvas;
}

// ---- the frame ----

export const COLOURS = {
  '#f5ead2': 'Cream', '#ffffff': 'White', '#17100e': 'Black', '#a3161f': 'Curtain red',
  '#f3b8b5': 'Blush', '#ffc64a': 'Marigold', '#a9bd9b': 'Sage', '#17534f': 'Teal',
  '#a9cfe0': 'Sky', '#223a63': 'Navy', '#c3b1dc': 'Lilac', '#6a4b3d': 'Brown',
};

// Ready-made starting points. Everything in them can be changed afterwards.
export const PRESETS = {
  cream: { label: 'Cream', frame: '#f5ead2', pattern: 'none', tint: '#a3161f', text: '' },
  red: { label: 'Curtain', frame: '#a3161f', pattern: 'none', tint: '#ffc64a', text: '' },
  black: { label: 'Black', frame: '#17100e', pattern: 'none', tint: '#f5ead2', text: '' },
  airmail: { label: 'Airmail', frame: '#fffaf0', pattern: 'airmail', tint: '#c3202c', text: '#223a63' },
  gingham: { label: 'Picnic', frame: '#fffaf0', pattern: 'gingham', tint: '#c3202c', text: '#7d0f19' },
  film: { label: 'Film', frame: '#120d0c', pattern: 'film', tint: '#efe4cb', text: '#ffc64a' },
  hearts: { label: 'Hearts', frame: '#f3b8b5', pattern: 'hearts', tint: '#a3161f', text: '#7d0f19' },
  diner: { label: 'Diner', frame: '#ffffff', pattern: 'checks', tint: '#17100e', text: '#a3161f' },
};

export const SHAPES = { square: 'Square', round: 'Rounded', stamp: 'Stamp' };

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const alpha = (hex, a) => `rgba(${rgb(hex)}, ${a})`;
const mix = (a, b, k) => `rgb(${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k))})`;
const light = (hex) => {
  const [r, g, b] = rgb(hex).map((v) => ((v / 255) ** 2.2));
  return r * 0.21 + g * 0.72 + b * 0.07 > 0.3;
};

function roundPath(c, x, y, w, h, r) {
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// Each gets: u, the pattern size; m, the actual border width; tint, its colour.
export const PATTERNS = {
  none: { label: 'Plain', draw() {} },
  stripes: {
    label: 'Stripes', busy: true,
    draw(c, w, h, { u, tint }) {
      const n = Math.max(3, Math.round(w / (u * 0.7)) | 1); // odd, so both edges match
      c.fillStyle = tint;
      for (let i = 0; i < n; i += 2) c.fillRect((i * w) / n, 0, w / n, h);
    },
  },
  gingham: {
    label: 'Gingham', busy: true,
    draw(c, w, h, { u, tint }) {
      const s = u * 0.6;
      c.fillStyle = alpha(tint, 0.42);
      for (let x = 0; x < w; x += s * 2) c.fillRect(x, 0, s, h);
      for (let y = 0; y < h; y += s * 2) c.fillRect(0, y, w, s);
    },
  },
  checks: {
    label: 'Checks', busy: true,
    draw(c, w, h, { u, tint }) {
      const s = w / Math.round(w / (u * 0.62));
      c.fillStyle = tint;
      for (let y = 0, j = 0; y < h; y += s, j++) {
        for (let x = (j % 2) * s; x < w; x += s * 2) c.fillRect(x, y, s, s);
      }
    },
  },
  dots: {
    label: 'Dots', busy: true,
    draw(c, w, h, { u, tint }) {
      const s = u * 0.85;
      c.fillStyle = tint;
      c.beginPath();
      for (let y = 0, j = 0; y < h + s; y += s * 0.86, j++) {
        for (let x = (j % 2) * (s / 2); x < w + s; x += s) {
          c.moveTo(x + s * 0.2, y);
          c.arc(x, y, s * 0.2, 0, Math.PI * 2);
        }
      }
      c.fill();
    },
  },
  hearts: {
    label: 'Hearts', busy: true,
    draw(c, w, h, { u, tint }) {
      const s = u * 0.95;
      const k = s * 0.3;
      c.fillStyle = tint;
      c.beginPath();
      for (let y = s * 0.4, j = 0; y < h + s; y += s * 0.86, j++) {
        for (let x = (j % 2 ? 0.95 : 0.45) * s; x < w + s; x += s) {
          c.moveTo(x, y + k);
          c.bezierCurveTo(x - k * 1.6, y, x - k * 1.1, y - k, x - k * 0.55, y - k);
          c.bezierCurveTo(x - k * 0.2, y - k, x, y - k * 0.7, x, y - k * 0.4);
          c.bezierCurveTo(x, y - k * 0.7, x + k * 0.2, y - k, x + k * 0.55, y - k);
          c.bezierCurveTo(x + k * 1.1, y - k, x + k * 1.6, y, x, y + k);
        }
      }
      c.fill();
    },
  },
  airmail: {
    label: 'Airmail',
    draw(c, w, h, { u, m, tint }) {
      const band = m * 0.62;
      c.save();
      c.beginPath();
      c.rect(0, 0, w, h);
      c.rect(band, band, w - band * 2, h - band * 2);
      c.clip('evenodd');
      const step = u * 1.1;
      for (let x = -step * 2, i = 0; x < w + h * 0.6 + step; x += step, i++) {
        if (i % 2) continue;
        c.fillStyle = i % 4 ? tint : '#2b4a80';
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x + step, 0);
        c.lineTo(x + step - h * 0.6, h);
        c.lineTo(x - h * 0.6, h);
        c.fill();
      }
      c.restore();
    },
  },
  film: {
    label: 'Film',
    draw(c, w, h, { u, m, tint }) {
      c.fillStyle = tint;
      const hw = m * 0.38;
      const hh = u * 0.56;
      const n = Math.round(h / (u * 1.05));
      for (let i = 0; i < n; i++) {
        const y = ((i + 0.5) * h) / n - hh / 2;
        for (const x of [m * 0.31, w - m * 0.31 - hw]) {
          c.beginPath();
          roundPath(c, x, y, hw, hh, Math.min(hw, hh) * 0.22);
          c.fill();
        }
      }
    },
  },
  picture: { label: 'My picture', busy: true, draw() {} },
};

/** Paints the frame, and says how words should look on top of it. */
export function drawFrame(ctx, w, h, look, { u, m, picture }) {
  ctx.fillStyle = look.frame;
  ctx.fillRect(0, 0, w, h);
  if (look.pattern === 'picture' && picture) {
    const k = Math.max(w / picture.width, h / picture.height);
    ctx.drawImage(picture, (w - picture.width * k) / 2, (h - picture.height * k) / 2, picture.width * k, picture.height * k);
  } else {
    PATTERNS[look.pattern].draw(ctx, w, h, { u, m, tint: look.tint });
  }
  const ink = look.text || (light(look.frame) ? INK : '#fff3d8');
  return { ink, soft: mix(ink, look.frame, 0.28), plate: PATTERNS[look.pattern].busy ? look.frame : null };
}

/** The outline of one photo: square, rounded, or perforated like a stamp. */
function shapePath(c, shape, x, y, w, h) {
  c.beginPath();
  if (shape === 'round') return roundPath(c, x, y, w, h, h * 0.1);
  if (shape !== 'stamp') return c.rect(x, y, w, h);
  const step = h / 15;
  const r = step * 0.3;
  const nx = Math.round(w / step);
  const ny = Math.round(h / step);
  const at = (i, n, size) => ((i + 0.5) * size) / n;
  c.moveTo(x, y);
  for (let i = 0; i < nx; i++) c.arc(x + at(i, nx, w), y, r, Math.PI, 0, true);
  c.lineTo(x + w, y);
  for (let i = 0; i < ny; i++) c.arc(x + w, y + at(i, ny, h), r, -Math.PI / 2, Math.PI / 2, true);
  c.lineTo(x + w, y + h);
  for (let i = nx - 1; i >= 0; i--) c.arc(x + at(i, nx, w), y + h, r, 0, Math.PI, true);
  c.lineTo(x, y + h);
  for (let i = ny - 1; i >= 0; i--) c.arc(x, y + at(i, ny, h), r, Math.PI / 2, -Math.PI / 2, true);
  c.closePath();
}

// ---- words ----

const longDate = (ms, timeZone) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(ms);
const clock = (ms, timeZone) =>
  new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(ms);

/** people: { host: {name, tz}, guest: {name, tz} } */
export function dateLines(mode, taken, people, oneLine = false) {
  if (mode === 'none' || !taken) return [];
  const safe = (fn) => {
    try {
      return fn();
    } catch {
      return '';
    }
  };
  const lines = [safe(() => longDate(taken, people.host.tz))];
  if (mode === 'clocks') {
    const part = (p) => safe(() => [p.name, clock(taken, p.tz)].filter(Boolean).join(' '));
    lines.push(`${part(people.host)}  |  ${part(people.guest)}`);
  }
  const full = lines.filter(Boolean);
  return oneLine && full.length > 1 ? [full.join('  |  ')] : full;
}

function wrap(ctx, text, width, maxLines) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const tryLine = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(tryLine).width > width) {
      lines.push(line);
      line = word;
    } else line = tryLine;
  }
  if (line) lines.push(line);
  const fits = lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= width);
  return { lines, fits };
}

function drawWords(ctx, layout, foot, look, paper, dates) {
  const [x, y, w, h] = foot;
  const caption = look.caption.trim();
  if (!caption && !dates.length) return;
  const face = FONTS[look.font] || FONTS.sign;
  const small = Math.max(layout.big * 0.36, 15);
  const dateH = dates.length * small * 1.35;
  const roomW = w - 24;

  let size = layout.big * face.size;
  let block = { lines: [] };
  if (caption) {
    for (; size > 12; size *= 0.94) {
      ctx.font = `${size}px ${face.css}, "Jost", sans-serif`;
      block = wrap(ctx, caption, roomW, layout.lines);
      if (block.fits && block.lines.length * size * 1.12 + dateH * 1.25 <= h - small * 0.9) break;
    }
  }
  const capH = block.lines.length * size * 1.12;
  const gap = caption && dates.length ? small * 0.35 : 0;
  let top = y + (h - capH - gap - dateH) / 2;

  if (paper.plate) {
    ctx.save();
    ctx.fillStyle = paper.plate;
    ctx.shadowColor = 'rgba(36, 17, 14, .25)';
    ctx.shadowBlur = 6;
    const from = Math.max(y + 3, top - small * 0.6);
    ctx.fillRect(x, from, w, Math.min(y + h, top + capH + gap + dateH + small * 0.5) - from);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = paper.ink;
  for (const line of block.lines) {
    ctx.fillText(line, x + w / 2, top + size * 0.58);
    top += size * 1.12;
  }
  top += gap;
  ctx.fillStyle = paper.soft;
  for (const line of dates) {
    let px = small;
    do {
      ctx.font = `500 ${px}px "Jost", sans-serif`;
      px *= 0.95;
    } while (ctx.measureText(line).width > roomW && px > 9);
    ctx.fillText(line, x + w / 2, top + small * 0.7);
    top += small * 1.35;
  }
}

// ---- the whole print ----

/**
 * print: { shots, look, stickers, people, taken, pick, picture }
 * Draws at `scale` times the layout's base size. For video, `moving` holds a
 * canvas for each shot that is still in motion, and `flash` whitens the photos.
 */
export function drawPrint(canvas, print, scale = 1, { moving = null, flash = 0 } = {}) {
  const { shots, look } = print;
  const layout = LAYOUTS[look.layout];
  const { m, cells: spots, foot } = plan(look.layout, look.edge);
  const W = Math.round(layout.w * scale);
  const H = Math.round(layout.h * scale);
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = 'high';

  const paper = drawFrame(ctx, layout.w, layout.h, look, { u: layout.margin, m, picture: print.picture });
  spots.forEach(([x, y, w, h], i) => {
    const n = layout.one ? print.pick : i;
    if (!shots[n]) return;
    ctx.save();
    if (look.shape !== 'square') {
      shapePath(ctx, look.shape, x, y, w, h);
      ctx.clip();
    }
    ctx.drawImage(moving?.[n] || cellFor(shots[n], look), x, y, w, h);
    if (flash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${flash})`;
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  });
  drawWords(ctx, layout, foot, look, paper, dateLines(look.date, print.taken, print.people, layout.lines === 1));

  for (const s of print.stickers[look.layout]) {
    ctx.save();
    ctx.translate(s.x * layout.w, s.y * layout.h);
    ctx.rotate(s.r);
    drawSticker(ctx, s.k, layout.sticker * s.s);
    ctx.restore();
  }
}

// Draws the finished print. The preview, the saved file and the GIF all come
// from here, so what you see is what you save, on both devices.

import { drawSticker } from './stickers.js';

const CELL_W = 1440; // two 720 x 960 halves side by side
const CELL_H = 960;

const INK = '#24110e';
const RED = '#a3161f';
const CREAM = '#f5ead2';

export const LAYOUTS = {
  strip: {
    label: 'Strip', w: 600, h: 1800, sticker: 170, scale: 2, lines: 2,
    cells: [0, 1, 2, 3].map((i) => [30, 30 + i * 372, 540, 360]),
    foot: [30, 1512, 540, 258], big: 76,
  },
  grid: {
    label: 'Grid', w: 900, h: 690, sticker: 130, scale: 2, lines: 1,
    cells: [0, 1, 2, 3].map((i) => [24 + (i % 2) * 432, 24 + (i >> 1) * 288, 420, 276]),
    foot: [24, 588, 852, 82], big: 40,
  },
  card: {
    label: 'Postcard', w: 900, h: 720, sticker: 170, scale: 2, lines: 1, one: true,
    cells: [[30, 30, 840, 560]],
    foot: [30, 592, 840, 102], big: 50,
  },
  gif: {
    label: 'GIF', w: 540, h: 432, sticker: 105, scale: 1, lines: 1, one: true,
    cells: [[18, 18, 504, 336]],
    foot: [18, 355, 504, 62], big: 30,
  },
};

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

const cells = new Map();

/**
 * In the booth both people see a mirror: host on the left, guest on the right.
 * A print is turned round the way a real camera would see it, so signs and
 * shirts read the right way. `mirror` keeps the mirror view instead.
 */
export function drawCell(shot, { filter, mirror }, w = CELL_W, h = CELL_H) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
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

function cellFor(shot, look) {
  const id = `${shot.id}|${look.filter}|${look.mirror}`;
  if (!cells.has(id)) {
    // Only keep the current look: these are big.
    for (const k of cells.keys()) if (!k.endsWith(`|${look.filter}|${look.mirror}`)) cells.delete(k);
    if (cells.size > 5) cells.delete(cells.keys().next().value);
    cells.set(id, drawCell(shot, look));
  }
  return cells.get(id);
}

export function forgetCells() {
  cells.clear();
}

// ---- paper ----

const fill = (ctx, w, h, colour) => {
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, w, h);
};

export const PAPERS = {
  cream: { label: 'Cream', ink: INK, soft: '#7b5a45', draw: (c, w, h) => fill(c, w, h, CREAM) },
  white: { label: 'White', ink: INK, soft: '#6f625d', draw: (c, w, h) => fill(c, w, h, '#ffffff') },
  black: { label: 'Black', ink: CREAM, soft: '#c9b48f', draw: (c, w, h) => fill(c, w, h, '#17100e') },
  red: { label: 'Curtain red', ink: '#fff3d8', soft: '#ffd27a', draw: (c, w, h) => fill(c, w, h, RED) },
  teal: { label: 'Teal', ink: '#fff3d8', soft: '#ffd27a', draw: (c, w, h) => fill(c, w, h, '#17534f') },
  airmail: {
    label: 'Airmail', ink: '#223a63', soft: '#a3161f',
    draw(c, w, h, u) {
      fill(c, w, h, '#fffaf0');
      const band = u * 0.62;
      c.save();
      c.beginPath();
      c.rect(0, 0, w, h);
      c.rect(band, band, w - band * 2, h - band * 2);
      c.clip('evenodd');
      const step = u * 1.1;
      for (let x = -h, i = 0; x < w + h; x += step, i++) {
        if (i % 2) continue;
        c.fillStyle = i % 4 ? '#c3202c' : '#2b4a80';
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
  gingham: {
    label: 'Gingham', ink: '#7d0f19', soft: '#7d0f19', plate: '#fffaf0',
    draw(c, w, h, u) {
      fill(c, w, h, '#fffaf0');
      const s = u * 0.6;
      c.fillStyle = 'rgba(195, 32, 44, 0.42)';
      for (let x = 0; x < w; x += s * 2) c.fillRect(x, 0, s, h);
      for (let y = 0; y < h; y += s * 2) c.fillRect(0, y, w, s);
    },
  },
  film: {
    label: 'Film', ink: '#ffc64a', soft: '#d9c39a',
    draw(c, w, h, u) {
      fill(c, w, h, '#120d0c');
      c.fillStyle = '#efe4cb';
      const hw = u * 0.38;
      const hh = u * 0.56;
      for (let y = u * 0.4; y < h - hh; y += u * 1.05) {
        for (const x of [u * 0.31, w - u * 0.31 - hw]) {
          c.beginPath();
          if (c.roundRect) c.roundRect(x, y, hw, hh, u * 0.1);
          else c.rect(x, y, hw, hh);
          c.fill();
        }
      }
    },
  },
};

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

function drawWords(ctx, layout, look, paper, dates) {
  const [x, y, w, h] = layout.foot;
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
      if (block.fits && block.lines.length * size * 1.12 + dateH <= h - 8) break;
    }
  }
  const capH = block.lines.length * size * 1.12;
  const gap = caption && dates.length ? small * 0.35 : 0;
  let top = y + (h - capH - gap - dateH) / 2;

  if (paper.plate) {
    ctx.save();
    ctx.fillStyle = paper.plate;
    ctx.shadowColor = 'rgba(125, 15, 25, .25)';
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
 * print: { shots, look, stickers, people, taken, pick }
 * Draws at `scale` times the layout's base size.
 */
export function drawPrint(canvas, print, scale = 1, { hideStickers = false } = {}) {
  const { shots, look } = print;
  const layout = LAYOUTS[look.layout];
  const paper = PAPERS[look.paper] || PAPERS.cream;
  const W = Math.round(layout.w * scale);
  const H = Math.round(layout.h * scale);
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = 'high';

  paper.draw(ctx, layout.w, layout.h, layout.cells[0][0]);
  layout.cells.forEach(([x, y, w, h], i) => {
    const shot = shots[layout.one ? print.pick : i];
    if (!shot) return;
    ctx.drawImage(cellFor(shot, look), x, y, w, h);
  });
  drawWords(ctx, layout, look, paper, dateLines(look.date, print.taken, print.people, layout.lines === 1));

  if (!hideStickers) {
    for (const s of print.stickers[look.layout]) {
      ctx.save();
      ctx.translate(s.x * layout.w, s.y * layout.h);
      ctx.rotate(s.r);
      drawSticker(ctx, s.k, layout.sticker * s.s);
      ctx.restore();
    }
  }
}

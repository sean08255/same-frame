// Stickers, drawn from paths so they stay sharp at any size.
// Each one lives in a box from -50 to 50, centred on 0,0.

const RED = '#c3202c';
const DEEP = '#7d0f19';
const PINK = '#f2a3a0';
const BULB = '#ffc64a';
const GOLD = '#d98e1c';
const CREAM = '#fff8e8';
const TEAL = '#1d615b';
const NAVY = '#223a63';
const INK = '#24110e';

const circle = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

function spikes(points, outer, inner, turn = -Math.PI / 2) {
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = turn + (i * Math.PI) / points;
    d += `${i ? 'L' : 'M'}${(Math.cos(a) * r).toFixed(1)} ${(Math.sin(a) * r).toFixed(1)}`;
  }
  return `${d}Z`;
}

const petals = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4;
  return circle(+(Math.cos(a) * 24).toFixed(1), +(Math.sin(a) * 24).toFixed(1), 13);
}).join('');

// [path, fill] or [path, null, stroke, width]
const SHAPES = {
  heart: {
    label: 'Heart',
    art: [
      ['M0 40C-60 4 -46 -36 -22 -36C-9 -36 -2 -27 0 -18C2 -27 9 -36 22 -36C46 -36 60 4 0 40Z', RED],
      ['M-31 -10C-32 -20 -27 -26 -19 -27', null, PINK, 5],
    ],
  },
  lips: {
    label: 'Kiss',
    art: [
      ['M-44 -2C-30 -14 -20 -27 -10 -27C-5 -27 -2 -23 0 -21C2 -23 5 -27 10 -27C20 -27 30 -14 44 -2C30 22 16 29 0 29C-16 29 -30 22 -44 -2Z', RED],
      ['M-36 -2C-24 -5 -12 -7 0 -3C12 -7 24 -5 36 -2C24 3 12 4 0 5C-12 4 -24 3 -36 -2Z', DEEP],
      ['M-16 18C-8 21 -2 21 4 21', null, PINK, 4],
    ],
  },
  star: {
    label: 'Star',
    art: [
      [spikes(5, 44, 20), BULB],
      [spikes(5, 24, 11), GOLD],
    ],
  },
  daisy: {
    label: 'Daisy',
    art: [
      [petals, CREAM],
      [petals, null, '#e3cfa4', 1.5],
      [circle(0, 0, 14), BULB],
    ],
    edge: '#d9b777',
  },
  bow: {
    label: 'Bow',
    art: [
      ['M-6 6L-24 40L-10 36L-4 44L4 8Z', DEEP],
      ['M6 6L24 40L10 36L4 44L-4 8Z', DEEP],
      ['M-6 -4C-20 -28 -46 -30 -46 -14L-46 10C-46 24 -20 20 -6 6Z', RED],
      ['M6 -4C20 -28 46 -30 46 -14L46 10C46 24 20 20 6 6Z', RED],
      ['M-12 0L-32 -8M-12 4L-32 8M12 0L32 -8M12 4L32 8', null, DEEP, 3],
      ['M-9 -9H9V11H-9Z', PINK],
    ],
  },
  cherries: {
    label: 'Cherries',
    art: [
      ['M-18 14C-16 -10 -4 -28 12 -38C12 -18 16 -4 22 10', null, TEAL, 4],
      ['M12 -38C24 -46 38 -42 44 -30C32 -24 20 -26 12 -38Z', TEAL],
      [circle(-20, 24, 17), RED],
      [circle(20, 22, 17), RED],
      ['M-28 20C-27 15 -24 13 -20 13M12 18C13 13 16 11 20 11', null, PINK, 4],
    ],
  },
  sun: {
    label: 'Sun',
    art: [
      [spikes(12, 46, 30), BULB],
      [circle(0, 0, 25), GOLD],
      [`${circle(-8, -4, 2.6)}${circle(8, -4, 2.6)}`, INK],
      ['M-9 6C-4 13 4 13 9 6', null, INK, 3],
    ],
  },
  moon: {
    label: 'Moon',
    art: [
      ['M12 -42C-24 -40 -42 -12 -34 14C-26 40 6 50 30 32C6 32 -10 16 -10 -6C-10 -22 -2 -34 12 -42Z', BULB],
      ['M-20 4C-17 8 -12 8 -9 5', null, INK, 3],
      ['M28 -30L31 -20L41 -17L31 -14L28 -4L25 -14L15 -17L25 -20Z', CREAM],
    ],
  },
  plane: {
    label: 'Paper plane',
    art: [
      ['M-46 2L46 -36L16 38L-6 14Z', CREAM],
      ['M-6 14L46 -36L-14 6L-46 2Z', '#dfe7ea'],
      ['M-6 14L46 -36L2 22L-6 36Z', '#9fb4bd'],
      ['M-46 2L46 -36L16 38L-6 14Z', null, NAVY, 2.5],
    ],
  },
  letter: {
    label: 'Love letter',
    art: [
      ['M-46 -30H46V30H-46Z', CREAM],
      ['M-46 -30H-36L-46 -20ZM-26 -30H-14L-46 2V-10ZM46 30H36L46 20ZM26 30H14L46 -2V10Z', RED],
      ['M4 -30H16L6 -24H-4ZM26 -30H38L30 -24H18ZM-4 30H-16L-6 24H4ZM-26 30H-38L-30 24H-18Z', NAVY],
      ['M-44 -28L0 6L44 -28', null, INK, 2.5],
      ['M0 18C-18 6 -14 -8 -6 -8C-2 -8 0 -5 0 -2C0 -5 2 -8 6 -8C14 -8 18 6 0 18Z', RED],
    ],
  },
  ticket: {
    label: 'See you soon ticket',
    wide: true,
    art: [
      ['M-50 -22H50V-8A8 8 0 0 0 50 8V22H-50V8A8 8 0 0 0 -50 -8Z', RED],
      ['M-40 -16H40V16H-40Z', null, BULB, 1.6],
    ],
    words: [
      ['SEE YOU', 0, -5.5, 11.5, CREAM],
      ['SOON', 0, 7.5, 13.5, BULB],
    ],
  },
  bubble: {
    label: 'Love you bubble',
    art: [
      ['M-34 -34H34A12 12 0 0 1 46 -22V8A12 12 0 0 1 34 20H2L-16 38L-14 20H-34A12 12 0 0 1 -46 8V-22A12 12 0 0 1 -34 -34Z', TEAL],
    ],
    words: [
      ['LOVE', 0, -14, 19, CREAM],
      ['YOU', 0, 5, 19, BULB],
    ],
  },
  postmark: {
    label: 'Miss you postmark',
    bare: true, // a rubber stamp has no sticker edge
    art: [
      [circle(-8, 0, 36), null, NAVY, 3],
      [circle(-8, 0, 30), null, NAVY, 1.4],
      ['M30 -16C36 -20 42 -12 50 -16M32 -6C38 -10 43 -2 50 -6M32 4C38 0 43 8 50 4M30 14C36 10 42 18 50 14', null, NAVY, 2.4],
    ],
    words: [
      ['MISS', -8, -8, 15, NAVY],
      ['YOU', -8, 8, 15, NAVY],
    ],
  },
  hearts: {
    label: 'Two hearts',
    art: [
      ['M-14 30C-50 6 -42 -22 -26 -22C-18 -22 -14 -16 -14 -10C-13 -16 -9 -22 -1 -22C15 -22 22 6 -14 30Z', PINK],
      ['M20 14C-10 -6 -4 -30 10 -30C17 -30 20 -25 20 -20C21 -25 24 -30 31 -30C45 -30 50 -6 20 14Z', RED],
    ],
  },
};

const cache = new Map();
for (const [kind, shape] of Object.entries(SHAPES)) {
  cache.set(kind, shape.art.map(([d, fill, stroke, width]) => ({ path: new Path2D(d), fill, stroke, width })));
}

export const STICKERS = Object.entries(SHAPES).map(([kind, s]) => ({ kind, label: s.label }));

/** Draws a sticker centred on the current origin, `size` pixels across. */
export function drawSticker(ctx, kind, size) {
  const shape = SHAPES[kind];
  if (!shape) return;
  const parts = cache.get(kind);
  ctx.save();
  ctx.scale(size / 100, size / 100);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (shape.bare) {
    ctx.globalAlpha = 0.82;
  } else {
    // Die-cut paper edge with a soft shadow.
    ctx.save();
    ctx.shadowColor = 'rgba(36, 17, 14, 0.35)';
    ctx.shadowBlur = size * 0.03;
    ctx.shadowOffsetY = size * 0.012;
    ctx.strokeStyle = shape.edge || '#fffdf6';
    ctx.lineWidth = shape.edge ? 3 : 8;
    for (const p of parts) {
      if (p.stroke && p.fill === null && parts.length > 1 && p.width < 4) continue;
      ctx.stroke(p.path);
    }
    ctx.restore();
  }

  for (const p of parts) {
    if (p.fill) {
      ctx.fillStyle = p.fill;
      ctx.fill(p.path);
    }
    if (p.stroke) {
      ctx.strokeStyle = p.stroke;
      ctx.lineWidth = p.width;
      ctx.stroke(p.path);
    }
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [text, x, y, px, colour] of shape.words || []) {
    ctx.font = `${px}px "Bowlby One", sans-serif`;
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y + px * 0.06);
  }
  ctx.restore();
}

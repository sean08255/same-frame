// Decorating and saving. Every change is sent to the other screen, so both
// people are always working on the same print.

import { LAYOUTS, FILTERS, PAPERS, FONTS, drawPrint, drawCell } from './render.js';
import { STICKERS, drawSticker } from './stickers.js';
import { encodeGif } from './gif.js';
import { $, $$, S, people, complete, partnerName, here } from './state.js';

const GIF_BEAT = 600;
const DATES = { date: 'Date', clocks: 'Date and both clocks', none: 'No date' };
const SAVE_NAMES = { strip: 'Save strip', grid: 'Save grid', card: 'Save postcard', gif: 'Save GIF' };

let selected = null; // sticker id
let gifFrame = 0;
let gifTimer = null;
let queued = false;
let thumbsFor = '';
let busy = false;
let startRetake = () => {};
let nextId = 0;
let tabNow = 'layout';
let lookAt = null; // how far down the strip to scroll after zooming

const canvas = $('#print');
const layout = () => LAYOUTS[S.look.layout];
const list = () => S.stickers[S.look.layout];
const wide = matchMedia('(min-width: 56rem), (orientation: landscape) and (max-height: 34rem)');
const zoomed = () => !wide.matches && tabNow === 'stickers' && S.look.layout === 'strip';
const chosen = () => list().find((s) => s.id === selected);

const printJob = (pick) => ({
  shots: S.shots,
  look: S.look,
  stickers: S.stickers,
  people: people(),
  taken: Math.max(...S.shots.map((s) => s?.id || 0)),
  pick,
});

// ---- changes, shared with the other screen ----

function edit(key, value) {
  if (S.look[key] === value) return;
  S.look = { ...S.look, [key]: value };
  S.rev++;
  S.saved = false;
  S.link?.send({ t: 'edit', look: { [key]: value }, rev: S.rev });
  if (key === 'layout') select(null);
  paintFinish();
}

let sending = null;
function shareSticker(s) {
  S.rev++;
  S.saved = false;
  const layoutName = S.look.layout;
  if (!sending) {
    // While dragging, a few updates a second is plenty.
    sending = new Map();
    setTimeout(() => {
      for (const msg of sending.values()) S.link?.send(msg);
      sending = null;
    }, 45);
  }
  sending.set(s.id, { t: 'sticker', layout: layoutName, s: { ...s } });
  paintFinish();
}

// The part of a zoomed strip that's on screen right now.
function middle() {
  const view = $('#easel').getBoundingClientRect();
  const box = canvas.getBoundingClientRect();
  return Math.min(0.95, Math.max(0.05, (view.top + view.height / 2 - box.top) / box.height));
}

function addSticker(kind) {
  if (list().length >= 60) return;
  const spread = (list().length * 0.37) % 1;
  const s = {
    id: `${S.role}${Date.now().toString(36)}${nextId++}`,
    k: kind,
    x: 0.3 + 0.4 * spread,
    y: zoomed() ? middle() : layout().one ? 0.45 : 0.28 + 0.4 * ((spread * 3) % 1),
    s: 1,
    r: (spread - 0.5) * 0.5,
  };
  list().push(s);
  select(s.id);
  shareSticker(s);
}

function removeSticker(id) {
  sending?.delete(id);
  S.stickers[S.look.layout] = list().filter((s) => s.id !== id);
  S.rev++;
  S.saved = false;
  S.link?.send({ t: 'unstick', layout: S.look.layout, id });
  select(null);
}

function select(id) {
  selected = id;
  paintFinish();
}

function nudge(change) {
  const s = chosen();
  if (!s) return;
  change(s);
  s.x = Math.min(1, Math.max(0, s.x));
  s.y = Math.min(1, Math.max(0, s.y));
  s.s = Math.min(4, Math.max(0.3, s.s));
  shareSticker(s);
}

const TOOLS = {
  smaller: () => nudge((s) => (s.s /= 1.15)),
  bigger: () => nudge((s) => (s.s *= 1.15)),
  left: () => nudge((s) => (s.r -= Math.PI / 18)),
  right: () => nudge((s) => (s.r += Math.PI / 18)),
  remove: () => selected && removeSticker(selected),
};

// ---- dragging ----

function pointOn(e) {
  const box = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - box.left) / box.width) * layout().w,
    y: ((e.clientY - box.top) / box.height) * layout().h,
  };
}

function stickerAt({ x, y }) {
  const L = layout();
  const reach = 22 * (L.w / canvas.getBoundingClientRect().width); // at least a fingertip
  return [...list()].reverse().find((s) => {
    const dx = x - s.x * L.w;
    const dy = y - s.y * L.h;
    const half = Math.max((L.sticker * s.s) / 2, reach);
    const u = dx * Math.cos(-s.r) - dy * Math.sin(-s.r);
    const v = dx * Math.sin(-s.r) + dy * Math.cos(-s.r);
    return Math.abs(u) < half && Math.abs(v) < half;
  });
}

function setupDragging() {
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    const p = pointOn(e);
    const hit = stickerAt(p);
    select(hit?.id || null);
    if (!hit) return;
    const wasZoomed = zoomed();
    if (tabNow !== 'stickers') lookAt = hit.y;
    openTab('stickers');
    if (zoomed() !== wasZoomed) return; // the strip just grew under your finger
    lookAt = null;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: hit.id, dx: hit.x * layout().w - p.x, dy: hit.y * layout().h - p.y };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== selected) return;
    const p = pointOn(e);
    nudge((s) => {
      s.x = (p.x + drag.dx) / layout().w;
      s.y = (p.y + drag.dy) / layout().h;
    });
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => (drag = null));

  // Scroll a zoomed strip, unless the finger lands on a sticker.
  canvas.addEventListener('touchstart', (e) => {
    if (stickerAt(pointOn(e.touches[0]))) e.preventDefault();
  }, { passive: false });

  const handle = $('#grip-turn');
  let turn = null;
  const measure = (e) => {
    const s = chosen();
    const p = pointOn(e);
    const dx = p.x - s.x * layout().w;
    const dy = p.y - s.y * layout().h;
    return { angle: Math.atan2(dy, dx), far: Math.max(4, Math.hypot(dx, dy)) };
  };
  handle.addEventListener('pointerdown', (e) => {
    if (!chosen()) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    turn = { ...measure(e), s: chosen().s, r: chosen().r };
  });
  handle.addEventListener('pointermove', (e) => {
    if (!turn || !chosen()) return;
    const m = measure(e);
    nudge((s) => {
      s.s = turn.s * (m.far / turn.far);
      s.r = turn.r + m.angle - turn.angle;
    });
  });
  for (const type of ['pointerup', 'pointercancel']) handle.addEventListener(type, () => (turn = null));

  canvas.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const L = layout();
    const moves = {
      ArrowLeft: (s) => (s.x -= step),
      ArrowRight: (s) => (s.x += step),
      ArrowUp: (s) => (s.y -= (step * L.w) / L.h),
      ArrowDown: (s) => (s.y += (step * L.w) / L.h),
    };
    if (moves[e.key]) nudge(moves[e.key]);
    else if (e.key === 'Delete' || e.key === 'Backspace') TOOLS.remove();
    else if (e.key === '+' || e.key === '=') TOOLS.bigger();
    else if (e.key === '-') TOOLS.smaller();
    else if (e.key === 'Escape') select(null);
    else return;
    e.preventDefault();
  });
}

// ---- drawing the screen ----

export function paintFinish() {
  if (S.screen !== 'finish' || queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (S.screen === 'finish' && complete()) draw();
  });
}

function fit() {
  const box = $('#easel');
  const style = getComputedStyle(box);
  const w = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const h = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const L = layout();
  const k = zoomed() ? (w * 0.74) / L.w : Math.min(w / L.w, h / L.h, 1);
  return { w: Math.floor(L.w * k), h: Math.floor(L.h * k) };
}

function draw() {
  const L = layout();
  const easel = $('#easel');
  easel.classList.toggle('zoomed', zoomed());
  const size = fit();
  if (size.w < 1 || size.h < 1) return;
  const look = S.look;
  canvas.style.width = `${size.w}px`;
  canvas.style.height = `${size.h}px`;
  const sharp = Math.min(2, Math.max(0.5, (size.w * (devicePixelRatio || 1)) / L.w));
  drawPrint(canvas, printJob(look.layout === 'gif' ? gifFrame : look.pick), sharp);

  if (zoomed() && lookAt !== null) easel.scrollTop = lookAt * size.h - easel.clientHeight / 2;
  lookAt = null;

  // The box around the sticker you're moving.
  const s = chosen();
  const grip = $('#grip');
  if (selected && !s) selected = null;
  grip.hidden = !s;
  $('#sticker-tools').hidden = !s;
  $('#sticker-hint').hidden = Boolean(s);
  if (s) {
    const px = Math.max(44, (L.sticker * s.s * size.w) / L.w);
    Object.assign(grip.style, {
      width: `${px}px`, height: `${px}px`,
      left: `${s.x * size.w - px / 2}px`, top: `${s.y * size.h - px / 2}px`,
      transform: `rotate(${s.r}rad)`,
    });
  }

  press('#layouts', look.layout);
  press('#filters', look.filter);
  press('#papers', look.paper);
  press('#fonts', look.font);
  press('#dates', look.date);
  press('#picks', String(look.pick));
  $('#pick-wrap').hidden = look.layout !== 'card';
  $('#mirror').checked = look.mirror;
  if (document.activeElement !== $('#caption')) $('#caption').value = look.caption;
  if (!busy) $('#save').textContent = SAVE_NAMES[look.layout];

  const together = here();
  $('#with').classList.toggle('here', together);
  $('#with').textContent = together
    ? `${partnerName('Your partner')} is decorating too`
    : `${partnerName('Your partner')} is disconnected. You can still save.`;
  for (const b of $$('#retakes button')) b.disabled = !together;
  $('#retake-hint').textContent = together
    ? 'Not happy with one? Take it again, both of you.'
    : 'To retake a shot, your partner needs to be connected.';

  drawThumbs();
  const moving = look.layout === 'gif';
  if (moving && !gifTimer) {
    gifTimer = setInterval(() => {
      gifFrame = (gifFrame + 1) % 4;
      paintFinish();
    }, GIF_BEAT);
  } else if (!moving && gifTimer) {
    clearInterval(gifTimer);
    gifTimer = null;
  }
}

const press = (box, value) => {
  for (const b of $$('button', $(box))) b.setAttribute('aria-pressed', b.dataset.value === value);
};

function drawThumbs() {
  const id = `${S.shots.map((s) => s.id)}|${S.look.mirror}`;
  if (id === thumbsFor) return;
  thumbsFor = id;
  const { mirror } = S.look;
  for (const b of $$('#filters button')) {
    $('canvas', b).replaceWith(drawCell(S.shots[0], { filter: b.dataset.value, mirror }, 150, 100));
  }
  for (const box of ['#picks', '#retakes']) {
    $$('button', $(box)).forEach((b, i) => {
      $('canvas', b).replaceWith(drawCell(S.shots[i], { filter: 'colour', mirror }, 150, 100));
    });
  }
}

function choices(box, options, pick, art) {
  $(box).append(...Object.entries(options).map(([value, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.value = value;
    if (art) b.append(art(value));
    b.append(label);
    b.addEventListener('click', () => pick(value));
    return b;
  }));
}

const blank = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

function layoutArt(name) {
  const L = LAYOUTS[name];
  const c = blank(108, 108);
  const x = c.getContext('2d');
  const k = 104 / Math.max(L.w, L.h);
  c.style.width = '54px';
  x.translate((108 - L.w * k) / 2, (108 - L.h * k) / 2);
  x.scale(k, k);
  x.fillStyle = '#efe1c3';
  x.fillRect(0, 0, L.w, L.h);
  x.strokeStyle = '#24110e';
  x.lineWidth = 3 / k;
  x.strokeRect(0, 0, L.w, L.h);
  for (const [cx, cy, w, h] of L.cells) {
    x.fillStyle = '#a3161f';
    x.fillRect(cx, cy, w / 2, h);
    x.fillStyle = '#17534f';
    x.fillRect(cx + w / 2, cy, w / 2, h);
  }
  if (name === 'gif') {
    const [cx, cy, w, h] = L.cells[0];
    x.fillStyle = '#ffc64a';
    x.beginPath();
    x.moveTo(cx + w * 0.4, cy + h * 0.28);
    x.lineTo(cx + w * 0.66, cy + h * 0.5);
    x.lineTo(cx + w * 0.4, cy + h * 0.72);
    x.fill();
  }
  return c;
}

function paperArt(name) {
  const c = blank(144, 96);
  c.style.width = '72px';
  c.style.borderRadius = '3px';
  c.style.boxShadow = '0 0 0 1px rgba(36,17,14,.25)';
  const x = c.getContext('2d');
  PAPERS[name].draw(x, 144, 96, 22);
  x.fillStyle = '#7d8a86';
  x.fillRect(24, 22, 96, 52);
  x.fillStyle = '#5b6b67';
  x.fillRect(72, 22, 48, 52);
  return c;
}

// ---- tabs ----

function openTab(name) {
  tabNow = name;
  for (const tab of $$('[role="tab"]')) {
    const on = tab.id === `tab-${name}`;
    tab.setAttribute('aria-selected', on);
    tab.tabIndex = on ? 0 : -1;
    $(`#${tab.getAttribute('aria-controls')}`).hidden = !on;
  }
  paintFinish();
}

// ---- saving ----

async function makeFile() {
  const { look } = S;
  const day = new Date().toLocaleDateString('en-CA');
  if (look.layout === 'gif') {
    const frames = [];
    const c = document.createElement('canvas');
    for (let i = 0; i < 4; i++) {
      drawPrint(c, printJob(i), LAYOUTS.gif.scale);
      frames.push(c.getContext('2d').getImageData(0, 0, c.width, c.height));
    }
    const blob = await encodeGif(frames, GIF_BEAT);
    return new File([blob], `same-frame-${day}.gif`, { type: 'image/gif' });
  }
  const c = document.createElement('canvas');
  drawPrint(c, printJob(look.pick), layout().scale);
  const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.95));
  if (!blob) throw new Error('no image');
  return new File([blob], `same-frame-${look.layout}-${day}.jpg`, { type: 'image/jpeg' });
}

async function withFile(use) {
  if (busy) return;
  busy = true;
  const note = $('#save-note');
  $('#save').textContent = S.look.layout === 'gif' ? 'Making your GIF' : 'Making your print';
  $('#save').disabled = true;
  note.textContent = '';
  try {
    await new Promise((r) => setTimeout(r, 30)); // let the button update first
    note.textContent = (await use(await makeFile())) || '';
  } catch (err) {
    if (err.name !== 'AbortError') note.textContent = 'That didn’t save. Try once more.';
  } finally {
    busy = false;
    $('#save').disabled = false;
    paintFinish();
  }
}

function download(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  S.saved = true;
  return `Saved as ${file.name}. Look in your downloads.`;
}

// ---- start ----

export function enterFinish() {
  selected = null;
  gifFrame = 0;
  $('#save-note').textContent = '';
  paintFinish();
}

export function leaveFinish() {
  clearInterval(gifTimer);
  gifTimer = null;
  selected = null;
}

export function setupFinish(hooks) {
  startRetake = hooks.startRetake;

  choices('#layouts', Object.fromEntries(Object.entries(LAYOUTS).map(([k, v]) => [k, v.label])), (v) => edit('layout', v), layoutArt);
  choices('#filters', FILTERS, (v) => edit('filter', v), () => blank(150, 100));
  choices('#papers', Object.fromEntries(Object.entries(PAPERS).map(([k, v]) => [k, v.label])), (v) => edit('paper', v), paperArt);
  choices('#fonts', Object.fromEntries(Object.entries(FONTS).map(([k, v]) => [k, v.label])), (v) => edit('font', v));
  choices('#dates', DATES, (v) => edit('date', v));
  const shots = { 0: 'Shot 1', 1: 'Shot 2', 2: 'Shot 3', 3: 'Shot 4' };
  choices('#picks', shots, (v) => edit('pick', Number(v)), () => blank(150, 100));
  choices('#retakes', { 0: 'Retake 1', 1: 'Retake 2', 2: 'Retake 3', 3: 'Retake 4' }, (v) => here() && startRetake([Number(v)]), () => blank(150, 100));
  for (const b of $$('#fonts button')) {
    b.style.fontFamily = `${FONTS[b.dataset.value].css}, sans-serif`;
  }

  const drawSheet = () => {
    $('#sheet').replaceChildren(...STICKERS.map(({ kind, label }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.title = label;
      const c = blank(112, 112);
      c.style.width = '56px';
      const x = c.getContext('2d');
      x.translate(56, 56);
      drawSticker(x, kind, 98);
      b.append(c);
      b.addEventListener('click', () => addSticker(kind));
      return b;
    }));
  };
  drawSheet();
  // Canvas can't wait for web fonts by itself, so load them, then redraw.
  Promise.all(['"Bowlby One"', '"Gochi Hand"', '"Special Elite"', '500 "Jost"'].map((f) =>
    document.fonts.load(f.startsWith('500') ? '500 20px "Jost"' : `20px ${f}`))).then(() => {
    drawSheet();
    paintFinish();
  });

  $('#caption').addEventListener('input', (e) => edit('caption', e.target.value));
  $('#caption').addEventListener('blur', paintFinish);
  $('#mirror').addEventListener('change', (e) => edit('mirror', e.target.checked));
  for (const b of $$('#sticker-tools button')) b.addEventListener('click', () => TOOLS[b.dataset.do]());

  const tabs = $$('[role="tab"]');
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => openTab(tab.id.slice(4)));
    tab.addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1 }[e.key];
      if (to === undefined) return;
      const next = tabs[(to + tabs.length) % tabs.length];
      openTab(next.id.slice(4));
      next.focus();
    });
  });

  setupDragging();
  new ResizeObserver(paintFinish).observe($('#easel'));

  $('#save').addEventListener('click', () => withFile(download));
  const probe = new File(['x'], 'x.jpg', { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [probe] })) {
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
    $('#share').hidden = false;
    $('#share').textContent = apple ? 'Share or add to Photos' : 'Share';
    $('#share').addEventListener('click', () => withFile(async (file) => {
      await navigator.share({ files: [file] });
      S.saved = true;
    }));
  }
}

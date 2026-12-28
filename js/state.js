// Everything the page knows, in one place. Nothing here is saved to a server.

import { LAYOUTS, FILTERS, FONTS, PAPERS } from './render.js';
import { STICKERS } from './stickers.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const freshLook = () => ({
  layout: 'strip',
  filter: 'booth',
  paper: 'cream',
  mirror: false,
  caption: '',
  font: 'sign',
  date: 'date',
  pick: 0,
});
export const freshStickers = () => ({ strip: [], grid: [], card: [], gif: [] });

export const S = {
  screen: 'home',
  role: null, // host stands on the left in the booth, guest on the right
  code: '',
  key: '',
  me: { name: '', tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' },
  partner: { name: '', tz: 'UTC' },
  cam: 'idle', // asking | on | problem
  problem: '',
  stream: null,
  link: null,
  linkState: '',
  shots: [null, null, null, null], // { id, host: {buf, img}, guest: {buf, img} }
  retake: null,
  look: freshLook(),
  stickers: freshStickers(),
  rev: 0, // counts edits, so the fuller print wins after a reconnect
  saved: true,
};

export const other = (role) => (role === 'host' ? 'guest' : 'host');
export const people = () => ({ [S.role]: S.me, [other(S.role)]: S.partner });
export const complete = () => S.shots.every(Boolean);
export const partnerName = (fallback = 'your partner') => S.partner.name || fallback;
export const here = () => Boolean(S.link?.live && S.met);

// ---- never trust what comes over the wire ----

const oneOf = (value, options, fallback) => (Object.hasOwn(options, value) ? value : fallback);
const DATES = { date: 1, clocks: 1, none: 1 };
const KINDS = new Set(STICKERS.map((s) => s.kind));

export function cleanLook(raw, base = S.look) {
  const v = { ...base, ...(raw && typeof raw === 'object' ? raw : {}) };
  return {
    layout: oneOf(v.layout, LAYOUTS, base.layout),
    filter: oneOf(v.filter, FILTERS, base.filter),
    paper: oneOf(v.paper, PAPERS, base.paper),
    font: oneOf(v.font, FONTS, base.font),
    date: oneOf(v.date, DATES, base.date),
    mirror: Boolean(v.mirror),
    caption: String(v.caption ?? '').slice(0, 48),
    pick: [0, 1, 2, 3].includes(v.pick) ? v.pick : 0,
  };
}

export function cleanSticker(s) {
  if (!s || !KINDS.has(s.k) || ![s.x, s.y, s.s, s.r].every(Number.isFinite)) return null;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  return {
    id: String(s.id).slice(0, 24),
    k: s.k,
    x: clamp(s.x, 0, 1),
    y: clamp(s.y, 0, 1),
    s: clamp(s.s, 0.3, 4),
    r: s.r % (Math.PI * 2),
  };
}

export function cleanStickers(raw) {
  const out = freshStickers();
  for (const layout of Object.keys(out)) {
    if (Array.isArray(raw?.[layout])) out[layout] = raw[layout].slice(0, 60).map(cleanSticker).filter(Boolean);
  }
  return out;
}

export function cleanPerson(raw) {
  let tz = 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: raw.tz });
    tz = raw.tz;
  } catch {}
  return { name: String(raw?.name || '').trim().slice(0, 20), tz };
}

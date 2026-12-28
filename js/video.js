// The posing video. Each device records its own camera as small stills during
// the countdown (every phone can read those, unlike video files), swaps them
// with the other device, and draws them moving inside the finished print.

import { LAYOUTS, drawPrint, drawCell, plan } from './render.js';
import { bytes } from './net.js';

export const FPS = 12;
export const CLIP = 6000; // pose and countdown, up to the shot
const FLASH = 300;
const STILL = 2200; // hold the real photo at the end
const LENGTH = CLIP + STILL;

const FRAME_W = 384;
const FRAME_H = 512;
const MAX_FRAMES = 100;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- recording ----

/** Records the same middle slice the booth shows. startAt is on the shared clock. */
export async function recordClip(video, startAt, clock, stillGoing) {
  const canvas = document.createElement('canvas');
  canvas.width = FRAME_W;
  canvas.height = FRAME_H;
  const ctx = canvas.getContext('2d');
  const frames = [];
  for (let n = 0; n < (CLIP / 1000) * FPS; ) {
    await sleep(Math.max(0, startAt + (n * 1000) / FPS - clock()));
    if (!stillGoing()) return null;
    const t = clock() - startAt;
    if (t >= CLIP) break;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw && vh) {
      const w = Math.min(vw, vh * 0.75);
      const h = Math.min(vh, vw / 0.75);
      ctx.drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, FRAME_W, FRAME_H);
      const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.6));
      if (blob) frames.push({ t: Math.max(0, Math.round(t)), buf: await blob.arrayBuffer() });
    }
    n = Math.max(n + 1, Math.ceil(((clock() - startAt) / 1000) * FPS)); // slow phone: skip, don't lag
  }
  return frames;
}

// ---- keeping clips: clips is a Map of `${shot}:${id}` to { host, guest } ----

const slot = (i, id) => `${i}:${id}`;
export const clipFor = (clips, i, id, side) => clips.get(slot(i, id))?.[side] || null;
export const clipDone = (clip) => Boolean(clip && clip.total && clip.got === clip.total);

export function addFrames(clips, { i, id, side, from, total, frames }) {
  if (![0, 1, 2, 3].includes(i) || !['host', 'guest'].includes(side) || !Array.isArray(frames)) return;
  if (!Number.isInteger(total) || total < 1 || total > MAX_FRAMES || !Number.isInteger(from) || from < 0) return;
  const pair = clips.get(slot(i, id)) || {};
  const clip = pair[side]?.total === total ? pair[side] : { total, got: 0, frames: [] };
  frames.forEach((f, k) => {
    const at = from + k;
    const buf = bytes(f?.buf);
    if (at >= total || !buf || buf.byteLength > 3e5 || !Number.isFinite(f.t)) return;
    if (!clip.frames[at]) clip.got++;
    clip.frames[at] = { t: f.t, buf };
  });
  pair[side] = clip;
  clips.set(slot(i, id), pair);
}

/** A clip cut into packets small enough to slip between photos and heartbeats. */
export function packets(i, id, side, frames) {
  const out = [];
  for (let from = 0; from < frames.length; from += 3) {
    out.push({ t: 'clip', i, id, side, from, total: frames.length, frames: frames.slice(from, from + 3) });
  }
  return out;
}

/** Forget recordings of shots that have been replaced. */
export function dropOldClips(clips, i, id) {
  for (const key of clips.keys()) {
    const [shot, made] = key.split(':').map(Number);
    if (shot === i && made < id) clips.delete(key);
  }
}

/** How much of the posing video is here, 0 to 1. */
export function clipShare(clips, shots) {
  const all = shots.flatMap((s, i) => ['host', 'guest'].map((side) => s && clipFor(clips, i, s.id, side)));
  return all.reduce((sum, clip) => sum + (clip ? clip.got / clip.total : 0), 0) / all.length;
}

// ---- playing ----

/** Draws the print at any moment of its video. One Reel per place it's shown. */
export class Reel {
  constructor(clips) {
    this.clips = clips;
    this.open = new Map(); // the frame each clip is on right now, decoded
    this.cells = new Map();
  }

  // The GIF layout has one big photo that goes through all four shots in turn.
  static length(look) {
    return look.layout === 'gif' ? LENGTH * 4 : LENGTH;
  }

  async frame(i, id, side, t) {
    const clip = clipFor(this.clips, i, id, side);
    if (!clip) return null;
    let best = null;
    for (const f of clip.frames) if (f && (f.t <= t || !best)) best = f;
    if (!best) return null;
    const place = `${i}${side}`;
    const now = this.open.get(place);
    if (now?.from === best) return now.img;
    const img = await createImageBitmap(new Blob([best.buf], { type: 'image/jpeg' })).catch(() => null);
    if (!img) return now?.img || null;
    now?.img.close();
    this.open.set(place, { from: best, img });
    return img;
  }

  async draw(canvas, print, time, scale) {
    const { look, shots } = print;
    const layout = LAYOUTS[look.layout];
    const t = time % LENGTH;
    const pick = look.layout === 'gif' ? Math.floor(time / LENGTH) % 4 : print.pick;
    const moving = [];
    if (t < CLIP) {
      const [, , w, h] = plan(look.layout, look.edge).cells[0];
      await Promise.all((layout.one ? [pick] : [0, 1, 2, 3]).map(async (i) => {
        const shot = shots[i];
        const [host, guest] = await Promise.all(['host', 'guest'].map((side) => this.frame(i, shot.id, side, t)));
        if (!host && !guest) return;
        if (!this.cells.has(i)) this.cells.set(i, document.createElement('canvas'));
        const pair = { host: { img: host || shot.host.img }, guest: { img: guest || shot.guest.img } };
        moving[i] = drawCell(pair, look, Math.round(w * scale), Math.round(h * scale), this.cells.get(i));
      }));
    }
    const flash = t < CLIP ? 0 : Math.max(0, 1 - (t - CLIP) / FLASH);
    drawPrint(canvas, { ...print, pick }, scale, { moving, flash });
  }

  close() {
    for (const { img } of this.open.values()) img.close();
    this.open.clear();
    this.cells.clear();
  }
}

// ---- saving as a video file ----

const CODECS = ['avc1.640033', 'avc1.4d0033', 'avc1.42e033', 'avc1.640028', 'avc1.42e01f'];

async function pickCodec(width, height) {
  if (!window.VideoEncoder || !window.VideoFrame) return null;
  for (const codec of CODECS) {
    const config = { codec, width, height, bitrate: 5_000_000, framerate: FPS, avc: { format: 'avc' } };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch {}
  }
  return null;
}

/** Returns a File. onProgress gets 0 to 1. */
export async function makeVideo(clips, print, name, onProgress) {
  const { look } = print;
  const { w, h } = LAYOUTS[look.layout];
  const total = Math.round((Reel.length(look) / 1000) * FPS);
  const canvas = document.createElement('canvas');
  const reel = new Reel(clips);
  const drawAt = (n) => reel.draw(canvas, print, (n * 1000) / FPS, 1);
  try {
    const config = await pickCodec(w, h);
    if (config) {
      try {
        const blob = await encode(config, canvas, drawAt, total, onProgress);
        return new File([blob], `${name}.mp4`, { type: 'video/mp4' });
      } catch (err) {
        console.warn('Fast video failed, recording instead', err);
      }
    }
    return await recordScreen(canvas, drawAt, total, name, onProgress);
  } finally {
    reel.close();
  }
}

async function encode(config, canvas, drawAt, total, onProgress) {
  const samples = [];
  let avcC = null;
  let failed = null;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      const d = meta?.decoderConfig?.description;
      if (d) avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (samples.length && chunk.timestamp <= samples.at(-1).time) failed = new Error('frames out of order');
      samples.push({ data, key: chunk.type === 'key', time: chunk.timestamp });
    },
    error: (err) => (failed = err),
  });
  encoder.configure(config);
  for (let n = 0; n < total; n++) {
    await drawAt(n);
    if (failed) throw failed;
    const frame = new VideoFrame(canvas, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    encoder.encode(frame, { keyFrame: n % (FPS * 2) === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 4) await sleep(4);
    onProgress?.((n + 1) / total);
    if (n % 6 === 0) await sleep(0); // let the page breathe
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  if (!avcC || samples.length !== total) throw new Error('incomplete video');
  return mp4(samples, avcC, config.width, config.height);
}

// Older browsers: play it once in real time and record the canvas.
async function recordScreen(canvas, drawAt, total, name, onProgress) {
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm']
    .find((t) => window.MediaRecorder?.isTypeSupported(t));
  if (!type || !canvas.captureStream) throw new Error('This browser can’t make videos.');
  await drawAt(0);
  const recorder = new MediaRecorder(canvas.captureStream(FPS * 2), { mimeType: type, videoBitsPerSecond: 5_000_000 });
  const parts = [];
  recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const stopped = new Promise((done) => (recorder.onstop = done));
  recorder.start();
  const start = performance.now();
  for (let n = 0; n < total; n = Math.max(n + 1, Math.floor(((performance.now() - start) / 1000) * FPS))) {
    await drawAt(n);
    onProgress?.((n + 1) / total);
    await sleep(Math.max(0, start + ((n + 1) * 1000) / FPS - performance.now()));
  }
  recorder.stop();
  await stopped;
  const kind = type.split(';')[0];
  return new File(parts, `${name}.${kind.slice(6)}`, { type: kind });
}

// ---- a small MP4 writer: one silent H.264 track, every frame the same length ----

function mp4(samples, avcC, width, height) {
  const u16 = (n) => [(n >> 8) & 255, n & 255];
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const str = (s) => [...s].map((c) => c.charCodeAt(0));
  const zeros = (n) => new Array(n).fill(0);
  const box = (type, ...parts) => {
    const body = parts.flat();
    return [...u32(body.length + 8), ...str(type), ...body];
  };
  const full = (type, flags, ...parts) => box(type, u32(flags), ...parts);

  const SCALE = 12000;
  const STEP = SCALE / FPS;
  const long = samples.length * STEP;
  const matrix = [...u32(0x10000), ...zeros(12), ...u32(0x10000), ...zeros(12), ...u32(0x40000000)];
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));

  const moov = (offset) => box('moov',
    full('mvhd', 0, zeros(8), u32(SCALE), u32(long), u32(0x10000), u16(0x100), zeros(10), matrix, zeros(24), u32(2)),
    box('trak',
      full('tkhd', 3, zeros(8), u32(1), zeros(4), u32(long), zeros(8), zeros(8), matrix, u32(width << 16), u32(height << 16)),
      box('mdia',
        full('mdhd', 0, zeros(8), u32(SCALE), u32(long), u16(0x55c4), zeros(2)),
        full('hdlr', 0, zeros(4), str('vide'), zeros(12), str('Video'), [0]),
        box('minf',
          full('vmhd', 1, zeros(8)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), box('avc1',
              zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), zeros(4), u16(1),
              zeros(32), u16(24), u16(0xffff), box('avcC', [...avcC]))),
            full('stts', 0, u32(1), u32(samples.length), u32(STEP)),
            full('stss', 0, u32(keys.length), keys.flatMap(u32)),
            full('stsc', 0, u32(1), u32(1), u32(samples.length), u32(1)),
            full('stsz', 0, u32(0), u32(samples.length), samples.flatMap((s) => u32(s.data.length))),
            full('stco', 0, u32(1), u32(offset)))))));

  const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
  const size = samples.reduce((n, s) => n + s.data.length, 0);
  const offset = ftyp.length + moov(0).length + 8;
  return new Blob([
    Uint8Array.from([...ftyp, ...moov(offset), ...u32(size + 8), ...str('mdat')]),
    ...samples.map((s) => s.data),
  ], { type: 'video/mp4' });
}

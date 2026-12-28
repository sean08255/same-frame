// A small GIF writer: each frame gets its own 256-colour palette (median cut)
// and Floyd-Steinberg dithering, then standard GIF LZW compression.

const key = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

function makePalette(px) {
  const counts = new Uint32Array(32768);
  for (let i = 0; i < px.length; i += 4) counts[key(px[i], px[i + 1], px[i + 2])]++;
  const colours = [];
  for (let k = 0; k < 32768; k++) if (counts[k]) colours.push(k);
  const part = (k, axis) => (k >> (10 - axis * 5)) & 31;

  const measure = (list) => {
    let total = 0;
    const lo = [31, 31, 31];
    const hi = [0, 0, 0];
    for (const k of list) {
      total += counts[k];
      for (let a = 0; a < 3; a++) {
        const v = part(k, a);
        if (v < lo[a]) lo[a] = v;
        if (v > hi[a]) hi[a] = v;
      }
    }
    const span = hi.map((v, a) => v - lo[a]);
    const axis = span.indexOf(Math.max(...span));
    return { list, total, axis, score: span[axis] * Math.sqrt(total) };
  };

  const boxes = [measure(colours)];
  while (boxes.length < 256) {
    let pick = -1;
    boxes.forEach((b, i) => {
      if (b.list.length > 1 && (pick < 0 || b.score > boxes[pick].score)) pick = i;
    });
    if (pick < 0) break;
    const { list, total, axis } = boxes[pick];
    list.sort((a, b) => part(a, axis) - part(b, axis));
    let cut = 0;
    let sum = 0;
    while (cut < list.length - 1 && sum < total / 2) sum += counts[list[cut++]];
    boxes.splice(pick, 1, measure(list.slice(0, cut)), measure(list.slice(cut)));
  }

  const palette = new Uint8Array(768);
  boxes.forEach(({ list, total }, i) => {
    for (let a = 0; a < 3; a++) {
      let sum = 0;
      for (const k of list) sum += (part(k, a) * 255 * counts[k]) / 31;
      palette[i * 3 + a] = Math.round(sum / total);
    }
  });
  return { palette, size: boxes.length };
}

function mapPixels({ data, width, height }) {
  const { palette, size } = makePalette(data);
  const cache = new Int16Array(32768).fill(-1);
  const nearest = (r, g, b) => {
    const k = key(r, g, b);
    if (cache[k] >= 0) return cache[k];
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < size; i++) {
      const dr = palette[i * 3] - r;
      const dg = palette[i * 3 + 1] - g;
      const db = palette[i * 3 + 2] - b;
      const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return (cache[k] = best);
  };

  const out = new Uint8Array(width * height);
  let row = new Float32Array((width + 2) * 3);
  let next = new Float32Array((width + 2) * 3);
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const e = (x + 1) * 3;
      const c = [clamp(data[p] + row[e]), clamp(data[p + 1] + row[e + 1]), clamp(data[p + 2] + row[e + 2])];
      const i = nearest(c[0], c[1], c[2]);
      out[y * width + x] = i;
      for (let a = 0; a < 3; a++) {
        const err = (c[a] - palette[i * 3 + a]) * 0.8; // a little less than full, for less speckle
        row[e + 3 + a] += (err * 7) / 16;
        next[e - 3 + a] += (err * 3) / 16;
        next[e + a] += (err * 5) / 16;
        next[e + 3 + a] += err / 16;
      }
    }
    [row, next] = [next, row];
    next.fill(0);
  }
  return { palette, pixels: out };
}

function lzw(pixels, write) {
  const CLEAR = 256;
  const END = 257;
  const table = new Int16Array(4096 * 256);
  let next = 258;
  let bits = 9;
  let hold = 0;
  let held = 0;
  let block = [];
  const flush = () => {
    if (block.length) write(block.length, ...block);
    block = [];
  };
  const emit = (code) => {
    hold |= code << held;
    held += bits;
    while (held >= 8) {
      block.push(hold & 255);
      hold >>>= 8;
      held -= 8;
      if (block.length === 255) flush();
    }
  };

  emit(CLEAR);
  let current = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const slot = current * 256 + pixels[i];
    if (table[slot]) {
      current = table[slot];
      continue;
    }
    emit(current);
    if (next < 4096) {
      if (next === 1 << bits && bits < 12) bits++;
      table[slot] = next++;
    } else {
      emit(CLEAR);
      table.fill(0);
      next = 258;
      bits = 9;
    }
    current = pixels[i];
  }
  emit(current);
  if (next === 1 << bits && bits < 12) bits++;
  emit(END);
  if (held > 0) block.push(hold & 255);
  flush();
  write(0);
}

/** frames: ImageData[], all the same size. delay in milliseconds. */
export async function encodeGif(frames, delay = 600) {
  const { width, height } = frames[0];
  const chunks = [];
  const write = (...bytes) => chunks.push(Uint8Array.from(bytes));
  const word = (n) => [n & 255, n >> 8];
  const text = (s) => write(...[...s].map((c) => c.charCodeAt(0)));

  text('GIF89a');
  write(...word(width), ...word(height), 0x70, 0, 0);
  write(0x21, 0xff, 11);
  text('NETSCAPE2.0');
  write(3, 1, 0, 0, 0); // loop forever
  for (const frame of frames) {
    const { palette, pixels } = mapPixels(frame);
    write(0x21, 0xf9, 4, 4, ...word(Math.round(delay / 10)), 0, 0);
    write(0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0x87);
    chunks.push(palette);
    write(8);
    lzw(pixels, write);
    await new Promise((r) => setTimeout(r)); // let the page breathe between frames
  }
  write(0x3b);
  return new Blob(chunks, { type: 'image/gif' });
}

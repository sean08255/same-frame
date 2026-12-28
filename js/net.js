// Connects the two browsers. PeerJS's free service introduces them to each
// other; after that, video, photos and edits travel over WebRTC.

// These tell each browser its own public address, so the two can connect
// directly. They never see photos. There is no relay ("TURN") server, so a few
// strict networks can't connect. To add one, put its { urls, username,
// credential } here and update the privacy text in index.html.
// (PeerJS's own default relays stopped resolving, so they aren't used.)
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const PREFIX = 'same-frame-';
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'; // no 0/o, 1/l/i
const CODE_LENGTH = 8;

const BEAT = 1500; // how often we say "still here"
const QUIET = 5000; // no word for this long: connection looks shaky
const GONE = 12000; // no word for this long: treat them as disconnected
const RETRY = 3000;
const CONNECT_LIMIT = 15000;

export const now = () => performance.timeOrigin + performance.now();

/** File contents can arrive as either kind of byte array. */
export function bytes(raw) {
  if (raw instanceof ArrayBuffer) return raw;
  return ArrayBuffer.isView(raw) ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) : null;
}

export function newCode() {
  const out = [];
  while (out.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      // Skip the uneven tail so every letter is equally likely.
      if (byte < 248 && out.length < CODE_LENGTH) out.push(ALPHABET[byte % 31]);
    }
  }
  return out.join('');
}

export function cleanCode(text) {
  let s = String(text || '').trim().toLowerCase();
  if (s.includes('#')) s = s.slice(s.lastIndexOf('#') + 1);
  s = s.replace(/[^a-z0-9]/g, '');
  return s.length === CODE_LENGTH && [...s].every((c) => ALPHABET.includes(c)) ? s : '';
}

export const prettyCode = (code) => `${code.slice(0, 4)} ${code.slice(4)}`.toUpperCase();

/**
 * One end of the booth.
 * on.state(state)   opening | waiting | connecting | missing | blocked |
 *                   connected | shaky | lost | full | offline | taken
 * on.message(msg)   anything the other side sent
 * on.stream(stream) their live video, or null when it stops
 */
export class Link {
  constructor({ role, code, key, stream, on }) {
    Object.assign(this, { role, code, key, stream, on });
    this.state = '';
    this.conn = null;
    this.call = null;
    this.met = false;
    this.closed = false;
    this.samples = [];
    this.waiting = []; // big extras, sent when the line is quiet
    this.offset = 0; // host clock minus our clock
    this.openPeer();
    this.beat = setInterval(() => this.tick(), BEAT);
  }

  set(state) {
    if (this.closed || state === this.state) return;
    this.state = state;
    this.on.state(state);
  }

  get live() {
    return this.state === 'connected' || this.state === 'shaky';
  }

  hostNow() {
    return now() + this.offset;
  }

  later(ms, fn) {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => !this.closed && fn(), ms);
  }

  // ---- finding each other ----

  openPeer() {
    if (this.closed) return;
    this.peer?.destroy();
    if (!this.met) this.set('opening');
    const options = { config: { iceServers: ICE_SERVERS } };
    const peer = this.role === 'host' ? new Peer(PREFIX + this.code, options) : new Peer(options);
    this.peer = peer;
    const mine = () => this.peer === peer && !this.closed;

    peer.on('open', () => {
      if (!mine()) return;
      if (this.role === 'host') {
        if (!this.live) this.set(this.met ? 'lost' : 'waiting');
      } else if (!this.conn) {
        this.dial();
      }
    });

    peer.on('connection', (conn) => mine() && this.role === 'host' && this.greet(conn));

    peer.on('call', (call) => {
      if (!mine() || this.role !== 'host') return;
      if (!this.conn || call.peer !== this.conn.peer) return call.close();
      call.answer(this.stream);
      this.watchCall(call);
    });

    peer.on('disconnected', () => {
      // Lost the introduction service only. An open booth keeps working.
      if (!mine() || peer.destroyed) return;
      setTimeout(() => mine() && peer.disconnected && !peer.destroyed && peer.reconnect(), RETRY);
    });

    peer.on('error', (err) => {
      if (!mine()) return;
      if (err.type === 'peer-unavailable') {
        this.dropConn();
        this.set(this.met ? 'lost' : 'missing');
        this.later(RETRY, () => this.dial());
      } else if (err.type === 'unavailable-id') {
        // Our own old tab can hold the code for a moment after a reload.
        this.set(this.met ? 'lost' : 'taken');
        this.later(RETRY, () => this.openPeer());
      } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
        if (!this.live) this.set('offline');
        if (peer.destroyed || !peer.open) this.later(RETRY, () => this.openPeer());
      }
    });
  }

  // Guest: knock on the host's booth.
  dial() {
    if (this.closed || this.live) return;
    if (this.peer.destroyed) return this.openPeer();
    if (this.peer.disconnected) {
      this.peer.reconnect();
      return this.later(RETRY, () => this.dial());
    }
    this.dropConn();
    if (!this.met && this.state !== 'missing' && this.state !== 'blocked') this.set('connecting');
    const conn = this.peer.connect(PREFIX + this.code, {
      reliable: true,
      metadata: { key: this.key },
    });
    this.conn = conn;
    this.wire(conn);
    this.later(CONNECT_LIMIT, () => {
      if (this.conn === conn && !conn.open) {
        this.set(this.met ? 'lost' : 'blocked');
        this.dial();
      }
    });
  }

  // Host: someone knocked. Two people per booth, but let the same guest back in.
  greet(conn) {
    const back = this.guestKey && conn.metadata?.key === this.guestKey;
    if (this.live && !back) {
      conn.on('open', () => {
        conn.send({ t: 'full' });
        setTimeout(() => conn.close(), 800);
      });
      return;
    }
    // They're knocking again and the last try never opened.
    if (!this.live && this.conn && !this.conn.open) this.set(this.met ? 'lost' : 'blocked');
    this.dropConn();
    this.guestKey = conn.metadata?.key;
    this.conn = conn;
    this.wire(conn);
    this.later(CONNECT_LIMIT, () => {
      // They found us, but the two networks never managed to connect.
      if (this.conn === conn && !conn.open && !this.live) this.set('blocked');
    });
  }

  wire(conn) {
    const mine = () => this.conn === conn && !this.closed;
    conn.on('open', () => {
      if (!mine()) return;
      clearTimeout(this.retryTimer);
      this.seen = now();
      this.samples = [];
      this.sendPing();
      if (this.role === 'host') this.arrive();
    });
    conn.on('data', (msg) => mine() && msg && this.receive(msg));
    conn.on('close', () => mine() && this.lose());
    conn.on('error', () => mine() && !conn.open && this.lose());
  }

  arrive() {
    this.met = true;
    this.set('connected');
    this.on.arrive();
  }

  receive(msg) {
    this.seen = now();
    if (this.state === 'shaky') this.set('connected');
    switch (msg.t) {
      case 'ping':
        this.send({ t: 'pong', a: msg.a, b: now() });
        return;
      case 'pong':
        this.learnClock(msg);
        return;
      case 'full':
        this.set('full');
        this.close();
        return;
      case 'bye':
        this.lose();
        return;
      case 'hello':
        // The guest waits for the host's hello, since the booth may be full.
        if (this.role === 'guest' && !this.live) {
          this.arrive();
          this.ring();
        }
    }
    this.on.message(msg);
  }

  // ---- live video ----

  ring() {
    if (this.role !== 'guest' || !this.conn?.open) return;
    this.watchCall(this.peer.call(this.conn.peer, this.stream));
  }

  watchCall(call) {
    if (!call) return;
    const old = this.call;
    this.call = call;
    old?.close();
    call.on('stream', (stream) => this.call === call && this.on.stream(stream));
    const ended = () => {
      if (this.call !== call) return;
      this.call = null;
      this.on.stream(null);
      if (this.role === 'guest' && this.live) setTimeout(() => this.live && !this.call && this.ring(), 1500);
    };
    call.on('close', ended);
    call.on('error', ended);
  }

  useStream(stream) {
    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    const sender = this.call?.peerConnection?.getSenders().find((s) => !s.track || s.track.kind === 'video');
    sender?.replaceTrack(track).catch(() => {});
  }

  // ---- staying in touch ----

  send(msg) {
    if (!this.conn?.open) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  // For the posing clips: only a little at a time goes out, so photos and
  // heartbeats never get stuck behind them on a slow connection.
  sendLater(msgs) {
    this.waiting.push(...msgs);
    if (!this.pump) this.pump = setInterval(() => this.trickle(), 40);
  }

  trickle() {
    while (this.waiting.length && this.conn?.open && (this.conn.dataChannel?.bufferedAmount || 0) < 64000) {
      this.send(this.waiting.shift());
    }
    if (!this.waiting.length) this.pump = clearInterval(this.pump);
  }

  sendPing() {
    this.send({ t: 'ping', a: now() });
  }

  tick() {
    if (!this.live) return;
    this.sendPing();
    const silence = now() - this.seen;
    if (silence > GONE) this.lose();
    else if (silence > QUIET) this.set('shaky');
  }

  // The quickest recent round trip gives the best guess at the clock gap.
  learnClock({ a, b }) {
    const t = now();
    this.samples.push({ trip: t - a, gap: b - (a + t) / 2 });
    if (this.samples.length > 8) this.samples.shift();
    if (this.samples.length < 5) setTimeout(() => this.sendPing(), 60);
    if (this.role === 'guest') {
      this.offset = this.samples.reduce((best, s) => (s.trip < best.trip ? s : best)).gap;
    }
  }

  dropConn() {
    this.waiting = []; // whatever is missing gets sent again after the next hello
    const { conn, call } = this;
    this.conn = null;
    this.call = null;
    call?.close();
    conn?.close();
    if (call) this.on.stream(null);
  }

  lose() {
    this.dropConn();
    this.set(this.met ? 'lost' : 'blocked');
    if (this.role === 'guest') this.later(1000, () => this.dial());
    else if (this.peer.destroyed) this.openPeer();
  }

  close() {
    if (this.closed) return;
    this.send({ t: 'bye' });
    this.closed = true;
    clearInterval(this.beat);
    clearInterval(this.pump);
    clearTimeout(this.retryTimer);
    const { peer } = this;
    // Give "bye" a moment to leave before hanging up.
    setTimeout(() => peer.destroy(), 150);
  }
}

// The booth itself: getting in, the shared countdown, and swapping photos.

import { Link, newCode, cleanCode, prettyCode, bytes } from './net.js';
import { openCamera, listCameras, capture, toImage } from './camera.js';
import { drawCell } from './render.js';
import {
  $, $$, S, other, people, complete, partnerName, here,
  freshLook, freshStickers, cleanLook, cleanSticker, cleanStickers, cleanPerson,
} from './state.js';
import { CLIP, recordClip, packets, addFrames, clipFor, clipDone, dropOldClips } from './video.js';
import { setupFinish, paintFinish, enterFinish, leaveFinish } from './finish.js';

const COUNT = 3000;
const POSE = CLIP - COUNT; // time to read the pose
const HOLD = 1500; // look at the shot you just took
const STEP = POSE + COUNT + HOLD;
const ARRIVAL_LIMIT = 20000;

// Host is on the left of both screens, guest on the right, so the directions
// are opposite and the two of you meet in the middle.
const POSES = [
  { host: 'Lean right until your heads touch', guest: 'Lean left until your heads touch' },
  { host: 'Turn right and look at {them}', guest: 'Turn left and look at {them}' },
  { host: 'Half a heart with your hand, on your right', guest: 'Half a heart with your hand, on your left' },
  { host: 'Pull your silliest face', guest: 'Pull your silliest face' },
  { host: 'Blow a kiss to the right', guest: 'Blow a kiss to the left' },
  { host: 'Hold up something that makes you think of {them}', guest: 'Hold up something that makes you think of {them}' },
  { host: 'High five, on your right', guest: 'High five, on your left' },
  { host: 'Big smile, straight at the camera', guest: 'Big smile, straight at the camera' },
];

let ready = { me: false, them: false };
let shoot = null;
let developing = null;
let notice = '';
let round = 0;
let theirVideo = false;
let wakeLock = null;
let soundOn = true;
let recordOn = true; // either person can turn the posing video off
const halves = new Map(); // photos still waiting for their other half

// ---- small helpers ----

const store = {
  get: () => {
    try {
      return JSON.parse(sessionStorage.getItem('booth')) || null;
    } catch {
      return null;
    }
  },
  set: (v) => {
    try {
      if (v) sessionStorage.setItem('booth', JSON.stringify(v));
      else sessionStorage.removeItem('booth');
    } catch {}
  },
};

const linkURL = () => `${location.origin}${location.pathname}#${S.code}`;

async function copyLink(button, url = linkURL()) {
  const label = button.dataset.label || (button.dataset.label = button.textContent);
  try {
    await navigator.clipboard.writeText(url);
    button.textContent = 'Copied';
  } catch {
    const box = $('#invite-link');
    if (box.offsetParent) {
      box.focus();
      box.select();
      button.textContent = document.execCommand?.('copy') ? 'Copied' : 'Press and hold the link to copy';
    } else button.textContent = url;
  }
  setTimeout(() => (button.textContent = label), 2200);
}

export function ask({ title, text, yes, no = 'Cancel' }) {
  const box = $('#ask');
  $('#ask-title').textContent = title;
  $('#ask-text').textContent = text;
  $('#ask-yes').textContent = yes;
  $('#ask-no').textContent = no;
  box.returnValue = 'no';
  box.showModal();
  return new Promise((done) => box.addEventListener('close', () => done(box.returnValue === 'yes'), { once: true }));
}

function show(screen) {
  S.screen = screen;
  document.body.dataset.screen = screen;
  for (const el of $$('.screen')) el.hidden = el.id !== screen;
  scrollTo(0, 0);
}

// ---- sound ----

let audio = null;
function wakeAudio() {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    audio.resume();
  } catch {}
}
function beep(pitch, length = 0.09, volume = 0.12) {
  if (!soundOn || audio?.state !== 'running') return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  const t = audio.currentTime;
  osc.type = 'triangle';
  osc.frequency.value = pitch;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length);
}
function clunk() {
  beep(190, 0.12, 0.3);
  setTimeout(() => beep(120, 0.16, 0.26), 70);
}

async function stayAwake(on) {
  try {
    if (on && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock?.request('screen');
      wakeLock?.addEventListener('release', () => (wakeLock = null));
    } else if (!on) {
      await wakeLock?.release();
      wakeLock = null;
    }
  } catch {}
}

// ---- getting in ----

function enter(role, code) {
  S.role = role;
  S.code = code;
  S.key ||= newCode() + newCode();
  store.set({ role, code, key: S.key, name: S.me.name });
  history.replaceState(null, '', `#${code}`);
  show('booth');
  stayAwake(true);
  startCamera();
}

async function startCamera(deviceId) {
  S.cam = 'asking';
  paint();
  const old = S.stream;
  // Phones can't run two cameras at once, so let go of the first.
  if (old) old.getTracks().forEach((t) => ((t.onended = null), t.stop()));
  let stream;
  try {
    stream = await openCamera(deviceId);
  } catch (err) {
    S.stream = null;
    S.cam = 'problem';
    S.problem = err.kind || 'unknown';
    if (ready.me) setReady(false);
    return paint();
  }
  if (S.screen === 'home') return stream.getTracks().forEach((t) => t.stop());
  S.stream = stream;
  S.cam = 'on';
  stream.getVideoTracks()[0].onended = () => {
    S.cam = 'problem';
    S.problem = 'stopped';
    stopShoot('camera');
    if (ready.me) setReady(false);
    paint();
  };
  attach(S.role, stream);
  if (S.link) S.link.useStream(stream);
  else openLink();
  paint();
  $('#switch-camera').hidden = (await listCameras()).length < 2;
}

async function switchCamera() {
  const cams = await listCameras();
  const now = S.stream?.getVideoTracks()[0]?.getSettings().deviceId;
  const next = cams[(cams.findIndex((c) => c.deviceId === now) + 1) % cams.length];
  if (next && !shoot) startCamera(next.deviceId);
}

const half = (side) => $(`.half[data-side="${side}"]`);
function attach(side, stream) {
  const video = $('video', half(side));
  if (video.srcObject !== stream) video.srcObject = stream;
  if (stream) video.play().catch(() => {});
}

function openLink() {
  S.link = new Link({
    role: S.role,
    code: S.code,
    key: S.key,
    stream: S.stream,
    on: {
      state(state) {
        S.linkState = state;
        if (state === 'lost' || state === 'full') {
          S.met = false;
          ready = { me: false, them: false };
          if (shoot) stopShoot('lost');
        }
        paint();
      },
      arrive() {
        S.link.send({
          t: 'hello',
          ...S.me,
          have: S.shots.map((s) => s?.id || 0),
          clips: S.shots.map((s, i) => ['host', 'guest'].filter((side) => s && clipDone(clipFor(S.clips, i, s.id, side)))),
          picture: S.picture?.id || '',
          record: recordOn,
          rev: S.rev,
        });
      },
      stream(stream) {
        theirVideo = Boolean(stream);
        attach(other(S.role), stream);
        paint();
      },
      message: hear,
    },
  });
}

function hear(msg) {
  switch (msg.t) {
    case 'hello':
      return meet(msg);
    case 'ready':
      ready.them = Boolean(msg.on);
      if (ready.them) notice = '';
      tryLaunch();
      return paint();
    case 'shoot':
      if (S.role === 'guest') runShoot(msg);
      return;
    case 'record':
      recordOn = Boolean(msg.on);
      return paint();
    case 'clip':
      addFrames(S.clips, msg);
      S.clipAt = Date.now();
      return paintFinish();
    case 'picture':
      return hearPicture(msg);
    case 'photo':
      return addHalf(msg.i, msg.id, msg.side, msg.buf);
    case 'stop':
      if (shoot) {
        endShoot();
        notice = msg.why === 'hidden'
          ? `The countdown stopped because ${partnerName()} left the page. Press ready to carry on.`
          : `The countdown stopped because ${partnerName('your partner')}’s camera cut out.`;
        paint();
      }
      return;
    case 'retake':
      if (complete() && msg.list?.every?.((i) => S.shots[i])) startRetake(msg.list.map(Number), false);
      return;
    case 'keep':
      if (S.retake) goFinish();
      return;
    case 'again':
      return newStrip(false);
    case 'edit':
      S.look = cleanLook(msg.look);
      S.rev = Math.max(S.rev + 1, msg.rev | 0);
      return paintFinish();
    case 'sticker': {
      const s = cleanSticker(msg.s);
      const list = S.stickers[msg.layout];
      if (!s || !list) return;
      const at = list.findIndex((x) => x.id === s.id);
      if (at >= 0) list[at] = s;
      else if (list.length < 60) list.push(s);
      S.rev++;
      return paintFinish();
    }
    case 'unstick': {
      const list = S.stickers[msg.layout];
      if (!list) return;
      S.stickers[msg.layout] = list.filter((x) => x.id !== msg.id);
      S.rev++;
      return paintFinish();
    }
    case 'print':
      S.look = cleanLook(msg.look);
      S.stickers = cleanStickers(msg.stickers);
      S.rev = msg.rev | 0;
      return paintFinish();
  }
}

async function hearPicture({ id, buf: raw }) {
  const buf = bytes(raw);
  if (!buf || buf.byteLength > 4e6) return;
  try {
    S.picture = { id: String(id).slice(0, 40), buf, img: await toImage(buf) };
    paintFinish();
  } catch {}
}

// Both ends say hello each time they connect, and fill in what the other is
// missing. That is how a reloaded page gets its photos back.
function meet(msg) {
  S.partner = cleanPerson(msg);
  S.met = true;
  S.retake = null;
  ready = { me: false, them: false };
  notice = '';
  const have = Array.isArray(msg.have) ? msg.have : [];
  S.shots.forEach((shot, i) => {
    if (!shot || shot.id <= (have[i] || 0)) return;
    for (const side of ['host', 'guest']) S.link.send({ t: 'photo', i, id: shot.id, side, buf: shot[side].buf });
  });
  S.shots.forEach((shot, i) => {
    if (!shot || shot.id < (have[i] || 0)) return;
    const got = shot.id === have[i] && Array.isArray(msg.clips?.[i]) ? msg.clips[i] : [];
    for (const side of ['host', 'guest']) {
      const clip = clipFor(S.clips, i, shot.id, side);
      if (clipDone(clip) && !got.includes(side)) S.link.sendLater(packets(i, shot.id, side, clip.frames));
    }
  });
  if (S.role === 'guest' && typeof msg.record === 'boolean') recordOn = msg.record;
  if (S.rev > (msg.rev | 0) || (S.rev && S.rev === msg.rev && S.role === 'host')) {
    if (S.picture && msg.picture !== S.picture.id) S.link.send({ t: 'picture', id: S.picture.id, buf: S.picture.buf });
    S.link.send({ t: 'print', look: S.look, stickers: S.stickers, rev: S.rev });
  }
  if (complete() && S.screen === 'booth') goFinish();
  beep(660, 0.12);
  paint();
}

// ---- the countdown ----

const todo = () => S.retake || [0, 1, 2, 3].filter((i) => !S.shots[i]);

function setReady(on) {
  ready.me = on;
  S.link?.send({ t: 'ready', on });
  if (on) notice = '';
  tryLaunch();
  paint();
}

// Only the host starts the countdown, so there is a single start time.
function tryLaunch() {
  if (S.role !== 'host' || !ready.me || !ready.them || shoot || developing || !here() || S.cam !== 'on') return;
  const list = todo();
  if (!list.length) return;
  const at = S.link.hostNow() + 900;
  const start = S.retake ? round : 0;
  const msg = {
    t: 'shoot',
    id: Math.round(at),
    at,
    list,
    rec: recordOn,
    poses: list.map((i, k) => (S.retake ? (start + k) % POSES.length : (i + (round ? 4 : 0)) % POSES.length)),
  };
  round++;
  S.link.send(msg);
  runShoot(msg);
}

function runShoot({ id, at, list, poses, rec }) {
  if (shoot || !Array.isArray(list)) return;
  ready = { me: false, them: false };
  notice = '';
  shoot = { id, at, list, poses, rec: Boolean(rec), timers: [], shown: '' };
  if (S.screen !== 'booth') show('booth');
  list.forEach((i, k) => {
    const wait = at + k * STEP + POSE + COUNT - S.link.hostNow();
    shoot.timers.push(setTimeout(() => snap(i, id), wait));
    if (rec) shoot.timers.push(setTimeout(() => film(i, id, at + k * STEP), wait - CLIP));
  });
  shoot.timers.push(setTimeout(() => finishShoot(), at + list.length * STEP - S.link.hostNow()));
  shoot.clock = setInterval(tickShoot, 40);
  paint();
}

function tickShoot() {
  if (!shoot) return;
  const t = S.link.hostNow() - shoot.at;
  const k = Math.min(shoot.list.length - 1, Math.max(0, Math.floor(t / STEP)));
  const into = t - k * STEP;
  const left = Math.ceil((POSE + COUNT - into) / 1000);
  const n = into >= POSE && into < POSE + COUNT ? left : 0;
  // The screen lights up just before the shot, like a real booth.
  $('#flash').classList.toggle('on', into > POSE + COUNT - 220 && into < POSE + COUNT + 90);

  const shown = `${k}:${n}:${into < POSE + COUNT}`;
  if (shown === shoot.shown) return;
  shoot.shown = shown;
  const count = $('#count');
  count.textContent = n || '';
  count.classList.remove('tick');
  if (n) {
    void count.offsetWidth;
    count.classList.add('tick');
    beep(n === 1 ? 880 : 587);
  }
  if (into < POSE) for (const el of $$('.still')) el.hidden = true;
  const pose = POSES[shoot.poses[k]] || POSES[0];
  $('#pose').textContent = pose[S.role].replace('{them}', partnerName('them'));
  $('#shot-number').textContent = shoot.list.length > 1
    ? `Shot ${k + 1} of ${shoot.list.length}`
    : `Shot ${shoot.list[k] + 1} again`;
  paintSlots(shoot.list[k]);
}

// Records us posing, then sends it across behind the photos.
async function film(i, id, startAt) {
  const frames = await recordClip($('video', half(S.role)), startAt, () => S.link.hostNow(), () => shoot?.id === id);
  if (!frames?.length) return;
  addFrames(S.clips, { i, id, side: S.role, from: 0, total: frames.length, frames });
  S.clipAt = Date.now();
  setTimeout(() => S.link?.sendLater(packets(i, id, S.role, frames)), 200);
  paintFinish();
}

async function snap(i, id) {
  if (!shoot || shoot.id !== id) return;
  try {
    const buf = await capture($('video', half(S.role)));
    clunk();
    S.link.send({ t: 'photo', i, id, side: S.role, buf });
    addHalf(i, id, S.role, buf);
  } catch {
    stopShoot('camera');
  }
}

async function addHalf(i, id, side, raw) {
  const buf = bytes(raw);
  if (![0, 1, 2, 3].includes(i) || !['host', 'guest'].includes(side) || !buf || buf.byteLength > 6e6) return;
  let img;
  try {
    img = await toImage(buf);
  } catch {
    return;
  }
  const slot = `${i}:${id}`;
  const pair = halves.get(slot) || {};
  pair[side] = { buf, img };
  halves.set(slot, pair);
  if (shoot?.id === id) {
    const still = $('.still', half(side));
    still.src = img.src;
    still.hidden = false;
  }
  if (!pair.host || !pair.guest) return;
  halves.delete(slot);
  if (S.shots[i] && S.shots[i].id > id) return;
  S.shots[i] = { id, host: pair.host, guest: pair.guest };
  dropOldClips(S.clips, i, id);
  S.saved = false;
  if (developing?.done()) settle();
  else if (complete() && !shoot && !developing && !S.retake && S.screen === 'booth') goFinish();
  paint();
  paintFinish();
}

function endShoot() {
  if (!shoot) return;
  shoot.timers.forEach(clearTimeout);
  clearInterval(shoot.clock);
  shoot = null;
  $('#flash').classList.remove('on');
  $('#count').textContent = '';
  for (const el of $$('.still')) el.hidden = true;
}

function stopShoot(why) {
  if (!shoot) return;
  endShoot();
  if (why !== 'lost') S.link?.send({ t: 'stop', why });
  if (why === 'hidden') notice = 'The countdown stopped because you left the page. Press ready to carry on.';
  if (why === 'camera') notice = 'The countdown stopped because your camera cut out.';
  paint();
}

// All shots taken. Wait for the last halves to cross over.
function finishShoot() {
  const { id, list } = shoot;
  endShoot();
  const done = () => list.every((i) => S.shots[i]?.id === id);
  developing = { done, timer: setTimeout(settle, ARRIVAL_LIMIT) };
  if (done()) settle();
  paint();
}

function settle() {
  if (!developing) return;
  clearTimeout(developing.timer);
  const ok = developing.done();
  developing = null;
  S.retake = null;
  if (complete()) {
    goFinish();
    if (!ok) notice = '';
  } else {
    const missing = todo().map((i) => i + 1).join(' and ');
    notice = `Shot ${missing} didn’t make it across. Press ready to take it again.`;
  }
  paint();
}

// ---- moving between booth and print ----

function goFinish() {
  S.retake = null;
  ready = { me: false, them: false };
  halves.clear();
  const { host, guest } = people();
  if (!S.rev && !S.look.caption && host.name && guest.name) S.look.caption = `${host.name} & ${guest.name}`;
  show('finish');
  enterFinish();
}

function startRetake(list, tell = true) {
  if (tell) S.link.send({ t: 'retake', list });
  leaveFinish();
  S.retake = list;
  ready = { me: false, them: false };
  notice = '';
  show('booth');
  paint();
}

function newStrip(tell = true) {
  if (tell) S.link?.send({ t: 'again' });
  leaveFinish();
  S.shots = [null, null, null, null];
  S.retake = null;
  S.look = freshLook();
  S.stickers = freshStickers();
  S.rev = 0;
  S.saved = true;
  S.clips.clear();
  S.picture = null;
  halves.clear();
  endShoot();
  notice = tell ? '' : `${partnerName('Your partner')} started a new strip.`;
  show('booth');
  paint();
}

async function leave() {
  if (!S.saved && !(await ask({
    title: 'Leave without saving?',
    text: 'Your photos only exist in this page. Once you leave, they’re gone from this device.',
    yes: 'Leave',
    no: 'Stay',
  }))) return;
  S.saved = true;
  store.set(null);
  S.link?.close();
  S.stream?.getTracks().forEach((t) => ((t.onended = null), t.stop()));
  setTimeout(() => location.replace(location.pathname), 200);
}

// ---- drawing the booth ----

const PROBLEMS = {
  denied: ['Your browser is blocking the camera', 'Tap the icon next to the web address, set Camera to Allow, then try again. On a phone, also check that your browser is allowed to use the camera in the phone’s settings.'],
  missing: ['No camera found', 'Plug one in and try again, or open this same page on a phone.'],
  busy: ['Something else is using your camera', 'Close any video call or camera app that has it open, then try again.'],
  stopped: ['Your camera stopped', 'It may have been unplugged or switched off. Turn it back on, then try again.'],
  unsupported: ['This browser can’t open the camera', 'If you came here from a link inside Messenger, Instagram or another app, copy the link and open it in Chrome or Safari.'],
  insecure: ['The camera needs a secure page', 'Browsers only allow the camera on addresses that start with https.'],
  unknown: ['The camera didn’t start', 'Try again. If it keeps happening, reload the page or try another browser.'],
};

function panelView() {
  const them = partnerName();
  const Them = partnerName('Your partner');
  const s = S.linkState;
  if (S.cam === 'asking') {
    return { title: 'Can the booth use your camera?', text: 'Your browser is asking. Choose Allow, and only the person you invite will see you.' };
  }
  if (S.cam === 'problem') {
    const [title, text] = PROBLEMS[S.problem] || PROBLEMS.unknown;
    const fixable = !['unsupported', 'insecure'].includes(S.problem);
    return { title, text, action: fixable && ['Try again', () => startCamera()], copy: ['unsupported', 'missing'].includes(S.problem) };
  }
  if (shoot) return { panel: 'shoot' };
  if (developing) return { title: 'Developing your photos', text: 'Swapping the last shots between your two screens.' };
  if (s === 'full') return { title: 'This booth is full', text: 'Two people are already inside. If one of them should be you, ask for a new link.', action: ['Open my own booth', leave] };
  if (s === 'offline') return { title: 'Can’t reach the connection service', text: 'Check your internet. The booth keeps trying by itself.' };
  if (here()) return { panel: 'ready' };
  if (s === 'blocked') {
    return {
      title: 'Your networks won’t connect',
      text: 'You found each other, but one of you may be on a strict network, like work, school or some mobile data. Try switching between Wi-Fi and mobile data, then reload the page. The booth keeps trying.',
      copy: S.role === 'host',
    };
  }

  if (S.role === 'host') {
    if (s === 'waiting') return { panel: 'invite', title: 'Send this link to your person', text: 'Keep this page open. The curtain opens when they step in.' };
    if (s === 'lost') return { panel: 'invite', title: `${Them} got disconnected`, text: 'Hold on, they can step back in with the same link. Nothing you’ve taken is lost.' };
    if (s === 'taken') return { title: 'Getting your booth back', text: 'If it’s open in another tab, close that one.' };
    if (s === 'connected') return { title: 'Someone’s stepping in', text: 'Opening the curtain.' };
    return { title: 'Opening your booth', text: 'This takes a second or two.' };
  }
  if (s === 'missing') return { title: 'Nobody’s in this booth yet', text: 'Ask your person to open it on their side and keep the page open. You’ll be let in automatically.' };
  if (s === 'lost') return { title: `Lost the connection to ${them}`, text: 'Trying to step back in. Nothing you’ve taken is lost.' };
  return { title: 'Stepping into the booth', text: 'Finding your person.' };
}

function paintSlots(nowIndex = -1) {
  $$('#slots li').forEach((li, i) => {
    li.classList.toggle('now', i === nowIndex);
    const shot = S.shots[i];
    const id = shot ? String(shot.id) : '';
    if (li.dataset.shot === id) return;
    li.dataset.shot = id;
    li.replaceChildren(shot ? drawCell(shot, { filter: 'colour', mirror: true }, 300, 200) : String(i + 1));
  });
}

function paint() {
  if (S.screen === 'home') return;
  if (S.screen === 'finish') paintFinish();
  const mine = half(S.role);
  const theirs = half(other(S.role));
  const met = here();
  mine.classList.toggle('open', S.cam === 'on');
  theirs.classList.toggle('open', met && theirVideo);
  $('.tag', mine).textContent = S.cam === 'on' ? 'You' : '';
  $('.tag', theirs).textContent = met
    ? S.linkState === 'shaky' ? `${partnerName('They')}: weak connection` : partnerName('Your partner')
    : '';
  $('#frame').classList.toggle('shooting', Boolean(shoot));
  $('#rec').hidden = !shoot?.rec;
  $('#switch-camera').disabled = Boolean(shoot);
  if (!shoot) paintSlots(S.retake?.[0]);

  const view = panelView();
  const which = view.panel || 'notice';
  for (const el of $$('[data-panel]')) el.hidden = el.dataset.panel !== which;

  if (which === 'notice') {
    $('#notice-title').textContent = view.title;
    $('#notice-text').textContent = view.text;
    const action = $('#notice-action');
    action.hidden = !view.action;
    if (view.action) [action.textContent, action.onclick] = view.action;
    $('#notice-copy').hidden = !view.copy;
  } else if (which === 'invite') {
    $('#invite-title').textContent = view.title;
    $('#invite-text').textContent = view.text;
    $('#invite-link').value = linkURL();
    $('#invite-code').textContent = prettyCode(S.code);
    $('#invite-share').hidden = !navigator.share;
  } else if (which === 'ready') {
    const left = todo().length;
    const them = partnerName('your partner');
    $('#ready-title').textContent = ready.me
      ? `Waiting for ${them} to press ready`
      : ready.them ? `${partnerName('Your partner')} is ready. Are you?`
      : S.retake ? `Take shot ${S.retake[0] + 1} again` : 'You’re both here';
    $('#ready-text').textContent = notice || (left === 1
      ? 'One shot. It starts when you’ve both pressed ready.'
      : `${left === 4 ? 'Four' : left} shots, a few seconds apart. It starts when you’ve both pressed ready.`);
    $('#ready').setAttribute('aria-pressed', ready.me);
    $('#ready').textContent = ready.me ? 'Not yet, wait' : 'I’m ready';
    $('#lamp-me').textContent = 'You';
    $('#lamp-me').classList.toggle('on', ready.me);
    $('#lamp-them').textContent = partnerName('Them');
    $('#lamp-them').classList.toggle('on', ready.them);
    $('#keep-old').hidden = !S.retake;
    $('#record').checked = recordOn;
  }
}

// ---- buttons ----

function readName() {
  S.me.name = $('#name').value.trim().slice(0, 20);
}

const invited = cleanCode(location.hash);
const before = store.get();

$('#enter-form').addEventListener('submit', (e) => {
  e.preventDefault();
  readName();
  wakeAudio();
  if (invited) enter('guest', invited);
  else enter('host', newCode());
});
$('#code-form').addEventListener('submit', (e) => {
  e.preventDefault();
  readName();
  const code = cleanCode($('#code').value);
  if (!code) {
    $('#code-error').textContent = 'That code doesn’t look right. It’s 8 letters and numbers, like K7M2 P9XQ.';
    return $('#code').focus();
  }
  wakeAudio();
  enter('guest', code);
});
$('#code').addEventListener('input', () => ($('#code-error').textContent = ''));
$('#own-booth').addEventListener('click', () => location.replace(location.pathname));
$('#invite-copy').addEventListener('click', (e) => copyLink(e.currentTarget));
$('#notice-copy').addEventListener('click', (e) => copyLink(e.currentTarget));
$('#invite-share').addEventListener('click', () =>
  navigator.share({ title: 'Same Frame', text: 'Come take a photobooth strip with me', url: linkURL() }).catch(() => {}));
$('#invite-link').addEventListener('focus', (e) => e.target.select());
$('#ready').addEventListener('click', () => {
  wakeAudio();
  setReady(!ready.me);
});
$('#record').addEventListener('change', (e) => {
  recordOn = e.target.checked;
  S.link?.send({ t: 'record', on: recordOn });
});
$('#keep-old').addEventListener('click', () => {
  S.link.send({ t: 'keep' });
  goFinish();
});
$('#switch-camera').addEventListener('click', switchCamera);
$('#sound').addEventListener('click', (e) => {
  soundOn = !soundOn;
  wakeAudio();
  e.currentTarget.textContent = soundOn ? 'Sound on' : 'Sound off';
  e.currentTarget.setAttribute('aria-pressed', soundOn);
});
$('#leave').addEventListener('click', leave);
$('#finish-leave').addEventListener('click', leave);
$('#again').addEventListener('click', async () => {
  if (await ask({
    title: 'Take four new photos?',
    text: `This clears the current photos and stickers for both of you. Save this one first if you want to keep it.`,
    yes: 'Clear and start again',
  })) newStrip();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopShoot('hidden');
  else if (S.screen !== 'home') stayAwake(true);
});
window.addEventListener('beforeunload', (e) => {
  if (!S.saved) e.preventDefault();
});
window.addEventListener('pagehide', () => S.link?.send({ t: 'bye' }));
window.addEventListener('hashchange', () => location.reload());

setupFinish({ startRetake });
$('#slots').append(...[1, 2, 3, 4].map((n) => {
  const li = document.createElement('li');
  li.textContent = n;
  li.dataset.shot = '';
  return li;
}));

if (invited && before?.code === invited) {
  // Reloaded in the middle of a booth: go straight back in.
  S.me.name = before.name || '';
  S.key = before.key;
  enter(before.role, invited);
} else if (invited) {
  $('#entry-title').textContent = 'You’re invited into the photobooth';
  $('#entry-text').textContent = 'Someone wants to take a photo strip with you. You’ll see each other, a countdown runs on both screens, and your photos land side by side on one strip.';
  $('#enter-button').textContent = 'Step inside';
  $('#code-form').hidden = true;
  $('#own-booth').hidden = false;
} else if (location.hash.length > 1) {
  $('#code-error').textContent = 'That link looks cut off. Ask for it again, or type the code here.';
  history.replaceState(null, '', location.pathname);
}

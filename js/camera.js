// Camera access and still capture.

export const SHOT_W = 720;
export const SHOT_H = 960;

export class CameraProblem extends Error {
  constructor(kind) {
    super(kind);
    this.kind = kind; // insecure | unsupported | denied | missing | busy | unknown
  }
}

const KINDS = {
  NotAllowedError: 'denied',
  SecurityError: 'denied',
  NotFoundError: 'missing',
  DevicesNotFoundError: 'missing',
  NotReadableError: 'busy',
  TrackStartError: 'busy',
  AbortError: 'busy',
};

export async function openCamera(deviceId) {
  if (!window.isSecureContext) throw new CameraProblem('insecure');
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    throw new CameraProblem('unsupported');
  }
  const which = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' };
  const size = { width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...which, ...size } });
  } catch (err) {
    if (err.name === 'OverconstrainedError') {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } catch (again) {
        throw new CameraProblem(KINDS[again.name] || 'unknown');
      }
    }
    throw new CameraProblem(KINDS[err.name] || 'unknown');
  }
}

export async function listCameras() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'videoinput' && d.deviceId);
  } catch {
    return [];
  }
}

// Takes the middle 3:4 slice of the camera, the same slice the booth shows.
export async function capture(video) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error('camera not running');
  const w = Math.min(vw, (vh * SHOT_W) / SHOT_H);
  const h = Math.min(vh, (vw * SHOT_H) / SHOT_W);
  const canvas = document.createElement('canvas');
  canvas.width = SHOT_W;
  canvas.height = SHOT_H;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, SHOT_W, SHOT_H);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
  if (!blob) throw new Error('could not save the frame');
  return blob.arrayBuffer();
}

export async function toImage(buffer) {
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([buffer], { type: 'image/jpeg' }));
  await img.decode();
  return img;
}

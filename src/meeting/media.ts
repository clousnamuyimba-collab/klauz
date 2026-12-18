// Local camera/mic handling with "placeholder" tracks, so we can always swap
// a real device in or out with replaceTrack (camera light really turns off).

let audioCtx: AudioContext | null = null;
export function getAudioContext(): AudioContext {
  if (!audioCtx) audioCtx = new AudioContext();
  if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => {});
  return audioCtx;
}

export function blackVideoTrack(width = 640, height = 360): MediaStreamTrack {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, width, height);
  const stream = c.captureStream(1);
  const track = stream.getVideoTracks()[0];
  // keep a frame flowing so remote decoders stay happy
  const t = setInterval(() => {
    if (track.readyState === "ended") return clearInterval(t);
    g.fillRect(0, 0, 1, 1);
  }, 1000);
  return track;
}

export function silentAudioTrack(): MediaStreamTrack {
  const ctx = getAudioContext();
  const dest = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain).connect(dest);
  osc.start();
  return dest.stream.getAudioTracks()[0];
}

export function videoConstraints(lowBandwidth: boolean, deviceId?: string): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    width: { ideal: lowBandwidth ? 480 : 1280 },
    height: { ideal: lowBandwidth ? 270 : 720 },
    frameRate: { ideal: lowBandwidth ? 15 : 24, max: 30 },
  };
}

export const audioConstraints = (deviceId?: string, original = false): MediaTrackConstraints => ({
  ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  echoCancellation: !original,
  noiseSuppression: !original,
  autoGainControl: !original,
});

export async function getCamera(lowBandwidth: boolean, deviceId?: string) {
  const s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(lowBandwidth, deviceId) });
  return s.getVideoTracks()[0];
}

export async function getMic(deviceId?: string, original = false) {
  const s = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(deviceId, original) });
  return s.getAudioTracks()[0];
}

export async function listDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return {
      cams: all.filter((d) => d.kind === "videoinput"),
      mics: all.filter((d) => d.kind === "audioinput"),
      speakers: all.filter((d) => d.kind === "audiooutput"),
    };
  } catch {
    return { cams: [], mics: [], speakers: [] };
  }
}

/** Live 0..1 loudness meter for a stream's audio. */
export function makeLevelMeter(stream: MediaStream): { level: () => number; stop: () => void } {
  if (!stream.getAudioTracks().length) return { level: () => 0, stop: () => {} };
  const ctx = getAudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  return {
    level: () => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(sum / buf.length) * 4);
    },
    stop: () => {
      try {
        src.disconnect();
      } catch {
        /* already gone */
      }
    },
  };
}

// Records the meeting in the browser: a composed video of everyone (screen
// share large, cameras in a strip) plus all voices mixed together.
// The file is saved to this device when recording stops. Nothing is uploaded.

import { getAudioContext } from "./media";

export type RecSource = { key: string; label: string; stream: MediaStream | null; kind: "cam" | "screen" | "audio"; camOn: boolean; color: string };

export function pickMime(): string {
  const options = [
    "video/mp4;codecs=avc1,mp4a",
    "video/mp4;codecs=avc1,opus",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

export class MeetingRecorder {
  private canvas = document.createElement("canvas");
  private g = this.canvas.getContext("2d")!;
  private videos = new Map<string, HTMLVideoElement>();
  private audioNodes = new Map<string, MediaStreamAudioSourceNode>();
  private dest = getAudioContext().createMediaStreamDestination();
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  startedAt = 0;
  mime = pickMime();

  constructor(private getSources: () => RecSource[], private title: string) {
    this.canvas.width = 1280;
    this.canvas.height = 720;
  }

  static supported() {
    return typeof MediaRecorder !== "undefined" && !!pickMime() && "captureStream" in HTMLCanvasElement.prototype;
  }

  start() {
    const out = new MediaStream([...this.canvas.captureStream(24).getVideoTracks(), ...this.dest.stream.getAudioTracks()]);
    this.rec = new MediaRecorder(out, { mimeType: this.mime, videoBitsPerSecond: 2_500_000 });
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start(1000);
    this.startedAt = Date.now();
    this.timer = setInterval(() => this.draw(), 1000 / 24);
  }

  stop(): Promise<{ blob: Blob; ext: string }> {
    return new Promise((resolve) => {
      if (this.timer) clearInterval(this.timer);
      const done = () => {
        this.audioNodes.forEach((n) => n.disconnect());
        this.videos.forEach((v) => (v.srcObject = null));
        const type = this.mime.split(";")[0] || "video/webm";
        resolve({ blob: new Blob(this.chunks, { type }), ext: type.includes("mp4") ? "mp4" : "webm" });
      };
      if (!this.rec || this.rec.state === "inactive") return done();
      this.rec.onstop = done;
      this.rec.stop();
    });
  }

  private videoFor(key: string, stream: MediaStream) {
    let v = this.videos.get(key);
    if (!v || v.srcObject !== stream) {
      v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.srcObject = stream;
      void v.play().catch(() => {});
      this.videos.set(key, v);
    }
    return v;
  }

  private syncAudio(sources: RecSource[]) {
    const ctx = getAudioContext();
    const want = new Map<string, MediaStream>();
    for (const s of sources) if (s.stream?.getAudioTracks().length) want.set(s.key + ":" + s.stream.id, s.stream);
    for (const [k, node] of this.audioNodes)
      if (!want.has(k)) {
        node.disconnect();
        this.audioNodes.delete(k);
      }
    for (const [k, stream] of want)
      if (!this.audioNodes.has(k)) {
        try {
          const n = ctx.createMediaStreamSource(stream);
          n.connect(this.dest);
          this.audioNodes.set(k, n);
        } catch {
          /* stream without live audio */
        }
      }
  }

  private draw() {
    const sources = this.getSources();
    this.syncAudio(sources);
    const g = this.g;
    const W = 1280;
    const H = 720;
    g.fillStyle = "#0b1020";
    g.fillRect(0, 0, W, H);
    const screen = sources.find((s) => s.kind === "screen" && s.stream);
    const cams = sources.filter((s) => s.kind === "cam").slice(0, 25);
    if (screen) {
      const stripW = cams.length ? 240 : 0;
      this.tile(screen, 0, 0, W - stripW, H, true);
      const h = Math.min(135, H / Math.max(1, cams.length));
      cams.slice(0, 5).forEach((c, i) => this.tile(c, W - stripW, i * h, stripW, h, false));
    } else {
      const n = Math.max(1, cams.length);
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const w = W / cols;
      const h = H / rows;
      cams.forEach((c, i) => this.tile(c, (i % cols) * w, Math.floor(i / cols) * h, w, h, false));
    }
    // title + time
    g.fillStyle = "rgba(0,0,0,.45)";
    g.fillRect(0, 0, W, 30);
    g.fillStyle = "#fff";
    g.font = "15px system-ui, sans-serif";
    g.fillText(`● REC  ${this.title}`, 12, 20);
    const s = Math.floor((Date.now() - this.startedAt) / 1000);
    g.fillText(`${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, W - 60, 20);
  }

  private tile(s: RecSource, x: number, y: number, w: number, h: number, contain: boolean) {
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(x + 2, y + 2, w - 4, h - 4);
    g.clip();
    g.fillStyle = "#1e293b";
    g.fillRect(x, y, w, h);
    const showVideo = s.stream && (s.kind === "screen" || s.camOn);
    if (showVideo) {
      const v = this.videoFor(s.key, s.stream!);
      const vw = v.videoWidth || 16;
      const vh = v.videoHeight || 9;
      const scale = contain ? Math.min(w / vw, h / vh) : Math.max(w / vw, h / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      try {
        g.drawImage(v, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      } catch {
        /* not ready yet */
      }
    } else {
      const r = Math.min(w, h) / 5;
      g.fillStyle = s.color;
      g.beginPath();
      g.arc(x + w / 2, y + h / 2, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#fff";
      g.font = `600 ${Math.round(r)}px system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(initials(s.label), x + w / 2, y + h / 2);
      g.textAlign = "start";
      g.textBaseline = "alphabetic";
    }
    if (s.kind === "cam") {
      g.fillStyle = "rgba(0,0,0,.55)";
      g.font = "13px system-ui, sans-serif";
      const tw = g.measureText(s.label).width;
      g.fillRect(x + 8, y + h - 28, tw + 14, 20);
      g.fillStyle = "#fff";
      g.fillText(s.label, x + 15, y + h - 14);
    }
    g.restore();
  }
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "?";

function pickAudioMime(): string {
  const options = ["audio/mp4;codecs=mp4a", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
}

/**
 * Records each person's voice into its own audio file, so one noisy speaker can be
 * cleaned up on their own in an editor. Every file starts at the same moment as the
 * main recording; people who join later get silence up to their first words.
 */
export class TrackRecorder {
  private tracks = new Map<string, { label: string; rec: MediaRecorder; chunks: Blob[]; dest: MediaStreamAudioDestinationNode; src: MediaStreamAudioSourceNode | null; streamId: string }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private mime = pickAudioMime();
  private silence: ConstantSourceNode | null = null;

  constructor(private getSources: () => RecSource[]) {}

  static supported() {
    return typeof MediaRecorder !== "undefined" && !!pickAudioMime();
  }

  start() {
    const ctx = getAudioContext();
    this.silence = ctx.createConstantSource();
    this.silence.offset.value = 0;
    this.silence.start();
    this.sync();
    this.timer = setInterval(() => this.sync(), 1000);
  }

  private personKey(s: RecSource) {
    return s.key.replace(/:(cam|audio)$/, "");
  }

  private sync() {
    const ctx = getAudioContext();
    for (const s of this.getSources()) {
      if (s.kind === "screen") continue;
      const key = this.personKey(s);
      let t = this.tracks.get(key);
      if (!t) {
        const dest = ctx.createMediaStreamDestination();
        this.silence?.connect(dest); // keeps the file running even while they're quiet
        const rec = new MediaRecorder(dest.stream, { mimeType: this.mime });
        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.start(1000);
        t = { label: s.label, rec, chunks, dest, src: null, streamId: "" };
        this.tracks.set(key, t);
      }
      const stream = s.stream;
      if (stream?.getAudioTracks().length && stream.id !== t.streamId) {
        t.src?.disconnect();
        try {
          t.src = ctx.createMediaStreamSource(stream);
          t.src.connect(t.dest);
          t.streamId = stream.id;
        } catch {
          /* no live audio yet */
        }
      }
    }
  }

  stop(): Promise<{ label: string; blob: Blob; ext: string }[]> {
    if (this.timer) clearInterval(this.timer);
    const type = this.mime.split(";")[0] || "audio/webm";
    const ext = type.includes("mp4") ? "m4a" : "webm";
    const all = [...this.tracks.values()].map(
      (t) =>
        new Promise<{ label: string; blob: Blob; ext: string }>((resolve) => {
          const done = () => {
            t.src?.disconnect();
            resolve({ label: t.label, blob: new Blob(t.chunks, { type }), ext });
          };
          if (t.rec.state === "inactive") return done();
          t.rec.onstop = done;
          t.rec.stop();
        }),
    );
    return Promise.all(all).finally(() => this.silence?.stop());
  }
}

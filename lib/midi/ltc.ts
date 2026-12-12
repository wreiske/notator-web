import type { LtcReading, RefTrackData } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";

export interface Stripe {
  code: number;
  rate: number;
  first: number;
  frames: number;
  samples: number;
}

export function planStripe(
  doc: SonDocument,
  ref: RefTrackData,
  rate: number,
  roll: number,
): Stripe {
  const code = ref.header.fpsCode;
  const start = ref.events[0]?.smpteSubframes;
  const end = ref.events.at(-1)?.smpteSubframes;
  const day = [24 * 86400, 25 * 86400, 17982 * 144, 30 * 86400][code];
  if (
    !day ||
    start == null ||
    end == null ||
    start < 0 ||
    end <= start ||
    end >= day * 80 ||
    !Number.isInteger(roll) ||
    roll < 0 ||
    roll > 600 ||
    ![44100, 48000, 96000].includes(rate)
  ) {
    throw Error("Use a reference within a single timecode day.");
  }
  // Start on a physical frame, including at a skipped drop-frame minute.
  const pad = Math.ceil(
    roll * (code === 2 ? 30000 / 1001 : [24, 25, 30, 30][code]),
  );
  const first = (day + Math.floor(start / 80) - pad) % day;
  const frames = Math.ceil(end / 80) - Math.floor(start / 80) + pad * 2 + 1;
  const samples = doc.ltcSamples(code, frames, rate);
  if (
    !Number.isSafeInteger(samples) ||
    samples < 1 ||
    samples * 2 > 0xffffffff - 36
  )
    throw Error(
      "This stripe exceeds the WAV size limit. Shorten the reference or lower the sample rate.",
    );
  return { code, first, frames, rate, samples };
}

export function waveHeader({ samples, rate }: Stripe): ArrayBuffer {
  const header = new ArrayBuffer(44);
  const w = new DataView(header);
  w.setUint32(0, 0x52494646); // RIFF
  w.setUint32(4, 36 + samples * 2, true);
  w.setUint32(8, 0x57415645); // WAVE
  w.setUint32(12, 0x666d7420); // fmt
  w.setUint32(16, 16, true);
  w.setUint16(20, 1, true);
  w.setUint16(22, 1, true);
  w.setUint32(24, rate, true);
  w.setUint32(28, rate * 2, true);
  w.setUint16(32, 2, true);
  w.setUint16(34, 16, true);
  w.setUint32(36, 0x64617461); // data
  w.setUint32(40, samples * 2, true);
  return header;
}

export async function writeStripe(
  doc: SonDocument,
  stripe: Stripe,
  signal: AbortSignal,
  write: (data: ArrayBuffer) => void | Promise<void>,
  progress: (done: number) => void,
) {
  const { code, first, rate, samples } = stripe;
  signal.throwIfAborted();
  await write(waveHeader(stripe));
  let last = performance.now();
  for (let i = 0; i < samples;) {
    signal.throwIfAborted();
    const part = doc.ltcPcm(
      code,
      first,
      rate,
      i,
      Math.min(rate * 2, samples - i),
    );
    await write(part.buffer);
    i += part.length;
    if (performance.now() - last >= 25 || i === samples) {
      progress(i / samples);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      last = performance.now();
    }
  }
  signal.throwIfAborted();
}

interface WritableFile {
  write(chunk: ArrayBuffer): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export async function saveStripe(
  doc: SonDocument,
  stripe: Stripe,
  name: string,
  signal: AbortSignal,
  progress: (done: number) => void,
) {
  const suggestedName =
    (name.replace(/[^\w -]/g, "").trim() || "Notator") +
    "-LTC-" +
    doc.formatTimecode(stripe.code, stripe.first * 80).replace(/[:;]/g, "-") +
    ".wav";
  const api = window as Window & {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<{ createWritable: () => Promise<WritableFile> }>;
  };
  if (api.showSaveFilePicker) {
    const handle = await api.showSaveFilePicker({
      suggestedName,
      types: [
        { description: "Timecode WAV", accept: { "audio/wav": [".wav"] } },
      ],
    });
    signal.throwIfAborted();
    const stream = await handle.createWritable();
    try {
      await writeStripe(doc, stripe, signal, (b) => stream.write(b), progress);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  } else {
    if (stripe.samples * 2 > 512 * 1024 ** 2)
      throw Error(
        "This browser needs a shorter stripe. Use a browser with direct file saving to stream long tapes.",
      );
    const parts: BlobPart[] = [];
    await writeStripe(
      doc,
      stripe,
      signal,
      (b) => {
        parts.push(b);
      },
      progress,
    );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(parts, { type: "audio/wav" }));
    link.download = suggestedName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
}

export interface TapeStatus {
  phase: "off" | "opening" | "listening";
  trigger?: boolean;
  threshold?: number;
  device?: string;
  input?: number;
  peak?: number;
  message?: string;
  position?: string;
  speed?: number;
}

interface Session {
  ctx?: AudioContext;
  stream?: MediaStream;
  source?: MediaStreamAudioSourceNode;
  node?: AudioWorkletNode;
  doc: SonDocument;
  release: () => void;
}

interface Edges {
  edges: Uint32Array;
  channels: number;
  peak: number;
}

/** A listener is scoped to a single open document and an explicit user gesture.
 * Never send samples to the output, recorder, file, server, or collaboration room. */
export class TapeInput {
  private value: TapeStatus = { phase: "off" };
  private listeners = new Set<() => void>();
  private session?: Session;
  public get = () => this.value;
  public active = () => !!this.session;
  public subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(value: TapeStatus) {
    this.value = value;
    this.listeners.forEach((fn) => fn());
  }
  public owns(doc: SonDocument | null) {
    return this.session?.doc === doc;
  }
  public stop = (message?: string) => {
    const s = this.session;
    this.session = undefined;
    if (s) {
      if (s.node) {
        s.node.port.onmessage = null;
        s.node.port.close();
        s.node.disconnect();
      }
      s.source?.disconnect();
      s.stream?.getTracks().forEach((t) => t.stop());
      if (s.ctx) void s.ctx.close().catch(() => {});
      s.release();
    }
    this.update({ phase: "off", message });
  };

  public listeningToTape = () => this.active() && !this.value.trigger;

  public setSensitivity(db: number) {
    if (!this.value.trigger || !Number.isFinite(db)) return;
    this.session?.node?.port.postMessage(10 ** (db / 20));
    this.update({ ...this.value, threshold: db });
  }

  public listen(
    doc: SonDocument,
    device: string,
    channel: number,
    current: () => boolean,
    onPacket: (reading: LtcReading, timestamp: number) => void,
    release: () => void,
  ) {
    return this.open(doc, device, channel, current, release, { onPacket });
  }
  public triggers(
    doc: SonDocument,
    device: string,
    channel: number,
    current: () => boolean,
    threshold: number,
    onHit: (time: number, action: number) => void,
  ) {
    return this.open(doc, device, channel, current, () => {}, {
      threshold,
      onHit,
    });
  }
  private async open(
    doc: SonDocument,
    device: string,
    channel: number,
    current: () => boolean,
    release: () => void,
    sourceMode:
      | { onPacket: (reading: LtcReading, timestamp: number) => void }
      | { threshold: number; onHit: (time: number, action: number) => void },
  ) {
    const trigger = "onHit" in sourceMode;
    if (this.session || !current()) return;
    const s: Session = { doc, release };
    this.session = s;
    this.update({
      phase: "opening",
      input: channel,
      device,
      trigger,
      threshold: trigger ? sourceMode.threshold : undefined,
    });
    const valid = () => {
      if (this.session !== s) return false;
      if (current()) return true;
      this.stop();
      return false;
    };
    const fail = (message: string) => {
      if (this.session === s) this.stop(message);
    };
    try {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof AudioWorkletNode === "undefined"
      )
        throw Error(
          "Use a browser with audio input and AudioWorklet support over HTTPS.",
        );
      if (trigger) doc.resetAudioTrigger();
      else {
        doc.clearLtc();
        doc.clearMtc();
      }
      const ctx = (s.ctx = new AudioContext({ latencyHint: "interactive" }));
      if (
        !ctx.audioWorklet ||
        ctx.sampleRate < 16000 ||
        ctx.sampleRate > 192000
      )
        throw Error("Choose an audio device running at 16 to 192 kHz.");
      const mic = navigator.mediaDevices
        .getUserMedia({
          audio: {
            ...(device ? { deviceId: { exact: device } } : {}),
            autoGainControl: false,
            noiseSuppression: false,
            echoCancellation: false,
            channelCount: { ideal: 2 },
          },
        })
        .then((stream) => {
          if (!valid()) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          s.stream = stream;
          for (const t of stream.getAudioTracks())
            t.onended = () => fail("Audio input disconnected.");
        });
      await Promise.all([
        mic,
        ctx.resume(),
        ctx.audioWorklet.addModule("/ltc-edges.js"),
      ]);
      if (!valid() || !s.stream) return;
      const source = (s.source = ctx.createMediaStreamSource(s.stream));
      const node = (s.node = new AudioWorkletNode(ctx, "ltc-edges", {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        processorOptions: {
          channel,
          trigger: trigger
            ? 10 ** ((this.value.threshold ?? -18) / 20)
            : undefined,
        },
      }));
      node.onprocessorerror = () =>
        fail("Audio input stopped. Reconnect the device.");
      let seen = -Infinity,
        last = -Infinity,
        peak = 0;
      let latest: LtcReading | undefined;
      let hits = 0;
      node.port.onmessage = ({ data }: MessageEvent<Edges>) => {
        if (!valid()) return;
        const now = performance.now();
        if (data.channels && data.channels <= channel)
          return fail("Mono audio input. Choose Left / mono.");
        const sr = ctx.sampleRate;
        const present = Math.round(ctx.currentTime * sr);
        peak = Math.max(peak, data.peak);
        try {
          const timestamp = (edge: number) => {
            const lag = (present - edge) >>> 0;
            // Discard stale worklet messages after a suspended tab.
            if (lag > sr * 0.18 && lag < 0xffffffff - sr * 0.01) return;
            return now - (lag > sr ? 0 : (lag * 1000) / sr);
          };
          if (trigger) {
            for (const edge of data.edges) {
              const time = timestamp(edge);
              if (time == null) continue;
              const action = doc.audioTrigger(time);
              if (!action) continue;
              hits++;
              sourceMode.onHit(time, action);
            }
          } else
            for (const packet of doc.readLtcEdges(data.edges, sr)) {
              const time = timestamp(packet.edge);
              if (time == null) continue;
              seen = now;
              latest = packet;
              sourceMode.onPacket(packet, time);
            }
          if (now - last >= 100) {
            last = now;
            const hit = now - seen < 180 ? latest : undefined;
            this.update({
              ...this.value,
              peak,
              position: trigger
                ? hits + " hit" + (hits === 1 ? "" : "s")
                : hit
                  ? doc.formatTimecode(hit.fpsCode, hit.frame * 80)
                  : undefined,
              speed: hit ? hit.speed * hit.direction : undefined,
              message:
                hit?.issue === "range" ? "Outside this reference" : undefined,
            });
            peak = 0;
          }
        } catch {
          fail("Audio input interrupted.");
        }
      };
      source.connect(node);
      this.update({
        ...this.value,
        phase: "listening",
        input: channel,
        device: s.stream.getAudioTracks()[0]?.label || "System input",
      });
    } catch (e) {
      fail(
        e instanceof Error
          ? e.message
          : "Cannot open the selected audio input.",
      );
    }
  }
}

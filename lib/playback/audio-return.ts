export interface AudioReturn {
  readings: (number | null)[];
  sampleRate: number;
  median?: number;
  spread?: number;
}

export function summarizeReturn(
  readings: (number | null)[],
  sampleRate: number,
): AudioReturn {
  const valid = readings
    .filter(
      (d): d is number => d !== null && Number.isFinite(d) && d >= 0 && d < 800,
    )
    .sort((a, b) => a - b);
  const result: AudioReturn = { readings, sampleRate };
  const n = valid.length;
  if (n >= 3) {
    result.spread = valid[n - 1] - valid[0];
    if (result.spread <= 10) {
      result.median =
        (valid[Math.floor(n / 2)] + valid[Math.floor((n - 1) / 2)]) / 2;
    }
  }
  return result;
}

/** An explicit user gesture opens a disposable context on the default
 * devices. Cancelling must release even a late permission grant. */
export async function measureReturn(signal: AbortSignal): Promise<AudioReturn> {
  if (signal.aborted || document.hidden) throw Error("Test cancelled.");
  if (
    typeof AudioContext === "undefined" ||
    typeof AudioWorkletNode === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    throw Error(
      "Audio input and worklets require a supported browser on a secure page.",
    );
  }
  const ctx = new AudioContext();
  let stream: MediaStream | undefined;
  let node: AudioWorkletNode | undefined;
  let input: MediaStreamAudioSourceNode | undefined;
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());
  let fail: (reason: Error) => void;
  const abort = () => fail(Error("Test cancelled."));
  const hidden = () => {
    if (document.hidden) abort();
  };
  const ended = () =>
    fail(
      Error("The audio input disconnected. Check your device and try again."),
    );
  try {
    if (
      !ctx.audioWorklet ||
      ctx.sampleRate < 16000 ||
      ctx.sampleRate > 192000
    ) {
      throw Error(
        "Choose an audio device running at 16 to 192 kHz with worklet support.",
      );
    }
    return await new Promise<AudioReturn>((resolve, reject) => {
      fail = reject;
      timer = setTimeout(
        () =>
          reject(
            Error("No audio input. Check microphone access and try again."),
          ),
        45000,
      );
      signal.addEventListener("abort", abort);
      document.addEventListener("visibilitychange", hidden);
      window.addEventListener("pagehide", abort);
      const mic = navigator.mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: false,
            autoGainControl: false,
            noiseSuppression: false,
            channelCount: { ideal: 1 },
          },
        })
        .then((s) => {
          if (finished || signal.aborted) return stop(s);
          stream = s;
          for (const t of s.getAudioTracks()) {
            if (t.readyState === "ended") return ended();
            t.addEventListener("ended", ended);
          }
        });
      Promise.all([
        mic,
        ctx.resume(),
        ctx.audioWorklet.addModule("/studio-return.js"),
      ])
        .then(() => {
          if (finished || signal.aborted || !stream || document.hidden)
            return abort();
          clearTimeout(timer);
          timer = setTimeout(
            () =>
              reject(
                Error(
                  "Audio processing stalled. Keep the tab active and try again.",
                ),
              ),
            8000,
          );
          input = ctx.createMediaStreamSource(stream);
          node = new AudioWorkletNode(ctx, "studio-return", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
            channelCount: 1,
            channelCountMode: "explicit",
          });
          node.onprocessorerror = () =>
            reject(Error("Audio processing stopped. Try again."));
          node.port.onmessage = ({ data }) => {
            if (!Array.isArray(data) || data.length !== 4)
              return reject(Error("Audio interrupted. Try again."));
            resolve(summarizeReturn(data, ctx.sampleRate));
          };
          input.connect(node);
          node.connect(ctx.destination);
        })
        .catch(reject);
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotAllowedError") {
      throw Error(
        "Microphone access was blocked. Allow it for this site to run the test.",
      );
    }
    throw e;
  } finally {
    finished = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", abort);
    if (stream) {
      for (const t of stream.getAudioTracks())
        t.removeEventListener("ended", ended);
      stop(stream);
    }
    input?.disconnect();
    node?.disconnect();
    node?.port.close();
    void ctx.close().catch(() => {});
  }
}

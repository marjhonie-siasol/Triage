import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { SessionData } from "../types/session";

interface StartedRecording {
  id: string;
  videoPath: string;
}

export interface RecordingHandlers {
  /** The video was written to disk and its session saved. */
  onSaved: (session: SessionData) => void;
  /** Something went wrong (the recording may still have been saved). */
  onError: (message: string) => void;
  /** Always called exactly once when the recording is over, after onSaved/onError. */
  onEnded: () => void;
}

export interface ActiveRecorder {
  sessionId: string;
  startedAt: number;
  /** Stops and saves. Safe to call any number of times from any source. */
  stop: () => Promise<void>;
}

export interface RecordingStatus {
  elapsedMs: number;
}

const RECORDER_STOP_TIMEOUT_MS = 5000;
const THUMBNAIL_TIMEOUT_MS = 3000;

function pickMimeType(): string {
  const candidates = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

/** Resolves with `fallback` if `promise` has not settled within `ms`. Never rejects. */
function settleWithin<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      () => {
        window.clearTimeout(timer);
        resolve(fallback);
      }
    );
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function captureThumbnail(stream: MediaStream): Promise<string | null> {
  const video = document.createElement("video");
  try {
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    const w = Math.min(480, video.videoWidth || 480);
    const h = Math.round(w * ((video.videoHeight || 270) / (video.videoWidth || 480)));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  } finally {
    video.pause();
    video.srcObject = null;
  }
}

export async function beginScreenRecording(handlers: RecordingHandlers): Promise<ActiveRecorder> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 30 } },
    audio: false,
  });
  const stopTracks = () => stream.getTracks().forEach((t) => t.stop());

  let started: StartedRecording;
  try {
    started = await invoke<StartedRecording>("start_session_recording");
  } catch (err) {
    stopTracks();
    throw err;
  }

  // Grab the thumbnail while the main window is still visible; bounded so Stop can't hang on it.
  const thumbPromise = settleWithin(captureThumbnail(stream), THUMBNAIL_TIMEOUT_MS, null);

  const mimeType = pickMimeType();
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 })
    : new MediaRecorder(stream);

  const startedAt = Date.now();
  let writeChain: Promise<void> = Promise.resolve();
  let failure: string | null = null;
  let stopPromise: Promise<void> | null = null;
  let unlistenStop: UnlistenFn | null = null;
  let tickTimer: number | null = null;

  // Chunks are written strictly in order. If one fails, later chunks are skipped and the
  // recording stops, so the file on disk is never silently corrupted mid-stream.
  recorder.ondataavailable = (event) => {
    if (!event.data || event.data.size === 0) return;
    const blob = event.data;
    writeChain = writeChain
      .then(async () => {
        if (failure) return;
        const chunkBase64 = await blobToBase64(blob);
        await invoke("append_recording_chunk", { sessionId: started.id, chunkBase64 });
      })
      .catch((err) => {
        if (!failure) {
          failure = `Recording stopped early: could not write the video to disk (${String(err)}).`;
          void stop();
        }
      });
  };

  recorder.onerror = () => {
    if (!failure) failure = "Recording stopped early: the screen recorder reported an error.";
    void stop();
  };

  const stop = (): Promise<void> => {
    if (stopPromise) return stopPromise;

    stopPromise = (async () => {
      if (tickTimer !== null) window.clearInterval(tickTimer);
      unlistenStop?.();
      const durationMs = Math.max(500, Date.now() - startedAt);

      // recorder.stop() flushes a final dataavailable event before "stop" fires.
      await settleWithin(
        new Promise<void>((resolve) => {
          if (recorder.state === "inactive") {
            resolve();
            return;
          }
          recorder.addEventListener("stop", () => resolve(), { once: true });
          try {
            recorder.stop();
          } catch {
            resolve();
          }
        }),
        RECORDER_STOP_TIMEOUT_MS,
        undefined
      );
      stopTracks();

      // Take the border strips and pill down right away, then finish writing.
      await invoke("stop_recording_overlays").catch(() => {});
      await writeChain;

      const thumbBase64 = await thumbPromise;
      return invoke<SessionData>("finish_session_recording", {
        sessionId: started.id,
        durationMs,
        thumbBase64,
      });
    })()
      .then(
        (session) => {
          if (failure) handlers.onError(failure);
          handlers.onSaved(session);
        },
        async (err) => {
          stopTracks();
          await invoke("stop_recording_overlays").catch(() => {});
          handlers.onError(`Recording could not be saved: ${String(err)}`);
        }
      )
      .finally(() => handlers.onEnded());

    return stopPromise;
  };

  // Stop cleanly if the captured window closes or the OS ends the capture.
  stream.getVideoTracks()[0]?.addEventListener("ended", () => void stop());

  unlistenStop = await listen("triage://stop-recording", () => void stop());

  recorder.start(1000);

  try {
    await invoke("start_recording_overlays");
  } catch (err) {
    // Keep recording: the main window stays open with its own Stop button.
    handlers.onError(`Recording border could not be shown (${String(err)}). Recording continues; stop it here.`);
  }

  tickTimer = window.setInterval(() => {
    void emit<RecordingStatus>("triage://recording-status", { elapsedMs: Date.now() - startedAt });
  }, 1000);

  return { sessionId: started.id, startedAt, stop };
}

import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { SessionData } from "../types/session.ts";
import { getResolutionSpec, type RecordingResolution } from "./settings.ts";

interface StartedRecording {
  id: string;
  videoPath: string;
}

export interface RecordingHandlers {
  /** Target recording resolution preset (defaults to "1080p"). */
  resolution?: RecordingResolution;
  /** Called immediately once MediaRecorder starts, before overlays finish initializing. */
  onStarted?: (recorder: ActiveRecorder) => void;
  /** Called whenever live bytes written to disk changes (starting at 0). */
  onBytesWritten?: (bytesWritten: number) => void;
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
  bytesWritten: number;
  resolution?: RecordingResolution;
  frameRate?: number;
  /** False when the recording has stopped so a persistent pill resets cleanly. */
  active?: boolean;
}

const RECORDER_STOP_TIMEOUT_MS = 5000;
const THUMBNAIL_TIMEOUT_MS = 3000;

export interface RecordingFormat {
  mimeType: string;
  extension: "mp4" | "webm";
}

const VIDEO_ONLY_FORMAT_CANDIDATES: readonly RecordingFormat[] = [
  { mimeType: "video/mp4;codecs=avc1.42E01E", extension: "mp4" },
  { mimeType: "video/mp4;codecs=avc1", extension: "mp4" },
  { mimeType: "video/mp4", extension: "mp4" },
  { mimeType: "video/webm;codecs=vp9", extension: "webm" },
  { mimeType: "video/webm;codecs=vp8", extension: "webm" },
  { mimeType: "video/webm", extension: "webm" },
];

const AUDIO_VIDEO_FORMAT_CANDIDATES: readonly RecordingFormat[] = [
  { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", extension: "mp4" },
  { mimeType: "video/mp4;codecs=avc1,mp4a.40.2", extension: "mp4" },
  { mimeType: "video/mp4", extension: "mp4" },
  { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
  { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
  { mimeType: "video/webm", extension: "webm" },
];

function defaultIsTypeSupported(type: string): boolean {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof MediaRecorder.isTypeSupported === "function" &&
    MediaRecorder.isTypeSupported(type)
  );
}

export function pickRecordingFormat(
  hasAudio = false,
  isTypeSupported: (mimeType: string) => boolean = defaultIsTypeSupported
): RecordingFormat {
  const candidates = hasAudio ? AUDIO_VIDEO_FORMAT_CANDIDATES : VIDEO_ONLY_FORMAT_CANDIDATES;
  for (const candidate of candidates) {
    if (isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }
  return { mimeType: "", extension: "webm" };
}

export function buildDisplayMediaOptions(
  resolution: RecordingResolution = "1080p"
): DisplayMediaStreamOptions {
  const { width, height } = getResolutionSpec(resolution);
  // Capture display video plus optional system/computer audio only — never microphone input.
  return {
    video: {
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: 30, max: 30 },
    },
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    systemAudio: "include",
  } as DisplayMediaStreamOptions;
}

function buildRecorderOptions(
  mimeType: string,
  hasAudio: boolean,
  resolution: RecordingResolution = "1080p"
): MediaRecorderOptions {
  const { videoBitsPerSecond } = getResolutionSpec(resolution);
  const options: MediaRecorderOptions = {
    videoBitsPerSecond,
  };
  if (mimeType) {
    options.mimeType = mimeType;
  }
  if (hasAudio) {
    options.audioBitsPerSecond = 128_000;
  }
  return options;
}

export function createMediaRecorder(
  stream: MediaStream,
  hasAudio: boolean,
  isTypeSupported: (mimeType: string) => boolean = defaultIsTypeSupported,
  MediaRecorderCtor: typeof MediaRecorder = MediaRecorder,
  resolution: RecordingResolution = "1080p"
): { recorder: MediaRecorder; format: RecordingFormat } {
  const failedMimeTypes = new Set<string>();

  while (true) {
    const format = pickRecordingFormat(
      hasAudio,
      (type) => !failedMimeTypes.has(type) && isTypeSupported(type)
    );
    if (!format.mimeType) {
      break;
    }
    try {
      const recorder = new MediaRecorderCtor(
        stream,
        buildRecorderOptions(format.mimeType, hasAudio, resolution)
      );
      return { recorder, format };
    } catch {
      failedMimeTypes.add(format.mimeType);
    }
  }

  try {
    const recorder = new MediaRecorderCtor(
      stream,
      buildRecorderOptions("", hasAudio, resolution)
    );
    return { recorder, format: { mimeType: "", extension: "webm" } };
  } catch {
    const recorder = new MediaRecorderCtor(stream);
    return { recorder, format: { mimeType: "", extension: "webm" } };
  }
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
    video.playsInline = true;
    await video.play();
    if (video.readyState < 2) {
      await new Promise<void>((resolve) => {
        video.addEventListener("loadeddata", () => resolve(), { once: true });
      });
    }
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
  const resolution = getResolutionSpec(handlers.resolution).label;
  const displayOptions = buildDisplayMediaOptions(resolution);
  const stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);
  const stopTracks = () => stream.getTracks().forEach((t) => t.stop());

  const hasAudio = stream.getAudioTracks().length > 0;
  let format: RecordingFormat;
  let recorder: MediaRecorder;
  try {
    ({ recorder, format } = createMediaRecorder(
      stream,
      hasAudio,
      defaultIsTypeSupported,
      MediaRecorder,
      resolution
    ));
  } catch (err) {
    stopTracks();
    throw err;
  }

  let extension: "mp4" | "webm" = format.extension;
  if (!format.mimeType && recorder.mimeType.toLowerCase().includes("mp4")) {
    extension = "mp4";
  }

  let started: StartedRecording;
  try {
    started = await invoke<StartedRecording>("start_session_recording", { extension });
  } catch (err) {
    stopTracks();
    throw err;
  }

  // Grab the thumbnail while the main window is still visible; bounded so Stop can't hang on it.
  const thumbPromise = settleWithin(captureThumbnail(stream), THUMBNAIL_TIMEOUT_MS, null);

  const startedAt = Date.now();
  let bytesWritten = 0;
  let writeChain: Promise<void> = Promise.resolve();
  let failure: string | null = null;
  let stopPromise: Promise<void> | null = null;
  let unlistenStop: UnlistenFn | null = null;
  let tickTimer: number | null = null;

  const emitStatus = (active = true) => {
    const payload: RecordingStatus = active
      ? { elapsedMs: Date.now() - startedAt, bytesWritten, active: true }
      : { elapsedMs: 0, bytesWritten: 0, active: false };
    void emit<RecordingStatus>("triage://recording-status", payload);
  };

  // Chunks are written strictly in order. If one fails, later chunks are skipped and the
  // recording stops, so the file on disk is never silently corrupted mid-stream.
  recorder.ondataavailable = (event) => {
    if (!event.data || event.data.size === 0) return;
    const blob = event.data;
    writeChain = writeChain
      .then(async () => {
        if (failure) return;
        const chunkBase64 = await blobToBase64(blob);
        const totalBytes = await invoke<number>("append_recording_chunk", {
          sessionId: started.id,
          chunkBase64,
        });
        bytesWritten = totalBytes;
        handlers.onBytesWritten?.(totalBytes);
        if (!stopPromise) {
          emitStatus(true);
        }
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
      if (tickTimer !== null) {
        window.clearInterval(tickTimer);
        tickTimer = null;
      }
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
        resolution,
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
          await invoke("abort_session_recording", { sessionId: started.id }).catch(() => {});
          handlers.onError(failure ?? `Recording could not be saved: ${String(err)}`);
        }
      )
      .finally(() => {
        emitStatus(false);
        handlers.onEnded();
      });

    return stopPromise;
  };

  // Stop cleanly if the captured window closes or the OS ends the capture.
  stream.getVideoTracks()[0]?.addEventListener("ended", () => void stop());

  try {
    unlistenStop = await listen("triage://stop-recording", () => void stop());
    recorder.start(1000);
  } catch (err) {
    unlistenStop?.();
    stopTracks();
    await invoke("abort_session_recording", { sessionId: started.id }).catch(() => {});
    throw err;
  }

  const activeRecorder: ActiveRecorder = { sessionId: started.id, startedAt, stop };

  // Transition the UI into RecordingView immediately before awaiting overlays so the
  // Stop button is always reachable even if overlays take a moment or fail to open.
  handlers.onBytesWritten?.(0);
  handlers.onStarted?.(activeRecorder);
  void emit<RecordingStatus>("triage://recording-status", {
    elapsedMs: 0,
    bytesWritten: 0,
    active: true,
  });

  tickTimer = window.setInterval(() => {
    emitStatus(true);
  }, 1000);

  try {
    await invoke("start_recording_overlays");
    if (stopPromise) {
      await invoke("stop_recording_overlays").catch(() => {});
    } else {
      emitStatus(true);
    }
  } catch (err) {
    // Keep recording: the main window stays open with its own Stop button.
    handlers.onError(
      `Recording border could not be shown (${String(err)}). Recording continues; stop it here.`
    );
  }

  return activeRecorder;
}

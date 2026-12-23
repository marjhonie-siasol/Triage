import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { SessionData } from "../types/session";

interface StartedRecording {
  id: string;
  videoPath: string;
}

export interface ActiveRecorder {
  sessionId: string;
  stop: () => Promise<SessionData>;
  dropPin: () => void;
}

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
  try {
    const video = document.createElement("video");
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
    video.pause();
    video.srcObject = null;
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

export async function beginScreenRecording(
  onAutoStopped: (session: SessionData) => void,
  onError: (message: string) => void
): Promise<ActiveRecorder> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 30 } },
    audio: false,
  });

  const started = await invoke<StartedRecording>("start_session_recording");
  const thumbPromise = captureThumbnail(stream);

  const mimeType = pickMimeType();
  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 })
    : new MediaRecorder(stream);

  const startedAt = Date.now();
  const pins: number[] = [];
  let writeChain = Promise.resolve();
  let stopped = false;

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      const blob = event.data;
      writeChain = writeChain
        .then(async () => {
          const chunkBase64 = await blobToBase64(blob);
          await invoke("append_recording_chunk", {
            sessionId: started.id,
            chunkBase64,
          });
        })
        .catch((err) => {
          onError(`Failed saving video chunk: ${String(err)}`);
        });
    }
  };

  const dropPin = () => {
    if (stopped) return;
    const elapsed = Date.now() - startedAt;
    pins.push(elapsed);
    void emit("triage://recording-status", {
      elapsedMs: elapsed,
      pinCount: pins.length,
    });
  };

  let unlistenStop: UnlistenFn | null = null;
  let unlistenPin: UnlistenFn | null = null;
  let tickTimer: number | null = null;

  const stop = async (): Promise<SessionData> => {
    if (stopped) {
      throw new Error("Recording already stopped");
    }
    stopped = true;

    if (tickTimer !== null) window.clearInterval(tickTimer);
    if (unlistenStop) unlistenStop();
    if (unlistenPin) unlistenPin();

    const durationMs = Math.max(500, Date.now() - startedAt);

    await new Promise<void>((resolve) => {
      if (recorder.state === "inactive") {
        resolve();
        return;
      }
      recorder.onstop = () => resolve();
      recorder.stop();
    });

    stream.getTracks().forEach((t) => t.stop());
    await writeChain;
    await invoke("stop_recording_overlays");

    const thumbBase64 = await thumbPromise;
    return invoke<SessionData>("finish_session_recording", {
      sessionId: started.id,
      durationMs,
      pins,
      thumbBase64,
    });
  };

  // Stop cleanly if the user clicks the OS/browser "Stop sharing" bar
  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.onended = () => {
      if (!stopped) {
        stop().then(onAutoStopped).catch((err) => onError(String(err)));
      }
    };
  }

  unlistenStop = await listen("triage://stop-recording", () => {
    if (!stopped) {
      stop().then(onAutoStopped).catch((err) => onError(String(err)));
    }
  });
  unlistenPin = await listen("triage://drop-pin", () => dropPin());

  recorder.start(1000);
  await invoke("start_recording_overlays");

  tickTimer = window.setInterval(() => {
    if (!stopped) {
      void emit("triage://recording-status", {
        elapsedMs: Date.now() - startedAt,
        pinCount: pins.length,
      });
    }
  }, 500);

  return {
    sessionId: started.id,
    stop,
    dropPin,
  };
}

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { SessionData } from "../types/session.ts";
import {
  DEFAULT_SETTINGS,
  isFrameRate,
  isRecordingResolution,
  type FrameRate,
  type RecordingResolution,
  type TriageSettings,
} from "./settings.ts";

export type CaptureSourceKind = "monitor" | "window";

export interface CaptureMonitor {
  id: string;
  name: string;
  isPrimary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
}

export interface CaptureWindow {
  id: string;
  title: string;
  appName: string;
  monitorX: number;
  monitorY: number;
  monitorWidth: number;
  monitorHeight: number;
  monitorScaleFactor: number;
}

export interface CaptureSources {
  monitors: CaptureMonitor[];
  windows: CaptureWindow[];
}

export interface StartNativeRecordingArgs {
  sourceKind: CaptureSourceKind;
  sourceId: string;
  resolution: RecordingResolution;
  frameRate: FrameRate;
  systemAudio: boolean;
}

export interface StartedNativeRecording {
  sessionId: string;
  startedAt: number;
  resolution: RecordingResolution;
  frameRate: FrameRate;
}

export interface RecordingStatus {
  elapsedMs: number;
  bytesWritten: number;
  resolution?: string;
  frameRate?: number;
  active?: boolean;
}

export interface NativeRecordingHandlers {
  sourceKind: CaptureSourceKind;
  sourceId: string;
  resolution?: RecordingResolution;
  frameRate?: FrameRate;
  systemAudio?: boolean;
  /** Called immediately once native capture starts. */
  onStarted?: (recorder: ActiveRecorder) => void;
  /** Called immediately when stop/finalization begins (from pill, main window, or window close). */
  onStopping?: () => void;
  /** Called whenever monotonic disk bytes written updates (starting at 0). */
  onBytesWritten?: (bytesWritten: number) => void;
  /** Called when the MP4 recording and session metadata are finalized on disk. */
  onSaved: (session: SessionData) => void;
  /** Called when stopping or saving fails. */
  onError: (message: string) => void;
  /** Always called once when the recording ends, after onSaved/onError. */
  onEnded: () => void;
}

export interface ActiveRecorder {
  sessionId: string;
  startedAt: number;
  resolution: RecordingResolution;
  frameRate: FrameRate;
  /** Stops and finalizes the native recording. Safe to call multiple times. */
  stop: () => Promise<void>;
}

/**
 * Builds validated camelCase arguments for the `start_native_recording` Tauri command.
 */
export function buildStartRecordingArgs(
  sourceKind: CaptureSourceKind,
  sourceId: string,
  settings: Partial<Pick<TriageSettings, "resolution" | "frameRate" | "systemAudio">> = {}
): StartNativeRecordingArgs {
  const trimmedId = sourceId.trim();
  if (!trimmedId) {
    throw new Error("A screen or window must be selected before starting a recording.");
  }

  return {
    sourceKind,
    sourceId: trimmedId,
    resolution: isRecordingResolution(settings.resolution)
      ? settings.resolution
      : DEFAULT_SETTINGS.resolution,
    frameRate: isFrameRate(settings.frameRate)
      ? settings.frameRate
      : DEFAULT_SETTINGS.frameRate,
    systemAudio:
      typeof settings.systemAudio === "boolean"
        ? settings.systemAudio
        : DEFAULT_SETTINGS.systemAudio,
  };
}

/**
 * Enforces strictly non-decreasing, non-negative byte counts across live telemetry ticks.
 */
export function mergeMonotonicBytes(previousBytes: number, nextBytes: unknown): number {
  const safePrev =
    typeof previousBytes === "number" && Number.isFinite(previousBytes) && previousBytes > 0
      ? previousBytes
      : 0;
  const safeNext =
    typeof nextBytes === "number" && Number.isFinite(nextBytes) && nextBytes > 0 ? nextBytes : 0;
  return Math.max(safePrev, safeNext);
}

export type MonitorRoleLabel = "Main" | "External";

/**
 * Formats a display's role badge for the capture picker (`Main` for primary, `External` otherwise).
 */
export function formatMonitorRole(isPrimary: boolean): MonitorRoleLabel {
  return isPrimary ? "Main" : "External";
}

/**
 * Formats monitor physical dimensions cleanly for the capture picker (e.g. `1920 × 1080`).
 */
export function formatMonitorDimensions(
  monitor: Pick<CaptureMonitor, "width" | "height">
): string {
  const w = Number.isFinite(monitor.width) && monitor.width > 0 ? Math.round(monitor.width) : 0;
  const h = Number.isFinite(monitor.height) && monitor.height > 0 ? Math.round(monitor.height) : 0;
  return `${w} × ${h}`;
}

/**
 * Normalizes raw sources returned by `list_capture_sources`, sorting the primary display first
 * and filtering any malformed empty entries.
 */
export function normalizeCaptureSources(raw: CaptureSources | null | undefined): CaptureSources {
  const monitors = Array.isArray(raw?.monitors)
    ? raw.monitors
        .filter((m) => m && typeof m.id === "string" && m.id.trim().length > 0)
        .map((m) => ({
          ...m,
          id: m.id.trim(),
          name: (m.name || "Display").trim(),
        }))
        .sort((a, b) => {
          if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
          if (a.x !== b.x) return a.x - b.x;
          return a.y - b.y;
        })
    : [];

  const windows = Array.isArray(raw?.windows)
    ? raw.windows
        .filter(
          (w) =>
            w &&
            typeof w.id === "string" &&
            w.id.trim().length > 0 &&
            typeof w.title === "string" &&
            w.title.trim().length > 0
        )
        .map((w) => ({
          ...w,
          id: w.id.trim(),
          title: w.title.trim(),
          appName: typeof w.appName === "string" ? w.appName.trim() : "",
        }))
    : [];

  return { monitors, windows };
}

export async function listCaptureSources(): Promise<CaptureSources> {
  const sources = await invoke<CaptureSources>("list_capture_sources");
  return normalizeCaptureSources(sources);
}

export async function beginNativeRecording(
  handlers: NativeRecordingHandlers
): Promise<ActiveRecorder> {
  const args = buildStartRecordingArgs(handlers.sourceKind, handlers.sourceId, {
    resolution: handlers.resolution,
    frameRate: handlers.frameRate,
    systemAudio: handlers.systemAudio,
  });

  let bytesWritten = 0;
  let started = false;
  let pendingStop = false;
  let stopPromise: Promise<void> | null = null;
  let unlistenStatus: UnlistenFn | null = null;
  let unlistenStop: UnlistenFn | null = null;

  const cleanupListeners = () => {
    unlistenStatus?.();
    unlistenStatus = null;
    unlistenStop?.();
    unlistenStop = null;
  };

  const stop = (): Promise<void> => {
    if (stopPromise) return stopPromise;

    handlers.onStopping?.();
    stopPromise = (async () => {
      cleanupListeners();
      return invoke<SessionData>("stop_native_recording");
    })()
      .then(
        (session) => {
          handlers.onSaved(session);
        },
        (err) => {
          handlers.onError(`Recording could not be saved: ${String(err)}`);
        }
      )
      .finally(() => {
        handlers.onEnded();
      });

    return stopPromise;
  };

  try {
    unlistenStatus = await listen<RecordingStatus>("triage://recording-status", (event) => {
      if (stopPromise) return;
      const payload = event.payload;
      if (payload.active === false) {
        return;
      }
      const nextBytes = mergeMonotonicBytes(bytesWritten, payload.bytesWritten);
      if (nextBytes !== bytesWritten) {
        bytesWritten = nextBytes;
        handlers.onBytesWritten?.(bytesWritten);
      }
    });

    unlistenStop = await listen("triage://stop-recording", () => {
      if (started) {
        void stop();
      } else {
        pendingStop = true;
      }
    });

    const response = await invoke<StartedNativeRecording>("start_native_recording", {
      sourceKind: args.sourceKind,
      sourceId: args.sourceId,
      resolution: args.resolution,
      frameRate: args.frameRate,
      systemAudio: args.systemAudio,
    });

    started = true;
    const activeRecorder: ActiveRecorder = {
      sessionId: response.sessionId,
      startedAt: response.startedAt || Date.now(),
      resolution: isRecordingResolution(response.resolution)
        ? response.resolution
        : args.resolution,
      frameRate: isFrameRate(response.frameRate) ? response.frameRate : args.frameRate,
      stop,
    };

    handlers.onStarted?.(activeRecorder);
    handlers.onBytesWritten?.(bytesWritten);

    if (pendingStop) {
      void stop();
    }

    return activeRecorder;
  } catch (err) {
    cleanupListeners();
    throw err;
  }
}

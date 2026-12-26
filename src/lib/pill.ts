import {
  DEFAULT_SETTINGS,
  isRecordingResolution,
  type RecordingResolution,
} from "./settings.ts";

export interface PillStatusEvent {
  elapsedMs: number;
  bytesWritten: number;
  resolution?: string;
  frameRate?: number;
  active?: boolean;
}

export interface PillStatusState {
  active: boolean;
  elapsedMs: number;
  bytesWritten: number;
  resolution: RecordingResolution;
  frameRate?: number;
}

export function createInitialPillStatus(
  resolution: RecordingResolution = DEFAULT_SETTINGS.resolution
): PillStatusState {
  return {
    active: false,
    elapsedMs: 0,
    bytesWritten: 0,
    resolution: formatResolutionBadge(resolution),
  };
}

/**
 * Formats the active recording resolution strictly as `"1080p"`, `"1440p"`, or `"2160p"`.
 * Never includes decorative prefixes or the word "Resolution".
 */
export function formatResolutionBadge(
  resolution: unknown,
  fallback: RecordingResolution = DEFAULT_SETTINGS.resolution
): RecordingResolution {
  const safeFallback = isRecordingResolution(fallback)
    ? fallback
    : DEFAULT_SETTINGS.resolution;

  if (typeof resolution !== "string") {
    return safeFallback;
  }

  const normalized = resolution.trim().toLowerCase();
  if (isRecordingResolution(normalized)) {
    return normalized;
  }
  if (normalized === "1920x1080") return "1080p";
  if (normalized === "2560x1440") return "1440p";
  if (normalized === "3840x2160") return "2160p";

  return safeFallback;
}

function sanitizeNonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Pure state reducer for `triage://recording-status` events in the persistent floating pill.
 * Enforces strictly monotonic `bytesWritten` (`Math.max(prev, next)`) while a recording is active,
 * and resets cleanly on `active === false` or when a new recording session begins.
 */
export function reducePillStatus(
  prev: PillStatusState,
  event: PillStatusEvent,
  fallbackResolution: RecordingResolution = prev.resolution
): PillStatusState {
  const nextResolution = formatResolutionBadge(event.resolution, fallbackResolution);

  if (event.active === false) {
    return {
      active: false,
      elapsedMs: 0,
      bytesWritten: 0,
      resolution: nextResolution,
      frameRate: event.frameRate,
    };
  }

  const safeElapsed = sanitizeNonNegative(event.elapsedMs);
  const safeBytes = sanitizeNonNegative(event.bytesWritten);
  const isNewSession = !prev.active || (safeElapsed === 0 && safeBytes === 0);

  return {
    active: true,
    elapsedMs: isNewSession ? safeElapsed : Math.max(prev.elapsedMs, safeElapsed),
    bytesWritten: isNewSession ? safeBytes : Math.max(prev.bytesWritten, safeBytes),
    resolution: nextResolution,
    frameRate: event.frameRate ?? prev.frameRate,
  };
}

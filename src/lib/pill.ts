import {
  DEFAULT_SETTINGS,
  isFrameRate,
  isRecordingResolution,
  type FrameRate,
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
  frameRate: FrameRate;
}

export function createInitialPillStatus(
  resolution: RecordingResolution = DEFAULT_SETTINGS.resolution,
  frameRate: FrameRate = DEFAULT_SETTINGS.frameRate
): PillStatusState {
  return {
    active: false,
    elapsedMs: 0,
    bytesWritten: 0,
    resolution: formatResolutionBadge(resolution),
    frameRate: normalizePillFrameRate(frameRate),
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

/**
 * Normalizes a recording frame rate to strictly `30` or `60`, falling back safely.
 */
export function normalizePillFrameRate(
  frameRate: unknown,
  fallback: FrameRate = DEFAULT_SETTINGS.frameRate
): FrameRate {
  const safeFallback = isFrameRate(fallback) ? fallback : DEFAULT_SETTINGS.frameRate;

  if (isFrameRate(frameRate)) {
    return frameRate;
  }

  if (typeof frameRate === "string") {
    const normalized = frameRate.trim().toLowerCase();
    if (normalized === "30" || normalized === "30fps" || normalized === "30 fps") {
      return 30;
    }
    if (normalized === "60" || normalized === "60fps" || normalized === "60 fps") {
      return 60;
    }
  }

  return safeFallback;
}

/**
 * Formats the active recording frame rate strictly as `"30 fps"` or `"60 fps"`.
 */
export function formatPillFrameRate(
  frameRate: unknown,
  fallback: FrameRate = DEFAULT_SETTINGS.frameRate
): string {
  return `${normalizePillFrameRate(frameRate, fallback)} fps`;
}

function sanitizeNonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Pure state reducer for `triage://recording-status` events in the persistent floating pill.
 * Enforces strictly monotonic `bytesWritten` (`Math.max(prev, next)`) while a recording is active,
 * syncs resolution + frameRate (falling back to settings when idle/omitted),
 * and resets cleanly on `active === false` or when a new recording session begins.
 */
export function reducePillStatus(
  prev: PillStatusState,
  event: PillStatusEvent,
  fallbackResolution: RecordingResolution = prev.resolution,
  fallbackFrameRate: FrameRate = prev.frameRate
): PillStatusState {
  if (event.active === false) {
    return {
      active: false,
      elapsedMs: 0,
      bytesWritten: 0,
      resolution: formatResolutionBadge(event.resolution, fallbackResolution),
      frameRate: normalizePillFrameRate(event.frameRate, fallbackFrameRate),
    };
  }

  const safeElapsed = sanitizeNonNegative(event.elapsedMs);
  const safeBytes = sanitizeNonNegative(event.bytesWritten);
  const isNewSession = !prev.active || (safeElapsed === 0 && safeBytes === 0);
  const baseResolution = isNewSession ? fallbackResolution : prev.resolution;
  const baseFrameRate = isNewSession ? fallbackFrameRate : prev.frameRate;

  return {
    active: true,
    elapsedMs: isNewSession ? safeElapsed : Math.max(prev.elapsedMs, safeElapsed),
    bytesWritten: isNewSession ? safeBytes : Math.max(prev.bytesWritten, safeBytes),
    resolution: formatResolutionBadge(event.resolution, baseResolution),
    frameRate: normalizePillFrameRate(event.frameRate, baseFrameRate),
  };
}

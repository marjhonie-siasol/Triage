import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";

export type RecordingResolution = "1080p" | "1440p" | "2160p";
export type FrameRate = 30 | 60;
export type ThemeMode = "dark" | "light";
export type UiSize = "small" | "medium" | "large";

export interface ResolutionSpec {
  width: number;
  height: number;
  videoBitsPerSecond: number;
  label: RecordingResolution;
}

export interface TriageSettings {
  resolution: RecordingResolution;
  frameRate: FrameRate;
  systemAudio: boolean;
  theme: ThemeMode;
  uiSize: UiSize;
}

export const SETTINGS_STORAGE_KEY = "triage.settings";
export const SETTINGS_CHANGED_EVENT = "triage://settings-changed";

export const RECORDING_RESOLUTIONS: readonly RecordingResolution[] = [
  "1080p",
  "1440p",
  "2160p",
];

export const FRAME_RATES: readonly FrameRate[] = [30, 60];

export const THEME_MODES: readonly ThemeMode[] = ["dark", "light"];

export const UI_SIZES: readonly UiSize[] = ["small", "medium", "large"];

export const RESOLUTION_SPECS: Readonly<Record<RecordingResolution, ResolutionSpec>> = {
  "1080p": {
    width: 1920,
    height: 1080,
    videoBitsPerSecond: 4_000_000,
    label: "1080p",
  },
  "1440p": {
    width: 2560,
    height: 1440,
    videoBitsPerSecond: 7_000_000,
    label: "1440p",
  },
  "2160p": {
    width: 3840,
    height: 2160,
    videoBitsPerSecond: 12_000_000,
    label: "2160p",
  },
};

export const DEFAULT_SETTINGS: Readonly<TriageSettings> = {
  resolution: "1080p",
  frameRate: 60,
  systemAudio: true,
  theme: "dark",
  uiSize: "small",
};

export function isRecordingResolution(value: unknown): value is RecordingResolution {
  return value === "1080p" || value === "1440p" || value === "2160p";
}

export function isFrameRate(value: unknown): value is FrameRate {
  return value === 30 || value === 60;
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === "dark" || value === "light";
}

export function isUiSize(value: unknown): value is UiSize {
  return value === "small" || value === "medium" || value === "large";
}

export function getResolutionSpec(
  resolution: RecordingResolution = DEFAULT_SETTINGS.resolution
): ResolutionSpec {
  return isRecordingResolution(resolution)
    ? RESOLUTION_SPECS[resolution]
    : RESOLUTION_SPECS[DEFAULT_SETTINGS.resolution];
}

export function sanitizeSettings(raw: unknown): TriageSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  const record = raw as Record<string, unknown>;
  return {
    resolution: isRecordingResolution(record.resolution)
      ? record.resolution
      : DEFAULT_SETTINGS.resolution,
    frameRate: isFrameRate(record.frameRate)
      ? record.frameRate
      : DEFAULT_SETTINGS.frameRate,
    systemAudio:
      typeof record.systemAudio === "boolean"
        ? record.systemAudio
        : DEFAULT_SETTINGS.systemAudio,
    theme: isThemeMode(record.theme) ? record.theme : DEFAULT_SETTINGS.theme,
    uiSize: isUiSize(record.uiSize) ? record.uiSize : DEFAULT_SETTINGS.uiSize,
  };
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return null;
}

export function loadSettings(storage?: Pick<Storage, "getItem"> | null): TriageSettings {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) {
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const raw = target.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS };
    }
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(
  settings: TriageSettings,
  storage?: Pick<Storage, "setItem"> | null
): TriageSettings {
  const sanitized = sanitizeSettings(settings);
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (target) {
    try {
      target.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // Ignore storage quota or privacy-mode failures.
    }
  }
  return sanitized;
}

export function applySettingsToDocument(
  settings: TriageSettings,
  doc?: Pick<Document, "documentElement"> | null
): void {
  const targetDoc =
    doc === undefined ? (typeof document !== "undefined" ? document : null) : doc;
  const root = targetDoc?.documentElement;
  if (!root) return;
  const sanitized = sanitizeSettings(settings);
  root.dataset.theme = sanitized.theme;
  root.dataset.uiSize = sanitized.uiSize;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function emitSettingsChanged(settings: TriageSettings): Promise<void> {
  const sanitized = sanitizeSettings(settings);
  if (!isTauriRuntime()) {
    return;
  }
  try {
    await emit<TriageSettings>(SETTINGS_CHANGED_EVENT, sanitized);
  } catch {
    // Ignore event emission failures in non-Tauri or test environments.
  }
}

export async function listenSettingsChanged(
  handler: (settings: TriageSettings) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  try {
    return await listen<unknown>(SETTINGS_CHANGED_EVENT, (event) => {
      handler(sanitizeSettings(event.payload));
    });
  } catch {
    return () => {};
  }
}

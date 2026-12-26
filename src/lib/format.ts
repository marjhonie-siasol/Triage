export function formatTime(ms: number, showTenths = false): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const base = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  if (!showTenths) return base;
  const tenths = Math.floor((safe % 1000) / 100);
  return `${base}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const safe = Math.round(bytes);
  if (safe < 1024) return `${safe} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export type SystemAudioStateLabel = "ON" | "OFF";
export type SystemAudioLabel = "System audio ON" | "System audio OFF";

export function formatSystemAudioState(enabled: boolean): SystemAudioStateLabel {
  return enabled ? "ON" : "OFF";
}

export function formatSystemAudioLabel(enabled: boolean): SystemAudioLabel {
  return `System audio ${formatSystemAudioState(enabled)}`;
}

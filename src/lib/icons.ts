// Every icon in src/assets/icons/<name>.svg. Kept in sync by icons.test.ts.
export const TRIAGE_ICON_NAMES = [
  "alert",
  "arrow-left",
  "check",
  "copy",
  "film",
  "folder",
  "message",
  "monitor",
  "pause",
  "play",
  "plus",
  "record",
  "refresh",
  "repeat",
  "settings",
  "skip-back",
  "skip-forward",
  "stop",
  "trash",
  "volume",
  "volume-mute",
  "window",
  "x",
] as const;

export type TriageIconName = (typeof TRIAGE_ICON_NAMES)[number];

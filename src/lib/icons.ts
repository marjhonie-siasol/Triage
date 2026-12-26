// Every icon in src/assets/icons/<name>.svg. Kept in sync by icons.test.ts.
export const TRIAGE_ICON_NAMES = [
  "alert",
  "arrow-left",
  "check",
  "clock",
  "copy",
  "film",
  "folder",
  "message",
  "pause",
  "play",
  "plus",
  "record",
  "repeat",
  "settings",
  "skip-back",
  "skip-forward",
  "stop",
  "trash",
  "volume",
  "volume-mute",
  "x",
] as const;

export type TriageIconName = (typeof TRIAGE_ICON_NAMES)[number];

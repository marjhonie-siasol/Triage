// Every icon in src/assets/icons/<name>.svg. Kept in sync by icons.test.ts.
export const TRIAGE_ICON_NAMES = [
  "alert",
  "arrow-left",
  "arrow-up-right",
  "bookmark",
  "box",
  "check",
  "clock",
  "copy",
  "download",
  "film",
  "flag",
  "folder",
  "message",
  "pause",
  "play",
  "plus",
  "record",
  "repeat",
  "skip-back",
  "skip-forward",
  "stop",
  "trash",
  "x",
] as const;

export type TriageIconName = (typeof TRIAGE_ICON_NAMES)[number];

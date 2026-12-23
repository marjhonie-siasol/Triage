export type FeedbackTag = "Bug" | "UI" | "Behavior";

export interface FrameAnnotation {
  id: string;
  timestampMs: number;
  kind: "rect" | "arrow";
  x1: number; // normalized 0..1
  y1: number;
  x2: number;
  y2: number;
}

export interface FeedbackRange {
  id: string;
  startMs: number;
  endMs: number;
  tag?: FeedbackTag;
  comment: string;
  annotations: FrameAnnotation[];
  pinnedFrames: number[];
}

export interface SessionData {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  videoPath: string;
  thumbPath?: string | null;
  pins: number[];
  ranges: FeedbackRange[];
  lastExportDir?: string | null;
}

export interface ExportResult {
  bundleDir: string;
  feedbackPath: string;
  frameCount: number;
}

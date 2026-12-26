import type { FrameRate, RecordingResolution } from "../lib/settings.ts";

export type FeedbackTag = "Bug" | "UI" | "Behavior";

export interface FeedbackRange {
  id: string;
  startMs: number;
  endMs: number;
  tag?: FeedbackTag;
  comment: string;
}

export interface SessionData {
  id: string;
  title: string;
  createdAt: string;
  durationMs: number;
  videoPath: string;
  thumbPath?: string | null;
  resolution?: RecordingResolution | null;
  frameRate?: FrameRate | null;
  systemAudio?: boolean | null;
  ranges: FeedbackRange[];
}

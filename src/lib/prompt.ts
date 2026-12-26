import type { FeedbackRange, SessionData } from "../types/session.ts";
import { formatTime } from "./format.ts";

export const PROMPT_AI_INSTRUCTION =
  "Review the recording at each [start – end] timestamp below (if you cannot read this video natively, use ffmpeg to extract frames from those exact ranges) and fix each issue.";

export function sortFeedbackRanges(ranges: readonly FeedbackRange[]): FeedbackRange[] {
  return [...ranges].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

export function buildPlainPrompt(session: SessionData): string {
  const headerLines = [
    `Triage QA Feedback — ${session.title}`,
    `Recording: ${session.videoPath}`,
    `Duration: ${formatTime(session.durationMs)}`,
  ];
  if (session.resolution) {
    headerLines.push(`Resolution: ${session.resolution}`);
  }
  headerLines.push("", PROMPT_AI_INSTRUCTION);
  const header = headerLines.join("\n");

  const sortedRanges = sortFeedbackRanges(session.ranges);
  if (sortedRanges.length === 0) {
    return header;
  }

  const items = sortedRanges.map((range, idx) => {
    const tagPart = range.tag ? ` · ${range.tag}` : "";
    const comment = range.comment.trim() || "(No comment provided.)";
    return `${idx + 1}. [${formatTime(range.startMs)} – ${formatTime(range.endMs)}]${tagPart}\n${comment}`;
  });

  return `${header}\n\n${items.join("\n\n")}`;
}

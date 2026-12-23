import type { FeedbackRange, SessionData } from "../types/session.ts";

export interface SamplePoint {
  timestampMs: number;
  label: "start" | "mid" | "end" | "annotated" | "pinned";
  hasAnnotation: boolean;
}

export interface ManifestFrame {
  filename: string;
  sample: SamplePoint;
}

export interface RangeManifest {
  range: FeedbackRange;
  frames: ManifestFrame[];
}

export function buildFeedbackMarkdown(
  session: SessionData,
  manifests: RangeManifest[]
): string {
  const lines: string[] = [
    `# Triage Feedback — ${session.title}`,
    "",
    `- **Recorded:** ${session.createdAt}`,
    `- **Duration:** ${formatTime(session.durationMs)}`,
    `- **Feedback ranges:** ${manifests.length}`,
    `- **Source video:** \`${session.videoPath}\``,
    "",
    "> Inspect the linked PNG frames inside `frames/` for each range before editing code. Frames marked `(annotated)` contain red highlights pointing to the exact UI element.",
    "",
  ];

  manifests.forEach(({ range, frames }, idx) => {
    const tagPart = range.tag ? ` · \`${range.tag}\`` : "";
    lines.push(
      `---`,
      "",
      `## Issue ${idx + 1} \`[${formatTime(range.startMs, true)} – ${formatTime(range.endMs, true)}]\`${tagPart}`,
      "",
      range.comment.trim() || "_No comment provided._",
      ""
    );

    if (frames.length > 0) {
      lines.push("**Frames:**");
      for (const frame of frames) {
        const note = frame.sample.hasAnnotation ? ", annotated" : "";
        lines.push(
          `- ${frame.sample.label} (\`${formatTime(frame.sample.timestampMs, true)}\`${note}): \`frames/${frame.filename}\``
        );
      }
      lines.push("");
    }
  });

  return lines.join("\n");
}

export function buildAgentPrompt(feedbackPath: string): string {
  return `Read "${feedbackPath}" and inspect each referenced PNG frame in its sibling frames/ folder to understand and fix every issue listed.`;
}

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

export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "session";
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Picks 3–5 representative timestamps inside [startMs, endMs] so AI coding agents
 * see before/during/after states without blowing up their image context window.
 */
export function selectSampleTimestamps(
  range: Pick<FeedbackRange, "startMs" | "endMs" | "annotations" | "pinnedFrames">,
  maxFrames = 5
): SamplePoint[] {
  const start = Math.max(0, Math.round(range.startMs));
  const end = Math.max(start, Math.round(range.endMs));
  const points: SamplePoint[] = [];

  const hasNear = (ts: number, threshold = 180) =>
    points.some((p) => Math.abs(p.timestampMs - ts) <= threshold);

  // 1. Always keep frames the user explicitly drew on
  const annotatedTimestamps = Array.from(
    new Set(range.annotations.map((a) => clamp(Math.round(a.timestampMs), start, end)))
  ).sort((a, b) => a - b);

  for (const ts of annotatedTimestamps) {
    if (!hasNear(ts, 120)) {
      points.push({ timestampMs: ts, label: "annotated", hasAnnotation: true });
    }
  }

  // 2. Keep manually pinned extra frames
  for (const rawTs of range.pinnedFrames) {
    const ts = clamp(Math.round(rawTs), start, end);
    if (!hasNear(ts, 150)) {
      points.push({ timestampMs: ts, label: "pinned", hasAnnotation: false });
    }
  }

  // 3. Ensure start and end boundaries are represented
  if (!hasNear(start)) {
    points.push({ timestampMs: start, label: "start", hasAnnotation: false });
  }
  if (end - start >= 250 && !hasNear(end)) {
    points.push({ timestampMs: end, label: "end", hasAnnotation: false });
  }

  // 4. Fill intermediate evenly-spaced frames up to target (3 for short, up to maxFrames for longer)
  const span = end - start;
  const targetCount = span >= 8000 ? Math.min(maxFrames, 4) : span >= 1200 ? Math.min(maxFrames, 3) : 2;
  if (points.length < targetCount && span >= 600) {
    const needed = targetCount - points.length;
    for (let i = 1; i <= needed; i++) {
      const candidate = Math.round(start + (span * i) / (needed + 1));
      if (!hasNear(candidate)) {
        points.push({ timestampMs: candidate, label: "mid", hasAnnotation: false });
      }
    }
  }

  points.sort((a, b) => a.timestampMs - b.timestampMs);

  // Cap while prioritizing annotated > start/end > pinned > mid
  if (points.length > maxFrames) {
    const priority = (p: SamplePoint) =>
      p.hasAnnotation ? 0 : p.label === "start" || p.label === "end" ? 1 : p.label === "pinned" ? 2 : 3;
    const kept = [...points]
      .sort((a, b) => priority(a) - priority(b) || a.timestampMs - b.timestampMs)
      .slice(0, maxFrames)
      .sort((a, b) => a.timestampMs - b.timestampMs);
    return kept;
  }

  return points;
}

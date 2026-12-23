import { invoke } from "@tauri-apps/api/core";
import type { ExportResult, FrameAnnotation, SessionData } from "../types/session.ts";
import {
  buildAgentPrompt,
  buildFeedbackMarkdown,
  selectSampleTimestamps,
  slugify,
  type RangeManifest,
} from "./format.ts";

export { buildAgentPrompt, buildFeedbackMarkdown };

export function drawAnnotationsOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  annotations: FrameAnnotation[]
): void {
  const strokeWidth = Math.max(3, Math.round(Math.min(width, height) * 0.004));
  ctx.save();
  ctx.strokeStyle = "#FF6568";
  ctx.fillStyle = "#FF6568";
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const a of annotations) {
    const x1 = a.x1 * width;
    const y1 = a.y1 * height;
    const x2 = a.x2 * width;
    const y2 = a.y2 * height;

    if (a.kind === "rect") {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.abs(x2 - x1);
      const rh = Math.abs(y2 - y1);
      ctx.fillStyle = "rgba(255, 101, 104, 0.12)";
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    } else if (a.kind === "arrow") {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(14, strokeWidth * 4.5);
      ctx.fillStyle = "#FF6568";
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.restore();
}

function seekVideo(video: HTMLVideoElement, seconds: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const target = Math.max(0, seconds);
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Failed to seek video during frame extraction"));
    };
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };

    if (Math.abs(video.currentTime - target) < 0.03) {
      resolve();
      return;
    }

    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = target;
  });
}

export async function exportSessionBundle(
  videoUrl: string,
  session: SessionData,
  targetDir: string,
  onProgress?: (current: number, total: number) => void
): Promise<ExportResult> {
  const sortedRanges = [...session.ranges].sort((a, b) => a.startMs - b.startMs);

  const manifests: RangeManifest[] = sortedRanges.map((range, rangeIdx) => {
    const samples = selectSampleTimestamps(range, 5);
    const num = String(rangeIdx + 1).padStart(2, "0");
    return {
      range,
      frames: samples.map((sample, sampleIdx) => ({
        sample,
        filename: `issue-${num}_${String(sampleIdx + 1).padStart(2, "0")}_${sample.label}.png`,
      })),
    };
  });

  const totalFrames = manifests.reduce((sum, m) => sum + m.frames.length, 0);
  const extracted: Array<{ filename: string; pngBase64: string }> = [];

  if (totalFrames > 0) {
    const video = document.createElement("video");
    video.src = videoUrl;
    video.muted = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";

    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Could not load recording video for export"));
    });

    // Resolve MediaRecorder WebM Infinity duration once before frame seeking
    if (!Number.isFinite(video.duration)) {
      await seekVideo(video, Math.max(1, session.durationMs / 1000)).catch(() => {});
      await seekVideo(video, 0).catch(() => {});
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Failed creating canvas context");

    let done = 0;
    for (const { range, frames } of manifests) {
      for (const frame of frames) {
        await seekVideo(video, frame.sample.timestampMs / 1000);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const matchingAnnotations = range.annotations.filter(
          (a) => Math.abs(a.timestampMs - frame.sample.timestampMs) <= 350
        );
        if (matchingAnnotations.length > 0) {
          drawAnnotationsOnContext(ctx, canvas.width, canvas.height, matchingAnnotations);
        }

        extracted.push({
          filename: frame.filename,
          pngBase64: canvas.toDataURL("image/png"),
        });

        done += 1;
        onProgress?.(done, totalFrames);
      }
    }

    video.src = "";
  }

  const datePrefix = session.id.slice(0, 10);
  const folderName = `triage-${datePrefix}-${slugify(session.title)}`;
  const feedbackMd = buildFeedbackMarkdown(session, manifests);

  return invoke<ExportResult>("export_ai_bundle", {
    targetDir,
    folderName,
    feedbackMd,
    frames: extracted,
  });
}

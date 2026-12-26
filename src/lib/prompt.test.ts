import test from "node:test";
import assert from "node:assert/strict";
import { formatBytes, formatTime } from "./format.ts";
import { buildPlainPrompt } from "./prompt.ts";
import type { SessionData } from "../types/session.ts";

test("formatTime formats mm:ss and optional tenths", () => {
  assert.equal(formatTime(0), "00:00");
  assert.equal(formatTime(82_400), "01:22");
  assert.equal(formatTime(82_400, true), "01:22.4");
  assert.equal(formatTime(-500), "00:00");
});

test("formatBytes formats zero, invalid, and scaled byte units", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(-42), "0 B");
  assert.equal(formatBytes(Number.NaN), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(2.5 * 1024 * 1024), "2.5 MB");
  assert.equal(formatBytes(1.25 * 1024 * 1024 * 1024), "1.25 GB");
});

test("buildPlainPrompt formats clean plain text for MP4 recordings with zero Markdown symbols", () => {
  const session: SessionData = {
    id: "2026-12-23_10-30-00",
    title: "Checkout Pass",
    createdAt: "2026-12-23T10:30:00+00:00",
    durationMs: 180_000,
    videoPath: "Videos\\Triage\\Sessions\\triage_12-23-2026_10-30-00AM.mp4",
    ranges: [
      {
        id: "r1",
        startMs: 82_000,
        endMs: 107_000,
        tag: "Bug",
        comment:
          'Clicking "Apply Coupon" clears the shipping address dropdown instead of keeping my selection.',
      },
      {
        id: "r2",
        startMs: 130_000,
        endMs: 144_000,
        tag: "UI",
        comment: "The confirmation modal overflows on the right and hides the close button.",
      },
    ],
  };

  const prompt = buildPlainPrompt(session);

  assert.equal(
    prompt,
    [
      "Triage QA Feedback — Checkout Pass",
      "Recording: Videos\\Triage\\Sessions\\triage_12-23-2026_10-30-00AM.mp4",
      "Duration: 03:00",
      "",
      "Review the recording at each [start – end] timestamp below (if you cannot read this video natively, use ffmpeg to extract frames from those exact ranges) and fix each issue.",
      "",
      "1. [01:22 – 01:47] · Bug",
      'Clicking "Apply Coupon" clears the shipping address dropdown instead of keeping my selection.',
      "",
      "2. [02:10 – 02:24] · UI",
      "The confirmation modal overflows on the right and hides the close button.",
    ].join("\n")
  );

  assert.doesNotMatch(prompt, /[#*`>]/);
});

test("buildPlainPrompt formats WebM fallback recordings with the same format-agnostic instruction", () => {
  const session: SessionData = {
    id: "2026-12-23_10-45-00",
    title: "Fallback Recording",
    createdAt: "2026-12-23T10:45:00+00:00",
    durationMs: 95_000,
    videoPath: "Videos\\Triage\\Sessions\\triage_12-23-2026_10-45-00AM.webm",
    ranges: [
      {
        id: "r1",
        startMs: 12_000,
        endMs: 24_000,
        tag: "Behavior",
        comment: "Saving settings resets the filter toggle.",
      },
    ],
  };

  const prompt = buildPlainPrompt(session);

  assert.equal(
    prompt,
    [
      "Triage QA Feedback — Fallback Recording",
      "Recording: Videos\\Triage\\Sessions\\triage_12-23-2026_10-45-00AM.webm",
      "Duration: 01:35",
      "",
      "Review the recording at each [start – end] timestamp below (if you cannot read this video natively, use ffmpeg to extract frames from those exact ranges) and fix each issue.",
      "",
      "1. [00:12 – 00:24] · Behavior",
      "Saving settings resets the filter toggle.",
    ].join("\n")
  );

  assert.doesNotMatch(prompt, /[#*`>]/);
});

test("buildPlainPrompt sorts ranges chronologically with stable endMs tie-break", () => {
  const session: SessionData = {
    id: "2026-12-23_11-00-00",
    title: "Sort Order Check",
    createdAt: "2026-12-23T11:00:00+00:00",
    durationMs: 200_000,
    videoPath: "/recordings/sort-check.webm",
    ranges: [
      { id: "late", startMs: 90_000, endMs: 100_000, tag: "UI", comment: "Later range." },
      { id: "same-long", startMs: 30_000, endMs: 45_000, comment: "Same start, longer end." },
      { id: "same-short-a", startMs: 30_000, endMs: 38_000, tag: "Bug", comment: "First tie." },
      { id: "same-short-b", startMs: 30_000, endMs: 38_000, comment: "Second tie." },
      { id: "early", startMs: 5_000, endMs: 12_000, tag: "Behavior", comment: "Earliest range." },
    ],
  };

  const prompt = buildPlainPrompt(session);

  assert.equal(
    prompt,
    [
      "Triage QA Feedback — Sort Order Check",
      "Recording: /recordings/sort-check.webm",
      "Duration: 03:20",
      "",
      "Review the recording at each [start – end] timestamp below (if you cannot read this video natively, use ffmpeg to extract frames from those exact ranges) and fix each issue.",
      "",
      "1. [00:05 – 00:12] · Behavior",
      "Earliest range.",
      "",
      "2. [00:30 – 00:38] · Bug",
      "First tie.",
      "",
      "3. [00:30 – 00:38]",
      "Second tie.",
      "",
      "4. [00:30 – 00:45]",
      "Same start, longer end.",
      "",
      "5. [01:30 – 01:40] · UI",
      "Later range.",
    ].join("\n")
  );

  // Input array must not be mutated.
  assert.equal(session.ranges[0].id, "late");
  assert.doesNotMatch(prompt, /[#*`>]/);
});

test("buildPlainPrompt omits optional tags, trims comments, and handles empty comments", () => {
  const session: SessionData = {
    id: "2026-12-23_11-15-00",
    title: "Tag And Comment Edge Cases",
    createdAt: "2026-12-23T11:15:00+00:00",
    durationMs: 65_000,
    videoPath: "/recordings/edge-cases.mp4",
    ranges: [
      { id: "r1", startMs: 10_000, endMs: 15_000, comment: "   Trimmed note.   " },
      { id: "r2", startMs: 20_000, endMs: 25_000, tag: "Bug", comment: "   \n\t  " },
      { id: "r3", startMs: 30_000, endMs: 35_000, comment: "" },
    ],
  };

  const prompt = buildPlainPrompt(session);

  assert.equal(
    prompt,
    [
      "Triage QA Feedback — Tag And Comment Edge Cases",
      "Recording: /recordings/edge-cases.mp4",
      "Duration: 01:05",
      "",
      "Review the recording at each [start – end] timestamp below (if you cannot read this video natively, use ffmpeg to extract frames from those exact ranges) and fix each issue.",
      "",
      "1. [00:10 – 00:15]",
      "Trimmed note.",
      "",
      "2. [00:20 – 00:25] · Bug",
      "(No comment provided.)",
      "",
      "3. [00:30 – 00:35]",
      "(No comment provided.)",
    ].join("\n")
  );
  assert.doesNotMatch(prompt, /[#*`>]/);
});

test("buildPlainPrompt handles empty ranges cleanly with no trailing junk", () => {
  const session: SessionData = {
    id: "2026-12-23_11-30-00",
    title: "Empty Session",
    createdAt: "2026-12-23T11:30:00+00:00",
    durationMs: 42_000,
    videoPath: "/recordings/empty.webm",
    ranges: [],
  };

  const prompt = buildPlainPrompt(session);

  assert.equal(
    prompt,
    [
      "Triage QA Feedback — Empty Session",
      "Recording: /recordings/empty.webm",
      "Duration: 00:42",
      "",
      "Review the recording at each [start – end] timestamp below (if you cannot read this video natively, use ffmpeg to extract frames from those exact ranges) and fix each issue.",
    ].join("\n")
  );
  assert.ok(!prompt.endsWith("\n"));
  assert.doesNotMatch(prompt, /[#*`>]/);
});

test("buildPlainPrompt includes Resolution right after Duration when present and omits when absent", () => {
  const withResolution: SessionData = {
    id: "2026-12-26_15-00-00",
    title: "High DPI Pass",
    createdAt: "2026-12-26T15:00:00+00:00",
    durationMs: 75_000,
    videoPath: "Videos\\Triage\\Sessions\\triage_12-26-2026_03-00-00PM.mp4",
    resolution: "1440p",
    ranges: [
      {
        id: "r1",
        startMs: 10_000,
        endMs: 20_000,
        tag: "UI",
        comment: "Sidebar spacing shifts slightly on resize.",
      },
    ],
  };

  const promptWithRes = buildPlainPrompt(withResolution);
  assert.equal(
    promptWithRes,
    [
      "Triage QA Feedback — High DPI Pass",
      "Recording: Videos\\Triage\\Sessions\\triage_12-26-2026_03-00-00PM.mp4",
      "Duration: 01:15",
      "Resolution: 1440p",
      "",
      "Review the recording at each [start – end] timestamp below (if you cannot read this video natively, use ffmpeg to extract frames from those exact ranges) and fix each issue.",
      "",
      "1. [00:10 – 00:20] · UI",
      "Sidebar spacing shifts slightly on resize.",
    ].join("\n")
  );
  assert.doesNotMatch(promptWithRes, /[#*`>]/);

  const withoutResolution: SessionData = {
    ...withResolution,
    resolution: null,
  };
  const promptWithoutRes = buildPlainPrompt(withoutResolution);
  assert.ok(!promptWithoutRes.includes("Resolution:"));
  assert.doesNotMatch(promptWithoutRes, /[#*`>]/);

  const ultraHdNativeMp4: SessionData = {
    ...withResolution,
    id: "2026-12-27_14-00-00",
    title: "Native 4K Capture",
    videoPath: "Videos\\Triage\\Sessions\\triage_12-27-2026_02-00-00PM_2160p_60fps.mp4",
    resolution: "2160p",
    frameRate: 60,
  };
  const prompt4k = buildPlainPrompt(ultraHdNativeMp4);
  assert.ok(prompt4k.includes("Duration: 01:15\nResolution: 2160p\n"));
  assert.ok(prompt4k.includes("triage_12-27-2026_02-00-00PM_2160p_60fps.mp4"));
  assert.ok(prompt4k.includes("\n1. [00:10 – 00:20] · UI\n"));
  assert.doesNotMatch(prompt4k, /[#*`>]/);
});

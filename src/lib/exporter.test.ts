import test from "node:test";
import assert from "node:assert/strict";
import { buildFeedbackMarkdown, formatTime, selectSampleTimestamps, slugify } from "./format.ts";
import type { SessionData } from "../types/session.ts";

test("formatTime formats mm:ss and optional tenths", () => {
  assert.equal(formatTime(0), "00:00");
  assert.equal(formatTime(82_400), "01:22");
  assert.equal(formatTime(82_400, true), "01:22.4");
  assert.equal(formatTime(-500), "00:00");
});

test("slugify creates safe folder names", () => {
  assert.equal(slugify("Checkout Bug Pass #2!"), "checkout-bug-pass-2");
  assert.equal(slugify("   "), "session");
});

test("selectSampleTimestamps preserves start, end, annotated, and caps at maxFrames", () => {
  const samples = selectSampleTimestamps(
    {
      startMs: 82_000,
      endMs: 107_000,
      annotations: [
        { id: "a1", timestampMs: 90_000, kind: "rect", x1: 0.1, y1: 0.1, x2: 0.4, y2: 0.4 },
      ],
      pinnedFrames: [95_000, 100_000, 103_000],
    },
    5
  );

  assert.equal(samples.length, 5);
  assert.equal(samples[0].timestampMs, 82_000);
  assert.equal(samples[samples.length - 1].timestampMs, 107_000);
  assert.ok(samples.some((s) => s.timestampMs === 90_000 && s.hasAnnotation));
});

test("buildFeedbackMarkdown outputs timestamped issues, frame links, and source video path", () => {
  const session: SessionData = {
    id: "2026-12-23_10-30-00",
    title: "Checkout Pass",
    createdAt: "2026-12-23T10:30:00+08:00",
    durationMs: 180_000,
    videoPath: "C:\\Users\\demo\\recording.webm",
    pins: [82_000],
    ranges: [
      {
        id: "r1",
        startMs: 82_000,
        endMs: 107_000,
        tag: "Bug",
        comment: "Apply coupon clears the shipping address.",
        annotations: [],
        pinnedFrames: [],
      },
    ],
  };

  const md = buildFeedbackMarkdown(session, [
    {
      range: session.ranges[0],
      frames: [
        {
          filename: "issue-01_01_start.png",
          sample: { timestampMs: 82_000, label: "start", hasAnnotation: false },
        },
      ],
    },
  ]);

  assert.match(md, /# Triage Feedback — Checkout Pass/);
  assert.match(md, /\[01:22\.0 – 01:47\.0\]/);
  assert.match(md, /`Bug`/);
  assert.match(md, /frames\/issue-01_01_start\.png/);
  assert.match(md, /recording\.webm/);
});

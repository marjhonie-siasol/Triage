import test from "node:test";
import assert from "node:assert/strict";
import {
  createInitialPillStatus,
  formatPillFrameRate,
  formatResolutionBadge,
  reducePillStatus,
} from "./pill.ts";

test("formatResolutionBadge outputs strictly 1080p, 1440p, or 2160p and never includes Resolution", () => {
  const allowed = new Set(["1080p", "1440p", "2160p"]);
  const inputs: Array<[unknown, "1080p" | "1440p" | "2160p"]> = [
    ["1080p", "1080p"],
    ["1440p", "1440p"],
    ["2160p", "2160p"],
    [" 1440P ", "1440p"],
    ["2160P", "2160p"],
    ["1920x1080", "1080p"],
    ["2560x1440", "1440p"],
    ["3840x2160", "2160p"],
    ["Resolution: 1440p", "1080p"],
    ["", "1080p"],
    [undefined, "1080p"],
    [null, "1080p"],
    [4096, "1080p"],
  ];

  for (const [raw, expected] of inputs) {
    const out = formatResolutionBadge(raw);
    assert.equal(out, expected);
    assert.ok(allowed.has(out), `unexpected badge: ${out}`);
    assert.ok(!/resolution/i.test(out), `badge must never contain 'Resolution': ${out}`);
  }

  assert.equal(formatResolutionBadge(undefined, "1440p"), "1440p");
  assert.equal(formatResolutionBadge("invalid", "2160p"), "2160p");
});

test("formatPillFrameRate outputs strictly 30 fps or 60 fps with clean fallback", () => {
  assert.equal(formatPillFrameRate(60), "60 fps");
  assert.equal(formatPillFrameRate(30), "30 fps");
  assert.equal(formatPillFrameRate("30"), "30 fps");
  assert.equal(formatPillFrameRate("30fps"), "30 fps");
  assert.equal(formatPillFrameRate(" 60 FPS "), "60 fps");
  assert.equal(formatPillFrameRate(undefined), "60 fps");
  assert.equal(formatPillFrameRate(undefined, 30), "30 fps");
  assert.equal(formatPillFrameRate(null, 30), "30 fps");
  assert.equal(formatPillFrameRate(120, 30), "30 fps");
  assert.equal(formatPillFrameRate(0, 60), "60 fps");
  assert.equal(formatPillFrameRate(Number.NaN, 30), "30 fps");
  assert.equal(formatPillFrameRate("invalid", 30), "30 fps");
});

test("reducePillStatus keeps bytesWritten strictly monotonic while active", () => {
  let state = createInitialPillStatus("1080p", 30);
  assert.equal(state.frameRate, 30);

  state = reducePillStatus(state, {
    elapsedMs: 0,
    bytesWritten: 0,
    resolution: "1440p",
    frameRate: 60,
    active: true,
  });
  assert.equal(state.active, true);
  assert.equal(state.bytesWritten, 0);
  assert.equal(state.resolution, "1440p");
  assert.equal(state.frameRate, 60);

  state = reducePillStatus(state, {
    elapsedMs: 600,
    bytesWritten: 256_000,
    resolution: "1440p",
    active: true,
  });
  assert.equal(state.bytesWritten, 256_000);
  assert.equal(state.frameRate, 60);

  // Lower, zero, NaN, or negative mid-recording updates never decrease bytesWritten or elapsedMs.
  state = reducePillStatus(state, {
    elapsedMs: 500,
    bytesWritten: 120_000,
    resolution: "1440p",
    active: true,
  });
  assert.equal(state.elapsedMs, 600);
  assert.equal(state.bytesWritten, 256_000);

  state = reducePillStatus(state, {
    elapsedMs: 1200,
    bytesWritten: 0,
    resolution: "1440p",
    active: true,
  });
  assert.equal(state.bytesWritten, 256_000);

  state = reducePillStatus(state, {
    elapsedMs: 1500,
    bytesWritten: Number.NaN,
    resolution: "1440p",
    active: true,
  });
  assert.equal(state.bytesWritten, 256_000);

  state = reducePillStatus(state, {
    elapsedMs: 1800,
    bytesWritten: 1_048_576,
    resolution: "1440p",
    active: true,
  });
  assert.equal(state.bytesWritten, 1_048_576);
});

test("reducePillStatus syncs frameRate and falls back to settings when idle or omitted", () => {
  let state = createInitialPillStatus("1080p", 30);

  // New session with omitted frameRate falls back cleanly to settings.frameRate (30).
  state = reducePillStatus(
    state,
    {
      elapsedMs: 0,
      bytesWritten: 0,
      resolution: "1440p",
      active: true,
    },
    "1080p",
    30
  );
  assert.equal(state.active, true);
  assert.equal(state.frameRate, 30);

  // Explicit frameRate in recording-status updates active state.
  state = reducePillStatus(
    state,
    {
      elapsedMs: 500,
      bytesWritten: 64_000,
      resolution: "1440p",
      frameRate: 60,
      active: true,
    },
    "1080p",
    30
  );
  assert.equal(state.frameRate, 60);

  // Subsequent active tick omitting resolution and frameRate preserves active 1440p / 60 fps
  // rather than reverting to settings.
  state = reducePillStatus(
    state,
    {
      elapsedMs: 1000,
      bytesWritten: 128_000,
      active: true,
    },
    "1080p",
    30
  );
  assert.equal(state.resolution, "1440p");
  assert.equal(state.frameRate, 60);

  // Idle event omitting frameRate falls back cleanly to settings.frameRate (30).
  state = reducePillStatus(
    state,
    {
      elapsedMs: 0,
      bytesWritten: 0,
      active: false,
    },
    "1080p",
    30
  );
  assert.equal(state.active, false);
  assert.equal(state.resolution, "1080p");
  assert.equal(state.frameRate, 30);
});

test("reducePillStatus resets cleanly on active=false and on a brand-new recording session", () => {
  let state = createInitialPillStatus("1080p", 60);

  state = reducePillStatus(state, {
    elapsedMs: 2500,
    bytesWritten: 4_200_000,
    resolution: "2160p",
    frameRate: 60,
    active: true,
  });
  assert.equal(state.bytesWritten, 4_200_000);
  assert.equal(state.resolution, "2160p");
  assert.equal(state.frameRate, 60);

  // Stopping resets bytes and elapsed to 0 cleanly.
  state = reducePillStatus(state, {
    elapsedMs: 0,
    bytesWritten: 0,
    resolution: "2160p",
    frameRate: 60,
    active: false,
  });
  assert.equal(state.active, false);
  assert.equal(state.elapsedMs, 0);
  assert.equal(state.bytesWritten, 0);

  // Next session starts cleanly from 0 (or initial bytes) with new resolution and FPS.
  state = reducePillStatus(state, {
    elapsedMs: 300,
    bytesWritten: 48_000,
    resolution: "1080p",
    frameRate: 30,
    active: true,
  });
  assert.equal(state.active, true);
  assert.equal(state.elapsedMs, 300);
  assert.equal(state.bytesWritten, 48_000);
  assert.equal(state.resolution, "1080p");
  assert.equal(state.frameRate, 30);

  // Explicit fresh-session start signal (0, 0) also resets even if active=false was missed.
  state = reducePillStatus(state, {
    elapsedMs: 0,
    bytesWritten: 0,
    resolution: "1440p",
    frameRate: 60,
    active: true,
  });
  assert.equal(state.active, true);
  assert.equal(state.elapsedMs, 0);
  assert.equal(state.bytesWritten, 0);
  assert.equal(state.resolution, "1440p");
  assert.equal(state.frameRate, 60);
});

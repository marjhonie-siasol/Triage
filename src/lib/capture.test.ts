import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStartRecordingArgs,
  formatMonitorDimensions,
  formatMonitorRole,
  mergeMonotonicBytes,
  normalizeCaptureSources,
  type CaptureSources,
} from "./capture.ts";
import type { FrameRate, RecordingResolution } from "./settings.ts";

test("buildStartRecordingArgs constructs validated camelCase native recording payload", () => {
  assert.deepEqual(
    buildStartRecordingArgs("monitor", "  monitor:10001  ", {
      resolution: "1440p",
      frameRate: 30,
      systemAudio: false,
    }),
    {
      sourceKind: "monitor",
      sourceId: "monitor:10001",
      resolution: "1440p",
      frameRate: 30,
      systemAudio: false,
    }
  );

  // Defaults apply when settings are omitted or invalid.
  assert.deepEqual(buildStartRecordingArgs("window", "window:2048"), {
    sourceKind: "window",
    sourceId: "window:2048",
    resolution: "1080p",
    frameRate: 60,
    systemAudio: true,
  });

  assert.deepEqual(
    buildStartRecordingArgs("monitor", "monitor:1", {
      resolution: "720p" as unknown as RecordingResolution,
      frameRate: 120 as unknown as FrameRate,
      systemAudio: "on" as unknown as boolean,
    }),
    {
      sourceKind: "monitor",
      sourceId: "monitor:1",
      resolution: "1080p",
      frameRate: 60,
      systemAudio: true,
    }
  );

  // Rejects empty source IDs.
  assert.throws(() => buildStartRecordingArgs("monitor", "   "), /selected/i);
});

test("mergeMonotonicBytes enforces strictly non-decreasing non-negative telemetry", () => {
  assert.equal(mergeMonotonicBytes(0, 0), 0);
  assert.equal(mergeMonotonicBytes(0, 4096), 4096);
  assert.equal(mergeMonotonicBytes(4096, 1024), 4096);
  assert.equal(mergeMonotonicBytes(4096, -500), 4096);
  assert.equal(mergeMonotonicBytes(4096, Number.NaN), 4096);
  assert.equal(mergeMonotonicBytes(4096, undefined), 4096);
  assert.equal(mergeMonotonicBytes(-10, -20), 0);
  assert.equal(mergeMonotonicBytes(4096, 1_500_000), 1_500_000);
});

test("formatMonitorRole labels primary displays Main and non-primary displays External", () => {
  assert.equal(formatMonitorRole(true), "Main");
  assert.equal(formatMonitorRole(false), "External");
});

test("formatMonitorDimensions renders clean pixel dimensions", () => {
  assert.equal(formatMonitorDimensions({ width: 1920, height: 1080 }), "1920 × 1080");
  assert.equal(formatMonitorDimensions({ width: 2560, height: 1440 }), "2560 × 1440");
  assert.equal(formatMonitorDimensions({ width: 3440, height: 1440 }), "3440 × 1440");
  assert.equal(formatMonitorDimensions({ width: 3840, height: 2160 }), "3840 × 2160");
  assert.equal(formatMonitorDimensions({ width: -100, height: Number.NaN }), "0 × 0");
});

test("normalizeCaptureSources orders primary monitor first and filters invalid entries", () => {
  const raw: CaptureSources = {
    monitors: [
      {
        id: "monitor:right",
        name: " Display 2 ",
        isPrimary: false,
        x: 1920,
        y: 0,
        width: 2560,
        height: 1440,
        scaleFactor: 1.25,
      },
      {
        id: "monitor:left",
        name: "Display 3",
        isPrimary: false,
        x: -1920,
        y: 0,
        width: 1920,
        height: 1080,
        scaleFactor: 1,
      },
      {
        id: "monitor:primary",
        name: "Display 1",
        isPrimary: true,
        x: 0,
        y: 0,
        width: 3840,
        height: 2160,
        scaleFactor: 1.5,
      },
      {
        id: "   ",
        name: "Invalid",
        isPrimary: false,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        scaleFactor: 1,
      },
    ],
    windows: [
      {
        id: "window:1",
        title: "  Triage App  ",
        appName: " Code ",
        monitorX: 0,
        monitorY: 0,
        monitorWidth: 1920,
        monitorHeight: 1080,
        monitorScaleFactor: 1,
      },
      {
        id: "window:blank",
        title: "   ",
        appName: "Explorer",
        monitorX: 0,
        monitorY: 0,
        monitorWidth: 1920,
        monitorHeight: 1080,
        monitorScaleFactor: 1,
      },
    ],
  };

  const normalized = normalizeCaptureSources(raw);
  assert.deepEqual(
    normalized.monitors.map((m) => ({
      id: m.id,
      name: m.name,
      isPrimary: m.isPrimary,
      role: formatMonitorRole(m.isPrimary),
    })),
    [
      { id: "monitor:primary", name: "Display 1", isPrimary: true, role: "Main" },
      { id: "monitor:left", name: "Display 3", isPrimary: false, role: "External" },
      { id: "monitor:right", name: "Display 2", isPrimary: false, role: "External" },
    ]
  );

  assert.deepEqual(
    normalized.windows.map((w) => ({ id: w.id, title: w.title, appName: w.appName })),
    [{ id: "window:1", title: "Triage App", appName: "Code" }]
  );

  assert.deepEqual(normalizeCaptureSources(null), { monitors: [], windows: [] });
});

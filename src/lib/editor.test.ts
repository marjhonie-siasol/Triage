import test from "node:test";
import assert from "node:assert/strict";
import { formatSessionMetaItems, nextPlayFlash } from "./editor.ts";

test("formatSessionMetaItems formats resolution, FPS, and uppercase System audio ON/OFF", () => {
  assert.deepEqual(
    formatSessionMetaItems({
      resolution: "1080p",
      frameRate: 60,
      systemAudio: true,
    }),
    ["1080p", "60 fps", "System audio ON"]
  );

  assert.deepEqual(
    formatSessionMetaItems({
      resolution: "1440p",
      frameRate: 30,
      systemAudio: false,
    }),
    ["1440p", "30 fps", "System audio OFF"]
  );
});

test("formatSessionMetaItems omits missing or legacy null metadata cleanly", () => {
  assert.deepEqual(
    formatSessionMetaItems({
      resolution: "2160p",
      frameRate: 60,
      systemAudio: null,
    }),
    ["2160p", "60 fps"]
  );

  assert.deepEqual(
    formatSessionMetaItems({
      resolution: undefined,
      frameRate: undefined,
      systemAudio: undefined,
    }),
    []
  );

  assert.deepEqual(
    formatSessionMetaItems({
      resolution: null,
      frameRate: null,
      systemAudio: true,
    }),
    ["System audio ON"]
  );
});

test("nextPlayFlash maps click transitions to play/pause icons with monotonic ids", () => {
  const first = nextPlayFlash(0, true);
  assert.deepEqual(first, { id: 1, icon: "play" });

  const second = nextPlayFlash(first.id, false);
  assert.deepEqual(second, { id: 2, icon: "pause" });

  const third = nextPlayFlash(second.id, true);
  assert.deepEqual(third, { id: 3, icon: "play" });
});

test("nextPlayFlash handles negative or non-finite counters defensively", () => {
  assert.deepEqual(nextPlayFlash(-5, true), { id: 1, icon: "play" });
  assert.deepEqual(nextPlayFlash(Number.NaN, false), { id: 1, icon: "pause" });
  assert.deepEqual(nextPlayFlash(Number.POSITIVE_INFINITY, true), {
    id: 1,
    icon: "play",
  });
});

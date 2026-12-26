import test from "node:test";
import assert from "node:assert/strict";
import {
  formatBytes,
  formatSystemAudioLabel,
  formatSystemAudioState,
} from "./format.ts";

test("formatBytes formats bytes, KB, MB, and GB cleanly", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(Math.round(14.2 * 1024)), "14.2 KB");
  assert.equal(formatBytes(Math.round(1.8 * 1024 * 1024)), "1.8 MB");
  assert.equal(formatBytes(Math.round(1.25 * 1024 * 1024 * 1024)), "1.25 GB");
});

test("formatBytes handles negative, NaN, and non-finite inputs defensively", () => {
  assert.equal(formatBytes(-1), "0 B");
  assert.equal(formatBytes(-999999), "0 B");
  assert.equal(formatBytes(Number.NaN), "0 B");
  assert.equal(formatBytes(Number.POSITIVE_INFINITY), "0 B");
  assert.equal(formatBytes(Number.NEGATIVE_INFINITY), "0 B");
});

test("formatSystemAudioState formats uppercase ON and OFF", () => {
  assert.equal(formatSystemAudioState(true), "ON");
  assert.equal(formatSystemAudioState(false), "OFF");
});

test("formatSystemAudioLabel formats uppercase System audio ON and OFF", () => {
  assert.equal(formatSystemAudioLabel(true), "System audio ON");
  assert.equal(formatSystemAudioLabel(false), "System audio OFF");
});

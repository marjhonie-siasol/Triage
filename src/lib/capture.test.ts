import test from "node:test";
import assert from "node:assert/strict";
import { pickRecordingFormat } from "./capture.ts";

test("pickRecordingFormat prefers MP4 codecs in priority order", () => {
  const fullSupport = pickRecordingFormat(() => true);
  assert.deepEqual(fullSupport, {
    mimeType: "video/mp4;codecs=avc1.42E01E",
    extension: "mp4",
  });

  const genericAvc = pickRecordingFormat(
    (type) => type === "video/mp4;codecs=avc1" || type.startsWith("video/webm")
  );
  assert.deepEqual(genericAvc, {
    mimeType: "video/mp4;codecs=avc1",
    extension: "mp4",
  });

  const containerOnlyMp4 = pickRecordingFormat(
    (type) => type === "video/mp4" || type === "video/webm;codecs=vp9"
  );
  assert.deepEqual(containerOnlyMp4, {
    mimeType: "video/mp4",
    extension: "mp4",
  });
});

test("pickRecordingFormat falls back cleanly to WebM when MP4 is unsupported", () => {
  const vp9 = pickRecordingFormat((type) => type.startsWith("video/webm"));
  assert.deepEqual(vp9, {
    mimeType: "video/webm;codecs=vp9",
    extension: "webm",
  });

  const vp8 = pickRecordingFormat(
    (type) => type === "video/webm;codecs=vp8" || type === "video/webm"
  );
  assert.deepEqual(vp8, {
    mimeType: "video/webm;codecs=vp8",
    extension: "webm",
  });

  const noneSupported = pickRecordingFormat(() => false);
  assert.deepEqual(noneSupported, {
    mimeType: "",
    extension: "webm",
  });
});

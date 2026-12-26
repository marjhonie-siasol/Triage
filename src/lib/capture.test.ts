import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDisplayMediaOptions,
  createMediaRecorder,
  pickRecordingFormat,
} from "./capture.ts";
import type { RecordingResolution } from "./settings.ts";

test("pickRecordingFormat (video-only) prefers MP4 codecs in priority order", () => {
  const fullSupport = pickRecordingFormat(false, () => true);
  assert.deepEqual(fullSupport, {
    mimeType: "video/mp4;codecs=avc1.42E01E",
    extension: "mp4",
  });

  const genericAvc = pickRecordingFormat(
    false,
    (type) => type === "video/mp4;codecs=avc1" || type.startsWith("video/webm")
  );
  assert.deepEqual(genericAvc, {
    mimeType: "video/mp4;codecs=avc1",
    extension: "mp4",
  });

  const containerOnlyMp4 = pickRecordingFormat(
    false,
    (type) => type === "video/mp4" || type === "video/webm;codecs=vp9"
  );
  assert.deepEqual(containerOnlyMp4, {
    mimeType: "video/mp4",
    extension: "mp4",
  });
});

test("pickRecordingFormat (video-only) falls back cleanly to WebM when MP4 is unsupported", () => {
  const vp9 = pickRecordingFormat(false, (type) => type.startsWith("video/webm"));
  assert.deepEqual(vp9, {
    mimeType: "video/webm;codecs=vp9",
    extension: "webm",
  });

  const vp8 = pickRecordingFormat(
    false,
    (type) => type === "video/webm;codecs=vp8" || type === "video/webm"
  );
  assert.deepEqual(vp8, {
    mimeType: "video/webm;codecs=vp8",
    extension: "webm",
  });

  const bareWebm = pickRecordingFormat(false, (type) => type === "video/webm");
  assert.deepEqual(bareWebm, {
    mimeType: "video/webm",
    extension: "webm",
  });

  const noneSupported = pickRecordingFormat(false, () => false);
  assert.deepEqual(noneSupported, {
    mimeType: "",
    extension: "webm",
  });
});

test("pickRecordingFormat (audio+video) prefers MP4+AAC codecs in priority order", () => {
  const fullSupport = pickRecordingFormat(true, () => true);
  assert.deepEqual(fullSupport, {
    mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    extension: "mp4",
  });

  const genericAvcAac = pickRecordingFormat(
    true,
    (type) => type === "video/mp4;codecs=avc1,mp4a.40.2" || type.startsWith("video/webm")
  );
  assert.deepEqual(genericAvcAac, {
    mimeType: "video/mp4;codecs=avc1,mp4a.40.2",
    extension: "mp4",
  });

  const containerOnlyMp4 = pickRecordingFormat(
    true,
    (type) => type === "video/mp4" || type === "video/webm;codecs=vp9,opus"
  );
  assert.deepEqual(containerOnlyMp4, {
    mimeType: "video/mp4",
    extension: "mp4",
  });
});

test("pickRecordingFormat (audio+video) falls back cleanly to WebM+Opus and bare containers", () => {
  const vp9Opus = pickRecordingFormat(true, (type) => type.startsWith("video/webm"));
  assert.deepEqual(vp9Opus, {
    mimeType: "video/webm;codecs=vp9,opus",
    extension: "webm",
  });

  const vp8Opus = pickRecordingFormat(
    true,
    (type) => type === "video/webm;codecs=vp8,opus" || type === "video/webm"
  );
  assert.deepEqual(vp8Opus, {
    mimeType: "video/webm;codecs=vp8,opus",
    extension: "webm",
  });

  const bareWebm = pickRecordingFormat(true, (type) => type === "video/webm");
  assert.deepEqual(bareWebm, {
    mimeType: "video/webm",
    extension: "webm",
  });

  const noneSupported = pickRecordingFormat(true, () => false);
  assert.deepEqual(noneSupported, {
    mimeType: "",
    extension: "webm",
  });
});

test("createMediaRecorder passes audioBitsPerSecond when hasAudio is true and falls back on constructor errors", () => {
  const attempts: Array<MediaRecorderOptions | undefined> = [];

  class FakeMediaRecorder {
    mimeType: string;
    constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
      attempts.push(options);
      if (options?.mimeType?.startsWith("video/mp4")) {
        throw new Error("NotSupportedError");
      }
      this.mimeType = options?.mimeType ?? "video/webm";
    }
  }

  const fakeStream = {} as MediaStream;
  const result = createMediaRecorder(
    fakeStream,
    true,
    () => true,
    FakeMediaRecorder as unknown as typeof MediaRecorder
  );

  assert.deepEqual(result.format, {
    mimeType: "video/webm;codecs=vp9,opus",
    extension: "webm",
  });
  assert.deepEqual(
    attempts.map((a) => a?.mimeType),
    [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4;codecs=avc1,mp4a.40.2",
      "video/mp4",
      "video/webm;codecs=vp9,opus",
    ]
  );
  for (const attempt of attempts) {
    assert.equal(attempt?.videoBitsPerSecond, 4_000_000);
    assert.equal(attempt?.audioBitsPerSecond, 128_000);
  }
});

test("createMediaRecorder omits audioBitsPerSecond when hasAudio is false", () => {
  const attempts: Array<MediaRecorderOptions | undefined> = [];

  class FakeMediaRecorder {
    mimeType: string;
    constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
      attempts.push(options);
      this.mimeType = options?.mimeType ?? "video/mp4";
    }
  }

  const fakeStream = {} as MediaStream;
  const result = createMediaRecorder(
    fakeStream,
    false,
    () => true,
    FakeMediaRecorder as unknown as typeof MediaRecorder
  );

  assert.deepEqual(result.format, {
    mimeType: "video/mp4;codecs=avc1.42E01E",
    extension: "mp4",
  });
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0]?.videoBitsPerSecond, 4_000_000);
  assert.equal(attempts[0]?.audioBitsPerSecond, undefined);
});

test("buildDisplayMediaOptions maps resolution presets and preserves system-audio-only constraints", () => {
  const cases: Array<{ res: RecordingResolution; width: number; height: number }> = [
    { res: "1080p", width: 1920, height: 1080 },
    { res: "1440p", width: 2560, height: 1440 },
    { res: "2160p", width: 3840, height: 2160 },
  ];

  for (const { res, width, height } of cases) {
    const opts = buildDisplayMediaOptions(res) as DisplayMediaStreamOptions & {
      systemAudio?: string;
    };
    assert.deepEqual(opts.video, {
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: 30, max: 30 },
    });
    assert.deepEqual(opts.audio, {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
    assert.equal(opts.systemAudio, "include");
  }

  // Default falls back to 1080p.
  const defaultOpts = buildDisplayMediaOptions();
  assert.deepEqual(defaultOpts.video, {
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    frameRate: { ideal: 30, max: 30 },
  });
});

test("createMediaRecorder maps resolution presets to expected videoBitsPerSecond", () => {
  const expectedBitrates: Record<RecordingResolution, number> = {
    "1080p": 4_000_000,
    "1440p": 7_000_000,
    "2160p": 12_000_000,
  };

  for (const [res, expectedBps] of Object.entries(expectedBitrates) as Array<
    [RecordingResolution, number]
  >) {
    const attempts: Array<MediaRecorderOptions | undefined> = [];

    class FakeMediaRecorder {
      mimeType: string;
      constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        attempts.push(options);
        this.mimeType = options?.mimeType ?? "video/mp4";
      }
    }

    createMediaRecorder(
      {} as MediaStream,
      false,
      () => true,
      FakeMediaRecorder as unknown as typeof MediaRecorder,
      res
    );

    assert.equal(attempts.length, 1);
    assert.equal(attempts[0]?.videoBitsPerSecond, expectedBps);
  }
});

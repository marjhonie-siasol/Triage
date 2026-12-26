import test from "node:test";
import assert from "node:assert/strict";
import {
  applySettingsToDocument,
  DEFAULT_SETTINGS,
  emitSettingsChanged,
  getResolutionSpec,
  loadSettings,
  RESOLUTION_SPECS,
  sanitizeSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  type RecordingResolution,
} from "./settings.ts";

class MemoryStorage implements Pick<Storage, "getItem" | "setItem"> {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

test("DEFAULT_SETTINGS has exact required defaults", () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    resolution: "1080p",
    theme: "dark",
    uiSize: "small",
  });
});

test("RESOLUTION_SPECS and getResolutionSpec map 1080p, 1440p, and 2160p accurately", () => {
  assert.deepEqual(RESOLUTION_SPECS["1080p"], {
    width: 1920,
    height: 1080,
    videoBitsPerSecond: 4_000_000,
    label: "1080p",
  });
  assert.deepEqual(RESOLUTION_SPECS["1440p"], {
    width: 2560,
    height: 1440,
    videoBitsPerSecond: 7_000_000,
    label: "1440p",
  });
  assert.deepEqual(RESOLUTION_SPECS["2160p"], {
    width: 3840,
    height: 2160,
    videoBitsPerSecond: 12_000_000,
    label: "2160p",
  });

  assert.deepEqual(getResolutionSpec(), RESOLUTION_SPECS["1080p"]);
  assert.deepEqual(getResolutionSpec("1440p"), RESOLUTION_SPECS["1440p"]);
  assert.deepEqual(getResolutionSpec("2160p"), RESOLUTION_SPECS["2160p"]);
  assert.deepEqual(
    getResolutionSpec("4k" as unknown as RecordingResolution),
    RESOLUTION_SPECS["1080p"]
  );
});

test("sanitizeSettings validates every field and falls back to defaults on invalid values", () => {
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings("invalid"), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings(["1440p", "light", "large"]), DEFAULT_SETTINGS);

  assert.deepEqual(
    sanitizeSettings({
      resolution: "1440p",
      theme: "light",
      uiSize: "large",
    }),
    {
      resolution: "1440p",
      theme: "light",
      uiSize: "large",
    }
  );

  // Unknown enum values such as "system" theme, "720p" resolution, or "xlarge" UI size fall back.
  assert.deepEqual(
    sanitizeSettings({
      resolution: "720p",
      theme: "system",
      uiSize: "xlarge",
    }),
    DEFAULT_SETTINGS
  );

  // Partial valid fields are preserved while invalid ones fall back individually.
  assert.deepEqual(
    sanitizeSettings({
      resolution: "2160p",
      theme: "auto",
      uiSize: "medium",
    }),
    {
      resolution: "2160p",
      theme: "dark",
      uiSize: "medium",
    }
  );
});

test("loadSettings and saveSettings handle missing, valid, corrupted, and throwing storage", () => {
  const storage = new MemoryStorage();
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS);

  const saved = saveSettings(
    { resolution: "2160p", theme: "light", uiSize: "medium" },
    storage
  );
  assert.deepEqual(saved, {
    resolution: "2160p",
    theme: "light",
    uiSize: "medium",
  });
  assert.deepEqual(loadSettings(storage), saved);

  // Corrupted JSON falls back cleanly.
  storage.setItem(SETTINGS_STORAGE_KEY, "{not-valid-json");
  assert.deepEqual(loadSettings(storage), DEFAULT_SETTINGS);

  // Unknown stored values are sanitized on load.
  storage.setItem(
    SETTINGS_STORAGE_KEY,
    JSON.stringify({ resolution: "8k", theme: "light", uiSize: 42 })
  );
  assert.deepEqual(loadSettings(storage), {
    resolution: "1080p",
    theme: "light",
    uiSize: "small",
  });

  // Throwing storage fails gracefully without throwing.
  const brokenStorage = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota exceeded");
    },
  };
  assert.deepEqual(loadSettings(brokenStorage), DEFAULT_SETTINGS);
  assert.deepEqual(
    saveSettings({ resolution: "1440p", theme: "dark", uiSize: "large" }, brokenStorage),
    { resolution: "1440p", theme: "dark", uiSize: "large" }
  );
});

test("applySettingsToDocument sets data-theme and data-ui-size on documentElement", () => {
  const fakeDoc = {
    documentElement: {
      dataset: {} as DOMStringMap,
    },
  } as unknown as Document;

  applySettingsToDocument(
    { resolution: "1440p", theme: "light", uiSize: "large" },
    fakeDoc
  );

  assert.equal(fakeDoc.documentElement.dataset.theme, "light");
  assert.equal(fakeDoc.documentElement.dataset.uiSize, "large");
});

test("emitSettingsChanged is safe in non-Tauri test environments", async () => {
  await assert.doesNotReject(() => emitSettingsChanged(DEFAULT_SETTINGS));
});

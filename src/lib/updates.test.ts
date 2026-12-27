import test from "node:test";
import assert from "node:assert/strict";
import {
  GITHUB_RELEASES_API_URL,
  GITHUB_RELEASES_PAGE_URL,
  SEEN_UPDATE_VERSION_KEY,
  UPDATE_CHECK_INITIAL_DELAY_MS,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_FETCH_TIMEOUT_MS,
  UPDATE_FOCUS_COOLDOWN_MS,
  UPDATE_RATE_LIMIT_FALLBACK_MS,
  UPDATE_RATE_LIMIT_MAX_MS,
  UPDATE_RATE_LIMIT_MIN_MS,
  applyUpdateCheckResult,
  checkForUpdate,
  checkForUpdateResult,
  compareSemver,
  computeRateLimitBackoffMs,
  formatUpdateTooltip,
  isUpdateUnseen,
  loadSeenUpdateVersion,
  parseSemver,
  parseUpdatePriority,
  resolveLatestUpdate,
  sanitizeReleaseUrl,
  saveSeenUpdateVersion,
  type UpdateInfo,
} from "./updates.ts";

test("exported constants match v1.0.0 fast standby polling contract", () => {
  assert.equal(
    GITHUB_RELEASES_API_URL,
    "https://api.github.com/repos/marjhonie-siasol/Triage/releases?per_page=10"
  );
  assert.equal(
    GITHUB_RELEASES_PAGE_URL,
    "https://github.com/marjhonie-siasol/Triage/releases"
  );
  assert.equal(SEEN_UPDATE_VERSION_KEY, "triage.updates.seenVersion");
  assert.equal(UPDATE_CHECK_INITIAL_DELAY_MS, 2_000);
  assert.equal(UPDATE_CHECK_INTERVAL_MS, 90_000);
  assert.equal(UPDATE_FOCUS_COOLDOWN_MS, 60_000);
  assert.equal(UPDATE_FETCH_TIMEOUT_MS, 6_000);
  assert.equal(UPDATE_RATE_LIMIT_MIN_MS, 60_000);
  assert.equal(UPDATE_RATE_LIMIT_FALLBACK_MS, 15 * 60 * 1000);
  assert.equal(UPDATE_RATE_LIMIT_MAX_MS, 60 * 60 * 1000);
});

test("parseSemver handles v-prefixed, plain, prerelease, and rejects malformed tags", () => {
  assert.deepEqual(parseSemver("0.1.0"), { major: 0, minor: 1, patch: 0 });
  assert.deepEqual(parseSemver("v0.2.0"), { major: 0, minor: 2, patch: 0 });
  assert.deepEqual(parseSemver("V0.10.0"), { major: 0, minor: 10, patch: 0 });
  assert.deepEqual(parseSemver("  v1.2.3+build.42  "), {
    major: 1,
    minor: 2,
    patch: 3,
  });
  assert.deepEqual(parseSemver("v0.2.0-beta.1"), {
    major: 0,
    minor: 2,
    patch: 0,
    prerelease: ["beta", 1],
  });

  const invalid = [
    "",
    "   ",
    "latest",
    "v1.2",
    "v1.2.x",
    "vv1.0.0",
    "-1.0.0",
    "01.2.3",
    "1.2.3-01",
    "99999999999999999999999.0.0",
    "1.2.3.4",
    "v0.2.0-",
  ];
  for (const tag of invalid) {
    assert.equal(
      parseSemver(tag),
      null,
      `expected invalid tag to return null: ${tag}`
    );
  }
});

test("compareSemver orders core and prerelease versions accurately", () => {
  const ordered = [
    "0.0.9",
    "0.1.0",
    "0.2.0-alpha.1",
    "0.2.0-beta.1",
    "0.2.0-beta.2",
    "0.2.0-beta.10",
    "0.2.0-rc.1",
    "0.2.0",
    "0.10.0",
    "1.0.0",
    "1.1.0",
    "1.2.0",
  ].map((v) => {
    const parsed = parseSemver(v);
    assert.ok(parsed, `expected ${v} to parse`);
    return parsed;
  });

  for (let i = 0; i < ordered.length; i += 1) {
    assert.equal(compareSemver(ordered[i], ordered[i]), 0);
    for (let j = i + 1; j < ordered.length; j += 1) {
      assert.equal(compareSemver(ordered[i], ordered[j]), -1);
      assert.equal(compareSemver(ordered[j], ordered[i]), 1);
    }
  }
});

test("parseUpdatePriority defaults to optional and recognizes recommended keywords", () => {
  assert.equal(parseUpdatePriority(null), "optional");
  assert.equal(parseUpdatePriority(undefined), "optional");
  assert.equal(parseUpdatePriority(""), "optional");
  assert.equal(
    parseUpdatePriority("Update type: Optional\n\nMinor tweaks."),
    "optional"
  );
  assert.equal(
    parseUpdatePriority("This release fixes a critical audio bug in plain prose."),
    "optional"
  );

  const recommendedBodies = [
    "Update type: Recommended\n\nFixes capture stability.",
    "update type: recommended",
    "UPDATE TYPE: CRITICAL",
    "Update priority: Important",
    "Update type: Crucial",
    "**Update type:** Recommended",
    "**Update type: Critical**",
    "- **Update priority:** Important (fixes freeze)",
    "> Update type: Crucial",
  ];
  for (const body of recommendedBodies) {
    assert.equal(
      parseUpdatePriority(body),
      "recommended",
      `expected recommended priority for: ${body}`
    );
  }

  assert.equal(
    parseUpdatePriority(
      "Update type: Optional\n\nExample:\nUpdate type: Recommended"
    ),
    "optional"
  );
});

test("sanitizeReleaseUrl enforces exact Triage Releases allowlist and falls back safely", () => {
  assert.equal(
    sanitizeReleaseUrl(GITHUB_RELEASES_PAGE_URL),
    GITHUB_RELEASES_PAGE_URL
  );
  assert.equal(
    sanitizeReleaseUrl(`${GITHUB_RELEASES_PAGE_URL}/`),
    GITHUB_RELEASES_PAGE_URL
  );
  assert.equal(
    sanitizeReleaseUrl(`${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0`),
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0`
  );
  assert.equal(
    sanitizeReleaseUrl(`${GITHUB_RELEASES_PAGE_URL}/tag/v1.0.0`),
    `${GITHUB_RELEASES_PAGE_URL}/tag/v1.0.0`
  );
  assert.equal(
    sanitizeReleaseUrl(`${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0-beta.1`),
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0-beta.1`
  );

  const unsafeInputs: unknown[] = [
    null,
    undefined,
    123,
    "",
    "http://github.com/marjhonie-siasol/Triage/releases/tag/v0.2.0",
    "javascript:alert(1)",
    "file:///C:/Windows/win.ini",
    "https://evil.example/marjhonie-siasol/Triage/releases/tag/v0.2.0",
    "https://github.com/other/Triage/releases/tag/v0.2.0",
    `${GITHUB_RELEASES_PAGE_URL}/tag/`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/.`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/..`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0/../evil`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0..v0.3.0`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/a/b`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0?foo=bar`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0#frag`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0&calc`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0%20`,
    ` ${GITHUB_RELEASES_PAGE_URL}`,
    `${GITHUB_RELEASES_PAGE_URL}/tag/${"a".repeat(65)}`,
  ];

  for (const input of unsafeInputs) {
    assert.equal(
      sanitizeReleaseUrl(input),
      GITHUB_RELEASES_PAGE_URL,
      `expected fallback for unsafe URL: ${String(input)}`
    );
  }
});

test("resolveLatestUpdate excludes drafts, includes Beta prereleases, and picks highest from unsorted list", () => {
  const releases = [
    {
      tag_name: "v0.2.0",
      name: "Triage v0.2.0 Beta",
      body: "Update type: Optional\n\nNew features.",
      html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0`,
      draft: false,
      prerelease: true,
    },
    {
      tag_name: "v9.9.9",
      name: "Unpublished Draft",
      body: "Update type: Critical",
      html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v9.9.9`,
      draft: true,
      prerelease: false,
    },
    {
      tag_name: "not-a-semver",
      name: "Nightly",
      body: "",
      html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/nightly`,
      draft: false,
      prerelease: true,
    },
    {
      tag_name: "v0.10.0",
      name: "  Triage v0.10.0 Beta  ",
      body: "**Update type:** Recommended\n\nImportant capture fix.",
      html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.10.0`,
      draft: false,
      prerelease: true,
    },
    {
      tag_name: "v0.1.0",
      name: "Triage v0.1.0",
      body: "",
      html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.1.0`,
      draft: false,
      prerelease: true,
    },
  ];

  const update = resolveLatestUpdate("0.1.0", releases);
  assert.deepEqual(update, {
    currentVersion: "0.1.0",
    latestVersion: "0.10.0",
    tagName: "v0.10.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.10.0`,
    priority: "recommended",
    isPrerelease: true,
    title: "Triage v0.10.0 Beta",
  });

  // Up-to-date returns null
  assert.equal(resolveLatestUpdate("0.10.0", releases), null);
  assert.equal(resolveLatestUpdate("1.0.0", releases), null);

  // Invalid current version or non-array releases returns null
  assert.equal(resolveLatestUpdate("invalid", releases), null);
  assert.equal(resolveLatestUpdate("0.1.0", { message: "not an array" }), null);
});

test("resolveLatestUpdate falls back to safe URL on spoofed html_url and tagName on empty title", () => {
  const update = resolveLatestUpdate("0.1.0", [
    {
      tag_name: "v0.2.0",
      name: "   ",
      body: null,
      html_url: "https://evil.example/phish",
      draft: false,
      prerelease: true,
    },
  ]);

  assert.deepEqual(update, {
    currentVersion: "0.1.0",
    latestVersion: "0.2.0",
    tagName: "v0.2.0",
    url: GITHUB_RELEASES_PAGE_URL,
    priority: "optional",
    isPrerelease: true,
    title: "v0.2.0",
  });
});

test("checkForUpdate sends unauthenticated omit-credentials request, captures ETag, and sends If-None-Match", async () => {
  const calls: Array<{
    url: string | URL | Request;
    init: RequestInit | undefined;
  }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    calls.push({ url: input, init });
    const reqHeaders = new Headers(init?.headers);
    if (reqHeaders.get("if-none-match") === 'W/"etag-v1"') {
      return new Response(null, {
        status: 304,
        headers: { ETag: 'W/"etag-v1"' },
      });
    }

    return new Response(
      JSON.stringify([
        {
          tag_name: "v1.1.0",
          name: "Triage v1.1.0",
          body: "Update type: Optional",
          html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v1.1.0`,
          draft: false,
          prerelease: false,
        },
      ]),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          ETag: 'W/"etag-v1"',
        },
      }
    );
  };

  // Backwards-compatible positional fetchImpl overload still works
  const firstResult = await checkForUpdateResult("1.0.0", mockFetch);
  assert.equal(firstResult.status, "update");
  assert.equal(firstResult.etag, 'W/"etag-v1"');
  if (firstResult.status === "update") {
    assert.equal(firstResult.update.latestVersion, "1.1.0");
    assert.equal(firstResult.update.priority, "optional");
  }

  assert.equal(calls[0].url, GITHUB_RELEASES_API_URL);
  assert.equal(calls[0].init?.credentials, "omit");
  assert.equal(calls[0].init?.cache, "no-cache");
  assert.ok(calls[0].init?.signal instanceof AbortSignal);

  const firstHeaders = new Headers(calls[0].init?.headers);
  assert.equal(firstHeaders.get("accept"), "application/vnd.github+json");
  assert.equal(firstHeaders.get("authorization"), null);
  assert.equal(firstHeaders.get("if-none-match"), null);

  // Follow-up conditional check with options object sends If-None-Match and receives 304
  const secondResult = await checkForUpdateResult("1.0.0", {
    etag: firstResult.etag,
    fetchImpl: mockFetch,
  });
  assert.deepEqual(secondResult, {
    status: "not-modified",
    etag: 'W/"etag-v1"',
  });

  const secondHeaders = new Headers(calls[1].init?.headers);
  assert.equal(secondHeaders.get("if-none-match"), 'W/"etag-v1"');
  assert.equal(secondHeaders.get("authorization"), null);

  // Up-to-date captures ETag too
  const upToDate = await checkForUpdateResult("1.1.0", mockFetch);
  assert.deepEqual(upToDate, {
    status: "up-to-date",
    etag: 'W/"etag-v1"',
  });
  assert.equal(await checkForUpdate("1.1.0", mockFetch), null);
});

test("304 Not Modified falls back to sent ETag if response omits ETag header", async () => {
  const mockFetch: typeof fetch = async () =>
    new Response(null, { status: 304 });

  const result = await checkForUpdateResult("1.0.0", {
    etag: '"abc123"',
    fetchImpl: mockFetch,
  });

  assert.deepEqual(result, {
    status: "not-modified",
    etag: '"abc123"',
  });
});

test("computeRateLimitBackoffMs calculates reset delta, clamps min/max, and falls back to 15 min", () => {
  const nowMs = 1_700_000_000_000; // epoch sec = 1_700_000_000

  // Exact reset 5 minutes in the future -> 300_000 ms
  assert.equal(
    computeRateLimitBackoffMs(
      new Headers({ "x-ratelimit-reset": String(1_700_000_300) }),
      nowMs
    ),
    300_000
  );

  // Reset in the past or < 60s -> clamped to 60_000 ms
  assert.equal(
    computeRateLimitBackoffMs(
      new Headers({ "x-ratelimit-reset": String(1_700_000_010) }),
      nowMs
    ),
    UPDATE_RATE_LIMIT_MIN_MS
  );
  assert.equal(
    computeRateLimitBackoffMs(
      new Headers({ "x-ratelimit-reset": String(1_699_999_000) }),
      nowMs
    ),
    UPDATE_RATE_LIMIT_MIN_MS
  );

  // Reset far in the future (> 60 min) -> capped at 60 min
  assert.equal(
    computeRateLimitBackoffMs(
      new Headers({ "x-ratelimit-reset": String(1_700_050_000) }),
      nowMs
    ),
    UPDATE_RATE_LIMIT_MAX_MS
  );

  // Retry-After header when x-ratelimit-reset missing
  assert.equal(
    computeRateLimitBackoffMs(new Headers({ "retry-after": "180" }), nowMs),
    180_000
  );

  // Missing or malformed headers -> 15 min fallback
  assert.equal(
    computeRateLimitBackoffMs(new Headers(), nowMs),
    UPDATE_RATE_LIMIT_FALLBACK_MS
  );
  assert.equal(
    computeRateLimitBackoffMs(
      new Headers({ "x-ratelimit-reset": "not-a-number" }),
      nowMs
    ),
    UPDATE_RATE_LIMIT_FALLBACK_MS
  );
  assert.equal(
    computeRateLimitBackoffMs(null, nowMs),
    UPDATE_RATE_LIMIT_FALLBACK_MS
  );
});

test("checkForUpdateResult handles HTTP 403/429 and x-ratelimit-remaining: 0 backoff cleanly", async () => {
  const nowMs = 1_700_000_000_000;
  const resetSec = 1_700_000_420; // 420s ahead

  // HTTP 403 with x-ratelimit-reset
  for (const status of [403, 429]) {
    const rateLimitedFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
        status,
        headers: {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(resetSec),
        },
      });

    const result = await checkForUpdateResult("1.0.0", {
      etag: '"prev-etag"',
      fetchImpl: rateLimitedFetch,
      nowMs,
    });
    assert.deepEqual(
      result,
      {
        status: "rate-limited",
        retryAfterMs: 420_000,
        etag: '"prev-etag"',
      },
      `expected rate-limited status for HTTP ${status}`
    );
    assert.equal(await checkForUpdate("1.0.0", rateLimitedFetch), null);
  }

  // HTTP 403 without x-ratelimit-reset falls back to 15 min
  const noHeader403Fetch: typeof fetch = async () =>
    new Response(JSON.stringify({ message: "rate limited" }), { status: 403 });
  assert.deepEqual(
    await checkForUpdateResult("1.0.0", {
      fetchImpl: noHeader403Fetch,
      nowMs,
    }),
    {
      status: "rate-limited",
      retryAfterMs: UPDATE_RATE_LIMIT_FALLBACK_MS,
      etag: null,
    }
  );

  // HTTP 200 with x-ratelimit-remaining: 0 preserves update result AND attaches retryAfterMs
  const lastAllowedFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify([
        {
          tag_name: "v1.1.0",
          name: "Triage v1.1.0",
          body: "Update type: Optional",
          html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v1.1.0`,
          draft: false,
          prerelease: false,
        },
      ]),
      {
        status: 200,
        headers: {
          ETag: '"fresh-etag"',
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(resetSec),
        },
      }
    );

  const okWithZeroRemaining = await checkForUpdateResult("1.0.0", {
    fetchImpl: lastAllowedFetch,
    nowMs,
  });
  assert.equal(okWithZeroRemaining.status, "update");
  if (okWithZeroRemaining.status === "update") {
    assert.equal(okWithZeroRemaining.update.latestVersion, "1.1.0");
    assert.equal(okWithZeroRemaining.etag, '"fresh-etag"');
    assert.equal(okWithZeroRemaining.retryAfterMs, 420_000);
  }
});

test("checkForUpdate fails silently on network error, timeout abort, HTTP 500, and bad JSON", async () => {
  // Network rejection
  const failingFetch: typeof fetch = async () => {
    throw new Error("ENOTFOUND");
  };
  assert.deepEqual(await checkForUpdateResult("0.1.0", failingFetch), {
    status: "error",
  });
  assert.equal(await checkForUpdate("0.1.0", failingFetch), null);

  // HTTP 500
  const status500Fetch: typeof fetch = async () =>
    new Response(JSON.stringify({ message: "error" }), { status: 500 });
  assert.deepEqual(await checkForUpdateResult("0.1.0", status500Fetch), {
    status: "error",
  });
  assert.equal(await checkForUpdate("0.1.0", status500Fetch), null);

  // Malformed JSON
  const badJsonFetch: typeof fetch = async () =>
    new Response("{not-valid-json", { status: 200 });
  assert.deepEqual(await checkForUpdateResult("0.1.0", badJsonFetch), {
    status: "error",
  });
  assert.equal(await checkForUpdate("0.1.0", badJsonFetch), null);

  // Non-array JSON body on HTTP 200
  const objectJsonFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ message: "unexpected" }), { status: 200 });
  assert.deepEqual(await checkForUpdateResult("0.1.0", objectJsonFetch), {
    status: "error",
  });

  // Timeout abort
  let aborted = false;
  const hangingFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("Aborted", "AbortError"));
      });
    });

  const timedOut = await checkForUpdateResult("0.1.0", hangingFetch, 25);
  assert.deepEqual(timedOut, { status: "error" });
  assert.equal(aborted, true);

  // Invalid currentVersion never calls fetch
  let called = false;
  const spyFetch: typeof fetch = async () => {
    called = true;
    return new Response("[]", { status: 200 });
  };
  assert.deepEqual(await checkForUpdateResult("not-valid", spyFetch), {
    status: "error",
  });
  assert.equal(called, false);
});

test("loadSeenUpdateVersion and saveSeenUpdateVersion persist normalized semver defensively", () => {
  const backing = new Map<string, string>();
  const memoryStorage = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => {
      backing.set(key, value);
    },
  };

  assert.equal(loadSeenUpdateVersion(memoryStorage), null);
  assert.equal(loadSeenUpdateVersion(null), null);

  // Saves normalized version (strips leading v)
  saveSeenUpdateVersion("v1.1.0", memoryStorage);
  assert.equal(backing.get(SEEN_UPDATE_VERSION_KEY), "1.1.0");
  assert.equal(loadSeenUpdateVersion(memoryStorage), "1.1.0");

  // Rejects invalid version without overwriting valid state
  saveSeenUpdateVersion("not-a-semver", memoryStorage);
  assert.equal(loadSeenUpdateVersion(memoryStorage), "1.1.0");

  // Corrupt stored value returns null safely
  backing.set(SEEN_UPDATE_VERSION_KEY, "corrupt!!!");
  assert.equal(loadSeenUpdateVersion(memoryStorage), null);

  // Throwing storage fails silently
  const throwingStorage = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(loadSeenUpdateVersion(throwingStorage), null);
  assert.doesNotThrow(() => saveSeenUpdateVersion("1.2.0", throwingStorage));
  assert.doesNotThrow(() => saveSeenUpdateVersion("1.2.0", null));
});

test("isUpdateUnseen dismisses clicked version and reappears when a newer version ships", () => {
  const v110: UpdateInfo = {
    currentVersion: "1.0.0",
    latestVersion: "1.1.0",
    tagName: "v1.1.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v1.1.0`,
    priority: "optional",
    isPrerelease: false,
    title: "Triage v1.1.0",
  };
  const v120: UpdateInfo = {
    ...v110,
    latestVersion: "1.2.0",
    tagName: "v1.2.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v1.2.0`,
    priority: "recommended",
    title: "Triage v1.2.0",
  };

  // No update -> never unseen
  assert.equal(isUpdateUnseen(null, null), false);
  assert.equal(isUpdateUnseen(null, "1.1.0"), false);

  // Unseen before click
  assert.equal(isUpdateUnseen(v110, null), true);
  assert.equal(isUpdateUnseen(v110, ""), true);
  assert.equal(isUpdateUnseen(v110, "invalid"), true);

  // Dismissed after clicking v1.1.0
  assert.equal(isUpdateUnseen(v110, "1.1.0"), false);
  assert.equal(isUpdateUnseen(v110, "v1.1.0"), false);
  assert.equal(isUpdateUnseen(v110, "1.2.0"), false);

  // Reappears automatically when v1.2.0 ships later
  assert.equal(isUpdateUnseen(v120, "1.1.0"), true);
});

test("formatUpdateTooltip formats optional and recommended tooltips cleanly", () => {
  const baseUpdate: UpdateInfo = {
    currentVersion: "0.1.0",
    latestVersion: "0.2.0",
    tagName: "v0.2.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0`,
    priority: "optional",
    isPrerelease: true,
    title: "Triage v0.2.0",
  };

  assert.equal(
    formatUpdateTooltip(baseUpdate),
    "Update available: v0.2.0 (Optional) — Click to view on GitHub"
  );
  assert.equal(
    formatUpdateTooltip({ ...baseUpdate, priority: "recommended" }),
    "Update available: v0.2.0 (Recommended) — Click to view on GitHub"
  );
  assert.equal(
    formatUpdateTooltip({ ...baseUpdate, latestVersion: "v0.2.0" }),
    "Update available: v0.2.0 (Optional) — Click to view on GitHub"
  );
});

test("applyUpdateCheckResult updates on new release, clears on up-to-date, and preserves state on 304/rate-limit/error", () => {
  const existingUpdate: UpdateInfo = {
    currentVersion: "1.0.0",
    latestVersion: "1.1.0",
    tagName: "v1.1.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v1.1.0`,
    priority: "optional",
    isPrerelease: false,
    title: "Triage v1.1.0",
  };
  const newerUpdate: UpdateInfo = {
    ...existingUpdate,
    latestVersion: "1.2.0",
    tagName: "v1.2.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v1.2.0`,
    priority: "recommended",
    title: "Triage v1.2.0",
  };

  assert.deepEqual(
    applyUpdateCheckResult(null, {
      status: "update",
      update: existingUpdate,
      etag: '"e1"',
    }),
    existingUpdate
  );
  assert.deepEqual(
    applyUpdateCheckResult(existingUpdate, {
      status: "update",
      update: newerUpdate,
      etag: '"e2"',
    }),
    newerUpdate
  );
  assert.deepEqual(
    applyUpdateCheckResult(existingUpdate, {
      status: "not-modified",
      etag: '"e1"',
    }),
    existingUpdate
  );
  assert.equal(
    applyUpdateCheckResult(null, { status: "not-modified", etag: '"e1"' }),
    null
  );
  assert.deepEqual(
    applyUpdateCheckResult(existingUpdate, {
      status: "rate-limited",
      retryAfterMs: 300_000,
      etag: '"e1"',
    }),
    existingUpdate
  );
  assert.deepEqual(
    applyUpdateCheckResult(existingUpdate, { status: "error" }),
    existingUpdate
  );
  assert.equal(applyUpdateCheckResult(null, { status: "error" }), null);
  assert.equal(
    applyUpdateCheckResult(existingUpdate, {
      status: "up-to-date",
      etag: '"e3"',
    }),
    null
  );
});

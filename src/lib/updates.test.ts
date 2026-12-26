import test from "node:test";
import assert from "node:assert/strict";
import {
  GITHUB_RELEASES_API_URL,
  GITHUB_RELEASES_PAGE_URL,
  UPDATE_CHECK_INITIAL_DELAY_MS,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_FETCH_TIMEOUT_MS,
  UPDATE_FOCUS_COOLDOWN_MS,
  applyUpdateCheckResult,
  checkForUpdate,
  checkForUpdateResult,
  compareSemver,
  formatUpdateTooltip,
  parseSemver,
  parseUpdatePriority,
  resolveLatestUpdate,
  sanitizeReleaseUrl,
  type UpdateInfo,
} from "./updates.ts";

test("exported constants match Sprint 11 contract", () => {
  assert.equal(
    GITHUB_RELEASES_API_URL,
    "https://api.github.com/repos/marjhonie-siasol/Triage/releases?per_page=10"
  );
  assert.equal(
    GITHUB_RELEASES_PAGE_URL,
    "https://github.com/marjhonie-siasol/Triage/releases"
  );
  assert.equal(UPDATE_CHECK_INITIAL_DELAY_MS, 2_000);
  assert.equal(UPDATE_CHECK_INTERVAL_MS, 30 * 60 * 1000);
  assert.equal(UPDATE_FOCUS_COOLDOWN_MS, 15 * 60 * 1000);
  assert.equal(UPDATE_FETCH_TIMEOUT_MS, 6_000);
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
    assert.equal(parseSemver(tag), null, `expected invalid tag to return null: ${tag}`);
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
  assert.equal(parseUpdatePriority("Update type: Optional\n\nMinor tweaks."), "optional");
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
    parseUpdatePriority("Update type: Optional\n\nExample:\nUpdate type: Recommended"),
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

test("checkForUpdate sends unauthenticated omit-credentials request and parses updates cleanly", async () => {
  let capturedUrl: string | URL | Request | undefined;
  let capturedInit: RequestInit | undefined;

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = input;
    capturedInit = init;
    return new Response(
      JSON.stringify([
        {
          tag_name: "v0.2.0",
          name: "Triage v0.2.0",
          body: "Update type: Optional",
          html_url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0`,
          draft: false,
          prerelease: true,
        },
      ]),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const result = await checkForUpdateResult("0.1.0", mockFetch);
  assert.equal(result.status, "update");
  if (result.status === "update") {
    assert.equal(result.update.latestVersion, "0.2.0");
    assert.equal(result.update.priority, "optional");
  }

  assert.equal(capturedUrl, GITHUB_RELEASES_API_URL);
  assert.equal(capturedInit?.credentials, "omit");
  assert.equal(capturedInit?.cache, "no-store");
  assert.ok(capturedInit?.signal instanceof AbortSignal);

  const headers = new Headers(capturedInit?.headers);
  assert.equal(headers.get("accept"), "application/vnd.github+json");
  assert.equal(headers.get("authorization"), null);

  const upToDate = await checkForUpdateResult("0.2.0", mockFetch);
  assert.deepEqual(upToDate, { status: "up-to-date" });
  assert.equal(await checkForUpdate("0.2.0", mockFetch), null);
});

test("checkForUpdate fails silently on network error, timeout abort, HTTP 403/429/500, and bad JSON", async () => {
  // Network rejection
  const failingFetch: typeof fetch = async () => {
    throw new Error("ENOTFOUND");
  };
  assert.deepEqual(await checkForUpdateResult("0.1.0", failingFetch), {
    status: "error",
  });
  assert.equal(await checkForUpdate("0.1.0", failingFetch), null);

  // HTTP 403 rate limit, 429, 500
  for (const status of [403, 429, 500]) {
    const statusFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "error" }), { status });
    assert.deepEqual(
      await checkForUpdateResult("0.1.0", statusFetch),
      { status: "error" },
      `expected error status for HTTP ${status}`
    );
    assert.equal(await checkForUpdate("0.1.0", statusFetch), null);
  }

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

test("applyUpdateCheckResult updates on new release, clears on up-to-date, and preserves state on error", () => {
  const existingUpdate: UpdateInfo = {
    currentVersion: "0.1.0",
    latestVersion: "0.2.0",
    tagName: "v0.2.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.2.0`,
    priority: "optional",
    isPrerelease: true,
    title: "Triage v0.2.0",
  };
  const newerUpdate: UpdateInfo = {
    ...existingUpdate,
    latestVersion: "0.3.0",
    tagName: "v0.3.0",
    url: `${GITHUB_RELEASES_PAGE_URL}/tag/v0.3.0`,
    priority: "recommended",
    title: "Triage v0.3.0",
  };

  assert.deepEqual(
    applyUpdateCheckResult(null, { status: "update", update: existingUpdate }),
    existingUpdate
  );
  assert.deepEqual(
    applyUpdateCheckResult(existingUpdate, {
      status: "update",
      update: newerUpdate,
    }),
    newerUpdate
  );
  assert.deepEqual(
    applyUpdateCheckResult(existingUpdate, { status: "error" }),
    existingUpdate
  );
  assert.equal(applyUpdateCheckResult(null, { status: "error" }), null);
  assert.equal(
    applyUpdateCheckResult(existingUpdate, { status: "up-to-date" }),
    null
  );
});

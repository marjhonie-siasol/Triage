export const GITHUB_RELEASES_API_URL =
  "https://api.github.com/repos/marjhonie-siasol/Triage/releases?per_page=10";
export const GITHUB_RELEASES_PAGE_URL =
  "https://github.com/marjhonie-siasol/Triage/releases";
export const UPDATE_CHECK_INITIAL_DELAY_MS = 2_000;
export const UPDATE_CHECK_INTERVAL_MS = 90_000;
export const UPDATE_FOCUS_COOLDOWN_MS = 60_000;
export const UPDATE_FETCH_TIMEOUT_MS = 6_000;
export const UPDATE_RATE_LIMIT_MIN_MS = 60_000;
export const UPDATE_RATE_LIMIT_FALLBACK_MS = 15 * 60 * 1000;
export const UPDATE_RATE_LIMIT_MAX_MS = 60 * 60 * 1000;
export const SEEN_UPDATE_VERSION_KEY = "triage.updates.seenVersion";

const RELEASES_PAGE_URL_TRAILING_SLASH = `${GITHUB_RELEASES_PAGE_URL}/`;
const RELEASES_TAG_PREFIX = `${GITHUB_RELEASES_PAGE_URL}/tag/`;
const MAX_RELEASE_TAG_LEN = 64;
const SAFE_TAG_REGEX = /^[A-Za-z0-9._-]{1,64}$/;

const SEMVER_REGEX =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const NUMERIC_IDENTIFIER_REGEX = /^\d+$/;
const VALID_NUMERIC_IDENTIFIER_REGEX = /^(0|[1-9]\d*)$/;

const RECOMMENDED_PRIORITY_TOKENS = new Set([
  "recommended",
  "important",
  "critical",
  "crucial",
]);

export type UpdatePriority = "optional" | "recommended";

export interface SemverVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease?: readonly (string | number)[];
}

export interface GitHubReleaseItem {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  url: string;
  priority: UpdatePriority;
  isPrerelease: boolean;
  title: string;
}

export interface CheckForUpdateOptions {
  etag?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}

export type UpdateCheckResult =
  | {
      status: "update";
      update: UpdateInfo;
      etag: string | null;
      retryAfterMs?: number;
    }
  | { status: "up-to-date"; etag: string | null; retryAfterMs?: number }
  | { status: "not-modified"; etag: string | null; retryAfterMs?: number }
  | { status: "rate-limited"; retryAfterMs: number; etag: string | null }
  | { status: "error"; etag?: string | null };

export function parseSemver(raw: string): SemverVersion | null {
  if (typeof raw !== "string") {
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const normalized =
    trimmed.startsWith("v") || trimmed.startsWith("V")
      ? trimmed.slice(1)
      : trimmed;

  const match = SEMVER_REGEX.exec(normalized);
  if (!match) {
    return null;
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  const prereleaseRaw = match[4];
  if (!prereleaseRaw) {
    return { major, minor, patch };
  }

  const prerelease: (string | number)[] = [];
  for (const part of prereleaseRaw.split(".")) {
    if (NUMERIC_IDENTIFIER_REGEX.test(part)) {
      if (!VALID_NUMERIC_IDENTIFIER_REGEX.test(part)) {
        return null;
      }
      const num = Number(part);
      if (!Number.isSafeInteger(num)) {
        return null;
      }
      prerelease.push(num);
    } else {
      prerelease.push(part);
    }
  }

  return { major, minor, patch, prerelease };
}

export function compareSemver(a: SemverVersion, b: SemverVersion): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;

  const aPre = a.prerelease ?? [];
  const bPre = b.prerelease ?? [];

  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const sharedLen = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < sharedLen; i += 1) {
    const aId = aPre[i];
    const bId = bPre[i];
    if (aId === bId) continue;

    const aIsNum = typeof aId === "number";
    const bIsNum = typeof bId === "number";

    if (aIsNum && bIsNum) {
      return aId < bId ? -1 : 1;
    }
    if (aIsNum !== bIsNum) {
      return aIsNum ? -1 : 1;
    }
    return aId < bId ? -1 : 1;
  }

  if (aPre.length !== bPre.length) {
    return aPre.length < bPre.length ? -1 : 1;
  }
  return 0;
}

function formatSemver(version: SemverVersion): string {
  const base = `${version.major}.${version.minor}.${version.patch}`;
  if (version.prerelease && version.prerelease.length > 0) {
    return `${base}-${version.prerelease.join(".")}`;
  }
  return base;
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return null;
}

export function loadSeenUpdateVersion(
  storage?: Pick<Storage, "getItem"> | null
): string | null {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) {
    return null;
  }

  try {
    const raw = target.getItem(SEEN_UPDATE_VERSION_KEY);
    if (typeof raw !== "string") {
      return null;
    }
    const parsed = parseSemver(raw);
    return parsed ? formatSemver(parsed) : null;
  } catch {
    return null;
  }
}

export function saveSeenUpdateVersion(
  version: string,
  storage?: Pick<Storage, "setItem"> | null
): void {
  const parsed = parseSemver(version);
  if (!parsed) {
    return;
  }

  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) {
    return;
  }

  try {
    target.setItem(SEEN_UPDATE_VERSION_KEY, formatSemver(parsed));
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

export function isUpdateUnseen(
  update: UpdateInfo | null,
  seenVersion: string | null
): boolean {
  if (!update) {
    return false;
  }

  const latest = parseSemver(update.latestVersion);
  if (!latest) {
    return false;
  }

  if (seenVersion == null || seenVersion.trim().length === 0) {
    return true;
  }

  const seen = parseSemver(seenVersion);
  if (!seen) {
    return true;
  }

  return compareSemver(latest, seen) > 0;
}

export function parseUpdatePriority(
  body: string | null | undefined
): UpdatePriority {
  if (typeof body !== "string" || body.trim().length === 0) {
    return "optional";
  }

  for (const rawLine of body.split(/\r?\n/)) {
    const cleaned = rawLine
      .trim()
      .replace(/^(?:>\s*)+/, "")
      .replace(/^[-*+•]\s+/, "")
      .replace(/[*_`]/g, "")
      .trim();

    const match = /^update\s+(?:type|priority)\s*:\s*([a-z]+)/i.exec(cleaned);
    if (!match) {
      continue;
    }

    const token = match[1].toLowerCase();
    if (RECOMMENDED_PRIORITY_TOKENS.has(token)) {
      return "recommended";
    }
    if (token === "optional") {
      return "optional";
    }
  }

  return "optional";
}

export function sanitizeReleaseUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") {
    return GITHUB_RELEASES_PAGE_URL;
  }

  if (
    rawUrl === GITHUB_RELEASES_PAGE_URL ||
    rawUrl === RELEASES_PAGE_URL_TRAILING_SLASH
  ) {
    return GITHUB_RELEASES_PAGE_URL;
  }

  if (rawUrl.startsWith(RELEASES_TAG_PREFIX)) {
    const tag = rawUrl.slice(RELEASES_TAG_PREFIX.length);
    if (
      tag.length >= 1 &&
      tag.length <= MAX_RELEASE_TAG_LEN &&
      tag !== "." &&
      !tag.includes("..") &&
      SAFE_TAG_REGEX.test(tag)
    ) {
      return `${RELEASES_TAG_PREFIX}${tag}`;
    }
  }

  return GITHUB_RELEASES_PAGE_URL;
}

export function resolveLatestUpdate(
  currentVersion: string,
  releases: unknown
): UpdateInfo | null {
  const current = parseSemver(currentVersion);
  if (!current || !Array.isArray(releases)) {
    return null;
  }

  let best: { semver: SemverVersion; info: UpdateInfo } | null = null;

  for (const entry of releases) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }

    const item = entry as GitHubReleaseItem;
    if (item.draft === true) {
      continue;
    }

    if (typeof item.tag_name !== "string") {
      continue;
    }

    const tagName = item.tag_name.trim();
    const parsed = parseSemver(tagName);
    if (!parsed) {
      continue;
    }

    if (compareSemver(parsed, current) <= 0) {
      continue;
    }

    if (best && compareSemver(parsed, best.semver) <= 0) {
      continue;
    }

    const title =
      typeof item.name === "string" && item.name.trim().length > 0
        ? item.name.trim()
        : tagName;

    best = {
      semver: parsed,
      info: {
        currentVersion: formatSemver(current),
        latestVersion: formatSemver(parsed),
        tagName,
        url: sanitizeReleaseUrl(item.html_url),
        priority: parseUpdatePriority(
          typeof item.body === "string" ? item.body : null
        ),
        isPrerelease: Boolean(item.prerelease),
        title,
      },
    };
  }

  return best ? best.info : null;
}

export function computeRateLimitBackoffMs(
  headers: Pick<Headers, "get"> | null | undefined,
  nowMs: number = Date.now()
): number {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();

  const rawReset = headers?.get("x-ratelimit-reset")?.trim();
  if (rawReset && NUMERIC_IDENTIFIER_REGEX.test(rawReset)) {
    const resetEpochSec = Number(rawReset);
    if (Number.isSafeInteger(resetEpochSec) && resetEpochSec > 0) {
      const deltaMs = resetEpochSec * 1000 - safeNowMs;
      return Math.min(
        Math.max(deltaMs, UPDATE_RATE_LIMIT_MIN_MS),
        UPDATE_RATE_LIMIT_MAX_MS
      );
    }
  }

  const rawRetryAfter = headers?.get("retry-after")?.trim();
  if (rawRetryAfter && NUMERIC_IDENTIFIER_REGEX.test(rawRetryAfter)) {
    const retryAfterSec = Number(rawRetryAfter);
    if (Number.isSafeInteger(retryAfterSec) && retryAfterSec > 0) {
      return Math.min(
        Math.max(retryAfterSec * 1000, UPDATE_RATE_LIMIT_MIN_MS),
        UPDATE_RATE_LIMIT_MAX_MS
      );
    }
  }

  return UPDATE_RATE_LIMIT_FALLBACK_MS;
}

function normalizeEtag(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isRateLimitExhausted(
  headers: Pick<Headers, "get"> | null | undefined
): boolean {
  const remaining = headers?.get("x-ratelimit-remaining")?.trim();
  return remaining === "0";
}

function resolveCheckOptions(
  optionsOrFetch?: typeof fetch | CheckForUpdateOptions,
  timeoutMsArg?: number
): {
  etag: string | null;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  nowMs: number;
} {
  if (typeof optionsOrFetch === "function") {
    const timeoutMs =
      Number.isFinite(timeoutMsArg) && (timeoutMsArg as number) > 0
        ? (timeoutMsArg as number)
        : UPDATE_FETCH_TIMEOUT_MS;
    return {
      etag: null,
      fetchImpl: optionsOrFetch,
      timeoutMs,
      nowMs: Date.now(),
    };
  }

  const opts = optionsOrFetch ?? {};
  const rawTimeout = opts.timeoutMs ?? timeoutMsArg;
  const timeoutMs =
    Number.isFinite(rawTimeout) && (rawTimeout as number) > 0
      ? (rawTimeout as number)
      : UPDATE_FETCH_TIMEOUT_MS;

  return {
    etag: normalizeEtag(opts.etag),
    fetchImpl: opts.fetchImpl ?? fetch,
    timeoutMs,
    nowMs:
      typeof opts.nowMs === "number" && Number.isFinite(opts.nowMs)
        ? opts.nowMs
        : Date.now(),
  };
}

export async function checkForUpdateResult(
  currentVersion: string,
  optionsOrFetch?: typeof fetch | CheckForUpdateOptions,
  timeoutMs?: number
): Promise<UpdateCheckResult> {
  if (!parseSemver(currentVersion)) {
    return { status: "error" };
  }

  const {
    etag: sentEtag,
    fetchImpl,
    timeoutMs: effectiveTimeoutMs,
    nowMs,
  } = resolveCheckOptions(optionsOrFetch, timeoutMs);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, effectiveTimeoutMs);

  try {
    const requestHeaders: Record<string, string> = {
      Accept: "application/vnd.github+json",
    };
    if (sentEtag) {
      requestHeaders["If-None-Match"] = sentEtag;
    }

    const response = await fetchImpl(GITHUB_RELEASES_API_URL, {
      method: "GET",
      headers: requestHeaders,
      credentials: "omit",
      cache: "no-cache",
      signal: controller.signal,
    });

    if (!response) {
      return { status: "error" };
    }

    const responseEtag = normalizeEtag(response.headers?.get("etag"));
    const exhausted = isRateLimitExhausted(response.headers);

    if (response.status === 304) {
      const etag = responseEtag ?? sentEtag;
      if (exhausted) {
        return {
          status: "not-modified",
          etag,
          retryAfterMs: computeRateLimitBackoffMs(response.headers, nowMs),
        };
      }
      return { status: "not-modified", etag };
    }

    if (response.status === 403 || response.status === 429) {
      return {
        status: "rate-limited",
        retryAfterMs: computeRateLimitBackoffMs(response.headers, nowMs),
        etag: responseEtag ?? sentEtag,
      };
    }

    if (!response.ok) {
      if (exhausted) {
        return {
          status: "rate-limited",
          retryAfterMs: computeRateLimitBackoffMs(response.headers, nowMs),
          etag: responseEtag ?? sentEtag,
        };
      }
      return { status: "error" };
    }

    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) {
      return { status: "error" };
    }

    const retryAfterMs = exhausted
      ? computeRateLimitBackoffMs(response.headers, nowMs)
      : undefined;

    const update = resolveLatestUpdate(currentVersion, payload);
    if (update) {
      return retryAfterMs !== undefined
        ? { status: "update", update, etag: responseEtag, retryAfterMs }
        : { status: "update", update, etag: responseEtag };
    }

    return retryAfterMs !== undefined
      ? { status: "up-to-date", etag: responseEtag, retryAfterMs }
      : { status: "up-to-date", etag: responseEtag };
  } catch {
    return { status: "error" };
  } finally {
    clearTimeout(timeoutId);
  }
}

export function formatUpdateTooltip(update: UpdateInfo): string {
  const normalizedVersion =
    update.latestVersion.startsWith("v") || update.latestVersion.startsWith("V")
      ? update.latestVersion.slice(1)
      : update.latestVersion;
  const priorityLabel =
    update.priority === "recommended" ? "Recommended" : "Optional";
  return `Update available: v${normalizedVersion} (${priorityLabel}) — Click to view on GitHub`;
}

export function applyUpdateCheckResult(
  current: UpdateInfo | null,
  result: UpdateCheckResult
): UpdateInfo | null {
  if (result.status === "update") {
    return result.update;
  }
  if (result.status === "up-to-date") {
    return null;
  }
  return current;
}

export async function checkForUpdate(
  currentVersion: string,
  optionsOrFetch?: typeof fetch | CheckForUpdateOptions,
  timeoutMs?: number
): Promise<UpdateInfo | null> {
  const result = await checkForUpdateResult(
    currentVersion,
    optionsOrFetch,
    timeoutMs
  );
  return result.status === "update" ? result.update : null;
}

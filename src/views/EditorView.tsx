import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type {
  FeedbackRange,
  FeedbackTag,
  SessionData,
} from "../types/session";
import { clamp, formatTime } from "../lib/format";
import {
  formatSessionMetaItems,
  nextPlayFlash,
  type PlayFlashState,
} from "../lib/editor";
import { Timeline } from "../components/Timeline";
import { PromptReadyModal } from "../components/PromptReadyModal";
import { TriageIcon } from "../components/TriageIcon";

interface EditorViewProps {
  session: SessionData;
  isSettingsOpen?: boolean;
  onBack: () => void;
  onOpenSettings: () => void;
  onSessionUpdated: (updated: SessionData) => void;
}

const TAGS: FeedbackTag[] = ["Bug", "UI", "Behavior"];
const SPEEDS = [1, 1.5, 2];
const AUDIO_PREFS_KEY = "triage.editor.audio";

interface AudioPrefs {
  volume: number;
  muted: boolean;
}

function readAudioPrefs(): AudioPrefs {
  try {
    const raw = window.localStorage.getItem(AUDIO_PREFS_KEY);
    if (!raw) return { volume: 1, muted: false };
    const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
    const volume =
      typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
        ? clamp(parsed.volume, 0, 1)
        : 1;
    const muted = typeof parsed.muted === "boolean" ? parsed.muted : false;
    return { volume, muted };
  } catch {
    return { volume: 1, muted: false };
  }
}

function writeAudioPrefs(prefs: AudioPrefs): void {
  try {
    window.localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function EditorView({
  session,
  isSettingsOpen = false,
  onBack,
  onOpenSettings,
  onSessionUpdated,
}: EditorViewProps) {
  const [draft, setDraft] = useState<SessionData>(session);
  const [selectedRangeId, setSelectedRangeId] = useState<string | null>(
    session.ranges[0]?.id ?? null
  );
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(Math.max(1000, session.durationMs));
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopRange, setLoopRange] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [initialAudio] = useState<AudioPrefs>(() => readAudioPrefs());
  const [volume, setVolume] = useState<number>(initialAudio.volume);
  const [muted, setMuted] = useState<boolean>(initialAudio.muted);
  const [pendingStartMs, setPendingStartMs] = useState<number | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [playFlash, setPlayFlash] = useState<PlayFlashState | null>(null);
  const [showPromptModal, setShowPromptModal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const playFlashIdRef = useRef<number>(0);
  const playFlashTimerRef = useRef<number | null>(null);
  const lastNonZeroVolumeRef = useRef<number>(initialAudio.volume > 0 ? initialAudio.volume : 1);

  const effectiveVolume = muted ? 0 : volume;
  const isEffectivelyMuted = muted || volume <= 0;
  const volumePct = Math.round(effectiveVolume * 100);

  const videoUrl = useMemo(() => convertFileSrc(draft.videoPath), [draft.videoPath]);
  const selectedRange = draft.ranges.find((r) => r.id === selectedRangeId) ?? null;
  const sessionMetaItems = useMemo(
    () =>
      formatSessionMetaItems({
        resolution: draft.resolution,
        frameRate: draft.frameRate,
        systemAudio: draft.systemAudio,
      }),
    [draft.resolution, draft.frameRate, draft.systemAudio]
  );

  // Debounced auto-save to local session.json
  const commitDraft = (updater: (prev: SessionData) => SessionData) => {
    setDraft((prev) => {
      const next = updater(prev);
      setSaveState("saving");
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        invoke("save_session", { session: next })
          .then(() => {
            setSaveState("saved");
            onSessionUpdated(next);
          })
          .catch((err) => setError(`Auto-save failed: ${String(err)}`));
      }, 350);
      return next;
    });
  };

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (playFlashTimerRef.current !== null) window.clearTimeout(playFlashTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      v.volume = clamp(volume, 0, 1);
      v.muted = muted || volume <= 0;
    }
    writeAudioPrefs({ volume, muted });
  }, [volume, muted, draft.videoPath]);

  const toggleMute = () => {
    if (isEffectivelyMuted) {
      const restored = lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 1;
      setVolume(restored);
      setMuted(false);
    } else {
      if (volume > 0) {
        lastNonZeroVolumeRef.current = volume;
      }
      setMuted(true);
    }
  };

  const handleVolumeChange = (nextVolume: number) => {
    const clamped = clamp(nextVolume, 0, 1);
    setVolume(clamped);
    if (clamped > 0) {
      lastNonZeroVolumeRef.current = clamped;
      setMuted(false);
    } else {
      setMuted(true);
    }
  };

  const seekTo = (ms: number) => {
    const clamped = clamp(ms, 0, durationMs);
    setCurrentTimeMs(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped / 1000;
    }
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
    } else {
      v.pause();
    }
  };

  const clearPlayFlash = (flashId: number) => {
    if (playFlashTimerRef.current !== null) {
      window.clearTimeout(playFlashTimerRef.current);
      playFlashTimerRef.current = null;
    }
    setPlayFlash((current) => (current?.id === flashId ? null : current));
  };

  const handleVideoClick = () => {
    const v = videoRef.current;
    if (!v) return;
    const willPlay = v.paused || v.ended;
    togglePlay();
    const next = nextPlayFlash(playFlashIdRef.current, willPlay);
    playFlashIdRef.current = next.id;
    setPlayFlash(next);
    if (playFlashTimerRef.current !== null) {
      window.clearTimeout(playFlashTimerRef.current);
    }
    playFlashTimerRef.current = window.setTimeout(() => {
      playFlashTimerRef.current = null;
      setPlayFlash((current) => (current?.id === next.id ? null : current));
    }, 560);
  };

  const createRange = (startMs: number, endMs: number) => {
    const a = clamp(Math.min(startMs, endMs), 0, durationMs);
    const b = clamp(Math.max(startMs, endMs), Math.min(durationMs, a + 500), durationMs);
    const newRange: FeedbackRange = {
      id: crypto.randomUUID(),
      startMs: Math.round(a),
      endMs: Math.round(b),
      comment: "",
    };
    commitDraft((prev) => ({
      ...prev,
      ranges: [...prev.ranges, newRange].sort((x, y) => x.startMs - y.startMs),
    }));
    setSelectedRangeId(newRange.id);
    setPendingStartMs(null);
  };

  const handlePinStart = () => {
    setPendingStartMs(Math.round(currentTimeMs));
  };

  const handlePinEnd = () => {
    const start = pendingStartMs ?? Math.max(0, currentTimeMs - 4000);
    const end = Math.max(start + 500, currentTimeMs);
    createRange(start, end);
  };

  const updateRange = (id: string, patch: Partial<FeedbackRange>) => {
    commitDraft((prev) => ({
      ...prev,
      ranges: prev.ranges
        .map((r) => (r.id === id ? { ...r, ...patch } : r))
        .sort((a, b) => a.startMs - b.startMs),
    }));
  };

  const deleteRange = (id: string) => {
    commitDraft((prev) => ({
      ...prev,
      ranges: prev.ranges.filter((r) => r.id !== id),
    }));
    if (selectedRangeId === id) {
      setSelectedRangeId(null);
    }
  };

  // Keyboard shortcuts (ignored while a modal is open or while typing in an input or textarea)
  useEffect(() => {
    if (showPromptModal || isSettingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekTo(currentTimeMs - 1000);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekTo(currentTimeMs + 1000);
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        handlePinStart();
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        handlePinEnd();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = clamp(volume, 0, 1);
    v.muted = muted || volume <= 0;
    v.playbackRate = SPEEDS[speedIdx];
    // Fall back to saved session duration if a legacy .webm omits duration metadata.
    if (Number.isFinite(v.duration) && v.duration > 0) {
      setDurationMs(Math.round(v.duration * 1000));
    } else if (draft.durationMs > 0) {
      setDurationMs(draft.durationMs);
    }
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const ms = Math.round(v.currentTime * 1000);
    setCurrentTimeMs(ms);

    if (loopRange && selectedRange && ms >= selectedRange.endMs) {
      v.currentTime = selectedRange.startMs / 1000;
    }
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = SPEEDS[next];
    }
  };

  const handleOpenPromptReady = () => {
    if (draft.ranges.length === 0) return;
    videoRef.current?.pause();
    setShowPromptModal(true);
  };

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Open Studio Header */}
      <header className="min-h-14 bg-[var(--bg-canvas)] border-b border-[var(--border-seam)] flex flex-wrap items-center shrink-0">
        {/* Main video header column: Back + Title + metadata on left, Saved/Saving... at right edge */}
        <div className="flex-1 min-w-[18rem] px-5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="btn-ghost h-8 px-2.5 text-sm inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <TriageIcon name="arrow-left" size={15} />
              <span>Home</span>
            </button>

            <div className="inline-grid items-center min-w-[6rem] max-w-[18rem]">
              <span
                aria-hidden="true"
                className="invisible overflow-hidden whitespace-pre col-start-1 row-start-1 text-sm font-medium px-2.5 py-1 border border-transparent"
              >
                {draft.title || "Session title"}
              </span>
              <input
                type="text"
                size={1}
                value={draft.title}
                placeholder="Session title"
                onChange={(e) => commitDraft((prev) => ({ ...prev, title: e.target.value }))}
                aria-label="Session title"
                className="col-start-1 row-start-1 w-full min-w-0 bg-transparent text-sm font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] px-2.5 py-1 rounded-lg border border-transparent hover:bg-[var(--bg-raised)] focus:bg-[var(--bg-surface)] focus:border-[var(--border-strong)] focus:outline-none truncate transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
              />
            </div>

            {sessionMetaItems.length > 0 && (
              <div className="inline-flex items-center flex-wrap gap-x-2.5 gap-y-0.5 text-xs tabular-nums text-[var(--text-muted)] shrink-0">
                {sessionMetaItems.map((item) => (
                  <span key={item} className="whitespace-nowrap">
                    {item}
                  </span>
                ))}
              </div>
            )}
          </div>

          <span
            role="status"
            aria-live="polite"
            className="ml-auto text-xs text-[var(--text-muted)] whitespace-nowrap shrink-0"
          >
            {saveState === "saving" ? "Saving..." : "Saved"}
          </span>
        </div>

        {/* Right header column aligned over the Feedback sidebar */}
        <div className="w-[22rem] min-w-fit max-w-full ml-auto px-5 py-2 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="btn-ghost h-8 px-2.5 text-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="settings" size={15} />
            <span>Settings</span>
          </button>

          <button
            type="button"
            disabled={draft.ranges.length === 0}
            onClick={handleOpenPromptReady}
            title={
              draft.ranges.length === 0
                ? "Pin at least one feedback range first"
                : "Preview and copy plain-text AI prompt"
            }
            className="btn-primary h-8 px-3.5 disabled:opacity-40 disabled:cursor-not-allowed text-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="message" size={15} />
            <span>Prompt Ready</span>
          </button>
        </div>
      </header>

      {/* Optional Error Banner */}
      {error && (
        <div className="px-5 py-2.5 bg-[var(--accent-coral-soft)] border-b border-[var(--accent-coral-border)] text-xs text-[var(--text-primary)] flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 min-w-0">
            <TriageIcon name="alert" size={15} className="text-[var(--accent-coral)] shrink-0" />
            <span className="truncate">{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
          >
            <TriageIcon name="x" size={13} />
            <span>Dismiss</span>
          </button>
        </div>
      )}

      {/* Main Workspace: Left (Video + Timeline) & Right (Feedback Sidebar) */}
      <div className="flex-1 min-h-0 flex">
        {/* Left column */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Video Preview Stage */}
          <div className="flex-1 min-h-0 bg-[var(--bg-canvas)] flex items-center justify-center p-5 overflow-hidden">
            <div className="relative max-w-full max-h-full aspect-video flex items-center justify-center rounded-xl overflow-hidden border border-[var(--border-seam)] bg-[var(--bg-stage)] shadow-[var(--shadow-surface)]">
              <video
                ref={videoRef}
                src={videoUrl}
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onClick={handleVideoClick}
                className="max-w-full max-h-full block cursor-pointer"
              />
              {playFlash && (
                <div
                  key={playFlash.id}
                  aria-hidden="true"
                  onAnimationEnd={() => clearPlayFlash(playFlash.id)}
                  className="video-play-flash pointer-events-none select-none absolute inset-0 flex items-center justify-center"
                >
                  <div className="w-14 h-14 rounded-full bg-[var(--bg-overlay-chip)] text-[var(--text-on-overlay)] border border-[var(--border-on-overlay)] shadow-[var(--shadow-floating)] flex items-center justify-center">
                    <TriageIcon
                      name={playFlash.icon}
                      size={24}
                      className={playFlash.icon === "play" ? "translate-x-[0.0625rem]" : undefined}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Transport & Pinning Controls Bar */}
          <div className="min-h-12 px-5 py-2 bg-[var(--bg-canvas)] border-t border-[var(--border-seam)] flex flex-wrap items-center justify-between gap-3 shrink-0">
            {/* Playback controls */}
            <div className="flex items-center flex-wrap gap-2">
              <button
                type="button"
                onClick={() => seekTo(currentTimeMs - 1000)}
                title="Back 1 second"
                aria-label="Back 1 second"
                className="h-8 w-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] flex items-center justify-center transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
              >
                <TriageIcon name="skip-back" size={15} />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                title="Play / Pause (Space)"
                aria-label={isPlaying ? "Pause" : "Play"}
                className="btn-primary h-8 w-8 flex items-center justify-center cursor-pointer"
              >
                {isPlaying ? (
                  <TriageIcon name="pause" size={15} />
                ) : (
                  <TriageIcon name="play" size={15} />
                )}
              </button>
              <button
                type="button"
                onClick={() => seekTo(currentTimeMs + 1000)}
                title="Forward 1 second"
                aria-label="Forward 1 second"
                className="h-8 w-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] flex items-center justify-center transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
              >
                <TriageIcon name="skip-forward" size={15} />
              </button>

              <span className="ml-1 text-sm tabular-nums text-[var(--text-primary)]">
                {formatTime(currentTimeMs, true)}{" "}
                <span className="text-[var(--text-muted)]">/ {formatTime(durationMs, true)}</span>
              </span>

              <button
                type="button"
                onClick={cycleSpeed}
                title="Playback speed"
                className="btn-secondary ml-1 h-8 px-2.5 text-xs tabular-nums text-[var(--text-primary)] cursor-pointer"
              >
                {SPEEDS[speedIdx]}x
              </button>

              <button
                type="button"
                onClick={() => setLoopRange((v) => !v)}
                disabled={!selectedRange}
                title="Loop selected range"
                aria-label="Loop selected range"
                aria-pressed={loopRange}
                className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-[background-color,border-color,color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:opacity-40 ${
                  loopRange
                    ? "bg-[var(--cta-bg)] border-transparent text-[var(--cta-ink)]"
                    : "bg-[var(--bg-raised)] border-[var(--border-seam)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <TriageIcon name="repeat" size={14} />
              </button>

              {/* Playback volume & mute control */}
              <div className="ml-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMute}
                  title={isEffectivelyMuted ? "Unmute audio" : "Mute audio"}
                  aria-label={isEffectivelyMuted ? "Unmute audio" : "Mute audio"}
                  aria-pressed={isEffectivelyMuted}
                  className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer hover:bg-[var(--bg-raised)] ${
                    isEffectivelyMuted
                      ? "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <TriageIcon name={isEffectivelyMuted ? "volume-mute" : "volume"} size={15} />
                </button>
                <div className="relative w-20 h-6 flex items-center">
                  <div className="w-full h-1 rounded-[0.25rem] bg-[var(--slider-track)] overflow-hidden pointer-events-none">
                    <div
                      className="h-full bg-[var(--slider-fill)]"
                      style={{ width: `${volumePct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={effectiveVolume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    aria-label="Playback volume"
                    title={`Volume ${volumePct}%`}
                    className="volume-slider absolute inset-0 w-full h-full cursor-pointer"
                  />
                </div>
                <span className="w-9 text-right text-xs tabular-nums text-[var(--text-secondary)]">
                  {volumePct}%
                </span>
              </div>
            </div>

            {/* Pin Start / Pin End Controls */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePinStart}
                className={`h-8 px-3 rounded-lg text-xs font-medium border flex items-center gap-2 transition-[background-color,border-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  pendingStartMs !== null
                    ? "bg-[var(--accent-amber-soft)] border-[var(--accent-amber-border)] text-[var(--text-primary)]"
                    : "bg-[var(--bg-raised)] hover:bg-[var(--bg-hover)] border-[var(--border-seam)] text-[var(--text-primary)]"
                }`}
              >
                <span>Pin start</span>
                <span className="kbd">I</span>
              </button>
              <button
                type="button"
                onClick={handlePinEnd}
                className="btn-secondary h-8 px-3 text-xs flex items-center gap-2 cursor-pointer"
              >
                <span>Pin end</span>
                <span className="kbd">O</span>
              </button>
            </div>
          </div>

          {/* Slim Rail Timeline */}
          <Timeline
            durationMs={durationMs}
            currentTimeMs={currentTimeMs}
            ranges={draft.ranges}
            selectedRangeId={selectedRangeId}
            pendingStartMs={pendingStartMs}
            onSeek={seekTo}
            onSelectRange={setSelectedRangeId}
            onUpdateRangeBounds={(id, startMs, endMs) => updateRange(id, { startMs, endMs })}
          />
        </div>

        {/* Right Sidebar: Feedback Notes */}
        <aside className="w-[22rem] max-w-[40%] shrink-0 border-l border-[var(--border-seam)] bg-[var(--bg-canvas)] flex flex-col">
          <div className="min-h-12 px-5 py-2 border-b border-[var(--border-seam)] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-medium text-[var(--text-primary)]">Feedback</span>
              <span className="text-xs tabular-nums text-[var(--text-muted)]">
                {draft.ranges.length}
              </span>
            </div>

            <button
              type="button"
              onClick={() =>
                createRange(
                  Math.max(0, currentTimeMs - 2000),
                  Math.min(durationMs, currentTimeMs + 3000)
                )
              }
              className="btn-secondary h-8 px-2.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <TriageIcon name="plus" size={14} />
              <span>Add here</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {draft.ranges.length === 0 ? (
              <div className="py-12 px-3 text-center text-xs text-[var(--text-secondary)] leading-relaxed">
                Scrub to a moment, press <span className="kbd">I</span> for start and{" "}
                <span className="kbd">O</span> for end, or click{" "}
                <span className="font-medium text-[var(--text-primary)]">Add here</span> to attach
                a feedback note.
              </div>
            ) : (
              draft.ranges.map((range, idx) => {
                const isSelected = range.id === selectedRangeId;
                return (
                  <div
                    key={range.id}
                    onClick={() => {
                      setSelectedRangeId(range.id);
                      seekTo(range.startMs);
                    }}
                    className={`p-3.5 rounded-xl border transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                      isSelected
                        ? "bg-[var(--bg-surface)] border-[var(--border-strong)] shadow-[var(--shadow-surface)]"
                        : "bg-[var(--bg-surface)]/70 border-[var(--border-seam)] hover:bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2 text-xs tabular-nums">
                        <span className="font-medium text-[var(--text-primary)]">{idx + 1}</span>
                        <span className="text-[var(--text-secondary)]">
                          {formatTime(range.startMs, true)} – {formatTime(range.endMs, true)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteRange(range.id);
                        }}
                        title="Remove feedback range"
                        aria-label={`Remove feedback note ${idx + 1}`}
                        className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--accent-coral)] hover:bg-[var(--bg-raised)] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
                      >
                        <TriageIcon name="trash" size={14} />
                      </button>
                    </div>

                    {/* Quick tags */}
                    <div className="flex items-center flex-wrap gap-1.5 mb-2.5">
                      {TAGS.map((tag) => {
                        const active = range.tag === tag;
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateRange(range.id, { tag: active ? undefined : tag });
                            }}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-[background-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                              active
                                ? "bg-[var(--cta-bg)] text-[var(--cta-ink)]"
                                : "bg-[var(--bg-raised)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>

                    <textarea
                      rows={3}
                      value={range.comment}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateRange(range.id, { comment: e.target.value })}
                      placeholder="Describe what went wrong and what should happen instead"
                      className="w-full rounded-lg bg-[var(--bg-raised)] border border-[var(--border-seam)] focus:bg-[var(--bg-surface)] focus:border-[var(--border-focus)] focus:outline-none px-3 py-2 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-y transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    />
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {showPromptModal && (
        <PromptReadyModal
          session={{ ...draft, durationMs }}
          onClose={() => setShowPromptModal(false)}
        />
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type {
  FeedbackRange,
  FeedbackTag,
  SessionData,
} from "../types/session";
import { clamp, formatTime } from "../lib/format";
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
  const [showPromptModal, setShowPromptModal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastNonZeroVolumeRef = useRef<number>(initialAudio.volume > 0 ? initialAudio.volume : 1);

  const effectiveVolume = muted ? 0 : volume;
  const isEffectivelyMuted = muted || volume <= 0;
  const volumePct = Math.round(effectiveVolume * 100);

  const videoUrl = useMemo(() => convertFileSrc(draft.videoPath), [draft.videoPath]);
  const selectedRange = draft.ranges.find((r) => r.id === selectedRangeId) ?? null;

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
    // shortcut: MediaRecorder .webm omits Matroska duration header; seek once to populate index, upgrade to Rust WebM Cues remux if >1hr recordings ever lag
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
    <div className="h-full flex flex-col bg-[#0A0A0A] text-[#FAFAFA]">
      {/* Editor Header */}
      <header className="h-12 px-4 bg-[#101010] border-b border-white/[0.086] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="btn-secondary h-7 px-2.5 text-[12px] text-[#D4D4D4] hover:text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="arrow-left" size={14} />
            <span>Home</span>
          </button>

          <span className="h-4 w-px bg-white/[0.086]" />

          <input
            type="text"
            value={draft.title}
            onChange={(e) => commitDraft((prev) => ({ ...prev, title: e.target.value }))}
            aria-label="Session title"
            className="bg-transparent text-[13px] font-medium text-[#FAFAFA] px-2 py-1 rounded-[4px] border border-transparent hover:border-white/[0.086] focus:bg-[#202020] focus:border-white/[0.149] focus:outline-none w-64 truncate transition-colors"
          />

          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#A1A1A1]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                saveState === "saving" ? "bg-[#F59E0B]" : "bg-[#00BB7F]"
              }`}
              aria-hidden="true"
            />
            <span>{saveState === "saving" ? "Saving..." : "Saved"}</span>
          </span>

          {draft.resolution && (
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[#202020] border border-white/[0.086] text-[11px] font-mono tabular-nums text-[#A1A1A1]">
              {draft.resolution}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="btn-secondary h-7 px-2.5 text-[12px] text-[#D4D4D4] hover:text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="settings" size={13} className="text-[#A1A1A1]" />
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
            className="btn-primary h-7 px-3 disabled:opacity-40 disabled:cursor-not-allowed text-[12px] flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="message" size={13} />
            <span>Prompt Ready</span>
          </button>
        </div>
      </header>

      {/* Optional Error Banner */}
      {error && (
        <div className="px-4 py-2 bg-[#FF6568]/[0.11] border-b border-[#FF6568]/35 text-[12px] text-[#FAFAFA] flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 min-w-0">
            <TriageIcon name="alert" size={14} className="text-[#FF6568] shrink-0" />
            <span className="truncate">{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-[11px] text-[#D4D4D4] hover:text-[#FAFAFA] inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <TriageIcon name="x" size={12} />
            <span>Dismiss</span>
          </button>
        </div>
      )}

      {/* Main Workspace: Left (Video + Timeline) | Right (Feedback Sidebar) */}
      <div className="flex-1 min-h-0 flex">
        {/* Left column */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Video Preview Stage */}
          <div className="flex-1 min-h-0 bg-[#0A0A0A] flex items-center justify-center p-4 overflow-hidden">
            <div className="relative max-w-full max-h-full aspect-video flex items-center justify-center rounded-[6px] overflow-hidden border border-white/[0.086] bg-black">
              <video
                ref={videoRef}
                src={videoUrl}
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onClick={togglePlay}
                className="max-w-full max-h-full block cursor-pointer"
              />
            </div>
          </div>

          {/* Transport + Pinning Controls Bar */}
          <div className="h-11 px-4 bg-[#101010] border-t border-white/[0.086] flex items-center justify-between gap-3 shrink-0">
            {/* Playback controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => seekTo(currentTimeMs - 1000)}
                title="Back 1 second"
                className="h-7 w-7 rounded-[4px] text-[#A1A1A1] hover:text-[#FAFAFA] hover:bg-white/[0.078] flex items-center justify-center transition-colors cursor-pointer"
              >
                <TriageIcon name="skip-back" size={14} />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                title="Play / Pause (Space)"
                className="btn-primary h-7 w-7 flex items-center justify-center cursor-pointer"
              >
                {isPlaying ? (
                  <TriageIcon name="pause" size={14} />
                ) : (
                  <TriageIcon name="play" size={14} />
                )}
              </button>
              <button
                type="button"
                onClick={() => seekTo(currentTimeMs + 1000)}
                title="Forward 1 second"
                className="h-7 w-7 rounded-[4px] text-[#A1A1A1] hover:text-[#FAFAFA] hover:bg-white/[0.078] flex items-center justify-center transition-colors cursor-pointer"
              >
                <TriageIcon name="skip-forward" size={14} />
              </button>

              <span className="ml-2 font-mono text-[12px] tabular-nums text-[#FAFAFA]">
                {formatTime(currentTimeMs, true)}{" "}
                <span className="text-[#737373]">/ {formatTime(durationMs, true)}</span>
              </span>

              <button
                type="button"
                onClick={cycleSpeed}
                title="Playback speed"
                className="btn-secondary ml-1 h-7 px-2 font-mono text-[11px] tabular-nums text-[#D4D4D4] cursor-pointer"
              >
                {SPEEDS[speedIdx]}x
              </button>

              <button
                type="button"
                onClick={() => setLoopRange((v) => !v)}
                disabled={!selectedRange}
                title="Loop selected range"
                className={`h-7 px-2 rounded-[5px] border text-[11px] flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 ${
                  loopRange
                    ? "bg-[#E5E5E5] border-[#FAFAFA] text-[#0A0A0A]"
                    : "bg-white/[0.043] border-white/[0.086] text-[#A1A1A1] hover:text-[#FAFAFA] hover:bg-white/[0.078]"
                }`}
              >
                <TriageIcon name="repeat" size={13} />
              </button>

              <span className="mx-1 h-4 w-px bg-white/[0.086]" aria-hidden="true" />

              {/* Playback volume & mute control */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  title={isEffectivelyMuted ? "Unmute audio" : "Mute audio"}
                  aria-label={isEffectivelyMuted ? "Unmute audio" : "Mute audio"}
                  aria-pressed={isEffectivelyMuted}
                  className={`h-7 w-7 rounded-[4px] flex items-center justify-center transition-colors cursor-pointer hover:bg-white/[0.078] ${
                    isEffectivelyMuted
                      ? "text-[#737373] hover:text-[#FAFAFA]"
                      : "text-[#A1A1A1] hover:text-[#FAFAFA]"
                  }`}
                >
                  <TriageIcon name={isEffectivelyMuted ? "volume-mute" : "volume"} size={14} />
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={effectiveVolume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="Playback volume"
                  title={`Volume ${volumePct}%`}
                  style={{
                    background: `linear-gradient(to right, #e5e5e5 0%, #e5e5e5 ${volumePct}%, #262626 ${volumePct}%, #262626 100%)`,
                  }}
                  className="volume-slider w-20 cursor-pointer"
                />
                <span className="w-8 text-right font-mono text-[11px] tabular-nums text-[#A1A1A1]">
                  {volumePct}%
                </span>
              </div>
            </div>

            {/* Pin Start / Pin End Controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePinStart}
                className={`h-7 px-2.5 rounded-[5px] text-[11px] font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${
                  pendingStartMs !== null
                    ? "bg-[#F59E0B]/[0.14] border-[#F59E0B]/45 text-[#FAFAFA]"
                    : "bg-white/[0.043] hover:bg-white/[0.078] border-white/[0.086] text-[#D4D4D4]"
                }`}
              >
                <span>Pin start</span>
                <span className="kbd">I</span>
              </button>
              <button
                type="button"
                onClick={handlePinEnd}
                className="btn-secondary h-7 px-2.5 text-[11px] text-[#D4D4D4] flex items-center gap-1.5 cursor-pointer"
              >
                <span>Pin end</span>
                <span className="kbd">O</span>
              </button>
            </div>
          </div>

          {/* CapCut-style Matte-Graphite Timeline */}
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
        <aside className="w-88 shrink-0 border-l border-white/[0.086] bg-[#101010] flex flex-col">
          <div className="h-11 px-4 border-b border-white/[0.086] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-[#FAFAFA]">Feedback</span>
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#202020] border border-white/[0.086] text-[11px] font-mono tabular-nums text-[#A1A1A1]">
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
              className="btn-secondary h-7 px-2.5 text-[11px] inline-flex items-center gap-1 cursor-pointer"
            >
              <TriageIcon name="plus" size={13} />
              <span>Add here</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {draft.ranges.length === 0 ? (
              <div className="py-12 px-4 text-center text-[12px] text-[#A1A1A1] leading-relaxed">
                Scrub to a bug moment, press <span className="kbd">I</span> for start and{" "}
                <span className="kbd">O</span> for end (or click{" "}
                <strong className="text-[#FAFAFA] font-medium">Add here</strong>) to attach a
                feedback note.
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
                    className={`p-3 rounded-[6px] border transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[#171717] border-white/[0.24]"
                        : "bg-[#171717]/60 border-white/[0.086] hover:border-white/[0.149]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-[11px] font-mono tabular-nums text-[#FAFAFA] font-medium">
                        #{idx + 1} · {formatTime(range.startMs, true)} – {formatTime(range.endMs, true)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteRange(range.id);
                        }}
                        title="Remove feedback range"
                        className="p-1 rounded-[4px] text-[#737373] hover:text-[#FF6568] hover:bg-white/[0.043] transition-colors cursor-pointer"
                      >
                        <TriageIcon name="trash" size={13} />
                      </button>
                    </div>

                    {/* Optional quick tags */}
                    <div className="flex items-center gap-1.5 mb-2.5">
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
                            className={`px-2 py-0.5 rounded-[4px] border text-[11px] font-medium transition-colors cursor-pointer ${
                              active
                                ? "bg-[#E5E5E5] border-[#FAFAFA] text-[#0A0A0A]"
                                : "bg-[#262626] border-white/[0.086] text-[#A1A1A1] hover:text-[#FAFAFA]"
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
                      className="w-full rounded-[5px] bg-[#202020] border border-white/[0.086] focus:border-white/[0.24] focus:outline-none px-2.5 py-2 text-[12px] text-[#FAFAFA] placeholder:text-[#737373] resize-y"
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

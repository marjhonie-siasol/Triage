import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  ExportResult,
  FeedbackRange,
  FeedbackTag,
  FrameAnnotation,
  SessionData,
} from "../types/session";
import { clamp, formatTime } from "../lib/format";
import { buildAgentPrompt, exportSessionBundle } from "../lib/exporter";
import { Timeline } from "../components/Timeline";
import { AnnotationOverlay, type DrawTool } from "../components/AnnotationOverlay";
import { TriageIcon } from "../components/TriageIcon";

interface EditorViewProps {
  session: SessionData;
  onBack: () => void;
  onSessionUpdated: (updated: SessionData) => void;
}

const TAGS: FeedbackTag[] = ["Bug", "UI", "Behavior"];
const SPEEDS = [1, 1.5, 2];

export function EditorView({ session, onBack, onSessionUpdated }: EditorViewProps) {
  const [draft, setDraft] = useState<SessionData>(session);
  const [selectedRangeId, setSelectedRangeId] = useState<string | null>(
    session.ranges[0]?.id ?? null
  );
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(Math.max(1000, session.durationMs));
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopRange, setLoopRange] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [pendingStartMs, setPendingStartMs] = useState<number | null>(null);
  const [drawTool, setDrawTool] = useState<DrawTool>("none");
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [exporting, setExporting] = useState<{ current: number; total: number } | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);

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
      annotations: [],
      pinnedFrames: [],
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

  const handleAddAnnotation = (annotation: FrameAnnotation) => {
    if (!selectedRange) return;
    updateRange(selectedRange.id, {
      annotations: [...selectedRange.annotations, annotation],
    });
    setDrawTool("none");
  };

  const handlePinCurrentFrame = () => {
    if (!selectedRange) return;
    const ts = clamp(Math.round(currentTimeMs), selectedRange.startMs, selectedRange.endMs);
    if (selectedRange.pinnedFrames.some((p) => Math.abs(p - ts) < 200)) return;
    updateRange(selectedRange.id, {
      pinnedFrames: [...selectedRange.pinnedFrames, ts].sort((a, b) => a - b),
    });
  };

  // Keyboard shortcuts (ignored while typing in an input or textarea)
  useEffect(() => {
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

  const handleExport = async () => {
    if (draft.ranges.length === 0) {
      setError("Pin at least one [start, end] feedback range before exporting.");
      return;
    }
    setError(null);
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Choose folder to export Triage AI feedback bundle",
        defaultPath: draft.lastExportDir ?? undefined,
      });
      if (!selected || typeof selected !== "string") return;

      setExporting({ current: 0, total: 1 });
      const result = await exportSessionBundle(videoUrl, draft, selected, (current, total) => {
        setExporting({ current, total });
      });

      commitDraft((prev) => ({ ...prev, lastExportDir: selected }));
      setExportResult(result);

      const prompt = buildAgentPrompt(result.feedbackPath);
      await navigator.clipboard.writeText(prompt).catch(() => {});
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 3000);
    } catch (err) {
      setError(`Export failed: ${String(err)}`);
    } finally {
      setExporting(null);
    }
  };

  const handleCopyPrompt = async () => {
    if (!exportResult) return;
    await navigator.clipboard.writeText(buildAgentPrompt(exportResult.feedbackPath));
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 2000);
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
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExport}
            className="btn-primary h-7 px-3 disabled:opacity-60 text-[12px] flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="download" size={13} />
            <span>
              {exporting
                ? `Extracting ${exporting.current}/${exporting.total}`
                : "Export for AI"}
            </span>
          </button>
        </div>
      </header>

      {/* Optional Error / Export Confirmation Banner */}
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

      {exportResult && (
        <div className="px-4 py-2 bg-[#00BB7F]/[0.1] border-b border-[#00BB7F]/30 text-[12px] text-[#FAFAFA] flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 truncate">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00BB7F] shrink-0" />
            <span className="truncate">
              Exported <span className="font-mono tabular-nums">{exportResult.frameCount}</span>{" "}
              frames to{" "}
              <span className="font-mono text-[#00BB7F]">{exportResult.feedbackPath}</span>
            </span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="btn-secondary h-7 px-2.5 text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedPrompt ? (
                <>
                  <TriageIcon name="check" size={13} className="text-[#00BB7F]" />
                  <span>Prompt copied</span>
                </>
              ) : (
                <>
                  <TriageIcon name="copy" size={13} />
                  <span>Copy AI prompt</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void invoke("open_in_explorer", { path: exportResult.bundleDir })}
              className="btn-secondary h-7 px-2.5 text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <TriageIcon name="folder" size={13} />
              <span>Open folder</span>
            </button>
          </div>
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
              {selectedRange && (
                <AnnotationOverlay
                  tool={drawTool}
                  currentTimeMs={currentTimeMs}
                  annotations={selectedRange.annotations}
                  onAddAnnotation={handleAddAnnotation}
                />
              )}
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

            {/* Frame Draw / Extra Frame Pin Controls (active when a range is selected) */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!selectedRange}
                onClick={() => {
                  videoRef.current?.pause();
                  setDrawTool((t) => (t === "rect" ? "none" : "rect"));
                }}
                title="Draw highlight box on paused frame"
                className={`h-7 px-2.5 rounded-[5px] border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                  drawTool === "rect"
                    ? "bg-[#FF6568]/[0.14] border-[#FF6568]/50 text-[#FAFAFA]"
                    : "bg-white/[0.043] hover:bg-white/[0.078] border-white/[0.086] text-[#D4D4D4]"
                }`}
              >
                <TriageIcon name="box" size={13} className={drawTool === "rect" ? "text-[#FF6568]" : ""} />
                <span>Box</span>
              </button>
              <button
                type="button"
                disabled={!selectedRange}
                onClick={() => {
                  videoRef.current?.pause();
                  setDrawTool((t) => (t === "arrow" ? "none" : "arrow"));
                }}
                title="Draw arrow on paused frame"
                className={`h-7 px-2.5 rounded-[5px] border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                  drawTool === "arrow"
                    ? "bg-[#FF6568]/[0.14] border-[#FF6568]/50 text-[#FAFAFA]"
                    : "bg-white/[0.043] hover:bg-white/[0.078] border-white/[0.086] text-[#D4D4D4]"
                }`}
              >
                <TriageIcon name="arrow-up-right" size={13} className={drawTool === "arrow" ? "text-[#FF6568]" : ""} />
                <span>Arrow</span>
              </button>
              <button
                type="button"
                disabled={!selectedRange}
                onClick={handlePinCurrentFrame}
                title="Force-include this exact frame on export"
                className="btn-secondary h-7 px-2.5 text-[11px] text-[#D4D4D4] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <TriageIcon name="bookmark" size={13} />
                <span>Pin frame</span>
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

                    {(range.annotations.length > 0 || range.pinnedFrames.length > 0) && (
                      <div className="mt-2 flex items-center justify-between text-[11px] text-[#A1A1A1] font-mono tabular-nums">
                        <span>
                          {range.annotations.length > 0
                            ? `${range.annotations.length} highlight${range.annotations.length === 1 ? "" : "s"}`
                            : ""}
                          {range.annotations.length > 0 && range.pinnedFrames.length > 0 ? " · " : ""}
                          {range.pinnedFrames.length > 0
                            ? `${range.pinnedFrames.length} pinned frame${range.pinnedFrames.length === 1 ? "" : "s"}`
                            : ""}
                        </span>
                        {range.annotations.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updateRange(range.id, { annotations: [] });
                            }}
                            className="text-[#737373] hover:text-[#FF6568] cursor-pointer"
                          >
                            Clear marks
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  Copy,
  Download,
  FolderOpen,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
} from "lucide-react";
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

  const handlePinMarkerClick = (pinMs: number) => {
    seekTo(pinMs);
  };

  const handleCreateRangeFromPin = (pinMs: number) => {
    createRange(Math.max(0, pinMs - 3000), Math.min(durationMs, pinMs + 2000));
    seekTo(Math.max(0, pinMs - 3000));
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
    <div className="h-full flex flex-col bg-[#0F172A] text-slate-100">
      {/* Editor Header */}
      <header className="h-14 px-4 border-b border-slate-800/90 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="h-8 px-2.5 rounded-lg text-slate-300 hover:text-slate-100 hover:bg-slate-800 flex items-center gap-1.5 text-sm transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" strokeWidth={1.75} />
            <span>Home</span>
          </button>

          <span className="h-4 w-px bg-slate-800" />

          <input
            type="text"
            value={draft.title}
            onChange={(e) => commitDraft((prev) => ({ ...prev, title: e.target.value }))}
            aria-label="Session title"
            className="bg-transparent text-sm font-medium text-slate-100 px-2 py-1 rounded-md border border-transparent hover:border-slate-700 focus:border-[#0EA5E9] focus:outline-none w-64 truncate"
          />

          <span className="text-xs text-slate-500">
            {saveState === "saving" ? "Saving..." : "Saved"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExport}
            className="h-8 px-3.5 rounded-lg bg-[#0EA5E9] hover:bg-[#38bdf8] disabled:opacity-60 text-slate-950 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" strokeWidth={2} />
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
        <div className="px-4 py-2 bg-[#F43F5E]/12 border-b border-[#F43F5E]/30 text-xs text-rose-200 flex items-center justify-between">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {exportResult && (
        <div className="px-4 py-2 bg-[#0EA5E9]/12 border-b border-[#0EA5E9]/30 text-xs text-sky-100 flex items-center justify-between gap-3">
          <span className="truncate">
            Exported <span className="font-mono">{exportResult.frameCount}</span> frames to{" "}
            <span className="font-mono text-sky-300">{exportResult.feedbackPath}</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyPrompt}
              className="h-7 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedPrompt ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Prompt copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy AI prompt</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void invoke("open_in_explorer", { path: exportResult.bundleDir })}
              className="h-7 px-2.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Open folder</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace: Left (Video + Timeline) | Right (Feedback Chat Sidebar) */}
      <div className="flex-1 min-h-0 flex">
        {/* Left column */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Video Preview Stage */}
          <div className="flex-1 min-h-0 bg-[#070B14] flex items-center justify-center p-4 overflow-hidden">
            <div className="relative max-w-full max-h-full aspect-video flex items-center justify-center rounded-lg overflow-hidden border border-slate-800 bg-black">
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
          <div className="h-12 px-4 bg-[#0B1120] border-t border-slate-800/90 flex items-center justify-between gap-3 shrink-0">
            {/* Playback controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => seekTo(currentTimeMs - 1000)}
                title="Back 1 second"
                className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <SkipBack className="w-4 h-4" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                title="Play / Pause (Space)"
                className="h-8 w-8 rounded-lg bg-slate-100 hover:bg-white text-slate-950 flex items-center justify-center transition-colors cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => seekTo(currentTimeMs + 1000)}
                title="Forward 1 second"
                className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <SkipForward className="w-4 h-4" strokeWidth={1.75} />
              </button>

              <span className="ml-2 font-mono text-xs tabular-nums text-slate-200">
                {formatTime(currentTimeMs, true)}{" "}
                <span className="text-slate-500">/ {formatTime(durationMs, true)}</span>
              </span>

              <button
                type="button"
                onClick={cycleSpeed}
                title="Playback speed"
                className="ml-1 h-7 px-2 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-800 font-mono text-[11px] tabular-nums text-slate-300 cursor-pointer"
              >
                {SPEEDS[speedIdx]}x
              </button>

              <button
                type="button"
                onClick={() => setLoopRange((v) => !v)}
                disabled={!selectedRange}
                title="Loop selected range"
                className={`h-7 px-2 rounded-md border text-xs flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 ${
                  loopRange
                    ? "bg-[#0EA5E9]/20 border-[#0EA5E9] text-sky-200"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                <Repeat className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>

            {/* Pin Start / Pin End Controls */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePinStart}
                className={`h-8 px-2.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors cursor-pointer ${
                  pendingStartMs !== null
                    ? "bg-[#0EA5E9]/20 border-[#0EA5E9] text-sky-200"
                    : "bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200"
                }`}
              >
                <span>Pin start</span>
                <span className="kbd">I</span>
              </button>
              <button
                type="button"
                onClick={handlePinEnd}
                className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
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
                className={`h-8 px-2.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                  drawTool === "rect"
                    ? "bg-[#F43F5E]/20 border-[#F43F5E] text-rose-200"
                    : "bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300"
                }`}
              >
                <Square className="w-3.5 h-3.5" strokeWidth={1.75} />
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
                className={`h-8 px-2.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                  drawTool === "arrow"
                    ? "bg-[#F43F5E]/20 border-[#F43F5E] text-rose-200"
                    : "bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300"
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Arrow</span>
              </button>
              <button
                type="button"
                disabled={!selectedRange}
                onClick={handlePinCurrentFrame}
                title="Force-include this exact frame on export"
                className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Bookmark className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Pin frame</span>
              </button>
            </div>
          </div>

          {/* CapCut-style Timeline */}
          <Timeline
            durationMs={durationMs}
            currentTimeMs={currentTimeMs}
            pins={draft.pins}
            ranges={draft.ranges}
            selectedRangeId={selectedRangeId}
            pendingStartMs={pendingStartMs}
            onSeek={seekTo}
            onSelectRange={setSelectedRangeId}
            onUpdateRangeBounds={(id, startMs, endMs) => updateRange(id, { startMs, endMs })}
            onPinClick={handlePinMarkerClick}
          />
        </div>

        {/* Right Sidebar: Feedback Chats */}
        <aside className="w-88 shrink-0 border-l border-slate-800/90 bg-[#0F172A] flex flex-col">
          <div className="h-12 px-4 border-b border-slate-800/90 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-slate-100">Feedback</span>
              <span className="text-xs font-mono tabular-nums text-slate-400">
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
              className="h-7 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Add here</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {/* Show F9 pins as quick-convert chips if user dropped any during recording */}
            {draft.pins.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800">
                <div className="text-xs text-slate-400 mb-2">
                  Live pins from recording ({draft.pins.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.pins.map((pinMs, idx) => (
                    <button
                      key={`${pinMs}-${idx}`}
                      type="button"
                      onClick={() => handleCreateRangeFromPin(pinMs)}
                      title="Create feedback range around this pin"
                      className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-mono tabular-nums text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#F43F5E]" />
                      {formatTime(pinMs)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {draft.ranges.length === 0 ? (
              <div className="py-12 px-4 text-center text-xs text-slate-400 leading-relaxed">
                Scrub to a bug moment, press <span className="kbd">I</span> for start and{" "}
                <span className="kbd">O</span> for end (or click <strong className="text-slate-200 font-medium">Add here</strong>) to attach a feedback note.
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
                    className={`p-3 rounded-xl border transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-slate-900 border-[#0EA5E9]/70"
                        : "bg-slate-900/50 border-slate-800 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-mono tabular-nums text-sky-300 font-medium">
                        #{idx + 1} · {formatTime(range.startMs, true)} – {formatTime(range.endMs, true)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteRange(range.id);
                        }}
                        title="Remove feedback range"
                        className="p-1 rounded text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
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
                            className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                              active
                                ? "bg-slate-100 text-slate-950"
                                : "bg-slate-800/90 text-slate-400 hover:text-slate-200"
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
                      className="w-full rounded-lg bg-slate-950/90 border border-slate-800 focus:border-[#0EA5E9] focus:outline-none px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 resize-y"
                    />

                    {(range.annotations.length > 0 || range.pinnedFrames.length > 0) && (
                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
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
                            className="text-slate-500 hover:text-rose-400 cursor-pointer"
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

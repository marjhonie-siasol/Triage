import { useRef, useState } from "react";
import type { FeedbackRange } from "../types/session";
import { clamp, formatTime } from "../lib/format";

interface TimelineProps {
  durationMs: number;
  currentTimeMs: number;
  ranges: FeedbackRange[];
  selectedRangeId: string | null;
  pendingStartMs: number | null;
  onSeek: (ms: number) => void;
  onSelectRange: (id: string) => void;
  onUpdateRangeBounds: (id: string, startMs: number, endMs: number) => void;
}

type DragState =
  | { type: "scrub" }
  | { type: "resize-start"; rangeId: string; endMs: number }
  | { type: "resize-end"; rangeId: string; startMs: number };

export function Timeline({
  durationMs,
  currentTimeMs,
  ranges,
  selectedRangeId,
  pendingStartMs,
  onSeek,
  onSelectRange,
  onUpdateRangeBounds,
}: TimelineProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const safeDuration = Math.max(1000, durationMs);
  const toPct = (ms: number) => `${clamp((ms / safeDuration) * 100, 0, 100)}%`;

  const clientXToMs = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return Math.round(ratio * safeDuration);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.noScrub === "true") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ type: "scrub" });
    onSeek(clientXToMs(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const ms = clientXToMs(e.clientX);
    if (drag.type === "scrub") {
      onSeek(ms);
    } else if (drag.type === "resize-start") {
      const nextStart = clamp(ms, 0, Math.max(0, drag.endMs - 300));
      onUpdateRangeBounds(drag.rangeId, nextStart, drag.endMs);
      onSeek(nextStart);
    } else if (drag.type === "resize-end") {
      const nextEnd = clamp(ms, Math.min(safeDuration, drag.startMs + 300), safeDuration);
      onUpdateRangeBounds(drag.rangeId, drag.startMs, nextEnd);
      onSeek(nextEnd);
    }
  };

  const handlePointerUp = () => {
    setDrag(null);
  };

  // Build 6–8 evenly spaced ruler ticks
  const tickCount = 6;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) =>
    Math.round((safeDuration * i) / tickCount)
  );

  return (
    <div className="select-none bg-[#101010] border-t border-white/[0.086] px-4 pt-2.5 pb-3.5">
      {/* Time ruler */}
      <div className="relative h-4 mb-1.5 text-[11px] font-mono tabular-nums text-[#737373]">
        {ticks.map((ms, idx) => (
          <span
            key={idx}
            className="absolute top-0 -translate-x-1/2 first:translate-x-0 last:-translate-x-full"
            style={{ left: toPct(ms) }}
          >
            {formatTime(ms)}
          </span>
        ))}
      </div>

      {/* Main interactive track */}
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="relative h-[74px] rounded-[6px] bg-[#171717] border border-white/[0.086] cursor-pointer overflow-visible"
      >
        {/* Subtle horizontal lane divider */}
        <div className="absolute inset-x-0 top-1/2 h-px bg-white/[0.086] pointer-events-none" />

        {/* Active played progress rail */}
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 bg-[#262626] pointer-events-none">
          <div
            className="h-full bg-white/[0.24]"
            style={{ width: toPct(currentTimeMs) }}
          />
        </div>

        {/* Pending start pin indicator when user pressed Pin Start (I) */}
        {pendingStartMs !== null && (
          <div
            className="absolute top-1 bottom-1 w-0.5 bg-[#F59E0B] pointer-events-none z-20"
            style={{ left: toPct(pendingStartMs) }}
          >
            <span className="absolute -top-5 left-1 px-1.5 py-0.5 rounded-[4px] bg-[#F59E0B] text-[#0A0A0A] text-[10px] font-mono font-semibold whitespace-nowrap">
              In {formatTime(pendingStartMs)}
            </span>
          </div>
        )}

        {/* Saved [start, end] feedback ranges */}
        {ranges.map((range, idx) => {
          const leftPct = (range.startMs / safeDuration) * 100;
          const widthPct = Math.max(((range.endMs - range.startMs) / safeDuration) * 100, 1.2);
          const isSelected = range.id === selectedRangeId;

          return (
            <div
              key={range.id}
              data-no-scrub="true"
              onClick={(e) => {
                e.stopPropagation();
                onSelectRange(range.id);
                onSeek(range.startMs);
              }}
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
              className={`absolute top-2.5 bottom-2.5 rounded-[5px] transition-colors z-10 flex items-center justify-center ${
                isSelected
                  ? "bg-white/[0.16] border border-[#E5E5E5] text-[#FAFAFA]"
                  : "bg-[#262626]/90 hover:bg-white/[0.11] border border-white/[0.149] text-[#D4D4D4]"
              }`}
            >
              <span className="text-[11px] font-mono font-medium truncate px-2 pointer-events-none">
                #{idx + 1}
              </span>

              {/* Left resize handle */}
              <div
                data-no-scrub="true"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  trackRef.current?.setPointerCapture(e.pointerId);
                  onSelectRange(range.id);
                  setDrag({ type: "resize-start", rangeId: range.id, endMs: range.endMs });
                }}
                title="Drag to adjust start time"
                className={`absolute -left-1 top-1 bottom-1 w-1.5 rounded-[2px] cursor-ew-resize transition-opacity ${
                  isSelected
                    ? "bg-[#E5E5E5] opacity-95 hover:opacity-100"
                    : "bg-[#A1A1A1] opacity-70 hover:opacity-100"
                }`}
              />

              {/* Right resize handle */}
              <div
                data-no-scrub="true"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  trackRef.current?.setPointerCapture(e.pointerId);
                  onSelectRange(range.id);
                  setDrag({ type: "resize-end", rangeId: range.id, startMs: range.startMs });
                }}
                title="Drag to adjust end time"
                className={`absolute -right-1 top-1 bottom-1 w-1.5 rounded-[2px] cursor-ew-resize transition-opacity ${
                  isSelected
                    ? "bg-[#E5E5E5] opacity-95 hover:opacity-100"
                    : "bg-[#A1A1A1] opacity-70 hover:opacity-100"
                }`}
              />
            </div>
          );
        })}

        {/* Vertical Playhead Blade */}
        <div
          className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-[#FAFAFA] pointer-events-none z-30"
          style={{ left: toPct(currentTimeMs) }}
        >
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-[2px] bg-[#FAFAFA] rotate-45" />
        </div>
      </div>
    </div>
  );
}

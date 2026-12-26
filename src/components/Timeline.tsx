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
  const [hoveredRangeId, setHoveredRangeId] = useState<string | null>(null);

  const safeDuration = Math.max(1000, durationMs);
  const toPctNum = (ms: number) => clamp((ms / safeDuration) * 100, 0, 100);
  const toPct = (ms: number) => `${toPctNum(ms)}%`;

  const clientXToMs = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return Math.round(ratio * safeDuration);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-no-scrub="true"]')) return;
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

  // Build evenly spaced ruler ticks
  const tickCount = 6;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) =>
    Math.round((safeDuration * i) / tickCount)
  );

  const pendingPct = pendingStartMs !== null ? toPctNum(pendingStartMs) : null;

  return (
    <div className="select-none bg-[#101010] border-t border-white/[0.086] px-4 pt-2 pb-2.5">
      {/* Time ruler */}
      <div className="relative h-4 mb-1 text-[11px] font-mono tabular-nums text-[#737373]">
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

      {/* Sleek interactive scrub area centered around the slim horizontal rail */}
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative h-14 cursor-pointer overflow-visible"
      >
        {/* Base horizontal timeline rail + played progress fill */}
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-2 rounded-full bg-[#262626] overflow-hidden pointer-events-none">
          <div
            className="h-full bg-white/[0.22]"
            style={{ width: toPct(currentTimeMs) }}
          />
        </div>

        {/* Inline pinned [start, end] range segments directly on the horizontal rail */}
        {ranges.map((range, idx) => {
          const leftPct = toPctNum(range.startMs);
          const rawWidthPct = ((range.endMs - range.startMs) / safeDuration) * 100;
          const widthPct = clamp(Math.max(rawWidthPct, 0.8), 0, 100 - leftPct);
          const endPct = clamp(leftPct + widthPct, 0, 100);
          const chipPct = clamp(leftPct + widthPct / 2, 1.5, 98.5);
          const isSelected = range.id === selectedRangeId;
          const isHovered = range.id === hoveredRangeId;
          const isResizing =
            drag !== null &&
            (drag.type === "resize-start" || drag.type === "resize-end") &&
            drag.rangeId === range.id;
          const isActive = isSelected || isResizing;

          return (
            <div key={range.id}>
              {/* Compact monochrome label chip seated cleanly above the segment */}
              <button
                type="button"
                data-no-scrub="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectRange(range.id);
                  onSeek(range.startMs);
                }}
                onMouseEnter={() => setHoveredRangeId(range.id)}
                onMouseLeave={() =>
                  setHoveredRangeId((prev) => (prev === range.id ? null : prev))
                }
                title={`#${idx + 1} · ${formatTime(range.startMs, true)} – ${formatTime(range.endMs, true)}`}
                style={{ left: `${chipPct}%` }}
                className={`absolute top-0.5 -translate-x-1/2 h-[17px] px-1.5 rounded-[4px] border text-[10px] font-mono leading-none tabular-nums inline-flex items-center justify-center whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? "z-25 bg-[#FAFAFA] border-[#FAFAFA] text-[#0A0A0A] font-semibold"
                    : isHovered
                      ? "z-20 bg-[#2E2E2E] border-white/[0.28] text-[#FAFAFA] font-medium"
                      : "z-15 bg-[#202020] border-white/[0.149] text-[#D4D4D4] font-medium"
                }`}
              >
                #{idx + 1}
              </button>

              {/* Inline segment highlight directly on the h-2 horizontal rail */}
              <div
                onPointerDown={() => onSelectRange(range.id)}
                onMouseEnter={() => setHoveredRangeId(range.id)}
                onMouseLeave={() =>
                  setHoveredRangeId((prev) => (prev === range.id ? null : prev))
                }
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                className={`absolute top-1/2 -translate-y-1/2 h-2 rounded-[2px] transition-colors ${
                  isActive
                    ? "z-20 bg-[#FAFAFA]"
                    : isHovered
                      ? "z-15 bg-[#B5B5B5]"
                      : "z-10 bg-[#8A8A8A]"
                }`}
              />

              {/* Start resize handle tick (w-1 h-4 inside generous w-3 hit zone) */}
              <div
                data-no-scrub="true"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  trackRef.current?.setPointerCapture(e.pointerId);
                  onSelectRange(range.id);
                  setDrag({ type: "resize-start", rangeId: range.id, endMs: range.endMs });
                }}
                onMouseEnter={() => setHoveredRangeId(range.id)}
                onMouseLeave={() =>
                  setHoveredRangeId((prev) => (prev === range.id ? null : prev))
                }
                title="Drag to adjust start time"
                style={{ left: `${leftPct}%` }}
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-6 flex items-center justify-center cursor-ew-resize ${
                  isActive ? "z-25" : "z-20"
                }`}
              >
                <span
                  className={`w-1 h-4 rounded-full shadow-[0_0_0_1px_rgba(10,10,10,0.65)] transition-colors ${
                    isActive
                      ? "bg-[#FAFAFA]"
                      : isHovered
                        ? "bg-[#D4D4D4]"
                        : "bg-[#A1A1A1]"
                  }`}
                />
              </div>

              {/* End resize handle tick (w-1 h-4 inside generous w-3 hit zone) */}
              <div
                data-no-scrub="true"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  trackRef.current?.setPointerCapture(e.pointerId);
                  onSelectRange(range.id);
                  setDrag({ type: "resize-end", rangeId: range.id, startMs: range.startMs });
                }}
                onMouseEnter={() => setHoveredRangeId(range.id)}
                onMouseLeave={() =>
                  setHoveredRangeId((prev) => (prev === range.id ? null : prev))
                }
                title="Drag to adjust end time"
                style={{ left: `${endPct}%` }}
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-6 flex items-center justify-center cursor-ew-resize ${
                  isActive ? "z-25" : "z-20"
                }`}
              >
                <span
                  className={`w-1 h-4 rounded-full shadow-[0_0_0_1px_rgba(10,10,10,0.65)] transition-colors ${
                    isActive
                      ? "bg-[#FAFAFA]"
                      : isHovered
                        ? "bg-[#D4D4D4]"
                        : "bg-[#A1A1A1]"
                  }`}
                />
              </div>
            </div>
          );
        })}

        {/* Pending start pin indicator when user pressed Pin Start (I) */}
        {pendingStartMs !== null && pendingPct !== null && (
          <div
            className="absolute top-2 bottom-2 w-0.5 -translate-x-1/2 bg-[#F59E0B] pointer-events-none z-25"
            style={{ left: `${pendingPct}%` }}
          >
            <span
              className={`absolute -top-4 px-1.5 py-0.5 rounded-[4px] bg-[#F59E0B] text-[#0A0A0A] text-[10px] font-mono font-semibold leading-none whitespace-nowrap ${
                pendingPct > 85 ? "right-1.5" : "left-1.5"
              }`}
            >
              In {formatTime(pendingStartMs)}
            </span>
          </div>
        )}

        {/* Vertical Playhead Blade */}
        <div
          className="absolute top-1 bottom-1 w-0.5 -translate-x-1/2 bg-[#FAFAFA] pointer-events-none z-30"
          style={{ left: toPct(currentTimeMs) }}
        >
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-[1.5px] bg-[#FAFAFA] rotate-45" />
        </div>
      </div>
    </div>
  );
}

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
    <div className="select-none bg-[var(--bg-canvas)] border-t border-[var(--border-seam)] px-5 pt-2.5 pb-3">
      {/* Time ruler */}
      <div className="relative h-4 mb-1 text-[0.7rem] tabular-nums text-[var(--text-muted)]">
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

      {/* Interactive scrub area centered around the slim horizontal rail */}
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative h-14 cursor-pointer overflow-visible"
      >
        {/* Base horizontal timeline rail and played progress fill */}
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-2 rounded-[0.25rem] bg-[var(--rail-track)] overflow-hidden pointer-events-none">
          <div
            className="h-full bg-[var(--rail-played)]"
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
              {/* Compact label chip seated cleanly above the segment */}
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
                title={`Feedback ${idx + 1} (${formatTime(range.startMs, true)} – ${formatTime(range.endMs, true)})`}
                aria-label={`Feedback ${idx + 1} (${formatTime(range.startMs, true)} – ${formatTime(range.endMs, true)})`}
                style={{ left: `${chipPct}%` }}
                className={`absolute top-0.5 -translate-x-1/2 h-[1.125rem] px-1.5 rounded-[0.25rem] border text-[0.6875rem] leading-none tabular-nums inline-flex items-center justify-center whitespace-nowrap transition-[background-color,border-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                  isActive
                    ? "z-25 bg-[var(--cta-bg)] border-[var(--cta-bg)] text-[var(--cta-ink)] font-medium"
                    : isHovered
                      ? "z-20 bg-[var(--bg-hover)] border-[var(--border-strong)] text-[var(--text-primary)] font-medium"
                      : "z-15 bg-[var(--bg-raised)] border-[var(--border-seam)] text-[var(--text-secondary)] font-medium"
                }`}
              >
                {idx + 1}
              </button>

              {/* Inline segment highlight directly on the horizontal rail */}
              <div
                onPointerDown={() => onSelectRange(range.id)}
                onMouseEnter={() => setHoveredRangeId(range.id)}
                onMouseLeave={() =>
                  setHoveredRangeId((prev) => (prev === range.id ? null : prev))
                }
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                className={`absolute top-1/2 -translate-y-1/2 h-2 rounded-[0.125rem] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isActive
                    ? "z-20 bg-[var(--rail-segment-active)]"
                    : isHovered
                      ? "z-15 bg-[var(--rail-segment-hover)]"
                      : "z-10 bg-[var(--rail-segment)]"
                }`}
              />

              {/* Start resize handle tick inside generous hit zone */}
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
                  className={`w-1 h-4 rounded-[0.125rem] shadow-[0_0_0_1px_var(--rail-handle-ring)] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isActive
                      ? "bg-[var(--rail-handle-active)]"
                      : isHovered
                        ? "bg-[var(--rail-handle-hover)]"
                        : "bg-[var(--rail-handle)]"
                  }`}
                />
              </div>

              {/* End resize handle tick inside generous hit zone */}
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
                  className={`w-1 h-4 rounded-[0.125rem] shadow-[0_0_0_1px_var(--rail-handle-ring)] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isActive
                      ? "bg-[var(--rail-handle-active)]"
                      : isHovered
                        ? "bg-[var(--rail-handle-hover)]"
                        : "bg-[var(--rail-handle)]"
                  }`}
                />
              </div>
            </div>
          );
        })}

        {/* Pending start pin indicator when user pressed Pin start (I) */}
        {pendingStartMs !== null && pendingPct !== null && (
          <div
            className="absolute top-2 bottom-2 w-0.5 -translate-x-1/2 bg-[var(--accent-amber)] pointer-events-none z-25"
            style={{ left: `${pendingPct}%` }}
          >
            <span
              className={`absolute -top-4 px-1.5 py-0.5 rounded-[0.25rem] bg-[var(--accent-amber)] text-[var(--accent-amber-ink)] text-[0.6875rem] font-medium tabular-nums leading-none whitespace-nowrap ${
                pendingPct > 85 ? "right-1.5" : "left-1.5"
              }`}
            >
              In {formatTime(pendingStartMs)}
            </span>
          </div>
        )}

        {/* Vertical Playhead Blade */}
        <div
          className="absolute top-1 bottom-1 w-0.5 -translate-x-1/2 bg-[var(--playhead)] pointer-events-none z-30"
          style={{ left: toPct(currentTimeMs) }}
        >
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-[0.1rem] bg-[var(--playhead)] rotate-45" />
        </div>
      </div>
    </div>
  );
}

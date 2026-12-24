import { useRef, useState } from "react";

export interface FrameAnnotation {
  id: string;
  timestampMs: number;
  kind: "rect" | "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type DrawTool = "none" | "rect" | "arrow";

interface AnnotationOverlayProps {
  tool: DrawTool;
  currentTimeMs: number;
  annotations: FrameAnnotation[];
  onAddAnnotation: (annotation: FrameAnnotation) => void;
}

export function AnnotationOverlay({
  tool,
  currentTimeMs,
  annotations,
  onAddAnnotation,
}: AnnotationOverlayProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draft, setDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const visible = annotations.filter((a) => Math.abs(a.timestampMs - currentTimeMs) <= 350);

  const getNormalizedPoint = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool === "none") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedPoint(e);
    setDraft({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draft) return;
    const pt = getNormalizedPoint(e);
    setDraft({ ...draft, x2: pt.x, y2: pt.y });
  };

  const handlePointerUp = () => {
    if (!draft || tool === "none") return;
    const dist = Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1);
    if (dist > 0.015) {
      onAddAnnotation({
        id: crypto.randomUUID(),
        timestampMs: Math.round(currentTimeMs),
        kind: tool,
        ...draft,
      });
    }
    setDraft(null);
  };

  const renderShape = (
    item: { kind: "rect" | "arrow"; x1: number; y1: number; x2: number; y2: number },
    key: string
  ) => {
    if (item.kind === "rect") {
      const x = Math.min(item.x1, item.x2) * 100;
      const y = Math.min(item.y1, item.y2) * 100;
      const w = Math.abs(item.x2 - item.x1) * 100;
      const h = Math.abs(item.y2 - item.y1) * 100;
      return (
        <rect
          key={key}
          x={`${x}%`}
          y={`${y}%`}
          width={`${w}%`}
          height={`${h}%`}
          fill="rgba(255, 101, 104, 0.12)"
          stroke="#FF6568"
          strokeWidth="2.5"
          rx="4"
        />
      );
    }

    return (
      <line
        key={key}
        x1={`${item.x1 * 100}%`}
        y1={`${item.y1 * 100}%`}
        x2={`${item.x2 * 100}%`}
        y2={`${item.y2 * 100}%`}
        stroke="#FF6568"
        strokeWidth="2.5"
        strokeLinecap="round"
        markerEnd="url(#triage-arrow)"
      />
    );
  };

  return (
    <svg
      ref={svgRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={`absolute inset-0 w-full h-full ${
        tool !== "none" ? "cursor-crosshair" : "pointer-events-none"
      }`}
    >
      <defs>
        <marker
          id="triage-arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#FF6568" />
        </marker>
      </defs>

      {visible.map((a) => renderShape(a, a.id))}
      {draft && tool !== "none" && renderShape({ kind: tool, ...draft }, "draft")}
    </svg>
  );
}

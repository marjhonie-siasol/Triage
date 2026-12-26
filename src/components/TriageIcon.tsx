import type { TriageIconName } from "../lib/icons";

export type { TriageIconName } from "../lib/icons";

const rawIcons = import.meta.glob<string>("../assets/icons/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
});

// name -> inner SVG markup; the root <svg> is rendered below so size/className stay dynamic.
const ICON_BODIES: Record<string, string> = Object.fromEntries(
  Object.entries(rawIcons).map(([path, raw]) => [
    path.slice(path.lastIndexOf("/") + 1, -".svg".length),
    raw.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>[\s\S]*$/, "").trim(),
  ])
);

interface TriageIconProps {
  name: TriageIconName;
  size?: number;
  className?: string;
}

export function TriageIcon({ name, size = 16, className }: TriageIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      style={{
        width: `calc(${size}px * var(--ui-scale, 1))`,
        height: `calc(${size}px * var(--ui-scale, 1))`,
      }}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ? `shrink-0 ${className}` : "shrink-0"}
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICON_BODIES[name] }}
    />
  );
}

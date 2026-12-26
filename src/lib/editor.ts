import { formatSystemAudioLabel } from "./format.ts";
import type { SessionData } from "../types/session.ts";

export type PlayFlashIcon = "play" | "pause";

export interface PlayFlashState {
  id: number;
  icon: PlayFlashIcon;
}

export type SessionHeaderMeta = Pick<
  SessionData,
  "resolution" | "frameRate" | "systemAudio"
>;

/**
 * Formats recorded session metadata items shown beside the session title
 * in EditorView's top bar without separator chains.
 */
export function formatSessionMetaItems(meta: SessionHeaderMeta): string[] {
  const items: string[] = [];
  if (meta.resolution) {
    items.push(meta.resolution);
  }
  if (
    typeof meta.frameRate === "number" &&
    Number.isFinite(meta.frameRate) &&
    meta.frameRate > 0
  ) {
    items.push(`${meta.frameRate} fps`);
  }
  if (typeof meta.systemAudio === "boolean") {
    items.push(formatSystemAudioLabel(meta.systemAudio));
  }
  return items;
}

/**
 * Computes the next centered play/pause flash HUD state for a video click.
 * Clicking while paused (or ended) transitions to playing ("play");
 * clicking while playing transitions to paused ("pause").
 */
export function nextPlayFlash(
  currentId: number,
  wasPausedOrEnded: boolean
): PlayFlashState {
  const safeId =
    Number.isFinite(currentId) && currentId >= 0 ? Math.floor(currentId) : 0;
  return {
    id: safeId + 1,
    icon: wasPausedOrEnded ? "play" : "pause",
  };
}

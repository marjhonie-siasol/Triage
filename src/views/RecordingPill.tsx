import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TriageIcon } from "../components/TriageIcon";
import { formatBytes, formatTime } from "../lib/format";
import type { RecordingStatus } from "../lib/capture";
import {
  createInitialPillStatus,
  formatPillFrameRate,
  formatResolutionBadge,
  normalizePillFrameRate,
  reducePillStatus,
  type PillStatusState,
} from "../lib/pill";
import {
  applySettingsToDocument,
  listenSettingsChanged,
  loadSettings,
  type FrameRate,
  type RecordingResolution,
} from "../lib/settings";

export function RecordingPill() {
  const initialSettings = loadSettings();
  const [status, setStatus] = useState<PillStatusState>(() =>
    createInitialPillStatus(initialSettings.resolution, initialSettings.frameRate)
  );
  const [stopping, setStopping] = useState(false);

  const statusRef = useRef<PillStatusState>(status);
  const settingsResolutionRef = useRef<RecordingResolution>(initialSettings.resolution);
  const settingsFrameRateRef = useRef<FrameRate>(initialSettings.frameRate);
  const stoppingRef = useRef(false);

  useEffect(() => {
    const initial = loadSettings();
    settingsResolutionRef.current = initial.resolution;
    settingsFrameRateRef.current = initial.frameRate;
    applySettingsToDocument(initial);

    const unlistenSettingsPromise = listenSettingsChanged((next) => {
      settingsResolutionRef.current = next.resolution;
      settingsFrameRateRef.current = next.frameRate;
      applySettingsToDocument(next);
      if (!statusRef.current.active) {
        const updated: PillStatusState = {
          ...statusRef.current,
          resolution: formatResolutionBadge(next.resolution),
          frameRate: normalizePillFrameRate(next.frameRate),
        };
        statusRef.current = updated;
        setStatus(updated);
      }
    });
    return () => {
      void unlistenSettingsPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    // Local clock keeps ticking smoothly while recording; status events keep it in sync,
    // enforce monotonic disk byte reads, and reset cleanly across start/stop cycles.
    let offset = Date.now();
    const localTimer = window.setInterval(() => {
      if (statusRef.current.active && !stoppingRef.current) {
        const elapsedMs = Math.max(0, Date.now() - offset);
        statusRef.current = { ...statusRef.current, elapsedMs };
        setStatus(statusRef.current);
      }
    }, 500);

    const unlistenStatusPromise = listen<RecordingStatus>("triage://recording-status", (event) => {
      const prev = statusRef.current;
      const next = reducePillStatus(
        prev,
        event.payload,
        settingsResolutionRef.current,
        settingsFrameRateRef.current
      );
      statusRef.current = next;

      if (!next.active) {
        stoppingRef.current = false;
        setStopping(false);
        setStatus(next);
        return;
      }

      if (!prev.active || (next.elapsedMs === 0 && next.bytesWritten === 0)) {
        stoppingRef.current = false;
        setStopping(false);
      }
      offset = Date.now() - next.elapsedMs;
      setStatus(next);
    });

    const unlistenStopPromise = listen("triage://stop-recording", () => {
      if (statusRef.current.active) {
        stoppingRef.current = true;
        setStopping(true);
      }
    });

    return () => {
      window.clearInterval(localTimer);
      void unlistenStatusPromise.then((fn) => fn());
      void unlistenStopPromise.then((fn) => fn());
    };
  }, []);

  const handleStop = () => {
    stoppingRef.current = true;
    setStopping(true);
    void invoke("request_stop_recording").catch(() => {
      stoppingRef.current = false;
      setStopping(false);
    });
  };

  const resolutionBadge = formatResolutionBadge(
    status.resolution,
    settingsResolutionRef.current
  );
  const frameRateBadge = formatPillFrameRate(
    status.frameRate,
    settingsFrameRateRef.current
  );

  return (
    <div
      data-tauri-drag-region
      className="h-full w-full flex items-center justify-between gap-2 pl-3 pr-1.5 rounded-[0.5rem] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-primary)] select-none overflow-hidden"
    >
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 min-w-0 whitespace-nowrap"
      >
        <TriageIcon
          name="record"
          size={13}
          className={
            stopping
              ? "text-[var(--text-muted)] shrink-0"
              : "text-[var(--accent-coral)] shrink-0"
          }
        />

        <span
          data-tauri-drag-region
          className="text-xs font-medium tabular-nums text-[var(--text-primary)] shrink-0"
        >
          {formatTime(status.elapsedMs)}
        </span>

        <span
          data-tauri-drag-region
          title="Video data saved to local disk"
          className="text-xs tabular-nums text-[var(--text-secondary)] shrink-0"
        >
          {formatBytes(status.bytesWritten)}
        </span>

        <div data-tauri-drag-region className="flex items-center gap-1 shrink-0">
          <span
            data-tauri-drag-region
            className="px-1.5 py-0.5 rounded-[0.25rem] bg-[var(--bg-raised)] border border-[var(--border-seam)] text-[0.6875rem] font-medium leading-none tabular-nums text-[var(--text-secondary)] shrink-0"
          >
            {resolutionBadge}
          </span>

          <span
            data-tauri-drag-region
            className="px-1.5 py-0.5 rounded-[0.25rem] bg-[var(--bg-raised)] border border-[var(--border-seam)] text-[0.6875rem] font-medium leading-none tabular-nums text-[var(--text-secondary)] shrink-0"
          >
            {frameRateBadge}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={handleStop}
        disabled={stopping}
        title="Stop recording and open it in the editor"
        className="h-7 px-2.5 rounded-[0.375rem] bg-[var(--accent-coral)] hover:bg-[var(--accent-coral-hover)] disabled:opacity-60 text-[var(--accent-coral-ink)] text-xs font-medium flex items-center gap-1.5 shrink-0 transition-[background-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
      >
        <TriageIcon name="stop" size={12} />
        <span>{stopping ? "Saving..." : "Stop"}</span>
      </button>
    </div>
  );
}

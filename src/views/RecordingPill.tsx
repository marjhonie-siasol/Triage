import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TriageIcon } from "../components/TriageIcon";
import { formatBytes, formatTime } from "../lib/format";
import type { RecordingStatus } from "../lib/capture";
import {
  applySettingsToDocument,
  listenSettingsChanged,
  loadSettings,
} from "../lib/settings";

export function RecordingPill() {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [bytesWritten, setBytesWritten] = useState(0);
  const [stopping, setStopping] = useState(false);
  const activeRef = useRef(false);
  const stoppingRef = useRef(false);

  useEffect(() => {
    applySettingsToDocument(loadSettings());
    const unlistenSettingsPromise = listenSettingsChanged((next) => {
      applySettingsToDocument(next);
    });
    return () => {
      void unlistenSettingsPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    // Local clock keeps ticking smoothly while recording; status events keep it in sync
    // and reset cleanly across multiple start/stop cycles on a persistent pill window.
    let offset = Date.now();
    const localTimer = window.setInterval(() => {
      if (activeRef.current && !stoppingRef.current) {
        setElapsedMs(Date.now() - offset);
      }
    }, 500);

    const unlistenStatusPromise = listen<RecordingStatus>("triage://recording-status", (event) => {
      const { elapsedMs: nextElapsed, bytesWritten: nextBytes, active } = event.payload;
      if (active === false) {
        activeRef.current = false;
        stoppingRef.current = false;
        setElapsedMs(0);
        setBytesWritten(0);
        setStopping(false);
        return;
      }

      if (!activeRef.current || (nextElapsed === 0 && nextBytes === 0)) {
        stoppingRef.current = false;
        setStopping(false);
      }
      activeRef.current = true;
      offset = Date.now() - nextElapsed;
      setElapsedMs(nextElapsed);
      setBytesWritten(typeof nextBytes === "number" ? nextBytes : 0);
    });

    const unlistenStopPromise = listen("triage://stop-recording", () => {
      if (activeRef.current) {
        stoppingRef.current = true;
        setStopping(true);
      }
    });

    return () => {
      window.clearInterval(localTimer);
      unlistenStatusPromise.then((fn) => fn());
      unlistenStopPromise.then((fn) => fn());
    };
  }, []);

  const handleStop = () => {
    stoppingRef.current = true;
    setStopping(true);
    void invoke("request_stop_recording");
  };

  return (
    <div
      data-tauri-drag-region
      className="h-full w-full flex items-center justify-between gap-2 pl-3 pr-1.5 rounded-[0.5rem] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-primary)] select-none overflow-hidden"
    >
      <div data-tauri-drag-region className="flex items-center gap-2 min-w-0 whitespace-nowrap">
        <TriageIcon
          name="record"
          size={13}
          className={stopping ? "text-[var(--text-muted)]" : "text-[var(--accent-coral)]"}
        />

        <span
          data-tauri-drag-region
          className="text-xs font-medium tabular-nums text-[var(--text-primary)]"
        >
          {formatTime(elapsedMs)}
        </span>

        <span
          data-tauri-drag-region
          title="Video data saved to local disk"
          className="text-xs tabular-nums text-[var(--text-secondary)]"
        >
          {formatBytes(bytesWritten)}
        </span>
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

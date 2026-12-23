import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TriageIcon } from "../components/TriageIcon";
import { formatBytes, formatTime } from "../lib/format";
import type { RecordingStatus } from "../lib/capture";

export function RecordingPill() {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [bytesWritten, setBytesWritten] = useState(0);
  const [stopping, setStopping] = useState(false);
  const activeRef = useRef(false);

  useEffect(() => {
    // Local clock keeps ticking smoothly while recording; status events keep it in sync
    // and reset cleanly across multiple start/stop cycles on a persistent pill window.
    let offset = Date.now();
    const localTimer = window.setInterval(() => {
      if (activeRef.current) {
        setElapsedMs(Date.now() - offset);
      }
    }, 500);

    const unlistenStatusPromise = listen<RecordingStatus>("triage://recording-status", (event) => {
      const { elapsedMs: nextElapsed, bytesWritten: nextBytes, active } = event.payload;
      if (active === false) {
        activeRef.current = false;
        setElapsedMs(0);
        setBytesWritten(0);
        setStopping(false);
        return;
      }

      if (!activeRef.current || (nextElapsed === 0 && nextBytes === 0)) {
        setStopping(false);
      }
      activeRef.current = true;
      offset = Date.now() - nextElapsed;
      setElapsedMs(nextElapsed);
      setBytesWritten(typeof nextBytes === "number" ? nextBytes : 0);
    });

    const unlistenStopPromise = listen("triage://stop-recording", () => {
      if (activeRef.current) {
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
    setStopping(true);
    void invoke("request_stop_recording");
  };

  return (
    <div
      data-tauri-drag-region
      className="h-full w-full flex items-center justify-between gap-2 pl-2.5 pr-1.5 rounded-[7px] bg-[#101010] border border-white/[0.149] text-[#FAFAFA] select-none"
    >
      <div data-tauri-drag-region className="flex items-center gap-1.5 min-w-0 whitespace-nowrap">
        <span className="h-2 w-2 rounded-full bg-[#FF6568] shrink-0" />
        <span data-tauri-drag-region className="text-[11px] font-semibold tracking-wide text-[#FF6568]">
          REC
        </span>
        <span data-tauri-drag-region className="font-mono text-[11px] tabular-nums text-[#FAFAFA]">
          {formatTime(elapsedMs)}
        </span>
        <span data-tauri-drag-region className="text-[11px] text-[#737373]" aria-hidden="true">
          ·
        </span>
        <span data-tauri-drag-region className="font-mono text-[11px] tabular-nums text-[#A1A1A1]">
          {formatBytes(bytesWritten)}
        </span>
      </div>

      <button
        type="button"
        onClick={handleStop}
        disabled={stopping}
        title="Stop recording and open it in the editor"
        className="h-7 px-2 rounded-[5px] bg-[#FF6568] hover:bg-[#ff787b] disabled:opacity-60 text-[#0A0A0A] text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
      >
        <TriageIcon name="stop" size={12} />
        <span>{stopping ? "Saving…" : "Stop"}</span>
      </button>
    </div>
  );
}

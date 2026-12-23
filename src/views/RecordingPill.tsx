import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TriageIcon } from "../components/TriageIcon";
import { formatTime } from "../lib/format";
import type { RecordingStatus } from "../lib/capture";

export function RecordingPill() {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    // Local clock keeps ticking smoothly; the recorder's status events keep it in sync.
    let offset = Date.now();
    const localTimer = window.setInterval(() => setElapsedMs(Date.now() - offset), 500);

    const unlistenPromise = listen<RecordingStatus>("triage://recording-status", (event) => {
      offset = Date.now() - event.payload.elapsedMs;
      setElapsedMs(event.payload.elapsedMs);
    });

    return () => {
      window.clearInterval(localTimer);
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  const handleStop = () => {
    setStopping(true);
    void invoke("request_stop_recording");
  };

  return (
    <div
      data-tauri-drag-region
      className="h-full w-full flex items-center justify-between gap-2.5 pl-3 pr-1.5 rounded-[7px] bg-[#101010] border border-white/[0.149] text-[#FAFAFA] select-none"
    >
      <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
        <span className="h-2 w-2 rounded-full bg-[#FF6568] shrink-0" />
        <span data-tauri-drag-region className="text-[11px] font-semibold tracking-wide text-[#FF6568]">
          REC
        </span>
        <span data-tauri-drag-region className="font-mono text-[12px] tabular-nums text-[#FAFAFA]">
          {formatTime(elapsedMs)}
        </span>
      </div>

      <button
        type="button"
        onClick={handleStop}
        disabled={stopping}
        title="Stop recording and open it in the editor"
        className="h-7 px-2.5 rounded-[5px] bg-[#FF6568] hover:bg-[#ff787b] disabled:opacity-60 text-[#0A0A0A] text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
      >
        <TriageIcon name="stop" size={12} />
        <span>{stopping ? "Saving…" : "Stop"}</span>
      </button>
    </div>
  );
}

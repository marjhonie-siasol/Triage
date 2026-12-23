import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Flag, Square } from "lucide-react";
import { formatTime } from "../lib/format";

interface StatusPayload {
  elapsedMs: number;
  pinCount: number;
}

export function RecordingPill() {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [pinCount, setPinCount] = useState(0);
  const [pinFlash, setPinFlash] = useState(false);

  useEffect(() => {
    const started = Date.now();
    const localTimer = window.setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 500);

    const unlistenPromise = listen<StatusPayload>("triage://recording-status", (event) => {
      setElapsedMs(event.payload.elapsedMs);
      setPinCount((prev) => {
        if (event.payload.pinCount > prev) {
          setPinFlash(true);
          window.setTimeout(() => setPinFlash(false), 320);
        }
        return event.payload.pinCount;
      });
    });

    return () => {
      window.clearInterval(localTimer);
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  const handlePin = () => {
    void invoke("request_drop_pin");
  };

  const handleStop = () => {
    void invoke("request_stop_recording");
  };

  return (
    <div
      data-tauri-drag-region
      className="h-full w-full flex items-center justify-between gap-2 px-3 rounded-xl bg-[#0F172A]/95 border border-slate-700/80 text-slate-100 select-none"
    >
      <div data-tauri-drag-region className="flex items-center gap-2 min-w-0">
        <span className="h-2.5 w-2.5 rounded-full bg-[#F43F5E] shrink-0" />
        <span className="font-mono text-xs font-medium tabular-nums text-slate-100">
          {formatTime(elapsedMs)}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={handlePin}
          title="Drop a quick marker (F9)"
          className={`h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
            pinFlash
              ? "bg-[#0EA5E9] text-slate-950"
              : "bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          }`}
        >
          <Flag className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span className="tabular-nums">{pinCount}</span>
        </button>

        <button
          type="button"
          onClick={handleStop}
          title="Stop recording (F10)"
          className="h-7 px-2.5 rounded-lg bg-[#F43F5E] hover:bg-[#e11d48] text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Square className="w-3 h-3 fill-current" />
          <span>Stop</span>
        </button>
      </div>
    </div>
  );
}

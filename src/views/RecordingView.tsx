import { useEffect, useState } from "react";
import { TriageIcon } from "../components/TriageIcon";
import { formatTime } from "../lib/format";

interface RecordingViewProps {
  startedAt: number;
  isStopping: boolean;
  error: string | null;
  onStop: () => void;
}

/** Shown in the main window while a recording is running (e.g. after switching back to Triage). */
export function RecordingView({ startedAt, isStopping, error, onStop }: RecordingViewProps) {
  const [elapsedMs, setElapsedMs] = useState(() => Date.now() - startedAt);

  useEffect(() => {
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAt), 500);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  return (
    <div className="h-full flex flex-col items-center justify-center gap-6 px-6 bg-[#0A0A0A] text-[#FAFAFA] select-none">
      <div className="flex items-center gap-3">
        <span
          className={`h-3 w-3 rounded-full bg-[#FF6568] ${isStopping ? "opacity-40" : ""}`}
          aria-hidden="true"
        />
        <span className="text-sm font-medium">
          {isStopping ? "Saving recording…" : "Recording your screen to disk"}
        </span>
      </div>

      <div className="font-mono text-5xl tabular-nums text-[#FAFAFA]">{formatTime(elapsedMs)}</div>

      <p className="max-w-md text-center text-sm leading-relaxed text-[#A1A1A1]">
        {isStopping
          ? "Finishing the video file. It opens in the editor as soon as it is saved."
          : "Triage is saving a video file on this computer. Nothing is uploaded or shared. The red screen border and REC pill are not in the video. Stop here or on the REC pill and the recording opens in the editor."}
      </p>

      <button
        type="button"
        disabled={isStopping}
        onClick={onStop}
        className="h-10 px-5 rounded-md bg-[#FF6568] hover:bg-[#ff7a7c] disabled:opacity-50 text-[#0A0A0A] text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
      >
        <TriageIcon name="stop" size={14} />
        <span>{isStopping ? "Saving…" : "Stop recording"}</span>
      </button>

      {error && (
        <div className="max-w-md px-4 py-3 rounded-md border border-[#FF6568]/40 bg-[#FF6568]/10 text-sm text-[#FAFAFA]">
          {error}
        </div>
      )}
    </div>
  );
}

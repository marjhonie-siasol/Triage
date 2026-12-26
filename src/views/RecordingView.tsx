import { useEffect, useState } from "react";
import { TriageIcon } from "../components/TriageIcon";
import { formatBytes, formatTime } from "../lib/format";

interface RecordingViewProps {
  startedAt: number;
  bytesWritten: number;
  isStopping: boolean;
  error: string | null;
  onStop: () => void;
}

/** Shown in the main window while a recording is running (e.g. after switching back to Triage). */
export function RecordingView({
  startedAt,
  bytesWritten,
  isStopping,
  error,
  onStop,
}: RecordingViewProps) {
  const [elapsedMs, setElapsedMs] = useState(() => Date.now() - startedAt);

  useEffect(() => {
    if (isStopping) return;
    const timer = window.setInterval(() => setElapsedMs(Date.now() - startedAt), 500);
    return () => window.clearInterval(timer);
  }, [startedAt, isStopping]);

  return (
    <div className="h-full flex flex-col bg-[#0A0A0A] text-[#FAFAFA] select-none">
      {/* Top Bar */}
      <header className="h-12 px-5 bg-[#101010] border-b border-white/[0.086] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <img src="/logo.svg" alt="Triage" className="w-6 h-6 rounded-[4px]" />
          <span className="text-[13px] font-semibold tracking-tight text-[#FAFAFA]">
            Triage
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
          <span
            className={`h-2 w-2 rounded-full bg-[#FF6568] ${isStopping ? "opacity-40" : ""}`}
            aria-hidden="true"
          />
          <span className="font-semibold text-[#FF6568]">
            {isStopping ? "SAVING" : "REC"}
          </span>
          <span className="text-[#D4D4D4]">{formatTime(elapsedMs)}</span>
          <span className="text-[#737373]" aria-hidden="true">
            ·
          </span>
          <span className="text-[#A1A1A1]">{formatBytes(bytesWritten)}</span>
        </div>
      </header>

      {/* Center Status Panel */}
      <main className="flex-1 flex items-center justify-center px-6">
        <div className="w-full max-w-md rounded-[8px] bg-[#171717] border border-white/[0.086] overflow-hidden">
          <div className="px-5 py-3.5 bg-[#101010] border-b border-white/[0.086] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full bg-[#FF6568] ${isStopping ? "opacity-40" : ""}`}
                aria-hidden="true"
              />
              <span className="text-[12px] font-medium text-[#FAFAFA]">
                {isStopping ? "Saving recording…" : "Recording your screen to disk"}
              </span>
            </div>
            <span className="text-[11px] font-mono text-[#737373]">Local only</span>
          </div>

          <div className="p-6 flex flex-col items-center text-center gap-5">
            <div className="flex flex-col items-center gap-2.5">
              <div className="font-mono text-5xl font-medium tabular-nums tracking-tight text-[#FAFAFA]">
                {formatTime(elapsedMs)}
              </div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-[5px] bg-[#101010] border border-white/[0.086] font-mono text-[12px] tabular-nums">
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    bytesWritten > 0 ? "bg-[#00BB7F]" : "bg-[#737373]"
                  }`}
                  aria-hidden="true"
                />
                <span className="text-[#FAFAFA]">{formatBytes(bytesWritten)}</span>
                <span className="text-[#A1A1A1]">saved to disk</span>
              </div>
            </div>

            <p className="text-[12px] leading-relaxed text-[#A1A1A1]">
              {isStopping
                ? "Finishing the video file in Videos\\Triage\\Sessions. It opens in the editor as soon as it is saved."
                : 'Triage is saving an MP4 video (WebM fallback) locally in Videos\\Triage\\Sessions. System/computer audio is captured when "Share system audio" is checked in the picker — never your microphone. Nothing is uploaded or shared; the coral screen border and REC pill are excluded from the video. Stop here or on the REC pill to open it in the editor.'}
            </p>

            <button
              type="button"
              disabled={isStopping}
              onClick={onStop}
              className="h-9 px-5 rounded-[5px] bg-[#FF6568] hover:bg-[#ff787b] disabled:opacity-50 border border-[#FF6568] text-[#0A0A0A] text-[12px] font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <TriageIcon name="stop" size={13} />
              <span>{isStopping ? "Saving…" : "Stop recording"}</span>
            </button>

            {error && (
              <div className="w-full px-3.5 py-2.5 rounded-[5px] border border-[#FF6568]/35 bg-[#FF6568]/[0.11] text-[12px] text-[#FAFAFA] text-left flex items-start gap-2">
                <TriageIcon name="alert" size={14} className="text-[#FF6568] mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

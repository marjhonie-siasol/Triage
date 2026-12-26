import { useEffect, useState } from "react";
import { TriageIcon } from "../components/TriageIcon";
import { formatBytes, formatSystemAudioLabel, formatTime } from "../lib/format";
import type { FrameRate, RecordingResolution } from "../lib/settings";

interface RecordingViewProps {
  startedAt: number;
  bytesWritten: number;
  resolution: RecordingResolution;
  frameRate: FrameRate;
  systemAudio: boolean;
  isStopping: boolean;
  error: string | null;
  onStop: () => void;
}

/** Shown in the main window while a native recording is running (e.g. after switching back to Triage). */
export function RecordingView({
  startedAt,
  bytesWritten,
  resolution,
  frameRate,
  systemAudio,
  isStopping,
  error,
  onStop,
}: RecordingViewProps) {
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - startedAt));

  useEffect(() => {
    if (isStopping) return;
    const timer = window.setInterval(
      () => setElapsedMs(Math.max(0, Date.now() - startedAt)),
      500
    );
    return () => window.clearInterval(timer);
  }, [startedAt, isStopping]);

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] select-none">
      {/* Top Bar */}
      <header className="min-h-14 px-6 py-2.5 bg-[var(--bg-canvas)] border-b border-[var(--border-seam)] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <img
            src="/logo.svg"
            alt="Triage"
            className="w-[1.625rem] h-[1.625rem] rounded-[0.375rem] shrink-0"
          />
          <span className="text-base font-medium tracking-[-0.01em] text-[var(--text-primary)]">
            Triage
          </span>
        </div>

        <div className="flex items-center gap-3 text-xs tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <TriageIcon
              name="record"
              size={14}
              className={
                isStopping ? "text-[var(--text-muted)]" : "text-[var(--accent-coral)]"
              }
            />
            <span
              className={
                isStopping
                  ? "font-medium text-[var(--text-secondary)]"
                  : "font-medium text-[var(--accent-coral)]"
              }
            >
              {isStopping ? "Saving" : "Recording"}
            </span>
          </span>
          <span className="text-[var(--text-primary)]">{formatTime(elapsedMs)}</span>
          <span className="text-[var(--text-secondary)]">{formatBytes(bytesWritten)}</span>
          <span className="px-1.5 py-0.5 rounded-[0.25rem] bg-[var(--bg-raised)] border border-[var(--border-seam)] text-[0.6875rem] font-medium leading-none text-[var(--text-secondary)]">
            {resolution}
          </span>
        </div>
      </header>

      {/* Center Status Surface */}
      <main className="flex-1 flex items-center justify-center px-6 py-8 overflow-y-auto">
        <div className="w-full max-w-[28rem] rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-seam)] shadow-[var(--shadow-surface)] p-8 flex flex-col items-center text-center gap-6">
          <div className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)]">
            <TriageIcon
              name="record"
              size={15}
              className={
                isStopping ? "text-[var(--text-muted)]" : "text-[var(--accent-coral)]"
              }
            />
            <span>{isStopping ? "Saving recording" : "Recording to local disk"}</span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <div className="text-5xl font-medium tabular-nums tracking-[-0.02em] text-[var(--text-primary)]">
              {formatTime(elapsedMs)}
            </div>
            <div className="text-xs tabular-nums text-[var(--text-secondary)]">
              {formatBytes(bytesWritten)} saved locally
            </div>
            <div className="mt-1 flex items-center justify-center flex-wrap gap-4 text-xs tabular-nums text-[var(--text-muted)]">
              <span>{resolution}</span>
              <span>{frameRate} fps</span>
              <span>{formatSystemAudioLabel(systemAudio)}</span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[var(--text-secondary)] max-w-sm">
            {isStopping
              ? "Finalizing the MP4 video in Videos\\Triage\\Sessions. It opens in the editor as soon as it is saved."
              : "Triage is recording directly to an MP4 file in Videos\\Triage\\Sessions with nothing uploaded. Stop here or on the floating pill to open it in the editor."}
          </p>

          <button
            type="button"
            disabled={isStopping}
            onClick={onStop}
            className="h-10 px-6 rounded-lg bg-[var(--accent-coral)] hover:bg-[var(--accent-coral-hover)] disabled:opacity-50 text-[var(--accent-coral-ink)] text-sm font-medium inline-flex items-center gap-2 transition-[background-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
          >
            <TriageIcon name="stop" size={15} />
            <span>{isStopping ? "Saving..." : "Stop recording"}</span>
          </button>

          {error && (
            <div className="w-full px-4 py-3 rounded-xl border border-[var(--accent-coral-border)] bg-[var(--accent-coral-soft)] text-xs text-[var(--text-primary)] text-left flex items-start gap-2.5">
              <TriageIcon
                name="alert"
                size={15}
                className="text-[var(--accent-coral)] mt-0.5 shrink-0"
              />
              <span>{error}</span>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

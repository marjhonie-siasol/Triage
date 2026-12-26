import { useEffect, useMemo, useRef, useState } from "react";
import type { SessionData } from "../types/session";
import { formatTime } from "../lib/format";
import { buildPlainPrompt, PROMPT_AI_INSTRUCTION, sortFeedbackRanges } from "../lib/prompt";
import { TriageIcon } from "./TriageIcon";

interface PromptReadyModalProps {
  session: SessionData;
  onClose: () => void;
}

export function PromptReadyModal({ session, onClose }: PromptReadyModalProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const sortedRanges = useMemo(
    () => sortFeedbackRanges(session.ranges),
    [session.ranges]
  );

  const plainPrompt = useMemo(() => buildPlainPrompt(session), [session]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(plainPrompt);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 2200);
    } catch (err) {
      setCopyError(`Could not copy to clipboard: ${String(err)}`);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-ready-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-[var(--bg-backdrop)] flex items-center justify-center p-5"
    >
      <div className="w-full max-w-[42rem] max-h-[85vh] rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-strong)] shadow-[var(--shadow-floating)] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <header className="min-h-14 px-6 py-3 bg-[var(--bg-canvas)] border-b border-[var(--border-seam)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2
              id="prompt-ready-title"
              className="text-base font-medium text-[var(--text-primary)] truncate"
            >
              Prompt Ready
            </h2>
            <span className="text-xs tabular-nums text-[var(--text-muted)] shrink-0">
              {sortedRanges.length} {sortedRanges.length === 1 ? "feedback" : "feedbacks"}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Prompt Ready modal"
            title="Close (Esc)"
            className="h-8 w-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] flex items-center justify-center transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer shrink-0"
          >
            <TriageIcon name="x" size={16} />
          </button>
        </header>

        {/* Structured Plain-Text Prompt Preview */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5 select-text">
          {/* Session Metadata Card */}
          <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-seam)] shadow-[var(--shadow-surface)] divide-y divide-[var(--border-seam)]">
            <div className="px-4 py-3.5">
              <div className="text-sm font-medium text-[var(--text-primary)] leading-snug">
                Triage QA Feedback — {session.title}
              </div>
              <p className="mt-2 text-xs text-[var(--text-secondary)] leading-relaxed">
                {PROMPT_AI_INSTRUCTION}
              </p>
            </div>

            <div className="px-4 py-3 grid grid-cols-[5.5rem_1fr] gap-y-2 gap-x-3 text-xs">
              <span className="text-[var(--text-muted)]">Recording</span>
              <span className="font-mono text-[var(--text-secondary)] break-all leading-relaxed">
                {session.videoPath}
              </span>

              <span className="text-[var(--text-muted)]">Duration</span>
              <span className="tabular-nums text-[var(--text-primary)]">
                {formatTime(session.durationMs)}
              </span>

              {session.resolution && (
                <>
                  <span className="text-[var(--text-muted)]">Resolution</span>
                  <span className="tabular-nums text-[var(--text-primary)]">
                    {session.resolution}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Chronological Feedback Items */}
          <div className="space-y-3">
            {sortedRanges.map((range, idx) => {
              const trimmed = range.comment.trim();
              return (
                <div
                  key={range.id}
                  className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-seam)] shadow-[var(--shadow-surface)] px-4 py-3.5"
                >
                  <div className="flex items-center flex-wrap gap-2.5 mb-1.5 text-xs tabular-nums">
                    <span className="text-[var(--text-muted)] font-medium">{idx + 1}.</span>
                    <span className="text-[var(--text-primary)] font-medium">
                      [{formatTime(range.startMs)} – {formatTime(range.endMs)}]
                    </span>
                    {range.tag && (
                      <span className="px-2 py-0.5 rounded-md bg-[var(--bg-raised)] text-[var(--text-secondary)] font-medium">
                        {range.tag}
                      </span>
                    )}
                  </div>

                  <p
                    className={`text-sm leading-relaxed whitespace-pre-wrap break-words ${
                      trimmed ? "text-[var(--text-secondary)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {trimmed || "No comment provided"}
                  </p>
                </div>
              );
            })}
          </div>

          {copyError && (
            <div className="px-4 py-3 rounded-xl bg-[var(--accent-coral-soft)] border border-[var(--accent-coral-border)] text-xs text-[var(--text-primary)] flex items-start gap-2.5">
              <TriageIcon
                name="alert"
                size={15}
                className="text-[var(--accent-coral)] mt-0.5 shrink-0"
              />
              <span>{copyError}</span>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <footer className="px-6 py-4 bg-[var(--bg-canvas)] border-t border-[var(--border-seam)] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-[var(--text-muted)]">
            Copies plain text for Claude Code, Antigravity, or Codex
          </span>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary h-9 px-3.5 text-sm cursor-pointer"
            >
              Close
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className={`h-9 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-1.5 border transition-[background-color,border-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
                copied
                  ? "bg-[var(--accent-emerald-soft)] border-[var(--accent-emerald-border)] text-[var(--accent-emerald)]"
                  : "btn-primary"
              }`}
            >
              {copied ? (
                <>
                  <TriageIcon name="check" size={15} className="text-[var(--accent-emerald)]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <TriageIcon name="copy" size={15} />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

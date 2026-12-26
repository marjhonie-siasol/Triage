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
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
    >
      <div className="w-full max-w-2xl max-h-[85vh] rounded-[8px] bg-[#101010] border border-white/[0.149] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <header className="h-12 px-5 bg-[#101010] border-b border-white/[0.086] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2
              id="prompt-ready-title"
              className="text-[13px] font-semibold text-[#FAFAFA] truncate"
            >
              Prompt Ready
            </h2>
            <span className="px-1.5 py-0.5 rounded-[4px] bg-[#202020] border border-white/[0.086] text-[11px] font-mono tabular-nums text-[#A1A1A1] shrink-0">
              {sortedRanges.length} {sortedRanges.length === 1 ? "note" : "notes"}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Prompt Ready modal"
            title="Close (Esc)"
            className="h-7 w-7 rounded-[4px] text-[#A1A1A1] hover:text-[#FAFAFA] hover:bg-white/[0.078] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <TriageIcon name="x" size={14} />
          </button>
        </header>

        {/* Structured Plain-Text Prompt Preview */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 select-text">
          {/* Session Metadata Card */}
          <div className="rounded-[6px] bg-[#171717] border border-white/[0.086] divide-y divide-white/[0.086]">
            <div className="px-4 py-3">
              <div className="text-[14px] font-semibold text-[#FAFAFA] leading-snug">
                Triage QA Feedback — {session.title}
              </div>
              <p className="mt-2 text-[12px] text-[#D4D4D4] leading-relaxed">
                {PROMPT_AI_INSTRUCTION}
              </p>
            </div>

            <div className="px-4 py-2.5 grid grid-cols-[84px_1fr] gap-y-1.5 gap-x-3 text-[12px]">
              <span className="text-[#737373]">Recording</span>
              <span className="font-mono text-[#D4D4D4] break-all leading-relaxed">
                {session.videoPath}
              </span>

              <span className="text-[#737373]">Duration</span>
              <span className="font-mono tabular-nums text-[#FAFAFA]">
                {formatTime(session.durationMs)}
              </span>

              {session.resolution && (
                <>
                  <span className="text-[#737373]">Resolution</span>
                  <span className="font-mono tabular-nums text-[#FAFAFA]">
                    {session.resolution}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Chronological Feedback Items */}
          <div className="space-y-2.5">
            {sortedRanges.map((range, idx) => {
              const trimmed = range.comment.trim();
              return (
                <div
                  key={range.id}
                  className="rounded-[6px] bg-[#171717] border border-white/[0.086] px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0 font-mono text-[12px] tabular-nums">
                      <span className="text-[#737373] font-medium">{idx + 1}.</span>
                      <span className="text-[#FAFAFA] font-medium">
                        [{formatTime(range.startMs)} – {formatTime(range.endMs)}]
                      </span>
                      {range.tag && (
                        <>
                          <span className="text-[#737373]" aria-hidden="true">
                            ·
                          </span>
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[#262626] border border-white/[0.086] font-sans text-[11px] font-medium text-[#D4D4D4]">
                            {range.tag}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <p
                    className={`text-[12.5px] leading-relaxed whitespace-pre-wrap break-words ${
                      trimmed ? "text-[#D4D4D4]" : "text-[#737373] italic"
                    }`}
                  >
                    {trimmed || "(No comment provided.)"}
                  </p>
                </div>
              );
            })}
          </div>

          {copyError && (
            <div className="px-3.5 py-2.5 rounded-[5px] bg-[#FF6568]/[0.11] border border-[#FF6568]/35 text-[12px] text-[#FAFAFA] flex items-start gap-2">
              <TriageIcon name="alert" size={14} className="text-[#FF6568] mt-0.5 shrink-0" />
              <span>{copyError}</span>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <footer className="px-5 py-3 bg-[#101010] border-t border-white/[0.086] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[#737373]">
            Copies plain text ready to paste into Claude Code, Antigravity, or Codex
          </span>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary h-8 px-3 text-[12px] text-[#D4D4D4] hover:text-[#FAFAFA] cursor-pointer"
            >
              Close
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className={`h-8 px-3.5 rounded-[5px] text-[12px] font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                copied
                  ? "bg-[#00BB7F]/[0.14] border-[#00BB7F]/45 text-[#FAFAFA]"
                  : "btn-primary"
              }`}
            >
              {copied ? (
                <>
                  <TriageIcon name="check" size={13} className="text-[#00BB7F]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <TriageIcon name="copy" size={13} />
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

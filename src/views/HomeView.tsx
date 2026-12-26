import { useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { TriageIcon } from "../components/TriageIcon";
import type { SessionData } from "../types/session";
import type { RecordingResolution } from "../lib/settings";
import { formatTime } from "../lib/format";
import pkg from "../../package.json";

interface HomeViewProps {
  sessions: SessionData[];
  recordingResolution: RecordingResolution;
  isStarting: boolean;
  error: string | null;
  onStartRecording: () => void;
  onOpenSession: (session: SessionData) => void;
  onDeleteSession: (id: string) => void;
  onOpenSettings: () => void;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function HomeView({
  sessions,
  recordingResolution,
  isStarting,
  error,
  onStartRecording,
  onOpenSession,
  onDeleteSession,
  onOpenSettings,
}: HomeViewProps) {
  const [folderError, setFolderError] = useState<string | null>(null);
  const totalNotes = sessions.reduce((sum, s) => sum + s.ranges.length, 0);
  const displayError = error ?? folderError;

  const handleOpenVideosFolder = async () => {
    setFolderError(null);
    try {
      await invoke<string>("open_videos_folder");
    } catch (err) {
      setFolderError(`Could not open videos folder: ${String(err)}`);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Open Header */}
      <header className="min-h-14 px-6 py-2.5 bg-[var(--bg-canvas)] border-b border-[var(--border-seam)] flex flex-wrap items-center justify-between gap-3 shrink-0">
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

        <div className="flex items-center flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleOpenVideosFolder()}
            title="Open Videos\Triage\Sessions folder"
            className="btn-ghost h-9 px-3 text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <TriageIcon name="folder" size={16} />
            <span>Videos folder</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="btn-ghost h-9 px-3 text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <TriageIcon name="settings" size={16} />
            <span>Settings</span>
          </button>

          <button
            type="button"
            disabled={isStarting}
            onClick={onStartRecording}
            className="btn-primary h-9 px-4 disabled:opacity-50 text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <TriageIcon name="record" size={15} className="text-[var(--accent-coral)]" />
            <span>{isStarting ? "Choose screen..." : "New recording"}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-6xl mx-auto">
          {isStarting && (
            <div className="mb-6 px-5 py-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-seam)] shadow-[var(--shadow-surface)] text-sm leading-relaxed text-[var(--text-secondary)] flex items-start gap-3">
              <TriageIcon
                name="record"
                size={16}
                className="text-[var(--accent-coral)] mt-0.5 shrink-0"
              />
              <div>
                <span className="font-medium text-[var(--text-primary)]">
                  Local recording setup:{" "}
                </span>
                Choose a screen or window in the system picker. Check{" "}
                <span className="font-medium text-[var(--text-primary)]">
                  &ldquo;Share system audio&rdquo;
                </span>{" "}
                to capture computer audio without using your microphone. Triage saves an MP4 video
                (WebM fallback) directly to{" "}
                <span className="font-mono text-xs text-[var(--text-primary)]">
                  Videos\Triage\Sessions
                </span>{" "}
                and opens it in the editor as soon as you click{" "}
                <span className="font-medium text-[var(--text-primary)]">Stop</span>.
              </div>
            </div>
          )}

          {displayError && (
            <div className="mb-6 px-5 py-3.5 rounded-xl bg-[var(--accent-coral-soft)] border border-[var(--accent-coral-border)] text-sm text-[var(--text-primary)] flex items-start gap-3">
              <TriageIcon
                name="alert"
                size={16}
                className="text-[var(--accent-coral)] mt-0.5 shrink-0"
              />
              <span>{displayError}</span>
            </div>
          )}

          {sessions.length === 0 ? (
            <div className="max-w-2xl mx-auto pt-12 pb-8">
              <img
                src="/logo.svg"
                alt=""
                className="w-10 h-10 rounded-[0.625rem] mb-6"
              />

              <h1 className="text-[1.75rem] leading-[1.2] font-medium tracking-[-0.015em] text-[var(--text-primary)] mb-3">
                Capture bugs, pin moments, copy a prompt
              </h1>

              <p className="text-sm leading-relaxed text-[var(--text-secondary)] max-w-xl mb-8">
                Record any screen or window locally as MP4 with optional system audio when{" "}
                <span className="font-medium text-[var(--text-primary)]">Share system audio</span>{" "}
                is checked (never your microphone). Sessions save directly to{" "}
                <span className="font-mono text-xs text-[var(--text-primary)]">
                  Videos\Triage\Sessions
                </span>{" "}
                with nothing uploaded, ready to annotate and paste into Claude Code, Antigravity,
                or Codex.
              </p>

              <div className="flex items-center flex-wrap gap-3">
                <button
                  type="button"
                  disabled={isStarting}
                  onClick={onStartRecording}
                  className="btn-primary h-10 px-5 disabled:opacity-50 text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <TriageIcon name="record" size={15} className="text-[var(--accent-coral)]" />
                  <span>{isStarting ? "Choose screen..." : "Start first recording"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleOpenVideosFolder()}
                  className="btn-ghost h-10 px-4 text-sm inline-flex items-center gap-2 cursor-pointer"
                >
                  <TriageIcon name="folder" size={16} />
                  <span>Open videos folder</span>
                </button>
              </div>

              <div className="mt-14 pt-8 border-t border-[var(--border-seam)] grid grid-cols-1 sm:grid-cols-3 gap-8">
                <div>
                  <div className="text-xs tabular-nums text-[var(--text-muted)] mb-2">01</div>
                  <div className="text-sm font-medium text-[var(--text-primary)] mb-1.5">
                    Record locally
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    Capture any screen or window as MP4 with optional system audio and a floating
                    Stop pill.
                  </p>
                </div>

                <div>
                  <div className="text-xs tabular-nums text-[var(--text-muted)] mb-2">02</div>
                  <div className="text-sm font-medium text-[var(--text-primary)] mb-1.5">
                    Pin feedback
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    Mark <span className="kbd">I</span> and <span className="kbd">O</span> ranges
                    on the timeline, tag issues, and note expected behavior.
                  </p>
                </div>

                <div>
                  <div className="text-xs tabular-nums text-[var(--text-muted)] mb-2">03</div>
                  <div className="text-sm font-medium text-[var(--text-primary)] mb-1.5">
                    Prompt Ready
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    Copy a structured plain-text prompt ready to paste into your coding agent.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-4 mb-6">
                <h1 className="text-lg font-medium text-[var(--text-primary)]">Recordings</h1>
                <div className="flex items-center gap-4 text-xs tabular-nums text-[var(--text-muted)]">
                  <span>
                    {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
                  </span>
                  {totalNotes > 0 && (
                    <span>
                      {totalNotes} {totalNotes === 1 ? "note" : "notes"}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {sessions.map((session) => (
                  <div
                    key={session.id}
                    onClick={() => onOpenSession(session)}
                    className="group rounded-xl bg-[var(--bg-surface)] border border-[var(--border-seam)] hover:border-[var(--border-strong)] shadow-[var(--shadow-surface)] overflow-hidden transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer flex flex-col"
                  >
                    <div className="relative aspect-video bg-[var(--bg-stage)] overflow-hidden">
                      {session.thumbPath ? (
                        <img
                          src={convertFileSrc(session.thumbPath)}
                          alt={session.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[var(--text-muted)]">
                          <TriageIcon name="film" size={24} />
                        </div>
                      )}
                      <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-[var(--bg-overlay-chip)] text-xs font-medium tabular-nums text-[var(--text-on-overlay)]">
                        {formatTime(session.durationMs)}
                      </span>
                    </div>

                    <div className="p-4 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                          {session.title}
                        </div>
                        <div className="mt-1.5 flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                          <span>{formatDate(session.createdAt)}</span>
                          <span className="tabular-nums text-[var(--text-muted)]">
                            {session.ranges.length}{" "}
                            {session.ranges.length === 1 ? "note" : "notes"}
                          </span>
                          {session.resolution && (
                            <span className="tabular-nums text-[var(--text-muted)]">
                              {session.resolution}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        title="Delete recording and video file"
                        aria-label={`Delete ${session.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(session.id);
                        }}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--accent-coral)] hover:bg-[var(--bg-raised)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-[opacity,color,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer shrink-0"
                      >
                        <TriageIcon name="trash" size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="min-h-10 px-6 py-2 bg-[var(--bg-canvas)] border-t border-[var(--border-seam)] flex items-center justify-between gap-4 text-xs text-[var(--text-muted)] shrink-0">
        <span className="tabular-nums">Triage v{pkg.version}</span>
        <div className="flex items-center gap-4 tabular-nums">
          <span>{recordingResolution}</span>
          <span>Local only</span>
        </div>
      </footer>
    </div>
  );
}

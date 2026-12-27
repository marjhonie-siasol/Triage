import { convertFileSrc } from "@tauri-apps/api/core";
import { TriageIcon } from "../components/TriageIcon";
import type { SessionData } from "../types/session";
import type { FrameRate, RecordingResolution } from "../lib/settings";
import { formatTime } from "../lib/format";
import { formatUpdateTooltip, type UpdateInfo } from "../lib/updates";
import pkg from "../../package.json";

interface HomeViewProps {
  sessions: SessionData[];
  recordingResolution: RecordingResolution;
  frameRate: FrameRate;
  isStarting: boolean;
  error: string | null;
  unseenUpdate: UpdateInfo | null;
  onStartRecording: () => void;
  onOpenSession: (session: SessionData) => void;
  onDeleteSession: (id: string) => void;
  onOpenSettings: () => void;
  onOpenUpdate: () => void;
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
  frameRate,
  isStarting,
  error,
  unseenUpdate,
  onStartRecording,
  onOpenSession,
  onDeleteSession,
  onOpenSettings,
  onOpenUpdate,
}: HomeViewProps) {
  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Open Header */}
      <header className="min-h-14 px-6 py-2.5 bg-[var(--bg-canvas)] border-b border-[var(--border-seam)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <button
          type="button"
          disabled={isStarting}
          onClick={onStartRecording}
          className="btn-primary h-9 px-4 disabled:opacity-50 text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <TriageIcon name="record" size={15} className="text-[var(--accent-coral)]" />
          <span>{isStarting ? "Starting..." : "New recording"}</span>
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
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-6xl mx-auto">
          {error && (
            <div className="mb-6 px-5 py-3.5 rounded-xl bg-[var(--accent-coral-soft)] border border-[var(--accent-coral-border)] text-sm text-[var(--text-primary)] flex items-start gap-3">
              <TriageIcon
                name="alert"
                size={16}
                className="text-[var(--accent-coral)] mt-0.5 shrink-0"
              />
              <span>{error}</span>
            </div>
          )}

          {sessions.length === 0 ? (
            <div className="max-w-xl mx-auto pt-16 pb-8">
              <img
                src="/logo.svg"
                alt=""
                className="w-10 h-10 rounded-[0.625rem] mb-6"
              />

              <h1 className="text-[1.75rem] leading-[1.2] font-medium tracking-[-0.015em] text-[var(--text-primary)] mb-3">
                Record, pin feedback, copy a prompt
              </h1>

              <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                Start a new recording to capture a screen or window locally.
              </p>
            </div>
          ) : (
            <>
              <h1 className="text-lg font-medium text-[var(--text-primary)] mb-6">Recordings</h1>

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
                            {session.ranges.length === 1
                              ? "1 feedback"
                              : `${session.ranges.length} feedbacks`}
                          </span>
                          {(session.resolution || session.frameRate != null) && (
                            <span className="inline-flex items-center gap-1.5 tabular-nums text-[var(--text-muted)]">
                              {session.resolution && <span>{session.resolution}</span>}
                              {session.frameRate != null && <span>{session.frameRate} fps</span>}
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
        <button
          type="button"
          onClick={onOpenUpdate}
          title={
            unseenUpdate
              ? formatUpdateTooltip(unseenUpdate)
              : "View Triage releases on GitHub"
          }
          aria-label={
            unseenUpdate
              ? formatUpdateTooltip(unseenUpdate)
              : `Triage v${pkg.version} — View releases on GitHub`
          }
          className="group inline-flex items-center gap-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-sm transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer"
        >
          <span className="tabular-nums">Triage v{pkg.version}</span>
          {unseenUpdate && (
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full bg-[var(--accent-coral)] shrink-0"
            />
          )}
          {unseenUpdate?.priority === "recommended" && (
            <span className="text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]">
              Update recommended
            </span>
          )}
        </button>
        <div className="flex items-center gap-4 tabular-nums">
          <span>{recordingResolution}</span>
          <span>{frameRate} fps</span>
        </div>
      </footer>
    </div>
  );
}

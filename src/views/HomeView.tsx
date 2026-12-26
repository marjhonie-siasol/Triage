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
  const latestSession = sessions[0] ?? null;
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
    <div className="h-full flex flex-col bg-[#0A0A0A] text-[#FAFAFA]">
      {/* Top Bar */}
      <header className="h-12 px-5 bg-[#101010] border-b border-white/[0.086] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <img src="/logo.svg" alt="Triage" className="w-6 h-6 rounded-[4px]" />
          <span className="text-[13px] font-semibold tracking-tight text-[#FAFAFA]">
            Triage
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="btn-secondary h-8 px-2.5 text-[12px] text-[#D4D4D4] hover:text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="settings" size={14} className="text-[#A1A1A1]" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenVideosFolder()}
            title="Open Videos\Triage\Sessions folder"
            className="btn-secondary h-8 px-3 text-[12px] text-[#D4D4D4] hover:text-[#FAFAFA] flex items-center gap-1.5 cursor-pointer"
          >
            <TriageIcon name="folder" size={14} className="text-[#A1A1A1]" />
            <span>Videos folder</span>
          </button>

          <button
            type="button"
            disabled={isStarting}
            onClick={onStartRecording}
            className="btn-primary h-8 px-3.5 disabled:opacity-50 text-[12px] flex items-center gap-2 cursor-pointer"
          >
            <TriageIcon name="record" size={13} className="text-[#FF6568]" />
            <span>{isStarting ? "Choose screen to record..." : "New recording"}</span>
          </button>
        </div>
      </header>

      {/* Structural 1px Hairline Status Strip */}
      <section
        aria-label="Workspace summary"
        className="grid grid-cols-2 sm:grid-cols-4 bg-[#101010] border-b border-white/[0.086] shrink-0"
      >
        <div className="px-5 py-3 border-b sm:border-b-0 border-r border-white/[0.086]">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] font-mono text-[#737373]">Capture</span>
            <span className="text-[11px] font-mono tabular-nums text-[#A1A1A1]">
              {recordingResolution}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#FAFAFA]">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isStarting ? "bg-[#F59E0B]" : "bg-[#00BB7F]"
              }`}
              aria-hidden="true"
            />
            <span>{isStarting ? "Selecting screen" : "Ready"}</span>
          </div>
          <div className="text-[11px] font-mono text-[#737373] mt-0.5 truncate">
            MP4 · Videos\Triage\Sessions
          </div>
        </div>

        <div className="px-5 py-3 border-b sm:border-b-0 sm:border-r border-white/[0.086]">
          <div className="text-[11px] font-mono text-[#737373] mb-1">Recordings</div>
          <div className="text-[13px] font-mono font-medium tabular-nums text-[#FAFAFA]">
            {sessions.length}
          </div>
          <div className="text-[11px] text-[#737373] mt-0.5">
            {sessions.length === 1 ? "Saved session" : "Saved sessions"}
          </div>
        </div>

        <div className="px-5 py-3 border-r border-white/[0.086]">
          <div className="text-[11px] font-mono text-[#737373] mb-1">Feedback pins</div>
          <div className="text-[13px] font-mono font-medium tabular-nums text-[#FAFAFA]">
            {totalNotes}
          </div>
          <div className="text-[11px] text-[#737373] mt-0.5">
            {totalNotes === 1 ? "Pinned range" : "Pinned ranges"}
          </div>
        </div>

        <div className="px-5 py-3">
          <div className="text-[11px] font-mono text-[#737373] mb-1">Latest</div>
          <div className="text-[13px] font-medium text-[#D4D4D4] truncate">
            {latestSession ? formatDate(latestSession.createdAt) : "None yet"}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-[#737373] mt-0.5 truncate">
            {latestSession ? formatTime(latestSession.durationMs) : "Prompt Ready copy-paste"}
          </div>
        </div>
      </section>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-5 py-5">
        <div className="max-w-6xl mx-auto">
          {isStarting && (
            <div className="mb-5 px-4 py-3 rounded-[6px] bg-[#F59E0B]/[0.09] border border-[#F59E0B]/30 text-[12px] leading-relaxed text-[#D4D4D4] flex items-start gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] mt-1.5 shrink-0" />
              <div>
                <strong className="font-semibold text-[#FAFAFA]">Local recording setup:</strong>{" "}
                Choose the screen or window to record in the system dialog. Check{" "}
                <strong className="text-[#FAFAFA]">&ldquo;Share system audio&rdquo;</strong> in the
                picker to capture computer audio — never your microphone. Triage saves an MP4 video
                (WebM fallback) directly to{" "}
                <span className="font-mono text-[#FAFAFA]">Videos\Triage\Sessions</span> on your
                local disk (nothing is shared or uploaded) and opens it in the Editor as soon as
                you click <strong className="text-[#FAFAFA]">Stop</strong>.
              </div>
            </div>
          )}

          {displayError && (
            <div className="mb-5 px-4 py-3 rounded-[6px] bg-[#FF6568]/[0.11] border border-[#FF6568]/35 text-[12px] text-[#FAFAFA] flex items-start gap-2.5">
              <TriageIcon name="alert" size={14} className="text-[#FF6568] mt-0.5 shrink-0" />
              <span>{displayError}</span>
            </div>
          )}

          {sessions.length === 0 ? (
            <div className="mt-10 rounded-[8px] bg-[#171717] border border-white/[0.086] overflow-hidden grid grid-cols-1 md:grid-cols-[1fr_240px]">
              <div className="p-7 border-b md:border-b-0 md:border-r border-white/[0.086]">
                <div className="flex items-center gap-2.5 mb-4">
                  <img src="/logo.svg" alt="" className="w-8 h-8 rounded-[5px]" />
                  <span className="text-[11px] font-mono text-[#737373]">
                    LOCAL QA CAPTURE &amp; TIMELINE
                  </span>
                </div>
                <h1 className="text-[22px] font-semibold tracking-tight text-[#FAFAFA] mb-2">
                  TRIAGE
                </h1>
                <p className="text-[13px] text-[#A1A1A1] leading-relaxed max-w-lg mb-6">
                  Record any screen or window locally as MP4 (WebM fallback) — with optional system
                  audio when <strong className="font-medium text-[#FAFAFA]">Share system audio</strong>{" "}
                  is checked in the picker (never your microphone) — directly into{" "}
                  <span className="font-mono text-[#D4D4D4]">
                    Videos\Triage\Sessions\triage_MM-DD-YYYY_hh-mm-ssPM.mp4
                  </span>{" "}
                  with internal metadata kept separate and nothing uploaded. Open saved videos
                  anytime from <strong className="font-medium text-[#FAFAFA]">Videos folder</strong>
                  , pin <span className="font-mono text-[#D4D4D4]">[start, end]</span> ranges in the
                  Editor, and click <strong className="font-medium text-[#FAFAFA]">Prompt Ready</strong>{" "}
                  to copy a clean prompt for Claude Code, Antigravity, or Codex.
                </p>

                <button
                  type="button"
                  disabled={isStarting}
                  onClick={onStartRecording}
                  className="btn-primary h-9 px-4 disabled:opacity-50 text-[12px] inline-flex items-center gap-2 cursor-pointer"
                >
                  <TriageIcon name="record" size={13} className="text-[#FF6568]" />
                  <span>{isStarting ? "Choose screen to record..." : "Start first recording"}</span>
                </button>
              </div>

              <div className="bg-[#101010] flex flex-col divide-y divide-white/[0.086]">
                <div className="p-4">
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#FAFAFA]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FF6568]" />
                    <span>1. Record locally</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#A1A1A1] leading-relaxed">
                    Capture locally as MP4 (WebM fallback) with optional system audio (never your
                    microphone) in{" "}
                    <span className="font-mono text-[#D4D4D4]">Videos\Triage\Sessions</span> with a
                    coral border and floating Stop pill.
                  </p>
                </div>
                <div className="p-4">
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#FAFAFA]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
                    <span>2. Pin &amp; write feedback</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#A1A1A1] leading-relaxed">
                    Mark <span className="kbd">I</span> / <span className="kbd">O</span>{" "}
                    <span className="font-mono">[start, end]</span> ranges on the timeline, tag
                    issues, and describe expected behavior.
                  </p>
                </div>
                <div className="p-4">
                  <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#FAFAFA]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#00BB7F]" />
                    <span>3. Prompt Ready &amp; Copy</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#A1A1A1] leading-relaxed">
                    Click Prompt Ready, copy the plain-text prompt, and paste into Claude Code,
                    Antigravity, or Codex.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-white/[0.086]">
                <h1 className="text-[13px] font-semibold text-[#FAFAFA]">Recordings</h1>
                <span className="text-[11px] font-mono tabular-nums text-[#737373]">
                  {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {sessions.map((session) => (
                  <div
                    key={session.id}
                    onClick={() => onOpenSession(session)}
                    className="group rounded-[8px] bg-[#171717] border border-white/[0.086] hover:border-white/[0.149] overflow-hidden transition-colors cursor-pointer flex flex-col"
                  >
                    <div className="relative aspect-video bg-[#0A0A0A] border-b border-white/[0.086] overflow-hidden">
                      {session.thumbPath ? (
                        <img
                          src={convertFileSrc(session.thumbPath)}
                          alt={session.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#737373]">
                          <TriageIcon name="film" size={24} />
                        </div>
                      )}
                      <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-[4px] bg-[#101010]/95 border border-white/[0.086] text-[11px] font-mono tabular-nums text-[#D4D4D4]">
                        {formatTime(session.durationMs)}
                      </span>
                    </div>

                    <div className="p-3.5 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#FAFAFA] truncate">
                          {session.title}
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-[11px] text-[#A1A1A1]">
                          <span className="inline-flex items-center gap-1">
                            <TriageIcon name="clock" size={12} className="text-[#737373]" />
                            {formatDate(session.createdAt)}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <TriageIcon name="message" size={12} className="text-[#737373]" />
                            {session.ranges.length}
                          </span>
                          {session.resolution && (
                            <span className="font-mono tabular-nums text-[#737373]">
                              {session.resolution}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        title="Delete recording and video file"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(session.id);
                        }}
                        className="p-1.5 rounded-[4px] text-[#737373] hover:text-[#FF6568] hover:bg-white/[0.043] transition-colors opacity-0 group-hover:opacity-100 cursor-pointer"
                      >
                        <TriageIcon name="trash" size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </main>

      {/* Quiet Bottom Version Footer */}
      <footer className="h-9 px-5 bg-[#101010] border-t border-white/[0.086] flex items-center justify-between text-[11px] text-[#737373] shrink-0">
        <span className="font-mono tabular-nums">Triage v{pkg.version}</span>
        <span>Local MP4 capture · Videos\Triage\Sessions · Nothing uploaded</span>
      </footer>
    </div>
  );
}

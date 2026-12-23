import { convertFileSrc } from "@tauri-apps/api/core";
import { Circle, Clock, Film, MessageSquare, Trash2 } from "lucide-react";
import type { SessionData } from "../types/session";
import { formatTime } from "../lib/format";

interface HomeViewProps {
  sessions: SessionData[];
  isStarting: boolean;
  error: string | null;
  onStartRecording: () => void;
  onOpenSession: (session: SessionData) => void;
  onDeleteSession: (id: string) => void;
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
  isStarting,
  error,
  onStartRecording,
  onOpenSession,
  onDeleteSession,
}: HomeViewProps) {
  return (
    <div className="h-full flex flex-col bg-[#0F172A] text-slate-100">
      {/* Top Bar */}
      <header className="h-16 px-6 border-b border-slate-800/90 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <img src="/logo.svg" alt="Triage" className="w-8 h-8 rounded-lg" />
          <span className="text-[15px] font-medium tracking-tight text-slate-100">
            Triage
          </span>
        </div>

        <button
          type="button"
          disabled={isStarting}
          onClick={onStartRecording}
          className="h-9 px-4 rounded-lg bg-[#0EA5E9] hover:bg-[#38bdf8] disabled:opacity-50 text-slate-950 text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer"
        >
          <Circle className="w-3.5 h-3.5 fill-[#F43F5E] text-[#F43F5E]" />
          <span>{isStarting ? "Starting..." : "New recording"}</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-6xl mx-auto">
          {error && (
            <div className="mb-6 px-4 py-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/35 text-sm text-rose-200">
              {error}
            </div>
          )}

          {sessions.length === 0 ? (
            <div className="mt-16 max-w-xl mx-auto text-center">
              <img
                src="/logo.svg"
                alt=""
                className="w-14 h-14 mx-auto mb-5 rounded-2xl"
              />
              <h1 className="text-xl font-medium text-slate-100 mb-2">
                Record your app, pin issues, export for AI
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed mb-6">
                Hit record to test any app with a subtle red screen border. Stop when done, scrub
                the timeline to pin start and end timestamps with feedback notes, and export
                annotated keyframes plus Markdown for Claude, Antigravity, or Codex.
              </p>

              <button
                type="button"
                disabled={isStarting}
                onClick={onStartRecording}
                className="h-10 px-5 rounded-lg bg-[#0EA5E9] hover:bg-[#38bdf8] text-slate-950 text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Circle className="w-3.5 h-3.5 fill-[#F43F5E] text-[#F43F5E]" />
                <span>Start first recording</span>
              </button>

              <div className="mt-8 pt-6 border-t border-slate-800/80 flex items-center justify-center gap-6 text-xs text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="kbd">F9</span> Pin moment while testing
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="kbd">F10</span> Stop recording
                </span>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-baseline justify-between mb-4">
                <h1 className="text-base font-medium text-slate-100">Recordings</h1>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {sessions.map((session) => (
                  <div
                    key={session.id}
                    onClick={() => onOpenSession(session)}
                    className="group rounded-xl bg-slate-900/80 border border-slate-800 hover:border-slate-700 overflow-hidden transition-colors cursor-pointer flex flex-col"
                  >
                    <div className="relative aspect-video bg-slate-950 overflow-hidden">
                      {session.thumbPath ? (
                        <img
                          src={convertFileSrc(session.thumbPath)}
                          alt={session.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600">
                          <Film className="w-7 h-7" strokeWidth={1.5} />
                        </div>
                      )}
                      <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-slate-950/85 text-[11px] font-mono tabular-nums text-slate-200">
                        {formatTime(session.durationMs)}
                      </span>
                    </div>

                    <div className="p-4 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-100 truncate">
                          {session.title}
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-xs text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                            {formatDate(session.createdAt)}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.5} />
                            {session.ranges.length}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        title="Delete recording"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(session.id);
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-colors opacity-0 group-hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

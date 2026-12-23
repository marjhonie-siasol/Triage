import { convertFileSrc } from "@tauri-apps/api/core";
import { TriageIcon } from "../components/TriageIcon";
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
          <TriageIcon name="record" size={14} className="text-[#F43F5E]" />
          <span>{isStarting ? "Choose screen to record..." : "New recording"}</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-6xl mx-auto">
          {isStarting && (
            <div className="mb-6 px-4 py-3 rounded-lg bg-[#0EA5E9]/10 border border-[#0EA5E9]/35 text-sm text-sky-100">
              <strong className="font-medium text-white">Local recording setup:</strong> Choose the
              screen or window to record in the system dialog. Triage records strictly to your
              local disk (nothing is shared or uploaded) and opens the saved video in the Editor as
              soon as you click <strong>Stop</strong>.
            </div>
          )}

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
                Hit record to capture any screen or window locally to disk with a thin red edge
                border and floating Stop pill. Nothing is shared or uploaded. Stop when done and
                Triage automatically opens your saved recording in the timeline Editor so you can
                pin issue ranges, annotate frames, and export Markdown for AI coding agents.
              </p>

              <button
                type="button"
                disabled={isStarting}
                onClick={onStartRecording}
                className="h-10 px-5 rounded-lg bg-[#0EA5E9] hover:bg-[#38bdf8] disabled:opacity-50 text-slate-950 text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <TriageIcon name="record" size={14} className="text-[#F43F5E]" />
                <span>{isStarting ? "Choose screen to record..." : "Start first recording"}</span>
              </button>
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
                          <TriageIcon name="film" size={28} />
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
                            <TriageIcon name="clock" size={14} />
                            {formatDate(session.createdAt)}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                            <TriageIcon name="message" size={14} />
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
                        <TriageIcon name="trash" size={16} />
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

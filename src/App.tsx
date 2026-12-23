import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SessionData } from "./types/session";
import { beginScreenRecording, type ActiveRecorder } from "./lib/capture";
import { HomeView } from "./views/HomeView";
import { EditorView } from "./views/EditorView";
import { RecordingPill } from "./views/RecordingPill";
import { RecordingView } from "./views/RecordingView";

export function App() {
  const view = new URLSearchParams(window.location.search).get("view");

  useEffect(() => {
    if (view === "edge") {
      document.body.className = "overlay-edge";
    } else if (view === "pill") {
      document.body.className = "overlay-transparent";
    } else {
      document.body.className = "app-surface";
    }
  }, [view]);

  // Solid coral recording-border strip: no content, the window itself is the border.
  if (view === "edge") return null;
  if (view === "pill") return <RecordingPill />;

  return <MainApp />;
}

function MainApp() {
  const [sessions, setSessions] = useState<SessionData[]>([]);
  const [activeSession, setActiveSession] = useState<SessionData | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<ActiveRecorder | null>(null);

  const loadSessions = useCallback(async () => {
    try {
      const list = await invoke<SessionData[]>("list_sessions");
      setSessions(list);
    } catch (err) {
      setError(`Could not load sessions: ${String(err)}`);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleStartRecording = async () => {
    if (isStarting || recorderRef.current) return;
    setError(null);
    setIsStarting(true);
    try {
      const active = await beginScreenRecording({
        onSaved: (saved) => {
          setSessions((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
          setActiveSession(saved);
        },
        onError: setError,
        onEnded: () => {
          recorderRef.current = null;
          setRecordingStartedAt(null);
          setIsStopping(false);
        },
      });
      recorderRef.current = active;
      setRecordingStartedAt(active.startedAt);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Ignore clean user cancel in OS screen picker
      if (!message.toLowerCase().includes("cancel") && !message.toLowerCase().includes("denied")) {
        setError(`Could not start recording: ${message}`);
      }
    } finally {
      setIsStarting(false);
    }
  };

  const handleStopRecording = () => {
    if (!recorderRef.current) return;
    setIsStopping(true);
    void recorderRef.current.stop();
  };

  const handleDeleteSession = async (id: string) => {
    try {
      await invoke("delete_session", { sessionId: id });
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (activeSession?.id === id) setActiveSession(null);
    } catch (err) {
      setError(`Could not delete session: ${String(err)}`);
    }
  };

  const handleSessionUpdated = (updated: SessionData) => {
    setActiveSession(updated);
    setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  };

  if (recordingStartedAt !== null) {
    return (
      <RecordingView
        startedAt={recordingStartedAt}
        isStopping={isStopping}
        error={error}
        onStop={handleStopRecording}
      />
    );
  }

  if (activeSession) {
    return (
      <EditorView
        session={activeSession}
        onBack={() => {
          setActiveSession(null);
          void loadSessions();
        }}
        onSessionUpdated={handleSessionUpdated}
      />
    );
  }

  return (
    <HomeView
      sessions={sessions}
      isStarting={isStarting}
      error={error}
      onStartRecording={handleStartRecording}
      onOpenSession={setActiveSession}
      onDeleteSession={handleDeleteSession}
    />
  );
}

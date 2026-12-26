import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SessionData } from "./types/session";
import { beginScreenRecording, type ActiveRecorder } from "./lib/capture";
import {
  applySettingsToDocument,
  emitSettingsChanged,
  listenSettingsChanged,
  loadSettings,
  saveSettings,
  type TriageSettings,
} from "./lib/settings";
import { SettingsModal } from "./components/SettingsModal";
import { HomeView } from "./views/HomeView";
import { EditorView } from "./views/EditorView";
import { RecordingPill } from "./views/RecordingPill";
import { RecordingView } from "./views/RecordingView";

export function App() {
  const view = new URLSearchParams(window.location.search).get("view");

  useEffect(() => {
    if (view === "pill") {
      document.documentElement.dataset.view = "pill";
      document.body.className = "overlay-transparent";
    } else {
      delete document.documentElement.dataset.view;
      document.body.className = "app-surface";
    }
  }, [view]);

  if (view === "pill") return <RecordingPill />;

  return <MainApp />;
}

function MainApp() {
  const [sessions, setSessions] = useState<SessionData[]>([]);
  const [activeSession, setActiveSession] = useState<SessionData | null>(null);
  const [settings, setSettings] = useState<TriageSettings>(() => loadSettings());
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(null);
  const [recordingBytesWritten, setRecordingBytesWritten] = useState(0);
  const [isStopping, setIsStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<ActiveRecorder | null>(null);

  useEffect(() => {
    applySettingsToDocument(settings);
  }, [settings]);

  useEffect(() => {
    const unlistenPromise = listenSettingsChanged((next) => {
      applySettingsToDocument(next);
      setSettings((prev) =>
        prev.resolution === next.resolution &&
        prev.theme === next.theme &&
        prev.uiSize === next.uiSize
          ? prev
          : next
      );
    });
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  const handleUpdateSettings = useCallback((next: TriageSettings) => {
    const saved = saveSettings(next);
    applySettingsToDocument(saved);
    setSettings(saved);
    void emitSettingsChanged(saved);
  }, []);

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
    setShowSettingsModal(false);
    setIsStarting(true);
    let ended = false;
    try {
      const active = await beginScreenRecording({
        resolution: settings.resolution,
        onStarted: (startedRecorder) => {
          recorderRef.current = startedRecorder;
          setRecordingStartedAt(startedRecorder.startedAt);
          setRecordingBytesWritten(0);
        },
        onBytesWritten: setRecordingBytesWritten,
        onSaved: (saved) => {
          setSessions((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
          setActiveSession(saved);
        },
        onError: setError,
        onEnded: () => {
          ended = true;
          recorderRef.current = null;
          setRecordingStartedAt(null);
          setRecordingBytesWritten(0);
          setIsStopping(false);
        },
      });
      if (!ended && !recorderRef.current) {
        recorderRef.current = active;
        setRecordingStartedAt(active.startedAt);
      }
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
        bytesWritten={recordingBytesWritten}
        isStopping={isStopping}
        error={error}
        onStop={handleStopRecording}
      />
    );
  }

  if (activeSession) {
    return (
      <>
        <EditorView
          session={activeSession}
          isSettingsOpen={showSettingsModal}
          onBack={() => {
            setActiveSession(null);
            void loadSessions();
          }}
          onOpenSettings={() => setShowSettingsModal(true)}
          onSessionUpdated={handleSessionUpdated}
        />
        {showSettingsModal && (
          <SettingsModal
            settings={settings}
            onChange={handleUpdateSettings}
            onClose={() => setShowSettingsModal(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <HomeView
        sessions={sessions}
        recordingResolution={settings.resolution}
        isStarting={isStarting}
        error={error}
        onStartRecording={handleStartRecording}
        onOpenSession={setActiveSession}
        onDeleteSession={handleDeleteSession}
        onOpenSettings={() => setShowSettingsModal(true)}
      />
      {showSettingsModal && (
        <SettingsModal
          settings={settings}
          onChange={handleUpdateSettings}
          onClose={() => setShowSettingsModal(false)}
        />
      )}
    </>
  );
}

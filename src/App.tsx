import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SessionData } from "./types/session";
import {
  beginNativeRecording,
  type ActiveRecorder,
  type CaptureSourceKind,
} from "./lib/capture";
import {
  applySettingsToDocument,
  emitSettingsChanged,
  listenSettingsChanged,
  loadSettings,
  saveSettings,
  type FrameRate,
  type RecordingResolution,
  type TriageSettings,
} from "./lib/settings";
import { CapturePickerModal } from "./components/CapturePickerModal";
import { SettingsModal } from "./components/SettingsModal";
import {
  UPDATE_CHECK_INITIAL_DELAY_MS,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_FOCUS_COOLDOWN_MS,
  applyUpdateCheckResult,
  checkForUpdateResult,
  isUpdateUnseen,
  loadSeenUpdateVersion,
  saveSeenUpdateVersion,
  type UpdateInfo,
} from "./lib/updates";
import { HomeView } from "./views/HomeView";
import { EditorView } from "./views/EditorView";
import { RecordingPill } from "./views/RecordingPill";
import { RecordingView } from "./views/RecordingView";
import pkg from "../package.json";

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
  const [showCapturePicker, setShowCapturePicker] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(null);
  const [recordingBytesWritten, setRecordingBytesWritten] = useState(0);
  const [recordingResolution, setRecordingResolution] = useState<RecordingResolution>(
    () => settings.resolution
  );
  const [recordingFrameRate, setRecordingFrameRate] = useState<FrameRate>(
    () => settings.frameRate
  );
  const [recordingSystemAudio, setRecordingSystemAudio] = useState<boolean>(
    () => settings.systemAudio
  );
  const [isStopping, setIsStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [seenUpdateVersion, setSeenUpdateVersion] = useState<string | null>(() =>
    loadSeenUpdateVersion()
  );
  const recorderRef = useRef<ActiveRecorder | null>(null);
  const recordingActiveRef = useRef(false);
  const etagRef = useRef<string | null>(null);
  const backoffUntilRef = useRef<number>(0);

  useEffect(() => {
    recordingActiveRef.current = recordingStartedAt !== null || isStarting;
  }, [recordingStartedAt, isStarting]);

  useEffect(() => {
    let mounted = true;
    let inFlight = false;
    let hasInitialDelayElapsed = false;
    let lastCheckAt = 0;

    const runUpdateCheck = async () => {
      if (!mounted || inFlight || recordingActiveRef.current) return;
      const now = Date.now();
      if (now < backoffUntilRef.current) return;
      inFlight = true;
      lastCheckAt = now;
      try {
        const result = await checkForUpdateResult(pkg.version, {
          etag: etagRef.current,
          nowMs: now,
        });
        if (!mounted) return;
        if (result.status === "update" || result.status === "up-to-date") {
          etagRef.current = result.etag;
        } else if (result.etag) {
          etagRef.current = result.etag;
        }
        if (result.status === "rate-limited") {
          backoffUntilRef.current = Date.now() + result.retryAfterMs;
        } else if (
          (result.status === "update" ||
            result.status === "up-to-date" ||
            result.status === "not-modified") &&
          typeof result.retryAfterMs === "number" &&
          result.retryAfterMs > 0
        ) {
          backoffUntilRef.current = Date.now() + result.retryAfterMs;
        }
        setAvailableUpdate((prev) => applyUpdateCheckResult(prev, result));
      } finally {
        inFlight = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      hasInitialDelayElapsed = true;
      void runUpdateCheck();
    }, UPDATE_CHECK_INITIAL_DELAY_MS);

    const intervalTimer = window.setInterval(() => {
      void runUpdateCheck();
    }, UPDATE_CHECK_INTERVAL_MS);

    const handleWindowFocus = () => {
      if (!hasInitialDelayElapsed || recordingActiveRef.current) return;
      const now = Date.now();
      if (now < backoffUntilRef.current) return;
      if (now - lastCheckAt < UPDATE_FOCUS_COOLDOWN_MS) return;
      void runUpdateCheck();
    };

    window.addEventListener("focus", handleWindowFocus);

    return () => {
      mounted = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, []);

  const handleOpenUpdate = useCallback(() => {
    if (availableUpdate) {
      saveSeenUpdateVersion(availableUpdate.latestVersion);
      setSeenUpdateVersion(availableUpdate.latestVersion);
    }
    void invoke("open_releases_page", { url: availableUpdate?.url }).catch(() => {});
  }, [availableUpdate]);

  const unseenUpdate = isUpdateUnseen(availableUpdate, seenUpdateVersion)
    ? availableUpdate
    : null;

  useEffect(() => {
    applySettingsToDocument(settings);
  }, [settings]);

  useEffect(() => {
    const unlistenPromise = listenSettingsChanged((next) => {
      applySettingsToDocument(next);
      setSettings((prev) =>
        prev.resolution === next.resolution &&
        prev.frameRate === next.frameRate &&
        prev.systemAudio === next.systemAudio &&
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

  const handleOpenCapturePicker = () => {
    if (isStarting || recorderRef.current) return;
    setError(null);
    setPickerError(null);
    setShowSettingsModal(false);
    setShowCapturePicker(true);
  };

  const handleSelectCaptureSource = async (
    sourceKind: CaptureSourceKind,
    sourceId: string
  ) => {
    if (isStarting || recorderRef.current) return;
    setError(null);
    setPickerError(null);
    setRecordingBytesWritten(0);
    setIsStarting(true);

    const targetResolution = settings.resolution;
    const targetFrameRate = settings.frameRate;
    const targetSystemAudio = settings.systemAudio;
    let ended = false;

    try {
      const active = await beginNativeRecording({
        sourceKind,
        sourceId,
        resolution: targetResolution,
        frameRate: targetFrameRate,
        systemAudio: targetSystemAudio,
        onStarted: (startedRecorder) => {
          recorderRef.current = startedRecorder;
          setShowCapturePicker(false);
          setRecordingStartedAt(startedRecorder.startedAt);
          setRecordingResolution(startedRecorder.resolution);
          setRecordingFrameRate(startedRecorder.frameRate);
          setRecordingSystemAudio(targetSystemAudio);
          setIsStopping(false);
        },
        onStopping: () => {
          setIsStopping(true);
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
        setShowCapturePicker(false);
        setRecordingStartedAt(active.startedAt);
        setRecordingResolution(active.resolution);
        setRecordingFrameRate(active.frameRate);
        setRecordingSystemAudio(targetSystemAudio);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPickerError(`Could not start recording: ${message}`);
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
        resolution={recordingResolution}
        frameRate={recordingFrameRate}
        systemAudio={recordingSystemAudio}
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
        frameRate={settings.frameRate}
        isStarting={isStarting}
        error={error}
        unseenUpdate={unseenUpdate}
        onStartRecording={handleOpenCapturePicker}
        onOpenSession={setActiveSession}
        onDeleteSession={handleDeleteSession}
        onOpenSettings={() => setShowSettingsModal(true)}
        onOpenUpdate={handleOpenUpdate}
      />
      {showCapturePicker && (
        <CapturePickerModal
          settings={settings}
          isStarting={isStarting}
          startError={pickerError}
          onSelectSource={(kind, id) => void handleSelectCaptureSource(kind, id)}
          onClose={() => {
            if (!isStarting) {
              setPickerError(null);
              setShowCapturePicker(false);
            }
          }}
        />
      )}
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

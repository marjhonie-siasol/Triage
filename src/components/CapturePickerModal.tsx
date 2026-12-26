import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatMonitorDimensions,
  formatMonitorRole,
  listCaptureSources,
  type CaptureSourceKind,
  type CaptureSources,
} from "../lib/capture";
import { formatSystemAudioLabel } from "../lib/format";
import type { TriageSettings } from "../lib/settings";
import { TriageIcon } from "./TriageIcon";

interface CapturePickerModalProps {
  settings: TriageSettings;
  isStarting: boolean;
  startError: string | null;
  onSelectSource: (sourceKind: CaptureSourceKind, sourceId: string) => void;
  onClose: () => void;
}

type PickerTab = "screens" | "windows";

export function CapturePickerModal({
  settings,
  isStarting,
  startError,
  onSelectSource,
  onClose,
}: CapturePickerModalProps) {
  const [activeTab, setActiveTab] = useState<PickerTab>("screens");
  const [sources, setSources] = useState<CaptureSources>({ monitors: [], windows: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startingKey, setStartingKey] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const fetchSources = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const next = await listCaptureSources();
      if (seq !== requestSeqRef.current) return;
      setSources(next);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setLoadError(`Could not load screens and windows: ${String(err)}`);
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchSources();
    return () => {
      requestSeqRef.current += 1;
    };
  }, [fetchSources]);

  useEffect(() => {
    if (!isStarting) {
      setStartingKey(null);
    }
  }, [isStarting]);

  useEffect(() => {
    if (startError) {
      void fetchSources();
    }
  }, [startError, fetchSources]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isStarting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isStarting, onClose]);

  const handleChoose = (kind: CaptureSourceKind, id: string) => {
    if (isStarting) return;
    setStartingKey(`${kind}:${id}`);
    onSelectSource(kind, id);
  };

  const displayError = startError ?? loadError;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="capture-picker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isStarting) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-[var(--bg-backdrop)] flex items-center justify-center p-5"
    >
      <div className="w-full max-w-[34rem] max-h-[84vh] rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-strong)] shadow-[var(--shadow-floating)] text-[var(--text-primary)] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <header className="min-h-14 px-6 py-3 bg-[var(--bg-canvas)] border-b border-[var(--border-seam)] flex items-center justify-between gap-3 shrink-0">
          <h2
            id="capture-picker-title"
            className="text-base font-medium text-[var(--text-primary)]"
          >
            Choose what to record
          </h2>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void fetchSources()}
              disabled={isLoading || isStarting}
              title="Refresh screens and windows"
              className="btn-ghost h-8 px-2.5 disabled:opacity-50 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <TriageIcon name="refresh" size={14} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={isStarting}
              aria-label="Close capture picker"
              title="Close (Esc)"
              className="h-8 w-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] disabled:opacity-40 flex items-center justify-center transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer shrink-0"
            >
              <TriageIcon name="x" size={16} />
            </button>
          </div>
        </header>

        {/* Source Tabs */}
        <div className="px-6 pt-4 pb-3 shrink-0">
          <div
            role="tablist"
            aria-label="Capture source type"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--bg-raised)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "screens"}
              disabled={isStarting}
              onClick={() => setActiveTab("screens")}
              className={`h-9 px-3 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-[background-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:opacity-60 ${
                activeTab === "screens"
                  ? "bg-[var(--cta-bg)] text-[var(--cta-ink)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <TriageIcon name="monitor" size={15} />
              <span>Screens</span>
              {!isLoading && (
                <span className="text-xs tabular-nums opacity-75">
                  {sources.monitors.length}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "windows"}
              disabled={isStarting}
              onClick={() => setActiveTab("windows")}
              className={`h-9 px-3 rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 transition-[background-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:opacity-60 ${
                activeTab === "windows"
                  ? "bg-[var(--cta-bg)] text-[var(--cta-ink)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <TriageIcon name="window" size={15} />
              <span>Windows</span>
              {!isLoading && (
                <span className="text-xs tabular-nums opacity-75">
                  {sources.windows.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Source List */}
        <div className="flex-1 min-h-[14rem] overflow-y-auto px-6 pb-5 space-y-3">
          {displayError && (
            <div className="px-4 py-3 rounded-xl bg-[var(--accent-coral-soft)] border border-[var(--accent-coral-border)] text-xs text-[var(--text-primary)] flex items-start gap-2.5">
              <TriageIcon
                name="alert"
                size={15}
                className="text-[var(--accent-coral)] mt-0.5 shrink-0"
              />
              <span>{displayError}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-12 text-center text-sm text-[var(--text-muted)]">
              Loading available screens and windows
            </div>
          ) : activeTab === "screens" ? (
            sources.monitors.length === 0 ? (
              <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                No connected displays detected
              </div>
            ) : (
              <div className="space-y-2">
                {sources.monitors.map((monitor) => {
                  const key = `monitor:${monitor.id}`;
                  const thisStarting = isStarting && startingKey === key;
                  return (
                    <button
                      key={monitor.id}
                      type="button"
                      disabled={isStarting}
                      onClick={() => handleChoose("monitor", monitor.id)}
                      className={`w-full rounded-xl px-4 py-3.5 text-left border flex items-center justify-between gap-4 transition-[background-color,border-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:cursor-wait ${
                        thisStarting
                          ? "bg-[var(--bg-raised)] border-[var(--border-strong)]"
                          : "bg-[var(--bg-surface)] border-[var(--border-seam)] hover:bg-[var(--bg-raised)] hover:border-[var(--border-strong)] disabled:opacity-50"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <TriageIcon
                          name="monitor"
                          size={16}
                          className="text-[var(--text-secondary)] shrink-0"
                        />
                        <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                          {monitor.name}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-xs shrink-0 ${
                            monitor.isPrimary
                              ? "bg-[var(--bg-raised)] border-[var(--border-strong)] text-[var(--text-primary)] font-medium"
                              : "bg-[var(--bg-canvas)] border-[var(--border-seam)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {formatMonitorRole(monitor.isPrimary)}
                        </span>
                      </div>

                      <span className="text-xs tabular-nums text-[var(--text-muted)] shrink-0">
                        {thisStarting ? "Starting..." : formatMonitorDimensions(monitor)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )
          ) : sources.windows.length === 0 ? (
            <div className="py-12 text-center space-y-1">
              <div className="text-sm text-[var(--text-secondary)]">No open windows found</div>
              <p className="text-xs text-[var(--text-muted)]">
                Restore any minimized window and click Refresh
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {sources.windows.map((win) => {
                const key = `window:${win.id}`;
                const thisStarting = isStarting && startingKey === key;
                return (
                  <button
                    key={win.id}
                    type="button"
                    disabled={isStarting}
                    onClick={() => handleChoose("window", win.id)}
                    className={`w-full rounded-xl px-4 py-3 text-left border flex items-center justify-between gap-4 transition-[background-color,border-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer disabled:cursor-wait ${
                      thisStarting
                        ? "bg-[var(--bg-raised)] border-[var(--border-strong)]"
                        : "bg-[var(--bg-surface)] border-[var(--border-seam)] hover:bg-[var(--bg-raised)] hover:border-[var(--border-strong)] disabled:opacity-50"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <TriageIcon
                        name="window"
                        size={16}
                        className="text-[var(--text-secondary)] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                          {win.title}
                        </div>
                        {win.appName && (
                          <div className="mt-0.5 text-xs text-[var(--text-muted)] truncate">
                            {win.appName}
                          </div>
                        )}
                      </div>
                    </div>

                    {thisStarting && (
                      <span className="text-xs text-[var(--text-secondary)] shrink-0">
                        Starting...
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Quiet Settings Footer */}
        <footer className="px-6 py-4 bg-[var(--bg-canvas)] border-t border-[var(--border-seam)] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center flex-wrap gap-4 text-xs tabular-nums text-[var(--text-muted)]">
            <span>{settings.resolution}</span>
            <span>{settings.frameRate} fps</span>
            <span>{formatSystemAudioLabel(settings.systemAudio)}</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isStarting}
            className="btn-secondary h-9 px-3.5 disabled:opacity-50 text-sm cursor-pointer"
          >
            Cancel
          </button>
        </footer>
      </div>
    </div>
  );
}

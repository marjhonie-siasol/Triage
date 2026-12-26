import { useEffect } from "react";
import { formatSystemAudioState } from "../lib/format";
import {
  FRAME_RATES,
  RECORDING_RESOLUTIONS,
  THEME_MODES,
  UI_SIZES,
  type FrameRate,
  type RecordingResolution,
  type ThemeMode,
  type TriageSettings,
  type UiSize,
} from "../lib/settings";
import { TriageIcon } from "./TriageIcon";

interface SettingsModalProps {
  settings: TriageSettings;
  onChange: (next: TriageSettings) => void;
  onClose: () => void;
}

const THEME_LABELS: Record<ThemeMode, string> = {
  dark: "Dark",
  light: "Light",
};

const UI_SIZE_LABELS: Record<UiSize, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
};

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  id: string;
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onSelect: (value: T) => void;
}

function SegmentedControl<T extends string>({
  id,
  label,
  value,
  options,
  onSelect,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={id}
      aria-label={label}
      className="grid gap-1 p-1 rounded-xl bg-[var(--bg-raised)]"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onSelect(option.value)}
            className={`h-9 px-3 rounded-lg text-sm font-medium transition-[background-color,color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer ${
              selected
                ? "bg-[var(--cta-bg)] text-[var(--cta-ink)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SettingsModal({ settings, onChange, onClose }: SettingsModalProps) {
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

  const resolutionOptions: SegmentedOption<RecordingResolution>[] =
    RECORDING_RESOLUTIONS.map((res) => ({
      value: res,
      label: res,
    }));

  const frameRateOptions: SegmentedOption<`${FrameRate}`>[] = FRAME_RATES.map((fps) => ({
    value: `${fps}` as `${FrameRate}`,
    label: `${fps} fps`,
  }));

  const systemAudioOptions: SegmentedOption<"on" | "off">[] = [
    { value: "on", label: formatSystemAudioState(true) },
    { value: "off", label: formatSystemAudioState(false) },
  ];

  const themeOptions: SegmentedOption<ThemeMode>[] = THEME_MODES.map((mode) => ({
    value: mode,
    label: THEME_LABELS[mode],
  }));

  const uiSizeOptions: SegmentedOption<UiSize>[] = UI_SIZES.map((size) => ({
    value: size,
    label: UI_SIZE_LABELS[size],
  }));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-[var(--bg-backdrop)] flex items-center justify-center p-5"
    >
      <div className="w-full max-w-[28rem] max-h-[88vh] rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-strong)] shadow-[var(--shadow-floating)] text-[var(--text-primary)] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <header className="min-h-14 px-6 py-3 bg-[var(--bg-canvas)] border-b border-[var(--border-seam)] flex items-center justify-between gap-3 shrink-0">
          <h2
            id="settings-modal-title"
            className="text-base font-medium text-[var(--text-primary)]"
          >
            Settings
          </h2>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            title="Close (Esc)"
            className="h-8 w-8 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-raised)] flex items-center justify-center transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer shrink-0"
          >
            <TriageIcon name="x" size={16} />
          </button>
        </header>

        {/* Settings Controls */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
          <div className="space-y-2">
            <div
              id="settings-resolution-label"
              className="text-sm font-medium text-[var(--text-primary)]"
            >
              Recording resolution
            </div>
            <SegmentedControl
              id="settings-resolution-label"
              label="Recording resolution"
              value={settings.resolution}
              options={resolutionOptions}
              onSelect={(resolution) => onChange({ ...settings, resolution })}
            />
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Applies to new recordings only — output scales cleanly to the selected size. Higher sizes create larger files.
            </p>
          </div>

          <div className="space-y-2">
            <div
              id="settings-framerate-label"
              className="text-sm font-medium text-[var(--text-primary)]"
            >
              Frame rate
            </div>
            <SegmentedControl
              id="settings-framerate-label"
              label="Frame rate"
              value={`${settings.frameRate}` as `${FrameRate}`}
              options={frameRateOptions}
              onSelect={(fps) =>
                onChange({ ...settings, frameRate: Number(fps) as FrameRate })
              }
            />
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Applies to new recordings only — 60 fps is smoother; 30 fps creates smaller files.
            </p>
          </div>

          <div className="space-y-2">
            <div
              id="settings-system-audio-label"
              className="text-sm font-medium text-[var(--text-primary)]"
            >
              System audio
            </div>
            <SegmentedControl
              id="settings-system-audio-label"
              label="System audio"
              value={settings.systemAudio ? "on" : "off"}
              options={systemAudioOptions}
              onSelect={(choice) =>
                onChange({ ...settings, systemAudio: choice === "on" })
              }
            />
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Applies to new recordings only — captures computer and app audio, never your microphone.
            </p>
          </div>

          <div className="space-y-2">
            <div
              id="settings-theme-label"
              className="text-sm font-medium text-[var(--text-primary)]"
            >
              Theme
            </div>
            <SegmentedControl
              id="settings-theme-label"
              label="Theme"
              value={settings.theme}
              options={themeOptions}
              onSelect={(theme) => onChange({ ...settings, theme })}
            />
          </div>

          <div className="space-y-2">
            <div
              id="settings-ui-size-label"
              className="text-sm font-medium text-[var(--text-primary)]"
            >
              UI size
            </div>
            <SegmentedControl
              id="settings-ui-size-label"
              label="UI size"
              value={settings.uiSize}
              options={uiSizeOptions}
              onSelect={(uiSize) => onChange({ ...settings, uiSize })}
            />
          </div>
        </div>

        {/* Modal Footer */}
        <footer className="px-6 py-4 bg-[var(--bg-canvas)] border-t border-[var(--border-seam)] flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs text-[var(--text-muted)]">
            Changes apply immediately
          </span>

          <button
            type="button"
            onClick={onClose}
            className="btn-secondary h-9 px-3.5 text-sm cursor-pointer"
          >
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}

import { useEffect } from "react";
import {
  RECORDING_RESOLUTIONS,
  THEME_MODES,
  UI_SIZES,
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
      className="grid gap-1 p-1 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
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
            className={`h-8 px-3 rounded-[4px] text-[12px] font-medium transition-colors cursor-pointer ${
              selected
                ? "bg-[var(--cta-bg)] text-[var(--cta-ink)] font-semibold"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-secondary-hover)]"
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
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
    >
      <div className="w-full max-w-md rounded-[8px] bg-[var(--bg-overlay)] border border-[var(--border-strong)] text-[var(--text-primary)] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <header className="h-12 px-5 bg-[var(--bg-overlay)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
          <h2
            id="settings-modal-title"
            className="text-[13px] font-semibold text-[var(--text-primary)]"
          >
            Settings
          </h2>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            title="Close (Esc)"
            className="h-7 w-7 rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--btn-secondary-hover)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <TriageIcon name="x" size={14} />
          </button>
        </header>

        {/* Settings Controls */}
        <div className="p-5 space-y-5">
          <div className="space-y-2">
            <div
              id="settings-resolution-label"
              className="text-[12px] font-medium text-[var(--text-primary)]"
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
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              1440p and 2160p recordings produce larger files.
            </p>
          </div>

          <div className="space-y-2">
            <div
              id="settings-theme-label"
              className="text-[12px] font-medium text-[var(--text-primary)]"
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
              className="text-[12px] font-medium text-[var(--text-primary)]"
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
        <footer className="px-5 py-3 bg-[var(--bg-overlay)] border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[var(--text-dim)]">
            Changes apply immediately
          </span>

          <button
            type="button"
            onClick={onClose}
            className="btn-secondary h-8 px-3 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Close
          </button>
        </footer>
      </div>
    </div>
  );
}

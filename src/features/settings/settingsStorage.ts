import type {
  AppSettings,
  BreakGuardMode,
  BreakGuardSensitivity,
  ChimeType,
  PhaseOverlayTrigger,
  PreCountdownSoundStyle,
} from "../../types";

const STORAGE_KEY = "intervalis_settings_v1";

/**
 * アプリ設定の既定値。
 * 既存ユーザーの localStorage に新設項目が存在しない場合も、loadSettings() で
 * 1 項目ずつフォールバックすることで後方互換性を維持する。
 */
export const DEFAULT_SETTINGS: AppSettings = {
  volume: 0.6,
  notificationsEnabled: true,
  soundEnabledGlobal: true,
  chimeType: "soft",
  lastSelectedPresetId: null,
  breakGuardMode: "strict",
  breakGuardSensitivity: "normal",
  preCountdownEnabled: true,
  preCountdownSoundEnabled: true,
  preCountdownSoundStyle: "accent",
  phaseOverlayEnabled: true,
  phaseOverlayTrigger: "both",
  phaseOverlayMultiMonitor: true,
  phaseOverlayAutoCloseSeconds: 90,
};

function isValidChimeType(value: unknown): value is ChimeType {
  return value === "soft" || value === "bright" || value === "gentle";
}

function isValidBreakGuardMode(value: unknown): value is BreakGuardMode {
  return value === "strict" || value === "warn" || value === "off";
}

function isValidBreakGuardSensitivity(
  value: unknown,
): value is BreakGuardSensitivity {
  return value === "high" || value === "normal" || value === "low";
}

function isValidPreCountdownSoundStyle(
  value: unknown,
): value is PreCountdownSoundStyle {
  return value === "accent" || value === "tick";
}

function isValidPhaseOverlayTrigger(
  value: unknown,
): value is PhaseOverlayTrigger {
  return (
    value === "both" ||
    value === "work_end_only" ||
    value === "break_end_only"
  );
}

/** 自動クローズ安全装置の選択可能秒数（60 / 90 / 120 秒）のみを許可し、異常値による固着を防ぐ */
function isValidAutoCloseSeconds(value: unknown): value is number {
  return value === 60 || value === 90 || value === 120;
}

export function loadSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;

    const volume =
      typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
        ? Math.min(1, Math.max(0, parsed.volume))
        : DEFAULT_SETTINGS.volume;

    return {
      volume,
      notificationsEnabled:
        typeof parsed.notificationsEnabled === "boolean"
          ? parsed.notificationsEnabled
          : DEFAULT_SETTINGS.notificationsEnabled,
      soundEnabledGlobal:
        typeof parsed.soundEnabledGlobal === "boolean"
          ? parsed.soundEnabledGlobal
          : DEFAULT_SETTINGS.soundEnabledGlobal,
      chimeType: isValidChimeType(parsed.chimeType)
        ? parsed.chimeType
        : DEFAULT_SETTINGS.chimeType,
      lastSelectedPresetId:
        typeof parsed.lastSelectedPresetId === "number" &&
        Number.isInteger(parsed.lastSelectedPresetId)
          ? parsed.lastSelectedPresetId
          : null,
      breakGuardMode: isValidBreakGuardMode(parsed.breakGuardMode)
        ? parsed.breakGuardMode
        : DEFAULT_SETTINGS.breakGuardMode,
      breakGuardSensitivity: isValidBreakGuardSensitivity(
        parsed.breakGuardSensitivity,
      )
        ? parsed.breakGuardSensitivity
        : DEFAULT_SETTINGS.breakGuardSensitivity,
      preCountdownEnabled:
        typeof parsed.preCountdownEnabled === "boolean"
          ? parsed.preCountdownEnabled
          : DEFAULT_SETTINGS.preCountdownEnabled,
      preCountdownSoundEnabled:
        typeof parsed.preCountdownSoundEnabled === "boolean"
          ? parsed.preCountdownSoundEnabled
          : DEFAULT_SETTINGS.preCountdownSoundEnabled,
      preCountdownSoundStyle: isValidPreCountdownSoundStyle(
        parsed.preCountdownSoundStyle,
      )
        ? parsed.preCountdownSoundStyle
        : DEFAULT_SETTINGS.preCountdownSoundStyle,
      phaseOverlayEnabled:
        typeof parsed.phaseOverlayEnabled === "boolean"
          ? parsed.phaseOverlayEnabled
          : DEFAULT_SETTINGS.phaseOverlayEnabled,
      phaseOverlayTrigger: isValidPhaseOverlayTrigger(
        parsed.phaseOverlayTrigger,
      )
        ? parsed.phaseOverlayTrigger
        : DEFAULT_SETTINGS.phaseOverlayTrigger,
      phaseOverlayMultiMonitor:
        typeof parsed.phaseOverlayMultiMonitor === "boolean"
          ? parsed.phaseOverlayMultiMonitor
          : DEFAULT_SETTINGS.phaseOverlayMultiMonitor,
      phaseOverlayAutoCloseSeconds: isValidAutoCloseSeconds(
        parsed.phaseOverlayAutoCloseSeconds,
      )
        ? parsed.phaseOverlayAutoCloseSeconds
        : DEFAULT_SETTINGS.phaseOverlayAutoCloseSeconds,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(next: AppSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

export function saveLastPresetId(presetId: number): AppSettings {
  const current = loadSettings();
  const updated: AppSettings = {
    ...current,
    lastSelectedPresetId: presetId,
  };
  saveSettings(updated);
  return updated;
}

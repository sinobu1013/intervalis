import type { AppSettings, ChimeType } from "../../types";

const STORAGE_KEY = "intervalis_settings_v1";

export const DEFAULT_SETTINGS: AppSettings = {
  volume: 0.6,
  notificationsEnabled: true,
  soundEnabledGlobal: true,
  chimeType: "soft",
  lastSelectedPresetId: null,
};

function isValidChimeType(value: unknown): value is ChimeType {
  return value === "soft" || value === "bright" || value === "gentle";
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

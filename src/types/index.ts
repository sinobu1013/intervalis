export type TimerMode = "work" | "break" | "long_break";

export type TimerStatus = "idle" | "running" | "paused";

export type SessionStatus = "completed" | "aborted";

export type ChimeType = "soft" | "bright" | "gentle";

export type BreakGuardMode = "strict" | "warn" | "off";

export type BreakGuardSensitivity = "high" | "normal" | "low";

export type AppTab = "timer" | "history" | "settings";

export type WindowMode = "normal" | "mini";

export interface Preset {
  id: number;
  name: string;
  work_minutes: number;
  break_minutes: number;
  long_break_minutes: number;
  cycles: number;
  auto_start: number; // 0: manual, 1: auto-start next phase
  sound_enabled: number; // 0: muted, 1: enabled
  is_default: number; // 0: normal, 1: default
  created_at: string;
  updated_at: string;
}

export interface PresetInput {
  name: string;
  work_minutes: number;
  break_minutes: number;
  long_break_minutes: number;
  cycles: number;
  auto_start: boolean;
  sound_enabled: boolean;
}

export interface Session {
  id: number;
  preset_id: number | null;
  preset_name_snapshot: string;
  mode: TimerMode;
  started_at: string;
  ended_at: string;
  planned_seconds: number;
  actual_seconds: number;
  status: SessionStatus;
  category_tag: string;
  memo: string;
  created_at: string;
}

export interface CreateSessionInput {
  preset_id: number | null;
  preset_name_snapshot: string;
  mode: TimerMode;
  started_at: string;
  ended_at: string;
  planned_seconds: number;
  actual_seconds: number;
  status: SessionStatus;
  category_tag?: string;
  memo?: string;
}

export interface DailySummary {
  totalWorkSeconds: number;
  completedWorkCount: number;
  totalBreakSeconds: number;
  completedSessionsCount: number;
}

export interface AppSettings {
  volume: number; // 0.0 - 1.0
  notificationsEnabled: boolean;
  soundEnabledGlobal: boolean;
  chimeType: ChimeType;
  lastSelectedPresetId: number | null;
  breakGuardMode: BreakGuardMode;
  breakGuardSensitivity: BreakGuardSensitivity;
}

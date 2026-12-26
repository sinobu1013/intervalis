export type TimerMode = "work" | "break" | "long_break";

export type TimerStatus = "idle" | "running" | "paused";

export type SessionStatus = "completed" | "aborted";

export type ChimeType = "soft" | "bright" | "gentle";

export type BreakGuardMode = "strict" | "warn" | "off";

export type BreakGuardSensitivity = "high" | "normal" | "low";

/** 全画面通知オーバーレイを表示するフェーズ終了トリガー設定 */
export type PhaseOverlayTrigger = "both" | "work_end_only" | "break_end_only";

/** 10秒前予告カウントダウン時の合成音スタイル */
export type PreCountdownSoundStyle = "accent" | "tick";

/** 全画面通知オーバーレイの表示種別（作業終了＝休憩開始 / 休憩終了＝作業再開） */
export type PhaseOverlayKind = "work_ended" | "break_ended";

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
  /** フェーズ終了 10 秒前の予告カウントダウンを有効化 */
  preCountdownEnabled: boolean;
  /** 10 秒前カウントダウン時に予告音を鳴らす */
  preCountdownSoundEnabled: boolean;
  /** 10 秒前カウントダウンの音スタイル（accent / tick） */
  preCountdownSoundStyle: PreCountdownSoundStyle;
  /** 時間到達時に全画面最前面の通知オーバーレイを表示 */
  phaseOverlayEnabled: boolean;
  /** 全画面通知オーバーレイを表示するタイミング（both / work_end_only / break_end_only） */
  phaseOverlayTrigger: PhaseOverlayTrigger;
  /** 接続中の全モニターにオーバーレイを表示（OFF ならプライマリモニターのみ） */
  phaseOverlayMultiMonitor: boolean;
  /** 操作がない場合に自動で閉じる安全装置の待機秒数（60 / 90 / 120） */
  phaseOverlayAutoCloseSeconds: number;
}

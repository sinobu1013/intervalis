import type { PhaseOverlayKind, TimerMode, TimerStatus } from "../../types";

/**
 * メインウィンドウとマルチウィンドウ（全画面通知オーバーレイ・10秒前予告小窓）間で
 * やり取りする Tauri イベント名およびペイロード型を集約定義する。
 */

/** メイン -> 全オーバーレイ：最新の表示状態スナップショットを配信 */
export const PHASE_OVERLAY_STATE_EVENT = "phase-overlay:state";

/** 各オーバーレイ -> メイン：サブウィンドウ初期化完了を通知し、即時の状態再送を要求 */
export const PHASE_OVERLAY_READY_EVENT = "phase-overlay:ready";

/** オーバーレイ -> メイン：クリック・Space/Enter・緊急脱出による終了要求 */
export const PHASE_OVERLAY_DISMISS_EVENT = "phase-overlay:dismiss";

/** Rust -> メイン：オーバーレイ群の破棄完了通知（Break Guard 抑止解除の確実なトリガー） */
export const PHASE_OVERLAY_CLOSED_EVENT = "phase-overlay:closed";

/** メイン -> 予告小窓：残り 10〜1 秒のカウントダウン状態を配信 */
export const PRE_COUNTDOWN_STATE_EVENT = "pre-countdown:state";

/** 予告小窓 -> メイン：小窓初期化完了を通知し、最新状態の再送を要求 */
export const PRE_COUNTDOWN_READY_EVENT = "pre-countdown:ready";

/** 予告小窓 -> メイン：「+5分延長」ボタン押下イベント */
export const PRE_COUNTDOWN_EXTEND_EVENT = "pre-countdown:extend";

/** 予告小窓 -> メイン：右上の「×」ボタンで小窓のみ閉じる要求 */
export const PRE_COUNTDOWN_DISMISS_EVENT = "pre-countdown:dismiss";

/** Rust -> メイン：予告小窓の破棄完了通知 */
export const PRE_COUNTDOWN_CLOSED_EVENT = "pre-countdown:closed";

export interface PhaseOverlayStatePayload {
  /** どのフェーズ終了に伴う通知幕か（作業終了＝休憩開始 / 休憩終了＝作業再開） */
  kind: PhaseOverlayKind;
  /** 設定画面からのテストプレビュー表示かどうか */
  isTest: boolean;
  /** 現在時刻のローカル表示文字列（HH:MM:SS） */
  currentTimeText: string;
  /** 次のフェーズ種別 */
  nextMode: TimerMode;
  /** 次フェーズの残り時間（自動開始 ON 時）または予定時間（待機時）ms */
  nextRemainingMs: number;
  /** 現在のタイマー実行状態 */
  timerStatus: TimerStatus;
  /** プリセット名 */
  presetName: string;
  /** 現在のサイクル番号 */
  currentCycle: number;
  /** 総サイクル数 */
  totalCycles: number;
  /** 操作がない場合に自動クローズするまでの残り秒数 */
  autoCloseRemainingSec: number;
  /** 出現直後 1.0 秒の誤クリック防止ガード中かどうか */
  dismissGuardActive: boolean;
}

export interface PhaseOverlayReadyPayload {
  monitorIndex: number;
}

export interface PhaseOverlayDismissPayload {
  /** 緊急脱出（Ctrl+Shift+Alt+E / Esc 5回連打）など 1 秒ガードを無視して閉じる場合 true */
  force: boolean;
}

export interface PreCountdownStatePayload {
  /** 残り秒数（1..10） */
  remainingSeconds: number;
  /** 現在実行中のフェーズ */
  currentMode: TimerMode;
  /** 次に遷移予定のフェーズ */
  nextMode: TimerMode;
  /** 作業中かつ実行中で「+5分延長」が可能か */
  canExtend: boolean;
  /** プリセット名 */
  presetName: string;
}

export interface PreCountdownExtendPayload {
  /** 延長する秒数（既定 300 秒 = +5 分） */
  addSeconds: number;
}

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppSettings,
  BreakGuardMode,
  BreakGuardSensitivity,
  Preset,
} from "../../types";
import { notifyBreakGuard } from "./notification";
import { playChime } from "./sound";
import type { TimerController } from "./useTimer";

/**
 * 検知感度ごとのリーキーバケット上限閾値（S_max）。
 * 1秒あたり操作検知で +1、無操作で -2 するため、連続操作時のおおよその検知秒数に一致する。
 */
export const BREAK_GUARD_THRESHOLDS: Record<BreakGuardSensitivity, number> = {
  high: 6,
  normal: 10,
  low: 16,
};

/** Rust 側 `break_guard.rs` が配信する Tauri イベント名 */
export const BREAK_GUARD_EVENT_NAME = "break-guard:idle-sample";

/** 通常の休憩監視中（running）のポーリング間隔（ms） */
export const NORMAL_POLL_INTERVAL_MS = 1000;

/**
 * 厳格モードによる自動一時停止中（pausedByBreakGuard）のポーリング間隔（ms）。
 * 250ms（毎秒4回）へ高速化することで、5秒無操作達成時の自動再開ラグを体感ゼロに抑え、
 * 自動再開ライブカウントダウンおよび進捗バーを滑らかに更新する。
 */
export const AUTO_PAUSE_POLL_INTERVAL_MS = 250;

/** 休憩開始直後の猶予期間（秒）。作業終了直後のウィンドウ切替や保存操作の余韻を誤検知しないため */
export const GRACE_PERIOD_SECONDS = 10;

/**
 * スヌーズ解除（「検知を再開する」）直後の短い再猶予期間（ms）。
 * ボタンをクリックした直後の `idle_ms` が `ACTIVE_IDLE_THRESHOLD_MS`（2000ms）を確実に超えるよう
 * 余裕を持たせた 3000ms とし、解除操作そのものがスコア加算される誤反応を防ぐ。
 */
export const UNSNOOZE_GRACE_MS = 3000;

/** 「直前にPC操作あり」とみなす無操作時間の上限（ms） */
export const ACTIVE_IDLE_THRESHOLD_MS = 2000;

/** 厳格モード自動一時停止から自動再開するまでの連続無操作時間（ms） */
export const AUTO_RESUME_IDLE_THRESHOLD_MS = 5000;

/** 警告のみモードで通知・警告音を再送する際のクールダウン（ms） */
export const WARN_NOTIFICATION_COOLDOWN_MS = 30_000;

/**
 * 250ms -> 1000ms 切替直後に IPC キューに残っていた遅延サンプルが到達しても、
 * リーキーバケットが 1 秒未満で二重更新されないようにする最小間隔ガード（ms）。
 * 通常の 1000ms サンプルは OS タイマージッタを含めても 500ms 以上離れるため影響しない。
 */
const MIN_SCORE_TICK_GAP_MS = 500;

/** Rust 側 `BreakGuardIdleSample` に対応するイベントペイロード型 */
interface BreakGuardIdleSample {
  idle_ms: number;
  sampled_at_ms: number;
}

interface UseBreakGuardOptions {
  timer: TimerController;
  activePreset: Preset | null;
  settings: AppSettings;
  /** 全画面通知オーバーレイが表示中かどうか（表示中は監視を一時抑止し、閉鎖直後に 3 秒再猶予を挟む） */
  isPhaseOverlayOpen?: boolean;
}

export interface BreakGuardController {
  mode: BreakGuardMode;
  isAutoPaused: boolean;
  isWarning: boolean;
  isSnoozed: boolean;
  /** 開始 10 秒猶予、またはスヌーズ解除直後の 3 秒再猶予中かどうか */
  isInGracePeriod: boolean;
  activityScore: number;
  threshold: number;
  /** 厳格モード自動一時停止中のみ `max(0, 5000 - idleMs)` をリアルタイム保持。それ以外は `0` */
  autoResumeRemainingMs: number;
  snoozeCurrentBreak: () => void;
  unsnoozeCurrentBreak: () => void;
  toggleSnoozeCurrentBreak: () => void;
}

export function useBreakGuard({
  timer,
  activePreset,
  settings,
  isPhaseOverlayOpen = false,
}: UseBreakGuardOptions): BreakGuardController {
  const [activityScore, setActivityScore] = useState<number>(0);
  const [isWarning, setIsWarning] = useState<boolean>(false);
  const [isSnoozed, setIsSnoozed] = useState<boolean>(false);
  const [autoResumeRemainingMs, setAutoResumeRemainingMs] = useState<number>(0);
  const [isUnsnoozeGraceActive, setIsUnsnoozeGraceActive] =
    useState<boolean>(false);

  // マウント時 1 回のみ登録するイベントリスナーから常に最新状態へアクセスするための Ref 群
  const activityScoreRef = useRef<number>(0);
  const isWarningRef = useRef<boolean>(false);
  const isSnoozedRef = useRef<boolean>(false);
  const lastWarnNotifiedAtRef = useRef<number | null>(null);
  const prevPausedByBreakGuardRef = useRef<boolean>(false);

  // `pauseByBreakGuard()` 呼び出し直後から React 再レンダリング完了までの間に
  // 追加イベントが到着しても二重一時停止・二重通知を起こさないための同期フラグ
  const isAutoPausedRef = useRef<boolean>(false);

  // スヌーズ解除直後の 3 秒再猶予期限と、期限切れ時に UI 状態へ反映するタイマーハンドル
  const unsnoozeGraceUntilRef = useRef<number | null>(null);
  const unsnoozeGraceTimerRef = useRef<number | null>(null);

  // 単調増加時刻（performance.now）で直近のスコア更新時刻を記録し、切替時の二重加算を防ぐ
  const lastScoreTickMonoRef = useRef<number | null>(null);

  // Rust 監視スレッドが現在 ON であるかを追跡し、不要な stop IPC 呼び出しを抑制する
  const monitorActiveRef = useRef<boolean>(false);

  const timerRef = useRef<TimerController>(timer);
  const activePresetRef = useRef<Preset | null>(activePreset);
  const settingsRef = useRef<AppSettings>(settings);
  const isPhaseOverlayOpenRef = useRef<boolean>(isPhaseOverlayOpen);
  const prevPhaseOverlayOpenRef = useRef<boolean>(isPhaseOverlayOpen);

  timerRef.current = timer;
  activePresetRef.current = activePreset;
  settingsRef.current = settings;
  isPhaseOverlayOpenRef.current = isPhaseOverlayOpen;

  const isBreakPhase = timer.mode === "break" || timer.mode === "long_break";
  const isAutoPaused = timer.status === "paused" && timer.pausedByBreakGuard;
  const threshold = BREAK_GUARD_THRESHOLDS[settings.breakGuardSensitivity];

  // React 状態としての自動一時停止フラグを Ref に同期（通常レンダー中の楽観的フラグ上書きを避けるため effect で同期）
  useEffect(() => {
    isAutoPausedRef.current = isAutoPaused;
  }, [isAutoPaused]);

  const clearUnsnoozeGrace = useCallback(() => {
    if (unsnoozeGraceTimerRef.current !== null) {
      window.clearTimeout(unsnoozeGraceTimerRef.current);
      unsnoozeGraceTimerRef.current = null;
    }
    unsnoozeGraceUntilRef.current = null;
    setIsUnsnoozeGraceActive(false);
  }, []);

  /**
   * スヌーズ解除直後や全画面通知オーバーレイ閉鎖直後に 3 秒間の短い再猶予（`UNSNOOZE_GRACE_MS`）を付与する。
   * 閉じるためのクリック操作そのものが Break Guard のスコア加算に誤反応するのを防ぎ、
   * 3 秒経過後に自然な形で監視へバトンタッチする。
   */
  const startShortReGrace = useCallback(() => {
    clearUnsnoozeGrace();
    unsnoozeGraceUntilRef.current = Date.now() + UNSNOOZE_GRACE_MS;
    setIsUnsnoozeGraceActive(true);
    unsnoozeGraceTimerRef.current = window.setTimeout(() => {
      unsnoozeGraceTimerRef.current = null;
      unsnoozeGraceUntilRef.current = null;
      setIsUnsnoozeGraceActive(false);
    }, UNSNOOZE_GRACE_MS);
  }, [clearUnsnoozeGrace]);

  const triggerAlert = useCallback((kind: "strict" | "warn") => {
    const currentSettings = settingsRef.current;
    const preset = activePresetRef.current;

    if (
      currentSettings.soundEnabledGlobal &&
      Boolean(preset?.sound_enabled ?? true)
    ) {
      playChime("break_guard_alert", {
        volume: currentSettings.volume,
        chimeType: currentSettings.chimeType,
      });
    }

    if (currentSettings.notificationsEnabled) {
      void notifyBreakGuard(kind);
    }
  }, []);

  // フェーズ境界（phaseSessionId の変化）ごとにスヌーズ・スコア・警告・再猶予・クールダウンを初期化
  useEffect(() => {
    clearUnsnoozeGrace();
    isSnoozedRef.current = false;
    setIsSnoozed(false);
    isWarningRef.current = false;
    setIsWarning(false);
    activityScoreRef.current = 0;
    setActivityScore(0);
    setAutoResumeRemainingMs(0);
    lastWarnNotifiedAtRef.current = null;
    lastScoreTickMonoRef.current = null;
  }, [timer.phaseSessionId, clearUnsnoozeGrace]);

  // タイマー状態・手動一時停止・設定変更（モード／感度）とガード内部状態を整合させる
  useEffect(() => {
    // 厳格モード自動一時停止中に設定変更・スヌーズ・非休憩化が起きた場合、停止固着を防ぐため即時再開する
    if (
      timer.pausedByBreakGuard &&
      (settings.breakGuardMode !== "strict" || isSnoozed || !isBreakPhase)
    ) {
      isAutoPausedRef.current = false;
      setAutoResumeRemainingMs(0);
      timerRef.current.resumeFromBreakGuard();
    }

    // 自動一時停止から復帰（自動再開または手動再開）した直後はスコアを 0 へ戻し即座の再停止を防ぐ
    if (prevPausedByBreakGuardRef.current && !timer.pausedByBreakGuard) {
      activityScoreRef.current = 0;
      setActivityScore(0);
      setAutoResumeRemainingMs(0);
      lastScoreTickMonoRef.current = performance.now();
    }
    prevPausedByBreakGuardRef.current = timer.pausedByBreakGuard;

    // 全画面通知オーバーレイ表示中 -> 閉鎖（true -> false）の遷移を検知したら、
    // オーバーレイを閉じたクリック操作で誤反応しないよう 3 秒間の再猶予を挟んで監視へバトンタッチする
    if (prevPhaseOverlayOpenRef.current && !isPhaseOverlayOpen) {
      activityScoreRef.current = 0;
      setActivityScore(0);
      lastScoreTickMonoRef.current = null;
      if (isBreakPhase && settings.breakGuardMode !== "off" && !isSnoozed) {
        startShortReGrace();
      }
    }
    prevPhaseOverlayOpenRef.current = isPhaseOverlayOpen;

    const isManualPause = timer.status === "paused" && !timer.pausedByBreakGuard;
    if (
      isPhaseOverlayOpen ||
      !isBreakPhase ||
      timer.status === "idle" ||
      isManualPause ||
      settings.breakGuardMode === "off" ||
      isSnoozed
    ) {
      activityScoreRef.current = 0;
      setActivityScore(0);
      isWarningRef.current = false;
      setIsWarning(false);
      setAutoResumeRemainingMs(0);
      lastScoreTickMonoRef.current = null;
    }

    if (settings.breakGuardMode !== "warn" && isWarningRef.current) {
      isWarningRef.current = false;
      setIsWarning(false);
    }

    // 休憩中に検知感度を高い方へ変更した場合、予兆ゲージが 100% を超えないよう現在スコアを上限クランプする
    if (activityScoreRef.current > threshold) {
      activityScoreRef.current = threshold;
      setActivityScore(threshold);
    }
  }, [
    isPhaseOverlayOpen,
    isBreakPhase,
    timer.status,
    timer.pausedByBreakGuard,
    settings.breakGuardMode,
    threshold,
    isSnoozed,
    startShortReGrace,
  ]);

  // Rust バックグラウンド監視スレッドからの `break-guard:idle-sample` イベントをマウント時 1 回のみ購読する。
  // 依存配列を極小化することで、1000ms <-> 250ms 切替やスヌーズ操作のたびにリスナー再登録・競合が起きるのを防ぐ。
  useEffect(() => {
    if (!isTauri()) return;

    let disposed = false;
    let unlisten: (() => void) | null = null;

    const setupListener = async () => {
      try {
        const stopListening = await listen<BreakGuardIdleSample>(
          BREAK_GUARD_EVENT_NAME,
          ({ payload }) => {
            if (disposed || isPhaseOverlayOpenRef.current) return;

            const t = timerRef.current;
            const s = settingsRef.current;
            const isStillBreak = t.mode === "break" || t.mode === "long_break";
            if (
              !isStillBreak ||
              s.breakGuardMode === "off" ||
              isSnoozedRef.current
            ) {
              return;
            }

            const idleMs = Math.max(0, payload.idle_ms);

            // Stage 3: 厳格モードによる自動一時停止中（250ms 間隔でライブカウントダウン＆自動再開を判定）
            if (
              (t.status === "paused" && t.pausedByBreakGuard) ||
              isAutoPausedRef.current
            ) {
              if (s.breakGuardMode !== "strict") {
                isAutoPausedRef.current = false;
                activityScoreRef.current = 0;
                setActivityScore(0);
                setAutoResumeRemainingMs(0);
                t.resumeFromBreakGuard();
                return;
              }

              if (idleMs >= AUTO_RESUME_IDLE_THRESHOLD_MS) {
                isAutoPausedRef.current = false;
                activityScoreRef.current = 0;
                setActivityScore(0);
                setAutoResumeRemainingMs(0);
                lastScoreTickMonoRef.current = performance.now();
                t.resumeFromBreakGuard();
              } else {
                setAutoResumeRemainingMs(
                  Math.max(0, AUTO_RESUME_IDLE_THRESHOLD_MS - idleMs),
                );
              }
              return;
            }

            // 手動一時停止中や待機中（idle）に到着した遅延イベントは無視する
            if (t.status !== "running") return;

            // Stage 1: 開始 10 秒猶予、またはスヌーズ解除直後の 3 秒再猶予中はスコア加算を行わない
            const inStartGrace = t.elapsedActiveSeconds < GRACE_PERIOD_SECONDS;
            const inUnsnoozeGrace =
              unsnoozeGraceUntilRef.current !== null &&
              Date.now() < unsnoozeGraceUntilRef.current;
            if (inStartGrace || inUnsnoozeGrace) {
              return;
            }

            // 250ms -> 1000ms 切替直後の遅延到達サンプルで 1 秒未満の二重加算が起きないようガードする
            const nowMono = performance.now();
            if (
              lastScoreTickMonoRef.current !== null &&
              nowMono - lastScoreTickMonoRef.current < MIN_SCORE_TICK_GAP_MS
            ) {
              return;
            }
            lastScoreTickMonoRef.current = nowMono;

            // Stage 2: リーキーバケット方式によるスコア更新（操作あり +1 / 操作なし -2）
            const currentThreshold =
              BREAK_GUARD_THRESHOLDS[s.breakGuardSensitivity];
            const nextScore =
              idleMs < ACTIVE_IDLE_THRESHOLD_MS
                ? Math.min(currentThreshold, activityScoreRef.current + 1)
                : Math.max(0, activityScoreRef.current - 2);

            activityScoreRef.current = nextScore;
            setActivityScore(nextScore);

            if (s.breakGuardMode === "strict") {
              if (nextScore >= currentThreshold) {
                isAutoPausedRef.current = true;
                // 初回の 250ms サンプル到着前に「0秒」が一瞬表示されないよう、現在サンプルから初期残秒を即時反映する
                setAutoResumeRemainingMs(
                  Math.max(0, AUTO_RESUME_IDLE_THRESHOLD_MS - idleMs),
                );
                t.pauseByBreakGuard();
                triggerAlert("strict");
              }
            } else if (s.breakGuardMode === "warn") {
              if (nextScore >= currentThreshold) {
                if (!isWarningRef.current) {
                  isWarningRef.current = true;
                  setIsWarning(true);
                }
                const now = Date.now();
                if (
                  idleMs < ACTIVE_IDLE_THRESHOLD_MS &&
                  (lastWarnNotifiedAtRef.current === null ||
                    now - lastWarnNotifiedAtRef.current >=
                      WARN_NOTIFICATION_COOLDOWN_MS)
                ) {
                  lastWarnNotifiedAtRef.current = now;
                  triggerAlert("warn");
                }
              } else if (
                isWarningRef.current &&
                (idleMs >= AUTO_RESUME_IDLE_THRESHOLD_MS || nextScore === 0)
              ) {
                activityScoreRef.current = 0;
                setActivityScore(0);
                isWarningRef.current = false;
                setIsWarning(false);
              }
            }
          },
        );

        if (disposed) {
          stopListening();
        } else {
          unlisten = stopListening;
        }
      } catch (err) {
        console.warn("Break guard event subscription failed:", err);
      }
    };

    void setupListener();

    return () => {
      disposed = true;
      unlisten?.();
      clearUnsnoozeGrace();
      if (monitorActiveRef.current) {
        monitorActiveRef.current = false;
        void invoke("stop_break_guard_monitor").catch(() => {
          // アンマウント時の停止失敗は握りつぶす
        });
      }
    };
  }, [triggerAlert, clearUnsnoozeGrace]);

  // 現在の状態から必要な Rust バックグラウンド監視間隔を決定する（不要時は null で CPU 0% 待機）
  const isMonitoredStatus =
    timer.status === "running" ||
    (timer.status === "paused" && timer.pausedByBreakGuard);
  const shouldMonitor =
    isTauri() &&
    !isPhaseOverlayOpen &&
    isBreakPhase &&
    settings.breakGuardMode !== "off" &&
    !isSnoozed &&
    isMonitoredStatus;

  const desiredPollIntervalMs: number | null = shouldMonitor
    ? isAutoPaused && settings.breakGuardMode === "strict"
      ? AUTO_PAUSE_POLL_INTERVAL_MS
      : NORMAL_POLL_INTERVAL_MS
    : null;

  // Rust 監視スレッドの開始・間隔更新・停止を単一 effect で制御する。
  // 1000ms <-> 250ms 変更時は stop を挟まず start_break_guard_monitor を直接呼ぶことでシームレスに間隔を更新する。
  useEffect(() => {
    if (!isTauri()) return;

    if (desiredPollIntervalMs === null) {
      if (monitorActiveRef.current) {
        monitorActiveRef.current = false;
        void invoke("stop_break_guard_monitor").catch((err) => {
          console.warn("Failed to stop break guard monitor:", err);
        });
      }
      return;
    }

    monitorActiveRef.current = true;
    // Tauri v2 の既定規約により Rust 側 `interval_ms` 引数は camelCase `intervalMs` で渡す
    void invoke("start_break_guard_monitor", {
      intervalMs: desiredPollIntervalMs,
    }).catch((err) => {
      console.warn("Failed to start break guard monitor:", err);
    });
  }, [desiredPollIntervalMs]);

  const snoozeCurrentBreak = useCallback(() => {
    clearUnsnoozeGrace();
    isSnoozedRef.current = true;
    setIsSnoozed(true);
    isWarningRef.current = false;
    setIsWarning(false);
    activityScoreRef.current = 0;
    setActivityScore(0);
    setAutoResumeRemainingMs(0);
    lastScoreTickMonoRef.current = null;

    if (timerRef.current.pausedByBreakGuard || isAutoPausedRef.current) {
      isAutoPausedRef.current = false;
      timerRef.current.resumeFromBreakGuard();
    }
  }, [clearUnsnoozeGrace]);

  const unsnoozeCurrentBreak = useCallback(() => {
    if (!isSnoozedRef.current) return;

    clearUnsnoozeGrace();
    isSnoozedRef.current = false;
    setIsSnoozed(false);
    isWarningRef.current = false;
    setIsWarning(false);
    activityScoreRef.current = 0;
    setActivityScore(0);
    setAutoResumeRemainingMs(0);
    lastWarnNotifiedAtRef.current = null;
    lastScoreTickMonoRef.current = null;

    // 「検知を再開する」ボタンをクリックした操作自体が直後にスコア加算されないよう 3 秒間の再猶予を設定
    startShortReGrace();
  }, [clearUnsnoozeGrace, startShortReGrace]);

  const toggleSnoozeCurrentBreak = useCallback(() => {
    if (isSnoozedRef.current) {
      unsnoozeCurrentBreak();
    } else {
      snoozeCurrentBreak();
    }
  }, [snoozeCurrentBreak, unsnoozeCurrentBreak]);

  const isInGracePeriod =
    isBreakPhase &&
    settings.breakGuardMode !== "off" &&
    !isSnoozed &&
    timer.status === "running" &&
    (timer.elapsedActiveSeconds < GRACE_PERIOD_SECONDS || isUnsnoozeGraceActive);

  return {
    mode: settings.breakGuardMode,
    isAutoPaused,
    isWarning,
    isSnoozed,
    isInGracePeriod,
    activityScore,
    threshold,
    autoResumeRemainingMs,
    snoozeCurrentBreak,
    unsnoozeCurrentBreak,
    toggleSnoozeCurrentBreak,
  };
}

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { formatTimeHHMMSS } from "../../lib/datetime";
import type {
  AppSettings,
  PhaseOverlayKind,
  PhaseOverlayTrigger,
  Preset,
  TimerMode,
} from "../../types";
import {
  PHASE_OVERLAY_CLOSED_EVENT,
  PHASE_OVERLAY_DISMISS_EVENT,
  PHASE_OVERLAY_READY_EVENT,
  PHASE_OVERLAY_STATE_EVENT,
  PRE_COUNTDOWN_CLOSED_EVENT,
  PRE_COUNTDOWN_DISMISS_EVENT,
  PRE_COUNTDOWN_EXTEND_EVENT,
  PRE_COUNTDOWN_READY_EVENT,
  PRE_COUNTDOWN_STATE_EVENT,
  type PhaseOverlayDismissPayload,
  type PhaseOverlayStatePayload,
  type PreCountdownExtendPayload,
  type PreCountdownStatePayload,
} from "../overlay/overlayEvents";
import { notifyPreCountdown } from "./notification";
import { playChime } from "./sound";
import { getNextPhase, type TimerController } from "./useTimer";

/** 10 秒前予告カウントダウンを発火させる残り時間の上限（ms） */
const PRE_COUNTDOWN_THRESHOLD_MS = 10_000;

/** オーバーレイ出現直後の誤クリック・誤キー防止ガード時間（ms） */
const DISMISS_GUARD_MS = 1000;

/** オーバーレイ表示中の状態同期・自動クローズ監視間隔（ms） */
const OVERLAY_SYNC_INTERVAL_MS = 500;

/** 設定画面テスト表示時の自動クローズ秒数（本番の 60〜120 秒より短くして体験しやすくする） */
const TEST_OVERLAY_AUTO_CLOSE_SECONDS = 15;

/** 作業中の +5 分延長ショートカット加算秒数 */
const EXTEND_WORK_SECONDS = 300;

interface UsePhaseOverlayControllerOptions {
  timer: TimerController;
  activePreset: Preset | null;
  settings: AppSettings;
}

export interface PhaseOverlayController {
  /** 全画面通知オーバーレイが現在表示中かどうか（Break Guard 抑止連携に使用） */
  isPhaseOverlayOpen: boolean;
  /** 10 秒前予告カウントダウンが現在アクティブかどうか */
  isPreCountdownActive: boolean;
  /** 10 秒前予告の残り秒数（非アクティブ時は null、アクティブ時は 1..10） */
  preCountdownSeconds: number | null;
  /** 実行中の作業フェーズを +5 分延長するショートカット */
  extendWorkByFiveMinutes: () => void;
  /** 設定画面から全画面通知オーバーレイを安全にテスト表示する（タイマー・SQLite に影響なし） */
  openTestPhaseOverlay: (kind: PhaseOverlayKind) => Promise<boolean>;
  /** 稼働中の全画面通知オーバーレイを全モニター一括で強制終了する */
  forceClosePhaseOverlays: () => Promise<void>;
}

interface ActiveOverlaySession {
  kind: PhaseOverlayKind;
  isTest: boolean;
  openedAtMs: number;
  autoCloseTotalSec: number;
  autoCloseRemainingSec: number;
  dismissGuardActive: boolean;
  testNextMode: TimerMode;
  testNextRemainingMs: number;
  testPresetName: string;
  testCurrentCycle: number;
  testTotalCycles: number;
}

interface PreCountdownRunState {
  active: boolean;
  phaseSessionId: number;
  lastPlayedSec: number | null;
  toastDismissedByUser: boolean;
  toastOpened: boolean;
}

/** 完了したフェーズ種別がユーザーの `phaseOverlayTrigger` 設定に一致するか判定する */
function shouldTriggerPhaseOverlay(
  completedMode: TimerMode,
  trigger: PhaseOverlayTrigger,
): boolean {
  if (trigger === "both") return true;
  if (trigger === "work_end_only") return completedMode === "work";
  return completedMode === "break" || completedMode === "long_break";
}

/**
 * 10 秒前予告カウントダウン（音声＋非奪取小窓＋+5分延長）と
 * マルチモニター対応・全画面通知オーバーレイ（通知幕）を一元制御するコントローラ。
 *
 * `App.tsx` のルートにリフトアップすることで、タブ切替や最前面ミニモード移行中でも
 * 予告音・小窓・オーバーレイのライフサイクルが途切れないようにしている。
 */
export function usePhaseOverlayController({
  timer,
  activePreset,
  settings,
}: UsePhaseOverlayControllerOptions): PhaseOverlayController {
  const [isPhaseOverlayOpen, setIsPhaseOverlayOpen] = useState<boolean>(false);

  const timerRef = useRef<TimerController>(timer);
  const activePresetRef = useRef<Preset | null>(activePreset);
  const settingsRef = useRef<AppSettings>(settings);

  timerRef.current = timer;
  activePresetRef.current = activePreset;
  settingsRef.current = settings;

  const overlaySessionRef = useRef<ActiveOverlaySession | null>(null);
  const dismissGuardTimerRef = useRef<number | null>(null);
  const overlaySyncIntervalRef = useRef<number | null>(null);
  const lastHandledCompletionSeqRef = useRef<number>(
    timer.lastCompletion?.completionSeq ?? 0,
  );

  const preCountdownRunRef = useRef<PreCountdownRunState>({
    active: false,
    phaseSessionId: timer.phaseSessionId,
    lastPlayedSec: null,
    toastDismissedByUser: false,
    toastOpened: false,
  });

  const clearOverlayTimers = useCallback(() => {
    if (dismissGuardTimerRef.current !== null) {
      window.clearTimeout(dismissGuardTimerRef.current);
      dismissGuardTimerRef.current = null;
    }
    if (overlaySyncIntervalRef.current !== null) {
      window.clearInterval(overlaySyncIntervalRef.current);
      overlaySyncIntervalRef.current = null;
    }
  }, []);

  /** 現在のオーバーレイセッションから全モニター配信用スナップショットを構築する */
  const buildOverlayStatePayload = useCallback((): PhaseOverlayStatePayload | null => {
    const session = overlaySessionRef.current;
    if (!session) return null;

    const now = new Date();
    const elapsedSec = Math.max(0, Math.floor((now.getTime() - session.openedAtMs) / 1000));
    const autoCloseRemainingSec = Math.max(0, session.autoCloseTotalSec - elapsedSec);
    session.autoCloseRemainingSec = autoCloseRemainingSec;

    if (session.isTest) {
      return {
        kind: session.kind,
        isTest: true,
        currentTimeText: formatTimeHHMMSS(now),
        nextMode: session.testNextMode,
        nextRemainingMs: session.testNextRemainingMs,
        timerStatus: "idle",
        presetName: session.testPresetName,
        currentCycle: session.testCurrentCycle,
        totalCycles: session.testTotalCycles,
        autoCloseRemainingSec,
        dismissGuardActive: session.dismissGuardActive,
      };
    }

    const t = timerRef.current;
    const preset = activePresetRef.current;
    return {
      kind: session.kind,
      isTest: false,
      currentTimeText: formatTimeHHMMSS(now),
      nextMode: t.mode,
      nextRemainingMs: t.remainingMs,
      timerStatus: t.status,
      presetName: preset?.name ?? "Intervalis",
      currentCycle: t.currentCycle,
      totalCycles: t.totalCycles,
      autoCloseRemainingSec,
      dismissGuardActive: session.dismissGuardActive,
    };
  }, []);

  const broadcastOverlayState = useCallback(() => {
    if (!isTauri()) return;
    const payload = buildOverlayStatePayload();
    if (!payload) return;
    void emit(PHASE_OVERLAY_STATE_EVENT, payload).catch(() => {
      // ウィンドウ破棄直後の配信失敗は無視する
    });
  }, [buildOverlayStatePayload]);

  /** 現在の 10 秒前予告スナップショットを構築する */
  const buildPreCountdownPayload = useCallback((): PreCountdownStatePayload | null => {
    const t = timerRef.current;
    const s = settingsRef.current;
    if (
      !s.preCountdownEnabled ||
      t.status !== "running" ||
      t.remainingMs <= 0 ||
      t.remainingMs > PRE_COUNTDOWN_THRESHOLD_MS
    ) {
      return null;
    }

    const remainingSeconds = Math.min(10, Math.max(1, Math.ceil(t.remainingMs / 1000)));
    const next = getNextPhase(t.mode, t.currentCycle, t.totalCycles);

    return {
      remainingSeconds,
      currentMode: t.mode,
      nextMode: next.mode,
      canExtend: t.mode === "work" && t.status === "running",
      presetName: activePresetRef.current?.name ?? "Intervalis",
    };
  }, []);

  const emitPreCountdownState = useCallback(() => {
    if (!isTauri()) return;
    const payload = buildPreCountdownPayload();
    if (!payload) return;
    void emitTo("pre-countdown-toast", PRE_COUNTDOWN_STATE_EVENT, payload).catch(
      () => {
        // 小窓クローズ直後の配信失敗は無視する
      },
    );
  }, [buildPreCountdownPayload]);

  const closePreCountdownToast = useCallback(() => {
    preCountdownRunRef.current.toastOpened = false;
    if (!isTauri()) return;
    void invoke("close_pre_countdown_toast").catch(() => {
      // 既に閉じられている場合は無視する
    });
  }, []);

  /**
   * 稼働中の全モニターの通知オーバーレイを確実に一括終了する。
   * 緊急脱出ではセッション状態が不整合でも Rust 側 `close_phase_overlays` を必ず呼ぶ。
   */
  const forceClosePhaseOverlays = useCallback(async () => {
    clearOverlayTimers();
    overlaySessionRef.current = null;
    setIsPhaseOverlayOpen(false);

    if (!isTauri()) return;
    try {
      await invoke("close_phase_overlays");
    } catch (err) {
      console.warn("Failed to close phase overlays:", err);
    }
  }, [clearOverlayTimers]);

  /**
   * 全画面通知オーバーレイを起動し、出現後 1.0 秒の誤クリック防止ガードと
   * 自動クローズ安全装置のカウントダウンを開始する。
   */
  const openOverlaySession = useCallback(
    async (kind: PhaseOverlayKind, isTest: boolean): Promise<boolean> => {
      if (!isTauri()) return false;

      const s = settingsRef.current;
      const t = timerRef.current;
      const preset = activePresetRef.current;

      // 通知幕の前面に予告小窓が残らないよう先に破棄しておく
      if (preCountdownRunRef.current.toastOpened) {
        closePreCountdownToast();
      }

      clearOverlayTimers();

      const autoCloseTotalSec = isTest
        ? TEST_OVERLAY_AUTO_CLOSE_SECONDS
        : s.phaseOverlayAutoCloseSeconds;

      const testNextMode: TimerMode = kind === "work_ended" ? "break" : "work";
      const testNextRemainingMs =
        kind === "work_ended"
          ? (preset?.break_minutes ?? 5) * 60_000
          : (preset?.work_minutes ?? 25) * 60_000;

      // 先に Break Guard を抑止できるよう、Rust コマンド起動前に表示中フラグを立てる
      setIsPhaseOverlayOpen(true);

      try {
        await invoke<number>("open_phase_overlays", {
          allMonitors: s.phaseOverlayMultiMonitor,
          kind,
          isTest,
        });
      } catch (err) {
        console.warn("Failed to open phase overlays:", err);
        overlaySessionRef.current = null;
        setIsPhaseOverlayOpen(false);
        return false;
      }

      // ウィンドウが実際に show() された直後を基準時刻とし、丸 1.0 秒の誤クリック防止ガードを保証する
      const openedAtMs = Date.now();
      overlaySessionRef.current = {
        kind,
        isTest,
        openedAtMs,
        autoCloseTotalSec,
        autoCloseRemainingSec: autoCloseTotalSec,
        dismissGuardActive: true,
        testNextMode,
        testNextRemainingMs,
        testPresetName: preset?.name ?? "ポモドーロ標準",
        testCurrentCycle: t.currentCycle,
        testTotalCycles: t.totalCycles,
      };

      broadcastOverlayState();

      dismissGuardTimerRef.current = window.setTimeout(() => {
        dismissGuardTimerRef.current = null;
        if (overlaySessionRef.current) {
          overlaySessionRef.current.dismissGuardActive = false;
          broadcastOverlayState();
        }
      }, DISMISS_GUARD_MS);

      overlaySyncIntervalRef.current = window.setInterval(() => {
        const session = overlaySessionRef.current;
        if (!session) {
          clearOverlayTimers();
          return;
        }

        const payload = buildOverlayStatePayload();
        if (!payload) return;

        if (payload.autoCloseRemainingSec <= 0) {
          void forceClosePhaseOverlays();
          return;
        }

        void emit(PHASE_OVERLAY_STATE_EVENT, payload).catch(() => {
          // 配信失敗は無視
        });
      }, OVERLAY_SYNC_INTERVAL_MS);

      return true;
    },
    [
      broadcastOverlayState,
      buildOverlayStatePayload,
      clearOverlayTimers,
      closePreCountdownToast,
      forceClosePhaseOverlays,
    ],
  );

  /** 設定画面からのテスト表示（設定 OFF でも体験可能・タイマーおよび SQLite に一切影響しない） */
  const openTestPhaseOverlay = useCallback(
    async (kind: PhaseOverlayKind): Promise<boolean> => {
      return openOverlaySession(kind, true);
    },
    [openOverlaySession],
  );

  /** 作業中フェーズの +5 分延長ショートカット（通常画面・ミニ画面・予告小窓から共通利用） */
  const extendWorkByFiveMinutes = useCallback(() => {
    const extended = timerRef.current.extendCurrentPhase(EXTEND_WORK_SECONDS);
    if (extended) {
      preCountdownRunRef.current = {
        active: false,
        phaseSessionId: timerRef.current.phaseSessionId,
        lastPlayedSec: null,
        toastDismissedByUser: false,
        toastOpened: false,
      };
      closePreCountdownToast();
    }
  }, [closePreCountdownToast]);

  // サブウィンドウからの IPC イベント（ready / dismiss / closed / extend）をマウント時 1 回のみ購読する
  useEffect(() => {
    if (!isTauri()) return;

    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const bindListeners = async () => {
      try {
        const u1 = await listen(PHASE_OVERLAY_READY_EVENT, () => {
          if (disposed) return;
          broadcastOverlayState();
        });
        const u2 = await listen<PhaseOverlayDismissPayload>(
          PHASE_OVERLAY_DISMISS_EVENT,
          ({ payload }) => {
            if (disposed) return;
            const session = overlaySessionRef.current;
            const force = Boolean(payload?.force);
            if (force || !session || !session.dismissGuardActive) {
              void forceClosePhaseOverlays();
            }
          },
        );
        const u3 = await listen(PHASE_OVERLAY_CLOSED_EVENT, () => {
          if (disposed) return;
          clearOverlayTimers();
          overlaySessionRef.current = null;
          setIsPhaseOverlayOpen(false);
        });
        const u4 = await listen(PRE_COUNTDOWN_READY_EVENT, () => {
          if (disposed) return;
          emitPreCountdownState();
        });
        const u5 = await listen<PreCountdownExtendPayload>(
          PRE_COUNTDOWN_EXTEND_EVENT,
          ({ payload }) => {
            if (disposed) return;
            const addSeconds =
              typeof payload?.addSeconds === "number" && payload.addSeconds > 0
                ? payload.addSeconds
                : EXTEND_WORK_SECONDS;
            const extended = timerRef.current.extendCurrentPhase(addSeconds);
            if (extended) {
              preCountdownRunRef.current = {
                active: false,
                phaseSessionId: timerRef.current.phaseSessionId,
                lastPlayedSec: null,
                toastDismissedByUser: false,
                toastOpened: false,
              };
            }
            closePreCountdownToast();
          },
        );
        const u6 = await listen(PRE_COUNTDOWN_DISMISS_EVENT, () => {
          if (disposed) return;
          preCountdownRunRef.current.toastDismissedByUser = true;
          closePreCountdownToast();
        });
        const u7 = await listen(PRE_COUNTDOWN_CLOSED_EVENT, () => {
          if (disposed) return;
          preCountdownRunRef.current.toastOpened = false;
        });

        const list = [u1, u2, u3, u4, u5, u6, u7];
        if (disposed) {
          for (const fn of list) fn();
        } else {
          unlisteners.push(...list);
        }
      } catch (err) {
        console.warn("Failed to register overlay IPC listeners:", err);
      }
    };

    void bindListeners();

    return () => {
      disposed = true;
      for (const fn of unlisteners) {
        fn();
      }
      clearOverlayTimers();
    };
  }, [
    broadcastOverlayState,
    clearOverlayTimers,
    closePreCountdownToast,
    emitPreCountdownState,
    forceClosePhaseOverlays,
  ]);

  // メイン画面側でも緊急脱出（Ctrl + Shift + Alt + E）で全モニターのオーバーレイを無条件破棄できるようにする
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.ctrlKey &&
        e.shiftKey &&
        e.altKey &&
        !e.metaKey &&
        (e.code === "KeyE" || e.key.toLowerCase() === "e")
      ) {
        e.preventDefault();
        void forceClosePhaseOverlays();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [forceClosePhaseOverlays]);

  // 10 秒前予告カウントダウン（音声・デスクトップ通知・非奪取小窓）の制御
  const isPreCountdownWindow =
    settings.preCountdownEnabled &&
    timer.status === "running" &&
    timer.remainingMs > 0 &&
    timer.remainingMs <= PRE_COUNTDOWN_THRESHOLD_MS;

  const preCountdownSeconds = isPreCountdownWindow
    ? Math.min(10, Math.max(1, Math.ceil(timer.remainingMs / 1000)))
    : null;

  useEffect(() => {
    const run = preCountdownRunRef.current;

    // 一時停止・リセット・スキップ・完了・+5分延長（remainingMs > 10s）・設定 OFF で即座に小窓を閉じて状態をリセット
    if (!isPreCountdownWindow || preCountdownSeconds === null) {
      if (run.active || run.toastOpened) {
        preCountdownRunRef.current = {
          active: false,
          phaseSessionId: timer.phaseSessionId,
          lastPlayedSec: null,
          toastDismissedByUser: false,
          toastOpened: false,
        };
        closePreCountdownToast();
      }
      return;
    }

    // 10 秒前区間への初回突入（または別フェーズ遷移後の突入）で 1 回だけ通知＆小窓を起動
    const isFreshEntry = !run.active || run.phaseSessionId !== timer.phaseSessionId;
    if (isFreshEntry) {
      run.active = true;
      run.phaseSessionId = timer.phaseSessionId;
      run.lastPlayedSec = null;
      run.toastDismissedByUser = false;

      if (settings.notificationsEnabled) {
        void notifyPreCountdown(timer.mode);
      }

      if (isTauri()) {
        run.toastOpened = true;
        void invoke("open_pre_countdown_toast")
          .then(() => {
            emitPreCountdownState();
          })
          .catch((err) => {
            run.toastOpened = false;
            console.warn("Failed to open pre-countdown toast:", err);
          });
      }
    }

    // 残り秒数が減少した瞬間だけ 1 回鳴らすことで、200ms Tick による同一秒の二重再生を防ぐ
    if (run.lastPlayedSec === null || preCountdownSeconds < run.lastPlayedSec) {
      run.lastPlayedSec = preCountdownSeconds;

      const canPlayPreSound =
        settings.preCountdownSoundEnabled &&
        settings.soundEnabledGlobal &&
        Boolean(activePreset?.sound_enabled ?? true);

      if (canPlayPreSound) {
        if (settings.preCountdownSoundStyle === "accent") {
          if (preCountdownSeconds === 10) {
            playChime("pre_countdown_notice", {
              volume: settings.volume,
              chimeType: settings.chimeType,
            });
          } else if (preCountdownSeconds <= 3) {
            playChime("pre_countdown_final", {
              volume: settings.volume,
              chimeType: settings.chimeType,
            });
          }
        } else {
          if (preCountdownSeconds >= 4) {
            playChime("pre_countdown_tick", {
              volume: settings.volume,
              chimeType: settings.chimeType,
            });
          } else {
            playChime("pre_countdown_final", {
              volume: settings.volume,
              chimeType: settings.chimeType,
            });
          }
        }
      }

      if (run.toastOpened && !run.toastDismissedByUser) {
        emitPreCountdownState();
      }
    }
  }, [
    isPreCountdownWindow,
    preCountdownSeconds,
    timer.phaseSessionId,
    timer.mode,
    activePreset,
    settings.notificationsEnabled,
    settings.preCountdownSoundEnabled,
    settings.preCountdownSoundStyle,
    settings.soundEnabledGlobal,
    settings.volume,
    settings.chimeType,
    closePreCountdownToast,
    emitPreCountdownState,
  ]);

  // フェーズ自然完了（`timer.lastCompletion` の連番更新）を検知して全画面通知オーバーレイを起動する
  useEffect(() => {
    const completion = timer.lastCompletion;
    if (!completion) return;
    if (completion.completionSeq <= lastHandledCompletionSeqRef.current) return;

    lastHandledCompletionSeqRef.current = completion.completionSeq;

    // 完了と同時に予告小窓は必ず閉じる
    if (preCountdownRunRef.current.toastOpened || preCountdownRunRef.current.active) {
      preCountdownRunRef.current = {
        active: false,
        phaseSessionId: timer.phaseSessionId,
        lastPlayedSec: null,
        toastDismissedByUser: false,
        toastOpened: false,
      };
      closePreCountdownToast();
    }

    if (!settings.phaseOverlayEnabled) return;
    if (!shouldTriggerPhaseOverlay(completion.completedMode, settings.phaseOverlayTrigger)) {
      return;
    }

    const kind: PhaseOverlayKind =
      completion.completedMode === "work" ? "work_ended" : "break_ended";
    void openOverlaySession(kind, false);
  }, [
    timer.lastCompletion,
    timer.phaseSessionId,
    settings.phaseOverlayEnabled,
    settings.phaseOverlayTrigger,
    closePreCountdownToast,
    openOverlaySession,
  ]);

  return {
    isPhaseOverlayOpen,
    isPreCountdownActive: isPreCountdownWindow,
    preCountdownSeconds,
    extendWorkByFiveMinutes,
    openTestPhaseOverlay,
    forceClosePhaseOverlays,
  };
}

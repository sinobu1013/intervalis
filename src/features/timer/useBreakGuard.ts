import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type {
  AppSettings,
  BreakGuardMode,
  BreakGuardSensitivity,
  Preset,
} from "../../types";
import { notifyBreakGuard } from "./notification";
import { playChime } from "./sound";
import type { TimerController } from "./useTimer";

export const BREAK_GUARD_THRESHOLDS: Record<BreakGuardSensitivity, number> = {
  high: 6,
  normal: 10,
  low: 16,
};

const POLL_INTERVAL_MS = 1000;
const GRACE_PERIOD_SECONDS = 10;
const ACTIVE_IDLE_THRESHOLD_MS = 2000;
const AUTO_RESUME_IDLE_THRESHOLD_MS = 5000;
const WARN_NOTIFICATION_COOLDOWN_MS = 30_000;

interface UseBreakGuardOptions {
  timer: TimerController;
  activePreset: Preset | null;
  settings: AppSettings;
}

export interface BreakGuardController {
  mode: BreakGuardMode;
  isAutoPaused: boolean;
  isWarning: boolean;
  isSnoozed: boolean;
  activityScore: number;
  threshold: number;
  snoozeCurrentBreak: () => void;
}

export function useBreakGuard({
  timer,
  activePreset,
  settings,
}: UseBreakGuardOptions): BreakGuardController {
  const [activityScore, setActivityScore] = useState<number>(0);
  const [isWarning, setIsWarning] = useState<boolean>(false);
  const [isSnoozed, setIsSnoozed] = useState<boolean>(false);

  const activityScoreRef = useRef<number>(0);
  const isWarningRef = useRef<boolean>(false);
  const isSnoozedRef = useRef<boolean>(false);
  const lastWarnNotifiedAtRef = useRef<number | null>(null);
  const prevPausedByBreakGuardRef = useRef<boolean>(false);

  const timerRef = useRef<TimerController>(timer);
  const activePresetRef = useRef<Preset | null>(activePreset);
  const settingsRef = useRef<AppSettings>(settings);

  timerRef.current = timer;
  activePresetRef.current = activePreset;
  settingsRef.current = settings;

  const isBreakPhase = timer.mode === "break" || timer.mode === "long_break";
  const isAutoPaused = timer.status === "paused" && timer.pausedByBreakGuard;
  const threshold = BREAK_GUARD_THRESHOLDS[settings.breakGuardSensitivity];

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

  // Reset per-break snooze, score, warning, and notification cooldown on every phase boundary
  useEffect(() => {
    isSnoozedRef.current = false;
    setIsSnoozed(false);
    isWarningRef.current = false;
    setIsWarning(false);
    activityScoreRef.current = 0;
    setActivityScore(0);
    lastWarnNotifiedAtRef.current = null;
  }, [timer.phaseSessionId]);

  // Synchronize guard state with timer status, manual pause, and setting changes
  useEffect(() => {
    // Prevent getting stuck in auto-pause if user changes mode away from strict or snoozes
    if (
      timer.pausedByBreakGuard &&
      (settings.breakGuardMode !== "strict" || isSnoozed || !isBreakPhase)
    ) {
      timerRef.current.resumeFromBreakGuard();
    }

    // Reset score whenever exiting auto-pause (auto-resume or manual resume) to avoid instant re-pause
    if (prevPausedByBreakGuardRef.current && !timer.pausedByBreakGuard) {
      activityScoreRef.current = 0;
      setActivityScore(0);
    }
    prevPausedByBreakGuardRef.current = timer.pausedByBreakGuard;

    const isManualPause = timer.status === "paused" && !timer.pausedByBreakGuard;
    if (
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
    }

    if (settings.breakGuardMode !== "warn" && isWarningRef.current) {
      isWarningRef.current = false;
      setIsWarning(false);
    }
  }, [
    isBreakPhase,
    timer.mode,
    timer.status,
    timer.pausedByBreakGuard,
    settings.breakGuardMode,
    isSnoozed,
  ]);

  // 1-second OS idle polling during monitored break phases only
  useEffect(() => {
    const isMonitoredStatus =
      timer.status === "running" ||
      (timer.status === "paused" && timer.pausedByBreakGuard);
    const shouldPoll =
      isTauri() &&
      isBreakPhase &&
      settings.breakGuardMode !== "off" &&
      !isSnoozed &&
      isMonitoredStatus;

    if (!shouldPoll) return;

    let cancelled = false;
    let inFlight = false;

    const pollTick = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;

      try {
        const idleMs = await invoke<number>("get_idle_time_ms");
        if (cancelled) return;

        const t = timerRef.current;
        const s = settingsRef.current;
        const isStillBreak = t.mode === "break" || t.mode === "long_break";
        if (!isStillBreak || s.breakGuardMode === "off" || isSnoozedRef.current) {
          return;
        }

        // Stage 3: Auto-resume from strict auto-pause after 5s of inactivity
        if (t.status === "paused" && t.pausedByBreakGuard) {
          if (s.breakGuardMode !== "strict") {
            activityScoreRef.current = 0;
            setActivityScore(0);
            t.resumeFromBreakGuard();
            return;
          }

          if (idleMs >= AUTO_RESUME_IDLE_THRESHOLD_MS) {
            activityScoreRef.current = 0;
            setActivityScore(0);
            t.resumeFromBreakGuard();
          }
          return;
        }

        if (t.status !== "running") return;

        // Stage 1: 10-second grace period at the start of a break
        if (t.elapsedActiveSeconds < GRACE_PERIOD_SECONDS) {
          return;
        }

        // Stage 2: Leaky bucket scoring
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
      } catch (err) {
        // Ignore IPC errors (e.g. unsupported OS) without false positives
        console.warn("Break guard idle check failed:", err);
      } finally {
        inFlight = false;
      }
    };

    const intervalId = window.setInterval(() => {
      void pollTick();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    isBreakPhase,
    timer.status,
    timer.pausedByBreakGuard,
    settings.breakGuardMode,
    isSnoozed,
    triggerAlert,
  ]);

  const snoozeCurrentBreak = useCallback(() => {
    isSnoozedRef.current = true;
    setIsSnoozed(true);
    isWarningRef.current = false;
    setIsWarning(false);
    activityScoreRef.current = 0;
    setActivityScore(0);

    if (timerRef.current.pausedByBreakGuard) {
      timerRef.current.resumeFromBreakGuard();
    }
  }, []);

  return {
    mode: settings.breakGuardMode,
    isAutoPaused,
    isWarning,
    isSnoozed,
    activityScore,
    threshold,
    snoozeCurrentBreak,
  };
}

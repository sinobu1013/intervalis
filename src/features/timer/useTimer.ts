import { useCallback, useEffect, useRef, useState } from "react";
import { formatLocalSqlDateTime } from "../../lib/datetime";
import { createSession } from "../../lib/db";
import type {
  AppSettings,
  Preset,
  SessionStatus,
  TimerMode,
  TimerStatus,
} from "../../types";
import { notifyPhaseComplete } from "./notification";
import { playChime, unlockAudioContext } from "./sound";

export function getPhaseDurationMinutes(preset: Preset, mode: TimerMode): number {
  switch (mode) {
    case "work":
      return preset.work_minutes;
    case "break":
      return preset.break_minutes;
    case "long_break":
      return preset.long_break_minutes;
  }
}

export function getNextPhase(
  mode: TimerMode,
  currentCycle: number,
  totalCycles: number,
): { mode: TimerMode; cycle: number } {
  if (mode === "work") {
    if (currentCycle >= totalCycles) {
      return { mode: "long_break", cycle: totalCycles };
    }
    return { mode: "break", cycle: currentCycle };
  }
  if (mode === "break") {
    return { mode: "work", cycle: currentCycle + 1 };
  }
  return { mode: "work", cycle: 1 };
}

export function getModeLabel(mode: TimerMode): string {
  switch (mode) {
    case "work":
      return "作業";
    case "break":
      return "短休憩";
    case "long_break":
      return "長休憩";
  }
}

interface UseTimerOptions {
  activePreset: Preset | null;
  settings: AppSettings;
  onSessionRecorded: () => void | Promise<void>;
}

export interface TimerController {
  mode: TimerMode;
  status: TimerStatus;
  pausedByBreakGuard: boolean;
  phaseSessionId: number;
  currentCycle: number;
  totalCycles: number;
  remainingMs: number;
  plannedSeconds: number;
  progress: number;
  elapsedActiveSeconds: number;
  categoryTag: string;
  setCategoryTag: (tag: string) => void;
  start: () => void;
  pause: () => void;
  resume: () => void;
  pauseByBreakGuard: () => void;
  resumeFromBreakGuard: () => void;
  reset: () => void;
  skip: () => void;
  finishEarly: () => Promise<void>;
  selectMode: (nextMode: TimerMode) => void;
}

export function useTimer({
  activePreset,
  settings,
  onSessionRecorded,
}: UseTimerOptions): TimerController {
  const initialDurationSec = activePreset
    ? getPhaseDurationMinutes(activePreset, "work") * 60
    : 25 * 60;

  const [mode, setMode] = useState<TimerMode>("work");
  const [status, setStatus] = useState<TimerStatus>("idle");
  const [pausedByBreakGuard, setPausedByBreakGuard] = useState<boolean>(false);
  const [phaseSessionId, setPhaseSessionId] = useState<number>(0);
  const [currentCycle, setCurrentCycle] = useState<number>(1);
  const [plannedSeconds, setPlannedSeconds] = useState<number>(initialDurationSec);
  const [remainingMs, setRemainingMs] = useState<number>(initialDurationSec * 1000);
  const [elapsedActiveSeconds, setElapsedActiveSeconds] = useState<number>(0);
  const [categoryTag, setCategoryTag] = useState<string>("");

  // Refs for timestamp-delta accuracy & fresh state inside interval/async handlers
  const targetEndRef = useRef<number | null>(null);
  const lastRunStartRef = useRef<number | null>(null);
  const accumulatedActiveMsRef = useRef<number>(0);
  const sessionStartedAtRef = useRef<string | null>(null);
  const completingRef = useRef<boolean>(false);

  const activePresetRef = useRef<Preset | null>(activePreset);
  const settingsRef = useRef<AppSettings>(settings);
  const modeRef = useRef<TimerMode>(mode);
  const statusRef = useRef<TimerStatus>(status);
  const pausedByBreakGuardRef = useRef<boolean>(pausedByBreakGuard);
  const remainingMsRef = useRef<number>(remainingMs);
  const cycleRef = useRef<number>(currentCycle);
  const plannedSecondsRef = useRef<number>(plannedSeconds);
  const categoryTagRef = useRef<string>(categoryTag);
  const onSessionRecordedRef = useRef(onSessionRecorded);

  activePresetRef.current = activePreset;
  settingsRef.current = settings;
  modeRef.current = mode;
  statusRef.current = status;
  pausedByBreakGuardRef.current = pausedByBreakGuard;
  remainingMsRef.current = remainingMs;
  cycleRef.current = currentCycle;
  plannedSecondsRef.current = plannedSeconds;
  categoryTagRef.current = categoryTag;
  onSessionRecordedRef.current = onSessionRecorded;

  const prevPresetIdRef = useRef<number | null>(activePreset?.id ?? null);

  const clearRunRefs = useCallback(() => {
    targetEndRef.current = null;
    lastRunStartRef.current = null;
    accumulatedActiveMsRef.current = 0;
    sessionStartedAtRef.current = null;
    setElapsedActiveSeconds(0);
  }, []);

  const getCurrentActiveMs = useCallback((): number => {
    const runningDelta =
      lastRunStartRef.current !== null ? Math.max(0, Date.now() - lastRunStartRef.current) : 0;
    return accumulatedActiveMsRef.current + runningDelta;
  }, []);

  // Sync timer when active preset switches or is edited
  useEffect(() => {
    if (!activePreset) return;

    const isPresetChanged = prevPresetIdRef.current !== activePreset.id;
    prevPresetIdRef.current = activePreset.id;

    if (isPresetChanged) {
      clearRunRefs();
      const nextPlanned = getPhaseDurationMinutes(activePreset, "work") * 60;
      const nextRemainingMs = nextPlanned * 1000;
      pausedByBreakGuardRef.current = false;
      remainingMsRef.current = nextRemainingMs;
      setMode("work");
      setStatus("idle");
      setPausedByBreakGuard(false);
      setPhaseSessionId((id) => id + 1);
      setCurrentCycle(1);
      setPlannedSeconds(nextPlanned);
      setRemainingMs(nextRemainingMs);
      return;
    }

    // Same preset edited: if idle, reflect updated durations & cycle count immediately
    if (statusRef.current === "idle") {
      const clampedCycle = Math.min(cycleRef.current, Math.max(1, activePreset.cycles));
      const nextPlanned = getPhaseDurationMinutes(activePreset, modeRef.current) * 60;
      const nextRemainingMs = nextPlanned * 1000;
      remainingMsRef.current = nextRemainingMs;
      setCurrentCycle(clampedCycle);
      setPlannedSeconds(nextPlanned);
      setRemainingMs(nextRemainingMs);
    }
  }, [activePreset, clearRunRefs]);

  const recordSession = useCallback(
    async (sessionStatus: SessionStatus, actualSeconds: number) => {
      const preset = activePresetRef.current;
      if (!preset) return;

      const endedAt = formatLocalSqlDateTime(new Date());
      const startedAt =
        sessionStartedAtRef.current ??
        formatLocalSqlDateTime(new Date(Date.now() - actualSeconds * 1000));

      try {
        await createSession({
          preset_id: preset.id,
          preset_name_snapshot: preset.name,
          mode: modeRef.current,
          started_at: startedAt,
          ended_at: endedAt,
          planned_seconds: plannedSecondsRef.current,
          actual_seconds: Math.max(1, Math.round(actualSeconds)),
          status: sessionStatus,
          category_tag: categoryTagRef.current,
          memo: "",
        });
        await onSessionRecordedRef.current();
      } catch (err) {
        console.error("Failed to record session:", err);
      }
    },
    [],
  );

  const handlePhaseComplete = useCallback(async () => {
    if (completingRef.current) return;
    completingRef.current = true;

    try {
      const preset = activePresetRef.current;
      const currentSettings = settingsRef.current;
      if (!preset) return;

      const completedMode = modeRef.current;
      const totalActiveMs = getCurrentActiveMs();
      const activeSec = Math.round(totalActiveMs / 1000);
      const planned = plannedSecondsRef.current;
      const finalActualSec =
        Math.abs(activeSec - planned) <= 1 ? planned : Math.max(1, activeSec);

      await recordSession("completed", finalActualSec);

      const next = getNextPhase(completedMode, cycleRef.current, preset.cycles);
      const nextDurationMin = getPhaseDurationMinutes(preset, next.mode);
      const nextDurationSec = nextDurationMin * 60;

      if (currentSettings.soundEnabledGlobal && Boolean(preset.sound_enabled)) {
        playChime(completedMode === "work" ? "work_complete" : "break_complete", {
          volume: currentSettings.volume,
          chimeType: currentSettings.chimeType,
        });
      }

      if (currentSettings.notificationsEnabled) {
        void notifyPhaseComplete(completedMode, next.mode, nextDurationMin);
      }

      setMode(next.mode);
      setCurrentCycle(next.cycle);
      setPlannedSeconds(nextDurationSec);
      pausedByBreakGuardRef.current = false;
      setPausedByBreakGuard(false);
      setPhaseSessionId((id) => id + 1);

      const nextDurationMs = nextDurationSec * 1000;
      remainingMsRef.current = nextDurationMs;

      if (Boolean(preset.auto_start)) {
        const now = Date.now();
        accumulatedActiveMsRef.current = 0;
        lastRunStartRef.current = now;
        targetEndRef.current = now + nextDurationMs;
        sessionStartedAtRef.current = formatLocalSqlDateTime(new Date(now));
        setRemainingMs(nextDurationMs);
        setElapsedActiveSeconds(0);
        setStatus("running");
      } else {
        clearRunRefs();
        setRemainingMs(nextDurationMs);
        setStatus("idle");
      }
    } finally {
      completingRef.current = false;
    }
  }, [clearRunRefs, getCurrentActiveMs, recordSession]);

  // Drift-free timestamp-delta tick loop + visibilitychange sync
  useEffect(() => {
    if (status !== "running") return;

    const syncRemaining = () => {
      if (targetEndRef.current === null) return;
      const now = Date.now();
      const nextRemaining = Math.max(0, targetEndRef.current - now);
      remainingMsRef.current = nextRemaining;
      setRemainingMs(nextRemaining);
      setElapsedActiveSeconds(Math.floor(getCurrentActiveMs() / 1000));

      if (nextRemaining <= 0) {
        void handlePhaseComplete();
      }
    };

    syncRemaining();
    const intervalId = window.setInterval(syncRemaining, 200);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        syncRemaining();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [status, getCurrentActiveMs, handlePhaseComplete]);

  const start = useCallback(() => {
    if (!activePresetRef.current) return;
    unlockAudioContext();

    const now = Date.now();
    const durationMs = plannedSecondsRef.current * 1000;
    accumulatedActiveMsRef.current = 0;
    lastRunStartRef.current = now;
    targetEndRef.current = now + durationMs;
    sessionStartedAtRef.current = formatLocalSqlDateTime(new Date(now));
    pausedByBreakGuardRef.current = false;
    remainingMsRef.current = durationMs;
    statusRef.current = "running";
    setPausedByBreakGuard(false);
    setRemainingMs(durationMs);
    setElapsedActiveSeconds(0);
    setStatus("running");
  }, []);

  const pauseInternal = useCallback((byBreakGuard: boolean) => {
    if (statusRef.current !== "running" || targetEndRef.current === null) return;
    if (byBreakGuard && modeRef.current === "work") return;

    const now = Date.now();
    const nextRemaining = Math.max(0, targetEndRef.current - now);

    if (lastRunStartRef.current !== null) {
      accumulatedActiveMsRef.current += Math.max(0, now - lastRunStartRef.current);
      lastRunStartRef.current = null;
    }
    targetEndRef.current = null;
    remainingMsRef.current = nextRemaining;
    pausedByBreakGuardRef.current = byBreakGuard;
    statusRef.current = "paused";
    setRemainingMs(nextRemaining);
    setElapsedActiveSeconds(Math.floor(accumulatedActiveMsRef.current / 1000));
    setPausedByBreakGuard(byBreakGuard);
    setStatus("paused");
  }, []);

  const pause = useCallback(() => {
    pauseInternal(false);
  }, [pauseInternal]);

  const pauseByBreakGuard = useCallback(() => {
    pauseInternal(true);
  }, [pauseInternal]);

  const resumeInternal = useCallback((fromBreakGuard: boolean) => {
    if (statusRef.current !== "paused") return;
    if (fromBreakGuard && !pausedByBreakGuardRef.current) return;
    if (!fromBreakGuard) {
      unlockAudioContext();
    }

    const now = Date.now();
    lastRunStartRef.current = now;
    targetEndRef.current = now + remainingMsRef.current;
    pausedByBreakGuardRef.current = false;
    statusRef.current = "running";
    setPausedByBreakGuard(false);
    setStatus("running");
  }, []);

  const resume = useCallback(() => {
    resumeInternal(false);
  }, [resumeInternal]);

  const resumeFromBreakGuard = useCallback(() => {
    resumeInternal(true);
  }, [resumeInternal]);

  const reset = useCallback(() => {
    const preset = activePresetRef.current;
    clearRunRefs();
    const durationSec = preset
      ? getPhaseDurationMinutes(preset, modeRef.current) * 60
      : plannedSecondsRef.current;
    const durationMs = durationSec * 1000;
    pausedByBreakGuardRef.current = false;
    remainingMsRef.current = durationMs;
    statusRef.current = "idle";
    setPlannedSeconds(durationSec);
    setRemainingMs(durationMs);
    setPausedByBreakGuard(false);
    setPhaseSessionId((id) => id + 1);
    setStatus("idle");
  }, [clearRunRefs]);

  const skip = useCallback(() => {
    const preset = activePresetRef.current;
    if (!preset) return;
    clearRunRefs();
    const next = getNextPhase(modeRef.current, cycleRef.current, preset.cycles);
    const nextDurationSec = getPhaseDurationMinutes(preset, next.mode) * 60;
    const nextDurationMs = nextDurationSec * 1000;
    pausedByBreakGuardRef.current = false;
    remainingMsRef.current = nextDurationMs;
    statusRef.current = "idle";
    setMode(next.mode);
    setCurrentCycle(next.cycle);
    setPlannedSeconds(nextDurationSec);
    setRemainingMs(nextDurationMs);
    setPausedByBreakGuard(false);
    setPhaseSessionId((id) => id + 1);
    setStatus("idle");
  }, [clearRunRefs]);

  const finishEarly = useCallback(async () => {
    const preset = activePresetRef.current;
    if (!preset || statusRef.current === "idle") return;

    const activeSec = Math.max(1, Math.round(getCurrentActiveMs() / 1000));
    await recordSession("aborted", activeSec);

    clearRunRefs();
    const next = getNextPhase(modeRef.current, cycleRef.current, preset.cycles);
    const nextDurationSec = getPhaseDurationMinutes(preset, next.mode) * 60;
    const nextDurationMs = nextDurationSec * 1000;
    pausedByBreakGuardRef.current = false;
    remainingMsRef.current = nextDurationMs;
    statusRef.current = "idle";
    setMode(next.mode);
    setCurrentCycle(next.cycle);
    setPlannedSeconds(nextDurationSec);
    setRemainingMs(nextDurationMs);
    setPausedByBreakGuard(false);
    setPhaseSessionId((id) => id + 1);
    setStatus("idle");
  }, [clearRunRefs, getCurrentActiveMs, recordSession]);

  const selectMode = useCallback(
    (nextMode: TimerMode) => {
      const preset = activePresetRef.current;
      if (!preset) return;
      clearRunRefs();
      const nextDurationSec = getPhaseDurationMinutes(preset, nextMode) * 60;
      const nextDurationMs = nextDurationSec * 1000;
      pausedByBreakGuardRef.current = false;
      remainingMsRef.current = nextDurationMs;
      statusRef.current = "idle";
      setMode(nextMode);
      setPlannedSeconds(nextDurationSec);
      setRemainingMs(nextDurationMs);
      setPausedByBreakGuard(false);
      setPhaseSessionId((id) => id + 1);
      setStatus("idle");
    },
    [clearRunRefs],
  );

  const totalMs = Math.max(1, plannedSeconds * 1000);
  const progress = Math.min(1, Math.max(0, 1 - remainingMs / totalMs));

  return {
    mode,
    status,
    pausedByBreakGuard,
    phaseSessionId,
    currentCycle,
    totalCycles: activePreset?.cycles ?? 4,
    remainingMs,
    plannedSeconds,
    progress,
    elapsedActiveSeconds,
    categoryTag,
    setCategoryTag,
    start,
    pause,
    resume,
    pauseByBreakGuard,
    resumeFromBreakGuard,
    reset,
    skip,
    finishEarly,
    selectMode,
  };
}

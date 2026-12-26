import { useEffect, type MouseEvent } from "react";
import { Maximize2, Pause, Play, Shield, ShieldOff } from "lucide-react";
import { formatCountdown } from "../../lib/datetime";
import type { TimerMode } from "../../types";
import {
  AUTO_RESUME_IDLE_THRESHOLD_MS,
  type BreakGuardController,
} from "./useBreakGuard";
import { getModeLabel, type TimerController } from "./useTimer";

interface MiniTimerViewProps {
  timer: TimerController;
  breakGuard: BreakGuardController;
  /** 10 秒前予告カウントダウン残り秒数（非アクティブ時は null） */
  preCountdownSeconds: number | null;
  /** 実行中の作業フェーズを +5 分延長するコールバック */
  onExtendWorkByFiveMinutes: () => void;
  hasActivePreset: boolean;
  isTransitioning: boolean;
  onExitMiniMode: () => void;
  onStartDragging: () => void;
}

const MINI_MODE_THEME: Record<
  TimerMode,
  {
    barBg: string;
    dotBg: string;
    labelText: string;
    glowBg: string;
    ctaBg: string;
    progressBg: string;
  }
> = {
  work: {
    barBg: "bg-indigo-400",
    dotBg: "bg-indigo-400",
    labelText: "text-indigo-300",
    glowBg: "bg-indigo-500/20",
    ctaBg: "bg-indigo-600 hover:bg-indigo-500",
    progressBg: "bg-indigo-400",
  },
  break: {
    barBg: "bg-emerald-400",
    dotBg: "bg-emerald-400",
    labelText: "text-emerald-300",
    glowBg: "bg-emerald-500/20",
    ctaBg: "bg-emerald-600 hover:bg-emerald-500",
    progressBg: "bg-emerald-400",
  },
  long_break: {
    barBg: "bg-violet-400",
    dotBg: "bg-violet-400",
    labelText: "text-violet-300",
    glowBg: "bg-violet-500/20",
    ctaBg: "bg-violet-600 hover:bg-violet-500",
    progressBg: "bg-violet-400",
  },
};

export function MiniTimerView({
  timer,
  breakGuard,
  preCountdownSeconds,
  onExtendWorkByFiveMinutes,
  hasActivePreset,
  isTransitioning,
  onExitMiniMode,
  onStartDragging,
}: MiniTimerViewProps) {
  const theme = MINI_MODE_THEME[timer.mode];
  const isBreakMode = timer.mode === "break" || timer.mode === "long_break";
  const isRunning = timer.status === "running";
  const isAutoPaused = breakGuard.isAutoPaused;
  const isWarning = breakGuard.isWarning;
  const isGuardAlert = isAutoPaused || isWarning;
  // 休憩フェーズかつガードが有効であれば、警告前でもワンクリックでスヌーズ往復できるよう盾ボタンを常時出す
  const canToggleGuard = isBreakMode && breakGuard.mode !== "off";

  // 290x76 の狭小バーでも視認性を損なわず自動停止前に気づけるよう、上端 2px の極細バーで予兆を可視化する
  const showPreWarningGauge =
    canToggleGuard &&
    isRunning &&
    !breakGuard.isInGracePeriod &&
    !breakGuard.isSnoozed &&
    !isAutoPaused &&
    !isWarning &&
    breakGuard.activityScore > 0;

  const preWarningPercent = Math.min(
    100,
    Math.max(
      0,
      (breakGuard.activityScore / Math.max(1, breakGuard.threshold)) * 100,
    ),
  );

  const autoResumeSeconds = Math.ceil(breakGuard.autoResumeRemainingMs / 1000);
  const autoResumeProgressPercent = Math.min(
    100,
    Math.max(
      0,
      ((AUTO_RESUME_IDLE_THRESHOLD_MS - breakGuard.autoResumeRemainingMs) /
        AUTO_RESUME_IDLE_THRESHOLD_MS) *
        100,
    ),
  );

  // Spacebar shortcut for start / pause / resume in mini mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code !== "Space" ||
        e.repeat ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.tagName === "BUTTON" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      if (timer.status === "idle") {
        timer.start();
      } else if (timer.status === "running") {
        timer.pause();
      } else {
        timer.resume();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [timer]);

  const handleDragMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.detail > 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, textarea, select, [data-no-drag]")) {
      return;
    }
    e.preventDefault();
    onStartDragging();
  };

  const handleTogglePlayPause = () => {
    if (timer.status === "running") {
      timer.pause();
    } else if (timer.status === "paused") {
      timer.resume();
    } else {
      timer.start();
    }
  };

  const toggleLabel = isRunning
    ? "一時停止"
    : timer.status === "paused"
      ? "再開"
      : "開始";

  const progressPercent = Math.min(100, Math.max(0, timer.progress * 100));

  return (
    <div
      onMouseDown={handleDragMouseDown}
      title={
        isAutoPaused
          ? `休憩中のPC操作を検知して一時停止中（手を止めてあと ${autoResumeSeconds} 秒で自動再開）`
          : isWarning
            ? "休憩時間です！手を止めてリフレッシュしましょう"
            : showPreWarningGauge
              ? `休憩中のPC操作を検知中 (${breakGuard.activityScore}/${breakGuard.threshold})`
              : undefined
      }
      className={`relative flex h-screen w-screen cursor-grab select-none flex-col overflow-hidden border bg-slate-950 text-slate-100 transition-colors duration-300 active:cursor-grabbing ${
        isAutoPaused
          ? "border-amber-500/90 ring-1 ring-inset ring-rose-500/40"
          : isWarning
            ? "border-amber-500/80 ring-1 ring-inset ring-amber-500/30"
            : showPreWarningGauge
              ? "border-amber-500/45"
              : "border-slate-700/80"
      }`}
    >
      {/* 上端 2px 極細ゲージ：通常監視中の予兆（アンバー）または自動停止中の再開進捗（エメラルド）を表示 */}
      {(showPreWarningGauge || isAutoPaused) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] bg-slate-900/80"
        >
          <div
            className={`h-full transition-[width] ease-out ${
              isAutoPaused
                ? "bg-emerald-400 duration-200"
                : "bg-amber-400 duration-300"
            }`}
            style={{
              width: `${isAutoPaused ? autoResumeProgressPercent : preWarningPercent}%`,
            }}
          />
        </div>
      )}

      {/* Subtle Ambient Phase Glow */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -left-8 top-1/2 h-24 w-24 -translate-y-1/2 rounded-full blur-2xl transition-colors duration-500 ${
          isAutoPaused
            ? "bg-rose-500/25"
            : isWarning
              ? "bg-amber-500/25"
              : theme.glowBg
        }`}
      />

      {/* Compact Main Bar */}
      <div className="relative flex flex-1 items-center justify-between gap-2 px-3.5">
        {/* Left: Phase Indicator + Remaining Time */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            aria-hidden="true"
            className={`h-9 w-1 shrink-0 rounded-full transition-colors duration-300 ${
              isGuardAlert ? "bg-amber-400" : theme.barBg
            }`}
          />

          <div className="flex min-w-0 flex-col justify-center">
            <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-medium leading-none">
              {isAutoPaused ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-rose-400"
                  />
                  <span className="truncate font-semibold tabular-nums text-amber-300">
                    停止・再開まで {autoResumeSeconds}s
                  </span>
                </>
              ) : isWarning ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-amber-400"
                  />
                  <span className="truncate font-semibold text-amber-300">
                    休憩中・警告
                  </span>
                </>
              ) : (
                <>
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${theme.dotBg} ${
                      isRunning ? "animate-pulse" : "opacity-60"
                    }`}
                  />
                  <span className={theme.labelText}>
                    {getModeLabel(timer.mode)}
                  </span>
                  {timer.status === "paused" ? (
                    <span className="text-amber-400/90">一時停止</span>
                  ) : timer.status === "idle" ? (
                    <span className="text-slate-500">待機</span>
                  ) : preCountdownSeconds !== null ? (
                    <span className="tabular-nums font-semibold text-amber-300">
                      あと{preCountdownSeconds}s
                    </span>
                  ) : canToggleGuard && breakGuard.isSnoozed ? (
                    <span className="text-slate-500">解除中</span>
                  ) : (
                    <span className="tabular-nums text-slate-500">
                      {timer.currentCycle}/{timer.totalCycles}
                    </span>
                  )}
                </>
              )}
            </div>

            <div
              className={`mt-1 text-[28px] font-semibold leading-none tracking-tight tabular-nums ${
                isGuardAlert ? "text-amber-50" : "text-slate-50"
              }`}
            >
              {formatCountdown(timer.remainingMs)}
            </div>
          </div>
        </div>

        {/* Right: Action Controls (non-draggable) */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* 作業中の残り 10 秒以下では、ドラッグ領域と干渉しない +5m 延長ショートカットを控えめに表示 */}
          {preCountdownSeconds !== null &&
            timer.status === "running" &&
            timer.mode === "work" && (
              <button
                type="button"
                data-no-drag="true"
                onClick={onExtendWorkByFiveMinutes}
                aria-label="作業を5分延長する"
                title="作業を5分延長する"
                className="flex h-8 cursor-pointer items-center justify-center rounded-xl border border-indigo-400/50 bg-indigo-500/20 px-2 text-[11px] font-semibold tabular-nums text-indigo-100 transition-colors hover:bg-indigo-500/35"
              >
                +5m
              </button>
            )}

          {/* 休憩中かつガード有効時は、ドラッグ領域と干渉しないよう data-no-drag を付与して往復トグルを常時操作可能にする */}
          {canToggleGuard && (
            <button
              type="button"
              data-no-drag="true"
              onClick={breakGuard.toggleSnoozeCurrentBreak}
              aria-label={
                breakGuard.isSnoozed
                  ? "PC操作検知を再開する"
                  : "今回の休憩だけPC操作検知を一時解除"
              }
              title={
                breakGuard.isSnoozed
                  ? "PC操作検知を再開する（現在：今回の休憩のみ一時解除中）"
                  : breakGuard.isInGracePeriod
                    ? "今回の休憩だけPC操作検知を一時解除（現在：猶予中）"
                    : "今回の休憩だけPC操作検知を一時解除"
              }
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border transition-colors ${
                breakGuard.isSnoozed
                  ? "border-slate-700/80 bg-slate-900/90 text-slate-400 hover:border-emerald-500/50 hover:bg-emerald-500/15 hover:text-emerald-200"
                  : isGuardAlert || showPreWarningGauge
                    ? "border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 hover:text-amber-100"
                    : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:border-amber-500/40 hover:bg-amber-500/15 hover:text-amber-200"
              }`}
            >
              {breakGuard.isSnoozed ? (
                <ShieldOff className="h-3.5 w-3.5" />
              ) : (
                <Shield className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            data-no-drag="true"
            onClick={handleTogglePlayPause}
            disabled={!hasActivePreset && timer.status === "idle"}
            aria-label={toggleLabel}
            title={`${toggleLabel} (Space)`}
            className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              isRunning
                ? "border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
                : isAutoPaused
                  ? "bg-amber-600 text-white shadow-sm hover:bg-amber-500"
                  : `${theme.ctaBg} text-white shadow-sm`
            }`}
          >
            {isRunning ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 translate-x-[0.5px] fill-current" />
            )}
          </button>

          <button
            type="button"
            data-no-drag="true"
            onClick={onExitMiniMode}
            disabled={isTransitioning}
            aria-label="通常モードへ戻る"
            title="通常モードへ戻る (Ctrl+Shift+M)"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-800 bg-slate-900/90 text-slate-400 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Ultra-thin Bottom Progress Bar */}
      <div
        aria-hidden="true"
        className="relative h-[3px] w-full shrink-0 bg-slate-800/90"
      >
        <div
          className={`h-full transition-[width,background-color] duration-300 ease-out ${
            isGuardAlert ? "bg-amber-400" : theme.progressBg
          }`}
          style={{ width: `${progressPercent}%` }}
        />
      </div>
    </div>
  );
}

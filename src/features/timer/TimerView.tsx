import { useEffect } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldOff,
  SkipForward,
  Tag,
} from "lucide-react";
import {
  formatCountdown,
  formatDurationJa,
  formatSummaryDurationJa,
  formatTimeHHMM,
} from "../../lib/datetime";
import type { DailySummary, Preset, Session, TimerMode } from "../../types";
import { PresetBar } from "../presets/PresetBar";
import type { BreakGuardController } from "./useBreakGuard";
import { getModeLabel, type TimerController } from "./useTimer";

interface TimerViewProps {
  presets: Preset[];
  activePreset: Preset | null;
  timer: TimerController;
  breakGuard: BreakGuardController;
  todaySummary: DailySummary;
  todaySessions: Session[];
  onSelectPreset: (preset: Preset) => void;
  onCreatePresetClick: () => void;
  onEditPresetClick: (preset: Preset) => void;
  onOpenHistoryTab: () => void;
}

const MODE_THEME: Record<
  TimerMode,
  {
    ringStroke: string;
    glowBg: string;
    pillActive: string;
    ctaBg: string;
    dotActive: string;
    statusText: string;
  }
> = {
  work: {
    ringStroke: "stroke-indigo-400",
    glowBg: "bg-indigo-500/12",
    pillActive: "bg-indigo-500/20 text-indigo-200 border-indigo-500/40",
    ctaBg: "bg-indigo-600 hover:bg-indigo-500 shadow-indigo-500/25",
    dotActive: "bg-indigo-400",
    statusText: "集中中",
  },
  break: {
    ringStroke: "stroke-emerald-400",
    glowBg: "bg-emerald-500/12",
    pillActive: "bg-emerald-500/20 text-emerald-200 border-emerald-500/40",
    ctaBg: "bg-emerald-600 hover:bg-emerald-500 shadow-emerald-500/25",
    dotActive: "bg-emerald-400",
    statusText: "短休憩中",
  },
  long_break: {
    ringStroke: "stroke-violet-400",
    glowBg: "bg-violet-500/12",
    pillActive: "bg-violet-500/20 text-violet-200 border-violet-500/40",
    ctaBg: "bg-violet-600 hover:bg-violet-500 shadow-violet-500/25",
    dotActive: "bg-violet-400",
    statusText: "長休憩中",
  },
};

const MODES: TimerMode[] = ["work", "break", "long_break"];

export function TimerView({
  presets,
  activePreset,
  timer,
  breakGuard,
  todaySummary,
  todaySessions,
  onSelectPreset,
  onCreatePresetClick,
  onEditPresetClick,
  onOpenHistoryTab,
}: TimerViewProps) {
  const theme = MODE_THEME[timer.mode];
  const isBreakMode = timer.mode === "break" || timer.mode === "long_break";
  const isGuardAlert = breakGuard.isAutoPaused || breakGuard.isWarning;

  // Spacebar shortcut for start / pause / resume when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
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

  const radius = 122;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - timer.progress);

  const statusLabel = breakGuard.isAutoPaused
    ? "操作検知・一時停止中"
    : timer.status === "running"
      ? theme.statusText
      : timer.status === "paused"
        ? "一時停止中"
        : "待機中";

  const latestToday = todaySessions.slice(0, 3);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      {/* Preset Quick-Switch Bar */}
      <PresetBar
        presets={presets}
        activePresetId={activePreset?.id ?? null}
        onSelect={onSelectPreset}
        onCreateClick={onCreatePresetClick}
        onEditClick={onEditPresetClick}
      />

      {/* Main Timer Card */}
      <section
        className={`relative overflow-hidden rounded-3xl border bg-slate-900/70 px-6 py-7 shadow-2xl transition-colors duration-300 ${
          breakGuard.isAutoPaused
            ? "border-amber-500/70"
            : breakGuard.isWarning
              ? "border-amber-500/50"
              : "border-slate-800/80"
        }`}
      >
        {/* Ambient Phase Glow */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -top-28 left-1/2 h-64 w-96 -translate-x-1/2 rounded-full blur-3xl transition-colors duration-700 ${
            isGuardAlert ? "bg-amber-500/18" : theme.glowBg
          }`}
        />

        {/* Top Bar: Mode Switcher + Cycle Dots */}
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-slate-800/90 bg-slate-950/70 p-1">
            {MODES.map((m) => {
              const isSelected = timer.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => timer.selectMode(m)}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-all ${
                    isSelected
                      ? MODE_THEME[m].pillActive
                      : "border-transparent text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {getModeLabel(m)}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1.5" aria-label="サイクル進捗">
              {Array.from({ length: timer.totalCycles }).map((_, idx) => {
                const cycleNum = idx + 1;
                const isDoneOrCurrent = cycleNum <= timer.currentCycle;
                return (
                  <span
                    key={cycleNum}
                    className={`h-2 w-2 rounded-full transition-colors ${
                      isDoneOrCurrent ? theme.dotActive : "bg-slate-700"
                    }`}
                  />
                );
              })}
            </div>
            <span className="text-xs font-medium tabular-nums text-slate-400">
              サイクル {timer.currentCycle} / {timer.totalCycles}
            </span>
          </div>
        </div>

        {/* Break Guard Alert / Snooze Banners */}
        {breakGuard.isAutoPaused ? (
          <div
            role="alert"
            className="relative mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/55 bg-gradient-to-r from-amber-500/15 to-rose-500/15 px-4 py-3 text-amber-100"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="text-xs font-medium leading-relaxed">
                休憩中のPC操作を検知して一時停止しています。手を止めて5秒待つと自動で再開します
              </p>
            </div>
            <button
              type="button"
              onClick={breakGuard.snoozeCurrentBreak}
              className="shrink-0 rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-100 transition-colors hover:bg-amber-500/30"
            >
              今回の休憩だけ検知を一時解除
            </button>
          </div>
        ) : breakGuard.isWarning ? (
          <div
            role="alert"
            className="relative mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/50 bg-amber-500/12 px-4 py-3 text-amber-100"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p className="text-xs font-medium leading-relaxed">
                休憩時間です！手を止めてリフレッシュしましょう
              </p>
            </div>
            <button
              type="button"
              onClick={breakGuard.snoozeCurrentBreak}
              className="shrink-0 rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-100 transition-colors hover:bg-amber-500/30"
            >
              今回の休憩だけ検知を一時解除
            </button>
          </div>
        ) : isBreakMode && breakGuard.isSnoozed && breakGuard.mode !== "off" ? (
          <div className="relative mt-4 flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/60 px-3.5 py-2 text-xs text-slate-400">
            <ShieldOff className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span>
              今回の休憩はPC操作検知を一時解除しています（次の休憩で自動復帰）
            </span>
          </div>
        ) : null}

        {/* Center: High-Visibility Circular Progress & Countdown */}
        <div className="relative my-6 flex flex-col items-center">
          <div className="relative flex h-[276px] w-[276px] items-center justify-center">
            <svg
              className="h-full w-full -rotate-90"
              viewBox="0 0 276 276"
              aria-hidden="true"
            >
              <circle
                cx="138"
                cy="138"
                r={radius}
                fill="none"
                strokeWidth="7"
                className="stroke-slate-800/90"
              />
              <circle
                cx="138"
                cy="138"
                r={radius}
                fill="none"
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                className={`${
                  breakGuard.isAutoPaused ? "stroke-amber-400" : theme.ringStroke
                } transition-[stroke-dashoffset,stroke] duration-300 ease-out`}
              />
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span
                className={`text-xs font-medium tracking-widest ${
                  breakGuard.isAutoPaused ? "text-amber-300" : "text-slate-400"
                }`}
              >
                {statusLabel}
              </span>
              <div className="mt-1.5 text-6xl font-semibold tracking-tight tabular-nums text-slate-50 sm:text-7xl">
                {formatCountdown(timer.remainingMs)}
              </div>
              {activePreset && (
                <span className="mt-2.5 max-w-[190px] truncate rounded-full border border-slate-800 bg-slate-950/70 px-3 py-0.5 text-xs text-slate-400">
                  {activePreset.name}
                </span>
              )}
            </div>
          </div>

          {/* Optional Category Tag Input */}
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-950/50 px-3 py-1.5">
            <Tag className="h-3.5 w-3.5 text-slate-500" />
            <input
              type="text"
              maxLength={24}
              value={timer.categoryTag}
              onChange={(e) => timer.setCategoryTag(e.target.value)}
              placeholder="タグ（任意：開発・学習など）"
              aria-label="カテゴリタグ"
              className="w-48 bg-transparent text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Action Controls */}
        <div className="relative flex flex-col items-center gap-3">
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={timer.reset}
              title="現在のフェーズをリセット"
              className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-800 bg-slate-950/70 text-slate-400 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-slate-100"
              aria-label="リセット"
            >
              <RotateCcw className="h-5 w-5" />
            </button>

            {timer.status === "running" ? (
              <button
                type="button"
                onClick={timer.pause}
                className="flex h-12 min-w-[164px] items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-slate-800 px-6 text-sm font-semibold text-slate-100 shadow-lg transition-all hover:bg-slate-700"
              >
                <Pause className="h-4 w-4 fill-current" />
                <span>一時停止</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={timer.status === "paused" ? timer.resume : timer.start}
                disabled={!activePreset}
                className={`flex h-12 min-w-[164px] items-center justify-center gap-2 rounded-2xl px-6 text-sm font-semibold text-white shadow-lg transition-all disabled:opacity-40 ${theme.ctaBg}`}
              >
                <Play className="h-4 w-4 fill-current" />
                <span>{timer.status === "paused" ? "再開" : "開始"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={timer.skip}
              title="次のフェーズへスキップ"
              className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-800 bg-slate-950/70 text-slate-400 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-slate-100"
              aria-label="次フェーズへスキップ"
            >
              <SkipForward className="h-5 w-5" />
            </button>
          </div>

          {/* Early Finish & Record button when session has active progress */}
          {timer.status !== "idle" && timer.elapsedActiveSeconds >= 1 && (
            <button
              type="button"
              onClick={() => void timer.finishEarly()}
              className="flex items-center gap-1.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/20"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>
                途中終了して記録（{formatDurationJa(timer.elapsedActiveSeconds)}）
              </span>
            </button>
          )}
        </div>
      </section>

      {/* Compact Today's Record Strip */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/50 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <h2 className="text-xs font-semibold tracking-wide text-slate-400">
              本日の記録
            </h2>
            <div className="flex items-center gap-4 text-xs">
              <span className="text-slate-400">
                合計作業:{" "}
                <strong className="font-semibold tabular-nums text-slate-100">
                  {formatSummaryDurationJa(todaySummary.totalWorkSeconds)}
                </strong>
              </span>
              <span className="text-slate-400">
                完了作業:{" "}
                <strong className="font-semibold tabular-nums text-slate-100">
                  {todaySummary.completedWorkCount}回
                </strong>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenHistoryTab}
            className="flex items-center gap-1 text-xs font-medium text-indigo-400 transition-colors hover:text-indigo-300"
          >
            <span>履歴をすべて見る</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {latestToday.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-800/70 pt-3">
            {latestToday.map((s) => (
              <div
                key={s.id}
                className="flex items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-2.5 py-1 text-xs"
              >
                <span
                  className={
                    s.mode === "work"
                      ? "text-indigo-400"
                      : s.mode === "break"
                        ? "text-emerald-400"
                        : "text-violet-400"
                  }
                >
                  {getModeLabel(s.mode)}
                </span>
                <span className="tabular-nums text-slate-300">
                  {formatDurationJa(s.actual_seconds)}
                </span>
                <span className="tabular-nums text-slate-500">
                  {formatTimeHHMM(s.started_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

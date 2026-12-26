import { useEffect } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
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
import {
  AUTO_RESUME_IDLE_THRESHOLD_MS,
  type BreakGuardController,
} from "./useBreakGuard";
import { getModeLabel, type TimerController } from "./useTimer";

interface TimerViewProps {
  presets: Preset[];
  activePreset: Preset | null;
  timer: TimerController;
  breakGuard: BreakGuardController;
  /** 10 秒前予告カウントダウン残り秒数（非アクティブ時は null） */
  preCountdownSeconds: number | null;
  /** 実行中の作業フェーズを +5 分延長するコールバック */
  onExtendWorkByFiveMinutes: () => void;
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
  preCountdownSeconds,
  onExtendWorkByFiveMinutes,
  todaySummary,
  todaySessions,
  onSelectPreset,
  onCreatePresetClick,
  onEditPresetClick,
  onOpenHistoryTab,
}: TimerViewProps) {
  const theme = MODE_THEME[timer.mode];
  const isBreakMode = timer.mode === "break" || timer.mode === "long_break";
  const isGuardActiveForBreak = isBreakMode && breakGuard.mode !== "off";
  const isGuardAlert = breakGuard.isAutoPaused || breakGuard.isWarning;

  // 休憩監視中（猶予外・スヌーズ外・未警告・未自動停止）に操作スコアが 1 以上になったら
  // 自動停止・警告の発動前にユーザーへ気づきを与える「予兆ゲージ」を表示する
  const showPreWarningGauge =
    isGuardActiveForBreak &&
    timer.status === "running" &&
    !breakGuard.isInGracePeriod &&
    !breakGuard.isSnoozed &&
    !breakGuard.isAutoPaused &&
    !breakGuard.isWarning &&
    breakGuard.activityScore > 0;

  const preWarningPercent = Math.min(
    100,
    Math.max(
      0,
      (breakGuard.activityScore / Math.max(1, breakGuard.threshold)) * 100,
    ),
  );

  // 厳格モード自動一時停止中の残り再開秒数と進捗率（0% -> 100% へ伸び、操作で 0%・5秒へ戻る）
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
              : showPreWarningGauge
                ? "border-amber-500/35"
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

        {/* Break Guard Alert / Snooze / Pre-Snooze & Pre-Warning Controls */}
        {breakGuard.isAutoPaused ? (
          <div
            role="alert"
            className="relative mt-4 flex flex-col gap-3 rounded-2xl border border-amber-500/55 bg-gradient-to-r from-amber-500/15 to-rose-500/15 px-4 py-3.5 text-amber-100"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold leading-relaxed text-amber-100">
                    休憩中のPC操作を検知して一時停止しています
                  </p>
                  <p className="text-xs tabular-nums text-amber-200/95">
                    手を止めて自動再開まで：
                    <strong className="ml-1 font-bold text-amber-50">
                      あと {autoResumeSeconds} 秒
                    </strong>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={breakGuard.snoozeCurrentBreak}
                  className="shrink-0 rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-100 transition-colors hover:bg-amber-500/30"
                >
                  今回の休憩だけ解除
                </button>
                <button
                  type="button"
                  onClick={timer.skip}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950/60 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-900 hover:text-slate-100"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  <span>休憩をスキップして作業へ</span>
                </button>
              </div>
            </div>

            {/* 5秒連続無操作の進捗を 250ms 間隔でリアルタイム描画し、マウスが動いてリセットされたことも即座に可視化する */}
            <div
              aria-hidden="true"
              className="h-1.5 w-full overflow-hidden rounded-full bg-slate-950/75"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-[width] duration-200 ease-out"
                style={{ width: `${autoResumeProgressPercent}%` }}
              />
            </div>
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
              今回の休憩だけ解除
            </button>
          </div>
        ) : isGuardActiveForBreak && breakGuard.isSnoozed ? (
          <div className="relative mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-700/80 bg-slate-950/60 px-3.5 py-2 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <ShieldOff className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              <span>
                今回の休憩はPC操作検知を一時解除しています（次の休憩で自動復帰）
              </span>
            </div>
            {/* 誤って解除した場合や用事が終わった場合に、同じ休憩のまま即座に監視へ戻せる往復ボタン */}
            <button
              type="button"
              onClick={breakGuard.unsnoozeCurrentBreak}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>検知を再開する</span>
            </button>
          </div>
        ) : isGuardActiveForBreak ? (
          <div
            className={`relative mt-4 flex flex-col gap-2 rounded-xl border px-3.5 py-2 transition-colors duration-300 ${
              showPreWarningGauge
                ? "border-amber-500/40 bg-amber-500/10"
                : "border-slate-800/80 bg-slate-950/50"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                {showPreWarningGauge ? (
                  <>
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span className="font-medium tabular-nums text-amber-200">
                      操作を検知中 ({breakGuard.activityScore}/
                      {breakGuard.threshold})
                    </span>
                    <span className="hidden text-[11px] text-amber-300/75 sm:inline">
                      {breakGuard.mode === "strict"
                        ? "このまま続くと一時停止します"
                        : "このまま続くと警告を表示します"}
                    </span>
                  </>
                ) : breakGuard.isInGracePeriod ? (
                  <>
                    <Shield className="h-3.5 w-3.5 shrink-0 text-emerald-400/70" />
                    <span className="text-slate-400">
                      PC操作ガード猶予中（開始・再開直後）
                    </span>
                  </>
                ) : timer.status === "running" ? (
                  <>
                    <Shield className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="text-slate-300">
                      PC操作ガード監視中（
                      {breakGuard.mode === "strict" ? "厳格" : "警告のみ"}）
                    </span>
                  </>
                ) : timer.status === "paused" ? (
                  <>
                    <Shield className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span className="text-slate-400">
                      PC操作ガード待機中（手動一時停止中）
                    </span>
                  </>
                ) : (
                  <>
                    <Shield className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span className="text-slate-400">
                      PC操作ガード待機中（開始で監視ON）
                    </span>
                  </>
                )}
              </div>

              {/* 警告が出る前でも「この休憩だけはPC作業が必要」なときに事前スヌーズできる操作ボタン */}
              <button
                type="button"
                onClick={breakGuard.snoozeCurrentBreak}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-200"
              >
                <ShieldOff className="h-3 w-3" />
                <span>今回だけ解除</span>
              </button>
            </div>

            {/* 自動停止／警告の前に手を止めるきっかけを作る控えめなアンバー色の予兆ゲージ */}
            {showPreWarningGauge && (
              <div
                aria-hidden="true"
                className="h-1.5 w-full overflow-hidden rounded-full bg-slate-950/80"
              >
                <div
                  className="h-full rounded-full bg-amber-400 transition-[width] duration-300 ease-out"
                  style={{ width: `${preWarningPercent}%` }}
                />
              </div>
            )}
          </div>
        ) : null}

        {/* 10 秒前予告カウントダウンインジケータ（作業中なら +5 分延長ショートカット付き） */}
        {preCountdownSeconds !== null && timer.status === "running" && (
          <div
            role="status"
            className={`relative mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2 text-xs transition-colors ${
              timer.mode === "work"
                ? "border-indigo-500/40 bg-indigo-500/12 text-indigo-100"
                : "border-emerald-500/40 bg-emerald-500/12 text-emerald-100"
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2 w-2 animate-pulse rounded-full ${
                  timer.mode === "work" ? "bg-indigo-400" : "bg-emerald-400"
                }`}
              />
              <span className="font-medium tabular-nums">
                {timer.mode === "work"
                  ? `まもなく休憩に入ります（あと ${preCountdownSeconds} 秒）`
                  : `まもなく作業を再開します（あと ${preCountdownSeconds} 秒）`}
              </span>
            </div>

            {timer.mode === "work" && (
              <button
                type="button"
                onClick={onExtendWorkByFiveMinutes}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-indigo-400/45 bg-indigo-500/20 px-2.5 py-1 text-xs font-semibold text-indigo-100 transition-colors hover:bg-indigo-500/35"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>5分延長</span>
              </button>
            )}
          </div>
        )}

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

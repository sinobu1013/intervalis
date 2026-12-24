import { CheckCircle2, Clock, Coffee } from "lucide-react";
import { formatSummaryDurationJa } from "../../lib/datetime";
import type { DailySummary } from "../../types";

interface TodaySummaryCardsProps {
  summary: DailySummary;
}

export function TodaySummaryCards({ summary }: TodaySummaryCardsProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <div className="flex items-center justify-between text-slate-400">
          <span className="text-xs font-medium tracking-wide">
            本日の合計作業時間
          </span>
          <Clock className="h-4 w-4 text-indigo-400" />
        </div>
        <div className="mt-2.5 text-2xl font-semibold tabular-nums text-slate-100">
          {formatSummaryDurationJa(summary.totalWorkSeconds)}
        </div>
        <p className="mt-1 text-xs text-slate-500">
          途中終了の実績時間も含みます
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <div className="flex items-center justify-between text-slate-400">
          <span className="text-xs font-medium tracking-wide">
            完了した作業セッション
          </span>
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
        </div>
        <div className="mt-2.5 text-2xl font-semibold tabular-nums text-slate-100">
          {summary.completedWorkCount}
          <span className="ml-1 text-sm font-normal text-slate-400">回</span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          全フェーズ完了: {summary.completedSessionsCount}回
        </p>
      </div>

      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <div className="flex items-center justify-between text-slate-400">
          <span className="text-xs font-medium tracking-wide">
            本日の合計休憩時間
          </span>
          <Coffee className="h-4 w-4 text-violet-400" />
        </div>
        <div className="mt-2.5 text-2xl font-semibold tabular-nums text-slate-100">
          {formatSummaryDurationJa(summary.totalBreakSeconds)}
        </div>
        <p className="mt-1 text-xs text-slate-500">短休憩・長休憩の合計</p>
      </div>
    </div>
  );
}

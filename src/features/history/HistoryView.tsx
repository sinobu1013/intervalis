import { useState } from "react";
import type { DailySummary, Session } from "../../types";
import { SessionList } from "./SessionList";
import { TodaySummaryCards } from "./TodaySummaryCards";

interface HistoryViewProps {
  todaySummary: DailySummary;
  todaySessions: Session[];
  recentSessions: Session[];
  onDeleteSession: (id: number) => Promise<void>;
}

export function HistoryView({
  todaySummary,
  todaySessions,
  recentSessions,
  onDeleteSession,
}: HistoryViewProps) {
  const [scope, setScope] = useState<"today" | "recent">("today");

  const visibleSessions = scope === "today" ? todaySessions : recentSessions;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <TodaySummaryCards summary={todaySummary} />

      {/* Step 3 Analytics Widgets Slot (daily/weekly charts, tag breakdown, heatmap) */}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-wide text-slate-200">
            セッション履歴
          </h2>

          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900/80 p-1 text-xs">
            <button
              type="button"
              onClick={() => setScope("today")}
              className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                scope === "today"
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              本日 ({todaySessions.length})
            </button>
            <button
              type="button"
              onClick={() => setScope("recent")}
              className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                scope === "recent"
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              最近の履歴 ({recentSessions.length})
            </button>
          </div>
        </div>

        <SessionList
          sessions={visibleSessions}
          showDate={scope === "recent"}
          onDeleteSession={(id) => void onDeleteSession(id)}
          emptyMessage={
            scope === "today"
              ? "本日のセッション記録はまだありません。タイマーを完了または途中終了すると自動で記録されます。"
              : "セッション履歴はまだありません。"
          }
        />
      </section>
    </div>
  );
}

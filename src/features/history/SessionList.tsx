import { Trash2 } from "lucide-react";
import {
  formatDateMMDD,
  formatDurationJa,
  formatTimeHHMM,
} from "../../lib/datetime";
import type { Session, TimerMode } from "../../types";

interface SessionListProps {
  sessions: Session[];
  showDate?: boolean;
  onDeleteSession?: (id: number) => void;
  emptyMessage?: string;
}

const MODE_STYLE: Record<TimerMode, { label: string; badgeClass: string }> = {
  work: {
    label: "作業",
    badgeClass: "border-indigo-500/30 bg-indigo-500/15 text-indigo-300",
  },
  break: {
    label: "短休憩",
    badgeClass: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
  },
  long_break: {
    label: "長休憩",
    badgeClass: "border-violet-500/30 bg-violet-500/15 text-violet-300",
  },
};

export function SessionList({
  sessions,
  showDate = false,
  onDeleteSession,
  emptyMessage = "本日のセッション記録はまだありません。タイマーを完了すると自動で記録されます。",
}: SessionListProps) {
  if (sessions.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 px-6 py-10 text-center text-sm text-slate-500">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="divide-y divide-slate-800/70 overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/60">
      {sessions.map((session) => {
        const modeInfo = MODE_STYLE[session.mode];
        const isCompleted = session.status === "completed";

        return (
          <div
            key={session.id}
            className="group flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-slate-800/35"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className={`inline-flex shrink-0 items-center rounded-lg border px-2.5 py-0.5 text-xs font-medium ${modeInfo.badgeClass}`}
              >
                {modeInfo.label}
              </span>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium text-slate-200">
                    {session.preset_name_snapshot}
                  </span>
                  {session.category_tag && (
                    <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-400">
                      #{session.category_tag}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs tabular-nums text-slate-500">
                  {showDate && (
                    <span className="mr-1.5 text-slate-400">
                      {formatDateMMDD(session.started_at)}
                    </span>
                  )}
                  {formatTimeHHMM(session.started_at)} –{" "}
                  {formatTimeHHMM(session.ended_at)}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-sm font-medium tabular-nums text-slate-200">
                {formatDurationJa(session.actual_seconds)}
              </span>

              <span
                className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                  isCompleted
                    ? "bg-emerald-500/10 text-emerald-400"
                    : "bg-amber-500/10 text-amber-400"
                }`}
              >
                {isCompleted ? "完了" : "途中終了"}
              </span>

              {onDeleteSession && (
                <button
                  type="button"
                  onClick={() => onDeleteSession(session.id)}
                  title="この記録を削除"
                  aria-label="この記録を削除"
                  className="rounded-lg p-1.5 text-slate-600 opacity-0 transition-all hover:bg-rose-500/10 hover:text-rose-400 group-hover:opacity-100 focus:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

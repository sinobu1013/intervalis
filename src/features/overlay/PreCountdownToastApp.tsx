import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { Plus, X } from "lucide-react";
import type { TimerMode } from "../../types";
import {
  PRE_COUNTDOWN_DISMISS_EVENT,
  PRE_COUNTDOWN_EXTEND_EVENT,
  PRE_COUNTDOWN_READY_EVENT,
  PRE_COUNTDOWN_STATE_EVENT,
  type PreCountdownStatePayload,
} from "./overlayEvents";

function getModeLabel(mode: TimerMode): string {
  switch (mode) {
    case "work":
      return "作業";
    case "break":
      return "短休憩";
    case "long_break":
      return "長休憩";
  }
}

const INITIAL_STATE: PreCountdownStatePayload = {
  remainingSeconds: 10,
  currentMode: "work",
  nextMode: "break",
  canExtend: true,
  presetName: "Intervalis",
};

/**
 * 10 秒前予告カウントダウン用のコンパクト右下小窓（320×104 論理 px）。
 *
 * `src/main.tsx` から `?view=pre-countdown-toast` で直接マウントされ、
 * SQLite や `useTimer` を二重起動せず表示と操作通知のみを行う。
 * Rust 側で `focused(false)` 指定により生成されるため、作業中アプリのフォーカスを奪わない。
 */
export function PreCountdownToastApp() {
  const [state, setState] = useState<PreCountdownStatePayload>(INITIAL_STATE);

  useEffect(() => {
    if (!isTauri()) return;

    let disposed = false;
    let unlisten: (() => void) | null = null;

    const setup = async () => {
      try {
        const stopListening = await listen<PreCountdownStatePayload>(
          PRE_COUNTDOWN_STATE_EVENT,
          ({ payload }) => {
            if (disposed) return;
            setState(payload);
          },
        );

        if (disposed) {
          stopListening();
          return;
        }
        unlisten = stopListening;

        await emitTo("main", PRE_COUNTDOWN_READY_EVENT, {});
      } catch (err) {
        console.warn("Failed to initialize pre-countdown toast bridge:", err);
      }
    };

    void setup();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleExtendFiveMinutes = () => {
    if (!isTauri()) return;
    void emitTo("main", PRE_COUNTDOWN_EXTEND_EVENT, { addSeconds: 300 }).catch(
      () => {},
    );
    void invoke("close_pre_countdown_toast").catch(() => {});
  };

  const handleDismissToast = () => {
    if (!isTauri()) return;
    void emitTo("main", PRE_COUNTDOWN_DISMISS_EVENT, {}).catch(() => {});
    void invoke("close_pre_countdown_toast").catch(() => {});
  };

  const isWork = state.currentMode === "work";
  const progressPercent = Math.min(
    100,
    Math.max(0, (state.remainingSeconds / 10) * 100),
  );

  return (
    <div
      className={`relative flex h-screen w-screen select-none flex-col justify-between overflow-hidden border bg-slate-950 px-3.5 py-2.5 text-slate-100 ${
        isWork ? "border-indigo-500/50" : "border-emerald-500/50"
      }`}
    >
      {/* 上端 2px の 10 秒カウントダウン進捗バー */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-slate-900"
      >
        <div
          className={`h-full transition-[width] duration-300 ease-linear ${
            isWork ? "bg-indigo-400" : "bg-emerald-400"
          }`}
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* 上段：タイトル + 閉じるボタン（タイマーは継続） */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 animate-pulse rounded-full ${
              isWork ? "bg-indigo-400" : "bg-emerald-400"
            }`}
          />
          <span
            className={`truncate text-xs font-semibold ${
              isWork ? "text-indigo-200" : "text-emerald-200"
            }`}
          >
            {isWork ? "まもなく休憩です" : "まもなく作業再開です"}
          </span>
        </div>

        <button
          type="button"
          onClick={handleDismissToast}
          aria-label="予告ウィンドウを閉じる"
          title="閉じる（タイマーは継続します）"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 下段：残り秒数 + 作業中のみの「+5分延長」ボタン */}
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span className="text-[11px] text-slate-400">あと</span>
            <span className="text-2xl font-bold leading-none tabular-nums text-slate-50">
              {state.remainingSeconds}
            </span>
            <span className="text-xs font-medium text-slate-300">秒</span>
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500">
            次：{getModeLabel(state.nextMode)} ・ {state.presetName}
          </div>
        </div>

        {state.canExtend && (
          <button
            type="button"
            onClick={handleExtendFiveMinutes}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-indigo-400/45 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-500"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>5分延長</span>
          </button>
        )}
      </div>
    </div>
  );
}

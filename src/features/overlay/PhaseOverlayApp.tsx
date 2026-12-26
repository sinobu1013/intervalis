import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import {
  Clock,
  Coffee,
  FlaskConical,
  Monitor,
  ShieldAlert,
  Sparkles,
  Timer as TimerIcon,
} from "lucide-react";
import { formatCountdown, formatTimeHHMMSS } from "../../lib/datetime";
import type { PhaseOverlayKind, TimerMode } from "../../types";
import {
  PHASE_OVERLAY_DISMISS_EVENT,
  PHASE_OVERLAY_READY_EVENT,
  PHASE_OVERLAY_STATE_EVENT,
  type PhaseOverlayStatePayload,
} from "./overlayEvents";

/** 緊急脱出用の Escape 連打判定ウィンドウ（ms）と必要回数 */
const ESCAPE_BURST_WINDOW_MS = 2000;
const ESCAPE_BURST_REQUIRED_COUNT = 5;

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

/**
 * URL クエリ（`?view=phase-overlay&monitor=0&kind=work_ended&test=0`）から初期フォールバック状態を生成する。
 * メインウィンドウから `phase-overlay:state` が届くまでの数ミリ秒間でも、
 * 正しいテーマ配色と 1 秒誤クリック防止ガード（`dismissGuardActive: true`）を維持する。
 */
function buildInitialStateFromQuery(): {
  monitorIndex: number;
  initialState: PhaseOverlayStatePayload;
} {
  const params = new URLSearchParams(window.location.search);
  const rawMonitor = Number(params.get("monitor") ?? "0");
  const monitorIndex =
    Number.isInteger(rawMonitor) && rawMonitor >= 0 ? rawMonitor : 0;
  const kind: PhaseOverlayKind =
    params.get("kind") === "break_ended" ? "break_ended" : "work_ended";
  const isTest = params.get("test") === "1";

  return {
    monitorIndex,
    initialState: {
      kind,
      isTest,
      currentTimeText: formatTimeHHMMSS(new Date()),
      nextMode: kind === "work_ended" ? "break" : "work",
      nextRemainingMs: kind === "work_ended" ? 5 * 60_000 : 25 * 60_000,
      timerStatus: "idle",
      presetName: "Intervalis",
      currentCycle: 1,
      totalCycles: 4,
      autoCloseRemainingSec: isTest ? 15 : 90,
      dismissGuardActive: true,
    },
  };
}

/**
 * マルチモニター対応・全画面最前面通知オーバーレイ（通知幕）用の軽量ルートコンポーネント。
 *
 * `src/main.tsx` から `?view=phase-overlay` で直接マウントされるため、
 * SQLite・`useTimer`・`useBreakGuard` を一切起動せずに軽量動作する。
 * 描画安定性を最優先し、OS レベル透過には依存しない目に優しいダーク基調の不透明 UI としている。
 */
export function PhaseOverlayApp() {
  const [{ monitorIndex, initialState }] = useState(buildInitialStateFromQuery);
  const [state, setState] = useState<PhaseOverlayStatePayload>(initialState);

  const stateRef = useRef<PhaseOverlayStatePayload>(state);
  const dismissedRef = useRef<boolean>(false);
  const escapeTimestampsRef = useRef<number[]>([]);

  stateRef.current = state;

  /**
   * 全モニターのオーバーレイを一括終了する。
   * - `force === false`（通常クリック・Space・Enter）：出現 1.0 秒ガード中（`dismissGuardActive === true`）は無視する。
   * - `force === true`（緊急脱出 `Ctrl+Shift+Alt+E` / `Esc` 5回連打）：ガード中でも無条件で即閉じる。
   */
  const requestDismiss = useCallback((force: boolean) => {
    if (dismissedRef.current) return;
    if (!force && stateRef.current.dismissGuardActive) return;

    dismissedRef.current = true;
    if (!isTauri()) return;

    void emitTo("main", PHASE_OVERLAY_DISMISS_EVENT, { force }).catch(() => {
      // メイン側へ届かなくても直下の Rust コマンドで全オーバーレイを確実に閉じる
    });
    void invoke("close_phase_overlays").catch(() => {
      // 自身の破棄に伴う IPC 切断エラーは無視する
    });
  }, []);

  // メインウィンドウからの状態同期イベントを購読し、準備完了を通知して即時スナップショットを受け取る
  useEffect(() => {
    if (!isTauri()) return;

    let disposed = false;
    let unlisten: (() => void) | null = null;

    const setup = async () => {
      try {
        const stopListening = await listen<PhaseOverlayStatePayload>(
          PHASE_OVERLAY_STATE_EVENT,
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

        await emitTo("main", PHASE_OVERLAY_READY_EVENT, { monitorIndex });
      } catch (err) {
        console.warn("Failed to initialize phase overlay event bridge:", err);
      }
    };

    void setup();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [monitorIndex]);

  // キーボード操作（緊急脱出 2 種 + 1 秒ガード後の Space / Enter 終了）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // 緊急脱出 1: Ctrl + Shift + Alt + E（1 秒ガード中でも無条件で即閉じる）
      if (
        e.ctrlKey &&
        e.shiftKey &&
        e.altKey &&
        !e.metaKey &&
        (e.code === "KeyE" || e.key.toLowerCase() === "e")
      ) {
        e.preventDefault();
        requestDismiss(true);
        return;
      }

      // 緊急脱出 2: 2 秒以内に Escape を 5 回連打（1 秒ガード中でも無条件で即閉じる）
      if (e.key === "Escape" && !e.repeat) {
        const now = performance.now();
        const recent = escapeTimestampsRef.current.filter(
          (ts) => now - ts <= ESCAPE_BURST_WINDOW_MS,
        );
        recent.push(now);
        escapeTimestampsRef.current = recent;

        if (recent.length >= ESCAPE_BURST_REQUIRED_COUNT) {
          e.preventDefault();
          requestDismiss(true);
        }
        return;
      }

      // 通常終了: Space / Enter（1 秒ガード解除後のみ有効）
      if (
        !e.repeat &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.code === "Space" || e.code === "Enter" || e.key === "Enter")
      ) {
        e.preventDefault();
        requestDismiss(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [requestDismiss]);

  const isWorkEnded = state.kind === "work_ended";
  const nextStatusLabel =
    state.timerStatus === "running"
      ? "自動カウント中"
      : state.timerStatus === "paused"
        ? "一時停止中"
        : "待機中";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isWorkEnded ? "作業終了のお知らせ" : "休憩終了のお知らせ"}
      onClick={() => requestDismiss(false)}
      className={`relative flex h-screen w-screen select-none flex-col justify-between overflow-hidden bg-slate-950 p-8 text-slate-100 sm:p-12 ${
        state.dismissGuardActive ? "cursor-default" : "cursor-pointer"
      }`}
    >
      {/* 目に優しい落ち着いたダーク基調アンビエントグラデーション（OS 透過不使用） */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 ${
          isWorkEnded
            ? "bg-gradient-to-br from-emerald-950/55 via-slate-950 to-teal-950/45"
            : "bg-gradient-to-br from-indigo-950/60 via-slate-950 to-sky-950/45"
        }`}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute left-1/2 top-1/2 h-[34rem] w-[34rem] -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl ${
          isWorkEnded ? "bg-emerald-500/12" : "bg-indigo-500/14"
        }`}
      />

      {/* 上部バー：ブランド・テストバッジ・自動クローズ安全装置カウント */}
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl ring-1 ${
              isWorkEnded
                ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30"
                : "bg-indigo-500/15 text-indigo-300 ring-indigo-500/30"
            }`}
          >
            <TimerIcon className="h-4.5 w-4.5" />
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold tracking-tight text-slate-200">
              Intervalis
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900/80 px-2.5 py-0.5 text-[11px] text-slate-400">
              <Monitor className="h-3 w-3" />
              <span>ディスプレイ {monitorIndex + 1}</span>
            </span>
          </div>
        </div>

        {state.isTest && (
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/50 bg-amber-500/15 px-4 py-1.5 text-xs font-semibold text-amber-200 shadow-sm">
            <FlaskConical className="h-3.5 w-3.5 text-amber-300" />
            <span>テストプレビュー中（実際のタイマー・履歴には影響しません）</span>
          </div>
        )}

        <div className="rounded-full border border-slate-800/90 bg-slate-900/85 px-4 py-1.5 text-xs tabular-nums text-slate-300">
          操作がない場合、あと{" "}
          <strong className="font-semibold text-slate-100">
            {state.autoCloseRemainingSec}
          </strong>{" "}
          秒で自動的に閉じます
        </div>
      </header>

      {/* 中央ヒーロー領域：フェーズ切替メッセージ + 現在時刻 + 次フェーズ時間 */}
      <main className="relative z-10 mx-auto flex w-full max-w-4xl flex-col items-center text-center">
        <div
          className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold tracking-wide ${
            isWorkEnded
              ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
              : "border-indigo-500/35 bg-indigo-500/15 text-indigo-200"
          }`}
        >
          {isWorkEnded ? (
            <Coffee className="h-4 w-4 text-emerald-300" />
          ) : (
            <Sparkles className="h-4 w-4 text-indigo-300" />
          )}
          <span>
            {isWorkEnded
              ? "作業お疲れさまでした — 休憩時間です"
              : "休憩が終了しました — 次の作業を始めましょう"}
          </span>
        </div>

        <h1 className="mt-5 text-3xl font-bold tracking-tight text-slate-50 sm:text-5xl">
          {isWorkEnded
            ? "画面から目を離してリフレッシュ"
            : "次の集中セッションへ切り替え"}
        </h1>

        <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-400 sm:text-base">
          {isWorkEnded
            ? "深呼吸やストレッチをして、肩と目の疲れをリセットしましょう。"
            : "準備ができたら画面をクリックして、次の作業をスタートしてください。"}
        </p>

        {/* 時間系情報カード（現在時刻 + 次フェーズ残り/予定時間） */}
        <div className="mt-8 grid w-full max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-3xl border border-slate-800/90 bg-slate-900/80 px-6 py-7 shadow-2xl">
            <div className="flex items-center justify-center gap-2 text-xs font-medium tracking-wider text-slate-400">
              <Clock className="h-4 w-4 text-slate-400" />
              <span>現在時刻</span>
            </div>
            <div className="mt-3 text-5xl font-semibold tracking-tight tabular-nums text-slate-50 sm:text-6xl">
              {state.currentTimeText}
            </div>
          </div>

          <div
            className={`rounded-3xl border bg-slate-900/80 px-6 py-7 shadow-2xl ${
              isWorkEnded ? "border-emerald-500/30" : "border-indigo-500/30"
            }`}
          >
            <div className="flex items-center justify-center gap-2 text-xs font-medium">
              <span
                className={isWorkEnded ? "text-emerald-300" : "text-indigo-300"}
              >
                次のフェーズ：{getModeLabel(state.nextMode)}
              </span>
              <span className="rounded-full border border-slate-700/80 bg-slate-950/70 px-2.5 py-0.5 text-[11px] text-slate-300">
                {nextStatusLabel}
              </span>
            </div>
            <div
              className={`mt-3 text-5xl font-semibold tracking-tight tabular-nums sm:text-6xl ${
                isWorkEnded ? "text-emerald-200" : "text-indigo-200"
              }`}
            >
              {formatCountdown(state.nextRemainingMs)}
            </div>
          </div>
        </div>

        {/* プリセット名・サイクル情報 */}
        <div className="mt-5 inline-flex items-center gap-2.5 rounded-full border border-slate-800 bg-slate-900/75 px-4 py-1.5 text-xs text-slate-300">
          <span className="font-medium text-slate-100">{state.presetName}</span>
          <span className="text-slate-600">・</span>
          <span className="tabular-nums text-slate-300">
            サイクル {state.currentCycle} / {state.totalCycles}
          </span>
        </div>
      </main>

      {/* 下部案内：1 秒誤クリック防止ガード表示 -> クローズ案内 + 緊急脱出キー */}
      <footer className="relative z-10 flex flex-col items-center gap-3 text-center">
        <div
          className={`inline-flex items-center gap-2.5 rounded-2xl border px-6 py-3 text-sm font-medium transition-all duration-300 ${
            state.dismissGuardActive
              ? "border-slate-800 bg-slate-900/70 text-slate-400"
              : isWorkEnded
                ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-100 shadow-lg shadow-emerald-950/40"
                : "border-indigo-500/45 bg-indigo-500/15 text-indigo-100 shadow-lg shadow-indigo-950/40"
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              state.dismissGuardActive
                ? "bg-slate-500"
                : isWorkEnded
                  ? "animate-pulse bg-emerald-400"
                  : "animate-pulse bg-indigo-400"
            }`}
          />
          <span>
            {state.dismissGuardActive
              ? "通知を表示中..."
              : "画面のどこかをクリック（または Space / Enter）で閉じる"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <ShieldAlert className="h-3.5 w-3.5 text-slate-600" />
          <span>緊急脱出: Ctrl + Shift + Alt + E / Esc 5回連打</span>
        </div>
      </footer>
    </div>
  );
}

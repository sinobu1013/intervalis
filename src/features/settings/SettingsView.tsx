import { useState } from "react";
import { Bell, CircleHelp, Database, ShieldAlert, Volume2 } from "lucide-react";
import type {
  AppSettings,
  BreakGuardMode,
  BreakGuardSensitivity,
  ChimeType,
} from "../../types";
import { sendDesktopNotification } from "../timer/notification";
import { playChime, unlockAudioContext } from "../timer/sound";
import { BreakGuardHelpModal } from "./BreakGuardHelpModal";

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
}

const CHIME_OPTIONS: Array<{ value: ChimeType; label: string; desc: string }> = [
  { value: "soft", label: "ソフト", desc: "落ち着いた和音チャイム" },
  { value: "bright", label: "クリア", desc: "明瞭で爽やかなベル音" },
  { value: "gentle", label: "ジェントル", desc: "低めで穏やかな余韻" },
];

const BREAK_GUARD_MODE_OPTIONS: Array<{
  value: BreakGuardMode;
  label: string;
  desc: string;
}> = [
  {
    value: "strict",
    label: "厳格モード（推奨）",
    desc: "PC操作検知で休憩タイマーを自動一時停止。5秒無操作で自動再開",
  },
  {
    value: "warn",
    label: "警告のみ",
    desc: "タイマーは止めず、通知・警告音・バナーでリマインド（30秒間隔）",
  },
  {
    value: "off",
    label: "無効",
    desc: "休憩中のPC操作を監視しない",
  },
];

const BREAK_GUARD_SENSITIVITY_OPTIONS: Array<{
  value: BreakGuardSensitivity;
  label: string;
  desc: string;
}> = [
  { value: "high", label: "高感度", desc: "連続操作 約6秒で検知" },
  { value: "normal", label: "標準", desc: "連続操作 約10秒で検知（デフォルト）" },
  { value: "low", label: "低感度", desc: "連続操作 約16秒で検知" },
];

export function SettingsView({
  settings,
  onUpdateSettings,
}: SettingsViewProps) {
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);
  const [breakGuardHelpOpen, setBreakGuardHelpOpen] = useState<boolean>(false);

  const handleTestSound = () => {
    unlockAudioContext();
    playChime("work_complete", {
      volume: Math.max(0.1, settings.volume),
      chimeType: settings.chimeType,
    });
  };

  const handleTestNotification = async () => {
    setNotifFeedback("送信中...");
    const ok = await sendDesktopNotification(
      "Intervalis — テスト通知",
      "Windows トースト通知は正常に動作しています。",
    );
    setNotifFeedback(
      ok
        ? "テスト通知を送信しました。"
        : "通知権限が許可されていないか、Tauri環境外で実行されています。",
    );
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5">
      {/* Sound Settings */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-6">
        <div className="mb-4 flex items-center gap-2.5">
          <Volume2 className="h-5 w-5 text-indigo-400" />
          <h2 className="text-base font-semibold text-slate-100">
            サウンド設定（Web Audio API）
          </h2>
        </div>

        <div className="space-y-5">
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-200">
                終了チャイム音を有効にする
              </div>
              <div className="text-xs text-slate-500">
                プリセット側で有効な場合にフェーズ終了時に再生します
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.soundEnabledGlobal}
              onChange={(e) =>
                onUpdateSettings({ soundEnabledGlobal: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-indigo-500"
            />
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-400">チャイム音量</span>
              <span className="tabular-nums text-slate-300">
                {Math.round(settings.volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(settings.volume * 100)}
              onChange={(e) =>
                onUpdateSettings({ volume: Number(e.target.value) / 100 })
              }
              className="w-full cursor-pointer accent-indigo-500"
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-400">音色タイプ</div>
            <div className="grid grid-cols-3 gap-2.5">
              {CHIME_OPTIONS.map((option) => {
                const selected = settings.chimeType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ chimeType: option.value })
                    }
                    className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? "border-indigo-500/70 bg-indigo-500/15 text-indigo-100"
                        : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="text-sm font-medium">{option.label}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {option.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={handleTestSound}
              className="rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800"
            >
              チャイムをテスト再生
            </button>
          </div>
        </div>
      </section>

      {/* Notification Settings */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-6">
        <div className="mb-4 flex items-center gap-2.5">
          <Bell className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-semibold text-slate-100">
            Windows トースト通知
          </h2>
        </div>

        <div className="space-y-4">
          <label className="flex cursor-pointer items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-slate-200">
                フェーズ終了時にデスクトップ通知を表示
              </div>
              <div className="text-xs text-slate-500">
                バックグラウンド実行中でも終了を見逃しません
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.notificationsEnabled}
              onChange={(e) =>
                onUpdateSettings({ notificationsEnabled: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-indigo-500"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleTestNotification()}
              className="rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800"
            >
              テスト通知を送信
            </button>
            {notifFeedback && (
              <span className="text-xs text-slate-400">{notifFeedback}</span>
            )}
          </div>
        </div>
      </section>

      {/* Break Guard Settings */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 text-amber-400" />
            <h2 className="text-base font-semibold text-slate-100">
              休憩無視検知（PC操作ガード）
            </h2>
          </div>

          {/* 数式と具体例で検知アルゴリズム・プライバシー設計を納得できる解説モーダルを開く */}
          <button
            type="button"
            onClick={() => setBreakGuardHelpOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-amber-500/50 hover:bg-amber-500/10 hover:text-amber-200"
          >
            <CircleHelp className="h-3.5 w-3.5 text-amber-400" />
            <span>仕組みを詳しく見る</span>
          </button>
        </div>

        <p className="mb-5 text-xs leading-relaxed text-slate-400">
          休憩フェーズ中にPC操作が続いた場合、警告または休憩タイマーの自動一時停止でお知らせします。最後の入力からの経過時間のみをメモリ上で判定し、キー内容やアプリ名の記録は一切行いません。
        </p>

        <div className="space-y-5">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-400">動作モード</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {BREAK_GUARD_MODE_OPTIONS.map((option) => {
                const selected = settings.breakGuardMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({ breakGuardMode: option.value })
                    }
                    className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? "border-amber-500/70 bg-amber-500/15 text-amber-100"
                        : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="text-sm font-medium">{option.label}</div>
                    <div className="mt-1 text-[11px] leading-relaxed text-slate-400">
                      {option.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-400">検知感度</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {BREAK_GUARD_SENSITIVITY_OPTIONS.map((option) => {
                const selected = settings.breakGuardSensitivity === option.value;
                const disabled = settings.breakGuardMode === "off";
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onUpdateSettings({ breakGuardSensitivity: option.value })
                    }
                    className={`rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      selected
                        ? "border-amber-500/70 bg-amber-500/15 text-amber-100"
                        : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="text-sm font-medium">{option.label}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {option.desc}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">
              ※ 誤検知防止のため、休憩開始から最初の10秒間（および一時解除から検知を再開した直後の3秒間）は猶予期間として検知を行いません。
            </p>
          </div>
        </div>
      </section>

      {/* Storage Info */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
          <Database className="h-4 w-4 text-slate-500" />
          <span>データ保存先</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            SQLite: <code className="text-slate-300">sqlite:intervalis.db</code>
            （アプリデータ領域）
          </span>
          <span>Intervalis v0.1.0 (Step 1 MVP)</span>
        </div>
      </section>

      {/* 休憩無視検知の詳細アルゴリズム解説モーダル */}
      <BreakGuardHelpModal
        isOpen={breakGuardHelpOpen}
        onClose={() => setBreakGuardHelpOpen(false)}
      />
    </div>
  );
}

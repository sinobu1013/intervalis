import { useState } from "react";
import {
  Bell,
  CircleHelp,
  Database,
  Monitor,
  ShieldAlert,
  Volume2,
} from "lucide-react";
import type {
  AppSettings,
  BreakGuardMode,
  BreakGuardSensitivity,
  ChimeType,
  PhaseOverlayKind,
  PhaseOverlayTrigger,
  PreCountdownSoundStyle,
} from "../../types";
import { sendDesktopNotification } from "../timer/notification";
import {
  playChime,
  playPreCountdownPreview,
  unlockAudioContext,
} from "../timer/sound";
import { BreakGuardHelpModal } from "./BreakGuardHelpModal";

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onTestPhaseOverlay: (kind: PhaseOverlayKind) => Promise<boolean>;
  isPhaseOverlayOpen: boolean;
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

const PRE_COUNTDOWN_SOUND_STYLE_OPTIONS: Array<{
  value: PreCountdownSoundStyle;
  label: string;
  desc: string;
}> = [
  {
    value: "accent",
    label: "アクセント（推奨）",
    desc: "10秒前に柔らかい予告音1回＋残り3・2・1秒で控えめカウント音",
  },
  {
    value: "tick",
    label: "ティック",
    desc: "10〜4秒は極小ティック音＋残り3・2・1秒は少し音程を上げたカウント音",
  },
];

const PHASE_OVERLAY_TRIGGER_OPTIONS: Array<{
  value: PhaseOverlayTrigger;
  label: string;
  desc: string;
}> = [
  {
    value: "both",
    label: "両方（推奨）",
    desc: "作業終了（休憩開始）と休憩終了（作業再開）の両方で表示",
  },
  {
    value: "work_end_only",
    label: "作業終了のみ",
    desc: "作業完了 → 休憩開始の合図のみ全画面表示",
  },
  {
    value: "break_end_only",
    label: "休憩終了のみ",
    desc: "休憩完了 → 作業再開の合図のみ全画面表示",
  },
];

const AUTO_CLOSE_SECONDS_OPTIONS: Array<{
  value: number;
  label: string;
  desc: string;
}> = [
  { value: 60, label: "60秒", desc: "短めに自動終了" },
  { value: 90, label: "90秒（標準）", desc: "バランスの良い既定値" },
  { value: 120, label: "120秒", desc: "離席からの復帰に余裕" },
];

export function SettingsView({
  settings,
  onUpdateSettings,
  onTestPhaseOverlay,
  isPhaseOverlayOpen,
}: SettingsViewProps) {
  const [notifFeedback, setNotifFeedback] = useState<string | null>(null);
  const [overlayTestKind, setOverlayTestKind] =
    useState<PhaseOverlayKind>("work_ended");
  const [overlayTestFeedback, setOverlayTestFeedback] = useState<string | null>(
    null,
  );
  const [breakGuardHelpOpen, setBreakGuardHelpOpen] = useState<boolean>(false);

  const handleTestSound = () => {
    unlockAudioContext();
    playChime("work_complete", {
      volume: Math.max(0.1, settings.volume),
      chimeType: settings.chimeType,
    });
  };

  const handleTestPreCountdownSound = () => {
    unlockAudioContext();
    playPreCountdownPreview(settings.preCountdownSoundStyle, {
      volume: Math.max(0.1, settings.volume),
      chimeType: settings.chimeType,
    });
  };

  const handleTestPhaseOverlay = async () => {
    setOverlayTestFeedback(null);
    const ok = await onTestPhaseOverlay(overlayTestKind);
    if (!ok) {
      setOverlayTestFeedback(
        "全画面オーバーレイのテスト表示は Tauri デスクトップアプリ実行時のみ利用できます。",
      );
    }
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

      {/* Pre-Countdown & Full-Screen Phase Overlay Settings */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-6">
        <div className="mb-3 flex items-center gap-2.5">
          <Monitor className="h-5 w-5 text-sky-400" />
          <h2 className="text-base font-semibold text-slate-100">
            予告カウントダウン ＆ 全画面通知オーバーレイ
          </h2>
        </div>

        <p className="mb-5 text-xs leading-relaxed text-slate-400">
          フェーズ終了の10秒前にフォーカスを奪わない右下小窓と控えめな予告音でお知らせし、時間到達時には全モニター最前面に落ち着いた通知幕を表示して切り替えを促します。
        </p>

        <div className="space-y-6">
          {/* 10秒前予告カウントダウン設定 */}
          <div className="space-y-4 rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
            <div className="text-xs font-semibold tracking-wide text-slate-300">
              10秒前予告カウントダウン
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-slate-200">
                  フェーズ終了10秒前の予告カウントダウンを有効にする
                </div>
                <div className="text-xs text-slate-500">
                  作業終了前は「+5分延長」ボタン付きで右下小窓・通知・画面内インジケータを表示します
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.preCountdownEnabled}
                onChange={(e) =>
                  onUpdateSettings({ preCountdownEnabled: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-indigo-500"
              />
            </label>

            <label
              className={`flex items-center justify-between gap-4 ${
                settings.preCountdownEnabled
                  ? "cursor-pointer"
                  : "cursor-not-allowed opacity-50"
              }`}
            >
              <div>
                <div className="text-sm font-medium text-slate-200">
                  10秒前カウントダウン時に予告音を鳴らす
                </div>
                <div className="text-xs text-slate-500">
                  サウンド設定の音量およびプリセットのチャイム音設定と連動します
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!settings.preCountdownEnabled}
                checked={settings.preCountdownSoundEnabled}
                onChange={(e) =>
                  onUpdateSettings({
                    preCountdownSoundEnabled: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-indigo-500 disabled:cursor-not-allowed"
              />
            </label>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-400">
                予告音スタイル
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {PRE_COUNTDOWN_SOUND_STYLE_OPTIONS.map((option) => {
                  const selected =
                    settings.preCountdownSoundStyle === option.value;
                  const disabled =
                    !settings.preCountdownEnabled ||
                    !settings.preCountdownSoundEnabled;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onUpdateSettings({
                          preCountdownSoundStyle: option.value,
                        })
                      }
                      className={`rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        selected
                          ? "border-sky-500/70 bg-sky-500/15 text-sky-100"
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

            <div>
              <button
                type="button"
                onClick={handleTestPreCountdownSound}
                className="rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800"
              >
                予告カウントダウン音をテスト再生
              </button>
            </div>
          </div>

          {/* 全画面通知オーバーレイ設定 */}
          <div className="space-y-4 rounded-xl border border-slate-800/80 bg-slate-950/40 p-4">
            <div className="text-xs font-semibold tracking-wide text-slate-300">
              全画面最前面オーバーレイ（通知幕）
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-slate-200">
                  時間到達時に全画面最前面の通知オーバーレイを表示
                </div>
                <div className="text-xs text-slate-500">
                  出現後1秒の誤クリック防止ガード・1クリック全モニター一括クローズ・自動クローズ付き
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.phaseOverlayEnabled}
                onChange={(e) =>
                  onUpdateSettings({ phaseOverlayEnabled: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-indigo-500"
              />
            </label>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-400">
                表示タイミング
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {PHASE_OVERLAY_TRIGGER_OPTIONS.map((option) => {
                  const selected = settings.phaseOverlayTrigger === option.value;
                  const disabled = !settings.phaseOverlayEnabled;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onUpdateSettings({ phaseOverlayTrigger: option.value })
                      }
                      className={`rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        selected
                          ? "border-sky-500/70 bg-sky-500/15 text-sky-100"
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

            <label
              className={`flex items-center justify-between gap-4 ${
                settings.phaseOverlayEnabled
                  ? "cursor-pointer"
                  : "cursor-not-allowed opacity-50"
              }`}
            >
              <div>
                <div className="text-sm font-medium text-slate-200">
                  接続中の全モニターに表示する
                </div>
                <div className="text-xs text-slate-500">
                  OFF にするとプライマリモニターのみに表示します（異DPIモニターでも物理座標で正確配置）
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!settings.phaseOverlayEnabled}
                checked={settings.phaseOverlayMultiMonitor}
                onChange={(e) =>
                  onUpdateSettings({
                    phaseOverlayMultiMonitor: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-indigo-500 disabled:cursor-not-allowed"
              />
            </label>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-400">
                自動クローズまでの待機時間（操作がない場合の安全装置）
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {AUTO_CLOSE_SECONDS_OPTIONS.map((option) => {
                  const selected =
                    settings.phaseOverlayAutoCloseSeconds === option.value;
                  const disabled = !settings.phaseOverlayEnabled;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        onUpdateSettings({
                          phaseOverlayAutoCloseSeconds: option.value,
                        })
                      }
                      className={`rounded-xl border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        selected
                          ? "border-sky-500/70 bg-sky-500/15 text-sky-100"
                          : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <div className="text-sm font-medium tabular-nums">
                        {option.label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {option.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 設定が OFF でも安全に事前体験できるテスト表示エリア */}
            <div className="space-y-2.5 border-t border-slate-800/80 pt-3.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950/70 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setOverlayTestKind("work_ended")}
                    className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                      overlayTestKind === "work_ended"
                        ? "bg-emerald-500/20 text-emerald-200"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    作業終了（休憩開始）
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverlayTestKind("break_ended")}
                    className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                      overlayTestKind === "break_ended"
                        ? "bg-indigo-500/20 text-indigo-200"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    休憩終了（作業再開）
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isPhaseOverlayOpen}
                  onClick={() => void handleTestPhaseOverlay()}
                  className="rounded-xl border border-sky-500/50 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  全画面オーバーレイをテスト表示
                </button>
              </div>

              {overlayTestFeedback && (
                <p className="text-xs text-amber-300">{overlayTestFeedback}</p>
              )}

              <p className="text-[11px] leading-relaxed text-slate-500">
                ※ テスト表示は設定が OFF でも実行でき、実際のタイマーや履歴（SQLite）には一切影響しません（15秒で自動クローズ）。緊急脱出は{" "}
                <code className="rounded bg-slate-900 px-1 py-0.5 text-slate-300">
                  Ctrl + Shift + Alt + E
                </code>{" "}
                または{" "}
                <code className="rounded bg-slate-900 px-1 py-0.5 text-slate-300">
                  Esc 5回連打
                </code>{" "}
                です。
              </p>
            </div>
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

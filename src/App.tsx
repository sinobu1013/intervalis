import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  Clock,
  PictureInPicture2,
  Settings,
  Timer as TimerIcon,
} from "lucide-react";
import { HistoryView } from "./features/history/HistoryView";
import { PresetModal } from "./features/presets/PresetModal";
import { SettingsView } from "./features/settings/SettingsView";
import {
  loadSettings,
  saveLastPresetId,
  saveSettings,
} from "./features/settings/settingsStorage";
import { MiniTimerView } from "./features/timer/MiniTimerView";
import { TimerView } from "./features/timer/TimerView";
import { useBreakGuard } from "./features/timer/useBreakGuard";
import { usePhaseOverlayController } from "./features/timer/usePhaseOverlayController";
import { useTimer } from "./features/timer/useTimer";
import { useWindowMode } from "./features/timer/useWindowMode";
import { formatSummaryDurationJa } from "./lib/datetime";
import {
  createPreset,
  deletePreset,
  deleteSession,
  getAllPresets,
  getRecentSessions,
  getTodaySessions,
  getTodaySummary,
  updatePreset,
} from "./lib/db";
import type {
  AppSettings,
  AppTab,
  DailySummary,
  Preset,
  PresetInput,
  Session,
} from "./types";

const EMPTY_SUMMARY: DailySummary = {
  totalWorkSeconds: 0,
  completedWorkCount: 0,
  totalBreakSeconds: 0,
  completedSessionsCount: 0,
};

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("timer");
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  const [presets, setPresets] = useState<Preset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<number | null>(null);
  const [todaySessions, setTodaySessions] = useState<Session[]>([]);
  const [recentSessions, setRecentSessions] = useState<Session[]>([]);
  const [todaySummary, setTodaySummary] = useState<DailySummary>(EMPTY_SUMMARY);

  const [loading, setLoading] = useState<boolean>(true);
  const [dbError, setDbError] = useState<string | null>(null);

  const [presetModalOpen, setPresetModalOpen] = useState<boolean>(false);
  const [editingPreset, setEditingPreset] = useState<Preset | null>(null);

  const refreshHistory = useCallback(async () => {
    const [todayList, recentList, summary] = await Promise.all([
      getTodaySessions(),
      getRecentSessions(50),
      getTodaySummary(),
    ]);
    setTodaySessions(todayList);
    setRecentSessions(recentList);
    setTodaySummary(summary);
  }, []);

  const refreshPresets = useCallback(
    async (preferredId?: number | null) => {
      const list = await getAllPresets();
      setPresets(list);

      if (list.length === 0) {
        setSelectedPresetId(null);
        return;
      }

      const candidateId = preferredId ?? selectedPresetId;
      const found =
        (candidateId != null ? list.find((p) => p.id === candidateId) : null) ??
        list.find((p) => Boolean(p.is_default)) ??
        list[0];

      setSelectedPresetId(found.id);
    },
    [selectedPresetId],
  );

  // Initial database load & restore last selected preset
  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        setLoading(true);
        setDbError(null);

        const [presetList, todayList, recentList, summary] = await Promise.all([
          getAllPresets(),
          getTodaySessions(),
          getRecentSessions(50),
          getTodaySummary(),
        ]);

        if (cancelled) return;

        setPresets(presetList);
        setTodaySessions(todayList);
        setRecentSessions(recentList);
        setTodaySummary(summary);

        if (presetList.length > 0) {
          const savedId = loadSettings().lastSelectedPresetId;
          const restored =
            (savedId != null
              ? presetList.find((p) => p.id === savedId)
              : null) ??
            presetList.find((p) => Boolean(p.is_default)) ??
            presetList[0];

          setSelectedPresetId(restored.id);
        }
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : "データベースの初期化に失敗しました。";
        setDbError(message);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) ?? presets[0] ?? null,
    [presets, selectedPresetId],
  );

  // タイマー・予告/オーバーレイ制御・休憩無視検知を App ルートにリフトアップし、
  // タブ切替やミニモード移行でも監視・通知幕の制御が途切れないようにする。
  // 一方向データフロー: useTimer -> usePhaseOverlayController -> useBreakGuard
  const timer = useTimer({
    activePreset,
    settings,
    onSessionRecorded: refreshHistory,
  });

  const phaseOverlay = usePhaseOverlayController({
    timer,
    activePreset,
    settings,
  });

  const breakGuard = useBreakGuard({
    timer,
    activePreset,
    settings,
    isPhaseOverlayOpen: phaseOverlay.isPhaseOverlayOpen,
  });

  const windowMode = useWindowMode();

  const handleEnterMiniMode = useCallback(() => {
    setPresetModalOpen(false);
    void windowMode.enterMiniMode();
  }, [windowMode]);

  // Global shortcut: Ctrl + Shift + M toggles normal <-> mini mode (disabled while typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.repeat ||
        !e.ctrlKey ||
        !e.shiftKey ||
        e.altKey ||
        e.metaKey ||
        (e.code !== "KeyM" && e.key.toLowerCase() !== "m")
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (!windowMode.isMiniMode && (loading || dbError !== null || presetModalOpen)) {
        return;
      }

      e.preventDefault();
      void windowMode.toggleWindowMode();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dbError, loading, presetModalOpen, windowMode]);

  const handleSelectPreset = useCallback((preset: Preset) => {
    setSelectedPresetId(preset.id);
    const updatedSettings = saveLastPresetId(preset.id);
    setSettings(updatedSettings);
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleSavePreset = useCallback(
    async (input: PresetInput, editingId: number | null) => {
      if (editingId != null) {
        const updated = await updatePreset(editingId, input);
        await refreshPresets(updated.id);
      } else {
        const created = await createPreset(input);
        await refreshPresets(created.id);
        const updatedSettings = saveLastPresetId(created.id);
        setSettings(updatedSettings);
      }
    },
    [refreshPresets],
  );

  const handleDeletePreset = useCallback(
    async (id: number) => {
      await deletePreset(id);
      const nextPreferred = selectedPresetId === id ? null : selectedPresetId;
      await refreshPresets(nextPreferred);
    },
    [refreshPresets, selectedPresetId],
  );

  const handleDeleteSession = useCallback(
    async (id: number) => {
      await deleteSession(id);
      await refreshHistory();
    },
    [refreshHistory],
  );

  if (windowMode.isMiniMode) {
    return (
      <MiniTimerView
        timer={timer}
        breakGuard={breakGuard}
        preCountdownSeconds={phaseOverlay.preCountdownSeconds}
        onExtendWorkByFiveMinutes={phaseOverlay.extendWorkByFiveMinutes}
        hasActivePreset={activePreset !== null}
        isTransitioning={windowMode.isTransitioning}
        onExitMiniMode={() => void windowMode.exitMiniMode()}
        onStartDragging={() => void windowMode.startDragging()}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      {/* Top Navigation Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-5">
          {/* Brand */}
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30">
              <TimerIcon className="h-4 w-4" />
            </div>
            <span className="text-base font-semibold tracking-tight text-slate-100">
              Intervalis
            </span>
          </div>

          {/* Tab Switcher */}
          <nav
            aria-label="メインナビゲーション"
            className="inline-flex rounded-xl border border-slate-800/90 bg-slate-900/80 p-1"
          >
            <button
              type="button"
              onClick={() => setActiveTab("timer")}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "timer"
                  ? "bg-slate-800 text-slate-100 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <TimerIcon className="h-3.5 w-3.5" />
              <span>タイマー</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("history")}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "history"
                  ? "bg-slate-800 text-slate-100 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>履歴・分析</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                activeTab === "settings"
                  ? "bg-slate-800 text-slate-100 shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              <span>設定</span>
            </button>
          </nav>

          {/* Right Cluster: Mini Mode Toggle + Today's Focus Pill */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleEnterMiniMode}
              disabled={windowMode.isTransitioning || loading || dbError !== null}
              title="最前面ミニモードへ切替 (Ctrl+Shift+M)"
              aria-label="最前面ミニモードへ切替"
              className="flex items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-indigo-500/50 hover:bg-slate-900 hover:text-indigo-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <PictureInPicture2 className="h-3.5 w-3.5 text-indigo-400" />
              <span>ミニモード</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("history")}
              className="hidden items-center gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-900 sm:flex"
              title="本日の作業記録を表示"
            >
              <Clock className="h-3.5 w-3.5 text-indigo-400" />
              <span className="tabular-nums">
                今日 {formatSummaryDurationJa(todaySummary.totalWorkSeconds)}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-5 py-6">
        {dbError ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
              <div className="space-y-1.5">
                <h2 className="text-sm font-semibold text-rose-200">
                  SQLite データベースに接続できませんでした
                </h2>
                <p className="text-xs leading-relaxed text-rose-300/80">
                  {dbError}
                </p>
                <p className="text-xs text-slate-400">
                  ブラウザ直接アクセス（Vite単体）ではなく、{" "}
                  <code className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-200">
                    npm run tauri dev
                  </code>{" "}
                  からデスクトップアプリとして起動してください。
                </p>
              </div>
            </div>
          </div>
        ) : loading ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-500">
            読み込み中...
          </div>
        ) : activeTab === "timer" ? (
          <TimerView
            presets={presets}
            activePreset={activePreset}
            timer={timer}
            breakGuard={breakGuard}
            preCountdownSeconds={phaseOverlay.preCountdownSeconds}
            onExtendWorkByFiveMinutes={phaseOverlay.extendWorkByFiveMinutes}
            todaySummary={todaySummary}
            todaySessions={todaySessions}
            onSelectPreset={handleSelectPreset}
            onCreatePresetClick={() => {
              setEditingPreset(null);
              setPresetModalOpen(true);
            }}
            onEditPresetClick={(preset) => {
              setEditingPreset(preset);
              setPresetModalOpen(true);
            }}
            onOpenHistoryTab={() => setActiveTab("history")}
          />
        ) : activeTab === "history" ? (
          <HistoryView
            todaySummary={todaySummary}
            todaySessions={todaySessions}
            recentSessions={recentSessions}
            onDeleteSession={handleDeleteSession}
          />
        ) : (
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onTestPhaseOverlay={phaseOverlay.openTestPhaseOverlay}
            isPhaseOverlayOpen={phaseOverlay.isPhaseOverlayOpen}
          />
        )}
      </main>

      {/* Preset Create / Edit Modal */}
      <PresetModal
        isOpen={presetModalOpen}
        editingPreset={editingPreset}
        canDelete={presets.length > 1}
        onClose={() => setPresetModalOpen(false)}
        onSave={handleSavePreset}
        onDelete={handleDeletePreset}
      />
    </div>
  );
}

export default App;

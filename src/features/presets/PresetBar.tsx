import { Pencil, Plus, Volume2, VolumeX, Zap } from "lucide-react";
import type { Preset } from "../../types";

interface PresetBarProps {
  presets: Preset[];
  activePresetId: number | null;
  onSelect: (preset: Preset) => void;
  onCreateClick: () => void;
  onEditClick: (preset: Preset) => void;
}

export function PresetBar({
  presets,
  activePresetId,
  onSelect,
  onCreateClick,
  onEditClick,
}: PresetBarProps) {
  return (
    <section aria-label="プリセット選択" className="w-full">
      <div className="flex flex-wrap items-center gap-2">
        {presets.map((preset) => {
          const isActive = preset.id === activePresetId;
          return (
            <div
              key={preset.id}
              className={`group relative flex items-center rounded-xl border transition-all ${
                isActive
                  ? "border-indigo-500/70 bg-indigo-500/15 shadow-[0_0_20px_-6px_rgba(99,102,241,0.55)]"
                  : "border-slate-800/90 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect(preset)}
                className="flex items-center gap-2.5 py-2 pl-3.5 pr-2 text-left focus:outline-none"
              >
                <span
                  className={`text-sm font-medium ${
                    isActive ? "text-indigo-100" : "text-slate-200"
                  }`}
                >
                  {preset.name}
                </span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-xs tabular-nums ${
                    isActive
                      ? "bg-indigo-500/25 text-indigo-200"
                      : "bg-slate-800/80 text-slate-400"
                  }`}
                >
                  {preset.work_minutes}/{preset.break_minutes}分
                </span>
                <span className="flex items-center gap-1 text-slate-500">
                  {Boolean(preset.auto_start) && (
                    <Zap
                      className="h-3 w-3 text-amber-400/80"
                      aria-label="自動開始オン"
                    />
                  )}
                  {Boolean(preset.sound_enabled) ? (
                    <Volume2
                      className="h-3 w-3 text-slate-400/80"
                      aria-label="チャイムオン"
                    />
                  ) : (
                    <VolumeX
                      className="h-3 w-3 text-slate-600"
                      aria-label="チャイムオフ"
                    />
                  )}
                </span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditClick(preset);
                }}
                title="このプリセットを編集"
                aria-label={`${preset.name}を編集`}
                className={`mr-1.5 rounded-lg p-1.5 transition-colors ${
                  isActive
                    ? "text-indigo-300/70 hover:bg-indigo-500/25 hover:text-indigo-100"
                    : "text-slate-500 opacity-70 hover:bg-slate-800 hover:text-slate-200 group-hover:opacity-100"
                }`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={onCreateClick}
          className="flex items-center gap-1.5 rounded-xl border border-dashed border-slate-700/90 bg-slate-900/30 px-3.5 py-2 text-sm font-medium text-slate-400 transition-colors hover:border-indigo-500/60 hover:bg-slate-900 hover:text-indigo-300"
        >
          <Plus className="h-4 w-4" />
          <span>新規プリセット</span>
        </button>
      </div>
    </section>
  );
}

import { useEffect, useState } from "react";
import { Trash2, X } from "lucide-react";
import type { Preset, PresetInput } from "../../types";

interface PresetModalProps {
  isOpen: boolean;
  editingPreset: Preset | null;
  canDelete: boolean;
  onClose: () => void;
  onSave: (input: PresetInput, editingId: number | null) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
}

const DEFAULT_FORM: PresetInput = {
  name: "",
  work_minutes: 25,
  break_minutes: 5,
  long_break_minutes: 15,
  cycles: 4,
  auto_start: false,
  sound_enabled: true,
};

export function PresetModal({
  isOpen,
  editingPreset,
  canDelete,
  onClose,
  onSave,
  onDelete,
}: PresetModalProps) {
  const [form, setForm] = useState<PresetInput>(DEFAULT_FORM);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setConfirmDelete(false);
    setSaving(false);

    if (editingPreset) {
      setForm({
        name: editingPreset.name,
        work_minutes: editingPreset.work_minutes,
        break_minutes: editingPreset.break_minutes,
        long_break_minutes: editingPreset.long_break_minutes,
        cycles: editingPreset.cycles,
        auto_start: Boolean(editingPreset.auto_start),
        sound_enabled: Boolean(editingPreset.sound_enabled),
      });
    } else {
      setForm(DEFAULT_FORM);
    }
  }, [isOpen, editingPreset]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleNumberChange = (
    field: "work_minutes" | "break_minutes" | "long_break_minutes" | "cycles",
    raw: string,
  ) => {
    const num = Number.parseInt(raw, 10);
    setForm((prev) => ({
      ...prev,
      [field]: Number.isNaN(num) ? 0 : num,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setError("プリセット名を入力してください。");
      return;
    }
    if (form.work_minutes < 1 || form.work_minutes > 180) {
      setError("作業時間は 1〜180 分の範囲で指定してください。");
      return;
    }
    if (form.break_minutes < 1 || form.break_minutes > 60) {
      setError("短休憩は 1〜60 分の範囲で指定してください。");
      return;
    }
    if (form.long_break_minutes < 1 || form.long_break_minutes > 90) {
      setError("長休憩は 1〜90 分の範囲で指定してください。");
      return;
    }
    if (form.cycles < 1 || form.cycles > 12) {
      setError("セット数は 1〜12 回の範囲で指定してください。");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave({ ...form, name: trimmedName }, editingPreset?.id ?? null);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "プリセットの保存に失敗しました。",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingPreset || !canDelete) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onDelete(editingPreset.id);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "プリセットの削除に失敗しました。",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="preset-modal-title"
        className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h2
            id="preset-modal-title"
            className="text-lg font-semibold text-slate-100"
          >
            {editingPreset ? "プリセットを編集" : "新規プリセット作成"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="preset-name"
              className="mb-1.5 block text-xs font-medium text-slate-400"
            >
              プリセット名
            </label>
            <input
              id="preset-name"
              type="text"
              maxLength={40}
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="例: 英語学習 / ディープワーク"
              className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="preset-work"
                className="mb-1.5 block text-xs font-medium text-slate-400"
              >
                作業時間（分）
              </label>
              <input
                id="preset-work"
                type="number"
                min={1}
                max={180}
                value={form.work_minutes || ""}
                onChange={(e) =>
                  handleNumberChange("work_minutes", e.target.value)
                }
                className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2 text-sm tabular-nums text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="preset-break"
                className="mb-1.5 block text-xs font-medium text-slate-400"
              >
                短休憩（分）
              </label>
              <input
                id="preset-break"
                type="number"
                min={1}
                max={60}
                value={form.break_minutes || ""}
                onChange={(e) =>
                  handleNumberChange("break_minutes", e.target.value)
                }
                className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2 text-sm tabular-nums text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="preset-long-break"
                className="mb-1.5 block text-xs font-medium text-slate-400"
              >
                長休憩（分）
              </label>
              <input
                id="preset-long-break"
                type="number"
                min={1}
                max={90}
                value={form.long_break_minutes || ""}
                onChange={(e) =>
                  handleNumberChange("long_break_minutes", e.target.value)
                }
                className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2 text-sm tabular-nums text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="preset-cycles"
                className="mb-1.5 block text-xs font-medium text-slate-400"
              >
                長休憩までのセット数
              </label>
              <input
                id="preset-cycles"
                type="number"
                min={1}
                max={12}
                value={form.cycles || ""}
                onChange={(e) => handleNumberChange("cycles", e.target.value)}
                className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2 text-sm tabular-nums text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-slate-800/80 bg-slate-950/50 p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-200">
                  次フェーズを自動開始
                </div>
                <div className="text-xs text-slate-500">
                  終了後に手動クリックなしで次フェーズへ移行
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.auto_start}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, auto_start: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 accent-indigo-500"
              />
            </label>

            <div className="h-px bg-slate-800/80" />

            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-200">
                  終了時にチャイム音を鳴らす
                </div>
                <div className="text-xs text-slate-500">
                  オフにすると通知のみ表示します
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.sound_enabled}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    sound_enabled: e.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 accent-indigo-500"
              />
            </label>
          </div>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between pt-2">
            <div>
              {editingPreset && (
                <button
                  type="button"
                  disabled={!canDelete || saving}
                  onClick={handleDelete}
                  title={
                    canDelete
                      ? "プリセットを削除"
                      : "最後のプリセットは削除できません"
                  }
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    confirmDelete
                      ? "bg-rose-600 text-white hover:bg-rose-500"
                      : "text-rose-400 hover:bg-rose-500/10"
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{confirmDelete ? "本当に削除する" : "削除"}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="rounded-xl px-4 py-2 text-sm font-medium text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-indigo-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-50"
              >
                {saving ? "保存中..." : "保存"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

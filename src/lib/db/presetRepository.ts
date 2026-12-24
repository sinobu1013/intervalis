import type { Preset, PresetInput } from "../../types";
import { getDb } from "./connection";

export async function getAllPresets(): Promise<Preset[]> {
  const db = await getDb();
  return db.select<Preset[]>(
    "SELECT * FROM presets ORDER BY is_default DESC, id ASC",
  );
}

export async function getPresetById(id: number): Promise<Preset | null> {
  const db = await getDb();
  const rows = await db.select<Preset[]>(
    "SELECT * FROM presets WHERE id = $1 LIMIT 1",
    [id],
  );
  return rows[0] ?? null;
}

export async function createPreset(input: PresetInput): Promise<Preset> {
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO presets (
      name,
      work_minutes,
      break_minutes,
      long_break_minutes,
      cycles,
      auto_start,
      sound_enabled,
      is_default
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0)`,
    [
      input.name.trim(),
      input.work_minutes,
      input.break_minutes,
      input.long_break_minutes,
      input.cycles,
      input.auto_start ? 1 : 0,
      input.sound_enabled ? 1 : 0,
    ],
  );

  if (result.lastInsertId != null) {
    const created = await getPresetById(Number(result.lastInsertId));
    if (created) return created;
  }

  const all = await getAllPresets();
  const last = all[all.length - 1];
  if (!last) {
    throw new Error("プリセットの作成後の取得に失敗しました。");
  }
  return last;
}

export async function updatePreset(
  id: number,
  input: PresetInput,
): Promise<Preset> {
  const db = await getDb();
  await db.execute(
    `UPDATE presets
     SET name = $1,
         work_minutes = $2,
         break_minutes = $3,
         long_break_minutes = $4,
         cycles = $5,
         auto_start = $6,
         sound_enabled = $7,
         updated_at = datetime('now', 'localtime')
     WHERE id = $8`,
    [
      input.name.trim(),
      input.work_minutes,
      input.break_minutes,
      input.long_break_minutes,
      input.cycles,
      input.auto_start ? 1 : 0,
      input.sound_enabled ? 1 : 0,
      id,
    ],
  );

  const updated = await getPresetById(id);
  if (!updated) {
    throw new Error("更新後のプリセットが見つかりませんでした。");
  }
  return updated;
}

export async function deletePreset(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM presets WHERE id = $1", [id]);
}

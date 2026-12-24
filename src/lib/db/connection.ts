import Database from "@tauri-apps/plugin-sql";

const DB_URL = "sqlite:intervalis.db";

let dbPromise: Promise<Database> | null = null;

async function initializeDatabase(): Promise<Database> {
  const db = await Database.load(DB_URL);

  await db.execute("PRAGMA foreign_keys = ON;");

  await db.execute(`
    CREATE TABLE IF NOT EXISTS presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      work_minutes INTEGER NOT NULL DEFAULT 25,
      break_minutes INTEGER NOT NULL DEFAULT 5,
      long_break_minutes INTEGER NOT NULL DEFAULT 15,
      cycles INTEGER NOT NULL DEFAULT 4,
      auto_start INTEGER NOT NULL DEFAULT 0,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      preset_id INTEGER,
      preset_name_snapshot TEXT NOT NULL,
      mode TEXT NOT NULL CHECK(mode IN ('work', 'break', 'long_break')),
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      planned_seconds INTEGER NOT NULL,
      actual_seconds INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('completed', 'aborted')),
      category_tag TEXT DEFAULT '',
      memo TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (preset_id) REFERENCES presets(id) ON DELETE SET NULL
    );
  `);

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_sessions_started_at
    ON sessions(started_at);
  `);

  const rows = await db.select<Array<{ count: number }>>(
    "SELECT COUNT(*) as count FROM presets",
  );
  const count = rows[0]?.count ?? 0;

  if (count === 0) {
    await db.execute(
      `INSERT INTO presets (
        name, work_minutes, break_minutes, long_break_minutes, cycles, auto_start, sound_enabled, is_default
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      ["ポモドーロ標準", 25, 5, 15, 4, 0, 1, 1],
    );

    await db.execute(
      `INSERT INTO presets (
        name, work_minutes, break_minutes, long_break_minutes, cycles, auto_start, sound_enabled, is_default
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      ["開発集中", 50, 10, 20, 3, 0, 1, 0],
    );
  }

  return db;
}

/**
 * Returns the initialized singleton SQLite Database instance.
 * Deduplicates concurrent calls (including React StrictMode double-effects).
 */
export function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = initializeDatabase().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

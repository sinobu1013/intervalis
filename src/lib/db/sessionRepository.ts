import type { CreateSessionInput, DailySummary, Session } from "../../types";
import { getLocalDateRangeForToday } from "../datetime";
import { getDb } from "./connection";

export async function createSession(input: CreateSessionInput): Promise<number> {
  const db = await getDb();
  const result = await db.execute(
    `INSERT INTO sessions (
      preset_id,
      preset_name_snapshot,
      mode,
      started_at,
      ended_at,
      planned_seconds,
      actual_seconds,
      status,
      category_tag,
      memo
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      input.preset_id,
      input.preset_name_snapshot,
      input.mode,
      input.started_at,
      input.ended_at,
      input.planned_seconds,
      input.actual_seconds,
      input.status,
      input.category_tag?.trim() ?? "",
      input.memo?.trim() ?? "",
    ],
  );

  return Number(result.lastInsertId ?? 0);
}

export async function getSessionsByDateRange(
  startLocal: string,
  endLocal: string,
): Promise<Session[]> {
  const db = await getDb();
  return db.select<Session[]>(
    `SELECT * FROM sessions
     WHERE started_at >= $1 AND started_at < $2
     ORDER BY started_at DESC, id DESC`,
    [startLocal, endLocal],
  );
}

export async function getTodaySessions(): Promise<Session[]> {
  const { start, end } = getLocalDateRangeForToday();
  return getSessionsByDateRange(start, end);
}

export async function getRecentSessions(limit = 50): Promise<Session[]> {
  const db = await getDb();
  return db.select<Session[]>(
    `SELECT * FROM sessions
     ORDER BY started_at DESC, id DESC
     LIMIT $1`,
    [limit],
  );
}

export async function getTodaySummary(): Promise<DailySummary> {
  const { start, end } = getLocalDateRangeForToday();
  const db = await getDb();

  const rows = await db.select<
    Array<{
      total_work_seconds: number | null;
      completed_work_count: number | null;
      total_break_seconds: number | null;
      completed_sessions_count: number | null;
    }>
  >(
    `SELECT
       COALESCE(SUM(CASE WHEN mode = 'work' THEN actual_seconds ELSE 0 END), 0) AS total_work_seconds,
       COALESCE(SUM(CASE WHEN mode = 'work' AND status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_work_count,
       COALESCE(SUM(CASE WHEN mode IN ('break', 'long_break') THEN actual_seconds ELSE 0 END), 0) AS total_break_seconds,
       COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_sessions_count
     FROM sessions
     WHERE started_at >= $1 AND started_at < $2`,
    [start, end],
  );

  const row = rows[0];
  return {
    totalWorkSeconds: Number(row?.total_work_seconds ?? 0),
    completedWorkCount: Number(row?.completed_work_count ?? 0),
    totalBreakSeconds: Number(row?.total_break_seconds ?? 0),
    completedSessionsCount: Number(row?.completed_sessions_count ?? 0),
  };
}

export async function deleteSession(id: number): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM sessions WHERE id = $1", [id]);
}

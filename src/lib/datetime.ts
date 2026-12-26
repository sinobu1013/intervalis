function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Formats a JS Date into SQLite local datetime string: 'YYYY-MM-DD HH:MM:SS'
 * Matches SQLite's `datetime('now', 'localtime')` so range queries never drift across timezones.
 */
export function formatLocalSqlDateTime(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mi = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function getLocalDateString(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function getLocalDateRangeForToday(): {
  start: string;
  end: string;
  dateStr: string;
} {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const startOfNextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);

  return {
    start: formatLocalSqlDateTime(startOfDay),
    end: formatLocalSqlDateTime(startOfNextDay),
    dateStr: getLocalDateString(startOfDay),
  };
}

export function formatTimeHHMM(sqlDateTime: string): string {
  const timePart = sqlDateTime.split(" ")[1];
  if (!timePart) return sqlDateTime;
  return timePart.slice(0, 5);
}

/**
 * 全画面通知オーバーレイ等の現在時刻表示向けに、ローカル時刻を 'HH:MM:SS' 形式で返す。
 */
export function formatTimeHHMMSS(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function formatDateMMDD(sqlDateTime: string): string {
  const datePart = sqlDateTime.split(" ")[0];
  if (!datePart) return "";
  const parts = datePart.split("-");
  if (parts.length !== 3) return datePart;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

export function formatDurationJa(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe < 60) {
    return `${safe}秒`;
  }
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}時間${minutes}分` : `${hours}時間`;
  }
  if (seconds > 0 && minutes < 10) {
    return `${minutes}分${seconds}秒`;
  }
  return `${minutes}分`;
}

export function formatSummaryDurationJa(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);

  if (hours > 0) {
    return `${hours}時間${minutes}分`;
  }
  if (minutes > 0) {
    return `${minutes}分`;
  }
  if (safe > 0) {
    return `${safe}秒`;
  }
  return "0分";
}

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.ceil(Math.max(0, remainingMs) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

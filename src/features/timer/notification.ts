import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import type { TimerMode } from "../../types";

export async function sendDesktopNotification(
  title: string,
  body: string,
): Promise<boolean> {
  try {
    let granted = await isPermissionGranted();
    if (!granted) {
      const permission = await requestPermission();
      granted = permission === "granted";
    }
    if (!granted) {
      return false;
    }

    sendNotification({ title, body });
    return true;
  } catch (err) {
    console.warn("Desktop notification unavailable:", err);
    return false;
  }
}

export async function notifyPhaseComplete(
  completedMode: TimerMode,
  nextMode: TimerMode,
  nextDurationMinutes: number,
): Promise<void> {
  if (completedMode === "work") {
    const breakLabel = nextMode === "long_break" ? "長い休憩" : "休憩";
    await sendDesktopNotification(
      "Intervalis — 作業セッション完了",
      `お疲れさまでした！次は${breakLabel}（${nextDurationMinutes}分）です。`,
    );
    return;
  }

  await sendDesktopNotification(
    "Intervalis — 休憩終了",
    `リフレッシュできましたか？次の作業（${nextDurationMinutes}分）を始めましょう。`,
  );
}

export async function notifyBreakGuard(mode: "strict" | "warn"): Promise<void> {
  if (mode === "strict") {
    await sendDesktopNotification(
      "Intervalis — 休憩タイマーを一時停止しました",
      "休憩中のPC操作を検知しました。手を止めて5秒待つと自動で再開します。",
    );
    return;
  }

  await sendDesktopNotification(
    "Intervalis — 休憩時間です",
    "休憩中のPC操作を検知しました。手を止めてリフレッシュしましょう。",
  );
}

/**
 * フェーズ終了 10 秒前の予告デスクトップ通知を送信する。
 */
export async function notifyPreCountdown(mode: TimerMode): Promise<void> {
  if (mode === "work") {
    await sendDesktopNotification(
      "Intervalis — まもなく休憩です（あと10秒）",
      "作業終了まであと10秒です。キリの良いところで手を止める準備をしましょう。",
    );
    return;
  }

  await sendDesktopNotification(
    "Intervalis — まもなく作業再開です（あと10秒）",
    "休憩終了まであと10秒です。次の作業へ切り替える準備をしましょう。",
  );
}

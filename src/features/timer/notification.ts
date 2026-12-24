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

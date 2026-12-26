#!/usr/bin/env node
/**
 * Intervalis ドキュメント用スクリーンショット自動撮影スクリプト（権限ゼロ・完全ローカル動作）
 *
 * 【設計意図・セキュリティ＆プライバシー方針】
 *   1. OS 画面録画・デスクトップ操作権限を一切使わない理由:
 *      - 実デスクトップのウィンドウ撮影（PrintWindow / 画面キャプチャ API）は OS 権限や
 *        ユーザー環境（壁紙・通知・解像度・DPI・実データ）の混入リスクを伴います。
 *      - 本スクリプトは `playwright-core` ＋ ヘッドレス Microsoft Edge（フォールバック Chrome）で
 *        `127.0.0.1` の一時 Vite サーバー上のフロントエンドを描画・撮影することで、
 *        OS 権限ゼロ・再現性 100% で最新 UI のスクリーンショットを自動生成します。
 *   2. 実 DB（SQLite）およびユーザー設定（AppData / WebView2）へ一切触れない構成:
 *      - アプリ本番コード（`src/`, `src-tauri/`, `tauri.conf.json`）は変更せず、
 *        Playwright の `page.addInitScript()` 経由でヘッドレスブラウザ内だけに
 *        Tauri v2 の軽量インメモリモックを注入します。
 *      - SQLite プラグインのプリセット・本日の履歴・集計クエリ、Window API、
 *        Break Guard コマンド、通知 API をすべてメモリ上のクリーンなサンプルデータで応答します。
 *   3. 完全オフライン保証:
 *      - `page.route()` でローカル Vite サーバー（`127.0.0.1:<port>`）以外の
 *        すべての `http://` / `https://` 通信を即座に遮断します。
 *   4. 休憩無視検知（厳格モード自動一時停止）の決定論的な再現方法:
 *      - `useBreakGuard.ts` は「休憩開始 10 秒猶予」→「1 秒間隔リーキーバケット（標準閾値 10）」
 *        →「自動一時停止＆ 5 秒無操作カウントダウン」の 3 段階で動作します。
 *      - モック内の仮想クロックオフセット（`advanceClock`）で `Date.now()` / `performance.now()` を
 *        進めつつ、`break-guard:idle-sample` イベントを注入することで、実時間を待たずに
 *        自動一時停止バナー・ライブカウントダウン進捗バー・ミニモード自動停止表示を正確に撮影します。
 *
 * 【使い方】
 *   npm run docs:screenshots
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

// ============================================================================
// パス定義（すべてスクリプト自身の位置から相対解決）
// ============================================================================
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");
const IMAGES_DIR = path.resolve(PROJECT_ROOT, "docs", "images");

const NORMAL_VIEWPORT = Object.freeze({ width: 980, height: 720 });
const MINI_VIEWPORT = Object.freeze({ width: 290, height: 76 });
const DEVICE_SCALE_FACTOR = 2;

// ============================================================================
// クリーンなサンプルデータ生成（実行日のローカル日付基準）
// ============================================================================

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatLocalDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * ドキュメント掲載用のクリーンなプリセット・セッションサンプルデータを生成する。
 * `src/lib/datetime.ts` の `getLocalDateRangeForToday()` と同じローカル日付基準で生成するため、
 * どの日に実行しても「本日の集計」と「本日の履歴」「最近の履歴」が整合した状態で表示される。
 */
function buildSeedData() {
  const now = new Date();
  const today = formatLocalDate(now);
  const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterday = formatLocalDate(yesterdayDate);

  const presets = [
    {
      id: 1,
      name: "ポモドーロ標準",
      work_minutes: 25,
      break_minutes: 5,
      long_break_minutes: 15,
      cycles: 4,
      auto_start: 0,
      sound_enabled: 1,
      is_default: 1,
      created_at: `${yesterday} 08:30:00`,
      updated_at: `${yesterday} 08:30:00`,
    },
    {
      id: 2,
      name: "開発集中",
      work_minutes: 50,
      break_minutes: 10,
      long_break_minutes: 20,
      cycles: 3,
      auto_start: 1,
      sound_enabled: 1,
      is_default: 0,
      created_at: `${yesterday} 08:31:00`,
      updated_at: `${yesterday} 08:31:00`,
    },
    {
      id: 3,
      name: "英語学習",
      work_minutes: 30,
      break_minutes: 5,
      long_break_minutes: 15,
      cycles: 4,
      auto_start: 0,
      sound_enabled: 0,
      is_default: 0,
      created_at: `${yesterday} 08:32:00`,
      updated_at: `${yesterday} 08:32:00`,
    },
  ];

  // 本日 7 件（合計作業: 1時間55分 / 完了作業: 3回 / 合計休憩: 20分 / 全フェーズ完了: 6回）＋ 昨日 2 件
  const sessions = [
    {
      id: 1,
      preset_id: 2,
      preset_name_snapshot: "開発集中",
      mode: "work",
      started_at: `${yesterday} 14:00:00`,
      ended_at: `${yesterday} 14:50:00`,
      planned_seconds: 3000,
      actual_seconds: 3000,
      status: "completed",
      category_tag: "API設計",
      memo: "",
      created_at: `${yesterday} 14:50:00`,
    },
    {
      id: 2,
      preset_id: 2,
      preset_name_snapshot: "開発集中",
      mode: "long_break",
      started_at: `${yesterday} 14:50:00`,
      ended_at: `${yesterday} 15:10:00`,
      planned_seconds: 1200,
      actual_seconds: 1200,
      status: "completed",
      category_tag: "",
      memo: "",
      created_at: `${yesterday} 15:10:00`,
    },
    {
      id: 3,
      preset_id: 1,
      preset_name_snapshot: "ポモドーロ標準",
      mode: "work",
      started_at: `${today} 09:00:00`,
      ended_at: `${today} 09:25:00`,
      planned_seconds: 1500,
      actual_seconds: 1500,
      status: "completed",
      category_tag: "設計レビュー",
      memo: "",
      created_at: `${today} 09:25:00`,
    },
    {
      id: 4,
      preset_id: 1,
      preset_name_snapshot: "ポモドーロ標準",
      mode: "break",
      started_at: `${today} 09:25:00`,
      ended_at: `${today} 09:30:00`,
      planned_seconds: 300,
      actual_seconds: 300,
      status: "completed",
      category_tag: "",
      memo: "",
      created_at: `${today} 09:30:00`,
    },
    {
      id: 5,
      preset_id: 1,
      preset_name_snapshot: "ポモドーロ標準",
      mode: "work",
      started_at: `${today} 09:32:00`,
      ended_at: `${today} 09:57:00`,
      planned_seconds: 1500,
      actual_seconds: 1500,
      status: "completed",
      category_tag: "UI実装",
      memo: "",
      created_at: `${today} 09:57:00`,
    },
    {
      id: 6,
      preset_id: 1,
      preset_name_snapshot: "ポモドーロ標準",
      mode: "break",
      started_at: `${today} 09:57:00`,
      ended_at: `${today} 10:02:00`,
      planned_seconds: 300,
      actual_seconds: 300,
      status: "completed",
      category_tag: "",
      memo: "",
      created_at: `${today} 10:02:00`,
    },
    {
      id: 7,
      preset_id: 2,
      preset_name_snapshot: "開発集中",
      mode: "work",
      started_at: `${today} 10:15:00`,
      ended_at: `${today} 11:05:00`,
      planned_seconds: 3000,
      actual_seconds: 3000,
      status: "completed",
      category_tag: "Rust連携",
      memo: "",
      created_at: `${today} 11:05:00`,
    },
    {
      id: 8,
      preset_id: 2,
      preset_name_snapshot: "開発集中",
      mode: "break",
      started_at: `${today} 11:05:00`,
      ended_at: `${today} 11:15:00`,
      planned_seconds: 600,
      actual_seconds: 600,
      status: "completed",
      category_tag: "",
      memo: "",
      created_at: `${today} 11:15:00`,
    },
    {
      id: 9,
      preset_id: 1,
      preset_name_snapshot: "ポモドーロ標準",
      mode: "work",
      started_at: `${today} 13:30:00`,
      ended_at: `${today} 13:45:00`,
      planned_seconds: 1500,
      actual_seconds: 900,
      status: "aborted",
      category_tag: "ドキュメント",
      memo: "",
      created_at: `${today} 13:45:00`,
    },
  ];

  return { presets, sessions };
}

// ============================================================================
// ヘッドレスブラウザ内へ注入する Tauri v2 軽量インメモリモック
// ============================================================================

/**
 * Playwright の `page.addInitScript()` からブラウザコンテキスト内で実行される初期化関数。
 * アプリ本番コードへ一切手を入れずに、以下をメモリ上のみでエミュレートする:
 *   1. `window.isTauri` / `window.__TAURI_INTERNALS__` / `window.__TAURI_EVENT_PLUGIN_INTERNALS__`
 *   2. `@tauri-apps/plugin-sql`（presets / sessions テーブルの SELECT・集計・INSERT/UPDATE/DELETE）
 *   3. `@tauri-apps/api/window`（最前面ミニモード切替時のサイズ・位置・装飾・モニター情報）
 *   4. `@tauri-apps/api/event` ＋ Break Guard コマンド（`start_break_guard_monitor` 等）
 *   5. 仮想クロックオフセット（`Date.now` / `performance.now`）による決定論的な時間進行
 */
function installTauriMock(seedData) {
  // 前回の状態が一切残らないよう、起動時にブラウザ内 localStorage をクリーンに初期化
  try {
    window.localStorage.clear();
  } catch {
    // ストレージ無効環境でも無視して継続
  }

  // --------------------------------------------------------------------------
  // 1. 仮想クロックオフセット（new Date() には触れず Date.now / performance.now のみ制御）
  //    - useTimer.ts のタイムスタンプ差分計算（Date.now）
  //    - useBreakGuard.ts の最小サンプル間隔ガード（performance.now）
  //    を実時間待機なしで安全・決定論的に進めるために利用する。
  // --------------------------------------------------------------------------
  const realDateNow = Date.now.bind(Date);
  const realPerfNow = performance.now.bind(performance);
  let clockOffsetMs = 0;

  Date.now = () => realDateNow() + clockOffsetMs;
  Object.defineProperty(performance, "now", {
    configurable: true,
    writable: true,
    value: () => realPerfNow() + clockOffsetMs,
  });

  // --------------------------------------------------------------------------
  // 2. Notification API スタブ（ヘッドレス環境で Break Guard 通知が警告を出さないようにする）
  // --------------------------------------------------------------------------
  class MockNotification {
    static permission = "granted";
    static async requestPermission() {
      return "granted";
    }
    constructor(_title, _options) {
      // ヘッドレス撮影時は OS 通知を送らず安全にノーオペレーション
    }
  }
  try {
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: MockNotification,
    });
  } catch {
    // 上書き不可の場合はスキップ
  }

  // --------------------------------------------------------------------------
  // 3. インメモリ SQLite データストア（実 DB には一切アクセスしない）
  // --------------------------------------------------------------------------
  const presets = seedData.presets.map((p) => ({ ...p }));
  const sessions = seedData.sessions.map((s) => ({ ...s }));
  let nextPresetId = presets.reduce((max, p) => Math.max(max, p.id), 0) + 1;
  let nextSessionId = sessions.reduce((max, s) => Math.max(max, s.id), 0) + 1;

  function sortPresets(list) {
    return [...list].sort((a, b) => b.is_default - a.is_default || a.id - b.id);
  }

  function sortSessionsDesc(list) {
    return [...list].sort((a, b) => {
      if (a.started_at !== b.started_at) {
        return a.started_at < b.started_at ? 1 : -1;
      }
      return b.id - a.id;
    });
  }

  function handleSqlExecute(query, values = []) {
    const normalized = String(query).replace(/\s+/g, " ").trim().toUpperCase();

    if (
      normalized.startsWith("PRAGMA") ||
      normalized.startsWith("CREATE TABLE") ||
      normalized.startsWith("CREATE INDEX")
    ) {
      return [0, 0];
    }

    if (normalized.startsWith("INSERT INTO PRESETS")) {
      const id = nextPresetId++;
      const nowStr = new Date().toISOString().slice(0, 19).replace("T", " ");
      presets.push({
        id,
        name: String(values[0] ?? ""),
        work_minutes: Number(values[1] ?? 25),
        break_minutes: Number(values[2] ?? 5),
        long_break_minutes: Number(values[3] ?? 15),
        cycles: Number(values[4] ?? 4),
        auto_start: Number(values[5] ?? 0),
        sound_enabled: Number(values[6] ?? 1),
        is_default: Number(values[7] ?? 0),
        created_at: nowStr,
        updated_at: nowStr,
      });
      return [1, id];
    }

    if (normalized.startsWith("UPDATE PRESETS")) {
      const targetId = Number(values[7]);
      const found = presets.find((p) => p.id === targetId);
      if (!found) return [0, 0];
      found.name = String(values[0] ?? found.name);
      found.work_minutes = Number(values[1] ?? found.work_minutes);
      found.break_minutes = Number(values[2] ?? found.break_minutes);
      found.long_break_minutes = Number(values[3] ?? found.long_break_minutes);
      found.cycles = Number(values[4] ?? found.cycles);
      found.auto_start = Number(values[5] ?? found.auto_start);
      found.sound_enabled = Number(values[6] ?? found.sound_enabled);
      return [1, 0];
    }

    if (normalized.startsWith("DELETE FROM PRESETS")) {
      const targetId = Number(values[0]);
      const idx = presets.findIndex((p) => p.id === targetId);
      if (idx >= 0) {
        presets.splice(idx, 1);
        return [1, 0];
      }
      return [0, 0];
    }

    if (normalized.startsWith("INSERT INTO SESSIONS")) {
      const id = nextSessionId++;
      const nowStr = new Date().toISOString().slice(0, 19).replace("T", " ");
      sessions.push({
        id,
        preset_id: values[0] == null ? null : Number(values[0]),
        preset_name_snapshot: String(values[1] ?? ""),
        mode: String(values[2] ?? "work"),
        started_at: String(values[3] ?? nowStr),
        ended_at: String(values[4] ?? nowStr),
        planned_seconds: Number(values[5] ?? 0),
        actual_seconds: Number(values[6] ?? 0),
        status: String(values[7] ?? "completed"),
        category_tag: String(values[8] ?? ""),
        memo: String(values[9] ?? ""),
        created_at: nowStr,
      });
      return [1, id];
    }

    if (normalized.startsWith("DELETE FROM SESSIONS")) {
      const targetId = Number(values[0]);
      const idx = sessions.findIndex((s) => s.id === targetId);
      if (idx >= 0) {
        sessions.splice(idx, 1);
        return [1, 0];
      }
      return [0, 0];
    }

    return [0, 0];
  }

  function handleSqlSelect(query, values = []) {
    const normalized = String(query).replace(/\s+/g, " ").trim().toUpperCase();

    if (normalized.includes("COUNT(*)") && normalized.includes("FROM PRESETS")) {
      return [{ count: presets.length }];
    }

    if (normalized.includes("FROM PRESETS") && normalized.includes("WHERE ID =")) {
      const targetId = Number(values[0]);
      const found = presets.find((p) => p.id === targetId);
      return found ? [{ ...found }] : [];
    }

    if (normalized.includes("FROM PRESETS")) {
      return sortPresets(presets).map((p) => ({ ...p }));
    }

    if (normalized.includes("COALESCE(SUM(") && normalized.includes("FROM SESSIONS")) {
      const start = String(values[0] ?? "");
      const end = String(values[1] ?? "");
      const inRange = sessions.filter(
        (s) => s.started_at >= start && s.started_at < end
      );

      let totalWorkSeconds = 0;
      let completedWorkCount = 0;
      let totalBreakSeconds = 0;
      let completedSessionsCount = 0;

      for (const s of inRange) {
        if (s.mode === "work") {
          totalWorkSeconds += s.actual_seconds;
          if (s.status === "completed") completedWorkCount += 1;
        } else if (s.mode === "break" || s.mode === "long_break") {
          totalBreakSeconds += s.actual_seconds;
        }
        if (s.status === "completed") {
          completedSessionsCount += 1;
        }
      }

      return [
        {
          total_work_seconds: totalWorkSeconds,
          completed_work_count: completedWorkCount,
          total_break_seconds: totalBreakSeconds,
          completed_sessions_count: completedSessionsCount,
        },
      ];
    }

    if (
      normalized.includes("FROM SESSIONS") &&
      normalized.includes("WHERE STARTED_AT >=")
    ) {
      const start = String(values[0] ?? "");
      const end = String(values[1] ?? "");
      return sortSessionsDesc(
        sessions.filter((s) => s.started_at >= start && s.started_at < end)
      ).map((s) => ({ ...s }));
    }

    if (normalized.includes("FROM SESSIONS")) {
      const limit = values.length > 0 ? Math.max(0, Number(values[0])) : 50;
      return sortSessionsDesc(sessions)
        .slice(0, limit)
        .map((s) => ({ ...s }));
    }

    return [];
  }

  // --------------------------------------------------------------------------
  // 4. Tauri v2 コールバック＆イベントシステムモック
  // --------------------------------------------------------------------------
  let nextCallbackId = 1;
  let nextEventId = 1;
  const callbacks = new Map();
  /** @type {Map<string, Array<{ eventId: number, callbackId: number }>>} */
  const eventListeners = new Map();

  function transformCallback(callback, once = false) {
    const id = nextCallbackId++;
    callbacks.set(id, { callback, once });
    return id;
  }

  function unregisterCallback(id) {
    callbacks.delete(id);
  }

  function invokeCallback(callbackId, data) {
    const entry = callbacks.get(callbackId);
    if (!entry) return;
    if (entry.once) {
      callbacks.delete(callbackId);
    }
    entry.callback(data);
  }

  function unregisterEventListener(eventName, eventId) {
    const list = eventListeners.get(eventName);
    if (!list) return;
    const next = list.filter((item) => item.eventId !== eventId);
    if (next.length === 0) {
      eventListeners.delete(eventName);
    } else {
      eventListeners.set(eventName, next);
    }
  }

  function emitMockEvent(eventName, payload) {
    const list = eventListeners.get(eventName);
    if (!list) return 0;
    let delivered = 0;
    for (const item of [...list]) {
      invokeCallback(item.callbackId, {
        event: eventName,
        id: item.eventId,
        payload,
      });
      delivered += 1;
    }
    return delivered;
  }

  // --------------------------------------------------------------------------
  // 5. Window API & Break Guard モニター状態モック
  // --------------------------------------------------------------------------
  const mockMonitor = {
    name: "Intervalis Virtual Display",
    scaleFactor: 2,
    position: { x: 0, y: 0 },
    size: { width: 3840, height: 2160 },
    workArea: {
      position: { x: 0, y: 0 },
      size: { width: 3840, height: 2080 },
    },
  };

  const winState = {
    width: 980,
    height: 720,
    x: 240,
    y: 160,
    decorated: true,
    alwaysOnTop: false,
    resizable: true,
    maximized: false,
  };

  const monitorState = {
    active: false,
    intervalMs: null,
  };

  async function mockInvoke(cmd, args = {}) {
    switch (cmd) {
      // --- Event Plugin ---
      case "plugin:event|listen": {
        const eventName = String(args.event ?? "");
        const callbackId = Number(args.handler);
        const eventId = nextEventId++;
        const list = eventListeners.get(eventName) ?? [];
        list.push({ eventId, callbackId });
        eventListeners.set(eventName, list);
        return eventId;
      }
      case "plugin:event|unlisten": {
        unregisterEventListener(String(args.event ?? ""), Number(args.eventId));
        return null;
      }
      case "plugin:event|emit":
      case "plugin:event|emit_to": {
        emitMockEvent(String(args.event ?? ""), args.payload);
        return null;
      }

      // --- SQLite Plugin ---
      case "plugin:sql|load":
        return args.db ?? "sqlite:intervalis.db";
      case "plugin:sql|close":
        return true;
      case "plugin:sql|execute":
        return handleSqlExecute(args.query, args.values);
      case "plugin:sql|select":
        return handleSqlSelect(args.query, args.values);

      // --- Window API (useWindowMode.ts) ---
      case "plugin:window|is_decorated":
        return winState.decorated;
      case "plugin:window|is_always_on_top":
        return winState.alwaysOnTop;
      case "plugin:window|is_resizable":
        return winState.resizable;
      case "plugin:window|is_maximized":
        return winState.maximized;
      case "plugin:window|scale_factor":
        return 2;
      case "plugin:window|inner_size":
        return { width: winState.width * 2, height: winState.height * 2 };
      case "plugin:window|outer_position":
        return { x: winState.x, y: winState.y };
      case "plugin:window|set_decorations":
        winState.decorated = Boolean(args.value);
        return null;
      case "plugin:window|set_resizable":
        winState.resizable = Boolean(args.value);
        return null;
      case "plugin:window|set_always_on_top":
        winState.alwaysOnTop = Boolean(args.value);
        return null;
      case "plugin:window|set_min_size":
        return null;
      case "plugin:window|set_size": {
        const val = args.value?.Logical ?? args.value?.Physical ?? args.value;
        if (val && typeof val.width === "number" && typeof val.height === "number") {
          const isPhysical = Boolean(args.value?.Physical);
          winState.width = isPhysical ? Math.round(val.width / 2) : val.width;
          winState.height = isPhysical ? Math.round(val.height / 2) : val.height;
        }
        return null;
      }
      case "plugin:window|set_position": {
        const val = args.value?.Physical ?? args.value?.Logical ?? args.value;
        if (val && typeof val.x === "number" && typeof val.y === "number") {
          winState.x = val.x;
          winState.y = val.y;
        }
        return null;
      }
      case "plugin:window|maximize":
        winState.maximized = true;
        return null;
      case "plugin:window|unmaximize":
        winState.maximized = false;
        return null;
      case "plugin:window|start_dragging":
        return null;
      case "plugin:window|available_monitors":
        return [mockMonitor];
      case "plugin:window|current_monitor":
        return mockMonitor;

      // --- Break Guard カスタムコマンド (src-tauri/src/break_guard.rs) ---
      case "start_break_guard_monitor":
        monitorState.active = true;
        monitorState.intervalMs = Number(args.intervalMs ?? 1000);
        return null;
      case "stop_break_guard_monitor":
        monitorState.active = false;
        monitorState.intervalMs = null;
        return null;

      // --- Notification Plugin ---
      case "plugin:notification|is_permission_granted":
        return true;

      default:
        return null;
    }
  }

  // `@tauri-apps/api/core` の `isTauri()` が参照するフラグ
  window.isTauri = true;

  // `@tauri-apps/api/core` / `window` が参照する Tauri v2 内部ブリッジ
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
    invoke: mockInvoke,
    transformCallback,
    unregisterCallback,
    convertFileSrc: (filePath) => filePath,
  };

  // `@tauri-apps/api/event` の unlisten 処理が参照する内部ブリッジ
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: unregisterEventListener,
  };

  // 撮影スクリプト（Playwright 側）から仮想クロック進行・イベント注入を行うためのテスト制御口
  window.__INTERVALIS_MOCK__ = {
    advanceClock(ms) {
      clockOffsetMs += Number(ms) || 0;
      return Date.now();
    },
    emitEvent(eventName, payload) {
      return emitMockEvent(eventName, payload);
    },
    getMonitorState() {
      return { ...monitorState };
    },
  };
}

// ============================================================================
// ブラウザ起動・PNG 情報読み取り・ログ整形ヘルパー
// ============================================================================

async function launchBrowser() {
  const candidates = [
    { channel: "msedge", label: "Microsoft Edge" },
    { channel: "chrome", label: "Google Chrome" },
  ];
  const failures = [];

  for (const candidate of candidates) {
    try {
      const browser = await chromium.launch({
        channel: candidate.channel,
        headless: true,
        args: ["--disable-gpu", "--no-first-run", "--disable-extensions"],
      });
      return { browser, browserLabel: candidate.label };
    } catch (err) {
      failures.push(
        `${candidate.label} (channel: "${candidate.channel}"): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  throw new Error(
    [
      "スクリーンショット撮影に利用可能なヘッドレスブラウザ（Microsoft Edge / Google Chrome）を起動できませんでした。",
      ...failures.map((line) => `  - ${line}`),
    ].join("\n")
  );
}

/**
 * PNG ファイル先頭の IHDR チャンク（バイト 16..23）から幅・高さピクセル数とファイルサイズを読み取る。
 */
async function readPngMetrics(filePath) {
  const buf = await fs.readFile(filePath);
  const isPng = buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47;
  return {
    width: isPng ? buf.readUInt32BE(16) : 0,
    height: isPng ? buf.readUInt32BE(20) : 0,
    bytes: buf.length,
  };
}

function formatSize(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB (${bytes.toLocaleString("en-US")} bytes)`;
}

function toDisplayPath(targetPath) {
  return path.relative(PROJECT_ROOT, targetPath).split(path.sep).join("/");
}

/**
 * 指定ファイルへスクリーンショットを撮影し、PNG メトリクスを返す。
 */
async function captureShot(page, fileName, { fullPage = false, label }) {
  const outPath = path.join(IMAGES_DIR, fileName);
  await page.screenshot({
    path: outPath,
    type: "png",
    fullPage,
    animations: "allow",
  });
  const metrics = await readPngMetrics(outPath);
  console.log(
    `  ✓ ${fileName.padEnd(28)} | ${String(metrics.width).padStart(4)}x${String(
      metrics.height
    ).padEnd(4)} px | ${formatSize(metrics.bytes).padEnd(24)} | ${label}`
  );
  return { fileName, outPath, label, ...metrics };
}

// ============================================================================
// メイン撮影フロー
// ============================================================================

async function main() {
  const startedAt = Date.now();
  await fs.mkdir(IMAGES_DIR, { recursive: true });

  console.log("=== Intervalis ドキュメント用スクリーンショット自動撮影 ===");
  console.log(`出力先     : ${toDisplayPath(IMAGES_DIR)}`);
  console.log(`解像度倍率 : deviceScaleFactor = ${DEVICE_SCALE_FACTOR} (HiDPI)`);

  // Vite 開発サーバーを 127.0.0.1 の空きポートへ一時起動（vite.config.ts の固定ポート 1420 を上書き）
  const viteServer = await createServer({
    root: PROJECT_ROOT,
    server: {
      host: "127.0.0.1",
      port: 0,
      strictPort: false,
      hmr: false,
    },
    logLevel: "silent",
  });

  let browser = null;
  let context = null;
  const pageErrors = [];

  try {
    await viteServer.listen();
    const address = viteServer.httpServer?.address();
    if (!address || typeof address === "string") {
      throw new Error("一時 Vite サーバーの待受ポートを取得できませんでした。");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    console.log(`ローカルURL: ${baseUrl} (一時起動・終了時に自動停止)`);

    const launched = await launchBrowser();
    browser = launched.browser;
    console.log(`ブラウザ   : ${launched.browserLabel} (headless / offline / zero OS permissions)`);
    console.log("");

    context = await browser.newContext({
      viewport: NORMAL_VIEWPORT,
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
    });

    const page = await context.newPage();

    // 完全オフライン方針: ローカル 127.0.0.1:<port> 以外の http/https 通信をすべて遮断する
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (/^https?:\/\//i.test(url)) {
        const isLocal = url === baseUrl || url.startsWith(`${baseUrl}/`);
        if (!isLocal) {
          console.warn(`[WARN] オフライン方針により外部通信を遮断しました: ${url}`);
          return route.abort();
        }
      }
      return route.continue();
    });

    page.on("pageerror", (err) => {
      pageErrors.push(err instanceof Error ? err.message : String(err));
    });

    // ヘッドレスブラウザ内だけに Tauri v2 軽量インメモリモックを注入（本番コード無変更・実 DB 未使用）
    const seedData = buildSeedData();
    await page.addInitScript(installTauriMock, seedData);

    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.getByText("ポモドーロ標準").first().waitFor({ state: "visible", timeout: 15000 });
    await page.getByText("25:00").waitFor({ state: "visible", timeout: 15000 });
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }
    });

    const results = [];

    // ------------------------------------------------------------------------
    // 1. タイマー画面（通常待機中）: 980x720 + fullPage（本日の記録ストリップまで収める）
    // ------------------------------------------------------------------------
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole("button", { name: "最前面ミニモードへ切替", exact: true }).waitFor({ state: "visible" });
    await page.getByText("本日の記録").waitFor({ state: "visible" });
    await page.waitForTimeout(250);
    results.push(
      await captureShot(page, "timer.png", {
        fullPage: true,
        label: "タイマー画面（通常待機中）",
      })
    );

    // ------------------------------------------------------------------------
    // 2. プリセット作成・編集モーダル: 980x720
    // ------------------------------------------------------------------------
    await page.getByRole("button", { name: "新規プリセット", exact: true }).click();
    await page.locator("#preset-modal-title").waitFor({ state: "visible" });
    // 入力欄の点滅キャレットが映り込まないようフォーカスを外す
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
    await page.waitForTimeout(200);
    results.push(
      await captureShot(page, "preset_modal.png", {
        fullPage: false,
        label: "新規プリセット作成モーダル",
      })
    );
    await page.getByRole("button", { name: "キャンセル", exact: true }).click();
    await page.locator("#preset-modal-title").waitFor({ state: "hidden" });

    // ------------------------------------------------------------------------
    // 3. 最前面ミニモード（通常表示）: 290x76 論理サイズ（580x152 物理）
    //    作業カウントダウンを 5 分進めて進捗バーが視認できる自然な稼働状態を撮影する
    // ------------------------------------------------------------------------
    await page.getByRole("button", { name: "開始", exact: true }).click();
    await page.getByRole("button", { name: "一時停止", exact: true }).waitFor({ state: "visible" });
    await page.evaluate(() => window.__INTERVALIS_MOCK__.advanceClock(5 * 60 * 1000));
    await page.waitForTimeout(300);

    await page.getByRole("button", { name: "最前面ミニモードへ切替", exact: true }).click();
    await page.getByRole("button", { name: "通常モードへ戻る", exact: true }).waitFor({ state: "visible" });
    await page.setViewportSize(MINI_VIEWPORT);
    await page.waitForTimeout(350);
    results.push(
      await captureShot(page, "mini_mode.png", {
        fullPage: false,
        label: "最前面ミニモード（通常表示・作業中）",
      })
    );

    // 通常モードへ復帰してリセット
    await page.getByRole("button", { name: "通常モードへ戻る", exact: true }).click();
    await page.setViewportSize(NORMAL_VIEWPORT);
    await page.getByRole("button", { name: "リセット", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "リセット", exact: true }).click();

    // ------------------------------------------------------------------------
    // 4. タイマー画面（休憩無視検知・自動一時停止中）: 980x720 + fullPage
    //    手順:
    //      a) 短休憩へ切替 → 開始（10 秒猶予へ入る）
    //      b) 仮想クロックを +12 秒進めて猶予期間を抜け、「PC操作ガード監視中」へ移行
    //      c) 1 秒刻みで 10 回 `break-guard:idle-sample`（idle_ms=150）を注入し、
    //         リーキーバケット 0 -> 10 で厳格モード自動一時停止を発動させる
    //      d) 追加で idle_ms=2150 を 1 回送り、「あと 3 秒」＆進捗バー 43% の状態で固定
    // ------------------------------------------------------------------------
    await page.getByRole("button", { name: "短休憩", exact: true }).click();
    await page.getByText("PC操作ガード待機中").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "開始", exact: true }).click();
    await page.getByText("PC操作ガード猶予中").waitFor({ state: "visible" });

    // 10 秒開始猶予を通過させて監視中状態にする
    await page.evaluate(() => window.__INTERVALIS_MOCK__.advanceClock(12_000));
    await page.getByText("PC操作ガード監視中").waitFor({ state: "visible", timeout: 5000 });

    // 連続 PC 操作（idle_ms < 2000ms）を 10 サンプル流し込み、閾値 10 到達で自動一時停止を発動
    await page.evaluate(() => {
      for (let i = 0; i < 10; i += 1) {
        const now = window.__INTERVALIS_MOCK__.advanceClock(1_000);
        window.__INTERVALIS_MOCK__.emitEvent("break-guard:idle-sample", {
          idle_ms: 150,
          sampled_at_ms: now,
        });
      }
    });
    await page
      .getByText("休憩中のPC操作を検知して一時停止しています")
      .waitFor({ state: "visible", timeout: 5000 });

    // 自動再開カウントダウン（5秒無操作）の途中状態（あと 3 秒・進捗バー 43%）を再現
    await page.evaluate(() => {
      const now = window.__INTERVALIS_MOCK__.advanceClock(250);
      window.__INTERVALIS_MOCK__.emitEvent("break-guard:idle-sample", {
        idle_ms: 2150,
        sampled_at_ms: now,
      });
    });
    await page.getByText("あと 3 秒").waitFor({ state: "visible", timeout: 5000 });
    await page.getByRole("button", { name: "今回の休憩だけ解除", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "休憩をスキップして作業へ", exact: true }).waitFor({ state: "visible" });

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(350);
    results.push(
      await captureShot(page, "timer_break_guard.png", {
        fullPage: true,
        label: "タイマー画面（休憩無視検知・自動一時停止中）",
      })
    );

    // ------------------------------------------------------------------------
    // 5. 最前面ミニモード（休憩無視検知・自動一時停止中）: 290x76 論理サイズ
    //    4 の自動一時停止状態のままミニモードへ切り替えて撮影する
    // ------------------------------------------------------------------------
    await page.getByRole("button", { name: "最前面ミニモードへ切替", exact: true }).click();
    await page.setViewportSize(MINI_VIEWPORT);
    await page.getByText("停止・再開まで 3s").waitFor({ state: "visible", timeout: 5000 });
    await page.waitForTimeout(350);
    results.push(
      await captureShot(page, "mini_mode_break_guard.png", {
        fullPage: false,
        label: "最前面ミニモード（休憩無視検知・自動一時停止中）",
      })
    );

    // 通常モードへ復帰し、作業モードの待機状態へ戻す
    await page.getByRole("button", { name: "通常モードへ戻る", exact: true }).click();
    await page.setViewportSize(NORMAL_VIEWPORT);
    await page.getByRole("button", { name: "リセット", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "リセット", exact: true }).click();
    await page.getByRole("button", { name: "作業", exact: true }).click();

    // ------------------------------------------------------------------------
    // 6. 履歴・分析タブ: 980x720 + fullPage
    // ------------------------------------------------------------------------
    await page.getByRole("button", { name: "履歴・分析", exact: true }).click();
    await page.getByText("本日の合計作業時間").waitFor({ state: "visible" });
    await page.getByText("セッション履歴").waitFor({ state: "visible" });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    results.push(
      await captureShot(page, "history.png", {
        fullPage: true,
        label: "履歴・分析タブ",
      })
    );

    // ------------------------------------------------------------------------
    // 7. 設定タブ: 980x720 + fullPage（休憩無視検知＋「仕組みを詳しく見る」まで全体収録）
    // ------------------------------------------------------------------------
    await page.getByRole("button", { name: "設定", exact: true }).click();
    await page.getByText("サウンド設定（Web Audio API）").waitFor({ state: "visible" });
    await page.getByRole("button", { name: "仕組みを詳しく見る", exact: true }).waitFor({ state: "visible" });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    results.push(
      await captureShot(page, "settings.png", {
        fullPage: true,
        label: "設定タブ（休憩無視検知セクション含む全体）",
      })
    );

    // ------------------------------------------------------------------------
    // 8. 休憩無視検知の仕組み解説モーダル: 980x720
    // ------------------------------------------------------------------------
    await page.getByRole("button", { name: "仕組みを詳しく見る", exact: true }).click();
    await page.locator("#break-guard-help-title").waitFor({ state: "visible" });
    await page.waitForTimeout(250);
    results.push(
      await captureShot(page, "break_guard_help_modal.png", {
        fullPage: false,
        label: "休憩無視検知の仕組み解説モーダル",
      })
    );

    if (pageErrors.length > 0) {
      throw new Error(
        `撮影中にページ内例外が ${pageErrors.length} 件発生しました:\n  - ${pageErrors.join("\n  - ")}`
      );
    }

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log("");
    console.log(`完了: ${results.length} 枚のスクリーンショットを生成しました（処理時間: ${elapsedSec} 秒）。`);
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
    await viteServer.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(
    `[ERROR] スクリーンショット自動撮影に失敗しました:\n${
      err instanceof Error ? err.message : String(err)
    }`
  );
  process.exit(1);
});

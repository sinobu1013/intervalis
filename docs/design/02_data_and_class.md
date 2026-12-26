# 02. データ設計・型/モジュール構造書

対象DB: SQLite (`sqlite:intervalis.db` / Windows 実パス: `%APPDATA%\com.intervalis.app\intervalis.db`)  
対象実装: `src/types/index.ts`, `src/lib/db/*`, `src/features/settings/settingsStorage.ts`, `src/features/timer/useWindowMode.ts`

---

## 1. ER図

`presets`（タイマー設定）と `sessions`（実行ログ）の 1 対 0..N リレーションです。プリセット削除時も過去ログの整合性と表示名を維持するため、外部キーには `ON DELETE SET NULL` を設定し、`sessions.preset_name_snapshot` に記録時点のプリセット名を保持しています。

```mermaid
erDiagram
    presets ||--o{ sessions : "preset_id (ON DELETE SET NULL)"

    presets {
        INTEGER id PK "AUTOINCREMENT 主キー"
        TEXT name "プリセット名 NOT NULL"
        INTEGER work_minutes "作業時間(分) NOT NULL DEFAULT 25"
        INTEGER break_minutes "短休憩(分) NOT NULL DEFAULT 5"
        INTEGER long_break_minutes "長休憩(分) NOT NULL DEFAULT 15"
        INTEGER cycles "長休憩までのセット数 NOT NULL DEFAULT 4"
        INTEGER auto_start "自動開始 0:手動 1:自動 DEFAULT 0"
        INTEGER sound_enabled "終了音 0:無効 1:有効 DEFAULT 1"
        INTEGER is_default "初期プリセットフラグ 0/1 DEFAULT 0"
        TEXT created_at "作成日時 localtime"
        TEXT updated_at "更新日時 localtime"
    }

    sessions {
        INTEGER id PK "AUTOINCREMENT 主キー"
        INTEGER preset_id FK "参照先 presets.id NULL許可"
        TEXT preset_name_snapshot "記録時プリセット名 NOT NULL"
        TEXT mode "work / break / long_break"
        TEXT started_at "開始日時 localtime NOT NULL"
        TEXT ended_at "終了日時 localtime NOT NULL"
        INTEGER planned_seconds "予定秒数 NOT NULL"
        INTEGER actual_seconds "実績秒数 NOT NULL"
        TEXT status "completed / aborted"
        TEXT category_tag "カテゴリタグ DEFAULT ''"
        TEXT memo "振り返りメモ DEFAULT ''"
        TEXT created_at "作成日時 localtime"
    }
```

---

## 2. テーブル定義書と初期シードデータ仕様

データベース接続時（`src/lib/db/connection.ts`）に `PRAGMA foreign_keys = ON;` を実行し、以下の2テーブルと1インデックスを `IF NOT EXISTS` で自動作成します。

### 2.1 `presets` テーブル

| カラム名 | SQLite 型 | NULL | デフォルト値 | 制約 | 用途・取り得る値 |
| --- | --- | :---: | --- | --- | --- |
| `id` | `INTEGER` |不可 | 自動採番 | `PRIMARY KEY AUTOINCREMENT` | プリセットの一意ID |
| `name` | `TEXT` | 不可 | なし | `NOT NULL` | プリセット表示名（UI入力は `trim()` 済み・1〜40文字） |
| `work_minutes` | `INTEGER` | 不可 | `25` | `NOT NULL` | 作業フェーズの長さ（分）。UI入力範囲 `1..180` |
| `break_minutes` | `INTEGER` | 不可 | `5` | `NOT NULL` | 短休憩フェーズの長さ（分）。UI入力範囲 `1..60` |
| `long_break_minutes` | `INTEGER` | 不可 | `15` | `NOT NULL` | 長休憩フェーズの長さ（分）。UI入力範囲 `1..90` |
| `cycles` | `INTEGER` | 不可 | `4` | `NOT NULL` | 長休憩に入るまでの作業セット数。UI入力範囲 `1..12` |
| `auto_start` | `INTEGER` | 不可 | `0` | `NOT NULL` | 次フェーズ自動開始フラグ（`0`: 手動、`1`: 自動開始） |
| `sound_enabled` | `INTEGER` | 不可 | `1` | `NOT NULL` | フェーズ終了時チャイム音フラグ（`0`: 無効、`1`: 有効） |
| `is_default` | `INTEGER` | 不可 | `0` | `NOT NULL` | デフォルトプリセット識別フラグ（`0`: 通常、`1`: デフォルト）。一覧の並び順（`is_default DESC, id ASC`）および初回起動時のフォールバック選択に使用 |
| `created_at` | `TEXT` | 不可 | `(datetime('now', 'localtime'))` | `NOT NULL` | 作成日時（`'YYYY-MM-DD HH:MM:SS'` ローカル時刻） |
| `updated_at` | `TEXT` | 不可 | `(datetime('now', 'localtime'))` | `NOT NULL` | 更新日時（`updatePreset` 実行時に `datetime('now', 'localtime')` で更新） |

### 2.2 `sessions` テーブル

| カラム名 | SQLite 型 | NULL | デフォルト値 | 制約 | 用途・取り得る値 |
| --- | --- | :---: | --- | --- | --- |
| `id` | `INTEGER` | 不可 | 自動採番 | `PRIMARY KEY AUTOINCREMENT` | セッション記録の一意ID |
| `preset_id` | `INTEGER` | **許可** | `NULL` | `FOREIGN KEY (preset_id) REFERENCES presets(id) ON DELETE SET NULL` | 実行時に選択していたプリセットID。該当プリセット削除時は `NULL` に更新 |
| `preset_name_snapshot` | `TEXT` | 不可 | なし | `NOT NULL` | 実行時点のプリセット名スナップショット（プリセット名変更・削除後も当時の名称を保持） |
| `mode` | `TEXT` | 不可 | なし | `NOT NULL CHECK(mode IN ('work', 'break', 'long_break'))` | 実行フェーズ種別 |
| `started_at` | `TEXT` | 不可 | なし | `NOT NULL` | フェーズ開始日時（`'YYYY-MM-DD HH:MM:SS'` ローカル時刻） |
| `ended_at` | `TEXT` | 不可 | なし | `NOT NULL` | フェーズ終了日時（`'YYYY-MM-DD HH:MM:SS'` ローカル時刻） |
| `planned_seconds` | `INTEGER` | 不可 | なし | `NOT NULL` | 当該フェーズの予定秒数（`分 * 60`） |
| `actual_seconds` | `INTEGER` | 不可 | なし | `NOT NULL` | 一時停止時間を除外した実稼働秒数（最小 `1` 秒。完了時は `planned_seconds` との差が ±1 秒以内なら `planned_seconds` に補正） |
| `status` | `TEXT` | 不可 | なし | `NOT NULL CHECK(status IN ('completed', 'aborted'))` | 終了ステータス（`completed`: 完了、`aborted`: 途中終了して記録） |
| `category_tag` | `TEXT` | 許可 | `''` | なし | 任意のカテゴリタグ（`trim()` 済み・UI最大24文字。将来のタグ別集計用） |
| `memo` | `TEXT` | 許可 | `''` | なし | 任意の振り返りメモ（Step 1 では空文字 `""` を保存。将来の拡張用） |
| `created_at` | `TEXT` | 不可 | `(datetime('now', 'localtime'))` | `NOT NULL` | レコード作成日時（`'YYYY-MM-DD HH:MM:SS'` ローカル時刻） |

### 2.3 インデックスと日時フォーマット規約
- **インデックス**: `CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at);`
- **日時フォーマット規約**: SQLite の `datetime('now', 'localtime')` と完全に一致させるため、`src/lib/datetime.ts` の `formatLocalSqlDateTime(date)` によりすべての `started_at` / `ended_at` および検索範囲パラメータをローカル時刻の `'YYYY-MM-DD HH:MM:SS'` 文字列で統一しています（UTC の `.toISOString()` は不使用）。これにより文字列の辞書順ソート・`>= $1 AND < $2` 範囲検索・インデックス活用がタイムゾーンずれなく成立します。

### 2.4 初期シードデータ仕様（`src/lib/db/connection.ts`）
- **実行条件**: `SELECT COUNT(*) as count FROM presets` の結果が `0` 件のときのみ2件を `INSERT` します。
- **重複投入防止機構**: `getDb()` はモジュールスコープのシングルトン Promise (`let dbPromise: Promise<Database> | null = null`) を返すため、React 19 の `<StrictMode>` による開発時の二重 `useEffect` 実行でも初期化とシード処理は必ず1回しか走りません。初期化に失敗した場合は `dbPromise = null` へリセットし再試行可能にします。

| # | `name` | `work_minutes` | `break_minutes` | `long_break_minutes` | `cycles` | `auto_start` | `sound_enabled` | `is_default` |
| :-: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | `ポモドーロ標準` | `25` | `5` | `15` | `4` | `0` | `1` | `1` |
| 2 | `開発集中` | `50` | `10` | `20` | `3` | `0` | `1` | `0` |

### 2.5 実装済み Repository クエリ一覧

| ファイル | 関数名 | SQL 概要 / パラメータ | 戻り値 |
| --- | --- | --- | --- |
| `presetRepository.ts` | `getAllPresets()` | `SELECT * FROM presets ORDER BY is_default DESC, id ASC` | `Promise<Preset[]>` |
| `presetRepository.ts` | `getPresetById(id)` | `SELECT * FROM presets WHERE id = $1 LIMIT 1` | `Promise<Preset \| null>` |
| `presetRepository.ts` | `createPreset(input)` | `INSERT INTO presets (...) VALUES ($1..$7, 0)` 後、`lastInsertId`（取得不可時は全件末尾）を再取得 | `Promise<Preset>` |
| `presetRepository.ts` | `updatePreset(id, input)` | `UPDATE presets SET name=$1..sound_enabled=$7, updated_at=datetime('now','localtime') WHERE id=$8` 後、`getPresetById(id)` | `Promise<Preset>` |
| `presetRepository.ts` | `deletePreset(id)` | `DELETE FROM presets WHERE id = $1` | `Promise<void>` |
| `sessionRepository.ts` | `createSession(input)` | `INSERT INTO sessions (...) VALUES ($1..$10)` | `Promise<number>` (`lastInsertId`) |
| `sessionRepository.ts` | `getSessionsByDateRange(startLocal, endLocal)` | `SELECT * FROM sessions WHERE started_at >= $1 AND started_at < $2 ORDER BY started_at DESC, id DESC` | `Promise<Session[]>` |
| `sessionRepository.ts` | `getTodaySessions()` | `getLocalDateRangeForToday()` の `[本日 00:00:00, 翌日 00:00:00)` で `getSessionsByDateRange` を呼出 | `Promise<Session[]>` |
| `sessionRepository.ts` | `getRecentSessions(limit = 50)` | `SELECT * FROM sessions ORDER BY started_at DESC, id DESC LIMIT $1` | `Promise<Session[]>` |
| `sessionRepository.ts` | `getTodaySummary()` | 本日範囲の `SUM(CASE WHEN mode='work' THEN actual_seconds ...)` 等4指標を1クエリで集計 | `Promise<DailySummary>` |
| `sessionRepository.ts` | `deleteSession(id)` | `DELETE FROM sessions WHERE id = $1` | `Promise<void>` |

---

## 3. LocalStorage 保存仕様

### 3.1 アプリ共通設定（`intervalis_settings_v1`）

実装ファイル: `src/features/settings/settingsStorage.ts`  
保存キー: `"intervalis_settings_v1"`（JSON 文字列として保存）

| プロパティ名 | TypeScript 型 | デフォルト値 (`DEFAULT_SETTINGS`) | 読込時バリデーション・クランプ | 更新タイミング |
| --- | --- | --- | --- | --- |
| `volume` | `number` | `0.6` | `typeof === "number"` かつ `Number.isFinite` なら `0..1` にクランプ、不正時は `0.6` | `SettingsView` の音量スライダー変更時 |
| `notificationsEnabled` | `boolean` | `true` | `typeof === "boolean"` 以外は `true` | `SettingsView` の通知トグル変更時 |
| `soundEnabledGlobal` | `boolean` | `true` | `typeof === "boolean"` 以外は `true` | `SettingsView` のサウンド有効トグル変更時 |
| `chimeType` | `"soft" \| "bright" \| "gentle"` | `"soft"` | 3値のいずれかでなければ `"soft"` | `SettingsView` の音色タイプ選択時 |
| `lastSelectedPresetId` | `number \| null` | `null` | `typeof === "number"` かつ `Number.isInteger` でなければ `null` | `PresetBar` でのプリセット選択時、または新規プリセット作成成功時 (`saveLastPresetId`) |
| `breakGuardMode` | `"strict" \| "warn" \| "off"` | `"strict"` | 3値のいずれかでなければ `"strict"` | `SettingsView` の休憩無視検知・動作モード選択時 |
| `breakGuardSensitivity` | `"high" \| "normal" \| "low"` | `"normal"` | 3値のいずれかでなければ `"normal"` | `SettingsView` の休憩無視検知・検知感度選択時 |
| `preCountdownEnabled` | `boolean` | `true` | `typeof === "boolean"` 以外は `true` | `SettingsView` の 10 秒前予告カウントダウン有効トグル変更時 |
| `preCountdownSoundEnabled` | `boolean` | `true` | `typeof === "boolean"` 以外は `true` | `SettingsView` の 10 秒前予告音有効トグル変更時 |
| `preCountdownSoundStyle` | `"accent" \| "tick"` | `"accent"` | 2値のいずれかでなければ `"accent"` | `SettingsView` の予告音スタイル選択時 |
| `phaseOverlayEnabled` | `boolean` | `true` | `typeof === "boolean"` 以外は `true` | `SettingsView` の全画面通知オーバーレイ有効トグル変更時 |
| `phaseOverlayTrigger` | `"both" \| "work_end_only" \| "break_end_only"` | `"both"` | 3値のいずれかでなければ `"both"` | `SettingsView` のオーバーレイ表示タイミング選択時 |
| `phaseOverlayMultiMonitor` | `boolean` | `true` | `typeof === "boolean"` 以外は `true` | `SettingsView` の全モニター表示トグル変更時 |
| `phaseOverlayAutoCloseSeconds` | `number` | `90` | `60 \| 90 \| 120` のいずれかでなければ `90` | `SettingsView` の自動クローズ秒数選択時 |

- **SQLite スキーマ不変**: 今回の機能拡張では SQLite の `presets` / `sessions` テーブル定義は一切変更していません。作業中の `+5分延長` は `targetEndRef` と `plannedSeconds` の加算で 1 つの連続セッションとして既存スキーマへ保存されます。

- **例外時フォールバック**: `loadSettings()` での `localStorage.getItem` / `JSON.parse` 失敗時は `{ ...DEFAULT_SETTINGS }` を返却し、`saveSettings()` での書き込み失敗（ストレージ制限等）は例外を握りつぶしてアプリ動作を継続します。

### 3.2 ミニモードウィンドウ位置（`intervalis_mini_position_v1`）

実装ファイル: `src/features/timer/useWindowMode.ts`  
保存キー: `"intervalis_mini_position_v1"`（JSON 文字列として保存）

| プロパティ名 | TypeScript 型 | 座標系 | 読込・保存時バリデーション | 更新タイミング |
| --- | --- | --- | --- | --- |
| `x` | `number` | 物理ピクセル (`PhysicalPosition.x`) | `Number.isFinite` かつ `> -30000`（Windows 最小化時の `-32000` を除外）、`Math.round` で整数化 | ミニモード中のウィンドウ移動（`onMoved` 250ms デバウンス）およびミニ→通常復帰時（`outerPosition()`） |
| `y` | `number` | 物理ピクセル (`PhysicalPosition.y`) | `Number.isFinite` かつ `> -30000`、`Math.round` で整数化 | 同上 |

- **モード非永続化ポリシー**: ウィンドウモード（`"normal"` / `"mini"`）自体は `localStorage` に保存せず、起動時は常に `"normal"` で開始します（ミニモード終了後の次回起動安全性を保証）。
- **復元時範囲検証**: `enterMiniMode()` での位置復元時は `availableMonitors()` の全接続モニター領域と照合し、該当モニターの `workArea` へクランプします。外部モニター取り外し等で画面外の場合は `currentMonitor() ?? monitors[0]` の `workArea` 右上（論理余白 `24px`）へフォールバックします。

---

## 4. 型・モジュール関連図

主要な TypeScript 型（`src/types/index.ts`）、Repository 層（`src/lib/db/*`）、カスタムフック・ドメインロジック（`useTimer`, `sound`, `notification`, `settingsStorage`, `datetime`）、UI コンポーネント群の依存関係を示します。

```mermaid
classDiagram
    class Preset {
        +number id
        +string name
        +number work_minutes
        +number break_minutes
        +number long_break_minutes
        +number cycles
        +number auto_start
        +number sound_enabled
        +number is_default
        +string created_at
        +string updated_at
    }

    class PresetInput {
        +string name
        +number work_minutes
        +number break_minutes
        +number long_break_minutes
        +number cycles
        +boolean auto_start
        +boolean sound_enabled
    }

    class Session {
        +number id
        +number preset_id
        +string preset_name_snapshot
        +TimerMode mode
        +string started_at
        +string ended_at
        +number planned_seconds
        +number actual_seconds
        +SessionStatus status
        +string category_tag
        +string memo
        +string created_at
    }

    class CreateSessionInput {
        +number preset_id
        +string preset_name_snapshot
        +TimerMode mode
        +string started_at
        +string ended_at
        +number planned_seconds
        +number actual_seconds
        +SessionStatus status
        +string category_tag
        +string memo
    }

    class DailySummary {
        +number totalWorkSeconds
        +number completedWorkCount
        +number totalBreakSeconds
        +number completedSessionsCount
    }

    class AppSettings {
        +number volume
        +boolean notificationsEnabled
        +boolean soundEnabledGlobal
        +ChimeType chimeType
        +number lastSelectedPresetId
        +BreakGuardMode breakGuardMode
        +BreakGuardSensitivity breakGuardSensitivity
        +boolean preCountdownEnabled
        +boolean preCountdownSoundEnabled
        +PreCountdownSoundStyle preCountdownSoundStyle
        +boolean phaseOverlayEnabled
        +PhaseOverlayTrigger phaseOverlayTrigger
        +boolean phaseOverlayMultiMonitor
        +number phaseOverlayAutoCloseSeconds
    }

    class PhaseCompletionEvent {
        +number completionSeq
        +TimerMode completedMode
        +TimerMode nextMode
        +number nextPlannedSeconds
        +number nextCycle
        +number totalCycles
        +string presetName
        +boolean autoStartedNext
        +number completedAtMs
    }

    class TimerController {
        +TimerMode mode
        +TimerStatus status
        +boolean pausedByBreakGuard
        +number phaseSessionId
        +number currentCycle
        +number totalCycles
        +number remainingMs
        +number plannedSeconds
        +number progress
        +number elapsedActiveSeconds
        +string categoryTag
        +PhaseCompletionEvent lastCompletion
        +setCategoryTag(tag) void
        +start() void
        +pause() void
        +resume() void
        +pauseByBreakGuard() void
        +resumeFromBreakGuard() void
        +extendCurrentPhase(addSeconds) boolean
        +reset() void
        +skip() void
        +finishEarly() Promise~void~
        +selectMode(nextMode) void
    }

    class PhaseOverlayController {
        +boolean isPhaseOverlayOpen
        +boolean isPreCountdownActive
        +number preCountdownSeconds
        +extendWorkByFiveMinutes() void
        +openTestPhaseOverlay(kind) Promise~boolean~
        +forceClosePhaseOverlays() Promise~void~
    }

    class UsePhaseOverlayHook {
        <<hook>>
        +usePhaseOverlayController(options) PhaseOverlayController
    }

    class BreakGuardController {
        +BreakGuardMode mode
        +boolean isAutoPaused
        +boolean isWarning
        +boolean isSnoozed
        +boolean isInGracePeriod
        +number activityScore
        +number threshold
        +number autoResumeRemainingMs
        +snoozeCurrentBreak() void
        +unsnoozeCurrentBreak() void
        +toggleSnoozeCurrentBreak() void
    }

    class BreakGuardIdleSample {
        <<event payload>>
        +number idle_ms
        +number sampled_at_ms
    }

    class UseBreakGuardHook {
        <<hook>>
        +useBreakGuard(options) BreakGuardController
    }

    class DbConnection {
        <<module>>
        -Promise~Database~ dbPromise
        +getDb() Promise~Database~
    }

    class PresetRepository {
        <<module>>
        +getAllPresets() Promise~PresetList~
        +getPresetById(id) Promise~Preset~
        +createPreset(input) Promise~Preset~
        +updatePreset(id, input) Promise~Preset~
        +deletePreset(id) Promise~void~
    }

    class SessionRepository {
        <<module>>
        +createSession(input) Promise~number~
        +getSessionsByDateRange(start, end) Promise~SessionList~
        +getTodaySessions() Promise~SessionList~
        +getRecentSessions(limit) Promise~SessionList~
        +getTodaySummary() Promise~DailySummary~
        +deleteSession(id) Promise~void~
    }

    class UseTimerHook {
        <<hook>>
        +useTimer(options) TimerController
        +getPhaseDurationMinutes(preset, mode) number
        +getNextPhase(mode, cycle, total) NextPhase
        +getModeLabel(mode) string
    }

    class WindowModeController {
        +WindowMode windowMode
        +boolean isMiniMode
        +boolean isTransitioning
        +enterMiniMode() Promise~void~
        +exitMiniMode() Promise~void~
        +toggleWindowMode() Promise~void~
        +startDragging() Promise~void~
    }

    class UseWindowModeHook {
        <<hook>>
        +useWindowMode() WindowModeController
    }

    class SoundModule {
        <<module>>
        +unlockAudioContext() void
        +playChime(kind, options) void
        +playPreCountdownPreview(style, options) void
    }

    class NotificationModule {
        <<module>>
        +sendDesktopNotification(title, body) Promise~boolean~
        +notifyPhaseComplete(done, next, min) Promise~void~
        +notifyBreakGuard(mode) Promise~void~
        +notifyPreCountdown(mode) Promise~void~
    }

    class SettingsStorage {
        <<module>>
        +loadSettings() AppSettings
        +saveSettings(next) void
        +saveLastPresetId(id) AppSettings
    }

    class App {
        <<component>>
        -AppTab activeTab
        -AppSettings settings
        -PresetList presets
        -number selectedPresetId
        -SessionList todaySessions
        -SessionList recentSessions
        -DailySummary todaySummary
    }

    class TimerView {
        <<component>>
    }
    class MiniTimerView {
        <<component>>
    }
    class PresetBar {
        <<component>>
    }
    class PresetModal {
        <<component>>
    }
    class HistoryView {
        <<component>>
    }
    class TodaySummaryCards {
        <<component>>
    }
    class SessionList {
        <<component>>
    }
    class SettingsView {
        <<component>>
    }
    class BreakGuardHelpModal {
        <<component>>
    }
    class PhaseOverlayApp {
        <<subwindow root>>
    }
    class PreCountdownToastApp {
        <<subwindow root>>
    }

    PresetRepository --> DbConnection : "uses getDb()"
    PresetRepository ..> Preset : "returns"
    PresetRepository ..> PresetInput : "accepts"

    SessionRepository --> DbConnection : "uses getDb()"
    SessionRepository ..> Session : "returns"
    SessionRepository ..> CreateSessionInput : "accepts"
    SessionRepository ..> DailySummary : "returns"

    UseTimerHook ..> TimerController : "returns"
    UseTimerHook ..> PhaseCompletionEvent : "emits"
    UseTimerHook --> SessionRepository : "createSession()"
    UseTimerHook --> SoundModule : "unlock / playChime"
    UseTimerHook --> NotificationModule : "notifyPhaseComplete"
    UseTimerHook ..> Preset : "reads"
    UseTimerHook ..> AppSettings : "reads"

    UsePhaseOverlayHook ..> PhaseOverlayController : "returns"
    UsePhaseOverlayHook --> TimerController : "reads lastCompletion / extendCurrentPhase"
    UsePhaseOverlayHook --> SoundModule : "pre_countdown sounds"
    UsePhaseOverlayHook --> NotificationModule : "notifyPreCountdown"
    UsePhaseOverlayHook <..> PhaseOverlayApp : "Tauri events"
    UsePhaseOverlayHook <..> PreCountdownToastApp : "Tauri events"

    SettingsStorage ..> AppSettings : "persists"

    App --> UseTimerHook : "lifts timer state"
    App --> UsePhaseOverlayHook : "lifts overlay controller"
    App --> UseBreakGuardHook : "lifts break guard (overlay aware)"
    App --> UseWindowModeHook : "manages window mode"
    App --> PresetRepository : "loads / mutates"
    App --> SessionRepository : "loads / deletes"
    App --> SettingsStorage : "loads / saves"
    App --> TimerView : "renders"
    App --> MiniTimerView : "renders in mini mode"
    App --> HistoryView : "renders"
    App --> SettingsView : "renders"
    App --> PresetModal : "renders"

    UseBreakGuardHook ..> BreakGuardController : "returns"
    UseBreakGuardHook ..> BreakGuardIdleSample : "listens event"
    UseBreakGuardHook --> TimerController : "auto-pause / auto-resume"
    UseBreakGuardHook --> SoundModule : "break_guard_alert"
    UseBreakGuardHook --> NotificationModule : "notifyBreakGuard"
    UseWindowModeHook ..> WindowModeController : "returns"
    TimerView --> PresetBar : "renders"
    TimerView ..> TimerController : "operates"
    TimerView ..> BreakGuardController : "displays / toggles snooze"
    MiniTimerView ..> TimerController : "operates"
    MiniTimerView ..> BreakGuardController : "displays / toggles snooze"
    HistoryView --> TodaySummaryCards : "renders"
    HistoryView --> SessionList : "renders"
    SettingsView --> BreakGuardHelpModal : "opens"
    SettingsView --> SoundModule : "test chime"
    SettingsView --> NotificationModule : "test toast"
```

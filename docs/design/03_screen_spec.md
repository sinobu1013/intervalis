# 03. 画面遷移・画面仕様書

対象実装: `src/App.tsx`, `src/features/timer/TimerView.tsx`, `src/features/timer/MiniTimerView.tsx`, `src/features/timer/useWindowMode.ts`, `src/features/presets/PresetBar.tsx`, `src/features/presets/PresetModal.tsx`, `src/features/history/HistoryView.tsx`, `src/features/history/TodaySummaryCards.tsx`, `src/features/history/SessionList.tsx`, `src/features/settings/SettingsView.tsx`

---

## 1. 画面遷移図

`App.tsx` が最上位で `useTimer` の状態と `PresetModal` の開閉状態を保持しています。そのため、ヘッダーから `タイマー` / `履歴・分析` / `設定` の各タブを切り替えても `useTimer` はアンマウントされず、実行中のカウントダウンが継続します。

```mermaid
flowchart LR
    Start(("アプリ起動")) --> Boot["App.tsx 初期化 (loading=true)"]
    Boot -->|"DB接続エラー (dbError != null)"| DbErr["DB接続エラー表示 (Tauri起動案内)"]
    Boot -->|"初期化成功 (loading=false)"| Root

    subgraph Root["App.tsx (useTimer・useWindowMode 状態を常時保持)"]
        Header["共通ヘッダー (タイマー / 履歴・分析 / 設定 / ミニモード / 今日バッジ)"]

        Timer["TimerView (タイマー画面 + PresetBar)"]
        Mini["MiniTimerView (最前面ミニモード 290x76)"]
        History["HistoryView (履歴・分析画面)"]
        Settings["SettingsView (設定画面)"]

        ModalCreate["PresetModal (新規作成モード)"]
        ModalEdit["PresetModal (編集・削除モード)"]

        ScopeToday["HistoryView: 本日一覧 (todaySessions)"]
        ScopeRecent["HistoryView: 最近の履歴 最大50件 (recentSessions)"]
    end

    Header -->|"タイマータブ"| Timer
    Header -->|"ミニモードボタン / Ctrl+Shift+M"| Mini
    Mini -->|"展開ボタン / Ctrl+Shift+M"| Header
    Header -->|"履歴・分析タブ / 今日バッジ"| History
    Header -->|"設定タブ"| Settings

    Timer -->|"履歴をすべて見る"| History
    Timer -->|"新規プリセット ボタン"| ModalCreate
    Timer -->|"各プリセット 編集アイコン"| ModalEdit

    ModalCreate -->|"保存 / キャンセル / Escape / 背景クリック"| Timer
    ModalEdit -->|"保存 / 削除確定 / キャンセル / Escape / 背景クリック"| Timer

    History --> ScopeToday
    History --> ScopeRecent
    ScopeToday <-->|"スコープ切替トグル"| ScopeRecent
```

---

## 2. 共通シェル仕様（`src/App.tsx`）

### 2.1 メイン領域の状態分岐
1. `dbError !== null` の場合: 赤枠のエラーカードを表示。「SQLite データベースに接続できませんでした」、エラー詳細メッセージ、`npm run tauri dev` からデスクトップアプリとして起動する案内を表示。
2. `loading === true` の場合: 中央に `読み込み中...` を表示。
3. 上記以外の場合: `activeTab`（`"timer"` / `"history"` / `"settings"`）に応じて該当ビューを表示。

### 2.2 ヘッダー表示項目・操作一覧

| 要素名 | 表示データ元 / 条件 | 操作・イベント | 実行される処理 |
| --- | --- | --- | --- |
| ブランドロゴ・タイトル | 固定（`TimerIcon` + `Intervalis`） | なし | — |
| `タイマー` タブボタン | `activeTab === "timer"` でアクティブ強調 | クリック | `setActiveTab("timer")` |
| `履歴・分析` タブボタン | `activeTab === "history"` でアクティブ強調 | クリック | `setActiveTab("history")` |
| `設定` タブボタン | `activeTab === "settings"` でアクティブ強調 | クリック | `setActiveTab("settings")` |
| `ミニモード` 切替ボタン | `windowMode.isTransitioning \|\| loading \|\| dbError !== null` のとき無効 | クリック / `Ctrl+Shift+M` | `PresetModal` を閉じて `windowMode.enterMiniMode()` を実行 |
| 今日の集中バッジ | `formatSummaryDurationJa(todaySummary.totalWorkSeconds)`（`sm:` 幅 640px 以上のみ表示） | クリック | `setActiveTab("history")` |

---

## 3. 各画面・モーダル詳細仕様

### 3.1 `PresetBar`（`src/features/presets/PresetBar.tsx`）

#### 表示項目一覧

| 要素名 | 表示データ元 | 条件付き表示・スタイル |
| --- | --- | --- |
| プリセットチップ（一覧） | `presets`（`is_default DESC, id ASC` 順） | `preset.id === activePresetId` のとき Indigo 枠線＋グロー背景で強調 |
| プリセット名 | `preset.name` | 常時表示 |
| 作業/休憩時間バッジ | `{preset.work_minutes}/{preset.break_minutes}分` | `tabular-nums` で常時表示 |
| 自動開始アイコン (`Zap`) | `Boolean(preset.auto_start)` | `auto_start === 1` のときのみ黄色アイコンを表示 |
| チャイム状態アイコン | `Boolean(preset.sound_enabled)` | `1` なら `Volume2`、`0` なら `VolumeX` を表示 |
| 編集ボタン (`Pencil`) | 各プリセットごと | 常時表示（非アクティブ時はホバーで不透明度 100%） |
| `+ 新規プリセット` ボタン | 固定（一覧末尾） | 常時表示 |

#### ユーザー操作・イベント一覧

| 操作 | 実行される処理 |
| --- | --- |
| プリセット本体をクリック | `onSelect(preset)` → `selectedPresetId` 更新、`saveLastPresetId(preset.id)` で `localStorage` に保存、`useTimer` が `work` / サイクル1 / `idle` にリセット |
| 編集アイコン (`Pencil`) をクリック | `e.stopPropagation()` で選択イベントを抑止し、`editingPreset = preset` で `PresetModal` を開く |
| `+ 新規プリセット` をクリック | `editingPreset = null` で `PresetModal` を開く |

---

### 3.2 `TimerView`（`src/features/timer/TimerView.tsx`）

![タイマー画面](../images/timer.jpg)

フェーズ別テーマ配色（`MODE_THEME`）:
- `work`: Indigo（`indigo-400` / `indigo-500` / `indigo-600`）
- `break`: Emerald（`emerald-400` / `emerald-500` / `emerald-600`）
- `long_break`: Violet（`violet-400` / `violet-500` / `violet-600`）

#### 表示項目一覧

| 要素名 | 表示データ元 | 条件付き表示・スタイル |
| --- | --- | --- |
| `PresetBar` | `presets`, `activePreset` | 画面最上部に常時表示 |
| モード切替ピル (`作業` / `短休憩` / `長休憩`) | `timer.mode` | 選択中モードを対応テーマ色で強調 |
| サイクルドット＆テキスト | `timer.currentCycle`, `timer.totalCycles` | `totalCycles` 個のドットを描画し、`cycleNum <= currentCycle` をテーマ色で点灯。横に `サイクル {currentCycle} / {totalCycles}` を表示 |
| 円形 SVG プログレスリング | `timer.progress` (`0..1`) | `viewBox="0 0 276 276"`, `r=122`, `strokeWidth=7`。`strokeDashoffset = 2 * Math.PI * 122 * (1 - progress)` |
| ステータスラベル | `timer.status`, `timer.mode`, `breakGuard.isAutoPaused` | 自動一時停止中: `操作検知・一時停止中`（`text-amber-300`）、`running`: `集中中` / `短休憩中` / `長休憩中`、`paused`: `一時停止中`、`idle`: `待機中` |
| 休憩無視検知バナー | `breakGuard.isAutoPaused`, `breakGuard.isWarning`, `breakGuard.isSnoozed` | 厳格モード自動停止中: アンバー／レッド系バナー（「休憩中のPC操作を検知して一時停止しています。手を止めて5秒待つと自動で再開します」＋「今回の休憩だけ検知を一時解除」ボタン）。警告モード検知中: アンバー系バナー（「休憩時間です！手を止めてリフレッシュしましょう」＋「今回の休憩だけ検知を一時解除」ボタン）。スヌーズ中: 今回の休憩は検知を一時解除中である旨を表示。自動停止中はカード枠線・グロー・円形リングもアンバー系へ切替 |
| カウントダウン時刻 | `formatCountdown(timer.remainingMs)` | `text-6xl sm:text-7xl font-semibold tabular-nums`（60分以上は `H:MM:SS`、未満は `MM:SS`） |
| アクティブプリセット名バッジ | `activePreset.name` | `activePreset !== null` のとき表示（最大幅 `190px` 省略表示） |
| カテゴリタグ入力欄 | `timer.categoryTag` | プレースホルダ `タグ（任意：開発・学習など）`、`maxLength={24}` |
| リセットボタン (`RotateCcw`) | 固定 | 常時表示 |
| メイン操作ボタン | `timer.status`, `activePreset` | `running`: `一時停止`、`paused`: `再開`、`idle`: `開始`（`!activePreset` のとき `disabled`） |
| スキップボタン (`SkipForward`) | 固定 | 常時表示 |
| `途中終了して記録` ボタン | `timer.status`, `timer.elapsedActiveSeconds` | **`timer.status !== "idle" && timer.elapsedActiveSeconds >= 1` のときのみ表示**。ラベルは `途中終了して記録（{formatDurationJa(elapsedActiveSeconds)}）` |
| 本日の記録ストリップ | `todaySummary`, `todaySessions.slice(0, 3)` | 合計作業時間・完了作業回数・`履歴をすべて見る` リンクを常時表示。本日の記録が1件以上ある場合のみ下段に最新最大3件（モード・実績時間・開始時刻 `HH:MM`）を表示 |

#### ユーザー操作・イベント一覧

| 操作 / キー | 入力制約・条件 | 実行される処理 |
| --- | --- | --- |
| モードピル (`作業` / `短休憩` / `長休憩`) クリック | なし | `timer.selectMode(m)`：実行 refs をクリアし、選択モードの予定時間で `idle` へ切替 |
| タグ入力欄変更 | 最大 24 文字（`maxLength={24}`） | `timer.setCategoryTag(value)` |
| `開始` / `再開` ボタンクリック | `activePreset !== null` | `timer.start()` / `timer.resume()`（`unlockAudioContext()` を同時実行） |
| `一時停止` ボタンクリック | `status === "running"` | `timer.pause()`（経過時間を `accumulatedActiveMsRef` へ加算し残り時間を固定） |
| `リセット` ボタンクリック | なし | `timer.reset()`（記録保存なしで現在フェーズを初期時間・`idle` へ戻す） |
| `スキップ` ボタンクリック | なし | `timer.skip()`（記録保存なしで次フェーズの `idle` へ移行） |
| `途中終了して記録` ボタンクリック | `status !== "idle"` かつ経過 1 秒以上 | `timer.finishEarly()`（`status: "aborted"` で SQLite に保存→履歴再読込→次フェーズ `idle` へ移行） |
| `Space` キー押下 | `!e.repeat` かつフォーカス対象が `INPUT` / `TEXTAREA` / `BUTTON` / `isContentEditable` 以外 | `e.preventDefault()` のうえ、`idle`→`start()`、`running`→`pause()`、`paused`→`resume()` |
| 履歴をすべて見る クリック | なし | `setActiveTab("history")` |
| `今回の休憩だけ検知を一時解除` クリック | `breakGuard.isAutoPaused \|\| breakGuard.isWarning` | `breakGuard.snoozeCurrentBreak()`：現在の休憩フェーズ終了まで監視停止（自動一時停止中なら同時にカウントダウンを再開）。次休憩で自動復帰 |

---

### 3.3 `PresetModal`（`src/features/presets/PresetModal.tsx`）

![新規プリセット作成モーダル](../images/preset_modal.png)

#### 表示項目一覧

| 要素名 | 表示データ元 | 条件付き表示・初期値 |
| --- | --- | --- |
| モーダルタイトル | `editingPreset` | `editingPreset !== null`: `プリセットを編集` / `null`: `新規プリセット作成` |
| 閉じるボタン (`X`) | 固定 | 常時表示 |
| プリセット名入力 (`#preset-name`) | `form.name` | 新規時 `""`、編集時 `editingPreset.name`、`autoFocus` |
| 作業時間入力 (`#preset-work`) | `form.work_minutes` | 新規時 `25`、編集時既存値 |
| 短休憩入力 (`#preset-break`) | `form.break_minutes` | 新規時 `5`、編集時既存値 |
| 長休憩入力 (`#preset-long-break`) | `form.long_break_minutes` | 新規時 `15`、編集時既存値 |
| セット数入力 (`#preset-cycles`) | `form.cycles` | 新規時 `4`、編集時既存値 |
| `次フェーズを自動開始` チェックボックス | `form.auto_start` | 新規時 `false`、編集時 `Boolean(editingPreset.auto_start)` |
| `終了時にチャイム音を鳴らす` チェックボックス | `form.sound_enabled` | 新規時 `true`、編集時 `Boolean(editingPreset.sound_enabled)` |
| エラーメッセージ枠 | `error` | `error !== null` のときのみ赤枠で表示 |
| `削除` / `本当に削除する` ボタン | `editingPreset`, `canDelete`, `confirmDelete` | `editingPreset !== null` のときのみ表示。`!canDelete`（残り1件）または `saving` 時は `disabled`。1回目押下で `本当に削除する`（赤背景）へ変化 |
| `キャンセル` / `保存` ボタン | `saving` | `saving === true` の間は `保存中...` 表示かつ両ボタン無効化 |

#### 入力制約・バリデーション一覧（`handleSubmit`）

| 項目 | HTML 属性 | JS バリデーション条件 | 不正時のエラーメッセージ（実装文字列） |
| --- | --- | --- | --- |
| プリセット名 | `type="text" maxLength={40}` | `form.name.trim().length === 0` | `プリセット名を入力してください。` |
| 作業時間（分） | `type="number" min={1} max={180}` | `< 1` または `> 180` | `作業時間は 1〜180 分の範囲で指定してください。` |
| 短休憩（分） | `type="number" min={1} max={60}` | `< 1` または `> 60` | `短休憩は 1〜60 分の範囲で指定してください。` |
| 長休憩（分） | `type="number" min={1} max={90}` | `< 1` または `> 90` | `長休憩は 1〜90 分の範囲で指定してください。` |
| 長休憩までのセット数 | `type="number" min={1} max={12}` | `< 1` または `> 12` | `セット数は 1〜12 回の範囲で指定してください。` |

#### ユーザー操作・イベント一覧

| 操作 / キー | 実行される処理 |
| --- | --- |
| フォーム送信 (`保存`) | 上記バリデーション通過後、`onSave(trimmedForm, editingPreset?.id ?? null)` を実行。成功でモーダルを閉じる。失敗時は例外メッセージをエラー枠に表示 |
| `削除` クリック（1回目） | `confirmDelete = true` に設定しボタン文言を `本当に削除する` へ変更 |
| `本当に削除する` クリック（2回目） | `onDelete(editingPreset.id)` を実行し、成功でモーダルを閉じる |
| `キャンセル` / `X` / 背景オーバーレイクリック / `Escape` キー | `onClose()` でモーダルを閉じる（モーダル本体クリックは `e.stopPropagation()` で閉じない） |

---

### 3.4 `HistoryView`（`HistoryView.tsx`, `TodaySummaryCards.tsx`, `SessionList.tsx`）

![履歴・分析画面](../images/history.png)

#### 表示項目一覧

| サブコンポーネント | 要素名 | 表示データ元 | 条件付き表示 |
| --- | --- | --- | --- |
| `TodaySummaryCards` | 本日の合計作業時間カード | `formatSummaryDurationJa(summary.totalWorkSeconds)` | 常時表示（補足: `途中終了の実績時間も含みます`） |
| `TodaySummaryCards` | 完了した作業セッションカード | `{summary.completedWorkCount}回` / 補足: `全フェーズ完了: {summary.completedSessionsCount}回` | 常時表示 |
| `TodaySummaryCards` | 本日の合計休憩時間カード | `formatSummaryDurationJa(summary.totalBreakSeconds)` | 常時表示（補足: `短休憩・長休憩の合計`） |
| `HistoryView` | スコープ切替トグル | `本日 ({todaySessions.length})` / `最近の履歴 ({recentSessions.length})` | 初期値は `"today"` |
| `SessionList` | 空状態メッセージ | `emptyMessage` | 表示対象が 0 件のとき表示（本日: `本日のセッション記録はまだありません。タイマーを完了または途中終了すると自動で記録されます。`、最近の履歴: `セッション履歴はまだありません。`） |
| `SessionList` | モードバッジ | `session.mode` | `work`: `作業` (indigo) / `break`: `短休憩` (emerald) / `long_break`: `長休憩` (violet) |
| `SessionList` | プリセット名・タグ | `session.preset_name_snapshot`, `session.category_tag` | `category_tag` が空文字でない場合のみ `#タグ` バッジを表示 |
| `SessionList` | 実行日時範囲 | `formatDateMMDD(started_at)` + `formatTimeHHMM(started_at)` – `formatTimeHHMM(ended_at)` | 日付 `M/D` は `scope === "recent"`（`showDate === true`）のときのみ表示 |
| `SessionList` | 実績時間 | `formatDurationJa(session.actual_seconds)` | `tabular-nums` で常時表示 |
| `SessionList` | ステータスバッジ | `session.status` | `completed`: `完了` (emerald) / `aborted`: `途中終了` (amber) |
| `SessionList` | 削除ボタン (`Trash2`) | `onDeleteSession` | 行ホバーまたはフォーカス時に表示（`opacity-0 group-hover:opacity-100 focus:opacity-100`） |

#### ユーザー操作・イベント一覧

| 操作 | 実行される処理 |
| --- | --- |
| `本日` / `最近の履歴` ボタンクリック | `setScope("today")` / `setScope("recent")` で表示リストと日付表示有無を切替 |
| セッション行の削除ボタンクリック | `deleteSession(id)` で SQLite から削除後、`refreshHistory()` で本日一覧・最近の履歴・本日集計をすべて即時再取得 |

---

### 3.5 `SettingsView`（`src/features/settings/SettingsView.tsx`）

![設定画面](../images/settings.png)

#### 表示項目一覧

| セクション | 要素名 | 表示データ元 | 条件付き表示・補足 |
| --- | --- | --- | --- |
| サウンド設定 | 終了チャイム音を有効にする | `settings.soundEnabledGlobal` | チェックボックス |
| サウンド設定 | チャイム音量スライダー・%表示 | `Math.round(settings.volume * 100)` | `min={0} max={100}` |
| サウンド設定 | 音色タイプ3択ボタン | `settings.chimeType` | `soft`（ソフト: 落ち着いた和音チャイム）/ `bright`（クリア: 明瞭で爽やかなベル音）/ `gentle`（ジェントル: 低めで穏やかな余韻） |
| サウンド設定 | `チャイムをテスト再生` ボタン | 固定 | 常時表示 |
| Windows トースト通知 | フェーズ終了時にデスクトップ通知を表示 | `settings.notificationsEnabled` | チェックボックス |
| Windows トースト通知 | `テスト通知を送信` ボタン | 固定 | 常時表示 |
| Windows トースト通知 | 通知テスト結果テキスト | `notifFeedback` | テスト実行後のみ表示（`送信中...` / `テスト通知を送信しました。` / `通知権限が許可されていないか、Tauri環境外で実行されています。`） |
| 休憩無視検知（PC操作ガード） | 動作モード3択ボタン | `settings.breakGuardMode` | `strict`（厳格モード（推奨）・初期値）/ `warn`（警告のみ）/ `off`（無効）。プライバシー説明文を併記 |
| 休憩無視検知（PC操作ガード） | 検知感度3択ボタン | `settings.breakGuardSensitivity` | `high`（高感度・約6秒）/ `normal`（標準・約10秒・初期値）/ `low`（低感度・約16秒）。`breakGuardMode === "off"` のときは `disabled`＋減光。10秒猶予期間の補足文を併記 |
| データ保存先 | DB・バージョン情報 | 固定 | `sqlite:intervalis.db（アプリデータ領域）` / `Intervalis v0.1.0 (Step 1 MVP)` |

#### ユーザー操作・イベント一覧

| 操作 | 実行される処理 |
| --- | --- |
| 各トグル・スライダー・音色ボタン変更 | `onUpdateSettings(partial)` → React 状態更新と同時に `saveSettings()` で `localStorage` (`intervalis_settings_v1`) へ即時保存 |
| `チャイムをテスト再生` クリック | `unlockAudioContext()` 実行後、`playChime("work_complete", { volume: Math.max(0.1, settings.volume), chimeType: settings.chimeType })` を再生 |
| `テスト通知を送信` クリック | `sendDesktopNotification("Intervalis — テスト通知", "Windows トースト通知は正常に動作しています。")` を実行し、戻り値（`true`/`false`）に応じて `notifFeedback` を更新 |

---

### 3.6 `MiniTimerView`（`src/features/timer/MiniTimerView.tsx`）

- **ウィンドウ論理サイズ**: 幅 `290px` × 高さ `76px`（フレームレス `setDecorations(false)`、リサイズ不可 `setResizable(false)`、常時最前面 `setAlwaysOnTop(true)`）。
- **フェーズ別テーマ配色（`MINI_MODE_THEME`）**: `TimerView` と統一（`work`: Indigo / `break`: Emerald / `long_break`: Violet）。

#### 表示項目一覧

| 要素名 | 表示データ元 | 条件付き表示・スタイル |
| --- | --- | --- |
| 縦型カラーインジケータバー | `timer.mode`, `breakGuard` | 左端に `h-9 w-1 rounded-full` のバーを表示。通常時はフェーズ色、休憩無視の自動停止中／警告中は `amber-400` へ切替（外枠・グロー・下端プログレスバーもアンバー／レッド系警告カラーへ切替） |
| フェーズドット・ラベル・状態 | `timer.mode`, `timer.status`, `timer.currentCycle`, `timer.totalCycles`, `breakGuard` | 自動一時停止中: `rose-400` 点滅ドット＋`休憩中・停止`。警告中: `amber-400` 点滅ドット＋`休憩中・警告`。通常時: フェーズ色ドット＋`作業`/`短休憩`/`長休憩`＋`一時停止`/`待機`/`{currentCycle}/{totalCycles}` |
| 残り時間 | `formatCountdown(timer.remainingMs)` | `text-[28px] font-semibold leading-none tabular-nums` で等幅表示 |
| 検知一時解除ボタン (`ShieldOff`) | `breakGuard.isAutoPaused \|\| breakGuard.isWarning` | 警告／自動停止中のみ表示する `h-8 w-8` 非ドラッグボタン（`data-no-drag="true"`）。クリックで `breakGuard.snoozeCurrentBreak()` を実行 |
| 再生 / 一時停止トグルボタン | `timer.status`, `hasActivePreset` | `running` 時は `Pause`（`slate-800`）、`idle`/`paused` 時は `Play`（フェーズ色 CTA）。`!hasActivePreset && status === "idle"` 時は `disabled` |
| 通常モードへ戻るボタン (`Maximize2`) | `isTransitioning` | `isTransitioning === true` の間 `disabled` |
| 下端極細プログレスバー | `timer.progress` (`0..1`) | 高さ `3px`、幅 `0%..100%` のフェーズ色バーをウィンドウ下端に常時表示 |

#### ユーザー操作・イベント一覧

| 操作 / キー | 入力制約・条件 | 実行される処理 |
| --- | --- | --- |
| ボタン以外の領域を左ドラッグ (`onMouseDown`) | `e.button === 0 && e.detail <= 1` かつ `target.closest("button, a, input, textarea, select, [data-no-drag]")` が null | `e.preventDefault()` のうえ `windowMode.startDragging()` でウィンドウ移動を開始 |
| 再生 / 一時停止ボタンクリック | `hasActivePreset \|\| status !== "idle"` | `running`→`pause()`、`paused`→`resume()`、`idle`→`start()` |
| 通常モードへ戻るボタンクリック | `!isTransitioning` | `windowMode.exitMiniMode()` で通常ウィンドウへ復帰 |
| `Space` キー押下 | `!e.repeat`・修飾キーなし・フォーカス対象が `INPUT` / `TEXTAREA` / `SELECT` / `BUTTON` / `isContentEditable` 以外 | `e.preventDefault()` のうえ `idle`→`start()`、`running`→`pause()`、`paused`→`resume()` |
| `Ctrl + Shift + M` 押下 | `!e.repeat`・フォーカス対象が入力欄以外（`App.tsx` で捕捉） | `e.preventDefault()` のうえ `windowMode.toggleWindowMode()` で通常モードへ復帰 |

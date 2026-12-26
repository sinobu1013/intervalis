# 03. 画面遷移・画面仕様書

対象実装: `src/main.tsx`, `src/App.tsx`, `src/features/timer/TimerView.tsx`, `src/features/timer/MiniTimerView.tsx`, `src/features/timer/useWindowMode.ts`, `src/features/overlay/PhaseOverlayApp.tsx`, `src/features/overlay/PreCountdownToastApp.tsx`, `src/features/presets/PresetBar.tsx`, `src/features/presets/PresetModal.tsx`, `src/features/history/HistoryView.tsx`, `src/features/history/TodaySummaryCards.tsx`, `src/features/history/SessionList.tsx`, `src/features/settings/SettingsView.tsx`, `src/features/settings/BreakGuardHelpModal.tsx`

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
        ModalGuardHelp["BreakGuardHelpModal (検知ロジック解説モーダル)"]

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
    Settings -->|"仕組みを詳しく見る ボタン"| ModalGuardHelp

    ModalCreate -->|"保存 / キャンセル / Escape / 背景クリック"| Timer
    ModalEdit -->|"保存 / 削除確定 / キャンセル / Escape / 背景クリック"| Timer
    ModalGuardHelp -->|"閉じる / Escape / 背景クリック"| Settings

    subgraph SubWindows["独立軽量サブウィンドウ (main.tsx クエリ分岐 / App非起動)"]
        PreToast["PreCountdownToastApp (?view=pre-countdown-toast / 320x104 非奪取)"]
        PhaseOverlay["PhaseOverlayApp (?view=phase-overlay / マルチモニター全画面)"]
    end

    Root -->|"残り10秒到達"| PreToast
    PreToast -->|"+5分延長 / × / 終了"| Root
    Root -->|"フェーズ自然完了 / 設定テスト表示"| PhaseOverlay
    PhaseOverlay -->|"1秒ガード後 クリック・Space・Enter / 自動クローズ / 緊急脱出"| Root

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

![タイマー画面（通常待機中）](../images/timer.png)
*TimerView（通常待機中：ヘッダーのミニモード切替ボタン・プリセットバー・本日の記録ストリップ）*

![タイマー画面（休憩無視検知・自動一時停止中）](../images/timer_break_guard.png)
*TimerView（休憩無視検知・厳格モード自動一時停止中：ライブカウントダウン進捗バー・解除／スキップ操作）*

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
| 休憩無視検知バナー／コントロール | `breakGuard` 全状態、`timer.status` | 休憩フェーズかつ `mode !== "off"` の間、状態に応じて以下の4形態を表示:<br>1. **自動一時停止中**: アンバー〜ローズ系バナーに「手を止めて自動再開まで：あと X 秒」ライブカウントダウン＋リアルタイムに伸びる再開進捗バー＋`今回の休憩だけ解除`＋`休憩をスキップして作業へ`（`timer.skip()`）。<br>2. **警告中**: アンバー系バナー＋`今回の休憩だけ解除`。<br>3. **一時解除（スヌーズ）中**: スレート系バナー＋右端に明確な `検知を再開する` ボタン（`unsnoozeCurrentBreak()`）。<br>4. **監視中／猶予中／待機中**: コンパクトな状態バー＋`今回だけ解除` ボタン（事前スヌーズ）。さらに監視中（猶予外・スヌーズ外・`!isAutoPaused`・`!isWarning`）で `activityScore > 0` のときは `操作を検知中 (score/threshold)` とアンバー色のスリムな **予兆ゲージ** を表示し、カード枠線も控えめなアンバー色へ変化。 |
| 10秒前予告インジケータ | `preCountdownSeconds`, `timer.mode`, `timer.status` | `preCountdownSeconds !== null && timer.status === "running"` のときのみ控えめに表示（作業中：`まもなく休憩に入ります（あと X 秒）`＋`+5分延長` ボタン、休憩中：`まもなく作業を再開します（あと X 秒）`） |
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
| `今回の休憩だけ解除` / `今回だけ解除` クリック | 休憩中かつ `breakGuard.mode !== "off"` かつ `!breakGuard.isSnoozed` | `breakGuard.snoozeCurrentBreak()`：警告前・警告後を問わず現在の休憩フェーズ終了まで監視停止（自動一時停止中なら同時にカウントダウン再開）。次休憩で自動復帰 |
| `検知を再開する` クリック | 休憩中かつ `breakGuard.isSnoozed` | `breakGuard.unsnoozeCurrentBreak()`：スコアを `0` にリセットし、3秒間の再猶予を設けて同じ休憩内で即座に監視へ復帰 |
| `休憩をスキップして作業へ` クリック | `breakGuard.isAutoPaused` | `timer.skip()`：現在の休憩をスキップして次の作業フェーズ（`idle`）へ移行 |

---

### 3.3 `PresetModal`（`src/features/presets/PresetModal.tsx`）

![新規プリセット作成モーダル](../images/preset_modal.png)
*PresetModal（新規プリセット作成モード）*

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
*HistoryView（本日の集計カード・セッション履歴一覧）*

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
*SettingsView（サウンド設定・Windows トースト通知・休憩無視検知・データ保存先）*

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
| 予告カウントダウン ＆ 全画面通知オーバーレイ | 10秒前予告設定群・テスト再生 | `preCountdownEnabled`・`preCountdownSoundEnabled`・`preCountdownSoundStyle`（`accent` / `tick`）＋`予告カウントダウン音をテスト再生` ボタン |
| 予告カウントダウン ＆ 全画面通知オーバーレイ | 全画面オーバーレイ設定群・テスト表示 | `phaseOverlayEnabled`・`phaseOverlayTrigger`（`both` / `work_end_only` / `break_end_only`）・`phaseOverlayMultiMonitor`・`phaseOverlayAutoCloseSeconds`（`60` / `90` / `120` 秒）、およびテスト種別トグル（`作業終了（休憩開始）` / `休憩終了（作業再開）`）＋`全画面オーバーレイをテスト表示` ボタン（設定 OFF でも常時実行可能） |
| 休憩無視検知（PC操作ガード） | `仕組みを詳しく見る` ボタン | 固定（見出し右横） | クリックで `BreakGuardHelpModal` を開く |
| 休憩無視検知（PC操作ガード） | 動作モード3択ボタン | `settings.breakGuardMode` | `strict`（厳格モード（推奨）・初期値）/ `warn`（警告のみ）/ `off`（無効）。プライバシー説明文を併記 |
| 休憩無視検知（PC操作ガード） | 検知感度3択ボタン | `settings.breakGuardSensitivity` | `high`（高感度・約6秒）/ `normal`（標準・約10秒・初期値）/ `low`（低感度・約16秒）。`breakGuardMode === "off"` のときは `disabled`＋減光。10秒開始猶予＋3秒再開猶予の補足文を併記 |
| データ保存先 | DB・バージョン情報 | 固定 | `sqlite:intervalis.db（アプリデータ領域）` / `Intervalis v0.1.0 (Step 1 MVP)` |

#### ユーザー操作・イベント一覧

| 操作 | 実行される処理 |
| --- | --- |
| 各トグル・スライダー・音色ボタン変更 | `onUpdateSettings(partial)` → React 状態更新と同時に `saveSettings()` で `localStorage` (`intervalis_settings_v1`) へ即時保存 |
| `チャイムをテスト再生` クリック | `unlockAudioContext()` 実行後、`playChime("work_complete", { volume: Math.max(0.1, settings.volume), chimeType: settings.chimeType })` を再生 |
| `テスト通知を送信` クリック | `sendDesktopNotification("Intervalis — テスト通知", "Windows トースト通知は正常に動作しています。")` を実行し、戻り値（`true`/`false`）に応じて `notifFeedback` を更新 |
| `仕組みを詳しく見る` クリック | `breakGuardHelpOpen = true` として `BreakGuardHelpModal` を表示（`Escape`・背景クリック・`X` / `閉じる` ボタンで閉じる） |

#### 3.5.1 `BreakGuardHelpModal`（`src/features/settings/BreakGuardHelpModal.tsx`）

![休憩無視検知の仕組み解説モーダル](../images/break_guard_help_modal.png)
*BreakGuardHelpModal（検知アルゴリズムとプライバシー保証の解説モーダル）*
- スクロール可能な詳細解説モーダル（`max-w-2xl max-h-[86vh]`・固定ヘッダー＆フッター・外部数式ライブラリ不使用）。
- 構成内容:
  1. なぜこの機能があるのか & プライバシー保証（フック不使用・`idle_ms` のみメモリ上判定・完全オフライン）
  2. 無操作時間の計算（`idle_ms = (T_now - T_last) mod 2^32`・約49.71日一周・`wrapping_sub`・`GetLastInputInfo -> GetTickCount` 順序・Rust バックグラウンド監視）
  3. 誤検知を防ぐ3段階アルゴリズム（3ステップ視覚ミニ図解、Step 1: 10秒＋3秒猶予、Step 2: リーキーバケット漸化式＋バケツ図解＋3シナリオ数値シミュレーション表＋感度別 `S_max` 一覧、Step 3: 250ms 高速自動再開・ライブカウントダウン・手動停止との分離）

---

### 3.6 `MiniTimerView`（`src/features/timer/MiniTimerView.tsx`）

![最前面ミニモード（通常表示）](../images/mini_mode.png)
*MiniTimerView（通常表示：290×76 論理サイズ・作業フェーズ実行中）*

![最前面ミニモード（休憩無視検知・自動一時停止中）](../images/mini_mode_break_guard.png)
*MiniTimerView（休憩無視検知・自動一時停止中：上端 2px 再開バー・カウントダウン・盾トグル）*

- **ウィンドウ論理サイズ**: 幅 `290px` × 高さ `76px`（フレームレス `setDecorations(false)`、リサイズ不可 `setResizable(false)`、常時最前面 `setAlwaysOnTop(true)`）。
- **フェーズ別テーマ配色（`MINI_MODE_THEME`）**: `TimerView` と統一（`work`: Indigo / `break`: Emerald / `long_break`: Violet）。

#### 表示項目一覧

| 要素名 | 表示データ元 | 条件付き表示・スタイル |
| --- | --- | --- |
| 上端 2px 極細ゲージ | `breakGuard.activityScore`, `breakGuard.autoResumeRemainingMs` | 通常監視中の予兆検知時はアンバー色（`activityScore / threshold`）、自動一時停止中はエメラルド色（5秒再開進捗）の 2px 極細バーをウィンドウ上端にさりげなく表示 |
| 縦型カラーインジケータバー | `timer.mode`, `breakGuard` | 左端に `h-9 w-1 rounded-full` のバーを表示。通常時はフェーズ色、休憩無視の自動停止中／警告中は `amber-400` へ切替（外枠・グロー・下端プログレスバーもアンバー／レッド系警告カラーへ切替、予兆検知時は外枠を控えめな `amber-500/45` へ） |
| フェーズドット・ラベル・状態 | `timer.mode`, `timer.status`, `timer.currentCycle`, `timer.totalCycles`, `breakGuard`, `preCountdownSeconds` | 自動一時停止中: `rose-400` 点滅ドット＋`停止・再開まで Xs`（`tabular-nums`）。警告中: `amber-400` 点滅ドット＋`休憩中・警告`。通常時: フェーズ色ドット＋`作業`/`短休憩`/`長休憩`＋`一時停止`/`待機`/残り10秒時は `あとXs`（`amber-300`）/`解除中`/`{currentCycle}/{totalCycles}` |
| 作業 +5m 延長ボタン | `preCountdownSeconds !== null && timer.status === "running" && timer.mode === "work"` | 残り 10 秒以下の作業中のみ右側操作列へ表示（`data-no-drag="true"`）。押下で作業を +5 分延長 |
| 残り時間 | `formatCountdown(timer.remainingMs)` | `text-[28px] font-semibold leading-none tabular-nums` で等幅表示 |
| ガード往復トグルボタン (`Shield` / `ShieldOff`) | `isBreakMode && breakGuard.mode !== "off"` | 警告時に限らず休憩中かつガード有効であれば常時表示する `h-8 w-8` 非ドラッグボタン（`data-no-drag="true"`）。監視中: `Shield`、一時解除中: `ShieldOff`。ワンクリックで `breakGuard.toggleSnoozeCurrentBreak()` を実行 |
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

---

### 3.7 `PhaseOverlayApp`（`src/features/overlay/PhaseOverlayApp.tsx`）

- **起動条件**: `index.html?view=phase-overlay&monitor=<index>&kind=<work_ended|break_ended>&test=<0|1>` として各モニターの物理座標・物理サイズへ不透明ダーク基調のボーダレス全画面（最前面・タスクバー非表示）で展開。
- **テーマ配色**:
  - `work_ended`（作業終了・休憩開始の合図）: エメラルド／ティール系アクセント
  - `break_ended`（休憩終了・作業再開の合図）: インディゴ／ブルー系アクセント
- **表示要素**:
  - 上部バー: ブランド名・ディスプレイ番号、テスト表示時の「テストプレビュー中」バッジ、右上の「操作がない場合、あと ○○ 秒で自動的に閉じます」カウント表示。
  - 中央カード: 切替メッセージ、現在時刻（`HH:MM:SS`, `tabular-nums`）、次のフェーズ名・ステータス（`自動カウント中` / `待機中` / `一時停止中`）・時間（`MM:SS`）、プリセット名・サイクル数。
  - 下部案内: 出現 1.0 秒間は「通知を表示中...」（通常クリック・`Space`・`Enter` 無効）、1.0 秒経過後に「画面のどこかをクリック（または Space / Enter）で閉じる」へ切替。最下部に小さく `緊急脱出: Ctrl + Shift + Alt + E / Esc 5回連打` を表示。

---

### 3.8 `PreCountdownToastApp`（`src/features/overlay/PreCountdownToastApp.tsx`）

- **起動条件**: `index.html?view=pre-countdown-toast` としてプライマリモニター作業領域右下（論理サイズ `320×104`・余白 `16px`・`focused(false)` でフォーカス非奪取）に表示。
- **表示要素・操作**:
  - 上端 2px の 10 秒プログレスバー、フェーズ別タイトル（「まもなく休憩です」／「まもなく作業再開です」）、残り秒数（`あと X 秒`, `tabular-nums`）、次フェーズ名・プリセット名。
  - 作業中（`canExtend === true`）は **「+5分延長」** ボタンを表示（押下で `pre-countdown:extend` を送信し、作業を +5 分延長して小窓を即クローズ）。
  - 右上の `×` ボタンでタイマーを継続したまま小窓のみ閉じる。

# 04. 動作仕様・シーケンス設計書

対象実装: `src/features/timer/useTimer.ts`, `src/features/timer/useBreakGuard.ts`, `src/features/timer/useWindowMode.ts`, `src/features/timer/MiniTimerView.tsx`, `src/features/timer/sound.ts`, `src/features/timer/notification.ts`, `src-tauri/src/lib.rs`, `src/App.tsx`, `src/lib/db/*`, `src/features/settings/settingsStorage.ts`

---

## 1. タイマー状態遷移図

タイマーは **実行ステータス（`TimerStatus`）** と **フェーズ・サイクル（`TimerMode` + `currentCycle`）** の2軸で状態管理されています。

### 1.1 実行ステータス遷移（`TimerStatus`: `idle` / `running` / `paused`）

```mermaid
stateDiagram-v2
    [*] --> idle : 初期状態 (work / cycle=1)

    idle : 待機中 (idle)
    running : 計測中 (running)
    paused_manual : 手動一時停止中 (paused / pausedByBreakGuard=false)
    paused_guard : 自動一時停止中 (paused / pausedByBreakGuard=true)

    idle --> running : start() [unlockAudioContext / targetEndRef設定]
    running --> paused_manual : pause() [手動停止 / 休憩無視検知停止]
    paused_manual --> running : resume() [手動再開のみ・自動再開しない]

    running --> paused_guard : pauseByBreakGuard() [休憩中かつ厳格モード検知]
    paused_guard --> running : resumeFromBreakGuard() [5秒無操作で自動再開 / スヌーズ]
    paused_guard --> running : resume() [手動再開 / activityScore=0へリセット]

    running --> idle : reset() / skip() / selectMode() / プリセット切替 [記録なし]
    paused_manual --> idle : reset() / skip() / selectMode() / プリセット切替 [記録なし]
    paused_guard --> idle : reset() / skip() / selectMode() / プリセット切替 [記録なし]
    idle --> idle : reset() / skip() / selectMode()

    running --> idle : finishEarly() [aborted保存 / 次フェーズへ]
    paused_manual --> idle : finishEarly() [aborted保存 / 次フェーズへ]
    paused_guard --> idle : finishEarly() [aborted保存 / 次フェーズへ]

    running --> running : remainingMs <= 0 かつ auto_start == 1 [completed保存 / 音・通知 / 次フェーズ自動開始]
    running --> idle : remainingMs <= 0 かつ auto_start == 0 [completed保存 / 音・通知 / 次フェーズ待機]
```

### 1.2 フェーズ＆サイクル遷移（`getNextPhase(mode, currentCycle, totalCycles)`）

```mermaid
stateDiagram-v2
    [*] --> work : 起動 / プリセット切替 (currentCycle = 1)

    work : 作業 (work)
    short_break : 短休憩 (break)
    long_break : 長休憩 (long_break)

    work --> short_break : 完了・スキップ・途中終了 [currentCycle < totalCycles / cycle維持]
    work --> long_break : 完了・スキップ・途中終了 [currentCycle >= totalCycles / cycle = totalCycles維持]
    short_break --> work : 完了・スキップ・途中終了 [currentCycle = currentCycle + 1]
    long_break --> work : 完了・スキップ・途中終了 [currentCycle = 1 へリセット]
```

補足仕様（`useTimer.ts` の `activePreset` 同期 `useEffect`）:
- **別プリセットへ切替時** (`prevPresetIdRef.current !== activePreset.id`): 実行中の Ref をすべてクリアし、`mode = "work"`, `status = "idle"`, `currentCycle = 1`, `plannedSeconds = work_minutes * 60` へ即時リセットします。
- **選択中プリセットを編集時** (`prevPresetIdRef.current === activePreset.id`): `status === "idle"` の場合のみ、`currentCycle` を `Math.min(currentCycle, Math.max(1, activePreset.cycles))` にクランプし、`plannedSeconds` と `remainingMs` を更新後の時間へ即座に反映します（`running` / `paused` 中は進行中セッションを維持）。

---

## 2. タイムスタンプ差分計算＋`visibilitychange` ズレ防止アルゴリズム

ブラウザ／WebView2 はバックグラウンドタブ化やウィンドウ最小化時に `setInterval` の発火間隔をスロットリング（遅延）します。`src/features/timer/useTimer.ts` では `setInterval` で1秒ずつ減算する方式を採らず、以下の Ref 群と計算式で絶対時刻ベースの高精度計測を実現しています。

### 2.1 内部 Ref 一覧

| Ref 名 | 型 | 役割 |
| --- | --- | --- |
| `targetEndRef` | `number \| null` | 計測中の終了予定 Unix 時刻（ms）。`start()` / `resume()` / 自動次フェーズ開始時に `Date.now() + remainingMs` で設定し、`pause()` / クリア時に `null` |
| `lastRunStartRef` | `number \| null` | 直近の計測開始／再開 Unix 時刻（ms）。一時停止時間を除外した実稼働時間の算出に使用 |
| `accumulatedActiveMsRef` | `number` | 過去の一時停止前までに累積した実稼働時間（ms） |
| `sessionStartedAtRef` | `string \| null` | セッション初回開始時のローカル日時文字列（`'YYYY-MM-DD HH:MM:SS'`）。`sessions.started_at` に保存 |
| `completingRef` | `boolean` | 残り時間 `0ms` 到達時の非同期完了処理（`handlePhaseComplete`）が200ms Tick 等で二重発火するのを防ぐ排他ロック |
| 最新値参照 Ref 群 | `activePresetRef`, `settingsRef`, `modeRef`, `statusRef`, `cycleRef`, `plannedSecondsRef`, `categoryTagRef`, `onSessionRecordedRef` | レンダリングごとに最新値を同期し、`setInterval` や非同期コールバック内での古いクロージャ参照を防止 |

### 2.2 計測・補正計算式
1. **開始 (`start`)**:
   - `now = Date.now()`
   - `accumulatedActiveMsRef = 0`、`lastRunStartRef = now`、`targetEndRef = now + plannedSeconds * 1000`
   - `sessionStartedAtRef = formatLocalSqlDateTime(new Date(now))`
2. **Tick 同期 (`syncRemaining`)**:
   - `status === "running"` の間、`setInterval(syncRemaining, 200)` を実行。
   - さらに `document.addEventListener("visibilitychange", ...)` を登録し、`document.visibilityState === "visible"` に復帰した瞬間に `syncRemaining()` を即時発火。
   - 残り時間算出: `nextRemaining = Math.max(0, targetEndRef.current - Date.now())`
   - 表示フォーマット (`formatCountdown`): `Math.ceil(Math.max(0, remainingMs) / 1000)` により `25:00` → `24:59` → … → `00:01` → `00:00` と自然に切り替わる。
   - 経過実稼働秒数: `Math.floor((accumulatedActiveMsRef + (Date.now() - lastRunStartRef)) / 1000)`
3. **一時停止 (`pause`)・再開 (`resume`)**:
   - `pause`: `nextRemaining = Math.max(0, targetEndRef - now)` を確定し、`accumulatedActiveMsRef += Math.max(0, now - lastRunStartRef)` を加算して `lastRunStartRef = null`, `targetEndRef = null`。
   - `resume`: `lastRunStartRef = now`、`targetEndRef = now + remainingMs` を再設定。これにより**一時停止していた時間は `actual_seconds` に一切加算されない**。
4. **完了時の実績秒数補正 (`handlePhaseComplete`)**:
   - `activeSec = Math.round(getCurrentActiveMs() / 1000)`
   - `finalActualSec = Math.abs(activeSec - plannedSeconds) <= 1 ? plannedSeconds : Math.max(1, activeSec)`
   - 200ms 間隔の微小誤差で 25 分完了が `1499` 秒や `1501` 秒になるのを防ぎ、正確に `1500` 秒として記録する。

### 2.3 Web Audio API チャイム合成仕様（`src/features/timer/sound.ts`）
- **オートプレイ制限対策**: `unlockAudioContext()` を `start()`・`resume()`・`SettingsView` のテスト再生ボタンのユーザー操作イベント内で実行し、`suspended` 状態の `AudioContext` を `resume()` する。
- **合成構造**: 各音符ごとに基本波オシレーター（`bright` は `triangle`、`soft`/`gentle` は `sine`）と、2倍周波数の `sine` 倍音オシレーター（ピークゲイン比 `0.18`、減衰長 `0.65` 倍）を並列合成し、アタック `0.025s` の線形立ち上がり＋指数減衰エンベロープを適用する。マスターピークは `0.28 * volume`（`volume <= 0.001` なら再生スキップ）。

| 音色 (`chimeType`) | 波形 | 種別 | 構成音（周波数 Hz / 開始オフセット s / 持続時間 s / ゲイン倍率） |
| --- | :---: | --- | --- |
| `soft` | `sine` | `work_complete` | `C5 (523.25 / 0.00 / 0.65 / 0.90)` → `E5 (659.25 / 0.16 / 0.80 / 0.95)` → `G5 (783.99 / 0.32 / 1.20 / 1.00)` |
| `soft` | `sine` | `break_complete` | `E5 (659.25 / 0.00 / 0.60 / 0.90)` → `G5 (783.99 / 0.18 / 0.95 / 0.95)` |
| `bright` | `triangle` | `work_complete` | `D5 (587.33 / 0.00 / 0.55 / 0.90)` → `A5 (880.00 / 0.14 / 0.75 / 1.00)` → `D6 (1174.66 / 0.28 / 1.05 / 0.85)` |
| `bright` | `triangle` | `break_complete` | `G5 (783.99 / 0.00 / 0.50 / 0.90)` → `C6 (1046.50 / 0.16 / 0.90 / 0.95)` |
| `gentle` | `sine` | `work_complete` | `A4 (440.00 / 0.00 / 0.75 / 0.85)` → `C#5 (554.37 / 0.20 / 0.85 / 0.90)` → `E5 (659.25 / 0.40 / 1.25 / 0.95)` |
| `gentle` | `sine` | `break_complete` | `C5 (523.25 / 0.00 / 0.70 / 0.85)` → `E5 (659.25 / 0.22 / 1.00 / 0.90)` |
| 共通（警告音） | `sine` | `break_guard_alert` | `A4 (440.00 / 0.00 / 0.22 / 0.55)` → `F4 (349.23 / 0.16 / 0.32 / 0.50)`（控えめな下降2音） |

---

## 3. 主要処理シーケンス図

### 3.1 アプリ起動〜DB初期化・シード〜前回プリセット復元

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant App as App.tsx
    participant Storage as settingsStorage.ts
    participant Repo as presetRepo / sessionRepo
    participant Conn as db/connection.ts
    participant SQLite as SQLite (tauri-plugin-sql)

    User->>App: アプリ起動 (main.tsx マウント)
    App->>Storage: loadSettings() [初期 state 読込]
    Storage-->>App: AppSettings (デフォルト補完済み)

    App->>Repo: Promise.all([getAllPresets, getTodaySessions, getRecentSessions(50), getTodaySummary])
    Repo->>Conn: getDb() [並列呼び出しを dbPromise シングルトンで1本化]
    Conn->>SQLite: Database.load("sqlite:intervalis.db")
    Conn->>SQLite: PRAGMA foreign_keys = ON
    Conn->>SQLite: CREATE TABLE IF NOT EXISTS presets / sessions
    Conn->>SQLite: CREATE INDEX IF NOT EXISTS idx_sessions_started_at
    Conn->>SQLite: SELECT COUNT(*) as count FROM presets
    SQLite-->>Conn: count

    alt count === 0 (初回起動)
        Conn->>SQLite: INSERT "ポモドーロ標準" (25/5/15, 4セット, is_default=1)
        Conn->>SQLite: INSERT "開発集中" (50/10/20, 3セット, is_default=0)
    end

    Conn-->>Repo: Database インスタンス
    Repo->>SQLite: 各 SELECT クエリ実行
    SQLite-->>Repo: presets, todaySessions, recentSessions, todaySummary
    Repo-->>App: 初期データ一式

    App->>Storage: loadSettings().lastSelectedPresetId を参照
    Note over App: 復元優先順 1.lastSelectedPresetId一致 -> 2.is_default==1 -> 3.先頭プリセット
    App->>App: setSelectedPresetId(restored.id) / setLoading(false)
    App-->>User: タイマー画面表示
```

### 3.2 タイマー開始〜完了〜チャイム再生＆Windows通知〜SQLite記録〜次フェーズ遷移

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant View as TimerView.tsx
    participant Timer as useTimer.ts
    participant SessionRepo as sessionRepository.ts
    participant App as App.tsx
    participant Sound as sound.ts
    participant Notif as notification.ts
    participant OS as Windows Toast / Web Audio

    User->>View: 「開始」クリック (または Space キー)
    View->>Timer: start()
    Timer->>Sound: unlockAudioContext()
    Timer->>Timer: targetEndRef = now + plannedSeconds * 1000
    Timer->>Timer: setStatus("running")

    loop 200ms 間隔 (または visibilitychange 復帰時)
        Timer->>Timer: nextRemaining = max(0, targetEndRef - Date.now())
        Timer-->>View: remainingMs / progress / elapsedActiveSeconds 更新
    end

    Note over Timer: nextRemaining <= 0 到達
    Timer->>Timer: completingRef = true (二重完了防止)
    Timer->>Timer: finalActualSec 算出 (±1秒以内なら plannedSeconds に補正)
    Timer->>SessionRepo: createSession(status="completed", actual_seconds=finalActualSec)
    SessionRepo-->>Timer: lastInsertId
    Timer->>App: onSessionRecorded() -> refreshHistory()
    App-->>View: 本日集計・セッション一覧を更新

    Timer->>Timer: getNextPhase(completedMode, currentCycle, preset.cycles)

    opt settings.soundEnabledGlobal && Boolean(preset.sound_enabled)
        Timer->>Sound: playChime(work_complete または break_complete, volume, chimeType)
        Sound->>OS: Web Audio API で和音チャイム生成・再生
    end

    opt settings.notificationsEnabled
        Timer->>Notif: notifyPhaseComplete(completedMode, next.mode, nextDurationMin)
        Notif->>OS: isPermissionGranted() / 必要時 requestPermission() / sendNotification()
    end

    alt Boolean(preset.auto_start) === true
        Timer->>Timer: 次フェーズの targetEndRef / sessionStartedAtRef を即時設定
        Timer->>Timer: setStatus("running")
    else Boolean(preset.auto_start) === false
        Timer->>Timer: clearRunRefs()
        Timer->>Timer: setStatus("idle")
    end

    Timer->>Timer: completingRef = false
```

### 3.3 途中終了（`aborted`）・リセット・スキップ時の挙動と記録条件

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant View as TimerView.tsx
    participant Timer as useTimer.ts
    participant SessionRepo as sessionRepository.ts
    participant App as App.tsx

    alt 途中終了して記録 [表示条件: status != idle かつ elapsedActiveSeconds >= 1]
        User->>View: 「途中終了して記録」クリック
        View->>Timer: finishEarly()
        Timer->>Timer: activeSec = max(1, round(getCurrentActiveMs() / 1000))
        Timer->>SessionRepo: createSession(status="aborted", actual_seconds=activeSec)
        SessionRepo-->>Timer: lastInsertId
        Timer->>App: onSessionRecorded() -> refreshHistory()
        Timer->>Timer: clearRunRefs() / getNextPhase() で次フェーズ設定
        Timer->>Timer: setStatus("idle")
        Timer-->>View: 次フェーズ待機表示 + 履歴へ「途中終了」反映
    else リセット [常時実行可能]
        User->>View: 「リセット」クリック
        View->>Timer: reset()
        Note over Timer: SQLite への記録は行わない
        Timer->>Timer: clearRunRefs() / 現フェーズの予定時間へ戻す
        Timer->>Timer: setStatus("idle")
        Timer-->>View: 現フェーズ初期時間で待機表示
    else スキップ [常時実行可能]
        User->>View: 「次フェーズへスキップ」クリック
        View->>Timer: skip()
        Note over Timer: SQLite への記録は行わない
        Timer->>Timer: clearRunRefs() / getNextPhase() で次フェーズ設定
        Timer->>Timer: setStatus("idle")
        Timer-->>View: 次フェーズ初期時間で待機表示
    end
```

### 3.4 プリセットの新規作成・編集・削除フロー

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant Bar as PresetBar.tsx
    participant Modal as PresetModal.tsx
    participant App as App.tsx
    participant PresetRepo as presetRepository.ts
    participant SQLite as SQLite
    participant Storage as settingsStorage.ts
    participant Timer as useTimer.ts

    alt 新規作成
        User->>Bar: 「+ 新規プリセット」クリック
        Bar->>App: editingPreset = null / presetModalOpen = true
        User->>Modal: 各項目入力 -> 「保存」
        Modal->>Modal: バリデーション実行 (name / 1..180 / 1..60 / 1..90 / 1..12)
        Modal->>App: onSave(input, null)
        App->>PresetRepo: createPreset(input)
        PresetRepo->>SQLite: INSERT INTO presets (...)
        SQLite-->>PresetRepo: 新規 Preset レコード
        App->>PresetRepo: getAllPresets() [refreshPresets(created.id)]
        App->>Storage: saveLastPresetId(created.id)
        App->>Timer: activePreset 変更検知 -> work / cycle=1 / idle へ切替
        Modal->>Modal: onClose()
    else 編集
        User->>Bar: 編集アイコンクリック
        Bar->>App: editingPreset = preset / presetModalOpen = true
        User->>Modal: 値変更 -> 「保存」
        Modal->>Modal: バリデーション実行
        Modal->>App: onSave(input, preset.id)
        App->>PresetRepo: updatePreset(preset.id, input)
        PresetRepo->>SQLite: UPDATE presets SET ..., updated_at=datetime('now','localtime')
        SQLite-->>PresetRepo: 更新後 Preset レコード
        App->>PresetRepo: getAllPresets() [refreshPresets(updated.id)]
        Note over Timer: 選択中プリセットかつ status=="idle" なら時間とサイクル数を即時反映
        Modal->>Modal: onClose()
    else 削除 [presets.length > 1 の場合のみ有効]
        User->>Modal: 「削除」クリック (1回目) -> 「本当に削除する」へ変化
        User->>Modal: 「本当に削除する」クリック (2回目)
        Modal->>App: onDelete(preset.id)
        App->>PresetRepo: deletePreset(preset.id)
        PresetRepo->>SQLite: DELETE FROM presets WHERE id = $1
        Note over SQLite: 関連 sessions.preset_id は ON DELETE SET NULL (履歴は保持)
        App->>PresetRepo: getAllPresets() [選択中削除時は default/先頭へフォールバック]
        Modal->>Modal: onClose()
    end
```

---

## 4. 最前面ミニモード（Always on Top）ウィンドウ制御仕様

実装ファイル: `src/features/timer/useWindowMode.ts`, `src/features/timer/MiniTimerView.tsx`, `src/App.tsx`

### 4.1 通常 ↔ ミニモード切替シーケンス図

`useTimer` は `App.tsx` のルートで常時マウントされているため、ウィンドウモード切替時は表示コンポーネントのみが通常レイアウト ↔ `MiniTimerView` へ切り替わり、カウントダウンや計測状態は一切途切れません。また、`transitioningRef` により連打時の非同期 IPC 競合を排他制御します。

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant App as App.tsx
    participant Hook as useWindowMode.ts
    participant Storage as localStorage
    participant Win as Tauri Window API

    rect rgb(30, 41, 59)
        Note over User,Win: 通常モード -> 最前面ミニモード (enterMiniMode)
        User->>App: ヘッダー「ミニモード」クリック / Ctrl+Shift+M
        App->>Hook: enterMiniMode()
        Hook->>Win: isMaximized()
        opt wasMaximized === true
            Hook->>Win: unmaximize() [リサイズ有効化＋非最大化境界復元]
        end
        Hook->>Win: innerSize() / outerPosition() / scaleFactor()
        Hook->>Hook: normalBoundsRef へ通常サイズ・位置・最大化状態を記憶
        Hook-->>App: setWindowMode("mini") [MiniTimerView へ先行切替]
        Hook->>Win: setMinSize(290, 76)
        Hook->>Win: setDecorations(false)
        Hook->>Win: setResizable(false)
        Hook->>Win: setSize(LogicalSize(290, 76))
        Hook->>Win: setAlwaysOnTop(true)
        Hook->>Storage: loadMiniPosition() ("intervalis_mini_position_v1")
        opt 保存座標あり
            Hook->>Win: availableMonitors() / currentMonitor()
            Hook->>Hook: モニター内クランプまたは画面外時右上フォールバック算出
            Hook->>Win: setPosition(safePhysicalPos)
            opt 移動先モニターの scaleFactor が変化
                Hook->>Win: setSize(LogicalSize(290, 76)) [異DPI補正]
            end
        end
    end

    rect rgb(30, 41, 59)
        Note over User,Win: 最前面ミニモード -> 通常モード (exitMiniMode)
        User->>App: 展開ボタンクリック / Ctrl+Shift+M
        App->>Hook: exitMiniMode()
        Hook->>Win: outerPosition()
        Hook->>Storage: saveMiniPosition(x, y) [>-30000 の有効座標のみ]
        Hook->>Win: setAlwaysOnTop(false)
        Hook->>Win: setDecorations(true)
        Hook->>Win: setResizable(true)
        Hook->>Win: setSize(LogicalSize(normalWidth, normalHeight))
        Hook->>Win: setMinSize(LogicalSize(780, 620))
        opt normalBoundsRef.position あり
            Hook->>Win: availableMonitors() -> 安全位置へ setPosition()
            opt 移動後に scaleFactor が変化
                Hook->>Win: setSize(LogicalSize(normalWidth, normalHeight))
            end
        end
        opt normalBoundsRef.wasMaximized === true
            Hook->>Win: maximize()
        end
        Hook-->>App: setWindowMode("normal") [通常レイアウトへ復帰]
    end
```

### 4.2 エッジケース・安全性仕様

1. **ドラッグ移動とボタンクリックの非干渉**:
   - `MiniTimerView` ルートの `onMouseDown` で左単押し（`e.button === 0 && e.detail <= 1`）かつ `target.closest("button, a, input, textarea, select, [data-no-drag]")` に該当しない場合のみ `startDragging()` を呼び出します。
2. **ミニモード移動位置の自動保存と最小化座標除外**:
   - ミニモード中に `onMoved` イベントを 250ms デバウンスで監視し `intervalis_mini_position_v1` へ保存します（ミニモードのままアプリを終了しても位置を記憶）。
   - Windows でウィンドウを最小化した際に発生する `(-32000, -32000)` 座標は `x > -30000 && y > -30000` 判定で除外し、保存データの破損を防ぎます。
3. **マルチモニター取り外し時のフォールバック**:
   - 復元対象座標が接続中のいずれのモニター領域にも含まれない場合は、`currentMonitor() ?? availableMonitors()[0]` の `workArea` 右上（論理余白 `24px`、Windows トースト通知の右下領域を回避）へ安全に配置します。
4. **起動時・リロード時の安全性**:
   - ウィンドウモード状態自体は永続化せず、初回起動時は常に `tauri.conf.json` の通常設定（`980×720`・最小 `780×620`・タイトルバーあり・最前面 OFF）で開始します。
   - 開発時の WebView リロード等で非装飾・最前面のまま再マウントされた場合に備え、マウント時に `isDecorated()` / `isAlwaysOnTop()` / `isResizable()` を検証し、異常時は自動で通常状態へ復旧します。
5. **非 Tauri 環境フォールバック・異常時ロールバック**:
   - `@tauri-apps/api/core` の `isTauri()` で環境判定し、ブラウザ単体表示時は IPC を呼ばず UI 状態のみ切り替えます。
   - `enterMiniMode()` / `exitMiniMode()` 中に Tauri API 例外が発生した場合はベストエフォートで通常ウィンドウ属性へロールバックし、操作不能状態を防ぎます。

---

## 5. 休憩無視検知システム（Break Guard）動作・シーケンス仕様

実装ファイル: `src-tauri/src/lib.rs`, `src/features/timer/useBreakGuard.ts`, `src/features/timer/useTimer.ts`, `src/features/timer/sound.ts`, `src/features/timer/notification.ts`

### 5.1 3段階誤検知防止アルゴリズム
- **監視対象条件**: `isTauri()` かつ `mode ∈ {"break", "long_break"}` かつ `settings.breakGuardMode !== "off"` かつ `!isSnoozed` かつ `status === "running" || (status === "paused" && pausedByBreakGuard)` の場合のみ 1 秒間隔のポーリングを実行する（`work` 中・`idle` 中・手動一時停止中・`off` 設定時はポーリング自体を停止）。
- **Win32 アイドル時間算出（`get_idle_time_ms`）**:
  - `GetLastInputInfo` で `LASTINPUTINFO.dwTime` (`u32`) を取得した直後に `GetTickCount()` (`u32`) を取得し、`now.wrapping_sub(last_input.dwTime) as u64` を返すことで 49.7 日稼働時の `u32` オーバーフローにも破綻しない。
  - キーボードフック不使用・キー内容/アプリ名非取得・メモリ上判定のみ。
- **Stage 1（猶予期間）**: `timer.elapsedActiveSeconds < 10` の間はスコアを加算せず検知しない。
- **Stage 2（リーキーバケット）**:
  - `idle_ms < 2000` なら `activityScore = Math.min(threshold, activityScore + 1)`
  - それ以外なら `activityScore = Math.max(0, activityScore - 2)`
  - 感度別閾値（`BREAK_GUARD_THRESHOLDS`）: `high = 6` / `normal = 10`（デフォルト）/ `low = 16`。
- **Stage 3（厳格モード自動復帰・警告モードクールダウン）**:
  - **厳格モード (`strict`)**: `activityScore >= threshold` で `timer.pauseByBreakGuard()` を呼び出し、控えめな警告音（`break_guard_alert`）＋Windows 通知を送信。自動一時停止中も 1 秒監視を継続し、`idle_ms >= 5000` で `activityScore = 0` にリセットして `timer.resumeFromBreakGuard()` で自動再開する。
  - **警告のみ (`warn`)**: タイマーは停止せず警告バナーを表示し、30 秒クールダウン（`WARN_NOTIFICATION_COOLDOWN_MS = 30000`）で通知・警告音を再送する。`idle_ms >= 5000` または `activityScore === 0` で警告バナーを解除する。
- **スヌーズと設定変更時の安全性**:
  - `snoozeCurrentBreak()` は現在の休憩フェーズ（`phaseSessionId`）が終わるまで検知を停止し、自動一時停止中なら同時に再開する。次フェーズ遷移（`phaseSessionId` 変化）で自動復帰する。
  - 自動一時停止中に設定画面で `breakGuardMode` を `strict` 以外へ変更した場合は、`resumeFromBreakGuard()` を自動実行して停止固着を防止する。

### 5.2 休憩無視検知シーケンス図

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant Guard as useBreakGuard.ts
    participant Rust as lib.rs (get_idle_time_ms)
    participant Timer as useTimer.ts
    participant UI as TimerView / MiniTimerView
    participant OS as Windows Toast / Web Audio

    Note over Guard,Timer: 休憩フェーズ開始 (running / elapsedActiveSeconds=0)
    loop 1秒間隔 (inFlight排他制御)
        Guard->>Rust: invoke("get_idle_time_ms")
        Rust-->>Guard: idle_ms (GetTickCount.wrapping_sub(dwTime))

        alt elapsedActiveSeconds < 10 (猶予期間)
            Note over Guard: スコア加算せずスキップ
        else 猶予期間終了後 (リーキーバケット)
            Guard->>Guard: idle_ms < 2000 なら +1 / それ以外は -2 (0..threshold)

            alt breakGuardMode == "strict" かつ activityScore >= threshold
                Guard->>Timer: pauseByBreakGuard() [pausedByBreakGuard=true / 実稼働時間保持]
                Guard->>OS: playChime("break_guard_alert") + notifyBreakGuard("strict")
                Timer-->>UI: 警告バナー / ミニバー警告カラー「休憩中・停止」表示

                loop 自動一時停止中も1秒監視を継続
                    Guard->>Rust: invoke("get_idle_time_ms")
                    Rust-->>Guard: idle_ms
                    opt idle_ms >= 5000 (5秒無操作)
                        Guard->>Guard: activityScore = 0
                        Guard->>Timer: resumeFromBreakGuard() [自動再開]
                        Timer-->>UI: 通常休憩表示へ復帰
                    end
                end
            else breakGuardMode == "warn" かつ activityScore >= threshold
                Guard-->>UI: 警告バナー / ミニバー「休憩中・警告」表示
                opt 前回通知から 30秒以上経過
                    Guard->>OS: playChime("break_guard_alert") + notifyBreakGuard("warn")
                end
            end
        end
    end

    opt ユーザーが「今回の休憩だけ検知を一時解除」をクリック
        User->>UI: 一時解除ボタンクリック
        UI->>Guard: snoozeCurrentBreak()
        Guard->>Timer: pausedByBreakGuard==true なら resumeFromBreakGuard()
        Note over Guard: 現休憩フェーズ (phaseSessionId) 終了まで監視停止、次休憩で自動復帰
    end
```

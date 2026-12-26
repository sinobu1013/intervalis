# 04. 動作仕様・シーケンス設計書

対象実装: `src/features/timer/useTimer.ts`, `src/features/timer/usePhaseOverlayController.ts`, `src/features/timer/useBreakGuard.ts`, `src/features/timer/useWindowMode.ts`, `src/features/timer/MiniTimerView.tsx`, `src/features/timer/sound.ts`, `src/features/timer/notification.ts`, `src/features/overlay/PhaseOverlayApp.tsx`, `src/features/overlay/PreCountdownToastApp.tsx`, `src-tauri/src/break_guard.rs`, `src-tauri/src/phase_overlay.rs`, `src-tauri/src/lib.rs`, `src/features/settings/BreakGuardHelpModal.tsx`, `src/App.tsx`, `src/lib/db/*`, `src/features/settings/settingsStorage.ts`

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
| 共通（10秒前予告音） | `sine` | `pre_countdown_notice` | `F5 (698.46 / 0.00 / 0.28 / 0.42)` → `A5 (880.00 / 0.11 / 0.42 / 0.45)`（柔らかい上昇2音） |
| 共通（10〜4秒ティック） | `sine` | `pre_countdown_tick` | `520.00 Hz / 0.00 / 0.055 / 0.18`（極小秒針風ティック音・倍音比 `0.05`・アタック長クランプ） |
| 共通（3・2・1秒カウント） | `sine` | `pre_countdown_final` | `G5 (783.99 / 0.00 / 0.16 / 0.48)`（少し音程を上げた控えめカウント音） |

- 設定画面のテスト再生（`playPreCountdownPreview`）は `setTimeout` を使わず Web Audio API の `ctx.currentTime` スケジューリングで選択中スタイル（`accent` / `tick`）の短いダイジェストを再生する。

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

実装ファイル: `src-tauri/src/break_guard.rs`, `src-tauri/src/lib.rs`, `src/features/timer/useBreakGuard.ts`, `src/features/timer/useTimer.ts`, `src/features/timer/TimerView.tsx`, `src/features/timer/MiniTimerView.tsx`, `src/features/timer/sound.ts`, `src/features/timer/notification.ts`, `src/features/settings/BreakGuardHelpModal.tsx`

### 5.1 Rust バックグラウンド監視と 3 段階誤検知防止アルゴリズム
- **Rust バックグラウンド監視ループ（`BreakGuardMonitorState`）**:
  - WebView2 の `setInterval` 間引き（最小化・将来のトレイ常駐時）に影響されないよう、OS アイドル時間取得ループを `src-tauri/src/break_guard.rs` の単一バックグラウンドスレッドへ移管。
  - `Arc<AtomicBool>`（監視 ON/OFF）・`Arc<AtomicU64>`（ポーリング間隔 ms：安全のため `200ms..=5000ms` でクランプ）・`AtomicBool`（`compare_exchange` による重複起動防止）・`Mutex<u64>`（世代番号）＋`Condvar` により、監視不要時は OS レベルで CPU 消費ゼロ待機し、開始・停止・間隔変更時は即座に起床する。
  - 監視 ON の間、指定間隔ごとに `GetLastInputInfo` → `GetTickCount().wrapping_sub(dwTime)` で `idle_ms` を算出し、`app.emit("break-guard:idle-sample", BreakGuardIdleSample { idle_ms, sampled_at_ms })` を配信する（非 Windows 向け `#[cfg(target_os = "windows")]` ガードおよび既存の単発 `get_idle_time_ms` コマンド互換を維持）。
- **動的ポーリング間隔切替（`useBreakGuard.ts`）**:
  - 監視対象条件: `isTauri()` かつ `mode ∈ {"break", "long_break"}` かつ `settings.breakGuardMode !== "off"` かつ `!isSnoozed` かつ `status === "running" || (status === "paused" && pausedByBreakGuard)`。
  - 通常の休憩監視中（`running`）は `start_break_guard_monitor(1000)`、厳格モード自動一時停止中（`pausedByBreakGuard`）は `start_break_guard_monitor(250)` へ動的に高速化し、それ以外（作業中・待機中・手動停止中・スヌーズ中・`off`）は `stop_break_guard_monitor()` で監視を完全停止する。
  - イベントリスナー `listen("break-guard:idle-sample", ...)` はマウント時 1 回のみ登録し、最新状態は Ref 経由で参照することでリスナー再登録や競合を排除。`250ms → 1000ms` 切替直後の遅延到達イベントによる二重加算も `performance.now()` の 500ms 間隔ガードで防止する。
- **Stage 1（猶予期間：`isInGracePeriod`）**:
  - 休憩開始から `10 秒`（`elapsedActiveSeconds < 10`）の間はスコアを加算しない。
  - スヌーズ解除（`unsnoozeCurrentBreak()`）を実行した場合も、`activityScore` を `0` にリセットしたうえで `3 秒間`（`UNSNOOZE_GRACE_MS = 3000 > ACTIVE_IDLE_THRESHOLD_MS = 2000`）の再猶予（`unsnoozeGraceUntil`）を設け、解除ボタンのクリック操作自体がスコア加算される誤反応を防ぐ。
- **Stage 2（リーキーバケット＋予兆ゲージ）**:
  - `idle_ms < 2000` なら `activityScore = Math.min(threshold, activityScore + 1)`、それ以外なら `activityScore = Math.max(0, activityScore - 2)`。
  - 感度別閾値（`BREAK_GUARD_THRESHOLDS`）: `high = 6` / `normal = 10`（デフォルト）/ `low = 16`。
  - 監視中・猶予外・スヌーズ外・未自動停止・未警告の状態で `activityScore > 0` になった段階から、通常モード（スリムメーター＋`操作を検知中 (score/threshold)`）およびミニモード（上端 2px 極細バー）にアンバー色の予兆ゲージを表示する。
- **Stage 3（厳格モード高速自動再開・ライブカウントダウン・警告モード）**:
  - **厳格モード (`strict`)**: `activityScore >= threshold` で `timer.pauseByBreakGuard()` と警告音・Windows 通知を発火し、監視間隔を `250ms` へ高速化。毎サンプルで `autoResumeRemainingMs = Math.max(0, 5000 - idle_ms)` を更新して通常モードのライブカウントダウン＆進捗バーおよびミニモードの `停止・再開まで Xs` に反映する。`idle_ms >= 5000` 到達時に `activityScore = 0`・`autoResumeRemainingMs = 0` として `timer.resumeFromBreakGuard()` で自動再開する。
  - **警告のみ (`warn`)**: タイマーは停止せず警告バナーを表示し、30 秒クールダウン（`WARN_NOTIFICATION_COOLDOWN_MS = 30000`）で通知・警告音を再送する。`idle_ms >= 5000` または `activityScore === 0` で警告バナーを解除する。
- **事前スヌーズ ＆ 往復トグルと設定変更時の安全性**:
  - 休憩フェーズかつ `mode !== "off"` であれば、警告前でも `snoozeCurrentBreak()` / `unsnoozeCurrentBreak()` / `toggleSnoozeCurrentBreak()` でいつでも一時解除と検知再開を往復できる。次フェーズ遷移（`phaseSessionId` 変化）でスヌーズは自動復帰する。
  - 自動一時停止中に設定画面で `breakGuardMode` を `strict` 以外へ変更した場合は、`resumeFromBreakGuard()` を自動実行して停止固着を防止する。

### 5.2 休憩無視検知シーケンス図

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant UI as TimerView / MiniTimerView
    participant Guard as useBreakGuard.ts
    participant Rust as break_guard.rs (Monitor Thread)
    participant Timer as useTimer.ts
    participant OS as Windows Toast / Web Audio

    Note over Guard,Rust: 休憩フェーズ開始 (running / elapsedActiveSeconds=0)
    Guard->>Rust: invoke("start_break_guard_monitor", { intervalMs: 1000 })
    Note over Rust: 単一ワーカースレッド起床 (Condvar notify_one)

    loop 1000ms 間隔 (Rust バックグラウンド監視)
        Rust->>Rust: GetLastInputInfo -> GetTickCount().wrapping_sub(dwTime)
        Rust-->>Guard: emit("break-guard:idle-sample", { idle_ms, sampled_at_ms })

        alt elapsedActiveSeconds < 10 または 3秒再猶予中 (isInGracePeriod)
            Note over Guard: スコア加算せずスキップ
        else 猶予期間外 (リーキーバケット)
            Guard->>Guard: idle_ms < 2000 なら +1 / それ以外は -2 (0..threshold)
            opt 0 < activityScore < threshold
                Guard-->>UI: アンバー色「予兆ゲージ」表示 (通常バー / ミニ上端2px)
            end

            alt breakGuardMode == "strict" かつ activityScore >= threshold
                Guard->>Timer: pauseByBreakGuard() [pausedByBreakGuard=true]
                Guard->>OS: playChime("break_guard_alert") + notifyBreakGuard("strict")
                Guard->>Rust: invoke("start_break_guard_monitor", { intervalMs: 250 })
                Note over Rust: 監視間隔を 250ms へ即時高速化

                loop 250ms 間隔 (自動一時停止中)
                    Rust-->>Guard: emit("break-guard:idle-sample", { idle_ms, sampled_at_ms })
                    alt idle_ms < 5000
                        Guard-->>UI: autoResumeRemainingMs = 5000 - idle_ms (ライブカウントダウン＆進捗バー更新)
                    else idle_ms >= 5000 (5秒連続無操作達成)
                        Guard->>Guard: activityScore = 0 / autoResumeRemainingMs = 0
                        Guard->>Timer: resumeFromBreakGuard() [自動再開]
                        Guard->>Rust: invoke("start_break_guard_monitor", { intervalMs: 1000 })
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

    opt ユーザーが事前スヌーズ／一時解除をクリック
        User->>UI: 「今回だけ解除」またはミニ盾ボタンクリック
        UI->>Guard: snoozeCurrentBreak()
        Guard->>Timer: pausedByBreakGuard==true なら resumeFromBreakGuard()
        Guard->>Rust: invoke("stop_break_guard_monitor") [CPU 0% スリープ]
    end

    opt ユーザーが「検知を再開する」またはミニ盾オフボタンをクリック
        User->>UI: 検知再開ボタンクリック
        UI->>Guard: unsnoozeCurrentBreak() [score=0 + 3秒再猶予設定]
        Guard->>Rust: invoke("start_break_guard_monitor", { intervalMs: 1000 })
    end
```

---

## 6. 10秒前予告カウントダウン ＆ マルチモニター全画面通知オーバーレイ仕様

実装ファイル: `src/main.tsx`, `src/features/timer/useTimer.ts`, `src/features/timer/usePhaseOverlayController.ts`, `src/features/overlay/overlayEvents.ts`, `src/features/overlay/PhaseOverlayApp.tsx`, `src/features/overlay/PreCountdownToastApp.tsx`, `src/features/timer/useBreakGuard.ts`, `src-tauri/src/phase_overlay.rs`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/overlay.json`

### 6.1 マルチウィンドウ起動分離と DPI・フェイルセーフ設計
1. **多重起動防止 (`src/main.tsx`)**: サブウィンドウはすべて `index.html?view=<phase-overlay|pre-countdown-toast>` を読み込むが、`main.tsx` で `view` クエリを判定して専用軽量 UI のみをマウントするため、`<App />`・SQLite・`useTimer`・`useBreakGuard` は絶対に多重起動しない。
2. **異 DPI マルチモニター物理座標配置 (`phase_overlay.rs`)**: Windows のモニター別 DPI 拡大率差によるズレと排他フルスクリーン暗転を防ぐため、全画面オーバーレイは `visible(false)` で生成し、`set_position(Position::Physical)` → `set_size(Size::Physical)` → 念のための座標再適用 → `show()` の順で配置する。また Windows WebView2 のデッドロックを避けるため、ウィンドウ生成・破棄コマンドはすべて `async fn` としている。
3. **非奪取 10 秒前予告小窓 (`open_pre_countdown_toast`)**: プライマリモニターの `work_area()` 右下（タスクバー非重複・論理余白 `16px`）へ `focused(false)` + `visible(true)` で直接生成し、作業中アプリの入力フォーカスを奪わない。
4. **`+5分延長` の単一連続セッション記録 (`useTimer.extendCurrentPhase`)**: 作業実行中に `targetEndRef` と `plannedSeconds` のみを `+300` 秒加算し、`sessionStartedAtRef`・`accumulatedActiveMsRef`・`phaseSessionId` を維持することで、SQLite に 1 つの連続セッションとして破綻なく保存される。
5. **1.0 秒誤クリック防止ガード・自動クローズ・緊急脱出・ゾンビ防止**:
   - 出現直後 `1000ms` は `dismissGuardActive = true` として通常のクリック・`Space`・`Enter` を無視する。
   - 1.0 秒経過後は、どのモニターをクリック（または `Space` / `Enter`）しても `close_phase_overlays()` で全モニターを一括破棄する。
   - 操作がない場合は `phaseOverlayAutoCloseSeconds`（60 / 90 / 120 秒、テスト時は 15 秒）到達で自動クローズする。
   - 1 秒ガード中でも `Ctrl + Shift + Alt + E` または 2 秒以内の `Escape` 5 回連打で無条件に強制終了できる（メイン画面側でも `Ctrl + Shift + Alt + E` に対応）。
   - `lib.rs` の `on_window_event` で `"main"` の `CloseRequested` / `Destroyed` を検知したら全サブウィンドウを自動破棄し、ゾンビウィンドウの残留を防ぐ。
6. **Break Guard とのクリーンな連携**:
   - `isPhaseOverlayOpen === true` の間は `useBreakGuard` が Rust 監視スレッドを停止（`stop_break_guard_monitor`）し、遅延サンプルも無視する。
   - `isPhaseOverlayOpen` が `true -> false` へ遷移した瞬間（オーバーレイを閉じた直後）に `activityScore = 0` かつ 3 秒間の再猶予（`UNSNOOZE_GRACE_MS = 3000`）を開始し、閉じるためのクリック操作自体による誤検知を防いで自然に監視へバトンタッチする。

### 6.2 10秒前予告〜全画面オーバーレイ〜Break Guard 連携シーケンス図

```mermaid
sequenceDiagram
    actor User as ユーザー
    participant Timer as useTimer.ts
    participant Ctrl as usePhaseOverlayController.ts
    participant Rust as phase_overlay.rs
    participant Toast as PreCountdownToastApp
    participant Overlay as PhaseOverlayApp (全モニター)
    participant Guard as useBreakGuard.ts

    Note over Timer,Ctrl: 実行中フェーズの残り時間が 10,000ms 以下へ突入
    Ctrl->>Rust: invoke("open_pre_countdown_toast") [focused(false), 右下作業領域]
    Rust-->>Toast: 予告小窓を表示
    Toast-->>Ctrl: emitTo("main", "pre-countdown:ready")
    Ctrl-->>Toast: emitTo("pre-countdown-toast", "pre-countdown:state")

    loop 10..1 秒カウント (同一秒二重再生防止)
        Ctrl->>Ctrl: accent (10秒予告+3/2/1) または tick (10..4極小+3/2/1) 再生
        Ctrl-->>Toast: 残り秒数を同期配信
    end

    opt 作業中にユーザーが「+5分延長」をクリック
        User->>Toast: +5分延長クリック
        Toast-->>Ctrl: emitTo("main", "pre-countdown:extend", { addSeconds: 300 })
        Toast->>Rust: invoke("close_pre_countdown_toast")
        Ctrl->>Timer: extendCurrentPhase(300) [targetEndRef & plannedSeconds 加算]
        Note over Timer: 単一連続セッションとして計測継続（再10秒で再発火可能）
    end

    Note over Timer: 残り時間 0ms 到達（自然完了・SQLite保存・次フェーズ遷移）
    Timer-->>Ctrl: lastCompletion (completionSeq インクリメント)
    Ctrl->>Rust: invoke("close_pre_countdown_toast")
    Ctrl->>Guard: isPhaseOverlayOpen = true (Break Guard 監視・Rust スレッド一時停止)
    Ctrl->>Rust: invoke("open_phase_overlays", { allMonitors, kind, isTest: false })
    Rust-->>Overlay: 各モニターへ visible(false)->Physical座標/サイズ->show() で展開
    Overlay-->>Ctrl: emitTo("main", "phase-overlay:ready")
    Ctrl-->>Overlay: emit("phase-overlay:state", { dismissGuardActive: true, ... })

    Note over Ctrl,Overlay: 出現後 1.0 秒間は通常クリック・Space・Enter を無視 (緊急脱出のみ有効)
    Ctrl-->>Overlay: 1.0秒後 dismissGuardActive = false を配信

    alt 1クリック / Space・Enter / 自動クローズ到達 / 緊急脱出
        Overlay-->>Ctrl: emitTo("main", "phase-overlay:dismiss")
        Overlay->>Rust: invoke("close_phase_overlays")
        Rust-->>Ctrl: emitTo("main", "phase-overlay:closed")
        Ctrl->>Guard: isPhaseOverlayOpen = false (true -> false 遷移)
        Guard->>Guard: score = 0 + 3秒再猶予開始 -> 3秒後に自然な監視へバトンタッチ
    end
```

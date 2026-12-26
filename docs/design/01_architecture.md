# 01. システム構成・アーキテクチャ設計書

対象リポジトリ: `Intervalis` (`v0.1.0` / Step 1 MVP + 最前面ミニモード + 休憩無視検知システム + 10秒前予告カウントダウン＆マルチモニター全画面オーバーレイ)  
識別子: `com.intervalis.app`

---

## 1. 全体アーキテクチャ図

フロントエンド（React + TypeScript / WebView2）を **UI層 / Hook・ドメインロジック層 / Repository層** に明確に分離し、Tauri v2 の Capability 権限ゲートを経由して SQLite・Windows 通知へアクセスする構成です。音声再生（Web Audio API）と軽量クライアント設定（`localStorage`）は WebView2 内で完結します。

```mermaid
flowchart TB
    subgraph FE["Frontend (React 19 + TypeScript / WebView2)"]
        MainTsx["main.tsx (URLクエリ ?view= による軽量エントリ分岐)"]
        subgraph SUBWIN["Subwindow Lightweight UI (App/DB/Timer 非起動)"]
            PhaseOverlayApp["PhaseOverlayApp.tsx (全画面通知オーバーレイ)"]
            PreToastApp["PreCountdownToastApp.tsx (10秒前予告小窓)"]
        end
        subgraph UI["UI Layer (src/App.tsx, src/features/*)"]
            App["App.tsx (Tab/Mode Router / State Root)"]
            TimerView["TimerView.tsx (タイマー画面)"]
            MiniTimerView["MiniTimerView.tsx (最前面ミニモードバー)"]
            PresetBar["PresetBar.tsx (プリセット切替バー)"]
            PresetModal["PresetModal.tsx (作成・編集・削除モーダル)"]
            HistoryView["HistoryView.tsx (履歴・分析画面)"]
            SummaryCards["TodaySummaryCards.tsx (本日集計カード)"]
            SessionList["SessionList.tsx (セッション一覧)"]
            SettingsView["SettingsView.tsx (設定画面)"]
            BreakGuardHelp["BreakGuardHelpModal.tsx (検知ロジック詳細解説モーダル)"]
        end

        subgraph HOOK["Hook / Domain Layer"]
            UseTimer["useTimer.ts (タイムスタンプ差分タイマー・+5分延長・完了イベント)"]
            UsePhaseOverlay["usePhaseOverlayController.ts (10秒前予告・全画面オーバーレイ制御)"]
            UseBreakGuard["useBreakGuard.ts (イベント駆動休憩無視検知・オーバーレイ抑止連携)"]
            UseWindowMode["useWindowMode.ts (ウィンドウモード・位置制御)"]
            Sound["sound.ts (Web Audio チャイム・警告音・予告音合成)"]
            Notif["notification.ts (通知ラッパー)"]
            SettingsStore["settingsStorage.ts (設定永続化)"]
            DateTime["datetime.ts (ローカル日時変換)"]
        end

        subgraph REPO["Repository Layer (src/lib/db/*)"]
            Conn["connection.ts (シングルトン接続・DDL・シード)"]
            PresetRepo["presetRepository.ts (presets CRUD)"]
            SessionRepo["sessionRepository.ts (sessions CRUD・集計)"]
        end
    end

    subgraph TAURI["Tauri v2 Runtime (Rust / src-tauri)"]
        MainRs["src/main.rs (Windows Subsystem Entry)"]
        LibRs["src/lib.rs (プラグイン・State・Command・on_window_event 登録)"]
        BreakGuardRs["src/break_guard.rs (BreakGuardMonitorState / 単一監視スレッド / Event配信)"]
        PhaseOverlayRs["src/phase_overlay.rs (マルチモニター物理座標生成・予告小窓・一括破棄)"]
        Cap["capabilities/default.json (main 用権限ゲート)"]
        CapOverlay["capabilities/overlay.json (サブウィンドウ最小権限ゲート)"]
        WinAPI["Tauri Core Window API (Always on Top / Size / Drag)"]
        SqlPlugin["tauri-plugin-sql (sqlite feature / sqlx-sqlite)"]
        NotifPlugin["tauri-plugin-notification (tauri-winrt-notification)"]
    end

    subgraph OS["OS / WebView2 Resources"]
        SQLiteFile["SQLite DB File (%APPDATA%/com.intervalis.app/intervalis.db)"]
        WinToast["Windows Toast Notification (WinRT)"]
        WinWM["Windows Window Manager (Win32 / DPI / Monitors)"]
        WinIdle["Win32 GetLastInputInfo / GetTickCount (windows-sys / フック不使用)"]
        WebAudio["WebView2 Web Audio API (AudioContext)"]
        LocalStorage["WebView2 localStorage (intervalis_settings_v1 / intervalis_mini_position_v1)"]
    end

    MainTsx --> App
    MainTsx --> PhaseOverlayApp
    MainTsx --> PreToastApp

    App --> TimerView
    App --> MiniTimerView
    App --> HistoryView
    App --> SettingsView
    App --> PresetModal
    App --> UseTimer
    App --> UsePhaseOverlay
    App --> UseBreakGuard
    App --> UseWindowMode
    App --> SettingsStore
    App --> PresetRepo
    App --> SessionRepo

    TimerView --> PresetBar
    HistoryView --> SummaryCards
    HistoryView --> SessionList
    SettingsView --> BreakGuardHelp
    SettingsView --> Sound
    SettingsView --> Notif

    UseTimer --> Sound
    UseTimer --> Notif
    UseTimer --> SessionRepo
    UseTimer --> DateTime
    UsePhaseOverlay --> UseTimer
    UsePhaseOverlay --> Sound
    UsePhaseOverlay --> Notif
    UsePhaseOverlay --> DateTime
    UseBreakGuard --> UseTimer
    UseBreakGuard --> Sound
    UseBreakGuard --> Notif
    UseWindowMode --> LocalStorage

    PresetRepo --> Conn
    SessionRepo --> Conn
    SessionRepo --> DateTime

    Conn -->|"Tauri IPC"| Cap
    Notif -->|"Tauri IPC"| Cap
    UseWindowMode -->|"Tauri IPC"| Cap
    UseBreakGuard -->|"Tauri IPC (start/stop invoke)"| BreakGuardRs
    BreakGuardRs -->|"Tauri Event (break-guard:idle-sample)"| UseBreakGuard
    UsePhaseOverlay -->|"Tauri IPC (open/close)"| PhaseOverlayRs
    UsePhaseOverlay <-->|"Tauri Event (state/ready/dismiss/extend)"| PhaseOverlayApp
    UsePhaseOverlay <-->|"Tauri Event (state/ready/extend/dismiss)"| PreToastApp
    PhaseOverlayApp -->|"Minimal IPC (close/event)"| CapOverlay
    PreToastApp -->|"Minimal IPC (close/event)"| CapOverlay
    MainRs --> LibRs
    LibRs --> BreakGuardRs
    LibRs --> PhaseOverlayRs
    LibRs --> SqlPlugin
    LibRs --> NotifPlugin
    BreakGuardRs --> WinIdle
    PhaseOverlayRs --> WinWM
    Cap --> WinAPI
    Cap --> SqlPlugin
    Cap --> NotifPlugin

    WinAPI --> WinWM
    SqlPlugin --> SQLiteFile
    NotifPlugin --> WinToast
    Sound --> WebAudio
    SettingsStore --> LocalStorage
```

---

## 2. 技術スタックと主要パッケージ一覧

### 2.1 フロントエンド ランタイム依存（`package.json` `dependencies`）

| パッケージ名 | 指定バージョン | 解決バージョン (`npm ls`) | 役割 |
| --- | --- | --- | --- |
| `react` | `^19.1.0` | `19.3.1` | UI コンポーネント構築・状態管理 |
| `react-dom` | `^19.1.0` | `19.3.1` | DOM レンダリング（`createRoot` / `StrictMode`） |
| `@tauri-apps/api` | `^2` | `2.13.0` | Tauri v2 コア JavaScript API 基盤 |
| `@tauri-apps/plugin-sql` | `^2` | `2.7.0` | `Database.load("sqlite:intervalis.db")`・`select`・`execute` による SQLite アクセス |
| `@tauri-apps/plugin-notification` | `^2` | `2.8.1` | `isPermissionGranted`・`requestPermission`・`sendNotification` による OS トースト通知 |
| `lucide-react` | `^0.511.0` | `0.511.0` | ダークモード UI 用の SVG アイコン群 |

### 2.2 フロントエンド 開発・ビルド依存（`package.json` `devDependencies`）

| パッケージ名 | 指定バージョン | 解決バージョン (`npm ls`) | 役割 |
| --- | --- | --- | --- |
| `vite` | `^8.0.16` | `8.4.6` | 開発サーバー（`port: 1420`）・本番バンドラー |
| `@vitejs/plugin-react` | `^6.0.2` | `6.4.0` | React JSX / Fast Refresh サポート |
| `tailwindcss` | `^4.1.0` | `4.3.5` | ユーティリティファースト CSS フレームワーク（v4） |
| `@tailwindcss/vite` | `^4.1.0` | `4.3.5` | Tailwind CSS v4 公式 Vite プラグイン（設定ファイル不要） |
| `typescript` | `~6.0.3` | `6.0.3` | 静的型チェック（`tsc`） |
| `@tauri-apps/cli` | `^2` | `2.13.1` | `npm run tauri dev` / `npm run tauri build` CLI |
| `@types/react` | `^19.1.8` | `19.3.4` | React 型定義 |
| `@types/react-dom` | `^19.1.6` | `19.3.0` | ReactDOM 型定義 |

### 2.3 バックエンド Rust クレート（`src-tauri/Cargo.toml` / `Cargo.lock`）

| クレート名 | 指定バージョン | 解決バージョン (`Cargo.lock`) | 有効 Feature | 役割 |
| --- | --- | --- | --- | --- |
| `tauri` | `2` | `2.13.1` | なし | デスクトップウィンドウ・WebView2 ホスト・IPC・Capability 管理 |
| `tauri-build` | `2` | `2.8.1` | なし | `build.rs` によるビルド時コード生成・Capability スキーマ検証・アイコン埋め込み |
| `tauri-plugin-sql` | `2` | `2.7.0` | `["sqlite"]` | SQLite ドライバ（内部で `sqlx` `0.9.1` / `sqlx-sqlite` / `libsqlite3-sys` を利用） |
| `tauri-plugin-notification` | `2` | `2.8.1` | なし | Windows WinRT トースト通知（内部で `tauri-winrt-notification` を利用） |
| `serde` | `1` | `1.0.230` | `["derive"]` | Tauri 設定・シリアライズ基盤 |
| `serde_json` | `1` | `1.0.157` | なし | JSON シリアライズ基盤 |
| `windows-sys`（Windows 専用） | `0.61` | `0.61.2` | `["Win32_UI_Input_KeyboardAndMouse", "Win32_System_SystemInformation"]` | `GetLastInputInfo`・`GetTickCount` による OS 入力アイドル時間（ms）取得（フック不使用） |

### 2.4 コンパイラ・ビルド設定の要点
- **TypeScript (`tsconfig.json`)**: `target: "ES2020"`, `module: "ESNext"`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `noFallthroughCasesInSwitch: true`, `noEmit: true`
- **Vite (`vite.config.ts`)**: `plugins: [react(), tailwindcss()]`, `clearScreen: false`, `server.port: 1420`, `server.strictPort: true`, `server.watch.ignored: ["**/src-tauri/**"]`
- **Rust (`src-tauri/Cargo.toml`)**: `edition = "2024"`, `lib.name = "intervalis_lib"`, `crate-type = ["staticlib", "cdylib", "rlib"]`, `[profile.release]` にて `codegen-units = 1`, `lto = true`, `opt-level = 3`, `panic = "abort"`, `strip = true` を設定

---

## 3. ディレクトリ・ファイルごとの責務一覧表

### 3.1 プロジェクトルート設定ファイル

| ファイルパス | 区分 | 責務・内容 |
| --- | --- | --- |
| `index.html` | HTML エントリ | `lang="ja" class="dark"`、`<title>Intervalis</title>`、ダーク背景クラス設定、`src/main.tsx` 読み込み |
| `package.json` | npm マニフェスト | パッケージ名 `intervalis`、スクリプト（`dev`, `build`, `preview`, `tauri`）、依存パッケージ定義 |
| `vite.config.ts` | Vite 設定 | React + Tailwind CSS v4 プラグイン登録、Tauri 用ポート `1420` 固定・`src-tauri` 監視除外 |
| `tsconfig.json` | TS 設定 | `src/` 配下の厳格型チェック設定 |
| `tsconfig.node.json` | TS 設定 (Node) | `vite.config.ts` 用 TypeScript プロジェクト参照設定 |

### 3.2 フロントエンドソース（`src/`）

| ファイルパス | 層 | 責務・主なエクスポート |
| --- | --- | --- |
| `src/main.tsx` | エントリ | URL クエリ `?view=` を判定し、`phase-overlay`→`<PhaseOverlayApp />`、`pre-countdown-toast`→`<PreCountdownToastApp />`、それ以外→`<App />` をマウント（サブウィンドウでの `<App />`・SQLite・タイマー多重起動を完全防止） |
| `src/index.css` | スタイル | `@import "tailwindcss";`、`color-scheme: dark`、日本語対応フォントスタック、`.tabular-nums`、ダークスクロールバー定義 |
| `src/vite-env.d.ts` | 型参照 | `/// <reference types="vite/client" />` |
| `src/App.tsx` | UI (ルート) | アプリ全体のタブ制御（`timer` / `history` / `settings`）、通常↔ミニモード切替（`useWindowMode`・`Ctrl+Shift+M`・ヘッダーボタン）、初期 DB 読み込みと前回プリセット復元、`useTimer` → `usePhaseOverlayController` → `useBreakGuard` の一方向リフトアップ保持、`PresetModal` 制御、DB 接続エラー画面表示 |
| `src/types/index.ts` | 共通型定義 | `TimerMode`, `TimerStatus`, `SessionStatus`, `ChimeType`, `BreakGuardMode`, `BreakGuardSensitivity`, `PhaseOverlayTrigger`, `PreCountdownSoundStyle`, `PhaseOverlayKind`, `AppTab`, `WindowMode`, `Preset`, `PresetInput`, `Session`, `CreateSessionInput`, `DailySummary`, `AppSettings` |
| `src/lib/datetime.ts` | ユーティリティ | `formatLocalSqlDateTime`, `getLocalDateString`, `getLocalDateRangeForToday`, `formatTimeHHMM`, `formatTimeHHMMSS`, `formatDateMMDD`, `formatDurationJa`, `formatSummaryDurationJa`, `formatCountdown` |
| `src/lib/db/connection.ts` | Repository 基盤 | `getDb()` シングルトン初期化（`sqlite:intervalis.db` 接続、`PRAGMA foreign_keys = ON`、`presets`/`sessions` テーブル作成、`idx_sessions_started_at` 作成、初期プリセット2件シード） |
| `src/lib/db/presetRepository.ts` | Repository | `presets` テーブルの CRUD：`getAllPresets`, `getPresetById`, `createPreset`, `updatePreset`, `deletePreset` |
| `src/lib/db/sessionRepository.ts` | Repository | `sessions` テーブルの CRUD・集計：`createSession`, `getSessionsByDateRange`, `getTodaySessions`, `getRecentSessions`, `getTodaySummary`, `deleteSession` |
| `src/lib/db/index.ts` | Repository バレル | `connection.ts`, `presetRepository.ts`, `sessionRepository.ts` の全公開関数を再エクスポート |
| `src/features/timer/useTimer.ts` | Hook / ドメイン | タイムスタンプ差分カウントダウン、一時停止時間除外の実績計測、手動一時停止と自動一時停止（`pausedByBreakGuard`）の分離、フェーズ境界ID（`phaseSessionId`）、作業中の `+5分延長`（`extendCurrentPhase`・単一連続セッション記録）、自然完了イベント（`lastCompletion`）、フェーズ/サイクル遷移、完了時チャイム＆通知＆SQLite自動保存、途中終了記録 |
| `src/features/timer/usePhaseOverlayController.ts` | Hook / ドメイン | 10秒前予告カウントダウン（音声 `accent`/`tick`・重複再生防止・トースト通知・非奪取小窓・+5分延長）および全画面通知オーバーレイ（自然完了トリガー判定・テスト表示・1.0秒誤クリック防止ガード・自動クローズ安全装置・緊急脱出・全モニター状態同期）の一元制御 |
| `src/features/timer/useBreakGuard.ts` | Hook / ドメイン | イベント駆動の休憩無視検知システム（`break-guard:idle-sample` 購読、Rust 監視コマンド制御、動的間隔切替 `1000ms`/`250ms`、10秒開始猶予＋3秒再猶予、全画面オーバーレイ表示中の一時抑止＆閉鎖後3秒再猶予バトンタッチ、リーキーバケットスコア制、厳格モード自動停止＆ライブカウントダウン付き5秒無操作自動再開、警告モード30秒クールダウン、往復スヌーズトグル） |
| `src/features/timer/useWindowMode.ts` | Hook / ドメイン | Tauri v2 ウィンドウモード切替（通常↔最前面ミニ 290×76px）、最大化状態の解除/復元、フレーム非表示・サイズ/最小サイズ制御、`localStorage` (`intervalis_mini_position_v1`) へのミニ位置記憶とマルチモニター安全範囲検証、起動・リロード時の通常モード安全復旧 |
| `src/features/timer/MiniTimerView.tsx` | UI (ミニモード) | 290×76px フレームレス最前面コンパクトバー（フェーズ色インジケータ、上端 2px 予兆／再開進捗バー、残り10秒予告表示＆作業中 `+5m` 延長ボタン、自動停止中の `停止・再開まで Xs` 表示、休憩中常時操作可能な `Shield`/`ShieldOff` 往復トグル、下端極細プログレスバー、`tabular-nums` 残り時間、再生/一時停止＋`Space` キー、通常モード復帰ボタン、ボタン領域除外ドラッグ移動） |
| `src/features/timer/sound.ts` | ドメイン (音声) | Web Audio API による電子チャイム・休憩警告音・10秒前予告音 3 種（`pre_countdown_notice` / `pre_countdown_tick` / `pre_countdown_final`）およびテストプレビュー（`playPreCountdownPreview`）合成 |
| `src/features/timer/notification.ts` | ドメイン (通知) | `@tauri-apps/plugin-notification` ラッパー（`sendDesktopNotification`, `notifyPhaseComplete`, `notifyBreakGuard`, `notifyPreCountdown`） |
| `src/features/timer/TimerView.tsx` | UI (タイマー) | `PresetBar` 配置、モード切替、サイクルドット、休憩無視検知コントロール、残り10秒予告インジケータ（作業中 `+5分延長` ショートカット付き）、SVG 円形プログレス＆カウントダウン、任意タグ入力、操作ボタン、スペースキー制御、本日の記録ストリップ |
| `src/features/overlay/overlayEvents.ts` | ドメイン (IPC契約) | メインウィンドウとオーバーレイ／予告小窓間で送受信する Tauri イベント名定数とペイロード型定義 |
| `src/features/overlay/PhaseOverlayApp.tsx` | UI (全画面通知幕) | マルチモニター全画面最前面通知オーバーレイ専用軽量 UI（作業終了エメラルド／休憩終了インディゴ配色、現在時刻・次フェーズ時間・プリセット/サイクル表示、テストプレビューバッジ、1.0秒誤クリック防止ガード、1クリック／`Space`/`Enter` 全モニター一括クローズ、自動クローズ残秒表示、緊急脱出 `Ctrl+Shift+Alt+E` / `Esc` 5回連打） |
| `src/features/overlay/PreCountdownToastApp.tsx` | UI (10秒前予告小窓) | プライマリモニター右下（320×104px・フォーカス非奪取）に表示する 10 秒前予告小窓（プログレスバー・残り秒数・次フェーズ名・作業中 `+5分延長` ボタン・`×` 閉じるボタン） |
| `src/features/presets/PresetBar.tsx` | UI (プリセット) | プリセット一覧のワンクリック切替チップ、自動開始/音アイコン、編集ボタン、`+ 新規プリセット` ボタン |
| `src/features/presets/PresetModal.tsx` | UI (モーダル) | プリセットの新規作成・編集・2段階確認付き削除モーダル、入力バリデーション、`Escape` キー閉じる制御 |
| `src/features/history/HistoryView.tsx` | UI (履歴・分析) | `TodaySummaryCards`・Step 3 ウィジェット差し込みスロット・`本日`/`最近の履歴` 切替・`SessionList` の統合画面 |
| `src/features/history/TodaySummaryCards.tsx` | UI (集計カード) | 本日の合計作業時間・完了した作業セッション数・本日の合計休憩時間の3枚カード表示 |
| `src/features/history/SessionList.tsx` | UI (一覧) | セッション行のリスト表示（モードバッジ・プリセット名スナップショット・`#タグ`・時間帯・実績時間・完了/途中終了バッジ・個別削除ボタン・空状態表示） |
| `src/features/settings/settingsStorage.ts` | ドメイン (設定) | `localStorage`（キー `intervalis_settings_v1`）への安全な読み書き：`DEFAULT_SETTINGS`, `loadSettings`, `saveSettings`, `saveLastPresetId` |
| `src/features/settings/SettingsView.tsx` | UI (設定) | サウンド設定（有効/無効・音量・3音色・テスト再生）、Windows トースト通知設定（有効/無効・テスト送信）、休憩無視検知設定（動作モード・検知感度・仕組み詳細解説モーダル起動）、DB/バージョン情報カード |
| `src/features/settings/BreakGuardHelpModal.tsx` | UI (モーダル) | 休憩無視検知のプライバシー保証・32bit 無操作時間計算・3段階アルゴリズム（猶予期間・リーキーバケット漸化式と数値シミュレーション表・自動再開）を解説するスクロール可能なモーダル |

### 3.3 バックエンドソース・設定（`src-tauri/`）

| ファイルパス | 区分 | 責務・内容 |
| --- | --- | --- |
| `src-tauri/Cargo.toml` | Cargo マニフェスト | クレート名 `intervalis` / ライブラリ名 `intervalis_lib`、依存クレート・リリース最適化設定 |
| `src-tauri/build.rs` | ビルドスクリプト | `tauri_build::build()` 実行 |
| `src-tauri/tauri.conf.json` | Tauri 設定 | アプリ名・Identifier・ウィンドウサイズ・ビルドコマンド・バンドルアイコン定義 |
| `src-tauri/capabilities/default.json` | 権限設定 | メインウィンドウ（`"main"`）に付与する Tauri v2 プラグイン権限一覧 |
| `src-tauri/capabilities/overlay.json` | 権限設定 | サブウィンドウ（`"phase-overlay-*"`, `"pre-countdown-toast"`）専用の最小権限設定（イベント送受信のみ・SQLite/通知/ウィンドウ操作不可） |
| `src-tauri/src/main.rs` | Rust バイナリ入口 | リリース時コンソール非表示属性設定、`intervalis_lib::run()` 呼び出し |
| `src-tauri/src/lib.rs` | Rust ライブラリ入口 | `BreakGuardMonitorState` 状態管理、SQL・Notification プラグイン、`on_window_event` によるメイン終了時ゾンビウィンドウ自動破棄・オーバーレイ個別終了時の全モニター整合、および `break_guard`（3件）・`phase_overlay`（4件）コマンド登録 |
| `src-tauri/src/break_guard.rs` | Rust 監視モジュール | `BreakGuardMonitorState`（`Arc<AtomicBool>`・`Arc<AtomicU64>` クランプ `200..=5000ms`・`Condvar` による CPU 0% 待機と即時起床・単一バックグラウンドスレッド）、Win32 `GetLastInputInfo` + `GetTickCount().wrapping_sub` によるアイドル時間算出、`break-guard:idle-sample` イベント配信、3 つの Tauri コマンド実装 |
| `src-tauri/src/phase_overlay.rs` | Rust ウィンドウ管理 | マルチモニター物理座標配置（`visible(false) -> set_position(Physical) -> set_size(Physical) -> show()`）による全画面ボーダレス通知幕（`open_phase_overlays` / `close_phase_overlays`）と、プライマリ作業領域右下へのフォーカス非奪取 10 秒前予告小窓（`open_pre_countdown_toast` / `close_pre_countdown_toast`）、および一括破棄ヘルパー実装（Windows WebView2 デッドロック回避のため全コマンド `async fn`） |
| `src-tauri/icons/*` | アセット | Windows（`.ico` / StoreLogo / SquareLogo）・macOS（`.icns`）・PNG アプリアイコン群 |

---

## 4. Tauri v2 設定・権限一覧

### 4.1 `src-tauri/tauri.conf.json` の設定値

| 設定キー | 設定値 | 意味 |
| --- | --- | --- |
| `productName` | `"Intervalis"` | アプリケーション表示名・インストーラー製品名 |
| `version` | `"0.1.0"` | アプリバージョン |
| `identifier` | `"com.intervalis.app"` | 一意のアプリケーション識別子（Windows の `AppConfig` フォルダ名にも使用） |
| `build.beforeDevCommand` | `"npm run dev"` | `tauri dev` 起動前に Vite 開発サーバーを起動 |
| `build.devUrl` | `"http://localhost:1420"` | 開発時に WebView2 が読み込む URL |
| `build.beforeBuildCommand` | `"npm run build"` | `tauri build` 前に `tsc && vite build` を実行 |
| `build.frontendDist` | `"../dist"` | 本番ビルド時にバンドルするフロントエンド成果物ディレクトリ |
| `app.windows[0].title` | `"Intervalis"` | メインウィンドウのタイトルバー文字列 |
| `app.windows[0].width` / `height` | `980` / `720` | 初期ウィンドウサイズ（px） |
| `app.windows[0].minWidth` / `minHeight` | `780` / `620` | 最小リサイズ可能サイズ（px） |
| `app.windows[0].resizable` | `true` | ウィンドウのリサイズを許可 |
| `app.windows[0].center` | `true` | 起動時に画面中央へ配置 |
| `app.security.csp` | `null` | CSP 制限なし（標準設定） |
| `bundle.active` / `targets` | `true` / `"all"` | バンドル生成有効・対象プラットフォームの全ターゲット |

### 4.2 `src-tauri/src/lib.rs` のプラグイン・状態・コマンド登録
- `.manage(break_guard::BreakGuardMonitorState::new())`: 休憩無視検知の単一バックグラウンド監視スレッドを管理する Tauri State を登録。
- `.plugin(tauri_plugin_sql::Builder::default().build())`: SQLite プラグインを登録（`Cargo.toml` で `features = ["sqlite"]` を有効化）。
- `.plugin(tauri_plugin_notification::init())`: OS ネイティブ通知プラグインを登録。
- `.on_window_event(...)`:
  - `"main"` ウィンドウの `CloseRequested` / `Destroyed` 時に `phase_overlay::destroy_all_subwindows(...)` を呼び出し、通知幕・予告小窓のゾンビウィンドウ残留を防止。
  - `phase-overlay-*` の `CloseRequested`（`Alt+F4` 等）時も全モニターのオーバーレイを一括破棄し、`"main"` へ `phase-overlay:closed` を通知。
- `.invoke_handler(tauri::generate_handler![...])`:
  - `break_guard::get_idle_time_ms`, `break_guard::start_break_guard_monitor`, `break_guard::stop_break_guard_monitor`: 休憩無視検知バックグラウンド監視コマンド（Windows 専用 `GetLastInputInfo` + `GetTickCount().wrapping_sub`、フック不使用）。
  - `phase_overlay::open_phase_overlays(all_monitors, kind, is_test) -> Result<usize, String>`: 既存オーバーレイ破棄後、対象モニターへ異 DPI 安全順序（`visible(false)` → `set_position(Physical)` → `set_size(Physical)` → `show()`）で不透明ボーダレス全画面ウィンドウを生成（`async fn`）。
  - `phase_overlay::close_phase_overlays() -> Result<(), String>`: 全 `phase-overlay-*` を即時破棄し、`"main"` へ `phase-overlay:closed` を通知（`async fn`）。
  - `phase_overlay::open_pre_countdown_toast() -> Result<(), String>`: プライマリモニターの作業領域右下（タスクバー非重複）へ `focused(false)` で 320×104 予告小窓を生成（`async fn`）。
  - `phase_overlay::close_pre_countdown_toast() -> Result<(), String>`: 予告小窓を破棄し、`"main"` へ `pre-countdown:closed` を通知（`async fn`）。

### 4.3 `src-tauri/capabilities/default.json` の権限一覧
対象ウィンドウ: `windows: ["main"]` / 識別子: `"default"`

| 権限識別子 | 対象プラグイン | 許可される操作と利用箇所 |
| --- | --- | --- |
| `core:default` | Tauri Core | ウィンドウ・イベントなど Tauri コアの基本操作（`onMoved` のイベント購読および読み取り系ウィンドウ API を包含） |
| `core:window:allow-set-always-on-top` | Tauri Core Window | `setAlwaysOnTop(true/false)` による最前面固定の切替（`useWindowMode.ts`） |
| `core:window:allow-set-size` | Tauri Core Window | `setSize(LogicalSize)` によるミニサイズ（290×76）および通常サイズ復元（`useWindowMode.ts`） |
| `core:window:allow-set-min-size` | Tauri Core Window | `setMinSize(LogicalSize)` によるミニ最小サイズ変更・通常最小サイズ（780×620）復元（`useWindowMode.ts`） |
| `core:window:allow-set-resizable` | Tauri Core Window | `setResizable(false/true)` によるミニモードのリサイズ禁止・通常復帰（`useWindowMode.ts`） |
| `core:window:allow-set-decorations` | Tauri Core Window | `setDecorations(false/true)` によるタイトルバー非表示・復元（`useWindowMode.ts`） |
| `core:window:allow-start-dragging` | Tauri Core Window | `startDragging()` によるフレームレスミニバーのドラッグ移動（`useWindowMode.ts` / `MiniTimerView.tsx`） |
| `core:window:allow-set-position` | Tauri Core Window | `setPosition(PhysicalPosition)` によるミニ位置・通常位置の安全な復元（`useWindowMode.ts`） |
| `core:window:allow-maximize` | Tauri Core Window | `maximize()` による通常モード復帰時の最大化状態復元（`useWindowMode.ts`） |
| `core:window:allow-unmaximize` | Tauri Core Window | `unmaximize()` によるミニ化前の最大化解除（`useWindowMode.ts`） |
| `core:window:allow-inner-size` | Tauri Core Window | `innerSize()` による通常ウィンドウサイズ一時記憶（明示登録、`core:default` にも包含） |
| `core:window:allow-outer-position` | Tauri Core Window | `outerPosition()` による通常位置記憶・ミニ位置保存（明示登録、`core:default` にも包含） |
| `core:window:allow-is-maximized` | Tauri Core Window | `isMaximized()` による切替前の最大化状態判定（明示登録、`core:default` にも包含） |
| `core:window:allow-is-decorated` | Tauri Core Window | `isDecorated()` による起動・リロード時の通常状態検証（明示登録、`core:default` にも包含） |
| `core:window:allow-is-always-on-top` | Tauri Core Window | `isAlwaysOnTop()` による起動・リロード時の通常状態検証（明示登録、`core:default` にも包含） |
| `core:window:allow-is-resizable` | Tauri Core Window | `isResizable()` による起動・リロード時の通常状態検証（明示登録、`core:default` にも包含） |
| `core:window:allow-scale-factor` | Tauri Core Window | `scaleFactor()` による論理/物理サイズ変換・異DPIモニター補正（明示登録、`core:default` にも包含） |
| `core:window:allow-available-monitors` | Tauri Core Window | `availableMonitors()` によるマルチモニター安全範囲検証（明示登録、`core:default` にも包含） |
| `core:window:allow-current-monitor` | Tauri Core Window | `currentMonitor()` による画面外時のフォールバック配置先決定（明示登録、`core:default` にも包含） |
| `sql:default` | `tauri-plugin-sql` | 基本の読み取り・接続権限バンドル（`load` / `select` / `close` を包含） |
| `sql:allow-load` | `tauri-plugin-sql` | `Database.load("sqlite:intervalis.db")` の実行（`connection.ts`） |
| `sql:allow-select` | `tauri-plugin-sql` | `db.select(...)` による `SELECT` クエリ実行（`connection.ts`, `presetRepository.ts`, `sessionRepository.ts`） |
| `sql:allow-execute` | `tauri-plugin-sql` | `db.execute(...)` による `PRAGMA` / `CREATE TABLE` / `CREATE INDEX` / `INSERT` / `UPDATE` / `DELETE` の実行。**`sql:default` には含まれないため明示追加が必須** |
| `sql:allow-close` | `tauri-plugin-sql` | `db.close()` による接続クローズ許可 |
| `notification:default` | `tauri-plugin-notification` | `isPermissionGranted`・`requestPermission`・`sendNotification` の実行（`notification.ts`） |

### 4.4 `src-tauri/capabilities/overlay.json` の最小権限一覧
対象ウィンドウ: `windows: ["phase-overlay-*", "pre-countdown-toast"]` / 識別子: `"overlay"`  
※ メイン用の `default.json` には追加せず、サブウィンドウへは SQLite・通知・ウィンドウ操作 API を一切付与しない最小権限設計としている。

| 権限識別子 | 対象プラグイン | 許可される操作と利用箇所 |
| --- | --- | --- |
| `core:event:allow-listen` | Tauri Core Event | `phase-overlay:state` / `pre-countdown:state` の購読 |
| `core:event:allow-unlisten` | Tauri Core Event | アンマウント時のイベント購読解除 |
| `core:event:allow-emit` | Tauri Core Event | Tauri イベント配信 |
| `core:event:allow-emit-to` | Tauri Core Event | メインウィンドウへの `ready` / `dismiss` / `extend` 通知 |
| （アプリ定義コマンド） | `lib.rs` `invoke_handler` | `close_phase_overlays` / `close_pre_countdown_toast` の呼び出し |

---

## 5. 今後の拡張方針（実装上の差し込みポイント）

現在の実装では、後続ステップ（Step 2 / Step 3）の機能を既存コードへ破壊的変更を加えずに追加できるよう、以下の拡張ポイントを設計・確保しています。

### 5.1 Step 3: 履歴・分析タブへのグラフ／ウィジェット追加
- **UI 差し込み箇所**: `src/features/history/HistoryView.tsx` の `TodaySummaryCards` とセッション一覧の間に `{/* Step 3 Analytics Widgets Slot (daily/weekly charts, tag breakdown, heatmap) */}` を配置済みです。独立したウィジェットコンポーネント（例: `DailyBarChart.tsx`, `TagBreakdownCard.tsx`, `ActivityHeatmap.tsx`）をそのまま並べて追加できます。
- **DB クエリ拡張箇所**: `src/lib/db/sessionRepository.ts` に既存の `getSessionsByDateRange(startLocal, endLocal)` と `sessions(started_at)` のインデックス `idx_sessions_started_at` が用意されています。日別/週別集計・タグ別集計・継続ヒートマップ用のクエリ関数を `sessionRepository.ts` に追加し、`src/lib/db/index.ts` から再エクスポートするだけで各ウィジェットから独立呼び出しできます。
- **予約済みデータカラム**: `sessions` テーブルには `category_tag`（タイマー画面から既に任意入力・保存可能）と `memo`（現在空文字 `""` を保存、将来的に振り返りメモ入力 UI を追加可能）を確保済みです。

### 5.2 Step 2: 最前面ミニモード・休憩無視検知（実装済み）・システムトレイ常駐（今後）
- **最前面ミニモード（実装済み）**: `src/features/timer/useWindowMode.ts` と `src/features/timer/MiniTimerView.tsx` により、最前面ミニモード（Always on Top / 290×76px / フレームレスドラッグ / マルチモニター安全位置復元 / `Ctrl+Shift+M`）を実装済み。`useTimer` を `App.tsx` ルートに維持したまま表示コンポーネントのみを切り替える構成としている。
- **休憩無視検知システム（実装済み・Rust バックグラウンド監視化）**: `src-tauri/src/break_guard.rs` の単一バックグラウンド監視スレッドと `src/features/timer/useBreakGuard.ts` のイベント購読により、将来のシステムトレイ常駐（ウィンドウ非表示）時でも WebView2 の `setInterval` 間引きに影響されない安定した監視基盤を確立済み。通常 `1000ms` / 厳格自動停止中 `250ms` の動的ポーリング、予兆ゲージ、ライブカウントダウン、往復スヌーズトグル、設定画面の詳細解説モーダルを提供する。
- **システムトレイ常駐（今後の拡張予定）**: システムトレイ常駐を追加する場合は、`src-tauri/Cargo.toml` の `tauri` 依存に `tray-icon` feature を追加し、`src-tauri/src/lib.rs` の `tauri::Builder` に `.setup(|app| { ... })` を追加してトレイアイコン・メニューを登録する。
- **休憩無視検知の今後の拡張バックログ**:
  - オンライン会議・画面共有中のおやすみスイッチ
  - 排他フルスクリーン（ゲーム等）対応
  - アプリ別ホワイトリスト

### 5.3 将来のスキーマ変更（マイグレーション）
- 現在は `src/lib/db/connection.ts` にて `CREATE TABLE IF NOT EXISTS` による起動時自動初期化を行っています。
- 将来カラム追加や制約変更を行う場合は、`connection.ts` 内で `PRAGMA user_version` を参照するバージョン管理マイグレーションへ拡張するか、`src-tauri/src/lib.rs` の `tauri_plugin_sql::Builder::default().add_migrations("sqlite:intervalis.db", migrations)` へ移行する設計が可能です。

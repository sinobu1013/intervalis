# Intervalis 最小仕様書

## 1. コンセプト
勉強・アプリ開発向けのWindows用インターバルタイマー。
「迷わずすぐ開始できるプリセット管理」「確実な終了通知」「将来の可視化を見据えた自動記録」を軽量なデスクトップアプリで実現する。

## 2. 技術スタック
- **Framework**: Tauri v2 (Rust + TypeScript)
- **Frontend**: React, TypeScript, Vite, Tailwind CSS, lucide-react
- **Database**: SQLite (`@tauri-apps/plugin-sql`)
- **Notification**: Windows Toast (`@tauri-apps/plugin-notification`) + Web Audio API（チャイム音）

## 3. ディレクトリ構成（機能単位で分離し拡張しやすくする）
src/
├── features/
│   ├── timer/        # カウントダウン制御、タイマー画面、通知・音再生
│   ├── presets/      # プリセットの作成・編集・削除・ワンクリック選択UI
│   ├── history/      # 実行履歴リスト（Step 3でグラフ等のウィジェットを追加する領域）
│   └── settings/     # アプリ共通設定（音量・自動開始など）
├── lib/
│   └── db/           # SQLite接続、マイグレーション、CRUD関数（Repository層）
├── types/            # Preset, Session などの共通型定義
└── App.tsx           # タブ切り替え（タイマー / 履歴・分析 / 設定）

## 4. データベーススキーマ（SQLite: `sqlite:intervalis.db`）

### `presets` テーブル（タイマー設定の保存）
CREATE TABLE IF NOT EXISTS presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  work_minutes INTEGER NOT NULL DEFAULT 25,
  break_minutes INTEGER NOT NULL DEFAULT 5,
  long_break_minutes INTEGER NOT NULL DEFAULT 15,
  cycles INTEGER NOT NULL DEFAULT 4,
  auto_start INTEGER NOT NULL DEFAULT 0, -- 0: 手動, 1: 自動で次フェーズ開始
  sound_enabled INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

### `sessions` テーブル（作業・休憩の実行ログ）
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  preset_id INTEGER,
  preset_name_snapshot TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('work', 'break', 'long_break')),
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  planned_seconds INTEGER NOT NULL,
  actual_seconds INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('completed', 'aborted')),
  category_tag TEXT DEFAULT '', -- 将来のタグ別集計用（Step 1では任意入力または空文字）
  memo TEXT DEFAULT '',         -- 将来の振り返りメモ用
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (preset_id) REFERENCES presets(id) ON DELETE SET NULL
);

※初回起動時にデフォルトプリセットを2件自動投入する：
1. 「ポモドーロ標準」（25分作業 / 5分休憩 / 4セット）
2. 「開発集中」（50分作業 / 10分休憩 / 3セット）

## 5. Step 1（MVP）実装要件
1. **正確なカウントダウン**
   - `setInterval` の減算ではなく、`targetEndTimestamp - Date.now()` の差分で残り時間を算出する（バックグラウンドでのズレ防止）。
   - 開始 / 一時停止 / 再開 / リセット / 次フェーズへスキップの操作が可能。
2. **使いやすいプリセットUI**
   - タイマー画面上部でプリセットをワンクリック切り替え可能。
   - プリセットの新規作成・編集・削除モーダル（またはドロワー）を用意し、SQLiteに永続化する。
   - 前回選択していたプリセットを次回起動時にも復元する。
3. **確実な通知**
   - フェーズ終了時に Windows トースト通知を送信する。
   - 同時に Web Audio API で柔らかい電子チャイム音を鳴らす（外部音声ファイル不要で動作させる）。
4. **自動記録と簡易履歴**
   - 作業/休憩が完了（または途中で終了確定）したら `sessions` テーブルへ自動保存する。
   - 履歴タブ（または画面下部）に「今日の合計作業時間」と「本日のセッション一覧」を表示する。

## 6. 今後の拡張予定・バックログ
- Step 2:
  - 最前面ミニウィンドウ（Always on Top）— 実装済み
  - 休憩無視検知システム（Win32 `GetLastInputInfo` によるアイドル時間判定・誤検知防止アルゴリズム・厳格／警告モード）— 実装済み
  - システムトレイ常駐（未実装）
- Step 3: 履歴タブへのウィジェット追加（日別/週別グラフ、タグ別割合、継続ヒートマップ）
- 休憩無視検知の今後の拡張バックログ:
  - オンライン会議・画面共有中のおやすみスイッチ
  - 排他フルスクリーン（ゲーム等）対応
  - アプリ別ホワイトリスト
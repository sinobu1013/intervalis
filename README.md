# Intervalis

**v0.1.0 (Step 1 MVP)** | **Windows デスクトップアプリ** | **Tauri v2 + React + TypeScript + SQLite**

勉強やアプリ開発の集中サイクルを管理するための、軽量な Windows 向けインターバルタイマーです。  
「迷わずすぐ開始できるプリセット管理」「バックグラウンドでもズレないカウントダウン」「確実な終了通知」「将来の可視化を見据えた自動記録」を 1 つのデスクトップアプリで実現します。

![Intervalis タイマー画面](./docs/images/timer.png)

---

## 主な機能

- **ワンクリック切替・SQLite 永続化プリセット管理**
  - 作業時間・短休憩・長休憩・長休憩までのセット数・次フェーズ自動開始・終了チャイム音 ON/OFF をプリセットとして SQLite に保存できます。
  - 初回起動時に **「ポモドーロ標準」（25/5/15分・4セット）** と **「開発集中」（50/10/20分・3セット）** を自動登録し、前回選択したプリセットを次回起動時に自動で復元します。
- **バックグラウンドでもズレない正確なカウントダウン**
  - `targetEndTimestamp - Date.now()` のタイムスタンプ差分で残り時間を算出するため、ウィンドウ最小化や他アプリでの作業中でも計測がズレません。
  - 開始 / 一時停止（一時停止中の時間は実績から除外）/ 再開 / リセット / 次フェーズスキップ / 途中終了して記録に対応しています。
  - タイマー状態はアプリルートで保持されるため、実行中にタブを切り替えてもカウントダウンは継続します。
  - キーボードショートカットに対応しています（`Space`: 開始・一時停止・再開 / `Escape`: プリセットモーダルを閉じる）。
- **確実な終了通知（Web Audio API + Windows トースト通知）**
  - 外部音声ファイル不要の Web Audio API 電子チャイム音（`ソフト` / `クリア` / `ジェントル` の 3 音色・音量調整・テスト再生対応）を搭載しています。
  - `@tauri-apps/plugin-notification` による Windows ネイティブトースト通知（ON/OFF・テスト送信対応）でフェーズ終了を確実に知らせます。
- **自動記録と履歴・集計表示**
  - フェーズ完了時および「途中終了して記録」実行時に、実績時間・プリセット名スナップショット・任意カテゴリタグを SQLite へ自動保存します。
  - 本日の合計作業時間・完了した作業セッション数・合計休憩時間のサマリーカードと、`本日` / `最近の履歴`（直近最大 50 件）の一覧閲覧・個別削除に対応しています。

---

## 画面イメージ

| 履歴・分析タブ | プリセット作成・編集モーダル | 設定タブ |
| :---: | :---: | :---: |
| ![履歴・分析タブ](./docs/images/history.png) | ![プリセット作成・編集モーダル](./docs/images/preset_modal.png) | ![設定タブ](./docs/images/settings.png) |

---

## 技術スタック

| カテゴリ | 技術・パッケージ |
| --- | --- |
| デスクトップフレームワーク | Tauri v2（Rust `edition = 2024`） |
| フロントエンド | React 19 / TypeScript 6 / Vite 8 / Tailwind CSS v4 / lucide-react |
| データベース | SQLite（`@tauri-apps/plugin-sql` / `tauri-plugin-sql` `sqlite` feature） |
| 通知・サウンド | Windows トースト通知（`@tauri-apps/plugin-notification`） / Web Audio API |
| パッケージング | NSIS（Windows 向け日本語インストーラー、`currentUser` モード） |

---

## 開発環境のセットアップ & 起動方法

### 前提条件

- **Windows 10 / 11**（Microsoft Edge WebView2 ランタイム — Windows 11 には標準搭載）
- **Node.js / npm**
- **Rust ツールチェーン**（`src-tauri/Cargo.toml` で `edition = 2024` を使用しているため **Rust 1.85 以上** 推奨）および **Visual Studio C++ Build Tools**

### クローン・開発起動

```bash
git clone https://github.com/sinobu1013/intervalis.git
cd intervalis
npm install
npm run tauri dev
```

> **注意**: `npm run dev` を実行してブラウザから `http://localhost:1420` を直接開いた場合、Tauri の SQLite プラグインが動作せずデータベース接続エラーになります。動作確認は必ず `npm run tauri dev` からデスクトップアプリとして起動してください。

### コマンド一覧

| コマンド | 用途 |
| --- | --- |
| `npm run tauri dev` | 開発モードでデスクトップアプリを起動（Vite ポート `1420` + Tauri） |
| `npm run build` | TypeScript 型チェック（`tsc`）とフロントエンドの本番ビルド（`vite build`） |
| `npm run tauri build` | 本番バイナリと Windows 向け NSIS インストーラーを生成（`src-tauri/target/release/bundle/nsis/` 配下に出力） |
| `npm run dev` | Vite 開発サーバー単体の起動 |
| `npm run preview` | ビルド済みフロントエンドの Vite プレビュー起動 |
| `npm run docs:screenshots` | ヘッドレスブラウザ＋インメモリモックで `docs/images/` の最新 UI スクリーンショットを自動撮影（OS 録画権限・実 DB 不要） |
| `npm run docs:pdf` | `docs/` 配下のドキュメントから閲覧用 PDF 2 本を兄弟フォルダ `../intervalis-pdf` へ出力（`-- --only=user` / `-- --only=design` で片方のみ再生成可） |
| `npm run docs:all` | スクリーンショット自動撮影（`docs:screenshots`）と閲覧用 PDF 生成（`docs:pdf`）を一括実行 |

### 推奨 IDE セットアップ

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)（`.vscode/extensions.json` に推奨拡張機能として登録済み）

---

## ディレクトリ構成

```text
intervalis/
├── docs/                           # 仕様書・ユーザーガイド・設計書・スクリーンショット
│   ├── SPEC.md                     # 最小仕様書
│   ├── USER_GUIDE.md               # 使用説明書（ユーザーガイド）
│   ├── design/                     # アーキテクチャ / データ / 画面 / 動作設計書
│   └── images/                     # 画面スクリーンショット
├── src/                            # フロントエンド（React + TypeScript）
│   ├── features/
│   │   ├── timer/                  # カウントダウン制御、タイマー画面、通知・Web Audio 再生
│   │   ├── presets/                # プリセットバー、作成・編集・削除モーダル
│   │   ├── history/                # 本日集計カード、セッション一覧、履歴・分析画面
│   │   └── settings/               # 音量・音色・通知設定、localStorage 永続化
│   ├── lib/
│   │   ├── db/                     # SQLite 接続初期化・シード、Preset/Session Repository
│   │   └── datetime.ts             # ローカル日時・経過時間フォーマットユーティリティ
│   ├── types/                      # 共通型定義
│   └── App.tsx                     # タブ切り替え・タイマー状態のルート管理
└── src-tauri/                      # Tauri v2 バックエンド（Rust）
    ├── capabilities/default.json   # SQL / Notification プラグイン権限設定
    ├── src/                        # Rust エントリポイント・プラグイン登録
    └── tauri.conf.json             # ウィンドウ・バンドル（NSIS）設定
```

---

## データ保存先

| データ種別 | 保存方式 | 保存場所 / キー |
| --- | --- | --- |
| プリセット一覧・セッション実行履歴 | SQLite（`sqlite:intervalis.db`） | `%APPDATA%\com.intervalis.app\intervalis.db` |
| アプリ設定（音量・音色・通知 ON/OFF・前回選択プリセット ID） | WebView2 `localStorage` | `intervalis_settings_v1` |

---

## ドキュメント

詳細な操作方法や内部設計については、`docs/` 配下の各ドキュメントを参照してください。

- [ユーザーガイド（使用説明書）](./docs/USER_GUIDE.md)
- [最小仕様書](./docs/SPEC.md)
- [01. システム構成・アーキテクチャ設計書](./docs/design/01_architecture.md)
- [02. データ設計・型/モジュール構造書](./docs/design/02_data_and_class.md)
- [03. 画面遷移・画面仕様書](./docs/design/03_screen_spec.md)
- [04. 動作仕様・シーケンス設計書](./docs/design/04_behavior_sequence.md)

---

## ロードマップ

- **Step 1 (MVP / `v0.1.0` — 実装済み)**: プリセット管理、タイムスタンプ差分カウントダウン、Web Audio チャイム & Windows トースト通知、SQLite 自動記録、本日の集計・履歴一覧、Windows 向け NSIS インストーラー設定
- **Step 2 (予定)**: システムトレイ常駐、最前面ミニウィンドウ（Always on Top）
- **Step 3 (予定)**: 履歴・分析タブへの可視化ウィジェット追加（日別/週別グラフ、タグ別割合、継続ヒートマップ）、振り返りメモ UI

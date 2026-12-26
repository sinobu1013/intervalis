//! マルチモニター対応・全画面最前面オーバーレイ（通知幕）および 10 秒前予告小窓の管理モジュール。
//!
//! ## 設計意図
//! - **ボーダレス全画面（非排他・非透過）**:
//!   `fullscreen(true)` による排他フルスクリーン切替の画面暗転・ちらつきや、
//!   OS レベル透過（`transparent(true)`）による描画不具合を避け、目に優しいダーク基調の
//!   不透明ボーダレスウィンドウを各モニターの物理座標・物理サイズへ正確に敷き詰める。
//! - **DPI 拡大率差への対応**:
//!   Windows の異 DPI マルチモニター環境（例: 100% + 150%）では、ウィンドウ生成直後に
//!   別モニターへ移動すると `WM_DPICHANGED` でサイズが再計算され座標ズレが起きやすい。
//!   これを防ぐため、必ず `visible(false)` で生成し、`set_position(Position::Physical)` →
//!   `set_size(Size::Physical)` → 念のための座標再適用 → `show()` の順序で配置する。
//! - **非同期コマンド化の理由（Windows WebView2 デッドロック防止）**:
//!   Tauri v2 の同期コマンドはメインスレッド上で実行されるため、その中で
//!   `WebviewWindowBuilder::build()` を呼ぶと Windows の WebView2 初期化メッセージ循環が
//!   デッドロックする。ウィンドウ生成・破棄コマンドはすべて `async fn` として
//!   ワーカーランタイム上で実行する。
//! - **フォーカス非奪取の 10 秒前予告小窓**:
//!   作業中のエディタやブラウザから入力フォーカスを絶対に奪わないよう、プライマリモニターの
//!   作業領域（タスクバーを除く右下）へ `focused(false)` かつ `visible(true)` で直接生成し、
//!   Windows の `SW_SHOWNOACTIVATE` 相当の振る舞いで表示する。

use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Position, Size, WebviewUrl, WebviewWindowBuilder};

/// 全画面通知オーバーレイのウィンドウラベル接頭辞（`phase-overlay-0`, `phase-overlay-1`, ...）。
pub const PHASE_OVERLAY_LABEL_PREFIX: &str = "phase-overlay-";

/// 10 秒前予告小窓のウィンドウラベル。
pub const PRE_COUNTDOWN_TOAST_LABEL: &str = "pre-countdown-toast";

/// 全画面通知オーバーレイが破棄されたことをメインウィンドウへ伝える Tauri イベント名。
pub const PHASE_OVERLAY_CLOSED_EVENT: &str = "phase-overlay:closed";

/// 10 秒前予告小窓が破棄されたことをメインウィンドウへ伝える Tauri イベント名。
pub const PRE_COUNTDOWN_TOAST_CLOSED_EVENT: &str = "pre-countdown:closed";

/// 10 秒前予告小窓の論理幅（px）。
const TOAST_LOGICAL_WIDTH: f64 = 320.0;

/// 10 秒前予告小窓の論理高さ（px）。
const TOAST_LOGICAL_HEIGHT: f64 = 104.0;

/// プライマリモニター作業領域右下からの余白（論理 px）。タスクバーと干渉しない位置へ配置する。
const TOAST_MARGIN_LOGICAL: f64 = 16.0;

/// ラベルが全画面通知オーバーレイ（`phase-overlay-*`）に該当するか判定する。
pub fn is_phase_overlay_label(label: &str) -> bool {
    label.starts_with(PHASE_OVERLAY_LABEL_PREFIX)
}

/// 稼働中の全画面通知オーバーレイ（`phase-overlay-*`）をすべて確実に破棄し、破棄件数を返す。
///
/// `close()` は `CloseRequested` イベントを経由するため WebView 応答遅延の影響を受ける可能性がある。
/// フェイルセーフ（1 クリック一括終了・自動クローズ・緊急脱出・ゾンビ防止）を最優先し、
/// `destroy()` で即時破棄する（万一失敗した場合のみ `close()` にフォールバック）。
pub fn destroy_all_phase_overlays(app: &AppHandle) -> usize {
    let targets: Vec<_> = app
        .webview_windows()
        .into_iter()
        .filter(|(label, _)| is_phase_overlay_label(label))
        .collect();

    let count = targets.len();
    for (_label, window) in targets {
        if window.destroy().is_err() {
            let _ = window.close();
        }
    }
    count
}

/// 稼働中の 10 秒前予告小窓（`pre-countdown-toast`）を破棄する。
pub fn destroy_pre_countdown_toast(app: &AppHandle) -> bool {
    if let Some(window) = app.get_webview_window(PRE_COUNTDOWN_TOAST_LABEL) {
        if window.destroy().is_err() {
            let _ = window.close();
        }
        return true;
    }
    false
}

/// メインウィンドウ終了時に開いているすべてのサブウィンドウ（オーバーレイ・予告小窓）を自動破棄する。
/// これにより、メイン終了後に通知幕や小窓だけが画面に残るゾンビウィンドウ現象を防止する。
pub fn destroy_all_subwindows(app: &AppHandle) {
    let _ = destroy_all_phase_overlays(app);
    let _ = destroy_pre_countdown_toast(app);
}

/// `destroy()` 直後に同一ラベル（`phase-overlay-0` 等）を再利用する際、
/// OS イベントループ上の破棄完了が間に合わず `WindowLabelAlreadyExists` になる競合を防ぐため、
/// 該当ラベルが解放されるまで最大 300ms だけ待機する。
fn wait_until_labels_released<F>(app: &AppHandle, matcher: F)
where
    F: Fn(&str) -> bool,
{
    for _ in 0..30 {
        let still_exists = app.webview_windows().keys().any(|label| matcher(label));
        if !still_exists {
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
}

/// マルチモニター対応の全画面最前面オーバーレイを開く。
///
/// - `all_monitors == true`: 接続中の全モニターへ展開（空の場合はプライマリへフォールバック）
/// - `all_monitors == false`: プライマリモニターのみへ展開
/// - `kind`: `"work_ended"` または `"break_ended"` のみ許可（不正値は拒否）
/// - `is_test`: 設定画面からのテストプレビュー表示フラグ
#[tauri::command]
pub async fn open_phase_overlays(
    app: AppHandle,
    all_monitors: bool,
    kind: String,
    is_test: bool,
) -> Result<usize, String> {
    if kind != "work_ended" && kind != "break_ended" {
        return Err(format!("Invalid phase overlay kind: {kind}"));
    }

    // 既存の通知幕が残っていれば先にすべて破棄し、多重生成を防止する
    let destroyed = destroy_all_phase_overlays(&app);
    if destroyed > 0 {
        wait_until_labels_released(&app, is_phase_overlay_label);
    }

    let primary_monitor = app
        .primary_monitor()
        .map_err(|e| format!("Failed to query primary monitor: {e}"))?;

    let target_monitors = if all_monitors {
        let mut list = app
            .available_monitors()
            .map_err(|e| format!("Failed to enumerate monitors: {e}"))?;
        if list.is_empty() {
            if let Some(primary) = primary_monitor.clone() {
                list.push(primary);
            }
        }
        list
    } else {
        match primary_monitor.clone() {
            Some(primary) => vec![primary],
            None => app
                .available_monitors()
                .map_err(|e| format!("Failed to enumerate monitors: {e}"))?
                .into_iter()
                .take(1)
                .collect(),
        }
    };

    if target_monitors.is_empty() {
        return Err("No monitors detected".to_string());
    }

    // プライマリモニターと一致するオーバーレイにのみ初期キーボードフォーカスを付与し、
    // 1 秒ガード解除後の Space / Enter や緊急脱出キー（Esc 5 回連打等）を即座に受け付けられるようにする。
    let primary_idx = primary_monitor
        .as_ref()
        .and_then(|pm| {
            target_monitors
                .iter()
                .position(|m| m.position() == pm.position() && m.size() == pm.size())
        })
        .unwrap_or(0);

    let test_flag = if is_test { 1 } else { 0 };
    let mut created_count = 0usize;

    for (index, monitor) in target_monitors.into_iter().enumerate() {
        let label = format!("{PHASE_OVERLAY_LABEL_PREFIX}{index}");
        let url = format!(
            "index.html?view=phase-overlay&monitor={index}&kind={kind}&test={test_flag}"
        );
        let pos = *monitor.position();
        let size = *monitor.size();

        let build_result = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url.into()))
            .title("Intervalis 通知")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .shadow(false)
            .visible(false)
            .focused(index == primary_idx)
            .build();

        let window = match build_result {
            Ok(win) => win,
            Err(err) => {
                // 複数モニターのうち途中で失敗した場合、半端に残ったウィンドウを全破棄してロールバックする
                let _ = destroy_all_phase_overlays(&app);
                return Err(format!("Failed to create overlay window {label}: {err}"));
            }
        };

        // 異 DPI マルチモニター環境で座標・サイズズレを防ぐため、必ず
        // visible(false) 生成 -> 物理座標設定 -> 物理サイズ設定 -> 座標再適用 -> show() の順で配置する。
        if let Err(err) = window
            .set_position(Position::Physical(pos))
            .and_then(|()| window.set_size(Size::Physical(size)))
            .and_then(|()| {
                let _ = window.set_position(Position::Physical(pos));
                window.show()
            })
        {
            let _ = destroy_all_phase_overlays(&app);
            return Err(format!("Failed to position/show overlay window {label}: {err}"));
        }

        if index == primary_idx {
            let _ = window.set_focus();
        }

        created_count += 1;
    }

    Ok(created_count)
}

/// 稼働中の全モニターの通知オーバーレイを一括で確実に破棄する唯一の終了口。
///
/// 1 クリック終了・自動クローズ・緊急脱出のいずれから呼ばれても、
/// 全破棄後にメインウィンドウへ `phase-overlay:closed` を通知し、Break Guard 抑止状態を確実に解除する。
#[tauri::command]
pub async fn close_phase_overlays(app: AppHandle) -> Result<(), String> {
    let _ = destroy_all_phase_overlays(&app);
    let _ = app.emit_to("main", PHASE_OVERLAY_CLOSED_EVENT, ());
    Ok(())
}

/// 10 秒前予告小窓をプライマリモニターの作業領域右下（タスクバー非重複）に
/// フォーカスを奪わず表示する。
#[tauri::command]
pub async fn open_pre_countdown_toast(app: AppHandle) -> Result<(), String> {
    // すでに表示中なら多重生成を避け、そのまま利用する
    if app.get_webview_window(PRE_COUNTDOWN_TOAST_LABEL).is_some() {
        return Ok(());
    }

    let monitor = match app
        .primary_monitor()
        .map_err(|e| format!("Failed to query primary monitor: {e}"))?
    {
        Some(primary) => primary,
        None => app
            .available_monitors()
            .map_err(|e| format!("Failed to enumerate monitors: {e}"))?
            .into_iter()
            .next()
            .ok_or_else(|| "No monitors detected".to_string())?,
    };

    // プライマリモニターの作業領域（タスクバー除外）から右下座標を論理 px へ変換する。
    // `focused(false)` + `visible(true)` で直接生成することで、Windows 上で SW_SHOWNOACTIVATE 相当となり
    // 作業中アプリのキーボード／マウスフォーカスを奪わない。
    let scale = monitor.scale_factor().max(0.5);
    let wa = monitor.work_area();
    let wa_left = wa.position.x as f64 / scale;
    let wa_top = wa.position.y as f64 / scale;
    let wa_width = wa.size.width as f64 / scale;
    let wa_height = wa.size.height as f64 / scale;

    let x_logical = (wa_left + wa_width - TOAST_LOGICAL_WIDTH - TOAST_MARGIN_LOGICAL).max(wa_left);
    let y_logical = (wa_top + wa_height - TOAST_LOGICAL_HEIGHT - TOAST_MARGIN_LOGICAL).max(wa_top);

    WebviewWindowBuilder::new(
        &app,
        PRE_COUNTDOWN_TOAST_LABEL,
        WebviewUrl::App("index.html?view=pre-countdown-toast".into()),
    )
    .title("Intervalis まもなく終了")
    .inner_size(TOAST_LOGICAL_WIDTH, TOAST_LOGICAL_HEIGHT)
    .position(x_logical, y_logical)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .focused(false)
    .visible(true)
    .build()
    .map_err(|e| format!("Failed to create pre-countdown toast window: {e}"))?;

    Ok(())
}

/// 10 秒前予告小窓を破棄し、メインウィンドウへクローズ完了を通知する。
#[tauri::command]
pub async fn close_pre_countdown_toast(app: AppHandle) -> Result<(), String> {
    let _ = destroy_pre_countdown_toast(&app);
    let _ = app.emit_to("main", PRE_COUNTDOWN_TOAST_CLOSED_EVENT, ());
    Ok(())
}

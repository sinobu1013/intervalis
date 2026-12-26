mod break_guard;
mod phase_overlay;

use tauri::{Emitter, Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 休憩無視検知の単一バックグラウンド監視スレッド状態をアプリ全体で共有管理する
        .manage(break_guard::BreakGuardMonitorState::new())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        // ゾンビウィンドウ防止およびオーバーレイ個別クローズ（Alt+F4 等）時の全モニター整合
        .on_window_event(|window, event| {
            let label = window.label();
            match event {
                WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                    // メインウィンドウが閉じられたら、開いている通知幕・予告小窓をすべて自動破棄する
                    if label == "main" {
                        phase_overlay::destroy_all_subwindows(window.app_handle());
                    } else if matches!(event, WindowEvent::CloseRequested { .. })
                        && phase_overlay::is_phase_overlay_label(label)
                    {
                        // いずれかのオーバーレイが OS 操作（Alt+F4 等）で閉じられた場合も
                        // 全モニターのオーバーレイを一括破棄し、メイン側（Break Guard 連携含む）へ同期通知する
                        let app = window.app_handle();
                        let _ = phase_overlay::destroy_all_phase_overlays(app);
                        let _ = app.emit_to("main", phase_overlay::PHASE_OVERLAY_CLOSED_EVENT, ());
                    } else if matches!(event, WindowEvent::CloseRequested { .. })
                        && label == phase_overlay::PRE_COUNTDOWN_TOAST_LABEL
                    {
                        let _ = window.app_handle().emit_to(
                            "main",
                            phase_overlay::PRE_COUNTDOWN_TOAST_CLOSED_EVENT,
                            (),
                        );
                    }
                }
                _ => {}
            }
        })
        // Tauri v2 の generate_handler! は定義モジュールの隠しシンボルを参照するため、
        // 必ず `モジュール名::コマンド名` の修飾パスで登録する。
        .invoke_handler(tauri::generate_handler![
            break_guard::get_idle_time_ms,
            break_guard::start_break_guard_monitor,
            break_guard::stop_break_guard_monitor,
            phase_overlay::open_phase_overlays,
            phase_overlay::close_phase_overlays,
            phase_overlay::open_pre_countdown_toast,
            phase_overlay::close_pre_countdown_toast
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

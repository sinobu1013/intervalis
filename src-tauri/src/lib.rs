mod break_guard;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 休憩無視検知の単一バックグラウンド監視スレッド状態をアプリ全体で共有管理する
        .manage(break_guard::BreakGuardMonitorState::new())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        // Tauri v2 の generate_handler! は定義モジュールの隠しシンボルを参照するため、
        // 必ず `break_guard::コマンド名` のモジュール修飾パスで登録する。
        .invoke_handler(tauri::generate_handler![
            break_guard::get_idle_time_ms,
            break_guard::start_break_guard_monitor,
            break_guard::stop_break_guard_monitor
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

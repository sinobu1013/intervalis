//! 休憩無視検知システム（PC操作ガード）用の Rust バックグラウンド監視モジュール。
//!
//! ## なぜ Rust 側に監視ループを移管しているのか
//! WebView2 の `window.setInterval` はウィンドウ最小化や将来のシステムトレイ常駐
//! （ウィンドウ非表示）時に OS・Chromium によって発火間隔が間引かれる（スロットリング）。
//! OS の入力アイドル時間取得を Rust 側の独立したバックグラウンドスレッドへ移管することで、
//! ウィンドウの表示状態に左右されない安定したサンプリングと、監視不要時の CPU 消費ゼロ待機
//! （`Condvar::wait`）を両立している。
//!
//! ## プライバシーおよびセキュリティ設計
//! - キーボードフック（`SetWindowsHookEx` 等）は一切使用しない。
//! - 押下されたキー内容・ウィンドウタイトル・アプリ名・画面情報は一切取得・保存しない。
//! - Windows 標準 API `GetLastInputInfo` で「最後の入力から経過したミリ秒数」のみを参照し、
//!   メモリ上でフロントエンドへイベント配信する（完全オフライン）。

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

/// フロントエンドへアイドル時間サンプルを配信する Tauri イベント名。
pub const BREAK_GUARD_IDLE_SAMPLE_EVENT: &str = "break-guard:idle-sample";

/// ポーリング間隔の下限（ms）。
/// 異常値（例: 0ms や極端に短い値）によるビジーループと IPC 飽和を防ぐために 200ms で下限クランプする。
pub const MIN_POLL_INTERVAL_MS: u64 = 200;

/// ポーリング間隔の上限（ms）。
/// 長すぎる待機で監視が反応しなくなるのを防ぐため 5000ms で上限クランプする。
pub const MAX_POLL_INTERVAL_MS: u64 = 5000;

/// 初期ポーリング間隔（ms）。通常の休憩監視中と同じ 1000ms を既定値とする。
pub const DEFAULT_POLL_INTERVAL_MS: u64 = 1000;

/// `break-guard:idle-sample` イベントでフロントエンドへ配信するペイロード。
///
/// JSON キー名は `idle_ms` / `sampled_at_ms`（snake_case）のままシリアライズし、
/// フロントエンド側 `BreakGuardIdleSample` 型と 1 対 1 で対応させる。
#[derive(Debug, Clone, Serialize)]
pub struct BreakGuardIdleSample {
    /// 最後のマウス／キーボード入力からの経過時間（ミリ秒）。
    pub idle_ms: u64,
    /// サンプル取得時点の UNIX タイムスタンプ（ミリ秒）。
    pub sampled_at_ms: u64,
}

/// 外部から渡されたポーリング間隔を安全な範囲 `[200ms, 5000ms]` へクランプする。
fn clamp_poll_interval_ms(interval_ms: u64) -> u64 {
    interval_ms.clamp(MIN_POLL_INTERVAL_MS, MAX_POLL_INTERVAL_MS)
}

/// 現在の UNIX 時刻をミリ秒で返す。
/// システム時計が UNIX_EPOCH より前に巻き戻っている異常環境でもパニックさせず `0` にフォールバックする。
fn current_unix_timestamp_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis().min(u64::MAX as u128) as u64)
        .unwrap_or(0)
}

/// OS の最終入力時刻から現在までの無操作時間（ミリ秒）を取得する。
///
/// ## 呼び出し順序とオーバーフロー対策の設計意図
/// 1. 必ず `GetLastInputInfo` を先に呼び、その直後に `GetTickCount` を呼ぶ。
///    逆順で呼ぶと 2 つの API の合間にユーザー入力が発生した際 `dwTime > now` となり、
///    符号なし 32bit 減算がラップアラウンドして約 49.7 日（`u32::MAX` 付近）の誤値を返す恐れがある。
/// 2. `GetTickCount()` は 32bit 符号なしミリ秒カウンタであり、約 49.71 日（`2^32 ms`）で `0` へ一周する。
///    `now.wrapping_sub(last_input.dwTime)` による合同算術 `(T_now - T_last) mod 2^32` を使うことで、
///    PC 長期稼働によるカウンタ一周をまたいでも正確な経過ミリ秒を算出できる。
pub fn read_os_idle_time_ms() -> Result<u64, String> {
    #[cfg(target_os = "windows")]
    {
        use std::mem::size_of;
        use windows_sys::Win32::System::SystemInformation::GetTickCount;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

        let mut last_input = LASTINPUTINFO {
            cbSize: size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };

        // 必ず GetLastInputInfo -> GetTickCount の順序を守り、now >= dwTime を保証する
        let ok = unsafe { GetLastInputInfo(&mut last_input) };
        if ok == 0 {
            return Err("GetLastInputInfo failed".to_string());
        }

        let now = unsafe { GetTickCount() };
        Ok(now.wrapping_sub(last_input.dwTime) as u64)
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("Idle time detection is only supported on Windows".to_string())
    }
}

/// Tauri の `State` で管理する休憩無視検知バックグラウンド監視の状態。
///
/// ## スレッド安全性と重複起動防止の設計
/// - `worker_started: AtomicBool` を `compare_exchange(false, true, ...)` で原子的に遷移させ、
///   複数回・並行の `start_break_guard_monitor` 呼び出しでもバックグラウンドスレッドが
///   必ず 1 本しか起動されないことを保証する。
/// - `running` / `interval_ms` の更新と `wakeup_condvar.notify_one()` の通知を
///   `wakeup_lock`（世代番号付き `Mutex<u64>`）配下で行うことで、ワーカースレッド側の
///   「状態チェック → `wait` 突入」の隙間に通知が失われる Lost Wakeup を構造的に防いでいる。
pub struct BreakGuardMonitorState {
    /// 監視ループが稼働中かどうか（`false` の間は `Condvar::wait` で CPU 0% 待機）。
    running: Arc<AtomicBool>,
    /// 現在のポーリング間隔（ミリ秒、`[200, 5000]` にクランプ済み）。
    interval_ms: Arc<AtomicU64>,
    /// 単一ワーカースレッドを起動済みかどうか。
    worker_started: AtomicBool,
    /// `Drop` 時にワーカースレッドへ終了を指示するシャットダウンフラグ。
    shutdown: Arc<AtomicBool>,
    /// `Condvar` と組になる世代番号付きミューテックス（Lost Wakeup 防止用）。
    wakeup_lock: Arc<Mutex<u64>>,
    /// 停止中スリープおよび間隔変更時の即時起床用条件変数。
    wakeup_condvar: Arc<Condvar>,
}

impl Default for BreakGuardMonitorState {
    fn default() -> Self {
        Self::new()
    }
}

impl BreakGuardMonitorState {
    /// 初期状態（監視 OFF・既定間隔 1000ms・スレッド未起動）で生成する。
    pub fn new() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            interval_ms: Arc::new(AtomicU64::new(DEFAULT_POLL_INTERVAL_MS)),
            worker_started: AtomicBool::new(false),
            shutdown: Arc::new(AtomicBool::new(false)),
            wakeup_lock: Arc::new(Mutex::new(0)),
            wakeup_condvar: Arc::new(Condvar::new()),
        }
    }

    /// 監視を開始する。既に稼働中の場合はポーリング間隔を即時更新する。
    ///
    /// 同じ間隔のまま重複して `start` が呼ばれた場合は無駄な起床と余剰サンプリングを避けるため
    /// `notify_one()` をスキップする。
    pub fn start(&self, app_handle: AppHandle, interval_ms: u64) -> Result<(), String> {
        let clamped = clamp_poll_interval_ms(interval_ms);

        {
            let mut generation = self
                .wakeup_lock
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let was_running = self.running.load(Ordering::Acquire);
            let prev_interval = self.interval_ms.load(Ordering::Acquire);

            self.interval_ms.store(clamped, Ordering::Release);
            self.running.store(true, Ordering::Release);

            if !was_running || prev_interval != clamped {
                *generation = generation.wrapping_add(1);
                self.wakeup_condvar.notify_one();
            }
        }

        self.ensure_worker_started(app_handle)
    }

    /// 監視を停止し、ワーカースレッドを CPU 消費ゼロの待機状態へ遷移させる。
    pub fn stop(&self) {
        let mut generation = self
            .wakeup_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.running.store(false, Ordering::Release);
        *generation = generation.wrapping_add(1);
        self.wakeup_condvar.notify_one();
    }

    /// 単一のバックグラウンド監視スレッドを遅延起動する。
    ///
    /// `breakGuardMode === "off"` のまま使うユーザーにはスレッド自体を生成せず、
    /// 初めて監視が必要になったタイミングで 1 本だけ起動する。
    fn ensure_worker_started(&self, app_handle: AppHandle) -> Result<(), String> {
        if self
            .worker_started
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Ok(());
        }

        let running = Arc::clone(&self.running);
        let interval_ms = Arc::clone(&self.interval_ms);
        let shutdown = Arc::clone(&self.shutdown);
        let wakeup_lock = Arc::clone(&self.wakeup_lock);
        let wakeup_condvar = Arc::clone(&self.wakeup_condvar);

        let spawn_result = thread::Builder::new()
            .name("break-guard-monitor".to_string())
            .spawn(move || {
                // 直前のサンプル基準時刻。
                // 停止→再開時は None に戻すことで、開始直後の初回サンプルを 1 インターバル後に揃え、
                // 250ms <-> 1000ms の動的切替時は基準時刻を維持して
                // 「短縮時は即応・延長時は二重バースト防止」を実現する。
                let mut last_sample_at: Option<Instant> = None;

                loop {
                    {
                        let mut guard = wakeup_lock
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());

                        // 監視 OFF の間は Condvar::wait で OS レベルのスリープに入る（CPU 消費 0%）
                        while !running.load(Ordering::Acquire) {
                            if shutdown.load(Ordering::Acquire) {
                                return;
                            }
                            last_sample_at = None;
                            guard = wakeup_condvar
                                .wait(guard)
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                        }

                        if shutdown.load(Ordering::Acquire) {
                            return;
                        }

                        let anchor = *last_sample_at.get_or_insert_with(Instant::now);
                        let target_interval = Duration::from_millis(clamp_poll_interval_ms(
                            interval_ms.load(Ordering::Acquire),
                        ));
                        let elapsed = anchor.elapsed();

                        if elapsed < target_interval {
                            let wait_duration = target_interval - elapsed;
                            let (next_guard, _timeout_result) = wakeup_condvar
                                .wait_timeout(guard, wait_duration)
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                            drop(next_guard);
                            // タイムアウト・間隔変更・停止・スプリアスウェイクアップのいずれであっても
                            // ループ先頭で最新状態を再評価することで、常に競合なく即応する。
                            continue;
                        }
                    }

                    // ロック解放後に再度状態を確認してから計測・配信する
                    if !running.load(Ordering::Acquire) || shutdown.load(Ordering::Acquire) {
                        continue;
                    }

                    last_sample_at = Some(Instant::now());

                    match read_os_idle_time_ms() {
                        Ok(idle_ms) => {
                            let payload = BreakGuardIdleSample {
                                idle_ms,
                                sampled_at_ms: current_unix_timestamp_ms(),
                            };
                            // ウィンドウ破棄直後などの一時的な emit 失敗は無視し、監視スレッドを落とさない
                            let _ = app_handle.emit(BREAK_GUARD_IDLE_SAMPLE_EVENT, payload);
                        }
                        Err(_) => {
                            // 非 Windows 環境や一時的な Win32 API エラー時は誤検知を起こさないよう配信をスキップ
                        }
                    }
                }
            });

        if let Err(err) = spawn_result {
            // スレッド生成に失敗した場合は再試行できるよう起動済みフラグを戻す
            self.worker_started.store(false, Ordering::Release);
            return Err(format!("Failed to spawn break guard monitor thread: {err}"));
        }

        Ok(())
    }
}

impl Drop for BreakGuardMonitorState {
    fn drop(&mut self) {
        let mut generation = self
            .wakeup_lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.running.store(false, Ordering::Release);
        self.shutdown.store(true, Ordering::Release);
        *generation = generation.wrapping_add(1);
        self.wakeup_condvar.notify_all();
    }
}

/// 既存の単発アイドル時間取得コマンド（互換性維持のため残置）。
#[tauri::command]
pub fn get_idle_time_ms() -> Result<u64, String> {
    read_os_idle_time_ms()
}

/// バックグラウンド監視を開始、または既に稼働中ならポーリング間隔を即時更新する。
///
/// Tauri v2 の既定引数マッピングにより、フロントエンドからは
/// `invoke("start_break_guard_monitor", { intervalMs })`（camelCase）で呼び出す。
#[tauri::command]
pub fn start_break_guard_monitor(
    app: AppHandle,
    state: State<'_, BreakGuardMonitorState>,
    interval_ms: u64,
) -> Result<(), String> {
    state.start(app, interval_ms)
}

/// バックグラウンド監視を停止する（作業中・待機中・手動停止中・スヌーズ中・OFF 時に呼ばれる）。
#[tauri::command]
pub fn stop_break_guard_monitor(state: State<'_, BreakGuardMonitorState>) {
    state.stop();
}

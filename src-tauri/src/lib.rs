#[tauri::command]
fn get_idle_time_ms() -> Result<u64, String> {
    #[cfg(target_os = "windows")]
    {
        use std::mem::size_of;
        use windows_sys::Win32::System::SystemInformation::GetTickCount;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            GetLastInputInfo, LASTINPUTINFO,
        };

        let mut last_input = LASTINPUTINFO {
            cbSize: size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };

        // Call GetLastInputInfo before GetTickCount so `now` is never behind `dwTime`.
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![get_idle_time_ms])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

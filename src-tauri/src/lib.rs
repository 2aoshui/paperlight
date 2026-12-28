#[cfg(windows)]
fn set_taskbar_icon(window: &tauri::WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::utils::platform::WINDOWS_APP_ICON_RESOURCE_ID;
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::{LPARAM, WPARAM},
            System::LibraryLoader::GetModuleHandleW,
            UI::WindowsAndMessaging::{
                LoadImageW, SendMessageW, ICON_BIG, IMAGE_ICON, LR_DEFAULTSIZE, LR_SHARED,
                WM_SETICON,
            },
        },
    };

    let hwnd = window.hwnd()?;
    // Tao sets ICON_SMALL. Supply ICON_BIG from the same multi-size EXE resource.
    // SAFETY: setup runs on the window thread. The numeric ID is a MAKEINTRESOURCE
    // value and Windows keeps the shared icon alive for the lifetime of the process.
    unsafe {
        let icon = LoadImageW(
            Some(GetModuleHandleW(PCWSTR::null())?.into()),
            PCWSTR(WINDOWS_APP_ICON_RESOURCE_ID as usize as *const u16),
            IMAGE_ICON,
            0,
            0,
            LR_DEFAULTSIZE | LR_SHARED,
        )?;
        SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(ICON_BIG as usize)),
            Some(LPARAM(icon.0 as isize)),
        );
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(windows)]
    let builder = builder.setup(|app| {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            if let Err(error) = set_taskbar_icon(&window) {
                eprintln!("Failed to load the taskbar icon: {error}");
            }
        }
        Ok(())
    });

    builder
        .run(tauri::generate_context!())
        .expect("error while running Paperlight");
}

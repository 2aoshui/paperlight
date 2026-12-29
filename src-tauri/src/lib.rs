use std::{path::PathBuf, sync::Mutex};

// Finder may send an Opened event before the webview has restored its tabs.
// Keep paths until the frontend is ready, including arguments from Explorer.
struct PendingFiles(Mutex<Vec<PathBuf>>);

#[tauri::command]
fn take_open_files(files: tauri::State<'_, PendingFiles>) -> Vec<PathBuf> {
    std::mem::take(&mut *files.0.lock().unwrap())
}

#[cfg(windows)]
fn set_taskbar_icon(window: &tauri::WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::utils::platform::WINDOWS_APP_ICON_RESOURCE_ID;
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::{HINSTANCE, LPARAM, WPARAM},
            System::LibraryLoader::GetModuleHandleW,
            UI::WindowsAndMessaging::{
                GetSystemMetrics, LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON,
                LR_DEFAULTSIZE, LR_SHARED, SM_CXICON, SM_CXSMICON, SM_CYICON, SM_CYSMICON,
                WM_SETICON,
            },
        },
    };

    let hwnd = window.hwnd()?;
    let resource = PCWSTR(WINDOWS_APP_ICON_RESOURCE_ID as usize as *const u16);
    // Supply both ICON_BIG and ICON_SMALL from the multi-size EXE icon resource
    // so the taskbar button, Alt+Tab switcher, and hover preview header stay in sync.
    // SAFETY: setup runs on the window thread. The numeric ID is a MAKEINTRESOURCE
    // value and LR_SHARED keeps the loaded icons alive for the process lifetime.
    unsafe {
        let module: HINSTANCE = GetModuleHandleW(PCWSTR::null())?.into();

        let big_w = GetSystemMetrics(SM_CXICON);
        let big_h = GetSystemMetrics(SM_CYICON);
        let big_flags = if big_w > 0 && big_h > 0 {
            LR_SHARED
        } else {
            LR_DEFAULTSIZE | LR_SHARED
        };
        let big_icon = LoadImageW(Some(module), resource, IMAGE_ICON, big_w, big_h, big_flags)?;
        SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(ICON_BIG as usize)),
            Some(LPARAM(big_icon.0 as isize)),
        );

        let small_w = GetSystemMetrics(SM_CXSMICON);
        let small_h = GetSystemMetrics(SM_CYSMICON);
        let small_flags = if small_w > 0 && small_h > 0 {
            LR_SHARED
        } else {
            LR_DEFAULTSIZE | LR_SHARED
        };
        let small_icon = LoadImageW(
            Some(module),
            resource,
            IMAGE_ICON,
            small_w,
            small_h,
            small_flags,
        )?;
        SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(ICON_SMALL as usize)),
            Some(LPARAM(small_icon.0 as isize)),
        );
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let paths = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .filter(|path| path.is_file())
        .collect();
    let builder = tauri::Builder::default()
        .manage(PendingFiles(Mutex::new(paths)))
        .invoke_handler(tauri::generate_handler![take_open_files])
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
        .build(tauri::generate_context!())
        .expect("error while building Paperlight")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                use tauri::{Emitter, Manager};
                let files = _app.state::<PendingFiles>();
                let paths = urls
                    .into_iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .filter(|path| path.is_file());
                files.0.lock().unwrap().extend(paths);
                let _ = _app.emit("open-files", ());
            }
        });
}

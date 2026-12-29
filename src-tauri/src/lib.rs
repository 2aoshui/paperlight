use std::{
    collections::{HashMap, HashSet},
    ffi::OsString,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const MAIN_WINDOW_LABEL: &str = "main";
const DEFAULT_WINDOW_TITLE: &str = "Paperlight 轻笺";
const MIN_WINDOW_WIDTH: f64 = 760.0;
const MIN_WINDOW_HEIGHT: f64 = 540.0;
const DETACHED_WINDOW_MAX_WIDTH: f64 = 1120.0;
const DETACHED_WINDOW_MAX_HEIGHT: f64 = 760.0;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransferDocPayload {
    id: String,
    name: String,
    path: Option<String>,
    extension: String,
    format: String,
    text_content: Option<String>,
    binary_base64: Option<String>,
    editor_state: Option<serde_json::Value>,
    is_dirty: bool,
    is_sample: Option<bool>,
    last_modified: u64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingTransfer {
    doc: TransferDocPayload,
    insert_index: Option<usize>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TabDragHoverEvent {
    active: bool,
    source_label: Option<String>,
    doc_name: Option<String>,
    doc_badge: Option<String>,
    rel_x: Option<f64>,
    rel_y: Option<f64>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct TabHoverTarget {
    label: String,
    rel_x: f64,
    rel_y: f64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WindowSummary {
    label: String,
    active_doc_name: Option<String>,
    doc_count: usize,
}

#[derive(Debug, Default)]
struct WindowManagerState {
    // Finder / Explorer may send open-file paths before a webview restores its tabs.
    // Queue paths per target window label so multi-window setups never duplicate opens.
    pending_files: HashMap<String, Vec<PathBuf>>,
    pending_transfers: HashMap<String, Vec<PendingTransfer>>,
    focus_order: Vec<String>,
    primary_window: Option<String>,
    next_window_id: u64,
    last_hover_target: Option<String>,
    window_meta: HashMap<String, (Option<String>, usize)>,
}

impl WindowManagerState {
    fn with_initial_files(paths: Vec<PathBuf>) -> Self {
        let mut pending_files = HashMap::new();
        if !paths.is_empty() {
            pending_files.insert(MAIN_WINDOW_LABEL.to_string(), paths);
        }
        Self {
            pending_files,
            pending_transfers: HashMap::new(),
            focus_order: vec![MAIN_WINDOW_LABEL.to_string()],
            primary_window: Some(MAIN_WINDOW_LABEL.to_string()),
            next_window_id: 1,
            last_hover_target: None,
            window_meta: HashMap::new(),
        }
    }

    fn mark_focused(&mut self, label: &str) {
        self.focus_order.retain(|item| item != label);
        self.focus_order.push(label.to_string());
    }

    fn pick_target_window(&self, existing_labels: &HashSet<String>) -> Option<String> {
        for label in self.focus_order.iter().rev() {
            if existing_labels.contains(label) {
                return Some(label.clone());
            }
        }
        if let Some(primary) = &self.primary_window {
            if existing_labels.contains(primary) {
                return Some(primary.clone());
            }
        }
        if existing_labels.contains(MAIN_WINDOW_LABEL) {
            return Some(MAIN_WINDOW_LABEL.to_string());
        }
        existing_labels.iter().next().cloned()
    }

    fn on_window_destroyed(&mut self, label: &str) -> Option<String> {
        self.focus_order.retain(|item| item != label);
        self.pending_files.remove(label);
        self.pending_transfers.remove(label);
        self.window_meta.remove(label);
        if self.last_hover_target.as_deref() == Some(label) {
            self.last_hover_target = None;
        }
        if self.primary_window.as_deref() == Some(label) {
            let promoted = self.focus_order.last().cloned();
            self.primary_window = promoted.clone();
            return promoted;
        }
        None
    }

    fn allocate_detached_label(&mut self) -> String {
        let id = self.next_window_id;
        self.next_window_id += 1;
        format!("win-{id}")
    }
}

struct WindowState(Mutex<WindowManagerState>);

fn extract_file_paths<I>(args: I, cwd: Option<&Path>) -> Vec<PathBuf>
where
    I: IntoIterator<Item = OsString>,
{
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for raw in args.into_iter().skip(1) {
        let candidate = raw
            .to_str()
            .filter(|text| text.starts_with("file://"))
            .and_then(|url| tauri::Url::parse(url).ok())
            .and_then(|parsed| parsed.to_file_path().ok())
            .unwrap_or_else(|| {
                let path = PathBuf::from(&raw);
                if path.is_relative() {
                    if let Some(base) = cwd {
                        return base.join(path);
                    }
                }
                path
            });

        if candidate.is_file() && seen.insert(candidate.clone()) {
            result.push(candidate);
        }
    }
    result
}

fn point_in_rect(px: f64, py: f64, rx: f64, ry: f64, rw: f64, rh: f64) -> bool {
    px >= rx && px <= rx + rw && py >= ry && py <= ry + rh
}

fn compute_detached_window_rect(
    cursor_logical: Option<(f64, f64)>,
    monitor_origin: (f64, f64),
    monitor_size: (f64, f64),
    fallback_origin: Option<(f64, f64)>,
) -> (f64, f64, f64, f64) {
    let (mx, my) = monitor_origin;
    let (mw, mh) = monitor_size;

    let width = if mw > MIN_WINDOW_WIDTH {
        (mw - 80.0).clamp(MIN_WINDOW_WIDTH, DETACHED_WINDOW_MAX_WIDTH)
    } else {
        mw.max(MIN_WINDOW_WIDTH)
    };
    let height = if mh > MIN_WINDOW_HEIGHT {
        (mh - 80.0).clamp(MIN_WINDOW_HEIGHT, DETACHED_WINDOW_MAX_HEIGHT)
    } else {
        mh.max(MIN_WINDOW_HEIGHT)
    };

    let (raw_x, raw_y) = if let Some((cx, cy)) = cursor_logical {
        (cx - 160.0, cy - 42.0)
    } else if let Some((fx, fy)) = fallback_origin {
        (fx + 36.0, fy + 36.0)
    } else {
        (mx + (mw - width) / 2.0, my + (mh - height) / 2.0)
    };

    let max_x = (mx + mw - width).max(mx);
    let max_y = (my + mh - height).max(my);
    let x = raw_x.clamp(mx, max_x);
    let y = raw_y.clamp(my, max_y);

    (x, y, width, height)
}

#[cfg(windows)]
fn set_taskbar_icon(window: &WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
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

fn focus_window(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn clear_hover_highlight(app: &AppHandle, state: &mut WindowManagerState) {
    if let Some(prev) = state.last_hover_target.take() {
        let _ = app.emit_to(
            &prev,
            "tab-drag-hover",
            TabDragHoverEvent {
                active: false,
                source_label: None,
                doc_name: None,
                doc_badge: None,
                rel_x: None,
                rel_y: None,
            },
        );
    }
}

fn spawn_primary_window(app: &AppHandle) -> Result<WebviewWindow, tauri::Error> {
    let window = WebviewWindowBuilder::new(
        app,
        MAIN_WINDOW_LABEL,
        WebviewUrl::App("index.html".into()),
    )
    .title(DEFAULT_WINDOW_TITLE)
    .inner_size(1280.0, 840.0)
    .min_inner_size(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
    .resizable(true)
    .decorations(false)
    .shadow(true)
    .center()
    .focused(true)
    .build()?;

    #[cfg(windows)]
    if let Err(error) = set_taskbar_icon(&window) {
        eprintln!("Failed to load the taskbar icon: {error}");
    }

    Ok(window)
}

fn route_open_files(app: &AppHandle, paths: Vec<PathBuf>) {
    let windows = app.webview_windows();
    let existing_labels: HashSet<String> = windows.keys().cloned().collect();
    let target_label = {
        let state = app.state::<WindowState>();
        let guard = state.0.lock().unwrap();
        guard.pick_target_window(&existing_labels)
    };

    if let Some(label) = target_label {
        if !paths.is_empty() {
            let state = app.state::<WindowState>();
            let mut guard = state.0.lock().unwrap();
            guard
                .pending_files
                .entry(label.clone())
                .or_default()
                .extend(paths);
        }
        if let Some(window) = windows.get(&label) {
            focus_window(window);
        }
        let _ = app.emit_to(&label, "open-files", ());
    } else {
        {
            let state = app.state::<WindowState>();
            let mut guard = state.0.lock().unwrap();
            guard.primary_window = Some(MAIN_WINDOW_LABEL.to_string());
            guard.mark_focused(MAIN_WINDOW_LABEL);
            if !paths.is_empty() {
                guard
                    .pending_files
                    .entry(MAIN_WINDOW_LABEL.to_string())
                    .or_default()
                    .extend(paths);
            }
        }
        if let Err(error) = spawn_primary_window(app) {
            eprintln!("Failed to recreate primary window: {error}");
        }
    }
}

#[tauri::command]
fn take_open_files(window: WebviewWindow, state: tauri::State<'_, WindowState>) -> Vec<PathBuf> {
    let mut guard = state.0.lock().unwrap();
    guard.pending_files.remove(window.label()).unwrap_or_default()
}

#[tauri::command]
fn take_transferred_docs(
    window: WebviewWindow,
    state: tauri::State<'_, WindowState>,
) -> Vec<PendingTransfer> {
    let mut guard = state.0.lock().unwrap();
    guard
        .pending_transfers
        .remove(window.label())
        .unwrap_or_default()
}

#[tauri::command]
fn is_primary_window(window: WebviewWindow, state: tauri::State<'_, WindowState>) -> bool {
    let guard = state.0.lock().unwrap();
    guard.primary_window.as_deref() == Some(window.label())
}

#[tauri::command]
fn update_window_meta(
    window: WebviewWindow,
    state: tauri::State<'_, WindowState>,
    active_doc_name: Option<String>,
    doc_count: usize,
) {
    let mut guard = state.0.lock().unwrap();
    guard
        .window_meta
        .insert(window.label().to_string(), (active_doc_name, doc_count));
}

#[tauri::command]
fn list_other_windows(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, WindowState>,
) -> Vec<WindowSummary> {
    let current = window.label().to_string();
    let windows = app.webview_windows();
    let guard = state.0.lock().unwrap();
    let mut ordered: Vec<String> = guard
        .focus_order
        .iter()
        .rev()
        .filter(|label| *label != &current && windows.contains_key(*label))
        .cloned()
        .collect();
    for label in windows.keys() {
        if label != &current && !ordered.contains(label) {
            ordered.push(label.clone());
        }
    }
    ordered
        .into_iter()
        .map(|label| {
            let (active_doc_name, doc_count) = guard
                .window_meta
                .get(&label)
                .cloned()
                .unwrap_or((None, 0));
            WindowSummary {
                label,
                active_doc_name,
                doc_count,
            }
        })
        .collect()
}

#[tauri::command]
fn update_tab_drag_hover(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, WindowState>,
    doc_name: String,
    doc_badge: String,
) -> Option<TabHoverTarget> {
    let cursor = app.cursor_position().ok()?;
    let source_label = window.label().to_string();

    // If the cursor is still inside the source window's own outer rectangle,
    // the source window is in front and occludes any window underneath it.
    if let (Ok(src_pos), Ok(src_size)) = (window.outer_position(), window.outer_size()) {
        if point_in_rect(
            cursor.x,
            cursor.y,
            src_pos.x as f64,
            src_pos.y as f64,
            src_size.width as f64,
            src_size.height as f64,
        ) {
            let mut guard = state.0.lock().unwrap();
            clear_hover_highlight(&app, &mut guard);
            return None;
        }
    }

    let windows = app.webview_windows();
    let candidate_labels: Vec<String> = {
        let guard = state.0.lock().unwrap();
        let mut labels: Vec<String> = guard
            .focus_order
            .iter()
            .rev()
            .filter(|label| *label != &source_label && windows.contains_key(*label))
            .cloned()
            .collect();
        for label in windows.keys() {
            if label != &source_label && !labels.contains(label) {
                labels.push(label.clone());
            }
        }
        labels
    };

    let mut matched: Option<TabHoverTarget> = None;
    for label in candidate_labels {
        let Some(candidate) = windows.get(&label) else {
            continue;
        };
        if !candidate.is_visible().unwrap_or(false) || candidate.is_minimized().unwrap_or(false) {
            continue;
        }
        let (Ok(pos), Ok(size)) = (candidate.outer_position(), candidate.outer_size()) else {
            continue;
        };
        if point_in_rect(
            cursor.x,
            cursor.y,
            pos.x as f64,
            pos.y as f64,
            size.width as f64,
            size.height as f64,
        ) {
            let scale = candidate.scale_factor().unwrap_or(1.0).max(0.5);
            matched = Some(TabHoverTarget {
                label,
                rel_x: (cursor.x - pos.x as f64) / scale,
                rel_y: (cursor.y - pos.y as f64) / scale,
            });
            break;
        }
    }

    let mut guard = state.0.lock().unwrap();
    match &matched {
        Some(target) => {
            if guard.last_hover_target.as_deref() != Some(target.label.as_str()) {
                clear_hover_highlight(&app, &mut guard);
                guard.last_hover_target = Some(target.label.clone());
            }
            let _ = app.emit_to(
                &target.label,
                "tab-drag-hover",
                TabDragHoverEvent {
                    active: true,
                    source_label: Some(source_label),
                    doc_name: Some(doc_name),
                    doc_badge: Some(doc_badge),
                    rel_x: Some(target.rel_x),
                    rel_y: Some(target.rel_y),
                },
            );
        }
        None => {
            clear_hover_highlight(&app, &mut guard);
        }
    }

    matched
}

#[tauri::command]
fn clear_tab_drag_hover(app: AppHandle, state: tauri::State<'_, WindowState>) {
    let mut guard = state.0.lock().unwrap();
    clear_hover_highlight(&app, &mut guard);
}

#[tauri::command]
fn transfer_tab_to_window(
    app: AppHandle,
    state: tauri::State<'_, WindowState>,
    target_label: String,
    doc: TransferDocPayload,
    insert_index: Option<usize>,
) -> Result<bool, String> {
    let Some(target) = app.get_webview_window(&target_label) else {
        let mut guard = state.0.lock().unwrap();
        clear_hover_highlight(&app, &mut guard);
        return Ok(false);
    };

    {
        let mut guard = state.0.lock().unwrap();
        clear_hover_highlight(&app, &mut guard);
        guard
            .pending_transfers
            .entry(target_label.clone())
            .or_default()
            .push(PendingTransfer { doc, insert_index });
    }

    focus_window(&target);
    let _ = app.emit_to(&target_label, "pending-transfers-updated", ());
    Ok(true)
}

// WebView2 window creation needs the Windows event loop to keep pumping messages.
// Synchronous IPC handlers block it until the new window is already built.
#[tauri::command]
async fn detach_tab_to_new_window(
    app: AppHandle,
    window: WebviewWindow,
    state: tauri::State<'_, WindowState>,
    doc: TransferDocPayload,
    drop_at_cursor: bool,
) -> Result<String, String> {
    let label = {
        let mut guard = state.0.lock().unwrap();
        clear_hover_highlight(&app, &mut guard);
        let next_label = guard.allocate_detached_label();
        guard
            .pending_transfers
            .entry(next_label.clone())
            .or_default()
            .push(PendingTransfer {
                doc,
                insert_index: None,
            });
        guard.mark_focused(&next_label);
        next_label
    };

    let cursor_phys = if drop_at_cursor {
        app.cursor_position().ok()
    } else {
        None
    };

    let monitors = window.available_monitors().unwrap_or_default();
    let matched_monitor = cursor_phys
        .and_then(|c| {
            monitors.iter().find(|m| {
                let p = m.position();
                let s = m.size();
                point_in_rect(
                    c.x,
                    c.y,
                    p.x as f64,
                    p.y as f64,
                    s.width as f64,
                    s.height as f64,
                )
            })
        })
        .cloned()
        .or_else(|| window.current_monitor().ok().flatten());

    let (mon_origin, mon_size, scale) = if let Some(m) = matched_monitor {
        let sf = m.scale_factor().max(0.5);
        let wa = m.work_area();
        (
            (wa.position.x as f64 / sf, wa.position.y as f64 / sf),
            (wa.size.width as f64 / sf, wa.size.height as f64 / sf),
            sf,
        )
    } else {
        ((0.0, 0.0), (1440.0, 900.0), 1.0)
    };

    let cursor_logical = cursor_phys.map(|c| (c.x / scale, c.y / scale));
    let fallback_origin = if !window.is_maximized().unwrap_or(false) {
        window
            .outer_position()
            .ok()
            .map(|p| (p.x as f64 / scale, p.y as f64 / scale))
    } else {
        None
    };

    let (x, y, width, height) =
        compute_detached_window_rect(cursor_logical, mon_origin, mon_size, fallback_origin);

    let builder = WebviewWindowBuilder::new(
        &app,
        &label,
        WebviewUrl::App("index.html?detached=1".into()),
    )
    .title(DEFAULT_WINDOW_TITLE)
    .inner_size(width, height)
    .min_inner_size(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
    .position(x, y)
    .resizable(true)
    .decorations(false)
    .shadow(true)
    .focused(true);

    let new_window = match builder.build() {
        Ok(win) => win,
        Err(err) => {
            let mut guard = state.0.lock().unwrap();
            guard.pending_transfers.remove(&label);
            guard.focus_order.retain(|item| item != &label);
            return Err(err.to_string());
        }
    };

    #[cfg(windows)]
    if let Err(error) = set_taskbar_icon(&new_window) {
        eprintln!("Failed to load the taskbar icon for detached window: {error}");
    }

    let _ = new_window.set_focus();
    Ok(label)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cwd = std::env::current_dir().ok();
    let initial_paths = extract_file_paths(std::env::args_os(), cwd.as_deref());

    let builder = tauri::Builder::default();

    // Register single-instance FIRST so secondary desktop launches hand off their
    // CLI file paths to the running process and exit immediately.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        let cwd_path = if cwd.is_empty() {
            None
        } else {
            Some(PathBuf::from(cwd))
        };
        let os_args = args.into_iter().map(OsString::from);
        let paths = extract_file_paths(os_args, cwd_path.as_deref());
        route_open_files(app, paths);
    }));

    let builder = builder
        .manage(WindowState(Mutex::new(WindowManagerState::with_initial_files(
            initial_paths,
        ))))
        .invoke_handler(tauri::generate_handler![
            take_open_files,
            take_transferred_docs,
            is_primary_window,
            update_window_meta,
            list_other_windows,
            update_tab_drag_hover,
            clear_tab_drag_hover,
            transfer_tab_to_window,
            detach_tab_to_new_window,
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(true) => {
                let state = window.state::<WindowState>();
                let mut guard = state.0.lock().unwrap();
                guard.mark_focused(window.label());
            }
            WindowEvent::Destroyed => {
                let promoted = {
                    let state = window.state::<WindowState>();
                    let mut guard = state.0.lock().unwrap();
                    guard.on_window_destroyed(window.label())
                };
                if let Some(new_primary) = promoted {
                    let _ = window
                        .app_handle()
                        .emit_to(&new_primary, "window-primary-changed", true);
                }
            }
            _ => {}
        });

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(windows)]
    let builder = builder.setup(|app| {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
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
                let paths: Vec<PathBuf> = urls
                    .into_iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .filter(|path| path.is_file())
                    .collect();
                route_open_files(_app, paths);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn extract_file_paths_resolves_relative_and_deduplicates() {
        let dir = std::env::temp_dir().join(format!("paperlight_test_{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file_a = dir.join("note.md");
        let file_b = dir.join("spec.sql");
        fs::write(&file_a, "# hello").unwrap();
        fs::write(&file_b, "SELECT 1;").unwrap();

        let args = vec![
            OsString::from("paperlight"),
            OsString::from("--flag"),
            OsString::from("note.md"),
            file_a.clone().into_os_string(),
            file_b.clone().into_os_string(),
            OsString::from("does-not-exist.md"),
        ];

        let extracted = extract_file_paths(args, Some(&dir));
        assert_eq!(extracted, vec![file_a.clone(), file_b.clone()]);

        let _ = fs::remove_file(&file_a);
        let _ = fs::remove_file(&file_b);
        let _ = fs::remove_dir(&dir);
    }

    #[test]
    fn window_manager_picks_most_recently_focused_and_promotes_primary() {
        let mut mgr = WindowManagerState::with_initial_files(vec![]);
        let w1 = mgr.allocate_detached_label();
        assert_eq!(w1, "win-1");
        mgr.mark_focused(&w1);

        let existing: HashSet<String> = ["main".to_string(), w1.clone()].into_iter().collect();
        assert_eq!(mgr.pick_target_window(&existing), Some(w1.clone()));

        let promoted = mgr.on_window_destroyed("main");
        assert_eq!(promoted, Some(w1.clone()));
        assert_eq!(mgr.primary_window.as_deref(), Some("win-1"));
    }

    #[test]
    fn detached_window_rect_clamps_to_monitor_work_area() {
        let (x, y, w, h) = compute_detached_window_rect(
            Some((1890.0, 1050.0)),
            (0.0, 0.0),
            (1920.0, 1080.0),
            None,
        );
        assert_eq!(w, 1120.0);
        assert_eq!(h, 760.0);
        assert!(x >= 0.0 && x + w <= 1920.0);
        assert!(y >= 0.0 && y + h <= 1080.0);
    }
}

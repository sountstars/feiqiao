mod core;
mod fetch;
mod sysproxy;

use std::fs;
use std::path::PathBuf;

use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

use crate::core::Core;

/// 记录「系统代理被我们设成了哪个端口」。程序异常退出后下次启动据此还原,避免用户断网
fn proxy_marker(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(core::work_dir(app)?.join("system-proxy-port"))
}

fn restore_proxy(app: &AppHandle) {
    let Ok(marker) = proxy_marker(app) else { return };
    let Some(port) = fs::read_to_string(&marker).ok().and_then(|s| s.trim().parse::<u16>().ok()) else {
        return;
    };
    if sysproxy::disable(port).is_ok() {
        let _ = fs::remove_file(marker);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Paths {
    rules_dir: String,
}

#[tauri::command]
fn app_paths(app: AppHandle) -> Result<Paths, String> {
    let dir = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("resources")
        .join("rules");
    Ok(Paths { rules_dir: dir.to_string_lossy().into_owned() })
}

#[tauri::command]
async fn fetch_subscription(url: String, via_proxy: Option<u16>) -> Result<fetch::Fetched, String> {
    tauri::async_runtime::spawn_blocking(move || fetch::fetch(url.trim(), via_proxy))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn core_start(app: AppHandle, config: String) -> Result<(), String> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || core::start(&handle, &handle.state::<Core>(), &config))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn core_stop(core: State<Core>) {
    core.stop();
}

#[tauri::command]
fn core_running(core: State<Core>) -> bool {
    core.running()
}

#[tauri::command]
fn core_logs(core: State<Core>) -> Vec<String> {
    core::logs(&core)
}

#[tauri::command]
async fn proxy_enable(app: AppHandle, port: u16) -> Result<(), String> {
    let marker = proxy_marker(&app)?;
    fs::write(&marker, port.to_string()).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || sysproxy::enable(port))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn proxy_disable(app: AppHandle, port: u16) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || sysproxy::disable(port))
        .await
        .map_err(|e| e.to_string())??;
    let _ = fs::remove_file(proxy_marker(&app)?);
    Ok(())
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// 退出前:停内核、还原系统代理
fn shutdown(app: &AppHandle) {
    app.state::<Core>().stop();
    restore_proxy(app);
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "打开飞桥", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "连接 / 断开", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &toggle, &sep, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("飞桥")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "toggle" => {
                let _ = app.emit_to("main", "tray-toggle", ());
            }
            "quit" => {
                shutdown(app);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_main(app)))
        .manage(Core::default())
        .invoke_handler(tauri::generate_handler![
            app_paths,
            fetch_subscription,
            core_start,
            core_stop,
            core_running,
            core_logs,
            proxy_enable,
            proxy_disable,
        ])
        .setup(|app| {
            // 上次没正常退出、系统代理还指着我们:先还原,免得没网
            restore_proxy(app.handle());
            build_tray(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // 关窗口只是藏到托盘,连接保持
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("启动飞桥失败");

    app.run(|app, event| match event {
        RunEvent::Exit => shutdown(app),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_main(app),
        _ => {}
    });
}

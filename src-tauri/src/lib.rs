mod core;
mod fetch;
mod sysproxy;
mod tray;

use std::fs;
use std::path::PathBuf;

use serde::Serialize;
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

/// macOS:窗口藏起来时 Dock 里也不留图标,只在菜单栏;打开窗口时再出现
#[cfg(target_os = "macos")]
fn set_dock_visible(app: &AppHandle, visible: bool) {
    let policy = if visible { tauri::ActivationPolicy::Regular } else { tauri::ActivationPolicy::Accessory };
    let _ = app.set_activation_policy(policy);
}

fn show_main(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    set_dock_visible(app, true);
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

fn quit(app: &AppHandle) {
    shutdown(app);
    app.exit(0);
}

#[tauri::command]
fn tray_sync(app: AppHandle, state: tray::TrayState) {
    tray::sync(&app, &state);
}

/// 面板上的「打开主界面」等:收起面板、打开主窗口并跳到指定页面
#[tauri::command]
fn open_main(app: AppHandle, page: Option<String>) {
    tray::hide_panel(&app);
    show_main(&app);
    if let Some(page) = page {
        let _ = app.emit_to("main", "navigate", page);
    }
}

#[tauri::command]
fn hide_panel(app: AppHandle) {
    tray::hide_panel(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    quit(&app);
}

#[tauri::command]
fn copy_proxy_command(port: u16) -> Result<String, String> {
    let cmd = tray::proxy_command(port);
    tray::copy_to_clipboard(&cmd)?;
    Ok(cmd)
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
            tray_sync,
            open_main,
            hide_panel,
            quit_app,
            copy_proxy_command,
        ])
        .setup(|app| {
            // 上次没正常退出、系统代理还指着我们:先还原,免得没网
            restore_proxy(app.handle());
            tray::build(app, show_main, quit)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // 关窗口只是藏到菜单栏,连接保持
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                let _ = window.hide();
                #[cfg(target_os = "macos")]
                set_dock_visible(window.app_handle(), false);
            }
            // 点面板外面:收起面板
            WindowEvent::Focused(false) if window.label() == tray::PANEL => tray::panel_blurred(window.app_handle()),
            _ => {}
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

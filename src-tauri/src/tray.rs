//! 菜单栏(Windows 是任务栏右下角)图标:
//! - 左键:在图标下方(Windows 在上方)弹出飞桥自己的小面板(panel.html),点面板外面自动收起
//! - 右键:极简原生菜单(打开飞桥 / 连接断开 / 退出)
//!
//! 连接状态由主窗口通过 tray_sync 推过来,用来换图标和菜单文字

use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Rect, Wry};

pub const PANEL: &str = "panel";
/// 面板和图标之间留的缝
const GAP: f64 = 6.0;

pub struct Tray {
    icon: TrayIcon,
    connect: MenuItem<Wry>,
    /// 面板因失焦收起的时间:点图标本身也会让面板失焦,刚收起就别马上又弹出来
    hidden_at: Mutex<Option<Instant>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayState {
    /// 状态文字,如「已连接 · 香港 01」,用作图标的悬停提示
    pub label: String,
    pub connected: bool,
}

/// 菜单栏用黑白模板图标,系统按浅色 / 深色菜单栏自动反色;连接后多一架纸飞机
fn icon_for(connected: bool) -> Option<Image<'static>> {
    let bytes: &[u8] = if connected { include_bytes!("../icons/tray-on.png") } else { include_bytes!("../icons/tray-off.png") };
    Image::from_bytes(bytes).ok()
}

/// 终端里用代理的命令(macOS / Linux 的 shell 写法;Windows 给 PowerShell 写法)
pub fn proxy_command(port: u16) -> String {
    let addr = format!("http://127.0.0.1:{port}");
    if cfg!(windows) {
        format!("$env:HTTP_PROXY=\"{addr}\"; $env:HTTPS_PROXY=\"{addr}\"; $env:ALL_PROXY=\"socks5://127.0.0.1:{port}\"")
    } else {
        format!("export https_proxy={addr} http_proxy={addr} all_proxy=socks5://127.0.0.1:{port}")
    }
}

/// 写剪贴板:用系统命令,面板失焦收起后网页里写不了剪贴板
pub fn copy_to_clipboard(text: &str) -> Result<(), String> {
    let (prog, args): (&str, &[&str]) = if cfg!(target_os = "macos") {
        ("pbcopy", &[])
    } else if cfg!(windows) {
        ("powershell", &["-NoProfile", "-Command", "$input | Set-Clipboard"])
    } else {
        ("xclip", &["-selection", "clipboard"])
    };
    let mut cmd = Command::new(prog);
    cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(windows::Win32::System::Threading::CREATE_NO_WINDOW.0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("复制失败:{e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        stdin.write_all(text.as_bytes()).map_err(|e| format!("复制失败:{e}"))?;
    }
    child.wait().map_err(|e| format!("复制失败:{e}"))?;
    Ok(())
}

/// 面板放在哪:水平方向对准图标中心;macOS 菜单栏在上面,面板放图标下方,
/// Windows 任务栏一般在下面,面板放图标上方;最后限制在屏幕范围内。全部是物理像素
pub fn panel_position(icon: (f64, f64, f64, f64), panel: (f64, f64), screen: (f64, f64, f64, f64), scale: f64) -> (f64, f64) {
    let (ix, iy, iw, ih) = icon;
    let (pw, ph) = panel;
    let (sx, sy, sw, sh) = screen;
    let gap = GAP * scale;
    let x = ix + iw / 2.0 - pw / 2.0;
    // 图标在屏幕上半部分就往下弹,否则往上弹
    let below = iy + ih / 2.0 < sy + sh / 2.0;
    let y = if below { iy + ih + gap } else { iy - ph - gap };
    let clamp = |v: f64, lo: f64, hi: f64| v.max(lo).min(hi.max(lo));
    (clamp(x, sx + gap, sx + sw - pw - gap), clamp(y, sy + gap, sy + sh - ph - gap))
}

pub fn hide_panel(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(PANEL) {
        let _ = w.hide();
    }
}

/// 面板失焦时调用:收起并记下时间
pub fn panel_blurred(app: &AppHandle) {
    hide_panel(app);
    if let Some(tray) = app.try_state::<Tray>() {
        *tray.hidden_at.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
    }
}

fn toggle_panel(app: &AppHandle, rect: Rect) {
    let Some(panel) = app.get_webview_window(PANEL) else { return };
    if panel.is_visible().unwrap_or(false) {
        let _ = panel.hide();
        return;
    }
    if let Some(tray) = app.try_state::<Tray>() {
        let recently = tray.hidden_at.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| t.elapsed() < Duration::from_millis(300));
        if recently {
            return;
        }
    }
    let scale = panel.scale_factor().unwrap_or(1.0);
    let pos = rect.position.to_physical::<f64>(scale);
    let size = rect.size.to_physical::<f64>(scale);
    let outer = panel.outer_size().map(|s| (s.width as f64, s.height as f64)).unwrap_or((320.0 * scale, 452.0 * scale));
    let screen = panel
        .monitor_from_point(pos.x, pos.y)
        .ok()
        .flatten()
        .or_else(|| panel.primary_monitor().ok().flatten())
        .map(|m| {
            let a = m.work_area();
            (a.position.x as f64, a.position.y as f64, a.size.width as f64, a.size.height as f64)
        });
    if let Some(screen) = screen {
        let (x, y) = panel_position((pos.x, pos.y, size.width, size.height), outer, screen, scale);
        let _ = panel.set_position(PhysicalPosition::new(x, y));
    }
    let _ = panel.show();
    let _ = panel.set_focus();
    let _ = app.emit_to(PANEL, "panel-shown", ());
}

pub fn build(app: &tauri::App, on_show: fn(&AppHandle), on_quit: fn(&AppHandle)) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "打开飞桥", true, None::<&str>)?;
    let connect = MenuItem::with_id(app, "toggle", "连接", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出飞桥", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &connect, &sep, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("飞桥 · 未连接")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "show" => on_show(app),
            "quit" => on_quit(app),
            "toggle" => {
                let _ = app.emit_to("main", "tray-toggle", ());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                toggle_panel(tray.app_handle(), rect);
            }
        });
    if cfg!(target_os = "macos") {
        if let Some(icon) = icon_for(false) {
            builder = builder.icon(icon).icon_as_template(true);
        }
    } else if let Some(icon) = app.default_window_icon() {
        // Windows 任务栏可能是浅色也可能是深色,黑白图标会看不见,用彩色应用图标
        builder = builder.icon(icon.clone());
    }
    let icon = builder.build(app)?;
    app.manage(Tray { icon, connect, hidden_at: Mutex::new(None) });
    Ok(())
}

pub fn sync(app: &AppHandle, state: &TrayState) {
    let Some(tray) = app.try_state::<Tray>() else { return };
    let _ = tray.connect.set_text(if state.connected { "断开" } else { "连接" });
    let _ = tray.icon.set_tooltip(Some(format!("飞桥 · {}", state.label)));
    if cfg!(target_os = "macos") {
        let _ = tray.icon.set_icon(icon_for(state.connected));
        let _ = tray.icon.set_icon_as_template(true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_command_uses_port() {
        let cmd = proxy_command(17890);
        assert!(cmd.contains("http://127.0.0.1:17890"));
        assert!(cmd.contains("socks5://127.0.0.1:17890"));
    }

    #[test]
    fn tray_icons_decode() {
        assert!(icon_for(false).is_some());
        assert!(icon_for(true).is_some());
    }

    const SCREEN: (f64, f64, f64, f64) = (0.0, 0.0, 3024.0, 1964.0);
    const PANEL_SIZE: (f64, f64) = (640.0, 904.0);

    #[test]
    fn panel_below_menu_bar_icon() {
        // macOS:菜单栏在顶上,图标中心 x = 2000
        let (x, y) = panel_position((1980.0, 0.0, 40.0, 48.0), PANEL_SIZE, SCREEN, 2.0);
        assert_eq!(x, 2000.0 - 320.0);
        assert_eq!(y, 48.0 + 12.0);
    }

    #[test]
    fn panel_above_taskbar_icon_and_clamped() {
        // Windows:任务栏在底部,图标贴着右边缘
        let (x, y) = panel_position((3000.0, 1900.0, 24.0, 40.0), PANEL_SIZE, (0.0, 0.0, 3024.0, 1900.0), 2.0);
        assert_eq!(x, 3024.0 - 640.0 - 12.0);
        assert_eq!(y, 1900.0 - 904.0 - 12.0);
    }

    #[test]
    fn panel_on_second_monitor() {
        let (x, y) = panel_position((-500.0, 0.0, 40.0, 48.0), PANEL_SIZE, (-1920.0, 0.0, 1920.0, 1080.0), 1.0);
        assert_eq!(x, -480.0 - 320.0);
        assert_eq!(y, 54.0);
    }
}

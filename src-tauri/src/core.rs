//! sing-box 内核进程:写配置、校验、拉起、收日志、停止。
//! 内核是随应用一起打包的独立程序(sing-box 官方发布版),放在主程序同一目录下

use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use tauri::{AppHandle, Emitter, Manager};

/// 日志最多留这么多行,够排查问题又不占内存
const LOG_LINES: usize = 500;

#[derive(Default)]
pub struct Core {
    child: Mutex<Option<Child>>,
    logs: Arc<Mutex<VecDeque<String>>>,
    /// 每启动一次加一;旧进程的退出通知据此忽略
    generation: Arc<AtomicU64>,
}

impl Core {
    pub fn running(&self) -> bool {
        let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
        match guard.as_mut() {
            Some(child) => matches!(child.try_wait(), Ok(None)),
            None => false,
        }
    }

    pub fn stop(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        let mut guard = self.child.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn push_log(logs: &Mutex<VecDeque<String>>, line: String) {
        let mut logs = logs.lock().unwrap_or_else(|e| e.into_inner());
        if logs.len() >= LOG_LINES {
            logs.pop_front();
        }
        logs.push_back(line);
    }
}

/// 内核程序的位置:打包后和主程序在同一目录;开发时 tauri 也会把它复制到 target/debug
fn core_binary() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("找不到程序目录:{e}"))?;
    let dir = exe.parent().ok_or("找不到程序目录")?;
    let path = dir.join(format!("sing-box{}", std::env::consts::EXE_SUFFIX));
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!("缺少内核程序:{}", path.display()))
    }
}

/// 运行目录:配置文件、缓存(记住选过的节点和模式)都放这里
pub fn work_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("找不到数据目录:{e}"))?
        .join("core");
    fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败:{e}"))?;
    Ok(dir)
}

fn command(bin: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // 不弹黑色控制台窗口
        cmd.creation_flags(windows::Win32::System::Threading::CREATE_NO_WINDOW.0);
    }
    cmd
}

/// 去掉终端颜色码
fn strip_ansi(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// 先用内核自带的 check 校验配置,错了直接把原因带回界面
fn check(bin: &Path, config: &Path, dir: &Path) -> Result<(), String> {
    let out = command(bin)
        .args(["check", "-c"])
        .arg(config)
        .arg("-D")
        .arg(dir)
        .output()
        .map_err(|e| format!("无法运行内核:{e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let msg = strip_ansi(String::from_utf8_lossy(&out.stderr).trim());
    Err(if msg.is_empty() { "配置校验失败".into() } else { msg })
}

fn pipe_logs<R: Read + Send + 'static>(app: AppHandle, logs: Arc<Mutex<VecDeque<String>>>, reader: R, on_end: Option<Box<dyn FnOnce() + Send>>) {
    thread::spawn(move || {
        for line in BufReader::new(reader).lines().map_while(Result::ok) {
            let line = strip_ansi(&line);
            if line.trim().is_empty() {
                continue;
            }
            Core::push_log(&logs, line.clone());
            let _ = app.emit("core-log", line);
        }
        if let Some(f) = on_end {
            f();
        }
    });
}

pub fn start(app: &AppHandle, core: &Core, config: &str) -> Result<(), String> {
    core.stop();
    let bin = core_binary()?;
    let dir = work_dir(app)?;
    let path = dir.join("config.json");
    fs::write(&path, config).map_err(|e| format!("写入配置失败:{e}"))?;
    check(&bin, &path, &dir)?;

    let mut child = command(&bin)
        .args(["run", "-c"])
        .arg(&path)
        .arg("-D")
        .arg(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("启动内核失败:{e}"))?;

    core.logs.lock().unwrap_or_else(|e| e.into_inner()).clear();
    let generation = core.generation.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(out) = child.stdout.take() {
        pipe_logs(app.clone(), core.logs.clone(), out, None);
    }
    if let Some(err) = child.stderr.take() {
        // sing-box 的日志写在 stderr;它关掉就说明进程退出了
        let handle = app.clone();
        let current = core.generation.clone();
        let on_end = Box::new(move || {
            if current.load(Ordering::SeqCst) == generation {
                let _ = handle.emit("core-exit", ());
            }
        });
        pipe_logs(app.clone(), core.logs.clone(), err, Some(on_end));
    }
    *core.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
    Ok(())
}

pub fn logs(core: &Core) -> Vec<String> {
    core.logs.lock().unwrap_or_else(|e| e.into_inner()).iter().cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_color_codes() {
        assert_eq!(strip_ansi("\u{1b}[36mINFO\u{1b}[0m started"), "INFO started");
        assert_eq!(strip_ansi("plain 中文"), "plain 中文");
    }

    #[test]
    fn log_buffer_is_bounded() {
        let logs = Mutex::new(VecDeque::new());
        for i in 0..LOG_LINES + 10 {
            Core::push_log(&logs, i.to_string());
        }
        let logs = logs.into_inner().unwrap();
        assert_eq!(logs.len(), LOG_LINES);
        assert_eq!(logs.front().map(String::as_str), Some("10"));
    }
}

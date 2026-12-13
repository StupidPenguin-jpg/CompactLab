#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;

use tauri::Manager;

const NO_WINDOW: u32 = 0x0800_0000;

static CHILD_PID: AtomicU32 = AtomicU32::new(0);
static SPAWNED: AtomicBool = AtomicBool::new(false);

fn backend_ready() -> bool {
    let addr = "127.0.0.1:8765".parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

fn server_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        out.push(cwd.join("server").join("main.py"));
        out.push(cwd.join("..").join("server").join("main.py"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            out.push(dir.join("server").join("main.py"));
            out.push(dir.join("..").join("server").join("main.py"));
            out.push(dir.join("..").join("..").join("server").join("main.py"));
            out.push(dir.join("..").join("..").join("..").join("server").join("main.py"));
            out.push(dir.join("resources").join("server").join("main.py"));
        }
    }
    out
}

fn python_exe() -> String {
    if let Ok(path) = std::env::var("COMPACTLAB_PYTHON") {
        if !path.trim().is_empty() {
            return path;
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for base in [cwd.as_path(), cwd.parent().unwrap_or(cwd.as_path())] {
            let local_venv = base.join(".venv").join("Scripts").join("python.exe");
            if local_venv.exists() {
                return local_venv.to_string_lossy().to_string();
            }
        }
    }
    let venv = Path::new(r"E:\Dev\venvs\compactlab\Scripts\python.exe");
    if venv.exists() {
        return venv.to_string_lossy().to_string();
    }
    "python".to_string()
}

fn spawn_backend() {
    if backend_ready() {
        return;
    }
    let Some(script) = server_candidates().into_iter().find(|path| path.exists()) else {
        eprintln!("CompactLab: 未找到 server/main.py");
        return;
    };
    let workdir = script.parent().unwrap_or(Path::new(".")).to_path_buf();
    let tmp = workdir.parent().map(|p| p.join(".tmp")).unwrap_or_else(|| PathBuf::from(".tmp"));
    let _ = std::fs::create_dir_all(&tmp);

    let mut command = Command::new(python_exe());
    command
        .arg(&script)
        .current_dir(&workdir)
        .env("TEMP", &tmp)
        .env("TMP", &tmp)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(NO_WINDOW);
    }

    match command.spawn() {
        Ok(child) => {
            CHILD_PID.store(child.id(), Ordering::SeqCst);
            SPAWNED.store(true, Ordering::SeqCst);
        }
        Err(err) => {
            eprintln!("CompactLab: 启动 Python 后端失败：{err}");
        }
    }

    for _ in 0..80 {
        if backend_ready() {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

fn kill_backend() {
    if !SPAWNED.swap(false, Ordering::SeqCst) {
        return;
    }
    let pid = CHILD_PID.swap(0, Ordering::SeqCst);
    if pid == 0 {
        return;
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(NO_WINDOW)
            .status();
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            spawn_backend();

            let url = url::Url::parse("http://127.0.0.1:8765").expect("invalid backend url");
            /* WebView2 数据目录固定到 exe 同级 data，避免往 C 盘用户目录写缓存 */
            let data_dir = std::env::current_exe()
                .ok()
                .and_then(|exe| exe.parent().map(|dir| dir.join("data")))
                .unwrap_or_else(|| PathBuf::from("data"));
            let _ = std::fs::create_dir_all(&data_dir);

            let window = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::External(url),
            )
            .title("CompactLab · 多媒体压缩实验室")
            .inner_size(1420.0, 880.0)
            .min_inner_size(1020.0, 700.0)
            .center()
            .resizable(true)
            .data_directory(data_dir)
            .build()?;
            let _ = window.show();
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                kill_backend();
                window.app_handle().exit(0);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running CompactLab");
}

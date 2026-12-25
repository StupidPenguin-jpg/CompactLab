#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;

use tauri::Manager;

const NO_WINDOW: u32 = 0x0800_0000;

static CHILD_PID: AtomicU32 = AtomicU32::new(0);
static SPAWNED: AtomicBool = AtomicBool::new(false);

fn server_port() -> u16 {
    std::env::var("COMPACTLAB_PORT")
        .ok()
        .and_then(|v| v.parse::<u16>().ok())
        .unwrap_or(8765)
}

fn backend_ready(port: u16) -> bool {
    let addr = format!("127.0.0.1:{port}").parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

fn find_server_script() -> Option<PathBuf> {
    let mut out = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            out.push(dir.join("server").join("main.py"));
            out.push(dir.join("..").join("server").join("main.py"));
            out.push(dir.join("..").join("..").join("server").join("main.py"));
            out.push(dir.join("..").join("..").join("..").join("server").join("main.py"));
            out.push(dir.join("resources").join("server").join("main.py"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        out.push(cwd.join("server").join("main.py"));
        out.push(cwd.join("..").join("server").join("main.py"));
    }
    out.into_iter().find(|path| path.exists())
}

fn dir_writable(dir: &Path) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".compactlab_probe_{}", std::process::id()));
    if std::fs::write(&probe, b"ok").is_ok() {
        let _ = std::fs::remove_file(&probe);
        return true;
    }
    false
}

fn resolve_data_root(project_root: Option<&Path>) -> PathBuf {
    if let Ok(custom) = std::env::var("COMPACTLAB_DATA_DIR") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    if let Some(root) = project_root {
        if dir_writable(&root.join(".tmp")) {
            return root.to_path_buf();
        }
    } else if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir_writable(&dir.join(".tmp")) {
                return dir.to_path_buf();
            }
        }
    }
    std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("CompactLab")
}

fn python_exe(project_root: Option<&Path>) -> String {
    if let Ok(path) = std::env::var("COMPACTLAB_PYTHON") {
        if !path.trim().is_empty() {
            return path;
        }
    }
    if let Some(root) = project_root {
        let bundled = root.join("runtime").join("python.exe");
        if bundled.exists() {
            return bundled.to_string_lossy().to_string();
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join("runtime").join("python.exe");
            if bundled.exists() {
                return bundled.to_string_lossy().to_string();
            }
        }
    }
    if let Some(root) = project_root {
        for name in [".venv", "venv"] {
            let local_venv = root.join(name).join("Scripts").join("python.exe");
            if local_venv.exists() {
                return local_venv.to_string_lossy().to_string();
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        for base in [cwd.as_path(), cwd.parent().unwrap_or(cwd.as_path())] {
            for name in [".venv", "venv"] {
                let local_venv = base.join(name).join("Scripts").join("python.exe");
                if local_venv.exists() {
                    return local_venv.to_string_lossy().to_string();
                }
            }
        }
    }
    let venv = Path::new(r"E:\Dev\venvs\compactlab\Scripts\python.exe");
    if venv.exists() {
        return venv.to_string_lossy().to_string();
    }
    "python".to_string()
}

fn spawn_backend(port: u16, script: Option<&Path>, data_root: &Path) {
    if backend_ready(port) {
        return;
    }
    let Some(script) = script else {
        eprintln!("CompactLab: 未找到 server/main.py");
        return;
    };
    let workdir = script.parent().unwrap_or(Path::new(".")).to_path_buf();
    let project_root = workdir.parent();
    let tmp = data_root.join(".tmp");
    let _ = std::fs::create_dir_all(&tmp);

    let mut command = Command::new(python_exe(project_root));
    command
        .arg(script)
        .current_dir(&workdir)
        .env_remove("PYTHONPATH")
        .env_remove("PYTHONHOME")
        .env("COMPACTLAB_PORT", port.to_string())
        .env("COMPACTLAB_DATA_DIR", data_root)
        .env("PYTHONUTF8", "1")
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

    for _ in 0..120 {
        if backend_ready(port) {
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

fn is_compactlab_running(port: u16) -> bool {
    let Ok(addr) = format!("127.0.0.1:{port}").parse() else {
        return false;
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let req = format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 512];
    let n = stream.read(&mut buf).unwrap_or(0);
    String::from_utf8_lossy(&buf[..n]).contains("CompactLab")
}

fn pick_port(preferred: u16) -> (u16, bool) {
    if is_compactlab_running(preferred) {
        return (preferred, true);
    }
    if TcpListener::bind(("127.0.0.1", preferred)).is_ok() {
        return (preferred, false);
    }
    for p in (preferred + 1)..=(preferred.saturating_add(20)) {
        if TcpListener::bind(("127.0.0.1", p)).is_ok() {
            return (p, false);
        }
    }
    (preferred, false)
}

fn main() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let (port, already_running) = pick_port(server_port());
            let script = find_server_script();
            let project_root = script
                .as_deref()
                .and_then(|p| p.parent())
                .and_then(|p| p.parent());
            let data_root = resolve_data_root(project_root);
            if !already_running {
                spawn_backend(port, script.as_deref(), &data_root);
            }

            let url = url::Url::parse(&format!("http://127.0.0.1:{port}")).expect("invalid backend url");
            /* WebView2 数据目录优先放应用目录内 data，只读安装目录自动回退到 LocalAppData */
            let data_dir = data_root.join("data");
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
        .build(tauri::generate_context!())
        .expect("error while building CompactLab");

    app.run(|_app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
            kill_backend();
        }
    });
}

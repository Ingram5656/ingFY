//! Bounded, local-only fault records. Never persist panic text, URLs or tokens.
use std::{
    io::Write,
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

fn backup_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_config_dir()
        .map(|d| d.join("settings-backup.json"))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn backup_settings(app: tauri::AppHandle, data: String) -> Result<(), String> {
    let path = backup_path(&app)?;
    let tmp = path.with_extension("tmp");
    if data.len() > 1024 * 1024
        || !serde_json::from_str::<serde_json::Value>(&data).is_ok_and(|v| v.is_object())
    {
        return Err("invalid settings".into());
    }
    std::fs::create_dir_all(path.parent().unwrap())
        .and_then(|_| std::fs::write(&tmp, data))
        .and_then(|_| std::fs::rename(tmp, path))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_settings_backup(app: tauri::AppHandle) -> Result<String, String> {
    let path = backup_path(&app)?;
    if path.metadata().is_ok_and(|m| m.len() > 1024 * 1024) {
        return Err("invalid settings".into());
    }
    std::fs::read_to_string(path).map_err(|e| e.to_string())
}

static LOG: OnceLock<PathBuf> = OnceLock::new();

pub fn init() {
    let Some(base) = std::env::var_os("LOCALAPPDATA") else {
        return;
    };
    let dir = PathBuf::from(base).join("com.nige.lyrics").join("logs");
    let _ = std::fs::create_dir_all(&dir);
    let _ = LOG.set(dir.join("crash.log"));
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        let location = panic
            .location()
            .map(|p| {
                let name = std::path::Path::new(p.file())
                    .file_name()
                    .unwrap_or_default();
                format!("{}:{}", name.to_string_lossy(), p.line())
            })
            .unwrap_or_default();
        record("rust-panic", &location);
        previous(panic);
    }));
}

fn record(kind: &str, location: &str) {
    static LOCK: Mutex<()> = Mutex::new(());
    let Some(path) = LOG.get() else { return };
    let Ok(_guard) = LOCK.try_lock() else { return };
    if path.metadata().is_ok_and(|m| m.len() >= 256 * 1024) {
        if std::fs::rename(path, path.with_extension("previous.log")).is_err() {
            return;
        }
    }
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let _ = writeln!(file, "{ts} {} {kind} {location}", env!("CARGO_PKG_VERSION"));
    }
}

#[tauri::command]
pub fn report_fault(window: tauri::WebviewWindow, kind: String, line: u32, column: u32) {
    if matches!(
        kind.as_str(),
        "render" | "script" | "promise" | "settings" | "webgl" | "storage"
    ) {
        record(&kind, &format!("{}:{line}:{column}", window.label()));
    }
}

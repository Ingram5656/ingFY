//! 杂项：缓存大小和清理、分享图保存、开机自启、检查和安装更新、用浏览器打开网址。

use super::*;

/// 下载的更新安装包放在这里
pub(crate) fn update_installer_path() -> PathBuf {
    std::env::temp_dir().join("ingfy-update-setup.exe")
}

/// 一个文件或文件夹占多少字节（读不了的跳过）
pub(crate) fn path_size(path: &std::path::Path) -> u64 {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return 0 };
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(path) else { return 0 };
    entries.flatten().map(|e| path_size(&e.path())).sum()
}

/// 算作缓存的东西：网页内核存在硬盘上的缓存（封面图片等），和下载过的更新安装包。
/// 设置、登录状态不在里面
pub(crate) fn cache_paths(app: &AppHandle) -> Vec<PathBuf> {
    let mut paths = vec![update_installer_path()];
    if let Ok(dir) = app.path().app_local_data_dir() {
        let profile = dir.join("EBWebView").join("Default");
        paths.push(profile.join("Cache"));
        paths.push(profile.join("Code Cache"));
        paths.push(profile.join("GPUCache"));
        paths.push(profile.join("Service Worker").join("CacheStorage"));
    }
    paths
}

/// 缓存占了多少硬盘空间（字节）
#[tauri::command]
pub async fn cache_size(app: AppHandle) -> u64 {
    cache_paths(&app).iter().map(|p| path_size(p)).sum()
}

/// 清理硬盘上的缓存。网页内核那部分是后台清的，清完发 "cache-cleared"
#[tauri::command]
pub async fn clear_cache(app: AppHandle) -> Result<(), String> {
    app.state::<AppState>().lyrics.clear();
    let _ = std::fs::remove_file(update_installer_path());
    // 几个窗口共用一份网页数据，从主窗口清一次就行
    let win = app.get_webview_window("main").ok_or("找不到主窗口")?;
    clear_webview_cache(&app, &win)
}

#[cfg(not(windows))]
pub(crate) fn clear_webview_cache(app: &AppHandle, _win: &WebviewWindow) -> Result<(), String> {
    app.emit("cache-cleared", ()).map_err(|e| e.to_string())
}

/// 让 WebView2 清掉它的硬盘缓存。只清缓存这一类，本地存储（设置等）不受影响
#[cfg(windows)]
pub(crate) fn clear_webview_cache(app: &AppHandle, win: &WebviewWindow) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Profile2, ICoreWebView2_13, COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE,
        COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
    };
    use windows_core::Interface;
    let app = app.clone();
    win.with_webview(move |webview| {
        let notify = app.clone();
        let started = (|| -> windows_core::Result<()> {
            unsafe {
                let profile = webview
                    .controller()
                    .CoreWebView2()?
                    .cast::<ICoreWebView2_13>()?
                    .Profile()?
                    .cast::<ICoreWebView2Profile2>()?;
                let done = webview2_com::ClearBrowsingDataCompletedHandler::create(Box::new(move |_| -> windows_core::Result<()> {
                    let _ = notify.emit("cache-cleared", ());
                    Ok(())
                }));
                profile.ClearBrowsingData(
                    COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE | COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE,
                    &done,
                )
            }
        })();
        if let Err(e) = started {
            eprintln!("[cache] 清理网页缓存失败：{e}");
            // 没清成也告诉前端一声，别让按钮一直转
            let _ = app.emit("cache-cleared", ());
        }
    })
    .map_err(|e| e.to_string())
}

/// 用系统浏览器打开链接（只允许 https，比如 Spotify 开发者后台）
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("只能打开 https 链接".into());
    }
    open::that(url).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_share_image(app: AppHandle, png_base64: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png_base64.trim_start_matches("data:image/png;base64,"))
        .map_err(|e| e.to_string())?;
    let dir = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().download_dir())
        .map_err(|e| e.to_string())?
        .join("ingfy");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let path = dir.join(format!("ingfy-歌词-{stamp}.png"));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// 在资源管理器里打开图片所在的文件夹
#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    let dir = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
    open::that(dir).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn autostart_enabled(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    let m = app.autolaunch();
    let r = if enabled { m.enable() } else { m.disable() };
    r.map_err(|e| e.to_string())?;
    Ok(m.is_enabled().unwrap_or(enabled))
}

// 更新：地址和公钥都写在 tauri.conf.json 里。
// The endpoint and public key live in tauri.conf.json. The renderer can
// request a version, but never supplies a download URL or installer bytes.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateInfo {
    current: String,
    latest: String,
    has_update: bool,
}

pub(crate) async fn signed_update(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    use tauri_plugin_updater::UpdaterExt;
    app.updater_builder().timeout(std::time::Duration::from_secs(30)).build()
        .map_err(|_| "更新配置不可用".to_string())?
        .check().await.map_err(|_| "无法读取签名更新清单，请稍后重试".to_string())
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let pending = signed_update(&app).await?;
    Ok(UpdateInfo {
        latest: pending.as_ref().map(|u| u.version.clone()).unwrap_or_else(|| current.clone()),
        current, has_update: pending.is_some(),
    })
}

#[tauri::command]
pub async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    static INSTALLING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = INSTALLING.try_lock().map_err(|_| "正在更新…".to_string())?;
    let update = signed_update(&app).await?
        .filter(|u| u.version == version && u.download_url.scheme() == "https")
        .ok_or_else(|| "版本已变更，请重新检查更新".to_string())?;
    update.download_and_install(|_, _| {}, || {}).await
        .map_err(|_| "下载、签名验证或安装失败，更新已中止".to_string())?;
    app.restart()
}

mod audio;
mod credentials;
mod diagnostics;
mod ingclock;
mod lyrics;
mod lyric_request;
mod media;
mod spotify;
#[cfg(windows)]
mod smtc;

use media::{Artwork, NowPlaying, Snapshot};
use spotify::{AccountStatus, Tokens};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow};

#[derive(Default)]
struct AppState {
    snapshot: Mutex<Snapshot>,
    lyrics: lyric_request::SharedLyrics,
    spotify: Mutex<Option<Tokens>>,
    tokens_path: Mutex<PathBuf>,
    session_change: tokio::sync::Mutex<()>,
    storage_warning: Mutex<Option<String>>,
    /// 用户自己填的 Spotify Client ID，没填为 None（用自带的）
    client_id: Mutex<Option<String>>,
    client_path: Mutex<PathBuf>,
    /// 登录已过期：续期被 Spotify 拒绝了，需要重新连接
    spotify_expired: Mutex<bool>,
    island: Mutex<IslandState>,
}

/// 灵动岛窗口的状态
#[derive(Default)]
struct IslandState {
    visible: bool,
    /// 锁定：鼠标穿透，鼠标移上去时隐身
    locked: bool,
    /// 贴在屏幕顶边
    docked: bool,
    /// 锁定时鼠标正停在岛上
    hover: bool,
    /// 窗口最后一次移动的时间；停下来、松开鼠标后检查要不要吸附到顶边
    last_move: Option<std::time::Instant>,
}

// ---------- 命令（前端用 invoke 调用） ----------

#[tauri::command]
fn get_snapshot(state: State<AppState>) -> Snapshot {
    state.snapshot.lock().unwrap().clone()
}

#[tauri::command]
async fn media_control(action: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || do_control(&action))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn media_seek(position_ms: i64) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || do_seek(position_ms))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn do_seek(position_ms: i64) -> Result<bool, String> {
    smtc::init_thread();
    smtc::seek(position_ms).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn do_seek(_position_ms: i64) -> Result<bool, String> {
    Err("只支持 Windows".into())
}

#[cfg(windows)]
fn do_control(action: &str) -> Result<bool, String> {
    smtc::init_thread();
    smtc::control(action).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn do_control(_action: &str) -> Result<bool, String> {
    Err("只支持 Windows".into())
}

#[tauri::command]
async fn fetch_lyrics(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    album: String,
    duration_ms: i64,
) -> Result<Option<lyrics::LyricsResult>, String> {
    let key = lyric_request::Key::Track(title.clone(), artist.clone(), album.clone(), duration_ms);
    state.lyrics.get(key, || async {
        lyrics::fetch(&title, &artist, &album, duration_ms).await.map_err(|e| e.to_string())
    }).await
}

/// 锁定后桌面歌词窗口鼠标穿透，只能从主窗口解锁
#[tauri::command]
fn set_desktop_locked(app: AppHandle, locked: bool) -> Result<(), String> {
    lock_desktop(&app, locked)
}

/// 锁定 / 解锁桌面歌词：锁定后鼠标点穿、不能拖。窗口还没建的话先记着，建的时候会照这个状态设
fn lock_desktop(app: &AppHandle, locked: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("desktop") {
        win.set_ignore_cursor_events(locked)
            .map_err(|e| e.to_string())?;
    }
    app.state::<AppState>().snapshot.lock().unwrap().desktop_locked = locked;
    app.emit("desktop-locked", locked).map_err(|e| e.to_string())
}

/// 托盘和快捷键用：锁着就解锁，没锁就锁上
fn toggle_desktop_lock(app: &AppHandle) {
    let locked = app.state::<AppState>().snapshot.lock().unwrap().desktop_locked;
    let _ = lock_desktop(app, !locked);
}

/// 关掉主窗口时前端让它留在托盘还是直接退出
#[tauri::command]
fn quit_app(app: AppHandle) {
    ingclock::goodbye();
    app.exit(0);
}

// ---------- 桌面歌词的位置：拖到哪下次就出现在哪 ----------

fn desktop_pos_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("desktop-position.txt"))
}

fn save_desktop_pos(app: &AppHandle, x: i32, y: i32) {
    let Some(path) = desktop_pos_path(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, format!("{x},{y}"));
}

/// 上次的位置。那块屏幕现在不在了（比如拔了副屏）就当没有
fn saved_desktop_pos(app: &AppHandle, win: &WebviewWindow) -> Option<PhysicalPosition<i32>> {
    let text = std::fs::read_to_string(desktop_pos_path(app)?).ok()?;
    let (x, y) = text.trim().split_once(',')?;
    let (x, y): (i32, i32) = (x.trim().parse().ok()?, y.trim().parse().ok()?);
    let size = win.outer_size().ok()?;
    let (cx, cy) = (x + size.width as i32 / 2, y + size.height as i32 / 2);
    let on_screen = win.available_monitors().ok()?.iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        cx >= p.x && cx < p.x + s.width as i32 && cy >= p.y && cy < p.y + s.height as i32
    });
    on_screen.then(|| PhysicalPosition::new(x, y))
}

/// 仅在 Windows 明确返回未接交流电时自动切换到节能档。
#[tauri::command]
fn on_battery() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        let mut status = SYSTEM_POWER_STATUS::default();
        unsafe { GetSystemPowerStatus(&mut status) }.is_ok() && status.ACLineStatus == 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// 拾音灯的反应速度（0~100），后端平滑频谱时用
#[tauri::command]
fn set_light_response(value: u8) {
    audio::RESPONSE.store(value.min(100), std::sync::atomic::Ordering::Relaxed);
}

/// 灵动岛显示 / 隐藏、锁定 / 不锁定。返回现在是不是贴在顶边。
/// 第一次显示时才创建窗口（所以是异步命令：Windows 上不能在同步命令里建窗口）
#[tauri::command]
async fn island_set(app: AppHandle, visible: bool, locked: bool) -> Result<bool, String> {
    let _guard = WINDOW_LIFETIME.lock().unwrap_or_else(|e| e.into_inner());
    let win = if visible { Some(ensure_window(&app, "island")?) } else { app.get_webview_window("island") };
    if let Some(win) = &win {
        win.set_ignore_cursor_events(locked).map_err(|e| e.to_string())?;
        let result = if visible { win.show() } else { win.hide() };
        result.map_err(|e| e.to_string())?;
    }
    let state = app.state::<AppState>();
    let mut st = state.island.lock().unwrap();
    st.visible = visible;
    st.locked = locked;
    if !locked {
        st.hover = false;
    }
    // 窗口还没建过：建出来时会放在顶边
    let docked = win.is_none() || st.docked;
    Ok(docked)
}

/// 聊天模式窗口显示 / 隐藏。第一次显示时才创建
#[tauri::command]
async fn chat_set(app: AppHandle, visible: bool) -> Result<(), String> {
    let _guard = WINDOW_LIFETIME.lock().unwrap_or_else(|e| e.into_inner());
    if visible {
        let win = ensure_window(&app, "chat")?;
        win.show().map_err(|e| e.to_string())?;
        let _ = win.set_focus();
    } else if let Some(win) = app.get_webview_window("chat") {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 改灵动岛窗口大小（逻辑像素）。保持水平居中位置和顶边不动，展开时往下长
#[tauri::command]
fn island_layout(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let win = app.get_webview_window("island").ok_or("找不到灵动岛窗口")?;
    let scale = win.scale_factor().map_err(|e| e.to_string())?;
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;
    let w = (width * scale).round().max(1.0) as u32;
    let h = (height * scale).round().max(1.0) as u32;
    if w == size.width && h == size.height {
        return Ok(());
    }
    if w != size.width {
        let cx = pos.x + size.width as i32 / 2;
        win.set_position(PhysicalPosition::new(cx - w as i32 / 2, pos.y)).map_err(|e| e.to_string())?;
    }
    win.set_size(PhysicalSize::new(w, h)).map_err(|e| e.to_string())?;
    // 有的系统上"不可调整大小"的窗口改不了尺寸：临时打开再改一次，改完关回去
    if win.outer_size().map_or(false, |s| s.width != w || s.height != h) {
        let _ = win.set_resizable(true);
        let _ = win.set_size(PhysicalSize::new(w, h));
        let _ = win.set_resizable(false);
    }
    Ok(())
}

/// 桌面歌词窗口的高度跟着内容走：字调大以后，歌词条上面的播放控制栏不会被窗口顶边切掉。
/// 底边不动、往上长，用户摆好的歌词位置保持不变；宽度不改
#[tauri::command]
fn desktop_fit(app: AppHandle, height: f64) -> Result<(), String> {
    let Some(win) = app.get_webview_window("desktop") else { return Ok(()) };
    let scale = win.scale_factor().map_err(|e| e.to_string())?;
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;
    let h = (height * scale).round().max(1.0) as u32;
    if (h as i32 - size.height as i32).abs() <= 1 {
        return Ok(());
    }
    let bottom = pos.y + size.height as i32;
    win.set_size(PhysicalSize::new(size.width, h)).map_err(|e| e.to_string())?;
    win.set_position(PhysicalPosition::new(pos.x, bottom - h as i32)).map_err(|e| e.to_string())
}

/// 异步命令：第一次显示时要创建窗口，Windows 上不能在同步命令里建
#[tauri::command]
async fn set_desktop_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    show_desktop(&app, visible)
}

// ---------- 缓存 ----------

/// 下载的更新安装包放在这里
fn update_installer_path() -> PathBuf {
    std::env::temp_dir().join("ingfy-update-setup.exe")
}

/// 一个文件或文件夹占多少字节（读不了的跳过）
fn path_size(path: &std::path::Path) -> u64 {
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
fn cache_paths(app: &AppHandle) -> Vec<PathBuf> {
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
async fn cache_size(app: AppHandle) -> u64 {
    cache_paths(&app).iter().map(|p| path_size(p)).sum()
}

/// 清理硬盘上的缓存。网页内核那部分是后台清的，清完发 "cache-cleared"
#[tauri::command]
async fn clear_cache(app: AppHandle) -> Result<(), String> {
    app.state::<AppState>().lyrics.clear();
    let _ = std::fs::remove_file(update_installer_path());
    // 几个窗口共用一份网页数据，从主窗口清一次就行
    let win = app.get_webview_window("main").ok_or("找不到主窗口")?;
    clear_webview_cache(&app, &win)
}

#[cfg(not(windows))]
fn clear_webview_cache(app: &AppHandle, _win: &WebviewWindow) -> Result<(), String> {
    app.emit("cache-cleared", ()).map_err(|e| e.to_string())
}

/// 让 WebView2 清掉它的硬盘缓存。只清缓存这一类，本地存储（设置等）不受影响
#[cfg(windows)]
fn clear_webview_cache(app: &AppHandle, win: &WebviewWindow) -> Result<(), String> {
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


// ---------- Spotify 账号 ----------

fn account_status(state: &AppState) -> AccountStatus {
    let custom_client = state.client_id.lock().unwrap().is_some();
    let expired = *state.spotify_expired.lock().unwrap();
    match state.spotify.lock().unwrap().as_ref() {
        Some(t) => AccountStatus {
            logged_in: true,
            display_name: t.display_name.clone(),
            needs_reauth: expired || t.needs_reauth(),
            expired,
            custom_client,
        },
        None => AccountStatus { custom_client, ..Default::default() },
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ClientInfo {
    /// 自己填的 Client ID，没填为 null
    client_id: Option<String>,
    redirect_uri: String,
}

#[tauri::command]
fn spotify_client_get(state: State<AppState>) -> ClientInfo {
    ClientInfo { client_id: state.client_id.lock().unwrap().clone(), redirect_uri: spotify::REDIRECT_URI.into() }
}

/// 设置或清除自己的 Client ID。换了应用以后旧的登录不能再用，顺便断开。
#[tauri::command]
async fn spotify_client_set(app: AppHandle, state: State<'_, AppState>, client_id: Option<String>) -> Result<AccountStatus, String> {
    let _guard = state.session_change.lock().await;
    let id = client_id.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());
    if let Some(id) = &id {
        if !spotify::client_id_valid(id) {
            return Err("Client ID 应该是 32 位的字母和数字，复制的时候检查一下有没有多余的字符".into());
        }
    }
    let changed = *state.client_id.lock().unwrap() != id;
    let path = state.client_path.lock().unwrap().clone();
    if changed {
        credentials::delete_tokens(&state.tokens_path.lock().unwrap())?;
    }
    spotify::save_client_id(&path, id.as_deref())?;
    *state.storage_warning.lock().unwrap() = None;
    *state.client_id.lock().unwrap() = id;
    if changed {
        *state.spotify.lock().unwrap() = None;
        *state.spotify_expired.lock().unwrap() = false;
    }
    let status = account_status(&state);
    let _ = app.emit("spotify-account", status.clone());
    Ok(status)
}

/// 用系统浏览器打开链接（只允许 https，比如 Spotify 开发者后台）
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("只能打开 https 链接".into());
    }
    open::that(url).map_err(|e| e.to_string())
}

#[tauri::command]
fn spotify_status(state: State<AppState>) -> AccountStatus {
    account_status(&state)
}

#[tauri::command]
async fn spotify_login(app: AppHandle) -> Result<AccountStatus, String> {
    let state = app.state::<AppState>();
    let client_id = state.client_id.lock().unwrap().clone().unwrap_or_else(|| spotify::CLIENT_ID.to_string());
    let tokens = spotify::login(&client_id).await?;
    let _guard = state.session_change.lock().await;
    if state.client_id.lock().unwrap().as_deref().unwrap_or(spotify::CLIENT_ID) != client_id {
        return Err("Spotify 应用已更改，请重新连接".into());
    }
    let path = state.tokens_path.lock().unwrap().clone();
    credentials::save_tokens(&path, &tokens)?;
    *state.storage_warning.lock().unwrap() = None;
    *state.spotify.lock().unwrap() = Some(tokens);
    *state.spotify_expired.lock().unwrap() = false;
    let status = account_status(&state);
    let _ = app.emit("spotify-account", status.clone());
    Ok(status)
}

#[tauri::command]
async fn spotify_logout(app: AppHandle, state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let _guard = state.session_change.lock().await;
    let path = state.tokens_path.lock().unwrap().clone();
    credentials::delete_tokens(&path)?;
    *state.storage_warning.lock().unwrap() = None;
    *state.spotify.lock().unwrap() = None;
    *state.spotify_expired.lock().unwrap() = false;
    let status = account_status(&state);
    let _ = app.emit("spotify-account", status.clone());
    Ok(status)
}

#[tauri::command]
fn spotify_storage_warning(state: State<AppState>) -> Option<String> {
    state.storage_warning.lock().unwrap().clone()
}

const EXPIRED_MSG: &str = "Spotify 登录已过期，请在设置里重新连接";

/// 拿一个有效的 access_token，需要时自动续期并保存
async fn access_token(app: &AppHandle) -> Result<Option<String>, String> {
    let state = app.state::<AppState>();
    let _guard = state.session_change.lock().await;
    let Some(mut tokens) = state.spotify.lock().unwrap().clone() else { return Ok(None) };
    if *state.spotify_expired.lock().unwrap() {
        return Err(EXPIRED_MSG.into());
    }
    match spotify::ensure_fresh(&mut tokens).await {
        Ok(true) => {
            let path = state.tokens_path.lock().unwrap().clone();
            *state.spotify.lock().unwrap() = Some(tokens.clone());
            let result = credentials::save_tokens(&path, &tokens);
            *state.storage_warning.lock().unwrap() = result.err().map(String::from);
            result?;
        }
        Ok(false) => {}
        Err(spotify::RefreshError::Expired) => {
            // 记下来并通知界面：设置里显示"登录已过期"，各处的 Spotify 功能提示重新连接
            *state.spotify_expired.lock().unwrap() = true;
            let _ = app.emit("spotify-account", account_status(&state));
            return Err(EXPIRED_MSG.into());
        }
        Err(spotify::RefreshError::Other(e)) => return Err(e),
    }
    Ok(Some(tokens.access_token))
}

/// 当前歌曲是否已收藏。没登录、或者当前不是在 Spotify 放歌时返回 null。
#[tauri::command]
async fn spotify_liked(app: AppHandle) -> Result<Option<bool>, String> {
    let Some(token) = access_token(&app).await? else { return Ok(None) };
    let Some(uri) = spotify::current_track_uri(&token).await? else { return Ok(None) };
    spotify::is_saved(&token, &uri).await.map(Some)
}

// ---------- 曲库 ----------

/// 曲库里的专辑（kind = "album"）或歌单（kind = "playlist"）
#[tauri::command]
async fn spotify_library(app: AppHandle, kind: String) -> Result<Vec<spotify::ShelfItem>, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    if kind == "album" {
        spotify::saved_albums(&token).await
    } else {
        spotify::my_playlists(&token).await
    }
}

#[tauri::command]
async fn spotify_search(app: AppHandle, query: String, kind: String) -> Result<Vec<spotify::ShelfItem>, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::search(&token, query.trim(), &kind).await
}

#[tauri::command]
async fn spotify_play(app: AppHandle, uri: String) -> Result<(), String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::play_context(&token, &uri).await
}

/// 正在播放的专辑 / 歌单里的所有歌；没在 Spotify 播放时返回 null
#[tauri::command]
async fn spotify_now_list(app: AppHandle) -> Result<Option<spotify::NowList>, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::now_list(&token).await
}

#[tauri::command]
async fn spotify_context_tracks(app: AppHandle, uri: String) -> Result<spotify::NowList, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::context_list(&token, &uri).await
}

#[tauri::command]
async fn spotify_play_track(app: AppHandle, context_uri: Option<String>, track_uri: String) -> Result<(), String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::play_track(&token, context_uri.as_deref(), &track_uri).await
}

#[tauri::command]
async fn spotify_set_liked(app: AppHandle, liked: bool) -> Result<bool, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    let uri = spotify::current_track_uri(&token)
        .await?
        .ok_or("Spotify 现在没有在放歌，收藏只对 Spotify 里正在播放的歌有效")?;
    spotify::set_saved(&token, &uri, liked).await?;
    let _ = app.emit("liked-changed", liked);
    Ok(liked)
}

// ---------- 歌词：手动换一个 ----------

#[tauri::command]
async fn lyrics_options(title: String, artist: String, duration_ms: i64) -> lyrics::OptionsReport {
    lyrics::options(&title, &artist, duration_ms).await
}

#[tauri::command]
async fn lyrics_by_id(state: State<'_, AppState>, source: String, id: String) -> Result<Option<lyrics::LyricsResult>, String> {
    state.lyrics.get(lyric_request::Key::Selected(source.clone(), id.clone()), || async {
        lyrics::fetch_by(&source, &id).await.map_err(|e| e.to_string())
    }).await
}

// ---------- 分享卡片：保存到"图片\ingfy" ----------

#[tauri::command]
fn save_share_image(app: AppHandle, png_base64: String) -> Result<String, String> {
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
fn reveal_path(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    let dir = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
    open::that(dir).map_err(|e| e.to_string())
}

// ---------- 开机自启 ----------

#[tauri::command]
fn autostart_enabled(app: AppHandle) -> bool {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    let m = app.autolaunch();
    let r = if enabled { m.enable() } else { m.disable() };
    r.map_err(|e| e.to_string())?;
    Ok(m.is_enabled().unwrap_or(enabled))
}

// ---------- 更新 ----------
//
// The endpoint and public key live in tauri.conf.json. The renderer can
// request a version, but never supplies a download URL or installer bytes.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInfo {
    current: String,
    latest: String,
    has_update: bool,
}

async fn signed_update(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    use tauri_plugin_updater::UpdaterExt;
    app.updater_builder().timeout(std::time::Duration::from_secs(30)).build()
        .map_err(|_| "更新配置不可用".to_string())?
        .check().await.map_err(|_| "无法读取签名更新清单，请稍后重试".to_string())
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let pending = signed_update(&app).await?;
    Ok(UpdateInfo {
        latest: pending.as_ref().map(|u| u.version.clone()).unwrap_or_else(|| current.clone()),
        current, has_update: pending.is_some(),
    })
}

#[tauri::command]
async fn install_update(app: AppHandle, version: String) -> Result<(), String> {
    static INSTALLING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = INSTALLING.try_lock().map_err(|_| "正在更新…".to_string())?;
    let update = signed_update(&app).await?
        .filter(|u| u.version == version && u.download_url.scheme() == "https")
        .ok_or_else(|| "版本已变更，请重新检查更新".to_string())?;
    update.download_and_install(|_, _| {}, || {}).await
        .map_err(|_| "下载、签名验证或安装失败，更新已中止".to_string())?;
    app.restart()
}

// ---------- 托盘、快捷键、窗口 ----------

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// Serialize show/hide with expiry. Never acquire this lock in a UI callback.
static WINDOW_LIFETIME: Mutex<()> = Mutex::new(());

fn reap_hidden_windows(app: AppHandle) {
    use std::time::{Duration, Instant};
    std::thread::spawn(move || {
        let mut hidden = [None; 3];
        loop {
            std::thread::sleep(Duration::from_secs(5));
            for (i, label) in ["desktop", "island", "chat"].iter().enumerate() {
                let _guard = WINDOW_LIFETIME.lock().unwrap_or_else(|e| e.into_inner());
                let Some(w) = app.get_webview_window(label) else { hidden[i] = None; continue };
                if w.is_visible().unwrap_or(true) {
                    hidden[i] = None;
                    continue;
                }
                if hidden[i].get_or_insert_with(Instant::now).elapsed() >= Duration::from_secs(120)
                    && w.destroy().is_ok()
                {
                    app.state::<audio::Consumers>().set(label, false);
                    hidden[i] = None;
                }
            }
        }
    });
}

/// 桌面歌词和灵动岛的窗口启动时不建（配置里 create 是 false），第一次用到才按配置建出来，
/// 没开这两个功能时就少两个网页进程。
/// 注意：Windows 上不能在同步命令或事件回调里建窗口（会卡死），要在异步命令或单独的线程里调用
fn ensure_window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    if let Some(win) = app.get_webview_window(label) {
        return Ok(win);
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == label)
        .ok_or("配置里找不到这个窗口")?;
    let win = tauri::WebviewWindowBuilder::from_config(app, config)
        .and_then(|builder| builder.build())
        .map_err(|e| e.to_string())?;
    match label {
        "desktop" => {
            place_desktop_window(app);
            // 窗口建出来之前就锁定过：补上鼠标穿透
            let locked = app.state::<AppState>().snapshot.lock().unwrap().desktop_locked;
            if locked {
                let _ = win.set_ignore_cursor_events(true);
            }
        }
        "island" => place_island_window(app),
        _ => {}
    }
    Ok(win)
}

/// 显示 / 隐藏桌面歌词，并通知主窗口同步按钮。显示时窗口还没建就先建
fn show_desktop(app: &AppHandle, visible: bool) -> Result<(), String> {
    let _guard = WINDOW_LIFETIME.lock().unwrap_or_else(|e| e.into_inner());
    if visible {
        ensure_window(app, "desktop")?.show().map_err(|e| e.to_string())?;
    } else if let Some(win) = app.get_webview_window("desktop") {
        win.hide().map_err(|e| e.to_string())?;
    }
    app.emit("desktop-visible", visible).map_err(|e| e.to_string())
}

/// 托盘和快捷键用：这两处是事件回调，建窗口要放到单独的线程里
fn toggle_desktop(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let visible = app
            .get_webview_window("desktop")
            .map_or(false, |w| w.is_visible().unwrap_or(false));
        if let Err(e) = show_desktop(&app, !visible) {
            eprintln!("[desktop] {e}");
        }
    });
}

fn control_async(action: &'static str) {
    std::thread::spawn(move || {
        let _ = do_control(action);
    });
}

/// 界面语言是不是英文（前端在设置里切换时通知过来），托盘菜单和登录回调页用
pub(crate) static UI_EN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub(crate) fn ui_en() -> bool {
    UI_EN.load(std::sync::atomic::Ordering::Relaxed)
}

fn tray_menu<R: tauri::Runtime, M: Manager<R>>(m: &M, en: bool) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    let tr = |zh: &'static str, e: &'static str| if en { e } else { zh };
    let show = MenuItem::with_id(m, "show", tr("显示主窗口", "Show ingfy"), true, None::<&str>)?;
    let desk = MenuItem::with_id(m, "desktop", tr("显示 / 隐藏桌面歌词", "Show / hide desktop lyrics"), true, None::<&str>)?;
    let island = MenuItem::with_id(m, "island", tr("显示 / 隐藏灵动岛", "Show / hide Dynamic Island"), true, None::<&str>)?;
    let lock = MenuItem::with_id(m, "lock", tr("锁定 / 解锁桌面歌词", "Lock / unlock desktop lyrics"), true, None::<&str>)?;
    let chat = MenuItem::with_id(m, "chat", tr("显示 / 隐藏聊天模式", "Show / hide chat view"), true, None::<&str>)?;
    let prev = MenuItem::with_id(m, "prev", tr("上一首", "Previous"), true, None::<&str>)?;
    let toggle = MenuItem::with_id(m, "toggle", tr("播放 / 暂停", "Play / pause"), true, None::<&str>)?;
    let next = MenuItem::with_id(m, "next", tr("下一首", "Next"), true, None::<&str>)?;
    let quit = MenuItem::with_id(m, "quit", tr("退出 ingfy", "Quit ingfy"), true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(m)?;
    let sep2 = PredefinedMenuItem::separator(m)?;
    Menu::with_items(m, &[&show, &desk, &lock, &island, &chat, &sep1, &prev, &toggle, &next, &sep2, &quit])
}

/// 前端切换语言时调用：记下语言，并把托盘菜单换成对应语言
#[tauri::command]
fn set_language(app: AppHandle, lang: String) -> Result<(), String> {
    let en = lang == "en";
    UI_EN.store(en, std::sync::atomic::Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id("ingfy") {
        let menu = tray_menu(&app, en).map_err(|e| e.to_string())?;
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let menu = tray_menu(app, ui_en())?;
    let mut builder = TrayIconBuilder::with_id("ingfy")
        .tooltip("ingfy")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "desktop" => toggle_desktop(app),
            // 灵动岛开关存在前端设置里，交给主窗口切换（灵动岛窗口可能还没建）
            "island" => {
                let _ = app.emit("island-toggle", ());
            }
            "chat" => {
                let _ = app.emit("chat-toggle", ());
            }
            "lock" => toggle_desktop_lock(app),
            "prev" => control_async("previous"),
            "toggle" => control_async("toggle"),
            "next" => control_async("next"),
            "quit" => {
                ingclock::goodbye();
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
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

// ---------- 全局快捷键：在任何程序里都能用，组合可以在设置里改 ----------

use tauri_plugin_global_shortcut::Shortcut;

/// 现在生效的快捷键：(动作, 组合)。动作有 desktop / play / previous / next / like
static SHORTCUTS: Mutex<Vec<(String, Shortcut)>> = Mutex::new(Vec::new());
/// 设置里正在录新的组合时先停用全部快捷键，免得按下去触发了旧动作
static SHORTCUTS_SUSPENDED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 默认组合：Ctrl+Alt+L 桌面歌词，Ctrl+Alt+P 播放/暂停，Ctrl+Alt+←/→ 上一首/下一首，Ctrl+Alt+K 收藏
const DEFAULT_SHORTCUTS: [(&str, &str); 6] = [
    ("desktop", "Ctrl+Alt+KeyL"),
    ("lock", "Ctrl+Alt+KeyU"),
    ("play", "Ctrl+Alt+KeyP"),
    ("previous", "Ctrl+Alt+ArrowLeft"),
    ("next", "Ctrl+Alt+ArrowRight"),
    ("like", "Ctrl+Alt+KeyK"),
];

fn run_shortcut(app: &AppHandle, action: &str) {
    match action {
        "desktop" => toggle_desktop(app),
        "lock" => toggle_desktop_lock(app),
        "play" => control_async("toggle"),
        "previous" => {
            let _ = app.emit("shortcut", "previous");
            control_async("previous");
        }
        "next" => {
            let _ = app.emit("shortcut", "next");
            control_async("next");
        }
        // 收藏要用前端里的 Spotify 状态，交给主窗口处理
        "like" => {
            let _ = app.emit("shortcut", "like");
        }
        _ => {}
    }
}

/// 一个快捷键改完的结果：error 为空表示已生效
#[derive(serde::Serialize)]
struct ShortcutResult {
    action: String,
    error: Option<String>,
}

/// 换一套快捷键：先注销旧的，再逐个注册新的。组合写法如 "Ctrl+Alt+KeyL"，空字符串表示不用这个快捷键。
/// 某个组合被别的程序占用或写错时跳过它，其他照常生效，结果里告诉前端是哪个
fn apply_shortcuts(app: &AppHandle, bindings: &[(String, String)]) -> Vec<ShortcutResult> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let gs = app.global_shortcut();
    let mut current = SHORTCUTS.lock().unwrap_or_else(|e| e.into_inner());
    for (_, s) in current.drain(..) {
        let _ = gs.unregister(s);
    }
    let suspended = SHORTCUTS_SUSPENDED.load(std::sync::atomic::Ordering::SeqCst);
    let mut results = Vec::new();
    for (action, accel) in bindings {
        let accel = accel.trim();
        if accel.is_empty() {
            results.push(ShortcutResult { action: action.clone(), error: None });
            continue;
        }
        let error = match accel.parse::<Shortcut>() {
            Err(_) => Some("这个组合认不出来".to_string()),
            Ok(s) if current.iter().any(|(_, c)| c == &s) => Some("和另一个快捷键重复了".to_string()),
            Ok(s) => {
                // 录制中只记下来，录完再一起注册
                let r = if suspended { Ok(()) } else { gs.register(s.clone()) };
                match r {
                    Ok(()) => {
                        current.push((action.clone(), s));
                        None
                    }
                    Err(e) => {
                        eprintln!("[shortcut] 注册 {accel} 失败：{e}");
                        Some("被别的程序占用了".to_string())
                    }
                }
            }
        };
        results.push(ShortcutResult { action: action.clone(), error });
    }
    results
}

/// 设置里改了快捷键
#[tauri::command]
fn set_shortcuts(app: AppHandle, bindings: Vec<(String, String)>) -> Vec<ShortcutResult> {
    apply_shortcuts(&app, &bindings)
}

/// 设置里开始 / 结束录制新组合：录制期间所有快捷键暂时不响应
#[tauri::command]
fn suspend_shortcuts(app: AppHandle, suspended: bool) {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let was = SHORTCUTS_SUSPENDED.swap(suspended, std::sync::atomic::Ordering::SeqCst);
    if was == suspended {
        return;
    }
    let gs = app.global_shortcut();
    let current = SHORTCUTS.lock().unwrap_or_else(|e| e.into_inner());
    for (_, s) in current.iter() {
        let _ = if suspended { gs.unregister(s.clone()) } else { gs.register(s.clone()) };
    }
}

fn setup_shortcuts(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use tauri_plugin_global_shortcut::ShortcutState;
    app.handle().plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, shortcut, event| {
                if !matches!(event.state(), ShortcutState::Pressed) {
                    return;
                }
                let action = SHORTCUTS
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .iter()
                    .find(|(_, s)| s == shortcut)
                    .map(|(a, _)| a.clone());
                if let Some(action) = action {
                    run_shortcut(app, &action);
                }
            })
            .build(),
    )?;
    // 先用默认组合，主窗口打开后会按设置里存的再换一遍
    let defaults: Vec<(String, String)> = DEFAULT_SHORTCUTS.iter().map(|(a, k)| (a.to_string(), k.to_string())).collect();
    apply_shortcuts(app.handle(), &defaults);
    Ok(())
}

// ---------- SMTC 事件监听和低频校准 ----------

#[cfg(windows)]
fn spawn_media_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        smtc::init_thread();
        let mut manager = None;
        let mut wake = smtc::Changes::new();
        let mut last_now: Option<NowPlaying> = None;
        let mut artwork_key = String::new();
        let mut artwork_tries = 0u32;

        loop {
            if manager.is_none() {
                manager = smtc::manager().ok();
            }
            let session = manager.as_ref().and_then(smtc::current_session);
            wake.subscribe(manager.as_ref(), session.as_ref());
            let now = session.as_ref().and_then(|s| smtc::read_now_playing(s).ok());

            // 换歌后取封面。Spotify 的封面有时晚几百毫秒才就绪，所以失败会重试几次。
            if let (Some(s), Some(n)) = (session.as_ref(), now.as_ref()) {
                let key = n.track_key();
                if key != artwork_key {
                    artwork_key = key.clone();
                    artwork_tries = 0;
                }
                let have = app
                    .state::<AppState>()
                    .snapshot
                    .lock()
                    .unwrap()
                    .artwork
                    .as_ref()
                    .map_or(false, |a| a.track_key == key);
                if !have && artwork_tries < 8 {
                    artwork_tries += 1;
                    if let Ok(Some(data_url)) = smtc::read_artwork(s) {
                        let art = Artwork { track_key: key, data_url };
                        app.state::<AppState>().snapshot.lock().unwrap().artwork = Some(art.clone());
                        let _ = app.emit("artwork", art);
                    }
                }
            }

            if now != last_now {
                app.state::<AppState>().snapshot.lock().unwrap().now = now.clone();
                let _ = app.emit("now-playing", now.clone());
                last_now = now;
            }

            // Some players omit events. Recover with a slow watchdog and
            // short retries only while the cover is still arriving.
            let retry_art = last_now.is_some() && artwork_tries > 0 && artwork_tries < 8
                && app.state::<AppState>().snapshot.lock().unwrap().artwork.as_ref()
                    .is_none_or(|a| a.track_key != artwork_key);
            let timeout = if retry_art { 380 } else if last_now.as_ref().is_some_and(|n| n.playing) {
                1500
            } else { 4000 };
            if !wake.wait(timeout) && session.is_none() {
                manager = None;
            }
        }
    });
}

/// 把灵动岛放到主屏幕顶部正中，贴着顶边
fn place_island_window(app: &AppHandle) {
    let Some(win) = app.get_webview_window("island") else { return };
    let (Ok(Some(monitor)), Ok(size)) = (win.primary_monitor(), win.outer_size()) else { return };
    let m_pos = monitor.position();
    let x = m_pos.x + (monitor.size().width as i32 - size.width as i32) / 2;
    let _ = win.set_position(PhysicalPosition::new(x, m_pos.y));
    app.state::<AppState>().island.lock().unwrap().docked = true;
}

#[cfg(windows)]
fn left_button_down() -> bool {
    // 最高位是 1 表示鼠标左键现在按着
    unsafe { (windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(0x01) as u16 & 0x8000) != 0 }
}
#[cfg(not(windows))]
fn left_button_down() -> bool {
    false
}

/// 鼠标在屏幕上的位置（物理像素）
#[cfg(windows)]
fn cursor_position() -> Option<(i32, i32)> {
    let mut p = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut p) }.ok()?;
    Some((p.x, p.y))
}
#[cfg(not(windows))]
fn cursor_position() -> Option<(i32, i32)> {
    None
}

/// 拖动结束后：离屏幕顶边很近就吸上去（变成刘海形状），并告诉前端现在贴没贴边
fn settle_island(app: &AppHandle, win: &WebviewWindow) {
    let (Ok(pos), Ok(Some(monitor))) = (win.outer_position(), win.current_monitor()) else { return };
    let top = monitor.position().y;
    let snap = (24.0 * monitor.scale_factor()) as i32;
    let docked = pos.y - top < snap;
    if docked && pos.y != top {
        let _ = win.set_position(PhysicalPosition::new(pos.x, top));
    }
    let changed = {
        let state = app.state::<AppState>();
        let mut st = state.island.lock().unwrap();
        let changed = st.docked != docked;
        st.docked = docked;
        changed
    };
    if changed {
        let _ = app.emit("island-dock", docked);
    }
}

/// 灵动岛的后台线程：拖完后吸附顶边；锁定时看鼠标在不在岛上，在就让它隐身
fn spawn_island_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(50));
        let (visible, locked, last_move) = {
            let state = app.state::<AppState>();
            let st = state.island.lock().unwrap();
            (st.visible, st.locked, st.last_move)
        };
        if !visible {
            std::thread::sleep(std::time::Duration::from_millis(450));
            continue;
        }
        let Some(win) = app.get_webview_window("island") else { continue };
        if let Some(t) = last_move {
            if t.elapsed() >= std::time::Duration::from_millis(150) && !left_button_down() {
                app.state::<AppState>().island.lock().unwrap().last_move = None;
                settle_island(&app, &win);
            }
        }
        if locked {
            let inside = match (cursor_position(), win.outer_position(), win.outer_size()) {
                (Some((x, y)), Ok(p), Ok(s)) => x >= p.x && x < p.x + s.width as i32 && y >= p.y && y < p.y + s.height as i32,
                _ => false,
            };
            let changed = {
                let state = app.state::<AppState>();
                let mut st = state.island.lock().unwrap();
                let changed = st.hover != inside;
                st.hover = inside;
                changed
            };
            if changed {
                let _ = app.emit("island-hover", inside);
            }
        }
    });
}

/// 把桌面歌词窗口放到主屏幕底部居中
fn place_desktop_window(app: &AppHandle) {
    let Some(win) = app.get_webview_window("desktop") else { return };
    if let Some(pos) = saved_desktop_pos(app, &win) {
        let _ = win.set_position(pos);
        return;
    }
    let (Ok(Some(monitor)), Ok(size)) = (win.primary_monitor(), win.outer_size()) else { return };
    let m_pos = monitor.position();
    let m_size = monitor.size();
    let margin = (110.0 * monitor.scale_factor()) as i32;
    let x = m_pos.x + (m_size.width as i32 - size.width as i32) / 2;
    let y = m_pos.y + m_size.height as i32 - size.height as i32 - margin;
    let _ = win.set_position(PhysicalPosition::new(x, y));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    diagnostics::init();
    tauri::Builder::default()
        // 已经开着的时候再启动一次：不开第二个，直接把已有的主窗口叫出来
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        // 开机自启时带上 --autostart，启动后只显示桌面歌词、主窗口留在托盘
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState::default())
        .manage(audio::Consumers::default())
        // 点主窗口的关闭按钮：缩到托盘继续运行（桌面歌词和快捷键都还在），从托盘菜单退出
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<audio::Consumers>().set(window.label(), false);
            }
            // 灵动岛被拖动：记下时间，停下来后再判断要不要吸附顶边
            if window.label() == "island" {
                if let tauri::WindowEvent::Moved(_) = event {
                    window.state::<AppState>().island.lock().unwrap().last_move = Some(std::time::Instant::now());
                }
            }
            // 桌面歌词被拖动或改了大小：记下位置，下次打开还在这里
            if window.label() == "desktop" {
                if let tauri::WindowEvent::Moved(pos) = event {
                    if window.is_visible().unwrap_or(false) {
                        save_desktop_pos(window.app_handle(), pos.x, pos.y);
                    }
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // 主窗口：留在托盘还是退出，由前端按设置决定（第一次会问一下）
                if window.label() == "main" {
                    api.prevent_close();
                    if window.emit_to("main", "main-close-requested", ()).is_err() {
                        let _ = window.hide();
                    }
                }
                // 聊天窗口关掉只是藏起来，通知主窗口把设置里的开关也关上
                if window.label() == "chat" {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.app_handle().emit("chat-closed", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            media_control,
            media_seek,
            fetch_lyrics,
            spotify_status,
            spotify_storage_warning,
            diagnostics::report_fault,
            diagnostics::backup_settings,
            diagnostics::read_settings_backup,
            spotify_login,
            spotify_logout,
            spotify_liked,
            spotify_set_liked,
            spotify_library,
            spotify_search,
            spotify_play,
            spotify_now_list,
            spotify_play_track,
            spotify_context_tracks,
            set_desktop_locked,
            set_desktop_visible,
            island_set,
            island_layout,
            chat_set,
            quit_app,
            desktop_fit,
            set_shortcuts,
            suspend_shortcuts,
            set_light_response,
            audio::audio_demand,
            on_battery,
            cache_size,
            clear_cache,
            lyrics_options,
            lyrics_by_id,
            save_share_image,
            reveal_path,
            autostart_enabled,
            set_autostart,
            check_update,
            install_update,
            spotify_client_get,
            spotify_client_set,
            open_url,
            set_language,
            ingclock::ingclock_status,
            ingclock::ingclock_command
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            // 读取之前保存的 Spotify 登录状态
            if let Ok(dir) = app.path().app_config_dir() {
                let path = dir.join("spotify.json");
                let state = app.state::<AppState>();
                match credentials::load_tokens(&path) {
                    Ok(saved) => *state.spotify.lock().unwrap() = saved,
                    Err(msg) => *state.storage_warning.lock().unwrap() = Some(msg.into()),
                }
                *state.client_id.lock().unwrap() = spotify::load_client_id(&dir.join("spotify_client.txt"));
                *state.client_path.lock().unwrap() = dir.join("spotify_client.txt");
                *state.tokens_path.lock().unwrap() = path;
            }
            // 桌面歌词和灵动岛的窗口这里不建，第一次打开时才建（见 ensure_window）
            reap_hidden_windows(handle.clone());
            spawn_island_watcher(handle.clone());
            // 告诉 ingclock 灵动岛开没开（开着时番茄显示在灵动岛上，ingclock 的小组件让位）
            ingclock::spawn_heartbeat(handle.clone());
            if let Err(e) = setup_tray(app) {
                eprintln!("[tray] 创建托盘图标失败：{e}");
            }
            if let Err(e) = setup_shortcuts(app) {
                eprintln!("[shortcut] 初始化失败：{e}");
            }
            // 主窗口在配置里默认隐藏，免得开机自启时闪一下
            if std::env::args().any(|a| a == "--autostart") {
                if let Err(e) = show_desktop(&handle, true) {
                    eprintln!("[desktop] {e}");
                }
            } else {
                show_main(&handle);
            }
            // 拾音：采集系统声音做频谱，驱动拾音灯
            audio::start(handle.clone());
            #[cfg(windows)]
            spawn_media_watcher(handle);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("ingfy 启动失败");
}

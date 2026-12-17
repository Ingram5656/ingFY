mod audio;
mod credentials;
mod diagnostics;
mod ing_link;
mod ingclock;
mod lyrics;
mod lyric_request;
mod media;
mod players;
mod spotify;
#[cfg(windows)]
mod smtc;
mod app_windows;
mod spotify_cmd;
mod maintenance;
mod tray;
mod shortcuts;
#[cfg(windows)]
mod watcher;

use media::{Artwork, NowPlaying, Snapshot};
use spotify::{AccountStatus, Tokens};
use std::path::PathBuf;
use std::sync::Mutex;

use app_windows::*;
use tray::*;
use shortcuts::*;
#[cfg(windows)]
use watcher::*;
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
    source_app: Option<String>,
) -> Result<Option<lyrics::LyricsResult>, String> {
    let key = lyric_request::Key::Track(title.clone(), artist.clone(), album.clone(), duration_ms);
    let player = players::identify(source_app.as_deref().unwrap_or(""));
    state.lyrics.get(key, || async {
        lyrics::fetch(&title, &artist, &album, duration_ms, player).await.map_err(|e| e.to_string())
    }).await
}

/// 关掉主窗口时前端让它留在托盘还是直接退出
#[tauri::command]
fn quit_app(app: AppHandle) {
    ingclock::goodbye();
    app.exit(0);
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

/// 界面语言是不是英文（前端在设置里切换时通知过来），托盘菜单和登录回调页用
pub(crate) static UI_EN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub(crate) fn ui_en() -> bool {
    UI_EN.load(std::sync::atomic::Ordering::Relaxed)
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
            spotify_cmd::spotify_status,
            spotify_cmd::spotify_storage_warning,
            diagnostics::report_fault,
            diagnostics::backup_settings,
            diagnostics::read_settings_backup,
            spotify_cmd::spotify_login,
            spotify_cmd::spotify_logout,
            spotify_cmd::spotify_liked,
            spotify_cmd::spotify_set_liked,
            spotify_cmd::spotify_library,
            spotify_cmd::spotify_search,
            spotify_cmd::spotify_play,
            spotify_cmd::spotify_now_list,
            spotify_cmd::spotify_play_track,
            spotify_cmd::spotify_context_tracks,
            app_windows::set_desktop_locked,
            app_windows::set_desktop_visible,
            app_windows::island_set,
            app_windows::island_layout,
            app_windows::chat_set,
            quit_app,
            app_windows::desktop_fit,
            shortcuts::set_shortcuts,
            shortcuts::suspend_shortcuts,
            set_light_response,
            audio::audio_demand,
            on_battery,
            maintenance::cache_size,
            maintenance::clear_cache,
            lyrics_options,
            lyrics_by_id,
            maintenance::save_share_image,
            maintenance::reveal_path,
            maintenance::autostart_enabled,
            maintenance::set_autostart,
            maintenance::check_update,
            maintenance::install_update,
            spotify_cmd::spotify_client_get,
            spotify_cmd::spotify_client_set,
            maintenance::open_url,
            tray::set_language,
            players::netease_hint,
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

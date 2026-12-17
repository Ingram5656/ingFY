//! 桌面歌词、灵动岛、聊天模式这几个小窗口：建窗口、显示隐藏、记位置、灵动岛吸附顶边，以及把主窗口叫出来。

use super::*;

/// 锁定后桌面歌词窗口鼠标穿透，只能从主窗口解锁
#[tauri::command]
pub fn set_desktop_locked(app: AppHandle, locked: bool) -> Result<(), String> {
    lock_desktop(&app, locked)
}

/// 锁定 / 解锁桌面歌词：锁定后鼠标点穿、不能拖。窗口还没建的话先记着，建的时候会照这个状态设
pub(crate) fn lock_desktop(app: &AppHandle, locked: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("desktop") {
        win.set_ignore_cursor_events(locked)
            .map_err(|e| e.to_string())?;
    }
    app.state::<AppState>().snapshot.lock().unwrap().desktop_locked = locked;
    app.emit("desktop-locked", locked).map_err(|e| e.to_string())
}

/// 托盘和快捷键用：锁着就解锁，没锁就锁上
pub(crate) fn toggle_desktop_lock(app: &AppHandle) {
    let locked = app.state::<AppState>().snapshot.lock().unwrap().desktop_locked;
    let _ = lock_desktop(app, !locked);
}

pub(crate) fn desktop_pos_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("desktop-position.txt"))
}

pub(crate) fn save_desktop_pos(app: &AppHandle, x: i32, y: i32) {
    let Some(path) = desktop_pos_path(app) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, format!("{x},{y}"));
}

/// 上次的位置。那块屏幕现在不在了（比如拔了副屏）就当没有
pub(crate) fn saved_desktop_pos(app: &AppHandle, win: &WebviewWindow) -> Option<PhysicalPosition<i32>> {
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

/// 灵动岛显示 / 隐藏、锁定 / 不锁定。返回现在是不是贴在顶边。
/// 第一次显示时才创建窗口（所以是异步命令：Windows 上不能在同步命令里建窗口）
#[tauri::command]
pub async fn island_set(app: AppHandle, visible: bool, locked: bool) -> Result<bool, String> {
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
pub async fn chat_set(app: AppHandle, visible: bool) -> Result<(), String> {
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
pub fn island_layout(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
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
pub fn desktop_fit(app: AppHandle, height: f64) -> Result<(), String> {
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
pub async fn set_desktop_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    show_desktop(&app, visible)
}

pub(crate) fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

// Serialize show/hide with expiry. Never acquire this lock in a UI callback.
pub(crate) static WINDOW_LIFETIME: Mutex<()> = Mutex::new(());

pub(crate) fn reap_hidden_windows(app: AppHandle) {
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
pub(crate) fn ensure_window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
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
pub(crate) fn show_desktop(app: &AppHandle, visible: bool) -> Result<(), String> {
    let _guard = WINDOW_LIFETIME.lock().unwrap_or_else(|e| e.into_inner());
    if visible {
        ensure_window(app, "desktop")?.show().map_err(|e| e.to_string())?;
    } else if let Some(win) = app.get_webview_window("desktop") {
        win.hide().map_err(|e| e.to_string())?;
    }
    app.emit("desktop-visible", visible).map_err(|e| e.to_string())
}

/// 托盘和快捷键用：这两处是事件回调，建窗口要放到单独的线程里
pub(crate) fn toggle_desktop(app: &AppHandle) {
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

/// 把灵动岛放到主屏幕顶部正中，贴着顶边
pub(crate) fn place_island_window(app: &AppHandle) {
    let Some(win) = app.get_webview_window("island") else { return };
    let (Ok(Some(monitor)), Ok(size)) = (win.primary_monitor(), win.outer_size()) else { return };
    let m_pos = monitor.position();
    let x = m_pos.x + (monitor.size().width as i32 - size.width as i32) / 2;
    let _ = win.set_position(PhysicalPosition::new(x, m_pos.y));
    app.state::<AppState>().island.lock().unwrap().docked = true;
}

#[cfg(windows)]
pub(crate) fn left_button_down() -> bool {
    // 最高位是 1 表示鼠标左键现在按着
    unsafe { (windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(0x01) as u16 & 0x8000) != 0 }
}

#[cfg(not(windows))]
pub(crate) fn left_button_down() -> bool {
    false
}

/// 鼠标在屏幕上的位置（物理像素）
#[cfg(windows)]
pub(crate) fn cursor_position() -> Option<(i32, i32)> {
    let mut p = windows::Win32::Foundation::POINT::default();
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut p) }.ok()?;
    Some((p.x, p.y))
}

#[cfg(not(windows))]
pub(crate) fn cursor_position() -> Option<(i32, i32)> {
    None
}

/// 拖动结束后：离屏幕顶边很近就吸上去（变成刘海形状），并告诉前端现在贴没贴边
pub(crate) fn settle_island(app: &AppHandle, win: &WebviewWindow) {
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
pub(crate) fn spawn_island_watcher(app: AppHandle) {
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
pub(crate) fn place_desktop_window(app: &AppHandle) {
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

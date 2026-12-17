//! 托盘图标和它的右键菜单（跟着界面语言切换中英文）。

use super::*;

pub(crate) fn control_async(action: &'static str) {
    std::thread::spawn(move || {
        let _ = do_control(action);
    });
}

pub(crate) fn tray_menu<R: tauri::Runtime, M: Manager<R>>(m: &M, en: bool) -> tauri::Result<tauri::menu::Menu<R>> {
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
pub fn set_language(app: AppHandle, lang: String) -> Result<(), String> {
    let en = lang == "en";
    UI_EN.store(en, std::sync::atomic::Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id("ingfy") {
        let menu = tray_menu(&app, en).map_err(|e| e.to_string())?;
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub(crate) fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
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

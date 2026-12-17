//! 认出正在放歌的是哪个播放器（看系统媒体控件给的应用 ID），以及网易云电脑版读不到时的提示。
//!
//! 应用 ID 的写法：
//! - Spotify：桌面版 `Spotify.exe`，商店版 `SpotifyAB.SpotifyMusic_…`
//! - QQ 音乐：`QQMusic.exe`
//! - 网易云音乐：装了 InfLink-rs 插件的电脑版是 `cloudmusic.exe`，商店版是 `1F8B0F94.122165AE053F_…`
//!
//! 网易云电脑版本身不接系统媒体控件，要装 BetterNCM 的 InfLink-rs 插件才读得到。

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Player {
    Spotify,
    QQMusic,
    NetEase,
    Other,
}

pub fn identify(source_app: &str) -> Player {
    let s = source_app.to_ascii_lowercase();
    if s.contains("spotify") {
        Player::Spotify
    } else if s.contains("qqmusic") {
        Player::QQMusic
    } else if s.contains("cloudmusic") || s.contains("netease") || s.contains("1f8b0f94.122165ae053f") {
        Player::NetEase
    } else {
        Player::Other
    }
}

/// 网易云音乐电脑版开着，但系统媒体控件里没有它：多半是没装 InfLink-rs 插件，界面上提示一下
#[tauri::command]
pub async fn netease_hint() -> bool {
    tauri::async_runtime::spawn_blocking(check).await.unwrap_or(false)
}

#[cfg(windows)]
fn check() -> bool {
    crate::smtc::init_thread();
    process_running("cloudmusic.exe") && !crate::smtc::session_apps().iter().any(|a| identify(a) == Player::NetEase)
}

#[cfg(not(windows))]
fn check() -> bool {
    false
}

#[cfg(windows)]
fn process_running(exe: &str) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return false;
        };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = false;
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                if String::from_utf16_lossy(&entry.szExeFile[..len]).eq_ignore_ascii_case(exe) {
                    found = true;
                    break;
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_players() {
        assert_eq!(identify("Spotify.exe"), Player::Spotify);
        assert_eq!(identify("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"), Player::Spotify);
        assert_eq!(identify("QQMusic.exe"), Player::QQMusic);
        assert_eq!(identify("cloudmusic.exe"), Player::NetEase);
        assert_eq!(identify("1F8B0F94.122165AE053F_j2p0p5q0044a6!App"), Player::NetEase);
        assert_eq!(identify("chrome.exe"), Player::Other);
        assert_eq!(identify(""), Player::Other);
    }
}

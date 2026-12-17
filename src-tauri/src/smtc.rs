//! Windows 系统媒体传输控件（SMTC）：读取正在播放、控制播放。
//! Spotify、网易云、QQ 音乐、浏览器等只要接入了系统媒体控件都能读到。

use crate::media::NowPlaying;
use base64::Engine;
use windows::core::Result;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::DataReader;

/// WinRT 的 TimeSpan / DateTime 单位是 100 纳秒
const TICKS_PER_MS: i64 = 10_000;
/// 1601-01-01 到 1970-01-01 的毫秒数
const EPOCH_DIFF_MS: i64 = 11_644_473_600_000;

/// 每个调用 WinRT 的线程先初始化一次（多线程套间）。重复调用无害。
pub fn init_thread() {
    unsafe {
        let _ = windows::Win32::System::WinRT::RoInitialize(
            windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
        );
    }
}

pub fn manager() -> Result<Manager> {
    Manager::RequestAsync()?.get()
}

/// 现在所有接入了系统媒体控件的应用（应用 ID），不只是当前那一个
pub fn session_apps() -> Vec<String> {
    let Ok(sessions) = manager().and_then(|m| m.GetSessions()) else { return vec![] };
    let n = sessions.Size().unwrap_or(0);
    (0..n)
        .filter_map(|i| sessions.GetAt(i).ok()?.SourceAppUserModelId().ok().map(|s| s.to_string()))
        .collect()
}

pub fn current_session(manager: &Manager) -> Option<Session> {
    manager.GetCurrentSession().ok()
}

pub fn read_now_playing(session: &Session) -> Result<NowPlaying> {
    let props = session.TryGetMediaPropertiesAsync()?.get()?;
    let timeline = session.GetTimelineProperties()?;
    let info = session.GetPlaybackInfo()?;

    let start = timeline.StartTime()?.Duration / TICKS_PER_MS;
    let end = timeline.EndTime()?.Duration / TICKS_PER_MS;
    let position = timeline.Position()?.Duration / TICKS_PER_MS;
    let updated = timeline.LastUpdatedTime()?.UniversalTime / TICKS_PER_MS - EPOCH_DIFF_MS;

    Ok(NowPlaying {
        title: props.Title()?.to_string(),
        artist: props.Artist()?.to_string(),
        album: props.AlbumTitle()?.to_string(),
        duration_ms: (end - start).max(0),
        position_ms: (position - start).max(0),
        updated_at_ms: updated,
        playing: info.PlaybackStatus()? == Status::Playing,
        source_app: session.SourceAppUserModelId()?.to_string(),
    })
}

/// 读取封面并转成 data URL。没有封面时返回 Ok(None)。
pub fn read_artwork(session: &Session) -> Result<Option<String>> {
    let props = session.TryGetMediaPropertiesAsync()?.get()?;
    let thumb = match props.Thumbnail() {
        Ok(t) => t,
        Err(_) => return Ok(None),
    };
    let stream = thumb.OpenReadAsync()?.get()?;
    let size = stream.Size()?;
    if size == 0 || size > 16 * 1024 * 1024 {
        return Ok(None);
    }
    let size = size as u32;
    let reader = DataReader::CreateDataReader(&stream)?;
    reader.LoadAsync(size)?.get()?;
    let mut buf = vec![0u8; size as usize];
    reader.ReadBytes(&mut buf)?;

    let mime = stream
        .ContentType()
        .map(|s| s.to_string())
        .unwrap_or_default();
    let mime = if mime.is_empty() { "image/png".to_string() } else { mime };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
    Ok(Some(format!("data:{mime};base64,{b64}")))
}

/// Keep WinRT subscriptions on the watcher thread. Callbacks only wake it.
/// A bounded queue coalesces bursts of related timeline and playback events.
pub struct Changes {
    tx: std::sync::mpsc::SyncSender<()>,
    rx: std::sync::mpsc::Receiver<()>,
    manager: Option<Manager>,
    session: Option<Session>,
    disconnect_manager: Vec<Box<dyn FnOnce()>>,
    disconnect_session: Vec<Box<dyn FnOnce()>>,
}

impl Changes {
    pub fn new() -> Self {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        Self { tx, rx, manager: None, session: None, disconnect_manager: vec![], disconnect_session: vec![] }
    }

    pub fn subscribe(&mut self, manager: Option<&Manager>, session: Option<&Session>) {
        use windows::Foundation::TypedEventHandler;
        macro_rules! watch {
            ($owner:expr, $list:expr, $add:ident, $remove:ident) => {{
                let tx = self.tx.clone();
                let handler = TypedEventHandler::new(move |_, _| {
                    let _ = tx.try_send(());
                    Ok(())
                });
                if let Ok(token) = $owner.$add(&handler) {
                    let source = $owner.clone();
                    $list.push(Box::new(move || { let _ = source.$remove(token); }));
                }
            }};
        }
        if self.manager.as_ref() != manager {
            for off in self.disconnect_manager.drain(..) { off(); }
            self.manager = manager.cloned();
            if let Some(m) = manager {
                watch!(m, self.disconnect_manager, CurrentSessionChanged, RemoveCurrentSessionChanged);
                watch!(m, self.disconnect_manager, SessionsChanged, RemoveSessionsChanged);
            }
        }
        if self.session.as_ref() != session {
            for off in self.disconnect_session.drain(..) { off(); }
            self.session = session.cloned();
            if let Some(s) = session {
                watch!(s, self.disconnect_session, MediaPropertiesChanged, RemoveMediaPropertiesChanged);
                watch!(s, self.disconnect_session, PlaybackInfoChanged, RemovePlaybackInfoChanged);
                watch!(s, self.disconnect_session, TimelinePropertiesChanged, RemoveTimelinePropertiesChanged);
            }
        }
    }

    pub fn wait(&self, millis: u64) -> bool {
        use std::time::Duration;
        if self.rx.recv_timeout(Duration::from_millis(millis)).is_err() { return false; }
        std::thread::sleep(Duration::from_millis(65));
        let _ = self.rx.try_recv();
        true
    }
}

/// action: "toggle" | "pause" | "next" | "previous"
pub fn control(action: &str) -> Result<bool> {
    let session = manager()?.GetCurrentSession()?;
    let op = match action {
        "toggle" => session.TryTogglePlayPauseAsync()?,
        "pause" => session.TryPauseAsync()?,
        "next" => session.TrySkipNextAsync()?,
        "previous" => session.TrySkipPreviousAsync()?,
        _ => return Ok(false),
    };
    op.get()
}

/// 跳转到指定位置（毫秒）
pub fn seek(position_ms: i64) -> Result<bool> {
    let session = manager()?.GetCurrentSession()?;
    session
        .TryChangePlaybackPositionAsync(position_ms.max(0) * TICKS_PER_MS)?
        .get()
}

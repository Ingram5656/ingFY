//! 后台盯着系统媒体控件：歌曲、进度、封面一变就推给前端。

use super::*;

pub(crate) fn spawn_media_watcher(app: AppHandle) {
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

//! One in-flight lookup per song across WebViews. Retain a small number of
//! recent successes briefly for windows opening mid-song. Never cache errors.
use super::lyrics::LyricsResult;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::OnceCell;

type Reply = Result<Option<LyricsResult>, String>;

#[derive(PartialEq)]
pub enum Key {
    Track(String, String, String, i64),
    Selected(String, String),
}

struct Lookup {
    key: Key,
    created: Instant,
    reply: OnceCell<Reply>,
}

#[derive(Default)]
pub struct SharedLyrics(Mutex<Vec<Arc<Lookup>>>);

impl SharedLyrics {
    pub async fn get<F, Fut>(&self, key: Key, fetch: F) -> Reply
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Reply>,
    {
        let lookup = {
            let mut requests = self.0.lock().unwrap_or_else(|e| e.into_inner());
            requests.retain(|r| {
                r.created.elapsed() < Duration::from_secs(60)
                    && !matches!(r.reply.get(), Some(Err(_) | Ok(None)))
            });
            if let Some(existing) = requests.iter().find(|r| r.key == key) {
                existing.clone()
            } else {
                if requests.len() >= 6 {
                    requests.remove(0);
                }
                let entry = Arc::new(Lookup {
                    key,
                    created: Instant::now(),
                    reply: OnceCell::new(),
                });
                requests.push(entry.clone());
                entry
            }
        };
        lookup.reply.get_or_init(fetch).await.clone()
    }

    pub fn clear(&self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reuses_success_but_allows_retry_after_failure_or_clear() {
        tauri::async_runtime::block_on(async {
            let cache = SharedLyrics::default();
            let key = || Key::Selected("test".into(), "1".into());
            let fetch = || async {
                Ok(Some(LyricsResult {
                    source: "test".into(),
                    synced: None,
                    plain: None,
                    yrc: None,
                    translation: None,
                    romaji: None,
                    instrumental: true,
                }))
            };
            assert!(cache
                .get(key(), || async { Err("offline".into()) })
                .await
                .is_err());
            assert!(cache.get(key(), fetch).await.unwrap().is_some());
            assert!(cache
                .get(key(), || async { panic!("duplicate lookup") })
                .await
                .is_ok());
            cache.clear();
            assert!(cache
                .get(key(), || async { Ok(None) })
                .await
                .unwrap()
                .is_none());
        });
    }
}

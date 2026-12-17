//! 歌词源：网易云音乐、QQ 音乐、LRCLIB，按正在用的播放器排先后。
//! - 在 QQ 音乐里放歌：先找 QQ 音乐（和它自己的时间轴最对得上），再找网易云、LRCLIB
//! - 其他播放器：先找网易云（有逐字歌词和翻译），再找 QQ 音乐、LRCLIB
//!
//! 网易云没有公开的官方接口，这里用的是网页版自己调用的两个接口：
//! - `/api/cloudsearch/pc`：搜歌，海外 IP 也返回明文结果
//! - `/api/song/lyric/v1`：按歌曲 id 取歌词，含 lrc（逐行）、yrc（逐字）、tlyric（翻译）、romalrc（罗马音）
//! QQ 音乐同样是网页版的接口（见下面的 qq 模块），只取逐行歌词和翻译。
//! 接口如果哪天变了，这里失败会自动换下一个歌词源，不影响使用。

use crate::players::Player;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsResult {
    /// LRC 格式的逐行同步歌词
    pub synced: Option<String>,
    pub plain: Option<String>,
    /// 网易云 YRC 逐字歌词：`[行开始,行时长](字开始,字时长,0)字…`
    pub yrc: Option<String>,
    /// 翻译歌词，LRC 格式
    pub translation: Option<String>,
    /// 罗马音（日语歌常有），LRC 格式
    pub romaji: Option<String>,
    pub instrumental: bool,
    pub source: String,
}

impl LyricsResult {
    fn has_synced(&self) -> bool {
        self.synced.is_some() || self.yrc.is_some()
    }
    fn has_any(&self) -> bool {
        self.has_synced() || self.plain.is_some() || self.instrumental
    }
}

fn non_empty(s: Option<String>) -> Option<String> {
    s.filter(|s| !s.trim().is_empty())
}

/// 去掉 Spotify 常见的版本后缀，提高命中率，比如 "Song - Remastered 2011"
fn clean_title(title: &str) -> String {
    let lower = title.to_ascii_lowercase();
    for marker in [" - remaster", " - live", " - radio edit", " - mono", " - stereo", " - single version", " - original mix"] {
        if let Some(idx) = lower.find(marker) {
            return title[..idx].trim().to_string();
        }
    }
    title.trim().to_string()
}

fn is_live(title: &str) -> bool {
    title.contains("现场") || title.split(|c: char| !c.is_alphanumeric()).any(|word| word.eq_ignore_ascii_case("live"))
}

pub async fn fetch(
    title: &str,
    artist: &str,
    album: &str,
    duration_ms: i64,
    player: Player,
) -> Result<Option<LyricsResult>, reqwest::Error> {
    let search_title = clean_title(title);
    let order: [&str; 2] = if player == Player::QQMusic { ["qq", "netease"] } else { ["netease", "qq"] };

    // 1. 网易云和 QQ 音乐（按播放器排先后）：有逐字或逐行歌词就直接用；
    //    只有纯文本（或标了纯音乐）的先记着，后面都没有同步歌词时再用它
    let mut fallback: Option<LyricsResult> = None;
    for source in order {
        let got = match source {
            "qq" => qq::fetch(title, artist, duration_ms).await,
            _ => netease::fetch(title, artist, duration_ms).await,
        };
        match got {
            Ok(Some(r)) if r.has_synced() => return Ok(Some(r)),
            Ok(r) => fallback = fallback.or(r),
            Err(e) => eprintln!("[lyrics] {source} 失败，换下一个：{e}"),
        }
    }

    // 2. LRCLIB；前面只有纯文本时，LRCLIB 有同步歌词就优先用 LRCLIB
    let lr = lrclib(if is_live(title) { title } else { &search_title }, artist, album, duration_ms).await;
    match lr {
        Ok(Some(r)) if r.has_synced() => Ok(Some(r)),
        Ok(r) => Ok(fallback.or(r)),
        Err(e) => {
            if fallback.is_some() {
                Ok(fallback)
            } else {
                Err(e)
            }
        }
    }
}

// ---------------------------------------------------------------- 手动换歌词

/// "换一个歌词"列表里的一项
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricOption {
    /// "netease" / "qq" / "lrclib"
    pub source: String,
    pub id: String,
    pub name: String,
    pub artists: String,
    pub duration_ms: i64,
    /// LRCLIB 能提前知道有没有时间轴；网易云要取了才知道，为 None
    pub synced: Option<bool>,
}

/// 网易云和 LRCLIB 各取最多 10 个候选，按和当前歌曲的相似度排好
/// "换一个歌词"的搜索结果：候选列表，加上这次没连上的歌词源
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionsReport {
    pub options: Vec<LyricOption>,
    /// 请求失败（断网、超时、对方返回错误）的歌词源："netease" / "qq" / "lrclib"。
    /// 和"搜到了但没有结果"分开，界面才能告诉用户是连不上，而不是歌词库里没有
    pub failed: Vec<String>,
}

pub async fn options(title: &str, artist: &str, duration_ms: i64) -> OptionsReport {
    let title = clean_title(title);
    let mut report = OptionsReport { options: Vec::new(), failed: Vec::new() };
    match netease::options(&title, artist, duration_ms).await {
        Ok(v) => report.options.extend(v),
        Err(e) => {
            eprintln!("[lyrics] 网易云候选失败：{e}");
            report.failed.push("netease".into());
        }
    }
    match qq::options(&title, artist, duration_ms).await {
        Ok(v) => report.options.extend(v),
        Err(e) => {
            eprintln!("[lyrics] QQ 音乐候选失败：{e}");
            report.failed.push("qq".into());
        }
    }
    match lrclib_options(&title, artist).await {
        Ok(v) => report.options.extend(v),
        Err(e) => {
            eprintln!("[lyrics] LRCLIB 候选失败：{e}");
            report.failed.push("lrclib".into());
        }
    }
    report
}

/// 按用户选定的候选取歌词
pub async fn fetch_by(source: &str, id: &str) -> Result<Option<LyricsResult>, reqwest::Error> {
    match source {
        "qq" => qq::fetch_by_mid(id).await,
        "netease" => match id.parse::<i64>() {
            Ok(n) => netease::fetch_by_id(n).await,
            Err(_) => Ok(None),
        },
        "lrclib" => {
            let client = reqwest::Client::builder()
                .user_agent("ingfy/1.0 (desktop lyrics app)")
                .timeout(Duration::from_secs(10))
                .build()?;
            let resp = client.get(format!("https://lrclib.net/api/get/{id}")).send().await?;
            if !resp.status().is_success() {
                return Ok(None);
            }
            let item: LrcLibItem = resp.json().await?;
            let r: LyricsResult = item.into();
            Ok(if r.has_any() { Some(r) } else { None })
        }
        _ => Ok(None),
    }
}

async fn lrclib_options(title: &str, artist: &str) -> Result<Vec<LyricOption>, reqwest::Error> {
    let client = reqwest::Client::builder()
        .user_agent("ingfy/1.0 (desktop lyrics app)")
        .timeout(Duration::from_secs(10))
        .build()?;
    let resp = client
        .get("https://lrclib.net/api/search")
        .query(&[("track_name", title), ("artist_name", artist)])
        .send()
        .await?
        .error_for_status()?;
    let items: Vec<LrcLibItem> = resp.json().await?;
    Ok(items
        .into_iter()
        .filter(|i| i.id.is_some())
        .take(10)
        .map(|i| LyricOption {
            source: "lrclib".into(),
            id: i.id.unwrap_or_default().to_string(),
            name: i.track_name.clone().unwrap_or_default(),
            artists: i.artist_name.clone().unwrap_or_default(),
            duration_ms: (i.duration.unwrap_or(0.0) * 1000.0) as i64,
            synced: Some(i.synced_lyrics.as_deref().map_or(false, |s| !s.trim().is_empty())),
        })
        .collect())
}

// ---------------------------------------------------------------- LRCLIB

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrcLibItem {
    id: Option<i64>,
    track_name: Option<String>,
    artist_name: Option<String>,
    synced_lyrics: Option<String>,
    plain_lyrics: Option<String>,
    instrumental: Option<bool>,
    duration: Option<f64>,
}

impl From<LrcLibItem> for LyricsResult {
    fn from(i: LrcLibItem) -> Self {
        LyricsResult {
            synced: non_empty(i.synced_lyrics),
            plain: non_empty(i.plain_lyrics),
            yrc: None,
            translation: None,
            romaji: None,
            instrumental: i.instrumental.unwrap_or(false),
            source: "LRCLIB".into(),
        }
    }
}

async fn lrclib(title: &str, artist: &str, album: &str, duration_ms: i64) -> Result<Option<LyricsResult>, reqwest::Error> {
    let client = reqwest::Client::builder()
        .user_agent("ingfy/1.0 (desktop lyrics app)")
        .timeout(Duration::from_secs(10))
        .build()?;
    let secs = (duration_ms as f64 / 1000.0).round() as i64;

    // 精确匹配
    let mut query: Vec<(&str, String)> = vec![("track_name", title.to_string()), ("artist_name", artist.to_string())];
    if !album.is_empty() {
        query.push(("album_name", album.to_string()));
    }
    if secs > 0 {
        query.push(("duration", secs.to_string()));
    }
    let resp = client.get("https://lrclib.net/api/get").query(&query).send().await?;
    if resp.status().is_success() {
        let item: LrcLibItem = resp.json().await?;
        let result: LyricsResult = item.into();
        if result.has_any() {
            return Ok(Some(result));
        }
    }

    // 模糊搜索，挑时长最接近且有同步歌词的
    let resp = client
        .get("https://lrclib.net/api/search")
        .query(&[("track_name", title), ("artist_name", artist)])
        .send()
        .await?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    let items: Vec<LrcLibItem> = resp.json().await?;
    let best = items
        .into_iter()
        .filter(|i| i.synced_lyrics.as_deref().map_or(false, |s| !s.trim().is_empty()))
        .min_by_key(|i| ((i.duration.unwrap_or(0.0) - secs as f64).abs() * 1000.0) as i64);
    Ok(best.map(Into::into))
}

// ---------------------------------------------------------------- QQ 音乐

/// QQ 音乐网页版的两个接口：
/// - `c.y.qq.com/soso/fcgi-bin/client_search_cp`：搜歌
/// - `c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg`：按歌曲 mid 取歌词，lyric（逐行）和 trans（翻译）都是 base64
///
/// 打分沿用网易云那一套：先把 QQ 的搜索结果换成网易云的字段写法（id、name、ar、dt），再交给 netease::score。
mod qq {
    use super::*;
    use base64::Engine;

    const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

    fn client() -> Result<reqwest::Client, reqwest::Error> {
        reqwest::Client::builder().user_agent(UA).timeout(Duration::from_secs(8)).build()
    }

    /// 一首搜索结果：mid 是取歌词用的，shaped 是换成网易云写法的（给 netease::score 打分）
    struct Song {
        mid: String,
        shaped: Value,
    }

    fn songs_of(v: &Value) -> Vec<Song> {
        let list = v.pointer("/data/song/list").and_then(|l| l.as_array()).cloned().unwrap_or_default();
        list.iter()
            .enumerate()
            .filter_map(|(i, s)| {
                let mid = s.get("mid").or_else(|| s.get("songmid"))?.as_str()?.to_string();
                let name = s.get("name").or_else(|| s.get("songname")).or_else(|| s.get("title"))?.as_str()?.to_string();
                let singers: Vec<Value> = s
                    .get("singer")
                    .and_then(|a| a.as_array())
                    .map(|xs| xs.iter().filter_map(|x| x.get("name")?.as_str()).map(|n| serde_json::json!({ "name": n })).collect())
                    .unwrap_or_default();
                let seconds = s.get("interval").and_then(|d| d.as_i64()).unwrap_or(0);
                let mut shaped = serde_json::json!({ "id": i as i64, "name": name, "ar": singers });
                if seconds > 0 {
                    shaped["dt"] = (seconds * 1000).into();
                }
                Some(Song { mid, shaped })
            })
            .collect()
    }

    /// 有的情况下会包一层 callback(...)，去掉它只留 JSON
    fn json_of(text: &str) -> Option<Value> {
        let a = text.find('{')?;
        let b = text.rfind('}')?;
        serde_json::from_str(text.get(a..=b)?).ok()
    }

    async fn search(client: &reqwest::Client, q: &str, strict: bool) -> Result<Vec<Song>, reqwest::Error> {
        let resp = client
            .get("https://c.y.qq.com/soso/fcgi-bin/client_search_cp")
            .header("Referer", "https://y.qq.com/")
            .query(&[("w", q), ("format", "json"), ("p", "1"), ("n", "20"), ("new_json", "1"), ("cr", "1")])
            .send()
            .await?;
        let resp = if strict { resp.error_for_status()? } else if !resp.status().is_success() { return Ok(vec![]) } else { resp };
        let text = resp.text().await?;
        Ok(json_of(&text).map(|v| songs_of(&v)).unwrap_or_default())
    }

    fn decode(v: &Value, key: &str) -> Option<String> {
        let raw = v.get(key)?.as_str()?;
        let bytes = base64::engine::general_purpose::STANDARD.decode(raw.trim()).ok()?;
        non_empty(Some(String::from_utf8_lossy(&bytes).into_owned()))
    }

    fn has_time_tags(s: &str) -> bool {
        s.lines().any(|l| {
            let b = l.as_bytes();
            b.len() > 3 && b[0] == b'[' && b[1].is_ascii_digit()
        })
    }

    /// 歌词里一行文字都没有（只有时间和 // 这种占位）的翻译不算
    fn has_text(s: &str) -> bool {
        s.lines().any(|l| {
            let text = l.rsplit(']').next().unwrap_or("").trim();
            !text.is_empty() && text != "//"
        })
    }

    pub(super) fn parse(v: &Value) -> Option<LyricsResult> {
        let lyric = decode(v, "lyric");
        let translation = decode(v, "trans").filter(|t| has_time_tags(t) && has_text(t));
        let instrumental = lyric.as_deref().is_some_and(|l| l.contains("此歌曲为没有填词的纯音乐"));
        let (synced, plain) = match lyric {
            Some(_) if instrumental => (None, None),
            Some(l) if has_time_tags(&l) && has_text(&l) => (Some(l), None),
            Some(l) if has_text(&l) => (None, Some(l)),
            _ => (None, None),
        };
        let r = LyricsResult { synced, plain, yrc: None, translation, romaji: None, instrumental, source: "QQ 音乐".into() };
        r.has_any().then_some(r)
    }

    async fn lyric(client: &reqwest::Client, mid: &str) -> Result<Option<LyricsResult>, reqwest::Error> {
        let resp = client
            .get("https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg")
            .header("Referer", "https://y.qq.com/portal/player.html")
            .query(&[("songmid", mid), ("format", "json"), ("g_tk", "5381")])
            .send()
            .await?;
        if !resp.status().is_success() {
            return Ok(None);
        }
        let text = resp.text().await?;
        Ok(json_of(&text).and_then(|v| parse(&v)))
    }

    pub async fn fetch(title: &str, artist: &str, duration_ms: i64) -> Result<Option<LyricsResult>, reqwest::Error> {
        let client = client()?;
        let artists = netease::split_artists(artist);
        let first_artist = artists.first().cloned().unwrap_or_default();
        let query_title = clean_title(title);
        let mut queries = vec![format!("{query_title} {first_artist}").trim().to_string()];
        if !first_artist.is_empty() {
            queries.push(query_title);
        }
        let mut tried: Vec<String> = Vec::new();
        for q in queries {
            let songs = search(&client, &q, false).await?;
            let mut cands: Vec<(f64, &Song)> = songs
                .iter()
                .filter(|s| !tried.contains(&s.mid))
                .filter_map(|s| netease::score(&s.shaped, title, &artists, duration_ms).map(|c| (c.score, s)))
                .collect();
            cands.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
            for (_, s) in cands.into_iter().take(2) {
                tried.push(s.mid.clone());
                if let Some(r) = lyric(&client, &s.mid).await? {
                    return Ok(Some(r));
                }
            }
        }
        Ok(None)
    }

    pub async fn fetch_by_mid(mid: &str) -> Result<Option<LyricsResult>, reqwest::Error> {
        lyric(&client()?, mid).await
    }

    pub async fn options(title: &str, artist: &str, duration_ms: i64) -> Result<Vec<LyricOption>, reqwest::Error> {
        let client = client()?;
        let artists = netease::split_artists(artist);
        let first = artists.first().cloned().unwrap_or_default();
        let songs = search(&client, format!("{title} {first}").trim(), true).await?;
        let mut scored: Vec<(f64, LyricOption)> = songs
            .iter()
            .map(|s| {
                let sc = netease::score(&s.shaped, title, &artists, duration_ms).map_or(0.0, |c| c.score);
                let artists = s
                    .shaped
                    .get("ar")
                    .and_then(|a| a.as_array())
                    .map(|xs| xs.iter().filter_map(|x| x.get("name")?.as_str()).collect::<Vec<_>>().join(" / "))
                    .unwrap_or_default();
                (
                    sc,
                    LyricOption {
                        source: "qq".into(),
                        id: s.mid.clone(),
                        name: s.shaped.get("name").and_then(|n| n.as_str()).unwrap_or_default().to_string(),
                        artists,
                        duration_ms: s.shaped.get("dt").and_then(|d| d.as_i64()).unwrap_or(0),
                        synced: None,
                    },
                )
            })
            .collect();
        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        Ok(scored.into_iter().take(10).map(|(_, o)| o).collect())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        fn b64(s: &str) -> String {
            base64::engine::general_purpose::STANDARD.encode(s)
        }

        #[test]
        fn reads_search_results_in_both_shapes() {
            let new = json!({"data":{"song":{"list":[{"mid":"001","name":"晴天","singer":[{"name":"周杰伦"}],"interval":269}]}}});
            let old = json!({"data":{"song":{"list":[{"songmid":"002","songname":"晴天","singer":[{"name":"周杰伦"}],"interval":269}]}}});
            for (v, mid) in [(new, "001"), (old, "002")] {
                let songs = songs_of(&v);
                assert_eq!(songs.len(), 1);
                assert_eq!(songs[0].mid, mid);
                assert_eq!(songs[0].shaped["dt"], 269_000);
                let artists = netease::split_artists("周杰伦");
                assert!(netease::score(&songs[0].shaped, "晴天", &artists, 269_533).is_some());
            }
        }

        #[test]
        fn decodes_lyrics_and_translation() {
            let v = json!({"retcode":0,"lyric": b64("[ti:晴天]\n[00:01.00]故事的小黄花\n[00:05.00]从出生那年就飘着"), "trans": b64("[00:01.00]//\n")});
            let r = parse(&v).unwrap();
            assert!(r.synced.unwrap().contains("故事的小黄花"));
            assert!(r.translation.is_none(), "只有 // 的翻译不算");
            assert_eq!(r.source, "QQ 音乐");
        }

        #[test]
        fn instrumental_and_empty() {
            let v = json!({"lyric": b64("[00:00.00]此歌曲为没有填词的纯音乐，请您欣赏")});
            assert!(parse(&v).unwrap().instrumental);
            assert!(parse(&json!({"lyric": ""})).is_none());
            assert!(json_of("MusicJsonCallback({\"code\":0})").is_some());
        }
    }
}

// ---------------------------------------------------------------- 网易云

mod netease {
    use super::*;

    const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

    pub(super) struct Candidate {
        pub id: i64,
        pub score: f64,
    }

    pub async fn fetch(title: &str, artist: &str, duration_ms: i64) -> Result<Option<LyricsResult>, reqwest::Error> {
        let client = reqwest::Client::builder()
            .user_agent(UA)
            .timeout(Duration::from_secs(8))
            .build()?;

        let artists = split_artists(artist);
        let first_artist = artists.first().cloned().unwrap_or_default();

        // 先用"歌名 歌手"搜；歌手名对不上（比如 Spotify 显示英文名）再只用歌名搜
        let query_title = clean_title(title);
        let mut queries = vec![format!("{query_title} {first_artist}").trim().to_string()];
        if !first_artist.is_empty() {
            queries.push(query_title);
        }

        let mut tried: Vec<i64> = Vec::new();
        for q in queries {
            let songs = search(&client, &q).await?;
            let mut cands: Vec<Candidate> = songs
                .iter()
                .filter_map(|s| score(s, title, &artists, duration_ms))
                .filter(|c| !tried.contains(&c.id))
                .collect();
            cands.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));

            // 最多试前两首：第一首偶尔没有歌词（比如版权原因没收录）
            for c in cands.into_iter().take(2) {
                tried.push(c.id);
                if let Some(r) = lyric(&client, c.id).await? {
                    return Ok(Some(r));
                }
            }
        }
        Ok(None)
    }

    fn client() -> Result<reqwest::Client, reqwest::Error> {
        reqwest::Client::builder().user_agent(UA).timeout(Duration::from_secs(8)).build()
    }

    pub async fn fetch_by_id(id: i64) -> Result<Option<LyricsResult>, reqwest::Error> {
        lyric(&client()?, id).await
    }

    /// 手动换歌词用：把搜索结果都列出来（不过滤翻唱等），自动匹配会选的排在前面
    pub async fn options(title: &str, artist: &str, duration_ms: i64) -> Result<Vec<LyricOption>, reqwest::Error> {
        let client = client()?;
        let artists = split_artists(artist);
        let first = artists.first().cloned().unwrap_or_default();
        let songs = search_strict(&client, format!("{title} {first}").trim()).await?;
        let mut scored: Vec<(f64, LyricOption)> = songs
            .iter()
            .filter_map(|s| {
                let id = s.get("id")?.as_i64()?;
                let name = s.get("name")?.as_str()?.to_string();
                let ar = s
                    .get("ar")
                    .and_then(|a| a.as_array())
                    .map(|xs| xs.iter().filter_map(|x| x.get("name")?.as_str()).collect::<Vec<_>>().join(" / "))
                    .unwrap_or_default();
                let sc = score(s, title, &artists, duration_ms).map_or(0.0, |c| c.score);
                Some((
                    sc,
                    LyricOption {
                        source: "netease".into(),
                        id: id.to_string(),
                        name,
                        artists: ar,
                        duration_ms: s.get("dt").and_then(|d| d.as_i64()).unwrap_or(0),
                        synced: None,
                    },
                ))
            })
            .collect();
        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        Ok(scored.into_iter().take(10).map(|(_, o)| o).collect())
    }

    /// 和 search 一样，但对方返回错误状态码时算失败（"换一个歌词"要区分连不上和没结果；
    /// 自动匹配仍用 search，错误状态码当作没搜到，好接着试 LRCLIB）
    async fn search_strict(client: &reqwest::Client, q: &str) -> Result<Vec<Value>, reqwest::Error> {
        let resp = client
            .get("https://music.163.com/api/cloudsearch/pc")
            .header("Referer", "https://music.163.com/")
            .query(&[("s", q), ("type", "1"), ("limit", "20"), ("offset", "0")])
            .send()
            .await?
            .error_for_status()?;
        let v: Value = resp.json().await?;
        Ok(v.pointer("/result/songs").and_then(|s| s.as_array()).cloned().unwrap_or_default())
    }

    async fn search(client: &reqwest::Client, q: &str) -> Result<Vec<Value>, reqwest::Error> {
        let resp = client
            .get("https://music.163.com/api/cloudsearch/pc")
            .header("Referer", "https://music.163.com/")
            .query(&[("s", q), ("type", "1"), ("limit", "20"), ("offset", "0")])
            .send()
            .await?;
        if !resp.status().is_success() {
            return Ok(vec![]);
        }
        let v: Value = resp.json().await?;
        Ok(v.pointer("/result/songs").and_then(|s| s.as_array()).cloned().unwrap_or_default())
    }

    async fn lyric(client: &reqwest::Client, id: i64) -> Result<Option<LyricsResult>, reqwest::Error> {
        let resp = client
            .get("https://music.163.com/api/song/lyric/v1")
            .header("Referer", "https://music.163.com/")
            .query(&[
                ("id", id.to_string()),
                ("lv", "-1".into()),
                ("tv", "-1".into()),
                ("yv", "-1".into()),
                ("kv", "-1".into()),
                ("rv", "-1".into()),
                ("cp", "false".into()),
            ])
            .send()
            .await?;
        if !resp.status().is_success() {
            return Ok(None);
        }
        let v: Value = resp.json().await?;
        let get = |k: &str| non_empty(v.pointer(&format!("/{k}/lyric")).and_then(|s| s.as_str()).map(str::to_string));

        let lrc = get("lrc");
        let yrc = get("yrc").filter(|s| s.lines().any(|l| l.starts_with('[')));
        let translation = get("tlyric").filter(|s| has_time_tags(s));
        let romaji = get("romalrc").filter(|s| has_time_tags(s));
        let instrumental = v.get("nolyric").and_then(|b| b.as_bool()).unwrap_or(false)
            || v.get("pureMusic").and_then(|b| b.as_bool()).unwrap_or(false);

        let (synced, plain) = match lrc {
            Some(l) if has_time_tags(&l) => (Some(l), None),
            Some(l) => (None, Some(l)),
            None => (None, None),
        };
        let r = LyricsResult {
            synced,
            plain,
            yrc,
            translation,
            romaji,
            instrumental,
            source: "网易云音乐".into(),
        };
        Ok(if r.has_any() { Some(r) } else { None })
    }

    fn has_time_tags(s: &str) -> bool {
        s.lines().any(|l| {
            let b = l.as_bytes();
            b.len() > 3 && b[0] == b'[' && b[1].is_ascii_digit()
        })
    }

    /// 给一首搜索结果打分；明显不是这首歌的返回 None
    pub(super) fn score(song: &Value, title: &str, artists: &[String], duration_ms: i64) -> Option<Candidate> {
        let id = song.get("id")?.as_i64()?;
        let name = song.get("name")?.as_str()?.to_string();

        // 歌名：原名、别名、译名任意一个对上都算
        let mut names = vec![name.clone()];
        for key in ["alia", "tns"] {
            if let Some(arr) = song.get(key).and_then(|a| a.as_array()) {
                names.extend(arr.iter().filter_map(|x| x.as_str().map(str::to_string)));
            }
        }
        let want = norm(&base_title(title));
        if want.is_empty() {
            return None;
        }
        let title_score = names
            .iter()
            .map(|n| {
                let got = norm(&base_title(n));
                if got == want {
                    1.0
                } else if !got.is_empty() && (got.contains(&want) || want.contains(&got)) {
                    0.5
                } else {
                    0.0
                }
            })
            .fold(0.0, f64::max);
        if title_score == 0.0 {
            return None;
        }

        // 歌手：网易云的歌手名、别名、译名，和 Spotify 的任意一位歌手对上
        let mut ne_artists: Vec<String> = Vec::new();
        if let Some(arr) = song.get("ar").and_then(|a| a.as_array()) {
            for a in arr {
                if let Some(n) = a.get("name").and_then(|n| n.as_str()) {
                    ne_artists.push(n.to_string());
                }
                for key in ["alias", "alia", "tns"] {
                    if let Some(xs) = a.get(key).and_then(|x| x.as_array()) {
                        ne_artists.extend(xs.iter().filter_map(|x| x.as_str().map(str::to_string)));
                    }
                }
            }
        }
        let artist_hit = artists.iter().map(|a| norm(a)).filter(|a| !a.is_empty()).any(|a| {
            ne_artists.iter().map(|n| norm(n)).any(|n| {
                !n.is_empty() && (n == a || (n.chars().count() >= 2 && a.contains(&n)) || (a.chars().count() >= 2 && n.contains(&a)))
            })
        });
        let artist_score = if artist_hit { 1.0 } else { 0.0 };

        // 时长：Spotify 和网易云同一版本一般差 1~2 秒
        let dur_score = match song.get("dt").and_then(|d| d.as_i64()) {
            Some(dt) if duration_ms > 0 => {
                let diff = (dt - duration_ms).abs();
                if diff <= 2500 {
                    1.0
                } else if diff <= 6000 {
                    0.5
                } else if diff <= 15000 {
                    0.0
                } else {
                    return None; // 差太多，基本是别的版本
                }
            }
            _ => 0.3,
        };

        // 翻唱、伴奏、Live、DJ 版、变速版这些，除非 Spotify 的歌名里本来就有
        let lower_name = name.to_lowercase();
        let lower_title = title.to_lowercase();
        let mut penalty = if super::is_live(&lower_title) != super::is_live(&lower_name) { 1.5 } else { 0.0 };
        for bad in [
            "翻唱", "原唱", "cover", "伴奏", "纯音乐", "instrumental", "inst.", "dj", "remix", "女版", "男版",
            "片段", "加速", "降速", "倍速", "sped up", "slowed", "reverb", "钢琴版", "八音盒", "铃声", "karaoke",
        ] {
            if lower_name.contains(bad) && !lower_title.contains(bad) {
                penalty += 1.5;
            }
        }

        // 歌手对不上时，必须歌名完全一致且时长很接近才敢用
        if !artist_hit && !(title_score == 1.0 && dur_score >= 1.0) {
            return None;
        }
        let total = 2.0 * title_score + 2.0 * artist_score + 1.5 * dur_score - penalty;
        if total < 3.0 {
            return None;
        }
        Some(Candidate { id, score: total })
    }

    /// Spotify 的歌手字段可能是 "A, B" / "A & B" / "A feat. B"
    pub(super) fn split_artists(s: &str) -> Vec<String> {
        let mut out = vec![s.to_string()];
        for sep in [",", "，", "、", "&", ";", "/", " feat. ", " feat ", " ft. ", " x ", " X "] {
            out = out.iter().flat_map(|p| p.split(sep).map(str::to_string).collect::<Vec<_>>()).collect();
        }
        out.into_iter().map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect()
    }

    /// 去掉括号里的说明和 " - xxx" 后缀，只留歌名本体
    fn base_title(s: &str) -> String {
        let mut out = String::new();
        let mut depth = 0i32;
        for ch in s.chars() {
            match ch {
                '(' | '（' | '[' | '【' | '〔' | '「' => depth += 1,
                ')' | '）' | ']' | '】' | '〕' | '」' => depth = (depth - 1).max(0),
                _ if depth == 0 => out.push(ch),
                _ => {}
            }
        }
        if let Some(i) = out.find(" - ") {
            out.truncate(i);
        }
        let trimmed = out.trim();
        if trimmed.is_empty() {
            s.trim().to_string()
        } else {
            trimmed.to_string()
        }
    }

    /// 比较用：全角转半角、转小写、只留字母数字和汉字
    fn norm(s: &str) -> String {
        s.chars()
            .map(|c| {
                let u = c as u32;
                if (0xFF01..=0xFF5E).contains(&u) {
                    char::from_u32(u - 0xFEE0).unwrap_or(c)
                } else {
                    c
                }
            })
            .flat_map(|c| c.to_lowercase())
            .filter(|c| c.is_alphanumeric())
            .collect()
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        #[test]
        fn picks_original_over_cover() {
            let cover = json!({"id": 1, "name": "晴天 (原唱 周杰伦)", "ar": [{"name": "某翻唱"}], "dt": 270738});
            let orig = json!({"id": 2, "name": "晴天", "ar": [{"name": "周杰伦", "tns": ["Jay Chou"]}], "dt": 269000});
            let artists = split_artists("Jay Chou");
            assert!(score(&cover, "晴天", &artists, 269_533).is_none());
            assert!(score(&orig, "晴天", &artists, 269_533).is_some());
        }

        #[test]
        fn exact_live_beats_shorter_studio() {
            let artists = split_artists("Artist");
            let rated = |name: &str, dt: i64| {
                let song = json!({"id":1,"name":name,"ar":[{"name":"Artist"}],"dt":dt});
                score(&song, "Example - Live", &artists, 180000).map(|x| x.score)
            };
            assert!(rated("Example (Live)", 180000) > rated("Example", 175600));
        }

        #[test]
        fn helpers() {
            assert_eq!(crate::lyrics::clean_title("İ - Live"), "İ");
            assert!(!crate::lyrics::is_live("Alive"));
            assert!(crate::lyrics::is_live("现场版"));
            assert_eq!(base_title("Song (Live) - Remastered"), "Song");
            assert_eq!(norm("ＡＢＣ 晴天!"), "abc晴天");
            assert_eq!(split_artists("A, B feat. C"), vec!["A", "B", "C"]);
        }
    }
}

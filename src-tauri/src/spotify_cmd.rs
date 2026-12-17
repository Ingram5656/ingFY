//! Spotify 相关的命令：登录登出、自定义 Client ID、收藏、曲库、搜索、播放。真正调 Spotify 接口的代码在 spotify.rs。

use super::*;

pub(crate) fn account_status(state: &AppState) -> AccountStatus {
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
pub(crate) struct ClientInfo {
    /// 自己填的 Client ID，没填为 null
    client_id: Option<String>,
    redirect_uri: String,
}

#[tauri::command]
pub fn spotify_client_get(state: State<AppState>) -> ClientInfo {
    ClientInfo { client_id: state.client_id.lock().unwrap().clone(), redirect_uri: spotify::REDIRECT_URI.into() }
}

/// 设置或清除自己的 Client ID。换了应用以后旧的登录不能再用，顺便断开。
#[tauri::command]
pub async fn spotify_client_set(app: AppHandle, state: State<'_, AppState>, client_id: Option<String>) -> Result<AccountStatus, String> {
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

#[tauri::command]
pub fn spotify_status(state: State<AppState>) -> AccountStatus {
    account_status(&state)
}

#[tauri::command]
pub async fn spotify_login(app: AppHandle) -> Result<AccountStatus, String> {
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
pub async fn spotify_logout(app: AppHandle, state: State<'_, AppState>) -> Result<AccountStatus, String> {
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
pub fn spotify_storage_warning(state: State<AppState>) -> Option<String> {
    state.storage_warning.lock().unwrap().clone()
}

pub(crate) const EXPIRED_MSG: &str = "Spotify 登录已过期，请在设置里重新连接";

/// 拿一个有效的 access_token，需要时自动续期并保存
pub(crate) async fn access_token(app: &AppHandle) -> Result<Option<String>, String> {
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
pub async fn spotify_liked(app: AppHandle) -> Result<Option<bool>, String> {
    let Some(token) = access_token(&app).await? else { return Ok(None) };
    let Some(uri) = spotify::current_track_uri(&token).await? else { return Ok(None) };
    spotify::is_saved(&token, &uri).await.map(Some)
}

/// 曲库里的专辑（kind = "album"）或歌单（kind = "playlist"）
#[tauri::command]
pub async fn spotify_library(app: AppHandle, kind: String) -> Result<Vec<spotify::ShelfItem>, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    if kind == "album" {
        spotify::saved_albums(&token).await
    } else {
        spotify::my_playlists(&token).await
    }
}

#[tauri::command]
pub async fn spotify_search(app: AppHandle, query: String, kind: String) -> Result<Vec<spotify::ShelfItem>, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::search(&token, query.trim(), &kind).await
}

#[tauri::command]
pub async fn spotify_play(app: AppHandle, uri: String) -> Result<(), String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::play_context(&token, &uri).await
}

/// 正在播放的专辑 / 歌单里的所有歌；没在 Spotify 播放时返回 null
#[tauri::command]
pub async fn spotify_now_list(app: AppHandle) -> Result<Option<spotify::NowList>, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::now_list(&token).await
}

#[tauri::command]
pub async fn spotify_context_tracks(app: AppHandle, uri: String) -> Result<spotify::NowList, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::context_list(&token, &uri).await
}

#[tauri::command]
pub async fn spotify_play_track(app: AppHandle, context_uri: Option<String>, track_uri: String) -> Result<(), String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    spotify::play_track(&token, context_uri.as_deref(), &track_uri).await
}

#[tauri::command]
pub async fn spotify_set_liked(app: AppHandle, liked: bool) -> Result<bool, String> {
    let token = access_token(&app).await?.ok_or("还没有连接 Spotify 账号")?;
    let uri = spotify::current_track_uri(&token)
        .await?
        .ok_or("Spotify 现在没有在放歌，收藏只对 Spotify 里正在播放的歌有效")?;
    spotify::set_saved(&token, &uri, liked).await?;
    let _ = app.emit("liked-changed", liked);
    Ok(liked)
}

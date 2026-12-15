//! Only the Windows credential vault receives new Spotify secrets. Keep the
//! legacy file until a verified write succeeds, including after interrupted upgrades.
use crate::spotify::Tokens;
use std::path::Path;

const ERROR: &str = "无法访问 Windows 凭据管理器，请检查后重试";

#[cfg(windows)]
mod vault {
    use super::ERROR;
    use windows::core::{w, HRESULT, PCWSTR, PWSTR};
    use windows::Win32::{Foundation::ERROR_NOT_FOUND, Security::Credentials::*};

    const NAME: PCWSTR = w!("com.nige.lyrics/Spotify");
    pub fn read() -> Result<Option<Vec<u8>>, &'static str> {
        let mut ptr = std::ptr::null_mut();
        // The OS owns this allocation until CredFree. Copy only our named blob.
        unsafe {
            if let Err(e) = CredReadW(NAME, CRED_TYPE_GENERIC, 0, &mut ptr) {
                return if e.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0) {
                    Ok(None)
                } else {
                    Err(ERROR)
                };
            }
            let cred = ptr.as_ref().ok_or(ERROR)?;
            let bytes = if cred.CredentialBlob.is_null() || cred.CredentialBlobSize == 0 {
                Err(ERROR)
            } else {
                Ok(Some(
                    std::slice::from_raw_parts(
                        cred.CredentialBlob,
                        cred.CredentialBlobSize as usize,
                    )
                    .to_vec(),
                ))
            };
            CredFree(ptr.cast());
            bytes
        }
    }
    pub fn store(bytes: &mut [u8]) -> Result<(), &'static str> {
        if bytes.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
            return Err(ERROR);
        }
        let cred = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(NAME.0.cast_mut()),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            ..Default::default()
        };
        unsafe { CredWriteW(&cred, 0) }.map_err(|_| ERROR)
    }
    pub fn clear() -> Result<(), &'static str> {
        match unsafe { CredDeleteW(NAME, CRED_TYPE_GENERIC, 0) } {
            Ok(()) => Ok(()),
            Err(e) if e.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0) => Ok(()),
            Err(_) => Err(ERROR),
        }
    }
}

#[cfg(not(windows))]
mod vault {
    pub fn read() -> Result<Option<Vec<u8>>, &'static str> {
        Ok(None)
    }
    pub fn store(_: &mut [u8]) -> Result<(), &'static str> {
        Err(super::ERROR)
    }
    pub fn clear() -> Result<(), &'static str> {
        Ok(())
    }
}

fn remove_old(path: &Path) -> Result<(), &'static str> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("无法清除旧版登录文件，请检查文件权限"),
    }
}

fn encode(tokens: &Tokens) -> Result<Vec<u8>, &'static str> {
    // A short-lived access token is unnecessary on disk. Refresh on first use.
    let mut saved = tokens.clone();
    saved.access_token.clear();
    saved.expires_at = 0;
    if saved.refresh_token.is_empty() {
        return Err(ERROR);
    }
    serde_json::to_vec(&saved).map_err(|_| ERROR)
}

pub fn save_tokens(path: &Path, tokens: &Tokens) -> Result<(), &'static str> {
    persist_verified(path, encode(tokens)?, vault::store, vault::read)
}

fn persist_verified(
    path: &Path,
    mut data: Vec<u8>,
    store: impl FnOnce(&mut [u8]) -> Result<(), &'static str>,
    read: impl FnOnce() -> Result<Option<Vec<u8>>, &'static str>,
) -> Result<(), &'static str> {
    store(&mut data)?;
    if read()?.as_deref() != Some(data.as_slice()) {
        return Err(ERROR);
    }
    remove_old(path)
}

pub fn load_tokens(path: &Path) -> Result<Option<Tokens>, &'static str> {
    if let Some(data) = vault::read()? {
        let saved = serde_json::from_slice(&data).map_err(|_| ERROR)?;
        remove_old(path)?;
        return Ok(Some(saved));
    }
    match std::fs::read(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(ERROR),
        Ok(data) => {
            let tokens: Tokens = serde_json::from_slice(&data).map_err(|_| ERROR)?;
            save_tokens(path, &tokens)?;
            Ok(Some(tokens))
        }
    }
}

pub fn delete_tokens(path: &Path) -> Result<(), &'static str> {
    remove_old(path)?;
    vault::clear()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migration_only_removes_legacy_file_after_verified_write() {
        let path =
            std::env::temp_dir().join(format!("ingfy-migration-{}.test", std::process::id()));
        std::fs::File::create_new(&path).unwrap();
        let data = || b"synthetic".to_vec();
        assert!(
            persist_verified(&path, data(), |_| Err(ERROR), || panic!("write failed")).is_err()
        );
        assert!(path.exists());
        assert!(persist_verified(&path, data(), |_| Ok(()), || Ok(Some(vec![0]))).is_err());
        assert!(path.exists());
        persist_verified(&path, data(), |_| Ok(()), || Ok(Some(data()))).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn vault_payload_requires_refresh_and_drops_access() {
        let mut tokens: Tokens = serde_json::from_str(
            r#"{"access_token":"short","refresh_token":"persistent","expires_at":123}"#,
        )
        .unwrap();
        let saved: Tokens = serde_json::from_slice(&encode(&tokens).unwrap()).unwrap();
        assert_eq!(saved.expires_at, 0);
        assert!(saved.access_token.is_empty());
        assert_eq!(saved.refresh_token, "persistent");
        tokens.refresh_token.clear();
        assert!(encode(&tokens).is_err());
    }
}

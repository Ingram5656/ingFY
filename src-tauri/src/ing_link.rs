//! ing 系列软件之间互通的通用部分。协议见 docs/ing-series-link.md。
//!
//! 每个软件都在 `%APPDATA%\ing-series\` 里放自己的小文件，别的软件来读。不开端口、不联网：
//! - `<软件名>.json`：状态，自己写、别人读。里面一定有 `updatedAt`（毫秒时间戳），
//!   超过几秒没更新就当它没开
//! - `<软件名>-command.json`：给它的命令，别人写、它读。里面一定有 `id`，同一个 id 只执行一次
//!
//! 写文件一律先写临时文件再改名，对方读的时候不会读到写了一半的内容。
//! 这里只管"怎么读写"，每个软件具体发什么、收什么由各自的模块决定（比如 ingclock.rs）。

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 状态文件超过这么久没更新，就当那个软件没开
pub const FRESH_MS: u64 = 5_000;

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 系列共用的文件夹：`%APPDATA%\ing-series\`
pub fn dir() -> Option<PathBuf> {
    let roaming = std::env::var_os("APPDATA")?;
    Some(PathBuf::from(roaming).join("ing-series"))
}

fn write_in(dir: &Path, name: &str, text: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{name}.tmp"));
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(name)).map_err(|e| e.to_string())
}

fn read_fresh_in(dir: &Path, app: &str, now: u64) -> Option<serde_json::Value> {
    let text = std::fs::read_to_string(dir.join(format!("{app}.json"))).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let updated = value.get("updatedAt")?.as_u64()?;
    (now.saturating_sub(updated) < FRESH_MS).then_some(value)
}

/// 写一个文件到系列文件夹（先写临时文件再改名）
pub fn write_atomic(name: &str, text: &str) -> Result<(), String> {
    write_in(&dir().ok_or("找不到数据文件夹")?, name, text)
}

/// 读另一个软件的状态。它没开（文件不在、读不了，或者好几秒没更新）时是 None
pub fn read_status(app: &str) -> Option<serde_json::Value> {
    read_fresh_in(&dir()?, app, now_ms())
}

/// 发布自己的状态：自动补上 `updatedAt`
pub fn publish_status(me: &str, mut status: serde_json::Value) -> Result<(), String> {
    if let Some(obj) = status.as_object_mut() {
        obj.insert("updatedAt".into(), now_ms().into());
    }
    write_atomic(&format!("{me}.json"), &status.to_string())
}

/// 给另一个软件发命令：自动补上 `id` 和 `at`（都是现在的毫秒时间戳）
pub fn send_command(to: &str, mut command: serde_json::Value) -> Result<(), String> {
    let at = now_ms();
    if let Some(obj) = command.as_object_mut() {
        obj.insert("id".into(), at.into());
        obj.insert("at".into(), at.into());
    }
    write_atomic(&format!("{to}-command.json"), &command.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    // 每个测试用自己的文件夹。测试是并行跑的，只按时间起名会撞到同一个文件夹，
    // 一个测试删文件夹时另一个还在写，Windows 上就会报"拒绝访问"
    fn temp(test: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ing-link-test-{}-{test}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn fresh_status_is_read_and_stale_is_ignored() {
        let d = temp("fresh_status_is_read_and_stale_is_ignored");
        write_in(&d, "ingclock.json", r#"{"updatedAt":1000,"phase":"focus"}"#).unwrap();
        assert_eq!(read_fresh_in(&d, "ingclock", 1000 + FRESH_MS - 1).unwrap()["phase"], "focus");
        assert!(read_fresh_in(&d, "ingclock", 1000 + FRESH_MS).is_none());
        assert!(read_fresh_in(&d, "ingtranslate", 1000).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn broken_or_unstamped_status_counts_as_absent() {
        let d = temp("broken_or_unstamped_status_counts_as_absent");
        write_in(&d, "a.json", "{not json").unwrap();
        write_in(&d, "b.json", r#"{"phase":"focus"}"#).unwrap();
        assert!(read_fresh_in(&d, "a", 0).is_none());
        assert!(read_fresh_in(&d, "b", 0).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn write_leaves_no_temp_file() {
        let d = temp("write_leaves_no_temp_file");
        write_in(&d, "x.json", "{}").unwrap();
        assert!(d.join("x.json").exists());
        assert!(!d.join("x.json.tmp").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}

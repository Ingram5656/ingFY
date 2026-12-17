//! 和 ingclock（番茄钟）联动：灵动岛上显示番茄、点按钮控制番茄。
//!
//! 读写文件的通用部分在 ing_link.rs（协议见 docs/ing-series-link.md），这里只管番茄钟的内容。
//! 对方没开，文件就不会更新，超过几秒没更新就当它不在，灵动岛照常只显示音乐。
//!
//! - `ingclock.json`：ingclock 写，这里读。现在是哪一段、还剩多久、当前任务、最近一次到点
//! - `ingfy.json`：这里写，ingclock 读。灵动岛开没开（开着时 ingclock 的小组件让位）
//! - `ingclock-command.json`：这里写，ingclock 读。灵动岛上点了暂停、跳过、开始休息、再专注几分钟
//!
//! 字段的写法和 ingclock 的 src-tauri/src/link.rs 一致，改一边要改另一边。

use std::time::Duration;
use tauri::{AppHandle, Manager};

use crate::ing_link;
use crate::AppState;

/// ingclock 现在的状态。它没开（或者好几秒没更新）时是 None。原样交给灵动岛的界面
#[tauri::command]
pub fn ingclock_status() -> Option<serde_json::Value> {
    ing_link::read_status("ingclock")
}

/// 灵动岛上点了番茄的按钮：toggle（暂停 / 继续）、skip（跳过这一段）、start（开始下一段）、extend（再专注几分钟）
#[tauri::command]
pub fn ingclock_command(cmd: String, minutes: Option<u32>) -> Result<(), String> {
    if !matches!(cmd.as_str(), "toggle" | "skip" | "start" | "extend") {
        return Err("不认识的番茄命令".into());
    }
    let mut command = serde_json::json!({ "cmd": cmd });
    if let Some(m) = minutes {
        command["minutes"] = m.into();
    }
    ing_link::send_command("ingclock", command).map_err(|_| "没能告诉 ingclock，请再试一次".to_string())
}

/// ingfy 自己的状态文件（ingfy.json）。现在只有灵动岛开没开：开着时 ingclock 的小组件让位
fn beat(island: bool) {
    let _ = ing_link::publish_status("ingfy", serde_json::json!({ "v": 1, "island": island }));
}

/// 每两秒告诉 ingclock 一次灵动岛开没开
pub fn spawn_heartbeat(app: AppHandle) {
    std::thread::spawn(move || loop {
        let island = app.state::<AppState>().island.lock().unwrap().visible;
        beat(island);
        std::thread::sleep(Duration::from_secs(2));
    });
}

/// 退出前告诉 ingclock 灵动岛不在了，它的小组件马上就能回来
pub fn goodbye() {
    beat(false);
}

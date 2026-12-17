import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

/** 网易云电脑版要装的插件怎么装（Lyricify 的说明页，写得最清楚） */
export const NETEASE_HELP = "https://docs.lyricify.app/en/lyricify-lite/app-faq/netease-cloud-music/";

const SEEN_KEY = "ingfy.neteaseHintSeen";

/**
 * 网易云音乐电脑版开着、但系统媒体控件里没有它（多半没装 InfLink-rs 插件）时提示一下。
 * active：现在不是在网易云里放歌，才需要查。每 20 秒查一次；点过"知道了"就不再提示。
 */
export function useNeteaseHint(active: boolean): { show: boolean; dismiss: () => void } {
  const [seen, setSeen] = useState(() => {
    try {
      return localStorage.getItem(SEEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [hit, setHit] = useState(false);
  useEffect(() => {
    if (!active || seen) {
      setHit(false);
      return;
    }
    let alive = true;
    const check = () => {
      if (document.hidden) return;
      void invoke<boolean>("netease_hint").then((v) => alive && setHit(!!v)).catch(() => {});
    };
    check();
    const timer = setInterval(check, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active, seen]);
  const dismiss = () => {
    setSeen(true);
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* 存不下就只在这次不再提示 */
    }
  };
  return { show: hit && !seen, dismiss };
}

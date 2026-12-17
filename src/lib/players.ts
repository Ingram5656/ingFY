/**
 * 认出正在放歌的是哪个播放器（看系统媒体控件给的应用 ID），和后端 src-tauri/src/players.rs 的规则一致。
 * 收藏、播放列表这些只有在 Spotify 里放歌时才用得上。
 */
export type PlayerId = "spotify" | "qqmusic" | "netease" | "other";

export function playerOf(sourceApp: string | undefined | null): PlayerId {
  const s = (sourceApp ?? "").toLowerCase();
  if (s.includes("spotify")) return "spotify";
  if (s.includes("qqmusic")) return "qqmusic";
  if (s.includes("cloudmusic") || s.includes("netease") || s.includes("1f8b0f94.122165ae053f")) return "netease";
  return "other";
}

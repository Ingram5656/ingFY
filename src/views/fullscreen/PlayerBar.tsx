import { HeartIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon } from "../../components/Icons";
import { mediaControl } from "../../lib/player";
import { markDirection } from "../../lib/vinyl";
import { t } from "../../lib/i18n";
import { LiveSeekBar } from "./live";

/** 全屏底部的播放条：上一首 / 播放暂停 / 下一首、进度条、收藏、播放列表 */
export function PlayerBar(p: {
  playing: boolean;
  duration: number;
  /** 不是在 Spotify 播放时收藏用不了，就不显示（没连接时点它去连接） */
  showHeart: boolean;
  liked: boolean;
  loggedIn: boolean;
  onHeart: () => void;
  listOpen: boolean;
  /** 不是在 Spotify 里放歌时播放列表用不上，就不显示 */
  showList: boolean;
  onToggleList: () => void;
}) {
  return (
  <footer className="fs-bar glass">
    <div className="controls">
      <button
        className="ibtn"
        aria-label={t("上一首")}
        onClick={() => {
          markDirection(-1);
          mediaControl("previous");
        }}
      >
        <PrevIcon />
      </button>
      <button className="play" aria-label={p.playing ? t("暂停") : t("播放")} onClick={() => mediaControl("toggle")}>
        {p.playing ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
      </button>
      <button
        className="ibtn"
        aria-label={t("下一首")}
        onClick={() => {
          markDirection(1);
          mediaControl("next");
        }}
      >
        <NextIcon />
      </button>
    </div>
    <LiveSeekBar duration={p.duration} />
    {/* 不是在 Spotify 播放时收藏用不了，就不显示（没连接时点它去连接） */}
    {p.showHeart && (
      <button
        className={`ibtn heart${p.liked ? " is-liked" : ""}`}
        aria-label={!p.loggedIn ? t("连接 Spotify 后可收藏") : p.liked ? t("从 Spotify 收藏中移除") : t("收藏到 Spotify")}
        aria-pressed={p.liked}
        onClick={p.onHeart}
      >
        <HeartIcon filled={p.liked} />
      </button>
    )}
    {p.showList && (
      <button
        className={`ibtn list-btn${p.listOpen ? " is-on" : ""}`}
        aria-label={p.listOpen ? t("关闭播放列表") : t("播放列表")}
        title={t("播放列表")}
        aria-pressed={p.listOpen}
        aria-expanded={p.listOpen}
        onClick={p.onToggleList}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 6h11M4 11h11M4 16h7" />
          <path d="M18 9v8.5" />
          <circle cx="16" cy="17.5" r="2" />
          <path d="M18 9l3-1" />
        </svg>
      </button>
    )}
  </footer>
  );
}

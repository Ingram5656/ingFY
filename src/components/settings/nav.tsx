import { type PageId } from "../../lib/settingsPage";

export const NAV: { id: PageId; label: string; color: string; icon: JSX.Element }[] = [
  {
    id: "look",
    label: "背景",
    color: "linear-gradient(135deg, #5AC8FA, #007AFF)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="5" width="17" height="14" rx="3" />
        <path d="M4 16l5-5 4 4 2.5-2.5L20 17" />
      </svg>
    ),
  },
  {
    id: "lyrics",
    label: "全屏歌词",
    color: "linear-gradient(135deg, #FF9F0A, #FF6B3D)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
        <path d="M5 7h14M5 12h10M5 17h12" />
      </svg>
    ),
  },
  {
    id: "desktop",
    label: "桌面歌词",
    color: "linear-gradient(135deg, #FF6482, #FF2D55)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4.5" width="18" height="12" rx="2.5" />
        <path d="M9 20h6M12 16.5V20M7 9.5h7M10 12.5h7" />
      </svg>
    ),
  },
  {
    id: "lights",
    label: "拾音灯",
    color: "linear-gradient(135deg, #BF5AF2, #7B4DFF)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
        <path d="M6 15v3M10 9v9M14 5v13M18 11v7" />
      </svg>
    ),
  },
  {
    id: "island",
    label: "灵动岛",
    color: "linear-gradient(135deg, #3A3A3C, #000000)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3" y="8" width="18" height="8" rx="4" fill="#fff" />
        <circle cx="7.2" cy="12" r="2" fill="#000" />
      </svg>
    ),
  },
  {
    id: "chat",
    label: "聊天模式",
    color: "linear-gradient(135deg, #34C759, #07A84F)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 5.5h16v10H10l-4 3.5v-3.5H4z" />
      </svg>
    ),
  },
  {
    id: "sleep",
    label: "助眠模式",
    color: "linear-gradient(135deg, #7D7AFF, #3F3CB8)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
        <path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a.7.7 0 0 0-.9-.9 9.9 9.9 0 1 0 12.9 12.9.7.7 0 0 0-.9-.9z" />
      </svg>
    ),
  },
  {
    id: "spotify",
    label: "Spotify",
    color: "linear-gradient(135deg, #30D158, #1DB954)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round">
        <path d="M6 9.5c4-1.3 8.5-1 12 1M7 13c3.2-1 6.6-.7 9.5.8M8 16.3c2.4-.7 4.8-.5 7 .6" />
      </svg>
    ),
  },
  {
    id: "general",
    label: "通用",
    color: "linear-gradient(135deg, #8E8E93, #636366)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
      </svg>
    ),
  },
];

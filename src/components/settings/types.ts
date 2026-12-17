import type { Settings } from "../../lib/settings";
import type { AccountStatus } from "../../lib/spotify";

/** 每一页都拿到的东西：当前设置和改设置的函数 */
export interface PageProps {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
}

export interface SettingsPanelProps {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  palette: string[];
  artworkUrl: string | null;
  bgImage: string | null;
  account: AccountStatus;
  accountBusy: boolean;
  onLogin: () => void;
  onLogout: () => void;
  onClose: () => void;
  /** 启动时查到的更新信息，没查到为 null */
  updateInfo?: UpdateInfo | null;
}

export interface UpdateInfo {
  current: string;
  latest: string;
  hasUpdate: boolean;
}

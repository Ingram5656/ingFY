import { useLayoutEffect, lazy, Suspense, useRef, useState, type CSSProperties } from "react";
import { lastPage, openSettingsPage, type PageId } from "../../lib/settingsPage";
import { lightPalette } from "../../lib/settings";
import { t, useLang } from "../../lib/i18n";
import type { SettingsPanelProps } from "./types";
import { GeneralSection } from "./GeneralPage";
import { LookPage } from "./LookPage";
import { LyricsPage } from "./LyricsPage";
import { DesktopPage } from "./DesktopPage";
import { LightsPage } from "./LightsPage";
import { SpotifyPage } from "./SpotifyPage";
import { IslandSection } from "./IslandPage";
import { ChatSection } from "./ChatPage";
import { NAV } from "./nav";

const SleepSection = lazy(() => import("./SleepPage"));

export type { UpdateInfo } from "./types";

export function SettingsPanel(p: SettingsPanelProps) {
  useLang();
  const { settings: s, update } = p;
  const lightPal = lightPalette(s, p.palette);
  const [page, setPageRaw] = useState<PageId>(lastPage);
  const pagesTop=useRef(new Map<PageId,number>());
  const pane=useRef<HTMLDivElement|null>(null);
  const direction=useRef(1);
  const setPage = (id: PageId) => {
    if(id===page)return;
    pagesTop.current.set(page,pane.current?.scrollTop??0);
    direction.current=NAV.findIndex(item=>item.id===id)>NAV.findIndex(item=>item.id===page)?1:-1;
    openSettingsPage(id);
    setPageRaw(id);
  };

  useLayoutEffect(()=>{if(pane.current)pane.current.scrollTop=pagesTop.current.get(page)??0;},[page]);

  const pages: Record<PageId, JSX.Element> = {
    look: <LookPage settings={s} update={update} palette={p.palette} bgImage={p.bgImage} artworkUrl={p.artworkUrl} />,
    lyrics: <LyricsPage settings={s} update={update} palette={p.palette} />,
    desktop: <DesktopPage settings={s} update={update} palette={p.palette} />,
    lights: <LightsPage settings={s} update={update} palette={p.palette} />,
    spotify: <SpotifyPage account={p.account} accountBusy={p.accountBusy} onLogin={p.onLogin} onLogout={p.onLogout} />,
    island: <IslandSection settings={s} update={update} palette={p.palette} lightPal={lightPal} artworkUrl={p.artworkUrl} />,
    chat: <ChatSection settings={s} update={update} artworkUrl={p.artworkUrl} />,
    sleep: <Suspense fallback={null}><SleepSection settings={s} update={update} /></Suspense>,
    general: <GeneralSection initial={p.updateInfo} settings={s} update={update} />,
  };

  const current = NAV.find((n) => n.id === page)!;
  return (
    <div className="st-backdrop" onPointerDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className="st-panel glass glass--thick" role="dialog" aria-modal="true" aria-labelledby="st-title">
        {/* 左边：分类 */}
        <nav className="st-nav" aria-label={t("设置分类")}>
          <h2 id="st-title">{t("设置")}</h2>
          {NAV.map((n) => (
            <button
              key={n.id}
              className={`st-nav-item${page === n.id ? " is-on" : ""}`}
              aria-current={page === n.id ? "page" : undefined}
              onClick={() => setPage(n.id)}
            >
              <span className="st-icon" style={{ background: n.color }} aria-hidden="true">
                {n.icon}
              </span>
              <span>{t(n.label)}</span>
              {n.id === "general" && p.updateInfo?.hasUpdate && <span className="st-badge" aria-label={t("有新版本")} />}
              {n.id === "spotify" && p.account.loggedIn && p.account.needsReauth && <span className="st-badge" aria-label={t("需要重新连接")} />}
            </button>
          ))}
        </nav>

        {/* 右边：当前分类的内容 */}
        <div className="st-main">
          <header className="st-main-head">
            <h3>{t(current.label)}</h3>
            <button className="st-btn st-btn--primary st-done" onClick={p.onClose}>
              {t("完成")}
            </button>
          </header>
          <div ref={pane} className="st-page" key={page} style={{"--direction":direction.current} as CSSProperties}>
            {pages[page]}
          </div>
        </div>
      </div>
    </div>
  );
}


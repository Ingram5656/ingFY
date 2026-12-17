import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t, tMsg } from "../../lib/i18n";
import { Group, Toggle } from "./controls";
import type { SettingsPanelProps } from "./types";

const DASHBOARD = "https://developer.spotify.com/dashboard";
/**
 * 登录方式：用 ingfy 自带的 Spotify 应用（只有名单里的最多 5 个账号能登录），
 * 或者填自己在开发者后台建的应用的 Client ID（不占名额，需要自己有 Premium）。
 */
function ClientSection() {
  const [info, setInfo] = useState<{ clientId: string | null; redirectUri: string } | null>(null);
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    invoke<{ clientId: string | null; redirectUri: string }>("spotify_client_get")
      .then((r) => {
        setInfo(r);
        setOwn(!!r.clientId);
        setDraft(r.clientId ?? "");
      })
      .catch(() => {});
  }, []);

  const apply = async (id: string | null) => {
    try {
      await invoke("spotify_client_set", { clientId: id });
      setInfo((i) => (i ? { ...i, clientId: id } : i));
      setMsg({ text: id ? t("已保存。点上面的「连接 Spotify」，用你自己的应用登录。") : t("已改回 ingfy 自带的应用，需要重新连接。") });
    } catch (e) {
      setMsg({ text: tMsg(String(e)), error: true });
    }
  };

  const toggle = (v: boolean) => {
    setOwn(v);
    setMsg(null);
    // 关掉时如果之前保存过自己的 ID，就改回自带的
    if (!v && info?.clientId) void apply(null);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(info?.redirectUri ?? "http://127.0.0.1:43821/callback");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 剪贴板不可用就算了，地址就在旁边 */
    }
  };

  const saved = info?.clientId ?? null;
  const dirty = draft.trim().toLowerCase() !== (saved ?? "");
  return (
    <Group
      title={t("登录方式")}
      foot={
        msg ? <span className={msg.error ? "st-warn" : undefined}>{msg.text}</span> : undefined
      }
    >
      <Toggle label={t("使用自己的 Client ID")} sub={saved ? t("正在使用你自己的 Spotify 应用") : t("现在用的是 ingfy 自带的应用")} on={own} onChange={toggle} />
      {own && (
        <>
          <div className="st-cell">
            <span className="st-cell-label">Client ID</span>
            <div className="st-input-row">
              <input
                className="st-input"
                value={draft}
                placeholder={t("粘贴 32 位 Client ID")}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => {
                  setDraft(e.target.value);
                  setMsg(null);
                }}
                onKeyDown={(e) => e.key === "Enter" && dirty && draft.trim() && void apply(draft.trim())}
              />
              <button className="st-btn st-btn--primary" disabled={!dirty || !draft.trim()} onClick={() => void apply(draft.trim())}>
                {t("保存")}
              </button>
            </div>
          </div>
          <div className="st-cell">
            <span className="st-cell-label">{t("怎么申请（两分钟）")}</span>
            <ol className="st-steps">
              <li>
                {t("打开 Spotify 开发者后台，用你的 Spotify 账号登录。")}
                <button className="st-link" onClick={() => void invoke("open_url", { url: DASHBOARD })}>
                  {t("打开开发者后台")}
                </button>
              </li>
              <li>{t("点 Create app，名字和描述随便填。")}</li>
              <li>
                {t("Redirect URI 填")}
                <code className="st-code">{info?.redirectUri ?? "http://127.0.0.1:43821/callback"}</code>
                <button className="st-chip" onClick={copy}>
                  {copied ? t("已复制") : t("复制")}
                </button>
              </li>
              <li>{t("“Which API/SDKs are you planning to use” 勾选 Web API，同意条款后保存。")}</li>
              <li>{t("在应用的 Settings 里复制 Client ID，粘贴到上面，点保存，然后连接 Spotify。")}</li>
            </ol>
          </div>
        </>
      )}
    </Group>
  );
}

// ------------------------------------------------------------------ 聊天模式

export function SpotifyPage(p: Pick<SettingsPanelProps, "account" | "accountBusy" | "onLogin" | "onLogout">) {
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  useEffect(() => {
    void invoke<string | null>("spotify_storage_warning").then(setStorageWarning).catch(() => {});
  }, [p.account]);
  return (
    <>
      <Group>
        <div className="st-cell st-account">
          <span className="st-spotify" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0E2A17" strokeWidth="2.2" strokeLinecap="round">
              <path d="M6 9.5c4-1.3 8.5-1 12 1M7 13c3.2-1 6.6-.7 9.5.8M8 16.3c2.4-.7 4.8-.5 7 .6" />
            </svg>
          </span>
          <span className="st-option-text">
            {p.account.loggedIn ? (
              <>
                <span>{p.account.displayName}</span>
                <small className={p.account.needsReauth ? "st-warn" : undefined}>
                  {p.account.expired ? t("登录已过期") : p.account.needsReauth ? t("需要重新连接一次，授予新的权限") : t("已连接")}
                </small>
              </>
            ) : (
              <>
                <span>{t("未连接")}</span>
                <small>{t("连接后可以收藏正在播放的歌")}</small>
              </>
            )}
          </span>
          {p.account.loggedIn && p.account.needsReauth ? (
            <button className="st-btn st-btn--spotify" onClick={p.onLogin} disabled={p.accountBusy}>
              {p.accountBusy ? t("等待浏览器授权…") : t("重新连接")}
            </button>
          ) : p.account.loggedIn ? (
            <button className="st-btn" onClick={p.onLogout}>
              {t("断开")}
            </button>
          ) : (
            <button className="st-btn st-btn--spotify" onClick={p.onLogin} disabled={p.accountBusy}>
              {p.accountBusy ? t("等待浏览器授权…") : t("连接 Spotify")}
            </button>
          )}
        </div>
      </Group>
      {storageWarning && <div className="st-foot" role="alert">{tMsg(storageWarning)}</div>}
      <ClientSection />
    </>
  );
}

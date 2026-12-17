import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import type { Settings } from "../../lib/settings";
import { restoreBackup } from "../../lib/settings";
import { useRepeat } from "../MoreMenu";
import { t, tMsg } from "../../lib/i18n";
import { listen } from "@tauri-apps/api/event";
import { cacheSize, clearCaches, formatBytes } from "../../lib/cache";
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, accelCaps, accelFromEvent, heldModifiers, shortcutsOf, suspendShortcuts, useShortcutErrors, type ShortcutAction } from "../../lib/shortcuts";
import { Group, Toggle } from "./controls";
import type { UpdateInfo } from "./types";

/**
 * 快捷键：点右边的按键帽开始录新组合，按下去就换上；Esc 取消，⌫ / Delete 清空（不用这个快捷键）。
 * 录制时所有全局快捷键先停用，免得按到旧组合触发了动作。
 * 同一个组合只能给一个动作用：录到别的动作正在用的组合，就从那个动作上挪过来
 */
function ShortcutsGroup({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const map = shortcutsOf(settings.shortcuts);
  const errors = useShortcutErrors();
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [held, setHeld] = useState<string[]>([]);
  const [hint, setHint] = useState<{ action: ShortcutAction; text: string } | null>(null);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!recording) return;
    suspendShortcuts(true);
    setHeld([]);
    const done = () => {
      setRecording(null);
      setHeld([]);
    };
    const onDown = (e: KeyboardEvent) => {
      // 录制时的按键都归这里，别让面板的 Esc 关闭、方向键翻页之类的处理拿到
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return done();
      if ((e.code === "Backspace" || e.code === "Delete") && !e.ctrlKey && !e.altKey && !e.metaKey) {
        update({ shortcuts: { ...map, [recording]: "" } });
        setNote("");
        return done();
      }
      const r = accelFromEvent(e);
      if (r === "partial") return setHeld(heldModifiers(e));
      if (r === "needs-mod") return setHint({ action: recording, text: t("要和 Ctrl、Alt 或 Win 一起按") });
      if (!r) return;
      const next = { ...map, [recording]: r.accel };
      const taken = SHORTCUT_ACTIONS.find((a) => a.id !== recording && map[a.id] === r.accel);
      if (taken) {
        next[taken.id] = "";
        setNote(t("这个组合原来给「{action}」用，已经挪过来了", { action: t(taken.label) }));
      } else setNote("");
      setHint(null);
      update({ shortcuts: next });
      done();
    };
    const onUp = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      setHeld(heldModifiers(e));
    };
    // 点到别处、窗口失去焦点就算取消
    const onBlur = () => done();
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", onBlur);
      suspendShortcuts(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  const changed = SHORTCUT_ACTIONS.some((a) => map[a.id] !== DEFAULT_SHORTCUTS[a.id]);
  return (
    <Group
      title={t("快捷键")}
      foot={
        note || changed ? (
          <>
            {note && <span>{note} </span>}
            {changed && (
              <button
                className="st-link"
                onClick={() => {
                  setNote("");
                  update({ shortcuts: { ...DEFAULT_SHORTCUTS } });
                }}
              >
                {t("恢复默认")}
              </button>
            )}
          </>
        ) : undefined
      }
    >
      {SHORTCUT_ACTIONS.map((a) => {
        const rec = recording === a.id;
        const caps = rec ? held : accelCaps(map[a.id]);
        const problem = rec ? (hint?.action === a.id ? hint.text : "") : errors[a.id] ? t(errors[a.id]!) : "";
        return (
          <div className={`st-cell st-key${problem ? " has-problem" : ""}`} key={a.id}>
            <span className="st-key-label">
              {t(a.label)}
              {problem && <small className="st-key-problem">{problem}</small>}
            </span>
            <button
              className={`st-kbd-btn${rec ? " is-recording" : ""}${!map[a.id] && !rec ? " is-empty" : ""}`}
              aria-label={rec ? t("按下新的组合键，Esc 取消，Delete 清空") : t("修改「{action}」的快捷键", { action: t(a.label) })}
              aria-pressed={rec}
              onClick={() => {
                setHint(null);
                setRecording(rec ? null : a.id);
              }}
            >
              <span className="st-kbds">
                {caps.length ? caps.map((x, i) => <kbd key={i}>{x}</kbd>) : <span className="st-kbd-empty">{rec ? t("按下新组合") : t("未设置")}</span>}
              </span>
            </button>
          </div>
        );
      })}
    </Group>
  );
}
/** 通用：开机自启、快捷键、版本与更新 */
/** 整体歌词时间：按住 + / − 连续调，点中间的数字回到 0 */
function DelayRow({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  const ref = useRef(value);
  ref.current = value;
  const set = (ms: number) => {
    const v = Math.max(-5000, Math.min(5000, Math.round(ms / 100) * 100));
    ref.current = v;
    onChange(v);
  };
  const minus = useRepeat(() => set(ref.current - 100));
  const plus = useRepeat(() => set(ref.current + 100));
  const sec = (value / 1000).toFixed(1);
  const text = value === 0 ? t("准时") : value > 0 ? t("所有歌词提前 {s}s", { s: sec }) : t("所有歌词推后 {s}s", { s: sec.slice(1) });
  return (
    <div className="st-cell st-toggle">
      <span className="st-option-text">
        <span>{t("整体提前 / 推后")}</span>
        <small>{text}</small>
      </span>
      <div className="mm-stepper st-stepper" role="group" aria-label={t("整体提前 / 推后")}>
        <button aria-label={t("所有歌词推后 0.1 秒")} title={t("按住连续调")} {...minus}>
          −
        </button>
        <button className="mm-reset" aria-label={t("恢复准时")} disabled={value === 0} onClick={() => set(0)}>
          {t("{s} 秒", { s: value === 0 ? "0.0" : (value > 0 ? "+" : "") + sec })}
        </button>
        <button aria-label={t("所有歌词提前 0.1 秒")} title={t("按住连续调")} {...plus}>
          +
        </button>
      </div>
    </div>
  );
}
function BackupControls({ settings }: { settings: Settings }) {
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const backup = async () => {
    try {
      await invoke("backup_settings", { data: JSON.stringify({ ...settings, chatAvatar: undefined }) });
      setMessage(t("已备份到应用配置目录"));
    } catch { setMessage(t("备份失败，请检查可用空间")); }
  };
  return <Group title={t("设置备份")} foot={message || t("仅保存偏好设置，不含账号、图片、视频和字体文件")}>
    <div className="st-cell st-update">
      <span className="st-option-text">{confirm ? t("恢复后会重新加载窗口") : t("本机备份")}</span>
      <button className="st-btn" onClick={() => confirm ? setConfirm(false) : void backup()}>{confirm ? t("取消") : t("备份")}</button>
      <button className="st-btn" onClick={() => {
        if (!confirm) { setConfirm(true); return; }
        setConfirm(false);
        void restoreBackup().catch(() => setMessage(t("未找到有效备份")));
      }}>{confirm ? t("确认恢复") : t("恢复")}</button>
    </div>
  </Group>;
}
export function GeneralSection({ initial, settings, update }: { initial?: UpdateInfo | null; settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [info, setInfo] = useState<UpdateInfo | null>(initial ?? null);
  const [state, setState] = useState<"idle" | "checking" | "installing">("idle");
  const [msg, setMsg] = useState("");

  const [version, setVersion] = useState("");
  useEffect(() => {
    invoke<boolean>("autostart_enabled").then(setAutostart).catch(() => setAutostart(false));
    getVersion().then(setVersion).catch(() => {});
  }, []);

  const toggleAutostart = async () => {
    try {
      setAutostart(await invoke<boolean>("set_autostart", { enabled: !autostart }));
    } catch (e) {
      setMsg(tMsg(String(e)));
    }
  };
  const check = async () => {
    setState("checking");
    setMsg("");
    try {
      const r = await invoke<UpdateInfo>("check_update");
      setInfo(r);
      if (!r.hasUpdate) setMsg(t("已经是最新版本"));
    } catch (e) {
      setMsg(tMsg(String(e)));
    } finally {
      setState("idle");
    }
  };
  // 缓存：显示占了多少硬盘空间，点一下清掉
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [cacheState, setCacheState] = useState<"idle" | "clearing" | "done">("idle");
  useEffect(() => {
    void cacheSize().then(setCacheBytes);
    // 硬盘上那部分是后台清的，清完重新量一次
    const un = listen("cache-cleared", () => {
      void cacheSize().then(setCacheBytes);
      setCacheState("done");
    });
    return () => void un.then((f) => f());
  }, []);
  useEffect(() => {
    if (cacheState === "idle") return;
    // 后端迟迟没回话也别一直转；"已清理"显示两秒后变回按钮
    const timer = setTimeout(() => setCacheState("idle"), cacheState === "clearing" ? 8000 : 2000);
    return () => clearTimeout(timer);
  }, [cacheState]);
  const clearCache = async () => {
    setCacheState("clearing");
    try {
      await clearCaches();
    } catch (e) {
      setCacheState("idle");
      setMsg(tMsg(String(e)));
    }
  };

  const install = async () => {
    if (!info?.hasUpdate) return;
    setState("installing");
    setMsg(t("正在下载并验证更新…"));
    try {
      await invoke("install_update", { version: info.latest });
    } catch (e) {
      setMsg(tMsg(String(e)));
      setState("idle");
    }
  };

  return (
    <>
      <Group title={t("语言")}>
        <div className="st-cell">
          <div className="st-seg" role="radiogroup" aria-label={t("语言")}>
            {(
              [
                ["system", t("跟随系统")],
                ["zh", "简体中文"],
                ["en", "English"],
              ] as const
            ).map(([id, name]) => (
              <button key={id} role="radio" aria-checked={(settings.language ?? "system") === id} onClick={() => update({ language: id })}>
                {name}
              </button>
            ))}
          </div>
        </div>
      </Group>
      <Group title={t("歌词时间")}>
        <DelayRow value={settings.lyricDelay ?? 0} onChange={(ms) => update({ lyricDelay: ms })} />
      </Group>
      <Group title={t("关掉主窗口时")}>
        <div className="st-cell">
          <div className="st-seg" role="radiogroup" aria-label={t("关掉主窗口时")}>
            {(
              [
                ["tray", t("留在托盘")],
                ["quit", t("直接退出")],
              ] as const
            ).map(([id, name]) => (
              <button key={id} role="radio" aria-checked={(settings.closeAction === "quit" ? "quit" : "tray") === id} onClick={() => update({ closeAction: id })}>
                {name}
              </button>
            ))}
          </div>
        </div>
      </Group>
      <Group>
        <Toggle
          label={t("开机自动启动")}
          sub={t("开机后只显示桌面歌词，主窗口留在托盘")}
          on={!!autostart}
          disabled={autostart === null}
          onChange={() => void toggleAutostart()}
        />
      </Group>
      <ShortcutsGroup settings={settings} update={update} />
      <BackupControls settings={settings} />
      <Group title={t("存储")}>
        <div className="st-cell st-update">
          <span>{t("缓存")}</span>
          <span className="st-cache-size">{cacheBytes === null ? "" : formatBytes(cacheBytes)}</span>
          <button className="st-btn" onClick={() => void clearCache()} disabled={cacheState !== "idle"}>
            {cacheState === "clearing" ? t("正在清理…") : cacheState === "done" ? t("已清理") : t("清理")}
          </button>
        </div>
      </Group>
      <Group title={t("关于")} foot={msg || undefined}>
        <div className="st-cell st-update">
          <span className="st-option-text">
            <span>
              ingfy {info?.current ?? version}
              {info?.hasUpdate && <em className="st-new">{t("新版本 {v}", { v: info.latest })}</em>}
            </span>
            <small>{info?.hasUpdate ? t("验证签名后自动安装") : t("从 GitHub 检查新版本")}</small>
          </span>
          {info?.hasUpdate ? (
            <button className="st-btn st-btn--primary" onClick={install} disabled={state !== "idle"}>
              {state === "installing" ? t("正在更新…") : t("立即更新")}
            </button>
          ) : (
            <button className="st-btn" onClick={check} disabled={state !== "idle"}>
              {state === "checking" ? t("正在检查…") : t("检查更新")}
            </button>
          )}
        </div>
      </Group>
      <Credits />
    </>
  );
}
const TAGLINE_KEY = "ingfy.tagline";
/** 关于页署名下面默认的那句话，可以点一下改成自己的 */
const DEFAULT_TAGLINE = "Do whatever you want and f**k the rest";
/** 关于页最下面的署名，以及一句自己写的话（点一下就能改，存在本地） */
function Credits() {
  const [line, setLine] = useState(() => {
    try {
      return localStorage.getItem(TAGLINE_KEY) ?? DEFAULT_TAGLINE;
    } catch {
      return DEFAULT_TAGLINE;
    }
  });
  const [editing, setEditing] = useState(false);
  const save = (v: string) => {
    const text = v.trim();
    setLine(text);
    setEditing(false);
    try {
      // 清空也记下来（存空字符串），不会又变回默认那句
      localStorage.setItem(TAGLINE_KEY, text);
    } catch {
      /* 存不下就算了 */
    }
  };
  return (
    <footer className="st-credits">
      <p className="st-made">
        Made by <strong>Ingram</strong> &amp; <strong>Claude</strong>
      </p>
      {editing ? (
        <input
          className="st-input st-tagline-input"
          autoFocus
          defaultValue={line}
          maxLength={60}
          placeholder={t("写一句你喜欢的话")}
          aria-label={t("写一句你喜欢的话")}
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save((e.target as HTMLInputElement).value);
            if (e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <button className={`st-tagline${line ? "" : " is-empty"}`} onClick={() => setEditing(true)} title={t("点一下修改")}>
          {line || t("点这里写一句你喜欢的话")}
        </button>
      )}
    </footer>
  );
}

import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { t } from "./lib/i18n";
import "./styles.css";

const label = getCurrentWindow().label;
function inRecovery() {
  try { return sessionStorage.getItem("ingfy.safe") === "1"; }
  catch { return false; }
}
document.documentElement.dataset.window = label;
const View = React.lazy({
  desktop: () => import("./views/DesktopLyrics"),
  island: () => import("./views/Island"),
  chat: () => import("./views/ChatWindow"),
}[label] ?? (() => import("./views/FullScreen")));

let lastReport = 0;
function report(kind: string, line = 0, column = 0) {
  if (kind !== "render" && Date.now() - lastReport < 1500) return;
  lastReport = Date.now();
  void invoke("report_fault", { kind, line, column }).catch(() => {});
}
window.addEventListener("error", (e) => report("script", e.lineno, e.colno));
window.addEventListener("unhandledrejection", () => report("promise"));

class Recovery extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { report("render"); }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="recovery" role="alert">
        <strong>{t("界面加载失败")}</strong>
        <button onClick={() => location.reload()}>{t("重新加载")}</button>
        {label === "main" && <button onClick={() => {
          // Safe mode is per launch, not a destructive reset of the user's profile.
          sessionStorage.setItem("ingfy.safe", "1");
          location.reload();
        }}>{t("用默认设置打开")}</button>}
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {inRecovery() && <button className="exit-recovery" onClick={() => {
      sessionStorage.removeItem("ingfy.safe");
      location.reload();
    }}>{t("仅本次使用默认设置")} · {t("退出恢复模式")}</button>}
    <Recovery><React.Suspense fallback={null}><View /></React.Suspense></Recovery>
  </React.StrictMode>,
);

import { useRef, useState } from "react";
import { importFont } from "../../lib/fonts";
import { CheckIcon } from "../Icons";
import { lyricScale } from "../../lib/settings";
import { t } from "../../lib/i18n";
import { Group, Toggle, Slider } from "./controls";
import type { PageProps, SettingsPanelProps } from "./types";

function FontControls({ settings: s, update }: PageProps) {
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const fonts = ["Microsoft YaHei UI", "SimSun", "KaiTi", "FangSong", "DengXian", "Segoe UI", "Georgia", "Arial"];
  return <Group title={t("歌词字体")} foot={error || t("可导入本地字体，最大 32 MB。实际粗细取决于字体支持。")}>
    <div className="st-cell st-update">
      <select className="font-choice" aria-label={t("歌词字体")} value={s.lyricFont} onChange={e => { setError(""); update({ lyricFont: e.target.value }); }}>
        <option value="">{t("系统默认")}</option>
        {fonts.map(name => <option key={name} value={name}>{name}</option>)}
        {s.lyricFont.startsWith("@") && <option value={s.lyricFont}>{s.lyricFont.split("/").pop()}</option>}
      </select>
      <button className="st-btn" onClick={() => picker.current?.click()}>{t("导入字体")}</button>
      <input type="file" ref={picker} hidden accept=".otf,.ttf,.woff,.woff2" onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = "";
        if (!file) return;
        try { update({ lyricFont: await importFont(file) }); setError(""); }
        catch { setError(t("字体无法读取或超过大小限制")); }
      }} />
    </div>
    <div className="st-cell"><Slider label={t("字体粗细")} min={1} max={9} display={String(s.lyricWeight)}
      value={s.lyricWeight / 100} onChange={v => update({ lyricWeight: v * 100 })} /></div>
    <div className="st-cell font-sample">{t("听见风吹过的声音")} · ingfy</div>
  </Group>;
}
export const LYRIC_PRESETS = [
  { c: "#FFFFFF", name: "白色" },
  { c: "#FFD166", name: "暖黄" },
  { c: "#7FD3FF", name: "天蓝" },
  { c: "#B8F2A0", name: "薄荷绿" },
  { c: "#FF8A80", name: "珊瑚红" },
  { c: "#C9A7FF", name: "淡紫" },
];

export function LyricsPage({ settings: s, update, palette }: PageProps & Pick<SettingsPanelProps, "palette">) {
  const p = { palette };
  const lyricColorSwatches = (
    <div className="st-swatches" role="radiogroup" aria-label={t("固定颜色")}>
      {LYRIC_PRESETS.map((c) => {
        const on = s.lyricColorMode === "custom" && s.lyricColor.toUpperCase() === c.c;
        return (
          <button
            key={c.c}
            className="st-swatch"
            role="radio"
            aria-checked={on}
            aria-label={t(c.name)}
            style={{ background: c.c }}
            onClick={() => update({ lyricColorMode: "custom", lyricColor: c.c })}
          />
        );
      })}
      <label className="st-swatch st-swatch--pick" aria-label={t("更多颜色")}>
        <input type="color" value={s.lyricColor} onChange={(e) => update({ lyricColorMode: "custom", lyricColor: e.target.value.toUpperCase() })} />
        {/* 自己挑的颜色不在预设里时显示该颜色，否则显示彩色色环 */}
        <span
          style={{
            background:
              s.lyricColorMode === "custom" && !LYRIC_PRESETS.some((c) => c.c === s.lyricColor.toUpperCase())
                ? s.lyricColor
                : "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)",
          }}
        />
      </label>
    </div>
  );
  return (
    <>
      <FontControls settings={s} update={update} />
      <Group title={t("唱到的字的颜色")}>
        <button className="st-cell st-choice" role="radio" aria-checked={s.lyricColorMode === "album"} onClick={() => update({ lyricColorMode: "album" })}>
          <span className="st-dot" style={{ background: `linear-gradient(135deg, ${p.palette[0]}, ${p.palette[p.palette.length - 1]})` }} />
          <span className="st-option-text">
            <span>{t("跟随专辑")}</span>
            <small>{t("换歌时自动换色")}</small>
          </span>
          {s.lyricColorMode === "album" && <CheckIcon />}
        </button>
        <div className="st-cell">
          <span className="st-cell-label">{t("固定颜色")}</span>
          {lyricColorSwatches}
        </div>
      </Group>
      <Group>
        <Toggle label={t("智能对比度")} sub={t("随背景明暗调整歌词衬底")} on={s.smartContrast} onChange={v => update({ smartContrast: v })} />
        <Toggle label={t("弹性滚动")} sub={t("跟随当前句平滑移动，支持系统减少动态效果")} on={s.lyricSpring} onChange={v => update({ lyricSpring: v })} />
        <Toggle label={t("显示翻译")} sub={t("外语歌有翻译时，在每句下面显示")} on={s.showTranslation} onChange={(v) => update({ showTranslation: v })} />
        <Toggle label={t("显示罗马音")} sub={t("日语歌有罗马音时，在原文下面显示")} on={s.showRomaji} onChange={(v) => update({ showRomaji: v })} />
      </Group>
      <Group
        foot={
          s.lyricSize !== 50 ? (
            <button className="st-link" onClick={() => update({ lyricSize: 50 })}>
              {t("恢复默认字号")}
            </button>
          ) : undefined
        }
      >
        <div className="st-cell">
          <Slider label={t("字号")} value={s.lyricSize} display={`${Math.round(lyricScale(s.lyricSize) * 100)}%`} onChange={(v) => update({ lyricSize: v })} />
        </div>
      </Group>
    </>
  );
}

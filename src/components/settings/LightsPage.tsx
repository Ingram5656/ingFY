import { useEffect, useRef, useState } from "react";
import type { Settings } from "../../lib/settings";
import { lightOrderOf } from "../../lib/settings";
import type { LightStyle } from "../Lights";
import { COLOR_PRESETS, pickGradient } from "../../lib/palette";
import { lightPalette, thickScale } from "../../lib/settings";
import { Lights } from "../Lights";
import { t } from "../../lib/i18n";
import { preset, presets, qualities, tunings, type Tune } from "../../lib/visuals";
import { Group, Toggle, Slider } from "./controls";
import type { PageProps, SettingsPanelProps } from "./types";

export const LIGHT_STYLES: { id: LightStyle; label: string }[] = [
  { id: "ink", label: "墨晕" },
  { id: "hist", label: "直方图" },
  { id: "ring", label: "圆环" },
  { id: "wave", label: "声波" },
];
/** 设置里的灯效也按顶栏拖出来的顺序排 */
export function orderedStyles(order: LightStyle[] | undefined) {
  return lightOrderOf(order).map((id) => LIGHT_STYLES.find((l) => l.id === id)!);
}
/** 滑块数值的文字说明：50 附近是"默认" */
export function levelWord(v: number): string {
  if (v <= 15) return t("很低");
  if (v < 40) return t("低");
  if (v <= 60) return t("默认");
  if (v < 85) return t("高");
  return t("很高");
}
/**
 * 拾音灯预览：和全屏界面同一套灯，按 1440 宽的设计尺寸画好后整体缩小。
 * 正在放歌时跟着真实声音跳，没声音时用一段假节奏，拖滑块马上能看出差别。
 */
function LightPreview({ style, palette, thickness, beat }: { style: LightStyle; palette: string[]; thickness: number; beat: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1440));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className={`st-lpv${style === "ink" ? " is-ink" : ""}`} ref={boxRef} aria-label={t("拾音灯预览")} role="img">
      <div className="st-lpv-stage" style={{ transform: `scale(${scale})` }}>
        <Lights palette={palette} style={style} playing reactive={beat} thickness={thickness} demo />
      </div>
      {!beat && <span className="st-lpv-tag">{t("跟着节拍闪烁已关闭")}</span>}
    </div>
  );
}
/** 灯效缩略图：用当前专辑色画一个小样 */
export function LightThumb({ id, palette }: { id: LightStyle; palette: string[] }) {
  // 墨晕的配色是固定的，缩略图也不跟专辑色
  if (id === "ink") {
    return (
      <span className="thumb-ink">
        <i />
        <i />
        <i />
      </span>
    );
  }
  if (id === "ring") {
    return (
      <span className="thumb-ring">
        {Array.from({ length: 16 }, (_, i) => (
          <span
            key={i}
            style={{
              transform: `rotate(${i * 22.5}deg) translateY(-14px)`,
              height: `${6 + 8 * Math.abs(Math.sin(i * 0.8))}px`,
              background: pickGradient(palette, Math.abs(8 - i), 9),
            }}
          />
        ))}
      </span>
    );
  }
  const n = id === "hist" ? 9 : 12;
  return (
    <span className={`thumb-bars thumb-bars--${id}`}>
      {Array.from({ length: n }, (_, i) => {
        const v =
          id === "hist" ? Math.exp(-i / 5) * (0.7 + 0.3 * Math.abs(Math.sin(i))) : Math.abs(Math.sin(i * 0.9 + 0.4));
        return <span key={i} style={{ height: `${20 + v * 70}%`, background: pickGradient(palette, i, n) }} />;
      })}
    </span>
  );
}
function VisualSettings({s,update}:{s:Settings;update:(v:Partial<Settings>)=>void}) {
  const profile = s.profiles[s.lightStyle] ?? preset("沉浸");
  const save = (patch: Partial<Tune>) => update({profiles:{...s.profiles,[s.lightStyle]:{...profile,...patch}}});
  return <>
    <Group title={t("视觉风格")} foot={t("调节只影响当前灯效。选择预设会重置当前灯效的参数。")}>
      <div className="st-cell visual-presets">
        {presets.map((v,i)=><button key={v} aria-pressed={profile.preset===v} onClick={()=>save(preset(v))}>
          <span className="preset-art" style={{backgroundImage:[
            "radial-gradient(circle,#fff 3%,#bbc1e644 6%,transparent 48%)",
            "radial-gradient(ellipse at bottom,#ffc9b4,#b179ba 38%,#373664)",
            "repeating-radial-gradient(circle at 50% 120%,#509bbe66 2px,#34419d22 5px,#202848 10px)",
            "repeating-linear-gradient(115deg,#fd8b83,#923484 4px,#411e69 8px)",
            "radial-gradient(ellipse at 40% 96%,#fac093,#582c42 24%,#131725 66%)",
            "conic-gradient(from 45deg,#5266cb,#ff80bb,#6333a3,#56efeb,#5266cb)",
            "linear-gradient(155deg,#5cafa4,#172f3c 72%)"
          ][i]}}/>{t(v)}</button>)}
      </div>
      <div className="st-cell"><span>{t("画质")}</span><div className="st-seg" role="radiogroup" aria-label={t("画质")}>
        {qualities.map(q=><button key={q} role="radio" aria-checked={profile.quality===q} onClick={()=>save({quality:q})}>{t(q)}</button>)}
      </div></div>
      <Toggle label={t("随音乐强弱变化")} sub={t("根据节拍密度、音量和歌词时间调整场景")} on={profile.adaptive} onChange={adaptive=>save({adaptive})}/>
      <Toggle label={t("歌词互动")} on={profile.words} onChange={words=>save({words})}/>
      <Toggle label={t("暂停时轻微呼吸")} on={profile.breathe} onChange={breathe=>save({breathe})}/>
      {s.lightStyle==="ink" && <Toggle label={t("淡彩水墨")} on={profile.tint} onChange={tint=>save({tint})}/>}
      <details className="tune-details"><summary>{t("精细调节")}</summary>
        {(Object.keys(tunings) as (keyof typeof tunings)[]).map(k=><div key={k} className="st-cell">
          <Slider label={t(tunings[k])} value={profile[k]} display={String(profile[k])} onChange={v=>save({[k]:v})}/>
        </div>)}
        <div className="st-cell"><button className="st-link" onClick={()=>save(preset(profile.preset))}>{t("恢复预设")}</button></div>
      </details>
    </Group>
    <Group title={t("渲染与性能")}>
      <Toggle label={t("WebGL 2 光影")} sub={t("设备不支持时自动使用基础渲染")} on={s.gpuEffects} onChange={gpuEffects=>update({gpuEffects})}/>
      <Toggle label={t("使用电池时节能")} on={s.autoBattery} onChange={autoBattery=>update({autoBattery})}/>
      <Toggle label={t("显示性能数据")} sub={t("帧率、绘制耗时、画质和估算节拍")} on={s.showMetrics} onChange={showMetrics=>update({showMetrics})}/>
    </Group>
  </>;
}

export function LightsPage({ settings: s, update, palette }: PageProps & Pick<SettingsPanelProps, "palette">) {
  const lightPal = lightPalette(s, palette);
  return (
    <>
      <Group>
        <Toggle label={t("拾音灯")} on={s.lightsOn} onChange={(v) => update({ lightsOn: v })} />
        {s.lightsOn && (
          <>
            <Toggle label={t("3D 模式")} sub={t("镜头转过去，灯和歌词都变成立体的")} on={s.light3d} onChange={(v) => update({ light3d: v })} />
            <Toggle label={t("显示歌词")} on={s.showLyrics} onChange={(v) => update({ showLyrics: v })} />
            <Toggle label={t("显示专辑信息")} on={s.showAlbum} onChange={(v) => update({ showAlbum: v })} />
          </>
        )}
      </Group>
      <Group title={t("灯效")}>
        <div className="st-cell">
          <div className="st-fx" role="radiogroup" aria-label={t("灯效样式")}>
            {orderedStyles(s.lightOrder).map((l) => (
              <button key={l.id} className="st-tile" role="radio" aria-checked={s.lightStyle === l.id} onClick={() => update({ lightStyle: l.id, lightsOn: true })}>
                <span className="st-thumb st-thumb--fx">
                  <LightThumb id={l.id} palette={lightPal} />
                </span>
                <span>{t(l.label)}</span>
              </button>
            ))}
          </div>
        </div>
        <Toggle label={t("跟着节拍闪烁")} sub={t("关掉后灯光只缓慢呼吸")} on={s.beat} onChange={(v) => update({ beat: v })} />
      </Group>
      <VisualSettings s={s} update={update}/>
      <Group
        title={t("粗细和灵敏度")}
        foot={
          s.lightThickness !== 50 || s.lightSensitivity !== 50 || s.lightResponse !== 50 ? (
            <button className="st-link" onClick={() => update({ lightThickness: 50, lightSensitivity: 50, lightResponse: 50 })}>
              {t("恢复默认")}
            </button>
          ) : undefined
        }
      >
        {s.lightsOn && <div className="st-cell">
          <LightPreview style={s.lightStyle} palette={lightPal} thickness={thickScale(s.lightThickness)} beat={s.beat} />
        </div>}
        <div className="st-cell">
          <Slider label={t("粗细")} value={s.lightThickness} display={`${Math.round(thickScale(s.lightThickness) * 100)}%`} onChange={(v) => update({ lightThickness: v })} />
        </div>
        <div className="st-cell">
          <Slider label={t("灵敏度")} value={s.lightSensitivity} display={levelWord(s.lightSensitivity)} onChange={(v) => update({ lightSensitivity: v })} />
        </div>
        <div className="st-cell">
          <Slider label={t("反应速度")} value={s.lightResponse} display={levelWord(s.lightResponse)} onChange={(v) => update({ lightResponse: v })} />
        </div>
      </Group>
      {/* 墨晕的颜色是固定的，亮度、鲜艳度和配色都不起作用 */}
      <div className={s.lightStyle === "ink" ? "st-locked" : undefined} aria-disabled={s.lightStyle === "ink" || undefined}>
      <Group>
        <div className="st-cell">
          <Slider label={t("亮度")} value={s.lightBrightness} display={`${s.lightBrightness}`} onChange={(v) => update({ lightBrightness: v })} />
        </div>
        <div className="st-cell">
          <Slider label={t("色彩鲜艳度")} value={s.vividness} display={`${s.vividness}`} onChange={(v) => update({ vividness: v })} />
        </div>
      </Group>
      <Group title={t("颜色")}>
        <div className="st-cell">
          <div className="st-seg" role="radiogroup" aria-label={t("拾音灯颜色来源")}>
            {(
              [
                ["album", t("取自专辑")],
                ["custom", t("固定配色")],
              ] as const
            ).map(([id, name]) => (
              <button key={id} role="radio" aria-checked={s.lightColorMode === id} onClick={() => update({ lightColorMode: id })}>
                {name}
              </button>
            ))}
          </div>
        </div>
        {s.lightColorMode === "custom" && (
          <>
            <div className="st-cell">
              <div className="st-presets" role="radiogroup" aria-label={t("配色主题")}>
                {COLOR_PRESETS.map((c) => {
                  const on = s.lightA === c.a && s.lightB === c.b;
                  return (
                    <button key={c.id} className="st-preset" role="radio" aria-checked={on} onClick={() => update({ lightA: c.a, lightB: c.b })}>
                      <span style={{ background: `linear-gradient(90deg, ${c.a}, ${c.b})` }} />
                      {t(c.name)}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="st-cell">
              <div className="st-pickers">
                <label className="st-pick">
                  <input type="color" value={s.lightA} onChange={(e) => update({ lightA: e.target.value.toUpperCase() })} />
                  {t("起始色")}
                </label>
                <span className="st-grad" style={{ background: `linear-gradient(90deg, ${s.lightA}, ${s.lightB})` }} aria-hidden="true" />
                <label className="st-pick">
                  <input type="color" value={s.lightB} onChange={(e) => update({ lightB: e.target.value.toUpperCase() })} />
                  {t("结束色")}
                </label>
                <button className="st-link" onClick={() => update({ lightA: s.lightB, lightB: s.lightA })}>
                  {t("对调")}
                </button>
              </div>
            </div>
          </>
        )}
      </Group>
      </div>
    </>
  );
}

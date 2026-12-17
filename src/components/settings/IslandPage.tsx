import type { Settings } from "../../lib/settings";
import { CheckIcon } from "../Icons";
import { islandScale } from "../../lib/settings";
import { VinylEditor } from "../Vinyl";
import { t } from "../../lib/i18n";
import { Group, Toggle, Slider } from "./controls";
import { LYRIC_PRESETS } from "./LyricsPage";
import { LightThumb, orderedStyles } from "./LightsPage";

export function IslandSection({
  settings: s,
  update,
  palette,
  lightPal,
  artworkUrl,
}: {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  palette: string[];
  lightPal: string[];
  artworkUrl: string | null;
}) {
  const v = s.islandVinyl;
  const discColors: [string, string] = v.colorMode === "custom" ? [v.a, v.b] : [palette[1] ?? "#FF6F91", palette[palette.length - 1] ?? "#6F48C6"];
  const customColor = s.islandLyricColorMode === "custom";
  return (
    <>
      <Group>
        <Toggle label={t("显示灵动岛")} sub={t("在屏幕顶部显示正在唱的歌词")} on={s.islandOn} onChange={(on) => update({ islandOn: on })} />
      </Group>

      <Group title={t("模式")}>
        <div className="st-cell">
          <div className="st-seg" role="radiogroup" aria-label={t("模式")}>
            {(
              [
                [false, t("不锁定")],
                [true, t("锁定")],
              ] as const
            ).map(([id, name]) => (
              <button key={String(id)} role="radio" aria-checked={s.islandLocked === id} onClick={() => update({ islandLocked: id })}>
                {name}
              </button>
            ))}
          </div>
        </div>
      </Group>

      <Group title={t("大小")}>
        <div className="st-cell">
          <Slider label={t("灵动岛大小")} value={s.islandSize} display={`${Math.round(islandScale(s.islandSize) * 100)}%`} onChange={(n) => update({ islandSize: n })} />
        </div>
      </Group>

      <Group title={t("左边显示")}>
        <div className="st-cell">
          <div className="st-seg" role="radiogroup" aria-label={t("左边显示")}>
            {(
              [
                ["album", t("专辑封面")],
                ["vinyl", t("唱片")],
              ] as const
            ).map(([id, name]) => (
              <button key={id} role="radio" aria-checked={s.islandLeft === id} onClick={() => update({ islandLeft: id })}>
                {name}
              </button>
            ))}
          </div>
        </div>
        {s.islandLeft === "vinyl" && (
          <div className="st-cell st-vinyl-editor">
            <VinylEditor
              value={v}
              onChange={(patch) => update({ islandVinyl: { ...v, ...patch } })}
              colors={discColors}
              artUrl={artworkUrl}
              lyricLabel={false}
            />
          </div>
        )}
      </Group>

      <Group title={t("背景拾音灯")}>
        <Toggle label={t("拾音灯")} sub={t("关掉后背景是纯黑")} on={s.islandLightsOn} onChange={(on) => update({ islandLightsOn: on })} />
        <div className={`st-cell${s.islandLightsOn ? "" : " is-disabled"}`}>
          <div className="st-fx" role="radiogroup" aria-label={t("灯效样式")}>
            {orderedStyles(s.lightOrder).map((l) => (
              <button
                key={l.id}
                className="st-tile"
                role="radio"
                aria-checked={s.islandLightStyle === l.id}
                disabled={!s.islandLightsOn}
                onClick={() => update({ islandLightStyle: l.id })}
              >
                <span className="st-thumb st-thumb--fx">
                  <LightThumb id={l.id} palette={lightPal} />
                </span>
                <span>{t(l.label)}</span>
              </button>
            ))}
          </div>
        </div>
      </Group>

      <Group title={t("字幕颜色")}>
        <button className="st-cell st-choice" role="radio" aria-checked={!customColor} onClick={() => update({ islandLyricColorMode: "album" })}>
          <span className="st-dot" style={{ background: `linear-gradient(135deg, ${palette[0]}, ${palette[palette.length - 1]})` }} />
          <span className="st-option-text">
            <span>{t("跟随专辑")}</span>
            <small>{t("换歌时自动换色")}</small>
          </span>
          {!customColor && <CheckIcon />}
        </button>
        <div className="st-cell">
          <span className="st-cell-label">{t("固定颜色")}</span>
          <div className="st-swatches" role="radiogroup" aria-label={t("固定颜色")}>
            {LYRIC_PRESETS.map((c) => (
              <button
                key={c.c}
                className="st-swatch"
                role="radio"
                aria-checked={customColor && s.islandLyricColor.toUpperCase() === c.c}
                aria-label={t(c.name)}
                style={{ background: c.c }}
                onClick={() => update({ islandLyricColorMode: "custom", islandLyricColor: c.c })}
              />
            ))}
            <label className="st-swatch st-swatch--pick" aria-label={t("更多颜色")}>
              <input
                type="color"
                value={s.islandLyricColor}
                onChange={(e) => update({ islandLyricColorMode: "custom", islandLyricColor: e.target.value.toUpperCase() })}
              />
              <span
                style={{
                  background:
                    customColor && !LYRIC_PRESETS.some((c) => c.c === s.islandLyricColor.toUpperCase())
                      ? s.islandLyricColor
                      : "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)",
                }}
              />
            </label>
          </div>
        </div>
      </Group>
    </>
  );
}

// ------------------------------------------------------------------ 自己的 Spotify 应用

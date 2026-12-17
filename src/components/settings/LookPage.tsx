import { useRef, useState, type ChangeEvent, type CSSProperties } from "react";
import type { BackgroundKind, BasePref } from "../../lib/settings";
import { baseOf, withBase, downscaleImage, saveBackgroundImage } from "../../lib/settings";
import { CheckIcon } from "../Icons";
import { DEFAULT_BASE, deepTone } from "../../lib/palette";
import { t } from "../../lib/i18n";
import { deleteBackgroundVideo, saveBackgroundVideo, useVideoPoster } from "../../lib/bgvideo";
import { Group, Toggle, Slider } from "./controls";
import type { PageProps, SettingsPanelProps } from "./types";

/** 底色预设：都是深色，白字放上去依然清楚 */
const BASE_PRESETS = [
  { c: "#0E1A33", name: "午夜蓝" },
  { c: "#0F2420", name: "墨绿" },
  { c: "#2A0F18", name: "酒红" },
  { c: "#2A1D14", name: "暖棕" },
  { c: "#141414", name: "炭黑" },
  { c: "#000000", name: "纯黑" },
];

export function LookPage({ settings: s, update, palette, bgImage, artworkUrl }: PageProps & Pick<SettingsPanelProps, "palette" | "bgImage" | "artworkUrl">) {
  const p = { palette, bgImage, artworkUrl };
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const [imgError, setImgError] = useState<string | null>(null);
  const videoPoster = useVideoPoster();
  const hasVideo = videoPoster !== null;
  const [importing, setImporting] = useState(false);
  const pickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const url = await downscaleImage(file);
      if (!saveBackgroundImage(url)) {
        setImgError(t("图片太大了，换一张小一点的试试"));
        return;
      }
      setImgError(null);
      update({ background: "image" });
    } catch (err) {
      setImgError(String((err as Error).message ?? err));
    }
  };

  const pickVideo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    setImgError(null);
    try {
      await saveBackgroundVideo(file);
      update({ background: "video" });
    } catch (err) {
      setImgError(t(String((err as Error).message ?? err)));
    } finally {
      setImporting(false);
    }
  };

  const bgOptions: { id: BackgroundKind; label: string; style: CSSProperties }[] = [
    {
      id: "fluid",
      label: "专辑流体",
      style: {
        background: `radial-gradient(circle at 25% 30%, ${p.palette[1] ?? "#FF6F91"}, transparent 55%), radial-gradient(circle at 75% 70%, ${p.palette[p.palette.length - 1] ?? "#6F48C6"}, transparent 55%), #1a1238`,
      },
    },
    {
      id: "gradient",
      label: "纯色渐变",
      style: { background: `linear-gradient(135deg, color-mix(in srgb, ${p.palette[1]} 55%, #120c2a), color-mix(in srgb, ${p.palette[p.palette.length - 1]} 60%, #120c2a))` },
    },
    {
      id: "image",
      label: p.bgImage ? "我的图片" : "选择图片",
      style: p.bgImage ? { backgroundImage: `url(${p.bgImage})`, backgroundSize: "cover", backgroundPosition: "center" } : {},
    },
    {
      id: "video",
      label: hasVideo ? "我的视频" : "选择视频",
      style: videoPoster ? { backgroundImage: `url(${videoPoster})`, backgroundSize: "cover", backgroundPosition: "center" } : {},
    },
    {
      id: "cover",
      label: "专辑封面放大",
      style: p.artworkUrl
        ? { backgroundImage: `url(${p.artworkUrl})`, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(6px)" }
        : { background: "linear-gradient(135deg, #FF6F91, #3B2A8C)" },
    },
  ];

  // 底色按当前选中的背景样式各存一份
  const bp = baseOf(s, s.background);
  const setBase = (patch: Partial<BasePref>) => update(withBase(s, s.background, patch));

  const chooseBg = (id: BackgroundKind) => {
    if (id === "image" && !p.bgImage) {
      fileRef.current?.click();
      return;
    }
    if (id === "video" && !hasVideo) {
      if (!importing) videoRef.current?.click();
      return;
    }
    update({ background: id });
  };
  return (
    <>
      <Group title={t("样式")}>
        <div className="st-cell">
          <div className="st-tiles st-tiles--bg" role="radiogroup" aria-label={t("背景")}>
            {bgOptions.map((o) => (
              <button key={o.id} className="st-tile" role="radio" aria-checked={s.background === o.id} onClick={() => chooseBg(o.id)}>
                <span className="st-thumb" style={o.style}>
                  {o.id === "image" && !p.bgImage && <span className="st-upload">{t("点击选择")}</span>}
                  {o.id === "video" && (!hasVideo || importing) && <span className="st-upload">{importing ? t("正在导入…") : t("点击选择")}</span>}
                  {o.id === "video" && hasVideo && !importing && (
                    <span className="st-play-badge" aria-hidden="true">
                      <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z" fill="currentColor" /></svg>
                    </span>
                  )}
                  {s.background === o.id && (
                    <span className="st-check">
                      <CheckIcon />
                    </span>
                  )}
                </span>
                <span>{t(o.label)}</span>
              </button>
            ))}
          </div>
          {p.bgImage && (
            <div className="st-row-btns">
              <button className="st-link" onClick={() => fileRef.current?.click()}>
                {t("换一张图片")}
              </button>
              <button
                className="st-link"
                onClick={() => {
                  saveBackgroundImage(null);
                  if (s.background === "image") update({ background: "fluid" });
                }}
              >
                {t("删除图片")}
              </button>
            </div>
          )}
          {hasVideo && (
            <div className="st-row-btns">
              <button className="st-link" disabled={importing} onClick={() => videoRef.current?.click()}>
                {t("换一个视频")}
              </button>
              <button
                className="st-link"
                disabled={importing}
                onClick={() => {
                  void deleteBackgroundVideo();
                  if (s.background === "video") update({ background: "fluid" });
                }}
              >
                {t("删除视频")}
              </button>
            </div>
          )}
          {imgError && (
            <p className="st-error" role="alert">
              {imgError}
            </p>
          )}
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickImage} />
          <input ref={videoRef} type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v" hidden onChange={pickVideo} />
        </div>
      </Group>
      <Group title={`${t("底色")}（${t(bgOptions.find((o) => o.id === s.background)?.label ?? "")}）`}>
        <button className="st-cell st-choice" role="radio" aria-checked={bp.mode === "default"} onClick={() => setBase({ mode: "default" })}>
          <span className="st-dot" style={{ background: DEFAULT_BASE }} />
          <span className="st-option-text">
            <span>{t("默认")}</span>
            <small>{t("ingfy 的深紫")}</small>
          </span>
          {bp.mode === "default" && <CheckIcon />}
        </button>
        <button className="st-cell st-choice" role="radio" aria-checked={bp.mode === "album"} onClick={() => setBase({ mode: "album" })}>
          <span className="st-dot" style={{ background: deepTone(p.palette) }} />
          <span className="st-option-text">
            <span>{t("跟随专辑")}</span>
            <small>{t("用封面的颜色压暗，换歌时自动换色")}</small>
          </span>
          {bp.mode === "album" && <CheckIcon />}
        </button>
        {/* 专辑流体是几团光飘在底色上，必须有底色，所以选流体时不能选透明 */}
        <button
          className="st-cell st-choice"
          role="radio"
          aria-checked={bp.mode === "transparent" && s.background !== "fluid"}
          aria-disabled={s.background === "fluid"}
          onClick={() => s.background !== "fluid" && setBase({ mode: "transparent" })}
        >
          <span className="st-dot st-dot--clear" />
          <span className="st-option-text">
            <span>{t("透明")}</span>
            <small>{s.background === "fluid" ? t("专辑流体需要底色，换成其他背景后可选") : t("不加底色，背景不往任何颜色里混")}</small>
          </span>
          {bp.mode === "transparent" && s.background !== "fluid" && <CheckIcon />}
        </button>
        <div className="st-cell">
          <span className="st-cell-label">{t("固定颜色")}</span>
          <div className="st-swatches" role="radiogroup" aria-label={t("底色")}>
            {BASE_PRESETS.map((c) => (
              <button
                key={c.c}
                className="st-swatch st-swatch--dark"
                role="radio"
                aria-checked={bp.mode === "custom" && bp.color.toUpperCase() === c.c}
                aria-label={t(c.name)}
                style={{ background: c.c }}
                onClick={() => setBase({ mode: "custom", color: c.c })}
              />
            ))}
            <label className="st-swatch st-swatch--pick" aria-label={t("更多颜色")}>
              <input type="color" value={bp.color} onChange={(e) => setBase({ mode: "custom", color: e.target.value.toUpperCase() })} />
              <span
                style={{
                  background:
                    bp.mode === "custom" && !BASE_PRESETS.some((c) => c.c === bp.color.toUpperCase())
                      ? bp.color
                      : "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)",
                }}
              />
            </label>
          </div>
        </div>
      </Group>
      <Group>
        <Toggle label={t("背景律动")} sub={t("让背景随低音轻轻起伏，独立于拾音灯")} on={s.backgroundBeat} onChange={v => update({ backgroundBeat: v })} />
        <div className="st-cell">
          <Slider label={t("背景模糊")} value={s.bgBlur} display={`${s.bgBlur}`} onChange={(v) => update({ bgBlur: v })} />
        </div>
        <div className="st-cell">
          <Slider label={t("背景暗度")} value={s.bgDim} display={`${s.bgDim}`} onChange={(v) => update({ bgDim: v })} />
        </div>
      </Group>
    </>
  );
}

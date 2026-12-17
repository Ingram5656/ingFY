import type { LyricLine } from "../types";
import type { Tune } from "../visuals";
import type { LightStyle } from "../../components/Lights";

export type P4 = [number, number, number, number];
export type Pt = number[];
export type G = CanvasRenderingContext2D;
export interface Cam {
  p: (x: number, y: number, z: number) => P4;
}

export interface SceneProps {
  tune:Tune;
  tier:number;
  kick:number;
  bass:number;
  mid:number;
  treble:number;
  drive:number;
  onset:boolean;
  line:number;
  progress:number;
  word:number;
  wordPulse:number;
  linePulse:number;
  layout:"both"|"album"|"lyrics"|"none";
  portrait:boolean;
  album:boolean;
  style: LightStyle;
  /** 拾音灯配色（专辑色或自定义渐变） */
  palette: string[];
  /** 底色，用来调暗部的色调 */
  base: string;
  /** 灯的亮度 0.25~1（设置里的"亮度"） */
  alpha: number;
  /** 粗细倍数 0.5~1.5 */
  thickness: number;
  playing: boolean;
  /** 跟着音乐跳；关掉时只缓慢呼吸 */
  reactive: boolean;
  /** 3D 开着（关掉时镜头转回 2D 的样子） */
  on3d: boolean;
  /** 系统开了"减少动态效果"：不晃镜头、不浮动，开关直接切 */
  reduce: boolean;
  /** 有时间轴的歌词；没有、或者不显示歌词时是 null */
  lines: LyricLine[] | null;
  duration: number;
  /** 歌词字号倍数 0.7~1.3 */
  lyricScale: number;
  font: string;
  /** 唱过的字的颜色 */
  sung: [number, number, number];
  /** 专辑封面（data URL）；没有就是 null。圆环、声波、直方图的 3D 里放在正中 */
  cover: string | null;
}

export const W = 1440;
export const H = 900;
export const F = 64;
/** 毛笔字：装了 Ma Shan Zheng 或华文行楷就用，没有就退到楷体 */
export const BRUSH = `400 ${F}px "Ma Shan Zheng", "STXingkai", "华文行楷", "KaiTi", "楷体", serif`;
export const INK = ["#1b1d1c", "#2f3a36", "#47524c"];
export const PAPER = "238,232,219";

export const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const rnd = (s: number) => {
  const x = Math.sin(s * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
export const hexRgb = (h: string): number[] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  const n = m ? parseInt(m[1], 16) : 0x1a1238;
  return [n >> 16, (n >> 8) & 255, n & 255];
};
export const rgba = (c: number[], a: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a)})`;
export const hexA = (h: string, a: number) => rgba(hexRgb(h), a);
export const line = (g: G, pts: Pt[]) => {
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
};
export const poly = (g: G, pts: Pt[]) => {
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.closePath();
};

export interface Tok {
  text: string;
  /** 在这一句里占第几个字到第几个字（算演唱进度用） */
  a: number;
  b: number;
  w: number;
  /** 英文单词：竖排时侧过来写 */
  latin: boolean;
}
export interface Mountain {
  z: number;
  a: number;
  blur: number;
  col: string;
  hs: number;
  xs: number[];
  hts: number[];
}
export interface Drop {
  born: number;
  seed: number;
  heavy: boolean;
}

export const CJK = /[⺀-鿿가-힯豈-﫿＀-￯]/;
export const CJK_PUNCT = /[　-〿！-／：-＠［-｀｛-･·…—～]/;


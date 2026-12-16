import type { LightStyle } from "../components/Lights";

export const styles = ["hist", "wave", "ring", "ink"] as const;
export const presets = ["纯净", "柔和", "沉浸", "活力", "影院", "极致", "节能"] as const;
export const qualities = ["自动", "节能", "标准", "极致"] as const;
export const tunings = {
  power: "动效强度",
  speed: "运动速度",
  glow: "辉光强度",
  particles: "粒子密度",
  trail: "拖尾长度",
  camera: "镜头运动",
  depth: "景深",
  smooth: "频谱平滑",
} as const;
export type Tune = Record<keyof typeof tunings, number> & {
  preset: (typeof presets)[number];
  quality: (typeof qualities)[number];
  breathe: boolean;
  words: boolean;
  adaptive: boolean;
  tint: boolean;
};
export type Profiles = Partial<Record<LightStyle, Tune>>;
const defaults = [
  [30, 25, 15, 0, 0, 0, 15, 75],
  [44, 38, 38, 20, 38, 15, 38, 80],
  [72, 52, 55, 60, 42, 45, 50, 44],
  [95, 80, 78, 85, 28, 65, 48, 20],
  [58, 33, 50, 33, 64, 23, 75, 62],
  [88, 60, 80, 94, 74, 57, 70, 42],
  [45, 38, 15, 8, 0, 0, 18, 60],
];
export function preset(name: Tune["preset"]): Tune {
  const [power, speed, glow, particles, trail, camera, depth, smooth] = defaults[presets.indexOf(name)];
  return {
    preset: name,
    power,
    speed,
    glow,
    particles,
    trail,
    camera,
    depth,
    smooth,
    quality: name === "极致" || name === "节能" ? name : "自动",
    breathe: false,
    words: name !== "纯净",
    adaptive: true,
    tint: false,
  };
}

export function checkProfiles(value: Profiles) {
  for (const [style, tune] of Object.entries(value)) {
    if (!styles.includes(style as LightStyle) || !tune || !presets.includes(tune.preset) || !qualities.includes(tune.quality))
      throw Error("profile");
    for (const [k, v] of Object.entries(preset(tune.preset))) {
      const x = tune[k as keyof Tune];
      if (typeof x !== typeof v || (typeof v === "number" && !(typeof x === "number" && x >= 0 && x <= 100)))
        throw Error("tuning");
    }
  }
}
export function tierFor(tune: Tune, auto: number, battery: boolean) {
  if (battery || tune.quality === "节能") return 0;
  if (tune.quality === "标准") return 1;
  return tune.quality === "极致" ? 2 : auto;
}

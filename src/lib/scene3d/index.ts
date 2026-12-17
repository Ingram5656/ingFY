import type { LyricLine } from "../types";
import { mirrored, resample } from "../audio";
import { advance, depthMix, ramp } from "../transition";
import * as hist from "./hist";
import * as ring from "./ring";
import * as wave from "./wave";
import * as ink from "./ink";
import * as lyrics from "./lyrics";

/**
 * 拾音灯的 3D 模式：整幅画在一张画布上。
 *
 * 思路：2D 时的每一根灯都按软件里的尺寸摆在 z = 0 这个面上；打开 3D 只是把镜头转过去、退后，
 * 再让后面的东西（刚才的频谱、地面、星空、山水…）显出来。所以开关 3D 是一次连续的镜头运动，不是换一套画面。
 *
 * 坐标：画布里 1 个单位 = 设计稿（1440×900 舞台）的 1 像素，舞台左上角是 (0,0)；
 * 窗口比例和舞台不一样时，画布比舞台多出来的部分用 full 这个范围表示，天空、地面这些要铺满它。
 */

import { type P4, type G, type Cam, type SceneProps, W, H, clamp, rnd, hexRgb, rgba, type Tok, type Mountain, type Drop } from "./common";
export { BRUSH } from "./common";
export type { SceneProps } from "./common";
export class Scene3D {
  props: SceneProps;
  /** 3D 程度：0 是 2D 的样子，1 是完全转过去 */
  k: number;
  /** 手动拖动转的角度 */
  yaw = 0;
  dragging = false;
  g: G;
  /** 画布上每个舞台像素对应多少个真实像素 */
  px = 1;
  x0 = 0;
  y0 = 0;
  fw = W;
  fh = H;
  last = 0;
  pal: number[][] = [[255, 111, 145]];
  baseRgb: number[] = [26, 18, 56];
  palKey = "";
  colorFade?: { start: number; from: number[][]; to: number[][]; base: number[]; nextBase: number[] };

  // ---- 音乐 ----
  hist: { t: number; b: number[] }[] = [];
  kickEnv = 0;
  hhEnv = 0;
  midEnv = 0;
  lastBeat = -1e9;
  nextSim = 0;
  peaks = new Float32Array(96);
  velocity = 0;

  drops: Drop[] = [];
  seed = Math.floor(Math.random() * 1e5);
  layer: HTMLCanvasElement | null = null;
  /** 一批发光用的两张小画布（见 glowPass） */
  glowA: HTMLCanvasElement | null = null;
  glowB: HTMLCanvasElement | null = null;
  layerK = -1;
  layerN = 0;
  mt: Mountain[] | null = null;
  fibers: number[][] | null = null;

  // ---- 其他场景的点缀 ----
  stars: number[][] | null = null;
  dust: { r: number; a: number; w: number; s: number; u: number }[] | null = null;
  moteList: { x: number; z: number; y0: number; sp: number; s: number; u: number; ph: number }[] | null = null;

  // ---- 专辑封面 ----
  coverSrc = "";
  coverNext: HTMLImageElement | null = null;
  coverImg: HTMLImageElement | null = null;
  coverPrev: HTMLImageElement | null = null;
  coverAt = -1e9;
  /** 这一帧封面在屏幕上的中心和半径（舞台坐标）；歌词绕着它排。没画封面时是 null */
  sleeveAlpha=1;
  anchor: [number,number,number] | null = null;
  coverC: number[] | null = null;
  linesRef: LyricLine[] | null = null;
  lastFont = "";
  toks = new Map<number, Tok[]>();

  constructor(
    private canvas: HTMLCanvasElement,
    props: SceneProps,
    startK: number,
  ) {
    this.g = canvas.getContext("2d")!;
    this.props = props;
    this.k = startK;
  }

  /** 画布的 CSS 尺寸（窗口像素）和舞台的缩放比例变了 */
  resize(cssW: number, cssH: number, stageScale: number, quality = 1) {
    // 4K、2.5K 全屏时按原分辨率画太费，总像素封顶在 2.6M 左右（约 2150×1210）；画面本身大多是光和模糊，看不出差别
    const dpr = quality * Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / Math.max(1, cssW * cssH)));
    const bw = Math.max(1, Math.round(cssW * dpr));
    const bh = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    this.px = (bw / cssW) * stageScale;
    this.fw = cssW / stageScale;
    this.fh = cssH / stageScale;
    this.x0 = -(this.fw - W) / 2;
    this.y0 = -(this.fh - H) / 2;
    this.layerK = -1;
    this.stars = null;
    this.fibers = null;
  }

  /** 后端推来的一帧频谱（64 段，已经按灵敏度换算过） */
  pushBands(b:number[], now:number) {
    const t=now/1000;
    this.hist.push({t,b:b.slice()});
    while(this.hist.length>2 && (t-this.hist[0].t>1.6 || this.hist.length>75))this.hist.shift();
  }

  resetAudio(){
    this.hist.length=0;
    this.drops.length=0;
    this.peaks.fill(0);
  }

  spawnDrop(strength: number, t: number) {
    if (this.props.style !== "ink") return;
    this.seed++;
    this.drops.push({ born: t, seed: this.seed, heavy: strength > 0.62 });
    if (this.drops.length > 18) this.drops.shift();
  }

  // Use the exact same smoothed bands as 2D, delayed for the rows farther away.
  levels(kind: "hist" | "ring" | "wave", n: number, dt: number, now: number): number[] {
    const t = now / 1000 - dt;
    let i = this.hist.length - 1;
    while (i > 0 && this.hist[i].t > t) i--;
    if (i < 0) return new Array<number>(n).fill(0);
    const b = this.hist[i].b;
    return kind === "hist" ? resample(b, n) : mirrored(b, n, kind === "ring");
  }

  // ---------------- 配色、相机 ----------------

  syncColors(now: number) {
    const key = this.props.palette.join(",") + "|" + this.props.base;
    if (key !== this.palKey) {
      const p = this.props.palette.map(hexRgb);
      const to = p.length > 1 ? p : [p[0] ?? [255, 111, 145], p[0] ?? [195, 74, 159]];
      const nextBase = hexRgb(this.props.base);
      if (this.palKey && this.pal.length === to.length && !this.props.reduce) {
        this.colorFade = { start: now, from: this.pal, to, base: this.baseRgb, nextBase };
      } else {
        this.colorFade = undefined;
        this.pal = to;
        this.baseRgb = nextBase;
      }
      this.palKey = key;
    }
    const fade = this.colorFade;
    if (!fade) return;
    const x = this.props.reduce ? 1 : clamp((now - fade.start) / 1000);
    const progress = x * x * (3 - 2 * x);
    const mix = (a: number[], b: number[]) => a.map((v, i) => v + (b[i] - v) * progress);
    this.pal = fade.from.map((c, i) => mix(c, fade.to[i]));
    this.baseRgb = mix(fade.base, fade.nextBase);
    if (x === 1) this.colorFade = undefined;
  }
  /** 调色板上 0~1 位置的颜色；lift > 0 往白提亮，< 0 往黑压暗 */
  palAt(u: number, a: number, lift = 0): string {
    const P = this.pal;
    const x = clamp(u) * (P.length - 1);
    const i = Math.min(P.length - 2, Math.floor(x));
    const f = x - i;
    return rgba(
      P[i].map((v, q) => {
        const c = v + (P[i + 1][q] - v) * f;
        return lift >= 0 ? Math.min(255, c + (255 - c) * lift) : c * (1 + lift);
      }),
      a,
    );
  }
  /** 和 2D 一样：一根灯只取调色板里的某一个颜色，不做渐变 */
  step(i: number, n: number): number {
    const m = this.pal.length - 1;
    return Math.round((i / Math.max(n - 1, 1)) * m) / m;
  }
  /** 底色的明暗变体：地面、水面、阴影这些暗部跟着底色走，不固定是紫的 */
  baseAt(mult: number, a: number): string {
    return rgba(
      this.baseRgb.map((v) => Math.min(255, v * mult)),
      a,
    );
  }
  blur(stagePx: number): string {
    return `blur(${(stagePx * this.px).toFixed(1)}px)`;
  }
  /** 像素相机：平视（yaw = pitch = 0、D = f、不平移）时 z = 0 这个面和屏幕一一对应 */
  view(o: { yaw: number; pitch: number; D: number; f: number; tx: number; ty: number; tz: number; cx: number; cy: number }): Cam {
    const cyw = Math.cos(o.yaw);
    const syw = Math.sin(o.yaw);
    const cp = Math.cos(o.pitch);
    const sp = Math.sin(o.pitch);
    return {
      p: (x, y, z) => {
        x -= o.tx;
        y -= o.ty;
        z -= o.tz;
        const x1 = x * cyw - z * syw;
        const z1 = x * syw + z * cyw;
        const y2 = y * cp + z1 * sp;
        const z2 = Math.max(40, -y * sp + z1 * cp + o.D);
        const s = o.f / z2;
        return [o.cx + x1 * s, o.cy - y2 * s, z2, s];
      },
    };
  }
  /** 墨晕用的相机（单位是"纸上的格"） */
  camera(yaw: number, pitch: number, dist: number, f: number, cx: number, cy: number): Cam {
    const cyw = Math.cos(yaw);
    const syw = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    return {
      p: (x, y, z) => {
        const x1 = x * cyw - z * syw;
        const z1 = x * syw + z * cyw;
        const y2 = y * cp + z1 * sp;
        const z2 = -y * sp + z1 * cp + dist;
        const s = f / z2;
        return [cx + x1 * s, cy - y2 * s, z2, s];
      },
    };
  }
  /**
   * 一次画完一批发光：形状先画到 1/4 大小的小画布上，在小画布上整体模糊一次，再放大叠回来。
   * 代替给几十上百个形状各自加 shadowBlur——那样每个形状都要单独模糊一遍，是 3D 模式最费的地方。
   * blurPx 和 shadowBlur 的数值是一个意思
   */
  glowPass(draw: (q: G) => void, blurPx: number) {
    if(!this.props.tier||this.props.tune.glow===0)return;
    const f = 0.25;
    const w = Math.max(1, Math.round(this.canvas.width * f));
    const h = Math.max(1, Math.round(this.canvas.height * f));
    const A = (this.glowA ??= document.createElement("canvas"));
    const B = (this.glowB ??= document.createElement("canvas"));
    for (const c of [A, B])
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
    const qa = A.getContext("2d")!;
    qa.setTransform(1, 0, 0, 1, 0, 0);
    qa.clearRect(0, 0, w, h);
    qa.setTransform(this.px * f, 0, 0, this.px * f, -this.x0 * this.px * f, -this.y0 * this.px * f);
    draw(qa);
    const qb = B.getContext("2d")!;
    qb.setTransform(1, 0, 0, 1, 0, 0);
    qb.clearRect(0, 0, w, h);
    qb.filter = `blur(${((blurPx / 2) * this.px * f).toFixed(2)}px)`;
    qb.drawImage(A, 0, 0);
    qb.filter = "none";
    const g = this.g;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha*=this.props.tune.glow/100;
    g.drawImage(B, 0, 0, this.canvas.width, this.canvas.height);
    g.restore();
  }
  /** 只画某个形状的外发光（等于 CSS 的 box-shadow）：形状本身不画，光只落在形状外面 */
  outerGlow(path: (dx: number) => void, color: string, blurPx: number) {
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(this.x0, this.y0, this.fw, this.fh);
    path(0);
    g.clip("evenodd");
    g.shadowColor = color;
    g.shadowBlur = blurPx * this.px;
    g.shadowOffsetX = 6000 * this.px;
    g.fillStyle = "#000";
    g.beginPath();
    path(-6000);
    g.fill();
    g.restore();
  }
  /** 星空：圆环和声波 3D 时的背景，高音来时亮一下 */
  drawStars(yMax: number, k: number, t: number) {
    if (k < 0.02) return;
    if (!this.stars) this.stars = Array.from({ length: 190 }, (_, i) => [rnd(i * 1.9), rnd(i * 3.7), 0.6 + rnd(i * 6.1) * 1.3, rnd(i * 8.3) * 6.28]);
    const g = this.g;
    for (const st of this.stars) {
      const a = k * (0.2 + 0.45 * rnd(st[3])) * (0.65 + 0.35 * Math.sin(t * 1.7 + st[3])) + (st[2] > 1.5 ? k * 0.35 * this.hhEnv : 0);
      g.fillStyle = `rgba(255,240,250,${Math.min(1, a)})`;
      g.fillRect(this.x0 + st[0] * this.fw, this.y0 + st[1] * (yMax - this.y0), st[2], st[2]);
    }
  }

  // ---------------- 专辑封面 ----------------

  /** 当前要画的封面；换歌时新图加载好了才换，旧的淡出 */
  cover(): { img: HTMLImageElement | null; prev: HTMLImageElement | null; fade: number } {
    const t = this.last / 1000;
    const src = this.props.cover ?? "";
    if (!this.props.album) {
      this.coverSrc = "";
      this.coverPrev = this.coverImg = this.coverNext = null;
    }
    if (src !== this.coverSrc) {
      this.coverSrc = src;
      if (src) {
        const im = new Image();
        im.decoding = "async";
        im.src = src;
        this.coverNext = im;
      } else {
        this.coverNext = null;
        if (this.coverImg) {
          this.coverPrev = this.coverImg;
          this.coverImg = null;
          this.coverAt = t;
        }
      }
    }
    const nx = this.coverNext;
    if (nx && nx.complete && nx.naturalWidth > 0) {
      this.coverPrev = this.coverImg;
      this.coverImg = nx;
      this.coverNext = null;
      this.coverAt = this.coverPrev ? t : t - .6;
    }
    const fade = this.props.reduce ? 1 : clamp((t - this.coverAt) / 0.6);
    if (fade >= 1) this.coverPrev = null;
    return { img: this.coverImg, prev: this.coverPrev, fade };
  }

  /**
   * 一张悬浮在空中的封面卡片。pt(a, b) 给出卡片上一点在屏幕上的位置：a 从左 -1 到右 1，b 从下 -1 到上 1。
   * 卡片转到背面时照样显示封面（不是镜像的反字），只是暗一点；转到侧面时只剩一道亮边。
   * 只用三个角做仿射变换，卡片不大，透视上的误差看不出来
   */
  card(img: HTMLImageElement, pt: (a: number, b: number) => P4, alpha: number, opt: { glow?: number; mirror?: boolean } = {}) {
    if (alpha <= 0.01) return;
    const g = this.g;
    let A = pt(-1, 1);
    let B = pt(1, 1);
    let C = pt(-1, -1);
    const D = pt(1, -1);
    const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    const back = !opt.mirror && cr < 0;
    if (back) {
      A = pt(1, 1);
      B = pt(-1, 1);
      C = pt(1, -1);
    }
    const edge = () => {
      g.beginPath();
      g.moveTo(A[0], A[1]);
      g.lineTo(B[0], B[1]);
      g.lineTo(back ? pt(-1, -1)[0] : D[0], back ? pt(-1, -1)[1] : D[1]);
      g.lineTo(C[0], C[1]);
      g.closePath();
    };
    g.save();
    g.globalAlpha = alpha;
    // 几乎侧对着镜头：只画一道亮边
    const w = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const h = Math.hypot(C[0] - A[0], C[1] - A[1]);
    if (Math.abs(cr) < w * h * 0.04) {
      g.strokeStyle = "rgba(255,255,255,0.75)";
      g.lineWidth = 2;
      edge();
      g.stroke();
      g.restore();
      return;
    }
    if (opt.glow && this.k>.8) {
      g.shadowColor = this.palAt(0.3, 0.75);
      g.shadowBlur = opt.glow * this.px*ramp(this.k,.8,1);
      g.fillStyle = this.palAt(0.3, ramp(this.k,.8,1));
      edge();
      g.fill();
      g.shadowBlur = 0;
    }
    g.save();
    g.transform(B[0] - A[0], B[1] - A[1], C[0] - A[0], C[1] - A[1], A[0], A[1]);
    g.beginPath();
    g.roundRect(0, 0, 1, 1, .06 + (this.props.style==="ring"?.44:.03)*(1-ramp(this.k,.29,.86)));
    g.clip();
    g.drawImage(img, 0, 0, 1, 1);
    // 玻璃一样的高光，背面暗下去
    const sh = g.createLinearGradient(0, 0, 1, 1);
    sh.addColorStop(0, back ? "rgba(0,0,0,0.3)" : "rgba(255,255,255,0.24)");
    sh.addColorStop(0.42, back ? "rgba(0,0,0,0.38)" : "rgba(255,255,255,0)");
    sh.addColorStop(1, back ? "rgba(0,0,0,0.5)" : "rgba(0,0,0,0.12)");
    g.fillStyle = sh;
    g.fillRect(0, 0, 1, 1);
    g.restore();
    g.globalAlpha*=ramp(this.k,.68,.97);
    g.strokeStyle = back ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.45)";
    g.lineWidth = 1.2;
    edge();
    g.stroke();
    g.restore();
  }

  /** 画封面（新旧交替时两张一起），记下它在屏幕上的位置给歌词用 */
  drawCover(k: number, pt: (a: number, b: number, grow: number) => P4, opt: { glow?: number; mirror?: boolean } = {}) {
    const { img, prev, fade } = this.cover();
    const anchor = this.anchor;
    if (anchor && !opt.mirror) {
      const project = pt;
      const amount = depthMix(this.k).camera;
      // Keep the artwork upright as the ring tilts towards the viewer.
      const turn = this.props.style === "ring" ? ramp(amount, .18, .94) : amount;
      const center = project(0,0,1);
      pt = (a,b,size) => {
        const p = project(a,b,size);
        const move = this.props.style === "ring" ? 1 : amount;
        p[0] = anchor[0] + move*(center[0]-anchor[0]) + (1-turn)*anchor[2]*a + turn*(p[0]-center[0]);
        p[1] = anchor[1] + move*(center[1]-anchor[1]) - (1-turn)*anchor[2]*b + turn*(p[1]-center[1]);
        return p;
      };
      k = depthMix(this.k).album*this.sleeveAlpha;
    }
    const pop = 1 + 0.035 * this.kickEnv;
    if (prev) this.card(prev, (a, b) => pt(a, b, pop * (1 + 0.08 * fade)), k * (1 - fade), opt);
    if (img) this.card(img, (a, b) => pt(a, b, pop * (0.9 + 0.1 * fade)), k * fade, opt);
    if (!opt.mirror && (img || prev)) {
      const c = pt(0, 0, 1);
      const e = pt(1, 0, 1);
      const top = pt(0, 1, 1);
      this.coverC = [c[0], c[1], Math.max(Math.hypot(e[0] - c[0], e[1] - c[1]), Math.abs(top[1] - c[1]))];
    }
  }

  // ---------------- 直方图 ----------------
  // 2D：一排分格 LED 柱贴着底边，左低频右高频。
  // 3D：同一排柱子有了厚度；后面一排排是刚才的频谱，立在镜面地上，尽头的地平线上落着一团光，空气里飘着光尘
  drawHist(t: number, k: number, now: number) {
    return hist.drawHist(this, t, k, now);
  }
  /** 光尘：慢慢往上飘，高音来时亮一下；离镜头近的是大而虚的光斑 */
  motes() {
    return ring.motes(this);
  }
  mote(cam: Cam, m: { x: number; z: number; y0: number; sp: number; s: number; u: number; ph: number }, t: number, k: number, near: boolean) {
    return ring.mote(this, cam, m, t, k, near);
  }

  // ---------------- 圆环 ----------------
  // 2D：窗口正中一个发光的圆，64 根灯从圆上往外放射，顶上是低频。
  // 3D：同一个圆环往后放平、慢慢自转；每根灯的末梢升起一道光，圆心浮起一颗星球，外面绕着一圈星尘
  drawRing(t: number, k: number, now: number) {
    return ring.drawRing(this, t, k, now);
  }

  // ---------------- 声波 ----------------
  // 2D：40 根胶囊灯沿中线上下对称，中间是低频。
  // 3D：中线其实是一片水面——上半截是立在水上的光，下半截是它的倒影；后面一排排是刚才的声音，头顶是星空和月亮
  drawWave(t: number, k: number, now: number) {
    return wave.drawWave(this, t, k, now);
  }

  // ---------------- 墨晕 ----------------
  // 2D：俯看宣纸，墨滴跟着鼓点落下、晕开。
  // 3D：镜头低下来，纸面变成湖，纸上立起一幅山水：远山淡、近山浓，山脚化进雾里；墨滴落进山前的湖里，晕开、起涟漪
  mountains(): Mountain[] {
    return ink.mountains(this);
  }
  paper(q: G, k: number) {
    return ink.paper(this, q, k);
  }
  drawInk(t: number, k: number) {
    return ink.drawInk(this, t, k);
  }

  // ---------------- 歌词 ----------------
  // 封面上方按字宽排弧线，长句在接近中间的词边界折行。墨晕保留前面三列。
  tokens(i: number, text: string): Tok[] {
    return lyrics.tokens(this, i, text);
  }
  invalidateText(){this.toks.clear();}
  drawLyrics() {
    return lyrics.drawLyrics(this);
  }
  frameDelta=0;
  transitionMs=0;

  // ---------------- 每一帧 ----------------

  /** now 是帧时间（毫秒），t 是按动效速度推进的场景时间（秒）。 */
  frame(now: number, t:number) {
    const g = this.g;
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0);
    this.frameDelta=dt;
    this.last = now;
    this.syncColors(now);
    const P = this.props;
    // 3D 开关：0.9 秒转过去
    const target = P.on3d ? 1 : 0;
    this.k = advance(this.k,target, this.transitionMs, P.reduce?0:900);
    const k = depthMix(this.k).camera;
    if (!this.dragging) {
      this.velocity*=Math.exp(-dt*7);
      this.yaw=Math.max(-1.05,Math.min(1.05,this.yaw+this.velocity*dt))*Math.exp(-dt*1.45);
    }
    this.kickEnv=P.kick;
    this.hhEnv=P.treble;
    this.midEnv=P.mid;
    if(P.onset || (!P.reactive&&P.playing&&!P.reduce&&t>this.nextSim)){
      this.lastBeat=t;this.nextSim=t+1.6;
      this.spawnDrop(P.bass,t);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(this.px, 0, 0, this.px, -this.x0 * this.px, -this.y0 * this.px);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    g.filter = "none";
    g.shadowBlur = 0;
    g.shadowOffsetX = 0;
    // 3D 时把背景压暗一点，像到了夜里（墨晕自己铺宣纸，不压）
    if (P.style !== "ink" && k > 0.01) {
      g.fillStyle = this.baseAt(0.25, 0.32 * k);
      g.fillRect(this.x0, this.y0, this.fw, this.fh);
    }
    this.coverC = null;
    if (P.style === "hist") this.drawHist(t, k, now);
    else if (P.style === "ring") this.drawRing(t, k, now);
    else if (P.style === "wave") this.drawWave(t, k, now);
    else this.drawInk(t, k);
    this.drawLyrics();
  }
}

import type { Scene3D } from "./index";
import { type Pt, W, H, poly } from "./common";

// ---------------- 直方图 ----------------
// 2D：一排分格 LED 柱贴着底边，左低频右高频。
// 3D：同一排柱子有了厚度；后面一排排是刚才的频谱，立在镜面地上，尽头的地平线上落着一团光，空气里飘着光尘
export function drawHist(s: Scene3D, t: number, k: number, now: number) {
  const g = s.g;
  const N = Math.max(16, Math.min(96, Math.round(48 / s.props.thickness)));
  const ROWS = [3,6,9][s.props.tier];
  const width = s.fw + (W-s.fw)*k;
  const BW = (width - 80 - (N - 1) * 6) / N;
  const STEP = BW + 6;
  const Y0 = -(s.fh+(H-s.fh)*k)/2;
  const flatHeight = s.fh * (!s.props.lines && !s.props.album ? .78 : .54);
  const AREA = flatHeight + (H*.62-flatHeight)*k;
  const GAPZ = 80;
  const f = 1200;
  const L = (a: number, b: number) => a + (b - a) * k;
  const sway = s.props.reduce ? 0 : s.props.tune.camera / 50;
  const kk = s.kickEnv;
  const cam = s.view({ yaw: L(0, -0.34 + 0.1 * Math.sin(t * 0.25) * sway) + s.yaw * k, pitch: L(0, 0.25), D: L(f, f * 1.5), f, tx: 0, ty: L(0, -150), tz: L(0, 250), cx: W / 2, cy: L(H / 2, H * 0.53) });
  const quad = (pts: Pt[], fill: string | CanvasGradient) => {
    g.beginPath();
    poly(g, pts);
    g.fillStyle = fill;
    g.fill();
  };
  const { x0, fw } = s;
  const yEnd = s.y0 + s.fh;

  if (k > 0.02) {
    const far = cam.p(-21000, Y0, 60000);
    const yH = far[1];
    const sx = s.props.lines ? x0 + fw*.13 : far[0];
    const sr = 110 * (1 + 0.04 * kk);
    // 天边的雾光：越靠近地平线越亮
    const sky = g.createLinearGradient(0, yH - 300, 0, yH);
    sky.addColorStop(0, s.palAt(0.7, 0));
    sky.addColorStop(0.7, s.palAt(0.6, 0.14 * k));
    sky.addColorStop(1, s.palAt(0.4, 0.4 * k, 0.1));
    g.fillStyle = sky;
    g.fillRect(x0, yH - 300, fw, 300);
    // 落在地平线上的那团光，跟着鼓点呼吸
    const halo = g.createRadialGradient(sx, yH, sr * 0.4, sx, yH, sr * 5);
    halo.addColorStop(0, s.palAt(0.1, (0.5 + 0.15 * kk) * k, 0.35));
    halo.addColorStop(0.35, s.palAt(0.3, 0.18 * k));
    halo.addColorStop(1, s.palAt(0.5, 0));
    g.fillStyle = halo;
    g.fillRect(x0, yH - sr * 5, fw, sr * 5);
    g.save();
    g.beginPath();
    g.rect(x0, s.y0, fw, yH - s.y0);
    g.clip();
    g.filter = s.blur(3);
    const disc = g.createLinearGradient(0, yH - sr, 0, yH);
    disc.addColorStop(0, s.palAt(0, k, 0.8));
    disc.addColorStop(1, s.palAt(0.2, k, 0.35));
    g.fillStyle = disc;
    g.beginPath();
    g.arc(sx, yH + sr * 0.15, sr, 0, 7);
    g.fill();
    g.restore();
    // 地面：远处被光染亮，近处沉下去
    const fl = g.createLinearGradient(0, yH, 0, Math.max(yH + 1, yEnd));
    fl.addColorStop(0, s.palAt(0.45, 0.5 * k, 0.05));
    fl.addColorStop(0.12, s.baseAt(1.5, 0.6 * k));
    fl.addColorStop(0.5, s.baseAt(0.45, 0.72 * k));
    fl.addColorStop(1, s.baseAt(0.22, 0.85 * k));
    g.fillStyle = fl;
    g.fillRect(x0, yH, fw, yEnd - yH);
    // 那团光在地面上拖出的倒影
    g.save();
    g.globalCompositeOperation = "lighter";
    g.filter = s.blur(26);
    const rf = g.createLinearGradient(0, yH, 0, yH + 520);
    rf.addColorStop(0, s.palAt(0.1, (0.5 + 0.15 * kk) * k, 0.3));
    rf.addColorStop(0.4, s.palAt(0.3, 0.14 * k));
    rf.addColorStop(1, s.palAt(0.5, 0));
    g.fillStyle = rf;
    g.beginPath();
    g.moveTo(sx - sr * 0.9, yH);
    g.lineTo(sx + sr * 0.9, yH);
    g.lineTo(sx + sr * 2.2, yH + 520);
    g.lineTo(sx - sr * 2.2, yH + 520);
    g.closePath();
    g.fill();
    g.restore();
    const hl = g.createLinearGradient(sx - 700, 0, sx + 700, 0);
    hl.addColorStop(0, s.palAt(0.2, 0));
    hl.addColorStop(0.5, s.palAt(0.05, 0.8 * k, 0.6));
    hl.addColorStop(1, s.palAt(0.2, 0));
    g.fillStyle = hl;
    g.fillRect(sx - 700, yH - 0.75, 1400, 1.5);
    // 地面网格，往远处淡掉
    g.lineWidth = 1;
    const cell = 113.8;
    for (let i = -24; i <= 24; i++) {
      const x = i * cell;
      const a = cam.p(x, Y0, -500);
      const b = cam.p(x, Y0, 4200);
      const gr = g.createLinearGradient(a[0], a[1], b[0], b[1]);
      gr.addColorStop(0, `rgba(255,255,255,${0.08 * k})`);
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.strokeStyle = gr;
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
    }
    for (let j = 0; j < 40; j++) {
      const z = -500 + j * cell;
      const a = cam.p(-2800, Y0, z);
      const b = cam.p(2800, Y0, z);
      g.strokeStyle = `rgba(255,255,255,${0.08 * k * Math.pow(1 - j / 40, 1.5)})`;
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
    }
    // 远处的光尘
    g.save();
    g.globalCompositeOperation = "lighter";
    for (const m of s.motes()) if (m.z >= -40) s.mote(cam, m, t, k, false);
    g.restore();
  }

  const rows: number[][] = [];
  for (let r = 0; r < (k > 0.01 ? ROWS : 1); r++) rows.push(s.levels("hist", N, r * 0.1, now));
  const leftFar = cam.p(-600, Y0, 0)[2] > cam.p(600, Y0, 0)[2];
  const X = (i: number) => (1-k)*s.fw*(i/(N-1)-.5)*.956 + k*(-W/2+40+BW/2+i*STEP);
  if(s.props.tune.words && s.props.lines) {
    const i=Math.floor(s.props.progress*(N-1));
    rows[0][i]=Math.min(1,rows[0][i]+s.props.wordPulse*.36);
  }
  const hOf = (r: number, i: number) => Math.max(0.02, rows[r][i]) * AREA;
  const rowA = (r: number) => (r === 0 ? 1 : k * Math.pow(1 - r / ROWS, 1.2));

  // 柱脚在镜面地上的倒影和漫开的一圈光
  if (k > 0.05) {
    for (let r = Math.min(4, rows.length - 1); r >= 0; r--)
      for (let i = 0; i < N; i++) {
        const h = hOf(r, i);
        const xa = X(i) - BW / 2;
        const xb = X(i) + BW / 2;
        const z = r * GAPZ * k;
        const u = s.step(i, N);
        const n = Math.ceil(h / 18);
        const a = cam.p(X(i), Y0, z);
        const b = cam.p(X(i), Y0 - h * 0.8, z);
        const gr = g.createLinearGradient(a[0], a[1], b[0], b[1]);
        gr.addColorStop(0, s.palAt(u, 0.3 * rowA(r) * k));
        gr.addColorStop(1, s.palAt(u, 0));
        g.beginPath();
        for (let j = 0; j < n; j++) {
          const ya = Y0 - j * 18;
          const yb = Y0 - Math.min(j * 18 + 14, h);
          poly(g, [cam.p(xa, ya, z), cam.p(xb, ya, z), cam.p(xb, yb, z), cam.p(xa, yb, z)]);
        }
        g.fillStyle = gr;
        g.fill();
      }
    g.save();
    g.globalCompositeOperation = "lighter";
    for (let r = Math.min(2, rows.length - 1); r >= 0; r--)
      for (let i = 0; i < N; i++) {
        const v = rows[r][i];
        const c0 = cam.p(X(i), Y0, r * GAPZ * k + BW / 2);
        const rr = (40 + v * 80) * c0[3];
        const u = s.step(i, N);
        g.save();
        g.translate(c0[0], c0[1]);
        g.scale(1, 0.3);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, rr);
        gr.addColorStop(0, s.palAt(u, (0.08 + 0.2 * v) * k * (1 - r / 3)));
        gr.addColorStop(1, s.palAt(u, 0));
        g.fillStyle = gr;
        g.beginPath();
        g.arc(0, 0, rr, 0, 7);
        g.fill();
        g.restore();
      }
    g.restore();
  }

  // 鼓点来时一道亮从最前排往后一排排传过去
  const beat = Math.min(1, t - s.lastBeat);
  if(k>.1){
    g.save();
    g.lineWidth=3;
    for(let i=0;i<N;i++){
      const h=s.peaks[i]=Math.max(hOf(0,i)+6,s.peaks[i]-s.frameDelta*310);
      const a=cam.p(X(i)-BW*.43,Y0+h,-5),b=cam.p(X(i)+BW*.43,Y0+h,-5);
      g.strokeStyle=s.palAt(i/N,k*.86,.5);
      g.beginPath();g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);g.stroke();
    }
    g.restore();
  }
  const sweepR = beat * ROWS * 1.4;
  const sweepA = (1 - beat) * k;
  const A0 = (0.73+.13*s.midEnv) * s.props.alpha;
  for (let r = rows.length - 1; r >= 0; r--) {
    const z0 = r * GAPZ * k;
    const z1 = z0 + BW * k;
    const A = rowA(r) * A0;
    const lit = Math.exp(-((r - sweepR) ** 2) / 0.9) * sweepA;
    if (A < 0.004) continue;
    // 2D 里每根柱子外面有一圈同色的光：最前面两排的光一次画完，垫在这两排柱子下面
    if (r === Math.min(1, rows.length - 1))
      s.glowPass((q) => {
        for (let rr = r; rr >= 0; rr--) {
          const zz = rr * GAPZ * k;
          const AA = rowA(rr) * A0;
          for (let i = 0; i < N; i++) {
            const h = hOf(rr, i);
            const xa = X(i) - BW / 2;
            const xb = X(i) + BW / 2;
            q.fillStyle = s.palAt(s.step(i, N), 0.6 * AA * (rr ? 0.5 : 1));
            q.beginPath();
            poly(q, [cam.p(xa, Y0, zz), cam.p(xb, Y0, zz), cam.p(xb, Y0 + h, zz), cam.p(xa, Y0 + h, zz)]);
            q.fill();
          }
        }
      }, 24);
    for (let q = 0; q < N; q++) {
      const i = leftFar ? q : N - 1 - q;
      const h = hOf(r, i);
      const n = Math.ceil(h / 18);
      const xa = X(i) - BW / 2;
      const xb = X(i) + BW / 2;
      const u = s.step(i, N);
      if (k > 0.02) {
        // 侧面：只画朝着镜头的那一面
        const rightSeen = cam.p(xb, Y0, z1)[0] > cam.p(xb, Y0, z0)[0] + 0.3;
        const leftSeen = cam.p(xa, Y0, z1)[0] < cam.p(xa, Y0, z0)[0] - 0.3;
        const xs = rightSeen ? xb : leftSeen ? xa : null;
        if (xs !== null) {
          g.beginPath();
          for (let j = 0; j < n; j++) {
            const ya = Y0 + j * 18;
            const yb = Y0 + Math.min(j * 18 + 14, h);
            poly(g, [cam.p(xs, ya, z0), cam.p(xs, ya, z1), cam.p(xs, yb, z1), cam.p(xs, yb, z0)]);
          }
          g.fillStyle = s.palAt(u, A, -0.5);
          g.fill();
        }
        // 每一格的顶面：从上往下看，格子之间的缝里能看到
        g.beginPath();
        for (let j = 0; j < n; j++) {
          const yb = Y0 + Math.min(j * 18 + 14, h);
          poly(g, [cam.p(xa, yb, z0), cam.p(xb, yb, z0), cam.p(xb, yb, z1), cam.p(xa, yb, z1)]);
        }
        g.fillStyle = s.palAt(u, Math.min(1, A * (1.25 + lit)), 0.3 + 0.5 * lit);
        g.fill();
      }
      // 正面：14 像素一格、隔 4 像素，最上面一格是圆角（转成立体后圆角收平）
      g.beginPath();
      for (let j = 0; j < n; j++) {
        const ya = Y0 + j * 18;
        const yb = Y0 + Math.min(j * 18 + 14, h);
        const a = cam.p(xa, ya, z0);
        const b = cam.p(xb, ya, z0);
        const c = cam.p(xb, yb, z0);
        const d = cam.p(xa, yb, z0);
        const rr = j === n - 1 ? Math.min(8 * (1 - k), yb - ya, BW / 2) : 0;
        if (rr > 0.4) {
          g.moveTo(a[0], a[1]);
          g.lineTo(b[0], b[1]);
          g.arcTo(c[0], c[1], d[0], d[1], rr);
          g.arcTo(d[0], d[1], a[0], a[1], rr);
          g.closePath();
        } else poly(g, [a, b, c, d]);
      }
      g.fillStyle = s.palAt(u, A, 0.3 * lit);
      g.fill();
    }
  }

  if (k > 0.02) {
    g.save();
    g.globalCompositeOperation = "lighter";
    // 最前排柱顶往上散的光
    for (let i = 0; i < N; i++) {
      const v = rows[0][i];
      const h = hOf(0, i);
      const u = s.step(i, N);
      const Lh = 20 + v * 150;
      const z = BW * k * 0.5;
      const a0 = cam.p(X(i) - BW / 2, Y0 + h, z);
      const a1 = cam.p(X(i) + BW / 2, Y0 + h, z);
      const b1 = cam.p(X(i) + BW * 0.8, Y0 + h + Lh, z);
      const b0 = cam.p(X(i) - BW * 0.8, Y0 + h + Lh, z);
      const gr = g.createLinearGradient(a0[0], a0[1], b0[0], b0[1]);
      gr.addColorStop(0, s.palAt(u, (0.04 + 0.14 * v) * k, 0.2));
      gr.addColorStop(1, s.palAt(u, 0));
      quad([a0, a1, b1, b0], gr);
    }
    for (const m of s.motes()) if (m.z < -40) s.mote(cam, m, t, k, true);
    g.restore();
  }
  // 封面：悬在灯阵后上方的半空中，轻轻浮动、左右微微摆，跟着镜头一起转
  if (s.k > .18) {
    const S = 150;
    const rot = s.props.reduce ? 0 : 0.28 * Math.sin(t * 0.33);
    const bob = s.props.reduce ? 0 : 10 * Math.sin(t * 0.8);
    const cx = 40;
    const cy = 70 + bob;
    const cz = 520;
    s.drawCover(k, (a, b, s) => cam.p(cx + a * S * s * Math.cos(rot), cy + b * S * s, cz + a * S * s * Math.sin(rot)), { glow: 40 + 30 * kk });
  }
}

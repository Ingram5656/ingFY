import type { Scene3D } from "./index";
import { W, H, clamp, rnd } from "./common";

// ---------------- 声波 ----------------
// 2D：40 根胶囊灯沿中线上下对称，中间是低频。
// 3D：中线其实是一片水面——上半截是立在水上的光，下半截是它的倒影；后面一排排是刚才的声音，头顶是星空和月亮
export function drawWave(s: Scene3D, t: number, k: number, now: number) {
  const g = s.g;
  const N = 40;
  const ROWS = [4,8,12][s.props.tier];
  const X0 = (-s.fw*.465)*(1-k) + (-W/2+66)*k;
  const DX = -2*X0/(N-1);
  const CY = H*.03*k;
  const AREA = s.fh*(!s.props.lines&&!s.props.album?.65:.43)*(1-k)+H*.46*k;
  const GAPZ = 86;
  const f = 1200;
  const TH = 12 * s.props.thickness;
  const L = (a: number, b: number) => a + (b - a) * k;
  const sway = s.props.reduce ? 0 : s.props.tune.camera / 50;
  const kk = s.kickEnv;
  const { x0, fw } = s;
  const yEnd = s.y0 + s.fh;
  const cam = s.view({ yaw: L(0, 0.13 * Math.sin(t * 0.21) * sway) + s.yaw * k * 0.7, pitch: L(0, 0.19), D: L(f, f * 1.42), f, tx: 0, ty: L(0, CY + 60), tz: L(0, 360), cx: W / 2, cy: L(H / 2, H * 0.6) });
  if (k > 0.02) {
    const yH = cam.p(0, CY, 90000)[1];
    s.drawStars(Math.max(s.y0 + 120, yH), k, t);
    // 月亮和它在水里拖出的一道光
    const mp = cam.p(34000, CY + 15500, 90000);
    const mx = mp[0];
    const my = mp[1];
    const mr = 50;
    const halo = g.createRadialGradient(mx, my, mr, mx, my, mr * 4.5);
    halo.addColorStop(0, s.palAt(0.1, 0.2 * k, 0.4));
    halo.addColorStop(1, s.palAt(0.1, 0));
    g.fillStyle = halo;
    g.fillRect(mx - mr * 4.5, my - mr * 4.5, mr * 9, mr * 9);
    const mg = g.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mx, my, mr);
    mg.addColorStop(0, s.palAt(0, 0.95 * k, 0.75));
    mg.addColorStop(1, s.palAt(0.1, 0.85 * k, 0.4));
    g.fillStyle = mg;
    g.beginPath();
    g.arc(mx, my, mr, 0, 7);
    g.fill();
    // 地平线上的光，跟着鼓点亮一点
    g.save();
    g.translate(W / 2, yH);
    g.scale(1, 0.2);
    const hg = g.createRadialGradient(0, 0, 0, 0, 0, fw * 0.6);
    hg.addColorStop(0, s.palAt(0.35, (0.34 + 0.12 * kk) * k, 0.2));
    hg.addColorStop(1, s.palAt(0.35, 0));
    g.fillStyle = hg;
    g.beginPath();
    g.arc(0, 0, fw * 0.6, 0, 7);
    g.fill();
    g.restore();
    // 水面：往近处暗下去
    const wg = g.createLinearGradient(0, yH, 0, Math.max(yH + 1, yEnd));
    wg.addColorStop(0, s.baseAt(1.15, 0.25 * k));
    wg.addColorStop(0.4, s.baseAt(0.4, 0.55 * k));
    wg.addColorStop(1, s.baseAt(0.25, 0.75 * k));
    g.fillStyle = wg;
    g.fillRect(x0, yH, fw, yEnd - yH);
    g.save();
    g.globalCompositeOperation = "lighter";
    g.filter = s.blur(14);
    const ms = g.createLinearGradient(0, yH, 0, yH + 300);
    ms.addColorStop(0, s.palAt(0.05, 0.4 * k, 0.5));
    ms.addColorStop(1, s.palAt(0.2, 0));
    g.fillStyle = ms;
    g.beginPath();
    g.moveTo(mx - 26, yH);
    g.lineTo(mx + 26, yH);
    g.lineTo(mx + 70, yH + 300);
    g.lineTo(mx - 70, yH + 300);
    g.closePath();
    g.fill();
    g.restore();
    g.fillStyle = s.palAt(0.2, 0.35 * k, 0.4);
    g.fillRect(x0, yH - 0.5, fw, 1);
    // 水纹
    g.lineWidth = 1;
    for (let j = 0; j < 46; j++) {
      const z = -300 + rnd(j * 3.3) * 3600;
      const x = (rnd(j * 7.1) - 0.5) * 3800 + Math.sin(t * 0.5 + j) * 14;
      const len = 50 + rnd(j * 2.9) * 190;
      const a = cam.p(x, CY, z);
      const b2 = cam.p(x + len, CY, z);
      g.strokeStyle = `rgba(255,255,255,${0.1 * k * (1 - (z + 300) / 3900)})`;
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b2[0], b2[1]);
      g.stroke();
    }
    // 流星：偶尔划过一颗
    const idx = Math.floor(t / 2.6);
    const sa = t - idx * 2.6;
    if (!s.props.reduce && sa < 0.8 && rnd(idx * 4.7) > 0.3) {
      const dir = rnd(idx * 1.3) > 0.5 ? 1 : -1;
      const sx = x0 + fw * (0.15 + 0.7 * rnd(idx));
      const sy = s.y0 + Math.max(90, yH - s.y0) * (0.1 + 0.4 * rnd(idx + 1));
      const hx = sx + dir * Math.cos(0.38) * sa * 700;
      const hy = sy + Math.sin(0.38) * sa * 700;
      const tx = hx - dir * Math.cos(0.38) * 150;
      const ty = hy - Math.sin(0.38) * 150;
      const al = Math.sin((Math.PI * sa) / 0.8) * k;
      const sg = g.createLinearGradient(hx, hy, tx, ty);
      sg.addColorStop(0, `rgba(255,240,250,${al})`);
      sg.addColorStop(1, "rgba(255,240,250,0)");
      g.strokeStyle = sg;
      g.lineWidth = 1.8;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(hx, hy);
      g.lineTo(tx, ty);
      g.stroke();
    }
  }
  g.lineCap = "round";
  const A0 = 0.85 * s.props.alpha;
  for (let r = (k > 0.01 ? ROWS : 1) - 1; r >= 0; r--) {
    const A = (r === 0 ? 1 : k * Math.pow(1 - r / ROWS, 1.3)) * A0;
    if (A < 0.004) continue;
    const b = s.levels("wave", N, r * 0.09, now);
    for(let i=0;i<N;i++) {
      const distance=Math.abs(i/(N-1)-.5);
      const front=t-s.lastBeat-distance-r*.055;
      const crest=Math.exp(-front*front*105)*.22;
      const lyric=s.props.tune.words&&s.props.lines?s.props.wordPulse*Math.exp(-Math.abs(s.props.progress-i/(N-1))*20)*.25:0;
      b[i]=clamp(b[i]*.64+((b[i-1]??b[i])+(b[i+1]??b[i]))*.18+crest+lyric);
    }
    const z = r * GAPZ * k;
    // 最前面三排的光一次画完，垫在这三排下面
    if (r === Math.min(2, (k > 0.01 ? ROWS : 1) - 1))
      s.glowPass((q) => {
        q.lineCap = "round";
        for (let rr = r; rr >= 0; rr--) {
          const AA = (rr === 0 ? 1 : k * Math.pow(1 - rr / ROWS, 1.3)) * A0;
          const bb = rr === r ? b : s.levels("wave", N, rr * 0.09, now);
          const zz = rr * GAPZ * k;
          for (let i = 0; i < N; i++) {
            const x = X0 + i * DX;
            const h = Math.max(TH + 1, Math.max(0.04, bb[i]) * AREA);
            const top = cam.p(x, CY + h / 2 - TH / 2, zz);
            const bot = cam.p(x, CY - h / 2 + TH / 2, zz);
            q.globalAlpha = AA;
            q.strokeStyle = s.palAt(s.step(i, N), rr ? 0.5 : 1);
            q.lineWidth = TH * cam.p(x, CY, zz)[3];
            q.beginPath();
            q.moveTo(top[0], top[1]);
            q.lineTo(bot[0], bot[1]);
            q.stroke();
          }
        }
      }, 18);
    for (let i = 0; i < N; i++) {
      const x = X0 + i * DX;
      const h = Math.max(TH + 1, Math.max(0.04, b[i]) * AREA);
      const u = s.step(i, N);
      const top = cam.p(x, CY + h / 2 - TH / 2, z);
      const bot = cam.p(x, CY - h / 2 + TH / 2, z);
      const mid = cam.p(x, CY, z);
      const span = bot[1] - top[1] || 1;
      const m = Math.max(0.02, Math.min(0.98, (mid[1] - top[1]) / span));
      // 上半截原样；下半截是倒影，转成立体后暗下去、越往下越淡
      const dim = 1 - 0.55 * k;
      const gr = g.createLinearGradient(top[0], top[1], bot[0], bot[1]);
      gr.addColorStop(0, "rgba(255,255,255,0.7)");
      gr.addColorStop(m * 0.6, s.palAt(u, 1));
      gr.addColorStop(m, s.palAt(u, 1));
      gr.addColorStop(Math.min(1, m + 0.001), s.palAt(u, dim));
      gr.addColorStop(m + (1 - m) * 0.4, s.palAt(u, dim * (1 - 0.3 * k)));
      gr.addColorStop(1, `rgba(255,255,255,${0.7 * (1 - 0.92 * k)})`);
      g.save();
      g.globalAlpha = A;
      g.strokeStyle = gr;
      g.lineWidth = TH * mid[3];
      g.beginPath();
      g.moveTo(top[0], top[1]);
      g.lineTo(bot[0], bot[1]);
      g.stroke();
      g.restore();
    }
  }
  // 封面：悬在水面上方，水里有一个淡淡的倒影
  if (s.k > .18) {
    const S = 120;
    const rot = s.props.reduce ? 0 : 0.3 * Math.sin(t * 0.3);
    const bob = s.props.reduce ? 0 : 10 * Math.sin(t * 0.8);
    const cy = CY + 330 + bob;
    const cz = 700;
    const at = (a: number, b: number, s: number, flip: number) => cam.p(a * S * s * Math.cos(rot), CY + (cy - CY) * flip + b * S * s * flip, cz + a * S * s * Math.sin(rot));
    g.save();
    g.filter = s.blur(5);
    s.drawCover(k * 0.22, (a, b, s) => at(a, b, s, -1), { mirror: true });
    g.restore();
    s.drawCover(k, (a, b, s) => at(a, b, s, 1), { glow: 40 + 30 * kk });
  }
}

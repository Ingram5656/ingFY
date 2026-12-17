import { orbit } from "../stage";
import type { Scene3D } from "./index";
import { type P4, type Cam, W, H, rnd } from "./common";

/** 光尘：慢慢往上飘，高音来时亮一下；离镜头近的是大而虚的光斑 */
export function motes(s: Scene3D) {
  return (s.moteList ??= Array.from({ length: 170 }, (_, i) => ({
    x: (rnd(i * 1.3) - 0.5) * 3400,
    z: -700 + rnd(i * 2.7) * 3400,
    y0: rnd(i * 3.9) * 760,
    sp: 14 + rnd(i * 5.1) * 34,
    s: 0.5 + rnd(i * 6.7),
    u: rnd(i * 8.3),
    ph: rnd(i * 9.9) * 6.283,
  })));
}

export function mote(s: Scene3D, cam: Cam, m: { x: number; z: number; y0: number; sp: number; s: number; u: number; ph: number }, t: number, k: number, near: boolean) {
  const g = s.g;
  if(m.u>s.props.tune.particles*.01*(.3+.35*s.props.tier))return;
  const y = (m.y0 + t * m.sp) % 760;
  const p = cam.p(m.x + 30 * Math.sin(t * 0.5 + m.ph), -450 + y, m.z);
  if (p[2] < 200) return;
  const a = k * Math.sin((Math.PI * y) / 760) * (0.35 + 0.35 * Math.sin(t * 1.3 + m.ph) + 0.5 * s.hhEnv * m.u);
  if (a <= 0.01) return;
  const r = m.s * 2.6 * p[3] * (near ? 2.4 : 1);
  if (near) {
    const gr = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
    gr.addColorStop(0, s.palAt(m.u, 0.2 * a, 0.5));
    gr.addColorStop(0.7, s.palAt(m.u, 0.14 * a, 0.3));
    gr.addColorStop(1, s.palAt(m.u, 0));
    g.fillStyle = gr;
  } else g.fillStyle = s.palAt(m.u, Math.min(1, 0.75 * a), 0.6);
  g.beginPath();
  g.arc(p[0], p[1], Math.max(0.6, r), 0, 7);
  g.fill();
}

// ---------------- 圆环 ----------------
// 2D：窗口正中一个发光的圆，64 根灯从圆上往外放射，顶上是低频。
// 3D：同一个圆环往后放平、慢慢自转；每根灯的末梢升起一道光，圆心浮起一颗星球，外面绕着一圈星尘
export function drawRing(s: Scene3D, t: number, k: number, now: number) {
  const g = s.g;
  const N = 64;
  const CQ = 5.8;
  const R0 = 36 * CQ;
  const RA = 37 * CQ;
  const AW = 1.6 * CQ * s.props.thickness;
  const AL = 15 * CQ;
  const f = 1200;
  const GA = s.props.alpha;
  const L = (a: number, b: number) => a + (b - a) * k;
  const kk = s.kickEnv;
  const hh = s.hhEnv;
  const b = s.levels("ring", N, 0, now);
  if(s.props.tune.words&&s.props.lines){
    const sung=Math.floor(s.props.progress*(N-1));
    b[sung]=Math.min(1,b[sung]+s.props.wordPulse*.6);
  }
  // 放平的角度、自转（关掉 3D 时转回正位）、整体下移一点给星球和光柱让位置
  const th = k * 1.03;
  const spin = s.props.reduce ? 0 : .48*Math.sin(t*.24)*s.props.tune.camera/70;
  const phi = Math.min(.95,Math.max(-.95,spin+s.yaw))*k;
  const cph = Math.cos(phi);
  const sph = Math.sin(phi);
  const cth = Math.cos(th);
  const sth = Math.sin(th);
  const CY = L(0, -50);
  const D = L(f, f * 0.92);
  // u 往右、v 在 2D 里往上（放平后是往远处）、w 在 2D 里朝着你（放平后是往上）
  const flat = orbit(s.fw,s.fh,s.props);
  const cx = L(flat.x+s.x0,W/2);
  const cy = L(flat.y+s.y0,H/2);
  const ratio = L(flat.radius/RA,1);
  const P = (u: number, v: number, w: number): P4 => {
    const u1 = u * cph - v * sph;
    const v1 = u * sph + v * cph;
    const z = v1 * sth - w * cth + D;
    const s = f / z;
    return [cx + u1*s*ratio, cy - (CY+v1*cth+w*sth)*s*ratio,z,s*ratio];
  };
  const circle = (r: number, dx = 0, w = 0) => {
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const p = P(Math.sin(a) * r, Math.cos(a) * r, w);
      if (i) g.lineTo(p[0] + dx, p[1]);
      else g.moveTo(p[0] + dx, p[1]);
    }
    g.closePath();
  };

  s.drawStars(s.y0 + s.fh, k, t);
  const c0 = P(0, 0, 0);
  const eu = P(1, 0, 0);
  const ev = P(0, 1, 0);
  const onPlane = () => g.transform(eu[0] - c0[0], eu[1] - c0[1], -(ev[0] - c0[0]), -(ev[1] - c0[1]), c0[0], c0[1]);
  // 镜面台：3D 时圆环底下铺开一片贴地的光
  if (k > 0.02) {
    g.save();
    onPlane();
    const fl = g.createRadialGradient(0, 0, R0, 0, 0, 760);
    fl.addColorStop(0, s.palAt(0.3, (0.16 + 0.1 * kk) * k));
    fl.addColorStop(1, s.palAt(0.6, 0));
    g.fillStyle = fl;
    g.beginPath();
    g.arc(0, 0, 760, 0, 7);
    g.fill();
    g.restore();
  }
  // 圆：里面一团淡淡的专辑色，外面一圈光，边上一道白线
  g.save();
  g.globalAlpha = GA;
  g.save();
  onPlane();
  const inner = g.createRadialGradient(0, 0, 0, 0, 0, R0);
  inner.addColorStop(0, s.palAt(0.2, 0.35));
  inner.addColorStop(0.99, s.palAt(0.2, 0));
  g.fillStyle = inner;
  g.beginPath();
  g.arc(0, 0, R0, 0, 7);
  g.fill();
  g.restore();
  s.outerGlow((dx) => circle(R0, dx), s.palAt(0.6, 0.6 * GA), 40);
  g.save();
  g.beginPath();
  circle(R0);
  g.clip();
  g.shadowColor = `rgba(255,255,255,${0.12 * GA})`;
  g.shadowBlur = 30 * s.px;
  g.shadowOffsetX = 6000 * s.px;
  g.fillStyle = "#000";
  g.beginPath();
  g.rect(-6000 - W, -H, W * 3, H * 3);
  circle(R0, -6000);
  g.fill("evenodd");
  g.restore();
  g.strokeStyle = "rgba(255,255,255,0.35)";
  g.lineWidth = 2 * c0[3];
  g.beginPath();
  circle(R0);
  g.stroke();
  g.restore();

  // 冲击波：每个鼓点从圆环往外推一圈
  const sa = t - s.lastBeat;
  if (k > 0.05 && sa < 0.9) {
    g.save();
    g.shadowColor = s.palAt(0.15, 0.9);
    g.shadowBlur = 14 * s.px;
    g.strokeStyle = s.palAt(0.15, (1 - sa / 0.9) * 0.5 * k, 0.3);
    g.lineWidth = 2;
    g.beginPath();
    circle(RA + AL + 20 + sa * 560);
    g.stroke();
    g.restore();
  }
  // 星球：浮在圆心上方；它在台面里有一个淡淡的倒影
  const wc = 20 + 105 * k;
  const pc = P(0, 0, wc);
  const zc = pc[2];
  // 有封面时圆心浮起的是封面卡片：跟着圆环一起自转、跟着拖动转；台面里有倒影
  const hasCover = !!s.cover().img || !!s.cover().prev;
  const planet = (mirror: boolean) => {
    if (hasCover) {
      const S = 86;
      const lift = mirror ? -0.8 : 1;
      const pt = (a: number, b: number, s: number) => P(a * S * s, 0, (wc + b * S * s) * lift);
      if (mirror) {
        g.save();
        g.beginPath();
        circle(R0);
        g.clip();
        g.filter = s.blur(6);
        s.drawCover(k * 0.22, pt, { mirror: true });
        g.restore();
      } else s.drawCover(k, pt, { glow: 50 + 30 * kk });
      return;
    }
    const c = mirror ? P(0, 0, -wc * 0.8) : pc;
    const rr = 84 * (1 + 0.04 * kk) * c[3];
    g.save();
    g.globalAlpha = k * (mirror ? 0.22 : 1);
    if (mirror) {
      g.beginPath();
      circle(R0);
      g.clip();
      g.filter = s.blur(6);
    }
    g.shadowColor = s.palAt(0.3, 0.8);
    g.shadowBlur = mirror ? 0 : (50 + 30 * kk) * s.px;
    const gr = g.createRadialGradient(c[0] - rr * 0.35, c[1] - rr * 0.4, rr * 0.1, c[0], c[1], rr);
    gr.addColorStop(0, s.palAt(0, 1, 0.7));
    gr.addColorStop(0.5, s.palAt(0.3, 1, 0.1));
    gr.addColorStop(1, s.palAt(0.9, 1, -0.4));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(c[0], c[1], rr, 0, 7);
    g.fill();
    g.shadowBlur = 0;
    g.save();
    g.beginPath();
    g.arc(c[0], c[1], rr, 0, 7);
    g.clip();
    for (let j = 0; j < 8; j++) {
      const y = c[1] - rr + (j + 0.5) * rr * 0.25 + Math.sin(t * 0.4 + j) * rr * 0.03;
      g.fillStyle = "rgba(255,255,255,0.1)";
      g.fillRect(c[0] - rr, y, rr * 2, rr * 0.09);
    }
    const sh = g.createRadialGradient(c[0] - rr * 0.4, c[1] - rr * 0.45, rr * 0.6, c[0], c[1], rr * 1.15);
    sh.addColorStop(0, s.baseAt(0.4, 0));
    sh.addColorStop(1, s.baseAt(0.4, 0.4));
    g.fillStyle = sh;
    g.fillRect(c[0] - rr, c[1] - rr, rr * 2, rr * 2);
    g.restore();
    g.strokeStyle = s.palAt(0, 0.55, 0.4);
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(c[0], c[1], rr - 0.5, 0, 7);
    g.stroke();
    g.restore();
  };
  if (k > 0.03) planet(true);
  // 星尘：贴着台面绕圈，高音来时闪
  s.dust ??= Array.from({ length: 460 }, (_, i) => ({ r: 340 + Math.pow(rnd(i * 1.7), 0.7) * 330, a: rnd(i * 2.9) * 6.283, w: (rnd(i * 3.3) - 0.5) * 26, s: 0.7 + rnd(i * 4.1) * 1.5, u: rnd(i * 5.5) }));
  const near: [{ s: number; u: number }, P4][] = [];
  const speck = (d: { s: number; u: number }, p: P4) => {
    g.fillStyle = s.palAt(d.u, Math.min(1, k * (0.25 + 0.5 * d.u) * (0.7 + 0.8 * hh * d.u)), 0.4);
    const z = d.s * p[3] * 1.5;
    g.fillRect(p[0], p[1], z, z);
  };
  if (k > 0.02)
    for (const d of s.dust) {
      if(d.u>s.props.tune.particles*.01*(.3+.35*s.props.tier))continue;
      const a = d.a + (t * 26) / Math.pow(d.r / 10, 1.2);
      const p = P(Math.sin(a) * d.r, Math.cos(a) * d.r, 8 + d.w);
      if (p[2] > zc) speck(d, p);
      else near.push([d, p]);
    }

  // 64 根灯：贴在台面上往外放射（这就是 2D 里的样子）；3D 时每根的末梢再往上升一道光
  const arms: { A: P4; B: P4; u: number; v: number; tip: number[]; z: number }[] = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const lv = Math.max(0.15, b[i]);
    const len = Math.max(AW + 1, AL * lv);
    const su = Math.sin(a);
    const sv = Math.cos(a);
    const A = P(su * (RA + AW / 2), sv * (RA + AW / 2), 0);
    const B = P(su * (RA + len - AW / 2), sv * (RA + len - AW / 2), 0);
    arms.push({ A, B, u: s.step(Math.abs(N / 2 - i), N / 2 + 1), v: b[i], tip: [su * (RA + len), sv * (RA + len)], z: (A[2] + B[2]) / 2 });
  }
  arms.sort((p, q) => q.z - p.z);
  g.lineCap = "round";
  // 每根灯的光一次画完，垫在灯下面
  s.glowPass((q) => {
    q.lineCap = "round";
    q.globalAlpha = GA;
    for (const m of arms) {
      q.strokeStyle = s.palAt(m.u, 1);
      q.lineWidth = (AW * (m.A[3] + m.B[3])) / 2;
      q.beginPath();
      q.moveTo(m.A[0], m.A[1]);
      q.lineTo(m.B[0], m.B[1]);
      q.stroke();
    }
  }, 12);
  let planetDone = k < 0.03;
  for (const m of arms) {
    if (!planetDone && m.z < zc) {
      planet(false);
      planetDone = true;
    }
    g.save();
    g.globalAlpha = GA;
    const gr = g.createLinearGradient(m.A[0], m.A[1], m.B[0], m.B[1]);
    gr.addColorStop(0, s.palAt(m.u, 1));
    gr.addColorStop(1, "rgba(255,255,255,0.85)");
    g.strokeStyle = gr;
    g.lineWidth = (AW * (m.A[3] + m.B[3])) / 2;
    g.beginPath();
    g.moveTo(m.A[0], m.A[1]);
    g.lineTo(m.B[0], m.B[1]);
    g.stroke();
    g.restore();
    if (k > 0.03) {
      const hb = (24 + m.v * 250) * k;
      const a0 = P(m.tip[0], m.tip[1], 0);
      const a1 = P(m.tip[0], m.tip[1], hb);
      g.save();
      g.globalCompositeOperation = "lighter";
      const bg = g.createLinearGradient(a0[0], a0[1], a1[0], a1[1]);
      bg.addColorStop(0, s.palAt(m.u, 0.75 * k, 0.25));
      bg.addColorStop(1, s.palAt(m.u, 0.04 * k));
      g.strokeStyle = bg;
      g.lineWidth = 3.4 * a0[3];
      g.beginPath();
      g.moveTo(a0[0], a0[1]);
      g.lineTo(a1[0], a1[1]);
      g.stroke();
      g.fillStyle = `rgba(255,255,255,${0.8 * k})`;
      g.beginPath();
      g.arc(a1[0], a1[1], 2.4 * a1[3], 0, 7);
      g.fill();
      g.restore();
    }
  }
  if (!planetDone) planet(false);
  for (const [d, p] of near) speck(d, p);
}

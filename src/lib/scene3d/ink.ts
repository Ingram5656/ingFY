import type { Scene3D } from "./index";
import { type P4, type Pt, type G, W, H, INK, PAPER, clamp, rnd, hexA, line, type Mountain, type Drop } from "./common";

// ---------------- 墨晕 ----------------
// 2D：俯看宣纸，墨滴跟着鼓点落下、晕开。
// 3D：镜头低下来，纸面变成湖，纸上立起一幅山水：远山淡、近山浓，山脚化进雾里；墨滴落进山前的湖里，晕开、起涟漪
export function mountains(s: Scene3D): Mountain[] {
  if (s.mt) return s.mt;
  const defs = [
    { z: 44, a: 0.15, blur: 4.5, col: INK[2], hs: 7.2, open: null as number[] | null, off: 0 },
    { z: 28, a: 0.24, blur: 2.6, col: INK[2], hs: 5.8, open: null, off: 0 },
    { z: 17, a: 0.42, blur: 1.4, col: INK[1], hs: 4.4, open: [1.5, 7], off: 5 },
    { z: 9.5, a: 0.72, blur: 0.5, col: INK[0], hs: 3.1, open: [2.6, 6.2], off: -0.6 },
  ];
  s.mt = defs.map((l, i) => {
    // 山铺得比舞台宽，超宽屏两边也有山
    const S = (l.z + 9) * 1.5 + 6;
    const m = 16;
    const pk: { c: number; H: number; w: number }[] = [];
    for (let j = 0; j < m; j++) pk.push({ c: -S + ((j + rnd(i * 31 + j)) * 2 * S) / m, H: l.hs * (0.35 + 0.65 * rnd(i * 17 + j * 3.1)), w: (0.45 + rnd(i * 7 + j * 1.9)) * (l.z + 9) * 0.075 });
    const xs: number[] = [];
    const hts: number[] = [];
    for (let q = 0; q <= 340; q++) {
      const x = -S + (q / 340) * 2 * S;
      let h = 0;
      for (const p of pk) h = Math.max(h, p.H / Math.pow(1 + ((x - p.c) / p.w) ** 2, 1.6));
      h += l.hs * 0.03 * (Math.sin(x * 2.3 + i) + 0.6 * Math.sin(x * 5.1 + i * 2) + 0.3 * Math.sin(x * 11.7));
      if (l.open) {
        const e = clamp((Math.abs(x - l.off) - l.open[0]) / (l.open[1] - l.open[0]));
        h *= e * e * (3 - 2 * e);
      }
      xs.push(x);
      hts.push(Math.max(0, h));
    }
    return { z: l.z, a: l.a, blur: l.blur, col: l.col, hs: l.hs, xs, hts };
  });
  return s.mt;
}

export function paper(s: Scene3D, q: G, k: number) {
  const mix = (a: number[], b: number[]) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
  const gr = q.createLinearGradient(0, s.y0, 0, s.y0 + s.fh);
  gr.addColorStop(0, `rgb(${mix([239, 233, 220], [240, 236, 226])})`);
  gr.addColorStop(1, `rgb(${mix([239, 233, 220], [226, 218, 202])})`);
  q.fillStyle = gr;
  q.fillRect(s.x0, s.y0, s.fw, s.fh);
}

export function drawInk(s: Scene3D, t: number, k: number) {
  const g = s.g;
  const sway = s.props.reduce ? 0 : s.props.tune.camera / 50;
  const L = (a: number, b: number) => a + (b - a) * k;
  const cam = s.camera(L(0, -0.05 + 0.05 * Math.sin(t * 0.12) * sway) + s.yaw * k * 0.3, L(Math.PI / 2 - 0.0001, 0.2), L(13, 9), L(1720, 950), W / 2, H * L(0.5, 0.74));
  const kick = s.kickEnv;
  const mid = s.midEnv;
  const PW = 5.6;
  const PD = 3.6;
  const { x0, y0, fw, fh } = s;
  // 省力的画法：所有带晕染的东西（山、雾、倒影、墨团）画在一张小一号的画布上，再整张铺上来——
  // 晕染本来就是虚的，小一号看不出来，要模糊的像素却少了好几倍；清楚的线条（近山的皴笔、小舟、涟漪）照旧按原尺寸画
  const S = Math.max(0.6, Math.min(1.2, 0.5 * s.px));
  const IL = (s.layer ??= document.createElement("canvas"));
  const lw = Math.round(fw * S);
  const lh = Math.round(fh * S);
  if (IL.width !== lw || IL.height !== lh) {
    IL.width = lw;
    IL.height = lh;
    s.layerK = -1;
  }
  // 模糊的数值是按 1.5 倍屏调的
  const B = (v: number) => `blur(${((v / 1.5) * S).toFixed(2)}px)`;
  const BM = (v: number) => `blur(${((v / 1.5) * s.px).toFixed(2)}px)`;
  const ridge = (l: Mountain) => {
    const top: P4[] = [];
    const base: P4[] = [];
    const refl: P4[] = [];
    for (let q = 0; q < l.xs.length; q++) {
      const x = l.xs[q];
      const h = l.hts[q] * k;
      top.push(cam.p(x, h, l.z));
      base.push(cam.p(x, 0, l.z));
      refl.push(cam.p(x, -h * 0.8, l.z));
    }
    let yT = 1e9;
    let yB = -1e9;
    top.forEach((p) => (yT = Math.min(yT, p[1])));
    base.forEach((p) => (yB = Math.max(yB, p[1])));
    return { top, base, refl, yT, yB };
  };
  const mist = (q: G, yT: number, yB: number) => {
    const mh = (yB - yT) * 0.42;
    const mg = q.createLinearGradient(0, yB - mh, 0, yB + 6);
    mg.addColorStop(0, `rgba(${PAPER},0)`);
    mg.addColorStop(0.75, `rgba(${PAPER},${0.8 * k})`);
    mg.addColorStop(1, `rgba(${PAPER},0)`);
    q.fillStyle = mg;
    q.fillRect(x0, yB - mh, fw, mh + 6);
  };
  const FALL = 0.4 * k;
  const LIFE = 6.5;
  while (s.drops.length && t - s.drops[0].born > LIFE + 1) s.drops.shift();
  const dx = PW * 1.5;
  const dz = PD * (1.4 - 0.4 * k);
  const dz0 = -0.6 * k;
  const dropAt = (d: Drop) => ({
    x: (rnd(d.seed * 1.7) - 0.5) * dx,
    z: (rnd(d.seed * 3.3) - 0.5) * dz + dz0,
    r0: (d.heavy ? 0.9 : 0.55) * (0.75 + 0.5 * rnd(d.seed * 5.9)) * s.props.thickness,
  });

  // ---------- 晕染层：镜头在动（开关 3D、拖动）时每帧重画，平时隔一帧画一次 ----------
  const target = s.props.on3d ? 1 : 0;
  const moving = s.layerK < 0 || Math.abs(k - s.layerK) > 1e-4 || s.dragging || Math.abs(s.yaw) > 0.002 || Math.abs(s.k - target) > 1e-4;
  s.layerN++;
  s.layerK = k;
  if (moving || s.layerN % 2 === 0) {
    const q = IL.getContext("2d")!;
    q.setTransform(S, 0, 0, S, -x0 * S, -y0 * S);
    q.globalCompositeOperation = "source-over";
    q.globalAlpha = 1;
    q.filter = "none";
    s.paper(q, k);
    if (k > 0.02)
      s.mountains().forEach((l, i) => {
        const { top, base, refl, yT, yB } = ridge(l);
        if (yB - yT < 2) return;
        const Aa = l.a * k;
        const wash = (pts: Pt[], al: number) => {
          line(q, pts);
          for (let j = base.length - 1; j >= 0; j--) q.lineTo(base[j][0], base[j][1]);
          q.closePath();
          const gr = q.createLinearGradient(0, yT, 0, yB);
          gr.addColorStop(0, hexA(l.col, al));
          gr.addColorStop(0.35, hexA(l.col, al * 0.6));
          gr.addColorStop(0.78, hexA(l.col, al * 0.1));
          gr.addColorStop(1, hexA(l.col, 0));
          q.fillStyle = gr;
          q.fill();
        };
        q.save();
        q.filter = B(l.blur);
        wash(top, Aa);
        // 积墨：山体里再压一层更低的墨，看起来是一遍遍染出来的
        wash(
          top.map((p, j) => [p[0], p[1] + (base[j][1] - p[1]) * (0.28 + 0.08 * Math.sin(j * 0.21 + i))]),
          Aa * 0.55,
        );
        if (i < 3) {
          q.filter = B(l.blur * 0.6 + 0.6);
          q.strokeStyle = hexA(l.col, Aa * 0.85);
          q.lineWidth = 1.6;
          line(q, top);
          q.stroke();
        }
        // 近处两层的山脊跟着鼓点洇一下
        if (i >= 2) {
          q.filter = B(7);
          q.strokeStyle = hexA(l.col, Aa * 0.35 * kick);
          q.lineWidth = 6;
          line(q, top);
          q.stroke();
        }
        q.restore();
        // 倒影
        if (i >= 1) {
          q.save();
          q.filter = B(2.5 + i);
          line(q, refl);
          for (let j = base.length - 1; j >= 0; j--) q.lineTo(base[j][0], base[j][1]);
          q.closePath();
          let yR = -1e9;
          refl.forEach((p) => (yR = Math.max(yR, p[1])));
          const gr = q.createLinearGradient(0, yB, 0, Math.max(yB + 1, yR));
          gr.addColorStop(0, hexA(l.col, Aa * 0.24));
          gr.addColorStop(1, hexA(l.col, 0));
          q.fillStyle = gr;
          q.fill();
          q.restore();
        }
        if (i < 3) {
          // 山脚的雾：留白；再加几团飘着的云气，跟着中频慢慢浓淡
          mist(q, yT, yB);
          q.save();
          q.filter = B(22);
          q.fillStyle = `rgba(${PAPER},${(0.45 + 0.25 * mid) * k})`;
          q.beginPath();
          const span = (l.z + 9) * 1.2;
          for (let j = 0; j < 3; j++) {
            const x = ((rnd(i * 13 + j) * 2 * span + t * 0.22 * (1 + i * 0.4) * sway) % (2 * span)) - span;
            const c = cam.p(x, l.hs * (0.15 + 0.2 * rnd(i + j * 3)) * k, l.z);
            q.moveTo(c[0] + 5 * c[3], c[1]);
            q.ellipse(c[0], c[1], 5 * c[3], 0.55 * c[3], 0, 0, 7);
          }
          q.fill();
          q.restore();
        }
      });
    // 墨团：平视时落在纸上；3D 时落进山前的湖里晕开
    q.save();
    q.globalCompositeOperation = "multiply";
    for (const d of s.drops) {
      const age = t - d.born - FALL;
      if (age < 0 || age > LIFE) continue;
      const n = d.seed;
      const { x, z, r0 } = dropAt(d);
      const grow = 1 - Math.pow(1 - Math.min(1, age / 2.2), 3);
      const p = age / LIFE;
      const R = r0 * (0.2 + 0.95 * grow + 0.25 * p);
      const fade = Math.pow(1 - p, 1.6) * (1 - 0.35 * k);
      const col = s.props.tune.tint && n%3===0 ? s.props.palette[1] : INK[Math.floor(rnd(n * 9.1) * 3)];
      const ph = [1, 2, 3, 4, 5, 6].map((j) => rnd(n * 7.7 + j) * 6.283);
      const sc = cam.p(x, 0, z)[3];
      const blot = (rr: number, ox: number, oz: number, rough: number, sd: number) => {
        q.beginPath();
        for (let i = 0; i <= 60; i++) {
          const a = (i / 60) * Math.PI * 2;
          let nn = 0;
          for (let j = 2; j <= 7; j++) nn += Math.sin(a * j + ph[j - 2] + sd) * (rough / (j * 0.7));
          const s = cam.p(x + ox + Math.cos(a) * rr * (1 + nn), 0, z + oz + Math.sin(a) * rr * (1 + nn));
          if (i) q.lineTo(s[0], s[1]);
          else q.moveTo(s[0], s[1]);
        }
        q.closePath();
      };
      q.filter = B(R * sc * 0.18);
      q.fillStyle = hexA(col, 0.09 * fade);
      blot(R * 1.2, 0, 0, 0.2, 1);
      q.fill();
      q.filter = B(R * sc * 0.07);
      for (const [s, a] of [
        [0.95, 0.24],
        [0.68, 0.26],
        [0.4, 0.36],
      ]) {
        q.fillStyle = hexA(col, a * fade);
        blot(R * s, (rnd(n + s) - 0.5) * R * 0.2, (rnd(n * 2 + s) - 0.5) * R * 0.15, 0.2, s * 3);
        q.fill();
      }
      // 毛边：40 根细丝并成一笔画
      q.filter = B(0.8);
      q.strokeStyle = hexA(col, 0.12 * fade);
      q.lineWidth = 1.2;
      q.beginPath();
      for (let j = 0; j < 40; j++) {
        const a = rnd(n * 23 + j) * 6.283;
        const r1 = R * (0.82 + 0.12 * rnd(n * 29 + j));
        const r2 = r1 + R * (0.06 + 0.16 * rnd(n * 31 + j));
        const s1 = cam.p(x + Math.cos(a) * r1, 0, z + Math.sin(a) * r1);
        const s2 = cam.p(x + Math.cos(a) * r2, 0, z + Math.sin(a) * r2);
        q.moveTo(s1[0], s1[1]);
        q.lineTo(s2[0], s2[1]);
      }
      q.stroke();
      q.filter = "none";
    }
    q.restore();
  }
  g.drawImage(IL, x0, y0, fw, fh);

  // ---------- 清楚的部分：按原尺寸画 ----------
  if (k > 0.02) {
    // 最近一层山：山脊线、皴笔、点苔，然后是它山脚的雾
    const l = s.mountains()[3];
    const { top, yT, yB } = ridge(l);
    const Aa = l.a * k;
    if (yB - yT >= 2) {
      g.save();
      g.filter = BM(l.blur * 0.6 + 0.6);
      g.strokeStyle = hexA(l.col, Aa * 0.85);
      g.lineWidth = 1.6;
      line(g, top);
      g.stroke();
      g.filter = BM(0.6);
      g.lineCap = "round";
      g.strokeStyle = hexA(INK[0], 0.2 * k);
      // 皴笔按粗细分三档，每档并成一笔画
      for (let wb = 0; wb < 3; wb++) {
        g.lineWidth = 1.27 + wb * 0.53;
        g.beginPath();
        for (let j = 0; j < 130; j++) {
          if (Math.min(2, Math.floor(rnd(j) * 3)) !== wb) continue;
          const qi = Math.floor(rnd(j * 3.7) * top.length);
          const h = l.hts[qi];
          if (h < 0.5) continue;
          const x = l.xs[qi];
          const ya = h * k * (0.92 - 0.5 * rnd(j * 5.1));
          const len = h * k * (0.18 + 0.3 * rnd(j * 6.3));
          const a1 = cam.p(x, ya, l.z);
          const a2 = cam.p(x + (rnd(j * 8.9) - 0.6) * 0.35, ya - len, l.z);
          g.moveTo(a1[0], a1[1]);
          g.lineTo(a2[0], a2[1]);
        }
        g.stroke();
      }
      g.filter = "none";
      g.fillStyle = hexA(INK[0], 0.75 * k);
      g.beginPath();
      for (let j = 0; j < 66; j++) {
        const qi = Math.floor(rnd(j * 9.3 + 2) * top.length);
        const h = l.hts[qi];
        if (h < 0.7) continue;
        const p = cam.p(l.xs[qi] + (rnd(j * 4.4) - 0.5) * 0.2, h * k + 0.03, l.z);
        const r = ((1.2 + rnd(j * 2.2) * 2.2) * p[3]) / 52;
        g.moveTo(p[0] + r * 1.3, p[1]);
        g.ellipse(p[0], p[1], r * 1.3, r, 0, 0, 7);
      }
      g.fill();
      g.restore();
      mist(g, yT, yB);
    }
    // 水纹
    g.strokeStyle = `rgba(47,58,54,${0.16 * k})`;
    g.lineWidth = 1.1;
    g.beginPath();
    for (let j = 0; j < 30; j++) {
      const z = -1.5 + rnd(j * 3.3) * 14;
      const x = (rnd(j * 7.1) - 0.5) * (z + 9) * 1.5 + Math.sin(t * 0.5 + j) * 0.15 * sway;
      const len = 0.5 + rnd(j * 2.9) * 1.8;
      const a1 = cam.p(x, 0, z);
      const a2 = cam.p(x + len, 0, z);
      g.moveTo(a1[0], a1[1]);
      g.lineTo(a2[0], a2[1]);
    }
    g.stroke();
    // 孤舟：随低音轻轻起伏
    const bc = cam.p(s.props.lines ? 1.35 : 2.6, 0.04 * kick, 2.2);
    // Leave space for the current brush column even when dragging the camera.
    if (s.props.lines) bc[0] = Math.min(bc[0], 880 - 48 * bc[3] / 100);
    const bs = bc[3] / 100;
    const roll = (0.04 * Math.sin(t * 1.4) + 0.05 * kick) * sway;
    const boat = (flip: number, al: number) => {
      g.save();
      g.translate(bc[0], bc[1]);
      g.scale(bs, bs * flip);
      g.rotate(roll * flip);
      g.globalAlpha *= al * k;
      g.fillStyle = INK[0];
      g.beginPath();
      g.moveTo(-46, -4);
      g.quadraticCurveTo(-4, 12, 44, -6);
      g.lineTo(38, -9);
      g.quadraticCurveTo(0, 1, -40, -8);
      g.closePath();
      g.fill();
      g.strokeStyle = INK[0];
      g.lineCap = "round";
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(6, -8);
      g.lineTo(8, -27);
      g.stroke();
      g.beginPath();
      g.moveTo(-3, -27);
      g.lineTo(19, -27);
      g.lineTo(8, -35);
      g.closePath();
      g.fill();
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(10, -18);
      g.lineTo(-34, -52);
      g.stroke();
      g.restore();
    };
    boat(-1, 0.14);
    boat(1, 1);
    g.strokeStyle = `rgba(27,29,28,${0.25 * kick * k})`;
    g.lineWidth = 1;
    g.beginPath();
    g.ellipse(bc[0], bc[1] + 2 * bs * 10, (60 + 30 * (1 - kick)) * bs, (6 + 3 * (1 - kick)) * bs, 0, 0, 7);
    g.stroke();
  }
  // 涟漪和正在往下掉的墨滴
  if (k > 0.05) {
    g.lineWidth = 1.3;
    for (const d of s.drops) {
      const age = t - d.born - FALL;
      if (age < 0 || age > LIFE) continue;
      const { x, z, r0 } = dropAt(d);
      for (let j = 0; j < 3; j++) {
        const aj = age - j * 0.35;
        if (aj < 0 || aj > 2.4) continue;
        const rr = r0 * (0.3 + aj * 1.4);
        g.strokeStyle = `rgba(40,45,42,${(1 - aj / 2.4) * 0.3 * k})`;
        g.beginPath();
        for (let i = 0; i <= 64; i++) {
          const a = (i / 64) * Math.PI * 2;
          const s = cam.p(x + Math.cos(a) * rr, 0, z + Math.sin(a) * rr);
          if (i) g.lineTo(s[0], s[1]);
          else g.moveTo(s[0], s[1]);
        }
        g.stroke();
      }
    }
    for (const d of s.drops) {
      const fa = t - d.born;
      if (fa < 0 || fa > FALL) continue;
      const { x, z } = dropAt(d);
      const s = cam.p(x, 4.2 * (1 - (fa / FALL) ** 2), z);
      const gr = g.createRadialGradient(s[0] - 0.03 * s[3], s[1] - 0.05 * s[3], 0, s[0], s[1], 0.13 * s[3]);
      gr.addColorStop(0, "#5b6660");
      gr.addColorStop(1, "#141615");
      g.save();
      g.fillStyle = gr;
      g.globalAlpha *= k;
      g.beginPath();
      g.ellipse(s[0], s[1], 0.08 * s[3], 0.11 * s[3], 0, 0, 7);
      g.fill();
      g.restore();
    }
  }
  // 宣纸：纤维和四角微微发旧（只在 3D 时有，2D 保持原样）
  if (k > 0.02) {
    s.fibers ??= Array.from({ length: 220 }, (_, i) => [x0 + rnd(i * 1.3) * fw, y0 + rnd(i * 2.7) * fh, 8 + rnd(i * 4.1) * 30, (rnd(i * 5.3) - 0.5) * 0.8]);
    g.strokeStyle = `rgba(120,100,70,${0.06 * k})`;
    g.lineWidth = 1;
    g.beginPath();
    for (const fb of s.fibers) {
      g.moveTo(fb[0], fb[1]);
      g.lineTo(fb[0] + Math.cos(fb[3]) * fb[2], fb[1] + Math.sin(fb[3]) * fb[2]);
    }
    g.stroke();
    const rad = Math.max(fw / W, fh / H) * H;
    const vg = g.createRadialGradient(W / 2, H / 2, rad * 0.45, W / 2, H / 2, rad * 1.05);
    vg.addColorStop(0, "rgba(110,90,60,0)");
    vg.addColorStop(1, `rgba(110,90,60,${0.14 * k})`);
    g.fillStyle = vg;
    g.fillRect(x0, y0, fw, fh);
  }
}

import { depthMix } from "../transition";
import type { Scene3D } from "./index";
import { BRUSH, clamp, rgba, type Tok, CJK, CJK_PUNCT } from "./common";

// ---------------- 歌词 ----------------
// 封面上方按字宽排弧线，长句在接近中间的词边界折行。墨晕保留前面三列。
export function tokens(s: Scene3D, i: number, text: string): Tok[] {
  const hit = s.toks.get(i);
  if (hit) return hit;
  const g = s.g;
  g.font = s.props.font;
  const chars = Array.from(text);
  const out: Tok[] = [];
  let cur = "";
  let start = 0;
  const flush = (end: number) => {
    if (cur) out.push({ text: cur, a: start, b: end, w: g.measureText(cur).width, latin: true });
    cur = "";
  };
  chars.forEach((ch, c) => {
    if (/\s/.test(ch)) flush(c);
    else if (CJK_PUNCT.test(ch)) {
      // 标点跟着前一个字，不单独占位置
      flush(c);
      const prev = out[out.length - 1];
      if (prev) prev.b = c + 1;
    } else if (CJK.test(ch) || /[぀-ヿ]/.test(ch)) {
      flush(c);
      out.push({ text: ch, a: c, b: c + 1, w: g.measureText(ch).width, latin: false });
    } else {
      if (!cur) start = c;
      cur += ch;
    }
  });
  flush(chars.length);
  s.toks.set(i, out);
  return out;
}

export function drawLyrics(s: Scene3D) {
  const p=s.props, lines=p.lines,n=p.line,g=s.g;
  if(!lines||n<0||!lines[n]||s.k<=.55)return;
  if(s.lastFont!==p.font||s.linesRef!==lines){
    s.linesRef=lines;s.lastFont=p.font;s.toks.clear();
  }
  const ink=p.style==="ink", interaction=p.tune.words&&!p.reduce;
  const opacity=depthMix(s.k).verse;
  g.save();g.textBaseline="middle";g.textAlign="center";
  let currentSize=Infinity;
  for(let col=0;col<(ink?4:1);col++){
    const i=n-col;
    if(i<0)break;
    const text=lines[i].text, toks=s.tokens(i,text);
    if(!toks.length)continue;
    const filled=col?Infinity:p.progress*Array.from(text).length;
    const spacing=15;
    const total=toks.reduce((a,v)=>a+v.w+spacing,0);
    const height=toks.reduce((a,v)=>a+(v.latin?v.w+20:76),0);
    const cover=s.coverC;
    const center=cover?Math.max(630,Math.min(810,cover[0])):720;
    const long=total>1660;
    let split=toks.length, firstWidth=total;
    if(!ink && total>1960){
      let width=0;
      for(let j=0;j<toks.length-1;j++){
        width+=toks[j].w+spacing;
        if(Math.abs(width-total/2)<Math.abs(firstWidth-total/2)){
          firstWidth=width;split=j+1;
        }
      }
    }
    const wrapped=split<toks.length;
    // Keep both baselines below the visible toolbar, including when the
    // camera tilts and the album rises towards the top of the stage.
    const top = 106;
    const bottom = cover ? Math.max(top + 86, Math.min(324, cover[1] - cover[2] - 12)) : 412;
    const scale = Math.min(1.38 * p.lyricScale, (long ? 1170 : 1060) / Math.max(firstWidth, total - firstWidth),
      (bottom - top) / (wrapped ? 164 : 86));
    const colScale = Math.min(1.16 * p.lyricScale, 610 / height, currentSize * .92);
    if (col === 0) currentSize = colScale;
    const start = (top + bottom) / 2;
    let acc=0;
    for(let j=0;j<toks.length;j++){
      const tk=toks[j];
      if(j===split)acc=0;
      const progress=clamp((filled-tk.a)/Math.max(1,tk.b-tk.a));
      const edge=interaction&&col===0&&progress>0&&progress<1;
      const adv=ink?(tk.latin?tk.w+20:76)*colScale:(tk.w+spacing)*scale;
      const off=acc+adv*.5;acc+=adv;
      g.save();
      if(ink) {
        g.translate(960+col*108,145+off);
        if(tk.latin)g.rotate(Math.PI/2);
        g.scale(colScale,colScale);
        g.font=BRUSH;
        g.globalAlpha = opacity * (col ? .34 : .82);
        g.strokeStyle="#f6efe5";g.lineWidth=col?3:6;
        g.fillStyle="#252924";
        g.strokeText(tk.text,0,0);
        g.globalAlpha=opacity*[.43,.34,.22,.12][col];
        g.fillText(tk.text,0,0);
        if(col===0){
          g.globalAlpha=opacity;
          g.beginPath();
          const w=Math.max(tk.w,64);
          if(tk.latin)g.rect(-w*.5,-48,w*progress,96);
          else g.rect(-w*.65,-42,w*1.3,84*progress);
          g.clip();
          if(edge){g.shadowColor="#192821bb";g.shadowBlur=11*s.px;}
          g.fillStyle=p.tune.tint?"#30504b":"#111515";g.fillText(tk.text,0,0);
        }
      } else {
        // Each advance is a disjoint horizontal slot. Depth and the
        // current syllable stay within it, even during camera rotation.
        const rowWidth=(j<split?firstWidth:total-firstWidth)*scale;
        const u=off/rowWidth, x=off-rowWidth*.5;
        const rowY = wrapped ? (j < split ? -41 : 41) * scale : 0;
        const arc=cover&&!long?Math.max(0,Math.abs(2*u-1)-.23)**2*245:0;
        const lift=edge?Math.sin(progress*Math.PI):0;
        g.translate(center+x,start+rowY+arc-5*lift+(interaction?5*p.linePulse:0));
        const sc=scale*(1+.045*lift);
        g.scale(sc,sc);g.font=p.font;
        g.globalAlpha=opacity;
        g.strokeStyle="rgba(9,10,26,.69)";g.lineWidth=5;
        g.shadowBlur=(5+12*p.tune.depth/100)*s.px;g.shadowColor="#111329";
        g.strokeText(tk.text,0,0);g.shadowBlur=0;
        g.fillStyle="#f8f6ff";g.fillText(tk.text,0,0);
        if(progress>0) {
          g.beginPath();g.rect(-tk.w/2-1,-48,(tk.w+2)*progress,96);g.clip();
          g.fillStyle=rgba(p.sung,1);g.fillText(tk.text,0,0);
        }
      }
      g.restore();
    }
  }
  g.restore();
}

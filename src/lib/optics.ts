import type { SceneProps } from "./scene3d";

// Premultiplied RGBA throughout. Only perturb the water, leaving controls,
// covers and the upper lyric arc sharp. Screen-space occlusion on solid edges.
const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  uv=p;
  gl_Position=vec4(2.*p-1.,0.,1.);
}`;
const fragment = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D image;
uniform vec4 controls, audio, look, zone;
uniform vec2 pixel;
out vec4 result;
float hash(vec2 p) {
  vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);
}
void main(){
  float t=controls.x,kick=controls.y,style=controls.z;
  float ink=step(2.5,style), water=step(1.5,style);
  float wave=water-ink;
  float plane=mix(.29,.48,wave);
  vec2 p=uv;
  float surface=(1.-smoothstep(plane-.16,plane,p.y))*max(wave,controls.w*ink);
  float grain=hash(floor(p/pixel))-.5;
  float ring=length((p-vec2(.5,.36))*vec2(1.,2.));
  float crest=sin(92.*ring-t*9.)*kick;
  float ripples=sin(410.*p.y+sin(p.x*42.+t)*2.+t*3.)+.45*sin(p.x*77.-t*2.+p.y*170.);
  p.y+=surface*(.001+.0028*audio.y)*ripples;
  p.x+=surface*(crest*.012+.002*sin(t+180.*p.y));
  float edge=smoothstep(.4,1.,length(uv-.5)*1.7);
  if(ink>.5) p+=pixel*vec2(grain,hash(floor(p.yx/pixel))-.5)*(.4+.65*kick);
  vec4 c=texture(image,p);
  vec4 halo=vec4(0.);float occ=0.;
  float radius=mix(.95,2.2,look.z)+1.6*edge;
  for(int i=0;i<8;i++) {
    float a=float(i)*2.39996;
    vec2 dir=vec2(cos(a),sin(a));
    vec4 sampleColor=texture(image,p+pixel*dir*radius*(1.+float(i)*.51));
    halo+=sampleColor;
    occ+=max(0.,sampleColor.a-c.a);
  }
  halo*=.125;
  c=mix(c,halo,look.y*edge*.36+surface*.22);
  if(ink>.5){
    c.rgb+=grain*(.04*c.a);
    float fog=.07*controls.w*exp(-pow(abs(p.y-.43)*8.,2.))*(1.+sin(14.*p.x+t*.27));
    c=mix(c,vec4(.92,.91,.84,1.),fog);
  } else {
    vec2 d=p-vec2(.5,.34);
    float beam=pow(max(0.,sin(atan(d.y,d.x)*18.+t*.2)),10.)*smoothstep(.0,.25,d.y);
    float bloom=look.x*(.32+.55*audio.x+.31*audio.z+.4*kick);
    float mask=1.-.93*controls.w*smoothstep(.53,.73,p.y);
    vec3 glow=(halo.rgb*bloom*(1.+beam*.7)+vec3(.3,.43,.64)*beam*.028*bloom)*mask;
    if(wave>.5 && look.w>0. && kick>.025){
      vec2 grid=vec2(p.x*96.,(p.y-.46)*40.+1.8*kick);
      float size=length(fract(grid)-.5);
      float mist=step(1.-.19*look.w,hash(floor(grid)))*(1.-smoothstep(.02,.16,size));
      glow+=vec3(.53,.81,.99)*mist*kick*exp(-abs(p.y-.46)*28.);
    }
    c.rgb+=glow;c.a+=max(glow.r,max(glow.g,glow.b))*.61;
    c.rgb*=1.-.014*occ;
    c.rgb=c.rgb/(1.+.25*c.rgb);
    c.rgb+=grain*c.a*.014;
  }
  if(zone.z>0.){
    vec2 q=abs((uv-zone.xy)/zone.zw);
    c*=1.-.62*(1.-controls.w)*(1.-smoothstep(.44,1.17,max(q.x,q.y)));
  }
  result=vec4(clamp(c.rgb,vec3(0.),vec3(c.a)),min(1.,c.a));
}`;

export function optics(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, premultipliedAlpha: true });
  if (!gl) return null;
  const shader = (kind: number, code: string) => {
    const s = gl.createShader(kind)!;
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw Error(error ?? "shader");
    }
    return s;
  };
  const program = gl.createProgram()!;
  for (const s of [shader(gl.VERTEX_SHADER, vertex), shader(gl.FRAGMENT_SHADER, fragment)]) {
    gl.attachShader(program, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw Error("link");
  }
  gl.useProgram(program);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const [controls, audio, look, pixel, zone] = ["controls", "audio", "look", "pixel", "zone"].map((k) =>
    gl.getUniformLocation(program, k),
  );
  let width = 0,
    height = 0;
  return {
    dispose() {
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    },
    draw(src: HTMLCanvasElement, p: SceneProps, seconds: number, protect: number[], depth: number) {
      if (gl.isContextLost()) return false;
      if (width !== src.width || height !== src.height) {
        width = canvas.width = src.width;
        height = canvas.height = src.height;
        gl.viewport(0, 0, width, height);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.uniform2f(pixel, 1 / width, 1 / height);
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.uniform4f(controls, p.reduce ? 0 : seconds, p.kick, ["hist", "ring", "wave", "ink"].indexOf(p.style), depth);
      gl.uniform4f(audio, p.mid, p.bass, p.treble, p.drive);
      gl.uniform4f(look, p.tune.glow * 0.01, p.tune.depth * 0.01, p.tier * 0.5, p.reduce ? 0 : p.tune.particles * 0.01);
      gl.uniform4fv(zone, protect);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },
  };
}

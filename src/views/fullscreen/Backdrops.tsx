import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../../lib/motion";

export type BackdropKind = "fluid"|"image"|"video"|"cover"|"gradient";

export type BackdropFrame={id:number;kind:BackdropKind;src?:string};

// Keep the outgoing media until the replacement element can actually paint.
// A pending decode is discarded when a newer request wins.
export function Backdrops({kind,src,paused}:{kind:BackdropKind;src?:string;paused:boolean}){
  const [current,setCurrent]=useState<BackdropFrame>({id:0,kind:"fluid"});
  const [pending,setPending]=useState<BackdropFrame|null>(null);
  const [ready,setReady]=useState(false);
  const serial=useRef(0);
  const reduce=useReducedMotion();
  useEffect(()=>{
    const id=++serial.current;
    setReady(false);
    if(kind==="video" && !src){setPending(null);return;}
    if(current.kind===kind && current.src===src){
      setPending(null);
      return;
    }
    const item={kind,src,id};
    setPending(item);
    if(src && kind!=="video"){
      const image=new Image();
      image.src=src;
      void image.decode().then(()=>{if(serial.current===id)setReady(true)},()=>{if(serial.current===id)setPending(null)});
    }else if(kind!=="video"){
      const frame=requestAnimationFrame(()=>setReady(true));
      return ()=>cancelAnimationFrame(frame);
    }
    return ()=>{serial.current++};
  },[kind,src]);
  useEffect(()=>{
    if(!ready||!pending)return;
    const id=setTimeout(()=>{
      if(serial.current!==pending.id)return;
      setCurrent(pending);setPending(null);setReady(false);
    },reduce?0:1020);
    return ()=>clearTimeout(id);
  },[ready,pending,reduce]);
  return <>{(pending?[current,pending]:[current]).map(item=>
    <div key={item.id} className="backdrop-scene" style={{opacity:(item===pending?ready:!ready)?1:0}}>
      {item.kind==="fluid" ? <>
        <div className="fs-blob fs-blob--a" /><div className="fs-blob fs-blob--b" /><div className="fs-blob fs-blob--c" />
      </>:item.kind==="video"&&item.src?
        <BackgroundVideo src={item.src} paused={paused} onReady={()=>{if(item.id===serial.current)setReady(true)}} onError={()=>{if(item.id===serial.current)setPending(null)}}/>
      :<div className={"fs-bg fs-bg--"+item.kind} style={item.src?{backgroundImage:"url("+item.src+")"}:undefined}/>}
    </div>)}</>;
}

export function BackgroundVideo({ src, paused,onReady,onError }: { src: string; paused: boolean;onReady:()=>void;onError:()=>void }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const sync = () => {
      if (paused || document.hidden) v.pause();
      else void v.play().catch(() => {});
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [paused, src]);
  return <video ref={ref} onLoadedData={onReady} onError={onError} preload="auto" className="fs-bg fs-bg--video" src={src} muted loop playsInline autoPlay disablePictureInPicture aria-hidden="true" />;
}

// ---- 跟着播放进度走的三块：各自订阅进度，每帧只重绘它们自己 ----


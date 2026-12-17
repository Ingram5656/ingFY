import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { loadBackgroundImage, loadSleepImage } from "../../lib/settings";

/** 设计稿尺寸。整个界面按这个尺寸排版，再等比缩放到窗口大小，各部分比例位置始终不变 */
export const STAGE_W = 1440;

export const STAGE_H = 900;

export function useStageScale() {
  const calc = () => {
    const scale=Math.min(innerWidth / STAGE_W, innerHeight / STAGE_H);
    return {scale, portrait:innerHeight>innerWidth*.89, margin:(innerHeight/scale-STAGE_H)/2, gutter:(innerWidth/scale-STAGE_W)/2};
  };
  const [scale, setScale] = useState(calc);
  useEffect(() => {
    const onResize = () => setScale(calc());
    window.addEventListener("resize", onResize);
    const off = getCurrentWindow().onScaleChanged(onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      void off.then(stop => stop());
    };
  }, []);
  return scale;
}

/** 全屏：无边框铺满整个屏幕。按 Esc 退出 */
export function useFullscreen() {
  const [full, setFull] = useState(false);
  const set = (v: boolean) => {
    getCurrentWindow()
      .setFullscreen(v)
      .then(() => setFull(v))
      .catch(() => {});
  };
  useEffect(() => {
    const win = getCurrentWindow();
    // 窗口大小变化时同步一下（比如被系统退出全屏）
    const sync = () => win.isFullscreen().then(setFull).catch(() => {});
    sync();
    window.addEventListener("resize", sync);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") win.isFullscreen().then((f) => f && set(false));
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return { full, toggle: () => set(!full) };
}

export function useBackgroundImage() {
  const [img, setImg] = useState<string | null>(loadBackgroundImage);
  useEffect(() => {
    const un = listen("bg-image-changed", () => setImg(loadBackgroundImage()));
    return () => {
      un.then((u) => u());
    };
  }, []);
  return img;
}

/** 助眠模式窗外用的自定义图片；在设置里换了图就跟着更新 */
export function useSleepImage() {
  const [img, setImg] = useState<string | null>(loadSleepImage);
  useEffect(() => {
    const un = listen("sleep-image-changed", () => setImg(loadSleepImage()));
    return () => {
      un.then((u) => u());
    };
  }, []);
  return img;
}

/**
 * 视频背景：静音循环铺满。窗口藏起来、最小化，或者被墨晕的宣纸盖住时暂停，不在后台白白解码
 */
export function useReadyArt(src?:string) {
  const [art,setArt]=useState(src);
  useEffect(()=>{
    if(!src){
      const id=setTimeout(()=>setArt(undefined),1400);
      return ()=>clearTimeout(id);
    }
    let live=true;
    const image=new Image();
    image.src=src;
    void image.decode().then(()=>{if(live)setArt(src)},()=>{if(live)setArt(undefined)});
    return ()=>{live=false};
  },[src]);
  return art;
}


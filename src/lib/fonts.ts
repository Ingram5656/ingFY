import { useLayoutEffect } from "react";
import { mediaTransaction } from "./bgvideo";
import { REFIT_EVENT } from "../components/FitText";

const imported = "ingfy-attachment";
const key = "lyric-font";
const normal = '"Noto Sans SC", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif';

export function fontStack(name: string) {
  const family = name.startsWith("@") ? imported : name.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 96);
  return family ? '"' + family + '", ' + normal : normal;
}

export async function importFont(file: File) {
  if (file.size > 32 * 1024 * 1024 || !/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error();
  // Validate before replacing the existing asset, without uploading or installing it.
  await new FontFace(imported, await file.arrayBuffer()).load();
  await mediaTransaction("readwrite", (s) => s.put(file, key));
  return "@" + Date.now() + "/" + file.name;
}

export function useLyricFont(name: string, weight: number) {
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--lyric-weight", String(weight));
    window.dispatchEvent(new Event(REFIT_EVENT));
  }, [weight]);
  useLayoutEffect(() => {
    let alive = true;
    let face: FontFace | undefined;
    const root = document.documentElement;
    const apply = (family: string) => {
      root.style.setProperty("--lyric-font", fontStack(family));
      window.dispatchEvent(new Event(REFIT_EVENT));
    };
    if (name.startsWith("@")) {
      void mediaTransaction("readonly", (s) => s.get(key))
        .then(async (file: File) => {
          if (!(file instanceof Blob)) throw new Error();
          const loaded = await new FontFace(imported, await file.arrayBuffer()).load();
          if (!alive) return;
          face = loaded;
          document.fonts.add(loaded);
          apply(name);
        }).catch(() => { if (alive) apply(""); });
    } else apply(name);
    return () => { alive = false; if (face) document.fonts.delete(face); };
  }, [name]);
}

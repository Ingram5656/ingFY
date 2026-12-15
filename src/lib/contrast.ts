export function brightness(color: string) {
  if (!/^#[a-f0-9]{6}$/i.test(color)) return 0;
  const n = parseInt(color.slice(1), 16);
  return ((n >>> 16) * 0.2126 + ((n >>> 8) & 255) * 0.7152 + (n & 255) * 0.0722) / 255;
}

// Hysteresis keeps text from switching repeatedly near a threshold in video.
export function contrastFor(light: number, spread: number, wasDark: boolean, custom?: string) {
  const dark = custom ? brightness(custom) < 0.53 : light > (wasDark ? 0.55 : 0.69);
  const risk = dark ? 1 - light : light;
  const veil = Math.min(0.9, Math.max(0, (risk - 0.17) * 1.05 + spread * 0.46));
  return { dark, veil };
}

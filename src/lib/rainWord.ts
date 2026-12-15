export function rainWord(v: number): string {
  if (v <= 0) return "晴";
  if (v <= 15) return "毛毛雨";
  if (v <= 35) return "小雨";
  if (v <= 60) return "中雨";
  if (v <= 85) return "大雨";
  return "瓢泼大雨";
}

import type { ReactNode } from "react";

export function Slider({ label, value, onChange, display, min = 0, max = 100 }: { label: string; value: number; onChange: (v: number) => void; display?: string; min?: number; max?: number }) {
  return (
    <label className="st-slider">
      <span>
        {label}
        {display && <em className="st-val">{display}</em>}
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

// ------------------------------------------------------------------ 分组、开关行

/** iOS 设置里那种圆角分组：可选的小标题、几行内容、底部灰色说明 */
export function Group({ title, foot, children }: { title?: string; foot?: ReactNode; children: ReactNode }) {
  return (
    <section className="st-group">
      {title && <h4>{title}</h4>}
      <div className="st-card">{children}</div>
      {foot && <div className="st-foot">{foot}</div>}
    </section>
  );
}

export function Toggle({ label, sub, on, onChange, disabled }: { label: string; sub?: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="st-cell st-toggle">
      <span className="st-option-text">
        <span>{label}</span>
        {sub && <small>{sub}</small>}
      </span>
      <button className={`st-switch${on ? " is-on" : ""}`} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
        <span />
      </button>
    </div>
  );
}

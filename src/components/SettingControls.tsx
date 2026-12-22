import { useEffect, useId, useState, type ReactNode } from "react";

/** One settings line: text on the left, its control on the right. */
export function SettingRow({ label, desc, children }: { label: string; desc?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="setting-row" role="group" aria-labelledby={id}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div id={id} style={{ fontSize: 13, fontWeight: 700, color: "var(--t1)", lineHeight: 1.3 }}>{label}</div>
        {desc && <div style={{ fontSize: 11.5, color: "var(--t2)", marginTop: 4, lineHeight: 1.5 }}>{desc}</div>}
      </div>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  );
}

export function ToggleSwitch({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!value}
      aria-label={label}
      className="toggle-switch"
      style={{
        width: 38, height: 20, borderRadius: 99, padding: 0, display: "block",
        background: value ? "var(--accent)" : "var(--glass-line-2)",
        border: value ? "1px solid var(--accent)" : "1px solid var(--glass-line-strong)",
        position: "relative", cursor: "pointer", transition: "all 0.2s ease", flexShrink: 0,
      }}
      onClick={() => onChange(!value)}
    >
      <span style={{
        position: "absolute", top: 2, left: value ? 20 : 2,
        width: 14, height: 14, borderRadius: "50%",
        background: value ? "var(--accent-text)" : "var(--t3)",
        transition: "all 0.2s cubic-bezier(0.25,0.8,0.25,1)",
      }} />
    </button>
  );
}

/** Whole numbers only. Typing is free; the value is saved once it is valid and within range. */
export function NumberInput({ value, onChange, min, max, label }: { value: number; onChange: (v: number) => void; min: number; max: number; label: string }) {
  const [text, setText] = useState(String(value ?? min));
  useEffect(() => { setText(String(value ?? min)); }, [value, min]);
  const parsed = text.trim() === "" ? NaN : Math.round(Number(text));
  const valid = Number.isFinite(parsed) && parsed >= min && parsed <= max;
  return (
    <input
      type="number"
      className="field glass-input"
      aria-label={label}
      aria-invalid={!valid}
      min={min}
      max={max}
      value={text}
      onChange={e => {
        setText(e.target.value);
        const next = Math.round(Number(e.target.value));
        if (e.target.value.trim() !== "" && next >= min && next <= max && next !== value) onChange(next);
      }}
      onBlur={() => {
        const next = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : value;
        setText(String(next));
        if (next !== value) onChange(next);
      }}
      style={{ width: 80, padding: "6px 10px", fontSize: 12, outline: "none", textAlign: "right", borderColor: valid ? undefined : "var(--red)" }}
    />
  );
}

export function TextInput({ value, onChange, placeholder, label, wide }: { value: string; onChange: (v: string) => void; placeholder?: string; label: string; wide?: boolean }) {
  return (
    <input
      type="text"
      className="field glass-input"
      aria-label={label}
      value={value ?? ""}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      style={{ width: wide ? 260 : 160, padding: "6px 10px", fontSize: 11.5, outline: "none" }}
    />
  );
}

export function SelectInput({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; label?: string }) {
  return (
    <select
      value={value}
      aria-label={label}
      onChange={e => onChange(e.target.value)}
      style={{
        width: 160, padding: "6px 10px", fontSize: 11.5, outline: "none",
        background: "var(--input-bg-solid)", border: "1px solid var(--input-border)",
        borderRadius: 8, color: "var(--t1)", cursor: "pointer",
        appearance: "none", backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='rgba(128,128,128,0.5)'/%3E%3C/svg%3E")`,
        backgroundRepeat: "no-repeat", backgroundPosition: "right 10px center",
      }}
    >
      {options.map(o => <option key={o.value} value={o.value} style={{ background: "var(--input-bg-solid)" }}>{o.label}</option>)}
    </select>
  );
}

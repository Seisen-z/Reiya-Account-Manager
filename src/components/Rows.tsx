import { useEffect, useRef, useState, type ReactNode } from "react";

export const field: React.CSSProperties = {
  background: "var(--surface-2)", color: "var(--t1)", border: "1px solid var(--border)", borderRadius: 8,
  padding: "6px 9px", font: "600 12px inherit",
};

export function Row({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="setting-row">
      <div style={{ minWidth: 0 }}>
        <div className="row-title">{title}</div>
        {desc && <div className="row-desc">{desc}</div>}
      </div>
      <div className="row-actions">{children}</div>
    </div>
  );
}

/** Number box that saves when you leave it or press Enter. */
export function NumberBox({ value, min, max, unit, onCommit }: { value: number; min: number; max: number; unit: string; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(draft));
    if (!Number.isFinite(n) || draft.trim() === "") return setDraft(String(value));
    const next = Math.min(max, Math.max(min, n));
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--t2)" }}>
      <input style={{ ...field, width: 72 }} inputMode="numeric" value={draft}
        onChange={e => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") commit(); }} />
      {unit}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map(([id, label]) => (
        <button key={id} className={value === id ? "active" : ""} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
}

/** Themed dropdown; the browser's own list can't be styled. */
export function Select({ value, options, onChange, label, width, grow }: {
  value: string; options: [string, string][]; onChange: (v: string) => void; label: string; width?: number; grow?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  }, [open]);
  const toggle = () => {
    // Open upwards when there is no room below.
    const bottom = root.current?.getBoundingClientRect().bottom ?? 0;
    setUp(window.innerHeight - bottom < Math.min(240, options.length * 30 + 12));
    setOpen(o => !o);
  };
  return (
    <div ref={root} style={{ position: "relative", width, flex: grow ? 1 : undefined, minWidth: 0 }}>
      <button type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={toggle}
        style={{ ...field, width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, cursor: "pointer" }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{options.find(o => o[0] === value)?.[1] ?? ""}</span>
        <svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ flexShrink: 0, opacity: 0.6 }}><path d="M1 1l4 4 4-4" /></svg>
      </button>
      {open && (
        <div role="listbox" className="scroll" style={{
          position: "absolute", right: 0, [up ? "bottom" : "top"]: "calc(100% + 4px)", zIndex: 50, minWidth: "100%", maxHeight: 240, overflowY: "auto",
          background: "var(--surface-2)", border: "1px solid var(--g25)", borderRadius: 10, padding: 4, boxShadow: "0 10px 30px rgba(0,0,0,.45)",
        }}>
          {options.map(([id, text]) => (
            <button type="button" role="option" aria-selected={id === value} key={id} onClick={() => { onChange(id); setOpen(false); }}
              style={{
                display: "block", width: "100%", textAlign: "start", whiteSpace: "nowrap", border: "none", borderRadius: 7, padding: "6px 10px",
                font: "600 12px inherit", cursor: "pointer", background: id === value ? "var(--accent)" : "transparent",
                color: id === value ? "var(--accent-text)" : "var(--t1)",
              }}>{text}</button>
          ))}
        </div>
      )}
    </div>
  );
}

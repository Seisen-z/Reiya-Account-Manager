import { FC, useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Rect = { x: number; y: number; w: number; h: number };
export type Slot = Rect; // absolute virtual-screen pixels
export type RbxWindow = Rect & { hwnd: number; pid: number; title: string };
type Edges = { l: boolean; r: boolean; t: boolean; b: boolean };

export type Monitor = {
  name: string; primary: boolean; vertical: boolean;
  x: number; y: number; w: number; h: number;      // full monitor
  wx: number; wy: number; ww: number; wh: number;  // usable area (no taskbar)
};

const MIN_W = 80;
const MIN_H = 50;
const SNAP = 10; // monitor px
const CONTROLS_W = 290; // side panel width + gap

const btn = (primary = false, danger = false): React.CSSProperties => ({
  height: 30, padding: "0 12px", borderRadius: 9, fontSize: 12, cursor: "pointer",
  border: primary ? "none" : `1px solid ${danger ? "#f87171" : "var(--g07)"}`,
  background: primary ? "var(--accent)" : "var(--g03)",
  color: primary ? "#fff" : danger ? "#f87171" : "var(--t1)",
});

const numInput: React.CSSProperties = {
  width: 70, height: 28, padding: "0 8px", borderRadius: 8, outline: "none", fontSize: 12,
  background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", textAlign: "right",
};

const monLabel = (m: Monitor, i: number) =>
  `Monitor ${i + 1}${m.primary ? " (primary)" : ""} · ${m.w}×${m.h} · ${m.vertical ? "Vertical" : "Horizontal"}`;

const centerIn = (s: Rect, m: Monitor) => {
  const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
  return cx >= m.x && cx < m.x + m.w && cy >= m.y && cy < m.y + m.h;
};

/** Layout editor: one monitor at a time, drawn at the monitor's real aspect ratio and resolution. */
export const RobloxCanvasEditor: FC<{
  layout: Slot[];
  onSaveLayout: (slots: Slot[]) => void;
  /** Read-only preview (built-in auto sort): shows where windows WOULD go, nothing is editable. */
  readOnly?: boolean;
  computePreview?: (monitors: Monitor[], windows: RbxWindow[]) => Slot[];
  previewNote?: React.ReactNode;
  /** Monitor to show first (read-only preview follows the monitors chosen for auto sort). */
  preferredMonitor?: string;
}> = ({ layout, onSaveLayout, readOnly = false, computePreview, previewNote, preferredMonitor }) => {
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [activeName, setActiveName] = useState<string>("");
  const [slotsLocal, setSlotsState] = useState<Slot[]>(layout);
  const [sel, setSel] = useState<number | null>(null);
  const [wins, setWins] = useState<RbxWindow[]>([]);
  const [msg, setMsg] = useState("");
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [boxW, setBoxW] = useState(700);
  const [vh, setVh] = useState(window.innerHeight);
  useEffect(() => {
    const onResize = () => setVh(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => {
    if (!rootEl) return;
    setBoxW(rootEl.clientWidth);
    const ro = new ResizeObserver(() => setBoxW(rootEl.clientWidth));
    ro.observe(rootEl);
    return () => ro.disconnect();
  }, [rootEl]);
  useEffect(() => { if (preferredMonitor) setActiveName(preferredMonitor); }, [preferredMonitor]);
  const slotsRef = useRef<Slot[]>(layout);
  const dragRef = useRef<null | { i: number; edges: Edges; mx: number; my: number; start: Rect; move: boolean }>(null);

  const setSlots = (next: Slot[], persist = true) => {
    slotsRef.current = next;
    setSlotsState(next);
    if (persist) onSaveLayout(next.map(s => ({ x: Math.round(s.x), y: Math.round(s.y), w: Math.round(s.w), h: Math.round(s.h) })));
  };

  const refresh = useCallback(async () => {
    try {
      const r = await invoke<{ windows: RbxWindow[]; monitors: Monitor[] }>("get_roblox_windows");
      setMonitors(r.monitors ?? []);
      setWins(r.windows);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, [refresh]);

  const mon = monitors.find(m => m.name === activeName) ?? monitors.find(m => m.primary) ?? monitors[0];
  useEffect(() => { if (mon && mon.name !== activeName) setActiveName(mon.name); }, [mon, activeName]);

  if (!mon) {
    return <div ref={setRootEl} style={{ color: "var(--t2)", fontSize: 12 }}>Looking for monitors…</div>;
  }

  const slots = readOnly ? (computePreview?.(monitors, wins) ?? []) : slotsLocal;

  // Canvas = this monitor at true aspect ratio.
  // Fit the whole monitor in the space actually available (no scrolling, no clipping).
  const sideBySide = !readOnly && boxW >= 560 + CONTROLS_W;
  const availW = Math.max(160, (sideBySide ? boxW - CONTROLS_W - 8 : boxW) - 6);
  const availH = Math.max(160, vh - 300);
  const scale = Math.min(availW / mon.w, availH / mon.h, 0.75);
  const cw = mon.w * scale, ch = mon.h * scale;

  const monSlotIdx = slots.map((s, i) => (centerIn(s, mon) ? i : -1)).filter(i => i >= 0);
  const monWins = wins.filter(w => centerIn(w, mon));

  const snap = (v: number, targets: number[]) => {
    for (const t of targets) if (Math.abs(v - t) <= SNAP) return t;
    return v;
  };

  const down = (e: React.PointerEvent, i: number, edges: Edges, move: boolean) => {
    if (readOnly) return;
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSel(i);
    const s = slotsRef.current[i];
    dragRef.current = { i, edges, mx: e.clientX, my: e.clientY, start: { ...s }, move };
  };
  const moveEv = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.mx) / scale, dy = (e.clientY - d.my) / scale;
    const others = slotsRef.current.filter((_, k) => k !== d.i && centerIn(slotsRef.current[k], mon));
    const xs = [mon.wx, mon.wx + mon.ww, mon.x, mon.x + mon.w, ...others.flatMap(o => [o.x, o.x + o.w])];
    const ys = [mon.wy, mon.wy + mon.wh, mon.y, mon.y + mon.h, ...others.flatMap(o => [o.y, o.y + o.h])];
    let { x, y, w, h } = d.start;
    if (d.move) {
      const nx = x + dx, ny = y + dy;
      const sl = snap(nx, xs), sr = snap(nx + w, xs) - w;
      x = sl !== nx ? sl : sr;
      const st = snap(ny, ys), sb = snap(ny + h, ys) - h;
      y = st !== ny ? st : sb;
      x = Math.max(mon.x, Math.min(x, mon.x + mon.w - w));
      y = Math.max(mon.y, Math.min(y, mon.y + mon.h - h));
    } else {
      let l = x, r = x + w, t = y, b = y + h;
      if (d.edges.l) l = snap(l + dx, xs);
      if (d.edges.r) r = snap(r + dx, xs);
      if (d.edges.t) t = snap(t + dy, ys);
      if (d.edges.b) b = snap(b + dy, ys);
      l = Math.max(mon.x, l); t = Math.max(mon.y, t);
      r = Math.min(mon.x + mon.w, r); b = Math.min(mon.y + mon.h, b);
      if (r - l < MIN_W) { if (d.edges.l) l = r - MIN_W; else r = l + MIN_W; }
      if (b - t < MIN_H) { if (d.edges.t) t = b - MIN_H; else b = t + MIN_H; }
      x = l; y = t; w = r - l; h = b - t;
    }
    const next = slotsRef.current.map((s, k) => (k === d.i ? { x, y, w, h } : s));
    setSlots(next, false);
  };
  const up = () => {
    if (dragRef.current) { dragRef.current = null; setSlots(slotsRef.current); }
  };

  const patchSel = (patch: Partial<Rect>) => {
    if (sel === null) return;
    const cur = slotsRef.current[sel];
    const n = { ...cur, ...patch };
    n.w = Math.max(MIN_W, Math.min(n.w, mon.w));
    n.h = Math.max(MIN_H, Math.min(n.h, mon.h));
    n.x = Math.max(mon.x, Math.min(n.x, mon.x + mon.w - n.w));
    n.y = Math.max(mon.y, Math.min(n.y, mon.y + mon.h - n.h));
    setSlots(slotsRef.current.map((s, k) => (k === sel ? n : s)));
  };

  const addSlot = () => {
    const w = Math.min(640, mon.ww), h = Math.min(360, mon.wh);
    const mine = monSlotIdx.map(i => slots[i]);
    let pos = { x: mon.wx, y: mon.wy };
    outer: for (let y = mon.wy; y + h <= mon.wy + mon.wh; y += 40) {
      for (let x = mon.wx; x + w <= mon.wx + mon.ww; x += 40) {
        if (!mine.some(o => x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y)) { pos = { x, y }; break outer; }
      }
    }
    setSlots([...slots, { ...pos, w, h }]);
    setSel(slots.length);
  };

  const duplicate = () => {
    if (sel === null) return;
    const s = slots[sel];
    const x = Math.min(s.x + 30, mon.x + mon.w - s.w), y = Math.min(s.y + 30, mon.y + mon.h - s.h);
    setSlots([...slots, { ...s, x, y }]);
    setSel(slots.length);
  };

  const remove = () => {
    if (sel === null) return;
    setSlots(slots.filter((_, k) => k !== sel));
    setSel(null);
  };

  const moveToMonitor = (target: Monitor) => {
    if (sel === null) return;
    const s = slots[sel];
    const rx = (s.x - mon.x) / mon.w, ry = (s.y - mon.y) / mon.h;
    const w = Math.min(s.w, target.ww), h = Math.min(s.h, target.wh);
    const x = Math.max(target.x, Math.min(Math.round(target.x + rx * target.w), target.x + target.w - w));
    const y = Math.max(target.y, Math.min(Math.round(target.y + ry * target.h), target.y + target.h - h));
    setSlots(slots.map((v, k) => (k === sel ? { x, y, w, h } : v)));
    setActiveName(target.name);
  };

  const clearMonitor = () => { setSlots(slots.filter(s => !centerIn(s, mon))); setSel(null); };

  const importOpen = () => {
    if (monWins.length === 0) return;
    setSlots([...slots.filter(s => !centerIn(s, mon)), ...monWins.map(w => ({ x: w.x, y: w.y, w: w.w, h: w.h }))]);
    setSel(null);
  };

  const applyToOpen = async () => {
    // Open windows (oldest first) fill the slots in order; extra windows are left alone.
    const ordered = [...wins].sort((a, b) => a.pid - b.pid);
    const n = Math.min(ordered.length, slots.length);
    for (let i = 0; i < n; i++) {
      const s = slots[i];
      await invoke("set_roblox_window_rect", { hwnd: ordered[i].hwnd, x: s.x, y: s.y, w: s.w, h: s.h }).catch(() => {});
    }
    setMsg(n === 0 ? "No open Roblox windows or no slots yet." : `Moved ${n} window(s) into their slots.`);
    setTimeout(() => setMsg(""), 3500);
  };

  const H = 10;
  const handle = (i: number, edges: Edges, style: React.CSSProperties, cursor: string) => (
    <div key={JSON.stringify(edges)} onPointerDown={e => down(e, i, edges, false)} onPointerMove={moveEv} onPointerUp={up}
      style={{ position: "absolute", cursor, touchAction: "none", ...style }} />
  );

  const selSlot = sel !== null ? slots[sel] : null;
  const selOnThis = selSlot && centerIn(selSlot, mon);

  return (
    <div ref={setRootEl}>
      <p style={{ fontSize: 11.5, color: "var(--t2)", lineHeight: 1.6, margin: "0 0 10px" }}>
        {readOnly
          ? previewNote
          : <>Design where Roblox windows go. Pick a monitor, add slots, then drag them or type their size and position. The canvas is drawn at that monitor's real shape and resolution. Every new Roblox window opens into the first free slot.</>}
      </p>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {monitors.map((m, i) => (
          <button key={m.name} onClick={() => { setActiveName(m.name); setSel(null); }}
            style={{ ...btn(m.name === mon.name), height: 28 }}>
            {monLabel(m, i)} · {slots.filter(s => centerIn(s, m)).length} slot(s)
          </button>
        ))}
      </div>

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start", justifyContent: "center" }}>
        <div>
          <div
            onPointerDown={() => setSel(null)}
            style={{
              position: "relative", width: cw, height: ch, overflow: "hidden", borderRadius: 8,
              border: "2px solid var(--accent)", background: "rgba(0,0,0,.35)", boxSizing: "content-box",
            }}
          >
            {/* usable area (taskbar excluded) */}
            <div style={{
              position: "absolute", left: (mon.wx - mon.x) * scale, top: (mon.wy - mon.y) * scale,
              width: mon.ww * scale, height: mon.wh * scale, pointerEvents: "none",
              background: "var(--g03)",
              backgroundImage: "linear-gradient(var(--g05) 1px, transparent 1px), linear-gradient(90deg, var(--g05) 1px, transparent 1px)",
              backgroundSize: `${mon.ww * scale / 16}px ${mon.ww * scale / 16}px`,
            }} />
            {monWins.map((w, i) => (
              <div key={w.hwnd} style={{
                position: "absolute", left: (w.x - mon.x) * scale, top: (w.y - mon.y) * scale,
                width: w.w * scale, height: w.h * scale, pointerEvents: "none", boxSizing: "border-box",
                border: "1px dashed var(--t2)", background: "rgba(255,255,255,.05)", color: "var(--t2)", fontSize: 9.5, padding: 2, opacity: 0.8,
              }}>open #{i + 1}</div>
            ))}
            {monSlotIdx.map(i => {
              const s = slots[i];
              const active = sel === i;
              return (
                <div key={i}
                  onPointerDown={e => down(e, i, { l: false, r: false, t: false, b: false }, true)}
                  onPointerMove={moveEv} onPointerUp={up}
                  style={{
                    position: "absolute", left: (s.x - mon.x) * scale, top: (s.y - mon.y) * scale,
                    width: s.w * scale, height: s.h * scale, boxSizing: "border-box", cursor: readOnly ? "default" : "move", touchAction: "none",
                    userSelect: "none", overflow: "hidden", borderRadius: 4, padding: "3px 5px", fontSize: 11, color: "var(--t1)",
                    background: `color-mix(in srgb, var(--accent) ${active ? 34 : 20}%, var(--bg))`,
                    border: `${active ? 2 : 1.5}px solid var(--accent)`,
                  }}>
                  <div style={{ fontWeight: 600 }}>{readOnly ? `Window ${i + 1}` : `Slot ${i + 1}`}</div>
                  <div style={{ fontSize: 9.5, color: "var(--t2)" }}>{Math.round(s.w)}×{Math.round(s.h)}</div>
                  {!readOnly && (<>
                  {handle(i, { l: true, r: false, t: false, b: false }, { left: 0, top: H, bottom: H, width: H }, "ew-resize")}
                  {handle(i, { l: false, r: true, t: false, b: false }, { right: 0, top: H, bottom: H, width: H }, "ew-resize")}
                  {handle(i, { l: false, r: false, t: true, b: false }, { top: 0, left: H, right: H, height: H }, "ns-resize")}
                  {handle(i, { l: false, r: false, t: false, b: true }, { bottom: 0, left: H, right: H, height: H }, "ns-resize")}
                  {handle(i, { l: true, r: false, t: true, b: false }, { left: 0, top: 0, width: H, height: H }, "nwse-resize")}
                  {handle(i, { l: false, r: true, t: true, b: false }, { right: 0, top: 0, width: H, height: H }, "nesw-resize")}
                  {handle(i, { l: true, r: false, t: false, b: true }, { left: 0, bottom: 0, width: H, height: H }, "nesw-resize")}
                  {handle(i, { l: false, r: true, t: false, b: true }, { right: 0, bottom: 0, width: H, height: H }, "nwse-resize")}
                  </>)}
                </div>
              );
            })}
            {monSlotIdx.length === 0 && (
              <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--t2)", fontSize: 12, pointerEvents: "none" }}>
                {readOnly ? "Nothing would be placed on this monitor." : "No slots on this monitor. Click + Add slot to place one."}
              </div>
            )}
          </div>
          <div style={{ fontSize: 10.5, color: "var(--t2)", marginTop: 6 }}>
            {mon.w}×{mon.h}{mon.w !== mon.ww || mon.h !== mon.wh ? ` (usable ${mon.ww}×${mon.wh}, the lighter area)` : ""} · drawn at {Math.round(scale * 100)}%
          </div>
        </div>

        {!readOnly && (
        <div style={{ flex: "1 1 260px", minWidth: Math.min(260, boxW), display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button style={btn(true)} onClick={addSlot}>+ Add slot</button>
            <button style={btn()} onClick={duplicate} disabled={!selOnThis}>Duplicate</button>
            <button style={btn(false, true)} onClick={remove} disabled={sel === null}>Delete</button>
          </div>

          <div style={{ border: "1px solid var(--g07)", borderRadius: 10, padding: 10, background: "var(--g03)" }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--t1)", marginBottom: 8 }}>
              {selOnThis ? `Slot ${sel! + 1}` : "Select a slot"}
            </div>
            {selOnThis && selSlot && (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "auto 1fr auto 1fr", gap: "6px 8px", alignItems: "center", fontSize: 11.5, color: "var(--t2)" }}>
                  <span>X</span><input type="number" style={numInput} value={Math.round(selSlot.x - mon.x)} onChange={e => patchSel({ x: mon.x + Number(e.target.value) })} />
                  <span>Y</span><input type="number" style={numInput} value={Math.round(selSlot.y - mon.y)} onChange={e => patchSel({ y: mon.y + Number(e.target.value) })} />
                  <span>Width</span><input type="number" style={numInput} value={Math.round(selSlot.w)} onChange={e => patchSel({ w: Number(e.target.value) })} />
                  <span>Height</span><input type="number" style={numInput} value={Math.round(selSlot.h)} onChange={e => patchSel({ h: Number(e.target.value) })} />
                </div>
                {monitors.length > 1 && (
                  <div style={{ marginTop: 8, fontSize: 11.5, color: "var(--t2)", display: "flex", gap: 8, alignItems: "center" }}>
                    <span>Monitor</span>
                    <select value={mon.name} onChange={e => { const t = monitors.find(m => m.name === e.target.value); if (t) moveToMonitor(t); }}
                      style={{ ...numInput, width: "auto", textAlign: "left", flex: 1 }}>
                      {monitors.map((m, i) => <option key={m.name} value={m.name}>{monLabel(m, i)}</option>)}
                    </select>
                  </div>
                )}
              </>
            )}
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button style={btn(true)} onClick={applyToOpen} disabled={wins.length === 0 || slots.length === 0}>Apply to open windows</button>
            <button style={btn()} onClick={importOpen} disabled={monWins.length === 0}>Use open windows as slots</button>
            <button style={btn(false, true)} onClick={clearMonitor} disabled={monSlotIdx.length === 0}>Clear this monitor</button>
          </div>
          {msg && <div style={{ fontSize: 11.5, color: "var(--accent)" }}>{msg}</div>}
        </div>
        )}
      </div>
    </div>
  );
};

/** Checkbox list of the connected monitors; nothing ticked means the primary monitor. */
export const MonitorPicker: FC<{ value: string[] | undefined; onChange: (v: string[]) => void; align?: "start" | "end" }> = ({ value, onChange, align = "end" }) => {
  const [mons, setMons] = useState<Monitor[]>([]);
  useEffect(() => {
    const load = () => invoke<Monitor[]>("get_monitors").then(setMons).catch(() => {});
    load();
    const id = setInterval(load, 3000); // pick up plugged/unplugged screens
    return () => clearInterval(id);
  }, []);
  const sel = value ?? [];
  const isOn = (m: Monitor) => (sel.length ? sel.includes(m.name) : m.primary);
  const toggle = (m: Monitor) => {
    const cur = mons.filter(isOn).map(x => x.name);
    const next = cur.includes(m.name) ? cur.filter(n => n !== m.name) : [...cur, m.name];
    onChange(next.length ? next : mons.filter(x => x.primary).map(x => x.name));
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: align === "end" ? "flex-end" : "flex-start" }}>
      {mons.map((m, i) => (
        <label key={m.name} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5, color: "var(--t1)", cursor: "pointer" }}>
          <span>{monLabel(m, i)}</span>
          <input type="checkbox" checked={isOn(m)} onChange={() => toggle(m)} />
        </label>
      ))}
      {mons.length === 0 && <span style={{ fontSize: 11.5, color: "var(--t2)" }}>No monitors found</span>}
    </div>
  );
};

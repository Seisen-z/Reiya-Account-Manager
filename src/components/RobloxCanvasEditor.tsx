import { FC, useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLanguage } from "../context/LanguageContext";
import { field, Select } from "./Rows";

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

const SIDE_W = 250;
const GAP = 18;
const FILLS = ["grid", "mixed", "columns", "rows", "main-left", "main-top", "cascade"];

const numInput: React.CSSProperties = { ...field, width: "100%", minWidth: 0 };

const monLabel = (m: Monitor, i: number, t: (key: string) => string) =>
  `${t("ui_monitor").replace("{1}", String(i + 1))}${m.primary ? ` (${t("ui_primary")})` : ""} · ${m.w}×${m.h} · ${m.vertical ? t("ui_vertical") : t("ui_horizontal")}`;

const centerIn = (s: Rect, m: Monitor) => {
  const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
  return cx >= m.x && cx < m.x + m.w && cy >= m.y && cy < m.y + m.h;
};

/** Layout editor: one monitor at a time, drawn at the monitor's real aspect ratio. */
export const RobloxCanvasEditor: FC<{
  layout: Slot[];
  onSaveLayout: (slots: Slot[]) => void;
  /** Extra settings shown under the side panel. */
  footer?: React.ReactNode;
}> = ({ layout, onSaveLayout, footer }) => {
  const { t } = useLanguage();
  const [fillStyle, setFillStyle] = useState("grid");
  const [fillCount, setFillCount] = useState(4);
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
  const slotsRef = useRef<Slot[]>(layout);
  const dragRef = useRef<null | { i: number; edges: Edges; mx: number; my: number; start: Rect; move: boolean }>(null);

  const setSlots = (next: Slot[], persist = true) => {
    slotsRef.current = next;
    setSlotsState(next);
    if (persist) onSaveLayout(next.map(s => ({ x: Math.round(s.x), y: Math.round(s.y), w: Math.round(s.w), h: Math.round(s.h) })));
  };

  const refresh = useCallback(async () => {
    if (document.hidden) return;
    try {
      const r = await invoke<{ windows: RbxWindow[]; monitors: Monitor[] }>("get_roblox_windows");
      setMonitors(r.monitors ?? []);
      setWins(r.windows);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 1000);
    const onVis = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [refresh]);

  const mon = monitors.find(m => m.name === activeName) ?? monitors.find(m => m.primary) ?? monitors[0];
  useEffect(() => { if (mon && mon.name !== activeName) setActiveName(mon.name); }, [mon, activeName]);

  if (!mon) {
    return <div ref={setRootEl} style={{ color: "var(--t2)", fontSize: 12 }}>{t("ui_looking_for_monitors")}</div>;
  }

  const slots = slotsLocal;

  // This monitor at its true shape, fitted beside the side panel without scrolling.
  const scale = Math.min(Math.max(240, boxW - SIDE_W - GAP - 4) / mon.w, Math.max(320, vh - 250) / mon.h, 0.6);
  const cw = mon.w * scale, ch = mon.h * scale;

  const monSlotIdx = slots.map((s, i) => (centerIn(s, mon) ? i : -1)).filter(i => i >= 0);
  const monWins = wins.filter(w => centerIn(w, mon));

  const snap = (v: number, targets: number[]) => {
    for (const t of targets) if (Math.abs(v - t) <= SNAP) return t;
    return v;
  };

  const down = (e: React.PointerEvent, i: number, edges: Edges, move: boolean) => {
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

  /** Replace this monitor's slots with one of the built-in layouts. */
  const fill = async () => {
    const cells = await invoke<number[][]>("rbx_style_preview", { style: fillStyle, w: mon.ww, h: mon.wh, k: fillCount, fw: 350, fh: 335 }).catch(() => []);
    if (!cells.length) return;
    setSlots([...slotsRef.current.filter(s => !centerIn(s, mon)), ...cells.map(([x, y, w, h]) => ({ x: mon.wx + x, y: mon.wy + y, w, h }))]);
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
    setMsg(n === 0 ? t("ui_no_open_roblox_windows_or_no") : t("ui_moved_window_s_into_their_slots").replace("{1}", String(n)));
    setTimeout(() => setMsg(""), 3500);
  };

  const H = 10;
  const handle = (i: number, edges: Edges, style: React.CSSProperties, cursor: string) => (
    <div key={JSON.stringify(edges)} onPointerDown={e => down(e, i, edges, false)} onPointerMove={moveEv} onPointerUp={up}
      style={{ position: "absolute", cursor, touchAction: "none", ...style }} />
  );

  const selSlot = sel !== null ? slots[sel] : null;
  const selOnThis = selSlot && centerIn(selSlot, mon);
  const num = (label: string, value: number, set: (v: number) => void) => (
    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--t2)", minWidth: 0 }}>
      <span style={{ width: 12 }}>{label}</span>
      <input type="number" style={numInput} value={Math.round(value)} onChange={e => set(Number(e.target.value))} />
    </label>
  );
  const heading: React.CSSProperties = { fontSize: 11.5, fontWeight: 800, marginBottom: 7 };

  return (
    <div ref={setRootEl} style={{ display: "flex", gap: GAP, alignItems: "flex-start" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        {monitors.length > 1 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {monitors.map((m, i) => (
              <button key={m.name} title={monLabel(m, i, t)} className={`btn ${m.name === mon.name ? "btn-primary" : "btn-ghost"}`}
                onClick={() => { setActiveName(m.name); setSel(null); }}>
                {t("ui_monitor").replace("{1}", String(i + 1))} ({slots.filter(s => centerIn(s, m)).length})
              </button>
            ))}
          </div>
        )}

        <div
          onPointerDown={() => setSel(null)}
          style={{ position: "relative", width: cw, height: ch, overflow: "hidden", borderRadius: 12, border: "1px solid var(--border)", background: "var(--bg)" }}
        >
          {/* usable area (taskbar excluded) */}
          <div style={{
            position: "absolute", left: (mon.wx - mon.x) * scale, top: (mon.wy - mon.y) * scale,
            width: mon.ww * scale, height: mon.wh * scale, pointerEvents: "none", background: "var(--surface)",
            backgroundImage: "radial-gradient(var(--g20, var(--g25)) 1px, transparent 1px)",
            backgroundSize: `${mon.ww * scale / 24}px ${mon.ww * scale / 24}px`,
          }} />
          {monWins.map(w => (
            <div key={w.hwnd} style={{
              position: "absolute", left: (w.x - mon.x) * scale, top: (w.y - mon.y) * scale,
              width: w.w * scale, height: w.h * scale, pointerEvents: "none", boxSizing: "border-box",
              border: "1px dashed var(--t2)", borderRadius: 6, opacity: 0.6,
            }} />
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
                  width: s.w * scale, height: s.h * scale, boxSizing: "border-box", padding: 2, cursor: "move", touchAction: "none", userSelect: "none",
                }}>
                <div style={{
                  width: "100%", height: "100%", borderRadius: 8, overflow: "hidden",
                  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                  background: active ? "var(--accent)" : "var(--surface-2)", color: active ? "var(--accent-text)" : "var(--t1)",
                  border: `1px solid ${active ? "var(--accent)" : "var(--g25)"}`,
                }}>
                  <span style={{ fontSize: 16, fontWeight: 800 }}>{i + 1}</span>
                  <span style={{ fontSize: 10, opacity: 0.65 }}>{Math.round(s.w)}×{Math.round(s.h)}</span>
                </div>
                {handle(i, { l: true, r: false, t: false, b: false }, { left: 0, top: H, bottom: H, width: H }, "ew-resize")}
                {handle(i, { l: false, r: true, t: false, b: false }, { right: 0, top: H, bottom: H, width: H }, "ew-resize")}
                {handle(i, { l: false, r: false, t: true, b: false }, { top: 0, left: H, right: H, height: H }, "ns-resize")}
                {handle(i, { l: false, r: false, t: false, b: true }, { bottom: 0, left: H, right: H, height: H }, "ns-resize")}
                {handle(i, { l: true, r: false, t: true, b: false }, { left: 0, top: 0, width: H, height: H }, "nwse-resize")}
                {handle(i, { l: false, r: true, t: true, b: false }, { right: 0, top: 0, width: H, height: H }, "nesw-resize")}
                {handle(i, { l: true, r: false, t: false, b: true }, { left: 0, bottom: 0, width: H, height: H }, "nesw-resize")}
                {handle(i, { l: false, r: true, t: false, b: true }, { right: 0, bottom: 0, width: H, height: H }, "nwse-resize")}
              </div>
            );
          })}
          {monSlotIdx.length === 0 && (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--t2)", fontSize: 12, pointerEvents: "none" }}>
              {t("ui_empty_fill_it_with_a_layout")}
            </div>
          )}
        </div>
        <div className="row-desc" style={{ marginTop: 6 }}>{t("ui_drag_to_move_drag_an_edge")}</div>
      </div>

      <div style={{ width: SIDE_W, flexShrink: 0, display: "flex", flexDirection: "column", gap: 16 }}>
        <div>
          <div style={heading}>{t("ui_start_from_a_layout")}</div>
          <div style={{ display: "flex", gap: 6 }}>
            <Select grow label={t("ui_layout")} value={fillStyle} onChange={setFillStyle}
              options={FILLS.map(f => [f, t("style_" + f.replace("-", "_"))] as [string, string])} />
            <input type="number" min={1} max={20} aria-label={t("ui_number_of_windows")} style={{ ...field, width: 52 }} value={fillCount}
              onChange={e => setFillCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
            <button className="btn btn-primary" onClick={fill}>{t("ui_fill")}</button>
          </div>
        </div>

        <div>
          <div style={heading}>{selOnThis ? t("ui_slot").replace("{1}", String(sel! + 1)) : t("ui_slots")}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn btn-ghost" onClick={addSlot}>{t("add")}</button>
            <button className="btn btn-ghost" onClick={duplicate} disabled={!selOnThis}>{t("ui_duplicate")}</button>
            <button className="btn btn-ghost" onClick={remove} disabled={sel === null}>{t("ui_delete")}</button>
            <button className="btn btn-ghost" onClick={clearMonitor} disabled={monSlotIdx.length === 0}>{t("acc_clear")}</button>
          </div>
          {selOnThis && selSlot && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 8 }}>
              {num("X", selSlot.x - mon.x, v => patchSel({ x: mon.x + v }))}
              {num("Y", selSlot.y - mon.y, v => patchSel({ y: mon.y + v }))}
              {num("W", selSlot.w, v => patchSel({ w: v }))}
              {num("H", selSlot.h, v => patchSel({ h: v }))}
              {monitors.length > 1 && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <Select label={t("ui_monitor_2")} value={mon.name} options={monitors.map((m, i) => [m.name, monLabel(m, i, t)] as [string, string])}
                    onChange={name => { const m = monitors.find(x => x.name === name); if (m) moveToMonitor(m); }} />
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <div style={heading}>{t("ui_open_windows")}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn btn-ghost" onClick={applyToOpen} disabled={wins.length === 0 || slots.length === 0}>{t("ui_move_into_slots")}</button>
            <button className="btn btn-ghost" onClick={importOpen} disabled={monWins.length === 0}>{t("ui_copy_positions")}</button>
          </div>
          {msg && <div className="row-desc" style={{ marginTop: 6 }}>{msg}</div>}
        </div>

        {footer}
      </div>
    </div>
  );
};

/** The connected monitors drawn in their real shape; click to use one. Nothing picked means the primary. */
export const MonitorPicker: FC<{ value: string[] | undefined; onChange: (v: string[]) => void }> = ({ value, onChange }) => {
  const { t } = useLanguage();
  const [mons, setMons] = useState<Monitor[]>([]);
  useEffect(() => {
    const load = () => {
      if (document.hidden) return;
      invoke<Monitor[]>("get_monitors").then(setMons).catch(() => {});
    };
    load();
    const id = setInterval(load, 3000); // pick up plugged/unplugged screens
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, []);
  const sel = value ?? [];
  const isOn = (m: Monitor) => (sel.length ? sel.includes(m.name) : m.primary);
  const toggle = (m: Monitor) => {
    const cur = mons.filter(isOn).map(x => x.name);
    const next = cur.includes(m.name) ? cur.filter(n => n !== m.name) : [...cur, m.name];
    onChange(next.length ? next : mons.filter(x => x.primary).map(x => x.name));
  };
  const big = Math.max(1, ...mons.map(m => Math.max(m.w, m.h)));
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
      {mons.map((m, i) => {
        const on = isOn(m);
        return (
          <button type="button" key={m.name} aria-pressed={on} title={monLabel(m, i, t)} onClick={() => toggle(m)}
            style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 5, background: "none", border: "none", padding: 0, cursor: "pointer" }}>
            <span style={{
              width: (m.w / big) * 68, height: (m.h / big) * 68, borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 15, fontWeight: 800, background: on ? "var(--accent)" : "var(--surface-2)", color: on ? "var(--accent-text)" : "var(--t2)",
              border: `1px solid ${on ? "var(--accent)" : "var(--g25)"}`,
            }}>{i + 1}</span>
            <span style={{ fontSize: 10, fontWeight: 700, color: on ? "var(--t1)" : "var(--t2)" }}>{m.w}×{m.h}</span>
          </button>
        );
      })}
      {mons.length === 0 && <span className="row-desc">{t("ui_no_monitors_found")}</span>}
    </div>
  );
};

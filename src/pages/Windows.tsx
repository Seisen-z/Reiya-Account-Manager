import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLanguage } from "../context/LanguageContext";
import { RobloxCanvasEditor, MonitorPicker, type Monitor, type Slot } from "../components/RobloxCanvasEditor";
import { NumberBox, Row, Segmented, Select } from "../components/Rows";
import { useToast } from "../components/Toast";
import { usePerformance, useStatus } from "../lib/performance";
import { ToggleSwitch } from "./Settings";

const DEFAULTS = {
  FreeResizeRoblox: true,
  AutoSortRoblox: false,
  AutoSortMode: "builtin",
  AutoSortCorner: "top-left",
  AutoSortMonitors: [] as string[],
  RobloxLayout: [] as Slot[],
  AutoSortMaxPerMonitor: 6,
  AutoSortStyle: "auto",
  AutoSortFixedW: 350,
  AutoSortFixedH: 335,
  AutoSortRefit: true,
  AutoSortSkipMain: true,
  AutoSortSpread: true,
};

const STYLES = ["auto", "grid", "mixed", "columns", "rows", "main-left", "main-top", "compact", "compact-center", "compact-column", "cascade"] as const;

/** Small drawing of a layout, computed by the same Rust code that does the sorting. */
function StyleThumb({ style, k, area, fw, fh, active, label, onPick }: {
  style: string; k: number; area: { w: number; h: number }; fw: number; fh: number; active: boolean; label: string; onPick: () => void;
}) {
  const [cells, setCells] = useState<number[][]>([]);
  useEffect(() => {
    invoke<number[][]>("rbx_style_preview", { style, w: area.w, h: area.h, k, fw, fh }).then(setCells).catch(() => {});
  }, [style, k, area.w, area.h, fw, fh]);
  return (
    <button onClick={onPick} aria-pressed={active} style={{
      cursor: "pointer", padding: 5, borderRadius: 9, minWidth: 0, color: active ? "var(--t1)" : "var(--t2)",
      background: active ? "var(--surface-2)" : "var(--surface)", border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
    }}>
      <div style={{ position: "relative", height: 44, maxWidth: "100%", margin: "0 auto", aspectRatio: `${area.w} / ${area.h}` }}>
        {cells.map(([x, y, w, h], i) => (
          <div key={i} style={{
            position: "absolute", left: `${x / area.w * 100}%`, top: `${y / area.h * 100}%`, width: `${w / area.w * 100}%`, height: `${h / area.h * 100}%`,
            boxSizing: "border-box", border: "1px solid var(--surface)", borderRadius: 3,
            background: active ? "var(--accent)" : "var(--g20, var(--g25))",
          }} />
        ))}
      </div>
      <div style={{ fontSize: 10, fontWeight: 700, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={label}>{label}</div>
    </button>
  );
}

export default function WindowsPage() {
  const { t } = useLanguage();
  const toast = useToast();
  const [perf, updatePerf] = usePerformance(toast.error);
  const status = useStatus(1500);
  const [s, setS] = useState<typeof DEFAULTS | null>(null);
  const full = useRef<any>({});          // the whole settings file; we only change our keys
  const timer = useRef<number | undefined>(undefined);
  const [sample, setSample] = useState(4);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [openWindows, setOpenWindows] = useState<number[]>([]);
  const [sorted, setSorted] = useState<number[]>([]);
  const [cells, setCells] = useState<number[][]>([]);
  const [accounts, setAccounts] = useState<{ user_id: number; username: string }[]>([]);

  useEffect(() => {
    invoke<any>("get_settings").then(data => {
      full.current = data ?? {};
      const mine = Object.fromEntries(Object.keys(DEFAULTS).filter(k => data?.[k] !== undefined).map(k => [k, data[k]]));
      setS({ ...DEFAULTS, ...mine });
    }).catch(() => setS({ ...DEFAULTS }));
    invoke<{ user_id: number; username: string }[]>("get_accounts").then(setAccounts).catch(() => {});
    const load = () => {
      invoke<{ windows: { hwnd: number }[]; monitors: Monitor[] }>("get_roblox_windows")
        .then(r => { setOpenWindows(r.windows.map(w => w.hwnd)); setMonitors(r.monitors ?? []); }).catch(() => {});
      invoke<number[]>("rbx_sorted").then(setSorted).catch(() => {});
    };
    load();
    const id = setInterval(load, 1500);
    return () => clearInterval(id);
  }, []);

  const update = useCallback((key: keyof typeof DEFAULTS, value: any) => {
    setS(prev => (prev ? { ...prev, [key]: value } : prev));
    full.current = { ...full.current, [key]: value };
    if (timer.current) window.clearTimeout(timer.current);
    // Send the whole file so other settings are never reset.
    timer.current = window.setTimeout(() => {
      invoke("save_settings", { settings: full.current }).catch(e => toast.error(String(e)));
    }, 300);
  }, [toast]);

  const main = perf?.mainUserId ?? null;
  const clients = status?.clients ?? [];
  const skipped = s?.AutoSortSkipMain && main != null ? clients.filter(c => c.userId === main).length : 0;
  const count = Math.max(0, openWindows.length - skipped) || sample;

  const previewKey = s ? [s.AutoSortStyle, s.AutoSortCorner, s.AutoSortMonitors.join("|"), s.AutoSortMaxPerMonitor, s.AutoSortSpread, s.AutoSortFixedW, s.AutoSortFixedH, count].join("#") : "";
  useEffect(() => {
    if (!s) return;
    invoke<number[][]>("rbx_tile_preview", {
      style: s.AutoSortStyle, corner: s.AutoSortCorner, monitors: s.AutoSortMonitors,
      n: count, cap: s.AutoSortSpread ? 0 : s.AutoSortMaxPerMonitor, fw: s.AutoSortFixedW, fh: s.AutoSortFixedH,
    }).then(setCells).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  if (!s || !perf) return null;

  const canvas = s.AutoSortMode === "canvas";
  const chosen = monitors.filter(m => s.AutoSortMonitors.includes(m.name));
  const targets = chosen.length ? chosen : monitors.filter(m => m.primary);
  const area = targets[0] ? { w: targets[0].ww, h: targets[0].wh } : { w: 1920, h: 1040 };

  // The name of whoever sits in spot `i`; just the number until windows have been arranged.
  const spotName = (i: number) => openWindows.length ? clients.find(c => c.hwnd === sorted[i])?.username : undefined;

  const arrange = () => {
    if (!openWindows.length) return toast.error("No Roblox windows are open.");
    invoke("rbx_sort_now").catch(e => toast.error(String(e)));
  };

  return (
    <div className="scroll" style={{ height: "100%", overflowY: "auto", padding: "14px 26px 32px" }}>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 14 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-0.5px" }}>{t("windows")}</h1>
          <p style={{ fontSize: 12, color: "var(--t2)", marginTop: 6 }}>
            {openWindows.length ? `${openWindows.length} Roblox ${openWindows.length === 1 ? "window" : "windows"} open` : "No Roblox windows open"}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <Segmented value={canvas ? "canvas" : "builtin"} onChange={v => update("AutoSortMode", v)} options={[["builtin", t("sort_mode_builtin")], ["canvas", t("sort_mode_canvas")]]} />
          <label style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 12.5, fontWeight: 800 }}>
            {t("auto_sort_roblox")}
            <ToggleSwitch value={s.AutoSortRoblox} onChange={v => update("AutoSortRoblox", v)} />
          </label>
          <button className="btn btn-primary" onClick={arrange}>Arrange now</button>
        </div>
      </div>

      {canvas ? (
        <RobloxCanvasEditor layout={s.RobloxLayout} onSaveLayout={slots => update("RobloxLayout", slots)}
          footer={
            <div className="settings-group dense">
              <Row title="Smaller windows">
                <ToggleSwitch value={s.FreeResizeRoblox} onChange={v => update("FreeResizeRoblox", v)} />
              </Row>
            </div>
          } />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "270px minmax(0, 760px) 300px", justifyContent: "space-between", gap: 18, alignItems: "start" }}>
          <section>
            <h2 style={{ fontSize: 11.5, fontWeight: 800, marginBottom: 8 }}>{t("auto_sort_style")}</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
              {STYLES.map(st => (
                <StyleThumb key={st} style={st} area={area} fw={s.AutoSortFixedW} fh={s.AutoSortFixedH} k={4}
                  active={s.AutoSortStyle === st} label={t("style_" + st.replace("-", "_"))} onPick={() => update("AutoSortStyle", st)} />
              ))}
            </div>
          </section>

          <section aria-label="Preview" style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: 11.5, fontWeight: 800, marginBottom: 8 }}>Preview</h2>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "center" }}>
              {targets.map(m => (
                <div key={m.name} style={{ flex: m.ww, minWidth: 0, maxWidth: `calc(max(320px, 100vh - 250px) * ${m.ww / m.wh})` }}>
                  <div style={{ position: "relative", width: "100%", aspectRatio: `${m.ww} / ${m.wh}`, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden" }}>
                    {cells.map(([x, y, w, h], i) => {
                      const inside = x + w / 2 >= m.wx && x + w / 2 < m.wx + m.ww && y + h / 2 >= m.wy && y + h / 2 < m.wy + m.wh;
                      return inside && (
                        <div key={i} style={{
                          position: "absolute", left: `${(x - m.wx) / m.ww * 100}%`, top: `${(y - m.wy) / m.wh * 100}%`,
                          width: `${w / m.ww * 100}%`, height: `${h / m.wh * 100}%`, boxSizing: "border-box", padding: 2,
                        }}>
                          <div style={{ width: "100%", height: "100%", borderRadius: 8, background: "var(--surface-2)", border: "1px solid var(--g25)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                            <span style={{ fontSize: 16, fontWeight: 800 }}>{i + 1}</span>
                            {spotName(i) && <span style={{ fontSize: 10.5, color: "var(--t2)", maxWidth: "90%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{spotName(i)}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 14, marginTop: 8 }}>
              <span className="row-desc">{openWindows.length ? "Where your open windows go." : "Sample preview."}</span>
              {!openWindows.length && <NumberBox value={sample} min={1} max={50} unit="windows" onCommit={setSample} />}
            </div>
          </section>

          <div className="settings-group dense">
            <Row title="Fill gap on close">
              <ToggleSwitch value={s.AutoSortRefit} onChange={v => update("AutoSortRefit", v)} />
            </Row>
            <Row title="Leave MAIN alone">
              <ToggleSwitch value={s.AutoSortSkipMain} onChange={v => update("AutoSortSkipMain", v)} />
            </Row>
            <Row title="MAIN account">
              <Select label="MAIN account" width={150} value={main == null ? "" : String(main)}
                onChange={v => updatePerf({ mainUserId: v ? Number(v) : null })}
                options={[["", "None"], ...accounts.map(a => [String(a.user_id), a.username] as [string, string])]} />
            </Row>
            <Row title="Smaller windows">
              <ToggleSwitch value={s.FreeResizeRoblox} onChange={v => update("FreeResizeRoblox", v)} />
            </Row>
            <Row title={t("auto_sort_corner")}>
              <Select label={t("auto_sort_corner")} width={130} value={s.AutoSortCorner} onChange={v => update("AutoSortCorner", v)}
                  options={["top-left", "top-right", "bottom-left", "bottom-right"].map(c => [c, t("corner_" + c.replace("-", "_"))] as [string, string])} />
            </Row>
            {monitors.length > 1 && (
                <Row title="Split between screens">
                  <ToggleSwitch value={s.AutoSortSpread} onChange={v => update("AutoSortSpread", v)} />
                </Row>
              )}
              {monitors.length > 1 && !s.AutoSortSpread && (
                <Row title={t("auto_sort_max_per")}>
                  <NumberBox value={s.AutoSortMaxPerMonitor} min={1} max={50} unit="" onCommit={v => update("AutoSortMaxPerMonitor", v)} />
                </Row>
              )}
            {s.AutoSortStyle.startsWith("compact") && (
              <Row title={t("auto_sort_fixed")}>
                <NumberBox value={s.AutoSortFixedW} min={80} max={4000} unit="×" onCommit={v => update("AutoSortFixedW", v)} />
                <NumberBox value={s.AutoSortFixedH} min={50} max={4000} unit="" onCommit={v => update("AutoSortFixedH", v)} />
              </Row>
            )}
            {monitors.length > 1 && (
              <div style={{ padding: "14px 0", borderTop: "1px solid var(--border)" }}>
                <div className="row-title" style={{ marginBottom: 8 }}>{t("auto_sort_monitors")}</div>
                <MonitorPicker value={s.AutoSortMonitors} onChange={v => update("AutoSortMonitors", v)} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

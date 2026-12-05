import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLanguage } from "../context/LanguageContext";
import { MonitorIcon } from "../components/Icons";
import { RobloxCanvasEditor, MonitorPicker, type Monitor, type Slot } from "../components/RobloxCanvasEditor";
import { SettingRow, ToggleSwitch, SelectInput } from "./Settings";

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
};

const CORNER_LABEL: Record<string, string> = {
  "top-left": "top left", "top-right": "top right", "bottom-left": "bottom left", "bottom-right": "bottom right",
};

const STYLES = ["auto", "grid", "mixed", "compact", "compact-center", "compact-column", "rows", "columns", "main-left", "main-top", "cascade"] as const;

/** Little drawing of a layout design on your real screen shape, computed by the same Rust code that does the sorting. */
function StyleThumb({ style, k, area, fw, fh, active, label, onPick }: {
  style: string; k: number; area: { w: number; h: number }; fw: number; fh: number; active: boolean; label: string; onPick: () => void;
}) {
  const [cells, setCells] = useState<number[][]>([]);
  useEffect(() => {
    invoke<number[][]>("rbx_style_preview", { style, w: area.w, h: area.h, k, fw, fh }).then(setCells).catch(() => {});
  }, [style, k, area.w, area.h, fw, fh]);
  return (
    <button onClick={onPick} style={{
      cursor: "pointer", padding: 6, borderRadius: 10, textAlign: "center",
      background: active ? "color-mix(in srgb, var(--accent) 14%, var(--g03))" : "var(--g03)",
      border: `1.5px solid ${active ? "var(--accent)" : "var(--g07)"}`, color: "var(--t1)",
    }}>
      <div style={{ position: "relative", height: 84, aspectRatio: `${area.w} / ${area.h}`, maxWidth: "100%", margin: "0 auto", background: "rgba(0,0,0,.3)", borderRadius: 4, overflow: "hidden" }}>
        {cells.map(([x, y, w, h], i) => (
          <div key={i} style={{
            position: "absolute", left: `${x / area.w * 100}%`, top: `${y / area.h * 100}%`, width: `${w / area.w * 100}%`, height: `${h / area.h * 100}%`,
            boxSizing: "border-box", border: "1px solid var(--accent)", borderRadius: 2,
            background: "color-mix(in srgb, var(--accent) 22%, transparent)", fontSize: 8, color: "var(--t2)", padding: 1,
          }}>{i + 1}</div>
        ))}
      </div>
      <div style={{ fontSize: 10.5, fontWeight: 600, marginTop: 5 }}>{label}</div>
    </button>
  );
}

export default function WindowsPage() {
  const { t } = useLanguage();
  const [s, setS] = useState<typeof DEFAULTS | null>(null);
  const full = useRef<any>({});          // the whole settings file; we only change our keys
  const timer = useRef<number | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const [previewCount, setPreviewCount] = useState<number | null>(null); // null = number of open windows
  const [openCount, setOpenCount] = useState(0);
  const [monitorList, setMonitorList] = useState<Monitor[]>([]);
  const [previewCells, setPreviewCells] = useState<Slot[]>([]);

  useEffect(() => {
    invoke<any>("get_settings").then(data => {
      full.current = data ?? {};
      setS({ ...DEFAULTS, ...pick(data) });
    }).catch(() => setS({ ...DEFAULTS }));
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, []);

  const update = useCallback((key: keyof typeof DEFAULTS, value: any) => {
    setS(prev => (prev ? { ...prev, [key]: value } : prev));
    full.current = { ...full.current, [key]: value };
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      try {
        // Send the whole file so other settings (run on startup, etc.) are never reset.
        await invoke("save_settings", { settings: full.current });
        setSaved(true);
        window.setTimeout(() => setSaved(false), 1500);
      } catch { /* silent */ }
    }, 500);
  }, []);

  useEffect(() => {
    const load = () => invoke<{ windows: unknown[]; monitors: Monitor[] }>("get_roblox_windows").then(r => { setOpenCount(r.windows.length); setMonitorList(r.monitors ?? []); }).catch(() => {});
    load();
    const id = setInterval(load, 1500);
    return () => clearInterval(id);
  }, []);

  const previewKey = s ? [s.AutoSortStyle, s.AutoSortCorner, s.AutoSortMonitors.join("|"), s.AutoSortMaxPerMonitor, s.AutoSortFixedW, s.AutoSortFixedH, previewCount ?? (openCount || s.AutoSortMaxPerMonitor)].join("#") : "";
  useEffect(() => {
    if (!s) return;
    invoke<number[][]>("rbx_tile_preview", {
      style: s.AutoSortStyle, corner: s.AutoSortCorner, monitors: s.AutoSortMonitors,
      n: previewCount ?? (openCount || s.AutoSortMaxPerMonitor), cap: s.AutoSortMaxPerMonitor, fw: s.AutoSortFixedW, fh: s.AutoSortFixedH,
    }).then(r => setPreviewCells(r.map(([x, y, w, h]) => ({ x, y, w, h })))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  if (!s) return null;

  const canvasMode = s.AutoSortMode === "canvas";
  const sorting = s.AutoSortRoblox;

  // What built-in auto sort will do, drawn on the canvas (read only). Computed by the app itself.
  const computePreview = (): Slot[] => previewCells;

  const monNote = s.AutoSortMonitors.length > 1 ? "the ticked monitors" : "the ticked monitor";
  const previewNote = !sorting ? (
    <>Auto-sort is <b>off</b>, so Reiya won't move your Roblox windows.</>
  ) : (
    <>
      <b>Built-in auto sort is on.</b> Every open Roblox window is resized to tile {monNote} using the <b>{t("style_" + s.AutoSortStyle.replace("-", "_"))}</b> design, starting from the <b>{CORNER_LABEL[s.AutoSortCorner] ?? s.AutoSortCorner}</b> corner,
      so they always all fit, however many you open. When a screen has {s.AutoSortMaxPerMonitor} windows, the next ticked screen is used. This preview is read only
      (it shows your open windows, or {s.AutoSortMaxPerMonitor} sample windows when none are open). Pick <b>Canvas sort</b> above to design the layout yourself.
    </>
  );

  // Screen shape the design thumbnails are drawn for: the first ticked monitor, or the primary one.
  const thumbMon = monitorList.find(m => s.AutoSortMonitors.includes(m.name)) ?? monitorList.find(m => m.primary) ?? monitorList[0];
  const thumbArea = thumbMon ? { w: thumbMon.ww, h: thumbMon.wh } : { w: 1920, h: 1040 };

  const numStyle: React.CSSProperties = {
    width: 70, height: 30, padding: "0 8px", borderRadius: 8, outline: "none", fontSize: 12, textAlign: "right",
    background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)",
  };

  const card: React.CSSProperties = {
    background: "var(--g01)", border: "1px solid var(--glass-line-strong)", borderRadius: 14, overflow: "hidden",
  };

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--bg)" }}>
      <div style={{ padding: "22px 28px 14px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 10, background: "#FB923C14", border: "1px solid #FB923C28",
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <MonitorIcon size={17} color="#FB923C" />
          </div>
          <div>
            <div style={{ fontSize: 17, fontWeight: 900, color: "var(--t1)", letterSpacing: "-0.3px" }}>{t("windows")}</div>
            <div style={{ fontSize: 11, color: "var(--t3)", marginTop: 2 }}>{t("windows_page_desc")}</div>
          </div>
        </div>
        <div style={{ fontSize: 11, color: "var(--accent)", opacity: saved ? 1 : 0, transition: "opacity .2s" }}>Saved</div>
      </div>

      <div className="scroll" style={{ flex: 1, padding: "0 28px 24px" }}>
        <div style={{ display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap", maxWidth: 1500 }}>
          {/* Left: the canvas */}
          <div style={{ ...card, flex: "1 1 560px", minWidth: 0 }}>
            <div style={{ padding: "12px 18px", borderBottom: "1px solid var(--glass-line)", display: "flex", alignItems: "center", gap: 9 }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: "var(--t1)", letterSpacing: "0.04em" }}>{t("roblox_canvas")}</span>
              <span style={{
                fontSize: 10, padding: "2px 8px", borderRadius: 99, border: "1px solid var(--glass-line-strong)",
                color: sorting && canvasMode ? "var(--accent)" : "var(--t3)",
              }}>
                {sorting && canvasMode ? t("canvas_editing") : t("canvas_preview_only")}
              </span>
            </div>
            <div style={{ padding: 18 }}>
              <RobloxCanvasEditor
                layout={s.RobloxLayout}
                onSaveLayout={slots => update("RobloxLayout", slots)}
                readOnly={!(sorting && canvasMode)}
                computePreview={computePreview}
                previewNote={previewNote}
                preferredMonitor={canvasMode ? undefined : s.AutoSortMonitors[0]}
              />
            </div>
          </div>

          {/* Right: configuration */}
          <div style={{ ...card, flex: "0 0 380px", maxWidth: "100%" }}>
            <div style={{ padding: "4px 18px" }}>
              <SettingRow label={t("free_resize_roblox")} desc={t("free_resize_roblox_desc")}>
                <ToggleSwitch value={s.FreeResizeRoblox} onChange={v => update("FreeResizeRoblox", v)} />
              </SettingRow>
              <SettingRow label={t("auto_sort_roblox")} desc={t("auto_sort_roblox_desc")}>
                <ToggleSwitch value={s.AutoSortRoblox} onChange={v => update("AutoSortRoblox", v)} />
              </SettingRow>
              {sorting && (
                <SettingRow label={t("auto_sort_mode")} desc={t("auto_sort_mode_desc")}>
                  <SelectInput value={s.AutoSortMode} onChange={v => update("AutoSortMode", v)} options={[
                    { value: "builtin", label: t("sort_mode_builtin") }, { value: "canvas", label: t("sort_mode_canvas") },
                  ]} />
                </SettingRow>
              )}
              {sorting && !canvasMode && (<>
                <div style={{ padding: "11px 0", borderBottom: "1px solid var(--glass-line-2)" }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--t1)", lineHeight: 1.3 }}>{t("auto_sort_monitors")}</div>
                  <div style={{ fontSize: 10, color: "var(--t3)", margin: "2px 0 8px", lineHeight: 1.4 }}>{t("auto_sort_monitors_desc")}</div>
                  <MonitorPicker align="start" value={s.AutoSortMonitors} onChange={v => update("AutoSortMonitors", v)} />
                </div>
                <div style={{ padding: "11px 0", borderBottom: "1px solid var(--glass-line-2)" }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--t1)", lineHeight: 1.3 }}>{t("auto_sort_style")}</div>
                  <div style={{ fontSize: 10, color: "var(--t3)", margin: "2px 0 8px", lineHeight: 1.4 }}>{t("auto_sort_style_desc")}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
                    {STYLES.map(st => (
                      <StyleThumb key={st} style={st} area={thumbArea} fw={s.AutoSortFixedW} fh={s.AutoSortFixedH} k={Math.max(2, Math.min(s.AutoSortMaxPerMonitor, 9))} active={s.AutoSortStyle === st}
                        label={t("style_" + st.replace("-", "_"))} onPick={() => update("AutoSortStyle", st)} />
                    ))}
                  </div>
                </div>
                {s.AutoSortStyle.startsWith("compact") && (
                  <SettingRow label={t("auto_sort_fixed")} desc={t("auto_sort_fixed_desc")}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--t2)", fontSize: 12 }}>
                      <input type="number" min={80} max={4000} value={s.AutoSortFixedW} style={numStyle}
                        onChange={e => update("AutoSortFixedW", Math.max(80, Math.min(4000, Number(e.target.value) || 80)))} />
                      ×
                      <input type="number" min={50} max={4000} value={s.AutoSortFixedH} style={numStyle}
                        onChange={e => update("AutoSortFixedH", Math.max(50, Math.min(4000, Number(e.target.value) || 50)))} />
                    </span>
                  </SettingRow>
                )}
                <SettingRow label={t("auto_sort_corner")} desc={t("auto_sort_corner_desc")}>
                  <SelectInput value={s.AutoSortCorner} onChange={v => update("AutoSortCorner", v)} options={[
                    { value: "top-left", label: t("corner_top_left") }, { value: "top-right", label: t("corner_top_right") },
                    { value: "bottom-left", label: t("corner_bottom_left") }, { value: "bottom-right", label: t("corner_bottom_right") },
                  ]} />
                </SettingRow>
                <SettingRow label={t("auto_sort_max_per")} desc={t("auto_sort_max_per_desc")}>
                  <input type="number" min={1} max={50} value={s.AutoSortMaxPerMonitor} style={numStyle}
                    onChange={e => update("AutoSortMaxPerMonitor", Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
                </SettingRow>
                <SettingRow label={t("auto_sort_preview_count")} desc={t("auto_sort_preview_count_desc")}>
                  <input type="number" min={1} max={50} value={previewCount ?? ""} placeholder="auto" style={numStyle}
                    onChange={e => setPreviewCount(e.target.value === "" ? null : Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
                </SettingRow>
              </>)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function pick(data: any) {
  const out: any = {};
  if (!data) return out;
  for (const k of Object.keys(DEFAULTS)) if (data[k] !== undefined) out[k] = data[k];
  return out;
}

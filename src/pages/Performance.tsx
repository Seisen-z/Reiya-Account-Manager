import { useLanguage } from "../context/LanguageContext";
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useNavigate } from "react-router-dom";
import {
  LuCpu, LuEye, LuGauge, LuMinimize2, LuPin, LuSlidersHorizontal,
  LuVolume2, LuVolumeX, LuX, LuZap,
} from "react-icons/lu";
import { idle, matches, PRESETS, room, usePerformance, useStatus, type Client, type Perf, type PcInfo } from "../lib/performance";
import { recordRamFreedMb } from "../lib/recap";
import { ToggleSwitch } from "../components/SettingControls";
import { NumberBox, Row, Segmented, Select } from "../components/Rows";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmDialog";

const SECTIONS = [
  { id: "perf-presets", label: "ui_profiles", Icon: LuGauge },
  { id: "perf-fine", label: "ui_graphics_and_windows", Icon: LuSlidersHorizontal },
  { id: "perf-cpu", label: "ui_resources", Icon: LuCpu },
];

/** A switch that, when on, shows the number it works with. */
function Limit({ value, fallback, min, max, unit, onChange }: { value: number; fallback: number; min: number; max: number; unit: string; onChange: (v: number) => void }) {
  return (
    <>
      {value > 0 && <NumberBox value={value} min={min} max={max} unit={unit} onCommit={onChange} />}
      <ToggleSwitch value={value > 0} onChange={on => onChange(on ? fallback : 0)} />
    </>
  );
}

export default function Performance() {
  const { t } = useLanguage();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const navigate = useNavigate();
  const [perf, update] = usePerformance(toast.error);
  const status = useStatus();
  const [pc, setPc] = useState<PcInfo | null>(null);
  const [accounts, setAccounts] = useState<{ user_id: number; username: string }[]>([]);
  const [planned, setPlanned] = useState(() => Number(localStorage.getItem("reiya_planned_clients")) || 2);
  const [measured, setMeasured] = useState("");
  const [active, setActive] = useState(SECTIONS[0].id);
  const [trimming, setTrimming] = useState(false);
  const [altsMuted, setAltsMuted] = useState(false);
  const [muting, setMuting] = useState(false);

  const measurePc = useCallback(() => invoke<PcInfo>("performance_pc").then(info => { setPc(info); return info; }), []);
  useEffect(() => {
    measurePc().catch(() => {});
    invoke<{ user_id: number; username: string }[]>("get_accounts").then(setAccounts).catch(() => {});
  }, [measurePc]);

  if (!perf) return null;

  const rooms = pc ? PRESETS.map(p => room(idle(pc), p.perClient)) : null;
  const now = pc ? PRESETS.map(p => room(pc, p.perClient)) : null;
  const crowded = !!rooms && !!now && now.some((n, i) => n < rooms[i]);
  // rooms follows PRESETS: most accounts first, untouched Roblox last. Each profile covers the
  // counts the nicer-looking one below it cannot.
  const bands = rooms ? [2, 1, 0]
    .map(i => ({ preset: PRESETS[i], from: (i === 2 ? 0 : rooms[i + 1]) + 1, to: rooms[i] }))
    .filter(band => band.to >= band.from) : [];
  const most = rooms?.[0] ?? 0;
  const best = bands.find(band => planned <= band.to)?.preset;
  const rating = most >= 15 ? t("ui_strong_pc") : most >= 7 ? t("ui_good_pc") : most >= 3 ? t("ui_modest_pc") : t("ui_your_pc_is_stretched_right_now");
  const current = PRESETS.find(p => matches(perf, p));

  const apply = async (preset: (typeof PRESETS)[number]) => {
    const ok = await confirmDialog({
      title: t("ui_switch_to").replace("{1}", String(t(preset.name))),
      message: (
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          {preset.facts.map(f => <li key={f}>{t(f)}</li>)}
          <li>{t("ui_frame_rate_and_graphics_apply_the")}</li>
        </ul>
      ),
      confirmLabel: t("ui_switch"),
    });
    if (ok) update(preset.values);
  };

  const measure = async () => {
    const clients = status?.clients ?? [];
    if (!clients.length) {
      setMeasured(t("ui_launch_an_account_and_join_a"));
      return;
    }
    const info = await measurePc();
    const mb = clients.reduce((s, c) => s + c.commitMb, 0) / clients.length;
    const cores = Math.max(0.05, clients.reduce((s, c) => s + c.cpu, 0) / clients.length / 100 * info.cores);
    const fits = room(info, [mb, cores]);
    setMeasured(t("ui_each_account_uses_about_mb_and").replace("{1}", String(Math.round(mb))).replace("{2}", String(cores.toFixed(2))).replace("{3}", String(fits)));
  };

  const jump = (id: string) => {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const set = <K extends keyof Perf>(key: K) => (value: Perf[K]) => update({ [key]: value });

  const handleTrimNow = async () => {
    if (trimming) return;
    setTrimming(true);
    try {
      const res = await invoke<{ count: number; freedMb: number }>("performance_trim_now");
      if (res.freedMb > 0) recordRamFreedMb(res.freedMb);
      if (res.count === 0) toast.info(t("ui_no_roblox_windows_are_open"));
      else toast.success(t("perf_trimmed_msg").replace("{1}", String(res.freedMb)).replace("{2}", String(res.count)));
    } catch (e) {
      toast.error(String(e));
    } finally {
      setTrimming(false);
    }
  };

  const handleToggleMuteAlts = async () => {
    if (muting) return;
    setMuting(true);
    const next = !altsMuted;
    try {
      const count = await invoke<number>("performance_mute_alts", { muted: next });
      setAltsMuted(next);
      if (count === 0) toast.info(t("perf_mute_none"));
      else toast.success(t(next ? "perf_alts_muted" : "perf_alts_unmuted").replace("{1}", String(count)));
    } catch (e) {
      toast.error(String(e));
    } finally {
      setMuting(false);
    }
  };

  const windowAction = (hwnd: number, action: "show" | "minimize" | "topmost_on" | "topmost_off" | "borderless_on" | "borderless_off" | "trim") =>
    invoke("performance_window", { hwnd, action }).catch(e => toast.error(String(e)));

  const closeClient = async (c: Client) => {
    if (await confirmDialog({ title: t("np_close_title").replace("{name}", c.username ?? "Roblox"), confirmLabel: t("close_btn"), danger: true })) {
      invoke("kill_session", { pid: c.pid }).catch(e => toast.error(String(e)));
    }
  };

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label={t("ui_performance_sections")}>
        {SECTIONS.map(({ id, label, Icon }) => (
          <button key={id} className={`settings-nav-item ${active === id ? "active" : ""}`} onClick={() => jump(id)}>
            <Icon size={14} aria-hidden /> {t(label)}
          </button>
        ))}
      </nav>

      <div className="settings-body scroll" style={{ flex: 1, overflowY: "auto" }}>
        <div className="settings-head" id="perf-presets">
          <div>
            <h1>{t("performance")}</h1>
            <p>{t("ui_choose_a_profile_for_the_way")}</p>
          </div>
          <span className="row-desc">{current ? t(current.name) : t("ui_custom_setup")}</span>
        </div>

        {status && (
          <div className="settings-group" style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, alignItems: "center" }}>
              {(() => {
                const clients = status.clients;
                const rbxRamMb = clients.reduce((sum, c) => sum + c.memoryMb, 0);
                const rbxCpu = clients.reduce((sum, c) => sum + c.cpu, 0);
                const cpuPct = Math.min(100, Math.max(0, Math.round(status.cpu)));
                const ramPct = Math.min(100, Math.max(0, Math.round(status.memoryPercent)));
                const tone = (pct: number) => pct >= 85 ? "var(--red)" : pct >= 65 ? "var(--amber)" : "var(--green)";
                const meter = (label: string, val: string, pct: number) => (
                  <div key={label} style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontWeight: 700 }}>
                      <span style={{ color: "var(--t2)" }}>{label}</span>
                      <span style={{ color: "var(--t1)", fontVariantNumeric: "tabular-nums" }}>{val}</span>
                    </div>
                    <div style={{ height: 5, borderRadius: 99, background: "var(--surface-3)", overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${pct}%`, borderRadius: 99, background: tone(pct), transition: "width .35s ease" }} />
                    </div>
                  </div>
                );
                return (
                  <>
                    {meter("PC CPU", `${cpuPct}%`, cpuPct)}
                    {meter("PC RAM", `${ramPct}%`, ramPct)}
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--t2)" }}>{t("perf_live_roblox")}</div>
                      <div style={{ fontSize: 12.5, fontWeight: 800, color: "var(--t1)", fontVariantNumeric: "tabular-nums" }}>
                        {clients.length > 0
                          ? `${clients.length} · ${rbxRamMb >= 1024 ? `${(rbxRamMb / 1024).toFixed(1)} GB` : `${Math.round(rbxRamMb)} MB`} · ${Math.round(rbxCpu)}% CPU`
                          : t("perf_live_none")}
                      </div>
                    </div>
                    {clients.length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                        <button className="btn btn-ghost" style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 10px", fontSize: 11.5 }}
                          disabled={trimming} onClick={handleTrimNow}>
                          <LuZap size={12} /> {trimming ? t("perf_trimming") : t("perf_trim_now")}
                        </button>
                        <button className={`btn ${altsMuted ? "btn-primary" : "btn-ghost"}`} style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 10px", fontSize: 11.5 }}
                          disabled={muting} onClick={handleToggleMuteAlts}>
                          {altsMuted ? <LuVolumeX size={12} /> : <LuVolume2 size={12} />}
                          {t(altsMuted ? "perf_unmute_alts" : "perf_mute_alts")}
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {status.clients.length > 0 && (
              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: "var(--t2)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                  {t("perf_running_clients")} · {status.clients.length}
                </div>
                {status.clients.map(c => (
                  <div key={c.pid} style={{
                    display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
                    padding: "6px 8px", borderRadius: 8, background: "var(--surface-2)",
                  }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 160px", minWidth: 0 }}>
                      {c.avatarUrl && <img src={c.avatarUrl} alt="" width={24} height={24} style={{ borderRadius: 6, flexShrink: 0 }} />}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 800, color: "var(--t1)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {c.username ?? `Roblox ${c.pid}`}
                          {c.main && <span style={{ marginLeft: 6, fontSize: 10, padding: "1px 6px", borderRadius: 99, background: "var(--accent)", color: "var(--accent-text)" }}>MAIN</span>}
                          {c.cpuCap != null && <span style={{ marginLeft: 6, fontSize: 10, padding: "1px 6px", borderRadius: 99, background: "var(--surface-3)", color: "var(--t2)" }}>{c.cpuCap}% CPU</span>}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--t2)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {c.gameName ?? "Roblox"}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 12, fontSize: 11.5, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "var(--t2)" }}>
                      <span>CPU <b style={{ color: "var(--t1)" }}>{c.cpu.toFixed(1)}%</b></span>
                      <span>RAM <b style={{ color: "var(--t1)" }}>{c.memoryMb} MB</b></span>
                    </div>
                    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <button className="btn btn-ghost" style={{ padding: "5px 7px" }} title={t("np_focus")} aria-label={t("np_focus")} onClick={() => windowAction(c.hwnd, "show")}><LuEye size={12} /></button>
                      <button className="btn btn-ghost" style={{ padding: "5px 7px" }} title={t("np_hide")} aria-label={t("np_hide")} onClick={() => windowAction(c.hwnd, "minimize")}><LuMinimize2 size={12} /></button>
                      <button className={`btn ${c.topmost ? "btn-primary" : "btn-ghost"}`} style={{ padding: "5px 7px" }} title={t(c.topmost ? "np_unpin_top" : "np_pin_top")} aria-label={t(c.topmost ? "np_unpin_top" : "np_pin_top")} onClick={() => windowAction(c.hwnd, c.topmost ? "topmost_off" : "topmost_on")}><LuPin size={12} /></button>
                      <button className="btn btn-ghost" style={{ padding: "5px 7px" }} title={t("perf_trim_one")} aria-label={t("perf_trim_one")} onClick={() => { windowAction(c.hwnd, "trim"); toast.info(t("perf_trimmed_one").replace("{1}", c.username ?? `Roblox ${c.pid}`)); }}><LuZap size={12} /></button>
                      <button className="btn btn-ghost" style={{ padding: "5px 7px" }} title={t("np_close")} aria-label={t("np_close")} onClick={() => void closeClient(c)}><LuX size={12} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {pc && (
          <div className="settings-group" style={{ padding: "14px 18px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 800 }}>{rating}{most > 0 && ` · ${t("ui_about_accounts_at_most").replace("{1}", String(most))}`}</div>
                <div className="row-desc">{t("ui_threads_gb_ram").replace("{1}", String(pc.cores)).replace("{2}", String((pc.ramMb / 1024).toFixed(1)))} · {pc.cpu}{pc.gpu && ` · ${pc.gpu}`}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="row-desc" style={{ marginTop: 0 }}>{t("ui_i_want")}</span>
                <NumberBox value={planned} min={1} max={100} unit={t("accounts")} onCommit={v => { setPlanned(v); localStorage.setItem("reiya_planned_clients", String(v)); }} />
                {best && best !== current && <button className="btn btn-primary" onClick={() => apply(best)}>{t("ui_use").replace("{1}", String(t(best.name)))}</button>}
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              {bands.map(({ preset, from, to }) => (
                <div key={preset.id} style={{ flex: "1 1 150px", padding: "9px 12px", borderRadius: 10, background: best === preset ? "var(--accent)" : "var(--surface-2)", color: best === preset ? "var(--accent-text)" : "var(--t1)" }}>
                  <div style={{ fontSize: 11.5, fontWeight: 700, opacity: 0.75 }}>{t("ui_accounts").replace("{1}", String(from === to ? from : `${from}–${to}`))}</div>
                  <div style={{ fontSize: 13.5, fontWeight: 800 }}>{t(preset.name)}</div>
                </div>
              ))}
            </div>

            {crowded && now && pc && (
              <div className="row-desc" style={{ marginTop: 10 }}>
                {t("ui_other_programs_use_gb_right_now").replace("{1}", String((pc.otherMemoryMb / 1024).toFixed(1))).replace("{2}", String([2, 1, 0].map(i => `${t(PRESETS[i].name)} ${now[i]}`).join(", ")))}
              </div>
            )}
            {!best && <div className="row-desc" style={{ marginTop: 10 }}>{t("ui_this_pc_cant_comfortably_run_accounts").replace("{1}", String(planned))}</div>}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
              <span className="row-desc" style={{ marginTop: 0 }}>{measured || t("ui_estimated_for_your_hardware_with_little")}</span>
              <button className="btn btn-ghost" onClick={() => measure().catch(e => toast.error(String(e)))}>{t("ui_check_usage")}</button>
            </div>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
          {PRESETS.map((preset, i) => (
            <button key={preset.id} className="settings-group" onClick={() => apply(preset)} aria-pressed={current === preset}
              style={{ padding: 16, textAlign: "start", cursor: "pointer", color: "var(--t1)", font: "inherit", borderColor: current === preset ? "var(--accent)" : undefined, display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span className="row-title">{t(preset.name)}</span>
                <span className={`row-radio ${current === preset ? "on" : ""}`} />
              </span>
              {best === preset && <span style={{ alignSelf: "flex-start", fontSize: 10.5, fontWeight: 800, padding: "2px 8px", borderRadius: 99, background: "var(--surface-3)" }}>{t("ui_best_for_you")}</span>}
              <span className="row-desc">{t(preset.blurb)}</span>
              <span className="row-title">{rooms ? t("ui_runs_about_accounts").replace("{1}", String(rooms[i])) : t("ui_reading_your_hardware")}</span>
              <span className="row-desc" style={{ lineHeight: 1.7 }}>
                {preset.facts.slice(0, 3).map(f => <span key={f} style={{ display: "block" }}>{t(f)}</span>)}
                {preset.facts.length > 3 && `+${preset.facts.length - 3}`}
              </span>
            </button>
          ))}
        </div>


        <section id="perf-fine">
          <h2>{t("ui_graphics_and_windows")}</h2>
          <div className="settings-group">
            <Row title={t("ui_frame_rate_limit")} desc={t("ui_fewer_frames_means_less_work_for")}>
              <Limit value={perf.fpsCap} fallback={30} min={5} max={360} unit="FPS" onChange={set("fpsCap")} />
            </Row>
            <Row title={t("ui_minimum_graphics")} desc={t("ui_drops_the_roblox_quality_slider_to")}>
              <ToggleSwitch value={perf.lowGraphics} onChange={set("lowGraphics")} />
            </Row>
            <Row title={t("ui_extra_graphics_tweaks")} desc={t("ui_flags_save_memory")}>
              <ToggleSwitch value={perf.lighterRendering} onChange={set("lighterRendering")} />
            </Row>
            {perf.lighterRendering && (
              <div style={{ paddingLeft: 18, borderTop: "1px solid var(--border)" }}>
                <Row title={t("ui_edge_smoothing")} desc={t("ui_turning_it_down_is_faster_but")}>
                  <Select label={t("ui_edge_smoothing")} value={perf.msaa} onChange={set("msaa")} options={[["default", "Roblox default"], ["x1", "x1"], ["x2", "x2"], ["x4", "x4"]]} />
                </Row>
                <Row title={t("ui_texture_detail")} desc={t("ui_less_detail_needs_less_graphics_memory")}>
                  <Select label={t("ui_texture_detail")} value={perf.texture} onChange={set("texture")} options={[["default", "Roblox default"], ["lowest", t("ui_lowest")], ["low", t("ui_low")], ["medium", t("ui_medium")], ["high", t("ui_high")]]} />
                </Row>
                <Row title={t("ui_graphics_engine")} desc={t("ui_only_change_this_if_the_game")}>
                  <Select label={t("ui_graphics_engine")} value={perf.renderMode} onChange={set("renderMode")} options={[["default", "Roblox default"], ["d3d11", "Direct3D 11"], ["vulkan", "Vulkan"], ["opengl", "OpenGL"]]} />
                </Row>
                <Row title={t("ui_plain_sky")} desc={t("ui_a_flat_gray_sky_instead_of")}><ToggleSwitch value={perf.graySky} onChange={set("graySky")} /></Row>
                <Row title={t("ui_hide_grass")} desc={t("ui_terrain_grass_is_not_drawn")}><ToggleSwitch value={perf.noGrass} onChange={set("noGrass")} /></Row>
                <Row title={t("ui_force_minimum_detail")} desc={t("ui_pins_the_hidden_roblox_quality_level")}><ToggleSwitch value={perf.lowestQuality} onChange={set("lowestQuality")} /></Row>
                <Row title={t("ui_freeze_lighting")} desc={t("ui_lighting_stops_updating_and_may_look")}><ToggleSwitch value={perf.pauseLighting} onChange={set("pauseLighting")} /></Row>
              </div>
            )}
            <Row title={t("ui_your_own_fastflags")} desc={t("ui_added_to_roblox_every_time_you")}>
              <button className="btn btn-ghost" onClick={() => navigate("/bootstrapper")}>{t("launch_fix_install")}</button>
            </Row>
            <Row title={t("ui_hide_alts_after_opening")} desc={t("ui_every_account_except_your_main_minimizes")}>
              <ToggleSwitch value={perf.minimizeOnLaunch} onChange={set("minimizeOnLaunch")} />
            </Row>
            <Row title={t("ui_open_in_small_windows")} desc={t("ui_turn_off_auto_sort_on_the")}>
              {perf.tinyOnLaunch && (
                <>
                  <NumberBox value={perf.tinyWidth} min={120} max={1280} unit="×" onCommit={set("tinyWidth")} />
                  <NumberBox value={perf.tinyHeight} min={90} max={720} unit="px" onCommit={set("tinyHeight")} />
                </>
              )}
              <ToggleSwitch value={perf.tinyOnLaunch} onChange={set("tinyOnLaunch")} />
            </Row>
          </div>
        </section>

        <section id="perf-cpu">
          <h2>{t("ui_resources")}</h2>
          <div className="settings-group">
            <Row title={t("np_auto_balance")} desc={<>{t("ui_when_your_processor_is_busy_alts")}{status?.tunerNote && <><br />{status.tunerNote}</>}</>}>
              <Segmented value={perf.tuner} onChange={set("tuner")} options={[["off", t("ui_off")], ["watch", t("ui_preview")], ["auto", t("ui_on")]]} />
            </Row>
            <Row title={t("ui_main_account")} desc={t("ui_your_priority_account_nothing_here_slows")}>
              <Select label={t("ui_main_account")} value={perf.mainUserId == null ? "" : String(perf.mainUserId)}
                onChange={v => update({ mainUserId: v ? Number(v) : null })}
                options={[["", t("ui_none")], ...accounts.map(a => [String(a.user_id), a.username] as [string, string])]} />
            </Row>
            {perf.tuner !== "off" && (
              <Row title={t("ui_when_to_step_in")} desc={t("ui_once_cpu_use_passes_65_80")}>
                <Segmented value={perf.aim} onChange={set("aim")} options={[["strict", t("ui_early")], ["balanced", t("ui_normal")], ["relaxed", t("ui_late")]]} />
              </Row>
            )}
            <Row title={t("ui_limit_background_accounts")} desc={t("ui_applies_to_any_account_you_are")}>
              {perf.adaptive && (
                <>
                  <NumberBox value={perf.backgroundCpuCap} min={5} max={100} unit={t("ui_cpu")} onCommit={set("backgroundCpuCap")} />
                  <button type="button" className={`btn ${perf.backgroundEco ? "btn-primary" : "btn-ghost"}`} aria-pressed={perf.backgroundEco}
                    onClick={() => update({ backgroundEco: !perf.backgroundEco })}>{t("np_low_priority")}</button>
                </>
              )}
              <ToggleSwitch value={perf.adaptive} onChange={set("adaptive")} />
            </Row>
            <Row title={t("ui_share_the_limit")} desc={t("ui_the_more_alts_you_run_the")}><ToggleSwitch value={perf.fairCap} onChange={set("fairCap")} /></Row>
            <Row title={t("ui_smoother_joins")} desc={t("ui_eases_off_the_others_while_an")}><ToggleSwitch value={perf.loadShield} onChange={set("loadShield")} /></Row>
            <Row title={t("ui_separate_cpu_cores")} desc={t("ui_each_account_gets_its_own_cores")}><ToggleSwitch value={perf.spreadCores} onChange={set("spreadCores")} /></Row>
            <Row title={t("ui_free_up_memory")} desc={t("ui_moves_unused_alt_memory_out_of")}>
              <Limit value={perf.trimEveryMin} fallback={30} min={1} max={240} unit="min" onChange={set("trimEveryMin")} />
            </Row>
            <Row title={t("ui_slow_down_memory_hogs")} desc={t("ui_holds_an_account_to_10_cpu")}>
              <Limit value={perf.throttleAboveMb} fallback={2000} min={500} max={16000} unit="MB" onChange={set("throttleAboveMb")} />
            </Row>
            <Row title={t("ui_relaunch_memory_hogs")} desc={t("ui_reopens_an_account_over_this_size")}>
              <Limit value={perf.restartAboveMb} fallback={3000} min={800} max={32000} unit="MB" onChange={set("restartAboveMb")} />
            </Row>
            <Row title={t("ui_protect_pc_memory")} desc={t("ui_if_ram_gets_this_full_your")}>
              <Limit value={perf.closeNewestPercent} fallback={90} min={50} max={99} unit="%" onChange={set("closeNewestPercent")} />
            </Row>
            <Row title={t("np_stay_connected")} desc={t("ui_nudges_each_camera_now_and_then")}>
              {perf.antiAfk && <NumberBox value={perf.antiAfkMin} min={1} max={19} unit="min" onCommit={set("antiAfkMin")} />}
              <ToggleSwitch value={perf.antiAfk} onChange={set("antiAfk")} />
            </Row>
            <Row title={t("perf_auto_mute_title")} desc={t("perf_auto_mute_desc")}>
              <ToggleSwitch value={perf.autoMuteAlts} onChange={set("autoMuteAlts")} />
            </Row>
            <Row
              title={t("perf_hotkeys_title")}
              desc={
                <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 2 }}>
                  <span>{t("perf_hotkeys_desc")}</span>
                  <kbd className="topbar-kbd">Ctrl+Shift+F9</kbd><span>{t("ui_arrange_now")}</span>
                  <kbd className="topbar-kbd">Ctrl+Shift+F10</kbd><span>{t("perf_mute_alts")}</span>
                  <kbd className="topbar-kbd">Ctrl+Shift+F11</kbd><span>{t("perf_trim_now")}</span>
                </span>
              }
            >
              <ToggleSwitch value={perf.globalHotkeys} onChange={set("globalHotkeys")} />
            </Row>
          </div>
        </section>
      </div>
    </div>
  );
}

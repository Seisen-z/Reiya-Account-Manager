import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useNavigate } from "react-router-dom";
import { LuCpu, LuGauge, LuSlidersHorizontal } from "react-icons/lu";
import { idle, matches, PRESETS, room, usePerformance, useStatus, type Perf, type PcInfo } from "../lib/performance";
import { ToggleSwitch } from "./Settings";
import { NumberBox, Row, Segmented, Select } from "../components/Rows";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmDialog";

const SECTIONS = [
  { id: "perf-presets", label: "Profiles", Icon: LuGauge },
  { id: "perf-fine", label: "Graphics and windows", Icon: LuSlidersHorizontal },
  { id: "perf-cpu", label: "Resources", Icon: LuCpu },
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
  const rating = most >= 15 ? "Strong PC" : most >= 7 ? "Good PC" : most >= 3 ? "Modest PC" : "Your PC is stretched right now";
  const current = PRESETS.find(p => matches(perf, p));

  const apply = async (preset: (typeof PRESETS)[number]) => {
    const ok = await confirmDialog({
      title: `Switch to ${preset.name}?`,
      message: (
        <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
          {preset.facts.map(f => <li key={f}>{f}</li>)}
          <li>Frame rate and graphics apply the next time you launch</li>
        </ul>
      ),
      confirmLabel: "Switch",
    });
    if (ok) update(preset.values);
  };

  const measure = async () => {
    const clients = status?.clients ?? [];
    if (!clients.length) {
      setMeasured("Launch an account and join a game first.");
      return;
    }
    const info = await measurePc();
    const mb = clients.reduce((s, c) => s + c.commitMb, 0) / clients.length;
    const cores = Math.max(0.05, clients.reduce((s, c) => s + c.cpu, 0) / clients.length / 100 * info.cores);
    const fits = room(info, [mb, cores]);
    setMeasured(`Each account is using about ${Math.round(mb)} MB and ${cores.toFixed(2)} CPU cores, so about ${fits} will run${fits >= planned ? "." : `, fewer than the ${planned} you want.`}`);
  };

  const jump = (id: string) => {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const set = <K extends keyof Perf>(key: K) => (value: Perf[K]) => update({ [key]: value });

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Performance sections">
        {SECTIONS.map(({ id, label, Icon }) => (
          <button key={id} className={`settings-nav-item ${active === id ? "active" : ""}`} onClick={() => jump(id)}>
            <Icon size={14} aria-hidden /> {label}
          </button>
        ))}
      </nav>

      <div className="settings-body scroll" style={{ flex: 1, overflowY: "auto" }}>
        <div className="settings-head" id="perf-presets">
          <div>
            <h1>Performance</h1>
            <p>Choose a profile for the way you play. You get a summary before anything changes.</p>
          </div>
          <span className="row-desc">{current ? current.name : "Custom setup"}</span>
        </div>

        {pc && (
          <div className="settings-group" style={{ padding: "14px 18px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, flexWrap: "wrap" }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 800 }}>{rating}{most > 0 && `: up to about ${most} accounts`}</div>
                <div className="row-desc">{pc.cores} threads, {(pc.ramMb / 1024).toFixed(1)} GB RAM · {pc.cpu}{pc.gpu && ` · ${pc.gpu}`}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="row-desc" style={{ marginTop: 0 }}>I want</span>
                <NumberBox value={planned} min={1} max={100} unit="accounts" onCommit={v => { setPlanned(v); localStorage.setItem("reiya_planned_clients", String(v)); }} />
                {best && best !== current && <button className="btn btn-primary" onClick={() => apply(best)}>Use {best.name}</button>}
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              {bands.map(({ preset, from, to }) => (
                <div key={preset.id} style={{ flex: "1 1 150px", padding: "9px 12px", borderRadius: 10, background: best === preset ? "var(--accent)" : "var(--surface-2)", color: best === preset ? "var(--accent-text)" : "var(--t1)" }}>
                  <div style={{ fontSize: 11.5, fontWeight: 700, opacity: 0.75 }}>{from === to ? `${from} ${from === 1 ? "account" : "accounts"}` : `${from} to ${to} accounts`}</div>
                  <div style={{ fontSize: 13.5, fontWeight: 800 }}>{preset.name}</div>
                </div>
              ))}
            </div>

            {crowded && now && pc && (
              <div className="row-desc" style={{ marginTop: 10 }}>
                Right now your other programs use {(pc.otherMemoryMb / 1024).toFixed(1)} GB, so only {now[2]} {PRESETS[2].name}, {now[1]} {PRESETS[1].name} or {now[0]} {PRESETS[0].name} fit. Close browsers and editors to get the numbers above.
              </div>
            )}
            {!best && <div className="row-desc" style={{ marginTop: 10 }}>{planned} accounts is more than this PC can comfortably run. Plan for fewer.</div>}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
              <span className="row-desc" style={{ marginTop: 0 }}>{measured || "Estimated for your hardware with little else open. Check usage with a game running for real numbers."}</span>
              <button className="btn btn-ghost" onClick={() => measure().catch(e => toast.error(String(e)))}>Check usage</button>
            </div>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
          {PRESETS.map((preset, i) => (
            <button key={preset.id} className="settings-group" onClick={() => apply(preset)} aria-pressed={current === preset}
              style={{ padding: 16, textAlign: "left", cursor: "pointer", color: "var(--t1)", font: "inherit", borderColor: current === preset ? "var(--accent)" : undefined, display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span className="row-title">{preset.name}</span>
                <span className={`row-radio ${current === preset ? "on" : ""}`} />
              </span>
              {best === preset && <span style={{ alignSelf: "flex-start", fontSize: 10.5, fontWeight: 800, padding: "2px 8px", borderRadius: 99, background: "var(--surface-3)" }}>Best for you</span>}
              <span className="row-desc">{preset.blurb}</span>
              <span className="row-title">{rooms ? `Runs about ${rooms[i]} accounts` : "Reading your hardware…"}</span>
              <span className="row-desc" style={{ lineHeight: 1.7 }}>
                {preset.facts.slice(0, 3).map(f => <span key={f} style={{ display: "block" }}>{f}</span>)}
                {preset.facts.length > 3 && `+${preset.facts.length - 3}`}
              </span>
            </button>
          ))}
        </div>


        <section id="perf-fine">
          <h2>Graphics and windows</h2>
          <div className="settings-group">
            <Row title="Frame rate limit" desc="Fewer frames means less work for your processor and graphics card.">
              <Limit value={perf.fpsCap} fallback={30} min={5} max={360} unit="FPS" onChange={set("fpsCap")} />
            </Row>
            <Row title="Minimum graphics" desc="Drops the Roblox quality slider to the bottom. Your previous setting is restored later.">
              <ToggleSwitch value={perf.lowGraphics} onChange={set("lowGraphics")} />
            </Row>
            <Row title="Extra graphics tweaks" desc="FastFlags that save a lot of graphics memory.">
              <ToggleSwitch value={perf.lighterRendering} onChange={set("lighterRendering")} />
            </Row>
            {perf.lighterRendering && (
              <div style={{ paddingLeft: 18, borderTop: "1px solid var(--border)" }}>
                <Row title="Edge smoothing (MSAA)" desc="Turning it down is faster but makes edges jagged.">
                  <Select label="Edge smoothing" value={perf.msaa} onChange={set("msaa")} options={[["default", "Roblox default"], ["x1", "x1"], ["x2", "x2"], ["x4", "x4"]]} />
                </Row>
                <Row title="Texture detail" desc="Less detail needs less graphics memory.">
                  <Select label="Texture detail" value={perf.texture} onChange={set("texture")} options={[["default", "Roblox default"], ["lowest", "Lowest"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]]} />
                </Row>
                <Row title="Graphics engine" desc="Only change this if the game glitches or crashes. Roblox might not accept Vulkan or OpenGL.">
                  <Select label="Graphics engine" value={perf.renderMode} onChange={set("renderMode")} options={[["default", "Roblox default"], ["d3d11", "Direct3D 11"], ["vulkan", "Vulkan"], ["opengl", "OpenGL"]]} />
                </Row>
                <Row title="Plain sky" desc="A flat gray sky instead of the game's own."><ToggleSwitch value={perf.graySky} onChange={set("graySky")} /></Row>
                <Row title="Hide grass" desc="Terrain grass is not drawn."><ToggleSwitch value={perf.noGrass} onChange={set("noGrass")} /></Row>
                <Row title="Force minimum detail" desc="Pins the hidden Roblox quality level to its lowest."><ToggleSwitch value={perf.lowestQuality} onChange={set("lowestQuality")} /></Row>
                <Row title="Freeze lighting" desc="Lighting stops updating and may look odd."><ToggleSwitch value={perf.pauseLighting} onChange={set("pauseLighting")} /></Row>
              </div>
            )}
            <Row title="Your own FastFlags" desc="Added to Roblox every time you launch.">
              <button className="btn btn-ghost" onClick={() => navigate("/bootstrapper")}>Open Bootstrapper</button>
            </Row>
            <Row title="Hide alts after opening" desc="Every account except your MAIN minimizes once it is open.">
              <ToggleSwitch value={perf.minimizeOnLaunch} onChange={set("minimizeOnLaunch")} />
            </Row>
            <Row title="Open in small windows" desc="Turn off auto-sort on the Windows tab to keep this size.">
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
          <h2>Resources</h2>
          <div className="settings-group">
            <Row title="Auto balance" desc={<>When your processor is busy, alts get less so your MAIN stays smooth. Preview only tells you what it would do.{status?.tunerNote && <><br />{status.tunerNote}</>}</>}>
              <Segmented value={perf.tuner} onChange={set("tuner")} options={[["off", "Off"], ["watch", "Preview"], ["auto", "On"]]} />
            </Row>
            <Row title="MAIN account" desc="Your priority account. Nothing here slows, hides or closes it.">
              <Select label="MAIN account" value={perf.mainUserId == null ? "" : String(perf.mainUserId)}
                onChange={v => update({ mainUserId: v ? Number(v) : null })}
                options={[["", "None"], ...accounts.map(a => [String(a.user_id), a.username] as [string, string])]} />
            </Row>
            {perf.tuner !== "off" && (
              <Row title="When to step in" desc="Once CPU use passes 65%, 80% or 92%.">
                <Segmented value={perf.aim} onChange={set("aim")} options={[["strict", "Early"], ["balanced", "Normal"], ["relaxed", "Late"]]} />
              </Row>
            )}
            <Row title="Limit background accounts" desc="Applies to any account you are not looking at.">
              {perf.adaptive && (
                <>
                  <NumberBox value={perf.backgroundCpuCap} min={5} max={100} unit="% CPU" onCommit={set("backgroundCpuCap")} />
                  <button type="button" className={`btn ${perf.backgroundEco ? "btn-primary" : "btn-ghost"}`} aria-pressed={perf.backgroundEco}
                    onClick={() => update({ backgroundEco: !perf.backgroundEco })}>Low priority</button>
                </>
              )}
              <ToggleSwitch value={perf.adaptive} onChange={set("adaptive")} />
            </Row>
            <Row title="Share the limit" desc="The more alts you run, the smaller the share for each."><ToggleSwitch value={perf.fairCap} onChange={set("fairCap")} /></Row>
            <Row title="Smoother joins" desc="Eases off the others while an account is loading."><ToggleSwitch value={perf.loadShield} onChange={set("loadShield")} /></Row>
            <Row title="Separate CPU cores" desc="Each account gets its own cores if you have enough."><ToggleSwitch value={perf.spreadCores} onChange={set("spreadCores")} /></Row>
            <Row title="Free up memory" desc="Moves unused alt memory out of RAM every so often.">
              <Limit value={perf.trimEveryMin} fallback={30} min={1} max={240} unit="min" onChange={set("trimEveryMin")} />
            </Row>
            <Row title="Slow down memory hogs" desc="Holds an account to 10% CPU once it uses more than this.">
              <Limit value={perf.throttleAboveMb} fallback={2000} min={500} max={16000} unit="MB" onChange={set("throttleAboveMb")} />
            </Row>
            <Row title="Relaunch memory hogs" desc="Reopens an account over this size in the same game, maybe on another server.">
              <Limit value={perf.restartAboveMb} fallback={3000} min={800} max={32000} unit="MB" onChange={set("restartAboveMb")} />
            </Row>
            <Row title="Protect PC memory" desc="If RAM gets this full, your most recently opened alt is closed.">
              <Limit value={perf.closeNewestPercent} fallback={90} min={50} max={99} unit="%" onChange={set("closeNewestPercent")} />
            </Row>
            <Row title="Stay connected" desc="Nudges each camera now and then so you are not kicked for idling, then returns you to your window.">
              {perf.antiAfk && <NumberBox value={perf.antiAfkMin} min={1} max={19} unit="min" onCommit={set("antiAfkMin")} />}
              <ToggleSwitch value={perf.antiAfk} onChange={set("antiAfk")} />
            </Row>
          </div>
        </section>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * The Reiya update window. It runs in its own small process while the installer replaces the
 * app's files, and it opens the new Reiya only after the install has finished and been checked.
 */

export interface UpdaterInfo { version: string; from: string }

type Phase = "prepare" | "install" | "check" | "done";
type Screen = "working" | "finished" | "failed";

const COLS = 24, ROWS = 8, N = COLS * ROWS;
const PHASE_NAME: Record<Phase, string> = { prepare: "PREPARE", install: "INSTALL", check: "CHECK FILES", done: "DONE" };
const MONO = '"Cascadia Mono", Consolas, ui-monospace, monospace';
const mib = (b: number) => (b / 1048576).toFixed(b < 10485760 ? 1 : 0);

// A fixed shuffle so the blocks fill in a scattered order.
function useRank() {
  return useMemo(() => {
    let seed = 7;
    const order = Array.from({ length: N }, (_, i) => i);
    for (let i = N - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const j = seed % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    const rank = new Array<number>(N);
    order.forEach((cell, at) => { rank[cell] = at / N; });
    return rank;
  }, []);
}

let started = false; // React StrictMode runs effects twice; the installer must start only once

export default function UpdaterWindow({ info }: { info: UpdaterInfo }) {
  const rank = useRank();
  const [screen, setScreen] = useState<Screen>("working");
  const [phase, setPhase] = useState<Phase>("prepare");
  const [overall, setOverall] = useState(0);
  const [fills, setFills] = useState({ prepared: 0, installed: 0, checked: 0 });
  const [stats, setStats] = useState({ done: 0, total: 0, speed: 0 });
  const [error, setError] = useState("");
  const launched = useRef(false);

  const open = () => {
    if (launched.current) return;
    launched.current = true;
    invoke("updater_launch").catch(e => { launched.current = false; setError(String(e)); setScreen("failed"); });
  };

  const start = () => {
    setScreen("working"); setError(""); setPhase("prepare"); setOverall(0);
    setFills({ prepared: 0, installed: 0, checked: 0 }); setStats({ done: 0, total: 0, speed: 0 });
    invoke("updater_install").catch(e => { setError(String(e)); setScreen("failed"); });
  };

  useEffect(() => {
    const un = listen<{ phase: Phase; done: number; total: number; speed: number }>("updater-progress", ({ payload }) => {
      const { phase: ph, done, total, speed } = payload;
      if (ph === "done") {
        setOverall(1); setFills({ prepared: 1, installed: 1, checked: 1 }); setPhase("done");
        setScreen("finished");
        setTimeout(open, 1500);
        return;
      }
      const f = Math.min(1, done / Math.max(1, total));
      setPhase(ph);
      if (ph === "prepare") { setFills({ prepared: f, installed: 0, checked: 0 }); setOverall(f * 0.1); }
      else if (ph === "install") { setFills({ prepared: 1, installed: f, checked: 0 }); setOverall(0.1 + f * 0.82); setStats({ done, total, speed }); }
      else { setFills({ prepared: 1, installed: 1, checked: f }); setOverall(0.92 + f * 0.08); }
    });
    if (!started) { started = true; start(); }
    return () => { un.then(f => f()); };
  }, []);

  const pct = Math.floor(overall * 100);
  const left = stats.speed > 0 ? Math.ceil((stats.total - stats.done) / stats.speed) : null;
  const what = screen === "finished"
    ? "Opening Reiya..."
    : phase === "prepare" ? "Preparing the update..."
    : phase === "install" ? `Updating to ${info.version}...`
    : "Checking files...";

  return (
    <div className="upd-root">
      <header data-tauri-drag-region>
        <span data-tauri-drag-region>Reiya Update</span>
        <div className="ctl">
          <button aria-label="Minimize" title="Minimize" onClick={() => void getCurrentWindow().minimize()}>&minus;</button>
          <button className="x" aria-label="Close" title={screen === "working" ? "Please wait until the update finishes" : "Close"}
            disabled={screen === "working"} onClick={() => void invoke("updater_close")}>&times;</button>
        </div>
      </header>

      <main>
        {screen === "failed" ? (
          <div className="hero">
            <img src="/logo.png" alt="" />
            <h1>Update could not finish</h1>
            <p className="err">{error}</p>
            <div className="row">
              <button className="primary" onClick={start}>Try again</button>
              <button className="ghost" onClick={open}>Open Reiya</button>
            </div>
          </div>
        ) : (
          <>
            <div className="top">
              <img src="/logo.png" alt="" />
              <div>
                <strong>Reiya Account Manager</strong>
                <span>{what}</span>
              </div>
              <em>{info.from ? `${info.from} → ${info.version}` : info.version}</em>
            </div>
            <div className="panel">
              <div className="meter">
                <div className="percent">{screen === "finished" ? 100 : pct}%<small>{screen === "finished" ? "READY" : PHASE_NAME[phase]}</small></div>
                <div className="chips">
                  {(["prepare", "install", "check"] as const).map(p => (
                    <span key={p} className={`chip ${p}${phase === p && screen === "working" ? " on" : ""}`}><i />{p === "check" ? "Check files" : p === "install" ? "Install" : "Prepare"}</span>
                  ))}
                </div>
              </div>
              <div className="grid">
                {Array.from({ length: N }, (_, i) => {
                  const r = rank[i];
                  const cls = r < fills.checked ? "c" : r < fills.installed ? "u" : r < fills.prepared ? "p" : "";
                  return <div key={i} className={`cell ${cls}`} />;
                })}
              </div>
              <div className="legend">
                <span><i style={{ background: "var(--surface-3)" }} />Not yet</span>
                <span><i style={{ background: "rgba(232,232,232,.22)" }} />Prepared</span>
                <span><i style={{ background: "var(--accent)" }} />Installed</span>
                <span><i style={{ background: "var(--green)" }} />Checked</span>
              </div>
              <div className="stats">
                <div><span>Installed</span><b>{stats.total ? `${mib(stats.done)} of ${mib(stats.total)} MiB` : "-"}</b></div>
                <div><span>Speed</span><b>{stats.speed > 0 ? `${mib(stats.speed)} MiB/s` : "-"}</b></div>
                <div><span>Time left</span><b>{left === null ? "-" : left <= 1 ? "about 1 s" : `about ${left} s`}</b></div>
              </div>
            </div>
          </>
        )}
      </main>

      <style>{`
        .upd-root { height: 100vh; display: flex; flex-direction: column; background: var(--bg); color: var(--t1); border: 1px solid var(--border-mid); user-select: none; overflow: hidden; }
        .upd-root header { height: 44px; display: flex; align-items: center; justify-content: space-between; padding: 0 8px 0 16px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
        .upd-root header > span { font-weight: 700; font-size: 12px; color: var(--t2); letter-spacing: .04em; }
        .upd-root .ctl { display: flex; gap: 2px; }
        .upd-root .ctl button { width: 36px; height: 30px; border: 0; background: transparent; color: var(--t2); border-radius: 6px; font-size: 16px; cursor: pointer; padding: 0; line-height: 1; }
        .upd-root .ctl button:hover:not(:disabled) { background: var(--surface-3); color: var(--t1); }
        .upd-root .ctl button.x:hover:not(:disabled) { background: #c42b1c; color: #fff; }
        .upd-root .ctl button:disabled { opacity: .3; cursor: not-allowed; }
        .upd-root main { flex: 1; padding: 20px 24px 24px; display: flex; flex-direction: column; min-height: 0; }
        .upd-root .top { display: flex; align-items: center; gap: 14px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); margin-bottom: 14px; }
        .upd-root .top img { width: 38px; height: 38px; object-fit: contain; }
        .upd-root .top strong { display: block; font-size: 14px; }
        .upd-root .top span { font-size: 12px; color: var(--t2); }
        .upd-root .top em { margin-left: auto; font: 600 11px ${MONO}; color: var(--t2); font-style: normal; padding: 4px 10px; border: 1px solid var(--border-mid); border-radius: 999px; }
        .upd-root .panel { flex: 1; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); padding: 18px; display: flex; flex-direction: column; min-height: 0; }
        .upd-root .meter { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
        .upd-root .percent { font-size: 40px; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
        .upd-root .percent small { font: 600 11px ${MONO}; letter-spacing: .2em; color: var(--t2); margin-left: 10px; }
        .upd-root .chips { display: flex; gap: 8px; }
        .upd-root .chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 11px; border-radius: 999px; border: 1px solid var(--border-mid); font-size: 12px; color: var(--t3); }
        .upd-root .chip i { width: 7px; height: 7px; border-radius: 50%; background: var(--surface-3); }
        .upd-root .chip.on { color: var(--t1); background: var(--accent-dim); border-color: var(--border-mid); }
        .upd-root .chip.on i { background: var(--accent); }
        .upd-root .chip.check.on i { background: var(--green); }
        .upd-root .grid { display: grid; grid-template-columns: repeat(${COLS}, 1fr); gap: 4px; }
        .upd-root .cell { aspect-ratio: 1; border-radius: 3px; background: var(--surface-3); transition: background-color .35s ease; }
        .upd-root .cell.p { background: rgba(232,232,232,.22); }
        .upd-root .cell.u { background: var(--accent); }
        .upd-root .cell.c { background: var(--green); }
        .upd-root .legend { display: flex; justify-content: center; gap: 22px; margin: 14px 0 12px; font-size: 12px; color: var(--t2); }
        .upd-root .legend span { display: inline-flex; align-items: center; gap: 7px; }
        .upd-root .legend i { width: 11px; height: 11px; border-radius: 3px; display: inline-block; }
        .upd-root .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: auto; }
        .upd-root .stats > div { border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); padding: 9px 12px; }
        .upd-root .stats span { display: block; font-size: 11px; color: var(--t2); }
        .upd-root .stats b { font: 600 12px ${MONO}; color: var(--t1); }
        .upd-root .hero { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 6px; }
        .upd-root .hero img { width: 96px; height: 96px; object-fit: contain; margin-bottom: 8px; }
        .upd-root .hero h1 { font-size: 24px; font-weight: 800; }
        .upd-root .err { color: var(--red); max-width: 440px; font-size: 13px; }
        .upd-root .row { display: flex; gap: 10px; margin-top: 16px; }
        .upd-root .primary { height: 40px; padding: 0 28px; border: 0; border-radius: 10px; background: var(--accent); color: var(--accent-text); font-weight: 800; font-size: 14px; cursor: pointer; font-family: inherit; }
        .upd-root .ghost { height: 40px; padding: 0 24px; border-radius: 10px; border: 1px solid var(--border-mid); background: transparent; color: var(--t1); font-weight: 700; font-size: 14px; cursor: pointer; font-family: inherit; }
      `}</style>
    </div>
  );
}

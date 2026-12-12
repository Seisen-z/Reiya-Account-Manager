import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** The update window. It runs in its own process after Reiya has closed: it downloads and checks
 *  the new version, then Reiya Setup installs it and reopens Reiya. Looks like Reiya Setup
 *  (setup/ui/index.html), so the two read as one window. */

const COLS = 24;
const ROWS = 12;
const N = COLS * ROWS;

// A fixed shuffle so the blocks fill in a scattered order (same as Setup).
const RANK = (() => {
  let seed = 7;
  const order = Array.from({ length: N }, (_, i) => i);
  for (let i = N - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const r = new Array<number>(N);
  order.forEach((cell, at) => { r[cell] = at / N; });
  return r;
})();

interface Progress { percent: number; downloaded: number; total: number; speed: number }

const mib = (b: number) => (b / 1_048_576).toFixed(b < 10_485_760 ? 1 : 0);
const mono = '600 12px "Cascadia Mono", Consolas, monospace';
const box = { border: "1px solid #1a1b22", background: "#0e0f13" } as const;
const ctl = { width: 36, height: 30, border: 0, background: "transparent", color: "#A3A7BD", borderRadius: 6, fontSize: 16, cursor: "pointer", padding: 0 } as const;

export default function Updater() {
  const [version, setVersion] = useState("");
  const [progress, setProgress] = useState<Progress>({ percent: 0, downloaded: 0, total: 0, speed: 0 });
  const [handoff, setHandoff] = useState(false);
  const [error, setError] = useState("");
  const started = useRef(false);

  async function run() {
    setError("");
    setHandoff(false);
    setProgress({ percent: 0, downloaded: 0, total: 0, speed: 0 });
    try {
      const job = await invoke<{ version: string; url: string }>("get_update_job");
      setVersion(job.version);
      const began = Date.now();
      const unlisten = await listen<{ percent: number; downloaded: number; total: number }>("update-progress", ({ payload }) => {
        const seconds = (Date.now() - began) / 1000;
        setProgress({ ...payload, speed: seconds > 0.3 ? payload.downloaded / seconds : 0 });
      });
      try {
        await invoke("download_update", { url: job.url, version: job.version });
      } finally {
        unlisten();
      }
      setHandoff(true);
      await invoke("install_pending_update"); // this window closes and Reiya Setup takes over
    } catch (e) {
      setError(String(e));
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run();
  }, []);

  const percent = handoff ? 100 : Math.max(0, Math.min(100, progress.percent));
  const left = progress.speed > 0 && progress.total > 0 ? Math.ceil((progress.total - progress.downloaded) / progress.speed) : null;
  // Closing reopens the installed Reiya (handled by the backend).
  const close = () => void getCurrentWindow().close();

  return (
    <div style={{ height: "100vh", boxSizing: "border-box", display: "flex", flexDirection: "column", background: "#07080a", color: "#F0F1F6", border: "1px solid #22232b", font: '14px/1.5 "Segoe UI", Inter, sans-serif', userSelect: "none", overflow: "hidden" }}>
      <header data-tauri-drag-region style={{ height: 44, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 8px 0 16px", borderBottom: "1px solid #1a1b22" }}>
        <span data-tauri-drag-region style={{ fontWeight: 600, fontSize: 13, color: "#A3A7BD" }}>Reiya Setup</span>
        <div style={{ display: "flex", gap: 2 }}>
          <button style={ctl} aria-label="Minimize" title="Minimize" onClick={() => void getCurrentWindow().minimize()}>&minus;</button>
          <button style={ctl} aria-label="Close" title="Close" onClick={close}>&times;</button>
        </div>
      </header>

      <main style={{ flex: 1, minHeight: 0, padding: "22px 26px 26px", display: "flex", flexDirection: "column" }}>
        {error ? (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", gap: 6 }}>
            <h1 style={{ margin: 0, fontSize: 26, fontWeight: 600 }}>The update could not finish</h1>
            <p style={{ margin: "4px 0 0", color: "#F87171", maxWidth: 400 }}>{error}</p>
            <button onClick={() => void run()} style={{ height: 44, padding: "0 36px", border: 0, borderRadius: 10, background: "#E8E8E8", color: "#0a0a0a", fontWeight: 700, fontSize: 15, cursor: "pointer", marginTop: 18 }}>Try again</button>
            <button onClick={close} style={{ ...ctl, width: "auto", padding: "0 14px", fontSize: 12.5, marginTop: 6 }}>Open Reiya without updating</button>
          </div>
        ) : (
          <>
            <div style={{ ...box, display: "flex", alignItems: "center", gap: 14, padding: "12px 14px", borderRadius: 12, marginBottom: 14 }}>
              <img src="/logo.png" alt="" style={{ width: 38, height: 38, objectFit: "contain" }} />
              <div>
                <strong style={{ display: "block", fontSize: 15 }}>Reiya {version}</strong>
                <span style={{ fontSize: 12, color: "#7C8099" }}>{handoff ? "Download checked. Starting the installer..." : "Downloading the update..."}</span>
              </div>
            </div>
            <div style={{ ...box, flex: 1, minHeight: 0, borderRadius: 14, padding: 18, display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: 42, lineHeight: 1, marginBottom: 14 }}>
                {Math.floor(percent)}%
                <small style={{ font: '600 11px "Cascadia Mono", Consolas, monospace', letterSpacing: ".2em", color: "#7C8099", marginLeft: 10 }}>DOWNLOAD</small>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: `repeat(${COLS}, 1fr)`, gap: 4 }}>
                {RANK.map((r, i) => (
                  <div key={i} style={{ aspectRatio: "1", borderRadius: 3, transition: "background-color .35s ease", background: r < percent / 100 ? "#E8E8E8" : "#141519" }} />
                ))}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginTop: "auto" }}>
                {[
                  ["Downloaded", progress.total > 0 ? `${mib(progress.downloaded)} of ${mib(progress.total)} MiB` : "-"],
                  ["Speed", progress.speed > 0 ? `${mib(progress.speed)} MiB/s` : "-"],
                  ["Time left", left === null ? "-" : left <= 1 ? "about 1 s" : `about ${left} s`],
                ].map(([name, value]) => (
                  <div key={name} style={{ ...box, borderRadius: 10, padding: "9px 12px" }}>
                    <span style={{ display: "block", fontSize: 11, color: "#7C8099" }}>{name}</span>
                    <b style={{ font: mono }}>{value}</b>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

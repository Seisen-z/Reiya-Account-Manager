import { useEffect, useRef, useState } from "react";
import { useUpdate } from "../context/UpdateContext";

/** Update flow modeled on Noir: a toast when a version is available, a full-screen block-grid
 *  window while it downloads, then Reiya Setup takes over and reopens the app. */

const COLS = 24;
const ROWS = 8;
const N = COLS * ROWS;
const GREEN = "#34D399";
const RED = "#F87171";

// A fixed shuffle so the blocks fill in a scattered order.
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

const mib = (b: number) => (b / 1_048_576).toFixed(b < 10_485_760 ? 1 : 0);
const btnPrimary = { height: 30, padding: "0 14px", borderRadius: 8, border: 0, background: "var(--accent)", color: "var(--accent-text, #0a0a0a)", fontWeight: 700, fontSize: 12, cursor: "pointer" } as const;
const btnGhost = { height: 30, padding: "0 12px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", color: "var(--t2)", fontSize: 12, cursor: "pointer" } as const;

export function UpdateWatcher() {
  const { status, targetVersion, progress, error, startDownload } = useUpdate();
  const [toastFor, setToastFor] = useState("");
  const [tried, setTried] = useState(false); // user pressed "Update now" this session
  const [closed, setClosed] = useState(false);
  const announced = useRef("");

  // One toast per version found.
  useEffect(() => {
    if (status === "available" && targetVersion && announced.current !== targetVersion) {
      announced.current = targetVersion;
      setToastFor(targetVersion);
      const t = setTimeout(() => setToastFor(""), 15_000);
      return () => clearTimeout(t);
    }
  }, [status, targetVersion]);

  // Any start (toast, Settings button) opens the window.
  useEffect(() => { if (status === "downloading") { setTried(true); setClosed(false); } }, [status]);

  const busy = status === "downloading" || status === "ready" || status === "installing";
  const failed = status === "error" && tried && !closed;
  if (!busy && !failed) {
    return toastFor && status === "available" ? (
      <div style={{
        position: "fixed", right: 16, bottom: 16, zIndex: 9000, width: 320, padding: "13px 14px",
        background: "var(--surface2, #141519)", border: "1px solid var(--border, #22232b)", borderRadius: 12,
        boxShadow: "0 10px 30px rgba(0,0,0,.45)", animation: "toastSlideIn .2s ease-out",
      }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--t1)" }}>Reiya {toastFor} is available</div>
        <div style={{ fontSize: 12, color: "var(--t3)", marginTop: 3 }}>Update now to get the latest fixes and features.</div>
        <div style={{ display: "flex", gap: 8, marginTop: 11 }}>
          <button onClick={() => { setToastFor(""); startDownload(); }} style={btnPrimary}>Update now</button>
          <button onClick={() => setToastFor("")} style={btnGhost}>Later</button>
        </div>
      </div>
    ) : null;
  }

  const done = status === "installing" || status === "ready";
  const pct = done ? 100 : Math.max(0, Math.min(100, progress.percent));
  const lit = pct / 100;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(7,8,10,.86)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 520, maxWidth: "92vw", padding: 22, background: "var(--surface, #0e0f13)", border: "1px solid var(--border, #22232b)", borderRadius: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
          <img src="/logo.png" alt="" style={{ width: 38, height: 38, objectFit: "contain" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "var(--t1)" }}>
              {failed ? "Update failed" : done ? "Starting Reiya Setup" : `Updating to Reiya ${targetVersion}`}
            </div>
            <div style={{ fontSize: 12, color: failed ? RED : "var(--t3)" }}>
              {failed ? error : done ? "Setup finishes the update and reopens Reiya." : "Downloading and checking the update…"}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 12 }}>
          <div style={{ fontSize: 38, fontWeight: 600, lineHeight: 1, color: "var(--t1)" }}>{Math.floor(pct)}%</div>
          {progress.total > 0 && <div style={{ fontSize: 12, color: "var(--t3)", fontFamily: "Consolas, monospace" }}>{mib(progress.downloaded)} MiB of {mib(progress.total)} MiB</div>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${COLS}, 1fr)`, gap: 4 }}>
          {RANK.map((r, i) => (
            <div key={i} style={{
              aspectRatio: "1", borderRadius: 3, transition: "background-color .35s ease",
              background: r < lit ? (failed ? RED : done ? GREEN : "var(--accent)") : "var(--surface3, #141519)",
            }} />
          ))}
        </div>
        {failed && (
          <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
            <button onClick={() => setClosed(true)} style={btnGhost}>Close</button>
            <button onClick={() => startDownload()} style={btnPrimary}>Try again</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Settings → Updates (same layout as Noir's "Updates" section). */
export function UpdateSettings() {
  const { currentVersion, status, targetVersion, checkNow, startDownload } = useUpdate();
  const [checking, setChecking] = useState(false);
  const [upToDate, setUpToDate] = useState(false);

  const available = (status === "available" || status === "error") && !!targetVersion;
  const working = status === "downloading" || status === "ready" || status === "installing";
  const line = checking ? "Checking for updates…"
    : working ? `Updating to ${targetVersion}…`
    : available ? `Reiya ${targetVersion} is available.`
    : upToDate ? "You're on the latest version." : `Reiya ${currentVersion} is installed.`;

  return (
    <div style={{ marginTop: 0, border: "1px solid var(--border)", borderRadius: 14, background: "var(--surface)", padding: "14px 16px" }}>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.04em", color: "var(--t1)", marginBottom: 10 }}>Updates</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div style={{ fontSize: 12.5, color: "var(--t2)" }}>{line}</div>
        <button
          disabled={checking || working}
          onClick={async () => {
            if (available) { startDownload(); return; }
            setChecking(true); setUpToDate(false);
            const found = await checkNow();
            setChecking(false);
            setUpToDate(!found);
          }}
          style={{ ...btnPrimary, height: 32, padding: "0 16px", opacity: checking || working ? 0.6 : 1 }}>
          {available ? "Update now" : "Check for updates"}
        </button>
      </div>
    </div>
  );
}

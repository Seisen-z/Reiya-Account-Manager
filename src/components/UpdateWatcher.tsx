import { useEffect, useRef, useState } from "react";
import { useUpdate } from "../context/UpdateContext";

/** Reiya only announces a new version. "Update now" closes it and opens the update window
 *  (pages/Updater.tsx), which does the download and install. */

const btnPrimary = { height: 30, padding: "0 14px", borderRadius: 8, border: 0, background: "var(--accent)", color: "var(--accent-text, #0a0a0a)", fontWeight: 700, fontSize: 12, cursor: "pointer" } as const;
const btnGhost = { height: 30, padding: "0 12px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", color: "var(--t2)", fontSize: 12, cursor: "pointer" } as const;

export function UpdateWatcher() {
  const { status, targetVersion, startUpdate } = useUpdate();
  const [toastFor, setToastFor] = useState("");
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

  return toastFor && status === "available" ? (
    <div style={{
      position: "fixed", right: 16, bottom: 16, zIndex: 9000, width: 320, padding: "13px 14px",
      background: "var(--surface2, #141519)", border: "1px solid var(--border, #22232b)", borderRadius: 12,
      boxShadow: "0 10px 30px rgba(0,0,0,.45)", animation: "toastSlideIn .2s ease-out",
    }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--t1)" }}>Reiya {toastFor} is available</div>
      <div style={{ fontSize: 12, color: "var(--t3)", marginTop: 3 }}>Reiya closes, updates and reopens.</div>
      <div style={{ display: "flex", gap: 8, marginTop: 11 }}>
        <button onClick={() => { setToastFor(""); startUpdate(); }} style={btnPrimary}>Update now</button>
        <button onClick={() => setToastFor("")} style={btnGhost}>Later</button>
      </div>
    </div>
  ) : null;
}

/** Settings → Updates (same layout as Noir's "Updates" section). */
export function UpdateSettings() {
  const { currentVersion, status, targetVersion, error, checkNow, startUpdate } = useUpdate();
  const [checking, setChecking] = useState(false);
  const [upToDate, setUpToDate] = useState(false);

  const available = (status === "available" || status === "error") && !!targetVersion;
  const working = status === "starting";
  const line = checking ? "Checking for updates…"
    : working ? "Closing Reiya to update…"
    : status === "error" && error ? error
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
            if (available) { startUpdate(); return; }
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

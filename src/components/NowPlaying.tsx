import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useNavigate } from "react-router-dom";
import { LuEye, LuMinimize2, LuStar, LuX } from "react-icons/lu";
import { usePerformance, useStatus, type Client } from "../lib/performance";
import { ToggleSwitch } from "../pages/Settings";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmDialog";

/**
 * Asks Windows to draw a live thumbnail over each preview box. The compositor paints above the
 * page, so the picture is cut at the edges of the scrolling area and is left out while something
 * (menu, dialog) covers it. Measured every frame so it stays on its card while scrolling.
 */
function useLivePreviews(boxes: React.RefObject<Map<number, HTMLElement>>, active: boolean) {
  useEffect(() => {
    let sent = "[]";
    const push = (list: object[]) => {
      const next = JSON.stringify(list);
      if (next === sent) return;
      sent = next;
      invoke("performance_previews", { boxes: list }).catch(() => {});
    };
    if (!active) return;
    let frame = 0;
    const measure = () => {
      const scale = window.devicePixelRatio;
      const px = (n: number) => Math.round(n * scale);
      const list: object[] = [];
      for (const [hwnd, el] of boxes.current ?? []) {
        const r = el.getBoundingClientRect();
        const view = el.closest(".scroll")?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
        const left = Math.max(r.left, view.left), top = Math.max(r.top, view.top);
        const right = Math.min(r.right, view.right), bottom = Math.min(r.bottom, view.bottom);
        // Probe just inside the rounded corners: a point in the cut-off part hits the card behind.
        const i = (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) + 1;
        if (right - left <= i * 2 || bottom - top <= i * 2) continue;
        const uncovered = [[left + i, top + i], [right - i, top + i], [left + i, bottom - i], [right - i, bottom - i], [(left + right) / 2, (top + bottom) / 2]]
          .every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
        if (uncovered) {
          list.push({
            hwnd, x: px(r.left), y: px(r.top), w: px(r.width), h: px(r.height),
            clipX: px(left), clipY: px(top), clipW: px(right - left), clipH: px(bottom - top),
          });
        }
      }
      push(list);
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => { cancelAnimationFrame(frame); push([]); };
  }, [boxes, active]);
}

const stat: React.CSSProperties = { fontSize: 11.5, color: "var(--t2)", fontWeight: 600 };
const num: React.CSSProperties = { color: "var(--t1)", fontWeight: 800 };
const action: React.CSSProperties = { display: "flex", alignItems: "center", gap: 5, padding: "5px 11px", fontSize: 11.5, borderRadius: 99 };

const age = (start: string | null) => {
  const minutes = start ? Math.max(0, Math.floor((Date.now() - new Date(start).getTime()) / 60000)) : 0;
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

export default function NowPlaying() {
  const status = useStatus();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const navigate = useNavigate();
  const [perf, update] = usePerformance(toast.error);
  const [detailed, setDetailed] = useState(() => localStorage.getItem("reiya_playing_view") !== "compact");
  const boxes = useRef(new Map<number, HTMLElement>());
  const clients = status?.clients ?? [];
  useLivePreviews(boxes, detailed && clients.length > 0);

  if (!status || clients.length === 0 || !perf) return null;

  const view = (next: boolean) => {
    setDetailed(next);
    localStorage.setItem("reiya_playing_view", next ? "detailed" : "compact");
  };
  const windowAction = (hwnd: number, name: "show" | "minimize") =>
    invoke("performance_window", { hwnd, action: name }).catch(e => toast.error(String(e)));
  const close = async (c: Client) => {
    if (await confirmDialog({ title: `Close ${c.username ?? "this account"}?`, confirmLabel: "Close", danger: true })) {
      invoke("kill_session", { pid: c.pid }).catch(e => toast.error(String(e)));
    }
  };

  const limits = (c: Client) => [
    c.cpuCap != null && `Limited to ${c.cpuCap}% CPU`,
    c.eco && "Low priority",
    c.limitError,
  ].filter(Boolean).join(" · ");

  const buttons = (c: Client) => (
    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
      <button className="btn btn-ghost" style={action} onClick={() => windowAction(c.hwnd, "show")}><LuEye size={12} /> Focus</button>
      <button className="btn btn-ghost" style={action} onClick={() => windowAction(c.hwnd, "minimize")}><LuMinimize2 size={12} /> Hide</button>
      {c.userId != null && (
        <button className="btn btn-ghost" style={action} title={c.main ? "Stop using as MAIN" : "Use as MAIN (never slowed)"}
          onClick={() => update({ mainUserId: perf.mainUserId === c.userId ? null : c.userId })}>
          <LuStar size={12} fill={perf.mainUserId === c.userId ? "currentColor" : "none"} />
        </button>
      )}
      <button className="btn btn-ghost" style={action} title="Close this account" onClick={() => close(c)}><LuX size={12} /></button>
    </div>
  );

  const closeAll = async () => {
    if (await confirmDialog({ title: `Close all ${clients.length} accounts?`, confirmLabel: "Close all", danger: true })) {
      await invoke("kill_all_sessions").catch(e => toast.error(String(e)));
    }
  };

  const name = (c: Client) => (
    <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
      {c.avatarUrl && <img src={c.avatarUrl} alt="" width={28} height={28} style={{ borderRadius: 8, flexShrink: 0 }} />}
      <div style={{ minWidth: 0 }}>
        <div className="row-title" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {c.username ?? `Roblox ${c.pid}`}{perf.mainUserId != null && c.userId === perf.mainUserId ? " · MAIN" : ""}
        </div>
        <div style={{ ...stat, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.gameName ?? "Roblox"} · {age(c.startTime)}</div>
      </div>
    </div>
  );

  const usage = (c: Client) => (
    <div style={{ display: "flex", gap: 14, ...stat }}>
      <span>CPU <b style={num}>{c.cpu.toFixed(1)}%</b></span>
      <span>RAM <b style={num}>{c.memoryMb} MB</b></span>
    </div>
  );

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26, flexShrink: 0 }} aria-label="Running accounts">
      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: 17, fontWeight: 800 }}>Running now · {clients.length}</h2>
        <span style={stat}>CPU <b style={num}>{status.cpu.toFixed(0)}%</b></span>
        <span style={stat}>RAM <b style={num}>{status.memoryPercent.toFixed(0)}%</b></span>
        <div style={{ flex: 1 }} />
        <label style={{ display: "flex", alignItems: "center", gap: 8, ...stat }}>
          Stay connected <ToggleSwitch value={perf.antiAfk} onChange={v => update({ antiAfk: v })} />
        </label>
        <div className="segmented">
          <button className={detailed ? "active" : ""} onClick={() => view(true)}>Cards</button>
          <button className={detailed ? "" : "active"} onClick={() => view(false)}>List</button>
        </div>
        <button className="btn btn-ghost" style={action} onClick={() => clients.forEach(c => windowAction(c.hwnd, "minimize"))}>Hide all</button>
        <button className="btn btn-ghost" style={action} onClick={closeAll}>Close all</button>
        <button className="btn btn-ghost" style={action} onClick={() => navigate("/performance")}>Performance</button>
      </div>
      {status.tunerNote && <div className="row-desc" style={{ marginTop: -4 }}>Auto balance: {status.tunerNote}</div>}

      {detailed ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
          {clients.map(c => (
            <div key={c.pid} className="settings-group" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 10 }}>
              <div
                ref={el => { if (el && !c.minimized) boxes.current.set(c.hwnd, el); else boxes.current.delete(c.hwnd); }}
                style={{ aspectRatio: "16 / 10", borderRadius: 8, background: "#000", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--t3)", fontSize: 11.5 }}
              >
                {c.minimized ? "Hidden" : ""}
              </div>
              {name(c)}
              {limits(c) && <div style={stat}>{limits(c)}</div>}
              {usage(c)}
              {buttons(c)}
            </div>
          ))}
        </div>
      ) : (
        <div className="settings-group">
          {clients.map(c => (
            <div key={c.pid} className="setting-row" style={{ flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 180px", minWidth: 0 }}>{name(c)}</div>
              {limits(c) && <span style={stat}>{limits(c)}</span>}
              {usage(c)}
              {buttons(c)}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

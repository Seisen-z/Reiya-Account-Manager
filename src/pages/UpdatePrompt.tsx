import { useState, useEffect, useRef, ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { motion, AnimatePresence } from "motion/react";
import { getChangesSince, ChangeKind, ChangelogRelease } from "../data/changelog";
import { useLanguage } from "../context/LanguageContext";

interface UpdateInfo {
  has_update: boolean;
  version: string;
  download_url: string;
  notes: string;
  current: string;
}

interface ProgressPayload {
  downloaded: number;
  total: number;
  percent: number;
  phase: "downloading" | "installing" | "done";
}

interface Props {
  info: UpdateInfo;
}

type Phase = "idle" | "downloading" | "installing" | "done";

const KIND_STYLE: Record<ChangeKind, { label: string; color: string; bg: string }> = {
  new:      { label: "NEW",      color: "var(--green)", bg: "rgba(34,197,94,0.12)" },
  improved: { label: "IMPROVED", color: "#A78BFA",       bg: "rgba(167,139,250,0.12)" },
  fixed:    { label: "FIXED",    color: "#F87171",       bg: "rgba(248,113,113,0.12)" },
};

const GREEN = "#22C55E";
const BLUE = "#60A5FA";

function fmtBytes(b: number) {
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(1)} MB`;
  if (b >= 1024)      return `${(b / 1024).toFixed(0)} KB`;
  return `${b} B`;
}

function fmtDuration(sec: number) {
  if (!isFinite(sec) || sec <= 0) return "";
  if (sec < 60) return `${Math.ceil(sec)}s`;
  return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}

export default function UpdatePrompt({ info }: Props) {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<ProgressPayload>({ downloaded: 0, total: 0, percent: 0, phase: "downloading" });
  const [error, setError] = useState("");
  const [failedBefore, setFailedBefore] = useState(false);
  // Recent samples to estimate download speed
  const samples = useRef<Array<{ t: number; b: number }>>([]);
  const [speed, setSpeed] = useState(0); // bytes per second

  useEffect(() => {
    const unlisten = listen<ProgressPayload>("update-progress", e => {
      setProgress(e.payload);
      setPhase(e.payload.phase);
      if (e.payload.phase === "downloading") {
        const now = performance.now();
        const list = samples.current;
        list.push({ t: now, b: e.payload.downloaded });
        while (list.length > 2 && now - list[0].t > 4000) list.shift();
        if (list.length >= 2) {
          const dt = (list[list.length - 1].t - list[0].t) / 1000;
          const db = list[list.length - 1].b - list[0].b;
          if (dt > 0.3) setSpeed(db / dt);
        }
      }
    });
    return () => { unlisten.then(f => f()); };
  }, []);

  useEffect(() => {
    invoke<string | null>("take_update_failure_marker").then(detail => {
      if (detail) {
        setFailedBefore(true);
        setError(t("upd_failed_last").replace("{detail}", detail));
      }
    });
  }, []);

  const handleUpdate = async () => {
    samples.current = [];
    setSpeed(0);
    setPhase("downloading");
    setError("");
    try {
      await invoke("download_and_install_update", { url: info.download_url });
    } catch (e) {
      setError(String(e));
      setFailedBefore(true);
      setPhase("idle");
    }
  };

  const releases = getChangesSince(info.current, info.version);
  const pct = Math.min(Math.max(progress.percent, 0), 100);
  const busy = phase === "downloading" || phase === "installing";
  const accent = phase === "installing" ? BLUE : GREEN;
  const remaining = speed > 0 && progress.total > 0 ? (progress.total - progress.downloaded) / speed : 0;

  const title =
    phase === "done" ? t("upd_done_title")
    : phase === "installing" ? t("upd_installing_title")
    : phase === "downloading" ? t("upd_downloading_title")
    : t("upd_title");

  const steps: { id: Phase; label: string }[] = [
    { id: "downloading", label: t("upd_step_download") },
    { id: "installing", label: t("upd_step_install") },
    { id: "done", label: t("upd_step_restart") },
  ];
  const order: Phase[] = ["idle", "downloading", "installing", "done"];
  const stepState = (id: Phase) => {
    const cur = order.indexOf(phase), me = order.indexOf(id);
    if (phase === "done" && id === "done") return "active";
    return cur > me ? "done" : cur === me ? "active" : "todo";
  };

  return (
    <div
      onContextMenu={e => e.preventDefault()}
      style={{
        position: "fixed", inset: 0, zIndex: 99999,
        background: "#07080a",
        display: "flex", alignItems: "center", justifyContent: "center",
        userSelect: "none", padding: 24, overflowY: "auto",
      }}
    >
      {/* Ambient glow */}
      <div style={{
        position: "absolute", inset: 0, pointerEvents: "none",
        background: `radial-gradient(ellipse 60% 40% at 50% 0%, ${accent}14 0%, transparent 70%)`,
        transition: "background 0.5s",
      }} />

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
        style={{
          position: "relative", width: "100%", maxWidth: 860,
          display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          borderRadius: 22, overflow: "hidden",
          background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)",
          boxShadow: "0 30px 80px rgba(0,0,0,0.5)",
        }}
      >
        {/* ── Left: status & action ── */}
        <div style={{ padding: "34px 32px", display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{
              width: 56, height: 56, borderRadius: 16, flexShrink: 0,
              background: `${accent}14`, border: `1px solid ${accent}40`,
              boxShadow: `0 0 32px ${accent}22`,
              display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.4s",
            }}>
              <PhaseIcon phase={phase} color={accent} />
            </div>
            <div style={{ minWidth: 0 }}>
              <AnimatePresence mode="wait">
                <motion.h1
                  key={title}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  style={{ fontSize: 22, fontWeight: 900, color: "#F0F1F6", letterSpacing: "-0.4px", margin: 0 }}
                >
                  {title}
                </motion.h1>
              </AnimatePresence>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                <VersionChip text={`v${info.current}`} muted />
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>
                <VersionChip text={`v${info.version}`} color={GREEN} />
              </div>
            </div>
          </div>

          <p style={{ fontSize: 12.5, color: "rgba(255,255,255,0.6)", lineHeight: 1.6, margin: "20px 0 0" }}>
            {phase === "done" ? t("upd_done_body") : busy ? t("upd_busy_body") : t("upd_idle_body")}
          </p>

          {/* Steps */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 22 }}>
            {steps.map((s, i) => {
              const st = stepState(s.id);
              const c = st === "todo" ? "rgba(255,255,255,0.3)" : s.id === "installing" ? BLUE : GREEN;
              return (
                <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 8, flex: i < steps.length - 1 ? 1 : "none" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <span style={{
                      width: 22, height: 22, borderRadius: "50%", flexShrink: 0,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: 10.5, fontWeight: 900,
                      background: st === "done" ? c : st === "active" ? `${c}22` : "rgba(255,255,255,0.05)",
                      border: `1.5px solid ${st === "todo" ? "rgba(255,255,255,0.12)" : c}`,
                      color: st === "done" ? "#07080a" : c,
                    }}>
                      {st === "done" ? "✓" : i + 1}
                    </span>
                    <span style={{ fontSize: 11.5, fontWeight: 800, color: st === "todo" ? "rgba(255,255,255,0.4)" : "#F0F1F6", whiteSpace: "nowrap" }}>{s.label}</span>
                  </div>
                  {i < steps.length - 1 && (
                    <div style={{ flex: 1, height: 2, borderRadius: 2, background: stepState(steps[i + 1].id) !== "todo" ? GREEN : "rgba(255,255,255,0.08)", minWidth: 12 }} />
                  )}
                </div>
              );
            })}
          </div>

          {/* Progress */}
          <div style={{ marginTop: 22, minHeight: 64 }}>
            {phase !== "idle" ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "rgba(255,255,255,0.75)" }}>
                    {phase === "downloading"
                      ? (progress.total > 0 ? `${fmtBytes(progress.downloaded)} / ${fmtBytes(progress.total)}` : t("upd_connecting"))
                      : phase === "installing" ? t("upd_installing_line")
                      : t("upd_restarting_line")}
                  </span>
                  <span style={{ fontSize: 20, fontWeight: 900, color: accent, fontVariantNumeric: "tabular-nums" }}>
                    {phase === "downloading" ? `${pct}%` : phase === "installing" ? "" : "100%"}
                  </span>
                </div>
                <div style={{ height: 10, borderRadius: 99, background: "rgba(255,255,255,0.07)", overflow: "hidden" }}>
                  <motion.div
                    initial={false}
                    animate={{ width: phase === "downloading" ? `${pct}%` : "100%" }}
                    transition={{ duration: 0.3, ease: "easeOut" }}
                    style={{ height: "100%", borderRadius: 99, position: "relative", overflow: "hidden", background: accent, boxShadow: `0 0 12px ${accent}66` }}
                  >
                    {busy && (
                      <motion.div
                        initial={{ x: "-100%" }}
                        animate={{ x: "200%" }}
                        transition={{ duration: 1.3, repeat: Infinity, ease: "linear" }}
                        style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.5), transparent)" }}
                      />
                    )}
                  </motion.div>
                </div>
                {phase === "downloading" && speed > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", marginTop: 7, fontSize: 11, color: "rgba(255,255,255,0.45)", fontVariantNumeric: "tabular-nums" }}>
                    <span>{fmtBytes(speed)}/s</span>
                    {remaining > 0 && <span>{t("upd_time_left").replace("{t}", fmtDuration(remaining))}</span>}
                  </div>
                )}
              </>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[t("upd_point_keep"), t("upd_point_auto"), t("upd_point_signed")].map(p => (
                  <div key={p} style={{ display: "flex", gap: 9, alignItems: "flex-start", fontSize: 12, color: "rgba(255,255,255,0.6)" }}>
                    <span style={{ color: GREEN, flexShrink: 0 }}>✓</span><span>{p}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Error */}
          {error && (
            <div role="alert" style={{
              marginTop: 18, padding: "11px 14px", borderRadius: 11,
              background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.25)",
              color: "#F87171", fontSize: 12, lineHeight: 1.5,
            }}>
              {error}
            </div>
          )}

          <div style={{ flex: 1, minHeight: 20 }} />

          {/* Action */}
          {phase === "idle" ? (
            <button
              onClick={handleUpdate}
              autoFocus
              style={{
                width: "100%", height: 48, borderRadius: 13, border: "none", marginTop: 4,
                background: GREEN, color: "#07080a", fontSize: 14, fontWeight: 900,
                cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 9,
                boxShadow: `0 6px 24px ${GREEN}40`, transition: "filter .15s, transform .1s", fontFamily: "inherit",
              }}
              onMouseEnter={e => { e.currentTarget.style.filter = "brightness(1.08)"; }}
              onMouseLeave={e => { e.currentTarget.style.filter = "none"; }}
            >
              <PhaseIcon phase="idle" color="#07080a" size={15} />
              {failedBefore ? t("upd_try_again") : t("upd_update_now")}
            </button>
          ) : (
            <div style={{
              width: "100%", height: 48, borderRadius: 13, marginTop: 4,
              background: `${accent}10`, border: `1px solid ${accent}30`,
              display: "flex", alignItems: "center", justifyContent: "center", gap: 10,
              color: accent, fontSize: 13, fontWeight: 800,
            }}>
              {phase !== "done" && <Spinner color={accent} />}
              {phase === "done" ? t("upd_restarting_line") : t("upd_dont_close")}
            </div>
          )}
          <p style={{ marginTop: 12, fontSize: 10.5, color: "rgba(255,255,255,0.4)", textAlign: "center", lineHeight: 1.5 }}>
            {t("upd_required_note")}
          </p>
        </div>

        {/* ── Right: what's new ── */}
        <div style={{ padding: "30px 28px", background: "rgba(255,255,255,0.025)", borderLeft: "1px solid rgba(255,255,255,0.06)", display: "flex", flexDirection: "column", minHeight: 0 }}>
          <div style={{ fontSize: 10.5, fontWeight: 900, letterSpacing: "0.12em", color: "rgba(255,255,255,0.45)", marginBottom: 14 }}>
            {t("upd_whats_new").toUpperCase()}
          </div>
          <div className="scroll" style={{ flex: 1, maxHeight: 420, overflowY: "auto", paddingRight: 6 }}>
            {releases.length > 0
              ? releases.map(r => <ReleaseNotes key={r.version} release={r} />)
              : info.notes
                ? <MarkdownNotes text={info.notes} />
                : <div style={{ fontSize: 12, color: "rgba(255,255,255,0.5)" }}>{t("upd_no_notes")}</div>}
          </div>
        </div>
      </motion.div>
    </div>
  );
}

/* ── Pieces ── */

function VersionChip({ text, color, muted }: { text: string; color?: string; muted?: boolean }) {
  return (
    <span style={{
      fontSize: 11, fontWeight: 800, fontFamily: "monospace", padding: "2px 8px", borderRadius: 6,
      color: muted ? "rgba(255,255,255,0.45)" : color,
      background: muted ? "rgba(255,255,255,0.05)" : `${color}18`,
      border: `1px solid ${muted ? "rgba(255,255,255,0.08)" : `${color}40`}`,
    }}>{text}</span>
  );
}

function Spinner({ color }: { color: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" style={{ animation: "spin 1s linear infinite" }}>
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}

function PhaseIcon({ phase, color, size = 26 }: { phase: Phase; color: string; size?: number }) {
  if (phase === "done") {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>;
  }
  if (phase === "installing") {
    return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /><path d="M9.5 10l1.8 1.8 3.2-3.6" /></svg>;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="8 17 12 21 16 17" /><line x1="12" y1="12" x2="12" y2="21" />
      <path d="M20.88 18.09A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.29" />
    </svg>
  );
}

function ReleaseNotes({ release }: { release: ChangelogRelease }) {
  // New features first, then improvements, then fixes
  const rank: Record<ChangeKind, number> = { new: 0, improved: 1, fixed: 2 };
  const changes = [...release.changes].sort((a, b) => rank[a.kind] - rank[b.kind]);
  return (
    <div style={{ marginBottom: 18 }}>
      <div style={{ fontSize: 14, fontWeight: 900, color: "#F0F1F6", marginBottom: 10, lineHeight: 1.3 }}>
        {release.title}
        <span style={{ marginLeft: 8, fontSize: 10.5, fontWeight: 700, color: "rgba(255,255,255,0.4)", fontFamily: "monospace" }}>v{release.version}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {changes.map((c, i) => {
          const s = KIND_STYLE[c.kind];
          return (
            <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 9 }}>
              <span style={{ flexShrink: 0, width: 66, textAlign: "center", fontSize: 8.5, fontWeight: 900, letterSpacing: "0.04em", padding: "3px 0", borderRadius: 5, color: s.color, background: s.bg, marginTop: 1 }}>{s.label}</span>
              <span style={{ fontSize: 12, color: "rgba(255,255,255,0.72)", lineHeight: 1.55 }}>{c.text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Minimal renderer for server-provided notes: headings, bullets and **bold**. */
function MarkdownNotes({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g).filter(Boolean).map((part, i) => {
      if (part.startsWith("**")) return <b key={i} style={{ color: "#F0F1F6" }}>{part.slice(2, -2)}</b>;
      const link = part.match(/^\[([^\]]+)\]\([^)]+\)$/);
      if (link) return <span key={i} style={{ color: GREEN }}>{link[1]}</span>;
      return <span key={i}>{part}</span>;
    });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {text.split(/\r?\n/).map((line, i) => {
        const l = line.trim();
        if (!l) return null;
        if (/^#{1,6}\s/.test(l)) {
          return <div key={i} style={{ fontSize: 13.5, fontWeight: 900, color: "#F0F1F6", marginTop: i ? 8 : 0 }}>{inline(l.replace(/^#{1,6}\s*/, ""))}</div>;
        }
        if (/^[-*]\s/.test(l)) {
          return (
            <div key={i} style={{ display: "flex", gap: 9, fontSize: 12, color: "rgba(255,255,255,0.72)", lineHeight: 1.55 }}>
              <span style={{ color: GREEN, flexShrink: 0 }}>•</span><span>{inline(l.slice(2))}</span>
            </div>
          );
        }
        return <div key={i} style={{ fontSize: 12, color: "rgba(255,255,255,0.65)", lineHeight: 1.55 }}>{inline(l)}</div>;
      })}
    </div>
  );
}

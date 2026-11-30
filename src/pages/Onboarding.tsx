import { useEffect, useState, ReactNode } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useLanguage } from "../context/LanguageContext";

interface Props {
  onDone: () => void;
}

const ACCENT = "#34D399";

type StepId = "welcome" | "launch" | "add" | "safe" | "tour";
const STEP_IDS: StepId[] = ["welcome", "launch", "add", "safe", "tour"];

export default function Onboarding({ onDone }: Props) {
  const { t } = useLanguage();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [exiting, setExiting] = useState(false);

  const id = STEP_IDS[step];
  const isLast = step === STEP_IDS.length - 1;

  const go = (next: number) => {
    if (next < 0 || next >= STEP_IDS.length) return;
    setDir(next > step ? 1 : -1);
    setStep(next);
  };

  const finish = () => {
    if (exiting) return;
    setExiting(true);
    localStorage.setItem("reiya_onboarding_v1", "done");
    setTimeout(onDone, 350);
  };

  const next = () => (isLast ? finish() : go(step + 1));

  // Keyboard: → / Enter next, ← back, Esc skip
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(step - 1); }
      else if (e.key === "Escape") { e.preventDefault(); finish(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const content: Record<StepId, { badge: string; title: string; body: string; points?: string[]; visual: ReactNode }> = {
    welcome: {
      badge: t("ob_welcome_badge"),
      title: t("ob_welcome_title"),
      body: t("ob_welcome_body"),
      points: [t("ob_welcome_p1"), t("ob_welcome_p2"), t("ob_welcome_p3")],
      visual: <WelcomeVisual />,
    },
    launch: {
      badge: t("ob_launch_badge"),
      title: t("ob_launch_title"),
      body: t("ob_launch_body"),
      points: [t("ob_launch_p1"), t("ob_launch_p2"), t("ob_launch_p3")],
      visual: <LaunchVisual t={t} />,
    },
    add: {
      badge: t("ob_add_badge"),
      title: t("ob_add_title"),
      body: t("ob_add_body"),
      visual: <AddVisual t={t} />,
    },
    safe: {
      badge: t("ob_safe_badge"),
      title: t("ob_safe_title"),
      body: t("ob_safe_body"),
      points: [t("ob_safe_p1"), t("ob_safe_p2"), t("ob_safe_p3")],
      visual: <SafeVisual />,
    },
    tour: {
      badge: t("ob_tour_badge"),
      title: t("ob_tour_title"),
      body: t("ob_tour_body"),
      visual: <TourVisual t={t} />,
    },
  };
  const c = content[id];

  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 99999, background: "#07080a",
      display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
      opacity: exiting ? 0 : 1, transition: "opacity 0.35s ease", overflow: "auto",
    }}>
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: `radial-gradient(ellipse 60% 45% at 50% 0%, ${ACCENT}12 0%, transparent 70%)` }} />

      <div style={{ position: "relative", width: "100%", maxWidth: 940 }}>
        {/* Progress */}
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 18 }}>
          <div style={{ flex: 1, display: "flex", gap: 6 }}>
            {STEP_IDS.map((s, i) => (
              <button
                key={s}
                onClick={() => i <= step && go(i)}
                aria-label={`${t("ob_step")} ${i + 1}`}
                style={{
                  flex: 1, height: 5, borderRadius: 99, border: "none", padding: 0,
                  background: i <= step ? ACCENT : "rgba(255,255,255,0.1)",
                  opacity: i < step ? 0.55 : 1,
                  cursor: i <= step ? "pointer" : "default", transition: "background .3s",
                }}
              />
            ))}
          </div>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: "rgba(255,255,255,0.45)", fontVariantNumeric: "tabular-nums" }}>{step + 1} / {STEP_IDS.length}</span>
          {!isLast && (
            <button onClick={finish} style={{ padding: "6px 14px", borderRadius: 9, border: "1px solid rgba(255,255,255,0.12)", background: "transparent", color: "rgba(255,255,255,0.55)", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>
              {t("ob_skip")}
            </button>
          )}
        </div>

        {/* Card */}
        <div style={{
          display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
          borderRadius: 22, overflow: "hidden", minHeight: 440,
          background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)",
          boxShadow: "0 30px 80px rgba(0,0,0,0.5)",
        }}>
          {/* Text side */}
          <div style={{ padding: "40px 38px", display: "flex", flexDirection: "column" }}>
            <AnimatePresence mode="wait" custom={dir}>
              <motion.div
                key={id}
                custom={dir}
                initial={{ opacity: 0, x: dir * 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: dir * -24 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                style={{ flex: 1 }}
              >
                <div style={{ fontSize: 10.5, fontWeight: 900, letterSpacing: "0.14em", color: ACCENT, marginBottom: 12 }}>{c.badge.toUpperCase()}</div>
                <h1 style={{ fontSize: 30, fontWeight: 900, color: "#F0F1F6", letterSpacing: "-0.8px", lineHeight: 1.12, margin: 0 }}>{c.title}</h1>
                <p style={{ fontSize: 13.5, color: "rgba(255,255,255,0.62)", lineHeight: 1.65, margin: "14px 0 0" }}>{c.body}</p>
                {c.points && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 22 }}>
                    {c.points.map(p => (
                      <div key={p} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                        <span style={{ width: 20, height: 20, borderRadius: "50%", background: `${ACCENT}1F`, color: ACCENT, fontSize: 11, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>✓</span>
                        <span style={{ fontSize: 13, color: "rgba(255,255,255,0.78)", lineHeight: 1.5 }}>{p}</span>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>

            {/* Navigation */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 30 }}>
              {step > 0 && (
                <button onClick={() => go(step - 1)} style={{ height: 44, padding: "0 18px", borderRadius: 12, border: "1px solid rgba(255,255,255,0.12)", background: "transparent", color: "rgba(255,255,255,0.75)", fontSize: 13, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>
                  {t("ob_back")}
                </button>
              )}
              <button
                onClick={next}
                autoFocus
                style={{
                  height: 44, padding: "0 26px", borderRadius: 12, border: "none",
                  background: ACCENT, color: "#07080a", fontSize: 13.5, fontWeight: 900, cursor: "pointer",
                  display: "flex", alignItems: "center", gap: 8, boxShadow: `0 6px 22px ${ACCENT}38`, fontFamily: "inherit",
                }}
              >
                {isLast ? t("ob_get_started") : t("ob_continue")}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  {isLast ? <polyline points="20 6 9 17 4 12" /> : <><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>}
                </svg>
              </button>
              <span style={{ marginLeft: "auto", fontSize: 10.5, color: "rgba(255,255,255,0.35)" }}>{t("ob_keys_hint")}</span>
            </div>
          </div>

          {/* Visual side */}
          <div style={{ position: "relative", background: "rgba(255,255,255,0.025)", borderLeft: "1px solid rgba(255,255,255,0.06)", display: "flex", alignItems: "center", justifyContent: "center", padding: 32, overflow: "hidden" }}>
            <div style={{ position: "absolute", inset: 0, background: `radial-gradient(circle at 50% 40%, ${ACCENT}10 0%, transparent 65%)`, pointerEvents: "none" }} />
            <AnimatePresence mode="wait">
              <motion.div
                key={id}
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                style={{ position: "relative", width: "100%", display: "flex", justifyContent: "center" }}
              >
                {c.visual}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Visuals: small mock-ups of the real app ── */

const panel: React.CSSProperties = {
  borderRadius: 14, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.09)",
};

function Avatar({ letter, color }: { letter: string; color: string }) {
  return <div style={{ width: 30, height: 30, borderRadius: "50%", background: `${color}30`, color, fontSize: 12, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{letter}</div>;
}

function WelcomeVisual() {
  const accounts = [
    { n: "Main", c: "#60A5FA", s: "Playing" },
    { n: "Alt 1", c: "#A78BFA", s: "Playing" },
    { n: "Alt 2", c: "#FBBF24", s: "Ready" },
  ];
  return (
    <div style={{ width: "100%", maxWidth: 330, display: "flex", flexDirection: "column", gap: 10 }}>
      {accounts.map((a, i) => (
        <motion.div key={a.n} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.08 * i }}
          style={{ ...panel, display: "flex", alignItems: "center", gap: 12, padding: "11px 14px" }}>
          <Avatar letter={a.n[0]} color={a.c} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: "#F0F1F6" }}>{a.n}</div>
            <div style={{ fontSize: 11, color: a.s === "Playing" ? ACCENT : "rgba(255,255,255,0.5)", fontWeight: 700, marginTop: 1 }}>● {a.s}</div>
          </div>
          <span style={{ fontSize: 10, fontWeight: 900, padding: "4px 9px", borderRadius: 7, background: a.s === "Playing" ? `${ACCENT}22` : "rgba(255,255,255,0.08)", color: a.s === "Playing" ? ACCENT : "rgba(255,255,255,0.7)" }}>
            {a.s === "Playing" ? "LIVE" : "▶ LAUNCH"}
          </span>
        </motion.div>
      ))}
    </div>
  );
}

function LaunchVisual({ t }: { t: (k: string) => string }) {
  const steps = [
    { n: 1, label: t("ob_launch_v1"), node: <div style={{ display: "flex", alignItems: "center", gap: 10 }}><Avatar letter="M" color="#60A5FA" /><span style={{ fontSize: 12.5, fontWeight: 800, color: "#F0F1F6" }}>Main</span></div> },
    { n: 2, label: t("ob_launch_v2"), node: <div style={{ display: "flex", alignItems: "center", gap: 10 }}><div style={{ width: 30, height: 30, borderRadius: 8, background: "linear-gradient(135deg,#F59E0B,#EF4444)" }} /><span style={{ fontSize: 12.5, fontWeight: 800, color: "#F0F1F6" }}>Blox Fruits</span></div> },
    { n: 3, label: t("ob_launch_v3"), node: <div style={{ height: 32, padding: "0 18px", borderRadius: 9, background: "#fff", color: "#07080a", fontSize: 12, fontWeight: 900, display: "flex", alignItems: "center", gap: 6 }}>▶ {t("launch")}</div> },
  ];
  return (
    <div style={{ width: "100%", maxWidth: 330, display: "flex", flexDirection: "column", gap: 8 }}>
      {steps.map((s, i) => (
        <div key={s.n}>
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 * i }}
            style={{ ...panel, display: "flex", alignItems: "center", gap: 12, padding: "12px 14px" }}>
            <span style={{ width: 24, height: 24, borderRadius: "50%", background: ACCENT, color: "#07080a", fontSize: 11.5, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{s.n}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 10, fontWeight: 800, color: "rgba(255,255,255,0.45)", letterSpacing: "0.06em", marginBottom: 6 }}>{s.label.toUpperCase()}</div>
              {s.node}
            </div>
          </motion.div>
          {i < steps.length - 1 && <div style={{ width: 2, height: 10, background: `${ACCENT}55`, marginLeft: 25 }} />}
        </div>
      ))}
    </div>
  );
}

function AddVisual({ t }: { t: (k: string) => string }) {
  const ways = [
    { icon: "🔑", title: t("ob_add_w1"), sub: t("ob_add_w1_sub"), tag: t("ob_recommended") },
    { icon: "👤", title: t("ob_add_w2"), sub: t("ob_add_w2_sub") },
    { icon: "📋", title: t("ob_add_w3"), sub: t("ob_add_w3_sub") },
    { icon: "📄", title: t("ob_add_w4"), sub: t("ob_add_w4_sub") },
  ];
  return (
    <div style={{ width: "100%", maxWidth: 360 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9 }}>
        {ways.map((w, i) => (
          <motion.div key={w.title} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 * i }}
            style={{ ...panel, padding: "14px 13px", position: "relative", border: i === 0 ? `1px solid ${ACCENT}66` : panel.border }}>
            {w.tag && <span style={{ position: "absolute", top: -8, right: 10, fontSize: 9, fontWeight: 900, padding: "2px 7px", borderRadius: 6, background: ACCENT, color: "#07080a" }}>{w.tag}</span>}
            <div style={{ fontSize: 20 }}>{w.icon}</div>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: "#F0F1F6", marginTop: 8 }}>{w.title}</div>
            <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.5)", marginTop: 3, lineHeight: 1.4 }}>{w.sub}</div>
          </motion.div>
        ))}
      </div>
      <div style={{ marginTop: 14, fontSize: 11.5, color: "rgba(255,255,255,0.55)", textAlign: "center", lineHeight: 1.5 }}>{t("ob_add_plan")}</div>
    </div>
  );
}

function SafeVisual() {
  return (
    <div style={{ position: "relative", width: 230, height: 230, display: "flex", alignItems: "center", justifyContent: "center" }}>
      {[230, 180, 130].map((s, i) => (
        <div key={s} style={{ position: "absolute", width: s, height: s, borderRadius: "50%", border: `1px solid ${ACCENT}${["14", "22", "33"][i]}` }} />
      ))}
      <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 20 }}
        style={{ width: 92, height: 92, borderRadius: 26, background: `${ACCENT}18`, border: `1px solid ${ACCENT}55`, boxShadow: `0 0 40px ${ACCENT}25`, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" />
        </svg>
      </motion.div>
    </div>
  );
}

function TourVisual({ t }: { t: (k: string) => string }) {
  const pages = [
    { name: t("home"), desc: t("ob_tour_home"), c: "#60A5FA" },
    { name: t("accounts"), desc: t("ob_tour_accounts"), c: "#A78BFA" },
    { name: "Hub", desc: t("ob_tour_hub"), c: ACCENT },
    { name: "Bootstrapper", desc: t("ob_tour_boot"), c: "#FBBF24" },
    { name: t("settings"), desc: t("ob_tour_settings"), c: "#94A3B8" },
  ];
  return (
    <div style={{ width: "100%", maxWidth: 340, display: "flex", flexDirection: "column", gap: 7 }}>
      {pages.map((p, i) => (
        <motion.div key={p.name} initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.06 * i }}
          style={{ ...panel, display: "flex", alignItems: "center", gap: 12, padding: "10px 13px" }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: p.c, flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: "#F0F1F6" }}>{p.name}</div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.5)", marginTop: 1 }}>{p.desc}</div>
          </div>
        </motion.div>
      ))}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LuArrowLeft, LuArrowRight, LuCheck, LuSparkles, LuX } from "react-icons/lu";
import { useLanguage } from "../context/LanguageContext";

const EVENT_OPEN = "reiya-guided-tour";
const STORAGE_KEY = "reiya_guided_tour_v1";

export const openGuidedTour = () => window.dispatchEvent(new Event(EVENT_OPEN));

interface TourStep {
  id: string;
  route: string;
  selector: string;
  fallbackSelector?: string;
  titleKey: string;
  bodyKey: string;
  shortcut?: string;
}

const STEPS: TourStep[] = [
  {
    id: "sidebar",
    route: "/",
    selector: '[data-tour="sidebar"]',
    titleKey: "tour_s1_title",
    bodyKey: "tour_s1_body",
    shortcut: "↑ / ↓",
  },
  {
    id: "game-search",
    route: "/",
    selector: '[data-tour="game-search"]',
    titleKey: "tour_s2_title",
    bodyKey: "tour_s2_body",
  },
  {
    id: "launch-bar",
    route: "/",
    selector: '[data-tour="launch-bar"]',
    fallbackSelector: '[data-tour="home-main"]',
    titleKey: "tour_s3_title",
    bodyKey: "tour_s3_body",
    shortcut: "Enter",
  },
  {
    id: "windows",
    route: "/",
    selector: '[data-tour="tab-windows"]',
    titleKey: "tour_s4_title",
    bodyKey: "tour_s4_body",
  },
  {
    id: "performance",
    route: "/",
    selector: '[data-tour="tab-performance"]',
    titleKey: "tour_s5_title",
    bodyKey: "tour_s5_body",
  },
  {
    id: "quick-search",
    route: "/",
    selector: '[data-tour="quick-search"]',
    titleKey: "tour_s6_title",
    bodyKey: "tour_s6_body",
    shortcut: "Ctrl + K",
  },
  {
    id: "help",
    route: "/",
    selector: '[data-tour="tour-help"]',
    titleKey: "tour_s7_title",
    bodyKey: "tour_s7_body",
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function GuidedTour() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);

  // Auto-open once for brand-new users right after Onboarding finishes.
  useEffect(() => {
    if (localStorage.getItem(STORAGE_KEY) === "done") return;
    const timer = window.setTimeout(() => {
      setStepIndex(0);
      setOpen(true);
    }, 450);
    return () => clearTimeout(timer);
  }, []);

  // Listen for manual replay trigger from TopBar / QuickSearch / Menu.
  useEffect(() => {
    const start = () => {
      setStepIndex(0);
      setOpen(true);
    };
    window.addEventListener(EVENT_OPEN, start);
    return () => window.removeEventListener(EVENT_OPEN, start);
  }, []);

  const step = STEPS[stepIndex];

  const finish = useCallback(() => {
    localStorage.setItem(STORAGE_KEY, "done");
    setOpen(false);
  }, []);

  const next = useCallback(() => {
    if (stepIndex >= STEPS.length - 1) finish();
    else setStepIndex(i => i + 1);
  }, [stepIndex, finish]);

  const prev = useCallback(() => {
    setStepIndex(i => Math.max(0, i - 1));
  }, []);

  // Ensure we're on the route needed for the current step.
  useEffect(() => {
    if (!open || !step) return;
    if (location.pathname !== step.route) {
      navigate(step.route);
    }
  }, [open, step, location.pathname, navigate]);

  // Measure target element whenever step, route, or viewport size changes.
  const measure = useCallback(() => {
    if (!open || !step) return;
    const el =
      (document.querySelector(step.selector) as HTMLElement | null) ??
      (step.fallbackSelector ? (document.querySelector(step.fallbackSelector) as HTMLElement | null) : null);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      setRect(null);
      return;
    }
    const pad = 6;
    setRect({
      top: Math.max(4, r.top - pad),
      left: Math.max(4, r.left - pad),
      width: Math.min(window.innerWidth - 8, r.width + pad * 2),
      height: Math.min(window.innerHeight - 8, r.height + pad * 2),
    });
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    measure();
    const t1 = window.setTimeout(measure, 120);
    const t2 = window.setTimeout(measure, 320);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, measure, location.pathname]);

  // Keyboard shortcuts while the tour is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); finish(); }
      else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); prev(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, finish, next, prev]);

  if (!open || !step) return null;

  const isLast = stepIndex === STEPS.length - 1;
  const CARD_W = Math.min(350, window.innerWidth - 32);
  const CARD_H_EST = 215;
  const GAP = 14;
  const MARGIN = 16;

  // Pick card placement so it never overlaps the spotlight or clips outside the viewport.
  let cardTop = Math.round((window.innerHeight - CARD_H_EST) / 2);
  let cardLeft = Math.round((window.innerWidth - CARD_W) / 2);

  if (rect) {
    const spaceBelow = window.innerHeight - (rect.top + rect.height);
    const spaceAbove = rect.top;
    const spaceRight = window.innerWidth - (rect.left + rect.width);
    const spaceLeft = rect.left;

    if (spaceBelow >= CARD_H_EST + GAP + MARGIN) {
      cardTop = rect.top + rect.height + GAP;
      cardLeft = rect.left + rect.width / 2 - CARD_W / 2;
    } else if (spaceAbove >= CARD_H_EST + GAP + MARGIN) {
      cardTop = rect.top - CARD_H_EST - GAP;
      cardLeft = rect.left + rect.width / 2 - CARD_W / 2;
    } else if (spaceRight >= CARD_W + GAP + MARGIN) {
      cardTop = rect.top + Math.min(40, rect.height / 4);
      cardLeft = rect.left + rect.width + GAP;
    } else if (spaceLeft >= CARD_W + GAP + MARGIN) {
      cardTop = rect.top + Math.min(40, rect.height / 4);
      cardLeft = rect.left - CARD_W - GAP;
    } else {
      cardTop = Math.round((window.innerHeight - CARD_H_EST) / 2);
      cardLeft = Math.round((window.innerWidth - CARD_W) / 2);
    }

    cardLeft = Math.max(MARGIN, Math.min(window.innerWidth - CARD_W - MARGIN, Math.round(cardLeft)));
    cardTop = Math.max(MARGIN, Math.min(window.innerHeight - CARD_H_EST - MARGIN, Math.round(cardTop)));
  }

  return (
    <div className="tour-root" role="dialog" aria-modal="true" aria-label={t("tour_guide_title")}>
      {/* Clickable dim backdrop (when no spotlight target) */}
      {!rect && <div className="tour-backdrop" onClick={finish} />}

      {/* Spotlight ring with 9999px cutout shadow */}
      {rect && (
        <div
          className="tour-spotlight"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}

      {/* Floating walkthrough card */}
      <div
        className="tour-card"
        style={{ top: cardTop, left: cardLeft, width: CARD_W }}
        onMouseDown={e => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
          <span className="tour-badge">
            <LuSparkles size={12} /> {t("tour_guide_title")} · {stepIndex + 1}/{STEPS.length}
          </span>
          <button className="topbar-icon" style={{ width: 26, height: 26 }} aria-label={t("tour_skip")} title={t("tour_skip")} onClick={finish}>
            <LuX size={13} />
          </button>
        </div>

        <h3 style={{ fontSize: 15.5, fontWeight: 900, color: "var(--t1)", margin: 0, letterSpacing: "-0.2px" }}>
          {t(step.titleKey)}
        </h3>
        <p style={{ fontSize: 12.5, color: "var(--t2)", lineHeight: 1.55, margin: "7px 0 0" }}>
          {t(step.bodyKey)}
        </p>

        {step.shortcut && (
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--t3)" }}>{t("tour_shortcut_label")}:</span>
            <kbd className="topbar-kbd" style={{ fontSize: 11, padding: "2px 7px" }}>{step.shortcut}</kbd>
          </div>
        )}

        {/* Step dots */}
        <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 14 }}>
          {STEPS.map((s, i) => (
            <button
              key={s.id}
              onClick={() => setStepIndex(i)}
              aria-label={`${t("ob_step")} ${i + 1}`}
              style={{
                width: i === stepIndex ? 18 : 6,
                height: 6,
                borderRadius: 99,
                border: "none",
                padding: 0,
                cursor: "pointer",
                background: i === stepIndex ? "var(--accent)" : i < stepIndex ? "var(--g35)" : "var(--g15)",
                transition: "width .2s ease, background .2s ease",
              }}
            />
          ))}
        </div>

        {/* Actions */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 14 }}>
          <button className="btn btn-ghost" style={{ padding: "6px 10px", fontSize: 11.5 }} onClick={finish}>
            {t("tour_skip")}
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {stepIndex > 0 && (
              <button className="btn btn-ghost" style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 11px", fontSize: 11.5 }} onClick={prev}>
                <LuArrowLeft size={12} /> {t("ob_back")}
              </button>
            )}
            <button className="btn btn-primary" style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "6px 13px", fontSize: 11.5 }} onClick={next}>
              {isLast ? (
                <>
                  <LuCheck size={13} /> {t("tour_finish")}
                </>
              ) : (
                <>
                  {t("tour_next")} <LuArrowRight size={12} />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

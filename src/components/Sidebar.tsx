import { useState, useEffect } from "react";
import { NavLink } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { useUpdate } from "../context/UpdateContext";
import { useLanguage } from "../context/LanguageContext";
import RateBanner from "./RateBanner";
import { KofiButton, KofiIcon } from "./KofiButton";
import { UpdateCard } from "./UpdateCard";
import Tooltip from "./ui/Tooltip";
import { LuCrown, LuPalette, LuScrollText, LuSettings } from "react-icons/lu";
import { KOFI_URL } from "../lib/links";

interface RatingStats { average: number; count: number; }

const NAV_GROUPS = [
  { label: "nav_group_play", items: [
    { to: "/",             id: "home",         Icon: IcHome },
    { to: "/accounts",     id: "accounts",     Icon: IcAccounts },
    { to: "/windows",      id: "windows",      Icon: IcWindows },
  ] },
  { label: "nav_group_tools", items: [
    { to: "/account-generator", id: "account_generator", Icon: IcGenerate },
    { to: "/hub",               id: "hub",               Icon: IcHub },
    { to: "/bootstrapper",      id: "bootstrapper",      Icon: IcBootstrapper },
    { to: "/utilities",         id: "utilities",         Icon: IcGrid },
  ] },
  { label: "nav_group_you", items: [
    { to: "/premium",      id: "premium",      Icon: IcPremium },
    { to: "/theme",        id: "theme",        Icon: IcTheme },
    { to: "/settings",     id: "settings",     Icon: IcSettings },
    { to: "/changelog",    id: "changelog",    Icon: IcChangelog },
  ] },
];

export default function Sidebar() {
  const { currentVersion, checking, status, targetVersion } = useUpdate();
  const { t } = useLanguage();
  const hasUpdate = status !== "idle" && !!targetVersion;
  const displayVersion = currentVersion ? `v${currentVersion}` : "v1.0.0";

  const [ratingStats, setRatingStats] = useState<RatingStats | null>(null);
  useEffect(() => {
    let cancelled = false;
    let attempt = 0;

    const tryFetch = () => {
      invoke<RatingStats>("get_rating_stats")
        .then(stats => { if (!cancelled) setRatingStats(stats); })
        .catch(() => {
          attempt += 1;
          if (!cancelled && attempt <= 3) {
            setTimeout(tryFetch, attempt * 3000);
          }
        });
    };
    tryFetch();

    return () => { cancelled = true; };
  }, []);

  const [liveCount, setLiveCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const fetchCount = () => {
      invoke<number>("get_live_count")
        .then(count => { if (!cancelled) setLiveCount(count); })
        .catch(() => {});
    };
    fetchCount();
    const id = setInterval(fetchCount, 30000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem("reiya_sidebar_collapsed") === "true"; } catch { return false; }
  });
  const toggle = () => setCollapsed(c => {
    try { localStorage.setItem("reiya_sidebar_collapsed", String(!c)); } catch { /* ignore */ }
    return !c;
  });
  // Ctrl+B toggles the sidebar (not while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); toggle(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const label = (id: string) => (id === "premium" ? "Premium" : t(id));

  // ── Collapsed: floating rounded icon rail ──
  if (collapsed) {
    return (
      <aside className="app-sidebar app-sidebar--rail" style={{
        width: 76, flexShrink: 0, background: "var(--bg)",
        display: "flex", flexDirection: "column", alignItems: "center", padding: "14px 0", overflow: "hidden",
        transition: "width .2s ease",
      }}>
        <img src="/logo.png" alt="Reiya" style={{ width: 34, height: 34, objectFit: "contain", filter: "var(--logo-filter)", marginBottom: 12 }} />
        <nav aria-label="Main" className="sb-rail" style={{
          display: "flex", flexDirection: "column", alignItems: "center", gap: 4, padding: 8,
          borderRadius: 22, background: "var(--surface)", border: "1px solid var(--border)",
          boxShadow: "0 10px 30px rgba(0,0,0,0.35)", overflowY: "auto", maxHeight: "100%",
        }}>
          {NAV_GROUPS.map((group, gi) => (
            <div key={gi} style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "center" }}>
              {gi > 0 && <div style={{ width: 22, height: 1, background: "var(--border)", margin: "4px 0" }} />}
              {group.items.map(({ to, id, Icon }) => (
                <Tooltip key={to} content={label(id)} position="right">
                  <NavLink
                    to={to}
                    end={to === "/"}
                    aria-label={label(id)}
                    className={({ isActive }) => `sb-rail-item${isActive ? " active" : ""}`}
                  >
                    <Icon />
                  </NavLink>
                </Tooltip>
              ))}
            </div>
          ))}
        </nav>
        <div style={{ flex: 1, minHeight: 10 }} />
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
          <RailUpdateIndicator onClick={toggle} />
          <Tooltip content={t("kofi_sidebar")} position="right">
            <a href={KOFI_URL} target="_blank" rel="noopener noreferrer" aria-label={t("kofi_sidebar")} className="sb-rail-item" style={{ color: "#FF5E5B" }}>
              <KofiIcon size={16} />
            </a>
          </Tooltip>
          <Tooltip content={`${t("sb_expand")} (Ctrl+B)`} position="right">
            <button onClick={toggle} aria-label={t("sb_expand")} className="sb-rail-item"><IcChevron dir="right" /></button>
          </Tooltip>
        </div>
      </aside>
    );
  }

  // ── Expanded ──
  return (
    <aside className="app-sidebar" style={{
      width: 228,
      flexShrink: 0,
      background: "var(--surface)",
      borderRight: "1px solid var(--border)",
      display: "flex",
      flexDirection: "column",
      padding: "16px 12px 14px",
      gap: 2,
      overflow: "hidden",
    }}>
      {/* Brand + collapse */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 4px 14px" }}>
        <img src="/logo.png" alt="Reiya Logo" style={{ width: 36, height: 36, objectFit: "contain", filter: "var(--logo-filter)" }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 900, fontSize: 15, color: "var(--t1)", lineHeight: 1, letterSpacing: "-0.2px" }}>Reiya</div>
          <div style={{ fontSize: 10, color: "var(--t3)", marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t("accounts_manager_title")}</div>
        </div>
        <Tooltip content={`${t("sb_collapse")} (Ctrl+B)`} position="bottom">
          <button onClick={toggle} aria-label={t("sb_collapse")} className="sb-icon-btn"><IcChevron dir="left" /></button>
        </Tooltip>
      </div>

      {/* Navigation */}
      {/* flex 0 1 auto: take the full height the links need (the .scroll class would otherwise split
          the space evenly with the spacer below and hide the last group); still scrolls in short windows. */}
      <nav aria-label="Main" className="scroll" style={{ display: "flex", flexDirection: "column", gap: 2, overflowY: "auto", minHeight: 0, flex: "0 1 auto" }}>
        {NAV_GROUPS.map((group, gi) => (
          <div key={gi} style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: gi > 0 ? 12 : 0 }}>
            <div style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: "0.12em", color: "var(--t3)", padding: "0 12px 4px", textTransform: "uppercase" }}>
              {t(group.label)}
            </div>
            {group.items.map(({ to, id, Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/"}
                className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}
              >
                <span className="nav-icon"><Icon /></span>
                {label(id)}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      {/* Spacer */}
      <div style={{ flex: 1, minHeight: 12 }} />

      {/* Update progress (only while an update is available/downloading/ready) */}
      <UpdateCard />

      {/* Support */}
      <KofiButton />

      {/* Socials */}
      <div style={{ display: "flex", gap: 4, padding: "0 2px", marginBottom: 10 }}>
        {SOCIALS.map(({ label, href, Icon, color }) => (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title={label}
            aria-label={label}
            className="social-link"
            style={{ ["--social" as string]: color }}
          >
            <Icon />
          </a>
        ))}
      </div>

      {/* Rate this app */}
      <RateBanner onRated={setRatingStats} />

      {/* Version pill */}
      <div style={{
        padding: "8px 10px",
        background: hasUpdate ? "rgba(251,146,60,0.07)" : "var(--surface-2)",
        borderRadius: 10,
        border: hasUpdate ? "1px solid rgba(251,146,60,0.35)" : "1px solid var(--border)",
        display: "flex", alignItems: "center", justifyContent: "space-between",
        transition: "all .2s",
      }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, color: "var(--t2)" }}>{displayVersion}</div>
          <div style={{ fontSize: 9, marginTop: 1, color: hasUpdate ? "#fb923c" : "var(--t3)" }}>
            {checking
              ? t("checking")
              : hasUpdate
                ? t("update_available")
                : t("up_to_date")}
          </div>
        </div>
        {hasUpdate ? (
          <span style={{ fontSize: 9, padding: "2px 7px", borderRadius: 6, fontWeight: 800, color: "#fb923c", background: "rgba(251,146,60,0.15)", border: "1px solid rgba(251,146,60,0.35)" }}>
            ↑ v{targetVersion}
          </span>
        ) : (
          <span className="chip chip-green" style={{ fontSize: 9, padding: "2px 7px" }}>●  {t("live")}</span>
        )}
      </div>

      {/* Community stats */}
      {(ratingStats || liveCount !== null) && (
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap",
          fontSize: 10, color: "var(--t3)", fontWeight: 600, marginTop: 8,
        }}>
          {ratingStats && (ratingStats.count > 0 ? (
            <span><span style={{ color: "var(--amber)" }}>★</span> {ratingStats.average.toFixed(1)} · {ratingStats.count} {t("ratings")}</span>
          ) : (
            <span>{t("no_ratings_yet")}</span>
          ))}
          {liveCount !== null && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--green)" }} />
              {liveCount} {t("online_now")}
            </span>
          )}
        </div>
      )}
    </aside>
  );
}

/** Collapsed rail: a ring showing update progress (or a dot when ready). Click expands the sidebar. */
function RailUpdateIndicator({ onClick }: { onClick: () => void }) {
  const { t } = useLanguage();
  const { status, progress, targetVersion } = useUpdate();
  if (status === "idle") return null;
  const ready = status === "ready" || status === "installing";
  const failed = status === "error";
  const color = ready ? "#22C55E" : failed ? "#F87171" : "#60A5FA";
  const pct = ready ? 100 : Math.max(0, Math.min(100, progress.percent));
  const r = 13, c = 2 * Math.PI * r;
  const tip = ready ? t("updc_ready").replace("{v}", targetVersion)
    : failed ? t("updc_failed")
    : `${t("updc_available").replace("{v}", targetVersion)} · ${Math.round(pct)}%`;
  return (
    <Tooltip content={tip} position="right">
      <button onClick={onClick} aria-label={tip} className="sb-rail-item" style={{ position: "relative" }}>
        <svg width="32" height="32" viewBox="0 0 32 32" style={{ position: "absolute", inset: 0, margin: "auto" }}>
          <circle cx="16" cy="16" r={r} fill="none" stroke="var(--border)" strokeWidth="3" />
          <circle cx="16" cy="16" r={r} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round"
            strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform="rotate(-90 16 16)" style={{ transition: "stroke-dashoffset .3s" }} />
        </svg>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          {ready ? <polyline points="20 6 9 17 4 12" /> : failed ? <><line x1="12" y1="7" x2="12" y2="13" /><line x1="12" y1="17" x2="12" y2="17" /></> : <><line x1="12" y1="5" x2="12" y2="19" /><polyline points="19 12 12 19 5 12" /></>}
        </svg>
      </button>
    </Tooltip>
  );
}

function IcChevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <line x1="9" y1="4" x2="9" y2="20" />
      {dir === "left" ? <polyline points="16 10 13 12 16 14" /> : <polyline points="13 10 16 12 13 14" />}
    </svg>
  );
}

/* ── Socials config — update hrefs to real links ── */
const SOCIALS = [
  {
    label: "Discord",
    href: "https://discord.gg/F4sAf6z8Ph",
    color: "#5865F2",
    Icon: () => (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
        <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/>
      </svg>
    ),
  },
  {
    label: "YouTube",
    href: "https://www.youtube.com/@SeisenHub",
    color: "#FF0000",
    Icon: () => (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
      </svg>
    ),
  },
  {
    label: "TikTok",
    href: "https://www.tiktok.com/@seisen.hub",
    color: "#EE1D52",
    Icon: () => (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.18 8.18 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z"/>
      </svg>
    ),
  },
  {
    label: "Website",
    href: "https://seisen.store/",
    color: "#34D399",
    Icon: () => (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
    ),
  },
  {
    label: "Ko-fi",
    href: KOFI_URL,
    color: "#FF5E5B",
    Icon: () => <KofiIcon size={13} />,
  },
];

/* ── Nav icons ── */
function IcHome() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M2 6.8L8 2l6 4.8V14a1 1 0 01-1 1H3a1 1 0 01-1-1V6.8z"/></svg>;
}
function IcAccounts() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="6" cy="5.5" r="2.5"/><path d="M1 14c0-2.5 2-4 5-4s5 1.5 5 4"/><path d="M11.5 2.5a2.5 2.5 0 010 5M15 14c0-2-1.5-3.3-3.5-3.7"/></svg>;
}
function IcWindows() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="1.5" y="2.5" width="13" height="9" rx="1.5"/><path d="M5.5 14h5M8 11.5V14"/></svg>;
}
function IcHub() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><polygon points="8,1.5 10.2,6 15,6.5 11.5,10 12.5,15 8,12.5 3.5,15 4.5,10 1,6.5 5.8,6"/></svg>;
}
function IcGrid() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.5"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1.5"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1.5"/><rect x="9" y="9" width="5.5" height="5.5" rx="1.5"/></svg>;
}
function IcBootstrapper() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2v8M5 7l3 3 3-3"/><rect x="2" y="12" width="12" height="2" rx="1"/></svg>;
}
// Lucide icons (via react-icons) drawn at the same weight as the hand-made nav icons above.
const NAV_ICON = { size: 15, strokeWidth: 2.4 } as const;
function IcPremium() {
  return <LuCrown {...NAV_ICON} />;
}
function IcTheme() {
  return <LuPalette {...NAV_ICON} />;
}
function IcSettings() {
  return <LuSettings {...NAV_ICON} />;
}
function IcChangelog() {
  return <LuScrollText {...NAV_ICON} />;
}
function IcGenerate() {
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="8" cy="8" r="6.5"/><path d="M5.5 8h5M8 5.5v5"/></svg>;
}

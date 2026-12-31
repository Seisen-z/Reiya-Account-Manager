import { useState, useEffect, useRef, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FaDiscord, FaTiktok, FaYoutube } from "react-icons/fa6";
import {
  LuCheck, LuChevronDown, LuCircleHelp, LuCrown, LuDownload, LuGamepad2, LuGauge, LuRefreshCw, LuGlobe, LuHeart, LuHouse, LuLayoutGrid, LuMonitor,
  LuPalette, LuScrollText, LuSearch, LuSettings, LuSparkles, LuUserPlus, LuUsers, LuWrench,
} from "react-icons/lu";
import type { IconType } from "react-icons";
import { useUpdate } from "../context/UpdateContext";
import { useLanguage } from "../context/LanguageContext";
import RateBanner from "./RateBanner";
import Tooltip from "./ui/Tooltip";
import { openKofi } from "./KofiButton";
import { openQuickSearch } from "./QuickSearch";
import { openGuidedTour } from "./GuidedTour";
import { isWrappedSeason, openReiyaWrapped, recapYear } from "../lib/recap";

interface RatingStats { average: number; count: number; }
interface NavEntry { to: string; id: string; Icon: IconType; }

const MAIN_TABS: NavEntry[] = [
  { to: "/",                  id: "home",              Icon: LuHouse },
  { to: "/accounts",          id: "accounts",          Icon: LuUsers },
  { to: "/windows",           id: "windows",           Icon: LuMonitor },
  { to: "/performance",       id: "performance",       Icon: LuGauge },
  { to: "/account-generator", id: "account_generator", Icon: LuUserPlus },
];

const TOOL_TABS: NavEntry[] = [
  { to: "/bootstrapper", id: "bootstrapper", Icon: LuDownload },
  { to: "/utilities",    id: "utilities",    Icon: LuLayoutGrid },
];

const SIDE_TABS: NavEntry[] = [
  { to: "/premium",   id: "premium",   Icon: LuCrown },
  { to: "/theme",     id: "theme",     Icon: LuPalette },
  { to: "/changelog", id: "changelog", Icon: LuScrollText },
];

const SETTINGS_TAB: NavEntry = { to: "/settings", id: "settings", Icon: LuSettings };

export const ALL_TABS = [...MAIN_TABS, ...TOOL_TABS, SETTINGS_TAB, ...SIDE_TABS];

const DISCORD_URL = "https://discord.gg/F4sAf6z8Ph";

const LINKS: { label: string; href: string; Icon: IconType }[] = [
  { label: "YouTube", href: "https://www.youtube.com/@SeisenHub", Icon: FaYoutube },
  { label: "TikTok",  href: "https://www.tiktok.com/@seisen.hub", Icon: FaTiktok },
  { label: "Website", href: "https://seisen.store/",              Icon: LuGlobe },
];

const open = (url: string) => { void openUrl(url).catch(() => window.open(url, "_blank", "noopener")); };

/** Window title bar and main navigation in one strip. */
export default function TopBar() {
  const win = getCurrentWindow();
  const { currentVersion, checking, status, targetVersion, progress, checkNow, startUpdate, openModal } = useUpdate();
  const { t } = useLanguage();
  const { pathname } = useLocation();
  const hasUpdate = status !== "idle" && !!targetVersion;
  const isDownloading = status === "downloading" || status === "verifying";
  const isReady = status === "ready" && !!targetVersion;
  const label = (id: string) => (id === "premium" ? "Premium" : t(id));

  const [ratingStats, setRatingStats] = useState<RatingStats | null>(null);
  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    const tryFetch = () => {
      invoke<RatingStats>("get_rating_stats")
        .then(stats => { if (!cancelled) setRatingStats(stats); })
        .catch(() => {
          attempt += 1;
          if (!cancelled && attempt <= 3) setTimeout(tryFetch, attempt * 3000);
        });
    };
    tryFetch();
    return () => { cancelled = true; };
  }, []);

  const [live, setLive] = useState<{ online: number; running: number | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const fetchCount = () => {
      if (document.hidden) return;
      invoke<{ online: number; running: number | null }>("get_live_count")
        .then(count => { if (!cancelled) setLive(count); })
        .catch(() => {});
    };
    fetchCount();
    const id = setInterval(fetchCount, 30000);
    const onVis = () => { if (!document.hidden) fetchCount(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { cancelled = true; clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, []);

  // Drag the window from any empty part of the bar.
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("a, button, [role='menu']")) return;
    if (e.detail === 2) void win.toggleMaximize();
    else void win.startDragging();
  };

  const toolActive = TOOL_TABS.some(tab => tab.to === pathname);

  return (
    <header className="app-titlebar topbar" onMouseDown={onMouseDown}>
      {/* Brand, community */}
      <div className="topbar-side">
        <Menu
          label="Reiya"
          align="left"
          trigger={
            <>
              <img src="/logo.png" alt="" style={{ width: 24, height: 24, objectFit: "contain", filter: "var(--logo-filter)" }} />
              <span style={{ fontSize: 14, fontWeight: 900, letterSpacing: "-0.2px", color: "var(--t1)" }}>Reiya</span>
              <LuChevronDown size={13} />
            </>
          }
          triggerClass="topbar-brand"
        >
          {close => (
            <>
              <button role="menuitem" className="topbar-menu-item" onClick={() => { close(); openReiyaWrapped(); }}>
                <LuSparkles size={14} /> {t("wrap_menu_label").replace("{year}", String(recapYear()))}
              </button>
              <button role="menuitem" className="topbar-menu-item" onClick={() => { close(); openGuidedTour(); }}>
                <LuCircleHelp size={14} /> {t("tour_guide_title")}
              </button>
              {LINKS.map(({ label: name, href, Icon }) => (
                <button key={name} role="menuitem" className="topbar-menu-item" onClick={() => { close(); open(href); }}>
                  <Icon size={14} /> {name}
                </button>
              ))}
              <div className="topbar-menu-note">
                <div>
                  {currentVersion ? `v${currentVersion}` : "v1.0.0"} · {checking ? t("checking") : hasUpdate ? t("update_available") : t("up_to_date")}
                </div>
                {ratingStats && (
                  <div>
                    {ratingStats.count > 0
                      ? <>★ {ratingStats.average.toFixed(1)} · {ratingStats.count} {t("ratings")}</>
                      : t("no_ratings_yet")}
                  </div>
                )}
              </div>
            </>
          )}
        </Menu>
        {live && (
          <Tooltip content={`${live.online} ${t("online_now")}`} position="bottom">
            <span className="topbar-live">
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--green)" }} />
              {live.online}
            </span>
          </Tooltip>
        )}
        {live && live.running !== null && (
          <Tooltip content={t("running_everywhere").replace("{n}", String(live.running))} position="bottom">
            <span className="topbar-live"><LuGamepad2 size={14} /> {live.running}</span>
          </Tooltip>
        )}
        <span className="topbar-sep" />
        <Tooltip content="Discord" position="bottom">
          <button className="topbar-icon" aria-label="Discord" onClick={() => open(DISCORD_URL)}><FaDiscord size={16} /></button>
        </Tooltip>
        <button className="topbar-text" onClick={openKofi} title={t("kofi_tip")} aria-label={t("kofi_sidebar")}>
          <LuHeart size={14} /> <span className="topbar-hide-narrow">{t("kofi_sidebar")}</span>
        </button>
      </div>

      {/* Main tabs */}
      <nav aria-label="Main" className="topbar-tabs">
        {MAIN_TABS.map(tab => <Tab key={tab.to} {...tab} label={label(tab.id)} />)}
        <Menu
          label={t("nav_group_tools")}
          align="center"
          triggerClass={`topbar-tab${toolActive ? " active" : ""}`}
          trigger={
            <>
              <LuWrench size={16} />
              {toolActive && <span className="topbar-tab-label">{t("nav_group_tools")}</span>}
            </>
          }
        >
          {close => TOOL_TABS.map(({ to, id, Icon }) => (
            <NavLink key={to} to={to} role="menuitem" onClick={close} className={({ isActive }) => `topbar-menu-item${isActive ? " active" : ""}`}>
              <Icon size={14} /> {label(id)}
            </NavLink>
          ))}
        </Menu>
        <Tab {...SETTINGS_TAB} label={label(SETTINGS_TAB.id)} />
      </nav>

      {/* Secondary pages, update, window controls */}
      <div className="topbar-side topbar-side--right">
        {isWrappedSeason() && (
          <Tooltip content={t("wrap_topbar_tip").replace("{year}", String(recapYear()))} position="bottom">
            <button className="topbar-wrapped" onClick={openReiyaWrapped}>
              <LuSparkles size={12} />
              <span className="topbar-hide-narrow">{t("wrap_topbar_pill").replace("{year}", String(recapYear()))}</span>
            </button>
          </Tooltip>
        )}
        <button
          className={`topbar-status${isReady ? " is-ready" : hasUpdate ? " has-update" : ""}`}
          disabled={checking || status === "installing"}
          title={
            isReady ? t("updc_ready_body")
              : isDownloading ? `${t("ui_downloading").replace("{1}", String(Math.floor(progress.percent)))} · ${t("updc_keep_using")}`
              : hasUpdate ? t("update_tip").replace("{v}", targetVersion ?? "")
              : t("update_check_tip").replace("{v}", currentVersion ?? "")
          }
          onClick={() => {
            if (isDownloading || isReady) openModal();
            else if (hasUpdate) startUpdate();
            else void checkNow();
          }}
        >
          {isDownloading
            ? <LuRefreshCw size={13} style={{ animation: "spin 1s linear infinite" }} />
            : isReady ? <LuDownload size={13} />
            : hasUpdate ? <LuDownload size={13} />
            : checking ? <LuRefreshCw size={13} style={{ animation: "spin 1s linear infinite" }} />
            : <LuCheck size={13} />}
          <span className="topbar-hide-narrow">
            {status === "downloading"
              ? t("ui_downloading").replace("{1}", String(Math.floor(progress.percent)))
              : status === "verifying" ? t("upd_verifying")
              : isReady ? t("updc_ready").replace("{v}", targetVersion)
              : hasUpdate ? `${t("update_btn")} v${targetVersion}`
              : checking ? t("checking")
              : t("up_to_date")}
          </span>
        </button>
        <Tooltip content={`${t("search_quick")} (Ctrl+K)`} position="bottom">
          <button
            className="topbar-search"
            data-tour="quick-search"
            aria-label={`${t("search_quick")} (Ctrl+K)`}
            onClick={openQuickSearch}
          >
            <LuSearch size={13} />
            <span className="topbar-hide-narrow">{t("search_btn_label")}</span>
            <kbd className="topbar-kbd">Ctrl+K</kbd>
          </button>
        </Tooltip>
        <Tooltip content={t("tour_guide_tip")} position="bottom">
          <button
            className="topbar-icon"
            data-tour="tour-help"
            aria-label={t("tour_guide_title")}
            onClick={openGuidedTour}
          >
            <LuCircleHelp size={16} />
          </button>
        </Tooltip>
        {SIDE_TABS.map(({ to, id, Icon }) => (
          <Tooltip key={to} content={label(id)} position="bottom">
            <NavLink to={to} aria-label={label(id)} className={({ isActive }) => `topbar-icon${isActive ? " active" : ""}`}>
              <Icon size={16} />
            </NavLink>
          </Tooltip>
        ))}
        <span className="topbar-sep" />
        <button className="topbar-win" aria-label={t("win_minimize")} title={t("win_minimize")} onClick={() => win.minimize()}>
          <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.2"><line x1="1" y1="5" x2="9" y2="5" /></svg>
        </button>
        <button className="topbar-win" aria-label={t("win_maximize")} title={t("win_maximize")} onClick={() => win.toggleMaximize()}>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
        </button>
        <button className="topbar-win topbar-win--close" aria-label={t("close_btn")} title={t("close_btn")} onClick={() => win.close()}>
          <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.2"><line x1="2" y1="2" x2="8" y2="8" /><line x1="8" y1="2" x2="2" y2="8" /></svg>
        </button>
      </div>

      {/* Occasional "rate this app" card, floating bottom right */}
      <div className="topbar-rate" onMouseDown={e => e.stopPropagation()}>
        <RateBanner onRated={setRatingStats} />
      </div>
    </header>
  );
}

function Tab({ to, id, Icon, label }: NavEntry & { label: string }) {
  const { pathname } = useLocation();
  const active = pathname === to;
  const link = (
    <NavLink to={to} end data-tour={`tab-${id}`} aria-label={label} className={`topbar-tab${active ? " active" : ""}`}>
      <Icon size={16} />
      {active && <span className="topbar-tab-label">{label}</span>}
    </NavLink>
  );
  // The active tab already shows its name.
  return active ? link : <Tooltip content={label} position="bottom">{link}</Tooltip>;
}

function Menu({ label, trigger, triggerClass, align, children }: {
  label: string;
  trigger: ReactNode;
  triggerClass: string;
  align: "left" | "center";
  children: (close: () => void) => ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const outside = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", outside, true); document.removeEventListener("keydown", esc); };
  }, [isOpen]);
  return (
    <div ref={ref} style={{ position: "relative", display: "flex" }}>
      <button className={triggerClass} aria-label={label} aria-haspopup="menu" aria-expanded={isOpen} onClick={() => setOpen(v => !v)}>
        {trigger}
      </button>
      {isOpen && (
        <div role="menu" className={`topbar-menu topbar-menu--${align}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

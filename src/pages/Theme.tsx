import { useLanguage } from "../context/LanguageContext";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { THEMES, useTheme, type Theme } from "../context/ThemeContext";
import { useToast } from "../components/Toast";

import { getHolidayEvents, getActiveHoliday, lunarNewYearDate, nextLocalDay, type HolidayEvent } from "../context/seasonalTheme";

type Tab = "dark" | "light" | "seasonal";

const holidayDateOptions: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };

function formatHolidayDates({ start, end }: HolidayEvent) {
  const first = start.toLocaleDateString(undefined, holidayDateOptions);
  if (nextLocalDay(start).getTime() === end.getTime()) return first;
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
  return `${first} – ${last.toLocaleDateString(undefined, holidayDateOptions)}`;
}

export default function ThemePage() {
  const { t } = useLanguage();
  const { activeTheme, setTheme, automatic, useAutomaticTheme, calendarDate } = useTheme();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(() =>
    activeTheme.seasonal ? "seasonal" : activeTheme.category
  );
  const year = calendarDate.getFullYear();
  const holiday = getActiveHoliday(calendarDate);
  const schedule = getHolidayEvents(year);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleSelect = async (theme: Theme) => {
    if (theme.id === activeTheme.id && !automatic) return;
    setTheme(theme);
    setSaving(true); setSaved(false);
    try {
      await invoke("save_settings", {
        settings: { ThemeName: theme.id, AccentColor: theme.vars["--accent"] },
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (e) {
      toast.error(t("ui_failed_to_save_theme").replace("{1}", String(e)));
    } finally { setSaving(false); }
  };

  const filtered = THEMES.filter(theme => tab === "seasonal" ? theme.seasonal : !theme.seasonal && theme.category === tab);
  const sections: [Tab, string][] = [["dark", t("ui_dark")], ["light", t("ui_light")], ["seasonal", t("ui_seasonal")]];

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label={t("ui_theme_categories")}>
        {sections.map(([id, label]) => (
          <button key={id} className={`settings-nav-item ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      <div className="settings-body scroll" style={{ flex: 1, overflowY: "auto" }}>
        <div className="settings-head">
          <div>
            <h1>{t("theme")}</h1>
            <p>{t("ui_changes_apply_straight_away")}</p>
          </div>
          <span className="row-desc" role="status">{saving ? t("saving") : saved ? t("ui_saved") : activeTheme.name}</span>
        </div>

        <div className="settings-group">
          <div className="setting-row">
            <div style={{ minWidth: 0 }}>
              <div className="row-title">{t("ui_holiday_themes")}</div>
              <div className="row-desc">{automatic ? (holiday ? t("ui_is_on_now").replace("{1}", String(holiday.name)) : t("ui_switches_for_holidays_then_back_to")) : t("ui_off_your_chosen_theme_stays_during")}</div>
            </div>
            <div className="row-actions">
              <button className="btn btn-ghost" onClick={useAutomaticTheme} disabled={automatic}>{automatic ? t("ui_on") : t("ui_turn_on")}</button>
            </div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 14 }}>
          {filtered.map(theme => (
            <ThemeCard key={theme.id} theme={theme} active={activeTheme.id === theme.id} onSelect={() => handleSelect(theme)} />
          ))}
        </div>

        {tab === "seasonal" && (
          <section>
            <h2 style={{ fontSize: 13, fontWeight: 800, marginBottom: 4 }}>{t("ui_holiday_dates").replace("{1}", String(year))}</h2>
            {schedule.map(event => (
              <div key={event.name} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderBottom: "1px solid var(--border)", fontSize: 12 }}>
                <span>{event.name}</span>
                <span style={{ color: "var(--t2)" }}>{formatHolidayDates(event)}</span>
              </div>
            ))}
            <p className="row-desc" style={{ marginTop: 10 }}>{t("ui_uses_your_computers_local_date_lunar")}</p>
            {!lunarNewYearDate(year) && <p className="row-desc">{t("ui_lunar_new_year_automatic_dates_cover")}</p>}
          </section>
        )}
      </div>
    </div>
  );
}

/** Mini thematic vector decoration for seasonal theme preview cards. */
function SeasonalCardArt({ id, accent, accent2 }: { id: string; accent: string; accent2: string }) {
  if (id === "new-year") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        <g stroke={accent} strokeWidth="1.2" strokeLinecap="round" opacity="0.65">
          {[0, 45, 90, 135, 180, 225, 270, 315].map(deg => {
            const rad = (deg * Math.PI) / 180;
            return <line key={deg} x1={134 + Math.cos(rad) * 5} y1={32 + Math.sin(rad) * 5} x2={134 + Math.cos(rad) * 16} y2={32 + Math.sin(rad) * 16} />;
          })}
        </g>
        <g stroke={accent2} strokeWidth="1" strokeLinecap="round" opacity="0.5">
          {[22, 82, 142, 202, 262, 322].map(deg => {
            const rad = (deg * Math.PI) / 180;
            return <line key={deg} x1={154 + Math.cos(rad) * 3} y1={62 + Math.sin(rad) * 3} x2={154 + Math.cos(rad) * 10} y2={62 + Math.sin(rad) * 10} />;
          })}
        </g>
        <path d="M90 104V86h12v18M104 104V76h14v28M121 104V82h11v22M135 104V70h15v34M153 104V84h14v20" fill="rgba(0,0,0,0.45)" />
      </svg>
    );
  }
  if (id === "christmas") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        <path d="M0 0h180v34c-40 16-80-8-120 8-24 10-44 6-60 0z" fill={accent2} opacity="0.12" />
        <g stroke="#ffffff" strokeWidth="1.1" opacity="0.55">
          <path d="M138 22v14M131 29h14M133 24l10 10M143 24l-10 10" />
          <path d="M158 50v10M153 55h10M154.5 51.5l7 7M161.5 51.5l-7 7" />
        </g>
        <path d="M112 104l14-26 14 26M134 104l18-34 18 34" fill="rgba(0,0,0,0.42)" />
      </svg>
    );
  }
  if (id === "halloween") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        <circle cx="144" cy="30" r="14" fill={accent} opacity="0.35" />
        <circle cx="144" cy="30" r="24" fill={accent} opacity="0.1" />
        <path d="M116 42q5-6 10 0q5-6 10 0q-5 3-10 6q-5-3-10-6z" fill="rgba(0,0,0,0.55)" />
        <circle cx="122" cy="76" r="2.2" fill={accent} opacity="0.6" />
        <circle cx="154" cy="68" r="1.8" fill={accent2} opacity="0.5" />
      </svg>
    );
  }
  if (id === "lunar-new-year") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        <circle cx="142" cy="42" r="24" fill={accent} opacity="0.14" />
        <ellipse cx="142" cy="42" rx="10" ry="13" fill={accent2} opacity="0.7" />
        <ellipse cx="142" cy="44" rx="5" ry="7" fill={accent} opacity="0.85" />
        <rect x="137" y="28" width="10" height="2" fill={accent} />
        <rect x="138" y="54" width="8" height="2" fill={accent} />
        <line x1="142" y1="56" x2="142" y2="66" stroke={accent} strokeWidth="1.2" opacity="0.7" />
      </svg>
    );
  }
  if (id === "valentine") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        <path d="M142 48c-8-7-14-12-14-18a8 8 0 0 1 14-5 8 8 0 0 1 14 5c0 6-6 11-14 18z" fill={accent} opacity="0.48" />
        <path d="M120 74c-4-4-8-7-8-10a4.5 4.5 0 0 1 8-3 4.5 4.5 0 0 1 8 3c0 3-4 6-8 10z" fill={accent2} opacity="0.35" />
      </svg>
    );
  }
  if (id === "st-patrick") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        <path d="M96 92a46 46 0 0 1 78-30" fill="none" stroke="#facc15" strokeWidth="3.5" opacity="0.22" />
        <path d="M101 92a41 41 0 0 1 70-26" fill="none" stroke={accent} strokeWidth="3.5" opacity="0.32" />
        <g transform="translate(142 54)" fill={accent} opacity="0.58">
          <circle cx="-6" cy="-5" r="6" />
          <circle cx="6" cy="-5" r="6" />
          <circle cx="-6" cy="6" r="6" />
          <circle cx="6" cy="6" r="6" />
          <path d="M0 8q3 8 6 12" stroke={accent} strokeWidth="2" fill="none" strokeLinecap="round" />
        </g>
        <circle cx="118" cy="36" r="2" fill={accent2} opacity="0.7" />
        <circle cx="160" cy="30" r="1.6" fill={accent2} opacity="0.6" />
      </svg>
    );
  }
  if (id === "easter") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        <path d="M0 104V82q48-22 96-4t84-8v34z" fill="rgba(0,0,0,0.34)" />
        {/* Decorated Easter egg */}
        <g transform="translate(142 56)">
          <path d="M0-18c9 0 14 11 13 21c-1 9-6 14-13 14s-12-5-13-14c-1-10 4-21 13-21z" fill={accent} opacity="0.55" />
          <path d="M-11 0l5-5l6 5l6-5l5 5" fill="none" stroke="#ffffff" strokeWidth="1.6" opacity="0.65" />
          <circle cx="0" cy="-9" r="2" fill={accent2} opacity="0.8" />
        </g>
        {/* Tiny spring butterfly */}
        <g transform="translate(114 32)" fill={accent2} opacity="0.6">
          <ellipse cx="-4" cy="-2" rx="4.5" ry="3" transform="rotate(-20 -4 -2)" />
          <ellipse cx="4" cy="-2" rx="4.5" ry="3" transform="rotate(20 4 -2)" />
          <ellipse cx="-3" cy="2.5" rx="3" ry="2.2" />
          <ellipse cx="3" cy="2.5" rx="3" ry="2.2" />
        </g>
      </svg>
    );
  }
  if (id === "earth-day") {
    return (
      <svg viewBox="0 0 180 104" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        {/* Orbital Earth horizon */}
        <circle cx="136" cy="128" r="68" fill={accent2} opacity="0.16" />
        <circle cx="136" cy="128" r="60" fill="rgba(12, 46, 62, 0.72)" stroke={accent} strokeWidth="1.8" strokeOpacity="0.65" />
        <path d="M88 84a66 66 0 0 1 88-8" fill="none" stroke={accent2} strokeWidth="1" strokeDasharray="3 4" opacity="0.45" />
        <circle cx="150" cy="64" r="2.2" fill="#e0f2fe" opacity="0.85" />
        {/* Floating glowing leaf */}
        <path d="M116 32q10 8 0 18q-10-10 0-18z" fill={accent} opacity="0.52" transform="rotate(22 116 41)" />
      </svg>
    );
  }
  return null;
}

/** A small window drawn in the theme's own colours. */
function ThemeCard({ theme, active, onSelect }: { theme: Theme; active: boolean; onSelect: () => void }) {
  const v = theme.vars;
  return (
    <button aria-label={`${theme.name} theme`} aria-pressed={active} onClick={onSelect}
      style={{ background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "start", color: "var(--t1)", font: "inherit" }}>
      <div style={{
        position: "relative", height: 104, borderRadius: 12, overflow: "hidden",
        background: theme.seasonal
          ? `radial-gradient(ellipse 80% 60% at 85% 0%, ${v["--accent"]}26 0%, transparent 70%), radial-gradient(ellipse 60% 50% at 15% 100%, ${(v["--accent-2"] || v["--accent"])}18 0%, transparent 70%), ${v["--bg"]}`
          : v["--bg"],
        border: `2px solid ${active ? "var(--accent)" : "var(--border)"}`,
      }}>
        {theme.seasonal && (
          <SeasonalCardArt id={theme.id} accent={v["--accent"]} accent2={v["--accent-2"] || v["--accent"]} />
        )}
        <div style={{ position: "absolute", left: 10, right: 10, top: 10, height: 14, borderRadius: 5, background: v["--surface-2"] }} />
        <div style={{ position: "absolute", left: 10, top: 32, width: "45%", height: 5, borderRadius: 3, background: v["--t1"] }} />
        <div style={{ position: "absolute", left: 10, top: 44, width: "65%", height: 5, borderRadius: 3, background: v["--t3"] }} />
        <div style={{ position: "absolute", left: 10, bottom: 10, width: 52, height: 18, borderRadius: 5, background: v["--accent"] }} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
        <span className={`row-radio ${active ? "on" : ""}`} />
        <span style={{ fontSize: 12.5, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{theme.name}</span>
      </div>
    </button>
  );
}

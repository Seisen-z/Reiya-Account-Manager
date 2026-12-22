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

/** A small window drawn in the theme's own colours. */
function ThemeCard({ theme, active, onSelect }: { theme: Theme; active: boolean; onSelect: () => void }) {
  const v = theme.vars;
  return (
    <button aria-label={`${theme.name} theme`} aria-pressed={active} onClick={onSelect}
      style={{ background: "none", border: "none", padding: 0, cursor: "pointer", textAlign: "start", color: "var(--t1)", font: "inherit" }}>
      <div style={{ position: "relative", height: 104, borderRadius: 12, overflow: "hidden", background: v["--bg"], border: `2px solid ${active ? "var(--accent)" : "var(--border)"}` }}>
        {theme.artwork && <img src={theme.artwork} alt="" style={{ position: "absolute", bottom: 0, right: 0, width: "100%", pointerEvents: "none" }} />}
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

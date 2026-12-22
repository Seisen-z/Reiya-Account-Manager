import { Children, isValidElement, useState, useEffect, useRef, useCallback, type ReactElement, type ReactNode } from "react";
import { UpdateSettings } from "../components/UpdateWatcher";
import { invoke } from "@tauri-apps/api/core";
import { LANGUAGES, useLanguage } from "../context/LanguageContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmDialog";
import { SettingRow, ToggleSwitch, NumberInput, TextInput, SelectInput } from "../components/SettingControls";
import { useLocation, useNavigate } from "react-router-dom";
import { applyDisplay, TEXT_SIZES } from "../lib/display";
import { createSettingsSaver } from "../lib/settings";
import {
  CheckIcon, LoaderIcon, SearchIcon, GamepadIcon, WatchIcon,
  BellIcon, ShieldIcon, SettingsIcon,
} from "../components/Icons";

const TABS = [
  { id: "app",       label: "app_tab",        Icon: SettingsIcon, 
    desc: "app_tab_desc" },
  { id: "client",    label: "client_tab",     Icon: GamepadIcon,  
    desc: "client_tab_desc" },
  { id: "watchdog",  label: "watchdog_tab",   Icon: WatchIcon,    
    desc: "watchdog_tab_desc" },
  { id: "alerts",    label: "alerts_tab",     Icon: BellIcon,     
    desc: "alerts_tab_desc" },
] as const;

type TabId = typeof TABS[number]["id"];

type Section = {
  id: string;
  title: string;
  fields: (s: any, u: (k: string, v: any) => void, t: (key: string) => string) => ReactElement<{ children: ReactNode }>;
};

const APP_SECTIONS: Section[] = [
  {
    id: "app-options", title: "app_options",
    fields: (s, u, t) => (<>
      <SettingRow label={t("check_for_updates")} desc={t("check_for_updates_desc")}><ToggleSwitch label={t("check_for_updates")} value={s.CheckForUpdates} onChange={v => u("CheckForUpdates", v)} /></SettingRow>
      <SettingRow label={t("run_on_startup")} desc={t("run_on_startup_desc")}><ToggleSwitch label={t("run_on_startup")} value={s.RunOnStartup} onChange={v => u("RunOnStartup", v)} /></SettingRow>
      <SettingRow label={t("minimize_to_tray")} desc={t("minimize_to_tray_desc")}><ToggleSwitch label={t("minimize_to_tray")} value={s.MinimizeToTray} onChange={v => u("MinimizeToTray", v)} /></SettingRow>
    </>),
  },
  {
    id: "ui", title: "ui_pref",
    fields: (s, u, t) => (<>
      <SettingRow label={t("lang_label")} desc={t("lang_label_desc")}>
        <SelectInput label={t("lang_label")} value={LANGUAGES.some(l => l.value === s.Language) ? s.Language : "en"} onChange={v => u("Language", v)} options={LANGUAGES} />
      </SettingRow>
      <SettingRow label={t("text_size")} desc={t("text_size_desc")}>
        <SelectInput label={t("text_size")} value={String(s.TextSize)} onChange={v => u("TextSize", v)} options={TEXT_SIZES.map(v => ({ value: v, label: `${v}%` }))} />
      </SettingRow>
      <SettingRow label={t("compact_mode")} desc={t("compact_mode_desc")}><ToggleSwitch label={t("compact_mode")} value={s.CompactMode} onChange={v => u("CompactMode", v)} /></SettingRow>
    </>),
  },
];

const CLIENT_SECTIONS: Section[] = [
  {
    id: "mutex", title: "mutex_multi",
    fields: (s, u, t) => (<>
      <SettingRow label={t("enable_multi_instance")} desc={t("enable_multi_instance_desc")}><ToggleSwitch label={t("enable_multi_instance")} value={s.MultiRoblox} onChange={v => u("MultiRoblox", v)} /></SettingRow>
      <SettingRow label={t("use_bootstrapper_launch")} desc={t("use_bootstrapper_launch_desc")}><ToggleSwitch label={t("use_bootstrapper_launch")} value={s.UseBootstrapperLaunch} onChange={v => u("UseBootstrapperLaunch", v)} /></SettingRow>
    </>),
  },
  {
    id: "credentials", title: "credentials_opt",
    fields: (s, u, t) => (<>
      <SettingRow label={t("save_account_passwords")} desc={t("save_account_passwords_desc")}><ToggleSwitch label={t("save_account_passwords")} value={s.SavePasswords} onChange={v => u("SavePasswords", v)} /></SettingRow>
    </>),
  },
  {
    id: "health", title: "health_monitoring",
    fields: (s, u, t) => (<>
      <SettingRow label={t("cookie_health_monitor")} desc={t("cookie_health_monitor_desc")}><ToggleSwitch label={t("cookie_health_monitor")} value={s.CookieHealthMonitorEnabled} onChange={v => u("CookieHealthMonitorEnabled", v)} /></SettingRow>
      <SettingRow label={t("cookie_check_interval")} desc={t("cookie_check_interval_desc")}><NumberInput label={t("cookie_check_interval")} min={5} max={10080} value={s.CookieHealthIntervalMinutes} onChange={v => u("CookieHealthIntervalMinutes", v)} /></SettingRow>
      <SettingRow label={t("auto_daily_backup")} desc={t("auto_daily_backup_desc")}><ToggleSwitch label={t("auto_daily_backup")} value={s.AutoDailyBackup} onChange={v => u("AutoDailyBackup", v)} /></SettingRow>
      <DailyBackups />
    </>),
  },
];

const WATCHDOG_SECTIONS: Section[] = [
  {
    id: "rejoin", title: "rejoin_watchdog",
    fields: (s, u, t) => (<>
      <SettingRow label={t("enable_auto_rejoin")} desc={t("enable_auto_rejoin_desc")}><ToggleSwitch label={t("enable_auto_rejoin")} value={s.AutoRejoinEnabled} onChange={v => u("AutoRejoinEnabled", v)} /></SettingRow>
      <SettingRow label={t("rejoin_delay_sec")} desc={t("rejoin_delay_sec_desc")}><NumberInput label={t("rejoin_delay_sec")} min={3} max={3600} value={s.AutoRejoinDelaySeconds} onChange={v => u("AutoRejoinDelaySeconds", v)} /></SettingRow>
      <SettingRow label={t("max_rejoin_attempts")} desc={t("max_rejoin_attempts_desc")}><NumberInput label={t("max_rejoin_attempts")} min={1} max={50} value={s.AutoRejoinMaxAttempts} onChange={v => u("AutoRejoinMaxAttempts", v)} /></SettingRow>
    </>),
  },
  {
    id: "history", title: "session_history",
    fields: (s, u, t) => (<>
      <SettingRow label={t("record_session_activity")} desc={t("record_session_activity_desc")}><ToggleSwitch label={t("record_session_activity")} value={s.SessionHistoryEnabled} onChange={v => u("SessionHistoryEnabled", v)} /></SettingRow>
      <SettingRow label={t("max_history_records")} desc={t("max_history_records_desc")}><NumberInput label={t("max_history_records")} min={10} max={5000} value={s.SessionHistoryMaxRecords} onChange={v => u("SessionHistoryMaxRecords", v)} /></SettingRow>
    </>),
  },
];

const ALERTS_SECTIONS: Section[] = [
  {
    id: "notifications", title: "alerts_notifications",
    fields: (s, u, t) => (<>
      <SettingRow label={t("toast_notifications")} desc={t("toast_notifications_desc")}><ToggleSwitch label={t("toast_notifications")} value={s.ToastNotificationsEnabled} onChange={v => u("ToastNotificationsEnabled", v)} /></SettingRow>
      <SettingRow label={t("audio_alert_sounds")} desc={t("audio_alert_sounds_desc")}><ToggleSwitch label={t("audio_alert_sounds")} value={s.SoundAlertsEnabled} onChange={v => u("SoundAlertsEnabled", v)} /></SettingRow>
      <SettingRow label={t("warn_on_disconnect")} desc={t("warn_on_disconnect_desc")}><ToggleSwitch label={t("warn_on_disconnect")} value={s.DisconnectAlertEnabled} onChange={v => u("DisconnectAlertEnabled", v)} /></SettingRow>
      <SettingRow label={t("notify_launch_success")} desc={t("notify_launch_success_desc")}><ToggleSwitch label={t("notify_launch_success")} value={s.LaunchSuccessAlert} onChange={v => u("LaunchSuccessAlert", v)} /></SettingRow>
    </>),
  },
  {
    id: "discord", title: "discord_webhook",
    fields: (s, u, t) => (<>
      <SettingRow label={t("discord_activity")} desc={t("discord_activity_desc")}><ToggleSwitch label={t("discord_activity")} value={s.DiscordRpcEnabled} onChange={v => u("DiscordRpcEnabled", v)} /></SettingRow>
      <SettingRow label={t("webhook_url")} desc={t("webhook_url_desc")}>
        <WebhookInput value={s.DiscordWebhookUrl} onChange={v => u("DiscordWebhookUrl", v)} />
      </SettingRow>
    </>),
  },
];

const SECTIONS_BY_TAB: Record<TabId, Section[]> = {
  app: APP_SECTIONS, client: CLIENT_SECTIONS, watchdog: WATCHDOG_SECTIONS, alerts: ALERTS_SECTIONS,
};

/** What a setting is while it was never saved. Matches the defaults in the Rust code. */
const DEFAULTS = {
  CheckForUpdates: true, RunOnStartup: false, MinimizeToTray: true, Language: "en", TextSize: "100", CompactMode: false,
  MultiRoblox: true, UseBootstrapperLaunch: true, SavePasswords: true,
  CookieHealthMonitorEnabled: true, CookieHealthIntervalMinutes: 60, AutoDailyBackup: true,
  AutoRejoinEnabled: false, AutoRejoinDelaySeconds: 30, AutoRejoinMaxAttempts: 3,
  SessionHistoryEnabled: true, SessionHistoryMaxRecords: 500,
  ToastNotificationsEnabled: true, SoundAlertsEnabled: false, DisconnectAlertEnabled: true,
  LaunchSuccessAlert: false, DiscordRpcEnabled: true, DiscordWebhookUrl: "",
};

export default function Settings() {
  const { t, setLanguage } = useLanguage();
  const [activeTab, setActiveTab] = useState<TabId>("app");
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [error, setError] = useState("");
  const savedTimer = useRef<number | undefined>(undefined);
  const [saver] = useState(() => createSettingsSaver(600, e => {
    setError(e ?? "");
    window.clearTimeout(savedTimer.current);
    setSaveSuccess(!e);
    if (!e) savedTimer.current = window.setTimeout(() => setSaveSuccess(false), 2000);
  }));
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  // A setting picked in the quick search
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!location.state?.query) return;
    setQuery(location.state.query);
    navigate(".", { replace: true, state: null });
  }, [location.state]);

  // Leaving the page saves what was just changed
  useEffect(() => { void loadSettings(); return () => { void saver.flush(); }; }, [saver]);

  const loadSettings = async () => {
    try {
      const data = await invoke<any>("get_settings");
      const merged = { ...DEFAULTS, ...data };
      setSettings(merged);
      localStorage.setItem("reiya_use_bootstrapper", merged.UseBootstrapperLaunch ? "true" : "false");
    } catch (e) {
      setError(String(e));
      setSettings({ ...DEFAULTS });
    } finally { setLoading(false); }
  };

  const updateField = (key: string, value: any) => {
    setSettings((prev: any) => ({ ...prev, [key]: value }));
    if (key === "Language") setLanguage(value);
    if (key === "TextSize" || key === "CompactMode") applyDisplay({ ...settings, [key]: value });
    if (key === "UseBootstrapperLaunch") localStorage.setItem("reiya_use_bootstrapper", value ? "true" : "false");
    if (key === "DiscordRpcEnabled") {
      localStorage.setItem("reiya_discord_rpc_enabled", value ? "true" : "false");
      if (value) invoke("start_discord_rpc").catch(() => {});
      else invoke("stop_discord_rpc").catch(() => {});
    }
    saver.set(key, value);
  };

  if (loading) {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)" }}>
        <div style={{ color: "var(--t2)", display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          <LoaderIcon size={16} style={{ animation: "spin 1s linear infinite" }} />
          {t("loading_config")}
        </div>
      </div>
    );
  }

  const activeTabDef = TABS.find(tab => tab.id === activeTab)!;
  const needle = query.trim().toLowerCase();

  // While searching, look through every area; otherwise show the chosen one.
  const sections = (needle ? TABS.flatMap(tab => SECTIONS_BY_TAB[tab.id]) : SECTIONS_BY_TAB[activeTab])
    .map(section => {
      const rows = settings ? Children.toArray(section.fields(settings, updateField, t).props.children) : [];
      return {
        id: section.id,
        title: t(section.title),
        rows: needle
          ? rows.filter(row => isValidElement(row) && `${(row as ReactElement<any>).props.label} ${(row as ReactElement<any>).props.desc}`.toLowerCase().includes(needle))
          : rows,
      };
    })
    .filter(section => section.rows.length > 0);

  const jumpTo = (id: string) => scrollRef.current?.querySelector(`#set-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="settings">
      <aside className="settings-nav">
        <label className="settings-search">
          <SearchIcon size={13} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t("search_settings")} aria-label={t("search_settings")} />
        </label>
        {TABS.map(({ id, label, Icon }) => {
          const active = !needle && activeTab === id;
          return (
            <div key={id}>
              <button
                className={`settings-nav-item${active ? " active" : ""}`}
                onClick={() => { setQuery(""); setActiveTab(id); scrollRef.current?.scrollTo({ top: 0 }); }}
              >
                <Icon size={14} /> {t(label)}
              </button>
              {active && sections.map(section => (
                <button key={section.id} className="settings-nav-sub" onClick={() => jumpTo(section.id)}>{section.title}</button>
              ))}
            </div>
          );
        })}
      </aside>

      <div ref={scrollRef} className="scroll settings-body">
        <div className="settings-head">
          <div>
            <h1>{needle ? t("settings") : t(activeTabDef.label)}</h1>
            {!needle && <p>{t(activeTabDef.desc)}</p>}
          </div>
          {saveSuccess && (
            <span role="status" style={{ color: "var(--green)", fontSize: 11.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <CheckIcon size={12} color="var(--green)" /> {t("settings_saved_success")}
            </span>
          )}
        </div>

        {error && <div role="alert" style={{ color: "var(--red)", fontSize: 12 }}>{error}</div>}

        {!needle && activeTab === "app" && <><DataSecurityCard /><UpdateSettings /></>}

        {sections.map(section => (
          <section key={section.id} id={`set-${section.id}`}>
            <h2>{section.title}</h2>
            <div className="settings-group">{section.rows}</div>
          </section>
        ))}

        {needle && sections.length === 0 && <div style={{ color: "var(--t3)", fontSize: 12 }}>{t("no_settings_found")}</div>}
      </div>
    </div>
  );
}

function DataSecurityCard() {
  const { t } = useLanguage();
  const [mode, setMode]       = useState<"default" | "password" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [pwd1, setPwd1]       = useState("");
  const [pwd2, setPwd2]       = useState("");
  const [busy, setBusy]       = useState(false);
  const [err, setErr]         = useState("");

  const load = useCallback(() => {
    invoke<string>("get_security_mode").then(m => setMode(m === "password" ? "password" : "default")).catch(() => setMode("default"));
  }, []);

  useEffect(() => { load(); }, [load]);

  const reset = () => { setExpanded(false); setPwd1(""); setPwd2(""); setErr(""); };

  const handleEnable = async () => {
    if (pwd1.length < 8) { setErr(t("ui_password_must_be_at_least_8")); return; }
    if (pwd1 !== pwd2) { setErr(t("ui_passwords_dont_match")); return; }
    setBusy(true); setErr("");
    try {
      await invoke("setup_password_lock", { password: pwd1 });
      window.location.reload();
    } catch (e) {
      setErr(String(e)); setBusy(false);
    }
  };

  const handleDisable = async () => {
    if (!pwd1) { setErr(t("ui_enter_your_current_password")); return; }
    setBusy(true); setErr("");
    try {
      await invoke("switch_to_default_encryption", { currentPassword: pwd1 });
      window.location.reload();
    } catch (e) {
      setErr(String(e)); setBusy(false);
    }
  };

  if (mode === null) return null;
  const isPasswordMode = mode === "password";

  return (
    <div style={{ borderRadius: 14, background: "var(--surface)", border: "1px solid var(--border)", overflow: "hidden", flexShrink: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "14px 18px" }}>
        <div style={{
          width: 36, height: 36, borderRadius: 9, flexShrink: 0,
          background: isPasswordMode ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--g06)",
          border: `1px solid ${isPasswordMode ? "color-mix(in srgb, var(--accent) 30%, transparent)" : "var(--g08)"}`,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <ShieldIcon size={15} color={isPasswordMode ? "var(--accent)" : "var(--t2)"} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: "var(--t1)" }}>{t("ui_data_security")}</span>
            <span style={{
              fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 99,
              background: isPasswordMode ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--g06)",
              color: isPasswordMode ? "var(--accent)" : "var(--t3)",
            }}>{isPasswordMode ? t("ui_password_locked") : t("ui_default_encryption")}</span>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--t3)" }}>
            {isPasswordMode
              ? "Reiya asks for your password every time it starts."
              : t("ui_cookies_are_encrypted_and_tied_to_2")}
          </div>
        </div>
        {!expanded && (
          <button onClick={() => { setExpanded(true); setErr(""); }}
            style={{
              padding: "6px 13px", borderRadius: 8, flexShrink: 0,
              border: "1px solid var(--g08)", background: "transparent",
              color: "var(--t3)", fontSize: 11, fontWeight: 600, cursor: "pointer", transition: "all .12s",
            }}
            onMouseEnter={e => { e.currentTarget.style.color = "var(--accent)"; e.currentTarget.style.borderColor = "color-mix(in srgb, var(--accent) 30%, transparent)"; }}
            onMouseLeave={e => { e.currentTarget.style.color = "var(--t3)"; e.currentTarget.style.borderColor = "var(--g08)"; }}
          >
            {isPasswordMode ? t("ui_switch_to_default") : t("ui_enable_password_lock")}
          </button>
        )}
      </div>

      {expanded && (
        <div style={{ padding: "0 18px 16px", borderTop: "1px solid var(--g05)", paddingTop: 14 }}>
          {isPasswordMode ? (
            <>
              <div style={{ fontSize: 10.5, color: "var(--t3)", marginBottom: 10, lineHeight: 1.6 }}>
                {t("ui_enter_your_current_password_to_switch")}
              </div>
              <input
                type="password" autoFocus autoComplete="off"
                value={pwd1} onChange={e => { setPwd1(e.target.value); setErr(""); }}
                onKeyDown={e => { if (e.key === "Enter") handleDisable(); }}
                placeholder={t("current_password_placeholder")} disabled={busy}
                style={{ width: "100%", maxWidth: 280, height: 34, padding: "0 12px", borderRadius: 8, outline: "none", background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", fontSize: 11.5, marginBottom: 10 }}
              />
              {err && <div style={{ fontSize: 10.5, color: "var(--red)", fontWeight: 600, marginBottom: 10 }}>{err}</div>}
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={reset} disabled={busy} style={{ padding: "6px 13px", borderRadius: 8, border: "1px solid var(--g08)", background: "transparent", color: "var(--t3)", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>{t("cancel")}</button>
                <button onClick={handleDisable} disabled={busy || !pwd1} style={{ padding: "6px 13px", borderRadius: 8, border: "none", background: "color-mix(in srgb, var(--accent) 15%, transparent)", color: "var(--accent)", fontSize: 11, fontWeight: 700, cursor: "pointer", opacity: busy || !pwd1 ? 0.5 : 1 }}>
                  {busy ? t("saving") : t("ui_switch_to_default")}
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 10.5, color: "var(--t3)", marginBottom: 10, lineHeight: 1.6 }}>
                {t("ui_set_a_password_reiya_will_ask")}
              </div>
              <input
                type="password" autoFocus autoComplete="off"
                value={pwd1} onChange={e => { setPwd1(e.target.value); setErr(""); }}
                placeholder={t("new_password_placeholder")} disabled={busy}
                style={{ width: "100%", maxWidth: 280, height: 34, padding: "0 12px", borderRadius: 8, outline: "none", background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", fontSize: 11.5, marginBottom: 8 }}
              />
              <input
                type="password" autoComplete="off"
                value={pwd2} onChange={e => { setPwd2(e.target.value); setErr(""); }}
                onKeyDown={e => { if (e.key === "Enter") handleEnable(); }}
                placeholder={t("ui_confirm_password")} disabled={busy}
                style={{ width: "100%", maxWidth: 280, height: 34, padding: "0 12px", borderRadius: 8, outline: "none", background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", fontSize: 11.5, marginBottom: 10 }}
              />
              {err && <div style={{ fontSize: 10.5, color: "var(--red)", fontWeight: 600, marginBottom: 10 }}>{err}</div>}
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={reset} disabled={busy} style={{ padding: "6px 13px", borderRadius: 8, border: "1px solid var(--g08)", background: "transparent", color: "var(--t3)", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>{t("cancel")}</button>
                <button onClick={handleEnable} disabled={busy || !pwd1 || !pwd2} style={{ padding: "6px 13px", borderRadius: 8, border: "none", background: "color-mix(in srgb, var(--accent) 15%, transparent)", color: "var(--accent)", fontSize: 11, fontWeight: 700, cursor: "pointer", opacity: busy || !pwd1 || !pwd2 ? 0.5 : 1 }}>
                  {busy ? t("saving") : t("ui_enable_password_lock")}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The webhook address with a button that posts a test message. */
function WebhookInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useLanguage();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true);
    try {
      await invoke("test_discord_webhook", { url: value });
      toast.success(t("webhook_test_ok"));
    } catch (e) { toast.error(String(e)); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: "flex", gap: 8 }}>
      <TextInput label={t("webhook_url")} value={value} onChange={onChange} placeholder="https://discord.com/api/webhooks/..." wide />
      <button className="btn btn-ghost" disabled={busy || !value?.trim()} onClick={test}>{t("webhook_test")}</button>
    </div>
  );
}

/** Daily copies on this PC. Restoring only adds back accounts that are missing now. */
function DailyBackups() {
  const { t } = useLanguage();
  const toast = useToast();
  const confirm = useConfirm();
  const [backups, setBackups] = useState<{ day: string; accounts: number }[]>([]);
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    invoke<{ day: string; accounts: number }[]>("list_daily_backups")
      .then(list => { setBackups(list); setDay(list[0]?.day ?? ""); })
      .catch(() => {});
  }, []);

  const restore = async () => {
    if (!await confirm({ title: t("daily_restore_title"), message: t("daily_restore_body"), confirmLabel: t("daily_restore") })) return;
    setBusy(true);
    try {
      const added = await invoke<number>("restore_daily_backup", { day });
      toast.success(added > 0 ? t("daily_restore_done").replace("{n}", String(added)) : t("daily_restore_none"));
    } catch (e) { toast.error(String(e)); }
    finally { setBusy(false); }
  };

  return (
    <SettingRow label={t("daily_restore_label")} desc={t(backups.length ? "daily_restore_label_desc" : "daily_restore_empty")}>
      {backups.length > 0 && (
        <div style={{ display: "flex", gap: 8 }}>
          <SelectInput label={t("daily_restore_label")} value={day} onChange={setDay} options={backups.map(b => ({ value: b.day, label: `${b.day} (${b.accounts})` }))} />
          <button className="btn btn-ghost" disabled={busy} onClick={restore}>{t("daily_restore")}</button>
        </div>
      )}
    </SettingRow>
  );
}

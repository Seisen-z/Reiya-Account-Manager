import { Children, isValidElement, useState, useEffect, useRef, useCallback, type ReactElement } from "react";
import { UpdateSettings } from "../components/UpdateWatcher";
import { invoke } from "@tauri-apps/api/core";
import { useLanguage } from "../context/LanguageContext";
import {
  CheckIcon, LoaderIcon, SearchIcon, GamepadIcon, WatchIcon,
  BellIcon, ShieldIcon, SettingsIcon, TerminalIcon,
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
  { id: "developer", label: "developer_tab",  Icon: TerminalIcon, 
    desc: "developer_tab_desc" },
] as const;

type TabId = typeof TABS[number]["id"];

const APP_SECTIONS = [
  {
    id: "app-options", title: "app_options",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("check_for_updates")} desc={t("check_for_updates_desc")}><ToggleSwitch value={s.CheckForUpdates} onChange={v => u("CheckForUpdates", v)} /></SettingRow>
      <SettingRow label={t("run_on_startup")} desc={t("run_on_startup_desc")}><ToggleSwitch value={s.RunOnStartup} onChange={v => u("RunOnStartup", v)} /></SettingRow>
      <SettingRow label={t("minimize_to_tray")} desc={t("minimize_to_tray_desc")}><ToggleSwitch value={s.MinimizeToTray} onChange={v => u("MinimizeToTray", v)} /></SettingRow>
      <SettingRow label={t("show_presence")} desc={t("show_presence_desc")}><ToggleSwitch value={s.ShowAccountPresence} onChange={v => u("ShowAccountPresence", v)} /></SettingRow>
    </>),
  },
  {
    id: "optimization", title: "client_opt",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("unlock_fps")} desc={t("unlock_fps_desc")}><ToggleSwitch value={s.UnlockFps} onChange={v => u("UnlockFps", v)} /></SettingRow>
      <SettingRow label={t("custom_client_settings")} desc={t("custom_client_settings_desc")}><ToggleSwitch value={s.UseCustomSettings} onChange={v => u("UseCustomSettings", v)} /></SettingRow>
      <SettingRow label={t("max_fps_limit")} desc={t("max_fps_limit_desc")}><NumberInput value={s.MaxFps} onChange={v => u("MaxFps", v)} /></SettingRow>
    </>),
  },
  {
    id: "limits", title: "limits_delays",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("daily_play_goal")} desc={t("daily_play_goal_desc")}><NumberInput value={s.DailyPlayGoalMinutes} onChange={v => u("DailyPlayGoalMinutes", v)} /></SettingRow>
    </>),
  },
  {
    id: "ui", title: "ui_pref",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("lang_label")} desc={t("lang_label_desc")}>
        <SelectInput value={s.Language ?? "en"} onChange={v => u("Language", v)} options={LANGUAGES} />
      </SettingRow>
      <SettingRow label={t("max_recent_games")} desc={t("max_recent_games_desc")}><NumberInput value={s.MaxRecentGames} onChange={v => u("MaxRecentGames", v)} /></SettingRow>
      <SettingRow label={t("region_format")} desc={t("region_format_desc")}><TextInput value={s.RegionFormat} onChange={v => u("RegionFormat", v)} placeholder="<city>, <countryCode>" /></SettingRow>
      <SettingRow label={t("presence_refresh")} desc={t("presence_refresh_desc")}><NumberInput value={s.PresenceRefreshInterval} onChange={v => u("PresenceRefreshInterval", v)} /></SettingRow>
    </>),
  },
];

const CLIENT_SECTIONS = [
  {
    id: "mutex", title: "mutex_multi",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("enable_multi_instance")} desc={t("enable_multi_instance_desc")}><ToggleSwitch value={s.MultiRoblox} onChange={v => u("MultiRoblox", v)} /></SettingRow>
      <SettingRow label={t("use_bootstrapper_launch")} desc={t("use_bootstrapper_launch_desc")}><ToggleSwitch value={s.UseBootstrapperLaunch} onChange={v => u("UseBootstrapperLaunch", v)} /></SettingRow>
      <SettingRow label={t("shuffle_lowest_server")} desc={t("shuffle_lowest_server_desc")}><ToggleSwitch value={s.ShuffleLowestServer} onChange={v => u("ShuffleLowestServer", v)} /></SettingRow>
    </>),
  },
  {
    id: "credentials", title: "credentials_opt",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("save_account_passwords")} desc={t("save_account_passwords_desc")}><ToggleSwitch value={s.SavePasswords} onChange={v => u("SavePasswords", v)} /></SettingRow>
      <SettingRow label={t("clipboard_cookie_detection")} desc={t("clipboard_cookie_detection_desc")}><ToggleSwitch value={s.ClipboardCookieDetect} onChange={v => u("ClipboardCookieDetect", v)} /></SettingRow>
      <SettingRow label={t("auto_refresh_cookies")} desc={t("auto_refresh_cookies_desc")}><ToggleSwitch value={s.AutoRefreshCookies} onChange={v => u("AutoRefreshCookies", v)} /></SettingRow>
    </>),
  },
  {
    id: "health", title: "health_monitoring",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("cookie_health_monitor")} desc={t("cookie_health_monitor_desc")}><ToggleSwitch value={s.CookieHealthMonitorEnabled} onChange={v => u("CookieHealthMonitorEnabled", v)} /></SettingRow>
      <SettingRow label={t("cookie_check_interval")} desc={t("cookie_check_interval_desc")}><NumberInput value={s.CookieHealthIntervalMinutes} onChange={v => u("CookieHealthIntervalMinutes", v)} /></SettingRow>
      <SettingRow label={t("auto_daily_backup")} desc={t("auto_daily_backup_desc")}><ToggleSwitch value={s.AutoDailyBackup} onChange={v => u("AutoDailyBackup", v)} /></SettingRow>
    </>),
  },
];

const WATCHDOG_SECTIONS = [
  {
    id: "rejoin", title: "rejoin_watchdog",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("enable_auto_rejoin")} desc={t("enable_auto_rejoin_desc")}><ToggleSwitch value={s.AutoRejoinEnabled} onChange={v => u("AutoRejoinEnabled", v)} /></SettingRow>
      <SettingRow label={t("rejoin_delay_sec")} desc={t("rejoin_delay_sec_desc")}><NumberInput value={s.AutoRejoinDelaySeconds} onChange={v => u("AutoRejoinDelaySeconds", v)} /></SettingRow>
      <SettingRow label={t("max_rejoin_attempts")} desc={t("max_rejoin_attempts_desc")}><NumberInput value={s.AutoRejoinMaxAttempts} onChange={v => u("AutoRejoinMaxAttempts", v)} /></SettingRow>
    </>),
  },
  {
    id: "history", title: "session_history",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("record_session_activity")} desc={t("record_session_activity_desc")}><ToggleSwitch value={s.SessionHistoryEnabled} onChange={v => u("SessionHistoryEnabled", v)} /></SettingRow>
      <SettingRow label={t("max_history_records")} desc={t("max_history_records_desc")}><NumberInput value={s.SessionHistoryMaxRecords} onChange={v => u("SessionHistoryMaxRecords", v)} /></SettingRow>
    </>),
  },
];

const ALERTS_SECTIONS = [
  {
    id: "notifications", title: "alerts_notifications",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("toast_notifications")} desc={t("toast_notifications_desc")}><ToggleSwitch value={s.ToastNotificationsEnabled} onChange={v => u("ToastNotificationsEnabled", v)} /></SettingRow>
      <SettingRow label={t("audio_alert_sounds")} desc={t("audio_alert_sounds_desc")}><ToggleSwitch value={s.SoundAlertsEnabled} onChange={v => u("SoundAlertsEnabled", v)} /></SettingRow>
      <SettingRow label={t("warn_on_disconnect")} desc={t("warn_on_disconnect_desc")}><ToggleSwitch value={s.DisconnectAlertEnabled} onChange={v => u("DisconnectAlertEnabled", v)} /></SettingRow>
      <SettingRow label={t("notify_launch_success")} desc={t("notify_launch_success_desc")}><ToggleSwitch value={s.LaunchSuccessAlert} onChange={v => u("LaunchSuccessAlert", v)} /></SettingRow>
    </>),
  },
  {
    id: "discord", title: "discord_webhook",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("discord_activity")} desc={t("discord_activity_desc")}><ToggleSwitch value={s.DiscordRpcEnabled} onChange={v => u("DiscordRpcEnabled", v)} /></SettingRow>
      <SettingRow label={t("webhook_url")} desc={t("webhook_url_desc")}>
        <TextInput value={s.DiscordWebhookUrl} onChange={v => u("DiscordWebhookUrl", v)} placeholder="https://discord.com/api/webhooks/..." wide />
      </SettingRow>
    </>),
  },
];

const DEVELOPER_SECTIONS = [
  {
    id: "webserver", title: "local_webserver",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("developer_mode")} desc={t("developer_mode_desc")}><ToggleSwitch value={s.DeveloperModeEnabled} onChange={v => u("DeveloperModeEnabled", v)} /></SettingRow>
      <SettingRow label={t("enable_web_server")} desc={t("enable_web_server_desc")}><ToggleSwitch value={s.WebServerEnabled} onChange={v => u("WebServerEnabled", v)} /></SettingRow>
      <SettingRow label={t("web_server_port")} desc={t("web_server_port_desc")}><NumberInput value={s.WebServerPort} onChange={v => u("WebServerPort", v)} /></SettingRow>
      <SettingRow label={t("require_api_password")} desc={t("require_api_password_desc")}><ToggleSwitch value={s.RequirePassword} onChange={v => u("RequirePassword", v)} /></SettingRow>
      <SettingRow label={t("api_access_key")} desc={t("api_access_key_desc")}>
        <TextInput value={s.WebServerPassword} onChange={v => u("WebServerPassword", v)} placeholder="Leave blank for open access" />
      </SettingRow>
    </>),
  },
  {
    id: "permissions", title: "endpoint_permissions",
    fields: (s: any, u: (k: string, v: any) => void, t: any) => (<>
      <SettingRow label={t("allow_get_cookie")} desc={t("allow_get_cookie_desc")}><ToggleSwitch value={s.AllowGetCookie} onChange={v => u("AllowGetCookie", v)} /></SettingRow>
      <SettingRow label={t("allow_get_accounts")} desc={t("allow_get_accounts_desc")}><ToggleSwitch value={s.AllowGetAccounts} onChange={v => u("AllowGetAccounts", v)} /></SettingRow>
      <SettingRow label={t("allow_remote_launch")} desc={t("allow_remote_launch_desc")}><ToggleSwitch value={s.AllowLaunchAccount} onChange={v => u("AllowLaunchAccount", v)} /></SettingRow>
      <SettingRow label={t("allow_account_edits")} desc={t("allow_account_edits_desc")}><ToggleSwitch value={s.AllowAccountModifications} onChange={v => u("AllowAccountModifications", v)} /></SettingRow>
      <SettingRow label={t("disable_remote_image")} desc={t("disable_remote_image_desc")}><ToggleSwitch value={s.DisableImageLoading} onChange={v => u("DisableImageLoading", v)} /></SettingRow>
      <SettingRow label={t("allow_lan_wan")} desc={t("allow_lan_wan_desc")}><ToggleSwitch value={s.AllowExternalConnections} onChange={v => u("AllowExternalConnections", v)} /></SettingRow>
    </>),
  },
];

const SECTIONS_BY_TAB: Record<TabId, any[]> = {
  app: APP_SECTIONS, client: CLIENT_SECTIONS, watchdog: WATCHDOG_SECTIONS,
  alerts: ALERTS_SECTIONS, developer: DEVELOPER_SECTIONS,
};

export default function Settings() {
  const { t, setLanguage } = useLanguage();
  const [activeTab, setActiveTab] = useState<TabId>("app");
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [error, setError] = useState("");
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsRef = useRef<any>(null);
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => { loadSettings(); }, []);

  const DEFAULTS = {
    CheckForUpdates: true, SavePasswords: true, DisableAgingAlert: false,
    HideMultiRobloxAlert: false, RunOnStartup: false, MinimizeToTray: true,
    AutoRefreshCookies: true, MultiRoblox: true, ShuffleLowestServer: false,
    UseCustomSettings: false, UseBootstrapperLaunch: true, UnlockFps: false,
    MaxFps: 120, MaxRecentGames: 8,
    RegionFormat: "<city>, <countryCode>", ShowAccountPresence: true,
    PresenceRefreshInterval: 30, CookieHealthMonitorEnabled: true,
    CookieHealthIntervalMinutes: 60, AutoRejoinEnabled: false,
    AutoRejoinDelaySeconds: 30, AutoRejoinMaxAttempts: 3,
    SessionHistoryEnabled: true, SessionHistoryMaxRecords: 500,
    Language: "en", ThemeName: "Default", AccentColor: "var(--accent)", ColorMode: "Dark",
    ToastNotificationsEnabled: true, DisconnectAlertEnabled: true,
    LaunchSuccessAlert: false, SoundAlertsEnabled: false,
    AppLockEnabled: false, AppLockOnMinimize: false, AppLockPinHash: "",
    AutoDailyBackup: true,
    DailyPlayGoalMinutes: 0, ClipboardCookieDetect: false,
    DiscordWebhookUrl: "", DiscordRpcEnabled: true,
    DeveloperModeEnabled: false,
    WebServerEnabled: false, WebServerPort: 7963, RequirePassword: false,
    WebServerPassword: "", AllowGetCookie: true, AllowGetAccounts: true,
    AllowLaunchAccount: true, AllowAccountModifications: true,
    DisableImageLoading: false, AllowExternalConnections: false,
  };

  const loadSettings = async () => {
    try {
      const data = await invoke<any>("get_settings");
      const merged = { ...DEFAULTS, ...data };
      settingsRef.current = merged;
      setSettings(merged);
      localStorage.setItem("reiya_use_bootstrapper", merged.UseBootstrapperLaunch ? "true" : "false");
    } catch (e) {
      setError(String(e));
      const def = { ...DEFAULTS };
      settingsRef.current = def;
      setSettings(def);
    } finally { setLoading(false); }
  };

  const updateField = (key: string, value: any) => {
    const next = { ...settingsRef.current, [key]: value };
    settingsRef.current = next;
    setSettings(next);
    if (key === "Language") setLanguage(value);
    if (key === "UseBootstrapperLaunch") localStorage.setItem("reiya_use_bootstrapper", value ? "true" : "false");
    if (key === "DiscordRpcEnabled") {
      localStorage.setItem("reiya_discord_rpc_enabled", value ? "true" : "false");
      if (value) invoke("start_discord_rpc").catch(() => {});
      else invoke("stop_discord_rpc").catch(() => {});
    }
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(async () => {
      try {
        await invoke("save_settings", { settings: settingsRef.current });
        setError("");
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 2000);
      } catch (e) { setError(String(e)); }
    }, 1500);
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
    .map((section: any) => {
      const rows = settings ? Children.toArray(section.fields(settings, updateField, t).props.children) : [];
      return {
        id: section.id as string,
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
    if (pwd1.length < 8) { setErr("Password must be at least 8 characters."); return; }
    if (pwd1 !== pwd2) { setErr("Passwords don't match."); return; }
    setBusy(true); setErr("");
    try {
      await invoke("setup_password_lock", { password: pwd1 });
      window.location.reload();
    } catch (e) {
      setErr(String(e)); setBusy(false);
    }
  };

  const handleDisable = async () => {
    if (!pwd1) { setErr("Enter your current password."); return; }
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
            <span style={{ fontSize: 12, fontWeight: 800, color: "var(--t1)" }}>Data Security</span>
            <span style={{
              fontSize: 10, fontWeight: 700, padding: "2px 7px", borderRadius: 99,
              background: isPasswordMode ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--g06)",
              color: isPasswordMode ? "var(--accent)" : "var(--t3)",
            }}>{isPasswordMode ? "PASSWORD LOCKED" : "DEFAULT ENCRYPTION"}</span>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--t3)" }}>
            {isPasswordMode
              ? "Reiya asks for your password every time it starts."
              : "Cookies are encrypted and tied to this device automatically."}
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
            {isPasswordMode ? "Switch to Default" : "Enable Password Lock"}
          </button>
        )}
      </div>

      {expanded && (
        <div style={{ padding: "0 18px 16px", borderTop: "1px solid var(--g05)", paddingTop: 14 }}>
          {isPasswordMode ? (
            <>
              <div style={{ fontSize: 10.5, color: "var(--t3)", marginBottom: 10, lineHeight: 1.6 }}>
                Enter your current password to switch back to default (device-tied) encryption.
              </div>
              <input
                type="password" autoFocus autoComplete="off"
                value={pwd1} onChange={e => { setPwd1(e.target.value); setErr(""); }}
                onKeyDown={e => { if (e.key === "Enter") handleDisable(); }}
                placeholder="Current password" disabled={busy}
                style={{ width: "100%", maxWidth: 280, height: 34, padding: "0 12px", borderRadius: 8, outline: "none", background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", fontSize: 11.5, marginBottom: 10 }}
              />
              {err && <div style={{ fontSize: 10.5, color: "var(--red)", fontWeight: 600, marginBottom: 10 }}>{err}</div>}
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={reset} disabled={busy} style={{ padding: "6px 13px", borderRadius: 8, border: "1px solid var(--g08)", background: "transparent", color: "var(--t3)", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>Cancel</button>
                <button onClick={handleDisable} disabled={busy || !pwd1} style={{ padding: "6px 13px", borderRadius: 8, border: "none", background: "color-mix(in srgb, var(--accent) 15%, transparent)", color: "var(--accent)", fontSize: 11, fontWeight: 700, cursor: "pointer", opacity: busy || !pwd1 ? 0.5 : 1 }}>
                  {busy ? "Switching…" : "Switch to Default"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 10.5, color: "var(--t3)", marginBottom: 10, lineHeight: 1.6 }}>
                Set a password to encrypt your accounts. You'll need it every time Reiya starts — if you forget it, saved accounts can't be recovered.
              </div>
              <input
                type="password" autoFocus autoComplete="off"
                value={pwd1} onChange={e => { setPwd1(e.target.value); setErr(""); }}
                placeholder="New password" disabled={busy}
                style={{ width: "100%", maxWidth: 280, height: 34, padding: "0 12px", borderRadius: 8, outline: "none", background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", fontSize: 11.5, marginBottom: 8 }}
              />
              <input
                type="password" autoComplete="off"
                value={pwd2} onChange={e => { setPwd2(e.target.value); setErr(""); }}
                onKeyDown={e => { if (e.key === "Enter") handleEnable(); }}
                placeholder="Confirm password" disabled={busy}
                style={{ width: "100%", maxWidth: 280, height: 34, padding: "0 12px", borderRadius: 8, outline: "none", background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t1)", fontSize: 11.5, marginBottom: 10 }}
              />
              {err && <div style={{ fontSize: 10.5, color: "var(--red)", fontWeight: 600, marginBottom: 10 }}>{err}</div>}
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={reset} disabled={busy} style={{ padding: "6px 13px", borderRadius: 8, border: "1px solid var(--g08)", background: "transparent", color: "var(--t3)", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>Cancel</button>
                <button onClick={handleEnable} disabled={busy || !pwd1 || !pwd2} style={{ padding: "6px 13px", borderRadius: 8, border: "none", background: "color-mix(in srgb, var(--accent) 15%, transparent)", color: "var(--accent)", fontSize: 11, fontWeight: 700, cursor: "pointer", opacity: busy || !pwd1 || !pwd2 ? 0.5 : 1 }}>
                  {busy ? "Securing…" : "Enable Password Lock"}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function SettingRow({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="setting-row">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--t1)", lineHeight: 1.3 }}>{label}</div>
        {desc && <div style={{ fontSize: 11.5, color: "var(--t2)", marginTop: 4, lineHeight: 1.5 }}>{desc}</div>}
      </div>
      <div style={{ flexShrink: 0 }}>{children}</div>
    </div>
  );
}

export function ToggleSwitch({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div
      style={{
        width: 38, height: 20, borderRadius: 99,
        background: value ? "var(--accent)" : "var(--glass-line-2)",
        border: value ? `1px solid var(--accent)` : "1px solid var(--glass-line-strong)",
        position: "relative", cursor: "pointer", transition: "all 0.2s ease", flexShrink: 0,
      }}
      onClick={() => onChange(!value)}
    >
      <div style={{
        position: "absolute", top: 2, left: value ? 20 : 2,
        width: 14, height: 14, borderRadius: "50%",
        background: value ? "var(--accent-text)" : "var(--t3)",
        transition: "all 0.2s cubic-bezier(0.25,0.8,0.25,1)",
      }} />
    </div>
  );
}

function NumberInput({ value, onChange }: { value: number; onChange: (v: any) => void }) {
  return (
    <input
      type="number"
      className="field glass-input"
      value={value ?? ""}
      onChange={e => onChange(e.target.value === "" ? "" : Number(e.target.value))}
      style={{ width: 80, padding: "6px 10px", fontSize: 12, outline: "none", textAlign: "right" }}
    />
  );
}

function TextInput({ value, onChange, placeholder, wide }: { value: string; onChange: (v: string) => void; placeholder?: string; wide?: boolean }) {
  return (
    <input
      type="text"
      className="field glass-input"
      value={value ?? ""}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      style={{ width: wide ? 260 : 160, padding: "6px 10px", fontSize: 11.5, outline: "none" }}
    />
  );
}

const LANGUAGES = [
  { value: "en",    label: "English" },
  { value: "es",    label: "Español" },
  { value: "pt",    label: "Português" },
  { value: "fr",    label: "Français" },
  { value: "de",    label: "Deutsch" },
  { value: "it",    label: "Italiano" },
  { value: "nl",    label: "Nederlands" },
  { value: "pl",    label: "Polski" },
  { value: "ru",    label: "Русский" },
  { value: "tr",    label: "Türkçe" },
  { value: "ar",    label: "العربية" },
  { value: "ja",    label: "日本語" },
  { value: "ko",    label: "한국어" },
  { value: "zh-cn", label: "中文 (简体)" },
  { value: "zh-tw", label: "中文 (繁體)" },
  { value: "id",    label: "Bahasa Indonesia" },
  { value: "ms",    label: "Bahasa Melayu" },
  { value: "th",    label: "ภาษาไทย" },
  { value: "vi",    label: "Tiếng Việt" },
  { value: "tl",    label: "Filipino" },
];

export function SelectInput({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      style={{
        width: 160, padding: "6px 10px", fontSize: 11.5, outline: "none",
        background: "var(--input-bg-solid)", border: "1px solid var(--input-border)",
        borderRadius: 8, color: "var(--t1)", cursor: "pointer",
        appearance: "none", backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='rgba(128,128,128,0.5)'/%3E%3C/svg%3E")`,
        backgroundRepeat: "no-repeat", backgroundPosition: "right 10px center",
      }}
    >
      {options.map(o => <option key={o.value} value={o.value} style={{ background: "var(--input-bg-solid)" }}>{o.label}</option>)}
    </select>
  );
}

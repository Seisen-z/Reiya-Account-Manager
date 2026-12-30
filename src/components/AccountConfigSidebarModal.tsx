import { FC, useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { useLanguage } from "../context/LanguageContext";
import { useToast } from "./Toast";
import { HomeModal, FieldLabel, ErrorMsg, Toggle, Account } from "../pages/Home";

function MiniAvatar({ name, avatarUrl, size }: { name: string; avatarUrl: string; size: number }) {
  const [err, setErr] = useState(false);
  if (avatarUrl && !err) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        onError={() => setErr(true)}
        style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover" }}
      />
    );
  }
  return (
    <div
      style={{
        width: size, height: size, borderRadius: "50%", background: "var(--g06)",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: size * 0.4, fontWeight: 800, color: "var(--t2)",
      }}
    >
      {(name || "?")[0].toUpperCase()}
    </div>
  );
}

export const AccountConfigSidebarModal: FC<{
  account: Account | null;
  onClose: () => void;
  onRefresh: () => void;
  onRemoveAccount?: (userId: number, username: string) => void;
}> = ({ account, onClose, onRefresh, onRemoveAccount }) => {
  const { t } = useLanguage();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<"general" | "games" | "notes" | "utilities" | "security">("general");

  // General & Games Form state
  const [displayName, setDisplayName] = useState("");
  const [group, setGroup] = useState("");
  const [isFavorite, setIsFavorite] = useState(false);

  const [defaultPlaceId, setDefaultPlaceId] = useState("");
  const [defaultGameName, setDefaultGameName] = useState("");
  const [favoriteGames, setFavoriteGames] = useState("");
  const [autoRejoin, setAutoRejoin] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [launchPresetName, setLaunchPresetName] = useState("");
  const [defaultPrivateServer, setDefaultPrivateServer] = useState("");
  const [launcherPreference, setLauncherPreference] = useState("");
  const [launchDelaySeconds, setLaunchDelaySeconds] = useState(0);

  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Utilities state
  const [utilNewDisplayName, setUtilNewDisplayName] = useState("");
  const [utilCurrentPassword, setUtilCurrentPassword] = useState("");
  const [utilNewPassword, setUtilNewPassword] = useState("");
  const [utilTargetUser, setUtilTargetUser] = useState("");
  const [utilStatus, setUtilStatus] = useState("");
  const [utilIsError, setUtilIsError] = useState(false);
  const [utilLoading, setUtilLoading] = useState(false);

  // Security & Cookie state
  const [cookieValue, setCookieValue] = useState("");
  const [showCookie, setShowCookie] = useState(false);
  const [cookieLoading, setCookieLoading] = useState(false);

  useEffect(() => {
    if (account) {
      setDisplayName(account.display_name || "");
      setGroup(account.group || "");
      setIsFavorite(!!account.is_favorite);
      setDefaultPlaceId(account.default_place_id || "");
      setDefaultGameName(account.default_game_name || "");
      setFavoriteGames(localStorage.getItem("reiya_fav_games_" + account.user_id) || "");
      setAutoRejoin(!!account.auto_rejoin_enabled);
      setCooldown(Math.max(0, account.launch_cooldown_seconds ?? 0));
      setLaunchPresetName(account.launch_preset_name || "");
      setDefaultPrivateServer(account.default_private_server || "");
      setLauncherPreference(account.launcher_preference || "");
      setLaunchDelaySeconds(account.launch_delay_seconds ?? 0);
      setNotes(account.notes || "");
      setTags((account.tags || []).join(", "));
      setErrorMsg("");
      setShowCookie(false);
      setCookieValue("");
    }
  }, [account]);

  if (!account) return null;

  const isValid = account.cookie_status === "Valid";
  const statusColor = isValid ? "var(--green)" : "var(--red)";

  const handleSaveGeneralAndGames = async () => {
    setSaving(true);
    setErrorMsg("");
    try {
      localStorage.setItem("reiya_fav_games_" + account.user_id, favoriteGames.trim());
      const tagsList = tags.split(",").map(s => s.trim()).filter(Boolean);
      await invoke("edit_account", {
        userId: account.user_id,
        displayName: displayName.trim() || null,
        notes: notes.trim(),
        tags: tagsList,
        defaultPlaceId: defaultPlaceId.trim(),
        defaultGameName: defaultGameName.trim(),
        launchPresetName: launchPresetName.trim(),
        defaultPrivateServer: defaultPrivateServer.trim(),
        launcherPreference,
        launchDelaySeconds,
        autoRejoinEnabled: autoRejoin,
        launchCooldownSeconds: cooldown,
      });

      if (group !== (account.group || "")) {
        await invoke("set_account_group", { userId: account.user_id, group: group.trim() || null });
      }

      if (isFavorite !== !!account.is_favorite) {
        await invoke("toggle_favorite", { userId: account.user_id });
      }

      toast.success(t("ui_account_settings_updated_successfully"));
      onRefresh();
    } catch (e) {
      setErrorMsg(String(e));
    } finally {
      setSaving(false);
    }
  };

  const getCookie = async (): Promise<string> => {
    return await invoke<string>("get_account_cookie", { userId: account.user_id });
  };

  const handleFetchCookie = async () => {
    setCookieLoading(true);
    try {
      const ck = await getCookie();
      setCookieValue(ck);
      setShowCookie(true);
    } catch (e) {
      toast.error(t("ui_failed_to_decrypt_cookie").replace("{1}", String(e)));
    } finally {
      setCookieLoading(false);
    }
  };

  const handleCopyCookie = async () => {
    try {
      const ck = cookieValue || await getCookie();
      await navigator.clipboard.writeText(ck);
      toast.success(t("cookie_copied"));
    } catch (e) {
      toast.error(t("ui_failed_to_copy_cookie").replace("{1}", String(e)));
    }
  };

  const handleCopySavedPassword = async () => {
    if (!account.has_password) {
      toast.error(t("ui_no_password_is_saved_for_this"));
      return;
    }
    try {
      await invoke("copy_account_password", { userId: account.user_id });
      toast.success(t("ui_password_copied_the_clipboard_clears_in"));
    } catch (e) {
      toast.error(t("ui_failed_to_copy_password").replace("{1}", String(e)));
    }
  };

  const handleExportConfig = async () => {
    try {
      const cfg = {
        Username: account.username,
        UserId: account.user_id,
        Tags: tags.split(",").map(s => s.trim()).filter(Boolean),
        Notes: notes,
        DefaultPlaceId: defaultPlaceId,
        DefaultGameName: defaultGameName,
        LaunchPresetName: launchPresetName,
        DefaultPrivateServer: defaultPrivateServer,
        LauncherPreference: launcherPreference,
        LaunchDelaySeconds: launchDelaySeconds,
        IsFavorite: isFavorite,
        AutoRejoinEnabled: autoRejoin,
        LaunchCooldownSeconds: cooldown,
      };
      await navigator.clipboard.writeText(JSON.stringify(cfg, null, 2));
      toast.success(t("config_copied"));
    } catch (e) {
      toast.error(t("ui_export_failed").replace("{1}", String(e)));
    }
  };

  const handleImportConfig = async () => {
    try {
      const clipText = await readText();
      if (!clipText) { toast.error(t("clipboard_empty")); return; }
      const parsed = JSON.parse(clipText);
      if (typeof parsed !== "object" || parsed === null) { toast.error(t("invalid_json_format")); return; }
      if (parsed.DisplayName) setDisplayName(parsed.DisplayName);
      if (parsed.Notes) setNotes(parsed.Notes);
      if (Array.isArray(parsed.Tags)) setTags(parsed.Tags.join(", "));
      if (parsed.DefaultPlaceId) setDefaultPlaceId(parsed.DefaultPlaceId);
      if (parsed.DefaultGameName) setDefaultGameName(parsed.DefaultGameName);
      if (parsed.LaunchPresetName) setLaunchPresetName(parsed.LaunchPresetName);
      if (parsed.DefaultPrivateServer) setDefaultPrivateServer(parsed.DefaultPrivateServer);
      if (parsed.LauncherPreference !== undefined) setLauncherPreference(String(parsed.LauncherPreference));
      if (parsed.LaunchDelaySeconds !== undefined) setLaunchDelaySeconds(Number(parsed.LaunchDelaySeconds));
      if (parsed.AutoRejoinEnabled !== undefined) setAutoRejoin(Boolean(parsed.AutoRejoinEnabled));
      if (parsed.LaunchCooldownSeconds !== undefined) setCooldown(Number(parsed.LaunchCooldownSeconds));
      toast.success(t("config_imported"));
    } catch (e) {
      toast.error(t("ui_import_failed").replace("{1}", String(e)));
    }
  };

  // Utilities actions
  const handleSetRobloxDisplayName = async () => {
    if (!utilNewDisplayName.trim()) return;
    setUtilLoading(true); setUtilStatus(""); setUtilIsError(false);
    try {
      const ck = await getCookie();
      const res = await invoke<string>("set_display_name", { cookie: ck, newDisplayName: utilNewDisplayName.trim() });
      setUtilStatus(res);
      setUtilNewDisplayName("");
      onRefresh();
    } catch (e) {
      setUtilStatus(String(e)); setUtilIsError(true);
    } finally { setUtilLoading(false); }
  };

  const handleChangePassword = async () => {
    if (!utilCurrentPassword || !utilNewPassword) return;
    setUtilLoading(true); setUtilStatus(""); setUtilIsError(false);
    try {
      const ck = await getCookie();
      const res = await invoke<string>("change_password", { cookie: ck, currentPassword: utilCurrentPassword, newPassword: utilNewPassword });
      setUtilStatus(res);
      setUtilCurrentPassword(""); setUtilNewPassword("");
      onRefresh();
    } catch (e) {
      setUtilStatus(String(e)); setUtilIsError(true);
    } finally { setUtilLoading(false); }
  };

  const handleSignOutAll = async () => {
    setUtilLoading(true); setUtilStatus(""); setUtilIsError(false);
    try {
      const ck = await getCookie();
      const res = await invoke<string>("sign_out_all_sessions", { cookie: ck });
      setUtilStatus(res);
    } catch (e) {
      setUtilStatus(String(e)); setUtilIsError(true);
    } finally { setUtilLoading(false); }
  };

  const handleSendFriend = async () => {
    if (!utilTargetUser.trim()) return;
    setUtilLoading(true); setUtilStatus(""); setUtilIsError(false);
    try {
      const ck = await getCookie();
      const res = await invoke<string>("send_friend_request", { cookie: ck, targetUsername: utilTargetUser.trim() });
      setUtilStatus(res);
      setUtilTargetUser("");
    } catch (e) {
      setUtilStatus(String(e)); setUtilIsError(true);
    } finally { setUtilLoading(false); }
  };

  const handleBlockUser = async () => {
    if (!utilTargetUser.trim()) return;
    setUtilLoading(true); setUtilStatus(""); setUtilIsError(false);
    try {
      const ck = await getCookie();
      const res = await invoke<string>("block_user", { cookie: ck, targetUsername: utilTargetUser.trim() });
      setUtilStatus(res);
      setUtilTargetUser("");
    } catch (e) {
      setUtilStatus(String(e)); setUtilIsError(true);
    } finally { setUtilLoading(false); }
  };

  const addedDateStr = (account as any).added_at
    ? new Date((account as any).added_at).toLocaleDateString()
    : t("ui_saved");

  return (
    <HomeModal title={t("ui_account_settings").replace("{1}", String(account.username))} onClose={onClose} wide>
      <div style={{ display: "flex", height: 480, margin: "-12px -16px", borderRadius: 14, overflow: "hidden", background: "var(--g02)" }}>
        {/* LEFT SIDEBAR TABS */}
        <div style={{ width: 190, borderRight: "1px solid var(--g06)", background: "var(--panel-bg)", padding: "14px 10px", display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 }}>
          {/* Account Profile Header */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 6px", marginBottom: 10, borderBottom: "1px solid var(--g05)" }}>
            <MiniAvatar name={account.username} avatarUrl={account.avatar_url} size={36} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {account.display_name || account.username}
              </div>
              <div style={{ fontSize: 9.5, color: statusColor, fontWeight: 700 }}>
                {(account.cookie_status === "Banned" ? t("acc_status_banned") : account.cookie_status).toUpperCase()}
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          {[
            { id: "general", label: t("ui_general_profile"), icon: "👤" },
            { id: "games", label: t("ui_games_launch"), icon: "🎮" },
            { id: "notes", label: t("ui_notes_tags"), icon: "📝" },
            { id: "utilities", label: t("account_utilities_menu"), icon: "⚙️" },
            { id: "security", label: t("ui_security_cookie"), icon: "🔒" },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              style={{
                display: "flex", alignItems: "center", gap: 9,
                padding: "8px 10px", borderRadius: 8, border: "none",
                background: activeTab === tab.id ? "var(--g06)" : "transparent",
                color: activeTab === tab.id ? "#FFFFFF" : "var(--t3)",
                fontSize: 11, fontWeight: activeTab === tab.id ? 800 : 600,
                cursor: "pointer", textAlign: "start", transition: "all .12s",
              }}
            >
              <span style={{ fontSize: 13 }}>{tab.icon}</span>
              <span>{tab.label}</span>
            </button>
          ))}

          {/* Remove Account Button at Bottom */}
          {onRemoveAccount && (
            <div style={{ marginTop: "auto", paddingTop: 10, borderTop: "1px solid var(--g05)" }}>
              <button
                onClick={() => {
                  onClose();
                  onRemoveAccount(account.user_id, account.username);
                }}
                style={{
                  width: "100%", display: "flex", alignItems: "center", gap: 8,
                  padding: "8px 10px", borderRadius: 8, border: "1px solid rgba(248,113,113,0.25)",
                  background: "rgba(248,113,113,0.08)", color: "var(--red)",
                  fontSize: 10.5, fontWeight: 800, cursor: "pointer", transition: "all .12s",
                }}
              >
                <span>🗑️</span> {t("remove_account_menu")}
              </button>
            </div>
          )}
        </div>

        {/* RIGHT CONTENT CONFIGURATION PANE */}
        <div style={{ flex: 1, padding: "18px 22px", overflowY: "auto", display: "flex", flexDirection: "column" }}>
          {errorMsg && <ErrorMsg msg={errorMsg} />}

          {/* TAB 1: GENERAL & PROFILE */}
          {activeTab === "general" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <span style={{ fontSize: 12, fontWeight: 900, color: "var(--t1)", letterSpacing: "-0.2px" }}>{t("ui_general_profile")}</span>

              <div>
                <FieldLabel>{t("display_name_label")}</FieldLabel>
                <input
                  className="field glass-input"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder={t("leave_empty_username_desc")}
                  style={{ width: "100%", height: 34, fontSize: 11.5, outline: "none" }}
                  disabled={saving}
                />
              </div>

              <div>
                <FieldLabel>{t("ui_group_category")}</FieldLabel>
                <input
                  className="field glass-input"
                  value={group}
                  onChange={e => setGroup(e.target.value)}
                  placeholder={t("ui_e_g_main_farming_alts")}
                  style={{ width: "100%", height: 34, fontSize: 11.5, outline: "none" }}
                  disabled={saving}
                />
              </div>

              <div style={{ padding: "10px 14px", background: "var(--g03)", borderRadius: 10, border: "1px solid var(--g05)", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 11, display: "flex", justifyContent: "space-between", color: "var(--t2)" }}>
                  <span style={{ color: "var(--t3)" }}>Roblox User ID:</span>
                  <span style={{ fontFamily: "monospace", fontWeight: 700 }}>{account.user_id}</span>
                </div>
                <div style={{ fontSize: 11, display: "flex", justifyContent: "space-between", color: "var(--t2)" }}>
                  <span style={{ color: "var(--t3)" }}>{t("ui_added_date")}</span>
                  <span>{addedDateStr}</span>
                </div>
                <div style={{ fontSize: 11, display: "flex", justifyContent: "space-between", color: "var(--t2)" }}>
                  <span style={{ color: "var(--t3)" }}>{t("ui_cookie_health")}</span>
                  <span style={{ color: statusColor, fontWeight: 800 }}>
                    {account.cookie_status === "Banned" ? t("acc_status_banned") : account.cookie_status}
                  </span>
                </div>
                {account.status_reason && (
                  <div style={{
                    fontSize: 10.5, lineHeight: 1.45, color: "var(--red)",
                    background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.22)",
                    borderRadius: 7, padding: "6px 8px", overflowWrap: "anywhere",
                  }}>
                    {account.status_reason}
                  </div>
                )}
                {account.cookie_status === "Banned" && (
                  <button
                    onClick={() => void invoke("open_moderation_window", { userId: account.user_id }).catch(() => {})}
                    className="btn btn-ghost"
                    style={{
                      width: "100%", height: 30, fontSize: 11, fontWeight: 700, borderRadius: 8,
                      border: "1px solid rgba(248,113,113,0.35)", color: "var(--red)",
                    }}
                  >
                    {t("fix_moderation_menu")}
                  </button>
                )}
              </div>

              <div style={{ display: "flex", gap: 16, marginTop: 4 }}>
                <Toggle label={t("ui_favorite_pin")} value={isFavorite} onChange={setIsFavorite} />
              </div>
            </div>
          )}

          {/* TAB 2: GAMES & LAUNCH */}
          {activeTab === "games" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <span style={{ fontSize: 12, fontWeight: 900, color: "var(--accent)", letterSpacing: "-0.2px" }}>{t("ui_games_launch")}</span>

              <div>
                <FieldLabel>{t("default_place_id_label")}</FieldLabel>
                <input
                  className="field glass-input"
                  value={defaultPlaceId}
                  onChange={e => setDefaultPlaceId(e.target.value)}
                  placeholder={t("roblox_game_place_id_desc")}
                  style={{ width: "100%", height: 34, fontSize: 11.5, outline: "none" }}
                  disabled={saving}
                />
              </div>

              <div>
                <FieldLabel>{t("ui_default_game_name")}</FieldLabel>
                <input
                  className="field glass-input"
                  value={defaultGameName}
                  onChange={e => setDefaultGameName(e.target.value)}
                  placeholder={t("ui_e_g_anime_expedition_the_forge")}
                  style={{ width: "100%", height: 34, fontSize: 11.5, outline: "none" }}
                  disabled={saving}
                />
              </div>

              <div style={{ padding: "11px 13px", background: "color-mix(in srgb, var(--accent) 6%, transparent)", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--accent) 20%, transparent)", display: "flex", flexDirection: "column", gap: 9 }}>
                <span style={{ fontSize: 10.5, fontWeight: 900, color: "var(--accent)" }}>{t("ui_preset_name")}</span>
                <div>
                  <FieldLabel>{t("ui_preset_name")}</FieldLabel>
                  <input className="field glass-input" value={launchPresetName} onChange={e => setLaunchPresetName(e.target.value)} placeholder={t("ui_e_g_main_farming_preset")} style={{ width: "100%", height: 32, fontSize: 11, outline: "none" }} disabled={saving} />
                </div>
                <div>
                  <FieldLabel>{t("ui_private_server_url_code")}</FieldLabel>
                  <input className="field glass-input" value={defaultPrivateServer} onChange={e => setDefaultPrivateServer(e.target.value)} placeholder={t("ui_optional_private_server_link_or_code")} style={{ width: "100%", height: 32, fontSize: 11, outline: "none" }} disabled={saving} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <div>
                    <FieldLabel>{t("launcher")}</FieldLabel>
                    <select className="field glass-input" value={launcherPreference} onChange={e => setLauncherPreference(e.target.value)} style={{ width: "100%", height: 32, fontSize: 11, outline: "none" }} disabled={saving}>
                      <option value="">{t("ui_use_global_setting")}</option>
                      <option value="official">{t("official_roblox_name")}</option>
                      <option value="reiya">Reiya Built-in</option>
                      <option value="bloxstrap">Bloxstrap</option>
                      <option value="fishstrap">Fishstrap</option>
                      <option value="protocol">{t("system_protocol_name")}</option>
                    </select>
                  </div>
                  <div>
                    <FieldLabel>{t("ui_startup_delay_seconds")}</FieldLabel>
                    <input type="number" min={0} max={300} className="field glass-input" value={launchDelaySeconds} onChange={e => setLaunchDelaySeconds(Math.max(0, Math.min(300, Number(e.target.value))))} style={{ width: "100%", height: 32, fontSize: 11, outline: "none" }} disabled={saving} />
                  </div>
                </div>
              </div>

              <div>
                <FieldLabel>{t("ui_favorite_games_place_ids")}</FieldLabel>
                <input
                  className="field glass-input"
                  value={favoriteGames}
                  onChange={e => setFavoriteGames(e.target.value)}
                  placeholder="e.g. 7882829745, 123456789"
                  style={{ width: "100%", height: 34, fontSize: 11.5, outline: "none" }}
                  disabled={saving}
                />
                <div style={{ fontSize: 9.5, color: "var(--t3)", marginTop: 4 }}>
                  {t("ui_enter_place_ids_separated_by_commas")}
                </div>
              </div>

              <div>
                <FieldLabel>{t("launch_cooldown_label")}</FieldLabel>
                <input
                  type="number"
                  className="field glass-input"
                  min={0}
                  max={86400}
                  value={cooldown}
                  onChange={e => setCooldown(Math.min(86400, Math.max(0, Math.round(Number(e.target.value)) || 0)))}
                  style={{ width: "100%", height: 34, fontSize: 11.5, outline: "none" }}
                  disabled={saving}
                />
              </div>

              <div style={{ display: "flex", gap: 20, marginTop: 4 }}>
                <Toggle label={t("auto_rejoin")} value={autoRejoin} onChange={setAutoRejoin} />
              </div>
            </div>
          )}

          {/* TAB 3: NOTES & TAGS */}
          {activeTab === "notes" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <span style={{ fontSize: 12, fontWeight: 900, color: "var(--accent)", letterSpacing: "-0.2px" }}>{t("ui_notes_tags")}</span>

              <div>
                <FieldLabel>{t("tags_label")}</FieldLabel>
                <input
                  className="field glass-input"
                  value={tags}
                  onChange={e => setTags(e.target.value)}
                  placeholder={t("tags_placeholder")}
                  style={{ width: "100%", height: 34, fontSize: 11.5, outline: "none" }}
                  disabled={saving}
                />
              </div>

              <div>
                <FieldLabel>{t("description_notes_label")}</FieldLabel>
                <textarea
                  className="field glass-input"
                  rows={5}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder={t("notes_placeholder")}
                  style={{ width: "100%", fontSize: 11.5, outline: "none", resize: "vertical" }}
                  disabled={saving}
                />
              </div>
            </div>
          )}

          {/* TAB 4: ACCOUNT UTILITIES */}
          {activeTab === "utilities" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <span style={{ fontSize: 12, fontWeight: 900, color: "var(--amber)", letterSpacing: "-0.2px" }}>{t("account_utilities_menu")}</span>

              {utilStatus && (
                <div style={{ padding: "8px 12px", borderRadius: 8, fontSize: 11, fontWeight: 700, background: utilIsError ? "rgba(248,113,113,0.12)" : "rgba(52,211,153,0.12)", color: utilIsError ? "var(--red)" : "var(--green)", border: `1px solid ${utilIsError ? "rgba(248,113,113,0.25)" : "rgba(52,211,153,0.25)"}` }}>
                  {utilStatus}
                </div>
              )}

              {/* Set Display Name */}
              <div>
                <FieldLabel>{t("ui_change_roblox_display_name")}</FieldLabel>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="field glass-input"
                    value={utilNewDisplayName}
                    onChange={e => setUtilNewDisplayName(e.target.value)}
                    placeholder={t("new_display_name_placeholder")}
                    style={{ flex: 1, height: 32, fontSize: 11, outline: "none" }}
                    disabled={utilLoading}
                  />
                  <button onClick={handleSetRobloxDisplayName} disabled={utilLoading || !utilNewDisplayName.trim()} className="btn" style={{ padding: "0 12px", fontSize: 10.5, fontWeight: 800 }}>
                    {t("update_btn")}
                  </button>
                </div>
              </div>

              {/* Password Change */}
              <div>
                <FieldLabel>{t("ui_change_roblox_password")}</FieldLabel>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <input
                    type="password"
                    className="field glass-input"
                    value={utilCurrentPassword}
                    onChange={e => setUtilCurrentPassword(e.target.value)}
                    placeholder={t("current_password_placeholder")}
                    style={{ width: "100%", height: 32, fontSize: 11, outline: "none" }}
                    disabled={utilLoading}
                  />
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      type="password"
                      className="field glass-input"
                      value={utilNewPassword}
                      onChange={e => setUtilNewPassword(e.target.value)}
                      placeholder={t("new_password_placeholder")}
                      style={{ flex: 1, height: 32, fontSize: 11, outline: "none" }}
                      disabled={utilLoading}
                    />
                    <button onClick={handleChangePassword} disabled={utilLoading || !utilCurrentPassword || !utilNewPassword} className="btn" style={{ padding: "0 12px", fontSize: 10.5, fontWeight: 800 }}>
                      {t("change_password_btn")}
                    </button>
                  </div>
                </div>
              </div>

              {/* Friends & Block */}
              <div>
                <FieldLabel>{t("ui_social_actions_friend_block")}</FieldLabel>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="field glass-input"
                    value={utilTargetUser}
                    onChange={e => setUtilTargetUser(e.target.value)}
                    placeholder={t("target_username_placeholder")}
                    style={{ flex: 1, height: 32, fontSize: 11, outline: "none" }}
                    disabled={utilLoading}
                  />
                  <button onClick={handleSendFriend} disabled={utilLoading || !utilTargetUser.trim()} className="btn btn-ghost" style={{ padding: "0 10px", fontSize: 10.5 }}>
                    {t("ui_friend")}
                  </button>
                  <button onClick={handleBlockUser} disabled={utilLoading || !utilTargetUser.trim()} className="btn btn-ghost" style={{ padding: "0 10px", fontSize: 10.5, color: "var(--red)" }}>
                    {t("block_btn")}
                  </button>
                </div>
              </div>

              {/* Sign Out All Sessions */}
              <div style={{ marginTop: 4 }}>
                <button onClick={handleSignOutAll} disabled={utilLoading} className="btn btn-ghost" style={{ width: "100%", padding: "7px 0", fontSize: 11, color: "var(--amber)" }}>
                  {t("ui_sign_out_all_other_sessions")}
                </button>
              </div>
            </div>
          )}

          {/* TAB 5: SECURITY & COOKIE */}
          {activeTab === "security" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <span style={{ fontSize: 12, fontWeight: 900, color: "var(--red)", letterSpacing: "-0.2px" }}>{t("ui_security_cookie")}</span>

              <div>
                <FieldLabel>Roblox Cookie (.ROBLOSECURITY)</FieldLabel>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {showCookie ? (
                    <textarea
                      readOnly
                      rows={3}
                      value={cookieValue}
                      style={{ width: "100%", fontSize: 10, fontFamily: "monospace", padding: 8, borderRadius: 8, background: "var(--g03)", border: "1px solid var(--g07)", color: "var(--t2)", outline: "none", resize: "none" }}
                    />
                  ) : (
                    <div style={{ padding: "10px 14px", background: "rgba(248,113,113,0.06)", borderRadius: 8, border: "1px solid rgba(248,113,113,0.2)", fontSize: 11, color: "var(--t3)" }}>
                      {t("ui_roblox_cookies_grant_full_access_to")}
                    </div>
                  )}

                  <div style={{ display: "flex", gap: 8 }}>
                    {!showCookie ? (
                      <button onClick={handleFetchCookie} disabled={cookieLoading} className="btn btn-ghost" style={{ flex: 1, fontSize: 10.5 }}>
                        {cookieLoading ? t("checking") : t("ui_reveal_cookie")}
                      </button>
                    ) : (
                      <button onClick={() => setShowCookie(false)} className="btn btn-ghost" style={{ flex: 1, fontSize: 10.5 }}>
                        {t("ui_hide_cookie")}
                      </button>
                    )}
                    <button onClick={handleCopyCookie} className="btn" style={{ flex: 1, fontSize: 10.5, fontWeight: 800 }}>
                      {t("copy_cookie_menu")}
                    </button>
                  </div>
                </div>
              </div>

              <div style={{ padding: "12px 14px", background: "var(--g03)", borderRadius: 10, border: "1px solid var(--g05)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <div style={{ fontSize: 10, fontWeight: 800, color: "var(--t2)", marginBottom: 3 }}>{t("ui_saved_login_password")}</div>
                  <div style={{ fontSize: 9.5, color: "var(--t3)" }}>
                    {account.has_password ? t("ui_a_saved_password_is_available_for") : t("ui_no_password_was_saved_when_this")}
                  </div>
                </div>
                <button onClick={handleCopySavedPassword} disabled={!account.has_password} className="btn btn-ghost" style={{ flexShrink: 0, fontSize: 10.5, opacity: account.has_password ? 1 : 0.45 }}>
                  {t("copy_password_menu")}
                </button>
              </div>

              {/* Export / Import Config */}
              <div style={{ padding: "12px 14px", background: "var(--g03)", borderRadius: 10, border: "1px solid var(--g05)", display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
                <span style={{ fontSize: 10, fontWeight: 800, color: "var(--t3)" }}>{t("ui_export_import_config")}</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={handleExportConfig} className="btn btn-ghost" style={{ flex: 1, fontSize: 10.5 }}>
                    {t("ui_copy_config_json")}
                  </button>
                  <button onClick={handleImportConfig} className="btn btn-ghost" style={{ flex: 1, fontSize: 10.5 }}>
                    {t("ui_paste_config_json")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Bottom Save Action Bar for editable tabs */}
          {(activeTab === "general" || activeTab === "games" || activeTab === "notes") && (
            <div style={{ marginTop: "auto", paddingTop: 14, borderTop: "1px solid var(--g06)", display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button onClick={onClose} disabled={saving} className="btn btn-ghost" style={{ padding: "0 16px", height: 34, fontSize: 11 }}>
                {t("cancel")}
              </button>
              <button onClick={handleSaveGeneralAndGames} disabled={saving} className="btn" style={{ padding: "0 22px", height: 34, background: "#FFFFFF", color: "#000", fontWeight: 800, fontSize: 11 }}>
                {saving ? t("saving") : t("save_settings")}
              </button>
            </div>
          )}
        </div>
      </div>
    </HomeModal>
  );
};

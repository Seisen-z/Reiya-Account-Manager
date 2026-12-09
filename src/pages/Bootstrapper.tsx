import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useBootstrapper } from "../context/BootstrapperContext";
import { useLanguage } from "../context/LanguageContext";
import { useConfirm } from "../components/ConfirmDialog";
import type { RobloxInstall } from "../context/BootstrapperContext";
import {
  SettingsIcon, FlagIcon, GamepadIcon, StarIcon, LinkIcon,
  DownloadIcon, PackageIcon, RefreshIcon, ActivityIcon,
  ShieldCheckIcon, ZapIcon, CheckIcon, XIcon,
  SearchIcon, CpuIcon, ClockIcon,
} from "../components/Icons";

interface FastFlagPreset {
  id: string; name: string; description: string;
  category: string; flags: Record<string, any>;
}

interface LaunchDiagnostics {
  preferred_launcher: string;
  resolved_launcher: string;
  active_version: string | null;
  executable_path: string | null;
  executable_exists: boolean;
  protocol_handler: string | null;
  official_available: boolean;
  reiya_available: boolean;
  recommendation: string;
}

const KIND_COLORS: Record<string, string> = {
  official: "#60A5FA", bloxstrap: "#A78BFA", fishstrap: "#34D399", reiya: "var(--accent)",
};

const KindIcon = ({ kind, size = 14, color }: { kind: string; size?: number; color?: string }) => {
  const c = color ?? KIND_COLORS[kind] ?? "var(--t2)";
  switch (kind) {
    case "official":  return <GamepadIcon size={size} color={c} />;
    case "bloxstrap": return <PackageIcon size={size} color={c} />;
    case "fishstrap": return <ActivityIcon size={size} color={c} />;
    case "reiya":     return <StarIcon size={size} color={c} />;
    case "protocol":  return <LinkIcon size={size} color={c} />;
    case "auto":      return <SettingsIcon size={size} color={c} />;
    default:          return <CpuIcon size={size} color={c} />;
  }
};

const LAUNCHER_OPTIONS = [
  { id: "auto",      name: "Auto-detect",     subtitle: "Recommended", desc: "Tries Reiya, then official, then Windows default.", accentColor: "#8B8FA8", alwaysAvailable: true },
  { id: "reiya",     name: "Reiya",           subtitle: "Built-in",    desc: "Runs Reiya's standalone Roblox build directly.",      accentColor: "var(--accent)", alwaysAvailable: false },
  { id: "bloxstrap", name: "Bloxstrap",       subtitle: "Third-party", desc: "Runs Bloxstrap launcher directly if installed.",       accentColor: "#A78BFA", alwaysAvailable: false },
  { id: "fishstrap", name: "Fishstrap",       subtitle: "Third-party", desc: "Runs Fishstrap launcher directly if installed.",       accentColor: "#34D399", alwaysAvailable: false },
  { id: "official",  name: "Official Roblox", subtitle: "Vanilla",     desc: "Runs official vanilla Roblox client directly.",        accentColor: "#60A5FA", alwaysAvailable: false },
  { id: "protocol",  name: "System Protocol", subtitle: "URL Handler", desc: "Launches roblox-player:// via default Windows handler.",accentColor: "#818CF8", alwaysAvailable: true },
] as const;

export default function Bootstrapper() {
  const { t } = useLanguage();
  const confirmDialog = useConfirm();
  const [tab, setTab] = useState<"bootstrapper" | "fastflags">("bootstrapper");
  const [flagsCount, setFlagsCount] = useState(0);
  const [flagsDirty, setFlagsDirty] = useState(false);

  const fetchFlagsCount = () => {
    invoke<Record<string, any>>("get_fastflags")
      .then(d => setFlagsCount(Object.keys(d).length)).catch(() => {});
  };

  useEffect(() => { fetchFlagsCount(); }, [tab]);

  const switchTab = async (next: "bootstrapper" | "fastflags") => {
    if (next === tab) return;
    if (tab === "fastflags" && flagsDirty && !(await confirmDialog({
      title: t("bsp_discard_title"),
      message: t("bsp_discard_body"),
      confirmLabel: t("bsp_discard"),
      danger: true,
    }))) return;
    setFlagsDirty(false);
    setTab(next);
  };

  const tabs: { id: "bootstrapper" | "fastflags"; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: "bootstrapper", label: t("bsp_tab_client"), icon: <DownloadIcon size={13} /> },
    { id: "fastflags", label: "FastFlags", icon: <FlagIcon size={13} />, badge: flagsCount > 0 ? String(flagsCount) : undefined },
  ];

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--bg)", overflow: "hidden" }}>
      {/* Tabs */}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 4, padding: "10px 24px 0", borderBottom: "1px solid var(--g06)", flexShrink: 0, background: "var(--panel-bg)" }}>
        {tabs.map(tb => {
          const active = tab === tb.id;
          return (
            <button
              key={tb.id}
              onClick={() => void switchTab(tb.id)}
              aria-pressed={active}
              style={{
                display: "flex", alignItems: "center", gap: 7, padding: "9px 14px 11px", border: "none", background: "transparent",
                fontSize: 12.5, fontWeight: 800, cursor: "pointer", fontFamily: "inherit",
                color: active ? "var(--t1)" : "var(--t3)",
                borderBottom: `2px solid ${active ? (tb.id === "fastflags" ? "#A78BFA" : "var(--t1)") : "transparent"}`, marginBottom: -1,
              }}
            >
              {tb.icon}{tb.label}
              {tb.badge && <span style={{ fontSize: 10, fontWeight: 900, padding: "1px 7px", borderRadius: 99, background: "rgba(167,139,250,0.16)", color: "#A78BFA" }}>{tb.badge}</span>}
              {tb.id === "fastflags" && flagsDirty && <span title={t("bsp_unsaved")} style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--amber)" }} />}
            </button>
          );
        })}
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        {tab === "bootstrapper"
          ? <BootstrapperTab flagsCount={flagsCount} onSwitchTab={() => void switchTab("fastflags")} />
          : <FastFlagsTab flagsCount={flagsCount} onFlagsChanged={fetchFlagsCount} onDirtyChange={setFlagsDirty} />
        }
      </div>
    </div>
  );
}

function BootstrapperTab({ flagsCount, onSwitchTab }: { flagsCount: number; onSwitchTab: () => void }) {
  const { t } = useLanguage();
  const confirmDialog = useConfirm();
  const {
    status, progress, installing, checking, error, successMsg,
    detectedInstalls, detecting, preferredLauncher, autoUpdate, deployVersions,
    installedVersions, loadingInstalledVersions,
    channel, setChannel, customVersionHash, setCustomVersionHash, installMode, setInstallMode,
    checkUpdate, startInstall, scanInstalls, updateLauncherPreference, updateAutoUpdate,
    loadDeployVersions, loadInstalledVersions, useInstalledVersion,
  } = useBootstrapper();

  const [registering, setRegistering] = useState(false);
  const [regError, setRegError] = useState("");
  const [regSuccess, setRegSuccess] = useState("");
  const [managerMessage, setManagerMessage] = useState("");
  const [managingVersion, setManagingVersion] = useState("");
  const [diagnostics, setDiagnostics] = useState<LaunchDiagnostics | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);

  const refreshDiagnostics = async () => {
    setDiagnosticsLoading(true);
    try { setDiagnostics(await invoke<LaunchDiagnostics>("get_launch_diagnostics")); }
    catch { setDiagnostics(null); }
    finally { setDiagnosticsLoading(false); }
  };

  useEffect(() => {
    if (deployVersions.length === 0) loadDeployVersions();
    if (installedVersions.length === 0) loadInstalledVersions();
    refreshDiagnostics();
  }, []);

  useEffect(() => { refreshDiagnostics(); }, [preferredLauncher, status?.installed_version]);

  const handleRegisterProtocol = async () => {
    setRegistering(true); setRegError(""); setRegSuccess("");
    try {
      await invoke("bootstrapper_register_protocol");
      setRegSuccess("roblox-player:// protocol registered to Reiya successfully!");
    } catch (e) { setRegError(String(e)); } finally { setRegistering(false); }
  };

  // Inline label editor (replaces the old browser prompt)
  const [labelEdit, setLabelEdit] = useState<{ version: string; value: string } | null>(null);
  const saveVersionLabel = async () => {
    if (!labelEdit) return;
    const { version, value } = labelEdit;
    setManagingVersion(version); setManagerMessage("");
    try {
      await invoke("set_installed_roblox_version_label", { versionHash: version, label: value.trim() });
      setManagerMessage(value.trim() ? "Version label saved." : "Version label removed.");
      setLabelEdit(null);
      await loadInstalledVersions();
    } catch (e) { setManagerMessage(String(e)); } finally { setManagingVersion(""); }
  };

  const handleOpenVersion = async (version: string) => {
    try { await invoke("open_installed_roblox_version_folder", { versionHash: version }); }
    catch (e) { setManagerMessage(String(e)); }
  };

  const handleDeleteVersion = async (version: string) => {
    if (!(await confirmDialog({
      title: `Delete Roblox build ${version}?`,
      message: "The downloaded files for this version will be removed from your computer.",
      confirmLabel: "Delete",
      danger: true,
    }))) return;
    setManagingVersion(version); setManagerMessage("");
    try {
      await invoke("delete_installed_roblox_version", { versionHash: version });
      setManagerMessage("Local version deleted.");
      await loadInstalledVersions();
    } catch (e) { setManagerMessage(String(e)); } finally { setManagingVersion(""); }
  };

  const handleRepairVersion = async (version: string) => {
    setManagingVersion(version); setManagerMessage("");
    try {
      const report = await invoke<{ healthy: boolean; actions: string[]; missing: string[] }>("repair_installed_roblox_version", { versionHash: version });
      if (report.healthy) {
        setManagerMessage(`Repair complete: ${report.actions.join(", ")}.`);
      } else {
        setManagerMessage(`Missing ${report.missing.join(", ")}; downloading a clean copy now.`);
        await startInstall(version, channel, true);
      }
      await loadInstalledVersions();
    } catch (e) { setManagerMessage(String(e)); } finally { setManagingVersion(""); }
  };

  const formatBytes = (bytes: number) => bytes > 0 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : "Size unavailable";

  const isInstalled = !!status?.exe_path;
  const needsUpdate = status?.needs_update ?? true;
  const statusColor = !isInstalled ? "#F87171" : needsUpdate ? "#FBBF24" : "#34D399";
  const statusLabel = !isInstalled ? t("not_installed") : needsUpdate ? t("update_available") : t("up_to_date");

  const statusSentence = !isInstalled ? t("bsp_status_missing") : needsUpdate ? t("bsp_status_update") : t("bsp_status_ok");
  const smallBtn = (tone: "neutral" | "green" | "red" = "neutral"): React.CSSProperties => ({
    padding: "5px 10px", borderRadius: 7, fontSize: 10.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
    border: `1px solid ${tone === "green" ? "rgba(52,211,153,0.3)" : tone === "red" ? "rgba(248,113,113,0.3)" : "var(--g07)"}`,
    background: tone === "green" ? "rgba(52,211,153,0.1)" : tone === "red" ? "rgba(248,113,113,0.08)" : "var(--g03)",
    color: tone === "green" ? "var(--green)" : tone === "red" ? "var(--red)" : "var(--t2)",
  });
  const customMissing = installMode === "custom" && !customVersionHash.trim();

  return (
    <div className="scroll" style={{ height: "100%", overflowY: "auto" }}>
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: "22px 28px 32px", display: "flex", flexDirection: "column", gap: 18 }}>

        {/* ── Status ── */}
        <div style={{
          padding: 22, borderRadius: 18,
          background: `linear-gradient(135deg, ${statusColor}14 0%, var(--g01) 55%)`,
          border: `1px solid ${statusColor}35`,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
            <div style={{ width: 60, height: 60, borderRadius: 16, background: statusColor + "18", border: `1px solid ${statusColor}40`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, boxShadow: `0 0 28px ${statusColor}20` }}>
              <ShieldCheckIcon size={28} color={statusColor} />
            </div>
            <div style={{ flex: "1 1 260px", minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <span style={{ fontSize: 21, fontWeight: 900, color: "var(--t1)", letterSpacing: "-0.4px" }}>Reiya Bootstrapper</span>
                <span style={{ fontSize: 10.5, fontWeight: 800, padding: "3px 10px", borderRadius: 99, background: statusColor + "1C", color: statusColor, border: `1px solid ${statusColor}40`, display: "flex", alignItems: "center", gap: 5 }}>
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: statusColor }} />
                  {statusLabel}
                </span>
              </div>
              <div style={{ fontSize: 12.5, color: "var(--t2)", marginTop: 5 }}>{statusSentence}</div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
              <button onClick={() => checkUpdate()} disabled={checking || installing} className="glow-btn" style={ghostBtnStyle(checking || installing)}>
                <RefreshIcon size={12} />{checking ? t("checking") : t("bsp_check_updates")}
              </button>
              <button onClick={() => startInstall(undefined, undefined, true)} disabled={installing || checking} className="glow-btn"
                title={isInstalled && !needsUpdate ? t("bsp_reinstall_tip") : undefined}
                style={{
                  ...ghostBtnStyle(installing || checking),
                  padding: "9px 18px", fontSize: 12.5, fontWeight: 900,
                  ...(needsUpdate || !isInstalled ? { background: "var(--accent)", color: "var(--accent-text, #0a0a0a)", border: "none", boxShadow: "0 4px 16px var(--g15)" } : {}),
                }}>
                <DownloadIcon size={13} />
                {installing ? `${progress?.percent ?? 0}%`
                  : !isInstalled ? t("download_install")
                  : needsUpdate ? t("bsp_update_now")
                  : t("bsp_reinstall")}
              </button>
            </div>
          </div>

          {/* Facts */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
            <Fact label={t("current_version")} value={status?.installed_version ? status.installed_version.replace(/^version-/, "").substring(0, 16) : "—"} mono />
            <Fact label={t("launcher")} value={LAUNCHER_OPTIONS.find(o => o.id === preferredLauncher)?.name ?? preferredLauncher} color="var(--amber)" />
            <Fact label="FastFlags" value={`${flagsCount} ${t("active").toLowerCase()}`} color={flagsCount > 0 ? "#A78BFA" : undefined} onClick={onSwitchTab} title={t("bsp_open_fastflags")} />
            <Fact
              label={t("bsp_auto_update")}
              value={autoUpdate ? "On" : "Off"}
              color={autoUpdate ? "var(--green)" : undefined}
              onClick={() => updateAutoUpdate(!autoUpdate)}
              title={autoUpdate ? "Reiya checks for and installs Roblox updates automatically. Click to turn off." : "Roblox updates are never installed automatically. Click to turn on."}
              toggle={autoUpdate}
            />
          </div>

          {/* Progress */}
          {(installing || (progress && !progress.done)) && progress && (
            <div style={{ marginTop: 16, padding: "14px 16px", background: "var(--g02)", borderRadius: 12, border: "1px solid var(--g06)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: "var(--t1)" }}>{progress.stage}</div>
                  <div style={{ fontSize: 10.5, color: "var(--t2)", marginTop: 2 }}>{progress.package} · {progress.package_index}/{progress.total_packages}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 17, fontWeight: 900, color: "var(--amber)" }}>{progress.percent}%</div>
                  {progress.speed_kbps > 0 && <div style={{ fontSize: 10.5, color: "var(--t2)" }}>{formatSpeed(progress.speed_kbps)}</div>}
                </div>
              </div>
              <div style={{ height: 6, background: "var(--g04)", borderRadius: 99, overflow: "hidden" }}>
                <div style={{ height: "100%", width: `${progress.percent}%`, background: "linear-gradient(90deg, #FBBF24, #F59E0B)", borderRadius: 99, transition: "width .3s ease" }} />
              </div>
            </div>
          )}

          {(error || regError) && (
            <div style={{ marginTop: 12, padding: "10px 14px", background: "rgba(248,113,113,0.06)", border: "1px solid rgba(248,113,113,0.18)", borderRadius: 10, color: "var(--red)", fontSize: 12 }}>{error || regError}</div>
          )}
          {(successMsg || regSuccess) && (
            <div style={{ marginTop: 12, padding: "10px 14px", background: "rgba(52,211,153,0.06)", border: "1px solid rgba(52,211,153,0.18)", borderRadius: 10, color: "var(--green)", fontSize: 12, fontWeight: 700 }}>{successMsg || regSuccess}</div>
          )}
        </div>

        {/* ── Main grid ── */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.65fr) minmax(260px, 1fr)", gap: 18, alignItems: "start" }}>

          {/* Left column */}
          <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>

            {/* Launcher */}
            <Card icon={<ZapIcon size={14} color="var(--amber)" />} title={t("bsp_card_launcher")} desc={t("bsp_card_launcher_desc")}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 8 }}>
                {LAUNCHER_OPTIONS.map(opt => {
                  const isSelected = preferredLauncher === opt.id;
                  const available = opt.alwaysAvailable || !!detectedInstalls?.installs.find(i => i.kind === opt.id)?.found;
                  return <LauncherCard key={opt.id} id={opt.id} name={opt.name} subtitle={opt.subtitle} desc={opt.desc} accentColor={opt.accentColor} isSelected={isSelected} available={available}
                    onSelect={() => { if (available || isSelected) updateLauncherPreference(opt.id); }} />;
                })}
              </div>

              {/* Launch health */}
              <div style={{ marginTop: 12, padding: "12px 14px", borderRadius: 12, background: diagnostics?.executable_exists ? "rgba(52,211,153,0.05)" : "rgba(248,113,113,0.06)", border: `1px solid ${diagnostics?.executable_exists ? "rgba(52,211,153,0.2)" : "rgba(248,113,113,0.22)"}` }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 4 }}>
                      <span style={{ width: 8, height: 8, borderRadius: "50%", background: diagnostics?.executable_exists ? "var(--green)" : "var(--red)" }} />
                      <span style={{ fontSize: 12, fontWeight: 800, color: "var(--t1)" }}>{diagnostics?.executable_exists ? t("bsp_health_ok") : t("bsp_health_bad")}</span>
                      <span style={{ fontSize: 10.5, color: "var(--t3)" }}>{diagnosticsLoading ? t("checking") : `· ${t("bsp_uses")} ${diagnostics?.resolved_launcher || preferredLauncher}`}</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--t2)", lineHeight: 1.5 }}>{diagnostics?.recommendation || "Checking launcher configuration…"}</div>
                    {diagnostics?.executable_path && <div title={diagnostics.executable_path} style={{ marginTop: 4, fontSize: 10, color: "var(--t3)", fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{diagnostics.executable_path}</div>}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    <button onClick={refreshDiagnostics} disabled={diagnosticsLoading} style={smallBtn()}>{t("bsp_recheck")}</button>
                    {diagnostics?.official_available && preferredLauncher !== "official" && (
                      <button onClick={async () => { await updateLauncherPreference("official"); await refreshDiagnostics(); }} style={{ ...smallBtn(), border: "1px solid rgba(96,165,250,0.3)", background: "rgba(96,165,250,0.1)", color: "#60A5FA", fontWeight: 800 }}>Use Official</button>
                    )}
                  </div>
                </div>
              </div>

              {/* Protocol */}
              {isInstalled && (
                <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 12, padding: "11px 14px", borderRadius: 12, background: "var(--g02)", border: "1px solid var(--g05)" }}>
                  <LinkIcon size={14} color="#818CF8" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 800, color: "var(--t1)" }}>{t("bsp_protocol_title")}</div>
                    <div style={{ fontSize: 10.5, color: "var(--t3)", marginTop: 2 }}>{t("bsp_protocol_desc")}</div>
                  </div>
                  <button onClick={handleRegisterProtocol} disabled={registering || installing} style={{ ...smallBtn(), padding: "7px 12px", border: "1px solid rgba(129,140,248,0.3)", background: "rgba(129,140,248,0.08)", color: "#818CF8", fontWeight: 800, flexShrink: 0 }}>
                    {registering ? t("checking") : t("register_protocol")}
                  </button>
                </div>
              )}
            </Card>

            {/* Roblox version */}
            <Card icon={<PackageIcon size={14} color="#60A5FA" />} title={t("bsp_card_version")} desc={t("bsp_card_version_desc")}>
              <div style={{ display: "flex", gap: 4, marginBottom: 14, background: "var(--g03)", padding: 3, borderRadius: 10 }}>
                {([["latest", "Latest version (recommended)"], ["custom", "A specific version"]] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => { setInstallMode(mode); if (mode === "latest") setCustomVersionHash(""); }}
                    style={{
                      flex: 1, padding: "8px 12px", borderRadius: 8, border: "none", fontFamily: "inherit",
                      fontSize: 11.5, fontWeight: 800, cursor: "pointer", transition: "all .15s",
                      background: installMode === mode ? "var(--g10)" : "transparent",
                      color: installMode === mode ? "var(--t1)" : "var(--t3)",
                      boxShadow: installMode === mode ? "0 2px 8px rgba(0,0,0,0.3)" : "none",
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "grid", gridTemplateColumns: "110px 1fr", alignItems: "center", gap: 12 }}>
                  <label style={{ fontSize: 11.5, fontWeight: 700, color: "var(--t2)" }}>Channel</label>
                  <input type="text" value={channel} onChange={e => setChannel(e.target.value)} placeholder="LIVE" className="field glass-input"
                    style={{ padding: "8px 12px", fontSize: 11.5, outline: "none", fontFamily: "monospace" }} />
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "110px 1fr", alignItems: "center", gap: 12 }}>
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <label style={{ fontSize: 11.5, fontWeight: 700, color: "var(--t2)" }}>Version hash</label>
                    <span style={{ fontSize: 9.5, color: "var(--t3)" }}>{installMode === "latest" ? "Optional" : "Required"}</span>
                  </div>
                  <div style={{ display: "flex", gap: 8, minWidth: 0 }}>
                    <input
                      type="text"
                      value={customVersionHash}
                      onChange={e => {
                        setCustomVersionHash(e.target.value);
                        if (e.target.value.trim() && installMode !== "custom") setInstallMode("custom");
                      }}
                      placeholder={installMode === "latest" ? "Leave empty for the latest build" : "e.g. version-ce0bcd0fbd484804"}
                      className="field glass-input"
                      style={{ flex: 1, minWidth: 0, padding: "8px 12px", fontSize: 11.5, outline: "none", fontFamily: "monospace" }}
                    />
                    <select
                      value=""
                      onChange={e => { if (e.target.value) { setCustomVersionHash(e.target.value); setInstallMode("custom"); } }}
                      className="field glass-input"
                      style={{ width: 140, padding: "8px 8px", fontSize: 10.5, outline: "none" }}
                      title="Pick from deploy history or versions already on this PC"
                    >
                      <option value="">Quick pick…</option>
                      {status?.installed_version && (
                        <option value={status.installed_version}>Installed: {status.installed_version.substring(0, 15)}…</option>
                      )}
                      <optgroup label="Recent Roblox releases">
                        {deployVersions.map(v => (
                          <option key={`${v.version}-${v.date}`} value={v.version} disabled={v.version === "version-hidden"}>
                            {v.version.substring(0, 15)}… {v.date ? `(${v.date.split(" ")[0]})` : ""}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Downloaded on this PC">
                        {installedVersions.map(v => <option key={v.version} value={v.version}>{v.version.substring(0, 15)}…</option>)}
                      </optgroup>
                    </select>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 2, paddingTop: 12, borderTop: "1px solid var(--g05)" }}>
                  <div style={{ fontSize: 11, color: "var(--t3)", lineHeight: 1.45, flex: 1 }}>
                    {installMode === "latest"
                      ? "Downloads the newest Roblox client for channel " + (channel || "LIVE") + ". Your current version stays selected."
                      : customVersionHash
                        ? `Downloads Roblox ${customVersionHash} for channel ${channel || "LIVE"} and keeps your current version selected.`
                        : "Type or pick a version hash to download it."}
                  </div>
                  <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    {customVersionHash && installedVersions.some(v => v.version === customVersionHash) && (
                      <button onClick={() => useInstalledVersion(customVersionHash)} style={{ ...smallBtn("green"), padding: "7px 12px" }}>Switch instantly</button>
                    )}
                    <button
                      onClick={() => startInstall(installMode === "custom" ? customVersionHash : undefined, channel, installMode !== "custom" || !isInstalled)}
                      disabled={installing || checking || customMissing}
                      className="glow-btn"
                      style={{
                        padding: "8px 16px", borderRadius: 9, border: "none", fontFamily: "inherit",
                        background: "var(--accent)", color: "#0a0a0a", fontSize: 12, fontWeight: 800,
                        cursor: installing || checking || customMissing ? "not-allowed" : "pointer",
                        opacity: installing || checking || customMissing ? 0.5 : 1,
                        display: "flex", alignItems: "center", gap: 6,
                      }}
                    >
                      <DownloadIcon size={12} />
                      {installing ? `Downloading ${progress?.percent ?? 0}%` : "Download"}
                    </button>
                  </div>
                </div>
              </div>

              {preferredLauncher !== "reiya" && (
                <div style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 11, color: "var(--amber)", marginTop: 12, lineHeight: 1.45, padding: "9px 12px", borderRadius: 10, background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)" }}>
                  <span>⚠</span>
                  <span>Version and channel settings only apply when <b>Reiya (Built-in)</b> is your launcher. With "{LAUNCHER_OPTIONS.find(o => o.id === preferredLauncher)?.name ?? preferredLauncher}" selected, Reiya opens that app instead.</span>
                </div>
              )}
            </Card>

            {/* Downloaded versions */}
            {installedVersions.length > 0 && (
              <Card
                icon={<ClockIcon size={14} color="#34D399" />}
                title={t("bsp_card_downloaded")}
                desc={t("bsp_card_downloaded_desc") + (loadingInstalledVersions ? " Refreshing…" : "")}
              >
                {managerMessage && <div style={{ marginBottom: 10, padding: "8px 11px", borderRadius: 8, background: "var(--g03)", color: "var(--t2)", fontSize: 11 }}>{managerMessage}</div>}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {installedVersions.map(v => (
                    <div key={v.version} style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
                      padding: "10px 12px", borderRadius: 11,
                      background: v.is_current ? "rgba(52,211,153,0.06)" : "var(--g02)",
                      border: `1px solid ${v.is_current ? "rgba(52,211,153,0.3)" : "var(--g05)"}`,
                    }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        {labelEdit?.version === v.version ? (
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                              autoFocus
                              value={labelEdit.value}
                              onChange={e => setLabelEdit({ version: v.version, value: e.target.value })}
                              onKeyDown={e => { if (e.key === "Enter") void saveVersionLabel(); if (e.key === "Escape") setLabelEdit(null); }}
                              placeholder="Label, e.g. Stable build (leave empty to remove)"
                              className="field glass-input"
                              style={{ flex: 1, minWidth: 0, padding: "5px 9px", fontSize: 11, outline: "none" }}
                            />
                            <button onClick={() => void saveVersionLabel()} disabled={managingVersion === v.version} style={{ padding: "5px 10px", borderRadius: 7, border: "none", background: "var(--accent)", color: "#0a0a0a", fontSize: 10.5, fontWeight: 800, cursor: "pointer" }}>Save</button>
                            <button onClick={() => setLabelEdit(null)} style={smallBtn()}>Cancel</button>
                          </div>
                        ) : (
                          <>
                            <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                              {v.label && <span style={{ fontSize: 11.5, fontWeight: 800, color: "var(--t1)", flexShrink: 0 }}>{v.label}</span>}
                              <span style={{ fontSize: 11, fontWeight: 700, color: v.label ? "var(--t3)" : "var(--t1)", fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.version}</span>
                            </div>
                            <div style={{ fontSize: 10, color: "var(--t3)", marginTop: 2 }}>
                              {formatBytes(v.size_bytes)}{v.installed_at ? ` · Downloaded ${new Date(v.installed_at).toLocaleString()}` : ""}
                            </div>
                          </>
                        )}
                      </div>
                      {labelEdit?.version !== v.version && (
                        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          {v.is_current ? (
                            <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 800, color: "var(--green)", padding: "0 4px" }}><CheckIcon size={11} /> In use</span>
                          ) : (
                            <button disabled={managingVersion === v.version} onClick={() => useInstalledVersion(v.version)} style={{ ...smallBtn("green"), fontWeight: 800 }}>Use</button>
                          )}
                          <button disabled={managingVersion === v.version} onClick={() => handleRepairVersion(v.version)} title="Check the files and fix anything missing" style={smallBtn()}>Repair</button>
                          <button onClick={() => handleOpenVersion(v.version)} title="Open this version's folder" style={smallBtn()}>Folder</button>
                          <button disabled={managingVersion === v.version} onClick={() => setLabelEdit({ version: v.version, value: v.label || "" })} title="Give this version a name" style={smallBtn()}>Label</button>
                          {!v.is_current && <button disabled={managingVersion === v.version} onClick={() => handleDeleteVersion(v.version)} style={smallBtn("red")}>Delete</button>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>

          {/* Right column */}
          <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
            <Card
              icon={<SearchIcon size={14} color="var(--t2)" />}
              title={t("bsp_card_found")}
              desc={t("bsp_card_found_desc")}
              action={
                <button onClick={scanInstalls} disabled={detecting} style={{ ...smallBtn(), display: "flex", alignItems: "center", gap: 5, cursor: detecting ? "not-allowed" : "pointer" }}>
                  <RefreshIcon size={10} />{detecting ? "Scanning…" : "Scan again"}
                </button>
              }
            >
              {!detectedInstalls
                ? <div style={{ color: "var(--t3)", fontSize: 11.5, padding: "6px 0" }}>Scanning…</div>
                : <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {detectedInstalls.installs.map(i => <InstallCard key={i.kind} install={i} />)}
                  </div>}
            </Card>

            <Card icon={<ActivityIcon size={14} color="var(--t3)" />} title={t("bsp_card_how")}>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {[
                  { n: 1, a: "Check",    d: "Reiya checks if Roblox has a newer version than the one you have." },
                  { n: 2, a: "Download", d: "Only the files that changed are downloaded, so updates are quick." },
                  { n: 3, a: "Install",  d: "The new files are unpacked into the right folders automatically." },
                  { n: 4, a: "Connect",  d: "Reiya can register as your Roblox launcher, so Play buttons in your browser open through it." },
                ].map(({ n, a, d }) => (
                  <div key={n} style={{ display: "flex", gap: 10, padding: "8px 0", borderBottom: n < 4 ? "1px solid var(--g04)" : "none" }}>
                    <span style={{ width: 20, height: 20, borderRadius: "50%", background: "var(--g05)", color: "var(--t2)", fontSize: 10, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{n}</span>
                    <div>
                      <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--t1)" }}>{a}</div>
                      <div style={{ fontSize: 10.5, color: "var(--t3)", lineHeight: 1.45, marginTop: 1 }}>{d}</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Titled section card used on the Bootstrapper page. */
function Card({ icon, title, desc, action, children }: { icon: React.ReactNode; title: string; desc?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={{ padding: 18, borderRadius: 16, background: "var(--g01)", border: "1px solid var(--g05)" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: 14 }}>
        <div style={{ width: 30, height: 30, borderRadius: 9, background: "var(--g04)", border: "1px solid var(--g06)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{icon}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ fontSize: 14, fontWeight: 900, color: "var(--t1)", margin: 0 }}>{title}</h2>
          {desc && <div style={{ fontSize: 11, color: "var(--t3)", marginTop: 2, lineHeight: 1.45 }}>{desc}</div>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Small labelled fact in the status card; clickable when onClick is given. */
function Fact({ label, value, color, mono, onClick, title, toggle }: {
  label: string; value: string; color?: string; mono?: boolean; onClick?: () => void; title?: string; toggle?: boolean;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      onClick={onClick}
      title={title}
      style={{
        display: "flex", alignItems: "center", gap: 8, padding: "7px 12px", borderRadius: 10, fontFamily: "inherit",
        background: "var(--g03)", border: "1px solid var(--g06)", cursor: onClick ? "pointer" : "default", textAlign: "left",
      }}
    >
      <span style={{ fontSize: 10.5, color: "var(--t3)", fontWeight: 700 }}>{label}</span>
      {toggle !== undefined && (
        <span style={{ width: 26, height: 14, borderRadius: 99, background: toggle ? "rgba(52,211,153,0.25)" : "var(--g06)", border: `1px solid ${toggle ? "var(--green)" : "var(--g10)"}`, position: "relative", flexShrink: 0 }}>
          <span style={{ position: "absolute", top: 1, left: toggle ? 13 : 1, width: 10, height: 10, borderRadius: "50%", background: toggle ? "var(--green)" : "#8B8FA8", transition: "left .15s" }} />
        </span>
      )}
      <span style={{ fontSize: 11.5, fontWeight: 800, color: color ?? "var(--t1)", fontFamily: mono ? "monospace" : "inherit" }}>{value}</span>
    </Tag>
  );
}

function LauncherCard({ id, name, subtitle, desc, accentColor, isSelected, available, onSelect }: {
  id: string; name: string; subtitle: string; desc: string;
  accentColor: string; isSelected: boolean; available: boolean; onSelect: () => void;
}) {
  const [hov, setHov] = useState(false);
  const selectable = available || isSelected;
  return (
    <div
      onClick={selectable ? onSelect : undefined}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      role="radio"
      aria-checked={isSelected}
      aria-disabled={!selectable}
      title={available ? desc : `${name} isn't installed on this PC, so it can't be used.`}
      style={{
        padding: "12px 14px", borderRadius: 12, cursor: selectable ? "pointer" : "not-allowed",
        background: isSelected ? accentColor + "07" : hov && selectable ? "var(--g02)" : "var(--g01)",
        border: `1px solid ${isSelected ? accentColor + "50" : hov && selectable ? "var(--g07)" : "var(--g04)"}`,
        opacity: available ? 1 : 0.45,
        transition: "all .15s ease",
        display: "flex", alignItems: "center", gap: 12, position: "relative", overflow: "hidden",
      }}
    >
      {/* Selected glow edge */}
      {isSelected && (
        <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, background: accentColor, borderRadius: "12px 0 0 12px" }} />
      )}

      <div style={{ width: 34, height: 34, borderRadius: 9, flexShrink: 0, background: isSelected ? accentColor + "18" : "var(--g04)", border: `1px solid ${isSelected ? accentColor + "35" : "var(--g06)"}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <KindIcon kind={id} size={15} color={isSelected ? accentColor : "var(--t3)"} />
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
          <span style={{ fontSize: 12, fontWeight: 800, color: isSelected ? "var(--t1)" : "var(--t2)" }}>{name}</span>
          <span style={{ fontSize: 8.5, color: "var(--t3)", background: "var(--g04)", padding: "1px 5px", borderRadius: 4, fontWeight: 600 }}>{subtitle}</span>
        </div>
        <div style={{ fontSize: 9.5, color: "var(--t3)", lineHeight: 1.3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{desc}</div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flexShrink: 0 }}>
        <div style={{ width: 16, height: 16, borderRadius: "50%", border: `2px solid ${isSelected ? accentColor : "var(--g15)"}`, background: isSelected ? accentColor : "transparent", display: "flex", alignItems: "center", justifyContent: "center", transition: "all .12s" }}>
          {isSelected && <div style={{ width: 5, height: 5, borderRadius: "50%", background: "var(--bg)" }} />}
        </div>
        <span style={{ fontSize: 7.5, fontWeight: 800, padding: "1.5px 5px", borderRadius: 4, color: available ? "var(--green)" : "var(--t3)", background: available ? "rgba(52,211,153,0.08)" : "var(--g03)" }}>
          {available ? "READY" : "NOT INSTALLED"}
        </span>
      </div>
    </div>
  );
}

function InstallCard({ install }: { install: RobloxInstall }) {
  const color = KIND_COLORS[install.kind] ?? "var(--t2)";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 11px", background: "var(--g01)", borderRadius: 10, border: `1px solid ${install.found ? "var(--g05)" : "var(--g02)"}`, opacity: install.found ? 1 : 0.45 }}>
      <div style={{ width: 26, height: 26, borderRadius: 7, flexShrink: 0, background: install.found ? color + "12" : "var(--g02)", border: `1px solid ${install.found ? color + "28" : "var(--g04)"}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <KindIcon kind={install.kind} size={12} color={install.found ? color : "var(--t3)"} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 2 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: install.found ? "var(--t1)" : "var(--t3)" }}>{install.name}</span>
          {install.is_protocol_handler && <span style={{ fontSize: 7.5, padding: "1px 5px", borderRadius: 4, background: color + "20", color, fontWeight: 800 }}>ACTIVE</span>}
        </div>
        {install.version && <div style={{ fontSize: 9, color: "var(--t3)", fontFamily: "monospace" }}>{install.version}</div>}
      </div>
      <span style={{ fontSize: 8, fontWeight: 800, padding: "2px 6px", borderRadius: 4, color: install.found ? "var(--green)" : "var(--t3)", background: install.found ? "rgba(52,211,153,0.08)" : "var(--g03)", flexShrink: 0 }}>
        {install.found ? "FOUND" : "MISSING"}
      </span>
    </div>
  );
}

function FastFlagsTab({ flagsCount, onFlagsChanged, onDirtyChange }: { flagsCount: number; onFlagsChanged: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const confirmDialog = useConfirm();
  const [flags, setFlags] = useState<Record<string, any>>({});
  // What's saved on disk, to detect unsaved edits
  const [savedSnapshot, setSavedSnapshot] = useState("{}");
  const dirty = JSON.stringify(flags) !== savedSnapshot;
  useEffect(() => { onDirtyChange(dirty); }, [dirty]);
  useEffect(() => () => onDirtyChange(false), []);
  const [presets, setPresets] = useState<FastFlagPreset[]>([]);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [error, setError] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");
  const [activeCategory, setActiveCategory] = useState("All");

  useEffect(() => {
    invoke<Record<string, any>>("get_fastflags").then(f => { setFlags(f); setSavedSnapshot(JSON.stringify(f)); }).catch(() => {});
    invoke<FastFlagPreset[]>("get_fastflag_presets").then(setPresets).catch(() => {});
  }, []);

  const handleSave = async () => {
    setSaving(true); setError(""); setSaveSuccess(false);
    try { await invoke("save_fastflags", { flags }); setSavedSnapshot(JSON.stringify(flags)); setSaveSuccess(true); onFlagsChanged(); setTimeout(() => setSaveSuccess(false), 3000); }
    catch (e) { setError(String(e)); } finally { setSaving(false); }
  };

  const isPresetApplied = (p: FastFlagPreset) =>
    Object.entries(p.flags).every(([k, v]) => k in flags && String(flags[k]) === String(v));
  const applyPreset = (p: FastFlagPreset) => setFlags(prev => ({ ...prev, ...p.flags }));
  const removePreset = (p: FastFlagPreset) => setFlags(prev => {
    const n = { ...prev };
    Object.keys(p.flags).forEach(k => delete n[k]);
    return n;
  });
  const removeFlag = (key: string) => setFlags(prev => { const n = { ...prev }; delete n[key]; return n; });
  const addFlag = () => {
    if (!newKey.trim()) return;
    let v: any = newVal;
    if (newVal === "true") v = true; else if (newVal === "false") v = false;
    else if (!isNaN(Number(newVal)) && newVal !== "") v = Number(newVal);
    setFlags(prev => ({ ...prev, [newKey.trim()]: v }));
    setNewKey(""); setNewVal("");
  };
  const updateFlagValue = (key: string, raw: string) => {
    let v: any = raw;
    if (raw === "true") v = true; else if (raw === "false") v = false;
    else if (!isNaN(Number(raw)) && raw !== "") v = Number(raw);
    setFlags(prev => ({ ...prev, [key]: v }));
  };

  const filteredFlags = Object.entries(flags).filter(([k]) => k.toLowerCase().includes(search.toLowerCase()));
  const categories = ["All", ...Array.from(new Set(presets.map(p => p.category)))];
  const filteredPresets = presets.filter(p => activeCategory === "All" || p.category === activeCategory);

  const exportFlags = () => {
    const blob = new Blob([JSON.stringify(flags, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "ClientAppSettings.json"; a.click();
    URL.revokeObjectURL(url);
  };
  const importFlags = () => {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".json";
    input.onchange = e => {
      const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return;
      const r = new FileReader();
      r.onload = ev => { try { setFlags(prev => ({ ...prev, ...JSON.parse(ev.target?.result as string) })); } catch { setError("Failed to parse JSON."); } };
      r.readAsText(file);
    };
    input.click();
  };

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", overflow: "hidden" }}>

      {/* FastFlags hero header */}
      <div style={{
        padding: "20px 28px", flexShrink: 0,
        background: "linear-gradient(135deg, rgba(167,139,250,0.06) 0%, transparent 60%)",
        borderBottom: "1px solid var(--g06)",
      }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{ width: 46, height: 46, borderRadius: 12, background: "rgba(167,139,250,0.12)", border: "1px solid rgba(167,139,250,0.25)", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 0 20px rgba(167,139,250,0.1)" }}>
              <FlagIcon size={20} color="#A78BFA" />
            </div>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 18, fontWeight: 900, color: "var(--t1)", letterSpacing: "-0.3px" }}>FastFlags</span>
                <span style={{ fontSize: 10, fontWeight: 800, padding: "3px 9px", borderRadius: 99, background: "rgba(167,139,250,0.12)", color: "#A78BFA", border: "1px solid rgba(167,139,250,0.25)" }}>
                  {flagsCount} active
                </span>
              </div>
              <div style={{ fontSize: 11, color: "var(--t3)", marginTop: 2 }}>Inject client-side flags into the Roblox runtime before launch</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={importFlags} title="Add flags from a ClientAppSettings.json file" style={ghostBtnStyle(false)}><PackageIcon size={11} />Import</button>
            <button onClick={exportFlags} title="Save these flags as ClientAppSettings.json" style={ghostBtnStyle(false)}><DownloadIcon size={11} />Export</button>
            <button onClick={async () => { if (await confirmDialog({ title: "Clear all FastFlags?", message: "Every FastFlag in the list will be removed. Nothing is saved until you press Save.", confirmLabel: "Clear all", danger: true })) setFlags({}); }} style={{ ...ghostBtnStyle(false), color: "var(--red)", border: "1px solid rgba(248,113,113,0.2)", background: "rgba(248,113,113,0.04)" }}>
              <XIcon size={11} />Clear All
            </button>
          </div>
        </div>
      </div>

      {/* Body: presets left + editor right */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>

        {/* Presets panel */}
        <div style={{ width: 256, flexShrink: 0, borderRight: "1px solid var(--g05)", display: "flex", flexDirection: "column", background: "rgba(8,9,12,0.3)" }}>
          <div style={{ padding: "12px 12px 8px", borderBottom: "1px solid var(--g05)" }}>
            <div style={{ fontSize: 9.5, fontWeight: 800, color: "var(--t3)", letterSpacing: "0.12em", marginBottom: 8 }}>PRESET CATEGORIES</div>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {categories.map(cat => (
                <button key={cat} onClick={() => setActiveCategory(cat)} style={{ padding: "3px 9px", borderRadius: 7, border: "none", fontSize: 9.5, fontWeight: 700, cursor: "pointer", transition: "all .15s", background: activeCategory === cat ? "rgba(167,139,250,0.14)" : "var(--g03)", color: activeCategory === cat ? "#A78BFA" : "var(--t2)" }}>{cat}</button>
              ))}
            </div>
          </div>
          <div className="scroll" style={{ flex: 1, padding: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            {filteredPresets.map(preset => {
              const applied = isPresetApplied(preset);
              return (
              <div key={preset.id}
                style={{ background: applied ? "rgba(34,197,94,0.04)" : "var(--g01)", border: `1px solid ${applied ? "rgba(34,197,94,0.35)" : "var(--g05)"}`, borderRadius: 11, padding: "11px 12px", transition: "border-color .15s" }}
                onMouseEnter={e => e.currentTarget.style.borderColor = applied ? "rgba(34,197,94,0.6)" : "var(--g09)"}
                onMouseLeave={e => e.currentTarget.style.borderColor = applied ? "rgba(34,197,94,0.35)" : "var(--g05)"}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 4 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--t1)" }}>{preset.name}</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0, marginLeft: 6 }}>
                    {applied && (
                      <span style={{ fontSize: 8, padding: "2px 6px", borderRadius: 4, background: "rgba(34,197,94,0.12)", color: "var(--green)", fontWeight: 800 }}>✓ ON</span>
                    )}
                    <span style={{ fontSize: 8, padding: "2px 6px", borderRadius: 4, background: "var(--g04)", color: "var(--t3)", fontWeight: 800 }}>{preset.category}</span>
                  </div>
                </div>
                <div style={{ fontSize: 10, color: "var(--t3)", lineHeight: 1.4, marginBottom: 8 }}>{preset.description}</div>
                <div style={{ fontSize: 9, color: "var(--t3)", fontWeight: 700, marginBottom: 7 }}>{Object.keys(preset.flags).length} flags</div>
                {applied ? (
                  <AppliedPresetButton onRemove={() => removePreset(preset)} />
                ) : (
                  <button onClick={() => applyPreset(preset)} className="glow-btn"
                    style={{ width: "100%", padding: "5px 0", borderRadius: 7, border: "1px solid rgba(167,139,250,0.2)", background: "rgba(167,139,250,0.05)", color: "#A78BFA", fontSize: 10, fontWeight: 700, cursor: "pointer", transition: "all .12s", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}
                    onMouseEnter={e => e.currentTarget.style.background = "rgba(167,139,250,0.12)"}
                    onMouseLeave={e => e.currentTarget.style.background = "rgba(167,139,250,0.05)"}>
                    <PackageIcon size={10} color="#A78BFA" /> Apply
                  </button>
                )}
              </div>
              );
            })}
          </div>
        </div>

        {/* Editor */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {/* Toolbar */}
          <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--g05)", background: "rgba(8,9,12,0.2)", display: "flex", alignItems: "center", gap: 9 }}>
            <div style={{ flex: 1, position: "relative" }}>
              <SearchIcon size={11} color="var(--t3)" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
              <input type="text" placeholder="Search flag name…" value={search} onChange={e => setSearch(e.target.value)} className="field glass-input" style={{ paddingLeft: 30, padding: "7px 12px 7px 30px", fontSize: 11.5, outline: "none" }} />
            </div>
            <span style={{ fontSize: 10.5, color: "var(--t3)", fontWeight: 700, flexShrink: 0 }}>{filteredFlags.length} / {Object.keys(flags).length}</span>
          </div>

          <div className="scroll" style={{ flex: 1, padding: "14px 16px" }}>
            {/* Add new */}
            <div style={{ display: "flex", gap: 8, marginBottom: 12, padding: "10px 12px", background: "var(--g01)", borderRadius: 10, border: "1px solid var(--g05)" }}>
              <input type="text" placeholder="FFlag name…" value={newKey} onChange={e => setNewKey(e.target.value)} onKeyDown={e => e.key === "Enter" && addFlag()} className="field glass-input" style={{ flex: 2, padding: "7px 11px", fontSize: 11, outline: "none" }} />
              <input type="text" placeholder="Value" value={newVal} onChange={e => setNewVal(e.target.value)} onKeyDown={e => e.key === "Enter" && addFlag()} className="field glass-input" style={{ flex: 1, padding: "7px 11px", fontSize: 11, outline: "none" }} />
              <button onClick={addFlag} className="glow-btn" style={{ padding: "7px 16px", borderRadius: 8, border: "none", background: "var(--accent)", color: "var(--accent-text)", fontSize: 11.5, fontWeight: 800, cursor: "pointer" }}
                onMouseEnter={e => e.currentTarget.style.filter = "brightness(1.1)"}
                onMouseLeave={e => e.currentTarget.style.filter = "none"}>
                Add
              </button>
            </div>

            {filteredFlags.length === 0
              ? <div style={{ textAlign: "center", padding: "48px 0", color: "var(--t3)", fontSize: 12 }}>
                  {Object.keys(flags).length === 0 ? "No flags configured. Apply a preset or add one above." : "No flags match your search."}
                </div>
              : <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {filteredFlags.map(([k, v]) => <FlagRow key={k} flagKey={k} value={v} onChange={raw => updateFlagValue(k, raw)} onRemove={() => removeFlag(k)} />)}
                </div>
            }
          </div>

          {/* Save footer */}
          <div style={{ padding: "11px 16px", borderTop: "1px solid var(--g05)", background: "rgba(8,9,12,0.4)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {saveSuccess && <span style={{ color: "var(--green)", fontSize: 11.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}><CheckIcon size={12} color="var(--green)" /> FastFlags saved and applied.</span>}
              {!saveSuccess && dirty && (
                <span style={{ color: "var(--amber)", fontSize: 11.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--amber)" }} /> Unsaved changes — press Save to apply them
                </span>
              )}
              {dirty && (
                <button onClick={() => setFlags(JSON.parse(savedSnapshot))} style={{ border: "none", background: "transparent", color: "var(--t3)", fontSize: 11, fontWeight: 700, cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }}>
                  Undo changes
                </button>
              )}
              {error && <span style={{ color: "var(--red)", fontSize: 12 }}>{error}</span>}
            </div>
            <button onClick={handleSave} disabled={saving || !dirty} className="glow-btn" style={{ padding: "8px 20px", borderRadius: 9, border: "none", background: saving || !dirty ? "var(--g08)" : "var(--accent)", color: saving || !dirty ? "var(--t3)" : "#0a0a0a", fontSize: 12, fontWeight: 800, cursor: saving || !dirty ? "not-allowed" : "pointer", opacity: saving || !dirty ? 0.6 : 1, boxShadow: dirty ? "0 4px 14px rgba(232,232,232,.15)" : "none", display: "flex", alignItems: "center", gap: 6 }}
              onMouseEnter={e => { if (!saving) e.currentTarget.style.filter = "brightness(1.1)"; }}
              onMouseLeave={e => { if (!saving) e.currentTarget.style.filter = "none"; }}>
              <CheckIcon size={12} color={saving ? "var(--t3)" : "#0a0a0a"} />
              {saving ? "Saving…" : "Save FastFlags"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "✓ Applied" button that turns into "✕ Remove" on hover. */
function AppliedPresetButton({ onRemove }: { onRemove: () => void }) {
  const [hov, setHov] = useState(false);
  return (
    <button
      onClick={onRemove}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      title="Remove this preset's flags"
      style={{
        width: "100%", padding: "5px 0", borderRadius: 7, fontSize: 10, fontWeight: 700, cursor: "pointer", transition: "all .12s",
        display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
        border: `1px solid ${hov ? "rgba(248,113,113,0.3)" : "rgba(34,197,94,0.25)"}`,
        background: hov ? "rgba(248,113,113,0.1)" : "rgba(34,197,94,0.08)",
        color: hov ? "var(--red)" : "var(--green)",
      }}
    >
      {hov ? <><XIcon size={10} color="var(--red)" /> Remove</> : <><CheckIcon size={10} color="var(--green)" /> Applied</>}
    </button>
  );
}

function FlagRow({ flagKey, value, onChange, onRemove }: { flagKey: string; value: any; onChange: (v: string) => void; onRemove: () => void }) {
  const isBool = typeof value === "boolean";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "var(--g01)", borderRadius: 8, border: "1px solid var(--g04)", transition: "border-color .15s" }}
      onMouseEnter={e => (e.currentTarget as HTMLDivElement).style.borderColor = "var(--g08)"}
      onMouseLeave={e => (e.currentTarget as HTMLDivElement).style.borderColor = "var(--g04)"}>
      <div style={{ flex: 2, fontSize: 10.5, color: "var(--t1)", fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{flagKey}</div>
      {isBool
        ? <div onClick={() => onChange(value ? "false" : "true")} style={{ width: 34, height: 18, borderRadius: 99, background: value ? "var(--g15)" : "var(--g04)", border: `1px solid ${value ? "var(--g30)" : "var(--g08)"}`, position: "relative", cursor: "pointer", transition: "all .15s", flexShrink: 0 }}>
            <div style={{ position: "absolute", top: 2, left: value ? 17 : 2, width: 12, height: 12, borderRadius: "50%", background: value ? "var(--accent)" : "#8B8FA8", transition: "all .15s" }} />
          </div>
        : <input type="text" value={String(value)} onChange={e => onChange(e.target.value)} className="glass-input" style={{ flex: 1, padding: "5px 9px", fontSize: 10.5, fontFamily: "monospace", color: typeof value === "number" ? "#60A5FA" : "var(--t2)", outline: "none" }} />
      }
      <span style={{ fontSize: 8.5, padding: "2px 6px", borderRadius: 4, background: "var(--g03)", color: "var(--t3)", fontWeight: 800, flexShrink: 0 }}>{typeof value}</span>
      <button onClick={onRemove} className="glow-btn" style={{ width: 22, height: 22, borderRadius: 5, border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}
        onMouseEnter={e => e.currentTarget.style.background = "rgba(248,113,113,0.1)"}
        onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
        <XIcon size={10} color="var(--t3)" />
      </button>
    </div>
  );
}

function ghostBtnStyle(disabled: boolean): React.CSSProperties {
  return {
    display: "flex", alignItems: "center", gap: 6,
    padding: "7px 13px", borderRadius: 8,
    border: "1px solid var(--g07)",
    background: "var(--g02)", color: "var(--t2)",
    fontSize: 11.5, fontWeight: 700,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1, transition: "all .12s",
  };
}

function formatSpeed(kbps: number) {
  return kbps >= 1024 ? `${(kbps / 1024).toFixed(1)} MB/s` : `${kbps} KB/s`;
}

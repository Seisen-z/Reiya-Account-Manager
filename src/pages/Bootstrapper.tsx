import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useBootstrapper } from "../context/BootstrapperContext";
import { useLanguage } from "../context/LanguageContext";
import { useConfirm } from "../components/ConfirmDialog";
import { ToggleSwitch } from "../components/SettingControls";
import type { RobloxInstall } from "../context/BootstrapperContext";
import { FlagIcon, DownloadIcon, RefreshIcon, CheckIcon, XIcon } from "../components/Icons";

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

const LAUNCHER_OPTIONS = [
  { id: "auto",      name: "style_auto",     subtitle: "auto_detect_subtitle", desc: "auto_detect_desc", alwaysAvailable: true },
  { id: "reiya",     name: "Reiya",           subtitle: "reiya_subtitle",    desc: "reiya_desc", alwaysAvailable: false },
  { id: "bloxstrap", name: "Bloxstrap",       subtitle: "bloxstrap_subtitle", desc: "bloxstrap_desc", alwaysAvailable: false },
  { id: "fishstrap", name: "Fishstrap",       subtitle: "bloxstrap_subtitle", desc: "fishstrap_desc", alwaysAvailable: false },
  { id: "official",  name: "Official Roblox", subtitle: "official_roblox_subtitle",     desc: "official_roblox_desc", alwaysAvailable: false },
  { id: "protocol",  name: "ui_windows_default", subtitle: "system_protocol_subtitle", desc: "system_protocol_desc",accentColor: "#A3A3A3", alwaysAvailable: true },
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

  const scrollRef = useRef<HTMLDivElement>(null);
  const jumpTo = (id: string) => scrollRef.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const tabs = [
    { id: "bootstrapper" as const, label: t("bsp_tab_client"), Icon: DownloadIcon, sections: [
      ["bsp-status", t("ui_status")], ["bsp-launcher", t("bsp_card_launcher")], ["bsp-version", t("bsp_card_version")],
      ["bsp-downloaded", t("bsp_card_downloaded")], ["bsp-found", t("bsp_card_found")], ["bsp-how", t("bsp_card_how")],
    ] },
    { id: "fastflags" as const, label: "FastFlags", Icon: FlagIcon, sections: [["ff-presets", t("ui_presets")], ["ff-flags", t("ui_your_flags")]] },
  ];

  return (
    <div className="settings">
      <aside className="settings-nav">
        {tabs.map(({ id, label, Icon, sections }) => {
          const active = tab === id;
          return (
            <div key={id}>
              <button className={`settings-nav-item${active ? " active" : ""}`} aria-pressed={active} onClick={() => void switchTab(id)}>
                <Icon size={14} /> {label}
                {id === "fastflags" && flagsCount > 0 && <span className="nav-count">{flagsCount}</span>}
                {id === "fastflags" && flagsDirty && <span title={t("bsp_unsaved")} style={{ width: 7, height: 7, borderRadius: "50%", background: "var(--amber)" }} />}
              </button>
              {active && sections.map(([anchor, title]) => (
                <button key={anchor} className="settings-nav-sub" onClick={() => jumpTo(anchor)}>{title}</button>
              ))}
            </div>
          );
        })}
      </aside>
      <div ref={scrollRef} className="scroll settings-body">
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
      setRegSuccess(t("protocol_registered_success"));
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
      setManagerMessage(value.trim() ? t("ui_version_label_saved") : t("ui_version_label_saved"));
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
      title: t("ui_delete_roblox_build").replace("{1}", String(version)),
      message: t("ui_the_downloaded_files_for_this_version"),
      confirmLabel: t("ui_delete"),
      danger: true,
    }))) return;
    setManagingVersion(version); setManagerMessage("");
    try {
      await invoke("delete_installed_roblox_version", { versionHash: version });
      setManagerMessage(t("ui_local_version_deleted"));
      await loadInstalledVersions();
    } catch (e) { setManagerMessage(String(e)); } finally { setManagingVersion(""); }
  };

  const handleRepairVersion = async (version: string) => {
    setManagingVersion(version); setManagerMessage("");
    try {
      const report = await invoke<{ healthy: boolean; actions: string[]; missing: string[] }>("repair_installed_roblox_version", { versionHash: version });
      if (report.healthy) {
        setManagerMessage(t("ui_repair_complete").replace("{1}", String(report.actions.join(", "))));
      } else {
        setManagerMessage(t("ui_missing_downloading_a_clean_copy_now").replace("{1}", String(report.missing.join(", "))));
        await startInstall(version, channel, true);
      }
      await loadInstalledVersions();
    } catch (e) { setManagerMessage(String(e)); } finally { setManagingVersion(""); }
  };

  const formatBytes = (bytes: number) => bytes > 0 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : t("ui_size_unavailable");

  const isInstalled = !!status?.exe_path;
  const needsUpdate = status?.needs_update ?? true;
  const statusColor = !isInstalled ? "#F87171" : needsUpdate ? "#FBBF24" : "#34D399";
  const statusLabel = !isInstalled ? t("not_installed") : needsUpdate ? t("update_available") : t("up_to_date");

  const statusSentence = !isInstalled ? t("bsp_status_missing") : needsUpdate ? t("bsp_status_update") : t("bsp_status_ok");
  const toneStyle: Record<string, React.CSSProperties> = { neutral: {}, green: { color: "var(--green)" }, red: { color: "var(--red)" } };
  const smallBtn = (tone: "neutral" | "green" | "red" = "neutral"): React.CSSProperties => ({ padding: "6px 11px", fontSize: 11, ...toneStyle[tone] });
  const customMissing = installMode === "custom" && !customVersionHash.trim();
  const launcherName = t(LAUNCHER_OPTIONS.find(o => o.id === preferredLauncher)?.name ?? preferredLauncher);

  return (
    <>
      <div className="settings-head">
        <div>
          <h1>{t("bootstrapper")}</h1>
          <p>{statusSentence}</p>
        </div>
      </div>

      <section id="bsp-status">
        <div className="settings-group">
          <div className="setting-row">
            <div style={{ minWidth: 0 }}>
              <div className="row-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor }} />
                {statusLabel}
              </div>
              <div className="row-desc" style={{ fontFamily: "monospace" }}>{status?.installed_version ?? "—"}</div>
            </div>
            <div className="row-actions">
              <button onClick={() => checkUpdate()} disabled={checking || installing} className="btn btn-ghost">
                <RefreshIcon size={12} />{checking ? t("checking") : t("bsp_check_updates")}
              </button>
              <button onClick={() => startInstall("", undefined, true)} disabled={installing || checking}
                title={isInstalled && !needsUpdate ? t("bsp_reinstall_tip") : undefined}
                className={`btn ${needsUpdate || !isInstalled ? "btn-primary" : "btn-ghost"}`}>
                <DownloadIcon size={12} />
                {installing ? `${progress?.percent ?? 0}%`
                  : !isInstalled ? t("download_install")
                  : needsUpdate ? t("bsp_update_now")
                  : t("bsp_reinstall")}
              </button>
            </div>
          </div>

          {(installing || (progress && !progress.done)) && progress && (
            <div className="setting-row" style={{ display: "block" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
                <div>
                  <div className="row-title">{progress.stage}</div>
                  <div className="row-desc">{progress.package} · {progress.package_index}/{progress.total_packages}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div className="row-title">{progress.percent}%</div>
                  {progress.speed_kbps > 0 && <div className="row-desc">{formatSpeed(progress.speed_kbps)}</div>}
                </div>
              </div>
              <div style={{ height: 6, background: "var(--g08)", borderRadius: 99, overflow: "hidden" }}>
                <div style={{ height: "100%", width: `${progress.percent}%`, background: "var(--accent)", borderRadius: 99, transition: "width .3s ease" }} />
              </div>
            </div>
          )}

          <div className="setting-row">
            <div>
              <div className="row-title">{t("bsp_auto_update")}</div>
              <div className="row-desc">{autoUpdate ? t("ui_updates_automatic") : t("ui_updates_manual")}</div>
            </div>
            <ToggleSwitch value={autoUpdate} onChange={updateAutoUpdate} />
          </div>

          <div className="setting-row">
            <div>
              <div className="row-title">FastFlags</div>
              <div className="row-desc">{flagsCount} {t("active").toLowerCase()}</div>
            </div>
            <button className="btn btn-ghost" onClick={onSwitchTab}>{t("bsp_open_fastflags")}</button>
          </div>

          {(error || regError) && <div className="setting-row" role="alert" style={{ color: "var(--red)" }}>{error || regError}</div>}
          {(successMsg || regSuccess) && <div className="setting-row" role="status" style={{ color: "var(--green)" }}>{successMsg || regSuccess}</div>}
        </div>
      </section>

      <section id="bsp-launcher">
        <h2>{t("bsp_card_launcher")}</h2>
        <div className="settings-group" role="radiogroup" aria-label={t("bsp_card_launcher")}>
          {LAUNCHER_OPTIONS.map(opt => {
            const isSelected = preferredLauncher === opt.id;
            const available = opt.alwaysAvailable || !!detectedInstalls?.installs.find(i => i.kind === opt.id)?.found;
            return <LauncherRow key={opt.id} name={t(opt.name)} subtitle={t(opt.subtitle)} desc={t(opt.desc)} isSelected={isSelected} available={available}
              onSelect={() => { if (available || isSelected) updateLauncherPreference(opt.id); }} />;
          })}

          <div className="setting-row">
            <div style={{ minWidth: 0 }}>
              <div className="row-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: diagnostics?.executable_exists ? "var(--green)" : "var(--red)" }} />
                {diagnostics?.executable_exists ? t("bsp_health_ok") : t("bsp_health_bad")}
              </div>
              <div className="row-desc">
                {diagnosticsLoading ? t("checking") : `${t("bsp_uses")} ${diagnostics?.resolved_launcher || preferredLauncher}`}
                {" · "}{diagnostics?.recommendation || t("ui_checking_launcher_configuration")}
              </div>
              {diagnostics?.executable_path && <div className="row-desc" title={diagnostics.executable_path} style={{ fontFamily: "monospace", fontSize: 10.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{diagnostics.executable_path}</div>}
            </div>
            <div className="row-actions">
              <button onClick={refreshDiagnostics} disabled={diagnosticsLoading} className="btn btn-ghost" style={smallBtn()}>{t("bsp_recheck")}</button>
              {diagnostics?.official_available && preferredLauncher !== "official" && (
                <button onClick={async () => { await updateLauncherPreference("official"); await refreshDiagnostics(); }} className="btn btn-ghost" style={smallBtn()}>{t("ui_use_official")}</button>
              )}
            </div>
          </div>

          {isInstalled && (
            <div className="setting-row">
              <div>
                <div className="row-title">{t("bsp_protocol_title")}</div>
                <div className="row-desc">{t("bsp_protocol_desc")}</div>
              </div>
              <button onClick={handleRegisterProtocol} disabled={registering || installing} className="btn btn-ghost" style={{ flexShrink: 0 }}>
                {registering ? t("checking") : t("register_protocol")}
              </button>
            </div>
          )}
        </div>
      </section>

      <section id="bsp-version">
        <h2>{t("bsp_card_version")}</h2>
        <div className="settings-group">
          <div className="setting-row">
            <div className="row-desc" style={{ marginTop: 0 }}>{t("bsp_card_version_desc")}</div>
            <div className="segmented">
              {([["latest", t("ui_latest_recommended")], ["custom", t("ui_a_specific_version")]] as const).map(([mode, label]) => (
                <button key={mode} className={installMode === mode ? "active" : undefined}
                  onClick={() => { setInstallMode(mode); if (mode === "latest") setCustomVersionHash(""); }}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <div className="row-title">{t("channel")}</div>
            <input type="text" value={channel} onChange={e => setChannel(e.target.value)} placeholder="LIVE" aria-label={t("channel")} className="field" style={{ width: 160, fontFamily: "monospace" }} />
          </div>

          <div className="setting-row">
            <div>
              <div className="row-title">{t("ui_version_hash")}</div>
              <div className="row-desc">{installMode === "latest" ? t("ui_optional") : t("ui_required")}</div>
            </div>
            <div className="row-actions" style={{ flex: "0 1 460px" }}>
              <input
                type="text"
                value={customVersionHash}
                onChange={e => {
                  setCustomVersionHash(e.target.value);
                  if (e.target.value.trim() && installMode !== "custom") setInstallMode("custom");
                }}
                placeholder={installMode === "latest" ? t("ui_leave_empty_for_the_latest_build") : "e.g. version-ce0bcd0fbd484804"}
                aria-label={t("ui_version_hash")}
                className="field"
                style={{ flex: 1, minWidth: 0, fontFamily: "monospace" }}
              />
              <select
                value=""
                onChange={e => { if (e.target.value) { setCustomVersionHash(e.target.value); setInstallMode("custom"); } }}
                className="field"
                style={{ width: 130, flexShrink: 0 }}
                title={t("ui_pick_from_deploy_history_or_versions")}
              >
                <option value="">{t("ui_quick_pick")}</option>
                {status?.installed_version && (
                  <option value={status.installed_version}>{t("ui_installed").replace("{1}", String(status.installed_version.substring(0, 15)))}…</option>
                )}
                <optgroup label="Recent Roblox releases">
                  {deployVersions.map(v => (
                    <option key={`${v.version}-${v.date}`} value={v.version} disabled={v.version === "version-hidden"}>
                      {v.version.substring(0, 15)}… {v.date ? `(${v.date.split(" ")[0]})` : ""}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t("ui_downloaded_on_this_pc")}>
                  {installedVersions.map(v => <option key={v.version} value={v.version}>{v.version.substring(0, 15)}…</option>)}
                </optgroup>
              </select>
            </div>
          </div>

          <div className="setting-row">
            <div className="row-desc" style={{ marginTop: 0 }}>
              {installMode === "latest"
                ? t("ui_downloads_the_newest_roblox_from_channel").replace("{1}", String(channel || "LIVE"))
                : customVersionHash
                  ? t("ui_downloads_roblox_for_channel_and_keeps").replace("{1}", String(customVersionHash)).replace("{2}", String(channel || "LIVE"))
                  : t("ui_type_or_pick_a_version_hash")}
              {preferredLauncher !== "reiya" && (
                <div style={{ color: "var(--amber)", marginTop: 6 }}>{t("ui_version_and_channel_only_apply_when").replace("{1}", String(launcherName))}</div>
              )}
            </div>
            <div className="row-actions">
              {customVersionHash && installedVersions.some(v => v.version === customVersionHash) && (
                <button onClick={() => useInstalledVersion(customVersionHash)} className="btn btn-ghost" style={{ color: "var(--green)" }}>{t("ui_switch_instantly")}</button>
              )}
              <button
                onClick={() => startInstall(installMode === "custom" ? customVersionHash : undefined, channel, installMode !== "custom" || !isInstalled)}
                disabled={installing || checking || customMissing}
                className="btn btn-primary"
              >
                <DownloadIcon size={12} />
                {installing ? t("ui_downloading").replace("{1}", String(progress?.percent ?? 0)) : t("step_download")}
              </button>
            </div>
          </div>
        </div>
      </section>

      {installedVersions.length > 0 && (
        <section id="bsp-downloaded">
          <h2>{t("bsp_card_downloaded")}</h2>
          <div className="settings-group">
            {managerMessage && <div className="setting-row row-desc" role="status">{managerMessage}</div>}
            {loadingInstalledVersions && <div className="setting-row row-desc">{t("scanning")}</div>}
            {installedVersions.map(v => (
              <div key={v.version} className="setting-row">
                <div style={{ minWidth: 0, flex: 1 }}>
                  {labelEdit?.version === v.version ? (
                    <div className="row-actions">
                      <input
                        autoFocus
                        value={labelEdit.value}
                        onChange={e => setLabelEdit({ version: v.version, value: e.target.value })}
                        onKeyDown={e => { if (e.key === "Enter") void saveVersionLabel(); if (e.key === "Escape") setLabelEdit(null); }}
                        placeholder={t("ui_label_e_g_stable_build_leave")}
                        className="field"
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <button onClick={() => void saveVersionLabel()} disabled={managingVersion === v.version} className="btn btn-primary" style={smallBtn()}>{t("save")}</button>
                      <button onClick={() => setLabelEdit(null)} className="btn btn-ghost" style={smallBtn()}>{t("cancel")}</button>
                    </div>
                  ) : (
                    <>
                      <div className="row-title" style={{ display: "flex", gap: 8, minWidth: 0 }}>
                        {v.label && <span style={{ flexShrink: 0 }}>{v.label}</span>}
                        <span style={{ fontFamily: "monospace", color: v.label ? "var(--t3)" : undefined, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.version}</span>
                      </div>
                      <div className="row-desc">
                        {formatBytes(v.size_bytes)}{v.installed_at ? ` · ${t("ui_downloaded").replace("{1}", String(new Date(v.installed_at).toLocaleString()))}` : ""}
                      </div>
                    </>
                  )}
                </div>
                {labelEdit?.version !== v.version && (
                  <div className="row-actions" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {v.is_current ? (
                      <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, fontWeight: 800, color: "var(--green)", padding: "0 4px" }}><CheckIcon size={11} /> {t("ui_in_use")}</span>
                    ) : (
                      <button disabled={managingVersion === v.version} onClick={() => useInstalledVersion(v.version)} className="btn btn-ghost" style={smallBtn("green")}>{t("ui_use_2")}</button>
                    )}
                    <button disabled={managingVersion === v.version} onClick={() => handleRepairVersion(v.version)} title={t("ui_check_the_files_and_fix_anything")} className="btn btn-ghost" style={smallBtn()}>{t("ui_repair")}</button>
                    <button onClick={() => handleOpenVersion(v.version)} title={t("ui_open_this_versions_folder")} className="btn btn-ghost" style={smallBtn()}>{t("ui_folder")}</button>
                    <button disabled={managingVersion === v.version} onClick={() => setLabelEdit({ version: v.version, value: v.label || "" })} title={t("ui_give_this_version_a_name")} className="btn btn-ghost" style={smallBtn()}>{t("ui_label")}</button>
                    {!v.is_current && <button disabled={managingVersion === v.version} onClick={() => handleDeleteVersion(v.version)} className="btn btn-ghost" style={smallBtn("red")}>{t("ui_delete")}</button>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section id="bsp-found">
        <h2>{t("bsp_card_found")}</h2>
        <div className="settings-group">
          <div className="setting-row">
            <div className="row-desc" style={{ marginTop: 0 }}>{t("bsp_card_found_desc")}</div>
            <button onClick={scanInstalls} disabled={detecting} className="btn btn-ghost" style={{ flexShrink: 0 }}>
              <RefreshIcon size={11} />{detecting ? t("scanning") : t("ui_scan_again")}
            </button>
          </div>
          {!detectedInstalls
            ? <div className="setting-row row-desc">{t("scanning")}</div>
            : detectedInstalls.installs.map(i => <InstallRow key={i.kind} install={i} />)}
        </div>
      </section>

      <section id="bsp-how">
        <h2>{t("bsp_card_how")}</h2>
        {[
          [t("step_check"),    t("ui_checks_for_newer")],
          [t("step_download"), t("ui_only_the_files_that_changed_are")],
          [t("step_install"),  t("ui_the_new_files_are_unpacked_into")],
          [t("step_connect"),  t("ui_registers_as_launcher")],
        ].map(([a, d], i) => (
          <div key={a} className="row-desc" style={{ marginTop: 6 }}><b style={{ color: "var(--t1)" }}>{i + 1}. {a}</b> — {d}</div>
        ))}
      </section>
    </>
  );
}

function LauncherRow({ name, subtitle, desc, isSelected, available, onSelect }: {
  name: string; subtitle: string; desc: string; isSelected: boolean; available: boolean; onSelect: () => void;
}) {
  const { t } = useLanguage();
  const selectable = available || isSelected;
  return (
    <button type="button" role="radio" aria-checked={isSelected} disabled={!selectable} onClick={onSelect} className="setting-row row-button"
      title={available ? desc : t("ui_isnt_installed_on_this_pc_so").replace("{1}", String(name))}>
      <span className={`row-radio${isSelected ? " on" : ""}`} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="row-title" style={{ display: "block" }}>{name} <span style={{ color: "var(--t3)", fontWeight: 600, fontSize: 11 }}>· {subtitle}</span></span>
        <span className="row-desc" style={{ display: "block" }}>{desc}</span>
      </span>
      <span style={{ fontSize: 11, fontWeight: 700, color: available ? "var(--green)" : "var(--t3)" }}>{available ? t("acc_status_ready") : t("not_installed")}</span>
    </button>
  );
}

function InstallRow({ install }: { install: RobloxInstall }) {
  const { t } = useLanguage();
  return (
    <div className="setting-row" style={{ opacity: install.found ? 1 : 0.45 }}>
      <div style={{ minWidth: 0 }}>
        <div className="row-title">{install.name}{install.is_protocol_handler && <span style={{ color: "var(--t3)", fontWeight: 600, fontSize: 11 }}> {t("active")}</span>}</div>
        {install.version && <div className="row-desc" style={{ fontFamily: "monospace" }}>{install.version}</div>}
      </div>
      <span style={{ fontSize: 11, fontWeight: 700, color: install.found ? "var(--green)" : "var(--t3)" }}>{install.found ? t("found") : t("missing")}</span>
    </div>
  );
}

function FastFlagsTab({ flagsCount, onFlagsChanged, onDirtyChange }: { flagsCount: number; onFlagsChanged: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useLanguage();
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
  const [activeCategory, setActiveCategory] = useState(t("all"));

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
  // Applying a preset first takes out any applied one it replaces: another tier that sets
  // the same flags differently, or another renderer.
  const applyPreset = (p: FastFlagPreset) => setFlags(prev => {
    const n = { ...prev };
    presets.filter(o => o.id !== p.id
      && Object.entries(o.flags).every(([k, v]) => String(prev[k]) === String(v))
      && ((p.category === "Renderer" && o.category === "Renderer")
        || Object.entries(o.flags).some(([k, v]) => k in p.flags && String(p.flags[k]) !== String(v))))
      .forEach(o => Object.keys(o.flags).forEach(k => delete n[k]));
    return { ...n, ...p.flags };
  });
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
  const categories = [t("all"), ...Array.from(new Set(presets.map(p => p.category)))];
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
      r.onload = ev => { try { setFlags(prev => ({ ...prev, ...JSON.parse(ev.target?.result as string) })); } catch { setError(t("ui_failed_to_parse_json")); } };
      r.readAsText(file);
    };
    input.click();
  };

  return (
    <>
      <div className="settings-head">
        <div>
          <h1>FastFlags</h1>
          <p>{t("ui_roblox_only_accepts_its_approved_flags")} · {t("ui_active").replace("{1}", String(flagsCount))}</p>
        </div>
        <div className="row-actions">
          <button onClick={importFlags} title={t("ui_add_flags_from_a_clientappsettings_json")} className="btn btn-ghost">{t("import")}</button>
          <button onClick={exportFlags} title={t("ui_save_these_flags_as_clientappsettings_json")} className="btn btn-ghost">{t("export")}</button>
          <button onClick={async () => { if (await confirmDialog({ title: t("clear_all_confirm"), message: t("ui_every_fastflag_in_the_list_will"), confirmLabel: t("clear_all"), danger: true })) setFlags({}); }} className="btn btn-ghost" style={{ color: "var(--red)" }}>
            {t("clear_all")}
          </button>
        </div>
      </div>

      <section id="ff-presets">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>{t("ui_presets")}</h2>
          <div className="segmented">
            {categories.map(cat => (
              <button key={cat} onClick={() => setActiveCategory(cat)} className={activeCategory === cat ? "active" : undefined}>{cat}</button>
            ))}
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 12 }}>
          {filteredPresets.map(preset => {
            const applied = isPresetApplied(preset);
            return (
              <div key={preset.id} className="settings-group" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="row-title">{preset.name}</div>
                <div className="row-desc" style={{ marginTop: 0, flex: 1 }}>{preset.description}</div>
                <div style={{ fontSize: 11, color: "var(--t3)" }}>{preset.category} · {t("ui_flags").replace("{1}", String(Object.keys(preset.flags).length))}</div>
                {applied
                  ? <AppliedPresetButton onRemove={() => removePreset(preset)} />
                  : <button onClick={() => applyPreset(preset)} className="btn btn-ghost">{t("apply")}</button>}
              </div>
            );
          })}
        </div>
      </section>

      <section id="ff-flags">
        <h2>{t("ui_your_flags")}</h2>
        <div className="settings-group">
          <div className="setting-row">
            <input type="text" placeholder={t("search_flag")} value={search} onChange={e => setSearch(e.target.value)} className="field" />
            <span className="row-desc" style={{ marginTop: 0, flexShrink: 0 }}>{filteredFlags.length} / {Object.keys(flags).length}</span>
          </div>
          <div className="setting-row">
            <input type="text" placeholder={t("fflag_name_placeholder")} value={newKey} onChange={e => setNewKey(e.target.value)} onKeyDown={e => e.key === "Enter" && addFlag()} className="field" style={{ flex: 2 }} />
            <input type="text" placeholder={t("value_placeholder")} value={newVal} onChange={e => setNewVal(e.target.value)} onKeyDown={e => e.key === "Enter" && addFlag()} className="field" style={{ flex: 1 }} />
            <button onClick={addFlag} className="btn btn-primary">{t("add")}</button>
          </div>
          {filteredFlags.length === 0
            ? <div className="setting-row row-desc" style={{ justifyContent: "center" }}>
                {Object.keys(flags).length === 0 ? t("no_flags_configured") : t("no_flags_matched")}
              </div>
            : filteredFlags.map(([k, v]) => <FlagRow key={k} flagKey={k} value={v} onChange={raw => updateFlagValue(k, raw)} onRemove={() => removeFlag(k)} />)}
        </div>
      </section>

      {/* Stays in view so unsaved edits can't be missed */}
      <div className="save-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          {saveSuccess && <span style={{ color: "var(--green)", fontSize: 11.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}><CheckIcon size={12} color="var(--green)" /> FastFlags saved and applied.</span>}
          {!saveSuccess && dirty && <span style={{ color: "var(--amber)", fontSize: 11.5, fontWeight: 700 }}>{t("ui_unsaved_changes_press_save_to_apply")}</span>}
          {dirty && <button onClick={() => setFlags(JSON.parse(savedSnapshot))} className="btn btn-ghost">{t("ui_undo_changes")}</button>}
          {error && <span style={{ color: "var(--red)", fontSize: 12 }}>{error}</span>}
        </div>
        <button onClick={handleSave} disabled={saving || !dirty} className="btn btn-primary">{saving ? t("saving") : t("save_fastflags")}</button>
      </div>
    </>
  );
}

/** "✓ Applied" button that turns into "✕ Remove" on hover. */
function AppliedPresetButton({ onRemove }: { onRemove: () => void }) {
  const { t } = useLanguage();
  const [hov, setHov] = useState(false);
  return (
    <button
      onClick={onRemove}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      title={t("ui_remove_this_presets_flags")}
      style={{
        width: "100%", padding: "8px 0", borderRadius: "var(--r-sm)", fontSize: 12, fontWeight: 600, cursor: "pointer", transition: "all .12s",
        display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
        border: `1px solid ${hov ? "rgba(248,113,113,0.3)" : "rgba(34,197,94,0.25)"}`,
        background: hov ? "rgba(248,113,113,0.1)" : "rgba(34,197,94,0.08)",
        color: hov ? "var(--red)" : "var(--green)",
      }}
    >
      {hov ? <><XIcon size={10} color="var(--red)" /> {t("remove")}</> : <><CheckIcon size={10} color="var(--green)" /> {t("ui_applied")}</>}
    </button>
  );
}

function FlagRow({ flagKey, value, onChange, onRemove }: { flagKey: string; value: any; onChange: (v: string) => void; onRemove: () => void }) {
  const { t } = useLanguage();
  return (
    <div className="setting-row">
      <div className="row-title" style={{ flex: 2, minWidth: 0, fontSize: 11.5, fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{flagKey}</div>
      {typeof value === "boolean"
        ? <ToggleSwitch value={value} onChange={v => onChange(v ? "true" : "false")} />
        : <input type="text" value={String(value)} onChange={e => onChange(e.target.value)} aria-label={flagKey} className="field" style={{ flex: 1, fontFamily: "monospace" }} />}
      <button onClick={onRemove} aria-label={t("ui_remove").replace("{1}", String(flagKey))} className="topbar-icon"><XIcon size={11} /></button>
    </div>
  );
}

function formatSpeed(kbps: number) {
  return kbps >= 1024 ? `${(kbps / 1024).toFixed(1)} MB/s` : `${kbps} KB/s`;
}

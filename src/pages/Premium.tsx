import { useLanguage } from "../context/LanguageContext";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { cloudPreferenceSnapshot } from "../lib/cloudRestorePreferences";
import { useFreeAccountLimit, PLANS, formatAccountCount, type PlanId } from "../lib/useAccountPlan";

type Status = {
  premium: boolean;
  state?: string;
  server_now?: string;
  display_name?: string;
  profile_id?: string;
  expires_at?: string;
  plan?: string;
  account_limit?: number;
};

type Backup = {
  id: string;
  created_at: string;
  metadata: { accounts: number; files: number; bytes: number };
};

type BackupList = { profile: string; items: Backup[] | null; loading: boolean; error: string };

const webOrigin = import.meta.env.DEV ? "http://127.0.0.1:3000" : "https://www.seisen.store";
const statusTitles: Record<string, string> = {
  expired: "ui_premium_expired",
  inactive: "ui_premium_inactive",
  disabled: "ui_premium_disabled",
  refunded: "ui_purchase_refunded",
};

const PLAN_ORDER: PlanId[] = ["free", "pro", "business"];
const PLAN_ROWS: { label: string; value: (p: PlanId) => string | boolean }[] = [
  { label: "ui_saved_accounts", value: p => formatAccountCount(PLANS[p].accounts) },
  // Same quotas as generator_quota() in the backend.
  { label: "ui_account_generator", value: p => ({ free: "ui_1_every_3_days", pro: "ui_2_every_day", business: "ui_5_every_5_hours" })[p] },
  { label: "ui_launch_several_at_once", value: () => true },
  { label: "ui_encrypted_on_this_pc", value: () => true },
  { label: "ui_encrypted_cloud_backup", value: p => PLANS[p].cloud },
  { label: "ui_backup_every_30_minutes", value: p => PLANS[p].cloud },
  { label: "ui_restore_on_another_pc", value: p => PLANS[p].cloud },
];
const TABLE_COLUMNS = "minmax(150px, 1.5fr) repeat(3, minmax(96px, 1fr))";

const verificationStorageKey = "reiya_premium_last_verified_at";

function readLastVerification(): number | null {
  try {
    const value = Number(localStorage.getItem(verificationStorageKey));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function recordVerification(status: Status): number | null {
  const hasServerStatus = status.premium || status.state !== "free" || !!status.server_now;
  const verifiedAt = status.server_now ? Date.parse(status.server_now) : Date.now();
  if (hasServerStatus && !Number.isFinite(verifiedAt)) return readLastVerification();
  try {
    if (hasServerStatus) localStorage.setItem(verificationStorageKey, String(verifiedAt));
    else localStorage.removeItem(verificationStorageKey);
  } catch {
    // The current diagnostic can still be displayed if settings cannot be saved.
  }
  return hasServerStatus ? verifiedAt : null;
}

export default function Premium() {
  const { t } = useLanguage();
  const freeLimit = useFreeAccountLimit();
  const [lastVerified, setLastVerified] = useState(readLastVerification);
  const [status, setStatus] = useState<Status | null>(null);
  const [checking, setChecking] = useState(true);
  const [replaceKey, setReplaceKey] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [cloud, setCloud] = useState<BackupList | null>(null);
  const [restore, setRestore] = useState<string | null>(null);
  const [automatic, setAutomatic] = useState(() => localStorage.getItem("reiya_premium_auto_backup") === "true");
  const statusPending = useRef(false);
  const actionPending = useRef(false);
  const backupRequest = useRef(0);

  const checkStatus = useCallback(async () => {
    if (statusPending.current || actionPending.current) return;
    statusPending.current = true;
    setChecking(true);
    try {
      const result = await invoke<Status>("premium_status");
      setStatus(result);
      setLastVerified(recordVerification(result));
      setStatusError("");
    } catch (error) {
      setStatusError(String(error));
    } finally {
      statusPending.current = false;
      setChecking(false);
    }
  }, []);

  const loadBackups = useCallback(async (profile: string) => {
    const request = ++backupRequest.current;
    setCloud(previous => ({
      profile,
      items: previous?.profile === profile ? previous.items : null,
      loading: true,
      error: "",
    }));
    try {
      const { backups } = await invoke<{ backups: Backup[] }>("premium_backups");
      if (backupRequest.current === request) setCloud({ profile, items: backups, loading: false, error: "" });
    } catch (error) {
      if (backupRequest.current === request) {
        setCloud(previous => ({ profile, items: previous?.items ?? null, loading: false, error: String(error) }));
      }
    }
  }, []);

  useEffect(() => {
    const refresh = () => { void checkStatus(); };
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [checkStatus]);

  const activeProfile = status?.premium ? status.profile_id ?? "active" : null;
  const backups = cloud?.profile === activeProfile ? cloud : null;
  const currentPlan: PlanId = status?.premium
    ? (status.plan === "pro" ? "pro" : "business")
    : "free";
  const hasCloud = currentPlan === "business";

  useEffect(() => {
    setRestore(null);
    setCloud(null);
    if (activeProfile) void loadBackups(activeProfile);
    return () => { ++backupRequest.current; };
  }, [activeProfile, loadBackups]);

  useEffect(() => {
    if (!status?.premium || !status.expires_at || !status.server_now) return;
    const now = Date.now();
    const deadline = now + Date.parse(status.expires_at) - Date.parse(status.server_now);
    const expire = () => {
      if (deadline <= Date.now()) setStatus(current => current && { ...current, premium: false, state: "expired" });
    };
    expire();
    const timer = window.setInterval(expire, 1000);
    return () => window.clearInterval(timer);
  }, [status?.premium, status?.expires_at, status?.server_now]);

  async function run(action: () => Promise<void>) {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(String(error));
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  }

  const title = status?.premium ? t("ui_plan_active").replace("{1}", String(PLANS[currentPlan].name))
    : status ? t(statusTitles[status.state ?? ""] ?? "ui_activate_your_plan")
    : checking ? t("checking") : t("ui_plan_status_unavailable");

  const buy = (plan: PlanId) => void openUrl(`${webOrigin}/reiya?plan=${plan}#reiya-premium`);

  const paid = status?.premium === true;
  const cell: React.CSSProperties = { padding: "10px 12px", borderTop: "1px solid var(--border)", textAlign: "center" };
  const card: React.CSSProperties = { padding: "18px 20px", fontSize: 12.5 };
  const heading: React.CSSProperties = { fontSize: 14, fontWeight: 800, marginBottom: 10 };

  return (
    <div className="scroll" style={{ height: "100%", overflowY: "auto", padding: "20px 26px 36px" }}>
      <div style={{ maxWidth: 860, margin: "0 auto", display: "flex", flexDirection: "column", gap: 24 }}>
        <header>
          <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-0.5px" }}>Premium</h1>
          <p className="row-desc">{t("ui_more_saved_accounts_more_generated_account")}</p>
          {import.meta.env.DEV && <p className="row-desc" style={{ color: "var(--amber)" }}>Development mode uses the local Premium service on port 3000.</p>}
        </header>

        <section aria-label={t("ui_plans")} style={{ display: "grid", gridTemplateColumns: TABLE_COLUMNS, fontSize: 12.5 }}>
          <div />
          {PLAN_ORDER.map(id => (
            <div key={id} style={{ textAlign: "center", padding: "0 12px 14px" }}>
              <div style={{ fontWeight: 800, fontSize: 13 }}>{PLANS[id].name}</div>
              <div style={{ fontWeight: 800, fontSize: 24, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>{PLANS[id].price ?? "€0"}</div>
              <div className="row-desc" style={{ marginTop: 0 }}>{status && currentPlan === id ? t("ui_your_plan") : PLANS[id].price ? t("ui_per_month") : t("ui_forever")}</div>
            </div>
          ))}

          {PLAN_ROWS.map((row, i) => (
            <div key={row.label} style={{ display: "contents" }}>
              <div style={{ ...cell, textAlign: "start", paddingLeft: 0, color: "var(--t2)" }}>{t(row.label)}</div>
              {PLAN_ORDER.map(id => {
                const v = i === 0 && id === "free" && freeLimit ? formatAccountCount(freeLimit) : row.value(id);
                return (
                  <div key={id} style={{ ...cell, fontWeight: 700, color: v === false ? "var(--t3)" : "var(--t1)" }}>
                    {v === true ? <span aria-label={t("ui_included")}>✓</span> : v === false ? <span aria-label={t("ui_not_included")}>–</span> : t(v)}
                  </div>
                );
              })}
            </div>
          ))}

          <div style={{ borderTop: "1px solid var(--border)" }} />
          {PLAN_ORDER.map(id => (
            <div key={id} style={{ ...cell, paddingTop: 14 }}>
              {id !== "free" && (
                <button className={`btn ${id === "business" ? "btn-primary" : "btn-ghost"}`} style={{ width: "100%" }}
                  disabled={paid && currentPlan === id} onClick={() => buy(id)}>
                  {paid && currentPlan === id ? t("ui_current_plan") : t("ui_get").replace("{1}", String(PLANS[id].name))}
                </button>
              )}
            </div>
          ))}
        </section>

        <section className="settings-group" style={card}>
          <h2 style={heading}>{title}</h2>
          {checking && !status && <p role="status" style={{ color: "var(--t2)" }}>{t("ui_checking_your_saved_premium_key")}</p>}
          {statusError && (
            <div role="status" style={{ color: "var(--t2)", marginBottom: 12, overflowWrap: "anywhere" }}>
              <p>{status?.premium ? t("ui_could_not_refresh_premium_showing_the") : t("ui_could_not_verify_premium")}</p>
              <p style={{ marginTop: 4 }}>{statusError}</p>
              {!status && !replaceKey && (
                <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => setReplaceKey(true)}>
                  {t("ui_enter_a_different_key")}
                </button>
              )}
            </div>
          )}

          {status?.state === "expired" && !status.premium && (
            <div role="status" style={{ marginBottom: 16 }}>
              <p>{t("ui_renew_your_plan_to_increase_your")}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
                <button className="btn btn-primary" onClick={() => void openUrl(webOrigin + "/reiya/account")}>{t("ui_manage_subscription")}</button>
              </div>
            </div>
          )}

          {status?.premium ? (
            <>
              <p style={{ color: "var(--t1)" }}>{status.display_name}{status.expires_at && <span style={{ color: "var(--t2)" }}> · {t("ui_paid_until").replace("{1}", String(new Date(status.expires_at).toLocaleString()))}</span>}</p>
              <p style={{ color: "var(--t3)", fontSize: 11, marginTop: 5 }}>{t("ui_profile").replace("{1}", String(status.profile_id))}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
                <button className="btn btn-ghost" onClick={() => void openUrl(webOrigin + "/reiya/account")}>{t("ui_manage_subscription")}</button>
                <button className="btn btn-ghost" disabled={busy || checking} onClick={() => {
                  if (statusPending.current) return;
                  void run(async () => {
                    await invoke("premium_deactivate");
                    const deactivated = { premium: false, state: "free" };
                    setStatus(deactivated);
                    setLastVerified(recordVerification(deactivated));
                    setStatusError("");
                    localStorage.setItem("reiya_premium_auto_backup", "false");
                    setAutomatic(false);
                  });
                }}>{t("ui_deactivate_this_device")}</button>
              </div>
            </>
          ) : (status || replaceKey) && (
            <form onSubmit={event => {
              event.preventDefault();
              if (statusPending.current || !key.trim()) return;
              void run(async () => {
                const activated = await invoke<Status>("premium_activate", { key, displayName: name });
                setKey("");
                setReplaceKey(false);
                setStatus(activated);
                setLastVerified(recordVerification(activated));
                setStatusError("");
                setMessage("Premium activated.");
              });
            }}>
              <p style={{ color: "var(--t2)", fontSize: 12.5, marginBottom: 12 }}>{t("ui_already_bought_a_plan_paste_the")}</p>
              <label htmlFor="reiya-premium-key" style={{ display: "block", marginBottom: 6, fontWeight: 700 }}>{t("ui_premium_key")}</label>
              <input id="reiya-premium-key" className="field" type="password" autoComplete="off" spellCheck={false} value={key} onChange={event => setKey(event.target.value)} placeholder="REIYA-P-..." />
              <label htmlFor="reiya-premium-name" style={{ display: "block", margin: "12px 0 6px", fontWeight: 700 }}>{t("ui_display_name_optional_first_activation")}</label>
              <input id="reiya-premium-name" className="field" value={name} maxLength={48} onChange={event => setName(event.target.value)} placeholder={t("ui_your_display_name")} />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
                <button className="btn btn-primary" disabled={busy || checking || !key.trim()}>{t("ui_activate_key")}</button>
              </div>
              <p style={{ color: "var(--t3)", fontSize: 11, marginTop: 12 }}>{t("ui_keep_your_key_private_enter_the")}</p>
            </form>
          )}
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--border)", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 180, fontSize: 11, color: "var(--t2)" }} aria-live="polite">
              <div><strong>{t("ui_last_verified")}</strong> {lastVerified === null ? t("ui_no_verification_recorded") : new Date(lastVerified).toLocaleString()}</div>
              <div style={{ marginTop: 4 }}>
                {checking ? t("checking") : statusError ? t("ui_latest_check_failed") : status?.premium ? t("ui_subscription_active")
                  : status?.state === "expired" ? t("ui_subscription_expired") : t(statusTitles[status?.state ?? ""] ?? "ui_no_active_subscription")}
              </div>
            </div>
            <button className="btn btn-ghost" disabled={busy || checking} onClick={() => void checkStatus()}>
              {checking ? t("checking") : statusError ? t("ui_check_now") : t("ui_check_now")}
            </button>
          </div>
        </section>

        {activeProfile && (
          <section className="settings-group" style={card}>
            <h2 style={heading}>{t("ui_encrypted_cloud_backup")}</h2>
            <p style={{ color: "var(--t2)", margin: "0 0 14px", lineHeight: 1.55 }}>
              {t("ui_back_up_accounts_credentials_games_setting")}
            </p>
            {!hasCloud && (
              <p style={{ color: "var(--t1)", marginBottom: 14 }}>
                {t("ui_new_cloud_backups_are_part_of")}
              </p>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
              <button className="btn btn-primary" disabled={busy || !hasCloud} onClick={() => void run(async () => {
                await invoke("premium_backup", { preferences: cloudPreferenceSnapshot() });
                setMessage(t("ui_encrypted_cloud_backup_saved"));
                void loadBackups(activeProfile);
              })}>{t("ui_back_up_everything_now")}</button>
              <button className="btn btn-ghost" disabled={busy || backups?.loading} onClick={() => void loadBackups(activeProfile)}>
                {backups?.error ? t("ui_refresh_backups") : t("ui_refresh_backups")}
              </button>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, color: hasCloud ? "var(--t2)" : "var(--t3)" }}>
              <input type="checkbox" disabled={!hasCloud} checked={automatic && hasCloud} onChange={event => {
                setAutomatic(event.target.checked);
                localStorage.setItem("reiya_premium_auto_backup", String(event.target.checked));
              }} />
              {t("ui_automatic_backups_every_30_minutes_while")}
            </label>
            <div style={{ marginTop: 16, color: "var(--t2)" }}>
              {(!backups || backups.loading) && <p role="status">{t("ui_loading")}</p>}
              {backups?.error && <p role="status" style={{ overflowWrap: "anywhere" }}>{t("ui_could_not_load_cloud_backups")} {backups.error}</p>}
              {backups?.items?.length === 0 && !backups.loading && !backups.error && <p>{t("ui_no_cloud_backups_yet")}</p>}
              {backups?.items?.map(backup => (
                <div key={backup.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderTop: "1px solid var(--border)" }}>
                  <div style={{ flex: 1 }}>
                    {new Date(backup.created_at).toLocaleString()}
                    <p style={{ fontSize: 11, color: "var(--t3)" }}>{t("ui_accounts_files").replace("{1}", String(backup.metadata.accounts)).replace("{2}", String(backup.metadata.files))} · {Math.ceil(backup.metadata.bytes / 1024)} KB</p>
                  </div>
                  <button className="btn btn-ghost" disabled={busy} onClick={() => setRestore(backup.id)}>{t("daily_restore")}</button>
                </div>
              ))}
            </div>
            {restore && backups?.items?.some(backup => backup.id === restore) && (
              <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                <p>{t("ui_restore_this_snapshot_and_restart_reiya")}</p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void run(async () => {
                    await invoke("premium_restore", { backupId: restore });
                    await invoke("premium_restart");
                  })}>{t("ui_restart_and_restore")}</button>
                  <button className="btn btn-ghost" disabled={busy} onClick={() => setRestore(null)}>{t("cancel")}</button>
                </div>
              </div>
            )}
          </section>
        )}
        {(busy || message) && <p role="status" style={{ color: "var(--t2)", overflowWrap: "anywhere" }}>{busy ? t("saving") : message}</p>}
      </div>
    </div>
  );
}

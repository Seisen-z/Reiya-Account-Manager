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
  expired: "Premium expired",
  inactive: "Premium inactive",
  disabled: "Premium disabled",
  refunded: "Purchase refunded",
};

const PLAN_ORDER: PlanId[] = ["free", "pro", "business"];
const PLAN_ROWS: { label: string; value: (p: PlanId) => string | boolean }[] = [
  { label: "Saved accounts", value: p => formatAccountCount(PLANS[p].accounts) },
  // Same quotas as generator_quota() in the backend.
  { label: "Account Generator", value: p => ({ free: "1 every 3 days", pro: "2 every day", business: "5 every 5 hours" })[p] },
  { label: "Launch several at once", value: () => true },
  { label: "Encrypted on this PC", value: () => true },
  { label: "Encrypted cloud backup", value: p => PLANS[p].cloud },
  { label: "Backup every 30 minutes", value: p => PLANS[p].cloud },
  { label: "Restore on another PC", value: p => PLANS[p].cloud },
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

  const title = status?.premium ? `${PLANS[currentPlan].name} plan active`
    : status ? statusTitles[status.state ?? ""] ?? "Activate your plan"
    : checking ? "Checking your plan…" : "Plan status unavailable";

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
          <p className="row-desc">More saved accounts, more generated accounts, and cloud backup on Business. Prices are per month, paid on seisen.store.</p>
          {import.meta.env.DEV && <p className="row-desc" style={{ color: "var(--amber)" }}>Development mode uses the local Premium service on port 3000.</p>}
        </header>

        <section aria-label="Plans" style={{ display: "grid", gridTemplateColumns: TABLE_COLUMNS, fontSize: 12.5 }}>
          <div />
          {PLAN_ORDER.map(id => (
            <div key={id} style={{ textAlign: "center", padding: "0 12px 14px" }}>
              <div style={{ fontWeight: 800, fontSize: 13 }}>{PLANS[id].name}</div>
              <div style={{ fontWeight: 800, fontSize: 24, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>{PLANS[id].price ?? "€0"}</div>
              <div className="row-desc" style={{ marginTop: 0 }}>{status && currentPlan === id ? "Your plan" : PLANS[id].price ? "per month" : "forever"}</div>
            </div>
          ))}

          {PLAN_ROWS.map((row, i) => (
            <div key={row.label} style={{ display: "contents" }}>
              <div style={{ ...cell, textAlign: "left", paddingLeft: 0, color: "var(--t2)" }}>{row.label}</div>
              {PLAN_ORDER.map(id => {
                const v = i === 0 && id === "free" && freeLimit ? formatAccountCount(freeLimit) : row.value(id);
                return (
                  <div key={id} style={{ ...cell, fontWeight: 700, color: v === false ? "var(--t3)" : "var(--t1)" }}>
                    {v === true ? <span aria-label="Included">✓</span> : v === false ? <span aria-label="Not included">–</span> : v}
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
                  {paid && currentPlan === id ? "Current plan" : `Get ${PLANS[id].name}`}
                </button>
              )}
            </div>
          ))}
        </section>

        <section className="settings-group" style={card}>
          <h2 style={heading}>{title}</h2>
          {checking && !status && <p role="status" style={{ color: "var(--t2)" }}>Checking your saved Premium key.</p>}
          {statusError && (
            <div role="status" style={{ color: "var(--t2)", marginBottom: 12, overflowWrap: "anywhere" }}>
              <p>{status?.premium ? "Could not refresh Premium. Showing the last confirmed status." : "Could not verify Premium."}</p>
              <p style={{ marginTop: 4 }}>{statusError}</p>
              {!status && !replaceKey && (
                <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => setReplaceKey(true)}>
                  Enter a different key
                </button>
              )}
            </div>
          )}

          {status?.state === "expired" && !status.premium && (
            <div role="status" style={{ marginBottom: 16 }}>
              <p>Renew your plan to increase your account capacity and use cloud backups. Cloud snapshots expire 15 days after upload.</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
                <button className="btn btn-primary" onClick={() => void openUrl(webOrigin + "/reiya/account")}>Manage or renew</button>
              </div>
            </div>
          )}

          {status?.premium ? (
            <>
              <p style={{ color: "var(--t1)" }}>{status.display_name}{status.expires_at && <span style={{ color: "var(--t2)" }}> · Paid until {new Date(status.expires_at).toLocaleString()}</span>}</p>
              <p style={{ color: "var(--t3)", fontSize: 11, marginTop: 5 }}>Profile: {status.profile_id}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
                <button className="btn btn-ghost" onClick={() => void openUrl(webOrigin + "/reiya/account")}>Manage subscription</button>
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
                }}>Deactivate this device</button>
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
              <p style={{ color: "var(--t2)", fontSize: 12.5, marginBottom: 12 }}>Already bought a plan? Paste the key you received.</p>
              <label htmlFor="reiya-premium-key" style={{ display: "block", marginBottom: 6, fontWeight: 700 }}>Premium key</label>
              <input id="reiya-premium-key" className="field" type="password" autoComplete="off" spellCheck={false} value={key} onChange={event => setKey(event.target.value)} placeholder="REIYA-P-..." />
              <label htmlFor="reiya-premium-name" style={{ display: "block", margin: "12px 0 6px", fontWeight: 700 }}>Display name (optional, first activation)</label>
              <input id="reiya-premium-name" className="field" value={name} maxLength={48} onChange={event => setName(event.target.value)} placeholder="Your display name" />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 14 }}>
                <button className="btn btn-primary" disabled={busy || checking || !key.trim()}>Activate key</button>
              </div>
              <p style={{ color: "var(--t3)", fontSize: 11, marginTop: 12 }}>Keep your key private. Enter the same key on another computer to access your cloud backups.</p>
            </form>
          )}
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--border)", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 180, fontSize: 11, color: "var(--t2)" }} aria-live="polite">
              <div><strong>Last verified</strong> {lastVerified === null ? "No verification recorded" : new Date(lastVerified).toLocaleString()}</div>
              <div style={{ marginTop: 4 }}>
                {checking ? "Checking subscription…" : statusError ? "Latest check failed" : status?.premium ? "Subscription active"
                  : status?.state === "expired" ? "Subscription expired" : statusTitles[status?.state ?? ""] ?? "No active subscription"}
              </div>
            </div>
            <button className="btn btn-ghost" disabled={busy || checking} onClick={() => void checkStatus()}>
              {checking ? "Checking…" : statusError ? "Retry check" : "Check now"}
            </button>
          </div>
        </section>

        {activeProfile && (
          <section className="settings-group" style={card}>
            <h2 style={heading}>Encrypted cloud backup</h2>
            <p style={{ color: "var(--t2)", margin: "0 0 14px", lineHeight: 1.55 }}>
              Back up accounts, credentials, games, settings and app preferences. Reiya keeps up to five cloud snapshots (2 MB each) for 15 days. Restoring replaces matching local data.
            </p>
            {!hasCloud && (
              <p style={{ color: "var(--t1)", marginBottom: 14 }}>
                New cloud backups are part of the Business plan. You can still restore backups you already have.
              </p>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
              <button className="btn btn-primary" disabled={busy || !hasCloud} onClick={() => void run(async () => {
                await invoke("premium_backup", { preferences: cloudPreferenceSnapshot() });
                setMessage("Encrypted cloud backup saved.");
                void loadBackups(activeProfile);
              })}>Back up everything now</button>
              <button className="btn btn-ghost" disabled={busy || backups?.loading} onClick={() => void loadBackups(activeProfile)}>
                {backups?.error ? "Retry backups" : "Refresh backups"}
              </button>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, color: hasCloud ? "var(--t2)" : "var(--t3)" }}>
              <input type="checkbox" disabled={!hasCloud} checked={automatic && hasCloud} onChange={event => {
                setAutomatic(event.target.checked);
                localStorage.setItem("reiya_premium_auto_backup", String(event.target.checked));
              }} />
              Automatic backups every 30 minutes while Reiya is open
            </label>
            <div style={{ marginTop: 16, color: "var(--t2)" }}>
              {(!backups || backups.loading) && <p role="status">Loading cloud backups…</p>}
              {backups?.error && <p role="status" style={{ overflowWrap: "anywhere" }}>Could not load cloud backups. {backups.error}</p>}
              {backups?.items?.length === 0 && !backups.loading && !backups.error && <p>No cloud backups yet.</p>}
              {backups?.items?.map(backup => (
                <div key={backup.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderTop: "1px solid var(--border)" }}>
                  <div style={{ flex: 1 }}>
                    {new Date(backup.created_at).toLocaleString()}
                    <p style={{ fontSize: 11, color: "var(--t3)" }}>{backup.metadata.accounts} accounts | {backup.metadata.files} files | {Math.ceil(backup.metadata.bytes / 1024)} KB</p>
                  </div>
                  <button className="btn btn-ghost" disabled={busy} onClick={() => setRestore(backup.id)}>Restore</button>
                </div>
              ))}
            </div>
            {restore && backups?.items?.some(backup => backup.id === restore) && (
              <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                <p>Restore this snapshot and restart Reiya? This replaces matching local data. A local rollback copy is created automatically. Your local vault protection is retained.</p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void run(async () => {
                    await invoke("premium_restore", { backupId: restore });
                    await invoke("premium_restart");
                  })}>Restart and restore</button>
                  <button className="btn btn-ghost" disabled={busy} onClick={() => setRestore(null)}>Cancel</button>
                </div>
              </div>
            )}
          </section>
        )}
        {(busy || message) && <p role="status" style={{ color: "var(--t2)", overflowWrap: "anywhere" }}>{busy ? "Working…" : message}</p>}
      </div>
    </div>
  );
}

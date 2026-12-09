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

const ORANGE = "#FF6A00";
const PLAN_ORDER: PlanId[] = ["free", "pro", "business"];
const PLAN_TAGLINE: Record<PlanId, string> = {
  free: "For trying Reiya with a few accounts",
  pro: "For players running a bigger account list",
  business: "For large account lists, with cloud backup",
};
const PLAN_FEATURES: Record<PlanId, string[]> = {
  free: ["Up to 10 saved accounts", "Launch several accounts at once", "Encrypted local storage"],
  pro: ["Up to 25 saved accounts", "Everything in Free"],
  business: ["Up to 50 saved accounts", "Encrypted cloud backup", "Automatic backups every 30 minutes", "Restore your accounts on another PC"],
};
const COMPARE_ROWS: { label: string; value: (p: PlanId) => string | boolean }[] = [
  { label: "Saved accounts", value: p => formatAccountCount(PLANS[p].accounts) },
  { label: "Multi-launch & game search", value: () => true },
  { label: "Encrypted local storage", value: () => true },
  { label: "Encrypted cloud backup", value: p => PLANS[p].cloud },
  { label: "Restore on another PC", value: p => PLANS[p].cloud },
  { label: "Price per month", value: p => PLANS[p].price ?? "Free" },
];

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
  const [chosen, setChosen] = useState<PlanId>("business");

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

  return (
    <div className="scroll" style={{ padding: "28px 28px 40px" }}>
      <div style={{ maxWidth: 860, margin: "0 auto", display: "flex", flexDirection: "column", gap: 22 }}>

        {/* ── Hero ── */}
        <div style={{ textAlign: "center", padding: "8px 0 4px" }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 900, letterSpacing: "0.12em", color: ORANGE, padding: "4px 12px", borderRadius: 99, background: `${ORANGE}18`, border: `1px solid ${ORANGE}40` }}>
            ✦ REIYA PREMIUM
          </div>
          <h1 style={{ fontSize: 30, fontWeight: 900, letterSpacing: "-0.8px", margin: "14px 0 0", color: "var(--t1)" }}>
            More accounts. Cloud backups. One app.
          </h1>
          <p style={{ color: "var(--t2)", fontSize: 13.5, margin: "10px auto 0", maxWidth: 520, lineHeight: 1.6 }}>
            Start free with {freeLimit ?? PLANS.free.accounts} accounts. Upgrade when you need room for more, or want your accounts safely backed up online.
          </p>
          {import.meta.env.DEV && <p style={{ color: "var(--amber)", marginTop: 8 }}>Development mode uses the local Premium service on port 3000.</p>}
        </div>

        {/* ── Plan picker ── */}
        <section style={{ padding: 20, borderRadius: 22, background: "var(--g01)", border: "1px solid var(--g06)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
            <h2 style={{ fontSize: 17, fontWeight: 900, margin: 0, color: "var(--t1)" }}>Select a plan</h2>
            <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: "0.08em", color: "var(--t3)" }}>PRICES PER MONTH</span>
          </div>
          <div role="radiogroup" aria-label="Plans" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {PLAN_ORDER.map(id => {
              const p = PLANS[id];
              const selected = chosen === id;
              const current = status !== null && currentPlan === id;
              return (
                <div
                  key={id}
                  role="radio"
                  aria-checked={selected}
                  tabIndex={0}
                  onClick={() => setChosen(id)}
                  onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setChosen(id); } }}
                  style={{
                    padding: "16px 18px", borderRadius: 16, cursor: "pointer", outline: "none",
                    background: selected ? "var(--g03)" : "var(--g02)",
                    border: `1.5px solid ${selected ? ORANGE : "var(--g06)"}`,
                    boxShadow: selected ? `0 0 0 3px ${ORANGE}1F` : "none",
                    transition: "border-color .15s, background .15s, box-shadow .15s",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <span style={{
                      width: 22, height: 22, borderRadius: "50%", flexShrink: 0,
                      border: `2px solid ${selected ? ORANGE : "var(--g20)"}`, background: selected ? ORANGE : "transparent",
                      display: "flex", alignItems: "center", justifyContent: "center",
                    }}>
                      {selected && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 16, fontWeight: 900, color: "var(--t1)" }}>{p.name}</span>
                        {id === "business" && <Badge color="#22C55E">POPULAR</Badge>}
                        {current && <Badge color={ORANGE}>YOUR PLAN</Badge>}
                      </div>
                      <div style={{ fontSize: 12, color: "var(--t3)", marginTop: 3 }}>{PLAN_TAGLINE[id]}</div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <div style={{ fontSize: 20, fontWeight: 900, color: "var(--t1)", fontVariantNumeric: "tabular-nums" }}>{p.price ?? "€0"}</div>
                      <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: "0.08em", color: "var(--t3)", marginTop: 2 }}>{p.price ? "PER MONTH" : "FOREVER"}</div>
                    </div>
                  </div>
                  {selected && (
                    <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px dashed var(--g08)" }}>
                      <div style={{ fontSize: 10.5, fontWeight: 900, letterSpacing: "0.1em", color: "var(--t3)", marginBottom: 10 }}>
                        {id === "free" ? "INCLUDED" : id === "pro" ? "EVERYTHING IN FREE, PLUS:" : "EVERYTHING IN PRO, PLUS:"}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
                        {PLAN_FEATURES[id].map(f => (
                          <div key={f} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--t1)" }}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22C55E" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                            {f}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, marginTop: 18, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", color: "var(--t3)" }}>
              {chosen === "free" ? "NO PAYMENT NEEDED." : "PAY ON SEISEN.STORE, THEN ENTER YOUR KEY BELOW."}
            </span>
            <button
              disabled={chosen === "free" || (status?.premium === true && currentPlan === chosen)}
              onClick={() => buy(chosen)}
              style={{
                height: 44, padding: "0 30px", borderRadius: 99, border: "none", fontFamily: "inherit",
                background: ORANGE, color: "#fff", fontSize: 14, fontWeight: 900, cursor: "pointer",
                boxShadow: `0 6px 22px ${ORANGE}55`,
                opacity: chosen === "free" || (status?.premium === true && currentPlan === chosen) ? 0.45 : 1,
              }}
            >
              {chosen === "free" ? "You're on Free" : status?.premium === true && currentPlan === chosen ? "Current plan" : `Get ${PLANS[chosen].name}`}
            </button>
          </div>
        </section>

        {/* ── Compare ── */}
        <section style={{ padding: 20, borderRadius: 22, background: "var(--g01)", border: "1px solid var(--g06)" }}>
          <h2 style={{ fontSize: 17, fontWeight: 900, margin: "0 0 14px", color: "var(--t1)" }}>Compare plans</h2>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(140px, 1.6fr) repeat(3, minmax(70px, 1fr))", fontSize: 12.5 }}>
            <div />
            {PLAN_ORDER.map(id => (
              <div key={id} style={{ textAlign: "center", padding: "0 6px 10px", fontWeight: 900, color: id === currentPlan && status ? ORANGE : "var(--t1)" }}>{PLANS[id].name}</div>
            ))}
            {COMPARE_ROWS.map(row => (
              <div key={row.label} style={{ display: "contents" }}>
                <div style={{ padding: "11px 0", borderTop: "1px solid var(--g05)", color: "var(--t2)", fontWeight: 600 }}>{row.label}</div>
                {PLAN_ORDER.map(id => {
                  const v = row.value(id);
                  return (
                    <div key={id} style={{ padding: "11px 6px", borderTop: "1px solid var(--g05)", textAlign: "center", fontWeight: 800, color: v === false ? "var(--t3)" : "var(--t1)" }}>
                      {v === true ? <span style={{ color: "#22C55E" }}>✓</span> : v === false ? "—" : v}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </section>

        {/* ── Your plan / activation ── */}
        <section style={{ padding: 20, borderRadius: 22, background: "var(--g01)", border: "1px solid var(--g06)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <h2 style={{ fontSize: 17, fontWeight: 900, margin: 0, color: "var(--t1)", flex: 1 }}>{title}</h2>
            {status?.premium && <Badge color={ORANGE}>{PLANS[currentPlan].name.toUpperCase()} · {Number.isFinite(PLANS[currentPlan].accounts) ? `${PLANS[currentPlan].accounts} ACCOUNTS` : "UNLIMITED ACCOUNTS"}</Badge>}
          </div>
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
            <div role="status" style={{ padding: 14, border: "1px solid var(--amber)", borderRadius: 12, marginBottom: 16 }}>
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
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--g06)", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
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

        {/* ── Cloud backup ── */}
        {activeProfile && (
          <section style={{ padding: 20, borderRadius: 22, background: "var(--g01)", border: "1px solid var(--g06)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h2 style={{ fontSize: 17, fontWeight: 900, margin: 0, color: "var(--t1)", flex: 1 }}>Encrypted cloud backup</h2>
              {!hasCloud && <Badge color="#60A5FA">BUSINESS</Badge>}
            </div>
            <p style={{ color: "var(--t2)", margin: "9px 0 16px", lineHeight: 1.55 }}>
              Back up accounts, credentials, games, settings and app preferences. Reiya keeps up to five cloud snapshots (2 MB each) for 15 days. Restoring replaces matching local data.
            </p>
            {!hasCloud && (
              <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", borderRadius: 12, marginBottom: 14, background: "rgba(96,165,250,0.08)", border: "1px solid rgba(96,165,250,0.3)" }}>
                <span style={{ flex: 1, fontSize: 12.5, color: "var(--t1)" }}>New cloud backups are part of the Business plan. You can still restore backups you already have.</span>
                <button className="btn btn-primary" onClick={() => buy("business")}>Upgrade to Business</button>
              </div>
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
              <div style={{ marginTop: 16, padding: 16, border: "1px solid var(--amber)", borderRadius: 12 }}>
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

function Badge({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span style={{ fontSize: 9.5, fontWeight: 900, letterSpacing: "0.08em", padding: "3px 8px", borderRadius: 6, color, background: `${color}1F`, border: `1px solid ${color}40`, whiteSpace: "nowrap" }}>
      {children}
    </span>
  );
}

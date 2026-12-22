import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { LoaderIcon } from "../components/Icons";
import { useToast } from "../components/Toast";

// ── Types ─────────────────────────────────────────────────────────────────────

interface ProgressEvent {
  account: number;
  of: number;
  status: string;
  username?: string;
}

interface CookieEvent {
  account: number;
  username: string;
  user_id?: number;
  display_name?: string;
  avatar_url?: string;
}

interface ErrorEvent {
  account: number;
  username: string;
  message: string;
}

interface GeneratorStatus {
  plan: "free" | "pro" | "business";
  per_run: number;
  cooldown_secs: number;
  wait_secs: number;
  remaining: number;
  existing: number;
  limit: number | null;
  allowed: number;
}

const PLAN_LABEL: Record<string, string> = { free: "Free", pro: "Pro", business: "Business" };

function formatWait(totalSecs: number): string {
  const secs = Math.max(0, Math.ceil(totalSecs));
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const sec = secs % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${sec}s`;
}

function cooldownLabel(secs: number): string {
  if (secs >= 172800) return `${Math.round(secs / 86400)} days`;
  if (secs >= 86400) return "day";
  return `${Math.round(secs / 3600)} hours`;
}

type AccountState = "pending" | "running" | "done" | "failed";

interface AccountRow {
  index: number;
  username: string;
  status: string;
  state: AccountState;
  logs: string[];   // accumulated step messages
  details?: AccountDetails;
  sample?: boolean;
}

interface AccountDetails {
  userId: number;
  displayName: string;
  avatarUrl: string;
  password: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const PASS_STORAGE_KEY = "reiya_gen_password";
const PREFIX_STORAGE_KEY = "reiya_gen_prefix";

function validatePassword(pw: string): string | null {
  if (pw.length < 8) return "Password must be at least 8 characters";
  if (!/[A-Z]/.test(pw)) return "Password must contain an uppercase letter";
  if (!/[0-9]/.test(pw)) return "Password must contain a number";
  return null;
}

// ── Styles ────────────────────────────────────────────────────────────────────

const card: React.CSSProperties = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 14,
  padding: "20px 22px",
};

const label: React.CSSProperties = {
  fontSize: 10.5,
  fontWeight: 800,
  letterSpacing: "0.08em",
  textTransform: "uppercase" as const,
  color: "var(--t3)",
  marginBottom: 6,
  display: "block",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  background: "var(--input-bg, var(--surface-2))",
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: "8px 11px",
  fontSize: 13,
  color: "var(--t1)",
  outline: "none",
  boxSizing: "border-box" as const,
};

function StateChip({ state }: { state: AccountState }) {
  const map: Record<AccountState, { label: string; color: string; bg: string }> = {
    pending:  { label: "Pending",  color: "var(--t3)",    bg: "var(--surface-2)" },
    running:  { label: "Running",  color: "var(--accent)",      bg: "color-mix(in srgb, var(--accent) 12%, transparent)" },
    done:     { label: "Done ✓",   color: "var(--green)", bg: "rgba(34,197,94,0.12)" },
    failed:   { label: "Failed",   color: "var(--red)",   bg: "rgba(248,113,113,0.12)" },
  };
  const s = map[state];
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 6,
      color: s.color, background: s.bg,
    }}>
      {s.label}
    </span>
  );
}

function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }).catch(() => {});
  };
  return [copied, copy];
}

const smallBtn: React.CSSProperties = {
  background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 7,
  color: "var(--t2)", fontSize: 10.5, fontWeight: 700, padding: "5px 10px", cursor: "pointer", flexShrink: 0,
};

function CopyField({ name, value }: { name: string; value: string }) {
  const [copied, copy] = useCopied();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 9, border: "1px solid var(--border)", background: "var(--bg)", minWidth: 0 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--t3)" }}>{name}</div>
        <div title={value} style={{ fontFamily: "ui-monospace, Consolas, monospace", fontSize: 12, fontWeight: 700, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", userSelect: "text" }}>
          {value}
        </div>
      </div>
      <button onClick={() => copy(value)} title={`Copy ${name.toLowerCase()}`} style={{ ...smallBtn, color: copied ? "var(--green)" : "var(--t2)" }}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function AccountDetailsCard({ username, details, sample }: { username: string; details: AccountDetails; sample?: boolean }) {
  const [copiedAll, copyAll] = useCopied();
  const profile = `https://www.roblox.com/users/${details.userId}/profile`;
  const open = (url: string) => void openUrl(url).catch(() => window.open(url, "_blank", "noopener"));
  const fields: [string, string][] = [
    ["Username", username],
    ["Password", details.password],
    ["Display name", details.displayName || username],
    ["User ID", String(details.userId)],
    ["Username:Password", `${username}:${details.password}`],
    ["Profile link", profile],
  ];
  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ width: 48, height: 48, borderRadius: "50%", overflow: "hidden", flexShrink: 0, background: "var(--surface-2)", border: "2px solid rgba(34,197,94,0.35)" }}>
          {details.avatarUrl && <img src={details.avatarUrl} alt="" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }} />}
        </div>
        <div style={{ flex: 1, minWidth: 120 }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{details.displayName || username}</div>
          <div style={{ fontSize: 11, color: "var(--t3)" }}>@{username}</div>
        </div>
        <button onClick={() => copyAll(fields.map(([name, value]) => `${name}: ${value}`).join("\n"))} style={{ ...smallBtn, color: copiedAll ? "var(--green)" : "var(--t1)" }}>
          {copiedAll ? "Copied" : "Copy all"}
        </button>
        <button onClick={() => !sample && open(profile)} disabled={sample} style={smallBtn}>Roblox profile ↗</button>
        <button onClick={() => open("https://www.roblox.com/login")} style={smallBtn}>Roblox login ↗</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 8 }}>
        {fields.map(([name, value]) => <CopyField key={name} name={name} value={value} />)}
      </div>
      <div style={{ fontSize: 10.5, color: "var(--t3)" }}>
        {sample ? "Sample preview — nothing was created or saved" : "Saved to your Accounts list. Change the password if you intend to keep the account."}
      </div>
    </div>
  );
}

const PLAN_TAG: Record<string, { text: string; color: string; border: string }> = {
  free:     { text: "FREE",     color: "var(--t3)", border: "var(--border)" },
  pro:      { text: "PRO",      color: "#f5c542",   border: "rgba(245,197,66,0.4)" },
  business: { text: "BUSINESS", color: "var(--accent)",   border: "color-mix(in srgb, var(--accent) 40%, transparent)" },
};

/** Generate-cooldown card: a dark panel on the right drains as the timer runs down. */
function CooldownCard({ plan, perRun, cooldownSecs, waitSecs, existing, limit }: {
  plan: string; perRun: number; cooldownSecs: number; waitSecs: number; existing: number; limit: number | null;
}) {
  const cooling = waitSecs > 0;
  const frac = cooldownSecs > 0 ? Math.min(1, waitSecs / cooldownSecs) : 0;
  const tag = PLAN_TAG[plan] ?? PLAN_TAG.free;
  return (
    <div style={{
      position: "relative", overflow: "hidden", borderRadius: 12, minHeight: 120,
      background: "var(--surface)", border: "1px solid var(--border)",
    }}>
      {cooling && (
        <div style={{
          position: "absolute", top: 0, right: 0, bottom: 0, width: `${frac * 100}%`,
          background: "rgba(0,0,0,0.4)", transition: "width 1s linear", pointerEvents: "none",
        }} />
      )}
      <div style={{ position: "relative", padding: "14px 16px", display: "flex", flexDirection: "column", gap: 6, height: "100%", boxSizing: "border-box", minHeight: 120 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
          <div style={{ fontSize: 14.5, fontWeight: 800, color: cooling ? "var(--t2)" : "var(--t1)" }}>Account Generator</div>
          <span style={{
            fontSize: 9, fontWeight: 800, letterSpacing: "0.08em", padding: "2px 7px", borderRadius: 5,
            color: tag.color, border: `1px solid ${tag.border}`, flexShrink: 0,
          }}>{tag.text}</span>
        </div>
        <div style={{ fontSize: 11.5, color: "var(--t3)", lineHeight: 1.45 }}>
          Generate {perRun} Roblox alt account{perRun !== 1 ? "s" : ""} per run
        </div>
        <div style={{ flex: 1 }} />
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--t3)" }}>{PLAN_LABEL[plan] ?? "Free"}</div>
            <div style={{ fontSize: 10, color: "var(--t3)", marginTop: 1 }}>List {existing}/{limit ?? "∞"}</div>
          </div>
          <div style={{
            fontFamily: "ui-monospace, Consolas, monospace", fontSize: 17, fontWeight: 800,
            color: cooling ? "#f87171" : "var(--green)",
          }}>
            {cooling ? formatWait(waitSecs) : "Ready"}
          </div>
        </div>
      </div>
    </div>
  );
}

const SAMPLE_ROW: AccountRow = {
  index: 0,
  username: "SampleAlt1234",
  status: "Account created!",
  state: "done",
  sample: true,
  logs: [
    "Starting...", "Opening Roblox signup page...", "Signup format: single-page",
    "Filling birthday (Jan 01 2006)...", "Filling username: SampleAlt1234", "Filling password...",
    "Selecting gender (Male)...", "Clicking Sign Up...", "Human verification detected — pressing and holding...",
    "Hold filled in 3.2s — released.", "Extracting cookie...", "Adding account to your list...", "Account created!",
  ],
  details: { userId: 1234567890, displayName: "SampleAlt", avatarUrl: "", password: "Sample#Pass123" },
};

// ── User-facing wording ─────────────────────────────────────────────────────────
// The generator script reports technical details (URLs, timings, browser errors). Users only
// see plain steps; the raw text goes to the dev console.

/** Friendly text for a progress line, or null to hide it. */
function friendlyStatus(raw: string): string | null {
  const s = raw.trim();
  if (/^Waiting\.\.\. current page/i.test(s)) return null;
  if (/^Hold (filled|ended)/i.test(s)) return null;
  if (/^Signup format/i.test(s)) return null;
  if (/^Filling birthday/i.test(s)) return "Setting birthday...";
  if (/^Filling username/i.test(s)) return "Choosing username...";
  if (/^Filling password/i.test(s)) return "Setting password...";
  if (/^Selecting gender/i.test(s)) return "Choosing gender...";
  if (/^Clicking /i.test(s)) return "Submitting sign up...";
  if (/^Submitted/i.test(s)) return "Waiting for Roblox to confirm...";
  if (/human verification|pressing and holding/i.test(s)) return "Completing human verification...";
  if (/^Captcha attempt/i.test(s)) return "Completing human verification...";
  if (/^Re-submitting/i.test(s)) return "Finishing sign up...";
  if (/Address:|DrissionPage|Traceback|https?:\/\//i.test(s)) return null;
  return s;
}

function friendlyError(raw: string): string {
  const s = raw.trim();
  console.warn("[generator]", s);
  if (/^Account was created but could not be added/i.test(s) || /account list is full|generate again in|already running/i.test(s)) return s;
  if (/limiting sign-ups/i.test(s)) return "Roblox is limiting new sign-ups from your connection right now. Please try again later.";
  if (/FunCaptcha|human verification/i.test(s)) return "Roblox's human verification could not be completed. Please try again.";
  if (/did not complete|error page|cookie/i.test(s)) return "Roblox didn't finish creating the account. Please try again.";
  if (/browser|Address:|connection|Chrome/i.test(s)) return "The browser closed before the account was finished. Please try again.";
  if (s.length > 140 || /https?:\/\/|Traceback/i.test(s)) return "Something went wrong while creating the account. Please try again.";
  return s;
}

// ── Run store (outlives the page so generating continues when you switch tabs) ──

/** Generated accounts are remembered on this PC so the details (and password) aren't lost. */
interface HistoryEntry { username: string; details: AccountDetails; createdAt: number }
const HISTORY_KEY = "reiya_generated_history";
function loadHistory(): HistoryEntry[] {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]") as HistoryEntry[]; } catch { return []; }
}
function saveHistory(list: HistoryEntry[]) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch {}
}

const run: { running: boolean; rows: AccountRow[]; importedCount: number | null; history: HistoryEntry[] } =
  { running: false, rows: [], importedCount: null, history: loadHistory() };
const runSubs = new Set<() => void>();
function patchRun(p: Partial<typeof run>) {
  Object.assign(run, p);
  runSubs.forEach(f => f());
}
function updateRow(index: number, fn: (r: AccountRow) => AccountRow) {
  patchRun({ rows: run.rows.map(r => (r.index === index ? fn(r) : r)) });
}
function useRun() {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force(n => n + 1);
    runSubs.add(f);
    return () => { runSubs.delete(f); };
  }, []);
  return run;
}

async function stopGeneration() {
  try { await invoke("stop_generation"); } catch {}
}

async function runGeneration(
  runCount: number, password: string, prefix: string,
  toast: { success: (m: string) => void; error: (m: string) => void },
  refreshStatus: () => void,
) {
  if (run.running) return;
  patchRun({
    running: true, importedCount: null,
    rows: Array.from({ length: runCount }, (_, i) => ({
      index: i + 1, username: "...", status: "Waiting...", state: "pending" as AccountState, logs: [],
    })),
  });

  const unlisten: UnlistenFn[] = [];
  try {
    unlisten.push(await listen<ProgressEvent>("account-gen-progress", ({ payload }) => {
      const text = friendlyStatus(payload.status);
      updateRow(payload.account, r => {
        const fresh = text !== null && r.logs[r.logs.length - 1] !== text;
        return {
          ...r, username: payload.username ?? r.username,
          status: text ?? r.status, state: "running",
          logs: fresh ? [...r.logs, text!] : r.logs,
        };
      });
    }));
    unlisten.push(await listen<CookieEvent>("account-gen-cookie", ({ payload }) => {
      if (payload.user_id) {
        const entry: HistoryEntry = {
          username: payload.username, createdAt: Date.now(),
          details: { userId: payload.user_id, displayName: payload.display_name ?? "", avatarUrl: payload.avatar_url ?? "", password },
        };
        const history = [entry, ...run.history.filter(h => h.details.userId !== payload.user_id)].slice(0, 50);
        saveHistory(history);
        patchRun({ history });
      }
      updateRow(payload.account, r => ({
        ...r, username: payload.username, status: "Account created!", state: "done",
        logs: [...r.logs, "Account created!"],
        details: payload.user_id
          ? { userId: payload.user_id, displayName: payload.display_name ?? "", avatarUrl: payload.avatar_url ?? "", password }
          : undefined,
      }));
    }));
    unlisten.push(await listen<ErrorEvent>("account-gen-error", ({ payload }) => {
      const msg = friendlyError(payload.message);
      updateRow(payload.account, r => ({
        ...r, username: payload.username || r.username, status: msg,
        state: "failed", logs: [...r.logs, msg],
      }));
    }));

    // Each account is imported by the backend the moment its cookie is extracted.
    const results = await invoke<{ success: boolean; username: string | null; error: string | null }[]>(
      "generate_accounts", { count: runCount, password, prefix },
    );
    const imported = results.filter(r => r.success).length;
    patchRun({ importedCount: imported });
    if (imported > 0) toast.success(`${imported} account${imported !== 1 ? "s" : ""} added to your list!`);
    else if (results.length > 0) toast.error(friendlyError(results[0].error ?? "Account was created but could not be added."));
    else toast.error("No accounts were created.");
  } catch (e) {
    if (/Generation stopped/i.test(String(e))) {
      patchRun({ rows: [], importedCount: null });
      toast.success("Generation stopped.");
    } else {
      toast.error(friendlyError(String(e)));
    }
  } finally {
    unlisten.forEach(u => u());
    patchRun({ running: false });
    refreshStatus();
  }
}

function RecentCard({ h, sample, selected, onSelect }: {
  h: HistoryEntry; sample?: boolean; selected: boolean; onSelect: () => void;
}) {
  const d = h.details;
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(`${h.username}:${d.password}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <div
      role="button" tabIndex={0} title="Show all details" aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(); } }}
      style={{ border: `1px solid ${selected ? "rgba(34,197,94,0.6)" : "var(--border)"}`, borderRadius: 12, padding: 12, background: "var(--surface-2)", minWidth: 0, cursor: "pointer" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
        <div style={{
          width: 34, height: 34, borderRadius: 17, overflow: "hidden", flexShrink: 0, background: "var(--border)",
          display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, color: "var(--t2)",
        }}>
          {d.avatarUrl ? <img src={d.avatarUrl} alt="" width={34} height={34} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            : (d.displayName || h.username).charAt(0).toUpperCase()}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {d.displayName || h.username}
          </div>
          <div style={{ fontSize: 10, color: "var(--t3)", fontFamily: "ui-monospace, Consolas, monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            @{h.username}
          </div>
        </div>
        <span style={{ fontSize: 9.5, fontWeight: 700, padding: "3px 7px", borderRadius: 6, background: "rgba(251,191,36,0.12)", color: "#fbbf24", flexShrink: 0 }}>
          {sample ? "Sample" : "Unchecked"}
        </span>
      </div>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 10, padding: "6px 9px",
        borderRadius: 8, background: "var(--bg)", border: "1px solid var(--border)",
      }}>
        <span style={{ fontSize: 11, fontFamily: "ui-monospace, Consolas, monospace", color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {d.password}
        </span>
        <button className="btn btn-ghost" style={{ fontSize: 10, padding: "2px 6px", flexShrink: 0 }} onClick={e => { e.stopPropagation(); copy(); }}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 9 }}>
        <span style={{ fontSize: 9.5, fontWeight: 700, padding: "2px 7px", borderRadius: 5, background: "var(--border)", color: "var(--t2)" }}>
          Generated
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 10, color: "var(--t3)" }}>
          {new Date(h.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          {!sample && (
            <button className="btn btn-ghost" title="Open Roblox profile" style={{ fontSize: 11, padding: "1px 5px" }}
              onClick={e => { e.stopPropagation(); void openUrl(`https://www.roblox.com/users/${d.userId}/profile`); }}>↗</button>
          )}
        </span>
      </div>
    </div>
  );
}

function RecentlyGenerated({ history, preview, selectedId, onSelect }: {
  history: HistoryEntry[]; preview: boolean; selectedId: number | null; onSelect: (h: HistoryEntry) => void;
}) {
  const [all, setAll] = useState(false);
  const navigate = useNavigate();
  const sample: HistoryEntry = { username: SAMPLE_ROW.username, createdAt: Date.now(), details: SAMPLE_ROW.details! };
  const list = history.length === 0 && preview ? [sample] : history;
  const shown = all ? list : list.slice(0, 5);
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 14, padding: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 10 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 800, color: "var(--t1)" }}>Recently Generated</div>
          <div style={{ fontSize: 11, color: "var(--t3)" }}>
            {all ? `All ${list.length} accounts` : "Your 5 most recent accounts"} · saved on this PC
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {history.length > 0 && (
            <button className="btn btn-ghost" style={{ fontSize: 11 }}
              onClick={() => { saveHistory([]); patchRun({ history: [] }); }}>Clear</button>
          )}
          {list.length > 5 && (
            <button className="btn btn-ghost" style={{ fontSize: 11 }} onClick={() => setAll(v => !v)}>
              {all ? "Show fewer" : "Show all"}
            </button>
          )}
          <button className="btn btn-ghost" style={{ fontSize: 11 }} onClick={() => navigate("/accounts")}>View All Accounts</button>
        </div>
      </div>
      {shown.length === 0 ? (
        <div style={{ fontSize: 12, color: "var(--t3)", padding: "14px 4px" }}>
          Nothing generated yet. Accounts you create will be listed here.
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 10 }}>
          {shown.map(h => (
            <RecentCard key={h.details.userId} h={h} sample={history.length === 0}
              selected={h.details.userId === selectedId} onSelect={() => onSelect(h)} />
          ))}
        </div>
      )}
    </div>
  );
}

const GEN_STEPS = [
  { label: "Opening Roblox signup...", test: /^Starting|^Opening/i },
  { label: "Filling in your details...", test: /birthday|username|password|gender/i },
  { label: "Submitting sign up...", test: /Submitting|Waiting for Roblox|Finishing sign up/i },
  { label: "Verifying you're human...", test: /human verification/i },
  { label: "Finalizing account...", test: /Extracting cookie|Adding account|Account created/i },
];

/** The big "Generating account" card shown while an account is being created. */
function GeneratingCard({ row, total }: { row: AccountRow; total: number }) {
  const [stopping, setStopping] = useState(false);
  let current = 0;
  row.logs.forEach(l => GEN_STEPS.forEach((st, i) => { if (st.test.test(l) && i > current) current = i; }));
  const pct = Math.round(((current + 0.5) / GEN_STEPS.length) * 100);
  const accent = "#ef4444";
  return (
    <div style={{
      border: "1px solid var(--border)", borderRadius: 16, padding: "26px 24px", textAlign: "center",
      background: "linear-gradient(180deg, rgba(239,68,68,0.06), transparent 60%), var(--surface-2)",
    }}>
      <div style={{ fontSize: 10, letterSpacing: 3, fontWeight: 700, color: accent }}>
        GENERATING ACCOUNT{total > 1 ? ` ${row.index} OF ${total}` : ""}
      </div>
      <div style={{ position: "relative", width: 76, height: 76, margin: "20px auto 14px" }}>
        <div style={{ position: "absolute", inset: 0, borderRadius: "50%", border: "1px dotted rgba(239,68,68,0.35)" }} />
        <div style={{
          position: "absolute", inset: 0, borderRadius: "50%", border: "2px solid transparent",
          borderBottomColor: accent, animation: "spin 1.2s linear infinite",
        }} />
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke={accent} strokeWidth="1.8"
          strokeLinecap="round" style={{ position: "absolute", left: 24, top: 24 }}>
          <circle cx="12" cy="8" r="3.2" /><path d="M5.5 20c.6-3.6 3.2-5.6 6.5-5.6s5.9 2 6.5 5.6" />
        </svg>
      </div>
      <div style={{ fontSize: 20, fontWeight: 800, color: "var(--t1)" }}>
        Generating <span style={{ color: accent }}>{row.username && row.username !== "..." ? row.username : "Account"}</span>
      </div>
      <div style={{ fontSize: 12.5, color: "var(--t2)", marginTop: 6 }}>Please wait while we create your account...</div>
      <div style={{ height: 3, borderRadius: 2, background: "var(--border)", margin: "18px auto 18px", maxWidth: 320, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${pct}%`, background: accent, transition: "width 0.5s ease" }} />
      </div>
      <div style={{ display: "inline-flex", flexDirection: "column", gap: 10, textAlign: "start" }}>
        {GEN_STEPS.map((st, i) => {
          const done = i < current, active = i === current;
          return (
            <div key={st.label} style={{
              display: "flex", alignItems: "center", gap: 11,
              fontFamily: "ui-monospace, Consolas, monospace", fontSize: 12.5,
              color: done ? "var(--green)" : active ? "var(--t1)" : "var(--t3)",
            }}>
              <span style={{
                width: 20, height: 20, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                background: done ? "rgba(34,197,94,0.15)" : "transparent", fontSize: 11,
                border: done ? "1px solid rgba(34,197,94,0.4)" : `1px solid ${active ? "var(--t3)" : "var(--border)"}`,
              }}>
                {done ? "✓" : active ? <LoaderIcon size={11} style={{ animation: "spin 1s linear infinite" }} /> : null}
              </span>
              {st.label}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 20 }}>
        <button className="btn btn-ghost" disabled={stopping} style={{ fontSize: 12, padding: "7px 18px", color: "#f87171" }}
          onClick={() => { setStopping(true); void stopGeneration(); }}>
          {stopping ? "Stopping..." : "Stop"}
        </button>
      </div>
    </div>
  );
}

/** Shown when an account could not be created: same look as the generating card. */
function FailedCard({ row, onRetry }: { row: AccountRow; onRetry: () => void }) {
  let current = 0;
  row.logs.forEach(l => GEN_STEPS.forEach((st, i) => { if (st.test.test(l) && i > current) current = i; }));
  const red = "#ef4444";
  return (
    <div style={{
      border: "1px solid rgba(239,68,68,0.3)", borderRadius: 16, padding: "26px 24px", textAlign: "center",
      background: "linear-gradient(180deg, rgba(239,68,68,0.08), transparent 60%), var(--surface-2)",
    }}>
      <div style={{ fontSize: 10, letterSpacing: 3, fontWeight: 700, color: red }}>GENERATION FAILED</div>
      <div style={{
        width: 64, height: 64, borderRadius: "50%", margin: "20px auto 14px", display: "flex", alignItems: "center",
        justifyContent: "center", border: "1px solid rgba(239,68,68,0.45)", background: "rgba(239,68,68,0.1)",
        color: red, fontSize: 26, fontWeight: 800,
      }}>✕</div>
      <div style={{ fontSize: 20, fontWeight: 800, color: "var(--t1)" }}>
        Couldn't create <span style={{ color: red }}>{row.username && row.username !== "..." ? row.username : "the account"}</span>
      </div>
      <div style={{ fontSize: 12.5, color: "var(--t2)", margin: "8px auto 18px", maxWidth: 420 }}>{row.status}</div>
      <div style={{ display: "inline-flex", flexDirection: "column", gap: 10, textAlign: "start" }}>
        {GEN_STEPS.map((st, i) => {
          const done = i < current, failedHere = i === current;
          return (
            <div key={st.label} style={{
              display: "flex", alignItems: "center", gap: 11, fontFamily: "ui-monospace, Consolas, monospace", fontSize: 12.5,
              color: done ? "var(--green)" : failedHere ? red : "var(--t3)",
            }}>
              <span style={{
                width: 20, height: 20, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 11, background: done ? "rgba(34,197,94,0.15)" : failedHere ? "rgba(239,68,68,0.15)" : "transparent",
                border: `1px solid ${done ? "rgba(34,197,94,0.4)" : failedHere ? "rgba(239,68,68,0.5)" : "var(--border)"}`,
              }}>{done ? "✓" : failedHere ? "✕" : null}</span>
              {st.label}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 20 }}>
        <button className="btn btn-primary" style={{ fontSize: 12, padding: "8px 18px" }} onClick={onRetry}>Try again</button>
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AccountGenerator() {
  const toast = useToast();

  const [count, setCount]       = useState(1);
  const [password, setPassword] = useState(() => {
    try { return localStorage.getItem(PASS_STORAGE_KEY) ?? ""; } catch { return ""; }
  });
  const [prefix, setPrefix]     = useState(() => {
    try { return localStorage.getItem(PREFIX_STORAGE_KEY) ?? ""; } catch { return ""; }
  });
  const [showPass, setShowPass] = useState(false);
  const { running, rows, importedCount, history } = useRun();
  const [openLogs, setOpenLogs] = useState<Record<number, boolean>>({});
  const [gen, setGen]           = useState<GeneratorStatus | null>(null);
  const [readyAt, setReadyAt]   = useState<number | null>(null);
  const [now, setNow]           = useState(() => Date.now());
  const [preview, setPreview]   = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const selected = history.find(h => h.details.userId === selectedId);
  function select(h: HistoryEntry) {
    setSelectedId(id => (id === h.details.userId ? null : h.details.userId));
    resultsRef.current?.scrollTo({ top: 0 });
  }

  async function loadStatus() {
    try {
      const st = await invoke<GeneratorStatus>("get_generator_status", { count });
      setGen(st);
      setReadyAt(st.wait_secs > 0 ? Date.now() + st.wait_secs * 1000 : null);
      setCount(c => Math.max(1, Math.min(c, st.remaining || st.per_run)));
    } catch {}
  }
  useEffect(() => { void loadStatus(); }, []);

  const waitLeft = readyAt ? Math.max(0, (readyAt - now) / 1000) : 0;
  useEffect(() => {
    if (!readyAt) return;
    const id = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= readyAt) { setReadyAt(null); void loadStatus(); }
    }, 1000);
    return () => clearInterval(id);
  }, [readyAt]);
  // Accounts still available before the cooldown starts (failed attempts do not count).
  const maxCount = gen?.remaining || gen?.per_run || 1;
  const [passError, setPassError] = useState<string | null>(null);

  // Persist password + prefix
  useEffect(() => {
    try { localStorage.setItem(PASS_STORAGE_KEY, password); } catch {}
  }, [password]);
  useEffect(() => {
    try { localStorage.setItem(PREFIX_STORAGE_KEY, prefix); } catch {}
  }, [prefix]);

  async function start() {
    const err = validatePassword(password);
    if (err) { setPassError(err); return; }
    setPassError(null);

    // Check plan quota, cooldown and list room before creating anything on Roblox.
    let runCount = count;
    try {
      const st = await invoke<GeneratorStatus>("get_generator_status", { count });
      setGen(st);
      if (st.wait_secs > 0) {
        setReadyAt(Date.now() + st.wait_secs * 1000);
        toast.error(
          `You can generate again in ${formatWait(st.wait_secs)}. ` +
          `${PLAN_LABEL[st.plan]} plan: ${st.per_run} account${st.per_run !== 1 ? "s" : ""} every ${cooldownLabel(st.cooldown_secs)}.`
        );
        return;
      }
      if (st.allowed <= 0) {
        toast.error(
          `Your account list is full (${st.existing}/${st.limit ?? "∞"}). ` +
          `Remove some accounts or upgrade your plan to generate more.`
        );
        return;
      }
      if (st.allowed < count) {
        toast.error(
          `Generating ${st.allowed} instead of ${count} — ` +
          (st.remaining < count
            ? `${st.remaining} of your ${PLAN_LABEL[st.plan]} plan's ${st.per_run} left before the cooldown.`
            : `only ${st.allowed} slot${st.allowed !== 1 ? "s" : ""} left in your list (${st.existing}/${st.limit ?? "∞"}).`)
        );
        runCount = st.allowed;
        setCount(st.allowed);
      }
    } catch {
      // If the check itself fails, the backend still enforces the same limits.
    }

    // The run lives in a module-level store, so it keeps going (and keeps updating) when you
    // switch to another page and come back.
    void runGeneration(runCount, password, prefix, toast, loadStatus);
  }

  const doneCount   = rows.filter(r => r.state === "done").length;
  const failedCount = rows.filter(r => r.state === "failed").length;

  return (
    <div style={{ display: "flex", flex: 1, minHeight: 0, width: "100%", overflow: "hidden" }}>

      {/* ── LEFT: Config panel ── */}
      <div style={{
        width: 320, flexShrink: 0, borderRight: "1px solid var(--border)",
        display: "flex", flexDirection: "column", overflow: "hidden",
        background: "var(--panel-bg, var(--bg))",
      }}>
        <div className="scroll" style={{ flex: 1, padding: "24px 20px", display: "flex", flexDirection: "column", gap: 20 }}>

          {/* Header */}
          <div>
            <h1 style={{ fontSize: 17, fontWeight: 900, color: "var(--t1)", margin: 0, letterSpacing: "-0.3px" }}>
              Account Generator
            </h1>
            <p style={{ fontSize: 11.5, color: "var(--t3)", margin: "4px 0 0", lineHeight: 1.5 }}>
              Automatically create Roblox accounts and import them into your list.
            </p>
          </div>

          {/* Config card */}
          <div style={card}>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>

              {/* Count + Prefix row */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={label} htmlFor="gen-count">Count</label>
                  <input
                    id="gen-count"
                    type="number"
                    min={1}
                    max={maxCount}
                    value={count}
                    disabled={running}
                    onChange={e => setCount(Math.max(1, Math.min(maxCount, Number(e.target.value))))}
                    style={inputStyle}
                  />
                  <div style={{ fontSize: 10, color: "var(--t3)", marginTop: 3 }}>Max {maxCount}</div>
                </div>
                <div>
                  <label style={label} htmlFor="gen-prefix">Prefix <span style={{ opacity: 0.5 }}>(opt)</span></label>
                  <input
                    id="gen-prefix"
                    type="text"
                    maxLength={8}
                    placeholder="e.g. reiya"
                    value={prefix}
                    disabled={running}
                    onChange={e => setPrefix(e.target.value.replace(/[^a-zA-Z0-9]/g, ""))}
                    style={inputStyle}
                  />
                  <div style={{ fontSize: 10, color: "var(--t3)", marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {prefix || ""}[adj][noun][4d]
                  </div>
                </div>
              </div>

              {/* Password */}
              <div>
                <label style={label} htmlFor="gen-pass">Password</label>
                <div style={{ position: "relative" }}>
                  <input
                    id="gen-pass"
                    type={showPass ? "text" : "password"}
                    placeholder="Min 8 chars, 1 uppercase, 1 number"
                    value={password}
                    disabled={running}
                    onChange={e => { setPassword(e.target.value); setPassError(null); }}
                    style={{ ...inputStyle, paddingRight: 40 }}
                  />
                  <button
                    onClick={() => setShowPass(s => !s)}
                    style={{
                      position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)",
                      background: "none", border: "none", cursor: "pointer",
                      color: "var(--t3)", fontSize: 10.5, padding: 0,
                    }}
                  >
                    {showPass ? "Hide" : "Show"}
                  </button>
                </div>
                {passError && (
                  <div style={{ fontSize: 10.5, color: "var(--red)", marginTop: 3 }}>{passError}</div>
                )}
              </div>
            </div>

            {/* Start button */}
            <button
              onClick={running ? () => void stopGeneration() : start}
              disabled={!running && (!password || waitLeft > 0)}
              style={{
                marginTop: 16,
                width: "100%",
                padding: "10px 0",
                borderRadius: 9,
                border: "none",
                background: running ? "rgba(239,68,68,0.15)" : "var(--accent)",
                color: running ? "#f87171" : "var(--accent-text, #0a0a0a)",
                fontWeight: 800,
                fontSize: 13,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                transition: "background .15s",
              }}
            >
              {running
                ? "Stop generating"
                : waitLeft > 0
                ? `Next generate in ${formatWait(waitLeft)}`
                : `Generate ${count} Account${count !== 1 ? "s" : ""}`}
            </button>
          </div>

          {/* Plan quota + cooldown timer */}
          {(gen || preview) && (
            <CooldownCard
              plan={preview ? "pro" : gen!.plan}
              perRun={preview ? 2 : gen!.per_run}
              cooldownSecs={preview ? 86400 : gen!.cooldown_secs}
              waitSecs={preview ? 7 * 3600 + 14 * 60 : waitLeft}
              existing={preview ? 12 : gen!.existing}
              limit={preview ? 50 : gen!.limit}
            />
          )}

        </div>
      </div>

      {/* ── RIGHT: Live progress + completed accounts ── */}
      <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--bg)" }}>

        {/* Right header bar */}
        <div style={{
          padding: "16px 22px 14px",
          borderBottom: "1px solid var(--border)",
          display: "flex", alignItems: "center", gap: 10, flexShrink: 0,
        }}>
          <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--t3)" }}>
            Progress & Results
          </span>
          {running && (
            <span style={{ fontSize: 10, background: "color-mix(in srgb, var(--accent) 12%, transparent)", color: "var(--accent)", padding: "2px 8px", borderRadius: 99, fontWeight: 700 }}>
              {doneCount + failedCount}/{count} done
            </span>
          )}
          {!running && doneCount > 0 && (
            <span style={{ fontSize: 10, background: "rgba(34,197,94,0.12)", color: "var(--green)", padding: "2px 8px", borderRadius: 99, fontWeight: 700 }}>
              {doneCount} created · {importedCount ?? 0} imported
            </span>
          )}
          <div style={{ flex: 1 }} />
          <button
            onClick={() => setPreview(p => !p)}
            style={{
              background: preview ? "color-mix(in srgb, var(--accent) 12%, transparent)" : "var(--surface-2)",
              border: "1px solid var(--border)", borderRadius: 7, cursor: "pointer",
              color: preview ? "var(--accent)" : "var(--t2)", fontSize: 10.5, fontWeight: 700, padding: "4px 10px",
            }}
          >
            {preview ? "Hide sample" : "Preview sample"}
          </button>
        </div>

        <div ref={resultsRef} className="scroll" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "18px 22px", display: "flex", flexDirection: "column", gap: 10 }}>

          {/* Account picked from Recently Generated */}
          {selected && (
            <div style={{ flexShrink: 0, borderRadius: 12, border: "1px solid rgba(34,197,94,0.25)", background: "rgba(34,197,94,0.05)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 14px", borderBottom: "1px solid var(--border)" }}>
                <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--green)" }}>Account details</span>
                <button onClick={() => setSelectedId(null)} aria-label="Close details" style={smallBtn}>Close</button>
              </div>
              <AccountDetailsCard key={selected.details.userId} username={selected.username} details={selected.details} />
            </div>
          )}

          {/* Empty state: placeholder result card */}
          {rows.length === 0 && !preview && !selected && (
            <div style={{
              flex: 1, minHeight: 260, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
              gap: 8, border: "1px dashed var(--border)", borderRadius: 14, padding: 24, textAlign: "center",
            }}>
              <div style={{
                width: 190, padding: 12, borderRadius: 12, border: "1px solid rgba(248,113,113,0.25)",
                background: "var(--surface-2)", marginBottom: 10, textAlign: "start",
              }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <div style={{ width: 30, height: 30, borderRadius: 15, background: "var(--border)" }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ height: 6, width: "70%", borderRadius: 3, background: "var(--border)" }} />
                    <div style={{ height: 5, width: "45%", borderRadius: 3, background: "var(--border)", marginTop: 5 }} />
                  </div>
                </div>
                <div style={{ height: 5, borderRadius: 3, background: "var(--border)", marginTop: 12 }} />
                <div style={{ height: 5, borderRadius: 3, background: "var(--border)", marginTop: 6 }} />
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: "var(--t1)" }}>No Account Generated</div>
              <div style={{ fontSize: 12, color: "var(--t3)", maxWidth: 300 }}>
                Set a password and press Generate. Your new account shows up here with its details.
              </div>
            </div>
          )}

          {/* Account rows */}
          {(preview ? [SAMPLE_ROW, ...rows] : rows).map(row => {
            if (row.state === "pending" || row.state === "running") {
              return <GeneratingCard key={row.index} row={row} total={rows.length} />;
            }
            if (row.state === "failed") {
              return <FailedCard key={row.index} row={row} onRetry={() => void start()} />;
            }
            return (
            <div
              key={row.sample ? "sample" : row.index}
              style={{
                flexShrink: 0, // without this the card is squashed and its details are cut off
                borderRadius: 12,
                background: row.state === "done"
                  ? "rgba(34,197,94,0.05)"
                  : row.state === "failed"
                  ? "rgba(248,113,113,0.05)"
                  : "var(--surface, var(--g02))",
                border: `1px solid ${
                  row.state === "done" ? "rgba(34,197,94,0.2)"
                  : row.state === "failed" ? "rgba(248,113,113,0.2)"
                  : "var(--border)"
                }`,
                overflow: "hidden",
                transition: "background .2s, border-color .2s",
              }}
            >
              {/* Account header */}
              <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 14px", borderBottom: row.logs.length > 0 ? "1px solid var(--border)" : "none" }}>
                <div style={{
                  width: 26, height: 26, borderRadius: "50%", flexShrink: 0,
                  background: row.state === "done" ? "rgba(34,197,94,0.15)"
                    : row.state === "failed" ? "rgba(248,113,113,0.15)"
                    : row.state === "running" ? "color-mix(in srgb, var(--accent) 15%, transparent)"
                    : "var(--surface-2)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 10, fontWeight: 800,
                  color: row.state === "done" ? "var(--green)"
                    : row.state === "failed" ? "var(--red)"
                    : row.state === "running" ? "var(--accent)"
                    : "var(--t3)",
                }}>
                  {row.state === "done" ? "✓" : row.state === "failed" ? "✗" : row.state === "running"
                    ? <LoaderIcon size={10} style={{ animation: "spin 1s linear infinite" }} />
                    : row.index}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {row.username === "..." ? `Account #${row.index}` : row.username}
                  </div>
                </div>
                {row.sample && (
                  <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: "0.06em", color: "var(--accent)", background: "color-mix(in srgb, var(--accent) 12%, transparent)", padding: "2px 7px", borderRadius: 5 }}>
                    SAMPLE · NOT REAL
                  </span>
                )}
                <StateChip state={row.state} />
                {row.state === "done" && row.details && (
                  <button
                    onClick={() => setOpenLogs(o => ({ ...o, [row.index]: !o[row.index] }))}
                    style={{ background: "none", border: "none", color: "var(--t3)", fontSize: 10.5, cursor: "pointer", padding: 0 }}
                  >
                    {openLogs[row.index] ? "Hide steps" : "Show steps"}
                  </button>
                )}
              </div>

              {row.state === "done" && row.details && (
                <AccountDetailsCard username={row.username} details={row.details} sample={row.sample} />
              )}

              {/* Step log — each status message as its own row (collapsed once the account card shows) */}
              {row.logs.length > 0 && !(row.state === "done" && row.details && !openLogs[row.index]) && (
                <div style={{ padding: "8px 14px 10px", display: "flex", flexDirection: "column", gap: 0 }}>
                  {row.logs.map((logMsg, li) => {
                    const isLast = li === row.logs.length - 1;
                    const isDone = isLast && row.state === "done";
                    const isFailed = isLast && row.state === "failed";
                    return (
                      <div key={li} style={{ display: "flex", alignItems: "flex-start", gap: 10, position: "relative" }}>
                        {/* Vertical connector line */}
                        {li < row.logs.length - 1 && (
                          <div style={{
                            position: "absolute", left: 6, top: 16, bottom: 0,
                            width: 1, background: "var(--border)",
                          }} />
                        )}
                        {/* Dot */}
                        <div style={{
                          width: 13, height: 13, borderRadius: "50%", flexShrink: 0, marginTop: 3,
                          background: isDone ? "var(--green)" : isFailed ? "var(--red)" : isLast && row.state === "running" ? "var(--accent)" : "var(--surface-2)",
                          border: `1.5px solid ${isDone ? "var(--green)" : isFailed ? "var(--red)" : isLast && row.state === "running" ? "var(--accent)" : "var(--border)"}`,
                          display: "flex", alignItems: "center", justifyContent: "center",
                          zIndex: 1,
                        }}>
                          {isDone && <span style={{ fontSize: 7, color: "#fff", fontWeight: 900 }}>✓</span>}
                          {isFailed && <span style={{ fontSize: 7, color: "#fff", fontWeight: 900 }}>✗</span>}
                        </div>
                        {/* Message */}
                        <div style={{
                          fontSize: 10.5, padding: "2px 0 8px",
                          color: isDone ? "var(--green)" : isFailed ? "var(--red)" : isLast && row.state === "running" ? "var(--t1)" : "var(--t3)",
                          fontWeight: isLast ? 600 : 400,
                          lineHeight: 1.4,
                          flex: 1,
                        }}>
                          {logMsg}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            );
          })}

          {/* Summary banner after finish */}
          {!running && doneCount > 0 && (
            <div style={{
              marginTop: 4,
              padding: "12px 16px",
              borderRadius: 11,
              background: doneCount > 0 ? "rgba(34,197,94,0.07)" : "rgba(248,113,113,0.07)",
              border: `1px solid ${doneCount > 0 ? "rgba(34,197,94,0.25)" : "rgba(248,113,113,0.25)"}`,
              display: "flex", alignItems: "center", justifyContent: "space-between",
            }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 800, color: "var(--t1)" }}>
                  {doneCount > 0 ? `${doneCount} account${doneCount !== 1 ? "s" : ""} created` : "No accounts created"}
                </div>
                <div style={{ fontSize: 10.5, color: "var(--t3)", marginTop: 2 }}>
                  {failedCount > 0 && `${failedCount} failed · `}
                  {importedCount !== null && `${importedCount} imported into your account list`}
                </div>
              </div>
              {doneCount > 0 && (
                <span style={{ fontSize: 11, color: "var(--green)", fontWeight: 700, flexShrink: 0 }}>
                  ✓ Check Home
                </span>
              )}
            </div>
          )}
        </div>

        {/* Recently generated: pinned to the bottom so it never moves with the results above */}
        <div className="scroll" style={{
          flexShrink: 0, padding: "12px 22px 14px", maxHeight: "45%", overflowY: "auto",
          borderTop: "1px solid var(--border)", background: "var(--bg)",
        }}>
          <RecentlyGenerated history={history} preview={preview} selectedId={selectedId} onSelect={select} />
        </div>
      </div>
    </div>
  );
}

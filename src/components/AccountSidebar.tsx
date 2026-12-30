import type { LaunchFeedback } from "../lib/useAccountLauncher";
import { AccountLaunchStatus } from "./AccountLaunchStatus";
import { FC, Fragment, memo, useRef, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import { CheckIcon, PinIcon, PlusIcon, SearchIcon, RefreshIcon, XIcon, LoaderIcon } from "./Icons";
import { Account, timeAgo } from "../pages/Home";
import Tooltip from "./ui/Tooltip";
import { accountSlotsFull, useAccountPlan } from "../lib/useAccountPlan";

type Health = "checking" | "valid" | "invalid" | "banned" | "error" | "unknown";

function compactCheckError(reason: string): string {
  if (/timed out/i.test(reason)) return "Timed out";
  if (/rate-limited|429/i.test(reason)) return "Rate limited";
  if (/could not connect|couldn't reach/i.test(reason)) return "Network error";
  if (/HTTP 403/i.test(reason)) return "HTTP 403";
  if (/HTTP 5\d\d/i.test(reason)) return "Roblox error";
  return reason;
}

function compactModerationReason(reason: string): string {
  const m = /^Account moderated \(([^)]+)\)(?: until (\d{4}-\d{2}-\d{2}))?/i.exec(reason);
  if (m) return m[2] ? `${m[1]} · until ${m[2]}` : m[1];
  if (/HTTP 403/i.test(reason)) return "HTTP 403";
  return reason;
}

/** One plain-language status for an account, e.g. "Ready", "Banned / Moderated", "Login expired", "Playing · Doors". */
function accountStatus(account: Account, isActive: boolean, activeGame: string | undefined, checking: boolean, health: Health, checkError: string | undefined, t: (k: string) => string) {
  if (isActive) return { color: "var(--green)", text: activeGame ? `${t("acc_status_playing")} · ${activeGame}` : t("acc_status_playing"), pulse: true, tip: "" };
  if (checking || health === "checking") return { color: "#FBBF24", text: t("acc_status_checking"), pulse: false, tip: "" };
  if (health === "error" || checkError) {
    const reason = checkError || "";
    const short = reason ? compactCheckError(reason) : "";
    return { color: "#FB923C", text: short ? `${t("acc_status_check_failed")} · ${short}` : t("acc_status_check_failed"), pulse: false, tip: reason };
  }
  if (health === "banned" || (account.cookie_status === "Banned" && health !== "valid")) {
    const reason = account.status_reason || "";
    const short = reason ? compactModerationReason(reason) : "";
    return { color: "var(--red)", text: short ? `${t("acc_status_banned")} · ${short}` : t("acc_status_banned"), pulse: false, tip: reason };
  }
  // A fresh successful check this session wins over an older saved "Expired".
  if (health === "invalid" || (account.cookie_status === "Expired" && health !== "valid")) {
    const reason = account.status_reason || "";
    return { color: "var(--red)", text: t("acc_status_expired"), pulse: false, tip: reason };
  }
  if (account.cookie_status === "Valid" || health === "valid") {
    const last = account.last_launched_at ? new Date(account.last_launched_at) : null;
    const lastText = last && !isNaN(last.getTime()) ? ` · ${t("acc_played")} ${timeAgo(last, t)}` : "";
    return { color: "var(--green)", text: t("acc_status_ready") + lastText, pulse: false, tip: "" };
  }
  return { color: "var(--t3)", text: t("acc_status_unknown"), pulse: false, tip: "" };
}

interface AccountRowHandlers {
  onRetryLaunch: (userId: number) => void;
  onToggleCheck: (userId: number) => void;
  onCheck: (userId: number) => void;
  onSelect: (userId: number) => void;
  onDoubleClick: (userId: number) => void;
  onContextMenu: (e: React.MouseEvent, account: Account) => void;
  onToggleFav: (userId: number) => void;
}

const AccountRow = memo(function AccountRow({ account, launchState, isActive, activeGame, isSelected, isChecked, showCheckbox, checking, health, checkError, handlersRef }: {
  account: Account; launchState?: LaunchFeedback; isActive: boolean; activeGame?: string;
  isSelected: boolean; isChecked: boolean; showCheckbox: boolean;
  checking: boolean; health: Health; checkError?: string;
  handlersRef: React.RefObject<AccountRowHandlers>;
}) {
  const [hov, setHov] = useState(false);
  const { t } = useLanguage();
  const status = accountStatus(account, isActive, activeGame, checking, health, checkError, t);
  const launchPhase = launchState?.phase;
  const checkboxVisible = showCheckbox || hov || isChecked;
  const uid = account.user_id;

  return (
    <div
      onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}
      onClick={() => handlersRef.current.onSelect(uid)}
      onDoubleClick={() => handlersRef.current.onDoubleClick(uid)}
      onContextMenu={e => handlersRef.current.onContextMenu(e, account)}
      title={status.tip ? `${status.tip}\n${t("acc_row_hint")}` : t("acc_row_hint")}
      className="acc-row"
      style={{
        position: "relative", display: "flex", alignItems: "center", gap: 10,
        margin: "2px 14px", padding: "8px 9px", borderRadius: 10, cursor: "pointer", userSelect: "none",
        background: isSelected ? "var(--surface-2)" : hov ? "var(--g05)" : "transparent",
        transition: "background .12s",
      }}
    >
      {/* Multi-launch checkbox (shown on hover, or always once anything is ticked) */}
      <div style={{ width: checkboxVisible ? 16 : 0, overflow: "hidden", flexShrink: 0, transition: "width .12s" }}>
        <Tooltip content={isChecked ? t("acc_untick") : t("acc_tick")} position="right">
          <div
            onClick={e => { e.stopPropagation(); handlersRef.current.onToggleCheck(uid); }}
            onDoubleClick={e => e.stopPropagation()}
            style={{
              width: 16, height: 16, borderRadius: 5,
              border: `1.5px solid ${isChecked ? "var(--accent)" : "var(--g15)"}`,
              background: isChecked ? "var(--accent)" : "transparent",
              display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer",
            }}>
            {isChecked && <CheckIcon size={10} color="var(--accent-text)" strokeWidth={3} />}
          </div>
        </Tooltip>
      </div>

      {/* Avatar with status dot */}
      <div className="acc-row-face" style={{ position: "relative", flexShrink: 0 }}>
        {account.avatar_url
          ? <img src={account.avatar_url} alt="" loading="lazy" decoding="async" style={{ width: 38, height: 38, borderRadius: "50%", objectFit: "cover", border: `2px solid ${isSelected ? "var(--g20)" : "transparent"}` }} />
          : <div style={{ width: 38, height: 38, borderRadius: "50%", background: "var(--surface-3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 800, color: "var(--t2)" }}>{account.username.slice(0, 2).toUpperCase()}</div>}
        <span style={{
          position: "absolute", bottom: 0, right: 0, width: 11, height: 11, borderRadius: "50%",
          background: status.color, border: "2px solid var(--bg)",
          animation: status.pulse ? "pulse-glow 2s ease-in-out infinite" : "none",
        }} />
      </div>

      {/* Name + status */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {account.display_name || account.username}
          </span>
          {account.group && (
            <span style={{ fontSize: 8.5, fontWeight: 800, padding: "1px 6px", borderRadius: 99, background: "var(--g05)", color: "var(--t3)", flexShrink: 0 }}>{account.group}</span>
          )}
        </div>
        {launchPhase ? (
          <AccountLaunchStatus account={account} state={launchState} running={isActive} onRetry={() => handlersRef.current.onRetryLaunch(uid)} />
        ) : (
          <div style={{ fontSize: 10.5, fontWeight: 600, color: status.color === "var(--t3)" ? "var(--t3)" : status.color, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {status.text}
          </div>
        )}
      </div>

      {/* Hover actions: re-check login, pin */}
      <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
        {(hov || checking) && (
          <Tooltip content={t("acc_recheck")} position="left">
            <button
              onClick={e => { e.stopPropagation(); handlersRef.current.onCheck(uid); }}
              onDoubleClick={e => e.stopPropagation()}
              disabled={checking}
              aria-label={t("acc_recheck")}
              style={{ width: 24, height: 24, borderRadius: 7, border: "none", background: "var(--g05)", color: "var(--t2)", cursor: checking ? "default" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
            >
              {checking ? <LoaderIcon size={11} style={{ animation: "spin 1s linear infinite" }} /> : <RefreshIcon size={11} />}
            </button>
          </Tooltip>
        )}
        {(hov || account.is_favorite) && (
          <Tooltip content={account.is_favorite ? t("acc_unpin") : t("acc_pin")} position="left">
            <button
              onClick={e => { e.stopPropagation(); handlersRef.current.onToggleFav(uid); }}
              onDoubleClick={e => e.stopPropagation()}
              aria-label={account.is_favorite ? t("acc_unpin") : t("acc_pin")}
              style={{ width: 24, height: 24, borderRadius: 7, border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
            >
              <PinIcon size={12} color={account.is_favorite ? "#FBBF24" : "var(--t3)"} fill={account.is_favorite ? "#FBBF24" : "none"} />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
  );
});

function SectionLabel({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "12px 23px 4px", fontSize: 9.5, fontWeight: 900, color: "var(--t3)", letterSpacing: "0.08em", textTransform: "uppercase" }}>
      {children}
      {count !== undefined && <span style={{ opacity: 0.6 }}>{count}</span>}
    </div>
  );
}

export const AccountSidebar: FC<{
  accounts: Account[];
  loading?: boolean;
  accSearch: string;
  setAccSearch: (v: string) => void;
  accGroups: string[];
  accGroup: string | null;
  setAccGroup: (v: string | null) => void;
  accFilter: "all" | "valid" | "favorites";
  setAccFilter: (v: "all" | "valid" | "favorites") => void;
  groupedAccounts: [string, Account[]][];
  activeUserIds: ReadonlySet<number>;
  /** Game name per running account, shown as "Playing · <game>". */
  activeGames?: ReadonlyMap<number, string>;
  launchFeedback: ReadonlyMap<number, LaunchFeedback>;
  onRetryLaunch: (userId: number) => void;
  selAccount: number | null;
  multiSelected: Set<number>;
  onToggleCheck: (userId: number) => void;
  /** Untick every account (multi-launch). */
  onClearChecked?: () => void;
  /** Tick every account currently shown. */
  onCheckAll?: (userIds: number[]) => void;
  /** Drag & drop reorder: move `srcId` to where `targetId` is (same section only). */
  onReorder?: (srcId: number, targetId: number) => void;
  checkingCookie: Record<number, boolean>;
  healthStatus: Record<number, Health>;
  checkErrors?: Record<number, string>;
  onCheckCookie: (userId: number) => void;
  onSelectAccount: (userId: number) => void;
  onQuickLaunchAccount: (userId: number) => void;
  onAccountContextMenu: (e: React.MouseEvent, a: Account) => void;
  onToggleFavorite: (userId: number) => void;
  setAddMenu: (fn: (v: boolean) => boolean) => void;
}> = ({
  accounts, loading, accSearch, setAccSearch, accGroups, accGroup, setAccGroup, accFilter, setAccFilter,
  groupedAccounts, activeUserIds, activeGames, launchFeedback, onRetryLaunch, selAccount, multiSelected, onToggleCheck,
  onClearChecked, onCheckAll, onReorder,
  checkingCookie, healthStatus, checkErrors, onCheckCookie, onSelectAccount, onQuickLaunchAccount,
  onAccountContextMenu, onToggleFavorite, setAddMenu,
}) => {
  const { t } = useLanguage();
  const accountPlan = useAccountPlan();
  const slots = accountSlotsFull(new Set(accounts.map(account => account.user_id)).size, accountPlan.limit, accountPlan.plan, t);
  const handlersRef = useRef<AccountRowHandlers>({
    onRetryLaunch,
    onToggleCheck,
    onCheck: onCheckCookie,
    onSelect: onSelectAccount,
    onDoubleClick: onQuickLaunchAccount,
    onContextMenu: onAccountContextMenu,
    onToggleFav: onToggleFavorite,
  });
  handlersRef.current = {
    onRetryLaunch,
    onToggleCheck,
    onCheck: onCheckCookie,
    onSelect: onSelectAccount,
    onDoubleClick: onQuickLaunchAccount,
    onContextMenu: onAccountContextMenu,
    onToggleFav: onToggleFavorite,
  };

  const openAddMenu = (e: React.MouseEvent) => { e.stopPropagation(); if (!slots.full) setAddMenu(v => !v); };
  const visible = groupedAccounts.flatMap(([, accs]) => accs);
  // Pinned accounts float to the top in their own section (only in the "All" view).
  const pinned = accFilter === "all" ? visible.filter(a => a.is_favorite) : [];
  const rest = accFilter === "all" ? visible.filter(a => !a.is_favorite) : visible;
  const anyChecked = multiSelected.size > 0;

  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);
  const endDrag = () => { setDragId(null); setOverId(null); };
  const indexOf = (id: number) => visible.findIndex(a => a.user_id === id);
  // Only reorder within the same section (Pinned or All accounts)
  const sameSection = (a: number, b: number) =>
    visible.find(x => x.user_id === a)?.is_favorite === visible.find(x => x.user_id === b)?.is_favorite;

  const renderRow = (a: Account) => {
    const canDrag = !!onReorder;
    const isTarget = dragId !== null && overId === a.user_id && dragId !== a.user_id && sameSection(dragId, a.user_id);
    const below = isTarget && indexOf(dragId!) < indexOf(a.user_id);
    return (
    <div
      key={a.user_id}
      draggable={canDrag}
      onDragStart={e => { setDragId(a.user_id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(a.user_id)); }}
      onDragOver={e => {
        if (dragId === null || !sameSection(dragId, a.user_id)) return;
        e.preventDefault(); e.dataTransfer.dropEffect = "move";
        if (overId !== a.user_id) setOverId(a.user_id);
      }}
      onDrop={e => {
        e.preventDefault();
        if (dragId !== null && dragId !== a.user_id && sameSection(dragId, a.user_id)) onReorder?.(dragId, a.user_id);
        endDrag();
      }}
      onDragEnd={endDrag}
      style={{ position: "relative", opacity: dragId === a.user_id ? 0.4 : 1, cursor: canDrag ? (dragId === a.user_id ? "grabbing" : "grab") : undefined }}
    >
      {isTarget && (
        <div style={{ position: "absolute", left: 14, right: 14, [below ? "bottom" : "top"]: -2, height: 3, borderRadius: 3, background: "var(--accent)", boxShadow: "0 0 8px var(--accent)", zIndex: 5, pointerEvents: "none" }} />
      )}
    <AccountRow account={a}
      isActive={activeUserIds.has(a.user_id)}
      activeGame={activeGames?.get(a.user_id)}
      launchState={launchFeedback.get(a.user_id)}
      isSelected={selAccount === a.user_id}
      isChecked={multiSelected.has(a.user_id)}
      showCheckbox={anyChecked}
      checking={!!checkingCookie[a.user_id]}
      health={healthStatus[a.user_id] ?? "unknown"}
      checkError={checkErrors?.[a.user_id]}
      handlersRef={handlersRef} />
    </div>
    );
  };

  return (
    <Fragment>
      {/* Header: same shape as the Settings section list */}
      <div style={{ padding: "12px 14px 6px", flexShrink: 0, display: "flex", flexDirection: "column", gap: 10 }}>
        <label className="settings-search" style={{ marginBottom: 0 }}>
          <SearchIcon size={13} />
          <input value={accSearch} onChange={e => setAccSearch(e.target.value)} placeholder={t("acc_search_placeholder")} aria-label={t("acc_search_placeholder")} />
          {accSearch && (
            <button onClick={() => setAccSearch("")} aria-label={t("ui_clear_search")}
              style={{ border: "none", background: "transparent", color: "var(--t3)", cursor: "pointer", display: "flex", padding: 0 }}>
              <XIcon size={11} />
            </button>
          )}
        </label>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
          <div className="segmented" style={{ minWidth: 0 }}>
            {(["all", "favorites", "valid"] as const).map(f => (
              <button key={f} onClick={() => setAccFilter(f)} title={f === "all" ? t("acc_filter_all") : f === "favorites" ? t("acc_filter_pinned") : t("acc_filter_ready")} className={accFilter === f ? "active" : undefined}
                style={{ flexShrink: f === "all" ? 0 : 1, minWidth: 0, paddingInline: 8, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {f === "all" ? t("acc_filter_all") : f === "favorites" ? t("acc_filter_pinned") : t("acc_filter_ready")}
              </button>
            ))}
          </div>
          <Tooltip content={slots.full ? slots.reason : t("add_account")} position="bottom">
            <button
              onClick={openAddMenu}
              disabled={slots.full}
              aria-label={slots.full ? slots.reason : t("add_account")}
              className="topbar-icon"
              style={{ cursor: slots.full ? "not-allowed" : "pointer", opacity: slots.full ? 0.45 : 1, flexShrink: 0 }}
            >
              <PlusIcon size={14} />
            </button>
          </Tooltip>
        </div>

        {accGroups.length > 0 && (
          <select
            value={accGroup ?? ""}
            onChange={e => setAccGroup(e.target.value || null)}
            aria-label={t("acc_group")}
            className="field"
            style={{ cursor: "pointer" }}
          >
            <option value="">{t("acc_group_all")}</option>
            {accGroups.map(g => <option key={g} value={g}>{g}</option>)}
          </select>
        )}
      </div>

      {/* Multi-launch selection bar */}
      {anyChecked && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", flexShrink: 0, background: "color-mix(in srgb, var(--accent) 10%, transparent)", borderBottom: "1px solid color-mix(in srgb, var(--accent) 20%, transparent)" }}>
          <span style={{ fontSize: 11, fontWeight: 800, color: "var(--accent)", flex: 1 }}>
            {multiSelected.size} {t("acc_ticked")}
          </span>
          {onCheckAll && (
            <button onClick={() => onCheckAll(visible.map(a => a.user_id))}
              style={{ border: "none", background: "transparent", color: "var(--t2)", fontSize: 10.5, fontWeight: 700, cursor: "pointer", padding: 0 }}>
              {t("acc_tick_all")}
            </button>
          )}
          {onClearChecked && (
            <button onClick={onClearChecked}
              style={{ border: "none", background: "transparent", color: "var(--t2)", fontSize: 10.5, fontWeight: 700, cursor: "pointer", padding: 0 }}>
              {t("acc_clear")}
            </button>
          )}
        </div>
      )}

      {/* List */}
      <div className="scroll" style={{ flex: 1, paddingBottom: 8 }}>
        {loading && accounts.length === 0 ? (
          <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
            {[1, 2, 3, 4, 5].map(i => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="skeleton" style={{ width: 38, height: 38, borderRadius: "50%", flexShrink: 0 }} />
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="skeleton" style={{ height: 11, width: "65%", borderRadius: 4 }} />
                  <div className="skeleton" style={{ height: 8, width: "40%", borderRadius: 4 }} />
                </div>
              </div>
            ))}
          </div>
        ) : accounts.length === 0 ? (
          <div style={{ padding: "28px 18px", textAlign: "center", color: "var(--t3)", fontSize: 11.5, lineHeight: 1.7 }}>
            {t("no_accounts_added")}
          </div>
        ) : visible.length === 0 ? (
          <div style={{ padding: "28px 18px", textAlign: "center", color: "var(--t3)", fontSize: 11.5, lineHeight: 1.7 }}>
            {t("acc_no_match")}
          </div>
        ) : (
          <>
            {pinned.length > 0 && (
              <>
                <SectionLabel count={pinned.length}><PinIcon size={9} color="#FBBF24" fill="#FBBF24" /> {t("acc_filter_pinned")}</SectionLabel>
                {pinned.map(renderRow)}
                {rest.length > 0 && <SectionLabel count={rest.length}>{t("acc_section_others")}</SectionLabel>}
              </>
            )}
            {rest.map(renderRow)}
          </>
        )}

        {accounts.length > 0 && (
          <div onClick={openAddMenu}
            title={slots.full ? slots.reason : undefined}
            aria-disabled={slots.full}
            style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 8px 0", padding: "8px", borderRadius: 11, cursor: slots.full ? "not-allowed" : "pointer", color: "var(--t3)", opacity: slots.full ? 0.5 : 1, fontSize: 11.5, fontWeight: 700, transition: "color .12s, background .12s" }}
            onMouseEnter={e => { if (slots.full) return; e.currentTarget.style.color = "var(--t1)"; e.currentTarget.style.background = "var(--g03)"; }}
            onMouseLeave={e => { e.currentTarget.style.color = "var(--t3)"; e.currentTarget.style.background = "transparent"; }}>
            <div style={{ width: 38, height: 38, borderRadius: "50%", border: "1.5px dashed var(--g12)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <PlusIcon size={14} />
            </div>
            <span>{slots.full ? t("slot_remove_hint") : t("add_account_compact")}</span>
          </div>
        )}
      </div>
    </Fragment>
  );
};

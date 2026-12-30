import { AccountSlotUsage } from "./AccountSlotUsage";
import { accountSlotsFull, useAccountPlan } from "../lib/useAccountPlan";
import { FC, RefObject, useEffect, useRef, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import {
  UserIcon,
  BarChartIcon,
  SettingsIcon,
  LoaderIcon,
  KeyIcon,
  CopyIcon,
  FileTextIcon,
  ChevronDownIcon,
  AlertTriangleIcon,
  ShieldCheckIcon,
} from "./Icons";
import { Account } from "../pages/Home";
import { AddAccountDisclosure } from "./AddAccountDisclosure";

export const HomeHeaderBar: FC<{
  search: React.ReactNode;
  accounts: Account[];
  validCookies: number;
  loginLoading: boolean;
  addMenu: boolean;
  setAddMenu: (v: boolean) => void;
  addMenuRef: RefObject<HTMLDivElement | null>;
  onManualLogin: () => void;
  onUserPassCombo: () => void;
  onClipboardCookie: () => void;
  onBulkCookies: () => void;
  onPlayStats: () => void;
  bulkChecking: boolean;
  cookieCheckError: boolean;
  onBulkCookieCheck: () => void;
  onUtilities: () => void;
}> = ({
  search, accounts, validCookies,
  loginLoading, addMenu, setAddMenu, addMenuRef,
  onManualLogin, onUserPassCombo, onClipboardCookie, onBulkCookies,
  onPlayStats, bulkChecking, cookieCheckError, onBulkCookieCheck, onUtilities,
}) => {
  const { t } = useLanguage();
  const accountPlan = useAccountPlan();
  const usedSlots = new Set(accounts.map(account => account.user_id)).size;
  const slots = accountSlotsFull(usedSlots, accountPlan.limit, accountPlan.plan, t);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const bannedCount = accounts.filter(a => a.cookie_status === "Banned").length;
  const expiredOrUnknownCount = accounts.length - validCookies - bannedCount;

  // Close the "More" menu when clicking anywhere else or pressing Escape.
  useEffect(() => {
    if (!moreOpen) return;
    const close = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMoreOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [moreOpen]);

  const loginNotice = bulkChecking ? (
    <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700, color: "var(--t2)", whiteSpace: "nowrap" }}>
      <LoaderIcon size={12} style={{ animation: "spin 1s linear infinite" }} /> {t("hdr_checking_logins")}
    </span>
  ) : (bannedCount > 0 || expiredOrUnknownCount > 0) ? (
    <button className="btn btn-ghost" onClick={onBulkCookieCheck} title={t("hdr_recheck_tip")}
      style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--red)", whiteSpace: "nowrap" }}>
      <AlertTriangleIcon size={12} />
      {bannedCount > 0 && (
        <span>{bannedCount} {t("accp_banned")}</span>
      )}
      {bannedCount > 0 && expiredOrUnknownCount > 0 && <span style={{ opacity: 0.6 }}>·</span>}
      {expiredOrUnknownCount > 0 && (
        <span>{expiredOrUnknownCount} {expiredOrUnknownCount === 1 ? t("hdr_login_expired_one") : t("hdr_login_expired_many")}</span>
      )}
      {cookieCheckError && <span style={{ opacity: 0.8 }}>· {t("hdr_still")}</span>}
    </button>
  ) : null;

  return (
    <div className="home-header" style={{ display: "flex", alignItems: "center", padding: "0 22px", height: 68, flexShrink: 0, gap: 12, position: "relative", zIndex: 30 }}>
      {search}
      <div style={{ flex: 1 }} />
      {loginNotice}

      {/* Actions */}
      <div style={{ display: "flex", gap: 8, flexShrink: 0, alignItems: "center" }}>
        {loginLoading && (
          <span style={{ fontSize: 10.5, color: "var(--t2)", display: "flex", alignItems: "center", gap: 5 }}>
            <LoaderIcon size={10} style={{ animation: "spin 1s linear infinite" }} /> {t("login_open")}
          </span>
        )}

        <div ref={moreRef} style={{ position: "relative" }}>
          <button
            onClick={e => { e.stopPropagation(); setMoreOpen(v => !v); }}
            className="btn btn-ghost glow-btn"
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            style={{ height: 32, padding: "0 12px", borderRadius: 9, fontSize: 11.5, fontWeight: 800, display: "flex", alignItems: "center", gap: 6, background: moreOpen ? "var(--g06)" : undefined }}
          >
            {t("home_more")} <ChevronDownIcon size={12} style={{ transform: moreOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
          </button>
          {moreOpen && (
            <div
              role="menu"
              onClick={e => e.stopPropagation()}
              style={{
                position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 40, width: 240,
                background: "var(--modal-bg)", backdropFilter: "blur(16px)", border: "1px solid var(--modal-border)",
                borderRadius: 12, padding: 4, boxShadow: "0 12px 36px rgba(0,0,0,.4)",
              }}
            >
              {[
                { icon: <BarChartIcon size={14} />, label: t("play_stats"), sub: t("hdr_play_stats_sub"), onClick: onPlayStats },
                { icon: <ShieldCheckIcon size={14} />, label: t("check_cookies"), sub: t("hdr_check_sub"), onClick: onBulkCookieCheck },
                { icon: <SettingsIcon size={14} />, label: t("utilities"), sub: t("hdr_utilities_sub"), onClick: onUtilities },
              ].map(item => (
                <button
                  key={item.label}
                  role="menuitem"
                  onClick={() => { setMoreOpen(false); item.onClick(); }}
                  style={{
                    width: "100%", display: "flex", alignItems: "center", gap: 11, padding: "9px 10px",
                    borderRadius: 8, border: "none", background: "transparent", cursor: "pointer", textAlign: "start",
                  }}
                  onMouseEnter={e => (e.currentTarget.style.background = "var(--g05)")}
                  onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
                >
                  <span style={{ display: "flex", color: "var(--t2)", flexShrink: 0 }}>{item.icon}</span>
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 12, fontWeight: 800, color: "var(--t1)" }}>{item.label}</span>
                    <span style={{ display: "block", fontSize: 10, color: "var(--t3)", marginTop: 1 }}>{item.sub}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Primary action */}
        <div ref={addMenuRef} style={{ position: "relative" }}>
          <AddAccountDisclosure
            open={addMenu}
            onOpenChange={setAddMenu}
            label={t("add_account")}
            title={t("add_account")}
            actions={[
              { icon: <KeyIcon size={20} />, label: t("manual_login_title"), sub: t("manual_login_sub"), onClick: onManualLogin },
              { icon: <UserIcon size={20} />, label: t("user_pass_combo"), sub: t("user_pass_sub"), onClick: onUserPassCombo },
              { icon: <CopyIcon size={20} />, label: t("clipboard_cookie"), sub: t("cookie_sub"), onClick: onClipboardCookie },
              { icon: <FileTextIcon size={20} />, label: t("bulk_cookies"), sub: t("cookies_file_sub"), onClick: onBulkCookies },
            ]}
            disabled={slots.full}
            disabledReason={slots.reason}
          />
          <div style={{ position: "absolute", top: "100%", right: 0, whiteSpace: "nowrap" }}>
            <AccountSlotUsage used={usedSlots} {...accountPlan} compact />
          </div>
        </div>
      </div>
    </div>
  );
};

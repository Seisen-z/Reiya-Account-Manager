import { useNavigate } from "react-router-dom";
import { useLanguage } from "../context/LanguageContext";
import type { LaunchFix } from "../lib/launchErrors";
import { useLoginQueue, useRelogin } from "../lib/relogin";

/** The one-click fix next to a launch error. */
export function LaunchFixButton({ fix, accounts, onRetry, onDone, style }: {
  fix: LaunchFix | null;
  accounts: { user_id: number; username: string }[];
  onRetry?: () => void;
  /** Called when the problem was dealt with, so the error can go away. */
  onDone?: () => void;
  style?: React.CSSProperties;
}) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const relogin = useRelogin();
  const busy = useLoginQueue() !== null;
  if (!fix || (fix === "retry" && !onRetry) || (fix === "login" && accounts.length === 0)) return null;
  const run = async () => {
    if (fix === "bootstrapper") navigate("/bootstrapper");
    else if (fix === "retry") onRetry?.();
    else if (await relogin(accounts) === accounts.length) onDone?.();
  };
  const label = fix === "bootstrapper" ? t("launch_fix_install") : fix === "retry" ? t("launch_fix_retry")
    : accounts.length > 1 ? t("relogin_all").replace("{n}", String(accounts.length)) : t("accp_relogin");
  return (
    <button type="button" className="btn btn-ghost" disabled={busy && fix === "login"} style={{ padding: "3px 10px", fontSize: 11, flexShrink: 0, ...style }}
      onClick={e => { e.stopPropagation(); void run(); }} onDoubleClick={e => e.stopPropagation()}>
      {label}
    </button>
  );
}

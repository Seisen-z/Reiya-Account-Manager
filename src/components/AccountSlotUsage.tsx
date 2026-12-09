import { Link } from "react-router-dom";
import { useLanguage } from "../context/LanguageContext";
import { PLANS, type PlanId } from "../lib/useAccountPlan";

/**
 * "4 of 20 accounts · Free" under the Add account button. When the plan is full it also says to
 * remove an account, plus an upgrade link unless the plan is already Business.
 */
export function AccountSlotUsage({ used, limit, premium, plan, compact = false }: {
  used: number; limit: number | null; premium: boolean | null; plan?: PlanId | null;
  /** One line only (for tight headers); the "remove one" hint is then left to the button's tooltip. */
  compact?: boolean;
}) {
  const { t } = useLanguage();
  if (limit === null) return null;
  const known: PlanId | null = plan ?? (premium === false ? "free" : null);
  const full = used >= limit;
  const upgrade = full && known !== "business"
    ? <Link to="/premium" style={{ color: "var(--accent)", textDecoration: "underline" }}>Upgrade</Link>
    : null;
  return (
    <div style={{ fontSize: 10, fontWeight: 600, color: full ? "#FB923C" : "var(--t2)", marginTop: 3, textAlign: "right" }}>
      {Number.isFinite(limit) ? `${used} of ${limit} accounts` : `${used} accounts · Unlimited`}{known ? ` · ${PLANS[known].name}` : ""}
      {compact && upgrade && <> · {upgrade}</>}
      {full && !compact && (
        <div style={{ fontWeight: 500, color: "var(--t3)", marginTop: 1 }}>
          {t("slot_remove_hint")}
          {upgrade && <> · {upgrade}</>}
        </div>
      )}
    </div>
  );
}

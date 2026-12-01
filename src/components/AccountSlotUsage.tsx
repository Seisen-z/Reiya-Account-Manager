import { Link } from "react-router-dom";
import { PLANS, type PlanId } from "../lib/useAccountPlan";

/** "4 of 10 accounts · Free" under the Add account button, with an upgrade link when full. */
export function AccountSlotUsage({ used, limit, premium, plan }: { used: number; limit: number | null; premium: boolean | null; plan?: PlanId | null }) {
  if (limit === null) return null;
  const known: PlanId | null = plan ?? (premium === false ? "free" : null);
  const full = used >= limit;
  return (
    <div style={{ fontSize: 10, fontWeight: 600, color: full ? "#FB923C" : "var(--t2)", marginTop: 3 }}>
      {used} of {limit} accounts{known ? ` · ${PLANS[known].name}` : ""}
      {full && known !== "business" && (
        <> <Link to="/premium" style={{ color: "var(--accent)", textDecoration: "underline" }}>Upgrade</Link></>
      )}
    </div>
  );
}

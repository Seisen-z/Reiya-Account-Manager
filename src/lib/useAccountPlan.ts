import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export type PlanId = "free" | "pro" | "business";

/** Text (or its translation key) for an account count; `Infinity` is unlimited. */
export const formatAccountCount = (n: number) => Number.isFinite(n) ? String(n) : "ui_unlimited";

/** Plan details shown in the app. The backend enforces the account limits. */
export const PLANS: Record<PlanId, { name: string; accounts: number; cloud: boolean; price: string | null }> = {
  free:     { name: "Free",     accounts: 20, cloud: false, price: null },
  pro:      { name: "Pro",      accounts: 50, cloud: false, price: "€4.99" },
  business: { name: "Business", accounts: Infinity, cloud: true,  price: "€9.99" },
};

/**
 * Whether the plan has no free account slots left, and the tooltip that explains it.
 * `t` is the translator; the message suggests upgrading unless the plan is already Business.
 */
export function accountSlotsFull(
  used: number, limit: number | null, plan: PlanId | null | undefined, t: (key: string) => string,
): { full: boolean; reason: string } {
  const full = limit !== null && used >= limit;
  const reason = full
    ? t(plan === "business" ? "slot_full_tip_max" : "slot_full_tip").replace("{used}", String(used)).replace("{limit}", String(limit))
    : "";
  return { full, reason };
}

export function useFreeAccountLimit() {
  const [limit, setLimit] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    invoke<number>("get_free_account_limit").then(value => {
      if (current && Number.isSafeInteger(value) && value > 0) setLimit(value);
    }).catch(() => {});
    return () => { current = false; };
  }, []);
  return limit;
}

/**
 * The user's plan and how many accounts it allows.
 * `premium`/`plan` are null while unknown (not checked yet, or offline).
 */
export function useAccountPlan() {
  const freeLimit = useFreeAccountLimit();
  // `tauri dev` skips plan limits (the backend does the same). Never true in a release build.
  const devUnlimited = import.meta.env.DEV && import.meta.env.VITE_REIYA_DEV_QUOTAS !== "1";
  const [premium, setPremium] = useState<boolean | null>(null);
  const [plan, setPlan] = useState<PlanId | null>(null);
  const [planLimit, setPlanLimit] = useState<number | null>(null);

  useEffect(() => {
    let current = true;
    let pending = false;
    const check = async () => {
      if (pending) return;
      pending = true;
      try {
        const status = await invoke<{ premium: boolean; plan?: string; account_limit?: number }>("premium_status");
        if (!current) return;
        setPremium(status.premium);
        const p: PlanId = status.plan === "pro" || status.plan === "business" ? status.plan : status.premium ? "business" : "free";
        setPlan(p);
        setPlanLimit(Number.isSafeInteger(status.account_limit) && (status.account_limit ?? 0) > 0 ? status.account_limit! : PLANS[p].accounts);
      } catch {
        if (current) { setPremium(null); setPlan(null); setPlanLimit(null); }
      } finally {
        pending = false;
      }
    };
    const refresh = () => { void check(); };
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  // `limit` is the account limit that applies right now (the Free limit until the plan is known).
  if (devUnlimited) return { limit: Infinity, premium: true, plan: "business" as PlanId };
  return { limit: planLimit ?? freeLimit, premium, plan };
}

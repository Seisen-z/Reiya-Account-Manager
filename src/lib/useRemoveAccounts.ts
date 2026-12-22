import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useToast } from "../components/Toast";
import { useLanguage } from "../context/LanguageContext";
import { forgetAccountLaunch } from "./useAccountLauncher";

/** Removes accounts and shows "Undo" for a few seconds. Resolves to the IDs that were removed. */
export function useRemoveAccounts() {
  const toast = useToast();
  const { t } = useLanguage();
  return useCallback(async (accounts: { user_id: number; username: string }[]): Promise<number[]> => {
    const removed: number[] = [];
    let error = "";
    for (const { user_id: userId } of accounts) {
      try {
        await invoke("remove_account", { userId });
        forgetAccountLaunch(userId);
        removed.push(userId);
      } catch (e) { error ||= String(e); }
    }
    if (error) toast.error(error);
    if (removed.length > 0) {
      const text = removed.length === 1
        ? t("account_removed").replace("{name}", `@${accounts.find(a => a.user_id === removed[0])!.username}`)
        : t("accounts_removed").replace("{n}", String(removed.length));
      // The accounts-updated event brings the restored accounts back on every page.
      toast.info(text, {
        label: t("undo"),
        onClick: () => { invoke("undo_remove_accounts", { userIds: removed }).catch(e => toast.error(String(e))); },
      });
    }
    return removed;
  }, [toast, t]);
}

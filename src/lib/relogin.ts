import { useCallback, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { useToast } from "../components/Toast";
import { useLanguage } from "../context/LanguageContext";

export interface LoginResult {
  cookie: string | null;
  window_label: string;
  target_username: string | null;
  error: string | null;
}

/** Opens Roblox's own login page in a window and waits until it is finished or closed. */
export async function openLoginWindow(username?: string, password?: string): Promise<LoginResult> {
  const windowLabel = `login-${Math.floor(Math.random() * 1000000000)}`;
  let finish!: (result: LoginResult) => void;
  const result = new Promise<LoginResult>(resolve => { finish = resolve; });
  const unlisten = await listen<LoginResult>("login-cookie-result", e => {
    if (e.payload.window_label === windowLabel) finish(e.payload);
  });
  try {
    await invoke("open_login_window", { windowLabel, username: username || null, password: password || null });
    return await result;
  } catch (e) {
    return { cookie: null, window_label: windowLabel, target_username: username ?? null, error: String(e) };
  } finally {
    unlisten();
  }
}

type Who = { user_id: number; username: string };
interface Queue { username: string; index: number; total: number; stopping: boolean }

let queue: Queue | null = null;
const listeners = new Set<() => void>();
const publish = (next: Queue | null) => { queue = next; listeners.forEach(l => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The logins being fixed right now, or null. */
export const useLoginQueue = () => useSyncExternalStore(subscribe, () => queue);
export const stopLoginQueue = () => { if (queue) publish({ ...queue, stopping: true }); };

/**
 * Logs accounts in again, one login window after another. Closing a window skips that account.
 * Resolves to how many logins work again.
 */
export function useRelogin() {
  const toast = useToast();
  const { t } = useLanguage();
  return useCallback(async (accounts: Who[]): Promise<number> => {
    if (queue || accounts.length === 0) return 0;
    let fixed = 0;
    let lastError = "";
    try {
      for (const [index, account] of accounts.entries()) {
        if ((queue as Queue | null)?.stopping) break;
        publish({ username: account.username, index, total: accounts.length, stopping: false });
        const result = await openLoginWindow(account.username);
        if (!result.cookie) { lastError = result.error ?? ""; continue; }
        try {
          const saved = await invoke<Who>("add_account", { cookie: result.cookie });
          await emit("accounts-updated");
          if (saved.user_id === account.user_id) fixed++;
          else toast.warning(t("relogin_other").replace("{other}", `@${saved.username}`).replace("{name}", `@${account.username}`));
        } catch (e) { lastError = String(e); }
      }
    } finally { publish(null); }
    if (accounts.length > 1) {
      const text = t("relogin_done").replace("{n}", String(fixed)).replace("{total}", String(accounts.length));
      if (fixed === accounts.length) toast.success(text); else toast.warning(text);
    } else if (fixed) toast.success(t("relogin_ok").replace("{name}", `@${accounts[0].username}`));
    else if (lastError) toast.warning(/closed before/i.test(lastError) ? t("relogin_closed") : lastError);
    return fixed;
  }, [toast, t]);
}

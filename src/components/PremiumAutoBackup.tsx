import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cloudPreferenceSnapshot } from "../lib/cloudRestorePreferences";

/** Automatic cloud backup every 30 minutes (Business plan only) while Reiya is open. */
export default function PremiumAutoBackup() {
  useEffect(() => {
    let running = false;
    const timer = setInterval(async () => {
      if (running || localStorage.getItem("reiya_premium_auto_backup") !== "true") return;
      running = true;
      try {
        const status = await invoke<{ premium: boolean; plan?: string }>("premium_status");
        // Cloud backup is part of Business; Pro and Free skip it.
        if (!status.premium || status.plan === "pro") return;
        await invoke("premium_backup", { preferences: cloudPreferenceSnapshot() });
        localStorage.setItem("reiya_premium_last_auto_backup", new Date().toISOString());
      } catch {
        /* Keep local data and retry on the next interval, never overwrite local state. */
      } finally {
        running = false;
      }
    }, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  return null;
}

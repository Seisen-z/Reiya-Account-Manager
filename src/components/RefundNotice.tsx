import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useConfirm } from "./ConfirmDialog";
import { useLanguage } from "../context/LanguageContext";

/** Asks once a minute whether the Premium purchase was refunded, and says once what changed. */
export function RefundNotice() {
  const confirm = useConfirm();
  const { t } = useLanguage();

  useEffect(() => {
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        const refund = await invoke<{ refunded: boolean; removed: number; limit: number }>("premium_refund_check");
        if (refund.refunded) {
          await confirm({
            title: t("refund_title"),
            message: t(refund.removed > 0 ? "refund_removed" : "refund_kept")
              .replace(/\{limit\}/g, String(refund.limit)).replace("{n}", String(refund.removed)),
            notice: true,
          });
          await invoke("premium_refund_ack");
        }
      } catch (e) {
        console.error("Refund check failed, trying again in a minute:", e);
      } finally {
        running = false;
      }
    };
    void check();
    const timer = setInterval(check, 60000);
    return () => clearInterval(timer);
  }, [confirm, t]);

  return null;
}

import { useLanguage } from "../context/LanguageContext";
import { stopLoginQueue, useLoginQueue } from "../lib/relogin";
import { LoaderIcon } from "./Icons";

/** Progress while several logins are fixed one after another. */
export function LoginQueueBar() {
  const { t } = useLanguage();
  const queue = useLoginQueue();
  if (!queue || queue.total < 2) return null;
  return (
    <div role="status" className="login-queue">
      <LoaderIcon size={14} style={{ animation: "spin 1s linear infinite", flexShrink: 0 }} />
      <div style={{ minWidth: 0 }}>
        <div className="row-title">
          {t("relogin_progress").replace("{n}", String(queue.index + 1)).replace("{total}", String(queue.total)).replace("{name}", `@${queue.username}`)}
        </div>
        <div className="row-desc" style={{ marginTop: 2 }}>{t("relogin_hint")}</div>
      </div>
      <button className="btn btn-ghost" disabled={queue.stopping} onClick={stopLoginQueue}>{t("relogin_stop")}</button>
    </div>
  );
}

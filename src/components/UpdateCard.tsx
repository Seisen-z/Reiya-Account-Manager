import { motion, AnimatePresence } from "motion/react";
import { useUpdate } from "../context/UpdateContext";
import { useLanguage } from "../context/LanguageContext";

const GREEN = "#22C55E";
const BLUE = "#60A5FA";
const RED = "#F87171";

function fmtMB(bytes: number) {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** Sidebar card: background download with live progress, then "Restart Reiya" to install. */
export function UpdateCard() {
  const { t } = useLanguage();
  const { status, targetVersion, progress, error, startDownload, restartToUpdate } = useUpdate();

  const visible = status !== "idle";
  const accent = status === "ready" || status === "installing" ? GREEN : status === "error" ? RED : BLUE;
  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 8, height: 0 }}
          animate={{ opacity: 1, y: 0, height: "auto" }}
          exit={{ opacity: 0, y: 8, height: 0 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          style={{ overflow: "hidden" }}
        >
          <div
            role="status"
            aria-live="polite"
            style={{
              marginBottom: 10, padding: "11px 12px", borderRadius: 11,
              background: `${accent}12`, border: `1px solid ${accent}45`,
            }}
          >
            {/* Title */}
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: accent, flexShrink: 0, animation: status === "downloading" ? "pulse 1.6s ease-in-out infinite" : "none" }} />
              <span style={{ fontSize: 11.5, fontWeight: 900, color: "var(--t1)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {status === "ready" ? t("updc_ready").replace("{v}", targetVersion)
                  : status === "installing" ? t("updc_installing")
                  : status === "error" ? t("updc_failed")
                  : t("updc_available").replace("{v}", targetVersion)}
              </span>
              {status === "downloading" && (
                <span style={{ fontSize: 11, fontWeight: 900, color: accent, fontVariantNumeric: "tabular-nums" }}>{pct}%</span>
              )}
            </div>

            {/* Body */}
            {(status === "downloading" || status === "available") && (
              <>
                <div style={{ height: 6, borderRadius: 99, background: "var(--g06)", overflow: "hidden", marginTop: 9 }}>
                  <motion.div
                    initial={false}
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                    style={{ height: "100%", borderRadius: 99, background: accent, boxShadow: `0 0 8px ${accent}88` }}
                  />
                </div>
                <div style={{ fontSize: 9.5, color: "var(--t3)", marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                  {progress.total > 0
                    ? `${fmtMB(progress.downloaded)} / ${fmtMB(progress.total)} · ${t("updc_keep_using")}`
                    : t("updc_starting")}
                </div>
              </>
            )}

            {status === "ready" && (
              <>
                <div style={{ fontSize: 10, color: "var(--t2)", marginTop: 5, lineHeight: 1.45 }}>{t("updc_ready_body")}</div>
                <button
                  onClick={restartToUpdate}
                  style={{
                    width: "100%", marginTop: 9, height: 30, borderRadius: 8, border: "none",
                    background: GREEN, color: "#07080a", fontSize: 11.5, fontWeight: 900, cursor: "pointer",
                    display: "flex", alignItems: "center", justifyContent: "center", gap: 6, fontFamily: "inherit",
                    boxShadow: `0 4px 14px ${GREEN}40`,
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12a9 9 0 1 1-3-6.7" /><polyline points="21 3 21 9 15 9" />
                  </svg>
                  {t("updc_restart")}
                </button>
              </>
            )}

            {status === "installing" && (
              <div style={{ fontSize: 10, color: "var(--t2)", marginTop: 5 }}>{t("updc_installing_body")}</div>
            )}

            {status === "error" && (
              <>
                <div title={error} style={{ fontSize: 10, color: "var(--t2)", marginTop: 5, lineHeight: 1.45, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                  {error || t("updc_failed_body")}
                </div>
                <button
                  onClick={startDownload}
                  style={{
                    width: "100%", marginTop: 9, height: 28, borderRadius: 8, fontFamily: "inherit",
                    border: `1px solid ${RED}55`, background: `${RED}18`, color: RED,
                    fontSize: 11, fontWeight: 900, cursor: "pointer",
                  }}
                >
                  {t("upd_try_again")}
                </button>
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

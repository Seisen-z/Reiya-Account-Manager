import { motion, AnimatePresence } from "motion/react";
import { useUpdate } from "../context/UpdateContext";
import { useLanguage } from "../context/LanguageContext";

const GREEN = "#34D399";
const BLOCK_COLS = 20;

/** A fixed shuffle so the blocks light up in a scattered order, like the Reiya update window. */
const BLOCK_ORDER = (() => {
  let seed = 7;
  const order = Array.from({ length: BLOCK_COLS * 2 }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
})();
const BLUE = "var(--accent)";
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
  const lit = new Set(BLOCK_ORDER.slice(0, Math.round((pct / 100) * BLOCK_ORDER.length)));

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
              background: `color-mix(in srgb, ${accent} 7%, transparent)`, border: `1px solid color-mix(in srgb, ${accent} 26%, transparent)`,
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
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${BLOCK_COLS}, 1fr)`, gap: 2, marginTop: 9 }}>
                  {Array.from({ length: BLOCK_COLS * 2 }, (_, i) => (
                    <i
                      key={i}
                      style={{
                        aspectRatio: "1", borderRadius: 2, display: "block",
                        background: lit.has(i) ? accent : "var(--surface-3)",
                        transition: "background-color .35s ease",
                      }}
                    />
                  ))}
                </div>
                <div style={{ fontSize: 9.5, color: "var(--t3)", marginTop: 6, fontVariantNumeric: "tabular-nums", fontFamily: '"Cascadia Mono", Consolas, monospace' }}>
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
                    boxShadow: "0 4px 14px rgba(52,211,153,.25)",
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

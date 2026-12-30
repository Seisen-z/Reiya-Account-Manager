import { useEffect, useState } from "react";
import { LuArrowDownToLine, LuCheck, LuCloudDownload, LuLoaderCircle, LuTriangleAlert, LuX } from "react-icons/lu";
import { useLanguage } from "../context/LanguageContext";
import { useUpdate } from "../context/UpdateContext";

/** In-app update dialog. Downloads and verifies the new version right inside Reiya while
 *  the app stays active; hiding the modal lets the download continue in the background. */

const btnPrimary = {
  height: 34, padding: "0 16px", borderRadius: 9, border: 0,
  background: "var(--accent)", color: "var(--accent-text, #0a0a0a)",
  fontWeight: 700, fontSize: 12.5, cursor: "pointer",
} as const;

const btnGhost = {
  height: 34, padding: "0 14px", borderRadius: 9,
  border: "1px solid var(--border)", background: "transparent",
  color: "var(--t2)", fontWeight: 600, fontSize: 12.5, cursor: "pointer",
} as const;

function formatMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb < 100 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
}

function parseInlineNotes(notes: string | undefined): string[] {
  const raw = (notes || "").trim();
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*(?:[-*•]+|\d+[.)、])\s*/, "").trim())
    .filter(line => line.length > 0 && !line.startsWith("#"));
}

export function UpdateWatcher() {
  const { t } = useLanguage();
  const {
    updateInfo, currentVersion, status, targetVersion, progress, error,
    modalOpen, closeModal, startDownload, stopDownload, installNow,
  } = useUpdate();
  const [fallbackNotes, setFallbackNotes] = useState<string[]>([]);

  useEffect(() => {
    const inline = parseInlineNotes(updateInfo?.notes);
    if (!modalOpen || !targetVersion || inline.length > 0) {
      setFallbackNotes([]);
      return;
    }
    let active = true;
    import("../data/changelog").then(({ CHANGELOG }) => {
      if (!active) return;
      const entry = CHANGELOG.find(c => c.version === targetVersion);
      setFallbackNotes(entry ? entry.changes.map(c => c.text) : []);
    }).catch(() => {});
    return () => { active = false; };
  }, [modalOpen, targetVersion, updateInfo?.notes]);

  useEffect(() => {
    if (!modalOpen || status === "installing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [modalOpen, status, closeModal]);

  if (!modalOpen || !targetVersion || status === "idle") return null;

  const isDownloading = status === "downloading";
  const isVerifying = status === "verifying";
  const isReady = status === "ready";
  const isInstalling = status === "installing";
  const isError = status === "error";
  const percent = isVerifying || isReady || isInstalling ? 100 : Math.max(0, Math.min(100, progress.percent));
  const inlineNotes = parseInlineNotes(updateInfo?.notes);
  const notes = inlineNotes.length > 0 ? inlineNotes : fallbackNotes;

  const badgeTone = isReady
    ? { bg: "rgba(52, 211, 153, 0.14)", color: "#34d399" }
    : isError
      ? { bg: "rgba(248, 113, 113, 0.14)", color: "#f87171" }
      : { bg: "rgba(251, 146, 60, 0.14)", color: "#fb923c" };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("upd_new_version")}
      onMouseDown={e => { if (e.target === e.currentTarget && !isInstalling) closeModal(); }}
      style={{
        position: "fixed", inset: 0, zIndex: 9500,
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: 16,
        background: "rgba(0, 0, 0, 0.52)",
        backdropFilter: "blur(3px)",
      }}
    >
      <div style={{
        width: 460, maxWidth: "100%",
        background: "var(--surface, #141519)",
        border: "1px solid var(--border, #242630)",
        borderRadius: 16,
        boxShadow: "0 24px 64px rgba(0, 0, 0, 0.55)",
        padding: "22px 22px 20px",
        display: "flex", flexDirection: "column", gap: 16,
        animation: "toastSlideIn .18s ease-out",
      }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 13 }}>
          <div style={{
            width: 44, height: 44, borderRadius: 12, flexShrink: 0,
            background: badgeTone.bg, color: badgeTone.color,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            {isReady ? <LuCheck size={22} /> : isError ? <LuTriangleAlert size={22} /> : <LuCloudDownload size={22} />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 800, color: "var(--t1)", lineHeight: 1.25 }}>
              {t("upd_new_version")}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--t3)", marginTop: 3 }}>
              Version {targetVersion}
              {currentVersion ? ` · v${currentVersion} → v${targetVersion}` : ""}
            </div>
          </div>
          {!isInstalling && (
            <button
              onClick={closeModal}
              aria-label={t("close_btn")}
              title={isDownloading ? t("updc_keep_using") : t("close_btn")}
              style={{
                width: 30, height: 30, borderRadius: 8, border: 0,
                background: "transparent", color: "var(--t3)", cursor: "pointer",
                display: "flex", alignItems: "center", justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <LuX size={16} />
            </button>
          )}
        </div>

        {/* What's new */}
        <div style={{
          background: "var(--surface2, rgba(255,255,255,0.03))",
          border: "1px solid var(--border, #242630)",
          borderRadius: 12,
          padding: "13px 15px",
          maxHeight: 168,
          overflowY: "auto",
        }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--t1)", marginBottom: 7 }}>
            {t("upd_whats_new")}
          </div>
          {notes.length > 0 ? (
            <ol style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--t2)", lineHeight: 1.45 }}>
              {notes.map((line, i) => <li key={i}>{line}</li>)}
            </ol>
          ) : (
            <div style={{ fontSize: 12.5, color: "var(--t2)", lineHeight: 1.45 }}>
              {t("ui_reiya_is_available").replace("{1}", targetVersion)}
            </div>
          )}
        </div>

        {/* Live download / verifying / ready / error panel */}
        {(isDownloading || isVerifying) && (
          <div style={{
            background: "rgba(251, 146, 60, 0.08)",
            border: "1px solid rgba(251, 146, 60, 0.24)",
            borderRadius: 12,
            padding: "13px 15px",
            display: "flex", alignItems: "center", gap: 13,
          }}>
            <div style={{
              width: 36, height: 36, borderRadius: "50%", flexShrink: 0,
              background: "rgba(251, 146, 60, 0.16)", color: "#fb923c",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              {isVerifying
                ? <LuLoaderCircle size={18} style={{ animation: "spin 1s linear infinite" }} />
                : <LuArrowDownToLine size={18} />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "var(--t1)" }}>
                  {isVerifying ? t("upd_verifying") : t("upd_downloading")}
                </span>
                <span style={{ fontSize: 13, fontWeight: 800, color: "#fb923c", fontVariantNumeric: "tabular-nums" }}>
                  {Math.floor(percent)}%
                </span>
              </div>
              <div style={{
                height: 6, borderRadius: 99, marginTop: 8, overflow: "hidden",
                background: "rgba(251, 146, 60, 0.18)",
              }}>
                <div style={{
                  height: "100%", borderRadius: 99,
                  width: `${percent}%`,
                  background: "#fb923c",
                  transition: "width .2s ease",
                }} />
              </div>
              <div style={{
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
                marginTop: 7, fontSize: 11.5, color: "var(--t3)", fontVariantNumeric: "tabular-nums",
              }}>
                <span>
                  {progress.total > 0
                    ? t("upd_downloaded_of").replace("{1}", formatMb(progress.downloaded)).replace("{2}", formatMb(progress.total))
                    : t("updc_starting")}
                  {isDownloading && progress.speed > 0 ? ` · ${formatMb(progress.speed)}/s` : ""}
                </span>
                <span style={{ opacity: 0.85 }}>{t("updc_keep_using")}</span>
              </div>
            </div>
          </div>
        )}

        {isReady && (
          <div style={{
            background: "rgba(52, 211, 153, 0.09)",
            border: "1px solid rgba(52, 211, 153, 0.26)",
            borderRadius: 12,
            padding: "13px 15px",
            display: "flex", alignItems: "center", gap: 12,
          }}>
            <div style={{
              width: 34, height: 34, borderRadius: "50%", flexShrink: 0,
              background: "rgba(52, 211, 153, 0.16)", color: "#34d399",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              <LuCheck size={17} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--t1)" }}>
                {t("updc_ready").replace("{v}", targetVersion)}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--t3)", marginTop: 2 }}>
                {t("updc_ready_body")}
              </div>
            </div>
          </div>
        )}

        {isInstalling && (
          <div style={{
            background: "rgba(251, 146, 60, 0.08)",
            border: "1px solid rgba(251, 146, 60, 0.24)",
            borderRadius: 12,
            padding: "13px 15px",
            display: "flex", alignItems: "center", gap: 12,
          }}>
            <LuLoaderCircle size={18} color="#fb923c" style={{ flexShrink: 0, animation: "spin 1s linear infinite" }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--t1)" }}>{t("updc_installing")}</div>
              <div style={{ fontSize: 11.5, color: "var(--t3)", marginTop: 2 }}>{t("updc_installing_body")}</div>
            </div>
          </div>
        )}

        {isError && (
          <div style={{
            background: "rgba(248, 113, 113, 0.09)",
            border: "1px solid rgba(248, 113, 113, 0.26)",
            borderRadius: 12,
            padding: "12px 14px",
            fontSize: 12, color: "#f87171", lineHeight: 1.45,
          }}>
            <strong style={{ display: "block", marginBottom: 2 }}>{t("updc_failed")}</strong>
            {error || t("updc_failed_body")}
          </div>
        )}

        {/* Footer actions */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 2 }}>
          {isDownloading && (
            <>
              <button onClick={closeModal} style={btnGhost}>{t("upd_continue_bg")}</button>
              <button onClick={stopDownload} style={btnGhost}>{t("upd_stop_download")}</button>
            </>
          )}
          {isVerifying && (
            <button onClick={closeModal} style={btnGhost}>{t("upd_continue_bg")}</button>
          )}
          {status === "available" && (
            <>
              <button onClick={closeModal} style={btnGhost}>{t("ui_later")}</button>
              <button onClick={startDownload} style={btnPrimary}>{t("bsp_update_now")}</button>
            </>
          )}
          {isReady && (
            <>
              <button onClick={closeModal} style={btnGhost}>{t("ui_later")}</button>
              <button onClick={installNow} style={btnPrimary}>{t("updc_restart")}</button>
            </>
          )}
          {isError && (
            <>
              <button onClick={closeModal} style={btnGhost}>{t("ui_later")}</button>
              <button onClick={startDownload} style={btnPrimary}>{t("bsp_update_now")}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Settings → Updates (keeps in sync with in-app background downloads). */
export function UpdateSettings() {
  const { t } = useLanguage();
  const { currentVersion, status, targetVersion, progress, error, checkNow, startUpdate, openModal, installNow } = useUpdate();
  const [checking, setChecking] = useState(false);
  const [upToDate, setUpToDate] = useState(false);

  const downloading = status === "downloading" || status === "verifying";
  const ready = status === "ready" && !!targetVersion;
  const installing = status === "installing";
  const available = (status === "available" || status === "error") && !!targetVersion;

  const line = checking ? t("ui_checking_for_updates")
    : installing ? t("updc_installing")
    : status === "verifying" ? t("upd_verifying")
    : status === "downloading" ? `${t("ui_downloading").replace("{1}", String(Math.floor(progress.percent)))} · ${t("updc_keep_using")}`
    : ready ? t("updc_ready").replace("{v}", targetVersion)
    : status === "error" && error ? error
    : available ? t("ui_reiya_is_available").replace("{1}", String(targetVersion))
    : upToDate ? t("ui_youre_on_the_latest_version") : t("ui_reiya_is_installed").replace("{1}", String(currentVersion));

  const btnLabel = downloading ? `${Math.floor(progress.percent)}%`
    : ready ? t("updc_restart")
    : available ? t("bsp_update_now")
    : t("bsp_check_updates");

  return (
    <div style={{ marginTop: 0, border: "1px solid var(--border)", borderRadius: 14, background: "var(--surface)", padding: "14px 16px" }}>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.04em", color: "var(--t1)", marginBottom: 10 }}>{t("ui_updates")}</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div style={{ fontSize: 12.5, color: "var(--t2)" }}>{line}</div>
        <button
          disabled={checking || installing}
          onClick={async () => {
            if (downloading) { openModal(); return; }
            if (ready) { installNow(); return; }
            if (available) { startUpdate(); return; }
            setChecking(true); setUpToDate(false);
            const found = await checkNow();
            setChecking(false);
            setUpToDate(!found);
          }}
          style={{ ...btnPrimary, height: 32, padding: "0 16px", opacity: checking || installing ? 0.6 : 1 }}>
          {btnLabel}
        </button>
      </div>
    </div>
  );
}

import { FC, useState } from "react";
import { LuSparkles } from "react-icons/lu";
import { useLanguage } from "../context/LanguageContext";
import { HomeModal } from "../pages/Home";
import { openReiyaWrapped, recapYear } from "../lib/recap";

export interface PlayStatsRankRow {
  rank: number;
  name: string;
  sessionsLabel: string;
  timeText: string;
  pct: number;
}

export interface PlayStatsData {
  totalSessions: number;
  totalPlayTime: string;
  topAccount: string;
  byAccount: PlayStatsRankRow[];
  byGame: PlayStatsRankRow[];
}

/** The backend keeps this many sessions, so older play isn't counted. */
const HISTORY_LIMIT = 5000;

const ellipsis: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

export const PlayStatsModal: FC<{
  open: boolean;
  data: PlayStatsData;
  onClose: () => void;
}> = ({ open, data, onClose }) => {
  const { t } = useLanguage();
  const [by, setBy] = useState<"account" | "game">("account");
  if (!open) return null;
  const rows = by === "account" ? data.byAccount : data.byGame;

  return (
    <HomeModal title={t("play_stats")} onClose={onClose} wide>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: "-0.8px", lineHeight: 1.1 }}>{data.totalPlayTime}</div>
          <div className="row-desc">
            {data.totalSessions >= HISTORY_LIMIT ? t("ui_your_last_sessions").replace("{1}", String(HISTORY_LIMIT)) : `${data.totalSessions} ${data.totalSessions === 1 ? t("session") : t("sessions_plural")}`}
            {data.totalSessions > 0 && ` · ${t("ui_most_played").replace("{1}", String(data.topAccount))}`}
          </div>
        </div>
        <button
          className="topbar-wrapped"
          style={{ height: 32, padding: "0 12px", fontSize: 12 }}
          onClick={() => { onClose(); openReiyaWrapped(); }}
        >
          <LuSparkles size={13} /> {t("wrap_menu_label").replace("{year}", String(recapYear()))}
        </button>
      </div>

      <div className="segmented" style={{ alignSelf: "flex-start", flexShrink: 0 }}>
        <button className={by === "account" ? "active" : undefined} onClick={() => setBy("account")}>{t("accounts")}</button>
        <button className={by === "game" ? "active" : undefined} onClick={() => setBy("game")}>{t("home_tab_games")}</button>
      </div>

      {rows.length === 0 ? (
        <div className="row-desc" style={{ textAlign: "center", padding: 24 }}>{t("no_records_found")}</div>
      ) : (
        // A fixed height keeps the window from jumping when you switch lists.
        <div key={by} className="scroll" style={{ height: "min(420px, 50vh)", overflowY: "auto", paddingRight: 8, flex: "none" }}>
          {rows.map(row => (
            <div key={row.name} style={{ display: "grid", gridTemplateColumns: "26px minmax(0, 1fr) auto", columnGap: 10, alignItems: "center", padding: "10px 0", borderBottom: "1px solid var(--border)" }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--t3)", fontVariantNumeric: "tabular-nums" }}>{row.rank}</span>
              <div style={{ minWidth: 0 }}>
                <div style={{ ...ellipsis, fontSize: 13, fontWeight: 700 }} title={row.name}>{row.name}</div>
                <div style={{ height: 4, borderRadius: 99, background: "var(--surface-2)", marginTop: 7 }}>
                  <div style={{ width: `${Math.max(1, row.pct)}%`, height: "100%", borderRadius: 99, background: "var(--accent)" }} />
                </div>
              </div>
              <div style={{ textAlign: "right", minWidth: 84 }}>
                <div style={{ fontSize: 13, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{row.timeText}</div>
                <div style={{ fontSize: 11, color: "var(--t2)", marginTop: 2 }}>{row.sessionsLabel}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </HomeModal>
  );
};

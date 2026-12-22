import { FC, useCallback, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import type { Account } from "../pages/Home";
import { GameIcon } from "./GameIcon";
import { GamepadIcon, PlayIcon } from "./Icons";
import { SectionHeader } from "./SectionHeader";

export interface LaunchRecord {
  userId: number;
  username: string;
  placeId: string;
  gameName: string;
}

const KEY = "reiya_launch_history";

export function useLaunchHistory() {
  const [history, setHistory] = useState<LaunchRecord[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const push = useCallback((entry: LaunchRecord) => {
    setHistory(prev => {
      const next = [entry, ...prev.filter(h => !(h.userId === entry.userId && h.placeId === entry.placeId))].slice(0, 6);
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return [history, push] as const;
}

/**
 * The last account + game pairs as one row of chips. It leads with the account, so it does not
 * read as a second "Recently played", and accounts already running are left to "Running now".
 */
export const LaunchAgain: FC<{
  history: LaunchRecord[];
  accounts: Account[];
  activeUserIds: Set<number>;
  launchingAccounts: { has: (userId: number) => boolean };
  thumbs: Record<string, string>;
  onLaunch: (record: LaunchRecord) => void;
}> = ({ history, accounts, activeUserIds, launchingAccounts, thumbs, onLaunch }) => {
  const { t } = useLanguage();
  const items = history.flatMap(record => {
    const account = accounts.find(a => a.user_id === record.userId);
    return account && !activeUserIds.has(record.userId) ? [{ record, account }] : [];
  });
  if (items.length === 0) return null;

  return (
    <div style={{ marginBottom: 22, flexShrink: 0 }}>
      <SectionHeader dotColor="var(--t1)" title={t("home_launch_again")} style={{ marginBottom: 10 }} />
      <div className="launch-again">
        {items.map(({ record, account }) => {
          const game = record.gameName || record.placeId || "Roblox App";
          return (
            <button
              key={`${record.userId}-${record.placeId}`}
              className="launch-chip"
              disabled={launchingAccounts.has(record.userId)}
              onClick={() => onLaunch(record)}
              title={t("ui_launch_into").replace("{1}", String(account.username)).replace("{2}", String(game))}
            >
              <span className="launch-chip-faces">
                {account.avatar_url
                  ? <img src={account.avatar_url} alt="" />
                  : <span>{account.username.slice(0, 1).toUpperCase()}</span>}
                <span className="launch-chip-game">
                  {record.placeId
                    ? <GameIcon placeId={record.placeId} urls={[thumbs[record.placeId]]} />
                    : <GamepadIcon size={10} color="var(--t3)" />}
                </span>
              </span>
              <span className="launch-chip-text">
                <b>{account.username}</b>
                <small>{game}</small>
              </span>
              <span className="launch-chip-play"><PlayIcon size={9} color="currentColor" /></span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useNavigate } from "react-router-dom";
import { LuKeyRound, LuLayers, LuSettings, LuUserPlus } from "react-icons/lu";
import { useLanguage } from "../context/LanguageContext";
import { useSavedGames } from "../context/SavedGamesContext";
import { CATALOG } from "../data/catalog";
import { SETTINGS_INDEX } from "../data/settingsIndex";
import { loadLaunchGroups } from "../lib/launchGroups";
import { useRelogin } from "../lib/relogin";
import type { Account, RecentGame } from "../pages/Home";
import { GameIcon } from "./GameIcon";
import { SearchIcon } from "./Icons";
import { ALL_TABS } from "./TopBar";

const OPEN = "reiya-quick-search";
export const openQuickSearch = () => window.dispatchEvent(new Event(OPEN));

interface Entry { id: string; section: string; title: string; sub?: string; icon: ReactNode; words: string; run: () => void }

/** Ctrl+K: jump to any page, account, launch group, game or setting from the keyboard. */
export function QuickSearch() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen(v => !v); }
    };
    window.addEventListener(OPEN, show);
    document.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(OPEN, show); document.removeEventListener("keydown", onKey); };
  }, []);
  return open ? <Panel onClose={() => setOpen(false)} /> : null;
}

const face: React.CSSProperties = { width: 26, height: 26, borderRadius: 8, objectFit: "cover", overflow: "hidden", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--g05)", color: "var(--t2)" };

function Panel({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const relogin = useRelogin();
  const { savedGames } = useSavedGames();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [recent, setRecent] = useState<RecentGame[]>([]);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    invoke<Account[]>("get_accounts").then(setAccounts).catch(() => {});
    invoke<RecentGame[]>("get_recent_games").then(setRecent).catch(() => {});
  }, []);

  const entries = useMemo<Entry[]>(() => {
    const icon = (node: ReactNode) => <span style={face}>{node}</span>;
    const expired = accounts.filter(a => a.cookie_status === "Expired");
    const games = new Map([...savedGames, ...recent, ...CATALOG].reverse().map(g => [g.placeId, g.name]));
    const actions: Omit<Entry, "section">[] = [
      ...(expired.length > 0 ? [{ id: "fix", title: t("relogin_all").replace("{n}", String(expired.length)), icon: icon(<LuKeyRound size={14} />), words: "login", run: () => void relogin(expired) }] : []),
      ...loadLaunchGroups().map(g => ({
        id: `group-${g.id}`, title: g.name, sub: g.gameName || t("home_bar_roblox_home"), icon: icon(<LuLayers size={14} />), words: t("groups_title"),
        run: () => navigate("/", { state: { launchGroup: g.id } }),
      })),
    ];
    return [
      ...actions.map(a => ({ ...a, section: t("search_actions") })),
      ...accounts.map(a => ({
        id: `account-${a.user_id}`, section: t("accounts"), title: a.display_name || a.username, sub: `@${a.username}`,
        icon: a.avatar_url ? <img src={a.avatar_url} alt="" style={{ ...face, borderRadius: "50%" }} /> : icon(<LuUserPlus size={14} />),
        words: [a.username, a.group, a.notes, ...(a.tags ?? [])].join(" "),
        run: () => navigate("/", { state: { userId: a.user_id } }),
      })),
      ...ALL_TABS.map(({ to, id, Icon }) => ({
        id: `page-${id}`, section: t("search_pages"), title: id === "premium" ? "Premium" : t(id), icon: icon(<Icon size={14} />), words: id, run: () => navigate(to),
      })),
      ...[...games].reverse().map(([placeId, name]) => ({
        id: `game-${placeId}`, section: t("games"), title: name, icon: <span style={face}><GameIcon placeId={placeId} /></span>, words: placeId,
        run: () => navigate("/", { state: { placeId } }),
      })),
      ...SETTINGS_INDEX.map(key => ({
        id: `setting-${key}`, section: t("settings"), title: t(key), icon: icon(<LuSettings size={14} />), words: t(`${key}_desc`),
        run: () => navigate("/settings", { state: { query: t(key) } }),
      })),
    ];
  }, [accounts, recent, savedGames, t, navigate, relogin]);

  const needles = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = entries.filter(e => {
    const text = `${e.title} ${e.sub ?? ""} ${e.words}`.toLowerCase();
    return needles.every(n => text.includes(n));
  });
  // A few of each kind, so one long list does not hide the others.
  const perSection = needles.length ? 6 : 4;
  const counts = new Map<string, number>();
  const shown = matches.filter(e => {
    const n = counts.get(e.section) ?? 0;
    counts.set(e.section, n + 1);
    return n < perSection;
  });
  const current = Math.min(index, shown.length - 1);

  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [current, query]);

  const pick = (entry?: Entry) => { if (entry) { onClose(); entry.run(); } };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "Enter") pick(shown[current]);
    else if (e.key === "ArrowDown" && shown.length) setIndex((current + 1) % shown.length);
    else if (e.key === "ArrowUp" && shown.length) setIndex((current - 1 + shown.length) % shown.length);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="quick-search-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="quick-search" role="dialog" aria-modal="true" aria-label={t("search_quick")}>
        <label className="quick-search-field">
          <SearchIcon size={15} />
          <input autoFocus value={query} placeholder={t("search_quick_hint")} aria-label={t("search_quick")}
            role="combobox" aria-expanded aria-controls="quick-search-list" aria-activedescendant={shown[current] ? `qs-${shown[current].id}` : undefined}
            onChange={e => { setQuery(e.target.value); setIndex(0); }} onKeyDown={onKeyDown} onBlur={e => e.currentTarget.focus()} />
          <kbd>Esc</kbd>
        </label>
        <div ref={list} id="quick-search-list" role="listbox" aria-label={t("search_quick")} className="quick-search-list">
          {shown.map((entry, i) => (
            <div key={entry.id}>
              {entry.section !== shown[i - 1]?.section && <div className="quick-search-section">{entry.section}</div>}
              <div id={`qs-${entry.id}`} role="option" aria-selected={i === current} className="quick-search-item"
                onMouseMove={() => setIndex(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(entry)}>
                {entry.icon}
                <span className="quick-search-text">{entry.title}{entry.sub && <small>{entry.sub}</small>}</span>
              </div>
            </div>
          ))}
          {shown.length === 0 && <div className="empty">{t("search_nothing")}</div>}
        </div>
      </div>
    </div>
  );
}

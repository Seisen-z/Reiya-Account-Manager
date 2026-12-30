import { useLanguage } from "../context/LanguageContext";
import { useState, useEffect, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useNavigate, useLocation } from "react-router-dom";
import { useSavedGames } from "../context/SavedGamesContext";
import { useToast } from "../components/Toast";
import { useConfirm } from "../components/ConfirmDialog";
import { GameIcon } from "../components/GameIcon";
import Tooltip from "../components/ui/Tooltip";
import { ToggleSwitch } from "../components/SettingControls";
import {
  SearchIcon, LockIcon, XIcon, PinIcon, CopyIcon, CheckIcon,
  TrashIcon, LoaderIcon, RefreshIcon, PlayIcon,
} from "../components/Icons";

/* ── Types ── */
interface SessionRecord {
  username: string;
  user_id: number;
  avatar_url: string;
  game_name: string;
  place_id: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
}

interface RobloxGameResult {
  name: string;
  place_id: number;
  universe_id: number;
  creator_name: string;
  icon_url: string;
}

interface RobloxServerEntry {
  job_id: string;
  playing: string;
  active_players: number;
  max_players: number;
  ping: string;
  fps: string;
}

/** Every list on this page (pinned, recent, history, search) normalizes to this shape. */
interface GameItem {
  placeId: string;
  name: string;
  creator: string;
  iconUrl: string;
  privateServer?: string;
}

type TabId = "pinned" | "recent" | "history";
type ServerSort = "players" | "ping";

function pingColor(ping: string): string {
  const n = parseInt(ping) || 999;
  if (n < 80)  return "var(--green)";
  if (n < 150) return "var(--amber)";
  return "var(--red)";
}

/* ═══════════════════════════════════════════════════════════════════════════ */
export default function Utilities() {
  const { t } = useLanguage();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const navigate = useNavigate();
  const location = useLocation();

  const [sessionHistory, setSessionHistory] = useState<SessionRecord[]>([]);
  const { savedGames: favorites, isSaved, toggleSaved, setPrivateServer: persistPrivateServer } = useSavedGames();
  const [recentGames, setRecentGames] = useState<GameItem[]>([]);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});

  const [multiInstanceActive, setMultiInstanceActive] = useState(true);

  const [tab, setTab] = useState<TabId>(() => {
    try { const v = localStorage.getItem("reiya_util_tab"); return v === "recent" || v === "history" ? v : "pinned"; } catch { return "pinned"; }
  });
  const [query, setQuery] = useState("");
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchResults, setSearchResults] = useState<GameItem[]>([]);
  const [searchError, setSearchError] = useState("");

  const [selected, setSelected] = useState<GameItem | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  const [loadingServers, setLoadingServers] = useState(false);
  const [servers, setServers] = useState<RobloxServerEntry[]>([]);
  const [serverError, setServerError] = useState("");
  const [serverRefreshTick, setServerRefreshTick] = useState(0);
  const [serverSort, setServerSort] = useState<ServerSort>("players");

  const [psEditing, setPsEditing] = useState(false);
  const [psInput, setPsInput] = useState("");
  const [copied, setCopied] = useState(false);

  /* ── Load ── */
  useEffect(() => {
    async function load() {
      const [hist, multiActive, recents] = await Promise.all([
        invoke<SessionRecord[]>("get_session_history").catch(() => []),
        invoke<boolean>("get_multi_instance").catch(() => true),
        invoke<GameItem[]>("get_recent_games").catch(() => []),
      ]);
      setSessionHistory(hist);
      setMultiInstanceActive(multiActive);
      setRecentGames(recents);

      if (location.state && typeof location.state === "object") {
        const state = location.state as { placeId?: string; jobId?: string };
        if (state.placeId) setQuery(state.placeId);
      }
    }
    load();

    let active = true;
    let unlisten: (() => void) | null = null;
    (async () => {
      const fn = await listen("session-status-changed", () => {
        invoke<SessionRecord[]>("get_session_history").then(setSessionHistory).catch(() => {});
        invoke<GameItem[]>("get_recent_games").then(setRecentGames).catch(() => {});
      });
      if (!active) fn();
      else unlisten = fn;
    })();
    return () => { active = false; if (unlisten) unlisten(); };
  }, [location.state]);

  const historyItems = useMemo<GameItem[]>(() => {
    const seen = new Set<string>();
    const list: GameItem[] = [];
    for (const r of sessionHistory) {
      if (r.place_id && !seen.has(r.place_id)) {
        seen.add(r.place_id);
        list.push({ placeId: r.place_id, name: r.game_name, creator: `@${r.username}`, iconUrl: thumbnails[r.place_id] || "" });
      }
    }
    return list;
  }, [sessionHistory, thumbnails]);

  /* ── Thumbnails ── */
  useEffect(() => {
    const ids = new Set<string>();
    for (const r of sessionHistory) { if (r.place_id) ids.add(r.place_id); }
    for (const f of favorites) { if (f.placeId) ids.add(f.placeId); }
    for (const rg of recentGames) {
      if (rg.placeId && (!rg.iconUrl || rg.iconUrl.includes("game_cover_placeholder.png"))) ids.add(rg.placeId);
    }
    if (ids.size > 0) {
      invoke<Record<string, string>>("fetch_place_thumbnails", { placeIds: Array.from(ids) })
        .then(map => setThumbnails(prev => ({ ...prev, ...map }))).catch(() => {});
    }
  }, [sessionHistory, favorites, recentGames]);

  /* ── Live search (debounced) ── */
  useEffect(() => {
    const q = query.trim();
    if (!q) { setSearchResults([]); setSearchError(""); setLoadingSearch(false); return; }
    setLoadingSearch(true); setSearchError("");
    const handle = setTimeout(async () => {
      try {
        // A raw place ID/URL resolves directly instead of going through search.
        const idMatch = q.match(/\d{6,}/);
        if (/^\d+$/.test(q) || (idMatch && idMatch[0] === q)) {
          const placeId = Number(idMatch ? idMatch[0] : q);
          const details = await invoke<RobloxGameResult>("fetch_place_details", { placeId }).catch(() => null);
          setSearchResults(details
            ? [{ placeId: String(details.place_id), name: details.name, creator: details.creator_name, iconUrl: details.icon_url }]
            : [{ placeId: String(placeId), name: `Place ${placeId}`, creator: t("ui_unknown"), iconUrl: "" }]);
        } else {
          const results = await invoke<RobloxGameResult[]>("search_roblox_games", { keyword: q });
          setSearchResults(results.map(g => ({ placeId: String(g.place_id), name: g.name, creator: g.creator_name, iconUrl: g.icon_url })));
          if (results.length === 0) setSearchError(t("util_no_results").replace("{q}", q));
        }
      } catch (e) { setSearchError(String(e)); }
      finally { setLoadingSearch(false); }
    }, 320);
    return () => clearTimeout(handle);
  }, [query, t]);

  /* ── Selecting a game loads its servers ── */
  useEffect(() => {
    if (!selected) { setServers([]); setServerError(""); return; }
    setSelectedJobId(null);
    setPsEditing(false);
    setPsInput(selected.privateServer || "");
    setLoadingServers(true); setServerError(""); setServers([]);
    invoke<RobloxServerEntry[]>("fetch_active_servers", { placeId: Number(selected.placeId) })
      .then(list => {
        setServers(list);
        if (list.length === 0) setServerError(t("util_no_servers"));
      })
      .catch(e => setServerError(String(e)))
      .finally(() => setLoadingServers(false));
  }, [selected?.placeId, serverRefreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const sortedServers = useMemo(() => {
    const list = [...servers];
    if (serverSort === "ping") list.sort((a, b) => (parseInt(a.ping) || 9999) - (parseInt(b.ping) || 9999));
    else list.sort((a, b) => b.active_players - a.active_players);
    return list;
  }, [servers, serverSort]);

  const handleToggleMultiInstance = async () => {
    const nextState = !multiInstanceActive;
    try {
      await invoke("set_multi_instance", { active: nextState });
      setMultiInstanceActive(nextState);
    } catch (e) { toast.error(`${t("util_multi_failed")}: ${String(e)}`); }
  };

  const switchTab = (next: TabId) => {
    setTab(next);
    try { localStorage.setItem("reiya_util_tab", next); } catch { /* ignore */ }
  };

  const handleLaunch = async () => {
    if (!selected) return;
    await invoke("add_recent_game", { placeId: selected.placeId }).catch(() => {});
    navigate("/", { state: { placeId: selected.placeId, jobId: selectedJobId || "" } });
  };

  const handleSavePrivateServer = async () => {
    if (!selected) return;
    const trimmed = psInput.trim();
    const value = trimmed === "" ? null : trimmed;
    try {
      await invoke("set_private_server", { placeId: selected.placeId, privateServer: value });
      if (isSaved(selected.placeId)) persistPrivateServer(selected.placeId, value);
      setSelected(prev => prev ? { ...prev, privateServer: value || undefined } : prev);
      const recents = await invoke<GameItem[]>("get_recent_games").catch(() => []);
      setRecentGames(recents);
      setPsEditing(false);
      toast.success(value ? t("util_ps_saved") : t("util_ps_cleared"));
    } catch (err) { toast.error(`${t("util_ps_failed")}: ${err}`); }
  };

  const handleRemoveHistory = async (placeId: string, name: string) => {
    if (!(await confirmDialog({
      title: `${t("remove_game")}: ${name}?`,
      message: t("remove_game_confirm_desc"),
      confirmLabel: t("remove_game").split(" ")[0],
      danger: true,
    }))) return;
    try {
      await invoke("remove_recent_game", { placeId });
      const recents = await invoke<GameItem[]>("get_recent_games").catch(() => []);
      setRecentGames(recents);
      if (selected?.placeId === placeId) setSelected(null);
    } catch (err) { toast.error(`${t("util_remove_failed")}: ${err}`); }
  };

  const copyPlaceId = async () => {
    if (!selected) return;
    try { await navigator.clipboard.writeText(selected.placeId); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };

  const tabs: { id: TabId; label: string; items: GameItem[]; empty: string }[] = [
    { id: "pinned", label: t("util_tab_pinned"), items: favorites, empty: t("util_empty_pinned") },
    { id: "recent", label: t("util_tab_recent"), items: recentGames, empty: t("util_empty_recent") },
    { id: "history", label: t("util_tab_history"), items: historyItems, empty: t("util_empty_history") },
  ];
  const activeTab = tabs.find(x => x.id === tab)!;
  const searching = query.trim().length > 0;
  const listItems = searching ? searchResults : activeTab.items;

  return (
    <div className="settings">

      {/* LEFT: games */}
      <aside className="settings-nav" style={{ width: 300, gap: 10, overflow: "hidden" }}>
        <label className="settings-search" style={{ marginBottom: 0 }}>
          {loadingSearch ? <LoaderIcon size={13} style={{ animation: "spin 1s linear infinite" }} /> : <SearchIcon size={13} />}
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t("util_search_placeholder")} aria-label={t("util_search_placeholder")} />
          {query && (
            <button onClick={() => setQuery("")} aria-label={t("ui_clear_search")} style={{ border: "none", background: "transparent", color: "var(--t3)", cursor: "pointer", display: "flex", padding: 0 }}>
              <XIcon size={12} />
            </button>
          )}
        </label>

        {!searching && (
          <div role="tablist" className="segmented" style={{ flexShrink: 0 }}>
            {tabs.map(x => (
              <button key={x.id} role="tab" aria-selected={x.id === tab} onClick={() => switchTab(x.id)} className={x.id === tab ? "active" : undefined} style={{ flex: 1 }}>
                {x.label} <span style={{ opacity: 0.6 }}>{x.items.length}</span>
              </button>
            ))}
          </div>
        )}
        {searching && (
          <div className="row-desc" style={{ marginTop: 0 }}>{t("util_search_results")} {!loadingSearch && <>· {searchResults.length}</>}</div>
        )}

        <div className="scroll" style={{ minHeight: 0 }}>
          {searching && loadingSearch && searchResults.length === 0 ? (
            <EmptyState text={t("util_searching")} />
          ) : searching && searchError ? (
            <EmptyState text={searchError} />
          ) : listItems.length === 0 ? (
            <EmptyState text={activeTab.empty} />
          ) : listItems.map(g => (
            <GameRow
              key={g.placeId}
              game={g}
              thumb={thumbnails[g.placeId]}
              selected={selected?.placeId === g.placeId}
              pinned={isSaved(g.placeId)}
              onSelect={() => setSelected(g)}
              onRemove={!searching && tab === "history" ? () => void handleRemoveHistory(g.placeId, g.name) : undefined}
              removeLabel={t("remove_game")}
            />
          ))}
        </div>
      </aside>

      {/* RIGHT: details */}
      <div className="scroll settings-body">
        <div className="settings-head">
          <div>
            <h1>{t("utilities")}</h1>
            <p>{t("util_subtitle")}</p>
          </div>
        </div>

        <div className="settings-group">
          <div className="setting-row" title={t("util_multi_tip")}>
            <div>
              <div className="row-title">{t("multi_instance_label")}</div>
              <div className="row-desc">{multiInstanceActive ? t("util_multi_on") : t("util_multi_off")}</div>
            </div>
            <ToggleSwitch value={multiInstanceActive} onChange={() => void handleToggleMultiInstance()} />
          </div>
        </div>

        {!selected ? (
          <section>
            <h2 style={{ marginBottom: 4 }}>{t("util_pick_title")}</h2>
            <div className="row-desc">{t("util_pick_body")}</div>
          </section>
        ) : (
          <>
            {/* The chosen game and its main action */}
            <div className="settings-group">
              <div className="setting-row" style={{ flexWrap: "wrap" }}>
                <div style={{ width: 64, height: 64, borderRadius: 12, overflow: "hidden", flexShrink: 0 }}>
                  <GameIcon placeId={selected.placeId} urls={[thumbnails[selected.placeId], selected.iconUrl]} placeholderSize={22} />
                </div>
                <div style={{ flex: "1 1 160px", minWidth: 0 }}>
                  <div style={{ fontSize: 17, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{selected.name}</div>
                  <div className="row-desc">{selected.creator}</div>
                </div>
                <div className="row-actions" style={{ flexWrap: "wrap" }}>
                  <button onClick={() => void copyPlaceId()} title={t("util_copy_place")} className="btn btn-ghost" style={{ fontFamily: "monospace", color: copied ? "var(--green)" : undefined }}>
                    {copied ? <CheckIcon size={11} /> : <CopyIcon size={11} />} {selected.placeId}
                  </button>
                  <button onClick={() => toggleSaved(selected)} className="btn btn-ghost">
                    <PinIcon size={12} fill={isSaved(selected.placeId) ? "#FBBF24" : "none"} color={isSaved(selected.placeId) ? "#FBBF24" : "currentColor"} />
                    {isSaved(selected.placeId) ? t("hubp_pinned_btn") : t("util_pin")}
                  </button>
                </div>
              </div>
              <div className="setting-row">
                <div className="row-desc" style={{ marginTop: 0, minWidth: 0 }}>
                  {selectedJobId
                    ? <>{t("util_joining")} <span style={{ fontFamily: "monospace", color: "var(--t1)" }}>{selectedJobId.slice(0, 12)}…</span></>
                    : t("util_new_server")}
                </div>
                <button onClick={() => void handleLaunch()} className="btn btn-primary" style={{ flexShrink: 0 }}>
                  <PlayIcon size={12} /> {t("hubp_play_on_home")}
                </button>
              </div>
            </div>

            <section>
              <h2>{t("util_private_server")}</h2>
              <div className="settings-group">
                <div className="setting-row">
                  {psEditing ? (
                    <>
                      <input
                        autoFocus
                        className="field"
                        value={psInput}
                        onChange={e => setPsInput(e.target.value)}
                        onKeyDown={e => { if (e.key === "Enter") void handleSavePrivateServer(); if (e.key === "Escape") setPsEditing(false); }}
                        placeholder="https://www.roblox.com/share?code=...&type=Server"
                        style={{ flex: 1 }}
                      />
                      <button onClick={() => setPsEditing(false)} className="btn btn-ghost">{t("cancel")}</button>
                      <button onClick={() => void handleSavePrivateServer()} className="btn btn-primary">{t("save_settings")}</button>
                    </>
                  ) : (
                    <>
                      <div className="row-desc" style={{ marginTop: 0, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: selected.privateServer ? "monospace" : undefined }}>
                        {selected.privateServer || t("private_server_clear_desc")}
                      </div>
                      <button onClick={() => { setPsEditing(true); setPsInput(selected.privateServer || ""); }} className="btn btn-ghost" style={{ flexShrink: 0 }}>
                        {selected.privateServer ? t("util_edit") : t("util_add")}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </section>

            <section>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <h2 style={{ flex: 1, margin: 0 }}>
                  {t("util_live_servers")} {servers.length > 0 && <span style={{ color: "var(--t3)" }}>· {servers.length}</span>}
                </h2>
                <div className="segmented">
                  {(["players", "ping"] as ServerSort[]).map(sort => (
                    <button key={sort} onClick={() => setServerSort(sort)} className={serverSort === sort ? "active" : undefined}>
                      {sort === "players" ? t("util_sort_players") : t("util_sort_ping")}
                    </button>
                  ))}
                </div>
                <Tooltip content={t("util_refresh")} position="top">
                  <button onClick={() => setServerRefreshTick(n => n + 1)} aria-label={t("util_refresh")} className="topbar-icon">
                    <RefreshIcon size={13} style={{ animation: loadingServers ? "spin 1s linear infinite" : "none" }} />
                  </button>
                </Tooltip>
              </div>

              {loadingServers ? (
                <EmptyState text={t("util_scanning")} />
              ) : serverError ? (
                <EmptyState text={serverError} />
              ) : (
                <div role="radiogroup" aria-label={t("util_live_servers")} className="settings-group">
                  {sortedServers.map(srv => {
                    const on = selectedJobId === srv.job_id;
                    const fill = Math.min(100, Math.round((srv.active_players / (srv.max_players || 1)) * 100));
                    const pc = pingColor(srv.ping);
                    return (
                      <button type="button" key={srv.job_id} role="radio" aria-checked={on} onClick={() => setSelectedJobId(on ? null : srv.job_id)} className="setting-row row-button">
                        <span className={`row-radio${on ? " on" : ""}`} />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <span className="row-title">{srv.playing} {t("util_players")}</span>
                            <span style={{ fontFamily: "monospace", fontSize: 10.5, color: "var(--t3)" }}>{srv.job_id.slice(0, 13)}…</span>
                          </span>
                          <span style={{ display: "block", height: 4, borderRadius: 99, background: "var(--g08)", overflow: "hidden", marginTop: 7 }}>
                            <span style={{ display: "block", width: `${fill}%`, height: "100%", background: fill > 90 ? "var(--red)" : fill > 60 ? "var(--amber)" : "var(--green)" }} />
                          </span>
                        </span>
                        <span style={{ textAlign: "right", flexShrink: 0, width: 62 }}>
                          <span style={{ display: "block", fontSize: 11.5, fontWeight: 800, color: pc }}>{srv.ping}ms</span>
                          <span className="row-desc" style={{ display: "block", marginTop: 2 }}>{srv.fps} fps</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/* ── One game in the list ── */
function GameRow({ game, thumb, selected, pinned, onSelect, onRemove, removeLabel }: {
  game: GameItem; thumb?: string; selected: boolean; pinned: boolean;
  onSelect: () => void; onRemove?: () => void; removeLabel: string;
}) {
  const [hov, setHov] = useState(false);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); } }}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: "flex", alignItems: "center", gap: 11, padding: "8px 9px", borderRadius: 10, cursor: "pointer",
        background: selected ? "var(--surface-2)" : hov ? "var(--g05)" : "transparent",
      }}
    >
      <div style={{ width: 42, height: 42, borderRadius: 10, overflow: "hidden", flexShrink: 0 }}>
        <GameIcon placeId={game.placeId} urls={[thumb, game.iconUrl]} placeholderSize={16} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{game.name}</span>
          {pinned && <PinIcon size={10} color="#FBBF24" fill="#FBBF24" />}
          {game.privateServer && <LockIcon size={10} color="var(--amber)" />}
        </div>
        <div style={{ fontSize: 10.5, color: "var(--t3)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{game.creator}</div>
      </div>
      {onRemove && (hov || selected) && (
        <button
          onClick={e => { e.stopPropagation(); onRemove(); }}
          aria-label={removeLabel}
          title={removeLabel}
          style={{ width: 26, height: 26, borderRadius: 7, border: "none", background: "rgba(248,113,113,0.12)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}
        >
          <TrashIcon size={12} color="var(--red)" />
        </button>
      )}
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div style={{ padding: "20px 8px", textAlign: "center", color: "var(--t3)", fontSize: 12, lineHeight: 1.5, overflowWrap: "anywhere" }}>{text}</div>;
}

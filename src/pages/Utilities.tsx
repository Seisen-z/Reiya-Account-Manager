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
import {
  SettingsIcon, SearchIcon, LockIcon, GamepadIcon, XIcon, PinIcon, CopyIcon, CheckIcon,
  TrashIcon, LoaderIcon, RefreshIcon, ServerIcon, ClockIcon, ActivityIcon, PlayIcon,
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

const card: React.CSSProperties = {
  background: "var(--g01)", border: "1px solid var(--g06)", borderRadius: 16,
};
const sectionLabel: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 7, fontSize: 10.5, fontWeight: 900,
  color: "var(--t3)", letterSpacing: "0.1em", textTransform: "uppercase",
};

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

    let unlisten: (() => void) | null = null;
    (async () => {
      unlisten = await listen("session-status-changed", () => {
        invoke<SessionRecord[]>("get_session_history").then(setSessionHistory).catch(() => {});
        invoke<GameItem[]>("get_recent_games").then(setRecentGames).catch(() => {});
      });
    })();
    return () => { if (unlisten) unlisten(); };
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
            : [{ placeId: String(placeId), name: `Place ${placeId}`, creator: "Unknown", iconUrl: "" }]);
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

  const tabs: { id: TabId; label: string; Icon: typeof PinIcon; items: GameItem[]; empty: string }[] = [
    { id: "pinned", label: t("util_tab_pinned"), Icon: PinIcon, items: favorites, empty: t("util_empty_pinned") },
    { id: "recent", label: t("util_tab_recent"), Icon: ClockIcon, items: recentGames, empty: t("util_empty_recent") },
    { id: "history", label: t("util_tab_history"), Icon: ActivityIcon, items: historyItems, empty: t("util_empty_history") },
  ];
  const activeTab = tabs.find(x => x.id === tab)!;
  const searching = query.trim().length > 0;
  const listItems = searching ? searchResults : activeTab.items;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "var(--bg)", overflow: "hidden" }}>

      {/* ── HEADER ── */}
      <div style={{ padding: "18px 24px 16px", borderBottom: "1px solid var(--g05)", display: "flex", alignItems: "center", gap: 16, flexShrink: 0, flexWrap: "wrap" }}>
        <div style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, background: "var(--g04)", border: "1px solid var(--g08)", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <GamepadIcon size={19} color="var(--t1)" />
        </div>
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1 style={{ fontSize: 19, fontWeight: 900, color: "var(--t1)", letterSpacing: "-0.02em", margin: 0 }}>{t("game_browser_title")}</h1>
          <p style={{ fontSize: 12, color: "var(--t3)", marginTop: 3 }}>{t("util_subtitle")}</p>
        </div>

        {/* Multi-instance switch */}
        <Tooltip content={t("util_multi_tip")} position="bottom">
          <button
            onClick={handleToggleMultiInstance}
            role="switch"
            aria-checked={multiInstanceActive}
            style={{
              display: "flex", alignItems: "center", gap: 12, padding: "8px 12px 8px 14px", borderRadius: 12, cursor: "pointer", fontFamily: "inherit",
              background: multiInstanceActive ? "rgba(52,211,153,0.08)" : "var(--g02)",
              border: `1px solid ${multiInstanceActive ? "rgba(52,211,153,0.35)" : "var(--g06)"}`,
            }}
          >
            <div style={{ textAlign: "left" }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: "var(--t1)" }}>{t("multi_instance_label")}</div>
              <div style={{ fontSize: 10.5, color: multiInstanceActive ? "var(--green)" : "var(--t3)", fontWeight: 700, marginTop: 1 }}>
                {multiInstanceActive ? t("util_multi_on") : t("util_multi_off")}
              </div>
            </div>
            <span style={{ width: 36, height: 20, borderRadius: 99, position: "relative", flexShrink: 0, background: multiInstanceActive ? "var(--green)" : "var(--g10)", transition: "background .15s" }}>
              <span style={{ position: "absolute", top: 2, left: multiInstanceActive ? 18 : 2, width: 16, height: 16, borderRadius: "50%", background: "#fff", transition: "left .15s", boxShadow: "0 1px 3px rgba(0,0,0,0.3)" }} />
            </span>
          </button>
        </Tooltip>

        <Tooltip content={t("settings")} position="bottom">
          <button onClick={() => navigate("/settings")} aria-label={t("settings")} className="sb-icon-btn" style={{ width: 38, height: 38, borderRadius: 11 }}>
            <SettingsIcon size={15} />
          </button>
        </Tooltip>
      </div>

      {/* ── MAIN: list (left) + details (right) ── */}
      <div style={{ flex: 1, padding: "18px 22px", display: "flex", gap: 18, overflow: "hidden", minHeight: 0 }}>

        {/* LEFT */}
        <div style={{ width: 330, flexShrink: 0, display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
          {/* Search */}
          <div style={{ position: "relative", flexShrink: 0 }}>
            <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", display: "flex", pointerEvents: "none" }}>
              {loadingSearch ? <LoaderIcon size={13} color="var(--t3)" style={{ animation: "spin 1s linear infinite" }} /> : <SearchIcon size={13} color="var(--t3)" />}
            </span>
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t("util_search_placeholder")}
              style={{ width: "100%", height: 38, padding: "0 34px", borderRadius: 12, background: "var(--g02)", border: "1px solid var(--g06)", color: "var(--t1)", fontSize: 12.5, outline: "none" }}
              onFocus={e => e.currentTarget.style.borderColor = "var(--g35)"}
              onBlur={e => e.currentTarget.style.borderColor = "var(--g06)"}
            />
            {query && (
              <button onClick={() => setQuery("")} aria-label="Clear search" style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", width: 24, height: 24, border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}>
                <XIcon size={12} color="var(--t3)" />
              </button>
            )}
          </div>

          {/* Tabs */}
          {!searching && (
            <div role="tablist" style={{ display: "flex", gap: 4, padding: 4, borderRadius: 12, background: "var(--g02)", border: "1px solid var(--g05)", flexShrink: 0 }}>
              {tabs.map(x => {
                const active = x.id === tab;
                return (
                  <button
                    key={x.id}
                    role="tab"
                    aria-selected={active}
                    onClick={() => switchTab(x.id)}
                    style={{
                      flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, height: 32, borderRadius: 9, border: "none", cursor: "pointer", fontFamily: "inherit",
                      background: active ? "var(--g08)" : "transparent", color: active ? "var(--t1)" : "var(--t3)",
                      fontSize: 12, fontWeight: active ? 800 : 700, boxShadow: active ? "0 2px 8px rgba(0,0,0,0.25)" : "none",
                    }}
                  >
                    <x.Icon size={12} color={active && x.id === "pinned" ? "#FBBF24" : "currentColor"} fill={active && x.id === "pinned" ? "#FBBF24" : "none"} />
                    {x.label}
                    <span style={{ fontSize: 10, opacity: 0.6 }}>{x.items.length}</span>
                  </button>
                );
              })}
            </div>
          )}
          {searching && (
            <div style={{ ...sectionLabel, flexShrink: 0, padding: "2px 4px" }}>
              <SearchIcon size={11} /> {t("util_search_results")} {!loadingSearch && <span style={{ opacity: 0.6 }}>· {searchResults.length}</span>}
            </div>
          )}

          {/* List */}
          <div className="scroll" style={{ ...card, flex: 1, minHeight: 0, overflowY: "auto", padding: 6 }}>
            {searching && loadingSearch && searchResults.length === 0 ? (
              <EmptyState icon={<LoaderIcon size={16} style={{ animation: "spin 1s linear infinite" }} />} text={t("util_searching")} />
            ) : searching && searchError ? (
              <EmptyState icon={<SearchIcon size={16} />} text={searchError} />
            ) : listItems.length === 0 ? (
              <EmptyState icon={<activeTab.Icon size={16} />} text={activeTab.empty} />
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
        </div>

        {/* RIGHT — details */}
        <div style={{ ...card, flex: 1, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {!selected ? (
            <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, textAlign: "center", padding: 28 }}>
              <div style={{ width: 56, height: 56, borderRadius: 16, background: "var(--g03)", border: "1px solid var(--g06)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <GamepadIcon size={24} color="var(--t3)" />
              </div>
              <div>
                <div style={{ fontSize: 15, fontWeight: 900, color: "var(--t1)", marginBottom: 6 }}>{t("util_pick_title")}</div>
                <div style={{ fontSize: 12, color: "var(--t3)", maxWidth: 320, lineHeight: 1.6 }}>{t("util_pick_body")}</div>
              </div>
            </div>
          ) : (
            <>
              {/* Banner */}
              <div style={{ position: "relative", height: 150, flexShrink: 0, background: "var(--g03)", overflow: "hidden" }}>
                <GameIcon placeId={selected.placeId} urls={[thumbnails[selected.placeId], selected.iconUrl]} placeholderSize={30} style={{ filter: "blur(18px) brightness(0.45)", transform: "scale(1.2)" }} />
                <div style={{ position: "absolute", inset: 0, background: "linear-gradient(transparent 20%, var(--g01))" }} />
                <div style={{ position: "absolute", left: 20, right: 20, bottom: 16, display: "flex", alignItems: "flex-end", gap: 14 }}>
                  <div style={{ width: 76, height: 76, borderRadius: 16, overflow: "hidden", flexShrink: 0, border: "2px solid rgba(255,255,255,0.18)", boxShadow: "0 8px 24px rgba(0,0,0,0.45)" }}>
                    <GameIcon placeId={selected.placeId} urls={[thumbnails[selected.placeId], selected.iconUrl]} placeholderSize={24} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0, paddingBottom: 2 }}>
                    <div style={{ fontSize: 19, fontWeight: 900, color: "#fff", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", letterSpacing: "-0.3px" }}>{selected.name}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 11.5, color: "rgba(255,255,255,0.7)" }}>{selected.creator}</span>
                      <button onClick={() => void copyPlaceId()} title={t("util_copy_place")} style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.18)", background: "rgba(0,0,0,0.35)", color: copied ? "var(--green)" : "rgba(255,255,255,0.8)", fontSize: 10.5, fontFamily: "monospace", cursor: "pointer" }}>
                        {copied ? <CheckIcon size={10} /> : <CopyIcon size={10} />} {selected.placeId}
                      </button>
                    </div>
                  </div>
                  <button
                    onClick={() => toggleSaved(selected)}
                    style={{
                      flexShrink: 0, height: 36, padding: "0 14px", borderRadius: 10, cursor: "pointer", fontFamily: "inherit",
                      display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 800,
                      background: isSaved(selected.placeId) ? "rgba(251,191,36,0.95)" : "rgba(0,0,0,0.45)",
                      color: isSaved(selected.placeId) ? "#000" : "#fff",
                      border: `1px solid ${isSaved(selected.placeId) ? "rgba(251,191,36,0.6)" : "rgba(255,255,255,0.2)"}`,
                    }}
                  >
                    <PinIcon size={13} fill={isSaved(selected.placeId) ? "#000" : "none"} color={isSaved(selected.placeId) ? "#000" : "#fff"} />
                    {isSaved(selected.placeId) ? t("hubp_pinned_btn") : t("util_pin")}
                  </button>
                </div>
              </div>

              <div className="scroll" style={{ flex: 1, overflowY: "auto", padding: "16px 20px", display: "flex", flexDirection: "column", gap: 16, minHeight: 0 }}>

                {/* Private server */}
                <div style={{ padding: "12px 14px", borderRadius: 12, background: "var(--g02)", border: `1px solid ${selected.privateServer ? "rgba(251,191,36,0.3)" : "var(--g05)"}` }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <div style={sectionLabel}>
                      <LockIcon size={11} color={selected.privateServer ? "var(--amber)" : "var(--t3)"} /> {t("util_private_server")}
                    </div>
                    {!psEditing && (
                      <button onClick={() => { setPsEditing(true); setPsInput(selected.privateServer || ""); }} style={{ background: "none", border: "none", color: "var(--t2)", fontSize: 11.5, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>
                        {selected.privateServer ? t("util_edit") : t("util_add")}
                      </button>
                    )}
                  </div>
                  {psEditing ? (
                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        autoFocus
                        className="field glass-input"
                        value={psInput}
                        onChange={e => setPsInput(e.target.value)}
                        onKeyDown={e => { if (e.key === "Enter") void handleSavePrivateServer(); if (e.key === "Escape") setPsEditing(false); }}
                        placeholder="https://www.roblox.com/share?code=...&type=Server"
                        style={{ flex: 1, padding: "8px 12px", fontSize: 11.5 }}
                      />
                      <SmallBtn label={t("cancel")} onClick={() => setPsEditing(false)} />
                      <SmallBtn label={t("save_settings")} onClick={() => void handleSavePrivateServer()} primary />
                    </div>
                  ) : (
                    <div style={{ fontSize: 11.5, color: selected.privateServer ? "var(--t2)" : "var(--t3)", fontFamily: selected.privateServer ? "monospace" : undefined, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {selected.privateServer || t("private_server_clear_desc")}
                    </div>
                  )}
                </div>

                {/* Live servers */}
                <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <div style={{ ...sectionLabel, flex: 1 }}>
                      <ServerIcon size={11} /> {t("util_live_servers")} {servers.length > 0 && <span style={{ color: "var(--amber)" }}>· {servers.length}</span>}
                    </div>
                    <div style={{ display: "flex", padding: 3, borderRadius: 9, background: "var(--g02)", border: "1px solid var(--g05)" }}>
                      {(["players", "ping"] as ServerSort[]).map(s => (
                        <button key={s} onClick={() => setServerSort(s)} style={{ padding: "3px 9px", borderRadius: 7, border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 10.5, fontWeight: 800, background: serverSort === s ? "var(--g08)" : "transparent", color: serverSort === s ? "var(--t1)" : "var(--t3)" }}>
                          {s === "players" ? t("util_sort_players") : t("util_sort_ping")}
                        </button>
                      ))}
                    </div>
                    <Tooltip content={t("util_refresh")} position="top">
                      <button onClick={() => setServerRefreshTick(n => n + 1)} aria-label={t("util_refresh")} className="sb-icon-btn" style={{ width: 28, height: 28 }}>
                        <RefreshIcon size={12} style={{ animation: loadingServers ? "spin 1s linear infinite" : "none" }} />
                      </button>
                    </Tooltip>
                  </div>

                  {loadingServers ? (
                    <EmptyState icon={<LoaderIcon size={16} style={{ animation: "spin 1s linear infinite" }} />} text={t("util_scanning")} />
                  ) : serverError ? (
                    <EmptyState icon={<ActivityIcon size={16} color="var(--t3)" />} text={serverError} />
                  ) : (
                    <div role="radiogroup" aria-label={t("util_live_servers")} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {sortedServers.map(srv => {
                        const on = selectedJobId === srv.job_id;
                        const max = srv.max_players || 1;
                        const fill = Math.min(100, Math.round((srv.active_players / max) * 100));
                        const pc = pingColor(srv.ping);
                        return (
                          <div
                            key={srv.job_id}
                            role="radio"
                            aria-checked={on}
                            tabIndex={0}
                            onClick={() => setSelectedJobId(on ? null : srv.job_id)}
                            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedJobId(on ? null : srv.job_id); } }}
                            style={{
                              display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 11, cursor: "pointer", outline: "none",
                              background: on ? "var(--g05)" : "var(--g02)", border: `1px solid ${on ? "var(--amber)" : "var(--g05)"}`,
                            }}
                          >
                            <span style={{ width: 16, height: 16, borderRadius: "50%", flexShrink: 0, border: `2px solid ${on ? "var(--amber)" : "var(--g15)"}`, background: on ? "var(--amber)" : "transparent", boxShadow: on ? "inset 0 0 0 3px var(--g02)" : "none" }} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 11.5 }}>
                                <span style={{ fontWeight: 800, color: "var(--t1)" }}>{srv.playing} {t("util_players")}</span>
                                <span style={{ fontFamily: "monospace", fontSize: 10, color: "var(--t3)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{srv.job_id.slice(0, 13)}…</span>
                              </div>
                              <div style={{ height: 4, borderRadius: 99, background: "var(--g06)", overflow: "hidden", marginTop: 6 }}>
                                <div style={{ width: `${fill}%`, height: "100%", borderRadius: 99, background: fill > 90 ? "var(--red)" : fill > 60 ? "var(--amber)" : "var(--green)" }} />
                              </div>
                            </div>
                            <div style={{ textAlign: "right", flexShrink: 0, width: 62 }}>
                              <div style={{ fontSize: 11.5, fontWeight: 800, color: pc, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5 }}>
                                <span style={{ width: 6, height: 6, borderRadius: "50%", background: pc }} />{srv.ping}ms
                              </div>
                              <div style={{ fontSize: 10, color: "var(--t3)", marginTop: 2 }}>{srv.fps} fps</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Launch bar */}
              <div style={{ padding: "14px 20px", borderTop: "1px solid var(--g05)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, background: "var(--g02)" }}>
                <div style={{ fontSize: 11.5, color: "var(--t2)", minWidth: 0 }}>
                  {selectedJobId
                    ? <>{t("util_joining")} <span style={{ color: "var(--amber)", fontFamily: "monospace" }}>{selectedJobId.slice(0, 12)}…</span></>
                    : t("util_new_server")}
                </div>
                <button
                  onClick={() => void handleLaunch()}
                  style={{
                    display: "flex", alignItems: "center", gap: 8, flexShrink: 0,
                    height: 40, padding: "0 22px", borderRadius: 11, border: "none", fontFamily: "inherit",
                    background: "var(--accent)", color: "#0a0a0a", fontSize: 13, fontWeight: 900, cursor: "pointer",
                    boxShadow: "0 4px 16px var(--g25)",
                  }}
                >
                  <PlayIcon size={13} color="#0a0a0a" />
                  {t("hubp_play_on_home")}
                </button>
              </div>
            </>
          )}
        </div>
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
        display: "flex", alignItems: "center", gap: 11, padding: "8px 9px", borderRadius: 11, cursor: "pointer", outline: "none",
        background: selected ? "var(--g06)" : hov ? "var(--g03)" : "transparent",
        border: `1px solid ${selected ? "var(--g10)" : "transparent"}`,
      }}
    >
      <div style={{ width: 42, height: 42, borderRadius: 10, overflow: "hidden", flexShrink: 0, border: "1px solid var(--g06)" }}>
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

function EmptyState({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, padding: "36px 18px", textAlign: "center", color: "var(--t3)" }}>
      <div style={{ width: 40, height: 40, borderRadius: 12, background: "var(--g03)", border: "1px solid var(--g06)", display: "flex", alignItems: "center", justifyContent: "center" }}>{icon}</div>
      <div style={{ fontSize: 12, lineHeight: 1.5, maxWidth: 260, overflowWrap: "anywhere" }}>{text}</div>
    </div>
  );
}

function SmallBtn({ label, onClick, primary }: { label: string; onClick: () => void; primary?: boolean }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: "0 14px", height: 34, borderRadius: 9, fontSize: 11.5, fontWeight: 800, cursor: "pointer", fontFamily: "inherit",
        border: primary ? "none" : "1px solid var(--g08)",
        background: primary ? "var(--accent)" : "var(--g03)", color: primary ? "#0a0a0a" : "var(--t2)",
      }}
    >
      {label}
    </button>
  );
}

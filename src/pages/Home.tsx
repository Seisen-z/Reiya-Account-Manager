import { AccountLimitLink, isFreeAccountLimit } from "../components/AccountLimitLink";
import { useAccountLauncher, useObservedLaunchSessions } from "../lib/useAccountLauncher";
import { useState, useEffect, useMemo, useRef, useCallback, lazy, Suspense } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { CATALOG, placeIdForCatalogUniverse } from "../data/catalog";
import { useNavigate, useLocation } from "react-router-dom";
import { useLanguage } from "../context/LanguageContext";
import { useSessions } from "../context/SessionsContext";
import { PRESETS, type Perf } from "../lib/performance";
import {
  GamepadIcon,
  LockIcon,
  XIcon,
  PlayIcon,
  PinIcon,
} from "../components/Icons";
import { AccountSidebar } from "../components/AccountSidebar";
import NowPlaying from "../components/NowPlaying";
import { LaunchAgain, useLaunchHistory, type LaunchRecord } from "../components/LaunchAgain";
const SingleCookieImportModal = lazy(() => import("../components/SingleCookieImportModal").then(m => ({ default: m.SingleCookieImportModal })));
const BulkCookieImportModal = lazy(() => import("../components/BulkCookieImportModal").then(m => ({ default: m.BulkCookieImportModal })));
const ComboImportModal = lazy(() => import("../components/ComboImportModal").then(m => ({ default: m.ComboImportModal })));
const PlayStatsModal = lazy(() => import("../components/PlayStatsModal").then(m => ({ default: m.PlayStatsModal })));
const PrivateServerSetupModal = lazy(() => import("../components/PrivateServerSetupModal").then(m => ({ default: m.PrivateServerSetupModal })));
const RemoveGameConfirmModal = lazy(() => import("../components/RemoveGameConfirmModal").then(m => ({ default: m.RemoveGameConfirmModal })));
const SetAccountGroupModal = lazy(() => import("../components/SetAccountGroupModal").then(m => ({ default: m.SetAccountGroupModal })));
const AccountConfigSidebarModal = lazy(() => import("../components/AccountConfigSidebarModal").then(m => ({ default: m.AccountConfigSidebarModal })));
const AccountDetailsDumpModal = lazy(() => import("../components/AccountDetailsDumpModal").then(m => ({ default: m.AccountDetailsDumpModal })));
const SavePasswordPromptModal = lazy(() => import("../components/SavePasswordPromptModal").then(m => ({ default: m.SavePasswordPromptModal })));
import { HomeHeaderBar } from "../components/HomeHeaderBar";
import { LaunchBar } from "../components/LaunchBar";
import { LaunchGroupDialog, LaunchGroups } from "../components/LaunchGroups";
import { useLaunchGroups, type LaunchGroup } from "../lib/launchGroups";
import { isWrappedSeason, openReiyaWrapped, recapYear, recordAfkSave, recordLaunchGroupUse } from "../lib/recap";
import { explainLaunchError, type LaunchFix } from "../lib/launchErrors";
import { openLoginWindow, useRelogin } from "../lib/relogin";
import { useRemoveAccounts } from "../lib/useRemoveAccounts";
import { useToast } from "../components/Toast";
import { PinnedGamesSection } from "../components/PinnedGamesSection";
import { useSavedGames } from "../context/SavedGamesContext";
import { RecentGamesSection } from "../components/RecentGamesSection";
import Tooltip from "../components/ui/Tooltip";
import { useConfirm } from "../components/ConfirmDialog";
import { GameIcon } from "../components/GameIcon";
import { GameSearchBox, type GameSearchResult } from "../components/GameSearchBox";

/* â"€â"€ Types â"€â"€ */
export interface Account {
  user_id: number;
  username: string;
  display_name: string;
  avatar_url: string;
  is_favorite: boolean;
  cookie_status: string;
  status_reason?: string | null;
  last_launched_at: string | null;
  last_played_game: string;
  notes: string;
  tags: string[];
  default_place_id: string;
  default_game_name: string;
  safe_launch_enabled: boolean;
  auto_rejoin_enabled: boolean;
  launch_cooldown_seconds: number;
  launch_preset_name: string;
  default_private_server: string;
  launcher_preference: string;
  launch_delay_seconds: number;
  has_password?: boolean;
  group?: string;
}

export interface Session {
  pid: number;
  user_id: number | null;
  username: string | null;
  avatar_url: string | null;
  game_name: string | null;
  start_time: string | null;
}

export interface EventEntry {
  timestamp: string;
  kind: string;
  user_id: number | null;
  username: string | null;
  avatar_url: string | null;
  detail: string;
}

export interface SessionRecord {
  username: string;
  user_id: number;
  avatar_url: string;
  game_name: string;
  place_id: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
}

export interface RecentGame {
  placeId: string;
  name: string;
  creator: string;
  iconUrl: string;
  playedAt?: string;
  privateServer?: string;
}

export interface BulkAddResult {
  preview: string;
  success: boolean;
  username: string | null;
  error: string | null;
}

/* â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â• */
/* ── Cache for instant page transitions ── */
interface HomeCache {
  accounts: Account[];
  sessions: Session[];
  events: EventEntry[];
  sessionHistory: SessionRecord[];
  recentGames: RecentGame[];
  thumbs: Record<string, string>;
  initialized: boolean;
}

const homeCache: HomeCache = {
  accounts: [],
  sessions: [],
  events: [],
  sessionHistory: [],
  recentGames: [],
  thumbs: {},
  initialized: false,
};

/** Where a launch goes. Without a place it opens the Roblox app. */
interface LaunchTarget {
  placeId: string | null;
  jobId?: string | null;
  accessCode?: string | null;
  gameName: string | null;
  appMode?: boolean;
}

/** Why a launch did not work, and the accounts it concerns. */
export interface LaunchIssue { text: string; fix: LaunchFix | null; accounts: Account[]; retry?: () => void }

export default function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useLanguage();
  const confirmDialog = useConfirm();
  const [accounts,       setAccounts]     = useState<Account[]>(() => homeCache.accounts);
  const { sessions, refreshSessions } = useSessions();
  const [, setEvents] = useState<EventEntry[]>(() => homeCache.events);
  const [sessionHistory, setSessionHistory] = useState<SessionRecord[]>(() => homeCache.sessionHistory);
  const [recentGames,    setRecentGames]    = useState<RecentGame[]>(() => homeCache.recentGames);
  const [thumbs,         setThumbs]         = useState<Record<string, string>>(() => homeCache.thumbs);
  const [initialLoading, setInitialLoading] = useState<boolean>(() => !homeCache.initialized);
  const [, setThumbsLoading]  = useState(true);

  // Play stats modal state & computations
  const [showPlayStats, setShowPlayStats] = useState(false);
  const [bulkChecking, setBulkChecking] = useState(false);
  const wrapYr = recapYear();
  const [wrapBannerDismissed, setWrapBannerDismissed] = useState(
    () => localStorage.getItem(`reiya_wrapped_banner_${wrapYr}`) === "dismissed",
  );

  const playStatsData = useMemo(() => {
    if (sessionHistory.length === 0) {
      return {
        totalSessions: 0,
        totalPlayTime: "0m",
        topAccount: "-",
        byAccount: [],
        byGame: []
      };
    }

    const totalSessions = sessionHistory.length;
    const totalMin = sessionHistory.reduce((sum, r) => sum + r.duration_minutes, 0);
    const totalPlayTime = totalMin < 60 ? `${totalMin}m` : `${Math.floor(totalMin / 60)}h ${totalMin % 60}m`;

    const accountGroups: Record<string, { sessions: number; minutes: number }> = {};
    const gameGroups: Record<string, { sessions: number; minutes: number }> = {};

    for (const r of sessionHistory) {
      const u = r.username || "(Unknown)";
      if (!accountGroups[u]) accountGroups[u] = { sessions: 0, minutes: 0 };
      accountGroups[u].sessions++;
      accountGroups[u].minutes += r.duration_minutes;

      const g = r.game_name || "(Unknown)";
      if (!gameGroups[g]) gameGroups[g] = { sessions: 0, minutes: 0 };
      gameGroups[g].sessions++;
      gameGroups[g].minutes += r.duration_minutes;
    }

    const formatTime = (mins: number) => mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;

    const accList = Object.entries(accountGroups)
      .map(([name, data]) => ({ name, sessions: data.sessions, minutes: data.minutes }))
      .sort((a, b) => b.minutes - a.minutes);

    const maxAccMin = accList[0]?.minutes || 1;
    const byAccount = accList.map((x, i) => ({
      rank: i + 1,
      name: x.name,
      sessionsLabel: `${x.sessions} ${x.sessions === 1 ? t("session") : t("sessions_plural")}`,
      timeText: formatTime(x.minutes),
      pct: Math.round((x.minutes / maxAccMin) * 100),
    }));

    const gameList = Object.entries(gameGroups)
      .map(([name, data]) => ({ name, sessions: data.sessions, minutes: data.minutes }))
      .sort((a, b) => b.minutes - a.minutes);

    const maxGameMin = gameList[0]?.minutes || 1;
    const byGame = gameList.map((x, i) => ({
      rank: i + 1,
      name: x.name,
      sessionsLabel: `${x.sessions} ${x.sessions === 1 ? t("session") : t("sessions_plural")}`,
      timeText: formatTime(x.minutes),
      pct: Math.round((x.minutes / maxGameMin) * 100),
    }));

    const topAccount = accList[0]?.name ?? "-";

    return {
      totalSessions,
      totalPlayTime,
      topAccount,
      byAccount,
      byGame
    };
  }, [sessionHistory]);

  const [cookieCheckError, setCookieCheckError] = useState(false);

  const handleBulkCookieCheck = async () => {
    if (bulkChecking) return;
    setBulkChecking(true);
    setCookieCheckError(false);
    let okCount = 0;
    let expiredCount = 0;
    let bannedCount = 0;
    let failedCount = 0;
    let firstError = "";
    try {
      for (let i = 0; i < accounts.length; i++) {
        if (i > 0) await new Promise(r => setTimeout(r, 150));
        const acc = accounts[i];
        const res = await handleCheckCookie(acc.user_id, true);
        if (res.account) {
          if (res.account.cookie_status === "Valid") okCount++;
          else if (res.account.cookie_status === "Banned") bannedCount++;
          else expiredCount++;
        } else {
          failedCount++;
          if (!firstError && res.error) firstError = res.error;
        }
      }
      const parts = [t("ui_of_logins_working").replace("{1}", String(okCount)).replace("{2}", String(accounts.length))];
      if (expiredCount > 0) parts.push(`${expiredCount} ${t("expired_suffix")}`);
      if (bannedCount > 0) parts.push(`${bannedCount} ${t("accp_banned")}`);
      if (failedCount > 0) parts.push(`${failedCount} ${t("acc_status_check_failed").toLowerCase()}`);
      const summary = parts.join(" · ");
      if (bannedCount > 0 || failedCount > 0) {
        toast.warning(firstError ? `${summary} (${firstError})` : summary);
      } else if (expiredCount > 0) {
        toast.warning(summary);
      } else {
        toast.success(summary);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setBulkChecking(false);
      setCookieCheckError(expiredCount > 0 || bannedCount > 0 || failedCount > 0);
    }
  };

  // Launch state
  const [selAccount,      setSelAccount]      = useState<number | null>(null);
  const [multiSelected,   setMultiSelected]   = useState<Set<number>>(new Set());
  const toggleMultiSelect = (userId: number) => {
    setMultiSelected(prev => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId); else next.add(userId);
      return next;
    });
  };
  const [launchPlaceId,   setLaunchPlaceId]   = useState("");  // selected placeId (from recent or manual)
  const [jobId,           setJobId]           = useState("");
  const [accessCode,      setAccessCode]      = useState("");
  const [useBootstrapper, setUseBootstrapper] = useState<boolean>(() => {
    return localStorage.getItem("reiya_use_bootstrapper") === "true";
  });
  const { launchAccount, launchingAccounts, launchFeedback, retryLaunch } = useAccountLauncher();
  const [bulkLaunching, setBulkLaunching] = useState(false);
  const [accountMenu, setAccountMenu] = useState<{
    x: number;
    y: number;
    account: Account;
  } | null>(null);
  const [launchIssue, setLaunchIssue] = useState<LaunchIssue | null>(null);
  const { groups: launchGroups, save: saveGroup, remove: deleteGroup } = useLaunchGroups();
  const [groupDialog, setGroupDialog] = useState<{ group: LaunchGroup; isNew: boolean } | null>(null);

  // Add account
  const [addMenu,       setAddMenu]       = useState(false);
  const addMenuRef                        = useRef<HTMLDivElement>(null);
  const [showSingle,    setShowSingle]    = useState(false);   // single cookie modal
  const [showBulk,      setShowBulk]      = useState(false);   // bulk import modal
  const [addCookie,     setAddCookie]     = useState("");
  const [adding,        setAdding]        = useState(false);
  const [addError,      setAddError]      = useState("");
  const [bulkText,      setBulkText]      = useState("");
  const [bulkAdding,    setBulkAdding]    = useState(false);
  const [bulkResults,   setBulkResults]   = useState<BulkAddResult[]>([]);

  // User:Pass modal
  const [showUserPass,   setShowUserPass]   = useState(false);
  const [comboText,      setComboText]      = useState("");
  const [loginLoading,   setLoginLoading]   = useState(false);
  const [loginError,     setLoginError]     = useState("");

  // Cookie-check state per account
  const [checkingCookie, setCheckingCookie] = useState<Record<number, boolean>>({});

  // Custom dialog modals
  const [privateServerModal, setPrivateServerModal] = useState<{ placeId: string, name: string, currentValue: string } | null>(null);
  const [privateServerInput, setPrivateServerInput] = useState("");
  const [deleteConfirmModal, setDeleteConfirmModal] = useState<{ placeId: string, name: string } | null>(null);

  // Account Configuration Sidebar Modal State (keyed by ID so live checks/edits reflect immediately)
  const [configSidebarUserId, setConfigSidebarUserId] = useState<number | null>(null);
  const configSidebarAccount = useMemo(
    () => (configSidebarUserId !== null ? accounts.find(a => a.user_id === configSidebarUserId) ?? null : null),
    [accounts, configSidebarUserId],
  );

  // Dump Details Modal State
  const [dumpAccount, setDumpAccount] = useState<Account | null>(null);

  // Health check status & transient check error per account
  const [healthStatus, setHealthStatus] = useState<Record<number, "checking" | "valid" | "invalid" | "banned" | "error" | "unknown">>({});
  const [checkErrors, setCheckErrors] = useState<Record<number, string>>({});
  const healthCheckedRef = useRef(false);

  // Group modal
  const [groupModal, setGroupModal] = useState<{ account: Account } | null>(null);
  const [groupInput, setGroupInput] = useState("");

  // Home QoL state
  const [accSearch,  setAccSearch]  = useState("");
  const [accFilter,  setAccFilter]  = useState<"all" | "valid" | "favorites">("all");
  const [accGroup,   setAccGroup]   = useState<string | null>(null);
  const toast = useToast();
  const showToast = useCallback((msg: string, type: "success" | "error" | "info" = "info") => toast[type](msg), [toast]);
  const relogin = useRelogin();
  const removeAccounts = useRemoveAccounts();

  const [launchHistory, pushLaunch] = useLaunchHistory();

  // Feature 9: Pinned games — backed by the shared SavedGamesContext so Home
  // and the Utilities page always agree on what's pinned (they used to keep
  // separate, unsynced localStorage lists).
  const { savedGames, toggleSaved, moveSaved } = useSavedGames();
  const pinnedGames = useMemo(() => savedGames.map(g => g.placeId), [savedGames]);
  const togglePinGame = useCallback((g: RecentGame) => {
    toggleSaved({ placeId: g.placeId, name: g.name, creator: g.creator, iconUrl: g.iconUrl, privateServer: g.privateServer });
  }, [toggleSaved]);

  // Feature 5: Refs for arrow key navigation
  const selAccountRef = useRef<number|null>(null);
  const flatAccountsRef = useRef<Account[]>([]);

  // Feature 2: Ref for launchPlaceId (to avoid stale closure in selAccount effect)
  const launchPlaceIdRef = useRef(launchPlaceId);

  // Feature 6: Game search state
  const [gameSearch, setGameSearch] = useState("");


  // Feature 4: Checking state for re-validate button
  const [reValidating, setReValidating] = useState(false);
  const [savePasswordPrompt, setSavePasswordPrompt] = useState<{ userId: number; username: string } | null>(null);
  const [savePasswordInput, setSavePasswordInput] = useState("");

  /* â"€â"€ Load on mount, poll sessions â"€â"€ */
  useEffect(() => {
    async function load() {
      const [accs, evts, hist, recents, settingsData] = await Promise.all([
        invoke<Account[]>("get_accounts").catch(() => [] as Account[]),
        invoke<EventEntry[]>("get_event_log").catch(() => [] as EventEntry[]),
        invoke<SessionRecord[]>("get_session_history").catch(() => [] as SessionRecord[]),
        invoke<RecentGame[]>("get_recent_games").catch(() => [] as RecentGame[]),
        invoke<any>("get_settings").catch(() => ({})),
      ]);
      setAccounts(accs);
      setEvents(evts);
      setSessionHistory(hist);
      setRecentGames(recents);

      // Store in memory cache for instant page returns
      homeCache.accounts = accs;
      homeCache.events = evts;
      homeCache.sessionHistory = hist;
      homeCache.recentGames = recents;
      homeCache.initialized = true;
      setInitialLoading(false);

      // Sync bootstrapper from global settings
      if (settingsData && settingsData.UseBootstrapperLaunch !== undefined) {
        setUseBootstrapper(settingsData.UseBootstrapperLaunch);
        localStorage.setItem("reiya_use_bootstrapper", settingsData.UseBootstrapperLaunch ? "true" : "false");
      }

      // Sync language from settings
      if (settingsData && settingsData.Language) {
        localStorage.setItem("reiya_language", settingsData.Language);
      }

      // Restore last selected account, fall back to first account
      const lastAccId = Number(localStorage.getItem("reiya_last_account"));
      const restoredAcc = lastAccId && accs.find(a => a.user_id === lastAccId) ? lastAccId : accs[0]?.user_id ?? null;
      if (restoredAcc !== null) setSelAccount(restoredAcc);
      // Restore last selected game
      let lastPlace = localStorage.getItem("reiya_last_place_id");
      const fixedPlace = lastPlace ? placeIdForCatalogUniverse(lastPlace) : null; // old Hub saved a universe ID
      if (fixedPlace) { lastPlace = fixedPlace; localStorage.setItem("reiya_last_place_id", fixedPlace); }
      if (lastPlace) setLaunchPlaceId(lastPlace);
    }
    load();

    // Listen for session status changes to reload statistics and sessions dynamically
    let active = true;
    let unlisten: (() => void) | null = null;
    let unlistenAccounts: (() => void) | null = null;
    const setupListener = async () => {
      const u1 = await listen("session-status-changed", () => {
        Promise.all([
          invoke<EventEntry[]>("get_event_log").catch(() => []),
          invoke<SessionRecord[]>("get_session_history").catch(() => []),
          invoke<RecentGame[]>("get_recent_games").catch(() => []),
        ]).then(([evts, hist, recents]) => {
          setEvents(evts);
          setSessionHistory(hist);
          setRecentGames(recents);
        });
      });
      if (!active) { u1(); return; }
      unlisten = u1;

      const u2 = await listen("accounts-updated", () => {
        refreshAccounts();
      });
      if (!active) { u2(); return; }
      unlistenAccounts = u2;
    };
    setupListener();

    // Keyboard shortcuts
    const handleKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      // Enter on a focused button presses that button instead.
      if (e.key === "Enter" && tag !== "BUTTON" && tag !== "A") {
        e.preventDefault();
        // Trigger launch via a custom event the launch button can listen to
        document.dispatchEvent(new CustomEvent("reiya-launch-shortcut"));
      }
      if (e.key === "Escape") {
        setAccSearch("");
      }
      // Feature 5: Arrow key navigation in account list
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const flat = flatAccountsRef.current;
        if (flat.length === 0) return;
        const cur = selAccountRef.current;
        const idx = flat.findIndex(a => a.user_id === cur);
        let next: number;
        if (e.key === "ArrowDown") {
          next = idx < flat.length - 1 ? idx + 1 : 0;
        } else {
          next = idx > 0 ? idx - 1 : flat.length - 1;
        }
        const nextId = flat[next].user_id;
        setSelAccount(nextId);
        localStorage.setItem("reiya_last_account", String(nextId));
      }
    };
    document.addEventListener("keydown", handleKey);

    return () => {
      active = false;
      if (unlisten) unlisten();
      if (unlistenAccounts) unlistenAccounts();
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  // Fetch catalog game icons. The backend looks them up by universe ID,
  // so convert the result back to place IDs (which is how thumbs are keyed).
  useEffect(() => {
    invoke<Record<string, string>>("fetch_thumbnails", { placeIds: CATALOG.map(g => g.universeId) })
      .then(byUniverse => {
        const byPlace: Record<string, string> = {};
        for (const g of CATALOG) if (byUniverse[g.universeId]) byPlace[g.placeId] = byUniverse[g.universeId];
        setThumbs(prev => ({ ...byPlace, ...prev }));
      })
      .catch(() => {});
  }, []);

  // When recentGames is empty but we have session history, reconstruct from sessions
  useEffect(() => {
    if (recentGames.length > 0 || sessionHistory.length === 0) return;
    const seen = new Set<string>();
    const synthetic: RecentGame[] = [];
    for (const r of [...sessionHistory].reverse()) {
      if (!r.place_id || seen.has(r.place_id)) continue;
      seen.add(r.place_id);
      synthetic.push({
        placeId: r.place_id,
        name: r.game_name || `Place ${r.place_id}`,
        creator: "",
        iconUrl: "",
        playedAt: r.start_time,
      });
    }
    if (synthetic.length > 0) setRecentGames(synthetic.slice(0, 36));
  }, [recentGames, sessionHistory]);

  // Fetch thumbnails for all known place IDs (recent games + session history)
  useEffect(() => {
    const fromRecent = recentGames.map(r => r.placeId);
    const fromHistory = sessionHistory.map(r => r.place_id).filter(Boolean);
    const placeIds = [...new Set([...fromRecent, ...fromHistory])].filter(Boolean);
    if (placeIds.length === 0) { setThumbsLoading(false); return; }
    invoke<Record<string, string>>("fetch_place_thumbnails", { placeIds })
      .then(map => setThumbs(prev => ({ ...prev, ...map })))
      .catch(() => {})
      .finally(() => setThumbsLoading(false));
  }, [recentGames, sessionHistory]);

  useEffect(() => {
    if (location.state && typeof location.state === "object") {
      const state = location.state as { placeId?: string; jobId?: string; userId?: number; launchGroup?: string };
      if (state.placeId) {
        setLaunchPlaceId(state.placeId);
        localStorage.setItem("reiya_last_place_id", state.placeId);
      }
      if (state.jobId !== undefined) {
        setJobId(state.jobId || "");
      }
      if (state.userId) {
        setSelAccount(state.userId);
        localStorage.setItem("reiya_last_account", String(state.userId));
      }
      if (state.launchGroup) setPendingGroup(state.launchGroup);
      invoke<RecentGame[]>("get_recent_games")
        .then(setRecentGames)
        .catch(() => {});
      navigate(".", { replace: true, state: null });
    }
  }, [location.state]);

  // Per-account game history helpers
  const getAccGameHistory = useCallback((userId: number): RecentGame[] => {
    try { return JSON.parse(localStorage.getItem(`reiya_acc_games_${userId}`) ?? "[]"); }
    catch { return []; }
  }, []);

  const pushAccGameHistory = useCallback((userId: number, game: RecentGame) => {
    const prev = getAccGameHistory(userId).filter(g => g.placeId !== game.placeId);
    localStorage.setItem(`reiya_acc_games_${userId}`, JSON.stringify([game, ...prev].slice(0, 10)));
  }, [getAccGameHistory]);

  // Tray: when user clicks an account in the system tray, select it
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    listen<number>("tray-account-selected", (event) => {
      setSelAccount(event.payload);
      localStorage.setItem("reiya_last_account", String(event.payload));
      setLaunchIssue(null);
    }).then(fn => {
      if (!active) fn();
      else unlisten = fn;
    });
    return () => { active = false; if (unlisten) unlisten(); };
  }, []);

  // Background health check — runs once when accounts first load
  useEffect(() => {
    if (accounts.length === 0 || healthCheckedRef.current) return;
    healthCheckedRef.current = true;
    const queue = [...accounts];
    const MAX_PARALLEL = 2;
    const worker = async () => {
      let checkedAny = false;
      for (let acc = queue.shift(); acc; acc = queue.shift()) {
        if (checkedAny) await new Promise(r => setTimeout(r, 120));
        checkedAny = true;
        const userId = acc.user_id;
        setHealthStatus(prev => ({ ...prev, [userId]: "checking" }));
        try {
          const res = await invoke<{ account: Account; check_error: string | null }>("check_account_health", { userId });
          setAccounts(prev => {
            const next = prev.map(a => a.user_id === userId ? res.account : a);
            homeCache.accounts = next;
            return next;
          });
          if (res.check_error) {
            setCheckErrors(prev => ({ ...prev, [userId]: res.check_error! }));
            setHealthStatus(prev => ({ ...prev, [userId]: "error" }));
          } else {
            setCheckErrors(prev => { if (!(userId in prev)) return prev; const n = { ...prev }; delete n[userId]; return n; });
            const st = res.account.cookie_status.toLowerCase();
            const health = st === "valid" ? "valid" : st === "banned" ? "banned" : st === "expired" || st === "invalid" ? "invalid" : "unknown";
            setHealthStatus(prev => ({ ...prev, [userId]: health }));
          }
        } catch (err) {
          setCheckErrors(prev => ({ ...prev, [userId]: String(err) }));
          setHealthStatus(prev => ({ ...prev, [userId]: "error" }));
        }
      }
    };
    const workers = Math.min(MAX_PARALLEL, queue.length); // compute first: each worker shifts from the queue immediately
    for (let i = 0; i < workers; i++) void worker();
  }, [accounts.length]);

  // A login check that found an account expired/banned/failed saves its state. If the saved
  // status later says "Valid" again (the account was logged in again), clear the old failure.
  useEffect(() => {
    setHealthStatus(prev => {
      let next = prev;
      for (const acc of accounts) {
        if (acc.cookie_status === "Valid" && (prev[acc.user_id] === "invalid" || prev[acc.user_id] === "banned")) {
          if (next === prev) next = { ...prev };
          delete next[acc.user_id];
        }
      }
      return next;
    });
  }, [accounts]);

  // Pre-fill accessCode when launchPlaceId changes
  const prevLaunchPlaceIdRef = useRef("");
  useEffect(() => {
    if (launchPlaceId && launchPlaceId !== prevLaunchPlaceIdRef.current) {
      const game = recentGames.find(g => g.placeId === launchPlaceId);
      if (game) {
        setAccessCode(game.privateServer || "");
      } else {
        setAccessCode("");
      }
    }
    prevLaunchPlaceIdRef.current = launchPlaceId;
  }, [launchPlaceId, recentGames]);

  /* â"€â"€ Derived â"€â"€ */
  const validCookies = accounts.filter(a => a.cookie_status === "Valid").length;

  const activeUserIds = useMemo(() => new Set(
    sessions.map(session => session.user_id).filter((id): id is number => id !== null),
  ), [sessions]);
  useObservedLaunchSessions(activeUserIds, launchFeedback);
  const activeGames = useMemo(() => {
    const map = new Map<number, string>();
    for (const s of sessions) if (s.user_id !== null && s.game_name) map.set(s.user_id, s.game_name);
    return map;
  }, [sessions]);


  // Accounts grouped by group name for the left panel
  const accGroups = useMemo(() => {
    const PRESET_ORDER = ["Main", "Alts", "Trading", "Farming"];
    const seen = Array.from(new Set(accounts.map(a => a.group?.trim()).filter((g): g is string => !!g)));
    return seen.sort((a, b) => {
      const ai = PRESET_ORDER.indexOf(a);
      const bi = PRESET_ORDER.indexOf(b);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [accounts]);

  // Reset accGroup if the group no longer exists
  useEffect(() => {
    if (accGroup !== null && !accGroups.includes(accGroup)) setAccGroup(null);
  }, [accGroups, accGroup]);

  // Your own account order (drag & drop). Shared with the Accounts page's "my order" sort.
  const [accountOrder, setAccountOrder] = useState<number[]>(() => {
    try { const v = JSON.parse(localStorage.getItem("reiya_account_order") || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
  });
  const byAccountOrder = useCallback((list: Account[]) => {
    const pos = new Map(accountOrder.map((id, i) => [id, i]));
    // Accounts not in the saved order keep their place after the ordered ones (stable sort)
    return [...list].sort((a, b) => (pos.get(a.user_id) ?? Infinity) - (pos.get(b.user_id) ?? Infinity));
  }, [accountOrder]);

  const groupedAccounts = useMemo(() => {
    const q = accSearch.toLowerCase();
    const filtered = byAccountOrder(accounts).filter(acc => {
      const matchSearch = !q || acc.username.toLowerCase().includes(q) || (acc.display_name || "").toLowerCase().includes(q);
      const matchFilter = accFilter === "all" || (accFilter === "valid" && acc.cookie_status === "Valid") || (accFilter === "favorites" && acc.is_favorite);
      const matchGroup = accGroup === null || (acc.group?.trim() || "") === accGroup;
      return matchSearch && matchFilter && matchGroup;
    });
    // Pinned accounts first (stable), matching the sidebar's "Pinned" section so arrow keys follow screen order
    const ordered = accFilter === "all"
      ? [...filtered.filter(a => a.is_favorite), ...filtered.filter(a => !a.is_favorite)]
      : filtered;
    return [["", ordered]] as [string, Account[]][];
  }, [accounts, accSearch, accFilter, accGroup, byAccountOrder]);

  /** Drag & drop: move `srcId` to where `targetId` is, and remember the order. */
  const moveAccount = useCallback((srcId: number, targetId: number) => {
    if (srcId === targetId) return;
    const base = byAccountOrder(accounts).map(a => a.user_id);
    const from = base.indexOf(srcId);
    const to = base.indexOf(targetId);
    if (from < 0 || to < 0) return;
    base.splice(from, 1);
    base.splice(to, 0, srcId);
    setAccountOrder(base);
    try { localStorage.setItem("reiya_account_order", JSON.stringify(base)); } catch { /* ignore */ }
  }, [accounts, byAccountOrder]);

  // Feature 5: Keep selAccountRef up to date
  useEffect(() => { selAccountRef.current = selAccount; }, [selAccount]);
  // Feature 5: Keep flatAccountsRef up to date (after groupedAccounts is declared)
  useEffect(() => {
    flatAccountsRef.current = groupedAccounts.flatMap(([, accs]) => accs);
  }, [groupedAccounts]);

  // Feature 2: Keep launchPlaceIdRef up to date
  useEffect(() => { launchPlaceIdRef.current = launchPlaceId; }, [launchPlaceId]);

  // Feature 2: Auto-populate game when selecting an account
  useEffect(() => {
    if (selAccount === null) return;
    const account = accounts.find(a => a.user_id === selAccount);
    if (account && account.default_place_id && !launchPlaceIdRef.current) {
      setLaunchPlaceId(account.default_place_id);
      localStorage.setItem("reiya_last_place_id", account.default_place_id);
    }
    if (account?.default_private_server) setAccessCode(account.default_private_server);
  }, [selAccount, accounts]);

  // Per-account game options: show account-specific history first, then global recents
  const accountGameOptions = useMemo(() => {
    if (selAccount === null) return recentGames;
    const accHistory = getAccGameHistory(selAccount);
    const accIds = new Set(accHistory.map(g => g.placeId));
    const rest = recentGames.filter(g => !accIds.has(g.placeId));
    return [...accHistory, ...rest];
  }, [selAccount, recentGames, getAccGameHistory]);

  // Launch derived
  const launchGame            = recentGames.find(g => g.placeId === launchPlaceId.trim());

  // Handle right-click context menu to set/edit private server URL or code via custom modal
  const handleGameContextMenu = (e: React.MouseEvent, g: RecentGame) => {
    e.preventDefault();
    setPrivateServerInput(g.privateServer || "");
    setPrivateServerModal({
      placeId: g.placeId,
      name: g.name,
      currentValue: g.privateServer || ""
    });
  };

  const handleAccountContextMenu = (e: React.MouseEvent, a: Account) => {
    e.preventDefault();
    setAccountMenu({
      x: e.clientX,
      y: e.clientY,
      account: a,
    });
  };

  const handleSavePrivateServer = async () => {
    if (!privateServerModal) return;
    const { placeId } = privateServerModal;
    const trimmed = privateServerInput.trim();
    const value = trimmed === "" ? null : trimmed;
    try {
      await invoke("set_private_server", { placeId, privateServer: value });
      const recents = await invoke<RecentGame[]>("get_recent_games").catch(() => []);
      setRecentGames(recents);
      if (launchPlaceId === placeId) {
        setAccessCode(value || "");
      }
      setPrivateServerModal(null);
    } catch (err) {
      showToast(t("ui_failed_to_save_private_server").replace("{1}", String(err)), "error");
    }
  };

  const handleConfirmDeleteGame = async () => {
    if (!deleteConfirmModal) return;
    const { placeId } = deleteConfirmModal;
    try {
      await invoke("remove_recent_game", { placeId });
      const recents = await invoke<RecentGame[]>("get_recent_games").catch(() => []);
      setRecentGames(recents);
      if (launchPlaceId === placeId) {
        setLaunchPlaceId("");
        setAccessCode("");
      }
      setDeleteConfirmModal(null);
    } catch (err) {
      showToast(t("ui_failed_to_remove_game").replace("{1}", String(err)), "error");
    }
  };

  const handleSaveGroup = async () => {
    if (!groupModal) return;
    await invoke("set_account_group", { userId: groupModal.account.user_id, group: groupInput });
    await refreshAccounts();
    setGroupModal(null);
  };

  const handleCopyDumpDetails = async () => {
    if (!dumpAccount) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(dumpAccount, null, 2));
      showToast(t("copied"), "success");
    } catch (err) {
      showToast(t("ui_failed_to_copy_details").replace("{1}", String(err)), "error");
    }
  };

  const handleSavePasswordSubmit = async () => {
    if (!savePasswordPrompt) return;
    if (savePasswordInput.trim()) {
      try {
        await invoke("save_account_password", { userId: savePasswordPrompt.userId, password: savePasswordInput.trim() });
        setAccounts(prev => prev.map(a => a.user_id === savePasswordPrompt.userId ? { ...a, has_password: true } : a));
        showToast(t("ui_password_saved"), "success");
      } catch (err) {
        showToast(t("ui_failed_to_save_password").replace("{1}", String(err)), "error");
        return; // keep the prompt open so the user can retry
      }
    }
    setSavePasswordPrompt(null);
  };

  // Enter key in the prompt: same as clicking Save, but ignore an empty field
  const handleSavePasswordEnter = async () => {
    if (!savePasswordPrompt || !savePasswordInput.trim()) return;
    await handleSavePasswordSubmit();
  };
  const effectivePlaceId      = launchPlaceId.trim() || null;
  const effectiveGameName     = launchGame?.name ?? (launchPlaceId.trim() ? `Place ${launchPlaceId.trim()}` : null);
  const launchThumb           = launchPlaceId ? (thumbs[launchPlaceId] ?? null) : null;
  const selectedAccountIsActive = selAccount !== null && activeUserIds.has(selAccount);

  const handlePastePlaceId = async () => {
    try {
      const clip = await readText();
      if (clip) {
        const match = clip.match(/\d{6,}/);
        const id = match ? match[0] : clip.trim();
        setLaunchPlaceId(id);
        localStorage.setItem("reiya_last_place_id", id);
        setLaunchIssue(null);
      }
    } catch { }
  };

  /* â"€â"€ Handlers â"€â"€ */
  const refreshAccounts = async () => {
    const [accs, evts] = await Promise.all([
      invoke<Account[]>("get_accounts").catch(() => [] as Account[]),
      invoke<EventEntry[]>("get_event_log").catch(() => [] as EventEntry[]),
    ]);
    setAccounts(accs);
    setEvents(evts);
  };

  const handleOpenCookieMenu = async () => {
    setAddMenu(false);
    try {
      const clip = await readText();
      if (clip && clip.includes(".ROBLOSECURITY")) {
        if (await confirmDialog({
          title: t("ui_import_the_cookie_from_your_clipboard"),
          message: t("ui_a_roblox_login_cookie_was_found"),
          confirmLabel: t("import"),
        })) {
          setAdding(true);
          setAddError("");
          try {
            const acc = await invoke<Account>("add_account", { cookie: clip });
            setAccounts(prev => {
              const idx = prev.findIndex(a => a.user_id === acc.user_id);
              return idx >= 0 ? prev.map((a, i) => i === idx ? acc : a) : [...prev, acc];
            });
            await refreshAccounts();
            return;
          } catch (e) {
            setAddCookie("");
            setAddError(String(e));
            setShowSingle(true);
            return;
          } finally {
            setAdding(false);
          }
        }
      }
    } catch { }
    setAddCookie("");
    setAddError("");
    setShowSingle(true);
  };

  const handleAddSingle = async () => {
    if (!addCookie.trim()) return;
    setAdding(true);
    setAddError("");
    try {
      const acc = await invoke<Account>("add_account", { cookie: addCookie });
      setAccounts(prev => {
        const idx = prev.findIndex(a => a.user_id === acc.user_id);
        return idx >= 0 ? prev.map((a, i) => i === idx ? acc : a) : [...prev, acc];
      });
      await refreshAccounts();
      setAddCookie("");
      setShowSingle(false);
    } catch (e) {
      setAddError(String(e));
    } finally {
      setAdding(false);
    }
  };

  const handleBulkImport = async () => {
    const lines = bulkText.split("\n").map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length === 0) return;
    setBulkAdding(true);
    setBulkResults([]);
    try {
      const results = await invoke<BulkAddResult[]>("add_accounts_bulk", { cookies: lines });
      setBulkResults(results);
      await refreshAccounts();
    } catch (e) {
      setBulkResults([{ preview: "-", success: false, username: null, error: String(e) }]);
    } finally {
      setBulkAdding(false);
    }
  };

  const handleManualLogin = async () => {
    setAddMenu(false);
    setLoginLoading(true);
    try {
      const res = await openLoginWindow();
      if (res && res.cookie) {
        const acc = await invoke<Account>("add_account", { cookie: res.cookie });
        setAccounts(prev => {
          const idx = prev.findIndex(a => a.user_id === acc.user_id);
          return idx >= 0 ? prev.map((a, i) => i === idx ? acc : a) : [...prev, acc];
        });
        await refreshAccounts();
        setSavePasswordInput("");
        const saved = await invoke<any>("get_settings").catch(() => null);
        if (saved?.SavePasswords !== false) setSavePasswordPrompt({ userId: acc.user_id, username: acc.username });
      } else {
        const reason = res?.error || t("ui_login_window_was_closed_or_cookie");
        showToast(t("ui_login_not_saved").replace("{1}", String(reason)), "error");
      }
    } catch (e) {
      showToast(t("ui_manual_login_failed").replace("{1}", String(String(e))), "error");
    } finally {
      setLoginLoading(false);
    }
  };

  const handleComboImport = async (combosText: string) => {
    const lines = combosText.split("\n")
      .map(l => l.trim())
      .filter(l => l.includes(":") && l.length > 2);

    if (lines.length === 0) {
      setLoginError("No valid combos found. Format: username:password");
      return;
    }

    setLoginLoading(true);
    const total = lines.length;
    let successCount = 0;
    let doneCount = 0;

    const pwMap: Record<string, string> = {};
    for (const line of lines) {
      const [u, p] = line.split(":", 2).map(s => s.trim());
      if (u) pwMap[u.toLowerCase()] = p ?? "";
    }

    const failedAccounts: string[] = [];
    const succeededAccounts: string[] = [];

    // Process all imports in parallel (staggered window opening)
    const promises = lines.map(async (line, index) => {
      const [username, password] = line.split(":", 2).map(s => s.trim());
      // Stagger window opens by 800ms each so WebView2 environments initialise cleanly
      await new Promise(r => setTimeout(r, index * 800));
      
      setLoginError(`Opening window ${index + 1}/${total}: ${username}...`);
      const res = await openLoginWindow(username, password);
      doneCount++;
      setLoginError(`${doneCount}/${total} windows completed...`);

      if (res && res.cookie) {
        try {
          const acc = await invoke<Account>("add_account", { cookie: res.cookie });
          const pw = pwMap[acc.username.toLowerCase()] ?? "";
          if (pw) await invoke("save_account_password", { userId: acc.user_id, password: pw }).catch(() => {});
          setAccounts(prev => {
            const idx = prev.findIndex(a => a.user_id === acc.user_id);
            // Never keep the plain password in UI state — only remember that one is saved
            const updated = { ...acc, has_password: acc.has_password || !!pw };
            return idx >= 0 ? prev.map((a, i) => i === idx ? updated : a) : [...prev, updated];
          });
          succeededAccounts.push(acc.username);
          successCount++;
        } catch (err) {
          console.error("add_account failed:", err);
          failedAccounts.push(`${username} (add_account error: ${err})`);
        }
      } else {
        const reason = res?.error || "Window closed or interception timed out.";
        failedAccounts.push(`${username} (${reason})`);
      }
    });

    setLoginError(`All ${total} windows opened — waiting for logins...`);
    await Promise.all(promises);

    setLoginLoading(false);
    setShowUserPass(false);
    setComboText("");
    await refreshAccounts();

    let msg = `Done! Imported ${successCount}/${total} account(s).`;
    if (succeededAccounts.length > 0) msg += `\n\n✓ Success:\n${succeededAccounts.map(u => `  • ${u}`).join("\n")}`;
    if (failedAccounts.length > 0) msg += `\n\n✗ Failed (${failedAccounts.length}):\n${failedAccounts.map(f => `  • ${f}`).join("\n")}`;
    showToast(`Imported ${successCount}/${total} account(s).`, successCount > 0 ? "success" : "error");
  };



  const handleCheckCookie = async (userId: number, quiet = false): Promise<{ account?: Account; error?: string }> => {
    setCheckingCookie(prev => ({ ...prev, [userId]: true }));
    setCheckErrors(prev => { if (!(userId in prev)) return prev; const n = { ...prev }; delete n[userId]; return n; });
    try {
      const updated = await invoke<Account>("validate_cookie", { userId });
      setAccounts(prev => {
        const next = prev.map(a => a.user_id === userId ? updated : a);
        homeCache.accounts = next;
        return next;
      });
      // The re-check replaces any earlier startup result for this account.
      const nextHealth = updated.cookie_status === "Valid" ? "valid" : updated.cookie_status === "Banned" ? "banned" : "invalid";
      setHealthStatus(prev => ({ ...prev, [userId]: nextHealth }));
      setEvents(await invoke<EventEntry[]>("get_event_log").catch(() => []));
      if (!quiet) {
        if (updated.cookie_status === "Valid") {
          toast.success(`@${updated.username}: ${t("acc_status_ready")}`);
        } else if (updated.cookie_status === "Banned") {
          toast.error(`@${updated.username}: ${updated.status_reason || t("acc_status_banned")}`);
        } else {
          toast.warning(`@${updated.username}: ${updated.status_reason || t("accp_status_expired")}`);
        }
      }
      return { account: updated };
    } catch (err) {
      const msg = String(err);
      setCheckErrors(prev => ({ ...prev, [userId]: msg }));
      setHealthStatus(prev => ({ ...prev, [userId]: "error" }));
      if (!quiet) toast.error(`${t("acc_recheck")}: ${msg}`);
      return { error: msg };
    } finally {
      setCheckingCookie(prev => ({ ...prev, [userId]: false }));
    }
  };

  // Wire Enter shortcut → launch
  useEffect(() => {
    const handler = () => { handleLaunch(); };
    document.addEventListener("reiya-launch-shortcut", handler);
    return () => document.removeEventListener("reiya-launch-shortcut", handler);
  });

  // A game picked from name search: select it, show its artwork right away, and save it to recent games
  const handlePickSearchedGame = async (g: GameSearchResult) => {
    const placeId = String(g.place_id);
    setLaunchPlaceId(placeId);
    localStorage.setItem("reiya_last_place_id", placeId);
    setGameSearch("");
    setLaunchIssue(null);
    setAccessCode("");
    if (g.icon_url) setThumbs(prev => ({ ...prev, [placeId]: g.icon_url }));
    // Show the name immediately, before the backend has saved it
    setRecentGames(prev => prev.some(r => r.placeId === placeId)
      ? prev
      : [{ placeId, name: g.name, creator: g.creator_name, iconUrl: g.icon_url }, ...prev]);
    showToast(t("ui_selected").replace("{1}", String(g.name)), "success");
    try {
      await invoke("add_recent_game", { placeId });
      const recents = await invoke<RecentGame[]>("get_recent_games");
      if (recents.some(r => r.placeId === placeId)) setRecentGames(recents);
    } catch { /* keep the optimistic entry */ }
  };

  // After a launch, give Roblox a few seconds to start, then reload sessions, events, history and recent games.
  const refreshActivitySoon = () => {
    setTimeout(async () => {
      const [, evts, hist, recents] = await Promise.all([
        refreshSessions(),
        invoke<EventEntry[]>("get_event_log").catch(() => [] as EventEntry[]),
        invoke<SessionRecord[]>("get_session_history").catch(() => [] as SessionRecord[]),
        invoke<RecentGame[]>("get_recent_games").catch(() => [] as RecentGame[]),
      ]);
      setEvents(evts);
      setSessionHistory(hist);
      setRecentGames(recents);
    }, 3000);
  };

  /** Why the saved login can't be used, or null. Asks Roblox when never checked or previously flagged as moderated. */
  const loginProblem = async (account: Account): Promise<string | null> => {
    let current = account;
    if (current.cookie_status !== "Valid" && current.cookie_status !== "Expired") {
      const checked = await handleCheckCookie(account.user_id, true);
      if (!checked.account) return checked.error || "Couldn't reach Roblox.";
      current = checked.account;
    }
    if (current.cookie_status === "Valid") return null;
    if (current.cookie_status === "Banned") return current.status_reason || "Account is banned or moderated on Roblox.";
    return "Login expired.";
  };

  /** Launches one account. Resolves to the error, or null when Roblox is starting. */
  const launchInto = async (account: Account, target: LaunchTarget): Promise<string | null> => {
    const problem = await loginProblem(account);
    if (problem) return problem;
    try {
      await launchAccount({
        userId: account.user_id,
        placeId: target.placeId,
        jobId: target.jobId || null,
        accessCode: target.accessCode || null,
        gameName: target.gameName,
        useBootstrapper,
        appMode: target.appMode,
      });
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    const game = recentGames.find(g => g.placeId === target.placeId);
    if (game) pushAccGameHistory(account.user_id, game);
    pushLaunch({ userId: account.user_id, username: account.username, placeId: target.placeId || "", gameName: target.placeId ? target.gameName || "" : "" });
    return null;
  };

  /** Launches accounts into the same place and says what went wrong, with a way to fix it. */
  const launchAll = async (targets: Account[], target: LaunchTarget) => {
    const ready = targets.filter(a => !launchingAccounts.has(a.user_id));
    if (ready.length === 0) return;
    setLaunchIssue(null);
    const results = await Promise.all(ready.map(async account => ({ account, error: await launchInto(account, target) })));
    const failed = results.flatMap(({ account, error }) => error ? [{ account, ...explainLaunchError(error, t) }] : []);
    if (failed.length > 0) {
      // One button can only fix one kind of problem: expired logins first, they need the user.
      const fix = failed.find(f => f.fix === "login")?.fix ?? failed[0].fix;
      const concerned = failed.filter(f => f.fix === fix).map(f => f.account);
      setLaunchIssue({
        text: ready.length === 1 ? failed[0].text : failed.map(f => `@${f.account.username}: ${f.text}`).join(" · "),
        fix, accounts: concerned, retry: () => void launchAll(concerned, target),
      });
    }
    if (failed.length < ready.length) refreshActivitySoon();
  };

  const barTarget: LaunchTarget = { placeId: effectivePlaceId, jobId, accessCode, gameName: effectiveGameName };

  const handleLaunch = async () => {
    const account = accounts.find(a => a.user_id === selAccount);
    if (account) await launchAll([account], barTarget);
  };

  const handleLaunchMultiple = async () => {
    const targets = accounts.filter(account => multiSelected.has(account.user_id));
    if (bulkLaunching || targets.length === 0) return;
    setBulkLaunching(true);
    await launchAll(targets, barTarget);
    setMultiSelected(current => {
      const next = new Set(current);
      for (const account of targets) next.delete(account.user_id);
      return next;
    });
    setBulkLaunching(false);
  };

  const handleLaunchApp = async () => {
    const account = accounts.find(a => a.user_id === selAccount);
    if (account) await launchAll([account], { placeId: null, gameName: "Roblox App", appMode: true });
  };

  /** Shows a game in the launch bar, so it follows what was just started. */
  const showInBar = (placeId: string, privateServer: string) => {
    setLaunchPlaceId(placeId);
    localStorage.setItem("reiya_last_place_id", placeId);
    prevLaunchPlaceIdRef.current = placeId; // keep this private server, not the one saved for the game
    setAccessCode(privateServer);
  };

  // One click on a "Launch again" chip: same account, same game. The launch bar follows along.
  const handleLaunchAgain = async (record: LaunchRecord) => {
    const account = accounts.find(a => a.user_id === record.userId);
    if (!account) return;
    const privateServer = recentGames.find(g => g.placeId === record.placeId)?.privateServer || account.default_private_server || "";
    setSelAccount(record.userId);
    localStorage.setItem("reiya_last_account", String(record.userId));
    if (record.placeId) showInBar(record.placeId, privateServer);
    await launchAll([account], record.placeId
      ? { placeId: record.placeId, accessCode: privateServer, gameName: record.gameName }
      : { placeId: null, gameName: "Roblox App", appMode: true });
  };

  // Sync Launch Groups to the system tray menu & listen for tray launches / moderation window closures
  useEffect(() => {
    invoke("sync_tray_launch_groups", {
      groups: launchGroups.map(g => ({ id: g.id, name: g.name })),
    }).catch(() => {});
  }, [launchGroups]);

  useEffect(() => {
    let active = true;
    let unlistenGroup: (() => void) | null = null;
    let unlistenMod: (() => void) | null = null;
    listen<string>("tray-launch-group", ({ payload }) => {
      setPendingGroup(payload);
    }).then(fn => {
      if (!active) fn();
      else unlistenGroup = fn;
    });
    listen<number>("moderation-window-closed", ({ payload }) => {
      void handleCheckCookie(payload);
    }).then(fn => {
      if (!active) fn();
      else unlistenMod = fn;
    });
    return () => {
      active = false;
      if (unlistenGroup) unlistenGroup();
      if (unlistenMod) unlistenMod();
    };
  }, []);

  // Active AFK auto-restart schedules (groupId -> next restart epoch ms)
  const afkScheduleRef = useRef<Map<string, number>>(new Map());
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const launchGroupsRef = useRef(launchGroups);
  launchGroupsRef.current = launchGroups;

  useEffect(() => {
    const timer = setInterval(async () => {
      const now = Date.now();
      for (const [groupId, dueAt] of [...afkScheduleRef.current.entries()]) {
        if (now < dueAt) continue;
        const group = launchGroupsRef.current.find(g => g.id === groupId);
        if (!group || !group.autoRestartHours || group.autoRestartHours <= 0) {
          afkScheduleRef.current.delete(groupId);
          continue;
        }
        const activeMembers = sessionsRef.current.filter(
          s => s.user_id !== null && group.userIds.includes(s.user_id),
        );
        if (activeMembers.length === 0) {
          afkScheduleRef.current.delete(groupId);
          continue;
        }
        afkScheduleRef.current.set(groupId, now + group.autoRestartHours * 3_600_000);
        recordAfkSave();
        toast.info(t("group_afk_restarting").replace("{name}", group.name));
        for (const sess of activeMembers) {
          await invoke("kill_session", { pid: sess.pid }).catch(() => {});
        }
        await new Promise(r => setTimeout(r, 2000));
        const targets = accountsRef.current.filter(a => activeMembers.some(s => s.user_id === a.user_id));
        if (targets.length > 0) {
          await launchAll(targets, group.placeId
            ? { placeId: group.placeId, accessCode: group.accessCode, gameName: group.gameName }
            : { placeId: null, gameName: "Roblox App", appMode: true });
        }
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  // Launch groups: accounts that are already playing are left alone.
  const handleLaunchGroup = async (group: LaunchGroup) => {
    if (bulkLaunching) return;
    const members = accounts.filter(a => group.userIds.includes(a.user_id));
    const targets = members.filter(a => !activeUserIds.has(a.user_id));
    if (targets.length === 0) {
      toast.info(t(members.length ? "groups_all_running" : "groups_empty").replace("{name}", group.name));
      return;
    }
    setBulkLaunching(true);
    recordLaunchGroupUse(group.name);
    if (group.perfPreset) {
      const preset = PRESETS.find(p => p.id === group.perfPreset);
      if (preset) {
        try {
          const currentPerf = await invoke<Perf>("get_performance");
          await invoke("save_performance", { settings: { ...currentPerf, ...preset.values } });
        } catch { /* keep existing performance settings if unavailable */ }
      }
    }
    if (group.placeId) showInBar(group.placeId, group.accessCode);
    await launchAll(targets, group.placeId
      ? { placeId: group.placeId, accessCode: group.accessCode, gameName: group.gameName }
      : { placeId: null, gameName: "Roblox App", appMode: true });
    if (group.autoRestartHours && group.autoRestartHours > 0) {
      afkScheduleRef.current.set(group.id, Date.now() + group.autoRestartHours * 3_600_000);
    }
    setBulkLaunching(false);
  };

  const handleLaunchGroupRef = useRef(handleLaunchGroup);
  handleLaunchGroupRef.current = handleLaunchGroup;

  // Daily scheduled launch checker for Launch Groups (runs every 20s, fires at most once per day per group).
  useEffect(() => {
    const SCHED_KEY = "reiya_sched_fired";
    const checkSchedules = () => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      let fired: Record<string, string> = {};
      try { fired = JSON.parse(localStorage.getItem(SCHED_KEY) || "{}"); } catch { fired = {}; }
      let changed = false;
      for (const group of launchGroupsRef.current) {
        if (!group.scheduledTime || group.scheduledTime !== hhmm) continue;
        if (fired[group.id] === today) continue;
        fired[group.id] = today;
        changed = true;
        toast.info(t("group_schedule_firing").replace("{name}", group.name));
        void handleLaunchGroupRef.current(group);
      }
      if (changed) {
        try { localStorage.setItem(SCHED_KEY, JSON.stringify(fired)); } catch { /* ignore */ }
      }
    };
    const id = setInterval(checkSchedules, 20_000);
    return () => clearInterval(id);
  }, []);

  // Picked in the quick search, maybe before the accounts were loaded.
  const [pendingGroup, setPendingGroup] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingGroup || initialLoading) return;
    setPendingGroup(null);
    const group = launchGroups.find(g => g.id === pendingGroup);
    if (group) void handleLaunchGroup(group);
  }, [pendingGroup, initialLoading]);

  const handleNewGroup = () => {
    const members = multiSelected.size > 0 ? [...multiSelected] : selAccount !== null ? [selAccount] : [];
    setGroupDialog({
      isNew: true,
      group: {
        id: crypto.randomUUID(), name: effectiveGameName ?? "", userIds: members,
        placeId: effectivePlaceId ?? "", gameName: effectiveGameName ?? "", accessCode: effectivePlaceId ? accessCode : "",
      },
    });
  };

  const handleDeleteGroup = (group: LaunchGroup) => {
    deleteGroup(group.id);
    setGroupDialog(null);
    toast.info(t("groups_deleted").replace("{name}", group.name), { label: t("undo"), onClick: () => saveGroup(group) });
  };

  const handleRemoveAccount = async (userId: number, username: string) => {
    if (!(await confirmDialog({
      title: `${t("remove_account_confirm")}${username}?`,
      message: t("remove_account_body"),
      confirmLabel: t("remove_account_menu"),
      danger: true,
    }))) return;
    if ((await removeAccounts([{ user_id: userId, username }])).length === 0) return;
    setAccounts(prev => prev.filter(a => a.user_id !== userId));
    setConfigSidebarUserId(null);
    if (selAccount === userId) {
      setSelAccount(null);
      localStorage.removeItem("reiya_last_account");
    }
  };

  const handleSelectRecentGame = (placeId: string) => {
    setLaunchPlaceId(placeId);
    localStorage.setItem("reiya_last_place_id", placeId);
    setLaunchIssue(null);
    const game = recentGames.find(g => g.placeId === placeId);
    setAccessCode(game?.privateServer || "");
  };

  const handleAccessCodeChange = (val: string) => {
    setAccessCode(val);
  };



  return (
  <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden", background: "transparent" }} onClick={() => { setAddMenu(false); setAccountMenu(null); }}>

    {/* ── Single Cookie Modal ── */}
    {showSingle && (
      <Suspense fallback={null}>
        <SingleCookieImportModal
          open={showSingle}
          addCookie={addCookie}
          setAddCookie={setAddCookie}
          addError={addError}
          adding={adding}
          onClose={() => { setShowSingle(false); setAddError(""); }}
          onSubmit={handleAddSingle}
        />
      </Suspense>
    )}

    {/* ── Bulk Import Modal ── */}
    {showBulk && (
      <Suspense fallback={null}>
        <BulkCookieImportModal
          open={showBulk}
          bulkText={bulkText}
          setBulkText={setBulkText}
          bulkResults={bulkResults}
          bulkAdding={bulkAdding}
          onClose={() => { if (!bulkAdding) { setShowBulk(false); setBulkText(""); setBulkResults([]); } }}
          onSubmit={handleBulkImport}
        />
      </Suspense>
    )}

    {/* ── User:Pass Modal ── */}
    {showUserPass && (
      <Suspense fallback={null}>
        <ComboImportModal
          open={showUserPass}
          comboText={comboText}
          setComboText={setComboText}
          loginError={loginError}
          loginLoading={loginLoading}
          onClose={() => { if (!loginLoading) setShowUserPass(false); }}
          onSubmit={() => handleComboImport(comboText)}
        />
      </Suspense>
    )}

    {/* ── BODY: accounts (left) + main tabs (right) ── */}
    <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>

    {/* LEFT: Accounts panel */}
    <div data-tour="sidebar" style={{ width: 270, paddingLeft: 8, display: "flex", flexDirection: "column", overflow: "hidden", flexShrink: 0 }}>
      <AccountSidebar
        accounts={accounts}
        loading={initialLoading}
        accSearch={accSearch}
        setAccSearch={setAccSearch}
        accGroups={accGroups}
        accGroup={accGroup}
        setAccGroup={setAccGroup}
        accFilter={accFilter}
        setAccFilter={setAccFilter}
        groupedAccounts={groupedAccounts}
        activeUserIds={activeUserIds}
        activeGames={activeGames}
        onClearChecked={() => setMultiSelected(new Set())}
        onReorder={moveAccount}
        onCheckAll={ids => setMultiSelected(new Set(ids))}
        launchFeedback={launchFeedback}
        onRetryLaunch={id => void retryLaunch(id)}
        selAccount={selAccount}
        multiSelected={multiSelected}
        onToggleCheck={toggleMultiSelect}
        checkingCookie={checkingCookie}
        healthStatus={healthStatus}
        checkErrors={checkErrors}
        onCheckCookie={handleCheckCookie}
        onSelectAccount={userId => {
          setSelAccount(userId);
          localStorage.setItem("reiya_last_account", String(userId));
          setLaunchIssue(null);
        }}
        onQuickLaunchAccount={userId => {
          setSelAccount(userId);
          localStorage.setItem("reiya_last_account", String(userId));
          setLaunchIssue(null);
          setTimeout(() => document.dispatchEvent(new CustomEvent("reiya-launch-shortcut")), 50);
        }}
        onAccountContextMenu={handleAccountContextMenu}
        onToggleFavorite={async (userId) => {
          try {
            const updated = await invoke<Account>("toggle_favorite", { userId });
            setAccounts(prev => prev.map(acc => acc.user_id === userId ? updated : acc));
          } catch (err) {
            showToast(t("ui_failed_to_toggle_favorite").replace("{1}", String(err)), "error");
          }
        }}
        setAddMenu={setAddMenu}
      />

    </div>

    {/* MAIN: what is running, then your games */}
    <div data-tour="home-main" style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0 }}>

      <HomeHeaderBar
        search={
          <div data-tour="game-search" style={{ flex: 1, minWidth: 0 }}>
            <GameSearchBox
              value={gameSearch}
              onChange={setGameSearch}
              placeholder={t("home_place_search_placeholder")}
              onPlaceId={id => {
                setLaunchPlaceId(id);
                localStorage.setItem("reiya_last_place_id", id);
                setGameSearch("");
                setLaunchIssue(null);
                showToast(t("ui_game_set_to_place_id").replace("{1}", String(id)), "success");
              }}
              onPickGame={handlePickSearchedGame}
              onInvalid={() => showToast(t("ui_type_at_least_2_letters_to"), "info")}
            />
          </div>
        }
        accounts={accounts}
        loginLoading={loginLoading}
        validCookies={validCookies}
        addMenu={addMenu}
        setAddMenu={setAddMenu}
        addMenuRef={addMenuRef}
        onManualLogin={handleManualLogin}
        onUserPassCombo={() => { setComboText(""); setLoginError(""); setShowUserPass(true); }}
        onClipboardCookie={handleOpenCookieMenu}
        onBulkCookies={() => { setBulkText(""); setBulkResults([]); setShowBulk(true); }}
        onPlayStats={() => setShowPlayStats(true)}
        bulkChecking={bulkChecking}
        cookieCheckError={cookieCheckError}
        onBulkCookieCheck={handleBulkCookieCheck}
        onUtilities={() => navigate("/utilities")}
      />

      <div className="scroll" style={{ flex: 1, padding: "4px 22px 24px", display: "flex", flexDirection: "column", gap: 0 }}>

      {isWrappedSeason() && !wrapBannerDismissed && (
        <div className="wrapped-home-banner">
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: 1 }}>
            <span className="wrapped-home-badge">✦ {wrapYr}</span>
            <div style={{ minWidth: 0 }}>
              <div className="wrapped-home-title">
                {t("wrap_banner_title").replace("{year}", String(wrapYr))}
              </div>
              <div className="wrapped-home-sub">
                {t("wrap_banner_sub")}
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <button className="wrapped-home-btn" onClick={openReiyaWrapped}>
              {t("wrap_banner_cta")}
            </button>
            <button
              className="wrapped-icon-btn"
              style={{ width: 26, height: 26 }}
              aria-label={t("close_btn")}
              title={t("close_btn")}
              onClick={() => {
                setWrapBannerDismissed(true);
                localStorage.setItem(`reiya_wrapped_banner_${wrapYr}`, "dismissed");
              }}
            >
              <XIcon size={11} />
            </button>
          </div>
        </div>
      )}

      <NowPlaying />

      <LaunchAgain
        history={launchHistory}
        accounts={accounts}
        activeUserIds={activeUserIds}
        launchingAccounts={launchingAccounts}
        thumbs={thumbs}
        onLaunch={handleLaunchAgain}
      />

      <LaunchGroups
        groups={launchGroups}
        accounts={accounts}
        thumbs={thumbs}
        busy={bulkLaunching}
        onLaunch={group => void handleLaunchGroup(group)}
        onEdit={group => setGroupDialog({ group, isNew: false })}
      />

      {/* Welcome card for brand-new users */}
      {!initialLoading && accounts.length === 0 && (
        <div style={{ marginBottom: 22, padding: "26px 28px", borderRadius: 18, background: "linear-gradient(135deg, var(--g04) 0%, var(--g01) 100%)", border: "1px solid var(--g06)", display: "flex", alignItems: "center", gap: 20, flexShrink: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 900, color: "var(--t1)", letterSpacing: "-0.3px" }}>{t("home_welcome_title")}</div>
            <div style={{ fontSize: 12.5, color: "var(--t2)", marginTop: 8, lineHeight: 1.6 }}>{t("home_welcome_body")}</div>
          </div>
          <button
            onClick={e => { e.stopPropagation(); setAddMenu(true); }}
            className="btn glow-btn halloween-primary"
            style={{ flexShrink: 0, padding: "11px 20px", borderRadius: 10, fontSize: 12.5, fontWeight: 900, background: "#FFFFFF", color: "#000000", border: "none", cursor: "pointer" }}
          >
            + {t("home_welcome_cta")}
          </button>
        </div>
      )}

        <div style={{ display: "flex", flexDirection: "column", gap: 26 }}>
          <PinnedGamesSection
            pinnedGames={savedGames}
            launchPlaceId={launchPlaceId}
            thumbs={thumbs}
            onReorder={moveSaved}
            onTogglePin={togglePinGame}
            onSelectGame={handleSelectRecentGame}
            onGameContextMenu={handleGameContextMenu}
            onDeleteGame={(placeId, name) => setDeleteConfirmModal({ placeId, name })}
            onQuickLaunch={(placeId) => {
              handleSelectRecentGame(placeId);
              setTimeout(() => document.dispatchEvent(new CustomEvent("reiya-launch-shortcut")), 80);
            }}
          />

          <RecentGamesSection
            recentGames={recentGames}
            launchPlaceId={launchPlaceId}
            thumbs={thumbs}
            pinnedGames={pinnedGames}
            onTogglePin={togglePinGame}
            onSelectGame={handleSelectRecentGame}
            onGameContextMenu={handleGameContextMenu}
            onDeleteGame={(placeId, name) => setDeleteConfirmModal({ placeId, name })}
            onQuickLaunch={(placeId) => {
              handleSelectRecentGame(placeId);
              setTimeout(() => document.dispatchEvent(new CustomEvent("reiya-launch-shortcut")), 80);
            }}
            gameSearch={gameSearch}
            setGameSearch={setGameSearch}
            onSetPlaceIdFromSearch={(id) => {
              setLaunchPlaceId(id);
              localStorage.setItem("reiya_last_place_id", id);
              setGameSearch("");
              showToast(t("ui_game_set_to_place_id").replace("{1}", String(id)), "success");
            }}
            hideSearch
          />

          {recentGames.length === 0 && savedGames.length === 0 && (
            <div style={{ padding: "40px 20px", borderRadius: 16, border: "1px dashed var(--g08)", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
              <GamepadIcon size={28} color="var(--t3)" />
              <div style={{ fontSize: 12, color: "var(--t2)", maxWidth: 360, lineHeight: 1.6 }}>{t("home_games_empty")}</div>
            </div>
          )}
        </div>

      </div>{/* end main scroll */}
    </div>{/* end main column */}
    </div>{/* end 2-col body */}

    {/* BOTTOM: docked launch bar */}
    {accounts.length > 0 && (
      <div data-tour="launch-bar" style={{ flexShrink: 0 }}>
      <LaunchBar
        launchThumb={launchThumb}
        launchGame={launchGame}
        launchPlaceId={launchPlaceId}
        setLaunchPlaceId={setLaunchPlaceId}
        accountGameOptions={accountGameOptions}
        selAccount={selAccount}
        getAccGameHistory={getAccGameHistory}
        recentGames={recentGames}
        accessCode={accessCode}
        setAccessCode={setAccessCode}
        onPastePlaceId={handlePastePlaceId}
        jobId={jobId}
        setJobId={setJobId}
        onAccessCodeChange={handleAccessCodeChange}
        accounts={accounts}
        selectedAccountIsActive={selectedAccountIsActive}
        reValidating={reValidating}
        onReValidate={(userId) => { setReValidating(true); handleCheckCookie(userId).finally(() => setReValidating(false)); }}
        launchIssue={launchIssue}
        onClearIssue={() => setLaunchIssue(null)}
        onSaveGroup={handleNewGroup}
        multiSelected={multiSelected}
        onLaunchMultiple={handleLaunchMultiple}
        launching={selAccount !== null && launchingAccounts.has(selAccount)}
        bulkLaunching={bulkLaunching}
        onLaunchApp={handleLaunchApp}
        onLaunch={handleLaunch}
      />
      </div>
    )}

      {showPlayStats && (
        <Suspense fallback={null}>
          <PlayStatsModal
            open={showPlayStats}
            data={playStatsData}
            onClose={() => setShowPlayStats(false)}
          />
        </Suspense>
      )}

      {privateServerModal && (
        <Suspense fallback={null}>
          <PrivateServerSetupModal
            modal={privateServerModal}
            privateServerInput={privateServerInput}
            setPrivateServerInput={setPrivateServerInput}
            onClose={() => setPrivateServerModal(null)}
            onSave={handleSavePrivateServer}
          />
        </Suspense>
      )}

      {deleteConfirmModal && (
        <Suspense fallback={null}>
          <RemoveGameConfirmModal
            open={!!deleteConfirmModal}
            onClose={() => setDeleteConfirmModal(null)}
            onConfirm={handleConfirmDeleteGame}
          />
        </Suspense>
      )}

      {groupModal && (
        <Suspense fallback={null}>
          <SetAccountGroupModal
            open={!!groupModal}
            groupInput={groupInput}
            setGroupInput={setGroupInput}
            onClose={() => setGroupModal(null)}
            onSave={handleSaveGroup}
          />
        </Suspense>
      )}

      {/* Account Context Menu */}
      {accountMenu && (() => {
        const MENU_W = 224;
        const PAD = 8;
        const spaceBelow = window.innerHeight - accountMenu.y - PAD;
        const spaceAbove = accountMenu.y - PAD;
        // Flip upward only when more space above than below and below is tight
        const flipUp = spaceAbove > spaceBelow && spaceBelow < 420;
        // maxHeight = actual available space in chosen direction, capped at 88vh
        const maxH = Math.min(
          Math.floor(window.innerHeight * 0.88),
          flipUp ? spaceAbove : spaceBelow
        );
        return (
        <div
          onClick={e => e.stopPropagation()}
          style={{
            position: "fixed",
            // Opening upward, pin the bottom edge to the pointer so a short menu stays next to it.
            ...(flipUp ? { bottom: window.innerHeight - accountMenu.y } : { top: accountMenu.y }),
            left: Math.min(accountMenu.x, window.innerWidth - MENU_W - PAD),
            zIndex: 9999,
            background: "var(--modal-bg)",
            backdropFilter: "blur(12px)",
            border: "1px solid var(--modal-border)",
            borderRadius: 12,
            padding: 4,
            minWidth: 210,
            boxShadow: "0 12px 36px rgba(0, 0, 0, 0.4)",
            maxHeight: maxH,
            overflowY: "auto"
          }}
        >
          <DropdownItem
            icon={<IconSvg><polygon points="5 3 19 12 5 21 5 3" /></IconSvg>}
            label={t("launch_game_menu")}
            sub={launchPlaceId ? `${t("join_place_menu")} ${launchPlaceId}` : t("start_game_menu")}
            onClick={() => {
              const acc = accountMenu.account;
              setAccountMenu(null);
              void launchAll([acc], barTarget);
            }}
          />
          <DropdownItem
            icon={
              <IconSvg>
                <path d="M4.5 16.5c-1.5 1.25-2.5 3.5-2.5 3.5s2.25-1 3.5-2.5L13 10 6 3 4.5 16.5zM12 9l3 3M19 2s.75 3-2.5 6.25L13 12l-1-1 3.75-3.5C19 4 19 2 19 2z" />
              </IconSvg>
            }
            label={t("ui_account_settings_utilities")}
            sub={t("ui_games_launch")}
            onClick={() => {
              const acc = accountMenu.account;
              setConfigSidebarUserId(acc.user_id);
              setAccountMenu(null);
            }}
          />
          <DropdownItem
            icon={<PinIcon size={14} fill={accountMenu.account.is_favorite ? "#FBBF24" : "none"} color={accountMenu.account.is_favorite ? "#FBBF24" : "currentColor"} />}
            label={accountMenu.account.is_favorite ? t("unfavorite_account_menu") : t("favorite_account_menu")}
            sub={t("toggle_quick_pinning_sub")}
            onClick={async () => {
              const acc = accountMenu.account;
              setAccountMenu(null);
              try {
                const updated = await invoke<Account>("toggle_favorite", { userId: acc.user_id });
                setAccounts(prev => prev.map(a => a.user_id === acc.user_id ? updated : a));
              } catch (err) {
                showToast(t("ui_failed_to_toggle_favorite").replace("{1}", String(err)), "error");
              }
            }}
          />
          <div style={{ height: 1, background: "var(--g08)", margin: "2px 6px" }} />
          <DropdownItem
            icon={<IconSvg><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" /></IconSvg>}
            label={t("copy_username_menu")}
            sub={t("copy_username_sub")}
            onClick={async () => {
              const acc = accountMenu.account;
              setAccountMenu(null);
              await navigator.clipboard.writeText(acc.username);
            }}
          />
          <DropdownItem
            icon={<IconSvg><line x1="4" y1="9" x2="20" y2="9" /><line x1="4" y1="15" x2="20" y2="15" /><line x1="10" y1="3" x2="8" y2="21" /><line x1="16" y1="3" x2="14" y2="21" /></IconSvg>}
            label={t("copy_user_id_menu")}
            sub={t("copy_user_id_sub")}
            onClick={async () => {
              const acc = accountMenu.account;
              setAccountMenu(null);
              await navigator.clipboard.writeText(String(acc.user_id));
            }}
          />
          {accountMenu.account.has_password && (
            <DropdownItem
              icon={<IconSvg><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></IconSvg>}
              label={t("copy_password_menu")}
              sub={t("copy_password_sub")}
              onClick={async () => {
                const acc = accountMenu.account;
                setAccountMenu(null);
                try {
                  await invoke("copy_account_password", { userId: acc.user_id });
                  showToast(t("ui_password_copied_the_clipboard_clears_in"), "success");
                } catch (err) {
                  showToast(t("ui_failed_to_copy_password").replace("{1}", String(err)), "error");
                }
              }}
            />
          )}
          {accountMenu.account.cookie_status === "Banned" && (
            <DropdownItem
              icon={<IconSvg><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></IconSvg>}
              label={t("fix_moderation_menu")}
              sub={t("fix_moderation_sub")}
              onClick={async () => {
                const acc = accountMenu.account;
                setAccountMenu(null);
                try {
                  await invoke("open_moderation_window", { userId: acc.user_id });
                } catch (err) {
                  showToast(String(err), "error");
                }
              }}
            />
          )}
          <DropdownItem
            icon={<IconSvg><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></IconSvg>}
            label={t("accp_check_login")}
            sub={t("accp_check_login_sub")}
            onClick={async () => {
              const acc = accountMenu.account;
              setAccountMenu(null);
              await handleCheckCookie(acc.user_id);
            }}
          />
          <DropdownItem
            icon={<IconSvg><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" /></IconSvg>}
            label={t("re_login_menu")}
            sub={t("re_auth_cookie_sub")}
            onClick={() => {
              const acc = accountMenu.account;
              setAccountMenu(null);
              void relogin([acc]);
            }}
          />
          <div style={{ height: 1, background: "var(--g08)", margin: "2px 6px" }} />
          <DropdownItem
            icon={<IconSvg><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" /></IconSvg>}
            label={t("remove_account_menu")}
            sub={t("remove_account_sub")}
            onClick={() => {
              const acc = accountMenu.account;
              setAccountMenu(null);
              void handleRemoveAccount(acc.user_id, acc.username);
            }}
          />
        </div>
        );
      })()}

      {configSidebarAccount && (
        <Suspense fallback={null}>
          <AccountConfigSidebarModal
            account={configSidebarAccount}
            onClose={() => setConfigSidebarUserId(null)}
            onRefresh={refreshAccounts}
            onRemoveAccount={(userId, username) => void handleRemoveAccount(userId, username)}
          />
        </Suspense>
      )}

      {dumpAccount && (
        <Suspense fallback={null}>
          <AccountDetailsDumpModal
            account={dumpAccount}
            onClose={() => setDumpAccount(null)}
            onCopy={handleCopyDumpDetails}
          />
        </Suspense>
      )}

      {savePasswordPrompt && (
        <Suspense fallback={null}>
          <SavePasswordPromptModal
            prompt={savePasswordPrompt}
            savePasswordInput={savePasswordInput}
            setSavePasswordInput={setSavePasswordInput}
            onClose={() => setSavePasswordPrompt(null)}
            onSubmit={handleSavePasswordSubmit}
            onSubmitEnter={handleSavePasswordEnter}
          />
        </Suspense>
      )}

      {groupDialog && (
        <LaunchGroupDialog
          group={groupDialog.group}
          isNew={groupDialog.isNew}
          accounts={accounts}
          onSave={group => { saveGroup(group); setGroupDialog(null); if (groupDialog.isNew) setMultiSelected(new Set()); }}
          onDelete={() => handleDeleteGroup(groupDialog.group)}
          onClose={() => setGroupDialog(null)}
        />
      )}
    </div>
  );
}

/* â•â• Sub-components â•â• */

/* ── GameCard: game tile (artwork + name) with hover quick-launch ── */
export function GameCard({ g, isSelected, hasPrivateServer, thumb, onSelect, onContextMenu, onDelete, onQuickLaunch, isPinned, onTogglePin }: {
  g: RecentGame; isSelected: boolean; hasPrivateServer: boolean; thumb?: string;
  onSelect: () => void; onContextMenu: (e: React.MouseEvent) => void;
  onDelete: () => void; onQuickLaunch: () => void;
  isPinned?: boolean; onTogglePin?: () => void;
}) {
  const { t } = useLanguage();
  const [hov, setHov] = useState(false);
  const badge: React.CSSProperties = {
    position: "absolute", width: 22, height: 22, borderRadius: "50%",
    display: "flex", alignItems: "center", justifyContent: "center", zIndex: 10, cursor: "pointer",
    backdropFilter: "blur(6px)",
  };
  return (
    <div
      onClick={onSelect}
      onContextMenu={onContextMenu}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onDoubleClick={onQuickLaunch}
      title={`${g.name}\n${t("ui_click_to_choose_double_click_to")}`}
      style={{ cursor: "pointer", minWidth: 0, userSelect: "none" }}
    >
      <div
        style={{
          position: "relative", aspectRatio: "1 / 1", borderRadius: 14, overflow: "hidden",
          border: `2px solid ${isSelected ? "#FFFFFF" : hov ? "var(--g12)" : "var(--g05)"}`,
          boxShadow: isSelected ? "0 6px 20px var(--g10)" : hov ? "0 6px 18px rgba(0,0,0,0.35)" : "none",
          transform: hov || isSelected ? "translateY(-2px)" : "none",
          transition: "all .15s ease",
          background: "var(--surface-3)",
        }}
      >
        {/* Fresh thumbnail first; the saved icon link can be stale */}
        <GameIcon placeId={g.placeId} urls={[thumb, g.iconUrl]} placeholderSize={26} />

        {/* Selected marker */}
        {isSelected && (
          <div style={{ position: "absolute", left: 8, bottom: 8, zIndex: 4, padding: "2px 8px", borderRadius: 99, background: "#FFFFFF", color: "#000000", fontSize: 9.5, fontWeight: 900 }}>
            {t("accp_selected")}
          </div>
        )}

        {/* Remove from history — only on hover to keep cards clean */}
        {hov && (
          <Tooltip content={t("ui_remove_from_history")} position="top" style={{ position: "absolute", top: 6, left: 6, zIndex: 10 }}>
            <div onClick={e => { e.stopPropagation(); onDelete(); }}
              style={{ ...badge, position: "static", background: "rgba(0,0,0,0.7)", border: "1px solid var(--g10)" }}>
              <XIcon size={10} color="var(--red)" />
            </div>
          </Tooltip>
        )}

        {/* Private server marker */}
        {hasPrivateServer && (
          <Tooltip content={t("ui_private_server_url_code")} position="top" style={{ position: "absolute", top: 6, right: 6, zIndex: 10 }}>
            <div style={{ ...badge, position: "static", background: "rgba(0,0,0,0.8)", border: "1px solid var(--g12)" }}>
              <LockIcon size={10} color="#FFFFFF" />
            </div>
          </Tooltip>
        )}

        {/* Pin toggle */}
        {onTogglePin && (hov || isPinned) && (
          <Tooltip content={isPinned ? t("ui_unpin_game") : t("ui_pin_game")} position="top" style={{ position: "absolute", top: hasPrivateServer ? 32 : 6, right: 6, zIndex: 10 }}>
            <div onClick={e => { e.stopPropagation(); onTogglePin(); }}
              style={{ ...badge, position: "static", background: isPinned ? "rgba(251,191,36,0.95)" : "rgba(0,0,0,0.6)", border: `1px solid ${isPinned ? "rgba(251,191,36,0.6)" : "var(--g12)"}` }}>
              <PinIcon size={10} color={isPinned ? "#000" : "#fff"} />
            </div>
          </Tooltip>
        )}

        {/* Quick-launch button on hover */}
        {hov && (
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 3 }}>
            <Tooltip content={t("launch")} position="top">
              <div
                onClick={e => { e.stopPropagation(); onQuickLaunch(); }}
                style={{ width: 40, height: 40, borderRadius: "50%", background: "rgba(255,255,255,0.95)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", transition: "transform .12s ease", boxShadow: "0 4px 12px rgba(0,0,0,0.5)" }}
                onMouseEnter={e => e.currentTarget.style.transform = "scale(1.1)"}
                onMouseLeave={e => e.currentTarget.style.transform = "scale(1)"}
              >
                <PlayIcon size={15} color="#000000" />
              </div>
            </Tooltip>
          </div>
        )}
      </div>

      <div style={{ marginTop: 7, padding: "0 2px" }}>
        <div style={{ fontSize: 11.5, fontWeight: 800, color: isSelected ? "var(--t1)" : "var(--t2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</div>
        {g.creator && (
          <div style={{ fontSize: 9.5, color: "var(--t3)", marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.creator}</div>
        )}
      </div>
    </div>
  );
}

export function HeaderStatPill({ icon, label, value, sub, valueColor }: { icon: React.ReactNode; label: string; value: string; sub: string; valueColor?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 12px", borderRadius: 8, background: "var(--g03)", border: "1px solid var(--g05)", flexShrink: 0 }}>
      <span style={{ display: "flex", alignItems: "center" }}>{icon}</span>
      <div>
        <div style={{ fontSize: 9, fontWeight: 700, color: "var(--t3)", letterSpacing: "0.06em", lineHeight: 1 }}>{label}</div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 4, marginTop: 2 }}>
          <span style={{ fontSize: 13, fontWeight: 900, color: valueColor ?? "var(--t1)", lineHeight: 1, letterSpacing: "-0.3px" }}>{value}</span>
          <span style={{ fontSize: 9, color: "var(--t3)", fontWeight: 600 }}>{sub}</span>
        </div>
      </div>
    </div>
  );
}

/* ── Small primitives ── */
export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", userSelect: "none" }} onClick={() => onChange(!value)}>
      <div style={{
        width: 32, height: 18, borderRadius: 99,
        background: value ? "#FFFFFF" : "var(--g05)",
        border: `1.5px solid ${value ? "#FFFFFF" : "var(--g15)"}`,
        position: "relative", transition: "all .2s cubic-bezier(0.4, 0, 0.2, 1)"
      }}>
        <div style={{
          position: "absolute", top: 2, left: value ? 16 : 2,
          width: 11, height: 11, borderRadius: "50%",
          background: value ? "#000000" : "rgba(255, 255, 255, 0.4)",
          transition: "all .2s cubic-bezier(0.4, 0, 0.2, 1)"
        }} />
      </div>
      <span style={{ fontSize: 10.5, color: value ? "var(--t1)" : "var(--t3)", fontWeight: 750, transition: "color 0.15s" }}>{label}</span>
    </div>
  );
}

const IconSvg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: "block" }}>
    {children}
  </svg>
);

function DropdownItem({ icon, label, sub, onClick }: { icon: React.ReactNode; label: string; sub: string; onClick: () => void }) {
  const [hov, setHov] = useState(false);
  return (
    <div onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)} onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "5px 10px",
        borderRadius: 7,
        background: hov ? "var(--g04)" : "transparent",
        cursor: "pointer",
        transition: "all .1s",
        userSelect: "none"
      }}
    >
      <span style={{ display: "flex", alignItems: "center", justifyContent: "center", color: hov ? "#FFFFFF" : "var(--t2)", flexShrink: 0, width: 13, height: 13 }}>
        {icon}
      </span>
      <div style={{ flex: 1, minWidth: 0, textAlign: "start" }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</div>
        {sub && <div style={{ fontSize: 9, color: "var(--t3)", marginTop: 0.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</div>}
      </div>
    </div>
  );
}

export function timeAgo(date: Date, t: (key: string) => string): string {
  const sec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (sec < 60)   return t("time_ago_seconds").replace("{s}", String(sec));
  if (sec < 3600) return t("time_ago_minutes").replace("{m}", String(Math.floor(sec / 60)));
  if (sec < 86400) return t("time_ago_hours").replace("{h}", String(Math.floor(sec / 3600)));
  return t("time_ago_days").replace("{d}", String(Math.floor(sec / 86400)));
}

export interface HomeModalProps {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: React.ReactNode;
}

export function HomeModal({ title, onClose, wide, children }: HomeModalProps) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(0, 0, 0, 0.75)",
        backdropFilter: "blur(12px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20
      }}
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          background: "var(--modal-bg)",
          border: "1px solid var(--modal-border)",
          borderRadius: 20,
          padding: 24,
          width: wide ? 560 : 420,
          maxWidth: "100%",
          boxShadow: "0 24px 60px rgba(0, 0, 0, 0.5)",
          display: "flex",
          flexDirection: "column",
          gap: 16,
          maxHeight: "90vh",
          overflowY: "auto",
          position: "relative"
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 15, fontWeight: 850, color: "var(--t1)", letterSpacing: "-0.3px" }}>{title}</span>
          <button
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              color: "var(--t3)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 4,
              borderRadius: "50%",
              transition: "background 0.15s, color 0.15s",
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background = "var(--g05)";
              e.currentTarget.style.color = "var(--t1)";
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background = "none";
              e.currentTarget.style.color = "var(--t3)";
            }}
          >
            <XIcon size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 9.5, color: "var(--t3)", fontWeight: 800, letterSpacing: "0.1em", marginBottom: 8, textTransform: "uppercase" }}>
      {children}
    </div>
  );
}

export function ErrorMsg({ msg }: { msg: string }) {
  return (
    <div style={{
      fontSize: 11.5, color: "var(--red)", marginBottom: 10, padding: "8px 12px",
      background: "rgba(248, 113, 113, 0.08)", borderRadius: 9,
      border: "1px solid rgba(248, 113, 113, 0.2)",
    }}>
      {msg}
      {isFreeAccountLimit(msg) && <AccountLimitLink />}
    </div>
  );
}

/* ── Feature 10: SessionElapsed helper ── */
export function SessionElapsed({ startTime }: { startTime: string | null }) {
  const [elapsed, setElapsed] = useState("");
  useEffect(() => {
    if (!startTime) return;
    const start = new Date(startTime).getTime();
    const tick = () => {
      const s = Math.floor((Date.now() - start) / 1000);
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = s % 60;
      const nextStr = h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${sec}s` : `${sec}s`;
      setElapsed(prev => prev === nextStr ? prev : nextStr);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startTime]);
  return <>{elapsed}</>;
}

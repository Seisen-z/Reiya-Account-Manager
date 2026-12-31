import type { Account, SessionRecord } from "../pages/Home";

export const WRAPPED_OPEN_EVENT = "reiya-wrapped-open";
export const openReiyaWrapped = () => window.dispatchEvent(new Event(WRAPPED_OPEN_EVENT));

/**
 * Reiya Wrapped automatically activates every December (Dec 1 – Dec 31).
 * For the initial launch year (2026), it is also active right away so users can unwrap immediately.
 */
export function isWrappedSeason(now: Date = new Date()): boolean {
  return now.getMonth() === 11 || now.getFullYear() <= 2026;
}

export function recapYear(now: Date = new Date()): number {
  return now.getFullYear();
}

export interface WrappedMetrics {
  peakConcurrent: number;
  ramFreedMb: number;
  afkSaves: number;
  groupUses: Record<string, number>;
  favoriteTheme: string;
}

function metricsKey(year: number) {
  return `reiya_wrapped_metrics_${year}`;
}

export function getWrappedMetrics(year: number = recapYear()): WrappedMetrics {
  try {
    const raw = JSON.parse(localStorage.getItem(metricsKey(year)) || "{}");
    return {
      peakConcurrent: Number(raw.peakConcurrent) || 0,
      ramFreedMb: Number(raw.ramFreedMb) || 0,
      afkSaves: Number(raw.afkSaves) || 0,
      groupUses: raw.groupUses && typeof raw.groupUses === "object" ? raw.groupUses : {},
      favoriteTheme: typeof raw.favoriteTheme === "string" ? raw.favoriteTheme : "",
    };
  } catch {
    return { peakConcurrent: 0, ramFreedMb: 0, afkSaves: 0, groupUses: {}, favoriteTheme: "" };
  }
}

function saveWrappedMetrics(year: number, next: WrappedMetrics) {
  try {
    localStorage.setItem(metricsKey(year), JSON.stringify(next));
  } catch { /* ignore storage quota */ }
}

export function recordPeakConcurrent(count: number) {
  if (count <= 0) return;
  const year = recapYear();
  const cur = getWrappedMetrics(year);
  if (count > cur.peakConcurrent) {
    saveWrappedMetrics(year, { ...cur, peakConcurrent: count });
  }
}

export function recordRamFreedMb(mb: number) {
  if (mb <= 0) return;
  const year = recapYear();
  const cur = getWrappedMetrics(year);
  saveWrappedMetrics(year, { ...cur, ramFreedMb: cur.ramFreedMb + Math.round(mb) });
}

export function recordAfkSave() {
  const year = recapYear();
  const cur = getWrappedMetrics(year);
  saveWrappedMetrics(year, { ...cur, afkSaves: cur.afkSaves + 1 });
}

export function recordLaunchGroupUse(groupName: string) {
  const name = groupName.trim();
  if (!name) return;
  const year = recapYear();
  const cur = getWrappedMetrics(year);
  const groupUses = { ...cur.groupUses, [name]: (cur.groupUses[name] || 0) + 1 };
  saveWrappedMetrics(year, { ...cur, groupUses });
}

export interface RankedGame {
  placeId: string;
  name: string;
  minutes: number;
  sessions: number;
  sharePct: number;
}

export interface RankedAccount {
  userId: number;
  username: string;
  avatarUrl: string;
  minutes: number;
  sessions: number;
  sharePct: number;
}

export type TimeVibe = "early_bird" | "day_grinder" | "evening_strategist" | "night_owl";
export type ArchetypeId = "fleet_commander" | "afk_architect" | "loyal_main" | "realm_hopper" | "marathon_legend";

export interface RecapData {
  year: number;
  isAllTimeFallback: boolean;
  totalMinutes: number;
  totalSessions: number;
  avgSessionMin: number;
  totalAccountsManaged: number;
  accountsUsedCount: number;
  peakConcurrent: number;
  uniqueGamesCount: number;
  activeDays: number;
  longestStreak: number;
  longestSession: {
    gameName: string;
    username: string;
    minutes: number;
    dateStr: string;
  } | null;
  monthlyMinutes: number[];
  peakMonthIdx: number;
  weekdayMinutes: number[];
  peakWeekdayIdx: number;
  timeVibe: TimeVibe;
  peakHour: number;
  topGames: RankedGame[];
  topAccounts: RankedAccount[];
  archetype: ArchetypeId;
  ramFreedMb: number;
  afkSaves: number;
  topLaunchGroup: string | null;
  favoriteTheme: string | null;
}

function formatDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function computeLongestStreak(dayKeys: Set<string>): number {
  if (dayKeys.size === 0) return 0;
  const sorted = [...dayKeys].sort();
  let best = 1;
  let cur = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(`${sorted[i - 1]}T00:00:00`).getTime();
    const next = new Date(`${sorted[i]}T00:00:00`).getTime();
    const diffDays = Math.round((next - prev) / 86_400_000);
    if (diffDays === 1) {
      cur += 1;
      if (cur > best) best = cur;
    } else if (diffDays > 1) {
      cur = 1;
    }
  }
  return best;
}

function computePeakConcurrentFromSessions(records: SessionRecord[]): number {
  const events: [number, number][] = [];
  for (const r of records) {
    const start = Date.parse(r.start_time);
    if (Number.isNaN(start)) continue;
    let end = Date.parse(r.end_time);
    if (Number.isNaN(end) || end <= start) {
      end = start + Math.max(1, r.duration_minutes) * 60_000;
    }
    events.push([start, 1], [end, -1]);
  }
  if (events.length === 0) return 0;
  // End events (-1) before start events (+1) at identical timestamps.
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let active = 0;
  let peak = 0;
  for (const [, delta] of events) {
    active += delta;
    if (active > peak) peak = active;
  }
  return peak;
}

export function formatDurationCompact(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

export function computeRecap(
  allSessions: SessionRecord[],
  accounts: Account[],
  year: number = recapYear(),
): RecapData {
  const yearSessions = allSessions.filter(r => {
    const d = new Date(r.start_time);
    return !Number.isNaN(d.getTime()) && d.getFullYear() === year;
  });
  const isAllTimeFallback = yearSessions.length === 0 && allSessions.length > 0;
  const records = isAllTimeFallback ? allSessions : yearSessions;

  const accountById = new Map(accounts.map(a => [a.user_id, a]));
  const gameMap = new Map<string, { placeId: string; name: string; minutes: number; sessions: number }>();
  const accMap = new Map<string, { userId: number; username: string; avatarUrl: string; minutes: number; sessions: number }>();

  let totalMinutes = 0;
  const dayKeys = new Set<string>();
  const monthlyMinutes = Array(12).fill(0) as number[];
  const weekdayMinutes = Array(7).fill(0) as number[];
  const hourBuckets = Array(24).fill(0) as number[];
  const usedAccountKeys = new Set<string>();
  let longestSession: RecapData["longestSession"] = null;

  for (const r of records) {
    const mins = Math.max(0, Number(r.duration_minutes) || 0);
    totalMinutes += mins;

    const accKey = r.user_id ? `id:${r.user_id}` : `u:${(r.username || "unknown").toLowerCase()}`;
    usedAccountKeys.add(accKey);

    const accProfile = r.user_id ? accountById.get(r.user_id) : undefined;
    const accEntry = accMap.get(accKey) ?? {
      userId: r.user_id || 0,
      username: accProfile?.username || r.username || "Roblox",
      avatarUrl: accProfile?.avatar_url || r.avatar_url || "",
      minutes: 0,
      sessions: 0,
    };
    accEntry.minutes += mins;
    accEntry.sessions += 1;
    if (!accEntry.avatarUrl && r.avatar_url) accEntry.avatarUrl = r.avatar_url;
    accMap.set(accKey, accEntry);

    const gKey = r.place_id || r.game_name || "roblox";
    const gEntry = gameMap.get(gKey) ?? {
      placeId: r.place_id || "",
      name: r.game_name || (r.place_id ? `Place ${r.place_id}` : "Roblox"),
      minutes: 0,
      sessions: 0,
    };
    gEntry.minutes += mins;
    gEntry.sessions += 1;
    if (r.game_name && gEntry.name.startsWith("Place ")) gEntry.name = r.game_name;
    gameMap.set(gKey, gEntry);

    const dt = new Date(r.start_time);
    const validDt = !Number.isNaN(dt.getTime());
    if (validDt) {
      dayKeys.add(formatDayKey(dt));
      monthlyMinutes[dt.getMonth()] += Math.max(1, mins);
      weekdayMinutes[dt.getDay()] += Math.max(1, mins);
      hourBuckets[dt.getHours()] += Math.max(1, mins);
    }

    if (!longestSession || mins > longestSession.minutes) {
      longestSession = {
        gameName: gEntry.name,
        username: accEntry.username,
        minutes: mins,
        dateStr: validDt ? dt.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "",
      };
    }
  }

  // Fallback account count if user has accounts with last_launched_at in this year but no ended sessions yet
  if (usedAccountKeys.size === 0) {
    for (const a of accounts) {
      if (a.last_launched_at) {
        const d = new Date(a.last_launched_at);
        if (!Number.isNaN(d.getTime()) && (d.getFullYear() === year || isAllTimeFallback)) {
          usedAccountKeys.add(`id:${a.user_id}`);
        }
      }
    }
  }

  const denom = Math.max(1, totalMinutes);
  const topGames: RankedGame[] = [...gameMap.values()]
    .sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions)
    .slice(0, 5)
    .map(g => ({ ...g, sharePct: Math.round((g.minutes / denom) * 100) }));

  const topAccounts: RankedAccount[] = [...accMap.values()]
    .sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions)
    .slice(0, 5)
    .map(a => ({ ...a, sharePct: Math.round((a.minutes / denom) * 100) }));

  let peakMonthIdx = 0;
  for (let i = 1; i < 12; i++) if (monthlyMinutes[i] > monthlyMinutes[peakMonthIdx]) peakMonthIdx = i;

  let peakWeekdayIdx = 0;
  for (let i = 1; i < 7; i++) if (weekdayMinutes[i] > weekdayMinutes[peakWeekdayIdx]) peakWeekdayIdx = i;

  let peakHour = 20;
  let peakHourVal = -1;
  for (let h = 0; h < 24; h++) {
    if (hourBuckets[h] > peakHourVal) {
      peakHourVal = hourBuckets[h];
      peakHour = h;
    }
  }

  let timeVibe: TimeVibe = "evening_strategist";
  if (peakHour >= 5 && peakHour < 12) timeVibe = "early_bird";
  else if (peakHour >= 12 && peakHour < 18) timeVibe = "day_grinder";
  else if (peakHour >= 18 && peakHour < 23) timeVibe = "evening_strategist";
  else timeVibe = "night_owl";

  const metrics = getWrappedMetrics(year);
  const peakFromHistory = computePeakConcurrentFromSessions(records);
  const peakConcurrent = Math.max(
    metrics.peakConcurrent,
    peakFromHistory,
    records.length > 0 ? 1 : 0,
  );

  const avgSessionMin = records.length > 0 ? Math.round(totalMinutes / records.length) : 0;
  const accountsUsedCount = usedAccountKeys.size;
  const uniqueGamesCount = gameMap.size;
  const topAccountShare = topAccounts[0]?.sharePct ?? 0;

  let archetype: ArchetypeId = "loyal_main";
  if (peakConcurrent >= 3 || accountsUsedCount >= 5) archetype = "fleet_commander";
  else if (avgSessionMin >= 90 || (longestSession && longestSession.minutes >= 240)) archetype = "afk_architect";
  else if (uniqueGamesCount >= 8) archetype = "realm_hopper";
  else if (totalMinutes >= 600 && topAccountShare >= 65) archetype = "loyal_main";
  else archetype = "marathon_legend";

  const topLaunchGroup = Object.entries(metrics.groupUses)
    .sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const currentTheme = localStorage.getItem("reiya_theme") || metrics.favoriteTheme || null;

  return {
    year,
    isAllTimeFallback,
    totalMinutes,
    totalSessions: records.length,
    avgSessionMin,
    totalAccountsManaged: accounts.length,
    accountsUsedCount,
    peakConcurrent,
    uniqueGamesCount,
    activeDays: dayKeys.size,
    longestStreak: computeLongestStreak(dayKeys),
    longestSession,
    monthlyMinutes,
    peakMonthIdx,
    weekdayMinutes,
    peakWeekdayIdx,
    timeVibe,
    peakHour,
    topGames,
    topAccounts,
    archetype,
    ramFreedMb: metrics.ramFreedMb,
    afkSaves: metrics.afkSaves,
    topLaunchGroup,
    favoriteTheme: currentTheme,
  };
}

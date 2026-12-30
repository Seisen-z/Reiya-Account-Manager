import { useCallback, useState } from "react";
import type { PresetId } from "./performance";

/** A saved set of accounts with the game and private server they join together. */
export interface LaunchGroup {
  id: string;
  name: string;
  userIds: number[];
  /** Empty opens the Roblox app instead of a game. */
  placeId: string;
  gameName: string;
  accessCode: string;
  /** Optional Performance preset applied automatically before launching this group. */
  perfPreset?: PresetId | "";
  /** Optional AFK auto-restart interval in hours (0 or undefined = disabled). */
  autoRestartHours?: number;
  /** Optional daily local time ("HH:MM", 24h) to auto-launch this group. */
  scheduledTime?: string;
}

const KEY = "reiya_launch_groups";

export function loadLaunchGroups(): LaunchGroup[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(saved) ? saved.filter(g => g?.id && Array.isArray(g.userIds)) : [];
  } catch { return []; }
}

export function useLaunchGroups() {
  const [groups, setGroups] = useState(loadLaunchGroups);
  const change = useCallback((edit: (groups: LaunchGroup[]) => LaunchGroup[]) => {
    const next = edit(loadLaunchGroups());
    localStorage.setItem(KEY, JSON.stringify(next));
    setGroups(next);
  }, []);
  /** Adds a group, or replaces the one with the same ID. */
  const save = useCallback((group: LaunchGroup) => change(all =>
    all.some(g => g.id === group.id) ? all.map(g => g.id === group.id ? group : g) : [...all, group]), [change]);
  const remove = useCallback((id: string) => change(all => all.filter(g => g.id !== id)), [change]);
  return { groups, save, remove };
}

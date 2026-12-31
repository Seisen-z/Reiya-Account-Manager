import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { recordPeakConcurrent } from "../lib/recap";

export interface LiveSession {
  user_id: number | null;
  username: string;
  avatar_url: string;
  game_name: string;
  place_id: string;
  pid: number;
  started_at: string;
  memory_mb: number;
  cpu_percent: number;
  hwnd: number;
}

interface SessionsContextType {
  sessions: LiveSession[];
  refreshSessions: () => Promise<LiveSession[]>;
}

const SessionsContext = createContext<SessionsContextType>({
  sessions: [],
  refreshSessions: async () => [],
});

function sessionsEqual(a: LiveSession[], b: LiveSession[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.pid !== y.pid ||
      x.user_id !== y.user_id ||
      x.place_id !== y.place_id ||
      x.game_name !== y.game_name ||
      x.memory_mb !== y.memory_mb ||
      x.cpu_percent !== y.cpu_percent ||
      x.hwnd !== y.hwnd
    ) {
      return false;
    }
  }
  return true;
}

export function SessionsProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState<LiveSession[]>([]);

  const refreshSessions = useCallback(async (): Promise<LiveSession[]> => {
    try {
      const next = await invoke<LiveSession[]>("get_live_sessions");
      if (next.length > 0) recordPeakConcurrent(next.length);
      setSessions(prev => (sessionsEqual(prev, next) ? prev : next));
      return next;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;

    void refreshSessions();

    listen("session-status-changed", () => {
      if (active) void refreshSessions();
    }).then(fn => {
      if (!active) fn();
      else unlisten = fn;
    });

    const interval = setInterval(() => {
      if (!document.hidden && active) void refreshSessions();
    }, 5000);

    const onVis = () => {
      if (!document.hidden && active) void refreshSessions();
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
      if (unlisten) unlisten();
    };
  }, [refreshSessions]);

  return (
    <SessionsContext.Provider value={{ sessions, refreshSessions }}>
      {children}
    </SessionsContext.Provider>
  );
}

export function useSessions() {
  return useContext(SessionsContext);
}

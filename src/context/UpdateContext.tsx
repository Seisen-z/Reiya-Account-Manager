import { createContext, useContext, useState, useEffect, useRef, useCallback, ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface UpdateInfo {
  has_update: boolean;
  version: string;
  download_url: string;
  notes: string;
  current: string;
}

/**
 * - idle: up to date (or not checked yet)
 * - available: a newer version exists, download not started
 * - downloading: downloading/verifying in the background
 * - ready: downloaded and verified — restart to install
 * - installing: restart requested, Reiya is closing
 * - error: the last download or install attempt failed
 */
export type UpdateStatus = "idle" | "available" | "downloading" | "ready" | "installing" | "error";

export interface UpdateProgress {
  percent: number;
  downloaded: number;
  total: number;
}

interface UpdateContextType {
  updateInfo: UpdateInfo | null;
  currentVersion: string;
  checking: boolean;
  status: UpdateStatus;
  /** Version that is available/downloading/ready. */
  targetVersion: string;
  progress: UpdateProgress;
  error: string;
  startDownload: () => void;
  restartToUpdate: () => void;
}

const UpdateContext = createContext<UpdateContextType>({
  updateInfo: null,
  currentVersion: "",
  checking: true,
  status: "idle",
  targetVersion: "",
  progress: { percent: 0, downloaded: 0, total: 0 },
  error: "",
  startDownload: () => {},
  restartToUpdate: () => {},
});

export function useUpdate() {
  return useContext(UpdateContext);
}

const CHECK_EVERY_MS = 60 * 60 * 1000; // hourly while Reiya is open

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [currentVersion, setCurrentVersion] = useState("");
  const [checking, setChecking] = useState(true);
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [targetVersion, setTargetVersion] = useState("");
  const [progress, setProgress] = useState<UpdateProgress>({ percent: 0, downloaded: 0, total: 0 });
  const [error, setError] = useState("");
  // Latest values for async callbacks
  const statusRef = useRef(status);
  statusRef.current = status;
  const targetRef = useRef(targetVersion);
  targetRef.current = targetVersion;
  const infoRef = useRef<UpdateInfo | null>(null);
  // Set when the previous install failed: don't retry silently, let the user press Try again.
  const lastInstallFailed = useRef(false);

  const startDownload = useCallback(() => {
    const info = infoRef.current;
    if (!info || statusRef.current === "downloading" || statusRef.current === "installing") return;
    lastInstallFailed.current = false;
    setStatus("downloading");
    setError("");
    setProgress({ percent: 0, downloaded: 0, total: 0 });
    invoke("download_update", { url: info.download_url, version: info.version })
      .then(() => setStatus("ready"))
      .catch(e => { setError(String(e)); setStatus("error"); });
  }, []);

  const restartToUpdate = useCallback(() => {
    setStatus("installing");
    // On success Reiya exits and the installer reopens it on the new version.
    invoke("install_pending_update").catch(e => { setError(String(e)); setStatus("error"); });
  }, []);

  const check = useCallback(async () => {
    const s = statusRef.current;
    if (s === "downloading" || s === "installing") return;
    try {
      const info = await invoke<UpdateInfo>("check_for_update");
      if (!info.has_update) return;
      infoRef.current = info;
      setUpdateInfo(info);
      // Already have this version downloaded and ready, or waiting on Try again? Keep it.
      if ((s === "ready" || s === "error") && targetRef.current === info.version) return;
      setTargetVersion(info.version);
      const pending = await invoke<string | null>("get_pending_update").catch(() => null);
      if (pending === info.version) {
        setStatus("ready");
        setProgress(p => ({ ...p, percent: 100 }));
      } else if (lastInstallFailed.current) {
        setStatus("error");
      } else {
        setStatus("available");
        startDownload(); // download quietly in the background
      }
    } catch { /* offline or server error: try again next time */ }
  }, [startDownload]);

  // Live download progress from the backend
  useEffect(() => {
    const unlisten = listen<{ percent: number; downloaded: number; total: number; phase: string }>("update-progress", e => {
      const { percent, downloaded, total, phase } = e.payload;
      setProgress({ percent, downloaded, total });
      if (phase === "ready") setStatus("ready");
    });
    return () => { unlisten.then(f => f()); };
  }, []);

  // First check, then hourly
  useEffect(() => {
    invoke<string>("get_app_version").then(setCurrentVersion).catch(() => setCurrentVersion("1.0.0"));

    (async () => {
      // A previous update that failed to install
      const failed = await invoke<string | null>("take_update_failure_marker").catch(() => null);
      if (failed) {
        lastInstallFailed.current = true;
        setError(`The last update didn't install (${failed}).`);
      }
      // An update downloaded earlier is still waiting to be installed
      const pending = await invoke<string | null>("get_pending_update").catch(() => null);
      if (pending) {
        setTargetVersion(pending);
        setStatus("ready");
        setProgress({ percent: 100, downloaded: 0, total: 0 });
      }
      await check();
      setChecking(false);
    })();

    const timer = setInterval(() => { void check(); }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <UpdateContext.Provider value={{
      updateInfo, currentVersion, checking, status, targetVersion, progress, error,
      startDownload, restartToUpdate,
    }}>
      {children}
    </UpdateContext.Provider>
  );
}

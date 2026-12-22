import { createContext, useContext, useState, useEffect, useRef, useCallback, ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface UpdateInfo {
  has_update: boolean;
  version: string;
  download_url: string;
  notes: string;
  current: string;
}

/**
 * - idle: up to date (or not checked yet)
 * - available: a newer version exists
 * - starting: handing over to the update window, Reiya is closing
 * - error: the update could not start, or the last one didn't install
 */
export type UpdateStatus = "idle" | "available" | "starting" | "error";

interface UpdateContextType {
  updateInfo: UpdateInfo | null;
  currentVersion: string;
  checking: boolean;
  status: UpdateStatus;
  /** Version that is available. */
  targetVersion: string;
  error: string;
  /** Close Reiya and open the update window, which downloads and installs. */
  startUpdate: () => void;
  /** Manual "Check for updates". Resolves true when a newer version exists. */
  checkNow: () => Promise<boolean>;
}

const UpdateContext = createContext<UpdateContextType>({
  updateInfo: null,
  currentVersion: "",
  checking: true,
  status: "idle",
  targetVersion: "",
  error: "",
  startUpdate: () => {},
  checkNow: async () => false,
});

export function useUpdate() {
  return useContext(UpdateContext);
}

const FIRST_CHECK_MS = 8_000; // shortly after launch
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000; // then every 4 hours while Reiya is open

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [currentVersion, setCurrentVersion] = useState("");
  const [checking, setChecking] = useState(true);
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [targetVersion, setTargetVersion] = useState("");
  const [error, setError] = useState("");
  // Latest values for async callbacks
  const statusRef = useRef(status);
  statusRef.current = status;
  const targetRef = useRef(targetVersion);
  targetRef.current = targetVersion;
  const infoRef = useRef<UpdateInfo | null>(null);
  // Set when the previous install failed: don't retry silently, let the user press Try again.
  const lastInstallFailed = useRef(false);

  const startUpdate = useCallback(() => {
    const info = infoRef.current;
    if (!info || statusRef.current === "starting") return;
    lastInstallFailed.current = false;
    statusRef.current = "starting";
    setStatus("starting");
    setError("");
    // On success Reiya exits.
    invoke("start_update", { url: info.download_url, version: info.version })
      .catch(e => { setError(String(e)); setStatus("error"); });
  }, []);

  const check = useCallback(async (): Promise<boolean> => {
    const s = statusRef.current;
    if (s === "starting") return false;
    try {
      const info = await invoke<UpdateInfo>("check_for_update");
      if (!info.has_update) return false;
      infoRef.current = info;
      setUpdateInfo(info);
      // Already showing why this version failed? Keep it.
      if (s === "error" && targetRef.current === info.version) return true;
      setTargetVersion(info.version);
      if (lastInstallFailed.current) {
        setStatus("error");
      } else {
        setStatus("available"); // wait for "Update now"
      }
      return true;
    } catch { return false; /* offline or server error: try again next time */ }
  }, []);

  // First check, then every few hours
  useEffect(() => {
    invoke<string>("get_app_version").then(setCurrentVersion).catch(() => setCurrentVersion("1.0.0"));

    (async () => {
      // A previous update that failed to install
      const failed = await invoke<string | null>("take_update_failure_marker").catch(() => null);
      if (failed) {
        lastInstallFailed.current = true;
        setError(`The last update didn't install (${failed}).`);
      }
      setChecking(false);
    })();

    // "Check for updates" switched off only stops these; checking by hand still works.
    const automatic = async () => {
      const settings = await invoke<any>("get_settings").catch(() => null);
      if (settings?.CheckForUpdates !== false) await check();
    };
    const first = setTimeout(() => { void automatic(); }, FIRST_CHECK_MS);
    const timer = setInterval(() => { void automatic(); }, CHECK_EVERY_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <UpdateContext.Provider value={{
      updateInfo, currentVersion, checking, status, targetVersion, error,
      startUpdate, checkNow: check,
    }}>
      {children}
    </UpdateContext.Provider>
  );
}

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

export interface UpdateProgress {
  downloaded: number;
  total: number;
  percent: number;
  speed: number;
}

/**
 * - idle: up to date (or not checked yet)
 * - available: a newer version exists (not currently downloading)
 * - downloading: downloading the installer in the background while Reiya stays active
 * - verifying: checking SHA-256 and Ed25519 signature after download finishes
 * - ready: downloaded and verified; waiting for the user to restart & install
 * - installing: handing off to the signed silent installer
 * - error: the download or previous install failed
 */
export type UpdateStatus = "idle" | "available" | "downloading" | "verifying" | "ready" | "installing" | "error";

interface UpdateContextType {
  updateInfo: UpdateInfo | null;
  currentVersion: string;
  checking: boolean;
  status: UpdateStatus;
  /** Version that is available, downloading, or ready. */
  targetVersion: string;
  progress: UpdateProgress;
  error: string;
  /** Whether the in-app update dialog is currently visible. Hiding it does NOT stop downloads. */
  modalOpen: boolean;
  openModal: () => void;
  closeModal: () => void;
  /** Start downloading the available update inside the active app. */
  startDownload: () => void;
  /** Abort an active in-app download and clean up partial files. */
  stopDownload: () => void;
  /** Install the already-downloaded, verified update and reopen Reiya. */
  installNow: () => void;
  /** Smart primary action: opens modal, starts download if available/errored, or installs if ready. */
  startUpdate: () => void;
  /** Manual "Check for updates". Resolves true when a newer version exists. */
  checkNow: () => Promise<boolean>;
}

const EMPTY_PROGRESS: UpdateProgress = { downloaded: 0, total: 0, percent: 0, speed: 0 };

const UpdateContext = createContext<UpdateContextType>({
  updateInfo: null,
  currentVersion: "",
  checking: true,
  status: "idle",
  targetVersion: "",
  progress: EMPTY_PROGRESS,
  error: "",
  modalOpen: false,
  openModal: () => {},
  closeModal: () => {},
  startDownload: () => {},
  stopDownload: () => {},
  installNow: () => {},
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
  const [progress, setProgress] = useState<UpdateProgress>(EMPTY_PROGRESS);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);

  // Latest values for async callbacks
  const statusRef = useRef(status);
  statusRef.current = status;
  const targetRef = useRef(targetVersion);
  targetRef.current = targetVersion;
  const infoRef = useRef<UpdateInfo | null>(null);
  // Set when the previous install failed: don't retry silently, let the user click Update now.
  const lastInstallFailed = useRef(false);
  // Remember if the user explicitly pressed Stop Download for a version so auto-checks don't restart it.
  const stoppedVersionRef = useRef("");
  // Avoid auto-popping the modal repeatedly for the same version during periodic 4h checks.
  const announcedVersionRef = useRef("");

  const openModal = useCallback(() => setModalOpen(true), []);
  const closeModal = useCallback(() => setModalOpen(false), []);

  const installNow = useCallback(() => {
    if (statusRef.current === "installing") return;
    statusRef.current = "installing";
    setStatus("installing");
    setError("");
    // On success Reiya exits while the signed installer updates and reopens it.
    invoke("install_pending_update").catch(e => {
      statusRef.current = "error";
      setError(String(e));
      setStatus("error");
    });
  }, []);

  const startDownload = useCallback(() => {
    const info = infoRef.current;
    if (!info) return;
    const s = statusRef.current;
    if (s === "downloading" || s === "verifying" || s === "installing") {
      setModalOpen(true);
      return;
    }
    if (s === "ready" && targetRef.current === info.version) {
      setModalOpen(true);
      return;
    }

    lastInstallFailed.current = false;
    stoppedVersionRef.current = "";
    statusRef.current = "downloading";
    setStatus("downloading");
    setError("");
    setProgress(EMPTY_PROGRESS);
    setModalOpen(true);

    const began = Date.now();
    let unlisten: (() => void) | null = null;
    let finished = false;

    void (async () => {
      try {
        const stopListening = await listen<{ downloaded: number; total: number; percent: number; phase?: string }>(
          "update-progress",
          ({ payload }) => {
            if (finished || stoppedVersionRef.current === info.version) return;
            const seconds = (Date.now() - began) / 1000;
            const speed = seconds > 0.3 ? payload.downloaded / seconds : 0;
            setProgress({
              downloaded: payload.downloaded,
              total: payload.total,
              percent: payload.percent,
              speed,
            });
            if (payload.phase === "verifying") {
              statusRef.current = "verifying";
              setStatus("verifying");
            }
          },
        );
        if (finished) stopListening();
        else unlisten = stopListening;

        await invoke("download_update", { url: info.download_url, version: info.version });
        finished = true;
        if (unlisten) { unlisten(); unlisten = null; }
        statusRef.current = "ready";
        setStatus("ready");
        setProgress(prev => ({ ...prev, percent: 100 }));
      } catch (e) {
        finished = true;
        if (unlisten) { unlisten(); unlisten = null; }
        const msg = String(e);
        if (msg === "CANCELLED" || stoppedVersionRef.current === info.version) {
          statusRef.current = "available";
          setStatus("available");
          setProgress(EMPTY_PROGRESS);
          setError("");
        } else {
          statusRef.current = "error";
          setStatus("error");
          setError(msg);
        }
      }
    })();
  }, []);

  const stopDownload = useCallback(() => {
    if (statusRef.current !== "downloading") return;
    stoppedVersionRef.current = targetRef.current;
    statusRef.current = "available";
    setStatus("available");
    setProgress(EMPTY_PROGRESS);
    setError("");
    void invoke("cancel_update_download").catch(() => {});
  }, []);

  const startUpdate = useCallback(() => {
    const s = statusRef.current;
    setModalOpen(true);
    if (s === "ready") {
      installNow();
    } else if (s === "available" || s === "error") {
      startDownload();
    }
  }, [installNow, startDownload]);

  const check = useCallback(async (manual = false): Promise<boolean> => {
    const s = statusRef.current;
    if (s === "installing") return false;
    try {
      const info = await invoke<UpdateInfo>("check_for_update");
      if (!info.has_update) return false;
      infoRef.current = info;
      setUpdateInfo(info);
      setTargetVersion(info.version);

      // Already downloading, verifying, or ready for this version.
      if ((s === "downloading" || s === "verifying" || s === "ready") && targetRef.current === info.version) {
        if (manual) setModalOpen(true);
        return true;
      }
      // Already showing why this version failed.
      if (s === "error" && targetRef.current === info.version) {
        if (manual) setModalOpen(true);
        return true;
      }

      if (lastInstallFailed.current) {
        statusRef.current = "error";
        setStatus("error");
        if (manual) setModalOpen(true);
        return true;
      }

      statusRef.current = "available";
      setStatus("available");

      // Open the in-app dialog and start downloading automatically while Reiya stays active,
      // unless the user already stopped this version or we already announced it automatically.
      const shouldAutoStart = manual || (stoppedVersionRef.current !== info.version && announcedVersionRef.current !== info.version);
      if (shouldAutoStart) {
        announcedVersionRef.current = info.version;
        startDownload();
      }
      return true;
    } catch { return false; /* offline or server error: try again next time */ }
  }, [startDownload]);

  const checkNow = useCallback(() => check(true), [check]);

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
      // An already-downloaded, verified update waiting from an earlier session
      const pending = await invoke<string | null>("get_pending_update").catch(() => null);
      if (pending && !failed) {
        targetRef.current = pending;
        setTargetVersion(pending);
        statusRef.current = "ready";
        setStatus("ready");
        setProgress({ downloaded: 0, total: 0, percent: 100, speed: 0 });
      }
      setChecking(false);
    })();

    // "Check for updates" switched off only stops these; checking by hand still works.
    const automatic = async () => {
      const settings = await invoke<any>("get_settings").catch(() => null);
      if (settings?.CheckForUpdates !== false) await check(false);
    };
    const first = setTimeout(() => { void automatic(); }, FIRST_CHECK_MS);
    const timer = setInterval(() => { void automatic(); }, CHECK_EVERY_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <UpdateContext.Provider value={{
      updateInfo, currentVersion, checking, status, targetVersion, progress, error,
      modalOpen, openModal, closeModal, startDownload, stopDownload, installNow,
      startUpdate, checkNow,
    }}>
      {children}
    </UpdateContext.Provider>
  );
}

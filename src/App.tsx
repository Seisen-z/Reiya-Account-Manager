import { useState, useEffect, lazy, Suspense } from "react";
import { applyRestoredPreferences } from "./lib/cloudRestorePreferences";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router-dom";
import TopBar       from "./components/TopBar";
import { ErrorBoundary } from "./components/ErrorBoundary";
import Home         from "./pages/Home";
const Accounts = lazy(() => import("./pages/Accounts"));
const AccountGenerator = lazy(() => import("./pages/AccountGenerator"));
const Utilities = lazy(() => import("./pages/Utilities"));
const Settings = lazy(() => import("./pages/Settings"));
const WindowsPage = lazy(() => import("./pages/Windows"));
const Bootstrapper = lazy(() => import("./pages/Bootstrapper"));
const ThemePage = lazy(() => import("./pages/Theme"));
const Premium = lazy(() => import("./pages/Premium"));
import PremiumAutoBackup from "./components/PremiumAutoBackup";
import SeasonalBackdrop from "./components/SeasonalBackdrop";
const Performance = lazy(() => import("./pages/Performance"));
const Changelog = lazy(() => import("./pages/Changelog"));
const LaunchProgress = lazy(() => import("./pages/LaunchProgress"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const AppLock = lazy(() => import("./pages/AppLock"));
const SecuritySetup = lazy(() => import("./pages/SecuritySetup"));
const VaultUnlock = lazy(() => import("./pages/VaultUnlock"));
const ReiyaWrapped = lazy(() => import("./components/ReiyaWrapped"));
import { BootstrapperProvider } from "./context/BootstrapperContext";
import { SavedGamesProvider } from "./context/SavedGamesContext";
import { SessionsProvider } from "./context/SessionsContext";
import { UpdateWatcher } from "./components/UpdateWatcher";
import { UpdateProvider } from "./context/UpdateContext";
import { useLanguage } from "./context/LanguageContext";
import { applyDisplay } from "./lib/display";
import { LoginQueueBar } from "./components/LoginQueueBar";
import { QuickSearch } from "./components/QuickSearch";
import { GuidedTour } from "./components/GuidedTour";
import { recordRamFreedMb, WRAPPED_OPEN_EVENT } from "./lib/recap";

const PAGE_LABELS: Record<string, string> = {
  "/":             "On Home",
  "/accounts":     "Managing Accounts",
  "/windows":      "Arranging Windows",
  "/performance":  "Tuning Performance",
  "/utilities":    "Using Utilities",
  "/bootstrapper": "Using Bootstrapper",
  "/theme":        "Customizing Themes",
  "/settings":     "In Settings",
  "/changelog":    "Viewing Changelog",
  "/account-generator": "Generating Accounts",
};

function AppContent() {
  const { t } = useLanguage();
  const location = useLocation();
  const isProgressWindow = location.pathname === "/launch-progress";

  useEffect(() => {
    if (isProgressWindow) return;
    if (localStorage.getItem("reiya_discord_rpc_enabled") === "false") return;
    const label = PAGE_LABELS[location.pathname] ?? "In App";
    invoke("update_discord_rpc", { page: label }).catch(() => {});
  }, [location.pathname]);

  if (isProgressWindow) {
    return (
      <Suspense fallback={null}>
        <Routes>
          <Route path="/launch-progress" element={<LaunchProgress />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <div className="app">
      <SeasonalBackdrop />
      <PremiumAutoBackup />
      <TopBar />
      <div className="app-body">
        <main className="main">
          <ErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={<p role="status" style={{ padding: 28, color: "var(--t2)" }}>{t("ui_loading")}</p>}>
          <Routes>
            <Route path="/"             element={<Home />} />
            <Route path="/accounts"     element={<Accounts />} />
            <Route path="/windows"      element={<WindowsPage />} />
            <Route path="/performance"  element={<Performance />} />
            <Route path="/utilities"    element={<Utilities />} />
            <Route path="/bootstrapper" element={<Bootstrapper />} />
            <Route path="/premium" element={<Premium />} />
            <Route path="/theme"        element={<ThemePage />} />
            <Route path="/settings"     element={<Settings />} />
            <Route path="/changelog"    element={<Changelog />} />
            <Route path="/account-generator" element={<AccountGenerator />} />
            <Route path="*"             element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}

function AppInner() {
  const { t, setLanguage } = useLanguage();
  const { hydrateTheme } = useTheme();
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [startError, setStartError] = useState("");
  const [onboardingDone, setOnboardingDone] = useState(
    () => localStorage.getItem("reiya_onboarding_v1") === "done"
  );
  const [securitySetupDone, setSecuritySetupDone] = useState(
    () => localStorage.getItem("reiya_security_setup_v1") === "done" || localStorage.getItem("reiya_onboarding_v1") === "done"
  );
  const [securityMode, setSecurityMode]   = useState<"default" | "password" | null>(null);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [locked, setLocked]               = useState(false);
  const [lockOnMinimize, setLockOnMinimize] = useState(false);
  const [wrappedOpen, setWrappedOpen]     = useState(false);

  useEffect(() => {
    const onOpen = () => setWrappedOpen(true);
    window.addEventListener(WRAPPED_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(WRAPPED_OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    const restorePreferences=async()=>{
      const preferences=await invoke<Record<string,string>|null>("premium_restore_preferences",{acknowledge:false});
      if(preferences){
        applyRestoredPreferences(preferences);
        await invoke("premium_restore_preferences",{acknowledge:true});
        setOnboardingDone(localStorage.getItem("reiya_onboarding_v1")==="done");
        setSecuritySetupDone(localStorage.getItem("reiya_security_setup_v1")==="done"||localStorage.getItem("reiya_onboarding_v1")==="done");
      }
    };
    restorePreferences().then(()=>Promise.all([
      invoke<any>("get_settings").catch(() => ({})),
      invoke<string>("get_security_mode").catch(() => "default"),
    ])).then(([settings, secMode]) => {
      setReady(true);
      setSecurityMode(secMode === "password" ? "password" : "default");
      if (secMode !== "password") setVaultUnlocked(true);
      if (settings?.Language) setLanguage(settings.Language);
      hydrateTheme(settings?.ThemeName);
      applyDisplay(settings ?? {});
      if (settings?.AppLockEnabled) setLocked(true);
      if (settings?.AppLockOnMinimize) setLockOnMinimize(true);
      localStorage.setItem("reiya_use_bootstrapper", settings?.UseBootstrapperLaunch !== false ? "true" : "false");
      const rpcEnabled = settings?.DiscordRpcEnabled !== false;
      localStorage.setItem("reiya_discord_rpc_enabled", rpcEnabled ? "true" : "false");
      if (rpcEnabled) invoke("start_discord_rpc").catch(() => {});
    }).catch(e => setStartError(String(e)));
  }, []);

  // Presence heartbeat — powers the "online now" count shown in the top bar
  useEffect(() => {
    invoke("send_heartbeat").catch(() => {});
    const id = setInterval(() => invoke("send_heartbeat").catch(() => {}), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!lockOnMinimize) return;
    let unlisten: (() => void) | null = null;
    listen("window-restored-from-tray", () => setLocked(true)).then(u => { unlisten = u; });
    return () => { if (unlisten) unlisten(); };
  }, [lockOnMinimize]);

  // Surface a subtle toast when the user triggers a system-wide global hotkey.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;
    listen<{ action: string; count?: number; freedMb?: number }>("global-hotkey-action", ({ payload }) => {
      if (payload.action === "sort") toast.info(t("ui_arrange_now"));
      else if (payload.action === "mute") toast.info(payload.count ? t("perf_alts_muted").replace("{1}", String(payload.count)) : t("perf_mute_none"));
      else if (payload.action === "unmute") toast.info(payload.count ? t("perf_alts_unmuted").replace("{1}", String(payload.count)) : t("perf_mute_none"));
      else if (payload.action === "trim") {
        if (payload.freedMb) recordRamFreedMb(payload.freedMb);
        toast.info(payload.count ? t("perf_trimmed_msg").replace("{1}", String(payload.freedMb ?? 0)).replace("{2}", String(payload.count)) : t("ui_no_roblox_windows_are_open"));
      }
    }).then(fn => {
      if (!active) fn();
      else unlisten = fn;
    });
    return () => { active = false; if (unlisten) unlisten(); };
  }, [toast, t]);

  if (startError) return <main style={{ padding: 40 }}><h2>Reiya could not finish starting</h2><p>{startError}</p><p>{t("ui_close_roblox_and_any_windows_using")}</p><button onClick={() => invoke("premium_restart")}>{t("ui_restart_and_retry")}</button></main>;
  if (!ready) {
    return (
      <div style={{
        position: "fixed", inset: 0, background: "#000000",
        display: "flex", alignItems: "center", justifyContent: "center",
      }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ animation: "spin 1s linear infinite" }}>
            <path d="M21 12a9 9 0 1 1-6.219-8.56" />
          </svg>
          <span style={{ fontSize: 11, color: "var(--t3)", fontWeight: 600 }}>{t("loading_config")}</span>
        </div>
      </div>
    );
  }

  const needsVaultUnlock = securityMode === "password" && !vaultUnlocked;

  return (
    <BrowserRouter>
      <BootstrapperProvider>
        <SavedGamesProvider>
        <SessionsProvider>
        <ConfirmProvider>
          <Suspense fallback={null}>
            {needsVaultUnlock && <VaultUnlock onUnlocked={() => setVaultUnlocked(true)} />}
            {!needsVaultUnlock && locked && <AppLock onUnlocked={() => setLocked(false)} />}
            {!needsVaultUnlock && !securitySetupDone && (
              <SecuritySetup onDone={(mode) => {
                setSecurityMode(mode);
                setVaultUnlocked(true);
                setSecuritySetupDone(true);
                localStorage.setItem("reiya_security_setup_v1", "done");
              }} />
            )}
            {!needsVaultUnlock && securitySetupDone && !onboardingDone && (
              <Onboarding onDone={() => setOnboardingDone(true)} />
            )}
          </Suspense>
          {!needsVaultUnlock && <AppContent />}
          {!needsVaultUnlock && !locked && <RefundNotice />}
          {!needsVaultUnlock && !locked && securitySetupDone && onboardingDone && <><QuickSearch /><GuidedTour /><LoginQueueBar /></>}
          {wrappedOpen && (
            <ErrorBoundary resetKey="reiya-wrapped">
              <Suspense fallback={<div style={{ position: "fixed", inset: 0, zIndex: 99998, background: "#D4FF4F", color: "#0B0B0D", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 900, fontSize: 16 }}>Loading Reiya Wrapped…</div>}>
                <ReiyaWrapped onClose={() => setWrappedOpen(false)} />
              </Suspense>
            </ErrorBoundary>
          )}
        </ConfirmProvider>
        </SessionsProvider>
        </SavedGamesProvider>
      </BootstrapperProvider>
    </BrowserRouter>
  );
}

import { ConfirmProvider } from "./components/ConfirmDialog";
import { RefundNotice } from "./components/RefundNotice";
import { LanguageProvider } from "./context/LanguageContext";
import { ThemeProvider, useTheme } from "./context/ThemeContext";
import { ToastProvider, useToast } from "./components/Toast";
const Updater = lazy(() => import("./pages/Updater"));

export default function App() {
  if (window.location.pathname === "/updater") return <Suspense fallback={null}><Updater /></Suspense>;

  if (window.location.pathname === "/launch-progress") {
    return (
      <LanguageProvider>
        <ThemeProvider>
          <Suspense fallback={null}><LaunchProgress /></Suspense>
        </ThemeProvider>
      </LanguageProvider>
    );
  }

  return (
    <UpdateProvider>
      <LanguageProvider>
        <ThemeProvider>
          <ToastProvider>
            <AppInner />
            <UpdateWatcher />
          </ToastProvider>
        </ThemeProvider>
      </LanguageProvider>
    </UpdateProvider>
  );
}

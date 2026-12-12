import { useState, useEffect, lazy, Suspense } from "react";
import { applyRestoredPreferences } from "./lib/cloudRestorePreferences";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router-dom";
import TitleBar     from "./components/TitleBar";
import Sidebar      from "./components/Sidebar";
import Home         from "./pages/Home";
import Accounts     from "./pages/Accounts";
const Hub = lazy(() => import("./pages/Hub"));
const AccountGenerator = lazy(() => import("./pages/AccountGenerator"));
const Utilities = lazy(() => import("./pages/Utilities"));
const Settings = lazy(() => import("./pages/Settings"));
const WindowsPage = lazy(() => import("./pages/Windows"));
const Bootstrapper = lazy(() => import("./pages/Bootstrapper"));
const ThemePage = lazy(() => import("./pages/Theme"));
const Premium = lazy(() => import("./pages/Premium"));
import PremiumAutoBackup from "./components/PremiumAutoBackup";
const Changelog = lazy(() => import("./pages/Changelog"));
import LaunchProgress from "./pages/LaunchProgress";
import Onboarding    from "./pages/Onboarding";
import AppLock       from "./pages/AppLock";
import SecuritySetup from "./pages/SecuritySetup";
import VaultUnlock   from "./pages/VaultUnlock";
import { BootstrapperProvider } from "./context/BootstrapperContext";
import { SavedGamesProvider } from "./context/SavedGamesContext";
import { UpdateWatcher } from "./components/UpdateWatcher";
import { UpdateProvider } from "./context/UpdateContext";
import { useLanguage } from "./context/LanguageContext";

const PAGE_LABELS: Record<string, string> = {
  "/":             "On Home",
  "/accounts":     "Managing Accounts",
  "/windows":      "Arranging Windows",
  "/hub":          "Using Hub",
  "/utilities":    "Using Utilities",
  "/bootstrapper": "Using Bootstrapper",
  "/theme":        "Customizing Themes",
  "/settings":     "In Settings",
  "/changelog":    "Viewing Changelog",
  "/account-generator": "Generating Accounts",
};

function AppContent() {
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
      <Routes>
        <Route path="/launch-progress" element={<LaunchProgress />} />
      </Routes>
    );
  }

  return (
    <div className="app">
      <PremiumAutoBackup />
      <TitleBar />
      <div className="app-body">
        <Sidebar />
        <main className="main">
          <Suspense fallback={<p role="status" style={{ padding: 28, color: "var(--t2)" }}>Loading page…</p>}>
          <Routes>
            <Route path="/"             element={<Home />} />
            <Route path="/accounts"     element={<Accounts />} />
            <Route path="/windows"      element={<WindowsPage />} />
            <Route path="/hub"          element={<Hub />} />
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
        </main>
      </div>
    </div>
  );
}

function AppInner() {
  const { t, setLanguage } = useLanguage();
  const { hydrateTheme } = useTheme();
  const [ready, setReady] = useState(false);
    const [refundCleanupError,setRefundCleanupError]=useState("");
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

  useEffect(() => {
    const restorePreferences=async()=>{
      const refund=await invoke<{erased:boolean}>("premium_refund_check");
      if(refund.erased){localStorage.clear();sessionStorage.clear();await invoke("premium_refund_ack");await invoke("premium_restart");return;}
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
      if (settings?.AppLockEnabled) setLocked(true);
      if (settings?.AppLockOnMinimize) setLockOnMinimize(true);
      localStorage.setItem("reiya_use_bootstrapper", settings?.UseBootstrapperLaunch !== false ? "true" : "false");
      const rpcEnabled = settings?.DiscordRpcEnabled !== false;
      localStorage.setItem("reiya_discord_rpc_enabled", rpcEnabled ? "true" : "false");
      if (rpcEnabled) invoke("start_discord_rpc").catch(() => {});
    }).catch(e=>setRefundCleanupError(String(e)));
  }, []);

  useEffect(()=>{let running=false;const timer=setInterval(async()=>{if(running)return;running=true;try{const r=await invoke<{erased:boolean}>("premium_refund_check");if(r.erased){setReady(false);localStorage.clear();sessionStorage.clear();await invoke("premium_refund_ack");await invoke("premium_restart");}}catch(e){setRefundCleanupError(String(e));}finally{running=false;}},60000);return()=>clearInterval(timer);},[]);
  // Presence heartbeat — powers the "online now" count shown in the sidebar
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

  if(refundCleanupError)return <main style={{padding:40}}><h2>Refund data cleanup needs attention</h2><p>{refundCleanupError}</p><p>Close Roblox and any windows using Reiya files, then restart Reiya to retry.</p><button onClick={()=>invoke("premium_restart")}>Restart and retry</button></main>;
  if (!ready) {
    return (
      <div style={{
        position: "fixed", inset: 0, background: "#07080a",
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
        <ConfirmProvider>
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
          {!needsVaultUnlock && <AppContent />}
        </ConfirmProvider>
        </SavedGamesProvider>
      </BootstrapperProvider>
    </BrowserRouter>
  );
}

import { ConfirmProvider } from "./components/ConfirmDialog";
import { LanguageProvider } from "./context/LanguageContext";
import { ThemeProvider, useTheme } from "./context/ThemeContext";
import { ToastProvider } from "./components/Toast";
import Updater from "./pages/Updater";

export default function App() {
  if (window.location.pathname === "/updater") return <Updater />;

  if (window.location.pathname === "/launch-progress") {
    return (
      <LanguageProvider>
        <ThemeProvider>
          <LaunchProgress />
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

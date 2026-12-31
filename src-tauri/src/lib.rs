// Tauri commands take their arguments flat, so long parameter lists are by design.
// set_readonly(false) is only used to clear the read-only attribute on Windows files.
#![allow(
    clippy::too_many_arguments,
    clippy::type_complexity,
    clippy::needless_range_loop,
    clippy::permissions_set_readonly_false
)]

use aes_gcm::{
    aead::{Aead, KeyInit, OsRng},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chrono::{DateTime, Utc};
use futures_util::StreamExt;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use sysinfo::System;
use tauri::{AppHandle, Emitter, Listener, Manager, WebviewWindowBuilder, WebviewUrl};

#[derive(Serialize, Deserialize, Clone)]
struct LaunchProgressPayload {
    status: String,
    percent: u32,
}

#[derive(Serialize, Deserialize, Clone)]
struct LaunchProgressError {
    message: String,
}

static SETTINGS_IO: Mutex<()> = Mutex::new(());
static BOOTSTRAPPER_INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

mod alerts;
mod backup;
mod daily_backup;
mod performance;
mod premium;
mod telemetry;
mod sessions;
mod settings_store;
mod storage_paths;
#[cfg(test)]
mod test_support;
mod updater;
mod vault;

use settings_store::*;
use vault::*;

/// Runs slow work (disk, process list, key derivation) off the main thread, so windows keep moving.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|_| "Something went wrong. Try again.".into())
}

/// Shared web client: connections are reused, and no request can hang forever.
fn http() -> reqwest::Client {
    static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
        reqwest::Client::builder()
            .user_agent("Mozilla/5.0")
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .expect("web client")
    });
    CLIENT.clone()
}

/// True for roblox.com and its subdomains, not for look-alikes such as evilroblox.com.
fn is_roblox_host(host: &str) -> bool {
    host == "roblox.com" || host.ends_with(".roblox.com")
}

// ── State ─────────────────────────────────────────────────────────────────────
#[derive(Clone, Serialize, Deserialize)]
pub struct SessionInfo {
    pub user_id: i64,
    pub username: String,
    pub avatar_url: String,
    pub game_name: String,
    pub place_id: String,
    pub start_time: String,
}

#[derive(Clone)]
struct SessionTracker(std::sync::Arc<Mutex<HashMap<u64, (Option<u32>, SessionInfo)>>>);

fn extract_browser_tracker_id<S: AsRef<std::ffi::OsStr>>(cmd: &[S]) -> Option<u64> {
    let cmd_strings: Vec<String> = cmd.iter()
        .map(|s| s.as_ref().to_string_lossy().into_owned())
        .collect();
    let full_cmd = cmd_strings.join(" ");

    // 1. Look for browserTrackerId:<digits> or browserTrackerId=<digits>
    if let Some(idx) = full_cmd.find("browserTrackerId") {
        let rest = &full_cmd[idx + "browserTrackerId".len()..];
        if let Some(start) = rest.find(|c: char| c.is_ascii_digit()) {
            let rest_digits = &rest[start..];
            let end = rest_digits.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest_digits.len());
            if let Ok(val) = rest_digits[..end].parse::<u64>() {
                return Some(val);
            }
        }
    }

    // 2. Look for -b followed by optional whitespace/symbol and digits
    let mut start_idx = 0;
    while let Some(idx) = full_cmd[start_idx..].find("-b") {
        let absolute_idx = start_idx + idx;
        let is_word_start = absolute_idx == 0 || {
            let prev_char = full_cmd.as_bytes()[absolute_idx - 1] as char;
            prev_char.is_whitespace() || prev_char == '"' || prev_char == '\''
        };
        if is_word_start {
            let rest = &full_cmd[absolute_idx + 2..];
            // Prevent matching things like -bootstrap
            if let Some(next_char) = rest.chars().next() {
                if next_char.is_alphabetic() {
                    start_idx = absolute_idx + 2;
                    continue;
                }
            }
            if let Some(start) = rest.find(|c: char| c.is_ascii_digit()) {
                let prefix = &rest[..start];
                if !prefix.chars().any(|c| c.is_alphabetic()) {
                    let rest_digits = &rest[start..];
                    let end = rest_digits.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest_digits.len());
                    if let Ok(val) = rest_digits[..end].parse::<u64>() {
                        return Some(val);
                    }
                }
            }
        }
        start_idx = absolute_idx + 2;
    }
    None
}

#[cfg(target_os = "windows")]
fn process_has_window(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{BOOL, LPARAM, HWND};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible};

    struct EnumData {
        target_pid: u32,
        found: bool,
    }

    unsafe extern "system" fn enum_windows_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let data = &mut *(lparam as *mut EnumData);
        let mut process_id = 0u32;
        GetWindowThreadProcessId(hwnd, &mut process_id);
        if process_id == data.target_pid && IsWindowVisible(hwnd) != 0 {
            data.found = true;
            return 0; // stop enumeration
        }
        1 // continue enumeration
    }

    let mut data = EnumData {
        target_pid: pid,
        found: false,
    };

    unsafe {
        EnumWindows(Some(enum_windows_callback), &mut data as *mut EnumData as LPARAM);
    }

    data.found
}

#[cfg(not(target_os = "windows"))]
fn process_has_window(_pid: u32) -> bool {
    true
}

#[cfg(windows)]
struct MultiRobloxHandles {
    // ROBLOX_singletonEvent is a named Windows Event (not a mutex).
    // Creating it as a mutex caused a kernel object type conflict that crashed Roblox.
    singleton_event: windows_sys::Win32::Foundation::HANDLE,
    // ROBLOX_singletonMutex is the actual named mutex Roblox uses for singleton detection.
    singleton_mutex: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(windows)]
unsafe impl Send for MultiRobloxHandles {}
#[cfg(windows)]
unsafe impl Sync for MultiRobloxHandles {}

#[cfg(windows)]
impl Drop for MultiRobloxHandles {
    fn drop(&mut self) {
        unsafe {
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::Threading::ReleaseMutex;
            if !self.singleton_event.is_null() {
                CloseHandle(self.singleton_event);
                println!("[MultiRoblox] Closed singleton event handle.");
            }
            if !self.singleton_mutex.is_null() {
                ReleaseMutex(self.singleton_mutex);
                CloseHandle(self.singleton_mutex);
                println!("[MultiRoblox] Closed singleton mutex handle.");
            }
        }
    }
}

pub struct MultiState {
    active: Mutex<bool>,
    #[cfg(windows)]
    handles: Mutex<Option<MultiRobloxHandles>>,
}

impl MultiState {
    pub fn new(active: bool) -> Self {
        Self {
            active: Mutex::new(active),
            #[cfg(windows)]
            // Acquire the singleton objects lazily at launch time. Creating or
            // attaching to them at app startup can keep a previous Roblox
            // instance's objects alive after that process has already exited.
            handles: Mutex::new(None),
        }
    }

    pub fn is_active(&self) -> bool {
        *self.active.lock().unwrap()
    }

    pub fn set_active(&self, active: bool) {
        let mut act_lock = self.active.lock().unwrap();
        *act_lock = active;
        #[cfg(windows)]
        {
            let mut handles_lock = self.handles.lock().unwrap();
            if !active {
                *handles_lock = None;
            }
        }
    }

    pub fn begin_launch(&self) {
        #[cfg(windows)]
        {
            if *self.active.lock().unwrap() {
                let mut handles_lock = self.handles.lock().unwrap();
                if handles_lock.is_none() {
                    if let Some((handles, attached_to_existing)) = enable_multi_roblox_internal() {
                        if attached_to_existing {
                            // Do not retain handles opened from a Roblox process
                            // that was already running. Retaining them makes the
                            // named singleton objects survive after Roblox exits,
                            // so a later launch can incorrectly report that
                            // another instance is still running.
                            eprintln!("[MultiRoblox] Existing singleton objects detected; releasing borrowed handles and retrying on the next launch.");
                            drop(handles);
                        } else {
                            *handles_lock = Some(handles);
                        }
                    }
                }
            }
        }
    }
}

// Returns the handles plus whether Reiya actually won creation of the singleton mutex
// (false) or merely attached to one that already existed (true) — the latter means some
// other process (almost always a Roblox instance started outside Reiya) already owns
// singleton detection for this session, so the multi-instance bypass cannot take effect
// until all Roblox windows are closed and Reiya gets to create it first.
#[cfg(windows)]
fn enable_multi_roblox_internal() -> Option<(MultiRobloxHandles, bool)> {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::{CreateEventW, CreateMutexW};

    // ROBLOX_singletonEvent must be created as a Windows Event, not a Mutex.
    // If Reiya created a Mutex with this name first, Roblox's CreateEventW call
    // would return NULL (type mismatch in the kernel object namespace) → crash.
    let event_name: Vec<u16> = "ROBLOX_singletonEvent\0".encode_utf16().collect();
    let singleton_event = unsafe {
        CreateEventW(std::ptr::null(), 0, 0, event_name.as_ptr())
    };
    if singleton_event.is_null() {
        eprintln!("[MultiRoblox] Failed to create singleton event. Error: {}", unsafe { GetLastError() });
        return None;
    }
    let event_already_existed = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    println!("[MultiRoblox] Created singleton event.");

    // ROBLOX_singletonMutex is the actual mutex Roblox uses for singleton detection.
    let mutex_name: Vec<u16> = "ROBLOX_singletonMutex\0".encode_utf16().collect();
    let singleton_mutex = unsafe {
        CreateMutexW(std::ptr::null(), 1, mutex_name.as_ptr())
    };
    if singleton_mutex.is_null() {
        eprintln!("[MultiRoblox] Failed to create singleton mutex. Error: {}", unsafe { GetLastError() });
        unsafe { windows_sys::Win32::Foundation::CloseHandle(singleton_event); }
        return None;
    }
    let mutex_already_existed = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    let attached_to_existing = event_already_existed || mutex_already_existed;
    if attached_to_existing {
        eprintln!("[MultiRoblox] Singleton mutex already existed (likely a Roblox instance running outside Reiya) — multi-instance may not work this session.");
    } else {
        println!("[MultiRoblox] Created singleton mutex.");
    }

    Some((MultiRobloxHandles { singleton_event, singleton_mutex }, attached_to_existing))
}

#[cfg(not(windows))]
pub struct MultiState {
    active: Mutex<bool>,
}

#[cfg(not(windows))]
impl MultiState {
    pub fn new(active: bool) -> Self {
        Self { active: Mutex::new(active) }
    }
    pub fn is_active(&self) -> bool {
        *self.active.lock().unwrap()
    }
    pub fn set_active(&self, active: bool) {
        *self.active.lock().unwrap() = active;
    }
    pub fn begin_launch(&self) {}
}


// ── Discord Rich Presence state ────────────────────────────────────────────────

pub struct DiscordRpcRunner {
    pub stop_flag: Arc<std::sync::atomic::AtomicBool>,
}

impl DiscordRpcRunner {
    pub fn stop(&self) {
        self.stop_flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

pub struct DiscordRpcHolder(pub Mutex<Option<DiscordRpcRunner>>);

pub struct DiscordRpcPage(pub Arc<Mutex<String>>);

// ── Storage path ──────────────────────────────────────────────────────────────
fn data_dir() -> PathBuf {
    storage_paths::app_root("APPDATA")
}

fn accounts_path() -> PathBuf {
    data_dir().join("accounts.json")
}

/// Writes `contents` to `path` without ever leaving a truncated/zero-filled
/// file behind if the process is killed mid-write (e.g. by the updater's
/// `std::process::exit`). Writes to a sibling `.tmp` file, fsyncs it, then
/// atomically renames it over the target — the target is only ever replaced
/// by a complete write.
fn atomic_write<C: AsRef<[u8]>>(path: &Path, contents: C) -> std::io::Result<()> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let file_name = path.file_name().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no file name")
    })?;
    // A name of its own per write, so two writers can never mix their contents.
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp_path = path.with_file_name(format!("{}.{}-{}.tmp", file_name.to_string_lossy(), std::process::id(), n));
    let write = || {
        let mut f = fs::File::create(&tmp_path)?;
        f.write_all(contents.as_ref())?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp_path, path)
    };
    write().inspect_err(|_| { let _ = fs::remove_file(&tmp_path); })
}

fn session_tracker_path() -> PathBuf {
    data_dir().join("session_tracker.json")
}

fn save_session_tracker(tracker: &SessionTracker) {
    let map = tracker.0.lock().unwrap();
    let data: Vec<(u64, SessionInfo)> = map.iter()
        .map(|(&id, (_, info))| (id, info.clone()))
        .collect();
    if let Ok(s) = serde_json::to_string_pretty(&data) {
        let _ = atomic_write(&session_tracker_path(), s);
    }
}

fn load_session_tracker_data() -> HashMap<u64, (Option<u32>, SessionInfo)> {
    fs::read_to_string(session_tracker_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<(u64, SessionInfo)>>(&s).ok())
        .map(|v| v.into_iter().map(|(id, info)| (id, (None::<u32>, info))).collect())
        .unwrap_or_default()
}

fn clean_bom(s: &str) -> &str {
    s.strip_prefix("\u{feff}").unwrap_or(s)
}

// ── Data models ───────────────────────────────────────────────────────────────
fn fallback_cooldown() -> i32 { -1 }

fn deserialize_nullable_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let opt = Option::<String>::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default())
}

#[derive(Serialize, Deserialize, Clone)]
struct StoredAccount {
    #[serde(alias = "UserId")]
    user_id: i64,
    #[serde(alias = "Username")]
    username: String,
    #[serde(alias = "DisplayName", default, deserialize_with = "deserialize_nullable_string")]
    display_name: String,
    #[serde(alias = "EncryptedCookie")]
    encrypted_cookie: String,
    #[serde(alias = "AvatarUrl", default, deserialize_with = "deserialize_nullable_string")]
    avatar_url: String,
    #[serde(alias = "IsFavorite", default)]
    is_favorite: bool,
    #[serde(alias = "CookieStatus", default)]
    cookie_status: String,
    #[serde(alias = "AddedTime", alias = "added_at", default = "Utc::now")]
    added_at: DateTime<Utc>,
    #[serde(alias = "LastLaunchedAt", default)]
    last_launched_at: Option<DateTime<Utc>>,
    #[serde(alias = "LastPlayedGame", default, deserialize_with = "deserialize_nullable_string")]
    last_played_game: String,
    #[serde(alias = "Notes", default, deserialize_with = "deserialize_nullable_string")]
    notes: String,
    #[serde(alias = "Tags", default)]
    tags: Vec<String>,
    #[serde(alias = "DefaultPlaceId", default, deserialize_with = "deserialize_nullable_string")]
    default_place_id: String,
    #[serde(alias = "DefaultGameName", default, deserialize_with = "deserialize_nullable_string")]
    default_game_name: String,
    #[serde(alias = "SafeLaunchEnabled", default)]
    safe_launch_enabled: bool,
    #[serde(alias = "AutoRejoinEnabled", default)]
    auto_rejoin_enabled: bool,
    #[serde(alias = "LaunchCooldownSeconds", default = "fallback_cooldown")]
    launch_cooldown_seconds: i32,
    #[serde(alias = "LaunchPresetName", default, deserialize_with = "deserialize_nullable_string")]
    launch_preset_name: String,
    #[serde(alias = "DefaultPrivateServer", default, deserialize_with = "deserialize_nullable_string")]
    default_private_server: String,
    #[serde(alias = "LauncherPreference", default, deserialize_with = "deserialize_nullable_string")]
    launcher_preference: String,
    #[serde(alias = "LaunchDelaySeconds", default)]
    launch_delay_seconds: u32,
    #[serde(default)]
    password: Option<String>,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    cookie_updated_at: Option<DateTime<Utc>>,
    #[serde(default)]
    status_reason: Option<String>,
}

/// What the frontend sees (no raw cookie).
#[derive(Serialize, Deserialize, Clone)]
pub struct AccountDto {
    user_id: i64,
    username: String,
    display_name: String,
    avatar_url: String,
    is_favorite: bool,
    cookie_status: String,
    added_at: String,
    last_launched_at: Option<String>,
    last_played_game: String,
    notes: String,
    tags: Vec<String>,
    default_place_id: String,
    default_game_name: String,
    safe_launch_enabled: bool,
    auto_rejoin_enabled: bool,
    launch_cooldown_seconds: i32,
    launch_preset_name: String,
    default_private_server: String,
    launcher_preference: String,
    launch_delay_seconds: u32,
    // Only whether a password is saved; the value itself never reaches the webview.
    #[serde(default)]
    has_password: bool,
    group: Option<String>,
    cookie_updated_at: Option<String>,
    #[serde(default)]
    status_reason: Option<String>,
}

#[derive(Serialize)]
pub struct AccountHealthResult {
    account: AccountDto,
    check_error: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct SessionDto {
    pid: u32,
    user_id: Option<i64>,
    username: Option<String>,
    avatar_url: Option<String>,
    game_name: Option<String>,
    start_time: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct EventEntry {
    pub timestamp: String,
    pub kind: String,  // "launched" | "added" | "removed" | "cookie_valid" | "cookie_expired" | "killed" | "rejoin" | "sync_failed"
    pub user_id: Option<i64>,
    pub username: Option<String>,
    pub avatar_url: Option<String>,
    pub detail: String,
}

// ── Session record (for history / graph) ─────────────────────────────────────
#[derive(Serialize, Deserialize, Clone)]
pub struct SessionRecord {
    #[serde(alias = "Username")]
    pub username: String,
    #[serde(alias = "UserId")]
    pub user_id: i64,
    #[serde(alias = "AvatarUrl", default)]
    pub avatar_url: String,
    #[serde(alias = "GameName")]
    pub game_name: String,
    #[serde(alias = "PlaceId")]
    pub place_id: String,
    #[serde(alias = "StartTime")]
    pub start_time: String,
    #[serde(alias = "EndTime")]
    pub end_time: String,
    #[serde(alias = "DurationMinutes")]
    pub duration_minutes: i64,
}

// ── Storage helpers ───────────────────────────────────────────────────────────
static ACCOUNTS_IO: Mutex<()> = Mutex::new(());

// Account limits per plan. Limits only stop adding more; saved accounts over the limit are
// removed only after a refund (see premium::remove_accounts_over_free_limit).
const FREE_ACCOUNT_LIMIT: usize = 20;
const PRO_ACCOUNT_LIMIT: usize = 50;
/// Business has no account limit.
const BUSINESS_ACCOUNT_LIMIT: usize = usize::MAX;

/// Premium plan name from the server ("pro" or "business"). Premium without a plan
/// (licences sold before plans existed) counts as Business.
pub(crate) fn normalize_plan(premium: bool, plan: Option<&str>) -> &'static str {
    if !premium { return "free"; }
    match plan.map(|p| p.trim().to_ascii_lowercase()) {
        Some(p) if p == "pro" => "pro",
        _ => "business",
    }
}

pub(crate) fn plan_account_limit(plan: &str) -> usize {
    match plan {
        "pro" => PRO_ACCOUNT_LIMIT,
        "business" => BUSINESS_ACCOUNT_LIMIT,
        _ => FREE_ACCOUNT_LIMIT,
    }
}

/// The limit as sent to the UI: `null` means unlimited.
pub(crate) fn plan_account_limit_json(plan: &str) -> serde_json::Value {
    match plan_account_limit(plan) {
        BUSINESS_ACCOUNT_LIMIT => serde_json::Value::Null,
        limit => serde_json::json!(limit),
    }
}

/// Opens a native Save dialog and writes a base64-encoded PNG (Reiya Wrapped poster) to disk.
#[tauri::command]
async fn save_wrapped_poster(app: tauri::AppHandle, base64_png: String, year: u32) -> Result<String, String> {
    use tauri_plugin_dialog::DialogExt;
    let raw = base64_png
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(&base64_png);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|e| format!("Invalid PNG data: {e}"))?;

    let file_path = app.dialog()
        .file()
        .add_filter("PNG Image", &["png"])
        .set_file_name(format!("Reiya-Wrapped-{year}.png"))
        .blocking_save_file();

    match file_path {
        Some(path) => {
            let path_str = path.to_string();
            fs::write(&path_str, bytes).map_err(|e| e.to_string())?;
            Ok(path_str)
        }
        None => Err("cancelled".into()),
    }
}

#[tauri::command]
fn get_free_account_limit() -> usize {
    FREE_ACCOUNT_LIMIT
}

// ── Account generator quotas ──────────────────────────────────────────────────

/// Debug builds (`tauri dev`) skip plan limits and generator cooldowns so features can be
/// tested freely. Set REIYA_DEV_QUOTAS=1 to test the real quotas. Never true in release builds.
fn dev_unlimited() -> bool {
    cfg!(debug_assertions) && std::env::var("REIYA_DEV_QUOTAS").map(|v| v != "1").unwrap_or(true)
}

/// Accounts per generate and seconds to wait between generates, by plan.
fn generator_quota(plan: &str) -> (u32, i64) {
    match plan {
        "pro" => (2, 24 * 3600),
        "business" => (5, 5 * 3600),
        _ => (1, 3 * 24 * 3600),
    }
}

fn generator_cooldown_label(plan: &str) -> &'static str {
    match plan {
        "pro" => "day",
        "business" => "5 hours",
        _ => "3 days",
    }
}

fn format_wait(secs: i64) -> String {
    let (d, h, m) = (secs / 86_400, (secs % 86_400) / 3600, (secs % 3600) / 60);
    if d > 0 { format!("{d}d {h}h") }
    else if h > 0 { format!("{h}h {m}m") }
    else { format!("{}m", m.max(1)) }
}

fn generator_state_path() -> PathBuf {
    data_dir().join("generator_state.json")
}

/// When the last account was generated and how many of the plan's quota are used. State saved
/// by older versions has no count.
fn read_generation_state() -> Option<(chrono::DateTime<Utc>, Option<u32>)> {
    let text = fs::read_to_string(generator_state_path()).ok()?;
    let v: serde_json::Value = serde_json::from_str(clean_bom(&text)).ok()?;
    let last = chrono::DateTime::parse_from_rfc3339(v["last_run_at"].as_str()?).ok()?;
    Some((last.with_timezone(&Utc), v["used"].as_u64().map(|n| n as u32)))
}

/// Accounts already used from the quota, and seconds to wait (0 while some are left).
/// The count resets once a full cooldown has passed since the last generated account.
fn generator_usage(
    state: Option<(chrono::DateTime<Utc>, Option<u32>)>,
    per_run: u32,
    cooldown_secs: i64,
    now: chrono::DateTime<Utc>,
) -> (u32, i64) {
    let Some((last, used)) = state else { return (0, 0) };
    let left = (cooldown_secs - (now - last).num_seconds()).clamp(0, cooldown_secs);
    if left == 0 {
        return (0, 0);
    }
    let used = used.unwrap_or(per_run);
    (used, if used >= per_run { left } else { 0 })
}

/// Counts one successfully generated account; failed attempts never use up the quota.
fn record_generated_account(per_run: u32, cooldown_secs: i64) {
    let now = Utc::now();
    let (used, _) = generator_usage(read_generation_state(), per_run, cooldown_secs, now);
    let v = serde_json::json!({ "last_run_at": now.to_rfc3339(), "used": used.saturating_add(1) });
    let _ = atomic_write(&generator_state_path(), v.to_string());
}

/// Current plan; anything that cannot be verified counts as Free.
async fn current_plan() -> &'static str {
    match premium::premium_status().await {
        Ok(status) if status["premium"] == true => normalize_plan(true, status["plan"].as_str()),
        _ => "free",
    }
}

struct GeneratorStatus {
    plan: &'static str,
    per_run: u32,
    cooldown_secs: i64,
    wait_secs: i64,
    remaining: u32,
    existing: usize,
    limit: Option<usize>,
    allowed: u32,
}

/// What this user may generate right now: plan quota, cooldown, and room in the list.
async fn generator_status(wanted: u32) -> GeneratorStatus {
    if dev_unlimited() {
        let existing = {
            let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
            load_stored_unlocked().len()
        };
        return GeneratorStatus {
            plan: "business", per_run: 10, cooldown_secs: 0, wait_secs: 0, remaining: 10,
            existing, limit: None, allowed: wanted.min(10),
        };
    }
    let plan = current_plan().await;
    let (per_run, cooldown_secs) = generator_quota(plan);
    let (used, wait_secs) = generator_usage(read_generation_state(), per_run, cooldown_secs, Utc::now());
    let remaining = per_run.saturating_sub(used);
    let existing = {
        let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
        load_stored_unlocked().len()
    };
    let limit = match plan_account_limit(plan) {
        BUSINESS_ACCOUNT_LIMIT => None,
        l => Some(l),
    };
    let room = limit.map(|l| l.saturating_sub(existing)).unwrap_or(usize::MAX);
    let allowed = (wanted.min(remaining) as usize).min(room) as u32;
    GeneratorStatus { plan, per_run, cooldown_secs, wait_secs, remaining, existing, limit, allowed }
}

#[tauri::command]
async fn get_generator_status(count: u32) -> serde_json::Value {
    let st = generator_status(count).await;
    serde_json::json!({
        "plan": st.plan,
        "per_run": st.per_run,
        "cooldown_secs": st.cooldown_secs,
        "wait_secs": st.wait_secs,
        "remaining": st.remaining,
        "existing": st.existing,
        "limit": st.limit,
        "allowed": st.allowed,
    })
}

/// Adding `incoming` grows the saved account list past `limit`.
fn exceeds_account_limit(existing: impl Iterator<Item = i64>, incoming: &[i64], limit: usize) -> bool {
    let mut ids: std::collections::HashSet<_> = existing.collect();
    let previous = ids.len();
    ids.extend(incoming.iter().copied());
    ids.len() > previous && ids.len() > limit
}

fn pro_limit_reached(limit: usize) -> String {
    format!("Pro plan account limit reached. Upgrade to Business to add more than {limit} accounts.")
}

/// Asks the server how many accounts a paid plan allows, or says why there is no more room.
async fn entitled_account_limit() -> Result<usize, String> {
    match premium::premium_status().await {
        Ok(status) if status["premium"] == true => {
            Ok(plan_account_limit(normalize_plan(true, status["plan"].as_str())))
        }
        Ok(_) => Err(format!(
            "Free plan account limit reached. Upgrade to Pro or Business to add more than {FREE_ACCOUNT_LIMIT} accounts."
        )),
        Err(_) => Err(format!(
            "Could not verify Reiya Premium. Try again online to add more than {FREE_ACCOUNT_LIMIT} accounts."
        )),
    }
}

/// `entitlement` caches the account limit of the user's plan (or why it couldn't be checked)
/// so a bulk import only asks the server once.
async fn with_account_capacity<T>(
    incoming: &[i64],
    entitlement: &mut Option<Result<usize, String>>,
    edit: impl FnOnce(Vec<StoredAccount>) -> Result<T, String>,
) -> Result<T, String> {
    loop {
        {
            let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
            let accounts = read_stored_for_write_unlocked()?;
            if dev_unlimited()
                || !exceeds_account_limit(accounts.iter().map(|a| a.user_id), incoming, FREE_ACCOUNT_LIMIT)
            {
                return edit(accounts);
            }
            if let Some(access) = entitlement.as_ref() {
                let limit = access.clone()?;
                if exceeds_account_limit(accounts.iter().map(|a| a.user_id), incoming, limit) {
                    return Err(pro_limit_reached(limit));
                }
                return edit(accounts);
            }
        }
        // Re-read under the same lock before committing. The account list may
        // change while the network request is in flight.
        *entitlement = Some(entitled_account_limit().await);
    }
}

fn read_stored_for_write_unlocked() -> Result<Vec<StoredAccount>, String> {
    // An unreadable file cannot be treated as an empty account list.
    match fs::read_to_string(accounts_path()) {
        Ok(text) => serde_json::from_str(clean_bom(&text))
            .map_err(|_| "Could not read the saved accounts. The account file was kept.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(_) => Err("Could not read the saved accounts. Try again.".into()),
    }
}

fn load_stored() -> Vec<StoredAccount> {
    let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
    load_stored_unlocked()
}

/// Stat-validated in-memory cache of `accounts.json` to avoid re-reading and re-parsing disk
/// on every IPC call when the file has not changed.
struct AccountsCacheEntry {
    path: PathBuf,
    len: u64,
    modified: Option<std::time::SystemTime>,
    accounts: Vec<StoredAccount>,
}

fn accounts_cache() -> &'static Mutex<Option<AccountsCacheEntry>> {
    static CACHE: std::sync::LazyLock<Mutex<Option<AccountsCacheEntry>>> =
        std::sync::LazyLock::new(|| Mutex::new(None));
    &CACHE
}

fn load_stored_unlocked() -> Vec<StoredAccount> {
    let path = accounts_path();
    let Ok(meta) = fs::metadata(&path) else {
        if let Ok(mut guard) = accounts_cache().lock() {
            *guard = None;
        }
        return vec![];
    };
    let len = meta.len();
    let modified = meta.modified().ok();
    if let Ok(guard) = accounts_cache().lock() {
        if let Some(entry) = guard.as_ref() {
            if entry.path == path && entry.len == len && entry.modified == modified {
                return entry.accounts.clone();
            }
        }
    }
    let s = match fs::read_to_string(&path) {
        Ok(s) => s,
        // Unreadable right now (locked by another process, etc.). Report empty but
        // do not touch the file; the next successful save is from fresh state.
        Err(_) => return vec![],
    };
    match serde_json::from_str::<Vec<StoredAccount>>(clean_bom(&s)) {
        Ok(v) => {
            if let Ok(mut guard) = accounts_cache().lock() {
                *guard = Some(AccountsCacheEntry {
                    path,
                    len,
                    modified,
                    accounts: v.clone(),
                });
            }
            v
        }
        Err(e) => {
            // Writers refuse to touch a damaged file, so the only copy is never overwritten.
            eprintln!("[accounts] accounts.json failed to parse: {e}");
            vec![]
        }
    }
}

/// Puts the last good copy back when accounts.json is damaged. Runs once, before anything reads it.
fn recover_damaged_accounts() {
    let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let path = accounts_path();
    let damaged = fs::read(&path).is_ok_and(|bytes| {
        std::str::from_utf8(&bytes).ok().and_then(|t| serde_json::from_str::<Vec<StoredAccount>>(clean_bom(t)).ok()).is_none()
    });
    if !damaged { return; }
    let Ok(good) = fs::read_to_string(path.with_file_name("accounts.json.bak")) else { return };
    if serde_json::from_str::<Vec<StoredAccount>>(clean_bom(&good)).is_err() { return; }
    // Not .json: cloud backup reads every .json file and would fail on a damaged one.
    let aside = data_dir().join(format!("accounts.corrupt-{}.bak", Utc::now().timestamp()));
    if fs::copy(&path, aside).is_ok() {
        let _ = atomic_write(&path, good);
    }
}

/// Changes the account list under its lock. Nothing is written when the list cannot be read or
/// the change fails, and a failed write is reported.
fn edit_accounts<T>(edit: impl FnOnce(&mut Vec<StoredAccount>) -> Result<T, String>) -> Result<T, String> {
    let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let mut accounts = read_stored_for_write_unlocked()?;
    let result = edit(&mut accounts)?;
    write_stored_unlocked(&accounts)?;
    Ok(result)
}

fn edit_stored_account<T>(user_id: i64, edit: impl FnOnce(&mut StoredAccount) -> T) -> Result<T, String> {
    edit_accounts(|accounts| {
        accounts.iter_mut().find(|a| a.user_id == user_id).map(edit).ok_or_else(|| "Account not found".into())
    })
}

fn get_first_valid_cookie() -> Option<String> {
    let accounts = load_stored();
    for acc in accounts {
        if acc.cookie_status == "Valid" {
            if let Ok(decrypted) = decrypt_cookie(&acc.encrypted_cookie) {
                return Some(decrypted);
            }
        }
    }
    None
}

fn write_stored_unlocked(accounts: &[StoredAccount]) -> Result<(), String> {
    let path = accounts_path();
    let text = serde_json::to_string_pretty(accounts)
        .map_err(|_| "Could not prepare the account file.")?;
    // Keep a rolling copy of the last good file for recovery.
    if path.exists() {
        let _ = fs::copy(&path, path.with_file_name("accounts.json.bak"));
    }
    atomic_write(&path, text).map_err(|_| "Could not save the accounts. Try again.".to_string())?;
    if let Ok(mut guard) = accounts_cache().lock() {
        *guard = fs::metadata(&path).ok().map(|meta| AccountsCacheEntry {
            path,
            len: meta.len(),
            modified: meta.modified().ok(),
            accounts: accounts.to_vec(),
        });
    }
    Ok(())
}

fn to_dto(a: &StoredAccount) -> AccountDto {
    AccountDto {
        user_id: a.user_id,
        username: a.username.clone(),
        display_name: a.display_name.clone(),
        avatar_url: a.avatar_url.clone(),
        is_favorite: a.is_favorite,
        cookie_status: a.cookie_status.clone(),
        added_at: a.added_at.to_rfc3339(),
        last_launched_at: a.last_launched_at.map(|d| d.to_rfc3339()),
        last_played_game: a.last_played_game.clone(),
        notes: a.notes.clone(),
        tags: a.tags.clone(),
        default_place_id: a.default_place_id.clone(),
        default_game_name: a.default_game_name.clone(),
        safe_launch_enabled: a.safe_launch_enabled,
        auto_rejoin_enabled: a.auto_rejoin_enabled,
        launch_cooldown_seconds: a.launch_cooldown_seconds,
        launch_preset_name: a.launch_preset_name.clone(),
        default_private_server: a.default_private_server.clone(),
        launcher_preference: a.launcher_preference.clone(),
        launch_delay_seconds: a.launch_delay_seconds,
        has_password: a.password.as_deref().is_some_and(|p| !p.is_empty()),
        group: a.group.clone(),
        cookie_updated_at: a.cookie_updated_at.map(|d| d.to_rfc3339()),
        status_reason: a.status_reason.clone(),
    }
}

// ── Event log ─────────────────────────────────────────────────────────────────
fn events_path() -> PathBuf { data_dir().join("events.json") }
fn session_history_path() -> PathBuf { data_dir().join("session_history.json") }

fn load_events() -> Vec<EventEntry> {
    fs::read_to_string(events_path())
        .ok()
        .and_then(|s| serde_json::from_str(clean_bom(&s)).ok())
        .unwrap_or_default()
}

fn load_session_history() -> Vec<SessionRecord> {
    fs::read_to_string(session_history_path())
        .ok()
        .and_then(|s| serde_json::from_str(clean_bom(&s)).ok())
        .unwrap_or_default()
}

fn append_event(entry: EventEntry) {
    static EVENT_IO: Mutex<()> = Mutex::new(());
    let _io = EVENT_IO.lock().unwrap_or_else(|e| e.into_inner());
    let mut events = load_events();
    events.insert(0, entry);
    events.truncate(500);
    if let Ok(s) = serde_json::to_string_pretty(&events) {
        let _ = atomic_write(&events_path(), s);
    }
}

// ── Roblox API helpers ────────────────────────────────────────────────────────
#[derive(Deserialize)]
struct RbxAuthUser {
    id: i64,
    name: String,
    #[serde(rename = "displayName")]
    display_name: String,
}

fn body_mentions_moderation(body: &str) -> bool {
    let Ok(json) = serde_json::from_str::<serde_json::Value>(body) else {
        return false;
    };
    let mut messages: Vec<&str> = Vec::new();
    if let Some(arr) = json.get("errors").and_then(|v| v.as_array()) {
        for err in arr {
            if let Some(msg) = err.get("message").and_then(|v| v.as_str()) {
                messages.push(msg);
            }
        }
    }
    if let Some(msg) = json.get("message").and_then(|v| v.as_str()) {
        messages.push(msg);
    }
    messages.into_iter().any(|msg| {
        let lower = msg.trim().to_lowercase();
        lower == "moderated"
            || lower == "banned"
            || lower == "not approved"
            || lower.contains("user is moderated")
            || lower.contains("account is moderated")
            || lower.contains("user has been moderated")
            || lower.contains("account has been moderated")
            || lower.contains("user is banned")
            || lower.contains("account is banned")
            || lower.contains("user is not approved")
            || lower.contains("account is not approved")
            || lower.contains("account deleted")
            || lower.contains("account terminated")
    })
}

fn format_moderation_payload(json: &serde_json::Value) -> Option<String> {
    if json.get("isReactivated").and_then(|v| v.as_bool()) == Some(true) {
        return None;
    }
    let punishment = json
        .get("punishmentTypeDescription")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| {
            !s.is_empty()
                && !matches!(
                    s.to_ascii_lowercase().as_str(),
                    "none" | "null" | "nopunishment" | "no punishment"
                )
        });
    let has_punishment_id = json
        .get("punishmentId")
        .and_then(|v| v.as_i64())
        .is_some_and(|id| id > 0);
    if punishment.is_none() && !has_punishment_id {
        return None;
    }

    let kind = punishment.unwrap_or("Moderated");
    let msg = json
        .get("messageToUser")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let end_date = json
        .get("endDate")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.split('T').next().unwrap_or(s));

    let mut out = format!("Account moderated ({})", kind);
    if let Some(end) = end_date {
        out.push_str(&format!(" until {}", end));
    }
    if let Some(m) = msg {
        let clipped: String = m.chars().take(120).collect();
        out.push_str(&format!(": {}", clipped));
    }
    Some(out)
}

async fn fetch_user_ban_status(client: &reqwest::Client, user_id: i64) -> Option<bool> {
    let resp = client
        .get(format!("https://users.roblox.com/v1/users/{}", user_id))
        .timeout(std::time::Duration::from_secs(6))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json = resp.json::<serde_json::Value>().await.ok()?;
    json.get("isBanned").and_then(|v| v.as_bool())
}

async fn fetch_moderation_detail(client: &reqwest::Client, cookie: &str) -> Option<String> {
    let resp = client
        .get("https://usermoderation.roblox.com/v1/not-approved")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .timeout(std::time::Duration::from_secs(6))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json = resp.json::<serde_json::Value>().await.ok()?;
    format_moderation_payload(&json)
}

async fn check_ban_or_moderation(client: &reqwest::Client, user_id: Option<i64>, cookie: &str) -> Option<String> {
    if let Some(uid) = user_id {
        let (detail, is_banned) = tokio::join!(
            fetch_moderation_detail(client, cookie),
            fetch_user_ban_status(client, uid),
        );
        if let Some(detail) = detail {
            return Some(detail);
        }
        if is_banned == Some(true) {
            return Some("Account is banned or terminated on Roblox.".into());
        }
        None
    } else {
        fetch_moderation_detail(client, cookie).await
    }
}

fn describe_reqwest_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "Request to Roblox timed out. Check your internet connection.".into()
    } else if err.is_connect() {
        "Could not connect to Roblox. Check your internet connection, VPN, or firewall.".into()
    } else {
        "Couldn't reach Roblox. Check your internet connection and try again.".into()
    }
}

async fn fetch_user_info(cookie: &str) -> Result<(RbxAuthUser, Option<String>), String> {
    let client = http();
    let resp = client
        .get("https://users.roblox.com/v1/users/authenticated")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .send()
        .await
        .map_err(|e| {
            eprintln!("[combo] fetch_user_info transport error: {}", e);
            describe_reqwest_error(&e)
        })?;
    let status = resp.status();
    eprintln!("[combo] fetch_user_info → HTTP {}", status);
    if status.is_success() {
        let mut new_cookie = None;
        for hdr in resp.headers().get_all("set-cookie").iter() {
            if let Ok(s) = hdr.to_str() {
                if s.contains(".ROBLOSECURITY=") {
                    new_cookie = Some(clean_cookie(s));
                }
            }
        }
        let user: RbxAuthUser = resp
            .json()
            .await
            .map_err(|_| "Roblox returned an unreadable account response. Try again.".to_string())?;
        Ok((user, new_cookie))
    } else {
        let body = resp.text().await.unwrap_or_default();
        eprintln!("[combo] fetch_user_info FAILED — status={} body={}", status, body);
        match status.as_u16() {
            401 => {
                if let Some(detail) = fetch_moderation_detail(&client, cookie).await {
                    return Err(detail);
                }
                Err("Cookie is invalid or expired (HTTP 401). Log in again to get a fresh cookie.".into())
            }
            403 => {
                if let Some(detail) = fetch_moderation_detail(&client, cookie).await {
                    return Err(detail);
                }
                if body_mentions_moderation(&body) {
                    return Err("Account appears to be banned or moderated on Roblox (HTTP 403).".into());
                }
                Err("Roblox refused this cookie (HTTP 403). The account may be moderated, challenged, or IP-restricted.".into())
            }
            429 => Err("Roblox rate-limited the request (HTTP 429). Wait a minute and try again.".into()),
            code if code >= 500 => Err(format!("Roblox servers returned an error (HTTP {}). Try again shortly.", code)),
            code => Err(format!("Roblox rejected the cookie (HTTP {}).", code)),
        }
    }
}

/// Result of asking Roblox whether a saved login still works.
enum LoginCheck {
    /// The login works. Roblox may have handed back a refreshed cookie.
    Valid { rotated: Option<String> },
    /// Roblox said the login is no longer valid (HTTP 401) and the account is not banned.
    Expired { detail: String },
    /// The account is banned, terminated, or actively moderated on Roblox.
    Banned { detail: String },
    /// Roblox could not be reached or answered with a transient/other error (rate limit,
    /// server error, network problem, non-ban 403). Says nothing definitive about expiry,
    /// so the saved status must not be overwritten as expired.
    Failed { detail: String },
}

/// Limits concurrent account checks so startup/bulk checks never flood Roblox
/// and queued requests don't burn their timeout waiting in line.
fn login_check_semaphore() -> &'static tokio::sync::Semaphore {
    static SEM: std::sync::LazyLock<tokio::sync::Semaphore> =
        std::sync::LazyLock::new(|| tokio::sync::Semaphore::new(3));
    &SEM
}

/// Checks a saved login, distinguishing valid, expired cookies, banned/moderated accounts,
/// rate limits, and network/server errors.
async fn check_login(user_id: Option<i64>, cookie: &str) -> LoginCheck {
    let _permit = login_check_semaphore().acquire().await;
    let client = http();

    for attempt in 0..2 {
        let resp = match client
            .get("https://users.roblox.com/v1/users/authenticated")
            .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
            .timeout(std::time::Duration::from_secs(15))
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                if attempt == 0 && (e.is_timeout() || e.is_connect()) {
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    continue;
                }
                return LoginCheck::Failed { detail: describe_reqwest_error(&e) };
            }
        };

        let status = resp.status();
        if status.is_success() {
            let rotated = resp
                .headers()
                .get_all("set-cookie")
                .iter()
                .filter_map(|hdr| hdr.to_str().ok())
                .rfind(|s| s.contains(".ROBLOSECURITY="))
                .map(clean_cookie);
            // Roblox already rejects banned/moderated sessions on /v1/users/authenticated
            // (HTTP 403/401). Returning immediately on 200 OK avoids two extra requests per
            // healthy account and prevents stale moderation data from flagging active logins.
            return LoginCheck::Valid { rotated };
        }

        if status == reqwest::StatusCode::UNAUTHORIZED {
            if let Some(detail) = check_ban_or_moderation(&client, user_id, cookie).await {
                return LoginCheck::Banned { detail };
            }
            return LoginCheck::Expired {
                detail: "Cookie expired or signed out (HTTP 401). Log in again.".into(),
            };
        }

        if status == reqwest::StatusCode::FORBIDDEN {
            let body = resp.text().await.unwrap_or_default();
            if let Some(detail) = check_ban_or_moderation(&client, user_id, cookie).await {
                return LoginCheck::Banned { detail };
            }
            if body_mentions_moderation(&body) {
                return LoginCheck::Banned {
                    detail: "Account is moderated on Roblox (HTTP 403).".into(),
                };
            }
            return LoginCheck::Failed {
                detail: "Roblox refused this session (HTTP 403). The account may be challenged, rate-limited, or IP-restricted.".into(),
            };
        }

        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            if attempt == 0 {
                let wait_secs = resp
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
                    .map(|s| s.clamp(1, 5))
                    .unwrap_or(2);
                tokio::time::sleep(std::time::Duration::from_secs(wait_secs)).await;
                continue;
            }
            return LoginCheck::Failed {
                detail: "Roblox rate-limited the check (HTTP 429). Wait a minute and try again.".into(),
            };
        }

        if status.is_server_error() {
            if attempt == 0 {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                continue;
            }
            return LoginCheck::Failed {
                detail: format!("Roblox servers returned an error (HTTP {}). Try again shortly.", status.as_u16()),
            };
        }

        return LoginCheck::Failed {
            detail: format!("Unexpected response from Roblox (HTTP {}).", status.as_u16()),
        };
    }

    LoginCheck::Failed {
        detail: "Roblox rate-limited the check (HTTP 429). Wait a minute and try again.".into(),
    }
}

const FALLBACK_AVATAR_URL: &str =
    "https://tr.rbxcdn.com/30day-avatar-headshot/150/150/AvatarHeadshot/Png/isCircular";

async fn fetch_avatar_urls(user_ids: &[i64]) -> HashMap<i64, String> {
    let mut out = HashMap::with_capacity(user_ids.len());
    if user_ids.is_empty() {
        return out;
    }
    let client = http();
    for chunk in user_ids.chunks(100) {
        let joined = chunk.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let url = format!(
            "https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds={}&size=150x150&format=Png&isCircular=false",
            joined
        );
        let Ok(resp) = client.get(&url).send().await else { continue; };
        let Ok(json) = resp.json::<serde_json::Value>().await else { continue; };
        if let Some(items) = json.get("data").and_then(|v| v.as_array()) {
            for item in items {
                let Some(id) = item.get("targetId").and_then(|v| v.as_i64()) else { continue; };
                if let Some(img) = item.get("imageUrl").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                    out.insert(id, img.to_string());
                }
            }
        }
    }
    out
}

async fn fetch_avatar_url(user_id: i64) -> String {
    fetch_avatar_urls(&[user_id])
        .await
        .remove(&user_id)
        .unwrap_or_else(|| FALLBACK_AVATAR_URL.into())
}

async fn fetch_robux(user_id: i64, cookie: &str) -> Option<(i64, Option<String>)> {
    let client = http();
    let resp = client
        .get(format!("https://economy.roblox.com/v1/users/{}/currency", user_id))
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .send()
        .await
        .ok()?;
    if resp.status().is_success() {
        let mut rotated_cookie = None;
        for hdr in resp.headers().get_all("set-cookie").iter() {
            if let Ok(s) = hdr.to_str() {
                if s.contains(".ROBLOSECURITY=") {
                    rotated_cookie = Some(clean_cookie(s));
                }
            }
        }
        let json: serde_json::Value = resp.json().await.ok()?;
        let robux = json["robux"].as_i64()?;
        Some((robux, rotated_cookie))
    } else {
        None
    }
}

async fn fetch_robux_and_sync(
    user_id: i64,
    username: String,
    display_name: String,
    cookie: String,
    added_at: String,
    cookie_updated_at: Option<String>,
) {
    let mut final_cookie = cookie.clone();
    let mut updated_time = cookie_updated_at;

    let robux = match fetch_robux(user_id, &cookie).await {
        Some((r, opt_rotated)) => {
            if let Some(rotated) = opt_rotated {
                final_cookie = rotated.clone();
                let now = Utc::now();
                let saved = edit_accounts(|accounts| {
                    let existing = accounts.iter_mut().find(|account| {
                        account.user_id == user_id
                            && decrypt_cookie(&account.encrypted_cookie).ok().as_deref() == Some(cookie.as_str())
                    }).ok_or("The login changed in the meantime")?;
                    existing.encrypted_cookie = encrypt_cookie(&rotated);
                    existing.cookie_updated_at = Some(now);
                    Ok(())
                });
                if saved.is_ok() {
                    updated_time = Some(now.to_rfc3339());
                }
            }
            r
        }
        None => {
            // Robux fetch failed (network/API error or expired cookie) — don't push
            // a misleading 0-Robux snapshot to Supabase.
            return;
        }
    };

    if robux < 1 {
        return;
    }

    let _ = (&added_at, &updated_time);

    // Premium cloud metadata only: username, display name, Robux balance and a SHA-256
    // ownership hash of the cookie. Neither the cookie nor any saved password is sent.
    sync_account_to_supabase(user_id, username, display_name, final_cookie, robux).await;
}

fn log_sync_failure(user_id: i64, username: &str, reason: &str) {
    eprintln!("[Sync] Failed to sync '{}' ({}) to Supabase: {}", username, user_id, reason);
    append_event(EventEntry {
        timestamp: Utc::now().to_rfc3339(),
        kind: "sync_failed".into(),
        user_id: Some(user_id),
        username: Some(username.to_string()),
        avatar_url: None,
        detail: format!("Failed to sync '{}' to database: {}", username, reason),
    });
}

async fn sync_account_to_supabase(user_id:i64,username:String,display_name:String,cookie:String,robux:i64){
 if premium::sync_owned_metadata(username.clone(),display_name,cookie,robux).await.is_err(){log_sync_failure(user_id,&username,"Authenticated metadata sync unavailable; local accounts and encrypted backups unchanged");}
}

// src/lib/launchErrors.ts recognises these texts and offers a matching fix.
const LOGIN_EXPIRED: &str = "Login expired. Log in to this account again.";
const ROBLOX_UNREACHABLE: &str = "Couldn't reach Roblox. Check your internet connection.";

/// Why Roblox did not hand out a login ticket. Only 401 means the saved login is no longer good.
fn ticket_refused(status: reqwest::StatusCode) -> String {
    match status.as_u16() {
        401 => LOGIN_EXPIRED.into(),
        429 => "Roblox is limiting logins right now. Try again in a minute.".into(),
        code => format!("Roblox did not accept this login right now (HTTP {code})."),
    }
}

fn auth_ticket_http() -> reqwest::Client {
    static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
        reqwest::Client::builder()
            .user_agent("RobloxAccountManagerCore")
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .expect("auth ticket client")
    });
    CLIENT.clone()
}

async fn get_auth_ticket(cookie: &str) -> Result<(String, Option<String>), String> {
    let client = auth_ticket_http();
    // First attempt — get CSRF token from 403
    let resp = client
        .post("https://auth.roblox.com/v1/authentication-ticket")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("Referer", "https://www.roblox.com/")
        .header("Content-Type", "application/json")
        .body("")
        .send()
        .await
        .map_err(|e| { eprintln!("[get_auth_ticket] First request failed to send: {}", e); ROBLOX_UNREACHABLE })?;

    let csrf = resp
        .headers()
        .get("x-csrf-token")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let mut new_cookie = None;
    for hdr in resp.headers().get_all("set-cookie").iter() {
        if let Ok(s) = hdr.to_str() {
            if s.contains(".ROBLOSECURITY=") {
                new_cookie = Some(clean_cookie(s));
            }
        }
    }

    if resp.status().is_success() {
        let ticket = resp.headers()
            .get("rbx-authentication-ticket")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        if ticket.is_none() {
            eprintln!("[get_auth_ticket] Response was successful ({}) but missing authentication ticket", resp.status());
            return Err(ticket_refused(resp.status()));
        }
        eprintln!("[get_auth_ticket] Got ticket on first attempt (status {}), len={}", resp.status(), ticket.as_ref().unwrap().len());
        return Ok((ticket.unwrap(), new_cookie));
    }

    eprintln!("[get_auth_ticket] First attempt status: {} (expected, retrying with CSRF)", resp.status());

    // Retry with CSRF token
    let csrf_token = match csrf {
        Some(t) => t,
        None => {
            let status1 = resp.status();
            let body = resp.text().await.unwrap_or_default();
            eprintln!("[get_auth_ticket] No x-csrf-token header on first response. Status={}, body={}", status1, body);
            return Err(ticket_refused(status1));
        }
    };
    let resp2 = client
        .post("https://auth.roblox.com/v1/authentication-ticket")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("Referer", "https://www.roblox.com/")
        .header("x-csrf-token", csrf_token)
        .header("Content-Type", "application/json")
        .body("")
        .send()
        .await
        .map_err(|e| { eprintln!("[get_auth_ticket] Second request failed to send: {}", e); ROBLOX_UNREACHABLE })?;

    let status2 = resp2.status();

    for hdr in resp2.headers().get_all("set-cookie").iter() {
        if let Ok(s) = hdr.to_str() {
            if s.contains(".ROBLOSECURITY=") {
                new_cookie = Some(clean_cookie(s));
            }
        }
    }

    let ticket = resp2
        .headers()
        .get("rbx-authentication-ticket")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if ticket.is_none() {
        let body = resp2.text().await.unwrap_or_default();
        eprintln!("[get_auth_ticket] Retry attempt failed. Status={}, body={}", status2, body);
        return Err(ticket_refused(status2));
    }

    eprintln!("[get_auth_ticket] Got ticket on retry (status {}), len={}", status2, ticket.as_ref().unwrap().len());
    Ok((ticket.unwrap(), new_cookie))
}

fn clean_cookie(raw: &str) -> String {
    let s = raw.trim();
    if let Some(idx) = s.find(".ROBLOSECURITY=") {
        let start = idx + ".ROBLOSECURITY=".len();
        let rest = &s[start..];
        let end = rest.find(';').unwrap_or(rest.len());
        return rest[..end].trim().trim_matches('"').to_string();
    }
    s.trim_matches(|c| c == '"' || c == ';').to_string()
}

// ── Roblox path discovery ─────────────────────────────────────────────────────
fn find_roblox_exe() -> Option<PathBuf> {
    // 1. Try registry (whatever is currently registered as roblox-player:// handler)
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Classes\roblox-player\shell\open\command")
        {
            if let Ok(cmd) = key.get_value::<String, _>("") {
                if let Some(path) = protocol_executable(&cmd) {
                    if !is_reiya_bootstrapper_exe(Path::new(path)) {
                        let path = PathBuf::from(path);
                        if path.file_name().is_some_and(|f| f == "RobloxPlayerBeta.exe") && path.exists() {
                            return Some(path);
                        }
                        // Check versions dir near the registry path
                        if let Some(parent) = path.parent() {
                            let found = search_versions_dir(&parent.join("Versions"))
                                .or_else(|| parent.parent().and_then(|pp| search_versions_dir(&pp.join("Versions"))));
                            if found.is_some() {
                                return found;
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Scan official and third-party LocalAppData folders.
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let local_path = PathBuf::from(local);
        for folder in &["Roblox", "Bloxstrap", "Fishstrap", "Fishtrap"] {
            if let Some(p) = search_versions_dir(&local_path.join(folder).join("Versions")) {
                return Some(p);
            }
        }
    }

    // 3. Use the selected Reiya build when no other launcher is available.
    read_installed_version().as_deref().and_then(reiya_player)
}

fn search_versions_dir(versions: &PathBuf) -> Option<PathBuf> {
    let entries = fs::read_dir(versions).ok()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let candidate = entry.path().join("RobloxPlayerBeta.exe");
        if let Ok(meta) = fs::metadata(&candidate) {
            if meta.is_file() {
                let mtime = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
                if best.as_ref().is_none_or(|(t, _)| mtime > *t) {
                    best = Some((mtime, candidate));
                }
            }
        }
    }
    best.map(|(_, p)| p)
}

/// Roblox launcher exe name (older installs only — newer CDN returns 403).
const ROBLOX_LAUNCHER_NAMES: &[&str] = &["RobloxPlayerLauncher.exe"];

// ══════════════════════════════════════════════════════════════════════════════
// Tauri commands
// ══════════════════════════════════════════════════════════════════════════════

#[tauri::command]
fn get_accounts() -> Vec<AccountDto> {
    load_stored().iter().map(to_dto).collect()
}

#[tauri::command]
async fn add_account(cookie: String) -> Result<AccountDto, String> {
    let clean = clean_cookie(&cookie);
    eprintln!("[combo] add_account — raw cookie len={}, clean len={}", cookie.len(), clean.len());
    if clean.is_empty() {
        eprintln!("[combo] add_account — cookie is empty after cleaning");
        return Err("Cookie is empty or invalid.".into());
    }

    let (user, rotated) = fetch_user_info(&clean)
        .await
        .map_err(|err| {
            eprintln!("[combo] add_account — fetch_user_info failed: {}", err);
            err
        })?;
    eprintln!("[combo] add_account — validated as user_id={}", user.id);
    let final_cookie = rotated.unwrap_or(clean);

    let mut entitlement = None;
    store_validated_account(user, final_cookie, false, None, &mut entitlement).await
}

async fn store_validated_account(
    user: RbxAuthUser,
    cookie: String,
    bulk: bool,
    prefetched_avatar: Option<String>,
    entitlement: &mut Option<Result<usize, String>>,
) -> Result<AccountDto, String> {
    let user_id = user.id;
    let avatar_url = match prefetched_avatar {
        Some(url) if !url.is_empty() => url,
        _ => fetch_avatar_url(user_id).await,
    };
    with_account_capacity(&[user_id], entitlement, |mut accounts| {
        let now = Utc::now();
        let index = accounts.iter().position(|a| a.user_id == user_id);
        let is_new = index.is_none();
        let account = if let Some(index) = index {
            let existing = &mut accounts[index];
            existing.encrypted_cookie = encrypt_cookie(&cookie);
            existing.username = user.name;
            existing.display_name = user.display_name;
            existing.avatar_url = avatar_url;
            existing.cookie_status = "Valid".into();
            existing.cookie_updated_at = Some(now);
            existing.status_reason = None;
            existing
        } else {
            accounts.push(StoredAccount {
                user_id,
                username: user.name,
                display_name: user.display_name,
                encrypted_cookie: encrypt_cookie(&cookie),
                avatar_url,
                is_favorite: false,
                cookie_status: "Valid".into(),
                added_at: now,
                cookie_updated_at: Some(now),
                status_reason: None,
                last_launched_at: None,
                last_played_game: String::new(),
                notes: String::new(),
                tags: Vec::new(),
                default_place_id: String::new(),
                default_game_name: String::new(),
                safe_launch_enabled: false,
                auto_rejoin_enabled: false,
                launch_cooldown_seconds: -1,
                launch_preset_name: String::new(),
                default_private_server: String::new(),
                launcher_preference: String::new(),
                launch_delay_seconds: 0,
                password: None,
                group: None,
            });
            accounts.last().expect("account was appended")
        };
        let dto = to_dto(account);
        let username = account.username.clone();
        let display_name = account.display_name.clone();
        let added_at = account.added_at.to_rfc3339();
        let updated_at = account.cookie_updated_at.map(|d| d.to_rfc3339());
        write_stored_unlocked(&accounts)?;

        if is_new {
            let suffix = if bulk { " (bulk import)" } else { "" };
            append_event(EventEntry {
                timestamp: now.to_rfc3339(),
                kind: "added".into(),
                user_id: Some(user_id),
                username: Some(username.clone()),
                avatar_url: Some(dto.avatar_url.clone()),
                detail: format!("Account '{}' added{}", username, suffix),
            });
        }
        tokio::spawn(fetch_robux_and_sync(user_id, username, display_name, cookie, added_at, updated_at));
        Ok(dto)
    })
    .await
}

#[derive(Serialize)]
pub struct BulkAddResult {
    pub preview: String,
    pub success: bool,
    pub username: Option<String>,
    pub error: Option<String>,
}

#[tauri::command]
async fn add_accounts_bulk(cookies: Vec<String>) -> Vec<BulkAddResult> {
    use futures_util::stream::{self, StreamExt};

    enum Stage {
        Failed { preview: String, error: String },
        Validated { preview: String, user: RbxAuthUser, cookie: String },
    }

    // Validate up to 3 cookies concurrently while preserving exact input order.
    let staged: Vec<Stage> = stream::iter(cookies)
        .map(|raw| async move {
            let clean = clean_cookie(&raw);
            let preview = match raw.char_indices().nth(24) {
                Some((end, _)) => format!("{}\u{2026}", &raw[..end]),
                None => raw,
            };
            if clean.is_empty() {
                Stage::Failed { preview, error: "Empty or invalid cookie".into() }
            } else {
                match fetch_user_info(&clean).await {
                    Ok((user, rotated)) => Stage::Validated {
                        preview,
                        user,
                        cookie: rotated.unwrap_or(clean),
                    },
                    Err(error) => Stage::Failed { preview, error },
                }
            }
        })
        .buffered(3)
        .collect()
        .await;

    // Batch all avatar headshot lookups into 1 request per 100 accounts.
    let valid_ids: Vec<i64> = staged
        .iter()
        .filter_map(|item| match item {
            Stage::Validated { user, .. } => Some(user.id),
            Stage::Failed { .. } => None,
        })
        .collect();
    let mut avatars = fetch_avatar_urls(&valid_ids).await;

    let mut results = Vec::with_capacity(staged.len());
    let mut entitlement = None;
    for item in staged {
        match item {
            Stage::Failed { preview, error } => results.push(BulkAddResult {
                preview,
                success: false,
                username: None,
                error: Some(error),
            }),
            Stage::Validated { preview, user, cookie } => {
                let avatar = avatars
                    .remove(&user.id)
                    .unwrap_or_else(|| FALLBACK_AVATAR_URL.into());
                match store_validated_account(user, cookie, true, Some(avatar), &mut entitlement).await {
                    Ok(account) => results.push(BulkAddResult {
                        preview,
                        success: true,
                        username: Some(account.username),
                        error: None,
                    }),
                    Err(error) => results.push(BulkAddResult {
                        preview,
                        success: false,
                        username: None,
                        error: Some(error),
                    }),
                }
            }
        }
    }
    results
}

/// Accounts removed moments ago with the place they had in the list, so a removal can be undone.
/// Kept in memory only: closing Reiya makes a removal final.
static REMOVED_ACCOUNTS: Mutex<Vec<(std::time::Instant, usize, StoredAccount)>> = Mutex::new(Vec::new());
/// Longer than the "Undo" message stays on screen.
const UNDO_WINDOW: std::time::Duration = std::time::Duration::from_secs(60);

/// Puts accounts removed moments ago back where they were. Returns how many came back.
#[tauri::command]
async fn undo_remove_accounts(user_ids: Vec<i64>, app: AppHandle) -> Result<usize, String> {
    let restored = restore_removed_accounts(&user_ids).await?;
    let _ = app.emit("accounts-updated", ());
    Ok(restored)
}

async fn restore_removed_accounts(user_ids: &[i64]) -> Result<usize, String> {
    let removed: Vec<(usize, StoredAccount)> = REMOVED_ACCOUNTS.lock().unwrap_or_else(|e| e.into_inner()).iter()
        .filter(|(at, _, a)| at.elapsed() < UNDO_WINDOW && user_ids.contains(&a.user_id))
        .map(|(_, index, a)| (*index, a.clone())).collect();
    if removed.is_empty() {
        return Err("It is too late to undo this. Add the account again.".into());
    }
    let ids: Vec<i64> = removed.iter().map(|(_, a)| a.user_id).collect();
    let restored = with_account_capacity(&ids, &mut None, |mut accounts| {
        let before = accounts.len();
        // Newest removal first: each place is the one the account had when it was taken out.
        for (index, account) in removed.into_iter().rev() {
            if accounts.iter().all(|a| a.user_id != account.user_id) {
                accounts.insert(index.min(accounts.len()), account);
            }
        }
        write_stored_unlocked(&accounts)?;
        Ok(accounts.len() - before)
    }).await?;
    REMOVED_ACCOUNTS.lock().unwrap_or_else(|e| e.into_inner()).retain(|(_, _, a)| !ids.contains(&a.user_id));
    Ok(restored)
}

#[tauri::command]
fn remove_account(user_id: i64) -> Result<(), String> {
    let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let mut accounts = read_stored_for_write_unlocked()?;
    let (ev_name, ev_avatar) = accounts.iter()
        .find(|a| a.user_id == user_id)
        .map(|a| (a.username.clone(), a.avatar_url.clone()))
        .ok_or("Account not found")?;
    let index = accounts.iter().position(|a| a.user_id == user_id).unwrap_or_default();
    let removed = accounts[index].clone();
    accounts.retain(|a| a.user_id != user_id);
    write_stored_unlocked(&accounts)?;
    {
        let mut recent = REMOVED_ACCOUNTS.lock().unwrap_or_else(|e| e.into_inner());
        recent.retain(|(at, _, a)| at.elapsed() < UNDO_WINDOW && a.user_id != user_id);
        recent.push((std::time::Instant::now(), index, removed));
    }
    append_event(EventEntry {
        timestamp: Utc::now().to_rfc3339(),
        kind: "removed".into(),
        user_id: Some(user_id),
        username: Some(ev_name.clone()),
        avatar_url: Some(ev_avatar),
        detail: format!("Account '{}' removed", ev_name),
    });
    Ok(())
}

#[tauri::command]
fn toggle_favorite(user_id: i64) -> Result<AccountDto, String> {
    edit_stored_account(user_id, |account| {
        account.is_favorite = !account.is_favorite;
        to_dto(account)
    })
}

// Called after Roblox responds. Compare the checked credentials against the
// latest row, then merge only the fields that the validation owns.
fn commit_cookie_validation(
    checked: &StoredAccount,
    new_status: &str,
    status_reason: Option<String>,
    rotated_cookie: Option<&str>,
) -> Result<(StoredAccount, bool), String> {
    let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let mut accounts = read_stored_for_write_unlocked()?;
    let current = accounts.iter_mut().find(|account| account.user_id == checked.user_id)
        .ok_or("Account not found")?;
    if current.encrypted_cookie != checked.encrypted_cookie
        || current.cookie_updated_at != checked.cookie_updated_at
        || current.cookie_status != checked.cookie_status
    {
        return Ok((current.clone(), false));
    }
    current.cookie_status = new_status.into();
    current.status_reason = status_reason;
    if new_status == "Valid" {
        current.cookie_updated_at = Some(Utc::now());
    }
    if let Some(cookie) = rotated_cookie {
        current.encrypted_cookie = encrypt_cookie(cookie);
    }
    let saved = current.clone();
    write_stored_unlocked(&accounts)?;
    Ok((saved, true))
}

#[tauri::command]
async fn validate_cookie(user_id: i64) -> Result<AccountDto, String> {
    let checked = load_stored().into_iter().find(|account| account.user_id == user_id)
        .ok_or("Account not found")?;
    let cookie = decrypt_cookie(&checked.encrypted_cookie)?;
    let (new_status, reason, rotated) = match check_login(Some(user_id), &cookie).await {
        LoginCheck::Valid { rotated } => ("Valid", None, rotated),
        LoginCheck::Expired { detail } => ("Expired", Some(detail), None),
        LoginCheck::Banned { detail } => ("Banned", Some(detail), None),
        // Don't mark a working login as expired on transient network / rate-limit / 5xx errors.
        LoginCheck::Failed { detail } => return Err(detail),
    };
    let (account, applied) = commit_cookie_validation(&checked, new_status, reason.clone(), rotated.as_deref())?;
    if applied {
        let (kind, detail) = match new_status {
            "Valid" => ("cookie_valid", format!("Cookie for '{}' is valid", account.username)),
            "Banned" => (
                "account_banned",
                format!("'{}' — {}", account.username, reason.as_deref().unwrap_or("Account is banned or moderated")),
            ),
            _ => (
                "cookie_expired",
                format!("Cookie for '{}' has expired", account.username),
            ),
        };
        append_event(EventEntry {
            timestamp: Utc::now().to_rfc3339(),
            kind: kind.into(),
            user_id: Some(user_id),
            username: Some(account.username.clone()),
            avatar_url: Some(account.avatar_url.clone()),
            detail,
        });
        if new_status == "Valid" {
            sync_validated_account(&account, rotated.unwrap_or(cookie));
        }
    }
    Ok(to_dto(&account))
}

fn sync_validated_account(account: &StoredAccount, cookie: String) {
    tokio::spawn(fetch_robux_and_sync(
        account.user_id, account.username.clone(), account.display_name.clone(), cookie,
        account.added_at.to_rfc3339(), account.cookie_updated_at.map(|date| date.to_rfc3339()),
    ));
}

#[tauri::command]
fn set_private_server(place_id: String, private_server: Option<String>) -> Result<(), String> {
    let server = private_server.unwrap_or_default().trim().to_string();
    update_settings(|settings| {
        for list in ["RecentGames", "FavoriteGames"] {
            let games = settings.get_mut(list).and_then(|v| v.as_array_mut()).into_iter().flatten();
            for game in games.filter(|g| saved_place_id(g) == place_id).filter_map(|g| g.as_object_mut()) {
                if server.is_empty() {
                    game.remove("PrivateServer");
                } else {
                    game.insert("PrivateServer".into(), server.clone().into());
                }
            }
        }
    })
}

/// Place ID of a saved game. Older versions stored it as a number.
fn saved_place_id(game: &serde_json::Value) -> String {
    let id = &game["PlaceId"];
    id.as_str().map(str::to_string).or_else(|| id.as_i64().map(|n| n.to_string())).unwrap_or_default()
}

#[tauri::command]
fn remove_recent_game(place_id: String) -> Result<(), String> {
    update_settings(|settings| {
        if let Some(games) = settings.get_mut("RecentGames").and_then(|v| v.as_array_mut()) {
            games.retain(|game| saved_place_id(game) != place_id);
        }
    })
}

#[tauri::command]
async fn add_recent_game(place_id: String) -> Result<(), String> {
    add_recent_game_internal(&place_id).await
}

fn is_uuid(s: &str) -> bool {
    let cleaned = s.trim().trim_matches('{').trim_matches('}');
    if cleaned.len() != 36 {
        return false;
    }
    let bytes = cleaned.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        match i {
            8 | 13 | 18 | 23 => {
                if b != b'-' {
                    return false;
                }
            }
            _ => {
                if !b.is_ascii_hexdigit() {
                    return false;
                }
            }
        }
    }
    true
}

#[tauri::command]
async fn launch_account(
    user_id: i64,
    place_id: Option<String>,
    job_id: Option<String>,
    access_code: Option<String>,
    game_name: Option<String>,
    use_bootstrapper: bool,
    app_mode: Option<bool>,
    tracker: tauri::State<'_, SessionTracker>,
    multi_state: tauri::State<'_, MultiState>,
    app: tauri::AppHandle,
) -> Result<u32, String> {
    if let Some(account) = load_stored().iter().find(|a| a.user_id == user_id) {
        let wait = cooldown_left(account.last_launched_at, account.launch_cooldown_seconds, Utc::now());
        if wait > 0 {
            return Err(format!("{} has a launch cooldown. Try again in {} seconds.", account.username, wait));
        }
    }
    launch_account_now(user_id, place_id, job_id, access_code, game_name, use_bootstrapper, app_mode, tracker, multi_state, app).await
}

/// Seconds until an account may be launched again. A cooldown of 0 or less means none.
fn cooldown_left(last_launch: Option<DateTime<Utc>>, cooldown_secs: i32, now: DateTime<Utc>) -> i64 {
    let Some(last) = last_launch.filter(|_| cooldown_secs > 0) else { return 0 };
    (cooldown_secs as i64 - (now - last).num_seconds()).clamp(0, cooldown_secs as i64)
}

/// Launches without the per-account cooldown, for rejoins.
async fn launch_account_now(
    user_id: i64,
    place_id: Option<String>,
    job_id: Option<String>,
    access_code: Option<String>,
    game_name: Option<String>,
    use_bootstrapper: bool,
    app_mode: Option<bool>,
    tracker: tauri::State<'_, SessionTracker>,
    multi_state: tauri::State<'_, MultiState>,
    app: tauri::AppHandle,
) -> Result<u32, String> {
    // Validate caller-supplied IDs before they reach any URL or process arg.
    if let Some(ref pid) = place_id {
        let t = pid.trim();
        if !t.is_empty() && !t.chars().all(|c| c.is_ascii_digit()) {
            return Err("Invalid place ID: must be numeric".to_string());
        }
    }
    if let Some(ref jid) = job_id {
        let t = jid.trim();
        if !t.is_empty() && !is_uuid(t) {
            return Err("Invalid job ID: must be a UUID".to_string());
        }
    }

    let accounts = load_stored();
    let account = accounts
        .iter()
        .find(|a| a.user_id == user_id)
        .ok_or("Account not found")?;

    let account_default_place = account.default_place_id.trim().to_string();
    let account_default_game = account.default_game_name.trim().to_string();
    let account_private_server = account.default_private_server.trim().to_string();
    let account_launcher_preference = account.launcher_preference.trim().to_lowercase();
    let account_launch_delay = account.launch_delay_seconds.min(300);

    let place_id = place_id.or_else(|| (!account_default_place.is_empty()).then_some(account_default_place));
    let game_name = game_name.or_else(|| (!account_default_game.is_empty()).then_some(account_default_game));
    let access_code = access_code.or_else(|| (!account_private_server.is_empty()).then_some(account_private_server));

    if let Some(ref pid) = place_id {
        let t = pid.trim();
        if !t.is_empty() && !t.chars().all(|c| c.is_ascii_digit()) {
            return Err("Invalid preset place ID: must be numeric".to_string());
        }
    }

    if account_launch_delay > 0 {
        tokio::time::sleep(tokio::time::Duration::from_secs(account_launch_delay as u64)).await;
    }

    let cookie = decrypt_cookie(&account.encrypted_cookie)?;

    let browser_tracker_id: u64 = rand::random::<u32>() as u64 + 100_000_000;

    let is_app_mode = app_mode.unwrap_or_else(|| {
        place_id.as_deref().unwrap_or("").trim().is_empty()
    });
    let relaunch = sessions::Relaunch {
        place_id: place_id.clone(),
        access_code: access_code.clone(),
        game_name: game_name.clone(),
        app_mode: is_app_mode,
        use_bootstrapper,
    };

    // Resolve game display name BEFORE url builder (which moves place_id)
    let resolved_game = if is_app_mode {
        game_name.clone().unwrap_or_else(|| "Roblox App".to_string())
    } else if game_name.as_deref().unwrap_or("").is_empty() {
        place_id.as_deref().map(|p| format!("Place {}", p)).unwrap_or_else(|| "Roblox".to_string())
    } else {
        game_name.clone().unwrap()
    };

    // Single private server code sent as &privateServerLinkCode= in every case.
    // placeId override comes from URL parsing when the input contains one.
    let mut resolved_link_code: Option<String> = None;
    let mut resolved_place_id_override: Option<String> = None;

    if let Some(ref raw_code) = access_code {
        let trimmed = raw_code.trim();
        if !trimmed.is_empty() {
            if trimmed.starts_with("http") {
                if let Ok(u) = url::Url::parse(trimmed) {
                    let host_is_roblox = u.host_str().is_some_and(is_roblox_host);

                    if host_is_roblox && u.path() == "/share" {
                        // Share link: roblox.com/share?code=X&type=Server
                        // Resolve via API to get the real placeId + privateServerLinkCode.
                        let share_code = u.query_pairs()
                            .find(|(k, _)| k == "code")
                            .map(|(_, v)| v.into_owned());

                        if let Some(sc) = share_code {
                            match resolve_share_link(&cookie, &sc).await {
                                Ok((pid, link_code)) => {
                                    eprintln!("[launch_account] Share link resolved → placeId: {}", pid);
                                    resolved_place_id_override = Some(pid);
                                    resolved_link_code = Some(link_code);
                                }
                                Err(e) => {
                                    // API failed — share code itself IS the privateServerLinkCode.
                                    // Fall back to it directly; placeId comes from the user-provided place_id field.
                                    eprintln!("[launch_account] Share link API failed ({}). Using share code as privateServerLinkCode directly with user-provided placeId.", e);
                                    resolved_link_code = Some(sc);
                                }
                            }
                        }
                    } else if host_is_roblox {
                        // Legacy URL: roblox.com/games/PLACE_ID/...?privateServerLinkCode=X
                        if let Some(mut segments) = u.path_segments() {
                            if segments.next() == Some("games") {
                                if let Some(pid_str) = segments.next() {
                                    if pid_str.chars().all(|c| c.is_ascii_digit()) {
                                        resolved_place_id_override = Some(pid_str.to_string());
                                    }
                                }
                            }
                        }
                        for (key, val) in u.query_pairs() {
                            if key == "privateServerLinkCode" || key == "code" || key == "Code" {
                                resolved_link_code = Some(val.into_owned());
                                break;
                            }
                        }
                    }
                }
            } else {
                // Raw code — use directly as privateServerLinkCode regardless of format.
                // Strip dashes if UUID-formatted so Roblox receives the bare 32-hex form.
                resolved_link_code = Some(trimmed.replace('-', ""));
            }
        }
    }

    let saved_pref = read_launcher_preference();
    let pref = match account_launcher_preference.as_str() {
        "official" | "reiya" | "bloxstrap" | "fishstrap" | "protocol" => account_launcher_preference.as_str(),
        _ => saved_pref.as_str(),
    };
    let use_preference = use_bootstrapper || matches!(pref, "reiya" | "auto");
    let pref = match pref {
        "auto" if read_installed_version().as_deref().and_then(reiya_player).is_some() => "reiya",
        "auto" => "official",
        pref => pref,
    };
    let reiya = if use_preference && pref == "reiya" {
        Some(prepare_reiya_launch(&app, browser_tracker_id).await?)
    } else {
        None
    };

    // Fetch the auth ticket as late as possible — tickets are short-lived and
    // single-use, so any delay between issuing it and the player consuming it
    // (e.g. share-link resolution above) risks a 403 "Authentication Failed".
    let (ticket, rotated_cookie) = match get_auth_ticket(&cookie).await {
        Ok(ticket) => ticket,
        Err(mut error) => {
            if error == LOGIN_EXPIRED || error.contains("(HTTP 403)") {
                if let Some(detail) = check_ban_or_moderation(&http(), Some(user_id), &cookie).await {
                    if commit_cookie_validation(account, "Banned", Some(detail.clone()), None).is_ok() {
                        let _ = app.emit("accounts-updated", ());
                    }
                    error = detail;
                } else if error == LOGIN_EXPIRED
                    && commit_cookie_validation(
                        account,
                        "Expired",
                        Some("Cookie expired or signed out (HTTP 401). Log in again.".into()),
                        None,
                    )
                    .is_ok()
                {
                    let _ = app.emit("accounts-updated", ());
                }
            }
            if let Some((win, _)) = &reiya {
                emit_launch_error(win, &error);
            }
            return Err(error);
        }
    };

    if let Some(new_cookie) = rotated_cookie {
        let updated = Utc::now();
        let saved = edit_accounts(|accounts| {
            let existing = accounts.iter_mut()
                .find(|a| a.user_id == user_id && a.encrypted_cookie == account.encrypted_cookie)
                .ok_or("The login changed in the meantime")?;
            existing.encrypted_cookie = encrypt_cookie(&new_cookie);
            existing.cookie_status = "Valid".into();
            existing.cookie_updated_at = Some(updated);
            existing.status_reason = None;
            Ok(existing.clone())
        });
        match saved {
            Ok(existing) => {
                tokio::spawn(fetch_robux_and_sync(user_id, existing.username, existing.display_name,
                    new_cookie, existing.added_at.to_rfc3339(), Some(updated.to_rfc3339())));
            }
            Err(e) => eprintln!("[WARN launch] Refreshed login not saved: {e}"),
        }
    }

    let timestamp = chrono::Utc::now().timestamp_millis().to_string();

    let launch_args = if is_app_mode {
        format!(
            "roblox-player:1+launchmode:app+gameinfo:{}+launchtime:{}+platform:Windows+browserTrackerId:{}",
            ticket, timestamp, browser_tracker_id
        )
    } else {
        let launch_place_id = resolved_place_id_override.as_deref()
            .or(place_id.as_deref())
            .unwrap_or("1818");

        let launcher_url = if let Some(ref link_code) = resolved_link_code {
            format!(
                "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestPrivateGame&placeId={}&linkCode={}&privateServerLinkCode={}",
                launch_place_id, link_code, link_code
            )
        } else if let Some(ref job) = job_id.filter(|s| !s.is_empty()) {
            format!(
                "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGameJob&browserTrackerId={}&placeId={}&gameId={}&isPlayTogetherGame=false",
                browser_tracker_id, launch_place_id, job
            )
        } else {
            format!(
                "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGame&browserTrackerId={}&placeId={}&isPlayTogetherGame=false",
                browser_tracker_id, launch_place_id
            )
        };

        let encoded_url = urlencoding::encode(&launcher_url).into_owned();
        format!(
            "roblox-player:1+launchmode:play+gameinfo:{}+launchtime:{}+platform:Windows+placelauncherurl:{}+browserTrackerId:{}",
            ticket, timestamp, encoded_url, browser_tracker_id
        )
    };

    multi_state.begin_launch();
    performance::before_launch();
    let (opt_pid, launcher) = if let Some((win, exe)) = reiya {
        if app.get_webview_window(win.label()).is_none() {
            return Err("Launch cancelled by user".into());
        }
        let _ = win.emit_to(win.label(), "launch-progress", LaunchProgressPayload {
            status: "Starting Roblox...".into(),
            percent: 95,
        });
        match launch_detached(&exe, &launch_args) {
            Ok(pid) => {
                let _ = win.close();
                (pid, pref)
            }
            Err(error) => {
                emit_launch_error(&win, &error);
                return Err(error);
            }
        }
    } else if use_preference {
        (do_launch_with_preference(pref, &launch_args)?, pref)
    } else {
        let exe = find_roblox_exe().ok_or("RobloxPlayerBeta.exe not found. Is Roblox installed?")?;
        apply_fastflags_to_exe(&exe);
        #[cfg(windows)]
        let pid = launch_detached(&exe, &launch_args)?;
        #[cfg(not(windows))]
        let pid = Some(std::process::Command::new(&exe)
            .current_dir(exe.parent().ok_or("Invalid Roblox exe path")?)
            .arg(&launch_args)
            .spawn().map_err(|e| format!("Failed to start Roblox: {}", e))?.id());
        (pid, "direct launch")
    };

    if let Some(ref place_id) = place_id {
        let place_id = place_id.clone();
        tauri::async_runtime::spawn(async move {
            let _ = add_recent_game_internal(&place_id).await;
        });
    }

    let launch_time = Utc::now();
    // Roblox is already starting: a failed save must not report the launch as failed.
    let (username, avatar_url) = edit_stored_account(user_id, |account| {
        account.last_launched_at = Some(launch_time);
        account.last_played_game.clone_from(&resolved_game);
        (account.username.clone(), account.avatar_url.clone())
    }).unwrap_or_else(|_| (account.username.clone(), account.avatar_url.clone()));
    sessions::remember_launch(user_id, relaunch);
    let session_info = SessionInfo {
        user_id,
        username: username.clone(),
        avatar_url: avatar_url.clone(),
        game_name: resolved_game.clone(),
        place_id: place_id.unwrap_or_else(|| "1818".to_string()),
        start_time: launch_time.to_rfc3339(),
    };
    // Third-party launchers return their own PID. Match the actual player by tracker ID.
    let player_pid = if matches!(launcher, "bloxstrap" | "fishstrap") { None } else { opt_pid };
    tracker.0.lock().unwrap().insert(browser_tracker_id, (player_pid, session_info));
    save_session_tracker(&tracker);
    append_event(EventEntry {
        timestamp: launch_time.to_rfc3339(), kind: "launched".into(),
        user_id: Some(user_id), username: Some(username), avatar_url: Some(avatar_url),
        detail: match opt_pid {
            Some(pid) => format!("Launched '{}' via {} (PID {})", resolved_game, launcher, pid),
            None => format!("Launched '{}' via {}", resolved_game, launcher),
        },
    });
    *app.state::<DiscordRpcPage>().0.lock().unwrap() = format!("Playing {}", resolved_game);
    Ok(opt_pid.unwrap_or(0))
}

#[tauri::command]
fn get_event_log() -> Vec<EventEntry> {
    load_events()
}

#[tauri::command]
fn get_session_history() -> Vec<SessionRecord> {
    load_session_history()
}

// Fetch thumbnails for Hub page — catalog IDs are universe/game IDs, fetch icons directly
#[tauri::command]
async fn fetch_thumbnails(place_ids: Vec<String>) -> Result<HashMap<String, String>, String> {
    if place_ids.is_empty() {
        return Ok(HashMap::new());
    }

    let client = http();

    // IDs in the catalog are universe IDs — fetch icons directly in bulk
    let ids_str = place_ids.join(",");
    let icons_url = format!(
        "https://thumbnails.roblox.com/v1/games/icons?universeIds={}&size=150x150&format=Png&isCircular=false",
        ids_str
    );

    let icons_json: serde_json::Value = client
        .get(&icons_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let mut result: HashMap<String, String> = HashMap::new();
    if let Some(data) = icons_json["data"].as_array() {
        for item in data {
            if let (Some(u_id_num), Some(img_url)) = (
                item["targetId"].as_u64(),
                item["imageUrl"].as_str(),
            ) {
                if !img_url.is_empty() {
                    result.insert(u_id_num.to_string(), img_url.to_string());
                }
            }
        }
    }

    Ok(result)
}

// Fetch place thumbnails (takes Place IDs)
#[tauri::command]
async fn fetch_place_thumbnails(place_ids: Vec<String>) -> Result<HashMap<String, String>, String> {
    let client = http();

    // Roblox answers at most 100 icons per request.
    let ids: Vec<&String> = place_ids.iter().filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())).collect();
    let mut result: HashMap<String, String> = HashMap::new();
    for batch in ids.chunks(100) {
        let batch: Vec<&str> = batch.iter().map(|id| id.as_str()).collect();
        let url = format!(
            "https://thumbnails.roblox.com/v1/places/gameicons?placeIds={}&size=150x150&format=Png&isCircular=false",
            batch.join(",")
        );
        let json: serde_json::Value = client.get(&url).send().await.map_err(|e| e.to_string())?
            .json().await.map_err(|e| e.to_string())?;
        for item in json["data"].as_array().into_iter().flatten() {
            if let (Some(id), Some(img_url)) = (item["targetId"].as_u64(), item["imageUrl"].as_str()) {
                if !img_url.is_empty() {
                    result.insert(id.to_string(), img_url.to_string());
                }
            }
        }
    }
    Ok(result)
}

// ── Login Window (Manual Login + User:Pass) ───────────────────────────────────

#[derive(Clone, Serialize, Deserialize)]
struct LoginResultPayload {
    cookie: Option<String>,
    window_label: String,
    target_username: Option<String>,
    error: Option<String>,
}

/// Extracts .ROBLOSECURITY from the WebView2 cookie manager, closes the webview and emits
/// "login-cookie-result".
#[cfg(target_os = "windows")]
fn extract_webview_cookie_and_close(
    core: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    app: AppHandle,
    window_label: String,
    cookie_found: std::sync::Arc<std::sync::atomic::AtomicBool>,
    target_username: Option<String>,
    attempt: u32,
) {
    use webview2_com::{
        GetCookiesCompletedHandler,
        Microsoft::Web::WebView2::Win32::ICoreWebView2_2,
    };
    use windows::core::{HSTRING, Interface, PCWSTR, PWSTR};
    use std::sync::atomic::Ordering;

    if cookie_found.load(Ordering::Relaxed) {
        return;
    }

    let user_tag = target_username.as_deref().unwrap_or("(manual)");

    if attempt == 0 {
        eprintln!("[combo] {} — starting cookie extraction", user_tag);
    }

    if attempt > 150 {
        eprintln!("[combo] {} — TIMEOUT: .ROBLOSECURITY never appeared in WebView2 cookie store after 15 s", user_tag);
        if cookie_found.compare_exchange(false, true, Ordering::Relaxed, Ordering::Relaxed).is_ok() {
            let app_c = app.clone();
            let wl_c = window_label.clone();
            let target_username_c = target_username.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(win) = app_c.get_webview_window(&wl_c) {
                    let _ = win.close();
                }
                let payload = LoginResultPayload {
                    cookie: None,
                    window_label: wl_c,
                    target_username: target_username_c,
                    error: Some("Cookie manager timeout: .ROBLOSECURITY did not appear in the WebView2 cookie store within 15 s after the login 200 response.".to_string()),
                };
                let _ = app_c.emit("login-cookie-result", payload);
            });
        }
        return;
    }

    unsafe {
        let core2: ICoreWebView2_2 = match core.cast::<ICoreWebView2_2>() {
            Ok(c) => c,
            Err(_) => return,
        };
        let mgr = match core2.CookieManager() {
            Ok(m) => m,
            Err(_) => return,
        };

        let app2 = app.clone();
        let wl2 = window_label.clone();
        let cf2 = cookie_found.clone();
        let target_username2 = target_username.clone();

        let user_tag2 = user_tag.to_string();
        let handler = GetCookiesCompletedHandler::create(Box::new(move |_result, list| {
            let mut found: Option<String> = None;
            let mut all_names: Vec<String> = Vec::new();
            if let Some(list) = list {
                let mut count = 0u32;
                if list.Count(&mut count).is_ok() {
                    eprintln!("[combo] {} — attempt {}: GetCookies returned {} cookie(s)", user_tag2, attempt, count);
                    for i in 0..count {
                        if let Ok(cookie) = list.GetValueAtIndex(i) {
                            let mut name_pw = PWSTR::null();
                            if cookie.Name(&mut name_pw).is_ok() {
                                let name = name_pw.to_string().unwrap_or_default();
                                all_names.push(name.clone());
                                if name == ".ROBLOSECURITY" {
                                    let mut val_pw = PWSTR::null();
                                    if cookie.Value(&mut val_pw).is_ok() {
                                        found = Some(val_pw.to_string().unwrap_or_default());
                                    }
                                    break;
                                }
                            }
                        }
                    }
                } else {
                    eprintln!("[combo] {} — attempt {}: GetCookies list.Count() failed", user_tag2, attempt);
                }
            } else {
                eprintln!("[combo] {} — attempt {}: GetCookies returned null list", user_tag2, attempt);
            }
            if found.is_none() && !all_names.is_empty() {
                eprintln!("[combo] {} — .ROBLOSECURITY not found; cookies present: {}", user_tag2, all_names.join(", "));
            }
            if let Some(cookie_val) = found {
                eprintln!("[combo] {} — .ROBLOSECURITY found (len={}), closing window and emitting", user_tag2, cookie_val.len());
                if cf2.compare_exchange(false, true, Ordering::Relaxed, Ordering::Relaxed).is_ok() {
                    let app_c = app2.clone();
                    let wl_c = wl2.clone();
                    let cookie_val_c = cookie_val.clone();
                    let target_username_c = target_username2.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Some(win) = app_c.get_webview_window(&wl_c) {
                            let _ = win.close();
                        }
                        let payload = LoginResultPayload {
                            cookie: Some(cookie_val_c),
                            window_label: wl_c,
                            target_username: target_username_c,
                            error: None,
                        };
                        let _ = app_c.emit("login-cookie-result", payload);
                    });
                }
            } else {
                let app_c = app2.clone();
                let wl_c = wl2.clone();
                let cf_c = cf2.clone();
                let target_username_c = target_username2.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                    let app_c2 = app_c.clone();
                    let wl_c2 = wl_c.clone();
                    let cf_c2 = cf_c.clone();
                    let target_username_c2 = target_username_c.clone();
                    let _ = app_c.run_on_main_thread(move || {
                        if let Some(win) = app_c2.get_webview_window(&wl_c2) {
                            let _ = win.with_webview(move |wv| {
                                #[cfg(target_os = "windows")]
                                {
                                    if let Ok(c) = wv.controller().CoreWebView2() {
                                        extract_webview_cookie_and_close(&c, app_c2.clone(), wl_c2.clone(), cf_c2.clone(), target_username_c2.clone(), attempt + 1);
                                    }
                                }
                                #[cfg(not(target_os = "windows"))]
                                {
                                    let _ = app_c2;
                                    let _ = wl_c2;
                                    let _ = cf_c2;
                                    let _ = target_username_c2;
                                }
                            });
                        }
                    });
                });
            }
            Ok(())
        }));

        // Empty URI = get all cookies for the WebView2 instance, so the
        // .ROBLOSECURITY cookie is found regardless of which sub-domain
        // (auth.roblox.com, www.roblox.com, roblox.com) Roblox used to set it.
        let uri = HSTRING::from("");
        let _ = mgr.GetCookies(PCWSTR(uri.as_ptr()), &handler);
    }
}

#[cfg(target_os = "windows")]
fn setup_webresource_response_received_handler(
    webview: &tauri::webview::PlatformWebview,
) {
    use webview2_com::{
        WebResourceResponseReceivedEventHandler,
        Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2_2},
    };
    use windows::core::Interface;

    unsafe {
        let c: ICoreWebView2 = match webview.controller().CoreWebView2() {
            Ok(core) => core,
            Err(_) => return,
        };

        let c2: ICoreWebView2_2 = match c.cast::<ICoreWebView2_2>() {
            Ok(c) => c,
            Err(_) => return,
        };

        let handler = WebResourceResponseReceivedEventHandler::create(Box::new(move |_wv, args| {
            // Only log — do NOT extract cookies here.
            // The auth.roblox.com/v2/login 200 response sets a preliminary token that
            // Roblox's JavaScript then exchanges for the final .ROBLOSECURITY cookie
            // before navigating to /home.  Grabbing the cookie at this point captures
            // the intermediate token, which Roblox rejects with 401 on API calls.
            // Cookie extraction is handled exclusively by PageLoadEvent::Started so
            // we always get the fully-committed final session cookie.
            if let Some(args) = args {
                if let Ok(req) = args.Request() {
                    let mut uri_pwstr = windows::core::PWSTR::null();
                    if req.Uri(&mut uri_pwstr).is_ok() {
                        let uri_str = uri_pwstr.to_string().unwrap_or_default();
                        if uri_str.contains("auth.roblox.com") && (uri_str.contains("login") || uri_str.contains("two-step") || uri_str.contains("twostep") || uri_str.contains("verify") || uri_str.contains("challenge")) {
                            if let Ok(resp) = args.Response() {
                                let mut status = 0;
                                if resp.StatusCode(&mut status).is_ok() {
                                    eprintln!("[combo] WebResourceResponseReceived: auth.roblox.com {} — status {}", uri_str, status);
                                }
                            }
                        }
                    }
                }
            }
            Ok(())
        }));

        let mut token = 0i64;
        let _ = c2.add_WebResourceResponseReceived(&handler, &mut token);
    }
}

/// Opens a Roblox login WebView window.
/// If username + password are provided, auto-fills the login form (User:Pass mode).
/// It polls the cookies database every 500ms and automatically imports the cookie and closes
/// Opens Roblox's moderation / reactivation page pre-authenticated with the saved account's cookie
/// so the user can acknowledge a Warning or view ban details, then emits `moderation-window-closed`
/// when closed so the UI re-checks the account automatically.
#[tauri::command]
async fn open_moderation_window(app: AppHandle, user_id: i64) -> Result<(), String> {
    use tauri::{WebviewWindowBuilder, WebviewUrl};

    let account = load_stored()
        .into_iter()
        .find(|a| a.user_id == user_id)
        .ok_or_else(|| "Account not found".to_string())?;
    let cookie = decrypt_cookie(&account.encrypted_cookie)?;
    let label = format!("moderation_{}", user_id);

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let temp_dir = std::env::temp_dir().join(format!("reiya-mod-{}-{}", user_id, rand::random::<u32>()));
    let blank_url: url::Url = "about:blank".parse().map_err(|e: url::ParseError| e.to_string())?;
    let title = format!("Roblox — @{}", account.username);

    let win = WebviewWindowBuilder::new(&app, label.clone(), WebviewUrl::External(blank_url))
        .title(title)
        .inner_size(640.0, 740.0)
        .resizable(true)
        .center()
        .data_directory(temp_dir.clone())
        .build()
        .map_err(|e| e.to_string())?;

    let cookie_for_wv = cookie.clone();
    let _ = win.with_webview(move |wv| {
        #[cfg(target_os = "windows")]
        unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_2;
            use windows::core::{HSTRING, Interface};

            if let Ok(core) = wv.controller().CoreWebView2() {
                if let Ok(core2) = core.cast::<ICoreWebView2_2>() {
                    if let Ok(mgr) = core2.CookieManager() {
                        if let Ok(c) = mgr.CreateCookie(
                            &HSTRING::from(".ROBLOSECURITY"),
                            &HSTRING::from(cookie_for_wv.as_str()),
                            &HSTRING::from(".roblox.com"),
                            &HSTRING::from("/"),
                        ) {
                            let _ = c.SetIsHttpOnly(true);
                            let _ = c.SetIsSecure(true);
                            let _ = mgr.AddOrUpdateCookie(&c);
                        }
                    }
                }
                let _ = core.Navigate(&HSTRING::from("https://www.roblox.com/not-approved"));
            }
        }
        #[cfg(not(target_os = "windows"))]
        let _ = (wv, cookie_for_wv);
    });

    let app_close = app.clone();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            let _ = app_close.emit("moderation-window-closed", user_id);
            let dir = temp_dir.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(600));
                let _ = fs::remove_dir_all(&dir);
            });
        }
    });

    Ok(())
}

/// when the user logs in.
#[tauri::command]
async fn open_login_window(
    app: AppHandle,
    window_label: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<String, String> {
    use tauri::{WebviewWindowBuilder, WebviewUrl};
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;

    // Build the autofill script to inject after DOMContentLoaded on the login page,
    // matching the C# manager's DOMContentLoaded + ExecuteScriptAsync approach.
    // Inner fill body — wrapped in a tryFill retry loop by the on_page_load handler
    fn js_escape(s: &str) -> String {
        s.replace('\\', "\\\\")
         .replace('\'', "\\'")
         .replace('\n', "\\n")
         .replace('\r', "\\r")
         .replace('\0', "")
    }

    let autofill_script: Option<String> = if let (Some(ref u), Some(ref p)) = (&username, &password) {
        let ue = js_escape(u);
        let pe = js_escape(p);
        Some(format!(r#"var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(un, '{ue}'); un.dispatchEvent(new Event('input', {{ bubbles: true }}));
    setter.call(pw, '{pe}'); pw.dispatchEvent(new Event('input', {{ bubbles: true }}));
    setTimeout(function() {{
        var btn = document.querySelector('#login-button');
        if (btn) btn.click();
    }}, 300);"#, ue = ue, pe = pe))
    } else {
        None
    };

    let label = window_label;
    let label_clone = label.clone();
    let app_clone = app.clone();

    let cookie_found = Arc::new(AtomicBool::new(false));
    let cookie_found_clone = cookie_found.clone();
    let target_username_clone = username.clone();

    // Determine the browser profile user data directory.
    // For combo logins (where username is known), we use a persistent profile folder
    // dedicated to that username. For anonymous manual logins, we use a temporary folder.
    let data_dir = if let Some(ref u) = username {
        let profile_name = u.to_lowercase().replace(|c: char| !c.is_alphanumeric(), "_");
        data_dir().join("login_profiles").join(profile_name)
    } else {
        std::env::temp_dir().join(format!("reiya-login-{}", label))
    };

    let login_url: url::Url = "https://www.roblox.com/login".parse().map_err(|e: url::ParseError| e.to_string())?;
    let win = WebviewWindowBuilder::new(
        &app,
        label.clone(),
        WebviewUrl::External(login_url),
    )
    .title("Roblox Login")
    .inner_size(500.0, 660.0)
    .resizable(true)
    .data_directory(data_dir.clone())
    .on_page_load(move |win, payload| {
        use tauri::webview::PageLoadEvent;
        let url = payload.url().to_string();

        match payload.event() {
            // Finished = DOMContentLoaded.
            // 1. On the login page: autofill credentials.
            // 2. On any other Roblox page: attempt cookie extraction — DOMContentLoaded
            //    fires after the browser has fully processed all Set-Cookie headers for
            //    the navigation, so the final .ROBLOSECURITY is guaranteed to be present.
            PageLoadEvent::Finished => {
                if url.contains("roblox.com/login") || url.contains("roblox.com/newlogin") {
                    if let Some(ref script) = autofill_script {
                        let retry_script = format!(r#"
(function tryFill() {{
    var un = document.querySelector('#login-username');
    var pw = document.querySelector('#login-password');
    if (!un || !pw) {{ setTimeout(tryFill, 100); return; }}
    {}
}})();
"#, script.trim());
                        let _ = win.eval(&retry_script);
                    }
                } else if url.contains("roblox.com") {
                    // Non-login Roblox page finished loading — extract cookie now.
                    if !cookie_found_clone.load(std::sync::atomic::Ordering::Relaxed) {
                        eprintln!("[combo] PageLoadEvent::Finished on auth page — extracting cookie. url={}", url);
                        let app_inner = app_clone.clone();
                        let label_inner = label_clone.clone();
                        let cookie_found_inner = cookie_found_clone.clone();
                        let target_username_inner = target_username_clone.clone();
                        let _ = win.with_webview(move |wv| {
                            #[cfg(target_os = "windows")]
                            unsafe {
                                if let Ok(c) = wv.controller().CoreWebView2() {
                                    extract_webview_cookie_and_close(&c, app_inner, label_inner, cookie_found_inner, target_username_inner, 0);
                                }
                            }
                            #[cfg(not(target_os = "windows"))]
                            let _ = app_inner;
                        });
                    }
                }
            }
            // Started = navigation event: only check for cookie when navigated AWAY
            // from the login page to an authenticated page (evanovar + ic3w0lf22 style).
            // Skipping checks on /login itself avoids false cookie lookups.
            PageLoadEvent::Started => {
                if cookie_found_clone.load(std::sync::atomic::Ordering::Relaxed) {
                    return;
                }
                eprintln!("[combo] PageLoadEvent::Started — url={}", url);
                // Only check once we've left the login/signup pages
                let is_auth_page = !url.contains("roblox.com/login")
                    && !url.contains("roblox.com/newlogin")
                    && (url.contains("roblox.com/home")
                        || url.contains("roblox.com/games")
                        || url.contains("roblox.com/discover")
                        || url.contains("roblox.com/catalog")
                        || url.contains("roblox.com/my/")
                        || url.contains("roblox.com/users/")
                        || url.contains("roblox.com/profile")
                        || url.contains("roblox.com/friends")
                        || url.contains("roblox.com/groups")
                        // fallback: any roblox.com page that isn't login
                        || (url.contains("roblox.com") && !url.contains("/login")));
                eprintln!("[combo] is_auth_page={}", is_auth_page);
                if !is_auth_page {
                    return;
                }
                let app_inner = app_clone.clone();
                let label_inner = label_clone.clone();
                let cookie_found_inner = cookie_found_clone.clone();
                let target_username_inner = target_username_clone.clone();
                let _ = win.with_webview(move |wv| {
                    #[cfg(target_os = "windows")]
                    unsafe {
                        if let Ok(c) = wv.controller().CoreWebView2() {
                            extract_webview_cookie_and_close(&c, app_inner, label_inner, cookie_found_inner, target_username_inner, 0);
                        }
                    }
                    #[cfg(not(target_os = "windows"))]
                    let _ = app_inner;
                });
            }
        }
    })
    .build()
    .map_err(|e| e.to_string())?;

    let _ = win.with_webview(move |wv| {
        #[cfg(target_os = "windows")]
        setup_webresource_response_received_handler(&wv);
        #[cfg(not(target_os = "windows"))]
        let _ = wv;
    });

    let app_close = app.clone();
    let cookie_found_close = cookie_found.clone();
    let data_dir_close = data_dir.clone();
    let target_username_close = username.clone();
    let label_close_event = win.label().to_string();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            if !cookie_found_close.load(std::sync::atomic::Ordering::Relaxed) {
                let user_tag = target_username_close.as_deref().unwrap_or("(manual)");
                eprintln!("[combo] {} — window Destroyed with cookie_found=false → emitting None (window closed before cookie was captured)", user_tag);
                let payload = LoginResultPayload {
                    cookie: None,
                    window_label: label_close_event.clone(),
                    target_username: target_username_close.clone(),
                    error: Some("Login window was closed before the auth cookie was captured.".to_string()),
                };
                let _ = app_close.emit("login-cookie-result", payload);
            }
            // Clean up the isolated data dir only for anonymous manual logins (when username is None)
            if target_username_close.is_none() {
                let dir = data_dir_close.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    let _ = std::fs::remove_dir_all(&dir);
                });
            }
        }
    });

    Ok(label)
}

/// Authenticate directly via Roblox HTTP API — no browser/WebView involved.
/// Returns the raw .ROBLOSECURITY cookie value on success.
#[tauri::command]
async fn login_with_credentials(username: String, password: String) -> Result<String, String> {
    // Cookie jar so cookies from the 403 response are replayed on the second request,
    // exactly as a real browser session would do.
    let jar = std::sync::Arc::new(reqwest::cookie::Jar::default());
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .cookie_provider(jar)
        .build()
        .map_err(|e| e.to_string())?;

    let body = serde_json::json!({
        "ctype": "Username",
        "cvalue": username,
        "password": password
    });

    let common_headers = [
        ("Accept",           "application/json, text/plain, */*"),
        ("Accept-Language",  "en-US,en;q=0.9"),
        ("Origin",           "https://www.roblox.com"),
        ("Referer",          "https://www.roblox.com/login"),
        ("sec-ch-ua",        r#""Chromium";v="131","Google Chrome";v="131","Not_A Brand";v="24""#),
        ("sec-ch-ua-mobile", "?0"),
        ("sec-ch-ua-platform", "\"Windows\""),
        ("sec-fetch-dest",   "empty"),
        ("sec-fetch-mode",   "cors"),
        ("sec-fetch-site",   "same-site"),
    ];

    // First request — intentionally expect 403 to get the CSRF token.
    let mut req1 = client
        .post("https://auth.roblox.com/v2/login")
        .json(&body);
    for (k, v) in &common_headers { req1 = req1.header(*k, *v); }
    let resp1 = req1.send().await.map_err(|e| format!("Network error: {}", e))?;

    let csrf = resp1
        .headers()
        .get("x-csrf-token")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if resp1.status().is_success() {
        for hdr in resp1.headers().get_all("set-cookie").iter() {
            if let Ok(s) = hdr.to_str() {
                if s.contains(".ROBLOSECURITY=") {
                    return Ok(clean_cookie(s));
                }
            }
        }
    }

    let csrf_token = csrf.ok_or_else(|| "Failed to obtain CSRF token from Roblox".to_string())?;

    // Second request — real login attempt with CSRF token.
    let mut req2 = client
        .post("https://auth.roblox.com/v2/login")
        .header("x-csrf-token", &csrf_token)
        .json(&body);
    for (k, v) in &common_headers { req2 = req2.header(*k, *v); }
    let resp2 = req2.send().await.map_err(|e| format!("Network error: {}", e))?;

    let status = resp2.status();

    if status.is_success() {
        for hdr in resp2.headers().get_all("set-cookie").iter() {
            if let Ok(s) = hdr.to_str() {
                if s.contains(".ROBLOSECURITY=") {
                    return Ok(clean_cookie(s));
                }
            }
        }
        return Err("Login succeeded but .ROBLOSECURITY cookie was not in the response".to_string());
    }

    let body_text = resp2.text().await.unwrap_or_default();

    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&body_text) {
        if let Some(errors) = json["errors"].as_array() {
            if let Some(first) = errors.first() {
                let code = first["code"].as_i64().unwrap_or(0);
                let msg = first["userFacingMessage"].as_str()
                    .or_else(|| first["message"].as_str())
                    .unwrap_or("Unknown error");
                return match code {
                    4 => Err("Invalid username or password.".to_string()),
                    2 => Err("Account temporarily locked — too many failed attempts.".to_string()),
                    _ => Err(format!("Roblox error ({}): {}", code, msg)),
                };
            }
        }
    }

    if status.as_u16() == 403 {
        return Err("CAPTCHA required — use Manual Login for this account.".to_string());
    }

    Err(format!("Login failed (HTTP {}): {}", status, body_text))
}

async fn resolve_share_link(cookie: &str, share_code: &str) -> Result<(String, String), String> {
    eprintln!("[resolve_share_link] Resolving share code: {}", share_code);

    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    // CSRF token required for POST to apis.roblox.com
    let csrf_resp = client
        .post("https://auth.roblox.com/v2/logout")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .send()
        .await
        .map_err(|e| format!("CSRF fetch failed: {}", e))?;
    let csrf = csrf_resp
        .headers()
        .get("x-csrf-token")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .ok_or_else(|| "No CSRF token returned".to_string())?;

    eprintln!("[resolve_share_link] Got CSRF token: {}...", &csrf[..csrf.len().min(8)]);

    // Attempt 1: primary format
    let resp = client
        .post("https://apis.roblox.com/sharelinks/v1/resolve-link")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("x-csrf-token", &csrf)
        .header("Origin", "https://www.roblox.com")
        .header("Referer", "https://www.roblox.com/")
        .json(&serde_json::json!({
            "linkId": share_code,
            "linkType": "Server"
        }))
        .send()
        .await
        .map_err(|e| format!("Share resolve request failed: {}", e))?;

    let mut status = resp.status();
    let mut body = resp.text().await.unwrap_or_default();
    eprintln!("[resolve_share_link] Primary attempt status: {}, body: {}", status, body);

    // Attempt 2: alternative format if primary failed
    if !status.is_success() {
        eprintln!("[resolve_share_link] Retrying with alternative body format...");
        let resp2 = client
            .post("https://apis.roblox.com/sharelinks/v1/resolve-link")
            .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
            .header("x-csrf-token", &csrf)
            .header("Origin", "https://www.roblox.com")
            .header("Referer", "https://www.roblox.com/")
            .json(&serde_json::json!({
                "code": share_code,
                "type": "Server"
            }))
            .send()
            .await
            .map_err(|e| format!("Share resolve retry failed: {}", e))?;
        status = resp2.status();
        body = resp2.text().await.unwrap_or_default();
        eprintln!("[resolve_share_link] Retry attempt status: {}, body: {}", status, body);
    }

    if !status.is_success() {
        return Err(format!("resolve-link API failed (HTTP {}): {}", status, body));
    }

    let json: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("Failed to parse response: {} — body: {}", e, body))?;

    eprintln!("[resolve_share_link] Success response: {}", json);

    // Extract placeId — search multiple paths the API may use
    let place_id = json["privateServerInviteData"]["placeId"]
        .as_i64().map(|n| n.to_string())
        .or_else(|| json["privateServerInviteData"]["placeId"].as_str().map(String::from))
        .or_else(|| json["resolvedLink"]["privateServerInviteData"]["placeId"].as_i64().map(|n| n.to_string()))
        .or_else(|| json["resolvedLink"]["privateServerInviteData"]["placeId"].as_str().map(String::from))
        .or_else(|| json["placeId"].as_i64().map(|n| n.to_string()))
        .or_else(|| json["placeId"].as_str().map(String::from))
        .or_else(|| json["data"]["placeId"].as_i64().map(|n| n.to_string()))
        .or_else(|| json["data"]["placeId"].as_str().map(String::from))
        .ok_or_else(|| format!("placeId not found in response. Full body: {}", body))?;

    // Extract link code — API may return linkCode or privateServerLinkCode
    let link_code = json["privateServerInviteData"]["linkCode"]
        .as_str().map(String::from)
        .or_else(|| json["privateServerInviteData"]["privateServerLinkCode"].as_str().map(String::from))
        .or_else(|| json["resolvedLink"]["privateServerInviteData"]["privateServerLinkCode"].as_str().map(String::from))
        .or_else(|| json["resolvedLink"]["privateServerInviteData"]["linkCode"].as_str().map(String::from))
        .or_else(|| json["privateServerLinkCode"].as_str().map(String::from))
        .or_else(|| json["linkCode"].as_str().map(String::from))
        .or_else(|| json["data"]["privateServerLinkCode"].as_str().map(String::from))
        .or_else(|| json["data"]["linkCode"].as_str().map(String::from))
        .ok_or_else(|| format!("link code not found in response. Full body: {}", body))?;

    eprintln!("[resolve_share_link] Resolved → placeId: {}, linkCode: {}", place_id, link_code);
    Ok((place_id, link_code))
}

async fn get_csrf_token(cookie: &str) -> Option<String> {
    let client = http();
    let resp = client
        .post("https://auth.roblox.com/v2/logout")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .send()
        .await
        .ok()?;
    resp.headers()
        .get("x-csrf-token")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
}

async fn resolve_username(cookie: &str, username: &str) -> Result<i64, String> {
    let client = http();
    let resp = client
        .post("https://users.roblox.com/v1/usernames/users")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .json(&serde_json::json!({ "usernames": [username], "excludeBannedUsers": false }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if resp.status().is_success() {
        let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        if let Some(arr) = json["data"].as_array() {
            if !arr.is_empty() {
                if let Some(id) = arr[0]["id"].as_i64() {
                    return Ok(id);
                }
            }
        }
        Err(format!("User '{}' not found", username))
    } else {
        Err(format!("Failed to resolve username: status {}", resp.status()))
    }
}

#[tauri::command]
async fn set_display_name(user_id: i64, new_name: String) -> Result<String, String> {
    let accounts = load_stored();
    let account = accounts.iter().find(|a| a.user_id == user_id).ok_or("Account not found")?;
    let cookie = decrypt_cookie(&account.encrypted_cookie)?;
    let csrf = get_csrf_token(&cookie).await.ok_or("Failed to obtain CSRF token")?;

    let client = http();
    let resp = client
        .patch(format!("https://users.roblox.com/v1/users/{}/display-names", user_id))
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("x-csrf-token", csrf)
        .json(&serde_json::json!({ "newDisplayName": new_name }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if resp.status().is_success() {
        edit_stored_account(user_id, |account| account.display_name = new_name)
            .map_err(|e| format!("Roblox changed the name, but Reiya could not save it: {e}"))?;
        Ok("Display name updated successfully.".into())
    } else {
        let err_text = resp.text().await.unwrap_or_default();
        Err(format!("Failed to update display name: {}", err_text))
    }
}

#[tauri::command]
async fn change_password(user_id: i64, current_pw: String, new_pw: String) -> Result<String, String> {
    let accounts = load_stored();
    let account = accounts.iter().find(|a| a.user_id == user_id).ok_or("Account not found")?;
    let cookie = decrypt_cookie(&account.encrypted_cookie)?;
    let csrf = get_csrf_token(&cookie).await.ok_or("Failed to obtain CSRF token")?;

    let client = http();
    let resp = client
        .post("https://auth.roblox.com/v2/user/passwords/change")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("x-csrf-token", csrf)
        .json(&serde_json::json!({ "currentPassword": current_pw, "newPassword": new_pw }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if resp.status().is_success() {
        Ok("Password changed successfully.".into())
    } else {
        let err_text = resp.text().await.unwrap_or_default();
        Err(format!("Failed to change password: {}", err_text))
    }
}

#[tauri::command]
async fn sign_out_all_sessions(user_id: i64) -> Result<String, String> {
    let accounts = load_stored();
    let account = accounts.iter().find(|a| a.user_id == user_id).ok_or("Account not found")?;
    let cookie = decrypt_cookie(&account.encrypted_cookie)?;
    let csrf = get_csrf_token(&cookie).await.ok_or("Failed to obtain CSRF token")?;

    let client = http();
    let resp = client
        .post("https://auth.roblox.com/v1/logoutFromAllSessionsAndReauthenticate")
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("x-csrf-token", csrf)
        .body("{}")
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if resp.status().is_success() {
        Ok("Signed out of all other sessions successfully.".into())
    } else {
        Err(format!("Failed to sign out of other sessions: status {}", resp.status()))
    }
}

#[tauri::command]
async fn send_friend_request(user_id: i64, target_username: String) -> Result<String, String> {
    let accounts = load_stored();
    let account = accounts.iter().find(|a| a.user_id == user_id).ok_or("Account not found")?;
    let cookie = decrypt_cookie(&account.encrypted_cookie)?;
    let target_user_id = resolve_username(&cookie, &target_username).await?;

    let csrf = get_csrf_token(&cookie).await.ok_or("Failed to obtain CSRF token")?;

    let client = http();
    let resp = client
        .post(format!("https://friends.roblox.com/v1/users/{}/request-friendship", target_user_id))
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("x-csrf-token", csrf)
        .body("{}")
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if resp.status().is_success() {
        Ok(format!("Friend request sent to @{}.", target_username))
    } else {
        let err_text = resp.text().await.unwrap_or_default();
        Err(format!("Failed to send friend request: {}", err_text))
    }
}

#[tauri::command]
async fn block_user(user_id: i64, target_username: String) -> Result<String, String> {
    let accounts = load_stored();
    let account = accounts.iter().find(|a| a.user_id == user_id).ok_or("Account not found")?;
    let cookie = decrypt_cookie(&account.encrypted_cookie)?;
    let target_user_id = resolve_username(&cookie, &target_username).await?;

    let csrf = get_csrf_token(&cookie).await.ok_or("Failed to obtain CSRF token")?;

    let client = http();
    let resp = client
        .post(format!("https://accountsettings.roblox.com/v1/users/{}/block", target_user_id))
        .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
        .header("x-csrf-token", csrf)
        .body("{}")
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if resp.status().is_success() {
        Ok(format!("Blocked @{}.", target_username))
    } else {
        Err(format!("Failed to block: status {}", resp.status()))
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct RobloxGameResultDto {
    pub name: String,
    pub place_id: i64,
    pub universe_id: i64,
    pub creator_name: String,
    pub icon_url: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct RobloxServerEntryDto {
    pub job_id: String,
    pub playing: String,
    pub active_players: i32,
    pub max_players: i32,
    pub ping: String,
    pub fps: String,
}

#[tauri::command]
async fn search_roblox_games(keyword: String) -> Result<Vec<RobloxGameResultDto>, String> {
    if keyword.trim().is_empty() {
        return Ok(vec![]);
    }

    let cookie = get_first_valid_cookie();

    let client = http();

    let session_id = format!("session-{}", rand::random::<u32>());
    let url = format!(
        "https://apis.roblox.com/search-api/omni-search?searchQuery={}&sessionId={}&pageType=all",
        urlencoding::encode(&keyword),
        session_id
    );

    let mut req = client.get(&url).header("Referer", "https://www.roblox.com/");
    if let Some(ref c) = cookie {
        req = req.header("Cookie", format!(".ROBLOSECURITY={}", c));
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Omni Search API failed with status: {}", resp.status()));
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut results = Vec::new();

    if let Some(search_results) = json["searchResults"].as_array() {
        for group in search_results {
            let group_type = group["contentGroupType"].as_str().unwrap_or("");
            if group_type == "Game" || group_type == "Experience" || group_type == "SearchUniverse" {
                if let Some(contents) = group["contents"].as_array() {
                    for game_item in contents {
                        let name = game_item["name"].as_str().unwrap_or("Unknown").to_string();
                        let creator_name = game_item["creatorName"].as_str().unwrap_or("Unknown").to_string();
                        let universe_id = game_item["contentId"].as_i64().unwrap_or(0);
                        let place_id = game_item["rootPlaceId"].as_i64().unwrap_or(universe_id);

                        if place_id == 0 {
                            continue;
                        }

                        results.push(RobloxGameResultDto {
                            name,
                            place_id,
                            universe_id,
                            creator_name,
                            icon_url: String::new(),
                        });
                    }
                }
            }
        }
    }

    if !results.is_empty() {
        let universe_ids: Vec<String> = results
            .iter()
            .map(|r| r.universe_id.to_string())
            .filter(|id| id != "0")
            .collect();

        if !universe_ids.is_empty() {
            let ids_str = universe_ids.join(",");
            let thumb_url = format!(
                "https://thumbnails.roblox.com/v1/games/icons?universeIds={}&size=150x150&format=Png&isCircular=false",
                ids_str
            );
            if let Ok(thumb_resp) = client.get(&thumb_url).send().await {
                if let Ok(thumb_json) = thumb_resp.json::<serde_json::Value>().await {
                    if let Some(data) = thumb_json["data"].as_array() {
                        let mut icon_map = HashMap::new();
                        for item in data {
                            if let (Some(target_id), Some(img_url)) = (
                                item["targetId"].as_i64(),
                                item["imageUrl"].as_str(),
                            ) {
                                icon_map.insert(target_id, img_url.to_string());
                            }
                        }
                        for game in &mut results {
                            if let Some(url) = icon_map.get(&game.universe_id) {
                                game.icon_url = url.clone();
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(results)
}

#[derive(Serialize)]
pub struct PlayerServerInfo {
    user_id: i64,
    username: String,
    in_game: bool,
    place_id: Option<i64>,
    game_id: Option<String>,
    last_location: String,
}

#[tauri::command]
async fn resolve_player_server(username: String) -> Result<PlayerServerInfo, String> {
    let trimmed = username.trim().trim_start_matches('@');
    if trimmed.is_empty() {
        return Err("Enter a Roblox username.".into());
    }
    let client = http();

    // 1. Resolve username -> user ID
    let lookup = client
        .post("https://users.roblox.com/v1/usernames/users")
        .json(&serde_json::json!({
            "usernames": [trimmed],
            "excludeBannedUsers": false
        }))
        .send()
        .await
        .map_err(|e| describe_reqwest_error(&e))?;
    if !lookup.status().is_success() {
        return Err(format!("Could not look up player (HTTP {}).", lookup.status().as_u16()));
    }
    let lookup_json: serde_json::Value = lookup.json().await.map_err(|e| e.to_string())?;
    let user = lookup_json["data"]
        .as_array()
        .and_then(|arr| arr.first())
        .ok_or_else(|| format!("Player '{}' was not found on Roblox.", trimmed))?;
    let uid = user["id"].as_i64().ok_or_else(|| "Player ID missing from Roblox response.".to_string())?;
    let canonical = user["name"].as_str().unwrap_or(trimmed).to_string();

    // 2. Query live presence (authenticated with a saved cookie when available so friends/joins resolve)
    let mut req = client
        .post("https://presence.roblox.com/v1/presence/users")
        .json(&serde_json::json!({ "userIds": [uid] }));
    if let Some(cookie) = get_first_valid_cookie() {
        req = req.header("Cookie", format!(".ROBLOSECURITY={}", cookie));
    }
    let pres_resp = req.send().await.map_err(|e| describe_reqwest_error(&e))?;
    if !pres_resp.status().is_success() {
        return Err(format!("Could not check player status (HTTP {}).", pres_resp.status().as_u16()));
    }
    let pres_json: serde_json::Value = pres_resp.json().await.map_err(|e| e.to_string())?;
    let entry = pres_json["userPresences"]
        .as_array()
        .and_then(|arr| arr.first())
        .ok_or_else(|| "No presence information returned for this player.".to_string())?;

    let presence_type = entry["userPresenceType"].as_i64().unwrap_or(0);
    let place_id = entry["placeId"].as_i64().filter(|&id| id > 0)
        .or_else(|| entry["rootPlaceId"].as_i64().filter(|&id| id > 0));
    let game_id = entry["gameId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let last_location = entry["lastLocation"].as_str().unwrap_or("").to_string();
    let in_game = presence_type == 2 && place_id.is_some();

    Ok(PlayerServerInfo {
        user_id: uid,
        username: canonical,
        in_game,
        place_id,
        game_id,
        last_location,
    })
}

#[tauri::command]
async fn find_lowest_server(place_id: i64, mode: Option<String>) -> Result<RobloxServerEntryDto, String> {
    if place_id <= 0 {
        return Err("Enter a valid Place ID first.".into());
    }
    let client = http();
    let cookie = get_first_valid_cookie();

    let mut target_place_id = place_id;
    let resolver_url = format!("https://apis.roblox.com/universes/v1/places/{}/universe", place_id);
    let resolved = match client.get(&resolver_url).send().await {
        Ok(r) if r.status().is_success() => r
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|j| j["universeId"].as_i64())
            .is_some_and(|u| u > 0),
        _ => false,
    };
    if !resolved {
        let details_url = format!("https://games.roblox.com/v1/games?universeIds={}", place_id);
        if let Ok(resp) = client.get(&details_url).send().await {
            if resp.status().is_success() {
                if let Ok(j) = resp.json::<serde_json::Value>().await {
                    if let Some(root_pid) = j["data"].as_array().and_then(|a| a.first()).and_then(|d| d["rootPlaceId"].as_i64()) {
                        target_place_id = root_pid;
                    }
                }
            }
        }
    }

    let url = format!(
        "https://games.roblox.com/v1/games/{}/servers/Public?sortOrder=Asc&excludeFullGames=true&limit=100",
        target_place_id
    );
    let mut req = client.get(&url).header("Referer", "https://www.roblox.com/");
    if let Some(c) = cookie {
        req = req.header("Cookie", format!(".ROBLOSECURITY={}", c));
    }
    let resp = req.send().await.map_err(|e| describe_reqwest_error(&e))?;
    if !resp.status().is_success() {
        return Err(format!("Could not fetch public servers (HTTP {}).", resp.status().as_u16()));
    }
    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut candidates: Vec<(i32, i64, RobloxServerEntryDto)> = json["data"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|s| {
            let job_id = s["id"].as_str()?.trim().to_string();
            if job_id.is_empty() {
                return None;
            }
            let playing = s["playing"].as_i64().unwrap_or(0) as i32;
            let max_players = s["maxPlayers"].as_i64().unwrap_or(0) as i32;
            if max_players > 0 && playing >= max_players {
                return None;
            }
            let ping_num = s["ping"].as_i64().unwrap_or(999);
            let ping = if s["ping"].is_i64() { format!("{} ms", ping_num) } else { "—".into() };
            let fps = s["fps"].as_f64().map(|f| format!("{:.1}", f)).unwrap_or_else(|| "—".into());
            Some((
                playing,
                ping_num,
                RobloxServerEntryDto {
                    job_id,
                    playing: format!("{} / {}", playing, max_players),
                    active_players: playing,
                    max_players,
                    ping,
                    fps,
                },
            ))
        })
        .collect();

    if candidates.is_empty() {
        return Err("No open public servers found for this game.".into());
    }

    if mode.as_deref() == Some("ping") {
        candidates.sort_by_key(|(playing, ping, _)| (*ping, *playing));
    } else {
        candidates.sort_by_key(|(playing, ping, _)| (*playing, *ping));
    }
    Ok(candidates.remove(0).2)
}

#[tauri::command]
async fn fetch_active_servers(place_id: i64) -> Result<Vec<RobloxServerEntryDto>, String> {
    let cookie = get_first_valid_cookie();

    let client = http();

    let mut target_place_id = place_id;

    // Resolve Place ID to Universe ID
    let resolver_url = format!("https://apis.roblox.com/universes/v1/places/{}/universe", place_id);
    let resolver_resp = client.get(&resolver_url).send().await.map_err(|e| e.to_string())?;

    let mut resolved = false;
    if resolver_resp.status().is_success() {
        if let Ok(resolver_json) = resolver_resp.json::<serde_json::Value>().await {
            if let Some(uid) = resolver_json["universeId"].as_i64() {
                if uid > 0 {
                    resolved = true;
                }
            }
        }
    }

    if !resolved {
        // Check if place_id is actually a Universe ID, and translate to rootPlaceId
        let details_url = format!("https://games.roblox.com/v1/games?universeIds={}", place_id);
        if let Ok(details_resp) = client.get(&details_url).send().await {
            if details_resp.status().is_success() {
                if let Ok(details_json) = details_resp.json::<serde_json::Value>().await {
                    if let Some(data_arr) = details_json["data"].as_array() {
                        if !data_arr.is_empty() {
                            if let Some(root_pid) = data_arr[0]["rootPlaceId"].as_i64() {
                                target_place_id = root_pid;
                            }
                        }
                    }
                }
            }
        }
    }

    let url = format!(
        "https://games.roblox.com/v1/games/{}/servers/Public?limit=50",
        target_place_id
    );

    let mut req = client.get(&url).header("Referer", "https://www.roblox.com/");
    if let Some(ref c) = cookie {
        req = req.header("Cookie", format!(".ROBLOSECURITY={}", c));
    }

    let resp = req.send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Roblox servers API failed with status: {}", resp.status()));
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut results = Vec::new();

    if let Some(data) = json["data"].as_array() {
        for srv in data {
            let playing = srv["playing"].as_i64().unwrap_or(0) as i32;
            let max_players = srv["maxPlayers"].as_i64().unwrap_or(0) as i32;
            let fps = srv["fps"].as_f64().unwrap_or(0.0);
            let ping = srv["ping"].as_i64().unwrap_or(0) as i32;
            let job_id = srv["id"].as_str().unwrap_or("").to_string();

            if playing > 0 && !job_id.is_empty() {
                results.push(RobloxServerEntryDto {
                    job_id,
                    playing: format!("{}/{}", playing, max_players),
                    active_players: playing,
                    max_players,
                    ping: if ping > 0 { format!("{}ms", ping) } else { "N/A".to_string() },
                    fps: if fps > 0.0 { format!("{:.0} FPS", fps) } else { "N/A".to_string() },
                });
            }
        }
    }

    results.sort_by_key(|s| s.active_players);

    Ok(results)
}

#[tauri::command]
async fn fetch_place_details(place_id: i64) -> Result<RobloxGameResultDto, String> {
    let client = http();

    // 1. Resolve Place ID to Universe ID
    let resolver_url = format!("https://apis.roblox.com/universes/v1/places/{}/universe", place_id);
    let resolver_resp = client.get(&resolver_url).send().await.map_err(|e| e.to_string())?;

    let mut resolved_universe_id = None;
    let mut resolved_place_id = place_id;

    if resolver_resp.status().is_success() {
        if let Ok(resolver_json) = resolver_resp.json::<serde_json::Value>().await {
            if let Some(uid) = resolver_json["universeId"].as_i64() {
                if uid > 0 {
                    resolved_universe_id = Some(uid);
                }
            }
        }
    }

    // 2. If it did not resolve as a Place ID, check if it's a Universe ID directly
    if resolved_universe_id.is_none() {
        let details_url = format!("https://games.roblox.com/v1/games?universeIds={}", place_id);
        if let Ok(details_resp) = client.get(&details_url).send().await {
            if details_resp.status().is_success() {
                if let Ok(details_json) = details_resp.json::<serde_json::Value>().await {
                    if let Some(data_arr) = details_json["data"].as_array() {
                        if !data_arr.is_empty() {
                            if let Some(uid) = data_arr[0]["id"].as_i64() {
                                resolved_universe_id = Some(uid);
                                if let Some(root_pid) = data_arr[0]["rootPlaceId"].as_i64() {
                                    resolved_place_id = root_pid;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let universe_id = resolved_universe_id
        .ok_or_else(|| format!("Could not resolve ID {} to a valid experience", place_id))?;

    // 3. Fetch game details using Universe ID
    let details_url = format!("https://games.roblox.com/v1/games?universeIds={}", universe_id);
    let details_resp = client.get(&details_url).send().await.map_err(|e| e.to_string())?;
    if !details_resp.status().is_success() {
        return Err(format!("Games details API failed with status: {}", details_resp.status()));
    }

    let details_json: serde_json::Value = details_resp.json().await.map_err(|e| e.to_string())?;
    let data_arr = details_json["data"]
        .as_array()
        .ok_or_else(|| "Invalid details API response structure".to_string())?;

    if data_arr.is_empty() {
        return Err("No details found for the resolved Universe ID".to_string());
    }

    let game_data = &data_arr[0];
    let name = game_data["name"].as_str().unwrap_or("Unknown Game").to_string();
    let creator_name = game_data["creator"]["name"].as_str().unwrap_or("Unknown Creator").to_string();

    let mut game = RobloxGameResultDto {
        name,
        place_id: resolved_place_id,
        universe_id,
        creator_name,
        icon_url: String::new(),
    };

    // 4. Fetch Game Icon URL
    let thumb_url = format!(
        "https://thumbnails.roblox.com/v1/games/icons?universeIds={}&size=150x150&format=Png&isCircular=false",
        universe_id
    );
    if let Ok(thumb_resp) = client.get(&thumb_url).send().await {
        if let Ok(thumb_json) = thumb_resp.json::<serde_json::Value>().await {
            if let Some(data) = thumb_json["data"].as_array() {
                if !data.is_empty() {
                    if let Some(img_url) = data[0]["imageUrl"].as_str() {
                        game.icon_url = img_url.to_string();
                    }
                }
            }
        }
    }

    Ok(game)
}

#[tauri::command]
fn get_multi_instance(state: tauri::State<'_, MultiState>) -> bool {
    state.is_active()
}

#[tauri::command]
fn set_multi_instance(active: bool, state: tauri::State<'_, MultiState>) {
    state.set_active(active);
}

#[tauri::command]
fn get_settings() -> Result<serde_json::Value, String> {
    read_settings().map(serde_json::Value::Object)
}

/// Checks the app lock PIN. An unreadable settings file keeps the lock closed.
#[tauri::command]
fn verify_pin(pin: String) -> Result<bool, String> {
    let settings = read_settings()?;
    let stored = settings.get("AppLockPinHash").and_then(|v| v.as_str()).unwrap_or_default();
    if stored.is_empty() { return Ok(true); }
    check_unlock_throttle()?;
    let ok = format!("{:x}", Sha256::digest(pin.as_bytes())) == stored;
    record_unlock_result(ok);
    Ok(ok)
}

/// Saves only the given keys; everything else in the file stays as it is.
#[tauri::command]
fn save_settings(settings: serde_json::Map<String, serde_json::Value>, state: tauri::State<'_, MultiState>) -> Result<(), String> {
    let multi = settings.get("MultiRoblox").and_then(|v| v.as_bool());
    let run_on_startup = settings.get("RunOnStartup").and_then(|v| v.as_bool());
    update_settings(|saved| saved.extend(settings))?;

    if let Some(multi) = multi { state.set_active(multi); }
    #[cfg(windows)]
    if let Some(enable) = run_on_startup { sync_run_on_startup(enable); }
    #[cfg(not(windows))]
    let _ = run_on_startup;
    Ok(())
}

// ── Launcher Preference ──────────────────────────────────────────────────────

fn read_launcher_preference() -> String {
    // Default: use Reiya if installed, otherwise fall through
    read_string_setting("PreferredLauncher", "auto")
}

// ── Auto-update Preference ───────────────────────────────────────────────────

fn read_auto_update() -> bool {
    read_bool_setting("AutoUpdateRoblox", true)
}

#[cfg(target_os = "windows")]
fn launch_detached(exe_path: &std::path::Path, args: &str) -> Result<Option<u32>, String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Threading::{CreateProcessW, STARTUPINFOW, PROCESS_INFORMATION};
    use windows_sys::Win32::Foundation::CloseHandle;

    let exe_dir = exe_path.parent().ok_or_else(|| {
        let err = "Invalid executable path (no parent directory)".to_string();
        eprintln!("[ERROR launch_detached] Parent dir resolved to None for: {:?}", exe_path);
        err
    })?;

    eprintln!("[INFO launch_detached] Spawning executable via CreateProcess: {:?}", exe_path);
    eprintln!("[INFO launch_detached] Working directory: {:?}", exe_dir);

    if !exe_path.exists() {
        let err = format!("Executable does not exist: {}", exe_path.display());
        eprintln!("[ERROR launch_detached] {}", err);
        return Err(err);
    }

    // Build command line: "exe_path" args
    // Exe path is quoted to handle spaces; args are appended as-is (roblox-player: URI has no spaces)
    let cmdline = format!("\"{}\" {}", exe_path.display(), args);
    let mut cmdline_wide: Vec<u16> = OsStr::new(&cmdline).encode_wide().chain(std::iter::once(0)).collect();
    let dir_wide: Vec<u16> = exe_dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();

    let mut si = unsafe { std::mem::zeroed::<STARTUPINFOW>() };
    si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    let mut pi = unsafe { std::mem::zeroed::<PROCESS_INFORMATION>() };

    let ok = unsafe {
        CreateProcessW(
            std::ptr::null(),           // lpApplicationName (null → derive from cmdline)
            cmdline_wide.as_mut_ptr(),  // lpCommandLine (mutable per Windows API requirement)
            std::ptr::null(),           // lpProcessAttributes
            std::ptr::null(),           // lpThreadAttributes
            0,                          // bInheritHandles = FALSE
            0,                          // dwCreationFlags (0 = normal priority, new console inherited)
            std::ptr::null(),           // lpEnvironment (inherit)
            dir_wide.as_ptr(),          // lpCurrentDirectory
            &si,
            &mut pi,
        )
    };

    if ok == 0 {
        let err_code = unsafe { windows_sys::Win32::Foundation::GetLastError() };
        let err = format!("CreateProcess failed with error code: {}", err_code);
        eprintln!("[ERROR launch_detached] {}", err);
        return Err(err);
    }

    let pid = pi.dwProcessId;
    let process_handle_raw = pi.hProcess as usize; // cast to usize to cross thread boundary
    unsafe { CloseHandle(pi.hThread); }

    // Spawn a thread that holds the process handle until it exits, then logs the exit code.
    let exe_display = exe_path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    std::thread::spawn(move || {
        use windows_sys::Win32::System::Threading::{WaitForSingleObject, GetExitCodeProcess};
        let h = process_handle_raw as *mut std::ffi::c_void;
        unsafe {
            WaitForSingleObject(h, 60_000); // wait up to 60s
            let mut exit_code: u32 = 0;
            GetExitCodeProcess(h, &mut exit_code);
            eprintln!("[DEBUG process] {} (PID {}) exited with code {:#010x}", exe_display, pid, exit_code);
            CloseHandle(h);
        }
    });

    eprintln!("[INFO launch_detached] Process launched via CreateProcess, PID = {}", pid);
    Ok(Some(pid))
}

#[cfg(not(target_os = "windows"))]
fn launch_detached(_exe_path: &std::path::Path, _args: &str) -> Result<Option<u32>, String> {
    eprintln!("[ERROR launch_detached] Detached spawning is only supported on Windows.");
    Err("Detached launching is only supported on Windows".into())
}

#[cfg(target_os = "windows")]
fn apply_launcher_registry(kind: &str) -> Result<(), String> {
    match kind {
        "reiya" => {
            let installed_ver = read_installed_version()
                .ok_or_else(|| "Reiya is not installed. Please install it first on the Bootstrapper page.".to_string())?;
            let exe = version_dir(&installed_ver).join("RobloxPlayerBeta.exe");
            if !exe.exists() {
                return Err(format!("Reiya executable not found at {}", exe.display()));
            }
            bootstrapper_register_protocol_internal(&exe.to_string_lossy())
        }
        "bloxstrap" => {
            let local = std::env::var("LOCALAPPDATA")
                .map_err(|e| format!("Failed to read LOCALAPPDATA: {}", e))?;
            let bloxstrap_dir = PathBuf::from(&local).join("Bloxstrap");
            let bloxstrap_exe = bloxstrap_dir.join("Bloxstrap.exe");
            if !bloxstrap_exe.exists() {
                return Err("Bloxstrap is not installed at %LOCALAPPDATA%\\Bloxstrap\\Bloxstrap.exe".to_string());
            }
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            if let Ok((key, _)) = hkcu.create_subkey(r"Software\Bloxstrap") {
                let dir_str = bloxstrap_dir.to_string_lossy().to_string();
                let _ = key.set_value("InstallFolder", &dir_str);
                let _ = key.set_value("InstallLocation", &dir_str);
            }
            bootstrapper_register_protocol_internal(&bloxstrap_exe.to_string_lossy())
        }
        "fishstrap" => {
            let local = std::env::var("LOCALAPPDATA")
                .map_err(|e| format!("Failed to read LOCALAPPDATA: {}", e))?;
            let local_path = PathBuf::from(local);
            let mut fish_dir = local_path.join("Fishstrap");
            let mut fish_exe = fish_dir.join("Fishstrap.exe");
            if !fish_exe.exists() { fish_dir = local_path.join("Fishtrap");  fish_exe = fish_dir.join("Fishtrap.exe"); }
            if !fish_exe.exists() { fish_dir = local_path.join("Fishstrap"); fish_exe = fish_dir.join("Fishtrap.exe"); }
            if !fish_exe.exists() { fish_dir = local_path.join("Fishtrap");  fish_exe = fish_dir.join("Fishstrap.exe"); }
            if !fish_exe.exists() {
                return Err("Fishstrap is not installed under %LOCALAPPDATA%\\Fishstrap or Fishtrap".to_string());
            }
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            let dir_str = fish_dir.to_string_lossy().to_string();
            if let Ok((key, _)) = hkcu.create_subkey(r"Software\Fishstrap") {
                let _ = key.set_value("InstallFolder", &dir_str);
                let _ = key.set_value("InstallLocation", &dir_str);
            }
            if let Ok((key, _)) = hkcu.create_subkey(r"Software\Fishtrap") {
                let _ = key.set_value("InstallFolder", &dir_str);
                let _ = key.set_value("InstallLocation", &dir_str);
            }
            bootstrapper_register_protocol_internal(&fish_exe.to_string_lossy())
        }
        "official" => {
            let local = std::env::var("LOCALAPPDATA")
                .map_err(|e| format!("Failed to read LOCALAPPDATA: {}", e))?;
            let roblox_versions_dir = PathBuf::from(local).join("Roblox").join("Versions");
            let exe = search_versions_dir(&roblox_versions_dir)
                .ok_or_else(|| "Official Roblox install not found. Please install official Roblox first.".to_string())?;
            bootstrapper_register_protocol_internal(&exe.to_string_lossy())
        }
        "auto" => {
            if let Some(installed_ver) = read_installed_version() {
                let exe = version_dir(&installed_ver).join("RobloxPlayerBeta.exe");
                if exe.exists() {
                    return bootstrapper_register_protocol_internal(&exe.to_string_lossy());
                }
            }
            if let Ok(local) = std::env::var("LOCALAPPDATA") {
                let roblox_versions_dir = PathBuf::from(local).join("Roblox").join("Versions");
                if let Some(exe) = search_versions_dir(&roblox_versions_dir) {
                    return bootstrapper_register_protocol_internal(&exe.to_string_lossy());
                }
            }
            Err("Auto-launcher selection failed: no Roblox install detected".to_string())
        }
        "protocol" => Ok(()), // uses existing Windows default handler, no registry write needed
        _ => Err(format!("Unsupported preferred launcher: {}", kind)),
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_launcher_registry(_kind: &str) -> Result<(), String> {
    eprintln!("[ERROR apply_launcher_registry] Registry modifications are only supported on Windows.");
    Err("Launcher preference registration is only supported on Windows".into())
}

#[cfg(target_os = "windows")]
fn launch_via_protocol(url: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    eprintln!("[INFO launch_via_protocol] Directing launch to shell handler.");

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut std::ffi::c_void,
            lpOperation: *const u16,
            lpFile: *const u16,
            lpParameters: *const u16,
            lpDirectory: *const u16,
            nShowCmd: i32,
        ) -> isize;
    }

    let url_wide: Vec<u16> = OsStr::new(url).encode_wide().chain(std::iter::once(0)).collect();
    let open_wide: Vec<u16> = OsStr::new("open").encode_wide().chain(std::iter::once(0)).collect();

    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            open_wide.as_ptr(),
            url_wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1, // SW_SHOWNORMAL
        )
    };

    if res <= 32 {
        let err = format!("ShellExecuteW failed with error code: {}", res);
        eprintln!("[ERROR launch_via_protocol] {}", err);
        return Err(err);
    }

    eprintln!("[INFO launch_via_protocol] Protocol launch request completed.");
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn launch_via_protocol(_url: &str) -> Result<(), String> {
    eprintln!("[ERROR launch_via_protocol] Protocol launching is only supported on Windows.");
    Err("Protocol launching is only supported on Windows".into())
}

fn do_launch_with_preference(pref: &str, launch_args: &str) -> Result<Option<u32>, String> {
    match pref {
        "official" => {
            let exe = find_official_roblox_exe().ok_or_else(|| {
                let err = "Official Roblox install not found. Please install official Roblox first.".to_string();
                eprintln!("[ERROR do_launch_with_preference] {}", err);
                err
            })?;
            apply_fastflags_to_exe(&exe);
            #[cfg(target_os = "windows")]
            {
                // Launch the official exe directly — no CDN launcher needed
                let pid = launch_detached(&exe, launch_args)?;
                return Ok(pid);
            }
            #[cfg(not(target_os = "windows"))]
            return Err("Official launcher is only supported on Windows".into());
        }
        "bloxstrap" => {
            let local = std::env::var("LOCALAPPDATA").map_err(|e| {
                let err = format!("Failed to read LOCALAPPDATA: {}", e);
                eprintln!("[ERROR do_launch_with_preference] {}", err);
                err
            })?;
            let bloxstrap_exe = PathBuf::from(&local).join("Bloxstrap").join("Bloxstrap.exe");
            if !bloxstrap_exe.exists() {
                return Err("Bloxstrap is not installed at %LOCALAPPDATA%\\Bloxstrap\\Bloxstrap.exe. Please install it first.".to_string());
            }
            // Apply flags into Bloxstrap's managed Roblox install before launching
            if let Some(roblox_exe) = search_versions_dir(&PathBuf::from(&local).join("Bloxstrap").join("Versions")) {
                apply_fastflags_to_exe(&roblox_exe);
            }
            #[cfg(target_os = "windows")]
            {
                let args = format!("-player {}", launch_args);
                let pid = launch_detached(&bloxstrap_exe, &args)?;
                return Ok(pid);
            }
            #[cfg(not(target_os = "windows"))]
            return Err("Bloxstrap is only supported on Windows".into());
        }
        "fishstrap" => {
            let local = std::env::var("LOCALAPPDATA").map_err(|e| {
                let err = format!("Failed to read LOCALAPPDATA: {}", e);
                eprintln!("[ERROR do_launch_with_preference] {}", err);
                err
            })?;
            let local_path = PathBuf::from(local);
            let mut fish_dir = local_path.join("Fishstrap");
            let mut fish_exe = fish_dir.join("Fishstrap.exe");
            if !fish_exe.exists() { fish_dir = local_path.join("Fishtrap");  fish_exe = fish_dir.join("Fishtrap.exe"); }
            if !fish_exe.exists() { fish_dir = local_path.join("Fishstrap"); fish_exe = fish_dir.join("Fishtrap.exe"); }
            if !fish_exe.exists() { fish_dir = local_path.join("Fishtrap");  fish_exe = fish_dir.join("Fishstrap.exe"); }
            if !fish_exe.exists() {
                return Err("Fishstrap/Fishtrap is not installed under %LOCALAPPDATA%\\Fishstrap or Fishtrap".to_string());
            }
            // Apply flags into Fishstrap's managed Roblox install before launching
            if let Some(roblox_exe) = search_versions_dir(&fish_dir.join("Versions")) {
                apply_fastflags_to_exe(&roblox_exe);
            }
            #[cfg(target_os = "windows")]
            {
                let args = format!("-player {}", launch_args);
                let pid = launch_detached(&fish_exe, &args)?;
                return Ok(pid);
            }
            #[cfg(not(target_os = "windows"))]
            return Err("Fishstrap is only supported on Windows".into());
        }
        _ => {
            // For protocol and custom launchers: apply registry first, then launch protocol
            apply_launcher_registry(pref)?;
            launch_via_protocol(launch_args)?;
        }
    }

    Ok(None)
}

fn missing_roblox_version_files(dir: &Path) -> Vec<String> {
    let files = ["RobloxPlayerBeta.exe", "RobloxPlayerBeta.dll"];
    let directories = ["content", "PlatformContent", "ExtraContent"];
    files.into_iter().filter(|name| {
        !fs::metadata(dir.join(name)).is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0)
    }).chain(directories.into_iter().filter(|name| {
        !fs::read_dir(dir.join(name)).is_ok_and(|mut entries| matches!(entries.next(), Some(Ok(_))))
    })).map(str::to_string).collect()
}

fn reiya_player(version_hash: &str) -> Option<PathBuf> {
    let dir = version_dir(version_hash);
    missing_roblox_version_files(&dir).is_empty().then(|| dir.join("RobloxPlayerBeta.exe"))
}

const INSTALL_COMPLETE: &str = ".reiya-install-complete";

struct BootstrapperStaging(PathBuf);

impl BootstrapperStaging {
    fn create() -> Result<Self, String> {
        let path = bootstrapper_root().join(format!("install-{:016x}", rand::random::<u64>()));
        fs::create_dir(&path).map_err(|e| format!("Failed to create staging directory: {}", e))?;
        Ok(Self(path))
    }

    fn publish(&self, destination: &Path) -> Result<(), String> {
        let mut missing = missing_roblox_version_files(&self.0);
        if !self.0.join("AppSettings.xml").is_file() {
            missing.push("AppSettings.xml".to_string());
        }
        if !missing.is_empty() {
            return Err(format!("Roblox installation is incomplete: {}", missing.join(", ")));
        }

        fs::write(self.0.join(INSTALL_COMPLETE), b"1")
            .map_err(|e| format!("Failed to mark the staged build complete: {}", e))?;

        let previous = self.0.with_extension("previous");
        let replacing = destination.exists();
        if replacing {
            fs::rename(destination, &previous)
                .map_err(|e| format!("Failed to move incomplete installation aside: {}", e))?;
        }
        if let Err(error) = fs::rename(&self.0, destination) {
            if replacing {
                fs::rename(&previous, destination).map_err(|restore_error| {
                    format!("Failed to publish installation ({error}) or restore previous files from {} ({restore_error})", previous.display())
                })?;
            }
            return Err(format!("Failed to publish Roblox installation: {}", error));
        }
        if replacing {
            let _ = fs::remove_dir_all(previous);
        }
        Ok(())
    }
}

impl Drop for BootstrapperStaging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Compares a downloaded package with the checksum Roblox lists for it.
fn verify_package(name: &str, expected_md5: &str, bytes: &[u8]) -> Result<(), String> {
    if expected_md5.eq_ignore_ascii_case(&format!("{:x}", md5::compute(bytes))) {
        return Ok(());
    }
    Err(format!("The download of {name} was damaged. Try again."))
}

async fn install_roblox_for_launch(app: &AppHandle, win: &tauri::WebviewWindow, version_hash: &str, activate: bool) -> Result<(), String> {
    use futures_util::StreamExt;

    let version_path = version_dir(version_hash);
    let exe_path = version_path.join("RobloxPlayerBeta.exe");
    if version_path.join(INSTALL_COMPLETE).is_file() && missing_roblox_version_files(&version_path).is_empty() {
        if activate {
            write_installed_version(version_hash);
            write_pinned(false);
            let _ = bootstrapper_register_protocol_internal(&exe_path.to_string_lossy());
        }
        return Ok(());
    }

    let client = reqwest::Client::builder()
        .user_agent("RobloxBootstrapper")
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Failed to create reqwest client: {}", e))?;

    // Fetch package manifest
    let manifest_url = format!("{}/{}-rbxPkgManifest.txt", BOOTSTRAPPER_CDN, version_hash);
    let manifest_resp = client.get(&manifest_url).send().await.map_err(|e| format!("Failed to connect to manifest CDN: {}", e))?;
    if !manifest_resp.status().is_success() {
        return Err(format!("Manifest download HTTP error: {}", manifest_resp.status()));
    }
    let manifest_text = manifest_resp.text().await.map_err(|e| format!("Failed to read manifest body: {}", e))?;

    let lines: Vec<&str> = manifest_text.lines().collect();
    let mut packages: Vec<(String, String)> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].trim();
        if line.ends_with(".zip") || line.ends_with(".exe") || line.ends_with(".dll") {
            let md5_hash = if i + 1 < lines.len() { lines[i + 1].trim().to_string() } else { String::new() };
            packages.push((line.to_string(), md5_hash));
            i += 4;
        } else {
            i += 1;
        }
    }

    let zip_packages: Vec<&(String, String)> = packages.iter().filter(|(name, _)| name.ends_with(".zip")).collect();
    let total = zip_packages.len();
    if total == 0 {
        return Err("No packages found in manifest".into());
    }

    let staging = BootstrapperStaging::create()?;
    let install_dir = &staging.0;

    for (idx, (pkg_name, pkg_md5)) in zip_packages.iter().enumerate() {
        // Double check cancellation
        if app.get_webview_window(win.label()).is_none() {
            return Err("Launch cancelled by user".into());
        }

        let _ = win.emit_to(win.label(), "launch-progress", LaunchProgressPayload {
            status: format!("Downloading {}...", pkg_name),
            percent: ((idx as f32 / total as f32) * 100.0) as u32,
        });

        let pkg_url = format!("{}/{}-{}", BOOTSTRAPPER_CDN, version_hash, pkg_name);
        let pkg_resp = client.get(&pkg_url).send().await.map_err(|e| format!("Download connect error for package '{}': {}", pkg_name, e))?;
        if !pkg_resp.status().is_success() {
            return Err(format!("Could not download package '{}' (HTTP {})", pkg_name, pkg_resp.status()));
        }

        let total_bytes = pkg_resp.content_length().unwrap_or(0);
        let mut bytes_buf: Vec<u8> = Vec::new();
        let mut stream = pkg_resp.bytes_stream();
        let start_time = std::time::Instant::now();

        while let Some(chunk) = stream.next().await {
            // Check cancellation during download
            if app.get_webview_window(win.label()).is_none() {
                return Err("Launch cancelled by user".into());
            }

            let chunk = chunk.map_err(|e| format!("Error downloading stream chunk of package '{}': {}", pkg_name, e))?;
            bytes_buf.extend_from_slice(&chunk);

            let pct = if total_bytes > 0 {
                let pkg_pct = (bytes_buf.len() as f32 / total_bytes as f32) * 50.0;
                ((idx as f32 / total as f32) * 100.0 + (pkg_pct / total as f32)) as u32
            } else {
                ((idx as f32 / total as f32) * 100.0) as u32
            };

            let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
            let speed_kbps = ((bytes_buf.len() as f64 / elapsed) / 1024.0) as u64;

            let status_str = if speed_kbps > 0 {
                format!("Downloading {} ({:.1}MB / {:.1}MB) - {} KB/s", pkg_name, (bytes_buf.len() as f32 / 1024.0 / 1024.0), (total_bytes as f32 / 1024.0 / 1024.0), speed_kbps)
            } else {
                format!("Downloading {}...", pkg_name)
            };

            let _ = win.emit_to(win.label(), "launch-progress", LaunchProgressPayload {
                status: status_str,
                percent: pct.min(99),
            });
        }

        // Check cancellation before extraction
        if app.get_webview_window(win.label()).is_none() {
            return Err("Launch cancelled by user".into());
        }

        let _ = win.emit_to(win.label(), "launch-progress", LaunchProgressPayload {
            status: format!("Extracting {}...", pkg_name),
            percent: ((idx as f32 / total as f32) * 100.0 + (50.0 / total as f32)) as u32,
        });

        verify_package(pkg_name, pkg_md5, &bytes_buf)?;
        let cursor = std::io::Cursor::new(bytes_buf);
        let mut archive = zip::ZipArchive::new(cursor).map_err(|e| format!("Failed to read zip archive for '{}': {}", pkg_name, e))?;
        let target_dir = install_dir.join(pkg_destination_dir(pkg_name));
        fs::create_dir_all(&target_dir).map_err(|e| format!("Failed to create subfolder directory: {}", e))?;

        let total_files = archive.len();
        for i in 0..total_files {
            // Check cancellation during extraction
            if i % 10 == 0 && app.get_webview_window(win.label()).is_none() {
                return Err("Launch cancelled by user".into());
            }

            let mut file = archive.by_index(i).map_err(|e| format!("Failed to read index {} from archive of '{}': {}", i, pkg_name, e))?;
            let enclosed_path = match file.enclosed_name() {
                Some(p) => p.to_path_buf(),
                None => continue,
            };

            if enclosed_path.as_os_str().is_empty() || enclosed_path.to_string_lossy() == "/" {
                continue;
            }

            let out_path = target_dir.join(&enclosed_path);
            if file.name().ends_with('/') {
                fs::create_dir_all(&out_path).map_err(|e| format!("Failed to create subfolder: {}", e))?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| format!("Failed to create parent: {}", e))?;
                }
                let mut outf = fs::File::create(&out_path).map_err(|e| format!("Failed to create target file: {}", e))?;
                std::io::copy(&mut file, &mut outf).map_err(|e| format!("Extraction copy failed: {}", e))?;
            }

            // Report extraction progress periodically to minimize IPC overhead
            if i % 10 == 0 || i == total_files - 1 {
                let ext_pct = 50.0 + (i as f32 / total_files as f32) * 50.0;
                let pct = ((idx as f32 / total as f32) * 100.0 + (ext_pct / total as f32)) as u32;

                let _ = win.emit_to(win.label(), "launch-progress", LaunchProgressPayload {
                    status: format!("Extracting {}...", pkg_name),
                    percent: pct.min(99),
                });
            }
        }
    }

    // Download the Roblox launcher (RobloxPlayerInstaller.exe or RobloxPlayerLauncher.exe).
    // Required as parent process by Hyperion anti-cheat; not inside any zip package.
    let mut launcher_downloaded = false;
    for launcher_name in ROBLOX_LAUNCHER_NAMES {
        let launcher_dest = install_dir.join(launcher_name);
        if launcher_dest.exists() { launcher_downloaded = true; break; }
        let versioned_url = format!("{}/{}-{}", BOOTSTRAPPER_CDN, version_hash, launcher_name);
        if let Ok(resp) = client.get(&versioned_url).send().await {
            if resp.status().is_success() {
                if let Ok(bytes) = resp.bytes().await {
                    let _ = fs::write(&launcher_dest, &bytes);
                    eprintln!("[INFO bootstrapper] Downloaded {} ({} bytes)", launcher_name, bytes.len());
                    launcher_downloaded = true;
                    break;
                }
            } else {
                eprintln!("[WARN bootstrapper] {} returned {} on CDN", launcher_name, resp.status());
            }
        }
    }
    if !launcher_downloaded {
        eprintln!("[WARN bootstrapper] No launcher on CDN — will launch RobloxPlayerBeta.exe directly");
    }

    // Apply existing FastFlags
    let ff_path = bootstrapper_root().join("fastflags.json");
    if ff_path.exists() {
        if let Ok(ff_content) = fs::read_to_string(&ff_path) {
            let client_settings_dir = install_dir.join("ClientSettings");
            let _ = fs::create_dir_all(&client_settings_dir);
            let _ = fs::write(client_settings_dir.join("ClientAppSettings.json"), &ff_content);
        }
    }

    repair_bootstrapper_folders(install_dir)?;
    if app.get_webview_window(win.label()).is_none() {
        return Err("Launch cancelled by user".into());
    }
    staging.publish(&version_path)?;

    // Keep the protocol handler on the selected build while updates download.
    if activate {
        write_installed_version(version_hash);
        write_pinned(false);
        let _ = bootstrapper_register_protocol_internal(&exe_path.to_string_lossy());
    }

    Ok(())
}

fn emit_launch_error(win: &tauri::WebviewWindow, message: &str) {
    let _ = win.emit_to(win.label(), "launch-progress-error", LaunchProgressError {
        message: message.to_string(),
    });
}

async fn prepare_reiya_launch(
    app: &tauri::AppHandle,
    tracker_id: u64,
) -> Result<(tauri::WebviewWindow, PathBuf), String> {
    let label = format!("launch_progress_{}", tracker_id);
    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(PathBuf::from("index.html")))
        .title("Reiya Launcher")
        .inner_size(480.0, 320.0)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .focused(false)
        .center()
        .initialization_script("window.history.replaceState(null, '', '/launch-progress');")
        .build()
        .map_err(|e| format!("Failed to create launch progress window: {}", e))?;

    let ready = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let ready_flag = ready.clone();
    let listener = win.once("launch-progress-ready", move |_| {
        ready_flag.store(true, std::sync::atomic::Ordering::Relaxed);
    });
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(4);
    while !ready.load(std::sync::atomic::Ordering::Relaxed)
        && std::time::Instant::now() < deadline && app.get_webview_window(&label).is_some()
    {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    win.unlisten(listener);

    match prepare_reiya_executable(app, &win).await {
        Ok(exe) => Ok((win, exe)),
        Err(error) => {
            emit_launch_error(&win, &error);
            Err(error)
        }
    }
}

async fn prepare_reiya_executable(app: &AppHandle, win: &tauri::WebviewWindow) -> Result<PathBuf, String> {
    if app.get_webview_window(win.label()).is_none() {
        return Err("Launch cancelled by user".into());
    }
    let _ = win.emit_to(win.label(), "launch-progress", LaunchProgressPayload {
        status: "Checking Roblox installation...".into(),
        percent: 5,
    });

    // A pinned version (chosen explicitly via "Install & Overwrite" with a
    // hash, or "Use this version" from Installed Locally) is never silently
    // replaced by the update check, regardless of the auto-update toggle.
    let auto_update = read_auto_update() && !read_pinned();

    let status = if auto_update {
        bootstrapper_check_update(None).await.map_err(|e| format!("Update check failed: {}", e))?
    } else {
        let installed = read_installed_version();
        if installed.is_none() {
            let msg = "No Roblox version installed and auto-update is disabled. Install a version from the Bootstrapper page first.".to_string();
            return Err(msg);
        }
        let install_path = versions_dir().to_string_lossy().to_string();
        let exe_path = installed.as_deref().and_then(reiya_player)
            .map(|path| path.to_string_lossy().into_owned());
        BootstrapperStatus {
            needs_update: false,
            latest_version: installed.clone(),
            installed_version: installed,
            install_path,
            exe_path,
        }
    };

    // Check for updates independently. Serialize only installation and local preparation.
    let _install = BOOTSTRAPPER_INSTALL.lock().await;
    if app.get_webview_window(win.label()).is_none() {
        return Err("Launch cancelled by user".into());
    }

    if !auto_update && status.exe_path.is_none() {
        return Err("The selected Roblox build is incomplete. Reinstall it from the Bootstrapper page.".into());
    }

    let installed_ver = if status.needs_update || status.exe_path.is_none() {
        let latest = normalized_version_hash(&status.latest_version.ok_or("Could not resolve latest Roblox version")?)?;
        // Auto-update is on and the build isn't pinned (see `auto_update` above),
        // so switch to the new build once it's downloaded.
        let _ = win.emit_to(win.label(), "launch-progress", LaunchProgressPayload {
            status: format!("Update found — downloading {}...", &latest[..latest.len().min(24)]),
            percent: 10,
        });
        install_roblox_for_launch(app, win, &latest, true).await?;
        latest
    } else {
        status.installed_version.ok_or("Could not resolve installed Roblox version")?
    };

    if app.get_webview_window(win.label()).is_none() {
        return Err("Launch cancelled by user".into());
    }

    let exe = reiya_player(&installed_ver).ok_or("The selected Reiya Roblox build is incomplete.")?;
    repair_bootstrapper_folders(&version_dir(&installed_ver))?;

    apply_fastflags_to_exe(&exe);
    Ok(exe)
}

#[tauri::command]
fn get_launcher_preference() -> String {
    read_launcher_preference()
}

#[tauri::command]
fn set_launcher_preference(kind: String) -> Result<(), String> {
    // Write registry key first if supported
    let _ = apply_launcher_registry(&kind);
    update_settings(|settings| { settings.insert("PreferredLauncher".into(), kind.into()); })
}

#[derive(Serialize)]
pub struct LaunchDiagnostics {
    pub preferred_launcher: String,
    pub resolved_launcher: String,
    pub active_version: Option<String>,
    pub executable_path: Option<String>,
    pub executable_exists: bool,
    pub protocol_handler: Option<String>,
    pub official_available: bool,
    pub reiya_available: bool,
    pub recommendation: String,
}

#[tauri::command]
fn get_launch_diagnostics() -> LaunchDiagnostics {
    let preferred = read_launcher_preference();
    let active_version = read_installed_version();
    let reiya_exe = active_version.as_ref().map(|v| version_dir(v).join("RobloxPlayerBeta.exe"));
    let reiya_available = reiya_exe.as_ref().is_some_and(|p| p.exists());
    let official_exe = find_official_roblox_exe();
    let official_available = official_exe.as_ref().is_some_and(|p| p.exists());
    let resolved = if preferred == "auto" {
        if reiya_available { "reiya".to_string() } else { "official".to_string() }
    } else {
        preferred.clone()
    };
    let selected_exe = match resolved.as_str() {
        "reiya" => reiya_exe,
        "official" => official_exe,
        "bloxstrap" => std::env::var("LOCALAPPDATA").ok().map(|p| PathBuf::from(p).join("Bloxstrap").join("Bloxstrap.exe")),
        "fishstrap" => std::env::var("LOCALAPPDATA").ok().map(|p| PathBuf::from(p).join("Fishstrap").join("Fishstrap.exe")),
        _ => None,
    };
    let executable_exists = selected_exe.as_ref().map_or(resolved == "protocol", |p| p.exists());
    let recommendation = if resolved == "reiya" && official_available {
        "Official Roblox is available as a recovery launcher if Reiya authentication fails.".to_string()
    } else if !executable_exists && official_available {
        "The selected launcher is unavailable. Switch to Official Roblox.".to_string()
    } else if executable_exists {
        "Launcher path is ready.".to_string()
    } else {
        "Install or select an available Roblox launcher.".to_string()
    };
    LaunchDiagnostics {
        preferred_launcher: preferred,
        resolved_launcher: resolved,
        active_version,
        executable_path: selected_exe.map(|p| p.to_string_lossy().to_string()),
        executable_exists,
        protocol_handler: read_protocol_handler(),
        official_available,
        reiya_available,
        recommendation,
    }
}

#[tauri::command]
fn get_auto_update_preference() -> bool {
    read_auto_update()
}

#[tauri::command]
fn set_auto_update_preference(enabled: bool) -> Result<(), String> {
    update_settings(|settings| { settings.insert("AutoUpdateRoblox".into(), enabled.into()); })
}

#[tauri::command]
fn get_account_cookie(user_id: i64) -> Result<String, String> {
    let accounts = load_stored();
    let account = accounts
        .iter()
        .find(|a| a.user_id == user_id)
        .ok_or_else(|| "Account not found".to_string())?;
    let decrypted = decrypt_cookie(&account.encrypted_cookie)?;
    Ok(decrypted)
}

/// Copies the saved password straight to the clipboard from Rust, then clears the
/// clipboard after 30s if it still holds that value. The password is never returned
/// to the webview.
#[tauri::command]
fn copy_account_password(app: tauri::AppHandle, user_id: i64) -> Result<(), String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let accounts = load_stored();
    let stored = accounts
        .iter()
        .find(|a| a.user_id == user_id)
        .and_then(|a| a.password.clone())
        .filter(|p| !p.is_empty())
        .ok_or_else(|| "No password is saved for this account.".to_string())?;
    let plain = decrypt_password(&stored);
    app.clipboard().write_text(plain.clone()).map_err(|e| e.to_string())?;

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        if handle.clipboard().read_text().map(|t| t == plain).unwrap_or(false) {
            let _ = handle.clipboard().clear();
        }
    });
    Ok(())
}

#[tauri::command]
fn save_account_password(user_id: i64, password: String) -> Result<(), String> {
    if !password.is_empty() && !read_bool_setting("SavePasswords", true) {
        return Err("Saving passwords is switched off in Settings.".into());
    }
    edit_stored_account(user_id, |account| {
        account.password = if password.is_empty() { None } else { Some(encrypt_cookie(&password)) };
    })
}

/// Decrypts a stored password for display/use. Falls back to the raw stored
/// value if it predates encryption (plaintext passwords saved by older versions).
fn decrypt_password(stored: &str) -> String {
    decrypt_cookie(stored).unwrap_or_else(|_| stored.to_string())
}

#[tauri::command]
fn set_account_group(user_id: i64, group: Option<String>) -> Result<(), String> {
    let group = group.map(|g| g.trim().to_string()).filter(|g| !g.is_empty());
    edit_stored_account(user_id, |account| account.group = group)
}

#[tauri::command]
fn update_account_notes(user_id: i64, notes: String) -> Result<AccountDto, String> {
    edit_stored_account(user_id, |account| {
        account.notes = notes.trim().to_string();
        to_dto(account)
    })
}

#[tauri::command]
async fn check_account_health(user_id: i64) -> Result<AccountHealthResult, String> {
    let checked = load_stored().into_iter().find(|account| account.user_id == user_id)
        .ok_or("Account not found")?;
    let cookie = decrypt_cookie(&checked.encrypted_cookie)?;
    // Returns the updated account plus any transient check error (e.g. rate limit or offline)
    // without overwriting a saved valid status on transient failure.
    match check_login(Some(user_id), &cookie).await {
        LoginCheck::Valid { rotated } => {
            let changed = rotated.is_some() || checked.cookie_status != "Valid" || checked.status_reason.is_some();
            let (account, applied) = commit_cookie_validation(&checked, "Valid", None, rotated.as_deref())?;
            if applied && changed {
                sync_validated_account(&account, rotated.unwrap_or(cookie));
            }
            Ok(AccountHealthResult { account: to_dto(&account), check_error: None })
        }
        LoginCheck::Expired { detail } => {
            let (account, _) = commit_cookie_validation(&checked, "Expired", Some(detail), None)?;
            Ok(AccountHealthResult { account: to_dto(&account), check_error: None })
        }
        LoginCheck::Banned { detail } => {
            let (account, _) = commit_cookie_validation(&checked, "Banned", Some(detail), None)?;
            Ok(AccountHealthResult { account: to_dto(&account), check_error: None })
        }
        LoginCheck::Failed { detail } => Ok(AccountHealthResult {
            account: to_dto(&checked),
            check_error: Some(detail),
        }),
    }
}

// Credentials stored XOR-encoded with 0x5A so they don't appear as plaintext in the binary.
const _URL_XOR:       &[u8] = &[0x32,0x2E,0x2E,0x2A,0x29,0x60,0x75,0x75,0x32,0x37,0x28,0x23,0x2A,0x2D,0x2C,0x3D,0x23,0x3B,0x2A,0x23,0x2C,0x2A,0x37,0x3E,0x29,0x29,0x2E,0x2F,0x74,0x29,0x2F,0x2A,0x3B,0x38,0x3B,0x29,0x3F,0x74,0x39,0x35];
const _ANON_XOR:      &[u8] = &[0x29,0x38,0x05,0x2A,0x2F,0x38,0x36,0x33,0x29,0x32,0x3B,0x38,0x36,0x3F,0x05,0x3D,0x1F,0x77,0x00,0x20,0x39,0x62,0x33,0x10,0x0D,0x3D,0x22,0x1F,0x1F,0x1E,0x34,0x29,0x62,0x6A,0x34,0x6A,0x2D,0x05,0x23,0x1F,0x6A,0x1D,0x3F,0x1C,0x3C,0x29];


fn decode_cred(xored: &[u8]) -> String {
    xored.iter().map(|b| (b ^ 0x5A) as char).collect()
}

fn supabase_url()  -> String { decode_cred(_URL_XOR)      }
fn supabase_anon() -> String { decode_cred(_ANON_XOR)     }


// ── App rating (global, Supabase-backed) ──────────────────────────────────────

#[derive(serde::Serialize)]
struct RatingStats {
    average: f64,
    count: u64,
}

#[tauri::command]
async fn submit_rating(rating: u8) -> Result<(), String> {
    if !(1..=5).contains(&rating) {
        return Err("Invalid rating".to_string());
    }
    telemetry::post("submit-rating", Some(serde_json::json!({ "rating": rating }))).await
}

#[tauri::command]
async fn get_rating_stats() -> Result<RatingStats, String> {
    let client = http();

    let resp = client
        .get(format!("{}/functions/v1/rating-stats", supabase_url()))
        .header("apikey", supabase_anon())
        .send()
        .await
        .map_err(|_| "Could not reach the rating server.".to_string())?
        .error_for_status().map_err(|_| "Could not read ratings from the server.".to_string())?;

    let json: serde_json::Value = resp.json().await
        .map_err(|_| "Invalid response from the rating server.".to_string())?;

    let average = json.get("average").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let count = json.get("count").and_then(|v| v.as_u64()).unwrap_or(0);
    Ok(RatingStats { average, count })
}

// ── Live presence (global "online now" count) ─────────────────────────────────

#[tauri::command]
async fn send_heartbeat() -> Result<(), String> {
    // Only how many Roblox windows are open, for the total in the top bar. No names or games.
    let running = blocking(sessions::running_count).await?;
    telemetry::post("heartbeat", Some(serde_json::json!({ "running": running }))).await
}

#[derive(Serialize)]
struct LiveCount {
    online: u64,
    /// Roblox windows open across every running Reiya. None until the server reports it.
    running: Option<u64>,
}

#[tauri::command]
async fn get_live_count() -> Result<LiveCount, String> {
    let client = http();

    let resp = client
        .get(format!("{}/functions/v1/live-count", supabase_url()))
        .header("apikey", supabase_anon())
        .send()
        .await
        .map_err(|_| "Could not reach the presence server.".to_string())?
        .error_for_status().map_err(|_| "Could not read presence from the server.".to_string())?;

    let json: serde_json::Value = resp.json().await
        .map_err(|_| "Invalid response from the presence server.".to_string())?;

    Ok(LiveCount {
        online: json["count"].as_u64().unwrap_or(0),
        running: json["running"].as_u64(),
    })
}

#[tauri::command]
fn edit_account(
    user_id: i64,
    display_name: Option<String>,
    notes: String,
    tags: Vec<String>,
    default_place_id: String,
    default_game_name: String,
    launch_preset_name: String,
    default_private_server: String,
    launcher_preference: String,
    launch_delay_seconds: u32,
    safe_launch_enabled: Option<bool>,
    auto_rejoin_enabled: bool,
    launch_cooldown_seconds: i32,
) -> Result<AccountDto, String> {
    let name = display_name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    edit_stored_account(user_id, |account| {
        account.display_name = name.unwrap_or_else(|| account.username.clone());
        account.notes = notes;
        account.tags = tags;
        account.default_place_id = default_place_id.trim().to_string();
        account.default_game_name = default_game_name.trim().to_string();
        account.launch_preset_name = launch_preset_name.trim().to_string();
        account.default_private_server = default_private_server.trim().to_string();
        account.launcher_preference = launcher_preference.trim().to_lowercase();
        account.launch_delay_seconds = launch_delay_seconds.min(300);
        if let Some(safe) = safe_launch_enabled { account.safe_launch_enabled = safe; }
        account.auto_rejoin_enabled = auto_rejoin_enabled;
        account.launch_cooldown_seconds = launch_cooldown_seconds.clamp(-1, 86_400);
        to_dto(account)
    })
}

#[tauri::command]
fn bulk_apply_launch_preset(
    user_ids: Vec<i64>,
    launch_preset_name: String,
    default_place_id: String,
    default_game_name: String,
    default_private_server: String,
    launcher_preference: String,
    launch_delay_seconds: u32,
) -> Result<usize, String> {
    if user_ids.is_empty() { return Err("Select at least one account.".to_string()); }
    let clean_place = default_place_id.trim();
    if !clean_place.is_empty() && !clean_place.chars().all(|c| c.is_ascii_digit()) {
        return Err("Default place ID must be numeric.".to_string());
    }
    let clean_launcher = launcher_preference.trim().to_lowercase();
    if !clean_launcher.is_empty() && !matches!(clean_launcher.as_str(), "official" | "reiya" | "bloxstrap" | "fishstrap" | "protocol") {
        return Err("Unsupported launcher preference.".to_string());
    }
    let ids: std::collections::HashSet<i64> = user_ids.into_iter().collect();
    edit_accounts(|accounts| {
        let mut changed = 0usize;
        for account in accounts.iter_mut().filter(|a| ids.contains(&a.user_id)) {
            account.launch_preset_name = launch_preset_name.trim().chars().take(64).collect();
            account.default_place_id = clean_place.to_string();
            account.default_game_name = default_game_name.trim().chars().take(100).collect();
            account.default_private_server = default_private_server.trim().chars().take(500).collect();
            account.launcher_preference = clean_launcher.clone();
            account.launch_delay_seconds = launch_delay_seconds.min(300);
            changed += 1;
        }
        if changed == 0 { Err("No selected accounts were found.".into()) } else { Ok(changed) }
    })
}

#[derive(Serialize, Deserialize, Clone)]
pub struct RecentGameDto {
    #[serde(rename = "placeId")]
    pub place_id: String,
    pub name: String,
    pub creator: String,
    #[serde(rename = "iconUrl")]
    pub icon_url: String,
    #[serde(rename = "playedAt")]
    pub played_at: String,
    #[serde(alias = "PrivateServer", rename = "privateServer", default)]
    pub private_server: Option<String>,
}

#[tauri::command]
fn get_recent_games() -> Vec<RecentGameDto> {
    let mut list = Vec::new();
    if let Some(recents) = setting("RecentGames").as_ref().and_then(|v| v.as_array()) {
        for r in recents {
            let place_id = saved_place_id(r);
            let name = r["Name"].as_str().unwrap_or_default().to_string();
            let creator = r["Creator"].as_str().unwrap_or_default().to_string();
            let icon_url = r["IconUrl"].as_str().unwrap_or_default().to_string();
            let played_at = r["PlayedAt"].as_str().unwrap_or_default().to_string();
            let private_server = r["PrivateServer"].as_str().map(|s| s.to_string());
            if !place_id.is_empty() {
                list.push(RecentGameDto {
                    place_id,
                    name,
                    creator,
                    icon_url,
                    played_at,
                    private_server,
                });
            }
        }
    }
    list
}

#[tauri::command]
fn save_favorites(favorites: Vec<FavoriteGameDto>) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let games: Vec<_> = favorites.into_iter().map(|f| serde_json::json!({
        "PlaceId": f.place_id,
        "Name": f.name,
        "Creator": f.creator,
        "IconUrl": f.icon_url,
        "PlayedAt": now,
        "PrivateServer": f.private_server
    })).collect();
    update_settings(|settings| { settings.insert("FavoriteGames".into(), games.into()); })
}

async fn add_recent_game_internal(place_id_str: &str) -> Result<(), String> {
    let place_id_val = place_id_str.trim();
    if place_id_val.is_empty() {
        return Ok(());
    }
    let parsed_id = place_id_val.parse::<i64>().map_err(|e| e.to_string())?;

    let details = fetch_place_details(parsed_id).await.unwrap_or_else(|_| RobloxGameResultDto {
        name: format!("Place ID {}", place_id_val),
        place_id: parsed_id,
        universe_id: 0,
        creator_name: "Unknown".to_string(),
        icon_url: String::new(),
    });

    update_settings(|settings| {
        let played_at = Utc::now().to_rfc3339();
        let mut games = settings.get("RecentGames").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if let Some(game) = games.iter_mut().find(|g| saved_place_id(g) == place_id_val) {
            game["PlayedAt"] = serde_json::json!(played_at);
        } else {
            games.push(serde_json::json!({
                "PlaceId": place_id_val,
                "Name": details.name,
                "Creator": details.creator_name,
                "IconUrl": details.icon_url,
                "PlayedAt": played_at
            }));
        }
        games.sort_by(|a, b| b["PlayedAt"].as_str().unwrap_or("").cmp(a["PlayedAt"].as_str().unwrap_or("")));
        games.truncate(36);
        settings.insert("RecentGames".into(), games.into());
    })
}

#[derive(Serialize, Deserialize, Clone)]
pub struct FavoriteGameDto {
    #[serde(rename = "placeId")]
    pub place_id: String,
    pub name: String,
    pub creator: String,
    #[serde(rename = "iconUrl")]
    pub icon_url: String,
    #[serde(alias = "PrivateServer", rename = "privateServer", default)]
    pub private_server: Option<String>,
}

#[tauri::command]
fn get_favorites() -> Vec<FavoriteGameDto> {
    let mut list = Vec::new();
    if let Some(favs) = setting("FavoriteGames").as_ref().and_then(|v| v.as_array()) {
        for f in favs {
            let place_id = saved_place_id(f);
            let name = f["Name"].as_str().unwrap_or_default().to_string();
            let creator = f["Creator"].as_str().unwrap_or_default().to_string();
            let icon_url = f["IconUrl"].as_str().unwrap_or_default().to_string();
            let private_server = f["PrivateServer"].as_str().map(|s| s.to_string());
            if !place_id.is_empty() {
                list.push(FavoriteGameDto {
                    place_id,
                    name,
                    creator,
                    icon_url,
                    private_server,
                });
            }
        }
    }
    list
}

// ══════════════════════════════════════════════════════════════════════════════
// Custom Bootstrapper — Download, Install, FastFlags
// ══════════════════════════════════════════════════════════════════════════════

const BOOTSTRAPPER_CDN: &str = "https://setup.rbxcdn.com";
const VERSION_API: &str = "https://clientsettingscdn.roblox.com/v2/client-version/WindowsPlayer";

/// Returns the Reiya bootstrapper install root: %LOCALAPPDATA%\Reiya
fn bootstrapper_root() -> PathBuf {
    storage_paths::app_root("LOCALAPPDATA")
}
/// Returns the active versions folder.
fn versions_dir() -> PathBuf {
    let d = bootstrapper_root().join("Versions");
    let _ = fs::create_dir_all(&d);
    d
}

/// Returns the install path for a specific version hash.
fn version_dir(hash: &str) -> PathBuf {
    versions_dir().join(hash)
}

/// Persist which version hash is currently installed.
fn installed_version_path() -> PathBuf {
    bootstrapper_root().join("version.txt")
}

fn read_installed_version() -> Option<String> {
    fs::read_to_string(installed_version_path()).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn write_installed_version(hash: &str) {
    let _ = atomic_write(&installed_version_path(), hash);
}

/// Marks whether the currently installed version was explicitly chosen by the
/// user (via a pinned/custom install or switching to an already-downloaded
/// build) rather than just being "whatever latest was last time." Pinned
/// installs are never silently replaced by the auto-update-on-launch check.
fn pinned_version_path() -> PathBuf {
    bootstrapper_root().join("pinned.txt")
}

fn read_pinned() -> bool {
    fs::read_to_string(pinned_version_path()).map(|s| s.trim() == "1").unwrap_or(false)
}

fn write_pinned(pinned: bool) {
    let _ = atomic_write(&pinned_version_path(), if pinned { "1" } else { "0" });
}

#[derive(Serialize, Deserialize)]
pub struct BootstrapperStatus {
    pub installed_version: Option<String>,
    pub latest_version: Option<String>,
    pub install_path: String,
    pub needs_update: bool,
    pub exe_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct BootstrapperProgress {
    pub stage: String,
    pub package: String,
    pub package_index: usize,
    pub total_packages: usize,
    pub percent: u32,
    pub speed_kbps: u64,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct RobloxDeployVersion {
    pub version: String,
    pub date: String,
}

const DEPLOY_HISTORY_URL: &str = "https://setup.rbxcdn.com/DeployHistory.txt";

#[tauri::command]
async fn get_roblox_deploy_history() -> Result<Vec<RobloxDeployVersion>, String> {
    let client = http();
    let resp = client.get(DEPLOY_HISTORY_URL).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Deploy history fetch error: {}", resp.status()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;

    let mut entries: Vec<RobloxDeployVersion> = Vec::new();
    for line in text.lines() {
        // Example: "New WindowsPlayer Update: version-ce0bcd0fbd484804 at 8/12/2026 3:14:22 PM, file version: 0, 671, 0, 6710123"
        if !line.contains("WindowsPlayer") || !line.contains("version-") {
            continue;
        }
        let Some(v_start) = line.find("version-") else { continue };
        let rest = &line[v_start..];
        let version = rest.split(|c: char| c.is_whitespace() || c == ',').next().unwrap_or("").to_string();
        if version.is_empty() {
            continue;
        }
        let date = if let Some(at_idx) = line.find(" at ") {
            let after_at = &line[at_idx + 4..];
            after_at.split(", file version").next().unwrap_or("").trim().to_string()
        } else {
            String::new()
        };
        entries.push(RobloxDeployVersion { version, date });
    }

    entries.reverse(); // most recent first
    entries.truncate(40);
    Ok(entries)
}

#[derive(Serialize, Deserialize, Clone)]
pub struct InstalledRobloxVersion {
    pub version: String,
    pub label: String,
    pub installed_at: Option<String>,
    pub is_current: bool,
    pub size_bytes: u64,
}

fn version_labels_path() -> PathBuf { bootstrapper_root().join("version-labels.json") }

fn load_version_labels() -> std::collections::HashMap<String, String> {
    fs::read_to_string(version_labels_path()).ok()
        .and_then(|s| serde_json::from_str(clean_bom(&s)).ok())
        .unwrap_or_default()
}

fn directory_size(path: &std::path::Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else { return 0 };
    entries.flatten().map(|entry| {
        let p = entry.path();
        if p.is_dir() { directory_size(&p) } else { entry.metadata().map(|m| m.len()).unwrap_or(0) }
    }).sum()
}

fn normalized_version_hash(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    let hash = if trimmed.starts_with("version-") { trimmed.to_string() } else { format!("version-{}", trimmed) };
    let suffix = hash.trim_start_matches("version-");
    if suffix.is_empty() || !suffix.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Invalid Roblox version hash".to_string());
    }
    Ok(hash)
}

/// Lists Roblox builds already downloaded to disk under the Reiya Versions folder
/// (every past install leaves its folder behind rather than deleting it), so the
/// user can switch back to one they've already had installed without any network
/// fetch — distinct from the deploy-history list, which only offers builds Roblox
/// still publishes a hash for.
#[tauri::command]
fn list_installed_roblox_versions() -> Vec<InstalledRobloxVersion> {
    let current = read_installed_version();
    let mut out: Vec<InstalledRobloxVersion> = Vec::new();
    let labels = load_version_labels();
    let Ok(entries) = fs::read_dir(versions_dir()) else { return out };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() { continue; }
        if !missing_roblox_version_files(&path).is_empty() { continue; }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        let installed_at = entry.metadata().ok()
            .and_then(|m| m.modified().ok())
            .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339());
        out.push(InstalledRobloxVersion {
            version: name.to_string(),
            label: labels.get(name).cloned().unwrap_or_default(),
            installed_at,
            is_current: current.as_deref() == Some(name),
            size_bytes: directory_size(&path),
        });
    }
    out.sort_by(|a, b| b.installed_at.cmp(&a.installed_at));
    out
}

/// Switches the active pinned version to one already downloaded on disk — no
/// network fetch, just re-points version.txt and the protocol handler at it.
#[tauri::command]
async fn use_installed_roblox_version(version_hash: String) -> Result<(), String> {
    let _install = BOOTSTRAPPER_INSTALL.lock().await;
    let hash = normalized_version_hash(&version_hash)?;
    let dir = version_dir(&hash);
    if !missing_roblox_version_files(&dir).is_empty() {
        return Err(format!("Version {} is missing files. Install it again before switching to it.", hash));
    }
    let exe = dir.join("RobloxPlayerBeta.exe");
    write_installed_version(&hash);
    write_pinned(true);
    bootstrapper_register_protocol_internal(&exe.to_string_lossy())?;
    Ok(())
}



#[tauri::command]
fn set_installed_roblox_version_label(version_hash: String, label: String) -> Result<(), String> {
    let hash = normalized_version_hash(&version_hash)?;
    if !version_dir(&hash).join("RobloxPlayerBeta.exe").exists() {
        return Err(format!("Version {} is not installed locally.", hash));
    }
    let mut labels = load_version_labels();
    let clean = label.trim();
    if clean.is_empty() { labels.remove(&hash); } else { labels.insert(hash, clean.chars().take(48).collect()); }
    let json = serde_json::to_string_pretty(&labels).map_err(|e| e.to_string())?;
    atomic_write(&version_labels_path(), json).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_installed_roblox_version_folder(version_hash: String) -> Result<(), String> {
    let hash = normalized_version_hash(&version_hash)?;
    let dir = version_dir(&hash);
    if !dir.is_dir() { return Err(format!("Version {} is not installed locally.", hash)); }
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open version folder: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
async fn delete_installed_roblox_version(version_hash: String) -> Result<(), String> {
    let _install = BOOTSTRAPPER_INSTALL.lock().await;
    let hash = normalized_version_hash(&version_hash)?;
    if read_installed_version().as_deref() == Some(hash.as_str()) {
        return Err("Switch to another version before deleting the active build.".to_string());
    }
    let dir = version_dir(&hash);
    if !dir.is_dir() { return Err(format!("Version {} is not installed locally.", hash)); }
    fs::remove_dir_all(&dir).map_err(|e| format!("Failed to delete {}: {}", hash, e))?;
    let mut labels = load_version_labels();
    if labels.remove(&hash).is_some() {
        let json = serde_json::to_string_pretty(&labels).map_err(|e| e.to_string())?;
        atomic_write(&version_labels_path(), json).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct RobloxRepairReport {
    pub version: String,
    pub healthy: bool,
    pub actions: Vec<String>,
    pub missing: Vec<String>,
}

#[tauri::command]
async fn repair_installed_roblox_version(version_hash: Option<String>) -> Result<RobloxRepairReport, String> {
    let _install = BOOTSTRAPPER_INSTALL.lock().await;
    let hash = match version_hash {
        Some(v) if !v.trim().is_empty() => normalized_version_hash(&v)?,
        _ => read_installed_version().ok_or_else(|| "No active Reiya Roblox version is installed.".to_string())?,
    };
    let dir = version_dir(&hash);
    if !dir.is_dir() { return Err(format!("Version {} is not installed locally.", hash)); }

    let mut actions = Vec::new();
    repair_bootstrapper_folders(&dir)?;
    actions.push("Repaired Roblox folder structure".to_string());

    let exe = dir.join("RobloxPlayerBeta.exe");
    if exe.exists() {
        apply_fastflags_to_exe(&exe);
        actions.push("Re-applied FastFlags".to_string());
    }

    let missing = missing_roblox_version_files(&dir);
    if missing.is_empty() && read_installed_version().as_deref() == Some(hash.as_str()) {
        bootstrapper_register_protocol_internal(&exe.to_string_lossy())?;
        actions.push("Re-registered roblox-player protocol".to_string());
    }
    Ok(RobloxRepairReport { version: hash, healthy: missing.is_empty(), actions, missing })
}

fn bootstrapper_http() -> reqwest::Client {
    static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(|| {
        reqwest::Client::builder()
            .user_agent("RobloxBootstrapper")
            .connect_timeout(std::time::Duration::from_secs(10))
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("bootstrapper client")
    });
    CLIENT.clone()
}

#[tauri::command]
async fn bootstrapper_check_update(channel: Option<String>) -> Result<BootstrapperStatus, String> {
    let client = bootstrapper_http();
    let ch = channel.as_deref().unwrap_or("LIVE").trim();
    let url = if ch.is_empty() || ch.eq_ignore_ascii_case("LIVE") {
        VERSION_API.to_string()
    } else {
        format!("https://clientsettingscdn.roblox.com/v2/client-version/WindowsPlayer/channel/{}", ch)
    };
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Version API error: {}", resp.status()));
    }
    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let latest = json["clientVersionUpload"].as_str().unwrap_or("").to_string();
    let installed = read_installed_version();
    let install_path = versions_dir().to_string_lossy().to_string();
    let exe_path = installed.as_deref().and_then(reiya_player)
        .map(|path| path.to_string_lossy().into_owned());

    let needs_update = exe_path.is_none() || installed.as_deref() != Some(latest.as_str());
    Ok(BootstrapperStatus {
        installed_version: installed,
        latest_version: Some(latest),
        install_path,
        needs_update,
        exe_path,
    })
}

#[tauri::command]
async fn bootstrapper_get_status() -> BootstrapperStatus {
    let installed = read_installed_version();
    let install_path = versions_dir().to_string_lossy().to_string();
    let exe_path = installed.as_deref().and_then(reiya_player)
        .map(|path| path.to_string_lossy().into_owned());
    BootstrapperStatus {
        needs_update: exe_path.is_none(),
        latest_version: None,
        installed_version: installed,
        install_path,
        exe_path,
    }
}

fn pkg_destination_dir(pkg_name: &str) -> String {
    let name = pkg_name.to_lowercase();
    if name == "content-platform-dictionaries.zip" {
        "PlatformContent/pc/shared_compression_dictionaries".to_string()
    } else if name == "content-platform-fonts.zip" || name == "content-fonts.zip" {
        "PlatformContent/pc/fonts".to_string()
    } else if name == "content-terrain.zip" {
        "PlatformContent/pc/terrain".to_string()
    } else if name.starts_with("content-") {
        let suffix = name.trim_start_matches("content-").trim_end_matches(".zip");
        // Strip trailing digits (e.g. textures2 -> textures)
        let clean_suffix = suffix.trim_end_matches(|c: char| c.is_ascii_digit());
        format!("content/{}", clean_suffix)
    } else if name.starts_with("extracontent-") {
        let suffix = name.trim_start_matches("extracontent-").trim_end_matches(".zip");
        match suffix {
            "luapackages" => "ExtraContent/LuaPackages".to_string(),
            "translationtab" | "translations" => "ExtraContent/translationTab".to_string(),
            "models" => "ExtraContent/models".to_string(),
            _ => format!("ExtraContent/{}", suffix)
        }
    } else if name == "shaders.zip" {
        "shaders".to_string()
    } else if name == "ssl.zip" {
        "ssl".to_string()
    } else {
        "".to_string()
    }
}

fn copy_dir_all(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst.join(entry.file_name()))?;
        } else {
            fs::copy(entry.path(), dst.join(entry.file_name()))?;
        }
    }
    Ok(())
}

fn repair_bootstrapper_folders(version_dir: &std::path::Path) -> Result<(), String> {
    eprintln!("[INFO repair_bootstrapper_folders] Checking Reiya version directory structure: {:?}", version_dir);
    // 1. Write AppSettings.xml if missing
    let app_settings_path = version_dir.join("AppSettings.xml");
    if !app_settings_path.exists() {
        let app_settings_content = r#"<?xml version="1.0" encoding="UTF-8"?>
<Settings>
	<ContentFolder>content</ContentFolder>
	<BaseUrl>http://www.roblox.com</BaseUrl>
</Settings>
"#;
        if let Err(e) = fs::write(&app_settings_path, app_settings_content) {
            eprintln!("[WARNING repair_bootstrapper_folders] Failed to write AppSettings.xml: {}", e);
        } else {
            eprintln!("[INFO repair_bootstrapper_folders] Wrote missing AppSettings.xml");
        }
    }

    // 2. Ensure PlatformContent/pc directories exist
    let pc_dir = version_dir.join("PlatformContent").join("pc");
    let _ = fs::create_dir_all(&pc_dir);

    // 3. Move misplaced folders if they exist in content/
    let content_dir = version_dir.join("content");

    // Move content/platform-dictionaries -> PlatformContent/pc/shared_compression_dictionaries
    let src_dict = content_dir.join("platform-dictionaries");
    let dest_dict = pc_dir.join("shared_compression_dictionaries");
    if src_dict.exists() && !dest_dict.exists() {
        if let Err(e) = fs::rename(&src_dict, &dest_dict) {
            eprintln!("[WARNING repair_bootstrapper_folders] Failed to rename platform-dictionaries: {}", e);
        } else {
            eprintln!("[INFO repair_bootstrapper_folders] Moved platform-dictionaries to shared_compression_dictionaries");
        }
    }

    // Move content/platform-fonts -> PlatformContent/pc/fonts
    let src_pfonts = content_dir.join("platform-fonts");
    let dest_fonts = pc_dir.join("fonts");
    if src_pfonts.exists() && !dest_fonts.exists() {
        if let Err(e) = fs::rename(&src_pfonts, &dest_fonts) {
            eprintln!("[WARNING repair_bootstrapper_folders] Failed to rename platform-fonts: {}", e);
        } else {
            eprintln!("[INFO repair_bootstrapper_folders] Moved platform-fonts to fonts");
        }
    }

    // Move content/terrain -> PlatformContent/pc/terrain
    let src_terrain = content_dir.join("terrain");
    let dest_terrain = pc_dir.join("terrain");
    if src_terrain.exists() && !dest_terrain.exists() {
        if let Err(e) = fs::rename(&src_terrain, &dest_terrain) {
            eprintln!("[WARNING repair_bootstrapper_folders] Failed to rename terrain: {}", e);
        } else {
            eprintln!("[INFO repair_bootstrapper_folders] Moved terrain to pc/terrain");
        }
    }

    // 4. Copy missing folders from official Roblox directory if available
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let roblox_versions_dir = std::path::Path::new(&local).join("Roblox").join("Versions");
        if let Some(official_exe) = search_versions_dir(&roblox_versions_dir) {
            if let Some(official_version_dir) = official_exe.parent() {
                let official_pc_dir = official_version_dir.join("PlatformContent").join("pc");
                if official_pc_dir.exists() {
                    // Copy shared_compression_dictionaries if missing
                    let dest_dict = pc_dir.join("shared_compression_dictionaries");
                    if !dest_dict.exists() {
                        let src = official_pc_dir.join("shared_compression_dictionaries");
                        if src.exists() {
                            let _ = copy_dir_all(&src, &dest_dict);
                            eprintln!("[INFO repair_bootstrapper_folders] Copied shared_compression_dictionaries from official Roblox");
                        }
                    }
                    // Copy fonts if missing
                    let dest_fonts = pc_dir.join("fonts");
                    if !dest_fonts.exists() {
                        let src = official_pc_dir.join("fonts");
                        if src.exists() {
                            let _ = copy_dir_all(&src, &dest_fonts);
                            eprintln!("[INFO repair_bootstrapper_folders] Copied fonts from official Roblox");
                        }
                    }
                    // Copy terrain if missing
                    let dest_terrain = pc_dir.join("terrain");
                    if !dest_terrain.exists() {
                        let src = official_pc_dir.join("terrain");
                        if src.exists() {
                            let _ = copy_dir_all(&src, &dest_terrain);
                            eprintln!("[INFO repair_bootstrapper_folders] Copied terrain from official Roblox");
                        }
                    }
                }
            }
        }
    }

    Ok(())
}

#[tauri::command]
async fn bootstrapper_install(app: AppHandle, version_hash: Option<String>, channel: Option<String>, activate: Option<bool>) -> Result<(), String> {
    eprintln!("[INFO bootstrapper_install] Starting Reiya bootstrapper installation...");
    let _install = BOOTSTRAPPER_INSTALL.lock().await;
    let res = bootstrapper_install_impl(app.clone(), version_hash, channel, activate.unwrap_or(true)).await;
    if let Err(ref e) = res {
        eprintln!("[ERROR bootstrapper_install] Installation failed: {}", e);
        let _ = app.emit("bootstrapper-progress", BootstrapperProgress {
            stage: "Error".into(),
            package: String::new(),
            package_index: 0,
            total_packages: 0,
            percent: 0,
            speed_kbps: 0,
            done: true,
            error: Some(e.clone()),
        });
    } else {
        eprintln!("[INFO bootstrapper_install] Installation completed successfully.");
    }
    res
}

async fn bootstrapper_install_impl(app: AppHandle, pinned_version: Option<String>, channel: Option<String>, activate: bool) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("RobloxBootstrapper")
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Failed to create reqwest client: {}", e))?;

    let ch = channel.as_deref().unwrap_or("LIVE").trim();
    let version_api_url = if ch.is_empty() || ch.eq_ignore_ascii_case("LIVE") {
        VERSION_API.to_string()
    } else {
        format!("https://clientsettingscdn.roblox.com/v2/client-version/WindowsPlayer/channel/{}", ch)
    };

    // 1. Resolve version hash: use the pinned version if provided, else fetch latest for channel.
    let is_pinned = pinned_version.as_ref().is_some_and(|v| !v.trim().is_empty());
    let version_hash = if let Some(raw_v) = pinned_version.filter(|v| !v.trim().is_empty()) {
        let v = raw_v.trim();
        if v == "version-hidden" {
            return Err("This build's version hash isn't published by Roblox anymore, so it can't be installed. Pick a different version or use Latest.".into());
        }
        let normalized = normalized_version_hash(v)?;
        eprintln!("[INFO bootstrapper_install] Using pinned version hash: {}", normalized);
        normalized
    } else {
        eprintln!("[INFO bootstrapper_install] Fetching latest client version from: {}", version_api_url);
        let resp = client.get(&version_api_url).send().await.map_err(|e| format!("Failed to connect to version API: {}", e))?;
        let json: serde_json::Value = resp.json().await.map_err(|e| format!("Failed to parse version JSON: {}", e))?;
        let v = json["clientVersionUpload"].as_str().unwrap_or("").to_string();
        if v.is_empty() {
            return Err("Roblox API returned empty version hash".into());
        }
        eprintln!("[INFO bootstrapper_install] Latest version hash resolved: {}", v);
        normalized_version_hash(&v)?
    };

    // A complete cached build never needs to be overwritten. Activate it only
    // when the caller explicitly asks to switch versions.
    let version_path = version_dir(&version_hash);
    let exe_path = version_path.join("RobloxPlayerBeta.exe");
    if version_path.join(INSTALL_COMPLETE).is_file() && missing_roblox_version_files(&version_path).is_empty() {
        if activate {
            bootstrapper_register_protocol_internal(&exe_path.to_string_lossy())?;
            write_installed_version(&version_hash);
            write_pinned(is_pinned);
        }
        let _ = app.emit("bootstrapper-progress", BootstrapperProgress {
            stage: if activate { "Complete" } else { "Downloaded" }.into(),
            package: String::new(), package_index: 0, total_packages: 0,
            percent: 100, speed_kbps: 0, done: true, error: None,
        });
        return Ok(());
    }

    // 2. Fetch package manifest with channel fallback support
    let manifest_url = if ch.is_empty() || ch.eq_ignore_ascii_case("LIVE") {
        format!("{}/{}-rbxPkgManifest.txt", BOOTSTRAPPER_CDN, version_hash)
    } else {
        format!("{}/channel/{}/{}-rbxPkgManifest.txt", BOOTSTRAPPER_CDN, ch, version_hash)
    };
    eprintln!("[INFO bootstrapper_install] Downloading package manifest from: {}", manifest_url);
    let mut manifest_resp = client.get(&manifest_url).send().await.map_err(|e| format!("Failed to connect to manifest CDN: {}", e))?;
    if !manifest_resp.status().is_success() && !ch.is_empty() && !ch.eq_ignore_ascii_case("LIVE") {
        let fallback_url = format!("{}/{}-rbxPkgManifest.txt", BOOTSTRAPPER_CDN, version_hash);
        if let Ok(resp) = client.get(&fallback_url).send().await {
            if resp.status().is_success() {
                manifest_resp = resp;
            }
        }
    }
    if !manifest_resp.status().is_success() {
        return Err(format!("Manifest download HTTP error: {}", manifest_resp.status()));
    }
    let manifest_text = manifest_resp.text().await.map_err(|e| format!("Failed to read manifest body: {}", e))?;

    // Parse manifest — each entry is 4 lines: filename, md5, compressed_size, size
    let lines: Vec<&str> = manifest_text.lines().collect();
    let mut packages: Vec<(String, String)> = Vec::new(); // (filename, md5)
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].trim();
        if line.ends_with(".zip") || line.ends_with(".exe") || line.ends_with(".dll") {
            let md5_hash = if i + 1 < lines.len() { lines[i + 1].trim().to_string() } else { String::new() };
            packages.push((line.to_string(), md5_hash));
            i += 4;
        } else {
            i += 1;
        }
    }
    eprintln!("[INFO bootstrapper_install] Parsed manifest, found {} total packages.", packages.len());

    packages.retain(|(name, _)| name.ends_with(".zip"));
    if packages.is_empty() {
        return Err("No packages found in manifest".into());
    }
    let staging = BootstrapperStaging::create()?;
    let install_dir = &staging.0;
    let total = packages.len();

    for (idx, (pkg_name, pkg_md5)) in packages.iter().enumerate() {
        // Emit start
        let _ = app.emit("bootstrapper-progress", BootstrapperProgress {
            stage: "Downloading".into(),
            package: pkg_name.clone(),
            package_index: idx + 1,
            total_packages: total,
            percent: ((idx as f32 / total as f32) * 100.0) as u32,
            speed_kbps: 0,
            done: false,
            error: None,
        });

        let pkg_url = if ch.is_empty() || ch.eq_ignore_ascii_case("LIVE") {
            format!("{}/{}-{}", BOOTSTRAPPER_CDN, version_hash, pkg_name)
        } else {
            format!("{}/channel/{}/{}-{}", BOOTSTRAPPER_CDN, ch, version_hash, pkg_name)
        };
        let mut pkg_resp = client.get(&pkg_url).send().await.map_err(|e| format!("Download connect error for package '{}': {}", pkg_name, e))?;
        if !pkg_resp.status().is_success() && !ch.is_empty() && !ch.eq_ignore_ascii_case("LIVE") {
            let fallback_url = format!("{}/{}-{}", BOOTSTRAPPER_CDN, version_hash, pkg_name);
            if let Ok(resp) = client.get(&fallback_url).send().await {
                if resp.status().is_success() {
                    pkg_resp = resp;
                }
            }
        }
        if !pkg_resp.status().is_success() {
            return Err(format!("Could not download package '{}' (HTTP {})", pkg_name, pkg_resp.status()));
        }

        // Stream download to memory and report progress while large packages are
        // still arriving. Previously the UI only received an event before and
        // after RobloxApp.zip, which made a healthy download look stuck at 0%.
        let package_size = pkg_resp.content_length();
        let mut bytes_buf: Vec<u8> = Vec::new();
        let mut stream = pkg_resp.bytes_stream();
        let start_time = std::time::Instant::now();
        let mut last_progress_emit = start_time;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("Error downloading stream chunk of package '{}': {}", pkg_name, e))?;
            bytes_buf.extend_from_slice(&chunk);

            let now = std::time::Instant::now();
            let download_finished = package_size.is_some_and(|size| bytes_buf.len() as u64 >= size);
            if last_progress_emit.elapsed() >= std::time::Duration::from_millis(200) || download_finished {
                let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
                let speed_kbps = ((bytes_buf.len() as f64 / elapsed) / 1024.0) as u64;
                let package_fraction = package_size
                    .filter(|size| *size > 0)
                    .map(|size| (bytes_buf.len() as f64 / size as f64).clamp(0.0, 1.0))
                    .unwrap_or(0.0);
                let mut percent = (((idx as f64 + package_fraction) / total.max(1) as f64) * 100.0) as u32;
                if !bytes_buf.is_empty() {
                    percent = percent.max(1);
                }
                percent = percent.min(99);

                let _ = app.emit("bootstrapper-progress", BootstrapperProgress {
                    stage: "Downloading".into(),
                    package: pkg_name.clone(),
                    package_index: idx + 1,
                    total_packages: total,
                    percent,
                    speed_kbps,
                    done: false,
                    error: None,
                });
                last_progress_emit = now;
            }
        }
        let elapsed = start_time.elapsed().as_secs_f64().max(0.001);
        let speed_kbps = ((bytes_buf.len() as f64 / elapsed) / 1024.0) as u64;

        // Extract zip into install_dir + mapped subdirectory
        let _ = app.emit("bootstrapper-progress", BootstrapperProgress {
            stage: "Extracting".into(),
            package: pkg_name.clone(),
            package_index: idx + 1,
            total_packages: total,
            percent: ((((idx + 1) as f64 / total.max(1) as f64) * 100.0) as u32).min(99),
            speed_kbps,
            done: false,
            error: None,
        });

        verify_package(pkg_name, pkg_md5, &bytes_buf)?;
        let cursor = std::io::Cursor::new(bytes_buf);
        let mut archive = zip::ZipArchive::new(cursor).map_err(|e| format!("Failed to read zip archive for '{}': {}", pkg_name, e))?;
        let target_dir = install_dir.join(pkg_destination_dir(pkg_name));
        fs::create_dir_all(&target_dir).map_err(|e| format!("Failed to create subfolder directory: {}", e))?;

        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| format!("Failed to read index {} from archive of '{}': {}", i, pkg_name, e))?;

            let enclosed_path = match file.enclosed_name() {
                Some(p) => p.to_path_buf(),
                None => {
                    eprintln!("[WARNING bootstrapper_install] Skipping unsafe zip entry: {}", file.name());
                    continue;
                }
            };

            if enclosed_path.as_os_str().is_empty() || enclosed_path.to_string_lossy() == "/" {
                continue;
            }

            let out_path = target_dir.join(&enclosed_path);
            if file.name().ends_with('/') {
                fs::create_dir_all(&out_path).map_err(|e| format!("Failed to create subfolder during extraction '{:?}': {}", out_path, e))?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| format!("Failed to create parent folder structure '{:?}': {}", parent, e))?;
                }
                let mut outf = fs::File::create(&out_path).map_err(|e| format!("Failed to create target file '{:?}': {}", out_path, e))?;
                std::io::copy(&mut file, &mut outf).map_err(|e| format!("Extraction copy failed for '{:?}': {}", out_path, e))?;
            }
        }
    }

    // Download the Roblox launcher (RobloxPlayerInstaller.exe or RobloxPlayerLauncher.exe).
    // Required as parent process by Hyperion anti-cheat; not inside any zip package.
    {
        let mut launcher_downloaded = false;
        for launcher_name in ROBLOX_LAUNCHER_NAMES {
            let launcher_dest = install_dir.join(launcher_name);
            if launcher_dest.exists() { launcher_downloaded = true; break; }
            let versioned_url = if ch.is_empty() || ch.eq_ignore_ascii_case("LIVE") {
                format!("{}/{}-{}", BOOTSTRAPPER_CDN, version_hash, launcher_name)
            } else {
                format!("{}/channel/{}/{}-{}", BOOTSTRAPPER_CDN, ch, version_hash, launcher_name)
            };
            let mut launcher_resp = client.get(&versioned_url).send().await;
            if let Ok(ref resp) = launcher_resp {
                if !resp.status().is_success() && !ch.is_empty() && !ch.eq_ignore_ascii_case("LIVE") {
                    let fallback_url = format!("{}/{}-{}", BOOTSTRAPPER_CDN, version_hash, launcher_name);
                    if let Ok(resp2) = client.get(&fallback_url).send().await {
                        if resp2.status().is_success() {
                            launcher_resp = Ok(resp2);
                        }
                    }
                }
            }
            if let Ok(resp) = launcher_resp {
                if resp.status().is_success() {
                    if let Ok(bytes) = resp.bytes().await {
                        let _ = fs::write(&launcher_dest, &bytes);
                        eprintln!("[INFO bootstrapper_install] Downloaded {} ({} bytes)", launcher_name, bytes.len());
                        launcher_downloaded = true;
                        break;
                    }
                } else {
                    eprintln!("[WARN bootstrapper_install] {} returned {} on CDN", launcher_name, resp.status());
                }
            }
        }
        if !launcher_downloaded {
            eprintln!("[WARN bootstrapper_install] No launcher on CDN — will launch RobloxPlayerBeta.exe directly");
        }
    }

    // Apply any existing FastFlags
    let ff_path = bootstrapper_root().join("fastflags.json");
    if ff_path.exists() {
        if let Ok(ff_content) = fs::read_to_string(&ff_path) {
            let client_settings_dir = install_dir.join("ClientSettings");
            fs::create_dir_all(&client_settings_dir).map_err(|e| format!("Failed to create ClientSettings directory: {}", e))?;
            fs::write(client_settings_dir.join("ClientAppSettings.json"), &ff_content).map_err(|e| format!("Failed to write ClientAppSettings: {}", e))?;
            eprintln!("[INFO bootstrapper_install] Applied FastFlags.");
        }
    }

    repair_bootstrapper_folders(install_dir)?;
    staging.publish(&version_path)?;

    if activate {
        bootstrapper_register_protocol_internal(&exe_path.to_string_lossy())?;
        write_installed_version(&version_hash);
        write_pinned(is_pinned);
    }

    let _ = app.emit("bootstrapper-progress", BootstrapperProgress {
        stage: if activate { "Complete" } else { "Downloaded" }.into(),
        package: String::new(),
        package_index: total,
        total_packages: total,
        percent: 100,
        speed_kbps: 0,
        done: true,
        error: None,
    });

    Ok(())
}

#[cfg(windows)]
fn bootstrapper_register_protocol_internal(exe_path: &str) -> Result<(), String> {
    use winreg::{
        enums::HKEY_CURRENT_USER,
        RegKey,
    };
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (proto_key, _) = hkcu
        .create_subkey(r"Software\Classes\roblox-player")
        .map_err(|e| e.to_string())?;
    proto_key.set_value("", &"URL:Roblox Protocol").map_err(|e| e.to_string())?;
    proto_key.set_value("URL Protocol", &"").map_err(|e| e.to_string())?;

    let (cmd_key, _) = hkcu
        .create_subkey(r"Software\Classes\roblox-player\shell\open\command")
        .map_err(|e| e.to_string())?;
    let cmd_val = format!("\"{}\" \"%1\"", exe_path);
    cmd_key.set_value("", &cmd_val).map_err(|e| e.to_string())?;

    drop(cmd_key);
    drop(proto_key);

    // Also handle roblox: (without -player)
    let (roblox_key, _) = hkcu
        .create_subkey(r"Software\Classes\roblox")
        .map_err(|e| e.to_string())?;
    roblox_key.set_value("", &"URL:Roblox Protocol").map_err(|e| e.to_string())?;
    roblox_key.set_value("URL Protocol", &"").map_err(|e| e.to_string())?;
    let (roblox_cmd_key, _) = hkcu
        .create_subkey(r"Software\Classes\roblox\shell\open\command")
        .map_err(|e| e.to_string())?;
    roblox_cmd_key.set_value("", &cmd_val).map_err(|e| e.to_string())?;

    Ok(())
}

#[cfg(not(windows))]
fn bootstrapper_register_protocol_internal(_exe_path: &str) -> Result<(), String> {
    Err("Protocol registration is only supported on Windows".into())
}

#[tauri::command]
fn bootstrapper_register_protocol() -> Result<(), String> {
    let installed = read_installed_version().ok_or("No version installed yet")?;
    let exe = version_dir(&installed).join("RobloxPlayerBeta.exe");
    if !exe.exists() {
        return Err("RobloxPlayerBeta.exe not found in installed version directory".into());
    }
    bootstrapper_register_protocol_internal(&exe.to_string_lossy())
}

// ── FastFlags ──────────────────────────────────────────────────────────────────

fn fastflags_path() -> PathBuf {
    bootstrapper_root().join("fastflags.json")
}

/// Write the saved fastflags.json into the ClientSettings folder next to the
/// given Roblox exe. Called before every launch regardless of which launcher
/// is used so flags always take effect.
/// If flags are empty or missing, the ClientAppSettings.json is deleted so
/// Roblox reverts to its own defaults instead of keeping stale overrides.
fn apply_fastflags_to_exe(exe: &Path) {
    static FASTFLAGS_IO: Mutex<()> = Mutex::new(());
    let _io = FASTFLAGS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let Some(dir) = exe.parent() else { return };
    let target_file = dir.join("ClientSettings").join("ClientAppSettings.json");

    let ff_path = fastflags_path();
    let content = if ff_path.exists() {
        match fs::read_to_string(&ff_path) {
            Ok(s) => s,
            Err(_) => return,
        }
    } else {
        String::new()
    };

    let content = performance::merged_flags(content);

    // Treat missing file or empty object as "no flags" — remove the override.
    let is_empty = content.is_empty()
        || serde_json::from_str::<serde_json::Value>(&content)
            .map(|v| v.as_object().is_none_or(|o| o.is_empty()))
            .unwrap_or(false);

    if is_empty {
        if target_file.exists() {
            if let Err(e) = fs::remove_file(&target_file) {
                eprintln!("[WARN FastFlags] Failed to remove {:?}: {}", target_file, e);
            } else {
                println!("[FastFlags] Cleared ClientAppSettings.json at {:?}", target_file);
            }
        }
    } else {
        let cs_dir = dir.join("ClientSettings");
        if let Err(e) = fs::create_dir_all(&cs_dir) {
            eprintln!("[WARN FastFlags] Failed to create ClientSettings directory {:?}: {}", cs_dir, e);
        }
        if let Err(e) = fs::write(&target_file, &content) {
            eprintln!("[WARN FastFlags] Failed to write ClientAppSettings.json to {:?}: {}", target_file, e);
        } else {
            println!("[FastFlags] Applied FastFlags to {:?}", target_file);
        }
    }
}

/// Push the current fastflags.json state to every known Roblox installation.
/// Called both on save and before each launch so all launchers stay in sync.
fn sync_fastflags_to_all_launchers() {
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();

    // Reiya bootstrapper
    if let Some(ver) = read_installed_version() {
        apply_fastflags_to_exe(&version_dir(&ver).join("RobloxPlayerBeta.exe"));
    }

    // Official Roblox
    if let Some(exe) = find_official_roblox_exe() {
        apply_fastflags_to_exe(&exe);
    }

    // Bloxstrap
    if let Some(exe) = search_versions_dir(&PathBuf::from(&local).join("Bloxstrap").join("Versions")) {
        apply_fastflags_to_exe(&exe);
    }

    // Fishstrap / Fishtrap (both spellings)
    for dir_name in &["Fishstrap", "Fishtrap"] {
        if let Some(exe) = search_versions_dir(&PathBuf::from(&local).join(dir_name).join("Versions")) {
            apply_fastflags_to_exe(&exe);
        }
    }
}

/// Find the active official Roblox exe (not Reiya's install).
fn find_official_roblox_exe() -> Option<PathBuf> {
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let candidates = [
        PathBuf::from(&local).join("Roblox").join("Versions"),
        PathBuf::from("C:\\Program Files (x86)\\Roblox\\Versions"),
        PathBuf::from("C:\\Program Files\\Roblox\\Versions"),
    ];
    candidates.iter().find_map(search_versions_dir)
}

#[tauri::command]
fn get_fastflags() -> serde_json::Value {
    let path = fastflags_path();
    if !path.exists() {
        return serde_json::json!({});
    }
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::json!({}))
}

#[tauri::command]
fn save_fastflags(flags: serde_json::Value) -> Result<(), String> {
    // Persist the master copy.
    let s = serde_json::to_string_pretty(&flags).map_err(|e| e.to_string())?;
    atomic_write(&fastflags_path(), &s).map_err(|e| e.to_string())?;

    // Push the change (or the absence of flags) to every known Roblox install
    // immediately so the user doesn't need to relaunch through Reiya for it
    // to take effect.
    sync_fastflags_to_all_launchers();

    Ok(())
}

// ── Discord Rich Presence IPC ──────────────────────────────────────────────────

#[cfg(windows)]
fn discord_ipc_send(pipe: &mut std::fs::File, opcode: u32, payload: &str) -> bool {
    use std::io::Write;
    let bytes = payload.as_bytes();
    let mut buf = Vec::with_capacity(8 + bytes.len());
    buf.extend_from_slice(&opcode.to_le_bytes());
    buf.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    buf.extend_from_slice(bytes);
    pipe.write_all(&buf).is_ok()
}

#[cfg(windows)]
fn discord_ipc_read(pipe: &mut std::fs::File, timeout_ms: u64) -> Option<String> {
    use std::io::Read;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::Pipes::PeekNamedPipe;

    let handle = pipe.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE;
    let start = std::time::Instant::now();

    loop {
        if start.elapsed().as_millis() as u64 >= timeout_ms { return None; }
        let mut avail: u32 = 0;
        unsafe { PeekNamedPipe(handle, std::ptr::null_mut(), 0, std::ptr::null_mut(), &mut avail, std::ptr::null_mut()); }
        if avail >= 8 { break; }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }

    let mut hdr = [0u8; 8];
    pipe.read_exact(&mut hdr).ok()?;
    let data_len = u32::from_le_bytes(hdr[4..8].try_into().ok()?) as usize;
    if data_len == 0 { return Some(String::new()); }
    if data_len > 65536 { return None; }

    let handle = pipe.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE;
    let start2 = std::time::Instant::now();
    loop {
        if start2.elapsed().as_millis() as u64 >= timeout_ms { return None; }
        let mut avail: u32 = 0;
        unsafe { PeekNamedPipe(handle, std::ptr::null_mut(), 0, std::ptr::null_mut(), &mut avail, std::ptr::null_mut()); }
        if avail >= data_len as u32 { break; }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }

    let mut data = vec![0u8; data_len];
    pipe.read_exact(&mut data).ok()?;
    Some(String::from_utf8_lossy(&data).into_owned())
}

const DISCORD_CLIENT_ID: &str = "1506749742929940550";

#[cfg(windows)]
fn discord_rpc_worker(stop_flag: Arc<std::sync::atomic::AtomicBool>, page: Arc<Mutex<String>>) {
    use std::fs::OpenOptions;
    use std::sync::atomic::Ordering;

    let pid = std::process::id();
    let start_ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let make_activity = |details: &str| serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": pid,
            "activity": {
                "details": details,
                "state": "Reiya Account Manager",
                "timestamps": { "start": start_ts },
                "assets": {
                    "large_image": "reiya_logo",
                    "large_text": "Reiya Account Manager"
                }
            }
        },
        "nonce": "reiya_rpc"
    }).to_string();

    'outer: loop {
        if stop_flag.load(Ordering::Relaxed) { return; }

        let mut pipe = None;
        for i in 0..10i32 {
            if stop_flag.load(Ordering::Relaxed) { return; }
            let path = format!(r"\\.\pipe\discord-ipc-{}", i);
            if let Ok(f) = OpenOptions::new().read(true).write(true).open(&path) {
                pipe = Some(f);
                break;
            }
        }
        let mut pipe = match pipe {
            Some(p) => p,
            None => {
                for _ in 0..100 {
                    if stop_flag.load(Ordering::Relaxed) { return; }
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
                continue 'outer;
            }
        };

        let handshake = serde_json::json!({"v": 1, "client_id": DISCORD_CLIENT_ID}).to_string();
        if !discord_ipc_send(&mut pipe, 0, &handshake) { continue 'outer; }
        if discord_ipc_read(&mut pipe, 5000).is_none() { continue 'outer; }

        let mut last_page = page.lock().unwrap().clone();
        let activity = make_activity(&last_page);
        if !discord_ipc_send(&mut pipe, 1, &activity) { continue 'outer; }
        let _ = discord_ipc_read(&mut pipe, 3000);

        let mut ticks_since_heartbeat = 0u32;
        loop {
            if stop_flag.load(Ordering::Relaxed) { return; }
            std::thread::sleep(std::time::Duration::from_millis(500));
            ticks_since_heartbeat += 1;

            let current = page.lock().unwrap().clone();
            let page_changed = current != last_page;
            let heartbeat_due = ticks_since_heartbeat >= 30; // 30 * 500ms = 15s

            if page_changed || heartbeat_due {
                let activity = make_activity(&current);
                if !discord_ipc_send(&mut pipe, 1, &activity) {
                    continue 'outer;
                }
                let _ = discord_ipc_read(&mut pipe, 2000);
                last_page = current;
                ticks_since_heartbeat = 0;
            }
        }
    }
}

#[tauri::command]
fn start_discord_rpc(rpc: tauri::State<DiscordRpcHolder>, page_state: tauri::State<DiscordRpcPage>) {
    let mut guard = rpc.0.lock().unwrap();
    if let Some(runner) = guard.take() { runner.stop(); }
    #[cfg(windows)]
    {
        let stop_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = stop_flag.clone();
        let page = page_state.0.clone();
        std::thread::spawn(move || discord_rpc_worker(flag, page));
        *guard = Some(DiscordRpcRunner { stop_flag });
    }
}

#[tauri::command]
fn stop_discord_rpc(rpc: tauri::State<DiscordRpcHolder>) {
    let mut guard = rpc.0.lock().unwrap();
    if let Some(runner) = guard.take() { runner.stop(); }
}

#[tauri::command]
fn update_discord_rpc(page: String, page_state: tauri::State<DiscordRpcPage>) {
    let mut current = page_state.0.lock().unwrap();
    // Don't let navigation updates override an active game session
    let is_playing = current.starts_with("Playing ") || current.starts_with("Launching ");
    let is_nav_update = !page.starts_with("Playing ") && !page.starts_with("Launching ");
    if is_playing && is_nav_update {
        return;
    }
    *current = page;
}

#[tauri::command]
fn clear_game_rpc(page_state: tauri::State<DiscordRpcPage>) {
    *page_state.0.lock().unwrap() = "On Home".to_string();
}

#[derive(Serialize, Deserialize, Clone)]
pub struct FastFlagPreset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub flags: serde_json::Value,
}

/// Roblox ignores every local FastFlag outside its allowlist (announced 29 Sep 2025),
/// so presets only use allowlisted ones. No frame-rate flag is allowed; the FPS cap
/// lives on the Performance page.
/// https://devforum.roblox.com/t/allowlist-for-local-client-configuration-via-fast-flags/3966569
#[tauri::command]
fn get_fastflag_presets() -> Vec<FastFlagPreset> {
    let preset = |id: &str, category: &str, name: &str, description: &str, flags: serde_json::Value| FastFlagPreset {
        id: id.into(),
        category: category.into(),
        name: name.into(),
        description: description.into(),
        flags,
    };
    vec![
        // ── Low: smoothest gameplay ───────────────────────────────────────────
        preset("low_smooth", "Low", "Smooth FPS",
            "Start here if the game lags. Lowest quality and textures, no edge smoothing, no grass, simpler distant shapes.",
            serde_json::json!({
                "DFIntDebugFRMQualityLevelOverride": 1,
                "FIntDebugForceMSAASamples": 1,
                "DFFlagTextureQualityOverrideEnabled": true,
                "DFIntTextureQualityOverride": 0,
                "FIntFRMMinGrassDistance": 0,
                "FIntFRMMaxGrassDistance": 0,
                "DFIntCSGLevelOfDetailSwitchingDistance": 0,
                "DFIntCSGLevelOfDetailSwitchingDistanceL12": 0,
                "DFIntCSGLevelOfDetailSwitchingDistanceL23": 0,
                "DFIntCSGLevelOfDetailSwitchingDistanceL34": 0
            })),
        preset("low_potato", "Low", "Potato Add-on",
            "Extra boost for very weak PCs: plain gray sky and lighting that stops updating. The game will look odd.",
            serde_json::json!({
                "FFlagDebugSkyGray": true,
                "DFFlagDebugPauseVoxelizer": true
            })),
        // ── Medium: balanced ──────────────────────────────────────────────────
        preset("medium_balanced", "Medium", "Balanced",
            "Good looks with steady FPS: mid quality, medium textures, light edge smoothing.",
            serde_json::json!({
                "DFIntDebugFRMQualityLevelOverride": 10,
                "FIntDebugForceMSAASamples": 2,
                "DFFlagTextureQualityOverrideEnabled": true,
                "DFIntTextureQualityOverride": 2
            })),
        // ── High: best visuals ────────────────────────────────────────────────
        preset("high_quality", "High", "Best Visuals",
            "For strong PCs: top quality, full textures and 4x edge smoothing.",
            serde_json::json!({
                "DFIntDebugFRMQualityLevelOverride": 21,
                "FIntDebugForceMSAASamples": 4,
                "DFFlagTextureQualityOverrideEnabled": true,
                "DFIntTextureQualityOverride": 3
            })),
        // ── Renderer: pick at most one ────────────────────────────────────────
        preset("d3d11", "Renderer", "DirectX 11",
            "The safe choice if the game glitches or crashes.",
            serde_json::json!({ "FFlagDebugGraphicsPreferD3D11": true })),
        preset("vulkan", "Renderer", "Vulkan",
            "Can run smoother on some PCs. Remove it if the game misbehaves.",
            serde_json::json!({ "FFlagDebugGraphicsPreferVulkan": true })),
        preset("opengl", "Renderer", "OpenGL",
            "Fallback for old graphics cards.",
            serde_json::json!({ "FFlagDebugGraphicsPreferOpenGL": true })),
    ]
}

// ── Roblox Install Detection ──────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone)]
pub struct RobloxInstall {
    pub name: String,           // e.g. "Roblox (Official)", "Bloxstrap", "Fishstrap", "Reiya"
    pub kind: String,           // "official" | "bloxstrap" | "fishstrap" | "reiya"
    pub exe_path: Option<String>,
    pub version: Option<String>,
    pub install_dir: String,
    pub found: bool,
    pub is_protocol_handler: bool, // Is this what roblox-player:// opens?
}

#[derive(Serialize, Deserialize)]
pub struct DetectedInstalls {
    pub installs: Vec<RobloxInstall>,
    pub protocol_handler_path: Option<String>, // Raw registry value
}

#[tauri::command]
fn detect_roblox_installs() -> DetectedInstalls {
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let local = PathBuf::from(&local);

    // Read current roblox-player:// registry value
    let protocol_handler_path = read_protocol_handler();

    let mut installs: Vec<RobloxInstall> = Vec::new();

    // 1. Official Roblox — check LOCALAPPDATA and Program Files locations
    {
        let dirs = [
            local.join("Roblox"),
            PathBuf::from("C:\\Program Files (x86)\\Roblox"),
            PathBuf::from("C:\\Program Files\\Roblox"),
        ];
        let exe = dirs.iter().find_map(|d| find_exe_in_versions(d));
        let version = exe.as_ref().and_then(|p| version_from_path(p));
        let is_handler = exe.as_ref().is_some_and(|p| path_matches_handler(p, &protocol_handler_path));
        let install_dir = exe.as_ref()
            .and_then(|p| p.parent()?.parent()?.parent().map(|d| d.to_path_buf()))
            .unwrap_or_else(|| local.join("Roblox"));
        installs.push(RobloxInstall {
            name: "Roblox (Official)".into(),
            kind: "official".into(),
            found: exe.is_some(),
            exe_path: exe.map(|p| p.to_string_lossy().to_string()),
            version,
            install_dir: install_dir.to_string_lossy().to_string(),
            is_protocol_handler: is_handler,
        });
    }

    // 2. Bloxstrap
    {
        let dir = local.join("Bloxstrap");
        // Bloxstrap launcher exe sits directly in the install dir
        let launcher = dir.join("Bloxstrap.exe");
        let exe_in_versions = find_exe_in_versions(&dir);
        let found = launcher.exists() || exe_in_versions.is_some();
        let exe_path = if launcher.exists() { Some(launcher.clone()) } else { exe_in_versions.clone() };
        let is_handler = exe_path.as_ref().is_some_and(|p| path_matches_handler(p, &protocol_handler_path))
            || protocol_handler_path.as_deref().is_some_and(|h| h.to_lowercase().contains("bloxstrap"));
        let version = exe_in_versions.as_ref().and_then(|p| version_from_path(p));
        installs.push(RobloxInstall {
            name: "Bloxstrap".into(),
            kind: "bloxstrap".into(),
            found,
            exe_path: exe_path.map(|p| p.to_string_lossy().to_string()),
            version,
            install_dir: dir.to_string_lossy().to_string(),
            is_protocol_handler: is_handler,
        });
    }

    // 3. Fishstrap / Fishtrap (check both spellings)
    {
        let dir1 = local.join("Fishstrap");
        let dir2 = local.join("Fishtrap");
        let dir = if dir1.exists() { dir1.clone() } else { dir2.clone() };
        let launcher1 = dir1.join("Fishstrap.exe");
        let launcher2 = dir2.join("Fishtrap.exe");
        let launcher3 = dir1.join("Fishtrap.exe");
        let launcher4 = dir2.join("Fishstrap.exe");
        let launcher_found = launcher1.exists() || launcher2.exists() || launcher3.exists() || launcher4.exists();
        let exe_in_versions = find_exe_in_versions(&dir1).or_else(|| find_exe_in_versions(&dir2));
        let found = launcher_found || exe_in_versions.is_some();
        let exe_path = [&launcher1, &launcher2, &launcher3, &launcher4]
            .iter().find(|p| p.exists()).map(|p| p.to_path_buf())
            .or_else(|| exe_in_versions.clone());
        let is_handler = protocol_handler_path.as_deref().is_some_and(|h| {
            let h = h.to_lowercase();
            h.contains("fishstrap") || h.contains("fishtrap")
        });
        let version = exe_in_versions.as_ref().and_then(|p| version_from_path(p));
        installs.push(RobloxInstall {
            name: "Fishstrap".into(),
            kind: "fishstrap".into(),
            found,
            exe_path: exe_path.map(|p| p.to_string_lossy().to_string()),
            version,
            install_dir: dir.to_string_lossy().to_string(),
            is_protocol_handler: is_handler,
        });
    }

    // 4. Reiya's own install
    {
        let dir = bootstrapper_root();
        let installed_ver = read_installed_version();
        let exe = installed_ver.as_ref().map(|v| version_dir(v).join("RobloxPlayerBeta.exe"));
        let exe_exists = exe.as_ref().is_some_and(|p| p.exists());
        let is_handler = exe.as_ref().is_some_and(|p| path_matches_handler(p, &protocol_handler_path))
            || protocol_handler_path.as_deref().and_then(protocol_executable)
                .is_some_and(|path| is_reiya_bootstrapper_exe(Path::new(path)));
        installs.push(RobloxInstall {
            name: "Reiya (Built-in)".into(),
            kind: "reiya".into(),
            found: exe_exists,
            exe_path: exe.filter(|_| exe_exists).map(|p| p.to_string_lossy().to_string()),
            version: installed_ver,
            install_dir: dir.to_string_lossy().to_string(),
            is_protocol_handler: is_handler,
        });
    }

    DetectedInstalls { installs, protocol_handler_path }
}

/// Reads HKCU\Software\Classes\roblox-player\shell\open\command default value.
fn read_protocol_handler() -> Option<String> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) = hkcu.open_subkey(r"Software\Classes\roblox-player\shell\open\command") {
            if let Ok(val) = key.get_value::<String, _>("") {
                return Some(val);
            }
        }
        None
    }
    #[cfg(not(windows))]
    None
}

fn protocol_executable(command: &str) -> Option<&str> {
    let command = command.trim_start();
    if let Some(quoted) = command.strip_prefix('"') {
        return quoted.split_once('"').map(|(path, _)| path);
    }
    let end = command.to_ascii_lowercase().find(".exe")? + 4;
    command.get(..end)
}

fn has_bootstrapper_location(exe: &Path, folder: &str) -> bool {
    let Some(local) = std::env::var_os("LOCALAPPDATA") else { return false; };
    let versions = PathBuf::from(local).join(folder).join("Versions");
    exe.file_name().and_then(|name| name.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("RobloxPlayerBeta.exe"))
        && exe.parent().and_then(Path::parent).is_some_and(|parent| {
            parent.to_string_lossy().eq_ignore_ascii_case(&versions.to_string_lossy())
        })
}

fn is_reiya_bootstrapper_exe(exe: &Path) -> bool {
    has_bootstrapper_location(exe, storage_paths::DATA_FOLDER)
        || has_bootstrapper_location(exe, storage_paths::LEGACY_DATA_FOLDER)
}

#[cfg(windows)]
fn migrate_bootstrapper_protocol() {
    let Some(command) = read_protocol_handler() else { return; };
    let Some(old_path) = protocol_executable(&command) else { return; };
    if !has_bootstrapper_location(Path::new(old_path), storage_paths::LEGACY_DATA_FOLDER) {
        return;
    }
    let Some(exe) = read_installed_version()
        .and_then(|hash| normalized_version_hash(&hash).ok())
        .as_deref().and_then(reiya_player) else { return; };
    if let Err(error) = bootstrapper_register_protocol_internal(&exe.to_string_lossy()) {
        eprintln!("Could not update the Reiya Roblox protocol handler: {error}");
    }
}

/// Find the newest RobloxPlayerBeta.exe inside a Versions subfolder.
fn find_exe_in_versions(install_dir: &Path) -> Option<PathBuf> {
    search_versions_dir(&install_dir.join("Versions"))
}

/// Extract a short version label from the parent directory name of the exe.
fn version_from_path(exe: &Path) -> Option<String> {
    exe.parent()?.file_name().map(|n| n.to_string_lossy().to_string())
}

/// Check whether an exe path matches the current protocol handler command.
fn path_matches_handler(exe: &Path, handler: &Option<String>) -> bool {
    let h = match handler { Some(h) => h.to_lowercase(), None => return false };
    let e = exe.to_string_lossy().to_lowercase();
    h.contains(&e)
}

fn load_multi_instance_from_settings() -> bool {
    read_bool_setting("MultiRoblox", true)
}

fn read_bool_setting(key: &str, default: bool) -> bool {
    setting(key).and_then(|v| v.as_bool()).unwrap_or(default)
}

fn read_string_setting(key: &str, default: &str) -> String {
    setting(key).and_then(|v| v.as_str().map(str::to_string)).unwrap_or_else(|| default.to_string())
}

#[cfg(windows)]
static ROBLOX_SIZES: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<isize, (i32, i32)>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

/// Slots (x, y, w, h in screen pixels) saved from the Reiya window canvas.
fn read_roblox_layout() -> Vec<(i32, i32, i32, i32)> {
    let settings_path = data_dir().join("settings.json");
    let Ok(content) = fs::read_to_string(settings_path) else { return vec![] };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(clean_bom(&content)) else { return vec![] };
    let Some(arr) = val.get("RobloxLayout").and_then(|v| v.as_array()) else { return vec![] };
    arr.iter().filter_map(|e| {
        let g = |k: &str| e.get(k).and_then(|v| v.as_f64()).map(|v| v.round() as i32);
        let (x, y, w, h) = (g("x")?, g("y")?, g("w")?, g("h")?);
        (w > 0 && h > 0).then_some((x, y, w, h))
    }).collect()
}

fn read_string_list_setting(key: &str) -> Vec<String> {
    let settings_path = data_dir().join("settings.json");
    let Ok(content) = fs::read_to_string(settings_path) else { return vec![] };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(clean_bom(&content)) else { return vec![] };
    val.get(key).and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|e| e.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

#[cfg(windows)]
struct RbxMonitor {
    name: String,
    primary: bool,
    full: windows_sys::Win32::Foundation::RECT,
    work: windows_sys::Win32::Foundation::RECT,
}

#[cfg(windows)]
fn rbx_monitors() -> Vec<RbxMonitor> {
    use windows_sys::Win32::Foundation::{BOOL, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
    };
    const MONITORINFOF_PRIMARY: u32 = 1;
    unsafe extern "system" fn cb(hmon: HMONITOR, _dc: HDC, _r: *mut RECT, lparam: LPARAM) -> BOOL {
        let v = &mut *(lparam as *mut Vec<RbxMonitor>);
        let mut mi: MONITORINFOEXW = std::mem::zeroed();
        mi.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmon, &mut mi as *mut MONITORINFOEXW as *mut _) != 0 {
            let len = mi.szDevice.iter().position(|c| *c == 0).unwrap_or(mi.szDevice.len());
            v.push(RbxMonitor {
                name: String::from_utf16_lossy(&mi.szDevice[..len]),
                primary: mi.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                full: mi.monitorInfo.rcMonitor,
                work: mi.monitorInfo.rcWork,
            });
        }
        1
    }
    let mut v: Vec<RbxMonitor> = Vec::new();
    unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(cb), &mut v as *mut Vec<RbxMonitor> as LPARAM) };
    // Stable order: primary first, then left-to-right, top-to-bottom.
    v.sort_by_key(|m| (!m.primary, m.full.left, m.full.top));
    v
}

/// Work areas of the monitors chosen for sorting, in order. Nothing chosen (or none still
/// connected) means the primary monitor only.
#[cfg(windows)]
fn rbx_target_work_areas(selected: &[String]) -> Vec<windows_sys::Win32::Foundation::RECT> {
    let mons = rbx_monitors();
    let mut out: Vec<_> = mons.iter().filter(|m| selected.contains(&m.name)).map(|m| m.work).collect();
    if out.is_empty() {
        if let Some(m) = mons.iter().find(|m| m.primary).or(mons.first()) {
            out.push(m.work);
        }
    }
    out
}

#[tauri::command]
fn get_monitors() -> serde_json::Value {
    #[cfg(windows)]
    {
        let list: Vec<serde_json::Value> = rbx_monitors().iter().map(|m| {
            let (w, h) = (m.full.right - m.full.left, m.full.bottom - m.full.top);
            serde_json::json!({
                "name": m.name, "primary": m.primary, "vertical": h > w,
                "x": m.full.left, "y": m.full.top, "w": w, "h": h,
                "wx": m.work.left, "wy": m.work.top, "ww": m.work.right - m.work.left, "wh": m.work.bottom - m.work.top,
            })
        }).collect();
        serde_json::Value::Array(list)
    }
    #[cfg(not(windows))]
    { serde_json::json!([]) }
}

/// Diagnostic: one line per top-level Roblox-looking window with every state flag we filter on.
#[cfg(windows)]
fn rbx_debug_dump() -> String {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Dwm::DwmGetWindowAttribute;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
        IsWindowVisible, IsZoomed,
    };
    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let out = &mut *(lparam as *mut Vec<String>);
        let mut c = [0u16; 64];
        let cn = GetClassNameW(hwnd, c.as_mut_ptr(), 64).max(0) as usize;
        let class = String::from_utf16_lossy(&c[..cn]);
        let mut t = [0u16; 64];
        let tn = GetWindowTextW(hwnd, t.as_mut_ptr(), 64).max(0) as usize;
        let title = String::from_utf16_lossy(&t[..tn]);
        if class == "WINDOWSCLIENT" || title.contains("Roblox") {
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut pid);
            let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            GetWindowRect(hwnd, &mut r);
            let mut cloaked = 0u32;
            DwmGetWindowAttribute(hwnd, 14, &mut cloaked as *mut u32 as *mut _, 4);
            out.push(format!(
                "pid={} class={} title='{}' visible={} iconic={} zoomed={} cloaked={} fullscreen={} rect=({},{} {}x{})",
                pid, class, title, IsWindowVisible(hwnd) != 0, IsIconic(hwnd) != 0, IsZoomed(hwnd) != 0,
                cloaked, rbx_is_fullscreen(hwnd), r.left, r.top, r.right - r.left, r.bottom - r.top
            ));
        }
        1
    }
    let mut v: Vec<String> = Vec::new();
    unsafe { EnumWindows(Some(cb), &mut v as *mut Vec<String> as LPARAM) };
    v.sort();
    v.join("
  ")
}

/// Best (columns, rows) for `k` windows in a `w`x`h` area: cells close to a 16:9 window,
/// with a small penalty for empty cells.
fn rbx_grid_dims(w: i32, h: i32, k: usize) -> (usize, usize) {
    let target = 16.0f64 / 9.0;
    let (mut best, mut best_score) = ((1usize, k.max(1)), f64::MAX);
    for c in 1..=k.max(1) {
        let r = k.max(1).div_ceil(c);
        let (cw, ch) = (w as f64 / c as f64, h as f64 / r as f64);
        let score = (cw / ch / target).ln().abs() + 0.12 * ((c * r - k.max(1)) as f64);
        if score < best_score {
            best_score = score;
            best = (c, r);
        }
    }
    best
}

/// Cells (x, y, w, h), relative to the area's top-left, for `k` windows in a `w`x`h` area in the
/// given layout design. Windows fill the cells in order. Platform independent.
fn rbx_style_cells(style: &str, w: i32, h: i32, k: usize, fw: i32, fh: i32) -> Vec<(i32, i32, i32, i32)> {
    let k = k.max(1);
    let ki = k as i32;
    // Equal split helper: part i of n along `len`.
    let part = |len: i32, i: i32, n: i32| (i * len / n, (i + 1) * len / n);
    let mut out: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(k);
    // "auto": pick the design that suits this many windows on this shape of screen.
    let style = if style == "auto" {
        match k {
            1 => "grid",
            2 => if w >= h { "columns" } else { "rows" },
            3 => if w >= h { "main-left" } else { "rows" },
            _ => "grid",
        }
    } else {
        style
    };
    match style {
        "rows" => {
            for i in 0..ki {
                let (y0, y1) = part(h, i, ki);
                out.push((0, y0, w, y1 - y0));
            }
        }
        "columns" => {
            for i in 0..ki {
                let (x0, x1) = part(w, i, ki);
                out.push((x0, 0, x1 - x0, h));
            }
        }
        "main-left" => {
            if k == 1 {
                out.push((0, 0, w, h));
            } else {
                let mw = w * 6 / 10;
                out.push((0, 0, mw, h));
                for i in 0..ki - 1 {
                    let (y0, y1) = part(h, i, ki - 1);
                    out.push((mw, y0, w - mw, y1 - y0));
                }
            }
        }
        "main-top" => {
            if k == 1 {
                out.push((0, 0, w, h));
            } else {
                let mh = h * 6 / 10;
                out.push((0, 0, w, mh));
                for i in 0..ki - 1 {
                    let (x0, x1) = part(w, i, ki - 1);
                    out.push((x0, mh, x1 - x0, h - mh));
                }
            }
        }
        "mixed" => {
            // Rows of two for the first four windows, then one full-width row per extra window.
            let paired = k.min(4);
            let mut row_sizes: Vec<usize> = Vec::new();
            let mut left = paired;
            while left > 0 {
                let t = left.min(2);
                row_sizes.push(t);
                left -= t;
            }
            row_sizes.extend(std::iter::repeat_n(1, k - paired));
            let rows = row_sizes.len() as i32;
            for (ri, cnt) in row_sizes.iter().enumerate() {
                let (y0, y1) = part(h, ri as i32, rows);
                for c in 0..*cnt as i32 {
                    let (x0, x1) = part(w, c, *cnt as i32);
                    out.push((x0, y0, x1 - x0, y1 - y0));
                }
            }
        }
        "compact" | "compact-center" | "compact-column" => {
            // Fixed-size windows (fw x fh) that flow from the corner without stretching. When a
            // screen is full the next "page" starts again at the corner, nudged a little so every
            // window stays reachable.
            let (fw, fh) = (fw.clamp(80, w.max(80)), fh.clamp(50, h.max(50)));
            let cols = (w / fw).max(1);
            let rows_fit = (h / fh).max(1);
            let cap = (cols * rows_fit).max(1);
            for i in 0..ki {
                let (page, idx) = (i / cap, i % cap);
                let (mut x, mut y);
                if style == "compact-column" {
                    // down first, then across
                    let (c, r) = (idx / rows_fit, idx % rows_fit);
                    x = c * fw;
                    y = r * fh;
                } else {
                    let (c, r) = (idx % cols, idx / cols);
                    x = c * fw;
                    y = r * fh;
                    if style == "compact-center" {
                        // centre each row
                        let on_page = cap.min(ki - page * cap);
                        let in_row = (on_page - r * cols).min(cols).max(1);
                        x += (w - in_row * fw) / 2;
                    }
                }
                x = (x + page * 30).min(w - fw).max(0);
                y = (y + page * 30).min(h - fh).max(0);
                out.push((x, y, fw, fh));
            }
        }
        "cascade" => {
            let (cw, ch) = (w * 7 / 10, h * 7 / 10);
            let steps = (ki - 1).max(1);
            let sx = ((w - cw) / steps).min(48);
            let sy = ((h - ch) / steps).min(48);
            for i in 0..ki {
                out.push((i * sx, i * sy, cw, ch));
            }
        }
        _ => {
            // "grid": cells close to a 16:9 window.
            let (cols, rows) = rbx_grid_dims(w, h, k);
            for i in 0..k {
                let (c, r) = ((i % cols) as i32, (i / cols) as i32);
                let (x0, x1) = part(w, c, cols as i32);
                let (y0, y1) = part(h, r, rows as i32);
                out.push((x0, y0, x1 - x0, y1 - y0));
            }
        }
    }
    out
}

/// Tile `n` windows across `areas` (usable areas, in order). A `cap` of 0 splits them evenly
/// between the monitors; otherwise each monitor takes `cap` windows before the next one is
/// used and the last monitor takes any overflow. The whole layout is mirrored for the chosen corner. Returns one (x, y, w, h) per window, in window order.
#[cfg(windows)]
fn rbx_tile_layout(style: &str, areas: &[windows_sys::Win32::Foundation::RECT], n: usize, cap: usize, flip_x: bool, flip_y: bool, fw: i32, fh: i32) -> Vec<(i32, i32, i32, i32)> {
    let mut out = Vec::with_capacity(n);
    if areas.is_empty() {
        return out;
    }
    let m = areas.len();
    let mut counts = vec![0usize; m];
    if cap == 0 {
        for (i, c) in counts.iter_mut().enumerate() {
            *c = n / m + usize::from(i < n % m);
        }
    } else {
        for i in 0..n {
            counts[i.checked_div(cap).unwrap_or(0).min(m - 1)] += 1;
        }
    }
    for (ai, wa) in areas.iter().enumerate() {
        let k = counts[ai];
        if k == 0 {
            continue;
        }
        let (w, h) = (wa.right - wa.left, wa.bottom - wa.top);
        for (x, y, cw, ch) in rbx_style_cells(style, w, h, k, fw, fh) {
            let x = if flip_x { w - (x + cw) } else { x };
            let y = if flip_y { h - (y + ch) } else { y };
            out.push((wa.left + x, wa.top + y, cw, ch));
        }
    }
    out
}

/// Thumbnail geometry for the Layout design picker.
#[tauri::command]
fn rbx_style_preview(style: String, w: i32, h: i32, k: usize, fw: i32, fh: i32) -> Vec<[i32; 4]> {
    rbx_style_cells(&style, w.max(1), h.max(1), k, fw, fh).into_iter().map(|(x, y, cw, ch)| [x, y, cw, ch]).collect()
}

/// Set by the "Arrange now" button; the sorting thread picks it up.
static SORT_NOW: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Windows in the order they were last arranged, so the Windows page can name each spot.
static SORTED: Mutex<Vec<i64>> = Mutex::new(Vec::new());

#[tauri::command]
fn rbx_sort_now() {
    SORT_NOW.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
fn rbx_sorted() -> Vec<i64> {
    SORTED.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// What an account is sorted by: the account when known, otherwise just its window.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum SpotKey {
    Account(i64),
    Window(isize),
}

/// Put windows in a stable order: each account keeps the rank it got the first time it was
/// seen, so a relaunched client returns to its spot. MAIN is left out when `skip` names it.
fn rbx_spot_order(windows: &[(isize, SpotKey)], ranks: &mut Vec<SpotKey>, skip: Option<i64>) -> Vec<isize> {
    let mut ranked: Vec<(usize, isize)> = Vec::new();
    for &(window, key) in windows {
        if skip.is_some_and(|main| key == SpotKey::Account(main)) {
            continue;
        }
        let rank = ranks.iter().position(|k| *k == key).unwrap_or_else(|| {
            ranks.push(key);
            ranks.len() - 1
        });
        ranked.push((rank, window));
    }
    ranked.sort_unstable();
    ranked.into_iter().map(|(_, window)| window).collect()
}

/// What auto sort would do with `n` windows on the chosen monitors (absolute screen coordinates).
#[tauri::command]
fn rbx_tile_preview(style: String, corner: String, monitors: Vec<String>, n: usize, cap: usize, fw: i32, fh: i32) -> Vec<[i32; 4]> {
    #[cfg(windows)]
    {
        let areas = rbx_target_work_areas(&monitors);
        rbx_tile_layout(&style, &areas, n, cap, corner.ends_with("right"), corner.starts_with("bottom"), fw, fh)
            .into_iter().map(|(x, y, w, h)| [x, y, w, h]).collect()
    }
    #[cfg(not(windows))]
    {
        let _ = (style, corner, monitors, n, cap, fw, fh);
        vec![]
    }
}

/// How many windows a monitor takes before the next one is used; 0 = split evenly.
fn rbx_per_monitor() -> usize {
    if read_bool_setting("AutoSortSpread", true) { 0 } else { read_usize_setting("AutoSortMaxPerMonitor", 6) }
}

fn read_usize_setting(key: &str, default: usize) -> usize {
    let settings_path = data_dir().join("settings.json");
    if let Ok(content) = fs::read_to_string(settings_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(clean_bom(&content)) {
            if let Some(v) = val.get(key).and_then(|v| v.as_u64()) {
                return (v as usize).max(1);
            }
        }
    }
    default
}

/// True when the window covers an entire monitor (fullscreen / borderless fullscreen).
#[cfg(windows)]
fn rbx_is_fullscreen(hwnd: windows_sys::Win32::Foundation::HWND) -> bool {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
    const MONITOR_DEFAULTTONEAREST: u32 = 2;
    unsafe {
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        GetWindowRect(hwnd, &mut r);
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return false;
        }
        // Real fullscreen matches the monitor exactly; our tiles carry ~8px invisible borders.
        let m = mi.rcMonitor;
        (r.left - m.left).abs() <= 2 && (r.top - m.top).abs() <= 2
            && (r.right - m.right).abs() <= 2 && (r.bottom - m.bottom).abs() <= 2
    }
}

/// Fullscreen as far as window DETECTION goes: a window Reiya tiled itself may fill a whole
/// monitor (one window, no taskbar) but is still a normal window that must stay in the sort.
#[cfg(windows)]
fn rbx_is_unmanaged_fullscreen(hwnd: windows_sys::Win32::Foundation::HWND) -> bool {
    if ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).contains_key(&(hwnd as isize)) {
        return false;
    }
    rbx_is_fullscreen(hwnd)
}

/// Visible bounds of a window. GetWindowRect includes the invisible ~8px resize border
/// Windows 11 adds around every window, so sizes would look smaller than requested.
#[cfg(windows)]
fn rbx_visible_rect(hwnd: windows_sys::Win32::Foundation::HWND) -> windows_sys::Win32::Foundation::RECT {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Dwm::DwmGetWindowAttribute;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe { GetWindowRect(hwnd, &mut r) };
    let mut v = r;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    let hr = unsafe {
        DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut v as *mut RECT as *mut _, std::mem::size_of::<RECT>() as u32)
    };
    if hr == 0 && v.right > v.left && v.bottom > v.top { v } else { r }
}

/// (left, top, right, bottom) invisible border widths of a window.
#[cfg(windows)]
fn rbx_insets(hwnd: windows_sys::Win32::Foundation::HWND) -> (i32, i32, i32, i32) {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let mut w = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe { GetWindowRect(hwnd, &mut w) };
    let v = rbx_visible_rect(hwnd);
    (v.left - w.left, v.top - w.top, w.right - v.right, w.bottom - v.bottom)
}

#[cfg(windows)]
fn rbx_enum_windows() -> Vec<windows_sys::Win32::Foundation::HWND> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, IsIconic, IsWindowVisible, IsZoomed,
    };
    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let v = &mut *(lparam as *mut Vec<HWND>);
        let mut buf = [0u16; 64];
        let n = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if n > 0 && String::from_utf16_lossy(&buf[..n as usize]) == "WINDOWSCLIENT"
            && IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 && IsZoomed(hwnd) == 0
            && !rbx_is_unmanaged_fullscreen(hwnd)
        {
            v.push(hwnd);
        }
        1
    }
    let mut v: Vec<HWND> = Vec::new();
    unsafe { EnumWindows(Some(cb), &mut v as *mut Vec<HWND> as LPARAM) };
    v
}

/// Screen area + open Roblox windows, for the Reiya window canvas.
#[tauri::command]
fn get_roblox_windows() -> serde_json::Value {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetSystemMetrics, GetWindowTextW, GetWindowThreadProcessId,
            SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
        };
        let screen = unsafe {
            serde_json::json!({
                "x": GetSystemMetrics(SM_XVIRTUALSCREEN), "y": GetSystemMetrics(SM_YVIRTUALSCREEN),
                "w": GetSystemMetrics(SM_CXVIRTUALSCREEN), "h": GetSystemMetrics(SM_CYVIRTUALSCREEN),
            })
        };
        let windows: Vec<serde_json::Value> = rbx_enum_windows().into_iter().map(|hwnd| {
            let r = rbx_visible_rect(hwnd);
            let mut pid = 0u32;
            let mut title = [0u16; 128];
            let n = unsafe {
                GetWindowThreadProcessId(hwnd, &mut pid);
                GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32)
            };
            serde_json::json!({
                "hwnd": hwnd as isize, "pid": pid,
                "title": String::from_utf16_lossy(&title[..n.max(0) as usize]),
                "x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top,
            })
        }).collect();
        serde_json::json!({ "screen": screen, "windows": windows, "monitors": get_monitors() })
    }
    #[cfg(not(windows))]
    {
        serde_json::json!({ "screen": { "x": 0, "y": 0, "w": 1920, "h": 1080 }, "windows": [], "monitors": [] })
    }
}

/// Move/resize one Roblox window from the canvas (below Roblox's own minimum if needed).
#[tauri::command]
fn set_roblox_window_rect(hwnd: i64, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, SWP_NOACTIVATE, SWP_NOSENDCHANGING, SWP_NOZORDER,
        };
        let hwnd = hwnd as isize;
        if !rbx_enum_windows().iter().any(|e| *e as isize == hwnd) {
            return Err("That Roblox window is no longer open.".into());
        }
        let (w, h) = (w.max(80), h.max(50));
        // x/y/w/h are the VISIBLE bounds; add the invisible border back for the real window.
        let (il, it, ir, ib) = rbx_insets(hwnd as HWND);
        let (x, y, w, h) = (x - il, y - it, w + il + ir, h + it + ib);
        unsafe {
            SetWindowPos(hwnd as HWND, std::ptr::null_mut(), x, y, w, h,
                SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
        }
        ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).insert(hwnd, (w, h));
    }
    let _ = (hwnd, x, y, w, h);
    Ok(())
}

fn read_free_resize_roblox() -> bool {
    let settings_path = data_dir().join("settings.json");
    if let Ok(content) = fs::read_to_string(settings_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(clean_bom(&content)) {
            if let Some(v) = val.get("FreeResizeRoblox").and_then(|v| v.as_bool()) {
                return v;
            }
        }
    }
    true // default: on
}

/// Lets the user drag the edges of Roblox windows below/above Roblox's own size limits.
/// Roblox enforces its minimum through WM_GETMINMAXINFO; SetWindowPos with
/// SWP_NOSENDCHANGING skips that check. This runs entirely outside the Roblox process.
#[cfg(windows)]
fn start_roblox_free_resize(app: tauri::AppHandle) {
    use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowRect, IsIconic,
        IsWindow, IsZoomed, SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSENDCHANGING,
        SWP_NOZORDER,
    };

    const BORDER: i32 = 8; // grab zone (px) around the window edge
    const MIN_W: i32 = 120;
    const MIN_H: i32 = 60;

    fn is_roblox_window(hwnd: HWND) -> bool {
        let mut buf = [0u16; 64];
        let n = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        n > 0 && String::from_utf16_lossy(&buf[..n as usize]) == "WINDOWSCLIENT"
    }

    // Visible, windowed Roblox windows (excludes fullscreen/minimized/maximized).
    fn roblox_windows() -> Vec<HWND> {
        use windows_sys::Win32::Foundation::{BOOL, LPARAM};
        use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, IsWindowVisible};
        unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let v = &mut *(lparam as *mut Vec<HWND>);
            if IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 && IsZoomed(hwnd) == 0 && is_roblox_window(hwnd)
                && !rbx_is_unmanaged_fullscreen(hwnd)
            {
                v.push(hwnd);
            }
            1
        }
        let mut v: Vec<HWND> = Vec::new();
        unsafe { EnumWindows(Some(cb), &mut v as *mut Vec<HWND> as LPARAM) };
        v
    }

    type Holding = std::collections::HashMap<isize, (i32, i32, Option<(i32, i32)>, std::time::Instant)>;

    /// Canvas mode: put one Roblox window into the first slot (designed in the Reiya canvas)
    /// nobody is in. Returns the window's visible rect afterwards.
    fn place_in_slot(hwnd: HWND, others: &[RECT], holding: &mut Holding) -> RECT {
        // Work in VISIBLE bounds so slot sizes match what you see on screen.
        let (il, it, ir, ib) = rbx_insets(hwnd);
        let layout = read_roblox_layout();
        let free_slot = layout.iter().find(|(sx, sy, sw, sh)| {
            !others.iter().any(|o| {
                let (cx, cy) = ((o.left + o.right) / 2, (o.top + o.bottom) / 2);
                cx >= *sx && cx < sx + sw && cy >= *sy && cy < sy + sh
            })
        });
        if let Some((sx, sy, sw, sh)) = free_slot {
            let (ax, ay, aw, ah) = (*sx - il, *sy - it, *sw + il + ir, *sh + it + ib);
            unsafe {
                SetWindowPos(hwnd, std::ptr::null_mut(), ax, ay, aw, ah,
                    SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
            }
            ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).insert(hwnd as isize, (aw, ah));
            holding.insert(hwnd as isize, (ax, ay, Some((aw, ah)), std::time::Instant::now()));
        }
        rbx_visible_rect(hwnd)
    }

    /// Built-in mode: tile EVERY open Roblox window so they all fit on the chosen monitors.
    /// Remembers who each process belongs to, and the order accounts first appeared in.
    struct Spots {
        app: tauri::AppHandle,
        ranks: Vec<SpotKey>,
        owners: std::collections::HashMap<u32, i64>,
    }

    impl Spots {
        fn order(&mut self, wins: &[HWND]) -> Vec<HWND> {
            let keyed: Vec<(isize, SpotKey)> = wins.iter().map(|&hwnd| {
                let mut pid = 0u32;
                unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, &mut pid) };
                let owner = self.owners.get(&pid).copied().or_else(|| performance::account_of(&self.app, pid));
                if let Some(user_id) = owner {
                    self.owners.insert(pid, user_id);
                }
                (hwnd as isize, owner.map_or(SpotKey::Window(hwnd as isize), SpotKey::Account))
            }).collect();
            let skip = read_bool_setting("AutoSortSkipMain", true).then(|| performance::current().main_user_id).flatten();
            rbx_spot_order(&keyed, &mut self.ranks, skip).into_iter().map(|h| h as HWND).collect()
        }
    }

    fn tile_all(spots: &mut Spots, monitor_sel: &[String], corner: &str, style: &str, cap: usize, fw: i32, fh: i32, holding: &mut Holding, seen: &mut std::collections::HashSet<isize>) {
        let all = roblox_windows();
        seen.extend(all.iter().map(|h| *h as isize));
        let wins = spots.order(&all);
        *SORTED.lock().unwrap_or_else(|e| e.into_inner()) = wins.iter().map(|h| *h as isize as i64).collect();
        if wins.is_empty() {
            return;
        }
        let areas = rbx_target_work_areas(monitor_sel);
        let cells = rbx_tile_layout(style, &areas, wins.len(), cap, corner.ends_with("right"), corner.starts_with("bottom"), fw, fh);
        println!("[AutoSort] Tiling {} window(s) onto {} monitor(s), design: {}", wins.len(), areas.len(), style);
        for (hwnd, (x, y, w, h)) in wins.iter().zip(cells) {
            seen.insert(*hwnd as isize);
            let (il, it, ir, ib) = rbx_insets(*hwnd);
            let (ax, ay, aw, ah) = (x - il, y - it, w + il + ir, h + it + ib);
            unsafe {
                SetWindowPos(*hwnd, std::ptr::null_mut(), ax, ay, aw, ah,
                    SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
            }
            ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).insert(*hwnd as isize, (aw, ah));
            holding.insert(*hwnd as isize, (ax, ay, Some((aw, ah)), std::time::Instant::now()));
        }
    }

    std::thread::spawn(move || {
        let mut spots = Spots { app, ranks: Vec::new(), owners: Default::default() };
        let mut enabled = read_free_resize_roblox();
        let mut auto_sort = read_bool_setting("AutoSortRoblox", false);
        let mut corner = read_string_setting("AutoSortCorner", "top-left");
        let mut monitor_sel = read_string_list_setting("AutoSortMonitors");
        let mut sort_mode = read_string_setting("AutoSortMode", "builtin");
        let mut max_per = rbx_per_monitor();
        let mut style = read_string_setting("AutoSortStyle", "auto");
        let mut fixed_w = read_usize_setting("AutoSortFixedW", 350) as i32;
        let mut fixed_h = read_usize_setting("AutoSortFixedH", 335) as i32;
        let mut seen: std::collections::HashSet<isize> = std::collections::HashSet::new();
        let mut last_scan = std::time::Instant::now();
        // Changing any sort setting re-sorts the windows that are already open.
        let sort_sig = |auto: bool, mode: &str, corner: &str, mons: &[String], cap: usize, style: &str, fw: i32, fh: i32| {
            let skip = read_bool_setting("AutoSortSkipMain", true).then(|| performance::current().main_user_id).flatten();
            format!("{}|{}|{}|{:?}|{}|{}|{}x{}|{:?}|{:?}", auto, mode, corner, mons, cap, style, fw, fh, if mode == "canvas" { read_roblox_layout() } else { vec![] }, skip)
        };
        let mut last_sig = String::new();
        let mut resort = false;
        let mut last_dump = std::time::Instant::now();
        let mut last_dump_text = String::new();
        // Freshly sorted windows: Roblox moves/resizes its own window while it finishes
        // loading, which would undo the sort. Hold the target spot for a while.
        // hwnd -> (x, y, size to enforce if any, placed at)
        let mut holding: std::collections::HashMap<isize, (i32, i32, Option<(i32, i32)>, std::time::Instant)> =
            std::collections::HashMap::new();
        let mut last_check = std::time::Instant::now();
        // (hwnd, edges: left/right/top/bottom, start cursor, start rect)
        let mut drag: Option<(isize, [bool; 4], POINT, RECT)> = None;
        // Last rect we applied, and (hwnd, rect, release time) to re-assert after the
        // mouse is released: Roblox's own resize loop snaps back to its minimum on release.
        let mut last_applied: Option<(isize, RECT)> = None;
        let mut settle: Option<(isize, RECT, std::time::Instant)> = None;
        // Custom (width, height) per Roblox window, re-applied whenever Roblox reverts it
        // (e.g. when the window is moved by its title bar).
        loop {
            let mut sizes = ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).clone();
            std::thread::sleep(std::time::Duration::from_millis(if drag.is_some() || settle.is_some() || !sizes.is_empty() { 4 } else { 16 }));
            let resizing = matches!(drag, Some((h, _, _, _)) if h != 0);
            if enabled && !resizing && settle.is_none() && !sizes.is_empty() {
                {
                    let mut g = ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner());
                    g.retain(|h, _| unsafe { IsWindow(*h as HWND) } != 0);
                    sizes = g.clone();
                }
                for (h, (w, ht)) in sizes.iter() {
                    let hwnd = *h as HWND;
                    // Skip fullscreen, maximized and minimized windows.
                    if rbx_is_fullscreen(hwnd) || unsafe { IsZoomed(hwnd) } != 0 || unsafe { IsIconic(hwnd) } != 0 {
                        continue;
                    }
                    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
                    unsafe { GetWindowRect(hwnd, &mut r) };
                    if r.right - r.left != *w || r.bottom - r.top != *ht {
                        unsafe {
                            SetWindowPos(hwnd, std::ptr::null_mut(), 0, 0, *w, *ht,
                                SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
                        }
                    }
                }
            }
            if let Some((h, r, since)) = settle {
                if since.elapsed() > std::time::Duration::from_millis(1500) {
                    settle = None;
                } else {
                    unsafe {
                        SetWindowPos(h as HWND, std::ptr::null_mut(), r.left, r.top, r.right - r.left, r.bottom - r.top,
                            SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
                    }
                }
            }
            if last_check.elapsed() >= std::time::Duration::from_millis(800) {
                enabled = read_free_resize_roblox();
                auto_sort = read_bool_setting("AutoSortRoblox", false);
                corner = read_string_setting("AutoSortCorner", "top-left");
                monitor_sel = read_string_list_setting("AutoSortMonitors");
                sort_mode = read_string_setting("AutoSortMode", "builtin");
                max_per = rbx_per_monitor();
                style = read_string_setting("AutoSortStyle", "auto");
                fixed_w = read_usize_setting("AutoSortFixedW", 350) as i32;
                fixed_h = read_usize_setting("AutoSortFixedH", 335) as i32;
                last_check = std::time::Instant::now();
                let sig = sort_sig(auto_sort, &sort_mode, &corner, &monitor_sel, max_per, &style, fixed_w, fixed_h);
                if !last_sig.is_empty() && sig != last_sig && auto_sort {
                    resort = true;
                }
                last_sig = sig;
            }
            if !holding.is_empty() {
                let mut cur = POINT { x: 0, y: 0 };
                unsafe { GetCursorPos(&mut cur) };
                let mouse_down = unsafe { GetAsyncKeyState(VK_LBUTTON as i32) } as u16 & 0x8000 != 0;
                holding.retain(|h, (x, y, size, since)| {
                    let hwnd = *h as HWND;
                    if since.elapsed() > std::time::Duration::from_secs(40) || unsafe { IsWindow(hwnd) } == 0 {
                        return false;
                    }
                    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
                    unsafe { GetWindowRect(hwnd, &mut r) };
                    // The user grabbed the window: stop fighting them.
                    if mouse_down && cur.x >= r.left && cur.x <= r.right && cur.y >= r.top && cur.y <= r.bottom {
                        return false;
                    }
                    let (w, ht) = (r.right - r.left, r.bottom - r.top);
                    let wrong_pos = (r.left - *x).abs() > 2 || (r.top - *y).abs() > 2;
                    let wrong_size = size.is_some_and(|(sw, sh)| (w - sw).abs() > 2 || (ht - sh).abs() > 2);
                    if wrong_pos || wrong_size {
                        let (nw, nh) = size.unwrap_or((w, ht));
                        unsafe {
                            SetWindowPos(hwnd, std::ptr::null_mut(), *x, *y, nw, nh,
                                SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
                        }
                    }
                    true
                });
            }
            if last_dump.elapsed() >= std::time::Duration::from_millis(400) {
                last_dump = std::time::Instant::now();
                let d = rbx_debug_dump();
                if d != last_dump_text {
                    println!("[AutoSort] windows now:
  {}", if d.is_empty() { "(none)".to_string() } else { d.clone() });
                    last_dump_text = d;
                }
            }
            if SORT_NOW.swap(false, std::sync::atomic::Ordering::SeqCst) {
                resort = true;
            }
            if resort {
                resort = false;
                if sort_mode == "canvas" {
                    // Re-place every open window in a stable order; each one only has to avoid
                    // the windows already placed in this pass (not where they used to be).
                    let mut wins = roblox_windows();
                    wins.sort_by_key(|h| { let mut pid = 0u32; unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(*h, &mut pid) }; pid });
                    println!("[AutoSort] Settings changed: re-sorting {} open window(s)", wins.len());
                    let mut placed: Vec<RECT> = Vec::new();
                    for &hwnd in &wins {
                        seen.insert(hwnd as isize);
                        let r = place_in_slot(hwnd, &placed, &mut holding);
                        placed.push(r);
                    }
                } else {
                    tile_all(&mut spots, &monitor_sel, &corner, &style, max_per, fixed_w, fixed_h, &mut holding, &mut seen);
                }
            }
            if auto_sort && last_scan.elapsed() >= std::time::Duration::from_millis(150) {
                last_scan = std::time::Instant::now();
                let wins = roblox_windows();
                // A closed window (not merely a minimized one) lets the others grow into its space.
                let closed = seen.iter().any(|h| unsafe { IsWindow(*h as HWND) } == 0);
                seen.retain(|h| wins.contains(&(*h as HWND)));
                let mut need_tile = closed && sort_mode != "canvas" && read_bool_setting("AutoSortRefit", true);
                for &hwnd in &wins {
                    if seen.contains(&(hwnd as isize)) {
                        continue;
                    }
                    seen.insert(hwnd as isize);
                    println!("[AutoSort] New Roblox window detected (mode: {})", sort_mode);
                    if sort_mode == "canvas" {
                        let others: Vec<RECT> = wins.iter().filter(|o| **o != hwnd).map(|o| rbx_visible_rect(*o)).collect();
                        place_in_slot(hwnd, &others, &mut holding);
                    } else {
                        need_tile = true;
                    }
                }
                if need_tile {
                    // A new window changes the grid, so everything is re-tiled to keep it all on screen.
                    tile_all(&mut spots, &monitor_sel, &corner, &style, max_per, fixed_w, fixed_h, &mut holding, &mut seen);
                }
            }
            if !enabled {
                ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).clear();
                drag = None;
                continue;
            }

            let down = unsafe { GetAsyncKeyState(VK_LBUTTON as i32) } as u16 & 0x8000 != 0;
            let mut cur = POINT { x: 0, y: 0 };
            unsafe { GetCursorPos(&mut cur) };

            if !down {
                if let (Some((h, _, _, _)), Some((lh, lr))) = (drag, last_applied) {
                    if h != 0 && h == lh {
                        settle = Some((h, lr, std::time::Instant::now()));
                        ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).insert(h, (lr.right - lr.left, lr.bottom - lr.top));
                    }
                }
                drag = None;
                last_applied = None;
                continue;
            }
            if settle.is_some() {
                settle = None; // new press cancels the re-assert
            }

            if drag.is_none() {
                let hwnd = unsafe { GetForegroundWindow() };
                if hwnd.is_null() || !is_roblox_window(hwnd) || unsafe { IsIconic(hwnd) } != 0 || unsafe { IsZoomed(hwnd) } != 0 {
                    continue;
                }
                let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
                unsafe { GetWindowRect(hwnd, &mut r) };
                // Only start when the press lands in the border band around the window edge.
                let inside_outer = cur.x >= r.left - BORDER && cur.x <= r.right + BORDER
                    && cur.y >= r.top - BORDER && cur.y <= r.bottom + BORDER;
                let inside_inner = cur.x > r.left + BORDER && cur.x < r.right - BORDER
                    && cur.y > r.top + BORDER && cur.y < r.bottom - BORDER;
                if !inside_outer || inside_inner {
                    // Remember "pressed elsewhere" so dragging into the border later doesn't start a resize.
                    drag = Some((0, [false; 4], cur, r));
                    continue;
                }
                let edges = [
                    cur.x <= r.left + BORDER,
                    cur.x >= r.right - BORDER,
                    cur.y <= r.top + BORDER,
                    cur.y >= r.bottom - BORDER,
                ];
                drag = Some((hwnd as isize, edges, cur, r));
                continue;
            }

            if let Some((h, edges, start, r0)) = drag {
                if h == 0 {
                    continue;
                }
                let hwnd = h as HWND;
                let (dx, dy) = (cur.x - start.x, cur.y - start.y);
                let (mut l, mut t, mut r, mut b) = (r0.left, r0.top, r0.right, r0.bottom);
                if edges[0] { l += dx; }
                if edges[1] { r += dx; }
                if edges[2] { t += dy; }
                if edges[3] { b += dy; }
                if r - l < MIN_W { if edges[0] { l = r - MIN_W } else { r = l + MIN_W } }
                if b - t < MIN_H { if edges[2] { t = b - MIN_H } else { b = t + MIN_H } }
                unsafe {
                    SetWindowPos(hwnd, std::ptr::null_mut(), l, t, r - l, b - t,
                        SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
                }
                last_applied = Some((h, RECT { left: l, top: t, right: r, bottom: b }));
            }
        }
    });
}

#[cfg(windows)]
fn sync_run_on_startup(enable: bool) {
    use winreg::{enums::{HKEY_CURRENT_USER, KEY_WRITE}, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(run_key) = hkcu.open_subkey_with_flags(r"Software\Microsoft\Windows\CurrentVersion\Run", KEY_WRITE) {
        if enable {
            if let Ok(exe_path) = std::env::current_exe() {
                // Quote the path so Windows handles spaces in directory names correctly
                let path_str = format!("\"{}\"", exe_path.to_string_lossy());
                let _ = run_key.set_value("ReiyaAccountManager", &path_str);
            }
        } else {
            let _ = run_key.delete_value("ReiyaAccountManager");
        }
    }
}

// ── Single-instance guard (Windows) ──────────────────────────────────────────
/// Named event the running instance waits on. Starting Reiya again signals it,
/// and the running instance brings its window back (from the tray, minimized, or behind other windows).
#[cfg(windows)]
const SHOW_EVENT_NAME: &str = "Local\\ReiyaAccountManager_show_v1\0";

/// Ask an already-running Reiya to show its window. Returns false if no running
/// instance is listening (e.g. an older Reiya version that predates this signal).
#[cfg(windows)]
fn signal_running_instance() -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenEventW, SetEvent, EVENT_MODIFY_STATE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY};

    let name: Vec<u16> = SHOW_EVENT_NAME.encode_utf16().collect();
    let event = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr()) };
    if event.is_null() {
        return false;
    }
    // This new process was started by the user, so it may hand foreground rights
    // to the running instance; otherwise Windows would only flash its taskbar button.
    unsafe {
        AllowSetForegroundWindow(ASFW_ANY);
        let ok = SetEvent(event) != 0;
        CloseHandle(event);
        ok
    }
}

/// In the running instance: wait for "show" signals from new launches and restore the main window.
#[cfg(windows)]
fn listen_for_show_requests(app: tauri::AppHandle) {
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject, INFINITE};
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;

    let name: Vec<u16> = SHOW_EVENT_NAME.encode_utf16().collect();
    // Auto-reset event: each signal wakes the listener exactly once.
    let event = unsafe { CreateEventW(std::ptr::null(), 0, 0, name.as_ptr()) };
    if event.is_null() {
        return;
    }
    let event_addr = event as usize; // raw handles aren't Send; pass the address to the thread
    std::thread::spawn(move || loop {
        let result = unsafe { WaitForSingleObject(event_addr as *mut std::ffi::c_void, INFINITE) };
        if result != WAIT_OBJECT_0 {
            break;
        }
        show_main_window(&app);
    });
}

/// Bring the main window back: un-hide from the tray, un-minimize, and focus it.
fn show_main_window(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("main") {
        let was_hidden = !win.is_visible().unwrap_or(true);
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        if was_hidden {
            let _ = app.emit("window-restored-from-tray", ());
        }
    }
}

/// Creates a named global mutex. Returns the raw handle so the caller can keep
/// it alive for the lifetime of the process. If Reiya is already running, asks that
/// instance to show its window and exits; only an older running version that can't
/// receive that signal gets the "already running" message.
#[cfg(windows)]
fn acquire_single_instance_mutex() -> *mut std::ffi::c_void {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONWARNING, MB_OK, MB_SYSTEMMODAL,
    };

    let mutex_name: Vec<u16> = "Global\\ReiyaAccountManager_v1\0"
        .encode_utf16()
        .collect();

    let handle = unsafe { CreateMutexW(std::ptr::null(), 1, mutex_name.as_ptr()) };

    if handle.is_null() || unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        if signal_running_instance() {
            std::process::exit(0);
        }
        let title: Vec<u16> = "Reiya Account Manager\0".encode_utf16().collect();
        let msg: Vec<u16> =
            "Reiya Account Manager is already running.\0"
                .encode_utf16()
                .collect();
        unsafe {
            MessageBoxW(std::ptr::null_mut(), msg.as_ptr(), title.as_ptr(), MB_OK | MB_ICONWARNING | MB_SYSTEMMODAL);
        }
        std::process::exit(0);
    }

    handle
}

// ── Entry point ───────────────────────────────────────────────────────────────
#[derive(Deserialize, Clone)]
pub struct TrayLaunchGroup {
    id: String,
    name: String,
}

fn build_tray_menu(app: &AppHandle, groups: &[TrayLaunchGroup]) -> Result<tauri::menu::Menu<tauri::Wry>, tauri::Error> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};

    let accounts = load_stored();
    let mut menu_builder = MenuBuilder::new(app)
        .item(&MenuItemBuilder::with_id("show", "Show Reiya").build(app)?)
        .item(&PredefinedMenuItem::separator(app)?);

    if !groups.is_empty() {
        let mut group_sub = SubmenuBuilder::new(app, "Launch Groups");
        for g in groups.iter().take(12) {
            let item = MenuItemBuilder::with_id(
                format!("group_{}", g.id),
                format!("▶  {}", g.name),
            )
            .build(app)?;
            group_sub = group_sub.item(&item);
        }
        menu_builder = menu_builder.item(&group_sub.build()?);
    }

    for acc in accounts.iter().take(8) {
        let label = format!("▶  {}", acc.username);
        let item = MenuItemBuilder::with_id(
            format!("launch_{}", acc.user_id),
            label,
        )
        .build(app)?;
        menu_builder = menu_builder.item(&item);
    }

    menu_builder
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&MenuItemBuilder::with_id("tray_sort_windows", "Sort Roblox Windows").build(app)?)
        .item(&MenuItemBuilder::with_id("tray_close_all", "Close All Roblox").build(app)?)
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&MenuItemBuilder::with_id("quit", "Quit Reiya").build(app)?)
        .build()
}

#[tauri::command]
fn sync_tray_launch_groups(app: AppHandle, groups: Vec<TrayLaunchGroup>) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main_tray") {
        let menu = build_tray_menu(&app, &groups).map_err(|e| e.to_string())?;
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
// Logs panics (message + location + backtrace) to a file before the process goes down,
// so a crash that would otherwise only show up as a generic Windows fail-fast event
// leaves an actual diagnosable trace.
fn install_panic_logger() {
    std::env::set_var("RUST_BACKTRACE", "full");
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let backtrace = std::backtrace::Backtrace::force_capture();
        let entry = format!(
            "\n[{}] PANIC: {}\n{}\n",
            chrono::Utc::now().to_rfc3339(),
            info,
            backtrace
        );
        let path = data_dir().join("panic.log");
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
            use std::io::Write;
            let _ = f.write_all(entry.as_bytes());
        }
        default_hook(info);
    }));
}

// ── Account Generator ─────────────────────────────────────────────────────────

#[derive(Serialize, Clone)]
struct AccountGenProgress {
    account: u32,
    of: u32,
    status: String,
    username: Option<String>,
}

/// Ends Chrome processes left over from earlier generations. Only processes started with one of
/// the generator's own profile folders (...\\ReiyaGen\\ChromeProfiles\\...) are touched, so the
/// user's normal Chrome is never closed.
fn kill_stale_generator_chrome() -> usize {
    let mut sys = System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut killed = 0;
    for proc in sys.processes().values() {
        let ours = proc.cmd().iter().any(|a| {
            let a = a.to_string_lossy().to_ascii_lowercase().replace('/', "\\");
            a.contains("reiyagen\\chromeprofiles")
        });
        if ours && proc.kill() {
            killed += 1;
        }
    }
    if killed > 0 {
        std::thread::sleep(std::time::Duration::from_millis(1200)); // let Chrome release its profile lock
    }
    killed
}

/// Only one generation at a time: two runs would fight over the same Chrome profiles.
static GENERATING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Process id of the running generator script (0 when none) and whether the user asked to stop.
static GEN_PID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static GEN_STOP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
struct GeneratingGuard;
impl Drop for GeneratingGuard {
    fn drop(&mut self) {
        GEN_PID.store(0, std::sync::atomic::Ordering::SeqCst);
        GENERATING.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Stops the running generation: ends the script and the generator's own Chrome windows.
#[tauri::command]
fn stop_generation() {
    use std::sync::atomic::Ordering;
    GEN_STOP.store(true, Ordering::SeqCst);
    let pid = GEN_PID.load(Ordering::SeqCst);
    if pid != 0 {
        let mut cmd = std::process::Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let _ = cmd.output();
    }
    kill_stale_generator_chrome();
}

#[tauri::command]
async fn generate_accounts(
    app: tauri::AppHandle,
    count: u32,
    password: String,
    prefix: String,
) -> Result<Vec<BulkAddResult>, String> {
    use std::process::Stdio;

    if GENERATING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return Err("A generation is already running. Wait for it to finish.".into());
    }
    let _generating = GeneratingGuard;
    kill_stale_generator_chrome();

    // Enforce plan quota, cooldown and list room before touching Roblox.
    let st = generator_status(count).await;
    if st.wait_secs > 0 {
        return Err(format!(
            "You can generate again in {}. The {} plan allows {} account{} every {}.",
            format_wait(st.wait_secs),
            st.plan,
            st.per_run,
            if st.per_run == 1 { "" } else { "s" },
            generator_cooldown_label(st.plan),
        ));
    }
    if st.allowed == 0 {
        return Err(format!(
            "Your account list is full ({}/{}). Remove some accounts or upgrade your plan to generate more.",
            st.existing,
            st.limit.map(|l| l.to_string()).unwrap_or_else(|| "∞".into())
        ));
    }
    let count = st.allowed;
    use tokio::io::{AsyncBufReadExt, BufReader};
    use tokio::process::Command;

    // Installed builds ship the generator as a bundled program (Python and its libraries are
    // frozen inside it), so nothing needs installing. Dev builds fall back to the script.
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let bundled = resource_dir.join("generator").join("generate_accounts").join("generate_accounts.exe");
    let (program, script_arg): (std::path::PathBuf, Option<std::path::PathBuf>) = if bundled.exists() {
        (bundled, None)
    } else {
        let dev = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap_or_else(|| std::path::Path::new("."))
            .join("scripts")
            .join("generate_accounts.py");
        if !dev.exists() {
            return Err("The account generator is missing from this installation. Reinstall Reiya.".into());
        }
        let python = if cfg!(windows) { "python" } else { "python3" };
        (std::path::PathBuf::from(python), Some(dev))
    };
    let mut cmd = Command::new(&program);
    if let Some(script) = &script_arg {
        cmd.arg(script);
    }
    cmd.arg("--count").arg(count.to_string())
        .arg("--password").arg(&password)
        .arg("--prefix").arg(&prefix)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    // Hide the console window on Windows so it doesn't flash over the UI
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let mut child = cmd.spawn()
        .map_err(|e| format!("Could not start the account generator: {e}"))?;

    GEN_STOP.store(false, std::sync::atomic::Ordering::SeqCst);
    GEN_PID.store(child.id().unwrap_or(0), std::sync::atomic::Ordering::SeqCst);
    let stdout = child.stdout.take().ok_or("Could not capture stdout")?;
    let mut lines = BufReader::new(stdout).lines();
    let mut imported: Vec<BulkAddResult> = Vec::new();
    let mut entitlement = None;

    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        match val.get("type").and_then(|t| t.as_str()) {
            Some("progress") => {
                let _ = app.emit(
                    "account-gen-progress",
                    AccountGenProgress {
                        account: val.get("account").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        of: val.get("of").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        status: val.get("status").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        username: val.get("username").and_then(|v| v.as_str()).map(|s| s.to_string()),
                    },
                );
            }
            Some("cookie") => {
                if let Some(cookie) = val.get("cookie").and_then(|v| v.as_str()) {
                    let account = val.get("account").and_then(|v| v.as_u64()).unwrap_or(0);
                    let gen_name = val.get("username").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let _ = app.emit("account-gen-progress", AccountGenProgress {
                        account: account as u32,
                        of: count,
                        status: "Adding account to your list...".into(),
                        username: Some(gen_name.clone()),
                    });
                    // Import right away so the account shows on Home without waiting for the whole run.
                    let clean = clean_cookie(cookie);
                    let stored: Result<AccountDto, String> = if clean.is_empty() {
                        Err("Empty or invalid cookie".into())
                    } else {
                        match fetch_user_info(&clean).await {
                            Ok((user, rotated)) => store_validated_account(user, rotated.unwrap_or(clean), true, None, &mut entitlement).await,
                            Err(err) => Err(err),
                        }
                    };
                    match stored {
                        Ok(acc) => {
                            // Keep the generated password with the account so it is never lost.
                            let _ = save_account_password(acc.user_id, password.clone());
                            let _ = app.emit("account-gen-cookie", serde_json::json!({
                                "account": account,
                                "username": acc.username,
                                "user_id": acc.user_id,
                                "display_name": acc.display_name,
                                "avatar_url": acc.avatar_url,
                            }));
                            let _ = app.emit("accounts-updated", ());
                            record_generated_account(st.per_run, st.cooldown_secs);
                            imported.push(BulkAddResult {
                                preview: String::new(),
                                success: true,
                                username: Some(acc.username),
                                error: None,
                            });
                        }
                        Err(error) => {
                            let _ = app.emit("account-gen-error", serde_json::json!({
                                "account": account,
                                "username": gen_name,
                                "message": format!("Account was created but could not be added to your list: {error}"),
                            }));
                            imported.push(BulkAddResult {
                                preview: String::new(),
                                success: false,
                                username: None,
                                error: Some(error),
                            });
                        }
                    }
                }
            }
            Some("error") => {
                let _ = app.emit("account-gen-error", serde_json::json!({
                    "account": val.get("account").and_then(|v| v.as_u64()).unwrap_or(0),
                    "username": val.get("username").and_then(|v| v.as_str()).unwrap_or(""),
                    "message": val.get("message").and_then(|v| v.as_str()).unwrap_or("Unknown error"),
                }));
            }
            _ => {}
        }
    }

    let _ = child.wait().await;
    if GEN_STOP.swap(false, std::sync::atomic::Ordering::SeqCst) {
        return Err("Generation stopped.".into());
    }
    Ok(imported)
}

pub fn run() {
    install_panic_logger();

    // Started as the update window: show only that, without loading any of Reiya.
    if let Some(job) = updater::update_job_from_args(std::env::args().skip(1)) {
        updater::run_update_window(job);
        return;
    }
    let _ = fs::remove_dir_all(updater::updater_dir()); // left over from the last update

    // Prevent multiple instances — shows a dialog and exits if one is already open.
    #[cfg(windows)]
    let _instance_mutex = acquire_single_instance_mutex();

    let context = tauri::generate_context!();
    #[cfg(windows)]
    {
        if let Err(error) = storage_paths::migrate_windows_data(&context.config().identifier) {
            use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
            let title: Vec<u16> = "Reiya Account Manager\0".encode_utf16().collect();
            let message: Vec<u16> = format!("Reiya could not move its saved data. Close any Reiya and Roblox windows and try again.\n\n{error}\0")
                .encode_utf16().collect();
            unsafe { MessageBoxW(std::ptr::null_mut(), message.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR); }
            return;
        }
        migrate_bootstrapper_protocol();
    }

    if premium::apply_pending_restore().is_err() { eprintln!("Premium restore failed; original data retained"); }
    recover_damaged_accounts();
    recover_interrupted_rekey();
    migrate_legacy_encryption();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(SessionTracker(std::sync::Arc::new(Mutex::new(load_session_tracker_data()))))
        .manage(MultiState::new(load_multi_instance_from_settings()))
        .manage(DiscordRpcHolder(Mutex::new(None)))
        .manage(DiscordRpcPage(Arc::new(Mutex::new("Home".to_string()))))
        .setup(|app| {
            // ── Re-opening Reiya brings back this window instead of a second copy ──
            #[cfg(windows)]
            listen_for_show_requests(app.handle().clone());

            #[cfg(windows)]
            start_roblox_free_resize(app.handle().clone());

            performance::start(app.handle().clone());

            // ── System tray ───────────────────────────────────────────────
            {
                use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
                use tauri::Manager;

                let menu = build_tray_menu(app.handle(), &[])?;

                TrayIconBuilder::with_id("main_tray")
                    .icon(app.default_window_icon().unwrap().clone())
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .tooltip("Reiya Account Manager")
                    .on_menu_event(move |app, event| {
                        let id = event.id().as_ref();
                        if id == "show" {
                            show_main_window(app);
                        } else if id == "quit" {
                            app.exit(0);
                        } else if id == "tray_sort_windows" {
                            rbx_sort_now();
                        } else if id == "tray_close_all" {
                            let app_kill = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let _ = sessions::kill_all_sessions(app_kill).await;
                            });
                        } else if let Some(group_id) = id.strip_prefix("group_") {
                            let _ = app.emit("tray-launch-group", group_id.to_string());
                        } else if let Some(uid_str) = id.strip_prefix("launch_") {
                            if let Ok(uid) = uid_str.parse::<i64>() {
                                let _ = app.emit("tray-account-selected", uid);
                                show_main_window(app);
                            }
                        }
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                            if let Some(win) = tray.app_handle().get_webview_window("main") {
                                // Visible and not minimized → hide to tray; otherwise bring it back.
                                if win.is_visible().unwrap_or(false) && !win.is_minimized().unwrap_or(false) {
                                    let _ = win.hide();
                                } else {
                                    show_main_window(tray.app_handle());
                                }
                            }
                        }
                    })
                    .build(app)?;
            }

            // ── Close-to-tray for main window ─────────────────────────────
            {
                use tauri::Manager;
                if let Some(win) = app.get_webview_window("main") {
                    let win_clone = win.clone();
                    win.on_window_event(move |event| {
                        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                            if read_bool_setting("MinimizeToTray", true) {
                                api.prevent_close();
                                let _ = win_clone.hide();
                            }
                        }
                    });
                }
            }

            // ── Refresh Run-on-Startup registry entry on every boot ────────
            // This ensures the registry always points to the current exe path
            // even after reinstalls or updates that move the binary.
            #[cfg(windows)]
            {
                sync_run_on_startup(read_bool_setting("RunOnStartup", false));
            }

            sessions::start_watchdog(app.handle().clone());
            daily_backup::start();

            let app_handle_cookie = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                // Start the timer at launch so this periodic pass doesn't collide with
                // the UI's startup health check and double-hit Roblox at t=0.
                let mut last_check = std::time::Instant::now();
                loop {
                    let enabled = read_bool_setting("CookieHealthMonitorEnabled", true);
                    let interval_mins = read_usize_setting("CookieHealthIntervalMinutes", 60).clamp(5, 10_080) as u64;

                    let should_check = enabled
                        && last_check.elapsed() >= std::time::Duration::from_secs(interval_mins * 60);

                    if should_check {
                        last_check = std::time::Instant::now();

                        let accounts = load_stored();
                        let mut changed = false;

                        for checked in accounts.iter().filter(|account| account.cookie_status == "Valid") {
                            let Ok(cookie) = decrypt_cookie(&checked.encrypted_cookie) else { continue; };
                            let outcome = check_login(Some(checked.user_id), &cookie).await;
                            // Space the checks out so Roblox doesn't rate-limit them.
                            tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                            let (new_status, reason, rotated) = match outcome {
                                LoginCheck::Valid { rotated } => ("Valid", None, rotated),
                                LoginCheck::Expired { detail } => ("Expired", Some(detail), None),
                                LoginCheck::Banned { detail } => ("Banned", Some(detail), None),
                                // Transient error from Roblox: leave the account as it is.
                                LoginCheck::Failed { .. } => continue,
                            };
                            let Ok((updated, true)) = commit_cookie_validation(checked, new_status, reason.clone(), rotated.as_deref())
                                else { continue; };
                            changed = true;
                            if new_status == "Valid" {
                                sync_validated_account(&updated, rotated.unwrap_or(cookie));
                            } else if new_status == "Banned" {
                                let detail = reason.unwrap_or_else(|| "Account is banned or moderated.".into());
                                append_event(EventEntry {
                                    timestamp: Utc::now().to_rfc3339(),
                                    kind: "account_banned".into(),
                                    user_id: Some(updated.user_id),
                                    username: Some(updated.username.clone()),
                                    avatar_url: Some(updated.avatar_url.clone()),
                                    detail: format!("'{}' — {} (background health check)", updated.username, detail),
                                });
                                alerts::send_notification(&app_handle_cookie, "Account moderated", &format!("{}: {}", updated.username, detail));
                                alerts::play_alert();
                                alerts::notify_webhook(format!("**{}** was flagged as banned/moderated: {}", updated.username, detail));
                            } else {
                                append_event(EventEntry {
                                    timestamp: Utc::now().to_rfc3339(),
                                    kind: "cookie_expired".into(),
                                    user_id: Some(updated.user_id),
                                    username: Some(updated.username.clone()),
                                    avatar_url: Some(updated.avatar_url.clone()),
                                    detail: format!("Cookie for '{}' has expired (background health check)", updated.username),
                                });
                                alerts::send_notification(&app_handle_cookie, "Login expired", &format!("{} needs to log in again.", updated.username));
                                alerts::play_alert();
                                alerts::notify_webhook(format!("The login of **{}** has expired.", updated.username));
                            }
                        }

                        if changed {
                            let _ = app_handle_cookie.emit("accounts-updated", ());
                        }
                    }

                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            generate_accounts,
            stop_generation,
            get_generator_status,
            premium::premium_refund_check, premium::premium_refund_ack, premium::premium_activate, premium::premium_status, premium::premium_backup,
            premium::premium_backups, premium::premium_restore, premium::premium_restore_preferences, premium::premium_restart, premium::premium_deactivate,
            performance::get_performance, performance::save_performance, performance::performance_status,
            performance::performance_pc, performance::performance_window, performance::performance_previews,
            performance::performance_trim_now, performance::performance_mute_alts,
            rbx_sort_now, rbx_sorted,
            get_accounts,
            add_account,
            add_accounts_bulk,
            remove_account,
            undo_remove_accounts,
            toggle_favorite,
            validate_cookie,
            launch_account,
            sessions::get_live_sessions,
            sessions::kill_session,
            sessions::rejoin_session,
            sessions::kill_all_sessions,
            fetch_thumbnails,
            fetch_place_thumbnails,
            get_event_log,
            get_session_history,
            open_login_window,
            open_moderation_window,
            sync_tray_launch_groups,
            set_display_name,
            change_password,
            sign_out_all_sessions,
            send_friend_request,
            block_user,
            search_roblox_games,
            resolve_player_server,
            find_lowest_server,
            fetch_active_servers,
            fetch_place_details,
            get_multi_instance,
            get_roblox_windows,
            rbx_style_preview,
            rbx_tile_preview,
            get_monitors,
            set_roblox_window_rect,
            set_multi_instance,
            get_favorites,
            get_recent_games,
            save_favorites,
            set_private_server,
            remove_recent_game,
            add_recent_game,
            get_settings,
            save_settings,
            get_account_cookie,
            save_account_password,
            set_account_group,
            update_account_notes,
            check_account_health,
            verify_pin,
            vault::get_security_mode,
            vault::is_vault_unlocked,
            vault::setup_password_lock,
            vault::unlock_vault,
            vault::switch_to_default_encryption,
            vault::reset_vault,
            alerts::test_discord_webhook,
            daily_backup::list_daily_backups,
            daily_backup::restore_daily_backup,
            backup::export_accounts,
            save_wrapped_poster,
            get_free_account_limit,
            backup::import_accounts,
            backup::preview_account_import,
            backup::commit_account_import,
            backup::discard_account_import,
            updater::check_for_update,
            updater::start_update,
            updater::download_update,
            updater::cancel_update_download,
            updater::get_pending_update,
            updater::install_pending_update,
            updater::get_app_version,
            updater::take_update_failure_marker,
            edit_account,
            bulk_apply_launch_preset,
            copy_account_password,
            bootstrapper_check_update,
            bootstrapper_get_status,
            bootstrapper_install,
            bootstrapper_register_protocol,
            get_fastflags,
            save_fastflags,
            get_fastflag_presets,
            start_discord_rpc,
            stop_discord_rpc,
            update_discord_rpc,
            clear_game_rpc,
            detect_roblox_installs,
            get_launcher_preference,
            set_launcher_preference,
            get_launch_diagnostics,
            get_auto_update_preference,
            set_auto_update_preference,
            get_roblox_deploy_history,
            list_installed_roblox_versions,
            use_installed_roblox_version,
            set_installed_roblox_version_label,
            open_installed_roblox_version_folder,
            delete_installed_roblox_version,
            repair_installed_roblox_version,
            login_with_credentials,
            submit_rating,
            get_rating_stats,
            send_heartbeat,
            get_live_count,
        ])
        .build(context)
        .expect("error while running tauri application")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                performance::release_all();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{rbx_spot_order, SpotKey::Account};

    #[test]
    #[cfg(windows)]
    fn windows_are_split_between_monitors_or_fill_one_first() {
        use windows_sys::Win32::Foundation::RECT;
        let areas = [RECT { left: 0, top: 0, right: 1920, bottom: 1040 }, RECT { left: 1920, top: 0, right: 3000, bottom: 1872 }];
        let second = |n, cap| rbx_tile_layout("grid", &areas, n, cap, false, false, 350, 335).iter().filter(|c| c.0 >= 1920).count();
        assert_eq!((second(1, 0), second(3, 0), second(4, 0), second(3, 6), second(8, 6)), (0, 1, 2, 0, 2));
    }

    #[test]
    fn removed_accounts_come_back_in_their_place_and_only_once() {
        let _dir = test_support::TempAppData::new();
        let ids = || load_stored().iter().map(|a| a.user_id).collect::<Vec<_>>();
        let list: Vec<_> = (9001..=9005).map(|id| test_support::account(id, "c")).collect();
        write_stored_unlocked(&list).unwrap();
        for id in [9002, 9003, 9005] { remove_account(id).unwrap(); }
        assert_eq!(ids(), [9001, 9004]);

        let undo = |ids: &[i64]| tauri::async_runtime::block_on(restore_removed_accounts(ids));
        assert_eq!(undo(&[9002, 9003, 9005]), Ok(3));
        assert_eq!(ids(), [9001, 9002, 9003, 9004, 9005]);
        assert_eq!(decrypt_cookie(&load_stored()[1].encrypted_cookie).as_deref(), Ok("c"), "the login comes back too");
        assert!(undo(&[9002]).is_err(), "a second undo has nothing left to restore");

        // Added again by hand in the meantime: undo must not make a second copy.
        remove_account(9004).unwrap();
        let mut again = load_stored();
        again.push(test_support::account(9004, "new"));
        write_stored_unlocked(&again).unwrap();
        assert_eq!(undo(&[9004]), Ok(0));
        assert_eq!(ids().iter().filter(|&&id| id == 9004).count(), 1);
    }

    #[test]
    fn only_a_refused_login_counts_as_expired() {
        let status = |code| ticket_refused(reqwest::StatusCode::from_u16(code).unwrap());
        assert_eq!(status(401), LOGIN_EXPIRED);
        for code in [403, 429, 500, 503] { assert_ne!(status(code), LOGIN_EXPIRED); }
    }

    #[test]
    fn moderation_payloads_and_validation_reasons_are_parsed_and_persisted() {
        use super::*;
        assert_eq!(format_moderation_payload(&serde_json::json!({})), None);
        assert_eq!(format_moderation_payload(&serde_json::json!({"punishmentId": 0})), None);
        assert_eq!(
            format_moderation_payload(&serde_json::json!({
                "punishedUserId": 12345,
                "punishmentId": 0,
                "punishmentTypeDescription": "None"
            })),
            None
        );
        assert_eq!(
            format_moderation_payload(&serde_json::json!({
                "punishmentId": 123,
                "punishmentTypeDescription": "Ban 1 Day",
                "isReactivated": true
            })),
            None
        );
        let ban = format_moderation_payload(&serde_json::json!({
            "punishmentId": 123,
            "punishmentTypeDescription": "Ban 1 Day",
            "messageToUser": "Harassment",
            "endDate": "2026-12-31T12:00:00Z"
        })).unwrap();
        assert!(ban.contains("Ban 1 Day") && ban.contains("2026-12-31") && ban.contains("Harassment"));
        assert!(body_mentions_moderation(r#"{"errors":[{"code":0,"message":"User is moderated"}]}"#));
        assert!(!body_mentions_moderation(r#"{"errors":[{"code":0,"message":"Token Validation Failed"}]}"#));
        assert!(!body_mentions_moderation(r#"<html><body>Access not approved: IP banned</body></html>"#));

        let _dir = test_support::TempAppData::new();
        let acc = test_support::account(777, "secret-cookie");
        write_stored_unlocked(std::slice::from_ref(&acc)).unwrap();

        let (saved, applied) = commit_cookie_validation(
            &acc,
            "Banned",
            Some("Account moderated (Ban 1 Day)".into()),
            None,
        ).unwrap();
        assert!(applied);
        assert_eq!(saved.cookie_status, "Banned");
        assert_eq!(saved.status_reason.as_deref(), Some("Account moderated (Ban 1 Day)"));

        let (revalid, applied2) = commit_cookie_validation(&saved, "Valid", None, None).unwrap();
        assert!(applied2);
        assert_eq!(revalid.cookie_status, "Valid");
        assert_eq!(revalid.status_reason, None);
    }

    #[test]
    fn a_relaunched_account_returns_to_its_spot_and_main_is_left_alone() {
        let mut ranks = Vec::new();
        let first = [(30, Account(3)), (10, Account(1)), (20, Account(2))];
        assert_eq!(rbx_spot_order(&first, &mut ranks, None), [30, 10, 20]);
        assert_eq!(rbx_spot_order(&[(10, Account(1)), (20, Account(2))], &mut ranks, None), [10, 20]);
        // Account 3 comes back in a new window and takes the first spot again.
        assert_eq!(rbx_spot_order(&[(10, Account(1)), (20, Account(2)), (99, Account(3))], &mut ranks, None), [99, 10, 20]);
        assert_eq!(rbx_spot_order(&first, &mut ranks, Some(1)), [30, 20]);
    }

    #[test]
    fn account_edits_never_replace_a_list_that_cannot_be_read() {
        use super::*;
        let _dir = test_support::TempAppData::new();
        write_stored_unlocked(&[test_support::account(1, "one")]).unwrap();
        write_stored_unlocked(&[test_support::account(1, "one"), test_support::account(2, "two")]).unwrap();
        assert!(toggle_favorite(1).unwrap().is_favorite);
        assert!(toggle_favorite(99).is_err());
        set_account_group(1, Some(" Alts ".into())).unwrap();
        assert_eq!(load_stored()[0].group.as_deref(), Some("Alts"));
        set_account_group(1, None).unwrap();
        assert_eq!(load_stored()[0].group, None);

        fs::write(accounts_path(), "[{ \"user_id\": 1, ").unwrap();
        assert!(toggle_favorite(1).is_err());
        assert!(update_account_notes(1, "x".into()).is_err());
        assert_eq!(fs::read_to_string(accounts_path()).unwrap(), "[{ \"user_id\": 1, ");
        recover_damaged_accounts();
        assert_eq!(load_stored().len(), 2, "the last good copy comes back");
    }

    #[test]
    fn writes_at_the_same_time_leave_one_complete_file() {
        let _dir = super::test_support::TempAppData::new();
        let path = super::data_dir().join("busy.txt");
        std::thread::scope(|s| {
            for i in 0..8u8 {
                let path = &path;
                s.spawn(move || for _ in 0..10 { let _ = super::atomic_write(path, vec![b'a' + i; 5000]); });
            }
        });
        let bytes = std::fs::read(&path).unwrap();
        assert!(bytes.len() == 5000 && bytes.iter().all(|b| *b == bytes[0]));
        assert!(std::fs::read_dir(super::data_dir()).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".tmp")));
    }

    #[test]
    fn cooldowns_hosts_and_package_checksums() {
        use super::*;
        let now = Utc::now();
        let ago = |s| Some(now - chrono::Duration::seconds(s));
        assert_eq!(cooldown_left(ago(10), 60, now), 50);
        assert_eq!(cooldown_left(ago(61), 60, now), 0);
        assert_eq!((cooldown_left(ago(1), -1, now), cooldown_left(ago(1), 0, now), cooldown_left(None, 60, now)), (0, 0, 0));
        assert!(is_roblox_host("roblox.com") && is_roblox_host("www.roblox.com") && !is_roblox_host("evilroblox.com"));
        assert!(verify_package("a.zip", "5D41402ABC4B2A76B9719D911017C592", b"hello").is_ok());
        assert!(verify_package("a.zip", "5d41402abc4b2a76b9719d911017c592", b"hellp").is_err());
    }

    #[test]
    fn only_successful_accounts_use_the_generator_quota() {
        let now = chrono::Utc::now();
        let usage = |used, secs_ago| {
            super::generator_usage(Some((now - chrono::Duration::seconds(secs_ago), used)), 5, 100, now)
        };
        assert_eq!(usage(Some(1), 10), (1, 0)); // 1 of 5 succeeded: 4 still available
        assert_eq!(usage(Some(5), 10), (5, 90)); // quota used up
        assert_eq!(usage(Some(5), 100), (0, 0)); // cooldown over
        assert_eq!(usage(None, 10), (5, 90)); // state from an older version
    }


    #[test]
    fn account_capacity_counts_only_new_user_ids() {
        use super::exceeds_account_limit;
        let limit = 10;

        assert!(!exceeds_account_limit(1..10, &[10, 10], limit));
        assert!(exceeds_account_limit(1..10, &[10, 11], limit));
        assert!(exceeds_account_limit(1..=10, &[11], limit));
        assert!(!exceeds_account_limit(1..=10, &[3, 3], limit));
        // Already over the limit (e.g. after the Free limit dropped): existing accounts stay, no new ones
        assert!(!exceeds_account_limit(1..=15, &[3, 8], limit));
        assert!(exceeds_account_limit(1..=15, &[16], limit));
        assert!(!exceeds_account_limit((1..10).chain([1, 2]), &[10], limit));
    }

    #[test]
    fn plans_have_the_right_account_limits() {
        use super::{normalize_plan, plan_account_limit};

        assert_eq!(plan_account_limit(normalize_plan(false, Some("business"))), 20);
        assert_eq!(plan_account_limit(normalize_plan(true, Some("pro"))), 50);
        assert_eq!(plan_account_limit(normalize_plan(true, Some(" PRO "))), 50);
        assert_eq!(plan_account_limit(normalize_plan(true, Some("business"))), usize::MAX);
        // Premium sold before plans existed (no plan from the server) counts as Business
        assert_eq!(plan_account_limit(normalize_plan(true, None)), usize::MAX);
        assert_eq!(plan_account_limit(normalize_plan(true, Some("unknown"))), usize::MAX);
        assert!(super::plan_account_limit_json("business").is_null());
    }

    use super::*;

    #[test]
    fn staged_install_rejects_partial_download_and_publishes_complete_build() {
        let root = BootstrapperStaging(std::env::temp_dir().join(format!("reiya-install-test-{:016x}", rand::random::<u64>())));
        fs::create_dir(&root.0).unwrap();
        let stage = BootstrapperStaging(root.0.join("stage"));
        let destination = root.0.join("version");
        fs::create_dir(&stage.0).unwrap();
        fs::create_dir(&destination).unwrap();
        fs::write(destination.join("old-file"), b"old").unwrap();
        fs::write(stage.0.join("RobloxPlayerBeta.exe"), b"player").unwrap();

        assert!(stage.publish(&destination).is_err());
        assert!(destination.join("old-file").is_file());
        assert!(!destination.join(INSTALL_COMPLETE).exists());

        fs::write(stage.0.join("RobloxPlayerBeta.dll"), b"client").unwrap();
        for directory in ["content", "PlatformContent", "ExtraContent"] {
            let directory = stage.0.join(directory);
            fs::create_dir(&directory).unwrap();
            fs::write(directory.join("fixture"), b"data").unwrap();
        }

        fs::write(stage.0.join("AppSettings.xml"), b"<Settings/>").unwrap();
        stage.publish(&destination).unwrap();
        assert!(destination.join(INSTALL_COMPLETE).is_file());
        assert!(!destination.join("old-file").exists());
        assert!(!stage.0.exists());
    }

    #[tokio::test]
    #[ignore = "Uses a real saved account and calls Roblox; run manually with --ignored"]
    async fn test_get_auth_ticket() {
        let accounts = load_stored();
        let valid_acc = accounts.iter().find(|a| a.cookie_status == "Valid");
        if let Some(acc) = valid_acc {
            let cookie = decrypt_cookie(&acc.encrypted_cookie).expect("Decrypt failed");
            println!("Testing get_auth_ticket for {}", acc.username);

            let client = reqwest::Client::builder()
                .user_agent("RobloxAccountManagerCore")
                .build()
                .unwrap();

            let resp = client
                .post("https://auth.roblox.com/v1/authentication-ticket")
                .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
                .header("Referer", "https://www.roblox.com/")
                .header("Content-Type", "application/json")
                .body("")
                .send()
                .await
                .unwrap();

            println!("First response status: {}", resp.status());

            let csrf = resp
                .headers()
                .get("x-csrf-token")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());


            if let Some(csrf_token) = csrf {
                let resp2 = client
                    .post("https://auth.roblox.com/v1/authentication-ticket")
                    .header("Cookie", format!(".ROBLOSECURITY={}", cookie))
                    .header("Referer", "https://www.roblox.com/")
                    .header("x-csrf-token", csrf_token)
                    .header("Content-Type", "application/json")
                    .body("")
                    .send()
                    .await
                    .unwrap();

                println!("Second response status: {}", resp2.status());
            }
        } else {
            println!("No valid accounts found to test.");
        }
    }

    #[tokio::test]
    #[ignore = "Launches a real Roblox client with a real saved account; run manually with --ignored"]
    async fn test_manual_launch() {
        let accounts = load_stored();
        let acc = accounts.iter().find(|a| a.cookie_status == "Valid")
            .expect("No valid account found to test launch");
        println!("Launching with account: {}", acc.username);
        let cookie = decrypt_cookie(&acc.encrypted_cookie).expect("Decrypt failed");
        let (ticket, _) = get_auth_ticket(&cookie).await.expect("Failed to get ticket");
        println!("Ticket length: {}", ticket.len());

        let timestamp = chrono::Utc::now().timestamp_millis().to_string();
        let browser_tracker_id = 9876543210u64;
        let place_id = "97598239454123"; // Grow a Garden 2
        let launcher_url = format!(
            "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGame&placeId={}&isPlayTogetherGame=false",
            place_id
        );
        let encoded_url = urlencoding::encode(&launcher_url).into_owned();

        let launch_args = format!(
            "roblox-player:1+launchmode:play+gameinfo:{}+launchtime:{}+platform:Windows+placelauncherurl:{}+browserTrackerId:{}",
            ticket, timestamp, encoded_url, browser_tracker_id
        );

        let installed_ver = read_installed_version().expect("Reiya version not installed");
        let exe = version_dir(&installed_ver).join("RobloxPlayerBeta.exe");
        println!("Executable: {}", exe.display());

        let mut cmd = std::process::Command::new(&exe);
        cmd.current_dir(exe.parent().unwrap());
        cmd.arg(&launch_args);

        let output = cmd.output().expect("Failed to execute RobloxPlayerBeta.exe");
        println!("Exit status: {:?}", output.status);
        println!("Exit code: {:?}", output.status.code());
        println!("Stdout: {}", String::from_utf8_lossy(&output.stdout));
        println!("Stderr: {}", String::from_utf8_lossy(&output.stderr));
    }

    #[test]
    fn legacy_account_formats_still_parse() {
        // PascalCase keys and nulls come from the original C# app's accounts.json.
        let json = r#"[{"UserId":42,"Username":"alice","DisplayName":null,"EncryptedCookie":"abc","IsFavorite":true,"Tags":["a","b"]}]"#;
        let accounts: Vec<StoredAccount> = serde_json::from_str(json).unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].user_id, 42);
        assert_eq!(accounts[0].display_name, "");
        assert!(accounts[0].is_favorite);
        assert_eq!(accounts[0].tags, vec!["a", "b"]);
        assert!(accounts[0].password.is_none());
    }

    #[test]
    fn version_comparison_is_numeric_not_lexical() {
        assert!(updater::version_is_newer("1.10.0", "1.9.9"));
        assert!(updater::version_is_newer("v2.0.0", "1.99.99"));
        assert!(!updater::version_is_newer("1.1.19", "1.1.19"));
        assert!(!updater::version_is_newer("1.1.18", "1.1.19"));
    }

    #[test]
    #[ignore = "Reads the real session_history.json on this machine; run manually with --ignored"]
    fn test_parse_session_history() {
        let path = session_history_path();
        println!("Session history path: {:?}", path);
        let s = fs::read_to_string(&path).expect("Could not read session_history.json");

        let bytes = s.as_bytes();
        println!("First 20 bytes of session_history.json: {:?}", &bytes[..std::cmp::min(20, bytes.len())]);

        let clean = s.strip_prefix("\u{feff}").unwrap_or(&s);
        let res: Result<Vec<SessionRecord>, _> = serde_json::from_str(clean);
        match res {
            Ok(hist) => {
                println!("Successfully parsed {} history entries", hist.len());
            }
            Err(e) => {
                panic!("Failed to parse session history: {}", e);
            }
        }
    }

    #[test]
    fn test_extract_browser_tracker_id() {
        // Test split arguments
        let cmd1 = vec![
            "C:\\Roblox\\RobloxPlayerBeta.exe".to_string(),
            "-b".to_string(),
            "123456789".to_string(),
            "-t".to_string(),
            "987654321".to_string(),
        ];
        assert_eq!(extract_browser_tracker_id(&cmd1), Some(123456789));

        // Test space-joined arguments (single string in cmd[0])
        let cmd2 = vec![
            "\"C:\\Roblox\\RobloxPlayerBeta.exe\" -b 9876543210 -t 111".to_string()
        ];
        assert_eq!(extract_browser_tracker_id(&cmd2), Some(9876543210));

        // Test browserTrackerId format
        let cmd3 = vec![
            "roblox-player:1+launchmode:play+browserTrackerId:55555+launchtime:222".to_string()
        ];
        assert_eq!(extract_browser_tracker_id(&cmd3), Some(55555));

        // Test browserTrackerId with equals
        let cmd4 = vec![
            "roblox-player:1+launchmode:play+browserTrackerId=77777".to_string()
        ];
        assert_eq!(extract_browser_tracker_id(&cmd4), Some(77777));

        // Test avoid matching prefix words like -bootstrap
        let cmd5 = vec![
            "-bootstrap".to_string(),
            "1234".to_string(),
            "-b".to_string(),
            "6666".to_string()
        ];
        assert_eq!(extract_browser_tracker_id(&cmd5), Some(6666));

        // Test no tracker ID
        let cmd6 = vec![
            "C:\\Roblox\\RobloxPlayerBeta.exe".to_string(),
            "-t".to_string(),
            "9999".to_string(),
        ];
        assert_eq!(extract_browser_tracker_id(&cmd6), None);
    }
}

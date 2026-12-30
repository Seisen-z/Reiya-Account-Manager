//! Performance: launch tuning (FPS cap, graphics, FastFlags), per-client CPU and memory
//! limits, the Tuner, anti-AFK and the live "now playing" data.
//!
//! The preset values, the fair-share budget and the per-client estimates come from RoALT
//! (MIT, (c) 2026 inspectsoftware) — see THIRD_PARTY_NOTICES.md.
//!
//! Nothing here touches a Roblox process unless the matching option is switched on.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

/// Settings live in their own file so the Settings page, which saves settings.json as a
/// whole object, can never overwrite them with a stale copy.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Perf {
    pub fps_cap: u16,
    pub low_graphics: bool,
    pub lighter_rendering: bool,
    pub msaa: String,
    pub texture: String,
    pub render_mode: String,
    pub gray_sky: bool,
    pub no_grass: bool,
    pub lowest_quality: bool,
    pub pause_lighting: bool,
    pub minimize_on_launch: bool,
    pub tiny_on_launch: bool,
    pub tiny_width: u32,
    pub tiny_height: u32,
    pub tuner: String,
    pub aim: String,
    pub main_user_id: Option<i64>,
    pub adaptive: bool,
    pub background_cpu_cap: u8,
    pub background_eco: bool,
    pub fair_cap: bool,
    pub load_shield: bool,
    pub spread_cores: bool,
    pub trim_every_min: u16,
    pub throttle_above_mb: u32,
    pub throttle_cpu_cap: u8,
    pub restart_above_mb: u32,
    pub close_newest_percent: u8,
    pub anti_afk: bool,
    pub anti_afk_min: u16,
    pub auto_mute_alts: bool,
    pub global_hotkeys: bool,
}

impl Default for Perf {
    fn default() -> Self {
        Perf {
            fps_cap: 0, low_graphics: false, lighter_rendering: false,
            msaa: "x1".into(), texture: "lowest".into(), render_mode: "default".into(),
            gray_sky: false, no_grass: true, lowest_quality: true, pause_lighting: false,
            minimize_on_launch: false, tiny_on_launch: false, tiny_width: 320, tiny_height: 240,
            tuner: "off".into(), aim: "balanced".into(), main_user_id: None,
            adaptive: false, background_cpu_cap: 25, background_eco: true,
            fair_cap: false, load_shield: false, spread_cores: false,
            trim_every_min: 0, throttle_above_mb: 0, throttle_cpu_cap: 10, restart_above_mb: 0,
            close_newest_percent: 0, anti_afk: false, anti_afk_min: 15,
            auto_mute_alts: false, global_hotkeys: true,
        }
    }
}

fn settings_path() -> PathBuf { super::data_dir().join("performance.json") }
fn kept_path() -> PathBuf { super::data_dir().join("roblox-graphics-backup.json") }

static CURRENT: Mutex<Option<Perf>> = Mutex::new(None);

pub fn current() -> Perf {
    let mut cached = CURRENT.lock().unwrap_or_else(|e| e.into_inner());
    cached.get_or_insert_with(|| {
        std::fs::read_to_string(settings_path()).ok()
            .and_then(|s| serde_json::from_str(super::clean_bom(&s)).ok())
            .unwrap_or_default()
    }).clone()
}

#[tauri::command]
pub fn get_performance() -> Perf { current() }

#[tauri::command]
pub fn save_performance(mut settings: Perf) -> Result<Perf, String> {
    let prev = current();
    settings.fps_cap = if settings.fps_cap == 0 { 0 } else { settings.fps_cap.clamp(5, 360) };
    settings.background_cpu_cap = settings.background_cpu_cap.clamp(5, 100);
    settings.throttle_cpu_cap = settings.throttle_cpu_cap.clamp(5, 100);
    settings.tiny_width = settings.tiny_width.clamp(120, 1280);
    settings.tiny_height = settings.tiny_height.clamp(90, 720);
    settings.anti_afk_min = settings.anti_afk_min.clamp(1, 19);
    if settings.close_newest_percent > 0 {
        settings.close_newest_percent = settings.close_newest_percent.clamp(50, 99);
    }
    let json = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    super::atomic_write(&settings_path(), json).map_err(|e| e.to_string())?;
    *CURRENT.lock().unwrap_or_else(|e| e.into_inner()) = Some(settings.clone());
    super::sync_fastflags_to_all_launchers();
    #[cfg(windows)]
    if settings.auto_mute_alts && !prev.auto_mute_alts {
        std::thread::spawn(|| { let _ = performance_mute_alts(true); });
    }
    #[cfg(not(windows))]
    let _ = prev;
    Ok(settings)
}

// ── FastFlags ────────────────────────────────────────────────────────────────

fn render_flags(p: &Perf) -> Vec<(&'static str, &'static str)> {
    if !p.lighter_rendering {
        return Vec::new();
    }
    let mut f = vec![
        ("DFIntCSGLevelOfDetailSwitchingDistance", "0"),
        ("DFIntCSGLevelOfDetailSwitchingDistanceL12", "0"),
        ("DFIntCSGLevelOfDetailSwitchingDistanceL23", "0"),
        ("DFIntCSGLevelOfDetailSwitchingDistanceL34", "0"),
    ];
    match p.msaa.as_str() {
        "x1" => f.push(("FIntDebugForceMSAASamples", "1")),
        "x2" => f.push(("FIntDebugForceMSAASamples", "2")),
        "x4" => f.push(("FIntDebugForceMSAASamples", "4")),
        _ => {}
    }
    let level = match p.texture.as_str() {
        "lowest" => Some("0"), "low" => Some("1"), "medium" => Some("2"), "high" => Some("3"), _ => None,
    };
    if let Some(level) = level {
        f.push(("DFFlagTextureQualityOverrideEnabled", "True"));
        f.push(("DFIntTextureQualityOverride", level));
    }
    match p.render_mode.as_str() {
        "d3d11" => f.push(("FFlagDebugGraphicsPreferD3D11", "True")),
        "vulkan" => f.push(("FFlagDebugGraphicsPreferVulkan", "True")),
        "opengl" => f.push(("FFlagDebugGraphicsPreferOpenGL", "True")),
        _ => {}
    }
    if p.gray_sky { f.push(("FFlagDebugSkyGray", "True")); }
    if p.no_grass {
        f.push(("FIntFRMMinGrassDistance", "0"));
        f.push(("FIntFRMMaxGrassDistance", "0"));
    }
    if p.lowest_quality { f.push(("DFIntDebugFRMQualityLevelOverride", "1")); }
    if p.pause_lighting { f.push(("DFFlagDebugPauseVoxelizer", "True")); }
    f
}

/// The user's own fastflags.json with the lighter-rendering flags layered on top.
pub fn merged_flags(own: String) -> String {
    let flags = render_flags(&current());
    if flags.is_empty() {
        return own;
    }
    let mut map: serde_json::Map<String, serde_json::Value> = if own.trim().is_empty() {
        Default::default()
    } else {
        match serde_json::from_str(&own) {
            Ok(map) => map,
            Err(_) => return own, // never replace a file we cannot read
        }
    };
    for (key, value) in flags {
        map.insert(key.into(), value.into());
    }
    serde_json::to_string_pretty(&map).unwrap_or(own)
}

// ── Roblox's own settings file (FPS cap, graphics quality) ───────────────────
// Roblox's flag allowlist has no frame-rate flag, so the cap goes through this file.

const KEYS: [(&str, &str); 3] = [("int", "FramerateCap"), ("int", "GraphicsQualityLevel"), ("token", "SavedQualityLevel")];

#[derive(Serialize, Deserialize, Default)]
struct Kept {
    user: [Option<i64>; 3],
    ours: [Option<i64>; 3],
}

fn roblox_settings_file() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Roblox").join("GlobalBasicSettings_13.xml"))
}

fn xml_get(text: &str, (tag, name): (&str, &str)) -> Option<i64> {
    let open = format!("<{tag} name=\"{name}\">");
    let start = text.find(&open)? + open.len();
    let end = start + text[start..].find('<')?;
    text[start..end].trim().parse().ok()
}

fn xml_set(text: &str, (tag, name): (&str, &str), value: i64) -> String {
    let (open, close) = (format!("<{tag} name=\"{name}\">"), format!("</{tag}>"));
    let element = format!("{open}{value}{close}");
    match text.find(&open) {
        Some(i) => match text[i..].find(&close) {
            Some(len) => format!("{}{}{}", &text[..i], element, &text[i + len + close.len()..]),
            None => text.to_string(),
        },
        None => match text.find("</Properties>") {
            Some(i) => format!("{}\t{element}\n\t\t{}", &text[..i], &text[i..]),
            None => text.to_string(),
        },
    }
}

#[allow(clippy::permissions_set_readonly_false)]
fn write_keeping_readonly(file: &std::path::Path, text: String) -> std::io::Result<()> {
    let mut permissions = std::fs::metadata(file)?.permissions();
    let readonly = permissions.readonly();
    if readonly {
        permissions.set_readonly(false);
        std::fs::set_permissions(file, permissions.clone())?;
    }
    let result = super::atomic_write(file, text);
    if readonly {
        permissions.set_readonly(true);
        std::fs::set_permissions(file, permissions)?;
    }
    result
}

static GRAPHICS_IO: Mutex<()> = Mutex::new(());
static LAST_LAUNCH: Mutex<Option<std::time::Instant>> = Mutex::new(None);

/// Put the FPS cap and graphics level in place for the client about to start, remembering
/// the user's own values the first time so they can be restored.
pub fn before_launch() {
    *LAST_LAUNCH.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
    let p = current();
    if p.fps_cap == 0 && !p.low_graphics {
        restore_graphics();
        return;
    }
    let _io = GRAPHICS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let Some(file) = roblox_settings_file() else { return };
    let Ok(text) = std::fs::read_to_string(&file) else { return };
    let existing: Option<Kept> = std::fs::read_to_string(kept_path()).ok().and_then(|s| serde_json::from_str(&s).ok());
    let first = existing.is_none();
    let mut kept = existing.unwrap_or_default();
    let want = [
        (p.fps_cap > 0).then_some(p.fps_cap as i64),
        p.low_graphics.then_some(1),
        p.low_graphics.then_some(1),
    ];
    let mut next = text.clone();
    for i in 0..KEYS.len() {
        let now = xml_get(&text, KEYS[i]);
        // A value that is not the one we wrote is the user's newest choice.
        if first || now != kept.ours[i] {
            kept.user[i] = now;
        }
        let value = want[i].or(kept.user[i]);
        if let Some(value) = value {
            next = xml_set(&next, KEYS[i], value);
        }
        kept.ours[i] = value;
    }
    if let Ok(json) = serde_json::to_string(&kept) {
        let _ = super::atomic_write(&kept_path(), json);
    }
    if next != text {
        if let Err(e) = write_keeping_readonly(&file, next) {
            eprintln!("[WARN performance] Could not write Roblox settings: {e}");
        }
    }
}

fn restore_graphics() {
    let _io = GRAPHICS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let Some(kept) = std::fs::read_to_string(kept_path()).ok().and_then(|s| serde_json::from_str::<Kept>(&s).ok()) else { return };
    let Some(file) = roblox_settings_file() else { return };
    let Ok(text) = std::fs::read_to_string(&file) else { return };
    let mut next = text.clone();
    for i in 0..KEYS.len() {
        if let Some(user) = kept.user[i] {
            if xml_get(&text, KEYS[i]) == kept.ours[i] {
                next = xml_set(&next, KEYS[i], user);
            }
        }
    }
    if next != text && write_keeping_readonly(&file, next).is_err() {
        return; // keep the backup and try again later
    }
    let _ = std::fs::remove_file(kept_path());
}

// ── Pure limit rules ─────────────────────────────────────────────────────────

/// Percent of the whole CPU shared by all clients, and the floor per client (percent of one core).
const FAIR_BUDGET: u32 = 75;
const FAIR_FLOOR: u32 = 25;

fn fair_cap(clients: u32, cores: u32) -> u8 {
    (FAIR_BUDGET / clients.max(1)).max(FAIR_FLOOR.div_ceil(cores.max(1))).clamp(1, 100) as u8
}

/// Cores for client `i` of `n`; None when there are too few cores for pinning to help.
fn spread_mask(i: u32, n: u32, cores: u32) -> Option<u64> {
    let cores = cores.clamp(1, 64);
    (n >= 2 && n * 2 <= cores).then(|| (0..cores).filter(|c| c % n == i % n).fold(0u64, |m, c| m | 1 << c))
}

fn lower(cap: Option<u8>, other: u8) -> Option<u8> {
    Some(cap.map_or(other, |c| c.min(other)))
}

/// Tuner step → CPU cap for background clients.
const TUNER_CAPS: [Option<u8>; 5] = [None, Some(50), Some(35), Some(25), Some(15)];

fn tuner_target(aim: &str) -> f32 {
    match aim { "strict" => 65.0, "relaxed" => 92.0, _ => 80.0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fair_cap_shrinks_and_never_drops_to_zero() {
        assert_eq!(fair_cap(1, 8), 75);
        assert_eq!(fair_cap(5, 8), 15);
        assert_eq!(fair_cap(100, 8), 4);
    }

    #[test]
    fn spread_uses_separate_cores_only_when_there_are_enough() {
        assert_eq!(spread_mask(0, 2, 4), Some(0b0101));
        assert_eq!(spread_mask(1, 2, 4), Some(0b1010));
        assert_eq!(spread_mask(0, 3, 4), None);
    }

    #[test]
    fn roblox_values_are_replaced_or_added() {
        let xml = "<Properties>\n\t\t<int name=\"FramerateCap\">240</int>\n\t\t</Properties>";
        assert_eq!(xml_get(&xml_set(xml, KEYS[0], 30), KEYS[0]), Some(30));
        assert_eq!(xml_get(&xml_set(xml, KEYS[1], 1), KEYS[1]), Some(1));
    }

    #[test]
    fn lighter_rendering_keeps_the_users_own_flags() {
        let p = Perf { lighter_rendering: true, ..Perf::default() };
        assert!(render_flags(&p).iter().any(|f| f.0 == "FIntDebugForceMSAASamples"));
        assert!(render_flags(&Perf::default()).is_empty());
    }

    #[test]
    fn perf_defaults_and_legacy_json_parse_cleanly() {
        let legacy: Perf = serde_json::from_str(r#"{"fpsCap":30,"antiAfk":true}"#).unwrap();
        assert_eq!(legacy.fps_cap, 30);
        assert!(legacy.anti_afk);
        assert!(!legacy.auto_mute_alts);
        assert!(legacy.global_hotkeys);
    }
}

// ── Live data ────────────────────────────────────────────────────────────────

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pid: u32,
    hwnd: i64,
    user_id: Option<i64>,
    username: Option<String>,
    avatar_url: Option<String>,
    game_name: Option<String>,
    start_time: Option<String>,
    cpu: f32,
    memory_mb: u64,
    commit_mb: u64,
    minimized: bool,
    topmost: bool,
    borderless: bool,
    main: bool,
    cpu_cap: Option<u8>,
    eco: bool,
    limit_error: Option<String>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    clients: Vec<Client>,
    cpu: f32,
    memory_percent: f32,
    tuner_note: String,
}

static STATUS: Mutex<Option<Status>> = Mutex::new(None);

/// The account a running Roblox process was launched for.
pub fn account_of(app: &tauri::AppHandle, pid: u32) -> Option<i64> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    use tauri::Manager;
    let sessions = app.state::<super::SessionTracker>().0.lock().unwrap_or_else(|e| e.into_inner()).clone();
    // Fast path: check already-tracked PIDs before paying for a Win32 process command-line scan.
    if let Some(uid) = sessions.values().find(|(p, _)| *p == Some(pid)).map(|(_, info)| info.user_id) {
        return Some(uid);
    }
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true, ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always));
    system.process(Pid::from_u32(pid))
        .and_then(|p| super::extract_browser_tracker_id(p.cmd()))
        .and_then(|id| sessions.get(&id).map(|(_, info)| info.user_id))
}

#[tauri::command]
pub fn performance_status() -> Status {
    STATUS.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimResult {
    pub count: usize,
    pub freed_mb: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PcInfo {
    cores: usize,
    ram_mb: u64,
    other_memory_mb: u64,
    other_cores: f32,
    cpu: String,
    gpu: String,
}

struct StaticHardware {
    cores: usize,
    ram_mb: u64,
    cpu: String,
    gpu: String,
}

fn static_hardware() -> &'static StaticHardware {
    static HW: std::sync::OnceLock<StaticHardware> = std::sync::OnceLock::new();
    HW.get_or_init(|| {
        let mut sys = sysinfo::System::new();
        sys.refresh_memory();
        sys.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing().with_cpu_usage());
        StaticHardware {
            cores: sys.cpus().len().max(1),
            ram_mb: sys.total_memory() / 1_048_576,
            cpu: sys.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default(),
            gpu: gpu_names(),
        }
    })
}

#[tauri::command]
pub async fn performance_pc() -> PcInfo {
    let hw = static_hardware();
    let status = performance_status();
    let roblox_mb: u64 = status.clients.iter().map(|c| c.memory_mb).sum();
    let roblox_cpu: f32 = status.clients.iter().map(|c| c.cpu).sum();

    // Use the background monitor's live CPU/RAM snapshot when available (0 ms) instead of
    // blocking 400 ms on a fresh System::new() every time the Performance page opens.
    if status.memory_percent > 0.0 || status.cpu > 0.0 {
        let used_mb = ((hw.ram_mb as f64) * (status.memory_percent as f64 / 100.0)).round() as u64;
        return PcInfo {
            cores: hw.cores,
            ram_mb: hw.ram_mb,
            other_memory_mb: used_mb.saturating_sub(roblox_mb),
            other_cores: (status.cpu - roblox_cpu).max(0.0) / 100.0 * hw.cores as f32,
            cpu: hw.cpu.clone(),
            gpu: hw.gpu.clone(),
        };
    }

    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    sys.refresh_cpu_all();
    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    sys.refresh_cpu_all();
    PcInfo {
        cores: hw.cores,
        ram_mb: hw.ram_mb,
        other_memory_mb: (sys.used_memory() / 1_048_576).saturating_sub(roblox_mb),
        other_cores: (sys.global_cpu_usage() - roblox_cpu).max(0.0) / 100.0 * hw.cores as f32,
        cpu: hw.cpu.clone(),
        gpu: hw.gpu.clone(),
    }
}

#[cfg(windows)]
fn gpu_names() -> String {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let class = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
    let Ok(key) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(class) else { return String::new() };
    let mut names: Vec<String> = key.enum_keys().flatten()
        .filter_map(|k| key.open_subkey(k).ok())
        .filter(|k| k.get_value::<String, _>("MatchingDeviceId").is_ok_and(|id| id.to_lowercase().starts_with("pci\\")))
        .filter_map(|k| k.get_value("DriverDesc").ok())
        .collect();
    names.dedup();
    names.join(", ")
}

#[cfg(not(windows))]
fn gpu_names() -> String { String::new() }

// ── Windows side ─────────────────────────────────────────────────────────────

#[cfg(windows)]
pub use win::*;

#[cfg(windows)]
mod win {
    use super::*;
    use std::collections::HashMap;
    use std::time::{Duration, Instant};
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    use tauri::Manager;
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HANDLE, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Dwm::{
        DwmRegisterThumbnail, DwmUnregisterThumbnail, DwmUpdateThumbnailProperties,
        DWM_THUMBNAIL_PROPERTIES, DWM_TNP_RECTDESTINATION, DWM_TNP_RECTSOURCE, DWM_TNP_SOURCECLIENTAREAONLY, DWM_TNP_VISIBLE,
    };
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectCpuRateControlInformation, SetInformationJobObject,
        JOBOBJECT_CPU_RATE_CONTROL_INFORMATION, JOB_OBJECT_CPU_RATE_CONTROL_ENABLE, JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP,
    };
    use windows_sys::Win32::System::ProcessStatus::K32EmptyWorkingSet;
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::System::Threading::{
        GetProcessAffinityMask, OpenProcess, ProcessMemoryPriority, ProcessPowerThrottling, SetPriorityClass,
        SetProcessAffinityMask, SetProcessInformation, BELOW_NORMAL_PRIORITY_CLASS, MEMORY_PRIORITY_INFORMATION,
        NORMAL_PRIORITY_CLASS, PROCESS_POWER_THROTTLING_STATE, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SET_INFORMATION, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetLastInputInfo, RegisterHotKey, SendInput, UnregisterHotKey, INPUT, INPUT_0,
        INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE,
        LASTINPUTINFO, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, MOUSEEVENTF_MOVE, MOUSEINPUT,
        VK_F10, VK_F11, VK_F9,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect,
        EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowThreadProcessId,
        IsIconic, IsWindow, IsWindowVisible, PeekMessageW, SetForegroundWindow, SetWindowLongW,
        SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, HWND_NOTOPMOST, HWND_TOPMOST, MSG,
        PM_REMOVE, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSENDCHANGING, SWP_NOSIZE,
        SWP_NOZORDER, SW_MINIMIZE, SW_RESTORE, SW_SHOWMINNOACTIVE, WM_HOTKEY, WS_CAPTION,
        WS_EX_TOPMOST, WS_THICKFRAME,
    };

    const TICK: Duration = Duration::from_secs(2);
    const LOADING: Duration = Duration::from_secs(45);
    const MINIMIZE_AFTER: Duration = Duration::from_secs(20);
    const TINY_AFTER: Duration = Duration::from_secs(4);

    unsafe extern "system" fn collect(hwnd: HWND, out: LPARAM) -> BOOL {
        let mut class = [0u16; 32];
        let n = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if n > 0 && String::from_utf16_lossy(&class[..n as usize]) == "WINDOWSCLIENT" && IsWindowVisible(hwnd) != 0 {
            (*(out as *mut Vec<HWND>)).push(hwnd);
        }
        1
    }

    /// Every Roblox game window, minimized ones included, with its process id.
    fn roblox_windows() -> Vec<(u32, HWND)> {
        let mut windows: Vec<HWND> = Vec::new();
        unsafe { EnumWindows(Some(collect), &mut windows as *mut _ as LPARAM) };
        let mut out: Vec<(u32, HWND)> = Vec::new();
        for hwnd in windows {
            let mut pid = 0;
            unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
            if pid != 0 && !out.iter().any(|(p, _)| *p == pid) {
                out.push((pid, hwnd));
            }
        }
        out
    }

    struct Process(HANDLE);
    impl Process {
        fn open(pid: u32, rights: u32) -> Result<Process, String> {
            let handle = unsafe { OpenProcess(rights | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            if handle.is_null() { Err(last_error("open Roblox")) } else { Ok(Process(handle)) }
        }
    }
    impl Drop for Process {
        fn drop(&mut self) { unsafe { CloseHandle(self.0) }; }
    }

    fn last_error(what: &str) -> String {
        format!("Could not {what}: {}", std::io::Error::last_os_error())
    }

    /// Job objects holding a CPU cap, by pid. Kept globally so app exit can lift every cap.
    static JOBS: Mutex<Option<HashMap<u32, usize>>> = Mutex::new(None);

    fn set_job_rate(job: HANDLE, cap: Option<u8>) -> Result<(), String> {
        let mut info: JOBOBJECT_CPU_RATE_CONTROL_INFORMATION = unsafe { std::mem::zeroed() };
        info.ControlFlags = if cap.is_some() { JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP } else { 0 };
        // Hundredths of a percent of all processors.
        info.Anonymous.CpuRate = cap.unwrap_or(100) as u32 * 100;
        let ok = unsafe {
            SetInformationJobObject(job, JobObjectCpuRateControlInformation, &info as *const _ as *const _, std::mem::size_of_val(&info) as u32)
        };
        if ok == 0 { Err(last_error("set the CPU limit")) } else { Ok(()) }
    }

    fn set_cpu_cap(pid: u32, cap: Option<u8>) -> Result<(), String> {
        let mut jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
        let jobs = jobs.get_or_insert_with(HashMap::new);
        if let Some(&job) = jobs.get(&pid) {
            return set_job_rate(job as HANDLE, cap);
        }
        if cap.is_none() {
            return Ok(());
        }
        let process = Process::open(pid, PROCESS_SET_QUOTA | PROCESS_TERMINATE)?;
        let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if job.is_null() {
            return Err(last_error("create the CPU limit"));
        }
        let result = set_job_rate(job, cap).and_then(|()| {
            if unsafe { AssignProcessToJobObject(job, process.0) } == 0 { Err(last_error("limit Roblox")) } else { Ok(()) }
        });
        match result {
            Ok(()) => { jobs.insert(pid, job as usize); }
            Err(_) => unsafe { CloseHandle(job); },
        }
        result
    }

    fn drop_job(pid: u32) {
        let mut jobs = JOBS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(job) = jobs.as_mut().and_then(|j| j.remove(&pid)) {
            unsafe { CloseHandle(job as HANDLE) };
        }
    }

    /// Clients currently lowered in priority or pinned to cores.
    static TOUCHED: Mutex<Vec<u32>> = Mutex::new(Vec::new());

    fn touched(pid: u32) {
        let mut list = TOUCHED.lock().unwrap_or_else(|e| e.into_inner());
        if !list.contains(&pid) {
            list.push(pid);
        }
    }

    /// Limits stay on a running client after Reiya closes, so lift them all before exiting.
    pub fn release_all() {
        let pids = TOUCHED.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let running: Vec<u32> = roblox_windows().iter().map(|(pid, _)| *pid).collect();
        for pid in pids.into_iter().filter(|p| running.contains(p)) {
            let _ = set_eco(pid, false);
            let _ = set_cores(pid, None);
        }
        if let Some(jobs) = JOBS.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            for &job in jobs.values() {
                let _ = set_job_rate(job as HANDLE, None);
            }
        }
    }

    /// Low priority, Windows efficiency mode and low memory priority — or back to normal.
    fn set_eco(pid: u32, eco: bool) -> Result<(), String> {
        if eco {
            touched(pid);
        }
        let process = Process::open(pid, PROCESS_SET_INFORMATION)?;
        let throttle = PROCESS_POWER_THROTTLING_STATE { Version: 1, ControlMask: eco as u32, StateMask: eco as u32 };
        let memory = MEMORY_PRIORITY_INFORMATION { MemoryPriority: if eco { 1 } else { 5 } };
        unsafe {
            SetProcessInformation(process.0, ProcessPowerThrottling, &throttle as *const _ as *const _, std::mem::size_of_val(&throttle) as u32);
            SetProcessInformation(process.0, ProcessMemoryPriority, &memory as *const _ as *const _, std::mem::size_of_val(&memory) as u32);
            if SetPriorityClass(process.0, if eco { BELOW_NORMAL_PRIORITY_CLASS } else { NORMAL_PRIORITY_CLASS }) == 0 {
                return Err(last_error("change Roblox's priority"));
            }
        }
        Ok(())
    }

    fn set_cores(pid: u32, mask: Option<u64>) -> Result<(), String> {
        if mask.is_some() {
            touched(pid);
        }
        let process = Process::open(pid, PROCESS_SET_INFORMATION)?;
        let (mut own, mut system) = (0usize, 0usize);
        if unsafe { GetProcessAffinityMask(process.0, &mut own, &mut system) } == 0 {
            return Err(last_error("read Roblox's CPU cores"));
        }
        let mask = mask.map_or(system, |m| m as usize & system);
        if mask == 0 || unsafe { SetProcessAffinityMask(process.0, mask) } == 0 {
            return Err(last_error("pick Roblox's CPU cores"));
        }
        Ok(())
    }

    fn trim(pid: u32) {
        if let Ok(process) = Process::open(pid, PROCESS_SET_QUOTA) {
            unsafe { K32EmptyWorkingSet(process.0) };
        }
    }

    // ── Anti-AFK ─────────────────────────────────────────────────────────────

    fn idle_ms() -> u32 {
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if unsafe { GetLastInputInfo(&mut info) } == 0 {
            return 0;
        }
        unsafe { GetTickCount() }.wrapping_sub(info.dwTime)
    }

    fn send(input: INPUT) {
        unsafe { SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) };
    }

    fn key(scan: u16, up: bool) {
        send(INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
            wVk: 0, wScan: scan, dwFlags: KEYEVENTF_SCANCODE | if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0,
        } } });
    }

    /// Roblox only counts real input to the focused window, so briefly focus each client and
    /// zoom the camera in and out (I, O), then give focus back.
    fn nudge(windows: &[HWND]) {
        let previous = unsafe { GetForegroundWindow() };
        for &hwnd in windows {
            unsafe {
                let minimized = IsIconic(hwnd) != 0;
                if minimized { ShowWindow(hwnd, SW_RESTORE); }
                // A zero mouse move makes this process the latest input source, which lets it take focus.
                send(INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT {
                    dx: 0, dy: 0, mouseData: 0, dwFlags: MOUSEEVENTF_MOVE, time: 0, dwExtraInfo: 0,
                } } });
                SetForegroundWindow(hwnd);
                std::thread::sleep(Duration::from_millis(150));
                if GetForegroundWindow() == hwnd {
                    for scan in [0x17u16, 0x18] {
                        key(scan, false);
                        std::thread::sleep(Duration::from_millis(60));
                        key(scan, true);
                        std::thread::sleep(Duration::from_millis(60));
                    }
                }
                if minimized { ShowWindow(hwnd, SW_MINIMIZE); }
            }
        }
        if !previous.is_null() && unsafe { IsWindow(previous) } != 0 {
            unsafe { SetForegroundWindow(previous) };
        }
    }

    // ── Monitor ──────────────────────────────────────────────────────────────

    struct Tracked {
        seen: Instant,
        tiny_done: bool,
        minimize_done: bool,
        mute_passes: u8,
        cap: Option<u8>,
        eco: bool,
        cores: Option<u64>,
        trimmed: Instant,
        over_memory: u8,
        error: Option<String>,
    }

    #[derive(Default)]
    struct Monitor {
        tracked: HashMap<u32, Tracked>,
        tuner_level: usize,
        busy_ticks: u8,
        calm_ticks: u8,
        full_ticks: u8,
        last_close: Option<Instant>,
        last_nudge: Option<Instant>,
        restarted: HashMap<i64, Instant>,
        had_clients: bool,
        empty_since: Option<Instant>,
    }

    pub fn start(app: tauri::AppHandle) {
        start_hotkeys(app.clone());
        std::thread::spawn(move || {
            let mut system = System::new();
            // Clients that were already open keep their windows as they are.
            let already: Vec<u32> = roblox_windows().iter().map(|(pid, _)| *pid).collect();
            let mut monitor = Monitor { had_clients: true, ..Monitor::default() };
            for pid in already {
                monitor.tracked.insert(pid, Tracked::new(true));
            }
            loop {
                monitor.tick(&app, &mut system);
                std::thread::sleep(TICK);
            }
        });
    }

    const HOTKEY_SORT: i32 = 1;
    const HOTKEY_MUTE: i32 = 2;
    const HOTKEY_TRIM: i32 = 3;

    static HOTKEY_ALTS_MUTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    /// Registers system-wide Windows hotkeys so power actions work even while inside Roblox:
    /// - Ctrl+Shift+F9:  Sort Roblox windows
    /// - Ctrl+Shift+F10: Toggle mute on alt accounts
    /// - Ctrl+Shift+F11: Free RAM on all Roblox clients
    fn start_hotkeys(app: tauri::AppHandle) {
        use tauri::Emitter;
        std::thread::spawn(move || {
            let mods = MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT;
            let mut registered = false;
            let mut msg: MSG = unsafe { std::mem::zeroed() };
            loop {
                let want = current().global_hotkeys;
                if want && !registered {
                    unsafe {
                        let _ = RegisterHotKey(std::ptr::null_mut(), HOTKEY_SORT, mods, VK_F9 as u32);
                        let _ = RegisterHotKey(std::ptr::null_mut(), HOTKEY_MUTE, mods, VK_F10 as u32);
                        let _ = RegisterHotKey(std::ptr::null_mut(), HOTKEY_TRIM, mods, VK_F11 as u32);
                    }
                    registered = true;
                } else if !want && registered {
                    unsafe {
                        let _ = UnregisterHotKey(std::ptr::null_mut(), HOTKEY_SORT);
                        let _ = UnregisterHotKey(std::ptr::null_mut(), HOTKEY_MUTE);
                        let _ = UnregisterHotKey(std::ptr::null_mut(), HOTKEY_TRIM);
                    }
                    registered = false;
                }

                if registered {
                    while unsafe { PeekMessageW(&mut msg, std::ptr::null_mut(), WM_HOTKEY, WM_HOTKEY, PM_REMOVE) } != 0 {
                        if msg.message == WM_HOTKEY {
                            match msg.wParam as i32 {
                                HOTKEY_SORT => {
                                    super::super::rbx_sort_now();
                                    let _ = app.emit("global-hotkey-action", serde_json::json!({ "action": "sort" }));
                                }
                                HOTKEY_MUTE => {
                                    let next = !HOTKEY_ALTS_MUTED.load(std::sync::atomic::Ordering::Relaxed);
                                    HOTKEY_ALTS_MUTED.store(next, std::sync::atomic::Ordering::Relaxed);
                                    if let Ok(count) = performance_mute_alts(next) {
                                        let _ = app.emit("global-hotkey-action", serde_json::json!({
                                            "action": if next { "mute" } else { "unmute" },
                                            "count": count,
                                        }));
                                    }
                                }
                                HOTKEY_TRIM => {
                                    if let Ok(res) = performance_trim_now() {
                                        let _ = app.emit("global-hotkey-action", serde_json::json!({
                                            "action": "trim",
                                            "count": res.count,
                                            "freedMb": res.freed_mb,
                                        }));
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                }
                std::thread::sleep(Duration::from_millis(60));
            }
        });
    }

    impl Tracked {
        fn new(windows_handled: bool) -> Tracked {
            Tracked {
                seen: Instant::now(), tiny_done: windows_handled, minimize_done: windows_handled,
                mute_passes: 0,
                cap: None, eco: false, cores: None, trimmed: Instant::now(), over_memory: 0, error: None,
            }
        }
    }

    impl Monitor {
        fn tick(&mut self, app: &tauri::AppHandle, system: &mut System) {
            let windows = roblox_windows();
            system.refresh_cpu_usage();
            system.refresh_memory();
            let memory_percent = system.used_memory() as f32 / system.total_memory().max(1) as f32 * 100.0;

            // Refresh only Roblox processes: walking every process would itself cost CPU.
            let mut pids: Vec<Pid> = windows.iter().map(|(p, _)| Pid::from_u32(*p)).collect();
            pids.extend(self.tracked.keys().map(|p| Pid::from_u32(*p)));
            pids.sort();
            pids.dedup();
            if !pids.is_empty() {
                system.refresh_processes_specifics(
                    ProcessesToUpdate::Some(&pids),
                    true,
                    ProcessRefreshKind::nothing().with_cpu().with_memory().with_cmd(UpdateKind::OnlyIfNotSet),
                );
            }
            let gone: Vec<u32> = self.tracked.keys().copied().filter(|p| system.process(Pid::from_u32(*p)).is_none()).collect();
            for pid in gone {
                self.tracked.remove(&pid);
                drop_job(pid);
            }

            let settings = current();
            let cores = system.cpus().len().max(1) as u32;
            let sessions = app.state::<super::super::SessionTracker>().0.lock().unwrap_or_else(|e| e.into_inner()).clone();

            let mut clients: Vec<(Client, HWND, String)> = Vec::new();
            for &(pid, hwnd) in &windows {
                let Some(process) = system.process(Pid::from_u32(pid)) else { continue };
                if !process.name().to_string_lossy().to_lowercase().starts_with("roblox") {
                    continue;
                }
                let info = super::super::extract_browser_tracker_id(process.cmd())
                    .and_then(|id| sessions.get(&id).map(|(_, info)| info))
                    .or_else(|| sessions.values().find(|(p, _)| *p == Some(pid)).map(|(_, info)| info));
                clients.push((Client {
                    pid,
                    hwnd: hwnd as isize as i64,
                    user_id: info.map(|i| i.user_id),
                    username: info.map(|i| i.username.clone()),
                    avatar_url: info.map(|i| i.avatar_url.clone()),
                    game_name: info.map(|i| i.game_name.clone()),
                    start_time: info.map(|i| i.start_time.clone()),
                    cpu: process.cpu_usage() / cores as f32,
                    memory_mb: process.memory() / 1_048_576,
                    commit_mb: process.virtual_memory() / 1_048_576,
                    minimized: unsafe { IsIconic(hwnd) } != 0,
                    topmost: (unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } & WS_EX_TOPMOST as i32) != 0,
                    borderless: (unsafe { GetWindowLongW(hwnd, GWL_STYLE) } & WS_CAPTION as i32) == 0,
                    main: info.is_some_and(|i| Some(i.user_id) == settings.main_user_id),
                    ..Client::default()
                }, hwnd, info.map(|i| i.place_id.clone()).unwrap_or_default()));
            }
            clients.sort_by_key(|(c, _, _)| c.pid);
            for (client, _, _) in &clients {
                self.tracked.entry(client.pid).or_insert_with(|| Tracked::new(false));
            }

            let tuner_note = self.tune(&settings, &clients, system.global_cpu_usage());
            let front = unsafe { GetForegroundWindow() };
            let has_main = clients.iter().any(|(c, _, _)| c.main);
            let loading: Vec<u32> = self.tracked.iter().filter(|(_, t)| t.seen.elapsed() < LOADING).map(|(p, _)| *p).collect();
            let total = clients.len() as u32;

            let mut auto_mute_pids: std::collections::HashSet<u32> = std::collections::HashSet::new();

            for (index, (client, hwnd, _)) in clients.iter_mut().enumerate() {
                let Some(state) = self.tracked.get_mut(&client.pid) else { continue };
                let age = state.seen.elapsed();

                if !state.tiny_done && age >= TINY_AFTER {
                    state.tiny_done = true;
                    if settings.tiny_on_launch {
                        let (w, h) = (settings.tiny_width as i32, settings.tiny_height as i32);
                        unsafe { SetWindowPos(*hwnd, std::ptr::null_mut(), 0, 0, w, h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING) };
                        super::super::ROBLOX_SIZES.lock().unwrap_or_else(|e| e.into_inner()).insert(*hwnd as isize, (w, h));
                    }
                }
                if !state.minimize_done && age >= MINIMIZE_AFTER {
                    state.minimize_done = true;
                    if settings.minimize_on_launch && !client.main {
                        unsafe { ShowWindow(*hwnd, SW_SHOWMINNOACTIVE) };
                    }
                }
                if settings.auto_mute_alts
                    && !client.main
                    && ((state.mute_passes == 0 && age >= Duration::from_secs(6))
                        || (state.mute_passes == 1 && age >= Duration::from_secs(20)))
                {
                    state.mute_passes += 1;
                    auto_mute_pids.insert(client.pid);
                }

                // MAIN and the window you are using are never held back.
                let background = !client.main && *hwnd != front;
                let (mut cap, mut eco) = (None, false);
                if background {
                    if settings.adaptive {
                        if settings.background_cpu_cap < 100 { cap = Some(settings.background_cpu_cap); }
                        eco = settings.background_eco;
                    }
                    if settings.tuner == "auto" && has_main {
                        if let Some(step) = TUNER_CAPS[self.tuner_level] {
                            cap = lower(cap, step);
                            eco = true;
                        }
                    }
                    if settings.fair_cap { cap = lower(cap, fair_cap(total, cores)); }
                    if settings.load_shield && !loading.is_empty() && !loading.contains(&client.pid) {
                        cap = lower(cap, fair_cap(total.saturating_mul(2), cores));
                    }
                }
                if !client.main && settings.throttle_above_mb > 0 && client.commit_mb > settings.throttle_above_mb as u64 {
                    cap = lower(cap, settings.throttle_cpu_cap);
                }
                let mask = (settings.spread_cores && !client.main).then(|| spread_mask(index as u32, total, cores)).flatten();

                state.error = None;
                if cap != state.cap {
                    match set_cpu_cap(client.pid, cap) { Ok(()) => state.cap = cap, Err(e) => state.error = Some(e) }
                }
                if eco != state.eco {
                    match set_eco(client.pid, eco) { Ok(()) => state.eco = eco, Err(e) => state.error = Some(e) }
                }
                if mask != state.cores {
                    match set_cores(client.pid, mask) { Ok(()) => state.cores = mask, Err(e) => state.error = Some(e) }
                }
                if settings.trim_every_min > 0 && background && state.trimmed.elapsed() >= Duration::from_secs(settings.trim_every_min as u64 * 60) {
                    state.trimmed = Instant::now();
                    trim(client.pid);
                }
                state.over_memory = if settings.restart_above_mb > 0 && client.commit_mb > settings.restart_above_mb as u64 {
                    state.over_memory.saturating_add(1)
                } else { 0 };
                client.cpu_cap = state.cap;
                client.eco = state.eco;
                client.limit_error = state.error.clone();
            }

            if !auto_mute_pids.is_empty() {
                let _ = mute_pids(&auto_mute_pids, true);
            }

            self.restart_oversized(app, system, &clients);
            self.close_newest(system, &settings, &clients, memory_percent);
            self.keep_awake(&settings, &clients);

            if clients.is_empty() {
                let since = *self.empty_since.get_or_insert_with(Instant::now);
                let launching = LAST_LAUNCH.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|t| t.elapsed() < Duration::from_secs(90));
                if self.had_clients && !launching && since.elapsed() >= Duration::from_secs(10) {
                    restore_graphics();
                    self.had_clients = false;
                }
            } else {
                self.had_clients = true;
                self.empty_since = None;
            }

            *STATUS.lock().unwrap_or_else(|e| e.into_inner()) = Some(Status {
                clients: clients.into_iter().map(|(c, _, _)| c).collect(),
                cpu: system.global_cpu_usage(),
                memory_percent,
                tuner_note,
            });
        }

        /// Steps the background cap down while the PC is busier than the aim, and back up when calm.
        fn tune(&mut self, settings: &Perf, clients: &[(Client, HWND, String)], cpu: f32) -> String {
            if settings.tuner == "off" || settings.main_user_id.is_none() || !clients.iter().any(|(c, _, _)| c.main) {
                self.tuner_level = 0;
                return match () {
                    _ if settings.tuner == "off" => String::new(),
                    _ if settings.main_user_id.is_none() => "Choose a MAIN account to use this.".into(),
                    _ => "Starts once your MAIN is running.".into(),
                };
            }
            if clients.len() < 2 {
                self.tuner_level = 0;
                return "Waiting for an alt.".into();
            }
            let target = tuner_target(&settings.aim);
            self.busy_ticks = if cpu > target { self.busy_ticks.saturating_add(1) } else { 0 };
            self.calm_ticks = if cpu < target - 15.0 { self.calm_ticks.saturating_add(1) } else { 0 };
            if self.busy_ticks >= 3 && self.tuner_level + 1 < TUNER_CAPS.len() {
                self.tuner_level += 1;
                self.busy_ticks = 0;
            }
            if self.calm_ticks >= 8 && self.tuner_level > 0 {
                self.tuner_level -= 1;
                self.calm_ticks = 0;
            }
            match (TUNER_CAPS[self.tuner_level], settings.tuner.as_str()) {
                (None, _) => format!("CPU is at {cpu:.0}%, so alts run freely."),
                (Some(cap), "auto") => format!("CPU is at {cpu:.0}%, so alts are limited to {cap}%."),
                (Some(cap), _) => format!("CPU is at {cpu:.0}%. Switched on, this would limit alts to {cap}%."),
            }
        }

        /// Close a client that stayed over the memory limit and rejoin its game.
        fn restart_oversized(&mut self, app: &tauri::AppHandle, system: &System, clients: &[(Client, HWND, String)]) {
            for (client, _, _) in clients {
                let Some(user_id) = client.user_id else { continue };
                let over = self.tracked.get(&client.pid).is_some_and(|t| t.over_memory >= 5);
                let recent = self.restarted.get(&user_id).is_some_and(|t| t.elapsed() < Duration::from_secs(600));
                if !over || recent {
                    continue;
                }
                let Some(process) = system.process(Pid::from_u32(client.pid)) else { continue };
                let info = app.state::<super::super::SessionTracker>().0.lock().unwrap_or_else(|e| e.into_inner())
                    .values().find(|(_, info)| info.user_id == user_id).map(|(_, info)| info.clone());
                let Some(info) = info else { continue };
                if !super::super::sessions::close_process(process) {
                    continue;
                }
                self.restarted.insert(user_id, Instant::now());
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                    // Same place and private server as before.
                    if let Err(e) = super::super::sessions::relaunch(&app, &info).await {
                        eprintln!("[WARN performance] Relaunch after high memory failed: {e}");
                    }
                });
            }
        }

        fn close_newest(&mut self, system: &System, settings: &Perf, clients: &[(Client, HWND, String)], memory_percent: f32) {
            let full = settings.close_newest_percent > 0 && memory_percent >= settings.close_newest_percent as f32;
            self.full_ticks = if full { self.full_ticks.saturating_add(1) } else { 0 };
            if self.full_ticks < 5 || self.last_close.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) {
                return;
            }
            let newest = clients.iter()
                .filter(|(c, _, _)| !c.main)
                .min_by_key(|(c, _, _)| self.tracked.get(&c.pid).map(|t| t.seen.elapsed()).unwrap_or(Duration::MAX));
            if let Some(process) = newest.and_then(|(c, _, _)| system.process(Pid::from_u32(c.pid))) {
                super::super::sessions::close_process(process);
                self.last_close = Some(Instant::now());
                self.full_ticks = 0;
            }
        }

        fn keep_awake(&mut self, settings: &Perf, clients: &[(Client, HWND, String)]) {
            if !settings.anti_afk || clients.is_empty() {
                self.last_nudge = None;
                return;
            }
            let last = *self.last_nudge.get_or_insert_with(Instant::now);
            let due = last.elapsed() >= Duration::from_secs(settings.anti_afk_min as u64 * 60);
            // Wait for a pause in the user's own typing, but never past Roblox's 20 minute kick.
            let urgent = last.elapsed() >= Duration::from_secs(19 * 60);
            if due && (idle_ms() > 5_000 || urgent) {
                let windows: Vec<HWND> = clients.iter().map(|(_, h, _)| *h).collect();
                nudge(&windows);
                self.last_nudge = Some(Instant::now());
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn previews_are_letterboxed_and_cut_at_the_edge_of_the_view() {
            let at = |clip_y, clip_h| PreviewBox { hwnd: 1, x: 100, y: 200, w: 200, h: 100, clip_x: 100, clip_y, clip_w: 200, clip_h };
            // All visible: a square window sits in the middle of a wide box, whole.
            assert_eq!(fit_preview(&at(200, 100), (400, 400)), Some(([150, 200, 250, 300], [0, 0, 400, 400])));
            // Top 40px scrolled away: the picture stays put and only its lower part is drawn.
            assert_eq!(fit_preview(&at(240, 60), (400, 400)), Some(([150, 240, 250, 300], [0, 160, 400, 400])));
            assert_eq!(fit_preview(&at(300, 0), (400, 400)), None);
            assert_eq!(fit_preview(&at(200, 100), (0, 0)), None);
        }

        /// Runs every limit against a harmless child process, then lifts it again.
        #[test]
        fn limits_apply_to_a_real_process_and_lift_again() {
            let mut child = std::process::Command::new("ping").args(["-n", "20", "127.0.0.1"])
                .stdout(std::process::Stdio::null()).spawn().unwrap();
            let pid = child.id();
            set_cpu_cap(pid, Some(25)).unwrap();
            set_cpu_cap(pid, Some(10)).unwrap();
            set_cpu_cap(pid, None).unwrap();
            set_eco(pid, true).unwrap();
            set_eco(pid, false).unwrap();
            set_cores(pid, Some(1)).unwrap();
            set_cores(pid, None).unwrap();
            trim(pid);
            drop_job(pid);
            child.kill().unwrap();
            let _ = child.wait();
        }
    }

    // ── Window actions and previews ──────────────────────────────────────────

    fn known_window(hwnd: i64) -> Result<HWND, String> {
        roblox_windows().into_iter().map(|(_, h)| h).find(|h| *h as isize as i64 == hwnd)
            .ok_or_else(|| "That Roblox window is no longer open.".to_string())
    }

    #[tauri::command]
    pub fn performance_window(hwnd: i64, action: String) -> Result<(), String> {
        let window = known_window(hwnd)?;
        unsafe {
            match action.as_str() {
                "show" => {
                    if IsIconic(window) != 0 { ShowWindow(window, SW_RESTORE); }
                    SetForegroundWindow(window);
                }
                "minimize" => { ShowWindow(window, SW_MINIMIZE); }
                "topmost_on" => {
                    SetWindowPos(window, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                }
                "topmost_off" => {
                    SetWindowPos(window, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                }
                "borderless_on" => {
                    let style = GetWindowLongW(window, GWL_STYLE);
                    SetWindowLongW(window, GWL_STYLE, style & !((WS_CAPTION | WS_THICKFRAME) as i32));
                    SetWindowPos(
                        window,
                        std::ptr::null_mut(),
                        0, 0, 0, 0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                    );
                }
                "borderless_off" => {
                    let style = GetWindowLongW(window, GWL_STYLE);
                    SetWindowLongW(window, GWL_STYLE, style | ((WS_CAPTION | WS_THICKFRAME) as i32));
                    SetWindowPos(
                        window,
                        std::ptr::null_mut(),
                        0, 0, 0, 0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                    );
                }
                "trim" => {
                    let mut pid = 0u32;
                    GetWindowThreadProcessId(window, &mut pid);
                    if pid != 0 { trim(pid); }
                }
                _ => return Err("Unknown window action".into()),
            }
        }
        Ok(())
    }

    /// Immediately trims working-set memory on all running Roblox windows and reports how much RAM was freed.
    #[tauri::command]
    pub fn performance_trim_now() -> Result<TrimResult, String> {
        let windows = roblox_windows();
        let pids: Vec<Pid> = windows.iter().map(|(p, _)| Pid::from_u32(*p)).collect();
        if pids.is_empty() {
            return Ok(TrimResult { count: 0, freed_mb: 0 });
        }
        let mut sys = System::new();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            ProcessRefreshKind::nothing().with_memory(),
        );
        let before: u64 = pids.iter().filter_map(|p| sys.process(*p)).map(|p| p.memory()).sum();
        for &(pid, _) in &windows {
            trim(pid);
        }
        std::thread::sleep(Duration::from_millis(60));
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            ProcessRefreshKind::nothing().with_memory(),
        );
        let after: u64 = pids.iter().filter_map(|p| sys.process(*p)).map(|p| p.memory()).sum();
        Ok(TrimResult {
            count: windows.len(),
            freed_mb: before.saturating_sub(after) / 1_048_576,
        })
    }

    fn mute_pids(target_pids: &std::collections::HashSet<u32>, muted: bool) -> Result<u32, String> {
        use windows::core::Interface;
        use windows::Win32::Media::Audio::{
            eConsole, eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator,
            ISimpleAudioVolume, MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        if target_pids.is_empty() {
            return Ok(0);
        }

        unsafe {
            let com_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            let did_init = com_hr.is_ok();
            let result = (|| -> Result<u32, String> {
                let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("Audio device error: {e}"))?;
                let device = enumerator
                    .GetDefaultAudioEndpoint(eRender, eConsole)
                    .map_err(|e| format!("Default audio endpoint error: {e}"))?;
                let manager: IAudioSessionManager2 = device
                    .Activate(CLSCTX_ALL, None)
                    .map_err(|e| format!("Audio session manager error: {e}"))?;
                let sessions = manager
                    .GetSessionEnumerator()
                    .map_err(|e| format!("Audio session enumerator error: {e}"))?;
                let count = sessions.GetCount().unwrap_or(0);
                let mut touched = 0u32;
                for i in 0..count {
                    let Ok(ctrl) = sessions.GetSession(i) else { continue };
                    let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else { continue };
                    let Ok(pid) = ctrl2.GetProcessId() else { continue };
                    if target_pids.contains(&pid) {
                        if let Ok(vol) = ctrl.cast::<ISimpleAudioVolume>() {
                            if vol.SetMute(muted, std::ptr::null()).is_ok() {
                                touched += 1;
                            }
                        }
                    }
                }
                Ok(touched)
            })();
            if did_init {
                CoUninitialize();
            }
            result
        }
    }

    /// Mutes or unmutes audio on all non-MAIN running Roblox clients via Windows Core Audio.
    #[tauri::command]
    pub fn performance_mute_alts(muted: bool) -> Result<u32, String> {
        use std::collections::HashSet;
        HOTKEY_ALTS_MUTED.store(muted, std::sync::atomic::Ordering::Relaxed);
        let status = STATUS.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let target_pids: HashSet<u32> = if let Some(s) = status.filter(|s| !s.clients.is_empty()) {
            s.clients.into_iter().filter(|c| !c.main).map(|c| c.pid).collect()
        } else {
            roblox_windows().into_iter().map(|(pid, _)| pid).collect()
        };
        mute_pids(&target_pids, muted)
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct PreviewBox { hwnd: i64, x: i32, y: i32, w: i32, h: i32, clip_x: i32, clip_y: i32, clip_w: i32, clip_h: i32 }

    /// Where a window of `size` goes: letterboxed into the box, then cut to the visible part of it.
    /// Returns the rectangle to draw into and the part of the window that belongs there.
    fn fit_preview(b: &PreviewBox, size: (i32, i32)) -> Option<([i32; 4], [i32; 4])> {
        if size.0 <= 0 || size.1 <= 0 || b.w <= 0 || b.h <= 0 {
            return None;
        }
        let scale = (b.w as f32 / size.0 as f32).min(b.h as f32 / size.1 as f32);
        let (w, h) = ((size.0 as f32 * scale) as i32, (size.1 as f32 * scale) as i32);
        let (left, top) = (b.x + (b.w - w) / 2, b.y + (b.h - h) / 2);
        let dest = [left.max(b.clip_x), top.max(b.clip_y), (left + w).min(b.clip_x + b.clip_w), (top + h).min(b.clip_y + b.clip_h)];
        if dest[2] <= dest[0] || dest[3] <= dest[1] {
            return None;
        }
        let back = |v: i32| (v as f32 / scale).round() as i32;
        let source = [back(dest[0] - left), back(dest[1] - top), back(dest[2] - left).min(size.0), back(dest[3] - top).min(size.1)];
        Some((dest, source))
    }

    /// Live window previews drawn by the Windows compositor (DWM): no screen capture and
    /// no CPU cost. Boxes are in physical pixels of the main window's client area.
    static THUMBNAILS: Mutex<Option<HashMap<i64, isize>>> = Mutex::new(None);

    #[tauri::command]
    pub fn performance_previews(app: tauri::AppHandle, boxes: Vec<PreviewBox>) -> Result<(), String> {
        let main = app.get_webview_window("main").ok_or("Main window is gone")?;
        let destination = main.hwnd().map_err(|e| e.to_string())?.0 as HWND;
        let mut thumbnails = THUMBNAILS.lock().unwrap_or_else(|e| e.into_inner());
        let thumbnails = thumbnails.get_or_insert_with(HashMap::new);
        thumbnails.retain(|hwnd, thumbnail| {
            let keep = boxes.iter().any(|b| b.hwnd == *hwnd);
            if !keep { unsafe { DwmUnregisterThumbnail(*thumbnail) }; }
            keep
        });
        let windows = roblox_windows();
        for b in &boxes {
            let Some(source) = windows.iter().map(|(_, h)| *h).find(|h| *h as isize as i64 == b.hwnd) else { continue };
            let thumbnail = match thumbnails.get(&b.hwnd) {
                Some(&t) => t,
                None => {
                    let mut t = 0isize;
                    if unsafe { DwmRegisterThumbnail(destination, source, &mut t) } < 0 { continue; }
                    thumbnails.insert(b.hwnd, t);
                    t
                }
            };
            let mut client = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            unsafe { GetClientRect(source, &mut client) };
            let placed = fit_preview(b, (client.right, client.bottom));
            let mut props: DWM_THUMBNAIL_PROPERTIES = unsafe { std::mem::zeroed() };
            props.dwFlags = DWM_TNP_VISIBLE | DWM_TNP_SOURCECLIENTAREAONLY;
            props.fSourceClientAreaOnly = 1;
            if let Some((d, s)) = placed {
                props.dwFlags |= DWM_TNP_RECTDESTINATION | DWM_TNP_RECTSOURCE;
                props.rcDestination = RECT { left: d[0], top: d[1], right: d[2], bottom: d[3] };
                props.rcSource = RECT { left: s[0], top: s[1], right: s[2], bottom: s[3] };
                props.fVisible = 1;
            }
            unsafe { DwmUpdateThumbnailProperties(thumbnail, &props) };
        }
        Ok(())
    }
}

#[cfg(not(windows))]
#[tauri::command]
pub fn performance_window(_hwnd: i64, _action: String) -> Result<(), String> { Err("Windows only".into()) }
#[cfg(not(windows))]
#[tauri::command]
pub fn performance_trim_now() -> Result<TrimResult, String> { Err("Windows only".into()) }
#[cfg(not(windows))]
#[tauri::command]
pub fn performance_mute_alts(_muted: bool) -> Result<u32, String> { Err("Windows only".into()) }
#[cfg(not(windows))]
#[tauri::command]
pub fn performance_previews() -> Result<(), String> { Ok(()) }
#[cfg(not(windows))]
pub fn release_all() {}
#[cfg(not(windows))]
pub fn start(_app: tauri::AppHandle) {}

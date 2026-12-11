use super::*;

// ── In-app updater ────────────────────────────────────────────────────────────

pub(crate) const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
#[allow(dead_code)]
pub(crate) const REIYA_RELEASE_API: &str = "https://www.seisen.store/api/reiya/release";

#[derive(serde::Serialize, Clone)]
pub struct UpdateInfo {
    has_update:   bool,
    version:      String,
    download_url: String,
    notes:        String,
    current:      String,
}

#[allow(dead_code)]
pub(crate) fn version_is_newer(latest: &str, current: &str) -> bool {
    let parse = |v: &str| -> (u64, u64, u64) {
        let p: Vec<&str> = v.trim_start_matches('v').split('.').collect();
        let n = |i: usize| p.get(i).and_then(|s| s.parse().ok()).unwrap_or(0);
        (n(0), n(1), n(2))
    };
    parse(latest) > parse(current)
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateInfo, String> {
    #[cfg(debug_assertions)]
    {
        Ok(UpdateInfo { has_update: false, version: String::new(), download_url: String::new(), notes: String::new(), current: APP_VERSION.to_string() })
    }

    #[cfg(not(debug_assertions))]
    {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .user_agent("ReiyaAccountManager")
            .build()
            .map_err(|e| e.to_string())?;

        let resp = client
            .get(REIYA_RELEASE_API)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| e.to_string())?;

        if resp.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(UpdateInfo { has_update: false, version: String::new(), download_url: String::new(), notes: String::new(), current: APP_VERSION.to_string() });
        }
        let json: serde_json::Value = resp.error_for_status().map_err(|e| e.to_string())?
            .json().await.map_err(|e| e.to_string())?;
        let latest_ver = json["version"].as_str().unwrap_or("").to_string();
        let download_url = json["download_url"].as_str().unwrap_or("");
        let expected_path = format!("{UPDATE_PATH_PREFIX}reiya-v{latest_ver}/ReiyaAccountManager-{latest_ver}-setup.exe");
        let download_url = validate_update_url(download_url, ".exe").ok()
            .filter(|url| url.path() == expected_path)
            .map(|url| url.to_string()).unwrap_or_default();
        let notes = json["notes"].as_str().unwrap_or("").to_string();
        let has_update = !download_url.is_empty() && version_is_newer(&latest_ver, APP_VERSION);

        Ok(UpdateInfo { has_update, version: latest_ver, download_url, notes, current: APP_VERSION.to_string() })
    }
}

// Public half of the release signing key. The private half lives only in the
// UPDATE_SIGNING_KEY GitHub secret; every release signs the SHA-256 of its installer.
pub(crate) const UPDATE_PUBLIC_KEY: [u8; 32] = [
    0x4e, 0x75, 0x16, 0xd0, 0xb1, 0x75, 0xb9, 0x46, 0x41, 0xed, 0x0f, 0x13, 0x07, 0xbd, 0xac, 0x3f,
    0x77, 0xf3, 0x61, 0x4b, 0x53, 0x33, 0x70, 0x16, 0xf4, 0x9d, 0x97, 0x53, 0xb1, 0x29, 0xa7, 0xdd,
];
pub(crate) const UPDATE_SIGNING_CONTEXT: &[u8] = b"reiya-update-v1:";
pub(crate) const UPDATE_PATH_PREFIX: &str = "/api/reiya/releases/";
pub(crate) const MAX_UPDATE_BYTES: u64 = 400 * 1024 * 1024;

fn is_release_version(version: &str) -> bool {
    let mut parts = version.split('.');
    parts.clone().count() == 3 && parts.all(|part| {
        !part.is_empty() && part.len() <= 9 && (part.len() == 1 || !part.starts_with('0'))
            && part.bytes().all(|digit| digit.is_ascii_digit())
    })
}

pub(crate) fn validate_update_url(raw: &str, suffix: &str) -> Result<url::Url, String> {
    let mut u = url::Url::parse(raw).map_err(|_| "Invalid update URL".to_string())?;
    let error = || "Update URL is not an official Reiya release.".to_string();
    let relative = u.path().strip_prefix(UPDATE_PATH_PREFIX).ok_or_else(error)?;
    let (tag, file) = relative.split_once('/').ok_or_else(error)?;
    let version = tag.strip_prefix("reiya-v").filter(|value| is_release_version(value)).ok_or_else(error)?;
    let expected = match suffix {
        ".exe" => format!("ReiyaAccountManager-{version}-setup.exe"),
        ".sig" => format!("ReiyaAccountManager-{version}-setup.exe.sig"),
        _ => return Err(error()),
    };
    let valid = u.scheme() == "https"
        && matches!(u.host_str(), Some("seisen.store" | "www.seisen.store"))
        && u.port().is_none()
        && u.username().is_empty() && u.password().is_none() && u.query().is_none() && u.fragment().is_none()
        && file == expected;
    if !valid { return Err(error()); }
    // The metadata API returns apex links. Use the canonical host before download.
    u.set_host(Some("www.seisen.store")).map_err(|_| error())?;
    Ok(u)
}

pub(crate) fn update_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let host = attempt.url().host_str().unwrap_or("").to_string();
            let allowed = attempt.url().scheme() == "https"
                && (host == "github.com" || host.ends_with(".githubusercontent.com"));
            if allowed && attempt.previous().len() < 5 { attempt.follow() } else { attempt.error("blocked update redirect") }
        }))
        .build()
        .map_err(|e| e.to_string())
}

pub(crate) fn verify_update_signature(digest: &[u8], signature_b64: &str) -> Result<(), String> {
    use ed25519_dalek::{Signature, Verifier, VerifyingKey};
    let sig_bytes = B64.decode(signature_b64.trim()).map_err(|_| "Update signature is malformed.".to_string())?;
    let sig = Signature::from_slice(&sig_bytes).map_err(|_| "Update signature is malformed.".to_string())?;
    let key = VerifyingKey::from_bytes(&UPDATE_PUBLIC_KEY).map_err(|_| "Built-in update key is invalid.".to_string())?;
    let mut message = UPDATE_SIGNING_CONTEXT.to_vec();
    message.extend_from_slice(digest);
    key.verify(&message, &sig).map_err(|_| "Update signature check failed. The installer was not run.".to_string())
}

// ── Background updates ─────────────────────────────────────────────────────────
// 1. `download_update` downloads and verifies the installer while Reiya keeps running,
//    reporting progress through the "update-progress" event, and records it as pending.
// 2. `install_pending_update` re-verifies that file and runs it ("Restart Reiya").
// A downloaded update survives a restart, so the user can install it later.

/// Only one download at a time.
static UPDATE_DOWNLOADING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(serde::Serialize, serde::Deserialize)]
struct PendingUpdate {
    version: String,
    installer: String,
    sha256: String,
    signature: String,
}

fn updates_root() -> std::path::PathBuf { data_dir().join("updates") }
fn pending_update_path() -> std::path::PathBuf { updates_root().join("pending.json") }

/// A downloaded update that is still newer than this version and whose file still matches.
fn read_pending_update() -> Option<PendingUpdate> {
    let text = fs::read_to_string(pending_update_path()).ok()?;
    let pending: PendingUpdate = serde_json::from_str(&text).ok()?;
    if !is_release_version(&pending.version) || !version_is_newer(&pending.version, APP_VERSION) {
        return None;
    }
    let bytes = fs::read(&pending.installer).ok()?;
    let digest = Sha256::digest(&bytes);
    if hex_lower(&digest) != pending.sha256 || verify_update_signature(&digest, &pending.signature).is_err() {
        return None;
    }
    Some(pending)
}

fn hex_lower(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Version of an already-downloaded, verified update waiting to be installed.
/// Stale or damaged downloads are removed.
#[tauri::command]
pub fn get_pending_update() -> Option<String> {
    match read_pending_update() {
        Some(p) => Some(p.version),
        None => {
            if !UPDATE_DOWNLOADING.load(std::sync::atomic::Ordering::SeqCst) {
                let _ = fs::remove_dir_all(updates_root());
            }
            None
        }
    }
}

/// Download and verify an update in the background. Progress: "update-progress" events with
/// phase "downloading" (percent 0–100), then phase "ready".
#[tauri::command]
pub async fn download_update(app: tauri::AppHandle, url: String, version: String) -> Result<(), String> {
    use futures_util::StreamExt;
    use std::sync::atomic::Ordering;
    use tokio::io::AsyncWriteExt;

    if !is_release_version(&version) || !version_is_newer(&version, APP_VERSION) {
        return Err("This update is not newer than the installed version.".to_string());
    }
    let installer_url = validate_update_url(&url, ".exe")?;
    if installer_url.path() != format!("{UPDATE_PATH_PREFIX}reiya-v{version}/ReiyaAccountManager-{version}-setup.exe") {
        return Err("Update URL does not match the update version.".to_string());
    }
    // Already downloaded and still valid: nothing to do.
    if read_pending_update().is_some_and(|p| p.version == version) {
        app.emit("update-progress", serde_json::json!({ "downloaded": 0, "total": 0, "percent": 100, "phase": "ready" })).ok();
        return Ok(());
    }
    if UPDATE_DOWNLOADING.swap(true, Ordering::SeqCst) {
        return Err("An update is already downloading.".to_string());
    }
    struct Busy;
    impl Drop for Busy { fn drop(&mut self) { UPDATE_DOWNLOADING.store(false, Ordering::SeqCst); } }
    let _busy = Busy;

    let sig_url = validate_update_url(&format!("{}.sig", installer_url.as_str()), ".sig")?;
    let client = update_http_client()?;

    // Fetch the signature first so an unsigned release is rejected before any download.
    let sig_resp = client.get(sig_url).send().await.map_err(|e| e.to_string())?;
    if !sig_resp.status().is_success() {
        return Err("This release is not signed, so it was not downloaded.".to_string());
    }
    let sig_text = sig_resp.text().await.map_err(|e| e.to_string())?;
    if sig_text.len() > 1024 {
        return Err("Update signature is malformed.".to_string());
    }

    let root = updates_root();
    let _ = fs::remove_dir_all(&root);
    let work_dir = root.join(format!("{:016x}", rand::random::<u64>()));
    fs::create_dir_all(&work_dir).map_err(|e| e.to_string())?;
    let installer_path = work_dir.join(format!("ReiyaAccountManager-{version}-setup.exe"));
    let cleanup = |dir: &Path| { let _ = fs::remove_dir_all(dir); };

    let resp = client.get(installer_url).send().await.map_err(|e| { cleanup(&work_dir); e.to_string() })?;
    if !resp.status().is_success() {
        cleanup(&work_dir);
        return Err(format!("Update download failed (HTTP {}).", resp.status().as_u16()));
    }
    let total = resp.content_length().unwrap_or(0);
    if total > MAX_UPDATE_BYTES {
        cleanup(&work_dir);
        return Err("Update file is unexpectedly large.".to_string());
    }
    let mut downloaded: u64 = 0;
    let mut last_percent = u32::MAX;
    let mut hasher = Sha256::new();
    let mut stream = resp.bytes_stream();
    let mut file = tokio::fs::File::create(&installer_path).await.map_err(|e| { cleanup(&work_dir); e.to_string() })?;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| { cleanup(&work_dir); e.to_string() })?;
        downloaded += chunk.len() as u64;
        if downloaded > MAX_UPDATE_BYTES {
            drop(file);
            cleanup(&work_dir);
            return Err("Update file is unexpectedly large.".to_string());
        }
        hasher.update(&chunk);
        file.write_all(&chunk).await.map_err(|e| { cleanup(&work_dir); e.to_string() })?;
        let percent = (downloaded * 100).checked_div(total).unwrap_or(0).min(99) as u32;
        if percent != last_percent {
            last_percent = percent;
            app.emit("update-progress", serde_json::json!({
                "downloaded": downloaded, "total": total, "percent": percent, "phase": "downloading",
            })).ok();
        }
    }
    file.flush().await.map_err(|e| { cleanup(&work_dir); e.to_string() })?;
    drop(file);

    let digest = hasher.finalize();
    if let Err(e) = verify_update_signature(&digest, &sig_text) {
        cleanup(&work_dir);
        return Err(e);
    }
    let pending = PendingUpdate {
        version: version.clone(),
        installer: installer_path.to_string_lossy().into_owned(),
        sha256: hex_lower(&digest),
        signature: sig_text.trim().to_string(),
    };
    let json = serde_json::to_string(&pending).map_err(|e| e.to_string())?;
    fs::write(pending_update_path(), json).map_err(|e| { cleanup(&work_dir); e.to_string() })?;

    app.emit("update-progress", serde_json::json!({
        "downloaded": downloaded, "total": total, "percent": 100, "phase": "ready",
    })).ok();
    Ok(())
}

/// Install the downloaded update: re-verify the file, open the Reiya update window, and exit.
/// The update window runs the installer, checks the result and then opens the new Reiya.
#[tauri::command]
pub fn install_pending_update() -> Result<(), String> {
    let pending = read_pending_update()
        .ok_or_else(|| "The downloaded update is missing or damaged. Please download it again.".to_string())?;
    let installer = std::path::PathBuf::from(&pending.installer);
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;

    // A copy of this program opens the Reiya update window, runs the installer while showing
    // progress, checks the result and only then opens the new Reiya.
    start_update_window(&installer, &current_exe)
        .map_err(|e| format!("Could not open the update window: {e}"))?;
    std::process::exit(0);
}

#[tauri::command]
pub fn get_app_version() -> String { APP_VERSION.to_string() }

/// Checks whether the previous update attempt's silent install failed
/// (see `install_pending_update`'s helper script). Returns the
/// installer's error detail and clears the marker so it's only reported once.
#[tauri::command]
pub fn take_update_failure_marker() -> Option<String> {
    let marker = data_dir().join("update_failed.txt");
    let detail = fs::read_to_string(&marker).ok().map(|s| s.trim().to_string());
    if detail.is_some() {
        let _ = fs::remove_file(&marker);
    }
    detail
}


// ── Update window ─────────────────────────────────────────────────────────────
// A copy of this program (so the installed files can be replaced) shows live progress while the
// real installer runs silently, checks the result, then opens the new Reiya.

pub(crate) struct UpdaterArgs {
    installer: std::path::PathBuf,
    target_exe: std::path::PathBuf,
}

static UPDATER_MODE: std::sync::OnceLock<UpdaterArgs> = std::sync::OnceLock::new();

/// `--updater <installer> <installed exe>` marks this process as the update window.
pub(crate) fn updater_args() -> Option<UpdaterArgs> {
    let mut args = std::env::args().skip(1);
    if args.next()? != "--updater" {
        return None;
    }
    Some(UpdaterArgs { installer: args.next()?.into(), target_exe: args.next()?.into() })
}

fn start_update_window(installer: &std::path::Path, current_exe: &std::path::Path) -> Result<(), String> {
    let dir = std::env::temp_dir().join(format!("reiya-updater-{}", std::process::id()));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let copy = dir.join("reiya-updater.exe");
    fs::copy(current_exe, &copy).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new(&copy)
            .arg("--updater").arg(installer).arg(current_exe)
            .creation_flags(0x0000_0008 | 0x0000_0200) // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (installer, copy);
        Err("The update window is only available on Windows.".into())
    }
}

/// Runs this process as the update window instead of the normal app.
pub(crate) fn run_updater(mut context: tauri::Context, args: UpdaterArgs) {
    let _ = UPDATER_MODE.set(args);
    if let Some(window) = context.config_mut().app.windows.first_mut() {
        window.title = "Reiya Update".into();
        window.width = 640.0;
        window.height = 540.0;
        window.min_width = None;
        window.min_height = None;
        window.resizable = false;
        window.maximizable = false;
        window.decorations = false;
        window.center = true;
    }
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            updater_mode, updater_install, updater_launch, updater_close
        ])
        .run(context)
        .expect("Reiya update window could not start");
}

#[derive(serde::Serialize)]
pub struct UpdaterInfo {
    version: String,
    from: String,
}

/// `Some` only in the update window; the normal app gets `None` and shows its usual UI.
#[tauri::command]
pub fn updater_mode() -> Option<UpdaterInfo> {
    UPDATER_MODE.get()?;
    let version = fs::read_to_string(pending_update_path()).ok()
        .and_then(|t| serde_json::from_str::<PendingUpdate>(&t).ok())
        .map(|p| p.version)
        .unwrap_or_default();
    Some(UpdaterInfo { version, from: APP_VERSION.to_string() })
}

fn folder_size(dir: &std::path::Path) -> u64 {
    let mut total = 0;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            total += if meta.is_dir() { folder_size(&entry.path()) } else { meta.len() };
        }
    }
    total
}

fn installed_exe(target: &std::path::Path) -> Option<std::path::PathBuf> {
    if target.is_file() {
        return Some(target.to_path_buf());
    }
    let dir = target.parent()?;
    ["reiya-account-manager.exe", "Reiya Account Manager.exe"]
        .iter().map(|n| dir.join(n)).find(|p| p.is_file())
}

fn run_update(app: AppHandle, installer: std::path::PathBuf, target: std::path::PathBuf) -> Result<(), String> {
    use std::time::{Duration, Instant};
    let progress = |phase: &str, done: u64, total: u64, speed: f64| {
        let _ = app.emit("updater-progress", serde_json::json!({"phase": phase, "done": done, "total": total, "speed": speed}));
    };

    // Debug builds only: `--updater demo demo` plays the whole sequence without installing anything.
    #[cfg(debug_assertions)]
    if installer.as_os_str() == "demo" {
        let total = 140_000_000u64;
        for step in 0..=100u64 { progress("prepare", step, 100, 0.0); std::thread::sleep(Duration::from_millis(12)); }
        for step in 0..=200u64 {
            progress("install", total * step / 200, total, 38_000_000.0);
            std::thread::sleep(Duration::from_millis(35));
        }
        for step in 0..=40u64 { progress("check", step, 40, 0.0); std::thread::sleep(Duration::from_millis(40)); }
        progress("done", 1, 1, 0.0);
        return Ok(());
    }

    // 1. Prepare: the download is checked again (hash + signature) right before it runs.
    progress("prepare", 0, 100, 0.0);
    let pending = read_pending_update()
        .filter(|p| std::path::Path::new(&p.installer) == installer.as_path())
        .ok_or("The downloaded update is missing or damaged. Please download it again.")?;
    // The installer must not start while the old Reiya is still closing (up to 15 s).
    let mut sys = sysinfo::System::new();
    let deadline = Instant::now() + Duration::from_secs(15);
    let mut step = 0u64;
    loop {
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        let running = sys.processes().values().any(|p| p.exe().is_some_and(|e| e == target.as_path()));
        step = (step + 4).min(100);
        progress("prepare", step, 100, 0.0);
        if (!running && step >= 100) || Instant::now() > deadline {
            break;
        }
        std::thread::sleep(Duration::from_millis(60));
    }

    // 2. Install: the real installer runs silently; this window is the only interface.
    let dir = target.parent().ok_or("Invalid install location.")?.to_path_buf();
    let expected = folder_size(&dir).max(60_000_000);
    let before = folder_size(&dir);
    let began = Instant::now();
    let mut cmd = std::process::Command::new(&installer);
    cmd.arg("/S");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start the installer: {e}"))?;

    // Progress only moves forward in small steps so no part of the bar is skipped. Real growth of
    // the install folder and an elapsed-time estimate both pull it along.
    let step_limit = (expected / 200).max(1);
    let (mut shown, mut last_at, mut speed) = (0u64, Instant::now(), 0f64);
    progress("install", 0, expected, 0.0);
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        std::thread::sleep(Duration::from_millis(60));
        let grown = folder_size(&dir).saturating_sub(before);
        let elapsed = began.elapsed().as_secs_f64();
        let timed = (expected as f64 * 0.9 * (1.0 - (-elapsed / 8.0).exp())) as u64;
        let target_bytes = grown.max(timed).min(expected / 100 * 97);
        let next = target_bytes.min(shown + step_limit).max(shown);
        let now = Instant::now();
        let seconds = now.duration_since(last_at).as_secs_f64().max(0.001);
        let instant = (next - shown) as f64 / seconds;
        speed = if speed == 0.0 { instant } else { speed * 0.8 + instant * 0.2 };
        shown = next;
        last_at = now;
        progress("install", shown, expected, speed);
    };
    if !status.success() {
        let detail = format!("Installer exited with code {}", status.code().unwrap_or(-1));
        let _ = fs::write(data_dir().join("update_failed.txt"), &detail);
        return Err(format!("The installer stopped. {detail}."));
    }
    for i in 1..=40u64 {
        progress("install", shown + (expected - shown) * i / 40, expected, speed);
        std::thread::sleep(Duration::from_millis(15));
    }

    // 3. Check files: the new program must be in place before Reiya is opened.
    for step in 1..=40 {
        progress("check", step, 40, 0.0);
        std::thread::sleep(Duration::from_millis(25));
    }
    let exe = installed_exe(&target).ok_or("Reiya was installed, but its program file could not be found.")?;
    if fs::metadata(&exe).map(|m| m.len()).unwrap_or(0) < 1_000_000 {
        return Err("The installed program looks incomplete.".into());
    }
    let _ = fs::remove_file(data_dir().join("update_failed.txt"));
    let _ = fs::remove_file(pending_update_path());
    let _ = fs::remove_file(&pending.installer);
    progress("done", 1, 1, 0.0);
    Ok(())
}

#[tauri::command]
pub async fn updater_install(app: AppHandle) -> Result<(), String> {
    let args = UPDATER_MODE.get().ok_or("Not in update mode.")?;
    let (installer, target) = (args.installer.clone(), args.target_exe.clone());
    tauri::async_runtime::spawn_blocking(move || run_update(app, installer, target))
        .await
        .map_err(|e| e.to_string())?
}

/// Opens the installed Reiya, then closes this window and removes the temporary copy of itself.
#[tauri::command]
pub fn updater_launch(app: AppHandle) -> Result<(), String> {
    let args = UPDATER_MODE.get().ok_or("Not in update mode.")?;
    #[cfg(debug_assertions)]
    if args.installer.as_os_str() == "demo" {
        app.exit(0);
        return Ok(());
    }
    let exe = installed_exe(&args.target_exe).ok_or("Reiya is not installed.")?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new(&exe)
            .creation_flags(0x0000_0008 | 0x0000_0200)
            .spawn()
            .map_err(|e| e.to_string())?;
        if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())) {
            if dir.file_name().is_some_and(|n| n.to_string_lossy().starts_with("reiya-updater-")) {
                let _ = std::process::Command::new("cmd")
                    .args(["/C", &format!("timeout /t 3 /nobreak >nul & rmdir /s /q \"{}\"", dir.display())])
                    .creation_flags(0x0800_0000)
                    .spawn();
            }
        }
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub fn updater_close(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_signature_matches_signing_script() {
        // Signature produced by scripts/sign-update.cjs over the bytes "reiya-test-installer".
        let sig = "G9LXFedIj9xjT52WtmA/JRimjYPuedpKqeP+qslqYb+ztbrnwLjGckzG7kq+7ZeY69nKh22PtUE5PYvF3VlIAA==";
        let digest = Sha256::digest(b"reiya-test-installer");
        assert!(verify_update_signature(&digest, sig).is_ok());
        let tampered = Sha256::digest(b"reiya-test-installer!");
        assert!(verify_update_signature(&tampered, sig).is_err());
    }

    #[test]
    fn update_urls_are_restricted_to_official_releases() {
        let ok = "https://seisen.store/api/reiya/releases/reiya-v1.2.0/ReiyaAccountManager-1.2.0-setup.exe";
        let canonical = ok.replace("://seisen.store/", "://www.seisen.store/");
        assert_eq!(validate_update_url(ok, ".exe").unwrap().as_str(), canonical);
        assert_eq!(validate_update_url(&canonical, ".exe").unwrap().as_str(), canonical);
        let signature = format!("{canonical}.sig");
        assert_eq!(validate_update_url(&format!("{ok}.sig"), ".sig").unwrap().as_str(), signature);
        for bad in [
            "http://seisen.store/api/reiya/releases/reiya-v1.2.0/ReiyaAccountManager-1.2.0-setup.exe",
            "https://evil.example/api/reiya/releases/reiya-v1.2.0/ReiyaAccountManager-1.2.0-setup.exe",
            "https://seisen.store/api/reiya/releases/reiya-v01.2.0/ReiyaAccountManager-01.2.0-setup.exe",
            "https://seisen.store/api/reiya/releases/reiya-v1.2.0/ReiyaAccountManager-1.1.0-setup.exe",
            "https://seisen.store/api/reiya/releases/reiya-v1.2.0/../foreign.exe",
            "https://seisen.store/api/reiya/releases/reiya-v1.2.0/ReiyaAccountManager-1.2.0-setup.exe?x=1",
        ] {
            assert!(validate_update_url(bad, ".exe").is_err(), "{bad}");
        }
    }
}

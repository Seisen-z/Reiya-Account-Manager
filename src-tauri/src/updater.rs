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

// ── Updating ───────────────────────────────────────────────────────────────────
// 1. `start_update` starts a copy of this program as the update window and closes Reiya, so the
//    app itself never shows download progress.
// 2. That window calls `download_update` (progress: "update-progress" events), then
//    `install_pending_update`, which runs Reiya Setup. Setup reopens Reiya.

/// What the update window was started to do.
#[derive(serde::Serialize, Clone)]
pub struct UpdateJob {
    version: String,
    url: String,
    /// The installed Reiya, reopened if the update is closed or fails.
    #[serde(skip)]
    pub(crate) app_exe: std::path::PathBuf,
}

static UPDATE_JOB: std::sync::OnceLock<UpdateJob> = std::sync::OnceLock::new();
const UPDATE_FLAG: &str = "--update";

/// Kept outside `updates_root`, which is emptied before each download.
pub(crate) fn updater_dir() -> std::path::PathBuf { data_dir().join("updater") }

/// Reads `--update <version> <url> <app exe>`. Some(job) means this process is the update window.
pub(crate) fn update_job_from_args(mut args: impl Iterator<Item = String>) -> Option<UpdateJob> {
    if args.next().as_deref() != Some(UPDATE_FLAG) {
        return None;
    }
    let (version, url, app_exe) = (args.next()?, args.next()?, args.next()?);
    Some(UpdateJob { version, url, app_exe: app_exe.into() })
}

/// Runs the window of the update process instead of the normal app.
pub(crate) fn run_update_window(job: UpdateJob) {
    let app_exe = job.app_exe.clone();
    let _ = UPDATE_JOB.set(job);

    let mut context = tauri::generate_context!();
    if let Some(window) = context.config_mut().app.windows.first_mut() {
        window.url = tauri::WebviewUrl::App("updater".into());
        window.title = "Reiya Setup".into();
        (window.width, window.height) = (620.0, 640.0);
        (window.min_width, window.min_height) = (None, None);
        window.resizable = false;
        window.maximizable = false;
    }

    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_update_job, download_update, install_pending_update])
        .on_window_event(move |_, event| {
            // Closed before the installer started: put the user back in Reiya.
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let _ = std::process::Command::new(&app_exe).spawn();
            }
        })
        .run(context);
    if let Err(error) = result {
        eprintln!("The update window could not start: {error}");
    }
}

#[tauri::command]
pub fn get_update_job() -> Result<UpdateJob, String> {
    UPDATE_JOB.get().cloned().ok_or_else(|| "There is no update to install.".to_string())
}

/// Hand over to the update window and close Reiya.
#[tauri::command]
pub fn start_update(url: String, version: String) -> Result<(), String> {
    if !is_release_version(&version) || !version_is_newer(&version, APP_VERSION) {
        return Err("This update is not newer than the installed version.".to_string());
    }
    let url = validate_update_url(&url, ".exe")?;
    let app_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = updater_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // A different file name, so the installer does not close the update window with Reiya.
    let updater_exe = dir.join("reiya-updater.exe");
    fs::copy(&app_exe, &updater_exe).map_err(|e| format!("Could not prepare the update: {e}"))?;
    std::process::Command::new(&updater_exe)
        .args([UPDATE_FLAG, &version, url.as_str()])
        .arg(&app_exe)
        .spawn()
        .map_err(|e| format!("Could not start the update window: {e}"))?;
    std::process::exit(0);
}

/// Only one download at a time.
static UPDATE_DOWNLOADING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Set by `cancel_update_download` to abort an active in-app download cleanly.
static UPDATE_CANCELLED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Ask the active update download (if any) to stop and clean up partial files.
#[tauri::command]
pub fn cancel_update_download() {
    UPDATE_CANCELLED.store(true, std::sync::atomic::Ordering::SeqCst);
}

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

/// Download and verify an update. Progress: "update-progress" events with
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
    UPDATE_CANCELLED.store(false, Ordering::SeqCst);
    struct Busy;
    impl Drop for Busy {
        fn drop(&mut self) {
            UPDATE_DOWNLOADING.store(false, Ordering::SeqCst);
            UPDATE_CANCELLED.store(false, Ordering::SeqCst);
        }
    }
    let _busy = Busy;

    let sig_url = validate_update_url(&format!("{}.sig", installer_url.as_str()), ".sig")?;
    let client = update_http_client()?;

    // Fetch the signature first so an unsigned release is rejected before any download.
    let sig_resp = client.get(sig_url).send().await.map_err(|e| e.to_string())?;
    if UPDATE_CANCELLED.load(Ordering::SeqCst) {
        return Err("CANCELLED".to_string());
    }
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

    if UPDATE_CANCELLED.load(Ordering::SeqCst) {
        cleanup(&work_dir);
        return Err("CANCELLED".to_string());
    }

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
    app.emit("update-progress", serde_json::json!({
        "downloaded": 0u64, "total": total, "percent": 0u32, "phase": "downloading",
    })).ok();
    let mut downloaded: u64 = 0;
    let mut last_percent = 0u32;
    let mut last_emit = std::time::Instant::now();
    let mut hasher = Sha256::new();
    let mut stream = resp.bytes_stream();
    let mut file = tokio::fs::File::create(&installer_path).await.map_err(|e| { cleanup(&work_dir); e.to_string() })?;
    while let Some(chunk) = stream.next().await {
        if UPDATE_CANCELLED.load(Ordering::SeqCst) {
            drop(file);
            cleanup(&work_dir);
            return Err("CANCELLED".to_string());
        }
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
        if percent != last_percent || last_emit.elapsed() >= std::time::Duration::from_millis(200) {
            last_percent = percent;
            last_emit = std::time::Instant::now();
            app.emit("update-progress", serde_json::json!({
                "downloaded": downloaded, "total": total, "percent": percent, "phase": "downloading",
            })).ok();
        }
    }
    file.flush().await.map_err(|e| { cleanup(&work_dir); e.to_string() })?;
    drop(file);

    if UPDATE_CANCELLED.load(Ordering::SeqCst) {
        cleanup(&work_dir);
        return Err("CANCELLED".to_string());
    }

    app.emit("update-progress", serde_json::json!({
        "downloaded": downloaded, "total": total, "percent": 100u32, "phase": "verifying",
    })).ok();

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

/// Install the downloaded update: re-verify the file, start the silent installer, and exit.
/// The installer reopens Reiya on the new version.
#[tauri::command]
pub fn install_pending_update() -> Result<(), String> {
    let pending = read_pending_update()
        .ok_or_else(|| "The downloaded update is missing or damaged. Please download it again.".to_string())?;
    let installer = std::path::PathBuf::from(&pending.installer);
    let work_dir = installer.parent().ok_or_else(|| "Invalid update location.".to_string())?.to_path_buf();
    // In the update window the running program is a temporary copy; reopen the installed one.
    let current_exe = match UPDATE_JOB.get() {
        Some(job) => job.app_exe.clone(),
        None => std::env::current_exe().map_err(|e| e.to_string())?,
    };
    let failed_marker = data_dir().join("update_failed.txt");

    // The NSIS installer starts the installed executable with /R, even when the
    // update changes its filename. On failure, reopen the previous executable.
    let script = format!(
        "@echo off\r\ntimeout /t 2 /nobreak >nul\r\nstart /wait \"\" \"{tmp}\" /S /R\r\nif errorlevel 1 (\r\n  echo Installer exited with code %errorlevel%>\"{marker}\"\r\n  if exist \"{exe}\" start \"\" \"{exe}\"\r\n) else (\r\n  del \"{marker}\" >nul 2>&1\r\n  del \"{pending}\" >nul 2>&1\r\n)\r\ndel \"%~0\"\r\n",
        tmp = installer.display(),
        marker = failed_marker.display(),
        exe = current_exe.display(),
        pending = pending_update_path().display(),
    );
    let script_path = work_dir.join("reiya_updater.bat");
    fs::write(&script_path, &script).map_err(|e| e.to_string())?;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd")
            .args(["/C", &script_path.to_string_lossy()])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .spawn()
            .map_err(|e| format!("Failed to start updater helper: {}", e))?;
    }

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


#[cfg(test)]
mod tests {
    #[test]
    fn update_window_starts_only_with_the_full_update_arguments() {
        let parse = |args: &[&str]| super::update_job_from_args(args.iter().map(|a| a.to_string()));
        assert!(parse(&[]).is_none());
        assert!(parse(&["--update", "9.9.9"]).is_none());
        let job = parse(&["--update", "9.9.9", "https://example.test/a.exe", "reiya.exe"]).unwrap();
        assert_eq!((job.version.as_str(), job.app_exe.to_str()), ("9.9.9", Some("reiya.exe")));
    }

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

//! Running Roblox sessions: matching them to accounts, closing them, history and auto-rejoin.
use super::*;
use std::{ffi::OsStr, sync::atomic::{AtomicU64, Ordering}, time::{Duration, Instant}};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, UpdateKind};

pub(crate) fn is_roblox_name(name: &OsStr) -> bool {
    let name = name.to_string_lossy().to_lowercase();
    name == "robloxplayerbeta.exe" || name == "roblox.exe" || name == "roblox"
}

/// Process list with command lines, which hold the ID Reiya uses to recognise its own launches.
fn refresh(system: &mut System) {
    system.refresh_processes_specifics(ProcessesToUpdate::All, true,
        ProcessRefreshKind::nothing().with_cmd(UpdateKind::OnlyIfNotSet));
}

// ── What to launch again ──────────────────────────────────────────────────────

/// How an account was last launched, so a rejoin goes to the same place and private server.
#[derive(Clone)]
pub(crate) struct Relaunch {
    pub place_id: Option<String>,
    pub access_code: Option<String>,
    pub game_name: Option<String>,
    pub app_mode: bool,
    pub use_bootstrapper: bool,
}

static LAST_LAUNCHES: Mutex<Option<HashMap<i64, Relaunch>>> = Mutex::new(None);

pub(crate) fn remember_launch(user_id: i64, launch: Relaunch) {
    LAST_LAUNCHES.lock().unwrap_or_else(|e| e.into_inner())
        .get_or_insert_with(HashMap::new).insert(user_id, launch);
}

/// Falls back to the saved session when Reiya was restarted while the account was playing.
fn relaunch_for(info: &SessionInfo) -> Relaunch {
    let known = LAST_LAUNCHES.lock().unwrap_or_else(|e| e.into_inner())
        .as_ref().and_then(|all| all.get(&info.user_id).cloned());
    known.unwrap_or_else(|| {
        let app_mode = info.game_name == "Roblox App";
        Relaunch {
            place_id: (!app_mode).then(|| info.place_id.clone()),
            access_code: None,
            game_name: Some(info.game_name.clone()),
            app_mode,
            use_bootstrapper: read_bool_setting("UseBootstrapperLaunch", true),
        }
    })
}

pub(crate) async fn relaunch(app: &AppHandle, info: &SessionInfo) -> Result<u32, String> {
    let launch = relaunch_for(info);
    launch_account_now(info.user_id, launch.place_id, None, launch.access_code, launch.game_name,
        launch.use_bootstrapper, Some(launch.app_mode), app.state(), app.state(), app.clone()).await
}

// ── Closing ───────────────────────────────────────────────────────────────────

/// Windows Reiya is closing itself, so the watchdog does not treat them as a disconnect.
static CLOSING: Mutex<Vec<(u32, Instant)>> = Mutex::new(Vec::new());

fn expect_close(pid: u32) {
    let mut closing = CLOSING.lock().unwrap_or_else(|e| e.into_inner());
    closing.retain(|(p, at)| *p != pid && at.elapsed() < Duration::from_secs(120));
    closing.push((pid, Instant::now()));
}

fn was_closed_by_reiya(pid: u32) -> bool {
    let mut closing = CLOSING.lock().unwrap_or_else(|e| e.into_inner());
    let before = closing.len();
    closing.retain(|(p, _)| *p != pid);
    closing.len() != before
}

/// Ends a Roblox process on purpose. Anything that is not Roblox is left alone: Windows reuses
/// process IDs, so an ID from a list a few seconds old may belong to another program.
pub(crate) fn close_process(process: &sysinfo::Process) -> bool {
    if !is_roblox_name(process.name()) { return false; }
    let pid = process.pid().as_u32();
    expect_close(pid);
    let closed = process.kill();
    if !closed { was_closed_by_reiya(pid); }
    closed
}

/// Takes the session of a process out of the tracker. Whoever takes it records its end.
fn take_session(tracker: &SessionTracker, pid: u32, tracker_id: Option<u64>) -> Option<SessionInfo> {
    let mut map = tracker.0.lock().unwrap_or_else(|e| e.into_inner());
    let key = tracker_id.filter(|id| map.contains_key(id))
        .or_else(|| map.iter().find(|(_, (p, _))| *p == Some(pid)).map(|(&id, _)| id))?;
    map.remove(&key).map(|(_, info)| info)
}

#[tauri::command]
pub async fn kill_session(app: AppHandle, pid: u32) -> Result<(), String> {
    blocking(move || {
        let mut system = System::new();
        refresh(&mut system);
        let process = system.process(Pid::from_u32(pid)).filter(|p| is_roblox_name(p.name()))
            .ok_or("This Roblox window is already closed.")?;
        if !close_process(process) {
            return Err("Windows did not let Reiya close this Roblox window.".to_string());
        }
        let tracker = app.state::<SessionTracker>().inner().clone();
        if let Some(info) = take_session(&tracker, pid, extract_browser_tracker_id(process.cmd())) {
            session_removed(&app, &tracker);
            was_closed_by_reiya(pid);
            end_session(&app, pid, info, false);
        } else {
            let _ = app.emit("session-status-changed", ());
        }
        Ok(())
    }).await?
}

/// Roblox windows open on this PC, started by Reiya or not.
pub(crate) fn running_count() -> usize {
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    system.processes().values().filter(|p| is_roblox_name(p.name())).count()
}

/// Closes an account's Roblox and joins the same place and private server again.
#[tauri::command]
pub async fn rejoin_session(app: AppHandle, pid: u32) -> Result<(), String> {
    let batch = CANCELLED_BEFORE.load(Ordering::SeqCst);
    let closing = app.clone();
    let info = blocking(move || {
        let mut system = System::new();
        refresh(&mut system);
        let process = system.process(Pid::from_u32(pid)).filter(|p| is_roblox_name(p.name()))
            .ok_or("This Roblox window is already closed.")?;
        let tracker_id = extract_browser_tracker_id(process.cmd());
        let tracker = closing.state::<SessionTracker>().inner().clone();
        // Know where to return to before closing anything.
        let info = {
            let map = tracker.0.lock().unwrap_or_else(|e| e.into_inner());
            tracker_id.and_then(|id| map.get(&id))
                .or_else(|| map.values().find(|(p, _)| *p == Some(pid)))
                .map(|(_, info)| info.clone())
        }.ok_or("This Roblox window was not opened by Reiya, so it can't rejoin.")?;
        if !close_process(process) {
            return Err("Windows did not let Reiya close this Roblox window.".to_string());
        }
        if let Some(info) = take_session(&tracker, pid, tracker_id) {
            session_removed(&closing, &tracker);
            was_closed_by_reiya(pid);
            end_session(&closing, pid, info, false);
        }
        Ok(info)
    }).await??;
    // Roblox needs a moment to let go of the account, or it reports a second device.
    tokio::time::sleep(Duration::from_secs(5)).await;
    let playing = app.state::<SessionTracker>().0.lock().unwrap_or_else(|e| e.into_inner())
        .values().any(|(_, s)| s.user_id == info.user_id);
    if playing || CANCELLED_BEFORE.load(Ordering::SeqCst) != batch {
        return Ok(());
    }
    relaunch(&app, &info).await?;
    let _ = app.emit("session-status-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn kill_all_sessions(app: AppHandle) -> Result<u32, String> {
    blocking(move || {
        // Also call off rejoins that are still waiting.
        CANCELLED_BEFORE.fetch_add(1, Ordering::SeqCst);
        let mut system = System::new();
        refresh(&mut system);
        let tracker = app.state::<SessionTracker>().inner().clone();
        let mut closed = 0;
        for process in system.processes().values().filter(|p| close_process(p)) {
            closed += 1;
            let pid = process.pid().as_u32();
            if let Some(info) = take_session(&tracker, pid, extract_browser_tracker_id(process.cmd())) {
                was_closed_by_reiya(pid);
                end_session(&app, pid, info, false);
            }
        }
        session_removed(&app, &tracker);
        let _ = app.emit("session-status-changed", ());
        closed
    }).await
}

#[tauri::command]
pub async fn get_live_sessions(app: AppHandle) -> Result<Vec<SessionDto>, String> {
    blocking(move || {
        let sessions = app.state::<SessionTracker>().0.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let mut system = System::new();
        refresh(&mut system);
        system.processes().values().filter(|p| is_roblox_name(p.name())).map(|p| {
            let pid = p.pid().as_u32();
            // By the tracker ID on the command line, else by the process the watchdog matched.
            let info = extract_browser_tracker_id(p.cmd()).and_then(|id| sessions.get(&id))
                .or_else(|| sessions.values().find(|(matched, _)| *matched == Some(pid)))
                .map(|(_, info)| info.clone());
            SessionDto {
                pid,
                user_id: info.as_ref().map(|i| i.user_id),
                username: info.as_ref().map(|i| i.username.clone()),
                avatar_url: info.as_ref().map(|i| i.avatar_url.clone()),
                game_name: info.as_ref().map(|i| i.game_name.clone()),
                start_time: info.map(|i| i.start_time),
            }
        }).collect()
    }).await
}

// ── Session end ───────────────────────────────────────────────────────────────

fn parse_time(text: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(text).ok().map(|t| t.with_timezone(&Utc))
}

/// Saves the tracker and shows the newest remaining game on Discord.
fn session_removed(app: &AppHandle, tracker: &SessionTracker) {
    save_session_tracker(tracker);
    let map = tracker.0.lock().unwrap_or_else(|e| e.into_inner());
    let page = app.state::<DiscordRpcPage>();
    let mut current = page.0.lock().unwrap_or_else(|e| e.into_inner());
    if current.starts_with("Playing ") {
        let latest = map.values().max_by(|(_, a), (_, b)| a.start_time.cmp(&b.start_time));
        *current = latest.map_or_else(|| "On Home".to_string(), |(_, info)| format!("Playing {}", info.game_name));
    }
}

fn append_session_record(record: SessionRecord) {
    static HISTORY_IO: Mutex<()> = Mutex::new(());
    if !read_bool_setting("SessionHistoryEnabled", true) { return; }
    let _io = HISTORY_IO.lock().unwrap_or_else(|e| e.into_inner());
    let mut history = load_session_history();
    history.insert(0, record);
    history.truncate(read_usize_setting("SessionHistoryMaxRecords", 5000).clamp(10, 5000));
    if let Ok(s) = serde_json::to_string_pretty(&history) {
        let _ = atomic_write(&session_history_path(), s);
    }
}

/// Records a finished session. `unexpected` means Roblox closed without being closed from Reiya.
fn end_session(app: &AppHandle, pid: u32, info: SessionInfo, unexpected: bool) {
    let end = Utc::now();
    let length = end.signed_duration_since(parse_time(&info.start_time).unwrap_or(end));
    let minutes = length.num_minutes();
    append_session_record(SessionRecord {
        username: info.username.clone(),
        user_id: info.user_id,
        avatar_url: info.avatar_url.clone(),
        game_name: info.game_name.clone(),
        place_id: info.place_id.clone(),
        start_time: info.start_time.clone(),
        end_time: end.to_rfc3339(),
        duration_minutes: minutes,
    });
    append_event(EventEntry {
        timestamp: end.to_rfc3339(),
        kind: "killed".into(),
        user_id: Some(info.user_id),
        username: Some(info.username.clone()),
        avatar_url: Some(info.avatar_url.clone()),
        detail: format!("Session for '{}' on '{}' ended after {} minutes (PID {})", info.username, info.game_name, minutes, pid),
    });
    let _ = app.emit("session-status-changed", ());
    alerts::notify_webhook(format!("**{}** stopped playing {} after {} min.", info.username, info.game_name, minutes));
    if unexpected {
        if read_bool_setting("DisconnectAlertEnabled", true) {
            alerts::send_notification(app, "Session Ended", &format!("{} finished playing {} ({} min)", info.username, info.game_name, minutes));
            alerts::play_alert();
        }
        schedule_rejoin(app, info, length.num_seconds());
    }
}

// ── Auto-rejoin ───────────────────────────────────────────────────────────────

static REJOINS: Mutex<Option<HashMap<i64, u32>>> = Mutex::new(None);
/// Raised by "Close all", which cancels every rejoin scheduled before it.
static CANCELLED_BEFORE: AtomicU64 = AtomicU64::new(0);
/// A session this long counts as a working rejoin, so the attempts start over.
const STABLE_SESSION_SECS: i64 = 600;

/// Which attempt comes next, or None once the limit is used up.
fn next_attempt(used: u32, session_secs: i64, max: u32) -> Option<u32> {
    let used = if session_secs >= STABLE_SESSION_SECS { 0 } else { used };
    (used < max).then_some(used + 1)
}

fn rejoin_enabled(user_id: i64) -> bool {
    read_bool_setting("AutoRejoinEnabled", false)
        || load_stored().iter().any(|a| a.user_id == user_id && a.auto_rejoin_enabled)
}

fn set_attempts(user_id: i64, attempts: u32) {
    REJOINS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(user_id, attempts);
}

fn schedule_rejoin(app: &AppHandle, info: SessionInfo, session_secs: i64) {
    if !rejoin_enabled(info.user_id) { return; }
    let max = read_usize_setting("AutoRejoinMaxAttempts", 3).clamp(1, 50) as u32;
    let used = REJOINS.lock().unwrap_or_else(|e| e.into_inner())
        .as_ref().and_then(|all| all.get(&info.user_id).copied()).unwrap_or(0);
    let Some(mut attempt) = next_attempt(used, session_secs, max) else {
        log_rejoin(&info, format!("Stopped rejoining '{}' after {} attempts", info.username, max));
        return;
    };
    let app = app.clone();
    let batch = CANCELLED_BEFORE.load(Ordering::SeqCst);
    tauri::async_runtime::spawn(async move {
        loop {
            set_attempts(info.user_id, attempt);
            let delay = read_usize_setting("AutoRejoinDelaySeconds", 30).clamp(3, 3600) as u64;
            tokio::time::sleep(Duration::from_secs(delay)).await;
            // Switched off, "Close all" pressed, or launched again by hand in the meantime.
            let playing = app.state::<SessionTracker>().0.lock().unwrap_or_else(|e| e.into_inner())
                .values().any(|(_, s)| s.user_id == info.user_id);
            if playing || CANCELLED_BEFORE.load(Ordering::SeqCst) != batch || !rejoin_enabled(info.user_id) {
                return;
            }
            match relaunch(&app, &info).await {
                Ok(_) => {
                    log_rejoin(&info, format!("Rejoined '{}' with '{}' (attempt {} of {})", info.game_name, info.username, attempt, max));
                    let _ = app.emit("session-status-changed", ());
                    return;
                }
                Err(e) => log_rejoin(&info, format!("Could not rejoin with '{}' (attempt {} of {}): {}", info.username, attempt, max, e)),
            }
            if attempt >= max { return; }
            attempt += 1;
        }
    });
}

fn log_rejoin(info: &SessionInfo, detail: String) {
    append_event(EventEntry {
        timestamp: Utc::now().to_rfc3339(),
        kind: "rejoin".into(),
        user_id: Some(info.user_id),
        username: Some(info.username.clone()),
        avatar_url: Some(info.avatar_url.clone()),
        detail,
    });
}

// ── Watchdog ──────────────────────────────────────────────────────────────────

/// Follows every session Reiya launched until its Roblox process or window is gone.
pub(crate) fn start_watchdog(app: AppHandle) {
    let tracker = app.state::<SessionTracker>().inner().clone();
    // Whether each client has shown a window, and for how many checks it has had none since.
    let mut windows: HashMap<u32, (bool, u32)> = HashMap::new();
    let mut system = System::new();
    std::thread::spawn(move || loop {
        let busy = !tracker.0.lock().unwrap_or_else(|e| e.into_inner()).is_empty();
        std::thread::sleep(Duration::from_secs(if busy { 3 } else { 8 }));
        if tracker.0.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
            windows.clear();
            continue;
        }
        refresh(&mut system);
        let (ended, joined, changed) = check_sessions(&system, &tracker, &mut windows);
        if changed { session_removed(&app, &tracker); }
        for info in joined { announce_join(&app, &info); }
        for (pid, info) in ended {
            let unexpected = !was_closed_by_reiya(pid);
            end_session(&app, pid, info, unexpected);
        }
    });
}

fn announce_join(app: &AppHandle, info: &SessionInfo) {
    let _ = app.emit("session-status-changed", ());
    alerts::notify_webhook(format!("**{}** started playing {}.", info.username, info.game_name));
    if read_bool_setting("LaunchSuccessAlert", false) {
        alerts::send_notification(app, "Roblox opened", &format!("{} is playing {}", info.username, info.game_name));
    }
}

type Ended = Vec<(u32, SessionInfo)>;

/// One look at all sessions: the ones that ended, the ones whose window just appeared, and
/// whether any left the tracker.
fn check_sessions(system: &System, tracker: &SessionTracker, windows: &mut HashMap<u32, (bool, u32)>) -> (Ended, Vec<SessionInfo>, bool) {
    let players: Vec<_> = system.processes().values().filter(|p| is_roblox_name(p.name())).collect();
    let by_tracker: HashMap<u64, u32> = players.iter()
        .filter_map(|p| Some((extract_browser_tracker_id(p.cmd())?, p.pid().as_u32()))).collect();
    let now = Utc::now();
    let (mut ended, mut joined, mut gone) = (Vec::new(), Vec::new(), Vec::new());
    let mut map = tracker.0.lock().unwrap_or_else(|e| e.into_inner());

    for (&id, (pid, info)) in map.iter_mut() {
        if let Some(&running) = by_tracker.get(&id) { *pid = Some(running); }
        let age = now.signed_duration_since(parse_time(&info.start_time).unwrap_or(now)).num_seconds();
        let Some(pid) = *pid else {
            // Roblox never started, or could not be recognised.
            if age > 120 { gone.push(id); }
            continue;
        };
        let mut over = !players.iter().any(|p| p.pid().as_u32() == pid);
        if !over {
            let state = windows.entry(pid).or_insert((false, 0));
            if process_has_window(pid) {
                // Sessions older than this were already open before Reiya started.
                if !state.0 && age < 300 { joined.push(info.clone()); }
                *state = (true, 0);
            } else if state.0 && age > 45 {
                // Roblox swaps windows while loading, so only count later in the session.
                state.1 += 1;
                over = state.1 >= 5;
            }
        }
        if over {
            windows.remove(&pid);
            gone.push(id);
            ended.push((pid, info.clone()));
        }
    }
    for id in &gone { map.remove(id); }

    // Some launchers omit the tracker ID. Only infer a match with one pending account and one
    // plausible untracked player.
    let matched: std::collections::HashSet<u32> = map.values().filter_map(|(pid, _)| *pid).collect();
    let mut pending: Vec<_> = map.values_mut().filter(|(pid, _)| pid.is_none()).collect();
    if let [(pid, info)] = pending.as_mut_slice() {
        if let Some(started) = parse_time(&info.start_time) {
            let candidates: Vec<_> = players.iter().filter(|p| !matched.contains(&p.pid().as_u32())
                && extract_browser_tracker_id(p.cmd()).is_none()
                && p.start_time() as i64 >= started.timestamp() - 2).collect();
            if let [only] = candidates.as_slice() { *pid = Some(only.pid().as_u32()); }
        }
    }
    (ended, joined, !gone.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(user_id: i64, started: DateTime<Utc>) -> SessionInfo {
        SessionInfo {
            user_id, username: format!("user{user_id}"), avatar_url: String::new(),
            game_name: "Game".into(), place_id: "1".into(), start_time: started.to_rfc3339(),
        }
    }

    #[test]
    fn rejoin_attempts_run_out_and_start_over_after_a_stable_session() {
        assert_eq!(next_attempt(0, 5, 3), Some(1));
        assert_eq!(next_attempt(2, 5, 3), Some(3));
        assert_eq!(next_attempt(3, 5, 3), None);
        assert_eq!(next_attempt(3, STABLE_SESSION_SECS, 3), Some(1));
    }

    #[test]
    fn closing_from_reiya_is_not_a_disconnect() {
        expect_close(4_000_000_001);
        assert!(was_closed_by_reiya(4_000_000_001));
        assert!(!was_closed_by_reiya(4_000_000_001), "a reused process ID must not inherit it");
    }

    #[test]
    fn a_closed_client_ends_its_session_and_a_failed_launch_is_dropped_without_a_record() {
        let system = System::new(); // no Roblox running
        let now = Utc::now();
        let tracker = SessionTracker(Arc::new(Mutex::new(HashMap::from([
            (1, (Some(4_000_000_002), info(1, now))),
            (2, (None, info(2, now - chrono::Duration::seconds(300)))),
            (3, (None, info(3, now))),
        ]))));
        let (ended, joined, changed) = check_sessions(&system, &tracker, &mut HashMap::new());
        assert!(changed && joined.is_empty());
        assert_eq!(ended.iter().map(|(pid, i)| (*pid, i.user_id)).collect::<Vec<_>>(), [(4_000_000_002, 1)]);
        assert_eq!(tracker.0.lock().unwrap().keys().copied().collect::<Vec<_>>(), [3], "still starting up");
    }

    #[test]
    fn history_follows_its_settings() {
        let _dir = test_support::TempAppData::new();
        let record = || SessionRecord {
            username: "a".into(), user_id: 1, avatar_url: String::new(), game_name: "g".into(), place_id: "1".into(),
            start_time: String::new(), end_time: String::new(), duration_minutes: 1,
        };
        update_settings(|s| { s.insert("SessionHistoryMaxRecords".into(), 10.into()); }).unwrap();
        for _ in 0..12 { append_session_record(record()); }
        assert_eq!(load_session_history().len(), 10);
        update_settings(|s| { s.insert("SessionHistoryEnabled".into(), false.into()); }).unwrap();
        fs::remove_file(session_history_path()).unwrap();
        append_session_record(record());
        assert!(load_session_history().is_empty());
    }

    /// The watchdog recognises clients by an ID on their command line, so it must be read.
    #[cfg(windows)]
    #[test]
    fn process_list_includes_command_lines() {
        let mut child = std::process::Command::new("ping").args(["-n", "10", "127.0.0.1"])
            .stdout(std::process::Stdio::null()).spawn().unwrap();
        let mut system = System::new();
        refresh(&mut system);
        let has_args = system.process(Pid::from_u32(child.id())).is_some_and(|p| p.cmd().iter().any(|a| a == "127.0.0.1"));
        let is_roblox = system.process(Pid::from_u32(child.id())).is_some_and(close_process);
        child.kill().unwrap();
        let _ = child.wait();
        assert!(has_args);
        assert!(!is_roblox, "other programs are never closed");
    }
}

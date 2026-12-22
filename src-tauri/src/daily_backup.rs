//! A copy of the account list and settings, once a day, kept for a week.
//! Accounts stay encrypted exactly as they are on disk, so a copy only opens on this PC.
use super::*;

const KEEP: usize = 7;
/// Files that together make a usable copy. The last two hold the (protected) encryption setup.
const FILES: [&str; 4] = ["accounts.json", "settings.json", "security.json", "default-key.dpapi"];

fn backups_dir() -> PathBuf {
    data_dir().join("backups")
}

fn is_day(name: &str) -> bool {
    chrono::NaiveDate::parse_from_str(name, "%Y-%m-%d").is_ok() && name.len() == 10
}

/// Days with a finished copy, newest first.
fn days() -> Vec<String> {
    let mut days: Vec<String> = fs::read_dir(backups_dir()).into_iter().flatten().flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| is_day(n) && backups_dir().join(n).join("accounts.json").is_file())
        .collect();
    days.sort_by(|a, b| b.cmp(a));
    days
}

fn read_accounts(day: &str) -> Result<Vec<StoredAccount>, String> {
    let text = fs::read_to_string(backups_dir().join(day).join("accounts.json")).map_err(|_| "This backup is no longer there.")?;
    serde_json::from_str(clean_bom(&text)).map_err(|_| "This backup is damaged.".into())
}

/// Copies today's files if that hasn't happened yet. An empty or damaged list is never copied,
/// so it cannot push out the good copies.
pub(crate) fn back_up(day: &str) -> Result<bool, String> {
    let target = backups_dir().join(day);
    if target.join("accounts.json").is_file() { return Ok(false); }
    let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
    if read_stored_for_write_unlocked()?.is_empty() { return Ok(false); }
    let staging = backups_dir().join("unfinished");
    let _ = fs::remove_dir_all(&staging);
    let copy = || -> std::io::Result<()> {
        fs::create_dir_all(&staging)?;
        for name in FILES {
            let from = data_dir().join(name);
            if from.is_file() { fs::copy(from, staging.join(name))?; }
        }
        let _ = fs::remove_dir_all(&target); // only ever a leftover without accounts.json
        fs::rename(&staging, &target)
    };
    copy().map_err(|e| format!("Could not make the daily backup: {e}"))?;
    for old in days().into_iter().skip(KEEP) {
        let _ = fs::remove_dir_all(backups_dir().join(old));
    }
    Ok(true)
}

/// Removes copies made under an encryption key that is no longer in use.
pub(crate) fn discard_all() {
    for day in days() {
        let _ = fs::remove_dir_all(backups_dir().join(day));
    }
}

/// Takes these accounts out of every copy.
pub(crate) fn forget_accounts(ids: &std::collections::HashSet<i64>) -> Result<(), String> {
    for day in days() {
        let Ok(mut accounts) = read_accounts(&day) else { continue };
        accounts.retain(|a| !ids.contains(&a.user_id));
        let path = backups_dir().join(&day).join("accounts.json");
        let text = serde_json::to_string_pretty(&accounts).map_err(|_| "Could not prepare the daily backup.")?;
        atomic_write(&path, text).map_err(|_| "Could not update the daily backup.")?;
    }
    Ok(())
}

pub(crate) fn start() {
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(20));
        loop {
            if read_bool_setting("AutoDailyBackup", true) {
                if let Err(e) = back_up(&chrono::Local::now().format("%Y-%m-%d").to_string()) {
                    eprintln!("[WARN backup] {e}");
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(1800));
        }
    });
}

#[derive(Serialize)]
pub struct DailyBackup {
    day: String,
    accounts: usize,
}

#[tauri::command]
pub async fn list_daily_backups() -> Result<Vec<DailyBackup>, String> {
    blocking(|| days().into_iter()
        .filter_map(|day| read_accounts(&day).ok().map(|a| DailyBackup { accounts: a.len(), day }))
        .collect()).await
}

/// Adds back accounts that are in the copy but no longer in the list. Nothing saved now is
/// changed. Returns how many came back, or None when they don't fit in `limit`.
fn restore(day: &str, limit: usize) -> Result<Option<usize>, String> {
    if !is_day(day) { return Err("Unknown backup.".into()); }
    if !is_vault_unlocked() { return Err("Unlock Reiya first.".into()); }
    let from_backup = read_accounts(day)?;
    let _io = ACCOUNTS_IO.lock().unwrap_or_else(|e| e.into_inner());
    // A damaged list is what this is for: put it aside and start from the copy.
    let mut damaged = false;
    let mut accounts = match read_stored_for_write_unlocked() {
        Ok(accounts) => accounts,
        Err(e) => {
            let aside = data_dir().join(format!("accounts.corrupt-{}.bak", Utc::now().timestamp()));
            fs::copy(accounts_path(), aside).map_err(|_| e)?;
            damaged = true;
            Vec::new()
        }
    };
    let saved: std::collections::HashSet<i64> = accounts.iter().map(|a| a.user_id).collect();
    let missing: Vec<_> = from_backup.into_iter().filter(|a| !saved.contains(&a.user_id)).collect();
    if !damaged && !missing.is_empty() && accounts.len() + missing.len() > limit { return Ok(None); }
    if missing.iter().any(|a| decrypt_cookie(&a.encrypted_cookie).is_err()) {
        return Err("This backup was made with a different password or on another Windows account, so it cannot be opened.".into());
    }
    let added = missing.len();
    if added > 0 {
        accounts.extend(missing);
        write_stored_unlocked(&accounts)?;
    }
    Ok(Some(added))
}

#[tauri::command]
pub async fn restore_daily_backup(app: AppHandle, day: String) -> Result<usize, String> {
    let try_restore = |limit| { let day = day.clone(); blocking(move || restore(&day, limit)) };
    let added = match try_restore(if dev_unlimited() { usize::MAX } else { FREE_ACCOUNT_LIMIT }).await?? {
        Some(added) => added,
        None => {
            let limit = entitled_account_limit().await?;
            try_restore(limit).await??.ok_or_else(|| pro_limit_reached(limit))?
        }
    };
    let _ = app.emit("accounts-updated", ());
    Ok(added)
}

#[cfg(test)]
mod tests {
    use super::*;
    use test_support::{account, TempAppData};

    #[test]
    fn a_week_is_kept_and_removed_accounts_come_back() {
        let _dir = TempAppData::new();
        assert!(!back_up("2026-01-01").unwrap(), "nothing to copy yet");
        write_stored_unlocked(&[account(1, "one"), account(2, "two")]).unwrap();
        for day in 1..=9 { assert!(back_up(&format!("2026-01-{day:02}")).unwrap()); }
        assert!(!back_up("2026-01-09").unwrap(), "once a day");
        assert_eq!(days().len(), KEEP);
        assert_eq!(days()[0], "2026-01-09");

        let mut kept = account(2, "two-new");
        kept.notes = "newer".into();
        write_stored_unlocked(&[kept]).unwrap();
        assert_eq!(restore("2026-01-09", 1).unwrap(), None, "over the plan limit");
        assert_eq!(restore("2026-01-09", 2).unwrap(), Some(1));
        let now = load_stored();
        assert_eq!(now.len(), 2);
        assert_eq!(now[0].notes, "newer", "saved accounts are left as they are");
        assert_eq!(decrypt_cookie(&now[1].encrypted_cookie).unwrap(), "one");

        fs::write(accounts_path(), "[{ broken").unwrap();
        assert!(back_up("2026-01-10").is_err(), "a damaged list is not copied");
        assert_eq!(restore("2026-01-09", 1).unwrap(), Some(2), "a damaged list comes back whole");
        assert!(restore("../..", 9).is_err());
    }
}

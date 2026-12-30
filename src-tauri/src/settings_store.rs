//! One locked, fallible way to read and change settings.json.
use super::*;
use serde_json::{Map, Value};

struct SettingsCacheEntry {
    path: PathBuf,
    len: u64,
    modified: Option<std::time::SystemTime>,
    map: Map<String, Value>,
}

fn settings_cache() -> &'static Mutex<Option<SettingsCacheEntry>> {
    static CACHE: std::sync::LazyLock<Mutex<Option<SettingsCacheEntry>>> =
        std::sync::LazyLock::new(|| Mutex::new(None));
    &CACHE
}

pub(crate) fn settings_path() -> PathBuf {
    data_dir().join("settings.json")
}

/// The saved settings. A missing or empty file is an empty object; an unreadable one is an error.
pub(crate) fn read_settings() -> Result<Map<String, Value>, String> {
    let path = settings_path();
    let meta = match fs::metadata(&path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if let Ok(mut guard) = settings_cache().lock() {
                *guard = None;
            }
            return Ok(Map::new());
        }
        Err(e) => return Err(format!("Could not read the settings: {e}")),
    };
    let len = meta.len();
    let modified = meta.modified().ok();
    if let Ok(guard) = settings_cache().lock() {
        if let Some(entry) = guard.as_ref() {
            if entry.path == path && entry.len == len && entry.modified == modified {
                return Ok(entry.map.clone());
            }
        }
    }
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(format!("Could not read the settings: {e}")),
    };
    let map = parse(&text)?;
    if let Ok(mut guard) = settings_cache().lock() {
        *guard = Some(SettingsCacheEntry {
            path,
            len,
            modified,
            map: map.clone(),
        });
    }
    Ok(map)
}

fn parse(text: &str) -> Result<Map<String, Value>, String> {
    let text = clean_bom(text).trim();
    if text.is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str(text) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Err("The settings file is damaged.".into()),
        Err(e) => Err(format!("The settings file is damaged: {e}")),
    }
}

/// One saved value, or None when it is missing or the file cannot be read.
pub(crate) fn setting(key: &str) -> Option<Value> {
    read_settings().ok()?.remove(key)
}

/// Changes settings.json under its lock. A damaged file is set aside before starting over, and
/// an unreadable one is never overwritten.
pub(crate) fn update_settings(edit: impl FnOnce(&mut Map<String, Value>)) -> Result<(), String> {
    let _io = SETTINGS_IO.lock().unwrap_or_else(|e| e.into_inner());
    let path = settings_path();
    let mut settings = match fs::read(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Map::new(),
        Err(e) => return Err(format!("Could not read the settings: {e}")),
        Ok(bytes) => match std::str::from_utf8(&bytes).map_err(|e| e.to_string()).and_then(parse) {
            Ok(map) => map,
            Err(_) => {
                let aside = data_dir().join(format!("settings.corrupt-{}.bak", Utc::now().timestamp()));
                fs::copy(&path, aside).map_err(|e| format!("Could not set the damaged settings file aside: {e}"))?;
                Map::new()
            }
        },
    };
    edit(&mut settings);
    let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    atomic_write(&path, text).map_err(|e| format!("Could not save the settings: {e}"))?;
    if let Ok(mut guard) = settings_cache().lock() {
        *guard = fs::metadata(&path).ok().map(|meta| SettingsCacheEntry {
            path,
            len: meta.len(),
            modified: meta.modified().ok(),
            map: settings,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updates_start_from_nothing_keep_other_keys_and_set_damaged_files_aside() {
        let _dir = test_support::TempAppData::new();
        assert!(read_settings().unwrap().is_empty());

        // The first pinned game is saved even though no settings file exists yet.
        update_settings(|s| { s.insert("FavoriteGames".into(), serde_json::json!([1])); }).unwrap();
        update_settings(|s| { s.insert("Language".into(), "de".into()); }).unwrap();
        assert_eq!(setting("FavoriteGames"), Some(serde_json::json!([1])));
        assert_eq!(setting("Language"), Some("de".into()));

        fs::write(settings_path(), "{ \"Language\": ").unwrap();
        assert!(read_settings().is_err());
        update_settings(|s| { s.insert("Language".into(), "fr".into()); }).unwrap();
        assert_eq!(setting("Language"), Some("fr".into()));
        let aside = fs::read_dir(data_dir()).unwrap().flatten()
            .find(|e| e.file_name().to_string_lossy().starts_with("settings.corrupt-")).expect("damaged file kept");
        assert_eq!(fs::read_to_string(aside.path()).unwrap(), "{ \"Language\": ");
    }
}

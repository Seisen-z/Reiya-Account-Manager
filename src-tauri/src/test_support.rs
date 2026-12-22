//! Tests that touch the data folder run one at a time in a folder of their own.
use super::*;

static ENV_LOCK: Mutex<()> = Mutex::new(());

pub(crate) struct TempAppData {
    dir: PathBuf,
    previous: Option<String>,
    _lock: std::sync::MutexGuard<'static, ()>,
}

impl TempAppData {
    pub(crate) fn new() -> Self {
        let lock = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("reiya-test-{:016x}", rand::random::<u64>()));
        fs::create_dir_all(&dir).unwrap();
        let previous = std::env::var("APPDATA").ok();
        std::env::set_var("APPDATA", &dir);
        forget_keys();
        fs::create_dir_all(data_dir()).unwrap();
        Self { dir, previous, _lock: lock }
    }
}

fn forget_keys() {
    *DEFAULT_KEY.lock().unwrap_or_else(|e| e.into_inner()) = None;
    *VAULT_KEY.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

impl Drop for TempAppData {
    fn drop(&mut self) {
        forget_keys();
        match &self.previous {
            Some(v) => std::env::set_var("APPDATA", v),
            None => std::env::remove_var("APPDATA"),
        }
        let _ = fs::remove_dir_all(&self.dir);
    }
}

pub(crate) fn account(user_id: i64, cookie: &str) -> StoredAccount {
    serde_json::from_value(serde_json::json!({
        "user_id": user_id, "username": format!("user{user_id}"), "encrypted_cookie": encrypt_cookie(cookie),
    })).unwrap()
}

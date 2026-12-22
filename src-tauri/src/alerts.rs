//! Windows notifications, alert sounds and the Discord webhook.
use super::*;

pub(crate) fn send_notification(app: &AppHandle, title: &str, body: &str) {
    if !read_bool_setting("ToastNotificationsEnabled", true) { return; }
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title(title).body(body).show();
}

/// The Windows warning sound, when alert sounds are switched on.
pub(crate) fn play_alert() {
    #[cfg(windows)]
    if read_bool_setting("SoundAlertsEnabled", false) {
        use windows_sys::Win32::{System::Diagnostics::Debug::MessageBeep, UI::WindowsAndMessaging::MB_ICONWARNING};
        unsafe { MessageBeep(MB_ICONWARNING) };
    }
}

/// Only real Discord webhooks: session details are never posted anywhere else.
fn webhook_url(text: &str) -> Result<url::Url, String> {
    let bad = || "This is not a Discord webhook link. It starts with https://discord.com/api/webhooks/".to_string();
    let url = url::Url::parse(text.trim()).map_err(|_| bad())?;
    let known = matches!(url.host_str(), Some("discord.com" | "ptb.discord.com" | "canary.discord.com" | "discordapp.com"));
    if url.scheme() != "https" || !known || !url.path().starts_with("/api/webhooks/") {
        return Err(bad());
    }
    Ok(url)
}

async fn post_webhook(url: url::Url, text: &str) -> Result<(), String> {
    let response = http().post(url)
        .json(&serde_json::json!({ "content": text, "allowed_mentions": { "parse": [] } }))
        .send().await.map_err(|_| "Could not reach Discord.".to_string())?;
    match response.status() {
        status if status.is_success() => Ok(()),
        reqwest::StatusCode::NOT_FOUND | reqwest::StatusCode::UNAUTHORIZED => Err("Discord does not know this webhook. It may have been deleted.".into()),
        status => Err(format!("Discord refused the message ({status}).")),
    }
}

/// Posts to the saved webhook in the background. Does nothing when none is set.
pub(crate) fn notify_webhook(text: String) {
    let saved = read_string_setting("DiscordWebhookUrl", "");
    if saved.trim().is_empty() { return; }
    tauri::async_runtime::spawn(async move {
        let result = match webhook_url(&saved) {
            Ok(url) => post_webhook(url, &text).await,
            Err(e) => Err(e),
        };
        if let Err(e) = result {
            eprintln!("[WARN webhook] {e}");
        }
    });
}

#[tauri::command]
pub async fn test_discord_webhook(url: String) -> Result<(), String> {
    post_webhook(webhook_url(&url)?, "Reiya is connected. Session alerts will appear here.").await
}

#[cfg(test)]
mod tests {
    use super::webhook_url;

    #[test]
    fn only_discord_webhooks_are_accepted() {
        assert!(webhook_url(" https://discord.com/api/webhooks/1/abc ").is_ok());
        assert!(webhook_url("https://ptb.discord.com/api/webhooks/1/abc").is_ok());
        for bad in ["", "http://discord.com/api/webhooks/1/a", "https://discord.com.evil.test/api/webhooks/1/a",
            "https://evil.test/api/webhooks/1/a", "https://discord.com/login", "https://evildiscord.com/api/webhooks/1/a"] {
            assert!(webhook_url(bad).is_err(), "{bad}");
        }
    }
}

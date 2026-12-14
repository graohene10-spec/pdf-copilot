use crate::db::Result;
use serde::Deserialize;
use tauri::Url;

pub fn trusted(webview: &str, window: &str) -> bool {
    webview == "main" && window == "main"
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Site {
    Claude,
    ChatGpt,
    Gemini,
    DeepSeek,
    Custom,
}

pub fn start(site: Site, preferences: Option<&str>) -> Result<Url> {
    let fixed = match site {
        Site::Claude => "https://claude.ai",
        Site::ChatGpt => "https://chatgpt.com",
        Site::Gemini => "https://gemini.google.com",
        Site::DeepSeek => "https://chat.deepseek.com",
        Site::Custom => {
            let prefs: serde_json::Value = preferences
                .and_then(|raw| serde_json::from_str(raw).ok())
                .ok_or("网址无效")?;
            return prefs["assistant"]["customUrl"]
                .as_str()
                .and_then(|raw| Url::parse(raw).ok())
                .filter(custom)
                .ok_or_else(|| "网址无效".into());
        }
    };
    Ok(Url::parse(fixed).unwrap())
}

fn custom(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some() {
        return false;
    }
    #[cfg(debug_assertions)]
    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") {
        return true;
    }
    if url.scheme() != "https" { return false; }
    let host = url.host_str().unwrap().trim_end_matches('.');
    if host == "localhost" || host.ends_with(".localhost") { return false; }
    match host.trim_matches(['[', ']']).parse::<std::net::IpAddr>() {
        Ok(ip) => {
            let ip = ip.to_canonical();
            !ip.is_loopback() && !ip.is_unspecified()
        }
        Err(_) => true,
    }
}

pub fn allow(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

#[derive(Debug, PartialEq, Eq)]
pub enum Popup {
    Login,
    External,
    Deny,
}

pub fn popup(site: &Url, target: &Url) -> Popup {
    if !allow(target) {
        return Popup::Deny;
    }
    if site.origin() == target.origin()
        || matches!(target.host_str(), Some("accounts.google.com" | "appleid.apple.com"
            | "login.microsoftonline.com" | "login.live.com" | "auth.openai.com" | "github.com"))
    {
        Popup::Login
    } else {
        Popup::External
    }
}

pub fn can_paste(site: &Url, current: &Url) -> bool {
    allow(current) && site.origin() == current.origin()
        && !current.path().split('/').any(|part| matches!(
            part.to_ascii_lowercase().as_str(),
            "login" | "signin" | "sign-in" | "auth" | "oauth" | "authorize" | "callback"
        ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(raw: &str) -> Url {
        Url::parse(raw).unwrap()
    }

    #[test]
    fn only_the_main_view_in_the_main_window_can_invoke() {
        assert!(trusted("main", "main"));
        assert!(!trusted("assistant-web", "main"));
        assert!(!trusted("assistant-auth-1", "assistant-auth-1"));
        assert!(!trusted("main", "other"));
    }

    #[test]
    fn entry_points_are_fixed_or_from_saved_preferences() {
        for (key, host) in [("claude", "claude.ai"), ("chatgpt", "chatgpt.com"),
            ("gemini", "gemini.google.com"), ("deepseek", "chat.deepseek.com")] {
            let site = serde_json::from_value(serde_json::json!(key)).unwrap();
            assert_eq!(start(site, None).unwrap(), url(&format!("https://{host}")));
        }
        assert!(start(Site::Custom, None).is_err());
        assert!(start(Site::Custom, Some("{}")).is_err());
        let saved = |raw| start(Site::Custom, Some(&serde_json::json!({
            "assistant": { "customUrl": raw }
        }).to_string()));
        assert_eq!(saved("https://example.org/app").unwrap(), url("https://example.org/app"));
        for raw in ["http://example.org", "http://localhost", "http://127.0.0.1.example.org",
                    "https://user:pass@host.com", "https://host.com/?key=value", "https://host.com/#token",
                    "https://tauri.localhost", "https://localhost.", "https://127.1", "https://[::1]",
                    "https://[::ffff:127.0.0.1]", "data:text/plain,x", "file:///a", ""] {
            assert!(saved(raw).is_err(), "{raw}");
        }
        assert_eq!(saved("http://127.0.0.1:4567/test").is_ok(), cfg!(debug_assertions));
    }

    #[test]
    fn redirects_do_not_grant_popup_or_paste_access() {
        let site = url("https://chatgpt.com");
        for raw in ["javascript:void(0)", "file:///a", "data:text/plain,x", "tauri://localhost",
                    "ipc://localhost", "example:run", "about:blank", "blob:https://chatgpt.com/a"] {
            assert!(!allow(&url(raw)));
            assert_eq!(popup(&site, &url(raw)), Popup::Deny);
            assert!(!can_paste(&site, &url(raw)));
        }
        for raw in ["https://chatgpt.com:444", "http://chatgpt.com", "https://github.com.evil.org",
                    "https://accounts.google.com@other.org", "https://chatgpt.com.evil.org"] {
            assert!(allow(&url(raw)));
            assert_eq!(popup(&site, &url(raw)), Popup::External);
            assert!(!can_paste(&site, &url(raw)));
        }
        for host in ["accounts.google.com", "appleid.apple.com", "login.microsoftonline.com",
                     "login.live.com", "auth.openai.com", "github.com"] {
            let target = url(&format!("https://{host}/"));
            assert_eq!(popup(&site, &target), Popup::Login);
            assert!(!can_paste(&site, &target));
        }
        let login = site.join("/auth/login").unwrap();
        assert_eq!(popup(&site, &login), Popup::Login);
        assert!(!can_paste(&site, &login));
        assert!(can_paste(&site, &site.join("/c/1").unwrap()));
    }
}

use tauri::Url;

pub fn policy(dev_url: Option<Url>, use_https_scheme: bool) -> impl Fn(&Url) -> bool {
    let app = dev_url.unwrap_or_else(|| {
        let origin = if use_https_scheme { "https://tauri.localhost" } else { "http://tauri.localhost" };
        Url::parse(origin).unwrap()
    });
    move |url| url.scheme() == app.scheme() && url.host() == app.host() && url.port() == app.port()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_main_view_only_accepts_its_own_origin() {
        let allow = policy(None, false);
        assert!(allow(&Url::parse("http://tauri.localhost/").unwrap()));
        assert!(allow(&Url::parse("http://tauri.localhost/index.html#reader").unwrap()));
        for raw in [
            "https://tauri.localhost/", "http://tauri.localhost:1420/",
            "http://tauri.localhost.example/", "http://tauri.localhost@example.org/",
            "http://localhost:1420/", "blob:http://tauri.localhost/id", "data:text/html,test",
            "file:///index.html", "javascript:void(0)", "about:blank",
        ] {
            assert!(!allow(&Url::parse(raw).unwrap()), "{raw}");
        }
    }

    #[test]
    fn dev_server_uses_the_configured_host_and_port_exclusively() {
        let allow = policy(Some(Url::parse("http://127.0.0.1:5432/").unwrap()), false);
        assert!(allow(&Url::parse("http://127.0.0.1:5432/index.html").unwrap()));
        assert!(!allow(&Url::parse("http://127.0.0.1:1420/").unwrap()));
        assert!(!allow(&Url::parse("http://localhost:5432/").unwrap()));
        assert!(!allow(&Url::parse("http://tauri.localhost/").unwrap()));
    }
}

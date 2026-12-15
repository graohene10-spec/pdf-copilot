mod paste;
mod policy;
mod windows;

use crate::{db::Result, library_operation, AppState};
use policy::Site;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}, Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{
    webview::{PageLoadEvent, PageLoadPayload, WebviewBuilder},
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, Rect, Url, Webview,
    WebviewUrl, WebviewWindow,
};

const CHILD: &str = "assistant-web";
const STALE: &str = "stale web assistant";

fn profile_dir(local: &Path) -> PathBuf {
    let mut name = local.file_name().unwrap().to_owned();
    name.push(".assistant-web");
    local.with_file_name(name)
}

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    Loading,
    Ready,
    Failed,
}

#[derive(Clone, Serialize)]
struct WebState {
    id: u32,
    phase: Phase,
    host: String,
}

enum PopupSource {
    Assistant,
    Login,
}

struct Page {
    id: u32,
    site: Url,
    active: AtomicBool,
    visible: AtomicBool,
    focused: AtomicBool,
    popup: AtomicBool,
    started: Instant,
    next_external_ns: AtomicU64,
    load: Mutex<(u64, WebState)>,
}

impl Page {
    fn new(id: u32, site: Url) -> Self {
        let state = WebState { id, phase: Phase::Loading, host: site.host_str().unwrap().into() };
        Self {
            id, site, active: AtomicBool::new(true), visible: AtomicBool::new(false),
            focused: AtomicBool::new(false), popup: AtomicBool::new(false),
            started: Instant::now(), next_external_ns: AtomicU64::new(0),
            load: Mutex::new((0, state)),
        }
    }

    fn login_label(&self) -> String {
        format!("assistant-auth-{}", self.id)
    }

    fn popup_target(&self, source: PopupSource, url: &Url, now: Instant) -> policy::Popup {
        use policy::Popup;
        if !self.active.load(SeqCst) || (matches!(source, PopupSource::Assistant)
            && (!self.visible.load(SeqCst) || !self.focused.load(SeqCst))) {
            return Popup::Deny;
        }
        let target = policy::popup(&self.site, url);
        if target == Popup::External {
            let elapsed = now.duration_since(self.started).as_nanos() as u64;
            let limit = self.next_external_ns.load(SeqCst);
            let next = elapsed + Duration::from_secs(1).as_nanos() as u64;
            if elapsed < limit || self.next_external_ns.compare_exchange(limit, next, SeqCst, SeqCst).is_err() {
                return Popup::Deny;
            }
        }
        target
    }

    fn transition(&self, nav: u64, phase: Phase, url: Option<&Url>) -> Option<WebState> {
        if !self.active.load(SeqCst) { return None; }
        let mut load = self.load.lock().unwrap();
        if let Some(url) = url {
            load.0 = nav;
            load.1.host = url.host_str().unwrap().into();
        } else if load.0 != nav {
            return None;
        }
        load.1.phase = phase;
        Some(load.1.clone())
    }

    fn update(&self, app: &AppHandle, nav: u64, phase: Phase, url: Option<&Url>) {
        let Some(state) = self.transition(nav, phase, url) else { return };
        if phase == Phase::Failed {
            self.visible.store(false, SeqCst);
            if let Some(view) = app.get_webview(CHILD) {
                let _ = restore_focus(&view, self);
                let _ = view.hide();
            }
        }
        let _ = app.emit_to(EventTarget::webview("main"), "assistant-web-state", state);
    }

    fn paste_target(&self) -> Option<u64> {
        let load = self.load.lock().unwrap();
        (self.active.load(SeqCst) && self.visible.load(SeqCst)
            && !self.popup.load(SeqCst) && load.1.phase == Phase::Ready).then_some(load.0)
    }
}

#[derive(Default)]
struct Session {
    generation: u32,
    page: Option<Arc<Page>>,
}

impl Session {
    fn current(&self, id: u32) -> Result<&Arc<Page>> {
        self.page.as_ref().filter(|p| p.id == id && p.active.load(SeqCst))
            .ok_or_else(|| STALE.into())
    }

    fn retire(&mut self) -> Option<Arc<Page>> {
        let page = self.page.take()?;
        page.active.store(false, SeqCst);
        Some(page)
    }

    fn close(&mut self, app: &AppHandle) -> Result<()> {
        if let Some(page) = self.retire() {
            let login = app.get_window(&page.login_label()).map(|w| w.destroy()).transpose();
            let view = child(app)?;
            let focus = restore_focus(&view, &page);
            view.close().map_err(error)?;
            login.map_err(error)?;
            focus?;
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct Sessions(tokio::sync::Mutex<Session>);

fn sessions(caller: &Webview) -> Result<tauri::State<'_, Sessions>> {
    crate::main_window(caller)?;
    Ok(caller.state())
}

fn child(app: &AppHandle) -> Result<Webview> {
    app.get_webview(CHILD).ok_or_else(|| STALE.into())
}

fn restore_focus(view: &Webview, page: &Page) -> Result<()> {
    if page.focused.load(SeqCst) {
        view.get_webview("main").ok_or(STALE)?.set_focus().map_err(error)?;
    }
    Ok(())
}

pub fn main_load(window: WebviewWindow, payload: PageLoadPayload<'_>) {
    if matches!(payload.event(), PageLoadEvent::Started) {
        if let Some(view) = window.get_webview(CHILD) {
            let _ = view.hide();
            tauri::async_runtime::spawn(async move {
                let sessions = window.state::<Sessions>();
                let _ = sessions.0.lock().await.close(window.app_handle());
            });
        }
    }
}

async fn create(caller: &Webview, page: Option<Arc<Page>>) -> Result<Webview> {
    let local = caller.path().app_local_data_dir().map_err(error)?;
    let dir = profile_dir(&local);
    windows::verify_profile(caller, local).await?;
    let mut builder = WebviewBuilder::new(CHILD, WebviewUrl::External("about:blank".parse().unwrap()))
        .focused(false)
        .disable_drag_drop_handler()
        .data_directory(dir.clone())
        .additional_browser_args("")
        .on_navigation(policy::allow);
    if let Some(page) = page.clone() {
        let app = caller.app_handle().clone();
        builder = builder.on_new_window(move |url, features|
            windows::popup(&app, &page, PopupSource::Assistant, url, features));
    }
    let view = caller.window().add_child(builder, PhysicalPosition::new(-2, -2), PhysicalSize::new(1, 1))
        .map_err(error)?;
    if let Err(e) = windows::prepare(&view, dir, page).await {
        let _ = view.close();
        return Err(e);
    }
    Ok(view)
}

#[tauri::command]
pub async fn web_assistant_open(caller: Webview, site: Site) -> Result<u32> {
    let sessions = sessions(&caller)?;
    let mut session = sessions.0.lock().await;
    let prefs = if site == Site::Custom {
        library_operation(caller.state::<AppState>().library.clone(), |db|
            db.get_setting("app.preferences.v1")).await?
    } else { None };
    let url = policy::start(site, prefs.as_deref())?;
    // 启动器扫描完整标识，普通调试程序不能嵌入该字面量。
    #[cfg(debug_assertions)]
    let url = match site {
        Site::Claude | Site::ChatGpt
            if caller.config().identifier.rsplit_once('.') == Some(("dev.kaizhi", "smoke")) => {
            let key = if site == Site::Claude { "KAIZHI_SMOKE_PORT_A" } else { "KAIZHI_SMOKE_PORT_B" };
            let port = std::env::var(key).map_err(error)?.parse::<u16>().map_err(error)?;
            Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(error)?
        }
        _ => url,
    };
    session.close(caller.app_handle())?;
    session.generation += 1;
    let page = Arc::new(Page::new(session.generation, url));
    create(&caller, Some(page.clone())).await?;
    session.page = Some(page);
    Ok(session.generation)
}

#[derive(Deserialize)]
pub struct BoxPx {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[tauri::command]
pub async fn web_assistant_move(caller: Webview, id: u32, rect: BoxPx) -> Result<()> {
    let sessions = sessions(&caller)?;
    let session = sessions.0.lock().await;
    session.current(id)?;
    child(caller.app_handle())?.set_bounds(Rect {
        position: PhysicalPosition::new(rect.x, rect.y).into(),
        size: PhysicalSize::new(rect.width, rect.height).into(),
    }).map_err(error)
}

#[tauri::command]
pub async fn web_assistant_visible(caller: Webview, id: u32, show: bool) -> Result<()> {
    let sessions = sessions(&caller)?;
    let session = sessions.0.lock().await;
    let page = session.current(id)?;
    let view = child(caller.app_handle())?;
    if !show {
        restore_focus(&view, page)?;
    }
    windows::visible(&view, page.clone(), show).await
}

#[tauri::command]
pub async fn web_assistant_destroy(caller: Webview, id: u32) -> Result<()> {
    let sessions = sessions(&caller)?;
    let mut session = sessions.0.lock().await;
    session.current(id)?;
    session.close(caller.app_handle())
}

#[tauri::command]
pub async fn web_assistant_paste(caller: Webview, id: u32) -> Result<()> {
    let sessions = sessions(&caller)?;
    let completion = {
        let session = sessions.0.try_lock().map_err(|_| STALE)?;
        let page = session.current(id)?.clone();
        paste::dispatch(&child(caller.app_handle())?, page).await?
    };
    completion.await.map_err(error)?
}

#[tauri::command]
pub async fn web_assistant_clear(caller: Webview) -> Result<()> {
    let sessions = sessions(&caller)?;
    let mut session = sessions.0.lock().await;
    session.close(caller.app_handle())?;
    let blank = create(&caller, None).await?;
    let cleared = windows::clear(&blank).await;
    let closed = blank.close().map_err(error);
    cleared.and(closed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_is_a_sibling_specific_to_the_app() {
        let local = Path::new("Local").join("dev.reader");
        assert_eq!(profile_dir(&local), Path::new("Local").join("dev.reader.assistant-web"));
        assert!(!profile_dir(&local).starts_with(&local));
        assert_ne!(profile_dir(&local), profile_dir(Path::new("Local/dev.smoke")));
    }

    #[test]
    fn assistant_popups_require_visibility_and_focus_but_login_requests_do_not() {
        use policy::Popup;
        let page = Page::new(1, Url::parse("https://claude.ai").unwrap());
        let external = Url::parse("https://example.org").unwrap();
        let now = page.started;
        for (visible, focused) in [(false, false), (true, false), (false, true)] {
            page.visible.store(visible, SeqCst);
            page.focused.store(focused, SeqCst);
            assert_eq!(page.popup_target(PopupSource::Assistant, &page.site, now), Popup::Deny);
            assert_eq!(page.popup_target(PopupSource::Assistant, &external, now), Popup::Deny);
        }
        assert_eq!(page.popup_target(PopupSource::Login, &external, now), Popup::External);
        page.active.store(false, SeqCst);
        assert_eq!(page.popup_target(PopupSource::Login, &page.site, now), Popup::Deny);
    }

    #[test]
    fn external_opens_share_one_interval_across_both_views() {
        use policy::Popup;
        let page = Page::new(1, Url::parse("https://claude.ai").unwrap());
        page.visible.store(true, SeqCst);
        page.focused.store(true, SeqCst);
        let external = Url::parse("https://example.org").unwrap();
        let at = |ms| page.started + Duration::from_millis(ms);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(0)), Popup::External);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(0)), Popup::Deny);
        assert_eq!(page.popup_target(PopupSource::Assistant, &page.site, at(10)), Popup::Login);
        assert_eq!(page.popup_target(PopupSource::Login, &external, at(999)), Popup::Deny);
        assert_eq!(page.popup_target(PopupSource::Login, &external, at(1000)), Popup::External);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(1999)), Popup::Deny);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(2000)), Popup::External);
    }

    #[test]
    fn stale_generation_cannot_address_the_replacement_or_paste() {
        let url = Url::parse("https://example.org").unwrap();
        let first = Arc::new(Page::new(1, url.clone()));
        let mut session = Session { generation: 1, page: Some(first.clone()) };
        assert!(session.current(1).is_ok());
        first.visible.store(true, SeqCst);
        assert_eq!(first.paste_target(), None);
        first.transition(4, Phase::Loading, Some(&url));
        first.transition(4, Phase::Ready, None);
        assert_eq!(first.paste_target(), Some(4));
        first.popup.store(true, SeqCst);
        assert_eq!(first.paste_target(), None);
        first.popup.store(false, SeqCst);
        let target = Url::parse("https://other.org/auth?code=private#token").unwrap();
        let state = first.transition(5, Phase::Loading, Some(&target)).unwrap();
        assert_eq!(serde_json::to_value(state).unwrap(),
            serde_json::json!({"id":1, "phase":"loading", "host":"other.org"}));
        assert!(first.transition(4, Phase::Ready, None).is_none());
        assert_eq!(first.paste_target(), None);
        session.retire();
        session.page = Some(Arc::new(Page::new(2, url)));
        assert!(session.current(1).is_err());
        assert!(session.current(2).is_ok());
        assert!(first.transition(5, Phase::Ready, None).is_none());
        assert_eq!(first.paste_target(), None);
    }
}

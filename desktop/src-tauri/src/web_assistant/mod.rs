mod paste;
mod policy;
#[cfg(debug_assertions)]
mod smoke;
mod windows;

use crate::{db::Result, library_operation, AppState};
use policy::Site;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering::SeqCst}, Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::{
    webview::{PageLoadEvent, PageLoadPayload, WebviewBuilder},
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, Rect, Url, Webview,
    WebviewUrl, WebviewWindow,
};

const STALE: &str = "stale web assistant";

fn label(id: u32) -> String {
    format!("assistant-web-{id}")
}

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
    Content,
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

struct Load {
    nav: u64,
    state: WebState,
    ready_host: Option<String>,
}

struct Page {
    id: u32,
    key: Site,
    site: Url,
    active: AtomicBool,
    visible: AtomicBool,
    layout: Mutex<Option<BoxPx>>,
    focused: AtomicBool,
    popup: AtomicBool,
    next_external: Arc<Mutex<Instant>>,
    load: Mutex<Load>,
}

impl Page {
    fn new(id: u32, key: Site, site: Url, next_external: Arc<Mutex<Instant>>) -> Self {
        let state = WebState { id, phase: Phase::Loading, host: site.host_str().unwrap().into() };
        Self {
            id, key, site, active: AtomicBool::new(true), visible: AtomicBool::new(false),
            focused: AtomicBool::new(false), popup: AtomicBool::new(false),
            next_external, layout: Mutex::new(None),
            load: Mutex::new(Load { nav: 0, state, ready_host: None }),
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
            let mut next = self.next_external.lock().unwrap();
            if now < *next { return Popup::Deny; }
            *next = now + Duration::from_secs(1);
        }
        target
    }

    fn transition(&self, nav: u64, phase: Phase, url: Option<&Url>) -> Option<WebState> {
        if !self.active.load(SeqCst) { return None; }
        let mut load = self.load.lock().unwrap();
        if let Some(url) = url {
            load.nav = nav;
            load.state.host = url.host_str().unwrap().into();
        } else if load.nav != nav || load.state.phase == Phase::Failed
            || (phase == Phase::Content && load.state.phase != Phase::Loading) {
            return None;
        }
        if phase != Phase::Loading {
            load.ready_host = (phase == Phase::Ready).then(|| load.state.host.clone());
        }
        load.state.phase = phase;
        Some(load.state.clone())
    }

    // ContentLoading（包括错误页）会清掉 ready_host。附件的 DownloadStarting
    // 可能晚于导航结束，直接按原文档是否还在决定，不回退粘贴用的导航编号。
    fn resume_unchanged(&self, nav: u64) -> Option<WebState> {
        let mut load = self.load.lock().unwrap();
        if !self.active.load(SeqCst) || load.nav != nav || load.state.phase != Phase::Loading {
            return None;
        }
        load.state.host = load.ready_host.clone()?;
        load.state.phase = Phase::Ready;
        Some(load.state.clone())
    }

    fn complete(&self, nav: u64, success: bool) -> Option<WebState> {
        if success {
            self.transition(nav, Phase::Ready, None)
        } else {
            self.resume_unchanged(nav).or_else(|| self.transition(nav, Phase::Failed, None))
        }
    }

    fn update(&self, app: &AppHandle, nav: u64, phase: Phase, url: Option<&Url>) {
        let Some(state) = self.transition(nav, phase, url) else { return };
        self.publish(app, state);
    }

    fn publish(&self, app: &AppHandle, state: WebState) {
        if state.phase == Phase::Failed {
            self.visible.store(false, SeqCst);
            if let Some(view) = app.get_webview(&label(self.id)) {
                let _ = restore_focus(&view, self);
                let _ = view.hide();
            }
        }
        let _ = app.emit_to(EventTarget::webview("main"), "assistant-web-state", state);
    }

    fn paste_target(&self) -> Option<u64> {
        let load = self.load.lock().unwrap();
        (self.active.load(SeqCst) && self.visible.load(SeqCst)
            && !self.popup.load(SeqCst) && load.state.phase == Phase::Ready).then_some(load.nav)
    }
}

// 预热只建空白视图。首次打开时才绑定站点和弹窗归属。
type Owner = Arc<OnceLock<Arc<Page>>>;

struct Session {
    generation: u32,
    pages: Vec<Arc<Page>>,
    warm: Option<Owner>,
    next_external: Arc<Mutex<Instant>>,
}

impl Default for Session {
    fn default() -> Self {
        Self {
            generation: 0, pages: Vec::new(), warm: None,
            next_external: Arc::new(Mutex::new(Instant::now())),
        }
    }
}

impl Session {
    fn current(&self, id: u32) -> Result<&Arc<Page>> {
        self.pages.iter().find(|p| p.id == id).ok_or_else(|| STALE.into())
    }

    fn can_open(&self, key: Site) -> bool {
        self.pages.len() < 3 && self.pages.iter().all(|p| p.key != key)
    }

    fn can_show(&self, id: u32) -> bool {
        self.pages.iter().all(|p| p.id == id || !p.visible.load(SeqCst))
    }

    fn retire(&mut self, id: u32) -> Result<Arc<Page>> {
        let index = self.pages.iter().position(|p| p.id == id).ok_or(STALE)?;
        let page = self.pages.remove(index);
        page.active.store(false, SeqCst);
        Ok(page)
    }

    fn close(&mut self, app: &AppHandle, id: u32) -> Result<()> {
        let page = self.retire(id)?;
        let login = app.get_window(&page.login_label()).map(|w| w.destroy()).transpose();
        let view = child(app, id)?;
        let focus = restore_focus(&view, &page);
        view.close().map_err(error)?;
        login.map_err(error)?;
        focus
    }

    fn close_all(&mut self, app: &AppHandle) -> Result<()> {
        let mut result = Ok(());
        while let Some(page) = self.pages.last() {
            result = result.and(self.close(app, page.id));
        }
        if self.warm.take().is_some() {
            child(app, self.generation)?.close().map_err(error)?;
        }
        result
    }

    async fn blank(&mut self, caller: &Webview) -> Result<(Webview, Owner)> {
        if let Some(owner) = self.warm.take() {
            return Ok((child(caller.app_handle(), self.generation)?, owner));
        }
        self.generation += 1;
        create(caller, self.generation).await
    }
}

#[derive(Default)]
pub struct Sessions(tokio::sync::Mutex<Session>);

fn sessions(caller: &Webview) -> Result<tauri::State<'_, Sessions>> {
    crate::main_window(caller)?;
    Ok(caller.state())
}

fn child(app: &AppHandle, id: u32) -> Result<Webview> {
    app.get_webview(&label(id)).ok_or_else(|| STALE.into())
}

fn restore_focus(view: &Webview, page: &Page) -> Result<()> {
    if page.focused.load(SeqCst) {
        view.get_webview("main").ok_or(STALE)?.set_focus().map_err(error)?;
    }
    Ok(())
}

pub fn main_load(window: WebviewWindow, payload: PageLoadPayload<'_>) {
    if matches!(payload.event(), PageLoadEvent::Started) {
        for view in window.webviews().values() {
            if view.label().starts_with("assistant-web-") { let _ = view.hide(); }
        }
        tauri::async_runtime::spawn(async move {
            let sessions = window.state::<Sessions>();
            let _ = sessions.0.lock().await.close_all(window.app_handle());
        });
    }
}

async fn create(caller: &Webview, id: u32) -> Result<(Webview, Owner)> {
    let local = caller.path().app_local_data_dir().map_err(error)?;
    let dir = profile_dir(&local);
    windows::verify_profile(caller, local).await?;
    let owner = Arc::new(OnceLock::<Arc<Page>>::new());
    let parent = owner.clone();
    let app = caller.app_handle().clone();
    let builder = WebviewBuilder::new(label(id), WebviewUrl::External("about:blank".parse().unwrap()))
        .focused(false)
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        .data_directory(dir.clone())
        .additional_browser_args("")
        .on_navigation(policy::allow)
        .on_new_window(move |url, features| match parent.get() {
            Some(page) => windows::popup(&app, page, PopupSource::Assistant, url, features),
            None => tauri::webview::NewWindowResponse::Deny,
        });
    let view = caller.window().add_child(builder, PhysicalPosition::new(-2, -2), PhysicalSize::new(1, 1))
        .map_err(error)?;
    if let Err(e) = windows::prepare(&view, dir).await {
        let _ = view.close();
        return Err(e);
    }
    Ok((view, owner))
}

#[tauri::command]
pub async fn web_assistant_warm(caller: Webview) -> Result<()> {
    let sessions = sessions(&caller)?;
    let mut session = sessions.0.lock().await;
    if session.pages.is_empty() && session.warm.is_none() {
        let (_, owner) = session.blank(&caller).await?;
        session.warm = Some(owner);
    }
    Ok(())
}

#[tauri::command]
pub async fn web_assistant_open(caller: Webview, site: Site, background: [u8; 3]) -> Result<u32> {
    let sessions = sessions(&caller)?;
    let mut session = sessions.0.lock().await;
    let prefs = if site == Site::Custom {
        library_operation(caller.state::<AppState>().library.clone(), |db|
            db.get_setting("app.preferences.v1")).await?
    } else { None };
    let url = policy::start(site, prefs.as_deref())?;
    #[cfg(debug_assertions)]
    let url = match site {
        Site::Claude | Site::ChatGpt if smoke::enabled(caller.app_handle()) => {
            let key = if site == Site::Claude { "KAIZHI_SMOKE_PORT_A" } else { "KAIZHI_SMOKE_PORT_B" };
            let port = std::env::var(key).map_err(error)?.parse::<u16>().map_err(error)?;
            Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(error)?
        }
        _ => url,
    };
    // 前端按最近使用顺序淘汰，原生层也不允许重复建站或超出上限。
    if !session.can_open(site) {
        return Err(STALE.into());
    }
    let (view, owner) = session.blank(&caller).await?;
    let page = Arc::new(Page::new(session.generation, site, url, session.next_external.clone()));
    let _ = owner.set(page.clone());
    if let Err(e) = windows::navigate(&view, page.clone(), background).await {
        let _ = view.close();
        return Err(e);
    }
    session.pages.push(page);
    Ok(session.generation)
}

#[derive(Deserialize)]
pub struct BoxPx {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default)]
    cutouts: Vec<[i32; 4]>,
}

#[tauri::command]
pub async fn web_assistant_move(caller: Webview, id: u32, rect: BoxPx) -> Result<()> {
    let sessions = sessions(&caller)?;
    let session = sessions.0.lock().await;
    let page = session.current(id)?;
    let view = child(caller.app_handle(), id)?;
    if rect.cutouts.len() > 64 || rect.width > i32::MAX as u32 || rect.height > i32::MAX as u32 {
        return Err("invalid assistant bounds".into());
    }
    let (moved, clipped) = {
        let layout = page.layout.lock().unwrap();
        (layout.as_ref().is_none_or(|old| (old.x, old.y, old.width, old.height) != (rect.x, rect.y, rect.width, rect.height)),
         layout.as_ref().is_some_and(|old| !old.cutouts.is_empty()))
    };
    if moved {
        view.set_bounds(Rect {
            position: PhysicalPosition::new(rect.x, rect.y).into(),
            size: PhysicalSize::new(rect.width, rect.height).into(),
        }).map_err(error)?;
    }
    // 框选时仅改变子窗口的可见区域，不反复触发网页重排。
    if clipped || !rect.cutouts.is_empty() {
        windows::clip(&view, rect.width as i32, rect.height as i32, rect.cutouts.clone()).await?;
    }
    *page.layout.lock().unwrap() = Some(rect);
    Ok(())
}

#[tauri::command]
pub async fn web_assistant_visible(caller: Webview, id: u32, show: bool, background: [u8; 3], temporary: Option<bool>) -> Result<()> {
    let sessions = sessions(&caller)?;
    let session = sessions.0.lock().await;
    let page = session.current(id)?;
    let view = child(caller.app_handle(), id)?;
    if show && !session.can_show(id) {
        return Err(STALE.into());
    }
    if !show {
        restore_focus(&view, page)?;
    }
    windows::visible(&view, page.clone(), show, background, temporary.unwrap_or(false)).await
}

#[tauri::command]
pub async fn web_assistant_destroy(caller: Webview, id: u32) -> Result<()> {
    let sessions = sessions(&caller)?;
    let mut session = sessions.0.lock().await;
    session.close(caller.app_handle(), id)
}

#[tauri::command]
pub async fn web_assistant_paste(caller: Webview, id: u32) -> Result<()> {
    let sessions = sessions(&caller)?;
    let completion = {
        let session = sessions.0.try_lock().map_err(|_| STALE)?;
        let page = session.current(id)?.clone();
        paste::dispatch(&child(caller.app_handle(), id)?, page).await?
    };
    completion.await.map_err(error)?
}

#[tauri::command]
pub async fn web_assistant_clear(caller: Webview) -> Result<()> {
    let sessions = sessions(&caller)?;
    let mut session = sessions.0.lock().await;
    session.close_all(caller.app_handle())?;
    let (blank, _) = session.blank(&caller).await?;
    let cleared = windows::clear(&blank).await;
    let closed = blank.close().map_err(error);
    cleared.and(closed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(id: u32, key: Site, session: &Session) -> Page {
        Page::new(id, key, policy::start(key, None).unwrap(), session.next_external.clone())
    }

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
        let page = page(1, Site::Claude, &Session::default());
        let external = Url::parse("https://example.org").unwrap();
        let now = Instant::now();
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
        let session = Session::default();
        let other = page(2, Site::Gemini, &session);
        let page = page(1, Site::Claude, &session);
        page.visible.store(true, SeqCst);
        page.focused.store(true, SeqCst);
        let external = Url::parse("https://example.org").unwrap();
        let now = Instant::now();
        let at = |ms| now + Duration::from_millis(ms);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(0)), Popup::External);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(0)), Popup::Deny);
        assert_eq!(page.popup_target(PopupSource::Assistant, &page.site, at(10)), Popup::Login);
        assert_eq!(page.popup_target(PopupSource::Login, &external, at(999)), Popup::Deny);
        assert_eq!(other.popup_target(PopupSource::Login, &external, at(999)), Popup::Deny);
        assert_eq!(page.popup_target(PopupSource::Login, &external, at(1000)), Popup::External);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(1999)), Popup::Deny);
        assert_eq!(page.popup_target(PopupSource::Assistant, &external, at(2000)), Popup::External);
    }

    #[test]
    fn three_distinct_sites_share_one_visible_slot() {
        let mut session = Session::default();
        for (id, key) in [(1, Site::Claude), (2, Site::Gemini), (3, Site::Custom)] {
            assert!(session.can_open(key));
            session.pages.push(Arc::new(Page::new(id, key, Url::parse("https://example.org").unwrap(),
                session.next_external.clone())));
            assert!(!session.can_open(key));
        }
        assert!(!session.can_open(Site::DeepSeek));
        session.current(1).unwrap().visible.store(true, SeqCst);
        assert!(session.can_show(1));
        assert!(!session.can_show(2));
        session.retire(1).unwrap();
        assert!(session.can_show(2));
        assert!(session.can_open(Site::DeepSeek));
    }

    #[test]
    fn cancelled_download_keeps_only_the_previous_ready_document() {
        let page = page(1, Site::Claude, &Session::default());
        page.visible.store(true, SeqCst);
        page.transition(1, Phase::Loading, Some(&page.site));
        assert!(page.resume_unchanged(1).is_none());
        page.transition(1, Phase::Ready, None);
        let file = Url::parse("https://files.example.org/export").unwrap();
        page.transition(2, Phase::Loading, Some(&file));
        assert_eq!(page.paste_target(), None);
        assert!(page.complete(1, false).is_none());
        assert_eq!(page.complete(2, false).unwrap().host, "claude.ai");
        assert_eq!(page.paste_target(), Some(2));
        page.transition(3, Phase::Loading, Some(&file));
        page.transition(3, Phase::Content, None);
        assert!(page.resume_unchanged(3).is_none());
        assert!(page.complete(3, false).unwrap().phase == Phase::Failed);
        assert!(page.resume_unchanged(3).is_none());
        assert_eq!(page.paste_target(), None);
    }

    #[test]
    fn first_failure_and_error_documents_cannot_resume_or_accept_paste() {
        let page = page(1, Site::Claude, &Session::default());
        page.visible.store(true, SeqCst);
        page.transition(1, Phase::Loading, Some(&page.site));
        assert!(page.complete(1, false).unwrap().phase == Phase::Failed);
        page.transition(2, Phase::Loading, Some(&page.site));
        page.complete(2, true);
        assert_eq!(page.paste_target(), Some(2));
        page.transition(3, Phase::Loading, Some(&page.site));
        assert!(page.transition(3, Phase::Failed, None).unwrap().phase == Phase::Failed);
        assert!(page.complete(3, false).is_none());
        assert_eq!(page.paste_target(), None);
        page.transition(4, Phase::Loading, Some(&page.site));
        assert!(page.complete(4, false).unwrap().phase == Phase::Failed);
    }

    #[test]
    fn stale_generation_cannot_address_the_replacement_or_paste() {
        let url = Url::parse("https://example.org").unwrap();
        let mut session = Session::default();
        let first = Arc::new(page(1, Site::Claude, &session));
        session.pages.push(first.clone());
        session.pages.push(Arc::new(page(2, Site::Gemini, &session)));
        assert!(session.current(1).is_ok());
        first.visible.store(true, SeqCst);
        assert_eq!(first.paste_target(), None);
        first.transition(4, Phase::Loading, Some(&url));
        assert!(first.transition(3, Phase::Content, None).is_none());
        assert!(first.transition(4, Phase::Content, None).is_some());
        assert_eq!(first.paste_target(), None);
        first.transition(4, Phase::Ready, None);
        assert!(first.transition(4, Phase::Content, None).is_none());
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
        first.transition(5, Phase::Failed, None);
        assert!(first.transition(5, Phase::Content, None).is_none());
        assert!(first.transition(5, Phase::Ready, None).is_none());
        session.retire(1).unwrap();
        assert!(session.current(1).is_err());
        assert!(session.current(2).is_ok());
        assert!(first.transition(5, Phase::Ready, None).is_none());
        assert_eq!(first.paste_target(), None);
    }
}

use super::{error, policy, profile_dir, Page, Phase, PopupSource, Result, STALE};
use std::{path::PathBuf, sync::{atomic::Ordering::SeqCst, Arc}, time::Instant};
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse, PlatformWebview},
    AppHandle, Manager, Url, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
};
use tokio::sync::oneshot;
use webview2_com::{
    take_pwstr, Microsoft::Web::WebView2::Win32::*, ClearBrowsingDataCompletedHandler,
    ContentLoadingEventHandler, DownloadStartingEventHandler, FocusChangedEventHandler,
    LaunchingExternalUriSchemeEventHandler, NavigationCompletedEventHandler,
    NavigationStartingEventHandler, ProcessFailedEventHandler, TrySuspendCompletedHandler,
    WindowCloseRequestedEventHandler,
};
use ::windows::{
    core::{w, Interface, BOOL, HSTRING, PWSTR},
    Win32::{Foundation::HWND, Graphics::Gdi::{CombineRgn, CreateRectRgn, DeleteObject, HRGN, RGN_DIFF, RGN_ERROR, SetWindowRgn}, UI::WindowsAndMessaging::GetParent},
    Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
};

pub async fn on_ui<T: Send + 'static>(
    view: &Webview,
    operation: impl FnOnce(PlatformWebview) -> Result<T> + Send + 'static,
) -> Result<T> {
    let (tx, rx) = oneshot::channel();
    view.with_webview(move |native| {
        let _ = tx.send(operation(native));
    }).map_err(error)?;
    rx.await.map_err(error)?
}

fn block_external(core: &ICoreWebView2) -> ::windows::core::Result<()> {
    unsafe {
        core.cast::<ICoreWebView2_18>()?.add_LaunchingExternalUriScheme(
            &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args { args.SetCancel(true)?; }
                Ok(())
            })), &mut 0)
    }
}

pub async fn verify_profile(view: &Webview, dir: PathBuf) -> Result<()> {
    on_ui(view, move |native| unsafe {
        // 进程环境可能覆盖 data_directory。核对实际目录后才导航或清除。
        let mut folder = PWSTR::null();
        native.environment().cast::<ICoreWebView2Environment7>().map_err(error)?
            .UserDataFolder(&mut folder).map_err(error)?;
        if PathBuf::from(take_pwstr(folder)) != dir {
            return Err("unexpected WebView2 profile".into());
        }
        Ok(())
    }).await
}

pub async fn prepare(view: &Webview, dir: PathBuf) -> Result<()> {
    view.hide().map_err(error)?;
    verify_profile(view, dir).await
}

fn set_background(controller: &ICoreWebView2Controller, [r, g, b]: [u8; 3]) -> ::windows::core::Result<()> {
    unsafe {
        controller.cast::<ICoreWebView2Controller2>()?
            .SetDefaultBackgroundColor(COREWEBVIEW2_COLOR { A: 255, R: r, G: g, B: b })
    }
}

pub async fn navigate(view: &Webview, page: Arc<Page>, background: [u8; 3]) -> Result<()> {
    let app = view.app_handle().clone();
    on_ui(view, move |native| unsafe {
        let controller = native.controller();
        set_background(&controller, background).map_err(error)?;
        let core = controller.CoreWebView2().map_err(error)?;
        block_external(&core).map_err(error)?;
        // wry 0.57 默认放行下载后会设置 Handled。保留原路径，把提示交回 WebView2。
        core.cast::<ICoreWebView2_4>().map_err(error)?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args { args.SetHandled(false)?; }
                Ok(())
            })), &mut 0).map_err(error)?;
        #[cfg(debug_assertions)]
        if super::smoke::enabled(&app) {
            super::smoke::prepare(&app, &controller, &core)?;
        }
        observe(&controller, &core, app, page.clone()).map_err(error)?;
        core.Navigate(&HSTRING::from(page.site.as_str())).map_err(error)
    }).await
}

fn guard_navigation(core: &ICoreWebView2, allow: fn(&Url) -> bool, started: impl Fn(u64, &Url) + 'static)
    -> ::windows::core::Result<()>
{
    unsafe {
        core.add_NavigationStarting(&NavigationStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut uri = PWSTR::null();
            if args.Uri(&mut uri).is_err() { return args.SetCancel(true); }
            let Ok(url) = Url::parse(&take_pwstr(uri)) else { return args.SetCancel(true) };
            if !allow(&url) { return args.SetCancel(true); }
            let mut nav = 0;
            args.NavigationId(&mut nav)?;
            started(nav, &url);
            Ok(())
        })), &mut 0)
    }
}

fn observe(controller: &ICoreWebView2Controller, core: &ICoreWebView2, app: AppHandle, page: Arc<Page>)
    -> ::windows::core::Result<()>
{
    unsafe {
        let got = page.clone();
        controller.add_GotFocus(&FocusChangedEventHandler::create(Box::new(move |_, _| {
            got.focused.store(true, SeqCst);
            Ok(())
        })), &mut 0)?;
        let lost = page.clone();
        controller.add_LostFocus(&FocusChangedEventHandler::create(Box::new(move |_, _| {
            lost.focused.store(false, SeqCst);
            Ok(())
        })), &mut 0)?;

        let loading = page.clone();
        let main = app.clone();
        guard_navigation(core, policy::allow, move |nav, url| {
            loading.update(&main, nav, Phase::Loading, Some(url));
        })?;
        let content = page.clone();
        let main = app.clone();
        core.add_ContentLoading(&ContentLoadingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut nav = 0;
            let mut failed = BOOL::default();
            args.NavigationId(&mut nav)?;
            args.IsErrorPage(&mut failed)?;
            content.update(&main, nav, if failed.as_bool() { Phase::Failed } else { Phase::Content }, None);
            Ok(())
        })), &mut 0)?;
        let completed = page.clone();
        let main = app.clone();
        core.add_NavigationCompleted(&NavigationCompletedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut nav = 0;
            let mut success = BOOL::default();
            args.NavigationId(&mut nav)?;
            args.IsSuccess(&mut success)?;
            if let Some(state) = completed.complete(nav, success.as_bool()) {
                completed.publish(&main, state);
            }
            Ok(())
        })), &mut 0)?;
        core.add_ProcessFailed(&ProcessFailedEventHandler::create(Box::new(move |_, _| {
            let nav = page.load.lock().unwrap().nav;
            page.update(&app, nav, Phase::Failed, None);
            Ok(())
        })), &mut 0)?;
    }
    Ok(())
}

// 成功调用 SetWindowRgn 后所有权移交 Windows。失败和临时区域都由此处释放。
struct Region(HRGN);
impl Drop for Region {
    fn drop(&mut self) { unsafe { let _ = DeleteObject(self.0.into()); } }
}

fn region(width: i32, height: i32, cuts: &[[i32; 4]]) -> Result<Region> {
    unsafe {
        let area = Region(CreateRectRgn(0, 0, width, height));
        if area.0.is_invalid() { return Err("invalid assistant region".into()); }
        for &[left, top, right, bottom] in cuts {
            if left < 0 || top < 0 || right > width || bottom > height || left >= right || top >= bottom {
                return Err("invalid assistant clipping rectangle".into());
            }
            let part = Region(CreateRectRgn(left, top, right, bottom));
            if part.0.is_invalid() || CombineRgn(Some(area.0), Some(area.0), Some(part.0), RGN_DIFF) == RGN_ERROR {
                return Err("unable to clip assistant".into());
            }
        }
        Ok(area)
    }
}

pub async fn clip(view: &Webview, width: i32, height: i32, cuts: Vec<[i32; 4]>) -> Result<()> {
    let owner = view.window().hwnd().map_err(error)?.0 as usize;
    on_ui(view, move |native| unsafe {
        let mut child = HWND::default();
        native.controller().ParentWindow(&mut child).map_err(error)?;
        // Wry 为每个 WebView2 建立独立容器。绝不裁剪主窗口。
        if child.0 as usize == owner || GetParent(child).map_err(error)?.0 as usize != owner {
            return Err("unexpected assistant container".into());
        }
        let area = if cuts.is_empty() { None } else { Some(region(width, height, &cuts)?) };
        if SetWindowRgn(child, area.as_ref().map(|a| a.0), true) == 0 {
            return Err("unable to update assistant region".into());
        }
        std::mem::forget(area);
        Ok(())
    }).await
}

#[test]
fn assistant_frame_only_excludes_the_selection_edges() {
    use ::windows::Win32::Graphics::Gdi::PtInRegion;
    let area = region(400, 600, &[[0, 90, 151, 92], [149, 90, 151, 280], [0, 278, 151, 280]]).unwrap();
    unsafe {
        assert!(!PtInRegion(area.0, 50, 91).as_bool());
        assert!(PtInRegion(area.0, 50, 150).as_bool());
        assert!(PtInRegion(area.0, 300, 150).as_bool());
    }
    assert!(region(400, 600, &[[-1, 0, 40, 9]]).is_err());
}

pub async fn visible(view: &Webview, page: Arc<Page>, show: bool, background: [u8; 3], temporary: bool) -> Result<()> {
    let child = view.clone();
    on_ui(view, move |native| unsafe {
        let controller = native.controller();
        let core = controller.CoreWebView2().map_err(error)?
            .cast::<ICoreWebView2_3>().map_err(error)?;
        let memory = core.cast::<ICoreWebView2_19>();
        if show {
            if page.load.lock().unwrap().state.phase == Phase::Failed { return Err(STALE.into()); }
            set_background(&controller, background).map_err(error)?;
            if let Ok(memory) = memory {
                let _ = memory.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
            }
            core.Resume().map_err(error)?;
            child.show().map_err(error)?;
        } else if temporary {
            // 临时让位给弹窗，避免 TrySuspend 的异步完成晚于下一次 Resume。
            child.hide().map_err(error)?;
        } else {
            child.hide().map_err(error)?;
            if let Ok(memory) = memory {
                let _ = memory.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
            }
            // 首段内容到达前不能挂起，否则切回时会一直等不到 ContentLoading。
            if page.load.lock().unwrap().state.phase != Phase::Loading {
                let _ = core.TrySuspend(&TrySuspendCompletedHandler::create(Box::new(|_, _| Ok(()))));
            }
        }
        page.visible.store(show, SeqCst);
        Ok(())
    }).await
}

pub async fn clear(view: &Webview) -> Result<()> {
    let completion = on_ui(view, |native| unsafe {
        let core = native.controller().CoreWebView2().map_err(error)?;
        let profile = core.cast::<ICoreWebView2_13>().map_err(error)?
            .Profile().map_err(error)?.cast::<ICoreWebView2Profile2>().map_err(error)?;
        let (tx, rx) = oneshot::channel();
        profile.ClearBrowsingDataAll(&ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
            let _ = tx.send(result.map_err(error));
            Ok(())
        }))).map_err(error)?;
        Ok(rx)
    }).await?;
    completion.await.map_err(error)?
}

pub fn popup(app: &AppHandle, page: &Arc<Page>, source: PopupSource, url: Url, features: NewWindowFeatures)
    -> NewWindowResponse<Wry>
{
    match page.popup_target(source, &url, Instant::now()) {
        policy::Popup::External => unsafe {
            #[cfg(debug_assertions)]
            if super::smoke::enabled(app) {
                super::smoke::external(app, &url);
                return NewWindowResponse::Deny;
            }
            ShellExecuteW(None, w!("open"), &HSTRING::from(url.as_str()), None, None, SW_SHOWNORMAL);
        },
        policy::Popup::Login if !page.popup.swap(true, SeqCst) => {
            match login(app, page, url, features) {
                Ok(window) if page.active.load(SeqCst) => return NewWindowResponse::Create { window },
                Ok(window) => { let _ = window.destroy(); }
                Err(_) => page.popup.store(false, SeqCst),
            }
        }
        _ => {}
    }
    NewWindowResponse::Deny
}

fn login(app: &AppHandle, page: &Arc<Page>, url: Url, features: NewWindowFeatures)
    -> tauri::Result<WebviewWindow>
{
    let owner = app.get_window("main").ok_or(tauri::Error::WindowNotFound)?;
    let parent = page.clone();
    let handle = app.clone();
    let window = WebviewWindowBuilder::new(app, page.login_label(),
        WebviewUrl::External("about:blank".parse().unwrap()))
        .window_features(features)
        .owner_raw(owner.hwnd()?)
        .inner_size(520., 720.)
        .center()
        .title(url.host_str().unwrap())
        .data_directory(profile_dir(&app.path().app_local_data_dir()?))
        .additional_browser_args("")
        .disable_drag_drop_handler()
        .on_navigation(policy::allow)
        .on_new_window(move |url, features| popup(&handle, &parent, PopupSource::Login, url, features))
        .on_page_load(|window, payload| {
            if let Some(host) = payload.url().host_str() { let _ = window.set_title(host); }
        })
        .build()?;
    let current = page.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) { current.popup.store(false, SeqCst); }
    });
    let label = page.login_label();
    let handle = app.clone();
    window.with_webview(move |native| unsafe {
        let setup = || -> ::windows::core::Result<()> {
            let core = native.controller().CoreWebView2()?;
            block_external(&core)?;
            guard_navigation(&core, policy::allow, |_, _| {})?;
            let app = handle.clone();
            let popup = label.clone();
            core.add_WindowCloseRequested(&WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                if let Some(window) = app.get_window(&popup) { let _ = window.destroy(); }
                Ok(())
            })), &mut 0)
        };
        if setup().is_err() {
            if let Some(window) = handle.get_window(&label) { let _ = window.destroy(); }
        }
    })?;
    Ok(window)
}

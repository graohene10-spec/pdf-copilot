use super::{error, Result};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Url};
use webview2_com::{
    take_pwstr, ContentLoadingEventHandler, DownloadStartingEventHandler,
    IsDefaultDownloadDialogOpenChangedEventHandler, Microsoft::Web::WebView2::Win32::*,
    NavigationCompletedEventHandler, PermissionRequestedEventHandler,
};
use ::windows::core::{BOOL, HSTRING, Interface, PWSTR};

// 启动器扫描完整标识，普通调试程序不能嵌入该字面量。
pub fn enabled(app: &AppHandle) -> bool {
    app.config().identifier.rsplit_once('.') == Some(("dev.kaizhi", "smoke"))
}

fn report(app: &AppHandle, event: impl serde::Serialize + Clone) {
    let _ = app.emit_to(EventTarget::webview("main"), "assistant-web-smoke", event);
}

pub fn external(app: &AppHandle, url: &Url) {
    report(app, match url.as_str() {
        "http://127.0.0.1:1/link" => "external-link",
        "http://127.0.0.1:1/open" => "external-open",
        _ => "external-error",
    });
}

fn download_event(dir: &Path, path: &Path) -> Option<&'static str> {
    if path.parent() != Some(dir) { return None; }
    match path.file_name()?.to_str()? {
        "link.txt" => Some("download-link"),
        "blob.txt" => Some("download-blob"),
        "attachment.txt" => Some("download-attachment"),
        _ => None,
    }
}

pub fn prepare(app: &AppHandle, controller: &ICoreWebView2Controller, core: &ICoreWebView2) -> Result<()> {
    let local = app.path().app_local_data_dir().map_err(error)?;
    let dir = PathBuf::from(std::env::var_os("KAIZHI_SMOKE_DOWNLOAD_DIR").ok_or("missing smoke download directory")?);
    if dir != local.join("Temp").join("downloads") || !dir.is_dir() {
        return Err("unexpected smoke download directory".into());
    }
    unsafe {
        let profile = core.cast::<ICoreWebView2_13>().map_err(error)?.Profile().map_err(error)?;
        profile.SetDefaultDownloadFolderPath(&HSTRING::from(dir.as_path())).map_err(error)?;
        let mut actual = PWSTR::null();
        profile.DefaultDownloadFolderPath(&mut actual).map_err(error)?;
        if Path::new(&take_pwstr(actual)) != dir {
            return Err("unexpected WebView2 download directory".into());
        }
        observe(app, controller, core, dir).map_err(error)
    }
}

unsafe fn observe(app: &AppHandle, controller: &ICoreWebView2Controller, core: &ICoreWebView2, dir: PathBuf)
    -> ::windows::core::Result<()>
{
    let main = app.clone();
    core.add_ContentLoading(&ContentLoadingEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut nav = 0;
        let mut error_page = BOOL::default();
        args.NavigationId(&mut nav)?;
        args.IsErrorPage(&mut error_page)?;
        report(&main, serde_json::json!({ "nav": nav, "isErrorPage": error_page.as_bool() }));
        Ok(())
    })), &mut 0)?;
    let main = app.clone();
    core.add_NavigationCompleted(&NavigationCompletedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut nav = 0;
        let mut success = BOOL::default();
        args.NavigationId(&mut nav)?;
        args.IsSuccess(&mut success)?;
        if !success.as_bool() {
            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
            args.WebErrorStatus(&mut status)?;
            report(&main, serde_json::json!({ "nav": nav, "webErrorStatus": status.0 }));
        }
        Ok(())
    })), &mut 0)?;

    let main = app.clone();
    core.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
        &DownloadStartingEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut path = PWSTR::null();
            let event = args.ResultFilePath(&mut path).ok()
                .and_then(|_| download_event(&dir, Path::new(&take_pwstr(path))));
            let Some(event) = event else {
                report(&main, "download-path-error");
                return args.SetCancel(true);
            };
            let mut handled = BOOL::default();
            args.Handled(&mut handled)?;
            if handled.as_bool() {
                report(&main, "download-handled-error");
                return args.SetCancel(true);
            }
            report(&main, event);
            Ok(())
        })), &mut 0)?;
    let main = app.clone();
    core.cast::<ICoreWebView2_9>()?.add_IsDefaultDownloadDialogOpenChanged(
        &IsDefaultDownloadDialogOpenChangedEventHandler::create(Box::new(move |sender, _| {
            let Some(sender) = sender else { return Ok(()) };
            let dialog = sender.cast::<ICoreWebView2_9>()?;
            let mut open = BOOL::default();
            dialog.IsDefaultDownloadDialogOpen(&mut open)?;
            if open.as_bool() {
                report(&main, "download-dialog");
                dialog.CloseDefaultDownloadDialog()?;
            } else {
                let main = main.clone();
                tauri::async_runtime::spawn(async move {
                    let focused = main.get_webview("main").is_some_and(|view| view.set_focus().is_ok());
                    report(&main, if focused { "download-dialog-closed" } else { "download-focus-error" });
                });
            }
            Ok(())
        })), &mut 0)?;

    let main = app.clone();
    core.add_PermissionRequested(&PermissionRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
        args.PermissionKind(&mut kind)?;
        if kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS {
            let mut state = COREWEBVIEW2_PERMISSION_STATE::default();
            args.State(&mut state)?;
            report(&main, if state == COREWEBVIEW2_PERMISSION_STATE_DEFAULT { "notification" } else { "permission-error" });
            args.cast::<ICoreWebView2PermissionRequestedEventArgs3>()?.SetSavesInProfile(false)?;
            args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
        }
        Ok(())
    })), &mut 0)?;

    let settings = core.Settings()?.cast::<ICoreWebView2Settings5>()?;
    let mut flags = [BOOL::default(); 5];
    settings.IsZoomControlEnabled(&mut flags[0])?;
    settings.IsPinchZoomEnabled(&mut flags[1])?;
    settings.AreBrowserAcceleratorKeysEnabled(&mut flags[2])?;
    settings.AreDefaultContextMenusEnabled(&mut flags[3])?;
    controller.cast::<ICoreWebView2Controller4>()?.AllowExternalDrop(&mut flags[4])?;
    report(app, if flags.iter().all(|v| v.as_bool()) { "settings" } else { "settings-error" });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smoke_downloads_only_accept_the_three_expected_targets() {
        let dir = Path::new("smoke/Temp/downloads");
        for name in ["link", "blob", "attachment"] {
            let path = dir.join(format!("{name}.txt"));
            assert_eq!(download_event(dir, &path).unwrap(), format!("download-{name}"));
        }
        for path in ["other.txt", "sub/link.txt", "../blob.txt", "link (1).txt"] {
            assert_eq!(download_event(dir, &dir.join(path)), None);
        }
        assert_eq!(download_event(dir, Path::new("other/attachment.txt")), None);
    }
}

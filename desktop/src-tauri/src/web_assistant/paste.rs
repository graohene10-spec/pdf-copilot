use super::{error, policy, windows::on_ui, Page, Result, STALE};
use std::sync::Arc;
use tauri::{Url, Webview};
use tokio::sync::oneshot;
use webview2_com::{
    take_pwstr, CallDevToolsProtocolMethodCompletedHandler,
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC,
};
use ::windows::core::{w, HSTRING, PWSTR};

const CTRL_V: &str = r#"{"type":"rawKeyDown","modifiers":2,"key":"v","code":"KeyV","windowsVirtualKeyCode":86,"commands":["paste"]}"#;

pub async fn dispatch(view: &Webview, page: Arc<Page>) -> Result<oneshot::Receiver<Result<()>>> {
    let nav = page.paste_target().ok_or(STALE)?;
    let window = view.window();
    on_ui(view, move |native| unsafe {
        let controller = native.controller();
        let core = controller.CoreWebView2().map_err(error)?;
        let mut source = PWSTR::null();
        core.Source(&mut source).map_err(error)?;
        let current = Url::parse(&take_pwstr(source)).map_err(error)?;
        if page.paste_target() != Some(nav) || !policy::can_paste(&page.site, &current)
            || !window.is_focused().map_err(error)? {
            return Err(STALE.into());
        }
        controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC).map_err(error)?;
        if page.paste_target() != Some(nav) || !window.is_focused().map_err(error)? {
            return Err(STALE.into());
        }
        let (tx, rx) = oneshot::channel();
        core.CallDevToolsProtocolMethod(w!("Input.dispatchKeyEvent"), &HSTRING::from(CTRL_V),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, _| {
                let _ = tx.send(result.map_err(error));
                Ok(())
            }))).map_err(error)?;
        Ok(rx)
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_paste_shortcut_without_content() {
        let key: serde_json::Value = serde_json::from_str(CTRL_V).unwrap();
        assert_eq!(key["modifiers"], 2);
        assert_eq!(key["windowsVirtualKeyCode"], b'V');
        assert_eq!(key["commands"], serde_json::json!(["paste"]));
        assert!(key.get("text").is_none());
    }
}

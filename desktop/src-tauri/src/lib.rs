mod browser_pdf;
mod browser_registration;
mod credentials;
mod db;
mod files;
mod http_stream;
mod main_navigation;
mod native_bridge;
#[cfg(windows)]
mod ocr;
mod render_guard;
mod updater;
#[cfg(windows)]
mod web_assistant;

use db::{Document,DocumentPatch,Imported,Library,Result};
use std::{path::{Path,PathBuf},sync::{Arc,Mutex}};
use tauri::{ipc::{Channel,Response},Emitter,Manager,State};

struct AppState {
    inbox: Arc<browser_pdf::Inbox>,
    inbox_dir: PathBuf,
    library: Arc<Mutex<Library>>,
    credentials: Arc<Mutex<credentials::Credentials>>,
    bridge: Arc<native_bridge::NativeBridge>,
    http: Arc<http_stream::HttpBridge>,
    host: PathBuf,
    data_dir: PathBuf,
    render: Arc<render_guard::Guard>,
}

fn trusted(webview: &str, window: &str) -> bool {
    webview == "main" && window == "main"
}

fn main_window(caller: &tauri::Webview) -> Result<()> {
    if !trusted(caller.label(), caller.window().label()) {
        return Err("只有主阅读窗口能够使用此功能".into());
    }
    Ok(())
}

#[test]
fn only_the_main_view_in_the_main_window_can_invoke() {
    assert!(trusted("main", "main"));
    assert!(!trusted("assistant-web-1", "main"));
    assert!(!trusted("assistant-auth-1", "assistant-auth-1"));
    assert!(!trusted("main", "other"));
}

async fn library_operation<T: Send + 'static>(
    library: Arc<Mutex<Library>>,
    operation: impl FnOnce(&mut Library) -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = library.lock().map_err(|_| "文档库不可用")?;
        operation(&mut guard)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_documents(caller: tauri::Webview, state: State<'_,AppState>, query: Option<String>) -> Result<Vec<Document>> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.list(query.as_deref())).await
}

#[tauri::command]
async fn import_documents(caller: tauri::Webview, state: State<'_,AppState>, paths: Vec<String>, temporary: Option<bool>, external_name: Option<String>) -> Result<Vec<Imported>> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.import_documents(paths, temporary.unwrap_or(false), external_name.as_deref())).await
}

#[tauri::command]
async fn list_temporary_documents(caller: tauri::Webview, state: State<'_,AppState>) -> Result<Vec<Document>> {
    main_window(&caller)?;
    library_operation(state.library.clone(), |library| library.list_temporary()).await
}

#[tauri::command]
async fn set_documents_temporary(caller: tauri::Webview, state: State<'_,AppState>, ids: Vec<String>, temporary: bool) -> Result<Vec<Document>> {
    main_window(&caller)?;
    library_operation(state.library.clone(), move |library| library.set_temporary(ids, temporary)).await
}

#[tauri::command]
async fn purge_temporary_document(caller: tauri::Webview, state: State<'_,AppState>, id: String) -> Result<()> {
    main_window(&caller)?;
    library_operation(state.library.clone(), move |library| library.purge_temporary(&id)).await
}

/// 把助手写的总结存成 Markdown，放在原文档旁边，再加入文档库。只能写在文档库里某份文档所在的文件夹里，文件名由这里生成。
/// `replace` 是这段对话上次存出来的那份文档的 id：还在原处就覆盖它。
#[tauri::command]
async fn save_summary(caller: tauri::Webview, state: State<'_,AppState>, id: String, text: String, replace: Option<String>, name: Option<String>) -> Result<Document> {
    main_window(&caller)?;
    if text.trim().is_empty() { return Err("总结还是空的".into()); }
    if text.len() > 4 * 1024 * 1024 { return Err("总结太长，无法保存".into()); }
    library_operation(state.library.clone(),move |library| {
        let source = library.get(&id)?;
        let previous = replace.and_then(|id| library.get(&id).ok()).map(|doc| PathBuf::from(doc.path));
        let path = files::summary_path(Path::new(&source.path),previous.as_deref(),name.as_deref())?;
        std::fs::write(&path,text.as_bytes()).map_err(|e| format!("无法写入总结：{e}"))?;
        library.import(vec![path.to_string_lossy().into_owned()])?.into_iter().next().ok_or_else(|| "总结没有加入文档库".to_string())
    }).await
}

#[tauri::command]
async fn reveal_document(caller: tauri::Webview, state: State<'_,AppState>, id: String) -> Result<()> {
    main_window(&caller)?;
    let doc = library_operation(state.library.clone(),move |library| library.get(&id)).await?;
    files::reveal(Path::new(&doc.path))
}

#[tauri::command]
async fn read_document(caller: tauri::Webview, state: State<'_,AppState>, id: String) -> Result<Response> {
    main_window(&caller)?;
    let doc = library_operation(state.library.clone(),move |library| library.get(&id)).await?;
    tauri::async_runtime::spawn_blocking(move || files::read_bounded(Path::new(&doc.path),if doc.kind == "pdf" { 256 * 1024 * 1024 } else { 16 * 1024 * 1024 }).map(Response::new)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn update_document(caller: tauri::Webview, state: State<'_,AppState>, id: String, patch: DocumentPatch) -> Result<Document> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.update(&id,patch)).await
}

#[tauri::command]
async fn rename_document(caller: tauri::Webview, state: State<'_,AppState>, id: String, name: String) -> Result<Document> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.rename(&id,&name)).await
}

#[tauri::command]
async fn remove_document(caller: tauri::Webview, state: State<'_,AppState>, id: String) -> Result<()> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.remove(&id)).await
}

#[tauri::command]
async fn read_asset(caller: tauri::Webview, state: State<'_,AppState>, id: String, relative_path: String) -> Result<Response> {
    main_window(&caller)?;
    let doc = library_operation(state.library.clone(),move |library| library.get(&id)).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = files::resolve_asset(Path::new(&doc.path),&relative_path)?;
        files::read_bounded(&path,16 * 1024 * 1024).map(Response::new)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn index_document(caller: tauri::Webview, state: State<'_,AppState>, id: String, text: String) -> Result<()> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.index(&id,&text)).await
}

#[tauri::command]
async fn get_setting(caller: tauri::Webview, state: State<'_,AppState>, key: String) -> Result<Option<String>> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.get_setting(&key)).await
}

#[tauri::command]
async fn set_setting(caller: tauri::Webview, state: State<'_,AppState>, key: String, value: String) -> Result<()> {
    main_window(&caller)?;
    library_operation(state.library.clone(),move |library| library.set_setting(&key,&value)).await
}

#[tauri::command]
async fn get_credential(caller: tauri::Webview, state: State<'_,AppState>, provider: String) -> Result<Option<String>> {
    main_window(&caller)?;
    let credentials = state.credentials.clone();
    tauri::async_runtime::spawn_blocking(move || credentials.lock().map_err(|_| "凭据存储不可用")?.get(&provider)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_credential(caller: tauri::Webview, state: State<'_,AppState>, provider: String, key: String) -> Result<()> {
    main_window(&caller)?;
    let credentials = state.credentials.clone();
    tauri::async_runtime::spawn_blocking(move || credentials.lock().map_err(|_| "凭据存储不可用")?.set(&provider,&key)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn native_connect(caller: tauri::Webview, state: State<'_,AppState>, channel: Channel<serde_json::Value>) -> Result<String> {
    main_window(&caller)?;
    let bridge = state.bridge.clone(); let host = state.host.clone();
    tauri::async_runtime::spawn_blocking(move || bridge.connect(&host,channel)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn native_send(caller: tauri::Webview, state: State<'_,AppState>, session_id: String, message: serde_json::Value) -> Result<()> {
    main_window(&caller)?;
    let bridge = state.bridge.clone();
    tauri::async_runtime::spawn_blocking(move || bridge.send(&session_id,message)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn native_disconnect(caller: tauri::Webview, state: State<'_,AppState>, session_id: String) -> Result<()> {
    main_window(&caller)?;
    let bridge = state.bridge.clone();
    tauri::async_runtime::spawn_blocking(move || bridge.disconnect(&session_id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn http_start(caller: tauri::Webview,state: State<'_,AppState>,id: String,url: String,method: String,headers: Vec<(String,String)>,body: Option<String>,channel: Channel<http_stream::HttpEvent>) -> Result<()> {
    main_window(&caller)?;
    state.http.start(id,url,method,headers,body,channel)
}

/// 页面进程刚出过错并已自动重新载入：取一次（取走就清掉），前端据此提示并恢复刚才打开的文档。
#[tauri::command]
fn render_recovered(caller: tauri::Webview, state: State<'_,AppState>) -> Result<Option<render_guard::Failure>> {
    main_window(&caller)?;
    Ok(state.render.pending.lock().map_err(|_| "不可用")?.take())
}

/// Graphite 开关（重启后生效）和最近的页面故障记录。
#[tauri::command]
fn render_status(caller: tauri::Webview, state: State<'_,AppState>) -> Result<serde_json::Value> {
    main_window(&caller)?;
    Ok(serde_json::json!({ "graphite": render_guard::graphite_enabled(&state.data_dir), "failures": render_guard::recent(&state.data_dir, 20), "log": render_guard::log_path(&state.data_dir).to_string_lossy() }))
}

#[tauri::command]
fn render_set_graphite(caller: tauri::Webview, state: State<'_,AppState>, enabled: bool) -> Result<()> {
    main_window(&caller)?;
    render_guard::set_graphite(&state.data_dir, enabled).map_err(|e| e.to_string())
}

#[tauri::command]
async fn http_cancel(caller: tauri::Webview,state: State<'_,AppState>,id: String) -> Result<()> {
    main_window(&caller)?;
    state.http.cancel(&id).await
}

fn focus_main(app: &tauri::AppHandle) -> tauri::Result<()> {
    let window = app.get_window("main").ok_or(tauri::Error::WindowNotFound)?;
    window.show()?;
    if window.is_minimized()? { window.unminimize()?; }
    window.set_focus()
}

#[tauri::command]
fn browser_pdf_next(caller: tauri::Webview, state: State<'_,AppState>) -> Result<Option<browser_pdf::ExternalPdf>> {
    main_window(&caller)?;
    state.inbox.next(&state.inbox_dir)
}

#[tauri::command]
fn browser_pdf_finish(caller: tauri::Webview, state: State<'_,AppState>, id: String, ok: bool) -> Result<()> {
    main_window(&caller)?;
    state.inbox.finish(&state.inbox_dir, &id, ok, || focus_main(caller.app_handle()).is_ok())
}

#[tauri::command]
fn browser_pdf_status(caller: tauri::Webview) -> Result<bool> {
    main_window(&caller)?;
    browser_registration::status(&caller.path().resource_dir().map_err(|_| "登记失败")?)
        .map_err(|_| "登记失败".into())
}

#[tauri::command]
fn browser_pdf_set(caller: tauri::Webview, enabled: bool) -> Result<()> {
    main_window(&caller)?;
    browser_registration::set(&caller.path().resource_dir().map_err(|_| "登记失败")?, enabled)
        .map_err(|_| "登记失败".into())
}

#[tauri::command]
fn browser_pdf_folder(caller: tauri::Webview) -> Result<()> {
    main_window(&caller)?;
    let folder = caller.path().resource_dir().map_err(|_| "打开失败")?.join("browser-extension");
    if !folder.join("manifest.json").is_file() { return Err("打开失败".into()); }
    files::open_folder(None, &folder).map_err(|_| "打开失败".into())
}

pub fn run() {
    // 0.10.1 → 0.10.2 改名过渡：以旧名 开智.exe 启动的新程序转交给 OpenIntelligence.exe 后退出。
    #[cfg(windows)] if updater::migrate_legacy() { return; }
    #[cfg(windows)]
    render_guard::clear_webview_overrides(cfg!(debug_assertions), |name| std::env::remove_var(name));
    // 单实例回调可能早于 setup 和主窗口，冷、热启动共用同一个队列。
    let inbox = Arc::new(browser_pdf::Inbox::default());
    let args = std::env::args_os().map(|arg| arg.to_string_lossy().into_owned()).collect::<Vec<_>>();
    let pending = inbox.enqueue(&args);
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init({
        let inbox = inbox.clone();
        move |app, argv, _cwd| {
            if argv.len() == 1 {
                let _ = focus_main(app);
            } else {
                let root = app.path().app_local_data_dir().map(|dir| dir.join("browser-inbox"));
                if inbox.enqueue_from(&argv, root.as_deref().ok()) {
                    let _ = app.emit_to("main", "browser-pdf-pending", ());
                }
            }
        }
    }));
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            // 免安装版上次自动更新换下的旧文件，启动后再删。
            #[cfg(windows)] std::thread::spawn(updater::remove_leftovers);
            let data_dir = app.path().app_data_dir()?;
            let local_data_dir = app.path().app_local_data_dir()?;
            let library = Library::open(&data_dir.join("library.sqlite3"), &local_data_dir).map_err(std::io::Error::other)?;
            let inbox_dir = local_data_dir.join("browser-inbox");
            browser_pdf::cleanup(&inbox_dir, &library, std::time::SystemTime::now());
            let resource_dir = app.path().resource_dir()?;
            #[cfg(windows)]
            if app.config().identifier == "com.phydog.reading" {
                browser_registration::cleanup(&resource_dir);
            }
            let bundled_host = resource_dir.join("native-host").join("PdfCopilotHost.exe");
            let host = if bundled_host.is_file() || !cfg!(debug_assertions) { bundled_host } else {
                // Development builds use the same fixed copied resource, never a caller-provided executable.
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join("PdfCopilotHost.exe")
            };
            let render = Arc::new(render_guard::Guard::default());
            app.manage(AppState {
                inbox, inbox_dir,
                library: Arc::new(Mutex::new(library)),
                credentials: Arc::new(Mutex::new(credentials::Credentials::new(data_dir.join("credentials")))),
                bridge: Arc::new(native_bridge::NativeBridge::default()),host,
                http: Arc::new(http_stream::HttpBridge::new().map_err(std::io::Error::other)?),
                data_dir: data_dir.clone(), render: render.clone(),
            });
            // 主窗口在这里建（配置里 create=false）：WebView2 的启动参数要按 Graphite 开关来定。
            let config = app.config().app.windows.iter().find(|window| window.label == "main").cloned().ok_or("缺少主窗口配置")?;
            let graphite = render_guard::graphite_enabled(&data_dir);
            let args = render_guard::browser_args(config.additional_browser_args.as_deref().unwrap_or(""), graphite);
            let dev_url = app.config().build.dev_url.as_ref().filter(|_| tauri::is_dev()).cloned();
            let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
                .additional_browser_args(&args)
                .on_navigation(main_navigation::policy(dev_url, config.use_https_scheme));
            #[cfg(windows)]
            let builder = {
                app.manage(web_assistant::Sessions::default());
                builder.on_page_load(web_assistant::main_load)
            };
            let window = builder.build()?;
            render_guard::watch(&window, render, data_dir, graphite);
            if pending { let _ = app.emit_to("main", "browser-pdf-pending", ()); }
            Ok(())
        })
        .on_window_event(|window,event| {
            if window.label() == "main" && matches!(event,tauri::WindowEvent::Destroyed) {
                window.state::<AppState>().bridge.disconnect_all();
                window.state::<AppState>().http.cancel_all();
            }
        })
        .invoke_handler(tauri::generate_handler![list_documents,import_documents,list_temporary_documents,set_documents_temporary,purge_temporary_document,save_summary,reveal_document,read_document,update_document,rename_document,remove_document,read_asset,index_document,get_setting,set_setting,get_credential,set_credential,native_connect,native_send,native_disconnect,http_start,http_cancel,render_recovered,render_status,render_set_graphite,
            browser_pdf_next,browser_pdf_finish,browser_pdf_status,browser_pdf_set,browser_pdf_folder,
            #[cfg(windows)] ocr::ocr_languages,
            #[cfg(windows)] ocr::ocr_recognize,
            #[cfg(windows)] web_assistant::web_assistant_warm,
            #[cfg(windows)] web_assistant::web_assistant_open,
            #[cfg(windows)] web_assistant::web_assistant_move,
            #[cfg(windows)] web_assistant::web_assistant_visible,
            #[cfg(windows)] web_assistant::web_assistant_destroy,
            #[cfg(windows)] web_assistant::web_assistant_paste,
            #[cfg(windows)] web_assistant::web_assistant_clear,
            updater::update_status,updater::update_check,updater::update_download,updater::update_cancel,updater::update_install,updater::update_open_page])
        .run(tauri::generate_context!())
        .expect("开智启动失败");
}

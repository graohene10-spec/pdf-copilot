fn main() {
    const COMMANDS: &[&str] = &[
        "list_temporary_documents", "set_documents_temporary", "purge_temporary_document",
        "list_documents", "import_documents", "save_summary", "reveal_document", "read_document", "update_document",
        "rename_document", "remove_document", "read_asset", "index_document", "get_setting", "set_setting",
        "get_credential", "set_credential", "native_connect", "native_send", "native_disconnect",
        "http_start", "http_cancel",
        "ocr_languages", "ocr_recognize",
        "browser_pdf_next", "browser_pdf_finish", "browser_pdf_status", "browser_pdf_set", "browser_pdf_folder",
        "web_assistant_warm", "web_assistant_open", "web_assistant_move", "web_assistant_visible",
        "web_assistant_destroy", "web_assistant_paste", "web_assistant_clear",
        "render_recovered", "render_status", "render_set_graphite",
        "update_status", "update_check", "update_download", "update_cancel", "update_install", "update_open_page",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    ).expect("Tauri configuration could not be built");
}

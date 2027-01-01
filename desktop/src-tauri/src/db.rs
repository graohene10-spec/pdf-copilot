use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{fs, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};

pub type Result<T> = std::result::Result<T, String>;
pub const MAX_TEXT_BYTES: usize = 10 * 1024 * 1024;

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub path: String,
    pub size: u64,
    pub modified_at: u64,
    pub added_at: u64,
    pub last_opened_at: u64,
    pub progress: f64,
    pub page: u32,
    pub page_count: u32,
    pub tags: Vec<String>,
    pub starred: bool,
    #[serde(default)]
    pub temporary: bool,
}

#[derive(Debug, Serialize)]
pub struct Imported {
    #[serde(flatten)]
    pub doc: Document,
    pub previous: &'static str,
}

#[derive(Default, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentPatch {
    pub progress: Option<f64>,
    pub page: Option<u32>,
    pub page_count: Option<u32>,
    pub last_opened_at: Option<u64>,
    pub tags: Option<Vec<String>>,
    pub starred: Option<bool>,
}

pub struct Library {
    pub connection: Connection,
    inbox: PathBuf,
}

impl Library {
    pub fn open(path: &Path, local_data: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        fs::create_dir_all(local_data).map_err(|e| e.to_string())?;
        let inbox = local_data.canonicalize().map_err(|e| e.to_string())?.join("browser-inbox");
        let mut connection = Connection::open(path).map_err(|e| e.to_string())?;
        connection.busy_timeout(std::time::Duration::from_secs(3)).map_err(|e| e.to_string())?;
        connection.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS documents (
               id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL,
               size INTEGER NOT NULL, modified_at INTEGER NOT NULL, added_at INTEGER NOT NULL,
               last_opened_at INTEGER, progress REAL NOT NULL DEFAULT 0, page INTEGER NOT NULL DEFAULT 1,
               page_count INTEGER NOT NULL DEFAULT 1, tags TEXT NOT NULL DEFAULT '[]', starred INTEGER NOT NULL DEFAULT 0
             );
             CREATE TABLE IF NOT EXISTS document_text (
               id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE, text TEXT NOT NULL
             );
             CREATE VIRTUAL TABLE IF NOT EXISTS document_search USING fts5(id UNINDEXED, name, tags, text, tokenize='trigram');
             CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             PRAGMA user_version=1;"
        ).map_err(|e| e.to_string())?;
        let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        let has_temporary: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('documents') WHERE name='temporary')",
            [], |row| row.get(0)
        ).map_err(|e| e.to_string())?;
        if !has_temporary {
            tx.execute("ALTER TABLE documents ADD COLUMN temporary INTEGER NOT NULL DEFAULT 0", [])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Self { connection, inbox })
    }

    fn row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Document> {
        let tags: String = row.get(11)?;
        Ok(Document {
            id: row.get(0)?, path: row.get(1)?, name: row.get(2)?, kind: row.get(3)?,
            size: row.get(4)?, modified_at: row.get(5)?, added_at: row.get(6)?,
            last_opened_at: row.get::<_,Option<u64>>(7)?.unwrap_or(0), progress: row.get(8)?, page: row.get(9)?,
            page_count: row.get(10)?, tags: serde_json::from_str(&tags).unwrap_or_default(), starred: row.get(12)?,
            temporary: row.get("temporary")?,
        })
    }

    pub fn get(&self, id: &str) -> Result<Document> {
        Self::find(&self.connection, id)
    }

    fn find(connection: &Connection, id: &str) -> Result<Document> {
        connection.query_row("SELECT * FROM documents WHERE id=?1", [id], Self::row)
            .optional().map_err(|e| e.to_string())?.ok_or_else(|| "文档不在文档库中".into())
    }

    pub fn list(&self, query: Option<&str>) -> Result<Vec<Document>> {
        let query = query.unwrap_or("").trim();
        if query.len() > 1024 { return Err("搜索词过长".into()); }
        let (sql, parameter) = if query.is_empty() {
            ("SELECT d.* FROM documents d WHERE d.temporary=0 ORDER BY COALESCE(last_opened_at,added_at) DESC LIMIT 1000", String::new())
        } else if query.chars().count() >= 3 {
            ("SELECT d.* FROM documents d JOIN document_search s ON d.id=s.id WHERE d.temporary=0 AND document_search MATCH ?1 ORDER BY bm25(document_search),d.added_at DESC LIMIT 1000", format!("\"{}\"", query.replace('"', "\"\"")))
        } else {
            // Trigram MATCH cannot find one/two-character Chinese words. Bound the fallback to this local library.
            ("SELECT d.* FROM documents d LEFT JOIN document_text t ON d.id=t.id WHERE d.temporary=0 AND (instr(lower(d.name),lower(?1))>0 OR instr(lower(d.tags),lower(?1))>0 OR instr(lower(COALESCE(t.text,'')),lower(?1))>0) ORDER BY COALESCE(d.last_opened_at,d.added_at) DESC LIMIT 1000", query.into())
        };
        let mut statement = self.connection.prepare(sql).map_err(|e| e.to_string())?;
        let rows = if query.is_empty() { statement.query_map([], Self::row) } else { statement.query_map([parameter], Self::row) }
            .map_err(|e| e.to_string())?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())
    }

    pub fn list_temporary(&self) -> Result<Vec<Document>> {
        let mut statement = self.connection.prepare(
            "SELECT * FROM documents WHERE temporary=1 ORDER BY COALESCE(last_opened_at,added_at) DESC"
        ).map_err(|e| e.to_string())?;
        let rows = statement.query_map([], Self::row).map_err(|e| e.to_string())?;
        rows.collect::<rusqlite::Result<_>>().map_err(|e| e.to_string())
    }

    pub fn set_temporary(&mut self, ids: Vec<String>, temporary: bool) -> Result<Vec<Document>> {
        let tx = self.connection.transaction().map_err(|e| e.to_string())?;
        let mut docs = Vec::new();
        for id in ids {
            tx.execute("UPDATE documents SET temporary=?2 WHERE id=?1", params![id,temporary]).map_err(|e| e.to_string())?;
            docs.push(Self::find(&tx, &id)?);
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(docs)
    }

    pub fn import(&mut self, paths: Vec<String>) -> Result<Vec<Document>> {
        Ok(self.import_documents(paths, false, None)?.into_iter().map(|item| item.doc).collect())
    }

    pub fn import_documents(&mut self, paths: Vec<String>, temporary: bool, external_name: Option<&str>) -> Result<Vec<Imported>> {
        if external_name.is_some() && paths.len() != 1 { return Err("导入失败".into()); }
        let temporary = temporary || external_name.is_some();
        if paths.len() > 200 { return Err("一次最多导入 200 份文档".into()); }
        // Validate the entire request before changing library metadata.
        let mut validated = Vec::new();
        let mut total_text_bytes = 0;
        for path in paths {
            let path = fs::canonicalize(path).map_err(|e| format!("无法读取文档：{e}"))?;
            if external_name.is_some() && !crate::files::in_inbox(&self.inbox, &path) { return Err("导入失败".into()); }
            let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
            if !metadata.is_file() { return Err("只能导入文件".into()); }
            let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
            let kind = match extension.as_str() {
                "pdf" => "pdf",
                "md" | "markdown" | "mdown" => "markdown",
                "html" | "htm" => "html",
                _ => return Err("只支持 PDF、Markdown 和 HTML 文档".into()),
            };
            let size = metadata.len();
            if size > if kind == "pdf" { 256 * 1024 * 1024 } else { 16 * 1024 * 1024 } { return Err("文档超过原型的大小限制".into()); }
            let text = if kind != "pdf" {
                total_text_bytes += size;
                if total_text_bytes > 64 * 1024 * 1024 { return Err("一次导入的 Markdown 和 HTML 总大小不能超过 64 MiB".into()); }
                if kind == "html" {
                    // 阅读器解析后只索引正文，避免把脚本、样式和内嵌图片存入全文索引。
                    fs::File::open(&path).map_err(|_| "无法读取 HTML 文档")?;
                    None
                } else {
                    Some(fs::read_to_string(&path).map_err(|_| "Markdown 文档必须使用 UTF-8 编码")?)
                }
            } else {
                use std::io::Read;
                let mut header = [0; 5];
                fs::File::open(&path).and_then(|mut f| f.read_exact(&mut header)).map_err(|_| "PDF 文件不完整")?;
                if &header != b"%PDF-" { return Err("文件不是有效的 PDF".into()); }
                None
            };
            let modified_at = metadata.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or_else(now);
            let name = external_name.or_else(|| path.file_name()?.to_str()).ok_or("文件名不是有效的 Unicode")?.to_owned();
            validated.push((path.to_string_lossy().into_owned(), name, kind, size, modified_at, text));
        }
        let tx = self.connection.transaction().map_err(|e| e.to_string())?;
        let mut imported = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for (path, name, kind, size, modified_at, text) in validated {
            if !seen.insert(path.clone()) { continue; }
            let existing = tx.query_row("SELECT * FROM documents WHERE path=?1", [&path], Self::row).optional().map_err(|e| e.to_string())?;
            let previous = match &existing {
                None => "new",
                Some(doc) if doc.temporary => "temporary",
                Some(_) => "library",
            };
            let id = existing.as_ref().map(|doc| doc.id.clone()).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            tx.execute("INSERT INTO documents(id,path,name,kind,size,modified_at,added_at,temporary) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
                        ON CONFLICT(path) DO UPDATE SET name=excluded.name,size=excluded.size,modified_at=excluded.modified_at,
                        temporary=documents.temporary AND excluded.temporary",
                        params![id,path,name,kind,size,modified_at,now(),temporary]).map_err(|e| e.to_string())?;
            if let Some(text) = text {
                let text = truncate_text(&text);
                tx.execute("INSERT INTO document_text(id,text) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET text=excluded.text", params![id,text]).map_err(|e| e.to_string())?;
            } else if existing.as_ref().is_some_and(|doc| doc.size != size || doc.modified_at != modified_at) {
                tx.execute("DELETE FROM document_text WHERE id=?1", [&id]).map_err(|e| e.to_string())?;
            }
            refresh_search(&tx, &id)?;
            imported.push(Imported { doc: Self::find(&tx, &id)?, previous });
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(imported)
    }

    pub fn update(&mut self, id: &str, patch: DocumentPatch) -> Result<Document> {
        let mut doc = self.get(id)?;
        if let Some(value) = patch.progress { if !value.is_finite() || !(0.0..=1.0).contains(&value) { return Err("阅读进度必须在 0 到 1 之间".into()); } doc.progress = value; }
        if let Some(value) = patch.page_count { if value == 0 || value > 100_000 { return Err("页数无效".into()); } doc.page_count = value; }
        if let Some(value) = patch.page { if value == 0 || value > doc.page_count { return Err("页码超出范围".into()); } doc.page = value; }
        doc.page = doc.page.min(doc.page_count);
        if let Some(value) = patch.tags {
            if value.len() > 32 { return Err("最多添加 32 个标签".into()); }
            doc.tags.clear();
            for tag in value {
                let tag = tag.trim();
                if tag.chars().count() > 64 { return Err("标签过长".into()); }
                if !tag.is_empty() && !doc.tags.iter().any(|t| t == tag) { doc.tags.push(tag.to_owned()); }
            }
        }
        if let Some(value) = patch.starred { doc.starred = value; }
        if let Some(value) = patch.last_opened_at { doc.last_opened_at = value.min(now() + 60_000); }
        let tx = self.connection.transaction().map_err(|e| e.to_string())?;
        let opened = (doc.last_opened_at > 0).then_some(doc.last_opened_at);
        tx.execute("UPDATE documents SET progress=?2,page=?3,page_count=?4,tags=?5,starred=?6,last_opened_at=?7 WHERE id=?1", params![id,doc.progress,doc.page,doc.page_count,serde_json::to_string(&doc.tags).unwrap(),doc.starred,opened]).map_err(|e| e.to_string())?;
        refresh_search(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(doc)
    }

    /// 改文件名：磁盘上的文件跟着改，扩展名不变，文档还是原来那一份（书签、对话、分组都不受影响）。
    pub fn rename(&mut self, id: &str, name: &str) -> Result<Document> {
        let doc = self.get(id)?;
        let old = std::path::PathBuf::from(&doc.path);
        let extension = old.extension().and_then(|s| s.to_str()).ok_or("文件名无效")?.to_owned();
        let mut stem = crate::files::clean_stem(name)?;
        // 读者把扩展名也打上了：去掉，免得变成 x.md.md。
        let cut = stem.len().saturating_sub(extension.len() + 1);
        if cut > 0 && stem.is_char_boundary(cut) && stem[cut..].eq_ignore_ascii_case(&format!(".{extension}")) { stem = crate::files::clean_stem(&stem[..cut])?; }
        let file = format!("{stem}.{extension}");
        if file == doc.name { return Ok(doc); }
        let new = old.parent().ok_or("文档目录无效")?.join(&file);
        // Windows 不分大小写：只改大小写时「新名字已存在」指的就是它自己。
        let itself = cfg!(windows) && file.to_lowercase() == old.file_name().unwrap().to_string_lossy().to_lowercase();
        if new.exists() && !itself { return Err("这个文件夹里已经有叫这个名字的文件".into()); }
        if !old.is_file() { return Err("文件已不在原来的位置".into()); }
        fs::rename(&old,&new).map_err(|e| format!("无法改名：{e}"))?;
        let path = new.to_string_lossy().into_owned();
        let saved = self.connection.transaction().map_err(|e| e.to_string()).and_then(|tx| {
            tx.execute("UPDATE documents SET path=?2,name=?3 WHERE id=?1", params![id,path,file]).map_err(|e| e.to_string())?;
            refresh_search(&tx, id)?;
            tx.commit().map_err(|e| e.to_string())
        });
        if let Err(error) = saved { let _ = fs::rename(&new,&old); return Err(error); }
        self.get(id)
    }

    pub fn remove(&mut self, id: &str) -> Result<()> {
        self.delete(id, false)
    }

    pub fn purge_temporary(&mut self, id: &str) -> Result<()> {
        self.delete(id, true)
    }

    fn delete(&mut self, id: &str, temporary: bool) -> Result<()> {
        let tx = self.connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| e.to_string())?;
        let doc = Self::find(&tx, id)?;
        if doc.temporary != temporary { return Err("删除失败".into()); }
        if temporary {
            tx.execute(
                "DELETE FROM settings WHERE key IN (
                    'bookmarks.v1.'||?1, 'cover.v1.'||?1, 'ink.v1.'||?1, 'pdf.references.'||?1,
                    'pdf.aiscan.'||?1, 'md.references.'||?1, 'ai.conversations.v1.'||?1, 'learn.map.v1.'||?1
                 ) OR (substr(key,1,length(?2))=?2 AND length(key)>length(?2)
                       AND substr(key,length(?2)+1) NOT GLOB '*[^0-9]*')",
                params![id, format!("pdf.aiscan.{id}.")]
            ).map_err(|e| e.to_string())?;
        }
        let path = Path::new(&doc.path);
        if crate::files::in_inbox(&self.inbox, path) {
            // 另存的总结可能和原书同目录，仍被引用时只删当前文件。
            let prefix = format!("{}{}", path.parent().unwrap().display(), std::path::MAIN_SEPARATOR);
            let shared = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM documents WHERE id<>?1 AND instr(path,?2)=1)",
                params![id, prefix], |row| row.get(0)
            ).map_err(|e| e.to_string())?;
            crate::files::remove_inbox_file(&self.inbox, path, shared)?;
        }
        tx.execute("DELETE FROM document_search WHERE id=?1", [id]).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM documents WHERE id=?1", [id]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn index(&mut self, id: &str, text: &str) -> Result<()> {
        self.get(id)?;
        if text.len() > MAX_TEXT_BYTES { return Err("文本索引超过 10 MiB 限制".into()); }
        let tx = self.connection.transaction().map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO document_text(id,text) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET text=excluded.text", params![id,text]).map_err(|e| e.to_string())?;
        refresh_search(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        validate_key(key)?;
        self.connection.query_row("SELECT value FROM settings WHERE key=?1", [key], |row| row.get(0)).optional().map_err(|e| e.to_string())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        validate_key(key)?;
        if value.len() > 1024 * 1024 { return Err("设置内容过长".into()); }
        self.connection.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![key,value]).map_err(|e| e.to_string())?;
        Ok(())
    }
}

fn validate_key(key: &str) -> Result<()> {
    if key.is_empty() || key.len() > 100 || !key.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c)) { return Err("设置名称无效".into()); }
    Ok(())
}

fn truncate_text(text: &str) -> &str {
    let mut end = text.len().min(MAX_TEXT_BYTES);
    while !text.is_char_boundary(end) { end -= 1; }
    &text[..end]
}

fn refresh_search(connection: &Connection, id: &str) -> Result<()> {
    connection.execute("DELETE FROM document_search WHERE id=?1", [id]).map_err(|e| e.to_string())?;
    connection.execute("INSERT INTO document_search(id,name,tags,text) SELECT d.id,d.name,d.tags,COALESCE(t.text,'') FROM documents d LEFT JOIN document_text t ON t.id=d.id WHERE d.id=?1", [id]).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("phydog-db-{}",uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn file(root: &Path, relative: &str, content: &str) -> String {
        let path = root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        path.to_str().unwrap().to_owned()
    }

    #[test]
    fn old_schema_and_old_column_writes_survive_reopen() {
        let root = fixture();
        let path = root.join("library.db");
        let old = Connection::open(&path).unwrap();
        old.execute_batch("CREATE TABLE documents (
            id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL,
            size INTEGER NOT NULL, modified_at INTEGER NOT NULL, added_at INTEGER NOT NULL,
            last_opened_at INTEGER, progress REAL NOT NULL DEFAULT 0, page INTEGER NOT NULL DEFAULT 1,
            page_count INTEGER NOT NULL DEFAULT 1, tags TEXT NOT NULL DEFAULT '[]', starred INTEGER NOT NULL DEFAULT 0);
            INSERT INTO documents VALUES('old','old.md','old.md','markdown',12,13,14,15,0.5,2,4,'[\"旧书\"]',1);
            PRAGMA user_version=1;").unwrap();
        drop(old);
        let mut db = Library::open(&path, &root).unwrap();
        let old = db.get("old").unwrap();
        assert!(!old.temporary && old.starred);
        assert_eq!((old.page, old.page_count, old.progress, old.tags), (2,4,0.5,vec!["旧书".to_string()]));
        db.set_temporary(vec!["old".into()], true).unwrap();
        db.connection.execute_batch("PRAGMA user_version=1;
            INSERT INTO documents(id,path,name,kind,size,modified_at,added_at) VALUES('new','new.md','new.md','markdown',1,2,3);
            UPDATE documents SET page=3 WHERE id='old';").unwrap();
        drop(db);
        let db = Library::open(&path, &root).unwrap();
        assert_eq!(db.list(None).unwrap()[0].id, "new");
        assert_eq!(db.list_temporary().unwrap()[0].page, 3);
        let mut legacy = serde_json::to_value(db.get("old").unwrap()).unwrap();
        legacy.as_object_mut().unwrap().remove("temporary");
        assert!(!serde_json::from_value::<Document>(legacy).unwrap().temporary);
        assert!(serde_json::from_str::<DocumentPatch>(r#"{"temporary":true}"#).is_err());
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn import_preserves_identity_and_first_previous_and_refreshes_content() {
        let root = fixture();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        let a = file(&root, "a.md", "原来正文");
        let b = file(&root, "b.md", "原来正文");
        let pdf = file(&root, "book.pdf", "%PDF-1");
        let permanent = db.import(vec![a.clone()]).unwrap().remove(0);
        let batch = db.import_documents(vec![b.clone(),a.clone(),b.clone(),pdf.clone()], true, None).unwrap();
        assert_eq!(batch.iter().map(|i| i.previous).collect::<Vec<_>>(), ["new","library","new"]);
        assert_eq!(batch[1].doc.id, permanent.id);
        assert!(!batch[1].doc.temporary && batch[0].doc.temporary);
        let id = &batch[0].doc.id;
        assert_ne!(id, &permanent.id);
        assert_eq!(serde_json::to_value(&batch[0]).unwrap()["id"], *id);
        db.update(id, DocumentPatch { progress: Some(0.4), ..Default::default() }).unwrap();
        db.index(&batch[2].doc.id, "旧索引").unwrap();
        fs::write(&b, "重新导入新正文").unwrap();
        fs::write(&pdf, "%PDF-new").unwrap();
        let bad = file(&root, "bad.pdf", "invalid");
        assert!(db.import_documents(vec![b.clone(), a, bad], false, None).is_err());
        assert!(db.get(id).unwrap().temporary);
        assert_eq!(db.get(id).unwrap().size, batch[0].doc.size);
        let changed = db.import_documents(vec![b.clone(), b, pdf], false, None).unwrap();
        assert_eq!(changed.len(), 2);
        assert_eq!(changed[0].previous, "temporary");
        assert_eq!(&changed[0].doc.id, id);
        assert_eq!(changed[0].doc.progress, 0.4);
        assert!(!changed[0].doc.temporary);
        assert_eq!(db.list(Some("新正文")).unwrap()[0].id, *id);
        assert_eq!(db.list(Some("原来正文")).unwrap().len(), 1);
        assert!(db.list(Some("旧索引")).unwrap().is_empty());
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn temporary_filter_precedes_limits_and_promotion_only_changes_flag() {
        let root = fixture();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        db.connection.execute_batch("WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<1002)
            INSERT INTO documents(id,path,name,kind,size,modified_at,added_at,temporary,tags)
            SELECT n,n,'名字.md','markdown',15,10,n,n>1,'[\"标签\"]' FROM seq;
            INSERT INTO document_text SELECT id,'全文检索' FROM documents;
            INSERT INTO document_search SELECT id,name,tags,'全文检索' FROM documents;
            UPDATE documents SET last_opened_at=2000 WHERE id='2';").unwrap();
        for query in [None, Some("名"), Some("标签"), Some("全文"), Some("全文检索")] {
            let docs = db.list(query).unwrap();
            assert_eq!(docs.len(), 1);
            assert_eq!(docs[0].id, "1");
        }
        let temp = db.list_temporary().unwrap();
        assert_eq!(temp.len(), 1001);
        assert_eq!(temp[0].id, "2");
        assert!(db.set_temporary(vec!["2".into(), "missing".into()], false).is_err());
        assert!(db.get("2").unwrap().temporary);
        let mut expected = temp[0].clone();
        expected.temporary = false;
        let promoted = db.set_temporary(vec!["2".into()], false).unwrap();
        assert_eq!(serde_json::to_value(&promoted[0]).unwrap(), serde_json::to_value(expected).unwrap());
        assert_eq!(db.list(Some("全文检索")).unwrap().len(), 2);
        assert!(db.purge_temporary("2").is_err());
        assert!(db.get("2").is_ok());
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn purge_removes_only_dedicated_keys_text_and_index() {
        let root = fixture();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        let source = file(&root, "browser-inbox-old/source.md", "原文");
        assert!(db.import_documents(vec![source.clone()], false, Some("外送")).is_err());
        let id = db.import_documents(vec![source.clone()], true, None).unwrap().remove(0).doc.id;
        let mut removed = ["bookmarks.v1.", "cover.v1.", "ink.v1.", "pdf.references.", "pdf.aiscan.",
            "md.references.", "ai.conversations.v1.", "learn.map.v1."].map(|k| format!("{k}{id}")).to_vec();
        removed.push(format!("pdf.aiscan.{id}.299"));
        let kept = [format!("pdf.aiscan.{id}.2x"), format!("pdf.aiscan.{id}0.2"), format!("ink.v1.{id}2"),
            "cover.v1.index".into(), "library.groups.v1".into()];
        for key in removed.iter().chain(&kept) { db.set_setting(key, "saved").unwrap(); }
        assert!(db.remove(&id).is_err());
        db.purge_temporary(&id).unwrap();
        for key in removed { assert!(db.get_setting(&key).unwrap().is_none()); }
        for key in kept { assert_eq!(db.get_setting(&key).unwrap().as_deref(), Some("saved")); }
        for table in ["documents", "document_text", "document_search"] {
            assert_eq!(db.connection.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get::<_,i64>(0)).unwrap(), 0);
        }
        assert_eq!(fs::read_to_string(&source).unwrap(), "原文");
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn inbox_root_and_sibling_documents_survive_removal() {
        let root = fixture();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        let direct = file(&root, "browser-inbox/first.md", "first");
        let book = file(&root, "browser-inbox/shared/book.md", "book");
        let summary = file(&root, "browser-inbox/shared/summary.md", "summary");
        let docs = db.import(vec![direct.clone(), book.clone(), summary.clone()]).unwrap();
        db.remove(&docs[0].id).unwrap();
        assert!(!Path::new(&direct).exists() && Path::new(&book).exists());
        db.set_temporary(vec![docs[1].id.clone()], true).unwrap();
        db.purge_temporary(&docs[1].id).unwrap();
        assert!(!Path::new(&book).exists());
        assert_eq!(fs::read_to_string(summary).unwrap(), "summary");
        assert_eq!(db.list(None).unwrap()[0].id, docs[2].id);
        db.remove(&docs[2].id).unwrap();
        assert!(!root.join("browser-inbox/shared").exists());
        assert!(root.join("browser-inbox").is_dir());
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn inbox_deletion_is_retryable_and_promotion_keeps_the_file() {
        let root = fixture();
        let local = root.join("local");
        let mut db = Library::open(&root.join("library.db"), &local).unwrap();
        let a = file(&local, "browser-inbox/a/raw.pdf", "%PDF-A");
        let b = file(&local, "browser-inbox/b/raw.pdf", "%PDF-B");
        file(&local, "browser-inbox/a/asset.png", "x");
        let outside = file(&local, "outside.pdf", "%PDF-X");
        let escape = local.join("browser-inbox/../outside.pdf").to_string_lossy().into_owned();
        assert!(db.import_documents(vec![escape], false, Some("外送")).is_err());
        let item = db.import_documents(vec![a], false, Some("外送.pdf")).unwrap().remove(0);
        assert!(item.doc.temporary);
        assert_eq!(item.doc.name, "外送.pdf");
        let id = item.doc.id;
        db.connection.execute_batch("CREATE TRIGGER interrupt BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'interrupt'); END;").unwrap();
        assert!(db.purge_temporary(&id).is_err());
        assert!(!local.join("browser-inbox/a").exists());
        assert!(db.get(&id).unwrap().temporary);
        db.connection.execute_batch("DROP TRIGGER interrupt;").unwrap();
        db.purge_temporary(&id).unwrap();
        assert!(db.get(&id).is_err());
        let id = db.import_documents(vec![b.clone()], false, Some("保留.pdf")).unwrap().remove(0).doc.id;
        db.set_temporary(vec![id.clone()], false).unwrap();
        assert!(!db.import_documents(vec![b.clone()], false, Some("保留.pdf")).unwrap()[0].doc.temporary);
        assert!(db.purge_temporary(&id).is_err());
        assert!(Path::new(&b).is_file());
        db.remove(&id).unwrap();
        assert!(!local.join("browser-inbox/b").exists());
        assert!(local.join("browser-inbox").is_dir() && Path::new(&outside).is_file());
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn persistence_dedup_and_chinese_search() {
        let root = fixture();
        let source = root.join("学术笔记.md");
        fs::write(&source,"# 阅读管理\n量子物理与现代文档工具").unwrap();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        let imported = db.import(vec![source.to_string_lossy().into_owned()]).unwrap();
        let id = imported[0].id.clone();
        assert_eq!(db.import(vec![source.to_string_lossy().into_owned()]).unwrap()[0].id,id);
        assert_eq!(db.list(Some("量子物理")).unwrap().len(),1);
        assert_eq!(db.list(Some("量子")).unwrap().len(),1);
        assert!(db.list(Some("不存在")).unwrap().is_empty());
        assert!(db.list(Some("\" OR *")).unwrap().is_empty());
        db.update(&id,DocumentPatch{tags:Some(vec!["科学".into()," 科学 ".into()]),starred:Some(true),progress:Some(0.5),..Default::default()}).unwrap();
        assert_eq!(db.list(Some("科学")).unwrap().len(),1);
        assert!(db.update(&id,DocumentPatch{progress:Some(1.5),..Default::default()}).is_err());
        db.set_setting("appearance.theme","dark").unwrap();
        drop(db);
        let mut reopened = Library::open(&root.join("library.db"), &root).unwrap();
        assert_eq!(reopened.get(&id).unwrap().tags,vec!["科学"]);
        assert_eq!(reopened.get(&id).unwrap().progress,0.5);
        assert_eq!(reopened.get_setting("appearance.theme").unwrap().as_deref(),Some("dark"));
        reopened.remove(&id).unwrap();
        assert!(source.exists());
        assert!(reopened.list(Some("量子")).unwrap().is_empty());
        drop(reopened);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn html_keeps_its_format_and_only_indexes_reader_text() {
        let root = fixture();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        let html = file(&root, "讲义.HTML", "<script>hiddenScript</script><p>段落正文</p>");
        let htm = file(&root, "附录.htm", "<h1>附录</h1>");
        let docs = db.import(vec![html, htm]).unwrap();
        assert!(docs.iter().all(|doc| doc.kind == "html"));
        db.index(&docs[0].id, "段落正文").unwrap();
        assert!(db.list(Some("hiddenScript")).unwrap().is_empty());
        assert_eq!(db.list(Some("段落正文")).unwrap().len(), 1);
        let renamed = db.rename(&docs[0].id, "重命名").unwrap();
        assert_eq!(renamed.name, "重命名.HTML");
        assert_eq!(renamed.id, docs[0].id);
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn invalid_batch_does_not_partially_import() {
        let root = fixture();
        let md = root.join("valid.md"); let bad = root.join("invalid.pdf");
        fs::write(&md,"hello").unwrap(); fs::write(&bad,"not a PDF").unwrap();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        assert!(db.import(vec![md.to_string_lossy().into_owned(),bad.to_string_lossy().into_owned()]).is_err());
        assert!(db.list(None).unwrap().is_empty());
        assert!(serde_json::from_str::<DocumentPatch>(r#"{"path":"arbitrary"}"#).is_err());
        drop(db); fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn rename_moves_the_file_and_keeps_the_document() {
        let root = fixture();
        let md = root.join("旧名.md"); fs::write(&md,"hello").unwrap(); fs::write(root.join("占用.md"),"x").unwrap();
        let mut db = Library::open(&root.join("library.db"), &root).unwrap();
        let doc = db.import(vec![md.to_string_lossy().into_owned()]).unwrap().remove(0);
        let renamed = db.rename(&doc.id,"新名: 第一章.md").unwrap();
        assert_eq!((renamed.id.as_str(),renamed.name.as_str()),(doc.id.as_str(),"新名 第一章.md"));
        assert!(!md.exists() && Path::new(&renamed.path).is_file());
        assert_eq!(db.list(Some("第一章")).unwrap().len(),1);
        // 重名、空名字都不动文件。
        assert!(db.rename(&doc.id,"占用").is_err() && db.rename(&doc.id," . ").is_err());
        assert_eq!(db.get(&doc.id).unwrap().name,"新名 第一章.md");
        drop(db); fs::remove_dir_all(root).unwrap();
    }
}

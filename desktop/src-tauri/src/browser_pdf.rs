use crate::db::{Library, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashSet, VecDeque},
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, SystemTime},
};
use uuid::Uuid;

const TIMEOUT: Duration = Duration::from_secs(30);
const RETENTION: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    v: u8,
    id: String,
    name: String,
}

#[derive(Serialize)]
pub struct ExternalPdf {
    id: String,
    path: PathBuf,
    name: String,
}

struct Pending {
    id: String,
    queued: Instant,
    delivered: bool,
}

#[derive(Default)]
pub struct Inbox {
    queue: Mutex<Queue>,
}

#[derive(Default)]
struct Queue {
    pending: VecDeque<Pending>,
    accepted: Vec<Instant>,
}

impl Queue {
    fn admit(&mut self, now: Instant) -> bool {
        self.accepted.retain(|&at| now.duration_since(at) < Duration::from_secs(60));
        if self.accepted.len() >= 60 { return false; }
        self.accepted.push(now);
        true
    }
}

fn valid_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id)
}

impl Inbox {
    pub fn enqueue(&self, args: &[String]) -> bool {
        self.enqueue_from(args, None)
    }

    pub fn enqueue_from(&self, args: &[String], root: Option<&Path>) -> bool {
        let [_, flag, id] = args else { return false };
        if flag != "--browser-pdf" || !valid_id(id) {
            return false;
        }
        let Ok(mut queue) = self.queue.lock() else { return false };
        let now = Instant::now();
        queue.pending.retain(|item| now.duration_since(item.queued) < TIMEOUT);
        if queue.pending.iter().any(|item| item.id == *id) {
            return false;
        }
        let item = Pending { id: id.clone(), queued: now, delivered: false };
        if !queue.admit(now) {
            drop(queue);
            if let Some(root) = root {
                let _ = item.reply(root, || false);
            }
            return false;
        }
        queue.pending.push_back(item);
        true
    }

    // 页面重载后仍可取回队首，直到回执或超时。坏件不挡住后面的请求。
    pub fn next(&self, root: &Path) -> Result<Option<ExternalPdf>> {
        let mut queue = self.queue.lock().map_err(|e| e.to_string())?;
        while let Some(item) = queue.pending.front_mut() {
            if let Some(pdf) = item.read(root) {
                item.delivered = true;
                return Ok(Some(pdf));
            }
            queue.pending.pop_front();
        }
        Ok(None)
    }

    pub fn finish(&self, root: &Path, id: &str, ready: bool, focus: impl FnOnce() -> bool) -> Result<()> {
        // 只允许完成已交给阅读器的队首。窗口操作期间不持锁。
        let mut queue = self.queue.lock().map_err(|e| e.to_string())?;
        if !queue.pending.front().is_some_and(|item| item.delivered && item.id == id) {
            return Err(io::ErrorKind::InvalidInput.to_string());
        }
        let item = queue.pending.pop_front().unwrap();
        drop(queue);
        let ok = item.reply(root, || ready && focus())?;
        if ready && !ok { return Err("打开失败".into()); }
        Ok(())
    }
}

impl Pending {
    fn reply(&self, root: &Path, outcome: impl FnOnce() -> bool) -> Result<bool> {
        let pdf = self.read(root).ok_or_else(|| io::ErrorKind::InvalidData.to_string())?;
        let ok = outcome();
        let dir = pdf.path.parent().unwrap();
        let tmp = dir.join("result.tmp");
        let bytes = serde_json::to_vec(&serde_json::json!({ "id": self.id, "ok": ok })).unwrap();
        fs::File::create_new(&tmp).and_then(|mut file| file.write_all(&bytes))
            .and_then(|_| fs::rename(tmp, dir.join("result.json")))
            .map_err(|e| e.to_string())?;
        Ok(ok)
    }
}

// symlink_metadata 不跟随链接，Windows 还要排除目录联接等重解析点。
fn plain(path: &Path) -> Option<fs::Metadata> {
    let meta = path.symlink_metadata().ok()?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return None;
        }
    }
    Some(meta)
}

impl Pending {
    fn read(&self, root: &Path) -> Option<ExternalPdf> {
        let dir = root.join(&self.id);
        if self.queued.elapsed() >= TIMEOUT || !plain(root)?.is_dir() || !plain(&dir)?.is_dir()
            || dir.join("result.json").try_exists().ok()? {
            return None;
        }
        // 协议没有时间戳。宿主发布 request.json 后开始等 30 秒，冷启动也计入。
        let request = dir.join("request.json");
        let meta = plain(&request)?;
        if !meta.is_file() || meta.modified().ok()?.elapsed().ok()? >= TIMEOUT {
            return None;
        }
        let bytes = crate::files::read_bounded(&request, 4096).ok()?;
        let request: Request = serde_json::from_slice(&bytes).ok()?;
        if request.v != 1 || request.id != self.id || request.name.trim().is_empty() {
            return None;
        }
        let path = dir.join("body.pdf");
        let meta = plain(&path)?;
        if !meta.is_file() || meta.len() > 256 * 1024 * 1024 {
            return None;
        }
        let mut header = [0; 5];
        fs::File::open(&path).ok()?.read_exact(&mut header).ok()?;
        if &header != b"%PDF-" {
            return None;
        }
        Some(ExternalPdf { id: request.id, path, name: request.name })
    }
}

// Library::import 存的是 canonicalize 后的路径，Windows 下可能带长路径前缀。
fn path_key(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let text = path.to_string_lossy();
        PathBuf::from(text.trim_start_matches(r"\\?\").to_lowercase())
    }
    #[cfg(not(windows))]
    path.to_owned()
}

fn referenced(root: &Path, library: &Library) -> rusqlite::Result<HashSet<PathBuf>> {
    let mut ids = HashSet::new();
    let mut statement = library.connection.prepare("SELECT path FROM documents")?;
    let paths = statement.query_map([], |row| row.get::<_, String>(0))?;
    for path in paths {
        let path = path_key(Path::new(&path?));
        if let Ok(relative) = path.strip_prefix(root) {
            if let Some(id) = relative.iter().next() {
                ids.insert(PathBuf::from(id));
            }
        }
    }
    Ok(ids)
}

pub fn cleanup(root: &Path, library: &Library, now: SystemTime) {
    if !plain(root).is_some_and(|meta| meta.is_dir()) {
        return;
    }
    let Ok(root) = root.canonicalize() else { return };
    let Ok(entries) = root.read_dir() else { return };
    let Ok(keep) = referenced(&path_key(&root), library) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        if !valid_id(&name.to_string_lossy()) || keep.contains(Path::new(&name)) {
            continue;
        }
        let Some(meta) = plain(&path) else { continue };
        if meta.is_dir() && meta.modified().is_ok_and(|t| now.duration_since(t).is_ok_and(|age| age > RETENTION)) {
            let _ = fs::remove_dir_all(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("kaizhi-inbox-{}", Uuid::new_v4()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }

        fn request(&self) -> String {
            let id = Uuid::new_v4().to_string();
            let dir = self.0.join(&id);
            fs::create_dir(&dir).unwrap();
            fs::write(dir.join("body.pdf"), b"%PDF-1.7").unwrap();
            let request = json!({"v":1, "id":id, "name":"讲义.pdf"});
            fs::write(dir.join("request.json"), request.to_string()).unwrap();
            id
        }

        fn result(&self, id: &str) -> Value {
            serde_json::from_slice(&fs::read(self.0.join(id).join("result.json")).unwrap()).unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    fn args(id: &str) -> [String; 3] {
        ["OpenIntelligence.exe".into(), "--browser-pdf".into(), id.into()]
    }

    #[test]
    fn admission_uses_a_rolling_minute() {
        let start = Instant::now();
        let mut queue = Queue::default();
        for second in 0..60 {
            assert!(queue.admit(start + Duration::from_secs(second)));
        }
        assert!(!queue.admit(start + Duration::from_millis(59_999)));
        assert!(queue.admit(start + Duration::from_secs(60)));
        assert!(!queue.admit(start + Duration::from_secs(60)));
        assert!(queue.admit(start + Duration::from_secs(61)));
    }

    #[test]
    fn completed_requests_still_count_and_overflow_replies_without_delivery() {
        let f = Fixture::new();
        let inbox = Inbox::default();
        for _ in 0..60 {
            let id = f.request();
            assert!(inbox.enqueue(&args(&id)));
            assert!(!inbox.enqueue_from(&args(&id), Some(&f.0)));
            assert_eq!(inbox.next(&f.0).unwrap().unwrap().id, id);
            inbox.finish(&f.0, &id, true, || true).unwrap();
        }
        let id = f.request();
        assert!(!inbox.enqueue_from(&args(&id), Some(&f.0)));
        assert_eq!(f.result(&id), json!({"id":id, "ok":false}));
        assert!(inbox.next(&f.0).unwrap().is_none());
    }

    #[test]
    fn cold_and_forwarded_requests_queue_before_window_and_survive_reload() {
        let f = Fixture::new();
        let inbox = Inbox::default();
        let first = f.request();
        let second = f.request();
        assert!(inbox.enqueue(&args(&first)));
        let mut forwarded = args(&first);
        forwarded[0] = "portable/OpenIntelligence.exe".into();
        assert!(!inbox.enqueue(&forwarded));
        assert!(inbox.enqueue(&args(&second)));
        assert!(inbox.finish(&f.0, &first, true, || panic!()).is_err());
        for _ in 0..2 {
            let pdf = inbox.next(&f.0).unwrap().unwrap();
            assert_eq!(serde_json::to_value(pdf).unwrap(),
                json!({"id":first,"path":f.0.join(&first).join("body.pdf"),"name":"讲义.pdf"}));
        }
        assert!(inbox.finish(&f.0, &second, true, || panic!()).is_err());
        inbox.finish(&f.0, &first, true, || {
            assert!(!f.0.join(&first).join("result.json").exists());
            true
        }).unwrap();
        assert_eq!(f.result(&first), json!({"id":first,"ok":true}));
        assert!(f.0.join(&first).join("body.pdf").is_file());
        assert_eq!(inbox.next(&f.0).unwrap().unwrap().id, second);
        inbox.finish(&f.0, &second, false, || panic!()).unwrap();
        assert_eq!(f.result(&second), json!({"id":second,"ok":false}));
        inbox.enqueue(&args(&first));
        assert!(inbox.next(&f.0).unwrap().is_none());
    }

    #[test]
    fn concurrent_launches_deliver_once_and_focus_failure_reports_failure() {
        let f = Fixture::new();
        let inbox = Inbox::default();
        let id = f.request();
        std::thread::scope(|scope| {
            let calls: Vec<_> = (0..8).map(|_| scope.spawn(|| inbox.enqueue(&args(&id)))).collect();
            assert_eq!(calls.into_iter().filter_map(|call| call.join().unwrap().then_some(())).count(), 1);
        });
        assert_eq!(inbox.next(&f.0).unwrap().unwrap().id, id);
        assert!(inbox.finish(&f.0, &id, true, || false).is_err());
        assert_eq!(f.result(&id), json!({"id":id,"ok":false}));
        assert!(inbox.finish(&f.0, &id, true, || panic!()).is_err());
        assert!(inbox.next(&f.0).unwrap().is_none());
    }

    #[test]
    fn rejects_path_arguments_bad_requests_and_invalid_bodies_without_blocking_queue() {
        let f = Fixture::new();
        let inbox = Inbox::default();
        let good = f.request();
        assert!(!inbox.enqueue(&args(&good)[..1]));
        assert!(!inbox.enqueue(&args("../other")));
        assert!(!inbox.enqueue(&args(&format!(r"{}\..\{}", good, good))));
        assert!(!inbox.enqueue(&args(f.0.join(&good).to_str().unwrap())));
        let mut extra = args(&good).to_vec();
        extra.push("body.pdf".into());
        assert!(!inbox.enqueue(&extra));
        for (version, mismatch) in [(2, false), (1, true)] {
            let id = f.request();
            let request = json!({"v":version, "id":if mismatch { &good } else { &id }, "name":"讲义.pdf"});
            fs::write(f.0.join(&id).join("request.json"), request.to_string()).unwrap();
            inbox.enqueue(&args(&id));
        }
        let bad = f.request();
        fs::write(f.0.join(&bad).join("body.pdf"), b"<html>").unwrap();
        inbox.enqueue(&args(&bad));
        let huge = f.request();
        fs::OpenOptions::new().write(true).open(f.0.join(&huge).join("body.pdf")).unwrap()
            .set_len(256 * 1024 * 1024 + 1).unwrap();
        inbox.enqueue(&args(&huge));
        inbox.enqueue(&args(&good));
        assert_eq!(inbox.next(&f.0).unwrap().unwrap().id, good);
        assert!(inbox.finish(&f.0, "../other", true, || panic!()).is_err());
    }

    #[test]
    fn expired_requests_neither_open_nor_report_success() {
        let f = Fixture::new();
        let inbox = Inbox::default();
        let stale = f.request();
        let live = f.request();
        let expire = |id: &str| {
            fs::OpenOptions::new().write(true).open(f.0.join(id).join("request.json")).unwrap()
                .set_modified(SystemTime::now() - TIMEOUT - Duration::from_secs(1)).unwrap();
        };
        expire(&stale);
        inbox.enqueue(&args(&stale));
        inbox.enqueue(&args(&live));
        assert_eq!(inbox.next(&f.0).unwrap().unwrap().id, live);
        expire(&live);
        assert!(inbox.finish(&f.0, &live, true, || panic!()).is_err());
        assert!(!f.0.join(&live).join("result.json").exists());
        assert!(inbox.next(&f.0).unwrap().is_none());
    }

    #[test]
    fn cleanup_keeps_library_paths_even_after_rename_and_only_removes_old_uuid_directories() {
        let f = Fixture::new();
        let mut library = Library::open(&f.0.join("library.sqlite3"), &f.0).unwrap();
        let saved = f.0.join(f.request());
        let doc = library.import(vec![saved.join("body.pdf").to_string_lossy().into_owned()]).unwrap().remove(0);
        library.rename(&doc.id, "保留").unwrap();
        let orphan = f.0.join(f.request());
        let partial = f.0.join(Uuid::new_v4().to_string());
        fs::create_dir(&partial).unwrap();
        fs::write(partial.join("body.part"), b"%P").unwrap();
        let other = f.0.join("other");
        fs::create_dir(&other).unwrap();
        cleanup(&f.0, &library, SystemTime::now());
        assert!(orphan.exists() && partial.exists());
        let later = SystemTime::now() + RETENTION + Duration::from_secs(1);
        cleanup(&f.0, &library, later);
        assert!(!orphan.exists() && !partial.exists());
        assert!(other.is_dir());
        assert!(saved.join("保留.pdf").is_file());
        library.remove(&doc.id).unwrap();
        cleanup(&f.0, &library, later);
        assert!(!saved.exists());
    }
}

import { documentExtensions, documentKind } from '../library/document-display.ts';
import { htmlArticle, decodeHtml } from '../document/html.ts';
import type { Doc, Imported, ImportMode, Library } from './types';
import type { ExternalPdf } from './browserPdf';
type RecordData = { doc: Doc; data: Uint8Array; text: string };
const MAX_BYTES = 256 * 1024 * 1024;
let connection: Promise<IDBDatabase> | null = null;
function db() {
  return connection ||= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('phydog-browser-prototype', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('documents', { keyPath: 'doc.id' }); request.result.createObjectStore('settings'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('无法打开本地文档库。'));
  });
}
async function request<T>(store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(store, mode);
    const op = action(tx.objectStore(store));
    let result: T;
    op.onsuccess = () => { result = op.result; };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error('本地存储失败。'));
    op.onerror = () => reject(op.error);
  });
}
async function get(id: string) {
  return current((await db()).transaction('documents').objectStore('documents'), id);
}
function result<T>(op: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}
// 读、改、写共用一个事务。回调中只等待该事务的 IDB 请求。
async function writeDocuments<T>(action: (store: IDBObjectStore) => Promise<T>, stores = ['documents']): Promise<T> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(stores, 'readwrite');
    tx.onabort = () => reject(tx.error);
    action(tx.objectStore('documents')).then(value => {
      tx.oncomplete = () => resolve(value);
    }, error => {
      tx.abort();
      reject(error);
    });
  });
}
async function current(store: IDBObjectStore, id: string): Promise<RecordData> {
  const record = await result(store.get(id));
  if (!record) throw new Error('文档已从库中移除。');
  return record;
}
function change(id: string, apply: (record: RecordData) => void) {
  return writeDocuments(async store => {
    const record = await current(store, id);
    apply(record);
    store.put(record);
    return record.doc;
  });
}

export function mergeImports(records: RecordData[], incoming: RecordData[], mode: ImportMode) {
  const changes: RecordData[] = [], docs: Imported[] = [];
  const seen = new Set<string>();
  for (const item of incoming) {
    const { path, size, modifiedAt } = item.doc;
    const duplicate = records.find(r => r.doc.path === path && r.doc.size === size && r.doc.modifiedAt === modifiedAt);
    const record = duplicate || item;
    if (seen.has(record.doc.id)) continue;
    seen.add(record.doc.id);
    const previous = !duplicate ? 'new' : duplicate.doc.temporary ? 'temporary' : 'library';
    const temporary = mode === 'temporary' && previous !== 'library';
    if (!duplicate) records.push(item);
    if (!duplicate || !!record.doc.temporary !== temporary) {
      record.doc.temporary = temporary;
      changes.push(record);
    }
    docs.push({ ...record.doc, previous });
  }
  return { changes, docs };
}

export async function importFiles(files: File[], mode: ImportMode = 'library', externalPath?: string): Promise<Imported[]> {
  const incoming: RecordData[] = [];
  if (files.length > 200) throw new Error('一次最多导入 200 份文档');
  let textBytes = 0;
  for (const file of files) {
    const kind = documentKind(file.name);
    if (!kind) throw new Error('只支持 PDF、Markdown 和 HTML 文档');
    if (file.size > MAX_BYTES) throw new Error('单个文档不能超过 256 MB。');
    if (kind !== 'pdf') {
      if (file.size > 16 * 1024 * 1024) throw new Error('文档超过原型的大小限制');
      textBytes += file.size;
      if (textBytes > 64 * 1024 * 1024) throw new Error('一次导入的 Markdown 和 HTML 总大小不能超过 64 MiB');
    }
    const data = new Uint8Array(await file.arrayBuffer());
    if (kind === 'pdf' && new TextDecoder().decode(data.subarray(0,5)) !== '%PDF-') throw new Error('文件不是有效的 PDF。');
    const doc: Doc = { id: crypto.randomUUID(), name: file.name, kind, path: externalPath ?? file.name, size: file.size, modifiedAt: file.lastModified, addedAt: Date.now(), lastOpenedAt: 0, progress: 0, page: 1, pageCount: 0, tags: [], starred: false };
    incoming.push({ doc, data, text: kind === 'html' ? htmlArticle(decodeHtml(data), false).text.slice(0, 2000000) : kind === 'markdown' ? new TextDecoder('utf-8', { fatal: true }).decode(data) : '' });
  }
  return writeDocuments(async store => {
    const { changes, docs } = mergeImports(await result(store.getAll()), incoming, mode);
    for (const record of changes) store.put(record);
    return docs;
  });
}

const queue: ExternalPdf[] = []
const bodies = new Map<string, File>()
const events = new EventTarget()
let pdfRegistered = false
export const browserPdfMock = {
  async status() { return pdfRegistered },
  async setEnabled(enabled: boolean) { pdfRegistered = enabled },
  async showFolder() {},
  results: [] as { id: string; ok: boolean }[],
  async enqueue(name: string, bytes?: BlobPart) {
    const id = crypto.randomUUID()
    const path = `browser-inbox/${id}/body.pdf`
    const body = bytes ?? await (await fetch('/samples/sample.pdf')).arrayBuffer()
    bodies.set(path, new File([body], name))
    queue.push({ id, path, name })
    events.dispatchEvent(new Event('browser-pdf-pending'))
    return id
  },
  async listen(pending: () => void) {
    events.addEventListener('browser-pdf-pending', pending)
    return () => events.removeEventListener('browser-pdf-pending', pending)
  },
  async next() { return queue[0] ?? null },
  async finish(id: string, ok: boolean) {
    if (queue[0]?.id !== id) throw new Error('打开失败')
    bodies.delete(queue.shift()!.path)
    this.results.push({ id, ok })
  },
  file(path: string) { return bodies.get(path) },
}

export function documentSetting(key: string, id: string) {
  const scan = 'pdf.aiscan.' + id;
  if (key.startsWith(scan + '.')) return /^\d+$/.test(key.slice(scan.length + 1));
  return ['bookmarks.v1.', 'cover.v1.', 'ink.v1.', 'pdf.references.', 'pdf.aiscan.', 'md.references.', 'ai.conversations.v1.', 'learn.map.v1.']
    .some(prefix => key === prefix + id);
}
let seed: Promise<void> | null = null;
async function seedSamples() {
  const seeded = await request('settings', 'readonly', s => s.get('samples-seeded'));
  if (seeded) return;
  const files: File[] = [];
  for (const [url, name] of [['/samples/welcome.md', '阅读工作台指南.md'], ['/samples/sample.pdf', 'PDF 阅读示例.pdf']]) {
    const response = await fetch(url);
    if (!response.ok) continue;
    files.push(new File([await response.arrayBuffer()], name, { lastModified: 0 }));
  }
  await importFiles(files);
  await request('settings', 'readwrite', s => s.put(true, 'samples-seeded'));
}
export const browserLibrary: Library = {
  async list(query = '') {
    await (seed ||= seedSamples());
    const records = await request<RecordData[]>('documents', 'readonly', s => s.getAll());
    const q = query.trim().toLocaleLowerCase();
    return records.filter(r => !r.doc.temporary && (!q || [r.doc.name,...r.doc.tags,r.text].join(' ').toLocaleLowerCase().includes(q))).map(r => r.doc).sort((a,b) => b.lastOpenedAt - a.lastOpenedAt || b.addedAt - a.addedAt);
  },
  async listTemporary() {
    const records = await request<RecordData[]>('documents', 'readonly', s => s.getAll());
    return records.filter(r => r.doc.temporary).map(r => r.doc)
      .sort((a,b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt));
  },
  setTemporary(ids, temporary) {
    return writeDocuments(async store => {
      const docs: Doc[] = [];
      for (const id of ids) {
        const record = await current(store, id);
        record.doc.temporary = temporary;
        store.put(record);
        docs.push(record.doc);
      }
      return docs;
    });
  },
  purgeTemporary(id) {
    return writeDocuments(async store => {
      if (!(await current(store, id)).doc.temporary) throw new Error('删除失败');
      const settings = store.transaction.objectStore('settings');
      for (const key of await result(settings.getAllKeys())) {
        if (typeof key === 'string' && documentSetting(key, id)) settings.delete(key);
      }
      store.delete(id);
    }, ['documents', 'settings']);
  },
  importDocuments(mode = 'library') {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input'); input.type = 'file'; input.accept = documentExtensions.map(ext => '.' + ext).join(','); input.multiple = true;
      input.addEventListener('cancel', () => resolve([]), { once: true });
      input.addEventListener('change', () => { importFiles(Array.from(input.files || []), mode).then(resolve,reject); }, { once: true });
      input.click();
    });
  },
  async read(id) { return (await get(id)).data.slice(); },
  update(id, patch) {
    return change(id, record => {
      for (const key of ['tags','starred','progress','page','pageCount','lastOpenedAt'] as const) if (patch[key] !== undefined) Object.assign(record.doc, { [key]: patch[key] });
    });
  },
  remove(id) {
    return writeDocuments(async store => {
      if ((await current(store, id)).doc.temporary) throw new Error('删除失败');
      store.delete(id);
    });
  },
  async readAsset() { throw new Error('浏览器预览不能读取文档旁的图片；桌面版本支持本地相对图片。'); },
  async index(id, text) { await change(id, record => { record.text = text.slice(0,2000000); }); },
  async getSetting(key) { return (await request<string | undefined>('settings', 'readonly', s => s.get(key))) ?? null; },
  async setSetting(key,value) { await request('settings', 'readwrite', s => s.put(value,key)); },
  // 浏览器预览没有文件夹：总结直接放进这里的文档库。
  async saveSummary(id, text, replace, name) {
    const source = (await get(id)).doc;
    if (replace) await request('documents', 'readwrite', s => s.delete(replace)).catch(() => {});
    const [{previous, ...doc}] = await importFiles([new File([text], `${name || `${source.name.replace(/\.[^.]+$/, '')} · 总结`}.md`, { type: 'text/markdown' })]);
    return doc;
  },
  async rename(id, name) {
    const stem = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim();
    if (!stem) throw new Error('名字不能为空');
    return change(id, record => {
      record.doc.name = stem + (record.doc.name.match(/\.[^.]+$/)?.[0] || '');
    });
  },
  async reveal() { throw new Error('浏览器预览里没有文件夹；桌面版本可以打开。'); },
};

import { documentExtensions, documentKind } from '../library/document-display.ts';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type { ExternalFile, Imported, ImportMode, Library } from './types';
import { browserLibrary, browserPdfMock, importFiles } from './browser';
export type { Doc, ExternalFile, Imported, ImportMode, Library } from './types';
export const isDesktop = '__TAURI_INTERNALS__' in window;
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try { return await invoke<T>(command, args); }
  catch (error) { throw error instanceof Error ? error : new Error(String(error)); }
}
function bytes(value: ArrayBuffer | number[] | Uint8Array) { return value instanceof Uint8Array ? value : new Uint8Array(value); }
function assetMime(path: string): string {
  const ext = path.split('.').at(-1)?.toLowerCase();
  return ({css:'text/css',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',avif:'image/avif',bmp:'image/bmp'} as Record<string,string>)[ext || ''] || 'application/octet-stream';
}
const nativeLibrary: Library = {
  list: (query = '') => call('list_documents', { query }),
  listTemporary: () => call('list_temporary_documents'),
  setTemporary: (ids, temporary) => call('set_documents_temporary', { ids, temporary }),
  purgeTemporary: id => call('purge_temporary_document', { id }),
  async importDocuments(mode = 'library') {
    const paths = await open({ multiple: true, title: '添加 PDF / Markdown / HTML 文档', filters: [{ name: '文档', extensions: documentExtensions }] });
    if (!paths) return [];
    return call('import_documents', { paths: Array.isArray(paths) ? paths : [paths], temporary: mode === 'temporary' });
  },
  async read(id) { return bytes(await call<ArrayBuffer>('read_document', { id })); },
  update: (id, patch) => call('update_document', { id, patch }),
  remove: id => call('remove_document', { id }),
  async readAsset(id, relativePath) { return { data: bytes(await call<ArrayBuffer>('read_asset', { id, relativePath })), mime: assetMime(relativePath) }; },
  index: (id, text) => call('index_document', { id, text }),
  getSetting: key => call('get_setting', { key }),
  setSetting: (key, value) => call('set_setting', { key, value }),
  saveSummary: (id, text, replace, name) => call('save_summary', { id, text, replace: replace || null, name: name || null }),
  rename: (id, name) => call('rename_document', { id, name }),
  reveal: id => call('reveal_document', { id }),
};
export const library = isDesktop ? nativeLibrary : browserLibrary;
export async function importExternal({ path, name }: ExternalFile): Promise<Imported> {
  if (!isDesktop && path.toLowerCase().endsWith('.pdf')) {
    const file = browserPdfMock.file(path)
    if (!file) throw new Error('打开失败')
    const [doc] = await importFiles([file], 'temporary', path)
    return doc
  }
  const [doc] = await call<Imported[]>('import_documents', { paths: [path], temporary: true, externalName: name });
  return doc;
}
export async function importDroppedDocuments(files: string[] | File[], mode: ImportMode = 'library'): Promise<Imported[]> {
  if (isDesktop) {
    const paths = [...new Set((files as string[]).filter(path => typeof path === 'string' && documentKind(path)))];
    if (!paths.length) throw new Error('请拖入 PDF、Markdown 或 HTML 文件。');
    return call('import_documents', { paths, temporary: mode === 'temporary' });
  }
  const documents = (files as File[]).filter(file => documentKind(file.name));
  if (!documents.length) throw new Error('请拖入 PDF、Markdown 或 HTML 文件。');
  return importFiles(documents, mode);
}
/** 页面进程守护（只在桌面版有）：页面崩溃后的自动恢复，以及 Graphite 开关。 */
export type RenderFailure = { at: number; kind: string; reason: string; exit_code: number; runtime: string; process: string; module: string; graphite: boolean; reloaded: boolean };
export const renderGuard = {
  recovered: async (): Promise<RenderFailure | null> => isDesktop ? call<RenderFailure | null>('render_recovered').catch(() => null) : null,
  status: async (): Promise<{ graphite: boolean; failures: RenderFailure[]; log: string } | null> => isDesktop ? call<{ graphite: boolean; failures: RenderFailure[]; log: string }>('render_status').catch(() => null) : null,
  setGraphite: (enabled: boolean) => call<void>('render_set_graphite', { enabled }),
};

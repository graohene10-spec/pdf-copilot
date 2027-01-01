import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { htmlArticle, decodeHtml } from './html.ts';
import { isDesktop, library } from '../sdk';
import { isTemporary } from '../library/temporary';
import { useSettings } from '../settings';
import { disk, openCache } from '../reader/ocr/cache.ts';
import { ocrLanguages } from '../reader/ocr/engine.ts';
import { documentPassword } from './passwords.mjs';
import { sharePageText } from '../reader/page-text.mjs';
import { referenceIdentity } from '../reader/reference-cache.ts';

// AI owns its source document for the duration of one RUNNING question.
// Switching/disposing the visible reader cannot destroy this document.
export async function openAiContext(descriptor, snapshot, signal) {
  signal.throwIfAborted();
  const bytes = await library.read(descriptor.id);
  signal.throwIfAborted();
  if (descriptor.kind === 'html') {
    const { text, headings } = htmlArticle(decodeHtml(bytes), false);
    return { context: { ...snapshot, text, headings }, close() {} };
  }
  if (descriptor.kind === 'markdown') return { context: { ...snapshot, text: new TextDecoder().decode(bytes) }, close() {} };
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: bytes, password: documentPassword(descriptor.id), cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/', wasmUrl: '/vendor/pdfjs/wasm/' });
  const abort = () => { void task.destroy(); };
  signal.addEventListener('abort', abort, { once: true });
  const close = async () => { signal.removeEventListener('abort', abort); await task.destroy(); };
  try {
    // 在 pdf.js 把 bytes 转交给 worker 之前启动摘要计算。
    const identity = isDesktop && await referenceIdentity(task.promise, bytes);
    const pdf = await task.promise;
    signal.throwIfAborted();
    if (identity) {
      // 切换文档后，阅读器可能已经从缓存中释放。进行中的提问只能读已存的页，不启动识别。
      const { preferences } = useSettings();
      const id = descriptor.id;
      let cache;
      function stored() {
        if (!preferences.value.pdf.ocr || isTemporary(id)) return;
        return cache ??= ocrLanguages().then(({ languages }) => openCache(id, identity, languages, languages[0], disk));
      }
      sharePageText(pdf, id, identity, async number => (await stored())?.read(number), async () => {
        const saved = await stored();
        if (!saved) return '';
        if (saved.scanned) return saved.scanned.length ? saved.signature : '';
      });
    }
    return { context: { ...snapshot, pdf }, close };
  } catch (error) { await close(); throw error; }
}

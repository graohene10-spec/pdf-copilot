/** @import { PDFDocumentProxy, PDFPageProxy, TextContent, TextItem } from 'pdfjs-dist/types/src/display/api' */
/** @typedef {Omit<TextContent, 'items'> & { items: TextItem[] }} PageContent */
/** @typedef {(page: number) => Promise<PageContent | undefined> | undefined} ReadText */

// 同一文件可以并排打开。阅读器各自拥有队列，助手的独立 PDF 只借用同一份文件的正文。
const sources = new WeakMap();
const books = new Map();

/** @param {PDFDocumentProxy} pdf @param {string} id @param {Promise<string | null>} identity @param {ReadText} read */
export function providePageText(pdf, id, identity, read) {
  const entries = books.get(id) ?? new Map();
  books.set(id, entries);
  entries.set(pdf, { identity, read });
  sources.set(pdf, read);
  return () => {
    sources.delete(pdf);
    entries.delete(pdf);
    if (!entries.size) books.delete(id);
  };
}

/** @param {PDFDocumentProxy} pdf @param {string} id @param {string} identity @param {ReadText} [stored] */
export function sharePageText(pdf, id, identity, stored) {
  sources.set(pdf, async number => {
    for (const entry of books.get(id)?.values() ?? []) {
      if (await entry.identity === identity) return entry.read(number);
    }
    return stored?.(number);
  });
}

/**
 * @overload
 * @param {PDFPageProxy} page
 * @param {'page'} [mode]
 * @param {PDFDocumentProxy} [pdf]
 * @returns {Promise<PageContent>}
 */
/**
 * @overload
 * @param {PDFPageProxy} page
 * @param {'stream'} mode
 * @param {PDFDocumentProxy} [pdf]
 * @returns {ReadableStream<PageContent> | Promise<PageContent>}
 */
export function readPageText(page, mode, pdf) {
  // 绘制时先取原生流，避免让文字识别挡住首帧。队列判定扫描页时也只取原文。
  const result = sources.get(pdf)?.(page.pageNumber);
  if (result) return result.then(content => content?.items.length ? content : page.getTextContent());
  if (mode === 'stream' && page.streamTextContent) return page.streamTextContent();
  return page.getTextContent();
}

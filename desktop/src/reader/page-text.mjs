/** @import { PDFDocumentProxy, PDFPageProxy, TextContent, TextItem } from 'pdfjs-dist/types/src/display/api' */
/** @typedef {Omit<TextContent, 'items'> & { items: TextItem[] }} PageContent */
/** @typedef {(page: number) => Promise<PageContent | undefined> | undefined} ReadText */
/** @typedef {() => string | undefined | Promise<string | undefined>} Signature */

// 同一文件可以并排打开。阅读器各自拥有队列，助手的独立 PDF 只借用同一份文件的正文。
const sources = new WeakMap();
const books = new Map();

/** @param {PDFDocumentProxy} pdf @param {string} id @param {Promise<string | null>} identity @param {ReadText} read @param {Signature} [signature] */
export function providePageText(pdf, id, identity, read, signature) {
  const entries = books.get(id) ?? new Map();
  books.set(id, entries);
  const entry = { identity, read, signature };
  entries.set(pdf, entry);
  sources.set(pdf, entry);
  return () => {
    sources.delete(pdf);
    entries.delete(pdf);
    if (!entries.size) books.delete(id);
  };
}

/** @param {PDFDocumentProxy} pdf @param {string} id @param {string} identity @param {ReadText} [stored] @param {Signature} [signature] */
export function sharePageText(pdf, id, identity, stored, signature) {
  const disk = { read: stored, signature };
  async function source() {
    for (const entry of books.get(id)?.values() ?? []) {
      if (await entry.identity === identity) return entry;
    }
    return disk;
  }
  sources.set(pdf, {
    read: async number => (await source()).read?.(number),
    signature: async () => (await source()).signature?.(),
  });
}

/** 原生文字用空后缀，识别未完成时还不能复用整本索引。 @param {PDFDocumentProxy} pdf @returns {Promise<string | undefined>} */
export async function pageTextSignature(pdf) {
  const source = sources.get(pdf);
  return source ? source.signature?.() : '';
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
  const result = sources.get(pdf)?.read(page.pageNumber);
  if (result) return result.then(content => content?.items.length ? content : page.getTextContent());
  if (mode === 'stream' && page.streamTextContent) return page.streamTextContent();
  return page.getTextContent();
}

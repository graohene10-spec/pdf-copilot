/** @import { PDFPageProxy, TextContent, TextItem } from 'pdfjs-dist/types/src/display/api' */
/** @typedef {Omit<TextContent, 'items'> & { items: TextItem[] }} PageContent */

/**
 * @overload
 * @param {PDFPageProxy} page
 * @returns {Promise<PageContent>}
 */
/**
 * @overload
 * @param {PDFPageProxy} page
 * @param {'stream'} mode
 * @returns {ReadableStream<PageContent> | Promise<PageContent>}
 */
export function readPageText(page, mode) {
  if (mode === 'stream' && page.streamTextContent) return page.streamTextContent();
  return page.getTextContent();
}

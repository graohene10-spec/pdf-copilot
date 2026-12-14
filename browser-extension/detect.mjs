/**
 * @typedef {{url: string, method: string, type: string, frameId: number, tabId: number,
 *   incognito?: boolean, documentLifecycle?: string, statusCode?: number,
 *   responseHeaders?: {name: string, value?: string}[]}} Navigation
 */

/** @param {Navigation} input */
export function eligible({ url, method, type, frameId, tabId, incognito, documentLifecycle }) {
  return method === 'GET' && type === 'main_frame' && frameId === 0 && tabId >= 0
    && !incognito && (!documentLifecycle || documentLifecycle === 'active') && /^https?:\/\//i.test(url);
}

/** @param {Navigation} input @param {string} name */
export function header(input, name) {
  return input.responseHeaders?.find(h => h.name.toLowerCase() === name)?.value?.trim() || '';
}

const pdfPath = url => /\.pdf$/i.test(new URL(url).pathname);

/** @param {Navigation} input @returns {'candidate' | 'pdf' | 'skip'} */
export function classify(input) {
  if (!eligible(input)) return 'skip';
  const { url, statusCode } = input;
  if (statusCode === undefined) return pdfPath(url) ? 'candidate' : 'skip';
  if (statusCode < 200 || statusCode >= 300 || statusCode === 204 || statusCode === 205) return 'skip';
  return isPdf(url, header(input, 'content-type'), header(input, 'content-disposition')) ? 'pdf' : 'skip';
}

/** @param {string} url @param {string} contentType @param {string} disposition */
export function isPdf(url, contentType, disposition) {
  if (/^attachment\s*(?:;|$)/i.test(disposition)) return false;
  const mime = contentType.split(';')[0].trim().toLowerCase();
  return mime === 'application/pdf' || ((!mime || mime === 'application/octet-stream') && pdfPath(url));
}

function decoded(value) {
  try { return decodeURIComponent(value); } catch { return ''; }
}

/** @param {string} disposition @param {string} url @param {string} title */
export function displayName(disposition, url, title) {
  const extended = /;\s*filename\*\s*=\s*utf-8'[^']*'([^;]+)/i.exec(disposition);
  const plain = /;\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(disposition);
  const { pathname, hostname } = new URL(url);
  const segment = pathname.split('/').pop();
  const name = (extended && decoded(extended[1].trim()))
    || (plain && (plain[1] || plain[2]).trim()) || decoded(segment)
    || (title && !title.toLowerCase().includes(hostname) && !/[?#]/.test(title) && title);
  return name && !/https?:\/\//i.test(name) ? name : '文档.pdf';
}

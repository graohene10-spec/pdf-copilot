/**
 * @typedef {{current: boolean, enabled: boolean, documentId: string, url: string,
 *   frame: {documentId: string, url: string, documentLifecycle: string} | null,
 *   tab: {url?: string, pendingUrl?: string, pinned: boolean, incognito: boolean, status: string},
 *   firstTarget: boolean}} TabEvidence
 */

/** @param {TabEvidence} input */
export function sameDocument({ current, enabled, documentId, url, frame, tab }) {
  return current && enabled && !tab.incognito && !tab.pendingUrl && tab.url === url
    && frame?.documentLifecycle === 'active' && frame.documentId === documentId && frame.url === url;
}

/** @param {TabEvidence} input @returns {'back' | 'close' | 'keep'} */
export function decide(input) {
  if (!sameDocument(input) || input.tab.pinned || input.tab.status !== 'complete') return 'keep';
  return input.firstTarget ? 'close' : 'back';
}

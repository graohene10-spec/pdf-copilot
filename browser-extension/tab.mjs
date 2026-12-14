export function allowedTransition(qualifiers) {
  return !qualifiers.includes('forward_back') && !qualifiers.includes('client_redirect');
}

export function createPdfLimiter(session, clock = Date.now) {
  let last = Promise.resolve();
  return tabId => {
    async function reserve() {
      const { pdfStarts } = await session.get({ pdfStarts: [] });
      const now = clock();
      const recent = pdfStarts.filter(entry => now - entry.at < 60_000);
      if (recent.length >= 5 || recent.some(entry => entry.tabId === tabId && now - entry.at < 10_000)) {
        return false;
      }
      await session.set({ pdfStarts: [...recent, { tabId, at: now }] });
      return true;
    }
    last = last.then(reserve, reserve);
    return last;
  };
}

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

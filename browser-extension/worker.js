import { classify, eligible, header } from './detect.mjs';
import { allowedTransition, createPdfLimiter, decide, sameDocument } from './tab.mjs';
import { sendPdf } from './transfer.mjs';

const { tabs, webNavigation, webRequest, storage } = chrome;
const reservePdf = createPdfLimiter(storage.session);
const filter = { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] };
const requests = new Map();
const excluded = new Set();
const freshTabs = new Map();
const attempted = new Map();
const withoutHash = url => url.split('#')[0];

function cancel(tabId) {
  const request = requests.get(tabId);
  if (request) {
    requests.delete(tabId);
    clearTimeout(request.timer);
    request.controller.abort();
  }
}

function discard(tabId) {
  cancel(tabId);
  freshTabs.delete(tabId);
}

tabs.onCreated.addListener(tab => {
  if (!tab.incognito && (!tab.url || tab.url === 'about:blank')) freshTabs.set(tab.id, {});
});
webNavigation.onCreatedNavigationTarget.addListener(({ tabId, sourceTabId, url }) => {
  const fresh = freshTabs.get(tabId);
  if (fresh && sourceTabId >= 0 && sourceTabId !== tabId) fresh.target = withoutHash(url);
});
function forget(tabId) {
  discard(tabId);
  attempted.delete(tabId);
}
tabs.onRemoved.addListener(forget);
tabs.onReplaced.addListener((added, removed) => {
  forget(removed);
  forget(added);
});
storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled?.newValue === false) {
    for (const id of requests.keys()) discard(id);
  }
});

webNavigation.onBeforeNavigate.addListener(({ tabId, frameId, url }) => {
  if (frameId !== 0) return;
  // webRequest and webNavigation may announce the same start in either order.
  const request = requests.get(tabId);
  if (request && (request.commit || request.initial !== withoutHash(url))) discard(tabId);
});
for (const event of [webNavigation.onHistoryStateUpdated, webNavigation.onReferenceFragmentUpdated]) {
  event.addListener(({ tabId, frameId }) => {
    if (frameId === 0) discard(tabId);
  });
}

webRequest.onBeforeRequest.addListener(details => {
  const { tabId, frameId, requestId, url, timeStamp } = details;
  if (frameId !== 0 || tabId < 0) return;
  const old = requests.get(tabId);
  if (!eligible(details)) excluded.add(requestId);
  if (excluded.has(requestId)) return discard(tabId);
  if (old?.requestId === requestId) {
    old.url = withoutHash(url);
    return;
  }
  if (old) {
    discard(tabId);
    // A commit carries no requestId. Two pending requests for the same URL are ambiguous.
    if (!old.commit && old.url === withoutHash(url)) return;
  }
  const request = {
    tabId, requestId, initial: withoutHash(url), url: withoutHash(url), timeStamp,
    controller: new AbortController(),
    timer: setTimeout(() => discard(tabId), 60000),
  };
  requests.set(tabId, request);
}, filter);

webRequest.onHeadersReceived.addListener(details => {
  const { tabId, requestId, statusCode, url } = details;
  const request = requests.get(tabId);
  if (request?.requestId !== requestId || request.url !== withoutHash(url)) return;
  if (statusCode >= 300 && statusCode < 400) return;
  if (classify(details) !== 'pdf') return discard(tabId);
  request.disposition = header(details, 'content-disposition');
  start(request);
}, filter, ['responseHeaders']);

webRequest.onCompleted.addListener(({ requestId }) => excluded.delete(requestId), filter);
webRequest.onErrorOccurred.addListener(({ tabId, requestId }) => {
  excluded.delete(requestId);
  if (requests.get(tabId)?.requestId === requestId) discard(tabId);
}, filter);

webNavigation.onCommitted.addListener(details => {
  const { tabId, frameId, documentId, documentLifecycle, url, timeStamp, transitionType, transitionQualifiers } = details;
  if (frameId !== 0) return;
  const fresh = freshTabs.get(tabId);
  freshTabs.delete(tabId);
  const request = requests.get(tabId);
  if (!request || (request.commit && request.commit.documentId === documentId)) return;
  if (request.commit || !documentId || documentLifecycle !== 'active' || timeStamp < request.timeStamp
      || withoutHash(url) !== request.url || !allowedTransition(transitionQualifiers)) {
    discard(tabId);
    return;
  }
  const firstTarget = fresh?.target === request.initial && transitionType === 'link';
  request.commit = { documentId, url, firstTarget };
  start(request);
});

function start(request) {
  if (!request.commit || request.disposition === undefined || request.running) return;
  if (attempted.get(request.tabId) === request.commit.documentId) return cancel(request.tabId);
  attempted.set(request.tabId, request.commit.documentId);
  clearTimeout(request.timer);
  request.running = true;
  open(request).finally(() => {
    if (requests.get(request.tabId) === request) cancel(request.tabId);
  });
}

async function evidence(request) {
  const { tabId } = request;
  const [frame, tab, { enabled }] = await Promise.all([
    webNavigation.getFrame({ tabId, frameId: 0 }), tabs.get(tabId), storage.local.get({ enabled: true }),
  ]);
  return { ...request.commit, frame, tab, enabled, current: requests.get(tabId) === request };
}

async function open(request) {
  try {
    const before = await evidence(request);
    if (!sameDocument(before) || !await reservePdf(request.tabId)) return;
    const job = { url: request.url, disposition: request.disposition, title: before.tab.title };
    if (!await sendPdf(job, request.controller.signal)) return;
    const action = decide(await evidence(request));
    if (action === 'close') await tabs.remove(request.tabId);
    if (action === 'back') await tabs.goBack(request.tabId);
  } catch {}
}

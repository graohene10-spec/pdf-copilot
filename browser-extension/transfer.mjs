import { displayName, isPdf } from './detect.mjs';
import { base64, chunks, LIMIT } from './frames.mjs';

const HOST = 'com.phydog.reading.pdf';

async function session(parent, transfer) {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  const { signal } = controller;
  let port, timer, pending;
  const abort = () => controller.abort();
  const deadline = (ms = 20000) => {
    clearTimeout(timer);
    timer = setTimeout(abort, ms);
  };
  const total = setTimeout(abort, 240000);
  const send = message => port.postMessage({ v: 1, id, ...message });
  function exchange(message, expected, ms) {
    signal.throwIfAborted();
    deadline(ms);
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, expected, seq: message.seq };
      send(message);
    });
  }

  try {
    parent?.throwIfAborted();
    port = chrome.runtime.connectNative(HOST);
    parent?.addEventListener('abort', abort);
    signal.addEventListener('abort', () => pending?.reject(signal.reason));
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      port = null;
      abort();
    });
    port.onMessage.addListener(reply => {
      if (!pending || reply?.v !== 1 || reply.id !== id || reply.type !== pending.expected
          || reply.seq !== pending.seq) {
        abort();
        return;
      }
      pending.resolve();
      pending = null;
    });
    await exchange({ type: 'ping' }, 'pong', 3000);
    if (transfer) await transfer(exchange, signal, deadline);
    return true;
  } catch {
    abort();
    if (port && transfer) {
      try { send({ type: 'cancel' }); } catch {}
    }
    return false;
  } finally {
    clearTimeout(timer);
    clearTimeout(total);
    parent?.removeEventListener('abort', abort);
    port?.disconnect();
  }
}

/** @returns {Promise<boolean>} */
export function ping() {
  return session();
}

/** @typedef {{url: string, disposition: string, title: string}} Job */
/** @param {Job} job @param {AbortSignal} signal @returns {Promise<boolean>} */
export function sendPdf(job, signal) {
  return session(signal, async (exchange, active, progress) => {
    active.throwIfAborted();
    progress();
    const { status, body, headers } = await fetch(job.url, {
      credentials: 'include', redirect: 'error', signal: active,
    });
    const disposition = headers.get('content-disposition') || '';
    if (status !== 200 || !body || !isPdf(job.url, headers.get('content-type') || '', disposition)
        || Number(headers.get('content-length')) > LIMIT) throw new Error();

    const name = displayName(job.disposition || disposition, job.url, job.title);
    await exchange({ type: 'begin', name }, 'ready');
    let count = 0, bytes = 0;
    for await (const block of chunks(body, active, progress)) {
      await exchange({ type: 'chunk', seq: count, data: base64(block) }, 'ack');
      count++;
      bytes += block.length;
    }
    await exchange({ type: 'end', count, bytes }, 'opened', 30000);
  });
}

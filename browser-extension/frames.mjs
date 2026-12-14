export const LIMIT = 256 * 1024 * 1024;
const BLOCK = 192 * 1024;

/**
 * @param {ReadableStream<Uint8Array>} stream
 * @param {AbortSignal} [signal]
 * @param {() => void} [progress]
 * @returns {AsyncGenerator<Uint8Array>}
 */
export async function* chunks(stream, signal, progress) {
  const reader = stream.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal?.addEventListener('abort', cancel);
  let block = new Uint8Array(BLOCK);
  let used = 0, total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      total += value.length;
      if (total > LIMIT) throw new RangeError();
      if (value.length) progress?.();
      for (let start = 0; start < value.length;) {
        const count = Math.min(BLOCK - used, value.length - start);
        block.set(value.subarray(start, start + count), used);
        used += count;
        start += count;
        if (used === BLOCK) {
          yield block;
          block = new Uint8Array(BLOCK);
          used = 0;
        }
      }
    }
    if (!total) throw new RangeError();
    if (used) yield block.subarray(0, used);
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

/** @param {Uint8Array} block */
export function base64(block) {
  let binary = '';
  for (let i = 0; i < block.length; i += 8192) {
    binary += String.fromCharCode(...block.subarray(i, i + 8192));
  }
  return btoa(binary);
}

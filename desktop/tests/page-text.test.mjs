import test from 'node:test';
import assert from 'node:assert/strict';
import { readPageText } from '../src/reader/page-text.mjs';
import { scanPdfMatches } from '../src/reader/search.mjs';

test('整页读取保留文字项、字体和语言，空页仍无文字', async () => {
  const item = { str: '定理 1.2', transform: [12, 0, 0, 12, 45, 600], width: 48, height: 12, fontName: 'F1' };
  const content = { items: [item, { str: '', hasEOL: true }], styles: { F1: { fontFamily: 'serif' } }, lang: 'zh-CN' };
  const page = { async getTextContent() { return content; }, streamTextContent() { return new ReadableStream(); } };
  assert.equal(await readPageText(page), content);
  const empty = { items: [], styles: {}, lang: null };
  assert.equal(await readPageText({ async getTextContent() { return empty; } }), empty);
});

test('文字层可直接取消原始流，搜索跨分块命中时沿用文字层序号', async () => {
  let canceled = false;
  const page = {
    streamTextContent() {
      return new ReadableStream({
        start(controller) {
          controller.enqueue({ items: [{ str: 'see ' }, { str: 'Theo' }] });
          controller.enqueue({ items: [{ str: 'rem 2' }] });
          controller.close();
        },
        cancel() { canceled = true; },
      });
    },
  };
  const stream = readPageText(page, 'stream');
  await stream.cancel();
  assert.ok(canceled);
  const hits = [];
  await scanPdfMatches({ numPages: 1, getPage: async () => page }, 'theorem', {
    onPage: (_, matches) => hits.push(...matches),
  });
  assert.deepEqual(hits, [{ segments: [{ item: 1, start: 0, end: 4 }, { item: 2, start: 0, end: 3 }] }]);
});

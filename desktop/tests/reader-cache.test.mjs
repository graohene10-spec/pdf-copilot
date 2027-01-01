import test from 'node:test';
import assert from 'node:assert/strict';
import { ContinuousPdfViewer, DESKTOP_RENDERED_PAGES, DESKTOP_PAGE_PIXELS, DESKTOP_CANVAS_PIXELS } from '../src/reader/continuous.mjs';
import { PageWindow } from '../src/reader/page-window.mjs';
import { pageOffsets, visiblePage, viewportPages, renderWindow, MAX_RENDERED_PAGES } from '../src/reader/scroll-layout.mjs';
import { selectionRect, canvasCrop, renderPixelRatio, dataUrlBytes, destinationPage, MAX_CANVAS_PIXELS } from '../src/reader/geometry.mjs';
import { rectangleSelector } from '../src/reader/selection.mjs';

function node() {
  return { width: 2000, height: 2000, style: {}, classList: { remove() {} }, removeAttribute(name) { this[name] = undefined; } };
}
function view(number) {
  return { number, paintedScale: 1, requestedScale: 2, ready: false, renderVersion: 1,
    slot: node(), canvas: node(), text: node(), links: node(), overlay: node(), selector: { setActive() {} } };
}

test('desktop five-page cache keeps the former per-page resolution and a bounded staging allocation', () => {
  assert.equal(DESKTOP_RENDERED_PAGES, 5);
  assert.deepEqual(renderWindow(7, 20, DESKTOP_RENDERED_PAGES), [5, 6, 7, 8, 9]);
  assert.equal(DESKTOP_PAGE_PIXELS, 12_000_000);
  // 2560×1440 at 125 % and 3840×2160 at 150 %: a fit-width A4 page gets the screen's full resolution.
  assert.equal(renderPixelRatio(1500, 2121, 1.25, DESKTOP_PAGE_PIXELS), 1.25);
  assert.equal(renderPixelRatio(1800, 2546, 1.5, DESKTOP_PAGE_PIXELS), 1.5);
  for (const [width, height, dpi] of [[1200, 1800, 2], [5000, 7000, 3], [720, 1024, 1.5]]) {
    const before = renderPixelRatio(width, height, dpi, MAX_CANVAS_PIXELS / 4);
    const after = renderPixelRatio(width, height, dpi, DESKTOP_PAGE_PIXELS);
    assert.ok(after >= before, 'wider prefetch must not reduce active-page clarity');
    const pixels = Math.floor(width * after) * Math.floor(height * after);
    assert.ok(pixels * 6 <= DESKTOP_CANVAS_PIXELS);
  }
  assert.equal(DESKTOP_CANVAS_PIXELS, 72_000_000);
});

test('switching to a two-page spread expands the desktop window to seven pages', () => {
  const reader = Object.assign(Object.create(ContinuousPdfViewer.prototype), {
    spread: { enabled: false, coverAlone: false }, stack: { style: {}, classList: { toggle() {} } },
  });
  reader.setSpread(true);
  assert.deepEqual(renderWindow(7, 20, reader.maxRenderedPages), [4, 5, 6, 7, 8, 9, 10]);
  reader.setSpread(false);
  assert.equal(reader.maxRenderedPages, DESKTOP_RENDERED_PAGES);
});

test('small pages cover the entire viewport, including unequal spreads and partially visible edge rows', () => {
  const heights = Array(80).fill(100);
  const reader = Object.assign(Object.create(ContinuousPdfViewer.prototype), {
    heights, offsets: pageOffsets(heights), spread: { enabled: false }, pdf: { numPages: heights.length },
    container: { clientHeight: 900 }, stack: { offsetTop: 0 }, maxRenderedPages: DESKTOP_RENDERED_PAGES,
    sizes: new Map(), defaultSize: { width: 400, height: 400 }, displayScale: .25, scrollDirection: 1,
  });
  const top = reader.offsets[20] + 95;
  const down = reader.desiredPages(25, top);
  assert.deepEqual([...reader.visiblePages], [21, 22, 23, 24, 25, 26, 27, 28, 29]);
  assert.ok([...reader.visiblePages].every(page => down.includes(page)));
  reader.scrollDirection = -1;
  const up = reader.desiredPages(25, top);
  assert.ok(Math.max(...up) < Math.max(...down) && Math.min(...up) < Math.min(...down));
  assert.deepEqual(viewportPages([0, 0, 120, 120, 240], [100, 40, 80, 120], 60, 100), [1, 3, 4]);
  assert.deepEqual(viewportPages([0, 0, 120, 120, 240], [100, 40, 80, 120], 100, 20), []);
  reader.spread.enabled = true;
  reader.rowFirst = Array.from({ length: 81 }, (_, n) => n % 2 ? n : n - 1);
  reader.offsets = heights.map((_, i) => Math.floor(i / 2) * 124).concat(40 * 124);
  const spread = reader.desiredPages(47, top);
  assert.equal(reader.visiblePages.size, 18);
  assert.ok([...reader.visiblePages].every(page => spread.includes(page)));
});

test('small rasters overlap at most two at a time, finish before layers and do not double-count a committed bitmap', async () => {
  const order = [], unlock = [];
  const reader = Object.assign(Object.create(ContinuousPdfViewer.prototype), {
    paintJobs: [], currentPage: 1, visiblePages: new Set([1, 2, 3, 4]), pdf: { numPages: 4 },
    views: new Map(), sizes: new Map(), defaultSize: { width: 400, height: 600 },
    async paintBuffered(view) {
      order.push('r' + view.number);
      if (view.number <= 2) await new Promise(resolve => unlock.push(resolve));
      return () => { order.push('t' + view.number); };
    },
  });
  for (let n = 1; n <= 4; n++) {
    const item = view(n);
    reader.paintJobs.push({ view: item, args: [item, item.renderVersion, .25], resolve() {}, reject(e) { throw e; } });
  }
  const pending = [reader.drainPaintJobs(), reader.drainPaintJobs(), reader.drainPaintJobs()];
  assert.deepEqual(order, ['r1', 'r2']);
  unlock.forEach(resolve => resolve());
  await Promise.all(pending);
  assert.deepEqual(order, ['r1', 'r2', 'r3', 'r4', 't1', 't2', 't3', 't4']);
  const first = view(1);
  first.pending = { canvas: first.canvas };
  reader.views.set(1, first);
  assert.equal(reader.getCacheStats().pixels, 4_000_000);
});

test('inactive reader retains its current bitmap, drops neighbors, cancels queued work and resumes without reloading', async () => {
  const originalCancel = globalThis.cancelAnimationFrame;
  globalThis.cancelAnimationFrame = () => {};
  try {
    const reader = Object.create(ContinuousPdfViewer.prototype);
    const center = view(3), pending = { canvas: node(), task: { cancel() { pending.canceled = true; } } };
    center.pending = pending;
    let canceledJobs = 0, reboundIds = 0;
    Object.assign(reader, { currentPage: 3, activity: 0, selection: 0, frame: 4, suspended: false,
      pdf: { identity: 'same PDF proxy' }, views: new Map([1, 2, 3, 4, 5].map(number => [number, number === 3 ? center : view(number)])),
      paintJobs: [{ resolve() { canceledJobs++; } }, { resolve() { canceledJobs++; } }],
      release(view) { view.disposed = true; view.canvas.width = view.canvas.height = 0; },
      assignActiveIds() { reboundIds++; },
    });
    const pdf = reader.pdf, canvas = center.canvas;
    reader.suspend(); reader.suspend();
    assert.equal(reader.views.size, 1);
    assert.equal(reader.views.get(3).canvas, canvas, 'current bitmap is retained by identity');
    assert.equal(center.ready, true);
    assert.equal(center.requestedScale, center.paintedScale);
    assert.equal(pending.canceled, true);
    assert.equal(canceledJobs, 2);
    assert.equal(reader.frame, 0);
    assert.equal(reader.capturing, false);
    assert.equal(reader.activity, 1, 'repeated suspension is idempotent');
    assert.equal(await reader.ensure(2), undefined);
    // A canceled staging allocation is freed by its job's finally handler.
    center.pending = null;
    assert.ok(reader.getCacheStats().pixels <= DESKTOP_PAGE_PIXELS);
    reader.resume(); reader.resume();
    assert.equal(reader.pdf, pdf, 'activation reuses the loaded document');
    assert.equal(reader.views.get(3).canvas, canvas);
    assert.equal(reboundIds, 1);
    assert.equal(reader.suspended, false);
  } finally { globalThis.cancelAnimationFrame = originalCancel; }
});

test('current-page jobs overtake queued prefetch after navigation, with a single raster at a time', async () => {
  const reader = Object.create(ContinuousPdfViewer.prototype);
  const started = [], completed = [];
  let unblock, running = 0, maximum = 0;
  Object.assign(reader, { paintJobs: [], currentPage: 1, suspended: false, views: new Map(),
    async paintBuffered(number) {
      started.push(number); running++; maximum = Math.max(maximum, running);
      if (number === 1) await new Promise(resolve => { unblock = resolve; });
      running--; completed.push(number);
    },
  });
  const job = number => ({ view: { number }, args: [number], resolve() {}, reject(reason) { throw reason; } });
  reader.paintJobs.push(job(1));
  const drain = reader.drainPaintJobs();
  reader.paintJobs.push(job(2), job(3), job(5), job(4));
  reader.currentPage = 5;
  unblock(); await drain;
  assert.deepEqual(started, [1, 5, 4, 3, 2]);
  assert.deepEqual(completed, started);
  assert.equal(maximum, 1);
});

test('a raster job from the preceding activation cannot fetch, draw or commit after a quick tab round-trip', async () => {
  const reader = Object.create(ContinuousPdfViewer.prototype);
  let fetched = 0;
  Object.assign(reader, { suspended: false, activity: 3, epoch: 9, pdf: { getPage() { fetched++; throw new Error('obsolete job fetched a page'); } } });
  await reader.paintBuffered({ disposed: false, renderVersion: 2 }, 2, 1, 9, undefined, undefined, 1);
  assert.equal(fetched, 0);
  reader.suspended = true;
  await reader.paintBuffered({ disposed: false, renderVersion: 2 }, 2, 1, 9, undefined, undefined, 3);
  assert.equal(fetched, 0);
});

test('reverse drag and out-of-page drag stay inside the visible page', () => {
  assert.deepEqual(selectionRect({ x: 80, y: 60 }, { x: -10, y: 500 }, 100, 200), { x: 0, y: 60, width: 80, height: 140 });
});

test('fractional CSS selection maps to high DPI pixels without clipping', () => {
  assert.deepEqual(canvasCrop({ x: 10.25, y: 20.5, width: 20.5, height: 40.25 }, 100, 100, 200, 200), { x: 20, y: 41, width: 42, height: 81 });
  assert.deepEqual(canvasCrop({ x: -20, y: 10, width: 150, height: 200 }, 100, 100, 200, 200), { x: 0, y: 20, width: 200, height: 180 });
  assert.throws(() => canvasCrop({}, 0, 100, 200, 200), /尺寸/);
});

test('render memory stays bounded for oversized pages and high DPI screens', () => {
  assert.equal(renderPixelRatio(600, 800, 2), 2);
  const ratio = renderPixelRatio(20_000, 10_000, 3);
  assert.ok(20_000 * 10_000 * ratio * ratio <= MAX_CANVAS_PIXELS + 0.01);
  assert.ok(ratio < 1);
});

test('base64 attachment size handles padding correctly', () => {
  assert.equal(dataUrlBytes('data:image/png;base64,YQ=='), 1);
  assert.equal(dataUrlBytes('data:image/png;base64,YWI='), 2);
  assert.equal(dataUrlBytes('data:image/png;base64,YWJj'), 3);
});

test('outline jumps resolve named, numeric and reference destinations', async () => {
  const pdf = { numPages: 10, getDestination: async name => name === 'chapter' ? [{ num: 2, gen: 0 }, { name: 'XYZ' }] : null, getPageIndex: async ref => ref.num + 2 };
  assert.equal(await destinationPage(pdf, 'chapter'), 5);
  assert.equal(await destinationPage(pdf, [0, { name: 'Fit' }]), 1);
  assert.equal(await destinationPage(pdf, [9, { name: 'Fit' }]), 10);
  assert.equal(await destinationPage(pdf, [10]), null);
  assert.equal(await destinationPage(pdf, [-1]), null);
  assert.equal(await destinationPage(pdf, 'missing'), null);
});

test('continuous page offsets account for mixed dimensions and page gaps', () => {
  const heights = [1000, 600, 1400], offsets = pageOffsets(heights);
  assert.deepEqual(offsets, [0, 1024, 1648, 3048]);
  assert.equal(visiblePage(offsets, heights, 1010, 1), 1);
  assert.equal(visiblePage(offsets, heights, 1024, 1), 2);
  assert.equal(visiblePage(offsets, heights, 50_000, 1), 3);
  assert.equal(visiblePage(offsets, heights, -10, 1), 1);
});

test('natural scrolling changes current page only when the next page becomes more visible', () => {
  const heights = [1200, 1200, 1200], offsets = pageOffsets(heights);
  assert.equal(visiblePage(offsets, heights, 0, 700), 1);
  assert.equal(visiblePage(offsets, heights, 300, 700), 1);
  assert.equal(visiblePage(offsets, heights, 700, 700), 1);
  assert.equal(visiblePage(offsets, heights, 1000, 700), 2);
  assert.equal(visiblePage(offsets, heights, 600, 700), 1);
});

test('low zoom prioritizes a visible page near the viewport center', () => {
  const heights = [200, 200, 200, 200, 200], offsets = pageOffsets(heights);
  assert.equal(visiblePage(offsets, heights, 0, 800), 2);
  assert.equal(visiblePage(offsets, heights, 300, 800), 4);
});

test('the default window retains three pages within a fixed aggregate canvas budget', () => {
  assert.equal(MAX_RENDERED_PAGES, 3);
  assert.deepEqual(renderWindow(1, 40), [1, 2, 3]);
  assert.deepEqual(renderWindow(20, 40), [19, 20, 21]);
  assert.deepEqual(renderWindow(40, 40), [38, 39, 40]);
  assert.deepEqual(renderWindow(1, 1), [1]);
  assert.deepEqual(renderWindow(2, 2), [1, 2]);
  for (const page of renderWindow(20, 40)) {
    assert.ok(page >= 1 && page <= 40);
    const ratio = renderPixelRatio(10_000, 20_000, 3, MAX_CANVAS_PIXELS / MAX_RENDERED_PAGES);
    assert.ok(10_000 * 20_000 * ratio * ratio * MAX_RENDERED_PAGES <= MAX_CANVAS_PIXELS + 0.01);
  }
});

test('recycling a page releases capture handlers and unfinished pointer capture', () => {
  const surface = new EventTarget();
  surface.ownerDocument = { elementFromPoint: () => surface };
  surface.contains = node => node === surface;
  const captures = new Set();
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 300 });
  surface.classList = { toggle() {}, remove() {} };
  surface.setPointerCapture = id => captures.add(id);
  surface.hasPointerCapture = id => captures.has(id);
  surface.releasePointerCapture = id => captures.delete(id);
  const overlay = { style: {}, hidden: true };
  const pointer = (type, x, y) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { clientX: x, clientY: y, pointerId: 1, button: 0 });
    surface.dispatchEvent(event);
  };
  let selected = 0;
  for (let repeat = 0; repeat < 30; repeat++) {
    const selector = rectangleSelector(surface, overlay, () => { selected++; });
    selector.setActive(true);
    pointer('pointerdown', 10, 10); pointer('pointerup', 40, 40);
    assert.equal(selected, repeat + 1, 'one selection callback per gesture');
    pointer('pointerdown', 10, 10);
    selector.dispose();
    assert.equal(captures.size, 0, 'release capture when a view is evicted');
    pointer('pointerup', 40, 40);
    assert.equal(selected, repeat + 1, 'disposed view cannot capture another region');
  }
});

test('an awaited jump cannot return a same-numbered view from another document or zoom', async () => {
  for (const changeDocument of [true, false]) {
    let finish;
    const view = { promise: new Promise(resolve => { finish = resolve; }), disposed: false };
    const viewer = Object.assign(Object.create(PageWindow.prototype), {
      pdf: { numPages: 2 }, epoch: 0, container: { scrollTop: 0 }, stack: { offsetTop: 0 },
      offsets: [0, 824, 1648], views: new Map([[1, view]]), updateWindow(number) { this.currentPage = number; },
    });
    const navigation = viewer.goToPage(1);
    viewer.epoch++;
    if (changeDocument) viewer.pdf = { numPages: 2 };
    viewer.views.set(1, { promise: Promise.resolve(), disposed: false });
    finish();
    assert.equal(await navigation, undefined, 'old geometry cannot be returned for a new view');
  }
});

test('a newer page jump supersedes an older pending citation jump', async () => {
  let finish;
  const view = { promise: new Promise(resolve => { finish = resolve; }), disposed: false };
  const viewer = Object.assign(Object.create(PageWindow.prototype), {
    pdf: { numPages: 2 }, epoch: 0, container: { scrollTop: 0 }, stack: { offsetTop: 0 },
    offsets: [0, 824, 1648], views: new Map([[1, view]]), updateWindow(number) { this.currentPage = number; },
  });
  const first = viewer.goToPage(1), latest = viewer.goToPage(1);
  finish();
  assert.equal(await first, undefined);
  assert.equal(await latest, view);
});

test('a drag before rendering finishes opens its preview when the same page is ready', async () => {
  let finish;
  const view = { ready: false, disposed: false, promise: new Promise(resolve => { finish = resolve; }) };
  const previews = [], pending = [];
  const viewer = Object.assign(Object.create(PageWindow.prototype), {
    pdf: {}, epoch: 1, selection: 0, capturing: true,
    onSelect: (view, rect) => previews.push(rect), onSelectionPending: view => pending.push(view),
  });
  const rect = { x: 10, y: 20, width: 30, height: 40 };
  const selected = viewer.select(view, rect);
  assert.equal(pending.length, 1); assert.equal(previews.length, 0);
  view.ready = true; finish(); await selected;
  assert.deepEqual(previews, [rect]);
});

test('pending crops are discarded after cancellation, eviction, zoom or another crop', async () => {
  for (const change of ['cancel', 'clear', 'evict', 'zoom', 'document', 'new-crop']) {
    let finish, previews = 0;
    const view = { ready: false, disposed: false, promise: new Promise(resolve => { finish = resolve; }) };
    const viewer = Object.assign(Object.create(PageWindow.prototype), {
      pdf: {}, epoch: 1, selection: 0, capturing: true, views: new Map(), onSelect: () => { previews++; },
    });
    const selected = viewer.select(view, {});
    if (change === 'cancel') viewer.capture(false);
    if (change === 'clear') viewer.clearOverlays();
    if (change === 'evict') view.disposed = true;
    if (change === 'zoom') viewer.epoch++;
    if (change === 'document') viewer.pdf = {};
    if (change === 'new-crop') { await viewer.select({ ready: true }, {}); previews = 0; }
    view.ready = true; finish(); await selected;
    assert.equal(previews, 0, change + ' cannot open a stale preview');
  }
});

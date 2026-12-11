// Observe real painted frames, including deliberately slow PDF.js redraws.
// All files are synthetic; browser state is isolated and model calls are blocked.
import { chromium } from 'playwright';
import { useClassicCapture } from './classic-capture.mjs';
import { createServer } from 'vite';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { viteOptions, vitePort, outDir, passed as checklist } from './ui-check/lib.mjs';

const baseline = process.argv.includes('--baseline');
const layoutBaseline = process.argv.includes('--layout-baseline');
const native = !!process.env.PHYDOG_RENDER_NATIVE;
const timing = process.argv.includes('--timing');
const timingSample = timing && process.argv.includes('--sample');
const slow = !timing || process.argv.includes('--slow');
const artifacts = outDir(), port = vitePort(1459);
const checks = checklist(artifacts), errors = [];
let server, browser, context, page, application, nativeId, nativePath;
let passed = false;
const prefix = timing ? `reader-timing-${timingSample ? 'sample' : 'synthetic'}-${slow ? 'slow' : 'real'}-${process.argv.includes('--before') ? 'before' : 'after'}` : native ? (layoutBaseline ? 'native-reader-layout-baseline' : 'native-reader-render') : layoutBaseline ? 'reader-layout-baseline' : baseline ? 'reader-render-baseline' : 'reader-render';
function fixture() {
  const widths = [500, 900, 500, 500, 500, 500, 500];
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${widths.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${widths.length} >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const [index, width] of widths.entries()) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 700] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R${index === 0 ? ` /Annots [${widths.length * 2 + 4} 0 R]` : ''} >>`);
    const text = `0.8 0.88 0.94 rg 0 0 ${width} 700 re f\n0 0 0 rg BT /F1 22 Tf 40 620 Td (Document rendering test ${index + 1}) Tj ET\n1 0 0 rg 40 160 160 100 re f\n`;
    objects.push(`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}endstream`);
  }
  objects.push('<< /Type /Annot /Subtype /Link /Rect [40 590 350 650] /Border [0 0 0] /Dest [6 0 R /Fit] >>');
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
async function waitReady() {
  await page.waitForFunction(() => {
    const slot = document.querySelector('#page-surface');
    return slot?.classList.contains('page-ready') && !slot.classList.contains('pdf-preview') && slot.querySelector('.pdf-canvas')?.width > 0 &&
      !document.querySelector('.sidebar-enter-active,.sidebar-leave-active,.pane-enter-active,.pane-leave-active,.view-enter-active') &&
      !document.querySelector('.pdf-scroll')?.style.width;
  });
  await page.waitForTimeout(250);
}
async function monitor(action, milliseconds = 1100) {
  await page.evaluate(() => {
    const tracked = [...document.querySelectorAll('.page-slot.page-ready')].map(slot => Number(slot.dataset.page));
    const result = { frames: 0, missing: 0, black: 0, white: 0, previews: 0, maxPixels: 0, tracked, sizes: [], geometry: [] };
    const started = performance.now();
    result.started = started;
    window.__renderFrames = result;
    const generation = window.__renderGeneration = (window.__renderGeneration || 0) + 1;
    const observe = () => {
      if (window.__renderGeneration !== generation) return;
      result.frames++;
      if (document.querySelector('.sidebar-enter-active,.sidebar-leave-active,.pane-enter-active,.pane-leave-active')) {
        result.firstMoving ??= Math.round(performance.now() - started);
        result.lastMoving = Math.round(performance.now() - started);
      }
      const active = document.querySelector('#page-surface');
      if (active) {
        const bounds = active.getBoundingClientRect(), width = bounds.width;
        const previous = result.geometry.at(-1);
        if (!previous || ['left', 'top', 'width', 'height'].some(key => Math.abs(previous[key] - bounds[key]) > .5)) result.geometry.push({
          left: bounds.left, top: bounds.top, width, height: bounds.height,
          page: Number(active.dataset.page), time: Math.round(performance.now() - started),
          moving: !!document.querySelector('.sidebar-enter-active,.sidebar-leave-active,.pane-enter-active,.pane-leave-active'),
          preview: active.classList.contains('pdf-preview'),
        });
        if (!result.sizes.length || Math.abs(result.sizes.at(-1).width - width) > .5) result.sizes.push({
          width, page: Number(active.dataset.page), scale: Number(getComputedStyle(active).getPropertyValue('--scale-factor')),
          time: Math.round(performance.now() - started), moving: !!document.querySelector('.sidebar-enter-active,.sidebar-leave-active,.pane-enter-active,.pane-leave-active'),
          preview: active.classList.contains('pdf-preview'),
          available: document.querySelector('.pdf-scroll').clientWidth,
        });
      }
      result.maxPixels = Math.max(result.maxPixels, window.__canvasPeakPixels || 0);
      for (const number of tracked) {
        const slot = document.querySelector(`.page-slot[data-page="${number}"]`);
        const canvas = slot?.querySelector('.pdf-canvas');
        if (!canvas || canvas.hidden || canvas.width < 1 || canvas.height < 1 || getComputedStyle(canvas).visibility === 'hidden') { result.missing++; continue; }
        const pixel = canvas.getContext('2d').getImageData(Math.floor(canvas.width * .75), Math.floor(canvas.height * .3), 1, 1).data;
        if (pixel[0] < 10 && pixel[1] < 10 && pixel[2] < 10) result.black++;
        if (pixel[0] > 249 && pixel[1] > 249 && pixel[2] > 249) result.white++;
        if (slot.classList.contains('pdf-preview')) result.previews++;
      }
      requestAnimationFrame(observe);
    }; requestAnimationFrame(observe);
  });
  await action();
  await page.waitForTimeout(milliseconds);
  const result = await page.evaluate(() => {
    window.__renderGeneration++;
    const result = window.__renderFrames;
    result.rasters = (window.__renderRasters || []).filter(record => record.start >= result.started).map(record => ({
      page: record.page, scale: record.scale, start: Math.round(record.start - result.started),
      end: record.end === undefined ? null : Math.round(record.end - result.started),
      duration: record.end === undefined ? null : Math.round(record.end - record.start),
    }));
    result.buffers = (window.__renderBuffers || []).filter(record => record.start >= result.started).map(record => ({
      page: record.page, scale: record.scale, start: Math.round(record.start - result.started),
      ready: record.ready === undefined ? null : Math.round(record.ready - result.started),
      commit: record.commit === undefined ? null : Math.round(record.commit - result.started),
    }));
    delete result.started;
    return result;
  });
  assert.ok(result.frames > 10, 'Frame observation must cover actual display frames');
  return result;
}
function assertContinuous(result, label) {
  assert.equal(result.missing, 0, `${label}: a previously painted page disappeared`);
  assert.equal(result.black, 0, `${label}: an unpainted black canvas was displayed`);
  assert.equal(result.white, 0, `${label}: a page lost its synthetic colored background`);
  // 0.10.118 起每页位图上限 1200 万像素、五页窗口加一张重画缓冲共 7200 万（src/reader/continuous.mjs DESKTOP_CANVAS_PIXELS，tests/reader-cache.test.mjs 钉着这个数）。
  assert.ok(result.maxPixels <= 72_000_000, `${label}: backing buffers exceeded the 72M pixel budget`);
}
// 原来还有 assertAtomicFit()：面板开合时先冻住画面，动画结束只换一次尺寸（尺寸、位置各只变一次，不在动画中、不用预览图换）。
// 这个设计已经有意换掉了：面板弹簧伸缩时页面每一帧跟着缩放，结束后按最终宽度排版、重画一次（src/components/PdfReader.vue 约 871 行：
// 「不再先冻住画面、结束时再跳过去」）。所以删掉，原来调用它的地方只留下画面连续的部分（assertContinuous）。
// 工具条改版后，「适应宽度」是百分比按钮（ZoomChip 的 .zoom-fit）：单击 220ms 后才生效（确认不是双击）。
const fitButton = () => page.locator('.reader-tools .reader-zoom .zoom-fit');
async function fitWidth() { await fitButton().click(); await page.waitForTimeout(300); await page.locator('.reader-tools .reader-zoom .zoom-fit[aria-pressed="true"]').waitFor(); }
async function settingsZoom(value) {
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '阅读', exact: true }).click();
  await dialog.getByLabel('PDF 初始缩放模式', { exact: true }).selectOption('custom');
  await dialog.getByLabel('PDF 初始缩放比例', { exact: true }).fill(String(value));
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await waitReady();
}
try {
  await mkdir(artifacts, { recursive: true });
  if (native) {
    const { spawn } = await import('node:child_process');
    const { readFile } = await import('node:fs/promises');
    const { productName } = JSON.parse(await readFile('src-tauri/tauri.conf.json', 'utf8'));
    const executable = resolve('release', `${productName}-portable`, `${productName}.exe`);
    application = spawn(executable, [], { cwd: resolve(executable, '..'), windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-address=127.0.0.1 --remote-debugging-port=9230' } });
    for (let count = 0; count < 100; count++) {
      try { browser = await chromium.connectOverCDP('http://127.0.0.1:9230'); break; } catch { await new Promise(resolve => setTimeout(resolve, 200)); }
    }
    assert.ok(browser);
    // CDP becomes available before WebView2 finishes creating the app page.
    for (let count = 0; count < 100; count++) {
      page = browser.contexts().flatMap(context => context.pages()).find(page => /^(http:\/\/tauri\.localhost|tauri:\/\/localhost)/.test(page.url()));
      if (page) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(page);
    await page.waitForFunction(() => !!window.__TAURI_INTERNALS__ && !!document.querySelector('.library-heading'));
    nativePath = resolve(artifacts, 'render-synthetic-native.pdf');
    await writeFile(nativePath, fixture());
    nativeId = (await page.evaluate(path => window.__TAURI_INTERNALS__.invoke('import_documents', { paths: [path] }), nativePath))[0].id;
    await page.reload();
  } else {
    server = await createServer(viteOptions('reader-render-check', { server: { host: '127.0.0.1', port, strictPort: true } })); await server.listen();
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    context = await browser.newContext({ viewport: { width: 1400, height: 980 }, deviceScaleFactor: 2 });
    // 新装的应用第一次打开会自动弹出「使用教程」（也是 role=dialog），先记成不再自动弹出（同 ui-check/lib.mjs 的 newSession）。
    await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })); } catch {} });
    page = await context.newPage();
    await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, route => route.abort());
  }
  // Count detached staging buffers too, with no production instrumentation.
  await page.addInitScript(() => {
    const canvases = new Set(), create = document.createElement.bind(document);
    document.createElement = function(name, ...args) { const element = create(name, ...args); if (String(name).toLowerCase() === 'canvas') canvases.add(element); return element; };
    for (const key of ['width', 'height']) {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, key);
      Object.defineProperty(HTMLCanvasElement.prototype, key, { ...descriptor, set(value) {
        descriptor.set.call(this, value);
        const pixels = [...canvases].filter(canvas => canvas.classList.contains('pdf-canvas')).reduce((sum, canvas) => sum + canvas.width * canvas.height, 0);
        window.__canvasPeakPixels = Math.max(window.__canvasPeakPixels || 0, pixels);
      } });
    }
  });
  page.on('pageerror', error => errors.push(error.message));
  if (native) {
    await page.reload();
    await page.getByRole('button', { name: '打开 render-synthetic-native.pdf', exact: true }).click();
  } else {
    await page.goto(`http://127.0.0.1:${port}`);
    await useClassicCapture(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: '加入文档', exact: true }).click();
    await (await chooser).setFiles({ name: timingSample ? 'sample.pdf' : '渲染连续性验证.pdf', mimeType: 'application/pdf', buffer: timingSample ? await readFile('public/samples/sample.pdf') : fixture() });
  }
  await waitReady();
  await fitWidth(); await waitReady();
  // Delay real render continuations so a blank-frame gap cannot hide between snapshots.
  await page.evaluate(async slow => {
    // Use the existing reader reference in both development and production;
    // Vue's development-only DOM component marker is absent from packaged apps.
    window.__renderPdf = () => { const app = document.querySelector('#app')._vnode.component; return (app.exposed?.reader?.value || app.refs.reader).getPdf(); };
    const pdf = window.__renderPdf();
    const prototype = Object.getPrototypeOf(await pdf.getPage(1)), original = prototype.render;
    window.__pdfRenderCount = 0; window.__renderRasters = []; window.__renderBuffers = [];
    prototype.render = function(options) {
      window.__pdfRenderCount++;
      const record = { page: this.pageNumber, scale: options.viewport.scale, start: performance.now() };
      window.__renderRasters.push(record);
      const task = original.call(this, options);
      task.promise.then(() => { record.end = performance.now(); }, () => {});
      if (slow) task.onContinue = continueRender => setTimeout(continueRender, 120);
      return task;
    };
    if (!window.__TAURI_INTERNALS__) {
      const { ContinuousPdfViewer } = await import('/src/reader/continuous.mjs');
      const original = ContinuousPdfViewer.prototype.paintBuffered;
      ContinuousPdfViewer.prototype.paintBuffered = function(...args) {
        const record = { page: args[0].number, scale: args[2], start: performance.now() };
        window.__renderBuffers.push(record);
        const beforeCommit = args[4], waitBeforeCommit = args[5];
        args[4] = () => { record.ready ??= performance.now(); const committed = beforeCommit ? beforeCommit() : true; if (committed) record.commit = performance.now(); return committed; };
        args[5] = signal => { record.ready = performance.now(); return waitBeforeCommit?.(signal); };
        return original.apply(this, args);
      };
    }
  }, slow);
  const open = await monitor(() => page.getByRole('button', { name: '切换侧栏', exact: true }).click(), 1400);
  checks.push({ test: slow ? 'fit-mode sidebar close with artificial 120ms render continuations' : 'fit-mode sidebar close with unmodified raster rendering', ...open });
  if (timing) {
    if (!timingSample) assertContinuous(open, 'sidebar close timing'); // 原来另查只换一次尺寸 / 位置，同上已删
    await waitReady();
    const opening = await monitor(() => page.getByRole('button', { name: '切换侧栏', exact: true }).click(), 1400);
    if (!timingSample) assertContinuous(opening, 'sidebar open timing');
    checks.push({ test: 'fit-mode sidebar open timing', ...opening });
    assert.deepEqual(errors, []);
  } else if (layoutBaseline) {
    await page.screenshot({ path: resolve(artifacts, `${prefix}.png`) });
  } else if (baseline) {
    assert.ok(open.missing + open.black + open.white > 0, 'Baseline should reproduce the reported flicker');
    await page.screenshot({ path: resolve(artifacts, `${prefix}.png`) });
  } else {
    assertContinuous(open, 'sidebar close'); await waitReady();
    const closed = await monitor(() => page.getByRole('button', { name: '切换侧栏', exact: true }).click(), 1400);
    assertContinuous(closed, 'sidebar open'); checks.push({ test: 'sidebar open keeps painted pages continuous', ...closed }); await waitReady();
    const ai = await monitor(() => page.getByRole('button', { name: '阅读助手', exact: true }).click(), 1700);
    assertContinuous(ai, 'AI first open'); checks.push({ test: 'AI first open keeps painted pages continuous', ...ai }); await waitReady();
    await page.getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await waitReady();
    const outlineOpen = await monitor(() => page.locator('[data-tip="文档目录"]').click(), 1400);
    assertContinuous(outlineOpen, 'document outline open'); checks.push({ test: 'document outline open keeps painted pages continuous', ...outlineOpen }); await waitReady();
    const outlineClose = await monitor(() => page.locator('[data-tip="文档目录"]').click(), 1400);
    assertContinuous(outlineClose, 'document outline close'); checks.push({ test: 'document outline close keeps painted pages continuous', ...outlineClose }); await waitReady();
    const rapid = await monitor(async () => {
      for (let count = 0; count < 8; count++) { await page.getByRole('button', { name: '切换侧栏', exact: true }).click(); await page.waitForTimeout(165); }
    }, 1500);
    assertContinuous(rapid, 'rapid toggles'); checks.push({ test: 'rapid toggles / cancel superseded redraws', ...rapid }); await waitReady();
    const overlap = await monitor(async () => {
      // 原来还同时开合「文档详情」侧板：它现在是从右键菜单打开的居中卡片，不占阅读区（src/App.vue 214 行），顶栏也没有那个按钮了，
      // 这里只剩侧栏和阅读助手两个会改阅读宽度的面板交错开合。
      const toggle = async () => page.evaluate(() => {
        document.querySelector('.sidebar-toggle').click();
        document.querySelector('.ai-toggle').click();
      });
      await toggle(); await page.waitForTimeout(90);
      await toggle(); await page.waitForTimeout(90);
      await page.evaluate(() => {
        document.querySelector('.ai-toggle').click();
      });
    }, 1800);
    assertContinuous(overlap, 'overlapping and interrupted panels');
    await waitReady();
    await page.waitForFunction(() => {
      const view = document.querySelector('.pdf-scroll'), slot = document.querySelector('#page-surface');
      const style = getComputedStyle(view);
      return !document.querySelector('.pane-enter-active,.pane-leave-active,.sidebar-enter-active,.sidebar-leave-active') && !slot.classList.contains('pdf-preview') &&
        Math.abs(slot.getBoundingClientRect().width - (view.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))) < 1;
    });
    checks.push({ test: 'overlapping panel animations and cancellation release resize hold and fit final width', ...overlap });
    await page.getByRole('button', { name: '关闭阅读助手', exact: true }).click();
    await waitReady();
    if (!native) {
      await settingsZoom(400);
      const high = await monitor(() => page.locator('[data-tip="缩小"]').click(), 1500);
      assertContinuous(high, 'high DPI budget'); checks.push({ test: '4x zoom at 2x DPI respects buffer budget', ...high }); await waitReady();
      await settingsZoom(100);
    }
    await page.locator('[data-tip="缩小"]').click(); await waitReady();
    const failed = await monitor(async () => {
      await page.evaluate(async () => {
        const pdf = window.__renderPdf();
        const prototype = Object.getPrototypeOf(await pdf.getPage(1)), original = prototype.render;
        prototype.render = function(options) { prototype.render = original; throw new Error('合成重绘失败验证'); };
      });
      await fitButton().click();
    }, 600);
    assertContinuous(failed, 'render failure');
    await page.locator('.toast-message').filter({ hasText: '合成重绘失败验证' }).waitFor();
    await fitWidth(); await waitReady();
    await page.waitForFunction(() => !document.querySelector('.pdf-preview'));
    const count = await page.evaluate(() => window.__pdfRenderCount);
    await fitButton().click(); await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.__pdfRenderCount), count, 'An unchanged fit must not start a new raster render');
    checks.push({ test: 'failed redraw retains content, same-scale retry succeeds, unchanged fit skips raster work', ...failed });
    // Text and annotation geometry must be rebuilt at the new scale.
    const text = page.locator('#text-layer span').filter({ hasText: 'Document rendering test' }).first();
    await text.waitFor();
    await text.evaluate(element => { const range = document.createRange(); range.selectNodeContents(element); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    // 测试书第 1 页的标题上压着一个书内链接（下面要点它跳第 2 页），链接按钮叠在文字层上面，Playwright 的 locator.click 会因为「被链接挡住」一直重试。
    // 照读者的做法在标题文字那个位置按右键（右键菜单照常出来，有「问阅读助手」）。
    { const box = await text.boundingBox(); await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' }); }
    await page.getByRole('menuitem', { name: /问阅读助手/ }).click();
    await page.locator('[data-tip="清除选区"]').click();
    const internal = page.locator('#link-layer button').first();
    await internal.click();
    await page.waitForFunction(() => document.querySelector('[aria-label="页码"]').value === '2');
    await waitReady();
    await page.locator('[data-tip="框选公式或图表，发给阅读助手"]').click();
    // 第 2 页比别的页宽：适应宽度时它居中、向两边等量伸出阅读区（fix-178，PdfReader.vue），左边一截在屏幕外。框选从看得见的那一部分起。
    const bounds = await page.locator('#page-surface').boundingBox(), view = await page.locator('.pdf-scroll:visible').first().boundingBox();
    const left = Math.max(bounds.x, view.x), top = Math.max(bounds.y, view.y);
    await page.mouse.move(left + 25, top + 35); await page.mouse.down();
    await page.mouse.move(left + 160, top + 100); await page.mouse.up();
    // 0.10.52 起框选的截图不再放进「所选内容」条（.ai-selection-context 只给文字选区用，AiPane.vue 里 v-if="hasSelection && !selected.image"），
    // 而是作为「刚截的图」缩略图放在输入框上方（.composer-shots）；那里不写第几页。所以改查截图出现在输入框上方，
    // 原来「条上写着第 2 页」那一句没有对应的显示了，删掉。清掉这张图也从「清除选区」换成缩略图上的「移除第 1 张图片」。
    await page.locator('.composer-shots img[alt="刚截的图"]').waitFor();
    checks.push({ test: 'text selection, internal link and AI crop shown in the composer', passed: true });
    await page.getByRole('button', { name: '移除第 1 张图片', exact: true }).click();
    await page.locator('[data-tip="放大"]').click(); await page.waitForTimeout(50);
    await page.getByRole('button', { name: '文档库', exact: true }).click();
    await page.getByRole('button', { name: native ? '打开 render-synthetic-native.pdf' : '打开 渲染连续性验证.pdf', exact: true }).click();
    await waitReady(); await page.waitForFunction(() => !document.querySelector('.pdf-preview'));
    assert.ok(await page.locator('.pdf-canvas').count() <= 5);
    checks.push({ test: 'closing during redraw disposes old buffers and reopening renders cleanly', passed: true });
    // A manual zoom issued while an automatic fit is still painting wins.
    const first = page.getByLabel('页码', { exact: true });
    await first.fill('1'); await first.press('Enter'); await waitReady();
    await fitWidth(); await waitReady();
    await page.getByRole('button', { name: '切换侧栏', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#page-surface')?.classList.contains('pdf-preview'));
    await page.locator('[data-tip="缩小"]').click();
    // 0.10.80 起缩放变量写在页面栈上、各页继承（src/reader/continuous.mjs layout()）：读继承下来的值。
    const manualScale = await page.locator('#page-surface').evaluate(element => Number(getComputedStyle(element).getPropertyValue('--scale-factor')));
    await waitReady(); await page.waitForTimeout(600);
    assert.equal(await page.locator('#page-surface').evaluate(element => Number(getComputedStyle(element).getPropertyValue('--scale-factor'))), manualScale);
    checks.push({ test: 'manual zoom cancels a staged automatic fit without a late size change', passed: true });
    // Navigating outside the five-page window releases the staged page.
    // The final available width must still be applied to the new active page.
    await fitWidth(); await waitReady();
    await page.getByRole('button', { name: '切换侧栏', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#page-surface')?.classList.contains('pdf-preview'));
    await first.fill('7'); await first.press('Enter');
    await page.waitForFunction(() => {
      const slot = document.querySelector('#page-surface'), view = document.querySelector('.pdf-scroll');
      const style = getComputedStyle(view);
      return slot?.dataset.page === '7' && slot.classList.contains('page-ready') && !slot.classList.contains('pdf-preview') &&
        Math.abs(slot.getBoundingClientRect().width - (view.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))) < 1;
    });
    assert.ok(await page.locator('.pdf-canvas').count() <= 5);
    assert.ok(await page.evaluate(() => window.__canvasPeakPixels <= 72_000_000));
    checks.push({ test: 'navigation during staged fit releases old page and fits new active page within the canvas budget', passed: true });
    await page.screenshot({ path: resolve(artifacts, `${prefix}.png`), animations: 'disabled' });
    assert.deepEqual(errors, []);
  }
  passed = true;
  console.log(JSON.stringify({ passed, baseline, native, timing, sample: timingSample, artificialContinuationDelayMs: slow ? 120 : 0, checks, errors }, null, 2));
} finally {
  if (!passed && page && !page.isClosed()) {
    // 失败时的现场只写进报告，不算一项通过：绕过 passed() 的 push，不记进 progress.jsonl。
    Array.prototype.push.call(checks, { test: 'failure diagnostics', state: await page.evaluate(() => {
      const app = document.querySelector('#app')?._vnode?.component;
      const reader = app?.exposed?.reader?.value || app?.refs?.reader;
      return { readerBound: !!reader, cache: app?.exposed?.getReaderCacheStats?.(),
        scrolls: [...document.querySelectorAll('.pdf-scroll')].map(element => ({ connected: element.isConnected, width: element.clientWidth, style: element.getAttribute('style'), top: element.scrollTop })),
        activePages: [...document.querySelectorAll('#page-surface')].map(element => ({ page: element.dataset.page, class: element.className, scale: getComputedStyle(element).getPropertyValue('--scale-factor'), canvas: [element.querySelector('canvas')?.width, element.querySelector('canvas')?.height] })),
        overlays: [...document.querySelectorAll('.reader-overlay')].map(element => element.textContent), transitions: [...document.querySelectorAll('.view-enter-active,.view-leave-active,.pane-enter-active,.pane-leave-active')].map(element => element.className),
      };
    }).catch(error => ({ diagnosticError: error.message })) });
    await page.screenshot({ path: resolve(artifacts, `${prefix}-failure.png`) }).catch(() => {});
  }
  if (nativeId && page && !page.isClosed()) {
    await page.getByRole('button', { name: '文档库', exact: true }).click().catch(() => {});
    await page.evaluate(id => window.__TAURI_INTERNALS__.invoke('remove_document', { id }), nativeId);
  }
  await writeFile(resolve(artifacts, `${prefix}.json`), JSON.stringify({ passed, baseline, native, timing, sample: timingSample, artificialContinuationDelayMs: slow ? 120 : 0, checks, errors }, null, 2));
  await context?.close(); await browser?.close(); application?.kill(); await server?.close();
  if (nativePath) { const { unlink } = await import('node:fs/promises'); await unlink(nativePath); }
}

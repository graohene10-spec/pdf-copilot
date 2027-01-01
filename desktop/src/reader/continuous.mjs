import { PageWindow } from './page-window.mjs';
import { stopGlide } from './glide.mjs';
import { readPageText } from './page-text.mjs';
import { clamp, renderPixelRatio, snapToDevice } from './geometry.mjs';
import { PAGE_GAP, visiblePage, viewportPages } from './scroll-layout.mjs';
import { installDarkFilter, imageUnits, classifyImages, photoLayer, releasePhotoLayer } from './dark-pages.mjs';

// 每页位图的像素上限。原来是 400 万：A4 页面只要在屏幕上宽过 1680 个物理像素（2K、4K 屏加上 125%～200% 缩放，
// 铺满阅读区时很容易超过）就画不到屏幕的分辨率，再被拉伸显示，字是糊的。现在是 1200 万（A4 约 2900 像素宽），
// 以五张大页和一张缓冲为总预算。缩小时可用同样的预算覆盖更多小页。
// Inactive tabs retain only their current committed page, with no background raster work.
export const DESKTOP_RENDERED_PAGES = 5;
export const DESKTOP_PAGE_PIXELS = 12_000_000;
export const DESKTOP_CANVAS_PIXELS = DESKTOP_PAGE_PIXELS * (DESKTOP_RENDERED_PAGES + 1);
// 双页时两页之间的缝；每页只有一半宽，窗口里多留几页（上一行、当前行、下一行）。
export const SPREAD_GAP = 14;
const SPREAD_RENDERED_PAGES = 7;

/** Rows of a two-page spread: pairs of pages; with `coverAlone`, page 1 sits alone (on the right, like a book's cover). */
export function spreadRows(count, coverAlone = false) {
  const rows = [];
  let number = 1;
  if (coverAlone && count) { rows.push([1]); number = 2; }
  for (; number <= count; number += 2) rows.push(number + 1 <= count ? [number, number + 1] : [number]);
  return rows;
}
const canceled = error => ['RenderingCancelledException', 'AbortException'].includes(error?.name);
const darkTheme = () => document.documentElement.dataset.theme === 'dark';
const idle = callback => (window.requestIdleCallback ? window.requestIdleCallback(callback, { timeout: 1200 }) : setTimeout(callback, 200));

/** Resolves when the container stops scrolling (`scrollend`), or after a second and a half where that event is missing. */
const scrollRest = container => new Promise(resolve => {
  const done = () => { clearTimeout(timer); container.removeEventListener('scrollend', done); resolve(undefined); };
  const timer = setTimeout(done, 1500);
  container.addEventListener('scrollend', done, { once: true });
});

export class ContinuousPdfViewer extends PageWindow {
  constructor(options) {
    // The shared viewer removes the document's existing #page-surface, which in
    // the extension is a stale single-page shell. On the desktop that element
    // may be the current page of another reader shown side by side, so it is
    // briefly renamed while the base viewer initializes and then restored.
    const others = [...document.querySelectorAll('#page-surface')];
    for (const element of others) element.removeAttribute('id');
    super({ ...options, maxRenderedPages: DESKTOP_RENDERED_PAGES });
    for (const element of others) if (!element.id) element.id = 'page-surface';
    installDarkFilter();
    this.paintJobs = [];
    this.suspended = false;
    this.spread = { enabled: false, coverAlone: false };
    this.present = false;
    this.rowFirst = [];
    this.activity = 0;
    // 每页哪些图片是照片（深色主题里保留原色）：判断一次后按页记住，缩放、翻回来都不再读像素。
    this.photoCache = new Map();
    // 读像素会让浏览器等显卡把活干完：正在滚动时一律推迟，停下来、空闲了再做。
    this.lastScroll = 0;
    this.scrollDirection = 0;
    options.container.addEventListener('scroll', () => {
      const top = this.container.scrollTop, now = performance.now();
      const delta = top - (this.lastTop ?? 0);
      if (delta) this.scrollDirection = Math.sign(delta);
      if (Math.abs(delta) >= Math.min(40, Math.max(6, now - this.lastScroll))) this.fastUntil = now + 110;
      this.lastTop = top;
      this.lastScroll = now;
    }, { passive: true });
  }

  setDocument(pdf) {
    this.photoCache = new Map();
    this.textLang = null;
    return super.setDocument(pdf);
  }

  /** Colour-preserving layers for the committed pages after switching to the dark theme. */
  refreshPhotos() {
    if (!darkTheme() || this.suspended) return;
    for (const view of [...this.views.values()]) {
      if (!view.disposed && view.paintedScale && !view.photosChecked) this.attachPhotos(view);
    }
  }

  /** Puts the photo layer on a committed page: from the cache right away, otherwise classified when the browser is idle. */
  attachPhotos(view) {
    if (!darkTheme() || !view.imageUnits) return;
    view.photosChecked = true;
    const known = this.photoCache.get(view.number);
    const show = images => {
      releasePhotoLayer(view.photos);
      view.photos = photoLayer(view.canvas, view.viewport, images);
      if (view.photos) view.canvas.after(view.photos);
    };
    if (known) { if (!view.photos) show(known); return; }
    if (!view.imageUnits.length) { this.photoCache.set(view.number, []); return; }
    const canvas = view.canvas, units = view.imageUnits;
    const run = async () => {
      if (view.disposed || view.canvas !== canvas || !darkTheme()) { view.photosChecked = false; return; }
      // Still scrolling: wait for the browser to report the scroll has come to rest instead of re-queueing an idle callback over and over.
      if (performance.now() - this.lastScroll < 400) { await scrollRest(this.container); idle(run); return; }
      const flags = await classifyImages(canvas, view.viewport, units).catch(() => null);
      if (!flags || view.disposed || view.canvas !== canvas) { view.photosChecked = false; return; }
      const images = units.map((unit, index) => ({ unit, photo: flags[index] }));
      this.photoCache.set(view.number, images);
      show(images);
    };
    idle(run);
  }

  schedule() { if (!this.suspended) super.schedule(); }

  /** 切换单页 / 双页（以及封面是否单独一页），保持当前阅读的那一页仍在视口顶部。 */
  setSpread(enabled, coverAlone = false) {
    const next = { enabled: !!enabled, coverAlone: !!enabled && !!coverAlone };
    if (next.enabled === this.spread.enabled && next.coverAlone === this.spread.coverAlone) return false;
    this.spread = next;
    stopGlide(this.container);
    this.stack.classList.toggle('spread', next.enabled);
    this.stack.style.rowGap = next.enabled ? `${PAGE_GAP}px` : '';
    this.stack.style.columnGap = next.enabled ? `${SPREAD_GAP}px` : '';
    this.maxRenderedPages = next.enabled ? SPREAD_RENDERED_PAGES : DESKTOP_RENDERED_PAGES;
    if (!this.pdf || !this.slots?.length) return true;
    const number = this.currentPage;
    this.layout();
    this.container.scrollTop = this.stack.offsetTop + this.offsets[number - 1];
    this.explicitPosition = { page: this.rowFirst[number] || number, top: this.container.scrollTop };
    this.updateWindow(number);
    return true;
  }

  /** 放映：一页占一行、每行一屏高，页面在行里居中。切换时停在当前页。 */
  setPresent(enabled) {
    enabled = !!enabled;
    if (enabled === this.present) return false;
    this.present = enabled;
    this.stack.classList.toggle('present', enabled);
    if (!enabled) { this.stack.style.removeProperty('--present-row'); this.presentAvailable = 0; }
    this.refreshPresent(true);
    return true;
  }

  /** 一屏的高度变了（进出全屏、改窗口大小）：按新高度重排，仍停在当前页。 */
  refreshPresent(force = false) {
    if ((!this.present && !force) || !this.pdf || !this.slots?.length) return;
    stopGlide(this.container);
    const number = this.currentPage;
    this.layout();
    this.container.scrollTop = this.stack.offsetTop + this.offsets[number - 1];
    this.explicitPosition = { page: number, top: this.container.scrollTop };
    this.updateWindow(number);
  }

  presentBounds() {
    let available = this.presentAvailable;
    if (!(available > 0)) { const style = getComputedStyle(this.container); available = this.container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight); }
    const row = Math.max(1, Math.floor((this.container.parentElement || this.container).clientHeight));
    return { available, row };
  }

  /**
   * 这一页画多大：放映时每页各自整页放进一屏（宽、高都不超出），比一屏小的页放大、大的缩小，
   * 不管进放映时停在哪一页（封面比正文小、横竖混排的书，每页都正好一屏）。不放映时所有页同一个缩放。
   */
  pageScale(number, bounds) {
    if (!this.present) return this.displayScale;
    const size = this.sizes.get(number) || this.defaultSize;
    const { available, row } = bounds ?? this.presentBounds();
    return available > 0 ? clamp(Math.min(available / size.width, row / size.height), .001, 4) : this.displayScale || 1;
  }

  // 双页时跳到右页：滚到这一行，当前页记为左页，但仍返回目标页本身（引用高亮、书签要定位到它）。
  async goToPage(number, options = {}) {
    stopGlide(this.container);
    if (!this.spread.enabled || !this.pdf) return super.goToPage(number, options);
    const pdf = this.pdf, epoch = this.epoch;
    const navigation = this.navigation = (this.navigation || 0) + 1;
    number = clamp(Math.trunc(number) || 1, 1, this.pdf.numPages);
    const first = this.rowFirst[number] || number;
    if (options.scroll !== false) this.container.scrollTop = this.stack.offsetTop + this.offsets[number - 1];
    this.explicitPosition = { page: first, top: this.container.scrollTop };
    this.updateWindow(first);
    const view = this.views.get(number);
    await view?.promise;
    if (pdf !== this.pdf || epoch !== this.epoch || navigation !== this.navigation || this.currentPage !== first || this.views.get(number) !== view || view?.disposed) return;
    return view;
  }

  /** The slots shown side by side with `number` (just its own slot outside spread mode). */
  rowSlots(number = this.currentPage) {
    if (!this.spread.enabled || !this.slots) return this.slots?.[number - 1] ? [this.slots[number - 1]] : [];
    const first = this.rowFirst[number] || number;
    return [first, first + 1].filter(page => page <= this.slots.length && (this.rowFirst[page] || page) === first).map(page => this.slots[page - 1]);
  }

  desiredPages(number, top) {
    if (this.present) {
      this.visiblePages = new Set([number]);
      return super.desiredPages(number, top);
    }
    const visible = viewportPages(this.offsets, this.heights, top - this.stack.offsetTop, this.container.clientHeight);
    this.visiblePages = new Set(visible);
    const count = this.pdf.numPages;
    const direction = this.scrollDirection || 1;
    const columns = this.spread.enabled ? 2 : 1;
    const extra = Math.max(columns, Math.ceil(visible.length / 2));
    const desired = new Set([number]);
    if (columns === 2 && this.rowFirst[number + 1] === number) desired.add(number + 1);
    for (const page of visible) desired.add(page);
    const limit = Math.min(count, Math.max(this.maxRenderedPages, desired.size + extra + columns));
    const low = visible[0] ?? number, high = visible.at(-1) ?? number;
    // 先覆盖整屏，再沿滚动方向多预取半屏，反向仍有回滚余量。
    const prefetch = (step, target) => {
      let page = step > 0 ? high : low;
      while (desired.size < target) {
        page += step;
        if (page < 1 || page > count) break;
        desired.add(page);
      }
    };
    prefetch(direction, desired.size + Math.max(extra, Math.ceil((limit - desired.size) / 2)));
    prefetch(-direction, limit);
    if (desired.size < limit) prefetch(direction, limit);
    // 极宽的横页可能同时有多页达到单页上限，按可见页数预留最低份额。
    this.visiblePixelLimit = DESKTOP_PAGE_PIXELS;
    if (this.visiblePages.size > DESKTOP_RENDERED_PAGES) {
      this.visiblePixelLimit = Math.floor((DESKTOP_CANVAS_PIXELS - DESKTOP_PAGE_PIXELS) / this.visiblePages.size);
    }
    // 预留一次重画的空间。混排页面在实际分配画布时还要按实测尺寸复核。
    let remaining = DESKTOP_CANVAS_PIXELS - DESKTOP_PAGE_PIXELS;
    const ratio = globalThis.devicePixelRatio || 1;
    return [...desired].filter(page => {
      const size = this.sizes.get(page) || this.defaultSize;
      const pixels = Math.min(this.visiblePixelLimit, Math.ceil(size.width * this.displayScale * ratio) * Math.ceil(size.height * this.displayScale * ratio));
      if (pixels > remaining && page !== number && !this.visiblePages.has(page)) return false;
      remaining -= pixels;
      return true;
    });
  }

  updateWindow(number) {
    if (this.suspended) return;
    // 双页时以一行的左页作为「当前页」：页码、目录与进度都指向这一行。
    if (this.spread.enabled && this.offsets) {
      if (!number) {
        const top = this.container.scrollTop;
        if (this.explicitPosition && Math.abs(this.explicitPosition.top - top) > 1) this.explicitPosition = null;
        number = this.explicitPosition?.page || visiblePage(this.offsets, this.heights, top - this.stack.offsetTop, this.container.clientHeight);
      }
      number = this.rowFirst[number] || number;
    }
    super.updateWindow(number);
    // 跨过一页的中线时，相邻页往往仍在屏内。只取消已被窗口淘汰的页。
    if (this.pendingZoom && this.pendingZoom.view.number !== this.currentPage) this.cancelDeferredZoom();
    void this.drainPaintJobs();
  }

  // 小页同时允许两次 PDF.js 请求，让 worker 解析下一页时本页已能绘图。
  // 全尺寸重画、面板过渡和 DOM 文字层都维持串行，避免在同一帧挤入多个重任务。
  smallRaster(job) {
    if (job.layers || job.args[4] || this.present || !(this.visiblePages?.size >= 4)) return false;
    const size = this.sizes.get(job.view.number) || this.defaultSize;
    return size.width * size.height * (job.args[2] * (globalThis.devicePixelRatio || 1)) ** 2 < 1_000_000;
  }

  async drainPaintJobs() {
    const running = this.activeJobs ??= new Set();
    if (running.size >= 2) return;
    try {
      while (this.paintJobs.length) {
        const delay = (this.fastUntil || 0) - performance.now();
        const rank = job => {
          const number = job.view.number, delta = number - this.currentPage;
          if (!delta && (!job.layers || this.explicitPosition)) return -1;
          const visible = this.visiblePages?.has(number);
          const tier = job.layers ? (delay > 0 ? 4 : visible ? 1 : 3) : visible ? 0 : 2;
          return tier * ((this.pdf?.numPages ?? 0) + 1) + Math.abs(delta) + (delta * this.scrollDirection < 0 ? .5 : 0);
        };
        this.paintJobs.sort((a, b) => rank(a) - rank(b));
        if (running.size && (!this.smallRaster(this.paintJobs[0]) || !this.smallRaster(running.values().next().value))) return;
        if (delay > 0 && this.paintJobs[0].layers && !this.explicitPosition) {
          clearTimeout(this.layerTimer);
          this.layerTimer = setTimeout(() => this.drainPaintJobs(), delay + 1);
          break;
        }
        const job = this.paintJobs.shift();
        running.add(job);
        try {
          if (job.layers) { await job.layers(); job.resolve(); }
          else {
            const layers = await this.paintBuffered(...job.args);
            if (layers && !job.view.disposed && job.view.renderVersion === job.args[1]) { job.layers = layers; this.paintJobs.push(job); }
            else job.resolve();
          }
        }
        catch (error) { job.reject(error); }
        finally { running.delete(job); }
      }
    } finally {
      if (!running.size && !this.suspended && !this.paintJobs.length && [...this.views.values()].some(view => !view.ready && !view.pending && !view.disposed && !view.failed)) this.schedule();
    }
  }

  suspend() {
    if (this.suspended) return;
    stopGlide(this.container);
    this.suspended = true;
    clearTimeout(this.layerTimer);
    ++this.activity; ++this.selection; this.navigation = (this.navigation || 0) + 1;
    cancelAnimationFrame(this.frame); this.frame = 0;
    this.cancelDeferredZoom();
    this.capture(false);
    for (const [number, view] of this.views) {
      ++view.renderVersion;
      this.cancelPending(view);
      if (number !== this.currentPage || !view.paintedScale || view.bitmapOnly) { this.release(view); this.views.delete(number); continue; }
      view.requestedScale = view.paintedScale;
      view.ready = true;
      view.slot.classList.remove('pdf-preview');
      view.text.style.visibility = view.links.style.visibility = '';
      for (const node of [view.slot, view.canvas, view.text, view.links, view.overlay]) node.removeAttribute('id');
    }
    for (const job of this.paintJobs.splice(0)) job.resolve();
  }

  resume() {
    if (!this.suspended) return;
    this.suspended = false;
    ++this.activity;
    this.assignActiveIds();
  }

  getCacheStats() {
    let pixels = 0;
    for (const view of this.views.values()) {
      pixels += view.canvas.width * view.canvas.height;
      const staging = view.pending?.canvas;
      if (staging && staging !== view.canvas) pixels += staging.width * staging.height;
    }
    return { suspended: this.suspended, pages: this.views.size, pixels, maxPixels: DESKTOP_CANVAS_PIXELS };
  }

  /** 屏幕的缩放比例变了（窗口拖到另一块屏幕，或改了系统缩放）：页面框重新对齐设备像素，已画好的页面按新的倍率重画。 */
  repaint() {
    if (this.suspended || !this.pdf) return;
    this.layout();
    for (const view of this.views.values()) if (!view.disposed) view.promise = this.paint(view).catch(error => { if (!view.disposed && !canceled(error)) this.onError?.(error); });
  }

  getFitScale(availableWidth) {
    const style = getComputedStyle(this.container);
    const available = availableWidth ?? this.container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const size = this.sizes.get(this.currentPage) || this.defaultSize;
    // 放映：当前这一页整页放进一屏，宽和高都不超出（别的页各按各的，见 pageScale）。记下阅读区的宽度，每页的缩放都按它算。
    if (this.present) {
      if (available > 0) this.presentAvailable = available;
      return this.pageScale(this.currentPage);
    }
    if (this.spread.enabled) {
      // 适应宽度：当前这一行的两页（单独一页的行按两页宽算）连同中缝一起铺满。
      const row = this.rowSlots(this.currentPage).map(slot => (this.sizes.get(Number(slot.dataset.page)) || this.defaultSize).width);
      const units = row.length > 1 ? row[0] + row[1] : size.width * 2;
      return available > SPREAD_GAP ? clamp((available - SPREAD_GAP) / units, .001, 4) : this.displayScale || 1;
    }
    return available > 0 ? clamp(available / size.width, .001, 4) : this.displayScale || 1;
  }

  layout() {
    // Pin the committed scale. Measuring a newly visible page must not pick
    // up an intermediate panel width and bypass the reader's resize hold.
    if (this.scale === null && this.defaultSize) this.scale = this.getFitScale();
    super.layout();
    // 页面框和文字层共用这一轮的放映尺寸，避免每写一页样式就读容器尺寸触发重排。
    const bounds = this.present ? this.presentBounds() : null;
    this.layoutSpread(bounds);
    // 文字层要的缩放变量写在外层一次，所有页面继承；只有页面单位特殊（userUnit ≠ 1，很少见）的那几页单独写。
    // 以前每次缩放给几百个页面框各写 5 个变量，一格滚轮缩放就要二三十毫秒。
    const host = this.stack || this.container;
    for (const [name, value] of Object.entries({ '--scale-factor': this.displayScale, '--total-scale-factor': this.displayScale, '--user-unit': 1, '--scale-round-x': '1px', '--scale-round-y': '1px' })) host.style.setProperty(name, String(value));
    for (const [index, slot] of this.slots.entries()) {
      const userUnit = this.views.get(index + 1)?.page?.userUnit || 1;
      // 放映时每页的缩放各不相同：文字层要的缩放变量每页单独写；退出放映时摘掉，回到只写在外层。
      if (this.present) {
        const scale = this.pageScale(index + 1, bounds);
        slot.style.setProperty('--scale-factor', String(scale)); slot.style.setProperty('--total-scale-factor', String(scale * userUnit)); slot.style.setProperty('--user-unit', String(userUnit));
        slot.dataset.presentScale = '';
        continue;
      }
      if ('presentScale' in slot.dataset) { for (const name of ['--scale-factor', '--total-scale-factor', '--user-unit']) slot.style.removeProperty(name); delete slot.dataset.presentScale; delete slot.dataset.userUnit; }
      if (userUnit !== 1) { slot.style.setProperty('--total-scale-factor', String(this.displayScale * userUnit)); slot.style.setProperty('--user-unit', String(userUnit)); slot.dataset.userUnit = '' }
      else if ('userUnit' in slot.dataset) { slot.style.removeProperty('--total-scale-factor'); slot.style.removeProperty('--user-unit'); delete slot.dataset.userUnit }
    }
  }

  /** 双页排版：页面栈变成两列网格，同一行的两页共用一个纵向位置（offsets 按行算），其余滚动逻辑不变。 */
  layoutSpread(bounds) {
    const count = this.slots.length;
    this.rowFirst = new Array(count + 1);
    if (this.present) {
      // 放映：位置表按行算，翻到第几页就是滚到第几行。每页按自己的缩放定大小，在行里居中。
      const { row } = bounds, device = globalThis.devicePixelRatio || 1;
      for (const [index, slot] of this.slots.entries()) {
        const size = this.sizes.get(index + 1) || this.defaultSize, scale = this.pageScale(index + 1, bounds);
        const height = snapToDevice(size.height * scale, device);
        slot.style.width = `${snapToDevice(size.width * scale, device)}px`; slot.style.height = `${height}px`;
        this.heights[index] = height;
        slot.style.gridColumn = slot.style.justifySelf = ''; slot.style.marginBottom = '0';
      }
      this.stack.style.setProperty('--present-row', `${row}px`);
      this.offsets = Array.from({ length: count + 1 }, (_, index) => index * row);
      return;
    }
    if (!this.spread.enabled) {
      for (const [index, slot] of this.slots.entries()) {
        slot.style.gridColumn = slot.style.justifySelf = '';
        slot.style.marginBottom = index < count - 1 ? `${PAGE_GAP}px` : '0';
      }
      return;
    }
    const offsets = new Array(count + 1).fill(0);
    const rows = spreadRows(count, this.spread.coverAlone);
    let top = 0;
    rows.forEach((row, index) => {
      const cover = row.length === 1 && row[0] === 1 && this.spread.coverAlone;
      row.forEach((page, column) => {
        const slot = this.slots[page - 1];
        offsets[page - 1] = top;
        this.rowFirst[page] = row[0];
        slot.style.marginBottom = '0';
        // 左页贴着中缝靠右、右页靠左；封面单独放在右栏，最后落单的一页放在左栏。
        slot.style.gridColumn = cover ? '2' : String(column + 1);
        slot.style.justifySelf = cover || column === 1 ? 'start' : 'end';
      });
      top += Math.max(...row.map(page => this.heights[page - 1])) + (index < rows.length - 1 ? PAGE_GAP : 0);
    });
    offsets[count] = top;
    this.offsets = offsets;
  }

  ensure(number) {
    if (this.suspended) return;
    const view = this.views.get(number);
    if (!view) return super.ensure(number);
    if (this.pendingZoom?.view === view) return view;
    const waiting = () => this.paintJobs.some(job => job.view === view) || [...this.activeJobs].some(job => job.view === view && job.args[1] === view.renderVersion);
    if ((!view.ready && !view.failed && !view.pending && !waiting()) || Math.abs(view.requestedScale - this.pageScale(number)) > .000001) {
      view.promise = this.paint(view).catch(error => {
        if (!view.disposed && !canceled(error)) this.onError?.(error);
      });
    }
    return view;
  }

  cancelPending(view) {
    // 还没开始的任务不应留在队列里占用引用或让跳转、框选继续等待。
    for (let i = this.paintJobs.length - 1; i >= 0; i--) {
      const job = this.paintJobs[i];
      if (job.view === view) { this.paintJobs.splice(i, 1); job.resolve(); }
    }
    const buffer = view.pending;
    if (!buffer) return;
    view.pending = null;
    buffer.disposed = true;
    buffer.task?.cancel();
    buffer.layer?.cancel();
    buffer.commitAbort?.abort();
    buffer.finishWait?.();
    if (buffer.frame) { cancelAnimationFrame(buffer.frame); buffer.finishFrame?.(); }
  }

  paint(view, scale = this.pageScale(view.number), beforeCommit, waitBeforeCommit) {
    if (this.suspended) return Promise.resolve();
    this.cancelPending(view);
    const version = view.renderVersion = (view.renderVersion || 0) + 1;
    view.requestedScale = scale;
    const epoch = this.epoch;
    const keepContent = !!waitBeforeCommit && !!view.paintedScale && !view.bitmapOnly;
    view.ready = keepContent; view.failed = false;
    // Held layout keeps the old bitmap, text and links aligned and usable.
    // Manual zoom changes its shell immediately, so hide stale hit targets.
    if (!view.paintedScale) {
      view.canvas.remove(); view.canvas.width = view.canvas.height = 0;
      view.text.remove(); view.links.remove();
      releasePhotoLayer(view.photos); view.photos = null;
    }
    view.text.style.visibility = view.links.style.visibility = keepContent ? '' : 'hidden';
    view.slot.classList.toggle('pdf-preview', !!view.paintedScale);
    const activity = this.activity;
    return new Promise((resolve, reject) => {
      this.paintJobs.push({ view, resolve, reject, args: [view, version, scale, epoch, beforeCommit, waitBeforeCommit, activity] });
      void this.drainPaintJobs();
    });
  }

  async paintBuffered(view, version, scale, epoch, beforeCommit, waitBeforeCommit, activity = this.activity) {
    const pdf = this.pdf;
    const valid = () => !this.suspended && activity === this.activity && !view.disposed && view.renderVersion === version && epoch === this.epoch && pdf === this.pdf;
    if (!valid()) return;
    // 放映按窗口自动适配，不等连续滚轮缩放的停手时间，避免主页面占着绘制队列。
    const settle = this.present ? 0 : (this.zoomSettleUntil || 0) - performance.now();
    if (settle > 0) { await new Promise(resolve => setTimeout(resolve, settle)); if (!valid()) return; }
    let buffer;
    try {
      const page = view.page || await pdf.getPage(view.number);
      if (!valid()) { if (view.disposed && view.page !== page) page.cleanup(); return; }
      view.page = page;
      const layout = this.offsets;
      this.measure(view.number, page);
      // 实测页高变短时，视口底部可能多露出一行，即便 scrollTop 没变也应补齐。
      if (layout !== this.offsets) this.schedule();
      // 放映时这一页刚量出真尺寸（之前按第 1 页的尺寸估的）：按它自己的缩放画，不用等下一轮再重画。
      if (this.present && !beforeCommit && Math.abs(this.pageScale(view.number) - scale) > .000001) { scale = this.pageScale(view.number); view.requestedScale = scale; }
      const viewport = page.getViewport({ scale });
      buffer = { page, viewport, epoch, disposed: false, canvas: document.createElement('canvas'), text: document.createElement('div'), links: document.createElement('div') };
      buffer.canvas.className = 'pdf-canvas'; buffer.text.className = 'textLayer'; buffer.links.className = 'link-layer';
      const device = window.devicePixelRatio || 1;
      const limit = this.present || beforeCommit ? DESKTOP_PAGE_PIXELS : this.visiblePixelLimit;
      const budget = Math.max(1, Math.min(limit, DESKTOP_CANVAS_PIXELS - this.getCacheStats().pixels));
      view.pending = buffer;
      const ratio = renderPixelRatio(viewport.width, viewport.height, device, budget);
      // 位图的像素数取页面框（已对齐到整数个设备像素，见 layout）乘倍率：没被上限压低时，位图一个像素正好对屏幕一个像素。
      const pixelWidth = Math.max(1, Math.min(budget, Math.round(snapToDevice(viewport.width, device) * ratio)));
      const pixelHeight = Math.max(1, Math.min(Math.floor(budget / pixelWidth), Math.round(snapToDevice(viewport.height, device) * ratio)));
      // Zero the default height before assigning the width; even extremely
      // wide pages cannot transiently allocate width * the default 150px.
      buffer.canvas.height = 0;
      buffer.canvas.width = pixelWidth;
      buffer.canvas.height = pixelHeight;
      buffer.dpr = device;
      const sx = pixelWidth / viewport.width, sy = pixelHeight / viewport.height;
      buffer.task = page.render({ canvasContext: buffer.canvas.getContext('2d', { alpha: false }), viewport, transform: sx === 1 && sy === 1 ? null : [sx, 0, 0, sy, 0, 0], background: 'white' });
      await buffer.task.promise;
      if (!valid()) return;
      // 图片位置直接取自这次渲染的操作列表（只是遍历一遍，不再向 worker 重新要），切到深色主题时就不用重画。
      // 深色主题里这一页之前判断过就立刻贴上照片层，否则提交后在空闲时再判断；浅色主题不读任何像素。
      const operators = buffer.task._internalRenderTask?.operatorList;
      buffer.imageUnits = operators ? imageUnits(operators, viewport, this.pdfjs.OPS) : null;
      const known = darkTheme() && this.photoCache.get(view.number);
      if (known) buffer.photos = photoLayer(buffer.canvas, viewport, known);
      buffer.task = null;
      // 侧栏联动和放映仍将三层一起提交。普通滚动先显示画好的位图，
      // 同一个 view.promise 等文字和链接补齐才完成，框选不会拿到错误的坐标。
      if (!beforeCommit && !waitBeforeCommit && !this.present) {
        this.commitBitmap(view, buffer, scale);
        view.bitmapOnly = true;
        view.slot.classList.remove('page-ready');
        view.slot.classList.add('pdf-preview');
        this.assignActiveIds();
        return () => this.paintLayers(view, buffer, scale, valid);
      }
      await this.paintLayers(view, buffer, scale, valid, beforeCommit, waitBeforeCommit);
    } catch (error) {
      if (valid() && !canceled(error)) { view.failed = true; throw error; }
    } finally {
      if (buffer && !buffer.published) {
        if (view.pending === buffer) view.pending = null;
        releasePhotoLayer(buffer.photos);
        buffer.canvas.width = buffer.canvas.height = 0;
      }
    }
  }

  commitBitmap(view, buffer, scale) {
    const oldCanvas = view.canvas;
    if (oldCanvas.parentNode === view.slot) oldCanvas.replaceWith(buffer.canvas);
    else view.slot.insertBefore(buffer.canvas, view.overlay);
    view.canvas = buffer.canvas;
    oldCanvas.width = oldCanvas.height = 0;
    releasePhotoLayer(view.photos);
    view.photos = buffer.photos || null;
    if (view.photos) view.canvas.after(view.photos);
    view.viewport = buffer.viewport; view.paintedScale = scale;
    view.imageUnits = buffer.imageUnits || null; view.photosChecked = false;
    buffer.published = true;
    this.attachPhotos(view);
  }

  async paintLayers(view, buffer, scale, valid, beforeCommit, waitBeforeCommit) {
    const { page, viewport } = buffer, pdf = this.pdf;
    try {
      if (!valid()) return;
      // pdf.js 按文档声明的语言（/Lang）量字宽，没声明就不带语言；文字层却继承界面的 zh-CN，同一个 serif 换成了另一套字体，
      // 西文整行被拉宽一到三成，选区和书内链接越往行尾越偏右。文字层用和 pdf.js 一样的语言：没声明时写 und（未定），
      // 写空串在网页里仍按 zh-CN 选字体。
      buffer.text.lang = await (this.textLang ??= pdf.getMetadata().then(({ info }) => info?.Language || 'und', () => 'und'));
      if (!valid()) return;
      buffer.layer = new this.pdfjs.TextLayer({ textContentSource: readPageText(page, 'stream'), container: buffer.text, viewport });
      await buffer.layer.render();
      if (!valid()) return;
      await this.links(buffer);
      if (!valid()) return;
      // Prepare the one allowed staging buffer during the popup. Its commit
      // waits for final layout, and every cancellation also releases the queue.
      if (waitBeforeCommit) {
        buffer.commitAbort = new AbortController();
        await new Promise((resolve, reject) => {
          buffer.finishWait = resolve;
          Promise.resolve(waitBeforeCommit(buffer.commitAbort.signal)).then(resolve, reject);
        });
        buffer.finishWait = null;
        if (!valid()) return;
      }
      await new Promise(resolve => {
        buffer.finishFrame = resolve;
        buffer.frame = requestAnimationFrame(() => { buffer.frame = 0; resolve(); });
      });
      if (!valid()) return;

      // This synchronous frame commit exposes only fully drawn content.
      if (beforeCommit && !beforeCommit()) return;
      if (!buffer.published) this.commitBitmap(view, buffer, scale);
      const oldLayer = view.layer;
      for (const key of ['text', 'links']) {
        if (view[key].parentNode === view.slot) view[key].replaceWith(buffer[key]);
        else view.slot.insertBefore(buffer[key], view.overlay);
        view[key] = buffer[key];
      }
      view.layer = buffer.layer;
      view.bitmapOnly = false;
      view.ready = true; view.slot.classList.add('page-ready'); view.slot.classList.remove('pdf-preview');
      buffer.committed = true;
      oldLayer?.cancel();
      this.assignActiveIds();
      this.onPageReady?.(view);
    } catch (error) {
      if (valid() && !canceled(error)) { view.failed = true; throw error; }
    } finally {
      buffer?.commitAbort?.abort();
      if (view.pending === buffer) view.pending = null;
      if (!buffer.committed) buffer.layer?.cancel();
    }
  }

  cancelDeferredZoom() {
    const pending = this.pendingZoom;
    if (!pending) return;
    this.pendingZoom = null;
    const view = pending.view;
    ++view.renderVersion;
    this.cancelPending(view);
    if (!view.disposed) {
      view.requestedScale = view.paintedScale || this.pageScale(view.number);
      view.ready = !!view.paintedScale && !view.bitmapOnly;
      view.slot.classList.toggle('pdf-preview', !!view.bitmapOnly);
      view.text.style.visibility = view.links.style.visibility = view.bitmapOnly ? 'hidden' : '';
      view.promise = Promise.resolve(view);
    }
  }

  commitScale(next) {
    const number = this.currentPage;
    const fraction = (this.container.scrollTop - this.stack.offsetTop - this.offsets[number - 1]) / this.heights[number - 1];
    ++this.selection;
    const selection = window.getSelection();
    if (this.container.contains(selection?.anchorNode)) selection.removeAllRanges();
    for (const view of this.views.values()) {
      view.selector.setActive(this.capturing);
      view.slot.querySelectorAll('.citation-highlight').forEach(marker => marker.remove());
    }
    this.scale = next;
    // 连续缩放（Ctrl + 滚轮一格接一格）：中间那些倍数不重画，先拉伸旧画面，停手一会儿再按最终倍数画清楚。
    const now = performance.now();
    this.zoomSettleUntil = now - (this.lastCommit || -1e9) < 400 ? now + 170 : 0;
    this.lastCommit = now;
    this.layout();
    this.container.scrollTop = this.stack.offsetTop + this.offsets[number - 1] + fraction * this.heights[number - 1];
    this.explicitPosition = { page: number, top: this.container.scrollTop };
    return number;
  }

  async zoom(scale, { deferLayout = false, beforeCommit, waitBeforeCommit } = {}) {
    if (this.suspended || !this.pdf) return;
    stopGlide(this.container);
    const next = scale === null ? this.getFitScale() : scale;
    if (!Number.isFinite(next) || next <= 0) return;
    if (this.pendingZoom?.scale === next && this.pendingZoom.view === this.active) return this.pendingZoom.view.promise;
    this.cancelDeferredZoom();
    // Repeated observer/mount notifications with the same target do no work.
    if (Math.abs(next - this.displayScale) < .000001) {
      beforeCommit?.();
      this.scale = next;
      if (this.active?.failed) {
        const view = this.active;
        view.promise = this.paint(view).catch(error => { if (!view.disposed && !canceled(error)) this.onError?.(error); });
      }
      await this.active?.promise;
      return this.active;
    }
    const view = this.active;
    if (deferLayout && view?.paintedScale && !view.bitmapOnly) {
      const pending = this.pendingZoom = { view, scale: next };
      let committed = false;
      view.promise = this.paint(view, next, () => {
        if (this.pendingZoom !== pending) return false;
        if (beforeCommit?.() === false) return false;
        stopGlide(this.container);
        this.commitScale(next);
        this.pendingZoom = null;
        committed = true;
        return true;
      }, waitBeforeCommit).catch(error => {
        if (!view.disposed && !canceled(error)) this.onError?.(error);
      });
      try {
        await view.promise;
        if (committed && !view.disposed && this.pdf) this.updateWindow(this.currentPage);
      } finally {
        if (this.pendingZoom === pending) this.cancelDeferredZoom();
      }
      return this.active;
    }
    beforeCommit?.();
    const number = this.commitScale(next);
    return this.goToPage(number, { scroll: false });
  }

  reset() {
    clearTimeout(this.layerTimer);
    this.lastTop = this.scrollDirection = this.fastUntil = 0;
    this.cancelDeferredZoom();
    super.reset();
    for (const job of this.paintJobs?.splice(0) || []) job.resolve();
  }

  release(view) {
    ++view.renderVersion;
    this.cancelPending(view);
    releasePhotoLayer(view.photos); view.photos = null;
    view.slot.classList.remove('pdf-preview');
    // Still-rasterizing buffers are detached and freed by their own jobs.
    super.release(view);
  }
}

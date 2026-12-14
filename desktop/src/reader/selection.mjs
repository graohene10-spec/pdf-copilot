import { selectionRect } from './geometry.mjs';
import { hold } from '../ui/webview-occlusion.ts';

// The overlay receives pointer events only in capture mode, preserving the
// standard PDF.js text selection in normal reading mode.
// Right-button drags (opt-in per selector) share one document-level guard: the
// context menu belongs to a plain right click, never to the end of a drag.
// Windows raises `contextmenu` on release, Linux and macOS on press, so a menu
// raised while the button is still down is held back and replayed on a plain click.
let rightDrag = null;
let swallowMenuUntil = 0;
let menuGuard = false;
function guardContextMenu() {
  if (menuGuard || typeof document === 'undefined') return;
  menuGuard = true;
  document.addEventListener('contextmenu', event => {
    if (event.replayed) return;
    if (rightDrag) rightDrag.menu = { target: event.target, x: event.clientX, y: event.clientY };
    else if (performance.now() >= swallowMenuUntil) return;
    swallowMenuUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
const DRAG_START = 6;

export function rectangleSelector(surface, overlay, onSelect, onStart) {
  let start = null;
  let active = false;
  let secondary = false;
  let drag = null;
  let pointerId = null;
  let release = null;
  const point = event => {
    const box = surface.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const paint = rect => {
    overlay.style.left = `${rect.x}px`;
    overlay.style.top = `${rect.y}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    overlay.hidden = false;
  };
  const clear = () => {
    release?.();
    release = null;
    start = null; overlay.hidden = true;
    if (drag?.moved) surface.classList.remove('capture-drag');
    if (drag && rightDrag === drag) rightDrag = null;
    drag = null;
    if (pointerId !== null && surface.hasPointerCapture(pointerId)) surface.releasePointerCapture(pointerId);
    pointerId = null;
  };
  const down = event => {
    if (start) return;
    if (secondary && event.button === 2) {
      // Nothing is drawn until the pointer really moves: a plain right click keeps its menu.
      clear();
      start = point(event);
      pointerId = event.pointerId;
      drag = rightDrag = { moved: false, menu: null };
      surface.setPointerCapture(event.pointerId);
      return;
    }
    if (!active || event.button !== 0) return;
    event.preventDefault();
    start = point(event);
    pointerId = event.pointerId;
    surface.setPointerCapture(event.pointerId);
    release = hold();
    onStart?.('tool');
    paint({ ...start, width: 0, height: 0 });
  };
  const move = event => {
    if (!start || pointerId !== event.pointerId) return;
    if (drag && !drag.moved) {
      const now = point(event);
      if (Math.hypot(now.x - start.x, now.y - start.y) < DRAG_START) return;
      drag.moved = true;
      release = hold();
      onStart?.('right');
      surface.classList.add('capture-drag');
    }
    const box = surface.getBoundingClientRect();
    paint(selectionRect(start, point(event), box.width, box.height));
  };
  const up = event => {
    if (!start || pointerId !== event.pointerId) return;
    const box = surface.getBoundingClientRect();
    const rect = selectionRect(start, point(event), box.width, box.height);
    const right = drag;
    clear();
    if (right) {
      if (right.moved) {
        // The menu Windows raises on release belongs to this drag, not to a click.
        swallowMenuUntil = performance.now() + 400;
        if (rect.width >= 8 && rect.height >= 8) onSelect(rect, 'right');
      } else if (right.menu) {
        const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: right.menu.x, clientY: right.menu.y });
        menu.replayed = true;
        (right.menu.target.isConnected ? right.menu.target : surface).dispatchEvent(menu);
      }
      return;
    }
    if (rect.width >= 4 && rect.height >= 4) onSelect(rect, 'tool');
  };
  const cancel = event => { if (event.pointerId === pointerId) clear(); };
  surface.addEventListener('pointerdown', down);
  surface.addEventListener('pointermove', move);
  surface.addEventListener('pointerup', up);
  surface.addEventListener('pointercancel', cancel);
  surface.addEventListener('lostpointercapture', cancel);
  return {
    setActive(value) {
      active = value;
      clear();
      surface.classList.toggle('capture-mode', value);
    },
    /** Right-button drags frame a region even outside capture mode (for scanned pages without a text layer). */
    setSecondary(value) {
      secondary = Boolean(value);
      if (secondary) guardContextMenu();
      else if (drag) clear();
    },
    cancelDrag() {
      if (!release) return false;
      if (drag) swallowMenuUntil = performance.now() + 400;
      clear();
      return true;
    },
    clear,
    dispose() {
      active = false;
      secondary = false;
      clear();
      surface.classList.remove('capture-mode');
      surface.removeEventListener('pointerdown', down);
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerup', up);
      surface.removeEventListener('pointercancel', cancel);
      surface.removeEventListener('lostpointercapture', cancel);
    },
  };
}

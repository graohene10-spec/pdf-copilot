import { onBeforeUnmount, onMounted, ref } from 'vue'

export function useDraftBox() {
  const root = ref<HTMLElement>(), box = ref({ left: 0, width: 0 })
  let observer: ResizeObserver | undefined, mutations: MutationObserver | undefined
  function place() {
    const host = root.value?.parentElement
    if (!host) return
    const base = host.getBoundingClientRect()
    let left = Infinity, right = -Infinity
    for (const pane of host.querySelectorAll<HTMLElement>(':scope > .reader-pane')) { const rect = pane.getBoundingClientRect(); if (rect.width) { left = Math.min(left, rect.left); right = Math.max(right, rect.right) } }
    if (right > left) { const next = { left: Math.round(left - base.left), width: Math.round(right - left) }; if (next.left !== box.value.left || next.width !== box.value.width) box.value = next }
  }
  function watchPanes() {
    const host = root.value?.parentElement
    if (!host || !observer) return
    observer.disconnect(); observer.observe(host)
    for (const pane of host.querySelectorAll<HTMLElement>(':scope > .reader-pane')) observer.observe(pane)
    place()
  }
  onMounted(() => {
    observer = new ResizeObserver(place); mutations = new MutationObserver(watchPanes)
    mutations.observe(root.value!.parentElement!, { childList: true })
    watchPanes()
  })
  onBeforeUnmount(() => { observer?.disconnect(); mutations?.disconnect() })
  return { root, box }
}

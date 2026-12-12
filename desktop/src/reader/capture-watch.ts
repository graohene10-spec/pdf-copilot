export function watchCaptureElements(elements: HTMLElement[], changed: () => void, mutationRoot?: HTMLElement) {
  const resize = new ResizeObserver(changed)
  for (const element of elements) resize.observe(element)
  let mutation: MutationObserver | undefined
  if (mutationRoot) {
    mutation = new MutationObserver(changed)
    mutation.observe(mutationRoot, { childList: true, attributes: true, subtree: true, attributeFilter: ['style', 'class', 'width', 'height'] })
  }
  return () => {
    resize.disconnect()
    mutation?.disconnect()
  }
}

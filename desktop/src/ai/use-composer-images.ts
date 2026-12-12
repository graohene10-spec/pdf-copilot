import { computed, markRaw, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import type { DocumentSelection } from '../document/workspace'
import { cropImageAsync } from '../reader/crop'
import { shotKey, imageFiles, type Shot, type Viewing } from './composer-images'
import { MAX_ATTACHMENTS, pendingImages, setPendingImages, keepImage, type PendingImage, type Stroke } from './workspace'

type ImageSelection = Pick<DocumentSelection, 'image' | 'imagePending'>
type ComposerImageInputs = {
  props: { document: { id: string }; side?: boolean; context?: { selection?: ImageSelection } }
  selected: Ref<ImageSelection>
  composerField: Ref<HTMLElement | undefined>
  emit: (event: 'clearSelection') => void
  attachNote: (text: string) => void
}

export function useComposerImages({ props, selected, composerField, emit, attachNote }: ComposerImageInputs) {
  // ---- 输入框附图：Ctrl+V 粘贴、拖进输入框，或点「添加图片」；随问题一起发出，发出后清空 ----
  // 这些图片按文档记在外面（workspace）：按住 Shift 截图时，上一张截图也是存到这里。
  const imageKey = computed(() => props.document.id + (props.side ? '#side' : ''))
  const attachments = computed<PendingImage[]>({ get: () => pendingImages(imageKey.value), set: value => setPendingImages(imageKey.value, value) })
  // 刚截的图还没确认，只是临时的：再截一张、粘贴或添加图片都会把它换掉。点一下就留住（加上红框），之后再截图是新增一张。
  // 换一张截图时，新图要等编码好才有：这期间先留着上一张，不让输入栏空一下再回来。
  const heldShot = ref('')
  watch(() => selected.value.image, image => { if (image) heldShot.value = image }, { immediate: true })
  watch(() => [Boolean(props.context?.selection?.image), Boolean(props.context?.selection?.imagePending)], ([image, pending]) => { if (!image && !pending) heldShot.value = '' })
  const freshShot = computed(() => { const image = (selected.value.image || (selected.value.imagePending ? heldShot.value : '')) as string; return image && !attachments.value.some(item => item.image === image) ? image : '' })
  // 显示次序就是发出去的次序：留住的、粘贴的在前，刚截的在最后。
  // 刚截的那张留住后沿用同一个 key（shotKey），缩略图原地变红框，不重新进场。
  const shots = computed<Shot[]>(() => [...attachments.value.map(item => ({ key: item.id, image: item.image, kept: true, item })), ...(freshShot.value ? [{ key: shotKey(freshShot.value), image: freshShot.value, kept: false }] : [])])
  function keepShot(image = freshShot.value) {
    if (!image) return
    const kept = keepImage(imageKey.value, image, shotKey(image))
    if (!kept) { attachNote(`一次最多附 ${MAX_ATTACHMENTS} 张图片。`); return }
    emit('clearSelection')
    return kept
  }
  // 单击留住要等一下：双击是放大看，不该顺手把它留住。
  let keepTimer = 0
  function tapShot(shot: Shot) { if (shot.kept) return; clearTimeout(keepTimer); keepTimer = window.setTimeout(() => { if (freshShot.value === shot.image) keepShot() }, 220) }
  onBeforeUnmount(() => clearTimeout(keepTimer))
  function dropShot(shot: Shot) { if (shot.kept) attachments.value = attachments.value.filter(item => item.id !== shot.key); else emit('clearSelection') }
  // ---- 看大图：双击输入框里的缩略图或问题里的图片。输入框里还没发的可以标注，问题里已发出的只能看 ----
  const viewing = shallowRef<Viewing>()
  function viewShot(shot: Shot) {
    clearTimeout(keepTimer)
    viewing.value = { src: shot.image, entry: shot.item, fresh: !shot.kept, origin: () => [...composerField.value?.querySelectorAll<HTMLElement>('.shot') || []].find(element => element.dataset.key === shot.key)?.querySelector('img') }
  }
  function viewSent(image: string, event: MouseEvent) {
    const element = event.currentTarget as HTMLElement
    viewing.value = { src: image, origin: () => element }
  }
  // 画了一笔或撤回：刚截的那张先自动留住（之后粘贴就不会把它换掉），记下原图和笔画，再在后台压成成品图给缩略图和发送用。
  async function drawOn(strokes: Stroke[]) {
    const view = viewing.value!
    const entry = view.entry || keepShot(view.src)
    if (!entry) return
    if (!view.entry) viewing.value = { ...view, entry }
    entry.base ||= entry.image
    entry.strokes = markRaw(strokes)
    const image = strokes.length ? await (await import('../components/ImageViewer.vue')).flattenStrokes(entry.base, strokes) : entry.base
    // 编码期间又画了一笔：这张作废，等下一次。
    if (entry.strokes === strokes) entry.image = image
  }
  async function imageToDataUrl(file: Blob) {
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width; canvas.height = bitmap.height
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0); bitmap.close()
    // 与框选截图同一套处理：长边压到 1600 像素以内，后台编码成 PNG。
    try { return await cropImageAsync(canvas, { x: 0, y: 0, width: canvas.width, height: canvas.height }, canvas.width, canvas.height) }
    finally { canvas.width = canvas.height = 0 }
  }
  async function addImages(files: File[]) {
    for (const file of files) {
      if (attachments.value.length >= MAX_ATTACHMENTS) { attachNote(`一次最多附 ${MAX_ATTACHMENTS} 张图片。`); return }
      try {
        attachments.value = [...attachments.value, { id: crypto.randomUUID(), image: await imageToDataUrl(file) }]
        // 刚截、还没留住的那张是临时的：贴进或添加了图片就把它换掉。
        if (freshShot.value) emit('clearSelection')
      }
      catch { attachNote(`无法读取图片「${file.name || '粘贴的图片'}」。`) }
    }
  }
  function pasteImages(event: ClipboardEvent) {
    const files = imageFiles(event.clipboardData?.files)
    if (files.length) { event.preventDefault(); void addImages(files) }
  }
  function dragImages(event: DragEvent) {
    if (![...(event.dataTransfer?.types || [])].includes('Files')) return
    event.preventDefault(); event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }
  function dropImages(event: DragEvent) {
    const files = imageFiles(event.dataTransfer?.files)
    if (!files.length) return
    event.preventDefault(); event.stopPropagation(); void addImages(files)
  }
  function pickImages(event: Event) {
    const input = event.target as HTMLInputElement
    const files = imageFiles(input.files); input.value = ''
    void addImages(files)
  }

  function snapshotImages() {
    const sentImages = [...attachments.value], sentKey = imageKey.value
    function removeSentImages() {
      if (sentImages.length) setPendingImages(sentKey, pendingImages(sentKey).filter(item => !sentImages.includes(item)))
    }
    return { sentImages, removeSentImages }
  }

  return {
    attachments, snapshotImages, shots, tapShot, dropShot, viewing, viewShot, viewSent, drawOn,
    pasteImages, dragImages, dropImages, pickImages,
  }
}

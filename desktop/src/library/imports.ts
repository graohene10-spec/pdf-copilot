import { ref, watch } from 'vue'
import { importExternal, type Doc, type ExternalFile, type Imported, type ImportMode } from '../sdk'
import { inOrder, setTemporary } from './temporary'

type Open = (docs: Imported[], external: boolean) => Promise<void>
let connect: (open: Open) => void
const ready = new Promise<Open>(resolve => { connect = resolve })

export function connectImports(open: Open) { connect(open) }

export type ImportBatch = {
  key: number
  mode: ImportMode
  count: number
  targets: Set<string>
  saving: boolean
}
export const importNotice = ref<ImportBatch>()
let batchKey = 0

export function useImportCountdown(expire: () => void) {
  const hovering = ref(false)
  const focused = ref(false)
  let remaining = 8000
  watch(() => hovering.value || focused.value, (paused, _, onCleanup) => {
    if (paused) return
    const started = performance.now()
    const timer = setTimeout(expire, remaining)
    onCleanup(() => {
      clearTimeout(timer)
      remaining -= performance.now() - started
    })
  }, { immediate: true })
  return { hovering, focused }
}

function announce(docs: Imported[], mode: ImportMode) {
  importNotice.value?.targets.clear()
  importNotice.value = {
    key: ++batchKey, mode, count: docs.length, saving: false,
    targets: new Set(docs.filter(doc => doc.previous !== 'library').map(doc => doc.id)),
  }
}

export async function switchImport(batch: ImportBatch) {
  if (batch !== importNotice.value || batch.saving) return
  batch.saving = true
  try {
    await setTemporary(batch.targets, batch.mode === 'library')
    if (batch === importNotice.value) importNotice.value = undefined
  } finally { batch.saving = false }
}

export async function importAndOpen(load: () => Promise<{ docs: Imported[]; mode: ImportMode }>) {
  const open = await ready
  return inOrder(async () => {
    const { docs, mode } = await load()
    if (!docs.length) return
    announce(docs, mode)
    await open(docs, false)
  })
}

export async function openExternal(file: ExternalFile): Promise<Doc> {
  const open = await ready
  return inOrder(async () => {
    const imported = await importExternal(file)
    announce([imported], 'temporary')
    await open([imported], true)
    const { previous, ...doc } = imported
    return doc
  })
}

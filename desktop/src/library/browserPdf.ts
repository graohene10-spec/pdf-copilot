import type { PdfInbox, ExternalPdf } from '../sdk/browserPdf'
import type { Doc, ExternalFile } from '../sdk/types'

type Workspace = {
  open: (file: ExternalFile) => Promise<Doc>
  activeId: () => string | undefined
  opened: (doc: Doc) => void
  discard: (id: string, previous?: string) => void
}

export function createBrowserPdfReader(inbox: PdfInbox, workspace: Workspace) {
  let stopped = false
  let unlisten: (() => void) | undefined
  let pending: { id?: string; previous?: string; deadline: number; settle: (ok: boolean) => void } | undefined

  function attach(id: string) {
    if (!pending) return false
    if (stopped || Date.now() >= pending.deadline || workspace.activeId() !== pending.previous) throw new Error('打开失败')
    pending.id = id
    return true
  }
  function waiting(id: string) { return pending?.id === id }
  function settle(id: string, ok: boolean) {
    if (pending?.id !== id) return false
    pending.settle(ok)
    return true
  }

  async function receive({ id, path, name }: ExternalPdf) {
    const previous = workspace.activeId()
    const timeout = 30000
    const deadline = Date.now() + timeout
    const ready = new Promise<boolean>(settle => { pending = { previous, deadline, settle } })
    const timer = setTimeout(() => pending?.settle(false), timeout)
    const doc = await workspace.open({ path, name }).catch(() => null)
    const ok = !!doc && await ready && doc.id === workspace.activeId() && Date.now() < deadline
    clearTimeout(timer)
    const documentId = pending?.id
    if (stopped) return
    const delivered = await inbox.finish(id, ok).then(() => true, () => false)
    pending = undefined
    if (stopped) return
    if (doc && ok && delivered) workspace.opened(doc)
    else if (documentId && documentId !== previous) workspace.discard(documentId, previous)
  }

  let running = false
  let notified = false
  async function drain() {
    if (running) { notified = true; return }
    running = true
    try {
      while (!stopped) {
        notified = false
        const file = await inbox.next()
        if (stopped) break
        if (file) await receive(file)
        else if (!notified) break
      }
    } finally { running = false }
  }
  async function start() {
    unlisten = await inbox.listen(drain)
    if (stopped) unlisten()
    else await drain()
  }
  function stop() {
    stopped = true
    unlisten?.()
    pending?.settle(false)
  }
  return { start, stop, attach, waiting, settle }
}

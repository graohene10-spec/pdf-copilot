import { importExternal, type Doc, type ExternalFile, type Imported } from '../sdk'
import { inOrder } from './temporary'

type Open = (docs: Imported[], external: boolean) => Promise<void>
let connect: (open: Open) => void
const ready = new Promise<Open>(resolve => { connect = resolve })

export function connectImports(open: Open) { connect(open) }

export async function importAndOpen(load: () => Promise<Imported[]>) {
  const open = await ready
  return inOrder(async () => {
    const docs = await load()
    if (docs.length) await open(docs, false)
  })
}

export async function openExternal(file: ExternalFile): Promise<Doc> {
  const open = await ready
  return inOrder(async () => {
    const imported = await importExternal(file)
    await open([imported], true)
    const { previous, ...doc } = imported
    return doc
  })
}

import { createExtractor } from './extract.ts'
import { resolveModel } from './resolve.ts'
import type { Batch } from './client.ts'

const extract = createExtractor()
const items: ReturnType<typeof extract> = []
self.onmessage = ({ data }: MessageEvent<Batch | null>) => {
  if (data) {
    for (const item of extract(data.page, data.arranged)) items.push(item)
  } else {
    self.postMessage(resolveModel(items))
  }
}

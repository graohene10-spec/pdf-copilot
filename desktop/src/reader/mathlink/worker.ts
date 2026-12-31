import { extract } from './extract.ts'
import { resolve } from './resolve.ts'
import type { Batch } from './client.ts'

const items: ReturnType<typeof extract> = []
self.onmessage = ({ data }: MessageEvent<Batch | null>) => {
  if (data) {
    for (const item of extract(data.page, data.arranged)) items.push(item)
  } else {
    self.postMessage(resolve(items))
  }
}

import { layoutGraph, type LayoutInput } from './layout.ts'

self.onmessage = ({ data }: MessageEvent<LayoutInput>) => {
  self.postMessage(layoutGraph(data))
}

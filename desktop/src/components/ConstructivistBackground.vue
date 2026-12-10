<script setup lang="ts">
// 构成主义的文档库背景：在勾上的几个循环动画之间轮换（名单见 background/loops.ts；引擎一个画面一个分块，用到才下载）。
// 只在「构成主义 + 背景该显示」时由 App 挂上（App.vue 的 machineVisible），摘掉时销毁，画布的显存随之释放。
// 轮换和铅笔草稿一样：挂上时挑一个，之后 4–8 分钟换一个；只勾了一个、或「减少动态效果」时不换。
// 打开文档会摘掉背景，所以每次回到文档库都是重新挑：记住上次放的是哪个，这次挑一个不一样的（重启之后也是）。
// covered：管理对话整页盖住时暂停；窗口隐藏时引擎自己暂停。preview：设置里的缩略图，只放一个，不轮换、不记。
// 「减少动态效果」这个设置变了就把当前画面重新挂一遍（「机器造机器」要重画成静止的一帧）。
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { nextLoop, switchDelay, type LoopId } from '../background/loops'
import { ENGINES, type LoopHandle, type LoopStart } from '../background/engines'
import { reducedMotion } from '../ui/constructivist'
const props = defineProps<{ loops: string[]; covered?: boolean; preview?: boolean }>()
const host = ref<HTMLElement>()
const current = ref<LoopId>() // 现在放的是哪个（也写在 data-loop 上，检查脚本读它）
const FADE = 900 // ms：新画面淡入，盖住旧的，然后旧的销毁
const LAST_KEY = 'kaizhi.cxLoop.last.v1'
type Layer = { id: LoopId; box: HTMLElement; loop: LoopHandle }
let shown: Layer | undefined
const leaving = new Set<Layer>()
let ticket = 0, switchTimer: ReturnType<typeof setTimeout> | undefined

function lastShown() { try { return localStorage.getItem(LAST_KEY) ?? undefined } catch { return undefined } }
function remember(id: string) { try { localStorage.setItem(LAST_KEY, id) } catch { /* 存不了就算了：下次随机挑 */ } }
function drop(layer: Layer) { leaving.delete(layer); layer.loop.destroy(); layer.box.remove() }
const first = () => props.preview ? nextLoop(props.loops, undefined, () => 0) : nextLoop(props.loops, lastShown())

function scheduleSwitch() {
  clearTimeout(switchTimer)
  if (props.preview || props.loops.length < 2 || reducedMotion.value) return
  switchTimer = setTimeout(() => void show(nextLoop(props.loops, shown?.id)), switchDelay())
}
async function show(id: LoopId | undefined) {
  clearTimeout(switchTimer)
  if (!id) return
  const mine = ++ticket
  let start: LoopStart
  try { start = await ENGINES[id]() } catch { if (mine === ticket) scheduleSwitch(); return } // 分块没取到：留着现在的，到点再换
  if (mine !== ticket || !host.value) return
  const box = document.createElement('div')
  box.style.cssText = 'position:absolute;inset:0'
  host.value.appendChild(box)
  const loop = start(box, { reduced: reducedMotion.value })
  if (props.covered) loop.pause()
  const old = shown
  shown = { id, box, loop }; current.value = id
  if (!props.preview) remember(id)
  if (old) {
    leaving.add(old)
    if (reducedMotion.value || old.id === id) drop(old) // 同一个画面重挂（「减少动态效果」变了）：直接换，不让静止的一帧和走着的叠在一起
    else {
      box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: 'ease-in-out' })
      setTimeout(() => { if (leaving.has(old)) drop(old) }, FADE + 60)
    }
  }
  scheduleSwitch()
}
onMounted(() => void show(first()))
onBeforeUnmount(() => {
  ticket++; clearTimeout(switchTimer)
  for (const layer of [...leaving]) drop(layer)
  if (shown) { shown.loop.destroy(); shown.box.remove(); shown = undefined }
})
watch(() => props.covered, covered => { for (const layer of [shown, ...leaving]) if (layer) covered ? layer.loop.pause() : layer.loop.resume() })
// 设置里改了名单：现在放的被取消了就马上换一个，否则只是重新计时。
watch(() => props.loops.join(','), () => { if (!shown || !props.loops.includes(shown.id)) void show(nextLoop(props.loops, undefined)); else scheduleSwitch() })
watch(reducedMotion, () => void show(shown?.id ?? first()))
</script>

<template>
  <div ref="host" class="machine-background" :class="{ preview }" :data-loop="current" aria-hidden="true"></div>
</template>

<style scoped>
/* 和旧背景一样：外壳的第一层、在所有纸片后面、不接收鼠标（外壳在暖色底子上已经 isolation:isolate）。 */
.machine-background{position:absolute;inset:0;z-index:-1;pointer-events:none}
/* 设置里的缩略图：铺满自己的小框，说明文字压在它上面 */
.machine-background.preview{z-index:0}
</style>

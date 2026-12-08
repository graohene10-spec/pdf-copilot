<script setup lang="ts">
// 构成主义的文档库背景「机器造机器」：九台机器一台造出下一台，无限放大循环（引擎见 background/machines/loop.js）。
// 配色 B「接力」、安静档（往纸色调淡），和主人看过的现场版一样。整个引擎是一个按需加载的分块：
// 只在「构成主义 + 背景该显示」时由 App 挂上（App.vue 的 machineVisible），摘掉时销毁，画布的显存随之释放。
// covered：管理对话整页盖住时暂停；窗口隐藏时引擎自己暂停。「减少动态效果」时静止画第一级的一帧，这个设置变了就重新挂。
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { mount } from '../background/machines/loop.js'
import '../background/machines/loop.css'
import { reducedMotion } from '../ui/constructivist'
const props = defineProps<{ covered?: boolean }>()
const host = ref<HTMLElement>()
let loop: ReturnType<typeof mount> | undefined
function stop() { loop?.destroy(); loop = undefined }
function start() {
  stop()
  if (!host.value) return
  loop = mount(host.value, { palette: 'relay', variant: 'quiet', reduced: reducedMotion.value })
  if (props.covered) loop.pause()
}
onMounted(start)
onBeforeUnmount(stop)
watch(() => props.covered, covered => { if (loop) covered ? loop.pause() : loop.resume() })
watch(reducedMotion, start)
</script>

<template>
  <div ref="host" class="machine-background" aria-hidden="true"></div>
</template>

<style scoped>
/* 和旧背景一样：外壳的第一层、在所有纸片后面、不接收鼠标（外壳在暖色底子上已经 isolation:isolate）。 */
.machine-background{position:absolute;inset:0;z-index:-1;pointer-events:none}
</style>

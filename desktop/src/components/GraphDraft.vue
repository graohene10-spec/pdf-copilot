<script setup lang="ts">
import { ref } from 'vue'
import { useDraftBox } from '../ui/draft-box'
import GraphView from './GraphView.vue'
import AppIcon from './AppIcon.vue'
import type { Anchor } from '../graph/types'

defineProps<{ source: string; page: number; open: boolean; saving: boolean; saved: boolean; readerPdf: InstanceType<typeof GraphView>['$props']['readerPdf'] }>()
const emit = defineEmits<{ close: []; jump: [spot: Anchor]; save: [content: string]; open: [] }>()
const { root, box } = useDraftBox()
const view = ref<InstanceType<typeof GraphView>>()
defineExpose({ dismissPeek: () => view.value?.dismissPeek() })
</script>

<template>
  <section v-show="open" ref="root" class="draft-pane graph-draft" :style="{ left: box.left + 'px', width: box.width + 'px' }" @keydown.esc.stop="emit('close')">
    <GraphView ref="view" v-slot="{ content }" :source="source" :page="page" :reader-pdf="readerPdf" :hidden="!open" @jump="spot => emit('jump', spot)">
      <button v-if="saved" class="draft-link" @click="emit('open')">已存 · 打开</button>
      <button v-else class="draft-save" :disabled="!content || saving" @click="emit('save', content)">存入文档库</button>
      <button class="draft-icon" aria-label="收起草稿" @click="emit('close')"><AppIcon name="close" :size="15" /></button>
    </GraphView>
  </section>
</template>

<style scoped src="./draft-pane.css"></style>

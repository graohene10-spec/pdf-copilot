<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { decodeHtml, htmlArticle } from '../document/html'
import { htmlAssets, originalHtml } from '../reader/html-assets'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ data: Uint8Array; documentId: string }>()
const emit = defineEmits<{ read: []; ready: []; text: [value: string] }>()
const assets = htmlAssets(props.documentId, true)
const page = ref(''), failed = ref(false)
let disposed = false
onMounted(async () => {
  try {
    const source = decodeHtml(props.data)
    emit('text', htmlArticle(source, false).text)
    const html = await originalHtml(source, assets)
    if (!disposed) page.value = html
  } catch { failed.value = true }
  finally { if (!disposed) emit('ready') }
})
onBeforeUnmount(() => { disposed = true; assets.dispose() })
defineExpose({ isSuspended: () => false })
</script>

<template>
  <div class="reader-engine html-original">
    <div class="reader-tools">
      <button class="quiet-button" @click="emit('read')"><AppIcon name="book" :size="17" />阅读模式</button>
      <span class="subtle">原网页 · 脚本和联网已关闭</span>
    </div>
    <iframe v-if="page" title="HTML 原网页" sandbox="" referrerpolicy="no-referrer" :srcdoc="page"></iframe>
    <p v-else-if="failed" role="alert">无法显示原网页，请切换到阅读模式。</p>
    <p v-else>正在读取本地网页…</p>
  </div>
</template>

<style scoped>
iframe { width: 100%; flex: 1; min-height: 0; border: 0; background: white; color-scheme: light; }
p { margin: auto; }
</style>

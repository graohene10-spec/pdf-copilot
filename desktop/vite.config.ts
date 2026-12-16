import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
const smoke = process.env.KAIZHI_NATIVE_SMOKE === '1';
export default defineConfig({
  define: smoke ? {} : { 'globalThis.ocrTrial': 'undefined' },
  plugins: [vue(), smoke && {
    name: 'native-smoke', apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [{ tag: 'script', attrs: { type: 'module', src: '/scripts/native-smoke/driver.mjs' }, injectTo: 'body' }],
    },
  }], clearScreen: false,
  optimizeDeps: { include: ['@tauri-apps/api/window', '@tauri-apps/api/webview'] },
  server: { host: '127.0.0.1', port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/public/vendor/**', '**/test-results/**', '**/artifacts/**'] } },
  build: { target: 'es2022' },
});

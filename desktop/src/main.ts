import { createApp } from 'vue';
import App from './App.vue';
import '@fontsource-variable/source-serif-4/opsz.css';
import './styles/fonts.css';
import './styles.css';
import './styles/liquid-glass.css';
import './styles/select.css';
import './styles/themes.css';
import './styles/refine.css';
// 构成主义：全部挂在 [data-cx='constructivist'] 下，对其他风格没有作用。
import './styles/constructivist.css';
import './styles/constructivist-app.css';
import { installLiquidGlass } from './ui/liquid-glass';
import { installTooltips } from './ui/tooltip';
import { installRefraction } from './ui/refraction';
import { installEscapeRepeatGuard } from './ui/escape';
// 按住 Esc 只算一下：在挂载应用之前装上，排在所有组件的 keydown 监听前面。
installEscapeRepeatGuard(window);
const app = createApp(App);
app.mount('#app');
const disposeGlass = installLiquidGlass(document.getElementById('app')!);
const disposeTooltips = installTooltips(document.getElementById('app')!);
const disposeRefraction = installRefraction(document.getElementById('app')!);
app.onUnmount(() => { disposeGlass(); disposeTooltips(); disposeRefraction(); });
if (import.meta.hot) import.meta.hot.dispose(() => { disposeGlass(); disposeTooltips(); disposeRefraction(); });

<script setup lang="ts">
/*
 * 书内链接一小节的示意，只按状态画（脚本在 lesson-links.ts）：
 * button 工具条上的书内链接按钮（空心框 / 进度环加百分比 / 实心框）和它的小菜单；
 * page 点链接跳过去以后的那一页；float 预览卡片、钉住的小窗和「LLM识别」确认框。
 * 按钮、那一页的外框借 TourWorld 的样式（作为子组件的根元素，它们吃得到父组件的 scoped 样式）。
 */
import { computed } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import { FOUND, REFS, SCAN, type LinksScene, type RefId } from './lesson-links'

const props = defineProps<{ links: LinksScene | null; place: 'button' | 'page' | 'float' }>()
const phase = computed(() => props.links?.phase ?? 'none')
const status = computed(() => phase.value === 'indexing' ? `正在识别 ${props.links!.percent}%` : phase.value === 'done' ? `已识别 ${FOUND} 处` : '未识别')
const RING = 2 * Math.PI * 8
/* 预览卡片里的那一栏：目标那一行在上沿附近，往下滚是这一页剩下的和下一页的开头。 */
const COLUMN: Record<RefId, { head: string; hit: string; rest: string[]; next: string[] }> = {
  thm: {
    head: '4.2 行列式的性质',
    hit: '定理 4.6　n 阶方阵 A 的行列式 det(A − λI) 是 λ 的 n 次多项式，首项系数为 (−1)ⁿ。',
    rest: ['证明　按第一行展开，对 n 用归纳法。n = 1 时显然；设 n − 1 阶时成立，展开后每一项的余子式都是 n − 1 阶的。', '只有主对角线那一项含 λ 的 n 次幂，其余各项的次数都低于 n。'],
    next: ['推论　n 阶方阵至多有 n 个不同的特征值。', '例 4　求 det(A − λI)，其中 A 为三阶上三角矩阵。'],
  },
  eq: {
    head: '2.3 解的结构',
    hit: '设 ξ₁, ξ₂, ξ₃ 是 Ax = 0 的基础解系，则通解为　x = k₁ξ₁ + k₂ξ₂ + k₃ξ₃　(2.9)',
    rest: ['其中 k₁, k₂, k₃ 为任意常数。基础解系里向量的个数等于 n − r，r 为 A 的秩。', '求基础解系时，先把 A 化成行最简形，再让自由未知量依次取单位向量。'],
    next: ['例 3　求方程组 x₁ + x₂ − x₃ = 0 的通解。', '解　自由未知量取 x₂、x₃，得基础解系 ξ₁、ξ₂。'],
  },
}
</script>

<template>
  <!-- 工具条上的按钮：根元素是工具条按钮本身（.tw-tb.tw-refbtn），菜单挂在它下面正中。 -->
  <span v-if="place === 'button'" class="tw-tb tw-refbtn tk-btn" :class="{ on: links?.menu }">
    <svg v-if="phase === 'indexing'" class="tk-ring" viewBox="0 0 20 20" width="15" height="15"><circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="8" :stroke-dasharray="`${RING * (links?.percent ?? 0) / 100} ${RING}`" /></svg>
    <svg v-else-if="phase === 'done'" viewBox="0 0 24 24" width="15" height="15">
      <mask id="tk-done"><rect width="24" height="24" fill="#fff" /><g stroke="#000" stroke-width="1.9" fill="none"><rect x="5.6" y="10.6" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 10.4 13.3)" /><rect x="8.8" y="8" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 13.6 10.7)" /></g></mask>
      <rect x="3.2" y="3.2" width="17.6" height="17.6" rx="4.6" fill="currentColor" stroke="none" mask="url(#tk-done)" />
    </svg>
    <svg v-else viewBox="0 0 24 24" width="15" height="15" class="tk-none"><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.2" /><rect x="5.6" y="10.6" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 10.4 13.3)" /><rect x="8.8" y="8" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 13.6 10.7)" /></svg>
    <small v-if="phase === 'indexing'" class="tk-percent">{{ links?.percent }}%</small>
    <Transition name="tk-pop"><span v-if="links?.menu" class="tk-menu">
      <b>{{ status }}</b>
      <span class="tk-scan"><AppIcon :name="phase === 'none' ? 'search' : 'retry'" :size="14" />{{ phase === 'none' ? '识别' : '重新识别' }}</span>
      <span><AppIcon name="mathlink" :size="14" />识别模型 v4.2</span>
      <span class="tk-ai"><AppIcon name="sparkle" :size="14" />LLM识别</span>
    </span></Transition>
  </span>

  <!-- 跳过去以后的那一页：外框是书页（.tw-page），目标那一行停在上面。 -->
  <article v-else-if="place === 'page'" class="tw-page tk-page">
    <small>第 4 章 · 行列式</small>
    <p class="tk-hit">{{ COLUMN.thm.hit }}</p>
    <p v-for="line in COLUMN.thm.rest" :key="line">{{ line }}</p>
    <p v-for="line in COLUMN.thm.next" :key="line">{{ line }}</p>
    <p>性质 4.7　行列式与它的转置行列式相等。由此，行列式对行成立的性质对列也成立。</p>
    <p>性质 4.8　互换两行，行列式变号；某一行乘以 k，行列式也乘以 k。</p>
  </article>

  <div v-else class="tk-float">
    <TransitionGroup name="tk-peek">
      <div v-for="peek in links?.peeks ?? []" :key="peek.ref" class="tk-peek" :class="[`tk-peek-${peek.ref}`, { pinned: peek.pinned }]" :style="{ left: `${peek.at.x}px`, top: `${peek.at.y}px` }">
        <p class="tk-peek-head"><span>{{ REFS[peek.ref].label }} · 第 {{ REFS[peek.ref].page }} 页</span><i class="tk-pin"><AppIcon :name="peek.pinned ? 'close' : 'pin'" :size="13" /></i></p>
        <div class="tk-peek-body"><div class="tk-peek-page" :style="{ translate: `0 ${-peek.scroll}px` }">
          <small>{{ COLUMN[peek.ref].head }}</small>
          <p class="tk-hit">{{ COLUMN[peek.ref].hit }}</p>
          <p v-for="line in COLUMN[peek.ref].rest" :key="line">{{ line }}</p>
          <i class="tk-break"></i>
          <small>第 {{ REFS[peek.ref].page + 1 }} 页</small>
          <p v-for="line in COLUMN[peek.ref].next" :key="line">{{ line }}</p>
        </div></div>
      </div>
    </TransitionGroup>
    <Transition name="tk-fade"><div v-if="links?.confirm" class="tk-dim"></div></Transition>
    <Transition name="tk-dialog"><section v-if="links?.confirm" class="tk-confirm">
      <i class="tk-badge"><AppIcon name="refscan" :size="22" /></i>
      <h2>用 LLM 识别书内引用？</h2>
      <p>还有 {{ SCAN.pages }} 页 · {{ SCAN.model }} · 同时 {{ SCAN.concurrency }} 个请求</p>
      <p>预计约 {{ SCAN.tokens }} token，消耗较大。</p>
      <div class="tk-actions"><span>取消</span><b>开始</b></div>
    </section></Transition>
  </div>
</template>

<style scoped>
/* 按钮：进度环、百分比，菜单照应用里的 .ref-menu（宽 232，第一行是状态）。 */
.tk-btn{position:relative}
.tk-btn svg{fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}
.tk-ring circle{fill:none;stroke-width:2.2}
.tk-ring circle:first-child{stroke:color-mix(in srgb,currentColor 18%,transparent)}
.tk-ring circle:last-child{stroke:var(--accent);rotate:-90deg;transform-origin:50% 50%}
.tk-percent{min-width:3.2ch;font-size:11px;font-variant-numeric:tabular-nums;text-align:right}
.tk-menu{position:absolute;left:50%;top:calc(100% + 8px);z-index:9;display:grid;width:232px;padding:11px 6px 6px;border:1px solid var(--line-soft);border-radius:14px;background:var(--surface);box-shadow:0 18px 44px -18px rgb(0 0 0 / .32),0 2px 6px rgb(0 0 0 / .06);color:var(--ink);translate:-50% 0;transform-origin:50% 0;font-size:12px}
.tk-menu b{margin:0 10px 7px;font-size:12.5px;font-weight:600}
.tk-menu span{display:flex;align-items:center;gap:9px;height:30px;padding:0 10px;border-radius:8px;font-weight:500}
.tk-menu span svg{color:var(--muted)}
.tk-pop-enter-active{transition:opacity .2s var(--ease-out),scale .25s var(--ease-out)}
.tk-pop-leave-active{transition:opacity .15s}
.tk-pop-enter-from{opacity:0;scale:.96}.tk-pop-leave-to{opacity:0}

/* 跳过去的那一页：目标那一行淡淡地标一下。 */
.tk-page{animation:tk-jump .35s var(--ease-out)}
.tk-page small{display:block;margin-bottom:14px}
.tk-page p{margin-bottom:12px;text-align:justify}
.tk-hit{border-radius:3px;background:color-mix(in srgb,var(--accent) 14%,transparent);box-shadow:-6px 0 0 color-mix(in srgb,var(--accent) 14%,transparent),6px 0 0 color-mix(in srgb,var(--accent) 14%,transparent)}
@keyframes tk-jump{from{opacity:.4}}

/* 预览卡片：一圈细线、淡淡的影子；标题栏写着「定理 4.6 · 第 64 页」，右边图钉，钉住后换成关闭。里面只截那一栏。 */
.tk-float{position:absolute;left:0;top:0;z-index:9;width:0;height:0}
.tk-peek{position:absolute;display:flex;flex-direction:column;width:300px;overflow:hidden;border:1px solid color-mix(in srgb,var(--ink) 18%,transparent);border-radius:12px;background:var(--surface);color:var(--ink);box-shadow:0 18px 40px -18px rgb(0 0 0 / .4)}
.tk-peek.pinned{box-shadow:0 22px 50px -18px rgb(0 0 0 / .5)}
.tk-peek-head{display:flex;align-items:center;gap:8px;height:28px;padding:0 4px 0 11px;border-bottom:1px solid var(--line-soft);font-size:11.5px;font-weight:600}
.tk-peek-head span{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.tk-pin{display:grid;place-items:center;width:22px;height:22px;border-radius:6px;color:var(--secondary)}
.tk-peek-body{height:150px;overflow:hidden;background:#fff}
.tk-peek-page{padding:10px 16px 12px;color:#23252b;font:12px/1.75 Georgia,'Source Han Serif SC','Noto Serif CJK SC','Songti SC',SimSun,serif}
.tk-peek-page small{display:block;margin-bottom:4px;color:#8a8d96;font-size:10px;letter-spacing:.1em}
.tk-peek-page p{margin-bottom:6px}
.tk-break{display:block;height:6px;margin:8px -16px;background:var(--canvas,#e9e9e9)}
.tw-world.dark .tk-peek-body,:root[data-theme='dark'] .tw-world:not(.forced) .tk-peek-body{background:#1d1f22}
.tw-world.dark .tk-peek-page,:root[data-theme='dark'] .tw-world:not(.forced) .tk-peek-page{color:#dcdde1}
.tk-peek-enter-active{transition:opacity .2s var(--ease-out),translate .2s var(--ease-out)}
.tk-peek-enter-from{opacity:0;translate:0 4px}
.tk-peek-leave-active{transition:opacity .15s}
.tk-peek-leave-to{opacity:0}

/* 确认框：照应用里的 .confirm-dialog，居中、图标在上、两枚等宽按钮。 */
.tk-dim{position:absolute;left:0;top:0;width:1280px;height:800px;background:rgb(0 0 0 / .22)}
.tk-confirm{position:absolute;left:450px;top:270px;width:380px;padding:24px 24px 20px;border:1px solid var(--glass-outline);border-radius:22px;background:var(--popup-glass,var(--surface));box-shadow:0 30px 70px -24px rgb(0 0 0 / .5);color:var(--ink);text-align:center;-webkit-backdrop-filter:blur(var(--popup-blur,0px));backdrop-filter:blur(var(--popup-blur,0px))}.tk-badge{display:grid;place-items:center;width:48px;height:48px;margin:0 auto 14px;border-radius:50%;background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent)}
.tk-confirm h2{margin-bottom:8px;font-size:17px;font-weight:700}
.tk-confirm p{color:var(--secondary);font-size:12px;line-height:1.8}
.tk-actions{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:18px}
.tk-actions>*{height:38px;border:1px solid var(--glass-outline);border-radius:999px;font-size:12.5px;font-weight:600;line-height:36px}
.tk-actions b{border-color:transparent;background:var(--accent);color:var(--accent-on,#fff)}
.tk-fade-enter-active,.tk-fade-leave-active{transition:opacity .25s}
.tk-fade-enter-from,.tk-fade-leave-to{opacity:0}
.tk-dialog-enter-active{transition:opacity .25s var(--ease-out),scale .4s var(--ease-spring)}
.tk-dialog-enter-from{opacity:0;scale:.92}
.tk-dialog-leave-active{transition:opacity .2s}
.tk-dialog-leave-to{opacity:0}

/* 各风格：铅笔草稿的线粗一点、角不规整；构成主义直角（TourWorld 里那条规则管到整个小世界）、墨线框。
   这里别用 :is()：Vue 会把作用域属性挂到前面的 .tw-world 上，规则就落空了。 */
.tw-world[data-look='sketch'] .tk-peek,.tw-world[data-look='sketch'] .tk-menu,.tw-world[data-look='sketch'] .tk-confirm{border-width:1.5px;border-color:var(--ink)}
.tw-world[data-look='sketch'] .tk-peek{border-radius:14px 10px 13px 11px / 11px 14px 10px 13px}
.tw-world[data-look='constructivist'] .tk-badge{border-radius:50%!important}
.tw-world[data-look='constructivist'] .tk-peek,.tw-world[data-look='constructivist'] .tk-menu{border:1.5px solid var(--cx-rule)}
.tw-world[data-look='constructivist'] .tk-confirm{border:2px solid var(--cx-rule);background:var(--surface)}
.tw-world[data-look='constructivist'] .tk-btn.on{background:var(--cx-block);color:var(--cx-block-ink)}
</style>

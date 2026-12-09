<script setup lang="ts">
/*
 * 放映一小节的示意，只按状态画（脚本在 lesson-present.ts）：盖住整个窗口，书页一屏一页竖着排，翻页往上滑；
 * 工具条平时收在顶边外面，滑下来时和平时那一条一样，多一颗「阅读助手」。
 */
import AppIcon from '../components/AppIcon.vue'
import InkIcon from '../components/ink/InkIcon.vue'
import type { PresentScene } from './lesson-present'

defineProps<{ present: PresentScene }>()
/* 第 87–89 页：87 页和平时书页上的开头一样。 */
const PAGES = [
  { no: 87, head: '第 5 章 · 特征值', title: '5.1 特征值与特征向量', lines: ['设 A 是一个 n 阶方阵。上一章我们把 A 看作一次线性变换：它把空间里的每个向量送到另一个向量，方向和长度一般都会改变。', '若存在非零向量 v 使得 Av = λv，则称 λ 为 A 的特征值，v 为属于 λ 的特征向量。换句话说，A 作用在 v 上的效果只是一次伸缩。', 'det(A − λI) = 0', '上式称为 A 的特征方程。由定理 4.6，它是关于 λ 的 n 次多项式方程，在复数范围内恰有 n 个根（重根按重数计）。求出每个 λ 之后，再解齐次方程组 (A − λI)v = 0，就得到对应的特征向量。', '属于不同特征值的特征向量线性无关。这一点在后面讨论对角化时会反复用到：若 n 阶方阵有 n 个线性无关的特征向量，它就相似于一个对角矩阵。', '定理 5.2　实对称矩阵的特征值都是实数，属于不同特征值的特征向量相互正交。', '例 1　求矩阵 A 的特征值与特征向量。先写出特征多项式并因式分解，得到 λ₁ = 2，λ₂ = 5；再分别代回齐次方程组，各取一个基础解。'] },
  { no: 88, head: '5.1 特征值与特征向量', title: '', lines: ['例 2　设 A 的特征值为 1、2、3，求 A² − 2A 的全部特征值。把 A 换成 λ 代入即可：λ² − 2λ 依次为 −1、0、3。', '例 3　设 A 的第一行为 (2, 1)，第二行为 (1, 2)，求 A 的特征值与特征向量。', '解　特征方程 det(A − λI) = (2 − λ)² − 1 = 0，得 λ₁ = 1，λ₂ = 3。', '对 λ₁ = 1，解 (A − I)v = 0，得 v₁ = (1, −1)ᵀ；对 λ₂ = 3，解 (A − 3I)v = 0，得 v₂ = (1, 1)ᵀ。', '注　特征向量乘以任意非零常数仍是特征向量，所以通常只写一个代表。同一个特征值的特征向量，连同零向量一起，构成一个子空间，叫作特征子空间。', '特征子空间的维数称为这个特征值的几何重数；它在特征方程里作为根的重数称为代数重数。几何重数总不超过代数重数。', '例 4　设 A 的第一行为 (1, 1)，第二行为 (0, 1)。λ = 1 是二重根，但 (A − I)v = 0 只有一个线性无关的解，几何重数是 1。'] },
  { no: 89, head: '5.1 特征值与特征向量', title: '', lines: ['定理 5.1　设 λ₁, …, λₘ 是 A 的互不相同的特征值，v₁, …, vₘ 是对应的特征向量，则 v₁, …, vₘ 线性无关。', '证明　对 m 用归纳法。m = 1 时 v₁ ≠ 0，结论成立；设 m − 1 时成立，再看 m 个的情形。', '设 k₁v₁ + … + kₘvₘ = 0。两边左乘 A，得 k₁λ₁v₁ + … + kₘλₘvₘ = 0；再从中减去 λₘ 乘原式，vₘ 那一项消去，由归纳假设各系数为零。', '因为各 λ 互不相同，所以 k₁ = … = kₘ₋₁ = 0，代回原式又得 kₘ = 0。', '推论　n 阶方阵若有 n 个互不相同的特征值，则它可以对角化。', '习题　1. 求下列矩阵的特征值与特征向量。2. 证明：A 与 Aᵀ 有相同的特征值。3. 若 A² = A，A 的特征值只能是 0 或 1。'] },
]
</script>

<template>
  <Transition name="tp-show">
    <div v-if="present.on" class="tp-stage">
      <div class="tp-pages" :style="{ translate: `0 ${-present.page * 800}px` }">
        <article v-for="(item, index) in PAGES" :key="item.no" class="tp-page" :style="{ top: `${index * 800}px` }">
          <small>{{ item.head }}</small>
          <h1 v-if="item.title">{{ item.title }}</h1>
          <p v-for="line in item.lines" :key="line" :class="{ math: line.startsWith('det') }">{{ line }}</p>
          <i class="tp-no">{{ item.no }}</i>
        </article>
      </div>
      <!-- 放映时的工具条：平时收在顶边外，鼠标推到顶边滑下来。 -->
      <div class="tp-bar" :class="{ shown: present.bar }">
        <span class="tp-tb"><AppIcon name="list" :size="15" /><em>目录</em></span>
        <span class="tp-page-ctl"><i>‹</i><b>{{ PAGES[present.page]!.no }}</b><small>/ 312</small><i>›</i></span>
        <span class="tp-zoom"><i>−</i><b>100%</b><i>＋</i></span>
        <span class="tp-tb"><AppIcon name="crop" :size="15" /><em>框选</em></span>
        <span class="tp-tb"><InkIcon name="markup" :size="15" /><em>标记</em></span>
        <span class="tp-tb on"><AppIcon name="present" :size="15" /></span>
        <span class="tp-tb"><AppIcon name="doc" :size="15" /></span>
        <span class="tp-tb"><AppIcon name="sparkle" :size="15" /><em>阅读助手</em></span>
        <span class="tp-tb tp-ref"><svg width="15" height="15" viewBox="0 0 24 24"><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.2" /><rect x="5.6" y="10.6" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 10.4 13.3)" /><rect x="8.8" y="8" width="9.6" height="5.4" rx="2.7" transform="rotate(-45 13.6 10.7)" /></svg></span>
        <span class="tp-search"><AppIcon name="search" :size="13" />搜索本文…</span>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/* 全屏：盖住顶栏、侧栏、助手栏，底色是阅读区的底色。 */
.tp-stage{position:absolute;inset:0;z-index:20;overflow:hidden;background:var(--tw-bg)}
.tp-show-enter-active{transition:opacity .45s var(--ease-out),scale .5s var(--ease-out)}
.tp-show-leave-active{transition:opacity .35s var(--ease-soft)}
.tp-show-enter-from{opacity:0;scale:1.03}
.tp-show-leave-to{opacity:0}
/* 一屏一页：页高等于屏高，翻页往上滑一整页。 */
.tp-pages{position:absolute;inset:0;transition:translate .55s var(--ease-out)}
.tp-page{position:absolute;left:50%;width:566px;height:800px;padding:58px 64px;background:#fffefb;color:#23252b;box-shadow:0 0 0 1px rgb(0 0 0 / .05),0 10px 40px -20px rgb(0 0 0 / .3);font:15px/1.95 Georgia,'Source Han Serif SC','Noto Serif CJK SC','Songti SC',SimSun,serif;translate:-50% 0}
.tp-page small{display:block;color:#8a8d96;font-size:11.5px;letter-spacing:.12em}
.tp-page h1{margin:6px 0 16px;font-size:23px;font-weight:600;line-height:1.4}
.tp-page p{margin-bottom:12px;text-align:justify}
.tp-page p:first-of-type{margin-top:12px}
.tp-page h1+p{margin-top:0}
.tp-page .math{margin:18px 0;font-size:16px;font-style:italic;letter-spacing:.04em;text-align:center}
.tp-no{position:absolute;left:0;right:0;bottom:30px;color:#8a8d96;font-size:12px;font-style:normal;text-align:center}
.tw-world.dark .tp-page,:root[data-theme='dark'] .tw-world:not(.forced) .tp-page{background:#1f2023;color:#dcdde1;box-shadow:0 0 0 1px rgb(255 255 255 / .05)}
.tw-world.dark .tp-page small,.tw-world.dark .tp-no,:root[data-theme='dark'] .tw-world:not(.forced) .tp-page small,:root[data-theme='dark'] .tw-world:not(.forced) .tp-no{color:#8f929a}

/* 工具条：和平时那一条一样，贴着顶边，收起时整条藏到上面。 */
.tp-bar{position:absolute;left:8px;right:8px;top:8px;display:flex;align-items:center;gap:2px;height:42px;padding:0 6px;border:1px solid var(--glass-outline);border-radius:calc(var(--tw-radius) - 6px);background:var(--surface);box-shadow:0 10px 30px -18px rgb(0 0 0 / .4);color:var(--secondary);font-size:12px;opacity:0;translate:0 calc(-100% - 12px);transition:translate .3s var(--ease-soft),opacity .3s var(--ease-soft)}
.tp-bar.shown{opacity:1;translate:0 0}
.tp-tb{display:flex;flex:none;align-items:center;gap:5px;height:28px;padding:0 7px;border-radius:8px;white-space:nowrap}
.tp-tb em{color:var(--ink);font-style:normal;font-weight:600}
.tp-tb.on{background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent)}
.tp-page-ctl{display:flex;flex:none;align-items:center;gap:5px;padding:0 4px;color:var(--muted);font-variant-numeric:tabular-nums}
.tp-page-ctl i{padding:0 4px;font-size:15px;font-style:normal;line-height:1}
.tp-page-ctl b{min-width:36px;height:24px;padding:0 6px;border-radius:7px;background:color-mix(in srgb,var(--ink) 6%,transparent);color:var(--ink);font-weight:600;line-height:24px;text-align:center}
.tp-page-ctl small{font-size:11px}
.tp-zoom{display:flex;flex:none;align-items:center;gap:2px;height:28px;padding:0 2px;border-radius:8px;background:color-mix(in srgb,var(--ink) 5%,transparent);color:var(--muted);font-variant-numeric:tabular-nums}
.tp-zoom i{padding:0 7px;font-style:normal;opacity:.5}
.tp-zoom b{min-width:40px;font-weight:600;text-align:center}
.tp-ref{margin-left:auto}
.tp-ref svg{fill:none;stroke:currentColor;stroke-width:1.65}
.tp-search{display:flex;flex:0 1 200px;align-items:center;gap:6px;min-width:96px;height:28px;padding:0 10px;color:var(--muted)}
.tp-search svg{opacity:.6}
.tw-world[data-look='sketch'] .tp-bar{border-width:1.5px}
.tw-world[data-look='constructivist'] .tp-bar{border-color:var(--cx-hair);background:var(--cx-paper);box-shadow:none}
.tw-world[data-look='constructivist'] .tp-tb.on{background:var(--cx-block);color:var(--cx-block-ink)}
.tw-world[data-look='constructivist'] .tp-page{box-shadow:0 0 0 1px rgb(22 20 18 / .1)}
</style>

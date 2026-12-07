<script setup lang="ts">
// 加载动画：构成主义的圆、红楔、杆与方块，三段轮播（红楔 → 拼合 → 旋杆），一轮 6 s，每段约 2 s。
// 一段的收尾姿势直接流进下一段的起手，不切换、不跳帧：
//   红楔：红楔沿对角线刺进大圆，把圆顶开半步；
//   拼合：圆缩小、红楔退后，杆和方块从圆后滑出，四件拼成一个 X，再沿对角线散到四边、顺时针挪一格重新拼合；
//   旋杆：圆滑到正中变成圆盘，杆藏到盘后变长，红楔没入盘后；杆逆时针转过一条对角线，小方块顺时针绕行；
//   然后圆盘滑回右上、杆和方块没入圆后，红楔从盘后退出来，回到红楔的起手。
// 只用 HTML 块（圆角做圆、clip-path 做楔，都不动），只对 transform 与 opacity 写 CSS 关键帧：
// 这样动画在合成器线程上跑，打开 PDF、建引用索引把主线程占满时照样流畅。不用 SVG 子元素动画，也不用 JS 计时。
// 颜色跟随主题：圆和方块用 --ink，楔和杆用 --accent。
// 设计网格是 64 × 64，整体按 size 缩放；小于 32 px（工具栏）时杆和楔加厚、方块放大，
// 旋杆那段去掉小方块（淡出），杆拉长加粗、清楚地横穿圆盘，16 px 下仍认得出。
withDefaults(defineProps<{ size?: number }>(), { size: 64 })
</script>

<template>
  <span class="geo-loader" :class="{ 'gl-small': size < 32 }" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <span class="gl-stage" :style="{ transform: `scale(${size / 64})` }"><i class="gl-bar" /><i class="gl-orbit"><i class="gl-square" /></i><i class="gl-wedge" /><i class="gl-circle" /></span>
  </span>
</template>

<style scoped>
/* 部件按叠放次序排列：杆最底，方块、楔居中，圆在最上面（楔尖、杆和方块都能没入圆后）。
   每个部件静止时摆在网格中心 (32, 32)，关键帧里的 translate 就是它离中心的位移；小方块套在 .gl-orbit 里，旋杆那段靠它绕圆心转。
   关键帧的时刻：0–0.8 s 红楔刺入，1.05–1.75 s 过渡到拼合，2.05–3.4 s 散开再拼合，3.65–4.3 s 过渡到旋杆，4.4–5.25 s 旋转，5.4–6 s 回到红楔。 */
.geo-loader{position:relative;display:inline-block;flex:none;vertical-align:middle;pointer-events:none;--gl-ink:var(--ink);--gl-accent:var(--accent)}
.gl-stage{position:absolute;left:0;top:0;width:64px;height:64px;transform-origin:0 0}
.gl-stage i{position:absolute;display:block}
.gl-orbit{left:0;top:0;width:64px;height:64px;animation:gl-orbit 6s linear infinite}
.gl-bar{left:13px;top:29.25px;width:38px;height:5.5px;background:var(--gl-accent);animation:gl-bar 6s linear infinite}
.gl-square{left:26.5px;top:26.5px;width:11px;height:11px;background:var(--gl-ink);animation:gl-square 6s linear infinite}
.gl-wedge{left:19px;top:25.5px;width:26px;height:13px;background:var(--gl-accent);clip-path:polygon(0 0,100% 50%,0 100%);animation:gl-wedge 6s linear infinite}
.gl-circle{left:18px;top:18px;width:28px;height:28px;border-radius:50%;background:var(--gl-ink);animation:gl-circle 6s linear infinite}
/* 小尺寸（工具栏）：杆和楔加厚、方块放大，16 px 下仍是同样的形状；旋杆那段去掉小方块，杆拉长加粗横穿圆盘。 */
.gl-small .gl-bar{left:14.5px;top:27.5px;width:35px;height:9px;animation-name:gl-bar-sm}
.gl-small .gl-orbit{animation:gl-orbit 6s linear infinite,gl-orbit-fade 6s linear infinite}
.gl-small .gl-circle{left:20px;top:20px;width:24px;height:24px}
.gl-small .gl-square{left:25px;top:25px;width:14px;height:14px}
.gl-small .gl-wedge{left:19px;top:24px;width:26px;height:16px}
@keyframes gl-circle{
  0%{transform:translate(9px,-9px) scale(1)}
  8.5%{transform:translate(9px,-9px) scale(1);animation-timing-function:cubic-bezier(0.2,0.6,0.35,1)}
  13.33%{transform:translate(10.41px,-10.41px) scale(1)}
  17.5%{transform:translate(10.41px,-10.41px) scale(1);animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  29.17%{transform:translate(10px,-10px) scale(0.64)}
  34.17%{transform:translate(10px,-10px) scale(0.64);animation-timing-function:cubic-bezier(0.4,0,0.5,1)}
  45%{transform:translate(20px,0px) scale(0.64);animation-timing-function:cubic-bezier(0.45,0,0.25,1)}
  56.67%{transform:translate(10px,10px) scale(0.64)}
  60.83%{transform:translate(10px,10px) scale(0.64);animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  71.67%{transform:translate(0px,0px) scale(0.79)}
  90%{transform:translate(0px,0px) scale(0.79);animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  100%{transform:translate(9px,-9px) scale(1)}
}
@keyframes gl-wedge{
  0%{transform:translate(-16.46px,16.46px) rotate(315deg) scale(1);opacity:1;animation-timing-function:cubic-bezier(0.55,0,0.25,1)}
  13.33%{transform:translate(-5.14px,5.14px) rotate(315deg) scale(1);opacity:1}
  17.5%{transform:translate(-5.14px,5.14px) rotate(315deg) scale(1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  29.17%{transform:translate(-10px,10px) rotate(315deg) scale(0.62);opacity:1}
  34.17%{transform:translate(-10px,10px) rotate(315deg) scale(0.62);opacity:1;animation-timing-function:cubic-bezier(0.4,0,0.5,1)}
  45%{transform:translate(-20px,0px) rotate(360deg) scale(0.62);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.25,1)}
  56.67%{transform:translate(-10px,-10px) rotate(405deg) scale(0.62);opacity:1}
  60.83%{transform:translate(-10px,-10px) rotate(405deg) scale(0.62);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  70%{transform:translate(0px,0px) rotate(405deg) scale(0.3);opacity:0}
  73.33%{transform:translate(0px,0px) rotate(405deg) scale(0.3);opacity:0;animation-timing-function:cubic-bezier(0.45,0,0.55,1)}
  86.67%{transform:translate(0px,0px) rotate(315deg) scale(0.3);opacity:0}
  90%{transform:translate(0px,0px) rotate(315deg) scale(0.3);opacity:0;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  100%{transform:translate(-16.46px,16.46px) rotate(315deg) scale(1);opacity:1}
}
@keyframes gl-bar{
  0%{transform:translate(9px,-9px) rotate(405deg) scale(0.3,1);opacity:0}
  17.5%{transform:translate(9px,-9px) rotate(405deg) scale(0.3,1);opacity:0;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  29.17%{transform:translate(-10px,-10px) rotate(405deg) scale(0.55,1);opacity:1}
  34.17%{transform:translate(-10px,-10px) rotate(405deg) scale(0.55,1);opacity:1;animation-timing-function:cubic-bezier(0.4,0,0.5,1)}
  45%{transform:translate(0px,-20px) rotate(450deg) scale(0.55,1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.25,1)}
  56.67%{transform:translate(10px,-10px) rotate(495deg) scale(0.55,1);opacity:1}
  60.83%{transform:translate(10px,-10px) rotate(495deg) scale(0.55,1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  71.67%{transform:translate(0px,0px) rotate(495deg) scale(1);opacity:1}
  73.33%{transform:translate(0px,0px) rotate(495deg) scale(1);opacity:1;animation-timing-function:cubic-bezier(0.5,0,0.3,1)}
  87.5%{transform:translate(0px,0px) rotate(405deg) scale(1);opacity:1}
  90%{transform:translate(0px,0px) rotate(405deg) scale(1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  100%{transform:translate(9px,-9px) rotate(405deg) scale(0.3,1);opacity:0}
}
@keyframes gl-orbit{
  0%{transform:rotate(90deg);animation-timing-function:cubic-bezier(0.45,0,0.55,1)}
  13.33%{transform:rotate(0deg)}
  73.33%{transform:rotate(0deg);animation-timing-function:cubic-bezier(0.5,0,0.3,1)}
  87.5%{transform:rotate(90deg)}
  100%{transform:rotate(90deg)}
}
@keyframes gl-square{
  0%{transform:translate(-12px,-12px) rotate(180deg) scale(0.3);opacity:0;animation-timing-function:cubic-bezier(0.45,0,0.55,1)}
  13.33%{transform:translate(20px,20px) rotate(90deg) scale(0.4);opacity:0}
  17.5%{transform:translate(20px,20px) rotate(90deg) scale(0.4);opacity:0;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  29.17%{transform:translate(10px,10px) rotate(90deg) scale(1);opacity:1}
  34.17%{transform:translate(10px,10px) rotate(90deg) scale(1);opacity:1;animation-timing-function:cubic-bezier(0.4,0,0.5,1)}
  45%{transform:translate(0px,20px) rotate(135deg) scale(1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.25,1)}
  56.67%{transform:translate(-10px,10px) rotate(180deg) scale(1);opacity:1}
  62.5%{transform:translate(-10px,10px) rotate(180deg) scale(1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  73.33%{transform:translate(-17.68px,-17.68px) rotate(180deg) scale(0.6);opacity:1}
  90%{transform:translate(-17.68px,-17.68px) rotate(180deg) scale(0.6);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  96.67%{transform:translate(-12px,-12px) rotate(180deg) scale(0.3);opacity:0}
  100%{transform:translate(-12px,-12px) rotate(180deg) scale(0.3);opacity:0}
}
@keyframes gl-bar-sm{
  0%{transform:translate(9px,-9px) rotate(405deg) scale(0.3,1);opacity:0}
  17.5%{transform:translate(9px,-9px) rotate(405deg) scale(0.3,1);opacity:0;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  29.17%{transform:translate(-10px,-10px) rotate(405deg) scale(0.55,1);opacity:1}
  34.17%{transform:translate(-10px,-10px) rotate(405deg) scale(0.55,1);opacity:1;animation-timing-function:cubic-bezier(0.4,0,0.5,1)}
  45%{transform:translate(0px,-20px) rotate(450deg) scale(0.55,1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.25,1)}
  56.67%{transform:translate(10px,-10px) rotate(495deg) scale(0.55,1);opacity:1}
  60.83%{transform:translate(10px,-10px) rotate(495deg) scale(0.55,1);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  71.67%{transform:translate(0px,0px) rotate(495deg) scale(1.49,1.33);opacity:1}
  73.33%{transform:translate(0px,0px) rotate(495deg) scale(1.49,1.33);opacity:1;animation-timing-function:cubic-bezier(0.5,0,0.3,1)}
  87.5%{transform:translate(0px,0px) rotate(405deg) scale(1.49,1.33);opacity:1}
  90%{transform:translate(0px,0px) rotate(405deg) scale(1.49,1.33);opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  100%{transform:translate(9px,-9px) rotate(405deg) scale(0.3,1);opacity:0}
}
@keyframes gl-orbit-fade{
  0%{opacity:1}
  60.83%{opacity:1;animation-timing-function:cubic-bezier(0.45,0,0.2,1)}
  70.83%{opacity:0}
  97.5%{opacity:0}
  100%{opacity:1}
}
@media (prefers-reduced-motion:reduce){
  :root .geo-loader .gl-stage i{animation:none!important}
  :root .geo-loader .gl-circle{transform:translate(9px,-9px) scale(1)}
  :root .geo-loader .gl-wedge{transform:translate(-6.56px,6.56px) rotate(315deg) scale(1)}
  :root .geo-loader :is(.gl-bar,.gl-square){opacity:0}
}
</style>

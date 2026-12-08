// 现场版：在应用脚本之前同步执行。
// 1. 隐藏首次使用的教程；2. 只在「暖色极简」底子上挂 data-cx="a"（原型样式都以它为前缀），
//    在设置里换成别的风格时自动摘掉，不会出现半套构成主义；3. 让原型样式表始终排在 <head> 最后。
(() => {
  try { if (!localStorage.getItem('tour.v1')) localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {}
  const root = document.documentElement
  const sync = () => {
    const on = root.dataset.style === 'warm'
    if (on && root.dataset.cx !== 'a') root.dataset.cx = 'a'
    else if (!on && 'cx' in root.dataset) delete root.dataset.cx
  }
  // 阅读视图开关（第七轮）：?cxr=0|tx（0 = 原，tx = 印张），记在本机，默认印张。
  // 以前存下的 1 / 2（第五、六轮的 R-1 / R-2，已去掉）也当作印张。
  try {
    const param = new URLSearchParams(location.search).get('cxr')
    if (param === '0' || param === 'tx') localStorage.setItem('cx.live.cxr', param)
    root.dataset.cxr = localStorage.getItem('cx.live.cxr') === '0' ? '0' : 'tx'
  } catch { root.dataset.cxr = 'tx' }
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-style'] })
  sync()
  const keepLast = () => {
    const style = document.getElementById('cx-proto')
    if (style && document.head.lastElementChild !== style && document.head.lastElementChild?.id !== 'cx-proto') {
      // 只有样式表（link/style）插在它后面时才挪，脚本不管。
      const after = [...document.head.children].slice([...document.head.children].indexOf(style) + 1)
      if (after.some(node => node.matches('link[rel~="stylesheet"], style'))) document.head.append(style)
    }
  }
  const start = () => { keepLast(); new MutationObserver(keepLast).observe(document.head, { childList: true }) }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start()
})()

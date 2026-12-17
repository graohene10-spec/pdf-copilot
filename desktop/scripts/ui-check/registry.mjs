// 统一入口 scripts/ui-check.mjs 跑的界面检查清单。加新检查就在这里加一项。
// 每项：
//   name    入口里用的名字（也可以用文件名点名）
//   file    scripts/ 下的脚本
//   what    查什么（一句话）
//   slow    true：耗时长，--quick 时跳过
//   kind    'check'（默认，有通过数）| 'measure'（只量测，不判通过）| 'shots'（只出截图，看它能不能跑完）
//   optional 只拍图 / 只量、不判通过的：默认不跑，点名才跑（写原因）
//   manual  在浏览器预览里测不了的原因：默认不跑，入口只列出来、说怎么手动跑
//   args    ({ out, port, model, model2 }) => 命令行参数；env 同理返回额外的环境变量（端口、输出目录另外都用 UI_CHECK_* 给）
//   result  读结果的方式，见 ui-check.mjs 的 READERS
//   minutes 超时（分钟），默认 20
export const CHECKS = [
  { name: 'web-assistant', file: 'web-assistant-ui-check.mjs', what: '网页助手：预热、早显示、分段键盘切换、窄栏与高对比度、减少动效、底色、三站复用与淘汰、跨站主机名、设置、清理、书签气泡与悬停预览避让、布局让位、选区粘贴与内置对话隔离' },
  { name: 'web-assistant-overlays', file: 'web-assistant-ui-check.mjs', what: '顶栏气泡居中，书签气泡与悬停预览避开网页槽', optional: '完整网页助手检查已包含', args: () => ['--overlays'] },
  { name: 'browser-pdf-settings', file: 'browser-pdf-settings-ui-check.mjs', what: '浏览器 PDF 设置：登记草稿、取消与恢复、打开目录、五种风格安装步骤、键盘复制扩展页地址、失败提示、扩展弹窗深浅色和键盘' },
  { name: 'browser-pdf', file: 'browser-pdf-ui-check.mjs', what: '浏览器 PDF：启动收件、就绪回执、临时提示、转正重试、助手连续回答、坏件和重开清理' },
  { name: 'markdown-safety', file: 'markdown-safety-ui-check.mjs', what: 'Markdown 源码切换、助手和草稿图片、Mermaid SVG、草稿外链' },
  { name: 'temporary-storage', file: 'temporary-storage-ui-check.mjs', what: '临时文档存储：旧库兼容、混批查重、转正、并发删除、桌面命令参数' },
  { name: 'temporary-lifecycle', file: 'temporary-lifecycle-ui-check.mjs', what: '临时文档运行时：启动清理、七天期限、共享记录和备份、转正、外送打开' },
  { name: 'temporary-group', file: 'temporary-group-ui-check.mjs', what: '临时组折叠、筛选、重开、同书副签、标签与组内加入文档库、直接删除' },
  { name: 'temporary-import', file: 'temporary-import-ui-check.mjs', what: '导入方式、选取与拖入、批量提示、八秒计时、双向切换与应用外送' },
  // ---- 新的检查（各自有逐项的报告） ------------------------------------------------------------------
  { name: 'graph', file: 'graph-ui-check.mjs', what: '命题关系图：总结、切图、跳转前、文档库重开与并排跳转，铅笔草稿和构成主义', result: 'report' },
  { name: 'graph-perf', file: 'graph-perf-check.mjs', what: '命题关系图：聚焦章 200 节点、其余 2400 点，转动五秒的帧间隔和长任务', result: 'report' },
  { name: 'group-fold', file: 'group-fold-ui-check.mjs', what: '文档库分组折叠：五种风格、深浅、卡片与列表、键盘焦点、筛选、重载、框选和拖排', args: c => [c.out, String(c.port)], result: 'report' },
  { name: 'group-grid', file: 'group-grid-ui-check.mjs', what: '分组后卡片换行、键盘排序、跨行拖排与框选、窄窗、减少动效、高对比度', args: c => [c.out, String(c.port)], result: 'report' },
  { name: 'assistant-keys', file: 'assistant-keys-ui-check.mjs', what: '阅读助手：↑↓ 翻发过的问题、双击问题进编辑、Esc 停回答（和放映 / 全屏的先后）、回答下面三颗按钮', args: c => [c.out], result: 'assistant-keys' },
  { name: 'pdf-toc', file: 'pdf-toc-ui-check.mjs', what: '没有书签的 PDF 认出目录：状态、目录面板、跳转、当前章节', result: 'report' },
  { name: 'md-links', file: 'md-links-ui-check.mjs', what: 'Markdown 书内链接：按钮三种状态、下划线、悬停预览、钉住 / 拖动、点引用跳过去', result: 'checks-json:md-links-ui-check.json' },
  { name: 'peek-follow', file: 'peek-follow-ui-check.mjs', what: '钉住的预览小窗跟着书页走：滚动、缩放、切换停在屏幕上、拖动、放映、切回文档库（1280×800）', result: 'checks-json:peek-follow-ui-check.json' },
  { name: 'peek-follow-2576', file: 'peek-follow-ui-check.mjs', what: '同上，主人的大窗口 2576×1378', args: () => ['size=2576x1378'], result: 'checks-json:peek-follow-ui-check.json' },
  { name: 'peek-present', file: 'peek-present-ui-check.mjs', what: '钉住的预览小窗 × 缩略图栏 / 放映（1280×800 和 2576×1378）', args: c => [`port=${c.port}`, `out=${c.out}`], result: 'passed-failed:peek-present.json' },
  { name: 'present-rail', file: 'present-rail-ui-check.mjs', what: '放映时的页面缩略图栏：600 页、只画附近的小图、键盘翻页、冷跳、混合页尺寸、各风格截图', slow: true, args: c => [c.out], result: 'report' },
  { name: 'cross-check', file: 'feature-interactions-ui-check.mjs', what: '几条功能合在一起的交叉情况：Esc 的先后、方向键、目录 × 放映、封面进放映、钉住卡片 × 助手、翻译栏', slow: true, minutes: 30, args: c => [`port=${c.port}`, `model=${c.model}`, `out=${c.out}`], result: 'cross-check' },
  { name: 'constructivist', file: 'constructivist-ui-check.mjs', what: '构成主义风格：设置卡片、背景、减少动效、PDF / Markdown、动效、预览小窗，含整轮对比度', slow: true, minutes: 45, args: c => [c.out], result: 'report' },
  { name: 'cx-loops', file: 'cx-loops-ui-check.mjs', what: '构成主义背景画面轮换：每个画面、对比度、画布、回到文档库、计时、设置、减少动效、被遮住时停', slow: true, minutes: 45, args: c => [c.out], result: 'report' },
  { name: 'tour-audit', file: 'tour-audit.mjs', what: '使用教程的动画：每次点击光标落在目标上、拍数对、字幕不出画', slow: true, minutes: 30, result: 'tour-audit' },
  { name: 'library-states', file: 'library-states-check.mjs', what: '文档库几种状态（列表行尾星标 / 移除、卡片分组名）逐个风格量一遍、截一遍', kind: 'measure', optional: '只量测、截图，不判通过', args: c => [c.out, String(c.port)], result: 'measure' },
  { name: 'shots', file: 'library-reading-shots.mjs', what: '按主人的真实用法拍一套截图（大窗口、三十份文档、分组），出图给人看', kind: 'shots', optional: '只拍图给人看', minutes: 30, args: c => [`port=${c.port}`, `model=${c.model}`, `out=${c.out}`], result: 'shots' },
  { name: 'shots-182', file: 'shots-182.mjs', what: '0.10.182 分组、临时文档、导入提示、设置和阅读助手（2576×1378）', kind: 'shots', optional: '只拍图给人看', result: 'shots' },
  { name: 'shots-183', file: 'shots-183.mjs', what: '阅读助手切换与网页助手：构成主义深浅色各状态、窄栏、键盘焦点与其余风格（2576×1378），最小窗口顶栏（1000×680）', kind: 'shots', optional: '只拍图给人看', result: 'shots' },
  { name: 'shots-184', file: 'shots-184.mjs', what: '网页助手的顶栏和托板：五种风格、深浅、加载 / 已显示 / 失败、宽栏到最小窗口、官方图标放大图、设置里的浏览器 PDF 跳转（2576×1378）', kind: 'shots', optional: '只拍图给人看', minutes: 40, result: 'shots' },
  { name: 'groups-design', file: 'groups-design.mjs', what: '文档库分组标题：五种风格、深浅、列表与卡片、收起 / 悬停 / 焦点 / 长组名 / 临时组（2576×1378）', kind: 'shots', optional: '只拍图给人看', minutes: 30, result: 'shots' },
]

// ---- 老检查（一处不过就停；边过边记在 progress.jsonl。已知应用问题打 [known-issue] 行、退出码 2） -----------------
CHECKS.push(
  { name: 'ai-attachment', file: 'ai-attachment-ui-check.mjs', what: '阅读助手附截图：框选截图进输入框、新截图替换旧的、带图提问' },
  { name: 'ai-controls', file: 'ai-controls-ui-check.mjs', what: '阅读助手的设置：同时提问上限、取消设置不写入、空白助手页、Codex 模型列表' },
  { name: 'ai-conversation', file: 'ai-conversation-ui-check.mjs', what: '对话操作：重新生成、分支、编辑、同一文档的几段对话、答完时不在屏幕上的提示' },
  { name: 'ai-pane-actions', file: 'ai-pane-actions-check.mjs', what: '阅读助手面板的操作和最小窗口（1000×680）下的顶栏布局' },
  { name: 'ai-r7', file: 'ai-r7-ui-check.mjs', what: '阅读助手的问候语、占位字、模型抽屉、文档上下文开关、猜你想问、思考那一行' },
  { name: 'ai-ui', file: 'ai-ui-check.mjs', what: '阅读助手的基本流程：打开文档、提问、收到回答（模型请求在页内应答，不出本机）' },
  { name: 'capture-quick', file: 'capture-quick-ui-check.mjs', what: '框选快捷提问：松手就出提问卡片、气泡发问、转到阅读助手、截图移除' },
  { name: 'release-ui-review', file: 'release-ui-review-check.mjs', what: '发版前回归：设置里阅读助手模型下拉、Codex 登录检查等' },
  { name: 'r11', file: 'r11-ui-check.mjs', what: '第 11 轮：问题轨道、历史菜单、输入框占位字、阅读区搜索框、移动玻璃滑块时设置让开' },
  { name: 'r12', file: 'r12-ui-check.mjs', what: '第 12 轮：框选提问卡片先于截图编码出现、Esc 留住截图、输入框加图（按钮、粘贴）随问题发出' },
  { name: 'r14', file: 'r14-ui-check.mjs', what: '第 14 轮：暖色极简和铅笔草稿两种风格：关掉玻璃、自带字体、界面文字一行放下、草稿的回答字体可选' },
  { name: 'folder-capture-preview', file: 'folder-capture-preview.mjs', what: '文件夹标签条和框选光标的预览图，外加标签条的键盘操作（End 等）' },
  { name: 'drop-wheel', file: 'drop-wheel-ui-check.mjs', what: '拖文件进来、滚轮：普通滚轮不被拦，Ctrl+滚轮被页面接住而且不改阅读缩放' },
  { name: 'fullscreen-search', file: 'fullscreen-search-ui-check.mjs', what: '全屏时的阅读区搜索：结果、跳转，Esc 第一下离开搜索框、第二下清空（只跑浏览器模式）' },
  { name: 'markdown-search', file: 'markdown-search-ui-check.mjs', what: 'Markdown 搜索：高亮、跳转、不改动公式 / 链接 / 文档 DOM，Esc 两下清空' },
  { name: 'outline', file: 'outline-check.mjs', what: '大纲栏的本地操作：拖动换次序、右键安排、减号删除' },
  { name: 'pdf-hscroll-dark', file: 'pdf-hscroll-dark-ui-check.mjs', what: 'PDF 放大后横向滚动、点滚动条轨道跳过去，深色模式的色调映射' },
  { name: 'pdf-ink', file: 'pdf-ink-ui-check.mjs', what: 'PDF 手写标记：画、擦、撤销，适应宽度后位置不偏，刷新后还在' },
  { name: 'pdf-bookmark', file: 'pdf-bookmark-ui-check.mjs', what: '页高不同的 PDF 首次跨页跳书签，页码和页内位置准确' },
  { name: 'pdf-search', file: 'pdf-search-ui-check.mjs', what: 'PDF 搜索：PDF.js 文字层上的高亮、跳转，Esc 两下清空' },
  { name: 'reader-fit', file: 'reader-fit-check.mjs', what: '面板开合时 PDF 缩到放得下、收起后回到读者自己的比例，最小窗口' },
  { name: 'reader-render', file: 'reader-render-check.mjs', what: 'PDF 重画：面板开合时画面不断不黑、快速连点、交错开合、缩放的像素预算、重画失败保留内容（只跑浏览器模式）' },
  { name: 'reader-tabs-cache', file: 'reader-tabs-cache-check.mjs', what: '标签切换时阅读器保留（KeepAlive），收起的阅读器每页像素上限' },
  { name: 'same-book', file: 'same-book-ui-check.mjs', what: '同一本书在旁边再开一份、关掉其中一份' },
  { name: 'split-view', file: 'split-view-ui-check.mjs', what: '并排阅读（右键菜单「并排阅读…」）和浮动的阅读位置小圆环' },
  { name: 'r13', file: 'r13-ui-check.mjs', what: '双页阅读：页面视图切到双页（可单放封面）、适应宽度、跳到右页落在那一行、刷新后记得' },
  { name: 'glass-background', file: 'glass-background-ui-check.mjs', what: '液态玻璃的背景图：导入图片、草稿撤回、透明度存下来' },
  { name: 'glass-contrast', file: 'glass-contrast-ui-check.mjs', what: '液态玻璃上传背景图后，前景字色按底图自动调整，对比度够' },
  { name: 'glass-shape', file: 'glass-shape-ui-check.mjs', what: '液态玻璃各部件的形状、悬停和选中状态、空文档库的加入按钮' },
  { name: 'liquid-glass', file: 'liquid-glass-ui-check.mjs', what: '液态玻璃的悬停、键盘和对话框交互' },
  { name: 'settings', file: 'settings-ui-check.mjs', what: '设置：只存改过的、取消 / Esc / 点遮罩回滚（先确认「放弃改动？」）、AI 服务和 Key 不进 localStorage' },
  { name: 'theme-sync', file: 'theme-sync-ui-check.mjs', what: '自定义照片底图上切换深浅色：每个玻璃部件跟着变，反复切换、重新打开后也对' },
  { name: 'tabs', file: 'tabs-ui-check.mjs', what: '文档标签页和几份文档同时提问：截图预览、同时提问上限、「2 进行中」（只跑浏览器模式）' },
  { name: 'white-ripple-preview', file: 'white-ripple-preview.mjs', what: '「素白」底板浅色主题的白色水波纹预览图' },
  { name: 'r8', file: 'r8-ui-check.mjs', what: '第 8 轮：玻璃可读性设置和折射、卡片菜单换封面、标记快捷键、全屏收起顶栏、PDF 跟着侧栏逐帧缩放、不读书页像素' },
  { name: 'r9', file: 'r9-ui-check.mjs', what: '第 9 轮：Markdown 整篇缩放、框选给助手、手写标记；文档库多种排序、视图开关跟主题；新标志' },
  { name: 'r10', file: 'r10-ui-check.mjs', what: '第 10 轮：书签（Alt+B、起名、跳转、删除）、玻璃排序菜单、窗口里收起顶栏成左缘细把手、阅读区边缘淡出' },
)

// ---- ui-regressions、visual-audit 和标签与阅读布局检查：检查写 report.json，截图写 findings-<section>.json ----
// ui-regressions 的脚本用位置参数：<输出目录> <端口> [假模型端口] [风格…]
const optArgs = (model = false) => c => [c.out, String(c.port), ...(model ? [String(c.model)] : [])]
CHECKS.push(
  { name: 'opt-gesture-hint', file: 'ui-regressions/gesture-hint.mjs', what: '底部的手势提醒在窗口正中，进场动画中途也是（五套风格 × 深浅 × 两种窗口）', args: optArgs(), result: 'report' },
  { name: 'opt-group-chip', file: 'ui-regressions/group-chip.mjs', what: '卡片视图里很长的分组名：截断处有省略号、不压到别的东西', args: optArgs(), result: 'report' },
  { name: 'opt-learn-ticks', file: 'ui-regressions/learn-ticks.mjs', what: '学习设置「按章节选」勾上的方框里有对勾，和总结设置一样', args: optArgs(), result: 'report' },
  { name: 'opt-md-capture-hint', file: 'ui-regressions/md-capture-hint.mjs', what: 'Markdown 框选后底下的提示写「第几行」，开关助手时位置不变', args: optArgs(), result: 'report' },
  { name: 'opt-mermaid-cjk', file: 'ui-regressions/mermaid-cjk.mjs', what: '助手回答里 Mermaid 图的中文节点，字不被裁掉', args: optArgs(true), result: 'report' },
  { name: 'opt-present-fit', file: 'ui-regressions/present-fit.mjs', what: '放映：每一页各自缩放到占满一屏、不溢出、不露出别的页，从哪一页进都一样', args: optArgs(), result: 'report' },
  { name: 'opt-present-rail', file: 'ui-regressions/present-rail.mjs', what: '放映缩略图栏：深色下照片不反相；栏变宽变窄后小图重画', args: optArgs(), result: 'report' },
  { name: 'opt-present-start', file: 'ui-regressions/present-start.mjs', what: '在页码框输入页码马上按 F5：从输入的那一页开始放映', args: optArgs(), result: 'report' },
  { name: 'opt-retry-tip', file: 'ui-regressions/retry-tip.mjs', what: '「重试（模型名）」的悬停提示收在助手栏里，不伸到阅读区上', args: optArgs(true), result: 'report' },
  { name: 'opt-side-model', file: 'ui-regressions/side-model.mjs', what: '主对话换模型后，附属对话的模型按钮和「重试」跟着换，和实际发出去的一致', args: optArgs(true), result: 'report' },
  { name: 'opt-star-replay', file: 'ui-regressions/star-replay.mjs', what: '回到文档库时已收藏的星星不再播收藏动画', args: optArgs(), result: 'report' },
  { name: 'ui-176-fixes', file: 'visual-audit/layout-check.mjs', what: '0.10.176 的几条界面小改动：卡片对齐、助手栏很窄 / 宽度记住、学习设置粗体、构成主义节号、解释卡片跟着书页、预览小窗底边渐隐、组名黑带让开星标', args: c => [c.out, 'grid', 'narrow', 'width', 'learn', 'sec', 'explain', 'peek', 'chip', `port=${c.port}`, `model=${c.model}`], result: 'report' },
  { name: 'fix-178', file: 'tabs-and-reader-layout-check.mjs', what: 'fix-178 的 5 个修复：标签条 End 焦点、中键关标签、最小窗口助手顶栏、收起目录后比例复原、页宽不一的 PDF 适应宽度时居中', args: c => [c.out, 'tabsend', 'midclose', 'topbar', 'outline', 'mixed', `port=${c.port}`, `model=${c.model}`], result: 'report' },
  { name: 'opt-md-reopen-shift', file: 'ui-regressions/md-reopen-shift.mjs', what: 'Markdown 框选、取消提问后关掉再开，阅读位置差多少（只量，没改）', kind: 'measure', optional: '只量，不判通过', args: optArgs(), result: 'report' },
  { name: 'ui-176-shoot', file: 'visual-audit/capture.mjs', what: '照主人的用法把界面拍一遍，同时量字被硬切、对比度、圆角、深色里的浅块、横向溢出（入口里只拍文档库；别的界面直接跑脚本）', kind: 'shots', optional: '只拍图、量给人看', minutes: 40, args: c => [c.out, 'library', String(c.port), String(c.model)], result: 'report' },
)

/** 在浏览器预览里测不了的：默认不跑，入口只列出来。 */
export const MANUAL = [
  { name: 'native-smoke', file: 'native-smoke.mjs', manual: '隔离调试版与 WebView2：node scripts/native-smoke.mjs build 后运行 node scripts/native-smoke.mjs run，含 browser-pdf、temporary、web-features（临时下载、权限、新窗、刷新，写入剪贴板）、web-timing（网页助手切换计时）、web-layout、capture-web（截图期间网页显隐与连续粘贴）、paste（右划截图、选区提问，写入剪贴板）；另可单跑 web-assistant（写入剪贴板）' },
  { name: 'native-ai-smoke', file: 'native-ai-smoke.mjs', manual: '要打包好的应用（会启动 release 里的 exe），连真应用的 WebView' },
  { name: 'native-controls-smoke', file: 'native-controls-smoke.mjs', manual: '要打包好的应用，会读写真应用的设置（先备份后恢复）' },
  { name: 'native-drop-check', file: 'native-drop-check.mjs', manual: '要打包好的应用，走真应用的拖放和 SQLite 导入' },
  { name: 'native-quick-prompts-smoke', file: 'native-quick-prompts-smoke.mjs', manual: '要打包好的应用，改真应用的设置（先备份后恢复）' },
  { name: 'learning-trial', file: 'learning-trial.mjs', manual: '要真模型的 key（KZ_KEY），会花钱' },
  { name: 'outline-eval', file: 'outline-eval.mjs', manual: '要一批真书：node scripts/outline-eval.mjs <书的目录>' },
]

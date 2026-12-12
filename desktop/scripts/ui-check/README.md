# 界面检查

`npm run ui-check` 统一运行浏览器预览里的界面检查。
- 每个脚本自己起一个 Vite 开发服务器，用仓库里的浏览器 mock 代替原生接口；
- 用 Playwright 开一次性的浏览器，去点界面、做断言；
- 模型请求只发给本机的假模型，不用真账号、真 key。

## 怎么跑

在 `desktop` 目录下：

```
npm run ui-check                      # 跑默认检查，含慢项
npm run ui-check -- --quick           # 跳过默认检查中的慢项
npm run ui-check -- pdf-toc md-links  # 只跑点名的
npm run ui-check -- --list            # 列出默认、点名和手动检查
```

点名后只跑指定项，即使加了 `--quick` 也会跑点名的慢项。手动检查不能通过入口点名运行。

跑完默认检查后，用下面的命令补跑截图和量测。`--resume` 会保留同一输出目录下的汇总，跳过已有结果的项目。

```
npm run ui-check -- library-states shots opt-md-reopen-shift ui-176-shoot --resume
```

可选参数：

| 参数 | 作用 |
|---|---|
| `out=目录` | 输出目录，默认 `artifacts/ui-check` |
| `ports=1700-1719` | 这一轮能用的端口段，至少 3 个。每个检查用前三个：Vite、假模型、第二个假服务 |
| `compare=上次的/ui-check.json` | 和上次的结果比，列出变了的 |
| `--resume` | 断了以后接着跑，已经有结果的跳过 |

入口的行为：
- **一个接一个跑**，不并行，免得计时类的检查互相拖慢。
- 每个检查都套上 `ui-check/offline-guard.mjs`：浏览器里非本机请求一律拦掉，也不许连已有的浏览器或应用。
- 跑完出一张汇总表（`<out>/ui-check.md`）和一份汇总 JSON（`<out>/ui-check.json`）。每个检查一行：通过数 / 总数、用时、退出码、已知应用问题几条。
- 每个检查的截图和报告放在 `<out>/<名字>/`，控制台输出放在 `<out>/<名字>.log`。
- 入口的退出码：0 全过；2 只有已知的应用问题；1 有不过的。

## 写新检查的约定

### 参数、预览和阅读操作

- 只收 `key=value` 参数的脚本可用 `ui-check/args.mjs` 的 `readCheckArgs()`，单独的键取值为 `'1'`。
- `ui-check/edge-preview.mjs` 的 `startEdgePreview(root, port, cacheDir)` 同时启动 Vite 和无头 Edge，返回 `{ server, origin, browser }`。
- `ui-check/reader-actions.mjs` 的 `readerActions(() => page)` 提供助手定位、返回文档库和新建对话等操作。换页后会取当前的 `page`。

### 通用函数（`ui-check/lib.mjs`）

- **端口、输出目录**：入口用环境变量给，单独跑时用脚本自己的默认值。
  - `vitePort(默认)` 读 `UI_CHECK_PORT`；
  - `modelPort()`、`modelPort(0, 2)` 读 `UI_CHECK_MODEL_PORT`、`UI_CHECK_MODEL_PORT2`；
  - `outDir(默认)` 读 `UI_CHECK_OUT`。
- **Vite**：`createServer(viteOptions('名字', {...}))`。它会补上三样：
  - `configLoader: 'native'`：默认的加载方式会往 `node_modules/.vite-temp` 写临时文件；
  - 依赖缓存放 `artifacts/vite/<名字>`；
  - 放行链接过来的 `node_modules`：在 git 工作区里它是指向主检出的链接。
  - 也可以直接用 `startVite(port)`。
- **假模型、页面、测试书**：
  - `startModel(port)`：OpenAI 兼容的流式假模型，可以慢慢吐字；
  - `newSession(browser, …)`：一次性的页面，只放行给定的源，并记下报错；
  - `writePdf` / `tocBook` / `coverBook` / `MD_SAMPLE`：现造的测试书。
  - 用 `constructivist/owner-library.mjs` 的 `seedOwnerLibrary(page)` 在新页面里建好带分组、封面和书签的样例库。需要自定义分组或追加测试书时，复用 `constructivist/owner-library-data.mjs` 的样例数据和 `libraryDocuments(groups, loose)`，将生成的文档作为 `extra` 传给 `constructivist/lib.mjs` 的 `seed`。
- **老界面常要的几步**：
  - `showLibrary(page)`：打开应用时文档库是收着的，先展开它；
  - `useLocalModel(page, base)`：把助手接到本机假模型；
  - `setAppearance(page, { style: 'glass' })`：默认风格是「铅笔草稿」，量玻璃的检查先换回玻璃；
  - 「使用教程」会在打开约 1.4 秒后自己弹出、挡住点击。`newSession` 已将它隐藏。自己建上下文时，在 `context.addInitScript` 的回调里执行 `localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true }))`。
- **结果**：二选一，入口按 `registry.mjs` 里的 `result` 去读。
  - 逐项记 `{ passed, failed, results }` 到报告 JSON；
  - 或者用 `passed()` 当检查清单：一处不过就停的写法。它每过一项都记进 `progress.jsonl`，入口就能报「过了几项、停在哪」。
- **已知的应用问题**（应用真有毛病，检查没写错）：
  - 不改断言、不改应用；
  - 每条打一行 `[known-issue] …`，结果 JSON 里写 `knownIssues`；
  - 其余照常跑完，最后退出码 2。
- 加进入口：在 `registry.mjs` 的 `CHECKS` 里加一项。只拍图 / 只量、不判通过的，加 `optional: '原因'`：默认不跑，点名才跑。在浏览器预览里测不了的，放进 `MANUAL`。

## 不在入口里的脚本

- **在浏览器预览里测不了**（`registry.mjs` 的 `MANUAL`，入口只列出来）：
  - `native-*`：要打包好的应用；
  - `learning-trial.mjs`：要真模型的 key；
  - `outline-eval.mjs`：要一批真书。
- **不是检查，是工具**：
  - `package-desktop.mjs`、`prepare-assets.mjs`、`release-assets.mjs`、`build-windows.ps1`：打包、发版；
  - `constructivist/` 下的 `build-css`、`subdivide-css`、`typo/`、`machines/tools`、`proto/`：生成样式、背景；
  - `constructivist/` 下的 `build-compare`、`live-compare`、`styles-snapshot`、`memory`、`scroll`、`measure-build`：改样式前后对照、量性能；
  - `constructivist/owner-setup.mjs`：按主人真实用法整库截图，发外观改动前自己看图。
- `classic-capture.mjs`、`peek-follow/fixtures.mjs`：几个检查共用的小工具。

## 退役了的（0.10.174 整理时）

| 原来的 | 原来做什么 | 现在由谁做 |
|---|---|---|
| `release-173-branch-checks.mjs` | 把几条分支的检查在合并后的树上各跑一遍 | `ui-check.mjs` |
| `release-173/patch-hook.mjs`、`release-173/patch-load.mjs` | 加载时给脚本换端口、补 `configLoader` | 不需要了：各脚本自己读 `UI_CHECK_*`，Vite 选项走 `viteOptions` |
| `constructivist/run-checks.mjs` | 一个接一个跑 34 个老检查 | `ui-check.mjs` |
| `constructivist/compare-checks.mjs` | 比两次 run-checks 的结果 | `ui-check.mjs compare=…` |
| `release-173/lib.mjs` | 交叉检查、截图共用的 Vite、假模型、测试书 | 挪成了 `ui-check/lib.mjs` |

# 第三方代码与许可

本项目自身代码采用 MIT 许可。

## 开智桌面版

桌面版使用 [Mozilla PDF.js](https://github.com/mozilla/pdf.js)（pdfjs-dist 6.4.299）及其文字层样式、CMaps、标准字体、色彩与 WebAssembly 解码资源。PDF.js 遵循 Apache License 2.0，构建时将原始许可复制到 `public/vendor/pdfjs/LICENSE`。第三方字体、色彩和 WebAssembly 资源另有各自的许可声明，构建时保留对应目录中的原始许可文件。

桌面版使用 [KaTeX](https://github.com/KaTeX/KaTeX) 0.19.0 的代码、样式和字体在本地排版公式。KaTeX 遵循 MIT 许可，构建时将原始许可复制到 `public/vendor/KaTeX-LICENSE.txt`。

以上路径相对于 `desktop/`。免安装包将这些许可和声明保存在程序旁的 `licenses/` 目录中。

桌面版还使用 Vue、Mermaid、perfect-freehand 与 Anthropic TypeScript SDK（`@anthropic-ai/sdk`，调用 Claude 接口）。锁定版本及声明许可见 [desktop/package-lock.json](desktop/package-lock.json)：Vue、Mermaid、perfect-freehand 声明为 MIT，`@anthropic-ai/sdk` 声明为 Apache-2.0；`@fontsource-variable/source-serif-4` 包声明为 OFL-1.1。分发这些依赖时应保留各自许可文本。

0.3.1 内置的独立字体文件为 [AnthropicSerif-Variable.woff2](desktop/src/assets/fonts/AnthropicSerif-Variable.woff2)。该文件目录目前没有附带单独的许可文本，来源与授权说明尚需提供者补充；不能用 Source Serif 4 包的许可代替这个独立文件的授权说明。

0.8.0 起为「铅笔草稿」界面风格内置 Long Cang（龙藏体）、Ma Shan Zheng（马善政楷书）、ZCOOL KuaiLe（站酷快乐体）、ZCOOL XiaoWei（站酷小薇体）、Caveat 与 Patrick Hand 六款字体的子集（WOFF2），均采用 SIL Open Font License 1.1；版权声明与许可全文见 [desktop/src/assets/fonts/OFL.txt](desktop/src/assets/fonts/OFL.txt)。

用户在设置中导入的字体保存在其本机文档库，不会加入项目发布包。

助手使用 Windows 自带 .NET Framework 类库，无 NuGet 运行依赖。Codex CLI 为独立安装前置，不包含在分发包；通过公开协议通信，未复制其源码或认证数据。

浏览器测试可使用 Playwright，它是开发工具，不包含在运行包。

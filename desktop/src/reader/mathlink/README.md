# MathLink v4.2

PDF 工具栏的「识别」沿用现有规则。「识别模型 v4.2」在同一次扫描里用规则和本地模型补全链接。若两者在同一文字项上标出的范围相交，保留规则的结果。新增链接复用阅读器的下划线、悬停预览和跳转。

在「设置 → 阅读 → PDF → 书内链接默认识别方式」中选择优先显示的方式，初始为现有规则。切换默认方式不会重扫书库。重开文档时先恢复上次识别结果，想去掉模型补充的链接可选「重新识别」。独立的「LLM识别」入口仍需用户确认。

## 推理和缓存

- `client.ts` 按需启动 Web Worker，传入阅读器已经排版的文字和位置。停止识别或切换文档会终止 Worker。模型运行失败时阅读器提示并显示本次规则结果。
- `extract.ts` 和 `features.ts` 从 PDF.js 文字层或 OCR 结果中提取候选及特征。`rank.ts`、`specialists.ts` 和 `brackets.ts` 为候选配对打分。`resolve.ts` 处理编号、类型、相邻声明方向和冲突。方向明确的「上一定理」等可以参与配对，模型不推断证明语义。
- `trees.ts` 在本地执行 8 组 LightGBM 数值树，输入特征使用 float32。特征列顺序必须和权重匹配。阅读器的分行、字体信息、OCR 与独立推理包的输入可能不同，整书结果也会有差异。
- `reference-cache.ts` 仅在原有索引末尾追加带版本的补充链接。命题关系图继续读取规则索引。更新权重、特征或筛选逻辑时同步更新 `MODEL_VERSION`，避免复用过期的模型结果。

## 维护

仓库内的 `weights.json` 供构建直接使用，运行时无需下载模型、安装 Python 或准备训练数据。有 MathLink 4.2 独立推理包时，可在 `desktop` 目录运行以下命令重新导出权重并验证。日常测试只需第二条命令。

```sh
node scripts/export-mathlink.mjs /path/to/engine
node --test tests/mathlink.test.mjs
```

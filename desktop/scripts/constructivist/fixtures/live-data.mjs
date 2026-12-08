// 现场版（live）用的样例数据：和截图脚本里的一样（三份 Markdown 笔记、一段阅读助手对话）。
export const NOTES = {
  '构成与网格：一份版式笔记.md': `# 构成与网格\n\n> 「印刷页上的词是用眼睛读的，不是用耳朵听的。」——El Lissitzky，《印刷术的地形学》，1923\n\n## 1. 网格先于内容\n\n版心按 12 栏划分，栏间距 16 px。标题、正文、图注都落在栏线上。\n\n## 2. 只用两种颜色\n\n| 用途 | 颜色 |\n| --- | --- |\n| 正文 | 墨黑 |\n| 唯一的强调 | 朱红 |\n\n\`\`\`css\n:root { --ink: #161412; --accent: #c8321e; }\n\`\`\`\n`,
  '线性代数复习提纲.md': `# 线性代数复习提纲\n\n## 向量空间\n\n设 $V$ 是数域 $F$ 上的向量空间，$\\dim V = n$。\n\n$$A\\mathbf{x} = \\lambda \\mathbf{x}$$\n\n- 基与维数\n- 线性映射与矩阵\n- 特征值与特征向量\n`,
  '读书会：信息论第三章.md': `# 信息论 · 第三章\n\n熵 $H(X) = -\\sum p(x)\\log p(x)$ 度量不确定性。\n\n## 讨论问题\n\n1. 为什么对数的底只影响单位？\n2. 联合熵与条件熵的关系。\n`,
}
export const CONVERSATION = (docId) => {
  const t = Date.now() - 3600_000
  return JSON.stringify({ activeId: 'cx-demo', list: [{ id: 'cx-demo', title: '这一节在讲什么', createdAt: t, updatedAt: t + 60_000, messages: [
    { id: 'm1', role: 'user', content: '这一页的主要结论是什么？能用一句话概括吗？', sources: [] },
    { id: 'm2', role: 'assistant', sources: [], startedAt: t, firstTokenAt: t + 900, finishedAt: t + 7400, content:
      '**一句话：** 这一节说明了参考文献的编号与正文引用是一一对应的，读者可以从引用直接跳到条目。\n\n具体分三步：\n\n1. **定位**——正文里的方括号编号指向文末的参考文献表；\n2. **解析**——每个条目给出作者、标题与年份；\n3. **回跳**——读完条目，可以回到原来的阅读位置。\n\n> 读的时候先抓住「编号 → 条目 → 回跳」这条线，细节可以之后再看。\n\n如果用公式表示对应关系：$f: \\{1,\\dots,n\\} \\to R$ 是双射。' },
    { id: 'm3', role: 'user', content: '第二步里「条目」具体包括哪些字段？', sources: [] },
    { id: 'm4', role: 'assistant', sources: [], startedAt: t + 30_000, firstTokenAt: t + 30_800, finishedAt: t + 34_000, content: '通常是 **作者、标题、出处、年份** 四项；有的格式还会加页码或 DOI。' },
  ] }] })
}

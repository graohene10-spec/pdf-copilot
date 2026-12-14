import { test } from 'node:test'
import assert from 'node:assert/strict'
import mermaid from 'mermaid'
import { assistantDiagramConfig, hasDiagramMedia } from '../src/ai/markdown-media.ts'

test('assistant diagrams reject image nodes, icons and label images before layout', () => {
  for (const source of [
    'flowchart TD\nA@{ img: "https://example.invalid/a", label: "图" }',
    'flowchart TD\nA@{ "IMG" : "//example.invalid/a" }',
    'flowchart TD\nA@{ "i\\u006dg": "a.png" }',
    'flowchart TD\nA@{ i%%{wrap}%%mg: "a.png" }',
    'flowchart TD\nA@{ icon: "fa:user" }',
    'mindmap\n  root\n    ::icon(fa fa-book)',
    'sequenceDiagram\nparticipant A\nproperties A: {"icon": "https://example.invalid/b"}',
    'sequenceDiagram\nparticipant A\ndetails A: actor-data',
    'flowchart LR\nA["<ImG src=//example.invalid/c>"]',
    'flowchart LR\nA["<svg><image href=//example.invalid/d /></svg>"]',
    'flowchart LR\nA --> B\nstyle A background-image:url(//example.invalid/e)',
    'flowchart LR\nA --> B\nclassDef default fill:\\75rl(//example.invalid/e)',
    '%%{init: {"themeCSS":"rect {fill: url(https://example.invalid/f)}"}}%%\nflowchart TD\nA --> B',
  ]) assert.equal(hasDiagramMedia(source), true, source)
})

test('ordinary assistant diagrams can still render', () => {
  for (const source of [
    'flowchart TD\nA[特征值与特征向量] --> B{矩阵能不能对角化}\nB -->|能| C[求高次幂]\nstyle C fill:#fff',
    '%%{init: {"theme":"dark"}}%%\ngraph LR\nA@{ shape: rect, label: "开始" } --> B[结束]',
    'sequenceDiagram\n甲->>乙: 第一步<br/>第二步',
  ]) assert.equal(hasDiagramMedia(source), false, source)
})

test('Mermaid ignores protected init overrides while applying the requested theme', async () => {
  mermaid.initialize(assistantDiagramConfig)
  const init = {
    theme: 'dark', secure: [], securityLevel: 'loose', startOnLoad: true, maxTextSize: 1, maxEdges: 1,
    suppressErrorRendering: false, htmlLabels: true, flowchart: { htmlLabels: true },
    themeCSS: 'rect {fill: url(https://example.invalid/f)}', fontFamily: 'serif', altFontFamily: 'serif',
    themeVariables: { primaryColor: '#123456' },
  }
  const result = await mermaid.parse('%%{init: ' + JSON.stringify(init) + '}%%\nflowchart TD\nA --> B')
  assert.deepEqual(result.config, { theme: 'dark' })
  const config = mermaid.mermaidAPI.getConfig()
  assert.equal(config.securityLevel, 'strict')
  assert.equal(config.flowchart.htmlLabels, false)
  assert.equal(config.htmlLabels, undefined)
  assert.equal(config.themeCSS, undefined)
})

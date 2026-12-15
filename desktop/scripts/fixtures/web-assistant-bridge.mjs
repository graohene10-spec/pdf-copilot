// 只替换网页助手的 IPC 边界。文档、设置仍走浏览器预览的 IndexedDB。
const mock = window.webMock = { calls: [], writes: [], id: 0, visible: false, pages: {} }

function record(kind, matches, source) {
  mock.writes.push({ kind, source, matches })
  if (mock.fail === 'copy') { delete mock.fail; throw Error('copy') }
}
Object.defineProperty(navigator, 'clipboard', { value: {
  async writeText(text) {
    record('text', text === mock.expectedText)
  },
  async write(items) {
    const selection = document.querySelector('#app').__vue_app__._instance.setupState.selection
    const blob = await items[0].getType('image/png')
    const url = await new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsDataURL(blob)
    })
    record('png', items.length === 1 && items[0].types.length === 1 && url === selection.image, selection.captureSource)
  },
} })
export async function listen(event, fn) {
  if (event !== 'assistant-web-state') throw Error(event)
  mock.state = (phase, id = mock.shown ?? mock.id, host = 'example.org') => {
    if (mock.pages[id]) mock.pages[id].phase = phase
    fn({ id, phase, host })
  }
  return () => { delete mock.state }
}

export async function invoke(command, args = {}) {
  const op = command.replace(/^web_assistant_/, '')
  if (op === 'open') ++mock.id
  const moving = !!document.querySelector('html:is([data-pane-motion],[data-panel-drag],.dragging-panels),.ai-panel:is(.pane-enter-active,.width-springing,.side-animating)')
  const call = { sequence: mock.calls.length + 1, command, id: mock.id, ...args, moving }
  if (op === 'paste') {
    if (Object.keys(args).join() !== 'id') throw Error('unexpected paste payload')
    Object.assign(call, { visible: mock.visible, copied: mock.writes.length, ...mock.writes.at(-1) })
  }
  mock.calls.push(call)
  if (mock.pause === op) {
    delete mock.pause
    await new Promise(resolve => { mock.release = () => { delete mock.release; resolve() } })
  }
  if (mock.fail === op) { delete mock.fail; throw Error(op) }
  if (op === 'open') {
    if (mock.visible || Object.keys(mock.pages).length >= 3) throw Error('too many pages')
    const id = mock.id
    mock.pages[id] = { site: args.site }
    mock.state('loading', id)
    mock.state('content', id)
    if (!mock.holdReady) setTimeout(() => mock.state('ready', id), 30)
    return id
  }
  if (args.id && !mock.pages[args.id]) throw Error('stale')
  if (op === 'clear') mock.pages = {}
  if (op === 'destroy') delete mock.pages[args.id]
  if (op === 'visible' && args.show) {
    if (mock.visible || !['ready', 'content'].includes(mock.pages[args.id].phase)) throw Error('unexpected show')
    mock.shown = args.id
  }
  if (op === 'clear' || (args.id === mock.shown && (op === 'destroy' || (op === 'visible' && !args.show)))) delete mock.shown
  mock.visible = !!mock.shown
  if (op === 'move') mock.rect = args.rect
}

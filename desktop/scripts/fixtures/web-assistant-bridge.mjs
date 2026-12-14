// 只替换网页助手的 IPC 边界。文档、设置仍走浏览器预览的 IndexedDB。
const mock = window.webMock = { calls: [], id: 0, visible: false }
export async function listen(event, fn) {
  if (event !== 'assistant-web-state') throw Error(event)
  mock.state = (phase, id = mock.id) => fn({ id, phase, host: 'example.org' })
  return () => { delete mock.state }
}

export async function invoke(command, args = {}) {
  const op = command.replace(/^web_assistant_/, '')
  if (op === 'open') ++mock.id
  const moving = !!document.querySelector('html:is([data-pane-motion],[data-panel-drag],.dragging-panels),.ai-panel:is(.pane-enter-active,.width-springing,.side-animating)')
  mock.calls.push({ sequence: mock.calls.length + 1, command, id: mock.id, ...args, moving })
  if (mock.pause === op) {
    delete mock.pause
    await new Promise(resolve => { mock.release = () => { delete mock.release; resolve() } })
  }
  if (mock.fail === op) { delete mock.fail; throw Error(op) }
  if (op === 'open') {
    mock.visible = false
    mock.state('loading')
    const id = mock.id
    setTimeout(() => mock.state('ready', id), 30)
    return id
  }
  if (op === 'clear' || op === 'destroy') mock.visible = false
  if (args.id && args.id !== mock.id) throw Error('stale')
  if (op === 'visible') mock.visible = args.show
  if (op === 'move') mock.rect = args.rect
}

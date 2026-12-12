export function readCheckArgs() {
  return Object.fromEntries(process.argv.slice(2).map(item => {
    const at = item.indexOf('=')
    return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)]
  }))
}

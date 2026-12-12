export function parseCombos(value) {
  return value.split(',').map(text => {
    const [style, theme, size] = text.split(':')
    const [width, height] = size.split('x').map(Number)
    return { style, theme, width, height }
  })
}

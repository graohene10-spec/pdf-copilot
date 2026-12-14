import type MarkdownIt from 'markdown-it'

export function installAssistantMedia(markdown: MarkdownIt) {
  const rules = markdown.renderer.rules
  const image = rules.image!
  rules.image = (tokens, index, options, env, self) => {
    const token = tokens[index]
    if (/^data:image\//i.test(token.attrGet('src')!)) return image(tokens, index, options, env, self)
    return markdown.utils.escapeHtml(self.renderInlineAsText(token.children!, options, env))
  }
  rules.link_open = (tokens, index, options, _env, self) => {
    tokens[index].attrSet('target', '_blank')
    tokens[index].attrSet('rel', 'noopener noreferrer')
    return self.renderToken(tokens, index, options)
  }
}

export function cleanDiagramSvg(svg: string): string {
  const template = document.createElement('template')
  template.innerHTML = svg
  for (const image of template.content.querySelectorAll('image')) {
    const links = [image.getAttribute('href'), image.getAttribute('xlink:href')]
    if (links.some(url => url && /^[\x00-\x20]*(?:https?:|[\\/]{2})/i.test(url.replace(/[\t\r\n]/g, '')))) image.remove()
  }
  return template.innerHTML
}

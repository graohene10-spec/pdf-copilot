import type MarkdownIt from 'markdown-it'

export function installAssistantLinks(markdown: MarkdownIt) {
  markdown.renderer.rules.link_open = (tokens, index, options, _env, self) => {
    tokens[index].attrSet('target', '_blank')
    tokens[index].attrSet('rel', 'noopener noreferrer')
    return self.renderToken(tokens, index, options)
  }
}

import { computed, reactive } from 'vue'
import { summaryChapters, chapterGroups, chapterScope, type Chapter, type ChapterGroup } from './summary'

export const pagesOf = (chapter: Chapter) => chapter.page ? chapter.end && chapter.end > chapter.page ? `${chapter.page}–${chapter.end}` : String(chapter.page) : ''

export function useChapterSelection(outline: () => Chapter[] | undefined, options: { scope: string }) {
  const chapters = computed(() => summaryChapters(outline()))
  const groups = computed(() => chapterGroups(chapters.value))
  const chosen = reactive(new Set<number>())
  const unfolded = reactive(new Set<number>())
  const stateOf = (group: ChapterGroup) => chosen.has(group.at) ? 'true' : group.parts.some(index => chosen.has(index)) ? 'mixed' : 'false'
  const commit = () => { options.scope = chapterScope(chapters.value, chosen) }
  function toggleGroup(group: ChapterGroup) {
    const whole = chosen.has(group.at)
    for (const index of [group.at, ...group.parts]) if (whole) chosen.delete(index); else chosen.add(index)
    commit()
  }
  function togglePart(group: ChapterGroup, index: number) {
    if (chosen.has(index)) chosen.delete(index); else chosen.add(index)
    if (group.parts.every(part => chosen.has(part))) chosen.add(group.at); else chosen.delete(group.at)
    commit()
  }
  function toggleFold(at: number) { if (unfolded.has(at)) unfolded.delete(at); else unfolded.add(at) }
  return { chapters, groups, chosen, unfolded, stateOf, toggleGroup, togglePart, toggleFold }
}

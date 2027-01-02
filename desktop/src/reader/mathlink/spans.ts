import type { RefLink, Segment } from '../references.ts'

export type Overrides = Map<number, Set<string>>
export type ModelOutput = { links: Map<number, RefLink[]>; overrides: Overrides }

// Exact UTF-16 intervals only. A neighbouring or partially overlapping rule
// must never be suppressed by an unrelated chapter decision.
export const spanKey = (segments: Segment[]) => segments.map(s => [s.item, s.start, s.end].join(':')).join('/')

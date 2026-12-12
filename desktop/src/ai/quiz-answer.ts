import type { Quiz, QuizAnswer } from './learning'
import type { Message } from './workspace'

export type Filled = { quiz: Quiz; answer: QuizAnswer; correct?: boolean }

const SURE = ['蒙的', '不太确定', '比较确定', '确定']
export const answerLabel = (list: NonNullable<Message['learn']>) => list.length > 1 ? `答了 ${list.length} 题` : oneLabel(list[0]!)
const oneLabel = (learn: NonNullable<Message['learn']>[number]) => [learn.skipped ? '跳过' : learn.dontKnow ? '不知道' : learn.correct === true ? '答对' : learn.correct === false ? '答错' : '已作答', learn.sure === undefined ? '' : SURE[learn.sure]].filter(Boolean).join(' · ')

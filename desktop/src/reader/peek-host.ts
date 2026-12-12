import type { InjectionKey, Ref } from 'vue'

/** 工作区里接收屏幕定位小窗的 .peek-layer。 */
export const peekHostKey: InjectionKey<Readonly<Ref<HTMLElement | null | undefined>>> = Symbol('peekHost')

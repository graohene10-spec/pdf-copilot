import type { PendingImage } from './workspace'

export type Shot = { key: string; image: string; kept: boolean; item?: PendingImage }
export type Viewing = { src: string; entry?: PendingImage; fresh?: boolean; origin: () => Element | null | undefined }

export const shotKey = (image: string) => `${image.length}:${image.slice(-40)}`
export const imageFiles = (files?: FileList | null) => [...(files || [])].filter(file => file.type.startsWith('image/'))

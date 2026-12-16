/// <reference types="vite/client" />
declare module '*.mjs';

declare var ocrTrial: {
  begin(pages: number): void
  timePage(page: number): (items: { str: string }[], language: string) => void
  ink(): void
  finish(failed: boolean): void
  text(page: number, items: { str: string }[]): void
  references(links: Map<number, unknown[]>, definitions: number): void
} | undefined

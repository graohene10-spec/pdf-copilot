import { getCurrentWebview } from '@tauri-apps/api/webview'
export { invoke } from '@tauri-apps/api/core'

export function listen<T>(name: string, receive: (payload: T) => void) {
  return getCurrentWebview().listen<T>(name, event => receive(event.payload))
}

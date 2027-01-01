import type { Profile, Credential, CloudArgs, CloudReply } from './cloud.ts'

export interface LanResult {
  cert?: string; ip?: string; registered?: boolean
  interfaces?: {ip:string;name:string}[]
}
interface BridgeApi {
  read: [undefined, string]
  store: [{ data: string }, boolean]
  account: [undefined, Profile | null]
  login: [Credential, boolean]
  logout: [undefined, boolean]
  cloud: [CloudArgs, CloudReply]
  lan: [{op:'interfaces'|'start'|'stop'|'probe';ip?:string;url?:string}, LanResult]
  pickSound: [undefined, string]
  audio: [undefined, string]
  legacy: [undefined, string]
  export: [{ data: string }, boolean]
  import: [undefined, string]
  tray: [undefined, boolean]
  screen: [{ active: boolean }, boolean]
  mini: [{ active: boolean }, boolean]
  appearance: [{ dark: boolean }, boolean]
  timer: [{ phase: string; paused: boolean; id: string; remaining: string; connected:boolean;
    title: string; sound: string; volume: number;
    quiet: boolean; events: { at: number; phase: string }[] }, boolean]
  notify: [{ title: string; message: string }, boolean]
  ready: [undefined, boolean]
}
declare global {
  interface Window {
    chrome?: { webview?: { postMessage: (s: string) => void } }
    webkit?: { messageHandlers?: { countdown?: { postMessage: (s: string) => void } } }
    CountdownNative?: { post: (s: string) => void }
    receive: (id: number, value: unknown, error?: string | null) => void
    command: (action: string) => void
    controlFromAlert: (id: string, paused: boolean) => void
  }
}
export const platform = window.CountdownNative ? 'android' : window.chrome?.webview ? 'windows' :
  window.webkit?.messageHandlers?.countdown ? 'macos' : 'web'

let last = 0
const pending = new Map<number, { accept: (value: unknown) => void; reject: (err: Error) => void }>()
window.receive = (id, value, error) => {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  if (error) p.reject(new Error(error))
  else p.accept(value)
}
export async function call<K extends keyof BridgeApi>(action: K, ...args:
  BridgeApi[K][0] extends undefined ? [] : [BridgeApi[K][0]]): Promise<BridgeApi[K][1]> {
  if (platform === 'web') return browser(action, args[0]) as BridgeApi[K][1]
  const id = ++last
  const message = JSON.stringify({ id, action, args: args[0] || {} })
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => window.receive(id, null, '操作超时，请重试'),
      ['pickSound', 'import', 'export'].includes(action) ? 300000 : 60000)
    pending.set(id, {
      accept: value => { window.clearTimeout(timeout); resolve(value as BridgeApi[K][1]) },
      reject: err => { window.clearTimeout(timeout); reject(err) },
    })
    try {
      if (platform === 'windows') window.chrome!.webview!.postMessage(message)
      if (platform === 'macos') window.webkit!.messageHandlers!.countdown!.postMessage(message)
      if (platform === 'android') window.CountdownNative!.post(message)
    } catch { window.receive(id, null, '无法连接系统服务') }
  })
}
function browser(action: string, params: unknown): unknown {
  const p = params as { data: string }
  switch (action) {
    case 'read': return localStorage.getItem('countdown3') || ''
    case 'store': localStorage.setItem('countdown3', p.data); return true
    case 'account': return null
    case 'legacy': return ''
    case 'export': {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([p.data], { type: 'application/json' }))
      link.download = 'Countdown-backup.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 3000)
      return true
    }
    case 'import': case 'pickSound': return new Promise<string>((resolve, reject) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = action === 'import' ? '.json' : '.wav,.mp3,.ogg'
      input.oncancel = () => resolve('')
      input.onchange = async () => {
        const file = input.files?.[0]
        if (!file) return resolve('')
        if (file.size > 8 * 1024 * 1024) return reject(new Error('文件不能超过 8 MB'))
        if (action === 'import') return resolve(await file.text())
        const reader = new FileReader()
        reader.onload = () => {
          try { localStorage.setItem('audio', String(reader.result)); resolve(file.name) }
          catch { reject(new Error('浏览器存储空间不足')) }
        }
        reader.onerror = () => reject(new Error('无法读取音频'))
        reader.readAsDataURL(file)
      }
      input.click()
    })
    case 'audio': return localStorage.getItem('audio') || ''
    case 'lan': case 'cloud': case 'login': throw new Error('请在安装版中登录 Countdown 账号')
    default: return true
  }
}

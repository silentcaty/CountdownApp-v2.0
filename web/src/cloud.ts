import { merge, validate, uuid, type State, type Library } from './data.ts'
import { validSession, integer, inspect, type Session } from './timer.ts'

export const service = 'https://silentcaty-countdown.zshi6092.chatgpt.site/'
export interface Profile { user: string; url: string; uid?: string; device?: string; cert?: string; host?: string }
export interface Credential extends Profile { uid: string; device: string; password: string }
export interface CloudArgs { url: string; open: boolean; body: string; cert?: string; device?: string }
export interface CloudReply { status: number; body: string }
export interface Link {
  uid: string
  rev: number
  cursor: number
  offset: number
  owner: string
  dirty: string[]
  pending?: { id: string; base: number; after?: string }
}
export interface Device { id: string; title: string; created: number; expires: number }
export interface LoginResult {
  token: string; uid: string; user: string; device: string; rescue?: string; now: number
}
export interface Packet {
  uid: string; now: number; rev: number; owner: string; opid: string; updated: number; elapsed: number
  cursor: number; records: Library['records']; more: boolean; conflict: boolean; run?: Session | null
}
type Request = Record<string, unknown>
const id = (k: unknown) => typeof k === 'string' && /^[a-f0-9]{32}$/.test(k)
const seq = (n: number) => integer(n, 0, Number.MAX_SAFE_INTEGER)
export function validateLink(c: Link, records: Library['records']) {
  return c && id(c.uid) && integer(c.rev,-1,Number.MAX_SAFE_INTEGER) && seq(c.cursor) &&
    integer(c.offset,-86400000,86400000) && typeof c.owner === 'string' && Array.isArray(c.dirty) &&
    c.dirty.every(k => typeof k === 'string' && Object.hasOwn(records,k)) &&
    (!c.pending || (id(c.pending.id) && seq(c.pending.base) && (!c.pending.after || id(c.pending.after))))
}
export function normalizeUser(input: string) {
  const user = input.trim().normalize('NFKC').toLowerCase()
  if (!/^[a-z0-9_\-\u3400-\u9fff]{3,32}$/.test(user))
    throw Error('账号需为 3～32 个汉字、英文字母、数字、下划线或短横线')
  return user
}
export function normalizeService(input: string) {
  let address
  try { address = new URL(input.trim() || service) } catch { throw Error('请输入完整的同步服务地址') }
  if (address.protocol !== 'https:' || address.username || address.password || address.search || address.hash)
    throw Error('同步服务需使用 HTTPS 地址，且不能包含登录信息或参数')
  return address.href.replace(/\/*$/, '/')
}
export function checkPassword(password: string, confirm: string) {
  if (password.length < 10 || password.length > 128 || !password.trim()) throw Error('密码需要 10～128 个字符')
  if (password !== confirm) throw Error('两次输入的密码不同')
}
export async function secret(user: string, password: string, local = false, address = service) {
  if (!globalThis.crypto?.subtle) throw Error('系统浏览器无法使用安全登录，请更新系统或 WebView 后重试')
  const enc = new TextEncoder()
  // A self-hosted installation must not receive the same proof as the hosted service.
  const domain = normalizeService(address)
  const scope = local ? 'Countdown/lan/v1/' : domain === service ? 'Countdown/v1/' : 'Countdown/self/v1/' + domain
  const key = await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits'])
  const bytes = await crypto.subtle.deriveBits({
    name:'PBKDF2', hash:'SHA-256', salt:enc.encode(scope+normalizeUser(user)), iterations:600000
  }, key, 256)
  return [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2,'0')).join('')
}
const messages: Record<string,string> = {
  slow:'操作次数过多，请稍后再试', credentials:'账号或密码不正确', name_taken:'这个账号已被注册，请直接登录或换一个账号',
  recovery:'账号或恢复码不正确，恢复码只能使用一次', same_password:'请使用不同的新密码',
  host_only:'请在开设局域网服务的电脑上注册或重设密码',host_exists:'这台电脑已有一个局域网账号，请直接登录',
  expired:'此设备已退出登录，请重新登录', invalid:'请求无效，请检查账号信息并更新应用',
  records:'部分记录无法同步，请先导出备份', size:'数据超出单次传输限制', unavailable:'同步服务暂时不可用，请稍后再试',
}
export class Expired extends Error {}
export async function request<T>(call: (p: CloudArgs)=>Promise<CloudReply>, url: string, payload: Request): Promise<T> {
  const open = payload.op === 'register' || payload.op === 'login' || payload.op === 'recover'
  const response = await call({ url: normalizeService(url), open, body: JSON.stringify(payload) })
  let data
  try { data = JSON.parse(response.body) }
  catch {
    if (response.status === 403) {
      const help = open ? '同一 Wi-Fi 下可在登录页选择「使用局域网同步」，局域网账号独立。'
        : '更改暂存本机。请检查网络，恢复连接后再同步。'
      throw Error('当前网络无法访问同步服务（403）。' + help)
    }
    throw Error('无法连接同步服务，请检查地址和网络')
  }
  if (!open && response.status === 401 && data?.error === 'expired') throw new Expired(messages.expired)
  if (!data || data.error || response.status !== 200 || !seq(data.now))
    throw Error(Object.hasOwn(messages,data?.error) ? messages[data.error] : '连接同步服务失败，请检查地址或稍后重试')
  return data as T
}
export function credential(result: LoginResult, user: string, url: string): Credential {
  if (!id(result.device) || !id(result.uid) || result.user !== user || !/^[0-9a-f]{64}$/.test(result.token))
    throw Error('账号响应异常，本机数据未更改')
  return { user, uid:result.uid, device:result.device, password:result.token, url:normalizeService(url) }
}
export function attach(state: State, uid: string) {
  if (state.cloud?.uid === uid) return
  state.cloud = { uid, rev:-1, cursor:0, offset:0, owner:'', dirty:Object.keys(state.library.records) }
  state.autoSync = true
  state.synced = 0
}
export const clockNow = (state: State) => Date.now() + (state.cloud?.offset || 0)

export interface Event {
  changed: boolean; timer: boolean; conflict: boolean; owner: string; saved: boolean
}
export interface Runtime {
  send: (body: Request) => Promise<Packet>
  received: (e: Event) => void
  failed: (e: Error) => void
  visible: () => boolean
}

/** A single replaceable clock intent is persisted independently from the record outbox.
 * A waiting read never blocks controls. Every acknowledgement is scoped to the login,
 * clock revision and write ID, so a delayed response cannot rewind a newer clock. */
export class Live {
  state: State
  link: Link
  io: Runtime
  stopped = false
  private watcher = false
  private writing?: Promise<boolean>
  private inflight = ''
  private backoff = 0
  private watchTimer?: ReturnType<typeof setTimeout>
  private sendTimer?: ReturnType<typeof setTimeout>
  private measured = 0
  private online = false
  constructor(state: State, io: Runtime) {
    this.state = state
    this.link = state.cloud!
    this.io = io
  }
  private valid() { return !this.stopped && this.state.cloud === this.link }
  private get pending() { return !!this.link.pending || this.link.dirty.length > 0 }
  stop() {
    this.stopped = true
    clearTimeout(this.watchTimer)
    clearTimeout(this.sendTimer)
  }
  offline() {
    this.online = false
    clearTimeout(this.watchTimer)
    clearTimeout(this.sendTimer)
  }
  markClock() {
    if (!this.valid()) return
    const c = this.link
    const after = this.inflight || c.pending?.after || c.pending?.id
    c.pending = { id: uuid(), base: Math.max(0,c.rev), ...(after ? { after } : {}) }
    this.kick(true)
  }
  kick(instant = false) {
    if (!this.valid() || !this.state.autoSync) return
    clearTimeout(this.sendTimer)
    this.sendTimer = setTimeout(() => void this.sync(), instant ? 0 : 350)
  }
  private schedule(delay: number) {
    clearTimeout(this.watchTimer)
    if (!this.valid() || !this.state.autoSync) return
    this.watchTimer = setTimeout(() => void this.watch(), delay)
  }
  private async watch() {
    if (!this.valid() || !this.state.autoSync || this.watcher) return
    if (!this.io.visible()) { this.schedule(2000); return }
    if (this.writing) return
    if (this.pending || !this.online) { void this.sync(); return }
    this.watcher = true
    const since = Date.now()
    try {
      const more = await this.exchange(true)
      if (more) this.kick(true)
    } catch (e) { this.fail(e) }
    finally {
      this.watcher = false
      // Avoid a tight loop even with a proxy that answers too early.
      this.schedule(this.backoff || Math.max(60, 420 - (Date.now() - since)))
    }
  }
  private fail(reason: unknown) {
    if (!this.valid()) return
    this.online = false
    this.backoff = Math.min(30000, this.backoff ? this.backoff * 2 : 1400)
    if (reason instanceof Expired) this.stop()
    this.io.failed(reason instanceof Error ? reason : Error('网络不可用，请稍后重试'))
  }
  sync(): Promise<boolean> {
    if (!this.valid()) return Promise.resolve(false)
    if (this.writing) return this.writing
    clearTimeout(this.sendTimer)
    this.writing = (async () => {
      try {
        // Manual sync has no background watcher. Keep the same promise open until
        // every page and queued edit is acknowledged, yielding to UI controls regularly.
        const automatic = this.state.autoSync
        let stalled = 0
        for (let page = 1; this.valid(); page++) {
          if (automatic && !this.state.autoSync) return false
          const c = this.link, cursor = c.cursor, rev = c.rev, count = c.dirty.length, pending = c.pending
          if (!await this.exchange(false)) return this.valid()
          if (c.cursor !== cursor || c.rev !== rev || c.dirty.length !== count || c.pending !== pending) stalled = 0
          else if (++stalled >= 3) throw Error('同步进度未更新，更改暂存本机，请稍后重试')
          if (page % 6 === 0) await new Promise(resolve => setTimeout(resolve, 0))
        }
        return false
      } catch (e) { this.fail(e); return false }
      finally {
        this.inflight = ''
        this.writing = undefined
        this.schedule(this.backoff || 80)
      }
    })()
    return this.writing
  }
  private async exchange(watch: boolean) {
    const s = this.state, c = this.link
    const outgoing: Library['records'] = {}
    // Establish the server clock and read any remote pause before uploading history
    // generated while offline. This also reconciles writes whose reply was lost.
    const receiveOnly = watch || !this.online || c.rev < 0
    const mutation = !receiveOnly && c.pending ? { ...c.pending, run:s.session } : undefined
    if (!watch) this.inflight = mutation?.id || ''
    // Send the clock first. A rejected stale stop must not save a spurious partial record.
    if (!receiveOnly && !mutation) for (const key of c.dirty.slice(0,48)) outgoing[key] = s.library.records[key]
    const rev = c.rev, cursor = c.cursor
    const before = Date.now()
    const packet = await this.io.send({ op:'sync', rev, cursor, watch, mutation, records:outgoing })
    if (!this.valid() || (watch && !s.autoSync)) return false
    const received = Date.now()
    if (packet.uid !== c.uid || !seq(packet.rev) || !seq(packet.cursor) || !seq(packet.now) ||
        !seq(packet.elapsed) || typeof packet.more !== 'boolean' ||
        packet.rev < rev || packet.cursor < cursor || (packet.more && packet.cursor === cursor) ||
        !(id(packet.opid) || packet.opid === '') || typeof packet.owner !== 'string' || packet.owner.length > 32 ||
        (packet.rev !== rev && packet.run === undefined) || (packet.run != null &&
          (!validSession(packet.run) || !id(packet.run.id)))) throw Error('同步响应异常，保留本机数据')
    const incoming = validate({version:3,records:packet.records})
    const hasRecords = Object.keys(incoming.records).length > 0
    const merged = hasRecords ? validate(merge(s.library,incoming)) : s.library
    const wasOnline = this.online
    this.online = true
    this.backoff = 0
    const event: Event = { changed:hasRecords || !wasOnline, timer:false, owner:packet.owner, conflict:false, saved:false }
    // Estimate clock skew without including the time spent holding a long poll.
    const rtt = Math.max(0, received - before - packet.elapsed)
    const offset = Math.round(packet.now + rtt / 2 - received)
    if (Math.abs(offset) > 86400000) throw Error('设备时间相差过大，请打开系统自动校时')
    if (!watch && (!this.measured || rtt < this.measured || Math.abs(offset-c.offset) > 1500)) {
      this.measured = Math.max(1,rtt)
      if (Math.abs(offset-c.offset) >= 120) {
        if (s.session && c.rev === -1) {
          const delta = offset - c.offset
          s.session = { ...s.session, anchor:s.session.anchor+delta, started:s.session.started+delta }
        }
        c.offset = offset
        event.changed = event.saved = true
      }
    }
    if (packet.rev > c.rev) {
      const first = c.rev === -1
      c.rev = packet.rev
      c.owner = packet.owner
      event.saved = true
      if (c.pending && c.pending.id === packet.opid) {
        delete c.pending
      } else if (packet.opid && c.pending?.after === packet.opid) {
        c.pending.base = packet.rev
        delete c.pending.after
      } else if ((packet.rev === 0 && c.pending) ||
          (first && s.session && inspect(s.session,clockNow(s)).phase !== 'done' &&
            (!packet.run || inspect(packet.run,clockNow(s)).phase === 'done'))) {
        c.pending = {id:uuid(),base:packet.rev}
      } else {
        event.conflict = !!c.pending
        delete c.pending
        const remote = packet.run ?? null
        if (remote && !inspect(remote,clockNow(s)).completed) {
          const key = 'h:' + remote.id
          if (c.dirty.includes(key) && !incoming.records[key]) {
            delete merged.records[key]
            c.dirty = c.dirty.filter(k=>k!==key)
          }
        }
        if (s.session || remote) {
          s.session = remote
          event.changed = event.timer = true
        }
      }
    }
    // Outbox entries are released by object identity, never by key alone. A local edit
    // made while the request was in flight is kept for the next push.
    if (!watch && !mutation && Object.keys(outgoing).length) {
      c.dirty = c.dirty.filter(k => !outgoing[k] || outgoing[k] !== s.library.records[k])
      event.saved = true
    }
    s.library = merged
    c.cursor = Math.max(c.cursor,packet.cursor)
    s.synced = received
    if (!watch || event.changed || event.saved) this.io.received(event)
    return packet.more || this.pending
  }
}

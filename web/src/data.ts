import { validateLink, type Link } from './cloud.ts'
import { isCue, type CueId } from './sounds.ts'
import { type Entry, type Plan, type Session, presets, issue, plainText, integer, validSession } from './timer.ts'

export interface Preferences {
  theme: 'system' | 'light' | 'dark'
  scene: boolean
  alerts: 'screen' | 'window' | 'quiet'
  sound: CueId
  volume: number
  goal: number
  selected: string
  muted: boolean
}
export const defaults: Preferences = {
  theme: 'system', scene: true, alerts: 'screen', sound: '1',
  volume: 60, goal: 120, selected: 'classic', muted: false,
}
type Value = Entry | Plan | Preferences[keyof Preferences] | null
export interface Change { at: number; by: string; value: Value }
export interface Library { version: 3; records: Record<string, Change> }
export interface State {
  device: string
  cloud?: Link
  library: Library
  session: Session | null
  draft: string
  custom: string
  useCustom: boolean
  synced: number
  autoSync: boolean
}
export function uuid() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(v => v.toString(16).padStart(2, '0')).join('')
}
export function empty(): Library { return { version: 3, records: {} } }
export function fresh(): State {
  return { device: uuid(), library: empty(), session: null, draft: '', custom: '',
    useCustom: false, synced: 0, autoSync: true }
}
const idPattern = /^[a-f0-9]{32}$/
const isPlanId = (s: string) => idPattern.test(s) || Object.hasOwn(presets, s)
const isTime = (n: unknown) => integer(n, 0, 1e14)

function validSetting(key: string, value: Value) {
  switch (key) {
    case 'theme': return typeof value === 'string' && ['system', 'light', 'dark'].includes(value)
    case 'scene': case 'muted': return typeof value === 'boolean'
    case 'alerts': return typeof value === 'string' && ['screen', 'window', 'quiet'].includes(value)
    case 'sound': return isCue(value)
    case 'goal': return integer(value, 1, 1440)
    case 'volume': return integer(value, 0, 100)
    case 'selected': return typeof value === 'string' && isPlanId(value)
    default: return false
  }
}

function valid(key: string, value: Value) {
  const id = key.slice(2)
  if (key.startsWith('s:')) return validSetting(id, value)
  if (key.startsWith('p:')) return isPlanId(id) &&
    (value === null ? !Object.hasOwn(presets, id) : !issue(value as Plan))
  if (!key.startsWith('h:') || !idPattern.test(id)) return false
  if (value === null) return true
  const e = value as Entry
  return isTime(e.start) && isTime(e.end) && e.end >= e.start && plainText(e.name, 24) &&
    plainText(e.task, 80) && integer(e.focus, 0, 86400) && integer(e.rests, 0, 501) &&
    typeof e.completed === 'boolean'
}

export const maxBytes = 8 * 1024 * 1024
export function validate(lib: Library): Library {
  if (!lib || lib.version !== 3 || !lib.records || typeof lib.records !== 'object' || Array.isArray(lib.records))
    throw new Error('无法识别数据，请选择 Countdown 3 的备份')
  for (const [key, cell] of Object.entries(lib.records)) {
    if (!cell || !isTime(cell.at) || typeof cell.by !== 'string' || !idPattern.test(cell.by) || !valid(key, cell.value))
      throw new Error('数据不完整或格式异常，原有记录没有更改')
  }
  if (new TextEncoder().encode(JSON.stringify(lib)).length > maxBytes)
    throw new Error('记录已超过 8 MB，请先备份并整理')
  return lib
}
export function readState(json: string): State {
  if (!json) return fresh()
  const s: State = JSON.parse(json)
  validate(s.library)
  if (s.cloud && !validateLink(s.cloud, s.library.records)) throw Error('本机同步状态异常')
  if (!idPattern.test(s.device) || (s.session !== null && !validSession(s.session)) ||
      !plainText(s.draft, 80) || !plainText(s.custom, 255) || typeof s.useCustom !== 'boolean' ||
      !isTime(s.synced) || typeof s.autoSync !== 'boolean') throw new Error('本机数据格式异常')
  return s
}

/** Last change per key wins, with a stable device tie-break. Keep tombstones so offline
 * devices cannot reintroduce deleted records. No initial writes from factory defaults. */
export function merge(...libraries: Library[]): Library {
  const out = empty()
  for (const lib of libraries) {
    for (const [key, cell] of Object.entries(lib.records)) {
      const old = out.records[key]
      if (!old || cell.at > old.at || (cell.at === old.at && cell.by > old.by))
        out.records[key] = cell
    }
  }
  return out
}
export function write(s: State, key: string, value: Value, now = Date.now() + (s.cloud?.offset || 0)) {
  if (!valid(key, value)) throw new Error('设置内容无效')
  const prev = s.library.records[key]
  if (s.cloud && !s.cloud.dirty.includes(key)) s.cloud.dirty.push(key)
  s.library.records[key] = { at: Math.max(now, (prev?.at ?? 0) + 1), by: s.device, value }
}
export function set<K extends keyof Preferences>(s: State, key: K, value: Preferences[K]) {
  write(s, 's:' + key, value)
}
export function getPreferences(s: State): Preferences {
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) =>
    [k, s.library.records['s:' + k]?.value ?? v])) as unknown as Preferences
}
export function plans(s: State) {
  const out = { ...presets }
  for (const [key, cell] of Object.entries(s.library.records)) {
    if (key.startsWith('p:') && cell.value) out[key.slice(2)] = cell.value as Plan
  }
  return out
}
export function history(s: State): (Entry & { id: string })[] {
  return Object.entries(s.library.records).filter(([k, v]) => k.startsWith('h:') && v.value)
    .map(([key, cell]) => ({ ...(cell.value as Entry), id: key.slice(2) })).sort((a, b) => b.end - a.end)
}
export function dayKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-')
}
export function statistics(entries: Entry[], today: Date, days = 7) {
  const buckets = new Map<string, { seconds: number; count: number }>()
  for (const item of entries) {
    const key = dayKey(new Date(item.end))
    const b = buckets.get(key) || { seconds: 0, count: 0 }
    b.seconds += item.focus
    if (item.completed) b.count++
    buckets.set(key, b)
  }
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12)
  const chart = []
  for (let i = 0; i < days; i++) {
    const date = new Date(cursor)
    date.setDate(date.getDate() - i)
    chart.unshift({ date, seconds: 0, count: 0, ...buckets.get(dayKey(date)) })
  }
  let streak = 0
  if (!buckets.get(dayKey(cursor))?.count) cursor.setDate(cursor.getDate() - 1)
  while (buckets.get(dayKey(cursor))?.count) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  return { chart, today: chart[chart.length - 1], streak }
}

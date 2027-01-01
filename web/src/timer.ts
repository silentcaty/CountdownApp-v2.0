/** All plan durations are in seconds. Timeline positions and clock readings are milliseconds.
 * A short break is part of the countdown, just as in v2. The final break is extra. */
export interface Plan {
  name: string
  total: number
  mode: 'random' | 'fixed' | 'none'
  min: number
  max: number
  rest: number
  finish: number
}
export interface Span { start: number; end: number }
export interface Session {
  id: string
  plan: Plan
  task: string
  started: number
  anchor: number
  offset: number
  paused: boolean
  breaks: Span[]
}
export interface Entry {
  start: number
  end: number
  name: string
  task: string
  focus: number
  rests: number
  completed: boolean
}
export const presets: Record<string, Plan> = {
  classic: { name: '随机小憩', total: 5400, mode: 'random', min: 180, max: 300, rest: 10, finish: 1200 },
  pomodoro: { name: '番茄专注', total: 1500, mode: 'none', min: 600, max: 600, rest: 20, finish: 300 },
  deep: { name: '深度工作', total: 3000, mode: 'fixed', min: 1200, max: 1200, rest: 20, finish: 600 },
}
export const integer = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max
export const plainText = (s: unknown, limit: number): s is string =>
  typeof s === 'string' && s.length <= limit && !/[\u0000-\u001f\u007f]/.test(s)

export function issue(p: Plan): string {
  if (!p || !plainText(p.name, 24) || !p.name.trim()) return '请填写方案名称，最多 24 个字符'
  if (!integer(p.total, 1, 86400)) return '总时长应在 1 秒到 24 小时之间'
  if (!['random', 'fixed', 'none'].includes(p.mode)) return '请重新选择提醒方式'
  if (!integer(p.min, 1, 86400) || !integer(p.max, 1, 86400)) return '间隔应在 1 秒到 24 小时之间'
  if (p.mode === 'random' && p.min > p.max) return '最短间隔不能大于最长间隔'
  if (p.mode !== 'none' && p.min >= p.total) return '休息间隔应小于总时长'
  if (!integer(p.rest, 1, 3600)) return '小憩应在 1 秒到 60 分钟之间'
  if (p.mode !== 'none' && p.total / (p.min + p.rest) > 500) return '小憩过于频繁，请加大间隔'
  if (!integer(p.finish, 0, 7200)) return '结束后休息时间应在 0 到 120 分钟之间'
  return ''
}
export function begin(plan: Plan, task: string, now: number, id: string, random = Math.random): Session {
  const error = issue(plan)
  if (error) throw new Error(error)
  const breaks: Span[] = []
  if (plan.mode !== 'none') {
    let at = 0
    const hi = plan.mode === 'fixed' ? plan.min : plan.max
    while (at < plan.total) {
      at += plan.min + Math.floor(random() * (hi - plan.min + 1))
      if (at >= plan.total) break
      const end = Math.min(plan.total, at + plan.rest)
      breaks.push({ start: at * 1000, end: end * 1000 })
      at = end
    }
  }
  return { plan: { ...plan }, task: task.trim().slice(0, 80), id, started: now, anchor: now,
    offset: 0, paused: false, breaks }
}

export function inspect(run: Session, now: number) {
  const total = run.plan.total * 1000
  const end = total + run.plan.finish * 1000
  const at = Math.min(end, run.offset + (run.paused ? 0 : Math.max(0, now - run.anchor)))
  let rested = 0, count = 0
  let current: Span | undefined, next: Span | undefined
  for (const span of run.breaks) {
    if (span.start > at) { next = span; break }
    const consumed = Math.min(at, span.end) - span.start
    rested += consumed
    if (consumed > 0) count++
    if (at < span.end) current = span
  }
  const completed = at >= total
  const phase = at >= end ? 'done' : completed ? 'finish' : current ? 'break' : 'focus'
  const until = completed ? end : current?.end ?? total
  const remaining = until - at
  const length = completed ? end - total : current ? current.end - current.start : total
  const nextChange = !completed && !current && next ? next.start : until
  return { at, phase, completed, current, next, focus: Math.min(at, total) - rested, count, remaining,
    left: Math.max(0, total - at), ratio: length ? remaining / length : 0, nextIn: nextChange - at,
    key: phase === 'break' ? 'break-' + current!.start : phase }
}
export type Snapshot = ReturnType<typeof inspect>

export function pause(run: Session, now: number): Session {
  return { ...run, offset: inspect(run, now).at, anchor: now, paused: !run.paused }
}

export function skip(run: Session, now: number): Session {
  const { phase, at, current } = inspect(run, now)
  if (phase === 'finish') return { ...run, offset: (run.plan.total + run.plan.finish) * 1000, anchor: now }
  if (!current) return run
  // Only shorten the current break. Future random choices and the finish time stay stable.
  return { ...run, breaks: run.breaks.map(b => b === current ? { ...b, end: at } : b) }
}

export function entry(run: Session, now: number): Entry {
  const { at, focus, count, completed } = inspect(run, now)
  const end = completed ? run.anchor + run.plan.total * 1000 - run.offset : now
  return { start: run.started, end: Math.max(run.started, Math.min(now, end)),
    name: run.plan.name, task: run.task, focus: Math.floor(focus / 1000),
    rests: count, completed: at >= run.plan.total * 1000 }
}

/** A native background service can schedule the exact same times as the UI. */
export function schedule(run: Session, now: number) {
  if (run.paused) return []
  const base = run.anchor - run.offset
  const end = base + run.plan.total * 1000
  const events: { at: number; phase: string }[] = []
  for (const b of run.breaks) {
    if (b.start === b.end) continue
    events.push({ at: base + b.start, phase: 'break' })
    if (base + b.end < end) events.push({ at: base + b.end, phase: 'focus' })
  }
  if (run.plan.finish) events.push({ at: end, phase: 'finish' })
  events.push({ at: end + run.plan.finish * 1000, phase: 'done' })
  return events.filter(e => e.at > now)
}
export function validSession(r: Session): boolean {
  return !!r && !issue(r.plan) && plainText(r.task, 80) && /^[a-z0-9-]{8,64}$/.test(r.id) &&
    typeof r.paused === 'boolean' && integer(r.started, 1, 1e14) && integer(r.anchor, 1, 1e14) &&
    integer(r.offset, 0, (r.plan.total + r.plan.finish) * 1000) && Array.isArray(r.breaks) &&
    r.breaks.length <= 501 && r.breaks.every((s, i) => s &&
      integer(s.start, i ? r.breaks[i - 1].end + 1 : 1, r.plan.total * 1000 - 1) &&
      integer(s.end, s.start, r.plan.total * 1000))
}
export function clock(ms: number) {
  const s = Math.ceil(Math.max(0, ms) / 1000)
  return [Math.floor(s / 60), s % 60].map(n => String(n).padStart(2, '0')).join(':')
}
export function duration(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60)
  return [h && h + ' 小时', m && m + ' 分钟', s % 60 && s % 60 + ' 秒'].filter(Boolean).join(' ') || '0 分钟'
}

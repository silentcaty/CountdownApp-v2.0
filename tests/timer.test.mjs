import { test } from 'node:test'
import assert from 'node:assert/strict'
import { begin, clock, duration, entry, inspect, issue, pause, presets, schedule, skip, validSession } from '../web/src/timer.ts'
const t = 1_765_000_000_000
const id = 'd'.repeat(32)
function start(extra = {}, random = () => 0) {
  return begin({ ...presets.classic, ...extra }, '  画图  ', t, id, random)
}

test('legacy random breaks have inclusive bounds and the saved schedule is authoritative', () => {
  assert.equal(start().breaks[0].start, 180000)
  const s = start({}, () => 0.9999999)
  assert.equal(s.breaks[0].start, 300000)
  assert.equal(s.breaks[1].start, 610000)
  assert.equal(s.task, '画图')
  const restored = JSON.parse(JSON.stringify(s))
  assert.ok(validSession(restored))
  assert.deepEqual(inspect(restored, t + 305000), inspect(s, t + 305000))
})
test('a delayed wakeup skips stale reminders and never starts one past zero', () => {
  const s = start({ total: 187, finish: 5 })
  assert.equal(inspect(s, t + 179999).phase, 'focus')
  assert.equal(inspect(s, t + 180000).phase, 'break')
  assert.equal(inspect(s, t + 180000).remaining, 7000)
  assert.equal(inspect(s, t + 187000).phase, 'finish')
  assert.equal(inspect(s, t + 9999999).phase, 'done')
  assert.deepEqual(schedule(s, t).map(x => x.phase), ['break', 'finish', 'done'])
  assert.deepEqual(schedule(s, t + 9999999), [])
  assert.equal(entry(s, t + 9999999).focus, 180)
  assert.equal(entry(s, t + 9999999).end, t + 187000)
})
test('subsecond pause in a break freezes countdown and moves the service alarms', () => {
  let s = pause(start(), t + 183500)
  assert.equal(inspect(s, t + 800000).remaining, 6500)
  assert.deepEqual(schedule(s, t + 800000), [])
  s = pause(s, t + 800000)
  assert.equal(schedule(s, t + 800000)[0].at, t + 806500)
  assert.equal(inspect(s, t + 806500).phase, 'focus')
  assert.equal(inspect(s, t + 806500).focus, 180000)
  assert.equal(inspect(s, t + 806500).count, 1)
})
test('skip credits partial rest, keeps the deadline and does not shift future breaks', () => {
  const s = start(), at = t + 185000
  const next = skip(s, at)
  assert.equal(inspect(next, at).phase, 'focus')
  assert.equal(inspect(next, at).focus, 180000)
  assert.equal(inspect(next, at).left, inspect(s, at).left)
  assert.deepEqual(next.breaks[1], s.breaks[1])
  assert.equal(inspect(skip(s, t + 5400000), t + 5400000).phase, 'done')
})
test('fixed and uninterrupted plans make progress even at one second precision', () => {
  const s = start({ total: 10, min: 2, max: 99, rest: 1, mode: 'fixed', finish: 0 })
  assert.deepEqual(s.breaks, [2, 5, 8].map(n => ({ start: n * 1000, end: n * 1000 + 1000 })))
  assert.equal(entry(s, t + 10000).focus, 7)
  assert.equal(entry(s, t + 10000).completed, true)
  const tiny = start({ total: 1, mode: 'none', finish: 0 })
  assert.equal(inspect(tiny, t + 999).phase, 'focus')
  assert.equal(inspect(tiny, t + 1000).phase, 'done')
  assert.equal(clock(999), '00:01')
  assert.equal(clock(5400000), '90:00')
  assert.equal(duration(3663), '1 小时 1 分钟 3 秒')
})
test('reject corrupt or unbounded plans and snapshots', () => {
  for (const bad of [{ total: NaN }, { min: 321 }, { min: 0 }, { rest: -1 }, { finish: 7201 },
    { name: ' ' }, { mode: 'bad' }, { total: 86400, min: 1, rest: 1 }]) assert.throws(() => start(bad))
  assert.ok(!issue(presets.deep))
  assert.ok(!validSession({ ...start(), breaks: [{ start: 1000, end: 999 }] }))
})
test('10,000 randomized timeline checks stay monotone and match native events', () => {
  let seed = 37
  function random() { seed = seed * 16807 % 2147483647; return seed / 2147483647 }
  for (let i = 0; i < 100; ++i) {
    const s = start({ total: 30 + i, min: 2, max: 6, rest: 1 + i % 7, finish: i % 5 }, random)
    let prev = 0
    for (let j = 0; j < 100; ++j) {
      const now = t + j * 1759
      const view = inspect(s, now)
      assert.ok(view.focus >= prev && view.focus <= view.at && view.ratio >= 0 && view.ratio <= 1)
      prev = view.focus
      const event = schedule(s, now)[0]
      if (event) {
        assert.equal(event.at - now, view.nextIn)
        assert.equal(inspect(s, event.at).phase, event.phase)
      } else assert.equal(view.phase, 'done')
    }
  }
})

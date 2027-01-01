import { test } from 'node:test'
import assert from 'node:assert/strict'
import { empty, fresh, write, getPreferences, history, set } from '../web/src/data.ts'
import { normalize, reconcile } from '../web/src/sync.ts'

const sample = { name: '番茄', task: '阅读', start: 111, end: 222, focus: 100, rests: 0, completed: true }
function server() {
  let created = false
  const files = new Map()
  const log = []
  return { files, log, send: async ({ method, file, body }) => {
    log.push(method)
    if (method === 'MKCOL') { created = true; return { status: 201 } }
    if (!created) return { status: 404 }
    if (method === 'PROPFIND') return { status: 207, body: JSON.stringify([...files.keys()]) }
    assert.match(file, /^[a-f0-9]{32}\.json$/)
    if (method === 'GET') return { status: 200, body: files.get(file) }
    if (method === 'PUT') { files.set(file, body); return { status: 204 } }
    throw new Error('Unsupported method')
  } }
}
async function sync(s, remote) {
  s.library = await reconcile(s.device, () => s.library, remote.send, undefined, JSON.parse)
}
test('three clients eventually converge under concurrent offline edits, including tombstones', async () => {
  const dir = server(), devices = [fresh(), fresh(), fresh()]
  const [pc, mac, android] = devices
  await sync(pc, dir)
  assert.deepEqual(dir.log, ['PROPFIND', 'MKCOL', 'PROPFIND', 'PUT'])
  for (const device of devices) write(device, 'h:' + device.device, sample)
  set(mac, 'theme', 'dark')
  set(android, 'goal', 90)
  const round = () => Promise.all(devices.map(d => sync(d, dir)))
  await round()
  await round()
  assert.equal(dir.files.size, 3)
  for (const device of devices) {
    assert.deepEqual(pc.library, device.library)
    assert.equal(history(device).length, 3)
    assert.equal(getPreferences(device).goal, 90)
    assert.equal(getPreferences(device).theme, 'dark')
  }
  write(pc, 'h:' + mac.device, null)
  await sync(pc, dir)
  await round()
  assert.equal(history(android).length, 2)
  const count = dir.log.filter(m => m === 'PUT').length
  await round()
  assert.equal(dir.log.filter(m => m === 'PUT').length, count, 'no redundant writes')
})
test('stop before upload on corrupt remote data, login failure or invalid endpoint', async () => {
  const dir = server(), s = fresh()
  await sync(s, dir)
  dir.files.set(s.device + '.json', '{bad')
  await assert.rejects(sync(s, dir), /云端记录损坏/)
  assert.equal(dir.log.at(-1), 'GET')
  await assert.rejects(reconcile(s.device, empty, async () => ({ status: 401 })), /授权失败/)
  for (const url of ['file:///foo', 'http://host/', 'https://user:secret@host', 'https://host/?foo']) {
    assert.throws(() => normalize({ url, user: 'me', password: 'pass' }))
  }
  assert.equal(normalize({ url: 'https://example.org/a b', user: 'me', password: 'pass' }).url,
    'https://example.org/a%20b/')
})
test('keep local changes while a slow write is pending and on network failure', async () => {
  const s = fresh(), dir = server()
  const send = dir.send
  dir.send = async req => {
    if (req.method === 'PUT') set(s, 'theme', 'light')
    return send(req)
  }
  await sync(s, dir)
  assert.equal(getPreferences(s).theme, 'light')
  dir.send = async () => { throw new Error('offline') }
  await assert.rejects(sync(s, dir), /offline/)
  assert.equal(getPreferences(s).theme, 'light')
})

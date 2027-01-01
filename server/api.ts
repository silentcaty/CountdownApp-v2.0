// The API is for the installed clients. Browser pages use no API key or cookies.
import { empty, validate, type Change, type Library } from '../web/src/data.ts'
import { integer, validSession, type Session } from '../web/src/timer.ts'

type Value = string | number
interface Statement {
  bind(...args: Value[]): Statement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  run(): Promise<{ meta: { changes: number } }>
}
export interface Store {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>
}
type Dict = Record<string, unknown>
type Clock = { uid: string; device: string; title: string; rev: number; run: string | null;
  opid: string; owner: string; updated: number; cursor: number }
type AccountRow = { id: string; user: string; salt: string; verifier: string; rescue: string }
const encoder = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
const random = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)))
const digest = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))
const day = 86400000
const id = /^[a-f0-9]{32}$/
const proof = /^[a-f0-9]{64}$/
const deviceTypes = new Set(['Windows', 'Android', 'macOS'])
const text = (x: unknown) => typeof x === 'string' ? x : ''
const safe = (x: unknown) => integer(x, 0, Number.MAX_SAFE_INTEGER)
const query = (db: Store, sql: string, ...args: Value[]) => db.prepare(sql).bind(...args)

class Failure extends Error {
  status: number
  constructor(status: number, code: string) { super(code); this.status = status }
}
function requireValue(yes: unknown, code = 'invalid', status = 400): asserts yes {
  if (!yes) throw new Failure(status, code)
}
function reply(fields: Dict, status = 200) {
  return Response.json({ ...fields, now: Date.now() }, { status, headers: {
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'", 'Referrer-Policy': 'no-referrer',
  } })
}
async function read(req: Request) {
  requireValue(req.method === 'POST', 'method', 405)
  requireValue(req.headers.get('content-type')?.split(';')[0].trim() === 'application/json', 'media', 415)
  const max = 192 * 1024
  const stream = req.body?.getReader()
  requireValue(stream && Number(req.headers.get('content-length') || 0) <= max, 'size', 413)
  let bytes = 0, data = ''
  const decoder = new TextDecoder()
  for (;;) {
    const block = await stream.read()
    if (block.done) break
    bytes += block.value.byteLength
    if (bytes > max) { await stream.cancel(); throw new Failure(413, 'size') }
    data += decoder.decode(block.value, { stream: true })
  }
  let obj
  try { obj = JSON.parse(data + decoder.decode()) } catch { throw new Failure(400, 'invalid') }
  requireValue(obj && typeof obj === 'object' && !Array.isArray(obj))
  return obj as Dict
}

// The app first derives a service-specific login secret with PBKDF2 (600k rounds).
// The server additionally salts it per account. A database dump cannot be used as a login secret.
async function verifier(secret: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits'])
  return hex(new Uint8Array(await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: encoder.encode(salt), hash: 'SHA-256', iterations: 100000,
  }, key, 256)))
}
async function same(left: string, right: string) {
  // Standard WebCrypto comparison, including in the standalone Node host.
  const key = await crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(left))
  return crypto.subtle.verify('HMAC', key, mac, encoder.encode(right))
}
async function limit(db: Store, key: string, ceiling: number, period = 600000) {
  const now = Date.now(), slice = Math.floor(now / period)
  const slot = await digest(key + ':' + slice)
  const n = await query(db, `INSERT INTO limits (bucket,count,expires) VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count`, slot, (slice+1)*period).first<{count:number}>()
  requireValue(n && n.count <= ceiling, 'slow', 429)
  if (n.count === 1) await query(db, 'DELETE FROM limits WHERE bucket IN (SELECT bucket FROM limits WHERE expires<=? LIMIT 100)', now).run()
}
async function identity(db: Store, body: Dict, ip: string) {
  const user = text(body.user).normalize('NFKC').trim().toLowerCase()
  const secret = text(body.secret), op = body.op, title = text(body.title)
  requireValue(/^[a-z0-9_\-\u3400-\u9fff]{3,32}$/.test(user) && proof.test(secret) && deviceTypes.has(title))
  const register = op === 'register', recover = op === 'recover'
  await limit(db, 'access:' + ip, ip ? 60 : 300)
  await limit(db, 'account:' + user, 16)
  if (register) await limit(db, 'enroll:' + ip, ip ? 16 : 120, 3600000)
  const row = await query(db, 'SELECT * FROM accounts WHERE user=?', user).first<AccountRow>()
  const created = Date.now(), uid = row?.id || random(16), token = random(32), device = random(16)
  const expires = created + 90 * day
  const salt = register || recover || !row ? random(16) : row.salt
  const result = await verifier(secret, salt)
  const rescue = register || recover ? random(16) : ''
  const changes: Statement[] = []
  if (register) {
    requireValue(!row, 'name_taken', 409)
    changes.push(query(db, `INSERT INTO accounts(id,user,salt,verifier,rescue,created) VALUES(?,?,?,?,?,?)`,
      uid, user, salt, result, await digest(rescue), created))
    changes.push(query(db, 'INSERT INTO clocks(uid) VALUES (?)', uid))
  } else if (recover) {
    const code = text(body.code).toLowerCase().replace(/[\s-]/g, '')
    requireValue(id.test(code) && await same(await digest(code), row?.rescue || '0'.repeat(64)) && row, 'recovery', 403)
    changes.push(query(db, `UPDATE accounts SET salt=?,verifier=?,rescue=? WHERE id=? AND rescue=?`,
      salt, result, await digest(rescue), uid, row.rescue))
    // If a second reset raced this one, its stale recovery code cannot revoke any devices.
    changes.push(query(db, 'DELETE FROM devices WHERE uid=? AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND salt=?)', uid, uid, salt))
  } else {
    requireValue(await same(result, row?.verifier || '0'.repeat(64)) && row, 'credentials', 403)
  }
  // A concurrent reset also invalidates a login that verified the previous password.
  changes.push(query(db, `INSERT INTO devices(id,uid,token,title,created,expires)
    SELECT ?,id,?,?,?,? FROM accounts WHERE id=? AND salt=? AND verifier=?`,
    device, await digest(token), title, created, expires, uid, salt, result))
  changes.push(query(db, `DELETE FROM devices WHERE uid=? AND (expires<=? OR id IN
    (SELECT id FROM devices WHERE uid=? AND id<>? ORDER BY created DESC LIMIT -1 OFFSET 11))`, uid, created, uid, device))
  let applied
  try { applied = await db.batch(changes) } catch (e) {
    if (register && /unique constraint/i.test(String(e))) throw new Failure(409, 'name_taken')
    throw e
  }
  requireValue(applied[applied.length - 2].meta.changes === 1, 'credentials', 403)
  return reply({ user, uid, token, device, expires, ...(rescue ? { rescue } : {}) })
}

async function head(db: Store, token: string, rev: number) {
  const row = await query(db, `SELECT d.uid, d.id device, d.title,c.rev,c.owner,c.opid,c.updated,
    CASE WHEN c.rev<>? THEN c.run ELSE NULL END run,
    COALESCE((SELECT MAX(seq) FROM items WHERE uid=d.uid),0) cursor
    FROM devices d JOIN clocks c ON d.uid=c.uid WHERE d.token=? AND d.expires>?`, rev, token, Date.now()).first<Clock>()
  requireValue(row, 'expired', 401)
  return row
}
function validRun(value: unknown) {
  if (value === null) return true
  if (!value || typeof value !== 'object') return false
  const run = value as Session
  try {
    return validSession(run) && id.test(run.id) && encoder.encode(JSON.stringify(run)).byteLength < 48000
  } catch { return false }
}
function library(obj: unknown) {
  const records = obj ?? {}
  try {
    const data = validate({ version: 3, records } as Library)
    const all = Object.entries(data.records)
    if (all.length <= 64 && all.every(([, c]) =>
      c.at < Date.now() + 366 * day && encoder.encode(JSON.stringify(c)).length < 2048)) return all
  } catch { /* never echo user data */ }
  throw new Failure(400, 'records')
}
async function exchange(db: Store, body: Dict, token: string, signal: AbortSignal) {
  const rev = body.rev, cursor = body.cursor
  requireValue(integer(rev, -1, Number.MAX_SAFE_INTEGER) && safe(cursor))
  const mutation = body.mutation as Dict | undefined
  const incoming = library(body.records)
  const start = Date.now()
  let state = await head(db, token, rev)
  const writes: Statement[] = []
  const auth = 'EXISTS(SELECT 1 FROM devices WHERE uid=? AND token=? AND expires>?)'
  const owner = state.uid
  let conflict = false
  if (mutation) {
    const opid = text(mutation.id)
    requireValue(id.test(opid) && safe(mutation.base) && validRun(mutation.run))
    if (state.opid !== opid) {
      if (state.rev !== mutation.base) conflict = true
      else writes.push(query(db, `UPDATE clocks SET run=?,rev=rev+1,owner=?,opid=?,updated=?
        WHERE uid=? AND rev=? AND ${auth}`, JSON.stringify(mutation.run), state.title, opid,
        Date.now(), owner, mutation.base, owner, token, Date.now()))
    }
  }
  // REPLACE gives changed keys a new monotonically increasing cursor. Old versions and
  // duplicate submissions do not get a new cursor. Deleted records retain a tombstone.
  for (const [name, cell] of incoming) {
    writes.push(query(db, `INSERT OR REPLACE INTO items(uid,name,clock,author,payload)
      SELECT ?,?,?,?,? WHERE ${auth} AND NOT EXISTS
      (SELECT 1 FROM items WHERE uid=? AND name=? AND (clock>? OR (clock=? AND author>=?)))`,
    owner, name, cell.at, cell.by, JSON.stringify(cell.value), owner, token, Date.now(),
    owner, name, cell.at, cell.at, cell.by))
  }
  if (writes.length) {
    await db.batch(writes)
    state = await head(db, token, rev)
    if (mutation && state.opid !== mutation.id) conflict = true
  } else if (body.watch === true && !mutation && state.rev === rev && state.cursor === cursor) {
    // The request returns immediately on a change. The native hosts let writes run
    // independently of this bounded long poll, including in a minimized desktop window.
    for (let i=0; i<14 && Date.now() - start < 12500 && !signal.aborted; i++) {
      await new Promise(resolve => setTimeout(resolve, 750))
      state = await head(db, token, rev)
      if (state.rev !== rev || state.cursor !== cursor) break
    }
  }
  const page = empty()
  let position = cursor
  if (state.cursor > cursor) {
    const rows = await query(db, `SELECT seq,name,clock,author,payload FROM items
      WHERE uid=? AND seq>? ORDER BY seq LIMIT 96`, owner, cursor)
      .all<{seq:number; name:string; clock:number; author:string; payload:string}>()
    for (const r of rows.results) {
      page.records[r.name] = { at: r.clock, by: r.author, value: JSON.parse(r.payload) } as Change
      position = r.seq
    }
  }
  return reply({ uid: owner, rev: state.rev, owner: state.owner, opid: state.opid, updated: state.updated,
    ...((state.run !== null) ? { run: JSON.parse(state.run) } : {}),
    cursor: position, more: state.cursor > position, records: page.records, conflict,
    elapsed: Date.now() - start })
}
async function accountAction(db: Store, body: Dict, token: string) {
  const me = await head(db, token, -1)
  if (body.op === 'devices') {
    const { results } = await query(db, `SELECT id,title,created,expires FROM devices
      WHERE uid=? AND expires>? ORDER BY created DESC`, me.uid, Date.now()).all()
    return reply({ devices: results, device: me.device })
  }
  if (body.op === 'logout') {
    await query(db, 'DELETE FROM devices WHERE uid=? AND id=?', me.uid, me.device).run()
  } else if (body.op === 'revoke') {
    const target = text(body.device)
    requireValue(id.test(target) && target !== me.device)
    await query(db, 'DELETE FROM devices WHERE uid=? AND id=? AND EXISTS(SELECT 1 FROM devices WHERE token=?)', me.uid, target, token).run()
  } else if (body.op === 'delete' || body.op === 'password') {
    await limit(db, 'sensitive:' + me.uid, 8)
    const current = await query(db, 'SELECT * FROM accounts WHERE id=?', me.uid).first<AccountRow>()
    const secret = text(body.secret)
    requireValue(current && proof.test(secret) && await same(await verifier(secret, current.salt), current.verifier), 'credentials', 403)
    if (body.op === 'delete') {
      const result = await query(db, `DELETE FROM accounts WHERE id=? AND salt=? AND EXISTS
        (SELECT 1 FROM devices WHERE uid=? AND token=?)`, me.uid, current.salt, me.uid, token).run()
      requireValue(result.meta.changes > 0, 'expired', 401)
    } else {
      const next = text(body.next), salt = random(16), rescue = random(16)
      requireValue(proof.test(next) && next !== secret, 'same_password')
      const result = await db.batch([
        query(db, `UPDATE accounts SET salt=?,verifier=?,rescue=? WHERE id=? AND salt=?
          AND EXISTS(SELECT 1 FROM devices WHERE uid=? AND token=?)`,
        salt, await verifier(next, salt), await digest(rescue), me.uid, current.salt, me.uid, token),
        query(db, 'DELETE FROM devices WHERE uid=? AND id<>? AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND salt=?)',
          me.uid, me.device, me.uid, salt),
      ])
      requireValue(result[0].meta.changes === 1, 'expired', 401)
      return reply({ rescue })
    }
  } else throw new Failure(400, 'invalid')
  return reply({ success: true })
}
export async function serve(req: Request, db?: Store): Promise<Response> {
  try {
    const path = new URL(req.url).pathname
    requireValue(db, 'storage', 503)
    if (path === '/api/health' && req.method === 'GET') {
      await db.prepare('SELECT rev FROM clocks LIMIT 0').all()
      return reply({ service: 'countdown', protocol: 1 })
    }
    requireValue(path === '/api/v1', 'unknown', 404)
    const body = await read(req)
    if (['register', 'login', 'recover'].includes(text(body.op)))
      return await identity(db, body, req.headers.get('cf-connecting-ip') || '')
    const token = req.headers.get('X-Countdown-Session') || ''
    requireValue(proof.test(token), 'expired', 401)
    const key = await digest(token)
    if (body.op === 'sync') return await exchange(db, body, key, req.signal)
    return await accountAction(db, body, key)
  } catch (error) {
    return error instanceof Failure ? reply({ error: error.message }, error.status) : reply({ error: 'unavailable' }, 503)
  }
}

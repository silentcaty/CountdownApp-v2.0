import { empty, merge, validate, type Library } from './data.ts'

export interface Account { user: string; url: string }
export interface Login extends Account { password: string }
export interface DavRequest {
  method: 'MKCOL' | 'PROPFIND' | 'GET' | 'PUT'
  file: string
  body: string
  login?: Login
}
export interface DavReply { status: number; body: string }
export type Dav = (request: DavRequest) => Promise<DavReply>

export function normalize(login: Login) {
  let endpoint: URL
  try { endpoint = new URL(login.url.trim()) } catch { throw new Error('请输入完整的 WebDAV 地址') }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash || endpoint.search)
    throw new Error('请使用 HTTPS 目录地址，账号和密码需单独填写')
  if (!login.user.trim() || !login.password || /[:\r\n]/.test(login.user) || /[\r\n]/.test(login.password))
    throw new Error('请检查账号和应用密码')
  return { url: endpoint.href.replace(/\/*$/, '/'), user: login.user.trim(), password: login.password }
}
function check(reply: DavReply, allowed: number[]) {
  if (allowed.includes(reply.status)) return reply.body
  switch (reply.status) {
    case 401: case 403: throw new Error('授权失败，请核对应用密码与目录读写权限')
    case 404: case 409: throw new Error('找不到 WebDAV 目录，请检查地址或稍后重试')
    case 429: throw new Error('同步过于频繁，请稍后重试')
    case 507: throw new Error('网盘空间不足，请先清理网盘')
    default: throw new Error(`同步失败（HTTP ${reply.status}），请检查网盘地址和服务状态`)
  }
}

export function listFiles(xml: string) {
  // Only extract our own fixed-format basenames. Never request a server-provided URL.
  const data = new DOMParser().parseFromString(xml, 'application/xml')
  if (data.documentElement.localName !== 'multistatus' || data.querySelector('parsererror'))
    throw new Error('服务返回的目录列表无效，请检查 WebDAV 地址')
  const names = new Set<string>()
  for (const node of data.getElementsByTagNameNS('*', 'href')) {
    const name = node.textContent?.trim().split('/').pop() || ''
    if (/^[a-f0-9]{32}\.json$/.test(name)) names.add(name)
  }
  if (names.size > 64) throw new Error('同步目录中的设备文件过多，请检查网盘')
  return [...names].sort()
}
const stable = (lib: Library) =>
  JSON.stringify({ version: 3, records: Object.fromEntries(Object.entries(lib.records).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) })

/** Each installation writes exactly one file. Two clients syncing at the same instant
 * cannot clobber one another, including on servers without conditional PUT support. */
export async function reconcile(device: string, read: () => Library, dav: Dav,
  login?: Login, parse = listFiles) {
  if (!/^[a-f0-9]{32}$/.test(device)) throw new Error('本机标识无效')
  const request = (method: DavRequest['method'], file = '', body = '') =>
    dav({ method, file, body, login })
  let list = await request('PROPFIND')
  if (list.status === 404) {
    check(await request('MKCOL'), [200, 201, 204, 405])
    list = await request('PROPFIND')
  }
  const files = parse(check(list, [207]))
  const own = device + '.json'
  let cloud = empty(), previous = ''
  for (const file of files) {
    const body = check(await request('GET', file), [200])
    let library: Library
    try { library = validate(JSON.parse(body)) }
    catch { throw new Error('云端记录损坏或版本不兼容，本次未覆盖任何数据') }
    if (file === own) previous = stable(library)
    cloud = validate(merge(cloud, library))
  }
  const result = validate(merge(read(), cloud))
  const content = stable(result)
  if (content !== previous) check(await request('PUT', own, content), [200, 201, 204])
  // A session might have finished during PUT.
  return validate(merge(read(), result))
}

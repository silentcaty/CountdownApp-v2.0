import http from 'node:http'
import https from 'node:https'
import { readFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { serve } from './api.ts'
import { openStore } from './sqlite.mjs'

// Use an HTTPS reverse proxy on the same machine or provide a certificate and private key.
const env = process.env
const folder = resolve(env.COUNTDOWN_DATA || join(homedir(), '.countdown-server'))
mkdirSync(folder, { recursive: true, mode: 0o700 })
const store = openStore(join(folder, 'account.sqlite'))
const secure = Boolean(env.COUNTDOWN_CERT && env.COUNTDOWN_TLS_KEY)
const host = secure ? env.COUNTDOWN_BIND || '127.0.0.1' : '127.0.0.1'
const port = Number(env.PORT || 8787)
async function handler(input, output) {
  const ctrl = new AbortController()
  output.on('close', () => ctrl.abort())
  try {
    const headers = new Headers()
    for (const name of ['content-type','content-length','x-countdown-session']) {
      if (input.headers[name]) headers.set(name, input.headers[name])
    }
    const ip = env.COUNTDOWN_BEHIND_PROXY === '1' && host === '127.0.0.1' && input.headers['x-real-ip']
      ? input.headers['x-real-ip'] : input.socket.remoteAddress
    headers.set('cf-connecting-ip', ip)
    const method = input.method
    const req = new Request('https://localhost' + input.url, {
      headers, method, signal: ctrl.signal,
      ...(['GET','HEAD'].includes(method) ? {} : {body: input, duplex: 'half'}),
    })
    const res = await serve(req, store)
    output.writeHead(res.status, Object.fromEntries(res.headers))
    output.end(Buffer.from(await res.arrayBuffer()))
  } catch {
    output.writeHead(400).end()
  }
}
const server = secure
  ? https.createServer({ key: readFileSync(env.COUNTDOWN_TLS_KEY), cert: readFileSync(env.COUNTDOWN_CERT), minVersion: 'TLSv1.2' }, handler)
  : http.createServer(handler)
server.requestTimeout = 25000
server.headersTimeout = 12000
server.listen(port,host,()=>console.log('Countdown service listening on', host, port))
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(()=>store.close()))

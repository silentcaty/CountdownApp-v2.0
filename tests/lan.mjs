// Both listeners and client stay on loopback. No desktop or user profile is required.
import { spawn } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { uuid, fresh, set } from '../web/src/data.ts'
import { begin, pause, presets } from '../web/src/timer.ts'
import { secret } from '../web/src/cloud.ts'
import { cues } from '../web/src/sounds.ts'

const exe=resolve(process.argv[2] || 'build/CountdownLocal.exe')
const directory=await mkdtemp(resolve(tmpdir(),'countdown-lan-'))
const url='https://127.0.0.1:46435/'
const qa={ user:'本机_'+uuid().slice(0,8),title:'Windows' }
qa.secret=await secret(qa.user,uuid())
let host, cert
function processLine(child) {
  return new Promise((resolve,reject)=>{
    child.on('error',reject)
    const lines=createInterface({input:child.stdout})
    lines.once('line',s=>{try{resolve(JSON.parse(s))}catch(e){reject(e)}})
    lines.once('close',()=>reject(Error('Local service closed without a response')))
  })
}
async function start() {
  host=spawn(exe,['test-loopback',directory,'10.0.2.2'],{windowsHide:true})
  const hello=await processLine(host)
  assert.ok(!hello.error,hello.error)
  if(cert)assert.equal(hello.cert,cert)
  cert=hello.cert
  assert.ok(cert?.length>200)
  return hello
}
async function stop(){
  if(host?.exitCode!==null)return
  const closed=once(host,'exit')
  host.stdin.end('stop')
  await closed
}
async function call(payload) {
  const child=spawn(exe,['client'],{windowsHide:true})
  const line=processLine(child)
  child.stdin.end(JSON.stringify(payload))
  return line
}
async function send(body,token='',status=200) {
  const reply=await call({url,cert,token,body:JSON.stringify(body)})
  assert.equal(reply.status,status,reply.error||body.op+' unexpected response')
  return JSON.parse(reply.body)
}
const sync=(token,options={},status)=>send({op:'sync',cursor:0,rev:-1,...options},token,status)

try {
  assert.equal((await start()).registered,false)
  const discovery=await call({url,probe:true})
  assert.equal(discovery.cert,cert)
  assert.equal((await call({url:'https://example.com:46435/',probe:true})).error,'address')
  assert.equal((await call({url,cert:'wrong',body:'{}'})).error,'peer')
  const pc=await send({...qa,op:'register'})
  assert.ok(pc.rescue)
  const phone=await send({...qa,title:'Android',op:'login'})
  const mac=await send({...qa,title:'macOS',op:'login'})
  const waiting=sync(phone.token,{rev:0,watch:true})
  const since=Date.now()
  const run=begin(presets.classic,'局域网互控',since,uuid())
  const first=await sync(pc.token,{mutation:{base:0,id:uuid(),run}})
  assert.deepEqual((await waiting).run,run)
  const paused=pause(run,Date.now())
  await sync(phone.token,{mutation:{base:first.rev,id:uuid(),run:paused}})
  assert.deepEqual((await sync(mac.token)).run,paused)
  const resumed=pause(paused,Date.now())
  await sync(mac.token,{mutation:{base:2,id:uuid(),run:resumed}})
  assert.deepEqual((await sync(pc.token)).run,resumed)
  assert.equal((await sync(pc.token,{mutation:{base:1,id:uuid(),run:null}})).conflict,true)
  await sync(pc.token,{mutation:{base:3,id:uuid(),run:{...run,breaks:[{start:-1,end:2}]}}},400)
  assert.equal((await sync(phone.token)).rev,3)
  const local=fresh()
  for (const [sound] of cues) {
    set(local,'sound',sound)
    const result=await sync(pc.token,{records:local.library.records})
    assert.equal(result.records['s:sound'].value,sound)
  }
  await sync(pc.token,{records:{'s:sound':{value:'invalid',at:Date.now(),by:uuid()}}},400)
  const persisted=await readFile(resolve(directory,'account.json'),'utf8')
  for(const value of [pc.token,pc.rescue,phone.token,mac.token,qa.secret]) assert.ok(!persisted.includes(value))
  await stop()
  assert.equal((await start()).registered,true)
  assert.deepEqual((await sync(phone.token)).run,resumed)
  await send({op:'revoke',device:mac.device},pc.token)
  await sync(mac.token,{},401)
  const next=await secret(qa.user,uuid())
  const changed=await send({op:'password',secret:qa.secret,next},pc.token)
  await sync(phone.token,{},401)
  await send({...qa,op:'recover',code:pc.rescue},'',403)
  const back=await send({...qa,op:'recover',code:changed.rescue})
  await send({op:'delete',secret:qa.secret},back.token)
  await sync(back.token,{},401)
  await stop()
  assert.equal((await start()).registered,false)
  console.log('OK pinned TLS, private endpoint scope, start, pause, resume, all cues, durable restart, revocation, reset and deletion')
} finally {
  await stop()
  if(directory.startsWith(resolve(tmpdir(),'countdown-lan-'))) await rm(directory,{recursive:true,force:true})
}

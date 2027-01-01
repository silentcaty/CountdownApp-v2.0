// Standalone integration check. Only touches a fresh, randomly named account and removes it on exit.
import assert from 'node:assert/strict'
import { pbkdf2Sync, randomBytes } from 'node:crypto'
import { uuid, fresh, set } from '../web/src/data.ts'
import { Live, attach, request } from '../web/src/cloud.ts'
import { begin, pause, presets, inspect } from '../web/src/timer.ts'
const origin = new URL(process.argv[2] || 'http://127.0.0.1:8793')
if (!['localhost','127.0.0.1'].includes(origin.hostname) && origin.protocol !== 'https:') throw Error('HTTPS required')
const user = 'qa_' + uuid().slice(0,16)
const secret = pbkdf2Sync(randomBytes(32),'Countdown/v1/'+user,600000,32,'sha256').toString('hex')
const send = async (body,token,code=200) => {
  const response = await fetch(new URL('/api/v1', origin), {method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json', ...(token ? { 'X-Countdown-Session': token } : {})},
    signal:AbortSignal.timeout(22000),body:JSON.stringify(body)})
  if (!response.headers.get('content-type')?.includes('application/json')) throw Error(body.op+' returned HTTP '+response.status)
  const data = await response.json()
  assert.equal(response.status,code,body.op + ' returned ' + response.status + ' ' + (data.error || ''))
  return data
}
const sync = (device, params={},code)=>send({op:'sync',cursor:0,rev:-1,...params},device.token,code)
let pc
try {
  pc=await send({op:'register',user,secret,title:'Windows'})
  assert.match(pc.rescue,/^[0-9a-f]{32}$/)
  const phone=await send({op:'login',user,secret,title:'Android'})
  const mac=await send({op:'login',user,secret,title:'macOS'})
  const initial=await sync(phone)
  assert.equal(initial.run,null)
  const watch=sync(phone,{watch:true,rev:0})
  await new Promise(r=>setTimeout(r,400))
  let at=Date.now()
  const run=begin(presets.classic,'多端计时测试',at,uuid())
  const started=await sync(pc,{rev:0,mutation:{base:0,id:uuid(),run}})
  assert.equal(started.rev,1)
  assert.deepEqual((await watch).run,run)
  console.log('Start propagated from PC to Android in',Date.now()-at,'ms')
  const paused=pause(run,Date.now())
  const wait=sync(pc,{watch:true,rev:1})
  await new Promise(r=>setTimeout(r,400))
  at=Date.now()
  const second=await sync(phone,{rev:1,mutation:{base:1,id:uuid(),run:paused},records:{'s:goal':{by:uuid(),at:Date.now(),value:67},'s:sound':{by:uuid(),at:Date.now(),value:'glass'}}})
  assert.equal(second.rev,2)
  const seen=await wait
  assert.deepEqual(seen.run,paused)
  assert.equal(inspect(seen.run,Date.now()+20000).remaining,inspect(paused,Date.now()).remaining)
  console.log('Pause propagated from Android to PC in',Date.now()-at,'ms')
  const macState=await sync(mac)
  assert.equal(macState.records['s:goal'].value,67)
  assert.equal(macState.records['s:sound'].value,'glass')
  const resumed=pause(macState.run,Date.now())
  await sync(mac,{rev:2,mutation:{base:2,id:uuid(),run:resumed}})
  assert.deepEqual((await sync(phone)).run,resumed)
  assert.equal((await sync(pc,{rev:1,mutation:{id:uuid(),base:1,run:null}})).conflict,true)
  // Repeat with the exact sync state machine used by the production apps.
  if (origin.protocol==='https:') {
    const client=device=>{
      const state=fresh()
      attach(state,device.uid)
      state.autoSync=false
      const live=new Live(state,{
        send:payload=>request(async args=>{
          const reply=await fetch(new URL('api/v1',args.url),{
            method:'POST',body:args.body,redirect:'error',signal:AbortSignal.timeout(22000),
            headers:{'Content-Type':'application/json','X-Countdown-Session':device.token}
          })
          return {body:await reply.text(),status:reply.status}
        },origin.href,payload),
        received:()=>{},failed:e=>{throw e},visible:()=>true,
      })
      return live
    }
    const clients=[pc,phone,mac].map(client)
    try {
      const [a,b,c]=clients
      await Promise.all(clients.map(l=>l.sync()))
      for(const l of clients) assert.deepEqual(l.state.session,resumed)
      b.state.session=pause(b.state.session,Date.now())
      b.markClock()
      set(b.state,'sound','bowl')
      assert.ok(await b.sync())
      await Promise.all([a.sync(),c.sync()])
      assert.deepEqual(a.state.session,b.state.session)
      assert.deepEqual(c.state.session,b.state.session)
      assert.equal(c.state.library.records['s:sound'].value,'bowl')
      c.state.session=null
      c.markClock()
      await c.sync()
      await b.sync()
      assert.equal(b.state.session,null)
      console.log('Production client loop: resume, remote pause, sound and stop verified')
    } finally { for(const l of clients) l.stop() }
  }
  const peers=await send({op:'devices'},pc.token)
  assert.equal(peers.devices.length,3)
  await send({op:'revoke',device:phone.device},pc.token)
  await sync(phone,{},401)
  console.log('Third device, incremental updates, stale operation rejection and revocation verified')
} finally {
  if(pc){
    await send({op:'delete',secret},pc.token)
    await sync(pc,{},401)
    console.log('Temporary account removed, session rejected')
  }
}

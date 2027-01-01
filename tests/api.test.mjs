import test from 'node:test'
import assert from 'node:assert/strict'
import { openStore } from '../server/sqlite.mjs'
import { serve } from '../server/api.ts'
import { begin, pause, presets } from '../web/src/timer.ts'
import { uuid } from '../web/src/data.ts'

const secret = '3'.repeat(64), next = '9'.repeat(64)
const registration = (user = 'focus.cat'.replace('.','_')) => ({op:'register', user, secret, title:'Windows'})
function setup(t) {
  const db = openStore()
  t.after(() => db.close())
  const send = async (body, token='', status=200) => {
    const req = new Request('https://test.invalid/api/v1', {
      method:'POST', headers:{'Content-Type':'application/json','X-Countdown-Session':token},
      body:JSON.stringify(body),
    })
    const result = await serve(req, db)
    const value = await result.json()
    assert.equal(result.status, status, body.op + ' ' + value.error)
    return value
  }
  const sync = (token, data={}, status) => send({op:'sync',cursor:0,rev:-1,...data},token,status)
  return {send, sync, db}
}
test('account access is isolated, expiring and revocable without leaking secrets', async t => {
  const {send,sync,db}=setup(t)
  const a=await send(registration())
  const b=await send(registration('another'))
  assert.notEqual(a.uid,b.uid)
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM accounts').all()).includes(a.rescue))
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM devices').all()).includes(a.token))
  await send(registration(),'',409)
  const login = {...registration(),op:'login',title:'Android'}
  await send({...login,secret:next},'',403)
  const phone=await send(login)
  const peers=await send({op:'devices'},a.token)
  assert.equal(peers.devices.length,2)
  assert.ok(!JSON.stringify(peers).includes(phone.token))
  await send({op:'revoke',device:phone.device},b.token)
  await sync(phone.token)
  await send({op:'revoke',device:phone.device},a.token)
  await sync(phone.token,{},401)
  await sync('',{},401)
  db.prepare('UPDATE devices SET expires=0 WHERE uid=?').bind(a.uid).run()
  await sync(a.token,{},401)
  await sync(b.token)
})
test('two devices share one randomized session, wake a long poll, reject a stale action and deduplicate replay',async t=>{
  const {send,sync}=setup(t)
  const pc=await send(registration())
  const mobile=await send({...registration(),op:'login',title:'Android'})
  const other=await send(registration('other'))
  const run=begin(presets.classic,'读书',Date.now(),uuid())
  const waiting=sync(mobile.token,{rev:0,watch:true})
  await new Promise(r=>setTimeout(r,65))
  const start={base:0,id:uuid(),run}
  assert.equal((await sync(pc.token,{rev:0,mutation:start})).rev,1)
  const read=await waiting
  assert.deepEqual(read.run,run)
  assert.equal(read.owner,'Windows')
  assert.equal((await sync(pc.token,{rev:0,mutation:start})).rev,1)
  const paused=pause(run,Date.now())
  const write=await sync(mobile.token,{rev:1,mutation:{id:uuid(),base:1,run:paused}})
  assert.deepEqual(write.run,paused)
  const stale=await sync(pc.token,{rev:1,mutation:{id:uuid(),base:1,run:null}})
  assert.equal(stale.conflict,true)
  assert.equal(stale.run.paused,true)
  const active=await sync(pc.token,{rev:2,mutation:{id:uuid(),base:2,run:pause(paused,Date.now())}})
  assert.equal(active.rev,3)
  assert.equal((await sync(mobile.token)).run.paused,false)
  assert.equal((await sync(other.token)).run,null)
  await sync(mobile.token,{mutation:{id:uuid(),base:3,run:{...run,offset:-5}}},400)
})
test('paged updates keep newer changes and tombstones, and do not transfer deleted data between accounts',async t=>{
  const {send,sync}=setup(t)
  const pc=await send(registration())
  const other=await send(registration('two'))
  const by=uuid(), rows={}
  for(let i=0;i<131;i++) rows['p:'+uuid()]={at:1000+i,by,value:presets.deep}
  const items=Object.entries(rows)
  for(let i=0;i<items.length;i+=60) await sync(pc.token,{records:Object.fromEntries(items.slice(i,i+60))})
  const first=await sync(pc.token)
  assert.equal(first.more,true)
  const last=await sync(pc.token,{cursor:first.cursor})
  assert.deepEqual({...first.records,...last.records},rows)
  const [key,entry]=items[0]
  const deletion={at:2000,by,value:null}
  const saved=await sync(pc.token,{records:{[key]:deletion},cursor:last.cursor})
  const ignored=await sync(pc.token,{records:{[key]:entry},cursor:last.cursor})
  assert.equal(saved.cursor,ignored.cursor)
  assert.equal(ignored.records[key].value,null)
  assert.deepEqual((await sync(other.token)).records,{})
  await sync(pc.token,{records:{'s:invalid':{at:2002,by,value:'x'}}},400)
})
test('password rotation, single-use recovery, other-device logout and account deletion',async t=>{
  const {send,sync,db}=setup(t)
  const pc=await send(registration())
  const phone=await send({...registration(),op:'login',title:'Android'})
  const updated=await send({op:'password',secret,next},pc.token)
  await sync(phone.token,{},401)
  const reset={...registration(),op:'recover',code:pc.rescue}
  await send(reset,'',403)
  const recovered=await send({...reset,code:updated.rescue})
  await send({...reset,code:updated.rescue},'',403)
  await sync(pc.token,{},401)
  await sync(recovered.token,{records:{'s:goal':{at:1,by:uuid(),value:80}}})
  await send({op:'delete',secret:next},recovered.token,403)
  await send({op:'delete',secret},recovered.token)
  await sync(recovered.token,{},401)
  for (const name of ['devices','accounts','items','clocks']) assert.equal(db.prepare('SELECT COUNT(*) n FROM '+name).first().n,0)
})
test('reject oversized input and throttle repeated authentication attempts',async t=>{
  const {send}=setup(t)
  await send({op:'register',blob:'x'.repeat(200000)},'',413)
  const payload={...registration(),op:'login'}
  for(let i=0;i<16;i++)await send(payload,'',403)
  await send(payload,'',429)
})

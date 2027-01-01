import { strict as assert } from 'node:assert'
import test from 'node:test'
import { openStore } from '../server/sqlite.mjs'
import { serve } from '../server/api.ts'
import {
  attach, Live, normalizeService, normalizeUser, secret, checkPassword, Expired,
  request, clockNow, service, credential
} from '../web/src/cloud.ts'
import { uuid, fresh, write, set, readState, getPreferences } from '../web/src/data.ts'
import { begin, presets, pause, skip, entry, inspect } from '../web/src/timer.ts'
import { cues, cueName, cueFile } from '../web/src/sounds.ts'
import { existsSync, readFileSync } from 'node:fs'

test('login normalization, validation and derivation agree across platforms', async () => {
  assert.equal(normalizeUser('  专注Ａ_B '),'专注a_b')
  assert.throws(()=>normalizeUser('__'))
  assert.throws(()=>normalizeUser('Bad:name'))
  assert.throws(()=>normalizeService('http://localhost/'))
  assert.throws(()=>normalizeService('https://host.invalid/?search'))
  assert.throws(()=>normalizeService('https://token@host.invalid'))
  assert.equal(normalizeService(''),service)
  assert.equal(normalizeService('https://host.invalid/svc//'),'https://host.invalid/svc/')
  assert.throws(()=>checkPassword('123','123'))
  assert.throws(()=>checkPassword('test-only-pass','mismatch'))
  const password='only-for-testing'
  const key=await secret('专注A',password)
  assert.match(key,/^[a-f0-9]{64}$/)
  assert.equal(await secret('专注a',password),key)
  assert.notEqual(await secret('专注b',password),key)
  assert.notEqual(await secret('专注a',password,true),key)
  assert.notEqual(await secret('专注a',password,false,'https://host.invalid/'),key)
  assert.throws(()=>credential({uid:uuid(),user:'bad',device:uuid(),token:'0'.repeat(64)},'good',service))
  const blocked = async()=>({status:403,body:'<html>blocked</html>'})
  await assert.rejects(request(blocked,service,{op:'register'}),/403.*使用局域网同步/)
  await assert.rejects(request(blocked,service,{op:'sync'}),/无法访问.*暂存本机/)
  await assert.rejects(request(async()=>({status:403,body:'{"error":"credentials"}'}),service,{op:'login'}),/账号或密码不正确/)
  await assert.rejects(request(async()=>({status:401,body:'{"error":"expired"}'}),service,{op:'sync'}),Expired)
})
test('twelve distinct named cues are bundled and v3.0 choices keep their meaning',()=>{
  assert.ok(cues.length>=12)
  assert.equal(new Set(cues.map(([key])=>cueName(key))).size,cues.length)
  assert.equal(new Set(cues.map(([key])=>cueFile(key))).size,cues.length)
  for (const [key] of cues) {
    const state=fresh()
    set(state,'sound',key)
    assert.equal(getPreferences(readState(JSON.stringify(state))).sound,key)
    assert.ok(!/\d/.test(cueName(key)))
    const path='web/'+cueFile(key)
    assert.ok(existsSync(path))
    if (key !== '4') assert.equal(readFileSync(path).toString('ascii',0,4),'RIFF')
  }
  assert.deepEqual(cues.slice(0,4).map(c=>c[0]),['1','2','3','4'])
})

async function fixture(t) {
  const db=openStore()
  t.after(()=>db.close())
  const shared={user:'client_test',secret:'1'.repeat(64)}
  async function send(body,token='') {
    return request(async args=>{
      const res=await serve(new Request(new URL('api/v1',args.url),{
        method:'POST', body:args.body, headers:{'Content-Type':'application/json','X-Countdown-Session':token}
      }),db)
      return {status:res.status,body:await res.text()}
    },service,body)
  }
  async function create(title, state=fresh()) {
    const user=await send({...shared,op:title==='Windows'?'register':'login',title})
    attach(state,user.uid)
    state.autoSync=false
    const events=[],failures=[]
    const tx=body=>send(body,user.token)
    const live=new Live(state,{send:tx,received:e=>events.push(e),failed:e=>failures.push(e),visible:()=>true})
    t.after(()=>live.stop())
    const sync=async()=>assert.ok(await live.sync(),failures.at(-1)?.message)
    const move=run=>{state.session=run;live.markClock()}
    const start=task=>move(begin(presets.classic,task,clockNow(state),uuid()))
    const toggle=()=>move(pause(state.session,clockNow(state)))
    await sync()
    return {state,live,user,events,failures,sync,move,start,toggle,tx}
  }
  const a=await create('Windows'),b=await create('Android')
  return {a,b,create,send}
}
test('one authoritative clock, persistent pause, shared breaks, named sound and clean stop', async t=>{
  const {a,b,create}=await fixture(t)
  a.start('阅读第八章')
  set(a.state,'sound','glass')
  await a.sync()
  await b.sync()
  assert.deepEqual(a.state.session,b.state.session)
  assert.equal(getPreferences(b.state).sound,'glass')
  b.toggle()
  await b.sync()
  await a.sync()
  const c=await create('macOS')
  assert.deepEqual(c.state.session,b.state.session)
  assert.equal(a.state.session.paused,true)
  c.toggle()
  await c.sync()
  await a.sync()
  const r=a.state.session
  a.move(skip(r,r.anchor+r.breaks[0].start+500))
  await a.sync()
  await b.sync()
  assert.deepEqual(a.state.session.breaks,b.state.session.breaks)
  a.move(null)
  await a.sync()
  await c.sync()
  assert.equal(c.state.session,null)
  assert.equal(c.state.cloud.rev,5)
})
test('one manual sync drains every history page and prioritizes controls between batches',async t=>{
  const {a,b}=await fixture(t)
  const now=Date.now(), count=1200
  for(let i=0;i<count;i++){
    const start=now-(count-i)*86400000
    write(a.state,'h:'+uuid(),{start,end:start+1500000,name:'番茄专注',task:'练习 '+i,
      focus:1500,rests:0,completed:true},start+1500000)
  }
  a.start('大批量同步')
  let pages=0, pauseSeen=false
  a.live.io.send=async body=>{
    const response=await a.tx(body)
    if(Object.keys(body.records).length && ++pages===2) a.toggle()
    if(body.mutation?.run?.paused){
      assert.equal(pages,2)
      pauseSeen=true
    }
    return response
  }
  await a.sync()
  assert.equal(pauseSeen,true)
  assert.equal(a.state.cloud.dirty.length,0)
  await b.sync()
  assert.equal(b.state.session.paused,true)
  assert.equal(Object.keys(b.state.library.records).length,count)
  assert.deepEqual(b.state.library,a.state.library)
  assert.equal(b.state.cloud.cursor,a.state.cloud.cursor)
})
test('a stalled history cursor fails without reporting success or dropping local changes', async t=>{
  const {a,b}=await fixture(t)
  a.live.io.send=async body=>({...await a.tx(body),more:true,cursor:body.cursor})
  set(a.state,'sound','bowl')
  assert.equal(await a.live.sync(),false)
  assert.ok(a.failures.length)
  assert.deepEqual(a.state.cloud.dirty,['s:sound'])
  a.live.io.send=a.tx
  await a.sync()
  await b.sync()
  assert.equal(getPreferences(b.state).sound,'bowl')
})
test('simultaneous starts converge; an offline stale stop never replaces another device’s changes',async t=>{
  const {a,b}=await fixture(t)
  a.start('甲')
  b.start('乙')
  await Promise.all([a.sync(),b.sync()])
  await Promise.all([a.sync(),b.sync()])
  assert.deepEqual(a.state.session,b.state.session)
  assert.equal(a.state.cloud.rev,1)
  assert.ok([...a.events,...b.events].some(e=>e.conflict))
  const r=a.state.session
  write(a.state,'h:'+r.id,entry(r,r.anchor+9000))
  a.move(null)
  b.toggle()
  await b.sync()
  await a.sync()
  assert.ok(a.state.session.paused)
  assert.equal(a.state.library.records['h:'+r.id],undefined)
  assert.equal(a.state.cloud.pending,undefined)
})
test('a lost reply followed by another action preserves the newest intent across restart',async t=>{
  const {a,b,create}=await fixture(t)
  a.start('重启测试')
  a.live.io.send=async p=>{await a.tx(p);throw Error('lost response')}
  assert.equal(await a.live.sync(),false)
  a.toggle()
  a.live.stop()
  const c=await create('macOS',readState(JSON.stringify(a.state)))
  await b.sync()
  assert.equal(b.state.session.paused,true)
  assert.equal(b.state.cloud.rev,2)
  assert.equal(c.state.cloud.pending,undefined)
})
test('a newer edit or a rapid pause is never dropped by a delayed acknowledgement',async t=>{
  const {a,b}=await fixture(t)
  a.start('连续操作')
  set(a.state,'volume',24)
  let heldClock=false, heldWrite=false
  a.live.io.send=async body=>{
    const answer=await a.tx(body)
    if (!heldClock && body.mutation) { heldClock=true; a.toggle() }
    if (!heldWrite && body.records['s:volume']) { heldWrite=true; set(a.state,'volume',73) }
    return answer
  }
  await a.sync()
  await b.sync()
  assert.equal(b.state.session.paused,true)
  assert.equal(b.state.cloud.rev,2)
  assert.equal(getPreferences(b.state).volume,73)
  assert.deepEqual(a.state.cloud.dirty,[])
})
test('offline catch-up reads remote pause before uploading a locally inferred completion',async t=>{
  const {a,b,create}=await fixture(t)
  a.start('离线')
  await a.sync()
  await b.sync()
  a.toggle()
  await a.sync()
  const r=b.state.session
  const end=r.anchor+9999999
  assert.ok(inspect(r,end).completed)
  write(b.state,'h:'+r.id,entry(r,end))
  b.live.stop()
  const c=await create('macOS',readState(JSON.stringify(b.state)))
  assert.equal(c.state.session.paused,true)
  await a.sync()
  assert.equal(a.state.library.records['h:'+r.id],undefined)
  assert.equal(c.state.library.records['h:'+r.id],undefined)
})
test('a local active timer joins an empty account, even after a previously ended timer', async t=>{
  const {a,b,create}=await fixture(t)
  a.start('第一次')
  await a.sync()
  a.move(null)
  await a.sync()
  const state=fresh()
  state.session=begin(presets.deep,'本机尚未结束',Date.now()-2000,uuid())
  const c=await create('macOS',state)
  await b.sync()
  assert.deepEqual(b.state.session,c.state.session)
  assert.equal(b.state.session.task,'本机尚未结束')
})
test('revocation stops reads, invalidates pending callbacks, and never writes another account',async t=>{
  const {a,b,send}=await fixture(t)
  await send({op:'revoke',device:b.user.device},a.user.token)
  assert.equal(await b.live.sync(),false)
  assert.ok(b.failures[0] instanceof Expired)
  a.live.io.send=async body=>{
    const result=await a.tx(body)
    a.live.stop()
    return result
  }
  a.start('结束前发送')
  const rev=a.state.cloud.rev
  assert.equal(await a.live.sync(),false)
  assert.equal(a.state.cloud.rev,rev)
})

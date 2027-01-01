// Exercises the production bundle, without user files, a real account or audio output.
import { serve } from '../server/api.ts'
import { openStore } from '../server/sqlite.mjs'
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'

const url = pathToFileURL(resolve('build/web/index.html')).href
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome', args: ['--mute-audio'] })
const errors = []
const watch = p => {
  p.on('pageerror', e => errors.push(e.message))
  p.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  p.setDefaultTimeout(8000)
}
const act = (p, name, val) => p.locator(`[data-a="${name}"]${val ? `[data-val="${val}"]` : ''}`).first().click()
const field = (p, name, value) => p.locator(`[name="${name}"]`).fill(String(value))
const submit = p => p.locator('dialog [type=submit]').click()
const ready = p => p.locator('body[data-ready=true]').waitFor()
const db = p => p.evaluate(() => JSON.parse(localStorage.getItem('countdown3')))

async function timer() {
  const page = await browser.newPage({ viewport: {width:1050,height:730}, locale:'zh-CN' })
  watch(page)
  await page.clock.install({ time: new Date('2026-05-14T11:09:05+08:00') })
  await page.goto(url)
  await ready(page)
  await page.clock.pauseAt(new Date('2026-05-14T11:09:15+08:00'))
  const label = () => page.locator('#time').textContent()
  assert.equal(await label(), '90:00')
  await act(page,'plans')
  await act(page,'pick','pomodoro')
  assert.equal(await label(), '25:00')
  await act(page,'plans')
  await act(page,'new-plan')
  await field(page,'name','午后自习')
  await field(page,'minutes',0)
  await field(page,'seconds',12)
  await page.locator('[name=mode]').selectOption('random')
  await field(page,'min',0.1)
  await field(page,'max',0.05)
  await field(page,'rest',2)
  await field(page,'finish',0.05)
  await submit(page)
  assert.match(await page.locator('#error').textContent(), /最短间隔/)
  await page.locator('[name=mode]').selectOption('fixed')
  await field(page,'min',0.05)
  await submit(page)
  assert.equal(await label(), '00:12')
  await act(page,'task')
  await field(page,'name','读书 <img src=x onerror=alert(1)>')
  await submit(page)
  assert.equal(await page.locator('.task img').count(), 0)
  await page.keyboard.press('Space')
  await page.clock.runFor(1200)
  assert.equal(await label(), '00:11')
  await act(page,'toggle')
  await page.clock.runFor(60000)
  assert.equal(await label(), '00:11')
  await page.reload()
  await ready(page)
  assert.equal(await label(), '00:11')
  assert.equal((await db(page)).session.paused, true)
  await act(page,'toggle')
  await page.clock.runFor(2100)
  assert.equal(await page.locator('#curtain').isVisible(), true)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#curtain').isVisible(), false)
  await page.clock.runFor(4800)
  assert.equal(await page.locator('#curtain').isVisible(), true)
  await act(page,'dismiss')
  await page.clock.runFor(4100)
  assert.equal(await page.locator('#curtain').isVisible(), true)
  await page.clock.runFor(3300)
  assert.equal(await label(), '00:00')
  await act(page,'reset')
  await act(page,'nav','history')
  assert.equal(await page.locator('.entry').count(), 1)
  assert.equal(await page.locator('.entry img').count(), 0)
  await act(page,'days','30')
  assert.equal(await page.locator('.bar').count(), 30)
  const downloaded = page.waitForEvent('download')
  await act(page,'export')
  const file = await downloaded
  await file.saveAs('build/test-backup.json')
  await act(page,'delete-entry')
  await act(page,'remove-entry')
  assert.equal(await page.locator('.entry').count(), 0)
  await act(page,'nav','settings')
  const choosing = page.waitForEvent('filechooser')
  await act(page,'import')
  await (await choosing).setFiles('build/test-backup.json')
  await act(page,'merge')
  assert.equal(Object.values((await db(page)).library.records).filter(x => x.value?.task).length,0)
  await act(page,'goal')
  await field(page,'goal',45)
  await submit(page)
  await act(page,'theme')
  await act(page,'scene')
  await act(page,'sound')
  assert.equal(await page.locator('[data-a="choose-sound"]').count(),12)
  assert.doesNotMatch(await page.locator('#dialog').innerText(), /提示音\s*\d/)
  await act(page,'choose-sound','2')
  await act(page,'preview','bowl')
  assert.equal(await page.locator('[data-a="choose-sound"][aria-pressed=true]').innerText(),'双音门铃')
  await act(page,'close')
  await page.reload()
  await ready(page)
  assert.equal((await db(page)).library.records['s:goal'].value,45)
  assert.equal((await db(page)).library.records['s:sound'].value,'2')
  assert.equal(await page.locator('html').getAttribute('data-dark'),'yes')
  await act(page,'toggle')
  await page.clock.runFor(1800)
  await act(page,'stop')
  await page.clock.runFor(5000)
  assert.equal((await db(page)).session.paused,true)
  await act(page,'close')
  assert.equal((await db(page)).session.paused,false)
  await act(page,'stop')
  await act(page,'end')
  assert.equal(await label(),'00:12')
  assert.equal(Object.values((await db(page)).library.records).find(x => x.value?.task !== undefined).value.completed,false)
  await page.close()
  console.log('OK timer, pause, reload, skip, finish, keyboard, history, import/export, escaped HTML and preferences')
}

// All three native bridge protocols talk to the real service using an isolated SQLite database.
async function devices() {
  const store = openStore(), controller = new AbortController()
  const pages = [], states = [], pending = new Set()
  const password = 'test-only-password'
  const visible = (p, text) => p.locator('#start').filter({hasText:text}).waitFor()
  const settled = async p => p.locator('#dialog[open]').waitFor({state:'hidden'})
  const savePicture = (p,name) => p.screenshot({path:'build/screens/'+name+'.png'})
  try {
    for (const target of ['windows','macos','android']) {
      const p = await browser.newPage({ viewport: target === 'android' ? {width:393,height:832} : {width:1024,height:735} })
      pages.push(p)
      watch(p)
      let stored = '', account = null, token = ''
      let unavailable = target === 'windows'
      states.push(()=>JSON.parse(stored))
      await p.exposeFunction('testNative', async json => {
        const { action, args } = JSON.parse(json)
        if (action === 'read') return stored
        if (action === 'store') {
          assert.ok(!args.data.includes(password))
          if (token) assert.ok(!args.data.includes(token))
          stored = args.data
        }
        if (action === 'legacy') return ''
        if (action === 'account') return account
        if (action === 'login') {
          token = args.password
          account = { user:args.user, url:args.url, uid:args.uid, device:args.device }
          assert.match(token,/^[a-f0-9]{64}$/)
        }
        if (action === 'logout') { account=null; token='' }
        if (action === 'cloud') {
          assert.ok(!args.body.includes(password))
          if (unavailable) {
            unavailable = false
            return {status:403,body:'<html>Network unavailable</html>'}
          }
          assert.ok(args.open || account?.url === args.url)
          const request = new Request(new URL('api/v1',args.url),{
            method:'POST', signal:controller.signal, body:args.body,
            headers:{'Content-Type':'application/json','X-Countdown-Session':args.open ? '' : token}
          })
          const task = serve(request,store)
          pending.add(task)
          const response = await task
          pending.delete(task)
          return {status:response.status,body:await response.text()}
        }
        return true
      })
      await p.addInitScript(host => {
        const send = async json => {
          try { window.receive(JSON.parse(json).id, await window.testNative(json)) }
          catch(e) { window.receive(JSON.parse(json).id,null,String(e)) }
        }
        if (host === 'android') window.CountdownNative = { post: send }
        if (host === 'windows') window.chrome.webview = { postMessage: send }
        if (host === 'macos') window.webkit = { messageHandlers: { countdown: { postMessage: send } } }
      },target)
      await p.goto(url)
      await ready(p)
      await act(p,'sync')
      if (target === 'windows') await act(p,'auth','register')
      await p.locator('dialog').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
      await savePicture(p,target+'-auth')
      await field(p,'user','阅读者_001')
      await field(p,'password',password)
      if (target === 'windows') {
        await field(p,'confirm',password)
        await submit(p)
        await p.locator('#error').filter({hasText:'使用局域网同步'}).waitFor()
        assert.equal(account,null)
        assert.equal(await p.locator('input[name=user]').inputValue(),'阅读者_001')
        await p.locator('[data-a=lan]:enabled').waitFor()
      }
      await submit(p)
      if (target === 'windows') {
        await p.locator('#rescue').waitFor()
        assert.match(await p.locator('#rescue').textContent(),/^([a-f0-9]{4}-){7}[a-f0-9]{4}$/)
        await act(p,'saved-code')
        await act(p,'plans')
        await act(p,'pick','deep')
        await act(p,'sync')
        await act(p,'sync-now')
        await p.locator('[data-a="sync-now"]:enabled').waitFor()
        await act(p,'close')
      }
      await settled(p)
      await p.locator('#time').filter({hasText:'50:00'}).waitFor()
    }
    const [pc,mac,phone] = pages
    await act(pc,'task')
    await field(pc,'name','阅读 · 第三章')
    await submit(pc)
    await act(pc,'toggle')
    await Promise.all(pages.map(p=>visible(p,'暂停')))
    const shared = states[0]().session
    for (const state of states) assert.deepEqual(state().session,shared)
    await act(phone,'toggle')
    await Promise.all(pages.map(p=>visible(p,'继续专注')))
    await Promise.all(pages.map(p=>p.locator('#hint').filter({hasText:'由 Android 暂停'}).waitFor()))
    const digits = await Promise.all(pages.map(p=>p.locator('#time').textContent()))
    assert.equal(new Set(digits).size,1)
    await savePicture(phone,'phone-paused')
    await mac.reload()
    await ready(mac)
    await visible(mac,'继续专注')
    await act(mac,'toggle')
    await Promise.all(pages.map(p=>visible(p,'暂停')))
    await act(pc,'stop')
    await visible(phone,'继续专注')
    await act(phone,'toggle')
    await settled(pc)
    await visible(pc,'暂停')
    await act(pc,'stop')
    await act(pc,'discard')
    await Promise.all(pages.map(p=>visible(p,'开始专注')))
    await act(phone,'nav','settings')
    await act(phone,'sound')
    await act(phone,'choose-sound','glass')
    await savePicture(phone,'phone-sounds')
    await act(phone,'close')
    await act(mac,'nav','settings')
    await mac.locator('[data-a="sound"]').filter({hasText:'玻璃风铃'}).waitFor()
    await act(pc,'sync')
    await pc.locator('[data-a="devices"]').waitFor()
    await savePicture(pc,'connected-account')
    await act(pc,'devices')
    assert.equal(await pc.locator('.devices .row').count(),3)
    await pc.locator('.devices .row').filter({hasText:'Android'}).locator('[data-a="revoke-check"]').click()
    await act(pc,'revoke')
    await pc.locator('.devices .row').first().waitFor()
    assert.equal(await pc.locator('.devices .row').count(),2)
    await phone.locator('[data-a="sync"]').filter({hasText:'登录'}).first().waitFor()
    assert.equal(states[2]().cloud,undefined)
    await pc.locator('dialog [data-a="sync"]').click()
    await act(pc,'auth','delete')
    await field(pc,'password',password)
    await submit(pc)
    await settled(pc)
    assert.equal(store.prepare('SELECT COUNT(*) n FROM accounts').first().n,0)
    console.log('OK login, cross-device start/pause/resume, reload, remote override, discard, named sound, revoke and delete')
  } finally {
    controller.abort()
    await Promise.all(pages.map(p=>p.close()))
    await Promise.allSettled([...pending])
    store.close()
  }
}

async function layouts() {
  const p = await browser.newPage()
  watch(p)
  await p.goto(url)
  await ready(p)
  for (const [width,height] of [[320,568],[360,740],[390,844],[430,925],[600,960],[750,550],[1024,768],[1440,900],[680,344],[812,375]]) {
    await p.setViewportSize({width,height})
    const misplaced = await p.evaluate(() => [...document.querySelectorAll('nav button,#start,.controls .round,.task button,.plan-switch')]
      .filter(b => {
        const r=b.getBoundingClientRect()
        const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
        return r.right>innerWidth+1 || r.bottom>innerHeight+1 || r.left<0 || r.top<0 || !b.contains(hit)
      }).map(b=>b.dataset.a))
    assert.deepEqual(misplaced,[],`${width}x${height}: ${misplaced}`)
  }
  await p.close()
  console.log('OK interactive bounds at 10 viewport sizes')
}
try {
  await mkdir('build/screens',{recursive:true})
  await timer()
  await devices()
  await layouts()
  assert.deepEqual(errors,[])
} catch(e) {
  console.error(e, errors)
  for (const p of browser.contexts().flatMap(c => c.pages())) {
    await p.screenshot({path: 'build/ui-failure.png'}).catch(()=>{})
  }
  process.exitCode=1
} finally { await browser.close() }

// Exercises the production bundle, without user files, a real account or audio output.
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
  await page.locator('#sound-list').selectOption('2')
  await act(page,'preview')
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

// Test the native bridge protocols and the real DAV multistatus parser, with an isolated fake transport.
async function devices() {
  const files = new Map()
  let exists = false
  const pages = []
  for (const target of ['windows','macos','android']) {
    const p = await browser.newPage({ viewport: target === 'android' ? {width:393,height:832} : {width:1024,height:700} })
    pages.push(p)
    watch(p)
    let stored = '', account = null
    await p.exposeFunction('testNative', async json => {
      const { action, args } = JSON.parse(json)
      if (action === 'read') return stored
      if (action === 'store') {
        assert.ok(!args.data.includes('test-only-password'))
        stored = args.data
      }
      if (action === 'legacy') return ''
      if (action === 'account') return account
      if (action === 'login') account = { user: args.user, url: args.url }
      if (action === 'logout') account = null
      if (action === 'dav') {
        assert.ok(args.login || account)
        if (args.method === 'MKCOL') { exists = true; return {status:201} }
        if (!exists) return {status:404}
        if (args.method === 'PROPFIND') {
          const paths = [...files.keys(),'notes.txt','../../password'].map(name =>
            `<D:response><D:href>/test/Countdown-v3/${name}</D:href></D:response>`).join('')
          return {status:207,body:`<D:multistatus xmlns:D="DAV:">${paths}</D:multistatus>`}
        }
        assert.match(args.file, /^[a-f0-9]{32}\.json$/)
        if (args.method === 'GET') return {status:200,body:files.get(args.file)}
        if (args.method === 'PUT') {
          assert.ok(!args.body.includes('test-only-password'))
          files.set(args.file,args.body)
          return {status:204}
        }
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
    await field(p,'user','test')
    await field(p,'password','test-only-password')
    await submit(p)
    await p.locator('[data-a="sync-now"]:enabled').waitFor()
    await act(p,'close')
    if (target === 'windows') {
      await act(p,'plans')
      await act(p,'pick','deep')
      await act(p,'sync')
      await act(p,'sync-now')
      await p.locator('[data-a="sync-now"]:enabled').waitFor()
      await act(p,'close')
    }
    assert.equal(await p.locator('#time').textContent(),'50:00')
  }
  assert.equal(files.size,3)
  await Promise.all(pages.map(p => p.close()))
  console.log('OK three bridge clients, authenticated sync form, DAV listing, merged settings, no credentials in saved data')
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
  await mkdir('build',{recursive:true})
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

import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

const dir = 'build/screens'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome', args: ['--mute-audio'] })
try {
  const page = await browser.newPage({ locale: 'zh-CN', colorScheme: 'light' })
  page.on('pageerror', err => console.error(err))
  page.on('console', msg => { if (msg.type() === 'error') console.log(msg.text()) })
  await page.goto(pathToFileURL(resolve('build/web/index.html')).href)
  await page.locator('body[data-ready=true]').waitFor({ timeout: 6000 })
  const snap = async (name, width, height) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(200)
    await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' })
  }
  await snap('desktop',1050,730)
  await snap('small',750,550)
  await snap('mobile',393,832)
  await snap('compact',320,568)
  await snap('landscape',720,360)
  await page.emulateMedia({ colorScheme: 'dark' })
  await snap('dark',1050,730)
  await snap('night',390,840)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.locator('[data-a=plans]').click()
  await snap('plans',393,832)
  await page.locator('[data-a=new-plan]').click()
  await snap('edit',393,832)
  await page.keyboard.press('Escape')
  await page.locator('nav [data-val=history]').click()
  await snap('history',1050,730)
  await page.locator('nav [data-val=settings]').click()
  await snap('settings',393,832)
} finally { await browser.close() }

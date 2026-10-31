/**
 * 播放诊断：打开视频、播几秒、截图、把页面文字与播放器状态打出来。
 * 用法：node scripts/diagnose-play.ts BV1d8pU6xEZX [headless|visible]
 */
import { chromium } from 'playwright-core'
import path from 'node:path'

const bvid = process.argv[2] ?? 'BV17VZpY1ENA'
const mode = (process.argv[3] ?? 'headless') as 'headless' | 'visible'
const profile = path.resolve(import.meta.dirname, '..', '.browser-profile')

const context = await chromium.launchPersistentContext(profile, {
  channel: 'chrome',
  headless: mode === 'headless',
  viewport: { width: 1280, height: 800 },
  args: ['--autoplay-policy=no-user-gesture-required'],
})

const page = context.pages()[0] ?? (await context.newPage())
await page.goto(`https://www.bilibili.com/video/${bvid}`, { waitUntil: 'domcontentloaded', timeout: 60_000 })
await page.waitForSelector('video', { timeout: 30_000 })
await page.waitForTimeout(1500)

const before = await page.evaluate(() => {
  const v = document.querySelector('video')
  return v ? { paused: v.paused, t: v.currentTime, ready: v.readyState, muted: v.muted } : null
})
await page.evaluate(() => {
  const v = document.querySelector('video')
  void v?.play().catch(() => undefined)
})
await page.waitForTimeout(4000)

const after = await page.evaluate(() => {
  const v = document.querySelector('video')
  const text = document.body.innerText.slice(0, 800)
  return v ? { paused: v.paused, t: v.currentTime, ready: v.readyState, text } : { text }
})

const shot = path.resolve(import.meta.dirname, '..', 'cache', `diagnose-${bvid}-${mode}.png`)
await page.screenshot({ path: shot })
console.log(JSON.stringify({ bvid, mode, before, after, shot }, null, 2))
await context.close()

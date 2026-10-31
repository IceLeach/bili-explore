import { chromium } from 'playwright-core'
import type { BrowserContext, Page } from 'playwright-core'
import { BiliError } from './errors.ts'
import { PROFILE_DIR } from './auth.ts'
import type { VideoInfo } from './api.ts'

export type PlayMode = 'visible' | 'headless'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** 打开本机 Chrome（复用登录用过的 profile，登录态一致）。 */
export async function openBrowser(mode: PlayMode): Promise<BrowserContext> {
  try {
    const context = await chromium.launchPersistentContext(PROFILE_DIR, {
      channel: 'chrome',
      headless: mode === 'headless',
      viewport: null,
      ignoreDefaultArgs: ['--enable-automation'],
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--disable-blink-features=AutomationControlled',
        '--no-first-run',
        '--no-default-browser-check',
      ],
    })
    await context.addInitScript(() => {
      const nav = (globalThis as unknown as { navigator: Record<string, unknown> }).navigator
      Object.defineProperty(nav, 'webdriver', { get: () => undefined })
    })
    return context
  } catch (err) {
    throw new BiliError('NETWORK', '打不开本机 Chrome', {
      hint: '确认本机装了 Chrome；受限沙箱里这个命令需要更宽的权限',
      details: { cause: err instanceof Error ? err.message : String(err) },
    })
  }
}

export interface PlayOptions {
  speed: number
  page?: number
  /** 每秒进度回调（打印到 stderr 用）。 */
  onProgress?: (current: number, duration: number) => void
  /** 每 10 秒一次的状态快照（排查卡顿用）。 */
  onState?: (state: PlayerState) => void
}

export interface PlayResult {
  bvid: string
  title: string
  duration: number
  watched_sec: number
  ended: boolean
  elapsed_sec: number
  stalled: boolean
}

interface PlayerState {
  currentTime: number
  duration: number
  paused: boolean
  ended: boolean
  readyState: number
}

interface VideoLike {
  currentTime: number
  duration: number
  paused: boolean
  ended: boolean
  readyState: number
  playbackRate: number
  play: () => Promise<void>
}

function readState(): PlayerState | null {
  const doc = (globalThis as unknown as { document?: { querySelector(s: string): VideoLike | null } })
    .document
  const v = doc?.querySelector('video')
  if (!v) return null
  return {
    currentTime: v.currentTime,
    duration: Number.isFinite(v.duration) ? v.duration : 0,
    paused: v.paused,
    ended: v.ended,
    readyState: v.readyState,
  }
}

function startPlayback(speed: number): void {
  const doc = (globalThis as unknown as { document?: { querySelector(s: string): VideoLike | null } })
    .document
  const v = doc?.querySelector('video')
  if (!v) return
  v.playbackRate = speed
  void v.play().catch(() => undefined)
}

/** 被播放器自己暂停时：再调 play()，并按一下播放器上的播放按钮（不是视频画面，点画面是切换）。 */
function kickPlayback(speed: number): void {
  const doc = (globalThis as unknown as {
    document?: {
      querySelector(s: string): (VideoLike & { click?: () => void }) | null
    }
  }).document
  const v = doc?.querySelector('video')
  if (!v) return
  v.playbackRate = speed
  void v.play().catch(() => undefined)
  if (v.paused) {
    doc?.querySelector('.bpx-player-ctrl-play')?.click?.()
  }
}

/** 播放一条视频并等到结束（或卡住/超时）。复用同一个页面导航，更像真人连播。 */
export async function playVideo(
  page: Page,
  view: VideoInfo,
  options: PlayOptions,
): Promise<PlayResult> {
  const pageNo = options.page ?? 1
  const url = `https://www.bilibili.com/video/${view.bvid}${pageNo > 1 ? `?p=${pageNo}` : ''}`
  const started = Date.now()
  let watched = 0
  let ended = false
  let stalled = false

  try {
    await page.bringToFront().catch(() => undefined)
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    await page.waitForSelector('video', { timeout: 30_000 })
    await page.waitForTimeout(1_500)

    // 先点一下播放器，再调 play()：双保险绕开「需要手势」。
    // 不要点视频画面：B 站点一下就是暂停/继续，会把自动播放点掉。
    await page.evaluate(kickPlayback, options.speed)

    const total = view.duration
    const deadline = Date.now() + (total > 0 ? (total * 1000) / options.speed + 90_000 : 60 * 60_000)
    let lastTime = 0
    let lastReport = 0
    let lastKick = 0
    let windowStart = Date.now()
    let windowPos = 0
    let lastStateReport = 0

    while (Date.now() < deadline) {
      const state = await page.evaluate(readState)
      if (!state) {
        throw new BiliError('HTTP_ERROR', '页面上找不到 video 元素', {
          hint: 'B 站页面结构可能变了，或者这条视频需要登录/已下架',
        })
      }
      watched = state.currentTime
      const now = Date.now()
      if (state.currentTime > lastTime + 0.05) {
        lastTime = state.currentTime
      }
      if (options.onState && now - lastStateReport > 10_000) {
        lastStateReport = now
        options.onState(state)
      }
      // 每 30 秒看一次「这半分钟到底前进了多少」：推进不足 3 秒就是卡死了。
      if (now - windowStart >= 30_000) {
        const advanced = state.currentTime - windowPos
        if (!state.ended && advanced < 3) {
          stalled = true
          break
        }
        windowStart = now
        windowPos = state.currentTime
      }
      // 播放被暂停（连播时的「继续播放」遮罩）就再踢一脚，每 8 秒最多一次。
      if (!state.ended && state.paused && now - lastKick > 8_000) {
        lastKick = now
        await page.evaluate(kickPlayback, options.speed).catch(() => undefined)
      }
      if (now - lastReport > 1_000) {
        lastReport = now
        options.onProgress?.(state.currentTime, state.duration || total)
      }
      if (state.ended) {
        ended = true
        break
      }
      await sleep(500)
    }
  } finally {
    // 页面由调用方复用/关闭，这里不做关闭
  }

  return {
    bvid: view.bvid,
    title: view.title,
    duration: view.duration,
    watched_sec: Math.round(watched * 10) / 10,
    ended,
    elapsed_sec: Math.round((Date.now() - started) / 100) / 10,
    stalled,
  }
}

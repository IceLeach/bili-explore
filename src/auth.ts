import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { chromium } from 'playwright-core'
import type { BrowserContext } from 'playwright-core'
import { PROJECT_ROOT, ensureDir, readJson, writeJson } from './cache.ts'
import { BiliError } from './errors.ts'
import { USER_AGENT } from './session.ts'

export const AUTH_DIR = path.join(PROJECT_ROOT, '.auth')
export const AUTH_FILE = path.join(AUTH_DIR, 'bili.json')
export const PROFILE_DIR = path.join(PROJECT_ROOT, '.browser-profile')

export interface AuthFile {
  saved_at: string
  /** 只保留 bilibili 域的 cookie，name → value。 */
  cookies: Record<string, string>
}

export async function loadAuth(): Promise<AuthFile | null> {
  const auth = await readJson<AuthFile>(AUTH_FILE)
  if (!auth || !auth.cookies || !auth.cookies['SESSDATA']) return null
  return auth
}

export function cookieHeaderOf(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

export interface NavInfo {
  isLogin: boolean
  mid: number
  uname: string
}

/** 用指定 cookie 验证登录态；失败返回 null。 */
export async function fetchNav(cookies: Record<string, string>): Promise<NavInfo | null> {
  try {
    const res = await fetch('https://api.bilibili.com/x/web-interface/nav', {
      headers: {
        'User-Agent': USER_AGENT,
        Referer: 'https://www.bilibili.com/',
        Cookie: cookieHeaderOf(cookies),
      },
      signal: AbortSignal.timeout(15_000),
    })
    const json = (await res.json()) as {
      code: number
      data?: { isLogin?: boolean; mid?: number; uname?: string }
    }
    if (json.code !== 0 || !json.data) return null
    return {
      isLogin: json.data.isLogin === true,
      mid: json.data.mid ?? 0,
      uname: json.data.uname ?? '',
    }
  } catch {
    return null
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function collectCookies(context: BrowserContext): Promise<Record<string, string>> {
  const list = await context.cookies('https://www.bilibili.com')
  const map: Record<string, string> = {}
  for (const c of list) {
    if (!c.name || !c.value) continue
    if (!c.domain.includes('bilibili.com')) continue
    map[c.name] = c.value
  }
  return map
}

export interface LoginOptions {
  /** 已有凭证时的覆盖开关。 */
  force?: boolean
  /** 等待扫码的最长时间（毫秒），默认 10 分钟。 */
  timeoutMs?: number
  verbose?: boolean
}

/**
 * 打开有头 Chrome 让主人手动扫码，登录后导出 cookie 到 .auth/bili.json。
 * 浏览器用项目内独立 profile，不碰日常 Chrome 配置。
 */
export async function login(options: LoginOptions = {}): Promise<AuthFile> {
  const { force = false, timeoutMs = 10 * 60_000, verbose = false } = options

  if (!force) {
    const existing = await loadAuth()
    if (existing) {
      const nav = await fetchNav(existing.cookies)
      if (nav?.isLogin) {
        throw new BiliError('BAD_ARGS', `已经登录着：${nav.uname || nav.mid}（${existing.saved_at}）`, {
          hint: '确实要换号的话，加 --force 重新登录',
        })
      }
    }
  }

  await ensureDir(PROFILE_DIR)
  await ensureDir(AUTH_DIR)

  let context
  try {
    context = await chromium.launchPersistentContext(PROFILE_DIR, {
      channel: 'chrome',
      headless: false,
      viewport: null,
      args: ['--no-first-run', '--no-default-browser-check', '--disable-features=Translate'],
    })
  } catch (err) {
    throw new BiliError('NETWORK', '打不开本机 Chrome', {
      hint: '确认本机装了 Chrome；若在受限沙箱里，这个命令需要更宽的权限',
      details: { cause: err instanceof Error ? err.message : String(err) },
    })
  }

  const page = context.pages()[0] ?? (await context.newPage())
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded', timeout: 60_000 })
  } catch {
    // 首页打不开也还能登录，不致命
  }

  process.stderr.write(
    '\n请在弹出的 Chrome 窗口里登录 B 站：右上角「登录」→ 扫码。\n' +
      '扫码确认时选「记住我」，cookie 能存久一点。\n' +
      '登录完成后按回车（检测到登录会自动继续）。\n\n',
  )

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  // 非交互环境没有 stdin：回车永远等不到，只能靠轮询登录态。
  const enter = rl.question('').then(
    () => 'enter' as const,
    () => 'closed' as const,
  )
  const startedAt = Date.now()

  let cookies: Record<string, string> = {}
  let loggedIn = false
  try {
    while (Date.now() - startedAt < timeoutMs) {
      cookies = await collectCookies(context)
      if (cookies['SESSDATA']) {
        loggedIn = true
        break
      }
      const tick = await Promise.race([enter, sleep(2_000).then(() => 'tick' as const)])
      if (tick === 'enter') {
        cookies = await collectCookies(context)
        loggedIn = Boolean(cookies['SESSDATA'])
        break
      }
    }
  } finally {
    rl.close()
  }

  if (!loggedIn) {
    await context.close().catch(() => undefined)
    throw new BiliError('NEED_LOGIN', '还没检测到登录（没拿到 SESSDATA）', {
      hint: '重新跑 bili login，在窗口里完成扫码后再按回车',
    })
  }

  const nav = await fetchNav(cookies)
  await context.close().catch(() => undefined)

  if (!nav?.isLogin) {
    throw new BiliError('NEED_LOGIN', '拿到了 cookie 但 B 站说还没登录', {
      hint: '重跑 bili login；扫码后确认「记住我」',
    })
  }

  const auth: AuthFile = { saved_at: new Date().toISOString(), cookies }
  await writeJson(AUTH_FILE, auth)
  if (verbose) process.stderr.write(`[bili] auth saved: ${Object.keys(cookies).length} cookies\n`)
  return auth
}

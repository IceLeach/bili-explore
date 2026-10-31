import { createHash } from 'node:crypto'
import { BiliError } from './errors.ts'

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** wbi 签名的 64 位重排表（B 站前端同款）。 */
const WBI_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28,
  14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21,
  56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

export interface WbiKeys {
  imgKey: string
  subKey: string
}

export interface RawResult {
  status: number
  contentType: string
  buffer: Buffer
  text: string
}

export interface RequestOptions {
  referer?: string
  /** true 时把「非 JSON」当作风控信号，触发重试与明确错误。 */
  expectJson?: boolean
  /** 单次请求超时（毫秒），默认 15s。 */
  timeoutMs?: number
}

interface NavResponse {
  code: number
  message: string
  data?: {
    isLogin: boolean
    wbi_img?: { img_url: string; sub_url: string }
  }
}

/** 从 wbi_img URL 里取出文件名（不含扩展名）。 */
export function keyFromUrl(url: string): string {
  const file = url.split('/').pop() ?? ''
  return file.split('.')[0] ?? ''
}

export function mixinKey(imgKey: string, subKey: string): string {
  const raw = imgKey + subKey
  return WBI_TAB.map((i) => raw[i] ?? '').join('').slice(0, 32)
}

/** 生成带 w_rid 的查询串（不含问号）。 */
export function signWbi(
  params: Record<string, string | number>,
  mixin: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) p.set(k, String(v))
  p.set('wts', String(nowSec))
  const sorted = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const query = sorted
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')
  return `${query}&w_rid=${md5(query + mixin)}`
}

function md5(input: string): string {
  return createHash('md5').update(input, 'utf8').digest('hex')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * B 站会话：cookie 罐、请求限速、风控重试、wbi 密钥缓存。
 * P1 只有匿名态；P2 会在构造时注入已保存的登录 cookie。
 */
export class BiliSession {
  readonly jar = new Map<string, string>()
  requestCount = 0
  /** 每个请求的耗时，便于判断慢在哪（--verbose 时打印）。 */
  readonly timings: { url: string; ms: number; status: number }[] = []
  /** 两次请求之间的最小间隔（毫秒），会在 0.8–1.5 倍之间随机。 */
  minGapMs = 500
  private lastAt = 0
  private wbiCache: { keys: WbiKeys; at: number } | null = null
  private initialized = false

  constructor(cookies?: Record<string, string>) {
    if (cookies) {
      for (const [k, v] of Object.entries(cookies)) this.jar.set(k, v)
    }
  }

  cookieHeader(): string {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  private absorb(res: Response): void {
    const list = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.() ?? []
    for (const raw of list) {
      const [pair] = raw.split(';')
      if (!pair) continue
      const idx = pair.indexOf('=')
      if (idx <= 0) continue
      const name = pair.slice(0, idx).trim()
      const value = pair.slice(idx + 1).trim()
      if (name) this.jar.set(name, value)
    }
  }

  private async throttle(): Promise<void> {
    const now = Date.now()
    const gap = this.minGapMs * (0.8 + Math.random() * 0.7)
    const wait = this.lastAt + gap - now
    if (wait > 0) await sleep(wait)
    this.lastAt = Date.now()
  }

  /** 发一次原始请求；不解析 JSON。 */
  async raw(url: string, options: RequestOptions = {}): Promise<RawResult> {
    const { referer = 'https://www.bilibili.com/', expectJson = false, timeoutMs = 15_000 } = options

    for (let attempt = 0; attempt <= 2; attempt += 1) {
      await this.throttle()
      let res: Response
      const startedAt = Date.now()
      try {
        res = await fetch(url, {
          headers: {
            'User-Agent': USER_AGENT,
            Referer: referer,
            'Accept-Language': 'zh-CN,zh;q=0.9',
            Accept: expectJson ? 'application/json, text/plain, */*' : '*/*',
            ...(this.jar.size ? { Cookie: this.cookieHeader() } : {}),
          },
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (err) {
        if (attempt < 2) {
          await sleep(1_500 * (attempt + 1))
          continue
        }
        throw new BiliError('NETWORK', `请求失败：${url}`, {
          hint: '检查网络；若在本机代理后，确认代理允许访问 bilibili.com',
          details: { cause: err instanceof Error ? err.message : String(err) },
        })
      }

      this.requestCount += 1
      this.absorb(res)
      const contentType = res.headers.get('content-type') ?? ''
      this.timings.push({ url, ms: Date.now() - startedAt, status: res.status })
      const buffer = Buffer.from(await res.arrayBuffer())
      const text = buffer.toString('utf8')

      if (expectJson && !contentType.includes('json')) {
        if (attempt < 2) {
          await sleep(5_000 * (attempt + 1))
          continue
        }
        throw new BiliError('RISK_CONTROL', 'B 站返回了非 JSON 响应（多半是风控页）', {
          hint: '稍等片刻再试；或先手动用浏览器访问一次 bilibili.com 通过验证',
          details: { status: res.status, contentType, head: text.slice(0, 120) },
        })
      }

      if (res.status === 412) {
        if (attempt < 2) {
          await sleep(5_000 * (attempt + 1))
          continue
        }
        throw new BiliError('RISK_CONTROL', 'HTTP 412：被 B 站风控拦截', {
          hint: '停一会儿再试，别连续请求',
          details: { status: res.status },
        })
      }

      if (!res.ok) {
        throw new BiliError('HTTP_ERROR', `HTTP ${res.status}：${url}`, {
          details: { status: res.status },
        })
      }

      return { status: res.status, contentType, buffer, text }
    }

    throw new BiliError('RISK_CONTROL', '重试后仍被拦截', { hint: '降低请求频率，稍后再试' })
  }

  async json<T>(url: string, options: RequestOptions = {}): Promise<T> {
    const res = await this.raw(url, { ...options, expectJson: true })
    try {
      return JSON.parse(res.text) as T
    } catch {
      throw new BiliError('RISK_CONTROL', '响应不是合法 JSON（多半是风控页）', {
        hint: '稍后再试',
        details: { head: res.text.slice(0, 120) },
      })
    }
  }

  /** 首次使用时拿匿名 cookie：优先用轻量的 spi 接口，失败再退回首页。 */
  async ensureAnonymous(): Promise<void> {
    if (this.initialized && this.jar.has('buvid3')) return
    if (!this.jar.has('buvid3')) {
      const spi = await this.tryJson<{ code: number; data?: { b_3?: string; b_4?: string } }>(
        'https://api.bilibili.com/x/frontend/finger/spi',
      )
      if (spi?.code === 0 && spi.data?.b_3) {
        this.jar.set('buvid3', spi.data.b_3)
        if (spi.data.b_4) this.jar.set('buvid4', spi.data.b_4)
      } else {
        await this.raw('https://www.bilibili.com/', { expectJson: false })
      }
    }
    this.initialized = true
  }

  /** 取 JSON，失败返回 null（不触发重试，用于可选的加速接口）。 */
  private async tryJson<T>(url: string): Promise<T | null> {
    try {
      const res = await this.raw(url, { expectJson: false })
      return JSON.parse(res.text) as T
    } catch {
      return null
    }
  }

  async wbiKeys(force = false): Promise<WbiKeys> {
    if (!force && this.wbiCache && Date.now() - this.wbiCache.at < 6 * 3600_000) {
      return this.wbiCache.keys
    }
    await this.ensureAnonymous()
    const nav = await this.json<NavResponse>('https://api.bilibili.com/x/web-interface/nav')
    const imgUrl = nav.data?.wbi_img?.img_url
    const subUrl = nav.data?.wbi_img?.sub_url
    if (!imgUrl || !subUrl) {
      throw new BiliError('UNKNOWN', '拿不到 wbi 密钥（nav 响应里没有 wbi_img）', {
        details: { code: nav.code, message: nav.message },
      })
    }
    const keys: WbiKeys = { imgKey: keyFromUrl(imgUrl), subKey: keyFromUrl(subUrl) }
    this.wbiCache = { keys, at: Date.now() }
    return keys
  }

  /** 带 wbi 签名的 GET。 */
  async wbiGet<T>(baseUrl: string, params: Record<string, string | number>): Promise<T> {
    await this.ensureAnonymous()
    const { imgKey, subKey } = await this.wbiKeys()
    const query = signWbi(params, mixinKey(imgKey, subKey))
    return this.json<T>(`${baseUrl}?${query}`)
  }
}

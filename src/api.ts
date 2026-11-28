import { BiliError } from './errors.ts'
import type { BiliSession } from './session.ts'

export type Target = { kind: 'bvid'; bvid: string } | { kind: 'aid'; aid: number }

/** 支持裸 BV 号、av 号、完整/半截链接。 */
export function parseTarget(input: string): Target {
  const text = input.trim()
  const bv = text.match(/BV([0-9A-Za-z]{10})/)
  if (bv) return { kind: 'bvid', bvid: `BV${bv[1]}` }
  const av = text.match(/av(\d+)/i)
  if (av?.[1]) return { kind: 'aid', aid: Number(av[1]) }
  throw new BiliError('INVALID_BVID', `认不出这是哪条视频：${input}`, {
    hint: '给完整的 BV 号、av 号或视频链接，例如 BV1d8pU6xEZX',
  })
}

export interface VideoOwner {
  mid: number
  name: string
  face: string
}

export interface VideoStat {
  view: number
  danmaku: number
  like: number
  coin: number
  favorite: number
  share: number
  reply: number
}

export interface VideoPage {
  cid: number
  page: number
  part: string
  duration: number
}

export interface VideoInfo {
  bvid: string
  aid: number
  cid: number
  title: string
  desc: string
  pic: string
  duration: number
  pubdate: number
  owner: VideoOwner
  stat: VideoStat
  pages: VideoPage[]
}

interface ViewResponse {
  code: number
  message: string
  data?: {
    bvid: string
    aid: number
    cid: number
    title: string
    desc: string
    pic: string
    duration: number
    pubdate: number
    owner: { mid: number; name: string; face: string }
    stat: Record<string, number>
    pages?: { cid: number; page: number; part: string; duration: number }[]
  }
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export async function fetchView(session: BiliSession, target: Target): Promise<VideoInfo> {
  const query = target.kind === 'bvid' ? `bvid=${encodeURIComponent(target.bvid)}` : `aid=${target.aid}`
  const res = await session.json<ViewResponse>(`https://api.bilibili.com/x/web-interface/view?${query}`)
  const data = res.data
  if (res.code !== 0 || !data) {
    throw new BiliError('INVALID_BVID', `取视频信息失败：${res.message}（code=${res.code}）`, {
      hint: '确认 BV 号存在、视频没有被删除或设为私密',
    })
  }
  return {
    bvid: data.bvid,
    aid: data.aid,
    cid: data.cid,
    title: data.title,
    desc: data.desc,
    pic: data.pic,
    duration: num(data.duration),
    pubdate: num(data.pubdate),
    owner: {
      mid: num(data.owner?.mid),
      name: data.owner?.name ?? '',
      face: data.owner?.face ?? '',
    },
    stat: {
      view: num(data.stat?.view),
      danmaku: num(data.stat?.danmaku),
      like: num(data.stat?.like),
      coin: num(data.stat?.coin),
      favorite: num(data.stat?.favorite),
      share: num(data.stat?.share),
      reply: num(data.stat?.reply),
    },
    pages: (data.pages ?? []).map((p) => ({
      cid: num(p.cid),
      page: num(p.page),
      part: p.part ?? '',
      duration: num(p.duration),
    })),
  }
}

export interface VideoshotData {
  /** 拼图 URL（已补全 https:）。 */
  images: string[]
  /** 每块图对应的秒数；与 tile 的下标一一对应。 */
  timestamps: number[]
  /** 原始 index 项（可能是数字或 {timestamp}）。 */
  rawIndex: unknown[]
  pvdata: string
  tileWidth: number
  tileHeight: number
  cols: number
  rows: number
}

interface VideoshotResponse {
  code: number
  message: string
  data?: {
    pvdata?: string
    img_x_len?: number
    img_y_len?: number
    img_x_size?: number
    img_y_size?: number
    image?: string[]
    index?: unknown[]
    indexs?: unknown[]
    video_shots?: unknown
  }
}

function fullUrl(url: string): string {
  if (url.startsWith('//')) return `https:${url}`
  return url
}

export async function fetchVideoshot(
  session: BiliSession,
  bvid: string,
  cid: number,
): Promise<VideoshotData> {
  const url = `https://api.bilibili.com/x/player/videoshot?bvid=${encodeURIComponent(bvid)}&cid=${cid}&index=1`
  const res = await session.json<VideoshotResponse>(url)
  const data = res.data
  if (res.code !== 0 || !data) {
    throw new BiliError('NO_STORYBOARD', `取不到故事板：${res.message}（code=${res.code}）`, {
      hint: '这条视频可能没有故事板；可以只读字幕（P2 之后）',
    })
  }
  return normalizeVideoshot(data)
}

export function normalizeVideoshot(data: NonNullable<VideoshotResponse['data']>): VideoshotData {
  return {
    images: (data.image ?? []).map(fullUrl),
    timestamps: [],
    rawIndex: data.index ?? data.indexs ?? [],
    pvdata: data.pvdata ? fullUrl(data.pvdata) : '',
    tileWidth: num(data.img_x_size) || 480,
    tileHeight: num(data.img_y_size) || 270,
    cols: num(data.img_x_len) || 0,
    rows: num(data.img_y_len) || 0,
  }
}

export interface SubtitleTrack {
  lan: string
  lanDoc: string
  url: string
  isLock: boolean
  author: string
}

export interface PlayerV2Info {
  needLoginSubtitle: boolean
  isLogin: boolean
  tracks: SubtitleTrack[]
}

interface PlayerV2Response {
  code: number
  message: string
  data?: {
    need_login_subtitle?: boolean
    login_mid?: number
    subtitle?: {
      subtitles?: {
        lan?: string
        lan_doc?: string
        subtitle_url?: string
        is_lock?: boolean
        author?: string
      }[]
    }
  }
}

/** 字幕轨信息（登录后才有内容）。 */
export async function fetchPlayerV2(
  session: BiliSession,
  bvid: string,
  cid: number,
): Promise<PlayerV2Info> {
  const res = await session.wbiGet<PlayerV2Response>('https://api.bilibili.com/x/player/wbi/v2', {
    bvid,
    cid,
  })
  if (res.code !== 0) {
    throw new BiliError('NEED_LOGIN', `取字幕轨失败：${res.message}（code=${res.code}）`, {
      hint: '重跑 bili login；或这条视频不支持字幕',
    })
  }
  const tracks = (res.data?.subtitle?.subtitles ?? [])
    .filter((t) => t.subtitle_url)
    .map((t) => ({
      lan: t.lan ?? '',
      lanDoc: t.lan_doc ?? '',
      url: fullUrl(t.subtitle_url ?? ''),
      isLock: t.is_lock === true,
      author: t.author ?? '',
    }))
  return {
    needLoginSubtitle: res.data?.need_login_subtitle === true,
    isLogin: num(res.data?.login_mid) > 0,
    tracks,
  }
}

/** 中文优先：先找 zh 语言，再找含「中文」的，最后取第一条。 */
export function pickSubtitleTrack(tracks: SubtitleTrack[]): SubtitleTrack | null {
  if (tracks.length === 0) return null
  return (
    tracks.find((t) => t.lan.toLowerCase().startsWith('zh')) ??
    tracks.find((t) => t.lanDoc.includes('中文')) ??
    tracks[0] ??
    null
  )
}

export interface SubtitleSegment {
  from: number
  to: number
  text: string
}

interface SubtitleJson {
  body?: { from?: number; to?: number; content?: string }[]
}

/** 拉字幕 JSON 并归一成按时间排序的分段。 */
export async function fetchSubtitleBody(
  session: BiliSession,
  subtitleUrl: string,
): Promise<SubtitleSegment[]> {
  const res = await session.raw(fullUrl(subtitleUrl), {
    referer: 'https://www.bilibili.com/',
    expectJson: true,
  })
  let json: SubtitleJson
  try {
    json = JSON.parse(res.text) as SubtitleJson
  } catch {
    throw new BiliError('NEED_LOGIN', '字幕文件不是合法 JSON（可能需要登录或链接过期）', {
      hint: '重跑 bili login 后再试',
    })
  }
  const body = json.body ?? []
  const segments = body
    .map((b) => ({
      from: num(b.from),
      to: num(b.to),
      text: (b.content ?? '').trim(),
    }))
    .filter((s) => s.text.length > 0 && s.to > s.from)
    .sort((a, b) => a.from - b.from)
  return segments
}

export type SearchOrder = 'relevance' | 'pubdate' | 'click'

const ORDER_MAP: Record<SearchOrder, string> = {
  relevance: 'totalrank',
  pubdate: 'pubdate',
  click: 'click',
}

export interface SearchItem {
  bvid: string
  title: string
  author: string
  mid: number
  duration: number
  pubdate: number
  play: number
  danmaku: number
  pic: string
  description: string
}

export interface SearchResult {
  total: number
  items: SearchItem[]
}

/** 去掉标题里的 <em> 高亮标签与 HTML 实体。 */
export function cleanTitle(input: string): string {
  return input
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** "12:34" / "1:02:03" → 秒；认不出返回 0。 */
export function parseDuration(input: string): number {
  const parts = input.split(':').map((p) => Number(p))
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return 0
  return parts.reduce((acc, n) => acc * 60 + n, 0)
}

interface SearchResponse {
  code: number
  message: string
  data?: {
    numResults?: number
    page?: number
    pagesize?: number
    result?: {
      bvid?: string
      title?: string
      author?: string
      mid?: number
      play?: number
      danmaku?: number
      pubdate?: number
      duration?: string
      pic?: string
      description?: string
      type?: string
    }[]
  }
}

export async function fetchSearch(
  session: BiliSession,
  keyword: string,
  options: { limit: number; order: SearchOrder },
): Promise<SearchResult> {
  const items: SearchItem[] = []
  let total = 0
  const perPage = 20
  const maxPages = Math.min(5, Math.ceil(options.limit / perPage) + 1)

  for (let page = 1; page <= maxPages && items.length < options.limit; page += 1) {
    const res = await session.wbiGet<SearchResponse>(
      'https://api.bilibili.com/x/web-interface/wbi/search/type',
      {
        search_type: 'video',
        keyword,
        page,
        order: ORDER_MAP[options.order],
      },
    )
    if (res.code !== 0) {
      throw new BiliError('HTTP_ERROR', `搜索失败：${res.message}（code=${res.code}）`, {
        hint: '检查关键词；频繁搜索可能被限流，等一会儿再试',
      })
    }
    total = res.data?.numResults ?? total
    const rows = res.data?.result ?? []
    if (rows.length === 0) break
    for (const row of rows) {
      if (!row.bvid) continue
      items.push({
        bvid: row.bvid,
        title: cleanTitle(row.title ?? ''),
        author: row.author ?? '',
        mid: num(row.mid),
        duration: parseDuration(row.duration ?? ''),
        pubdate: num(row.pubdate),
        play: num(row.play),
        danmaku: num(row.danmaku),
        pic: fullUrl(row.pic ?? ''),
        description: cleanTitle(row.description ?? '').slice(0, 200),
      })
    }
  }

  return { total, items: items.slice(0, options.limit) }
}

export interface RelatedItem {
  bvid: string
  title: string
  author: string
  duration: number
  play: number
  pic: string
}

interface RelatedResponse {
  code: number
  message: string
  data?: {
    bvid?: string
    title?: string
    owner?: { name?: string }
    stat?: { view?: number }
    duration?: number
    pic?: string
  }[]
}

export async function fetchRelated(
  session: BiliSession,
  bvid: string,
  limit = 5,
): Promise<RelatedItem[]> {
  const res = await session.json<RelatedResponse>(
    `https://api.bilibili.com/x/web-interface/archive/related?bvid=${encodeURIComponent(bvid)}`,
  )
  if (res.code !== 0 || !Array.isArray(res.data)) return []
  return res.data
    .filter((r) => r.bvid)
    .slice(0, limit)
    .map((r) => ({
      bvid: r.bvid ?? '',
      title: r.title ?? '',
      author: r.owner?.name ?? '',
      duration: num(r.duration),
      play: num(r.stat?.view),
      pic: fullUrl(r.pic ?? ''),
    }))
}

export interface ConclusionOutline {
  title: string
  timestamp: number
  content: string
}

export interface Conclusion {
  summary: string
  outline: ConclusionOutline[]
  resultType: number
  stid: string
}

interface ConclusionResponse {
  code: number
  message: string
  data?: {
    code?: number
    stid?: string
    model_result?: {
      summary?: string
      result_type?: number
      outline?: { title?: string; part_outline?: { timestamp?: number; content?: string }[] }[]
    }
  }
}

/** 官方 AI 总结（需要登录）。 */
export async function fetchConclusion(
  session: BiliSession,
  bvid: string,
  cid: number,
  upMid: number,
): Promise<Conclusion> {
  const res = await session.wbiGet<ConclusionResponse>(
    'https://api.bilibili.com/x/web-interface/view/conclusion/get',
    { bvid, cid, up_mid: upMid },
  )
  if (res.code !== 0) {
    if (res.code === -101) {
      throw new BiliError('NEED_LOGIN', '官方 AI 总结需要登录', {
        hint: '跑 bili login 后再试',
      })
    }
    throw new BiliError('HTTP_ERROR', `取 AI 总结失败：${res.message}（code=${res.code}）`)
  }
  const model = res.data?.model_result
  const outline: ConclusionOutline[] = []
  for (const section of model?.outline ?? []) {
    for (const part of section.part_outline ?? []) {
      outline.push({
        title: section.title ?? '',
        timestamp: num(part.timestamp),
        content: (part.content ?? '').trim(),
      })
    }
  }
  return {
    summary: (model?.summary ?? '').trim(),
    outline: outline.sort((a, b) => a.timestamp - b.timestamp),
    resultType: num(model?.result_type),
    stid: res.data?.stid ?? '',
  }
}

export type CommentMode = 'hot' | 'new'
export interface CommentReplyPreview {
  uname: string
  message: string
  like: number
}

export interface CommentItem {
  rpid: number
  mid: number
  uname: string
  message: string
  like: number
  ctime: number
  rcount: number
  isUp: boolean
  replies: CommentReplyPreview[]
}

export interface CommentPage {
  total: number
  items: CommentItem[]
}

interface ReplyRow {
  rpid?: number
  mid?: number
  like?: number
  ctime?: number
  rcount?: number
  member?: { uname?: string; mid?: number }
  content?: { message?: string }
  replies?: {
    member?: { uname?: string }
    content?: { message?: string }
    like?: number
  }[]
}

interface ReplyMainResponse {
  code: number
  message: string
  data?: {
    top_replies?: unknown[]
    cursor?: { next?: number; is_end?: boolean; all_count?: number }
    replies?: ReplyRow[]
  }
}

function normalizeReply(row: ReplyRow, upMid: number): CommentItem | null {
  const message = (row.content?.message ?? '').trim()
  if (!message) return null
  const mid = num(row.member?.mid ?? row.mid)
  return {
    rpid: num(row.rpid),
    mid,
    uname: row.member?.uname ?? '',
    message,
    like: num(row.like),
    ctime: num(row.ctime),
    rcount: num(row.rcount),
    isUp: mid === upMid,
    replies: (row.replies ?? []).slice(0, 3).map((r) => ({
      uname: r.member?.uname ?? '',
      message: (r.content?.message ?? '').trim(),
      like: num(r.like),
    })),
  }
}

/** 评论区（新版 /x/v2/reply/main，匿名可用，cursor 翻页）。 */
export async function fetchComments(
  session: BiliSession,
  aid: number,
  options: { mode: CommentMode; limit: number; upMid: number },
): Promise<CommentPage> {
  const items: CommentItem[] = []
  let next = 0
  let total = 0
  const mode = options.mode === 'hot' ? 3 : 2

  for (let page = 0; page < 4 && items.length < options.limit; page += 1) {
    const url =
      `https://api.bilibili.com/x/v2/reply/main?oid=${aid}&type=1&mode=${mode}&next=${next}`
    const res = await session.json<ReplyMainResponse>(url)
    if (res.code !== 0 || !res.data) {
      throw new BiliError('HTTP_ERROR', `取评论失败：${res.message}（code=${res.code}）`, {
        hint: '评论区可能被关闭，或接口限流',
      })
    }
    total = Math.max(total, num(res.data.cursor?.all_count))
    for (const row of res.data.replies ?? []) {
      const item = normalizeReply(row, options.upMid)
      if (item) items.push(item)
    }
    const cursor = res.data.cursor
    if (!cursor || cursor.is_end || !cursor.next) break
    next = cursor.next
  }

  return { total, items: items.slice(0, options.limit) }
}

export interface ReplyThread {
  total: number
  items: CommentItem[]
}

interface ReplyReplyResponse {
  code: number
  message: string
  data?: {
    page?: { count?: number }
    replies?: ReplyRow[]
    root?: ReplyRow
  }
}

/** 楼中楼：某条主楼下面的全部回复（匿名可用，pn 翻页）。 */
export async function fetchReplies(
  session: BiliSession,
  aid: number,
  root: number,
  options: { limit: number; page?: number; upMid: number },
): Promise<ReplyThread> {
  const items: CommentItem[] = []
  let total = 0
  const startPage = options.page ?? 1

  for (let p = startPage; p < startPage + 4 && items.length < options.limit; p += 1) {
    const url =
      `https://api.bilibili.com/x/v2/reply/reply?oid=${aid}&type=1&root=${root}&ps=20&pn=${p}`
    const res = await session.json<ReplyReplyResponse>(url)
    if (res.code !== 0 || !res.data) {
      throw new BiliError('HTTP_ERROR', `取楼中楼失败：${res.message}（code=${res.code}）`, {
        hint: '确认 --root 是主楼评论的 rpid（不是楼中楼里某条回复的）',
      })
    }
    total = Math.max(total, num(res.data.page?.count))
    const rows = res.data.replies ?? []
    if (rows.length === 0) break
    for (const row of rows) {
      const item = normalizeReply(row, options.upMid)
      if (item) items.push(item)
    }
  }

  return { total, items: items.slice(0, options.limit) }
}

export interface DanmakuItem {
  /** 出现时刻（秒）。 */
  time: number
  mode: number
  text: string
}

export interface DanmakuData {
  total: number
  items: DanmakuItem[]
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** 弹幕：/x/v1/dm/list.so 返回明文 XML，不用解压也不用 protobuf。 */
export async function fetchDanmaku(session: BiliSession, cid: number): Promise<DanmakuData> {
  const res = await session.raw(`https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`, {
    referer: 'https://www.bilibili.com/',
  })
  const xml = res.text
  if (!xml.includes('<d p=')) {
    throw new BiliError('HTTP_ERROR', '弹幕接口没返回 XML（可能被限流或该视频关闭了弹幕）', {
      details: { head: xml.slice(0, 120) },
    })
  }
  const items: DanmakuItem[] = []
  const re = /<d p="([^"]*)">([\s\S]*?)<\/d>/g
  for (const m of xml.matchAll(re)) {
    const parts = m[1]?.split(',') ?? []
    const time = Number(parts[0])
    const text = decodeXml(m[2] ?? '').trim()
    if (!Number.isFinite(time) || !text) continue
    items.push({ time, mode: Number(parts[1] ?? 1), text })
  }
  items.sort((a, b) => a.time - b.time)
  return { total: items.length, items }
}

export interface DanmakuBucket {
  start: number
  end: number
  count: number
}

export interface DanmakuSummary {
  buckets: DanmakuBucket[]
  top: { text: string; count: number }[]
  samples: DanmakuItem[]
}

/** 把弹幕压成「哪几段热闹 + 反复刷的是什么 + 抽样原句」。 */
export function summarizeDanmaku(
  data: DanmakuData,
  options: { bucketSec?: number; topN?: number; sampleN?: number } = {},
): DanmakuSummary {
  const bucketSec = options.bucketSec ?? 30
  const topN = options.topN ?? 10
  const sampleN = options.sampleN ?? 30

  const counts = new Map<number, number>()
  for (const item of data.items) {
    const bucket = Math.floor(item.time / bucketSec)
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1)
  }
  const buckets: DanmakuBucket[] = [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bucket, count]) => ({
      start: bucket * bucketSec,
      end: (bucket + 1) * bucketSec,
      count,
    }))

  const textCounts = new Map<string, number>()
  for (const item of data.items) {
    if (item.text.length < 2) continue
    textCounts.set(item.text, (textCounts.get(item.text) ?? 0) + 1)
  }
  const top = [...textCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([text, count]) => ({ text, count }))

  // 抽样：均匀取，避免全挤在开头
  const step = Math.max(1, Math.floor(data.items.length / sampleN))
  const samples: DanmakuItem[] = []
  for (let i = 0; i < data.items.length && samples.length < sampleN; i += step) {
    const item = data.items[i]
    if (item) samples.push(item)
  }

  return { buckets, top, samples }
}

export interface AudioTrack {
  id: number
  bandwidth: number
  url: string
  mimeType: string
}

interface PlayurlResponse {
  code: number
  message: string
  data?: {
    dash?: {
      audio?: {
        id?: number
        baseUrl?: string
        base_url?: string
        bandwidth?: number
        mimeType?: string
        mime_type?: string
      }[]
      video?: {
        id?: number
        baseUrl?: string
        base_url?: string
        bandwidth?: number
        mimeType?: string
        mime_type?: string
        width?: number
        height?: number
        codecid?: number
      }[]
    }
  }
}

/** 取这条视频音频码率最高的一条 DASH 轨（ASR 用）。 */
export async function fetchAudioTrack(
  session: BiliSession,
  bvid: string,
  cid: number,
): Promise<AudioTrack> {
  const url = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&fnval=4048&fourk=1`
  const res = await session.json<PlayurlResponse>(url)
  const audio = res.data?.dash?.audio ?? []
  if (res.code !== 0 || audio.length === 0) {
    throw new BiliError('HTTP_ERROR', `拿不到音频流：${res.message}（code=${res.code}）`, {
      hint: '登录后重试；或这条视频的音频有版权限制',
    })
  }
  const tracks = audio
    .map((a) => ({
      id: num(a.id),
      bandwidth: num(a.bandwidth),
      url: a.baseUrl ?? a.base_url ?? '',
      mimeType: a.mimeType ?? a.mime_type ?? '',
    }))
    .filter((a) => a.url)
    .sort((a, b) => b.bandwidth - a.bandwidth)
  const best = tracks[0]
  if (!best) {
    throw new BiliError('HTTP_ERROR', '音频轨为空', { hint: '换一条视频试试' })
  }
  return best
}

export interface VideoTrack {
  id: number
  bandwidth: number
  url: string
  mimeType: string
  width: number
  height: number
  codecid: number
}

/** 取这条视频分辨率最高的一条 DASH 视频轨（下载用）。 */
export async function fetchVideoTrack(
  session: BiliSession,
  bvid: string,
  cid: number,
): Promise<VideoTrack> {
  const url = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&fnval=4048&fourk=1`
  const res = await session.json<PlayurlResponse>(url)
  const video = res.data?.dash?.video ?? []
  if (res.code !== 0 || video.length === 0) {
    throw new BiliError('HTTP_ERROR', `拿不到视频流：${res.message}（code=${res.code}）`, {
      hint: '登录后重试；或这条视频有版权/清晰度限制',
    })
  }
  const tracks = video
    .map((v) => ({
      id: num(v.id),
      bandwidth: num(v.bandwidth),
      url: v.baseUrl ?? v.base_url ?? '',
      mimeType: v.mimeType ?? v.mime_type ?? '',
      width: num(v.width),
      height: num(v.height),
      codecid: num(v.codecid),
    }))
    .filter((v) => v.url)
    .sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)
  const best = tracks[0]
  if (!best) {
    throw new BiliError('HTTP_ERROR', '视频轨为空', { hint: '换一条视频试试' })
  }
  return best
}

export interface UserInfo {
  mid: number
  name: string
  sign: string
  face: string
  level: number
}

export interface UserStat {
  following: number
  follower: number
}

export interface UserWork {
  bvid: string
  title: string
  created: number
  duration: number
  play: number
  danmaku: number
  description: string
}

export interface SeasonItem {
  id: number
  kind: 'season' | 'series'
  title: string
  count: number
  ptime: number
}

export type DynamicKind = 'video' | 'image' | 'forward' | 'article' | 'other'

export interface DynamicItem {
  id: string
  type: string
  kind: DynamicKind
  pubTime: string
  text: string
  bvid?: string
  url: string
}

export interface OpusDetail {
  id: string
  url: string
  author: string
  pubTime: string
  text: string
  like: number
  comment: number
}

interface UserInfoResponse {
  code: number
  message: string
  data?: { mid?: number; name?: string; sign?: string; face?: string; level?: number }
}

export async function fetchUserInfo(session: BiliSession, mid: number): Promise<UserInfo> {
  const res = await session.wbiGet<UserInfoResponse>('https://api.bilibili.com/x/space/wbi/acc/info', {
    mid,
  })
  const d = res.data
  if (res.code !== 0 || !d) {
    if (res.code === -352 || res.code === -101) {
      throw new BiliError('NEED_LOGIN', 'UP 信息需要登录才能看（B 站风控）', {
        hint: '跑 bili login 后再试；投稿列表匿名可用，但档案和动态要登录',
      })
    }
    throw new BiliError('HTTP_ERROR', `取 UP 信息失败：${res.message}（code=${res.code}）`, {
      hint: '确认 mid 正确；访问太频繁会被限流',
    })
  }
  return {
    mid: num(d.mid),
    name: d.name ?? '',
    sign: d.sign ?? '',
    face: fullUrl(d.face ?? ''),
    level: num(d.level),
  }
}

interface UserStatResponse {
  code: number
  message: string
  data?: { following?: number; follower?: number }
}

export async function fetchUserStat(session: BiliSession, mid: number): Promise<UserStat> {
  const res = await session.json<UserStatResponse>(
    `https://api.bilibili.com/x/relation/stat?vmid=${mid}`,
  )
  return {
    following: num(res.data?.following),
    follower: num(res.data?.follower),
  }
}

interface WorksResponse {
  code: number
  message: string
  data?: {
    page?: { pn?: number; ps?: number; count?: number }
    list?: {
      vlist?: {
        bvid?: string
        title?: string
        created?: number
        length?: string
        play?: number
        video_review?: number
        description?: string
      }[]
    }
  }
}

/** UP 投稿列表。order: pubdate（最新）/ click（播放）/ stow（收藏）。 */
export async function fetchUserWorks(
  session: BiliSession,
  mid: number,
  options: { page?: number; pageSize?: number; order?: string } = {},
): Promise<{ total: number; items: UserWork[] }> {
  const res = await session.wbiGet<WorksResponse>('https://api.bilibili.com/x/space/wbi/arc/search', {
    mid,
    pn: options.page ?? 1,
    ps: options.pageSize ?? 20,
    order: options.order ?? 'pubdate',
  })
  if (res.code !== 0 || !res.data) {
    if (res.code === -352 || res.code === -101) {
      throw new BiliError('NEED_LOGIN', '投稿列表被风控拦了，登录后重试', {
        hint: '跑 bili login；匿名请求这个接口时好时坏（同一 IP 短时间多次会被拦）',
      })
    }
    throw new BiliError('HTTP_ERROR', `取投稿列表失败：${res.message}（code=${res.code}）`, {
      hint: '这个 UP 可能关掉了投稿展示，或接口限流',
    })
  }
  const items = (res.data.list?.vlist ?? [])
    .filter((v) => v.bvid)
    .map((v) => ({
      bvid: v.bvid ?? '',
      title: v.title ?? '',
      created: num(v.created),
      duration: parseDuration(v.length ?? ''),
      play: num(v.play),
      danmaku: num(v.video_review),
      description: (v.description ?? '').slice(0, 200),
    }))
  return { total: num(res.data.page?.count), items }
}

interface SeasonsResponse {  code: number
  message: string
  data?: {
    items_lists?: {
      seasons_list?: { meta?: { season_id?: number; title?: string; total?: number; ptime?: number } }[]
      series_list?: { meta?: { series_id?: number; name?: string; total?: number; ptime?: number } }[]
    }
  }
}

/** 合集与系列（UP 自己整理的内容线）。 */
export async function fetchSeasons(session: BiliSession, mid: number): Promise<SeasonItem[]> {
  const res = await session.wbiGet<SeasonsResponse>(
    'https://api.bilibili.com/x/polymer/web-space/seasons_series_list',
    { mid, page_num: 1, page_size: 20 },
  )
  if (res.code !== 0 || !res.data) return []
  const lists = res.data.items_lists
  const out: SeasonItem[] = []
  for (const s of lists?.seasons_list ?? []) {
    const m = s.meta
    if (m?.season_id) {
      out.push({ id: m.season_id, kind: 'season', title: m.title ?? '', count: num(m.total), ptime: num(m.ptime) })
    }
  }
  for (const s of lists?.series_list ?? []) {
    const m = s.meta
    if (m?.series_id) {
      out.push({ id: m.series_id, kind: 'series', title: m.name ?? '', count: num(m.total), ptime: num(m.ptime) })
    }
  }
  return out
}

export interface SeasonArchive {
  bvid: string
  title: string
  duration: number
  pubdate: number
}

interface SeasonArchivesResponse {
  code: number
  message: string
  data?: {
    archives?: { bvid?: string; title?: string; duration?: number; pubdate?: number }[]
    meta?: { total?: number }
  }
}

/** 合集/系列里的条目（按官方顺序）。 */
export async function fetchSeasonArchives(
  session: BiliSession,
  mid: number,
  seasonId: number,
  pageSize = 50,
): Promise<SeasonArchive[]> {
  const res = await session.wbiGet<SeasonArchivesResponse>(
    'https://api.bilibili.com/x/polymer/web-space/seasons_archives_list',
    { mid, season_id: seasonId, page_num: 1, page_size: pageSize },
  )
  if (res.code !== 0 || !res.data) return []
  return (res.data.archives ?? [])
    .filter((a) => a.bvid)
    .map((a) => ({
      bvid: a.bvid ?? '',
      title: a.title ?? '',
      duration: num(a.duration),
      pubdate: num(a.pubdate),
    }))
}

interface FeedItem {
  id_str?: string
  type?: string
  modules?: {
    module_author?: { pub_time?: string; pub_ts?: number; name?: string }
    module_dynamic?: {
      desc?: { text?: string }
      major?: {
        type?: string
        archive?: { bvid?: string; title?: string }
        draw?: { items?: unknown[] }
        opus?: { summary?: { text?: string } }
      }
    }
  }
}

interface FeedResponse {
  code: number
  message: string
  data?: { items?: FeedItem[]; offset?: string; has_more?: boolean }
}

interface OpusFeedResponse {
  code: number
  message: string
  data?: { items?: { opus_id?: string; content?: string; jump_url?: string }[]; offset?: string; has_more?: boolean }
}

function dynamicKind(type: string): DynamicKind {
  switch (type) {
    case 'DYNAMIC_TYPE_AV':
      return 'video'
    case 'DYNAMIC_TYPE_DRAW':
      return 'image'
    case 'DYNAMIC_TYPE_FORWARD':
      return 'forward'
    case 'DYNAMIC_TYPE_ARTICLE':
      return 'article'
    default:
      return 'other'
  }
}

/** 动态流：视频动态带 bvid，图文动态的正文从 opus 接口补全。 */
export async function fetchDynamicFeed(
  session: BiliSession,
  mid: number,
  options: { limit?: number; offset?: string; type?: DynamicKind } = {},
): Promise<{ items: DynamicItem[]; offset: string }> {
  const limit = options.limit ?? 20
  const feedUrl =
    `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid=${mid}` +
    (options.offset ? `&offset=${encodeURIComponent(options.offset)}` : '')
  const feed = await session.json<FeedResponse>(feedUrl)
  if (feed.code !== 0 || !feed.data) {
    if (feed.code === -352 || feed.code === -101) {
      throw new BiliError('NEED_LOGIN', '动态流需要登录才能看（B 站风控）', {
        hint: '跑 bili login 后再试',
      })
    }
    throw new BiliError('HTTP_ERROR', `取动态失败：${feed.message}（code=${feed.code}）`, {
      hint: '这个 UP 可能关掉了动态展示',
    })
  }

  // 图文正文：opus 接口单独给一份完整 content，按 id 对齐
  const bodyById = new Map<string, string>()
  try {
    const opus = await session.json<OpusFeedResponse>(
      `https://api.bilibili.com/x/polymer/web-dynamic/v1/opus/feed/space?host_mid=${mid}`,
    )
    for (const o of opus.data?.items ?? []) {
      if (o.opus_id && o.content) bodyById.set(o.opus_id, o.content)
    }
  } catch {
    // 没有 opus 也不致命，正文留空
  }

  const items: DynamicItem[] = []
  for (const row of feed.data.items ?? []) {
    const id = row.id_str ?? ''
    if (!id) continue
    const type = row.type ?? ''
    const kind = dynamicKind(type)
    const major = row.modules?.module_dynamic?.major
    const text =
      (row.modules?.module_dynamic?.desc?.text ?? '').trim() ||
      (major?.opus?.summary?.text ?? '').trim() ||
      (bodyById.get(id) ?? '').trim() ||
      (major?.archive?.title ?? '').trim()
    const bvid = major?.archive?.bvid
    const pubTs = row.modules?.module_author?.pub_ts
    items.push({
      id,
      type,
      kind,
      pubTime: pubTs ? new Date(pubTs * 1000).toISOString() : (row.modules?.module_author?.pub_time ?? ''),
      text: text.slice(0, 2000),
      ...(bvid ? { bvid } : {}),
      url: kind === 'image' ? `https://www.bilibili.com/opus/${id}` : `https://t.bilibili.com/${id}`,
    })
    if (items.length >= limit) break
  }

  const filtered = options.type ? items.filter((i) => i.kind === options.type) : items
  return { items: filtered.slice(0, limit), offset: feed.data.offset ?? '' }
}

interface DetailResponse {
  code: number
  message: string
  data?: {
    item?: {
      modules?: {
        module_author?: { name?: string; pub_time?: string; pub_ts?: number }
        module_dynamic?: {
          desc?: { text?: string }
          major?: { opus?: { summary?: { text?: string } }; archive?: { bvid?: string; title?: string } }
        }
        module_stat?: { like?: { count?: number }; comment?: { count?: number } }
      }
    }
  }
}

/** 单条动态全文。 */
export async function fetchOpusDetail(session: BiliSession, id: string): Promise<OpusDetail> {
  const res = await session.json<DetailResponse>(
    `https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${encodeURIComponent(id)}`,
  )
  const modules = res.data?.item?.modules
  if (res.code !== 0 || !modules) {
    if (res.code === -352 || res.code === -101) {
      throw new BiliError('NEED_LOGIN', '这条动态需要登录才能看', { hint: '跑 bili login 后再试' })
    }
    throw new BiliError('HTTP_ERROR', `取动态失败：${res.message}（code=${res.code}）`, {
      hint: '确认 id 是动态 id（opus 链接里那串数字）',
    })
  }
  const text =
    (modules.module_dynamic?.desc?.text ?? '').trim() ||
    (modules.module_dynamic?.major?.opus?.summary?.text ?? '').trim()
  return {
    id,
    url: `https://www.bilibili.com/opus/${id}`,
    author: modules.module_author?.name ?? '',
    pubTime: modules.module_author?.pub_ts
      ? new Date(modules.module_author.pub_ts * 1000).toISOString()
      : (modules.module_author?.pub_time ?? ''),
    text,
    like: num(modules.module_stat?.like?.count),
    comment: num(modules.module_stat?.comment?.count),
  }
}

export interface UserSearchItem {
  mid: number
  name: string
  fans: number
  sign: string
}

interface UserSearchResponse {
  code: number
  message: string
  data?: { result?: { mid?: number; uname?: string; fans?: number; usign?: string }[] }
}

/** 按昵称找 UP（返回多个候选）。 */
export async function searchUsers(
  session: BiliSession,
  keyword: string,
  limit = 5,
): Promise<UserSearchItem[]> {
  const res = await session.wbiGet<UserSearchResponse>(
    'https://api.bilibili.com/x/web-interface/wbi/search/type',
    { search_type: 'bili_user', keyword, page: 1 },
  )
  if (res.code !== 0) return []
  return (res.data?.result ?? []).slice(0, limit).map((u) => ({
    mid: num(u.mid),
    name: u.uname ?? '',
    fans: num(u.fans),
    sign: (u.usign ?? '').slice(0, 60),
  }))
}

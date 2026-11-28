#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { BiliSession } from './session.ts'
import {
  fetchAudioTrack,
  fetchComments,
  fetchConclusion,
  fetchDanmaku,
  fetchDynamicFeed,
  fetchOpusDetail,
  fetchPlayerV2,
  fetchRelated,
  fetchReplies,
  fetchSearch,
  fetchSeasons,
  fetchSeasonArchives,
  fetchSubtitleBody,
  fetchUserInfo,
  fetchUserStat,
  fetchUserWorks,
  fetchView,
  fetchVideoTrack,
  fetchVideoshot,
  parseTarget,
  pickSubtitleTrack,
  searchUsers,
  summarizeDanmaku,
} from './api.ts'
import type {
  CommentMode,
  DynamicKind,
  RelatedItem,
  SearchOrder,
  SubtitleSegment,
  VideoInfo,
  VideoStat,
  VideoshotData,
} from './api.ts'
import { entriesFromPvdata, normalizeEntries, pickTargets, writeFrames } from './frames.ts'
import type { SnapshotEntry } from './frames.ts'
import { CACHE_ROOT, cachePaths, fileExists, readJson, writeJson } from './cache.ts'
import { BiliError, asBiliError } from './errors.ts'
import { AUTH_FILE, fetchNav, loadAuth, login } from './auth.ts'
import { openBrowser, playVideo } from './player.ts'
import type { PlayMode, PlayResult } from './player.ts'
import { saveOutputs } from './save.ts'
import type { ReportMeta } from './save.ts'
import { downloadAudio, downloadVideo, transcribe } from './asr.ts'

const VERSION = '1.0.0'

interface PeekFrame {
  index: number
  at_sec: number
  got_sec: number
  path: string
  bytes: number
  width: number
  height: number
}

interface PeekResult {
  ok: true
  cached: boolean
  network_requests: number
  bvid: string
  cid: number
  title: string
  owner: { mid: number; name: string }
  duration: number
  pubdate: number
  stat: VideoStat
  desc_head: string
  has_subtitle: 'unknown' | 'yes' | 'no'
  frames: PeekFrame[]
  related_head: RelatedItem[]
  fetched_at: string
}

interface TranscriptCache {
  source: 'subtitle' | 'none' | 'asr'
  segments: SubtitleSegment[]
  track?: { lan: string; lan_doc: string }
  fetched_at: string
}

interface ReadResult {
  ok: true
  bvid: string
  cid: number
  title: string
  duration: number
  page: number
  transcript: { source: 'subtitle' | 'none' | 'asr'; segments: SubtitleSegment[] }
  frames: PeekFrame[]
  degraded?: string
  saved?: { dir: string; report?: string; transcript?: string }
  fetched_at: string
}

interface FrameBundle {
  frames: PeekFrame[]
  snapshot: VideoshotData
  entries: SnapshotEntry[]
  covered: number
}

function log(message: string, verbose: boolean): void {
  if (verbose) process.stderr.write(`[bili] ${message}\n`)
}

function usage(): string {
  return `bili ${VERSION} — B 站视频理解 CLI

用法：
  bili login   [--force] [--timeout 600]
  bili search  "<关键词>" [--limit 10] [--order relevance|pubdate|click]
  bili peek    <BV号|av号|链接> [--frames 3] [--refresh]
  bili read    <BV号|av号|链接> [--segment 30-90] [--frames 3] [--page 1] [--refresh]
  bili summary <BV号|av号|链接>
  bili comments <BV号|av号|链接> [--limit 20] [--sort hot|new] [--with-replies 5]
  bili replies  <BV号|av号|链接> --root <rpid> [--limit 20] [--page 1]
  bili danmaku  <BV号|av号|链接> [--sample 30] [--bucket 30]
  bili asr      <BV号|av号|链接> [--chunk 30] [--segment 0-120] [--refresh]
  bili audio    <BV号|av号|链接> [--out <path>] [--format wav|mp3] [--segment 0-120]
  bili video    <BV号|av号|链接> [--out <path>] [--segment 0-120]
  bili up       <mid|空间链接|昵称>
  bili works    <mid|空间链接|昵称> [--limit 20] [--page 1] [--order pubdate|click]
  bili feed     <mid|空间链接|昵称> [--limit 20] [--since 2026-10-01] [--type video|image|forward|article]
  bili opus     <动态id|链接>
  bili timeline <mid|空间链接|昵称> [--days 30] [--limit 50]
  bili chain    <BV号|链接> [--limit 5]
  bili play    <BV号|av号|链接> [--mode headless|visible] [--speed 1] [--next] [--count 2]
  bili --help | --version

说明：
  login    打开有头 Chrome，让主人手动扫码；成功后把 cookie 存到 .auth/bili.json。
  search   搜视频（匿名可用），返回 bvid/标题/UP/时长/播放量等。
  peek     取「值不值得看」的廉价证据包：元信息 + 故事板画面帧 + 相关推荐。
  read     取字幕（登录后）+ 画面帧，直接给模型读。
  summary  取 B 站官方 AI 总结（需要登录）。
  comments 取评论区（热门/最新），含置顶与楼中楼预览。
  replies  取某条主楼的完整楼中楼（按需展开，不默认拉全）。
  danmaku  取弹幕，压成「哪几段热闹 + 反复刷的梗 + 抽样原句」。
  asr      本地语音转写（无字幕时的兜底）：ffmpeg 拉音频 + sherpa-onnx 中文模型。
           read --asr 会自动在无字幕时走这条路。
  audio    下载音频到本地（wav/mp3），可截取片段；默认存到当前目录 <BV>.wav。
  video    下载视频（最高分辨率，自动合并音频），默认存到当前目录 <BV>.mp4。
  up       UP 档案：昵称/签名/粉丝/投稿数/最近投稿/合集/最近动态。
  works    UP 投稿列表（分页、按时间或播放排序）。
  feed     UP 动态流（视频动态带 bvid，图文带正文）。
  opus     单条动态全文（长文）。
  timeline 把视频和动态按时间合并成一条线（--days 控制回看范围）。
  chain    一条视频的上下文：同 UP 前后投稿、所属合集、简介提到的 BV、相关推荐。
  play     真开 Chrome 播放；默认无头静音，--mode visible 才有窗口和声音。

  --mode    play 的模式：headless（默认）/ visible
  --speed   play 的倍速（0.5–2，默认 1）
  --next    play 播完后接相关推荐第一条（默认不连播）
  --count   play 最多播几条（1–5，默认 1）
  --save    read 落盘：report / transcript / both（默认不写任何文件）
  --note    --save report 时写进报告的结论（一句话）

  --limit   搜索条数（1–50，默认 10）
  --order   搜索排序：relevance（综合）/ pubdate（最新）/ click（播放）
  --segment 只取某一段字幕（秒），长视频省上下文
  --frames  0–6（read 可为 0，表示不取帧）
  --refresh 忽略缓存重新抓
  --pretty  格式化输出（默认单行 JSON）
  --verbose 日志与请求耗时打到 stderr（stdout 始终只有一份 JSON）

退出码：0 成功 ｜ 2 参数错误 ｜ 3 需要登录 ｜ 4 风控/网络 ｜ 5 内容缺失
`
}

function parseSegment(input: string): { from: number; to: number } {
  const m = input.match(/^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/)
  if (!m) {
    throw new BiliError('BAD_ARGS', `--segment 要写成 30-90 这样，收到 ${input}`)
  }
  const from = Number(m[1])
  const to = Number(m[2])
  if (!(to > from)) {
    throw new BiliError('BAD_ARGS', `--segment 的结束时间要大于开始时间，收到 ${input}`)
  }
  return { from, to }
}

function emit(value: unknown, pretty: boolean): void {
  const text = pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value)
  process.stdout.write(`${text}\n`)
}

async function findCachedPeek(bvid: string): Promise<PeekResult | null> {
  const dir = path.join(CACHE_ROOT, bvid)
  let entries: string[]
  try {
    entries = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return null
  }
  for (const cidDir of entries) {
    const cached = await readJson<PeekResult>(path.join(dir, cidDir, 'peek.json'))
    if (!cached) continue
    if (!cached.frames?.length) continue
    if (!cached.frames.every((f) => fileExists(f.path))) continue
    return cached
  }
  return null
}

/** 取故事板并裁帧；失败会抛 NO_STORYBOARD。 */
async function buildFrames(
  session: BiliSession,
  bvid: string,
  cid: number,
  duration: number,
  count: number,
  verbose: boolean,
): Promise<FrameBundle> {
  const snapshot = await fetchVideoshot(session, bvid, cid)
  let entries = normalizeEntries(snapshot.rawIndex, duration)
  if (entries.length === 0 && snapshot.pvdata) {
    const res = await session.raw(snapshot.pvdata)
    entries = entriesFromPvdata(res.buffer)
    log(`pvdata fallback: ${entries.length} entries`, verbose)
  }
  if (entries.length === 0) {
    throw new BiliError('NO_STORYBOARD', '故事板里没有任何时间点', {
      hint: '这条视频可能没有故事板；只读字幕也可以',
    })
  }
  const maxEntry = Math.max(...entries.map((e) => e.sec))
  const covered = Math.min(duration || maxEntry, maxEntry)
  const targets = pickTargets(entries, { count, coveredSec: covered })
  const frames = await writeFrames(session, snapshot, targets, cachePaths(bvid, cid).framesDir)
  log(`frames written: ${frames.length}`, verbose)
  return { frames, snapshot, entries, covered }
}

function dumpTimings(session: BiliSession, verbose: boolean): void {
  if (!verbose) return
  for (const t of session.timings) {
    log(`  ${t.ms}ms ${t.status} ${t.url.slice(0, 90)}`, true)
  }
}

async function cmdPeek(
  args: string[],
  options: { frames: number; refresh: boolean; verbose: boolean },
): Promise<PeekResult> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili peek BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  log(`target=${JSON.stringify(target)}`, options.verbose)

  if (!options.refresh && target.kind === 'bvid') {
    const cached = await findCachedPeek(target.bvid)
    if (cached && cached.frames.length >= options.frames) {
      log(`cache hit: ${target.bvid}`, options.verbose)
      return {
        ...cached,
        cached: true,
        network_requests: 0,
        frames: cached.frames.slice(0, options.frames),
      }
    }
  }

  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  log(auth ? 'using saved login' : 'anonymous session', options.verbose)

  const view = await fetchView(session, target)
  log(`view: ${view.title} (cid=${view.cid}, duration=${view.duration})`, options.verbose)

  const paths = cachePaths(view.bvid, view.cid)
  let bundle: FrameBundle
  try {
    bundle = await buildFrames(session, view.bvid, view.cid, view.duration, options.frames, options.verbose)
  } catch (err) {
    await writeJson(paths.meta, { view, fetched_at: new Date().toISOString() })
    throw err
  }
  dumpTimings(session, options.verbose)

  let related: RelatedItem[] = []
  try {
    related = await fetchRelated(session, view.bvid, 5)
    log(`related: ${related.length}`, options.verbose)
  } catch (err) {
    // 相关推荐只是锦上添花，失败不影响证据包
    log(`related failed: ${err instanceof Error ? err.message : String(err)}`, options.verbose)
  }

  const result: PeekResult = {
    ok: true,
    cached: false,
    network_requests: session.requestCount,
    bvid: view.bvid,
    cid: view.cid,
    title: view.title,
    owner: { mid: view.owner.mid, name: view.owner.name },
    duration: view.duration,
    pubdate: view.pubdate,
    stat: view.stat,
    desc_head: view.desc.slice(0, 200),
    has_subtitle: 'unknown',
    frames: bundle.frames,
    related_head: related,
    fetched_at: new Date().toISOString(),
  }

  await writeJson(paths.meta, {
    view,
    snapshot: bundle.snapshot,
    entries: bundle.entries,
    covered_sec: bundle.covered,
    fetched_at: result.fetched_at,
  })
  await writeJson(paths.snapshot, bundle.snapshot)
  await writeJson(paths.peek, result)
  return result
}

/** 取字幕；未登录且拿不到轨时抛 NEED_LOGIN，登录了但确实没字幕时返回 source=none。 */
async function fetchTranscript(
  session: BiliSession,
  loggedIn: boolean,
  bvid: string,
  cid: number,
  verbose: boolean,
): Promise<TranscriptCache> {
  const pv = await fetchPlayerV2(session, bvid, cid)
  log(`subtitle tracks: ${pv.tracks.length}`, verbose)
  if (pv.tracks.length === 0) {
    if (!loggedIn) {
      throw new BiliError('NEED_LOGIN', '匿名拿不到字幕轨，这条视频的字幕要登录才给', {
        hint: '跑 bili login，由主人手动扫码后再 read',
      })
    }
    return { source: 'none', segments: [], fetched_at: new Date().toISOString() }
  }
  const track = pickSubtitleTrack(pv.tracks)
  if (!track) {
    return { source: 'none', segments: [], fetched_at: new Date().toISOString() }
  }
  const segments = await fetchSubtitleBody(session, track.url)
  log(`subtitle: ${track.lanDoc || track.lan}, ${segments.length} segments`, verbose)
  return {
    source: 'subtitle',
    segments,
    track: { lan: track.lan, lan_doc: track.lanDoc },
    fetched_at: new Date().toISOString(),
  }
}

async function cmdRead(
  args: string[],
  options: {
    frames: number
    segment: string | undefined
    page: number
    refresh: boolean
    verbose: boolean
    asr: boolean
    chunk: number
    save?: 'report' | 'transcript' | 'both'
    note?: string
  },
): Promise<ReadResult> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili read BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  log(auth ? `logged in (${Object.keys(auth.cookies).length} cookies)` : 'anonymous', options.verbose)

  const view = await fetchView(session, target)
  const pageNo = options.page
  const pageInfo = view.pages[pageNo - 1]
  if (view.pages.length > 0 && !pageInfo) {
    throw new BiliError('BAD_ARGS', `--page ${pageNo} 超出范围（这条视频有 ${view.pages.length} P）`)
  }
  const cid = pageInfo?.cid ?? view.cid
  const duration = pageInfo?.duration ?? view.duration
  log(`view: ${view.title} (p${pageNo} cid=${cid} duration=${duration})`, options.verbose)

  const paths = cachePaths(view.bvid, cid)
  let transcript: TranscriptCache | null = null
  if (!options.refresh) {
    transcript = await readJson<TranscriptCache>(path.join(paths.dir, 'transcript.json'))
    if (transcript?.source === 'none') transcript = null
  }
  if (!transcript) {
    transcript = await fetchTranscript(session, Boolean(auth), view.bvid, cid, options.verbose)
    await writeJson(path.join(paths.dir, 'transcript.json'), transcript)
  }

  // 没字幕又要求转写：走本地 ASR 兜底
  if (transcript.source === 'none' && options.asr) {
    log('no subtitle, falling back to local ASR', options.verbose)
    const track = await fetchAudioTrack(session, view.bvid, cid)
    const asr = await transcribe(track.url, {
      chunkSec: options.chunk,
      onProgress: options.verbose
        ? (done, total) => log(`  asr ${Math.floor(done)}s / ${Math.floor(total)}s`, true)
        : undefined,
    })
    transcript = {
      source: 'asr',
      segments: asr.segments,
      fetched_at: new Date().toISOString(),
    }
    await writeJson(path.join(paths.dir, 'transcript.json'), transcript)
    log(`asr done: ${asr.segments.length} segments in ${asr.elapsedSec}s`, options.verbose)
  }

  let segments = transcript.segments
  if (options.segment) {
    const { from, to } = parseSegment(options.segment)
    segments = segments.filter((s) => s.to >= from && s.from <= to)
    log(`segment ${from}-${to}: ${segments.length} segments`, options.verbose)
  }

  let frames: PeekFrame[] = []
  let degraded: string | undefined
  if (options.frames > 0) {
    // 先看 peek 缓存里有没有现成的帧（文件都还在才算命中）
    let cached: PeekFrame[] | null = null
    if (!options.refresh) {
      const peek = await readJson<PeekResult>(paths.peek)
      if (
        peek?.frames?.length &&
        peek.frames.length >= options.frames &&
        peek.frames.every((f) => fileExists(f.path))
      ) {
        cached = peek.frames.slice(0, options.frames)
      }
    }
    if (cached) {
      frames = cached
      log('frames: cache hit', options.verbose)
    } else {
      try {
        const bundle = await buildFrames(session, view.bvid, cid, duration, options.frames, options.verbose)
        frames = bundle.frames
      } catch (err) {
        if (err instanceof BiliError && err.code === 'NO_STORYBOARD') {
          degraded = 'NO_STORYBOARD'
          log('no storyboard, degrade to text only', options.verbose)
        } else {
          throw err
        }
      }
    }
  }
  if (transcript.source === 'none') degraded = degraded ?? 'NO_SUBTITLE'
  dumpTimings(session, options.verbose)

  const fetchedAt = new Date().toISOString()
  let saved: ReadResult['saved']
  if (options.save) {
    const meta: ReportMeta = {
      bvid: view.bvid,
      cid,
      title: view.title,
      author: view.owner.name,
      duration,
      url: `https://www.bilibili.com/video/${view.bvid}${pageNo > 1 ? `?p=${pageNo}` : ''}`,
      fetched_at: fetchedAt,
    }
    const targets = await saveOutputs(
      meta,
      segments,
      frames.map((f) => ({ got_sec: f.got_sec, path: f.path })),
      transcript.source,
      options.save,
      options.note ?? '',
    )
    saved = targets
    log(`saved to ${targets.dir}`, options.verbose)
  }

  return {
    ok: true,
    bvid: view.bvid,
    cid,
    title: view.title,
    duration,
    page: pageNo,
    transcript: { source: transcript.source, segments },
    frames,
    ...(degraded ? { degraded } : {}),
    ...(saved ? { saved } : {}),
    fetched_at: fetchedAt,
  }
}

async function cmdSearch(
  args: string[],
  options: { limit: number; order: SearchOrder; verbose: boolean },
): Promise<Record<string, unknown>> {
  const keyword = args.join(' ').trim()
  if (!keyword) {
    throw new BiliError('BAD_ARGS', '缺少搜索关键词', { hint: '例如：bili search "DSH 插件"' })
  }
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  log(`search: ${keyword} (limit=${options.limit}, order=${options.order})`, options.verbose)

  const result = await fetchSearch(session, keyword, {
    limit: options.limit,
    order: options.order,
  })
  log(`found ${result.items.length} / ${result.total}`, options.verbose)
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    keyword,
    order: options.order,
    total: result.total,
    count: result.items.length,
    items: result.items,
    fetched_at: new Date().toISOString(),
  }
}

interface AsrCache {
  source: 'asr'
  segments: SubtitleSegment[]
  audio_sec: number
  elapsed_sec: number
  fetched_at: string
}

async function cmdAsr(
  args: string[],
  options: { chunk: number; segment: string | undefined; refresh: boolean; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili asr BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  const paths = cachePaths(view.bvid, view.cid)
  const asrPath = path.join(paths.dir, 'asr.json')

  let segments: SubtitleSegment[]
  let audioSec = 0
  let elapsedSec = 0
  const cached = options.refresh ? null : await readJson<AsrCache>(asrPath)
  if (cached?.segments?.length) {
    segments = cached.segments
    audioSec = cached.audio_sec
    elapsedSec = cached.elapsed_sec
    log('asr: cache hit', options.verbose)
  } else {
    log(`asr: ${view.title} (cid=${view.cid})`, options.verbose)
    const track = await fetchAudioTrack(session, view.bvid, view.cid)
    const result = await transcribe(track.url, {
      chunkSec: options.chunk,
      onProgress: options.verbose
        ? (done, total) => log(`  asr ${Math.floor(done)}s / ${Math.floor(total)}s`, true)
        : undefined,
    })
    segments = result.segments
    audioSec = result.audioSec
    elapsedSec = result.elapsedSec
    await writeJson(asrPath, {
      source: 'asr',
      segments,
      audio_sec: audioSec,
      elapsed_sec: elapsedSec,
      fetched_at: new Date().toISOString(),
    } satisfies AsrCache)
    log(`asr done: ${segments.length} segments in ${elapsedSec}s`, options.verbose)
  }

  let out = segments
  if (options.segment) {
    const { from, to } = parseSegment(options.segment)
    out = segments.filter((s) => s.to >= from && s.from <= to)
  }

  return {
    ok: true,
    bvid: view.bvid,
    cid: view.cid,
    title: view.title,
    duration: view.duration,
    source: 'asr',
    audio_sec: audioSec,
    elapsed_sec: elapsedSec,
    count: out.length,
    segments: out,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdAudio(
  args: string[],
  options: { out: string | undefined; format: 'wav' | 'mp3'; segment: string | undefined; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili audio BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  const track = await fetchAudioTrack(session, view.bvid, view.cid)
  const outFile = options.out ?? path.join(process.cwd(), `${view.bvid}.${options.format}`)
  const segment = options.segment ? parseSegment(options.segment) : undefined
  const started = Date.now()
  log(`audio: ${view.title} (cid=${view.cid})`, options.verbose)
  const result = await downloadAudio(track.url, { outFile, segment })
  return {
    ok: true,
    bvid: view.bvid,
    cid: view.cid,
    title: view.title,
    duration: view.duration,
    out: result.file,
    format: options.format,
    bytes: result.bytes,
    elapsed_sec: Math.round((Date.now() - started) / 100) / 10,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdVideo(
  args: string[],
  options: { out: string | undefined; segment: string | undefined; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili video BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  const video = await fetchVideoTrack(session, view.bvid, view.cid)

  let audioUrl: string | undefined
  try {
    const audio = await fetchAudioTrack(session, view.bvid, view.cid)
    audioUrl = audio.url
  } catch {
    audioUrl = undefined
  }

  const outFile = options.out ?? path.join(process.cwd(), `${view.bvid}.mp4`)
  const segment = options.segment ? parseSegment(options.segment) : undefined
  const started = Date.now()
  log(`video: ${view.title} (cid=${view.cid}, ${video.width}x${video.height})`, options.verbose)
  const result = await downloadVideo(video.url, { outFile, audioUrl, segment })
  return {
    ok: true,
    bvid: view.bvid,
    cid: view.cid,
    title: view.title,
    duration: view.duration,
    resolution: `${video.width}x${video.height}`,
    out: result.file,
    format: 'mp4',
    bytes: result.bytes,
    elapsed_sec: Math.round((Date.now() - started) / 100) / 10,
    fetched_at: new Date().toISOString(),
  }
}

/** 把 mid / 空间链接 / 昵称统一解析成 mid。 */
async function resolveMid(session: BiliSession, input: string): Promise<number> {
  const text = input.trim()
  if (/^\d+$/.test(text)) return Number(text)
  const urlMatch = text.match(/space\.bilibili\.com\/(\d+)/)
  if (urlMatch?.[1]) return Number(urlMatch[1])
  const users = await searchUsers(session, text, 3)
  const first = users[0]
  if (!first) {
    throw new BiliError('BAD_ARGS', `找不到这个 UP：${text}`, {
      hint: '给数字 mid 或 space.bilibili.com/<mid> 链接；按昵称搜可能重名',
    })
  }
  return first.mid
}

interface TimelineEvent {
  time: string
  ts: number
  kind: 'video' | 'dynamic'
  title: string
  bvid?: string
  url: string
}

async function cmdTimeline(
  args: string[],
  options: { days: number; limit: number; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少 UP 参数', {
      hint: '例如：bili timeline 354813103 --days 30',
    })
  }
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const mid = await resolveMid(session, raw)

  const works = await fetchUserWorks(session, mid, { page: 1, pageSize: 50, order: 'pubdate' })
  let feedItems: Awaited<ReturnType<typeof fetchDynamicFeed>>['items'] = []
  try {
    feedItems = (await fetchDynamicFeed(session, mid, { limit: 40 })).items
  } catch (err) {
    log(`feed failed: ${err instanceof Error ? err.message : String(err)}`, options.verbose)
  }

  const since = options.days > 0 ? Date.now() - options.days * 86_400_000 : 0
  const events: TimelineEvent[] = []

  for (const w of works.items) {
    const ts = w.created * 1000
    if (ts < since) continue
    events.push({
      time: new Date(ts).toISOString(),
      ts,
      kind: 'video',
      title: w.title,
      bvid: w.bvid,
      url: `https://www.bilibili.com/video/${w.bvid}`,
    })
  }

  // 动态里的「视频动态」和投稿列表重复，跳过；图文/转发才补时间线
  for (const d of feedItems) {
    if (d.kind === 'video') continue
    const ts = Date.parse(d.pubTime)
    if (!Number.isFinite(ts) || ts < since) continue
    const firstLine = d.text.split('\n').find((line) => line.trim()) ?? d.kind
    events.push({
      time: d.pubTime,
      ts,
      kind: 'dynamic',
      title: firstLine.slice(0, 80),
      ...(d.bvid ? { bvid: d.bvid } : {}),
      url: d.url,
    })
  }

  events.sort((a, b) => b.ts - a.ts)
  log(`timeline: ${events.length} events`, options.verbose)

  return {
    ok: true,
    mid,
    days: options.days,
    count: Math.min(events.length, options.limit),
    events: events.slice(0, options.limit),
    fetched_at: new Date().toISOString(),
  }
}

async function cmdChain(
  args: string[],
  options: { limit: number; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili chain BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  const mid = view.owner.mid

  const works = await fetchUserWorks(session, mid, { page: 1, pageSize: 50, order: 'pubdate' })
  const index = works.items.findIndex((w) => w.bvid === view.bvid)
  // works 是「新 → 旧」：index 之后是更早的，之前是更新的
  const older = index >= 0 ? works.items.slice(index + 1, index + 3) : []
  const newer = index > 0 ? works.items.slice(Math.max(0, index - 2), index).reverse() : []

  // 所属合集/系列
  const collections: Record<string, unknown>[] = []
  try {
    const seasons = await fetchSeasons(session, mid)
    for (const season of seasons.slice(0, 10)) {
      const archives = await fetchSeasonArchives(session, mid, season.id)
      const pos = archives.findIndex((a) => a.bvid === view.bvid)
      if (pos < 0) continue
      collections.push({
        id: season.id,
        kind: season.kind,
        title: season.title,
        index: pos + 1,
        total: archives.length,
        around: archives.slice(Math.max(0, pos - 1), pos + 2),
      })
    }
  } catch (err) {
    log(`seasons failed: ${err instanceof Error ? err.message : String(err)}`, options.verbose)
  }

  // 简介里提到的其他视频
  const mentioned = [...new Set((view.desc.match(/BV[0-9A-Za-z]{10}/g) ?? []))].filter(
    (b) => b !== view.bvid,
  )

  let related: RelatedItem[] = []
  try {
    related = await fetchRelated(session, view.bvid, options.limit)
  } catch {
    // 相关推荐失败不影响主线
  }

  return {
    ok: true,
    video: {
      bvid: view.bvid,
      title: view.title,
      owner: { mid, name: view.owner.name },
      duration: view.duration,
      pubdate: view.pubdate,
    },
    position: index >= 0 ? { index: index + 1, total: works.total } : null,
    older,
    newer,
    collections,
    mentioned_bvs: mentioned,
    related,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdUp(
  args: string[],
  options: { verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少 UP 参数', { hint: '例如：bili up 354813103' })
  }
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const mid = await resolveMid(session, raw)
  log(`up: mid=${mid}`, options.verbose)

  const info = await fetchUserInfo(session, mid)
  const stat = await fetchUserStat(session, mid)
  const works = await fetchUserWorks(session, mid, { page: 1, pageSize: 5 })
  const seasons = await fetchSeasons(session, mid)
  let recent: unknown[] = []
  try {
    const feed = await fetchDynamicFeed(session, mid, { limit: 3 })
    recent = feed.items
  } catch (err) {
    log(`feed failed: ${err instanceof Error ? err.message : String(err)}`, options.verbose)
  }
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    user: info,
    stat,
    works_total: works.total,
    works_recent: works.items,
    seasons,
    recent_dynamics: recent,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdWorks(
  args: string[],
  options: { limit: number; page: number; order: SearchOrder; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少 UP 参数', { hint: '例如：bili works 354813103 --limit 20' })
  }
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const mid = await resolveMid(session, raw)
  const order = options.order === 'click' ? 'click' : 'pubdate'
  const { total, items } = await fetchUserWorks(session, mid, {
    page: options.page,
    pageSize: options.limit,
    order,
  })
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    mid,
    order,
    page: options.page,
    total,
    count: items.length,
    items,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdFeed(
  args: string[],
  options: { limit: number; since?: string; type?: string; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少 UP 参数', { hint: '例如：bili feed 354813103 --limit 20' })
  }
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const mid = await resolveMid(session, raw)
  const type = options.type as DynamicKind | undefined
  const { items, offset } = await fetchDynamicFeed(session, mid, {
    limit: options.limit,
    ...(type ? { type } : {}),
  })
  const filtered = options.since
    ? items.filter((i) => i.pubTime.slice(0, 10) >= String(options.since))
    : items
  if (!auth && filtered.length === 0) {
    // 匿名拿动态流会静默返回空，不能当成「这个人没发过动态」
    throw new BiliError('NEED_LOGIN', '匿名看不到动态流，需要登录', {
      hint: '跑 bili login 后再试',
    })
  }
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    mid,
    count: filtered.length,
    offset,
    items: filtered,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdOpus(
  args: string[],
  options: { verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少动态 id 或链接', {
      hint: '例如：bili opus 1264642814545756179 或 bili opus https://www.bilibili.com/opus/...',
    })
  }
  const idMatch = raw.match(/(\d{10,})/)
  if (!idMatch?.[1]) {
    throw new BiliError('BAD_ARGS', '认不出动态 id', { hint: '动态链接里那串长数字就是 id' })
  }
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const detail = await fetchOpusDetail(session, idMatch[1])
  dumpTimings(session, options.verbose)

  return { ok: true, ...detail, fetched_at: new Date().toISOString() }
}

async function cmdComments(
  args: string[],
  options: { limit: number; sort: CommentMode; verbose: boolean; withReplies: number },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili comments BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  log(`comments: ${view.bvid} aid=${view.aid} sort=${options.sort}`, options.verbose)

  const page = await fetchComments(session, view.aid, {
    mode: options.sort,
    limit: options.limit,
    upMid: view.owner.mid,
  })

  // 按需展开楼中楼：只展开前 5 条有回复的主楼，避免请求爆炸
  if (options.withReplies > 0) {
    const targets = page.items.filter((i) => i.rcount > 0).slice(0, 5)
    for (const item of targets) {
      try {
        const thread = await fetchReplies(session, view.aid, item.rpid, {
          limit: options.withReplies,
          upMid: view.owner.mid,
        })
        item.replies = thread.items.map((r) => ({
          uname: r.uname,
          message: r.message,
          like: r.like,
        }))
        log(`  thread ${item.rpid}: ${thread.items.length}/${thread.total}`, options.verbose)
      } catch (err) {
        log(`  thread ${item.rpid} failed: ${err instanceof Error ? err.message : String(err)}`, options.verbose)
      }
    }
  }
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    bvid: view.bvid,
    aid: view.aid,
    title: view.title,
    sort: options.sort,
    total: page.total,
    count: page.items.length,
    items: page.items,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdReplies(
  args: string[],
  options: { root: string | undefined; limit: number; page: number; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', {
      hint: '例如：bili replies BV1d8pU6xEZX --root 1234567890',
    })
  }
  if (!options.root || !/^\d+$/.test(options.root)) {
    throw new BiliError('BAD_ARGS', '--root 需要主楼评论的数字 rpid', {
      hint: '先用 bili comments 拿到 items[].rpid',
    })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  const thread = await fetchReplies(session, view.aid, Number(options.root), {
    limit: options.limit,
    page: options.page,
    upMid: view.owner.mid,
  })
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    bvid: view.bvid,
    aid: view.aid,
    root: Number(options.root),
    page: options.page,
    total: thread.total,
    count: thread.items.length,
    items: thread.items,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdDanmaku(
  args: string[],
  options: { sample: number; bucket: number; verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili danmaku BV1d8pU6xEZX' })
  }
  const target = parseTarget(raw)
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  log(`danmaku: ${view.bvid} cid=${view.cid}`, options.verbose)

  const data = await fetchDanmaku(session, view.cid)
  const summary = summarizeDanmaku(data, {
    bucketSec: options.bucket,
    sampleN: options.sample,
    topN: 10,
  })
  log(`danmaku total=${data.total} buckets=${summary.buckets.length}`, options.verbose)
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    bvid: view.bvid,
    cid: view.cid,
    title: view.title,
    duration: view.duration,
    total: data.total,
    buckets: summary.buckets,
    top: summary.top,
    samples: summary.samples,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdSummary(
  args: string[],
  options: { verbose: boolean },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili summary BV1d8pU6xEZX' })
  }
  const auth = await loadAuth()
  if (!auth) {
    throw new BiliError('NEED_LOGIN', '官方 AI 总结需要登录', {
      hint: '跑 bili login，由主人手动扫码后再试',
    })
  }
  const target = parseTarget(raw)
  const session = new BiliSession(auth.cookies)
  await session.ensureAnonymous()
  const view = await fetchView(session, target)
  const conclusion = await fetchConclusion(session, view.bvid, view.cid, view.owner.mid)
  log(`summary: ${conclusion.outline.length} outline parts`, options.verbose)
  dumpTimings(session, options.verbose)

  return {
    ok: true,
    bvid: view.bvid,
    cid: view.cid,
    title: view.title,
    summary: conclusion.summary,
    outline: conclusion.outline,
    result_type: conclusion.resultType,
    fetched_at: new Date().toISOString(),
  }
}

async function cmdPlay(
  args: string[],
  options: {
    mode: PlayMode
    speed: number
    next: boolean
    count: number
    page: number
    verbose: boolean
  },
): Promise<Record<string, unknown>> {
  const raw = args[0]
  if (!raw) {
    throw new BiliError('BAD_ARGS', '缺少视频参数', { hint: '例如：bili play BV1d8pU6xEZX' })
  }
  const auth = await loadAuth()
  const session = new BiliSession(auth?.cookies)
  await session.ensureAnonymous()

  const context = await openBrowser(options.mode)
  const page = await context.newPage()
  const items: PlayResult[] = []
  let current = parseTarget(raw)
  let nextBvid: string | undefined

  try {
    const max = options.next ? Math.max(1, options.count) : 1
    for (let i = 0; i < max; i += 1) {
      const view = await fetchView(session, current)
      log(
        `play[${i + 1}/${max}] ${options.mode} ${view.bvid} ${view.title} (${view.duration}s, speed=${options.speed})`,
        options.verbose,
      )
      const result = await playVideo(page, view, {
        speed: options.speed,
        page: options.page,
        onProgress: options.verbose
          ? (cur, dur) => log(`  ${Math.floor(cur)}s / ${Math.round(dur)}s`, true)
          : undefined,
        onState: options.verbose
          ? (s) =>
              log(
                `  state t=${s.currentTime.toFixed(1)} paused=${s.paused} ended=${s.ended} ready=${s.readyState}`,
                true,
              )
          : undefined,
      })
      items.push(result)
      log(
        `done: watched=${result.watched_sec}s ended=${result.ended} stalled=${result.stalled} elapsed=${result.elapsed_sec}s`,
        options.verbose,
      )
      if (!result.ended) break
      if (!options.next || i === max - 1) break
      const related = await fetchRelated(session, view.bvid, 1)
      const candidate = related[0]
      if (!candidate) break
      nextBvid = candidate.bvid
      current = { kind: 'bvid', bvid: candidate.bvid }
    }
  } finally {
    await page.close().catch(() => undefined)
    await context.close().catch(() => undefined)
  }

  return {
    ok: true,
    mode: options.mode,
    speed: options.speed,
    count: items.length,
    items,
    ...(nextBvid ? { next_bvid: nextBvid } : {}),
    fetched_at: new Date().toISOString(),
  }
}

async function cmdLogin(options: {
  force: boolean
  timeoutSec: number
  verbose: boolean
}): Promise<Record<string, unknown>> {
  const auth = await login({
    force: options.force,
    timeoutMs: options.timeoutSec * 1000,
    verbose: options.verbose,
  })
  const nav = await fetchNav(auth.cookies)
  return {
    ok: true,
    mid: nav?.mid ?? 0,
    uname: nav?.uname ?? '',
    cookie_count: Object.keys(auth.cookies).length,
    saved_at: auth.saved_at,
    path: AUTH_FILE,
  }
}

function parseCli() {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        frames: { type: 'string', default: '3' },
        segment: { type: 'string' },
        page: { type: 'string', default: '1' },
        timeout: { type: 'string', default: '600' },
        limit: { type: 'string', default: '10' },
        order: { type: 'string', default: 'relevance' },
        mode: { type: 'string', default: 'headless' },
        speed: { type: 'string', default: '1' },
        count: { type: 'string', default: '1' },
        next: { type: 'boolean', default: false },
        save: { type: 'string' },
        note: { type: 'string' },
        sort: { type: 'string', default: 'hot' },
        sample: { type: 'string', default: '30' },
        bucket: { type: 'string', default: '30' },
        asr: { type: 'boolean', default: false },
        chunk: { type: 'string', default: '30' },
        out: { type: 'string' },
        format: { type: 'string', default: 'wav' },
        root: { type: 'string' },
        'with-replies': { type: 'string', default: '0' },
        since: { type: 'string' },
        type: { type: 'string' },
        days: { type: 'string', default: '30' },
        refresh: { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        pretty: { type: 'boolean', default: false },
        verbose: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    })
  } catch (err) {
    throw new BiliError('BAD_ARGS', err instanceof Error ? err.message : String(err), {
      hint: '用 bili --help 看用法',
    })
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseCli()
  if (values.help) {
    process.stdout.write(usage())
    return
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`)
    return
  }

  const command = positionals[0]
  const rest = positionals.slice(1)
  if (!command) {
    throw new BiliError('BAD_ARGS', '缺少子命令', { hint: '用 bili --help 看用法' })
  }

  const framesRaw = Number(values.frames)
  if (!Number.isInteger(framesRaw) || framesRaw < 0 || framesRaw > 6) {
    throw new BiliError('BAD_ARGS', `--frames 需要 0–6 的整数，收到 ${String(values.frames)}`)
  }
  const frames = command === 'read' ? framesRaw : Math.max(1, framesRaw)
  const page = Number(values.page)
  if (!Number.isInteger(page) || page < 1) {
    throw new BiliError('BAD_ARGS', `--page 需要正整数，收到 ${String(values.page)}`)
  }
  const timeoutSec = Number(values.timeout)
  if (!Number.isInteger(timeoutSec) || timeoutSec < 10) {
    throw new BiliError('BAD_ARGS', `--timeout 需要 ≥10 的秒数，收到 ${String(values.timeout)}`)
  }
  const limit = Number(values.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new BiliError('BAD_ARGS', `--limit 需要 1–50 的整数，收到 ${String(values.limit)}`)
  }
  const order = values.order
  if (order !== 'relevance' && order !== 'pubdate' && order !== 'click') {
    throw new BiliError('BAD_ARGS', `--order 只能是 relevance / pubdate / click，收到 ${order}`)
  }
  const mode = values.mode
  if (mode !== 'visible' && mode !== 'headless') {
    throw new BiliError('BAD_ARGS', `--mode 只能是 visible / headless，收到 ${mode}`)
  }
  const speed = Number(values.speed)
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
    throw new BiliError('BAD_ARGS', `--speed 需要 0.5–2，收到 ${String(values.speed)}`)
  }
  const count = Number(values.count)
  if (!Number.isInteger(count) || count < 1 || count > 5) {
    throw new BiliError('BAD_ARGS', `--count 需要 1–5 的整数，收到 ${String(values.count)}`)
  }
  const saveRaw = values.save
  if (saveRaw !== undefined && saveRaw !== 'report' && saveRaw !== 'transcript' && saveRaw !== 'both') {
    throw new BiliError('BAD_ARGS', `--save 只能是 report / transcript / both，收到 ${saveRaw}`)
  }
  const sort = values.sort
  if (sort !== 'hot' && sort !== 'new') {
    throw new BiliError('BAD_ARGS', `--sort 只能是 hot / new，收到 ${sort}`)
  }
  const sample = Number(values.sample)
  if (!Number.isInteger(sample) || sample < 5 || sample > 100) {
    throw new BiliError('BAD_ARGS', `--sample 需要 5–100 的整数，收到 ${String(values.sample)}`)
  }
  const bucket = Number(values.bucket)
  if (!Number.isInteger(bucket) || bucket < 5 || bucket > 300) {
    throw new BiliError('BAD_ARGS', `--bucket 需要 5–300 的秒数，收到 ${String(values.bucket)}`)
  }
  const chunk = Number(values.chunk)
  if (!Number.isInteger(chunk) || chunk < 5 || chunk > 120) {
    throw new BiliError('BAD_ARGS', `--chunk 需要 5–120 的秒数，收到 ${String(values.chunk)}`)
  }
  const format = values.format
  if (format !== 'wav' && format !== 'mp3') {
    throw new BiliError('BAD_ARGS', `--format 只能是 wav / mp3，收到 ${format}`)
  }
  const withReplies = Number(values['with-replies'])
  if (!Number.isInteger(withReplies) || withReplies < 0 || withReplies > 20) {
    throw new BiliError('BAD_ARGS', `--with-replies 需要 0–20 的整数，收到 ${String(values['with-replies'])}`)
  }
  const dynamicTypes = ['video', 'image', 'forward', 'article', 'other']
  if (values.type !== undefined && !dynamicTypes.includes(values.type)) {
    throw new BiliError('BAD_ARGS', `--type 只能是 ${dynamicTypes.join(' / ')}，收到 ${values.type}`)
  }
  if (values.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(values.since)) {
    throw new BiliError('BAD_ARGS', `--since 要写成 YYYY-MM-DD，收到 ${values.since}`)
  }
  const days = Number(values.days)
  if (!Number.isInteger(days) || days < 0 || days > 3650) {
    throw new BiliError('BAD_ARGS', `--days 需要 0–3650 的整数（0 = 不限），收到 ${String(values.days)}`)
  }

  const options = {
    frames,
    segment: values.segment,
    page,
    timeoutSec,
    limit,
    order: order as SearchOrder,
    mode: mode as PlayMode,
    speed,
    count,
    next: values.next ?? false,
    save: saveRaw as 'report' | 'transcript' | 'both' | undefined,
    note: values.note,
    sort: sort as CommentMode,
    sample,
    bucket,
    asr: values.asr ?? false,
    chunk,
    out: values.out,
    format: format as 'wav' | 'mp3',
    root: values.root,
    withReplies,
    since: values.since,
    type: values.type,
    days,
    refresh: values.refresh ?? false,
    force: values.force ?? false,
    pretty: values.pretty ?? false,
    verbose: values.verbose ?? false,
  }

  switch (command) {
    case 'search': {
      const result = await cmdSearch(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'peek': {
      const result = await cmdPeek(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'read': {
      const result = await cmdRead(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'summary': {
      const result = await cmdSummary(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'comments': {
      const result = await cmdComments(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'replies': {
      const result = await cmdReplies(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'danmaku': {
      const result = await cmdDanmaku(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'asr': {
      const result = await cmdAsr(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'audio': {
      const result = await cmdAudio(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'video': {
      const result = await cmdVideo(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'up': {
      const result = await cmdUp(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'works': {
      const result = await cmdWorks(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'feed': {
      const result = await cmdFeed(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'opus': {
      const result = await cmdOpus(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'timeline': {
      const result = await cmdTimeline(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'chain': {
      const result = await cmdChain(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'play': {
      const result = await cmdPlay(rest, options)
      emit(result, options.pretty)
      return
    }
    case 'login': {
      const result = await cmdLogin(options)
      emit(result, options.pretty)
      return
    }
    default:
      throw new BiliError('BAD_ARGS', `不认识的子命令：${command}`, { hint: '用 bili --help 看用法' })
  }
}

try {
  await main()
} catch (err) {
  const e = asBiliError(err)
  const pretty = process.argv.includes('--pretty')
  emit({ ok: false, error: e.toJSON() }, pretty)
  process.exitCode = e.exitCode
}

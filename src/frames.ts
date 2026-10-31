import { createCanvas, loadImage } from '@napi-rs/canvas'
import type { Image } from '@napi-rs/canvas'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { BiliSession } from './session.ts'
import type { VideoshotData } from './api.ts'
import { ensureDir } from './cache.ts'
import { BiliError } from './errors.ts'

export interface SnapshotEntry {
  /** 这一块画面对应的秒数。 */
  sec: number
  /** 在整组故事板里的块序号。 */
  tile: number
}

/** 把 videoshot 的 index 归一成 [{sec, tile}]；时间单位可能是秒也可能是毫秒。 */
export function normalizeEntries(rawIndex: unknown[], duration: number): SnapshotEntry[] {
  const raws: [number, number][] = []
  for (let i = 0; i < rawIndex.length; i += 1) {
    const item = rawIndex[i]
    let ts = Number.NaN
    if (typeof item === 'number') ts = item
    else if (item && typeof item === 'object' && 'timestamp' in item) {
      ts = Number((item as { timestamp?: unknown }).timestamp)
    }
    if (!Number.isFinite(ts)) continue
    raws.push([ts, i])
  }
  if (raws.length === 0) return []

  const biggest = Math.max(...raws.map(([v]) => v))
  // 只有明显超过视频时长 1.5 倍才当毫秒：别用绝对值阈值，6 小时的秒数会被误判。
  const looksMs = duration > 0 && biggest > duration * 1.5
  const scale = looksMs ? 1000 : 1
  return raws.map(([v, tile]) => ({ sec: v / scale, tile }))
}

/** index 为空时的兜底：pvdata 是大端 uint16 的秒数数组，与 index 逐项相同。 */
export function entriesFromPvdata(buffer: Buffer): SnapshotEntry[] {
  if (buffer.length === 0 || buffer.length % 2 !== 0) return []
  const count = buffer.length / 2
  if (count > 20_000) return []
  const out: SnapshotEntry[] = []
  for (let i = 0; i < count; i += 1) {
    out.push({ sec: buffer.readUInt16BE(i * 2), tile: i })
  }
  return out
}

export interface PickOptions {
  count?: number
  at?: number[]
  /** 故事板实际覆盖到的秒数（通常略短于标称时长）。 */
  coveredSec: number
}

export interface Target {
  atSec: number
  gotSec: number
  tile: number
}

export function pickTargets(entries: SnapshotEntry[], options: PickOptions): Target[] {
  if (entries.length === 0) return []
  const covered = Math.max(0, options.coveredSec)
  const upper = Math.max(0, covered - 0.1)
  const times = options.at?.length
    ? options.at.slice(0, 6).map((t) => Math.min(Math.max(0, t), upper))
    : Array.from({ length: Math.min(Math.max(1, options.count ?? 3), 6) }, (_, i) => {
        const n = Math.min(Math.max(1, options.count ?? 3), 6)
        return (covered * (i + 1)) / (n + 1)
      })

  return times.map((at) => {
    let best = entries[0]!
    let bestDiff = Number.POSITIVE_INFINITY
    for (const entry of entries) {
      const diff = Math.abs(entry.sec - at)
      if (diff < bestDiff) {
        bestDiff = diff
        best = entry
      }
    }
    return { atSec: round1(at), gotSec: round1(best.sec), tile: best.tile }
  })
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

export interface FrameResult {
  index: number
  at_sec: number
  got_sec: number
  path: string
  bytes: number
  width: number
  height: number
}

interface SheetImage {
  image: Image
  width: number
  height: number
}

async function loadSheet(session: BiliSession, url: string): Promise<SheetImage> {
  const res = await session.raw(url, { referer: 'https://www.bilibili.com/' })
  // 一张拼图只解码一次：3 帧通常来自同一张，重复 loadImage 很贵。
  const image = await loadImage(res.buffer)
  return { image, width: image.width, height: image.height }
}

function tileCapacity(snapshot: VideoshotData, sheet: SheetImage): number {
  const cols = snapshot.cols || Math.max(1, Math.floor(sheet.width / snapshot.tileWidth))
  const rows = snapshot.rows || Math.max(1, Math.floor(sheet.height / snapshot.tileHeight))
  return Math.max(1, cols * rows)
}

async function cropTile(sheet: SheetImage, pos: number, width: number, height: number): Promise<Buffer> {
  const cols = Math.max(1, Math.floor(sheet.width / width))
  if (pos >= cols * Math.max(1, Math.floor(sheet.height / height))) {
    throw new BiliError('NO_STORYBOARD', `第 ${pos} 块超出了拼图范围`)
  }
  const col = pos % cols
  const row = Math.floor(pos / cols)
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(sheet.image, col * width, row * height, width, height, 0, 0, width, height)
  return canvas.encode('jpeg', 85)
}

/** 下载拼图、裁出目标帧并写入 framesDir。 */
export async function writeFrames(
  session: BiliSession,
  snapshot: VideoshotData,
  targets: Target[],
  framesDir: string,
): Promise<FrameResult[]> {
  if (snapshot.images.length === 0) {
    throw new BiliError('NO_STORYBOARD', '故事板没有图片', {
      hint: '这条视频可能没有故事板；可以只读字幕',
    })
  }
  await ensureDir(framesDir)

  const sheets = new Map<number, SheetImage>()
  const getSheet = async (no: number): Promise<SheetImage> => {
    const cached = sheets.get(no)
    if (cached) return cached
    const url = snapshot.images[no]
    if (!url) throw new BiliError('NO_STORYBOARD', `拼图 ${no} 不存在（共 ${snapshot.images.length} 张）`)
    const sheet = await loadSheet(session, url)
    sheets.set(no, sheet)
    return sheet
  }

  const first = await getSheet(0)
  const cap = tileCapacity(snapshot, first)

  const results: FrameResult[] = []
  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i]!
    const sheetNo = Math.floor(target.tile / cap)
    const pos = target.tile % cap
    const sheet = await getSheet(sheetNo)
    const jpeg = await cropTile(sheet, pos, snapshot.tileWidth, snapshot.tileHeight)
    const name = `${String(i + 1).padStart(4, '0')}_${target.gotSec.toFixed(1)}s.jpg`
    const file = path.join(framesDir, name)
    await writeFile(file, jpeg)
    results.push({
      index: i,
      at_sec: target.atSec,
      got_sec: target.gotSec,
      path: file,
      bytes: jpeg.length,
      width: snapshot.tileWidth,
      height: snapshot.tileHeight,
    })
  }
  return results
}

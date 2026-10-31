import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { OUT_ROOT } from './cache.ts'
import type { SubtitleSegment } from './api.ts'
import type { PlayResult } from './player.ts'

export interface ReportFrame {
  got_sec: number
  path: string
}

export interface ReportMeta {
  bvid: string
  cid: number
  title: string
  author: string
  duration: number
  url: string
  fetched_at: string
}

/** 秒 → mm:ss（超过一小时用 h:mm:ss）。 */
export function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number): string => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export interface TranscriptBucket {
  start: number
  end: number
  text: string
}

/** 把字幕按固定窗口归并成「每 60 秒一句话」，给报告的时间轴用。 */
export function bucketSegments(segments: SubtitleSegment[], windowSec = 60): TranscriptBucket[] {
  const buckets: TranscriptBucket[] = []
  for (const seg of segments) {
    const index = Math.floor(seg.from / windowSec)
    const existing = buckets.find((b) => Math.floor(b.start / windowSec) === index)
    if (!existing) {
      buckets.push({ start: seg.from, end: seg.to, text: seg.text })
    } else {
      if (existing.text.length < 90) existing.text += ` ${seg.text}`
      existing.end = seg.to
    }
  }
  return buckets.map((b) => ({
    ...b,
    text: b.text.length > 120 ? `${b.text.slice(0, 120)}…` : b.text,
  }))
}

function renderHeader(meta: ReportMeta): string {
  return [
    `# ${meta.title}`,
    '',
    `> bvid：${meta.bvid} ｜ UP：${meta.author} ｜ 时长：${formatTime(meta.duration)} ｜ 抓取：${meta.fetched_at}`,
    `> 链接：${meta.url}`,
  ].join('\n')
}

export function renderReport(
  meta: ReportMeta,
  segments: SubtitleSegment[],
  frames: ReportFrame[],
  note: string,
): string {
  const buckets = bucketSegments(segments, 60)
  const lines: string[] = [renderHeader(meta), '', '## 结论', '', note.trim() || '（未提供结论）', '']

  if (buckets.length > 0) {
    lines.push('## 时间轴', '')
    for (const b of buckets) {
      lines.push(`- \`${formatTime(b.start)}–${formatTime(b.end)}\` ${b.text}`)
    }
    lines.push('')
  }

  if (frames.length > 0) {
    lines.push('## 画面', '')
    for (const f of frames) {
      lines.push(`![${formatTime(f.got_sec)}](frames/${path.basename(f.path)})`)
      lines.push('')
    }
  }

  lines.push('## 说明', '', '时间轴由字幕按 60 秒归并而来，原文见同目录的 `transcript.md`。', '')
  return lines.join('\n')
}

export function renderTranscript(meta: ReportMeta, segments: SubtitleSegment[], source: string): string {
  const lines: string[] = [
    renderHeader(meta),
    '',
    `> 字幕来源：${source} ｜ 共 ${segments.length} 段`,
    '',
    '## 逐字稿',
    '',
  ]
  for (const seg of segments) {
    lines.push(`- \`${formatTime(seg.from)}–${formatTime(seg.to)}\` ${seg.text}`)
  }
  lines.push('')
  return lines.join('\n')
}

export interface SaveTargets {
  dir: string
  report?: string
  transcript?: string
}

/** 把帧复制到 out/<bvid>/frames/，报告里用相对路径引用。 */
async function copyFrames(bvid: string, frames: ReportFrame[]): Promise<ReportFrame[]> {
  const dir = path.join(OUT_ROOT, bvid, 'frames')
  await mkdir(dir, { recursive: true })
  const copied: ReportFrame[] = []
  for (const frame of frames) {
    const dest = path.join(dir, path.basename(frame.path))
    await copyFile(frame.path, dest)
    copied.push({ got_sec: frame.got_sec, path: dest })
  }
  return copied
}

export async function saveOutputs(
  meta: ReportMeta,
  segments: SubtitleSegment[],
  frames: ReportFrame[],
  source: string,
  what: 'report' | 'transcript' | 'both',
  note: string,
): Promise<SaveTargets> {
  const dir = path.join(OUT_ROOT, meta.bvid)
  await mkdir(dir, { recursive: true })
  const targets: SaveTargets = { dir }

  if (what === 'report' || what === 'both') {
    const localFrames = frames.length > 0 ? await copyFrames(meta.bvid, frames) : []
    const file = path.join(dir, 'report.md')
    await writeFile(file, renderReport(meta, segments, localFrames, note), 'utf8')
    targets.report = file
  }

  if (what === 'transcript' || what === 'both') {
    const file = path.join(dir, 'transcript.md')
    await writeFile(file, renderTranscript(meta, segments, source), 'utf8')
    targets.transcript = file
  }

  return targets
}

/** 播放记录（P4 的 play 也可能想存一份，目前只在 read 里用）。 */
export function renderPlayLog(results: PlayResult[]): string {
  return results
    .map(
      (r) =>
        `- ${r.bvid} ${r.title} ｜ 看 ${r.watched_sec}s / ${r.duration}s ｜ ${r.ended ? '播完' : r.stalled ? '卡住' : '中断'}`,
    )
    .join('\n')
}

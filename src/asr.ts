import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, rm, stat, unlink } from 'node:fs/promises'
import { promisify } from 'node:util'
import path from 'node:path'
import { PROJECT_ROOT } from './cache.ts'
import { BiliError } from './errors.ts'
import { USER_AGENT } from './session.ts'

const require = createRequire(import.meta.url)

/** ffmpeg 是可选依赖：懒加载，没装时给明确提示而不是启动就崩。 */
function ffmpegBinary(): string {
  try {
    const bin = require('ffmpeg-static') as string | null
    if (bin) return bin
  } catch {
    // ffmpeg-static 没装（插件安装版通常只有 dependencies）→ 回退到 PATH
  }
  return process.env.FFMPEG_PATH || 'ffmpeg'
}

export const MODEL_DIR = path.join(PROJECT_ROOT, 'cache', 'models', 'sherpa-onnx-paraformer-zh-2023-09-14')
const SAMPLE_RATE = 16_000
const DEFAULT_CHUNK_SEC = 30

export interface AsrSegment {
  from: number
  to: number
  text: string
}

export interface AsrResult {
  segments: AsrSegment[]
  /** 实际送入识别的音频秒数。 */
  audioSec: number
  /** 处理耗时（秒）。 */
  elapsedSec: number
}

interface SherpaResult {
  text?: string
  timestamps?: number[]
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch {
    return false
  }
}

/** 模型文件可能是 model.onnx（float32）或 model.int8.onnx（量化版）。 */
async function modelFile(): Promise<string | null> {
  for (const name of ['model.onnx', 'model.int8.onnx']) {
    const file = path.join(MODEL_DIR, name)
    if (await exists(file)) return file
  }
  return null
}

export async function isModelReady(): Promise<boolean> {
  const model = await modelFile()
  const tokens = await exists(path.join(MODEL_DIR, 'tokens.txt'))
  return Boolean(model) && tokens
}

/** 用 ffmpeg 把远程音频转成 16k 单声道 f32le，返回原始采样。 */
async function fetchAudioSamples(url: string, outFile: string): Promise<Float32Array> {
  const args = [
    '-y',
    '-loglevel',
    'error',
    '-headers',
    `Referer: https://www.bilibili.com/\r\nUser-Agent: ${USER_AGENT}\r\n`,
    '-i',
    url,
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(SAMPLE_RATE),
    '-f',
    'f32le',
    outFile,
  ]
  try {
    await promisify(execFile)(ffmpegBinary(), args, { maxBuffer: 8 * 1024 * 1024, timeout: 10 * 60_000 })
  } catch (err) {
    throw new BiliError('NETWORK', 'ffmpeg 拉音频失败', {
      hint: '音频地址可能过期（playurl 有有效期），重新跑一次；也可能是网络问题',
      details: { cause: err instanceof Error ? err.message.slice(0, 300) : String(err) },
    })
  }
  const buf = await readFile(outFile)
  // 复制一次，保证字节对齐
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

export interface AudioDownloadOptions {
  /** 输出文件（.wav / .mp3）。 */
  outFile: string
  /** 只取某一段（秒）。 */
  segment?: { from: number; to: number }
}

/** 用 ffmpeg 把远程音频保存成本地文件（wav / mp3）。 */
export async function downloadAudio(
  url: string,
  options: AudioDownloadOptions,
): Promise<{ file: string; bytes: number }> {
  const args = [
    '-y',
    '-loglevel',
    'error',
    '-headers',
    `Referer: https://www.bilibili.com/\r\nUser-Agent: ${USER_AGENT}\r\n`,
  ]
  if (options.segment) {
    args.push('-ss', String(options.segment.from), '-t', String(options.segment.to - options.segment.from))
  }
  args.push('-i', url, '-vn')
  if (options.outFile.toLowerCase().endsWith('.mp3')) {
    args.push('-ac', '2', '-ar', '44100', '-b:a', '192k')
  } else {
    args.push('-ac', '1', '-ar', '44100')
  }
  args.push(options.outFile)

  try {
    await promisify(execFile)(ffmpegBinary(), args, { maxBuffer: 8 * 1024 * 1024, timeout: 10 * 60_000 })
  } catch (err) {
    throw new BiliError('NETWORK', 'ffmpeg 拉音频失败', {
      hint: '音频地址可能过期（playurl 有有效期），重新跑一次；也可能是网络问题',
      details: { cause: err instanceof Error ? err.message.slice(0, 300) : String(err) },
    })
  }

  const info = await stat(options.outFile)
  return { file: options.outFile, bytes: info.size }
}

export interface VideoDownloadOptions {
  outFile: string
  audioUrl?: string
  segment?: { from: number; to: number }
}

/** 下载 DASH 视频轨（有音频轨就一起合并），输出 mp4。 */
export async function downloadVideo(
  videoUrl: string,
  options: VideoDownloadOptions,
): Promise<{ file: string; bytes: number }> {
  const cacheRoot = path.join(PROJECT_ROOT, 'cache')
  await mkdir(cacheRoot, { recursive: true })
  const dir = await mkdtemp(path.join(cacheRoot, 'video-'))
  const videoFile = path.join(dir, 'video.mp4')
  const audioFile = path.join(dir, 'audio.m4a')
  try {
    await ffmpegPull(videoUrl, videoFile, options.segment)
    const args = ['-y', '-loglevel', 'error', '-i', videoFile]
    if (options.audioUrl) {
      await ffmpegPull(options.audioUrl, audioFile, options.segment)
      args.push('-i', audioFile)
    }
    args.push('-c', 'copy', options.outFile)
    try {
      await promisify(execFile)(ffmpegBinary(), args, {
        maxBuffer: 8 * 1024 * 1024,
        timeout: 10 * 60_000,
      })
    } catch (err) {
      throw new BiliError('NETWORK', 'ffmpeg 合并音视频失败', {
        hint: '视频地址可能过期，重新跑一次；或换一条视频',
        details: { cause: err instanceof Error ? err.message.slice(0, 300) : String(err) },
      })
    }
    const info = await stat(options.outFile)
    return { file: options.outFile, bytes: info.size }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function ffmpegPull(
  url: string,
  outFile: string,
  segment?: { from: number; to: number },
): Promise<void> {
  const args = [
    '-y',
    '-loglevel',
    'error',
    '-headers',
    `Referer: https://www.bilibili.com/\r\nUser-Agent: ${USER_AGENT}\r\n`,
  ]
  if (segment) {
    args.push('-ss', String(segment.from), '-t', String(segment.to - segment.from))
  }
  args.push('-i', url, '-c', 'copy', outFile)
  try {
    await promisify(execFile)(ffmpegBinary(), args, { maxBuffer: 8 * 1024 * 1024, timeout: 10 * 60_000 })
  } catch (err) {
    throw new BiliError('NETWORK', 'ffmpeg 拉视频流失败', {
      hint: '视频地址可能过期（playurl 有有效期），重新跑一次；也可能是网络问题',
      details: { cause: err instanceof Error ? err.message.slice(0, 1500) : String(err) },
    })
  }
}

/** 本地转写（sherpa-onnx + Paraformer）。按 chunk 切段识别，时间戳精确到 chunk 起点。 */
export async function transcribe(
  audioUrl: string,
  options: { chunkSec?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<AsrResult> {
  if (!(await isModelReady())) {
    throw new BiliError('UNKNOWN', 'ASR 模型还没下载', {
      hint: `跑 node scripts/fetch-asr-model.ts 下载到 ${MODEL_DIR}`,
    })
  }
  const model = await modelFile()
  if (!model) {
    throw new BiliError('UNKNOWN', '模型文件缺失')
  }

  const started = Date.now()
  const rawFile = path.join(PROJECT_ROOT, 'cache', `asr-${Date.now()}.f32`)
  const samples = await fetchAudioSamples(audioUrl, rawFile)
  const audioSec = samples.length / SAMPLE_RATE
  // 采样已经读进内存，临时文件不再需要；不删会一直堆在 cache/ 里
  await unlink(rawFile).catch(() => undefined)

  let sherpa: {
    OfflineRecognizer: new (config: unknown) => {
      createStream: () => unknown
      decode: (stream: unknown) => void
      getResult: (stream: unknown) => SherpaResult
    }
  }
  try {
    sherpa = require('sherpa-onnx-node') as typeof sherpa
  } catch {
    throw new BiliError('UNKNOWN', 'ASR 依赖未安装：sherpa-onnx-node', {
      hint: '在项目（或插件安装目录）里跑 npm install ffmpeg-static sherpa-onnx-node',
    })
  }

  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      paraformer: { model },
      tokens: path.join(MODEL_DIR, 'tokens.txt'),
      numThreads: Math.max(1, Math.min(4, (await import('node:os')).cpus().length - 1)),
      provider: 'cpu',
      debug: 0,
    },
  })

  const chunkSamples = Math.max(5, options.chunkSec ?? DEFAULT_CHUNK_SEC) * SAMPLE_RATE
  const segments: AsrSegment[] = []
  for (let offset = 0; offset < samples.length; offset += chunkSamples) {
    const chunk = samples.subarray(offset, Math.min(samples.length, offset + chunkSamples))
    const stream = recognizer.createStream()
    ;(stream as { acceptWaveform: (w: { samples: Float32Array; sampleRate: number }) => void }).acceptWaveform({
      samples: chunk,
      sampleRate: SAMPLE_RATE,
    })
    recognizer.decode(stream)
    const result = recognizer.getResult(stream)
    const text = (result.text ?? '').trim()
    const from = offset / SAMPLE_RATE
    const to = Math.min(audioSec, (offset + chunk.length) / SAMPLE_RATE)
    if (text) segments.push({ from: round1(from), to: round1(to), text })
    options.onProgress?.(to, audioSec)
  }

  return {
    segments,
    audioSec: round1(audioSec),
    elapsedSec: round1((Date.now() - started) / 1000),
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

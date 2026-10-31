/**
 * 下载并解开 ASR 模型（sherpa-onnx 中文 Paraformer，约 234 MB）。
 * 用法：node scripts/fetch-asr-model.ts [--force]
 */
import { createWriteStream } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

const NAME = 'sherpa-onnx-paraformer-zh-2023-09-14'
const URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${NAME}.tar.bz2`
const ROOT = path.resolve(import.meta.dirname, '..', 'cache', 'models')
const ARCHIVE = path.join(ROOT, `${NAME}.tar.bz2`)
const DIR = path.join(ROOT, NAME)

const run = promisify(execFile)

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

async function main(): Promise<void> {
  await mkdir(ROOT, { recursive: true })
  const force = process.argv.includes('--force')

  if (!force && ((await exists(path.join(DIR, 'model.onnx'))) || (await exists(path.join(DIR, 'model.int8.onnx'))))) {
    console.log(`模型已存在：${DIR}`)
    return
  }

  if (force || !(await exists(ARCHIVE))) {
    console.log(`下载 ${URL}`)
    const res = await fetch(URL, { redirect: 'follow' })
    if (!res.ok || !res.body) throw new Error(`下载失败：HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length') ?? 0)
    let done = 0
    let lastLog = 0
    const body = Readable.fromWeb(res.body as never)
    body.on('data', (chunk: Buffer) => {
      done += chunk.length
      const now = Date.now()
      if (now - lastLog > 3000) {
        lastLog = now
        const pct = total ? ((done / total) * 100).toFixed(1) : '?'
        process.stderr.write(`  ${(done / 1e6).toFixed(1)} MB / ${(total / 1e6).toFixed(1)} MB (${pct}%)\n`)
      }
    })
    await pipeline(body, createWriteStream(ARCHIVE))
    console.log(`下载完成：${ARCHIVE}`)
  }

  console.log('解压中…')
  try {
    await run('tar', ['-xjf', ARCHIVE, '-C', ROOT], { maxBuffer: 8 * 1024 * 1024 })
  } catch {
    // Windows 自带 tar 没有 bzip2 支持时，退回 Python 的 tarfile
    await run('python', ['-m', 'tarfile', '-e', ARCHIVE, ROOT], { maxBuffer: 8 * 1024 * 1024 })
  }
  console.log(`模型就绪：${DIR}`)
}

await main()

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-bili-explore'
export const inject = ['tools']

const here = path.dirname(fileURLToPath(import.meta.url))
const cliCandidates = [
  // 开发布局：bili-explore/plugin -> bili-explore/dist
  path.resolve(here, '..', 'dist', 'cli.js'),
  // 安装布局：node_modules/dsh-bili-explore -> node_modules/bili-explore/dist
  path.resolve(here, '..', 'bili-explore', 'dist', 'cli.js'),
]
const CLI =
  process.env.BILI_EXPLORE_CLI || cliCandidates.find((candidate) => existsSync(candidate)) || cliCandidates[0]
const NODE = process.env.BILI_VIDEO_NODE || 'node'
const execFileAsync = promisify(execFile)

/** 调 bili-video CLI；失败时 stdout 里通常仍有一份 { ok:false, error } 的 JSON。 */
async function runCli(args) {
  try {
    const { stdout } = await execFileAsync(NODE, [CLI, ...args], {
      timeout: 300_000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env },
    })
    return stdout.trim()
  } catch (err) {
    if (err && typeof err.stdout === 'string' && err.stdout.trim()) return err.stdout.trim()
    throw err
  }
}

function buildArgs(args) {
  const action = String(args.action)
  const target = args.target ? String(args.target) : ''
  switch (action) {
    case 'search': {
      const keyword = String(args.keyword ?? '').trim()
      if (!keyword) throw new Error('bili: search 需要 keyword')
      const out = ['search', keyword, '--limit', String(args.limit ?? 10)]
      return out
    }
    case 'peek': {
      if (!target) throw new Error('bili: peek 需要 target')
      return ['peek', target, '--frames', String(args.frames ?? 3)]
    }
    case 'read': {
      if (!target) throw new Error('bili: read 需要 target')
      const out = ['read', target, '--frames', String(args.frames ?? 3)]
      if (args.segment) out.push('--segment', String(args.segment))
      if (args.save) out.push('--save', String(args.save))
      if (args.note) out.push('--note', String(args.note))
      if (args.asr) out.push('--asr')
      return out
    }
    case 'asr': {
      if (!target) throw new Error('bili: asr 需要 target')
      const out = ['asr', target, '--chunk', String(args.chunk ?? 30)]
      if (args.segment) out.push('--segment', String(args.segment))
      return out
    }
    case 'audio': {
      if (!target) throw new Error('bili: audio 需要 target')
      const out = ['audio', target]
      if (args.out) out.push('--out', String(args.out))
      if (args.format) out.push('--format', String(args.format))
      if (args.segment) out.push('--segment', String(args.segment))
      return out
    }
    case 'video': {
      if (!target) throw new Error('bili: video 需要 target')
      const out = ['video', target]
      if (args.out) out.push('--out', String(args.out))
      if (args.segment) out.push('--segment', String(args.segment))
      return out
    }
    case 'summary': {
      if (!target) throw new Error('bili: summary 需要 target')
      return ['summary', target]
    }
    case 'comments': {
      if (!target) throw new Error('bili: comments 需要 target')
      const out = ['comments', target, '--limit', String(args.limit ?? 20), '--sort', String(args.sort ?? 'hot')]
      if (args.withReplies) out.push('--with-replies', String(args.withReplies))
      return out
    }
    case 'replies': {
      if (!target) throw new Error('bili: replies 需要 target')
      if (!args.root) throw new Error('bili: replies 需要 root（主楼 rpid）')
      return [
        'replies',
        target,
        '--root',
        String(args.root),
        '--limit',
        String(args.limit ?? 20),
        '--page',
        String(args.page ?? 1),
      ]
    }
    case 'danmaku': {
      if (!target) throw new Error('bili: danmaku 需要 target')
      return [
        'danmaku',
        target,
        '--sample',
        String(args.sample ?? 30),
        '--bucket',
        String(args.bucket ?? 30),
      ]
    }
    case 'play': {
      if (!target) throw new Error('bili: play 需要 target')
      return ['play', target, '--mode', String(args.mode ?? 'headless')]
    }
    case 'up': {
      if (!target) throw new Error('bili: up 需要 target（mid/空间链接/昵称）')
      return ['up', target]
    }
    case 'works': {
      if (!target) throw new Error('bili: works 需要 target')
      return [
        'works',
        target,
        '--limit',
        String(args.limit ?? 20),
        '--page',
        String(args.page ?? 1),
        '--order',
        String(args.order ?? 'pubdate'),
      ]
    }
    case 'feed': {
      if (!target) throw new Error('bili: feed 需要 target')
      const out = ['feed', target, '--limit', String(args.limit ?? 20)]
      if (args.since) out.push('--since', String(args.since))
      if (args.type) out.push('--type', String(args.type))
      return out
    }
    case 'opus': {
      if (!target) throw new Error('bili: opus 需要 target（动态 id 或链接）')
      return ['opus', target]
    }
    case 'timeline': {
      if (!target) throw new Error('bili: timeline 需要 target')
      return [
        'timeline',
        target,
        '--days',
        String(args.days ?? 30),
        '--limit',
        String(args.limit ?? 50),
      ]
    }
    case 'chain': {
      if (!target) throw new Error('bili: chain 需要 target')
      return ['chain', target, '--limit', String(args.limit ?? 5)]
    }
    default:
      throw new Error(`bili: 不认识的 action ${action}`)
  }
}

export async function apply(ctx) {
  let defineTool = (x) => x
  try {
    const mod = await import('@deepseek-ai/dsh-tools')
    if (typeof mod.defineTool === 'function') defineTool = mod.defineTool
  } catch {
    // 宿主没暴露这个包时退回普通对象，让工具照常注册
  }

  ctx.tools.register(
    defineTool({
      name: 'bili',
      description:
        'B 站探索与视频理解。action：' +
        'search 搜视频（匿名）、peek 取「值不值得看」的证据（元信息+3帧+相关推荐）、' +
        'read 读带时间戳字幕+画面帧（需登录）、summary 官方 AI 总结（需登录）、' +
        'comments 评论区（热门/最新）、replies 某条主楼的楼中楼、danmaku 弹幕密度与高频梗、' +
        'asr 本地语音转写（无字幕兜底）、audio 下载音频、video 下载视频、play 真开浏览器播放、' +
        'up UP 档案（昵称/粉丝/投稿/合集/最近动态）、works UP 投稿列表、feed UP 动态流、opus 单条动态全文、' +
        'timeline 视频+动态按时间合并、chain 一条视频的上下文（同 UP 前后投稿/合集/提到的 BV）。' +
        '默认不写文件；只有 save=report/transcript/both 时才落盘到项目 out/ 目录。' +
        '需要登录时会返回 error.code=NEED_LOGIN，请让用户手动扫码，不要尝试绕过。',
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: [
            'search',
            'peek',
            'read',
            'summary',
            'comments',
            'replies',
            'danmaku',
            'asr',
            'audio',
            'video',
            'play',
            'up',
            'works',
            'feed',
            'opus',
            'timeline',
            'chain',
          ],
          description: '要做的动作',
        },
        target: {
          type: 'string',
          description: '视频的 BV 号、av 号或链接（peek/read/summary/play 需要）',
        },
        keyword: { type: 'string', description: '搜索关键词（search 需要）' },
        limit: { type: 'number', description: '搜索条数，1–50，默认 10' },
        frames: { type: 'number', description: '画面帧数量，0–6，默认 3' },
        segment: { type: 'string', description: '只读某段字幕，格式 "30-90"（秒）' },
        mode: { type: 'string', enum: ['visible', 'headless'], description: 'play 的模式，默认 headless' },
        save: {
          type: 'string',
          enum: ['report', 'transcript', 'both'],
          description: 'read 落盘方式；不传则不写文件',
        },
        note: { type: 'string', description: 'save=report 时写进报告的结论' },
        sort: {
          type: 'string',
          enum: ['hot', 'new'],
          description: 'comments 的排序，默认 hot（热门）/ new（最新）',
        },
        sample: { type: 'number', description: 'danmaku 抽样条数，5–100，默认 30' },
        bucket: { type: 'number', description: 'danmaku 统计窗口秒数，5–300，默认 30' },
        asr: { type: 'boolean', description: 'read 时若没字幕，走本地 ASR 转写' },
        chunk: { type: 'number', description: 'asr/read 的分段秒数，5–120，默认 30' },
        out: { type: 'string', description: 'audio/video 的输出路径（含文件名）' },
        format: { type: 'string', enum: ['wav', 'mp3'], description: 'audio 的格式，默认 wav' },
        root: { type: 'string', description: 'replies 要展开的主楼 rpid（从 comments 的 items[].rpid 拿）' },
        withReplies: {
          type: 'number',
          description: 'comments 时对前几条主楼展开楼中楼，0–20，默认 0（不展开）',
        },
        page: { type: 'number', description: 'replies 的页码，默认 1' },
        order: { type: 'string', enum: ['pubdate', 'click'], description: 'works 排序，默认 pubdate' },
        since: { type: 'string', description: 'feed 只看某天之后的动态，格式 YYYY-MM-DD' },
        days: { type: 'number', description: 'timeline 回看天数，0 = 不限，默认 30' },
        type: {
          type: 'string',
          enum: ['video', 'image', 'forward', 'article', 'other'],
          description: 'feed 只看某种动态',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      async execute(args) {
        const cliArgs = buildArgs(args)
        return runCli(cliArgs)
      },
      timeoutMs: 300_000,
    }),
  )
}

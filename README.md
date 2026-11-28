# bili-explore

让 AI 自己逛 B 站：**找 UP 主 → 翻投稿和动态 → 顺着时间线追一条内容 → 需要时把视频读懂**。

不是下载器，也不是刷站脚本。它给 agent 的是一双眼睛：能看视频的字幕和画面，也能看视频页之外的东西——UP 的动态、合集、前后关联的投稿。

```
up        UP 档案：昵称 / 粉丝 / 投稿数 / 合集 / 最近动态
works     投稿列表（按时间或播放排）
feed      动态流（视频动态带 bvid，图文带正文）
opus      单条动态全文
timeline  视频 + 动态按时间合并成一条线
chain     一条视频的上下文（同 UP 前后、合集、提到的 BV）

peek      值不值得看：元信息 + 3 帧画面 + 相关推荐
read      带时间戳的字幕 + 画面帧
summary   官方 AI 总结
comments  评论区        replies  楼中楼
danmaku   弹幕密度与梗   asr      本地语音转写（无字幕兜底）
audio     下载音频（wav/mp3）
video     下载视频（mp4）
play      真开浏览器播放  login    扫码登录
```

> 如果你是 AI 助手：直接读 [AGENTS.md](AGENTS.md)，那里有逐步安装指令和排障。

每个命令的参数、输出字段和注意事项见 [docs/commands.md](docs/commands.md)。

## 安装

两种方式都是**把运行时文件复制到目标目录、在目标目录里装依赖**：不依赖你 clone 在哪，也不用软链接。卸载就是删目录。

前提：**Node ≥ 24**。

### 方式 A：装成 skill（通用，推荐给大多数 AI 环境）

skill 目录本身就是项目根，`SKILL.md` 和代码放在一起：

```bash
# 1. 复制整份项目到 skills 目录（排除 node_modules）
mkdir -p ~/.dsh/skills
cp -r . ~/.dsh/skills/bili-explore        # macOS / Linux
# Windows PowerShell：
# robocopy . "%USERPROFILE%\.dsh\skills\bili-explore" /E /XD node_modules .git cache out

# 2. 在 skill 目录里装依赖
cd ~/.dsh/skills/bili-explore
npm install

# 3. 验证
node dist/cli.js --version
node dist/cli.js peek BV1d8pU6xEZX
```

不同宿主的 skills 目录：DeepSeek Harness 是 `~/.dsh/skills/`，Claude Code 是 `~/.claude/skills/` 或项目内的 `.claude/skills/`，其他看它的文档。

- **更新**：用新版本文件覆盖（可以保留 `node_modules`），再跑一次 `npm install`。
- **卸载**：直接删掉这个目录。

### 方式 B：装成 DSH 插件（DSH 专用，注册成原生工具）

```bash
dsh plugin --profile desktop add "file:<项目的绝对路径>"
```

`file:` 会让 pnpm 把整个包**复制**进 profile 并安装它声明的依赖，不是 link——装完源目录就可以删了。

- 装完**重启一次 DSH**，工具 `bili` 才会出现（工具 schema 在启动时注册）。
- 插件用 `node` 调包内的 `src/cli.ts`，所以 `node` 要在 PATH 里。
- 卸载：`dsh plugin --profile desktop remove bili-explore`。

> 桌面版 profile 叫 `desktop`；Web 版换成 `web`。

## 前置条件

| 依赖 | 用途 | 是否必需 |
|---|---|---|
| Node ≥ 24 | 运行（原生 TypeScript，无构建） | 必需 |
| Chrome | `login` / `play` | 用到才需要 |
| ffmpeg + ASR 模型 | `asr` 转写（可选） | 项目 `npm install` 会装（在 devDependencies）；插件模式需单独补装，见 install.md |

## 快速上手

```bash
# 1. 登录（up / feed / 字幕 / 官方总结 / 播放 需要；works、评论、弹幕匿名可用）
node dist/cli.js login

# 2. 认识一个人
node dist/cli.js up 354813103
node dist/cli.js timeline 354813103 --days 30

# 3. 一条视频在什么位置
node dist/cli.js chain BV1d8pU6xEZX

# 4. 读一条视频
node dist/cli.js peek BV1d8pU6xEZX
node dist/cli.js read BV1d8pU6xEZX --segment 0-120
```

默认**不写任何文件**。要留档才加 `--save`：

```bash
node dist/cli.js read BV1d8pU6xEZX --save both --note "一句话结论"
```

产物在 `out/<bvid>/`：`report.md`、`transcript.md`、`frames/`。

## 设计

三层，互不替代：

- **接口层**：B 站 web 接口（wbi 签名、匿名 cookie、限速重试）。视频、字幕、评论、弹幕、UP、动态都走这里。
- **播放层**：Playwright 驱动本机 Chrome。只在必须看动态画面或登录时用，统一独立 profile，不碰日常浏览器。
- **理解层**：字幕优先 → 故事板抽帧 → 本地 ASR 兜底。脚本只负责取材，判断留给模型。

几条刻意的选择：

- **默认不落盘**：理解留在对话里，报告只在被要求时生成。
- **不做自动互动**：不关注、不点赞、不发评论——不拿用户账号做事。
- **判断不写死在脚本里**：脚本只提供证据，值不值得看由模型判断。

完整设计见 [docs/design.md](docs/design.md)，详细安装与排障见 [docs/install.md](docs/install.md)。

## 安全与隐私

- 登录凭证只落在本机 `.auth/bili.json`，已被 `.gitignore` 排除；不上传任何地方。
- 浏览器用项目内独立 profile（`.browser-profile/`），不用你的日常 Chrome 配置。
- 缓存（`cache/`）和产物（`out/`）都可随时删。
- 本项目只读公开内容，不碰私密数据。

## 目录结构

```
bin/bili.mjs          入口（加载 dist/cli.js）
dist/                 编译产物（发布与插件运行用，已提交）
src/                  源码（TypeScript）
src/cli.ts            命令行
src/api.ts            所有接口与归一化
src/session.ts        cookie 罐、wbi 签名、限速重试
src/frames.ts         故事板抽帧
src/player.ts         Chrome 播放
src/asr.ts            本地语音转写
src/save.ts           报告与逐字稿
SKILL.md              skill 说明书（整个目录就是 skill）
plugin/               DSH 插件入口（方式 B）
scripts/              模型下载、播放排障
docs/                 设计文档与安装说明
tests/                单元测试（36 个）
```

## 开发

```bash
npm run typecheck     # tsc --noEmit
npm test              # node tests/unit.test.ts
npm run build         # 生成 dist/（发布与插件运行用，记得一起提交）
```

Node 24 原生跑 TypeScript，没有构建步骤。

## 致谢

- [dsh-bili-scroll](https://github.com/c1overzz/dsh-bili-scroll) 与它内置的 [bilibili-mcp](https://github.com/adoresever/bilibili-mcp)：故事板抽帧、字幕接口的踩坑经验来自这里。
- [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)：本地语音识别。
- [Playwright](https://playwright.dev/)：浏览器自动化。

## License

MIT

# 安装与排障

安装方式只有两种，**都是把运行时文件复制到目标目录、在目标目录里装依赖**。不依赖你把代码 clone 在哪，也不用软链接；卸载就是删目录。

## 1. 环境要求

| 项 | 说明 |
|---|---|
| Node | **≥ 24**（用到原生 TypeScript 类型剥离，不需要编译） |
| 操作系统 | Windows / macOS / Linux；Windows 上测过 |
| Chrome | `login` 和 `play` 需要；其他命令不需要浏览器 |
| 网络 | 能访问 bilibili.com 与 GitHub（下载 ASR 模型用） |

```bash
node -v   # 必须 v24+
```

## 2. 拿到代码

```bash
git clone https://github.com/IceLeach/bili-explore.git
cd bili-explore
```

没有 git 就下载 zip 解压，效果一样。

## 3. 先装依赖（在代码目录）

```bash
npm install
```

四个运行依赖：`playwright-core`（驱动本机 Chrome，**不下载浏览器**）、`@napi-rs/canvas`（裁故事板拼图）、`ffmpeg-static`（ASR 用的 ffmpeg，约 82 MB）、`sherpa-onnx-node`（本地语音识别，含原生库）。

首次安装较慢（10 分钟内都正常），别中途重试。装完确认 ffmpeg 落地：

```bash
# Windows
dir node_modules\ffmpeg-static\ffmpeg.exe
# macOS / Linux
ls node_modules/ffmpeg-static/ffmpeg
```

没有就补跑一次：`node node_modules/ffmpeg-static/install.js`。

## 4. 方式 A：装成 skill（通用）

skill 目录 = 项目根。`SKILL.md` 和 `src/`、`bin/` 放在同一层，模型在这个目录里执行命令。

```bash
# 1) 复制整份项目（排除 node_modules 和缓存）
mkdir -p ~/.dsh/skills
cp -r . ~/.dsh/skills/bili-explore

# Windows PowerShell 用 robocopy：
# robocopy . "%USERPROFILE%\.dsh\skills\bili-explore" /E /XD node_modules .git cache out

# 2) 在目标目录里重新装依赖（node_modules 不随复制过来）
cd ~/.dsh/skills/bili-explore
npm install

# 3) 验证
node dist/cli.js --version          # 1.0.0
node dist/cli.js peek BV1d8pU6xEZX  # 匿名即可，返回 3 张帧
```

不同宿主的 skills 目录：

| 宿主 | 目录 |
|---|---|
| DeepSeek Harness | `~/.dsh/skills/` |
| Claude Code | `~/.claude/skills/` 或项目内 `.claude/skills/` |
| 其他 | 以其文档为准 |

**更新**：新版本文件覆盖进去（`node_modules` 可以保留），再跑一次 `npm install`。
**卸载**：删掉 `~/.dsh/skills/bili-explore/` 整个目录。

> skill 里只有说明书（`SKILL.md`）和代码，不含可执行工具。模型需要有跑命令的能力。

## 5. 方式 B：装成 DSH 插件（DSH 专用）

DSH 的插件安装支持 `file:` 协议——pnpm 会把整个包**复制**进 profile 并安装它声明的依赖，而不是建链接。装完源目录可以删。

```bash
dsh plugin --profile desktop add "file:<项目的绝对路径>"
# 例：dsh plugin --profile desktop add "file:D:/EX DSH/bili-explore"
```

- 桌面版 profile 是 `desktop`，Web 版是 `web`。
- **装完必须重启一次 DSH**：工具 schema 在启动时注册，改完不重启看不到。
- 插件用 `node` 调包内的 `src/cli.ts`，所以 `node` 要在 PATH 里。
- 验证：重启后模型工具表里出现 `bili`。
- 卸载：`dsh plugin --profile desktop remove bili-explore`。

> 插件是薄壳，真正的逻辑都在包内的 `src/` 里；所以它不依赖你原来 clone 的那份代码。

## 6. 登录

```bash
node dist/cli.js login
```

会打开一个独立的 Chrome 窗口（profile 在 `.browser-profile/`，不碰日常浏览器）。手动扫码，脚本检测到登录后把 cookie 写到 `.auth/bili.json`。

- **需要登录**：`up`（UP 档案，匿名会撞风控 `-352`）、`feed`（匿名返回空列表）、`read` 的字幕、`summary`。
- **匿名可用**：`search` / `peek` / `works`（投稿列表）/ `comments` / `replies` / `danmaku` / `chain`，以及 `timeline` 的视频部分。
- 扫码确认时选「记住我」，cookie 能存久一点；过期会报 `NEED_LOGIN`，重跑一次 `login`。

## 7. ASR 模型（可选）

ASR 用的 `ffmpeg-static` 和 `sherpa-onnx-node` 放在 **devDependencies** 里：项目里 `npm install` 会一起装好；**插件模式不会**（pnpm 只装 dependencies），需要进插件安装目录补装：

```bash
# 路径以实际安装位置为准
cd ~/.dsh/profiles/desktop/node_modules/bili-explore
npm install ffmpeg-static sherpa-onnx-node --no-save
```

然后下模型、跑转写：

```bash
npm run asr:model     # 中文 Paraformer，约 234 MB，下到 cache/models/
node dist/cli.js asr <BV> --chunk 30
node dist/cli.js read <BV> --asr
```

## 8. 常见问题

**`spawn EPERM`**
沙箱禁止子进程。`npm install`、`login`、`play`、`asr` 都需要起子进程；换有权限的终端，或给会话放宽权限。

**`node --test` 起不来**
同理。测试用 `node tests/unit.test.ts`。

**ASR 报「模型还没下载」**
`npm run asr:model`。解压后文件名是 `model.int8.onnx` 属正常（量化版）。

**Windows 解压模型失败**
系统自带 `tar` 不支持 bz2。脚本会自动退回 `python -m tarfile`；没有 Python 就用 7-Zip 手动解开。

**HTTP 412 / 返回 HTML**
被风控。停几分钟，别连续请求。

**`NEED_LOGIN`**
重跑 `node dist/cli.js login`。

**播放卡住（`stalled: true`）**
30 秒内进度推进不到 3 秒就判定卡住。网络或 CDN 限速，换个时间再试。

**插件装了但工具没出现**
没重启，或 `node` 不在 PATH。重启 DSH；在终端里 `node -v` 确认。

**skill 装好但模型不按它工作**
确认 `SKILL.md` 在 skills 目录的第一层（`.../skills/bili-explore/SKILL.md`），且模型能在该目录执行命令。

## 9. 目录与清理

| 路径 | 内容 | 能否删 |
|---|---|---|
| `cache/<bvid>/` | 抓取缓存（字幕、帧、故事板） | 能，会重新抓 |
| `cache/models/` | ASR 模型 234 MB | 能，重新下载 |
| `out/<bvid>/` | `--save` 的产物 | 能 |
| `.auth/` | 登录 cookie | 能，等于退出登录 |
| `.browser-profile/` | 浏览器 profile | 能，等于清空 Chrome 状态 |
| `node_modules/` | 依赖 | 能，`npm install` 重装 |

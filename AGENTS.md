# AGENTS.md

给要来安装、运行或修改本项目的 AI 助手。

**先读这一句**：这是一个用 Node 24 直接跑 TypeScript 的 CLI，没有构建步骤。绝大多数任务不需要你改代码，只需要装好、验证、然后教用户怎么用。

---

## 一、用户说「帮我装这个」时

按顺序做，不要跳步。

### 1. 检查环境

```bash
node -v
```

必须 **≥ 24**（项目用了原生 TypeScript 类型剥离）。低于 24 就停下来告诉用户：需要升级 Node，不要试图加编译步骤绕过去。

### 2. 安装依赖

```bash
npm install
```

四个运行依赖：`playwright-core`（驱动本机 Chrome，不下载浏览器）、`@napi-rs/canvas`（裁图）、`ffmpeg-static`（ASR 用）、`sherpa-onnx-node`（本地语音识别）。

首次安装可能较慢（要下 ffmpeg 约 82 MB 和 sherpa 原生库），**10 分钟以内都算正常**，不要中途重试。

ASR 用的 `ffmpeg-static` / `sherpa-onnx-node` 在 **devDependencies**：项目里 `npm install` 会装；**插件模式不会**（pnpm 只装 dependencies），需要 ASR 时去插件安装目录补 `npm install ffmpeg-static sherpa-onnx-node --no-save`。

**如果用 skill 方式**：复制到目标目录后，要在**目标目录**里再跑一次 `npm install`（`node_modules` 不会跟着复制）。

如果装完 `node_modules/ffmpeg-static/ffmpeg.exe`（macOS/Linux 是 `ffmpeg`）不存在，手动跑一次：

```bash
node node_modules/ffmpeg-static/install.js
```

### 3. 验证

```bash
node dist/cli.js --version
node dist/cli.js peek BV1d8pU6xEZX
```

`peek` 应该返回一份 JSON，`frames` 里有 3 个图片路径。**这条命令不需要登录**，如果它失败，先排查网络/风控，不要急着让用户登录。

逐命令的参数与输出见 `docs/commands.md`；下面只列速查。

### 4. 选择安装方式

| 用户环境 | 做什么 |
|---|---|
| DeepSeek Harness | 装**插件**（方式 B），工具名 `bili` |
| 支持 skills 的 agent（Claude Code 等） | 装 **skill**（方式 A） |
| 不确定 | 先问用户；默认 skill 更通用 |

**两种方式都是把运行时文件复制到目标目录、在目标目录里装依赖。** 不要用软链接，也不要让目标目录指回你 clone 的位置——那样更新和卸载都会漏文件。

**方式 A：skill（通用）**

目标目录本身就是项目根（`SKILL.md` 与 `src/` 同层）：

```bash
# 1) 复制整份项目，排除 node_modules / .git / cache / out
cp -r . ~/.dsh/skills/bili-explore
# Windows: robocopy . "%USERPROFILE%\.dsh\skills\bili-explore" /E /XD node_modules .git cache out

# 2) 在目标目录重新装依赖（node_modules 不会跟着复制）
cd ~/.dsh/skills/bili-explore
npm install

# 3) 验证
node dist/cli.js --version
node dist/cli.js peek BV1d8pU6xEZX
```

宿主目录：DSH 是 `~/.dsh/skills/`，Claude Code 是 `~/.claude/skills/` 或项目内 `.claude/skills/`，其他以文档为准。
- 更新：新文件覆盖进去（可保留 `node_modules`），再 `npm install`。
- 卸载：删掉目标目录。

**方式 B：DSH 插件**

```bash
dsh plugin --profile desktop add "file:<项目根的绝对路径>"
```

- 必须用 `file:`（pnpm 会复制包并安装依赖），不要用默认的 `link:`。
- 路径指**项目根**，不是 `plugin/` 子目录——包根就是插件包。
- 装完**重启一次 DSH**；卸载 `dsh plugin --profile desktop remove bili-explore`。
- 插件用 `node` 调包内的 `src/cli.ts`，`node` 必须在 PATH 里。
### 5. 告诉用户两件事

1. **哪些功能要登录**：`up`（UP 档案）、`feed`（动态流）、`read` 的字幕、`summary`。
2. **登录要人类自己扫码**：`node dist/cli.js login` 会打开独立 Chrome 窗口，等用户扫码。**不要尝试代扫、不要复用别处的 cookie、不要绕过 `NEED_LOGIN`。**

匿名就能用的：`search` / `peek` / `works` / `comments` / `replies` / `danmaku` / `chain`。

---

## 二、项目结构

```
bin/bili.mjs          CLI 入口（加载 src/cli.ts）
src/cli.ts            命令解析与编排
src/session.ts        cookie 罐、wbi 签名、限速、重试
src/api.ts            所有 B 站接口与归一化（最大的一块）
src/frames.ts         故事板抽帧
src/player.ts         Chrome 播放（有头/无头）
src/asr.ts            本地语音转写
src/save.ts           报告与逐字稿
src/cache.ts          缓存路径
src/errors.ts         错误码与退出码
tests/unit.test.ts    36 个单元测试
dist/                 编译产物（发布与插件运行用，已提交）
scripts/              fetch-asr-model.ts（下模型）、diagnose-play.ts（播放排障）
skills/bili-explore/  方式 A
plugin/               方式 B
docs/                 design.md（设计）、install.md（安装排障）
```

---

## 三、改代码时的规矩

**源码是 TS，发布包带编译产物 `dist/`。** 开发时可以直接 `node src/cli.ts`；改完要跑 `npm run build` 重新生成 `dist/`，并把 `dist/` 一起提交——插件装进 `node_modules` 后只能跑 JS（Node 不允许在 `node_modules` 里剥 TS 类型）。类型检查用 `npx tsc --noEmit`，不要引入 bundler。

**测试这样跑**：

```bash
node tests/unit.test.ts
```

不要用 `node --test`（它会派生子进程，很多沙箱会 `spawn EPERM`）。

**不要把下面这些提交或打包**：`.auth/`、`cache/`、`out/`、`.browser-profile/`、`.npm-cache/`、`*.log`、`*.f32`。`.gitignore` 已覆盖，但复制/打包时也要排除。

**接口有情绪。** 请求之间至少间隔 0.5 秒；连续请求同一个 UP 会被风控。别写循环狂刷，别为了测试反复触发 412。

**不要加自动互动。** 关注、点赞、投币、发评论都不做——那是拿用户账号做事。本项目只读。

**登录态只在本机。** cookie 存 `.auth/bili.json`，不要打印、不要写进日志、不要发到任何地方。

**默认不落盘。** 只有 `read --save` 才写 `out/`。新功能也遵守这个默认。

---

## 四、命令速查

```bash
# 探索
node dist/cli.js up <mid|空间链接|昵称>          # 需要登录
node dist/cli.js works <mid> --order pubdate
node dist/cli.js feed <mid> --since 2026-10-01   # 需要登录
node dist/cli.js opus <动态id>
node dist/cli.js timeline <mid> --days 30
node dist/cli.js chain <BV>

# 视频
node dist/cli.js search "关键词" --limit 10
node dist/cli.js peek <BV>
node dist/cli.js read <BV> --segment 30-90
node dist/cli.js read <BV> --asr                 # 没字幕时兜底
node dist/cli.js summary <BV>                    # 需要登录
node dist/cli.js comments <BV> --limit 20
node dist/cli.js replies <BV> --root <rpid>
node dist/cli.js danmaku <BV> --sample 30
node dist/cli.js play <BV> --mode visible
node dist/cli.js login
```

所有命令默认输出单行 JSON；失败也是 JSON（`{"ok":false,"error":{"code":"NEED_LOGIN"}}`）。
退出码：`0` 成功 ｜ `2` 参数错 ｜ `3` 需要登录 ｜ `4` 风控/网络 ｜ `5` 内容缺失。

---

## 五、排障

**`spawn EPERM`**
沙箱禁止子进程。`npm install`、`login`、`play`、`asr` 都需要放宽权限；如果做不到，让用户在有权限的终端里跑。

**`NEED_LOGIN`**
重跑 `node dist/cli.js login`，由用户扫码。

**`RISK_CONTROL` / 返回 HTML / 412**
被风控。停几分钟，降低频率。不要连续重试。

**`HTTP 412` 之后所有请求都失败**
cookie 可能脏了，删掉 `.auth/bili.json` 重新登录。

**ASR 报「模型还没下载」**
`npm run asr:model`（约 234 MB）。解压后文件名是 `model.int8.onnx` 属正常。

**Windows 解压模型失败**
系统 `tar` 不支持 bz2，脚本会退回 `python -m tarfile`；没有 Python 就用 7-Zip 手动解。

**播放 `stalled: true`**
30 秒内进度推进不到 3 秒。网络或 CDN 限速，换个时间。

---

## 六、给用户的默认话术

装完后主动说清楚：

> 装好了。现在能匿名搜视频、看投稿、读评论弹幕；要看 UP 档案和动态、读字幕，需要你扫码登录一次（`node dist/cli.js login`）。默认不写文件，要留档就用 `--save`。

不要一次列 16 个命令吓人，先给 2–3 个最常用的。

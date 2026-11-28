---
name: bili-explore
description: 探索 B 站：找 UP 主、看投稿与动态、读单条视频（字幕/画面/评论/弹幕/语音转写）。当需要完整了解一位 UP 主、追踪某个话题的进展、判断一条视频值不值得看、或想知道观众怎么看时使用。不用于定时刷 B 站、自动关注/点赞/评论、下载视频存档。
---

# B 站探索

两种用法：**探索**（人、作品、动态、内容线）和**看视频**（单条理解）。默认不写文件。

**本 SKILL.md 所在的目录就是项目根**（安装时整份复制过来的），命令入口 `node dist/cli.js`（下文简写 `bili`）。
第一次使用先在这个目录里跑一次 `npm install`。

每个命令的参数、输出字段、注意事项：`docs/commands.md`（本目录下）。

## 先看环境

```bash
node dist/cli.js --version        # 应输出 0.9.x
```

需要登录的命令：`up`（UP 档案，匿名会被风控）、`feed`（匿名返回空）、`read` 的字幕、`summary`。
没登录报 `NEED_LOGIN` 时，**请主人手动扫码**，不要想办法绕：

```bash
node dist/cli.js login
```

匿名可用的：`search` / `peek` / `works` / `comments` / `replies` / `danmaku` / `chain` / `audio` / `video`。

## 探索

### 认识一个人：`up`

```bash
node dist/cli.js up 354813103
node dist/cli.js up "凌羽clover"          # 按昵称搜，可能重名
node dist/cli.js up space.bilibili.com/354813103
```

一次给：昵称、签名、粉丝/关注、投稿总数、最近 5 条投稿、合集/系列、最近 3 条动态。
**这是探索的起点**——先看这人怎么组织内容，再决定往下钻。

### 作品全览：`works`

```bash
node dist/cli.js works 354813103 --limit 20 --order pubdate
node dist/cli.js works 354813103 --order click       # 按播放排
```

`--page` 翻页。**没有合集也不怕**：按时间从上往下就是一条线。

### 动态：`feed` / `opus`

```bash
node dist/cli.js feed 354813103 --limit 20
node dist/cli.js feed 354813103 --since 2026-10-01 --type image
node dist/cli.js opus 1264642814545756179
```

`feed` 返回 `items[]`：`pubTime`（ISO）、`kind`（video/image/forward/article）、`text`、`bvid?`、`url`。
视频动态的 `text` 是视频标题；图文动态的 `text` 是正文（可能是长文）。
`opus` 读单条动态全文——**视频页看不到的信息常在这里**（比如 UP 自己发的数据账本、创作说明）。

### 找 UP：`search` 的 user 类型（暂未接命令，用 `up 昵称` 代替）

### 串起来：`timeline` / `chain`

```bash
node dist/cli.js timeline 354813103 --days 30
node dist/cli.js chain BV1d8pU6xEZX
```

`timeline` 把投稿和动态按时间合并（视频动态和投稿重复，只留图文/转发）。
适合回答「这个系列什么时候开始的」「断更多久」「那条视频和这条动态是不是一回事」。

`chain` 给一条视频的上下文：它在 UP 投稿里的位置（第几条 / 共几条）、**更早**和**更新**各 2 条、
所属合集（第几 / 共几）、简介里提到的其他 BV、相关推荐。
**没有合集的 UP 也能用**——`older` / `newer` 就是那条"隐含的线"。

## 看一条视频

### 判：`peek`（最便宜）

```bash
node dist/cli.js peek BV1d8pU6xEZX
```

给：标题、UP、时长、播放/点赞/弹幕、简介前 200 字、3 帧画面、相关推荐 5 条。不开浏览器。

### 读：`read` / `summary` / `asr`

```bash
node dist/cli.js read <BV>                               # 字幕 + 3 帧
node dist/cli.js read <BV> --segment 30-90 --frames 0    # 只看某段字幕
node dist/cli.js summary <BV>                            # 官方 AI 总结（可能超时）
node dist/cli.js read <BV> --asr                         # 没字幕时本地转写
```

字幕带时间戳，可直接引用（`02:15`）。长视频先 `--segment` 分段，别一次塞满上下文。
`asr` 是本地 CPU 转写，精度 = `--chunk`（默认 30 秒），只在没字幕时用。

### 下载音频：`audio`

```bash
node dist/cli.js audio <BV> [--out <path>] [--format wav|mp3] [--segment 0-120]
```

匿名可用。默认存到当前目录 `<BV>.wav`，单声道 44.1k；`--format mp3` 是双声道 192k。`--segment` 只取一段。

### 下载视频：`video`

```bash
node dist/cli.js video <BV> [--out <path>] [--segment 0-120]
```

匿名可用，但清晰度受登录/大会员限制。取最高分辨率视频轨 + 音频轨，合并成 mp4，默认存到当前目录 `<BV>.mp4`。

### 看反应：`comments` / `replies` / `danmaku`

```bash
node dist/cli.js comments <BV> --limit 20 --sort hot
node dist/cli.js comments <BV> --with-replies 5          # 展开前 5 条主楼的回复
node dist/cli.js replies <BV> --root <rpid>              # 某条主楼的全部回复
node dist/cli.js danmaku <BV> --sample 30 --bucket 30
```

评论区看共识/争议/勘误；楼中楼看反驳和 UP 本人的解释（**常常只在楼里有**）；弹幕看观众在哪几段最有反应。

### 真播：`play`

```bash
node dist/cli.js play <BV>                       # 无头静音
node dist/cli.js play <BV> --mode visible        # 有窗口、有声音
```

只在必须看动态画面或主人要求时用。不加 `--next` 不连播。

## 查资料的标准流程

```
想了解一个人？
  └─ up <mid> → works / feed 翻一遍 → 有空再 seasons

想追一个话题？
  └─ search（视频）→ up（找到关键 UP）→ works/feed 看时间线 → read 关键几条

拿到一条视频？
  ├─ peek 判值不值得 → read（字幕）或 --asr（无字幕）
  └─ 想知道观众怎么看 → comments / danmaku
```

回答时带**时间戳或日期**（「他在 24 秒说」「10 月 29 日的动态里写了」），比复述标题有价值。

## 输出怎么用

- stdout 是一份 JSON（失败也是，`{"ok":false,"error":{"code":...}}`）。
- 图片是本机路径，用图片工具直接看。
- 退出码：`0` 成功 ｜ `2` 参数错 ｜ `3` 需要登录 ｜ `4` 风控/网络 ｜ `5` 内容缺失。
- `error.hint` 转达给主人；`RISK_CONTROL` 就停一会儿，别连续重试。

## 落盘（默认不写）

只有主人明确要留档时：

```bash
node dist/cli.js read <BV> --save both --note "一句话结论"
```

产物 `out/<bvid>/`：`report.md`（结论 + 60 秒时间轴 + 关键帧）、`transcript.md`、`frames/`。
报告里的结论是**你**写的，用 `--note` 传；脚本不会替你想。

## 注意

- `up` / `works` / `feed` 的 `mid` 可以是数字、空间链接或昵称（昵称会搜索，可能重名）。
- 动态时间用 `pub_ts` 转 ISO；`--since` 按日期过滤。
- 视频动态的正文是标题；图文动态才是长文。
- 未登录时 `read` 直接 `NEED_LOGIN`，别当成"没字幕"。
- 别点视频画面（那是暂停/继续）；连播复用同页导航。
- 不要自动关注/点赞/评论——那是拿主人账号做事。

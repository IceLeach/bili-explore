# 命令参考

每个命令的用途、参数、输出字段和注意事项。安装见 [install.md](./install.md)，设计取舍见 [design.md](./design.md)。

## 读之前

- 所有命令**输出一行 JSON**。成功是 `{"ok":true,...}`，失败是 `{"ok":false,"error":{"code","message","hint"}}`。
- 加 `--pretty` 输出缩进格式；加 `--verbose` 把日志和每个请求的耗时打到 **stderr**（stdout 始终只有一份 JSON）。
- 退出码：`0` 成功 ｜ `2` 参数错 ｜ `3` 需要登录 ｜ `4` 风控/网络 ｜ `5` 内容缺失。
- 图片字段是**本机文件路径**，直接用图片工具打开。
- 时间一律 ISO 字符串（`2026-10-29T15:00:00.000Z`）；字幕/弹幕里是秒数。

### 哪些命令要登录

| 需要登录 | 匿名可用 |
|---|---|
| `up`、`feed`、`summary`、`read` 的字幕、`play` 里的登录态内容 | `search`、`peek`、`works`、`opus`、`timeline`（视频部分）、`comments`、`replies`、`danmaku` |

`works` 匿名**时好时坏**：同一 IP 短时间多次会被风控（`-352`，提示 `NEED_LOGIN`）。踏实点就登录。

登录：`node dist/cli.js login`，由人扫码。

---

## 探索

### `up` — UP 档案

```bash
node dist/cli.js up <mid|空间链接|昵称>
```

- **需要登录**（匿名 `acc/info` 返回 `-352`）。
- 参数：无（位置参数可以是数字 mid、`space.bilibili.com/<mid>` 链接、或昵称——昵称会走用户搜索，可能重名）。
- 输出：`user{mid,name,sign,face,level}`、`stat{following,follower}`、`works_total`、`works_recent[5]`、`seasons[]`、`recent_dynamics[3]`。
- 示例：

```bash
node dist/cli.js up 354813103 --pretty
```

```json
{
  "ok": true,
  "user": { "mid": 354813103, "name": "凌羽clover", "sign": "剩下的，等世界追上我们" },
  "stat": { "follower": 2794, "following": 12 },
  "works_total": 8,
  "works_recent": [ { "bvid": "BV1nzx36iEph", "title": "…", "play": 19969 } ],
  "seasons": [ { "id": 9382705, "kind": "season", "title": "刷b站插件dsh-bili-scroll", "count": 3 } ],
  "recent_dynamics": [ { "kind": "video", "text": "视频标题", "bvid": "BV…" } ]
}
```

> `seasons[].kind` 是 `season`（合集）或 `series`（系列）；`count` 是条目数。

### `works` — 投稿列表

```bash
node dist/cli.js works <mid|链接|昵称> [--limit 20] [--page 1] [--order pubdate|click]
```

- 参数：
  - `--limit 1..50`（默认 20）
  - `--page`（默认 1）
  - `--order`：`pubdate`（最新，默认）/ `click`（按播放）
- 输出：`mid / order / page / total / count / items[]{bvid,title,created,duration,play,danmaku,description}`。
- 用途：没有合集的 UP 也能从上往下翻；`--order click` 找代表作。

### `feed` — 动态流

```bash
node dist/cli.js feed <mid|链接|昵称> [--limit 20] [--since 2026-10-01] [--type video|image|forward|article]
```

- **需要登录**（匿名返回空列表，不是"没有动态"）。
- 参数：
  - `--limit`（默认 20，一次最多一页）
  - `--since YYYY-MM-DD`：只要这天之后的
  - `--type`：`video`（视频投稿动态）/ `image`（图文）/ `forward`（转发）/ `article`（专栏）
- 输出：`mid / count / offset / items[]{id,type,kind,pubTime,text,bvid?,url}`
  - `kind` 是归一后的类型（`video`/`image`/`forward`/`article`/`other`）
  - 视频动态的 `text` 是视频标题，图文动态的 `text` 是正文（可能很长）
- 用途：填补视频之间的空档。UP 自己的数据账本、创作说明常常只发在动态里。

### `opus` — 单条动态全文

```bash
node dist/cli.js opus <动态id|链接>
```

- 匿名可用。
- 输出：`id / url / author / pubTime / text / like / comment`。
- 用途：`feed` 里看到一条长文，取全文来读。

### `timeline` — 时间线

```bash
node dist/cli.js timeline <mid|链接|昵称> [--days 30] [--limit 50]
```

- 参数：`--days 0..3650`（0 = 不限，默认 30）、`--limit`（默认 50）。
- 输出：`mid / days / count / events[]{time,ts,kind,title,bvid?,url}`，按时间倒序。
- 动态里的「视频动态」和投稿列表重复，会被跳过；只补图文/转发。
- 用途：看「这个系列什么时候开始的」「断更多久」「那条动态和这条视频是不是一回事」。

### `chain` — 一条视频的上下文

```bash
node dist/cli.js chain <BV号|链接> [--limit 10]
```

- 输出：
  - `video{bvid,title,owner,duration,pubdate}`
  - `position{index,total}`（在 UP 投稿里的位置，取不到时为 `null`）
  - `older[]`（更早发布的最近 2 条）、`newer[]`（更晚发布的最近 2 条）
  - `collections[]`（所属合集/系列，含 `index/total/around`）
  - `mentioned_bvs[]`（简介里出现的其他 BV 号）
  - `related[]`（相关推荐，数量由 `--limit` 控制）
- 用途：**没有合集也能看出"这条视频在哪条线上"**。
- 注意：只在第一页 50 条投稿里定位，更老的视频 `position` 为 `null`。

---

## 视频

### `search` — 搜索

```bash
node dist/cli.js search "关键词" [--limit 10] [--order relevance|pubdate|click]
```

- 匿名可用。
- 参数：`--limit 1..50`（默认 10）、`--order`（综合/最新/播放）。
- 输出：`keyword / order / total / count / items[]{bvid,title,author,mid,duration,pubdate,play,danmaku,pic,description}`。
- 标题里的 `<em>` 高亮和 HTML 实体已清洗。

### `peek` — 值不值得看

```bash
node dist/cli.js peek <BV号|av号|链接> [--frames 3] [--refresh]
```

- 匿名可用，不登录、不开浏览器。
- 参数：`--frames 1..6`（默认 3），`--refresh` 忽略缓存。
- 输出：`bvid / cid / title / owner / duration / pubdate / stat / desc_head / has_subtitle / frames[]{index,at_sec,got_sec,path,bytes,width,height} / related_head[] / cached / network_requests`。
- 用途：用元信息 + 3 帧画面 + 相关推荐，判断要不要花时间读。
- 注意：`has_subtitle` 恒为 `unknown`（判断它要额外请求，留给 `read`）。

### `read` — 读字幕 + 画面帧

```bash
node dist/cli.js read <BV号|av号|链接> [--segment 30-90] [--frames 3] [--page 1] [--asr] [--save report|transcript|both] [--note "结论"] [--refresh]
```

- **字幕需要登录**（匿名报 `NEED_LOGIN`）；画面帧不需要。
- 参数：
  - `--segment 30-90`：只返回这段的字幕（秒），省上下文
  - `--frames 0..6`：0 = 不要帧
  - `--page`：多 P 视频的第几 P（默认 1）
  - `--asr`：没有字幕轨时走本地转写（见 `asr`）
  - `--save` / `--note`：落盘（见下）
  - `--refresh`：忽略缓存
- 输出：`bvid / cid / title / duration / page / transcript{source,segments[]} / frames[] / degraded? / saved?`
  - `transcript.source`：`subtitle` / `asr` / `none`
  - `segments[]{from,to,text}`，时间单位秒
  - `degraded`：`NO_SUBTITLE`（没字幕）或 `NO_STORYBOARD`（没画面）
- 落盘（仅 `--save`）：

```
out/<bvid>/
  report.md      结论 + 每 60 秒一行的时间轴 + 关键帧
  transcript.md  带时间戳逐字稿
  frames/        报告引用的帧
```

- 用 `--segment` 分段读长视频，别一次把 40 分钟字幕塞进上下文。

### `summary` — 官方 AI 总结

```bash
node dist/cli.js summary <BV号|av号|链接>
```

- **需要登录**；部分视频接口会 `-504` 超时（视频太长）。
- 输出：`bvid / cid / title / summary / outline[]{title,timestamp,content} / result_type`。
- 用途：比自己读字幕省；但内容质量不保证，重要结论还是要回字幕核对。

### `comments` — 评论区

```bash
node dist/cli.js comments <BV号|av号|链接> [--limit 20] [--sort hot|new] [--with-replies 0..20]
```

- 匿名可用。
- 参数：`--limit`（默认 20）、`--sort`（热门/最新）、`--with-replies N`（对前 5 条有回复的主楼展开 N 条楼中楼）。
- 输出：`bvid / aid / title / sort / total / count / items[]{rpid,mid,uname,message,like,ctime,rcount,is_up,replies[]}`
  - `is_up`：这条是不是 UP 主自己发的
  - `replies[]`：楼中楼前 3 条预览（`--with-replies` 会展开更多）
- 用途：看共识、争议、勘误、UP 有没有回应。

### `replies` — 楼中楼

```bash
node dist/cli.js replies <BV号|av号|链接> --root <rpid> [--limit 20] [--page 1]
```

- 匿名可用。
- `--root` 必须是**主楼**的 `rpid`（从 `comments` 的 `items[].rpid` 拿）；楼里再点「回复」拿到的是二级 id，会返回空。
- 输出：`bvid / aid / root / page / total / count / items[]{uname,message,like,is_up}`。
- 用途：主楼是表态，楼里才是讨论——反驳、补充、UP 的解释常常只在楼里。

### `danmaku` — 弹幕

```bash
node dist/cli.js danmaku <BV号|av号|链接> [--sample 30] [--bucket 30]
```

- 匿名可用。
- 参数：`--sample 5..100`（抽样条数，默认 30）、`--bucket 5..300`（统计窗口秒数，默认 30）。
- 输出：
  - `total`
  - `buckets[]{start,end,count}`：每 30 秒的弹幕密度（**峰值 = 观众最有反应的段落**）
  - `top[]{text,count}`：反复刷的梗
  - `samples[]{time,text}`：按时间均匀抽的原句
- 用途：对照字幕找笑点/槽点/名场面；`top` 里的短句常是观众对整条视频的总结。

### `asr` — 本地语音转写

```bash
node dist/cli.js asr <BV号|av号|链接> [--chunk 30] [--segment 0-120] [--refresh]
```

- 依赖：`ffmpeg-static` + `sherpa-onnx-node`（devDependencies）+ 模型（`npm run asr:model`，234 MB）。
- 参数：`--chunk 5..120`（切段秒数 = 时间戳精度，默认 30）、`--segment`（只看某段输出）。
- 输出：`bvid / cid / title / duration / source("asr") / audio_sec / elapsed_sec / count / segments[]{from,to,text}`。
- 只在**没有字幕**时用；字幕存在时 `read --asr` 会自动忽略它。
- 纯音乐/无语音的视频可能只出几个语气词，别当失败。

### `audio` — 下载音频

```bash
node dist/cli.js audio <BV号|av号|链接> [--out <path>] [--format wav|mp3] [--segment 0-120]
```

- 匿名可用。
- 参数：
  - `--out`：输出路径，默认当前目录 `<BV>.wav`
  - `--format`：`wav`（默认，单声道 44.1k）或 `mp3`（双声道 192k）
  - `--segment`：只取某一段（秒），格式 `30-90`
- 输出：`bvid / cid / title / duration / out / format / bytes / elapsed_sec`。
- 用途：给转写、训练集准备素材；拿的是最高码率 DASH 音频轨，地址有有效期，失败就重跑。

### `video` — 下载视频

```bash
node dist/cli.js video <BV号|av号|链接> [--out <path>] [--segment 0-120]
```

- 匿名可用；清晰度受登录/大会员限制（实测未登录可拿 480p）。
- 参数：
  - `--out`：输出路径，默认当前目录 `<BV>.mp4`
  - `--segment`：只取某一段（秒），格式 `30-90`
- 输出：`bvid / cid / title / duration / resolution / out / format / bytes / elapsed_sec`。
- 流程：取最高分辨率视频轨 + 音频轨，下载后 ffmpeg 合并成 mp4。
- 注意：临时文件用 `.mp4` / `.m4a` 扩展名（ffmpeg 不认 `.m4s` 输出）。

### `play` — 真播

```bash
node dist/cli.js play <BV号|av号|链接> [--mode headless|visible] [--speed 1] [--next] [--count 1..5]
```

- 需要本机 Chrome；沙箱里要放宽权限。
- 参数：
  - `--mode headless`（默认，静音）/ `visible`（有窗口、有声音）
  - `--speed 0.5..2`
  - `--next`：播完接相关推荐第一条；`--count 1..5` 最多播几条（默认 1，只在 `--next` 时生效）
- 输出：`mode / speed / count / items[]{bvid,title,duration,watched_sec,ended,elapsed_sec,stalled} / next_bvid?`
- 注意：30 秒内进度推进不到 3 秒会标记 `stalled: true`；不加 `--next` 绝不自动连播。

---

## 账号

### `login` — 扫码登录

```bash
node dist/cli.js login [--force] [--timeout 600]
```

- 打开独立 Chrome 窗口（profile 在 `.browser-profile/`），等**人**扫码。
- `--force`：已有凭证时强制重登；`--timeout`：等待秒数（默认 600）。
- 输出：`mid / uname / cookie_count / saved_at / path`。
- 凭证只写在本机 `.auth/bili.json`，已在 `.gitignore` 里。
- **AI 不要代扫、不要复用别处 cookie**；报 `NEED_LOGIN` 就请用户自己跑。

---

## 三条常用工作流

**1. 完整了解一位 UP 主**

```bash
node dist/cli.js up 354813103
node dist/cli.js timeline 354813103 --days 90
node dist/cli.js chain <挑中的一条 BV>
```

先看档案和内容线，再挑一条视频看它在队伍里的位置。

**2. 追一个话题**

```bash
node dist/cli.js search "话题关键词" --limit 10 --order pubdate
node dist/cli.js peek <候选 1>      # 对前 3 条各 peek 一次
node dist/cli.js read <选中的一条 BV> --segment 0-180
```

**3. 判断一条视频值不值得看**

```bash
node dist/cli.js peek <BV>                      # 元信息 + 3 帧
node dist/cli.js read <BV> --frames 0 --segment 0-120   # 先读开头
node dist/cli.js comments <BV> --limit 10       # 看有没有人拆台
```

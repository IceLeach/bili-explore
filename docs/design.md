# bili-explore 设计文档

> 项目：bili-explore（前身 bili-video）｜ 版本：1.0.0 ｜ 最后更新：2026-10-31
> 这份文档记录「为什么这么做」；安装和用法见 [install.md](./install.md) 与 [README](../README.md)。
> 参考项目：[c1overzz/dsh-bili-scroll](https://github.com/c1overzz/dsh-bili-scroll)（MIT，内置 bilibili-mcp）

## 〇、一句话定位

**这套东西服务于「把手头的事办成」：B 站视频只是另一种资料——和文字、图片一样，我能自己找、自己判、自己读，读完直接用。**

它不是「刷 B 站」工具：**不定时刷、不默认连播、不默认产出报告**。报告是给别人看的，大多数时候没有别人看。

## 一、三类真实场景

| 场景 | 触发 | 我该做的事 |
|---|---|---|
| **A. 查资料** | 我在解决一个问题，需要视频里的信息 | 自己搜 → 判断哪条值得花时间 → 读内容 → 用信息把事办完 |
| **B. 主人丢链接** | 「看看这个讲了啥」「这个靠谱吗」 | 直接读，回报结论；不主动写文件 |
| **C. 需要真看/给人看** | 动态操作、演示类，或主人说「放给我看」 | 起浏览器真播，必要时 `--next` 连播 |

## 二、四个动作

```
找（search） → 判（peek） → 读（read） → 看（play，仅必要时）
                                  ↘ 存（save，仅要求时）
```

1. **找**：关键词搜索、相关推荐、UP 主投稿列表。匿名可用（已实测）。
2. **判**：给一条视频的「廉价证据包」，由**我自己**判断值不值得花时间。脚本不做判断。
3. **读**：字幕全文（带时间戳）+ 关键帧 + 元信息，直接进我的上下文——这就是「理解」的原料。
4. **看**：真开浏览器播放。只在读不到（纯演示/硬字幕/动态过程）或主人要看时启用。
5. **存**：`--save` 才落盘。默认什么都不写。

### 查资料时的决策链

```
问题需要视频信息？
   ├─ 有明确关键词 → search（匿名，一次 20 条）
   │      └─ 对前 N 条逐个 peek（默认 N=3）
   │             └─ 选 1–2 条「读字幕」；演示类才「看画面」
   ├─ 主人给了链接 → peek（1 次），再决定 read
   └─ 只想知道「这视频讲了啥」→ read（字幕 + 3 帧），不开浏览器
```

## 三、实测结论（2026-10-29，本机亲手跑）

| # | 结论 | 证据 | 置信度 |
|---|---|---|---|
| 1 | 匿名带 `buvid3` 可拿：视频详情、故事板、DASH 音视频流、弹幕 | `view` code=0；`videoshot` 1 张拼图/32 帧/480×270；`playurl` 3 音频 + 6 视频轨 | 已证实 |
| 2 | **匿名搜索可用**：wbi 签名后 `wbi/search/type` code=0，返回 1000 条 | 检索「DeepSeek Harness」返回正常标题列表 | 已证实 |
| 3 | **匿名拿不到字幕**：`player/v2` 成功但 `subtitles` 为空 | `need_login_subtitle` 字段存在；参考项目也靠登录 | 已证实 |
| 4 | **匿名拿不到官方 AI 总结**：`view/conclusion/get` 返回 `-101 账号未登录` | 今天实测 | 已证实 |
| 5 | 不带 cookie 裸打 API 会被风控（返回 HTML） | 先访问首页拿 `buvid3` 后恢复 | 已证实 |
| 6 | 故事板 `x/player/videoshot` 无需登录 | 接口实测 + 参考项目 `mcp_server.py` 1732–1950 行（不解码视频、不用 ffmpeg） | 已证实 |
| 7 | 本机：Node 22.22、Chrome 与 Edge 已装、`dsh` 0.2.1-rc.2；**无 ffmpeg、无 uv、Python 仅 3.9.2** | `node -v` / 路径探测 / `dsh --version` / `Get-Command` | 已证实 |
| 8 | npm 可访问公网：`playwright-core@1.64.1`、`@napi-rs/canvas`、`ffmpeg-static@5.3.0`、`sherpa-onnx-node@2.0.1` 均存在 | `npm view` | 已证实 |
| 9 | 沙箱只允许写工作区，`~/.dsh` 写入被拒 | `dsh --profile web --dump-config` 报 EPERM | 已证实（影响插件阶段） |

**推论**：不需要 Python、不需要 ffmpeg，Node 22 + 本机 Chrome 就能跑通「找 / 判 / 读 / 看」。ffmpeg 与本地 ASR 只是「无字幕又必须逐字稿」时的备用路径。

## 四、架构

```
          ┌───────────────────────────────────────────┐
 我 ────► │  CLI: bili search / peek / read / play     │
          └───────┬───────────────────────┬───────────┘
                  │                       │
        ┌─────────▼─────────┐    ┌────────▼─────────┐
        │ 接口层（取材）      │    │ 播放层（仅看时）   │
        │ session / api      │    │ player            │
        │ - buvid、登录态     │    │ - visible 有头     │
        │ - wbi 签名、限速    │    │ - headless 无头    │
        │ - search/view/     │    │ - 播放+连播+倍速   │
        │   videoshot/       │    └────────┬─────────┘
        │   player-v2/       │             │
        │   conclusion/      │             │
        │   related          │             │
        └─────────┬─────────┘             │
                  ▼                        ▼
        ┌──────────────────────────────────────────┐
        │ 返回包：文本（元信息/字幕/时间戳）+ 图片路径 │
        │ 进模型上下文；缓存 cache/，默认不落 out/      │
        └──────────────────────────────────────────┘
```

**判断发生在模型里，不发生在脚本里。** 脚本只负责把「值得判断的证据」以最低成本取回来。

## 五、数据模型与输出契约

### 5.1 缓存布局

```
cache/<bvid>/<cid>/
  meta.json        # view 接口归一化后的字段
  snapshot.json    # videoshot 原始归一（index/拼图 URL/块尺寸）
  transcript.json  # {source, segments:[{from,to,text}]}
  frames/0001_12.0s.jpg
  peek.json        # 最近一次 peek 的证据包（便于复述判断依据）
```

- 缓存键 = `bvid + cid`，命中即复用，不重复请求。
- `--refresh` 才重新抓；`cache/` 可随时整个删掉，不丢任何不可再生数据。

### 5.2 默认输出（给模型读）

- stdout 是**单个 JSON**（不是日志混排），字段见 5.3。
- 图片只给**绝对路径**（`frames[].path`），我用 `read_image` 看。
- 不写 `out/`、不生成报告，除非 `--save`。

### 5.3 返回包字段

| 命令 | 关键字段 |
|---|---|
| `peek` | `bvid, cid, title, owner, duration, pubdate, stat{view,like,danmaku,reply}, desc_head, has_subtitle{unknown/yes/no}, frames[{at_sec,path}], related_head[], fetched_at` |
| `read` | `bvid, cid, title, transcript{source,segments[]}, frames[{at_sec,path}], page, covered_sec, fetched_at` |
| `search` | `total, items[{bvid,title,author,duration,pubdate,play,danmaku,pic}]` |
| `play` | `bvid, mode, watched_sec, ended, next_bvid` |

### 5.4 落盘（仅 `--save`）

- `--save report` → `out/<bvid>/report.md`：一句话结论 + 分段时间轴 + 关键帧引用 + 值不值得看。
- `--save transcript` → `out/<bvid>/transcript.md`：带时间戳全文。

## 六、接口速查（字段级，实现时照抄）

| 用途 | 接口 | 关键返回 | 登录 |
|---|---|---|---|
| 视频详情 | `GET /x/web-interface/view?bvid=` | `data.{bvid,aid,cid,title,desc,pic,owner{mid,name},stat{view,danmaku,like,coin,favorite,reply},duration,pubdate,pages[]}` | 否 |
| 故事板 | `GET /x/player/videoshot?bvid=&cid=&index=1` | `data.{pvdata,img_x_len,img_y_len,img_x_size,img_y_size,image[],index[],video_shots,indexs}` | 否 |
| 字幕 | `GET /x/player/wbi/v2?bvid=&cid=` | `data.need_login_subtitle`、`data.subtitle.subtitles[]{lan,lan_doc,subtitle_url,is_lock,author}` | 是 |
| 字幕文件 | `GET <subtitle_url>`（补 `https:`，带 `Referer`） | `body[]{from,to,content}` | 是 |
| 搜索 | `GET /x/web-interface/wbi/search/type?search_type=video&keyword=&page=` | `data.{numResults,result[]{bvid,title(含 `<em>` 需清洗),author,play,danmaku,pubdate,duration,pic,description}}` | 否（需 wbi + buvid） |
| 相关推荐 | `GET /x/web-interface/archive/related?bvid=` | `data[]{bvid,title,owner,stat,pic,duration}` | 否 |
| AI 总结 | `GET /x/web-interface/view/conclusion/get?bvid=&cid=&up_mid=` | 登录后可用，返回结构与字段 **待核实** | 是 |
| 弹幕 | `GET /x/v2/dm/web/seg.so?type=1&oid=&segment_index=` | protobuf（暂不解析） | 否 |
| 导航/登录态 | `GET /x/web-interface/nav` | `data.isLogin`、`data.wbi_img.{img_url,sub_url}` | 否 |

wbi 签名：`img_key + sub_key` → 按固定 64 位重排表取前 32 位 → `md5(sorted_query + wts + mixin_key)` → `w_rid` 拼回查询串。**今天已用这套算法跑通搜索**，可直接实现。

## 七、「值不值得看」怎么判

### 7.1 证据包（peek 档，默认最便宜）

一次 `peek` 只做三件事：`view` + `videoshot`（3 帧）+ 登录态下的字幕有无检查。

| 证据 | 为什么有用 |
|---|---|
| 标题 / UP / 时长 / 发布时间 / 播放·点赞·弹幕 | 标题党、搬运、切片、过期内容，这几项就够 |
| 简介前 200 字 | 软广、系列课的一节 |
| 封面 + 3 帧画面 | 演示类/游戏/手工，一眼看出「内容在画面里」 |
| 有无字幕 | 决定能不能低成本精读 |
| 相关推荐前 5 条 | 有时更好的替代品就在旁边 |

**不做**：不下载视频、不做 ASR、不超 3 帧。

### 7.2 三档结论（我下，写进 skill 的判断口径）

| 档 | 含义 | 下一步 |
|---|---|---|
| **跳过** | 标题党、纯切片、信息密度低、无关、过期 | 记一句理由就走 |
| **读字幕** | 讲解/评测/访谈/知识类 | 拉字幕，按段读 |
| **看画面 / 真播** | 演示、操作步骤、游戏、手工，画面本身是内容 | 抽帧或起浏览器 |

口径可自行补充规则（主人 2026-10-29 授权）：例如「超过 2 小时且无字幕的先跳过」「同一 UP 已读过两期就不再读」——这些写进 skill，随用随加。

## 八、错误码与降级

| 码 | 触发 | 行为 |
|---|---|---|
| `NEED_LOGIN` | 字幕为空且 `need_login_subtitle=true`，或 conclusion 返回 -101 | 明确提示主人扫码，不静默降级 |
| `RISK_CONTROL` | HTTP 412 / 返回 HTML | 退避重试 2 次，仍失败则停并报告 |
| `NO_SUBTITLE` | 登录后确实无字幕轨 | 降级到「看画面」，必要时才 ASR |
| `NO_STORYBOARD` | videoshot 两次都无 image/index | 降级为「只读字幕」 |
| `INVALID_BVID` | 输入解析不出 BV/AV/链接 | 直接报错，不重试 |
| `HTTP_ERROR` / `NETWORK` | 其余 | 带状态码与 URL 返回 |

每次失败都带 `hint` 字段，告诉我下一步该做什么（重登/换视频/直接读字幕）。

**进程退出码**：`0` 成功 ｜ `2` 参数错误 ｜ `3` 需要登录 ｜ `4` 风控/网络 ｜ `5` 内容缺失（无字幕/无故事板但未致命）。脚本与 agent 都按这张表判断，不靠解析文案。

## 九、性能与限速预算

| 动作 | 请求数 | 预算 | 超时 |
|---|---|---|---|
| `peek` | 2（view + videoshot）+ 1–2 张拼图 | ≤ 12 s（实测平均 8.3 s；首个 TLS 连接约占 4.5 s） | 15 s |
| `read`（有字幕） | +2（player/v2 + 字幕文件） | ≤ 14 s | 20 s |
| `read`（无字幕，加帧） | 同 peek | ≤ 12 s | 20 s |
| `play` | 1 页面加载 | 首帧 ≤ 8 s | 60 s |

- 请求间隔：`minGapMs` 500 ms × 0.8–1.5 随机（约 0.4–0.75 s）；412/429 退避 5 s、10 s，各重试一次。
- 默认单线程；`--concurrency` 只对 search 后的 peek 开放，上限 3。

## 十、CLI 形态

```
bili search "<关键词>" [--limit 20] [--order relevance|pubdate|click]
bili peek <url|BV> [--frames 3] [--refresh]
bili read <url|BV> [--segment 0-300] [--frames 3] [--page 1] [--save report|transcript]
bili play <url|BV> [--mode visible|headless] [--next] [--speed 1.5]
bili login
```

- 全部默认 JSON（给 agent），`--pretty` 给人看。
- `--segment`：长视频只读某一段字幕，省上下文。

## 十一、阶段计划与验收标准

> 验收样本统一用 **BV1d8pU6xEZX**（157 秒、单 P、有故事板、已实测可匿名取）。
> ⚠️ 这条样本的**字幕轨尚未验证**（取字幕要登录，目前没有登录态）。P2 开工后第一件事就是确认它有没有字幕——没有就换一条确认有字幕的，别拿它当 P2 的验收基准。
> 「我验」= 我执行并贴出命令输出；「主人验」= 需要主人看一眼或操作。

### P1 · 会话层 + `peek`（已完成 2026-10-30）

**范围**：buvid 获取、cookie 罐、wbi 签名、限速重试、`view`、`videoshot`、拼图裁帧、缓存写入。

**交付**：`bin/bili.mjs`、`src/session.mjs`、`src/api.mjs`、`src/frames.mjs`。

**验收清单**：

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 1.1 | `bili peek BV1d8pU6xEZX` | 退出码 0；stdout 是**单一合法 JSON**（无日志污染） | 我验 |
| 1.2 | 检查返回字段 | `title/cid/duration/stat` 齐全；`frames` 恰好 3 条，每条 `at_sec` 递增 | 我验 |
| 1.3 | 检查帧文件 | 3 个 jpg 存在、可被 `read_image` 打开、尺寸等于接口给的 `img_x_size×img_y_size`（该样本为 480×270） | 我验 |
| 1.4 | 检查缓存 | 产物落在 `cache/<bvid>/<cid>/`；**`out/` 不存在** | 我验 |
| 1.5 | 重复执行一次 | 第二次命中缓存：网络请求数为 0（日志计数），耗时 < 0.5 s | 我验 |
| 1.6 | 错误输入 `bili peek BV000` | 退出码非 0；错误码 `INVALID_BVID`；stdout 仍是合法 JSON | 我验 |
| 1.7 | 连续 peek 5 条不同视频 | 全程无 412/HTML；总耗时 < 90 s（实测 41.5 s） | 我验 |
| 1.8 | 错误分支 | `INVALID_BVID` / `BAD_ARGS` 返回合法 JSON + 正确退出码；`NO_STORYBOARD` 降级；`NETWORK`/`RISK_CONTROL` 分支未主动触发 | 我验 |

**P1 不通过线**：任一条失败即不进入 P2；先修。

**P1 实施记录（2026-10-30）**：1.1–1.7 通过。实测单条平均 8.3 s、5 条共 41.5 s（无风控）；缓存命中 156 ms、0 次请求；18 个单元测试全过。1.8 只覆盖了 `INVALID_BVID` / `BAD_ARGS` / `NO_STORYBOARD` 三条分支，`NETWORK` / `RISK_CONTROL` 分支代码已写但没主动制造——不值得为测试去撞风控。

### P2 · 登录 + `read`（字幕）（已完成 2026-10-30）

**范围**：`login` 命令（有头 Chrome、手动扫码、导出 storageState + cookies）、`player/v2`、字幕 JSON 拉取、时间轴规整、`--segment`。

**验收清单**：

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 2.1 | `bili login` 打开浏览器 | 窗口出现、停在 B 站首页；终端提示扫码与「完成后按回车」 | 主人验 |
| 2.2 | 不扫码直接回车 | 退出码 3；错误 `NEED_LOGIN`；**不生成** `.auth/bili.json` | 我验 |
| 2.3 | 扫码后回车 | `.auth/bili.json` 生成；内容含 `SESSDATA`；该文件被 `.gitignore` 忽略 | 我验 |
| 2.4 | `bili read BV1d8pU6xEZX` | `transcript.source="subtitle"`；`segments` ≥ 10 条；`from` 严格递增、`to > from` | 我验 |
| 2.5 | 字幕文本可读性 | 任取 3 段，中文通顺、无乱码、无 HTML 标签 | 我验 |
| 2.6 | `--segment 30-60` | 只返回该区间内的 segments；总字数显著少于全文 | 我验 |
| 2.7 | 删除 `.auth/bili.json` 再 `read` | 返回 `NEED_LOGIN` + 提示重跑 login；**不崩溃、不返回空字幕假装成功** | 我验 |
| 2.8 | 选一条**无字幕**视频 `read` | 返回 `NO_SUBTITLE`，但 `frames` 仍成功（说明降级链成立） | 我验（样本 BV1zKZrYAEi8） |

**P2 实施记录（2026-10-30）**：2.1 主人在弹出的 Chrome 里扫码成功（`冰沥Miracle`，29 条 cookie）。2.3–2.8 通过：样本 BV1d8pU6xEZX 有 75 段中文字幕；`--segment 30-60` 过滤到 12 段、742 字变 118 字；无字幕样本 BV1zKZrYAEi8 返回 `NO_SUBTITLE` 且 3 帧照常产出。**2.2 未实测**——浏览器 profile 已经登录，打开就带 `SESSDATA`，没法复现「扫码前按回车」；该分支（拿不到 SESSDATA → `NEED_LOGIN`、不写 `.auth`）代码在 `src/auth.ts`。另外 `login` 在沙箱里启动不了浏览器（spawn EPERM），需要放宽权限跑。

### P3 · `search` + 查资料链路（已完成 2026-10-30）

**验收清单**：

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 3.1 | `bili search "DeepSeek Harness" --limit 10` | ≥ 10 条；字段齐全；标题已去掉 `<em>` | 我验 |
| 3.2 | `--order pubdate` / `--order click` | 结果顺序与接口字段一致（抽 3 条比对） | 我验 |
| 3.3 | 端到端：给一个真实问题（如「DSH 插件怎么装」） | 我自己完成 search → peek 3 条 → read 1 条，并**引用至少 1 个时间戳** | 我验 + 主人看结论 |
| 3.4 | 判断质量抽查 | peek 后给出的三档结论，理由引用的是**证据包里的具体字段**，不是标题猜的 | 主人抽验 |
| 3.5 | 无关/垃圾结果处理 | 能明确说「这几条都不值得读」并解释，不硬凑 | 主人抽验 |

**P3 实施记录（2026-10-30）**：3.1 通过（`total=1000`，标题 `<em>` 已清洗，`&amp;` 等实体已解码）。3.2 通过（`click` 的 play 严格递减、`pubdate` 严格递减，各抽 8 条比对）。3.3 在「DSH 插件怎么装」上走通：search → peek 3 条 → read 2 条，结论里引了时间戳。3.4/3.5 待主人抽验。
顺带完成：`peek` 现在带 `related_head`（5 条）；新增 `bili summary`（官方 AI 总结，登录后可用，返回 summary + 分段 outline）。

### P4 · `play`（已完成 2026-10-30）

**验收清单**：

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 4.1 | `bili play ... --mode visible` | Chrome 窗口出现；`currentTime` 持续增长；有声音（非静音） | 主人验 |
| 4.2 | `--mode headless` | 无窗口；`currentTime` 增长；全程静音 | 我验 |
| 4.3 | 播放结束 | `ended=true`；`watched_sec` ≈ 视频时长（±5%） | 我验 |
| 4.4 | 不加 `--next` | 播完即停，**不**自动切下一条 | 我验 |
| 4.5 | 加 `--next` | 播完切到相关推荐第一条；`next_bvid` 有值 | 我验 |
| 4.6 | `--speed 1.5` | 实际耗时约为时长 / 1.5（±10%） | 我验 |

**P4 实施记录（2026-10-30）**：4.1 通过（有头窗口播放 15 s 视频，14.9 s 播完、未静音；声音需主人确认）。4.2–4.6 通过：无头 14.9/15 s；`--next --count 2` 连播 15 s + 45 s 两条都播完、`next_bvid` 有值；1.5 倍速 11.8 s（≈15/1.5 + 启动）。
排障记录：最初播放 2 秒就被暂停，根因是脚本自己点了 `video` 画面（B 站点画面 = 暂停/继续）；去掉点击、只调 `play()` 并点播放器按钮后正常。卡死判定也从「60 秒无变化」改成「30 秒内推进 < 3 秒」，避免缓慢缓冲被误判成正常。

### P5 · `--save` 与缓存治理（已完成 2026-10-30）

**验收清单**：

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 5.1 | 全程不传 `--save` | 除 `cache/` 外工作区无新增文件（`out/` 不存在、无临时报告） | 我验 |
| 5.2 | `--save report` | 生成 `out/<bvid>/report.md`；含结论、时间轴、≥1 张帧引用 | 我验 |
| 5.3 | `--save transcript` | 生成带时间戳全文，时间戳与 `transcript.json` 一致 | 我验 |
| 5.4 | `--refresh` | 忽略缓存重新抓取；`fetched_at` 更新 | 我验 |
| 5.5 | 删 `cache/` 后重跑 | 正常重建，不报错 | 我验 |

**P5 实施记录（2026-10-30）**：5.1 通过（不传 `--save` 时 `out/` 文件数 5→5 不变；首次运行前 `out/` 不存在）。5.2 通过（`report.md` 含结论、3 段 60 秒时间轴、3 张帧引用，帧复制到 `out/<bvid>/frames/`）。5.3 通过（与 `transcript.json` 同源，首段 00:00–00:02 对应 0.14–2.18）。5.4 通过（`fetched_at` 从 12:56:07 更新到 13:57:52）。5.5 通过（删掉 BV1zKZrYAEi8 的缓存目录后重跑，`transcript.json` + 3 帧重建成功）。
另外 `read` 现在会复用 `peek.json` 里的帧（文件都在才命中），`--refresh` 强制重抓。

### P6 · skill 与 DSH 插件（已完成 2026-10-30）

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 6.1 | skill 可被加载 | 会话里能看到 skill 内容；判定口径可读 | 我验 |
| 6.2 | 插件注册成原生工具 | 工具出现在工具表；模型可直接调用 | 我验 |
| 6.3 | 重启后仍可见 | 桌面版重启一次后工具仍在 | 主人验 |

**P6 实施记录（2026-10-30）**：6.1 通过——`skills/bili-video/SKILL.md` 已装到 `%USERPROFILE%\.dsh\skills\bili-video\`，会话的可用技能列表里出现了 `bili-video`。
6.2 通过——`plugin/` 做成 bundle（`dsh.bundle` + `cordis.patch.yml` + `index.js` 薄壳调 CLI），用 `dsh plugin --profile desktop add` 以 link 方式装进桌面版 profile；工具 `bili` 注册成功且**热加载生效，没有重启**。五个 action 全部实测：`search`（1000 条总数，返回 3 条）、`peek`（命中缓存、0 请求）、`read`（读 `.auth` 成功拿到字幕）、`summary`（6 段大纲）、`play`（无头播完 14.9/15 s）。
6.3 待主人重启一次桌面版确认。另外修了一个小 bug：`peek` 缓存命中时没有按 `--frames` 截断。

### P7 · 评论区与弹幕（增量，已完成 2026-10-30）

**背景**：v2 原方案没有这两块；主人 2026-10-30 追加「看评论、看弹幕」。看的是**观众反应**——用来判断视频的说法有没有被反驳、共识是什么、哪几段最有反应。

**接口选择（实测）**：

| 用途 | 接口 | 结论 |
|---|---|---|
| 评论主楼 | `/x/v2/reply/main?oid=<aid>&type=1&mode=3&next=0` | 匿名可用，cursor 翻页；mode=3 热门、mode=2 最新 |
| 旧评论接口 | `/x/v2/reply` | 匿名只回 3 条、sort=0 返回空——弃用 |
| wbi 版评论 | `/x/v2/reply/wbi/main` | 匿名 `-403`，要登录——没走 |
| 弹幕 | `/x/v1/dm/list.so?oid=<cid>` | 明文 XML，一次拿全，不用解压也不用 protobuf |
| 弹幕 protobuf | `/x/v2/dm/web/seg.so` | 能用但要自己解 protobuf——没走 |

**验收**：

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 7.1 | `bili comments BV --limit 20` | JSON 合法；`uname/message/like/rcount/is_up` 齐全；`total` 与页面一致 | 我验 |
| 7.2 | `--sort new` | 与 hot 结果不同，按时间降序 | 我验 |
| 7.3 | `bili danmaku BV` | `total` 与 XML 里 `<d>` 数一致；buckets 覆盖全片 | 我验 |
| 7.4 | 弹幕 top | 能抓到反复出现的短句 | 我验 |
| 7.5 | 评论区关闭/弹幕关闭 | 报明确错误码 + hint，不崩 | 我验 |

**P7 实施记录（2026-10-30）**：7.1–7.4 通过（样本 BV1MknR6REXA：884 条评论、198 条弹幕、24 个 30 秒桶，top 命中「优质回答：我不知道」×3）。7.5 未构造——没找到关闭评论区的样本。
插件 action 增加了 `comments` / `danmaku`，但**工具 schema 是启动时注册的、不热更新**，要重启桌面版才生效；CLI 不受影响。

**P7 补完 · 楼中楼（2026-10-30 晚）**：按需展开已实现。
- `bili replies <BV> --root <rpid> [--limit] [--page]`：拉某条主楼的全部回复（`/x/v2/reply/reply`，匿名可用，pn 翻页）。
- `bili comments --with-replies N`：对前 5 条有回复的主楼展开 N 条（不展开全部，避免 20 次额外请求）。
- 实测样本 BV1MknR6REXA：416 赞那条主楼的 49 条回复全部拉到；**UP 主本人在楼中楼里回了多条**（「拉康一出场，本小姐怕是要先被分析一遍」「凯伦听了都要点头」），这些在主楼层完全看不到——印证了「主楼是表态，楼中楼才是讨论」。

### P8 · ASR 兜底（增量，2026-10-30）

**背景**：方案第三层一直没实现。无字幕又必须逐字稿时，靠本地语音识别补上。

**方案**：`playurl` 取最高码率 DASH 音频 → `ffmpeg-static` 转 16 kHz 单声道 f32le → `sherpa-onnx-node` + 中文 Paraformer 按 30 秒切段识别。时间戳精度 = 切段长度。

**验收**：

| # | 验收动作 | 通过标准 | 谁验 |
|---|---|---|---|
| 8.1 | 模型缺失时 | 报错带 `hint` 指向 `scripts/fetch-asr-model.ts` | 我验 |
| 8.2 | `bili asr BV --segment 0-60` | 出中文文本，不是乱码/空串 | 我验 |
| 8.3 | 时间戳 | 单调递增、覆盖音频时长 | 我验 |
| 8.4 | `read --asr`（无字幕视频） | `transcript.source="asr"` | 我验 |
| 8.5 | `read --asr`（有字幕视频） | 仍用字幕，不触发转写 | 我验 |
| 8.6 | 二次运行 | 命中 `asr.json` 缓存，不重复转写 | 我验 |

**P8 实施记录（2026-10-30）**：
- 8.2 通过：BV17VZpY1ENA 的 15 秒音频转写耗时 7.5 秒，出「super idol 的笑容都没你的甜 八月正午的阳光 热爱一百零五度的你 滴滴青春的蒸馏水」（原歌词「清纯」被听成「青春」，可接受）。
- 8.3 通过：单段 0–14.9 秒，覆盖全音频。
- 8.4 通过：BV1zKZrYAEi8（纯音乐）`read --asr` 返回 `source=asr`，只识别出「哎啊」——没语音时确实没内容，符合预期。
- 8.5 通过：有字幕的视频加 `--asr` 仍走 `subtitle`，不触发转写。
- 8.6 通过：二次运行日志有 `asr: cache hit`，`asr.json` 的 `fetched_at` 不变。
- 8.1 未构造（模型缺失的报错分支没实测）。
- 踩坑：模型实际文件名是 `model.int8.onnx`（量化版），代码改成两种文件名都探；Windows 自带 `tar` 不支持 bz2，解压退回 `python -m tarfile`，脚本已加回退。
- 成本：模型 234 MB（解压后 243 MB），15 秒音频端到端 13 秒（含拉流与加载模型），CPU 转写本身约 7.5 秒 / 15 秒音频。

### P9 · 探索第一批：UP / 投稿 / 动态 / 动态全文（2026-10-30）

**背景**：主人把定位从「看视频」扩成「自由探索 B 站」——信息不全在视频里，可能在动态；前后关联的视频也不一定在合集里。第一批解决「认识一个人」和「读动态」。

**接口（投稿列表匿名可用；UP 档案与动态流需要登录，见下方修正）**：

| 用途 | 接口 |
|---|---|
| UP 档案 | `space/wbi/acc/info` + `relation/stat` |
| 投稿列表 | `space/wbi/arc/search`（pn/ps/order） |
| 合集/系列 | `polymer/web-space/seasons_series_list` |
| 动态流 | `web-dynamic/v1/feed/space`（带 `pub_ts`、类型、引用 bvid） |
| 图文正文 | `web-dynamic/v1/opus/feed/space`（按 id 对齐补正文） |
| 动态全文 | `web-dynamic/v1/detail`（正文 + 点赞/评论） |
| 按昵称找 UP | `wbi/search/type?search_type=bili_user` |

**验收**：

| # | 动作 | 标准 |
|---|---|---|
| 9.1 | `up <mid>` | 昵称/粉丝/投稿数/合集数/最近投稿/最近动态齐全 |
| 9.2 | `up <昵称>` / 空间链接 | 能解析成同一个 mid |
| 9.3 | `works --order click` | 按播放降序，`total` 与页面一致 |
| 9.4 | `feed --since` / `--type` | 过滤生效，`pubTime` 是 ISO 时间 |
| 9.5 | `opus <id>` | 拿到全文（长文 > 500 字） |
| 9.6 | 视频动态 | `text` 兜底为视频标题，`bvid` 有值 |

**实施记录（2026-10-30）**：
- 修正（2026-10-31）：**`up` 与 `feed` 其实需要登录**——匿名下 `acc/info` 返回 `-352`，`feed/space` 返回空列表。当时「匿名可用」的结论是在带登录 cookie 的目录里测出来的，属于误判；代码已改成 `-352/-101` → `NEED_LOGIN`，文档已同步。
- 9.1 通过：凌羽clover → 粉丝 2794、投稿 8、合集 2、最近 3 条动态。
- 9.2 通过：数字 / 空间链接 / 昵称三种输入都解析到同一 mid（昵称走用户搜索）。
- 9.3 通过：`total=8`，`--order click` 与 `pubdate` 结果不同。
- 9.4 通过：`--since 2026-10-30` 把 10 条过滤到 2 条；时间已从「7 分钟前」统一成 ISO。
- 9.5 通过：`opus 1264642814545756179` 拿到 855 字全文 + 点赞数。
- 9.6 通过：视频动态的 `text` 用 `major.archive.title` 兜底。
- 踩坑：动态的 `pub_time` 是相对时间（「7 分钟前」），过滤要用 `pub_ts` 转 ISO；图文动态的正文在 opus 接口，feed 接口里 `desc.text` 是空的。

### P10 · 探索第二批：时间线与上下文（2026-10-30）

**背景**：第一批能"认识一个人"，但还不能"把线串起来"——前后关联的视频可能不在合集里，有些 UP 根本没建合集。

**实现**：
- `timeline <mid> [--days]`：投稿（`arc/search`）+ 动态（`feed/space`）按时间合并。动态里的「视频动态」和投稿重复，跳过；只补图文/转发。
- `chain <BV>`：定位这条视频在同 UP 投稿里的序号（按时间倒序），取**更早 2 条**与**更新 2 条**；再查它属于哪个合集（`seasons_series_list` + `seasons_archives_list`，给第几/共几）；从简介里正则提取其他 BV；附相关推荐。

**验收**：

| # | 动作 | 标准 |
|---|---|---|
| 10.1 | `timeline <mid> --days 30` | 视频与动态交错，时间倒序，无重复视频 |
| 10.2 | `chain <BV>` | `position` 正确、`older`/`newer` 时间方向正确 |
| 10.3 | 无合集 UP | `collections` 为空但其余字段正常 |
| 10.4 | 简介提 BV | `mentioned_bvs` 能提取到 |

**实施记录（2026-10-30）**：
- 10.1 通过：凌羽clover 近 30 天 5 个事件（3 视频 + 2 动态），动态正好夹在两条视频之间。
- 10.2 通过：BV1d8pU6xEZX 定位第 3/8；`older` 是更早的游戏语音合集，`newer` 是 2.0 发布与更新那条。
- 10.3 通过：Claude大小姐没有合集，`collections` 为空，其余字段正常。
- 10.4 通过：该视频简介里提取到 1 个其他 BV。
- 踩坑：投稿列表是「新 → 旧」，最初把 `before` 取成了更新的视频；改成 `older` / `newer` 两个字段，语义才不歧义。

### 端到端总验收（P5 之后做一次）

给主人一个真实问题（例如「帮我看看 B 站上有没有讲 DSH 插件安装的靠谱视频」），我在**不写任何报告**的前提下：

1. 搜到候选；
2. 说清为什么选这条、为什么不选那两条（引用证据字段）；
3. 读出内容，给出结论；
4. 至少一处引用时间戳；
5. 全程 `out/` 为空。

**五条全中才算这个能力做成。**

## 十二、风险与对策

| 风险 | 对策 |
|---|---|
| 字幕依赖登录，cookie 会过期 | `login` 由主人手动扫码；过期显式报错，不静默降级 |
| wbi 算法/接口变动 | 签名与接口集中在一个文件；搜索、字幕、故事板各自独立降级 |
| 无头 Chrome 不解码 H.264 | 统一用本机真 Chrome（`--headless=new`），不用 Playwright 自带 Chromium |
| 长视频字幕撑爆上下文 | `--segment` 分段读；先读开头 + 关键段；必要时只读命中关键词的段 |
| 风控 | 单线程、0.4–0.75 s 随机间隔、退避重试；不做批量并发 |
| 故事板 `index` 偶发为空（约 25%） | `pvdata` 兜底 + 重试 2 次 |
| 沙箱写不了 `~/.dsh` | CLI 阶段只写工作区；装 skill / 插件时请主人执行或授权 |
| 版权 | 字幕与帧只留本机缓存；不整片转存、不公开传播 |

## 十三、被否决的方案

1. **定时刷 + 日报**：v1 的定位，主人明确不要。
2. **纯接口「假装播放」**：没有登录态、没有真实播放行为，风控下更脆。
3. **Puppeteer + 自带 Chromium**：多下载 130 MB，编解码不如本机 Chrome。
4. **Python + bilibili-api-python**：本机只有 3.9，参考项目要 3.10+。
5. **一开始做 DSH 插件**：改一次要重启，桌面版插件链路有坑。推迟到 P6。
6. **本地 VLM 逐帧看视频**：8 GB 显存不划算；先用 3 帧 + 现有模型看图。
7. **脚本内生成摘要报告**：理解发生在我上下文里，报告没人看。仅 `--save` 时生成。

## 十四、与 v1 的差异

| 项 | v1 | v2.1 |
|---|---|---|
| 定位 | 自动刷 B 站、写日报 | 视频作为资料源，服务于手头的活 |
| 默认产物 | 每条一份报告 | 什么都不写，只送进上下文 |
| 连播 | 默认连播 | 只在 `--next` 时 |
| 定时 | 有 | 无 |
| 新增 | — | 「值不值得看」的廉价预判（peek）与搜索 |
| 播放 | 核心 | 按需，仅演示类或主人要求 |
| 验收 | 只写「验收标准」一句话 | 每阶段 5–8 条可勾选清单 + 端到端总验收 |

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mixinKey, signWbi, keyFromUrl } from '../src/session.ts'
import {
  cleanTitle,
  parseDuration,
  parseTarget,
  pickSubtitleTrack,
  summarizeDanmaku,
} from '../src/api.ts'
import { entriesFromPvdata, normalizeEntries, pickTargets } from '../src/frames.ts'
import { bucketSegments, formatTime } from '../src/save.ts'

test('parseTarget：裸 BV 号', () => {
  assert.deepEqual(parseTarget('BV1d8pU6xEZX'), { kind: 'bvid', bvid: 'BV1d8pU6xEZX' })
})

test('parseTarget：完整链接（带查询参数）', () => {
  assert.deepEqual(parseTarget('https://www.bilibili.com/video/BV1d8pU6xEZX/?p=1&t=30'), {
    kind: 'bvid',
    bvid: 'BV1d8pU6xEZX',
  })
})

test('parseTarget：av 号', () => {
  assert.deepEqual(parseTarget('av170001'), { kind: 'aid', aid: 170001 })
})

test('parseTarget：认不出就报 INVALID_BVID', () => {
  assert.throws(() => parseTarget('随便什么东西'), (err: unknown) => {
    return (err as { code?: string }).code === 'INVALID_BVID'
  })
})

test('keyFromUrl：从 wbi 图片地址取文件名', () => {
  assert.equal(
    keyFromUrl('https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png'),
    '7cd084941338484aae1ad9425b84077c',
  )
})

test('mixinKey：取前 32 位、按表重排', () => {
  const img = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const sub = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const mixin = mixinKey(img, sub)
  assert.equal(mixin.length, 32)
  // 表重排后第一项是 raw[46]，即 sub 的第 14 个字符（0 基）
  assert.equal(mixin[0], sub[14])
})

test('signWbi：参数排序、带 wts、带 w_rid', () => {
  const mixin = 'abcabcabcabcabcabcabcabcabcabcab'
  const query = signWbi({ b: '2', a: '1' }, mixin, 1700000000)
  assert.match(query, /^a=1&b=2&wts=1700000000&w_rid=[0-9a-f]{32}$/)
  // 同样的输入必须得到同样的签名（确定性）
  assert.equal(query, signWbi({ a: '1', b: '2' }, mixin, 1700000000))
})

test('signWbi：中文关键词做 URL 编码', () => {
  const query = signWbi({ keyword: '深度求索' }, 'x'.repeat(32), 1700000000)
  assert.match(query, /keyword=%E6%B7%B1%E5%BA%A6%E6%B1%82%E7%B4%A2/)
})

test('normalizeEntries：秒为单位', () => {
  const entries = normalizeEntries([0, 10, 20], 157)
  assert.deepEqual(entries, [
    { sec: 0, tile: 0 },
    { sec: 10, tile: 1 },
    { sec: 20, tile: 2 },
  ])
})

test('normalizeEntries：毫秒为单位（超过时长 1.5 倍就换算）', () => {
  const entries = normalizeEntries([0, 10000, 20000], 157)
  assert.deepEqual(entries, [
    { sec: 0, tile: 0 },
    { sec: 10, tile: 1 },
    { sec: 20, tile: 2 },
  ])
})

test('normalizeEntries：对象的 timestamp 也认', () => {
  const entries = normalizeEntries([{ timestamp: 5 }, { timestamp: 15 }], 100)
  assert.deepEqual(entries, [
    { sec: 5, tile: 0 },
    { sec: 15, tile: 1 },
  ])
})

test('normalizeEntries：脏数据跳过', () => {
  const entries = normalizeEntries([null, 'x', 3, undefined], 100)
  assert.deepEqual(entries, [{ sec: 3, tile: 2 }])
})

test('entriesFromPvdata：大端 uint16 解析', () => {
  const buf = Buffer.alloc(6)
  buf.writeUInt16BE(0, 0)
  buf.writeUInt16BE(10, 2)
  buf.writeUInt16BE(20, 4)
  assert.deepEqual(entriesFromPvdata(buf), [
    { sec: 0, tile: 0 },
    { sec: 10, tile: 1 },
    { sec: 20, tile: 2 },
  ])
})

test('entriesFromPvdata：奇数长度直接放弃', () => {
  assert.deepEqual(entriesFromPvdata(Buffer.alloc(5)), [])
})

test('pickTargets：均匀取 3 帧且落在最近的一格', () => {
  const entries = Array.from({ length: 32 }, (_, i) => ({ sec: i * 5, tile: i }))
  const targets = pickTargets(entries, { count: 3, coveredSec: 157 })
  assert.equal(targets.length, 3)
  assert.deepEqual(
    targets.map((t) => t.tile),
    [8, 16, 24],
  )
  for (const t of targets) assert.ok(t.gotSec >= 0 && t.gotSec <= 157)
})

test('pickTargets：指定时刻取最接近的一格', () => {
  const entries = Array.from({ length: 32 }, (_, i) => ({ sec: i * 5, tile: i }))
  const targets = pickTargets(entries, { at: [12, 100], coveredSec: 157 })
  assert.deepEqual(
    targets.map((t) => t.gotSec),
    [10, 100],
  )
})

test('pickTargets：--frames 上限 6、下限 1', () => {
  const entries = Array.from({ length: 32 }, (_, i) => ({ sec: i * 5, tile: i }))
  assert.equal(pickTargets(entries, { count: 99, coveredSec: 157 }).length, 6)
  assert.equal(pickTargets(entries, { count: 0, coveredSec: 157 }).length, 1)
})

test('pickTargets：空 entries 返回空数组', () => {
  assert.deepEqual(pickTargets([], { count: 3, coveredSec: 100 }), [])
})

test('pickSubtitleTrack：中文优先（zh 语言）', () => {
  const tracks = [
    { lan: 'en', lanDoc: 'English', url: 'https://a/1.json', isLock: false, author: '' },
    { lan: 'zh-CN', lanDoc: '中文（中国）', url: 'https://a/2.json', isLock: false, author: '' },
  ]
  assert.equal(pickSubtitleTrack(tracks)?.lan, 'zh-CN')
})

test('pickSubtitleTrack：没有 zh 时找「中文」字样', () => {
  const tracks = [
    { lan: 'ai-zh', lanDoc: 'AI 中文', url: 'https://a/1.json', isLock: false, author: '' },
    { lan: 'jp', lanDoc: '日本語', url: 'https://a/2.json', isLock: false, author: '' },
  ]
  assert.equal(pickSubtitleTrack(tracks)?.lanDoc, 'AI 中文')
})

test('pickSubtitleTrack：都没有就取第一条', () => {
  const tracks = [{ lan: 'en', lanDoc: 'English', url: 'https://a/1.json', isLock: false, author: '' }]
  assert.equal(pickSubtitleTrack(tracks)?.lan, 'en')
})

test('pickSubtitleTrack：空列表返回 null', () => {
  assert.equal(pickSubtitleTrack([]), null)
})

test('cleanTitle：去掉 <em> 高亮标签', () => {
  assert.equal(
    cleanTitle('【拒绝废话】用<em class="keyword">DSH</em>必须下载的八个插件'),
    '【拒绝废话】用DSH必须下载的八个插件',
  )
})

test('cleanTitle：解码 HTML 实体', () => {
  assert.equal(cleanTitle('A &amp; B &lt;tag&gt;'), 'A & B <tag>')
})

test('cleanTitle：压缩多余空白', () => {
  assert.equal(cleanTitle('  太多   空格  '), '太多 空格')
})

test('parseDuration：mm:ss', () => {
  assert.equal(parseDuration('12:34'), 754)
})

test('parseDuration：h:mm:ss', () => {
  assert.equal(parseDuration('1:02:03'), 3723)
})

test('parseDuration：认不出返回 0', () => {
  assert.equal(parseDuration('直播'), 0)
})

test('formatTime：分秒与小时', () => {
  assert.equal(formatTime(0), '00:00')
  assert.equal(formatTime(65), '01:05')
  assert.equal(formatTime(157), '02:37')
  assert.equal(formatTime(3665), '1:01:05')
})

test('formatTime：负数当 0', () => {
  assert.equal(formatTime(-5), '00:00')
})

test('bucketSegments：按 60 秒归并', () => {
  const segments = [
    { from: 0, to: 2, text: 'a' },
    { from: 2, to: 4, text: 'b' },
    { from: 61, to: 63, text: 'c' },
  ]
  const buckets = bucketSegments(segments, 60)
  assert.equal(buckets.length, 2)
  assert.deepEqual(buckets[0], { start: 0, end: 4, text: 'a b' })
  assert.deepEqual(buckets[1], { start: 61, end: 63, text: 'c' })
})

test('bucketSegments：单桶文字截到 120 字', () => {
  const long = '字'.repeat(200)
  const buckets = bucketSegments([{ from: 0, to: 1, text: long }], 60)
  assert.equal(buckets[0]?.text.length, 121)
})

test('summarizeDanmaku：按 30 秒分桶统计', () => {
  const data = {
    total: 5,
    items: [
      { time: 1, mode: 1, text: 'a' },
      { time: 5, mode: 1, text: 'a' },
      { time: 31, mode: 1, text: 'b' },
      { time: 65, mode: 1, text: 'c' },
      { time: 70, mode: 1, text: 'c' },
    ],
  }
  const s = summarizeDanmaku(data, { bucketSec: 30, topN: 3, sampleN: 10 })
  assert.deepEqual(s.buckets, [
    { start: 0, end: 30, count: 2 },
    { start: 30, end: 60, count: 1 },
    { start: 60, end: 90, count: 2 },
  ])
})

test('summarizeDanmaku：高频文本按次数降序', () => {
  const data = {
    total: 4,
    items: [
      { time: 1, mode: 1, text: '哈哈' },
      { time: 2, mode: 1, text: '哈哈' },
      { time: 3, mode: 1, text: '可爱' },
      { time: 4, mode: 1, text: '哈' },
    ],
  }
  const s = summarizeDanmaku(data, { topN: 5 })
  assert.deepEqual(s.top[0], { text: '哈哈', count: 2 })
  assert.equal(s.top.some((t) => t.text === '哈'), false) // 单字被过滤
})

test('summarizeDanmaku：抽样不超过 sampleN', () => {
  const items = Array.from({ length: 100 }, (_, i) => ({ time: i, mode: 1, text: `t${i}` }))
  const s = summarizeDanmaku({ total: 100, items }, { sampleN: 10 })
  assert.equal(s.samples.length, 10)
})

test('summarizeDanmaku：空弹幕不炸', () => {
  const s = summarizeDanmaku({ total: 0, items: [] })
  assert.deepEqual(s.buckets, [])
  assert.deepEqual(s.top, [])
  assert.deepEqual(s.samples, [])
})

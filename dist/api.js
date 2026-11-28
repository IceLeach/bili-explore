import { BiliError } from "./errors.js";
/** 支持裸 BV 号、av 号、完整/半截链接。 */
export function parseTarget(input) {
    const text = input.trim();
    const bv = text.match(/BV([0-9A-Za-z]{10})/);
    if (bv)
        return { kind: 'bvid', bvid: `BV${bv[1]}` };
    const av = text.match(/av(\d+)/i);
    if (av?.[1])
        return { kind: 'aid', aid: Number(av[1]) };
    throw new BiliError('INVALID_BVID', `认不出这是哪条视频：${input}`, {
        hint: '给完整的 BV 号、av 号或视频链接，例如 BV1d8pU6xEZX',
    });
}
function num(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
export async function fetchView(session, target) {
    const query = target.kind === 'bvid' ? `bvid=${encodeURIComponent(target.bvid)}` : `aid=${target.aid}`;
    const res = await session.json(`https://api.bilibili.com/x/web-interface/view?${query}`);
    const data = res.data;
    if (res.code !== 0 || !data) {
        throw new BiliError('INVALID_BVID', `取视频信息失败：${res.message}（code=${res.code}）`, {
            hint: '确认 BV 号存在、视频没有被删除或设为私密',
        });
    }
    return {
        bvid: data.bvid,
        aid: data.aid,
        cid: data.cid,
        title: data.title,
        desc: data.desc,
        pic: data.pic,
        duration: num(data.duration),
        pubdate: num(data.pubdate),
        owner: {
            mid: num(data.owner?.mid),
            name: data.owner?.name ?? '',
            face: data.owner?.face ?? '',
        },
        stat: {
            view: num(data.stat?.view),
            danmaku: num(data.stat?.danmaku),
            like: num(data.stat?.like),
            coin: num(data.stat?.coin),
            favorite: num(data.stat?.favorite),
            share: num(data.stat?.share),
            reply: num(data.stat?.reply),
        },
        pages: (data.pages ?? []).map((p) => ({
            cid: num(p.cid),
            page: num(p.page),
            part: p.part ?? '',
            duration: num(p.duration),
        })),
    };
}
function fullUrl(url) {
    if (url.startsWith('//'))
        return `https:${url}`;
    return url;
}
export async function fetchVideoshot(session, bvid, cid) {
    const url = `https://api.bilibili.com/x/player/videoshot?bvid=${encodeURIComponent(bvid)}&cid=${cid}&index=1`;
    const res = await session.json(url);
    const data = res.data;
    if (res.code !== 0 || !data) {
        throw new BiliError('NO_STORYBOARD', `取不到故事板：${res.message}（code=${res.code}）`, {
            hint: '这条视频可能没有故事板；可以只读字幕（P2 之后）',
        });
    }
    return normalizeVideoshot(data);
}
export function normalizeVideoshot(data) {
    return {
        images: (data.image ?? []).map(fullUrl),
        timestamps: [],
        rawIndex: data.index ?? data.indexs ?? [],
        pvdata: data.pvdata ? fullUrl(data.pvdata) : '',
        tileWidth: num(data.img_x_size) || 480,
        tileHeight: num(data.img_y_size) || 270,
        cols: num(data.img_x_len) || 0,
        rows: num(data.img_y_len) || 0,
    };
}
/** 字幕轨信息（登录后才有内容）。 */
export async function fetchPlayerV2(session, bvid, cid) {
    const res = await session.wbiGet('https://api.bilibili.com/x/player/wbi/v2', {
        bvid,
        cid,
    });
    if (res.code !== 0) {
        throw new BiliError('NEED_LOGIN', `取字幕轨失败：${res.message}（code=${res.code}）`, {
            hint: '重跑 bili login；或这条视频不支持字幕',
        });
    }
    const tracks = (res.data?.subtitle?.subtitles ?? [])
        .filter((t) => t.subtitle_url)
        .map((t) => ({
        lan: t.lan ?? '',
        lanDoc: t.lan_doc ?? '',
        url: fullUrl(t.subtitle_url ?? ''),
        isLock: t.is_lock === true,
        author: t.author ?? '',
    }));
    return {
        needLoginSubtitle: res.data?.need_login_subtitle === true,
        isLogin: num(res.data?.login_mid) > 0,
        tracks,
    };
}
/** 中文优先：先找 zh 语言，再找含「中文」的，最后取第一条。 */
export function pickSubtitleTrack(tracks) {
    if (tracks.length === 0)
        return null;
    return (tracks.find((t) => t.lan.toLowerCase().startsWith('zh')) ??
        tracks.find((t) => t.lanDoc.includes('中文')) ??
        tracks[0] ??
        null);
}
/** 拉字幕 JSON 并归一成按时间排序的分段。 */
export async function fetchSubtitleBody(session, subtitleUrl) {
    const res = await session.raw(fullUrl(subtitleUrl), {
        referer: 'https://www.bilibili.com/',
        expectJson: true,
    });
    let json;
    try {
        json = JSON.parse(res.text);
    }
    catch {
        throw new BiliError('NEED_LOGIN', '字幕文件不是合法 JSON（可能需要登录或链接过期）', {
            hint: '重跑 bili login 后再试',
        });
    }
    const body = json.body ?? [];
    const segments = body
        .map((b) => ({
        from: num(b.from),
        to: num(b.to),
        text: (b.content ?? '').trim(),
    }))
        .filter((s) => s.text.length > 0 && s.to > s.from)
        .sort((a, b) => a.from - b.from);
    return segments;
}
const ORDER_MAP = {
    relevance: 'totalrank',
    pubdate: 'pubdate',
    click: 'click',
};
/** 去掉标题里的 <em> 高亮标签与 HTML 实体。 */
export function cleanTitle(input) {
    return input
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
}
/** "12:34" / "1:02:03" → 秒；认不出返回 0。 */
export function parseDuration(input) {
    const parts = input.split(':').map((p) => Number(p));
    if (parts.length < 2 || parts.some((n) => !Number.isFinite(n)))
        return 0;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
}
export async function fetchSearch(session, keyword, options) {
    const items = [];
    let total = 0;
    const perPage = 20;
    const maxPages = Math.min(5, Math.ceil(options.limit / perPage) + 1);
    for (let page = 1; page <= maxPages && items.length < options.limit; page += 1) {
        const res = await session.wbiGet('https://api.bilibili.com/x/web-interface/wbi/search/type', {
            search_type: 'video',
            keyword,
            page,
            order: ORDER_MAP[options.order],
        });
        if (res.code !== 0) {
            throw new BiliError('HTTP_ERROR', `搜索失败：${res.message}（code=${res.code}）`, {
                hint: '检查关键词；频繁搜索可能被限流，等一会儿再试',
            });
        }
        total = res.data?.numResults ?? total;
        const rows = res.data?.result ?? [];
        if (rows.length === 0)
            break;
        for (const row of rows) {
            if (!row.bvid)
                continue;
            items.push({
                bvid: row.bvid,
                title: cleanTitle(row.title ?? ''),
                author: row.author ?? '',
                mid: num(row.mid),
                duration: parseDuration(row.duration ?? ''),
                pubdate: num(row.pubdate),
                play: num(row.play),
                danmaku: num(row.danmaku),
                pic: fullUrl(row.pic ?? ''),
                description: cleanTitle(row.description ?? '').slice(0, 200),
            });
        }
    }
    return { total, items: items.slice(0, options.limit) };
}
export async function fetchRelated(session, bvid, limit = 5) {
    const res = await session.json(`https://api.bilibili.com/x/web-interface/archive/related?bvid=${encodeURIComponent(bvid)}`);
    if (res.code !== 0 || !Array.isArray(res.data))
        return [];
    return res.data
        .filter((r) => r.bvid)
        .slice(0, limit)
        .map((r) => ({
        bvid: r.bvid ?? '',
        title: r.title ?? '',
        author: r.owner?.name ?? '',
        duration: num(r.duration),
        play: num(r.stat?.view),
        pic: fullUrl(r.pic ?? ''),
    }));
}
/** 官方 AI 总结（需要登录）。 */
export async function fetchConclusion(session, bvid, cid, upMid) {
    const res = await session.wbiGet('https://api.bilibili.com/x/web-interface/view/conclusion/get', { bvid, cid, up_mid: upMid });
    if (res.code !== 0) {
        if (res.code === -101) {
            throw new BiliError('NEED_LOGIN', '官方 AI 总结需要登录', {
                hint: '跑 bili login 后再试',
            });
        }
        throw new BiliError('HTTP_ERROR', `取 AI 总结失败：${res.message}（code=${res.code}）`);
    }
    const model = res.data?.model_result;
    const outline = [];
    for (const section of model?.outline ?? []) {
        for (const part of section.part_outline ?? []) {
            outline.push({
                title: section.title ?? '',
                timestamp: num(part.timestamp),
                content: (part.content ?? '').trim(),
            });
        }
    }
    return {
        summary: (model?.summary ?? '').trim(),
        outline: outline.sort((a, b) => a.timestamp - b.timestamp),
        resultType: num(model?.result_type),
        stid: res.data?.stid ?? '',
    };
}
function normalizeReply(row, upMid) {
    const message = (row.content?.message ?? '').trim();
    if (!message)
        return null;
    const mid = num(row.member?.mid ?? row.mid);
    return {
        rpid: num(row.rpid),
        mid,
        uname: row.member?.uname ?? '',
        message,
        like: num(row.like),
        ctime: num(row.ctime),
        rcount: num(row.rcount),
        isUp: mid === upMid,
        replies: (row.replies ?? []).slice(0, 3).map((r) => ({
            uname: r.member?.uname ?? '',
            message: (r.content?.message ?? '').trim(),
            like: num(r.like),
        })),
    };
}
/** 评论区（新版 /x/v2/reply/main，匿名可用，cursor 翻页）。 */
export async function fetchComments(session, aid, options) {
    const items = [];
    let next = 0;
    let total = 0;
    const mode = options.mode === 'hot' ? 3 : 2;
    for (let page = 0; page < 4 && items.length < options.limit; page += 1) {
        const url = `https://api.bilibili.com/x/v2/reply/main?oid=${aid}&type=1&mode=${mode}&next=${next}`;
        const res = await session.json(url);
        if (res.code !== 0 || !res.data) {
            throw new BiliError('HTTP_ERROR', `取评论失败：${res.message}（code=${res.code}）`, {
                hint: '评论区可能被关闭，或接口限流',
            });
        }
        total = Math.max(total, num(res.data.cursor?.all_count));
        for (const row of res.data.replies ?? []) {
            const item = normalizeReply(row, options.upMid);
            if (item)
                items.push(item);
        }
        const cursor = res.data.cursor;
        if (!cursor || cursor.is_end || !cursor.next)
            break;
        next = cursor.next;
    }
    return { total, items: items.slice(0, options.limit) };
}
/** 楼中楼：某条主楼下面的全部回复（匿名可用，pn 翻页）。 */
export async function fetchReplies(session, aid, root, options) {
    const items = [];
    let total = 0;
    const startPage = options.page ?? 1;
    for (let p = startPage; p < startPage + 4 && items.length < options.limit; p += 1) {
        const url = `https://api.bilibili.com/x/v2/reply/reply?oid=${aid}&type=1&root=${root}&ps=20&pn=${p}`;
        const res = await session.json(url);
        if (res.code !== 0 || !res.data) {
            throw new BiliError('HTTP_ERROR', `取楼中楼失败：${res.message}（code=${res.code}）`, {
                hint: '确认 --root 是主楼评论的 rpid（不是楼中楼里某条回复的）',
            });
        }
        total = Math.max(total, num(res.data.page?.count));
        const rows = res.data.replies ?? [];
        if (rows.length === 0)
            break;
        for (const row of rows) {
            const item = normalizeReply(row, options.upMid);
            if (item)
                items.push(item);
        }
    }
    return { total, items: items.slice(0, options.limit) };
}
function decodeXml(s) {
    return s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
}
/** 弹幕：/x/v1/dm/list.so 返回明文 XML，不用解压也不用 protobuf。 */
export async function fetchDanmaku(session, cid) {
    const res = await session.raw(`https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`, {
        referer: 'https://www.bilibili.com/',
    });
    const xml = res.text;
    if (!xml.includes('<d p=')) {
        throw new BiliError('HTTP_ERROR', '弹幕接口没返回 XML（可能被限流或该视频关闭了弹幕）', {
            details: { head: xml.slice(0, 120) },
        });
    }
    const items = [];
    const re = /<d p="([^"]*)">([\s\S]*?)<\/d>/g;
    for (const m of xml.matchAll(re)) {
        const parts = m[1]?.split(',') ?? [];
        const time = Number(parts[0]);
        const text = decodeXml(m[2] ?? '').trim();
        if (!Number.isFinite(time) || !text)
            continue;
        items.push({ time, mode: Number(parts[1] ?? 1), text });
    }
    items.sort((a, b) => a.time - b.time);
    return { total: items.length, items };
}
/** 把弹幕压成「哪几段热闹 + 反复刷的是什么 + 抽样原句」。 */
export function summarizeDanmaku(data, options = {}) {
    const bucketSec = options.bucketSec ?? 30;
    const topN = options.topN ?? 10;
    const sampleN = options.sampleN ?? 30;
    const counts = new Map();
    for (const item of data.items) {
        const bucket = Math.floor(item.time / bucketSec);
        counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    }
    const buckets = [...counts.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([bucket, count]) => ({
        start: bucket * bucketSec,
        end: (bucket + 1) * bucketSec,
        count,
    }));
    const textCounts = new Map();
    for (const item of data.items) {
        if (item.text.length < 2)
            continue;
        textCounts.set(item.text, (textCounts.get(item.text) ?? 0) + 1);
    }
    const top = [...textCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, topN)
        .map(([text, count]) => ({ text, count }));
    // 抽样：均匀取，避免全挤在开头
    const step = Math.max(1, Math.floor(data.items.length / sampleN));
    const samples = [];
    for (let i = 0; i < data.items.length && samples.length < sampleN; i += step) {
        const item = data.items[i];
        if (item)
            samples.push(item);
    }
    return { buckets, top, samples };
}
/** 取这条视频音频码率最高的一条 DASH 轨（ASR 用）。 */
export async function fetchAudioTrack(session, bvid, cid) {
    const url = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&fnval=4048&fourk=1`;
    const res = await session.json(url);
    const audio = res.data?.dash?.audio ?? [];
    if (res.code !== 0 || audio.length === 0) {
        throw new BiliError('HTTP_ERROR', `拿不到音频流：${res.message}（code=${res.code}）`, {
            hint: '登录后重试；或这条视频的音频有版权限制',
        });
    }
    const tracks = audio
        .map((a) => ({
        id: num(a.id),
        bandwidth: num(a.bandwidth),
        url: a.baseUrl ?? a.base_url ?? '',
        mimeType: a.mimeType ?? a.mime_type ?? '',
    }))
        .filter((a) => a.url)
        .sort((a, b) => b.bandwidth - a.bandwidth);
    const best = tracks[0];
    if (!best) {
        throw new BiliError('HTTP_ERROR', '音频轨为空', { hint: '换一条视频试试' });
    }
    return best;
}
/** 取这条视频分辨率最高的一条 DASH 视频轨（下载用）。 */
export async function fetchVideoTrack(session, bvid, cid) {
    const url = `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&fnval=4048&fourk=1`;
    const res = await session.json(url);
    const video = res.data?.dash?.video ?? [];
    if (res.code !== 0 || video.length === 0) {
        throw new BiliError('HTTP_ERROR', `拿不到视频流：${res.message}（code=${res.code}）`, {
            hint: '登录后重试；或这条视频有版权/清晰度限制',
        });
    }
    const tracks = video
        .map((v) => ({
        id: num(v.id),
        bandwidth: num(v.bandwidth),
        url: v.baseUrl ?? v.base_url ?? '',
        mimeType: v.mimeType ?? v.mime_type ?? '',
        width: num(v.width),
        height: num(v.height),
        codecid: num(v.codecid),
    }))
        .filter((v) => v.url)
        .sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    const best = tracks[0];
    if (!best) {
        throw new BiliError('HTTP_ERROR', '视频轨为空', { hint: '换一条视频试试' });
    }
    return best;
}
export async function fetchUserInfo(session, mid) {
    const res = await session.wbiGet('https://api.bilibili.com/x/space/wbi/acc/info', {
        mid,
    });
    const d = res.data;
    if (res.code !== 0 || !d) {
        if (res.code === -352 || res.code === -101) {
            throw new BiliError('NEED_LOGIN', 'UP 信息需要登录才能看（B 站风控）', {
                hint: '跑 bili login 后再试；投稿列表匿名可用，但档案和动态要登录',
            });
        }
        throw new BiliError('HTTP_ERROR', `取 UP 信息失败：${res.message}（code=${res.code}）`, {
            hint: '确认 mid 正确；访问太频繁会被限流',
        });
    }
    return {
        mid: num(d.mid),
        name: d.name ?? '',
        sign: d.sign ?? '',
        face: fullUrl(d.face ?? ''),
        level: num(d.level),
    };
}
export async function fetchUserStat(session, mid) {
    const res = await session.json(`https://api.bilibili.com/x/relation/stat?vmid=${mid}`);
    return {
        following: num(res.data?.following),
        follower: num(res.data?.follower),
    };
}
/** UP 投稿列表。order: pubdate（最新）/ click（播放）/ stow（收藏）。 */
export async function fetchUserWorks(session, mid, options = {}) {
    const res = await session.wbiGet('https://api.bilibili.com/x/space/wbi/arc/search', {
        mid,
        pn: options.page ?? 1,
        ps: options.pageSize ?? 20,
        order: options.order ?? 'pubdate',
    });
    if (res.code !== 0 || !res.data) {
        if (res.code === -352 || res.code === -101) {
            throw new BiliError('NEED_LOGIN', '投稿列表被风控拦了，登录后重试', {
                hint: '跑 bili login；匿名请求这个接口时好时坏（同一 IP 短时间多次会被拦）',
            });
        }
        throw new BiliError('HTTP_ERROR', `取投稿列表失败：${res.message}（code=${res.code}）`, {
            hint: '这个 UP 可能关掉了投稿展示，或接口限流',
        });
    }
    const items = (res.data.list?.vlist ?? [])
        .filter((v) => v.bvid)
        .map((v) => ({
        bvid: v.bvid ?? '',
        title: v.title ?? '',
        created: num(v.created),
        duration: parseDuration(v.length ?? ''),
        play: num(v.play),
        danmaku: num(v.video_review),
        description: (v.description ?? '').slice(0, 200),
    }));
    return { total: num(res.data.page?.count), items };
}
/** 合集与系列（UP 自己整理的内容线）。 */
export async function fetchSeasons(session, mid) {
    const res = await session.wbiGet('https://api.bilibili.com/x/polymer/web-space/seasons_series_list', { mid, page_num: 1, page_size: 20 });
    if (res.code !== 0 || !res.data)
        return [];
    const lists = res.data.items_lists;
    const out = [];
    for (const s of lists?.seasons_list ?? []) {
        const m = s.meta;
        if (m?.season_id) {
            out.push({ id: m.season_id, kind: 'season', title: m.title ?? '', count: num(m.total), ptime: num(m.ptime) });
        }
    }
    for (const s of lists?.series_list ?? []) {
        const m = s.meta;
        if (m?.series_id) {
            out.push({ id: m.series_id, kind: 'series', title: m.name ?? '', count: num(m.total), ptime: num(m.ptime) });
        }
    }
    return out;
}
/** 合集/系列里的条目（按官方顺序）。 */
export async function fetchSeasonArchives(session, mid, seasonId, pageSize = 50) {
    const res = await session.wbiGet('https://api.bilibili.com/x/polymer/web-space/seasons_archives_list', { mid, season_id: seasonId, page_num: 1, page_size: pageSize });
    if (res.code !== 0 || !res.data)
        return [];
    return (res.data.archives ?? [])
        .filter((a) => a.bvid)
        .map((a) => ({
        bvid: a.bvid ?? '',
        title: a.title ?? '',
        duration: num(a.duration),
        pubdate: num(a.pubdate),
    }));
}
function dynamicKind(type) {
    switch (type) {
        case 'DYNAMIC_TYPE_AV':
            return 'video';
        case 'DYNAMIC_TYPE_DRAW':
            return 'image';
        case 'DYNAMIC_TYPE_FORWARD':
            return 'forward';
        case 'DYNAMIC_TYPE_ARTICLE':
            return 'article';
        default:
            return 'other';
    }
}
/** 动态流：视频动态带 bvid，图文动态的正文从 opus 接口补全。 */
export async function fetchDynamicFeed(session, mid, options = {}) {
    const limit = options.limit ?? 20;
    const feedUrl = `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid=${mid}` +
        (options.offset ? `&offset=${encodeURIComponent(options.offset)}` : '');
    const feed = await session.json(feedUrl);
    if (feed.code !== 0 || !feed.data) {
        if (feed.code === -352 || feed.code === -101) {
            throw new BiliError('NEED_LOGIN', '动态流需要登录才能看（B 站风控）', {
                hint: '跑 bili login 后再试',
            });
        }
        throw new BiliError('HTTP_ERROR', `取动态失败：${feed.message}（code=${feed.code}）`, {
            hint: '这个 UP 可能关掉了动态展示',
        });
    }
    // 图文正文：opus 接口单独给一份完整 content，按 id 对齐
    const bodyById = new Map();
    try {
        const opus = await session.json(`https://api.bilibili.com/x/polymer/web-dynamic/v1/opus/feed/space?host_mid=${mid}`);
        for (const o of opus.data?.items ?? []) {
            if (o.opus_id && o.content)
                bodyById.set(o.opus_id, o.content);
        }
    }
    catch {
        // 没有 opus 也不致命，正文留空
    }
    const items = [];
    for (const row of feed.data.items ?? []) {
        const id = row.id_str ?? '';
        if (!id)
            continue;
        const type = row.type ?? '';
        const kind = dynamicKind(type);
        const major = row.modules?.module_dynamic?.major;
        const text = (row.modules?.module_dynamic?.desc?.text ?? '').trim() ||
            (major?.opus?.summary?.text ?? '').trim() ||
            (bodyById.get(id) ?? '').trim() ||
            (major?.archive?.title ?? '').trim();
        const bvid = major?.archive?.bvid;
        const pubTs = row.modules?.module_author?.pub_ts;
        items.push({
            id,
            type,
            kind,
            pubTime: pubTs ? new Date(pubTs * 1000).toISOString() : (row.modules?.module_author?.pub_time ?? ''),
            text: text.slice(0, 2000),
            ...(bvid ? { bvid } : {}),
            url: kind === 'image' ? `https://www.bilibili.com/opus/${id}` : `https://t.bilibili.com/${id}`,
        });
        if (items.length >= limit)
            break;
    }
    const filtered = options.type ? items.filter((i) => i.kind === options.type) : items;
    return { items: filtered.slice(0, limit), offset: feed.data.offset ?? '' };
}
/** 单条动态全文。 */
export async function fetchOpusDetail(session, id) {
    const res = await session.json(`https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id=${encodeURIComponent(id)}`);
    const modules = res.data?.item?.modules;
    if (res.code !== 0 || !modules) {
        if (res.code === -352 || res.code === -101) {
            throw new BiliError('NEED_LOGIN', '这条动态需要登录才能看', { hint: '跑 bili login 后再试' });
        }
        throw new BiliError('HTTP_ERROR', `取动态失败：${res.message}（code=${res.code}）`, {
            hint: '确认 id 是动态 id（opus 链接里那串数字）',
        });
    }
    const text = (modules.module_dynamic?.desc?.text ?? '').trim() ||
        (modules.module_dynamic?.major?.opus?.summary?.text ?? '').trim();
    return {
        id,
        url: `https://www.bilibili.com/opus/${id}`,
        author: modules.module_author?.name ?? '',
        pubTime: modules.module_author?.pub_ts
            ? new Date(modules.module_author.pub_ts * 1000).toISOString()
            : (modules.module_author?.pub_time ?? ''),
        text,
        like: num(modules.module_stat?.like?.count),
        comment: num(modules.module_stat?.comment?.count),
    };
}
/** 按昵称找 UP（返回多个候选）。 */
export async function searchUsers(session, keyword, limit = 5) {
    const res = await session.wbiGet('https://api.bilibili.com/x/web-interface/wbi/search/type', { search_type: 'bili_user', keyword, page: 1 });
    if (res.code !== 0)
        return [];
    return (res.data?.result ?? []).slice(0, limit).map((u) => ({
        mid: num(u.mid),
        name: u.uname ?? '',
        fans: num(u.fans),
        sign: (u.usign ?? '').slice(0, 60),
    }));
}

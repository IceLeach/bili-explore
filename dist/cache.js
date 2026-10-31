import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
export const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
export const CACHE_ROOT = path.join(PROJECT_ROOT, 'cache');
export const OUT_ROOT = path.join(PROJECT_ROOT, 'out');
/** 缓存键 = bvid + cid。多 P 视频每个分 P 各自一份。 */
export function cachePaths(bvid, cid) {
    const dir = path.join(CACHE_ROOT, bvid, String(cid));
    return {
        dir,
        framesDir: path.join(dir, 'frames'),
        meta: path.join(dir, 'meta.json'),
        snapshot: path.join(dir, 'snapshot.json'),
        peek: path.join(dir, 'peek.json'),
    };
}
export async function ensureDir(dir) {
    await mkdir(dir, { recursive: true });
}
export async function readJson(file) {
    try {
        const text = await readFile(file, 'utf8');
        return JSON.parse(text);
    }
    catch {
        return null;
    }
}
export async function writeJson(file, value) {
    await ensureDir(path.dirname(file));
    await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
export function fileExists(file) {
    return existsSync(file);
}

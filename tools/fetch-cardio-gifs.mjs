/* ============================================================================
 * tools/fetch-cardio-gifs.mjs —— 下载源数据集中本地缺失的动作动图
 *
 * 本地动作库来自 hasaneyldrm/exercises-dataset（Gym Visual），源数据 1324 个，
 * 之前构建时过滤掉了 29 个 category=cardio 的动作（target 是 cardiovascular system，
 * 无法映射到 21 块肌肉）。这里把这 29 个的 GIF 补下来。
 *
 * 用法：node tools/fetch-cardio-gifs.mjs
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'tmp', 'exercises.json');
const LOCAL = path.join(ROOT, 'assets', 'data', 'exercises.json');
const OUT = path.join(ROOT, 'assets', 'gifs');

const REPO = 'hasaneyldrm/exercises-dataset/main/videos/';
const MIRRORS = [
  'https://gh-proxy.com/https://raw.githubusercontent.com/' + REPO,
  'https://ghproxy.net/https://raw.githubusercontent.com/' + REPO,
  'https://raw.githubusercontent.com/' + REPO,
];

const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const local = JSON.parse(fs.readFileSync(LOCAL, 'utf8'));
const have = new Set(local.map((e) => String(e.id)));
const missing = src.filter((e) => !have.has(String(e.id)));

function validGif(buf) {
  return buf.length > 1000 && buf.subarray(0, 3).toString('ascii') === 'GIF';
}

async function fetchOne(rel) {
  const dest = path.join(OUT, rel);
  if (fs.existsSync(dest)) {
    const b = fs.readFileSync(dest);
    if (validGif(b)) return { rel, ok: true, cached: true, bytes: b.length };
  }
  let lastErr = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    for (const mirror of MIRRORS) {
      try {
        const res = await fetch(mirror + rel, {
          headers: { 'User-Agent': 'Mozilla/5.0 Stronger/1.0' },
          signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) { lastErr = res.status + ''; continue; }
        const buf = Buffer.from(await res.arrayBuffer());
        if (!validGif(buf)) { lastErr = 'not gif (' + buf.length + 'b)'; continue; }
        fs.writeFileSync(dest, buf);
        return { rel, ok: true, bytes: buf.length };
      } catch (e) {
        lastErr = e.message;
      }
    }
    await new Promise((r) => setTimeout(r, 800 * attempt));
  }
  return { rel, ok: false, err: lastErr };
}

let failed = 0;
const queue = missing.map((e) => e.gif_url.split('/').pop());
let idx = 0;
async function worker() {
  while (idx < queue.length) {
    const rel = queue[idx++];
    const r = await fetchOne(rel);
    if (r.ok) console.log('[ok] ' + rel + ' ' + Math.round(r.bytes / 1024) + 'KB' + (r.cached ? ' (cached)' : ''));
    else { failed++; console.error('[FAIL] ' + rel + ' ' + r.err); }
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
console.log(`done: ${queue.length - failed}/${queue.length} gifs`);
process.exit(failed ? 1 : 0);

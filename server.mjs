/* ============================================================================
 * server.mjs — Stronger 本地服务器（Node 18+，零依赖，仅绑定 127.0.0.1）
 *
 * 与 server.py 功能一致，任选其一：
 *   GET  /api/state   读取 assets/data/state.json（不存在返回 {}）
 *   POST /api/state   校验后原子写入 assets/data/state.json
 *   GET/POST /api/plan 旧版兼容接口（只映射到 state.plan）
 *
 * 安全边界与 server.py 相同：
 *   * 只监听 127.0.0.1；
 *   * 静态文件走扩展名白名单，禁止目录浏览与源码外泄；
 *   * realpath 校验，拒绝目录穿越；
 *   * 状态文件固定路径 + 白名单字段 + 原子替换；
 *   * nosniff / CSP / 禁止 iframe 嵌套等安全头。
 *
 * 用法：node server.mjs      （或 npm start）
 * ==========================================================================*/
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'assets', 'data');
const STATE = path.join(DATA_DIR, 'state.json');
const PORT = Number(process.env.PORT || 8765);
const HOST = '127.0.0.1';

const MAX_BODY = 4 * 1024 * 1024;
const MAX_STATE_DAYS = 3660;
const MAX_ITEMS_PER_DAY = 120;

const ALLOWED_EXT = new Set([
  '.html', '.css', '.js', '.mjs', '.json', '.svg', '.png', '.jpg', '.jpeg',
  '.gif', '.webp', '.bin', '.ico', '.woff', '.woff2', '.ttf', '.map',
  '.webmanifest', '.txt',
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bin': 'application/octet-stream',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=()',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
    "script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; " +
    "form-action 'none'; frame-ancestors 'none'",
};

/* 只保留约定字段，避免任意 JSON 撑大状态文件 */
function cleanState(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('expected object');
  }
  const out = { v: 4, updated: Number(obj.updated) || 0 };

  // 一份计划（pool + 7 天 + 休息标记），按周复用同一套清洗规则
  const cleanPlan = (src) => {
    const days = src.days && typeof src.days === 'object' ? src.days : {};
    const rest = src.rest && typeof src.rest === 'object' ? src.rest : {};
    const cleanDays = {}, cleanRest = {};
    for (const [day, items] of Object.entries(days)) {
      if (typeof day !== 'string' || day.length > 12 || !Array.isArray(items)) continue;
      cleanDays[day] = items.slice(0, MAX_ITEMS_PER_DAY)
        .filter((x) => x && typeof x === 'object' && x.id);
      cleanRest[day] = Boolean(rest[day]);
    }
    const pool = Array.isArray(src.pool) ? src.pool : [];
    return {
      pool: pool.slice(0, MAX_ITEMS_PER_DAY).filter((x) => x && typeof x === 'object' && x.id),
      days: cleanDays,
      rest: cleanRest,
    };
  };

  if (obj.plan && typeof obj.plan === 'object' && !Array.isArray(obj.plan)) {
    out.plan = cleanPlan(obj.plan);
  }

  // 按周保存的计划：{ 'YYYY-MM-DD': plan }，最多 60 周
  if (obj.plans && typeof obj.plans === 'object' && !Array.isArray(obj.plans)) {
    const cleanPlans = {};
    let n = 0;
    for (const [key, p] of Object.entries(obj.plans)) {
      if (n++ >= 60) break;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
      if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
      cleanPlans[key] = cleanPlan(p);
    }
    out.plans = cleanPlans;
  }

  if (obj.logs && typeof obj.logs === 'object' && !Array.isArray(obj.logs)) {
    const cleanLogs = {};
    let n = 0;
    for (const [iso, rec] of Object.entries(obj.logs)) {
      if (n++ >= MAX_STATE_DAYS) break;
      if (typeof iso !== 'string' || iso.length !== 10) continue;
      // 允许「只有有氧、没有力量动作」的记录，所以 items 缺失也要继续
      if (!rec || typeof rec !== 'object') continue;
      const itemList = Array.isArray(rec.items) ? rec.items : [];
      const keep = [];
      for (const r of itemList.slice(0, MAX_ITEMS_PER_DAY)) {
        if (!r || typeof r !== 'object' || !r.id) continue;
        const sets = Math.trunc(Number(r.sets) || 0);
        const reps = Math.trunc(Number(r.reps) || 0);
        const weight = Number(r.weight) || 0;
        const minutes = Math.trunc(Number(r.minutes) || 0);
        const id = String(r.id).slice(0, 80);
        const name = String(r.name || r.id).slice(0, 160);
        const target = String(r.target || '').slice(0, 40);
        if (sets > 0) {
          keep.push({
            id, name,
            sets: Math.max(0, Math.min(20, sets)),
            reps: Math.max(0, Math.min(50, reps)),
            weight: Math.max(0, Math.min(999, Math.round(weight * 10) / 10)),
            target,
          });
        } else if (minutes > 0) {
          // 有氧动作：只记整数分钟（1~200）
          keep.push({ id, name, minutes: Math.max(1, Math.min(200, minutes)), target });
        }
      }
      // 有氧：类型 + 整数分钟（1~200）
      const cardio = [];
      if (Array.isArray(rec.cardio)) {
        for (const c of rec.cardio.slice(0, 20)) {
          if (!c || typeof c !== 'object') continue;
          const type = String(c.type || '').slice(0, 12);
          const minutes = Math.trunc(Number(c.minutes) || 0);
          if (!type || minutes <= 0) continue;
          cardio.push({ type, minutes: Math.max(1, Math.min(200, minutes)) });
        }
      }
      if (keep.length || cardio.length) {
        const one = { day: String(rec.day || '').slice(0, 12), items: keep };
        if (cardio.length) one.cardio = cardio;
        cleanLogs[iso] = one;
      }
    }
    out.logs = cleanLogs;
  }
  return out;
}
function sendJSON(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('payload too large'), { code: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* 写入串行化：同一时刻只允许一个写请求，原子替换 */
let writeChain = Promise.resolve();
function writeState(clean) {
  writeChain = writeChain.then(async () => {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const tmp = STATE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(clean), 'utf8');
    await fsp.rename(tmp, STATE);
  }).catch(async (err) => {
    try { await fsp.unlink(STATE + '.tmp'); } catch { /* ignore */ }
    throw err;
  });
  return writeChain;
}

async function serveStatic(req, res, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return sendJSON(res, 400, { error: 'bad path' });
  }
  if (rel.includes('\0') || rel.includes('\\')) {
    return sendJSON(res, 400, { error: 'bad path' });
  }
  if (rel === '' || rel === '/') rel = '/index.html';

  const target = path.resolve(ROOT, '.' + rel);
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) {
    return sendJSON(res, 403, { error: 'forbidden' });
  }

  let stat;
  try {
    stat = await fsp.stat(target);
  } catch {
    return sendJSON(res, 404, { error: 'not found' });
  }
  if (stat.isDirectory()) {
    return sendJSON(res, 404, { error: 'not found' });   // 不列目录
  }

  const ext = path.extname(target).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) {
    return sendJSON(res, 404, { error: 'not found' });
  }

  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(target);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');

  try {
    if (pathname === '/api/state') {
      if (req.method === 'GET' || req.method === 'HEAD') {
        let buf;
        try {
          buf = await fsp.readFile(STATE);
        } catch {
          buf = Buffer.from('{}', 'utf8');
        }
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': buf.length,
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS,
        });
        return req.method === 'HEAD' ? res.end() : res.end(buf);
      }
      if (req.method === 'POST') {
        const raw = await readBody(req);
        let obj;
        try {
          obj = JSON.parse(raw.toString('utf8'));
        } catch {
          return sendJSON(res, 400, { error: 'invalid json' });
        }
        let clean;
        try {
          clean = cleanState(obj);
        } catch (e) {
          return sendJSON(res, 400, { error: e.message });
        }
        await writeState(clean);
        return sendJSON(res, 200, { ok: true });
      }
      return sendJSON(res, 405, { error: 'method not allowed' });
    }

    if (pathname === '/api/plan') {
      if (req.method === 'GET') {
        let plan = {};
        try {
          const obj = JSON.parse(await fsp.readFile(STATE, 'utf8'));
          plan = obj.plan || {};
        } catch { /* ignore */ }
        return sendJSON(res, 200, plan);
      }
      if (req.method === 'POST') {
        const raw = await readBody(req);
        let obj;
        try {
          obj = JSON.parse(raw.toString('utf8'));
        } catch {
          return sendJSON(res, 400, { error: 'invalid json' });
        }
        const clean = cleanState({ v: 3, updated: 0, plan: obj });
        await writeState(clean);
        return sendJSON(res, 200, { ok: true });
      }
      return sendJSON(res, 405, { error: 'method not allowed' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJSON(res, 405, { error: 'method not allowed' });
    }
    return serveStatic(req, res, pathname);
  } catch (err) {
    if (err && err.code === 413) return sendJSON(res, 413, { error: 'payload too large' });
    return sendJSON(res, 500, { error: String(err && err.message || err) });
  }
});

server.keepAliveTimeout = 5000;
server.listen(PORT, HOST, () => {
  console.log(`Stronger local server: http://${HOST}:${PORT}/`);
  console.log(`state file: ${STATE}`);
  console.log('Close this window (Ctrl+C) to stop the server.');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1200).unref();
  });
}

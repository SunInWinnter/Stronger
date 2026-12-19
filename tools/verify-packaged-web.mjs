/* ============================================================================
 * tools/verify-packaged-web.mjs — 验证「打进 APK 里的那份网页」能跑
 *
 *   node tools/verify-packaged-web.mjs
 *
 * 思路：把 APK 里的 assets/www 原样取出来，用本地静态服务托管，
 *       再用无头 Edge 打开，检查：
 *         · 21 块肌肉 / 1324 个动作都加载出来
 *         · 3D 人体（WebGL）能渲染
 *         · 点肌肉能出动作、能加入计划并写进 localStorage
 *         · 没有任何资源 404/500（打包没漏文件）
 *       这能排除「安卓包里少文件 / 路径不对」这类只能在真机上才发现的问题。
 * ==========================================================================*/
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(ROOT, '.verify-packaged');
const APK = path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const TC = process.env.STRONGER_TOOLCHAIN || 'D:\\Coding WorkSpace\\.android-toolchain';
const EDGE = process.env.STRONGER_EDGE
  || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const HTTP_PORT = Number(process.env.STRONGER_PKG_PORT || 8766);
const CDP_PORT = Number(process.env.STRONGER_PKG_CDP || 9333);

let fails = 0;
const check = (name, ok, detail) => {
  if (!ok) fails++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  -> ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 1. 从 APK 里取出 assets/www ---------------- */
console.log('== 1. 从 APK 取出 assets/www ==');
if (!fs.existsSync(APK)) {
  console.error('找不到 APK：' + APK + '\n先运行 android/build-apk.cmd');
  process.exit(1);
}
await fsp.rm(WORK, { recursive: true, force: true });
await fsp.mkdir(WORK, { recursive: true });
const jar = spawnSync(path.join(TC, 'jdk17', 'bin', 'jar.exe'), ['xf', APK, 'assets/www'], {
  cwd: WORK, encoding: 'utf8',
});
if (jar.status !== 0) {
  console.error('解包失败：' + (jar.stderr || jar.stdout));
  process.exit(1);
}
const WEBROOT = path.join(WORK, 'assets', 'www');
const countFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .reduce((n, e) => n + (e.isDirectory() ? countFiles(path.join(dir, e.name)) : 1), 0);
const total = countFiles(WEBROOT);
check('取出打包后的网页资源', fs.existsSync(path.join(WEBROOT, 'index.html')), total + ' 个文件');

/* ---------------- 2. 静态服务 ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif',
  '.bin': 'application/octet-stream', '.ico': 'image/x-icon',
};
const requests = [];
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const target = path.resolve(WEBROOT, '.' + rel);
  requests.push({ url: urlPath, status: 0 });
  const rec = requests[requests.length - 1];
  if (!target.startsWith(WEBROOT)) { rec.status = 403; res.writeHead(403).end(); return; }
  fs.readFile(target, (err, buf) => {
    if (err) { rec.status = 404; res.writeHead(404).end('not found'); return; }
    rec.status = 200;
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  });
});
await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', r));
console.log(`  静态服务: http://127.0.0.1:${HTTP_PORT}/`);

/* ---------------- 3. 启动 Edge + CDP ---------------- */
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = new Map();
    ws.addEventListener('message', (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
        return;
      }
      (this.handlers.get(m.method) || []).forEach((fn) => fn(m.params));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('timeout ' + method)); }
      }, 30000);
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, userGesture: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval error');
    return r.result?.value;
  }
}

const profile = path.join(WORK, 'edge-profile');
await fsp.mkdir(profile, { recursive: true });
const child = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${CDP_PORT}`, '--remote-allow-origins=*',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-background-networking', '--hide-scrollbars',
  '--force-device-scale-factor=1', 'about:blank',
], { stdio: 'ignore' });

let cdp = null;
try {
  const ver = await (async () => {
    for (let i = 0; i < 100; i++) {
      try { return await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json(); }
      catch { await sleep(300); }
    }
    throw new Error('Edge 调试端口未就绪');
  })();
  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');

  const errors = [];
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry && p.entry.level === 'error') errors.push(p.entry.text + ' @' + (p.entry.url || ''));
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') errors.push((p.args || []).map((a) => a.value || a.description).join(' '));
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    errors.push('UNCAUGHT: ' + (d.exception?.description || d.text || 'unknown'));
  });

  console.log('\n== 2. 打开打包后的页面 ==');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 412, height: 915, deviceScaleFactor: 1, mobile: true,
  });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${HTTP_PORT}/` });

  const counts = await (async () => {
    for (let i = 0; i < 120; i++) {
      const v = await cdp.eval(`(() => {
        const a = document.querySelector('#statEx'), b = document.querySelector('#statMuscle');
        return a && b && +a.textContent > 1000 ? { ex: +a.textContent, mu: +b.textContent } : null;
      })()`).catch(() => null);
      if (v) return v;
      await sleep(300);
    }
    throw new Error('页面数据未加载');
  })();
  check('动作库 1324 个', counts.ex === 1324, String(counts.ex));
  check('肌肉 21 块', counts.mu === 21, String(counts.mu));

  const srcInfo = await cdp.eval(`fetch('assets/data/exercises.json').then(r => r.json()).then(list => ({
    total: list.length,
    withSource: list.filter(e => e.source && e.source.dataset && e.source.attribution
      && e.source.levelFrom && e.source.techniqueFrom).length,
    cardio: list.filter(e => e.bodyPart === 'cardio').length
  }))`);
  check('每个动作都带来源（数据集/版权/难度来源/技术要点）',
    srcInfo.total === 1324 && srcInfo.withSource === 1324,
    srcInfo.withSource + ' / ' + srcInfo.total);
  check('已补齐 29 个有氧动作', srcInfo.cardio === 29, String(srcInfo.cardio));

  const licFile = path.join(WEBROOT, 'assets', 'data', 'licenses.json');
  const licData = fs.existsSync(licFile) ? JSON.parse(fs.readFileSync(licFile, 'utf8')) : null;
  check('打包内含许可文本（LICENSE / NOTICE.md / licenses/ + licenses.json）',
    !!licData && Array.isArray(licData.files) && licData.files.length === 6 &&
    licData.files.some(f => /MIT License/.test(f.text) && /Permission is hereby granted/.test(f.text)) &&
    fs.existsSync(path.join(WEBROOT, 'LICENSE')) &&
    fs.existsSync(path.join(WEBROOT, 'NOTICE.md')) &&
    fs.existsSync(path.join(WEBROOT, 'licenses', 'three.js-LICENSE.txt')),
    licData ? licData.files.length + ' 份文本' : '缺失');

  await sleep(2500);
  check('3D 人体渲染（WebGL canvas）',
    await cdp.eval(`!!document.querySelector('#figHost .fig3d-canvas')`));

  const picked = await cdp.eval(`(() => {
    const lab = [...document.querySelectorAll('#figHost .flab')]
      .find(n => n.textContent.trim() === '胸大肌');
    if (!lab) return false;
    lab.click(); return true;
  })()`);
  await sleep(600);
  const cards = await cdp.eval(`document.querySelectorAll('#exerciseList .ex-card').length`);
  check('点肌肉能出动作卡', picked && cards > 0, cards + ' 张');

  const pooled = await cdp.eval(`(() => {
    const b = document.querySelector('#exerciseList .add-btn');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(700);
  const stored = await cdp.eval(`(() => {
    try {
      const s = JSON.parse(localStorage.getItem('stronger_state_v3') || 'null');
      return s && s.plan && s.plan.pool ? s.plan.pool.length : -1;
    } catch (e) { return -2; }
  })()`);
  check('加入计划后写入 localStorage', pooled && stored === 1, 'pool=' + stored);

  const backend = await cdp.eval(`window.StrongerStore ? window.StrongerStore.backend : null`);
  check('无服务时自动回退 localStorage 后端', backend === 'local', String(backend));

  const about = await cdp.eval(`(() => {
    const b = document.querySelector('#btnAbout');
    if (!b) return { click: false };
    b.click();
    const m = document.querySelector('#aboutModal');
    const txt = m ? m.textContent : '';
    const r = {
      click: true,
      open: !!m && !m.hidden,
      mit: /MIT License/.test(txt),
      perm: /Permission is hereby granted/.test(txt),
      gym: /Gym visual/.test(txt),
      notice: /NOTICE/.test(txt),
      details: m ? m.querySelectorAll('.lic-item').length : 0
    };
    const c = document.querySelector('#aboutModal [data-close-about]');
    if (c) c.click();
    r.closed = !document.querySelector('#aboutModal') || document.querySelector('#aboutModal').hidden;
    return r;
  })()`);
  check('「关于」弹窗可在打包版中打开并显示许可全文',
    about.click && about.open && about.mit && about.perm && about.gym && about.notice &&
    about.details === 6 && about.closed, JSON.stringify(about));

  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await fsp.writeFile(path.join(ROOT, '.e2e', '09-packaged-web.png'),
    Buffer.from(shot.data, 'base64')).catch(() => {});

  // /api/* 在安卓里本来就不存在（走原生桥），404 属于正常回退，不算缺失资源
  const bad = requests.filter((r) => r.status >= 400 && !r.url.startsWith('/api/'));
  check('打包内没有缺失资源（无 404/403）', bad.length === 0,
    bad.slice(0, 3).map((r) => r.url + '=' + r.status).join(', '));
  const apiMisses = requests.filter((r) => r.url.startsWith('/api/'));
  check('无服务时 /api 探测失败但不影响使用',
    apiMisses.every((r) => r.status >= 400), apiMisses.length + ' 次探测');

  const realErrors = errors.filter((e) =>
    !/favicon/i.test(e) && !/deprecated/i.test(e) && !/Failed to load resource/i.test(e));
  check('无 JS 运行错误', realErrors.length === 0, realErrors.slice(0, 2).join(' | '));
  console.log(`  共请求 ${requests.length} 个资源，全部来自打包目录`);
} finally {
  try { await cdp?.send('Browser.close'); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
  await sleep(500);
  server.close();
  await fsp.rm(WORK, { recursive: true, force: true }).catch(() => {});
}

console.log(fails === 0
  ? '\n===== 打包网页验证全部通过 ====='
  : `\n===== 有 ${fails} 项未通过 =====`);
process.exit(fails === 0 ? 0 : 1);

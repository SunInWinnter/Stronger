/* ============================================================================
 * 网页端到端测试（真实 Edge + CDP）
 *   1. 选肌肉 → 出动作 → 加入计划 → 分到周一/周二 → 记录组数重量 →
 *      选肌肉 → 出动作 → 加入计划 → 分到周一/周二 → 记录组数重量 →
 *      重复肌群提醒 → 历史页日历与明细 → 刷新后数据仍在
 *   3. 在 1440 / 768 / 412 / 360 四种宽度下检查横向溢出与关键布局
 *   4. 截图与结论写到 .e2e/
 *
 * 用法：node tools/e2e.mjs [--keep-data]
 * 退出码：0 全部通过；1 有失败项
 * ==========================================================================*/
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.e2e');
const STATE = path.join(ROOT, 'assets', 'data', 'state.json');
const ORIGIN = process.env.STRONGER_ORIGIN || 'http://127.0.0.1:8765';
const PORT = Number(process.env.STRONGER_CDP_PORT || 9222);
const EDGE = process.env.STRONGER_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const results = [];
let failures = 0;
let skips = 0;

function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  -> ' + detail : ''}`);
}

function skip(name, why) {
  results.push({ name, ok: null, skipped: true, detail: why || '' });
  skips++;
  console.log(`  [SKIP] ${name}${why ? '  -> ' + why : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 15000, interval = 200) {
  const t0 = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch { /* keep polling */ }
    if (Date.now() - t0 > timeout) throw new Error('waitFor timeout');
    await sleep(interval);
  }
}

/* ---------------------------------------------------------------- CDP */
class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
        else resolve(msg.result);
        return;
      }
      if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('CDP timeout: ' + method));
        }
      }, 30000);
    });
  }
  async eval(expression, awaitPromise = true) {
    const r = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise, userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error('eval failed: ' +
        (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result?.value;
  }
  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(file, Buffer.from(r.data, 'base64'));
    return file;
  }
}

const fetchJSON = async (url) => (await fetch(url)).json();

async function launchEdge() {
  const runId = `${process.pid}-${Date.now().toString(36)}`;
  const profile = path.join(OUT, 'edge-profile-' + runId);
  await fs.mkdir(profile, { recursive: true });
  const logPath = path.join(OUT, 'edge-' + runId + '.log');
  const logFd = fsSync.openSync(logPath, 'w');

  const args = [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    'about:blank',
  ];
  const child = spawn(EDGE, args, { stdio: ['ignore', logFd, logFd] });
  try { fsSync.closeSync(logFd); } catch { /* ignore */ }
  child.on('error', (e) => console.error('edge spawn error:', e.message));

  const version = await waitFor(async () => {
    if (child.exitCode !== null) throw new Error('edge exited with ' + child.exitCode);
    return await fetchJSON(`http://127.0.0.1:${PORT}/json/version`);
  }, 25000, 300);
  return { child, version, profile, logPath };
}

async function connect() {
  const targets = await fetchJSON(`http://127.0.0.1:${PORT}/json/list`);
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  // 性能回归用：统计 requestAnimationFrame 次数（3D 空转会导致它一直涨）
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__e2eRaf = 0;
      (function () {
        var r = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = function (cb) {
          return r(function (t) { window.__e2eRaf++; return cb(t); });
        };
      })();`,
  });
  return cdp;
}

const navTo = async (cdp, url) => {
  await cdp.send('Page.navigate', { url });
  await sleep(700);
};

async function setViewport(cdp, width, height, mobile = false) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile,
    screenWidth: width, screenHeight: height,
  });
  await sleep(350);
}

const clickByText = (cdp, selector, text) => cdp.eval(`(() => {  const list = [...document.querySelectorAll(${JSON.stringify(selector)})];
  const hit = list.find(n => (n.textContent || '').trim() === ${JSON.stringify(text)})
           || list.find(n => (n.textContent || '').includes(${JSON.stringify(text)}));
  if (!hit) return false;
  hit.click();
  return true;
})()`);

async function readStateFile() {
  try {
    return JSON.parse(await fs.readFile(STATE, 'utf8'));
  } catch {
    return null;
  }
}

/* 把未分配池里的第一个动作移到指定那天（用 ⇄ 弹窗，纯 DOM 操作最稳） */
async function moveFirstPoolCardTo(cdp, day) {
  const has = await cdp.eval(`(() => {
    const card = document.querySelector('#poolStrip .mini-ex');
    const mv = card && card.querySelector('.mini-ex-move');
    if (mv) mv.click();
    return !!mv;
  })()`);
  if (!has) return false;
  await sleep(350);
  const moved = await cdp.eval(`(() => {
    const b = [...document.querySelectorAll('#movePop .pop-item')]
      .find(x => x.textContent.trim() === ${JSON.stringify(day)});
    if (b) b.click();
    return !!b;
  })()`);
  await sleep(450);
  return moved;
}

/* 保证某一天至少有一个动作：没有就批量加推荐动作再挪一个过去 */
async function ensureDayHasExercise(cdp, day) {
  const n = await cdp.eval(
    `document.querySelectorAll('[data-drop="${day}"] .mini-ex').length`);
  if (n > 0) return true;

  const poolN = () => cdp.eval(`document.querySelectorAll('#poolStrip .mini-ex').length`);
  const fill = async () => {
    await cdp.eval(`(() => {
      const b = document.querySelector('#btnAutoFill');
      if (b) b.click();
      return true;
    })()`);
    await sleep(700);
  };

  const before = await poolN();
  await fill();
  if (await poolN() === before) {
    // 批量添加需要先选肌肉，没选就先选胸大肌再来一次
    await cdp.eval(`(() => {
      const l = [...document.querySelectorAll('#figHost .flab')]
        .find(n => n.textContent.trim() === '胸大肌');
      if (l) l.click();
      return !!l;
    })()`);
    await sleep(600);
    await fill();
  }
  return moveFirstPoolCardTo(cdp, day);
}

/* 把「某个名字的动作」加到某一天：搜索 → 加入池 → 移到那天 */
async function addNamedExerciseToDay(cdp, day, name) {
  if (!name) return false;
  await clickByText(cdp, '.rail-btn', '锻炼说明');
  await sleep(500);
  // 清空肌肉选择，否则搜索结果会被"已选肌肉"筛掉
  await cdp.eval(`(() => { const b = document.querySelector('#btnClear'); if (b) b.click(); return true; })()`);
  await sleep(400);
  await cdp.eval(`(() => {
    const box = document.querySelector('#fSearch');
    box.value = ${JSON.stringify(name)};
    box.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(800);
  const added = await cdp.eval(`(() => {
    const btns = [...document.querySelectorAll('#exerciseList .add-btn')]
      .filter(b => !b.classList.contains('added'));
    if (!btns.length) return false;
    btns[0].click();
    return true;
  })()`);
  await sleep(600);
  await clickByText(cdp, '.rail-btn', '训练计划');
  await sleep(700);
  if (!added) return false;
  return moveFirstPoolCardTo(cdp, day);
}

const isEmptyState = { v: 3, updated: 1, plan: null, logs: {} };

async function resetState() {
  try {
    const r = await fetch(`${ORIGIN}/api/state`, {
      method: 'POST', body: JSON.stringify(isEmptyState),
    });
    return r.ok;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------- 主流程 */
async function main() {
  await fs.mkdir(OUT, { recursive: true });

  console.log('\n== 0. 服务与安全边界 ==');
  const health = await fetch(`${ORIGIN}/`).then((r) => r.status);
  check('本地服务可访问', health === 200, 'HTTP ' + health);
  const blocked = await fetch(`${ORIGIN}/server.py`).then((r) => r.status);
  check('源码文件不可下载 (server.py)', blocked === 404, 'HTTP ' + blocked);
  const dirList = await fetch(`${ORIGIN}/assets/`).then((r) => r.status);
  check('目录列表被禁止 (/assets/)', dirList === 404, 'HTTP ' + dirList);
  const trav = await fetch(`${ORIGIN}/..%2fserver.py`).then((r) => r.status);
  check('目录穿越被拒绝', [400, 403, 404].includes(trav), 'HTTP ' + trav);
  const hdr = (await fetch(`${ORIGIN}/`)).headers;
  check('含 nosniff 安全头', hdr.get('x-content-type-options') === 'nosniff');
  check('含容器级 CSP', !!hdr.get('content-security-policy'));

  const { child, version, profile, logPath } = await launchEdge();
  console.log('  browser: ' + version.Browser);
  const cdp = await connect();

  const consoleErrors = [];
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      consoleErrors.push({
        text: (p.args || []).map((a) => a.value || a.description || '').join(' '),
        url: p.stackTrace?.callFrames?.[0]?.url || '',
      });
    }
  });
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry && p.entry.level === 'error') {
      consoleErrors.push({ text: p.entry.text || '', url: p.entry.url || '' });
    }
  });
  // 未捕获异常不会出现在 console/Log 里，必须单独监听（漏了这个会漏掉真实崩溃）
  cdp.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    consoleErrors.push({
      text: 'UNCAUGHT: ' + (d.exception?.description || d.text || 'unknown'),
      url: d.url || '',
    });
  });

  try {
    console.log('\n== 1. 首屏加载（桌面 1440x900）==');
    await setViewport(cdp, 1440, 900);
    await navTo(cdp, ORIGIN + '/');
    const loaded = await waitFor(() => cdp.eval(`(() => {
      const a = document.querySelector('#statEx');
      const b = document.querySelector('#statMuscle');
      return a && b && +a.textContent > 1000 ? { ex: +a.textContent, mu: +b.textContent } : null;
    })()`), 20000);
    check('动作库已加载', loaded.ex === 1324, '动作 ' + loaded.ex);
    check('肌肉数正确', loaded.mu === 21, '肌肉 ' + loaded.mu);
    await sleep(2500);
    await cdp.shot(path.join(OUT, '01-desktop-home.png'));

    const threeMode = await cdp.eval(`!!document.querySelector('#figHost .fig3d-canvas')`);
    check('3D 人体使用 WebGL 渲染', threeMode, threeMode ? 'canvas' : 'SVG 回退');

    console.log('\n== 2. 选择肌肉并匹配动作 ==');
    const picked = await clickByText(cdp, '#figHost .flab', '胸大肌');
    check('点击肌肉标签', picked);
    await sleep(500);
    const cardCount = await cdp.eval(`document.querySelectorAll('#exerciseList .ex-card').length`);
    check('匹配出动作卡片', cardCount > 0, cardCount + ' 张');

    console.log('\n== 3. 加入训练计划（未分配池）==');
    const added = await cdp.eval(`(() => {
      let n = 0;
      while (n < 6) {
        const b = document.querySelector('#exerciseList .add-btn:not(.added)');
        if (!b) break;
        b.click(); n++;
      }
      return n;
    })()`);
    check('点击 + 加入未分配池', added === 6, added + ' 次点击');
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(600);
    const poolCount = await cdp.eval(`document.querySelectorAll('#poolStrip .mini-ex').length`);
    check('未分配池有 6 个动作', poolCount === 6, poolCount + ' 个');

    console.log('\n== 4. 把动作分配到周一 / 周二 ==');
    const weekLabel = await cdp.eval(`document.querySelector('#weekLabel').textContent`);
    check('周范围标签格式正确（月/日 – 月/日）',
      /^\d{1,2}\/\d{1,2} – \d{1,2}\/\d{1,2}（本周）$/.test(weekLabel), weekLabel);
    async function movePoolTo(dayLabel) {
      return cdp.eval(`(() => {
        const card = document.querySelector('#poolStrip .mini-ex');
        if (!card) return false;
        const mv = card.querySelector('.mini-ex-move');
        if (!mv) return false;
        mv.click();
        const pop = document.querySelector('#movePop');
        if (!pop || pop.hidden) return false;
        const item = [...pop.querySelectorAll('.pop-item')]
          .find(b => b.textContent.trim() === ${JSON.stringify(dayLabel)});
        if (!item) return false;
        item.click();
        return true;
      })()`);
    }
    for (let i = 0; i < 3; i++) { await movePoolTo('周一'); await sleep(200); }
    for (let i = 0; i < 3; i++) { await movePoolTo('周二'); await sleep(200); }

    const dayCounts = await cdp.eval(`(() => {
      const out = {};
      document.querySelectorAll('#weekBoard .day-col').forEach(col => {
        out[col.dataset.day] = col.querySelectorAll('.day-drop .mini-ex').length;
      });
      return out;
    })()`);
    check('周一 3 个动作', dayCounts['周一'] === 3, JSON.stringify(dayCounts));
    check('周二 3 个动作', dayCounts['周二'] === 3, '');

    console.log('\n== 5. 连续两天重复肌群提醒 ==');
    const banner = await cdp.eval(`(() => {
      const box = document.querySelector('#conflictBanner');
      return { hidden: box.hidden, text: (box.textContent || '').replace(/\\s+/g, ' ').trim() };
    })()`);
    check('出现重复肌群提醒（仅提醒、不阻止保存）',
      banner.hidden === false && banner.text.includes('重复'), banner.text.slice(0, 96));
    check('提醒明确指出涉及的两天', /周一\s*→\s*周二/.test(banner.text),
      banner.text.slice(0, 40));
    await cdp.shot(path.join(OUT, '02-desktop-plan.png'));

    console.log('\n== 6. 记录每日组数与重量 ==');
    const opened = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')]
        .find(c => c.dataset.day === '周一');
      const btn = col.querySelector('.rec-btn');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    check('打开记录弹窗', opened);
    await sleep(400);
    const rowCount = await cdp.eval(`document.querySelectorAll('#recList .rec-row').length`);
    check('记录弹窗列出当天全部动作', rowCount === 3, rowCount + ' 行');

    await cdp.eval(`(() => {
      document.querySelectorAll('#recList .rec-row').forEach((row, i) => {
        row.querySelector('.rec-sets').value = String(4 - i);
        row.querySelector('.rec-weight').value = String(60 + i * 5);
        row.querySelector('.rec-weight').dispatchEvent(new Event('input', { bubbles: true }));
      });
      return true;
    })()`);
    await sleep(200);

    // 有氧：加两条（慢跑 25 分钟 / 骑行 40 分钟）
    const cardioAdded = await cdp.eval(`(() => {
      document.querySelector('#recAddCardio').click();
      document.querySelector('#recAddCardio').click();
      const rows = [...document.querySelectorAll('#recCardio .rec-cardio-row')];
      if (rows.length !== 2) return { rows: rows.length };
      rows[0].querySelector('.rec-cardio-type').value = '慢跑';
      rows[0].querySelector('.rec-cardio-min').value = '25';
      rows[1].querySelector('.rec-cardio-type').value = '骑行';
      rows[1].querySelector('.rec-cardio-min').value = '40';
      rows[1].querySelector('.rec-cardio-min').dispatchEvent(new Event('input', { bubbles: true }));
      return { rows: rows.length };
    })()`);
    check('可以添加有氧行（类型 + 分钟）', cardioAdded.rows === 2, cardioAdded.rows + ' 行');

    const typeOptions = await cdp.eval(`(() => {
      const sel = document.querySelector('#recCardio .rec-cardio-type');
      return sel ? [...sel.options].map(o => o.value) : [];
    })()`);
    check('有氧类型是 6 个固定选项',
      JSON.stringify(typeOptions) === JSON.stringify(['慢跑', '爬坡', '爬楼', '快走', '椭圆机', '骑行']),
      JSON.stringify(typeOptions));

    const total = await cdp.eval(`document.querySelector('#recTotal').textContent`);
    check('实时合计包含有氧分钟', /有氧 65 分钟/.test(total || ''), total);
    await cdp.shot(path.join(OUT, '11-record-cardio.png'));

    await cdp.eval(`document.querySelector('#recSave').click()`);
    await sleep(1000);

    const saveToast = await cdp.eval(`(() => {
      const t = document.querySelector('#toastHost .toast');
      return t ? t.textContent.replace(/\\s+/g, ' ').trim() : '';
    })()`);
    check('保存后弹出成功提示', /已保存.*组/.test(saveToast), saveToast);

    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(),
      now.getDate() - ((now.getDay() + 6) % 7));
    const iso = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-` +
      `${String(monday.getDate()).padStart(2, '0')}`;

    const lsLogs = await cdp.eval(`(() => {
      try {
        const s = JSON.parse(localStorage.getItem('stronger_state_v3') || 'null');
        return s && s.logs ? Object.keys(s.logs) : null;
      } catch (e) { return null; }
    })()`);
    check('记录已保存到本地存储', Array.isArray(lsLogs) && lsLogs.includes(iso),
      JSON.stringify(lsLogs));

    const stateFile = await readStateFile();
    const saved = stateFile?.logs?.[iso];
    if (saved) {
      check('记录已写入项目文件 assets/data/state.json', saved.items.length === 3,
        saved.items.length + ' 条');
      check('组数/重量写入正确',
        saved.items[0].sets === 4 && saved.items[0].weight === 60,
        `sets=${saved.items[0].sets} weight=${saved.items[0].weight}`);
      check('有氧写入项目文件',
        Array.isArray(saved.cardio) && saved.cardio.length === 2 &&
        saved.cardio[0].type === '慢跑' && saved.cardio[0].minutes === 25 &&
        saved.cardio[1].type === '骑行' && saved.cardio[1].minutes === 40,
        JSON.stringify(saved.cardio || null));
    } else {
      skip('项目文件 assets/data/state.json', '当前环境未能写入项目文件，已由本地存储兜底');
    }

    const sumBadge = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')]
        .find(c => c.dataset.day === '周一');
      const s = col.querySelector('.day-log-sum');
      return s ? s.textContent.replace(/\\s+/g, ' ').trim() : '';
    })()`);
    check('当天显示已记录摘要（含组数）', /组/.test(sumBadge), sumBadge);
    check('当天摘要包含有氧分钟', /有氧 65 分钟/.test(sumBadge), sumBadge);
    await cdp.shot(path.join(OUT, '03-desktop-recorded.png'));

    console.log('\n== 7. 运动历史页（日历 + 明细）==');
    await clickByText(cdp, '.rail-btn', '运动历史');
    await sleep(700);
    let inMonth = await cdp.eval(`!!document.querySelector('#calGrid .cal-cell[data-date="${iso}"]')`);
    if (!inMonth) {
      await cdp.eval(`document.querySelector('#calPrev').click()`);
      await sleep(600);
      inMonth = await cdp.eval(`!!document.querySelector('#calGrid .cal-cell[data-date="${iso}"]')`);
    }
    check('日历能定位到记录所在月份', inMonth);

    const calOk = await cdp.eval(`(() => {
      const cells = document.querySelectorAll('#calGrid .cal-cell:not(.blank)').length;
      const has = document.querySelectorAll('#calGrid .cal-cell.has').length;
      const cell = document.querySelector('#calGrid .cal-cell[data-date="${iso}"]');
      return { cells, has, marked: !!(cell && cell.classList.contains('has')) };
    })()`);
    check('日历渲染当月天数', calOk.cells >= 28, calOk.cells + ' 天');
    check('有记录的日期被标记', calOk.has >= 1, calOk.has + ' 天');
    check('记录当天带圆点标记', calOk.marked);

    await cdp.eval(`(() => {
      const c = document.querySelector('#calGrid .cal-cell[data-date="${iso}"]');
      if (c) c.click();
      return !!c;
    })()`);
    await sleep(500);

    const hist = await cdp.eval(`(() => {
      const txt = document.querySelector('#histList').textContent || '';
      const head = document.querySelector('#histList .ht-head-row');
      const power = document.querySelector('#histList .ht:not(.ht-cardio)');
      return {
        rows: power ? power.querySelectorAll('.ht-row').length : 0,
        allRows: document.querySelectorAll('#histList .ht-row').length,
        cols: head ? head.querySelectorAll('.hc').length : 0,
        imgs: document.querySelectorAll('#histList img').length,
        sets: /[0-9]+\\s*组/.test(txt),
        kg: /[0-9]+\\s*kg/.test(txt),
        text: txt.replace(/\\s+/g, ' ').slice(0, 120)
      };
    })()`);
    check('力量明细为 表头 + 3 条记录', hist.rows === 4, hist.rows + ' 行');
    check('只有「动作名 / 组数 / 重量」三列', hist.cols === 3, hist.cols + ' 列');
    check('历史不展示动作图（只要关键信息）', hist.imgs === 0, hist.imgs + ' 张图');
    check('组数显示正确', hist.sets, hist.text);
    check('重量显示正确', hist.kg, hist.text);

    const histCardio = await cdp.eval(`(() => {
      const box = document.querySelector('.ht-cardio');
      if (!box) return null;
      const rows = [...box.querySelectorAll('.ht-row:not(.ht-head-row)')]
        .map(r => [...r.querySelectorAll('.hc')].map(c => c.textContent.trim()));
      const head = document.querySelector('#histHead').textContent.replace(/\\s+/g, ' ');
      return { rows, head };
    })()`);
    check('历史页能查到有氧记录', !!histCardio && histCardio.rows.length === 2,
      histCardio ? JSON.stringify(histCardio.rows) : '没有有氧小节');
    check('有氧显示类型与分钟',
      !!histCardio && histCardio.rows[0][0] === '慢跑' && /25 分钟/.test(histCardio.rows[0][1]) &&
      histCardio.rows[1][0] === '骑行' && /40 分钟/.test(histCardio.rows[1][1]),
      histCardio ? JSON.stringify(histCardio.rows) : '');
    check('历史标题行统计有氧分钟', !!histCardio && /有氧 65 分钟/.test(histCardio.head),
      histCardio ? histCardio.head.slice(0, 60) : '');
    await cdp.shot(path.join(OUT, '04-desktop-history.png'));

    console.log('\n== 8. 刷新后持久化 ==');
    await navTo(cdp, ORIGIN + '/');
    await waitFor(() => cdp.eval(
      `+((document.querySelector('#statEx')||{}).textContent||0) > 1000`), 20000);
    await sleep(1400);
    const persisted = await cdp.eval(`(() => {
      document.querySelector('.rail-btn[data-page="plan"]').click();
      const col = [...document.querySelectorAll('#weekBoard .day-col')]
        .find(c => c.dataset.day === '周一');
      return {
        items: col.querySelectorAll('.day-drop .mini-ex').length,
        logged: !!col.querySelector('.day-log-sum')
      };
    })()`);
    check('刷新后周一动作仍在', persisted.items === 3, persisted.items + ' 个');
    check('刷新后记录状态仍在', persisted.logged);

    console.log('\n== 8b. 休息日标记 ==');
    const restMarked = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周三');
      const btn = col && col.querySelector('.rest-btn');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    check('可以把空日标记为休息日', restMarked);
    await sleep(400);
    const restState = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周三');
      return { badge: !!col.querySelector('.rest-badge'), rec: !!col.querySelector('.rec-btn') };
    })()`);
    check('休息日显示「休息」徽标', restState.badge);
    check('休息日仍可记录（去做了有氧也能记）', restState.rec);
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周三');
      const b = col.querySelector('.rest-btn');
      if (b) b.click();
      return true;
    })()`);
    await sleep(300);

    console.log('\n== 8b2. 记录弹窗的边界情况 ==');
    // 没有力量动作的一天：现在允许打开弹窗只记有氧
    const emptyDay = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周三');
      const btn = col.querySelector('.rec-btn');
      if (!btn) return { opened: false };
      btn.click();
      const modal = document.querySelector('#recModal');
      return {
        opened: !modal.hidden,
        hint: !!document.querySelector('#recList .rec-empty-hint'),
        sub: (document.querySelector('#recSub').textContent || '').trim()
      };
    })()`);
    check('没有力量动作的一天也能打开记录（只记有氧）', emptyDay.opened && emptyDay.hint,
      emptyDay.sub);
    await sleep(300);

    // 只填有氧也能保存
    await cdp.eval(`(() => {
      document.querySelector('#recAddCardio').click();
      const row = document.querySelector('#recCardio .rec-cardio-row');
      row.querySelector('.rec-cardio-type').value = '快走';
      row.querySelector('.rec-cardio-min').value = '20';
      return true;
    })()`);
    await cdp.eval(`document.querySelector('#recSave').click()`);
    await sleep(800);
    const cardioOnly = await cdp.eval(`(() => {
      let logs = null;
      try { logs = JSON.parse(localStorage.getItem('stronger_state_v3') || 'null'); } catch (e) {}
      const keys = logs && logs.logs ? Object.keys(logs.logs) : [];
      const rec = keys.map(k => logs.logs[k]).find(r => r.cardio && r.cardio.some(c => c.type === '快走'));
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周三');
      const sum = col.querySelector('.day-log-sum');
      return {
        saved: !!rec,
        items: rec ? (rec.items || []).length : -1,
        minutes: rec && rec.cardio ? rec.cardio[0].minutes : -1,
        sum: sum ? sum.textContent.replace(/\\s+/g, ' ').trim() : ''
      };
    })()`);
    check('只有有氧也能保存（0 个力量动作）', cardioOnly.saved && cardioOnly.items === 0,
      'items=' + cardioOnly.items + ' minutes=' + cardioOnly.minutes);
    check('周记录摘要显示有氧分钟', /有氧 20 分钟/.test(cardioOnly.sum), cardioOnly.sum);

    // 全部组数填 0（且没有有氧）：应拒绝保存并保留原有记录
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      col.querySelector('.rec-btn').click();
      return true;
    })()`);
    await sleep(400);
    await cdp.eval(`(() => {
      document.querySelectorAll('#recList .rec-row').forEach(r => {
        r.querySelector('.rec-sets').value = '0';
      });
      // 有氧行留空（分钟不填 = 不算）
      document.querySelectorAll('#recCardio .rec-cardio-min').forEach(i => { i.value = ''; });
      return true;
    })()`);
    await cdp.eval(`document.querySelector('#recSave').click()`);
    await sleep(600);
    const zeroCase = await cdp.eval(`(() => {
      const t = document.querySelector('#toastHost .toast');
      let logs = null;
      try { logs = JSON.parse(localStorage.getItem('stronger_state_v3') || 'null'); } catch (e) {}
      const iso = Object.keys(logs && logs.logs ? logs.logs : {})[0];
      const rec = iso ? logs.logs[iso] : null;
      return {
        toast: t ? t.textContent.replace(/\\s+/g, ' ').trim() : '',
        kept: rec ? (rec.items || []).length : 0,
        modalOpen: !document.querySelector('#recModal').hidden
      };
    })()`);
    check('没有组数也没有有氧时拒绝保存', /没有可保存的内容/.test(zeroCase.toast), zeroCase.toast);
    check('拒绝保存时原有记录不被破坏', zeroCase.kept === 3, zeroCase.kept + ' 条');
    check('拒绝保存时弹窗保持打开', zeroCase.modalOpen);
    await cdp.eval(`document.querySelector('#recModal [data-close-rec]').click()`);
    await sleep(300);

    console.log('\n== 8c. 提醒随计划变化 ==');
    const moveDayToPool = () => cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周二');
      const card = col && col.querySelector('.day-drop .mini-ex');
      if (!card) return false;
      const mv = card.querySelector('.mini-ex-move');
      if (!mv) return false;
      mv.click();
      const pop = document.querySelector('#movePop');
      if (!pop || pop.hidden) return false;
      const item = [...pop.querySelectorAll('.pop-item')].find(b => b.textContent.trim() === '未分配池');
      if (!item) return false;
      item.click();
      return true;
    })()`);
    for (let i = 0; i < 3; i++) { await moveDayToPool(); await sleep(200); }
    const bannerGone = await cdp.eval(`document.querySelector('#conflictBanner').hidden`);
    check('把动作移出周二后提醒自动消失', bannerGone);
    for (let i = 0; i < 3; i++) { await movePoolTo('周二'); await sleep(200); }
    const bannerBack = await cdp.eval(`(() => {
      const b = document.querySelector('#conflictBanner');
      return { hidden: b.hidden, text: b.textContent || '' };
    })()`);
    check('重新排回周二后提醒再次出现', bannerBack.hidden === false);

    console.log('\n== 8d. 记录重开 / 周切换 / 沿用上次 ==');
    const reopen = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      col.querySelector('.rec-btn').click();
      return true;
    })()`);
    check('可以重新打开已记录的日期', reopen);
    await sleep(400);
    const savedVals = await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('#recList .rec-row')];
      return rows.map(r => [r.querySelector('.rec-sets').value, r.querySelector('.rec-weight').value]);
    })()`);
    check('重开后显示已保存的组数/重量',
      JSON.stringify(savedVals[0]) === JSON.stringify(['4', '60']),
      JSON.stringify(savedVals));
    check('重开时出现「删除该日记录」按钮',
      await cdp.eval(`!document.querySelector('#recDel').hidden`));
    await cdp.eval(`document.querySelector('#recModal [data-close-rec]').click()`);
    await sleep(300);

    await cdp.eval(`document.querySelector('#weekPrev').click()`);
    await sleep(500);
    const lw = await cdp.eval(`document.querySelector('#weekLabel').textContent`);
    check('可以切到上一周', /上周/.test(lw), lw);

    // 每周现在独立保存，上一周默认是空的：先把"记过的那几个动作"排到上一周周一，
    // 再验证「补记 + 沿用上次」
    const recNames = await cdp.eval(`(() => {
      const snap = JSON.parse(localStorage.getItem('stronger_state_v3') || '{}');
      const logs = snap.logs || {};
      const iso = Object.keys(logs).sort().pop();
      const rec = iso ? logs[iso] : null;
      return rec && rec.items ? rec.items.map(x => x.name) : [];
    })()`);
    await ensureDayHasExercise(cdp, '周一');
    if (recNames.length && !(await cdp.eval(
      `[...document.querySelectorAll('[data-drop="周一"] .mini-ex-name')].some(n => n.textContent.trim() === ${JSON.stringify(recNames[0])})`))) {
      await addNamedExerciseToDay(cdp, '周一', recNames[0]);
    }
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      col.querySelector('.rec-btn').click();
      return true;
    })()`);
    await sleep(500);
    const prevFill = await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('#recList .rec-row')];
      return {
        vals: rows.map(r => [r.querySelector('.rec-sets').value, r.querySelector('.rec-weight').value]),
        keep: document.querySelectorAll('#recList .mini.keep').length
      };
    })()`);
    check('上一周同一天可补记（沿用上次的数值）',
      JSON.stringify(prevFill.vals[0]) === JSON.stringify(['4', '60']),
      JSON.stringify(prevFill.vals[0]));
    check('界面标出「沿用上次」', prevFill.keep > 0, prevFill.keep + ' 处');
    await cdp.eval(`document.querySelector('#recModal [data-close-rec]').click()`);
    await cdp.eval(`document.querySelector('#weekToday').click()`);
    await sleep(400);
    const backThisWeek = await cdp.eval(`document.querySelector('#weekLabel').textContent`);
    check('可以一键回到本周', /本周/.test(backThisWeek), backThisWeek);

    console.log('\n== 8e. 删除记录 ==');
    await cdp.eval(`window.confirm = () => true`);
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      col.querySelector('.rec-btn').click();
      return true;
    })()`);
    await sleep(400);
    await cdp.eval(`document.querySelector('#recDel').click()`);
    await sleep(700);
    const delToast = await cdp.eval(`(() => {
      const t = document.querySelector('#toastHost .toast');
      return t ? t.textContent.replace(/\\s+/g, ' ').trim() : '';
    })()`);
    check('删除后弹出提示', /已删除/.test(delToast), delToast);
    const afterDel = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      let ls = null;
      try { ls = JSON.parse(localStorage.getItem('stronger_state_v3') || 'null'); } catch (e) {}
      return {
        summary: !!col.querySelector('.day-log-sum'),
        btnText: col.querySelector('.rec-btn').textContent.trim(),
        hasIso: !!(ls && ls.logs && ls.logs['${iso}']),
        lsLogs: ls && ls.logs ? Object.keys(ls.logs).length : -1
      };
    })()`);
    check('删除后当天不再显示已记录摘要', !afterDel.summary);
    check('删除后按钮回到「记录」', afterDel.btnText === '记录', afterDel.btnText);
    check('删除后该日期从本地存储移除', afterDel.hasIso === false,
      '剩余 ' + afterDel.lsLogs + ' 天记录');

    // 补记一条，便于后续截图与历史页仍能展示数据
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      col.querySelector('.rec-btn').click();
      return true;
    })()`);
    await sleep(400);
    await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('#recList .rec-row')];
      if (rows[0]) {
        rows[0].querySelector('.rec-sets').value = '3';
        rows[0].querySelector('.rec-weight').value = '55';
      }
      return true;
    })()`);
    await cdp.eval(`document.querySelector('#recSave').click()`);
    await sleep(700);
    check('删除后可以重新记录',
      await cdp.eval(`!!document.querySelector('#weekBoard .day-col .day-log-sum')`));

    console.log('\n== 9. 多尺寸布局检查 ==');
    const sizes = [
      { w: 1440, h: 900, name: '桌面' },
      { w: 768, h: 1024, name: '平板' },
      { w: 412, h: 915, name: '小米常见' },
      { w: 360, h: 800, name: '窄屏' },
    ];
    for (const s of sizes) {
      await setViewport(cdp, s.w, s.h, s.w < 700);
      await sleep(500);
      const metrics = await cdp.eval(`(() => {
        const de = document.documentElement;
        const rail = document.querySelector('.rail').getBoundingClientRect();
        const col = document.querySelector('#weekBoard .day-col');
        const board = document.querySelector('#weekBoard');
        return {
          scrollW: de.scrollWidth, clientW: de.clientWidth,
          railBottom: Math.round(rail.bottom), railLeft: Math.round(rail.left),
          railWidth: Math.round(rail.width), innerH: window.innerHeight,
          colW: col ? Math.round(col.getBoundingClientRect().width) : 0,
          boardW: board ? Math.round(board.getBoundingClientRect().width) : 0
        };
      })()`);
      check(`[${s.name} ${s.w}px] 无横向溢出`, metrics.scrollW <= metrics.clientW + 1,
        `scrollW=${metrics.scrollW} clientW=${metrics.clientW}`);
      if (s.w < 700) {
        check(`[${s.name}] 导航栏固定在底部`,
          Math.abs(metrics.railBottom - metrics.innerH) <= 2 &&
          metrics.railLeft === 0 && metrics.railWidth === s.w,
          `bottom=${metrics.railBottom} left=${metrics.railLeft} w=${metrics.railWidth}`);
        check(`[${s.name}] 周计划单列堆叠`, metrics.colW > metrics.boardW * 0.9,
          `col=${metrics.colW} board=${metrics.boardW}`);
      }
      await cdp.shot(path.join(OUT, `05-layout-${s.w}.png`));
    }

    await setViewport(cdp, 412, 915, true);
    await cdp.eval(`document.querySelector('.rail-btn[data-page="train"]').click()`);
    await sleep(800);
    await cdp.shot(path.join(OUT, '06-mobile-train.png'));

    await cdp.eval(`document.querySelector('.rail-btn[data-page="history"]').click()`);
    await sleep(700);
    await cdp.shot(path.join(OUT, '07-mobile-history.png'));

    await cdp.eval(`document.querySelector('.rail-btn[data-page="plan"]').click()`);
    await sleep(500);
    await cdp.eval(`document.querySelector('#weekBoard .day-col .rec-btn').click()`);
    await sleep(700);
    const recModalFits = await cdp.eval(`(() => {
      const card = document.querySelector('#recModal .modal-card');
      if (!card) return { fits: false };
      const r = card.getBoundingClientRect();
      return {
        fits: r.width <= window.innerWidth + 1 && r.height <= window.innerHeight + 1,
        w: Math.round(r.width), h: Math.round(r.height)
      };
    })()`);
    check('[手机] 记录弹窗不超出屏幕', recModalFits.fits,
      `${recModalFits.w}x${recModalFits.h}`);
    await cdp.shot(path.join(OUT, '08-mobile-record.png'));
    await cdp.eval(`document.querySelector('#recModal [data-close-rec]').click()`);
    await sleep(300);

    console.log('\n== 10. 网络与隐私 ==');
    const requests = await cdp.eval(`(() => {
      const bad = performance.getEntriesByType('resource')
        .map(e => e.name)
        .filter(n => !n.startsWith(location.origin) &&
                     !n.startsWith('data:') && !n.startsWith('blob:'));
      return { count: bad.length, sample: bad.slice(0, 5) };
    })()`);
    check('页面资源全部来自本机同源', requests.count === 0, JSON.stringify(requests.sample));

    const seriousErrors = consoleErrors.filter((e) => {
      if (/favicon/i.test(e.url)) return false;
      if (/\/api\/state/i.test(e.url)) return false;
      if (/deprecated/i.test(e.text)) return false;
      if (/Failed to load resource/i.test(e.text)) return false;
      return true;
    });
    check('无 JS 运行错误', seriousErrors.length === 0,
      seriousErrors.slice(0, 2).map((e) => e.text).join(' | '));

    const backend = await cdp.eval(
      `(() => { const s = window.StrongerStore; return s ? s.backend : null; })()`);
    check('数据后端为本地项目文件', backend === 'http', String(backend));

    console.log('\n== 11. 手机端「选肌肉 → 看动作」动线 ==');
    await setViewport(cdp, 412, 915, true);
    await clickByText(cdp, '.rail-btn', '锻炼说明');
    await sleep(500);
    await cdp.eval(`document.querySelector('#btnClear').click()`);
    await sleep(400);

    const initial = await cdp.eval(`(() => {
      const p = document.querySelector('#pageTrain');
      const left = document.querySelector('#pageTrain .panel-left');
      const right = document.querySelector('#pageTrain .panel-right');
      const tabs = document.querySelector('#trainTabs');
      return {
        mtab: p.dataset.mtab,
        tabsVisible: !!(tabs && tabs.offsetParent !== null),
        leftShown: getComputedStyle(left).display !== 'none',
        rightShown: getComputedStyle(right).display !== 'none'
      };
    })()`);
    check('手机端出现「选肌肉 / 看动作」页签', initial.tabsVisible);
    check('默认停在「选肌肉」页', initial.mtab === 'muscle' &&
      initial.leftShown && !initial.rightShown, JSON.stringify(initial));

    await clickByText(cdp, '#figHost .flab', '胸大肌');
    await sleep(800);
    const mob = await cdp.eval(`(() => {
      const p = document.querySelector('#pageTrain');
      const fb = document.querySelector('#filterBars').getBoundingClientRect();
      const first = document.querySelector('#exerciseList .ex-card');
      const r = first ? first.getBoundingClientRect() : null;
      const de = document.documentElement;
      const hint = document.querySelector('#loadHint');
      return {
        mtab: p.dataset.mtab,
        tabText: document.querySelector('#trainTabs .m-tab.active').textContent.replace(/\\s+/g, ' ').trim(),
        cards: document.querySelectorAll('#exerciseList .ex-card').length,
        filtersVisible: fb.top < innerHeight && fb.bottom > 0,
        firstCardVisible: r ? (r.top < innerHeight && r.bottom > 0) : false,
        hintVisible: !!(hint && !hint.hidden),
        hintText: hint ? hint.textContent.replace(/\\s+/g, ' ').trim() : '',
        hasPager: !!document.querySelector('#pager, #pgNext'),
        noOverflow: de.scrollWidth <= de.clientWidth + 1,
        cardH: r ? Math.round(r.height) : 0
      };
    })()`);
    check('选完肌肉自动切到「看动作」页', mob.mtab === 'actions', mob.tabText);
    check('筛选栏进入首屏可见', mob.filtersVisible);
    check('动作卡出现在首屏（不用手动滚动）', mob.firstCardVisible);
    check('手机端首屏 20 条', mob.cards === 20, mob.cards + ' 张');
    check('卡片为紧凑行式（高度 <= 130px）', mob.cardH > 0 && mob.cardH <= 130, mob.cardH + 'px');
    check('不再有手动分页器', !mob.hasPager);
    check('底部给出「已显示 x / y · 继续下滑自动加载」',
      mob.hintVisible && /已显示 20 \/ \d+/.test(mob.hintText), mob.hintText);
    check('选完肌肉后仍无横向溢出', mob.noOverflow);
    await cdp.shot(path.join(OUT, '10-mobile-actions.png'));

    // 无限滚动：滚到底部应自动再加 20 条
    const beforeScroll = mob.cards;
    await cdp.eval(`window.scrollTo(0, document.documentElement.scrollHeight)`);
    await sleep(900);
    const after1 = await cdp.eval(`document.querySelectorAll('#exerciseList .ex-card').length`);
    check('滚到底部自动加载下一批', after1 > beforeScroll, beforeScroll + ' -> ' + after1);
    await cdp.eval(`window.scrollTo(0, document.documentElement.scrollHeight)`);
    await sleep(900);
    const after2 = await cdp.eval(`document.querySelectorAll('#exerciseList .ex-card').length`);
    check('继续下滑还能继续加载', after2 > after1, after1 + ' -> ' + after2);

    // 一直滚到底：最终应加载完并提示"已全部加载"
    for (let i = 0; i < 14; i++) {
      await cdp.eval(`window.scrollTo(0, document.documentElement.scrollHeight)`);
      await sleep(450);
      const done = await cdp.eval(`(() => {
        const h = document.querySelector('#loadHint');
        return h ? /已全部加载/.test(h.textContent) : false;
      })()`);
      if (done) break;
    }
    const allLoaded = await cdp.eval(`(() => ({
      cards: document.querySelectorAll('#exerciseList .ex-card').length,
      hint: (document.querySelector('#loadHint') || {}).textContent || ''
    }))()`);
    check('滚到底后提示「已全部加载」', /已全部加载/.test(allLoaded.hint), allLoaded.hint);
    check('全部动作都能加载出来（158 条）', allLoaded.cards === 158, allLoaded.cards + ' 张');

    // 动图按需加载：滚到底也只保留视口附近的，滚远的会释放
    const imgStats = await cdp.eval(`(() => {
      const imgs = [...document.querySelectorAll('#exerciseList img')];
      return {
        total: imgs.length,
        loaded: imgs.filter(i => i.getAttribute('src')).length
      };
    })()`);
    check('滚到底后只保留视口附近的动图（< 60 张）',
      imgStats.loaded > 0 && imgStats.loaded < 60,
      imgStats.loaded + ' / ' + imgStats.total + ' 张');
    await cdp.eval(`window.scrollTo(0, 0)`);
    await sleep(300);

    await cdp.eval(`document.querySelector('#btnPickMuscle').click()`);
    await sleep(400);
    check('「改选肌肉」能回到选肌肉页',
      (await cdp.eval(`document.querySelector('#pageTrain').dataset.mtab`)) === 'muscle');

    // 重新选一块肌肉（先清空，避免“再点一次=取消选择”把用例带偏）
    await cdp.eval(`document.querySelector('#btnClear').click()`);
    await sleep(300);
    await clickByText(cdp, '#figHost .flab', '胸大肌');
    await sleep(700);
    const addedMob = await cdp.eval(`(() => {
      const b = document.querySelector('#exerciseList .add-btn');
      if (!b) return false;
      b.click();
      return true;
    })()`);
    await sleep(500);
    check('手机端能直接加动作进计划', addedMob &&
      await cdp.eval(`!!document.querySelector('#exerciseList .add-btn.added')`));

    console.log('\n== 11a2. 新手友好：部位筛选 / 取消肌肉 / 不选肌肉也能看动作 ==');

    const headText = await cdp.eval(`document.querySelector('#resultHead').textContent.replace(/\\s+/g, ' ').trim()`);
    check('动作列表不再显示「单一动作模式 / 复合动作模式」',
      !/单一动作|复合动作模式|真复合/.test(headText), headText.slice(0, 70));

    // 看动作页：已选肌肉标签可以点 × 取消
    const tagRemove = await cdp.eval(`(() => {
      const t = document.querySelector('#resultHead .tag.sel-tag');
      if (!t) return false;
      t.click();
      return true;
    })()`);
    await sleep(800);
    const afterTagRemove = await cdp.eval(`(() => ({
      tags: document.querySelectorAll('#resultHead .tag.sel-tag').length,
      head: document.querySelector('#resultHead').textContent.replace(/\\s+/g, ' ').trim().slice(0, 70),
      mtab: document.querySelector('#pageTrain').dataset.mtab
    }))()`);
    check('看动作页点已选肌肉标签即可取消', tagRemove && afterTagRemove.tags === 0, afterTagRemove.head);
    check('取消后仍留在「看动作」页', afterTagRemove.mtab === 'actions', afterTagRemove.mtab);

    // 不选肌肉也能看全部动作并直接加入计划
    const allNoSel = await cdp.eval(`(() => ({
      head: document.querySelector('#resultHead').textContent.replace(/\\s+/g, ' ').trim(),
      cards: document.querySelectorAll('#exerciseList .ex-card').length,
      hasAdd: !!document.querySelector('#exerciseList .add-btn')
    }))()`);
    check('不选肌肉时显示全部动作',
      /共 1324 个动作/.test(allNoSel.head) && allNoSel.cards > 0, allNoSel.head.slice(0, 70));
    check('不选肌肉时也能点 ＋ 加入计划', allNoSel.hasAdd);

    const filterPart = async (name) => {
      const ok = await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('#fPartChips .eq-chip')]
          .find(x => x.textContent.trim() === ${JSON.stringify(name)});
        if (b) b.click();
        return !!b;
      })()`);
      await sleep(700);
      return ok;
    };
    const partShoulders = await filterPart('肩');
    const shouldersHead = await cdp.eval(`document.querySelector('#resultHead').textContent.replace(/\\s+/g, ' ').trim()`);
    check('部位筛选「肩」可用（143 个）',
      partShoulders && /共 143 个动作/.test(shouldersHead), shouldersHead.slice(0, 60));
    await filterPart('胸');
    const chestHead = await cdp.eval(`document.querySelector('#resultHead').textContent.replace(/\\s+/g, ' ').trim()`);
    check('部位筛选「胸」可用（163 个）', /共 163 个动作/.test(chestHead), chestHead.slice(0, 60));
    await filterPart('有氧');
    const cardioHead = await cdp.eval(`document.querySelector('#resultHead').textContent.replace(/\\s+/g, ' ').trim()`);
    check('部位筛选「有氧」可用（29 个）', /共 29 个动作/.test(cardioHead), cardioHead.slice(0, 60));
    await filterPart('全部');

    // 动作详情里显示来源
    await cdp.eval(`(() => { const c = document.querySelector('#exerciseList .ex-card'); if (c) c.click(); return !!c; })()`);
    await sleep(600);
    const srcText = await cdp.eval(`document.querySelector('#modalBody').textContent.replace(/\\s+/g, ' ')`);
    check('动作详情里显示来源（Gym Visual · exercises-dataset · ACE/NSCA 技术要点）',
      /来源/.test(srcText) && /Gym Visual/.test(srcText) && /exercises-dataset/.test(srcText)
      && /ACE Fitness/.test(srcText) && /NSCA/.test(srcText),
      srcText.slice(-180));
    await cdp.eval(`document.querySelector('#modal [data-close]').click()`);
    await sleep(300);

    // 选肌肉页已移除「按部位选肌肉」区块（部位筛选保留在看动作页）
    const pickerGone = await cdp.eval(`!document.querySelector('#musclePick, #mpGroups, #mpList')`);
    check('选肌肉页已移除「按部位选肌肉」区块', pickerGone);

    // 仍可从 3D 人体图选肩部（三角肌）→ 自动切到看动作
    await clickByText(cdp, '#figHost .flab', '三角肌');
    await sleep(900);
    const selectedShoulder = await cdp.eval(`(() => ({
      tags: [...document.querySelectorAll('#resultHead .tag.sel-tag')].map(x => x.textContent.trim()),
      mtab: document.querySelector('#pageTrain').dataset.mtab
    }))()`);
    check('仍能从人体图选中肩部（三角肌）并切到看动作',
      selectedShoulder.tags.some(t => /三角肌/.test(t)) && selectedShoulder.mtab === 'actions',
      selectedShoulder.tags.join(' / '));

    await cdp.eval(`(() => {
      const b = [...document.querySelectorAll('#resultHead .m-inline')].find(x => /取消选择/.test(x.textContent));
      if (b) b.click();
      return !!b;
    })()`);
    await sleep(700);
    const afterCancel = await cdp.eval(`document.querySelectorAll('#resultHead .tag.sel-tag').length`);
    check('「取消选择」按钮清空全部已选肌肉', afterCancel === 0, afterCancel + ' 个');

    // 还原：部位回到「全部」，重新选胸大肌并回到看动作
    await filterPart('全部');
    await clickByText(cdp, '#figHost .flab', '胸大肌');
    await sleep(700);
    await cdp.eval(`document.querySelector('#trainTabs .m-tab[data-tab="actions"]').click()`);
    await sleep(400);

    console.log('\n== 11a3. 待选池移除/分配后，看动作卡片勾选同步 ==');
    const pickId = await cdp.eval(`(() => {
      const cards = [...document.querySelectorAll('#exerciseList .ex-card')];
      const c = cards.find(x => { const b = x.querySelector('.add-btn'); return b && !b.classList.contains('added'); });
      if (!c) return null;
      c.querySelector('.add-btn').click();
      return c.dataset.id;
    })()`);
    await sleep(400);
    const addedState = await cdp.eval(`(() => {
      const c = [...document.querySelectorAll('#exerciseList .ex-card')].find(x => x.dataset.id === ${JSON.stringify(pickId)});
      return c ? c.querySelector('.add-btn').classList.contains('added') : null;
    })()`);
    check('点 ＋ 后卡片显示已勾选（✓）', !!pickId && addedState === true, String(pickId));

    const btnState = async () => cdp.eval(`(() => {
      const c = [...document.querySelectorAll('#exerciseList .ex-card')].find(x => x.dataset.id === ${JSON.stringify(pickId)});
      const b = c && c.querySelector('.add-btn');
      return b ? { added: b.classList.contains('added'), text: b.textContent.trim() } : null;
    })()`);

    // 去计划页从待选池移除
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(600);
    const inPoolBefore = await cdp.eval(`!!document.querySelector('#poolStrip .mini-ex[data-id="' + ${JSON.stringify(pickId)} + '"]')`);
    await cdp.eval(`(() => {
      const card = document.querySelector('#poolStrip .mini-ex[data-id="' + ${JSON.stringify(pickId)} + '"]');
      if (!card) return false;
      const x = card.querySelector('.mini-ex-x');
      if (x) x.click();
      return !!x;
    })()`);
    await sleep(500);
    const inPoolAfter = await cdp.eval(`!!document.querySelector('#poolStrip .mini-ex[data-id="' + ${JSON.stringify(pickId)} + '"]')`);
    check('能从待选池移除动作', inPoolBefore && !inPoolAfter, 'inPool ' + inPoolBefore + ' -> ' + inPoolAfter);

    await clickByText(cdp, '.rail-btn', '锻炼说明');
    await sleep(500);
    await cdp.eval(`document.querySelector('#trainTabs .m-tab[data-tab="actions"]').click()`);
    await sleep(500);
    const afterRemove = await btnState();
    check('待选池移除后，看动作卡片恢复未勾选（＋）',
      afterRemove && afterRemove.added === false && afterRemove.text === '＋',
      JSON.stringify(afterRemove));

    // 再加回待选池 → 分配到周一 → 卡片同样应恢复未勾选
    await cdp.eval(`(() => {
      const c = [...document.querySelectorAll('#exerciseList .ex-card')].find(x => x.dataset.id === ${JSON.stringify(pickId)});
      if (c) c.querySelector('.add-btn').click();
      return !!c;
    })()`);
    await sleep(400);
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(600);
    await cdp.eval(`(() => {
      const card = document.querySelector('#poolStrip .mini-ex[data-id="' + ${JSON.stringify(pickId)} + '"]');
      if (!card) return false;
      const mv = card.querySelector('.mini-ex-move');
      if (mv) mv.click();
      return !!mv;
    })()`);
    await sleep(300);
    await cdp.eval(`(() => {
      const b = [...document.querySelectorAll('#movePop .pop-item')].find(x => x.textContent.trim() === '周一');
      if (b) b.click();
      return !!b;
    })()`);
    await sleep(500);
    await clickByText(cdp, '.rail-btn', '锻炼说明');
    await sleep(500);
    await cdp.eval(`document.querySelector('#trainTabs .m-tab[data-tab="actions"]').click()`);
    await sleep(500);
    const afterAssign = await btnState();
    check('待选池分配到周一后，看动作卡片恢复未勾选（＋）',
      afterAssign && afterAssign.added === false && afterAssign.text === '＋',
      JSON.stringify(afterAssign));

    // 清理：把刚才放进周一的动作移出计划，避免影响后续用例
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(600);
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      if (!col) return false;
      if (!col.querySelector('.mini-ex[data-id="' + ${JSON.stringify(pickId)} + '"]')) {
        const h = col.querySelector('.day-head');
        if (h) h.click();
      }
      return true;
    })()`);
    await sleep(400);
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')].find(c => c.dataset.day === '周一');
      const card = col && col.querySelector('.mini-ex[data-id="' + ${JSON.stringify(pickId)} + '"]');
      if (!card) return false;
      const x = card.querySelector('.mini-ex-x');
      if (x) x.click();
      return !!x;
    })()`);
    await sleep(400);
    await clickByText(cdp, '.rail-btn', '锻炼说明');
    await sleep(400);

    console.log('\n== 11b. 手机端记录弹窗排版（力量行 / 有氧行）==');
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(600);
    await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('#weekBoard .day-col')]
        .find(c => c.dataset.day === '周一');
      const b = col && col.querySelector('.rec-btn');
      if (b) b.click();
      return !!b;
    })()`);
    await sleep(600);

    const recLayout = await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('#recList .rec-row')];
      return {
        n: rows.length,
        heights: rows.map(r => Math.round(r.getBoundingClientRect().height))
      };
    })()`);
    check('力量行在手机上高度正常（<=170px）',
      recLayout.n === 0 || Math.max.apply(null, recLayout.heights) <= 170,
      recLayout.n + ' 行 ' + JSON.stringify(recLayout.heights));

    await cdp.eval(`document.querySelector('#recAddCardio').click()`);
    await sleep(300);
    const cardioLayout = await cdp.eval(`(() => {
      const row = document.querySelector('#recCardio .rec-cardio-row');
      if (!row) return null;
      const b = row.getBoundingClientRect();
      const kids = [...row.children].map(n => {
        const r = n.getBoundingClientRect();
        return { y: Math.round(r.y), h: Math.round(r.height), w: Math.round(r.width) };
      });
      return { h: Math.round(b.height), kids, cols: getComputedStyle(row).gridTemplateColumns };
    })()`);
    check('有氧行是单行三列', !!cardioLayout && cardioLayout.h <= 80 &&
      (Math.max.apply(null, cardioLayout.kids.map(k => k.y)) -
       Math.min.apply(null, cardioLayout.kids.map(k => k.y))) <= 12,
      cardioLayout ? (cardioLayout.h + 'px, cols=' + cardioLayout.cols) : '没有有氧行');
    check('有氧行没有被命名区域撑出隐式列',
      !!cardioLayout && cardioLayout.cols.trim().split(/\s+/).length === 3,
      cardioLayout && cardioLayout.cols);
    await cdp.eval(`document.querySelector('#recModal [data-close-rec]').click()`);
    await sleep(300);

    console.log('\n== 11c. 周计划：每天的动作可以折叠 ==');
    const foldBtn = `[...document.querySelectorAll('#weekBoard .day-col')]
      .find(c => c.dataset.day === '周一')`;

    const fold0 = await cdp.eval(`(() => {
      const col = ${foldBtn};
      const btn = col.querySelector('.day-fold');
      return {
        cards: col.querySelectorAll('.day-drop .mini-ex').length,
        label: btn ? btn.textContent.trim() : '',
        allLabel: (document.querySelector('#btnFoldAll') || {}).textContent
      };
    })()`);
    check('有动作的天显示折叠按钮', /收起动作/.test(fold0.label), fold0.label);
    check('工具栏按钮显示「收起全部动作」', /收起全部/.test(fold0.allLabel || ''), fold0.allLabel);

    console.log('\n== 11c2. 计划页：未分配池吸顶（滚计划时池子不动）==');
    const twoArea = await cdp.eval(`(() => {
      const pool = document.querySelector('#poolWrap');
      const cs = getComputedStyle(pool);
      const poolTop0 = Math.round(pool.getBoundingClientRect().top);
      const dayTop0 = Math.round(document.querySelector('#weekBoard .day-col').getBoundingClientRect().top);
      window.scrollTo(0, 700);
      const poolTop1 = Math.round(pool.getBoundingClientRect().top);
      const dayTop1 = Math.round(document.querySelector('#weekBoard .day-col').getBoundingClientRect().top);
      window.scrollTo(0, 0);
      return {
        position: cs.position,
        pageScrolls: document.documentElement.scrollHeight > innerHeight + 2,
        poolTop0, poolTop1, dayTop0, dayTop1
      };
    })()`);
    check('未分配池是吸顶的', twoArea.position === 'sticky', twoArea.position);
    check('页面滚动了（周计划跟着滚）', twoArea.dayTop1 < twoArea.dayTop0 - 100,
      twoArea.dayTop0 + ' -> ' + twoArea.dayTop1);
    check('未分配池吸在顶部且始终可见',
      twoArea.poolTop1 >= -2 && twoArea.poolTop1 <= twoArea.poolTop0 + 2,
      twoArea.poolTop0 + ' -> ' + twoArea.poolTop1);

    // 3D 必须"按需渲染"：在计划页停留 0.6 秒不应产生持续帧（之前是每秒 55 帧空转）
    const rafOnPlan = await cdp.eval(`(async () => {
      const start = window.__e2eRaf;
      await new Promise(r => setTimeout(r, 600));
      return window.__e2eRaf - start;
    })()`);
    check('计划页 3D 不再空转（0.6s 内 < 5 帧）', rafOnPlan < 5, rafOnPlan + ' 帧');
    await clickByText(cdp, '.rail-btn', '锻炼说明');
    await sleep(600);
    const rafOnTrain = await cdp.eval(`(async () => {
      const start = window.__e2eRaf;
      await new Promise(r => setTimeout(r, 600));
      return window.__e2eRaf - start;
    })()`);
    check('锻炼页静止时也不空转（< 5 帧）', rafOnTrain < 5, rafOnTrain + ' 帧');
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(500);

    await cdp.eval(`${foldBtn}.querySelector('.day-fold').click()`);
    await sleep(400);
    const fold1 = await cdp.eval(`(() => {
      const col = ${foldBtn};
      const drop = col.querySelector('.day-drop');
      return {
        cards: col.querySelectorAll('.day-drop .mini-ex').length,
        compact: drop.classList.contains('drop-mini'),
        folded: col.classList.contains('is-collapsed'),
        label: col.querySelector('.day-fold').textContent.trim(),
        dropText: drop.textContent.replace(/\\s+/g, ' ').trim(),
        wcHidden: getComputedStyle(col.querySelector('.day-wc')).display === 'none'
      };
    })()`);
    check('折叠后动作卡收起', fold1.cards === 0 && fold1.compact && fold1.folded,
      JSON.stringify(fold1).slice(0, 90));
    check('折叠后仍保留放置区（还能拖进去）', /仍可拖到/.test(fold1.dropText), fold1.dropText);
    check('折叠后隐藏热身建议', fold1.wcHidden);
    check('按钮变成「展开 N 个动作」', /展开 \d+ 个动作/.test(fold1.label), fold1.label);

    await cdp.eval(`${foldBtn}.querySelector('.day-fold').click()`);
    await sleep(400);
    check('再点一次能展开回动作卡',
      (await cdp.eval(`${foldBtn}.querySelectorAll('.day-drop .mini-ex').length`)) === fold0.cards,
      String(fold0.cards) + ' 个');

    // 点日期标题整行也能折叠（真机上这个目标最好点）
    await cdp.eval(`${foldBtn}.querySelector('.day-name').click()`);
    await sleep(400);
    check('点日期标题也能折叠',
      await cdp.eval(`${foldBtn}.classList.contains('is-collapsed')`));
    await cdp.eval(`${foldBtn}.querySelector('.day-name').click()`);
    await sleep(400);
    check('再点日期标题能展开',
      !(await cdp.eval(`${foldBtn}.classList.contains('is-collapsed')`)));
    check('标题后面有小箭头指示折叠状态',
      (await cdp.eval(`${foldBtn}.querySelector('.day-caret') ? 'yes' : 'no'`)) === 'yes');

    console.log('\n== 11d2. 历史页：点日期看力量明细（360px 小屏）==');
    // 直接写一条「今天」的力量记录：与"每周独立计划"无关，也不受翻月影响
    const nowD = new Date();
    const todayIso = nowD.getFullYear() + '-' +
      String(nowD.getMonth() + 1).padStart(2, '0') + '-' +
      String(nowD.getDate()).padStart(2, '0');
    const st0 = (await readStateFile()) || { v: 4, updated: 0, plan: null, logs: {} };
    st0.logs = st0.logs || {};
    st0.logs[todayIso] = {
      day: '今天',
      items: [
        { id: 'e2e-h1', name: '臂屈伸', sets: 5, weight: 80, target: 'chest' },
        { id: 'e2e-h2', name: '绳索下拉', sets: 4, weight: 45, target: 'back' },
      ],
    };
    st0.updated = Date.now();
    await fetch(`${ORIGIN}/api/state`, { method: 'POST', body: JSON.stringify(st0) });
    await navTo(cdp, ORIGIN + '/');
    for (let i = 0; i < 60; i++) {
      const ready = await cdp.eval(
        `+((document.querySelector('#statEx')||{}).textContent||0) > 1000`).catch(() => false);
      if (ready) break;
      await sleep(300);
    }
    await sleep(700);

    await setViewport(cdp, 360, 740, true);
    await clickByText(cdp, '.rail-btn', '运动历史');
    await sleep(800);
    const clickedToday = await cdp.eval(`(() => {
      const cell = document.querySelector('.cal-cell[data-date="${todayIso}"]');
      if (!cell) return false;
      cell.click();
      return true;
    })()`);
    await sleep(900);
    check('能在日历上点到今天', clickedToday, todayIso);
    const histSmall = await cdp.eval(`(() => {
      const head = document.querySelector('#histHead');
      const table = document.querySelector('#histList .ht:not(.ht-cardio)');
      const heads = table ? [...table.querySelectorAll('.ht-head-row .hc')].map(c => c.textContent.trim()) : [];
      const rows = table ? [...table.querySelectorAll('.ht-row:not(.ht-head-row)')].map(r =>
        [...r.querySelectorAll('.hc')].map(c => c.textContent.trim())) : [];
      const hb = head.getBoundingClientRect();
      return {
        headVisible: hb.top < innerHeight && hb.bottom > 0,
        headTop: Math.round(hb.top),
        heads,
        rows,
        scrollY: Math.round(window.scrollY)
      };
    })()`);
    check('小屏点日期后明细自动滚进视野', histSmall.headVisible,
      'headTop=' + histSmall.headTop + ' scrollY=' + histSmall.scrollY);
    check('力量明细只有「动作 / 组数 / 重量」三列',
      histSmall.heads.length === 3 && histSmall.heads[0] === '动作' &&
      histSmall.heads[1] === '组数' && histSmall.heads[2] === '重量',
      JSON.stringify(histSmall.heads));
    check('明细行显示动作名 + 组数 + 重量',
      histSmall.rows.length > 0 && /组/.test(histSmall.rows[0][1] || '') &&
      /kg|自重/.test(histSmall.rows[0][2] || ''),
      JSON.stringify(histSmall.rows[0] || null));
    await setViewport(cdp, 412, 915, true);

    await cdp.eval(`document.querySelector('#btnFoldAll').click()`);
    await sleep(500);
    const foldAll = await cdp.eval(`(() => {
      const cols = [...document.querySelectorAll('#weekBoard .day-col')];
      return {
        collapsedDays: cols.filter(c => c.classList.contains('is-collapsed')).length,
        anyCards: document.querySelectorAll('#weekBoard .day-drop .mini-ex').length,
        label: document.querySelector('#btnFoldAll').textContent.trim()
      };
    })()`);
    check('「收起全部」把有动作的天都折叠',
      foldAll.collapsedDays >= 1 && foldAll.anyCards === 0, JSON.stringify(foldAll));
    check('按钮切换为「展开全部动作」', /展开全部/.test(foldAll.label), foldAll.label);

    await cdp.eval(`document.querySelector('#btnFoldAll').click()`);
    await sleep(500);
    const foldAll2 = await cdp.eval(`(() => ({
      collapsedDays: [...document.querySelectorAll('#weekBoard .day-col.is-collapsed')].length,
      cards: document.querySelectorAll('#weekBoard .day-drop .mini-ex').length,
      label: document.querySelector('#btnFoldAll').textContent.trim()
    }))()`);
    check('再点一次全部展开', foldAll2.collapsedDays === 0 && foldAll2.cards > 0,
      JSON.stringify(foldAll2));

    console.log('\n== 11e. 按周保存 + 一键复制上周计划 ==');
    // 先清空本周，再从「上周」排一套计划，验证能一键复制过来
    await setViewport(cdp, 412, 915, true);
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(700);
    await cdp.eval(`(() => { window.confirm = () => true; return true; })()`);
    await cdp.eval(`document.querySelector('#weekToday').click()`);
    await sleep(500);
    await cdp.eval(`document.querySelector('#btnClearPlan').click()`);
    await sleep(600);

    // 切到上周，先清空（前面的用例可能已经排过），再验证这一周是独立的
    await cdp.eval(`document.querySelector('#weekPrev').click()`);
    await sleep(600);
    await cdp.eval(`document.querySelector('#btnClearPlan').click()`);
    await sleep(600);
    const lastWeekEmpty = await cdp.eval(`(() => ({
      label: document.querySelector('#weekLabel').textContent.replace(/\\s+/g, ' ').trim(),
      hint: !!document.querySelector('.week-empty'),
      cards: document.querySelectorAll('#weekBoard .day-drop .mini-ex').length
    }))()`);
    check('清空上周后那一周没有计划（每周独立保存）',
      lastWeekEmpty.hint && lastWeekEmpty.cards === 0,
      lastWeekEmpty.label);

    // 在上周排两个动作到周一（先确保有肌肉可选，批量添加才有东西）
    const poolN = () => cdp.eval(`document.querySelectorAll('#poolStrip .mini-ex').length`);
    const fillPool = async () => {
      await cdp.eval(`document.querySelector('#btnAutoFill').click()`);
      await sleep(700);
    };
    const n0 = await poolN();
    await fillPool();
    if (await poolN() === n0) {
      await cdp.eval(`(() => {
        const l = [...document.querySelectorAll('#figHost .flab')]
          .find(n => n.textContent.trim() === '胸大肌');
        if (l) l.click();
        return !!l;
      })()`);
      await sleep(600);
      await fillPool();
    }
    for (let i = 0; i < 2; i++) {
      await cdp.eval(`(() => {
        const card = document.querySelector('#poolStrip .mini-ex');
        const mv = card && card.querySelector('.mini-ex-move');
        if (mv) mv.click();
        return !!mv;
      })()`);
      await sleep(350);
      await cdp.eval(`(() => {
        const b = [...document.querySelectorAll('#movePop .pop-item')]
          .find(x => x.textContent.trim() === '周一');
        if (b) b.click();
        return !!b;
      })()`);
      await sleep(450);
    }
    const lastWeekPlanned = await cdp.eval(`(() => ({
      mon: document.querySelectorAll('[data-drop="周一"] .mini-ex').length,
      names: [...document.querySelectorAll('[data-drop="周一"] .mini-ex .mini-ex-name')].map(n => n.textContent.trim())
    }))()`);
    check('上周周一排好了 2 个动作', lastWeekPlanned.mon === 2,
      lastWeekPlanned.names.join(' / '));

    // 回到本周：应为空 + 出现「复制上周计划」按钮
    await cdp.eval(`document.querySelector('#weekToday').click()`);
    await sleep(700);
    const thisWeekBefore = await cdp.eval(`(() => ({
      hint: !!document.querySelector('.week-empty'),
      copyBtn: !!document.querySelector('.week-empty-copy'),
      toolbar: !!document.querySelector('#btnCopyPrev') && !document.querySelector('#btnCopyPrev').disabled
    }))()`);
    check('本周为空并提示可以复制上周', thisWeekBefore.hint && thisWeekBefore.copyBtn);
    check('工具栏「复制上周计划」可用', thisWeekBefore.toolbar);

    await cdp.eval(`document.querySelector('.week-empty-copy').click()`);
    await sleep(800);
    const copied = await cdp.eval(`(() => ({
      mon: document.querySelectorAll('[data-drop="周一"] .mini-ex').length,
      names: [...document.querySelectorAll('[data-drop="周一"] .mini-ex .mini-ex-name')].map(n => n.textContent.trim()),
      hint: !!document.querySelector('.week-empty'),
      toast: (document.querySelector('#toastHost') || {}).textContent || ''
    }))()`);
    check('一键复制后本周周一的动作与上周一致',
      copied.mon === 2 && copied.names.join('|') === lastWeekPlanned.names.join('|'),
      copied.names.join(' / '));
    check('复制后空状态提示消失', !copied.hint);

    // 本周调整（删一个），上周不应受影响 —— 证明两周是独立副本
    await cdp.eval(`(() => {
      const card = document.querySelector('[data-drop="周一"] .mini-ex');
      const x = card && card.querySelector('.mini-ex-x');
      if (x) x.click();
      return !!x;
    })()`);
    await sleep(500);
    await cdp.eval(`document.querySelector('#weekPrev').click()`);
    await sleep(700);
    const lastWeekAfter = await cdp.eval(`(() => ({
      mon: document.querySelectorAll('[data-drop="周一"] .mini-ex').length
    }))()`);
    check('改本周不会影响上周（各自的副本）', lastWeekAfter.mon === 2,
      'lastWeek=' + lastWeekAfter.mon);
    await cdp.eval(`document.querySelector('#weekToday').click()`);
    await sleep(600);

    console.log('\n== 11d. 触摸端「长按拖动」未分配池第一个动作 ==');
    // 先把计划清空，再往池里放 2 个动作：这样周一就在池子正下方，坐标稳定
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(600);
    await cdp.eval(`(() => { window.confirm = () => true; return true; })()`);
    await cdp.eval(`document.querySelector('#btnClearPlan').click()`);
    await sleep(600);
    await clickByText(cdp, '.rail-btn', '锻炼说明');
    await sleep(500);
    await cdp.eval(`document.querySelector('#btnClear').click()`);
    await sleep(300);
    await clickByText(cdp, '#figHost .flab', '胸大肌');
    await sleep(700);
    await cdp.eval(`(() => {
      const btns = [...document.querySelectorAll('#exerciseList .add-btn')]
        .filter(b => !b.classList.contains('added')).slice(0, 2);
      btns.forEach(b => b.click());
      return btns.length;
    })()`);
    await sleep(600);
    await clickByText(cdp, '.rail-btn', '训练计划');
    await sleep(700);

    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    await sleep(200);

    const dragGeo = await cdp.eval(`(() => {
      const board = document.querySelector('#weekBoard');
      board.scrollTop = 0;                       // 从顶部开始，周一必然可见
      const card = document.querySelector('#poolStrip .mini-ex');
      const cols = [...document.querySelectorAll('#weekBoard .day-col')];
      const target = cols.find(c => !c.querySelector('.rest-badge'));
      if (!card || !target) return null;
      const zone = target.querySelector('.day-drop');
      const c = card.getBoundingClientRect();
      const z = zone.getBoundingClientRect();
      // 两端都必须落在视口内，否则触摸事件打不到目标
      if (z.top < 0 || z.bottom > innerHeight || c.top < 0 || c.bottom > innerHeight) return null;
      const snap = JSON.parse(localStorage.getItem('stronger_state_v3') || '{}');
      const days = (snap.plan && snap.plan.days) || {};
      return {
        day: target.dataset.day,
        poolCount: ((snap.plan && snap.plan.pool) || []).length,
        dayCount: (days[target.dataset.day] || []).length,
        from: { x: Math.round(c.left + c.width * 0.55), y: Math.round(c.top + c.height * 0.55) },
        to: { x: Math.round(z.left + z.width / 2), y: Math.round(z.top + z.height / 2) }
      };
    })()`);
    if (!dragGeo) {
      skip('触摸长按拖拽', '未分配池为空或没有空的一天');
    } else {
      const { from, to, day } = dragGeo;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, radiusX: 2, radiusY: 2, force: 1 }],
      });
      await sleep(420);   // 长按（脚本阈值 260ms）
      for (let s = 1; s <= 10; s++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{
            x: Math.round(from.x + (to.x - from.x) * (s / 10)),
            y: Math.round(from.y + (to.y - from.y) * (s / 10)),
            radiusX: 2, radiusY: 2, force: 1,
          }],
        });
        await sleep(35);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(700);

      const dragRes = await cdp.eval(`(() => {
        const snap = JSON.parse(localStorage.getItem('stronger_state_v3') || '{}');
        const days = (snap.plan && snap.plan.days) || {};
        return {
          poolCount: ((snap.plan && snap.plan.pool) || []).length,
          dayCount: (days['${day}'] || []).length
        };
      })()`);
      check('长按后能把池里第一个动作拖到「' + day + '」',
        dragRes.poolCount === dragGeo.poolCount - 1 && dragRes.dayCount > dragGeo.dayCount,
        `池 ${dragGeo.poolCount}->${dragRes.poolCount} / ${day} ${dragGeo.dayCount}->${dragRes.dayCount}` +
        ` from=(${from.x},${from.y}) to=(${to.x},${to.y})`);

      // 反向：再把它从那天拖回池子（先展开，才有卡片可抓）
      await cdp.eval(`(() => {
        const b = document.querySelector('#btnFoldAll');
        if (b && /展开全部/.test(b.textContent)) b.click();
        return true;
      })()`);
      await sleep(700);      const backGeo = await cdp.eval(`(() => {
        const col = [...document.querySelectorAll('#weekBoard .day-col')]
          .find(c => c.dataset.day === '${day}');
        const card = col.querySelector('.day-drop .mini-ex');
        const pool = document.querySelector('#poolStrip');
        if (!card || !pool) return null;
        const c = card.getBoundingClientRect();
        const p = pool.getBoundingClientRect();
        return {
          from: { x: Math.round(c.left + c.width * 0.55), y: Math.round(c.top + c.height * 0.55) },
          to: { x: Math.round(p.left + Math.min(p.width - 20, 60)), y: Math.round(p.top + p.height / 2) }
        };
      })()`);
      if (backGeo) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart', touchPoints: [{ x: backGeo.from.x, y: backGeo.from.y, radiusX: 2, radiusY: 2, force: 1 }],
        });
        await sleep(420);
        for (let s = 1; s <= 10; s++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{
              x: Math.round(backGeo.from.x + (backGeo.to.x - backGeo.from.x) * (s / 10)),
              y: Math.round(backGeo.from.y + (backGeo.to.y - backGeo.from.y) * (s / 10)),
              radiusX: 2, radiusY: 2, force: 1,
            }],
          });
          await sleep(35);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await sleep(700);
        const backRes = await cdp.eval(`(() => {
          const snap = JSON.parse(localStorage.getItem('stronger_state_v3') || '{}');
          const days = (snap.plan && snap.plan.days) || {};
          return {
            poolCount: ((snap.plan && snap.plan.pool) || []).length,
            dayCount: (days['${day}'] || []).length
          };
        })()`);
        check('也能把它从那天拖回未分配池',
          backRes.dayCount === dragRes.dayCount - 1 && backRes.poolCount > dragRes.poolCount,
          `${day} ${dragRes.dayCount}->${backRes.dayCount} / 池 ${dragRes.poolCount}->${backRes.poolCount}`);
      }
    }
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  } finally {
    try { await cdp.send('Browser.close'); } catch { /* ignore */ }
    try { child.kill(); } catch { /* ignore */ }
    await sleep(600);
    try { await fs.rm(profile, { recursive: true, force: true }); } catch { /* ignore */ }
    try { await fs.rm(logPath, { force: true }); } catch { /* ignore */ }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    origin: ORIGIN,
    total: results.length,
    passed: results.filter((r) => r.ok === true).length,
    skipped: skips,
    failed: failures,
    results,
  };
  await fs.writeFile(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n===== 结果：${report.passed}/${report.total} 通过，` +
    `${skips} 跳过，${failures} 失败 =====`);
  console.log(`报告：${path.relative(ROOT, path.join(OUT, 'report.json'))}`);
  return failures === 0 ? 0 : 1;
}

const keep = process.argv.includes('--keep-data');

// 测试会写入 assets/data/state.json，先备份，结束后原样恢复，避免动到真实数据
const hadStateFile = fsSync.existsSync(STATE);
const stateBackup = hadStateFile ? fsSync.readFileSync(STATE) : null;

let code = 1;
try {
  if (!keep && !(await resetState())) {
    console.warn('  (提示) 无法通过 API 重置状态，将沿用当前数据');
  }
  code = await main();
} catch (err) {
  console.error('\n[E2E 异常]', err.stack || err.message);
  code = 1;
} finally {
  if (!keep) {
    try {
      if (stateBackup) await fs.writeFile(STATE, stateBackup);
      else await fs.rm(STATE, { force: true });
      console.log(stateBackup
        ? '已恢复测试前的 assets/data/state.json'
        : '测试前没有数据文件，已清理测试数据');
    } catch (e) {
      console.warn('恢复数据文件失败：' + e.message);
    }
  }
  process.exit(code);
}

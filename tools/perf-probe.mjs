/* ============================================================================
 * tools/perf-probe.mjs —— 性能基线探针（同一台机器上对比优化前后）
 *
 * 在 412x915（手机等效视口）跑一遍真实交互，采集：
 *   - JS 堆大小、DOM 节点数、已加载图片数
 *   - requestAnimationFrame 每秒回调次数（判断 3D 是否在空转）
 *   - 长任务（>50ms）次数与总耗时
 *   - 页面切到「训练计划」后 rAF 是否还在跑（3D 是否白烧 CPU）
 *
 * 用法：node tools/perf-probe.mjs [--label=before]
 * ==========================================================================*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = process.env.STRONGER_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const ORIGIN = process.env.STRONGER_ORIGIN || 'http://127.0.0.1:8765';
const PORT = Number(process.env.STRONGER_CDP_PORT || 9557);
const label = (process.argv.find((a) => a.startsWith('--label=')) || '--label=run').slice(8);
const OUT = path.join(ROOT, '.e2e');
const profile = path.join(ROOT, '.perf-profile');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const child = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions',
  '--window-size=412,915', 'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  for (let i = 0; i < 80; i++) {
    try { await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; }
    catch { await sleep(250); }
  }
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((r) => {
    pending.set(++id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result?.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Performance.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 412, height: 915, deviceScaleFactor: 2, mobile: true,
  });

  // 计数 rAF 与长任务（必须在页面脚本前注入）
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__perf = { raf: 0, longTasks: 0, longMs: 0, imgLoads: 0 };
      (function () {
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = function (cb) {
          return raf(function (t) { window.__perf.raf++; return cb(t); });
        };
      })();
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            window.__perf.longTasks++;
            window.__perf.longMs += e.duration;
          }
        }).observe({ entryTypes: ['longtask'] });
      } catch (e) {}
    `,
  });

  await send('Page.navigate', { url: ORIGIN + '/' });
  for (let i = 0; i < 120; i++) {
    const ok = await ev(`+((document.querySelector('#statEx')||{}).textContent||0) > 1000`).catch(() => false);
    if (ok) break;
    await sleep(250);
  }
  await sleep(1500);

  const memNow = async () => {
    await send('HeapProfiler.collectGarbage').catch(() => {});
    const h = await send('Runtime.getHeapUsage');
    return Math.round(h.usedSize / 1024 / 1024);
  };

  const rafRate = async (ms) => {
    await ev(`window.__perf.raf = 0`);
    await sleep(ms);
    const n = await ev(`window.__perf.raf`);
    return Math.round((n / ms) * 1000);
  };

  const base = {
    heapMB: await memNow(),
    nodes: await ev(`document.querySelectorAll('*').length`),
    rafOnTrainIdle: await rafRate(1200),
  };

  // 选肌肉 → 一路滚到底（模拟"看 2-3 页动作"）
  await ev(`(() => {
    const l = [...document.querySelectorAll('#figHost .flab')].find(n => n.textContent.trim() === '胸大肌');
    if (l) l.click();
    return !!l;
  })()`);
  await sleep(900);
  for (let i = 0; i < 26; i++) {
    await ev(`(() => {
      const list = document.querySelector('#exerciseList');
      if (list && list.scrollHeight > list.clientHeight + 4) list.scrollTop = list.scrollHeight;
      else window.scrollTo(0, document.documentElement.scrollHeight);
      return true;
    })()`);
    await sleep(260);
    const done = await ev(`(() => {
      const h = document.querySelector('#loadHint');
      return h ? /已全部加载/.test(h.textContent) : false;
    })()`);
    if (done) break;
  }
  await sleep(1200);

  const afterScroll = {
    heapMB: await memNow(),
    nodes: await ev(`document.querySelectorAll('*').length`),
    cards: await ev(`document.querySelectorAll('#exerciseList .ex-card').length`),
    imgs: await ev(`document.querySelectorAll('#exerciseList img').length`),
    imgsLoaded: await ev(`[...document.querySelectorAll('#exerciseList img')].filter(i => i.complete && i.naturalWidth > 0).length`),
    rafScrollingIdle: await rafRate(1200),
    longTasks: await ev(`window.__perf.longTasks`),
    longMs: Math.round(await ev(`window.__perf.longMs`)),
  };

  // 切到计划页：3D 不该继续跑
  await ev(`(() => { const b = [...document.querySelectorAll('.rail-btn')].find(x => /计划/.test(x.textContent)); if (b) b.click(); return true; })()`);
  await sleep(1200);
  const onPlan = { rafOnPlanPage: await rafRate(1200) };
  await ev(`(() => { const b = [...document.querySelectorAll('.rail-btn')].find(x => /说明/.test(x.textContent)); if (b) b.click(); return true; })()`);
  await sleep(900);
  const backTrain = { rafBackOnTrain: await rafRate(1200) };

  // 切回来后拖动 3D：应当按需出帧（不是永久空转）
  const dragRaf = await (async () => {
    const box = await ev(`(() => {
      const c = document.querySelector('#figHost canvas');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (!box) return null;
    await ev(`window.__perf.raf = 0`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 0; i < 12; i++) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: box.x + i * 6, y: box.y, button: 'left', buttons: 1,
      });
      await sleep(16);
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x + 72, y: box.y, button: 'left', buttons: 0, clickCount: 1 });
    const during = await ev(`window.__perf.raf`);
    await sleep(1200);
    const after = await ev(`window.__perf.raf`);
    return { duringDrag: during, afterIdle: after };
  })();

  const result = { label, base, afterScroll, onPlan, backTrain, dragRaf };
  console.log(JSON.stringify(result, null, 1));
  fs.writeFileSync(path.join(OUT, `perf-${label}.json`), JSON.stringify(result, null, 1), 'utf8');
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
  await sleep(300);
  fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(0);

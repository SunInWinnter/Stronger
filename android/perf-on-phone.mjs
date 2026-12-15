/* ============================================================================
 * android/perf-on-phone.mjs —— 真机性能采样（同一台手机 A/B 对比）
 *
 * 采集：TOTAL PSS / CPU% / 空闲帧率占用 / gfxinfo 卡顿帧
 * 操作：启动 → 选肌肉 → 连续上滑到底（模拟"看 2-3 页动作"）→ 静置 40 秒
 *
 * 用法：
 *   node android/perf-on-phone.mjs --label=before
 *   node android/perf-on-phone.mjs --label=after
 * ==========================================================================*/
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TC = process.env.STRONGER_TOOLCHAIN || 'D:\\Coding WorkSpace\\.android-toolchain';
const ADB = path.join(TC, 'sdk', 'platform-tools', 'adb.exe');
const PKG = 'com.strongertrain.app';
const label = (process.argv.find((a) => a.startsWith('--label=')) || '--label=run').slice(8);
const OUT = path.join(ROOT, '.e2e', 'phone');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const env = { ...process.env, TEMP: path.join(TC, 'tmp'), TMP: path.join(TC, 'tmp') };
function adb(args, opts = {}) {
  return execFileSync(ADB, args, { env, encoding: 'utf8', timeout: 8000, ...opts });
}

function pickSerial() {
  const want = (process.argv.find((a) => a.startsWith('--serial=')) || '').slice(9);
  if (want) return want;
  const lines = adb(['devices', '-l']).split('\n');
  const hits = lines
    .map((l) => /^(\S+)\s+device\b/.exec(l))
    .filter(Boolean)
    .map((m) => m[1]);
  // 优先 ip:port 形式（无线调试）
  return hits.find((s) => s.includes(':')) || hits[0];
}

const serial = pickSerial();
if (!serial) {
  console.error('没有已连接的设备，先 adb connect / 打开无线调试');
  process.exit(1);
}
const S = ['-s', serial];

function pss() {
  const out = adb([...S, 'shell', 'dumpsys', 'meminfo', PKG]);
  const grab = (re) => {
    const m = re.exec(out);
    return m ? Number(m[1]) : null;
  };
  return {
    totalPssKb: grab(/TOTAL PSS:\s+(\d+)/),
    totalRssKb: grab(/TOTAL RSS:\s+([\d,]+)/),
    javaHeapKb: grab(/Java Heap:\s+(\d+)/),
    nativeHeapKb: grab(/Native Heap:\s+(\d+)/),
    graphicsKb: grab(/Graphics:\s+(\d+)/),
  };
}

function pid() {
  try {
    const out = adb([...S, 'shell', 'pidof', PKG]).trim();
    return out.split(/\s+/)[0] || null;
  } catch { return null; }
}

/** 采样 CPU%（top 里该进程的 %CPU，连续 n 次取平均） */
async function cpuPercent(n = 4, gap = 700) {
  const p = pid();
  if (!p) return null;
  const vals = [];
  for (let i = 0; i < n; i++) {
    try {
      const out = adb([...S, 'shell', 'top', '-b', '-n', '1', '-o', 'PID,%CPU,RES']);
      const line = out.split('\n').find((l) => new RegExp('^\\s*' + p + '\\s').test(l));
      if (line) {
        const parts = line.trim().split(/\s+/);
        vals.push(Number(parts[1]));
      }
    } catch { /* ignore */ }
    if (i < n - 1) await sleep(gap);
  }
  const ok = vals.filter((v) => Number.isFinite(v));
  return ok.length ? Number((ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(1)) : null;
}

function gfx() {
  try {
    const out = adb([...S, 'shell', 'dumpsys', 'gfxinfo', PKG, 'framestats'], { timeout: 6000 });
    const num = (re) => { const m = re.exec(out); return m ? Number(m[1]) : null; };
    return {
      totalFrames: num(/Total frames rendered:\s*(\d+)/),
      jankyFrames: num(/Janky frames:\s*(\d+)/),
      jankyPercent: num(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
      p50: num(/50th percentile:\s*(\d+)ms/),
      p90: num(/90th percentile:\s*(\d+)ms/),
      p95: num(/95th percentile:\s*(\d+)ms/),
      p99: num(/99th percentile:\s*(\d+)ms/),
    };
  } catch { return null; }
}

async function tap(x, y) { adb([...S, 'shell', 'input', 'tap', String(x), String(y)]); await sleep(500); }
async function swipe(x1, y1, x2, y2, ms = 260) {
  adb([...S, 'shell', 'input', 'swipe', `${x1}`, `${y1}`, `${x2}`, `${y2}`, String(ms)]);
  await sleep(420);
}

async function waitReady(timeoutMs = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const out = adb([...S, 'logcat', '-d', '-s', 'Stronger:D']);
      const m = /ready version=([\d.]+)/.exec(out);
      if (m) return m[1];
    } catch { /* ignore */ }
    await sleep(600);
  }
  return null;
}

const result = { label, serial, at: new Date().toISOString() };
const log = (m) => console.log('[perf] ' + m);

// 0) 保证屏幕常亮 + 解锁（否则 WebView 会被暂停，数据无效）
adb([...S, 'shell', 'svc', 'power', 'stayon', 'true'], { timeout: 6000 });
adb([...S, 'shell', 'input', 'keyevent', '224']);
await sleep(500);
adb([...S, 'shell', 'wm', 'dismiss-keyguard'], { timeout: 6000 });
await sleep(600);

// 1) 干净启动
adb([...S, 'shell', 'am', 'force-stop', PKG]);
adb([...S, 'logcat', '-c']);
adb([...S, 'shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`]);
const version = await waitReady();
adb([...S, 'shell', 'input', 'keyevent', '224'], { timeout: 5000 });
await sleep(6000);
result.version = version;
log('ready version=' + version);
result.idle = { mem: pss(), cpu: await cpuPercent(3) };
result.gfxAtStart = gfx();
log('idle 采样完成');

// 2) 模拟真实使用：选肌肉 → 连续上滑看动作（约 40 秒）
await tap(180, 2260);                      // 底部「锻炼说明」
await sleep(1200);
await tap(743, 1251);                      // 3D 人体上的「胸大肌」标签
await sleep(1500);
for (let i = 0; i < 14; i++) {
  await swipe(540, 1900, 540, 500, 240);
}
log('开始滑动看动作…');
result.afterScroll = { mem: pss(), cpu: await cpuPercent(3) };
log('滑动后采样完成');

// 3) 静置 40 秒后再看（用户说的"用 30 秒后开始卡"）
log('静置 40 秒…');
await sleep(40000);
log('静置完成');
result.afterIdle40s = { mem: pss(), cpu: await cpuPercent(4) };
result.gfxAfter = gfx();

// 4) 切到计划页再量一次（验证 3D 不在后台空转）
await tap(540, 2260);
await sleep(1500);
result.onPlanPage = { cpu: await cpuPercent(4) };

try {
  const shotPath = path.join(OUT, `perf-${label}.png`);
  const buf = execFileSync(ADB, [...S, 'exec-out', 'screencap', '-p'], { env, maxBuffer: 32 * 1024 * 1024 });
  fs.writeFileSync(shotPath, buf);
  result.screenshot = path.relative(ROOT, shotPath);
} catch { /* ignore */ }

const withMB = (o) => {
  const r = { ...o };
  if (o.mem) {
    r.memMB = {
      totalPss: Math.round(o.mem.totalPssKb / 1024),
      java: Math.round(o.mem.javaHeapKb / 1024),
      native: Math.round(o.mem.nativeHeapKb / 1024),
      graphics: Math.round(o.mem.graphicsKb / 1024),
    };
  }
  return r;
};
result.idle = withMB(result.idle);
result.afterScroll = withMB(result.afterScroll);
result.afterIdle40s = withMB(result.afterIdle40s);

try { adb([...S, 'shell', 'svc', 'power', 'stayon', 'false'], { timeout: 6000 }); } catch { /* ignore */ }

fs.mkdirSync(OUT, { recursive: true });
const file = path.join(OUT, `perf-${label}.json`);
fs.writeFileSync(file, JSON.stringify(result, null, 1), 'utf8');
console.log(JSON.stringify(result, null, 1));

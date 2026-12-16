/* ============================================================================
 * android/record-demo.mjs —— 在真机上自动走一遍完整流程并录屏
 *
 * 流程（约 55 秒）：
 *   3D 人体 → 选胸大肌 → 看动作 → ＋ 加 2 个动作 → 训练计划 →
 *   ⇄ 放到周一 / 周二 → 周一记录组数重量保存 → 运动历史 → 点日期看明细
 *
 * 用法：node android/record-demo.mjs [--serial=ip:port] [--keep]
 * 输出：.e2e/phone/stronger-demo.mp4
 * ==========================================================================*/
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TC = process.env.STRONGER_TOOLCHAIN || 'D:\\Coding WorkSpace\\.android-toolchain';
const ADB = path.join(TC, 'sdk', 'platform-tools', 'adb.exe');
const PKG = 'com.strongertrain.app';
const OUT = path.join(ROOT, '.e2e', 'phone');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { ...process.env, TEMP: path.join(TC, 'tmp'), TMP: path.join(TC, 'tmp') };

function pickSerial() {
  const want = (process.argv.find((a) => a.startsWith('--serial=')) || '').slice(9);
  if (want) return want;
  const lines = execFileSync(ADB, ['devices', '-l'], { env, encoding: 'utf8' }).split('\n');
  const hits = lines.map((l) => /^(\S+)\s+device\b/.exec(l)).filter(Boolean).map((m) => m[1]);
  return hits.find((s) => s.includes(':')) || hits[0];
}

const serial = pickSerial();
if (!serial) { console.error('没有已连接的设备'); process.exit(1); }
const S = ['-s', serial];
const adb = (args, opts = {}) => execFileSync(ADB, [...S, ...args], { env, encoding: 'utf8', timeout: 12000, ...opts });

const t0 = Date.now();
function step(name, args) {
  const t = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`[${t}s] ${name}`);
  adb(['shell', 'input', ...args]);
}
const tap = async (name, x, y, wait = 600) => { step(name, ['tap', String(x), String(y)]); await sleep(wait); };
const swipe = async (name, x1, y1, x2, y2, ms = 300, wait = 600) => {
  step(name, ['swipe', String(x1), String(y1), String(x2), String(y2), String(ms)]);
  await sleep(wait);
};
const key = async (name, code, wait = 500) => { step(name, ['keyevent', String(code)]); await sleep(wait); };
const text = async (name, s) => { step(name, ['text', s]); await sleep(500); };

async function waitReady(timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const out = adb(['logcat', '-d', '-s', 'Stronger:D']);
      const m = /ready version=([\d.]+)/.exec(out);
      if (m) return m[1];
    } catch { /* ignore */ }
    await sleep(600);
  }
  return null;
}

const keepData = process.argv.includes('--keep');

// 1) 准备：清数据（默认）→ 启动 → 等 ready
adb(['shell', 'svc', 'power', 'stayon', 'true']);
adb(['shell', 'input', 'keyevent', '224']);
await sleep(400);
adb(['shell', 'wm', 'dismiss-keyguard']);
await sleep(400);
if (!keepData) {
  adb(['shell', 'pm', 'clear', PKG]);
  await sleep(800);
}
adb(['shell', 'am', 'force-stop', PKG]);
adb(['logcat', '-c']);
adb(['shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`]);
const version = await waitReady();
console.log('[app] ready version=' + version);
await sleep(3500);                                  // 等 3D 模型载入完成

// 2) 开始录屏（后台进程，最长 75 秒）
const REC = '/sdcard/stronger-demo.mp4';
adb(['shell', 'rm', '-f', REC]);
const rec = spawn(ADB, [...S, 'shell', 'screenrecord',
  '--size', '720x1600', '--bit-rate', '8000000', '--time-limit', '75', REC], { env, stdio: 'ignore' });

await sleep(1200);                                  // 片头留一秒

// 3) 完整流程
await swipe('3D 转体（左）', 540, 1500, 300, 1500, 500, 700);
await swipe('3D 转体（右）', 300, 1500, 620, 1500, 500, 900);
await tap('点「胸大肌」标签', 733, 1232, 1800);
await tap('看动作（确认页签）', 640, 300, 900);
await tap('＋ 第 1 个动作（臂屈伸）', 937, 1434, 900);
await tap('＋ 第 2 个动作（超人式俯卧撑）', 937, 1681, 900);
await swipe('列表往下看一点', 540, 1700, 540, 1250, 320, 900);
await sleep(700);
await tap('切到「训练计划」', 540, 2260, 2000);
await tap('打开第 1 张卡的 ⇄', 94, 747, 1000);
await tap('选「周一」', 389, 932, 1400);
await tap('打开第 2 张卡的 ⇄', 94, 747, 1000);
await tap('选「周二」', 585, 932, 1500);
await swipe('看一眼周二的安排', 540, 1700, 540, 1150, 320, 900);
await swipe('回到顶部', 540, 1150, 540, 1700, 320, 900);
await tap('点周一「记录」', 375, 1241, 1600);
await tap('点「重量」输入框', 799, 1703, 1100);
await key('光标移到末尾', 123, 300);
await key('删除默认的 0', 67, 300);
await text('输入 20', '20');
await key('收起键盘', 4, 900);
await tap('点「保存记录」', 303, 2224, 1800);
await sleep(700);
await tap('切到「运动历史」', 900, 2260, 2200);
await tap('点 15 号（今天，还没记录）', 265, 884, 1700);
await tap('点 14 号（刚记录的那天）', 124, 884, 2000);
await swipe('下滑看力量明细', 540, 1750, 540, 1250, 320, 1800);
await sleep(1500);

// 收尾：回到看动作页，点开动作详情展示「来源」
await tap('切到「锻炼说明」', 180, 2260, 1800);
await tap('看动作页签', 639, 301, 1200);
await tap('点开第一个动作看详情', 400, 1434, 1600);
for (let i = 0; i < 7; i++) {
  step('详情往下滑看来源', ['swipe', '540', '1900', '540', '500', '200']);
  await sleep(200);
}
await sleep(1600);

// 4) 停止录屏并拉回
try { adb(['shell', 'pkill', '-INT', 'screenrecord']); } catch { /* ignore */ }
await sleep(2500);
try { rec.kill(); } catch { /* ignore */ }

const local = path.join(OUT, 'stronger-demo.mp4');
fs.mkdirSync(OUT, { recursive: true });
execFileSync(ADB, [...S, 'pull', REC, local], { env, stdio: 'inherit' });
try { adb(['shell', 'rm', '-f', REC]); } catch { /* ignore */ }
try { adb(['shell', 'svc', 'power', 'stayon', 'false']); } catch { /* ignore */ }

const size = fs.statSync(local).size;
console.log(`\n[done] ${path.relative(ROOT, local)}  ${(size / 1024 / 1024).toFixed(1)} MB`);

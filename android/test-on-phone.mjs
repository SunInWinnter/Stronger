/* ============================================================================
 * android/test-on-phone.mjs — 插上小米手机后，一条命令跑完真机冒烟测试
 *
 *   node android/test-on-phone.mjs           安装 + 启动 + 自动点按 + 截图
 *   node android/test-on-phone.mjs --no-install   只跑测试（已装过）
 *
 * 为什么用 logcat 断言：
 *   WebView 里的页面内容对 uiautomator 不可见（拿不到控件树），所以页面自己
 *   会把关键状态打到控制台，MainActivity 把控制台转发到 logcat（tag=Stronger）：
 *     [Stronger] ready version=0.2.10 muscles=21 exercises=1324 logs=0 backend=native
 *     [Stronger] page=plan
 *   本脚本就是等这些行出现，再配合截图做人工复核。
 *
 * 前置：手机已开 USB 调试并授权；android/Stronger-<version>.apk 已构建。
 * ==========================================================================*/
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findApk } from '../tools/apk-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TC = process.env.STRONGER_TOOLCHAIN || 'D:\\Coding WorkSpace\\.android-toolchain';
const ADB = path.join(TC, 'sdk', 'platform-tools', 'adb.exe');
const APK = findApk();
const OUT = path.join(ROOT, '.e2e', 'phone');
const PKG = 'com.strongertrain.app';
const ACTIVITY = `${PKG}/.MainActivity`;
const NO_INSTALL = process.argv.includes('--no-install');
// 软件模拟器（无硬件加速）非常慢，可用 STRONGER_PHONE_SLOW=1 把超时放大
const SLOW = process.env.STRONGER_PHONE_SLOW === '1';
const T = (ms) => Math.round(ms * (SLOW ? 4 : 1));

let fails = 0;
const check = (name, ok, detail) => {
  if (!ok) fails++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  -> ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(args, opts = {}) {
  const r = spawnSync(ADB, args, {
    encoding: 'buffer', timeout: opts.timeout || 120000,
    env: { ...process.env, TEMP: path.join(TC, 'tmp'), TMP: path.join(TC, 'tmp') },
  });
  return {
    ok: r.status === 0,
    text: (r.stdout || Buffer.alloc(0)).toString('utf8'),
    err: (r.stderr || Buffer.alloc(0)).toString('utf8'),
    status: r.status,
  };
}

if (!fs.existsSync(ADB)) {
  console.error('找不到 adb：' + ADB);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(path.join(TC, 'tmp'), { recursive: true });

/* ---------------- 1. 设备 ---------------- */
console.log('== 1. 检查设备 ==');
adb(['start-server']);
const devOut = adb(['devices', '-l']).text;
const rows = devOut.split(/\r?\n/)
  .map((l) => /^(\S+)\s+(device|unauthorized|offline)\b/.exec(l))
  .filter(Boolean)
  .map((m) => ({ serial: m[1], state: m[2] }));

// 无线调试时同一台设备会出现两条传输（ip:port 与 adb-xxx._adb-tls-connect._tcp），
// 只保留一条，优先 ip:port 形式。
const ipLike = rows.filter((r) => /^\d+\.\d+\.\d+\.\d+:\d+$/.test(r.serial));
const picked = ipLike.length ? ipLike : rows;
const wanted = (process.argv.find((a) => a.startsWith('--serial=')) || '').slice(9);
const usable = wanted ? picked.filter((r) => r.serial === wanted) : picked;

console.log('  ' + (usable.map((r) => r.serial + '(' + r.state + ')').join(', ') || '(无)'));
if (!usable.length) {
  console.error(`
[没有检测到手机]
  1. USB：手机开发者选项里打开「USB 调试」，插数据线后在弹窗点「允许」
  2. 无线：手机打开「无线调试」，然后
       node android/pair-wifi.mjs <6 位配对码>
  然后重新运行本脚本。`);
  process.exit(2);
}
if (usable.length > 1) {
  console.error('[有多台设备] 请只连接一台，或用 --serial=<序列号> 指定：' +
    usable.map((r) => r.serial).join(', '));
  process.exit(2);
}
if (usable[0].state !== 'device') {
  console.error(`[设备未授权] 状态=${usable[0].state}，请在手机上点「允许 USB 调试」后重试`);
  process.exit(2);
}
const serial = usable[0].serial;
const S = ['-s', serial];

const sizeOut = adb([...S, 'shell', 'wm', 'size']).text;
const densOut = adb([...S, 'shell', 'wm', 'density']).text;
const mSize = /(\d+)x(\d+)/.exec(sizeOut);
const mDens = /(\d+)/.exec(densOut);
const W = mSize ? Number(mSize[1]) : 1080;
const H = mSize ? Number(mSize[2]) : 2400;
const density = mDens ? Number(mDens[1]) : 420;
const dp = (n) => Math.round((n * density) / 160);
console.log(`  屏幕 ${W}x${H} @${density}dpi  (serial=${serial})`);

/* ---------------- 2. 安装 ---------------- */
if (!NO_INSTALL) {
  console.log('\n== 2. 安装 APK ==');
  if (!APK || !fs.existsSync(APK)) {
    console.error('找不到 APK，先运行 android/build-apk.cmd');
    process.exit(1);
  }
  const inst = adb([...S, 'install', '-r', APK], { timeout: 600000 });
  const instText = (inst.text + inst.err).trim();
  check('安装成功', /Success/i.test(instText), instText.split(/\r?\n/).slice(-2).join(' '));
  if (fails) process.exit(1);
} else {
  console.log('\n== 2. 跳过安装（--no-install）==');
}

/* ---------------- 3. 启动 + 等启动完成 ---------------- */
console.log('\n== 3. 启动应用 ==');
// 先强停：如果应用已经在运行，am start 只会把已有的 Activity 拉到前台，
// 页面不会重新初始化，就抓不到 ready 那一行日志。
adb([...S, 'shell', 'am', 'force-stop', PKG]);
await sleep(T(900));
adb([...S, 'logcat', '-c']);
const start = adb([...S, 'shell', 'am', 'start', '-W', '-n', ACTIVITY], { timeout: 120000 });
check('Activity 启动', /Status: ok/.test(start.text) || start.ok,
  (/Status: ([^\r\n]+)/.exec(start.text) || [, ''])[1]);

async function waitLog(re, timeoutMs = T(45000)) {
  const t0 = Date.now();
  let seen = '';
  while (Date.now() - t0 < timeoutMs) {
    const out = adb([...S, 'logcat', '-d', '-s', 'Stronger:D', 'chromium:E', 'AndroidRuntime:E']).text;
    seen = out;
    if (re.test(out)) return out;
    await sleep(T(1000));
  }
  return seen;
}

const bootLog = await waitLog(/\[Stronger\] ready version=[\d.]+ muscles=\d+/);
const ready = /\[Stronger\] ready version=([\d.]+) muscles=(\d+) exercises=(\d+) logs=(\d+) backend=(\w+)/.exec(bootLog);
check('网页加载完成（logcat 出现 ready）', !!ready);
if (ready) {
  check('版本号正确（0.2.10）', ready[1] === '0.2.10', ready[1]);
  check('动作库 1324 个', Number(ready[3]) === 1324, ready[3]);
  check('肌肉 21 块', Number(ready[2]) === 21, ready[2]);
  check('数据后端为安卓私有目录', ready[5] === 'native', ready[5]);
  console.log(`  已记录的训练天数：${ready[4]}`);
}

const crashed = /FATAL EXCEPTION|AndroidRuntime: Process: com\.strongertrain\.app/.test(bootLog);
check('没有崩溃', !crashed);
const jsErr = /Uncaught (TypeError|ReferenceError|SyntaxError|Error)/.test(bootLog);
check('没有 JS 报错', !jsErr,
  (bootLog.match(/Uncaught [^\r\n]+/) || [''])[0].slice(0, 120));

function shot(name) {
  const p = path.join(OUT, name);
  const r = spawnSync(ADB, [...S, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', timeout: 120000 });
  if (r.status === 0 && r.stdout && r.stdout.length > 1000) {
    fs.writeFileSync(p, r.stdout);
    return p;
  }
  return null;
}
const homeShot = shot('01-home.png');
check('首页截图已保存', !!homeShot, homeShot ? path.relative(ROOT, homeShot) : '失败');

/* ---------------- 4. 切页（点底部标签） ---------------- */
console.log('\n== 4. 点底部标签切页 ==');
// 底部标签栏在 WebView 里，uiautomator 看不到，只能按坐标点。
// 不同机型/系统导航条高度不同，这里从下往上试几个高度，直到 logcat 出现目标页。
const yCandidates = [];
for (let off = 40; off <= 320; off += 40) yCandidates.push(H - off - (H > 2000 ? 40 : 0));

async function tapTab(fraction, name) {
  const x = Math.round(W * fraction);
  for (const y of yCandidates) {
    adb([...S, 'logcat', '-c']);
    adb([...S, 'shell', 'input', 'tap', String(x), String(y)]);
    const log = await waitLog(new RegExp(`\\[Stronger\\] page=${name}`), T(6000));
    if (new RegExp(`\\[Stronger\\] page=${name}`).test(log)) {
      check(`切到「${name}」页`, true, `${x},${y}`);
      await sleep(T(700));
      const s = shot(`02-page-${name}.png`);
      if (s) console.log('  截图：' + path.relative(ROOT, s));
      return true;
    }
    // 可能点到了内容区（弹出弹窗），按一次返回清场再试下一个高度
    adb([...S, 'shell', 'input', 'keyevent', '4']);
    await sleep(400);
  }
  check(`切到「${name}」页`, false, '所有候选高度都没切成功');
  return false;
}
await tapTab(0.5, 'plan');
await tapTab(5 / 6, 'history');
await tapTab(1 / 6, 'train');

/* ---------------- 5. 旋转 / 返回键 ---------------- */
console.log('\n== 5. 旋转与返回键 ==');
adb([...S, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']);
adb([...S, 'shell', 'settings', 'put', 'system', 'user_rotation', '1']);
await sleep(2500);
const landscapeShot = shot('03-landscape.png');
check('横屏截图已保存', !!landscapeShot, landscapeShot ? path.relative(ROOT, landscapeShot) : '失败');
adb([...S, 'shell', 'settings', 'put', 'system', 'user_rotation', '0']);
await sleep(1800);

const beforeBack = adb([...S, 'shell', 'dumpsys', 'window']).text;
const focusBefore = /mCurrentFocus=[^\r\n]*/.exec(beforeBack);
adb([...S, 'shell', 'input', 'keyevent', '4']);   // BACK
await sleep(1200);
const afterBack = adb([...S, 'shell', 'dumpsys', 'window']).text;
const stillForeground = /mCurrentFocus=[^\r\n]*strongertrain[^\r\n]*/.test(afterBack);
// 在「锻炼说明」页按返回应退出应用
check('在首页按返回会退出应用', !stillForeground,
  (focusBefore ? focusBefore[0].slice(0, 60) : '') + ' -> ' +
  (/mCurrentFocus=[^\r\n]*/.exec(afterBack) || [''])[0].slice(0, 60));

/* ---------------- 6. 数据持久化 ---------------- */
console.log('\n== 6. 重启后数据仍在（logcat 校验）==');
adb([...S, 'shell', 'am', 'start', '-n', ACTIVITY]);
const boot2 = await waitLog(/\[Stronger\] ready version=[\d.]+ muscles=\d+/, 30000);
const ready2 = /\[Stronger\] ready version=([\d.]+) muscles=(\d+) exercises=(\d+) logs=(\d+) backend=(\w+)/.exec(boot2);
check('第二次启动正常', !!ready2);
if (ready && ready2) {
  check('训练记录条数未被清空', Number(ready2[4]) >= Number(ready[4]),
    `${ready[4]} -> ${ready2[4]}`);
}

console.log('\n==============================================');
console.log(fails === 0 ? '真机冒烟测试全部通过 ✅' : `有 ${fails} 项未通过 ❌`);
console.log('截图目录：' + path.relative(ROOT, OUT));
console.log('提示：仍需人工确认 3D 拖拽手感、动图播放与记录弹窗输入体验。');
process.exit(fails === 0 ? 0 : 1);

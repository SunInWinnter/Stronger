/* ============================================================================
 * android/pair-wifi.mjs —— 无线调试一键配对 + 连接
 *
 *   node android/pair-wifi.mjs 649067
 *   node android/pair-wifi.mjs 649067 --test     配对成功后直接跑真机冒烟测试
 *
 * 为什么要这个脚本：
 *   安卓 11+ 的「无线调试」有两个端口，而且每次打开配对弹窗都会变：
 *     _adb-tls-pairing._tcp   配对端口（只在弹窗打开时存在，用来 adb pair）
 *     _adb-tls-connect._tcp   连接端口（adb connect 用）
 *   手工抄端口很容易把「A 弹窗的码」配到「B 弹窗的端口」上，表现为
 *   pairing_connection.cpp:400 Failed to decrypt（配对码校验不过）。
 *   这里每次尝试都重新读一遍 mDNS，保证端口和码来自同一个弹窗。
 * ==========================================================================*/
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TC = process.env.STRONGER_TOOLCHAIN || 'D:\\Coding WorkSpace\\.android-toolchain';
const ADB = path.join(TC, 'sdk', 'platform-tools', 'adb.exe');
const ENV = { ...process.env, TEMP: path.join(TC, 'tmp'), TMP: path.join(TC, 'tmp') };

const code = (process.argv[2] || '').trim();
const runTest = process.argv.includes('--test');
if (!/^\d{6}$/.test(code)) {
  console.error('用法: node android/pair-wifi.mjs <6 位配对码> [--test]');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(args, timeout = 60000) {
  const r = spawnSync(ADB, args, { encoding: 'utf8', timeout, env: ENV });
  return {
    ok: r.status === 0,
    out: (r.stdout || '') + (r.stderr || ''),
  };
}

function services() {
  const { out } = adb(['mdns', 'services']);
  const pairs = [];
  const connects = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /(_adb-tls-pairing\._tcp|_adb-tls-connect\._tcp)\s+(\d+\.\d+\.\d+\.\d+):(\d+)/.exec(line);
    if (!m) continue;
    (m[1].startsWith('_adb-tls-pairing') ? pairs : connects).push(m[2] + ':' + m[3]);
  }
  return { pairs, connects };
}

console.log('== 1. 读取当前配对/连接端口 ==');
let svc = services();
console.log('  配对端口:', svc.pairs.join(', ') || '(没有，请先在手机上点「使用配对码配对设备」)');
console.log('  连接端口:', svc.connects.join(', ') || '(没有)');

console.log('\n== 2. 配对 ==');
let paired = false;
for (let attempt = 1; attempt <= 3 && !paired; attempt++) {
  svc = services();                     // 每次重读，避免端口过期
  if (!svc.pairs.length) {
    console.log(`  第 ${attempt} 次：没有配对端口（弹窗可能已关闭）`);
    await sleep(1500);
    continue;
  }
  for (const target of svc.pairs) {
    const r = adb(['pair', target, code], 45000);
    const ok = /Successfully paired/i.test(r.out);
    console.log(`  第 ${attempt} 次 ${target}: ${ok ? '配对成功 ✅' : r.out.trim().split(/\r?\n/).pop()}`);
    if (ok) { paired = true; break; }
  }
  if (!paired) await sleep(1200);
}

if (!paired) {
  console.error(`
[配对失败]
  - 配对码会过期，也可能随弹窗重新生成；
  - 请重新点「使用配对码配对设备」，把新的 6 位码发我，并保持窗口开着；
  - 或者直接插 USB 线，用 android/test-on-phone.mjs 跑，不需要配对。
`);
  process.exit(1);
}

console.log('\n== 3. 连接 ==');
svc = services();
const targets = svc.connects.length ? svc.connects : [];
for (const t of targets) {
  const r = adb(['connect', t], 45000);
  console.log(`  connect ${t}: ${r.out.trim()}`);
}
await sleep(2000);

console.log('\n== 4. 设备 ==');
const dev = adb(['devices', '-l']);
console.log(dev.out.trim());

const serial = (dev.out.split(/\r?\n/).find((l) => /\sdevice\b/.test(l)) || '').split('\t')[0].trim();
if (!serial) {
  console.error('\n[仍未连上] 设备列表里没有 device 状态（可能是 unauthorized，请看一眼手机上的授权提示）');
  process.exit(1);
}
console.log('\n已连接: ' + serial);

if (runTest) {
  console.log('\n== 5. 真机冒烟测试 ==');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'android', 'test-on-phone.mjs'), '--no-install'], {
    stdio: 'inherit', env: ENV, cwd: ROOT,
  });
  process.exit(r.status || 0);
}

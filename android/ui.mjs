/* ============================================================================
 * android/ui.mjs —— 真机界面操作小工具（自动选设备）
 *
 *   node android/ui.mjs shot 05-actions        截图到 .e2e/phone/05-actions.png
 *   node android/ui.mjs tap 743 1251           点按（设备像素坐标）
 *   node android/ui.mjs swipe 540 1800 540 900 滑动
 *   node android/ui.mjs key 4                  按键（4=返回，3=Home，27=相机…）
 *   node android/ui.mjs text "25"              给当前焦点输入文本
 *   node android/ui.mjs log [正则]             打印 Stronger/chromium 日志
 * ==========================================================================*/
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TC = process.env.STRONGER_TOOLCHAIN || 'D:\\Coding WorkSpace\\.android-toolchain';
const ADB = path.join(TC, 'sdk', 'platform-tools', 'adb.exe');
const OUT = path.join(ROOT, '.e2e', 'phone');
const ENV = { ...process.env, TEMP: path.join(TC, 'tmp'), TMP: path.join(TC, 'tmp') };

function adbRaw(args, encoding = 'utf8') {
  const r = spawnSync(ADB, args, { encoding: 'buffer', env: ENV, timeout: 120000 });
  return {
    status: r.status,
    buf: r.stdout || Buffer.alloc(0),
    text: `${(r.stdout || Buffer.alloc(0)).toString('utf8')}${(r.stderr || Buffer.alloc(0)).toString('utf8')}`,
  };
}

function pickSerial() {
  const out = adbRaw(['devices', '-l']).text;
  const rows = out.split(/\r?\n/)
    .map((l) => /^(\S+)\s+device\b/.exec(l))
    .filter(Boolean)
    .map((m) => m[1]);
  const ip = rows.filter((s) => /^\d+\.\d+\.\d+\.\d+:\d+$/.test(s));
  return (ip.length ? ip : rows)[0] || null;
}

const serial = pickSerial();
if (!serial) {
  console.error('没有在线设备（adb devices 里没有 device 状态）');
  process.exit(2);
}
const S = ['-s', serial];
const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case 'shot': {
    const name = (args[0] || 'shot').replace(/[^\w.-]/g, '');
    fs.mkdirSync(OUT, { recursive: true });
    const file = path.join(OUT, name + '.png');
    // 先落到设备上再 pull，避免 shell 重定向把二进制写坏
    adbRaw([...S, 'shell', 'screencap', '-p', '/sdcard/_ui.png']);
    adbRaw([...S, 'pull', '/sdcard/_ui.png', file]);
    adbRaw([...S, 'shell', 'rm', '-f', '/sdcard/_ui.png']);
    if (!fs.existsSync(file)) { console.error('截图失败'); process.exit(1); }
    console.log('shot -> ' + path.relative(ROOT, file) + '  (' + fs.statSync(file).size + ' bytes)');
    break;
  }
  case 'tap': {
    const [x, y] = args;
    adbRaw([...S, 'shell', 'input', 'tap', String(Number(x)), String(Number(y))]);
    console.log(`tap ${x},${y}`);
    break;
  }
  case 'swipe': {
    const [x1, y1, x2, y2, ms] = args;
    adbRaw([...S, 'shell', 'input', 'swipe', String(+x1), String(+y1), String(+x2), String(+y2),
      String(ms ? +ms : 250)]);
    console.log(`swipe ${x1},${y1} -> ${x2},${y2}`);
    break;
  }
  case 'key': {
    adbRaw([...S, 'shell', 'input', 'keyevent', String(Number(args[0]))]);
    console.log('key ' + args[0]);
    break;
  }
  case 'text': {
    const t = args.join(' ');
    // 空格要转义成 %s，否则 input text 会在空格处断开
    adbRaw([...S, 'shell', 'input', 'text', t.replace(/ /g, '%s')]);
    console.log('text "' + t + '"');
    break;
  }
  case 'log': {
    const re = args[0] ? new RegExp(args[0], 'i') : null;
    const out = adbRaw([...S, 'logcat', '-d', '-s', 'Stronger:D', 'chromium:E', 'AndroidRuntime:E']).text;
    const lines = out.split(/\r?\n/).filter((l) => (re ? re.test(l) : true));
    console.log(lines.slice(-40).join('\n') || '(没有匹配日志)');
    break;
  }
  default:
    console.error('用法: node android/ui.mjs <shot|tap|swipe|key|text|log> ...');
    process.exit(2);
}

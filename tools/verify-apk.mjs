/* ============================================================================
 * tools/verify-apk.mjs — 不开模拟器也能验的 APK 检查
 *
 *   node tools/verify-apk.mjs [apk路径]
 *
 * 检查项：
 *   1. 清单里没有任何权限（尤其没有 INTERNET）
 *   2. 内嵌网页资源齐全（index.html / js / css / 数据 / 3D 模型 / 全部动图）
 *   3. 用户数据文件没有被打进包里（state.json / plan.json）
 *   4. 签名方案 v2 / v3 有效
 *   5. 体积与文件数汇总
 * ==========================================================================*/
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TC = process.env.STRONGER_TOOLCHAIN || 'D:\\Coding WorkSpace\\.android-toolchain';
const BT = path.join(TC, 'sdk', 'build-tools', '34.0.0');
const JAVA_HOME = path.join(TC, 'jdk17');

const { findApk } = await import('./apk-path.mjs');
const apk = process.argv[2]
  ? path.resolve(process.argv[2])
  : (findApk() || path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'));

let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  -> ' + detail : ''}`);
}

if (!fs.existsSync(apk)) {
  console.error('找不到 APK：' + apk + '\n先运行 android/build-apk.cmd');
  process.exit(1);
}

/* apksigner 需要可写的临时目录，否则会以“找不到 java”失败 */
const tmpDir = path.join(TC, 'tmp');
fs.mkdirSync(tmpDir, { recursive: true });
const env = { ...process.env, JAVA_HOME, TEMP: tmpDir, TMP: tmpDir };
const run = (cmd, args, opts) => spawnSync(cmd, args, {
  encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024, ...(opts || {}),
});

const apkMb = (fs.statSync(apk).size / 1048576).toFixed(1);
console.log(`== 检查 APK ==\n  ${apk}\n  ${apkMb} MB\n`);

/* ---------- 1. 清单 / 权限 ---------- */
const badging = run(path.join(BT, 'aapt2.exe'), ['dump', 'badging', apk]);
const b = badging.stdout || '';
const pkg = /package: name='([^']+)'/.exec(b);
const ver = /versionName='([^']+)'/.exec(b);
const minSdk = /sdkVersion:'(\d+)'/.exec(b);
const targetSdk = /targetSdkVersion:'(\d+)'/.exec(b);
const label = /application-label:'([^']*)'/.exec(b);
const permLines = b.split(/\r?\n/).filter((l) => l.startsWith('uses-permission'));

check('包名正确', pkg && pkg[1] === 'com.strongertrain.app', pkg ? pkg[1] : '(缺失)');
check('版本号存在', !!ver, ver ? ver[1] : '(缺失)');
check('minSdk >= 26', minSdk && Number(minSdk[1]) >= 26, minSdk ? minSdk[1] : '(缺失)');
check('targetSdk = 34', targetSdk && targetSdk[1] === '34', targetSdk ? targetSdk[1] : '(缺失)');
check('应用名', !!label, label ? label[1] : '(缺失)');
check('零权限声明（含无 INTERNET）', permLines.length === 0,
  permLines.length ? permLines.join(' | ') : '0 个');

/* ---------- 2. 内嵌资源 ---------- */
const jar = path.join(JAVA_HOME, 'bin', 'jar.exe');
const listing = run(jar, ['tf', apk]);
if (listing.status !== 0) {
  console.error('  无法读取 APK 条目：' + (listing.stderr || ''));
  process.exit(1);
}
const entries = listing.stdout.split(/\r?\n/).filter(Boolean);
const has = (p) => entries.includes(p);

check('classes.dex 存在', has('classes.dex'));
check('网页入口 assets/www/index.html', has('assets/www/index.html'));
check('应用逻辑 assets/www/assets/js/app.js', has('assets/www/assets/js/app.js'));
check('存储层 assets/www/assets/js/store.js', has('assets/www/assets/js/store.js'));
check('样式 assets/www/assets/css/app.css', has('assets/www/assets/css/app.css'));
check('3D 引擎 assets/www/assets/vendor/three.min.js', has('assets/www/assets/vendor/three.min.js'));
check('动作库 assets/www/assets/data/exercises.json', has('assets/www/assets/data/exercises.json'));
check('肌肉表 assets/www/assets/data/muscles.json', has('assets/www/assets/data/muscles.json'));
check('热身库 assets/www/assets/data/warmups.json', has('assets/www/assets/data/warmups.json'));
check('3D 人体 assets/www/assets/models/body.bin', has('assets/www/assets/models/body.bin'));
check('开源许可文本 assets/www/LICENSE', has('assets/www/LICENSE'));
check('第三方素材说明 assets/www/NOTICE.md', has('assets/www/NOTICE.md'));
check('上游许可文本 assets/www/licenses/three.js-LICENSE.txt', has('assets/www/licenses/three.js-LICENSE.txt'));
check('关于页许可数据 assets/www/assets/data/licenses.json', has('assets/www/assets/data/licenses.json'));

const gifs = entries.filter((e) => e.startsWith('assets/www/assets/gifs/') && e.endsWith('.gif'));
check('全部 1324 个动作动图', gifs.length === 1324, gifs.length + ' 个');

/* ---------- 3. 不得打包用户数据 ---------- */
const leaked = entries.filter((e) =>
  /assets\/data\/(state|plan)\.json$/.test(e) || /assets\/www\/assets\/img\//.test(e));
check('未打包用户数据/无用图片', leaked.length === 0,
  leaked.length ? leaked.slice(0, 3).join(', ') : '干净');

/* ---------- 4. 签名 ---------- */
/* 直接调 java -jar，避免 Windows 下 Node 不能 spawn .bat 的问题 */
const sig = run(
  path.join(JAVA_HOME, 'bin', 'java.exe'),
  ['-jar', path.join(BT, 'lib', 'apksigner.jar'), 'verify', '--verbose', '--print-certs', apk]);
const sigOut = (sig.stdout || '') + (sig.stderr || '');
check('签名校验通过', sig.status === 0, sig.status === 0 ? 'apksigner OK' : '校验失败');
check('含 v2 签名', /v2 scheme \(APK Signature Scheme v2\): true/.test(sigOut));
check('含 v3 签名', /v3 scheme \(APK Signature Scheme v3\): true/.test(sigOut));
check('签名证书 DN', /CN=Stronger Personal/.test(sigOut),
  (/Signer #1 certificate DN: (.+)/.exec(sigOut) || [, '未知'])[1]);

/* ---------- 4b. APK 内网页资源是否与当前源码一致 ---------- */
const crypto = await import('node:crypto');
const tmp = path.join(ROOT, '.verify-apk');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
const extract = run(path.join(JAVA_HOME, 'bin', 'jar.exe'), ['xf', apk, 'assets/www'], { cwd: tmp });
check('能解包 APK 内的网页资源', extract.status === 0,
  extract.status === 0 ? 'ok' : (extract.stderr || extract.stdout || '').slice(0, 120));
if (extract.status === 0) {
  const pairs = [
    ['index.html', 'index.html'],
    ['assets/js/app.js', 'assets/js/app.js'],
    ['assets/js/store.js', 'assets/js/store.js'],
    ['assets/js/figure3d.js', 'assets/js/figure3d.js'],
    ['assets/css/app.css', 'assets/css/app.css'],
  ];
  const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  const stale = [];
  for (const [src, packed] of pairs) {
    const a = path.join(ROOT, src);
    const b = path.join(tmp, 'assets', 'www', packed);
    if (!fs.existsSync(a) || !fs.existsSync(b)) { stale.push(src + '(缺失)'); continue; }
    if (sha(fs.readFileSync(a)) !== sha(fs.readFileSync(b))) stale.push(src);
  }
  check('APK 内网页与当前源码一致（没有打包过期代码）', stale.length === 0,
    stale.length ? '不一致：' + stale.join(', ') + ' → 请重新运行 android/build-apk.cmd'
      : '一致');
}
fs.rmSync(tmp, { recursive: true, force: true });

/* ---------- 5. 汇总 ---------- */
const wwwEntries = entries.filter((e) => e.startsWith('assets/www/'));
console.log(`\n  内嵌资源：${wwwEntries.length} 个条目，APK ${apkMb} MB`);
console.log(failures === 0
  ? '\n===== APK 检查全部通过 ====='
  : `\n===== 有 ${failures} 项未通过 =====`);
process.exit(failures === 0 ? 0 : 1);

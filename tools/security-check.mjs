/* ============================================================================
 * tools/security-check.mjs — 静态安全自查（不联网、不改文件）
 *
 *   node tools/security-check.mjs
 *
 * 覆盖「数据只在本地、不上传」这条主线上的每一个可疑点：
 *   1. 前端代码里没有外网地址、没有真正的网络 API
 *   2. 没有 eval / new Function / document.write 这类注入放大器
 *   3. innerHTML 只被赋静态字符串（不拼接用户/外部数据）
 *   4. 本地服务只绑 127.0.0.1，禁目录浏览、有扩展名白名单与体积上限
 *   5. 页面带 CSP，安卓清单零权限，安卓壳禁止外跳
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));

let fails = 0;
let checks = 0;
function check(name, ok, detail) {
  checks++;
  if (!ok) fails++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  -> ' + detail : ''}`);
}
function section(t) { console.log('\n== ' + t + ' =='); }

const html = read('index.html');
const jsFiles = ['assets/js/app.js', 'assets/js/store.js', 'assets/js/figure3d.js'];
const js = Object.fromEntries(jsFiles.map((f) => [f, read(f)]));
const serverMjs = read('server.mjs');
const serverPy = read('server.py');
const manifest = read('android/app/src/main/AndroidManifest.xml');
const mainActivity = read('android/app/src/main/java/com/strongertrain/app/MainActivity.java');
const nativeStore = read('android/app/src/main/java/com/strongertrain/app/NativeStore.java');

/* ---------------------------------------------------------- 1. 外网地址 */
section('前端不含外网地址');
const ownCode = [['index.html', html], ...Object.entries(js)];
// 允许出现在注释/文档里说明来源的域名，这里只允许「无 http(s):// 真实请求」
const urlHits = [];
const URL_ALLOW = [/^http:\/\/www\.w3\.org\//];   // SVG/XML 命名空间，不是网络请求
for (const [file, src] of ownCode) {
  const lines = src.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;              // 注释行
    const m = line.match(/https?:\/\/[^\s'"`)]+/g);
    if (!m) return;
    for (const u of m) {
      if (URL_ALLOW.some((re) => re.test(u))) continue;
      urlHits.push(`${file}:${i + 1} ${u}`);
    }
  });
}
check('自有 HTML/JS 中没有任何 http(s) 地址', urlHits.length === 0,
  urlHits.slice(0, 3).join(' | '));

/* ---------------------------------------------------------- 2. 网络 API */
section('没有真正的出网调用');
const netApis = [
  ['XMLHttpRequest', /new\s+XMLHttpRequest/],
  ['WebSocket', /new\s+WebSocket/],
  ['sendBeacon', /sendBeacon\s*\(/],
  ['EventSource', /new\s+EventSource/],
  ['动态 import', /\bimport\s*\(/],
  ['navigator.connection 上报', /navigator\.connection/],
];
const netHits = [];
for (const [file, src] of Object.entries(js)) {
  for (const [name, re] of netApis) {
    if (re.test(src)) netHits.push(`${file}:${name}`);
  }
}
check('未使用 XHR / WebSocket / Beacon / EventSource / 动态 import',
  netHits.length === 0, netHits.join(', '));

const fetchTargets = [];
for (const [file, src] of Object.entries(js)) {
  const re = /fetch\(\s*([^,)]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const arg = m[1].trim();
    const ok = arg.startsWith("'assets/") || arg.startsWith("'/api/") ||
      arg === 'url' || arg === 'FIG_URL[view]' || arg.startsWith('FIG_URL');
    if (!ok) fetchTargets.push(`${file}: ${arg}`);
  }
}
check('所有 fetch 只指向本机同源（assets/ 或 /api/）', fetchTargets.length === 0,
  fetchTargets.join(' | '));

/* ---------------------------------------------------------- 3. 注入面 */
section('注入面收敛');
const evalHits = [];
for (const [file, src] of Object.entries(js)) {
  if (/\beval\s*\(/.test(src)) evalHits.push(file + ': eval');
  if (/new\s+Function\s*\(/.test(src)) evalHits.push(file + ': new Function');
  if (/document\.write\s*\(/.test(src)) evalHits.push(file + ': document.write');
  if (/setTimeout\s*\(\s*['"]/.test(src)) evalHits.push(file + ': setTimeout(string)');
}
check('不含 eval / new Function / document.write / 字符串定时器',
  evalHits.length === 0, evalHits.join(', '));

// innerHTML 只允许「字符串字面量 / 本机 SVG 文本」用 + 拼接
function isStaticHtml(rhs) {
  // 先把字符串字面量抠掉，剩下的应当只有 + 和安全的标识符
  const stripped = rhs.replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const parts = stripped.split('+').map((s) => s.trim()).filter(Boolean);
  return parts.every((p) =>
    p === "''" || p === '""' || /^(svgs\[\d\]|svg)$/.test(p));
}
const innerHits = [];
for (const [file, src] of Object.entries(js)) {
  const re = /\.innerHTML\s*=\s*([^;]+);/g;
  let m;
  while ((m = re.exec(src))) {
    const rhs = m[1].trim();
    if (!isStaticHtml(rhs)) innerHits.push(`${file}: ${rhs.slice(0, 60)}`);
  }
}
check('innerHTML 只赋字符串字面量或本机 SVG 文本', innerHits.length === 0,
  innerHits.join(' | '));

// 界面数据一律走 textContent（el() 助手 + 直接写入）
const appSrc = js['assets/js/app.js'];
const usesTextContent = (appSrc.match(/textContent/g) || []).length;
check('el() 助手用 textContent 写入文本', /n\.textContent\s*=\s*text/.test(appSrc));
check('界面文本普遍用 textContent（无 innerHTML 拼数据）',
  usesTextContent > 8, usesTextContent + ' 处');

/* ---------------------------------------------------------- 4. 本地服务 */
section('本地服务边界');
for (const [name, src] of [['server.mjs', serverMjs], ['server.py', serverPy]]) {
  check(`${name} 只绑定 127.0.0.1`, /127\.0\.0\.1/.test(src) &&
    !/0\.0\.0\.0/.test(src));
  check(`${name} 有扩展名白名单`, /ALLOWED_EXT/.test(src));
  check(`${name} 拒绝目录浏览`, /isDirectory|isdir/.test(src));
  check(`${name} 拒绝目录穿越（realpath/resolve 校验）`,
    /realpath|path\.resolve|startsWith\(ROOT/.test(src));
  check(`${name} 有请求体体积上限`, /MAX_BODY/.test(src));
  check(`${name} 原子写入`, /os\.replace|rename/.test(src));
  check(`${name} 带安全响应头`, /X-Content-Type-Options|nosniff/.test(src));
}
check('统一安全头包含 CSP / Frame-Options / Permissions-Policy',
  /Content-Security-Policy/.test(serverMjs) && /X-Frame-Options/.test(serverMjs) &&
  /Permissions-Policy/.test(serverMjs));

/* ---------------------------------------------------------- 5. 页面与安卓 */
section('页面与安卓壳');
check('index.html 声明 CSP', /http-equiv="Content-Security-Policy"/.test(html) &&
  /default-src 'self'/.test(html));
check('index.html 无内联 <script> 代码块',
  !/<script(?![^>]*src=)[^>]*>[\s\S]*?<\/script>/.test(html));
check('index.html 无 target="_blank" 外链', !/target\s*=\s*"_blank"/.test(html));

check('安卓清单没有任何 uses-permission', !/<uses-permission/.test(manifest));
check('安卓清单 allowBackup=false', /android:allowBackup="false"/.test(manifest));
check('安卓清单 usesCleartextTraffic=false', /android:usesCleartextTraffic="false"/.test(manifest));
check('安卓清单只有一个 Activity', (manifest.match(/<activity/g) || []).length === 1);
check('安卓壳禁止 file:// 与 content:// 访问',
  /setAllowFileAccess\(false\)/.test(mainActivity) &&
  /setAllowContentAccess\(false\)/.test(mainActivity));
check('安卓壳拦截外部跳转', /shouldOverrideUrlLoading/.test(mainActivity) &&
  /DOMAIN\.equals|url\.contains\(DOMAIN\)/.test(mainActivity));
check('安卓壳固定文字缩放', /setTextZoom\(100\)/.test(mainActivity));
check('安卓存储有体积上限与 JSON 校验',
  /MAX_BYTES/.test(nativeStore) && /JSONObject/.test(nativeStore));
check('安卓存储目录为应用私有 files/',
  /getFilesDir\(\)/.test(nativeStore));

/* ---------------------------------------------------------- 汇总 */
console.log(`\n===== 安全自查：${checks - fails}/${checks} 通过` +
  `${fails ? '，' + fails + ' 项需处理' : ''} =====`);
process.exit(fails === 0 ? 0 : 1);

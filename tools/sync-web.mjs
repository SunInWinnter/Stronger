/* ============================================================================
 * tools/sync-web.mjs — 把网页端资源同步进安卓工程
 *
 *   node tools/sync-web.mjs           复制（增量，先清空目标目录）
 *   node tools/sync-web.mjs --check   只检查，不写文件
 *
 * 只复制运行时真正需要的文件：
 *   index.html / assets/css / assets/js / assets/vendor / assets/figures
 *   assets/gifs（全部动作动图）/ assets/models（3D 人体）
 *   assets/data 里仅 muscles/exercises/warmups/licenses 四个数据文件
 *   开源许可文本：LICENSE / NOTICE.md / licenses/*（供 App「关于」页与合规分发）
 *
 * 明确排除：
 *   assets/img（3D 改造前的旧解剖图片，运行时已不用，13MB）
 *   assets/data/state.json、plan.json（用户数据，绝不打包进 APK）
 *   assets/data/hotspots.json（旧版热点，运行时不用）
 *   assets/models/preview.html（开发用预览页）
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WWW = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'www');
const CHECK_ONLY = process.argv.includes('--check');

const DATA_FILES = ['muscles.json', 'exercises.json', 'warmups.json', 'licenses.json'];
const MODEL_FILES = ['body.bin', 'muscles.json'];

const dirs = [
  'assets/css',
  'assets/js',
  'assets/vendor',
  'assets/figures',
  'assets/gifs',
];

let copied = 0;
let bytes = 0;

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function copyFile(rel) {
  const src = path.join(ROOT, rel);
  const dst = path.join(WWW, rel);
  if (!fs.existsSync(src)) {
    console.warn('  ! 缺少源文件，跳过：' + rel);
    return;
  }
  const st = fs.statSync(src);
  bytes += st.size;
  if (CHECK_ONLY) { copied++; return; }
  ensureDir(path.dirname(dst));
  fs.copyFileSync(src, dst);
  copied++;
}

function copyDir(rel) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) {
    console.warn('  ! 缺少目录，跳过：' + rel);
    return;
  }
  for (const name of fs.readdirSync(src)) {
    const childRel = rel + '/' + name;
    const st = fs.statSync(path.join(ROOT, childRel));
    if (st.isDirectory()) copyDir(childRel);
    else copyFile(childRel);
  }
}

console.log(CHECK_ONLY ? '== 检查网页资源（不写文件）==' : '== 同步网页资源到安卓工程 ==');

if (!CHECK_ONLY) {
  fs.rmSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'www'), {
    recursive: true, force: true,
  });
}
ensureDir(WWW);

copyFile('index.html');
copyFile('LICENSE');
copyFile('NOTICE.md');
copyDir('licenses');
for (const d of dirs) copyDir(d);
for (const f of DATA_FILES) copyFile('assets/data/' + f);
for (const f of MODEL_FILES) copyFile('assets/models/' + f);

/* ---------------- 校验：index.html 引用的资源都存在 ---------------- */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
  .map((m) => m[1])
  .filter((u) => !u.startsWith('data:') && !u.startsWith('http') && !u.startsWith('#'));
const missingRefs = refs.filter((u) => {
  const clean = u.split('?')[0];
  const target = CHECK_ONLY ? path.join(ROOT, clean) : path.join(WWW, clean);
  return !fs.existsSync(target);
});
if (missingRefs.length) {
  console.error('  × index.html 引用了不存在的资源：' + missingRefs.join(', '));
  process.exitCode = 1;
} else {
  console.log(`  索引引用检查：${refs.length} 个资源全部存在`);
}

/* ---------------- 校验：所有动作 gif 都存在 ---------------- */
const exPath = path.join(ROOT, 'assets', 'data', 'exercises.json');
const exercises = JSON.parse(fs.readFileSync(exPath, 'utf8'));
const base = CHECK_ONLY ? ROOT : WWW;
const missingGifs = [];
for (const ex of exercises) {
  const g = ex.gif ? String(ex.gif).split('?')[0] : '';
  if (!g) { missingGifs.push(ex.id + '(无 gif 字段)'); continue; }
  if (!fs.existsSync(path.join(base, g))) missingGifs.push(ex.id + ' -> ' + g);
}
if (missingGifs.length) {
  console.error(`  × 有 ${missingGifs.length} 个动作动图缺失，例如：` +
    missingGifs.slice(0, 5).join(', '));
  process.exitCode = 1;
} else {
  console.log(`  动图检查：${exercises.length} 个动作的 gif 全部存在`);
}

/* ---------------- 用户数据不得打包 ---------------- */
for (const bad of ['assets/data/state.json', 'assets/data/plan.json']) {
  const p = path.join(base, bad);
  if (fs.existsSync(p)) {
    console.error('  × 用户数据文件不应出现在打包目录：' + bad);
    process.exitCode = 1;
  }
}
const imgDir = path.join(base, 'assets', 'img');
if (fs.existsSync(imgDir)) {
  console.error('  × assets/img 不应出现在打包目录（运行时不用，白占 13MB）');
  process.exitCode = 1;
}

const mb = (bytes / 1048576).toFixed(1);
console.log(`  ${CHECK_ONLY ? '待打包' : '已复制'} ${copied} 个文件，约 ${mb} MB`);
if (!CHECK_ONLY) console.log('  目标目录：' + path.relative(ROOT, WWW));

/* ============================================================================
 * tools/apk-path.mjs —— 找出当前最新的 APK（优先带版本号的文件名）
 *
 *   用法（其他脚本 import）：
 *     import { findApk } from './apk-path.mjs';
 *     const apk = findApk();            // 绝对路径，找不到返回 null
 *
 *   命令行单独跑会打印路径，方便 .cmd 里取：
 *     for /f "delims=" %%A in ('node tools\apk-path.mjs') do set APK=%%A
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'android');

/** 版本号越大越新：按 0.1.10 > 0.1.9 的语义比较 */
function cmpVersion(a, b) {
  const pa = a.re.split(/[.\-+]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.re.split(/[.\-+]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

export function findApk() {
  if (!fs.existsSync(DIR)) return null;
  const found = [];
  for (const f of fs.readdirSync(DIR)) {
    const m = /^Stronger(?:-([\w.]+))?\.apk$/.exec(f);
    if (!m) continue;
    const full = path.join(DIR, f);
    const st = fs.statSync(full);
    found.push({ full, re: m[1] || '0', mtime: st.mtimeMs, size: st.size });
  }
  if (!found.length) return null;
  found.sort((a, b) => (cmpVersion(a, b) || (a.mtime - b.mtime)));
  return found[found.length - 1].full;
}

export function findApkVersion() {
  const apk = findApk();
  if (!apk) return null;
  const m = /Stronger-([\w.]+)\.apk$/.exec(path.basename(apk));
  return m ? m[1] : null;
}

// 命令行模式
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const apk = findApk();
  if (!apk) {
    console.error('没有找到 android/Stronger-*.apk，先运行 android\\build-apk.cmd');
    process.exit(1);
  }
  console.log(apk);
}

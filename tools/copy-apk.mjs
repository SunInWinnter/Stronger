/* ============================================================================
 * tools/copy-apk.mjs —— 把构建产物复制成带版本号的文件名
 *
 *   gradle 产物：android/app/build/outputs/apk/release/app-release.apk
 *   输出：      android/Stronger-<versionName>.apk
 *
 * 版本号从 android/app/build.gradle.kts 里读，保证文件名与实际安装包一致。
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GRADLE = path.join(ROOT, 'android', 'app', 'build.gradle.kts');
const SRC = path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');

function readVersion() {
  const txt = fs.readFileSync(GRADLE, 'utf8');
  const m = /versionName\s*=\s*"([^"]+)"/.exec(txt);
  if (!m) throw new Error('读不到 versionName: ' + GRADLE);
  return m[1].trim();
}

const version = readVersion();
if (!fs.existsSync(SRC)) {
  console.error('找不到构建产物: ' + SRC);
  process.exit(1);
}

const dest = path.join(ROOT, 'android', `Stronger-${version}.apk`);
fs.copyFileSync(SRC, dest);

// 清掉旧版本产物和旧的固定文件名，避免混淆
const dir = path.join(ROOT, 'android');
for (const f of fs.readdirSync(dir)) {
  if (!/^Stronger(-[\w.]+)?\.apk$/.test(f)) continue;
  if (f === path.basename(dest)) continue;
  try {
    fs.unlinkSync(path.join(dir, f));
    console.log('  移除旧包: ' + f);
  } catch { /* ignore */ }
}

const size = fs.statSync(dest).size;
console.log('  APK : ' + path.relative(ROOT, dest) + '   ' + size + ' bytes (' +
  (size / 1024 / 1024).toFixed(1) + ' MB)   v' + version);

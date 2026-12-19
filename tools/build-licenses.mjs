/* ============================================================================
 * tools/build-licenses.mjs — 把许可 / 第三方说明文本打进 App 数据
 *
 *   读取根目录 LICENSE、NOTICE.md、licenses/*  →  生成 assets/data/licenses.json
 *   （供 App 的「关于 / 开源许可」页展示，也随 APK 一起打包）
 *
 * 用法：node tools/build-licenses.mjs
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const items = [
  ['LICENSE', 'MIT License — Stronger 代码许可'],
  ['NOTICE.md', 'NOTICE — 第三方素材与许可说明'],
  ['licenses/exercises-dataset-LICENSE.txt', 'hasaneyldrm/exercises-dataset — LICENSE（MIT，媒体除外）'],
  ['licenses/exercises-dataset-NOTICE.md', 'hasaneyldrm/exercises-dataset — NOTICE（Gym Visual 媒体许可）'],
  ['licenses/free-exercise-db-UNLICENSE.txt', 'free-exercise-db — The Unlicense（公有领域）'],
  ['licenses/three.js-LICENSE.txt', 'three.js — LICENSE（MIT，Three.js Authors）'],
];

const licenseText = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
const cm = /Copyright\s*\(c\)\s*(\d{4})\s+(.+)/i.exec(licenseText) || [];
const year = cm[1] || String(new Date().getFullYear());
const holder = (cm[2] || 'SunInWinnter').trim();

const files = items.map(([rel, title]) => ({
  id: rel.split('/').pop().replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase(),
  file: rel,
  title,
  text: fs.readFileSync(path.join(ROOT, rel), 'utf8'),
}));

const out = {
  app: 'Stronger · 肌肉动作库',
  version: pkg.version,
  holder,
  year,
  repo: 'https://github.com/SunInWinnter/Stronger',
  summary: 'Stronger 自己的代码与原创内容采用 MIT License（可自由使用、修改、再分发，保留版权与许可声明即可）。'
    + '第三方素材不在 MIT 范围内：Gym Visual 动图、hasaneyldrm/exercises-dataset 数据、free-exercise-db、'
    + 'three.js、3d66 人体模型等，详见 NOTICE 与各许可原文。',
  files,
};

const dest = path.join(ROOT, 'assets', 'data', 'licenses.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 1) + '\n', 'utf8');
console.log(`licenses.json: ${files.length} 份许可文本，version=${out.version}，holder=${out.holder}，` +
  `${Buffer.byteLength(JSON.stringify(out))} 字节`);

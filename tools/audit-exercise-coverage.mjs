/* ============================================================================
 * tools/audit-exercise-coverage.mjs —— 本地动作库 vs ACE / NSCA 参考库 覆盖审计
 *
 * 参考清单快照：tools/exercise-refs.json（2026-12-15 抓取自 ACE 官网 sitemap 与
 * Human Kinetics 的 NSCA 第四版目录）。
 *
 * 用法：node tools/audit-exercise-coverage.mjs [--write=docs/exercise-coverage.md]
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const local = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'data', 'exercises.json'), 'utf8'));
const refs = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'exercise-refs.json'), 'utf8'));

/* ---------------- 名称归一化（忽略器械/体位等修饰词，按词排序） ---------------- */
const EQUIP = new Set(['barbell', 'dumbbell', 'dumbbells', 'cable', 'band', 'bands', 'lever', 'smith', 'machine',
  'weighted', 'bodyweight', 'ez', 'bar', 'rope', 'handle', 'suspension', 'trx', 'bosu', 'medicine', 'stability',
  'exercise', 'ball', 'kettlebell', 'kettlebells', 'plate', 'assisted', 'suspended', 'sliding', 'sled']);
const NOISE = new Set(['male', 'female', 'pov', 'v', 'version', '2', '3', '4', '1', 'and', 'with', 'on', 'the', 'a', 'to', 'of']);
const FILLER = new Set(['shoulder', 'raise', 'grip', 'wide', 'close', 'medium', 'underhand', 'overhand']);
function toks(name, stripParen = true) {
  let s = String(name).toLowerCase().replace(/&/g, ' and ').replace(/['’]s\b/g, 's');
  if (stripParen) s = s.replace(/\([^)]*\)/g, ' ');
  return s.replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).filter((t) => !NOISE.has(t));
}
const syn = (t) => t === 'pushdown' || t === 'pressdown' ? 'pushdown'
  : t === 'pullup' || t === 'chinup' ? 'pullup' : t === 'pushup' ? 'pushup'
    : t === 'situp' ? 'situp' : t === 'stepup' ? 'stepup' : t === 'curlup' ? 'curlup'
      : t === 'getup' ? 'getup' : t === 'kickback' ? 'kickback' : t;
const canon = (name) => syn(toks(name).filter((t) => !EQUIP.has(t)))
  .filter((t) => t !== 'flat').sort().join(' ');
const localByCanon = new Map();
for (const e of local) {
  const k = canon(e.nameEn || e.name || '');
  if (k && !localByCanon.has(k)) localByCanon.set(k, e);
}

/* ---------------- 人工核对过的 NSCA 映射（等价/近似动作） ---------------- */
const NS_CLASS = {
  'Power Snatch': 'missing', 'Power Snatch From Blocks': 'missing', 'Hang Power Snatch': 'missing',
  'Muscle Snatch': 'missing', 'Hang Power Clean': 'missing',
  'Dumbbell Hang Power Clean': 'missing', 'Dumbbell Hang Power Clean to Push Press': 'missing',
  'Push Jerk': 'missing', 'Split Jerk': 'missing',
  'Back Squat': 'covered', 'Hip Sled (Machine)': 'covered', 'Seated Leg Press (Machine)': 'covered',
  'Forward Step Lunge': 'covered', 'Barbell Hip Thrust': 'missing', 'Single-Leg Dumbbell Hip Thrust': 'missing',
  'Nordic Hamstring Curl': 'missing', 'Leg (Knee) Extension (Machine)': 'covered',
  'Seated Leg (Knee) Curl (Machine)': 'covered', 'Lying Leg (Knee) Curl (Machine)': 'covered',
  'Seated Calf (Heel) Raise (Machine)': 'covered', 'Standing Calf (Heel) Raise (Machine)': 'covered',
  'Flat Barbell Bench Press': 'covered', 'Flat Dumbbell Bench Press': 'covered',
  'Vertical Chest Press (Machine)': 'covered', 'Pec Deck (Machine)': 'missing',
  'Cable Crossover (Machine)': 'covered', 'Lat Pulldown (Machine)': 'covered',
  'Low-Pulley Seated Row (Machine)': 'covered', 'Face Pull (Machine)': 'missing',
  'Barbell Pull-Over': 'covered', 'Dumbbell Pull-Over': 'covered',
  'Straight-Arm Lat Pulldown (Machine)': 'covered', 'Shoulder Press (Machine)': 'covered',
  'Seated Barbell Shoulder Press': 'covered', 'Seated Dumbbell Shoulder Press': 'covered',
  'Upright Row': 'covered', 'Lateral Shoulder Raise': 'covered', 'Bent-Over Lateral Raise': 'covered',
  'Front Shoulder Raise': 'covered', 'Prone T’s, Y’s, and I’s': 'missing',
  'Barbell Biceps Curl': 'covered', 'EZ-Bar Biceps Curl': 'covered', 'Hammer Curl': 'covered',
  'Dumbbell Alternating Curl': 'covered', 'Lying Barbell Triceps Extension': 'covered',
  'Triceps Pushdown (Machine)': 'covered', 'Overhead Triceps Extension': 'covered',
  'Wrist Curl': 'covered', 'Wrist Extension': 'covered', 'Reverse Curl': 'covered',
  'Abdominal Crunch': 'covered', 'Front Plank': 'covered', 'Side Plank': 'covered',
  'Stability Ball Pike': 'missing', 'Stability Ball Jackknife': 'missing',
  'Abdominal Crunch (Machine)': 'missing', 'Stability Ball Abdominal Crunch': 'covered',
  'Stability Ball Reverse Back Extension': 'covered', 'Stability Ball Rollout': 'missing',
  'Roman Chair Back Extension': 'covered', 'Pallof Press (Machine)': 'covered',
  'Woodchop (Machine)': 'missing', 'Two-Arm Kettlebell Swing': 'covered',
  'Bulgarian Squat': 'covered', 'Single-Leg Kettlebell Romanian Deadlift': 'covered',
  'Turkish Get-Up': 'covered', 'One-Arm Kettlebell Clean': 'missing', 'One-Arm Kettlebell Press': 'covered',
  'Kettlebell Front Squat': 'covered', 'Stability Ball Bridge to Curl': 'missing',
  'Dumbbell Renegade Row': 'covered', 'Landmine Shoulder Press': 'missing', 'Landmine Row': 'missing',
  'Sled Push': 'missing', 'Medicine Ball or Slam Ball Slam': 'covered',
};

const nsRows = refs.nsca.exercises.map((name) => {
  const cls = NS_CLASS[name];
  const auto = localByCanon.get(canon(name));
  if (cls === 'missing') return { name, status: 'missing' };
  if (auto) return { name, status: 'covered', via: 'auto', local: auto.nameEn };
  if (cls === 'covered') return { name, status: 'covered', via: 'manual' };
  return { name, status: 'unverified' };
});
const nsCovered = nsRows.filter((r) => r.status === 'covered').length;
const nsMissing = nsRows.filter((r) => r.status === 'missing');
const nsUnverified = nsRows.filter((r) => r.status === 'unverified');

/* ---------------- ACE ---------------- */
const aceRows = refs.ace.exercises.map((x) => {
  const auto = localByCanon.get(canon(x.name));
  return { name: x.name, id: x.id, status: auto ? 'matched' : 'unmatched', local: auto ? auto.nameEn : null };
});
const aceMatched = aceRows.filter((r) => r.status === 'matched');
const aceUnmatched = aceRows.filter((r) => r.status === 'unmatched');
function bucket(name) {
  if (/trx|suspension|suspended/i.test(name)) return 'TRX/悬吊';
  if (/bosu|stability ball|balance|wobble|shoulder stabil/i.test(name)) return 'BOSU/稳定球/平衡';
  if (/stretch|mobility|yoga|foam|pose|flexion|rotation|bridge|dead bug|bird dog|cat cow|cobra|dog|pelvic tilt|hollow|reach/i.test(name)) return '拉伸/灵活性/核心控制';
  if (/jump|hop|ladder|cone|agility|sprint|run|walk|jog|skip|burpee|shuffle|skater|mountain|bear|crawl|high knee|jack|scissor|star|wheel|step|bike|treadmill|elliptical|rope|swing|thruster/i.test(name)) return '敏捷/心肺/跳跃';
  if (/medicine ball|slam|throw|chop/i.test(name)) return '药球/投掷/伐木';
  return '抗阻/器械/自重';
}
const aceBuckets = {};
for (const r of aceUnmatched) {
  const b = bucket(r.name);
  (aceBuckets[b] = aceBuckets[b] || []).push(r.name);
}

/* ---------------- 输出 ---------------- */
const lines = [];
const say = (s = '') => { lines.push(s); console.log(s); };
say('# 动作库覆盖审计（本地 vs ACE Fitness / NSCA）');
say();
say(`- 本地动作库：**${local.length}** 个（源数据集 ${local.length === 1324 ? '已全部收录（含 29 个有氧动作）' : '未完整'}）`);
say(`- ACE Fitness Exercise Library 快照：**${refs.ace.count}** 个（${refs.retrieved} 抓取）`);
say(`- NSCA《Exercise Technique Manual for Resistance Training》第 4 版目录：**${refs.nsca.count}** 个（${refs.retrieved} 抓取）`);
say();
say('## NSCA（98 个经典抗阻动作）');
say();
say(`- 已覆盖：**${nsCovered}/${refs.nsca.count}**`);
say(`- 缺失：**${nsMissing.length}** 个：`);
for (const r of nsMissing) say(`  - ${r.name}`);
if (nsUnverified.length) {
  say(`- 待人工确认：${nsUnverified.length} 个：${nsUnverified.map((r) => r.name).join('；')}`);
}
say();
say('## ACE（319 个，含拉伸/TRX/BOSU/敏捷/心肺等）');
say();
say(`- 按名称严格匹配：**${aceMatched.length}/${aceRows.length}**`);
say(`- 未匹配 ${aceUnmatched.length} 个按类别分布：`);
for (const [k, v] of Object.entries(aceBuckets).sort((a, b) => b.length - a.length)) say(`  - ${k}：${v.length} 个`);
say();
say('> ACE 未匹配中大部分是本地没有收录的类别（TRX、稳定球/BOSU、拉伸柔韧、敏捷心肺、药球投掷等）；');
say('> 另有部分只是命名差异（如 Back Squat ≈ 杠铃高杠深蹲、Seated Leg Press ≈ 45° 腿举、Farmer\'s Carry ≈ 农夫行走、Bulgarian Split Squat ≈ 单腿分腿蹲 等），并非真的缺失。');
say();

const arg = process.argv.find((a) => a.startsWith('--write='));
if (arg) {
  const dest = path.join(ROOT, arg.slice(8));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, lines.join('\n') + '\n', 'utf8');
  console.log('\nwritten ' + arg.slice(8));
}

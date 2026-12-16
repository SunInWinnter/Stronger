/* ============================================================================
 * tools/apply-exercise-extras.mjs —— 补齐源数据集缺失的 29 个有氧动作，
 * 并给每个动作写入「来源」字段（数据集 / 动图版权 / 难度来源 / 技术要点参考）。
 *
 * 幂等：可以重复运行。
 * 输入：assets/data/exercises.json（1295）、tmp/exercises.json（源 1324）、
 *       tmp/free_ex_db.json（free-exercise-db 876，难度/类型来源）
 * 输出：assets/data/exercises.json（1324，每个动作带 source）
 * ==========================================================================*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_PATH = path.join(ROOT, 'assets', 'data', 'exercises.json');
const SRC_PATH = path.join(ROOT, 'tmp', 'exercises.json');
const FEDB_PATH = path.join(ROOT, 'tmp', 'free_ex_db.json');

const local = JSON.parse(fs.readFileSync(LOCAL_PATH, 'utf8'));
const src = JSON.parse(fs.readFileSync(SRC_PATH, 'utf8'));
const fedb = JSON.parse(fs.readFileSync(FEDB_PATH, 'utf8'));

/* ---------- 中文名（29 个有氧动作，人工翻译） ---------- */
const ZH = {
  '3220': '分腿跳（男）',
  '3672': '前后踏步',
  '3360': '熊爬',
  '1160': '波比跳',
  '2331': '椭圆机',
  '1201': '哑铃波比跳',
  '3221': '半蹲（男）',
  '3636': '扶墙高抬腿',
  '0501': '开合跳波比',
  '3224': '开合跳（男）',
  '2612': '跳绳',
  '0630': '登山跑',
  '3638': '推墙起跑',
  '0685': '跑步',
  '0684': '跑步（器械）',
  '3219': '剪刀跳（男）',
  '3222': '半蹲跳（男）',
  '3656': '小步跑',
  '3361': '滑冰跳',
  '3671': '滑雪跳步',
  '3223': '星形跳（男）',
  '2138': '固定单车跑 v.3',
  '0798': '固定单车走',
  '3318': '360° 摆腿',
  '2141': '椭圆机步行',
  '3655': '行进高抬腿弓步',
  '3666': '坡度跑步机行走',
  '2311': '爬楼机行走',
  '3637': '车轮跑',
};

const MUSCLE = {
  quadriceps: 'quads', hamstrings: 'hamstrings', calves: 'calves', glutes: 'glutes',
  shoulders: 'deltoids', triceps: 'triceps', core: 'abs', chest: 'pectorals',
};
const EQ_ZH = {
  'body weight': '自重', 'leverage machine': '杠杆器械', 'dumbbell': '哑铃', 'rope': '绳索',
  'stationary bike': '固定单车', 'elliptical machine': '椭圆机', 'stepmill machine': '爬楼机',
};

const CARDIO_TECH = {
  title: '有氧动作要点',
  setup: '选择平整、防滑的场地，穿缓震运动鞋；先做 5 分钟动态热身再开始。',
  execution: '保持躯干稳定、节奏均匀；以「还能说完整句子」作为中等强度的参考。每组 30～60 秒或按计划时长完成，动作变形就停下来休息。',
  breathing: '保持均匀呼吸（鼻吸口呼），不要憋气。',
  cues: [
    '先保证动作质量和落地控制，再逐步提高速度或时长。',
    '脚落地要轻，膝盖方向与脚尖一致，避免膝盖内扣。',
    '循序渐进：每周总时长增加不超过 10%，出现不适及时停下。',
  ],
  mistakes: ['落地过重、膝盖内扣', '憋气或耸肩', '疲劳后动作变形仍硬撑'],
};

/* ---------- 难度/类型来源：复刻 build_dataset.py 的 best_match 规则 ---------- */
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const bmap = new Map();
for (const r of fedb) {
  const k = norm(r.name);
  if (!bmap.has(k)) bmap.set(k, r);
}
function levelFromOf(name) {
  const n = norm(name);
  if (bmap.has(n)) return 'free-exercise-db';
  const nt = new Set(n.split(' ').filter(Boolean));
  let best = 0;
  for (const k of bmap.keys()) {
    const kt = new Set(k.split(' ').filter(Boolean));
    if (!nt.size || !kt.size) continue;
    let inter = 0;
    for (const t of nt) if (kt.has(t)) inter++;
    const j = inter / (nt.size + kt.size - inter);
    if (j > best) best = j;
  }
  return best >= 0.8 ? 'free-exercise-db' : 'Stronger 规则推断';
}

function sourceOf(name, levelFromOverride) {
  const levelFrom = levelFromOverride || levelFromOf(name);
  const s = {
    dataset: 'hasaneyldrm/exercises-dataset',
    datasetUrl: 'https://github.com/hasaneyldrm/exercises-dataset',
    media: 'Gym Visual',
    mediaUrl: 'https://gymvisual.com/',
    attribution: '© Gym visual — https://gymvisual.com/',
    levelFrom,
    techniqueFrom: 'Stronger 编写，参考 ACE Fitness Exercise Library 与 NSCA《Exercise Technique Manual for Resistance Training》',
  };
  if (levelFrom === 'free-exercise-db') s.levelUrl = 'https://github.com/yuhonas/free-exercise-db';
  return s;
}

/* ---------- 1) 合并缺失的 29 个有氧动作 ---------- */
const have = new Set(local.map((e) => String(e.id)));
const missing = src.filter((e) => !have.has(String(e.id)));
const added = [];
for (const r of missing) {
  const id = String(r.id);
  const gifFile = r.gif_url.split('/').pop();
  const gifPath = path.join(ROOT, 'assets', 'gifs', gifFile);
  if (!fs.existsSync(gifPath)) {
    throw new Error(`缺少动图 ${gifFile}（先运行 node tools/fetch-cardio-gifs.mjs）`);
  }
  const target = MUSCLE[String(r.muscle_group || '').toLowerCase()];
  if (!target) throw new Error(`无法映射目标肌: ${r.id} ${r.name} -> ${r.muscle_group}`);
  const secondary = [...new Set((r.secondary_muscles || [])
    .map((m) => MUSCLE[String(m).toLowerCase()])
    .filter((k) => k && k !== target))];
  const steps = ((r.instruction_steps || {}).zh || []);
  const summary = ((r.instructions || {}).zh || '');
  added.push({
    id,
    name: ZH[id] || r.name,
    nameEn: r.name,
    target,
    secondary,
    level: 'beginner',
    levelZh: '初级',
    levelOrder: 0,
    mechanic: 'cardio',
    mechanicZh: '有氧动作',
    equipment: r.equipment || '',
    equipmentZh: EQ_ZH[r.equipment] || r.equipment || '其他器械',
    bodyPart: 'cardio',
    gif: 'assets/gifs/' + gifFile,
    steps,
    summary: summary || steps.join(' '),
    technique: CARDIO_TECH,
  });
}
if (added.length) {
  console.log(`合并 ${added.length} 个有氧动作（源数据 ${src.length} / 本地原有 ${local.length}）`);
  local.push(...added);
} else {
  console.log('29 个有氧动作已存在，跳过合并');
}

/* ---------- 2) 每个动作写入 source ---------- */
let fromFedb = 0;
let fromHeur = 0;
for (const e of local) {
  const lf = levelFromOf(e.nameEn || e.name || '');
  if (lf === 'free-exercise-db') fromFedb++; else fromHeur++;
  e.source = sourceOf(e.nameEn || e.name || '', lf);
}
console.log(`来源写入: ${local.length} 个动作；难度/类型来自 free-exercise-db ${fromFedb}，规则推断 ${fromHeur}`);

fs.writeFileSync(LOCAL_PATH, JSON.stringify(local, null, 1), 'utf8');
console.log('写入 assets/data/exercises.json，共 ' + local.length + ' 个动作');

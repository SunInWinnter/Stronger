"""Build the warm-up / cool-down suggestion dataset for training-plan days.

Content is curated by muscle (ACE / NSCA style Chinese cues). Where the local
exercise library has a matching stretch/activation GIF, it is attached by id
(resolved against assets/data/exercises.json) so everything stays offline.

Output: assets/data/warmups.json
"""
import json
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

ex = json.load(open(os.path.join(ROOT, "assets", "data", "exercises.json"),
                    encoding="utf-8"))
by_id = {e["id"]: e for e in ex}


def item(name, desc, gif_id=None):
    gif = None
    if gif_id:
        e = by_id.get(gif_id)
        if not e:
            raise SystemExit(f"warmups: unknown exercise id {gif_id!r} for {name!r}")
        gif = e["gif"]
    d = {"name": name, "desc": desc}
    if gif:
        d["gif"] = gif
    return d


GENERAL = [
    item("慢跑或开合跳", "3–5 分钟，让心率和体温微微上升，身体开始出汗即可。"),
    item("关节绕环", "颈、肩、腕、髋、膝、踝依次绕环 10–15 次，幅度由小到大。"),
    item("猫牛式", "四足跪姿，吸气塌腰抬头、呼气拱背低头，动态完成 10 次。"),
    item("臀桥激活", "仰卧屈膝抬臀至肩-髋-膝一线，顶端夹紧臀部 2 秒，做 12 次。"),
]

INTENSITY = {
    "高": {"warmupTotal": "8–10 分钟",
           "warmupNote": "正式组前用 30–40% 重量预演 2 组 ×10 次正式动作。",
           "cooldownTotal": "10 分钟",
           "cooldownNote": "每个部位保持 30–45 秒，重点部位可做 2 组。"},
    "中": {"warmupTotal": "6–8 分钟",
           "warmupNote": "正式组前做 1 组轻重量预演即可。",
           "cooldownTotal": "8 分钟",
           "cooldownNote": "每个部位保持 20–30 秒。"},
    "低": {"warmupTotal": "5 分钟",
           "warmupNote": "以关节活动和低强度有氧为主。",
           "cooldownTotal": "5 分钟",
           "cooldownNote": "每个部位保持 15–20 秒，呼吸放松为主。"},
}

MUSCLES = {
    "deltoids": {
        "warmup": [item("手臂绕环", "前后各绕环 15 次，幅度由小到大，激活肩关节滑液。")],
        "cooldown": [
            item("后束拉伸", "手臂横过胸前，另一手轻压上臂，保持 20–30 秒后换边。", "0669"),
            item("胸前肩拉伸", "手掌撑门框或固定物，身体前移打开胸肩前侧，保持 20–30 秒。", "1271"),
        ],
    },
    "pectorals": {
        "warmup": [item("动态胸部拉伸", "手臂打开到体侧感受胸肌拉长，左右交替 10 次，动作有控制。", "1167")],
        "cooldown": [
            item("胸前肩拉伸", "手掌撑门框或固定物，身体前移打开胸廓，保持 20–30 秒。", "1271"),
            item("颈后胸前拉伸", "双手抱头或体后交扣，缓慢打开胸廓，保持 20–30 秒。", "1259"),
        ],
    },
    "biceps": {
        "warmup": [item("手臂绕环", "前后各绕环 15 次，配合手腕屈伸。")],
        "cooldown": [item("门框肱二头肌拉伸", "手掌贴门框，身体缓慢前移，肘微屈不锁死，保持 20–30 秒。")],
    },
    "triceps": {
        "warmup": [item("手臂绕环", "前后各绕环 15 次，激活肩肘联动。")],
        "cooldown": [
            item("过顶肱三头肌拉伸", "手臂过顶屈肘，另一手轻压肘部，保持 20–30 秒后换边。", "0643"),
            item("肱三头肌拉伸", "肩后侧手臂屈向背部，轻压肘部，保持 20–30 秒。", "0817"),
        ],
    },
    "forearms": {
        "warmup": [item("手腕绕环", "顺逆各绕环 15 次，配合手指用力张开-握拳。")],
        "cooldown": [item("侧腕拉伸", "伸直手臂掌心向外，另一手轻拉手指，保持 20–30 秒。", "0721")],
    },
    "abs": {
        "warmup": [item("猫牛式", "动态完成 10 次，唤醒核心与脊柱控制。")],
        "cooldown": [item("上犬式", "俯卧撑起上身、骨盆贴地，感受腹壁拉长，保持 20–30 秒。", "1366")],
    },
    "obliques": {
        "warmup": [item("躯干转体", "站姿左右转体，手臂随身体自然摆动，各 15 次。")],
        "cooldown": [item("站姿体侧拉伸", "手臂过顶向对侧弯体，感受体侧拉长，各保持 20–30 秒。", "0794")],
    },
    "serratus": {
        "warmup": [item("肩胛前伸后缩", "手臂前平举，肩胛骨做前伸-后缩，15 次。")],
        "cooldown": [item("胸前肩拉伸", "手掌撑固定物，身体前移打开胸廓侧面，保持 20–30 秒。", "1271")],
    },
    "lats": {
        "warmup": [item("直臂后摆", "直臂向后摆动 15 次，激活背阔肌与肩伸展链。")],
        "cooldown": [
            item("跪姿背阔肌拉伸", "跪姿双手前撑，身体下沉向后坐，感受背侧拉长，保持 20–30 秒。", "1346"),
            item("站姿体侧拉伸", "手臂过顶向对侧弯体，感受背阔肌拉长，各保持 20–30 秒。", "0794"),
        ],
    },
    "traps": {
        "warmup": [item("耸肩绕肩", "耸肩到顶后向后绕环打开，15 次。")],
        "cooldown": [
            item("颈侧拉伸", "头缓慢侧倾，同侧手轻加压，各保持 20–30 秒。", "1403"),
            item("侧颈拉伸", "手扶头部侧向加压，肩膀主动下沉，各保持 20–30 秒。", "0716"),
        ],
    },
    "rhomboids": {
        "warmup": [item("肩胛后缩", "挺胸用力夹紧肩胛骨，保持 5 秒 ×10 次。")],
        "cooldown": [item("上背部拉伸", "双手前伸交扣、拱背含胸，感受上背拉长，保持 20–30 秒。", "1365")],
    },
    "upper_back": {
        "warmup": [item("猫牛式", "动态 10 次，重点感受胸椎段屈伸。")],
        "cooldown": [
            item("上背部拉伸", "双手前伸交扣、拱背含胸，保持 20–30 秒。", "1365"),
            item("脊柱拉伸", "坐姿缓慢向前卷曲脊柱，逐节放松，保持 20–30 秒。", "1363"),
        ],
    },
    "rotator_cuff": {
        "warmup": [item("肩外旋摆动", "肘贴体侧屈 90°，前臂向外打开，15 次，激活肩袖。")],
        "cooldown": [item("后束拉伸", "手臂横过胸前轻压，保持 20–30 秒后换边。", "0669")],
    },
    "glutes": {
        "warmup": [item("臀桥行进", "臀桥顶端交替抬膝，保持骨盆稳定，各 10 次。", "3561")],
        "cooldown": [
            item("坐姿臀肌拉伸", "翘二郎腿身体前倾，感受臀部拉长，各保持 20–30 秒。", "1424"),
            item("梨状肌拉伸", "坐姿一腿盘放，身体前倾感受臀深层拉长，各 20–30 秒。", "2567"),
        ],
    },
    "hamstrings": {
        "warmup": [item("腿摆动", "扶墙前后、左右摆腿各 15 次，激活大腿后侧。")],
        "cooldown": [
            item("腘绳肌拉伸", "仰卧或站姿直腿上抬，感受大腿后侧拉长，各 20–30 秒。", "1511"),
            item("跑者拉伸", "弓步前倾、前腿伸直勾脚尖，保持 20–30 秒后换边。", "1585"),
        ],
    },
    "quads": {
        "warmup": [item("膝绕环", "双脚并拢微屈，双手扶膝绕环 15 次。", "0257")],
        "cooldown": [
            item("侧卧股四头肌拉伸", "侧卧屈膝抓脚踝拉向臀部，骨盆不过度前倾，保持 20–30 秒。", "0613"),
            item("髋屈肌股四头肌拉伸", "半跪姿前移髋部，感受髋前侧与大腿前侧拉长，各 20–30 秒。", "1564"),
        ],
    },
    "adductors": {
        "warmup": [item("侧弓步", "左右交替侧压腿，各 10 次，激活大腿内侧。")],
        "cooldown": [item("侧卧内收肌拉伸", "侧卧伸直腿搭在前方支撑上，感受大腿内侧拉长，保持 20–30 秒。", "1712")],
    },
    "abductors": {
        "warmup": [item("髋外展摆腿", "扶墙侧向摆腿，各 15 次，激活臀中肌。")],
        "cooldown": [item("梨状肌臀肌拉伸", "仰卧翘二郎腿拉膝向对侧肩，保持 20–30 秒后换边。", "1710")],
    },
    "calves": {
        "warmup": [item("踝绕环", "顺逆各绕环 15 次，配合提踵 15 次。", "1368")],
        "cooldown": [
            item("墙面小腿拉伸", "弓步推墙，后腿伸直脚跟踩地，各保持 20–30 秒。", "1377"),
            item("坐姿小腿拉伸", "坐姿用毛巾套脚掌向身体拉，保持 20–30 秒。", "1390"),
        ],
    },
    "hip_flexors": {
        "warmup": [item("原地高抬腿", "30 秒，激活髋屈肌与心肺。")],
        "cooldown": [item("髋屈肌股四头肌拉伸", "半跪姿前移髋部，收紧臀部保护腰椎，各 20–30 秒。", "1564")],
    },
    "sternocleidomastoid": {
        "warmup": [item("颈部缓慢环绕", "顺逆各 8 次，幅度小、速度慢，无痛范围内进行。")],
        "cooldown": [item("颈侧拉伸", "头缓慢侧倾，同侧手轻加压，各保持 20–30 秒。", "1403")],
    },
}

out = {
    "general": GENERAL,
    "intensity": INTENSITY,
    "muscles": MUSCLES,
}
path = os.path.join(ROOT, "assets", "data", "warmups.json")
json.dump(out, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
n_gif = sum(1 for m in MUSCLES.values() for grp in m.values()
            for it in grp if it.get("gif"))
n_all = sum(1 for m in MUSCLES.values() for grp in m.values() for it in grp)
print(f"wrote {path}: {len(MUSCLES)} muscles, {n_all} entries, {n_gif} with gif")

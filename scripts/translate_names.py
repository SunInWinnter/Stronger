# -*- coding: utf-8 -*-
"""Exercise name -> Chinese translator (component parser).

The dataset's English names are formulaic:
    [equipment] [position] [direction] [laterality] [bodypart] [movement] [grip]

Rather than substituting tokens left-to-right (which produces garbage like
"辅助悬垂提膝throw 向下"), we parse the name into components and emit them in
the natural Chinese order:

    方式前缀 + 侧别 + 部位 + 动作
    e.g. "dumbbell one arm standing overhead press"
      -> 站姿 + 单臂 + 哑铃 + 过顶 + 推举
"""

import re

# ---------------------------------------------------------------- components
EQUIP = {
    "dumbbell": "哑铃", "dumbbells": "哑铃", "barbell": "杠铃",
    "kettlebell": "壶铃", "cable": "绳索", "band": "弹力带",
    "resistance band": "阻力带", "loop band": "弹力带",
    "smith machine": "史密斯机", "smith": "史密斯", "machine": "器械",
    "leverage machine": "固定器械", "stability ball": "健身球",
    "stability": "健身球", "bosu": "半球垫", "medicine ball": "药球",
    "medicine": "药球", "sled": "雪橇", "sledge": "雪橇",
    "rope": "绳索", "rope attachment": "绳索", "ez bar": "曲杆",
    "ez barbell": "曲杆", "ez": "曲杆",
    "t bar": "T杠", "t-bar": "T杠", "v bar": "V杠",
    "landmine": "地雷管", "bar": "杠铃杆",
    "bodyweight": "自重", "body weight": "自重", "body only": "徒手",
    "gripper": "握力器", "harness": "悬吊带", "sled push": "雪橇推",
    "bike": "自行车", "treadmill": "跑步机", "ergometer": "测功仪",
    "ski": "滑雪机", "roller": "滚轮", "wheel": "腹肌轮",
    "ab wheel": "腹肌轮", "stepbox": "踏箱", "box": "跳箱",
    "ball": "球", "chair": "椅上", "wall": "墙面",
    "towel": "毛巾", "pad": "垫", "bench": "训练凳",
    "sandbag": "沙袋", "rings": "吊环", "parallette": "双杠",
    "leverage": "固定式", "collar": "护杠",
}

POSITION = {
    "seated": "坐姿", "sitted": "坐姿", "standing": "站姿",
    "lying": "俯卧", "prone": "俯卧", "supine": "仰卧",
    "kneeling": "跪姿", "hanging": "悬垂", "hang": "悬垂",
    "suspended": "悬吊", "inverted": "倒立", "upright": "直立",
    "on floor": "地面", "on wall": "墙面", "on bench": "训练凳上",
    "on box": "跳箱上", "on ball": "球上", "on stability ball": "健身球上",
    "on exercise ball": "健身球上", "on chair": "椅上",
    "on toes": "踮脚", "on knees": "跪姿", "on elbows": "肘撑",
    "on all fours": "四足跪姿", "on one leg": "单腿",
    "quadruped": "四足跪姿", "reverse": "反向", "forward": "向前",
    "flat": "平板", "incline": "上斜", "decline": "下斜",
    "bent over": "俯身", "bent": "屈膝", "straight": "直",
    "raised": "抬起", "high": "高位", "low": "低位", "elevated": "抬高",
    "chest": "胸前", "back": "后", "front": "前", "side": "侧",
    "above": "上方", "overhead": "过顶", "behind head": "颈后",
    "behind the head": "颈后", "behind neck": "颈后",
    "supported": "支撑", "assisted": "辅助",
    "male": "男性", "female": "女性",
}

LATERAL = {
    "one arm": "单臂", "one hand": "单手", "one leg": "单腿",
    "one dumbbell": "单侧哑铃", "one": "单侧", "single": "单侧",
    "two arm": "双臂", "both arms": "双臂", "both legs": "双腿",
    "two": "双侧", "double": "双侧", "alternating": "交替",
    "alternate": "交替", "left": "左侧", "right": "右侧",
    "contralateral": "对侧", "unilateral": "单侧", "bilateral": "双侧",
    "full": "全程", "half": "半程",
}

BODYPART = {
    "biceps": "肱二头肌", "bicep": "肱二头肌",
    "triceps": "肱三头肌", "tricep": "肱三头肌",
    "chest": "胸", "pectoralis": "胸", "pec": "胸", "pectoral": "胸",
    "shoulder": "肩", "shoulders": "肩", "deltoid": "三角肌",
    "delt": "三角肌", "delts": "三角肌", "rear delt": "后束",
    "rear deltoid": "后束", "lat": "背阔肌", "lats": "背阔肌",
    "trap": "斜方肌", "traps": "斜方肌", "trapezius": "斜方肌",
    "rhomboid": "菱形肌", "rhomboids": "菱形肌",
    "abs": "腹肌", "ab": "腹肌", "abdominal": "腹", "oblique": "腹斜肌",
    "obliques": "腹斜肌", "core": "核心",
    "glute": "臀肌", "glutes": "臀肌", "gluteus": "臀肌",
    "hamstring": "腘绳肌", "hamstrings": "腘绳肌", "ham": "腘绳肌",
    "quad": "股四头肌", "quads": "股四头肌", "quadriceps": "股四头肌",
    "adductor": "内收肌", "adductors": "内收肌",
    "abductor": "外展肌", "abductors": "外展肌",
    "calf": "小腿", "calves": "小腿", "gastrocnemius": "腓肠肌",
    "soleus": "比目鱼肌", "serratus": "前锯肌",
    "forearm": "前臂", "forearms": "前臂", "wrist": "腕",
    "rotator cuff": "肩袖", "scapular": "肩胛", "scapula": "肩胛",
    "hip": "髋", "hip flexor": "髋屈肌", "erector spinae": "竖脊肌",
    "erector": "竖脊肌", "spinae": "竖脊肌", "spine": "脊柱",
    "neck": "颈", "sternocleidomastoid": "胸锁乳突肌",
    "piriformis": "梨状肌", "tibialis": "胫骨前肌",
    "peroneal": "腓骨肌", "peroneals": "腓骨肌",
    "pectine": "耻骨肌", "rectus femoris": "股直肌",
    "biceps femoris": "股二头肌", "semitendinosus": "半腱肌",
    "semimembranosus": "半膜肌", "vast externus": "股外侧肌",
    "gluteus medius": "臀中肌", "gluteus minimus": "臀小肌",
    "levator scapulae": "肩胛提肌", "serratus anterior": "前锯肌",
    "rhomboid major": "大菱形肌", "rhomboid minor": "小菱形肌",
    "infraspinatus": "冈下肌", "teres major": "大圆肌",
    "teres minor": "小圆肌", "subscapularis": "肩胛下肌",
    "supraspinatus": "冈上肌", "transversus": "腹横肌",
    "diaphragm": "膈肌", "ankle": "脚踝", "feet": "脚",
    "grip": "握力", "finger": "手指", "fingers": "手指",
    "shoulder blade": "肩胛",
}

MOVEMENT = {
    "bench press": "卧推", "chest press": "推胸", "shoulder press": "肩上推举",
    "overhead press": "过顶推举", "military press": "军式推举",
    "push press": "借力推举", "push up": "俯卧撑", "pushup": "俯卧撑",
    "pushdown": "下压", "press": "推举",
    "curl": "弯举", "hammer curl": "锤式弯举", "preacher curl": "牧师凳弯举",
    "concentration curl": "集中弯举", "zottman curl": "佐特曼弯举",
    "wrist curl": "腕弯举", "leg curl": "腿弯举",
    "lying leg curl": "俯卧腿弯举", "seated leg curl": "坐姿腿弯举",
    "row": "划船", "upright row": "直立划船", "bent over row": "俯身划船",
    "pendlay row": "潘德雷划船", "t bar row": "T杠划船",
    "rear delt row": "后束划船", "seated row": "坐姿划船",
    "one arm row": "单臂划船", "renegade row": "悍马划船",
    "reverse row": "反向划船", "face pull": "面拉",
    "raise": "抬举", "lateral raise": "侧平举", "front raise": "前平举",
    "rear delt raise": "后束抬举", "calf raise": "提踵",
    "hip raise": "髋抬起", "knee raise": "提膝", "leg raise": "抬腿",
    "arm raise": "抬臂", "shrug": "耸肩",
    "extension": "伸展", "triceps extension": "肱三头肌伸展",
    "leg extension": "腿屈伸", "back extension": "背屈伸",
    "hip extension": "伸髋", "hyperextension": "挺身", "neck extension": "颈伸展",
    "one arm press": "单臂推举", "one arm pushdown": "单臂下压",
    "fly": "飞鸟", "reverse fly": "反向飞鸟", "chest fly": "扩胸",
    "squat": "深蹲", "front squat": "前蹲", "back squat": "后蹲",
    "split squat": "分腿蹲", "pistol squat": "手枪蹲", "hack squat": "哈克深蹲",
    "goblet squat": "高脚杯深蹲", "sumo squat": "相扑深蹲",
    "lunge": "弓步", "reverse lunge": "后撤弓步", "walking lunge": "行走弓步",
    "side lunge": "侧弓步", "split": "分腿",
    "deadlift": "硬拉", "romanian deadlift": "罗马尼亚硬拉",
    "sumo deadlift": "相扑硬拉", "stiff leg deadlift": "直腿硬拉",
    "jefferson deadlift": "杰斐逊硬拉", "conventional deadlift": "传统硬拉",
    "trap bar deadlift": "六角杠硬拉", "single leg deadlift": "单腿硬拉",
    "good morning": "早安式", "clean": "翻", "clean and press": "翻推举",
    "clean and jerk": "翻挺举", "power clean": "爆发翻",
    "snatch": "抓举", "power snatch": "爆发抓举",
    "jerk": "挺举", "thruster": "推举深蹲", "swing": "摆荡",
    "kettlebell swing": "壶铃摆荡", "dumbbell swing": "哑铃摆荡",
    "bridge": "桥式", "glute bridge": "臀桥", "hip thrust": "臀推",
    "plank": "平板支撑", "side plank": "侧平板支撑",
    "ab wheel rollout": "腹肌轮滚动", "rollout": "腹肌轮滚动",
    "crunch": "卷腹", "reverse crunch": "反向卷腹", "oblique crunch": "腹斜肌卷腹",
    "bicycle crunch": "自行车卷腹", "sit up": "仰卧起坐",
    "russian twist": "俄罗斯转体", "woodchop": "伐木式转体",
    "wood chop": "伐木式转体", "pallof press": "帕洛夫抗旋转推",
    "pallof": "帕洛夫抗旋转", "mountain climber": "登山跑",
    "burpee": "波比跳", "jumping jack": "开合跳",
    "tuck": "团身", "pike": "折刀式",
    "hollow body hold": "空心支撑", "hollow": "空心支撑",
    "planche": "支撑平面", "handstand": "倒立",
    "dip": "臂屈伸", "dips": "臂屈伸", "triceps dip": "三头肌臂屈伸",
    "chest dip": "双杠臂屈伸", "pull up": "引体向上",
    "pullup": "引体向上", "chin up": "引体向上", "chinup": "引体向上",
    "lat pulldown": "高位下拉", "pulldown": "高位下拉",
    "pull down": "高位下拉", "pullover": "下拉展体",
    "straight arm pulldown": "直臂下拉",
    "leg press": "腿举", "sled push": "雪橇推", "sled pull": "雪橇拉",
    "step up": "登台阶", "box jump": "跳箱", "depth jump": "深度跳",
    "broad jump": "跨跳", "vertical jump": "垂直跳",
    "tuck jump": "团身跳", "skater": "滑冰跳", "skater hop": "滑冰跳",
    "jumping lunge": "跳跃弓步", "lateral bound": "侧向跨跳",
    "stretch": "拉伸", "cat cow": "猫牛式", "cat camel": "猫驼式",
    "child pose": "婴儿式", "pigeon": "鸽子式",
    "downward dog": "下犬式", "upward dog": "上犬式",
    "thread the needle": "穿针式", "knee to chest": "抱膝",
    "figure four": "4字拉伸", "worlds greatest": "世界最伟大拉伸",
    "rotation": "旋转", "internal rotation": "内旋", "external rotation": "外旋",
    "pronation": "旋前", "supination": "旋后", "flexion": "屈曲",
    "abduction": "外展", "adduction": "内收", "circles": "绕环",
    "kickback": "后踢", "flyes": "飞鸟", "scapular": "肩胛上提",
    "reverse grip": "反握", "wide grip": "宽握", "close grip": "窄握",
    "neutral grip": "对握", "mixed grip": "正反握", "underhand": "反握",
    "overhand": "正握", "pronated": "旋前", "supinated": "旋后",
    "sling": "摆荡", "kickbacks": "后踢",
    "twist": "转体", "crunch": "卷腹", "dip": "臂屈伸", "pull": "拉",
    "push": "推", "bridge": "桥式", "thrust": "推起", "swing": "摆荡",
    "jump": "跳", "hop": "跳", "walk": "行走", "carry": "行走",
    "hold": "保持", "climb": "攀爬", "reach": "伸展", "touch": "触碰",
    "shrug": "耸肩", "tap": "触碰", "step": "登台阶",
    "scorpion": "蝎子式", "frog": "蛙式", "donkey": "驴踢",
    "butterfly": "蝴蝶式", "superman": "超人式", "swimmer": "游泳式",
    "windmill": "风车式", "cossack": "哥萨克", "hinge": "髋铰链",
    "curls": "弯举", "dips": "臂屈伸", "run": "跑", "sprint": "冲刺",
    "cycling": "骑行", "rower": "划船机", "elliptical": "椭圆机",
    "skip": "跳绳", "jump rope": "跳绳", "high knee": "高抬腿",
    "balance": "平衡", "suitcase": "手提箱", "landmine": "地雷管",
    "goblet": "高脚杯", "zercher": "泽奇", "jefferson": "杰斐逊",
    "arnold": "阿诺德", "cuban": "古巴", "thibaudeau": "蒂博多",
    "scott": "斯科特", "tate": "泰特", "waiter": "服务生式",
    "maltese": "马耳他式", "hug": "环抱",
    "guillotine": "断头台式", "peacher": "牧师凳",
    "pendlay": "潘德雷", "bradford": "布拉德福德",
    # --- remaining named moves / one-off vocabulary ---
    "bottoms up": "臀顶支撑", "butt ups": "臀推",
    "cocoons": "绕环收腿", "flutter kicks": "仰卧交替踢腿",
    "gironda sternum chin": "吉隆达胸骨引体",
    "gorilla chin": "大猩猩引体", "kipping muscle up": "摆动式肌肉上举",
    "muscle up": "肌肉上举", "otis up": "奥蒂斯上举",
    "pelvic tilt": "骨盆倾斜", "spell caster": "咒语施法者",
    "l sit": "L支撑", "l pull up": "L形引体", "v sit": "V支撑",
    "bottoms up": "臀顶支撑", "flag": "旗式", "jm bench press": "JM卧推",
    "j m bench press": "JM卧推", "backward jump": "向后跳",
    "side to side chin": "左右交替引体", "wrist roller": "腕力滚轮",
    "rollerer": "腕力滚轮", "v sit on floor": "地面V支撑",
    "l sit on floor": "地面L支撑", "l pull up": "L形引体",
    "biceps curl v sit": "V字支撑弯举", "v sit": "V支撑",
    "side to side chin": "左右交替引体",
}

EXTRA = {
    "and": "与", "with": "", "the": "", "of": "", "in": "", "on": "",
    "to": "", "at": "", "a": "", "for": "", "or": "或", "from": "由",
    "against": "抵", "into": "进入", "over": "越过", "under": "下方",
    "between": "之间", "above": "上方", "below": "下方", "across": "横跨",
    "around": "环绕", "through": "穿过", "out": "向外", "off": "离开",
    "up": "", "down": "", "toward": "朝向", "per": "",
    "man": "人式", "s": "", "x": "",
    "1": "1", "2": "2", "3": "3", "4": "4", "5": "5",
    "6": "6", "7": "7", "8": "8", "9": "9", "10": "10",
    "45": "45", "180": "180",
    "hand": "手", "hands": "手", "foot": "脚", "feet": "脚",
    "knee": "膝", "knees": "膝", "elbow": "肘", "elbows": "肘",
    "hip": "髋", "hips": "髋", "head": "头", "toe": "脚尖",
    "toes": "脚尖", "heel": "脚跟", "waist": "腰腹",
    "triceps": "肱三头肌", "tricep": "肱三头肌",
    "biceps": "肱二头肌", "bicep": "肱二头肌",
    "abs": "腹肌", "ab": "腹肌", "core": "核心",
    "calf": "小腿", "calves": "小腿", "thigh": "大腿",
    "trap": "斜方肌", "traps": "斜方肌", "lat": "背阔肌",
    "lats": "背阔肌", "delts": "三角肌", "delt": "三角肌",
    "glute": "臀肌", "glutes": "臀肌", "hamstring": "腘绳肌",
    "quad": "股四头肌", "quads": "股四头肌", "forearm": "前臂",
    "forearms": "前臂", "wrist": "腕", "serratus": "前锯肌",
    "adductor": "内收肌", "abductor": "外展肌",
    "grip": "握", "shrug": "耸肩", "scapula": "肩胛",
    "scapular": "肩胛", "spine": "脊柱", "ankle": "脚踝",
    "flexor": "屈肌", "extensor": "伸肌", "depressor": "减压",
    "retractor": "后收", "elevator": "上提",
    "pulldown": "高位下拉", "press": "推举", "raise": "抬举",
    "extension": "伸展", "stretch": "拉伸", "curl": "弯举",
    "row": "划船", "kickback": "后踢", "fly": "飞鸟",
    "squat": "深蹲", "lunge": "弓步", "bridge": "桥式",
    "thrust": "推起", "twist": "转体", "crunch": "卷腹",
    "dip": "臂屈伸", "pull": "拉", "push": "推", "climb": "攀爬",
    "rotation": "旋转", "cross": "交叉", "hold": "保持",
    "hammer": "锤式", "reverse": "反向", "revers": "反向",
    "incline": "上斜", "decline": "下斜", "flat": "平板",
    "seated": "坐姿", "standing": "站姿", "lying": "俯卧",
    "prone": "俯卧", "supine": "仰卧", "kneeling": "跪姿",
    "hanging": "悬垂", "bent": "屈膝", "straight": "直",
    "wide": "宽", "close": "窄", "narrow": "窄", "parallel": "平行",
    "overhead": "过顶", "behind": "颈后", "underhand": "反握",
    "overhand": "正握", "neutral": "对握", "mixed": "混合",
    "alternating": "交替", "alternate": "交替", "assisted": "辅助",
    "weighted": "负重", "single": "单侧", "double": "双侧",
    "full": "全程", "half": "半程", "male": "男性", "female": "女性",
    "side": "侧", "front": "前", "rear": "后束", "high": "高位",
    "low": "低位", "upper": "上部", "lower": "下部", "inner": "内侧",
    "outer": "外侧", "middle": "中段",
    "isometric": "等长", "dynamic": "动态", "plyo": "增强式",
    "plyometric": "增强式", "negative": "离心", "modified": "改良",
    "advanced": "进阶", "intermediate": "中级", "basic": "基础",
    "beginner": "初级", "quick": "快速", "slow": "慢速",
    "explosive": "爆发", "supported": "支撑", "suspended": "悬吊",
    "elevated": "抬高", "position": "姿势", "variation": "变式",
    "style": "方式", "sequence": "序列", "angle": "角度",
    "diagonal": "对角", "horizontal": "水平", "vertical": "垂直",
    "grips": "握", "technique": "技术", "reps": "次",
    "degrees": "度", "degree": "度", "inch": "英寸",
    "air": "空中", "bike": "自行车", "box": "跳箱", "step": "台阶",
    "stairs": "楼梯", "staircase": "楼梯", "wall": "墙面",
    "floor": "地面", "bench": "训练凳", "chair": "椅",
    "sled": "雪橇", "sledge": "雪橇", "ropes": "绳索", "rope": "绳索",
    "band": "弹力带", "machine": "器械", "lever": "杠杆式",
    "cable": "绳索", "barbell": "杠铃", "dumbbell": "哑铃",
    "kettlebell": "壶铃", "smith": "史密斯", "stability": "稳定",
    "ball": "球", "medicine": "药球", "bodyweight": "自重",
    "body": "身体", "weight": "自重", "bosu": "半球垫",
    "roller": "滚轮", "wheel": "腹肌轮", "gripper": "握力器",
    "towel": "毛巾", "landmine": "地雷管", "harness": "悬吊带",
    "rings": "吊环", "tire": "轮胎", "stepbox": "踏箱",
    "sandbag": "沙袋", "jump": "跳", "hop": "跳", "bound": "跨跳",
    "skip": "跳绳", "jumprope": "跳绳", "clap": "击掌",
    "clapping": "击掌", "star": "星形", "square": "方形",
    "battalion": "军队式", "sprint": "冲刺", "sprints": "冲刺",
    "interval": "间歇", "rower": "划船机", "elliptical": "椭圆机",
    "cycling": "骑行", "run": "跑", "running": "跑", "walk": "行走",
    "walking": "行走", "cardio": "有氧", "cardiovascular": "心肺",
    "cat": "猫式", "cow": "牛式", "camel": "驼式", "bird": "鸟式",
    "dog": "犬式", "child": "婴儿式", "pose": "式", "yoga": "瑜伽",
    "fish": "鱼式", "lotus": "莲花式", "dancer": "舞者式",
    "angel": "天使式", "spider": "蜘蛛式", "man": "人式",
    "worlds": "世界", "greatest": "最伟大", "reason": "",
    "superman": "超人式", "swimmer": "游泳式", "swan": "天鹅式",
    "bear": "熊式", "seal": "海豹式", "octopus": "章鱼式",
    "inchworm": "毛毛虫", "king": "王者式", "queen": "女王式",
    "princess": "公主式", "sphinx": "斯芬克斯式", "cobra": "眼镜蛇式",
    "table": "桌面式", "v": "V", "w": "W", "t": "T", "l": "L",
    "y": "Y", "u": "U", "p": "P", "c": "C", "k": "K", "s": "S",
    "m": "M", "n": "N", "o": "O", "f": "F", "b": "B", "h": "H",
    "d": "D", "g": "G", "jm": "JM", "sz": "SZ", "ghd": "GHD",
    "rdl": "罗马尼亚硬拉", "rdls": "罗马尼亚硬拉", "power": "爆发",
    "tuck": "团身", "hollow": "空心支撑", "spread": "分开",
    "apart": "分开", "closer": "窄距", "depth": "深度",
    "figure": "4字", "eg": "", "arm": "臂", "arms": "双臂",
    "leg": "腿", "legs": "双腿", "core": "核心", "hip": "髋",
    "shoulder": "肩", "chest": "胸", "back": "背",
}

NAMED = {
    "worlds greatest stretch": "世界最伟大拉伸",
    "dead bug": "死虫式",
    "good morning": "早安式",
    "jefferson curl": "杰斐逊弯举",
    "jefferson deadlift": "杰斐逊硬拉",
    "zercher squat": "泽奇深蹲",
    "zercher deadlift": "泽奇硬拉",
    "arnold press": "阿诺德推举",
    "arnold row": "阿诺德划船",
    "cuban rotation": "古巴转体",
    "tate press": "泰特推举",
    "pendlay row": "潘德雷划船",
    "thibaudeau rotation": "蒂博多转体",
    "janda tap": "扬达触碰",
    "guillotine bench press": "断头台式卧推",
    "arm blaster": "臂力增强器",
    "worlds greatest": "世界最伟大拉伸",
    "side to side chin": "左右交替引体",
    "side to side toe touch": "左右交替触脚尖",
}

ORDER = ["pos", "lat", "equip", "part", "move"]


def _norm(name):
    n = name.lower().strip()
    n = n.replace("45°", "45度").replace("°", "度")
    n = n.replace("'", " ").replace("’", " ")
    n = re.sub(r"[^a-z0-9\u4e00-\u9fff ]+", " ", n)
    return re.sub(r"\s+", " ", n).strip()


# grip / bar shapes that appear glued to other words
SHAPE = {
    "v bar": "V杠", "t bar": "T杠", "w bar": "W杠", "y bar": "Y杠",
    "v grip": "V握", "w grip": "W握", "t grip": "T握",
    "v raise": "V字抬举", "y raise": "Y字抬举", "t raise": "T字抬举",
    "w press": "W推举", "v press": "V推举", "y press": "Y推举",
    "v up": "V字上举", "y up": "Y字上举", "v sit up": "V字仰卧起坐",
    "v up crunch": "V字卷腹",
}

# variant markers like "v. 2" -> keep as a suffix
VARIANT_RE = re.compile(r"(?:^|\s)v\.?\s*(\d)\b")

# ---------------------------------------------------------------- overrides
# Full-name overrides for exercises the token compositor mangles (dropped
# words, stray numbers, wrong word order). Keyed by exercise id — exact and
# immune to name encoding quirks (e.g. the source's "45в°" mojibake).
# Checked before any token assembly.
OVERRIDES_BY_ID = {
    "0001": "3/4 仰卧起坐",
    "0002": "45° 侧屈",
    "0020": "平衡板站立",
    "0438": "哑铃W推举",
    "0443": "肘碰膝卷腹",
    "0469": "腹股沟卷腹",
    "0489": "俯卧背屈伸",
    "0497": "反向划船变式2",
    "0500": "仰卧雨刷式",
    "0532": "壶铃8字绕环",
    "0555": "坐姿伸腿收膝",
    "0562": "地雷管180度转体",
    "0609": "站姿绳索后拉",
    "0624": "靠墙行进坐",
    "0628": "弹力带怪兽走",
    "0658": "靠墙俯卧撑变式2",
    "0738": "45°雪橇小腿推举",
    "0739": "45°雪橇腿举",
    "0077": "杠铃后弓步变式2",
    "0079": "杠铃反握腕弯举变式2",
    "0084": "跪姿杠铃腹肌轮推出",
    "0096": "杠铃体侧屈变式2",
    "0097": "杠铃侧分腿蹲变式2",
    "0100": "杠铃滑雪式摆提",
    "0119": "杠铃直立划船变式2",
    "0121": "杠铃直立划船变式3",
    "0125": "杠铃腕弯举变式2",
    "0128": "战绳",
    "0137": "凳上臂屈伸",
    "0174": "绳索柔道翻",
    "0186": "仰卧绳索肱三头肌伸展变式2",
    "0199": "绳索直臂下压变式2",
    "0287": "阿诺德哑铃推举变式2",
    "0309": "哑铃前平举变式2",
    "0342": "仰卧单臂哑铃推举变式2",
    "0870": "仰卧屈膝收腹",
    "0869": "杠杆肩推举变式2",
    "0975": "弹力带窄距俯卧撑",
    "1303": "三点支撑药球胸前推",
    "1366": "上犬式",
    "1369": "弹力带双腿提踵（弹力带压于腿下）变式2",
    "1439": "杠杆无握把耸肩变式2",
    "1463": "45°雪橇腿举（侧面视角）",
    "1464": "45°雪橇腿举（背面视角）",
    "1471": "毛毛虫爬",
    "1479": "杠杆上斜推胸变式2",
    "1489": "西西深蹲",
    "1495": "腹斜肌卷腹变式2",
    "1512": "四足位深蹲拉伸",
    "1585": "跑者拉伸",
    "1614": "杠杆牧师凳弯举变式2",
    "1657": "哑铃交叉锤式弯举变式2",
    "1751": "架上杠铃卧推",
    "2133": "农夫行走",
    "2136": "哑铃古巴推举变式2",
    "2271": "拳击左勾拳",
    "2286": "杠杆髋伸展变式2",
    "2318": "杠杆肩推举变式3",
    "2321": "站姿哑铃内侧弯举变式2",
    "2368": "分腿蹲",
    "2371": "负重俄罗斯转体变式2",
    "2459": "翻轮胎",
    "2802": "转体抬腿",
    "2810": "杠铃分腿蹲变式2",
    "3016": "卷腹起身",
    "3119": "蹲坐深蹲",
    "3132": "扶助蹲坐深蹲",
    "3194": "僵尸深蹲",
    "3291": "斯塔尔德推举",
    "3292": "站姿体前屈",
    "3303": "旗帜式举腿",
    "3304": "悬挂穿针",
    "3433": "游泳打腿变式2",
    "3552": "快速碎步变式2",
    "3669": "站姿箭手拉",
    "3698": "毛毛虫爬变式2",
    "3760": "杠杆坐姿卷腹变式2",
    "3769": "屈膝礼深蹲",
    "0858": "冲刺跑",
    "0587": "杠杆军事推举",
}


def translate(name, ex_id=None):
    if ex_id and ex_id in OVERRIDES_BY_ID:
        return OVERRIDES_BY_ID[ex_id]
    n = _norm(name)
    if not n:
        return name

    variant = ""
    m = VARIANT_RE.search(n)
    if m:
        variant = f"变式{m.group(1)}"
        n = (n[:m.start()] + " " + n[m.end():]).strip()

    for k in sorted(SHAPE, key=len, reverse=True):
        pat = re.compile(r"(?<![a-z0-9])" + re.escape(k) + r"(?![a-z0-9])")
        n = pat.sub(SHAPE[k] + " ", n)

    for k in sorted(NAMED, key=len, reverse=True):
        if k in n:
            return NAMED[k] + variant

    used = [False] * len(n)
    found = {k: [] for k in ORDER}

    def take(table, bucket, limit=2):
        for _ in range(limit):
            best = None
            for k in table:
                if not k or len(k) < 2:
                    continue
                pat = re.compile(r"(?<![a-z0-9])" + re.escape(k) + r"(?![a-z0-9])")
                for m in pat.finditer(n):
                    if any(used[m.start():m.end()]):
                        continue
                    if best is None or len(k) > len(best[0]):
                        best = (k, m.start(), m.end())
                    break
            if not best:
                return
            k, s, e = best
            for i in range(s, e):
                used[i] = True
            found[bucket].append(k)

    take(EQUIP, "equip")
    take(LATERAL, "lat")
    take(POSITION, "pos")
    take(BODYPART, "part")
    take(MOVEMENT, "move")

    tables = {"pos": POSITION, "lat": LATERAL, "equip": EQUIP,
              "part": BODYPART, "move": MOVEMENT}
    out = []
    for bucket in ORDER:
        for k in found[bucket]:
            v = tables[bucket].get(k, "")
            if v:
                out.append(v)

    leftover = []
    for m in re.finditer(r"[a-z0-9]+", n):
        if any(used[m.start():m.end()]):
            continue
        w = m.group(0)
        leftover.append(EXTRA.get(w, w if w.isdigit() else ""))
    rest = "".join(x for x in leftover if x)
    if rest:
        out.append(rest)

    s = "".join(out)
    s = re.sub(r"\s+", "", s)
    s = re.sub(r"^(与|和)+", "", s)
    s = re.sub(r"(与|和)+$", "", s)
    # 修掉相邻重复（"绳索绳索"、"腿腿"、"侧侧"、"弹力带弹力带"）
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r"(.)\1", r"\1", s)
        s = re.sub(r"(.{2})\1", r"\1", s)
    # 修正常见搭配
    s = s.replace("胸前前", "胸前").replace("颈后后", "颈后")
    s = s.replace("杠铃前蹲", "杠铃前蹲")
    s = s.replace("直上斜", "上斜直")
    s = s.replace("杠铃深蹲", "杠铃深蹲")
    s = s.replace("侧侧", "左右交替")
    s = s.replace("侧触碰", "左右交替触碰")
    s = s.replace("侧触碰脚尖", "左右交替触碰脚尖")
    s = s.replace("大猩猩引体", "大猩猩引体")
    s = s.replace("毛毛虫变式", "毛毛虫式变式")
    # "lever ..."（器械）系列：'杠杆式'被拼到词尾，统一提到词首
    #   "坐姿划船杠杆式" -> "杠杆坐姿划船"；不影响 front/back lever 等体操动作
    if re.match(r"lever[\s\-]", name.lower()) and "杠杆式" in s:
        s = "杠杆" + s.replace("杠杆式", "")
    return (s + variant) or name


if __name__ == "__main__":
    import json
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    d = json.load(open("tmp/exercises_enriched.json", encoding="utf-8"))
    sample = sys.argv[1:] or None
    for r in d:
        if sample and not any(s.lower() in r["name"].lower() for s in sample):
            continue
        print(f"{r['name']:<52} -> {translate(r['name'])}")

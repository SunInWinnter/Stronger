/* Stronger · 肌肉动作库 —— 应用逻辑
 * 全部数据来自本地 assets/data/*.json，图形来自 assets/figures/，
 * GIF 来自 assets/gifs/，完全离线可用。
 *
 * 持久化统一走 assets/js/store.js：
 *   安卓 App 私有目录 / 本地服务写项目文件 / 浏览器 localStorage，
 *   三选一，全部在本机，没有任何上传。
 */
(function () {
  'use strict';

  var DATA = { muscles: null, exercises: null, warmups: null, licenses: null };

  var APP_VERSION = '0.2.10';

  var state = {
    selected: new Set(),
    view: 'ant',                 // ant | post | xray
    filters: { level: '', type: '', q: '', part: '' },
    eqCat: '',                   // 器械筛选（单选）
    results: [],
    shown: 0,                    // 动作列表当前已渲染条数（无限滚动）
    mTab: 'muscle',              // 手机端：muscle | actions
    collapsed: {},               // 周计划：哪些天被折叠了 { 周一: true }
    plan: null,                  // 当前查看这一周的计划 { pool, days, rest }
    plans: {},                   // 按周保存：{ '周一ISO': {pool, days, rest} }
    planWeekKey: '',             // state.plan 属于哪一周（周一 ISO）
    logs: {},                    // { 'YYYY-MM-DD': { day, items: [{id,name,sets,weight,target}] } }
    weekOffset: 0,               // 0 = 本周，-1 = 上一周
    histY: 0, histM: 0,          // 日历当前年月
    histDate: ''                 // 历史页选中的日期
  };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }

  /* 手机 / 桌面只按屏幕宽度区分，不看机型 */
  function isPhone() {
    return window.matchMedia ? window.matchMedia('(max-width: 700px)').matches : false;
  }

  /* 每页动作数：手机上少一些，避免滚很久 */
  function pageSize() { return isPhone() ? 20 : 40; }

  var muscleIndex = {};

  function muscleZh(key) {
    return muscleIndex[key] ? muscleIndex[key].zh : key;
  }

  /* ==================================================== 通用：轻提示 */
  var toastTimer = null;
  function toast(msg, kind) {
    var host = $('#toastHost');
    if (!host) return;
    // 同时只显示一条，避免多条叠在一起看不清
    while (host.firstChild) host.removeChild(host.firstChild);
    var t = el('div', 'toast' + (kind ? ' ' + kind : ''), msg);
    host.appendChild(t);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      Array.prototype.slice.call(host.children).forEach(function (c) {
        c.classList.add('out');
        setTimeout(function () { if (c.parentNode) c.parentNode.removeChild(c); }, 260);
      });
    }, 2200);
  }

  /* ==================================================== 日期工具 */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseDate(s) {
    var p = String(s || '').split('-');
    if (p.length !== 3) return null;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? null : d;
  }

  function addDays(d, n) {
    var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + n);
    return x;
  }

  function todayDate() {
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }

  var WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  var WEEK_SHORT = ['一', '二', '三', '四', '五', '六', '日'];

  function weekdayIndex(d) { return (d.getDay() + 6) % 7; }        // 周一 = 0
  function dayNameOf(d) { return WEEK[weekdayIndex(d)]; }

  /* 当前所选周的 7 天（周一 ~ 周日） */
  function weekDates() {
    var base = todayDate();
    var monday = addDays(base, -weekdayIndex(base) + state.weekOffset * 7);
    return WEEK.map(function (day, i) {
      var d = addDays(monday, i);
      return { day: day, date: d, iso: fmtDate(d) };
    });
  }

  /* 某一周（相对当前周的偏移）的周一号，作为这一周计划的键 */
  function weekKeyOfOffset(offset) {
    var base = todayDate();
    return fmtDate(addDays(base, -weekdayIndex(base) + offset * 7));
  }
  function weekKey() { return weekKeyOfOffset(state.weekOffset); }

  /* 计划里到底有没有东西（池子 + 七天动作 + 休息标记） */
  function planHasContent(p) {
    if (!p || !p.days) return false;
    if ((p.pool || []).length) return true;
    for (var i = 0; i < WEEK.length; i++) {
      var d = WEEK[i];
      if ((p.days[d] || []).length) return true;
      if (p.rest && p.rest[d]) return true;
    }
    return false;
  }

  function weekLabelText(days) {
    var a = days[0].date, b = days[6].date;
    var tail = state.weekOffset === 0 ? '（本周）'
      : state.weekOffset === -1 ? '（上周）'
        : state.weekOffset === 1 ? '（下周）' : '';
    // 注意括号：不加括号会变成字符串拼接，出现 "11/30 – 111/6" 这种错值
    return (a.getMonth() + 1) + '/' + a.getDate() + ' – ' +
      (b.getMonth() + 1) + '/' + b.getDate() + tail;
  }

  /* ==================================================== 器械筛选（单选） */
  var EQ_CATS = {
    '自重': ['自重', '负重'],
    '哑铃': ['哑铃', '壶铃'],
    '杠铃': ['杠铃', '曲杆杠铃', '奥林匹克杠铃', '六角杠铃'],
    '固定器械': ['固定器械', '杠杆器械', '史密斯机', '雪橇机', 'SkiErg 划雪机',
                 '上肢功率车', '助力器械', '绳索器械', '绳索'],
    '其他': ['弹力带', '药球', '健身球', '半圆平衡球', '腹肌轮', '锤铃', '轮胎', '其他器械']
  };

  function eqMatch(ex) {
    if (!state.eqCat) return true;
    return EQ_CATS[state.eqCat].indexOf(ex.equipmentZh || ex.equipment) >= 0;
  }

  var LEVEL_OPTS = [['全部', ''], ['初级', 'beginner'], ['中级', 'intermediate'], ['高级', 'expert']];
  var TYPE_OPTS = [['全部', ''], ['复合动作', 'compound'], ['孤立动作', 'isolation']];

  /* 按「部位」筛选（对应动作库的 bodyPart 原始值）。
   * 给不想先选肌肉的新手用：胸 / 肩 / 腿 / 背 / 手臂 / 核心 直接看动作。 */
  var PART_MAP = {
    chest: ['chest'],
    shoulders: ['shoulders'],
    legs: ['upper legs', 'lower legs'],
    back: ['back'],
    arms: ['upper arms', 'lower arms'],
    core: ['waist'],
    cardio: ['cardio']
  };
  var PART_OPTS = [
    ['全部', ''], ['胸', 'chest'], ['肩', 'shoulders'], ['腿', 'legs'],
    ['背', 'back'], ['手臂', 'arms'], ['核心', 'core'], ['有氧', 'cardio']
  ];
  var PART_ZH = {
    chest: '胸', shoulders: '肩', 'upper legs': '腿', 'lower legs': '小腿',
    back: '背', 'upper arms': '手臂', 'lower arms': '前臂', waist: '核心', neck: '颈', cardio: '有氧'
  };

  function chipGroup(box, opts, current, onPick) {
    box.innerHTML = '';
    opts.forEach(function (o) {
      var b = el('button', 'eq-chip' + (current === o[1] ? ' on' : ''), o[0]);
      b.type = 'button';
      b.addEventListener('click', function () { onPick(o[1]); });
      box.appendChild(b);
    });
  }

  // 难度 / 类型 / 器械 统一为单选按钮样式（与器械一致：再点已选项回到“全部”）
  function renderFilterChips() {
    chipGroup($('#fPartChips'), PART_OPTS, state.filters.part, function (v) {
      state.filters.part = (state.filters.part === v && v !== '') ? '' : v;
      state.shown = 0; renderFilterChips(); refresh();
    });
    chipGroup($('#fLevelChips'), LEVEL_OPTS, state.filters.level, function (v) {
      state.filters.level = (state.filters.level === v && v !== '') ? '' : v;
      state.shown = 0; renderFilterChips(); refresh();
    });
    chipGroup($('#fTypeChips'), TYPE_OPTS, state.filters.type, function (v) {
      state.filters.type = (state.filters.type === v && v !== '') ? '' : v;
      state.shown = 0; renderFilterChips(); refresh();
    });
    var bar = $('#eqChips');
    bar.innerHTML = '';
    Object.keys(EQ_CATS).forEach(function (cat) {
      var b = el('button', 'eq-chip' + (state.eqCat === cat ? ' on' : ''), cat);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.eqCat = (state.eqCat === cat) ? '' : cat;   // 单选，再点取消
        state.shown = 0;
        renderFilterChips();
        refresh();
      });
      bar.appendChild(b);
    });
  }

  /* ==================================================== 3D 旋转人体图 */
  var FIG_URL = {
    ant: 'assets/figures/figure-ant.svg',
    post: 'assets/figures/figure-post.svg',
    side: 'assets/figures/figure-side.svg'
  };
  var figCache = {};

  function fetchFig(view) {
    if (figCache[view]) return Promise.resolve(figCache[view]);
    return fetch(FIG_URL[view], { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error(FIG_URL[view]); return r.text(); })
      .then(function (svg) { figCache[view] = svg; return svg; });
  }

  // 3D 转体：整组面片绕 Y 轴真实旋转，中间填充多层剪影切片形成体积感
  var rot = { y: 0, down: false, moved: false, startX: 0, startRot: 0 };

  function applyRot() {
    var inner = $('#figHost .fig3d-inner');
    if (!inner) return;
    var ang = ((rot.y % 360) + 360) % 360;
    inner.style.transform = 'rotateY(' + ang.toFixed(1) + 'deg)';

    // 背面朝向区间 (>90° 且 <270°) 显示背面图
    var showBack = ang > 90 && ang < 270;
    var f = $('.fig3d-plane.front');
    var b = $('.fig3d-plane.back');
    if (f) f.classList.toggle('face-hidden', showBack);
    if (b) b.classList.toggle('face-hidden', !showBack);
    positionLabels();
  }

  // 旋转结束：吸附到最近的正面/背面（0 / 180 / 360）
  function snapRotation() {
    rot.y = Math.round(rot.y / 180) * 180;
    applyRot();
  }

  function flip180() {
    var inner = $('#figHost .fig3d-inner');
    if (!inner) return;
    inner.classList.remove('dragging');
    rot.y += 180;
    applyRot();
  }

  var use3D = false;

  function setPrismWidth() {
    var inner = $('#figHost .fig3d-inner');
    if (!inner) return;
    var front = $('#figHost .fig3d-plane.front');
    var side = $('#figHost .fig3d-plane.right');
    if (!front) return;
    // 用 offsetWidth：getBoundingClientRect 会被 3D 旋转影响
    var w = front.offsetWidth || front.getBoundingClientRect().width;
    var d = side ? (side.offsetWidth || w * 0.2) : w * 0.2;
    inner.style.setProperty('--pw', w.toFixed(1) + 'px');
    inner.style.setProperty('--pd', d.toFixed(1) + 'px');
  }

  function buildFigure3D() {
    // 优先使用真正的 WebGL 3D 人体（可 360° 绕纵轴旋转）
    var host = $('#figHost');
    if (window.Figure3D && host) {
      try {
        var ok = Figure3D.mount(host, {
          selected: state.selected,
          onToggle: function (key) { toggleMuscle(key); }
        });
        if (ok) {
          use3D = true;
          host.classList.add('has-overlay');
          updateFigureState();
          return Promise.resolve();
        }
      } catch (err) { console.warn('3D 初始化失败，回退 SVG：', err); }
    }
    return buildFigureSvg3D();
  }

  function buildFigureSvg3D() {
    return Promise.all([fetchFig('ant'), fetchFig('post'), fetchFig('side')])
      .then(function (svgs) {
      // 兜底：四面棱柱（正 / 右 / 背 / 左）
      $('#figHost').innerHTML =
        '<div class="fig3d"><div class="fig3d-inner">' +
        '<div class="fig3d-plane front">' + svgs[0] + '</div>' +
        '<div class="fig3d-plane right">' + svgs[2] + '</div>' +
        '<div class="fig3d-plane back">' + svgs[1] + '</div>' +
        '<div class="fig3d-plane left"><div class="mirror">' + svgs[2] + '</div></div>' +
        '</div></div>';
      $('#figHost').classList.add('has-overlay');
      buildLabelOverlay();
      wireFigure();
      wireRotation();
      setPrismWidth();
      applyRot();
    });
  }

  /* HTML 标签覆盖层：字号固定清晰，位置跟随 SVG 内标签坐标换算 */
  var labelMeta = [];   // {key, zh, plane, lx, ly, el}

  function buildLabelOverlay() {
    var host = $('#figHost');
    var layer = document.createElement('div');
    layer.className = 'fig-labels';
    host.appendChild(layer);
    labelMeta = [];

    ['front', 'back'].forEach(function (plane) {
      var svg = document.querySelector('#figHost .fig3d-plane.' + plane + ' svg');
      if (!svg) return;
      var vb = svg.getAttribute('viewBox').split(/\s+/).map(Number);
      svg.querySelectorAll('.ms').forEach(function (g) {
        var lab = g.querySelector('.lab text');
        if (!lab) return;
        var key = g.dataset.key;
        var zh = lab.textContent;
        var b = lab.getBBox();
        var lx = b.x + b.width / 2;
        var ly = b.y + b.height / 2;
        var chip = document.createElement('div');
        chip.className = 'flab';
        chip.textContent = zh;
        chip.dataset.key = key;
        chip.dataset.plane = plane;
        chip.addEventListener('click', function () {
          // 标签层不在旋转容器内，不能受 rot.moved（拖动标志）影响
          toggleMuscle(key);
        });
        layer.appendChild(chip);
        labelMeta.push({ key: key, plane: plane, lx: lx, ly: ly,
                         vw: vb[2], vh: vb[3], el: chip });
      });
    });
    positionLabels();
  }

  function positionLabels() {
    var host = $('#figHost');
    if (!host) return;
    var ang = ((rot.y % 360) + 360) % 360;
    // 接近侧面时隐藏标签，避免堆叠遮挡
    var showFront = ang < 72 || ang > 288;
    var showBack = ang > 108 && ang < 252;
    var hostBox = host.getBoundingClientRect();

    labelMeta.forEach(function (L) {
      var svg = document.querySelector('#figHost .fig3d-plane.' + L.plane + ' svg');
      if (!svg) return;
      // getScreenCTM 由浏览器直接算出最终屏幕坐标（含所有 transform）
      var ctm = svg.getScreenCTM();
      if (!ctm) return;
      var pt = svg.createSVGPoint();
      pt.x = L.lx;
      pt.y = L.ly;
      var p = pt.matrixTransform(ctm);
      var show = (L.plane === 'front') ? showFront : showBack;
      L.el.style.display = show ? '' : 'none';
      L.el.style.left = (p.x - hostBox.left).toFixed(1) + 'px';
      L.el.style.top = (p.y - hostBox.top).toFixed(1) + 'px';
    });
  }

  function wireRotation() {
    var inner = $('#figHost .fig3d-inner');
    if (!inner) return;

    inner.addEventListener('mousedown', function (e) {
      rot.down = true; rot.moved = false;
      rot.startX = e.clientX; rot.startRot = rot.y;
      inner.classList.add('dragging');
    });
    window.addEventListener('mousemove', function (e) {
      if (!rot.down) return;
      var dx = e.clientX - rot.startX;
      if (Math.abs(dx) > 5) rot.moved = true;
      rot.y = rot.startRot + dx * 0.45;
      applyRot();
    });
    window.addEventListener('mouseup', function () {
      if (!rot.down) return;
      rot.down = false;
      inner.classList.remove('dragging');
      // 松手吸附到正面/背面，保证标签可读
      snapRotation();
    });

    inner.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      rot.down = true; rot.moved = false;
      rot.startX = e.touches[0].clientX; rot.startRot = rot.y;
      inner.classList.add('dragging');
    }, { passive: true });
    inner.addEventListener('touchmove', function (e) {
      if (!rot.down || e.touches.length !== 1) return;
      var dx = e.touches[0].clientX - rot.startX;
      if (Math.abs(dx) > 5) { rot.moved = true; e.preventDefault(); }
      rot.y = rot.startRot + dx * 0.45;
      applyRot();
    }, { passive: false });
    inner.addEventListener('touchend', function () {
      if (!rot.down) return;
      rot.down = false;
      inner.classList.remove('dragging');
      snapRotation();
    });

    inner.addEventListener('dblclick', function () {
      if (!rot.moved) flip180();
    });
  }

  function wireFigure() {
    $$('#figHost .ms').forEach(function (g) {
      g.addEventListener('click', function () {
        if (rot.moved) return;          // 拖动旋转后的误点不算选择
        toggleMuscle(g.dataset.key);
      });
    });
    updateFigureState();
  }

  function updateFigureState() {
    if (use3D && window.Figure3D) Figure3D.sync(state.selected);
    $$('#figHost .ms').forEach(function (g) {
      g.classList.toggle('on', state.selected.has(g.dataset.key));
    });
    $$('#figHost .flab').forEach(function (c) {
      c.classList.toggle('on', state.selected.has(c.dataset.key));
    });
  }

  /* ==================================================== 匹配与筛选 */
  function computeMatches() {
    var sel = Array.from(state.selected);
    if (!sel.length) {
      // 新手模式：不选肌肉也能直接看全部动作（再按部位 / 难度 / 器械 / 搜索筛选）
      return DATA.exercises.slice().sort(function (a, b) {
        if (a.levelOrder !== b.levelOrder) return a.levelOrder - b.levelOrder;
        return a.name.localeCompare(b.name, 'zh-Hans-CN');
      });
    }
    var selSet = new Set(sel);
    var out = [];

    DATA.exercises.forEach(function (ex) {
      var tHit = selSet.has(ex.target);
      var sHits = (ex.secondary || []).filter(function (s) { return selSet.has(s); });
      var tier, overlap;
      if (sel.length === 1) {
        // 单一动作：只保留目标肌就是所选肌肉的动作（完全按选择筛选）
        if (tHit) { tier = 0; overlap = 0; }
        else return;
      } else {
        // 真复合：所有已选肌肉都必须被该动作锻炼到（目标肌或协同肌全覆盖）
        var covered = sel.filter(function (k) {
          return k === ex.target || (ex.secondary || []).indexOf(k) >= 0;
        });
        if (covered.length < sel.length) return;
        tier = (tHit && sHits.length) ? 0 : 1;
        overlap = covered.length;
      }
      out.push({ ex: ex, tier: tier, overlap: overlap });
    });

    out.sort(function (a, b) {
      if (a.ex.levelOrder !== b.ex.levelOrder) return a.ex.levelOrder - b.ex.levelOrder;
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.overlap !== b.overlap) return b.overlap - a.overlap;
      return a.ex.name.localeCompare(b.ex.name, 'zh-Hans-CN');
    });
    return out.map(function (m) { return m.ex; });
  }

  function applyFilters(list) {
    var f = state.filters;
    var q = f.q.trim().toLowerCase();
    return list.filter(function (ex) {
      if (f.part) {
        var parts = PART_MAP[f.part] || [];
        if (parts.indexOf(ex.bodyPart) < 0) return false;
      }
      if (f.level && ex.level !== f.level) return false;
      if (f.type && ex.mechanic !== f.type) return false;
      if (!eqMatch(ex)) return false;
      if (q) {
        var muscZh = (muscleIndex[ex.target] ? muscleIndex[ex.target].zh : ex.target) + ' ' +
          (ex.secondary || []).map(function (s) {
            return muscleIndex[s] ? muscleIndex[s].zh : s;
          }).join(' ');
        var hay = (ex.name + ' ' + ex.nameEn + ' ' +
          (ex.equipmentZh || '') + ' ' + (ex.equipment || '') + ' ' +
          ex.levelZh + ' ' + ex.mechanicZh + ' ' + muscZh + ' ' +
          (PART_ZH[ex.bodyPart] || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  /* ==================================================== 渲染：选择与动作列表 */
  function renderChips() {
    var box = $('#chips');
    box.innerHTML = '';
    if (!state.selected.size) {
      box.appendChild(el('span', 'empty', '尚未选择'));
      return;
    }
    state.selected.forEach(function (k) {
      var m = muscleIndex[k];
      var c = el('span', 'chip');
      c.appendChild(document.createTextNode(m ? m.zh : k));
      c.appendChild(el('span', 'x', '×'));
      c.addEventListener('click', function () { toggleMuscle(k); });
      box.appendChild(c);
    });
  }

  function renderResults() {
    var head = $('#resultHead');
    var list = $('#exerciseList');
    list.innerHTML = '';
    head.innerHTML = '';

    var sel = Array.from(state.selected);

    if (!sel.length) {
      // 新手模式：没选肌肉也能看全部动作并直接加入计划
      head.appendChild(el('b', null, '全部动作'));
      head.appendChild(el('span', 'sort-hint', '　未选择肌肉 · 用上方「部位 / 难度 / 器械」筛选，或直接点 ＋ 加入计划'));
      if (isPhone()) {
        var pick = el('button', 'btn ghost tiny m-inline', '去选肌肉');
        pick.type = 'button';
        pick.addEventListener('click', function () { setMTab('muscle'); });
        head.appendChild(pick);
      }
      head.appendChild(document.createTextNode('　'));
      head.appendChild(el('b', null, '共 ' + state.results.length + ' 个动作'));
    } else {
      head.appendChild(el('b', null, '已选 ' + sel.length + ' 块肌肉：'));
      sel.forEach(function (k) {
        // 点一下就取消这块肌肉（看动作页也能直接改）
        var chip = el('button', 'tag sel-tag', (muscleIndex[k] ? muscleIndex[k].zh : k) + ' ×');
        chip.type = 'button';
        chip.title = '点击取消这块肌肉';
        chip.addEventListener('click', function () { toggleMuscle(k); });
        head.appendChild(chip);
      });
      var clr = el('button', 'btn ghost tiny m-inline', '取消选择');
      clr.type = 'button';
      clr.title = '取消所有已选肌肉';
      clr.addEventListener('click', function () {
        state.selected.clear();
        state.shown = 0;
        refresh();
        resetListScroll();
      });
      head.appendChild(clr);
      head.appendChild(document.createTextNode('　'));
      head.appendChild(el('b', null, '匹配 ' + state.results.length + ' 个动作'));
      head.appendChild(el('span', 'sort-hint', '　排序：难度由低到高 → 匹配度 → 名称'));
    }
    if (state.eqCat) {
      head.appendChild(el('span', 'tag', '器械：' + state.eqCat));
    }

    if (!state.results.length) {
      var lh1 = $('#loadHint');
      if (lh1) lh1.hidden = true;
      var es2 = el('div', 'empty-state');
      es2.appendChild(el('div', 'big', '🔍'));
      es2.appendChild(el('p', null, '无匹配动作'));
      if (sel.length > 1) {
        es2.appendChild(el('p', null,
          '没有能同时锻炼所选 ' + sel.length + ' 块肌肉的动作。'
          + '试试减少已选肌肉数量，或放宽上方筛选条件。'));
      } else if (sel.length) {
        es2.appendChild(el('p', null,
          '当前筛选条件下没有目标肌为所选肌肉的动作，试试放宽上方筛选条件。'));
      } else {
        es2.appendChild(el('p', null,
          '当前筛选条件下没有动作，试试放宽上方筛选条件（或点「全部」）。'));
      }
      list.appendChild(es2);
      return;
    }

    // 无限滚动：先渲染前 N 条，滚到底部附近自动续加 N 条（手机 20 / 桌面 40）
    var shown = Math.min(state.shown || pageSize(), state.results.length);
    state.shown = shown;
    renderCards(0, shown);
    updateLoadHint();
  }

  function renderCards(from, to) {
    var list = $('#exerciseList');
    // 先拼进 fragment 再一次性挂上：逐张 append 会触发 N 次样式/布局计算
    var frag = document.createDocumentFragment();
    for (var i = from; i < to; i++) {
      frag.appendChild(exerciseCard(state.results[i]));
    }
    list.appendChild(frag);
  }

  /* 底部提示：还有多少没显示 / 已经到底 */
  function updateLoadHint() {
    var box = $('#loadHint');
    if (!box) return;
    var total = state.results.length;
    var shown = Math.min(state.shown || 0, total);
    if (!total) { box.hidden = true; return; }
    box.hidden = false;
    if (shown < total) {
      box.textContent = '已显示 ' + shown + ' / ' + total + ' 个 · 继续下滑自动加载';
      box.classList.add('more');
    } else {
      box.textContent = '已全部加载（共 ' + total + ' 个）';
      box.classList.remove('more');
    }
  }

  function nearListBottom() {
    var list = $('#exerciseList');
    if (!list) return false;
    if (isPhone()) {
      var vh = window.innerHeight || document.documentElement.clientHeight;
      return (window.pageYOffset + vh) >= (document.documentElement.scrollHeight - 700);
    }
    // 桌面：列表自身滚动
    return list.scrollTop + list.clientHeight >= list.scrollHeight - 500;
  }

  var loadingMore = false;
  function maybeLoadMore() {
    if (loadingMore) return;
    var total = state.results.length;
    if (!total || state.shown >= total) return;
    if (!nearListBottom()) return;
    loadingMore = true;
    var size = pageSize();
    var next = Math.min(total, state.shown + size);
    renderCards(state.shown, next);
    state.shown = next;
    updateLoadHint();
    loadingMore = false;
    // 屏幕很高时一次没填满，继续补
    if (state.shown < total && nearListBottom()) {
      (window.requestAnimationFrame || function (f) { setTimeout(f, 16); })(maybeLoadMore);
    }
  }

  /* 回到列表顶部（切换筛选/肌肉后） */
  function resetListScroll() {
    if (isPhone()) {
      try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { window.scrollTo(0, 0); }
    } else {
      var list = $('#exerciseList');
      if (list) list.scrollTop = 0;
    }
  }

  function inPool(id) {
    return !!(state.plan && state.plan.pool.some(function (p) { return p.id === id; }));
  }

  /* 「看动作」列表里每张卡片的 ＋/✓ 状态，跟随待选池（plan.pool）实时同步。
   * 在计划页把待选动作移除、分配到某一天（从池里移走）后，回到看动作页
   * 对应卡片应恢复成未勾选的 ＋，不能留着一个过期的 ✓。 */
  function syncAddButtons() {
    var cards = $$('#exerciseList .ex-card');
    cards.forEach(function (card) {
      var btn = card.querySelector('.add-btn');
      if (!btn) return;
      var added = inPool(card.dataset.id);
      btn.classList.toggle('added', added);
      btn.textContent = added ? '✓' : '＋';
      btn.title = added ? '已在训练计划中（点击移除）' : '加入训练计划';
    });
  }

  /* 动图策略（手机上最重要的一条）：
   * 列表里不播放 GIF —— 每张图只取「第一帧」做成静态海报并缓存；
   * 真正的动图只在详情弹窗里播放。这样翻到 150+ 张时不会有一堆 GIF 同时解码，
   * 手机 CPU 和发热都会下来。 */
  var gifObserver = null;
  var gifIntent = null;          // Map<img, shouldLoad>
  var gifTimer = null;
  var posterCache = new Map();   // gif 路径 -> 静态首帧 dataURL
  var posterQueue = [];          // 正在生成的任务，避免一次性并发太多

  function posterFor(gifPath) {
    return posterCache.get(gifPath) || null;
  }

  function makePoster(gifPath, onDone) {
    if (posterCache.has(gifPath)) { onDone(posterCache.get(gifPath)); return; }
    // 并发太多就排队稍后重试（不能直接丢掉，否则那张图会一直播放动图、持续吃 CPU）
    if (posterQueue.length >= 6) {
      setTimeout(function () { makePoster(gifPath, onDone); }, 220);
      return;
    }
    posterQueue.push(gifPath);
    var tmp = new Image();
    tmp.onload = function () {
      posterQueue = posterQueue.filter(function (p) { return p !== gifPath; });
      try {
        var nw = tmp.naturalWidth || 240;
        var nh = tmp.naturalHeight || 240;
        var w = Math.min(240, nw);
        var h = Math.max(1, Math.round(w * nh / nw));
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(tmp, 0, 0, w, h);
        var url = c.toDataURL('image/jpeg', 0.82);
        if (posterCache.size > 160) {                 // 控制内存
          var firstKey = posterCache.keys().next().value;
          posterCache.delete(firstKey);
        }
        posterCache.set(gifPath, url);
        onDone(url);
      } catch (e) {
        onDone(null);
      }
      tmp.onload = null;
      tmp.src = '';
    };
    tmp.onerror = function () {
      posterQueue = posterQueue.filter(function (p) { return p !== gifPath; });
      onDone(null);
    };
    tmp.src = gifPath;
  }

  function applyGifIntents() {
    if (!gifIntent) return;
    gifIntent.forEach(function (want, img) {
      if (!img.isConnected) return;
      var gif = img.dataset.gif;
      var has = !!img.getAttribute('src');
      if (want && !has && gif) {
        var poster = posterFor(gif);
        if (poster) {
          img.src = poster;
        } else {
          img.src = gif;                             // 先显示动图，加载完立刻换成静态首帧
          if (!img.dataset.pendingPoster) {
            img.dataset.pendingPoster = '1';
            makePoster(gif, function (url) {
              delete img.dataset.pendingPoster;
              if (url && img.isConnected && img.dataset.gif === gif) img.src = url;
            });
          }
        }
      } else if (!want && has) {
        img.removeAttribute('src');                  // 滚远：释放解码内存
      }
    });
    gifIntent.clear();
  }

  function scheduleGifApply(delay) {
    if (gifTimer) clearTimeout(gifTimer);
    gifTimer = setTimeout(function () {
      gifTimer = null;
      applyGifIntents();
    }, delay == null ? 160 : delay);
  }

  function watchGif(img, src) {
    img.dataset.gif = src;
    if (!('IntersectionObserver' in window)) {
      img.src = src;
      return;
    }
    if (!gifObserver) {
      gifIntent = new Map();
      gifObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          gifIntent.set(en.target, en.isIntersecting);
        });
        scheduleGifApply(160);
      }, { root: null, rootMargin: '320px 0px' });
    }
    gifObserver.observe(img);
  }

  function exerciseCard(ex) {
    var card = el('div', 'ex-card');
    card.dataset.id = ex.id;

    var thumb = el('div', 'ex-thumb');
    var img = el('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = ex.name;
    img.addEventListener('error', function () {
      // 只是被"摘掉 src"（滚远）不算加载失败
      if (!img.getAttribute('src')) return;
      var ph = el('div', 'ph');
      ph.appendChild(el('div', null, '动图待补充'));
      ph.appendChild(el('div', null, ex.name));
      ph.style.whiteSpace = 'pre-line';
      thumb.innerHTML = '';
      thumb.appendChild(ph);
    });
    watchGif(img, ex.gif);
    thumb.appendChild(img);
    thumb.appendChild(el('span', 'ex-badge lv-' + ex.level, ex.levelZh));
    thumb.appendChild(el('span', 'ex-badge mech', ex.mechanicZh));
    card.appendChild(thumb);

    var info = el('div', 'ex-info');
    info.appendChild(el('div', 'ex-name', ex.name));
    info.appendChild(el('div', 'ex-name-en', ex.nameEn));
    var tags = el('div', 'ex-tags');
    var tm = muscleIndex[ex.target];
    tags.appendChild(el('span', 'mini t', '目标：' + (tm ? tm.zh : ex.target)));
    (ex.secondary || []).slice(0, 2).forEach(function (s) {
      var sm = muscleIndex[s];
      tags.appendChild(el('span', 'mini s', sm ? sm.zh : s));
    });
    info.appendChild(tags);
    card.appendChild(info);

    // 右下角 + 按钮：加入 / 移出训练计划未分配池
    var added = inPool(ex.id);
    var addBtn = el('button', 'add-btn' + (added ? ' added' : ''), added ? '✓' : '＋');
    addBtn.type = 'button';
    addBtn.title = added ? '已在训练计划中（点击移除）' : '加入训练计划';
    addBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      togglePoolItem(ex);
      var now = inPool(ex.id);
      addBtn.classList.toggle('added', now);
      addBtn.textContent = now ? '✓' : '＋';
      addBtn.title = now ? '已在训练计划中（点击移除）' : '加入训练计划';
    });
    card.appendChild(addBtn);

    card.addEventListener('click', function () { openModal(ex); });
    return card;
  }

  /* ==================================================== 弹窗（动作详情） */
  function openModal(ex) {
    var body = $('#modalBody');
    body.innerHTML = '';

    var hero = el('div', 'm-hero');
    var gifbox = el('div', 'gifbox');
    var img = el('img');
    img.src = ex.gif;
    img.alt = ex.name;
    gifbox.appendChild(img);
    hero.appendChild(gifbox);

    var right = el('div');
    right.appendChild(el('h3', null, ex.name));
    right.appendChild(el('div', 'en', ex.nameEn));

    var row = el('div', 'm-row');
    row.appendChild(el('span', 'mini t', '目标肌：' + muscleZh(ex.target)));
    var secZh = (ex.secondary || []).map(muscleZh);
    if (secZh.length) row.appendChild(el('span', 'mini s', '协同肌：' + secZh.join('、')));
    row.appendChild(el('span', 'mini', '难度：' + ex.levelZh));
    row.appendChild(el('span', 'mini', '类型：' + ex.mechanicZh));
    if (ex.equipmentZh || ex.equipment) row.appendChild(el('span', 'mini', '器械：' + (ex.equipmentZh || ex.equipment)));
    right.appendChild(row);

    if (ex.summary) {
      var s0 = el('div', 'm-sec');
      s0.appendChild(el('h4', null, '动作概述'));
      s0.appendChild(el('p', null, ex.summary));
      right.appendChild(s0);
    }
    hero.appendChild(right);
    body.appendChild(hero);

    if (ex.steps && ex.steps.length) {
      var s1 = el('div', 'm-sec');
      s1.appendChild(el('h4', null, '动作步骤'));
      var ol = el('ol');
      ex.steps.forEach(function (t) { ol.appendChild(el('li', null, t)); });
      s1.appendChild(ol);
      body.appendChild(s1);
    }

    var t = ex.technique || {};
    if (t.title) {
      var s2 = el('div', 'm-sec');
      s2.appendChild(el('h4', null, '技术要领 · ' + t.title));
      if (t.setup) s2.appendChild(el('p', null, '【起始姿势】' + t.setup));
      if (t.execution) s2.appendChild(el('p', null, '【执行过程】' + t.execution));
      if (t.breathing) s2.appendChild(el('p', null, '【呼吸节奏】' + t.breathing));
      body.appendChild(s2);
    }
    if (t.cues && t.cues.length) {
      var s3 = el('div', 'm-sec');
      s3.appendChild(el('h4', null, '动作提示（Points of Performance）'));
      var ul = el('ul');
      t.cues.forEach(function (c) { ul.appendChild(el('li', null, c)); });
      s3.appendChild(ul);
      body.appendChild(s3);
    }
    if (t.mistakes && t.mistakes.length) {
      var s4 = el('div', 'm-sec');
      s4.appendChild(el('h4', null, '常见错误'));
      var ul2 = el('ul', 'err');
      t.mistakes.forEach(function (c) { ul2.appendChild(el('li', null, c)); });
      s4.appendChild(ul2);
      body.appendChild(s4);
    }
    var s5 = el('div', 'm-sec');
    s5.appendChild(el('h4', null, '适用与禁忌'));
    s5.appendChild(el('p', null,
      '适用：' + muscleZh(ex.target)
      + ' 力量不足或耐力欠佳、需要建立动作模式的初学者；'
      + '也适合作为' + ex.levelZh + '训练者的辅助动作。'));
    s5.appendChild(el('p', null,
      '注意：出现关节锐痛、麻木或眩晕应立即停止；'
      + '大重量训练须在保护下进行，'
      + '有高血压、心血管疾病或近期损伤者请先咨询专业人士。'));
    body.appendChild(s5);

    // 每个动作的来源（后端写入 source 字段）
    if (ex.source) {
      var src = ex.source;
      var s6 = el('div', 'm-sec m-source');
      s6.appendChild(el('h4', null, '来源'));
      s6.appendChild(el('p', null,
        '动作数据 / 动图：' + src.dataset + ' · ' + src.media + '（' + src.attribution + '）'));
      s6.appendChild(el('p', null, '难度 / 类型：' + src.levelFrom));
      s6.appendChild(el('p', null, '技术要点：' + src.techniqueFrom));
      var srcLinks = '数据集：' + (src.datasetUrl || '') + (src.levelUrl ? '　·　' + src.levelUrl : '');
      s6.appendChild(el('p', 'src-links', srcLinks));
      body.appendChild(s6);
    }

    $('#modal').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    $('#modal').hidden = true;
    document.body.style.overflow = '';
  }

  /* ==================================================== 关于 / 开源许可
   * 许可文本来自 assets/data/licenses.json（由 tools/build-licenses.mjs 从
   * LICENSE / NOTICE.md / licenses/* 生成并随 APK 打包）。 */
  function openAbout() {
    var modal = $('#aboutModal');
    var body = $('#aboutBody');
    if (!modal || !body) return;
    var L = DATA.licenses;
    clear(body);

    var h = el('h3', 'about-title', 'Stronger · 肌肉动作库');
    h.id = 'aboutTitle';
    body.appendChild(h);

    if (L) {
      body.appendChild(el('p', 'about-sub',
        '版本 v' + L.version + ' · 作者 ' + L.holder + ' · 全部数据本地离线，不联网'));
      body.appendChild(el('p', 'about-note', L.summary || ''));
      body.appendChild(el('p', 'about-repo', '项目地址：' + L.repo));
      body.appendChild(el('p', 'about-repo', '动图署名：© Gym visual — gymvisual.com'));
    } else {
      body.appendChild(el('p', 'about-note',
        '许可数据未能加载；仓库根目录的 LICENSE、NOTICE.md 与 licenses/ 里有完整文本。'));
    }

    var files = (L && Array.isArray(L.files)) ? L.files : [];
    files.forEach(function (f, i) {
      var d = document.createElement('details');
      d.className = 'lic-item';
      if (i === 0) d.open = true;
      d.appendChild(el('summary', null, f.title || f.id));
      var pre = document.createElement('pre');
      pre.className = 'lic-text';
      pre.textContent = f.text || '';
      d.appendChild(pre);
      body.appendChild(d);
    });

    var close = el('button', 'btn ghost about-close', '关闭');
    close.type = 'button';
    close.addEventListener('click', closeAbout);
    body.appendChild(close);

    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeAbout() {
    var modal = $('#aboutModal');
    if (modal) modal.hidden = true;
    document.body.style.overflow = '';
  }

  /* ==================================================== 计划数据模型 */
  function emptyPlan() {
    var days = {}, rest = {};
    WEEK.forEach(function (d) { days[d] = []; rest[d] = false; });
    return { pool: [], days: days, rest: rest };
  }

  function planItem(ex) {
    return {
      id: ex.id, name: ex.name, nameEn: ex.nameEn, gif: ex.gif,
      levelZh: ex.levelZh, mechanicZh: ex.mechanicZh,
      target: ex.target, secondary: ex.secondary || []
    };
  }

  function normalizePlan(d) {
    if (!d || !d.days) return null;
    var p = emptyPlan();
    p.pool = Array.isArray(d.pool) ? d.pool : [];
    WEEK.forEach(function (day) {
      p.days[day] = (d.days && Array.isArray(d.days[day])) ? d.days[day] : [];
      p.rest[day] = !!(d.rest && d.rest[day]);
    });
    return p;
  }

  /* 深拷贝一份计划（复制上周计划时用，避免两周共享同一个数组） */
  function clonePlan(p) {
    return normalizePlan(JSON.parse(JSON.stringify({
      pool: (p && p.pool) || [],
      days: (p && p.days) || {},
      rest: (p && p.rest) || {}
    }))) || emptyPlan();
  }

  /* ==================================================== 按周保存的计划
   * state.plans[周一ISO] = { pool, days, rest }
   * state.plan 始终是"当前查看的这一周"的计划。
   */
  function commitWeekPlan() {
    var key = state.planWeekKey;
    if (!key || !state.plan) return;
    if (planHasContent(state.plan)) state.plans[key] = state.plan;
    else delete state.plans[key];
  }

  function loadWeekPlan() {
    var key = weekKey();
    state.planWeekKey = key;
    state.plan = state.plans[key] || emptyPlan();
    return state.plan;
  }

  /* 最近一个「比当前周更早、且有内容」的周计划 */
  function prevWeekWithPlan() {
    var cur = weekKey();
    var best = null;
    Object.keys(state.plans).forEach(function (k) {
      if (k >= cur) return;
      if (!planHasContent(state.plans[k])) return;
      if (!best || k > best) best = k;
    });
    return best ? { key: best, plan: state.plans[best] } : null;
  }

  /* 动作库里有氧动作（mechanic=cardio /「有氧动作」）判断；有氧记录只记分钟 */
  var cardioIdMap = null;
  function isCardioId(id) {
    if (!cardioIdMap) {
      cardioIdMap = {};
      (DATA.exercises || []).forEach(function (e) {
        if (e && (e.mechanic === 'cardio' || e.mechanicZh === '有氧动作')) cardioIdMap[e.id] = 1;
      });
    }
    return !!cardioIdMap[id];
  }
  function isCardioItem(x) {
    return !!(x && (isCardioId(x.id) || x.mechanic === 'cardio' || x.mechanicZh === '有氧动作' ||
      (x.minutes !== undefined && x.sets === undefined)));
  }

  function normalizeLogs(d) {
    var out = {};
    if (!d || typeof d !== 'object') return out;
    Object.keys(d).forEach(function (iso) {
      var rec = d[iso];
      if (!rec || typeof rec !== 'object') return;
      var items = (Array.isArray(rec.items) ? rec.items : []).map(function (r) {
        if (!r || !r.id) return null;
        var sets = Math.round(+r.sets || 0);
        if (sets > 0) {
          return {
            id: String(r.id),
            name: String(r.name || r.id),
            sets: Math.max(0, Math.min(20, sets)),
            reps: Math.max(0, Math.min(50, Math.round(+r.reps || 0))),
            weight: Math.max(0, Math.min(999, Math.round((+r.weight || 0) * 10) / 10)),
            target: r.target || ''
          };
        }
        // 有氧动作：只存整数分钟（1~200）
        var minutes = Math.round(+r.minutes || 0);
        if (minutes > 0) {
          return {
            id: String(r.id),
            name: String(r.name || r.id),
            minutes: Math.max(1, Math.min(200, minutes)),
            target: r.target || ''
          };
        }
        return null;
      }).filter(Boolean);
      // 旧版独立「添加有氧」的数据（类型 + 分钟）：继续保留并显示，不再在弹窗里编辑
      var cardio = (Array.isArray(rec.cardio) ? rec.cardio : []).map(function (c) {
        if (!c || typeof c !== 'object') return null;
        var type = String(c.type || '').slice(0, 12);
        var minutes = Math.round(+c.minutes || 0);
        if (!type || minutes <= 0) return null;
        return { type: type, minutes: Math.max(1, Math.min(200, minutes)) };
      }).filter(Boolean);

      if (items.length || cardio.length) {
        var one = { day: rec.day || dayNameOf(parseDate(iso) || todayDate()), items: items };
        if (cardio.length) one.cardio = cardio;
        out[iso] = one;
      }
    });
    return out;
  }

  /* —— 统一持久化（防抖，避免拖拽时频繁写盘）—— */
  var saveTimer = null;
  var saveWarned = false;

  function snapshot() {
    commitWeekPlan();
    return {
      v: 4,
      updated: Date.now(),
      plan: state.plan,        // 兼容旧版本：仍写入当前周
      plans: state.plans,      // 按周保存的计划
      logs: state.logs
    };
  }

  function persist(now) {
    if (saveTimer) clearTimeout(saveTimer);
    var dump = function () {
      saveTimer = null;
      StrongerStore.save(snapshot()).then(function (r) {
        if (r && r.ok === false && !saveWarned) {
          saveWarned = true;
          toast('已存到浏览器缓存；本地文件写入失败（' + (r.error || '未知') + '）', 'warn');
        }
      });
    };
    if (now) dump();
    else saveTimer = setTimeout(dump, 260);
  }

  /* ==================================================== 核心肌群重复提醒
   * 规则（非强制，仅提醒）：相邻两天里，如果同一块肌肉在这两天各自都练到
   * 2 个以上动作（目标肌或协同肌命中都算），说明连续两天重复刺激同一部位，
   * 建议把其中一天的动作换掉。永远不阻止保存。
   */
  function itemMuscles(it) {
    return [it.target].concat(it.secondary || []).filter(Boolean);
  }

  function usesMuscle(it, key) {
    return it.target === key || (it.secondary || []).indexOf(key) >= 0;
  }

  function dayMuscleSet(items) {
    var s = {};
    items.forEach(function (it) {
      itemMuscles(it).forEach(function (k) { s[k] = 1; });
    });
    return s;
  }

  function overlapConflicts() {
    var res = [];
    // 相邻两天：周一→周二 … 周日→下周一
    // 每周现在是独立计划，所以「周日→下周一」要看下一周的实际计划；
    // 下一周还没排就用本周周一兜底（视作循环模板）。
    var nextWeek = state.plans[weekKeyOfOffset(state.weekOffset + 1)];
    for (var i = 0; i < WEEK.length; i++) {
      var a = WEEK[i], b = WEEK[(i + 1) % WEEK.length];
      var wrap = i === WEEK.length - 1;
      var ia = (state.plan.days[a] || []);
      var ib = (wrap && nextWeek && (nextWeek.days[b] || []).length)
        ? nextWeek.days[b]
        : (state.plan.days[b] || []);
      if (!ia.length || !ib.length) continue;
      var sa = dayMuscleSet(ia), sb = dayMuscleSet(ib);
      var shared = Object.keys(sa).filter(function (k) { return sb[k]; });
      if (!shared.length) continue;
      var hits = [];
      shared.forEach(function (k) {
        var ca = ia.filter(function (it) { return usesMuscle(it, k); }).length;
        var cb = ib.filter(function (it) { return usesMuscle(it, k); }).length;
        if (ca > 2 && cb > 2) hits.push({ key: k, zh: muscleZh(k), a: ca, b: cb });
      });
      if (hits.length) res.push({ a: a, b: b, hits: hits, wrap: wrap });
    }
    return res;
  }

  /* 某天是否参与冲突（用于在列头打标记） */
  function dayConflictMark(day) {
    var list = overlapConflicts();
    for (var i = 0; i < list.length; i++) {
      if (list[i].a === day || list[i].b === day) return true;
    }
    return false;
  }

  function renderConflictBanner() {
    var box = $('#conflictBanner');
    if (!box) return;
    var list = overlapConflicts();
    clear(box);
    if (!list.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;

    var head = el('div', 'cb-head');
    head.appendChild(el('span', 'cb-ico', '⚠'));
    head.appendChild(el('b', null, '连续两天重复刺激同一部位'));
    head.appendChild(el('span', 'cb-note', '只是提醒，不影响保存'));

    // 默认只显示前 2 条：提醒条一旦有 7 条，会把下面的周计划挤没
    var open = !!state.conflictOpen;
    var shown = open ? list : list.slice(0, 2);
    if (list.length > 2) {
      var tg = el('button', 'cb-toggle' + (open ? ' open' : ''),
        open ? '收起' : '查看全部 ' + list.length + ' 条');
      tg.type = 'button';
      tg.addEventListener('click', function (e) {
        e.stopPropagation();
        state.conflictOpen = !state.conflictOpen;
        renderConflictBanner();
      });
      head.appendChild(tg);
    }
    box.appendChild(head);

    shown.forEach(function (c) {
      var line = el('div', 'cb-line');
      line.appendChild(el('span', 'cb-days',
        c.a + ' → ' + c.b + (c.wrap ? '（下周）' : '')));
      line.appendChild(el('span', 'cb-body',
        c.hits.map(function (h) {
          return h.zh + '（' + h.a + ' / ' + h.b + ' 个动作）';
        }).join('、') + ' —— 建议把其中一天的一个动作换成其它肌群'));
      box.appendChild(line);
    });

    if (!open && list.length > 2) {
      box.appendChild(el('div', 'cb-more', '还有 ' + (list.length - 2) + ' 条，点「查看全部」展开'));
    }
  }

  /* ==================================================== 记录（组数 / 每组 / 重量 / 有氧时长） */
  var recCtx = null;

  function cardioTotal(cardio) {
    var m = 0;
    (cardio || []).forEach(function (c) { m += (+c.minutes || 0); });
    return m;
  }

  /* ==================================================== 数字输入 + 购物车式 − / ＋ 步进 */
  /* 组数 / 每组个数 / 有氧时长：− 数字 ＋ 步进按钮（按住可连续加减），数字本身也能直接键盘输入。
     重量没有步进按钮，只允许数字输入。 */
  function addNumField(field, labelText, cls, value, min, max, kind, placeholder) {
    field.appendChild(el('span', null, labelText));
    var wrap = el('span', 'rec-stepper');
    var minus = el('button', 'step-btn step-minus', '−');
    minus.type = 'button';
    minus.tabIndex = -1;
    minus.title = '减少';
    minus.setAttribute('aria-label', '减少' + labelText);
    wrap.appendChild(minus);

    var inp = document.createElement('input');
    inp.type = 'number';
    inp.className = cls;
    inp.inputMode = 'numeric';
    inp.min = String(min);
    inp.max = String(max);
    inp.step = '1';
    if (placeholder) inp.placeholder = placeholder;
    var hasVal = value !== null && value !== undefined && value !== '';
    inp.value = hasVal ? String(value) : '';
    wrap.appendChild(inp);

    var plus = el('button', 'step-btn step-plus', '＋');
    plus.type = 'button';
    plus.tabIndex = -1;
    plus.title = '增加';
    plus.setAttribute('aria-label', '增加' + labelText);
    wrap.appendChild(plus);
    field.appendChild(wrap);

    function clampVal(v) { return Math.max(min, Math.min(max, v)); }
    function stepBy(delta) {
      var cur = parseInt(inp.value, 10);
      if (!isFinite(cur)) cur = min;
      inp.value = String(clampVal(cur + delta));
      try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
      try { inp.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {}
    }
    function bindHold(btn, delta) {
      var holdTimer = null, repTimer = null, lastDown = 0;
      function stop() {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        if (repTimer) { clearInterval(repTimer); repTimer = null; }
      }
      btn.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        lastDown = Date.now();
        stepBy(delta);
        stop();
        holdTimer = setTimeout(function () {
          holdTimer = null;
          repTimer = setInterval(function () { stepBy(delta); }, 70);
        }, 420);
      });
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointercancel', stop);
      btn.addEventListener('pointerleave', stop);
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        // 键盘触发或脚本合成点击没有 pointerdown：补一次
        if (Date.now() - lastDown > 400) stepBy(delta);
      });
    }
    bindHold(minus, -1);
    bindHold(plus, 1);

    // 手动输入后失焦时修正到范围并去掉小数
    inp.addEventListener('change', function () {
      var v = parseInt(inp.value, 10);
      if (!isFinite(v)) v = min;
      inp.value = String(clampVal(v));
    });
    return inp;
  }

  function latestLogFor(id, excludeIso) {
    var keys = Object.keys(state.logs).sort().reverse();
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] === excludeIso) continue;
      var items = state.logs[keys[i]].items || [];
      for (var j = 0; j < items.length; j++) {
        if (items[j].id === id) return items[j];
      }
    }
    return null;
  }

  function openRecord(iso, singleId) {
    var d = parseDate(iso);
    if (!d) return;
    var day = dayNameOf(d);
    var planItems = (state.plan.days[day] || []).slice();
    var logged = state.logs[iso];
    var loggedMap = {};
    if (logged) (logged.items || []).forEach(function (r) { loggedMap[r.id] = r; });

    // singleId：只编辑这一个动作（从计划卡片上的「已记… / ＋记录」进入）
    var singleEx = null;
    if (singleId) {
      singleEx = DATA.exercises.filter(function (e) { return e.id === singleId; })[0] || null;
      if (!singleEx) {
        var lr = loggedMap[singleId];
        if (lr) singleEx = { id: lr.id, name: lr.name, target: lr.target, secondary: [] };
      }
    }

    var rows;
    if (singleEx) {
      // 单动作模式：只显示这一行（即使不在计划里 / 还没记录，也能单独记）
      rows = [{ it: singleEx, extra: !planItems.some(function (it) { return it.id === singleEx.id; }) }];
    } else {
      // 行 = 当天计划动作 + 曾记录过但已从计划移除的动作（保证历史不被误删）
      rows = planItems.map(function (it) { return { it: it, extra: false }; });
      if (logged) {
        (logged.items || []).forEach(function (r) {
          var inPlan = planItems.some(function (it) { return it.id === r.id; });
          if (!inPlan) {
            rows.push({
              it: { id: r.id, name: r.name, target: r.target, secondary: [] },
              extra: true
            });
          }
        });
      }
    }
    recCtx = {
      iso: iso, day: day, exists: !!logged, empty: !rows.length,
      singleId: singleEx ? singleEx.id : null, singleName: singleEx ? singleEx.name : ''
    };
    $('#recTitle').textContent = singleEx
      ? '记录训练 · ' + singleEx.name + ' · ' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + day
      : '记录训练 · ' + d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + day;
    $('#recSub').textContent = singleEx
      ? '只修改「' + singleEx.name + '」这一个动作的训练记录，其他动作的记录不变。' +
        '力量动作填组数、每组个数和重量（kg），组数填 0 表示这次没做；有氧动作只填时长（整数分钟，最多 200）。'
      : (rows.length
        ? '力量动作填组数、每组个数和重量（kg），组数填 0 表示这次没做；有氧动作只填时长（整数分钟，最多 200）。'
        : '这一天还没有安排动作；如需记录，请先把动作加入计划。');

    var list = $('#recList');
    clear(list);
    if (!rows.length) {
      list.appendChild(el('div', 'rec-empty-hint',
        '这一天还没有安排动作。要记有氧，请先在「看动作」里按「有氧」部位把有氧动作加入计划，再回到这里填时长。'));
    }

    rows.forEach(function (row, idx) {
      var it = row.it;
      var rec = loggedMap[it.id];
      var prev = rec ? null : latestLogFor(it.id, iso);
      var cardio = isCardioItem(it) || !!(rec && rec.minutes !== undefined && rec.sets === undefined) ||
        !!(prev && prev.minutes !== undefined && prev.sets === undefined);

      var r = el('div', 'rec-row' + (cardio ? ' is-cardio' : ''));
      r.dataset.id = it.id;
      r.dataset.name = it.name;
      r.dataset.target = it.target || '';
      r.dataset.kind = cardio ? 'cardio' : 'strength';

      var nameBox = el('div', 'rec-name');
      nameBox.appendChild(el('div', 'rn-main', it.name));
      var sub = el('div', 'rn-sub');
      if (cardio) sub.appendChild(el('span', 'mini t', '有氧'));
      else if (it.target) sub.appendChild(el('span', 'mini t', muscleZh(it.target)));
      if (row.extra) sub.appendChild(el('span', 'mini extra', '计划外'));
      if (cardio) {
        if (prev && !rec) sub.appendChild(el('span', 'mini keep',
          '沿用上次 ' + (prev.minutes || '?') + ' 分钟'));
      } else if (prev && !rec) {
        sub.appendChild(el('span', 'mini keep',
          '沿用上次 ' + prev.sets + '组×' + (prev.reps || '?') + '个×' + prev.weight + 'kg'));
      }
      nameBox.appendChild(sub);
      r.appendChild(nameBox);

      if (cardio) {
        var minutes = rec ? (rec.minutes || 0) : (prev && prev.minutes ? prev.minutes : 30);
        var fm = el('div', 'rec-field rec-f-mins');
        addNumField(fm, '时长(分)', 'rec-minutes', minutes, 1, 200, 'cardio', '分钟');
        r.appendChild(fm);
        list.appendChild(r);
        return;
      }

      var sets = rec ? rec.sets : (prev ? prev.sets : 3);
      var reps = rec ? (rec.reps || 0) : (prev && prev.reps ? prev.reps : 10);
      var weight = rec ? rec.weight : (prev ? prev.weight : 0);

      var f1 = el('div', 'rec-field rec-f-sets');
      addNumField(f1, '组数', 'rec-sets', sets, 0, 20, 'sets');
      r.appendChild(f1);

      var f1b = el('div', 'rec-field rec-f-reps');
      addNumField(f1b, '每组(个)', 'rec-reps', reps, 0, 50, 'reps');
      r.appendChild(f1b);

      var f2 = el('div', 'rec-field rec-f-weight');
      f2.appendChild(el('span', null, '重量(kg)'));
      var i2 = document.createElement('input');
      i2.type = 'number'; i2.className = 'rec-weight';
      i2.inputMode = 'decimal'; i2.min = '0'; i2.max = '999'; i2.step = '0.5';
      i2.value = String(weight);
      f2.appendChild(i2);
      r.appendChild(f2);

      list.appendChild(r);
    });

    var total = el('div', 'rec-total');
    total.id = 'recTotal';
    list.appendChild(total);

    updateRecTotal();

    $('#recDel').textContent = singleEx ? '删除该动作记录' : '删除该日记录';
    $('#recDel').hidden = singleEx ? !(logged && loggedMap[singleEx.id]) : !logged;
    $('#recModal').hidden = false;
    document.body.style.overflow = 'hidden';
    var first = list.querySelector('input');
    if (first && window.matchMedia && window.matchMedia('(min-width: 700px)').matches) {
      try { first.focus(); first.select(); } catch (e) {}
    }
  }

  function readRecRows() {
    var out = [];
    $$('#recList .rec-row').forEach(function (r) {
      if (r.dataset.kind === 'cardio') {
        var minutes = parseInt(($('.rec-minutes', r) || {}).value, 10);
        if (!isFinite(minutes)) minutes = 0;
        minutes = Math.max(0, Math.min(200, minutes));
        out.push({
          id: r.dataset.id,
          name: r.dataset.name,
          target: r.dataset.target,
          minutes: minutes
        });
        return;
      }
      var sets = parseInt($('.rec-sets', r).value, 10);
      var reps = parseInt($('.rec-reps', r).value, 10);
      var weight = parseFloat($('.rec-weight', r).value);
      if (!isFinite(sets)) sets = 0;
      if (!isFinite(reps)) reps = 0;
      if (!isFinite(weight)) weight = 0;
      sets = Math.max(0, Math.min(20, sets));
      reps = Math.max(0, Math.min(50, reps));
      weight = Math.max(0, Math.min(999, Math.round(weight * 10) / 10));
      out.push({
        id: r.dataset.id,
        name: r.dataset.name,
        target: r.dataset.target,
        sets: sets,
        reps: reps,
        weight: weight
      });
    });
    return out;
  }

  function repsOf(r) {
    // 旧记录没有 reps 字段：重量容量按「组 × 重量」兼容展示
    var v = Math.round(+r.reps || 0);
    return v > 0 ? v : 0;
  }

  function volumeOf(r) {
    return r.sets * (repsOf(r) || 1) * r.weight;
  }

  function strengthItemsOf(log) {
    return ((log && log.items) || []).filter(function (r) { return r && r.minutes === undefined; });
  }

  function cardioExerciseItemsOf(log) {
    return ((log && log.items) || []).filter(function (r) { return r && r.minutes > 0; });
  }

  function logCardioMinutes(log) {
    if (!log) return 0;
    var m = cardioTotal(log.cardio);
    cardioExerciseItemsOf(log).forEach(function (r) { m += (+r.minutes || 0); });
    return m;
  }

  function updateRecTotal() {
    var rows = readRecRows();
    var strength = rows.filter(function (r) { return r.sets > 0; });
    var sets = 0, vol = 0;
    strength.forEach(function (r) { sets += r.sets; vol += volumeOf(r); });
    var box = $('#recTotal');
    if (!box) return;
    var mins = 0;
    rows.forEach(function (r) { if (r.minutes > 0) mins += r.minutes; });
    // 旧版记录里的独立有氧（类型+分钟）继续保留并计入合计（单动作模式只算当前动作）
    if (recCtx && !recCtx.singleId && state.logs[recCtx.iso]) mins += cardioTotal(state.logs[recCtx.iso].cardio);
    var parts = [];
    if (strength.length) {
      parts.push(strength.length + ' 个动作');
      parts.push(sets + ' 组');
      if (vol > 0) parts.push('总容量 ' + Math.round(vol) + ' kg');
    }
    if (mins > 0) parts.push('有氧 ' + mins + ' 分钟');
    box.textContent = parts.length ? '合计：' + parts.join(' · ') : '还没有填写内容';
  }

  function closeRecord() {
    $('#recModal').hidden = true;
    document.body.style.overflow = '';
    recCtx = null;
  }

  function saveRecord() {
    if (!recCtx) return;
    // 先把上下文取出来：closeRecord() 会把 recCtx 置空
    var iso = recCtx.iso;
    var day = recCtx.day;
    var singleId = recCtx.singleId;
    var singleName = recCtx.singleName || '';
    var rows = readRecRows();
    var old = state.logs[iso];
    var legacyCardio = old && Array.isArray(old.cardio) ? old.cardio : [];

    if (singleId) {
      // 单动作模式：只替换这一个动作的记录，其它动作与旧版有氧原样保留
      var row = rows[0];
      var valid = !!(row && (row.sets > 0 || row.minutes > 0));
      var oldItems = (old && old.items) || [];
      var had = oldItems.some(function (r) { return r.id === singleId; });
      if (!valid && !had) {
        toast('没有可保存的内容：请填组数，或给有氧动作填时长');
        return;
      }
      var kept = oldItems.filter(function (r) { return r.id !== singleId; });
      if (valid) kept.push(row);
      if (!kept.length && !legacyCardio.length) {
        delete state.logs[iso];
      } else {
        var recS = { day: day, items: kept };
        if (legacyCardio.length) recS.cardio = legacyCardio;
        state.logs[iso] = recS;
      }
      var nm = (row && row.name) || singleName;
      persist(true);
      closeRecord();
      renderPlan();
      if ($('#pageHistory').classList.contains('active')) renderHistory();
      toast(valid ? '已保存「' + nm + '」的记录' : '已清除「' + nm + '」的记录', 'ok');
      return;
    }

    var items = rows.filter(function (r) { return r.sets > 0 || r.minutes > 0; });
    if (!items.length && !legacyCardio.length) {
      toast('没有可保存的内容：请填组数，或给有氧动作填时长');
      return;
    }
    var rec = { day: day, items: items };
    if (legacyCardio.length) rec.cardio = legacyCardio;   // 旧版有氧数据保留，不因保存而丢
    state.logs[iso] = rec;
    persist(true);
    closeRecord();
    renderPlan();
    if ($('#pageHistory').classList.contains('active')) renderHistory();
    var sets = 0, mins = cardioTotal(legacyCardio), strengthCnt = 0;
    items.forEach(function (r) {
      if (r.minutes > 0) mins += r.minutes;
      else { sets += r.sets; strengthCnt++; }
    });
    var msg = [];
    if (strengthCnt) msg.push(strengthCnt + ' 个动作 / ' + sets + ' 组');
    if (mins) msg.push('有氧 ' + mins + ' 分钟');
    toast('已保存 ' + day + ' 的记录：' + msg.join(' · '), 'ok');
  }

  function deleteRecord() {
    if (!recCtx) return;
    var iso = recCtx.iso;
    var singleId = recCtx.singleId;
    var singleName = recCtx.singleName || '';
    if (singleId) {
      // 单动作模式：只删这一个动作的记录
      var old = state.logs[iso];
      if (!old) { closeRecord(); return; }
      var kept = (old.items || []).filter(function (r) { return r.id !== singleId; });
      var legacy = Array.isArray(old.cardio) ? old.cardio : [];
      if (!kept.length && !legacy.length) {
        delete state.logs[iso];
      } else {
        var recD = { day: old.day, items: kept };
        if (legacy.length) recD.cardio = legacy;
        state.logs[iso] = recD;
      }
      persist(true);
      closeRecord();
      renderPlan();
      if ($('#pageHistory').classList.contains('active')) renderHistory();
      toast('已删除「' + singleName + '」的记录');
      return;
    }
    delete state.logs[iso];
    persist(true);
    closeRecord();
    renderPlan();
    if ($('#pageHistory').classList.contains('active')) renderHistory();
    toast('已删除该日记录');
  }

  /* ==================================================== 拖拽（鼠标 + 触摸） */
  var dnd = null;
  var justDragged = false;

  /* 投放目标判定：先用几何位置（指针落在某一天列里就算那天），
     比 elementFromPoint 稳——不会被浮层、吸顶头、内部滚动干扰 */
  function dropZoneAt(x, y) {
    var cols = $$('#weekBoard .day-col');
    for (var i = 0; i < cols.length; i++) {
      var r = cols[i].getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        var drop = cols[i].querySelector('.day-drop');
        if (drop) return drop;
      }
    }
    var pool = $('#poolStrip');
    if (pool) {
      var pr = pool.getBoundingClientRect();
      if (x >= pr.left - 60 && x <= pr.right + 60 && y >= pr.top - 20 && y <= pr.bottom + 20) {
        return pool;
      }
    }
    // 兜底：DOM 命中
    var node = document.elementFromPoint(x, y);
    while (node && node !== document.body) {
      if (node.dataset && node.dataset.drop) return node;
      node = node.parentNode;
    }
    return null;
  }

  function clearZoneHover() {
    $$('.drop-over').forEach(function (n) { n.classList.remove('drop-over'); });
  }

  function dndCleanup() {
    window.removeEventListener('pointermove', dndMove);
    window.removeEventListener('pointerup', dndUp);
    window.removeEventListener('pointercancel', dndCancel);
    if (dnd && dnd.timer) clearTimeout(dnd.timer);
    if (dnd && dnd.card) {
      dnd.card.classList.remove('dragging');
      dnd.card.classList.remove('drag-armed');
    }
    if (dnd && dnd.ghost && dnd.ghost.parentNode) dnd.ghost.parentNode.removeChild(dnd.ghost);
    document.body.classList.remove('dnd-on');
    clearZoneHover();
    dnd = null;
  }

  function dndBegin(e) {
    dnd.active = true;
    if (dnd.timer) { clearTimeout(dnd.timer); dnd.timer = null; }
    dnd.card.classList.remove('drag-armed');
    var g = dnd.card.cloneNode(true);
    g.className = 'mini-ex drag-ghost';
    g.style.width = dnd.card.offsetWidth + 'px';
    g.style.left = (e.clientX + 12) + 'px';
    g.style.top = (e.clientY - 26) + 'px';
    document.body.appendChild(g);
    dnd.ghost = g;
    dnd.card.classList.add('dragging');
    document.body.classList.add('dnd-on');
  }

  function dndMove(e) {
    if (!dnd) return;
    if (!dnd.active) {
      var dx = Math.abs(e.clientX - dnd.sx);
      var dy = Math.abs(e.clientY - dnd.sy);
      if (dnd.needsHold && !dnd.armed) {
        // 触摸端还没长按就滑了 → 这是页面滚动，不是拖拽，直接放弃
        if (dx + dy > 9) dndCleanup();
        return;
      }
      if (dx + dy < 9) return;
      dndBegin(e);
    }
    e.preventDefault();
    if (dnd.ghost) {
      dnd.ghost.style.left = (e.clientX + 12) + 'px';
      dnd.ghost.style.top = (e.clientY - 26) + 'px';
    }
    var z = dropZoneAt(e.clientX, e.clientY);
    clearZoneHover();
    if (z) z.classList.add('drop-over');
    dnd.zone = z;

    // 拖到周计划区域上下边缘时自动滚动画布，这样"看不到的天"也能拖过去
    var board = $('#weekBoard');
    if (board && board.scrollHeight > board.clientHeight + 4) {
      var b = board.getBoundingClientRect();
      var edge = 72;
      if (e.clientY > b.bottom - edge && e.clientY < b.bottom + 40) board.scrollTop += 16;
      else if (e.clientY < b.top + edge && e.clientY > b.top - 40) board.scrollTop -= 16;
    }
  }

  function dndUp() {
    if (!dnd) return;
    var moved = dnd.active;
    var zone = dnd.zone;
    var id = dnd.id, from = dnd.from;
    dndCleanup();
    if (moved) {
      justDragged = true;
      setTimeout(function () { justDragged = false; }, 60);
      if (zone) moveItem(id, from, zone.dataset.drop);
    }
  }

  function dndCancel() { dndCleanup(); }

  function bindCardDrag(card, it, from) {
    card.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('button')) return;        // 按钮不触发拖动

      var touch = e.pointerType !== 'mouse';
      dnd = {
        id: it.id, from: from, sx: e.clientX, sy: e.clientY,
        active: false, card: card, ghost: null, zone: null,
        // 触摸端要长按才能拖：否则竖直方向的手势会被页面滚动抢走（pointercancel），
        // 表现就是"只有横向先蹭一下的那几张能拖"
        needsHold: touch, armed: !touch, timer: null
      };

      if (touch) {
        dnd.timer = setTimeout(function () {
          if (!dnd || dnd.card !== card) return;
          dnd.armed = true;
          card.classList.add('drag-armed');
        }, 260);
      }

      window.addEventListener('pointermove', dndMove, { passive: false });
      window.addEventListener('pointerup', dndUp);
      window.addEventListener('pointercancel', dndCancel);
    });

    // 长按后禁止页面跟着滚（pointer events 拿不到 touch-action，需要这一步）
    card.addEventListener('touchmove', function (e) {
      if (dnd && dnd.card === card && dnd.armed) e.preventDefault();
    }, { passive: false });
  }

  /* —— 移动浮层：触摸端不依赖拖拽 —— */
  function closeMovePop() {
    var pop = $('#movePop');
    pop.hidden = true;
    clear(pop);
    document.removeEventListener('pointerdown', movePopOutside, true);
  }

  function movePopOutside(e) {
    var pop = $('#movePop');
    if (!pop.contains(e.target)) closeMovePop();
  }

  function openMovePop(it, from, anchor) {
    var pop = $('#movePop');
    clear(pop);
    pop.appendChild(el('div', 'pop-title', '把「' + it.name + '」移到'));
    var targets = [{ key: 'pool', label: '未分配池' }].concat(WEEK.map(function (d) {
      return { key: d, label: d };
    }));
    var wrap = el('div', 'pop-grid');
    targets.forEach(function (t) {
      var b = el('button', 'pop-item' + (t.key === from ? ' cur' : ''), t.label);
      b.type = 'button';
      if (t.key === from) b.disabled = true;
      b.addEventListener('click', function () {
        closeMovePop();
        moveItem(it.id, from, t.key);
      });
      wrap.appendChild(b);
    });
    pop.appendChild(wrap);

    pop.hidden = false;
    var r = anchor.getBoundingClientRect();
    var pw = pop.offsetWidth || 220, ph = pop.offsetHeight || 180;
    var left = Math.min(Math.max(8, r.left), window.innerWidth - pw - 8);
    var top = r.bottom + 6;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    setTimeout(function () {
      document.addEventListener('pointerdown', movePopOutside, true);
    }, 0);
  }

  /* —— 数据操作 —— */
  function togglePoolItem(ex) {
    var idx = -1;
    state.plan.pool.forEach(function (p, i) { if (p.id === ex.id) idx = i; });
    if (idx >= 0) state.plan.pool.splice(idx, 1);
    else state.plan.pool.push(planItem(ex));
    persist();
    renderPlan();
  }

  function removeFromPlan(id) {
    var p = state.plan;
    p.pool = p.pool.filter(function (x) { return x.id !== id; });
    WEEK.forEach(function (d) {
      p.days[d] = p.days[d].filter(function (x) { return x.id !== id; });
    });
    persist();
    renderPlan();
  }

  function moveItem(id, from, to) {
    if (!to || from === to) return;
    var p = state.plan;
    var item = null;
    function take(arr) {
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].id === id) { item = arr.splice(i, 1)[0]; return true; }
      }
      return false;
    }
    if (from === 'pool') take(p.pool);
    else if (p.days[from]) take(p.days[from]);
    if (!item) return;
    if (to === 'pool') {
      if (!p.pool.some(function (x) { return x.id === id; })) p.pool.push(item);
    } else if (p.days[to]) {
      if (!p.days[to].some(function (x) { return x.id === id; })) p.days[to].push(item);
      p.rest[to] = false;   // 有动作的日子不是休息日
    }
    persist();
    renderPlan();
  }

  /* —— 每日热身/放松建议：由当天动作的目标肌+协同肌推导 —— */
  function daySuggest(items) {
    var w = DATA.warmups;
    var mus = [], seenM = {};
    items.forEach(function (it) {
      var keys = [it.target].concat(it.secondary || []);
      keys.forEach(function (k) {
        if (k && !seenM[k]) { seenM[k] = 1; mus.push(k); }
      });
    });
    var warm = [], cool = [], seen = {};
    mus.forEach(function (k) {
      var m = w.muscles[k]; if (!m) return;
      (m.warmup || []).forEach(function (it) {
        if (!seen[it.name] && warm.length < 5) { seen[it.name] = 1; warm.push(it); }
      });
    });
    mus.forEach(function (k) {
      var m = w.muscles[k]; if (!m) return;
      (m.cooldown || []).forEach(function (it) {
        if (!seen[it.name] && cool.length < 4) { seen[it.name] = 1; cool.push(it); }
      });
    });
    var intensity = items.length >= 4 ? '高' : items.length >= 2 ? '中' : '低';
    return { warm: warm, cool: cool, iw: w.intensity[intensity], intensity: intensity };
  }

  /* —— 可拖动小卡片 —— */
  function openDetailById(id) {
    var full = DATA.exercises.filter(function (e) { return e.id === id; })[0];
    if (full) openModal(full);
  }

  function recSummaryText(rec) {
    if (!rec) return '';
    if (rec.minutes !== undefined && rec.sets === undefined) {
      return '已记 ' + (rec.minutes || 0) + ' 分钟';
    }
    return '已记 ' + (rec.sets || 0) + '组×' + (rec.reps || '?') + '个×' + (rec.weight || 0) + 'kg';
  }

  function miniCard(it, from) {
    var c = el('div', 'mini-ex');
    c.dataset.id = it.id;

    var img = el('img');
    img.loading = 'lazy';
    img.alt = it.name;
    img.title = '查看「' + it.name + '」动作详情';
    // 计划卡片同样只显示静态首帧：否则计划页上几十个 GIF 会让窗口持续重绘
    if (it.gif) watchGif(img, it.gif);
    img.addEventListener('click', function (e) {
      e.stopPropagation();
      if (justDragged) return;
      openDetailById(it.id);
    });
    c.appendChild(img);

    var info = el('div', 'mini-ex-info');
    info.appendChild(el('div', 'mini-ex-name', it.name));
    info.appendChild(el('div', 'mini-ex-sub', it.levelZh + ' · ' + it.mechanicZh));
    c.appendChild(info);

    // 卡片底部整行的「已记… / ＋记录」：点它单独记录/修改这个动作（不影响当天其它动作）
    if (from !== 'pool') {
      var dayIso = null;
      var days = weekDates();
      for (var i = 0; i < days.length; i++) {
        if (days[i].day === from) { dayIso = days[i].iso; break; }
      }
      var log = dayIso ? state.logs[dayIso] : null;
      var rec = null;
      if (log) rec = (log.items || []).filter(function (r) { return r.id === it.id; })[0] || null;

      var recBtn = el('button', 'mini-rec' + (rec ? ' on' : ''), rec ? recSummaryText(rec) : '＋记录');
      recBtn.type = 'button';
      recBtn.title = rec
        ? '单独修改「' + it.name + '」的训练记录'
        : '单独记录「' + it.name + '」';
      recBtn.setAttribute('aria-label', recBtn.title);
      recBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (dayIso) openRecord(dayIso, it.id);
      });
      c.appendChild(recBtn);
    }

    var mv = el('button', 'mini-ex-move', '⇄');
    mv.type = 'button';
    mv.title = '移动到其它日期';
    mv.setAttribute('aria-label', '移动');
    mv.addEventListener('click', function (e) {
      e.stopPropagation();
      openMovePop(it, from, mv);
    });
    c.appendChild(mv);

    var x = el('button', 'mini-ex-x', '×');
    x.type = 'button';
    x.title = '从计划中移除';
    x.addEventListener('click', function (e) {
      e.stopPropagation();
      removeFromPlan(it.id);
    });
    c.appendChild(x);

    c.addEventListener('click', function () {
      if (justDragged) return;
      openDetailById(it.id);
    });

    bindCardDrag(c, it, from);
    return c;
  }

  /* ==================================================== 渲染：训练计划 */
  function renderPlan() {
    if (!state.plan) return;
    var days = weekDates();

    var wl = $('#weekLabel');
    if (wl) wl.textContent = weekLabelText(days);

    var strip = $('#poolStrip');
    strip.innerHTML = '';
    strip.dataset.drop = 'pool';
    if (!state.plan.pool.length) {
      strip.appendChild(el('div', 'pool-empty',
        '尚无未分配动作 —— 在「锻炼说明」页点击动作卡右下角 ＋ 添加'));
    } else {
      state.plan.pool.forEach(function (it) { strip.appendChild(miniCard(it, 'pool')); });
    }

    renderConflictBanner();

    // 一键收起/展开按钮的文案跟随当前状态
    var fa = $('#btnFoldAll');
    if (fa) {
      var anyOpen = WEEK.some(function (d) {
        return (state.plan.days[d] || []).length && !state.collapsed[d];
      });
      fa.textContent = anyOpen ? '收起全部动作' : '展开全部动作';
    }

    var board = $('#weekBoard');
    board.innerHTML = '';

    // 这一周还没有计划：给一个「一键复制上周」的入口，省得重新拖一遍
    var prev = prevWeekWithPlan();
    var emptyHint = null;
    if (!planHasContent(state.plan)) {
      emptyHint = el('div', 'week-empty');
      emptyHint.appendChild(el('div', 'we-title', '这一周还没有训练计划'));
      if (prev) {
        var cb = el('button', 'btn primary week-empty-copy', '复制上周计划（' + prev.key.slice(5) + ' 那周）');
        cb.type = 'button';
        cb.addEventListener('click', copyPrevWeekPlan);
        emptyHint.appendChild(cb);
        emptyHint.appendChild(el('div', 'we-tip',
          '复制后可以照上周的计划微调：拖动动作、改组数重量、标休息日都行'));
      } else {
        emptyHint.appendChild(el('div', 'we-tip',
          '到「锻炼说明」选肌肉、点动作卡右下角 ＋ 添加，或在下方某一天点「复制」'));
      }
      board.appendChild(emptyHint);
    }

    days.forEach(function (info) { board.appendChild(dayColumn(info)); });

    // 工具栏按钮：没有可复制的上周计划时置灰
    var cp = $('#btnCopyPrev');
    if (cp) {
      cp.disabled = !prev;
      cp.title = prev ? '把 ' + prev.key + ' 那周的计划复制到这一周'
        : '还没有更早的一周计划可以复制';
    }

    // 待选池变了（移除 / 移入某天 / 清空 / 复制计划…），同步「看动作」卡片的勾选状态
    syncAddButtons();
  }

  /* 复制最近一周（上周）的计划到当前查看的这一周 */
  function copyPrevWeekPlan() {
    var prev = prevWeekWithPlan();
    if (!prev) {
      toast('还没有可复制的历史计划：先排好一周，以后就能一键复制了', 'warn');
      return;
    }
    if (planHasContent(state.plan) && !confirm('这一周已经有计划了，复制会覆盖它（记录不受影响），继续？')) {
      return;
    }
    var clone = clonePlan(prev.plan);
    // 未分配池是"待排的动作"，不跟着复制，免得重复
    clone.pool = state.plan.pool || [];
    state.plan = clone;
    commitWeekPlan();
    persist();
    renderPlan();
    toast('已复制 ' + prev.key + ' 那周的计划，可以继续调整', 'ok');
    console.info('[Stronger] copy-plan from=' + prev.key + ' to=' + weekKey());
  }

  function dayColumn(info) {
    var p = state.plan;
    var day = info.day;
    var iso = info.iso;
    var items = p.days[day] || [];
    var log = state.logs[iso];
    var col = el('div', 'day-col');
    col.dataset.day = day;
    if (dayConflictMark(day)) col.classList.add('has-conflict');
    if (info.iso === fmtDate(todayDate())) col.classList.add('is-today');

    var head = el('div', 'day-head');
    var nameBox = el('div', 'day-name-box');
    nameBox.appendChild(el('span', 'day-name', day));
    nameBox.appendChild(el('span', 'day-date',
      (info.date.getMonth() + 1) + '/' + info.date.getDate()));
    if (items.length) {
      nameBox.appendChild(el('span', 'day-caret', state.collapsed[day] ? '▸' : '▾'));
    }
    head.appendChild(nameBox);

    // 记录按钮：休息日也能记（比如休息日只去慢跑），所以始终显示
    var rb = el('button', 'rec-btn' + (log ? ' on' : ''), log ? '已记录 ✓' : '记录');
    rb.type = 'button';
    rb.title = log ? '修改这一天的组数 / 重量 / 有氧' : '记录这一天的组数 / 重量 / 有氧';
    rb.addEventListener('click', function () { openRecord(iso); });

    if (p.rest[day]) {
      head.appendChild(el('span', 'rest-badge', '🛌 休息'));
      head.appendChild(rb);
      var un = el('button', 'rest-btn', '取消');
      un.type = 'button';
      un.addEventListener('click', function () {
        p.rest[day] = false; persist(); renderPlan();
      });
      head.appendChild(un);
    } else {
      head.appendChild(rb);
      if (!items.length) {
        var b = el('button', 'rest-btn', '休息');
        b.type = 'button';
        b.title = '标为休息日';
        b.addEventListener('click', function () {
          p.rest[day] = true; persist(); renderPlan();
        });
        head.appendChild(b);
      } else {
        head.appendChild(el('span', 'day-count', items.length + ' 个'));
      }
    }
    col.appendChild(head);

    // 点日期标题整行也能折叠（比小按钮好点得多）
    head.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;   // 记录/休息 按钮各自处理
      if (!items.length) return;
      state.collapsed[day] = !state.collapsed[day];
      renderPlan();
      console.info('[Stronger] fold ' + day + '=' + state.collapsed[day]);
    });

    // 折叠按钮：避免周一/周二放满动作后，往下滑很久才看到后面的天
    var isCollapsed = !!state.collapsed[day];
    if (items.length) {
      var fold = el('button', 'day-fold' + (isCollapsed ? ' collapsed' : ''),
        isCollapsed ? '▸ 展开 ' + items.length + ' 个动作' : '▾ 收起动作');
      fold.type = 'button';
      fold.title = isCollapsed ? '展开这一天的动作' : '收起这一天的动作';
      fold.addEventListener('click', function (e) {
        e.stopPropagation();
        state.collapsed[day] = !state.collapsed[day];
        renderPlan();
        console.info('[Stronger] fold ' + day + '=' + state.collapsed[day]);
      });
      col.appendChild(fold);
    }
    if (isCollapsed) col.classList.add('is-collapsed');

    if (log) {
      var sets = 0, vol = 0;
      var sItems = strengthItemsOf(log);
      sItems.forEach(function (r) { sets += r.sets; vol += volumeOf(r); });
      var mins = logCardioMinutes(log);
      var bits = [];
      if (sItems.length) {
        bits.push(sItems.length + ' 个动作');
        bits.push(sets + ' 组');
        if (vol > 0) bits.push(Math.round(vol) + 'kg');
      }
      if (mins > 0) bits.push('有氧 ' + mins + ' 分钟');
      var sum = el('div', 'day-log-sum');
      sum.appendChild(el('span', 'dls-ok', '✓'));
      sum.appendChild(el('span', null, bits.join(' · ')));
      col.appendChild(sum);
    }

    var drop = el('div', 'day-drop');
    drop.dataset.drop = day;
    if (p.rest[day]) {
      drop.appendChild(el('div', 'day-empty', '🛌 今日休息，恢复训练可拖入动作'));
    } else if (!items.length) {
      drop.appendChild(el('div', 'day-empty', '拖动动作到这里'));
    } else if (isCollapsed) {
      // 折叠时仍保留放置区，只是不铺开卡片
      drop.classList.add('drop-mini');
      drop.appendChild(el('div', 'day-empty',
        '已收起 ' + items.length + ' 个动作 · 仍可拖到这里加入'));
    } else {
      items.forEach(function (it) { drop.appendChild(miniCard(it, day)); });
    }
    col.appendChild(drop);

    // 建议热身 / 放松：随当天动作联动
    var s = daySuggest(items);
    var wc = el('div', 'day-wc');
    if (!items.length) {
      wc.appendChild(el('div', 'wc-line dim', (p.rest[day] ? '休息日无需热身' : '拖入动作后生成建议')));
    } else {
      wc.appendChild(el('div', 'wc-tag', '强度：' + s.intensity));
      wc.appendChild(el('div', 'wc-title', '建议热身动作'));
      s.warm.forEach(function (it) {
        wc.appendChild(el('div', 'wc-line', it.name + '｜' + it.desc));
      });
      if (s.iw) wc.appendChild(el('div', 'wc-line dim', '热身约 ' + s.iw.warmupTotal));
      wc.appendChild(el('div', 'wc-title', '放松与拉伸'));
      s.cool.forEach(function (it) {
        wc.appendChild(el('div', 'wc-line', it.name + '｜' + it.desc));
      });
    }
    col.appendChild(wc);
    return col;
  }

  /* ==================================================== 渲染：运动历史 */
  function renderHistory() {
    var y = state.histY, m = state.histM;
    $('#calTitle').textContent = y + '年' + (m + 1) + '月';

    var week = $('#calWeek');
    if (!week.childNodes.length) {
      WEEK_SHORT.forEach(function (t) { week.appendChild(el('span', 'cw', t)); });
    }

    var grid = $('#calGrid');
    clear(grid);
    var first = new Date(y, m, 1);
    var lead = weekdayIndex(first);
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var todayIso = fmtDate(todayDate());

    for (var i = 0; i < lead; i++) grid.appendChild(el('div', 'cal-cell blank'));

    for (var d = 1; d <= daysInMonth; d++) {
      (function (d) {
        var dt = new Date(y, m, d);
        var iso = fmtDate(dt);
        var log = state.logs[iso];
        var cell = el('button', 'cal-cell' + (log ? ' has' : '') +
          (iso === state.histDate ? ' sel' : '') +
          (iso === todayIso ? ' today' : ''));
        cell.type = 'button';
        cell.dataset.date = iso;
        cell.appendChild(el('span', 'cd', String(d)));
        if (log) {
          var sets = 0;
          strengthItemsOf(log).forEach(function (r) { sets += r.sets; });
          var mins = logCardioMinutes(log);
          var tag = sets > 0 ? (sets + '组') : (mins > 0 ? (mins + '分') : '');
          if (tag) cell.appendChild(el('span', 'cs', tag));
        }
        cell.addEventListener('click', function () {
          state.histDate = iso;
          renderHistory();
          // 小屏上明细在日历下面，容易看不到；点完直接滚过去
          scrollToHistDetail();
        });
        grid.appendChild(cell);
      })(d);
    }

    // 补满整行，避免最后一行塌陷
    var rest = (7 - ((lead + daysInMonth) % 7)) % 7;
    for (var k = 0; k < rest; k++) grid.appendChild(el('div', 'cal-cell blank'));

    renderHistoryDetail();
    renderHistorySummary();
  }

  /* 把「选中那天的明细」滚到可视区（手机上日历占满一屏，不滚过去会以为没反应） */
  function scrollToHistDetail() {
    var head = $('#histHead');
    if (!head) return;
    var top = head.getBoundingClientRect().top + (window.pageYOffset || 0) - 8;
    if (top <= (window.pageYOffset || 0) + 4) return;      // 已经在上面，不用动
    try {
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    } catch (e) {
      window.scrollTo(0, Math.max(0, top));
    }
  }

  function renderHistoryDetail() {    var iso = state.histDate;
    var d = parseDate(iso) || todayDate();
    var log = state.logs[iso];
    var head = $('#histHead');
    var list = $('#histList');
    clear(head);
    clear(list);

    var title = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + dayNameOf(d);
    head.appendChild(el('b', null, title));

    var items = strengthItemsOf(log);
    var cardioRows = [];
    ((log && log.cardio) || []).forEach(function (c) { cardioRows.push({ name: c.type, minutes: c.minutes }); });
    cardioExerciseItemsOf(log).forEach(function (r) { cardioRows.push({ name: r.name, minutes: r.minutes }); });
    if (!items.length && !cardioRows.length) {
      head.appendChild(el('span', 'hh-empty', '尚未记录'));
      var es = el('div', 'empty-state');
      es.appendChild(el('div', 'big', '📅'));
      es.appendChild(el('p', null, '这一天还没有训练记录'));
      es.appendChild(el('p', null, '到「训练计划」页，点当天标题旁的「记录」即可填写组数、每组个数、重量与有氧时长'));
      list.appendChild(es);
      return;
    }

    var totalSets = 0, totalVol = 0;
    items.forEach(function (r) {
      totalSets += r.sets;
      totalVol += volumeOf(r);
    });
    var mins = logCardioMinutes(log);
    var bits = [];
    if (items.length) {
      bits.push(items.length + ' 个动作');
      bits.push(totalSets + ' 组');
      if (totalVol > 0) bits.push('总容量 ' + Math.round(totalVol) + ' kg');
    }
    if (mins > 0) bits.push('有氧 ' + mins + ' 分钟');
    head.appendChild(el('span', 'hh-sum', bits.join(' · ')));

    if (items.length) {
      var table = el('div', 'ht');
      var hrow = el('div', 'ht-row ht-head-row');
      hrow.appendChild(el('span', 'hc hc-name', '动作'));
      hrow.appendChild(el('span', 'hc hc-sets', '组数'));
      hrow.appendChild(el('span', 'hc hc-reps', '每组'));
      hrow.appendChild(el('span', 'hc hc-weight', '重量'));
      table.appendChild(hrow);

      items.forEach(function (r) {
        var row = el('div', 'ht-row');
        row.appendChild(el('span', 'hc hc-name', r.name));
        row.appendChild(el('span', 'hc hc-sets', r.sets + ' 组'));
        row.appendChild(el('span', 'hc hc-reps', (repsOf(r) ? repsOf(r) + ' 个' : '—')));
        row.appendChild(el('span', 'hc hc-weight',
          r.weight > 0 ? r.weight + ' kg' : '自重'));
        table.appendChild(row);
      });
      list.appendChild(table);
    }

    // 有氧（动作库里的有氧动作 + 旧版独立记录）：只显示名称 + 时长
    if (cardioRows.length) {
      var ct = el('div', 'ht ht-cardio');
      if (items.length) ct.appendChild(el('div', 'ht-sub-title', '有氧'));
      var chrow = el('div', 'ht-row ht-head-row');
      chrow.appendChild(el('span', 'hc hc-name', '有氧动作'));
      chrow.appendChild(el('span', 'hc hc-sets', '时长'));
      ct.appendChild(chrow);
      cardioRows.forEach(function (c) {
        var row = el('div', 'ht-row');
        row.appendChild(el('span', 'hc hc-name', c.name));
        row.appendChild(el('span', 'hc hc-sets', c.minutes + ' 分钟'));
        ct.appendChild(row);
      });
      list.appendChild(ct);
    }

    // 当月小结
    renderHistorySummary();
  }

  function renderHistorySummary() {
    var y = state.histY, m = state.histM;
    var count = 0, sets = 0, mins = 0;
    Object.keys(state.logs).forEach(function (iso) {
      var d = parseDate(iso);
      if (!d || d.getFullYear() !== y || d.getMonth() !== m) return;
      count++;
      strengthItemsOf(state.logs[iso]).forEach(function (r) { sets += r.sets; });
      mins += logCardioMinutes(state.logs[iso]);
    });
    $('#histSummary').textContent = count
      ? '本月练了 ' + count + ' 天 · 累计 ' + sets + ' 组' +
        (mins > 0 ? ' · 有氧 ' + mins + ' 分钟' : '')
      : '本月还没有记录';
  }

  /* ==================================================== 手机端：选肌肉 / 看动作 */
  function updateTabCount() {
    var n = $('#tabCount');
    if (!n) return;
    var c = state.results.length;
    n.textContent = c > 0 ? ' ' + c : '';
    n.classList.toggle('has', c > 0);
  }

  function setMTab(tab, scroll) {
    state.mTab = tab;
    var page = $('#pageTrain');
    if (page) page.dataset.mtab = tab;
    $$('#trainTabs .m-tab').forEach(function (b) {
      var on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (scroll !== false) {
      try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { window.scrollTo(0, 0); }
    }
  }

  /* ==================================================== 动作 */
  function toggleMuscle(key) {
    if (state.selected.has(key)) state.selected.delete(key);
    else state.selected.add(key);
    state.shown = 0;
    refresh();
    resetListScroll();

    // 手机上：选完肌肉自动切到「看动作」；
    // 但把肌肉全部取消时不再强行跳回「选肌肉」——留在看动作页直接浏览全部动作
    if (isPhone()) {
      if (state.selected.size && state.mTab !== 'actions') setMTab('actions');
    }
  }

  function refresh() {
    updateFigureState();
    renderChips();
    state.results = applyFilters(computeMatches());
    // 结果变了先只渲染第一屏，剩下的滚动到底部自动加载
    if (!state.shown || state.shown < pageSize()) state.shown = pageSize();
    renderResults();
    updateTabCount();
  }

  function switchPage(page) {
    $$('.rail-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.page === page);
    });
    $('#pageTrain').classList.toggle('active', page === 'train');
    $('#pagePlan').classList.toggle('active', page === 'plan');
    $('#pageHistory').classList.toggle('active', page === 'history');
    // 计划页是"上固定池 + 下周计划内滚"，整页不再滚动
    document.body.classList.toggle('page-plan-active', page === 'plan');
    // 告诉 3D 按需重绘：从别的页回来时补一帧（不可见时它自己会完全停下）
    try { window.dispatchEvent(new Event('stronger:page')); } catch (e) {}
    if (page === 'history') renderHistory();
    if (page === 'plan') renderPlan();
    try { window.scrollTo(0, 0); } catch (e) {}
    // 安卓端靠 logcat 断言页面切换（WebView 内容对 uiautomator 不可见）
    try { console.info('[Stronger] page=' + page); } catch (e) {}
  }

  /* ==================================================== 启动 */
  function loadJSON(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' -> ' + r.status);
      return r.json();
    });
  }

  function hydrate(data) {
    if (!data) {
      state.plans = {};
      loadWeekPlan();
      state.logs = {};
      return false;
    }
    state.plans = {};
    if (data.plans && typeof data.plans === 'object') {
      Object.keys(data.plans).forEach(function (k) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
        var p = normalizePlan(data.plans[k]);
        if (p && planHasContent(p)) state.plans[k] = p;
      });
    }
    // 老数据（v3 及以前）只有一套计划：当作「本周」的计划
    var legacy = normalizePlan(data.plan);
    if (legacy && planHasContent(legacy) && !Object.keys(state.plans).length) {
      state.plans[weekKey()] = legacy;
    }
    loadWeekPlan();
    state.logs = normalizeLogs(data.logs);
    return true;
  }

  function init() {
    state.plans = {};
    loadWeekPlan();
    var t = todayDate();
    state.histY = t.getFullYear();
    state.histM = t.getMonth();
    state.histDate = fmtDate(t);

    Promise.all([
      loadJSON('assets/data/muscles.json'),
      loadJSON('assets/data/exercises.json'),
      loadJSON('assets/data/warmups.json'),
      fetchFig('ant'),
      loadJSON('assets/data/licenses.json').catch(function () { return null; })
    ]).then(function (res) {
      DATA.muscles = res[0];
      DATA.exercises = res[1];
      DATA.warmups = res[2];
      DATA.licenses = res[4] || null;
      figCache.ant = res[3];

      DATA.muscles.forEach(function (m) { muscleIndex[m.key] = m; });
      $('#statMuscle').textContent = DATA.muscles.length;
      $('#statEx').textContent = DATA.exercises.length;

      buildFigure3D();
      $('#btnFlip').addEventListener('click', function () {
        if (use3D && window.Figure3D) {
          Figure3D.rotateTo(Figure3D.getDeg() + 180);
        } else {
          flip180();
        }
      });

      $$('.rail-btn').forEach(function (b) {
        b.addEventListener('click', function () { switchPage(b.dataset.page); });
      });

      $('#btnClear').addEventListener('click', function () {
        state.selected.clear();
        state.shown = 0;
        refresh();
        if (isPhone()) setMTab('muscle', false);
      });
      // 搜索：节流 160ms，避免每敲一个字就把整页卡片重建一遍
      var searchTimer = null;
      $('#fSearch').addEventListener('input', function (e) {
        var q = e.target.value;
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(function () {
          searchTimer = null;
          if (state.filters.q === q) return;
          state.filters.q = q;
          state.shown = 0;
          refresh();
        }, 160);
      });

      renderFilterChips();

      // 手机端页签：选肌肉 / 看动作
      $('#trainTabs').addEventListener('click', function (e) {
        var b = e.target.closest('.m-tab');
        if (!b) return;
        setMTab(b.dataset.tab === 'actions' ? 'actions' : 'muscle');
      });
      $('#btnPickMuscle').addEventListener('click', function () {
        setMTab('muscle');
      });

      // 无限滚动：滚到接近底部自动加载下一批
      var loadTick = false;
      function onScrollMaybeLoad() {
        if (loadTick) return;
        loadTick = true;
        (window.requestAnimationFrame || function (f) { setTimeout(f, 16); })(function () {
          loadTick = false;
          maybeLoadMore();
        });
      }
      window.addEventListener('scroll', onScrollMaybeLoad, { passive: true });
      var listEl = $('#exerciseList');
      if (listEl) listEl.addEventListener('scroll', onScrollMaybeLoad, { passive: true });

      // 屏幕宽度跨过 700px（横竖屏切换 / 平板分屏）时按新的每屏条数重排
      var lastPhone = isPhone();
      var resizeTimer = null;
      window.addEventListener('resize', function () {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          var now = isPhone();
          if (now !== lastPhone) {
            lastPhone = now;
            state.shown = pageSize();
            renderResults();
            setMTab(now ? state.mTab : 'muscle', false);
            positionLabels();
          }
        }, 200);
      });

      // 计划：批量添加推荐动作（基于当前选择）
      $('#btnAutoFill').addEventListener('click', function () {
        if (!state.selected.size) { toast('先在「锻炼说明」里选肌肉'); return; }
        var picks = computeMatches().slice(0, 8);
        picks.forEach(function (ex) {
          if (!inPool(ex.id)) state.plan.pool.push(planItem(ex));
        });
        persist();
        renderPlan();
        switchPage('plan');
        toast('已添加 ' + picks.length + ' 个推荐动作到未分配池', 'ok');
      });
      $('#btnClearPlan').addEventListener('click', function () {        if (!confirm('清空整个周计划？已记录的历史数据不会删除。')) return;
        state.plan = emptyPlan();
        persist();
        renderPlan();
        toast('周计划已清空');
      });

      // 一键复制上周计划
      $('#btnCopyPrev').addEventListener('click', copyPrevWeekPlan);

      // 一键收起 / 展开所有天的动作
      $('#btnFoldAll').addEventListener('click', function () {
        var anyOpen = WEEK.some(function (d) {
          return (state.plan.days[d] || []).length && !state.collapsed[d];
        });
        WEEK.forEach(function (d) {
          if ((state.plan.days[d] || []).length) state.collapsed[d] = anyOpen;
        });
        renderPlan();
        toast(anyOpen ? '已收起所有天的动作' : '已展开所有天的动作');
        console.info('[Stronger] fold-all -> ' + (anyOpen ? 'collapsed' : 'expanded'));
      });

      // 周切换：每周有自己的一份计划，切换时先存好当前这周，再载入目标周
      function switchWeek(offset) {
        commitWeekPlan();
        state.weekOffset = offset;
        loadWeekPlan();
        renderPlan();
        console.info('[Stronger] week=' + weekKey() + ' offset=' + state.weekOffset +
          ' planned=' + (planHasContent(state.plan) ? 'yes' : 'no'));
      }
      $('#weekPrev').addEventListener('click', function () {
        switchWeek(state.weekOffset - 1);
      });
      $('#weekNext').addEventListener('click', function () {
        switchWeek(state.weekOffset + 1);
      });
      $('#weekToday').addEventListener('click', function () {
        switchWeek(0);
      });

      // 记录弹窗
      $('#recSave').addEventListener('click', saveRecord);
      $('#recDel').addEventListener('click', function () {
        if (!recCtx) return;
        if (!confirm('删除 ' + recCtx.iso + ' 的训练记录？')) return;
        deleteRecord();
      });
      $$('#recModal [data-close-rec]').forEach(function (b) {
        b.addEventListener('click', closeRecord);
      });
      $('#recList').addEventListener('input', function (e) {
        if (e.target && (e.target.classList.contains('rec-sets') ||
            e.target.classList.contains('rec-reps') ||
            e.target.classList.contains('rec-minutes') ||
            e.target.classList.contains('rec-weight'))) {
          updateRecTotal();
        }
      });

      // 历史页日历
      $('#calPrev').addEventListener('click', function () {
        state.histM--;
        if (state.histM < 0) { state.histM = 11; state.histY--; }
        renderHistory();
      });
      $('#calNext').addEventListener('click', function () {
        state.histM++;
        if (state.histM > 11) { state.histM = 0; state.histY++; }
        renderHistory();
      });
      $('#calToday').addEventListener('click', function () {
        var n = todayDate();
        state.histY = n.getFullYear();
        state.histM = n.getMonth();
        state.histDate = fmtDate(n);
        renderHistory();
      });

      $$('#modal [data-close]').forEach(function (b) {
        b.addEventListener('click', closeModal);
      });
      $('#btnAbout').addEventListener('click', openAbout);
      $$('#aboutModal [data-close-about]').forEach(function (b) {
        b.addEventListener('click', closeAbout);
      });
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        if (!$('#movePop').hidden) { closeMovePop(); return; }
        if (!$('#aboutModal').hidden) { closeAbout(); return; }
        if (!$('#recModal').hidden) { closeRecord(); return; }
        if (!$('#modal').hidden) closeModal();
      });

      // 安卓返回键：先关弹层，再交给原生决定是否退出
      window.__strongerBack = function () {
        if (!$('#movePop').hidden) { closeMovePop(); return true; }
        if (!$('#aboutModal').hidden) { closeAbout(); return true; }
        if (!$('#recModal').hidden) { closeRecord(); return true; }
        if (!$('#modal').hidden) { closeModal(); return true; }
        if (!$('#pageTrain').classList.contains('active')) {
          switchPage('train');
          return true;
        }
        return false;
      };

      // 切后台 / 关页面前把防抖中的改动立刻落盘，避免丢数据
      function flushSave() {
        if (saveTimer) persist(true);
      }
      window.addEventListener('pagehide', flushSave);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') flushSave();
      });

      // 先渲染空状态，再异步灌入本地数据（服务器/原生文件读取是异步的）
      refresh();
      renderPlan();
      renderHistory();

      StrongerStore.load().then(function (r) {
        var had = hydrate(r && r.data);
        renderPlan();
        if ($('#pageHistory').classList.contains('active')) renderHistory();
        if (had && r.migrated) {
          toast('已把旧的周计划迁移到新存储格式', 'ok');
        }
        if (r && r.backend) {
          var b = r.backend === 'native' ? '安卓本地私有目录'
            : r.backend === 'http' ? '项目文件 assets/data/state.json'
              : '浏览器 localStorage';
          console.info('[Stronger] 数据存储位置：' + b);
        }
        // 启动完成标记：安卓端会在 logcat 里等这一行
        try {
          console.info('[Stronger] ready version=' + APP_VERSION +
            ' muscles=' + DATA.muscles.length +
            ' exercises=' + DATA.exercises.length +
            ' logs=' + Object.keys(state.logs).length +
            ' backend=' + (r && r.backend ? r.backend : 'unknown'));
        } catch (e) {}
      }).catch(function (err) {
        console.error('本地数据读取失败', err);
        toast('本地数据读取失败，已使用空白计划', 'warn');
      });
    }).catch(function (err) {
      var list = $('#exerciseList');
      list.innerHTML = '';
      var es = el('div', 'empty-state');
      es.appendChild(el('div', 'big', '⚠'));
      es.appendChild(el('p', null, '数据加载失败：' + err.message));
      es.appendChild(el('p', null,
        '请确认通过本地服务器打开（例如双击「启动本地服务.cmd」），'
        + '而不是直接双击 index.html。'));
      list.appendChild(es);
      console.error(err);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

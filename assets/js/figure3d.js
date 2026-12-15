/* ============================================================================
 * figure3d.js — 3D 人体（真实 OBJ 解剖模型 · v5）
 *
 *  形体：assets/models/body.bin（由 3d66 OBJ 转换：61 万顶点 / 122 万三角面，
 *        已归一化到身高 1.90，脚底 y=0，含预计算法线）
 *  肌肉：assets/models/muscles.json（scripts/place_muscles.py 把 21 组肌肉的
 *        47 个肌腹锚点吸附到该模型表面，含 outward 法线）
 *        每片肌腹是贴合体表的浅穹顶 + 深色包边，选中变红
 *  交互：只绕纵轴左右 360° 旋转；点肌腹或标签选择
 * ==========================================================================*/
(function () {
  'use strict';

  var MUSCLE = 0xaebdd4;      // 肌腹：冷灰蓝，覆在白色雕塑上清晰可分
  var SEAM = 0x5d6878;
  var HOT = 0xff4f52;

  var ZH = {
    deltoids: '三角肌', pectorals: '胸大肌', biceps: '肱二头肌', triceps: '肱三头肌',
    forearms: '前臂肌群', abs: '腹直肌', obliques: '腹斜肌', quads: '股四头肌',
    hamstrings: '腘绳肌', glutes: '臀大肌', lats: '背阔肌', traps: '斜方肌',
    upper_back: '上背部', rhomboids: '菱形肌', rotator_cuff: '肩袖',
    adductors: '内收肌', abductors: '外展肌', hip_flexors: '髋屈肌',
    serratus: '前锯肌', sternocleidomastoid: '胸锁乳突肌'
  };

  var state = null;

  function mount(host, opts) {
    if (!window.THREE) return false;
    var W = host.clientWidth, H = host.clientHeight;
    if (!W || !H) return false;

    var canvas;
    try {
      canvas = document.createElement('canvas');
      canvas.className = 'fig3d-canvas';
      if (!(canvas.getContext('webgl2') || canvas.getContext('webgl'))) return false;
    } catch (e) { return false; }

    host.innerHTML = '';
    host.appendChild(canvas);

    var tip = document.createElement('div');
    tip.className = 'fig3d-tip';
    tip.textContent = '正在加载 3D 模型…';
    host.appendChild(tip);

    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 100);
    var BODY_H = 1.95, BODY_W = 1.02;
    var camTargetY = 0.95;

    function fitCamera(w, h) {
      var vFov = camera.fov * Math.PI / 180, aspect = w / h;
      var distV = (BODY_H / 2) / Math.tan(vFov / 2);
      var hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      var distH = (BODY_W / 2) / Math.tan(hFov / 2);
      var d = Math.max(distV, distH) * 1.04;
      camera.position.set(0, camTargetY, d);
      camera.lookAt(0, camTargetY, 0);
      camera.updateProjectionMatrix();
    }
    fitCamera(W, H);

    /* 雕塑感布光：主光 + 侧补光 + 背轮廓光 */
    scene.add(new THREE.HemisphereLight(0xffffff, 0x6f7a89, 1.05));
    scene.add(new THREE.AmbientLight(0xffffff, 0.22));
    var key = new THREE.DirectionalLight(0xffffff, 1.45);
    key.position.set(1.5, 2.6, 2.6); scene.add(key);
    var side = new THREE.DirectionalLight(0xd9e5f7, 0.45);
    side.position.set(-2.6, 1.2, 0.8); scene.add(side);
    var rim = new THREE.DirectionalLight(0xffffff, 0.8);
    rim.position.set(-0.7, 1.6, -2.8); scene.add(rim);

    var root = new THREE.Group();
    scene.add(root);

    var drag = { on: false, x: 0, moved: false, targetY: 0, curY: 0 };
    var raycaster = new THREE.Raycaster();
    var ndc = new THREE.Vector2();
    var patches = [];
    var labelAnchors = [];
    var bodyMesh = null;
    var selectedSet = (opts && opts.selected) || new Set();

    /* ---------------- 交互（先绑定，模型到位前也可拖） ---------------- */
    canvas.addEventListener('pointerdown', function (e) {
      drag.on = true; drag.moved = false; drag.x = e.clientX;
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!drag.on) return;
      var dx = e.clientX - drag.x;
      if (Math.abs(dx) > 3) drag.moved = true;
      drag.x = e.clientX;
      drag.targetY += dx * 0.0085;
      requestRender();
      e.preventDefault();
    });
    function pickAt(e) {
      if (!e || !patches.length) return;
      var r = canvas.getBoundingClientRect();
      ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      var hits = raycaster.intersectObjects(patches.map(function (p) { return p.mesh; }), false);
      if (hits.length && opts && opts.onToggle) opts.onToggle(hits[0].object.userData.key);
    }
    function endDrag(e) {
      if (!drag.on) return;
      drag.on = false;
      canvas.classList.remove('dragging');
      if (!drag.moved) pickAt(e);
    }
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', function () { drag.on = false; canvas.classList.remove('dragging'); });
    canvas.addEventListener('pointerleave', function () {
      if (drag.on) { drag.on = false; canvas.classList.remove('dragging'); }
    });

    /* ---------------- 标签层 ---------------- */
    var layer = document.createElement('div');
    layer.className = 'fig-labels fig3d-labels';
    host.appendChild(layer);

    var v3 = new THREE.Vector3();
    function project(vec, w, h) {
      v3.copy(vec).project(camera);
      return { x: (v3.x * 0.5 + 0.5) * w, y: (-v3.y * 0.5 + 0.5) * h };
    }

    function updateLabels() {
      if (!labelAnchors.length) return;
      var r = canvas.getBoundingClientRect();
      var cursor = { l: -1e4, r: -1e4 };
      var items = labelAnchors.map(function (L) {
        var world = L.anchor.clone().applyMatrix4(root.matrixWorld);
        return { L: L, world: world, p: project(world, r.width, r.height) };
      }).sort(function (a, b) { return a.p.y - b.p.y; });

      items.forEach(function (it) {
        var L = it.L, world = it.world, p = it.p;
        var show = world.z > 0.02 && p.x > -60 && p.x < r.width + 60;
        L.chip.style.display = show ? '' : 'none';
        if (!show) return;
        var right = p.x >= r.width / 2;
        var k = right ? 'r' : 'l';
        var y = Math.max(p.y, cursor[k] + 23);
        cursor[k] = y;
        if (right) {
          L.chip.style.transform = 'translate(0, -50%)';
          L.chip.style.left = (p.x + 16).toFixed(1) + 'px';
        } else {
          L.chip.style.transform = 'translate(-100%, -50%)';
          L.chip.style.left = (p.x - 16).toFixed(1) + 'px';
        }
        L.chip.style.top = y.toFixed(1) + 'px';
      });
    }

    /* 按需渲染：只在"真的会变"的时候画一帧
     * —— 拖动中、惯性归位中、尺寸变化、模型/选中变化才重绘；
     * —— 页面不可见（切到计划/历史、切到后台）时完全停掉，不再空转烧 CPU。 */
    var rafId = null;
    var dirty = true;

    function visible() {
      if (document.hidden) return false;
      if (!host.offsetParent) return false;              // display:none（页签切走）
      var r = host.getBoundingClientRect();
      return r.width > 8 && r.height > 8;
    }

    function schedule() {
      if (rafId != null) return;
      if (!visible()) return;
      rafId = (window.requestAnimationFrame || function (f) { return setTimeout(function () { f(Date.now()); }, 16); })(tick);
    }

    function requestRender() {
      dirty = true;
      schedule();
    }

    // 调试钩子：只在排查性能/渲染问题时用
    try {
      window.__figDebug = function () {
        return {
          visible: visible(),
          rafId: rafId,
          dirty: dirty,
          hidden: document.hidden,
          hasOffsetParent: !!host.offsetParent,
          w: Math.round(host.getBoundingClientRect().width),
          h: Math.round(host.getBoundingClientRect().height),
          curY: drag.curY,
          targetY: drag.targetY
        };
      };
    } catch (e) {}

    function tick() {
      rafId = null;
      if (!visible()) return;                            // 不可见：直接停，等下次 requestRender
      drag.curY += (drag.targetY - drag.curY) * 0.14;
      if (Math.abs(drag.targetY - drag.curY) < 0.0005) drag.curY = drag.targetY;
      root.rotation.y = drag.curY;
      root.updateMatrixWorld(true);
      updateLabels();
      renderer.render(scene, camera);
      dirty = false;

      // 惯性还没归位 → 继续下一帧；否则停下等下一次交互
      if (Math.abs(drag.targetY - drag.curY) > 0.0005) schedule();
    }
    requestRender();

    // 页面切换 / 前后台切换 / 尺寸变化时重新按需渲染
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) requestRender();
    });
    window.addEventListener('stronger:page', function () { requestRender(); });

    function resize() {
      var w = host.clientWidth, h = host.clientHeight;
      if (!w || !h) return;
      camera.aspect = w / h;
      fitCamera(w, h);
      renderer.setSize(w, h, false);
      requestRender();
    }
    window.addEventListener('resize', resize);
    if (window.ResizeObserver) new ResizeObserver(resize).observe(host);

    /* ---------------- 载入模型 + 肌群 ---------------- */
    function parseMesh(buf) {
      var dv = new DataView(buf);
      var magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2),
                                      dv.getUint8(3), dv.getUint8(4));
      if (magic !== 'STRG2') throw new Error('模型格式不匹配: ' + magic);
      var nV = dv.getUint32(8, true), nI = dv.getUint32(12, true);
      var posOff = 16;
      var nrmOff = posOff + nV * 12;
      var idxOff = nrmOff + nV * 12;
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, posOff, nV * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(buf, nrmOff, nV * 3), 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, idxOff, nI), 1));
      geo.computeBoundingSphere();
      return geo;
    }

    var capGeo = null;
    var UP = new THREE.Vector3(0, 1, 0);

    function buildPatches(list) {
      var groups = {};

      list.forEach(function (d) {
        var geo = new THREE.BufferGeometry();
        var vv = [];
        d.v.forEach(function (p) { vv.push(p[0], p[1], p[2]); });
        geo.setAttribute('position', new THREE.Float32BufferAttribute(vv, 3));
        var ii = [];
        d.t.forEach(function (t) { ii.push(t[0], t[1], t[2]); });
        geo.setIndex(ii);
        geo.computeVertexNormals();

        var mat = new THREE.MeshStandardMaterial({
          color: MUSCLE, roughness: 0.82, metalness: 0.0,
          side: THREE.DoubleSide,
          polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3
        });
        var mesh = new THREE.Mesh(geo, mat);
        mesh.userData.key = d.key;
        root.add(mesh);

        patches.push({ key: d.key, mesh: mesh });

        var c = new THREE.Vector3(d.c[0], d.c[1], d.c[2]);
        var n = new THREE.Vector3(d.n[0], d.n[1], d.n[2]).normalize();

        if (!groups[d.key]) {
          var chip = document.createElement('div');
          chip.className = 'flab';
          chip.textContent = ZH[d.key] || d.key;
          chip.dataset.key = d.key;
          chip.addEventListener('click', function () {
            if (opts && opts.onToggle) opts.onToggle(d.key);
          });
          layer.appendChild(chip);
          groups[d.key] = { chip: chip, anchors: [] };
        }
        groups[d.key].anchors.push(c.clone().addScaledVector(n, 0.06));
      });

      Object.keys(groups).forEach(function (k, i) {
        var arr = groups[k].anchors;
        var wantLeft = (i % 2 === 1);
        var cand = arr.filter(function (a) { return wantLeft ? a.x < -0.001 : a.x > 0.001; });
        var pool = (cand.length ? cand : arr).slice();
        labelAnchors.push({ key: k, chip: groups[k].chip, anchor: pool[0].clone() });
      });

      sync(selectedSet);
    }

    function sync(sel) {
      selectedSet = sel;
      patches.forEach(function (p) {
        var on = sel.has(p.key);
        p.mesh.material.color.setHex(on ? HOT : MUSCLE);
        p.mesh.material.emissive.setHex(on ? 0x350000 : 0x000000);
      });
      labelAnchors.forEach(function (L) {
        L.chip.classList.toggle('on', sel.has(L.key));
      });
      requestRender();
    }

    Promise.all([
      fetch('assets/models/body.bin').then(function (r) {
        if (!r.ok) throw new Error('body.bin HTTP ' + r.status);
        return r.arrayBuffer();
      }),
      fetch('assets/models/muscles.json').then(function (r) {
        if (!r.ok) throw new Error('muscles.json HTTP ' + r.status);
        return r.json();
      })
    ]).then(function (res) {
      var geo = parseMesh(res[0]);
      bodyMesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.86, metalness: 0.0
      }));
      root.add(bodyMesh);
      buildPatches(res[1].patches || []);
      tip.style.display = 'none';
      host.classList.add('has-3d');
      requestRender();
    }).catch(function (err) {
      console.error('3D 模型加载失败', err);
      tip.textContent = '模型加载失败：' + err.message;
      tip.classList.add('err');
    });

    state = {
      patches: patches,
      labels: labelAnchors,
      sync: sync,
      redraw: requestRender,
      rotateTo: function (deg) { drag.targetY = deg * Math.PI / 180; requestRender(); },
      getDeg: function () { return drag.targetY * 180 / Math.PI; },
      dispose: function () { if (rafId != null) cancelAnimationFrame(rafId); window.removeEventListener('resize', resize); }
    };

    host.classList.add('has-3d');
    return true;
  }

  window.Figure3D = {
    mount: mount,
    sync: function (sel) { if (state && state.sync) state.sync(sel); },
    rotateTo: function (d) { if (state && state.rotateTo) state.rotateTo(d); },
    getDeg: function () { return state && state.getDeg ? state.getDeg() : 0; },
    isMounted: function () { return !!state; }
  };
})();

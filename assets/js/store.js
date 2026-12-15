/* ============================================================================
 * store.js — 本地持久化（唯一数据出口，全部离线，不产生任何网络上传）
 *
 * 三种后端，优先级从高到低：
 *   1. native  —— 安卓 App 内嵌 JS 桥（window.StrongerNative），写入应用私有目录
 *                 app 专属 files 目录下的 stronger-state.json，卸载前不会被系统清理，
 *                 也不会被其它 App 读取。
 *   2. http    —— 本地 Python 服务（127.0.0.1）的 /api/state，落盘到项目目录
 *                 assets/data/state.json。仅当页面由本地服务器打开时启用。
 *   3. local   —— 浏览器 localStorage（直接双击 index.html 时的兜底）。
 *
 * 任何后端都只在“本机”读写：没有 fetch 到外网，没有第三方脚本，没有埋点。
 * ==========================================================================*/
(function () {
  'use strict';

  var STATE_KEY = 'stronger_state_v3';
  var LEGACY_PLAN_KEY = 'stronger_plan_v2';
  var NATIVE = window.StrongerNative || null;

  var backend = null;          // 'native' | 'http' | 'local'
  var httpBase = null;         // 例如 '' （同源）
  var lastWrite = { backend: null, at: 0, ok: true, error: null };

  function isHttpPage() {
    return location.protocol === 'http:' || location.protocol === 'https:';
  }

  function readLocal() {
    try {
      var raw = localStorage.getItem(STATE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function writeLocal(obj) {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(obj));
      return true;
    } catch (e) { return false; }
  }

  /* 兼容旧版本：只有周计划、没有记录 */
  function readLegacyPlan() {
    try {
      var raw = localStorage.getItem(LEGACY_PLAN_KEY);
      if (!raw) return null;
      var plan = JSON.parse(raw);
      if (!plan || !plan.days) return null;
      return { v: 3, updated: Date.now(), plan: plan, logs: {}, legacy: true };
    } catch (e) { return null; }
  }

  function fetchJSON(url, opt) {
    opt = opt || {};
    var ctrl = null, timer = null;
    var init = { cache: 'no-store', method: opt.method || 'GET', headers: {} };
    if (opt.body != null) {
      init.body = opt.body;
      init.headers['Content-Type'] = 'application/json';
    }
    if (typeof AbortController === 'function') {
      ctrl = new AbortController();
      init.signal = ctrl.signal;
      timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opt.timeout || 1800);
    }
    return fetch(url, init).then(function (r) {
      if (timer) clearTimeout(timer);
      var ct = r.headers.get('Content-Type') || '';
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (ct.indexOf('json') === -1) throw new Error('not json');
      return r.json();
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function loadNative() {
    if (!NATIVE || typeof NATIVE.loadState !== 'function') return Promise.resolve(null);
    return new Promise(function (resolve) {
      try {
        var raw = NATIVE.loadState();
        if (!raw) return resolve(null);
        var obj = JSON.parse(raw);
        resolve(obj && typeof obj === 'object' ? obj : null);
      } catch (e) { resolve(null); }
    });
  }

  function loadHttp() {
    if (!isHttpPage()) return Promise.resolve(null);
    return fetchJSON('/api/state').catch(function () { return null; });
  }

  /**
   * 读取全量状态。
   * 同时拿到多个来源时取 updated 最大的那份，并把结果回写到较旧的一方，
   * 避免“服务关闭期间改了数据”造成两边不一致。
   */
  function load() {
    var local = readLocal();
    var picks = [];

    if (local) picks.push({ src: 'local', data: local });

    return Promise.all([loadNative(), loadHttp()]).then(function (res) {
      var nativeData = res[0], httpData = res[1];
      if (nativeData) picks.push({ src: 'native', data: nativeData });
      if (httpData && httpData.plan) picks.push({ src: 'http', data: httpData });

      // 确定首选后端：原生桥 > 本地服务 > localStorage
      if (NATIVE) backend = 'native';
      else if (isHttpPage() && httpData !== null) backend = 'http';
      else backend = 'local';

      var best = null;
      picks.forEach(function (p) {
        if (!p.data) return;
        if (!best || (p.data.updated || 0) > (best.data.updated || 0)) best = p;
      });

      if (!best) {
        var legacy = readLegacyPlan();
        if (legacy) {
          writeLocal(legacy);
          return { data: legacy, backend: backend, migrated: true };
        }
        // 更早的版本把周计划单独存在 assets/data/plan.json，这里一次性接过来
        if (isHttpPage()) {
          return fetchJSON('/api/plan').then(function (plan) {
            if (plan && plan.days && Object.keys(plan.days).length) {
              var st = { v: 3, updated: Date.now(), plan: plan, logs: {} };
              writeLocal(st);
              save(st);
              return { data: st, backend: backend, migrated: true };
            }
            return { data: null, backend: backend, migrated: false };
          }).catch(function () {
            return { data: null, backend: backend, migrated: false };
          });
        }
        return { data: null, backend: backend, migrated: false };
      }
      // 回写：本地缓存永远保留一份
      writeLocal(best.data);
      if (backend === 'http' && best.src !== 'http') save(best.data);
      return { data: best.data, backend: backend, migrated: false };
    });
  }

  function saveNative(obj) {
    if (!NATIVE || typeof NATIVE.saveState !== 'function') return null;
    try {
      var r = NATIVE.saveState(JSON.stringify(obj));
      if (r && String(r).indexOf('ok') !== 0) {
        lastWrite.ok = false; lastWrite.error = String(r);
      }
      return true;
    } catch (e) {
      lastWrite.ok = false; lastWrite.error = String(e && e.message || e);
      return false;
    }
  }

  function save(obj) {
    lastWrite.at = Date.now();
    writeLocal(obj);                       // 始终写一份本地缓存
    if (backend === 'native') {
      saveNative(obj);
      lastWrite.backend = 'native';
      return Promise.resolve(lastWrite);
    }
    if (backend === 'http' && isHttpPage()) {
      lastWrite.backend = 'http';
      return fetchJSON('/api/state', { method: 'POST', body: JSON.stringify(obj) })
        .then(function () { lastWrite.ok = true; return lastWrite; })
        .catch(function (err) {
          lastWrite.ok = false;
          lastWrite.error = String(err && err.message || err);
          return lastWrite;               // 失败不打断使用，localStorage 里仍有数据
        });
    }
    lastWrite.backend = 'local';
    lastWrite.ok = true;
    return Promise.resolve(lastWrite);
  }

  function nativeInfo() {
    if (!NATIVE) return null;
    var out = { hasSave: typeof NATIVE.saveState === 'function' };
    try { if (typeof NATIVE.info === 'function') out.info = String(NATIVE.info()); } catch (e) {}
    return out;
  }

  window.StrongerStore = {
    STATE_KEY: STATE_KEY,
    load: load,
    save: save,
    get backend() { return backend; },
    get lastWrite() { return lastWrite; },
    nativeInfo: nativeInfo,
    isNative: function () { return backend === 'native'; }
  };
})();

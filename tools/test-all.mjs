/* ============================================================================
 * tools/test-all.mjs — 一条命令跑完所有本地测试
 *
 *   node tools/test-all.mjs           完整跑（会自动起/停本地服务）
 *   node tools/test-all.mjs --quick   只跑安全自查 + APK 校验（不启动浏览器）
 *
 * 跑的东西：
 *   1. 静态安全自查      tools/security-check.mjs      （34 项）
 *   2. APK 静态校验      tools/verify-apk.mjs          （21 项）
 *   3. 打包网页验证      tools/verify-packaged-web.mjs （10 项）
 *   4. 网页端到端        tools/e2e.mjs                 （63 项）
 *
 * 安全性：e2e 会先备份 assets/data/state.json，结束后原样恢复，
 *         所以可以随时运行，不会弄丢你自己的训练记录。
 * 安卓单元测试需要 Gradle，请单独运行 android/run-tests.cmd。
 * ==========================================================================*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1:8765';
const QUICK = process.argv.includes('--quick');

const results = [];

function runNode(script, args = [], opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, script), ...args], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...(opts.env || {}) },
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d.toString(); process.stdout.write(d); });
    child.stderr.on('data', (d) => { out += d.toString(); process.stderr.write(d); });
    child.on('close', (code) => {
      const pass = (out.match(/\[PASS\]/g) || []).length;
      const fail = (out.match(/\[FAIL\]/g) || []).length;
      resolve({ code, pass, fail, out });
    });
  });
}

async function serverAlive() {
  try {
    const r = await fetch(`${ORIGIN}/`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch { return false; }
}

let serverProc = null;

async function main() {
  console.log('==============================================');
  console.log(' Stronger 本地全量测试');
  console.log('==============================================\n');

  console.log('--- 1/4 静态安全自查 ---');
  results.push({ name: '安全自查', ...(await runNode('tools/security-check.mjs')) });

  console.log('\n--- 2/4 APK 静态校验 ---');
  const apkPath = path.join(ROOT, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  if (!fs.existsSync(apkPath)) {
    console.log('  [SKIP] 还没有构建 APK，跳过（先运行 android/build-apk.cmd）');
    results.push({ name: 'APK 校验', code: 0, pass: 0, fail: 0, skipped: true });
  } else {
    results.push({ name: 'APK 校验', ...(await runNode('tools/verify-apk.mjs')) });
  }

  console.log('\n--- 3/4 打包网页验证 ---');
  if (!fs.existsSync(apkPath)) {
    console.log('  [SKIP] 需要先构建 APK');
    results.push({ name: '打包网页', code: 0, pass: 0, fail: 0, skipped: true });
  } else {
    results.push({ name: '打包网页', ...(await runNode('tools/verify-packaged-web.mjs')) });
  }

  if (QUICK) {
    console.log('\n(--quick：跳过网页端到端测试)');
  } else {
    console.log('\n--- 4/4 网页端到端测试 ---');
    const wasAlive = await serverAlive();
    if (!wasAlive) {
      console.log('  本地服务没在跑，临时启动一个…');
      serverProc = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
        cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'],
      });
      for (let i = 0; i < 40; i++) {
        if (await serverAlive()) break;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    results.push({ name: '网页 E2E', ...(await runNode('tools/e2e.mjs')) });
  }

  console.log('\n==============================================');
  console.log(' 汇总');
  console.log('==============================================');
  let bad = 0;
  for (const r of results) {
    const status = r.skipped ? 'SKIP' : (r.code === 0 && r.fail === 0 ? 'PASS' : 'FAIL');
    if (status === 'FAIL') bad++;
    console.log(`  ${status.padEnd(5)} ${r.name.padEnd(10)} 通过 ${r.pass} 项` +
      (r.fail ? `，失败 ${r.fail} 项` : ''));
  }
  console.log('\n  安卓单元测试请另跑：android\\run-tests.cmd（11 项，无需真机）');
  console.log(bad === 0 ? '\n全部通过 ✅' : `\n有 ${bad} 项未通过 ❌`);
  return bad === 0 ? 0 : 1;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  console.error('测试运行失败：' + (e.stack || e.message));
  code = 1;
} finally {
  if (serverProc) { try { serverProc.kill(); } catch { /* ignore */ } }
  process.exit(code);
}

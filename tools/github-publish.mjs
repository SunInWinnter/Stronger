/* ============================================================================
 * tools/github-publish.mjs —— 通过 GitHub API 把仓库内容 + Release 资产推上去
 *
 * 为什么用 API：本机网络到 github.com（git 走 HTTPS 用的主机）被阻断/超时，
 * 而 api.github.com / uploads.github.com 可达。所以：
 *   1) 用 Git Data API 逐个文件建 blob → 建 tree → 建 commit → 更新 main 分支
 *   2) 用 Releases API 建一个 Release，把 APK 和演示视频作为资产上传
 *
 * 用法：
 *   $env:GITHUB_TOKEN = "ghp_..."            （不要写进任何文件）
 *   node tools/github-publish.mjs [--dry-run] [--skip-release] [--skip-code]
 *
 * 令牌需要权限：classic 的 repo，或 fine-grained 的 Contents: Read/Write + Releases: Read/Write。
 * ==========================================================================*/
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = process.env.GITHUB_OWNER || 'SunInWinnter';
const REPO = process.env.GITHUB_REPO || 'Stronger';
const TOKEN = process.env.GITHUB_TOKEN;
const DRY = process.argv.includes('--dry-run');
const SKIP_CODE = process.argv.includes('--skip-code');
const SKIP_RELEASE = process.argv.includes('--skip-release');
const API = 'https://api.github.com';
const UPLOADS = 'https://uploads.github.com';

if (!TOKEN) {
  console.error('缺少 GITHUB_TOKEN 环境变量（不要写进文件，设置后再运行）');
  process.exit(1);
}

const authHeaders = {
  Authorization: 'Bearer ' + TOKEN,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'Stronger-Publisher',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, url, body, { timeoutMs = 120000, retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(url, {
        method,
        headers: { ...authHeaders, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      const text = await res.text();
      if (res.status >= 200 && res.status < 300) {
        return { ok: true, status: res.status, json: text ? JSON.parse(text) : null };
      }
      if (res.status === 404 || res.status === 409) return { ok: false, status: res.status, json: text ? JSON.parse(text) : null };
      lastErr = new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 200)}`);
      const rateLimited = res.status === 403 && /rate limit/i.test(text);
      if (res.status === 401 || (res.status === 403 && !rateLimited)) throw lastErr;   // 权限问题，重试无意义
      if (rateLimited) { lastErr.retryAfterMs = 65000; }
    } catch (e) {
      lastErr = e;
    }
    if (attempt < retries) await sleep(lastErr && lastErr.retryAfterMs ? lastErr.retryAfterMs : 800 * attempt);
  }
  throw lastErr;
}

/* ---------------- 代码：逐个 blob + tree + commit + ref ---------------- */
async function publishCode() {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter(Boolean);
  console.log(`[code] 需要上传 ${files.length} 个文件`);

  // GitHub 的 Git Data API 在"空仓库"上会 409（Git Repository is empty）。
  // 先用 Contents API 建一个占位提交，让仓库有历史，再整棵树覆盖。
  const ref0 = await api('GET', `${API}/repos/${OWNER}/${REPO}/git/ref/heads/main`);
  if (!ref0.ok) {
    console.log('[code] 仓库为空，先创建一个初始提交…');
    const init = await api('PUT', `${API}/repos/${OWNER}/${REPO}/contents/README.md`, {
      message: 'init',
      content: Buffer.from('Stronger\n', 'utf8').toString('base64'),
    });
    if (!init.ok && init.status !== 422 && init.status !== 409) {
      console.error(init);
      throw new Error('初始化仓库失败');
    }
  }

  // 先读取远端现有 tree：内容没变的文件直接复用 blob sha，只上传改动/新增的文件
  // （GitHub 对 git/blobs 这类写请求有二级限流，全量重传 1400+ 个 blob 会 403）
  const remoteBlobs = new Map();
  let remoteTreeSha = null;
  try {
    const refNow = await api('GET', `${API}/repos/${OWNER}/${REPO}/git/ref/heads/main`);
    if (refNow.ok && refNow.json && refNow.json.object) {
      const commitNow = await api('GET', `${API}/repos/${OWNER}/${REPO}/git/commits/${refNow.json.object.sha}`);
      if (commitNow.ok && commitNow.json && commitNow.json.tree) {
        const tr = await api('GET', `${API}/repos/${OWNER}/${REPO}/git/trees/${commitNow.json.tree.sha}?recursive=1`, undefined, { timeoutMs: 180000 });
        if (tr.ok && tr.json && Array.isArray(tr.json.tree)) {
          remoteTreeSha = commitNow.json.tree.sha;
          for (const e of tr.json.tree) if (e.type === 'blob') remoteBlobs.set(e.path, e.sha);
        }
      }
    }
  } catch (e) {
    console.log('[code] 读取远端 tree 失败，将全量上传: ' + e.message);
  }
  console.log(`[code] 远端已有 ${remoteBlobs.size} 个 blob 可复用`);

  // 1) 每个文件建 blob（并发 3；未改动复用远端 sha；只上传改动/新增）
  const entries = [];
  let done = 0;
  let uploaded = 0;
  let reused = 0;
  let cursor = 0;
  async function worker() {
    while (cursor < files.length) {
      const idx = cursor++;
      const rel = files[idx];
      const relNorm = rel.replace(/\\/g, '/');
      const abs = path.join(ROOT, rel);
      const buf = fs.readFileSync(abs);
      const localSha = crypto.createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex');
      const oldSha = remoteBlobs.get(relNorm);
      if (oldSha && oldSha === localSha) {
        entries.push({ path: relNorm, mode: '100644', type: 'blob', sha: oldSha });
        reused++;
      } else {
        const r = await api('POST', `${API}/repos/${OWNER}/${REPO}/git/blobs`, {
          content: buf.toString('base64'),
          encoding: 'base64',
        }, { timeoutMs: 180000 });
        if (!r.ok) throw new Error('blob 失败: ' + rel);
        entries.push({ path: relNorm, mode: '100644', type: 'blob', sha: r.json.sha });
        uploaded++;
        await sleep(350);
      }
      done++;
      if (done % 200 === 0) console.log(`[code] 处理 ${done}/${files.length}（上传 ${uploaded}，复用 ${reused}）`);
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  console.log(`[code] blob 处理完成：上传 ${uploaded} 个，复用 ${reused} 个`);

  // 2) 建 tree
  //    远端已有 tree 时用 base_tree + 只提交改动/新增/删除的条目（请求体很小，避免大 tree 超时）；
  //    读取远端失败时才退回「整棵树」。
  console.log('[code] 创建 tree…');
  let tree;
  if (remoteTreeSha) {
    const localPaths = new Set(entries.map((e) => e.path));
    const delEntries = [];
    for (const p of remoteBlobs.keys()) {
      if (!localPaths.has(p)) delEntries.push({ path: p, mode: '100644', type: 'blob', sha: null });
    }
    const changed = entries.filter((e) => remoteBlobs.get(e.path) !== e.sha);
    const patch = changed.concat(delEntries);
    console.log(`[code] 增量 tree：改动/新增 ${changed.length}，删除 ${delEntries.length}`);
    if (!patch.length) {
      tree = { ok: true, json: { sha: remoteTreeSha } };
      console.log('[code] 内容与远端一致，复用 tree = ' + remoteTreeSha);
    } else {
      tree = await api('POST', `${API}/repos/${OWNER}/${REPO}/git/trees`,
        { base_tree: remoteTreeSha, tree: patch }, { timeoutMs: 300000 });
    }
  } else {
    tree = await api('POST', `${API}/repos/${OWNER}/${REPO}/git/trees`, { tree: entries }, { timeoutMs: 300000 });
  }
  if (!tree.ok) { console.error(tree); throw new Error('创建 tree 失败'); }
  console.log('[code] tree = ' + tree.json.sha);

  // 3) 看 main 是否已存在，决定是否带 parent
  const ref = await api('GET', `${API}/repos/${OWNER}/${REPO}/git/ref/heads/main`);
  let parent;
  if (ref.ok && ref.json && ref.json.object) parent = [ref.json.object.sha];
  else if (!(ref.status === 404 || ref.status === 409)) {
    // 分支不存在属于 404/409；其他错误照常提示
    console.log('[code] 读取分支返回 ' + ref.status + '，按空仓库处理');
  }

  const commitBody = {
    message: 'Stronger v' + JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
      + '：网页版 + 安卓工具链（按周计划、训练记录、历史日历、动作库与来源、性能优化）',
    tree: tree.json.sha,
    ...(parent ? { parents: parent } : {}),
  };
  const commit = await api('POST', `${API}/repos/${OWNER}/${REPO}/git/commits`, commitBody);
  if (!commit.ok) { console.error(commit); throw new Error('创建 commit 失败'); }
  console.log('[code] commit = ' + commit.json.sha);

  if (ref.ok) {
    const upd = await api('PATCH', `${API}/repos/${OWNER}/${REPO}/git/refs/heads/main`,
      { sha: commit.json.sha, force: true });
    if (!upd.ok) { console.error(upd); throw new Error('更新 main 分支失败'); }
    console.log('[code] 已更新 main 分支');
  } else {
    const created = await api('POST', `${API}/repos/${OWNER}/${REPO}/git/refs`,
      { ref: 'refs/heads/main', sha: commit.json.sha });
    if (!created.ok) { console.error(created); throw new Error('创建 main 分支失败'); }
    console.log('[code] 已创建 main 分支');
  }
  return { commit: commit.json.sha, files: files.length };
}

/* ---------------- 安装包 / 视频：Release 资产 ---------------- */
async function publishRelease() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version;
  const gradle = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle.kts'), 'utf8');
  const codeM = /versionCode\s*=\s*(\d+)/.exec(gradle);
  const versionCode = codeM ? codeM[1] : '?';
  const apk = path.join(ROOT, 'android', `Stronger-${version}.apk`);
  const video = path.join(ROOT, '.e2e', 'phone', 'stronger-demo.mp4');
  const tag = 'v' + version;
  const assets = [];
  if (fs.existsSync(apk)) assets.push({ file: apk, name: path.basename(apk) });
  else console.log('[release] 找不到 APK，跳过: ' + apk);
  if (fs.existsSync(video)) assets.push({ file: video, name: 'stronger-demo.mp4' });

  let rel = await api('GET', `${API}/repos/${OWNER}/${REPO}/releases/tags/${tag}`);
  if (!rel.ok) {
    rel = await api('POST', `${API}/repos/${OWNER}/${REPO}/releases`, {
      tag_name: tag,
      name: 'Stronger v' + version,
      body: [
        `安卓安装包（versionCode ${versionCode}，零权限，v2+v3 签名）`,
        '',
        '- 使用说明与测试方法见仓库 README.md / android/README.md',
        '- 覆盖安装保留数据；签名密钥不随仓库发布',
        '- 代码以 MIT 协议开源（见 LICENSE）；第三方素材（Gym Visual 动图等）不在 MIT 范围内，见 NOTICE.md',
      ].join('\n'),
      draft: false,
      prerelease: false,
    });
    if (!rel.ok) { console.error(rel); throw new Error('创建 Release 失败'); }
    console.log('[release] 已创建 ' + tag);
  } else {
    console.log('[release] ' + tag + ' 已存在，复用');
  }

  const releaseId = rel.json.id;
  const existing = await api('GET', `${API}/repos/${OWNER}/${REPO}/releases/${releaseId}/assets`);
  for (const a of assets) {
    const old = existing.ok ? existing.json.find((x) => x.name === a.name) : null;
    if (old) {
      await api('DELETE', `${API}/repos/${OWNER}/${REPO}/releases/assets/${old.id}`);
      console.log('[release] 删除旧资产 ' + a.name);
    }
    const buf = fs.readFileSync(a.file);
    console.log(`[release] 上传 ${a.name}（${(buf.length / 1024 / 1024).toFixed(1)} MB）…`);
    const url = `${UPLOADS}/repos/${OWNER}/${REPO}/releases/${releaseId}/assets?name=${encodeURIComponent(a.name)}`;
    let ok = false;
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/octet-stream' },
          body: buf,
        });
        const text = await res.text();
        if (res.status >= 200 && res.status < 300) {
          ok = true;
          console.log('[release] 上传完成: ' + a.name + ' -> ' + JSON.parse(text).browser_download_url);
        } else {
          console.log(`[release] 第 ${attempt} 次上传失败: ${res.status} ${text.slice(0, 200)}`);
        }
      } catch (e) {
        console.log(`[release] 第 ${attempt} 次上传异常: ${e.message}`);
      }
      if (!ok) await sleep(1500 * attempt);
    }
    if (!ok) throw new Error('上传失败: ' + a.name);
  }
}

/* ---------------- main ---------------- */
(async () => {
  const info = await api('GET', `${API}/repos/${OWNER}/${REPO}`);
  if (!info.ok) {
    console.error('仓库访问失败（检查 token 权限、owner/repo）: ' + JSON.stringify(info.json).slice(0, 200));
    process.exit(1);
  }
  console.log(`[repo] ${info.json.full_name}  default_branch=${info.json.default_branch}  private=${info.json.private}`);

  if (!SKIP_CODE) {
    if (DRY) console.log('[code] dry-run：跳过');
    else await publishCode();
  }
  if (!SKIP_RELEASE) {
    if (DRY) console.log('[release] dry-run：跳过');
    else await publishRelease();
  }
  console.log('[done]');
})().catch((e) => {
  console.error('[FAILED] ' + (e && e.message ? e.message : e));
  process.exit(1);
});

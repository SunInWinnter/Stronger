/* ============================================================================
 * tools/make-keystore.mjs — 首次生成安卓签名密钥（之后不需要再跑）
 *
 *   密钥：android/keystore/stronger-release.jks
 *   配置：android/keystore.properties（Gradle 读取）
 *
 * 为什么要正式签名：
 *   未签名/调试签名的 APK 在小米等机型上更容易被安全中心当成可疑文件拦下，
 *   而且调试签名每次重装都要先卸载（会丢数据）。用固定密钥签名后，
 *   升级安装可以覆盖安装、数据保留。
 *
 * 注意：keystore 与密码只保存在本机项目里，不要上传到任何地方。
 *       一旦丢失，后续版本无法覆盖安装（只能卸载重装）。
 * ==========================================================================*/
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = path.join(ROOT, 'android');
const KEYDIR = path.join(ANDROID, 'keystore');
const JKS = path.join(KEYDIR, 'stronger-release.jks');
const PROPS = path.join(ANDROID, 'keystore.properties');

const TC = process.env.STRONGER_TOOLCHAIN
  || 'D:\\Coding WorkSpace\\.android-toolchain';
const KEYTOOL = path.join(TC, 'jdk17', 'bin', 'keytool.exe');

function fail(msg) {
  console.error('× ' + msg);
  process.exit(1);
}

if (fs.existsSync(JKS) && fs.existsSync(PROPS)) {
  console.log('✓ 签名密钥已存在，无需重新生成：' + path.relative(ROOT, JKS));
  console.log('  （如需重置，先删除 android/keystore 与 android/keystore.properties）');
  process.exit(0);
}

if (!fs.existsSync(KEYTOOL)) {
  fail('找不到 keytool：' + KEYTOOL + '\n  请设置 STRONGER_TOOLCHAIN 指向 JDK 目录的上一级');
}

fs.mkdirSync(KEYDIR, { recursive: true });

const password = crypto.randomBytes(18).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
const alias = 'stronger';

console.log('== 生成安卓签名密钥 ==');
const args = [
  '-genkeypair',
  '-keystore', JKS,
  '-storetype', 'PKCS12',
  '-storepass', password,
  '-keypass', password,
  '-alias', alias,
  '-keyalg', 'RSA',
  '-keysize', '2048',
  '-validity', '10000',
  '-dname', 'CN=Stronger Personal, OU=Local, O=Local, L=Local, ST=Local, C=CN',
];
const r = spawnSync(KEYTOOL, args, { encoding: 'utf8' });
if (r.status !== 0) {
  fail('keytool 执行失败：\n' + (r.stdout || '') + (r.stderr || ''));
}

fs.writeFileSync(PROPS, [
  '# 本机签名配置（由 tools/make-keystore.mjs 生成，请勿外传）',
  'storeFile=keystore/stronger-release.jks',
  'storePassword=' + password,
  'keyAlias=' + alias,
  'keyPassword=' + password,
  '',
].join('\n'), 'utf8');

console.log('✓ 密钥已生成：' + path.relative(ROOT, JKS));
console.log('✓ 签名配置：' + path.relative(ROOT, PROPS));
console.log('  提示：这两个文件只在本机使用；丢失后无法覆盖升级，只能卸载重装。');

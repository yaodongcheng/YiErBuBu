/* ============================================================
 * build-douyin.js — 构建抖音小游戏工程（douyin/ 目录）
 * 1. 从 index.html（单文件版）提取 ASSETS_INLINE 内嵌素材表
 * 2. 把素材拆成 douyin/assets/ 包内文件（小游戏不支持 base64 图片）
 * 3. 拼接 adapter + dom-build + ui-renderer + game-core → douyin/game.js
 * 用法：先 node build.js（生成含素材的 index.html），再 node build-douyin.js
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC_HTML = path.join(ROOT, 'index.html');        // 构建版单文件（含 ASSETS_INLINE）
const OUT_DIR = path.resolve(__dirname);               // douyin/
const PARTS = ['adapter.js', 'dom-build.js', 'ui-renderer.js', 'game-core.js'];

if (!fs.existsSync(SRC_HTML)) {
  console.error('缺少 ' + SRC_HTML + '，请先运行 node build.js');
  process.exit(1);
}

/* 1. 提取 ASSETS_INLINE 表 */
const html = fs.readFileSync(SRC_HTML, 'utf8');
const m = html.match(/window\.ASSETS_INLINE=(\{[\s\S]*?\n\});/);
if (!m) { console.error('index.html 里找不到 ASSETS_INLINE（请重新 node build.js）'); process.exit(1); }
let assets;
try { assets = JSON.parse(m[1]); }
catch (e) { console.error('解析 ASSETS_INLINE 失败: ' + e.message); process.exit(1); }

/* 2. 拆素材 → douyin/assets/（key 为游戏内路径，如 sprites/bubu_idle_000.png） */
let nFiles = 0, total = 0;
const assetsDir = path.join(OUT_DIR, 'assets');
fs.rmSync(assetsDir, { recursive: true, force: true });
for (const [key, uri] of Object.entries(assets)) {
  const comma = uri.indexOf(',');
  if (comma < 0) continue;
  const buf = Buffer.from(uri.slice(comma + 1), 'base64');
  const out = path.join(assetsDir, key);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  nFiles++; total += buf.length;
}

/* 3. 拼接 game.js */
const gameJs = PARTS.map(f => {
  const p = path.join(OUT_DIR, f);
  if (!fs.existsSync(p)) { console.error('缺少 ' + p); process.exit(1); }
  return fs.readFileSync(p, 'utf8');
}).join('\n\n/* ---- next module ---- */\n\n');
fs.writeFileSync(path.join(OUT_DIR, 'game.js'), gameJs);

/* 4. game.json（已手写，此处仅校验存在） */
if (!fs.existsSync(path.join(OUT_DIR, 'game.json'))) { console.error('缺少 game.json'); process.exit(1); }

console.log('OK → douyin/ 抖音小游戏工程');
console.log('  素材: ' + nFiles + ' 个文件, ' + (total / 1024 / 1024).toFixed(2) + ' MB（主包上限 4MB）');
console.log('  game.js: ' + Math.round(gameJs.length / 1024) + ' KB');

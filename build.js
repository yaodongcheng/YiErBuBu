/* build.js — 把 yiyi-bubu-assets 全部资源 base64 内嵌进 index.html，生成单文件交付版
 * 用法：node build.js
 * 产物：index.html（单文件，微信传输到 iPhone 即玩）
 * 注意：首次运行会把当前 index.html 备份为 index.src.html（开发源码，目录模式加载资源）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = 'index.src.html';
const OUT = 'index.html';
const MARK = '/*__ASSETS_INLINE__*/';

if (!fs.existsSync(SRC)) {
  if (!fs.existsSync(OUT)) { console.error('缺少 index.html 源码'); process.exit(1); }
  fs.copyFileSync(OUT, SRC);
  console.log('已备份源码 → index.src.html');
}
let html = fs.readFileSync(SRC, 'utf8');
if (!html.includes(MARK)) { console.error('源码缺少注入标记 ' + MARK); process.exit(1); }

/* 扫描资源目录 */
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else files.push(p.split(path.sep).join('/'));
  }
})('yiyi-bubu-assets');

const MIME = { '.png': 'image/png', '.gif': 'image/gif', '.wav': 'audio/wav' };
/* key 用游戏内使用的路径（不带 yiyi-bubu-assets/ 前缀），assetURL 查表才能命中 */
const entries = files.map(f => {
  const b64 = fs.readFileSync(f).toString('base64');
  const mime = MIME[path.extname(f)] || 'application/octet-stream';
  const key = f.replace(/^yiyi-bubu-assets\//, '');
  return JSON.stringify(key) + ':"data:' + mime + ';base64,' + b64 + '"';
});
const inject = 'window.ASSETS_INLINE={\n' + entries.join(',\n') + '\n};';

html = html.replace(MARK, inject);
fs.writeFileSync(OUT, html);
console.log('OK → ' + OUT + '  ' + files.length + ' 个资源, ' + Math.round(html.length / 1024) + ' KB');

/* 简易静态服务器：node serve.js
 * 手机连同一个 Wi-Fi 后，用窗口里打印的 http://192.168.x.x:8000 访问 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 8000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.wav': 'audio/wav',
  '.json': 'application/json', '.svg': 'image/svg+xml',
};

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(__dirname, p);
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); res.end('404 Not Found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, '0.0.0.0', () => {
  console.log('==============================================');
  console.log('  服务器已启动！');
  console.log('  本机玩：http://localhost:' + PORT);
  console.log('----------------------------------------------');
  console.log('  手机玩（手机和电脑连同一个 Wi-Fi）：');
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log('  http://' + net.address + ':' + PORT);
      }
    }
  }
  console.log('----------------------------------------------');
  console.log('  打不开？检查：① 同一 Wi-Fi ② 防火墙弹窗点允许');
  console.log('  按 Ctrl+C 停止服务器');
  console.log('==============================================');
});

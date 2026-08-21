/* ============================================================
 * .smoke-douyin.js — 抖音版无头冒烟测试
 * node 模拟 tt 环境加载 douyin/game.js（拼接产物），验证：
 *   - 启动 → 标题卡 → 开始 → 剧情 → 开玩 → 发射 → 静音 → 结局
 * 用法：先 node build.js && node douyin/build-douyin.js，再 node douyin/.smoke-douyin.js
 * ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------- tt 环境 mock（模拟 iPhone 尺寸 390×844 @3x） ---------- */
const sysInfo = {
  windowWidth: 390, windowHeight: 844, pixelRatio: 3,
  safeArea: { top: 47, bottom: 810, left: 0, right: 390, width: 390, height: 763 },
};
const noop = () => {};
const handlers = {};
let audioCreated = 0;

function fakeCanvas(){
  const c = {
    width: 0, height: 0,
    requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 16),
    getContext: () => fakeCtx(),
  };
  return c;
}
function fakeCtx(){
  const ctx = {
    canvas: null,
    measureText: t => ({ width: String(t).length * 14 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  return new Proxy(ctx, { get(t, k){
    if (k in t) return t[k];
    if (k === 'canvas') return t.canvas;
    return noop;
  }});
}
global.tt = {
  createCanvas: fakeCanvas,
  getSystemInfoSync: () => sysInfo,
  onTouchStart: fn => { handlers.start = fn; },
  onTouchMove: fn => { handlers.move = fn; },
  onTouchEnd: fn => { handlers.end = fn; },
  onTouchCancel: fn => { handlers.cancel = fn; },
  setPreferredFramesPerSecond: noop,
  createImage: () => {
    const img = { _ready: false, onload: null, onerror: null, width: 0, height: 0 };
    Object.defineProperty(img, 'complete', { get(){ return this._ready; } });
    Object.defineProperty(img, 'naturalWidth', { get(){ return this.width || 0; } });
    return img;
  },
  createInnerAudioContext: () => { audioCreated++; return { src: '', volume: 1, play: noop, onError: noop }; },
  getFileSystemManager: () => null,
};

/* ---------- 加载拼接产物 ---------- */
const code = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
vm.runInThisContext(code, { filename: 'douyin-game.js' });

/* ---------- 断言工具 ---------- */
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; console.error('  ✗ ' + name); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const G = globalThis.Game;
const D = globalThis.document;

/* 屏幕坐标换算（与 game-core resize 一致） */
const scale = Math.min(390 / 420, 844 / 760), ox = (390 - 420 * scale) / 2, oy = (844 - 760 * scale) / 2;
const toScr = (x, y) => [Math.round(x * scale + ox), Math.round(y * scale + oy)];
let lastPos = null;
/* tap/press/release 后等待渲染帧（命中列表按帧更新，人类点击间隔远超此值） */
async function tap(lx, ly){ const [sx, sy] = toScr(lx, ly); lastPos = { x: sx, y: sy }; handlers.start({ touches: [{ clientX: sx, clientY: sy }] }); handlers.end({ touches: [], changedTouches: [{ clientX: sx, clientY: sy }] }); await sleep(40); }
async function press(lx, ly){ const [sx, sy] = toScr(lx, ly); lastPos = { x: sx, y: sy }; handlers.start({ touches: [{ clientX: sx, clientY: sy }] }); await sleep(40); }
async function release(){ handlers.end({ touches: [], changedTouches: lastPos ? [{ clientX: lastPos.x, clientY: lastPos.y }] : [] }); await sleep(40); }

(async () => {
  console.log('抖音版冒烟测试（390×844 @3x 模拟）');

  /* 0. 等待延迟启动（init 现在 setTimeout 150ms 后执行）+ 首帧渲染 */
  await sleep(300);

  /* 1. 启动 */
  ok(typeof G === 'object' && G.state === 'title', 'init 完成，初始状态 title');
  ok(D.getElementById('game') !== null, '主画布已注册');
  ok(D.getElementById('btnStart') !== null, '开始按钮存在');
  ok(D.getElementById('titleCard').classList.contains('show'), '标题卡显示');
  ok(D.getElementById('hudTime').textContent.indexOf('⏳') === 0, 'HUD 时间初始值');

  /* 2. 开始 → 剧情 */
  await tap(210, 489);
  ok(G.state === 'story', '点「开始游戏」→ 剧情');
  ok(!D.getElementById('titleCard').classList.contains('show'), '标题卡隐藏');
  ok(D.getElementById('storyCard').classList.contains('show'), '剧情卡显示');

  /* 3. 剧情翻页 → 开玩 */
  await tap(210, 400);
  ok(D.getElementById('storyText').textContent.indexOf('一二？一二') >= 0, '剧情翻页 1（卡区域点击）');
  await tap(210, 400);
  ok(D.getElementById('storyText').textContent.indexOf('树洞边') >= 0, '剧情翻页 2');
  await tap(210, 400);
  ok(G.state === 'playing', '剧情翻页 3 → 进入游戏');
  ok(D.getElementById('hud').classList.contains('show'), 'HUD 显示');
  ok(G.time <= 75 && G.time >= 60, '倒计时从 75s 开始（点击等待已走秒）');
  ok(D.getElementById('hudLevel').textContent === '萤光洞', '关卡名同步');

  /* 4. playing 状态跑帧（update + 渲染） */
  await sleep(400);
  ok(G.state === 'playing' && G.time < 75, 'playing 跑 30+ 帧无异常且倒计时走动');

  /* 5. 触摸发射 */
  await press(210, 300);
  ok(G.charging === true, '按住 → 开始蓄力');
  ok(G.charge > 0, '蓄力值增长');
  await release();
  ok(G.claw.mode === 'drop', '松手 → 钩爪下探');

  /* 6. 静音按钮（HUD 按钮命中 → 不触发游戏输入） */
  const modeBefore = G.claw.mode;
  await tap(386, 27);
  ok(G.claw.mode === modeBefore, '点静音按钮不触发发射/收爪');
  ok(D.getElementById('muteBtn').textContent === '🔇', '静音按钮文本切换');
  await tap(386, 27);
  ok(D.getElementById('muteBtn').textContent === '🔊', '再点恢复');

  /* 7. 结局路径（直接调 levelClear 模拟通关） */
  G.levelClear(true);
  ok(G.state === 'end', '通关 → 结局');
  ok(D.getElementById('endCard').classList.contains('show'), '结局卡显示');
  ok(D.getElementById('endTotal').textContent.indexOf('总分') === 0, '总分显示');
  await sleep(200);
  ok(true, '结局渲染无异常');

  /* 8. 换角逻辑（按钮在移植版隐藏，逻辑仍可用） */
  const whoBefore = G.who;
  switchChar();
  ok(G.who !== whoBefore, 'switchChar() 切换角色');
  switchChar();

  console.log(fail === 0 ? '\n全部通过 (' + pass + ' 项)' : '\n失败 ' + fail + ' 项 / 通过 ' + pass + ' 项');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });

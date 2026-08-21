/* ============================================================
 * adapter.js — 抖音小游戏 DOM 适配层
 * 抖音小游戏真机没有 DOM/CSS，但有完整 Canvas 2D 与触摸 API。
 * 这里提供一个「只为本游戏服务」的极简 DOM 桩 + 平台桥：
 *   - document/window/Image 桩（游戏代码零改动读取/写入）
 *   - 触摸事件 tt.onTouch* → 游戏注册的 touch 监听（坐标换算逻辑化）
 *   - 离屏画布（头像小 canvas 用 tt.createCanvas 模拟）
 *   - 按钮点击命中由 ui-renderer 完成（uiHitTest/uiPressAt/uiReleaseAt）
 * 拼接顺序：adapter → dom-build → ui-renderer → game-core
 * ============================================================ */
'use strict';
const IS_TT = typeof tt !== 'undefined' && typeof tt.createCanvas === 'function';
const W_LOGICAL = 420, H_LOGICAL = 760;      // 与 game-core 的逻辑画布尺寸一致
const LAYOUT = { scale: 1, ox: 0, oy: 0 };   // 显示适配，由 game-core resize() 更新

/* ---------- 2D context 兜底（无头测试环境） ---------- */
let _dummyCtx = null, _dummyCanvas = null;
function dummyCanvas(){
  if (_dummyCanvas) return _dummyCanvas;
  const c = _dummyCanvas = {
    width: 0, height: 0,
    requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 16),
    getContext: () => dummyCtx(),
  };
  return c;
}
function dummyCtx(){
  if (_dummyCtx) return _dummyCtx;
  const noop = () => {};
  const ctx = {
    canvas: dummyCanvas(),
    measureText: t => ({ width: String(t).length * 14 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    setTransform: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
    fillText: noop, strokeText: noop, save: noop, restore: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop,
    ellipse: noop, rect: noop, quadraticCurveTo: noop, clip: noop, fill: noop,
    stroke: noop, drawImage: noop, translate: noop, rotate: noop, scale: noop,
    setLineDash: noop,
  };
  return _dummyCtx = ctx;
}
/* 画布工厂：真机 tt.createCanvas；无头测试用假画布 */
function makeCanvas(w, h){
  const c = IS_TT ? tt.createCanvas() : dummyCanvas();
  if (w) c.width = w;
  if (h) c.height = h;
  return c;
}

/* ---------- 极简 DOM 桩 ---------- */
class FakeClassList {
  constructor(el){ this._el = el; this._s = new Set(); }
  add(c){ this._s.add(c); }
  remove(c){ this._s.delete(c); }
  toggle(c, force){ const on = force === undefined ? !this._s.has(c) : !!force; on ? this._s.add(c) : this._s.delete(c); return on; }
  contains(c){ return this._s.has(c); }
}
class FakeEl {
  constructor(tag, id){
    this.tagName = String(tag).toUpperCase();
    this.id = id || '';
    this.nodeType = 1;
    this.children = [];
    this.parent = null;
    this.classList = new FakeClassList(this);
    this.style = {};                  // 样式桩（本项目未直接读写 style）
    this.textContent = '';
    this._listeners = {};
    this._cv = null; this._ctx = null;
    this.width = 0; this.height = 0;
    this.offsetParent = {};           // 恒真值：drawPortrait/drawMini 永远执行
    this._src = null; this._img = null;
  }
  appendChild(c){ c.parent = this; this.children.push(c); return c; }
  addEventListener(t, fn){ (this._listeners[t] = this._listeners[t] || []).push(fn); }
  removeEventListener(t, fn){ const a = this._listeners[t]; if (a){ const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  getContext(type){
    if (type !== '2d') return null;
    if (!this._ctx) {
      this._cv = makeCanvas(this.width || 220, this.height || 220);
      this._ctx = this._cv.getContext('2d');
    }
    return this._ctx;
  }
  getBoundingClientRect(){
    /* 游戏 toLogical() 用 rect 换算逻辑坐标；触摸坐标已在 adapter 里换算成逻辑值 */
    return { left: 0, top: 0, width: W_LOGICAL, height: H_LOGICAL, right: W_LOGICAL, bottom: H_LOGICAL };
  }
  querySelectorAll(sel){
    if (sel === '.stars span') return collectByClass(this, 'star').filter(n => n.tagName === 'SPAN');
    return [];
  }
  /* 点击事件沿父链冒泡（支持 stopPropagation，与浏览器语义一致） */
  dispatchClick(ev){
    let node = this, stopped = false;
    const e = ev || { stopPropagation(){ stopped = true; }, preventDefault(){} };
    while (node && !stopped) {
      const a = node._listeners.click;
      if (a) for (const fn of a.slice()) fn(e);
      node = node.parent;
    }
  }
  _trigger(type, ev){ const a = this._listeners[type]; if (a) for (const fn of a.slice()) fn(ev); }
  get src(){ return this._src; }
  set src(v){ /* img 元素：加载包内图片 */
    this._src = v; this._img = null;
    if (!IS_TT) return;
    const im = tt.createImage();
    im.onload = () => { this._img = im; };
    im.onerror = () => {};
    im.src = v;
  }
}
function collectByClass(el, cls){
  const out = [];
  (function walk(n){ for (const c of n.children){ if (c.classList.contains(cls)) out.push(c); walk(c); } })(el);
  return out;
}

/* ---------- Image 桩：直接返回原生 tt 图像对象（可被 drawImage 使用），补齐 complete/naturalWidth ---------- */
function TTImage(){
  if (!IS_TT) return { complete: false, naturalWidth: 0, src: '', _ready: false };
  const im = tt.createImage();
  im._ready = false;
  im.onload = () => { im._ready = true; };
  /* 平台对象若自带 complete/naturalWidth 则直接用（真机一般都有）；没有才补 */
  try {
    if (!('complete' in im)) Object.defineProperty(im, 'complete', { get(){ return this._ready; }, configurable: true });
    if (!('naturalWidth' in im)) Object.defineProperty(im, 'naturalWidth', { get(){ return this.width || 0; }, configurable: true });
  } catch (e) {}
  return im;   // 构造器返回对象：new TTImage() 拿到原生图像
}

/* ---------- document / window ---------- */
const document = {
  body: null,
  _byId: {},
  _winLs: {},
  getElementById(id){ return this._byId[id] || null; },
  createElement(tag){ return new FakeEl(tag); },
  addEventListener(type, fn){ (this._winLs[type] = this._winLs[type] || []).push(fn); },   // 仅 resize 用
  _register(el){ if (el.id) this._byId[el.id] = el; },
};
const window = {
  devicePixelRatio: IS_TT ? (tt.getSystemInfoSync().pixelRatio || 2) : 1,
  PointerEvent: undefined,        // 无 PointerEvent → 游戏走 touch + mouse 兜底通道
  AudioContext: undefined,        // 音频由 AudioSys 的 tt 分支接管
  webkitAudioContext: undefined,
  ASSETS_INLINE: null,
  addEventListener: (type, fn) => { (document._winLs[type] = document._winLs[type] || []).push(fn); },
};
/* 无头测试环境里也要有 window/document/Image 全局可见 */
globalThis.window = window;
globalThis.document = document;
globalThis.Image = TTImage;

/* ---------- 主画布 ---------- */
const mainCanvas = IS_TT ? tt.createCanvas() : dummyCanvas();
const mainGameEl = new FakeEl('canvas', 'game');
mainGameEl._cv = mainCanvas;
mainGameEl._ctx = mainCanvas.getContext('2d');
/* 关键：游戏代码里 cv.width/cv.height 必须真正设置原生上屏画布的位图尺寸
 * （抖音上屏 canvas 显示尺寸固定=屏幕，位图由 width/height 决定，防模糊要设 screenWidth*pixelRatio） */
Object.defineProperty(mainGameEl, 'width', { get(){ return mainCanvas.width; }, set(v){ mainCanvas.width = v; } });
Object.defineProperty(mainGameEl, 'height', { get(){ return mainCanvas.height; }, set(v){ mainCanvas.height = v; } });
document._byId.game = mainGameEl;

/* ---------- 触摸桥：tt 触摸 → 游戏 touch 监听，坐标换算逻辑化 ---------- */
let mainElRegistered = null;   // dom-build 完成后指向 body 下的 game 节点（同一 FakeEl，直接复用 mainGameEl）
const ttToLogical = t => ({
  clientX: (t.clientX - LAYOUT.ox) / LAYOUT.scale,
  clientY: (t.clientY - LAYOUT.oy) / LAYOUT.scale,
});
/* 是否命中 UI 按钮（由 ui-renderer 提供）：命中则不派发给游戏（避免点按钮触发发射） */
function ttDispatch(type, touches, rawEv){
  const logical = (touches || []).map(ttToLogical);
  const ev = {
    touches: logical,
    clientX: logical.length ? logical[0].clientX : 0,
    clientY: logical.length ? logical[0].clientY : 0,
    preventDefault(){}, stopPropagation(){},
    changedTouches: logical,
  };
  if (type === 'touchstart' && !_touchLogged) {
    _touchLogged = true;
    console.log('[YYBB] first touchstart at ' + ev.clientX.toFixed(0) + ',' + ev.clientY.toFixed(0));
  }
  if (type === 'touchstart' && typeof uiHitTest === 'function') {
    const hit = uiHitTest(ev.clientX, ev.clientY);
    if (hit) { uiPressAt(ev.clientX, ev.clientY); return; }   // 点在按钮上：不进游戏
  }
  if (type === 'touchend') {
    if (uiPressedEl) { uiReleaseAt(ev.clientX, ev.clientY); return; }  // 按钮点击收尾
  }
  if (type === 'touchend' && ev.clientX === 0 && ev.clientY === 0) { /* 兜底无坐标 */ }
  mainGameEl._trigger(type, ev);
}
if (IS_TT) {
  tt.onTouchStart(e => ttDispatch('touchstart', e.touches || [], e));
  tt.onTouchMove(e => ttDispatch('touchmove', e.touches || [], e));
  /* 注意：touchend 的 touches 为空，抬起位置在 changedTouches 里（按钮抬起命中要用） */
  tt.onTouchEnd(e => ttDispatch('touchend', e.changedTouches || e.touches || [], e));
  tt.onTouchCancel(e => mainGameEl._trigger('touchcancel', { touches: [], preventDefault(){}, stopPropagation(){} }));
  if (tt.setPreferredFramesPerSecond) tt.setPreferredFramesPerSecond(60);
}
/* 帧循环：用 setTimeout 稳定驱动（不依赖真机 canvas.requestAnimationFrame 行为；
 * 回调带毫秒时间戳，与网页版 rAF 语义一致） */
const requestAnimationFrame = fn => setTimeout(() => fn(Date.now()), 16);
globalThis.requestAnimationFrame = requestAnimationFrame;

/* ---------- 阶段日志（[YYBB] 前缀，真机日志面板可见，用于定位卡死环节） ---------- */
let _firstTouch = false;
console.log('[YYBB] adapter ok, IS_TT=' + IS_TT);
try {
  const si = tt.getSystemInfoSync();
  console.log('[YYBB] screen: ' + (si.screenWidth || si.windowWidth) + 'x' + (si.screenHeight || si.windowHeight) + ' dpr=' + (si.pixelRatio || 1));
} catch (e) {}
if (typeof tt.onError === 'function') {
  tt.onError(err => console.error('[YYBB] tt.onError:', err && (err.errMsg || err.message) || err));
}
let _touchLogged = false;


/* ---- next module ---- */

/* ============================================================
 * dom-build.js — 把 index.src.html 的 <body> 结构转成 JS 构建
 * 与原 HTML 一一对应（id / class 保持一致，渲染器按 class 画样式）
 * ============================================================ */
'use strict';

function makeEl(tag, id, className, text){
  const el = document.createElement(tag);
  if (id) { el.id = id; document._register(el); }
  if (className) className.split(/\s+/).forEach(c => c && el.classList.add(c));
  if (text !== undefined) el.textContent = text;
  return el;
}
function makeCanvasEl(id, className, w, h){
  const el = makeEl('canvas', id, className);
  el.width = w; el.height = h;
  return el;
}

const body = makeEl('body', '', '');
document.body = body;

const stage = makeEl('div', 'stage', '');
body.appendChild(stage);

/* 主画布（getContext 走 adapter 的 mainCanvas） */
stage.appendChild(mainGameEl);

/* ---------- 标题卡 ---------- */
const titleCard = makeEl('div', 'titleCard', 'overlay show');
stage.appendChild(titleCard);
titleCard.appendChild(makeEl('div', '', 'logo', '一二布布'));
titleCard.appendChild(makeEl('div', '', 'logoSub', '· 寻 找 一 二 ·'));
const pRow = makeEl('div', '', 'pRow');
titleCard.appendChild(pRow);
pRow.appendChild(makeCanvasEl('pvBubu', 'portrait big', 220, 220));
pRow.appendChild(makeCanvasEl('pvYiyi', 'portrait big', 220, 220));
titleCard.appendChild(makeEl('div', '', 'hint', '布布和一二吵架了…\n一二离家出走，掉进了坑里\n把一二找回来，带她回家吧！'));
titleCard.appendChild(makeEl('button', 'btnStart', 'btn', '开始游戏'));
titleCard.appendChild(makeEl('div', '', 'hint', '玩法：按住屏幕蓄力拉弓 · 拖动瞄准 · 松手发射'));

/* ---------- 剧情卡 ---------- */
const storyCard = makeEl('div', 'storyCard', 'overlay');
stage.appendChild(storyCard);
const storyCardInner = makeEl('div', '', 'card');
storyCard.appendChild(storyCardInner);
storyCardInner.appendChild(makeCanvasEl('pvStory', 'portrait med', 220, 220));
storyCardInner.appendChild(makeEl('div', 'storySpeaker', 'speaker', '布布'));
storyCardInner.appendChild(makeEl('div', 'storyText', 'storyText', '…'));
storyCardInner.appendChild(makeEl('button', 'btnStoryNext', 'btn', '下 一 页'));

/* ---------- 过关卡 ---------- */
const clearCard = makeEl('div', 'clearCard', 'overlay');
stage.appendChild(clearCard);
const clearInner = makeEl('div', '', 'card');
clearCard.appendChild(clearInner);
clearInner.appendChild(makeEl('div', 'clearTitle', 'speaker', '过关啦！'));
const clearStars = makeEl('div', 'clearStars', 'stars');
clearInner.appendChild(clearStars);
clearStars.appendChild(makeEl('span', '', '', '⭐'));
clearStars.appendChild(makeEl('span', '', '', '⭐'));
clearStars.appendChild(makeEl('span', '', '', '⭐'));
const scoreRow = makeEl('div', '', 'scoreRow');
clearInner.appendChild(scoreRow);
const sc1 = makeEl('div', '', 'scoreCell'); scoreRow.appendChild(sc1);
sc1.appendChild(makeEl('div', '', 'hint', '本关分数'));
sc1.appendChild(makeEl('div', 'clearScore', 'bigNum', '0'));
const sc2 = makeEl('div', '', 'scoreCell'); scoreRow.appendChild(sc2);
sc2.appendChild(makeEl('div', '', 'hint', '总分'));
sc2.appendChild(makeEl('div', 'clearTotal', 'bigNum', '0'));
clearInner.appendChild(makeEl('div', 'clearMsg', 'storyText', '继续加油！'));
clearInner.appendChild(makeEl('button', 'btnClearNext', 'btn green', '继 续'));

/* ---------- 结局卡 ---------- */
const endCard = makeEl('div', 'endCard', 'overlay');
stage.appendChild(endCard);
const endInner = makeEl('div', '', 'card wide');
endCard.appendChild(endInner);
endInner.appendChild(makeCanvasEl('pvEndHug', 'portrait', 220, 220));
endInner.appendChild(makeEl('div', 'endSpeaker', 'speaker', '一二'));
endInner.appendChild(makeEl('div', 'endText', 'storyText', '…'));
endInner.appendChild(makeEl('div', 'endTotal', 'bigNum', '总分 0'));
const endBtnRow = makeEl('div', '', 'endBtnRow');
endInner.appendChild(endBtnRow);
endBtnRow.appendChild(makeEl('button', 'btnLetter', 'btn', '💌 看布布的信'));
endBtnRow.appendChild(makeEl('button', 'btnAgain', 'btn pink', '再玩一次'));
endInner.appendChild(makeEl('div', '', 'credits', '一二布布 · 寻找一二\n谢谢你来帮忙找回一二 ♥'));

/* ---------- 布布的信 ---------- */
const letterCard = makeEl('div', 'letterCard', 'overlay');
stage.appendChild(letterCard);
const letterInner = makeEl('div', '', 'letter');
letterCard.appendChild(letterInner);
letterInner.appendChild(makeEl('div', '', 'letterHead', '💌 给 一 二 的 信'));
letterInner.appendChild(makeEl('div', 'letterBody', 'letterBody',
  '致一二：\n\n我是布布，我笨笨的，不知道应该怎么对你好，\n只能用我拙劣的方式表达喜欢。\n\n可是啊，我还是想永远和你在一起，\n把小笨蛋糕分你一半，把星星都摘给你。\n\n原谅布布的笨拙，好吗？'));
letterInner.appendChild(makeEl('div', '', 'letterSign', '—— 永远想你的 布布 ♥'));
letterInner.appendChild(makeEl('button', 'btnLetterClose', 'btn green', '收 起 信'));

/* ---------- 游戏 HUD ---------- */
const hud = makeEl('div', 'hud', '');
stage.appendChild(hud);
const hudTop = makeEl('div', '', 'hudTop');
hud.appendChild(hudTop);
hudTop.appendChild(makeEl('div', 'hudTime', 'pill', '⏳ 60'));
hudTop.appendChild(makeEl('div', 'hudLevel', 'pill', '树洞'));
hudTop.appendChild(makeEl('div', 'hudScore', 'pill', '⭐ 0'));
hudTop.appendChild(makeEl('button', 'muteBtn', 'muteBtn', '🔊'));
const hudBottom = makeEl('div', 'hudBottom', 'hudBottom');
hud.appendChild(hudBottom);
/* 换角按钮：原 HTML 里 display:none 隐藏，移植版同样不渲染（见 ui-renderer） */
const charBtn = makeEl('button', 'charBtn', 'charBtn');
hudBottom.appendChild(charBtn);
const miniBubu = makeEl('div', 'miniBubu', 'charMini'); charBtn.appendChild(miniBubu);
miniBubu.appendChild(makeCanvasEl('miniBubuCv', '', 60, 60));
const miniYiyi = makeEl('div', 'miniYiyi', 'charMini'); charBtn.appendChild(miniYiyi);
miniYiyi.appendChild(makeCanvasEl('miniYiyiCv', '', 60, 60));
charBtn.appendChild(makeEl('div', '', 'charLabel', '换角'));

/* ---------- toast ---------- */
stage.appendChild(makeEl('div', 'toast', ''));

console.log('[YYBB] dom-build ok, elements=' + Object.keys(document._byId).length);


/* ---- next module ---- */

/* ============================================================
 * ui-renderer.js — Canvas UI 渲染器
 * 用 Canvas 2D 模拟 index.src.html 的 CSS 界面：
 *   - DOM 树（dom-build.js 构建）是状态源：classList/textContent/头像 canvas
 *   - 每帧按 class 绘制：overlay / card / btn / portrait / pill / toast…
 *   - 命中测试：渲染时登记可点击元素矩形 → 触摸 up 时触发 click（含冒泡）
 * 注意：坐标均为游戏逻辑坐标（420×760）
 * ============================================================ */
'use strict';

/* ---------- 命中测试 ---------- */
let uiHitList = [];
let uiPressedEl = null;
function uiHitTest(x, y){
  for (let i = uiHitList.length - 1; i >= 0; i--) {   // 后渲染的在最上层
    const h = uiHitList[i];
    if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h.el;
  }
  return null;
}
function uiPressAt(x, y){ uiPressedEl = uiHitTest(x, y) || null; return uiPressedEl; }
function uiReleaseAt(x, y){
  const el = uiPressedEl;
  uiPressedEl = null;
  if (el && uiHitTest(x, y) === el) el.dispatchClick();
  return !!el;
}

/* ---------- 工具 ---------- */
const $ui = id => document.getElementById(id);
function rr(ctx, x, y, w, h, r){
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function tx(ctx, text, x, y, size, weight, color, align){
  ctx.font = (weight || '') + ' ' + size + 'px sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = align || 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}
function textW(ctx, text, size, weight){
  ctx.font = (weight || '') + ' ' + size + 'px sans-serif';
  return ctx.measureText(text).width;
}
function multiLine(ctx, text, x, y, lh, size, weight, color, align){
  const lines = String(text).split('\n');
  lines.forEach((ln, i) => tx(ctx, ln, x, y + i * lh, size, weight, color, align));
  return lines.length * lh;
}

/* ---------- 样式常量（对照 index.src.html 的 CSS） ---------- */
const BTN_VARIANTS = {
  default: { g1: '#FFB74D', g2: '#F59A23', shadow: '#C67A14' },
  green:   { g1: '#8FD47C', g2: '#5FB44A', shadow: '#3E8A2E' },
  pink:    { g1: '#FFB0C0', g2: '#F2758F', shadow: '#C94E6A' },
};

/* ---------- 基础组件 ---------- */
function drawBtn(ctx, x, y, w, h, label, variant, pressed, size){
  const v = BTN_VARIANTS[variant] || BTN_VARIANTS.default;
  const fs = size || 22;
  const dy = pressed ? 3 : 0;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = v.shadow;                                   // 底部厚边
  rr(ctx, x + 2, y + dy + 4, w - 4, h - 4, h); ctx.fill();
  const g = ctx.createLinearGradient(0, y + dy, 0, y + dy + h);
  g.addColorStop(0, v.g1); g.addColorStop(1, v.g2);
  ctx.fillStyle = g;                                          // 渐变主体
  rr(ctx, x, y + dy, w, h - 4, h); ctx.fill();
  tx(ctx, label, x + w / 2, y + dy + h / 2 - 2, fs, '700', '#FFFFFF');
  ctx.restore();
}
function drawPill(ctx, x, y, w, h, text, low, blink){
  ctx.save();
  ctx.globalAlpha = low && blink ? 0.55 : 1;
  ctx.fillStyle = low ? '#FFE1E1' : '#FFFBF0';
  rr(ctx, x, y, w, h, h / 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = low ? '#F0A0A0' : '#E8CB8F';
  ctx.lineWidth = 2;
  rr(ctx, x, y, w, h, h / 2); ctx.stroke();
  tx(ctx, text, x + w / 2, y + h / 2 + 1, 17, '800', low ? '#C0392B' : '#7A4B12');
  ctx.restore();
}
function drawPortraitBox(ctx, cx, cy, r, canvasId){
  const cvEl = document.getElementById(canvasId);
  const img = cvEl && cvEl._ctx ? cvEl._ctx.canvas : null;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip();
  if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = '#BFDFAE'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, r - 1.5, 0, TAU); ctx.stroke();
  ctx.restore();
}

/* ---------- 各屏 ---------- */
function drawTitleCard(ctx){
  ctx.fillStyle = 'rgba(255,246,229,.97)';
  ctx.fillRect(0, 0, W, H);
  tx(ctx, '一二布布', 210, 104, 44, '900', '#7A4B12');
  tx(ctx, '· 寻 找 一 二 ·', 210, 156, 16, '', '#B08A4F');
  drawPortraitBox(ctx, 150, 258, 75, 'pvBubu');
  drawPortraitBox(ctx, 270, 258, 75, 'pvYiyi');
  multiLine(ctx, '布布和一二吵架了…\n一二离家出走，掉进了坑里\n把一二找回来，带她回家吧！', 210, 388, 22, 14, '', '#B08A4F');
  /* 开始按钮 */
  const bw = textW(ctx, '开始游戏', 22, '700') + 84, bh = 54;
  const bx = 210 - bw / 2, by = 462;
  drawBtn(ctx, bx, by, bw, bh, '开始游戏', 'default', uiPressedEl === $ui('btnStart'));
  hitEl($ui('btnStart'), bx, by, bw, bh);
  tx(ctx, '玩法：按住屏幕蓄力拉弓 · 拖动瞄准 · 松手发射', 210, 556, 14, '', '#B08A4F');
}

function drawStoryCard(ctx){
  ctx.fillStyle = 'rgba(255,246,229,.97)';
  ctx.fillRect(0, 0, W, H);
  const top = 170, w = 360, h = 430, x = (W - w) / 2;
  /* 卡片 */
  ctx.save();
  ctx.fillStyle = '#FFFDF6';
  rr(ctx, x, top, w, h, 24); ctx.fill();
  ctx.strokeStyle = '#F3DCB0'; ctx.lineWidth = 3;
  rr(ctx, x, top, w, h, 24); ctx.stroke();
  ctx.restore();
  drawPortraitBox(ctx, 210, top + 26 + 70, 70, 'pvStory');
  tx(ctx, $ui('storySpeaker').textContent, 210, top + 178, 15, '700', '#B08A4F');
  const text = $ui('storyText').textContent;
  const tlh = 31;
  multiLine(ctx, text, 210, top + 226, tlh, 19, '', '#6B4F2A');
  /* 下一页按钮 */
  const bw = textW(ctx, '下 一 页', 22, '700') + 84, bh = 54;
  const bx = 210 - bw / 2, by = top + h - 26 - bh;
  drawBtn(ctx, bx, by, bw, bh, '下 一 页', 'default', uiPressedEl === $ui('btnStoryNext'));
  hitEl($ui('btnStoryNext'), bx, by, bw, bh);
  /* 整卡可点（翻页）——按钮命中优先（stopPropagation 冒泡拦截） */
  hitEl($ui('storyCard'), x, top, w, h);
}

function drawClearCard(ctx){
  ctx.fillStyle = 'rgba(255,246,229,.97)';
  ctx.fillRect(0, 0, W, H);
  const top = 200, w = 360, h = 360, x = (W - w) / 2;
  ctx.save();
  ctx.fillStyle = '#FFFDF6';
  rr(ctx, x, top, w, h, 24); ctx.fill();
  ctx.strokeStyle = '#F3DCB0'; ctx.lineWidth = 3;
  rr(ctx, x, top, w, h, 24); ctx.stroke();
  ctx.restore();
  tx(ctx, $ui('clearTitle').textContent, 210, top + 44, 15, '700', '#B08A4F');
  /* 星星 */
  const stars = $ui('clearStars').children;
  ctx.font = '40px sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let sx = 210 - (stars.length - 1) * 30;
  stars.forEach(s => {
    ctx.save();
    ctx.globalAlpha = s.classList.contains('starDim') ? 0.35 : 1;
    ctx.fillText('⭐', sx, top + 92);
    ctx.restore();
    sx += 60;
  });
  /* 分数行 */
  tx(ctx, '本关分数', 210 - 60, top + 142, 14, '', '#B08A4F');
  tx(ctx, '总分', 210 + 60, top + 142, 14, '', '#B08A4F');
  tx(ctx, $ui('clearScore').textContent, 210 - 60, top + 176, 34, '900', '#7A4B12');
  tx(ctx, $ui('clearTotal').textContent, 210 + 60, top + 176, 34, '900', '#7A4B12');
  multiLine(ctx, $ui('clearMsg').textContent, 210, top + 222, 31, 19, '', '#6B4F2A');
  /* 继续按钮 */
  const bw = textW(ctx, '继 续', 22, '700') + 84, bh = 54;
  const bx = 210 - bw / 2, by = top + h - 26 - bh;
  drawBtn(ctx, bx, by, bw, bh, '继 续', 'green', uiPressedEl === $ui('btnClearNext'));
  hitEl($ui('btnClearNext'), bx, by, bw, bh);
}

function drawEndCard(ctx){
  ctx.fillStyle = 'rgba(255,246,229,.97)';
  ctx.fillRect(0, 0, W, H);
  const text = $ui('endText').textContent;
  const n = text.split('\n').length;
  const cardH = 26 + 150 + 12 + 22 + 12 + n * 31 + 18 + 34 + 24 + 54 + 26 + 46 + 26;
  const top = Math.max(20, (H - cardH) / 2), w = 380, x = (W - w) / 2;
  ctx.save();
  ctx.fillStyle = '#FFFDF6';
  rr(ctx, x, top, w, cardH, 24); ctx.fill();
  ctx.strokeStyle = '#F3DCB0'; ctx.lineWidth = 3;
  rr(ctx, x, top, w, cardH, 24); ctx.stroke();
  ctx.restore();
  drawPortraitBox(ctx, 210, top + 26 + 75, 75, 'pvEndHug');
  tx(ctx, $ui('endSpeaker').textContent, 210, top + 150 + 12 + 22, 15, '700', '#B08A4F');
  const ty = top + 150 + 12 + 22 + 26 + 12;
  multiLine(ctx, text, 210, ty, 31, 19, '', '#6B4F2A');
  const totalY = ty + n * 31 + 18;
  tx(ctx, $ui('endTotal').textContent, 210, totalY, 34, '900', '#7A4B12');
  /* 两个按钮横排（小号） */
  const bh = 50, by = totalY + 24 + 28;
  const bw1 = textW(ctx, '💌 看布布的信', 17, '700') + 44;
  const bw2 = textW(ctx, '再玩一次', 17, '700') + 44;
  const gap = 12;
  let bx1 = x + 24, bx2 = x + w - 24 - bw2;
  if (bx1 + bw1 + gap > bx2) { bx1 = 210 - (bw1 + gap + bw2) / 2; bx2 = bx1 + bw1 + gap; }
  drawBtn(ctx, bx1, by, bw1, bh, '💌 看布布的信', 'default', uiPressedEl === $ui('btnLetter'), 17);
  drawBtn(ctx, bx2, by, bw2, bh, '再玩一次', 'pink', uiPressedEl === $ui('btnAgain'), 17);
  hitEl($ui('btnLetter'), bx1, by, bw1, bh);
  hitEl($ui('btnAgain'), bx2, by, bw2, bh);
  const cy0 = by + bh + 26;
  multiLine(ctx, '一二布布 · 寻找一二\n谢谢你来帮忙找回一二 ♥', 210, cy0, 23, 13, '', '#B08A4F');
}

function drawLetterCard(ctx){
  ctx.fillStyle = 'rgba(255,246,229,.97)';
  ctx.fillRect(0, 0, W, H);
  const bodyEl = $ui('letterBody');
  const n = bodyEl.textContent.split('\n').length;
  const cardH = 28 + 30 + 18 + n * 33 + 26 + 26 + 54 + 28;
  const top = Math.max(20, (H - cardH) / 2), w = 340, x = (W - w) / 2;
  ctx.save();
  ctx.fillStyle = '#FFF8E7';
  rr(ctx, x, top, w, cardH, 12); ctx.fill();
  ctx.strokeStyle = '#E8D5AC'; ctx.lineWidth = 1;
  rr(ctx, x, top, w, cardH, 12); ctx.stroke();
  /* 横线纹理 */
  ctx.strokeStyle = 'rgba(180,140,80,.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let yy = top + 66; yy < top + cardH - 60; yy += 28) { ctx.moveTo(x + 22, yy); ctx.lineTo(x + w - 22, yy); }
  ctx.stroke();
  ctx.restore();
  tx(ctx, '💌 给 一 二 的 信', 210, top + 40, 19, '700', '#7A4B12');
  multiLine(ctx, bodyEl.textContent, 210, top + 88, 33, 16.5, '', '#5A4326');
  tx(ctx, '—— 永远想你的 布布 ♥', 210, top + 88 + n * 33 + 20, 16.5, '700', '#9A6B2A');
  const bw = textW(ctx, '收 起 信', 22, '700') + 84, bh = 54;
  const bx = 210 - bw / 2, by = top + cardH - 28 - bh;
  drawBtn(ctx, bx, by, bw, bh, '收 起 信', 'green', uiPressedEl === $ui('btnLetterClose'));
  hitEl($ui('btnLetterClose'), bx, by, bw, bh);
}

function drawHud(ctx){
  const hud = $ui('hud');
  if (!hud.classList.contains('show')) return;
  const topInset = uiSafeTop();
  const y = topInset + 10;
  const bh = 34;
  /* 时间 / 关卡 / 分数 / 静音 */
  const t = $ui('hudTime');
  const tw = textW(ctx, t.textContent, 17, '800') + 28;
  const low = t.classList.contains('timeLow');
  const blink = Math.sin(Game.animT * 8) > 0;
  drawPill(ctx, 12, y, tw, bh, t.textContent, low, blink);
  const lv = $ui('hudLevel');
  const lw = textW(ctx, lv.textContent, 17, '800') + 28;
  drawPill(ctx, 210 - lw / 2, y, lw, bh, lv.textContent, false, false);
  const sc = $ui('hudScore');
  const sw = textW(ctx, sc.textContent, 17, '800') + 28;
  drawPill(ctx, 420 - 12 - 44 - 12 - sw, y, sw, bh, sc.textContent, false, false);
  /* 静音按钮 */
  const mx = 420 - 12 - 44, my = y - 5;
  ctx.save();
  ctx.fillStyle = '#FFFBF0';
  ctx.beginPath(); ctx.arc(mx + 22, my + 22, 22, 0, TAU); ctx.fill();
  ctx.strokeStyle = '#E8CB8F'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(mx + 22, my + 22, 22, 0, TAU); ctx.stroke();
  tx(ctx, $ui('muteBtn').textContent, mx + 22, my + 22, 20, '', '#7A4B12');
  ctx.restore();
  hitEl($ui('muteBtn'), mx, my, 44, 44);
}

function drawToast(ctx){
  const toast = $ui('toast');
  if (!toast.classList.contains('show') || !toast.textContent) return;
  const bottomInset = uiSafeBottom();
  const y = H - 120 - bottomInset - 20;
  const w = textW(ctx, toast.textContent, 16, '700') + 44, h = 40;
  const x = 210 - w / 2;
  ctx.save();
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = '#5A3C14';
  rr(ctx, x, y, w, h, h / 2); ctx.fill();
  ctx.globalAlpha = 1;
  tx(ctx, toast.textContent, 210, y + h / 2 + 1, 16, '700', '#FFF6E0');
  ctx.restore();
}

/* ---------- 安全区 ---------- */
function uiSafeTop(){
  try {
    const info = tt.getSystemInfoSync();
    const sa = info.safeArea;
    if (!sa) return 0;
    return Math.max(0, (sa.top - LAYOUT.oy) / LAYOUT.scale);
  } catch (e) { return 0; }
}
function uiSafeBottom(){
  try {
    const info = tt.getSystemInfoSync();
    const sa = info.safeArea;
    if (!sa) return 0;
    return Math.max(0, (info.windowHeight - sa.bottom - LAYOUT.oy) / LAYOUT.scale);
  } catch (e) { return 0; }
}

/* ---------- 主入口 ---------- */
function renderUI(ctx){
  uiHitList.length = 0;
  if ($ui('hud').classList.contains('show')) drawHud(ctx);
  drawToast(ctx);
  if ($ui('titleCard').classList.contains('show')) drawTitleCard(ctx);
  if ($ui('storyCard').classList.contains('show')) drawStoryCard(ctx);
  if ($ui('clearCard').classList.contains('show')) drawClearCard(ctx);
  if ($ui('endCard').classList.contains('show')) drawEndCard(ctx);
  if ($ui('letterCard').classList.contains('show')) drawLetterCard(ctx);
}
function hitEl(el, x, y, w, h){ if (el) uiHitList.push({ el, x, y, w, h }); }

console.log('[YYBB] ui-renderer ok');


/* ---- next module ---- */

/* ============================================================
 * game-core.js — 从 index.src.html 提取的游戏核心（抖音小游戏版）
 * 修改点：assetURL 指向包内 assets/ 目录；AudioSys 增加 tt 分支；
 *        resize 全屏适配；frame 末尾渲染 Canvas UI
 * ============================================================ */
'use strict';
/* ============================================================
 * 一二布布 · 寻找一二  —— 黄金矿工式单机小游戏（瞄准版）
 * 单文件、零依赖、零网络请求，可离线运行于 iPhone Safari
 * ============================================================ */

/* ===== 1. 常量与配置 ===== */
const W = 420, H = 760;                 // 逻辑画布尺寸（竖屏）
const SURFACE_Y = 168;                  // 地表高度（钩爪原点）
const AIM_MAX = 1.15;                   // 瞄准角度限制 rad（玩家手动瞄准）
const ROPE_START = 0;                   // 初始绳长（未操作时钩锁完全缩起）
const CHAR = {
  bubu: { key:'bubu', name:'布布', power:1.25, winch:255, drop:440, canBig:true,  bubble:['一二别怕，我来啦！','嘿咻——','抱紧我！'] },
  yiyi: { key:'yiyi', name:'一二', power:1.0,  winch:335, drop:480, canBig:false, bubble:['我来帮你啦！','加油布布！','找到我自己啦！'] },
};
const LEVELS = [];   // 见下方 buildLevels()

/* ===== 2. 工具函数 ===== */
const rand  = (a, b) => a + Math.random() * (b - a);
const irand = (a, b) => Math.floor(rand(a, b + 1));
const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const lerp  = (a, b, t) => a + (b - a) * t;
const easeOut = t => 1 - (1 - t) * (1 - t);
const TAU = Math.PI * 2;
function dist(x1, y1, x2, y2){ const dx = x1 - x2, dy = y1 - y2; return Math.sqrt(dx*dx + dy*dy); }
function hexToRgb(hex){ const n = parseInt(hex.slice(1), 16); return [(n>>16)&255, (n>>8)&255, n&255]; }
function shade(hex, f){ const [r,g,b] = hexToRgb(hex); const t = f < 0 ? 0 : 255;
  return `rgb(${Math.round(lerp(r, t, Math.abs(f)))},${Math.round(lerp(g, t, Math.abs(f)))},${Math.round(lerp(b, t, Math.abs(f)))})`; }
/* 可复现伪随机（关卡装饰用） */
function makeRng(seed){ let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

/* ===== 2.5 素材加载（精灵 / GIF / WAV，内嵌与目录双通道） ===== */
function assetURL(p){ return 'assets/' + p; }    // 抖音版：素材为包内文件（build-douyin.js 拆出）
const S_W = 168, S_H = 181;             // 精灵源尺寸
/* 各帧组角色实际包围盒（精灵图 168×181 中角色仅占中间 ~80px，需裁剪后放大） */
const SPRITE_CROP = {
  bubuIdle: [44, 99, 80, 82], bubuSad: [44, 99, 80, 82],
  yierIdle: [44, 99, 80, 82], yierSad: [44, 99, 80, 82], yierWait: [44, 99, 80, 82],
  yierLove: [44, 99, 80, 82], yierSleep: [44, 99, 80, 82],
  duoHug: [28, 97, 112, 84], duoHeart: [44, 97, 80, 84],
};
function spriteSeq(prefix, n, step){    // 如 bubu_idle_000..018
  const a = [];
  for (let i = 0; i < n; i++) a.push(prefix + '_' + String(i * step).padStart(3, '0') + '.png');
  return a;
}
const SPRITE_FILES = {
  bubuIdle:  spriteSeq('sprites/bubu_idle',  19, 1),
  bubuSad:   spriteSeq('sprites/bubu_sad',   13, 2),
  yierIdle:  spriteSeq('sprites/yier_idle',  15, 2),
  yierSad:   spriteSeq('sprites/yier_sad',   12, 2),
  yierSleep: spriteSeq('sprites/yier_sleep',  7, 3),
  yierWait:  spriteSeq('sprites/yier_wait',   7, 2),
  yierLove:  spriteSeq('sprites/yier_love',  14, 2),
  duoHug:    spriteSeq('sprites/duo_hug',    10, 1),
  duoHeart:  spriteSeq('sprites/duo_heart',   9, 1),
};
const GIF_FILES = { hug: 'hug.gif', heart: 'heart.gif', crying: 'crying1.gif', shocked: 'shocked.gif' };
const WAV_FILES = {
  drop: 'drop_001.wav', grab: 'pluck_001.wav', coin: 'confirmation_001.wav', star: 'confirmation_002.wav',
  hour: 'maximize_001.wav', empty: 'error_004.wav', rockFail: 'glass_002.wav',
  switchSound: 'select_007.wav', click: 'click_002.wav', clue: 'confirmation_003.wav', timeup: 'tick_001.wav',
  bubuIntro: '_bubu_self_introduction.wav', yierIntro: '_yier_self_introduction.wav',
};
const Assets = {
  sprites: {}, gifs: {},
  init(){
    if (typeof Image === 'undefined') return;      // node 无头环境跳过
    for (const k in SPRITE_FILES)
      this.sprites[k] = SPRITE_FILES[k].map(p => { const img = new Image(); img.src = assetURL(p); return img; });
    for (const k in GIF_FILES) { const img = new Image(); img.src = assetURL(GIF_FILES[k]); this.gifs[k] = img; }
  },
  setGif(id, key){ const el = document.getElementById(id); if (el && this.gifs[key]) el.src = this.gifs[key].src; },
};
/* 按时间播放精灵帧（按角色包围盒裁剪，未加载完成返回 false → 调用方回退程序化绘制） */
function drawSpriteFrames(ctx, key, x, y, targetH, t, fps){
  const arr = Assets.sprites[key];
  if (!arr || !arr.length) return false;
  const f = arr[Math.floor(t * fps) % arr.length];
  if (!f || !f.complete || !f.naturalWidth) return false;
  const c = SPRITE_CROP[key];
  if (c) {
    const w = targetH * c[3] / c[2];
    ctx.drawImage(f, c[0], c[1], c[2], c[3], x - w / 2, y - targetH, w, targetH);
  } else {
    const w = targetH * S_W / S_H;
    ctx.drawImage(f, x - w / 2, y - targetH, w, targetH);
  }
  return true;
}
function gifSrc(key){ return assetURL(GIF_FILES[key]); }

/* ===== 3. 音频引擎（素材 WAV + 合成后备） ===== */
const AudioSys = {
  ctx: null, master: null, muted: false, bgmOn: false,
  _wbuf: {},               // 解码后的 WAV 缓冲
  _bgmTimer: null, _noteIdx: 0, _nextT: 0,
  ensure() {   // iOS 必须在用户手势里首次调用
    if (this.ctx) { try { if (this.ctx.state === 'suspended') this.ctx.resume(); } catch (e) {} return; }
    if (IS_TT) {
      /* 抖音：优先 WebAudio（合成音效/BGM 完整保留）；无则退回 innerAudio 播 WAV */
      try {
        const WAC = typeof tt.createWebAudioContext === 'function' ? tt.createWebAudioContext() : null;
        if (WAC && WAC.createGain) { this.ctx = WAC; this.ctx.sampleRate = this.ctx.sampleRate || 44100; }
      } catch (e) { this.ctx = null; }
      if (this.ctx) {
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        if (this.ctx.destination && this.master.connect) this.master.connect(this.ctx.destination);
        this._loadWavs();
      } else {
        this._innerMode = true;   // 无 WebAudio：音效/语音走 innerAudioContext（BGM 跳过）
      }
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
    this._loadWavs();
  },
  _loadWavs(){
    if (IS_TT) {
      /* 抖音：无 fetch，用文件系统读 WAV → decodeAudioData */
      try {
        const fs = tt.getFileSystemManager();
        if (!fs || !fs.readFile) return;
        for (const k in WAV_FILES) {
          fs.readFile({
            filePath: assetURL(WAV_FILES[k]),
            success: res => {
              try {
                const ab = res.data;
                if (!ab) return;
                const p = this.ctx.decodeAudioData(ab);
                if (p && p.then) p.then(b => { this._wbuf[k] = b; }).catch(() => {});
              } catch (e) {}
            },
            fail: () => {},
          });
        }
      } catch (e) {}
      return;
    }
    if (typeof fetch === 'undefined') return;
    for (const k in WAV_FILES) {
      fetch(assetURL(WAV_FILES[k]))
        .then(r => r.arrayBuffer())
        .then(ab => this.ctx.decodeAudioData(ab))
        .then(b => { this._wbuf[k] = b; })
        .catch(() => {});
    }
  },
  /* 播放素材 wav；未就绪返回 false */
  _wav(key, vol){
    if (this.muted) return false;
    if (this._innerMode) {
      /* 无 WebAudio：直接用 innerAudioContext 播放包内 WAV（每次新建，短音效可接受） */
      try {
        const a = tt.createInnerAudioContext();
        a.src = assetURL(WAV_FILES[key]);
        a.volume = vol || 1;
        a.play();
        a.onError(() => {});
        return true;
      } catch (e) { return false; }
    }
    if (!this.ctx) return false;
    const b = this._wbuf[key];
    if (!b) return false;
    const s = this.ctx.createBufferSource(); s.buffer = b;
    const g = this.ctx.createGain(); g.gain.value = vol || 1;
    s.connect(g); g.connect(this.master); s.start();
    return true;
  },
  playVoice(key){ this.ensure(); this._wav(key, 1); },
  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  },
  _tone(freq, dur, type, vol, when, slideTo) {
    if (!this.ctx || this.muted) return;
    try {   // 真机 WebAudio 未真正运行时 start() 可能抛异常，绝不能打断触摸链路
      const t0 = this.ctx.currentTime + (when || 0);
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(this.master);
      o.start(t0); o.stop(t0 + dur + 0.05);
    } catch (e) {}
  },
  _noise(dur, f0, f1, vol, type) {
    if (!this.ctx || this.muted) return;
    try {
      const t0 = this.ctx.currentTime;
      const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource(); src.buffer = buf;
      const f = this.ctx.createBiquadFilter(); f.type = type || 'bandpass';
      f.Q.value = 0.9;
      f.frequency.setValueAtTime(f0, t0);
      f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol || 0.2, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(f); f.connect(g); g.connect(this.master);
      src.start(t0); src.stop(t0 + dur + 0.05);
    } catch (e) {}
  },
  /* ---- 各种音效：素材 wav 优先，未就绪用合成后备 ---- */
  sfxDrop(){ if (!this._wav('drop')) this._noise(0.18, 2600, 500, 0.10, 'bandpass'); },
  sfxGrab(){ if (!this._wav('grab')) { this._tone(620, 0.09, 'triangle', 0.16); this._tone(930, 0.14, 'triangle', 0.12, 0.05); } },
  sfxCoin(){ if (!this._wav('coin')) { this._tone(880, 0.08, 'sine', 0.14); this._tone(1318, 0.16, 'sine', 0.12, 0.06); } },
  sfxStar(){ if (!this._wav('star')) { this._tone(1046, 0.07, 'triangle', 0.14); this._tone(1568, 0.09, 'triangle', 0.12, 0.05); this._tone(2093, 0.16, 'triangle', 0.10, 0.11); } },
  sfxHour(){ if (!this._wav('hour')) { this._tone(660, 0.1, 'sine', 0.13); this._tone(990, 0.2, 'sine', 0.11, 0.08); } },
  sfxEmpty(){ if (!this._wav('empty')) this._tone(300, 0.18, 'sawtooth', 0.07, 0, 150); },
  sfxRockFail(){ if (!this._wav('rockFail')) { this._noise(0.3, 300, 90, 0.22, 'lowpass'); this._tone(90, 0.25, 'sine', 0.2, 0, 60); } },
  sfxSwitch(){ if (!this._wav('switchSound')) { this._tone(523, 0.09, 'triangle', 0.14); this._tone(659, 0.14, 'triangle', 0.13, 0.07); } },
  sfxClue(){ if (!this._wav('clue')) { [523, 659, 784, 1046].forEach((f, i) => this._tone(f, 0.22, 'triangle', 0.13, i * 0.09)); } },
  sfxTimeup(){ if (!this._wav('timeup')) { this._tone(392, 0.25, 'sine', 0.1, 0, 330); this._tone(262, 0.4, 'sine', 0.1, 0.22, 220); } },
  sfxCall(){ this._tone(880, 0.12, 'sine', 0.05); this._tone(1175, 0.2, 'sine', 0.04, 0.1); },   // 一二的呼唤（柔和铃音）
  sfxWin(){ [523, 659, 784, 1046].forEach((f, i) => this._tone(f, 0.3, 'sine', 0.12, i * 0.11)); [659, 784].forEach(f => this._tone(f, 0.4, 'sine', 0.09, 0.45)); },
  sfxWake(){ this._tone(587, 0.12, 'triangle', 0.14); this._tone(740, 0.12, 'triangle', 0.12, 0.1); this._tone(880, 0.2, 'triangle', 0.12, 0.2); },
  sfxTada(){
    const mel = [523, 587, 659, 784, 880, 1046, 880, 1046];
    mel.forEach((f, i) => this._tone(f, 0.32, 'triangle', 0.12, i * 0.16));
    [261, 329, 392].forEach(f => this._tone(f, 0.7, 'sine', 0.07, 0.3));
  },
  /* ---- 背景音乐：音乐盒式五声音阶循环 ---- */
  bgmStart() {
    if (this.bgmOn) return; this.bgmOn = true;
    if (this._innerMode) return;   // 无 WebAudio：合成 BGM 不可用，跳过
    this._noteIdx = irand(0, 4); this._nextT = 0;
    this._bgmTimer = setInterval(() => this._bgmTick(), 180);
  },
  bgmStop(){ this.bgmOn = false; if (this._bgmTimer) { clearInterval(this._bgmTimer); this._bgmTimer = null; } },
  _bgmTick() {
    if (!this.ctx || this.muted || !this.bgmOn) return;
    const now = this.ctx.currentTime;
    if (!(now > 0)) return;   // 防死循环：WebAudio 未真正运行时 currentTime 恒 0，_nextT 永远追不上
    let guard = 0;
    while (this._nextT < now + 0.6 && guard++ < 8) {
      const scale = [523, 587, 659, 784, 880, 1046, 880, 784];
      let step = Math.random() < 0.5 ? (Math.random() < 0.5 ? 1 : -1) : (Math.random() < 0.5 ? 2 : -2);
      this._noteIdx = clamp(this._noteIdx + step, 0, scale.length - 1);
      const f = scale[this._noteIdx];
      const t0 = this._nextT;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.035, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.8);
      o.connect(g); g.connect(this.master);
      o.start(t0); o.stop(t0 + 0.85);
      if (Math.random() < 0.25) this._tone(f * 2, 0.5, 'sine', 0.012, this._nextT - now + 0.03);
      this._nextT += Math.random() < 0.2 ? 0.55 : 0.42;
    }
  },
};

/* ===== 4. 角色绘制器（全程序化，两个角色的所有动画帧） ===== */
/* 状态：idle 待机 / happy 开心 / sad 难过 / focus 专注 / sleep 睡觉 / wake 惊醒 */
function charSkin(who){
  if (who === 'yiyi') return {
    body:'#FAF5E8', outline:'#D8CFB8', belly:'#FFFFFF',
    ear:'#2E2E2E', hand:'#2E2E2E', foot:'#2E2E2E',
    blush:'rgba(255,140,150,.55)', nose:'#5A4A3A',
    accent:'#2E2E2E',      // 蝴蝶领结
  };
  return {
    body:'#A9714B', outline:'#8A5636', belly:'#DDB88F',
    ear:'#A9714B', earIn:'#8A5636', hand:'#A9714B', foot:'#A9714B',
    blush:'rgba(255,150,110,.5)', nose:'#5A3A26',
    accent:null,
  };
}
function isBlink(t, seed){ const p = (t * 1.1 + seed) % 3.4; return p < 0.14; }
/* 主体：x,y 为脚底中心，s 为整体缩放（身高约 100*s） */
function drawCharacter(ctx, who, x, y, s, state, t, opts){
  opts = opts || {};
  const seed = opts.seed || 0;
  const skin = charSkin(who);
  const bob = state === 'idle' ? Math.sin(t * 2.2 + seed) * 2 * s : 0;
  const squ = state === 'happy' ? (1 + Math.sin(t * 14) * 0.06) : 1;   // 开心跳跳
  const yB = y - bob;
  ctx.save();
  ctx.translate(x, yB);
  ctx.scale(squ, 2 - squ);          // 压扁拉伸
  ctx.scale(opts.flip || 1, 1);
  if (state === 'sad') ctx.rotate(0.06 * Math.sin(t * 3));             // 沮丧微晃
  const h = 100;                     // 身高单位
  const headR = 34, bodyW = 52, bodyH = 40;
  const headY = -h + 6, bodyY = -bodyH + 6;
  const earW = 15, earH = who === 'yiyi' ? 20 : 16, earX = 15;
  const earTilt = Math.sin(t * 1.7 + seed) * 0.09;                     // 耳朵抖动
  const blink = isBlink(t, seed);

  /* 腿与脚 */
  ctx.fillStyle = skin.body;
  ctx.beginPath(); ctx.ellipse(-13, -19, 6, 7, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(13, -19, 6, 7, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = skin.foot;
  ctx.beginPath(); ctx.ellipse(-13, -6, 9, 6.5, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(13, -6, 9, 6.5, 0, 0, TAU); ctx.fill();
  /* 后耳 */
  ctx.save(); ctx.translate(-earX, headY - headR + 8); ctx.rotate(-0.3 + earTilt);
  ctx.fillStyle = skin.ear; ctx.beginPath(); ctx.ellipse(0, 0, earW * 0.62, earH, 0, 0, TAU); ctx.fill();
  ctx.restore();
  /* 身体 */
  ctx.fillStyle = skin.body;
  ctx.beginPath(); ctx.ellipse(0, bodyY - bodyH / 2, bodyW / 2, bodyH / 2 + 4, 0, 0, TAU); ctx.fill();
  /* 肚皮 */
  ctx.fillStyle = skin.belly;
  ctx.beginPath(); ctx.ellipse(0, bodyY - bodyH / 2 + 4, bodyW / 2 - 9, bodyH / 2 - 6, 0, 0, TAU); ctx.fill();
  /* 前耳 */
  ctx.save(); ctx.translate(earX, headY - headR + 8); ctx.rotate(0.3 - earTilt);
  ctx.fillStyle = skin.ear; ctx.beginPath(); ctx.ellipse(0, 0, earW * 0.62, earH, 0, 0, TAU); ctx.fill();
  if (skin.earIn){ ctx.fillStyle = skin.earIn; ctx.beginPath(); ctx.ellipse(0, 2, earW * 0.32, earH * 0.5, 0, 0, TAU); ctx.fill(); }
  ctx.restore();
  /* 脑袋 */
  ctx.fillStyle = skin.body;
  ctx.beginPath(); ctx.arc(0, headY, headR, 0, TAU); ctx.fill();
  /* 手臂 */
  ctx.fillStyle = skin.hand;
  const armA = state === 'happy' ? -2.4 : (state === 'sad' ? 0.4 : -0.15);
  ctx.save(); ctx.translate(-bodyW / 2 + 4, bodyY - bodyH * 0.55); ctx.rotate(armA + (state === 'idle' ? Math.sin(t * 2.2 + seed) * 0.1 : 0));
  ctx.beginPath(); ctx.ellipse(0, -8, 6.5, 9.5, 0, 0, TAU); ctx.fill(); ctx.restore();
  ctx.save(); ctx.translate(bodyW / 2 - 4, bodyY - bodyH * 0.55); ctx.rotate(-armA - (state === 'idle' ? Math.sin(t * 2.2 + seed) * 0.1 : 0));
  ctx.beginPath(); ctx.ellipse(0, -8, 6.5, 9.5, 0, 0, TAU); ctx.fill(); ctx.restore();
  /* 腮红 */
  ctx.fillStyle = skin.blush;
  ctx.beginPath(); ctx.ellipse(-headR + 10, headY + 8, 7, 4.6, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(headR - 10, headY + 8, 7, 4.6, 0, 0, TAU); ctx.fill();
  /* 眼睛（眨眼：画成弧线） */
  const eyeY = headY - 2, eyeX = 11, eyeR = 3.6;
  ctx.strokeStyle = '#2B2B2B'; ctx.lineWidth = 2.2;
  if (blink || state === 'sleep') {
    ctx.beginPath(); ctx.arc(-eyeX, eyeY, 5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.arc(eyeX, eyeY, 5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  } else {
    ctx.fillStyle = '#2B2B2B';
    ctx.beginPath(); ctx.arc(-eyeX, eyeY, eyeR, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(eyeX, eyeY, eyeR, 0, TAU); ctx.fill();
    ctx.fillStyle = '#FFF';
    ctx.beginPath(); ctx.arc(-eyeX + 1.2, eyeY - 1.2, 1.2, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(eyeX + 1.2, eyeY - 1.2, 1.2, 0, TAU); ctx.fill();
  }
  /* 鼻子与嘴 */
  ctx.fillStyle = skin.nose;
  ctx.beginPath(); ctx.ellipse(0, headY + 7, 4, 3, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = '#4A3624'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
  if (state === 'happy' || state === 'wake') {
    ctx.beginPath(); ctx.arc(0, headY + 12, 5.5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  } else if (state === 'sad') {
    ctx.beginPath(); ctx.arc(0, headY + 19, 5.5, 1.15 * Math.PI, 1.85 * Math.PI); ctx.stroke();
  } else if (state === 'sleep') {
    ctx.beginPath(); ctx.arc(0, headY + 13, 3.5, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
  } else if (state === 'focus') {
    ctx.beginPath(); ctx.arc(0, headY + 14, 2.6, 0, TAU); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.moveTo(-2.4, headY + 11); ctx.quadraticCurveTo(0, headY + 13.5, 2.4, headY + 11); ctx.stroke();
  }
  /* 一二的蝴蝶领结 */
  if (skin.accent) {
    ctx.fillStyle = skin.accent;
    ctx.beginPath(); ctx.moveTo(0, headY + 24); ctx.lineTo(-13, headY + 17); ctx.lineTo(-12, headY + 28); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, headY + 24); ctx.lineTo(13, headY + 17); ctx.lineTo(12, headY + 28); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(0, headY + 23.5, 3.6, 0, TAU); ctx.fill();
  }
  ctx.restore();
  /* 睡觉呼噜 zZ */
  if (state === 'sleep') {
    ctx.fillStyle = 'rgba(90,80,120,.75)'; ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'left';
    const zz = ((t * 1.4 + seed) % 1);
    ctx.globalAlpha = 1 - zz;
    ctx.fillText('z', x + 26 * s, y - 58 * s - zz * 22);
    ctx.globalAlpha = 1;
  }
}
/* 结尾/剧情用：画两个角色并排 */
function drawPair(ctx, x, y, s, t, bubuState, yiyiState){
  drawCharacter(ctx, 'bubu', x - 34 * s, y, s, bubuState || 'idle', t, { seed: 1 });
  drawCharacter(ctx, 'yiyi', x + 34 * s, y, s, yiyiState || 'idle', t, { seed: 2, flip: -1 });
}

/* ===== 5. 场景渲染（分层土壤 + 装饰 + 粒子） ===== */
const Scene = {
  particles: [],          // {x,y,vx,vy,life,maxLife,type,color}
  fireflies: [],          // 萤火虫 {x,y,phase}
  _bg: [],
  ambientTimer: 0,
  build(level, rng) {
    this.particles = []; this.fireflies = [];
    this._bg = [];
    const L = LEVELS[level];
    const deco = [];
    for (let d = 40; d < L.depth; d += 26) {
      const x = rng() * W;
      const roll = rng();
      if (roll < 0.34) deco.push({ kind: 'grass', x, d });
      else if (roll < 0.52) deco.push({ kind: 'pebble', x, d, r: rng() * 4 + 2.5 });
      else if (roll < 0.7 && level === 2) deco.push({ kind: 'mush', x, d, r: rng() * 5 + 7 });
      else if (roll < 0.9 && level === 3) deco.push({ kind: 'rock', x, d, r: rng() * 6 + 4 });
      else if (roll < 0.98 && level === 4) deco.push({ kind: 'crystal', x, d, r: rng() * 4 + 3, hue: rng() });
    }
    this._bg = deco;
    if (level === 4) for (let i = 0; i < 14; i++)
      this.fireflies.push({ x: rng() * W, y: SURFACE_Y + 60 + rng() * L.depth, phase: rng() * TAU, speed: rng() * 20 + 8 });
  },
  update(dt) {
    const P = this.particles;
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i];
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += (p.type === 'spark' ? 40 : 160) * dt;
      p.vx *= (1 - 1.5 * dt); p.life -= dt;
      if (p.life <= 0) P.splice(i, 1);
    }
    this.ambientTimer -= dt;
    const L = LEVELS[Game.level];
    if (L && L.ambient && this.ambientTimer <= 0) {
      this.ambientTimer = 0.5;
      const fromSide = Math.random() < 0.5;
      P.push({ x: fromSide ? -10 : W + 10, y: rand(40, H - 60), vx: (fromSide ? 1 : -1) * rand(18, 42), vy: rand(6, 18), life: rand(2.5, 4.5), maxLife: 4, type: 'leaf', color: L.leafColor });
    }
    if (L && level_hasFirefly()) { /* fireflies 由场景更新 */
      for (const f of this.fireflies) { f.phase += dt * f.speed; f.y += Math.sin(f.phase * 0.7) * 6 * dt; }
    }
    function level_hasFirefly(){ return LEVELS[Game.level] && LEVELS[Game.level].firefly; }
  },
  burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = rand(40, 160);
      this.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, life: rand(0.4, 0.9), maxLife: 0.9, type: 'spark', color });
    }
  },
  draw(ctx, camY) {
    const L = LEVELS[Game.level];
    if (!L) return;
    /* 天空与地表 */
    const sky = ctx.createLinearGradient(0, 0, 0, SURFACE_Y + 10);
    sky.addColorStop(0, L.skyA); sky.addColorStop(1, L.skyB);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, SURFACE_Y + 10);
    /* 云/月亮/星星 */
    ctx.save();
    ctx.globalAlpha = 0.85;
    if (L.moon) {
      ctx.fillStyle = '#FFF3C4';
      ctx.beginPath(); ctx.arc(348, 52, 20, 0, TAU); ctx.fill();
      ctx.fillStyle = L.skyB;
      ctx.beginPath(); ctx.arc(340, 46, 17, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      for (let i = 0; i < 3; i++) {
        const cx = 70 + i * 130 + Math.sin(Game.animT * 0.3 + i * 2) * 6;
        ctx.beginPath(); ctx.ellipse(cx, 44 + i * 14, 26, 10, 0, 0, TAU); ctx.fill();
        ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.ellipse(cx + 12, 52 + i * 14, 16, 7, 0, 0, TAU); ctx.fill();
        ctx.globalAlpha = 0.85;
      }
    }
    ctx.restore();
    /* 草地 */
    ctx.fillStyle = L.grass;
    ctx.fillRect(0, SURFACE_Y - 6, W, 24);
    ctx.fillStyle = L.grassDark;
    for (let x = 6; x < W; x += 16) {
      const hgt = 5 + Math.sin(x * 0.7 + Game.animT * 1.2) * 2.4;
      ctx.beginPath(); ctx.ellipse(x, SURFACE_Y + 2, 2.6, hgt, 0, 0, TAU); ctx.fill();
    }
    /* 土壤分层 */
    for (let d = 0; d < L.depth; d += 24) {
      const f = d / L.depth;
      const c = mixColor(L.soilA, L.soilB, f);
      ctx.fillStyle = c;
      ctx.fillRect(0, SURFACE_Y + d - camY, W, 25);
      if (L.rockBand && Math.floor(d / 140) % 2 === 0) {   /* 岩层带 */
        ctx.fillStyle = mixColor(L.soilA, L.soilB, f + 0.07);
        ctx.fillRect(0, SURFACE_Y + d - camY, W, 10);
        ctx.fillStyle = mixColor(L.soilA, L.soilB, f + 0.12);
        for (let x = 0; x < W; x += 40) ctx.beginPath(); /* noop keep simple */
      }
    }
    /* 装饰 */
    for (const d of this._bg) {
      const y = SURFACE_Y + d.d - camY;
      if (y < -20 || y > H + 20) continue;
      if (d.kind === 'grass') {
        ctx.strokeStyle = 'rgba(60,120,50,.35)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(d.x, y); ctx.quadraticCurveTo(d.x + 3, y - 8, d.x + 6, y - 2); ctx.stroke();
      } else if (d.kind === 'pebble') {
        ctx.fillStyle = 'rgba(120,105,90,.5)';
        ctx.beginPath(); ctx.ellipse(d.x, y, d.r, d.r * 0.72, 0, 0, TAU); ctx.fill();
      } else if (d.kind === 'mush') {
        ctx.fillStyle = '#E8E2D2';
        ctx.beginPath(); ctx.moveTo(d.x - 5, y); ctx.lineTo(d.x + 5, y); ctx.lineTo(d.x, y - 12); ctx.closePath(); ctx.fill();
        ctx.fillStyle = d.r > 10 ? '#E8604A' : '#F2A03D';
        ctx.beginPath(); ctx.ellipse(d.x, y - 11, d.r, d.r * 0.62, 0, Math.PI, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.85)';
        ctx.beginPath(); ctx.arc(d.x - d.r * 0.35, y - 13, 1.8, 0, TAU); ctx.fill();
      } else if (d.kind === 'rock') {
        ctx.fillStyle = 'rgba(120,105,130,.5)';
        ctx.beginPath(); ctx.ellipse(d.x, y, d.r, d.r * 0.6, 0, 0, TAU); ctx.fill();
      } else if (d.kind === 'crystal') {
        const glow = 0.5 + Math.sin(Game.animT * 2 + d.x) * 0.3;
        ctx.fillStyle = d.hue > 0.5 ? `rgba(255,233,159,${0.55 * glow})` : `rgba(159,232,255,${0.55 * glow})`;
        ctx.beginPath(); ctx.moveTo(d.x - d.r, y + d.r); ctx.lineTo(d.x, y - d.r * 1.6); ctx.lineTo(d.x + d.r, y + d.r); ctx.closePath(); ctx.fill();
      }
    }
    /* 萤火虫 */
    if (L.firefly) for (const f of this.fireflies) {
      const glow = 0.4 + Math.sin(f.phase) * 0.35;
      const yy = SURFACE_Y + f.y - camY;
      ctx.fillStyle = `rgba(210,255,180,${glow})`;
      ctx.beginPath(); ctx.arc(f.x, yy, 2.2, 0, TAU); ctx.fill();
      ctx.fillStyle = `rgba(210,255,180,${glow * 0.25})`;
      ctx.beginPath(); ctx.arc(f.x, yy, 6, 0, TAU); ctx.fill();
    }
    /* 粒子 */
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = p.color;
      if (p.type === 'leaf') { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.life * 6); ctx.beginPath(); ctx.ellipse(0, 0, 4, 2.4, 0, 0, TAU); ctx.fill(); ctx.restore(); }
      else { ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, TAU); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  },
};
/* 颜色混合工具 */
function mixColor(a, b, f){
  const ca = hexToRgb(a), cb = hexToRgb(b);
  return `rgb(${Math.round(lerp(ca[0], cb[0], f))},${Math.round(lerp(ca[1], cb[1], f))},${Math.round(lerp(ca[2], cb[2], f))})`;
}

/* ===== 6. 物品系统 ===== */
const ITEM_DEF = {
  coin:    { r: 14, wt: 1.0,  score: 10, time: 2,  name: '金币' },
  star:    { r: 16, wt: 0.9,  score: 25, time: 3,  name: '幸运星' },
  hour:    { r: 16, wt: 0.8,  score: 0,  time: 8,  name: '沙漏' },
  rockS:   { r: 18, wt: 0.45, score: 5,  time: 0,  name: '小石头' },
  rockL:   { r: 34, wt: 0.16, score: 20, time: 0,  name: '大石头', big: true },
  yiyi:    { r: 36, wt: 0.75, score: 100, time: 0, name: '一二' },
};
function starPath(ctx, x, y, R){
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? R : R * 0.45;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath();
}
function drawItem(ctx, it, x, y, t, opt){
  const pulse = 1 + Math.sin(t * 3 + x * 0.05) * 0.06;
  switch (it.type) {
    case 'coin': {
      ctx.save(); ctx.translate(x, y); ctx.scale(pulse, pulse);
      ctx.fillStyle = '#FFD54A'; ctx.strokeStyle = '#C98A1B'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, it.r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#E0A92E'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, it.r * 0.55, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath(); ctx.ellipse(-it.r * 0.4, -it.r * 0.45, it.r * 0.22, it.r * 0.14, -0.6, 0, TAU); ctx.fill();
      ctx.restore(); break;
    }
    case 'star': {
      ctx.save(); ctx.translate(x, y);
      ctx.globalAlpha = 0.35; ctx.fillStyle = '#FFE066';          // 光晕（替代 shadowBlur，真机渲染器兼容）
      ctx.beginPath(); ctx.arc(0, 0, it.r * pulse + 6, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#FFE066'; ctx.strokeStyle = '#E0A220'; ctx.lineWidth = 2.5;
      starPath(ctx, 0, 0, it.r * pulse); ctx.fill(); ctx.stroke();
      ctx.restore(); break;
    }
    case 'hour': {
      ctx.save(); ctx.translate(x, y);
      ctx.fillStyle = '#8A5A38'; ctx.strokeStyle = '#6B4424'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-it.r * 0.55, -it.r * 0.75); ctx.lineTo(it.r * 0.55, -it.r * 0.75);
      ctx.lineTo(it.r * 0.55, it.r * 0.75); ctx.lineTo(-it.r * 0.55, it.r * 0.75); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.beginPath(); ctx.ellipse(0, 0, it.r * 0.5, it.r * 0.62, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#F5C34B';
      ctx.beginPath(); ctx.moveTo(-it.r * 0.4, 0); ctx.lineTo(it.r * 0.4, 0); ctx.lineTo(0, it.r * 0.6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#F5C34B';
      ctx.beginPath(); ctx.moveTo(-it.r * 0.4, it.r * 0.1); ctx.lineTo(it.r * 0.4, it.r * 0.1); ctx.lineTo(0, -it.r * 0.55); ctx.closePath(); ctx.fill();
      ctx.restore(); break;
    }
    case 'rockS': case 'rockL': {
      ctx.save(); ctx.translate(x, y);
      ctx.fillStyle = it.type === 'rockS' ? '#B5AA9D' : '#9C908A';
      ctx.strokeStyle = it.type === 'rockS' ? '#8F8478' : '#7A706A'; ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-it.r, it.r * 0.3); ctx.lineTo(-it.r * 0.75, -it.r * 0.5);
      ctx.lineTo(-it.r * 0.15, -it.r * 0.85); ctx.lineTo(it.r * 0.55, -it.r * 0.55);
      ctx.lineTo(it.r * 0.9, it.r * 0.1); ctx.lineTo(it.r * 0.4, it.r * 0.8); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      ctx.beginPath(); ctx.ellipse(-it.r * 0.35, -it.r * 0.4, it.r * 0.25, it.r * 0.12, -0.5, 0, TAU); ctx.fill();
      ctx.restore(); break;
    }
    case 'yiyi': {
      drawYiyiItem(ctx, it, x, y, t); break;
    }
  }
}
function glowRing(ctx, x, y, r, t, color){
  ctx.save();
  ctx.globalAlpha = 0.35; ctx.strokeStyle = color; ctx.lineWidth = 7;   // 光晕（替代 shadowBlur）
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 1; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
  ctx.restore();
}



/* ===== 7. 关卡数据 ===== */
function buildLevels(){
  /* 单关：一个大地图，一二本人在地底最深处，抓到她就赢了 */
  const L = [];
  L.push({
    name: '萤光洞', depth: 950, time: 75,
    skyA: '#2E3A5E', skyB: '#1E2748', grass: '#3E6A4A', grassDark: '#2F5339',
    soilA: '#4A3E6E', soilB: '#2E2A52', rockBand: true,
    ambient: false, leafColor: '#9FE8FF', firefly: true,
    goal: '把一二救上来！',
    call: { lines: ['布布……我在这里……', '对不起布布……', '我下次不离家出走了…'], replies: ['一二别怕！我来了！', '是我不好！等我！', '我这就来！'] },
    items: (r => {
      const it = [];
      for (let i = 0; i < 12; i++) it.push({ type: 'coin', depth: rand(70, 820), x: rand(60, 360), r: 14, wt: 1, score: 10, time: 2 });
      for (let i = 0; i < 4; i++) it.push({ type: 'star', depth: rand(120, 780), x: rand(60, 360), r: 16, wt: 0.9, score: 25, time: 3 });
      it.push({ type: 'hour', depth: rand(200, 450), x: rand(80, 340), r: 16, wt: 0.8, score: 0, time: 8 });
      it.push({ type: 'hour', depth: rand(450, 700), x: rand(80, 340), r: 16, wt: 0.8, score: 0, time: 8 });
      for (let i = 0; i < 4; i++) it.push({ type: 'rockS', depth: rand(110, 800), x: rand(50, 370), r: 18, wt: 0.45, score: 5, time: 0 });
      for (let i = 0; i < 2; i++) it.push({ type: 'rockL', depth: rand(300, 800), x: rand(60, 360), r: 34, wt: 0.16, score: 20, time: 0, big: true });
      it.push({ type: 'yiyi', depth: rand(820, 900), x: rand(150, 270), r: 36, wt: 0.75, score: 100, time: 0 });
      return it;
    })(makeRng(7)),
  });
  LEVELS.push(...L);
}

/* ===== 8. 游戏核心（钩爪物理 + 关卡流程） ===== */
const Game = {
  state: 'title',           // title / story / playing / clear / end
  level: 0, who: 'bubu',
  score: 0, totalScore: 0, time: 60, clueFound: false, wonClue: false,
  stars: [],
  claw: { mode: 'aim', ang: 0, rope: ROPE_START, item: null, failT: 0, power: 0.5 },
  charge: 0,                // 拉弓蓄力 0~1
  charging: false,          // 是否在拉弓蓄力
  floaters: [],             // 抓取反馈飘字
  winTimer: 0,              // 找到一二后的过关延迟
  camY: 0, mood: 'idle', moodT: 0,
  bubble: null,             // {text, t}
  animT: 0,                 // 全局动画时间（与倒计时 time 分开）
  held: false,
  startLevel(i){
    console.log('[YYBB] startLevel ' + i + ' who=' + this.who);
    this.level = i;
    const L = LEVELS[i];
    this.time = L.time; this.score = 0; this.clueFound = false; this.wonClue = false;
    this.claw = { mode: 'aim', ang: 0, rope: ROPE_START, item: null, failT: 0, power: 0.5 };
    this.charging = false; this.charge = 0; this.floaters = [];
    this.camY = 0; this.mood = 'idle'; this.winTimer = 0;
    /* 开局：布布焦急地喊话 */
    this.setMood('sad');
    this.bubble = { text: '一二！别怕！我这就来找你！', t: 2.8 };
    /* 一二的呼唤：她就在地底深处（call 位置 = 一二物品位置） */
    const yiyiIt = L.items.find(it => it.type === 'yiyi');
    this.call = {
      lines: L.call ? L.call.lines : [],
      replies: L.call ? L.call.replies : [],
      x: yiyiIt ? yiyiIt.x : W / 2,
      depth: yiyiIt ? yiyiIt.depth : 600,
      t: rand(3, 5), idx: 0, show: null, showT: 0,
    };
    this.replyT = 0; this.replyIdx = 0;   // 布布回话计时
    for (const it of L.items) { it.grabbed = false; it.cool = 0; }
    Scene.build(i, makeRng(100 + i));
    hudShow(true);
    this.state = 'playing';
  },
  tip(){  // 钩爪尖端（世界坐标）
    const c = this.claw;
    return { x: W / 2 + Math.sin(c.ang) * c.rope, y: SURFACE_Y + Math.cos(c.ang) * c.rope };
  },
  update(dt){
    const c = this.claw;
    const L = LEVELS[this.level];
    const char = CHAR[this.who];
    /* 道具冷却 */
    for (const it of L.items) if (it.cool > 0) it.cool -= dt;
    if (this.bubble) { this.bubble.t -= dt; if (this.bubble.t <= 0) this.bubble = null; }
    if (this.floaters.length) { for (const f of this.floaters) f.t -= dt; this.floaters = this.floaters.filter(f => f.t > 0); }
    if (this.moodT > 0) this.moodT -= dt;
    if (this.winTimer > 0) { this.winTimer -= dt; if (this.winTimer <= 0) this.levelClear(true); }
    /* 一二的呼唤：周期性冒气泡喊布布 */
    if (this.call && this.call.lines.length && this.state === 'playing') {
      const c = this.call;
      if (c.showT > 0) { c.showT -= dt; if (c.showT <= 0) c.show = null; }
      else {
        c.t -= dt;
        if (c.t <= 0) {
          c.show = c.lines[c.idx % c.lines.length];
          c.idx++; c.showT = 2.8; c.t = rand(5, 9);
          AudioSys.sfxCall();
          this.replyT = 1.0;   // 一二喊完，布布准备回话
        }
      }
    }
    /* 布布回话（一二喊话后延迟片刻） */
    if (this.replyT > 0) {
      this.replyT -= dt;
      if (this.replyT <= 0 && this.call && this.call.replies && this.call.replies.length) {
        this.bubble = { text: this.call.replies[this.replyIdx % this.call.replies.length], t: 2.4 };
        this.replyIdx++;
      }
    }

    if (c.mode === 'aim') {
      /* 瞄准角度由玩家拖拽控制；按住持续蓄力 */
      if (this.charging) this.charge = Math.min(1, this.charge + dt * 0.55);
    } else if (c.mode === 'drop') {
      c.rope += char.drop * (0.55 + 0.85 * c.power) * dt;   // 蓄力越足下放越快
      const tip = this.tip();
      if (c.rope >= L.depth + 60) { c.rope = L.depth + 60; this.clawRetract(true); }
      for (const it of L.items) {
        if (it.grabbed || it.cool > 0) continue;
        const iy = SURFACE_Y + it.depth;
        if (dist(tip.x, tip.y, it.x, iy) < it.r + 11) {
          c.item = it; it.grabbed = true;
          AudioSys.sfxGrab();
          this.setMood('happy');
          if (it.type === 'yiyi') AudioSys.sfxWake();
          this.bubble = { text: guessLine(it), t: 2.1 };   // 抓住瞬间：按手感猜是不是一二
          c.mode = 'pull';
          break;
        }
      }
    } else if (c.mode === 'pull') {
      let speed = char.winch * (0.65 + 0.7 * c.power) * (c.item ? c.item.wt : 1);   // 上拉速度 = 蓄力 × 物品重量
      let blocked = null;
      if (c.item && c.item.big && !char.canBig) { speed = char.winch * 0.05; blocked = 'big'; }
      if (blocked) {
        c.failT += dt;
        if (c.failT > 1.9) {
          const it = c.item;
          it.grabbed = false; it.cool = 1.5; c.item = null; c.failT = 0;
          AudioSys.sfxRockFail(); showToast('太重啦！一二拉不动…');
          this.setMood('sad');
        }
      } else {
        c.rope -= speed * dt;
        if (c.item) { /* 物品跟随尖端 */ }
        if (c.rope <= ROPE_START) {
          c.rope = ROPE_START;
          if (c.item) this.collect(c.item);
          this.clawBack();
        }
      }
    }
    /* 摄像机跟随 */
    const tip = this.tip();
    const target = clamp(tip.y - H + 300, 0, Math.max(0, L.depth - 140));
    this.camY = lerp(this.camY, target, 1 - Math.exp(-4.5 * dt));
    /* 倒计时 */
    if (this.state === 'playing') {
      this.time -= dt;
      if (this.time <= 0) { this.time = 0; this.timeUp(); }
    }
    Scene.update(dt);
    hudSync();
  },
  aimAt(lx, ly){   // 触控点击/拖动：手指相对绞盘的方向即发射角度
    if (this.state !== 'playing' || this.claw.mode !== 'aim') return;
    let a = Math.atan2(lx - W / 2, ly - (SURFACE_Y - 6));
    this.claw.ang = clamp(a, -AIM_MAX, AIM_MAX);
  },
  fire(){          // 松手：沿瞄准角度按当前蓄力发射
    if (this.state !== 'playing' || this.claw.mode !== 'aim') return;
    const c = this.claw;
    c.power = this.charge;   // 蓄力等级决定下放/上拉速度
    c.mode = 'drop'; c.failT = 0; c.item = null;
    this.charging = false;
    this.setMood('focus');
    AudioSys.sfxDrop();
  },
  clawRetract(empty){
    if (this.claw.mode !== 'drop' && this.claw.mode !== 'pull') return;
    if (empty && !this.claw.item) { this.setMood('sad'); AudioSys.sfxEmpty(); }
    this.claw.mode = 'pull';
  },
  clawBack(){
    this.claw.mode = 'aim';
    if (this.mood === 'focus') this.setMood('idle');   // 只在发射专注态重置；失望/开心表情保留
  },
  setMood(m){ this.mood = m; this.moodT = 1.2; },
  collect(it){
    const L = LEVELS[this.level];
    const idx = L.items.indexOf(it);
    if (idx >= 0) L.items.splice(idx, 1);
    this.score += it.score || 0;
    if (it.time) this.time = Math.min(99, this.time + it.time);   // 挖到东西加时长
    this.feedback(it);
    if (it.type === 'yiyi') {          // 抓到一二 → 胜利 + 开心
      this.clueFound = true; this.wonClue = true;
      this.winTimer = 1.6;
      this.setMood('happy');
      this.bubble = { text: this.who === 'bubu' ? '找到你啦！一二！' : '嘿嘿，我回来啦！', t: 2.6 };
    } else {                            // 挖错东西 → 失望 + 难过动画
      this.setMood('sad');
      this.bubble = { text: SAD_LINES[it.type] || '怎么不是一二…', t: 2.2 };
    }
  },
  feedback(it){   // 基于勾到的内容给出反馈（toast + 飘字 + 粒子 + 音效）
    const sx = W / 2, sy = SURFACE_Y - this.camY + 30;
    let msg = '', color = '#FFD54A', sfx = null, burst = 10;
    switch (it.type) {
      case 'coin':  msg = '+10 金币 · 时间+2秒'; sfx = 'coin'; break;
      case 'star':  msg = '+25 幸运星 · 时间+3秒'; color = '#FFE066'; sfx = 'star'; burst = 14; break;
      case 'hour':  msg = '时间 +8 秒！'; color = '#F5C34B'; sfx = 'hour'; break;
      case 'rockS': msg = '小石头 +5'; color = '#B5AA9D'; sfx = 'coin'; burst = 8; break;
      case 'rockL': msg = '大石头 +20！'; color = '#9C908A'; sfx = 'coin'; burst = 10; break;
      case 'yiyi':  msg = '一二找到啦！！'; color = '#FF9EB0'; sfx = 'clue'; burst = 26; break;
    }
    if (msg) {
      showToast(msg);
      this.floaters.push({ text: msg, t: 1.1, maxT: 1.1 });
    }
    if (sfx) AudioSys['sfx' + sfx[0].toUpperCase() + sfx.slice(1)]();
    Scene.burst(sx, sy, color, burst);
  },
  timeUp(){
    AudioSys.sfxTimeup();
    showToast('时间到啦…');
    this.levelClear(this.clueFound);
  },
  levelClear(withClue){
    /* 计算星级：找到线索且时间越充裕星级越高 */
    let stars = 1;
    if (withClue) stars = this.time >= 20 ? 3 : (this.time >= 5 ? 2 : 1);
    this.stars[this.level] = stars;
    this.totalScore += this.score;
    this.state = 'clear';
    hudShow(false);
    showEnd();   // 单关：不管有没有抓到一二，都进结局（两种台词）
  },
  /* ---- 渲染 ---- */
  draw(ctx){
    const L = LEVELS[this.level];
    Scene.draw(ctx, this.camY);
    /* 物品 */
    for (const it of L.items) {
      let ix = it.x, iy = SURFACE_Y + it.depth - this.camY;
      if (it.grabbed) { const tp = this.tip(); ix = tp.x; iy = tp.y - this.camY; }
      if (iy < -80 || iy > H + 80) continue;
      drawItem(ctx, it, ix, iy, this.animT);
    }
    /* 一二在屏幕外时：呼唤气泡常驻屏幕底部 */
    this.drawCallHUD(ctx);
    /* 地面上的角色 + 绞盘 */
    this.drawWinch(ctx);
    /* 瞄准引导线（按住蓄力时显示） */
    if (this.claw.mode === 'aim' && this.state === 'playing') {
      const ax = W / 2, ay = SURFACE_Y - this.camY;
      const gx = ax + Math.sin(this.claw.ang) * (110 + this.charge * 30);
      const gy = ay + Math.cos(this.claw.ang) * (110 + this.charge * 30);
      ctx.save();
      if (ctx.setLineDash) ctx.setLineDash([7, 6]);
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 3 + this.charge * 2;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(gx, gy); ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      ctx.beginPath(); ctx.arc(gx, gy, 5.5 + this.charge * 2, 0, TAU); ctx.fill();
      ctx.restore();
      /* 拉弓蓄力进度条 */
      if (this.charging) this.drawChargeBar(ctx);
    }
    /* 钩爪（绳索 + 爪头） */
    const cx = W / 2 + Math.sin(this.claw.ang) * this.claw.rope;
    const cy = SURFACE_Y + Math.cos(this.claw.ang) * this.claw.rope - this.camY;
    ctx.strokeStyle = '#7A5230'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(W / 2, SURFACE_Y - 6 - this.camY); ctx.lineTo(cx, cy); ctx.stroke();
    drawHook(ctx, cx, cy, this.animT);
    /* 角色最后绘制（站在绞盘正前方，盖住绳索） */
    this.drawTopChar(ctx);
    /* 抓取反馈飘字（HUD 区） */
    for (const f of this.floaters) {
      const a = clamp(f.t / f.maxT, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = '#7A4B12'; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(f.text, W / 2, 118 - (1 - a) * 26);
    }
    ctx.globalAlpha = 1;
  },
  drawChargeBar(ctx){
    const bw = 150, bh = 13, bx = W / 2 - bw / 2, by = SURFACE_Y - 38 - this.camY;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 7) : ctx.rect(bx, by, bw, bh); ctx.fill();
    const f = this.charge;
    ctx.fillStyle = f < 0.6 ? '#8FD47C' : (f < 0.85 ? '#FFB74D' : '#F2758F');
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx + 2, by + 2, (bw - 4) * f, bh - 4, 5) : ctx.rect(bx + 2, by + 2, (bw - 4) * f, bh - 4); ctx.fill();
    ctx.fillStyle = '#7A4B12'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(f >= 0.99 ? '满力！' : '蓄力中…', W / 2, by + 25);
    ctx.restore();
  },
  drawCallHUD(ctx){
    const c = this.call;
    if (!c) return;
    const yi = LEVELS[this.level].items.find(i => i.type === 'yiyi' && !i.grabbed);
    if (!yi) return;
    const iy = SURFACE_Y + yi.depth - this.camY;
    if (iy <= H - 40) return;   // 一二还在屏幕内，用她头顶的气泡即可
    if (!c.show) return;        // 只在喊话时出现（常驻指示已移除）
    /* 呼唤气泡：屏幕底部偏下位置 */
    drawCallBubble(ctx, c.show, W / 2, H - 55);
  },
  drawWinch(ctx){
    const wx = W / 2, wy = SURFACE_Y - 6 - this.camY;
    ctx.fillStyle = '#8A5A38';
    ctx.beginPath(); ctx.arc(wx, wy, 10, 0, TAU); ctx.fill();
    ctx.fillStyle = '#6B4424';
    ctx.beginPath(); ctx.arc(wx, wy, 4.5, 0, TAU); ctx.fill();
    ctx.fillStyle = '#A9714B';
    ctx.fillRect(wx - 16, wy - 20, 32, 9);
  },
  drawTopChar(ctx){
    if (this.wonClue) {   // 抓到一二：duo_heart 双人爱心动画顶替布布，一二也已从地底消失
      drawSpriteFrames(ctx, 'duoHeart', W / 2, SURFACE_Y + 8 - this.camY, 95, this.animT, 12);
      return;
    }
    const mood = this.mood;
    const sad = mood === 'sad';
    const key = this.who === 'bubu' ? (sad ? 'bubuSad' : 'bubuIdle') : (sad ? 'yierSad' : 'yierIdle');
    const bob = mood === 'happy' ? Math.sin(this.animT * 10) * 3 : 0;
    const y = SURFACE_Y + 6 - this.camY + bob;
    const cx = W / 2;   // 角色站在屏幕正中间（绞盘正下方）
    /* 素材精灵动画优先（关卡内用小型角色，约 62px 高），未加载完成回退程序化绘制 */
    if (!drawSpriteFrames(ctx, key, cx, y, 62, this.animT, sad ? 10 : 12)) {
      const state = mood === 'happy' ? 'happy' : (mood === 'sad' ? 'sad' : (this.claw.mode === 'drop' ? 'focus' : 'idle'));
      drawCharacter(ctx, this.who, cx, SURFACE_Y + 2 - this.camY, 0.62, state, this.animT, { seed: 3, flip: 1 });
    }
    /* 对话气泡（角色被摄像机移出屏幕顶部时，固定显示在屏幕顶部） */
    if (this.bubble) {
      let bx = cx, by;
      if (y - 118 < 30 && this.camY > 40) { bx = W / 2; by = 84; }   // 布布在屏外 → 顶部固定气泡
      else by = SURFACE_Y + 2 - this.camY - 74;
      const bw = ctx.measureText ? (this.bubble.text.length * 15 + 26) : 120;
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.strokeStyle = '#E8CB8F'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(bx - bw / 2, by - 26, bw, 30, 12) : ctx.rect(bx - bw / 2, by - 26, bw, 30);
      ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(bx - 8, by); ctx.lineTo(bx + 8, by); ctx.lineTo(bx, by + 10); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#6B4F2A'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.bubble.text, bx, by - 5);
      ctx.restore();
    }
  },
};
function drawHook(ctx, x, y, t){
  const sway = Math.sin(t * 9) * 0.12;
  ctx.save(); ctx.translate(x, y);
  ctx.rotate(sway);
  ctx.fillStyle = '#B5AA9D'; ctx.strokeStyle = '#8F8478'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 8, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#B5AA9D';
  ctx.beginPath(); ctx.moveTo(-8, -2); ctx.lineTo(-14, 12); ctx.lineTo(-4, 6); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(8, -2); ctx.lineTo(14, 12); ctx.lineTo(4, 6); ctx.closePath(); ctx.fill();
  ctx.restore();
}
/* 一二本体（可抓）：发光 + 等待动画 + 呼唤气泡 */
function drawYiyiItem(ctx, it, x, y, t){
  const pulse = 1 + Math.sin(t * 2.4) * 0.05;
  ctx.save();
  ctx.globalAlpha = 0.4; ctx.strokeStyle = 'rgba(255,220,160,.9)'; ctx.lineWidth = 8;   // 光晕（替代 shadowBlur）
  ctx.beginPath(); ctx.arc(x, y + 8, 44 * pulse, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 1; ctx.strokeStyle = 'rgba(255,220,160,.8)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y + 8, 44 * pulse, 0, TAU); ctx.stroke();
  ctx.restore();
  if (!drawSpriteFrames(ctx, 'yierWait', x, y + 6, 55, t, 8))
    drawCharacter(ctx, 'yiyi', x, y + 14, 0.55, 'idle', t, { seed: 9 });
  if (Game.call && Game.call.show) drawCallBubble(ctx, Game.call.show, x, y);
}
/* 一二呼唤的对话气泡 */
function drawCallBubble(ctx, text, cx, cy){
  const by = cy - 92;
  const bw = text.length * 14 + 24;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,.97)'; ctx.strokeStyle = '#E8CB8F'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(cx - bw / 2, by - 24, bw, 28, 12) : ctx.rect(cx - bw / 2, by - 24, bw, 28);
  ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - 7, by + 4); ctx.lineTo(cx + 7, by + 4); ctx.lineTo(cx, by + 13); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#B04A6A'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(text, cx, by - 4);
  ctx.restore();
}

/* ===== 9. 剧情与结局 ===== */
const STORIES = [
  [  // 序章：吵架 → 离家出走 → 掉坑
    { who: 'yiyi', mood: 'cry', text: '哼！布布都不陪我玩！\n我要离家出走！' },
    { who: 'bubu', mood: 'cry', text: '一二？一二！\n你去哪里啦？！' },
    { who: 'bubu', mood: 'worry', text: '树洞边有她的小脚印…\n她是不是掉进坑里了？\n都是我不好……' },
  ],
  [  // 单关后（占位，不会被用到）
    { who: 'bubu', mood: 'happy', text: '一二！' },
  ],
];
const MOOD_GIF = { cry: 'crying', shock: 'shocked', happy: 'heart', worry: 'heart' };
const CLEAR_MSGS = [
  '找到蝴蝶领结啦！一二一定在前面！',
  '小脚印越来越近啦！',
  '围巾在发光…一二就在前面了！',
  '一二找到啦！',
];
const END_LINES = [
  { who: 'yiyi', text: '布布……你是来接我回家的吗？' },
  { who: 'bubu', text: '嗯！对不起，一二……\n以后我一定多陪你玩！' },
  { who: 'yiyi', text: '我……我也要说对不起，\n我不该赌气离家出走的。' },
  { who: 'bubu', text: '（脸红）走，回家！\n我给你做小笨蛋糕！' },
  { who: 'yiyi', text: '嗯！我们回家！' },
];
const END_LINES_TIMEOUT = [
  { who: 'yiyi', text: '布布……我在这里……' },
  { who: 'bubu', text: '别怕！我明天一早就来找你！\n这次我不会再弄丢你了。' },
  { who: 'yiyi', text: '嗯……我等你。' },
];

/* 挖错东西时角色失望的台词（按物品类型差异化，但都表达更想一二） */
const SAD_LINES = {
  coin: '哇，金币！……可是我想找一二呀',
  star: '星星好亮！……可惜不是一二',
  hour: '时间+8秒！……但我想找一二呀',
  rockS: '唉，是块小石头……怎么不是一二',
  rockL: '好重的大石头……可惜不是一二',
};
/* 抓住瞬间的猜测台词：按拉起的轻重感觉猜是不是一二（为勾上来后的反差做铺垫） */
function guessLine(it){
  if (it.type === 'yiyi') return '分量正好！肯定是一二！！';
  if (it.big) return '这么重！难道真的是一二？！';
  if (it.wt >= 0.9) return '好轻！一定不是一二…';
  if (it.wt >= 0.5) return '有点分量……是一二吗？';
  return '好重！难道是一二？！';
}

/* ===== 10. HUD / 浮层 ===== */
let toastTimer = null;
function showToast(text){
  const t = document.getElementById('toast');
  t.textContent = text; t.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1900);
}
function hudShow(on){
  document.getElementById('hud').classList.toggle('show', on);
}
function hudSync(){
  const L = LEVELS[Game.level];
  const tEl = document.getElementById('hudTime');
  const sec = Math.max(0, Math.ceil(Game.time));
  tEl.textContent = '⏳ ' + sec;
  tEl.classList.toggle('timeLow', Game.state === 'playing' && sec <= 10);
  document.getElementById('hudScore').textContent = '⭐ ' + Game.score;
  if (L) document.getElementById('hudLevel').textContent = L.name;
}
function syncCharButtons(){
  document.getElementById('miniBubu').classList.toggle('on', Game.who === 'bubu');
  document.getElementById('miniBubu').classList.toggle('off', Game.who !== 'bubu');
  document.getElementById('miniYiyi').classList.toggle('on', Game.who === 'yiyi');
  document.getElementById('miniYiyi').classList.toggle('off', Game.who !== 'yiyi');
}
function switchChar(){
  Game.who = Game.who === 'bubu' ? 'yiyi' : 'bubu';
  AudioSys.sfxSwitch();
  Game.bubble = { text: CHAR[Game.who].bubble[irand(0, CHAR[Game.who].bubble.length - 1)], t: 2.4 };
  Game.setMood('happy');
  syncCharButtons();
}
function overlay(name, on){ document.getElementById(name).classList.toggle('show', on); }

/* 剧情卡 */
let storyKey = 0, storyIdx = 0;
function showStory(i){
  storyKey = i; storyIdx = 0;
  Game.state = 'story'; hudShow(false);
  overlay('clearCard', false);
  renderStoryLine();
  overlay('storyCard', true);
}
function renderStoryLine(){
  const lines = STORIES[storyKey];
  const line = lines[Math.min(storyIdx, lines.length - 1)];
  document.getElementById('storySpeaker').textContent = line.who === 'bubu' ? '布布' : '一二';
  document.getElementById('storyText').textContent = line.text;
}

/* 过关卡 */
function showClear(level, stars, withClue){
  const card = document.getElementById('clearCard');
  document.getElementById('clearTitle').textContent = withClue ? '过关啦！' : '今天先到这里…';
  const starEls = card.querySelectorAll('.stars span');
  starEls.forEach((el, i) => el.classList.toggle('starDim', i >= stars));
  document.getElementById('clearScore').textContent = Game.score;
  document.getElementById('clearTotal').textContent = Game.totalScore;
  document.getElementById('clearMsg').textContent = withClue ? CLEAR_MSGS[level] : '天黑了也没关系，明天继续找！';
  card.classList.add('show');
}

/* 结局卡 */
let endLines = [], endIdx = 0;
function showEnd(){
  endLines = Game.wonClue ? END_LINES : END_LINES_TIMEOUT;
  endIdx = 0;
  Game.state = 'end'; hudShow(false);
  overlay('clearCard', false);
  renderEndLine(true);
  document.getElementById('endTotal').textContent = '总分 ' + Game.totalScore;
  overlay('endCard', true);
  AudioSys.sfxTada();
  Scene.burst(W / 2, H * 0.35, '#FFD54A', 20);
  Scene.burst(W / 2, H * 0.42, '#FF9EB0', 16);
}
function renderEndLine(first){
  const line = endLines[Math.min(endIdx, endLines.length - 1)];
  document.getElementById('endSpeaker').textContent = line.who === 'bubu' ? '布布' : '一二';
  document.getElementById('endText').textContent = line.text;
  const btn = document.getElementById('btnAgain');
  const last = endIdx >= endLines.length - 1;
  btn.textContent = last ? '再玩一次' : '下 一 句';
  btn.classList.toggle('btn', true);
  btn.classList.toggle('pink', last);
  if (last) AudioSys.sfxWin();
}

/* ===== 11. 输入（拖拽瞄准，松手发射） ===== */
function setupInput(){
  const cv = document.getElementById('game');
  let aiming = false;
  let lastTouchT = 0;   // 过滤 iOS 触摸后的合成鼠标事件
  const toLogical = e => {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
  };
  const down = (x, y) => {
    AudioSys.ensure();
    if (Game.state !== 'playing') return;
    if (Game.claw.mode === 'aim') { aiming = true; Game.charging = true; Game.charge = 0; Game.aimAt(x, y); }   // 按下 = 拉弓蓄力 + 瞄准
    else if (Game.claw.mode === 'drop') Game.clawRetract(true);               // 下探中再点 = 立即收爪
  };
  const move = (x, y) => { if (aiming && Game.state === 'playing') Game.aimAt(x, y); };
  const up = () => { if (aiming) { aiming = false; Game.fire(); } };          // 松手发射
  /* 单通道输入：支持 Pointer Events 用 pointer（iOS13+/桌面），否则 touch + mouse 兜底（老 iPhone） */
  if (window.PointerEvent) {
    cv.addEventListener('pointerdown', e => { e.preventDefault(); const p = toLogical(e); down(p.x, p.y); });
    cv.addEventListener('pointermove', e => { const p = toLogical(e); move(p.x, p.y); });
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    document.addEventListener('pointerup', up);   // 手指滑出画布也发射
  } else {
    cv.addEventListener('touchstart', e => { e.preventDefault(); lastTouchT = Date.now(); const t = e.touches[0]; down(t.clientX, t.clientY); }, { passive: false });
    cv.addEventListener('touchmove', e => { e.preventDefault(); const t = e.touches[0]; move(t.clientX, t.clientY); }, { passive: false });
    cv.addEventListener('touchend', up);
    cv.addEventListener('touchcancel', up);
    cv.addEventListener('mousedown', e => { if (Date.now() - lastTouchT < 600) return; down(e.clientX, e.clientY); });
    cv.addEventListener('mousemove', e => { if (Date.now() - lastTouchT < 600) return; move(e.clientX, e.clientY); });
    document.addEventListener('mouseup', () => { if (Date.now() - lastTouchT < 600) return; up(); });
  }
  cv.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });

  document.getElementById('btnStart').addEventListener('click', () => {
    AudioSys.ensure();
    if (!AudioSys.bgmOn) AudioSys.bgmStart();
    overlay('titleCard', false);
    showStory(0);
  });
  /* 剧情卡：点整张卡任意位置即可翻页（按钮冒泡需拦截避免翻两页） */
  const storyNext = () => {
    const lines = STORIES[storyKey];
    if (storyIdx < lines.length - 1) { storyIdx++; renderStoryLine(); }
    else {
      overlay('storyCard', false);
      Game.startLevel(storyKey);
    }
  };
  document.getElementById('storyCard').addEventListener('click', storyNext);
  document.getElementById('btnStoryNext').addEventListener('click', e => { e.stopPropagation(); storyNext(); });
  document.getElementById('btnClearNext').addEventListener('click', () => {
    overlay('clearCard', false);
    if (Game.level < 3) showStory(Game.level + 1);
  });
  document.getElementById('btnLetter').addEventListener('click', () => {
    AudioSys.ensure();
    overlay('letterCard', true);
    AudioSys.sfxClue();
  });
  document.getElementById('btnLetterClose').addEventListener('click', () => overlay('letterCard', false));
  document.getElementById('btnAgain').addEventListener('click', () => {
    if (endIdx < endLines.length - 1) { endIdx++; renderEndLine(); }
    else {
      overlay('endCard', false);
      Game.level = 0; Game.totalScore = 0; Game.stars = []; Game.who = 'bubu';
      syncCharButtons();
      overlay('titleCard', true);
    }
  });
  document.getElementById('charBtn').addEventListener('click', e => { e.stopPropagation(); switchChar(); });
  document.getElementById('muteBtn').addEventListener('click', e => {
    e.stopPropagation();
    AudioSys.ensure();
    const m = AudioSys.toggleMute();
    document.getElementById('muteBtn').textContent = m ? '🔇' : '🔊';
  });
}

/* ===== 12. 画布适配与主循环 ===== */
let cv = null, cctx = null, lastT = 0;
function resize(){
  cv = cv || document.getElementById('game');
  cctx = cv.getContext('2d');   // 每次重新获取：真机上引擎初始化完成后 context 才有效
  if (IS_TT) {
    /* 抖音：上屏画布显示固定=屏幕，位图要设成 screenWidth×pixelRatio（官方防模糊做法）
     * 游戏区 420×760 等比居中（letterbox），触摸坐标由 adapter 逆变换 */
    const info = tt.getSystemInfoSync();
    const sw = info.screenWidth || info.windowWidth, sh = info.screenHeight || info.windowHeight;
    const scale = Math.min(sw / W, sh / H);
    const ox = (sw - W * scale) / 2, oy = (sh - H * scale) / 2;
    LAYOUT.scale = scale; LAYOUT.ox = ox; LAYOUT.oy = oy;
    const dpr = Math.min(2.5, info.pixelRatio || 1);
    cv.width = Math.round(sw * dpr); cv.height = Math.round(sh * dpr);
    cctx.setTransform(1, 0, 0, 1, 0, 0);
    cctx.fillStyle = '#F7E7C3';            // letterbox 背景（与网页 body 同色）
    cctx.fillRect(0, 0, cv.width, cv.height);
    cctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
    return;
  }
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  cv.width = W * dpr; cv.height = H * dpr;
  cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function drawPortrait(canvasId, spriteKey, t){
  const el = document.getElementById(canvasId);
  if (!el || el.offsetParent === null) return;   // 不在屏幕上的小画布跳过
  const pctx = el.getContext('2d');
  pctx.clearRect(0, 0, 220, 220);
  pctx.fillStyle = '#EAF7E2';
  pctx.beginPath(); pctx.arc(110, 110, 100, 0, TAU); pctx.fill();
  /* 角色居中于圆圈：头顶 ~21、脚底 ~196，中心 ≈ 109（撑满圆圈） */
  if (!drawSpriteFrames(pctx, spriteKey, 110, 196, 175, t, 10))
    drawCharacter(pctx, spriteKey.indexOf('yier') === 0 ? 'yiyi' : 'bubu', 110, 184, 1.6, 'idle', t, { seed: 7 });
}
function drawMini(canvasId, spriteKey){
  const el = document.getElementById(canvasId);
  if (!el || el.offsetParent === null) return;   // 换角按钮隐藏时跳过
  const mctx = el.getContext('2d');
  mctx.clearRect(0, 0, 60, 60);
  if (!drawSpriteFrames(mctx, spriteKey, 30, 48, 40, Game.animT, 10))
    drawCharacter(mctx, spriteKey.indexOf('yier') === 0 ? 'yiyi' : 'bubu', 30, 42, 0.4, 'idle', Game.animT, { seed: 5 });
}
function frame(ts){
  const dt = Math.min(0.05, (ts - lastT) / 1000 || 0.016);
  lastT = ts;
  try {
    Game.animT += dt;
    if (Game.state === 'playing') Game.update(dt);
    else { Scene.update(dt); }
    /* 渲染 */
    cctx.clearRect(0, 0, W, H);
    Game.draw(cctx);
    /* 小画像（与开场剧情相同的精灵裁剪绘制方式） */
    drawPortrait('pvBubu', 'bubuIdle', Game.animT);
    drawPortrait('pvYiyi', 'yierIdle', Game.animT);
    drawPortrait('pvStory', storySpriteKey(), Game.animT);
    drawPortrait('pvEndHug', 'duoHug', Game.animT);
    drawMini('miniBubuCv', 'bubuIdle');
    drawMini('miniYiyiCv', 'yierIdle');
    renderUI(cctx);                 // 抖音版：Canvas UI 层（标题/剧情/HUD/toast）
  } catch (e) {
    console.error('[YYBB] frame error:', e && (e.stack || e.message) || e);
    drawErr(e);                     // 出错直接画到画布上（真机 console 不可见时靠这个定位）
  }
  /* 心跳：前 10 帧逐帧打印（确认循环活着），之后每 120 帧（约 2 秒）一次 */
  const fc = ++_frameCount;
  if (fc < 10 || fc % 120 === 0) console.log('[YYBB] frame x' + fc + ' state=' + Game.state);
  requestAnimationFrame(frame);
}
let _frameCount = 0;
/* 把运行错误画到画布上（真机调试用） */
let _errShown = false;
function drawErr(e){
  const msg = String((e && e.message) || e) || 'unknown error';
  try {
    cctx.save();
    cctx.setTransform(1, 0, 0, 1, 0, 0);
    cctx.fillStyle = '#2A1A0A'; cctx.fillRect(0, 0, cv.width, cv.height);
    cctx.fillStyle = '#FFE9C9'; cctx.font = 'bold 22px sans-serif';
    cctx.textAlign = 'left'; cctx.textBaseline = 'top';
    const lines = msg.split('\n');
    for (let i = 0; i < lines.length && i < 14; i++) cctx.fillText(lines[i], 16, 16 + i * 30);
    cctx.fillStyle = '#FFB74D'; cctx.font = '16px sans-serif';
    cctx.fillText('请截图这个画面发给开发者', 16, 16 + 14 * 30 + 8);
    cctx.restore();
  } catch (e2) {}
}
/* 剧情卡：说话人的素材精灵（难过/担忧用 sad 帧组，一二开心用爱心动画） */
function storySpriteKey(){
  const lines = STORIES[storyKey];
  if (!lines) return 'bubuIdle';
  const line = lines[Math.min(storyIdx, lines.length - 1)];
  const sad = line.mood === 'cry' || line.mood === 'worry';
  if (line.who === 'yiyi') return sad ? 'yierSad' : (line.mood === 'happy' ? 'yierLove' : 'yierIdle');
  return sad ? 'bubuSad' : 'bubuIdle';
}
function init(){
  try {
    console.log('[YYBB] init: buildLevels');
    buildLevels();
    console.log('[YYBB] init: assets');
    Assets.init();
    console.log('[YYBB] init: resize');
    resize();
    window.addEventListener('resize', resize);
    console.log('[YYBB] init: setupInput');
    setupInput();
    syncCharButtons();
    hudSync();
    console.log('[YYBB] init: rAF start');
    requestAnimationFrame(t => { lastT = t; requestAnimationFrame(frame); });
  } catch (e) {
    /* 启动失败：画到画布上（配合 drawErr） */
    console.error('[YYBB] init error:', e && (e.stack || e.message) || e);
    try {
      cv = cv || document.getElementById('game');
      cctx = cctx || cv.getContext('2d');
      drawErr(e);
    } catch (e2) {}
  }
}
/* 延迟启动：等真机渲染引擎（skity/krypton）初始化完成，再取 context 开跑
 * （真机日志显示 JS 在 [TMG] Enable skity 之前执行，过早 getContext 拿到的是空壳） */
setTimeout(init, 150);
/* 调试 / 冒烟测试用：暴露关键对象（真机无副作用） */
globalThis.Game = Game;
globalThis.AudioSys = AudioSys;
globalThis.switchChar = switchChar;


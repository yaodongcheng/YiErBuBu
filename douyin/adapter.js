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

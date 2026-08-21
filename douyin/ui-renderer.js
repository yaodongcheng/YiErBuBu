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

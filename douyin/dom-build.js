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

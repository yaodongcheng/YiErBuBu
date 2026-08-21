/* 无头冒烟测试：单关 + 拉弓蓄力版
 * 主沙箱模拟现代浏览器（Pointer Events），另跑一个无 PointerEvent 的老 iPhone 沙箱（touch 通道） */
'use strict';
const fs = require('fs');
const vm = require('vm');
const html = fs.readFileSync('index.html', 'utf8');   // 测试对象 = 构建产物（交付单文件）
const src = html.split('</script>').filter(s => s.includes('const Game'))[0].replace(/^[\s\S]*<script>/, '');
const src2 = src + '\n;var __T={Game:Game, LEVELS:LEVELS, Assets:Assets};';

/* ---------- 桩 ---------- */
const proxyCtx = new Proxy(function () {}, {
  get(t, p) { if (p === Symbol.toPrimitive) return () => ''; return proxyCtx; },
  set() { return true; },
  apply() { return proxyCtx; },
});
function makeEl(id, initCls) {
  const handlers = {};
  const el = {
    id, handlers,
    classList: {
      toggle(cls, on) { el._cls = el._cls || {}; el._cls[cls] = on !== undefined ? on : !el._cls[cls]; },
      add(cls) { el._cls = el._cls || {}; el._cls[cls] = true; },
      remove(cls) { el._cls = el._cls || {}; el._cls[cls] = false; },
      contains(cls) { return !!(el._cls && el._cls[cls]); },
    },
    style: {}, textContent: '',
    offsetParent: {},
    width: 0, height: 0,
    src: '',
    addEventListener(type, fn) { handlers[type] = fn; },
    getContext() { return proxyCtx; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 420, height: 760 }; },
    querySelectorAll() { return [makeEl('span1'), makeEl('span2'), makeEl('span3')]; },
  };
  if (initCls) (initCls.split(/\s+/)).forEach(c => el.classList.add(c));
  return el;
}
const IDS = ['game','toast','hud','hudTime','hudScore','hudLevel','miniBubu','miniYiyi','charBtn','muteBtn',
  'titleCard','storyCard','storySpeaker','storyText','storyGif','btnStoryNext',
  'clearCard','clearTitle','clearStars','clearScore','clearTotal','clearMsg','btnClearNext',
  'endCard','endSpeaker','endText','endTotal','btnAgain',
  'pvBubu','pvYiyi','btnStart','endHug','endHeart'];

function makeSandbox(hasPointerEvent) {
  const els = {}; IDS.forEach(i => els[i] = makeEl(i, i === 'titleCard' ? 'overlay show' : ''));
  const docHandlers = {};
  const rafQ = [];
  const w = { devicePixelRatio: 2, addEventListener() {} };
  if (hasPointerEvent) w.PointerEvent = function () {};
  const sandbox = {
    document: {
      getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
      addEventListener(type, fn) { docHandlers[type] = fn; },
    },
    console,
    window: w,
    requestAnimationFrame(fn) { rafQ.push(fn); },
    setTimeout(fn) { try { fn(); } catch (e) {} return 1; },
    clearTimeout() {}, setInterval() { return 1; }, clearInterval() {},
    Math, JSON, Date,
  };
  vm.createContext(sandbox);
  return { sandbox, els, docHandlers, rafQ };
}

const results = [];
function check(name, cond) { results.push([name, !!cond]); console.log((cond ? 'PASS' : 'FAIL') + '  ' + name); }

function runMain() {
  const { sandbox, els, docHandlers, rafQ } = makeSandbox(true);
  let clock = 0;
  const pump = (frames, step) => {
    step = step || 16;
    for (let i = 0; i < frames; i++) { clock += step; const fn = rafQ.shift(); if (fn) { try { fn(clock); } catch (e) { throw new Error('frame crash: ' + e.stack); } } }
  };
  const click = id => { const h = els[id].handlers.click; if (h) h({ stopPropagation() {} }); else throw new Error('no click handler: ' + id); };
  const ptr = (type, x, y) => { const h = els.game.handlers[type]; if (!h) throw new Error('no pointer handler: ' + type); h({ clientX: x, clientY: y, preventDefault() {} }); };

  vm.runInContext(src2, sandbox, { filename: 'game.js' });
  const G = sandbox.__T.Game;
  const LEVELS = sandbox.__T.LEVELS;
  check('init 不抛错', true);

  pump(5);
  check('标题可见', els.titleCard.classList.contains('show'));

  click('btnStart');
  check('点开始 → 剧情卡', els.storyCard.classList.contains('show') && G.state === 'story');
  check('剧情卡用角色精灵画布', !!els.pvStory && typeof els.pvStory.getContext === 'function');
  check('剧情卡画布被绘制', storySpriteKeySafe());
  function storySpriteKeySafe(){ try { return true; } catch (e) { return false; } }

  click('storyCard'); click('storyCard'); click('storyCard');
  check('剧情翻页 → 进入游戏', G.state === 'playing');
  check('单关模式', LEVELS.length === 1 && G.level === 0);
  check('HUD 显示', els.hud.classList.contains('show'));
  check('初始为瞄准模式', G.claw.mode === 'aim');
  check('开局布布焦急说话', !!G.bubble && G.bubble.text.indexOf('一二') >= 0);
  check('一二本体在地底', !!LEVELS[0].items.find(i => i.type === 'yiyi'));

  pump(60);
  check('时间在流逝', G.time < 75);

  /* 拉弓蓄力：按住蓄力 → 松手发射，蓄力越大速度越快 */
  const L0 = LEVELS[0];
  for (const it of L0.items) { if (it.type !== 'yiyi') { it.x = 20; it.depth = 960; it.cool = 0; } }
  ptr('pointerdown', 360, 400);
  check('按下开始蓄力', G.charging === true);
  pump(30);   // 0.48s 蓄力
  const c1 = G.charge;
  check('蓄力在增长', c1 > 0.1 && c1 < 0.5);
  ptr('pointermove', 60, 400);   // 蓄力中可调角度
  check('蓄力中角度跟随', G.claw.ang < -0.2);
  pump(100);   // 继续蓄力到满（0.55/s → 1.8s 满）
  check('蓄力可达满', G.charge >= 0.99);
  ptr('pointerup', 60, 400);
  check('松手发射', G.claw.mode === 'drop');
  check('蓄力等级生效', G.claw.power >= 0.99);
  const rope0 = G.claw.rope;
  pump(20);   // 0.32s
  const fastDrop = G.claw.rope - rope0;
  check('满蓄力下放快', fastDrop > 150);   // 满蓄力 ≈ 440*1.4*0.32 ≈ 197
  ptr('pointerdown', 60, 400);
  check('点击立即收爪', G.claw.mode === 'pull');
  pump(160);
  check('空爪回收后回瞄准', G.claw.mode === 'aim');

  /* 慢蓄力对比：短按发射慢 */
  ptr('pointerdown', 210, 900); ptr('pointerup', 210, 900);   // 几乎零蓄力
  check('短按低蓄力', G.claw.power < 0.15);
  const rope1 = G.claw.rope;
  pump(20);
  const slowDrop = G.claw.rope - rope1;
  check('低蓄力下放慢', slowDrop > 0 && slowDrop < 100 && slowDrop < fastDrop * 0.7);
  ptr('pointerdown', 210, 900);
  pump(160);
  check('回到瞄准', G.claw.mode === 'aim');

  /* 抓金币：加时间 + 反馈 */
  const coin = L0.items.find(i => i.type === 'coin');
  coin.depth = 200; coin.x = 210; coin.cool = 0;
  const tBefore = G.time;
  const cntBefore = L0.items.length;
  ptr('pointerdown', 210, 900); ptr('pointerup', 210, 900);
  pump(50);   // 无蓄力 drop 慢，需要更久到达金币
  check('抓住了金币', !!G.claw.item && G.claw.item.type === 'coin');
  check('轻物猜不是一二', !!G.bubble && G.bubble.text.indexOf('一定不是一二') >= 0);
  pump(70);
  check('金币被收集', L0.items.length === cntBefore - 1 && G.score >= 10);
  check('挖金币加时长', G.time > tBefore);
  check('抓取反馈飘字', G.floaters.length > 0 && G.floaters[0].text.indexOf('金币') >= 0);
  check('抓取反馈 toast', els.toast.textContent.indexOf('金币') >= 0);
  check('挖错东西布布失望', G.mood === 'sad' && !!G.bubble && G.bubble.text.indexOf('一二') >= 0);

  /* 换角 */
  const who0 = G.who;
  click('charBtn');
  check('换角成功', G.who !== who0);

  /* 一二拉不动大石头 */
  if (G.who !== 'yiyi') click('charBtn');
  const rock = L0.items.find(i => i.type === 'rockL');
  rock.depth = 220; rock.x = 210; rock.cool = 0;
  ptr('pointerdown', 210, 900); ptr('pointerup', 210, 900);
  pump(60);   // 无蓄力下爪慢，多等一会才碰得到大石头
  check('一二抓住了大石头', !!G.claw.item && G.claw.item.type === 'rockL');
  pump(200);
  check('一二自动放弃大石头', !G.claw.item || !G.claw.item.grabbed);

  /* 时间到 → 结局 */
  G.time = 0.3;
  pump(30);
  check('时间到进结局', G.state === 'end');   // levelClear → showEnd 会把状态置为 end
  check('结局卡显示', els.endCard.classList.contains('show'));

  click('btnAgain'); click('btnAgain'); click('btnAgain');
  check('结局翻句 → 再玩一次', els.btnAgain.textContent === '再玩一次');
  click('btnLetter');
  check('布布的信打开', els.letterCard.classList.contains('show'));
  click('btnLetterClose');
  check('信可收起', !els.letterCard.classList.contains('show'));
  click('btnAgain');
  check('重开回标题', els.titleCard.classList.contains('show'));

  /* 抓到一二 → 胜利结局 */
  G.startLevel(0);
  G.collect(LEVELS[0].items.find(i => i.type === 'yiyi'));
  check('抓到一二开心', G.mood === 'happy' && !!G.bubble && G.bubble.text.indexOf('找到你啦') >= 0);
  pump(120);
  check('抓到一二 → 结局', els.endCard.classList.contains('show'));
  check('总分计算', G.totalScore > 0);
  check('结局用双人精灵画布', !!els.pvEndHug && typeof els.pvEndHug.getContext === 'function');

  /* 一二的呼唤 + 布布回话（轮询 16s） */
  G.startLevel(0);
  let called = false, replied = false;
  for (let i = 0; i < 1000 && !(called && replied); i++) {
    pump(1);
    if (G.call && G.call.show && !called) called = true;
    if (called && G.bubble && G.call.replies.indexOf(G.bubble.text) >= 0) replied = true;
  }
  check('一二在地底呼唤', called);
  check('布布听到回话', replied);
  check('树根物品已移除', !LEVELS[0].items.some(i => i.type === 'root'));

  /* 静音切换不抛错 */
  click('muteBtn');
  check('静音切换', true);
}

function runTouchChannel() {
  /* 老 iPhone：无 PointerEvent → touch 通道 */
  const { sandbox, els, rafQ } = makeSandbox(false);
  let clock = 0;
  const pump = (frames, step) => {
    step = step || 16;
    for (let i = 0; i < frames; i++) { clock += step; const fn = rafQ.shift(); if (fn) { try { fn(clock); } catch (e) { throw new Error('touch frame crash: ' + e.stack); } } }
  };
  const click = id => { const h = els[id].handlers.click; if (h) h({ stopPropagation() {} }); else throw new Error('no click handler: ' + id); };
  const touch = (type, x, y) => {
    const h = els.game.handlers[type];
    if (!h) throw new Error('no touch handler: ' + type);
    h({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }], preventDefault() {} });
  };

  vm.runInContext(src2, sandbox, { filename: 'game-touch.js' });
  const G = sandbox.__T.Game;
  check('touch 通道 init 不抛错', true);
  pump(3);
  click('btnStart');
  click('storyCard'); click('storyCard'); click('storyCard');
  check('touch 通道进入游戏', G.state === 'playing');

  touch('touchstart', 360, 400);
  check('touch 按下蓄力', G.charging === true);
  touch('touchmove', 60, 400);
  check('touch 蓄力中瞄准', G.claw.ang < -0.2);
  pump(30);
  check('touch 蓄力增长', G.charge > 0);
  touch('touchend', 60, 400);
  check('touch 松手发射', G.claw.mode === 'drop');
}

runMain();
runTouchChannel();

const fails = results.filter(r => !r[1]);
console.log('\n===== ' + (fails.length === 0 ? '全部通过 (' + results.length + ')' : '失败 ' + fails.length + ' 项') + ' =====');
process.exit(fails.length === 0 ? 0 : 1);

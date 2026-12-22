#!/usr/bin/env node
/* ============================================================
   四皇スタジアムの検査：画面（dist/shioumon_stadium.html を、スマホとPCの大きさで本当に触る）

   決まり・通信・客席の中身は、それぞれの検査が数えとる。ここが見るのは**人が触る所**だけ：
   押したら進むか・最後まで遊べるか・はみ出さんか・消えんか、そして
   **見せん約束のもの（相手の体力の数・使うとらん技・動く順番）が、画面のどこにも出とらんか**。
   字は DOM だけやのうてキャンバスにも描くけん、fillText も横取りして読む。

     node tools/verify_stadium_ui.js              … 全部（NGなら終了コード1）
     node tools/verify_stadium_ui.js ダブル 観戦  … 名前に当たる段だけ
     ST_PAGE=/どこか/x.html node tools/…          … dist/ やのうて別の版を見る

   絵は .shots/stadium_*.png に残す。時計は早回し（画面の中の時間だけを進める）。
   ============================================================ */
'use strict';
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..'), PAGE = process.env.ST_PAGE || path.join(ROOT, 'dist', 'shioumon_stadium.html'), SHOTS = path.join(ROOT, '.shots');
const ONLY = process.argv.slice(2), KEY = 'shioumon_stadium_v1';
const DEV = {
  phone: { name: 'スマホ縦', width: 390, height: 844, dpr: 2, touch: true },
  small: { name: '小さいスマホ', width: 320, height: 568, dpr: 2, touch: true },
  land: { name: 'スマホ横', width: 844, height: 390, dpr: 2, touch: true },
  pc: { name: 'PC', width: 1280, height: 800, dpr: 1 }
};

/* ---------- 画面の中に仕込むもの ---------- */
/* 時計の早回し。描画の輪は「前のコマからの秒」しか見とらんけん、時計ごと速うすれば中身はそのまま速く進む */
function hurry(K) {
  const now = performance.now.bind(performance), raf = requestAnimationFrame.bind(window), set = setTimeout.bind(window), t0 = now();
  performance.now = () => t0 + (now() - t0) * K;
  window.requestAnimationFrame = f => raf(() => f(performance.now()));
  window.setTimeout = (f, ms, ...a) => set(f, (ms || 0) / K, ...a);
  window.__later = set;
}
/* 見張り。キャンバスに描いた字を、どのキャンバスかと一緒に全部覚える。試合の本当の中身は画面から切り離して、こっちだけが持つ */
function watcher() {
  const W = window.__w = { ink: new Map(), truth: null, seen: new Map(), over: null, session: null, net: [] };
  const put = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (s, ...a) {
    const k = this.canvas.className || '控え', m = W.ink.get(k) || new Map(); W.ink.set(k, m); m.set(String(s), (m.get(String(s)) || 0) + 1);
    return put.call(this, s, ...a);
  };
  addEventListener('DOMContentLoaded', () => {
    /* 体力の数字は、1字ずつ下絵から貼る（canvas には字として出てこん）。まとめて渡される所で横取りする */
    const D = StStage.prototype.digits, nums = W.nums = new Set();
    StStage.prototype.digits = function (g, s, ...a) { nums.add(String(s)); return D.call(this, g, s, ...a); };
    /* 舞台に飛ぶ数字（ダメージ・回復・割合）は出さん約束。枠の「いま/満タン」(digits)・枠の下絵 (cardArt)・所持コストの札 (purse) の外で描いた数だけを拾う */
    const fly = W.fly = new Set(); let inside = 0;
    for (const k of ['digits', 'cardArt']) { const f = StStage.prototype[k]; StStage.prototype[k] = function (...a) { inside++; try { return f.apply(this, a); } finally { inside--; } }; }
    /* 所持コストの残りは、みんなに見えとる決まりの数。これが減る札だけは数えん */
    const T = StStage.prototype.purse;
    StStage.prototype.purse = function (...a) {
      const r = T.apply(this, a);
      for (const c of this.cues) if (c.purse != null && !c.__free) { const d = c.draw; c.__free = true; c.draw = function (...b) { inside++; try { return d.apply(this, b); } finally { inside--; } }; }
      return r;
    };
    const U = StStage.prototype.update;
    StStage.prototype.update = function (...a) {
      const I = this.ink; if (I && !I.__fly) { const put = I.put; I.__fly = true; I.put = function (g, s, ...b) { if (!inside && /^[+\-−]?\d+[%％]?$|^[%％]$/.test(String(s))) fly.add(String(s)); return put.call(this, g, s, ...b); }; }
      return U.apply(this, a);
    };
    const make = StLocal.create;
    StLocal.create = o => { const s = make(o); W.truth = s.match; W.session = s; W.over = null; s.on('over', r => { W.over = r; }); delete s.match; return s; };   // 画面が裏口（match）をのぞいとったら、ここで落ちる
  });
}
/* 自動で押す係。人が押せるものを、種から選んで押すだけ。中の関数は呼ばん */
function pilot(seed) {
  let s = seed >>> 0 || 1;
  const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const all = q => [...document.querySelectorAll('[data-screen=battle] ' + q)].filter(b => !b.disabled && b.offsetParent && getComputedStyle(b).visibility !== 'hidden'), one = L => L[Math.floor(rnd() * L.length)];
  const P = window.__p = { did: {}, stop: false, bad: [], texts: new Set() }, did = k => { P.did[k] = (P.did[k] || 0) + 1; };
  const hit = (k, b) => { did(k); b.click(); };
  (function step() {
    if (P.stop) return;
    __later(step, 25);
    const c = StApp.screen === 'battle' && StApp.current; if (!c || !c.state) return;
    if (c.state.over && !c.state.playing) return;
    P.look && P.look();
    const hand = all('.bt-hand .btn')[0]; if (hand) return hit('受けとる', hand);
    if (!c.state.cmd || c.state.playing || document.querySelector('.sheet')) return;
    const sh = all('.sh'), bench = all('.bt-bench .mv'), tg = all('.bt-moves .tg'), mv = all('.bt-moves .mv:not(.tg)'), sub = all('.bt-sub'), named = t => sub.find(b => b.textContent.startsWith(t));
    if (sh.length) return hit('号令', one(sh));
    if (bench.length) return hit('交代', one(bench));
    if (tg.length) return hit('ねらう', one(tg));
    const r = rnd();
    if (r < 0.08 && named('交代')) return hit('控えを開く', named('交代'));
    if (r < 0.24 && named('号令')) return hit('号令を開く', named('号令'));
    if (r < 0.30 && named('間をとる')) return hit('間', named('間をとる'));
    if (r < 0.36 && named('おまかせ')) return hit('おまかせ', named('おまかせ'));
    if (mv.length) return hit('技', one(mv));
    if (named('間をとる')) return hit('間', named('間をとる'));
  })();
}
/* 見せん約束のものが出とらんか。画面の字（DOM）と舞台の字（canvas）の両方で見る */
function secrets() {
  const W = window.__w, P = window.__p, t = W.truth, bad = new Set(); if (!t) return;
  P.look = () => {
    const c = StApp.current, st = t.st, box = document.querySelector('[data-screen=battle]'); if (!box || !W.session.me.length) return;
    /* 1台を渡しあう時は、いま盤を開いとる人だけが「自分」。渡しとる間と絵が流れとる間は、だれのものも見せたらいかん */
    const hot = new Set(W.session.me.map(i => st.seats[i].side)).size > 1, me = !hot ? W.session.me : c.state && c.state.cmd ? [c.state.cmd.seat] : [];
    const sides = new Set(me.map(i => st.seats[i].side)), foe = st.mons.filter(m => !sides.has(m.side)), own = st.mons.filter(m => sides.has(m.side));
    const text = box.innerText + '\n' + [...document.querySelectorAll('.sheet')].map(e => e.innerText).join('\n'), closed = hot && !me.length, nums = !hot || closed && P.closed ? [...W.nums] : [], all = text + '\n' + nums.join('\n');
    if (hot) { P.closed = closed; W.nums.clear(); }                  // 前に見た時から盤が閉じっぱなしなら、その間に絵が描いた数も調べる
    /* 使うとらん技。同じ技を、もう見せた子や自分の子が持っとったら、その名前は出てよい */
    const known = new Set(own.flatMap(m => m.moves.map(x => x.name)).concat(foe.flatMap(m => m.moves.filter((x, i) => m.seen[i]).map(x => x.name))));
    for (const m of foe) m.moves.forEach((x, i) => { if (!m.seen[i] && !known.has(x.name) && all.includes(x.name)) bad.add('使うとらん技「' + x.name + '」が見えとる'); });
    /* 体力の数。「いま/満タン」の形で出てよいのは自分の子だけ */
    const max = new Set(own.map(m => m.maxHp));
    for (const x of all.matchAll(/(\d+)\s*\/\s*(\d+)/g)) if (+x[2] > 20 && !max.has(+x[2])) bad.add('相手の体力の数らしきもの「' + x[0] + '」');
    for (const n of nums) if (/%/.test(n)) bad.add('体力が割合の数字で出とる「' + n + '」');
    /* お助け表示 */
    const h = all.match(/速い順|動く順|行動順|素早さ順|先に動く子|見込み|確定\d|乱数\d|効果は|ばつぐん|いまひとつ/); if (h) bad.add('お助け表示「' + h[0] + '」');
    P.bad = [...bad];
  };
}

/* ---------- 外から見る ---------- */
const NG = [];
function bench(name, dev) {
  const lines = []; let n = 0;
  return { lines, get n() { return n; }, ok(c, m, x) { n++; if (c) return true; lines.push('    NG  ' + m + (x === undefined ? '' : '  → ' + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 300))); NG.push(name + ' ' + m); return false; } };
}
/* 読み直しをまたぐ段は、手元の小さい配り場（対戦サーバーやない）から開く。使い捨ての窓で file:// を開くと、読み直した時に
   localStorage が空になることが4回に1回ほどある（中身の無いページでも起きる、ブラウザ側のくせ。普段使いの窓では起きん） */
let site = null;
const serve = () => site || (site = new Promise(ok => { const sv = http.createServer((q, r) => { const u = q.url.split('?')[0]; if (u !== '/') { r.statusCode = u === '/arena/info' ? 200 : 204; r.end(u === '/arena/info' ? 'null' : ''); return; } r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(fs.readFileSync(PAGE)); }).listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + sv.address().port + '/')); sv.unref(); }));
async function open(browser, dev, o) {
  o = o || {};
  const home = o.file ? 'file://' + PAGE : await serve();
  const D = DEV[dev], ctx = await browser.newContext({ viewport: { width: D.width, height: D.height }, deviceScaleFactor: D.dpr, hasTouch: !!D.touch, isMobile: !!D.touch, locale: 'ja-JP' });
  const ask = [], errors = [];
  await ctx.route(/^https?:/, r => { if (!o.file && r.request().url().startsWith(home)) return r.continue(); ask.push(r.request().url()); return /fonts\.(googleapis|gstatic)\.com/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: 'text/css', body: '' }) : r.abort(); });
  if (o.fast !== 1) await ctx.addInitScript(hurry, o.fast || 6); else await ctx.addInitScript(() => { window.__later = setTimeout.bind(window); });
  await ctx.addInitScript(watcher);
  if (o.store) await ctx.addInitScript(s => { for (const k in s) if (localStorage.getItem(k) == null) localStorage.setItem(k, s[k]); }, o.store);
  const page = await ctx.newPage(); page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message + ' ' + String(e.stack || '').split('\n').slice(1, 3).join(' ')));
  page.on('console', m => { if (m.type() === 'error') errors.push('C ' + m.text()); });
  page.on('dialog', d => { errors.push('ダイアログ「' + d.message() + '」'); d.dismiss(); });
  await page.goto(home + (o.query || ''));
  await page.waitForFunction(() => typeof StApp !== 'undefined' && StApp.ready);
  return { page, ctx, errors, ask, D, dev };
}
const save = o => ({ [KEY]: JSON.stringify({ v: 1, name: 'しゅう', teams: [], use: 0, seenHelp: true, opt: { speed: 3 }, clear: {}, record: { games: 0, win: 0, lose: 0, draw: 0, kos: 0, reads: 0, run: 0 }, imports: [], ...o }) });

/* はみ出し・押しにくさ。隠れとるもの・わざと「…」で縮めとるものは数えん */
const layout = page => page.evaluate(() => {
  const out = [], W = innerWidth, H = innerHeight, box = document.querySelector('.scr'), vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' && r.bottom > 0 && r.top < H; };
  const name = e => (e.getAttribute('aria-label') || e.textContent || e.className).trim().replace(/\s+/g, ' ').slice(0, 18) + '（.' + String(e.className).split(' ')[0] + '）';
  if (document.documentElement.scrollWidth > W + 1 || box && box.scrollWidth > box.clientWidth + 1) out.push('横にはみ出しとる ' + (box ? box.scrollWidth : document.documentElement.scrollWidth) + '/' + W);
  for (const e of document.querySelectorAll('.scr button,.scr input,.sheet button,.sheet input')) {
    if (!vis(e)) continue;
    const r = e.getBoundingClientRect(); let p = e.parentElement, cut = false; for (; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) { cut = true; break; }
    if (!cut && (r.left < -1 || r.right > W + 1)) out.push('画面の外 ' + name(e));
    const tap = e.classList.contains('tap') ? 44 : r.height;      // .tap は見た目より押せる所を広げてある（::after）
    if (Math.max(tap, r.height) < 33 && !/checkbox|radio|range|file/.test(e.type)) out.push('押しにくい ' + name(e) + ' 高さ' + Math.round(r.height));
  }
  for (const e of document.querySelectorAll('.scr *')) if (e.childElementCount === 0 && e.textContent.trim() && e.clientWidth && e.scrollWidth > e.clientWidth + 2) { const s = getComputedStyle(e); if (s.overflowX !== 'visible' && s.textOverflow !== 'ellipsis' && vis(e)) out.push('字が切れとる ' + name(e)); }
  return [...new Set(out)].slice(0, 8);
});
const where = page => page.evaluate(() => StApp.screen);
const at = (page, n) => page.waitForFunction(x => StApp.screen === x, n);
const shot = (page, n, dev) => { fs.mkdirSync(SHOTS, { recursive: true }); return page.screenshot({ path: path.join(SHOTS, 'stadium_' + n + '_' + dev + '.png') }).catch(() => {}); };
/* 見せ合いの画面が出たら、いつもの順で行く（order があれば、その順に押す） */
async function choose(page, order) {
  await at(page, 'pick');
  if (order) for (const i of order) await page.locator('.pk-card.mine').nth(i).click();
  await page.locator('.pk-foot .btn.main').click();
}
/* 決着まで自動で押す */
async function finish(page, t, seed, ms) {
  await at(page, 'battle');
  await page.evaluate(pilot, seed); await page.evaluate(secrets);
  const done = await page.waitForFunction(() => { const c = StApp.current; return StApp.screen === 'battle' && c.state && c.state.over && !c.state.playing && document.querySelector('.rs-t'); }, null, { timeout: ms || 100000 }).then(() => true, () => false);
  const r = await page.evaluate(() => { const P = __p, W = __w; P.stop = true; return { did: P.did, bad: P.bad, fly: [...W.fly].slice(0, 12), turn: W.truth ? W.truth.st.turn : 0, win: W.truth ? W.truth.st.winner : null, title: (document.querySelector('.rs-t') || {}).innerText || '', ink: [...(W.ink.get('bt-cv') || new Map())] }; });
  t.ok(done, '決着まで行く', { turn: r.turn, did: r.did, 画面: await where(page) });
  t.ok(!r.bad.length, '見せん約束のものは出とらん', r.bad);
  t.ok(!r.fly.length, '舞台にダメージや割合の数字が飛ばん', r.fly);
  return r;
}

module.exports = { DEV, KEY, open, save, layout, where, at, shot, choose, finish, bench, NG, pilot, secrets, ONLY, PAGE };

/* ============================================================
   段。j = {name, dev, open, run(page, t, P) → ひとこと}
   ============================================================ */
const tidy = async (page, t, what) => { const L = await layout(page); t.ok(!L.length, what + '：はみ出し・押しにくさが無い', L); };
const text = (page, q) => page.locator(q).first().innerText();
const sheetShut = async page => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.sheet')); };
const state = page => page.evaluate(() => JSON.parse(JSON.stringify(StSave.d)));
const board = page => page.waitForFunction(() => { const c = StApp.current; return StApp.screen === 'battle' && c.state && c.state.cmd && !c.state.playing; });
const go = (page, label) => page.locator('.scr .btn, .scr button', { hasText: label }).first().click();

/* 全部の画面を、押してたどる */
async function tour(page, t, P) {
  const dev = P.dev, seen = [];
  const look = async n => { await page.waitForTimeout(120); seen.push(n); await shot(page, '見る_' + n, dev); await tidy(page, t, n); };
  await at(page, 'title'); await look('題名');
  await go(page, 'ひとりで'); await at(page, 'solo'); await look('ひとりで');
  for (const [q, n] of [['フリー対戦', '支度'], ['CPU観戦', '観戦の支度'], ['ひとつの画面', '渡しあいの支度']]) { await page.locator('.po', { hasText: q }).click(); await page.waitForSelector('.sheet'); await look(n); await sheetShut(page); }
  await page.locator('.po.hero').click(); await at(page, 'challenge'); await look('チャレンジ');
  await page.locator('.ch-b .btn').first().click(); await page.waitForSelector('.sheet'); await look('対戦カード'); await sheetShut(page);
  await page.goBack(); await at(page, 'solo'); await page.goBack(); await at(page, 'title');       // スマホの「戻る」
  await go(page, 'チーム編成'); await at(page, 'teams'); await look('編成'); await page.locator('.tm-slot').first().click(); await look('編成_1体'); await page.keyboard.press('Escape'); await page.evaluate(() => StKit.closeAll()); await page.goBack(); await at(page, 'title');
  await go(page, 'せってい'); await at(page, 'opt'); await look('せってい'); await page.goBack(); await at(page, 'title');
  await go(page, 'あそびかた'); await at(page, 'help'); let n = 0;
  for (;;) { n++; await look('あそびかた' + n); const b = page.locator('.hp-n').last(); if (!(await b.innerText()).includes('つぎ')) break; await b.click(); if (n > 12) break; }
  t.ok(n >= 5, 'あそびかたを最後までめくれる', n); await page.goBack(); await at(page, 'title');
  await go(page, 'みんなで'); await at(page, 'multi'); await look('みんなで');
  t.ok(/arena|サーバー/.test(await text(page, '.scr')), 'ファイルで開いた時は、サーバーの起こし方が出る');
  await page.goBack(); await at(page, 'title');
  return seen.length + '画面';
}

/* 1試合を、支度から決着まで。盤・ねらい・号令・交代・結果の絵も残す */
const match = (fmt, seed) => async (page, t, P) => {
  const F = await page.evaluate(f => StCfg.FORMATS[f], fmt), before = (await state(page)).record.games;
  await go(page, 'ひとりで'); await page.locator('.po', { hasText: 'フリー対戦' }).click(); await page.locator('.sheet .seg button', { hasText: F.label }).first().click(); await page.locator('.sheet footer .btn.main').click();
  await at(page, 'pick'); await tidy(page, t, '見せ合い'); await page.waitForTimeout(300); await shot(page, '見せ合い_' + fmt, P.dev);
  const cards = await page.locator('.pk-card.mine').count(); t.ok(cards === F.maxMons, '連れてきた' + F.maxMons + '体が並ぶ', cards);
  const want = Array.from({ length: F.mons }, (_, i) => cards - 1 - i), names = await page.evaluate(L => { const c = [...document.querySelectorAll('.pk-card.mine .pk-name')].map(e => e.textContent); return L.map(i => c[i]); }, want);
  await choose(page, want); await at(page, 'battle');
  const got = await page.evaluate(() => { const st = __w.truth.st, s = st.seats[__w.session.me[0]]; return s.mons.map(i => st.mons[i].name); });
  t.ok(got.join() === names.join(), 'えらんだ子が、えらんだ順に出る', { えらんだ: names, 出た: got });
  await board(page); await page.waitForTimeout(150); await tidy(page, t, '命令の盤'); await shot(page, '盤_' + fmt, P.dev);
  const r = await finish(page, t, seed);
  await tidy(page, t, '結果'); await shot(page, '結果_' + fmt, P.dev);
  t.ok(r.did['技'] > 0, '技を押して進めた', r.did); t.ok((await state(page)).record.games === before + 1, '戦績が1つ増える');
  await page.locator('.rs-b .btn', { hasText: 'もう一度' }).click(); await at(page, 'pick');
  t.ok(true, 'もう一度は見せ合いから'); await page.goBack(); await page.waitForFunction(() => StApp.screen !== 'pick');
  await page.reload(); await page.waitForFunction(() => typeof StApp !== 'undefined' && StApp.ready); t.ok((await state(page)).record.games === before + 1, '読み直しても戦績が残る');
  return r.turn + 'ターン・' + r.title.split('\n')[0] + ' ' + JSON.stringify(r.did).replace(/["{}]/g, '');
};

/* 支度の窓まで行って、形式を選んで始める */
async function prepare(page, poster, label) {
  if (await where(page) === 'title') await go(page, 'ひとりで');
  await at(page, 'solo'); await page.locator('.po', { hasText: poster }).click(); await page.waitForSelector('.sheet');
  if (label) await page.locator('.sheet .seg button', { hasText: label }).first().click();
}
const start = page => page.locator('.sheet footer .btn.main').click();
/* 決着を早める。体力だけを残り1にする（検査だけの近道。画面はいつもの道を通る） */
const weaken = (page, side) => page.evaluate(k => { for (const m of __w.truth.st.mons) if (m.side === k) m.hp = 1; }, side);
const flying = page => page.evaluate(() => StApp.current.dm.rects().map(c => ({ t: c.text, k: c.kind, own: c.own })));

/* 1台を2人で渡しあう。見せ合いも命令も、受けとるまで前の人のものは見えん */
async function hotSeat(page, t, P) {
  await prepare(page, 'ひとつの画面', 'シングル');
  const who = ['あか', '<b>あお'], inp = page.locator('.hs-r input'); for (let i = 0; i < 2; i++) await inp.nth(i).fill(who[i]);      // 名前に記号が入っとっても、ただの字
  await start(page);
  const F = await page.evaluate(() => StCfg.FORMATS.single), want = [];
  for (let i = 0; i < 2; i++) {
    await at(page, 'pick'); await page.waitForFunction(n => { const e = document.querySelector('.pk-cover'); return e && e.innerText.includes(n); }, who[i], { timeout: 6000 }).catch(() => {});
    const veil = await page.evaluate(() => { const c = document.querySelector('.pk-cover'), m = document.querySelector('.pk-card.mine'); if (!c || !m) return null; const r = m.getBoundingClientRect(), L = document.elementsFromPoint(r.left + r.width / 2, Math.min(innerHeight - 4, r.top + r.height / 2)), up = L.findIndex(e => c.contains(e)), mine = L.findIndex(e => m.contains(e)); return up >= 0 && (mine < 0 || up < mine) && getComputedStyle(c).opacity === '1'; });   // 連打よけの透明な板が幕の上に乗る事があるけん、いちばん上やのうて「札より上か」で見る
    t.ok(veil === true, who[i] + 'が受けとるまで、見せ合いの盤は幕の下', veil); if (!i) { await tidy(page, t, '渡す幕'); await shot(page, '渡す幕', P.dev); }
    await page.locator('.pk-cover .btn').click();
    const L = [1 + i, 0, 3]; want.push(await page.evaluate(a => { const c = [...document.querySelectorAll('.pk-card.mine .pk-name')].map(e => e.textContent); return a.map(k => c[k]); }, L));
    await choose(page, L); if (!i) await page.waitForFunction(() => { const e = document.querySelector('.pk-cover'); return e && e.innerText.includes('あお'); });
  }
  await at(page, 'battle');
  const got = await page.evaluate(() => __w.truth.st.seats.map(s => s.mons.map(i => __w.truth.st.mons[i].name)));
  t.ok(JSON.stringify(got) === JSON.stringify(want), 'それぞれが、えらんだ順に出る', { えらんだ: want, 出た: got });
  await page.waitForSelector('.bt-hand'); await tidy(page, t, '渡す所'); await shot(page, '渡す所', P.dev);
  t.ok((await page.locator('.scr').innerText()).includes('<b>あお') && !(await page.locator('.scr .sb b >> text=あお').count()), '名前の記号は、字のまま出る');
  const g = (await state(page)).record.games, r = await finish(page, t, 21);
  t.ok(r.did['受けとる'] >= 4, '毎ターン、渡す画面を挟む', r.did); t.ok((await state(page)).record.games === g, '渡しあいは、ひとりの戦績に数えん'); t.ok(/の勝ち|引き分け/.test(r.title), '結果は「だれの勝ち」と出る', r.title); void F;
  await shot(page, '結果_渡しあい', P.dev);
  return r.turn + 'ターン・' + r.title.split('\n')[0];
}

/* CPU観戦。客席の声・応援・自分のコメント・切ったら何も流れん・次の試合 */
async function watching(page, t, P) {
  await prepare(page, 'CPU観戦', 'ダブル'); await start(page); await at(page, 'battle');
  await page.waitForFunction(() => StApp.current.dm && StApp.current.dm.rects().filter(c => c.kind === 'npc').length > 5); await shot(page, '観戦', P.dev); await tidy(page, t, '観戦');
  const words = await flying(page), ok = await page.evaluate(L => { const all = new Set(Object.values(ST_COMMENTS).flatMap(x => x.split('\n'))); return L.filter(x => !all.has(x)).length; }, words.map(x => x.t));
  t.ok(words.length > 5 && ok < words.length, '客席の声は、書いたコメントから出とる', words.slice(0, 4));
  const ch = page.locator('.bt-cheer .ch').first(); await ch.click(); await ch.click(); t.ok(/応援 2/.test(await page.locator('.bt-cheer .ch').first().innerText()), '応援すると、数が増える', await page.locator('.bt-cheer').innerText());
  const say = page.locator('.bt-chat input'); await say.fill('ue red big <img src=x>がんばれ'); await say.press('Enter');
  await page.waitForFunction(() => StApp.current.dm.rects().some(c => c.own)); const mine = (await flying(page)).find(x => x.own);
  t.ok(mine && mine.t === '<img src=x>がんばれ' && !(await page.locator('.scr img').count()), '自分のコメントが流れる（飾りの命令は消えて、記号は字のまま）', mine);
  await page.waitForTimeout(150); await page.locator('.bt-chat .btn', { hasText: 'スタンプ' }).click(); await page.locator('.sheet .stamp').first().click(); await page.waitForFunction(() => StApp.current.dm.rects().some(c => c.kind === 'stamp')); t.ok(true, 'スタンプが流れる');
  await page.locator('.bt-menu').first().click(); await page.locator('.sheet .tog', { hasText: 'にぎやかしの観客' }).click(); await sheetShut(page); await page.waitForTimeout(500);
  t.ok(!(await flying(page)).some(x => x.k === 'npc'), 'にぎやかしを切ったら、客席の声は流れん');
  await page.locator('.bt-menu').first().click(); await page.locator('.sheet .tog', { hasText: '弾幕を出す' }).click(); await sheetShut(page); await page.waitForTimeout(300);
  t.ok(await page.evaluate(() => { const c = document.querySelector('.bt-dm'); return getComputedStyle(c).visibility === 'hidden' || !c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v); }), '弾幕を切ったら、何も出ん');
  const o = (await state(page)).opt; t.ok(o.npc === false && o.dm === false, '切ったことは覚えとる', o);
  await page.waitForFunction(() => document.querySelector('.rs-t'), null, { timeout: 100000 }); const seed = await page.evaluate(() => __w.truth.st.seed); await shot(page, '結果_観戦', P.dev);
  t.ok((await state(page)).record.games === 0, '見とるだけの試合は、戦績に数えん');
  await page.locator('.rs-b .btn.main').click(); await page.waitForFunction(s => __w.truth && __w.truth.st.seed !== s && StApp.screen === 'battle', seed); t.ok(true, '「次の試合を見る」で、別の試合が始まる');
  await page.goBack(); await at(page, 'solo'); return '次の試合まで';
}

/* 四皇チャレンジ。負けたら印は付かん・勝ったら付いて次が開く・王者に勝ったら殿堂 */
const challenge = king => async (page, t, P) => {
  const LIST = await page.evaluate(() => StTrainers.LIST.map(x => ({ id: x.id, title: x.title }))), T = king ? LIST[LIST.length - 1] : LIST[0];
  const fight = async side => { await choose(page); await board(page); await weaken(page, side); return finish(page, t, 31 + side); };
  await go(page, 'ひとりで'); await at(page, 'solo'); await page.locator('.po.hero').click(); await at(page, 'challenge');
  if (!king) t.ok(await page.locator('.ch-c[data-st=lock]').count() > 3, 'まだ挑めん相手には錠がかかっとる');
  await page.locator('.ch-b .btn.main').click(); await page.locator('.sheet footer .btn.main').click(); await at(page, 'pick');
  if (!king) {
    const r = await fight(0); t.ok(/敗北/.test(r.title), '負けは負けと出る', r.title); t.ok(!(await state(page)).clear[T.id], '負けたら、突破の印は付かん');
    await page.locator('.rs-b .btn', { hasText: 'もう一度' }).click(); await at(page, 'pick');
  }
  const r = await fight(1); t.ok(/勝利/.test(r.title), '勝ちは勝ちと出る', r.title); t.ok((await state(page)).clear[T.id] === 1, '突破の印が付く', (await state(page)).clear); await shot(page, '結果_' + (king ? '王者' : '予選'), P.dev);
  const next = page.locator('.rs-b .btn.main');
  if (king) {
    t.ok((await next.innerText()).includes('殿堂'), '王者に勝ったら殿堂へ', await next.innerText()); await next.click(); await page.waitForSelector('.hl'); await page.waitForTimeout(900); await tidy(page, t, '殿堂'); await shot(page, '殿堂', P.dev);
    const names = await page.evaluate(() => { const st = __w.truth.st; return st.seats[0].mons.map(i => st.mons[i].name); }), told = await page.locator('.hl').innerText(); t.ok(names.every(n => told.includes(n)), '殿堂に、勝ったチームの名前が並ぶ', names);
  } else {
    t.ok((await next.innerText()).includes(LIST[1].title), 'ボタンが次の相手になる', await next.innerText()); await next.click(); await at(page, 'challenge'); await page.waitForFunction(n => { const e = document.querySelector('.sheet'); return e && e.innerText.includes(n); }, LIST[1].title); t.ok(true, '次の相手のカードが、続けて開く');
  }
  await page.reload(); await page.waitForFunction(() => typeof StApp !== 'undefined' && StApp.ready); await go(page, 'ひとりで'); await page.locator('.po.hero').click(); await at(page, 'challenge');
  if (king) t.ok(await page.locator('.ch-b .btn', { hasText: '殿堂の間' }).count() === 1, '読み直しても、殿堂へ行ける'); else t.ok(await page.locator('.ch-c[data-st=won]').count() === 1 && await page.locator('.ch-c[data-st=next]').count() === 1, '読み直しても、突破の印が残る');
  return T.title;
};

/* 編成。育て方・技・並び・名前を変えて、読み直しても残っとるか */
async function team(page, t, P) {
  await go(page, 'チーム編成'); await at(page, 'teams'); const T = async () => { const d = await state(page); return d.teams[d.use]; }, a = await T();
  const openFirst = async () => { await page.locator('.tm-slot').first().click(); await page.locator('.tm-pop .btn', { hasText: '育て方' }).click(); await page.waitForSelector('.tm-grow'); };
  await openFirst(); await page.locator('.tm-g', { hasText: '速攻' }).click(); await tidy(page, t, '育て方'); await shot(page, '育て方', P.dev); t.ok((await T()).mons[0].style === 'swift', '育て方は、1回押したら決まる', (await T()).mons[0]);
  await page.locator('.tm-mv.edit').first().click(); await page.waitForSelector('.tm-picksheet'); const pick = page.locator('.tm-picksheet .tm-moves .tm-mv:not(.has):visible').nth(4), nm = (await pick.locator('.cut').first().innerText()).trim(); await pick.click(); await tidy(page, t, '技えらび'); await shot(page, '技えらび', P.dev); await page.locator('.tm-picksheet footer .btn.main').click(); await page.locator('.tm-monsheet footer .btn.main').click();
  const names = () => page.evaluate(() => { const d = StSave.d; return StDex.teamDefs(d.teams[d.use], 6).map(x => ({ name: x.name, style: x.style, moves: x.moves.map(m => m.name) })); }), b = await names(); t.ok(b[0].moves.includes(nm) && b[0].moves.length === 4, '技を入れかえられる。4つのまま', { 入れた: nm, 今: b[0].moves });
  const box = page.locator('.tm-name input'); await box.fill('<i>最強'); await box.press('Enter'); await box.blur();
  await page.reload(); await page.waitForFunction(() => typeof StApp !== 'undefined' && StApp.ready); const c = await names(); t.ok(JSON.stringify(b) === JSON.stringify(c), '読み直しても、同じ顔ぶれ・育て方・技', c[0]); t.ok((await T()).name === '<i>最強', '名前も残る', (await T()).name);
  await go(page, 'ひとりで'); await page.locator('.po', { hasText: 'フリー対戦' }).click(); t.ok((await page.locator('.sheet .tl').innerText()).includes('<i>最強'), '名前の記号は、字のまま出る'); await start(page); await at(page, 'pick'); const shown = await page.locator('.pk-card:not(.mine)').allInnerTexts(); t.ok(shown.length > 0 && !shown.some(x => /速攻|豪腕|タフ|鉄壁|身軽|切れ者|攻撃|素早さ/.test(x)), '相手の育て方と能力は、見せ合いに出ん', shown.slice(0, 2));
  void a; return nm + 'に変えた';
}

/* リプレイ。同じ試合が、同じ終わり方をする */
async function replay(page, t, P) {
  await prepare(page, 'フリー対戦', 'ダブル'); await start(page); await choose(page); const r = await finish(page, t, 41), g = (await state(page)).record.games;
  const end = () => page.evaluate(() => { const v = StApp.current.state.view; return { win: v.winner, turn: v.turn, own: v.sides.map(s => s.own), dead: v.mons.map(m => !!m.dead) }; }), a = await end();
  await page.locator('.rs-b .btn', { hasText: 'リプレイ' }).click(); await page.waitForFunction(() => StApp.current.session && StApp.current.session.replay); await page.waitForFunction(() => document.querySelector('.rs-t'), null, { timeout: 100000 }); const b = await end();
  t.ok(JSON.stringify(a) === JSON.stringify(b), 'リプレイは、同じターン数・同じ勝ち負けで終わる', { 本番: a, リプレイ: b }); t.ok((await state(page)).record.games === g, 'リプレイは戦績に数えん'); await shot(page, '結果_リプレイ', P.dev);
  await page.locator('.rs-b .btn', { hasText: 'もどる' }).click(); await page.waitForTimeout(200); return r.turn + 'ターン';
}

/* せってい。覚えとるか・2回押して消える・よその保存には触らん */
async function options(page, t) {
  await page.evaluate(() => localStorage.setItem('shioumon_creator_slots', '{"てすと":"1"}'));
  await go(page, 'せってい'); await at(page, 'opt'); await page.locator('.op-c .seg button', { hasText: '×2' }).click(); await page.locator('.op-c .tog', { hasText: 'ゆれと光' }).click(); await page.locator('.op-c .tog', { hasText: 'BGM' }).click();
  const nm = page.locator('.op-c input[type=text]'); await nm.fill('モリー<3'); await nm.blur(); await page.goBack(); await at(page, 'title'); await page.reload(); await page.waitForFunction(() => typeof StApp !== 'undefined' && StApp.ready);
  let d = await state(page); t.ok(d.opt.speed === 2 && d.opt.shake === false && d.opt.bgm === false && d.name === 'モリー<3', '変えたことが残る', { ...d.opt, name: d.name });
  await go(page, 'せってい'); await at(page, 'opt'); const wipe = page.locator('.op-c .btn.hot'); await wipe.click(); await page.waitForTimeout(100); d = await state(page); t.ok(d.name === 'モリー<3', '1回押しただけでは消えん'); await wipe.click(); await at(page, 'title'); d = await state(page);
  t.ok(d.name === '' && d.opt.shake === true && !d.record.games, '2回押したら、まっさらになる', d.name); t.ok(await page.evaluate(() => localStorage.getItem('shioumon_creator_slots')) === '{"てすと":"1"}', '制作ツールの保存には触らん'); return '';
}

/* 保存がこわれとっても・置き場がいっぱいでも、遊べる */
async function broken(page, t) {
  t.ok(await where(page) === 'title', 'こわれた保存でも、題名まで来る');
  await page.evaluate(() => { const put = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new DOMException('いっぱい', 'QuotaExceededError'); }; window.__put = put; });
  await go(page, 'すぐ対戦'); await at(page, 'battle'); await board(page); await weaken(page, 1); const r = await finish(page, t, 51); t.ok(/勝利|敗北|引き分け/.test(r.title), '保存できん端末でも、最後まで遊べる', r.title); return r.title.split('\n')[0];
}

const JOBS = [
  ...['phone', 'small', 'land', 'pc'].map(d => ({ name: '見て回る', dev: d, open: { store: save({}), fast: 3, file: true }, run: tour })),
  { name: 'シングル', dev: 'phone', open: { store: save({}) }, run: match('single', 11) },
  { name: 'ダブル', dev: 'pc', open: { store: save({}) }, run: match('double', 12) },
  { name: 'タッグ', dev: 'small', open: { store: save({}) }, run: match('tag', 13) },
  { name: '四つ巴', dev: 'land', open: { store: save({}) }, run: match('royal', 14) },
  { name: '渡しあい', dev: 'phone', open: { store: save({}) }, run: hotSeat },
  { name: '観戦', dev: 'pc', open: { store: save({ opt: { speed: 1.5 } }), fast: 4 }, run: watching },
  { name: 'チャレンジ', dev: 'phone', open: { store: save({}) }, run: challenge(false) },
  { name: '王者', dev: 'land', open: { store: save({ clear: { q1: 1, q2: 1, q3: 1, east: 1, west: 1, south: 1, north: 1 } }) }, run: challenge(true) },
  { name: '編成', dev: 'phone', open: { store: save({}), fast: 3 }, run: team },
  { name: 'リプレイ', dev: 'pc', open: { store: save({}) }, run: replay },
  { name: 'せってい', dev: 'small', open: { store: save({}), fast: 3 }, run: options },
  { name: 'こわれた保存', dev: 'phone', open: { file: true, store: { [KEY]: '{"v":1,"teams":[{"name":5,"mons":"x"},null],"opt":[],"clear":3,"record":null' } }, run: broken }
];

if (require.main !== module) return;
(async () => {
  if (!fs.existsSync(PAGE)) { console.error('× 先に node build.js。' + PAGE + ' が無い'); process.exit(1); }
  const L = JOBS.filter(j => !ONLY.length || ONLY.some(o => j.name.includes(o))), out = new Map(), T0 = Date.now();
  if (!L.length) { console.error('そんな段は無い: ' + ONLY.join(' ')); process.exit(1); }
  const line = L.slice(), run = async () => {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'], ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) });
    for (let j; (j = line.shift());) {
      const t = bench(j.name, j.dev), t0 = Date.now(); let P = null;
      try { P = await open(browser, j.dev, j.open || {}); const note = await j.run(P.page, t, P); t.note = note || ''; }
      catch (e) { t.ok(false, '途中で止まった', String(e.message).split('\n')[0]); if (P) await shot(P.page, 'NG_' + j.name, j.dev); }
      if (P) { t.ok(!P.errors.length, 'JSの失敗が無い', P.errors.slice(0, 2)); const odd = P.ask.filter(u => !/fonts\.(googleapis|gstatic)\.com/.test(u)); t.ok(!odd.length, '外へ取りに行くのは字の形だけ', odd); await P.ctx.close().catch(() => {}); }
      out.set(j, (t.lines.length ? '× ' : '○ ') + j.name + '（' + DEV[j.dev].name + '） ' + t.n + '件 ' + ((Date.now() - t0) / 1000).toFixed(1) + '秒' + (t.note ? '  ' + t.note : '') + (t.lines.length ? '\n' + t.lines.join('\n') : ''));
    }
    await browser.close();
  };
  await Promise.all(Array.from({ length: Math.min(L.length, Math.max(2, os.cpus().length)) }, run));
  for (const j of L) console.log(out.get(j));
  console.log(NG.length ? '\nNG ' + NG.length + '件' : '\n全部通った（' + ((Date.now() - T0) / 1000).toFixed(0) + '秒）');
  process.exit(NG.length ? 1 : 0);
})();

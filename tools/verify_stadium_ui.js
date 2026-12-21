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
    const st = t.st, me = W.session.me, box = document.querySelector('[data-screen=battle]'); if (!box || !me.length) return;
    const sides = new Set(me.map(i => st.seats[i].side)), foe = st.mons.filter(m => !sides.has(m.side)), own = st.mons.filter(m => sides.has(m.side));
    const text = box.innerText, ink = [...(W.ink.get('bt-cv') || new Map()).keys()], all = text + '\n' + ink.join('\n');
    /* 使うとらん技。同じ技を、もう見せた子や自分の子が持っとったら、その名前は出てよい */
    const known = new Set(own.flatMap(m => m.moves.map(x => x.name)).concat(foe.flatMap(m => m.moves.filter((x, i) => m.seen[i]).map(x => x.name))));
    for (const m of foe) m.moves.forEach((x, i) => { if (!m.seen[i] && !known.has(x.name) && all.includes(x.name)) bad.add('使うとらん技「' + x.name + '」が見えとる'); });
    /* 体力の数。「いま/満タン」の形で出てよいのは自分の子だけ */
    const max = new Set(own.map(m => m.maxHp));
    for (const x of all.matchAll(/(\d+)\s*\/\s*(\d+)/g)) if (+x[2] > 20 && !max.has(+x[2])) bad.add('相手の体力の数らしきもの「' + x[0] + '」');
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
async function open(browser, dev, o) {
  o = o || {};
  const D = DEV[dev], ctx = await browser.newContext({ viewport: { width: D.width, height: D.height }, deviceScaleFactor: D.dpr, hasTouch: !!D.touch, isMobile: !!D.touch, locale: 'ja-JP' });
  const ask = [], errors = [];
  await ctx.route(/^https?:/, r => { ask.push(r.request().url()); return /fonts\.(googleapis|gstatic)\.com/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: 'text/css', body: '' }) : r.abort(); });
  if (o.fast !== 1) await ctx.addInitScript(hurry, o.fast || 6); else await ctx.addInitScript(() => { window.__later = setTimeout.bind(window); });
  await ctx.addInitScript(watcher);
  if (o.store) await ctx.addInitScript(s => { for (const k in s) if (localStorage.getItem(k) == null) localStorage.setItem(k, s[k]); }, o.store);
  const page = await ctx.newPage(); page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message + ' ' + String(e.stack || '').split('\n').slice(1, 3).join(' ')));
  page.on('console', m => { if (m.type() === 'error') errors.push('C ' + m.text()); });
  page.on('dialog', d => { errors.push('ダイアログ「' + d.message() + '」'); d.dismiss(); });
  await page.goto('file://' + PAGE + (o.query || ''));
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
  const r = await page.evaluate(() => { const P = __p, W = __w; P.stop = true; return { did: P.did, bad: P.bad, turn: W.truth ? W.truth.st.turn : 0, win: W.truth ? W.truth.st.winner : null, title: (document.querySelector('.rs-t') || {}).innerText || '', ink: [...(W.ink.get('bt-cv') || new Map())] }; });
  t.ok(done, '決着まで行く', { turn: r.turn, did: r.did });
  t.ok(!r.bad.length, '見せん約束のものは出とらん', r.bad);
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

const JOBS = [
  ...['phone', 'small', 'land', 'pc'].map(d => ({ name: '見て回る', dev: d, open: { store: save({}), fast: 3 }, run: tour })),
  { name: 'シングル', dev: 'phone', open: { store: save({}) }, run: match('single', 11) },
  { name: 'ダブル', dev: 'pc', open: { store: save({}) }, run: match('double', 12) },
  { name: 'タッグ', dev: 'small', open: { store: save({}) }, run: match('tag', 13) },
  { name: '四つ巴', dev: 'land', open: { store: save({}) }, run: match('royal', 14) }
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

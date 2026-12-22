#!/usr/bin/env node
/* ============================================================
   四皇スタジアムの検査：みんなで遊ぶサーバーと、画面側の線

   本物のサーバー（server/arena.js）を空いとるポートに立てて、何人もつないで遊ばせる。ブラウザは要らん。
   時計だけは作り物に差し替える —— 45秒の時間切れを、45秒待たずに確かめるため。

     node tools/verify_stadium_net.js          … 全部
     node tools/verify_stadium_net.js 弾幕 時計 … 名前に当てはまる節だけ

   1つでも落ちたら終了コードが 1 になる。最後の1行が「何件通ったか」。Node 22 以上（WebSocket が組み込みの版）で動かす。
   ============================================================ */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');

if (typeof WebSocket === 'undefined') { console.error('この検査は Node 22 以上で動かしてください（いまは ' + process.version + '）'); process.exit(1); }

const ROOT = path.join(__dirname, '..');
const { startArena, checkPage, portOf } = require('../server/arena.js');
const { MAX } = require('../server/rooms.js');
const { Duel } = require('../server/duel.js');

/* ---------- 数える ---------- */
let good = 0; const bad = [], notes = [];
function ok(c, label, more) {
  if (c) good++;
  else { bad.push(label); console.log('    NG  ' + label + (more === undefined ? '' : '  → ' + (typeof more === 'string' ? more : JSON.stringify(more)).slice(0, 700))); }
  return !!c;
}
const same = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), label, { これが: a, こうなるはず: b });
const nap = ms => new Promise(r => setTimeout(r, ms));
/* 届くのを待つ長さ。ほかの仕事で重い機械でも誤って落ちんように、長めに待つ。1つでも落ちたあとは、もう長くは待たん */
const patience = () => (bad.length ? 4000 : 20000);

/* ---------- 作り物の時計 ---------- */
class Clock {
  constructor() { this.t = 1000; this.q = []; this.no = 0; }
  now() { return this.t; }
  setTimeout(f, ms) { const e = { at: this.t + Math.max(0, ms), f, no: ++this.no }; this.q.push(e); return e; }
  clearTimeout(e) { this.q = this.q.filter(x => x !== e); }
  go(sec) {
    const end = this.t + sec * 1000;
    for (;;) {
      const e = this.q.filter(x => x.at <= end).sort((a, b) => a.at - b.at || a.no - b.no)[0];
      if (!e) break;
      this.clearTimeout(e); this.t = Math.max(this.t, e.at); e.f();
    }
    this.t = end;
  }
}

/* ---------- つなぐ人 ---------- */
let A, S, clock, PORT, dir, serial = 0;
const crowd = new Set(), everyone = [], tokens = new Map();      // いまつながっとる人／これまで来た人みんな／証 → その証をもらった人
class Kid {
  constructor(name) { this.name = name; this.got = []; this.raw = []; this.bytes = 0; this.ears = new Set(); this.room = null; this.peeked = 0; this.base = 0; everyone.push(this); }
  async in(token, more) {
    const ws = this.ws = new WebSocket('ws://localhost:' + PORT + '/arena');
    this.down = null; this.gone = new Promise(r => ws.addEventListener('close', e => { this.down = { code: e.code, reason: e.reason }; crowd.delete(this); r(this.down); }));
    ws.addEventListener('message', e => this.hear(e.data));
    await new Promise((y, n) => { ws.addEventListener('open', y); ws.addEventListener('error', () => n(new Error(this.name + ' がつながらん'))); });
    crowd.add(this);
    const w = this.next('welcome');
    this.send({ t: 'hello', name: this.name, token, ...more });
    const m = await w; this.id = m.id; this.token = m.token; this.hi = m; tokens.set(m.token, (tokens.get(m.token) || new Set()).add(this));
    return this;
  }
  hear(text) {
    const m = JSON.parse(text);
    this.raw.push(text); this.got.push(m); this.bytes += Buffer.byteLength(text);
    if (m.t === 'room') this.room = m;
    if (m.t === 'match' && m.pack) this.base = this.got.length - 1;      // ここから今の試合。前の試合の同じ番号と取りちがえんように
    for (const f of [...this.ears]) f(m);
  }
  send(x) { this.ws.send(typeof x === 'string' ? x : JSON.stringify(x)); }
  /* これから届く t を待つ */
  next(t, test) {
    return new Promise((y, n) => {
      const f = m => { if (m.t !== t || test && !test(m)) return; clearTimeout(k); this.ears.delete(f); y(m); };
      const k = setTimeout(() => { this.ears.delete(f); n(new Error(this.name + ' に ' + t + ' が届かん（最後に届いたのは ' + this.got.slice(-3).map(m => m.t).join() + '）')); }, patience());
      this.ears.add(f);
    });
  }
  /* もう届いとるならそれ、まだなら待つ */
  async have(t, test) { return this.last(t, test) || this.next(t, test); }
  last(t, test) { return this.got.slice(this.base).findLast(m => m.t === t && (!test || test(m))); }
  /* ここまでに送った物が全部さばかれるのを待つ。サーバーは届いた順に返すけん、ping の返事が目印になる。
     ふだんは時計も少し進める（止めたままやと、頻度の上限にすぐ当たる）。秒きざみで見たい所では 0 を渡す */
  async sync(sec) { const c = ++serial, p = this.next('pong', m => m.c === c); clock.go(sec === undefined ? 0.5 : sec); this.send({ t: 'ping', c }); await p; }
  /* 送って、断られたらその中身を返す（通ったら null） */
  async ask(m) { const from = this.got.length; this.send(m); await this.sync(); return this.got.slice(from).find(x => x.t === 'err') || null; }
  since(n, t) { return this.got.slice(n).filter(m => !t || m.t === t); }
  async out() { if (this.ws && !this.down) { this.ws.close(); await this.gone; } }
}
const kids = async (...names) => Promise.all(names.map(n => new Kid(n).in()));
const allOut = () => Promise.all([...crowd].map(k => k.out()));
const room = code => A.arena.rooms.get(code);

/* ---------- 四皇モン ---------- */
/* 技の名前を1本ずつ変えとく。届いた文字の中に、まだ見えんはずの名前が混ざっとらんかを探せる */
const TYPE = () => Object.keys(S.TYPES);
/* 四皇モンも試合の種も、いつ走らせても同じにする（落ちた時に、もう一度同じことを起こせる）。ほかの顔ぶれで試すなら SEED=2 */
const SEED = +process.env.SEED || 1;
let made = SEED * 1000, dice = SEED * 1000;
/* 途中で終わると困る試合には hard を付ける。硬い子どうしなら、コストのルールを外せば16番より前には終わらんし、倒れる子はちゃんと出る */
function mon(o, hard) {
  const no = ++made, ty = TYPE(), h = (k, a, b) => a + Math.floor(S.hash3(no, k, 7) * (b - a + 1)), [atk, def, hp] = hard ? [[30, 60], [80, 100], [85, 100]] : [[50, 95], [20, 60], [20, 60]];
  const d = S.StParty.fromMaker({ name: 'モン' + no, types: [ty[h(1, 0, ty.length - 1)], null], stats: { atk: h(2, ...atk), def: h(3, ...def), hp: h(4, ...hp), spd: h(5, 10, 95), eva: h(6, 5, 40), int: h(7, 10, 95) }, per: { aggr: h(8, 0, 99), caut: 40, loyal: 60, self: 20 } }, { uid: 'saved:モン' + no, style: S.StCfg.STYLES[1 + no % (S.StCfg.STYLES.length - 1)].k });
  const m = JSON.parse(JSON.stringify(d));
  m.moves.forEach((v, i) => { v.name = '秘技' + no + 'の' + i; });
  return Object.assign(m, o);
}
const team = (n, hard) => Array.from({ length: n }, () => mon(null, hard));
const LONG = { cost: false };                  // 長く続けたい試合の決まり。setUp は、これが付いとったら硬い子を持たせる

/* 部屋を作って、席について、準備まで。players[0] が部屋主。見せ合いは、書いた時だけ（ほかの節を短くするため） */
async function setUp(players, opt, watchers) {
  const [host, ...rest] = players, r = host.next('room');
  host.send({ t: 'make', opt: { show: false, ...opt } }); const code = (await r).code;
  for (const p of rest.concat(watchers || [])) { const e = await p.ask({ t: 'join', code }); if (e) throw new Error('入れん: ' + e.msg); }
  for (let i = 0; i < players.length; i++) {
    const p = players[i], o = host.room.opt; p.team = team(o.show ? S.StCfg.FORMATS[o.fmt].maxMons : o.mons, !o.cost);
    for (const m of [{ t: 'sit', seat: i }, { t: 'team', mons: p.team }, { t: 'ready', on: true }]) { const e = await p.ask(m); if (e) throw new Error(p.name + ' ' + m.t + ': ' + e.msg); }
    p.seat = i;
  }
  await host.sync();
  return code;
}
/* 見せ合いを済ませる。並べたとおりやと選んだか分からんけん、くじで決める */
async function pickAll(players) {
  for (const k of players) {
    const p = await k.have('pick'), r = new S.RNG(made * 31 + p.me + 1), bag = p.mine.map((m, i) => i);
    k.order = Array.from({ length: p.n }, () => bag.splice(r.int(0, bag.length - 1), 1)[0]);
    const e = await k.ask({ t: 'pick', order: k.order }); if (e) throw new Error(k.name + ' の選出: ' + e.msg);
  }
}
/* 選出の顔ぶれだけ抜いた盤。リプレイは答え合わせやけん、顔ぶれは付いてこん */
const bare = v => ({ ...v, seats: v.seats.map(s => ({ ...s, roster: null })) });
/* 自分に見えとる盤だけを見て、次の手を決める */
function choose(view, seat, n) {
  const o = { level: 1, rng: new S.RNG(n * 977 + seat * 31 + 5), memo: {} };
  return (view.phase === 'replace' ? S.StAI.replace(view, seat, o) : S.StAI.choose(view, seat, o)).cmd;
}

/* この人に見せてはいかん物が、届いた文字の中に無いか。審判の今の盤と突き合わせる */
function leaks(k, mt, eye) {
  const out = [], side = eye === undefined ? -1 : mt.st.seats[eye].side;
  /* 結果だけは別。決着がついたあとの答え合わせやけん、全部入っとって正しい */
  for (const text of k.raw.slice(k.peeked).filter(x => !x.startsWith('{"t":"result"'))) {
    const at = '（' + JSON.parse(text).t + '）';
    for (const m of mt.st.mons) if (m.side !== side) mt.defs[m.id].moves.forEach((v, i) => { if (!m.seen[i] && text.includes('"' + v.name + '"')) out.push('まだ使っとらん技 ' + v.name + at); });
    if (text.includes('"seed":' + mt.seed) || text.includes('"rng"')) out.push('試合の種' + at);
    /* 選んで出してきた子が誰かは、出てくるまで言わん。見せ合いの顔ぶれ（roster）には全員の名前があって当たり前やけん、そこだけ外して見る */
    const shy = mt.st.mons.filter(m => m.side !== side && !m.met && mt.st.seats[m.seat].roster && !mt.over), x = shy.length ? JSON.parse(text) : {};
    if (x.view) { x.view.seats = 0; if (x.pack) x.pack.seats = 0; const rest = JSON.stringify(x); for (const m of shy) if (new RegExp(m.name + '(?!\\d)').test(rest)) out.push('まだ出てきとらん子 ' + m.name + at); }
  }
  k.peeked = k.raw.length;
  for (const m of k.got.slice(-6)) for (const x of (m.view ? m.view.mons.map((q, i) => [q, i]) : []).concat(m.pack ? m.pack.mons.map((q, i) => [q, i]) : []))
    if (mt.st.mons[x[1]].side !== side && (x[0].stats || x[0].per || x[0].style)) out.push('能力の数字か育て方 ' + x[0].name);
  return [...new Set(out)];
}

/* 1試合を最後まで。毎ターン、全員に届いた盤が審判の盤と同じかを見る。
   o.at(n, mt) … n番目が全員に届いた時に割り込む */
async function play(code, players, watchers, o) {
  o = o || {};
  await players[0].sync();
  const mt = room(code).duel.mt, all = players.concat(watchers), eye = k => (players.includes(k) ? k.seat : undefined);
  let wrong = 0, leak = [], n = 1, open = 0;
  for (; n < 400; n++) {
    await Promise.all(all.map(k => k.have('batch', b => b.n === n)));
    for (const k of all) {
      const b = k.last('batch', m => m.n === n);
      if (JSON.stringify(b.view) !== JSON.stringify(mt.view(eye(k)))) wrong++;
      leak = leak.concat(leaks(k, mt, eye(k)).map(x => k.name + ': ' + x));
    }
    if (mt.over) break;
    if (o.at) await o.at(n, mt);
    if (o.stop && o.stop(n, mt)) return { mt, n };
    const need = mt.waiting();
    for (const k of all) k.send({ t: 'seen', n });
    const movers = players.filter(k => need.includes(k.seat));
    for (const k of movers) {
      const from = all.map(x => x.got.length), view = k.last('batch').view;
      const e = await k.ask({ t: 'cmd', n, seat: k.seat, cmd: choose(view, k.seat, n) });
      if (e) ok(false, code + ' ' + k.name + ' の手が断られた', e);
      /* 1人が決めた時に、ほかの人へ届くのは「まだの席」だけ */
      if (k !== movers[movers.length - 1]) { await all[0].sync(); all.forEach((x, i) => { for (const m of x.since(from[i])) if (!(['pong', 'wait'].includes(m.t)) || m.t === 'wait' && Object.keys(m).sort().join() !== 'left,n,seats,t') open++; }); }
    }
  }
  const last = await Promise.all(all.map(k => k.have('result', r => r.n === n)));
  ok(wrong === 0, code + ' 届いた盤が、全員・全ターン、審判と同じ', wrong + '回ちがった');
  ok(leak.length === 0, code + ' 見えんはずの物が、通信の中に無い', [...new Set(leak)].slice(0, 6));
  ok(open === 0, code + ' 全員の手がそろうまで、届くのは「まだの席」だけ', open + '回');
  ok(new Set(last.map(r => JSON.stringify({ ...r, hits: 0 }))).size === 1, code + ' 結果は全員に同じものが届く');
  ok(last[0].win === mt.st.winner && last[0].why === mt.st.why, code + ' 勝ち負けが審判と同じ', last[0].win + ' ' + last[0].why);
  /* 結果だけから、まったく同じ試合を組み立て直せるか */
  const pack = all[all.length - 1].last('match', m => m.pack).pack, r = last[0];
  const sides = pack.sides.map(s => ({ name: s.name, seats: pack.seats.filter(p => p.side === s.id).map(p => ({ name: p.name, cpu: 0, mons: p.mons.map(i => ({ ...r.mons[i], look: pack.mons[i].look })) })) }));
  const re = new S.StMatch({ fmt: pack.fmt, seed: r.seed, rule: r.rule, sides }); re.start(); for (const x of r.log) re.feed(x);
  same(bare(re.view('all')), bare(mt.view('all')), code + ' 結果の種と記録から、同じ試合が再生できる');
  return { mt, n, r };
}

/* ---------- 画面側（src/stadium/net.js）を、ブラウザ無しで動かす ---------- */
const till = async (f, label) => { for (const end = performance.now() + patience(); performance.now() < end;) { const v = f(); if (v) return v; await nap(5); } ok(false, label + '（待っても来ん）'); return null; };
const FAST = 5, slips = [];                    // 画面側の時間は5倍で流す（つなぎ直しの間などを短くするため）／slips: net.js の中で転んだ記録
/* 1枚のタブ。sessionStorage と、画面の出し入れだけ作り物。store を渡せば「読み直した同じタブ」になる */
function tab(o) {
  o = o || {};
  const src = tab.src = tab.src || ['local.js', 'net.js'].map(f => fs.readFileSync(path.join(ROOT, 'src', 'stadium', f), 'utf8')).join('\n');
  const port = o.port || PORT, doc = Object.assign(new EventTarget(), { hidden: false }), win = new EventTarget(), store = o.store || new Map(), k = o.channel ? 1 : FAST;
  let slept = 0;
  const env = {
    StMatch: S.StMatch, StEngine: S.StEngine, document: doc, window: win, BroadcastChannel: o.channel ? BroadcastChannel : undefined,
    location: { protocol: 'http:', host: 'localhost:' + port, hostname: 'localhost', origin: 'http://localhost:' + port },
    sessionStorage: { getItem: x => (store.has(x) ? store.get(x) : null), setItem: (x, v) => store.set(x, String(v)), removeItem: x => store.delete(x) },
    fetch: (u, q) => fetch(new URL(u, 'http://localhost:' + port + '/'), q), performance: { now: () => performance.now() * k + slept },
    setTimeout: (f, ms, ...a) => setTimeout(f, ms / k, ...a), setInterval: (f, ms) => setInterval(f, ms / k),
    console: { ...console, error: (...a) => slips.push(a.map(x => (x && x.stack) || String(x)).join(' ')) }
  };
  return { ...new Function(...Object.keys(env), src + '\nreturn { StNet, StLocal };')(...Object.values(env)), doc, win, store, sleep(ms) { slept += ms; } };
}
/* 対戦画面の代わり（ui_battle.js と同じ順で口を使う）。用意に少しかかって、演出を見て、自分に見えとる盤だけで手を決める */
function screen(ses, o) {
  const s = { ses, n: 0, batches: [], over: null, errs: [], says: [] };
  const act = () => {
    if (o && o.idle || ses.view.phase === 'over') return;
    for (const seat of ses.me) if (S.StEngine.needs(ses.view).includes(seat)) { const r = ses.submit(seat, choose(ses.view, seat, ses.n)); if (!r.ok) s.errs.push(r.msg); }
  };
  const see = n => { s.n = n; ses.seen(n); act(); };
  s.off = [ses.on('batch', b => { s.batches.push(b); setTimeout(() => see(b.n), 2); }), ses.on('over', v => { s.over = v; }), ses.on('err', e => s.errs.push(e.code + ' ' + e.msg)), ses.on('say', m => s.says.push(m))];
  setTimeout(() => { const live = ses.live; ses.start(); if (live) see(ses.n); }, o && o.slow || 5);
  return s;
}

/* ============================================================
   検査
   ============================================================ */
const TESTS = {
  async 'シングル：2人と観客3人で最後まで'() {
    const [a, b, x, y, z] = await kids('あか', 'あお', 'かん1', 'かん2', 'かん3'), code = await setUp([a, b], { fmt: 'single', show: true }, [x, y, z]);
    same(a.room.seats.map(s => s.who && s.who.name), ['あか', 'あお'], '席に2人の名前が出る');
    ok(a.room.seats[1].team.length === 6 && a.room.seats[1].team[0].name === b.team[0].name && a.room.seats[1].team[0].cost > 0, '相手の顔ぶれ（名前・タイプ・コスト）が部屋で見える');
    same([...new Set(a.got.concat(x.got).filter(m => m.t === 'room').flatMap(m => m.seats.flatMap(s => (s.team || []).flatMap(q => Object.keys(q)))))].sort(), ['cost', 'name', 'types'], '部屋で見えるのはそれだけ。育て方・能力・技は、まだ誰にも言わん');
    ok(!x.raw.join('').includes('秘技'), '部屋に居るあいだ、技の名前はどこにも出ない');
    ok(await x.ask({ t: 'bet', side: 0 }) && true, '始まる前の予想は断られる');
    a.send({ t: 'start' }); await pickAll([a, b]);
    const m = await Promise.all([a, b, x, y, z].map(k => k.have('match')));
    same(m.map(q => q.me), [[0], [1], [], [], []], '動かせる席は本人にだけ付く');
    ok(m.every(q => q.live === false && q.n === 0), '最初から居る人は live でない');
    same(m[0].pack.mons.map(d => !!d.hid), [false, false, false, true, true, true], '赤の持ち物では、相手の子だけ隠れとる');
    same(m[0].pack.mons.map(d => d.name), a.order.map(i => a.team[i].name).concat(b.team[b.order[0]].name, '？？？', '？？？'), '選んだ順に並ぶ。相手は、先頭の子のほかは誰か分からん');
    ok(m[2].pack.mons.every(d => d.hid) && JSON.stringify(m[2].pack) === JSON.stringify(m[4].pack), '観客には両方隠れとって、3人とも同じもの');
    await x.ask({ t: 'bet', side: 0 }); await y.ask({ t: 'bet', side: 1 }); await z.ask({ t: 'bet', side: 1 }); await z.ask({ t: 'bet', side: 0 });
    same((({ open, n, mine }) => ({ open, n, mine }))(y.got.findLast(q => q.t === 'bets')), { open: true, n: [2, 1], mine: 1 }, '予想の人数がみんなに見えて、気が変わったら選び直せる');
    const e1 = await a.ask({ t: 'bet', side: 0 }); ok(e1 && e1.code === 'not_now', '戦っている人は予想できない', e1);
    let late = null;
    const { r } = await play(code, [a, b], [x, y, z], { at: async n => { if (n === 2) late = await x.ask({ t: 'bet', side: 1 }); } });
    ok(late && late.code === 'late', '1ターン目がすんだら予想は締め切り', late);
    const hit = r.hits.map(h => h.name + h.ok).sort();
    same(hit, [['かん1', 0], ['かん2', 1], ['かん3', 0]].map(([k, s]) => k + (s === r.win)).sort(), '予想の当たりはずれ');
    await a.sync();
    ok(a.room.state === 'result' && a.room.people.filter(p => p.hit).length === r.hits.filter(h => h.ok).length, '部屋の名簿に、当たった数が付く');
    ok(!(await a.ask({ t: 'again' })) && a.room.state === 'lobby' && a.room.seats.every(s => s.who && !s.ready), '部屋にもどると席はそのまま、準備だけやり直し');
  },

  async 'ダブル・タッグ4人・四つ巴4人'() {
    const L = await kids('いち', 'に', 'さん', 'よん', 'みるひと');
    for (const [fmt, n] of [['double', 2], ['tag', 4], ['royal', 4]]) {
      const P = L.slice(0, n), code = await setUp(P, { fmt, show: true }, [L[4]]);
      P[0].send({ t: 'start' }); await pickAll(P);
      const m = await P[1].have('match', x => x.g.startsWith(code));
      same(m.me, [1], fmt + ' 2人目が動かすのは2番目の席');
      if (fmt === 'tag') { same(m.pack.sides.map(s => s.name), ['赤チーム', '青チーム'], 'タッグの陣営の名前'); same(m.pack.mons.map(d => !!d.hid), [0, 0, 0, 0, 1, 1, 1, 1].map(Boolean), 'タッグは相棒の手の内まで見える'); }
      await play(code, P, [L[4]]);
      await Promise.all(P.concat(L[4]).map(k => k.ask({ t: 'leave' })));
      ok(!room(code), fmt + ' 全員出たら部屋は片付く');
    }
  },

  async '途中参加と、もどってきた人'() {
    const [a, b] = await kids('あか', 'あお'), code = await setUp([a, b], { fmt: 'single', ...LONG });
    a.send({ t: 'start' });
    let c, thief;
    const { mt, n } = await play(code, [a, b], [], { stop: (n, mt) => n >= 4 && mt.st.phase === 'command' });
    [c] = await kids('おくれて');
    await c.ask({ t: 'join', code });
    const m = c.got.find(x => x.t === 'match');
    ok(m && m.live === true && m.n === n && m.me.length === 0, '途中から来た人には、いまの番号と live が付く', m && { n: m.n, live: m.live });
    same(m.view, mt.view(undefined), '途中から来た人の盤も審判と同じ');
    same(m.pack.mons.map((d, i) => d.moves.map((v, k) => !v.hid === mt.st.mons[i].seen[k])).flat().every(Boolean), true, '途中から来た人には、もう使われた技だけが見える');
    ok(c.got.some(x => x.t === 'wait' && x.n === n) && c.got.some(x => x.t === 'bets'), '残りの席と予想も届く');

    /* 青の線が切れる。証を持って戻れば席はそのまま */
    const at = b.got.length, was = b.id; b.ws.close(); await b.gone; await a.sync();
    ok(a.room.seats[1].who && a.room.seats[1].who.on === false, '切れた人の席は残って、切れたと分かる');
    [thief] = await kids('あお');
    await thief.ask({ t: 'join', code });
    ok(thief.room.people.find(p => p.id === thief.id).name === 'あお2', '同じ名前の人には番号が付く', thief.room.people.map(p => p.name));
    for (const [q, re] of [[{ t: 'sit', seat: 1 }, 'not_now'], [{ t: 'cmd', n, seat: 1, cmd: choose(mt.view(1), 1, n) }, 'not_yours'], [{ t: 'undo', n, seat: 1 }, 'not_yours'], [{ t: 'giveup', seat: 1 }, 'not_yours']]) {
      const e = await thief.ask(q); ok(e && e.code === re, '別の人は ' + q.t + ' で他人の席を動かせない', e);
    }
    ok(!mt.cmds[1] && !mt.over, '他人の席には何も入っとらん');
    const fake = await new Kid('にせもの').in('x'.repeat(24)); ok(!fake.hi.back && fake.id !== was && fake.token !== 'x'.repeat(24), '知らん証では、別の新しい人になるだけ');

    await b.in(b.token, { g: m.g, n });
    ok(b.hi.back === true && b.id === was && b.hi.room === code, '同じ証で戻ると、同じ人・同じ部屋');
    await b.sync();
    const back = b.since(at);
    ok(!back.some(x => x.t === 'match') && back.some(x => x.t === 'me' && x.me[0] === 1) && back.some(x => x.t === 'wait'), '進んどらんかったら、絵を送り直さずに続きから', back.map(x => x.t));
    ok(!(await b.ask({ t: 'cmd', n, seat: 1, cmd: choose(mt.view(1), 1, n) })) && !!mt.cmds[1], '戻った人はそのまま手を決められる');

    /* 1つ遅れて戻る・何番も遅れて戻る・画面を作り直して戻る */
    b.ws.close(); await b.gone;
    await a.ask({ t: 'cmd', n, seat: 0, cmd: choose(mt.view(0), 0, n) });
    const i1 = b.got.length; await b.in(b.token, { g: m.g, n }); await b.sync();
    const one = b.since(i1).find(x => x.t === 'batch'); ok(one && one.n === n + 1 && one.ev.length > 0 && JSON.stringify(one.view) === JSON.stringify(mt.view(1)), '1つ遅れただけなら、演出ごと届く');
    const i2 = b.got.length; b.ws.close(); await b.gone; await b.in(b.token, { g: m.g, n: n - 2 }); await b.sync();
    const lite = b.since(i2).find(x => x.t === 'match'); ok(lite && !lite.pack && lite.n === mt.n && Array.isArray(lite.fresh), '何番も遅れとったら、いまの盤だけ（絵は送り直さん）');
    const bag = JSON.parse(JSON.stringify(b.got.find(x => x.t === 'match').pack)); for (const x of b.got) if (x.t === 'batch' && x.n <= n - 2) S.StMatch.reveal(bag, x.fresh);
    S.StMatch.reveal(bag, lite.fresh); same(bag.mons.map(d => d.moves.map(v => !v.hid)), mt.pack(1).mons.map(d => d.moves.map(v => !v.hid)), 'その時、見のがした「初めての技」も付いてくる');
    const i3 = b.got.length; b.ws.close(); await b.gone; await b.in(b.token); await b.sync();
    const full = b.since(i3).find(x => x.t === 'match'); ok(full && full.pack && full.live && full.me[0] === 1, '画面を開き直した人には、絵も含めて全部');

    /* 同じ証で2つ目の画面 */
    const twin = await new Kid('あお').in(b.token), d = await b.gone;
    ok(twin.id === was && d.code === 4001, '同じ証の新しい画面が来たら、古いほうが閉じる', d);
    await allOut();
  },

  async '時計：時間切れ・切れた人・誰も居らん時'() {
    const [a, b] = await kids('あか', 'あお'), code = await setUp([a, b], { fmt: 'single', timer: 45, ...LONG });
    a.send({ t: 'start' });
    await Promise.all([a, b].map(k => k.have('batch', x => x.n === 1)));
    const d = room(code).duel, mt = d.mt, waits = k => k.got.filter(m => m.t === 'wait' && m.left != null && m.n === mt.n);
    const act = async k => { const seat = k === a ? 0 : 1; if (mt.waiting().includes(seat)) { const e = await k.ask({ t: 'cmd', n: mt.n, seat, cmd: choose(mt.view(seat), seat, mt.n) }); if (e) ok(false, k.name + 'の手', e); } };
    clock.go(24.9); await a.sync(0); ok(waits(a).length === 0, '見終わった知らせが無いうちは、25秒まで待つ');
    clock.go(0.2); await a.sync(0); const w = waits(a)[0]; ok(w && w.left === 45 && w.seats.length === 2, '25秒たったら、持ち時間45秒を数え始める', w);
    clock.go(44.8); await a.sync(0); ok(mt.n === 1, '45秒たつまでは進まない');
    clock.go(0.3); const t2 = await a.have('batch', x => x.n === 2);
    same(t2.auto, [0, 1], '時間切れの2人ぶんは、四皇モンが自分で動く');
    ok(t2.think && t2.think[0] && t2.think[1], 'その時の考えが、内訳つきで届く');
    /* 赤は毎回決める。青は、演出は見とるのに何も選ばん */
    for (let i = 0; i < 12 && d.strike[1] < 3 && !mt.over; i++) {
      const n = mt.n; for (const k of [a, b]) k.send({ t: 'seen', n }); await b.sync(); await act(a);
      if (mt.n === n) { clock.go(44); await a.sync(0); ok(mt.n === n && !mt.over, n + '番目：45秒たつまでは青を待つ'); clock.go(2); }
      await a.have('batch', x => x.n === n + 1);
    }
    ok(d.strike[1] === 3 && !mt.over, '3回続けて時間切れになった', { strike: d.strike, over: mt.over });
    while (!mt.over && !mt.waiting().includes(1)) { a.send({ t: 'seen', n: mt.n }); await a.sync(); await act(a); }
    a.send({ t: 'seen', n: mt.n }); await a.sync(0);
    ok(waits(a).length > 0, 'もう居らん人の「見終わった」は待たない');
    await act(a); const w5 = waits(a).pop(); ok(w5.left <= 5 && w5.left > 3, 'その人の持ち時間は5秒', w5);
    await b.ask({ t: 'say', text: 'もどった' });
    const w10 = waits(a).pop(); ok(w10.left >= 9 && w10.left <= 10 && d.strike[1] === 0, 'コメントを打てば「居る」と分かって、時間がもどる', w10);

    /* 線が切れた人：3秒で知らせて、残り時間は戻った時に少し足す */
    b.ws.close(); await b.gone; await a.sync(0); clock.go(2.8); await a.sync(0);
    const lostSay = () => a.got.some(m => m.t === 'say' && m.sys && m.text.includes('あお') && m.text.includes('切れました'));
    ok(!lostSay(), '一瞬切れただけなら騒がない'); clock.go(0.4); await a.sync(0); ok(lostSay(), '3秒もどらんかったら、みんなに知らされる');
    clock.go(4); await b.in(b.token, { g: d.game, n: mt.n }); await b.sync(0);
    ok(waits(b).pop().left > 9, '戻った時に残りがわずかでも、10秒はもらえる', waits(b).pop());
    clock.go(8); b.ws.close(); await b.gone; await b.in(b.token, { g: d.game, n: mt.n }); await b.sync(0);
    ok(waits(b).pop().left < 3, '切っては戻るをくり返しても、同じターンには1回しか足さない', waits(b).pop());

    /* 全員切れたら止まる。戻ったら続きから */
    const off = async () => { for (let i = 0; i < 100 && [...room(code).people.values()].some(p => p.on); i++) await nap(5); };
    const stop = mt.n; for (const k of [a, b]) { k.ws.close(); await k.gone; } await off();
    clock.go(280); ok(mt.n === stop && !!room(code), '全員の線が切れとるあいだ、試合は進まない');
    await a.in(a.token, { g: d.game, n: stop }); await a.sync(); ok(a.hi.back && room(code).duel === d && !mt.over, '5分近くたって戻っても、試合はそのまま');
    a.ws.close(); await a.gone; await off();
    clock.go(599); ok(!!room(code), '10分たつまでは部屋を残す'); clock.go(2); ok(!room(code), '全員切れたまま10分たった部屋は片付く');
  },

  async '見せ合いと選出'() {
    const [a, b, w] = await kids('あか', 'あお', 'みるひと'), all = [a, b, w], code = await setUp([a, b], { fmt: 'single', show: true }, [w]), r = room(code);
    const now = k => k.last('pick'), names = (k, L) => L.map(i => k.team[i].name);
    /* その人の手元に届いた物だけから分かる、出とる子の名前 */
    const known = k => { const q = JSON.parse(JSON.stringify(k.last('match').pack)); for (const x of k.got.slice(k.base)) if (x.t === 'batch') S.StMatch.reveal(q, x.fresh); return q.mons.map(d => d.name); };
    await a.ask({ t: 'start' }); await b.sync(); await w.sync();
    ok(a.room.state === 'pick' && all.every(k => { const p = now(k); return p.n === 3 && p.slots === 1 && p.total === 40 && p.left === 40; }), '始めると、まず見せ合い。40秒で3体えらぶ', { state: a.room.state, n: now(a).n, left: now(a).left });
    same(all.map(k => now(k).me), [0, 1, -1], '選べるのは席の人だけ');
    ok([a, b].every(k => now(k).mine.length === 6 && now(k).mine.every((m, i) => m.name === k.team[i].name && m.stats && m.style && m.moves[0].name)) && now(w).mine === null, '自分の手持ちだけ、能力と技まで見える');
    same([...new Set(all.flatMap(k => now(k).seats.flatMap(s => s.mons.flatMap(m => Object.keys(m)))))].sort(), ['cost', 'name', 'types'], '相手の札にあるのは、名前・タイプ・コストだけ');
    const wrong = [undefined, null, 'abc', [], [0, 1], [0, 1, 2, 3], [0, 0, 1], [0, 1, 6], [0, 1, -1], [0, 1, 1.5], ['0', '1', '2'], { length: 3 }, [0, 1, null], [[0], 1, 2]], said = [];
    for (const order of wrong) { clock.go(0.6); const e = await a.ask({ t: 'pick', order }); said.push(e && e.code === 'bad' && e.msg.includes('3体')); }
    ok(said.every(Boolean) && !r.draft.order[0], '変な選び方は、断られて何も決まらない', said);
    const no = await w.ask({ t: 'pick', order: [0, 1, 2] }); ok(no && no.code === 'not_yours', '観客は選べない', no);
    for (const q of [{ t: 'start' }, { t: 'again' }, { t: 'opt', opt: { fmt: 'royal' } }, { t: 'cpu', seat: 1, level: 1 }, { t: 'ready', on: false }, { t: 'sit', seat: 1 }, { t: 'cheer', side: 0 }, { t: 'cmd', n: 1, seat: 0, cmd: {} }, { t: 'giveup', seat: 0 }]) { clock.go(0.6); const e = await a.ask(q); ok(e && e.code === 'not_now' && r.state === 'pick', '選んでいるあいだ、' + q.t + ' はできない', e); }

    /* 決めた。みんなに分かるのは「どの席が決めたか」だけ */
    const from = all.map(k => k.raw.length);
    ok(!(await a.ask({ t: 'pick', order: [5, 3, 1] })) && !(await a.ask({ t: 'pick', order: [4, 2, 0] })), '全員がそろうまでは、選び直せる'); await b.sync(); await w.sync();
    const told = all.flatMap((k, i) => k.raw.slice(from[i])).filter(t => !t.startsWith('{"t":"pong"'));
    same([...new Set(told.map(t => Object.keys(JSON.parse(t)).sort().join() + JSON.stringify(JSON.parse(t).seats)))], ['left,seats,t[0]'], 'みんなに届くのは「決まった席」だけ。だれを選んだかは、どこにも入っとらん');
    const [late] = await kids('おくれて'); await late.ask({ t: 'join', code });
    same([now(late).me, now(late).mine, now(late).seats.map(s => s.done)], [-1, null, [true, false]], '途中から来た人にも、見せ合いが見える');
    a.ws.close(); await a.gone; await a.in(a.token); await a.sync();
    same([now(a).me, now(a).order, now(a).mine.length], [0, [4, 2, 0], 6], '切れて戻っても、決めた順はそのまま');
    ok(!JSON.stringify(late.got).includes('"order":[') && !JSON.stringify(b.got).includes('"order":['), '決めた順は、本人にしか返さん');
    await b.ask({ t: 'pick', order: [1, 0, 5] }); const mt = r.duel.mt;
    same(mt.defs.map(d => d.name), names(a, [4, 2, 0]).concat(names(b, [1, 0, 5])), '全員そろったら、選んだ順で始まる');
    await late.have('match'); same(late.last('match').pack.mons.map(d => d.name), [names(a, [4])[0], '？？？', '？？？', names(b, [1])[0], '？？？', '？？？'], '観客にも、控えがだれかは分からん');
    ok(late.last('match').pack.seats.every((s, i) => s.roster.map(x => x.name).join() === [a, b][i].team.map(x => x.name).join()), '見せ合いの顔ぶれは、試合のあいだも見返せる');
    await play(code, [a, b], [w, late]);
    same([known(a), known(late)], [mt.defs, mt.defs].map(L => L.map(d => d.name)), '決着がついたら、出てこんかった子もだれやったか分かる');

    /* 時間切れ。決めんかった席は、並べた順の先頭から */
    const next = async () => { await a.ask({ t: 'again' }); for (const k of [a, b]) await k.ask({ t: 'ready', on: true }); const e = await a.ask({ t: 'start' }); if (e) throw new Error(e.msg); };
    await next(); await b.ask({ t: 'pick', order: [3, 2, 1] }); await a.sync(0); clock.go(38); await a.sync(0); ok(r.state === 'pick', '40秒たつまでは待つ'); clock.go(2); await a.sync(0);
    same([r.state].concat(r.duel ? r.duel.mt.defs.map(d => d.name) : []), ['battle'].concat(names(a, [0, 1, 2]), names(b, [3, 2, 1])), '40秒たったら始まる。決めんかった席は、先頭の3体が出る');
    const e = await a.ask({ t: 'pick', order: [5, 4, 3] }); ok(e && e.code === 'late', '始まったあとに選んでも遅い', e);
    const half = r.duel.mt; ok(known(w).filter(x => x === '？？？').length === 4, '始まったばかりなら、観客に見えとるのは先頭の2体だけ', known(w)); await a.ask({ t: 'giveup', seat: 0 }); await w.sync();
    same([half.over, known(w), known(b)], [true, half.defs.map(d => d.name), half.defs.map(d => d.name)], '降参ですぐ終わっても、だれが来とったか分かる');
    /* 誰もおらんあいだは数えん */
    await next();
    for (const k of [a, b, w, late]) { k.ws.close(); await k.gone; } for (let i = 0; i < 100 && [...r.people.values()].some(p => p.on); i++) await nap(5);
    clock.go(120); ok(r.state === 'pick', '全員の線が切れとるあいだは、時間を数えない'); await a.in(a.token); await b.in(b.token); await a.sync(0); ok(now(a).left > 39, '戻ってきたら、はじめから40秒', now(a).left);
    /* 選んどる最中に人が居らんくなったら、部屋にもどる */
    await b.ask({ t: 'stand' }); await a.sync(); ok(r.state === 'lobby' && !r.draft && a.got.some(m => m.sys && m.text.includes('あおさんが席を立った')) && a.room.seats[0].ready && a.room.seats[1].who === null, '選んどる最中に席を立ったら、部屋にもどる。残った人の準備はそのまま', a.room.seats);
    await a.ask({ t: 'opt', opt: { fmt: 'royal' } }); await b.ask({ t: 'sit', seat: 1 }); for (const k of [a, b]) await k.ask({ t: 'ready', on: true });
    const roster = S.StAI.roster, asked = []; S.StAI.roster = q => { const o = roster(q); asked.push({ q, o }); return o; }; await a.ask({ t: 'start' }); S.StAI.roster = roster;
    same([now(a).n, now(a).mine.length, now(a).seats.map(s => [s.mons.length, s.done])], [2, 3, [[3, false], [3, false], [3, true], [3, true]]], '四つ巴は3体から2体。空席のCPUは、もう決めとる');
    ok(asked.length === 2 && asked.every((x, i) => x.o.order.length === 2 && String(r.draft.order[2 + i]) === String(x.o.order) && x.q.mine === r.draft.list[2 + i].mons && x.q.foes.length === 9 && x.q.cost === r.opt.cost), 'CPUも、相手の顔ぶれと部屋の決まりを見て自分で選ぶ', r.draft.order);
    same([...new Set(asked.flatMap(x => x.q.foes.flatMap(f => Object.keys(f))))].sort(), ['cost', 'name', 'types'], 'CPUに見えとる物も、人と同じで名前・タイプ・コストだけ');
    ok(r.draft.list.slice(2).some(l => l.mons.some(m => m.style)) && now(a).seats.every(s => s.mons.every(m => Object.keys(m).every(k => ['name', 'types', 'cost', 'art', 'pic'].includes(k)))), 'CPUも育てて出してくる。どう育てたかは、札には出らん', r.draft.list.slice(2).map(l => l.mons.map(m => m.style)));
    await b.ask({ t: 'leave' }); await a.sync(); ok(r.state === 'lobby' && a.room.seats.slice(1).every(s => !s.who && s.cpu === null), '選んどる最中に部屋を出たら、部屋にもどる。空席を埋めとったCPUも帰る', a.room.seats);
    /* 1体しか持っとらん人には、足りんぶんを貸す */
    await a.ask({ t: 'opt', opt: { fmt: 'double' } }); await a.ask({ t: 'team', mons: a.team.slice(0, 1) }); await a.ask({ t: 'start' });
    ok(now(a).slots === 2 && now(a).mine.length === 4 && now(a).mine[0].name === a.team[0].name && now(a).seats[1].mons.length === 6, '1体しか連れてこんかった人には、足りんぶんを貸す', now(a).mine.map(m => m.name));
  },

  async 'CPUどうしの観戦会'() {
    const [a, b] = await kids('あか', 'みるひと'), r = a.next('room'); a.send({ t: 'make', opt: { fmt: 'royal' } }); const code = (await r).code;
    await b.ask({ t: 'join', code });
    for (let i = 0; i < 4; i++) await a.ask({ t: 'cpu', seat: i, level: i });
    await a.ask({ t: 'start' });
    const m = a.got.find(x => x.t === 'match'), mt = room(code).duel.mt;
    ok(m && m.pack.mons.every(d => !d.hid && d.stats) && !a.got.some(x => x.t === 'pick'), 'CPUどうしなら、見せ合いは飛ばして、手の内も全部見える');
    ok(m.pack.seats.every((s, i) => s.cpu === i && /^CPU\d（.+）$/.test(s.name)), 'CPUの名前と強さ', m.pack.seats.map(s => s.name));
    for (const k of [a, b]) k.send({ t: 'seen', n: 1 }); await a.sync(); await b.sync(); clock.go(5); ok(mt.n === 1, '予想がそろうまで少し待つ');
    await a.ask({ t: 'bet', side: 0 }); await b.ask({ t: 'bet', side: 2 }); clock.go(1); ok(mt.n === 2, '全員が予想したら始まる');
    for (let i = 0; i < 300 && !mt.over; i++) { const n = mt.n; await Promise.all([a, b].map(k => k.have('batch', x => x.n === n))); a.send({ t: 'seen', n }); await a.sync(); clock.go(6); }
    ok(mt.over, '1人が見終わらんでも、5秒で次へ進んで最後まで行く');
    await a.sync(); ok(a.got.some(x => x.t === 'result') && a.got.filter(x => x.t === 'batch' && x.n > 1).every(x => Object.values(x.think).some(L => L.some(t => t.picks.length && t.picks[0].terms))), '考えの内訳と結果が届く');
    /* サーバーは、待っとるあいだに細切れで先に考える。まとめて考えた時（ひとり用）と、同じ試合になっとるか */
    const alone = new S.StMatch({ fmt: mt.fmt, seed: mt.seed, rule: mt.rule, sides: mt.setup }); alone.start(); while (!alone.over) alone.step();
    same([alone.n, alone.view('all')], [mt.n, mt.view('all')], '先に考えておいても、ひとり用で進めた時とまったく同じ試合になる');
    /* 強いCPUが4人おっても、サーバーは固まらんか。見るたびに4ミリ秒進む時計で、1回に何歩ぶん考えたかを数える */
    let ms = 1000, steps = 0, most = 0;
    const D = new Duel({ S, clock: { now: () => (ms += 4) }, game: 'x', fmt: mt.fmt, seed: 5, rule: mt.rule, sides: mt.setup.map(s => ({ ...s, seats: s.seats.map(p => ({ ...p, cpu: 3 })) })), timer: 45, who: [null, null, null, null], info: {},
      house: { here: () => ['p'], fans: () => [], send() {}, tell() {}, notice() {}, crash() {}, done() {} } });
    D.begin(); const g = D.pon; D.pon = { next() { steps++; return g.next(); } };
    ms += 100; D.poll(false); ok(steps === 0, '誰かの1通が届いたついでには、考えない');
    for (let i = 0; D.pon && i < 1000; i++) { const was = steps; ms += 100; D.poll(true); most = Math.max(most, steps - was); }
    ok(!D.pon && steps > 40 && most <= 4, '強いCPUの考えごとは、少しずつ区切って進める', { ぜんぶで: steps, 一度に: most });
  },

  async '弾幕'() {
    const [a, b, c] = await kids('あか', 'あお', 'きいろ'), r = a.next('room'); a.send({ t: 'make', opt: {} }); const code = (await r).code;
    await b.ask({ t: 'join', code }); await c.ask({ t: 'join', code });
    const say = async (m, by) => { const from = c.got.length; const e = await (by || a).ask({ t: 'say', ...m }); await c.sync(); return { e, m: c.since(from, 'say')[0] }; };
    const x = (await say({ text: 'うおおお！', color: '#FF0000', size: 'l', pos: 'top', stamp: 'gg' })).m;
    same({ ...x }, { t: 'say', id: a.id, name: 'あか', text: 'うおおお！', color: '#ff0000', size: 'l', pos: 'top', stamp: 'gg' }, '打った物がそのまま届く');
    ok(a.got.some(m => m.t === 'say') && b.got.some(m => m.t === 'say'), '打った本人にも、ほかの人にも届く');
    clock.go(9);
    same((await say({ text: '<script>alert(1)</script><img src=x onerror=alert(1)>' })).m.text, '<script>alert(1)</script><img src=x onerror=alert(1)>', '<script> は、ただの文字として届く');
    same(Array.from((await say({ text: '長'.repeat(5000) })).m.text).length, 60, '長い文は60字で切れる');
    same(Array.from((await say({ text: '👨‍👩‍👧‍👦'.repeat(40) })).m.text).length <= 60, true, '絵文字がつながっとっても60字まで');
    same((await say({ text: 'a\u0000b\u0007c\u202Ed\u200Be\uFEFFf\u2066g' })).m.text, 'abcdefg', '見えん文字・向きをひっくり返す文字は落ちる');
    clock.go(9);
    same((await say({ text: 'い\r\nろ\nは\nに\nほ' })).m.text, 'い\nろ\nは', '3行まで');
    ok((await say({ text: 'ゃ' + '\u0301'.repeat(300) })).m.text.length <= 3, '上下に伸びる文字は2つまで');
    ok((await say({ text: ' \u3000\u200b\n ' })).e, '見える字が無いコメントは断られる');
    same((({ color, size, pos, stamp }) => ({ color, size, pos, stamp }))((await say({ text: 'や', color: 'red;background:url(x)', size: 'xxl', pos: 'javascript:', stamp: '<b>' })).m), { size: 'm', pos: 'flow' }, '変な色・大きさ・位置は、ふつうに戻る');
    ok((await say({ text: { toString: 'x' } })).e && (await say({ text: null })).e, '文字でない物は断られる');
    clock.go(9);
    const from = c.got.length, mine = a.got.length; for (let i = 0; i < 30; i++) a.send({ t: 'say', text: '連打' + i }); await a.sync(); await c.sync();
    ok([5, 6].includes(c.since(from, 'say').length), '連打は5つまで', c.since(from, 'say').length);
    const no = a.since(mine, 'err'); ok(no.length > 0 && no.length < 12 && no.every(e => e.code === 'slow'), '多すぎた分は、間をあけてと言われる（その返事も山ほどは返さない）', no.length);
    clock.go(1); ok((await say({ text: 'まだ打てる' })).m || (clock.go(1), (await say({ text: 'まだ打てる' })).m), '少し待てばまた打てる');
    ok(!(await say({ text: 'ほかの人は無関係' }, b)).e, 'ほかの人の番数は減らない');
    const [out] = await kids('そと'), n0 = out.got.length; await b.ask({ t: 'say', text: '部屋の中だけ' }); await out.sync();
    ok(!out.since(n0).some(m => m.t === 'say'), '部屋の外には届かない');
    ok((await out.ask({ t: 'say', text: 'x' })).code === 'no_room', '部屋に入っとらん人は打てない');
  },

  async '悪さをする人'() {
    const [a, b, c] = await kids('あか', 'あお', 'わるい'), code = await setUp([a, b], { fmt: 'single' }, [c]);
    for (const q of [{ t: 'start' }, { t: 'opt', opt: { timer: 15 } }, { t: 'cpu', seat: 0, level: 3 }, { t: 'kick', id: b.id }, { t: 'again' }]) { const e = await c.ask(q); ok(e && e.code === 'not_host' && /[ぁ-ん]/.test(e.msg), '部屋主でない人の ' + q.t + ' は断られる', e); }
    ok(a.room.opt.timer === 45 && a.room.state === 'lobby' && a.room.seats[1].who.id === b.id, '部屋は何も変わっとらん');
    ok((await c.ask({ t: 'sit', seat: 0 })).code === 'seat', '人の座っとる席には座れない');
    for (const s of [-1, 99, 1.5, '0', null, [0], { a: 1 }]) ok((await a.ask({ t: 'sit', seat: s })).code === 'bad', '無い席: ' + JSON.stringify(s));

    const junk = ['', '{', 'null', '[]', '"x"', '12', '{"t":1}', '{"a":1}', '{"t":"__proto__"}', '{"t":"constructor"}', '{"t":"toString"}', '{"t":"nazo"}', '{"__proto__":{"t":"start"}}', '['.repeat(200000)];
    for (const j of junk) { clock.go(1); const e = await c.ask(j); ok(e && ['bad', 'unknown'].includes(e.code), 'こわれた1通で落ちない: ' + j.slice(0, 24), e); }
    ok(!c.raw.some(t => /SyntaxError|at .*\.js|undefined/.test(t)), '断りの中に、内側の言葉が出てこない');

    for (const m of [null, 5, {}, [], [null], [{}], [[]], ['x'], [{ moves: 5, stats: 'x', types: { length: 9 }, look: [] }]]) { clock.go(2); await c.ask({ t: 'team', mons: m }); }
    clock.go(9);
    const evil = mon({ name: '<b>' + 'あ'.repeat(500), cost: 1, stats: { atk: 1e9, def: -5, hp: NaN, spd: '99', eva: null, int: Infinity }, hack: 1 });
    evil.look.images = { normal: 'javascript:alert(1)', attack: 'https://example.com/x.png', back: 'data:text/html,<script>1</script>' }; evil.look.cry = { id: 'x', data: 'data:text/html;base64,AAAA' };
    evil.moves = [{ ...evil.moves[0], power: 9999, cast: -9, cooldown: -1, fx: JSON.parse('{"generator":"projectile","particles":1e9,"__proto__":{"x":1},"constructor":{"y":1},"url":"javascript:1"}') }];
    ok(!(await b.ask({ t: 'team', mons: Array.from({ length: 50 }, () => evil) })), '盛った四皇モンは、断らずに直して受けとる');
    const got = room(code).people.get(b.id).team, g = got[0];
    ok(got.length === MAX.team && Object.values(g.stats).every(v => v >= 1 && v <= 100) && g.moves.every(v => v.power <= S.StCfg.RULE.powerMax && v.cast >= 0 && v.cooldown >= 0), '能力と威力は決まりの中に直る', { n: got.length, stats: g.stats });
    ok(Array.from(g.name).length <= 12 && Object.keys(g.look.images).length === 0 && !g.look.cry.data && g.hack === undefined, '名前は12字、あやしい絵と音は消える', { name: g.name, im: g.look.images });
    ok(g.moves[0].fx.particles <= 90 && !JSON.stringify(g.moves[0].fx).includes('javascript'), '演出の数も丸まる');
    ok({}.x === undefined && {}.timer === undefined, '全体の物が汚れとらん');

    await b.ask({ t: 'team', mons: b.team }); await b.ask({ t: 'ready', on: true }); await a.ask({ t: 'opt', opt: JSON.parse('{"__proto__":{"timer":1},"timer":1e99,"fmt":"constructor","scenery":"../../etc","mode":7,"cost":"no","mons":-3}') });
    ok(a.room.opt.timer === 180 && a.room.opt.fmt === 'single' && a.room.opt.scenery === 'stadium' && a.room.opt.mode === 'free' && a.room.opt.cost === true && a.room.opt.mons === 1, '部屋の決まりも、おかしな値は受けとらん。大きすぎる数は上限まで', a.room.opt);
    await a.ask({ t: 'opt', opt: { mons: 3 } }); for (const k of [a, b]) await k.ask({ t: 'ready', on: true }); ok(!(await a.ask({ t: 'start' })), '試合は始められる');
    const mt = room(code).duel.mt, n = mt.n;
    for (const [cmd, why] of [[null, 'null'], [{}, '枠なし'], [{ slots: [] }, '空の枠'], [{ slots: { 0: { a: 'move', i: 99 } } }, '無い技'], [{ slots: { 0: { a: 'switch', m: 4 } } }, '相手の子に交代'], [{ slots: { 0: { a: 'nazo' } } }, '知らん行動'],
      [JSON.parse('{"slots":{"__proto__":{"a":"hold"}}}'), '__proto__'], [{ slots: { 0: { a: 'hold' } }, shout: { m: 0, k: 'constructor' } }, '無い号令'], [{ slots: { 0: { a: 'hold' } }, shout: { m: 0, k: '__proto__' } }, '無い号令2'], [{ slots: { 0: { a: 'hold' } }, shout: { m: 3, k: 'blast' } }, '相手の子に号令']]) {
      clock.go(1); const e = await a.ask({ t: 'cmd', n, seat: 0, cmd }); ok(e && e.msg && !mt.cmds[0] && e.seat === 0, 'おかしな手は断られる: ' + why, e);
    }
    clock.go(3); ok((await a.ask({ t: 'cmd', n: n + 5, seat: 0, cmd: { slots: { 0: { a: 'hold' } } } })).code === 'late', '番号のちがう手は受けとらない');
    ok(!(await a.ask({ t: 'cmd', n, seat: 0, cmd: { slots: { 0: { a: 'hold' } } } })) && !!mt.cmds[0], 'まともな手は通る');
    ok((await c.ask({ t: 'cmd', n, seat: 1, cmd: { slots: { 0: { a: 'hold' } } } })).code === 'not_yours' && !mt.cmds[1], '観客は人の席を動かせない');
    ok((await a.ask({ t: 'cmd', n, seat: 1, cmd: { slots: { 0: { a: 'hold' } } } })).code === 'not_yours' && !mt.cmds[1], '対戦相手の席も動かせない');
    ok((await c.ask({ t: 'join', code: 'ZZZZ' })).code === 'no_room' && c.room.code === code, '無い部屋に入ろうとしても、いまの部屋に居るまま');

    /* 大きすぎる1通・多すぎる通信は、その線だけ切る */
    clock.go(20); c.send('{"t":"say","text":"' + 'x'.repeat(2 * 1024 * 1024 + 10) + '"}'); ok((await c.gone).code === 1009, '2MBを超える1通は、その人の線だけ切れる', c.down);
    const [f] = await kids('れんだ'); for (let i = 0; i < 900; i++) f.send('{"t":"ping","c":1}'); ok((await f.gone).code === 1008, '何百通も送り続けると切れる', f.down);
    ok(f.got.length < 60, '返事も山ほどは返さない', f.got.length);
    await a.sync(); await b.sync(); ok(room(code).duel.mt === mt && !mt.over, 'そのあいだ、ほかの人の試合は何ともない');
    const [mute] = [new WebSocket('ws://localhost:' + PORT + '/arena')], shut = new Promise(r => mute.addEventListener('close', r)); await new Promise(r => mute.addEventListener('open', r)); await a.sync(); clock.go(21); ok((await shut).code === 1008, '名乗らん線は20秒で切れる');
  },

  async '住所の守り'() {
    const raw = (line, head) => new Promise((y, n) => {
      const s = net.connect(PORT, 'localhost', () => s.write(line + ' HTTP/1.1\r\nHost: localhost:' + PORT + '\r\nConnection: close\r\n' + (head || '') + '\r\n'));
      let t = ''; s.on('data', d => { t += d; }); s.on('end', () => y(t)); s.on('error', n); setTimeout(() => { s.destroy(); y(t); }, 3000).unref();
    });
    const top = await raw('GET /'); ok(/^HTTP\/1\.1 200/.test(top) && top.includes('ここが画面'), '入口は画面を配る');
    for (const p of ['/arena/../secret.txt', '/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/%2e%2e%2fsecret.txt', '/..\\secret.txt', '/..%5csecret.txt', '/arena/..%2f..%2fsecret.txt', '//secret.txt', '/./../secret.txt', '/' + encodeURIComponent(path.join(dir, 'secret.txt')), '/arena/monsters.json/../../secret.txt', '/link.txt', '/%00', '/.git/config', '/arena/info/../../secret.txt']) {
      const t = await raw('GET ' + p); ok(t.startsWith('HTTP/1.1 4') && !t.includes('ひみつの中身'), '外のファイルは出ない: ' + p.slice(0, 40), t.slice(0, 60));
    }
    ok((await raw('GET /__shell/data-index')).startsWith('HTTP/1.1 204'), '制作ツールの保存の口は、無いと静かに答える（画面側で赤い文字を出さん）');
    same([checkPage(ROOT, path.join(dir, 'なし.html')).state, A.page().state], ['none', 'old'], '画面のファイルが無い・部品とちがう時は、そうと分かる');
    same([portOf([], {}), portOf(['--port', '9000'], { PORT: '1' }), portOf(['--port=9001'], {}), portOf([], { PORT: '9002' }), portOf(['--port', 'abc'], {}), portOf(['--port', '70000'], {})], [8787, 9000, 9001, 9002, null, null], 'ポートの選び方');
    for (const m of ['POST', 'PUT', 'DELETE']) ok((await raw(m + ' /arena/info')).startsWith('HTTP/1.1 4'), m + ' は受けつけない');
    const get = async (p, h) => fetch('http://localhost:' + PORT + p, { headers: h });
    const i = await (await get('/arena/info')).json(); ok(i.ok === true && i.name === '四皇スタジアム' && Array.isArray(i.urls) && i.urls.every(u => /^http:\/\/[\d.]+:\d+\/$/.test(u)), '/arena/info', i);
    ok(![...A.arena.rooms.keys()].some(k => JSON.stringify(i).includes(k)), '/arena/info に部屋の合言葉は出さない');
    const r1 = await get('/arena/monsters.json'), L = await r1.json(), tag = r1.headers.get('etag');
    ok(Array.isArray(L) && L.length === fs.readdirSync(path.join(ROOT, 'data', 'monsters')).filter(f => f.endsWith('.json')).length && L.every(m => m.name && m.stats), '/arena/monsters.json は data/monsters の全員', L.length);
    ok((await get('/arena/monsters.json', { 'if-none-match': tag })).status === 304, '変わっとらんなら送り直さない');
    /* よそのページからの接続。ブラウザは Origin を必ず付けてくる */
    const knock = o => new Promise(y => { const q = http.get({ port: PORT, path: '/arena', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...(o && { Origin: o }) } }); q.on('upgrade', (r, s) => { s.destroy(); y(101); }); q.on('response', r => { r.resume(); y(r.statusCode); }); q.on('error', () => y(0)); });
    same([await knock('http://localhost:' + PORT), await knock('http://evil.example'), await knock('http://localhost:1'), await knock('null')], [101, 403, 403, 403], 'よそのページからは、つながせない');
  },

  async '部屋主・退室・相棒・満員'() {
    const [a, b, c, d, e] = await kids('あか', 'あお', 'みどり', 'きいろ', 'むらさき');
    let code = await setUp([a, b], { fmt: 'single' }, [c]);
    a.ws.close(); await a.gone; await b.sync(); ok(b.room.host === a.id, '部屋主の線が一瞬切れただけでは替わらない');
    clock.go(16); await b.sync(); ok(b.room.host === b.id, '15秒もどらんかったら、次に長く居る人が部屋主', b.room.host);
    await a.in(a.token); await b.sync(); ok(b.room.host === a.id && b.room.seats[0].who.id === a.id, '部屋を作った人がもどれば、部屋主も席ももどる');
    await a.ask({ t: 'leave' }); await b.sync(); ok(b.room.host === b.id && !b.room.seats[0].who && b.room.people.length === 2, '部屋主が出ていったら、すぐ次の人へ');
    b.ws.close(); await b.gone; await c.sync(); clock.go(181); await c.sync(); ok(!c.room.seats[1].who && c.room.people.length === 2, '3分切れとったら席が空く');
    clock.go(125); await c.sync(); ok(c.room.people.length === 1, '5分で名簿からも消える');
    const old = b.token; await b.in(b.token); ok(!b.hi.back && b.token !== old, '消えたあとの証では、新しい人から'); await c.ask({ t: 'leave' }); ok(!room(code), '最後の1人が出たら部屋は消える');

    /* 試合中に人が抜ける */
    code = await setUp([a, b], { fmt: 'single' }, [c]); a.send({ t: 'start' }); await c.have('batch', x => x.n === 1 && room(code)); await a.sync();
    await b.ask({ t: 'leave' }); const r = await c.have('result'); ok(r.win === 0 && r.why === 'giveup', '1対1で出ていったら、相手の勝ち', { win: r.win, why: r.why });
    for (const k of [a, c]) await k.ask({ t: 'leave' });

    code = await setUp([a, b, c, d], { fmt: 'tag', mons: 2 }, [e]); a.send({ t: 'start' }); await e.have('batch', x => x.n === 1); await a.sync();
    let mt = room(code).duel.mt;
    await b.ask({ t: 'leave' }); await a.sync(); ok(!mt.over && mt.cpu[1] === 1 && a.room.seats[1].cpu === 1 && !a.room.seats[1].who, 'タッグの片方が抜けたら、その席はCPUが引き継ぐ');
    ok(a.got.some(m => m.t === 'say' && m.sys && m.text.includes('CPUが動かします')), 'そのことがみんなに知らされる');
    await c.ask({ t: 'giveup', seat: 2 }); ok(!mt.over && c.got.findLast(m => m.t === 'me').me.length === 0, '降参した人は、もう席を動かせない');
    ok((await c.ask({ t: 'cmd', n: mt.n, seat: 2, cmd: choose(mt.view(2), 2, 1) })).code === 'not_yours', '降参したあとの手は断られる');
    await a.ask({ t: 'leave' }); await d.sync(); const rt = d.got.findLast(m => m.t === 'result'); ok(rt && rt.win === 1 && rt.why === 'giveup', '残った相棒まで抜けたら、その陣営の負け', rt && { win: rt.win, why: rt.why });
    for (const k of [c, d, e]) await k.ask({ t: 'leave' });

    code = await setUp([a, b, c, d], { fmt: 'royal' }); a.send({ t: 'start' }); await d.have('batch', x => x.n === 1 && x.view.fmt === 'royal'); await a.sync(); mt = room(code).duel.mt;
    await a.ask({ t: 'cmd', n: mt.n, seat: 0, cmd: choose(mt.view(0), 0, 1) }); await b.ask({ t: 'leave' }); await c.sync();
    ok(!mt.over && mt.st.sides[1].out && mt.n === 2, '四つ巴は、1人抜けても残りで続く'); ok(mt.waiting().includes(0), '盤が変わったけん、決めとった人も選び直し');
    await a.ask({ t: 'leave' }); await c.ask({ t: 'leave' }); await d.sync(); ok(mt.over && mt.st.winner === 3, '最後まで残った人の勝ち'); await d.ask({ t: 'leave' });

    /* 観戦用の大きい画面 */
    let q = a.next('room'); a.send({ t: 'make', opt: {}, tv: true }); code = (await q).code; ok((await a.ask({ t: 'sit', seat: 0 })).code === 'not_now', '観戦用の画面は席につけない');
    await b.ask({ t: 'join', code }); ok(b.room.host === b.id, '観戦用の画面が作った部屋は、最初に来た人が部屋主');
    /* 同じ名前・定員・部屋の数 */
    const many = await kids(...Array.from({ length: MAX.people - 2 }, (_, i) => (i % 2 ? 'あお' : 'なまえがながいひとたち')));
    for (const k of many) await k.ask({ t: 'join', code }); await b.sync();
    ok(new Set(b.room.people.map(p => p.name)).size === MAX.people && b.room.people.every(p => Array.from(p.name).length <= 10), '40人居ても、名前は1人ずつちがう（10字まで）', b.room.people.length);
    ok((await c.ask({ t: 'join', code })).code === 'full', '41人目は満員と言われる');
    many[5].ws.close(); await many[5].gone; await b.sync(); ok(!(await c.ask({ t: 'join', code })), '線が切れたままの観客が居れば、その場所に入れる');
    await Promise.all(many.map(k => k.out())); for (const k of [a, b, c]) await k.ask({ t: 'leave' }); clock.go(301);
    const H = await kids(...Array.from({ length: MAX.rooms + 1 }, (_, i) => 'へや' + i)); let full = null;
    for (const k of H) full = await k.ask({ t: 'make', opt: {} }); ok(full && full.code === 'full' && A.arena.rooms.size <= MAX.rooms, '部屋は20まで', full);
    ok([...A.arena.rooms.keys()].every(k => /^[CFHJKMPRTWXY3479]{4}$/.test(k)), '合言葉は、読みまちがえない字で4文字');
    const see = H[MAX.rooms].got.findLast(m => m.t === 'rooms'); ok(see && see.list.length === MAX.rooms && see.list[0].host, '部屋に入る前の人には、開いとる部屋の一覧が見える');
    ok(!(await H[MAX.rooms].ask({ t: 'join', code: ' ' + see.list[0].code.toLowerCase().split('').join(' ') + ' ' })), '小文字や空白まじりでも入れる');
  },

  async '勝ち残り・応援'() {
    const [a, b, c, d, w] = await kids('あか', 'あお', 'みどり', 'きいろ', 'みるだけ'), code = await setUp([a, b], { fmt: 'single', mode: 'king' }, [c, d, w]);
    for (const k of [c, d]) ok(!(await k.ask({ t: 'queue', on: true })), k.name + ' が列に並ぶ');
    ok((await a.ask({ t: 'queue', on: true })).code === 'seat', '席に居る人は並べない');
    same(a.room.queue, [c.id, d.id], '並んだ順');
    const who = () => a.room.seats.map(s => s.who && s.who.name), q = () => a.room.queue.map(id => a.room.people.find(p => p.id === id).name);
    const bout = async (loser, P) => {
      for (const k of P) { k.team = k.team || team(3); await k.ask({ t: 'team', mons: k.team }); await k.ask({ t: 'ready', on: true }); }
      const e = await a.ask({ t: 'start' }); if (e) throw new Error(e.msg);
      const g = room(code).duel.game; await w.have('match', m => m.g === g); await loser.ask({ t: 'giveup', seat: a.room.seats.findIndex(s => s.who && s.who.id === loser.id) });
      await a.sync(); const st = a.room.streak; await a.ask({ t: 'again' }); return st;
    };
    let st = await bout(b, [a, b]); same([who(), q(), st.name, st.n], [['あか', 'みどり'], ['きいろ', 'あお'], 'あか', 1], '負けた席に列の先頭が座って、負けた人は列の後ろへ');
    st = await bout(c, [a, c]); same([who(), q(), st.name, st.n], [['あか', 'きいろ'], ['あお', 'みどり'], 'あか', 2], '勝った人は残って、連勝が増える');
    st = await bout(a, [a, d]); same([who(), q(), st.name, st.n], [['あお', 'きいろ'], ['みどり', 'あか'], 'きいろ', 1], '王者が負けたら、王者が列の後ろへ。連勝は数え直し');
    await d.ask({ t: 'leave' }); await a.sync(); same([who(), q(), a.room.streak], [['あお', 'みどり'], ['あか'], null], '席の人が抜けたら、列の先頭がすぐ座る');
    ok((await w.ask({ t: 'cpu', seat: 0, level: 1 })).code === 'not_host' && (await w.ask({ t: 'sit', seat: 0 })).code === 'seat', '列を飛ばして座れない');
    await a.ask({ t: 'opt', opt: { mode: 'free' } }); ok(a.room.queue.length === 0 && (await a.ask({ t: 'queue', on: true })).code === 'not_now', 'ふつうの部屋に戻すと列は消える');
    await a.ask({ t: 'opt', opt: { fmt: 'tag' } }); same(who(), ['あお', null, 'みどり', null], '形を変えても、同じ陣営の席に残る');
    await a.ask({ t: 'opt', opt: { fmt: 'single' } }); same(who(), ['あお', 'みどり'], 'もどしても同じ');
    ok((await a.ask({ t: 'start' })).msg.includes('あおさん'), '準備のできとらん人の名前を教えてくれる');

    /* 応援 */
    for (const k of [b, c]) { await k.ask({ t: 'team', mons: k.team }); await k.ask({ t: 'ready', on: true }); } await a.ask({ t: 'start' }); await w.sync();
    const from = b.got.length; for (let i = 0; i < 10; i++) { w.send({ t: 'cheer', side: 1 }); a.send({ t: 'cheer', side: 0 }); } await a.sync(); await w.sync(); clock.go(1); await b.sync();
    const ch = b.since(from, 'cheer'), last = ch[ch.length - 1]; same(last && last.n, [10, 10], '応援の数がみんなに届く'); ok(ch.length <= 6, '連打は、まとめて届く', ch.length);
    ok(ch.flatMap(m => [m.by].concat((m.more || []).map(x => x[0]))).some(id => id === w.id), '誰が応援したかも分かる');
    ok((await w.ask({ t: 'cheer', side: 7 })).code === 'bad', '無い陣営の応援は断られる');
    await b.sync(); ok(b.room.people.find(p => p.id === w.id).side === 1, '応援したほうの客席に座る');
  },

  async '通信の量（絵と鳴き声つきの四皇モン8体）'() {
    const raw = require('./gen_baked.js').readMonsters(ROOT), pics = raw.flatMap(m => Object.values(m.images || {}));
    /* 本物の絵を使い回す。中身が少しでもちがえば別の絵になるけん、8体とも別の子として送られる */
    const fat = () => { const m = mon(); S.StParty.SLOTS.forEach((k, i) => { const u = pics[(made * 5 + i) % pics.length] || 'data:image/webp;base64,' + 'A'.repeat(8000); m.look.images[k] = u.replace(/=+$/, '') + 'zz' + String(made * 10 + i).padStart(6, '0'); }); m.look.cry = { id: 'x', vol: 1, rate: 1, data: 'data:audio/webm;base64,' + 'A'.repeat(9000 + made * 4), label: '' }; return m; };
    const L = await kids('いち', 'に', 'みる1', 'みる2'), [a, b, x, y] = L, code = await setUp([a, b], { fmt: 'double', mons: 4 }, [x, y]);
    let up = 0; for (const k of [a, b]) { k.team = Array.from({ length: 4 }, fat); const s = JSON.stringify({ t: 'team', mons: k.team }); up = Math.max(up, Buffer.byteLength(s)); await k.ask(s); await k.ask({ t: 'ready', on: true }); }
    await x.sync(); const face = room(code).people.get(a.id).team[0].look.images.normal, one = a.team[0].look.images.back, KB = n => Math.round(n / 1024);
    ok(x.got.filter(m => m.t === 'pics').length > 0 && !x.got.filter(m => m.t === 'room').some(m => JSON.stringify(m).includes('data:image')), '部屋の知らせに絵は入れず、顔だけ別便');
    const seen = x.raw.filter(t => t.includes(face)).length; await a.ask({ t: 'opt', opt: { timer: 60 } }); await a.ask({ t: 'opt', opt: { timer: 45 } }); await x.sync();
    ok(seen === 1 && x.raw.filter(t => t.includes(face)).length === 1, '同じ顔は1人に1回しか送らない');
    const lobby = x.bytes; a.send({ t: 'start' }); await x.have('match'); const card = Buffer.byteLength(x.raw.find(t => t.startsWith('{"t":"match"')));
    for (const k of L) k.peeked = k.raw.length;
    const { n } = await play(code, [a, b], [x, y]);
    ok(x.raw.filter(t => t.includes(one)).length === 1, '絵は試合のはじめに1回だけ');
    const line = '1人が受けとる量: 部屋 ' + KB(lobby) + 'KB ＋ 持ち物 ' + KB(card) + 'KB ＋ ' + n + '回ぶん ' + KB(x.bytes - lobby - card) + 'KB ＝ ' + KB(x.bytes) + 'KB（1人が送る四皇モン4体 ' + KB(up) + 'KB）';
    notes.push(line); ok(x.bytes < 3 * 1024 * 1024 && x.bytes - lobby - card < 1024 * 1024, '1試合で3MBまで、演出だけなら1MBまで', line);
    /* 見せ合いのある試合。12体ぶんの顔ぶれが付いてくるけん、いちばん重い */
    await a.ask({ t: 'again' }); await a.ask({ t: 'opt', opt: { fmt: 'single', show: true } });
    for (const k of [a, b]) { k.team = Array.from({ length: 6 }, fat); await k.ask({ t: 'team', mons: k.team }); await k.ask({ t: 'ready', on: true }); }
    await x.sync(); const at = L.map(k => k.raw.length), was = x.bytes, size = (k, i, t) => k.raw.slice(at[i]).filter(q => q.startsWith('{"t":"' + t + '"')).reduce((n, q) => n + Buffer.byteLength(q), 0);
    a.send({ t: 'start' }); await pickAll([a, b]); await x.have('match'); const pic = b.team[b.order[0]].look.images.back;      // 青の先頭の子。見せ合いの顔ぶれと試合の持ち物の、両方に出てくる
    ok(!a.raw.slice(at[0]).filter(q => q.startsWith('{"t":"pick')).some(q => q.includes('data:image')), '見せ合いの知らせにも、絵は入れない（顔は部屋で配ってある）');
    for (const k of L) k.peeked = k.raw.length;
    await play(code, [a, b], [x, y]); ok([a, b, x].every((k, i) => k.raw.slice(at[i]).filter(q => q.includes(pic)).length === 1 && k.raw.slice(at[i]).find(q => q.includes(pic)).split(pic).length === 2), '見せ合いのある試合でも、同じ絵を2回は送らない');
    notes.push('見せ合いのある試合（12体の顔ぶれ）: 戦う人へ 見せ合い ' + KB(size(a, 0, 'pick')) + 'KB ＋ 持ち物 ' + KB(size(a, 0, 'match')) + 'KB、観客へ 持ち物 ' + KB(size(x, 2, 'match')) + 'KB、観客の合計 ' + KB(x.bytes - was) + 'KB');
    ok(x.bytes - was < 3 * 1024 * 1024, '見せ合いのある試合も、3MBまで', KB(x.bytes - was));
  },

  async '画面側（net.js）：1試合まるごと'() {
    /* ここは本物の時間で遊ぶ。サーバーの時計も、2倍で一緒に進めておく（止めたままやと、手の頻度の上限に当たる） */
    const flow = setInterval(() => clock.go(0.05), 25);
    const T = [tab(), tab(), tab()], [A1, B1, C1] = T.map(t => t.StNet.open()), scr = [];
    A1.on('batch', () => clock.go(0.5));           // 人が1手に使う時間。これが無いと、速い Node で長い試合になった時に、手の頻度の上限へ当たる
    [A1, B1].forEach((k, i) => { k.hello(['あか', 'あお'][i]); k.on('match', ses => { scr[i] = screen(ses, { slow: i ? 60 : 5 }); }); });
    ok((await T[0].StNet.info()).ok === true, 'サーバーから配られた画面だと分かる');

    /* 部屋 */
    A1.make({ fmt: 'single', ...LONG }); await till(() => A1.room, '部屋ができる'); ok(A1.room.opt.show === true, 'ふつうの部屋には、見せ合いがある');
    const code = A1.room.code;
    B1.join(code.toLowerCase()); await till(() => B1.room, '部屋に入る');
    ok((await T[0].StNet.invite(code)).endsWith('?room=' + code) && (await T[0].StNet.invite(code, { tv: true })).endsWith('&tv=1'), '友達に見せる住所');
    const pic = 'data:image/webp;base64,' + 'QUJD'.repeat(50), t0 = team(6, true); t0[0].look.images = { normal: pic };
    A1.sit(0); A1.team(t0); A1.ready(true); B1.sit(1); B1.team(team(6, true)); B1.ready(true);
    await till(() => A1.room.seats.every(s => s.ready), '準備ができる');
    ok(A1.seat === 0 && A1.isHost && B1.seat === 1 && !B1.isHost && B1.room.people.find(p => p.you).name === 'あお', '席・部屋主・自分の印');
    const look = B1.room.seats[0].team[0].look;
    A1.opt({ timer: 60 }); await till(() => B1.room.opt.timer === 60, '決まりが変わる');
    ok(look.images.normal === pic && B1.room.seats[0].team[0].look === look, '顔の絵が付いてきて、部屋が動いても同じ物を使い回す');

    /* 試合 */
    const pass = []; for (const k of ['batch', 'wait']) A1.on(k, m => pass.push(k + m.n));
    const heard = []; for (const [i, k] of [A1, B1].entries()) for (const t of ['pick', 'picked']) k.on(t, m => heard.push(i + t + (m.seats[0].seat === undefined ? m.seats : '')));
    A1.start(); await till(() => A1.picking && B1.picking, '見せ合いになる');
    const p = B1.picking; ok(p.seats[0].mons[0].look.images.normal === pic && p.seats[0].mons.every(x => x.hid && !x.moves.length) && p.mine.length === 6 && p.mine[0].moves[0].fx, '相手の札には顔だけ、自分の手持ちは中身まで');
    ok(p.left > 0 && p.left <= p.total && A1.session === null, '残り秒が読める。まだ試合は無い', p.left);
    A1.pick([0, 4, 2]); same([A1.picking.order, p.order], [[0, 4, 2], null], '自分が決めた順は、画面を作り直しても読める'); await till(() => p.seats[0].done, '相手が決めたと分かる'); ok(!p.seats[1].done && B1.picking === p, '決めた席だけに印が付く');
    let no = null; const off = B1.on('err', e => { no = e; }); B1.pick([5, 1]); await till(() => no, '断られる'); off(); ok(no.re === 'pick' && !room(code).draft.order[1] && p.order === null, '数の足りん選び方は通らん。まだ決めとらん扱いにもどる', no);
    B1.pick([5, 1, 3]); await till(() => scr[0] && scr[1] && scr[1].batches.length, '試合が始まる'); await till(() => pass.includes('wait1'), '番を待つ知らせ'); ok(pass[0] === 'batch1', '部屋の画面からも、試合の進みぐあいを聞ける', pass);
    same(heard, ['0pick', '1pick', '0picked0', '1picked0'], '見せ合いの知らせは、始まりと、だれかが決めた時'); ok(A1.picking === null && B1.picking === null, '始まったら、見せ合いは片付く');
    same([scr[0].ses.pack.seats[0].roster.length, scr[1].ses.pack.mons[0].look.images.normal, scr[0].ses.pack.mons[3].name], [6, pic, B1.room.seats[1].team[5].name], '選んだ子が、選んだ順で出てくる。絵も付いとる');
    const mt = room(code).duel.mt, keep = scr[1].ses, line = name => [...A.arena.links].find(l => l.who && l.who.name === name).conn;
    ok(A1.session === scr[0].ses && keep.kind === 'net' && keep.pack.mons[0].hid && !keep.pack.mons[3].hid, 'session が出て、相手の子は隠れとる');
    C1.hello('あとから'); C1.on('match', ses => { scr[2] = screen(ses); });
    await till(() => mt.n >= 3 || mt.over, '3番目まで進む'); C1.join(code);

    /* 決める・やめるの連打。多すぎて断られた手も、消えずにひと呼吸おいてもう一度出る（赤の手は、そのあいだ止めておく） */
    const first = scr[0].ses, go = first.submit; let hold = null;
    first.submit = (seat, cmd) => { if (mt.needs().length < 2) return go(seat, cmd); hold = () => go(seat, cmd); return { ok: true }; };
    await till(() => hold && mt.cmds[1], '青だけが決めた'); const mine = mt.cmds[1], at = mt.n;
    for (let i = 0; i < 14; i++) { keep.undo(1); keep.submit(1, mine); }
    await till(() => scr[1].errs.length, '連打は断られる'); ok(scr[1].errs.every(e => e.startsWith('slow')), '連打しすぎると、手が断られる', scr[1].errs);
    await till(() => !mt.waiting().includes(1), '断られた手も、あとで届く'); ok(mt.n === at && !scr[0].batches.some(b => b.auto), '時間切れにならずに届いた');
    const gate = room(code).people.get(B1.id).gate; for (const k of ['undo', 'scold']) { gate.pass(clock.now(), k); gate.b.get(k).left = 0; }      // 断りの返事も、もう使い切っとる時
    keep.undo(1); await till(() => mt.waiting().includes(1), '断られた「やめる」も、あとで届く'); keep.submit(1, mine); await till(() => !mt.waiting().includes(1), '決め直せる');
    first.submit = go; hold(); scr[1].errs.length = 0;

    /* 青が手を出したその瞬間に線が切れる。出したはずの手は、つながった時にもう一度出る */
    let lost = 0; B1.on('close', () => { lost++; });
    const submit = keep.submit; let cut = false;
    keep.submit = (seat, cmd) => { if (!cut) { cut = true; line('あお').terminate(); } return submit(seat, cmd); };
    await till(() => lost, '切れたことが画面に伝わる');
    ok(B1.status === 'retry' && B1.retryIn > 0 && !B1.online, '切れとるあいだの様子が分かる', B1.status);
    B1.say({ text: '切れとるあいだのコメント' }); B1.cheer(0);
    await till(() => B1.online, 'ひとりでにつながる'); await till(() => mt.n >= 5 || mt.over, '試合が続く'); keep.submit = submit;
    ok(B1.session === keep && !scr[0].batches.some(b => b.auto), '同じ session のまま。切れた時に出した手も、時間切れにならずに届いた');
    await till(() => scr[0].says.some(m => m.text === '切れとるあいだのコメント'), '切れとるあいだのコメントは、つながったあとに届く');
    ok(scr[1].says.some(m => m.own) && !scr[0].says.some(m => m.own), '自分のコメントには own が付く');
    ok(await till(() => scr[2] && scr[2].n, '途中から来た人の画面が動く') && scr[2].ses.live && !scr[2].ses.me.length, '途中参加は live で始まる');

    /* 電波が戻った知らせが来たら、次の番を待たずにつなぐ */
    const red = A1.session; line('あか').terminate(); await till(() => !A1.online, '赤も切れる');
    T[0].win.dispatchEvent(new Event('online')); ok(A1.status === 'connecting', '電波が戻ったら、待たずにつなぐ', A1.status);
    await till(() => A1.online, '赤もつながる'); ok(A1.session === red, '赤も同じ試合へ戻る');

    /* 終わりまで */
    await till(() => mt.over, '最後まで進む'); await till(() => scr.every(s => s.over), '全員の画面に終わりが届く');
    ok(scr.every(s => !s.errs.filter(e => !/^(offline|late)/.test(e)).length), '画面に変な知らせは出とらん', scr.map(s => s.errs));
    same(scr.map(s => JSON.stringify(s.ses.view) === JSON.stringify(mt.view(s.ses.me[0]))), [true, true, true], '3人とも、最後の盤が審判と同じ');
    ok(scr.every(s => s.batches.every((b, i, L) => !i || b.n > L[i - 1].n)), '届いた番号は、重なりも戻りもない');
    const end = await new Promise(y => {
      const R = T[2].StLocal.replay(scr[2].over.replay, {});
      R.on('batch', b => setTimeout(() => R.seen(b.n), 0)); R.on('over', () => y(R)); R.start();
    });
    same(bare(end.view), bare(mt.view('all')), '途中から来た人の手元でも、リプレイが最後まで同じになる');
    ok(end.pack.mons.every(d => !d.hid && d.stats && d.moves.every(m => m.fx)) && end.pack.mons[0].look.images.normal === pic, 'リプレイの持ち物は、隠れとらんし絵もある');

    /* 画面を作り直す・部屋にもどる・ページを読み直す・同じ証で2枚目 */
    for (const f of scr[1].off) f();
    const again = screen(keep); await till(() => again.over, '同じ session で画面を作り直しても、結果まで出る'); ok(keep.live, '作り直した時は live になっとる');
    A1.again(); await till(() => B1.room.state === 'lobby', '部屋にもどる'); ok(B1.session === null, '部屋にもどったら session は無い');
    const B2 = tab({ store: T[1].store }).StNet.open();
    await till(() => B2.room && B2.seat === 1, 'ページを読み直しても、同じ席にもどる'); await till(() => B1.status === 'stopped', '古いほうの画面は止まる');
    await nap(300); ok(B1.status === 'stopped' && B2.online, '古いほうは勝手に取り返しに来ない（蹴り合いにならん）');
    B1.retry(); await till(() => B1.online && B2.status === 'stopped', '「この画面で続ける」で取り返せる');
    const errs = []; B1.on('err', e => errs.push(e.code));
    B1.leave(); ok(B1.room === null && B1.seat === -1 && B1.session === null, '出た人の手元からはすぐ消える');
    await till(() => !A1.room.people.some(p => p.name === 'あお'), '出たら、みんなの名簿からも消える');
    B1.join('ZZZZ'); await till(() => errs.includes('no_room'), '無い部屋は教えてくれる');
    for (const k of [A1, B1, C1, B2]) k.close();
    clearInterval(flow);
  },

  async '画面側（net.js）：寝たスマホ・立て直したサーバー・複製したタブ'() {
    /* 返事をせん線。電波の悪い所のスマホは、切れたとも言わずにこうなる */
    const pipes = new Set(), pipe = net.createServer(c => {
      const s = net.connect(PORT, 'localhost'), x = { c, s }; pipes.add(x);
      c.pipe(s); s.pipe(c); for (const q of [c, s]) { q.on('error', () => {}); q.on('close', () => { pipes.delete(x); c.destroy(); s.destroy(); }); }
    });
    const freeze = () => { for (const x of pipes) { x.c.unpipe(x.s); x.s.unpipe(x.c); } };
    await new Promise(y => pipe.listen(0, y));
    const t = tab({ port: pipe.address().port }), P = t.StNet.open(), [b] = await kids('あお'); let scr = null;
    P.hello('スマホ'); P.make(LONG); await till(() => P.room, '部屋ができる'); P.sit(0); P.team(team(6, true)); P.on('match', ses => { scr = screen(ses, { idle: true }); });
    await b.ask({ t: 'join', code: P.room.code }); for (const m of [{ t: 'sit', seat: 1 }, { t: 'team', mons: team(6, true) }, { t: 'ready' }]) await b.ask(m);
    /* 「この順で出す」を押したその瞬間に、線が死んどった。つながった時に、もう1回出る */
    const told = []; for (const k of ['pick', 'picked']) P.on(k, () => told.push(k));
    P.start(); await till(() => P.picking, '見せ合いになる'); const desk = P.picking; freeze(); P.pick([3, 1, 0]); for (const x of pipes) x.c.destroy();
    await till(() => !P.online, '切れる'); await till(() => P.online && room(P.room.code).draft.order[0], '選んだ順が、つながった時に届く'); same(room(P.room.code).draft.order[0], [3, 1, 0], '見せ合いで決めた直後に切れても、決めた順のまま');
    ok(P.picking === desk && String(desk.order) === '3,1,0' && told.filter(k => k === 'pick').length === 1 && told.includes('picked'), 'つなぎ直しても同じ卓のまま。作り直させたら、選びかけが消える', told);
    freeze(); P.pick([2, 0, 1]); for (const x of pipes) x.c.destroy(); await till(() => !P.online, '切れる'); await till(() => P.online && P.picking, 'つなぎ直す'); await nap(40);
    same([room(P.room.code).draft.order[0], P.picking.order], [[2, 0, 1], [2, 0, 1]], '選び直した直後に切れても、画面と審判が食い違わん'); await b.ask({ t: 'pick', order: [2, 4, 5] }); await till(() => scr && scr.n === 1, '試合が始まる');
    const ses = scr.ses, code = P.room.code, d = room(code).duel, mt = d.mt, go = async () => { const n = mt.n; if (mt.waiting().includes(1)) await b.ask({ t: 'cmd', n, seat: 1, cmd: choose(mt.view(1), 1, n) }); clock.go(80); await b.have('batch', x => x.n > n); };

    freeze(); t.doc.hidden = true; await b.ask({ t: 'cmd', n: 1, seat: 1, cmd: { slots: { 0: { a: 'switch', m: 4 } } } }); await go(); await go(); await go();
    ok(ses.n === 1 && P.online && mt.n >= 4, '寝とるあいだに、試合は何番も先へ進んだ（手元はまだ気づいとらん）', { 手元: ses.n, サーバー: mt.n });
    t.sleep(60000); t.doc.hidden = false; t.doc.dispatchEvent(new Event('visibilitychange'));
    await till(() => ses.n === mt.n && P.online, '画面を戻したら、いまの盤に追いつく');
    ok(P.session === ses && scr.batches.length === 2 && scr.batches[1].sync === true && scr.batches[1].ev.length === 0, '間の演出は飛ばして、同じ session で続く', scr.batches.map(x => x.n));
    same(ses.view, mt.view(0), '追いついた盤は審判と同じ');
    ok(ses.pack.mons.slice(3).every((q, i) => q.moves.every((v, k) => !v.hid === mt.st.mons[3 + i].seen[k])), '見のがした技も、持ち物に書き足されとる');
    const line = x => (x && typeof x === 'object' ? Array.isArray(x) ? x.map(line) : Object.fromEntries(Object.keys(x).sort().map(k => [k, line(x[k])])) : x);
    ok(mt.st.mons[4].met && ses.pack.mons[4].name === mt.defs[4].name, '寝とるあいだに出てきた相手も、だれか分かる', ses.pack.mons[4].name); same(line(ses.pack), line(JSON.parse(JSON.stringify(mt.pack(0)))), '追いついた持ち物は、審判が渡すはずの物とまったく同じ');
    d.strike[0] = 3; t.doc.dispatchEvent(new Event('visibilitychange'));
    ok(await till(() => d.strike[0] === 0, '画面に戻った知らせ'), '時間切れが続いとった人が画面に戻ったら、持ち時間が元の長さになる');
    t.doc.hidden = true; await go(); ok(await till(() => ses.n === mt.n && d.seen.get(P.id) === mt.n, '隠れとる画面からの「見終わった」'), '画面が隠れとる人は、見終わるのを待たせん'); t.doc.hidden = false;
    const big = team(6); for (const m of big) m.look.cry = { id: 'x', vol: 1, rate: 1, data: 'data:audio/webm;base64,' + 'A'.repeat(400000), label: '' };
    const said = []; P.on('err', e => said.push(e));
    ok(await P.team(big) === true && said.some(e => e.code === 'heavy' && e.msg.includes('鳴き声')), '重すぎる時は、鳴き声を省いて送ったと教える', said.map(e => e.msg));
    ok(await till(() => room(code).people.get(P.id).team.length === 6, '重い四皇モンが届く'), 'その四皇モンは、ちゃんと届いとる');

    /* 合言葉をまちがえても、いまの部屋に居るまま。名前を変えても、つなぎ直したことにはならん */
    const seen = []; for (const k of ['open', 'name', 'gone', 'room']) P.on(k, () => seen.push(k)); ses.on('close', e => seen.push(e.gone ? '試合が無い' : '切れた'));
    P.join('ZZZZ'); await till(() => said.some(e => e.code === 'no_room'), '無い部屋だと言われる'); ok(P.room && P.room.code === code && P.session === ses, '合言葉をまちがえても、いまの部屋に居るまま');
    P.hello('スマホ改'); await till(() => P.name === 'スマホ改', '名前が変わる'); ok(!seen.includes('open') && seen.includes('name'), '名前を変えただけで「つながった」とは言わない', seen);
    /* 寝とるあいだに試合が終わって、部屋ももどっとった */
    freeze(); await b.ask({ t: 'giveup', seat: 1 }); ok(room(code).state === 'result', '寝とるあいだに試合が終わる');
    clock.go(88); ok(room(code).state === 'result', '結果のまま90秒は待つ'); clock.go(3); ok(room(code).state === 'lobby', '部屋主が押さんでも、部屋へもどる'); seen.length = 0;
    t.sleep(60000); t.doc.dispatchEvent(new Event('visibilitychange')); await till(() => seen.includes('gone'), '試合が無くなったと知らされる');
    ok(P.session === null && P.room.state === 'lobby' && P.seat === 0 && seen.includes('試合が無い'), '画面を戻したら、もう部屋にもどっとったと分かる。席はそのまま', seen);
    P.again(); await b.sync(); await nap(50); ok(said.every(e => e.re !== 'again'), 'もどったあとに「部屋へもどる」を押しても、何も言われない');
    P.close(); await b.ask({ t: 'leave' }); pipe.close(); for (const x of pipes) x.c.destroy();

    /* サーバーを閉じて、もう一度立てる */
    let B = await startArena({ port: 0, dist: path.join(dir, 'dist'), clock }); const port = B.port, R = tab({ port }).StNet.open(), heard = [];
    for (const k of ['open', 'close', 'err', 'room']) R.on(k, x => heard.push(k + ' ' + (x === null ? 'null' : x.code && k === 'err' ? x.code : x.msg || '')));
    R.hello('のこるひと'); R.make({}); await till(() => R.room, '別のサーバーに部屋ができる'); await B.close();
    await till(() => heard.some(x => x.startsWith('close サーバーが閉じられました')), '閉じられたと分かる'); await nap(200);
    B = await startArena({ port, tries: 1, dist: path.join(dir, 'dist'), clock });
    await till(() => R.online && R.room === null, '立て直したら、ひとりでにつながる'); ok(heard.slice(-2).join() === 'room null,err no_room', '前の部屋はもう無いと教える', heard);
    ok(R.name === 'のこるひと', '名前は覚えとる'); R.make({}); await till(() => R.room, '新しい部屋を作れる'); R.close(); await B.close();

    /* タブを複製すると、証まで写ってしまう */
    const t1 = tab({ channel: true }), D1 = t1.StNet.open(); D1.hello('もと'); await till(() => D1.online, 'もとのタブがつながる');
    const t2 = tab({ channel: true, store: new Map(t1.store) }), D2 = t2.StNet.open(); await till(() => D2.online, '複製したタブもつながる');
    ok(D1.online && D2.id !== D1.id && t1.store.get('shioumon_arena_token') !== t2.store.get('shioumon_arena_token'), '複製したタブは、別の人になる（もとのタブを蹴り出さん）');
    /* もとのタブが止まっとる（別の画面に取られた）なら、名乗り出てはいかん。いま使っとるほうが読み直した時に、別の人にされてしまう */
    const now = await new Kid('もと').in(t1.store.get('shioumon_arena_token')); await till(() => D1.status === 'stopped', 'もとのタブが止まる');
    const D3 = tab({ channel: true, store: new Map(t1.store) }).StNet.open(); await till(() => D3.online, '読み直したタブがつながる'); ok(D3.id === now.id, '止まっとるタブは、証の持ち主だと言わない');
    for (const k of [D1, D2, D3]) k.close();
  },

  async 'こわれた時の守り'() {
    /* 審判が転んでも、部屋は残る */
    const [a, b] = await kids('あか', 'あお'), code = await setUp([a, b], { fmt: 'single' }); a.send({ t: 'start' }); await b.have('batch', x => x.n === 1); await a.sync();
    const d = room(code).duel, mt = d.mt, real = mt.step; let warned = 0; const was = A.arena.onError; A.arena.onError = () => { warned++; }; mt.step = () => { throw new Error('わざと'); };
    for (const k of [a, b]) await k.ask({ t: 'cmd', n: 1, seat: k.seat, cmd: { slots: { 0: { a: 'hold' } } } });
    await a.sync(); const r = a.got.findLast(m => m.t === 'result'); ok(r && r.win === -1 && warned === 1 && a.got.some(m => m.sys && m.text.includes('引き分け')), '審判が転んだら引き分けにして、みんなに言う', r && { win: r.win, why: r.why });
    A.arena.onError = was; void real; ok(!(await a.ask({ t: 'again' })) && a.room.state === 'lobby', 'その部屋でまた遊べる');
    /* 始められんかった時も、部屋が「選んどる最中」のまま固まらん */
    const M = S.StMatch; A.arena.onError = () => { warned++; }; S.StMatch = class { constructor() { throw new Error('わざと'); } }; for (const k of [a, b]) await k.ask({ t: 'ready', on: true });
    await a.ask({ t: 'start' }); S.StMatch = M; A.arena.onError = was; ok(a.room.state === 'lobby' && warned === 2 && a.got.some(m => m.sys && m.text.includes('始められませんでした')), '始められんかったら、部屋にもどってそう言う', a.room.state);
    for (const k of [a, b]) await k.ask({ t: 'ready', on: true }); ok(!(await a.ask({ t: 'start' })) && room(code).duel.mt.n === 1, '次の試合も始まる');
  }
};

/* ============================================================
   走らせる
   ============================================================ */
(async () => {
  const t0 = Date.now(), want = process.argv.slice(2);
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stadium-net-'));
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));      // 途中で止められた時も、作り物の置き場を残さん
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(1));
  fs.mkdirSync(path.join(dir, 'dist')); fs.writeFileSync(path.join(dir, 'dist', 'shioumon_stadium.html'), '<!DOCTYPE html><title>ここが画面</title>'); fs.writeFileSync(path.join(dir, 'secret.txt'), 'ひみつの中身');
  try { fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(dir, 'dist', 'link.txt')); } catch (e) { /* Windows では権限が要る。無ければ「無いファイル」として通る */ }
  clock = new Clock();
  const warns = [], logs = [];
  A = await startArena({ port: 0, clock, seed: () => (Math.imul(++dice, 2654435761) >>> 0) || 1, dist: path.join(dir, 'dist'), log: m => logs.push(m), warn: m => warns.push(m), wsOptions: { maxPerIp: 400, maxClients: 400 } });
  S = A.S; PORT = A.port;

  for (const [name, fn] of Object.entries(TESTS)) {
    if (want.length && !want.some(w => name.includes(w))) continue;
    const t = Date.now(), g = good, b = bad.length;
    let k = 0;
    try { await Promise.race([fn(), new Promise((y, n) => { k = setTimeout(() => n(new Error('60秒たっても終わらん')), 60000); })]); } catch (e) { ok(false, name + ' が途中で止まった', e.stack); }
    clearTimeout(k); await allOut().catch(() => {});
    for (let i = 0; i < 100 && A.arena.links.size; i++) await nap(5);
    clock.go(601); if (A.arena.rooms.size) ok(false, name + ' のあとに部屋が残っとる', [...A.arena.rooms.keys()]);
    console.log((bad.length > b ? 'NG  ' : 'ok  ') + name + '  ' + (good - g) + '件  ' + ((Date.now() - t) / 1000).toFixed(1) + '秒');
  }

  /* 証は本人にしか言うとらんか。これまでに届いた文字を、全員ぶん見返す */
  const stolen = everyone.filter(k => { const all = k.raw.join('\n'); return [...tokens].some(([t, own]) => !own.has(k) && all.includes(t)); });
  ok(stolen.length === 0, 'ほかの人の証は、誰にも届いとらん', stolen.length + '人');

  /* 片付け。ここが漏れとると、Ctrl+C を押してもサーバーが終わらん */
  const last = await kids('さいご1', 'さいご2'); await setUp(last, { fmt: 'single' });
  last[0].send({ t: 'start' }); await last[1].have('batch'); for (const k of last) k.send({ t: 'seen', n: 1 }); await last[1].have('wait'); await last[0].sync(0);
  ok(clock.q.length === 1, '閉じる前：試合の持ち時間を数えとる最中', clock.q.length);
  await A.close();
  same((await Promise.all(last.map(k => k.gone))).map(d => d.code), [1001, 1001], '閉じる時は、居る人に告げてから切る');
  ok(A.wss.size === 0 && A.arena.links.size === 0 && A.arena.rooms.size === 0 && clock.q.length === 0, '線・部屋・目覚ましが1つも残っとらん', { q: clock.q.length });
  ok(await new Promise(y => { const s = net.createServer().listen(PORT, () => s.close(() => y(true))).on('error', () => y(false)); }), '同じポートがすぐ空く');
  ok(warns.length === 0, 'サーバーの中で、思わぬ失敗は1つも起きとらん', warns.slice(0, 4)); ok(slips.length === 0, '画面側の中でも転んどらん', slips.slice(0, 4));
  ok(!logs.concat(warns).some(m => /あか|あお|かん|みる|秘技|連打|127\.0|::1|token/.test(m)), '端末のログに、名前・コメント・住所は出とらん', logs.slice(0, 5));

  for (const n of notes) console.log('      ' + n);
  console.log((bad.length ? 'NG: ' + bad.length + '件 落ちた（' + good + '件 は通った）' : 'OK: ' + good + '件 ぜんぶ通った') + '  ' + ((Date.now() - t0) / 1000).toFixed(1) + '秒');
  /* 普通は放っといても終わる。何か残っとって終わらんなら、それ自体が片付け忘れ */
  process.exitCode = bad.length ? 1 : 0;
  setTimeout(() => { if (!bad.length) console.log('NG: 終わったのにプロセスが残っとる'); process.exit(1); }, 5000).unref();
})().catch(e => { console.error('NG: 検査そのものが止まった', e); process.exit(1); });

#!/usr/bin/env node
/* ============================================================
   四皇スタジアムの検査：ひとりの時の客席（data/comments ＋ src/stadium/audience.js）

   客席が嘘をついたら、にぎやかしどころか興ざめになる。やけん、本物の試合を何百も回して、
   **「客席の言うたこと」と「エンジンの本当の中身」を、出来事1つずつ突き合わせる。**

     node tools/verify_stadium_crowd.js            … 全部（NGなら終了コード1）
     node tools/verify_stadium_crowd.js double 40  … 1つの形式だけ、試合数を決めて

   見るもの:
   1. 言葉の点検（書式・長さ・流せない言葉・水増し）と、1万件あるか
   2. 言うたことが本当か（連続KO・仇うち・残り1体・先に動いた・はじめて見せた技…）
   3. まだ起きとらんことを先に言わんか、隠れとる技や、まだ出てきとらん子の名前を口走らんか
   4. 埋め忘れ（{m} など）が流れんか、同じ言葉が続かんか、場面ならではの言葉が主役か、短い声が2〜4割あるか
   5. 相手の中身（能力・育て方・見せとらん技・控えの正体）だけすり替えても、流れる言葉が1文字も変わらんか
   6. 自分で打ったコメントに、場ちがいな返事をせんか（悪口に「それな」と返さん、など）
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { parts, ROOT } = require('../server/shared.js');
const { commentsSource, readComments, twins, uncalled, pieces } = require('./gen_comments.js');
const { readMonsters } = require('./gen_baked.js');

const [, , ONE, MANY] = process.argv, PLAN = { single: 60, double: 24, tag: 20, royal: 24 };

/* ---------- 引数なし：形式ごとに分けて同時に走らせる ---------- */
if (!ONE) {
  const { spawn } = require('child_process');
  const R = readComments(ROOT), all = pieces(R.lines), kinds = new Set(all), few = [...R.keys].filter(([k, d]) => (R.lines[k] || []).length < d.n * 0.8).map(([k]) => k), same = twins(R.lines);
  /* 書いたのに一度も流れん場面。客席がその場面の名前を1回も呼んどらんか、名前の子・技がもうおらん（改名した時に起きる） */
  const who = new Set(), tricks = new Set();
  const { StParty, StRental } = new Function(parts(ROOT).map(x => x[1]).join('\n') + '\nreturn {StParty,StRental};')();
  for (const d of readMonsters(ROOT).map(m => StParty.fromMaker(m, {})).concat(StRental.LIST.map(r => StParty.fromRental(r)))) { who.add(d.name); d.moves.forEach(v => tricks.add(v.name)); }
  for (const x of StParty.pool(null)) tricks.add(x.move.name);
  const dead = uncalled(ROOT, R.keys).concat([...R.keys.keys()].filter(k => (k.startsWith('mon.') ? !who.has(k.slice(4)) : k.startsWith('move.name.') && !tricks.has(k.slice(10)))));
  const bad = R.bad.length + same.length + few.length + dead.length + (kinds.size < 10000 ? 1 : 0);
  console.log((bad ? '× ' : '○ ') + '言葉の点検  場面 ' + R.keys.size + '・コメント ' + all.length + '件（ちがう言葉 ' + kinds.size + '件）');
  if (bad) console.log('    NG  直すところ ' + R.bad.length + '・語尾だけ違う ' + same.length + '・足りない場面 ' + few.slice(0, 8).join(' ') + '（くわしくは node tools/gen_comments.js）' + (dead.length ? '\n        一度も流れん場面 ' + dead.slice(0, 20).join(' ') : ''));
  Promise.all(Object.keys(PLAN).map(f => new Promise(done => {
    const c = spawn(process.execPath, [__filename, f, PLAN[f]], { stdio: ['ignore', 'pipe', 'inherit'] }); let t = '';
    c.stdout.on('data', d => { t += d; }); c.on('close', code => done({ code, t }));
  }))).then(rs => {
    for (const r of rs) process.stdout.write(r.t);
    const ng = bad || rs.some(r => r.code);
    console.log(ng ? '\nNG あり（上の × ）' : '\n全部通った');
    process.exit(ng ? 1 : 0);
  });
  return;
}

/* ---------- 部品を読む ----------
   エンジンが出来事を書きとめる所にだけ小細工して、「その瞬間の本当の姿」を写しとく。
   渡された後の姿（view）と比べたら、客席が結末を先に知っとっても気づけん */
const HOOK = /(?<![\w.])(ev|e\.res)\.push\(/g;
const TRUE = new WeakMap();
let S = null;
const mark = (st, list, e) => { list.push(e); if (S) TRUE.set(e, photo(st)); return list.length; };
function photo(st) {
  const para = m => !!(m.st && m.st.k === 'para');
  return {
    mons: st.mons.map(m => ({ hp: m.hp, max: m.maxHp, dead: m.dead || m.hp <= 0, slot: m.slot, para: para(m), buffs: Object.keys(m.buffs).sort().join(), spd: S.StEngine.speed(st, m.id) })),
    own: st.sides.map(s => s.own)
  };
}
const text = parts(ROOT).map(([name, t]) => (name === 'src/stadium/engine.js' ? t.replace(HOOK, (_, list) => '__MARK(st, ' + list + ', ') : t));
if (!text.some(t => t.includes('__MARK('))) throw new Error('engine.js の書きとめる所が見つからん。検査のほうを直すこと');
S = new Function('__MARK', 'globalThis', text.concat(commentsSource(ROOT), fs.readFileSync(path.join(ROOT, 'src/stadium/audience.js'), 'utf8')).join('\n')
  + '\nreturn {RNG,StCfg,StParty,StEngine,StMatch,StRental,StAudience,ST_COMMENTS};').call({}, mark, {});
const { StCfg: C, RNG, StMatch, StAudience, StParty: P } = S;

/* ---------- 数える ---------- */
const seen = new Map();
function chk(label, ok, more) {
  const r = seen.get(label) || seen.set(label, { n: 0, bad: [] }).get(label);
  r.n++; if (!ok) r.bad.push(typeof more === 'string' ? more : JSON.stringify(more));
}
console.warn = (...a) => chk('客席が転ばん', false, a.map(x => (x && x.stack) || x).join(' ').slice(0, 300));

/* 客席が選んだ場面を横から控える */
let ear = null;
const A = StAudience.prototype, say = A._say;
A._say = function (K, n, ctx, o) { if (ear && n > 0) for (const x of Array.isArray(K) ? K : [[K, 1]]) if (x && x[1] > 0) ear.push({ k: x[0], c: x[2] || ctx || {} }); return say.call(this, K, n, ctx, o); };

const F = C.FORMATS[ONE], N = +MANY || PLAN[ONE] || 20;
const pool = readMonsters(ROOT).map(m => P.fromMaker(m, {})).concat(S.StRental.LIST.map(r => P.fromRental(r)));
const flown = [], fromAny = new Set(Object.keys(S.ST_COMMENTS).filter(k => k.startsWith('any.')).flatMap(k => S.ST_COMMENTS[k].split('\n')));
const WHAT = Object.values(S.ST_COMMENTS).flatMap(t => t.split('\n')).filter(t => t.includes('？？？'));       // もともと「え？？？」と打っとる言葉
let used = new Set(), turns = 0;

for (let g = 0; g < N; g++) {
  /* 顔ぶれ。同じ名前の子が向かい合うと「誰のことか」を確かめられんけん、重ならんように配る。技名は1本ずつ変えとく */
  const r = new RNG(900 + g), left = pool.slice(), sides = []; let no = 0;
  for (let s = 0; s < F.sides; s++) {
    const seats = [];
    for (let q = 0; q < F.seatsPerSide; q++) {
      const mons = [];
      while (mons.length < F.mons) { const d = left.splice(r.int(0, left.length - 1), 1)[0]; no++; mons.push({ ...d, style: C.STYLES[r.int(0, C.STYLES.length - 1)].k, moves: d.moves.map((v, i) => ({ ...v, name: v.name.slice(0, 6) + '㊙' + no + 'の' + i })) }); }
      /* 半分の試合は「見せ合いから選んで出してきた」ことにする。顔ぶれには、来とらん子も混ぜとく */
      const roster = g % 2 ? mons.concat(pool.slice(g % 7, g % 7 + 2)).reverse() : undefined;
      seats.push({ name: 'たろう' + s + q, cpu: g % 2, mons, roster });
    }
    sides.push({ name: '', seats });
  }
  const m = new StMatch({ fmt: ONE, seed: g * 91 + 3, sides }), me = g % 3 === 2 ? undefined : 0, au = new StAudience(g + 1);
  au.volume = 1;
  au.setup({ kind: me == null ? 'watch' : ['free', 'trial', 'king'][g % 3], level: g % 4, me: me == null ? [] : [me], hour: (g * 5) % 24, dow: g % 7, streak: g % 4, first: g % 5 === 0, scenery: ['sea', 'night', 'volcano'][g % 3] });
  const H = { ko: {}, by: {}, used: {}, came: {}, dead: 0 };
  const hear = list => { for (const x of list) { flown.push(x.c.text); chk('まだ出とらん子の名前を口走らん・「？？？」と呼ばん', !(x.c.text.includes(S.StEngine.UNKNOWN) && !WHAT.some(w => w.includes(x.c.text) || x.c.text.includes(w))) && !m.st.mons.some(q => (me == null || q.side !== m.st.seats[me].side) && S.StEngine.anon(m.st, q.id) && x.c.text.includes(q.name)), x.c.text); chk('埋め忘れ・変な字が流れん', !/[{}~]|undefined|null|NaN|\[object/.test(x.c.text) && x.c.text.trim() !== '', x.c.text); for (const q of m.st.mons) if (me == null || q.side !== m.st.seats[me].side) q.moves.forEach((v, i) => { if (!m.st.mons[q.id].seen[i] && x.c.text.includes(v.name)) chk('まだ見せとらん技の名前を言わん', false, x.c.text); }); } chk('まだ見せとらん技の名前を言わん', true); };

  let b = m.start();
  for (;;) {
    const mine = m.batchFor(b, me);
    turns++;
    mine.ev.forEach((e, k) => {
      const real = b.ev[k], T = TRUE.get(real); ear = [];
      const out = au.react(e, mine.view), said = ear; ear = null;
      for (const x of said) used.add(x.k);
      hear(out);
      if (T) judge(m, au, H, real, T, said, me);
    });
    if (m.over) break;
    for (let t = 0; t < 4; t += 0.25) {
      ear = []; const out = au.tick(0.25, mine.view), said = ear; ear = null; hear(out);
      /* 「この子が倒れたら終わり」は、ほんとうにそうなっとる時だけ */
      for (const x of said) { used.add(x.k); if (x.k === 'idle.advice' || x.k === 'idle.low') { const q = x.k === 'idle.low' && m.st.mons.find(z => z.slot >= 0 && z.name === x.c.m), at = q ? q.seat : me; chk('控えがおらん人に「交代しろ」と言わん', !!x.c.sw === (!(q && q.trap > 0) && m.st.mons.some(z => z.seat === at && z.slot < 0 && !z.dead)), x.k + ' ' + at); }
        if (x.k === 'idle.edge') chk('「この子が倒れたらコスト切れ」', m.st.mons.some(q => q.slot >= 0 && !q.dead && q.name === x.c.m && m.st.sides[q.side].own <= q.cost && m.st.mons.some(z => z.side === q.side && z !== q && !z.dead)), x.c.m); }
    }
    b = m.step();
  }
  for (let t = 0; t < 12; t += 0.25) hear(au.tick(0.25, m.view(me)));
  hear(au.echo('わこつ', m.view(me)));
}

/* ---------- 言うたことの裏を取る ---------- */
function judge(m, au, H, e, T, said, me) {
  const st = m.st, name = i => st.mons[i].name, side = i => st.mons[i].side, has = k => said.find(x => x.k === k), t = e.t;
  const alive = s => T.mons.filter((q, i) => side(i) === s && !q.dead).length;

  /* 盤の写し。技は、当たりが全部入った後の姿と比べる */
  const end = TRUE.get([e].concat(e.res || []).filter(q => TRUE.get(q)).pop()), M = au.mem;
  if (t !== 'faint' && t !== 'recall') end.mons.forEach((q, i) => {
    const z = M.b && M.b[i]; if (!z) return;
    chk('場におる子を数えちがえん', z.on === (q.slot >= 0) || q.dead, t + ' ' + name(i));
    chk('体力を数えちがえん', Math.abs(z.hp - q.hp / q.max) < 0.021, t + ' ' + name(i) + ' 客席' + z.hp.toFixed(2) + ' 本当' + (q.hp / q.max).toFixed(2));
    if (t !== 'act' && t !== 'clash' && !q.dead) chk('しびれ・能力変化を数えちがえん', z.para === q.para && Object.keys(z.buf).sort().join() === q.buffs, t + ' ' + name(i));
  });

  /* 先ばらし。倒れた・決まったの話は、その出来事が来るまでせん */
  for (const x of said) {
    if (/^(ko|last|chain\.ko|wave\.(ko|last))/.test(x.k)) chk('倒れる前に「倒れた」と言わん', t === 'faint', t + ' ' + x.k);
    if (/^(end(\.|$)|after|chain\.end|wave\.(win|clap))/.test(x.k)) chk('決まる前に「決まった」と言わん', t === 'end', t + ' ' + x.k);
  }

  if (t === 'act' || t === 'clash' || t === 'foresee') for (const x of t === 'clash' ? [e.a, e.b] : [e]) {
    const u = H.used[x.m] || (H.used[x.m] = new Set()), first = !u.has(x.i);
    if (t !== 'clash' && has('move.first')) chk('「そんな技あったのか」は、はじめての時だけ', first && u.size > 0, name(x.m) + ' ' + x.name);
    u.add(x.i);
    if (t === 'act' && has('move.all')) chk('「4つ全部見せた」は本当に4つ', u.size === st.mons[x.m].moves.length, name(x.m) + ' ' + u.size);
  }
  const fast = has('speed.first') || has('speed.flip');
  if (fast && t === 'act') { const q = st.mons.find(x => x.name === fast.c.m && x.side !== side(e.m)); chk('「先に動いた＝速い」は本当に速い', !!q && T.mons[q.id].spd >= T.mons[e.m].spd, fast.c.m + ' と ' + name(e.m)); }

  if (t === 'faint') {
    const D = side(e.m), left = alive(D), foe = T.mons.filter((q, i) => side(i) !== D && !q.dead).length, by = e.by >= 0 && side(e.by) !== D ? e.by : -1;
    const lost = !left || T.own[D] - st.mons[e.m].cost <= 0;
    H.dead++;
    if (has('ko.first')) chk('「最初の1体」', H.dead === 1, H.dead);
    if (has('last')) chk('「残り1体」', left === 1, left);
    if (has('last.both')) chk('「おたがい最後の1体」', left === 1 && foe === 1, left + '/' + foe);
    if (!lost && !has('last') && !has('last.both')) chk('残り1体になったのを見のがさん', left !== 1, name(e.m));
    if (by >= 0) {
      const n = H.ko[by] = (H.ko[by] || 0) + 1;
      chk('連続で倒した数', !!has('ko.chain3') === n > 2 && !!has('ko.chain2') === (n === 2), name(by) + ' ' + n);
      chk('仇うち', !!has('ko.revenge') === (H.by[side(by)] === e.m), name(by));
      H.by[D] = by;
    } else chk('誰の手柄でもない時に、誰かをほめん', !has('ko.chain2') && !has('ko.chain3') && !has('ko.revenge') && !has('ko.upset'), name(e.m));
  }
  if (t === 'send') { if (has('send.last')) chk('「最後の1体の登場」', alive(side(e.m)) === 1); if (has('send.back')) chk('「戻ってきた」は、前に出とった子', !!H.came[e.m], name(e.m)); H.came[e.m] = 1; }
  if (t === 'recall' && has('recall.hurt')) chk('「傷ついて引っこんだ」', T.mons[e.m].hp / T.mons[e.m].max < 0.37);

  const hits = (e.res || []).concat(t === 'hit' ? [e] : []).filter(h => h.t === 'hit');
  for (const h of hits) {
    const q = h.hp / h.max, D = name(h.m), cut = h.real / h.max, k = x => said.find(y => y.k === x && (y.c.t === D || y.c.m === D));
    if (k('hit.ohko')) chk('「一撃」', cut >= 0.97 && h.hp <= 0, D);
    if (k('sliver')) chk('「ほんのちょっと残った」', h.hp > 0 && q < 0.075, D + ' ' + q.toFixed(2));
    if (k('low')) chk('「残りわずか」', h.hp > 0 && q < 0.26, D + ' ' + q.toFixed(2));
    if (hits.length === 1 && (e.res || [e]).length === 1) {
      if (h.hp <= 0 && !h.endure && side(h.by) !== side(h.m)) chk('とどめを見のがさん', !!has('hit.finish') || !!has('hit.ohko'), D);
      if (h.hp > 0 && has('hit.huge')) chk('「えぐい減り」', cut > 0.68, cut); if (h.hp > 0 && has('hit.tiny')) chk('「ちょっとしか減らん」', cut < 0.12, cut);
      if (h.hp > 0) chk('立っとる子に「決まった」と言わん', !has('hit.finish') && !has('hit.ohko'), D);
    }
  }
  if (t === 'own' && has('cost.low')) { const L = st.mons.filter((q, i) => q.side === e.side && !T.mons[i].dead); chk('「次に倒れたらコスト切れ」', L.length > 1 && L.every(q => q.cost >= T.own[e.side]), T.own[e.side] + ' / ' + L.map(q => q.cost)); }
  if (t === 'end' && e.win >= 0) {
    const team = st.mons.filter(q => q.side === e.win), up = team.filter(q => !q.dead).length;
    if (has('end.perfect')) chk('「完勝」', up === team.length, up + '/' + team.length);
    if (has('end.judge')) chk('「判定」', e.why === 'judge'); if (has('end.cost')) chk('「コスト切れ」', e.why === 'cost');
    if (me == null) chk('観戦の時に「あなたの勝ち」と言わん', !has('end.win') && !has('end.lose'));
    else chk('自分の勝ち負けを取りちがえん', !!has('end.win') === (e.win === st.seats[me].side) && !!has('end.lose') === (e.win !== st.seats[me].side));
  }
}

/* ---------- 相手の中身だけすり替える ----------
   同じ試合を2つの客席に見せる。片方には、相手の能力・育て方・見せとらん技・まだ出とらん子の正体を、まるごと別物にした写しを通す。
   1文字でも違う言葉が流れたら、客席が知らんはずの物を見て喋っとる */
{
  const src = fs.readFileSync(path.join(ROOT, 'src/stadium/audience.js'), 'utf8'), fresh = () => new Function('StCfg', 'RNG', 'ST_COMMENTS', src + '\nreturn StAudience;')(C, RNG, S.ST_COMMENTS);      // 山札を共有せんように、部品ごと2つ作る
  const E = S.StEngine, copy = x => JSON.parse(JSON.stringify(x));
  for (let g = 0; g < Math.max(6, N / 4 | 0); g++) {
    const r = new RNG(5000 + g), left = pool.slice(), sides = [], me = g % 3 === 2 ? undefined : 0;
    for (let s = 0; s < F.sides; s++) sides.push({ name: '', seats: Array.from({ length: F.seatsPerSide }, (_, q) => { const mons = Array.from({ length: F.mons }, () => ({ ...left.splice(r.int(0, left.length - 1), 1)[0], style: C.STYLES[r.int(0, C.STYLES.length - 1)].k })); return { name: 'たろう' + s + q, cpu: 1, mons, roster: g % 2 ? mons.concat(pool.slice(g % 7, g % 7 + 2)).reverse() : undefined }; }) });
    const m = new StMatch({ fmt: ONE, seed: g * 57 + 11, sides }), dark = i => i >= 0 && m.st.mons[i] && (me == null || m.st.mons[i].side !== m.st.seats[me].side), au = [fresh(), fresh()].map(K => { const a = new K(g + 1); a.volume = 1; a.setup({ kind: 'free', level: 1, me: me == null ? [0, 1] : [me], hour: 20, dow: 3, scenery: 'sea' }); return a; });
    const fake = () => {
      const st = copy(m.st);
      for (const q of st.mons) if (dark(q.id)) {
        const z = pool[(q.id * 5 + g) % pool.length], anon = E.anon(m.st, q.id);
        for (const k in q.stats) q.stats[k] = 100 - q.stats[k] + 1; for (const k in q.per || {}) q.per[k] = 100 - q.per[k];
        q.hp *= 2; q.maxHp *= 2; q.style = 'にせもの';
        q.moves = q.moves.map((v, i) => (q.seen[i] ? v : { ...copy(z.moves[i % z.moves.length]), name: 'にせの技' + i, power: 99 }));
        if (anon) { q.name = 'にせの子' + q.id; q.types = ['ドラゴン']; q.cost = q.cost + 17; }
      }
      return st;
    };
    const twice = e => { const o = { ...e }; if (dark(e.m)) { for (const k of ['hp', 'dmg', 'real', 'heal', 'max']) if (o[k] != null) o[k] *= 2; if (o.hits) o.hits = o.hits.map(x => x * 2); } if (e.res) o.res = e.res.map(twice); return o; };
    const same = (a, b, what) => chk('相手の中身をすり替えても、流れる言葉は同じ', JSON.stringify(a) === JSON.stringify(b), what + ' ' + a.map(x => x.c.text).join('/') + ' ≠ ' + b.map(x => x.c.text).join('/'));
    let b = m.start();
    for (;;) {
      const st = fake(), v = [m.view(me), E.viewFor(st, me)], ev = [E.eventsFor(m.st, b.ev, me), E.eventsFor(st, b.ev.map(twice), me)];
      ev[0].forEach((e, k) => same(au[0].react(e, v[0]), au[1].react(ev[1][k], v[1]), e.t));
      for (let t = 0; t < (m.over ? 8 : 6); t += 0.25) same(au[0].tick(0.25, v[0]), au[1].tick(0.25, v[1]), '考え中');
      if (m.over) break;
      b = m.step();
    }
  }
}

/* ---------- 自分のコメントへの返事 ---------- */
{
  const m = new StMatch({ fmt: ONE, seed: 5, sides: Array.from({ length: F.sides }, (_, s) => ({ name: '', seats: Array.from({ length: F.seatsPerSide }, (_, q) => ({ name: 'たろう', cpu: 1, mons: pool.slice((s * 2 + q) * 3 % 12, (s * 2 + q) * 3 % 12 + F.mons) })) })) }); m.start();
  const me = m.st.mons[0].name, trick = Object.keys(S.ST_COMMENTS).filter(k => k.startsWith('move.name.')).map(k => k.slice(10));
  const T = {
    calm: ['つまらん', 'くそげー', '相手うざい', '弱すぎ', me + 'きらい', me + 'よっわ', 'ふざけんな', 'お前ざこ'], hush: ['うるさい', 'コメント多すぎて前が見えない'], thanks: ['ありがとう！', 'みんなありがとう、応援のおかげで勝てました'], sorry: ['ごめん', 'ごめん' + me],
    sad: ['くそー！', '下手でごめん', '俺弱いな', 'くやしい', 'かわいそう', '死んだ', '読まれてた'], cheer: ['負けるな', '負けたくない', 'がんばれ！', me + '倒せ！', '当たれ！', 'いけええええ'], clap: ['8888', '８８８８'], laugh: ['www', 'ｗ', '草', 'わろた', 'lol'],
    greet: ['わこつ', 'こんにちは', 'やっほー'], bye: ['おつ', 'おつかれさま', '寝るわ', 'gg'], ask: ['どれがいいと思う', '交代したほうがいいかな', '勝てる？'], huh: ['え？', 'まじか', '！？', '…'], life: ['おなかすいた', '明日テストだ'], english: ['nice', 'why'], face: ['😀', '👍👍'],
    roar: ['うおおおお', 'あああああ'], praise: ['かっこいい', 'ばかうまい', 'クソ強い', 'キモかわいい'], tense: ['緊張してきた'], mon: [me, me + '！'], move: [trick[0], trick[1] + '撃ちたい', trick[2] + '！'], any: ['ゴミ拾い', 'サブスク', '草野球'], long: ['ここまで来るのにほんとうに長い道のりがあって、それでも続けてきたのだよねという話をしたい']
  };
  for (const k in T) for (const t of T[k]) for (let n = 0; n < 3; n++) { const au = new StAudience(n * 9 + 1); au.volume = 0.35; au.load = 99; ear = []; const out = au.echo(t, m.view(0)), said = ear; ear = null; used.add(said[0].k); chk('打ったコメントに合う返事をする', said[0].k === 'echo.' + k, '「' + t + '」に ' + said[0].k); chk('打ったコメントには、必ず誰かが返す', out.length > 0, t); }
}

/* ---------- 流れ全体 ---------- */
const lens = flown.map(x => Array.from(x).length).sort((a, b) => a - b), short4 = lens.filter(n => n <= 4).length / lens.length, mid = lens[lens.length >> 1];
chk('短い声（4字まで）が2〜4割', short4 >= 0.2 && short4 <= 0.4, (short4 * 100).toFixed(0) + '%'); chk('長さのまんなかが6〜8字', mid >= 6 && mid <= 8, mid);
let near = 0; flown.forEach((x, i) => { if (Array.from(x).length > 3 && flown.slice(Math.max(0, i - 25), i).includes(x)) near++; });
const waves = flown.length;                              // 大合唱は同じ言葉がそろって流れるのが正しいけん、割合で見る
chk('同じ言葉が続きすぎん', near / waves < 0.12, (near / waves * 100).toFixed(1) + '%');
const any = flown.filter(x => fromAny.has(x)).length / waves;
chk('どこでも使える声ばかりにならん', any < 0.3, (any * 100).toFixed(0) + '%');
chk('コメントが途切れん', waves / turns > 8, (waves / turns).toFixed(1));

let bad = 0;
for (const [k, v] of seen) { bad += v.bad.length; if (v.bad.length) console.log('    NG  ' + k + '  ' + v.bad.length + '/' + v.n + '  → ' + v.bad.slice(0, 3).join(' ｜ ')); }
console.log((bad ? '× ' : '○ ') + F.label + '  ' + N + '試合・突き合わせ ' + [...seen.values()].reduce((a, v) => a + v.n, 0) + '件（' + seen.size + '種類）・1回あたり ' + (waves / turns).toFixed(1) + '件・使うた場面 ' + used.size + '・4字まで ' + (short4 * 100).toFixed(0) + '%');
process.exit(bad ? 1 : 0);

#!/usr/bin/env node
/* ============================================================
   四皇スタジアムの検査：決まり（エンジン）とCPU

   画面は開かん。でたらめな手で何百試合も回して、壊れ方を探す。

     node tools/verify_stadium_engine.js          … 全部（NGなら終了コード1）
     node tools/verify_stadium_engine.js 隠す 強さ … 名前に当てはまる節だけ

   見るもの:
   1. でたらめな手で最後まで遊んで、体力・コスト・場所の数えが狂わんか。必ず終わるか
   2. 決定論 —— 同じ種と同じ入力なら、同じ試合になるか（リプレイが嘘をつかんか）
   3. 隠す決まり —— 相手の能力・性格・育て方・まだ使っとらん技が、渡す中身のどこにも混ざっとらんか。
      見せ合いから選んで出してきた相手が誰かも、出てくるまで分からんか
   4. CPUが、見えんはずのものを見とらんか（相手の中身だけすり替えて、同じ手を選ぶか）
   5. 強さの段が、名前どおり強いか
   6. 掟 —— タイプ相性表が無い／一撃必殺が無い／戦闘に Math.random や時計が無い／育て方でコストが変わらん
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { loadShared, ROOT } = require('../server/shared.js');
const { PURE } = require('./stadium_files.js');
const { readMonsters } = require('./gen_baked.js');

const S = loadShared(), { StEngine: E, StMatch, StParty: P, StCfg: C, RNG } = S;
const only = process.argv.slice(2), FMT = Object.keys(C.FORMATS);

/* 引数なしの時は、節を4つの組に分けて同時に走らせる。中身は1つも減らさん */
if (!only.length) {
  const { spawn } = require('child_process');
  const sets = [['でたらめ', '断る', '同じ試合'], ['隠す', '掟'], ['見えん', 'いつも', '先に', '選び方'], ['強さ']];
  Promise.all(sets.map(a => new Promise(done => {
    const c = spawn(process.execPath, [__filename, ...a], { stdio: ['ignore', 'pipe', 'inherit'] }); let t = '';
    c.stdout.on('data', d => { t += d; }); c.on('close', code => done({ code, t }));
  }))).then(rs => {
    const sum = k => rs.reduce((n, r) => n + +((r.t.match(new RegExp(k + '\\s*(\\d+)件(?:\\s*/|\\s*$)', 'm')) || [])[1] || 0), 0);
    console.log(rs.map(r => r.t.trimEnd()).join('\n').split('\n').filter(l => l && !/^(NG |通った )/.test(l)).join('\n'));
    const ng = rs.some(r => r.code), n = sum('通った');
    console.log(ng ? '\nNG あり（上の × ） / 通った ' + n + '件' : '\n通った ' + n + '件');
    process.exit(ng ? 1 : 0);
  });
  return;
}

let good = 0; const bad = [];
const ok = (c, label, more) => { if (c) good++; else { bad.push(label); if (bad.length < 40) console.log('    NG  ' + label + (more === undefined ? '' : '  → ' + (typeof more === 'string' ? more : JSON.stringify(more)).slice(0, 500))); } return !!c; };
function part(name, go) {
  if (only.length && !only.some(x => name.includes(x))) return;
  const b = bad.length, g = good;
  let note = '';
  try { note = go() || ''; } catch (e) { ok(false, name + '：途中で転んだ', S.trace(e).split('\n').slice(0, 5).join(' | ')); }
  console.log((bad.length > b ? '× ' : '○ ') + name + '  ' + (good - g) + '件' + (note ? '  ' + note : ''));
}

/* ---------- 顔ぶれ ---------- */
const saved = readMonsters(ROOT).map(m => P.fromMaker(m, { uid: 'baked:' + m.name }));
const pool = saved.concat(S.StRental.LIST.map(r => P.fromRental(r)));
const STYLE = C.STYLES.map(s => s.k), TYPE = Object.keys(S.TYPES);
/* 能力も技も でたらめな子。作り手が端っこの数字を入れても壊れんかを見るため */
function anyMon(r, no) {
  const stats = {}; for (const k of C.STAT) stats[k] = r.next() < .1 ? (r.next() < .5 ? 1 : 100) : r.int(1, 100);
  const lib = S.STARTER_MOVES, refs = new Set(); while (refs.size < 4) refs.add('l:' + lib[r.int(0, lib.length - 1)].name);
  return P.fromMaker({ id: 'x' + no, name: 'でたらめ' + no, types: [TYPE[r.int(0, 17)], r.next() < .4 ? TYPE[r.int(0, 17)] : null], stats, per: { aggr: r.int(0, 100), caut: r.int(0, 100), loyal: r.int(0, 100), self: r.int(0, 100) }, moves: [] }, { refs: [...refs] });
}
function table(fmt, r, o) {
  const F = C.FORMATS[fmt], sides = []; let no = 0, left = [];
  for (let s = 0; s < F.sides; s++) {
    const seats = [];
    for (let p = 0; p < F.seatsPerSide; p++) {
      const mons = [];
      while (mons.length < F.mons) {
        if (!left.length) left = pool.slice();
        const d = o && o.wild && r.next() < .6 ? anyMon(r, ++no) : left.splice(r.int(0, left.length - 1), 1)[0];
        mons.push({ ...d, style: STYLE[r.int(0, STYLE.length - 1)] });
      }
      seats.push({ name: 'P' + s + p, cpu: null, mons });
    }
    sides.push({ name: C.SIDE[s].jp, seats });
  }
  return sides;
}
/* 選べる手の中から、でたらめに1つ */
function anyCmd(st, seat, r) {
  const L = E.legal(st, seat), slots = {}, gone = {};
  for (const s of L.slots) {
    const free = s.switches.filter(x => !gone[x]);
    if (L.phase === 'replace') { const m = free[r.int(0, free.length - 1)]; gone[m] = 1; slots[s.slot] = { a: 'switch', m }; continue; }
    const c = [];
    for (const v of s.moves) if (v.ok) for (const t of v.targets) c.push({ a: 'move', i: v.i, to: { side: t.side, slot: t.slot } });
    if (!c.length || r.next() < .1) c.push({ a: 'hold' });
    if (r.next() < .15) for (const m of free) c.push({ a: 'switch', m });
    const x = c[r.int(0, c.length - 1)]; if (x.a === 'switch') gone[x.m] = 1; slots[s.slot] = x;
  }
  let shout = null;
  if (L.shout.ok && r.next() < .4) { const m = L.shout.mons[r.int(0, L.shout.mons.length - 1)]; if (slots[st.mons[m].slot].a !== 'switch') shout = { m, k: L.shout.kinds[r.int(0, 2)] }; }
  return { slots, shout };
}

/* ---------- 1. でたらめに遊ぶ ---------- */
function healthy(st, ev) {
  const w = [];
  for (const m of st.mons) {
    if (!(m.hp >= 0 && m.hp <= m.maxHp && Number.isInteger(m.hp))) w.push('体力 ' + m.name + ' ' + m.hp + '/' + m.maxHp);
    if (m.dead !== (m.hp <= 0)) w.push('倒れた印と体力がずれとる ' + m.name + ' ' + m.hp);
    if (m.slot >= 0 && (m.dead || st.sides[m.side].slots[m.slot] !== m.id)) w.push('立っとる場所 ' + m.name);
    for (const k in m.buffs) if (!(m.buffs[k].t > 0)) w.push('切れた効き目が残っとる ' + m.name + ' ' + k);
    if (m.slot < 0 && Object.keys(m.buffs).length) w.push('引っこんだのに効き目が残っとる ' + m.name);
    if (m.cd.some(c => !(c >= 0 && c <= 3))) w.push('休みの数 ' + m.name + ' ' + m.cd);
  }
  for (const s of st.sides) {
    s.slots.forEach((id, i) => { if (id >= 0 && st.mons[id].slot !== i) w.push('場の並び'); });
    if (!(s.own >= 0 && s.own <= s.ownMax)) w.push('所持コスト ' + s.own + '/' + s.ownMax);
  }
  if (/NaN|undefined/.test(JSON.stringify(ev)) || JSON.stringify(ev).includes(':null') && ev.some(e => ['hp', 'dmg', 'max', 'own'].some(k => k in e && e[k] == null))) w.push('数でない数');
  return w;
}
function brawl(fmt, seed) {
  const r = new RNG(seed), m = new StMatch({ fmt, seed, sides: table(fmt, r, { wild: 1 }) });
  let b = m.start(); const ev = b.ev.slice(); let w = [], g = 0;
  while (!m.over) {
    if (++g > 200) { w.push('終わらん'); break; }
    for (const s of m.needs()) { const a = m.submit(s, anyCmd(m.st, s, r)); if (!a.ok) w.push('選べると言うた手が通らん: ' + a.msg); }
    b = m.step(); ev.push(...b.ev); w = w.concat(healthy(m.st, b.ev));
  }
  return { m, ev, w };
}
part('でたらめに最後まで遊ぶ', () => {
  const med = [];
  for (const fmt of FMT) {
    const turns = [];
    for (let i = 1; i <= 160; i++) {
      const { m, ev, w } = brawl(fmt, i * 7919);
      ok(!w.length, fmt + ' ' + i + '試合目の数えが合わん', w.slice(0, 3));
      const end = ev.filter(e => e.t === 'end');
      ok(end.length === 1 && ev[ev.length - 1].t === 'end', fmt + ' ' + i + '試合目：決着の知らせは最後に1回だけ', end.length);
      ok(m.turn <= C.RULE.judgeAfter * C.RULE.quarterTurns, fmt + ' 判定より長引かん', m.turn);
      if (m.st.winner >= 0) ok(!m.st.sides[m.st.winner].out && m.st.mons.some(x => x.side === m.st.winner && !x.dead), fmt + ' 勝った陣営に、立っとる子がおる');
      turns.push(m.turn);
    }
    turns.sort((a, b) => a - b); med.push(C.FORMATS[fmt].label + turns[80]);
  }
  return 'ターン数の真ん中 ' + med.join('・');
});

part('通らん手は断る', () => {
  const m = new StMatch({ fmt: 'double', seed: 5, sides: table('double', new RNG(5)) }); m.start();
  const st = JSON.stringify(m.st), L = E.legal(m.st, 0), a = { a: 'move', i: L.slots[0].moves.find(x => x.ok).i, to: { side: 1, slot: 0 } }, b = { a: 'hold' }, own = m.st.seats[0].mons, foe = m.st.seats[1].mons;
  const cases = { '空っぽ': null, '文字': 'x', '片方だけ': { slots: { 0: a } }, '無い技': { slots: { 0: { a: 'move', i: 9 }, 1: b } }, '数でない技': { slots: { 0: { a: 'move', i: '__proto__' }, 1: b } }, '無い場所を狙う': { slots: { 0: { ...a, to: { side: 7, slot: 0 } }, 1: b } },
    '相手の子に交代': { slots: { 0: { a: 'switch', m: foe[2] }, 1: b } }, '出とる子に交代': { slots: { 0: { a: 'switch', m: own[1] }, 1: b } }, '同じ子に2体とも交代': { slots: { 0: { a: 'switch', m: own[2] }, 1: { a: 'switch', m: own[2] } } }, '無い行動': { slots: { 0: { a: 'win' }, 1: b } }, '相手の子に号令': { slots: { 0: b, 1: b }, shout: { m: foe[0], k: 'blast' } } };
  for (const k in cases) { let r; try { r = m.submit(0, cases[k]); } catch (e) { r = { ok: 'こけた ' + e.message }; } ok(r.ok === false && typeof r.msg === 'string' && r.msg, k + ' は、わけを付けて断る', r); }
  ok(JSON.stringify(m.st) === st, '断った手で、試合の中身は動かん');
});

/* ---------- 2. 決定論 ---------- */
part('同じ種なら同じ試合', () => {
  for (const fmt of FMT) for (let i = 1; i <= 12; i++) {
    const a = brawl(fmt, i * 104729), b = brawl(fmt, i * 104729);
    ok(JSON.stringify(a.ev) === JSON.stringify(b.ev), fmt + ' ' + i + '：2回やって同じ');
    const c = new StMatch({ fmt, seed: a.m.seed, sides: a.m.setup }), ev = c.start().ev.slice();
    for (const x of a.m.log) ev.push(...c.feed(x).ev);
    ok(JSON.stringify(ev) === JSON.stringify(a.ev) && JSON.stringify(c.st) === JSON.stringify(a.m.st), fmt + ' ' + i + '：記録から同じ試合を起こせる');
    ok(JSON.stringify(JSON.parse(JSON.stringify(a.m.st))) === JSON.stringify(a.m.st), fmt + ' ' + i + '：状態はJSONで運べる');
  }
});

/* ---------- 3. 隠す ---------- */
part('相手の手の内を隠す', () => {
  let seen = 0, shut = 0;
  for (const fmt of FMT) for (let i = 1; i <= 10; i++) {
    const r = new RNG(i * 31 + 5), sides = table(fmt, r);
    /* 名前を1本ずつ変えとく。渡す文字の中に、まだ見えんはずの名前が混ざっとらんかを探せる */
    let no = 0; for (const s of sides) for (const p of s.seats) p.mons = p.mons.map(d => { const n = ++no; return { ...d, name: 'モン' + n + '号', moves: d.moves.map((v, k) => ({ ...v, name: '秘技' + n + 'の' + k })) }; });
    const m = new StMatch({ fmt, seed: i, sides }), eyes = [undefined, 0, m.st.seats.length - 1];
    let b = m.start(), g = 0;
    for (;;) {
      for (const who of eyes) {
        const text = JSON.stringify([m.batchFor(b, who), m.pack(who)]), side = who == null ? -1 : m.st.seats[who].side;
        for (const x of m.st.mons) {
          if (x.side === side) continue;
          x.moves.forEach((v, k) => { const has = text.includes(v.name); if (m.st.mons[x.id].seen[k]) seen++; else { shut++; ok(!has, fmt + '：まだ使うとらん技の名前がもれとる', v.name + ' 目' + who); } });
        }
        const o = JSON.parse(text);
        for (const x of o[0].view.mons) if (x.side !== side) { ok(x.hid === true && !x.stats && !x.per && x.maxHp === 100 && x.hp <= 100 && !('style' in x), fmt + '：能力・性格・体力の実数は渡さん', x); if (m.st.phase !== 'over') ok(!x.tally, fmt + '：戦績は決着まで渡さん'); }
        o[1].mons.forEach((d, id) => { if (m.st.mons[id].side !== side) ok(d.hid === true && !d.stats && !d.per && !d.style, fmt + '：持ち物にも能力は入っとらん', Object.keys(d)); else ok(!!d.stats, fmt + '：自分の子は全部見える'); });
        ok(!('rng' in o[0].view) && !('seed' in o[0].view), fmt + '：乱数の種は渡さん（先が読めてしまう）');
      }
      if (m.over || ++g > 60) break;
      for (const s of m.needs()) m.submit(s, anyCmd(m.st, s, r));
      b = m.step();
    }
  }
  return '見えた技 ' + seen + '・伏せたまま ' + shut;
});

part('見せ合いから選んだ子は、出てくるまで隠す', () => {
  let hid = 0, came = 0;
  for (const fmt of FMT) for (let i = 1; i <= 6; i++) {
    const F = C.FORMATS[fmt], r = new RNG(i * 131 + 7), sides = []; let no = 0;
    for (let s = 0; s < F.sides; s++) {
      const seats = [];
      for (let p = 0; p < F.seatsPerSide; p++) {
        const all = []; while (all.length < F.maxMons) all.push({ ...pool[r.int(0, pool.length - 1)], name: 'かお' + ++no + 'ばん', style: STYLE[r.int(0, STYLE.length - 1)] });
        const see = all.map(d => ({ name: d.name, types: d.types, cost: d.cost })), o = S.StAI.roster({ mine: all, foes: see, n: F.mons, slots: F.slots, level: i % 4, rng: new RNG(i + no) });
        ok(o.order.length === F.mons && new Set(o.order).size === F.mons && o.order.every(x => all[x]), fmt + '：CPUの選び方が変', o.order);
        seats.push({ name: '席' + no, cpu: i % 3, mons: o.order.map(x => all[x]), roster: all });
      }
      sides.push({ name: '陣営' + s, seats });
    }
    const m = new StMatch({ fmt, seed: i * 3, sides }), eyes = [undefined, 0, m.st.seats.length - 1], packs = eyes.map(w => JSON.parse(JSON.stringify(m.pack(w)))), met = new Set();
    let b = m.start(), g = 0;
    for (;;) {
      for (const e of b.ev) if (e.t === 'send') met.add(e.m);
      if (m.over) break;
      eyes.forEach((who, k) => {
        const x = m.batchFor(b, who), side = who == null ? -1 : m.st.seats[who].side;
        StMatch.reveal(packs[k], JSON.parse(JSON.stringify(x.fresh)));
        /* 顔ぶれ（roster）には全員の名前があって当たり前。それ以外の所に出てきたら、来とることがばれる */
        const text = JSON.stringify([x.ev, x.fresh, x.think, { ...x.view, seats: 0 }, { ...packs[k], seats: 0 }]);
        m.defs.forEach((d, id) => {
          if (m.st.mons[id].side === side) return;
          if (met.has(id)) { came++; ok(packs[k].mons[id].name === d.name && !packs[k].mons[id].anon && x.view.mons[id].name === d.name, fmt + '：出てきたのに名前が分からんまま', d.name); ok(JSON.stringify(packs[k].mons[id].look) === JSON.stringify(d.look), fmt + '：出てきたのに絵が無い', d.name); }
          else { hid++; ok(!text.includes(d.name), fmt + '：まだ出とらん子の名前がもれとる', d.name + ' 目' + who); ok(x.view.mons[id].cost === 0 && !x.view.mons[id].types.length && x.view.mons[id].moves.length === P.MOVES_MAX, fmt + '：コストやタイプや技の数で見分けがつく', x.view.mons[id]); }
        });
      });
      if (++g > 90) { ok(false, fmt + '：終わらん'); break; }
      b = m.step();
    }
    const rep = JSON.parse(JSON.stringify(m.replay())), q = new StMatch(rep); q.start(); for (const x of rep.log) q.feed(x);
    ok(q.st.winner === m.st.winner && q.turn === m.turn, fmt + '：選出のある試合も、リプレイで同じ試合になる');
  }
  return '出た子 ' + came + '・伏せたまま ' + hid;
});

/* ---------- 4. CPUはのぞき見せん ---------- */
part('CPUも、見えんものは見とらん', () => {
  let n = 0;
  for (const fmt of ['single', 'double']) for (let i = 1; i <= 10; i++) for (const level of [1, 2, 3]) {
    if (level === 3 && i > 3) continue;
    const r = new RNG(i * 977 + level), sides = table(fmt, r), other = JSON.parse(JSON.stringify(sides)), lib = S.STARTER_MOVES;
    /* 相手（陣営1）の見えん中身だけ、ごっそりすり替える。名前・タイプ・コスト・見た目はそのまま */
    for (const p of other[1].seats) for (const d of p.mons) {
      for (const k of C.STAT) d.stats[k] = 101 - d.stats[k];
      for (const k in d.per) d.per[k] = 100 - d.per[k];
      d.style = STYLE[(STYLE.indexOf(d.style) + 3) % STYLE.length];
      d.moves = [3, 11, 19, 27].map(q => P.byRef(null, 'l:' + lib[(q * i) % lib.length].name));
    }
    const pick = sd => { const m = new StMatch({ fmt, seed: i * 13, sides: sd }); m.start(); return JSON.stringify(m.think(0, level)); };
    ok(pick(sides) === pick(other), fmt + ' 段' + level + '：相手の中身を変えたら、手が変わった（のぞいとる）'); n++;
  }
  return n + '組';
});
part('見せ合いの選び方は、うまいほど勝つ', () => {
  const F = C.FORMATS.single, N = 160; let w = 0;
  for (let g = 0; g < N; g++) {
    const r = new RNG(4000 + g), T = [0, 1].map(() => { const t = [], p = pool.slice(); while (t.length < F.maxMons) t.push({ ...p.splice(r.int(0, p.length - 1), 1)[0], style: STYLE[r.int(0, STYLE.length - 1)] }); return t; }), me = g & 1;
    const o = S.StAI.roster({ mine: T[me], foes: T[1 - me].map(d => ({ name: d.name, types: d.types, cost: d.cost })), n: F.mons, slots: 1, level: 2, rng: new RNG(g + 7) }).order;
    const m = new StMatch({ fmt: 'single', seed: g * 17 + 5, sides: T.map((t, s) => ({ name: '', seats: [{ name: 'P' + s, cpu: 1, mons: s === me ? o.map(i => t[i]) : t.slice(0, F.mons) }] })) });
    m.start(); while (!m.over) m.step(); if (m.st.winner === me) w++;
  }
  ok(w / N > 0.55, '選んだ側が勝ち越す', Math.round(w / N * 100) + '%');
  return '並べたとおりに出す相手に ' + Math.round(w / N * 100) + '%';
});
part('CPUの手はいつも通る', () => {
  for (const fmt of FMT) for (let i = 1; i <= 12; i++) {
    const sides = table(fmt, new RNG(i * 57)); let k = i; for (const s of sides) for (const p of s.seats) p.cpu = k++ % 3;
    const m = new StMatch({ fmt, seed: i * 5, sides }); m.start(); let g = 0;
    while (!m.over && ++g < 100) { const b = m.step(); for (const s in b.think || {}) for (const t of b.think[s]) ok(t.m >= 0, fmt + '：' + t.note); }
    ok(m.over, fmt + ' ' + i + '：CPUどうしで最後まで行く');
  }
});
part('先に考えといても答えは変わらん', () => {
  for (let i = 1; i <= 6; i++) {
    const run = early => { const sides = table('single', new RNG(i * 91)); for (const s of sides) s.seats[0].cpu = 2; const m = new StMatch({ fmt: 'single', seed: i, sides }), ev = m.start().ev.slice(); while (!m.over) { if (early) for (const g = m.ponder(); !g.next().done;); ev.push(...m.step().ev); } return JSON.stringify(ev); };
    ok(run(false) === run(true), i + '：人が考えとる間に進めた時と、その場で考えた時がずれる');
  }
});

/* ---------- 5. 強さの段 ---------- */
part('強さの段は名前どおり', () => {
  /* 種を決めとるけん、何回走らせても同じ数字になる。顔ぶれは先攻後攻を入れかえて2回ずつ */
  const rate = (a, b, n) => {
    let w = 0;
    for (let i = 0; i < n; i++) {
      const sides = table('single', new RNG(900 + (i >> 1))); sides[i & 1].seats[0].cpu = a; sides[1 - (i & 1)].seats[0].cpu = b;
      const m = new StMatch({ fmt: 'single', seed: 77 + i, sides }); m.start(); while (!m.over) m.step();
      if (m.st.winner === (i & 1)) w++;
    }
    return Math.round(w / n * 100);
  };
  const x = rate(1, 0, 120), y = rate(2, 1, 80);
  ok(x >= 55, C.LEVELS ? '1段目 > 0段目' : 'ふつう > よわい', x + '%'); ok(y >= 53, 'つよい > ふつう', y + '%');
  return 'ふつうがよわいに ' + x + '%・つよいがふつうに ' + y + '%';
});

/* ---------- 6. 掟 ---------- */
part('掟を守っとる', () => {
  for (const f of PURE) {
    const t = fs.readFileSync(path.join(ROOT, 'src/stadium', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/([^:'"`\\]|^)\/\/.*$/gm, '$1');
    for (const w of ['Math.random', 'Date.now', 'new Date', 'performance.now', 'setTimeout', 'setInterval']) ok(!t.includes(w), f + ' に ' + w + ' がある（決定論が壊れる）');
    ok(!/\b(alert|confirm)\s*\(/.test(t), f + ' に confirm/alert がある');
  }
  /* 相性表が無い：受ける側のタイプをどう変えても、痛さは同じ */
  const base = P.fromRental(S.StRental.LIST[0]), hit = t => { const m = new StMatch({ fmt: 'single', seed: 3, sides: [0, 1].map(s => ({ name: '', seats: [{ name: 'P', cpu: null, mons: [0, 1, 2].map(k => ({ ...base, uid: s + '-' + k, types: s ? [t] : ['ノーマル'] })) }] })) }); m.start(); return base.moves.map((_, i) => E.estimate(m.st, 0, i, 3).avg); };
  const first = JSON.stringify(hit(TYPE[0])); for (const t of TYPE) ok(JSON.stringify(hit(t)) === first, '受ける側が ' + t + ' だと痛さが変わる（相性表ができとる）');
  /* 育て方：素の数字だけで決まる。コストは動かん。ただ強くなるだけの育て方は無い */
  ok(C.STYLES.length === 7 && C.STYLES[0].k === '', '育て方は「そのまま」と6つ');
  for (const s of C.STYLES) for (const r of S.StRental.LIST) {
    const d = P.fromRental(r), u = P.raised(d.stats, s.k);
    ok(C.STAT.every(k => Number.isInteger(u[k]) && u[k] >= 1 && u[k] <= 100), s.label + '：能力が1〜100に収まる', u);
    if (s.k) { const D = C.STAT.map(k => u[k] - d.stats[k]); ok(D.some(x => x < 0) || C.STAT.some(k => d.stats[k] <= 1), s.label + '：伸びるぶん、必ずどこかが下がる', D); }
    ok(P.fromRental(r, { style: s.k }).cost === d.cost, s.label + '：コストは変わらん');
  }
  /* 必ず倒す技が無い：いちばん硬い子に、いちばん強い技を、いちばん強い子が撃っても、満タンからは落ちん */
  const top = S.STARTER_MOVES.map(r => P.byRef(null, 'l:' + r.name)).filter(m => m.kind !== 'support').sort((a, b) => b.power - a.power)[0];
  const hard = { ...base, uid: 'h', stats: { atk: 50, def: 100, hp: 100, spd: 50, eva: 1, int: 50 } }, fist = { ...base, uid: 'f', stats: { atk: 100, def: 50, hp: 50, spd: 50, eva: 50, int: 100 }, types: [top.type], moves: [top, top, top, top] };
  const m = new StMatch({ fmt: 'single', seed: 1, sides: [fist, hard].map(d => ({ name: '', seats: [{ name: 'P', cpu: null, mons: [d, { ...d, uid: d.uid + 2 }, { ...d, uid: d.uid + 3 }] }] })) }); m.start();
  const e = E.estimate(m.st, 0, 0, 3); ok(e.max < m.st.mons[3].maxHp, top.name + ' が、いちばん硬い子を一撃で落とす', e);
});

console.log(bad.length ? '\nNG ' + bad.length + '件 / 通った ' + good + '件' : '\n通った ' + good + '件');
process.exit(bad.length ? 1 : 0);

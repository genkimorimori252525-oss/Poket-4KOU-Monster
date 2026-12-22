/* ============================================================
   四皇スタジアム：CPUの判断（docs/設計_四皇スタジアム.md §5.2）

   受け取るのは StEngine.viewFor(st, 自分の席) の写しだけ。**人間に見えとらんものはCPUにも見えん。**
   相手の能力も、まだ使っとらん技も、このターン何を出すかも、CPUは知らん。だから人と同じことをする:
     想像 imagine() … 見えとらん所を「並の子ならこのくらい」「このタイプならこの分類の技が多い」で埋める
     観察 learn()   … 受けた痛さ・通った割合・どっちが先に動いたかで、相手の育て方をしぼる（つよい・鬼だけ）

   内訳は必ず残す（掟9・禁止事項24）。種別は今の戦闘と同じ3つ:
     T 基本 … 誰でも見える素の評価
     R 読み … 相手の手を読んで初めて付く評価（三すくみ・相殺・先読み）
     P 性格 … その子の性格

   強さの段:
     0 よわい … Tだけ。ブレも大きい
     1 ふつう … T ＋ 読みを半分
     2 つよい … 候補ごとに、ありえる相手を何十通りも思いえがいて**決着まで打ってみて**、勝った割合で決める。
                相手の育て方も覚えていく
     3 鬼     … それを倍以上の数やる。迷いもほとんど無い
   ============================================================ */
const StAI = (() => {
  const { RULE, BEATS, RANGE_ICON, clamp } = StCfg;
  const E = StEngine;
  const LEVEL = [
    { read: 0,    temp: 17,  noise: 9, swap: 0.35, shout: 0.35 },
    { read: 0.55, temp: 7,   noise: 3, swap: 0.8,  shout: 0.75 },
    { read: 0.9,  temp: 1.2, noise: 0, swap: 1,    shout: 1, learn: true, roll: 48 },
    { read: 1,    temp: 0.4, noise: 0, swap: 1,    shout: 1, learn: true, roll: 110 }
  ];
  /* 常識の強さ：転がし何本ぶんの重みか／待つ・引くを割り引く勝ち目／目で見た点1つが勝ち目いくつぶんか。
     待つ・引くの割引は、本物の盤面で何十回も打ってみて比べた平均（間 −4.4%・交代 −2.5%） */
  const SHY = { n: 60, hold: 0.045, swap: 0.025, eye: 0.0015 };
  const clone = o => JSON.parse(JSON.stringify(o));
  const catOf = mv => (mv.kind === 'support' ? 'support' : mv.range);

  /* ---------- 想像：見えとらん所を埋める ---------- */
  /* 何も知らん相手は「図鑑のまんなかあたりの子」とみなす。コストだけは見えるけん、高い子ほど強いと踏む */
  const MEAN = { atk: 62, def: 46, hp: 56, spd: 45, eva: 28, int: 40 }, MID_COST = 46;
  /* 使っとらん技の見当。[威力, 待ち]。前にあるほど先に当てはめる（主力 → 軽い技 → 大きい技） */
  const HAND = [[36, 1], [27, 0], [45, 2], [34, 1]];
  const RANGES = ['melee', 'ranged', 'remote'];

  /* タイプごとの、技の分類の偏り（技棚を数えるだけ）。「ほのおなら離れて撃ってくる子が多い」を知っとる程度 */
  let lean = null;
  function leanOf(types) {
    if (!lean) {
      lean = { all: { melee: 0, ranged: 0, remote: 0 } };
      for (const { move: m } of StParty.pool(null)) if (m.kind === 'attack') { (lean[m.type] = lean[m.type] || { melee: 0, ranged: 0, remote: 0 })[m.range]++; lean.all[m.range]++; }
    }
    const w = {};
    for (const r of RANGES) { w[r] = lean.all[r] / 56; for (const t of types) if (lean[t]) w[r] += lean[t][r] / Math.max(1, lean[t].melee + lean[t].ranged + lean[t].remote); }
    return w;
  }
  function guessMoves(m) {
    const w = leanOf(m.types), n = { melee: 0, ranged: 0, remote: 0 };
    for (const x of m.moves) if (!x.hid && x.kind === 'attack') n[x.range]++;
    let k = 0;
    return m.moves.map(x => {
      if (!x.hid) return x;
      const range = RANGES.slice().sort((a, b) => w[b] / (1 + 1.6 * n[b]) - w[a] / (1 + 1.6 * n[a]))[0], [power, wait] = HAND[Math.min(k, HAND.length - 1)];
      n[range]++; k++;
      return { maybe: true, name: '？？？', type: m.types[k > 2 ? 1 : 0] || (k > 2 ? '' : m.types[0]), power, range, kind: 'attack', pri: 0, wait, cast: 0.4, clash: 'none', effect: null, foe: true, ex: null };
    });
  }
  const SPARE = () => ({ dealt: 0, taken: 0, ko: 0, dodge: 0, clash: 0, read: 0, turns: 0 });
  const common = cost => { const up = clamp(cost / MID_COST, 0.7, 1.35), s = {}; for (const k in MEAN) s[k] = clamp(Math.round(MEAN[k] * up), 5, 95); return s; };   // コストなりの、ふつうの能力
  /* まだ出てきとらん子が誰かは、見せ合いの顔ぶれから「もう見た子」を引いた残りのどれか。くじで当てはめる。
     → 当てはめた子（呼ぶ側が能力を決め直す） */
  function guise(st, rng) {
    const out = [];
    for (const p of st.seats) {
      if (!p.roster) continue;
      const left = p.roster.slice(), hid = [];
      for (const id of p.mons) { const m = st.mons[id], i = m.anon ? -1 : left.findIndex(c => c.name === m.name); if (m.anon) hid.push(m); else if (i >= 0) left.splice(i, 1); }
      for (const m of hid) { const c = left.splice(Math.floor(rng.next() * left.length), 1)[0]; if (c) { m.types = c.types; m.cost = c.cost; out.push(m); } }
    }
    return out;
  }
  /* 写しを、最後まで考えられる形に仕立てる。本物の乱数も渡されとらんけん、仮の種を入れる */
  function imagine(view, rng, K) {
    const st = clone(view);
    st.seed = 1; st.rng = Math.floor(rng.next() * 4294967295) | 0 || 1;
    guise(st, rng);
    for (const m of st.mons) {
      if (!m.tally) m.tally = SPARE();
      if (!m.hid) continue;
      const k = K && K[m.id];
      m.stats = common(m.cost); m.per = { aggr: 50, caut: 50, loyal: 50, self: 50 };
      if (k) {
        /* 素早さは「これより速い」「これより遅い」の間。片側しか分からんなら、そっち寄りに置く */
        const { lo, hi } = k, g = m.stats.spd;
        m.stats.spd = clamp(Math.round(lo != null && hi != null ? (lo + hi) / 2 : lo != null ? Math.max(g, lo + (100 - lo) * 0.25) : hi != null ? Math.min(g, hi * 0.75) : g), 1, 100);
        if (k.atk.length) m.stats.atk = clamp(Math.round(mean(k.atk)), 1, 100);
        /* 打たれ強さは防御と体力のどっちかまでは分からん。両方が同じだけ高い（低い）とみなす */
        if (k.bulk.length) m.stats.def = m.stats.hp = clamp(Math.round((-200 + Math.sqrt(Math.max(0, 40000 - 6.4 * (4000 - mean(k.bulk))))) / 3.2), 1, 100);
      }
      const max = Math.round(RULE.hpBase + m.stats.hp * RULE.hpMul);
      m.hp = m.hp > 0 ? Math.max(1, Math.round(m.hp / m.maxHp * max)) : 0; m.maxHp = max;
      m.moves = guessMoves(m);
    }
    return st;
  }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

  /* 見えとらん所をサイコロで決め直した「ありえる相手」を1人つくる。st0 は imagine() の結果。
     想像を1つに決めつけて先読みすると、「相手のほうが速いけん攻めても無駄」みたいな思い込みで手が縮む。
     ありえる相手を何十通りも相手にして、平均で一番ましな手を選ぶ */
  let bag = null;
  const bell = rng => (rng.next() + rng.next() + rng.next()) / 1.5 - 1;          // -1〜1。まんなかほど出やすい
  function dream(st0, K, rng) {
    if (!bag) bag = StParty.pool(null).map(x => E.compile(x.move));
    const s = E.fork(st0);
    for (const m of guise(s, rng)) m.stats = common(m.cost);
    for (const m of s.mons) {
      if (!m.hid || m.dead) continue;
      const k = K && K[m.id], r = m.hp / m.maxHp, b = m.stats, z = m.stats = { ...b };
      const say = (key, w) => { z[key] = clamp(Math.round(b[key] + bell(rng) * w), 1, 100); };
      if (k && k.atk.length) say('atk', 12 / Math.sqrt(k.atk.length)); else say('atk', 38);
      if (k && k.bulk.length) { say('def', 12); z.hp = clamp(b.hp + b.def - z.def, 1, 100); } else { say('def', 40); say('hp', 38); }
      say('eva', 34); say('int', 38);
      const lo = k && k.lo != null ? k.lo : 1, hi = k && k.hi != null ? k.hi : 100;
      z.spd = lo > 1 || hi < 100 ? clamp(Math.round(lo + (hi - lo) * (lo > 1 && hi < 100 ? rng.next() : lo > 1 ? rng.next() * rng.next() : 1 - rng.next() * rng.next() * 0.9)), 1, 100) : clamp(Math.round(b.spd + bell(rng) * 48), 1, 100);
      m.maxHp = Math.round(RULE.hpBase + z.hp * RULE.hpMul); m.hp = Math.max(1, Math.round(r * m.maxHp));
      const has = {}; for (const x of m.moves) if (!x.maybe) has[x.name] = 1;
      m.moves = m.moves.map(x => {
        if (!x.maybe) return x;
        const own = rng.next() < 0.6;                                              // だいたい6割は自分のタイプの技
        for (let t = 0; t < 30; t++) { const y = bag[Math.floor(rng.next() * bag.length)]; if (!has[y.name] && (!own || t > 24 || m.types.includes(y.type))) { has[y.name] = 1; return y; } }
        return x;
      });
    }
    return s;
  }

  /* ---------- 観察：相手の育て方をしぼる ----------
     使うのは、その席の画面で誰でも見えとることだけ（v0＝解決する前の見え方、ev＝その回の出来事、v1＝後の見え方）。
     K = { 個体番号: { lo, hi＝素早さの下限と上限, atk:[攻撃の見立て…], bulk:[打たれ強さの見立て…] } } */
  const KEEP = 4;
  function learn(K, v0, ev, v1) {
    if (!K || v0.phase !== 'command' || !v0.mons.some(m => m.hid)) return;
    const of = id => K[id] || (K[id] = { lo: null, hi: null, atk: [], bulk: [] });
    const push = (a, x) => { a.push(x); if (a.length > KEEP) a.shift(); };
    const M = v1.mons, order = [], odd = {}, held = {}, shout = {}, fresh = {};
    for (const e of ev) {
      if (e.t === 'act' || e.t === 'foresee') order.push([e.m, e.i]);
      else if (e.t === 'clash') order.push([e.a.m, e.a.i], [e.b.m, e.b.i]);
      else if (e.t === 'hold') held[e.m] = 1;
      else if (e.t === 'shout') shout[e.m] = 1;
      else if (e.t === 'send') fresh[e.m] = 1;
      if ((e.t === 'buff' || e.t === 'unbuff') && e.stat === 'spd' || e.t === 'status' && e.k === 'para' || e.t === 'send') odd[e.m] = 1;   // 途中で速さが変わった子は比べん
    }
    /* どっちが先に動いたか。同じ段の技どうしなら、先に動いたほうが速い */
    for (let a = 0; a < order.length; a++) for (let b = a + 1; b < order.length; b++) {
      const [x, i] = order[a], [y, j] = order[b], A = M[x], B = M[y];
      if (odd[x] || odd[y] || A.hid === B.hid || !A.moves[i] || !B.moves[j] || A.moves[i].pri !== B.moves[j].pri) continue;
      const D = A.hid ? A : B, me = A.hid ? y : x, d0 = v0.mons[D.id], up = d0.buffs.spd ? d0.buffs.spd.d : 0;
      const line = clamp(Math.round(E.speed(v0, me) / (d0.st && d0.st.k === 'para' ? RULE.para.spd : 1) - up), 1, 100), k = of(D.id);
      if (D === A) { k.lo = Math.max(k.lo || 0, line); if (k.hi != null && k.hi < k.lo) k.hi = null; }
      else { k.hi = Math.min(k.hi == null ? 100 : k.hi, line); if (k.lo != null && k.lo > k.hi) k.lo = null; }
    }
    /* 受けた痛さ・通った割合。号令や連携みたいに別の倍率が乗った時は、ややこしいけん数えん */
    let im = null;
    for (const e of ev) for (const r of e.res || (e.t === 'hit' ? [e] : [])) {
      if (r.t !== 'hit' || r.combo || r.cover || r.hits || r.endure || r.delayed || r.i == null) continue;
      const A = M[r.by], D = M[r.m];
      if (A.hid === D.hid || shout[r.by] || shout[r.m] || held[r.m] || fresh[r.m] || !A.moves[r.i] || A.moves[r.i].hid) continue;
      if (e.t === 'clash' && e.out === 'prevail') continue;
      if (!im) im = imagine(v0, simRng, null);
      const a = im.mons[r.by], d = im.mons[r.m], keep = a.moves;
      a.moves = A.moves;                                             // 初めて使った技でも、もう中身は見えとる
      const est = E.estimate(im, r.by, r.i, r.m, { read: r.read }).avg * (r.lost ? RULE.readLose : 1) * (r.feel === 'big' ? 1.16 : r.feel === 'small' ? 0.84 : 1);
      a.moves = keep;
      if (!(est > 0)) continue;
      if (A.hid) push(of(r.by).atk, clamp((r.dmg / est * (0.5 + E.stat(im, r.by, 'atk') / 100) - 0.5) * 100 - (a.buffs.atk ? a.buffs.atk.d : 0), 1, 110));
      else if (r.hp > 0) push(of(r.m).bulk, clamp(d.maxHp * (100 + E.stat(im, r.m, 'def')) / (r.dmg / 100 * d.maxHp / est), 4300, 40000));
    }
  }
  /* 見立てを言葉に（AIの記録に出す） */
  function hunch(st, K, seat) {
    const side = st.seats[seat].side, o = [];
    for (const f of E.live(st)) {
      const k = f.side !== side && K && K[f.id];
      if (!k) continue;
      const w = [];
      if (k.lo != null || k.hi != null) w.push('素早さ' + (k.lo != null && k.hi != null ? k.lo + '〜' + k.hi : k.lo != null ? k.lo + 'より上' : k.hi + 'より下'));
      if (k.atk.length) w.push('攻撃' + Math.round(mean(k.atk)) + 'くらい');
      if (k.bulk.length) w.push(mean(k.bulk) > 23000 ? 'かたい' : mean(k.bulk) < 15000 ? 'もろい' : '並のかたさ');
      if (w.length) o.push(f.name + 'は ' + w.join('・'));
    }
    return o.length ? '見立て：' + o.join(' ／ ') : '';
  }

  const foesOf = (st, m) => E.live(st).filter(x => x.side !== m.side);
  /* その子が倒れたら、陣営ごと終わるか（控えがもう居らんか、所持コストが尽きる）。見えとる数字だけで分かる */
  const doom = (st, m) => (st.rule.cost && st.sides[m.side].own <= m.cost) || !st.mons.some(x => x.side === m.side && x.id !== m.id && !x.dead);
  const pct = (d, D) => Math.min(d, D.hp) / D.maxHp * 100;
  /* 四つ巴で、その陣営はほかの敵よりどれだけ余力があるか（＋なら先頭）。体力の残りをコストの重みで足す */
  const ahead = (st, m, side) => {
    const P = {}; for (const x of st.mons) if (!x.dead && x.side !== m.side) P[x.side] = (P[x.side] || 0) + x.cost * x.hp / x.maxHp;
    const V = Object.values(P); return V.length > 1 ? clamp((P[side] / mean(V) - 1) * 60, -14, 20) : 0;
  };

  /* 相手が次に何をしてきそうか。素の威力だけで見積もる（ここで読み合いを始めると堂々めぐりになる） */
  function guess(st, f) {
    const out = [];
    f.moves.forEach((mv, i) => {
      if (f.cd[i] > 0) return;
      if (mv.kind === 'support') { out.push({ i, cat: 'support', to: -1, d: 0, s: 14, pri: mv.pri }); return; }
      const ts = E.targetsOf(st, f.id, i).filter(t => t.side !== f.side);
      if (!ts.length) return;
      const wide = E.modeOf(mv) !== 'one';
      for (const t of ts) {
        const e = E.estimate(st, f.id, i, t.m), D = st.mons[t.m];
        const d = e.avg * (1 - e.dodge);
        out.push({ i, cat: mv.range, to: t.m, d, s: pct(d, D) + e.ko * 34 - mv.wait * 2.5, pri: mv.pri, wide, clash: mv.clash, maybe: !!mv.maybe });
      }
    });
    if (!out.length) return [];
    const top = Math.max(...out.map(o => o.s));
    let z = 0; for (const o of out) { o.p = Math.exp((o.s - top) / 11); z += o.p; }
    for (const o of out) o.p /= z;
    return out;
  }

  /* その子が今のまま立っとると受けるダメージの見込み */
  function threat(st, m, G) {
    let d = 0, worst = 0, first = 0;
    for (const f of foesOf(st, m)) for (const g of G[f.id] || []) {
      if (g.to !== m.id) continue;
      d += g.p * g.d; if (g.d > worst) worst = g.d;
      if (E.speed(st, f.id) > E.speed(st, m.id)) first += g.p * g.d;
    }
    return { d, worst, first };
  }

  const statusWorth = { burn: 15, poison: 19, toxic: 25, para: 17 };

  /* 技1つ（狙い1つ）の評価 */
  function scoreMove(st, m, i, t, G, L) {
    const mv = m.moves[i], ex = mv.ex || {}, terms = [];
    const add = (k, n, v) => { if (Math.abs(v) >= 0.5) terms.push([k, n, +v.toFixed(1)]); };
    const th = threat(st, m, G), mode = E.modeOf(mv), hpr = m.hp / m.maxHp;
    const wide = mode === 'foes' || mode === 'all';
    const list = wide ? E.targetsOf(st, m.id, i).map(x => st.mons[x.m]) : t ? [st.mons[t.m]] : [m];

    if (mv.kind === 'support') {
      const D = list[0], e = mv.effect;
      if (e) {
        const cur = D.buffs[e.stat], dup = cur && Math.sign(cur.d) === Math.sign(e.d);
        const left = clamp(e.turns, 1, 4);
        let v = 0;
        if (e.target === 'foe') v = (e.stat === 'atk' ? 0.30 : e.stat === 'spd' ? 0.24 : 0.26) * Math.abs(e.d) * left * 0.55;
        else v = (e.stat === 'atk' ? 0.34 : e.stat === 'def' ? 0.26 : 0.24) * Math.abs(e.d) * left * 0.5 * (0.35 + 0.65 * hpr);
        add('T', '補助の効き', dup ? v * 0.15 : v);
        if (e.stat === 'spd') {
          const s1 = E.speed(st, m.id), f = e.target === 'foe' ? D : foesOf(st, m)[0];
          if (f) { const s2 = E.speed(st, f.id); if (s2 >= s1 && s2 - Math.abs(e.d) < s1) add('R', '素早さが入れかわる', 12 * L.read); }
        }
      }
      if (ex.st && !D.st) add('T', '状態にできる', statusWorth[ex.st[0]] || 15);
      if (ex.trap && D.side !== m.side) add('R', '逃がさない', 5 * L.read);
      if (ex.cover && E.live(st).some(x => x.side === m.side && x.id !== m.id)) {
        const mate = E.live(st).find(x => x.side === m.side && x.id !== m.id), tm = threat(st, mate, G);
        add('R', '味方をかばう', (pct(tm.d, mate) * 0.5 + (tm.d >= mate.hp ? 22 : 0)) * L.read * hpr);
      }
      if (th.first >= m.hp) add('T', '使う前に倒されそう', -22);
    } else {
      let val = 0, koV = 0, readV = 0, riskV = 0, clashV = 0, own = 0, stV = 0;
      for (const D of list) {
        const e = E.estimate(st, m.id, i, D.id), d = e.avg * (1 - e.dodge);
        if (D.side === m.side) { own += pct(d, D) * 0.9 + (e.ko > 0.5 ? 40 : 0); continue; }
        val += pct(d, D);
        koV += e.ko * (1 - e.dodge) * (24 + D.cost * 0.45 + (doom(st, D) ? 40 : 0));
        const faster = E.speed(st, m.id) > E.speed(st, D.id) || mv.pri > 0;
        const g = G[D.id] || [];
        if (e.ko > 0.4 && faster) koV += e.ko * (1 - e.dodge) * Math.min(26, pct(g.reduce((a, x) => a + (x.to === m.id ? x.p * x.d : 0), 0), m) * 0.7);
        for (const x of g) {
          if (x.maybe) continue;                                     // まだ見とらん技の分類は、読んだつもりにならん
          if (x.cat === BEATS[mv.range]) readV += x.p * (e.read - 1) * pct(d, D);
          else if (BEATS[x.cat] === mv.range) riskV += x.p * (1 - RULE.readLose) * pct(d, D);
          if (BEATS[x.cat] === mv.range && (x.to === m.id)) riskV += x.p * (E.readUp(st, D.id) - 1) * pct(x.d, m);
          if (mv.clash !== 'none' && mode === 'one' && x.clash && x.clash !== 'none' && x.to === m.id && !x.wide) {
            const a = mv.power * (0.5 + E.stat(st, m.id, 'atk') / 100) * (mv.clash === 'beam' && x.clash === 'bullet' ? RULE.clashBeam : 1);
            const b = (D.moves[x.i].power) * (0.5 + E.stat(st, D.id, 'atk') / 100) * (x.clash === 'beam' && mv.clash === 'bullet' ? RULE.clashBeam : 1);
            clashV += x.p * (a > b ? pct(x.d, m) * 0.8 : -pct(d, D) * 0.8);
          }
        }
        if (ex.st && !D.st && e.ko < 0.6) stV += (statusWorth[ex.st[0]] || 16) * ex.st[1] * (1 - e.dodge);
        if (ex.foe) stV += Math.abs(ex.foe.d) * 0.3 * ex.foe.p;
        if (ex.flinch && faster) stV += 26 * ex.flinch;
      }
      add('T', '効き目', ex.delay ? val * 0.72 : val);
      add('T', 'とどめ', ex.delay ? koV * 0.3 : koV);
      add('T', '追加効果', stV);
      add('T', '味方を巻きこむ', -own);
      if (ex.recoil) add('T', '反動', -val * ex.recoil * 0.6);
      if (ex.self) add('T', '撃った後のすき', ex.self.d > 0 ? 3 : -4);
      add('T', '次に撃てるまで', -mv.wait * 2.6);
      if (mv.pri < 0 && th.d >= m.hp * 0.8) add('T', '撃つ前に倒されそう', -16);
      if (mv.pri > 0 && th.worst >= m.hp) add('T', '先に動ける', 9);
      add('R', '三すくみで勝てそう', readV * L.read * 1.25);
      add('R', '三すくみで負けそう', -riskV * L.read);
      add('R', 'ぶつけ合い', clashV * L.read * 0.7);
      /* 四つ巴：いちばん余力のある相手から、みんなで削る。放っとくと、その相手が最後に勝つ */
      if (mode === 'one' && st.sides.length > 2) add('R', '先頭をけずる', ahead(st, m, list[0].side) * L.read * Math.min(1, val / 25));
      const dAg = (m.per.aggr - 50) / 100, dCa = (m.per.caut - 50) / 100;
      if (mv.power >= 38) { add('P', '好戦', dAg * 14); add('P', '慎重', -dCa * 7); }
    }
    return terms;
  }

  /* その子が取れる手を、内訳つきで全部並べる */
  function options(st, m, G, L, seatL) {
    const s = seatL.slots.find(x => x.m === m.id), out = [];
    const push = (act, label, terms) => out.push({ act, label, terms, score: terms.reduce((a, t) => a + t[2], 0) });
    const nameOf = id => st.mons[id].name;
    for (const mv of s.moves) {
      if (!mv.ok) continue;
      const M = m.moves[mv.i];
      if (mv.mode === 'one') for (const t of mv.targets) push({ a: 'move', i: mv.i, to: { side: t.side, slot: t.slot } }, M.name + (mv.targets.length > 1 ? '→' + nameOf(t.m) : ''), scoreMove(st, m, mv.i, t, G, L));
      else push({ a: 'move', i: mv.i }, M.name, scoreMove(st, m, mv.i, null, G, L));
    }
    const th = threat(st, m, G), hpr = m.hp / m.maxHp;
    {
      const T = [], add = (k, n, v) => { if (Math.abs(v) >= 0.5) T.push([k, n, +v.toFixed(1)]); };
      add('T', '受けるダメージが減る', pct(th.d, m) * 0.45);
      add('T', 'しのげば倒れん', th.d >= m.hp * 0.9 && th.d * RULE.holdTaken < m.hp ? (doom(st, m) ? 14 : 4) : 0);
      add('T', '待ちが進む', m.cd.reduce((a, c, i) => a + (c > 1 ? 3 + (m.moves[i].power || 20) * 0.1 : 0), 0));
      add('T', '手が止まる', -11);
      add('P', '慎重', (m.per.caut - 50) / 100 * 12); add('P', '好戦', -(m.per.aggr - 50) / 100 * 12);
      push({ a: 'hold' }, '間をとる', T);
    }
    const bestAtk = Math.max(0, ...out.filter(o => o.act.a === 'move').map(o => o.score));
    for (const id of s.switches) {
      const T = [], add = (k, n, v) => { if (Math.abs(v) >= 0.5) T.push([k, n, +v.toFixed(1)]); }, b = st.mons[id];
      /* 出てくる子が代わりに受ける分と、出てきた後の殴り合いの見込み */
      let inD = 0, outBest = 0, curBest = 0;
      for (const f of foesOf(st, m)) {
        for (const g of G[f.id] || []) if (g.to === m.id || g.wide) inD += g.p * E.estimate(st, f.id, g.i, id).avg * 0.95;
        b.moves.forEach((mv, i) => { if (b.cd[i] <= 0 && mv.kind === 'attack') outBest = Math.max(outBest, pct(E.estimate(st, id, i, f.id).avg, f)); });
        m.moves.forEach((mv, i) => { if (m.cd[i] <= 0 && mv.kind === 'attack') curBest = Math.max(curBest, pct(E.estimate(st, m.id, i, f.id).avg, f)); });
      }
      add('T', 'この子が助かる', th.d >= m.hp * 0.75 && hpr < 0.6 ? 12 + m.cost * 0.22 : 0);
      if (st.rule.cost && st.sides[m.side].own <= m.cost && th.d >= m.hp * 0.75) add('T', '倒れたら負けの子を下げる', 26);
      if (st.rule.cost && st.sides[m.side].own <= b.cost && inD >= b.hp * 0.8) add('T', '出した子が倒れたら負け', -26);
      add('T', '代わりに受ける', -pct(inD, b) * 0.8);
      add('T', '今受けるはずの分', pct(th.d, m) * 0.55);
      add('T', '出した後の強さ', (outBest - curBest) * 0.55);
      add('T', '1手ぶん遅れる', -bestAtk * 0.45 - 7);
      add('T', '控えの体力', (b.hp / b.maxHp - hpr) * 9);
      if (m.st && m.st.k === 'toxic') add('R', 'もうどくを止める', 7 * L.read);
      add('P', '自己保存', (m.per.self - 50) / 100 * 12 * (1 - hpr)); add('P', '好戦', -(m.per.aggr - 50) / 100 * 8);
      add('T', '出し入れの手間', -(1 - L.swap) * 30);
      push({ a: 'switch', m: id }, '交代→' + b.name, T);
    }
    return out;
  }

  /* 2体ぶんの組み合わせ。同じ相手に重ねて倒せるなら得、倒した後に撃つのは無駄 */
  function combine(st, lists) {
    if (lists.length === 1) return lists[0].map(o => ({ acts: [o], score: o.score, extra: [] }));
    const out = [];
    for (const a of lists[0]) for (const b of lists[1]) {
      if (a.act.a === 'switch' && b.act.a === 'switch' && a.act.m === b.act.m) continue;
      const extra = [];
      if (a.act.a === 'move' && b.act.a === 'move' && a.act.to && b.act.to && a.act.to.side === b.act.to.side && a.act.to.slot === b.act.to.slot) {
        const id = st.sides[a.act.to.side].slots[a.act.to.slot], D = st.mons[id];
        if (D && D.side !== a.m.side) {
          const ma = a.m.moves[a.act.i], mb = b.m.moves[b.act.i];
          const da = E.estimate(st, a.m.id, a.act.i, id), db = E.estimate(st, b.m.id, b.act.i, id);
          if (ma.kind === 'attack' && mb.kind === 'attack') {
            const both = da.avg * (1 - da.dodge) + db.avg * (1 - db.dodge), alone = Math.max(da.ko, db.ko);
            if (alone >= 0.8) extra.push(['T', '片方で足りる', -Math.min(a.score, b.score) * 0.7]);
            else if (both >= D.hp) extra.push(['T', '2体がかりで倒せる', 22 + D.cost * 0.3]);
            if (ma.range !== mb.range) extra.push(['T', '連携', pct(Math.min(da.avg, db.avg), D) * 0.2 + 2]);
          }
        }
      }
      if (a.act.a === 'hold' && b.act.a === 'hold') extra.push(['T', '2体とも止まる', -12]);
      if (a.act.a === 'switch' && b.act.a === 'switch') extra.push(['T', '2体とも引く', -16]);
      out.push({ acts: [a, b], extra, score: a.score + b.score + extra.reduce((x, t) => x + t[2], 0) });
    }
    return out;
  }

  const toCmd = (combo, shout) => {
    const slots = {};
    for (const o of combo.acts) slots[o.m.slot] = o.act;
    return { slots, shout: shout || null };
  };

  function softmax(list, T, rng) {
    const top = Math.max(...list.map(o => o.score));
    let z = 0; for (const o of list) { o.p = Math.exp((o.score - top) / T); z += o.p; }
    let r = rng.next() * z, pick = list[list.length - 1];
    for (const o of list) { r -= o.p; if (r <= 0) { pick = o; break; } }
    for (const o of list) o.p /= z;
    return pick;
  }

  /* 席ひとつぶんの手の一覧（強い順） */
  function plans(st, seat, L, rng) {
    const SL = E.legal(st, seat), G = {};
    for (const m of E.live(st)) G[m.id] = guess(st, m);
    const lists = SL.slots.map(s => {
      const m = st.mons[s.m], o = options(st, m, G, L, SL);
      for (const x of o) { x.m = m; if (L.noise) x.score += (rng.next() - 0.5) * 2 * L.noise; }
      return o.sort((a, b) => b.score - a.score);
    });
    const cut = lists.length > 1 ? 9 : 14;
    return { SL, G, lists, combos: combine(st, lists.map(l => l.slice(0, cut))).sort((a, b) => b.score - a.score) };
  }

  /* ---------- 素直な手 ----------
     「いちばん効く技を撃つだけ」の手。転がす時に、両方ともこれで動かす */
  function quick(st, seat, rng) {
    const S = st.seats[seat], side = st.sides[S.side], slots = {};
    if (st.phase === 'replace') {
      const gone = {};
      for (const slot of S.slots) {
        if (side.slots[slot] >= 0) continue;
        let best = -1, bv = -Infinity;
        for (const id of S.mons) {
          const b = st.mons[id];
          if (b.dead || b.slot >= 0 || gone[id]) continue;
          const v = quickBest(st, b, null).v + b.hp / b.maxHp * 14 + rng.next() * 6;
          if (v > bv) { bv = v; best = id; }
        }
        if (best >= 0) { gone[best] = 1; slots[slot] = { a: 'switch', m: best }; }
      }
      return { slots, shout: null };
    }
    for (const slot of S.slots) {
      const id = side.slots[slot];
      if (id >= 0) slots[slot] = quickBest(st, st.mons[id], rng).act;
    }
    return { slots, shout: null };
  }
  function quickBest(st, m, rng) {
    let v = 5, act = { a: 'hold' };
    for (let i = 0; i < m.moves.length; i++) {
      const mv = m.moves[i];
      if (m.cd[i] > 0) continue;
      const mode = E.modeOf(mv);
      if (mv.kind === 'support') {
        if (!rng) continue;
        const e = mv.effect, x = 6 + rng.next() * 16;
        if (x <= v || (e && e.target !== 'foe' && m.buffs[e.stat])) continue;
        if (mode === 'one') { const f = foesOf(st, m)[0]; if (!f || (e && f.buffs[e.stat]) || (!e && f.st)) continue; v = x; act = { a: 'move', i, to: { side: f.side, slot: f.slot } }; }
        else { v = x; act = { a: 'move', i }; }
        continue;
      }
      let sum = 0, bestV = -Infinity, bestT = null;
      for (const D of st.mons) {
        if (D.slot < 0 || D.dead || D.id === m.id || st.sides[D.side].out) continue;
        if (D.side === m.side) { if (mode === 'all') sum -= pct(E.estimate(st, m.id, i, D.id).avg, D); continue; }
        const e = E.estimate(st, m.id, i, D.id), hurt = pct(e.avg, D);
        let x = hurt * (1 - e.dodge) + e.ko * 22;
        /* 四つ巴の先読みで全員が「いちばん痛い相手」だけを殴ると、逃げきる1人を誰も止めん未来ばかり見てしまう */
        if (mode === 'one' && st.sides.length > 2) x += ahead(st, m, D.side) * Math.min(1, hurt / 25) * 0.6;
        sum += x; if (x > bestV) { bestV = x; bestT = D; }
      }
      if (!bestT) continue;
      const x = (mode === 'one' ? bestV : sum) - mv.wait * 2.5 + (rng ? rng.next() * 9 : 0);
      if (x > v) { v = x; act = mode === 'one' ? { a: 'move', i, to: { side: bestT.side, slot: bestT.slot } } : { a: 'move', i }; }
    }
    return { v, act };
  }
  const simRng = new RNG(1);

  /* ---------- 転がし ----------
     1手打ったあと、両方とも素直な動きで**決着まで**転がして、勝った割合を数える。
     「間をとる」「交代」は、得か損かが何手も先に出る。数手先の盤面の点だけで比べとったら必ず良く見えすぎて、
     つよいCPUがふつうに負け越した。最後まで打ってみた答えは、本物の盤面で確かめた答えとよう合う */
  function playout(st, cmds, side, seed) {
    const s = E.fork(st);
    s.rng = seed; simRng.s = seed;
    E.resolve(s, cmds);
    for (let g = 0; g < 80 && s.phase !== 'over'; g++) { const c = {}; for (const id of E.needs(s)) c[id] = quick(s, id, simRng); E.resolve(s, c); }
    if (s.phase !== 'over' || s.winner < 0) return 0.5;
    return s.winner === side ? 1 : (s.sides.length - s.sides[side].rank) / s.sides.length * 0.4;       // 四つ巴は、勝てんでも長く残ったほうがまし
  }
  /* 候補（list）を、同じ「ありえる相手」・同じサイコロで n 回ずつ転がして、勝ち目を出す。見込みの無い候補は途中で外す */
  function* trial(st, seat, list, n, K, rng) {
    const side = st.seats[seat].side, T = list.map(c => ({ c, cmd: toCmd(c), sum: 0, n: 0 })), others = E.needs(st).filter(x => x !== seat);
    const top = () => Math.max(...T.map(t => t.sum / Math.max(1, t.n)));
    let live = T;
    for (let k = 0; k < n; k++) {
      const w = dream(st, K, rng), seed = Math.floor(rng.next() * 4294967295) | 0 || 1, cmds = {};
      for (const x of others) cmds[x] = quick(w, x, rng);
      for (const t of live) { t.sum += playout(w, { ...cmds, [seat]: t.cmd }, side, seed); t.n++; }
      yield;
      if (k === (n >> 2) || k === (n >> 1)) { const best = top(); live = T.filter(t => t.sum / t.n > best - (k === n >> 2 ? 0.16 : 0.09)); if (live.length < 2) break; }
    }
    return T.map(t => ({ p: t.sum / t.n, n: t.n }));
  }

  function* decide(st, seat, L, level, rng, K) {
    const P = plans(st, seat, L, rng), many = P.lists.length > 1;
    let combos = P.combos, pick = null;
    if (L.roll && combos.length > 1) {
      /* 目で見た点（options）で候補をしぼって、転がして勝ち目を比べる。候補を何本も比べると「たまたま良い目が出た手」を
         一番良いと選んでしまうけん、転がした数が少ないうちは、常識（目で見た点の差・待つと引くは攻めより少し低い）へ寄せる */
      const push = c => c.acts.every(o => o.act.a === 'move'), A = combos.filter(push).slice(0, many ? 6 : 5), B = combos.filter(c => !push(c)).slice(0, many ? 3 : 4);
      const list = A.concat(B), w = yield* trial(st, seat, list, L.roll, K, rng), best = A.length ? A[0].score : B[0].score, mid = w.reduce((a, x) => a + x.p * x.n, 0) / w.reduce((a, x) => a + x.n, 0);
      list.forEach((c, i) => {
        const t = w[i].n / (w[i].n + SHY.n), shy = !A.length ? 0 : c.acts.reduce((a, o) => a + (o.act.a === 'hold' ? SHY.hold : o.act.a === 'switch' ? SHY.swap : 0), 0);
        const sense = mid + clamp((c.score - best) * SHY.eye, -0.15, 0.05) - shy;
        c.win = w[i].p; c.odds = t * c.win + (1 - t) * sense;
      });
      const top = Math.max(...list.map(c => c.odds));
      for (const c of list) c.score = (c.odds - top) * 100;
      combos = list.sort((x, y) => y.score - x.score);
      pick = softmax(combos, L.temp, rng);
    }
    if (!pick) pick = softmax(combos, L.temp, rng);
    return { P, combos, pick, shout: shout(st, seat, P, pick, L, level, rng) };
  }

  /* 号令。残しておけんけん、クォーターの終わりに近いほど気軽に使う */
  function shout(st, seat, P, pick, L, level, rng) {
    if (!P.SL.shout.ok) return null;
    if (rng.next() > L.shout) return null;
    const left = RULE.quarterTurns - ((st.turn - 1) % RULE.quarterTurns) - 1;      // このクォーターの残りターン
    const need = [2, 6, 10, 14][Math.min(3, left)];
    let best = null;
    const say = (m, k, v, why) => { v *= 1; if (v > need && (!best || v > best.v)) best = { m: m.id, k, v, why }; };
    for (const o of pick.acts) {
      const m = o.m, ob = E.obedience(st, m.id), th = threat(st, m, P.G);
      if (o.act.a === 'switch') continue;
      if (o.act.a === 'move' && m.moves[o.act.i].kind === 'attack') {
        const list = o.act.to ? [st.mons[st.sides[o.act.to.side].slots[o.act.to.slot]]] : foesOf(st, m);
        let v = 0;
        for (const D of list) {
          if (!D) continue;
          const e = E.estimate(st, m.id, o.act.i, D.id), up = 1 + RULE.shout.blast * ob;
          v += pct(e.avg * (up - 1), D) * (1 - e.dodge);
          if (e.ko < 0.5 && e.avg * up >= D.hp) v += 20;
        }
        say(m, 'blast', v, '今なら押しきれる');
      }
      const hurt = pct(th.d, m);
      say(m, 'guard', hurt * RULE.shout.guard * ob + (th.d >= m.hp * 0.8 && m.hp / m.maxHp >= RULE.shout.endureHp ? 20 * ob : 0), '倒れそうな一撃に備える');
      say(m, 'dodge', hurt * RULE.shout.dodge * ob * 1.05 + (th.d >= m.hp * 0.8 ? 14 * ob : 0), 'ここは避けたい');
    }
    return best;
  }

  /* ---------- 外から呼ぶもの ---------- */
  /* choose は一気に、chooseG は小分けに考える（答えは同じ）。人が選んどる間に少しずつ進めておけば、
     決めた瞬間に画面が引っかからん。古いスマホやと「鬼」の1手に0.4秒ほどかかるけん */
  const choose = (view, seat, o) => { for (const g = chooseG(view, seat, o); ;) { const r = g.next(); if (r.done) return r.value; } };
  function* chooseG(view, seat, o) {
    const level = clamp(o.level | 0, 0, 3), L = LEVEL[level], rng = o.rng, K = L.learn ? o.memo : null, st = imagine(view, rng, K);
    const r = yield* decide(st, seat, L, level, rng, K);
    const cmd = toCmd(r.pick, r.shout ? { m: r.shout.m, k: r.shout.k } : null);
    return { cmd, think: explain(st, r, L, hunch(st, K, seat)) };
  }

  /* 画面の「CPUの考え」に出す形。1体ごとに候補を強い順に並べ、内訳と選ぶ確率を付ける */
  function explain(st, r, L, seen) {
    return r.P.lists.map((list, k) => {
      const m = list[0].m, sum = new Map();
      for (const c of r.combos) {
        const o = c.acts[k], x = sum.get(o) || { p: 0, odds: 0, extra: [] };
        x.p += c.p || 0;
        if (c.odds > x.odds) x.odds = c.odds;
        if (c === r.pick) x.extra = c.extra;
        sum.set(o, x);
      }
      const win = r.pick.acts[k];
      const picks = list.map(o => {
        const x = sum.get(o) || { p: 0, odds: 0, extra: [] };
        const terms = o.terms.concat(x.extra);
        return { i: o.act.a === 'move' ? o.act.i : -1, to: o.act.a === 'switch' ? o.act.m : -1, odds: x.odds > 0 ? +x.odds.toFixed(3) : null, label: o.label, icon: o.act.a === 'move' ? RANGE_ICON[catOf(m.moves[o.act.i])] : '', score: +o.score.toFixed(1), p: +x.p.toFixed(3), terms, win: o === win };
      }).sort((a, b) => (b.win - a.win) || b.p - a.p || b.score - a.score).slice(0, 6);
      const s = r.shout && r.shout.m === m.id ? '号令「' + StCfg.SHOUT[r.shout.k].label + '」：' + r.shout.why : '';
      return { m: m.id, name: m.name, picks, note: [s, k ? '' : seen].filter(Boolean).join('　') };
    });
  }

  /* 倒れた後に誰を出すか */
  function replace(view, seat, o) {
    const level = clamp(o.level | 0, 0, 3), L = LEVEL[level], rng = o.rng, st = imagine(view, rng, L.learn ? o.memo : null), SL = E.legal(st, seat), gone = {}, slots = {}, think = [];
    for (const s of SL.slots) {
      const list = s.switches.filter(id => !gone[id]).map(id => {
        const b = st.mons[id], T = [], add = (k, n, v) => { if (Math.abs(v) >= 0.5) T.push([k, n, +v.toFixed(1)]); };
        let atk = 0, def = 0, fast = 0;
        const foes = foesOf(st, b);
        for (const f of foes) {
          b.moves.forEach((mv, i) => { if (b.cd[i] <= 0 && mv.kind === 'attack') atk = Math.max(atk, pct(E.estimate(st, id, i, f.id).avg, f) + E.estimate(st, id, i, f.id).ko * 22); });
          let w = 0; f.moves.forEach((mv, i) => { if (mv.kind === 'attack') w = Math.max(w, pct(E.estimate(st, f.id, i, id).avg, b)); });
          def += w / foes.length;
          if (E.speed(st, id) > E.speed(st, f.id)) fast += 1 / foes.length;
        }
        add('T', '与えられるダメージ', atk); add('T', '受けるダメージ', -def * 0.7); add('T', '先に動ける', fast * 11); add('T', 'のこり体力', b.hp / b.maxHp * 12);
        add('P', '好戦', (b.per.aggr - 50) / 100 * 6);
        return { id, label: b.name, icon: '', terms: T, score: T.reduce((a, t) => a + t[2], 0) + (rng.next() - 0.5) * 2 * L.noise };
      }).sort((a, b) => b.score - a.score);
      if (!list.length) continue;
      const p = softmax(list, Math.max(2, L.temp), rng);
      gone[p.id] = 1; slots[s.slot] = { a: 'switch', m: p.id };
      think.push({ m: p.id, name: st.mons[p.id].name, note: '次に出す子をえらんだ', picks: list.map(x => ({ i: -1, to: x.id, label: x.label, icon: '', score: +x.score.toFixed(1), p: +(x.p || 0).toFixed(3), terms: x.terms, win: x === p })) });
    }
    return { cmd: { slots, shout: null }, think };
  }

  /* ---------- 選出 ----------
     見せ合いのあと、誰を・どの順で出すか。相手について見えとるのは、名前・タイプ・コストだけ（人と同じ条件）。
     1体ずつの向き合いを総当たりで見積もって、相手の顔ぶれ全体に当たりがよい組を選ぶ。
     o = {mine:[MonDef], foes:[{name,types,cost}], n:出す数, slots:場に並ぶ数, level, rng, cost:false＝コストのルール無し} → {order:[手持ちの番号…], think} */
  function roster(o) {
    const n = Math.min(o.n, o.mine.length), L = LEVEL[o.level] || LEVEL[1], rng = o.rng || new RNG(1), all = o.mine.map((_, i) => i);
    if (!o.level || !o.foes.length) return { order: all.slice(0, n), think: [] };           // よわい子は並べたとおりに出す
    const dummy = StParty.pool(null).slice(0, 4).map(x => x.move), blank = {}; for (const k in MEAN) blank[k] = 50;
    const foes = o.foes.map(f => ({ name: f.name, types: f.types, cost: f.cost, stats: blank, per: {}, moves: dummy }));
    const st = imagine(E.viewFor(E.create({ fmt: 'single', seed: 1, sides: [o.mine, foes].map(mons => ({ seats: [{ mons }] })) }).state, 0), rng), M = st.mons.slice(0, o.mine.length), F = st.mons.slice(o.mine.length);
    /* 1ターンに何割けずれるか。休みの長い技は、そのぶん割り引く。2本目も見るのは、主力を休ませとる間があるけん */
    const rate = (A, D) => {
      const v = A.moves.map((mv, i) => { if (mv.kind === 'support') return 0; const e = E.estimate(st, A.id, i, D.id); return Math.min(1.05, e.avg / D.maxHp) * (1 - e.dodge) / (1 + mv.wait * 0.35) * (o.slots > 1 && E.modeOf(mv) !== 'one' ? 1.2 : 1); }).sort((a, b) => b - a);
      return v[0] * 0.65 + (v[1] || 0) * 0.35;
    };
    const G = M.map(A => F.map(D => ({ hit: rate(A, D), hurt: rate(D, A), fast: clamp((E.speed(st, A.id) - E.speed(st, D.id)) / 100, -1, 1) * 0.12 })));
    const val = g => g.hit - g.hurt + g.fast, mean1 = (a, f) => a.reduce((x, y) => x + f(y), 0) / a.length, fog = all.map(() => (rng.next() - 0.5) * L.noise * 0.05);
    /* 強い子ばかり並べると、2体たおれた所で所持コストが尽きる。安い子には、安いなりの値打ちがある */
    const dear = i => (o.cost === false ? 0 : (M[i].cost - 45) * 0.006), own = i => mean1(G[i], val) + fog[i] - dear(i);
    let best = null;
    for (let bits = 1; bits < 1 << all.length; bits++) {
      const set = all.filter(i => bits >> i & 1); if (set.length !== n) continue;
      /* 相手の1体ごとに「いちばん向いとる子」が居るか、と、組の地力 */
      const v = mean1(F.map((_, j) => j), j => Math.max(...set.map(i => val(G[i][j]) + fog[i] - dear(i)))) * 0.55 + mean1(set, own) * 0.45;
      if (!best || v > best.v) best = { set, v };
    }
    /* 先頭。いつも一番の子から出したら読まれるけん、近い点の子にもゆずる */
    const order = best.set.slice().sort((a, b) => own(b) - own(a)), lead = softmax(order.map(i => ({ i, score: own(i) * 100 })), 5, rng);
    order.splice(order.indexOf(lead.i), 1); order.unshift(lead.i);
    const pc = x => +(x * 100).toFixed(1);
    return { order, think: all.map(i => ({ m: i, label: M[i].name, pick: order.indexOf(i) + 1, score: pc(own(i)), terms: [['T', '攻める', pc(mean1(G[i], g => g.hit))], ['T', '受ける', pc(-mean1(G[i], g => g.hurt))], ['R', '先に動けそう', pc(mean1(G[i], g => g.fast))], ['T', 'コストの重さ', pc(-dear(i))]] })) };
  }

  return { LEVEL, choose, chooseG, replace, imagine, learn, roster };
})();

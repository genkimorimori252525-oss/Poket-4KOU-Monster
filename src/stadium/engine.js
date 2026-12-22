/* ============================================================
   四皇スタジアム：ルール本体（docs/設計_四皇スタジアム.md §2・§4）

   入力（全員ぶんの cmd）を渡すと、1ターンを解決して**イベント列**を返す。
   絵も音も時計も知らん。同じ状態と同じ入力なら、どこで動かしても必ず同じ結果になる。
   乱数は state.rng だけ。Math.random() は使わん（掟1）。

   ⚠ ターンの途中だけで使う値（誰が間をとったか・もう動いたか等）は state に置かず
     その場の T に入れる。state に置くと消し忘れが次のターンへ漏れて、
     あとで原因の分からんズレになる（f.lastMove の前科）。
   ============================================================ */
const StEngine = (() => {
  const { RULE, FORMATS, BEATS, STATUS, clamp } = StCfg;
  const clone = o => JSON.parse(JSON.stringify(o));
  /* CPUが「ここから決着まで打ってみる」時の軽い写し。試合中に書きかわる所だけを写し、技と素の能力は同じものを指す（clone の10倍ほど速い） */
  function fork(st) {
    return { ...st, sides: st.sides.map(s => ({ ...s, slots: s.slots.slice() })), seats: st.seats.map(p => ({ ...p })), delayed: st.delayed.slice(),
      mons: st.mons.map(m => {
        const b = {};
        for (const k in m.buffs) b[k] = { ...m.buffs[k] };
        return { ...m, cd: m.cd.slice(), seen: m.seen.slice(), buffs: b, st: m.st ? { ...m.st } : null, tally: { ...m.tally } };
      }) };
  }

  const R = new RNG(1);                                  // 器だけ使い回す。中身は毎回 state から出して戻す
  function rnd(st) { R.s = st.rng; const v = R.next(); st.rng = R.s; return v; }
  const chance = (st, p) => p >= 1 || rnd(st) < p;
  const pickOf = (st, n) => n < 2 ? 0 : Math.min(n - 1, Math.floor(rnd(st) * n));

  /* ---------- 技を試合用に組み直す ---------- */
  /* 光線として飛ぶ描き方。ここに無い遠距離は弾として扱う（作り直した技は自分で clashKind を持っとる） */
  const BEAM_GEN = { beam: 1, hydro_pump: 1, flamethrower: 1, roar_time: 1, solar_beam: 1 };
  function clashOf(m, ex) {
    if (m.kind === 'support' || m.range !== 'ranged' || (ex && (ex.delay || ex.spread))) return 'none';
    const k = m.fx && m.fx.clashKind;
    if (k === 'beam' || k === 'bullet') return k;
    return m.fx && BEAM_GEN[m.fx.generator] ? 'beam' : 'bullet';
  }
  function compile(m) {
    const ex = StExtra.of(m.name), sup = m.kind === 'support';
    const e = sup ? m.effect : null;
    return {
      name: m.name, type: m.type, power: sup ? 0 : m.power, range: m.range, kind: sup ? 'support' : 'attack',
      pri: ex && ex.pri != null ? ex.pri : m.cast <= RULE.fastCast ? 1 : m.cast >= RULE.slowCast ? -1 : 0,
      wait: StParty.waitOf(m.cooldown), cast: m.cast, clash: clashOf(m, ex),
      effect: e && e.stat ? { stat: e.stat, d: Math.round(e.delta * RULE.supportMul), target: e.target,
        turns: clamp(Math.round(e.dur / RULE.supportTurnSec), RULE.supportTurnMin, RULE.supportTurnMax) } : null,
      foe: sup ? !!(e && e.target === 'foe') : true, ex: ex || null
    };
  }
  const modeOf = mv => mv.ex && mv.ex.spread ? mv.ex.spread : (mv.kind === 'support' && !mv.foe) ? 'self' : 'one';

  /* ---------- 能力 ---------- */
  /* 見えとらん相手の能力は、まんなかの50とみなす（viewFor が隠した写しでも落ちんように） */
  const NONE = 50;
  function stat(m, k) { const b = m.buffs[k]; return clamp(Math.round((m.stats ? m.stats[k] : NONE) + (b ? b.d : 0)), 1, RULE.statMax); }
  function speedOf(m) { return Math.max(1, Math.round(stat(m, 'spd') * (m.st && m.st.k === 'para' ? RULE.para.spd : 1))); }
  /* 今の戦闘と同じ式（計画9.3）。忠実で上がり、賢さで下がる */
  function obedience(m) { return clamp(0.25 + (m.per ? m.per.loyal : NONE) / 100 * 0.95 - stat(m, 'int') / 100 * 0.30, 0.05, 1); }
  function quarterOf(turn) { return Math.max(1, Math.ceil(turn / RULE.quarterTurns)); }
  function bonusOf(q) { for (const [lim, b] of RULE.quarterBonus) if (q <= lim) return b; return 1; }

  /* ---------- 作る ---------- */
  function create(o) {
    const F = FORMATS[o.fmt] || FORMATS.single;
    const seed = (o.seed >>> 0) || 1;
    const st = { v: 1, fmt: F.id, seed, rng: seed, turn: 0, quarter: 0, phase: 'command',
      rule: { cost: true, ...(o.rule || {}) }, sides: [], seats: [], mons: [], delayed: [], winner: null, why: '' };
    o.sides.forEach((s, si) => {
      const side = { id: si, name: s.name || '', own: 0, ownMax: 0, out: false, rank: 0, slots: new Array(F.slots).fill(-1) };
      st.sides.push(side);
      s.seats.forEach((p, k) => {
        /* roster＝見せ合いで見せた顔ぶれ。この中から選んで出してきた時だけ入る（全員出とるなら、伏せる意味が無い） */
        const roster = p.roster && p.roster.length > p.mons.length ? p.roster.map(d => ({ name: d.name, types: d.types.filter(Boolean), cost: d.cost })) : null;
        const seat = { id: st.seats.length, side: si, name: p.name || '', shoutQ: 0, mons: [], roster,
          slots: s.seats.length > 1 ? [k] : Array.from({ length: F.slots }, (_, i) => i) };
        st.seats.push(seat);
        for (const d of p.mons) {
          const stats = StParty.raised(d.stats, d.style), max = Math.round(RULE.hpBase + stats.hp * RULE.hpMul);
          const m = { id: st.mons.length, seat: seat.id, side: si, name: d.name, types: d.types.filter(Boolean), stats,
            per: { ...d.per }, cost: d.cost, hp: max, maxHp: max, slot: -1, met: false, dead: false, moves: d.moves.map(compile),
            cd: d.moves.map(x => (StParty.waitOf(x.cooldown) >= RULE.bigWait ? RULE.bigFirst : 0)), seen: d.moves.map(() => false), buffs: {}, st: null, trap: 0,
            tally: { dealt: 0, taken: 0, ko: 0, dodge: 0, clash: 0, read: 0, turns: 0 } };
          st.mons.push(m); seat.mons.push(m.id);
          side.own += RULE.ownPerMon;
        }
      });
      side.ownMax = side.own * RULE.ownMaxMul;
    });
    const ev = [{ t: 'begin', fmt: st.fmt }];
    for (const seat of st.seats) seat.slots.forEach((slot, i) => { if (seat.mons[i] != null) enter(st, ev, seat.mons[i], slot, 'first'); });
    nextTurn(st, ev);
    return { state: st, ev };
  }

  const at = (st, side, slot) => { const s = st.sides[side]; const id = s && !s.out ? s.slots[slot] : -1; return id >= 0 ? st.mons[id] : null; };
  const live = st => st.sides.flatMap(s => s.out ? [] : s.slots.filter(id => id >= 0).map(id => st.mons[id]));
  const benchOf = (st, seat) => seat.mons.filter(id => !st.mons[id].dead && st.mons[id].slot < 0);

  function enter(st, ev, id, slot, why) {
    const m = st.mons[id];
    m.slot = slot; m.met = true; m.buffs = {}; m.trap = 0;
    st.sides[m.side].slots[slot] = id;
    ev.push({ t: 'send', m: id, side: m.side, slot, why, hp: m.hp, max: m.maxHp });
  }
  function leave(st, m) { if (m.slot >= 0) st.sides[m.side].slots[m.slot] = -1; m.slot = -1; m.buffs = {}; m.trap = 0; if (m.st && m.st.k === 'toxic') m.st.n = 0; }

  function nextTurn(st, ev) {
    st.turn++; st.phase = 'command';
    const q = quarterOf(st.turn);
    if (q !== st.quarter) { st.quarter = q; if (q > 1) ev.push({ t: 'quarter', q, bonus: bonusOf(q) }); }
    ev.push({ t: 'turn', n: st.turn, q });
  }

  /* ---------- 誰が何を選べるか ---------- */
  function emptyNeeds(st, seat) {
    if (st.sides[seat.side].out) return [];
    const empty = seat.slots.filter(s => st.sides[seat.side].slots[s] < 0);
    return empty.slice(0, benchOf(st, seat).length);
  }
  function needs(st) {
    if (st.phase === 'over') return [];
    if (st.phase === 'replace') return st.seats.filter(p => emptyNeeds(st, p).length).map(p => p.id);
    return st.seats.filter(p => !st.sides[p.side].out && p.slots.some(s => st.sides[p.side].slots[s] >= 0)).map(p => p.id);
  }
  /* 範囲技は、当たる敵が多いほど1体ぶんが軽くなる */
  const spreadOf = (side, list) => RULE.spread[clamp(list.filter(x => x.side !== side).length, 1, RULE.spread.length) - 1];
  function targetsOf(st, m, mv) {
    const mode = modeOf(mv);
    if (mode === 'self') return [{ side: m.side, slot: m.slot, m: m.id }];
    const out = [];
    for (const x of live(st)) {
      if (x.id === m.id) continue;
      if (x.side === m.side && mode !== 'all') continue;
      out.push({ side: x.side, slot: x.slot, m: x.id });
    }
    return out;
  }
  function legal(st, seatId) {
    const seat = st.seats[seatId], side = st.sides[seat.side], bench = benchOf(st, seat);
    if (st.phase === 'replace')
      return { phase: 'replace', slots: emptyNeeds(st, seat).map(slot => ({ slot, m: -1, moves: [], hold: false, switches: bench.slice(), trapped: false })), shout: { ok: false, kinds: [], mons: [] } };
    const slots = [], mons = [];
    for (const slot of seat.slots) {
      const id = side.slots[slot];
      if (id < 0) continue;
      const m = st.mons[id]; mons.push(id);
      slots.push({
        slot, m: id, hold: true, trapped: m.trap > 0, switches: m.trap > 0 ? [] : bench.slice(),
        moves: m.moves.map((mv, i) => {
          const t = targetsOf(st, m, mv);
          return { i, mode: modeOf(mv), cd: m.cd[i], targets: t, ok: m.cd[i] <= 0 && t.length > 0, why: m.cd[i] > 0 ? 'wait' : t.length ? '' : 'no_target' };
        })
      });
    }
    const ok = seat.shoutQ !== st.quarter && mons.length > 0;
    return { phase: st.phase, slots, shout: { ok, kinds: ok ? Object.keys(StCfg.SHOUT) : [], mons: ok ? mons : [] } };
  }

  /* 入力の検査。通ったものだけを、足りんところを埋めた形で返す。
     番号は本物の整数だけ。`|0` で丸めよったら、"__proto__" や 0.9 が0番になって、選んどらん技が出た */
  const no = v => (Number.isInteger(v) ? v : -1);
  function check(st, seatId, cmd) {
    const bad = msg => ({ ok: false, msg, cmd: null });
    if (!needs(st).includes(seatId)) return bad('いまは入力の番じゃない');
    if (!cmd || typeof cmd !== 'object' || !cmd.slots || typeof cmd.slots !== 'object') return bad('入力の形がちがう');
    const L = legal(st, seatId), out = { slots: {}, shout: null }, gone = {};
    for (const s of L.slots) {
      const a = cmd.slots[s.slot];
      if (!a || typeof a !== 'object') return bad('まだ決まっていない枠がある');
      if (a.a === 'switch') {
        const id = no(a.m);
        if (s.trapped) return bad('うずにとらわれて交代できない');
        if (!s.switches.includes(id)) return bad('その子は出せない');
        if (gone[id]) return bad('同じ子を2つの枠には出せない');
        gone[id] = 1; out.slots[s.slot] = { a: 'switch', m: id };
      } else if (L.phase === 'replace') return bad('出す子をえらんで');
      else if (a.a === 'hold') out.slots[s.slot] = { a: 'hold' };
      else if (a.a === 'move') {
        const mv = s.moves[no(a.i)];
        if (!mv) return bad('その技は無い');
        if (!mv.ok) return bad(mv.why === 'wait' ? 'その技はまだ撃てない' : '相手がいない');
        const o = { a: 'move', i: mv.i };
        if (mv.mode === 'one') {
          const t = a.to && mv.targets.find(x => x.side === a.to.side && x.slot === a.to.slot);
          if (!t && mv.targets.length > 1) return bad('ねらう相手をえらんで');
          o.to = { side: (t || mv.targets[0]).side, slot: (t || mv.targets[0]).slot };
        }
        out.slots[s.slot] = o;
      } else return bad('知らない行動');
    }
    if (cmd.shout && L.phase === 'command') {
      const k = cmd.shout.k, m = no(cmd.shout.m);
      if (!L.shout.ok) return bad('号令はこのクォーターでもう使った');
      if (!L.shout.kinds.includes(k) || !L.shout.mons.includes(m)) return bad('その号令は出せない');
      const slot = st.mons[m].slot;
      if (out.slots[slot] && out.slots[slot].a === 'switch') return bad('引っこむ子に号令は出せない');
      out.shout = { m, k };
    }
    return { ok: true, msg: '', cmd: out };
  }

  /* ---------- 計算 ---------- */
  function rawDamage(st, A, mv, D) {
    let p = mv.power;
    if (mv.ex && mv.ex.speedy) p *= 1 + clamp((speedOf(A) - speedOf(D)) / 100, 0, mv.ex.speedy);
    let d = p * (0.5 + stat(A, 'atk') / 100) * 100 / (100 + stat(D, 'def')) * RULE.K;
    if (A.types.includes(mv.type)) d *= RULE.stab;
    if (A.st && A.st.k === 'burn') d *= RULE.burn.dealt;
    return d * bonusOf(st.quarter) * FORMATS[st.fmt].k;
  }
  const rollWidth = A => RULE.rollBase + (1 - clamp(stat(A, 'int'), 0, 100) / 100) * RULE.rollInt;
  const readBonus = A => 1 + RULE.read * (RULE.readMin + (1 - RULE.readMin) * clamp(stat(A, 'int'), 0, 100) / 100);
  function dodgeBase(A, mv, D) {
    if (mv.ex && (mv.ex.sure || mv.ex.delay)) return 0;
    const e = stat(D, 'eva') / 100, i = clamp(stat(D, 'int'), 0, 100) / 100;
    let p = e * RULE.dodgeEva + i * e * RULE.dodgeInt + clamp(stat(A, 'int'), 0, 100) / 100 * RULE.dodgeRead;
    return p * (mv.pri < 0 ? RULE.dodgeSlow : mv.pri > 0 ? RULE.dodgeFast : 1);
  }
  /* 画面の「だいたいこのくらい」とCPUの見積もりに使う。乱数は引かん。相手の手は知らん前提 */
  function estimate(st, mId, i, tId, o) {
    o = o || {};
    const A = st.mons[mId], D = st.mons[tId], mv = A && A.moves[i];
    if (!mv || mv.hid || !D || mv.kind === 'support') return { min: 0, avg: 0, max: 0, ko: 0, dodge: mv && D ? dodgeBase(A, mv, D) : 0, read: 1 };
    let d = rawDamage(st, A, mv, D), w = rollWidth(A);
    if (mv.ex && mv.ex.spread) d *= spreadOf(A.side, targetsOf(st, A, mv));
    if (o.read) d *= readBonus(A);
    const lo = mv.ex && mv.ex.sharp ? 1 : 1 - w, hi = 1 + w;
    const min = Math.max(1, Math.round(d * lo)), max = Math.max(1, Math.round(d * hi));
    const ko = D.hp <= min ? 1 : D.hp > max ? 0 : (max - D.hp + 1) / Math.max(1, max - min + 1);
    return { min, avg: d * (lo + hi) / 2, max, ko, dodge: clamp(dodgeBase(A, mv, D), 0, RULE.dodgeMax), read: readBonus(A) };
  }

  /* ---------- 1ターン ---------- */
  function resolve(st, cmds) {
    if (st.phase === 'over') return [];
    const ev = [];
    if (st.phase === 'replace') {
      for (const id of needs(st)) {
        const c = cmds[id];
        if (!c) throw new Error('入れ替えの入力が足りない: 席' + id);
        const seat = st.seats[id];
        for (const slot of emptyNeeds(st, seat)) enter(st, ev, c.slots[slot].m, slot, 'replace');
      }
      nextTurn(st, ev);
      return ev;
    }

    const T = { shout: {}, hold: {}, fresh: {}, cover: {}, moved: {}, flinch: {}, numb: {}, used: {}, hits: {}, plan: {}, tie: {}, end: false };
    const seats = needs(st);
    for (const id of seats) if (!cmds[id]) throw new Error('入力が足りない: 席' + id);

    /* 1. 号令 */
    for (const id of seats) {
      const s = cmds[id].shout;
      if (!s) continue;
      const m = st.mons[s.m], ob = obedience(m);
      st.seats[id].shoutQ = st.quarter;
      T.shout[m.id] = { k: s.k, ob };
      ev.push({ t: 'shout', seat: id, side: m.side, m: m.id, k: s.k, pow: +ob.toFixed(3), ok: ob >= 0.4 });
    }

    /* 2. 間をとる → 3. 交代 */
    const swaps = [];
    for (const id of seats) {
      const seat = st.seats[id];
      for (const slot of seat.slots) {
        const m = at(st, seat.side, slot), a = m && cmds[id].slots[slot];
        if (!a) continue;
        T.tie[m.id] = rnd(st);
        if (a.a === 'hold') { T.hold[m.id] = 1; T.moved[m.id] = 1; ev.push({ t: 'hold', m: m.id }); }
        else if (a.a === 'switch') swaps.push({ m, to: a.m, slot });
        else T.plan[m.id] = { i: a.i, to: a.to || null };
      }
    }
    swaps.sort((a, b) => speedOf(b.m) - speedOf(a.m) || T.tie[a.m.id] - T.tie[b.m.id]);
    for (const s of swaps) {
      ev.push({ t: 'recall', m: s.m.id, side: s.m.side, slot: s.slot });
      leave(st, s.m); enter(st, ev, s.to, s.slot, 'switch');
      T.moved[s.to] = 1; T.fresh[s.to] = 1;
    }

    /* 4. 技。1体動くたびに順番を見直す（素早さが変わったらすぐ効く） */
    for (;;) {
      let next = null;
      for (const m of live(st)) {
        const p = T.plan[m.id];
        if (!p || T.moved[m.id]) continue;
        if (!next) { next = m; continue; }
        const a = m.moves[p.i].pri - next.moves[T.plan[next.id].i].pri || speedOf(m) - speedOf(next) || T.tie[next.id] - T.tie[m.id];
        if (a > 0) next = m;
      }
      if (!next) break;
      act(st, ev, T, next);
      if (st.phase === 'over') return ev;
    }

    endTurn(st, ev, T);
    if (st.phase === 'over') return ev;

    const need = st.seats.filter(p => emptyNeeds(st, p).length).map(p => p.id);
    if (st.turn >= RULE.judgeAfter * RULE.quarterTurns) { judge(st, ev); return ev; }
    if (need.length) { st.phase = 'replace'; ev.push({ t: 'need', seats: need }); }
    else nextTurn(st, ev);
    return ev;
  }

  function use(st, T, m, i) { T.moved[m.id] = 1; T.used[m.id] = i; m.cd[i] = m.moves[i].wait; m.seen[i] = true; }
  /* しびれで動けんか。くじは1ターンに1回だけ。ぶつけ合いは相手の番も一緒に使うけん、自分の番より先に聞かれることがある */
  function numb(st, T, m) { if (!m.st || m.st.k !== 'para') return false; if (T.numb[m.id] == null) T.numb[m.id] = chance(st, RULE.para.stop); return T.numb[m.id]; }
  /* その陣営で、いま味方をかばっとる子（倒れとったら居らん） */
  function guardOf(st, T, side) { const g = T.cover[side]; return g != null && !st.mons[g].dead && st.mons[g].slot >= 0 ? st.mons[g] : null; }

  function act(st, ev, T, A) {
    const plan = T.plan[A.id], i = plan.i, mv = A.moves[i], ex = mv.ex || {};
    if (T.flinch[A.id]) { T.moved[A.id] = 1; ev.push({ t: 'fail', m: A.id, i, why: 'flinch' }); return; }
    if (numb(st, T, A)) { T.moved[A.id] = 1; ev.push({ t: 'fail', m: A.id, i, why: 'para' }); return; }

    /* 狙いを決める。もう居らんかったら、同じ陣営の残り → よその陣営の順に向き直る */
    const mode = modeOf(mv);
    let list, cover = false;
    if (mode === 'self') list = [A];
    else if (mode === 'one') {
      let D = plan.to ? at(st, plan.to.side, plan.to.slot) : null;
      if (!D || D.side === A.side) {
        const foes = live(st).filter(x => x.side !== A.side);
        const same = plan.to ? foes.filter(x => x.side === plan.to.side) : [];
        const pickFrom = same.length ? same : foes;
        D = pickFrom.length ? pickFrom[pickOf(st, pickFrom.length)] : null;
      }
      const g = D && guardOf(st, T, D.side);
      if (g && g !== D) { D = g; cover = true; }
      list = D ? [D] : [];
    } else list = live(st).filter(x => x.id !== A.id && (mode === 'all' || x.side !== A.side));
    if (!list.length) { T.moved[A.id] = 1; ev.push({ t: 'fail', m: A.id, i, why: 'no_target' }); return; }

    /* みらいよち：今は当てん。場所に予約する */
    if (ex.delay) {
      const D = list[0]; use(st, T, A, i);
      st.delayed.push({ at: st.turn + ex.delay, side: D.side, slot: D.slot, by: A.id, i });
      ev.push({ t: 'foresee', m: A.id, i, name: mv.name, side: D.side, slot: D.slot, turns: ex.delay });
      return;
    }

    /* 相殺：遠距離どうしが互いを狙っとる時だけ。
       自分がかばわれとるなら、相手の弾が向かう先はかばう子やけん、ぶつからん。しびれて撃ち返せん相手ともぶつからん */
    if (mode === 'one' && mv.clash !== 'none') {
      const B = list[0], q = T.plan[B.id], g = guardOf(st, T, A.side);
      if (q && !T.moved[B.id] && !T.flinch[B.id] && (!g || g === A)) {
        const mb = B.moves[q.i];
        if (mb.clash !== 'none' && modeOf(mb) === 'one' && q.to && q.to.side === A.side && q.to.slot === A.slot && !numb(st, T, B)) return clash(st, ev, T, A, i, B, q.i);
      }
    }

    use(st, T, A, i);
    const e = { t: 'act', m: A.id, i, name: mv.name, type: mv.type, range: mv.range, kind: mv.kind, pri: mv.pri,
      to: list.map(x => x.id), spread: mode === 'foes' || mode === 'all', cover, res: [] };
    ev.push(e);

    if (mv.kind === 'support') {
      for (const D of list) {
        if (D.side !== A.side && rnd(st) < dodgeChance(T, A, mv, D) * 0.7) { D.tally.dodge++; e.res.push({ t: 'dodge', m: D.id, by: A.id, i }); continue; }
        if (mv.effect) buff(st, ev, D, A, mv.effect.stat, mv.effect.d, mv.effect.turns);
        if (ex.st) status(st, ev, D, A, ex.st);
        if (ex.trap && D.side !== A.side) { D.trap = ex.trap + 1; ev.push({ t: 'trap', m: D.id, by: A.id, turns: ex.trap }); }
      }
      if (ex.cover && live(st).some(x => x.side === A.side && x.id !== A.id)) { T.cover[A.side] = A.id; ev.push({ t: 'cover', m: A.id }); }      // 1対1で「味方の前に立ちはだかった」と言うたら嘘になる
      return;
    }

    const mul = e.spread ? spreadOf(A.side, list) : 1;
    const hit = [];
    for (const D of list) {
      if (rnd(st) < dodgeChance(T, A, mv, D)) { D.tally.dodge++; e.res.push({ t: 'dodge', m: D.id, by: A.id, i }); continue; }
      e.res.push(strike(st, T, A, i, D, { mul, cover }));
      hit.push(D);
    }
    aftermath(st, ev, T, A, mv, hit, e.res);
  }

  function dodgeChance(T, A, mv, D) {
    if (mv.ex && (mv.ex.sure || mv.ex.delay)) return 0;
    let p = dodgeBase(A, mv, D);
    if (T.hold[D.id]) p += RULE.dodgeHold;
    const s = T.shout[D.id];
    if (s && s.k === 'dodge') p += RULE.shout.dodge * s.ob;
    return clamp(p, 0, RULE.dodgeMax);
  }

  /* 三すくみ：相手が**このターンに選んだ**攻撃技の分類に勝っとるか（1）負けとるか（-1） */
  function reads(T, A, mv, D) {
    const q = T.plan[D.id];
    if (!q || D.side === A.side) return 0;
    const mb = D.moves[q.i];
    if (mb.maybe || mv.maybe) return 0;                      // CPUの想像の中だけの話。見えとらん技の分類は読みようが無いけん五分
    return mb.kind !== 'attack' ? 0 : BEATS[mv.range] === mb.range ? 1 : BEATS[mb.range] === mv.range ? -1 : 0;
  }

  function strike(st, T, A, i, D, o) {
    const mv = A.moves[i], ex = mv.ex || {};
    let d = rawDamage(st, A, mv, D) * (o.mul || 1);
    const rd = o.noRead ? 0 : reads(T, A, mv, D), read = rd > 0, lost = rd < 0;
    if (read) { d *= readBonus(A); A.tally.read++; }
    if (lost) d *= RULE.readLose;
    const sa = T.shout[A.id], sd = T.shout[D.id];
    if (sa && sa.k === 'blast') d *= 1 + RULE.shout.blast * sa.ob;
    const guard = sd && sd.k === 'guard' && !ex.pierce;
    if (guard) d *= 1 - RULE.shout.guard * sd.ob;
    if (T.hold[D.id] && !ex.pierce) d *= RULE.holdTaken;
    if (T.fresh[D.id]) d *= RULE.switchTaken;
    const prev = T.hits[D.id] || (T.hits[D.id] = []);
    const combo = prev.some(h => h.m !== A.id && h.side === A.side && h.range !== mv.range) && A.side !== D.side;
    if (combo) d *= RULE.combo;
    prev.push({ m: A.id, side: A.side, range: mv.range });

    const w = rollWidth(A);
    const roll = () => { const r = 1 + (rnd(st) * 2 - 1) * w; return ex.sharp && r < 1 ? 2 - r : r; };
    let dmg, hits = null, feel = 'normal';
    if (ex.multi) {
      const n = ex.multi[0] + pickOf(st, ex.multi[1] - ex.multi[0] + 1), mid = (ex.multi[0] + ex.multi[1]) / 2;
      hits = []; dmg = 0;
      for (let k = 0; k < n; k++) { const x = Math.max(1, Math.round(d / mid * roll())); hits.push(x); dmg += x; }
      feel = n >= ex.multi[1] ? 'big' : n <= ex.multi[0] ? 'small' : 'normal';
    } else {
      const r = roll();
      dmg = Math.max(1, Math.round(d * r));
      feel = r >= RULE.bigRoll ? 'big' : r <= RULE.smallRoll ? 'small' : 'normal';
    }
    let endure = false;
    if (dmg >= D.hp && guard && D.hp >= D.maxHp * RULE.shout.endureHp && D.hp > 1 && chance(st, sd.ob)) { endure = true; dmg = D.hp - 1; if (hits) hits = null; }
    const real = Math.min(D.hp, dmg);
    D.hp -= real; D.tally.taken += real; if (A.side !== D.side) A.tally.dealt += real;
    return { t: 'hit', m: D.id, by: A.id, i, dmg, real, hp: D.hp, max: D.maxHp, read, lost, combo, feel, hits, endure, cover: !!o.cover, delayed: !!o.delayed };
  }

  /* 当たった後のもろもろ。順番: 追加効果 → 反動・吸収 → 自分の変化 → 倒れる */
  function aftermath(st, ev, T, A, mv, hit, res) {
    const ex = mv.ex || {};
    let dealt = 0;
    for (const r of res) if (r.t === 'hit') dealt += r.real;      // 余った分（オーバーキル）は反動に数えん
    for (const D of hit) {
      if (D.hp <= 0) continue;
      if (ex.st) { if (chance(st, ex.st[1])) status(st, ev, D, A, ex.st); }
      if (ex.foe && chance(st, ex.foe.p)) buff(st, ev, D, A, ex.foe.stat, ex.foe.d, ex.foe.turns);
      if (ex.flinch && T && T.plan[D.id] && !T.moved[D.id] && chance(st, ex.flinch)) { T.flinch[D.id] = 1; ev.push({ t: 'flinch', m: D.id }); }
    }
    faint(st, ev, hit.filter(D => D.hp <= 0), A);
    if (st.phase === 'over' || A.dead || A.slot < 0) return;
    if (ex.drain && dealt > 0) {
      const h = Math.min(A.maxHp - A.hp, Math.max(1, Math.round(dealt * ex.drain)));
      if (h > 0) { A.hp += h; ev.push({ t: 'heal', m: A.id, heal: h, hp: A.hp, max: A.maxHp }); }
    }
    if (ex.self && hit.length && chance(st, ex.self.p)) buff(st, ev, A, A, ex.self.stat, ex.self.d, ex.self.turns);
    if (ex.recoil && dealt > 0) {
      const d = Math.max(1, Math.round(dealt * ex.recoil)), real = Math.min(A.hp, d);
      A.hp -= real; A.tally.taken += real;
      ev.push({ t: 'recoil', m: A.id, dmg: d, hp: A.hp, max: A.maxHp });
      if (A.hp <= 0) faint(st, ev, [A], null);
    }
  }

  function clash(st, ev, T, A, i, B, j) {
    const ma = A.moves[i], mb = B.moves[j];
    const lead = clamp((speedOf(A) - speedOf(B)) / 50, -1, 1) * RULE.clashTiming;
    const score = (m, mv, t) => mv.power * (0.5 + stat(m, 'atk') / 100) * (m.types.includes(mv.type) ? RULE.stab : 1) * (1 + t)
      * (T.shout[m.id] && T.shout[m.id].k === 'blast' ? 1 + RULE.shout.blast * T.shout[m.id].ob : 1);
    let sa = score(A, ma, lead), sb = score(B, mb, -lead);
    if (ma.clash === 'beam' && mb.clash === 'bullet') sa *= RULE.clashBeam;
    if (mb.clash === 'beam' && ma.clash === 'bullet') sb *= RULE.clashBeam;
    use(st, T, A, i); use(st, T, B, j);
    const ratio = Math.min(sa, sb) / Math.max(sa, sb);
    const out = ratio >= RULE.clashCancel ? 'cancel' : ratio >= RULE.clashPrevail ? 'prevail' : 'pierce';
    const W = sa >= sb ? A : B, L = W === A ? B : A, wi = W === A ? i : j;
    const e = { t: 'clash', a: { m: A.id, i, name: ma.name, score: Math.round(sa) }, b: { m: B.id, i: j, name: mb.name, score: Math.round(sb) },
      out, win: out === 'cancel' ? -1 : W.id, kind: ma.clash === mb.clash ? ma.clash : 'cross', res: [] };
    ev.push(e);
    if (out === 'cancel') return;
    W.tally.clash++;
    /* 撃ち負けた側はもう身動きが取れん。避けられず、そのまま受ける */
    e.res.push(strike(st, T, W, wi, L, { mul: out === 'prevail' ? RULE.clashPrevailPower : 1, noRead: true }));
    aftermath(st, ev, T, W, W.moves[wi], [L], e.res);
  }

  /* ---------- 変化・状態・倒れる ---------- */
  function buff(st, ev, D, by, k, d, turns) {
    const b = D.buffs[k];
    let ext = false;
    if (b && Math.sign(b.d) === Math.sign(d)) {          // 重ねがけは期限だけ延びる（今の戦闘と同じ）
      ext = Math.abs(b.d) >= Math.abs(d);
      b.d = ext ? b.d : d; b.t = Math.max(b.t, turns); b.on = st.turn;
    } else {
      const n = (b ? b.d : 0) + d;
      if (!n) delete D.buffs[k]; else D.buffs[k] = { d: n, t: turns, on: st.turn };
    }
    ev.push({ t: 'buff', m: D.id, by: by.id, stat: k, d, turns, ext });
  }
  function status(st, ev, D, by, s) {
    if (D.st || D.dead) return;
    const k = s[0] === 'any' ? ['burn', 'poison', 'para'][pickOf(st, 3)] : s[0];
    D.st = { k, t: RULE[k].turns, n: 0, by: by.id, on: st.turn };
    ev.push({ t: 'status', m: D.id, by: by.id, k, turns: RULE[k].turns });
  }

  /* 1つの技で何体も同時に倒れることがある（味方を巻きこむ技も）。
     **全員を倒してから、陣営の負けを決める。** 1体ずつ決着まで進めとったら、先の1体で試合が終わった時に
     残りの子が「体力0やのに倒れとらん」まま残った（でたらめ対戦640試合の検査で見つけた）。
     相手から先に数えるけん、相打ちなら撃ったほうの勝ち */
  function faint(st, ev, list, by) {
    const mine = by ? by.side : -1, down = list.filter(D => !D.dead).sort((a, b) => (a.side === mine) - (b.side === mine));
    for (const D of down) fall(st, ev, D, by);
    for (const id of new Set(down.map(D => D.side))) {
      const side = st.sides[id];
      if (st.phase === 'over' || side.out) continue;
      if (!st.mons.some(m => m.side === id && !m.dead)) sideOut(st, ev, side, 'wipe');
      else if (st.rule.cost && side.own <= 0) sideOut(st, ev, side, 'cost');
    }
  }
  function fall(st, ev, D, by) {
    const side = st.sides[D.side], foe = by && by.side !== D.side ? by : null;
    D.dead = true; D.hp = 0; leave(st, D); D.st = null;
    if (foe) foe.tally.ko++;
    ev.push({ t: 'faint', m: D.id, by: by ? by.id : -1 });
    if (st.rule.cost) {
      side.own = Math.max(0, side.own - D.cost);
      ev.push({ t: 'own', side: side.id, d: -D.cost, own: side.own, max: side.ownMax, why: 'ko' });
      if (foe && !st.sides[foe.side].out) {
        const s = st.sides[foe.side], g = Math.min(s.ownMax - s.own, Math.round(COST.gainOn(foe.cost, D.cost)));
        if (g > 0) { s.own += g; ev.push({ t: 'own', side: s.id, d: g, own: s.own, max: s.ownMax, why: 'gain' }); }
      }
    }
  }

  function sideOut(st, ev, side, why) {
    if (side.out) return;
    side.rank = st.sides.filter(s => !s.out).length;
    side.out = true;
    for (const id of side.slots.slice()) if (id >= 0) leave(st, st.mons[id]);      // 場から下りるんやけん、能力変化も消す（コスト切れなら、まだ立っとる子も下りる）
    st.delayed = st.delayed.filter(x => x.side !== side.id);
    ev.push({ t: 'out', side: side.id, rank: side.rank, why });
    const left = st.sides.filter(s => !s.out);
    if (left.length <= 1) finish(st, ev, left.length ? left[0].id : -1, why);
  }

  function finish(st, ev, win, why) {
    st.phase = 'over'; st.winner = win; st.why = why;
    if (win >= 0) st.sides[win].rank = 1;
    const ranks = st.sides.slice().sort((a, b) => a.rank - b.rank || a.id - b.id).map(s => s.id);
    ev.push({ t: 'end', win, why, ranks });
  }

  /* 時間切れの判定：残りの所持コスト → 残り体力の割合。全部同じなら引き分け */
  function judge(st, ev) {
    const left = st.sides.filter(s => !s.out);
    const hp = s => { const ms = st.mons.filter(m => m.side === s.id); return ms.reduce((a, m) => a + m.hp / m.maxHp, 0) / ms.length; };
    const key = s => [st.rule.cost ? s.own / (s.ownMax / RULE.ownMaxMul) : 0, hp(s)];
    const sorted = left.map(s => ({ s, k: key(s) })).sort((a, b) => b.k[0] - a.k[0] || b.k[1] - a.k[1]);
    const same = sorted.length > 1 && sorted[0].k[0] === sorted[1].k[0] && sorted[0].k[1] === sorted[1].k[1];
    sorted.forEach((x, i) => { x.s.rank = i + 1; });
    finish(st, ev, same ? -1 : sorted[0].s.id, 'judge');
  }

  /* ---------- ターンの終わり ---------- */
  function endTurn(st, ev, T) {
    const order = live(st).sort((a, b) => speedOf(b) - speedOf(a) || a.id - b.id);
    for (const m of order) {
      if (m.dead || m.slot < 0 || !m.st) continue;
      const k = m.st.k, tick = RULE[k].tick;
      if (!tick) continue;
      m.st.n++;
      const d = Math.max(1, Math.round(m.maxHp * tick * (k === 'toxic' ? m.st.n : 1))), real = Math.min(m.hp, d);
      m.hp -= real; m.tally.taken += real;
      const by = st.mons[m.st.by];
      if (by && by.side !== m.side) by.tally.dealt += real;
      ev.push({ t: 'tick', m: m.id, k, dmg: d, hp: m.hp, max: m.maxHp });
      if (m.hp <= 0) { faint(st, ev, [m], by && by.id !== m.id ? by : null); if (st.phase === 'over') return; }
    }

    const due = st.delayed.filter(x => x.at <= st.turn);
    st.delayed = st.delayed.filter(x => x.at > st.turn);
    for (const x of due) {
      const A = st.mons[x.by], D = at(st, x.side, x.slot);
      if (!D) { ev.push({ t: 'fail', m: A.id, i: x.i, why: 'no_target', delayed: true }); continue; }
      /* 撃った側の号令と連携は、2ターン前の技には乗らん。受ける側の「間」「出てきたばかり」「ふんばれ！」は効く */
      const h = strike(st, { ...T, plan: {}, hits: {}, shout: { [D.id]: T.shout[D.id] } }, A, x.i, D, { delayed: true, noRead: true });
      ev.push(h);
      if (D.hp <= 0) { faint(st, ev, [D], A); if (st.phase === 'over') return; }
    }

    for (const m of st.mons) {
      if (m.dead) continue;
      const on = m.slot >= 0;
      if (on) m.tally.turns++;
      /* 待ち時間は控えでも進む。間をとった子は1つ余計に進む */
      for (let i = 0; i < m.cd.length; i++) {
        if (m.cd[i] > 0 && T.used[m.id] !== i) m.cd[i] = Math.max(0, m.cd[i] - (T.hold[m.id] ? 2 : 1));
      }
      if (!on) continue;
      for (const k of Object.keys(m.buffs)) {
        const b = m.buffs[k];
        if (b.on === st.turn) continue;                    // かかったターンは数えん
        if (--b.t <= 0) { delete m.buffs[k]; ev.push({ t: 'unbuff', m: m.id, stat: k }); }
      }
      if (m.trap > 0) m.trap--;
      if (m.st) {
        if (!RULE[m.st.k].tick && m.st.on === st.turn) continue;
        if (--m.st.t <= 0) { const k = m.st.k; m.st = null; ev.push({ t: 'cure', m: m.id, k }); }
      }
    }
  }

  function giveUp(st, sideId) {
    const ev = [];
    if (st.phase === 'over' || !st.sides[sideId] || st.sides[sideId].out) return ev;
    sideOut(st, ev, st.sides[sideId], 'giveup');
    if (st.phase !== 'over' && st.phase === 'replace' && !needs(st).length) nextTurn(st, ev);
    return ev;
  }

  const catOf = mv => mv.kind === 'support' ? 'support' : mv.range;

  /* ---------- 誰に何が見えるか ----------
     **相手の能力と、まだ使っとらん技は隠す。** 同じ顔の四皇モンでも、どう育てて何を覚えさせたかは
     出して・撃って・受けてみて初めて分かる。そこの探り合いがこのゲームの駆け引きやけん
     （鴨川「育成によって起きる駆け引きと読み合いだろ？」）。

     はじめは「全部見せる」にしとった。伏せると三すくみがただの運になる、と測って決めたことやったけど、
     それは「何も知らんまま選ぶ」1手目の話で、技は使えば残るし、タイプで分類も偏る。読む材料は試合の中で増えていく。

     見える … 名前・タイプ・体力の割合・状態・能力変化・コスト・**一度使った技**
     見えん … 能力の数字・性格・育て方・まだ使っとらん技・体力の実数（割合に直してから渡す）
     　　　　 見せ合いから選んで出してきた相手は、**だれが来とるのかも、出てくるまで分からん**（anon。候補は seat.roster）

     who = 席の番号（その陣営のぶんは全部見える）／ 省略 = 観客（どっちも見えん）／ 'all' = 全部（リプレイ・CPU観戦） */
  const UNKNOWN = '？？？';
  const sideOf = (st, who) => (who != null && st.seats[who] ? st.seats[who].side : -1);
  const anon = (st, id) => !st.mons[id].met && !!st.seats[st.mons[id].seat].roster && st.phase !== 'over';
  const pc = (x, max) => (x > 0 ? Math.max(1, Math.round(x / max * 100)) : 0);
  function viewFor(st, who) {
    const v = clone(st), side = sideOf(st, who);
    delete v.rng; delete v.seed;
    if (who === 'all') return v;
    for (const m of v.mons) {
      if (st.phase !== 'over') delete m.tally;                 // 戦績（与えた量など）は決着がついてから
      if (m.side === side) continue;
      m.hid = true;
      m.hp = pc(m.hp, m.maxHp); m.maxHp = 100;
      delete m.stats; delete m.per;
      m.moves = m.moves.map((x, i) => (m.seen[i] ? x : { hid: true }));
      m.cd = m.cd.map((c, i) => (m.seen[i] ? c : 0));
      if (!anon(st, m.id)) continue;
      m.anon = true; m.name = UNKNOWN; m.types = []; m.cost = 0;
      m.moves = Array.from({ length: StParty.MOVES_MAX }, () => ({ hid: true })); m.cd = m.moves.map(() => 0); m.seen = m.moves.map(() => false);     // 技の数で見分けがつかんように
    }
    return v;
  }
  /* イベントも同じ目で配る。見えん相手の数字は「最大体力に対する割合」に直してから渡す。
     画面がうっかり書いても、通信の中身をのぞいても、実数は出てこん */
  const HEAR = p => (p >= 0.75 ? 0.9 : p >= 0.4 ? 0.6 : 0.2);     // 号令の効きは、うなずき方くらいしか分からん
  function eventsFor(st, ev, who) {
    if (who === 'all') return ev;
    const side = sideOf(st, who), dark = id => id >= 0 && st.mons[id] && st.mons[id].side !== side;
    const fix = e => {
      let o = e;
      if (dark(e.m)) {
        const max = st.mons[e.m].maxHp;
        o = { ...e };
        for (const k of ['hp', 'dmg', 'real', 'heal']) if (o[k] != null) o[k] = pc(o[k], max);
        if (o.max != null) o.max = 100;
        if (o.hits) o.hits = o.hits.map(x => pc(x, max));
        if (o.pow != null) o.pow = HEAR(o.pow);
        if (e.t === 'fail' && !e.delayed) delete o.i;      // 動けんかった手が何やったかは、本人しか知らん（前に見せた技でも、それを選んだことは言わん）
      }
      if (e.res) o = { ...o, res: e.res.map(fix) };
      if (e.t === 'clash') { const z = (e.a.score + e.b.score) / 100 || 1; o = { ...o, a: { ...e.a, score: Math.round(e.a.score / z) }, b: { ...e.b, score: Math.round(e.b.score / z) } }; }
      return o;
    };
    return ev.map(fix);
  }

  return { create, needs, legal, check, resolve, giveUp, viewFor, eventsFor, anon, UNKNOWN, estimate, speed: (st, m) => speedOf(st.mons[m]), stat: (st, m, k) => stat(st.mons[m], k),
    obedience: (st, m) => obedience(st.mons[m]), readUp: (st, m) => readBonus(st.mons[m]), modeOf, catOf, compile, targetsOf: (st, m, i) => targetsOf(st, st.mons[m], st.mons[m].moves[i]),
    bonusOf, quarterOf, clone, fork, live };
})();

/* ============================================================
   四皇スタジアム：試合の進行役（docs/設計_四皇スタジアム.md §5.3）

   ひとりで遊ぶ時はブラウザの中で、みんなで遊ぶ時はサーバーの中で、**同じこれ**が動く。
   進行を2つ書いたら「ソロでは起きんのに通信でだけ起きるズレ」が必ず出るけん、1つに寄せる。

   時計は持たん。時間切れを数えるのは呼ぶ側で、ここは auto(seat) を呼ばれたら埋めるだけ。
   ============================================================ */
class StMatch {
  /* o = {fmt, seed, rule, sides:[{name, seats:[{name, cpu:null|0..3, mons:[MonDef]}]}]} */
  constructor(o) {
    this.fmt = o.fmt; this.seed = (o.seed >>> 0) || 1; this.rule = o.rule || {};
    this.setup = o.sides;
    const { state, ev } = StEngine.create(o);
    this.st = state; this.first = ev; this.n = 0;
    this.defs = []; this.cpu = [];
    for (const s of o.sides) for (const p of s.seats) { this.cpu.push(p.cpu == null ? null : p.cpu | 0); for (const d of p.mons) this.defs.push(d); }
    this.cmds = {};
    this.pre = {};                 // 先に考えておいたCPUの手 {席: {cmd, think}}
    this.memo = state.seats.map(() => ({}));   // 席ごとの「戦いながら分かった相手のこと」。CPUの見立てに使う
    this.log = [];                 // 入力の記録。seed とこれがあれば試合をまるごと再生できる
    this.mind = o.think || {};     // その回のCPUの考え {n: {席: 考え}}。再生の時は記録から受けとる。log に混ぜたら、通信で全員へ配る分まで太る
  }
  get over() { return this.st.phase === 'over'; }
  get turn() { return this.st.turn; }

  start() { return { n: this.n = 1, ev: this.first, think: null }; }

  needs() { return StEngine.needs(this.st); }
  /* まだ入れとらん「人の席」 */
  waiting() { return this.needs().filter(s => this.cpu[s] == null && !this.cmds[s]); }
  ready() { return !this.over && this.waiting().length === 0; }

  submit(seat, cmd) { return this.cpu[seat] != null ? { ok: false, msg: 'その席はCPUが動かしています' } : this.put(seat, cmd); }
  put(seat, cmd) {
    const r = StEngine.check(this.st, seat, cmd);
    if (r.ok) this.cmds[seat] = r.cmd;
    return { ok: r.ok, msg: r.msg };
  }
  /* 決めなおし。まだ解決してない時だけ */
  unsubmit(seat) { if (this.cmds[seat] && this.cpu[seat] == null) { delete this.cmds[seat]; return true; } return false; }

  rng(seat, salt) { return new RNG((Math.imul(this.seed ^ (this.n * 7919), 2654435761) ^ (seat * 104729 + (salt || 0))) >>> 0 || 1); }

  think(seat, level) { for (const g = this.thinkG(seat, level); ;) { const r = g.next(); if (r.done) return r.value; } }
  *thinkG(seat, level) {
    const v = StEngine.viewFor(this.st, seat), o = { level, rng: this.rng(seat, 17), memo: this.memo[seat] };
    return this.st.phase === 'replace' ? StAI.replace(v, seat, o) : yield* StAI.chooseG(v, seat, o);
  }
  /* CPUの手を、人が考えとる間に少しずつ決めておく。CPUは人の入力を見とらんし、乱数は席と回から決まるけん、
     先に考えても step() の中で考えても答えは同じ */
  *ponder() {
    const n = this.n;
    for (const s of this.needs()) {
      if (this.cpu[s] == null || this.pre[s] || this.cmds[s]) continue;
      const r = yield* this.thinkG(s, this.cpu[s]);
      if (this.n !== n) return;
      this.pre[s] = r;
    }
  }
  /* 時間切れ：その席の子が自分で動く。賢さがそのまま判断の腕前になる */
  auto(seat) {
    if (this.cmds[seat] || !this.needs().includes(seat)) return null;
    const ms = this.st.seats[seat].mons.map(i => this.st.mons[i]), on = ms.filter(m => m.slot >= 0);
    const iq = (on.length ? on : ms).reduce((a, m) => a + m.stats.int, 0) / Math.max(1, (on.length || ms.length));
    const r = this.think(seat, iq >= 75 ? 2 : iq >= 35 ? 1 : 0);
    this.put(seat, r.cmd);
    return r;
  }

  step() {
    if (this.over) return null;
    const think = {};
    for (const s of this.needs()) {
      if (this.cmds[s]) continue;
      const r = this.pre[s] || this.think(s, this.cpu[s] == null ? 1 : this.cpu[s]);
      const c = StEngine.check(this.st, s, r.cmd);
      /* CPUの出した手が通らんのは不具合。止まるよりは「間をとる」で続けて、画面のログに残す */
      this.cmds[s] = c.ok ? c.cmd : this.fallback(s);
      think[s] = c.ok ? r.think : [{ m: -1, picks: [], note: '考えた手が通らなかったので、代わりの手で動きました（' + c.msg + '）' }];
    }
    const cmds = this.cmds; this.cmds = {}; this.pre = {};
    this.log.push({ n: this.n, c: cmds });
    this.mind[this.n + 1] = think;
    return this.run(() => StEngine.resolve(this.st, cmds), think);
  }
  /* 1回ぶん解決して、席ごとの見立てと「初めて使われた技」を控える */
  run(go, think, again) {
    const st = this.st, seen = st.mons.map(m => m.seen.slice()), met = st.mons.map((m, id) => !StEngine.anon(st, id)), eyes = again ? [] : st.seats.map(p => StEngine.viewFor(st, p.id));
    const ev = go(), fresh = [];
    st.mons.forEach((m, id) => { if (!met[id] && !StEngine.anon(st, id)) fresh.push([id, -1]); m.seen.forEach((x, i) => { if (x && !seen[id][i]) fresh.push([id, i]); }); });   // -1＝「だれやったか」そのもの
    eyes.forEach((v, s) => StAI.learn(this.memo[s], v, StEngine.eventsFor(st, ev, s), StEngine.viewFor(st, s)));
    return { n: ++this.n, ev, think: think || null, fresh };
  }
  fallback(seat) {
    const L = StEngine.legal(this.st, seat), slots = {}, gone = {};
    for (const s of L.slots) {
      if (L.phase !== 'replace') { slots[s.slot] = { a: 'hold' }; continue; }
      const m = s.switches.find(x => !gone[x]); gone[m] = 1; slots[s.slot] = { a: 'switch', m };
    }
    return { slots, shout: null };
  }

  /* 降参。陣営に人が2人おるとき（タッグ）は、その席をCPUに替わってもらう */
  giveUp(seat) {
    const p = this.st.seats[seat];
    if (!p || this.over) return null;
    const mates = this.st.seats.filter(x => x.side === p.side && x.id !== seat && this.cpu[x.id] == null);
    if (mates.length) { this.cpu[seat] = 1; delete this.cmds[seat]; return null; }
    if (this.st.sides[p.side].out) return null;
    this.cmds = {}; this.pre = {};
    this.log.push({ n: this.n, giveUp: p.side });
    return this.run(() => StEngine.giveUp(this.st, p.side));
  }

  /* 記録（replay().log の1件）をそのまま流す。乱数も同じ順に出るけん、まったく同じ試合になる */
  feed(rec) {
    this.log.push(rec); this.cmds = {};
    return this.run(() => rec.giveUp != null ? StEngine.giveUp(this.st, rec.giveUp) : StEngine.resolve(this.st, rec.c), this.mind[this.n + 1], true);
  }

  /* ---------- 画面へ渡すもの ----------
     who は StEngine.viewFor と同じ（席の番号／省略＝観客／'all'＝全部）。
     **渡す前に隠す。** 画面に「見せんでくれ」と頼むやり方やと、うっかり1か所で全部もれる */
  dark(who, id) { const m = this.st.mons[id]; return who !== 'all' && !(who != null && this.st.seats[who] && this.st.seats[who].side === m.side); }
  view(who) { return StEngine.viewFor(this.st, who); }

  /* 相手の1体について、いま言うてよいこと。名前・タイプ・見た目・コストと、もう使った技だけ。
     見せ合いから選んで出してきた子は、出てくるまで誰かも言わん */
  face(id) {
    const d = this.defs[id];
    if (StEngine.anon(this.st, id)) return { hid: true, anon: true, uid: 'anon' + id, name: StEngine.UNKNOWN, types: [], cost: 0, look: {}, moves: Array.from({ length: StParty.MOVES_MAX }, () => ({ hid: true })) };
    return { hid: true, uid: d.uid, name: d.name, types: d.types, cost: d.cost, src: d.src, look: d.look, moves: d.moves.map((m, i) => (this.st.mons[id].seen[i] ? m : { hid: true })) };
  }
  /* その子は、見せ合いの何番目の顔やったか。絵はその時に渡してあるけん、出てきた時は番号だけ言えば足りる（無ければ -1） */
  at(id) {
    const d = this.defs[id], p = this.st.seats[this.st.mons[id].seat], R = p.roster && this.setup.flatMap(s => s.seats)[p.id].roster;
    return R ? R.findIndex(r => r === d || (r.look && r.look === d.look)) : -1;
  }
  who(id) { const at = this.at(id), f = this.face(id); return at < 0 ? f : { ...f, look: undefined, at }; }
  /* 試合の持ち物。roster は見せ合いの顔ぶれ（絵つき。中に入っとる情報は、見せ合いで見えたものだけ） */
  pack(who) {
    const st = this.st, setup = this.setup.flatMap(s => s.seats);
    return {
      fmt: this.fmt, rule: st.rule,
      sides: st.sides.map(s => ({ id: s.id, name: s.name })),
      seats: st.seats.map((p, i) => ({ id: p.id, side: p.side, name: p.name, cpu: this.cpu[i], mons: p.mons.slice(), slots: p.slots.slice(),
        roster: p.roster ? setup[i].roster.map(d => ({ hid: true, uid: d.uid, name: d.name, types: d.types, cost: d.cost, src: d.src, look: d.look, moves: [] })) : null })),
      mons: this.defs.map((d, id) => (this.dark(who, id) ? this.face(id) : d))
    };
  }
  /* 画面へ渡す1回ぶん。fresh＝相手が初めて使った技の中身（絵を描くのに要る）。受けとった側は reveal() で持ち物へ書き足す */
  batchFor(b, who) {
    const fresh = (b.fresh || []).filter(([id]) => this.dark(who, id)).map(([m, i]) => ({ m, i, def: i < 0 ? this.who(m) : this.defs[m].moves[i] }));
    return { n: b.n, ev: StEngine.eventsFor(this.st, b.ev, who), view: this.view(who), think: this.thinkFor(b.think, who, b.n), fresh };
  }
  static reveal(pack, fresh) {
    for (const x of fresh || []) {
      const d = pack.mons[x.m];
      if (!d || !d.hid) continue;
      if (x.i < 0) {
        /* 箱はそのまま、中身だけ入れ替える（画面が掴んどる物を差し替えたら、古いほうを描き続ける） */
        const seat = pack.seats.find(p => p.mons.includes(x.m)), r = x.def.at >= 0 && seat.roster && seat.roster[x.def.at];
        delete d.anon; Object.assign(d, x.def, { look: r ? r.look : x.def.look || {}, moves: x.def.moves.slice() }); delete d.at;
      }
      else if (d.moves[x.i]) d.moves[x.i] = x.def;
    }
  }

  /* CPUの考え。点数も勝ち目も理由も、**その子の本当の能力から出した数字**やけん、戦いよる相手に見せたら育て方が割れる
     （見立ての文には「素早さ54より上」と、そのまま書いてある）。技の名前だけ伏せても足りんけん、相手のぶんは中身ごと渡さん。
     隠すんやのうて後回し：終わったあとのリプレイなら、全部の席の考えが読める */
  thinkFor(think, who, n) {
    if (!think || who === 'all') return think || null;
    const o = {};
    for (const s in think) o[s] = !this.dark(who, this.st.seats[s].mons[0]) ? think[s] : n === 2 ? [{ m: -1, picks: [], note: '考えの中身は、試合のあとのリプレイで見られます' }] : [];
    return o;
  }
  replay() { return { v: 1, fmt: this.fmt, seed: this.seed, rule: this.rule, sides: this.setup, log: this.log, think: this.mind }; }
}

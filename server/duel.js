/* ============================================================
   四皇スタジアム：1試合ぶんの面倒を見る人（時計・時間切れ・予想・応援）

   どう戦うかは StMatch（画面と同じもの）が決める。ここが決めるのは「いつ進めるか」と「誰に何を渡すか」だけ。
   誰が部屋に居るか・線がつながっとるかは部屋（rooms.js）の仕事で、ここは house に聞く。

   **相手の能力とまだ使っとらん技は、線に乗せる前に隠す。** 配る物は必ず eye() を通す。
   画面で隠すやり方やと、ブラウザの開発ツールを開いた友達にだけ全部見える。

   house = { here():[今つながっとる人のid], fans():[そのうち予想できる人], send(全員へ), tell(id, 1人へ),
             notice(お知らせ), crash(失敗), done(結果) }

   時計は自分で回さん。poll() は「今できる所まで進めて、次に見に来てほしい時刻」を返すだけ。
   （時計が1か所にまとまっとると、検査で時間を好きに進められる）
   ============================================================ */
'use strict';
const { refuse, index, command } = require('./guard.js');
const { prepare } = require('./ws.js');

const TIME = {                 // ぜんぶ秒
  seen: 25,                    // 演出を見終わるのを待つ上限。タブが寝とる人で止まらんように
  crowd: 5,                    // CPUどうしの試合で、最初の1人が見終わってから残りの観客を待つ長さ
  short: 5,                    // 居らん人の持ち時間
  grace: 10,                   // 戻ってきた人に、最低これだけは残す
  gap: 0.65,                   // CPUどうしの試合で、演出と演出のあいだに置く間（ひとり用と同じ）
  bets: 12,                    // CPUどうしの試合で、予想を待つ長さ
  slice: 0.012, breath: 0.012, // CPUに1回に考えさせる長さ／そのたびに、届いとる物をさばく間
  cheer: 0.12                  // 応援はこのあいだの分をまとめて配る（全員で連打しても線が詰まらん）
};
const STRIKES = 3;             // 続けてこれだけ時間切れになったら「居らん人」とみなす
const CHEER_MAX = 9999999;

/* 同じ絵を2回書かん。選んで出した子の絵は、見せ合いの顔ぶれと試合の持ち物の両方に出てくる。
   絵は looks にまとめて、ほかの所には番号だけ書く（net.js が元の形へ戻す） */
function bind(pack) {
  const looks = [], at = new Map(), no = k => { if (!at.has(k)) at.set(k, looks.push(k) - 1); return at.get(k); };
  return { ...pack, looks, seats: pack.seats.map(s => ({ ...s, roster: s.roster ? s.roster.map(r => ({ ...r, look: no(r.look) })) : null })), mons: pack.mons.map(d => ({ ...d, look: no(d.look) })) };
}

class Duel {
  /* o = { S, clock, house, game, fmt, rule, sides, seed, timer, info, who:[席ごとの人のid|null] } */
  constructor(o) {
    this.S = o.S; this.clock = o.clock; this.house = o.house; this.game = o.game; this.timer = o.timer; this.info = o.info;
    this.mt = new o.S.StMatch({ fmt: o.fmt, seed: o.seed, rule: o.rule, sides: o.sides });
    this.who = o.who.slice();
    const n = this.who.length, st = this.mt.st;
    /* 人 → どの席の目で見るか。戦う人はその陣営の目（途中で降りても、自分の手の内を忘れるわけやないけん変えん） */
    this.eyes = new Map(); this.who.forEach((id, i) => { if (id) this.eyes.set(id, st.seats.findIndex(p => p.side === st.seats[i].side)); });
    this.show = this.eyes.size === 0;                    // CPUどうしの観戦会。隠す相手がおらんけん全部見せる（ひとり用と同じ）
    this.seen = new Map();                               // 人 → 何番目まで見終わったか
    this.until = new Array(n).fill(0); this.strike = new Array(n).fill(0); this.graced = new Array(n).fill(0);
    this.asked = 0; this.at = -1; this.first = 0;        // いまの1回を配った時刻／時計を回し始めた時刻（-1＝まだ）／誰かが最初に見終わった時刻
    this.asleep = false; this.autos = []; this.thought = {};
    this.pon = null; this.ponAt = 0; this.rang = false;  // CPUの考えごと（null＝もう決まっとる）／つぎに続きを考える時刻
    this.last = null; this.late = []; this.over = false; this.result = null;      // last＝いちばん新しい1回ぶん、late＝その中で時間切れやった席
    this.news = [];                                      // これまでに見えた物 [{n, f}]（初めて使われた技・初めて出てきた子）。途中で抜けとった人に、あとから渡す
    this.bets = new Map(); this.betOpen = true;
    this.cheers = o.sides.map(() => 0); this.cheerDue = 0; this.cheerBy = [];
  }

  /* ---------- 誰が何を ---------- */
  me(id) { return this.who.map((w, i) => (w === id ? i : -1)).filter(i => i >= 0); }
  plays(id) { return this.who.includes(id); }
  human(seat) { return this.mt.cpu[seat] == null; }
  /* その席を動かしてよい人か。ここが甘いと、他人の手を勝手に決められる */
  mine(id, seat) {
    seat = index(seat, this.who.length);
    if (seat < 0 || this.who[seat] !== id) refuse('not_yours', 'その席はあなたの席ではありません');
    return seat;
  }

  /* ---------- 誰に何を見せるか ---------- */
  /* StMatch に渡す「目」。席の番号＝その陣営ぶんだけ見える／undefined＝観客（どっちも見えん）／'all'＝全部 */
  eye(id) { return this.show ? 'all' : this.eyes.get(id); }
  /* 全員へ、それぞれの目で。同じ目の人には同じ1つを使い回す（観客が40人おっても組み立ては1回） */
  deal(make) {
    const made = new Map();
    for (const id of this.house.here()) {
      const e = this.eye(id);
      if (!made.has(e)) made.set(e, prepare(make(e)));
      this.house.tell(id, made.get(e));
    }
  }
  batch(e) { return { t: 'batch', ...this.mt.batchFor(this.last, e), auto: this.late.length ? this.late : undefined }; }
  /* 試合の持ち物。from（画面がもう持っとる番号）があれば、絵の入った pack は抜いて、そのあとに見えた物だけ渡す */
  card(e, me, from) {
    const mt = this.mt, x = { t: 'match', g: this.game, n: mt.n, live: mt.n > 0, me, info: this.info, view: mt.view(e) };
    if (from != null) x.fresh = mt.batchFor({ n: mt.n, ev: [], think: null, fresh: this.news.filter(q => q.n > from).map(q => q.f) }, e).fresh;
    else x.pack = bind(mt.pack(e));
    return x;
  }

  /* ---------- 始まり ---------- */
  begin() {
    const crowd = prepare(this.card(this.eye(''), []));
    for (const id of this.house.here()) { const me = this.me(id); this.house.tell(id, me.length ? this.card(this.eye(id), me) : crowd); }
    this.push(this.mt.start(), []);
  }
  /* 途中から来た人・戻ってきた人へ。has = その人の画面がもう持っとる {g:試合の番号, n:何番目まで届いた} */
  greet(id, has) {
    const same = !!has && has.g === this.game, from = same ? index(has.n, this.mt.n + 1) : null, me = this.me(id), e = this.eye(id);
    if (same && from === this.mt.n) { /* もう追いついとる */ }
    else if (same && from === this.mt.n - 1) this.house.tell(id, this.batch(e));      // 1つ遅れただけなら、演出ごと見せられる
    else this.house.tell(id, this.card(e, me, from));
    if (same) this.house.tell(id, { t: 'me', me });
    this.house.tell(id, this.betsFor(id));
    if (this.cheers.some(Boolean)) this.house.tell(id, { t: 'cheer', side: -1, n: this.cheers, by: '' });
    if (this.over) this.house.tell(id, this.result); else this.house.tell(id, this.wait());
  }

  /* ---------- 時計 ---------- */
  /* rang＝時計が鳴って呼ばれた（誰かの1通が届いたついで、ではなく） */
  poll(rang) {
    this.rang = !!rang;
    let due = this.cheerDue || Infinity;
    if (this.cheerDue && this.clock.now() >= this.cheerDue) { this.flushCheer(); due = Infinity; }
    /* 1回まわるごとに必ず何か1つ進む。400回まわっても終わらんのは不具合やけん、そこで手を離す */
    for (let i = 0; i < 400; i++) {
      const next = this.turn();
      if (next !== 0) return Math.min(due, next, this.ponder());
    }
    this.broken(new Error('試合の時計が同じ所を回り続けとる'));
    return due;
  }
  /* 1歩ぶん。0 ＝ 進んだけん、もう1回見て */
  turn() {
    if (this.over) return Infinity;
    const now = this.clock.now(), here = this.house.here();
    /* 誰も見とらん試合は止めておく。全員の電波が1分切れただけで、戻ったら終わっとった、は悲しい */
    if (!here.length) { this.asleep = true; return Infinity; }
    if (this.asleep) { this.asleep = false; this.seen.clear(); this.asked = now; this.at = -1; this.first = 0; }

    const left = this.mt.waiting(), human = this.mt.needs().some(s => this.human(s));
    if (human && !left.length) return this.go();                       // 全員の手がそろった。見終わっとるかはもう関係ない
    if (this.at < 0) {
      const due = this.seenBy(here);
      if (now < due) return due;
      this.at = now;
      for (const s of this.mt.needs()) this.until[s] = now + this.limit(s) * 1000;
      if (left.length) this.house.send(this.wait());
    }
    if (!human) {                                                      // CPUだけが動く番
      let due = this.at;
      if (!this.mt.cpu.some(c => c == null)) due += (this.betOpen && !this.allBet() ? TIME.bets : TIME.gap) * 1000;
      return now < due ? due : this.go();
    }
    const late = left.filter(s => now >= this.until[s]);
    if (!late.length) return Math.min(...left.map(s => this.until[s]));
    this.auto(late[0]);                                                // 1席ずつ。4人いっぺんに考えさせると、そのぶん長く固まる
    return late.length > 1 ? now + TIME.breath * 1000 : 0;
  }
  /* 進める。CPUがまだ考えよるなら、考え終わるまで待つ */
  go() { const at = this.ponder(); if (this.pon) return at; this.step(); return 0; }
  /* CPUの手は、人が選んどるあいだに細切れで考えさせておく。まとめて考えると、強いCPUが4人おる試合で
     サーバーが1秒以上固まって、ほかの部屋のコメントまで止まる。いつ考えても答えが同じことは StMatch が請け合っとる。
     考えるのは時計が鳴った時だけ。1通届くたびに考えとったら、30人がいっせいにコメントした時に返事がどんどん遅れる。
     返り値は、つぎに続きを考える時刻（考えることが無ければ Infinity） */
  ponder() {
    const now = this.clock.now();
    if (!this.pon || this.asleep) return Infinity;
    if (now < this.ponAt || !this.rang) return this.ponAt;
    try { while (!this.pon.next().done) if (this.clock.now() - now >= TIME.slice * 1000) return this.ponAt = this.clock.now() + TIME.breath * 1000; }
    catch (e) { /* step() がもう一度考える。そこでも転ぶなら、引き分けで畳む */ }
    this.pon = null;
    return Infinity;
  }
  limit(seat) { return this.strike[seat] >= STRIKES ? Math.min(TIME.short, this.timer) : this.timer; }

  /* 演出を見終わるのを、いつまで待つか。待つ相手は「これから手を決める人」→ 居らんなら「戦っとる人」→ それも居らんなら観客 */
  seenBy(here) {
    const done = id => (this.seen.get(id) || 0) >= this.mt.n;
    const mine = seats => here.filter(id => seats.some(s => this.who[s] === id && this.strike[s] < STRIKES));
    const all = this.who.map((w, i) => i);
    let list = mine(this.mt.needs()), crowd = false;
    if (!list.length) list = mine(all);
    if (!list.length) { list = here; crowd = true; }
    if (list.every(done)) return 0;
    const max = this.asked + TIME.seen * 1000;
    return crowd && this.first ? Math.min(max, this.first + TIME.crowd * 1000) : max;
  }

  /* まだ決めとらん席と、残り秒。**何を選んだかは絶対に入れん**（先に見えたら読み合いが終わる） */
  wait() {
    const seats = this.mt.waiting(), now = this.clock.now();
    return { t: 'wait', n: this.mt.n, seats, left: this.at < 0 || !seats.length ? null : Math.max(0, Math.round(Math.max(...seats.map(s => this.until[s])) - now) / 1000) };
  }

  /* ---------- 進める ---------- */
  auto(seat) {
    this.strike[seat]++;
    let r = null;
    try { r = this.mt.auto(seat); } catch (e) { this.house.crash(e); }
    if (!this.mt.cmds[seat]) this.mt.cmds[seat] = this.mt.fallback(seat);     // 考えそこねても、止まるよりは動く
    this.autos.push(seat);
    if (r && r.think) this.thought[seat] = r.think;
  }
  step() {
    const autos = this.autos, thought = this.thought;
    let b;
    try { b = this.mt.step(); } catch (e) { this.broken(e); return; }
    b.think = { ...b.think, ...thought };
    if (this.betOpen) { this.betOpen = false; this.sendBets(); }
    this.push(b, autos);
  }
  push(b, autos) {
    this.last = b; this.late = autos;
    for (const f of b.fresh || []) this.news.push({ n: b.n, f });
    this.autos = []; this.thought = {};                // 誰かの降参で入力がまるごと流れた時は、ここで一緒に捨てる
    this.asked = this.clock.now(); this.at = -1; this.first = 0;
    this.pon = this.mt.needs().some(s => !this.human(s)) ? this.mt.ponder() : null; this.ponAt = this.asked + TIME.breath * 1000;
    this.deal(e => this.batch(e));
    if (this.mt.over) this.finish();
  }
  finish() {
    const st = this.mt.st, rep = this.mt.replay();
    this.over = true;
    this.hits = [...this.bets].map(([id, side]) => ({ id, ok: side === st.winner }));
    /* 決着がついたら答え合わせ。隠しとった能力と技もぜんぶ渡す（リプレイはこれで組み立てる）。絵はもう持っとるけん抜く */
    this.result = { t: 'result', n: this.mt.n, win: st.winner, why: st.why, ranks: st.sides.slice().sort((a, b) => a.rank - b.rank || a.id - b.id).map(s => s.id),
      seed: rep.seed, rule: rep.rule, log: rep.log, mons: this.mt.defs.map(d => ({ ...d, look: undefined })), hits: [] };
    this.house.done(this.result);
  }
  /* 審判そのものが転んだ。部屋ごと消すより、引き分けにして次の試合を始められるほうがよい */
  broken(e) {
    if (this.over) return;
    this.house.crash(e);
    const st = this.mt.st, log = this.mt.log;
    let shy = [];                                      // 最後まで出てこんかった子。決着がついたら、だれやったか言う
    try { shy = this.mt.pack().mons.map((d, i) => (d.anon ? [i, -1] : null)).filter(Boolean); } catch (x) { /* そこまで壊れとるなら、？？？のままでよい */ }
    if (log.length && log[log.length - 1].n === this.mt.n) log.pop();        // 転んだ手は記録から抜く。残すとリプレイも同じ所で転ぶ
    st.phase = 'over'; st.winner = -1; st.why = 'broken';
    this.house.notice('試合の途中で問題が起きたため、引き分けになりました');
    this.push({ n: ++this.mt.n, ev: [], think: null, fresh: shy }, []);
  }

  /* ---------- 人からの入力 ---------- */
  cmd(id, m) {
    const seat = this.mine(id, m.seat), at = { seat, n: this.mt.n };
    if (this.over) refuse('late', '試合はもう終わっています', at);
    if (m.n !== this.mt.n) refuse('late', '時間切れで、ターンが先に進みました', at);
    const c = command(this.S, m.cmd);
    if (!c) refuse('bad', '入力をうまく受け取れませんでした。もう一度選んでください', at);
    const r = this.mt.submit(seat, c);
    if (!r.ok) refuse('cmd', r.msg, at);
    this.strike[seat] = 0; this.byHand(seat);
    if (this.mt.waiting().length) this.house.send(this.wait());
  }
  undo(id, m) {
    const seat = this.mine(id, m.seat);
    this.alive(id);
    if (this.over || m.n !== this.mt.n || !this.mt.unsubmit(seat)) return;    // 間に合わんかっただけ。結果はもう届きよる
    this.byHand(seat);
    this.house.send(this.wait());
  }
  byHand(seat) { this.autos = this.autos.filter(s => s !== seat); delete this.thought[seat]; }
  sawTo(id, n) {
    if (!Number.isInteger(n) || n < 1 || n > this.mt.n || n <= (this.seen.get(id) || 0)) return;
    this.seen.set(id, n);
    if (n === this.mt.n && !this.first) this.first = this.clock.now();
  }

  /* 時間切れが続いとった人が、また触った。持ち時間を元へ戻す */
  alive(id) {
    for (const s of this.me(id)) if (this.strike[s] >= STRIKES) { this.strike[s] = 0; this.spare(s); } else this.strike[s] = 0;
  }
  /* 線が戻った。残り1秒で戻っても何もできんけん、少し足す（切っては戻るで引き延ばせんように、1ターンに1回だけ） */
  back(id) {
    for (const s of this.me(id)) { this.strike[s] = 0; if (this.graced[s] !== this.mt.n) { this.graced[s] = this.mt.n; this.spare(s); } }
  }
  spare(seat) {
    const want = this.clock.now() + Math.min(TIME.grace, this.timer) * 1000;
    if (this.over || this.at < 0 || this.until[seat] >= want || !this.mt.waiting().includes(seat)) return;
    this.until[seat] = want;
    this.house.send(this.wait());
  }

  /* 降参と、途中で部屋を出た時。相棒が人なら（タッグ）その席はCPUが引き継ぎ、そうでなければ陣営の負け */
  quit(id, name) {
    for (const seat of this.me(id)) {
      const side = this.mt.st.seats[seat].side, out = this.over || this.mt.st.sides[side].out;
      this.who[seat] = null;
      this.house.tell(id, { t: 'me', me: this.me(id) });
      if (out) continue;                               // もう負けて見とっただけ。StMatch は脱落した陣営の降参でも全員の入力を消してしまう
      let b = null;
      try { b = this.mt.giveUp(seat); } catch (e) { this.broken(e); return; }
      if (b) {
        this.house.notice(name + 'さんが降参しました');
        if (this.betOpen) { this.betOpen = false; this.sendBets(); }
        this.push(b, []);
      } else {
        this.house.notice(name + 'さんが抜けたので、ここからはCPUが動かします');
        this.house.send(this.wait());
      }
    }
  }

  /* 観客が部屋を出た */
  forget(id) { this.seen.delete(id); if (this.bets.delete(id)) this.sendBets(); }

  /* ---------- 予想 ---------- */
  bet(id, side) {
    side = index(side, this.cheers.length);
    if (side < 0) refuse('bad', 'その陣営はありません');
    if (this.plays(id)) refuse('not_now', '戦っている人は予想できません');
    if (!this.betOpen) refuse('late', '予想はもう締め切りました');
    this.bets.set(id, side);
    this.sendBets();
  }
  tally() { const n = this.cheers.map(() => 0); for (const s of this.bets.values()) n[s]++; return n; }
  betsFor(id) { return { t: 'bets', open: this.betOpen, n: this.tally(), mine: this.bets.has(id) ? this.bets.get(id) : -1 }; }
  sendBets() { for (const id of this.house.here()) this.house.tell(id, this.betsFor(id)); }
  allBet() { return this.house.fans().every(id => this.bets.has(id)); }

  /* ---------- 応援 ---------- */
  cheer(id, side) {
    side = index(side, this.cheers.length);
    if (side < 0) refuse('bad', 'その陣営はありません');
    if (this.cheers[side] < CHEER_MAX) this.cheers[side]++;
    this.cheerBy.push([id, side]);
    if (!this.cheerDue) this.cheerDue = this.clock.now() + TIME.cheer * 1000;
  }
  flushCheer() {
    const by = this.cheerBy.slice(-12), [id, side] = by.pop();
    this.cheerBy = []; this.cheerDue = 0;
    this.house.send({ t: 'cheer', side, n: this.cheers, by: id, more: by.length ? by : undefined });
  }
}

module.exports = { Duel, TIME, STRIKES };

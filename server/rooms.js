/* ============================================================
   四皇スタジアム：部屋と人

   線（WebSocket）の向こうから届いた1通を受け取って、部屋・席・順番待ち・弾幕を動かす。
   試合の中身は duel.js、届いた物の検問は guard.js。HTTP も端末も知らん（それは arena.js）。

     const arena = new Arena({ S: loadShared(), clock, pool, log, onError });
     attach(httpServer, { onConnect: conn => arena.connect(conn) });

   決まりごと
     - 線と人は別物。線が切れても人は部屋に残る。合言葉（token）を持って戻れば、席も試合もそのまま
     - 合言葉は本人にしか言わん。ほかの人へ配るのは id だけ
     - 1通ごとに try で受ける。どんな1通が来ても、ほかの人の試合は止まらん
     - 何もファイルに書かん。サーバーを閉じたら全部消える
   ============================================================ */
'use strict';
const { randomBytes, randomInt, createHash } = require('crypto');
const { performance } = require('perf_hooks');
const { prepare } = require('./ws.js');
const { Duel } = require('./duel.js');
const G = require('./guard.js');
const { Refuse, refuse, index, isObj } = G;

const VER = 1;
const MAX = { rooms: 20, people: 40, team: 6 };
const TIME = {                 // ぜんぶ秒
  shy: 20,                     // つないだまま名乗らん線は切る
  told: 3,                     // 一瞬切れただけなら黙っとく。これだけ戻らんかったら、みんなに知らせる
  host: 15,                    // 部屋主の線が切れて、次の人へ渡すまで
  seat: 180, person: 300,      // 切れた人の席を空けるまで／名簿から消すまで（試合中は数えん）
  room: 600,                   // 全員の線が切れた部屋を片付けるまで
  pick: 40,                    // 見せ合いで、だれを出すか選ぶ長さ
  result: 90                   // 結果が出てから、誰も押さんでも部屋へもどるまで。部屋主がスマホを置いたままでも、次が始められる
};
const PIC = 64 * 1024;         // 部屋で見せる顔。これより重い写真は部屋では出さん（試合ではちゃんと出る）
const QUIET = new Set(['cheer', 'seen', 'ping']);                // 多すぎても黙って捨てるもの
const SURE = new Set(['cmd', 'undo', 'pick']);                   // 断ったら必ず言うもの。黙っとると、画面は「決めた」のまま時間切れまで待つ
const CPU_FILL = 1;            // 空席を埋めるCPUの強さ（ふつう）

const realClock = { now: () => performance.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t) };

/* ============================================================
   人
   ============================================================ */
class Person {
  constructor(id, token, now) {
    this.id = id; this.token = token; this.name = 'ゲスト';
    this.conn = null; this.offAt = now; this.told = false; this.gate = new G.Gate(now);
    this.leaveRoom();
    this.team = null;                                  // 部屋を移っても持っていく
  }
  leaveRoom() { this.room = null; this.tv = false; this.hit = 0; this.side = -1; this.pics = new Set(); }
  get on() { return !!this.conn; }
  tell(x) { if (this.conn) this.conn.send(x); }
}

/* ============================================================
   部屋
   ============================================================ */
class Room {
  constructor(arena, code, opt) {
    this.arena = arena; this.code = code; this.opt = opt; this.state = 'lobby';
    this.people = new Map(); this.host = null; this.maker = null;
    this.seats = this.blank(opt.fmt); this.queue = []; this.streak = null; this.games = 0;
    this.draft = null;                                                        // 見せ合いの最中だけ {g, list:[席ごとの {name, cpu, mons}], order:[席ごとの、決めた順|null], end}
    this.duel = null; this.emptyAt = 0; this.endAt = 0; this.dirty = true; this.dead = false;
    this.timer = null; this.due = 0; this.rang = false;                       // 目覚まし／鳴る時刻／いま鳴ったところか
  }
  get F() { return this.arena.S.StCfg.FORMATS[this.opt.fmt]; }
  /* 1席が並べる数。見せ合いのある部屋では、出す数より多く見せて、そこから選ぶ */
  get most() { return this.opt.show ? this.F.maxMons : this.opt.mons; }
  blank(fmt) { const F = this.arena.S.StCfg.FORMATS[fmt]; return Array.from({ length: F.sides * F.seatsPerSide }, () => ({ who: null, cpu: null, ready: false, temp: false })); }
  sideOf(i) { return Math.floor(i / this.F.seatsPerSide); }
  seatOf(p) { return this.seats.findIndex(s => s.who === p); }
  playing(p) { return this.state === 'battle' && this.duel.plays(p.id); }

  /* ---------- 配る ---------- */
  send(x) { const f = prepare(x); for (const p of this.people.values()) p.tell(f); }
  touch() { this.dirty = true; this.arena.stir.add(this); }
  notice(text) { this.send({ t: 'say', id: '', name: '', text, color: '#ffd23a', size: 'm', pos: 'top', sys: true }); }

  /* 部屋まるごと。変わるたびに全員へ。写真は重いけん別便にして、1人に1回ずつしか送らん */
  flush() {
    if (!this.dirty || this.dead) return;
    this.dirty = false;
    const pics = new Map(), frame = prepare(this.snap(pics));
    for (const p of this.people.values()) {
      if (!p.on) continue;
      const need = [...pics].filter(([id]) => !p.pics.has(id));
      if (need.length) { p.tell({ t: 'pics', list: Object.fromEntries(need) }); for (const [id] of need) p.pics.add(id); }
      p.tell(frame);
    }
    this.arena.board = true;
  }
  snap(pics) {
    const team = p => p.team ? p.team.slice(0, this.most).map(m => this.badge(m, pics)) : null;
    if (this.draft) for (const l of this.draft.list) for (const m of l.mons) this.badge(m, pics);       // 見せ合いに並ぶ顔も、ここで一緒に配っておく
    return {
      t: 'room', code: this.code, host: this.host && this.host.id, state: this.state, opt: this.opt, games: this.games, streak: this.streak,
      seats: this.seats.map((s, i) => ({ id: i, side: this.sideOf(i), who: s.who && { id: s.who.id, name: s.who.name, on: s.who.on }, cpu: s.cpu,
        ready: s.cpu != null || s.ready, team: s.who && team(s.who) })),
      people: [...this.people.values()].map(p => ({ id: p.id, name: p.name, on: p.on, seat: this.seatOf(p), tv: p.tv, hit: p.hit, side: p.side, team: !!p.team })),
      queue: this.queue.map(p => p.id)
    };
  }

  /* 1体の札。部屋と見せ合いで人に見せてよいのは、名前・タイプ・コスト・顔だけ */
  badge(m, pics) {
    const f = this.arena.face(m);
    if (f.pic && pics) pics.set(f.pic, f.uri);
    return { name: m.name, types: m.types, cost: m.cost, art: m.look.art || undefined, pic: f.pic || undefined };
  }

  /* ---------- 出入り ---------- */
  /* 入れるか。満員でも、線が切れたままの観客がおるなら、その人の場所を空けられる */
  vacancy() {
    if (this.people.size < MAX.people) return true;
    return [...this.people.values()].filter(x => !x.on && this.seatOf(x) < 0 && x !== this.host).sort((a, b) => a.offAt - b.offAt)[0] || refuse('full', 'この部屋は満員です');
  }
  enter(p, tv) {
    const gone = this.vacancy();
    if (gone !== true) this.remove(gone);
    p.leaveRoom(); p.room = this; p.tv = tv; p.name = this.unique(p.name, p);
    this.people.set(p.id, p);
    /* 大きい画面（テレビ）で作った部屋は、最初に来た人が部屋主になる。テレビには押す人がおらん */
    if (!this.host || this.host.tv && !tv) { this.host = p; this.maker = p; }
    this.touch(); this.flush();
    if (this.duel) this.duel.greet(p.id); else if (this.draft) p.tell(this.table(p));
  }
  /* 線が戻った */
  back(p, has) {
    p.pics.clear();
    if (this.maker === p && this.host !== p) { this.host = p; this.notice(p.name + 'さんが部屋主にもどりました'); }     // 自分で作った部屋やけん
    if (p.told) { p.told = false; if (this.playing(p)) this.notice(p.name + 'さんが戻りました'); }
    this.touch(); this.flush();
    if (this.duel) { this.duel.back(p.id); this.duel.greet(p.id, has); } else if (this.draft) p.tell(this.table(p));
  }
  remove(p) {
    if (!this.people.has(p.id)) return;
    if (this.duel) { if (this.playing(p)) this.duel.quit(p.id, p.name); else this.duel.forget(p.id); }
    const i = this.seatOf(p), name = p.name;
    this.free(i);
    if (i >= 0 && this.state === 'battle' && this.duel.mt.cpu[i] != null) this.seats[i] = { who: null, cpu: this.duel.mt.cpu[i], ready: false, temp: true };   // タッグの相棒が残っとる。この試合だけCPUが座る
    if (this.streak && this.streak.ids.includes(p.id)) this.streak = null;
    this.queue = this.queue.filter(x => x !== p);
    this.people.delete(p.id); p.leaveRoom();
    if (this.maker === p) this.maker = null;
    if (this.host === p) { this.host = null; this.passHost(); }
    if (!p.on) this.arena.forget(p);
    if (!this.people.size) { this.close(); return; }
    if (i >= 0 && this.state === 'pick') this.callOff(name + 'さんが抜けたので、いったん部屋にもどりました');
    this.refill(); this.touch();
  }
  close() {
    if (this.dead) return;
    this.dead = true;
    this.arena.clock.clearTimeout(this.timer);
    this.arena.rooms.delete(this.code); this.arena.board = true;
    for (const p of [...this.people.values()]) { p.leaveRoom(); if (!p.on) this.arena.forget(p); }
    this.people.clear(); this.queue = []; this.duel = null; this.draft = null;
    this.arena.log('部屋 ' + this.code + ' を片付けました');
  }
  /* 次の部屋主。今つながっとる人のうち、いちばん長く居る人。テレビは最後 */
  passHost() {
    const L = [...this.people.values()].filter(p => p !== this.host), next = L.find(p => p.on && !p.tv) || (!this.host && (L.find(p => p.on) || L[0]));
    if (!next) return false;
    this.host = next;
    this.notice(next.name + 'さんが部屋主になりました');
    this.touch();
    return true;
  }
  /* 同じ名前が2人おると、誰が話しとるか分からん。番号を振る。見た目が同じ字（全角・大小・空白）も同じとみなす */
  unique(name, self) {
    const same = s => s.normalize('NFKC').toLowerCase().replace(/\s/g, ''), used = new Set([...this.people.values()].filter(p => p !== self).map(p => same(p.name)));
    let out = name;
    for (let n = 2; used.has(same(out)); n++) out = Array.from(name).slice(0, G.NAME - String(n).length).join('') + n;
    return out;
  }

  /* ---------- 席 ---------- */
  free(i) { if (i >= 0) this.seats[i] = { who: null, cpu: null, ready: false, temp: false }; }
  quiet(what) { if (this.state === 'battle') refuse('not_now', what || '試合が終わってからできます'); }
  lobby() { if (this.state !== 'lobby') refuse('not_now', { pick: 'いまは、出す四皇モンを選んでいるところです', battle: '試合が終わってからできます' }[this.state] || '部屋にもどってからできます'); }

  sit(p, i) {
    this.lobby();
    if (p.tv) refuse('not_now', '観戦用の画面では席につけません');
    i = index(i, this.seats.length);
    if (i < 0) refuse('bad', 'その席はありません');
    const s = this.seats[i];
    if (s.who === p) return;
    if (s.who) refuse('seat', s.who.name + 'さんが座っています');
    if (this.opt.mode === 'king' && this.queue.some(x => x !== p && x.on)) refuse('seat', '順番待ちの人がいます。列に並んでください');
    this.free(this.seatOf(p));
    this.queue = this.queue.filter(x => x !== p);
    this.seats[i] = { who: p, cpu: null, ready: false, temp: false };
    this.touch();
  }
  stand(p, by) {
    this.quiet(by ? '' : '試合中です。やめる時は「降参する」を選んでください');
    const i = this.seatOf(p);
    if (i < 0) return;
    this.free(i);
    if (this.state === 'pick') this.callOff(p.name + 'さんが席を立ったので、いったん部屋にもどりました');
    this.refill(p); this.touch();
  }
  cpu(i, level) {
    this.lobby();
    i = index(i, this.seats.length);
    if (i < 0) refuse('bad', 'その席はありません');
    if (this.seats[i].who) refuse('seat', this.seats[i].who.name + 'さんが座っています');
    if (level !== null && index(level, 4) < 0) refuse('bad', 'CPUの強さを選んでください');
    this.free(i); this.seats[i].cpu = level;
    if (level === null) this.refill();
    this.touch();
  }
  ready(p, on) {
    this.lobby();
    const i = this.seatOf(p);
    if (i < 0) refuse('seat', '先に席についてください');
    if (on && !p.team) refuse('team', '先に、使う四皇モンを決めてください');
    this.seats[i].ready = on; this.touch();
  }
  setOpt(x) {
    this.lobby();
    const was = this.opt, o = G.options(this.arena.S, x, was);
    this.opt = o;
    if (o.fmt !== was.fmt) this.reseat(was.fmt);
    if (o.fmt !== was.fmt || o.mons !== was.mons) for (const s of this.seats) s.ready = false;   // 連れていく数が変わった。もう一度選んでもらう
    if (o.mode !== was.mode) { this.streak = null; if (o.mode === 'free') this.queue = []; }
    this.refill(); this.touch();
  }
  /* 試合の形が変わったら席の数も変わる。なるべく同じ陣営へ、人を先に座らせる */
  reseat(from) {
    const per = this.arena.S.StCfg.FORMATS[from].seatsPerSide, old = this.seats.map((s, i) => [s, Math.floor(i / per)]).sort((a, b) => !b[0].who - !a[0].who);
    this.seats = this.blank(this.opt.fmt);
    const open = want => this.seats.findIndex((s, i) => !s.who && s.cpu == null && (want == null || this.sideOf(i) === want)), left = [];
    for (const [s, side] of old) {
      if (!s.who && s.cpu == null) continue;
      const i = open(side) >= 0 ? open(side) : open();
      if (i >= 0) this.seats[i] = { ...s, ready: false }; else if (s.who) left.push(s.who);
    }
    if (this.opt.mode === 'king') this.queue.unshift(...left);
  }

  /* ---------- 勝ち残り ---------- */
  line(p, on) {
    if (this.opt.mode !== 'king') refuse('not_now', '順番待ちは「勝ち残り」の部屋で使えます');
    if (p.tv) refuse('not_now', '観戦用の画面では並べません');
    if (this.seatOf(p) >= 0) refuse('seat', 'もう席についています');
    this.queue = this.queue.filter(x => x !== p);
    if (on) this.queue.push(p);
    this.refill(); this.touch();
  }
  /* 空いた席に、並んどる先頭から座ってもらう。いま立った本人は、すぐには戻さん */
  refill(skip) {
    if (this.opt.mode !== 'king' || this.state !== 'lobby') return;
    for (let i = 0; i < this.seats.length; i++) {
      if (this.seats[i].who || this.seats[i].cpu != null) continue;
      const p = this.queue.find(x => x.on && x !== skip);
      if (!p) return;
      this.queue = this.queue.filter(x => x !== p);
      this.seats[i] = { who: p, cpu: null, ready: false, temp: false };
      this.touch();
    }
  }
  /* 負けた席に、列の先頭が座る。負けた人は列のいちばん後ろへ。
     席より列が短い時は、順位が下だった席から替わる。列が空なら誰も動かん（2人だけで遊びよる時に立たされても困る） */
  rotate(ranks, win) {
    const lose = ranks.slice().reverse().filter(s => s !== win).flatMap(s => this.seats.map((x, i) => i).filter(i => this.sideOf(i) === s)), tail = [];
    for (const i of lose) {
      const next = this.queue.find(x => x.on);
      if (!next) break;
      this.queue = this.queue.filter(x => x !== next);
      if (this.seats[i].who) tail.push(this.seats[i].who);
      this.seats[i] = { who: next, cpu: null, ready: false, temp: false };
    }
    this.queue.push(...tail);
  }

  /* ---------- 試合 ---------- */
  start() {
    this.lobby();
    const { CPU_JP } = this.arena.S.StCfg, n = this.opt.mons;
    /* 部屋主が「始める」を押したなら、部屋主の準備はできとる */
    const wait = this.seats.filter(s => s.who && !(s.who.on && s.who.team && (s.ready || s.who === this.host))).map(s => s.who);
    if (wait.includes(this.host)) refuse('team', '先に、使う四皇モンを決めてください');
    if (wait.length) refuse('not_ready', wait.map(p => p.name + 'さん').join('、') + 'の準備がまだです');

    this.seats = this.seats.map(s => (s.who || s.cpu != null ? s : { who: null, cpu: CPU_FILL, ready: false, temp: true }));
    const many = this.seats.filter(s => !s.who).length > 1, pick = this.arena.picker(), taken = this.seats.flatMap(s => (s.who ? s.who.team.map(m => m.name) : []));
    let k = 0;
    const list = this.seats.map(s => {
      if (s.who) { const mons = s.who.team.slice(0, this.most); return { name: s.who.name, cpu: null, mons: mons.concat(pick(n - mons.length, taken)) }; }
      return { name: 'CPU' + (many ? ++k : '') + '（' + CPU_JP[s.cpu] + '）', cpu: s.cpu, mons: pick(this.most, taken) };
    });
    this.draft = { g: this.code + '-' + this.arena.count(), list, order: list.map((l, i) => (l.cpu == null ? null : this.lineup(list, i))), end: 0 };
    if (!this.opt.show || list.every(l => l.cpu != null)) { this.fight(); return; }          // CPUどうしの観戦会は、見せ合っても選ぶ人がおらん
    this.state = 'pick'; this.touch(); this.flush();
    for (const p of this.people.values()) p.tell(this.table(p));
  }

  /* ---------- 見せ合い ---------- */
  /* 見せ合いの卓。相手の札は部屋で見えとる分だけ。自分の手持ちは中身まで（ここの番号で「この順で出す」と返してもらう） */
  table(p) {
    const d = this.draft, me = this.seatOf(p), F = this.F;
    return { t: 'pick', g: d.g, n: this.opt.mons, slots: F.seatsPerSide > 1 ? 1 : F.slots, total: TIME.pick, left: this.left(), me,
      seats: d.list.map((l, i) => ({ seat: i, side: this.sideOf(i), name: l.name, cpu: l.cpu, done: !!d.order[i], mons: l.mons.map(m => this.badge(m)) })),
      mine: me < 0 ? null : d.list[me].mons.map(m => ({ ...m, ...this.badge(m), look: undefined })), order: me < 0 ? null : d.order[me] };
  }
  left() { return this.draft.end ? Math.max(0, Math.round(this.draft.end - this.arena.clock.now()) / 1000) : TIME.pick; }
  choose(p, x) {
    if (this.state !== 'pick') refuse(this.state === 'battle' ? 'late' : 'not_now', this.state === 'battle' ? '時間切れで、もう試合が始まりました' : 'いまは選ぶ時間ではありません');
    const d = this.draft, i = this.seatOf(p), n = this.opt.mons;
    if (i < 0) refuse('not_yours', '選べるのは、席についている人だけです');
    const order = G.order(x, n, d.list[i].mons.length);
    if (!order) refuse('bad', '出す四皇モンを' + n + '体選んでください');
    d.order[i] = order;
    if (d.order.every(Boolean)) this.fight();
    else this.send({ t: 'picked', seats: d.order.map((o, k) => (o ? k : -1)).filter(k => k >= 0), left: this.left() });       // **だれが何を選んだかは入れん**
  }
  /* CPUの選出。人と同じで、相手の名前・タイプ・コストしか見らん */
  lineup(list, i) {
    const { StAI, RNG } = this.arena.S, n = this.opt.mons, F = this.F;
    if (this.opt.show) try {
      const foes = list.flatMap((l, k) => (this.sideOf(k) === this.sideOf(i) ? [] : l.mons.map(m => ({ name: m.name, types: m.types, cost: m.cost }))));
      const o = G.order(StAI.roster({ mine: list[i].mons, foes, n, slots: F.seatsPerSide > 1 ? 1 : F.slots, level: list[i].cpu, cost: this.opt.cost, rng: new RNG(this.arena.seed()) }).order, n, list[i].mons.length);
      if (o) return o;
    } catch (e) { this.arena.oops(e); }
    return list[i].mons.map((m, k) => k).slice(0, n);
  }
  /* 始まる前に取りやめて、部屋にもどす。準備の印は残すけん、席が埋まればすぐ始め直せる */
  callOff(why) {
    this.draft = null; this.state = 'lobby';
    for (let i = 0; i < this.seats.length; i++) if (this.seats[i].temp) this.free(i);
    this.notice(why); this.touch();
  }

  /* ---------- 始まり ---------- */
  fight() {
    const S = this.arena.S, { SIDE } = S.StCfg, F = this.F, d = this.draft;
    /* 決めんかった席は、並べた順の先頭から。roster＝見せ合いで見せた全員（だれを連れてきたかは、出てくるまで StMatch が隠す） */
    const list = d.list.map((l, i) => ({ name: l.name, cpu: l.cpu, mons: d.order[i] ? d.order[i].map(k => l.mons[k]) : l.mons.slice(0, this.opt.mons), roster: this.opt.show ? l.mons : undefined }));
    const sides = Array.from({ length: F.sides }, (_, i) => {
      const mine = list.slice(i * F.seatsPerSide, (i + 1) * F.seatsPerSide);
      return { name: mine.length > 1 ? SIDE[i].jp + 'チーム' : mine[0].name, seats: mine };
    });
    const here = f => [...this.people.values()].filter(p => p.on && (!f || f(p))).map(p => p.id);
    try {
      this.duel = new Duel({
        S, clock: this.arena.clock, game: d.g, fmt: this.opt.fmt, seed: this.arena.seed(), rule: { cost: this.opt.cost }, sides, timer: this.opt.timer,
        who: this.seats.map(s => (s.who ? s.who.id : null)),
        /* ここの seed は飾り（背景・観客）の種。試合の種は終わるまで誰にも言わん（分かれば、この先の運が全部見える） */
        info: { title: F.label, sub: '部屋 ' + this.code, scenery: this.opt.scenery, seed: this.arena.seed(), audience: true, code: this.code },
        house: {
          here: () => here(), fans: () => here(p => !p.tv && !this.duel.plays(p.id)), send: x => this.send(x),
          tell: (id, x) => { const p = this.people.get(id); if (p) p.tell(x); },
          notice: t => this.notice(t), crash: e => this.arena.oops(e), done: r => this.done(r)
        }
      });
    } catch (e) { this.arena.oops(e); this.callOff('試合を始められませんでした。もう一度ためしてください'); return; }
    this.draft = null; this.state = 'battle'; this.games++;
    for (const p of this.people.values()) p.side = -1;
    this.touch(); this.flush();
    this.duel.begin();
    this.arena.log('部屋 ' + this.code + ' で試合が始まりました（' + F.label + '・' + this.people.size + '人）');
  }
  done(r) {
    r.hits = this.duel.hits.filter(h => this.people.has(h.id)).map(h => ({ id: h.id, name: this.people.get(h.id).name, ok: h.ok }));
    for (const h of r.hits) if (h.ok) this.people.get(h.id).hit++;
    /* 連勝。タッグは2人で1組と数える */
    const ids = r.win < 0 ? [] : this.duel.who.filter((id, i) => id && this.sideOf(i) === r.win && this.people.has(id)), key = ids.join();
    this.streak = !key ? null : { id: ids[0], ids, name: ids.map(id => this.people.get(id).name).join('・'), n: this.streak && this.streak.ids.join() === key ? this.streak.n + 1 : 1 };
    this.state = 'result'; this.endAt = this.arena.clock.now();
    for (const s of this.seats) s.ready = false;
    this.send(r); this.touch();
  }
  again() {
    if (this.state === 'lobby') return;                // もうもどっとる。2回押しても、誰も困らん
    if (this.state !== 'result') refuse('not_now', this.state === 'pick' ? 'いまは、出す四皇モンを選んでいるところです' : 'まだ試合中です');
    const r = this.duel.result;
    this.state = 'lobby'; this.duel = null;
    for (let i = 0; i < this.seats.length; i++) if (this.seats[i].temp) this.free(i);       // 空席を埋めとっただけのCPUは帰る
    if (this.opt.mode === 'king') this.rotate(r.ranks, r.win);
    this.refill(); this.touch();
  }

  /* ---------- 時計 ---------- */
  /* 来とる用を全部すませて、次の用の時刻に目覚ましを1つだけかける */
  tick() {
    if (this.dead) return;
    const clock = this.arena.clock, rang = this.rang;
    let next = Infinity, more = true;
    this.rang = false;
    for (let i = 0; more && !this.dead && i < 200; i++) {
      more = false; next = this.duel ? this.duel.poll(rang) : Infinity;
      const now = clock.now(), at = (t, fn) => { if (more) return; if (now >= t) { fn(); more = true; } else next = Math.min(next, t); };
      const L = [...this.people.values()];
      for (const p of L) {
        if (p.on) continue;
        if (this.playing(p)) { if (!p.told) at(p.offAt + TIME.told * 1000, () => { p.told = true; this.notice(p.name + 'さんの通信が切れました。もどるのを待っています'); }); continue; }
        if (this.seatOf(p) >= 0 && this.state === 'lobby') at(p.offAt + TIME.seat * 1000, () => this.stand(p, true));
        at(p.offAt + TIME.person * 1000, () => this.remove(p));
      }
      if (this.host && !this.host.on && this.state !== 'battle' && L.some(p => p !== this.host && p.on && !p.tv)) at(this.host.offAt + TIME.host * 1000, () => this.passHost());
      if (this.draft) {
        if (!L.some(p => p.on)) this.draft.end = 0;                            // 全員の線が切れとるあいだは数えん
        else { this.draft.end = this.draft.end || now + TIME.pick * 1000; at(this.draft.end, () => this.fight()); }
      }
      if (this.state === 'result') at(this.endAt + TIME.result * 1000, () => this.again());
      if (L.some(p => p.on)) this.emptyAt = 0;
      else { this.emptyAt = this.emptyAt || now; at(this.emptyAt + TIME.room * 1000, () => this.close()); }
    }
    if (this.dead) return;
    const due = Math.max(next, clock.now()) + 1;
    if (this.timer && this.due <= due) return;         // もっと早い目覚ましがかかっとる。1通届くたびにかけ直しよったら、いつまでも鳴らん
    clock.clearTimeout(this.timer); this.timer = null; this.due = due;
    if (due < Infinity) this.timer = clock.setTimeout(() => { this.timer = null; this.rang = true; this.arena.stir.add(this); this.arena.settle(); }, due - clock.now());
  }
}

/* ============================================================
   会場ぜんたい
   ============================================================ */
class Arena {
  /* o = { S, clock?, pool?:()→CPUに持たせる四皇モン, log?, onError?, seed?:()→1〜2^32-1 } */
  constructor(o) {
    this.S = o.S; this.clock = o.clock || realClock; this.pool = o.pool || (() => []); this.log = o.log || (() => {}); this.onError = o.onError || (e => console.error('[arena]', e));
    this.seed = o.seed || (() => randomInt(1, 4294967296));
    this.links = new Set(); this.tokens = new Map(); this.rooms = new Map();
    this.stir = new Set(); this.board = false; this.no = 0; this.faces = new WeakMap(); this.closed = false; this.settling = false;
  }
  count() { return ++this.no; }
  oops(e) { try { this.onError(e); } catch (x) { console.error('[arena]', x); } }

  /* ---------- 線 ---------- */
  connect(conn) {
    if (this.closed) { conn.close(1001, 'サーバーを終了しています'); return; }
    const link = { conn, who: null, gate: new G.Gate(this.clock.now()), shy: null };
    link.shy = this.clock.setTimeout(() => { if (!link.who) conn.close(1008, '名乗りがありませんでした'); }, TIME.shy * 1000);
    this.links.add(link);
    conn.on('message', text => this.receive(link, text));
    conn.on('close', () => {
      this.links.delete(link); this.clock.clearTimeout(link.shy);
      const p = link.who; link.who = null;
      if (this.closed || !p || p.conn !== conn) return;          // 新しい線に乗りかえたあとの、古い線
      p.conn = null; p.offAt = this.clock.now();
      if (p.room) p.room.touch(); else this.forget(p);
      this.settle();
    });
  }
  receive(link, text) {
    if (this.closed) return;
    const now = this.clock.now(), gate = link.who ? link.who.gate : link.gate;
    let kind;
    try {
      const w = gate.weigh(now, text.length);
      if (w === 'cut') { link.conn.close(1008, '送りすぎのため、通信を切りました'); return; }
      if (w === 'drop') refuse('slow', '少し間をあけてください');
      let m = null;
      try { m = JSON.parse(text); } catch (e) { refuse('bad', 'うまく受け取れませんでした'); }
      if (!isObj(m) || typeof m.t !== 'string') refuse('bad', 'うまく受け取れませんでした');
      const fn = HEAR.get(m.t);
      if (!fn) refuse('unknown', 'この画面は古いか、新しすぎるようです。ページを開きなおしてください');
      kind = m.t;
      if (!gate.pass(now, kind)) { if (QUIET.has(kind)) return; refuse('slow', kind === 'say' ? 'コメントは少し間をあけてください' : '少し間をあけてください'); }
      if (kind === 'hello') this.hello(link, m);
      else if (!link.who) refuse('hello', '先に名前を送ってください');
      else fn.call(this, link.who, m);
    } catch (e) {
      const known = e instanceof Refuse;
      if (!known) this.oops(e);
      if (SURE.has(kind) || gate.pass(now, 'scold')) link.conn.send({ ...(known ? e.more : null), t: 'err', code: known ? e.code : 'oops', msg: known ? e.message : 'サーバーの中で問題が起きました。もう一度ためしてください', re: kind });
    } finally { this.settle(); }
  }
  /* 1通さばき終わるたびに、動いた部屋を配って、時計をかけ直す */
  settle() {
    if (this.closed || this.settling) return;
    this.settling = true;
    try {
      for (let i = 0; this.stir.size && i < 50; i++) {
        const L = [...this.stir]; this.stir.clear();
        for (const r of L) {
          try { r.tick(); } catch (e) { this.oops(e); if (r.duel) try { r.duel.broken(e); } catch (e2) { this.oops(e2); } }      // 時計が回せんくなった試合は、引き分けで畳む
          try { r.flush(); } catch (e) { this.oops(e); }
        }
      }
      if (this.board) { this.board = false; const f = prepare(this.list()); for (const l of this.links) if (l.who && !l.who.room) l.who.tell(f); }
    } catch (e) { this.oops(e); } finally { this.settling = false; }
  }

  /* ---------- 人 ---------- */
  hello(link, m) {
    let p = link.who, back = false;
    if (!p) {
      p = typeof m.token === 'string' && this.tokens.get(m.token) || null;
      back = !!p;
      if (!p) { p = new Person('p' + this.count(), randomBytes(18).toString('base64url'), this.clock.now()); this.tokens.set(p.token, p); }
      const old = p.conn;
      p.conn = link.conn; link.who = p; this.clock.clearTimeout(link.shy);
      if (old) {                                       // 同じ合言葉で2つ目の線。新しいほうを本人とみなす（古い線は、たいてい死にかけ）
        for (const l of this.links) if (l.conn === old) l.who = null;
        old.close(4001, '別の画面で開かれました');
      }
    }
    if (typeof m.name === 'string' || !back && p.name === 'ゲスト') {
      const name = G.name(this.S, m.name);
      p.name = p.room ? p.room.unique(name, p) : name;
    }
    p.tell({ t: 'welcome', id: p.id, token: p.token, name: p.name, ver: VER, room: p.room ? p.room.code : null, back });
    if (!p.room) p.tell(this.list());
    else if (back) p.room.back(p, { g: m.g, n: m.n });
    else p.room.touch();
  }
  forget(p) { this.tokens.delete(p.token); }
  /* 部屋に居らん人へ見せる、いま開いとる部屋の一覧 */
  list() {
    return { t: 'rooms', list: [...this.rooms.values()].map(r => ({ code: r.code, host: r.host ? r.host.name : '', n: [...r.people.values()].filter(p => p.on).length, state: r.state, fmt: r.opt.fmt, mode: r.opt.mode })) };
  }

  /* ---------- 部屋 ---------- */
  newCode() {
    for (;;) {
      const c = Array.from({ length: G.CODE }, () => G.LETTERS[randomInt(G.LETTERS.length)]).join('');
      if (!this.rooms.has(c)) return c;
    }
  }
  room(p) { if (!p.room) refuse('no_room', '部屋に入っていません'); this.stir.add(p.room); return p.room; }
  own(p) { const r = this.room(p); if (r.host !== p) refuse('not_host', '部屋主だけができます'); return r; }
  duel(p) { const r = this.room(p); if (!r.duel) refuse('not_now', 'いまは試合をしていません'); return r.duel; }

  /* ---------- 四皇モン ---------- */
  face(m) {
    let f = this.faces.get(m.look);
    if (!f) {
      const im = m.look.images, uri = [im.normal, im.attack, im.summon].find(x => x && x.length <= PIC);
      this.faces.set(m.look, f = uri ? { uri, pic: createHash('sha1').update(uri).digest('base64url').slice(0, 12) } : { pic: '' });
    }
    return f;
  }
  /* CPUの手持ちと、足りん枠の埋め合わせ。人が連れてきた子とは、なるべくかぶらせん。
     種は試合の種とは別に引く。顔ぶれは最初から見えるけん、同じ種やと、そこから試合の運を割り出される */
  picker() {
    const { RNG, StParty, StCfg } = this.S, rng = new RNG(this.seed()), pool = this.pool(), used = new Set();
    /* CPUも育てて出してくる。その子の持ち味を伸ばすことが多い（ひとり用の StDex.random と同じ癖）。
       部屋のCPUだけ育てとらんと、「素のままや」と分かって、読み合いが1つ減る */
    const habit = m => {
      const L = StCfg.STYLES, w = L.map(x => { const up = Object.keys(x.d).find(k => x.d[k] > 0); return up ? 0.4 + (m.stats[up] / 60) ** 2 : 1; });
      let r = rng.next() * w.reduce((a, b) => a + b, 0), i = 0;
      while (i < L.length - 1 && (r -= w[i]) > 0) i++;
      return L[i].k;
    };
    return (n, avoid) => {
      const out = [];
      while (out.length < n) {
        let bag = pool.filter(m => !used.has(m.name) && !avoid.includes(m.name));
        if (!bag.length) { if (used.size) { used.clear(); continue; } bag = pool; }
        const m = bag.length ? bag[rng.int(0, bag.length - 1)] : StParty.fromMaker({ name: 'ななし' + (out.length + 1) }, { src: 'guest' });
        used.add(m.name); out.push({ ...m, style: habit(m) });
      }
      return out;
    };
  }

  info() { return { rooms: this.rooms.size, people: [...this.links].filter(l => l.who).length }; }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const r of this.rooms.values()) { r.dead = true; this.clock.clearTimeout(r.timer); }
    for (const l of this.links) this.clock.clearTimeout(l.shy);
    this.rooms.clear(); this.tokens.clear(); this.links.clear(); this.stir.clear();
  }
}

/* ============================================================
   届いた1通 → すること。this は Arena、p は送ってきた本人
   （{} やのうて Map で引く。{} やと「__proto__」や「constructor」という種類を送られた時に、何か返ってきてしまう）
   ============================================================ */
const HEAR = new Map(Object.entries({
  hello() {},                                          // receive() が先に受ける。種類の名簿にだけ載せとく
  /* here＝画面に戻ってきた印。時間切れが続いて持ち時間が5秒になっとった人へ、元の長さを返す */
  ping(p, m) { p.tell({ t: 'pong', c: typeof m.c === 'number' ? m.c : 0 }); if (m.here === true && p.room && p.room.duel) this.duel(p).alive(p.id); },

  make(p, m) {
    if (this.rooms.size >= MAX.rooms) refuse('full', '部屋がいっぱいです。だれかの部屋に入ってください');
    const opt = G.options(this.S, m.opt);
    if (p.room) { this.stir.add(p.room); p.room.remove(p); }
    const r = new Room(this, this.newCode(), opt);
    this.rooms.set(r.code, r); this.stir.add(r);
    r.enter(p, m.tv === true);
    this.log('部屋 ' + r.code + ' ができました');
  },
  join(p, m) {
    const r = this.rooms.get(G.code(m.code));
    if (!r) refuse('no_room', 'その部屋は見つかりません。合言葉をたしかめてください');
    this.stir.add(r);
    if (p.room === r) { r.touch(); return; }
    r.vacancy();                                       // 満員と分かってから元の部屋を出ても、もう戻れん
    if (p.room) { this.stir.add(p.room); p.room.remove(p); }
    r.enter(p, m.tv === true);
  },
  leave(p) { if (p.room) this.room(p).remove(p); },

  sit(p, m) { this.room(p).sit(p, m.seat); },
  stand(p) { this.room(p).stand(p); },
  queue(p, m) { this.room(p).line(p, m.on !== false); },
  ready(p, m) { this.room(p).ready(p, m.on !== false); },
  team(p, m) {
    if (!Array.isArray(m.mons)) refuse('bad', '四皇モンをうまく受け取れませんでした');
    const team = m.mons.slice(0, MAX.team).map(x => this.S.StParty.sanitize(x)).filter(Boolean);
    if (!team.length) refuse('bad', '四皇モンをうまく受け取れませんでした');
    p.team = team;
    if (!p.room) return;
    const i = p.room.seatOf(p);
    if (i >= 0) p.room.seats[i].ready = false;
    p.room.touch();
  },

  opt(p, m) { this.own(p).setOpt(isObj(m.opt) ? m.opt : m); },
  cpu(p, m) { this.own(p).cpu(m.seat, m.level === undefined ? null : m.level); },
  kick(p, m) {
    const r = this.own(p), who = typeof m.id === 'string' ? r.people.get(m.id) : null;
    if (!who || r.seatOf(who) < 0) refuse('bad', 'その人は席にいません');
    r.stand(who, true);
    if (who !== p) who.tell({ t: 'err', code: 'kicked', msg: '部屋主が席を空けました' });
  },
  start(p) { this.own(p).start(); },
  pick(p, m) { this.room(p).choose(p, m.order); },
  again(p) { this.own(p).again(); },

  cmd(p, m) { this.duel(p).cmd(p.id, m); },
  undo(p, m) { this.duel(p).undo(p.id, m); },
  seen(p, m) { if (p.room && p.room.duel) this.duel(p).sawTo(p.id, m.n); },
  giveup(p, m) { const d = this.duel(p); d.mine(p.id, m.seat); if (d.over) refuse('late', '試合はもう終わっています'); d.quit(p.id, p.name); },

  say(p, m) {
    const r = this.room(p), text = G.comment(m.text), i = r.seatOf(p);
    if (!text) refuse('bad', 'その文字は流せません');
    r.send({ t: 'say', id: p.id, name: p.name, text, color: G.color(m.color), size: G.oneOf(m.size, ['m', 's', 'l']), pos: G.oneOf(m.pos, ['flow', 'top', 'bottom']), stamp: G.stamp(m.stamp),
      side: r.state !== 'lobby' && i >= 0 ? r.sideOf(i) : undefined });
    if (r.duel) r.duel.alive(p.id);
  },
  cheer(p, m) {
    const d = this.duel(p);
    d.cheer(p.id, m.side); d.alive(p.id);
    if (p.side < 0) { p.side = m.side; p.room.touch(); }          // 最初に応援したほうの客席に座る
  },
  bet(p, m) {
    if (p.tv) refuse('not_now', '観戦用の画面では予想できません');
    this.duel(p).bet(p.id, m.side);
    if (p.side !== m.side) { p.side = m.side; p.room.touch(); }
  }
}));

module.exports = { Arena, Room, VER, MAX, TIME, realClock };

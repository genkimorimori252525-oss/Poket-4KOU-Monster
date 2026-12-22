/* ============================================================
   四皇スタジアム：ひとり用の試合の口（1台で全部すむもの）

   対戦画面（ui_battle.js）は「試合の口」だけを見て動く。通信のときは net.js が同じ形を出すけん、
   画面のほうは「今これはソロか通信か」を気にせんでよい。

   試合の口 = {
     kind:'local'|'net', pack, view, n, me:[自分が動かす席], info:{title,sub,scenery,audience,…},
       pack と view は**もう隠してある**。相手の子には hid:true が付いとって、能力も未使用の技も入っとらん
     look(seat) → {view, pack}  … その席の人だけに見せてよい見え方（1台を渡し合う時、盤を開く間だけ使う）
     start()                    … 最初の1回ぶんを流し始める（画面の用意ができてから呼ぶ）
     on(種類, fn) → やめる関数  … 'batch' 'wait' 'over' 'say' 'cheer' 'people' 'bets' 'err' 'close'
     submit(seat, cmd) → {ok,msg} / undo(seat) → bool
     seen(n)                    … n番目の演出を見終わった
     giveUp(seat) / say(c) / cheer(side) / bet(side) / hold(止める?) / close()
   }
   'batch' = {n, ev, view, think, fresh}、'wait' = {seats:[まだの席], left:残り秒|null}
   ============================================================ */
const StLocal = (() => {

  /* 小さい連絡網。聞く側が途中で抜けても、ほかの聞き手へは届く */
  function bus() {
    const map = {};
    return {
      on(k, fn) { (map[k] = map[k] || []).push(fn); return () => { map[k] = (map[k] || []).filter(x => x !== fn); }; },
      emit(k, v) { for (const fn of (map[k] || []).slice()) { try { fn(v); } catch (e) { console.error('[試合] ' + k, e); } } },
      clear() { for (const k in map) delete map[k]; }
    };
  }

  /* o = {fmt, seed, rule, sides:[{name,seats:[{name,cpu,mons}]}], info} */
  function create(o) {
    const mt = new StMatch(o), B = bus();
    let shown = 0, held = false, timer = 0, dead = false;
    /* 誰の目で見るか。人が片側だけに居るならその目。両側に居る（1台を渡し合う）なら、画面に出すのは
       誰に見られてもよい分だけ。1人も居らん（CPU観戦）なら、手の内も全部見せる */
    const me = mt.cpu.map((c, i) => (c == null ? i : -1)).filter(i => i >= 0), sides = new Set(me.map(i => mt.st.seats[i].side));
    const who = !me.length ? 'all' : sides.size === 1 ? me[0] : undefined;

    const S = {
      kind: 'local', pack: mt.pack(who), view: mt.view(who), n: 0, me, look: seat => ({ view: mt.view(seat), pack: mt.pack(seat) }),
      info: o.info || {}, match: mt, on: B.on,
      start() { push(mt.start()); },
      submit(seat, cmd) {
        if (dead || mt.over) return { ok: false, msg: '試合はもう終わっています' };
        const r = mt.submit(seat, cmd);
        if (r.ok) next();
        return r;
      },
      undo(seat) { return mt.unsubmit(seat); },
      seen(n) {
        if (dead || n < S.n || n <= shown) return;
        shown = n;
        if (mt.over) { B.emit('over', { replay: mt.replay() }); return; }
        next();
      },
      giveUp(seat) { const b = mt.giveUp(seat); if (b) push(b); else next(); },
      hold(on) { held = !!on; if (!held) next(); },
      auto(seat) { mt.auto(seat); next(); },
      say(c) { B.emit('say', { ...c, own: true }); },
      cheer(side) { B.emit('cheer', { side, own: true }); },
      bet() {}, close() { dead = true; clearTimeout(timer); clearTimeout(ponT); B.clear(); }
    };

    /* CPUには、画面が暇な間に考えさせておく。1回7ミリ秒までに区切って、指の動きや弾幕の流れを止めん */
    let pon = null, ponT = 0;
    function ponder() {
      clearTimeout(ponT);
      if (dead || mt.over) return;
      if (!pon) pon = mt.ponder();
      const t0 = performance.now();
      while (performance.now() - t0 < 7) if (pon.next().done) return;
      ponT = setTimeout(ponder, 10);
    }
    const settle = () => { clearTimeout(ponT); if (pon) while (!pon.next().done) { /* 残りを考え切る */ } pon = null; };

    /* 全員そろっとって、画面も追いついとったら1ターン進める。
       人が1人も居らん試合（CPU観戦）は、演出のあと少し置いてから勝手に進む */
    function next() {
      clearTimeout(timer);
      if (dead || held || mt.over) return;
      const w = mt.waiting();
      if (shown >= S.n) ponder();
      if (w.length) { B.emit('wait', { seats: w, left: null }); return; }
      if (shown < S.n) return;
      timer = setTimeout(() => { if (!dead && !held && !mt.over) { settle(); push(mt.step()); } }, S.me.length ? 0 : 650);
    }
    function push(b) { clearTimeout(ponT); clearTimeout(timer); pon = null; S.n = b.n; const x = mt.batchFor(b, who); S.view = x.view; StMatch.reveal(S.pack, x.fresh); B.emit('batch', x); }
    return S;
  }

  /* 終わった試合をもう一度見る。隠しとった手の内も、ここでは全部見える（答え合わせ）。入力の記録と種だけで、まったく同じ試合になる（決定論の役得） */
  function replay(rep, info) {
    const mt = new StMatch(rep), B = bus(), log = rep.log.slice();
    let shown = 0, held = false, timer = 0, dead = false;
    const S = {
      kind: 'local', replay: true, pack: mt.pack('all'), view: mt.view('all'), n: 0, me: [], look: () => ({ view: S.view, pack: S.pack }), info: info || {}, on: B.on,
      start() { push(mt.start()); },
      submit: () => ({ ok: false, msg: 'これはリプレイです' }), undo: () => false, giveUp() {}, bet() {}, auto() {},
      say(c) { B.emit('say', { ...c, own: true }); }, cheer(side) { B.emit('cheer', { side, own: true }); },
      hold(on) { held = !!on; if (!held) next(); },
      seen(n) { if (dead || n < S.n || n <= shown) return; shown = n; if (mt.over || !log.length) { B.emit('over', { replay: rep }); return; } next(); },
      close() { dead = true; clearTimeout(timer); B.clear(); }
    };
    function next() {
      clearTimeout(timer);
      if (dead || held || mt.over || shown < S.n || !log.length) return;
      timer = setTimeout(() => { if (!dead && !held && log.length) push(mt.feed(log.shift())); }, 450);
    }
    function push(b) { S.n = b.n; const x = mt.batchFor(b, 'all'); S.view = x.view; B.emit('batch', x); }
    return S;
  }

  /* 通信の試合の記録（種と入力）＋持ち物 → リプレイの形 */
  function fromPack(pack, rec) {
    return { v: 1, fmt: pack.fmt, seed: rec.seed, rule: rec.rule || pack.rule, log: rec.log,
      sides: pack.sides.map(s => ({ name: s.name, seats: pack.seats.filter(p => p.side === s.id).map(p => ({ name: p.name, cpu: 0, mons: p.mons.map(i => pack.mons[i]) })) })) };
  }

  return { create, replay, fromPack, bus };
})();

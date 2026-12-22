/* ============================================================
   四皇スタジアム：対戦画面・観戦画面・結果

   見とるのは「試合の口」（docs §5.9）だけ。ソロか通信か、対戦者か観客かで画面を作り分けん。
   違うのは「自分が動かす席（session.me）が居るかどうか」だけで、
   居れば命令の盤、居らんければ応援の盤が、同じ場所に出る。

   **盤に「お助け表示」を足さん。** 動く順番・効きめの見込み・相手が何を撃てるかは出さん決まり
   （鴨川「速い順などはいらないかな。ポケモンでもそういうのないじゃん」）。そこを読むのが遊びやけん。
   相手の子は view.mons[i].hid が付いとって、能力も体力の実数も未使用の技も、そもそも渡って来とらん。

   流れ: batch が届く → 舞台で再生 → 終わったら seen(n) → 自分の番なら盤を開く → submit
   ============================================================ */
const StUIBattle = (() => {
  const { FORMATS, RANGE_JP, RANGE_ICON, RANGE_COL, BEATS, SHOUT, STATUS, SIDE, SHOUT: SH } = StCfg;
  const { el, fill, put, btn, arm, seg, toggle, slider, sheet, toast, icon, ui } = StKit;
  const SPEEDS = [1, 1.5, 2, 3];
  const CATS = ['melee', 'remote', 'ranged'];                       // 三すくみの並び（左が右に勝つ。端はつながっとる）
  const pct = v => Math.round(v * 100) + '%';

  function mount(box, a) {
    /* 0. 状態（描画の輪・イベントが読むものは全部ここ） */
    const S = a.session, info = S.info || {}, P = S.pack, F = FORMATS[P.fmt], opt = StSave.d.opt;
    const two = P.sides.length === 2, mySides = [...new Set(S.me.map(i => P.seats[i].side))];
    const player = S.me.length > 0, hot = mySides.length > 1;          // hot: 1台を渡し合う対戦（たがいの入力は隠す）
    let view = S.view, stage = null, dm = null, au = null, ready = false, dead = false, playing = false, over = null, replay = null;
    let queue = [], offs = [], noted = new Set(), shownN = 0, playT = 0, waitInfo = null, waitT = 0;
    let cmd = null;                                                    // いま開いとる盤 {seat, L, k:何枠め, picks, shout, page}
    let sentN = {}, handed = -1, autoAll = false, talkT = 0, tab = 'log', lastOwn = {}, best = null, cheerN = [], betMine = -1, bets = null, stampAt = 0;
    const logBox = el('div.bt-log'), thinkBox = el('div.bt-think'), manBox = el('div.bt-man');
    const talk = [];                                                   // みんなのコメント（横に残す分）
    let crowdN = 0, saidN = 0, crowdT = 0, seats0 = 0;                 // 来場の数（目に見えとる分）・届いたコメントの数・本物の観客の数

    /* ---------- 骨組み ---------- */
    const cv = el('canvas.bt-cv'), dcv = el('canvas.bt-dm'), bubble = el('div.bt-talk', { hidden: true }), badge = el('div.bt-badge', { hidden: true });
    const stageBox = el('div.bt-stage', null, cv, dcv, bubble, badge);
    const top = el('div.bt-top'), cmdBox = el('div.bt-cmd', { role: 'group', 'aria-label': '命令' }), tabs = el('div.bt-tabs'), chat = el('div.bt-chat');
    const skipB = el('button.btn.small.bt-skip', { type: 'button', hidden: true, on: { click: () => { ui('ui_tab'); if (stage) stage.skip(); } } }, 'とばす ▶▶');
    const cmdWrap = el('div.bt-cw', null, cmdBox, skipB);
    const mini = el('button.bt-mini.tap', { type: 'button', on: { click: () => { ui('ui_drawer'); chatSheet(); } } }, '弾幕');
    stageBox.append(mini);
    const live = el('div.bt-live', { hidden: true }), liveN = el('b.num'), liveC = el('b.num'), liveK = el('span', null, '来場');
    put(live, el('span', null, liveK, liveN), el('span', null, 'コメント', liveC));
    const root = el('div.bt', null, top, stageBox, cmdWrap, tabs, chat);
    box.append(root);

    /* ---------- 上の得点板 ---------- */
    const score = {};
    (function buildTop() {
      const cell = i => {
        const s = P.sides[i], ids = P.seats.filter(p => p.side === i).flatMap(p => p.mons);
        const num = el('b.num'), bar = el('i', { style: { '--c': StKit.sideCol(i) } }), risk = el('u'), dots = ids.map(m => el('i.dot', { title: P.mons[m].name }));
        const e = el(P.rule.cost ? 'button.sb.tap' : 'div.sb', { style: { '--c': StKit.sideCol(i) }, data: { side: i }, on: P.rule.cost ? { click: () => { ui('ui_drawer'); aboutOwn(); } } : {} },
          el('div.sb-n', null, el('span.sb-s', null, SIDE[i].jp), el('span.cut', null, s.name || SIDE[i].jp + 'チーム')),
          el('div.sb-d', null, dots), P.rule.cost ? el('div.sb-o', { title: '所持コスト。0になったら負け' }, el('div.meter', null, bar, risk), num) : null);
        score[i] = { e, num, bar, risk, on: new Set(), dots: Object.fromEntries(ids.map((m, k) => [m, dots[k]])), max: ids.length * StCfg.RULE.ownPerMon };
        return e;
      };
      const mid = el('div.sb-mid'), n = P.sides.length, near = mySides.length === 1 ? mySides[0] : 0;
      score.mid = mid; score.t = el('b.num', null, '1'); score.q = el('span', null, '第1Q');
      put(mid, el('div.small', null, 'ターン ', score.t), el('div.small.dim', null, score.q));
      const ord = [near].concat(P.sides.map(s => s.id).filter(i => i !== near));
      const left = ord.slice(0, n / 2), right = ord.slice(n / 2);
      top.classList.toggle('four', n > 2);
      put(top, el('button.bt-menu.tap', { type: 'button', 'aria-label': 'メニュー', on: { click: () => { ui('ui_drawer'); menu(); } } }, '≡'), left.map(cell), mid, right.map(cell),
        score.sp = el('button.bt-menu.tap.num', { type: 'button', 'aria-label': '演出の速さ', on: { click: () => setSpeed(SPEEDS[(SPEEDS.indexOf(opt.speed) + 1) % SPEEDS.length]) } }, '×' + opt.speed));
    })();
    const aboutOwn = () => sheet({ title: '所持コスト', body: el('div.col', null, el('p', null, '名前の下の数字は、チームの「持ちこたえる力」です。四皇モンがたおれると、その子のコストのぶん減ります。0になると、控えが残っていても負けです。'),
      el('p', null, 'たおした側は少し取り返します。コストの低い子で高い子をたおすほど、多く返ってきます。'),
      el('p', null, '棒の', el('span.sb-key'), 'の部分は、いま場にいる子がたおれた時に減る分です。棒が全部この色になったら、その子がたおれた時点で負けになります。'),
      el('div.col', { style: { gap: '4px' } }, P.sides.map(s => el('div.row.small', null, el('span', { style: { color: StKit.sideCol(s.id) } }, StText.side(view, s.id)), el('b.num.gold', { style: { fontWeight: 400 } }, String(lastOwn[s.id] == null ? score[s.id].max : lastOwn[s.id]))))),
      el('p.small.dim', null, '時間いっぱいまで決着がつかない時は、この数字が多いほうの勝ちです。')) });
    function setOwn(i, own, flash) {
      const s = score[i];
      if (!s || !s.bar || !P.rule.cost) return;
      const was = lastOwn[i]; lastOwn[i] = own;
      s.bar.style.width = Math.max(0, Math.min(100, own / s.max * 100)) + '%'; s.num.textContent = String(own); s.num.classList.toggle('over', own > s.max); risk(i);
      if (flash && was != null && was !== own) { const d = el('span.sb-pop', { cls: own > was ? 'up' : 'down' }, (own > was ? '+' : '') + (own - was)); s.e.append(d); setTimeout(() => d.remove(), 1300); }
    }
    /* いま場におる子（ダブルなら高いほう）が倒れたら減る分を、棒の上に重ねる。棒ぜんぶを覆ったら、控えが元気でも次で終わり */
    function risk(i) {
      const s = score[i], own = lastOwn[i]; if (!s.risk || own == null) return;
      const c = Math.max(0, ...[...s.on].map(m => (view.mons[m] || P.mons[m]).cost || 0)), w = v => Math.max(0, Math.min(100, v / s.max * 100));
      s.risk.style.left = w(own - c) + '%'; s.risk.style.width = w(own) - w(own - c) + '%';
      s.e.classList.toggle('danger', own > 0 && c >= own);
    }
    function field(i, m, on) { const s = score[i]; if (!s) return; if (on) s.on.add(m); else s.on.delete(m); risk(i); }
    function syncTop(v) {
      score.t.textContent = String(Math.max(1, v.turn)); score.q.textContent = '第' + Math.max(1, v.quarter) + 'Q' + (StEngine.bonusOf(v.quarter) > 1 ? ' ×' + StEngine.bonusOf(v.quarter).toFixed(2) : '');
      for (const s of v.sides) { score[s.id].on = new Set(v.mons.filter(m => m.side === s.id && m.slot >= 0 && !m.dead).map(m => m.id)); setOwn(s.id, s.own); score[s.id].e.classList.toggle('out', !!s.out); }
      for (const m of v.mons) dot(m.id, m.dead ? 'dead' : m.slot >= 0 ? 'on' : '');
    }
    function dot(m, k) { const s = score[P.seats[monSeat(m)].side], d = s && s.dots[m]; if (d) { d.className = 'dot ' + k; } }
    const monSeat = m => P.seats.findIndex(p => p.mons.includes(m));

    /* ---------- 舞台・弾幕 ---------- */
    function start() {
      for (const p of P.seats) for (const d of p.roster || []) StDex.images(d);       // 見せ合いの顔ぶれは先に読んでおく。出てくる瞬間に読み始めたら、絵が間に合わん
      stage = new StStage(cv);
      stage.pov = mySides.length ? mySides[0] : 0;
      stage.speed = opt.speed; stage.shake = opt.shake;
      dm = new StDanmaku(dcv); applyDm();
      if (info.audience) seatAudience();
      fit();
      stage.on('ev', onEv);
      offs = [S.on('batch', b => { for (const x of b.fresh || []) if (x.i < 0) for (const k of [...faces.keys()]) if (k.startsWith(x.m + ':')) faces.delete(k); queue.push(b); if (playing && queue.length > 1) stage.skip(); pump(); }), S.on('wait', onWait), S.on('over', o => { replay = o && o.replay; finish(); }),
        S.on('say', onSay), S.on('cheer', onCheer), S.on('people', onPeople), S.on('bets', b => { bets = b; if (!player) openBoard(); }),
        S.on('err', e => toast(e && e.msg || '通信がうまくいきませんでした', 'bad')), S.on('close', e => { if (!dead) closed(e); })];
      stage.say('よみこみ中…');
      stage.load(P, { scenery: info.scenery || 'stadium', seed: info.seed || 1 }).catch(e => { console.error('[舞台] 読み込み', e); toast('絵の一部を読み込めませんでした', 'bad'); }).then(() => {
        if (dead) return;
        ready = true;
        if (S.room && stage.scenery && S.room.people) onPeople(S.room.people);
        if (S.live) { view = S.view; stage.set(view); syncTop(view); shownN = S.n; }
        S.start();
        play(info.bgm || 'battle');
        pump();
        if (S.live && !playing && !queue.length) { S.seen(S.n); after(); }
      });
    }
    /* ひとりの時の客席。試合の外の事情（連勝中・初めて・夜中・相手の格）も教えとくと、始まる前の声が変わる */
    function seatAudience() {
      const R = StSave.d.record, t = new Date(), solo = S.kind === 'local' && player && !hot;
      au = new StAudience((info.seed || 1) + 77); au.volume = S.kind === 'net' ? 0.35 : player ? 0.7 : 0.9;
      au.setup({ kind: S.replay ? 'replay' : S.kind === 'net' ? 'net' : player ? info.kind || 'free' : 'watch', level: info.level, scenery: info.scenery, me: S.me, hour: t.getHours(), dow: t.getDay() });
      if (solo) au.setup({ streak: Math.max(0, R.run), losing: Math.max(0, -R.run), first: !R.games, again: !!info.again });
    }
    const npc = l => { if (opt.npc) for (const x of l) dm.push(x.c, x.after); };
    function applyDm() { dm.enabled = opt.dm; dm.opacity = opt.dmOpacity; dm.scale = opt.dmScale; dm.showNpc = opt.npc; dcv.style.visibility = opt.dm ? '' : 'hidden'; }

    async function pump() {
      if (playing || !ready || dead) return;
      playing = true;
      while (queue.length && !dead) {
        const b = queue.shift();
        playT = 0; closeBoard(); noted = new Set();
        /* 何回ぶんも溜まっとる（画面が寝とった等）なら、古い分は絵を飛ばして追いつく */
        try { if (queue.length >= 1) stage.set(b.view); else await stage.play(b, { speed: opt.speed }); } catch (e) { console.error('[舞台] 再生', e); stage.set(b.view); }
        if (dead) return;
        record(b);
        view = b.view; shownN = b.n; syncTop(view);
        S.seen(b.n);
      }
      playing = false;
      after();
    }
    function after() {
      if (dead || playing || queue.length) return;
      if (over) { result(); return; }
      if (view.phase === 'over') return;                              // 'over' が届くのを待つ
      mood(); openBoard();
    }

    /* ---------- 曲 ---------- */
    let tune = '';
    function play(name, o) { tune = name; try { StSound.bgm.play(name, o); } catch (e) { /* 曲が無くても試合はできる */ } }
    /* 最後の1体が追いつめられたら、曲で知らせる。1度変わったら戻さん（行ったり来たりすると落ちつかん） */
    function mood() {
      if (tune === 'pinch') return;
      const edge = i => { const L = view.mons.filter(m => m.side === i && !m.dead); return !view.sides[i].out && L.length === 1 && L[0].slot >= 0 && L[0].hp <= L[0].maxHp / 3; };
      const live = view.sides.filter(x => !x.out).map(x => x.id);
      if ((mySides.length === 1 ? mySides : live.length === 2 ? live : []).some(edge)) play('pinch', { fade: 0.6 });
    }

    function onEv(x) {
      const e = x.e, v = x.view;
      note(e, v);
      if (e.t === 'own') setOwn(e.side, e.own, true);
      if (e.t === 'send' || e.t === 'recall' || e.t === 'faint') { dot(e.m, e.t === 'send' ? 'on' : e.t === 'faint' ? 'dead' : ''); field(v.mons[e.m].side, e.m, e.t === 'send'); }
      if (e.t === 'turn') { score.t.textContent = String(e.n); }
      if (e.t === 'quarter') score.q.textContent = '第' + e.q + 'Q' + (e.bonus > 1 ? ' ×' + e.bonus.toFixed(2) : '');
      if (e.t === 'out' && score[e.side]) score[e.side].e.classList.add('out');
      if (e.t === 'end') { if (e.win < 0) { tune = ''; try { StSound.bgm.stop(); } catch (x2) { /* 同上 */ } } else { const good = mySides.length !== 1 || e.win === mySides[0]; play(good ? 'win' : 'lose', { wait: good ? 0.6 : 0.9 }); } }
      /* 相手の数字は割合で届くけん、「最大体力の何割を持っていったか」で比べる */
      for (const r of [e].concat(e.res || [])) if (r.t === 'hit' && r.real / r.max > (best ? best.p : 0)) { const w = v.mons[r.by], q = w && w.moves[r.i]; best = { p: r.real / r.max, by: r.by, m: r.m, name: q && q.name || e.name || '' }; }
      if (au) {
        dm.npcMax = e.t === 'end' ? 60 : e.t === 'faint' || e.t === 'begin' ? 36 : 24;      // ここぞの場面だけ、画面を埋めてよい
        const l = au.react(e, v), quiet = x.skip && e.t !== 'faint' && e.t !== 'end';        // 絵を飛ばした時に、飛ばした分の声までいっぺんに流さん
        for (const c of l) if (opt.npc && !quiet) dm.push(c.c, c.after / Math.max(1, opt.speed * 0.8));
      }
      if (info.talk) {
        if (e.t === 'turn' && e.n === 1) say(info.talk.start);
        if (e.t === 'send' && e.why === 'replace' && e.side === info.talk.side && v.mons.filter(m => m.side === e.side && !m.dead).length === 1) say(info.talk.ace);
      }
    }
    function say(text) {
      if (!text) return;
      fill(bubble, el('b.gold', null, info.talk.name || ''), el('span', null, text)); bubble.hidden = false; talkT = 3.4;
    }

    /* ---------- 弾幕・応援 ---------- */
    function onSay(c) {
      dm.push({ ...c, kind: c.stamp ? 'stamp' : 'say' }); saidN++;
      if (c.name) { talk.push(c); if (talk.length > 60) talk.shift(); if (tab === 'men') paintTab(); }
      if (c.id && stage && stage.scenery && stage.scenery.jump) stage.scenery.jump(c.id);
      if (S.kind === 'local' && au && c.own) npc(au.echo(c.text, view));
    }
    function onCheer(c) {
      if (c.n) cheerN = c.n; else if (c.side >= 0) cheerN[c.side] = (cheerN[c.side] || 0) + 1;
      if (stage && stage.scenery) { if (stage.scenery.hype) stage.scenery.hype(0.7); if (c.by && stage.scenery.jump) stage.scenery.jump(c.by); }
      paintCheer();
    }
    /* 客席の人数とコメントの数。ひとりの時は客席の声（audience.js）の分、通信の時は**本物の人の数だけ**。混ぜて盛ったらいかん */
    function paintLive(dt) {
      const net = S.kind === 'net', on = ready && (net ? seats0 > 0 : !!au && opt.npc);
      if (live.hidden === on) live.hidden = !on;
      if (!on || (crowdT -= dt) > 0) return;
      crowdT = 0.12;
      const to = net ? seats0 : au.people;
      crowdN = Math.abs(to - crowdN) < 1 || !crowdN ? to : crowdN + (to - crowdN) * 0.12;
      liveK.textContent = net ? '観客' : '来場'; liveN.textContent = Math.round(crowdN).toLocaleString('ja-JP'); liveC.textContent = (net ? saidN : au.count).toLocaleString('ja-JP');
    }
    function onPeople(list) { seats0 = (list || []).filter(p => p.on !== false && !(p.seat >= 0) && !p.tv).length; if (stage && stage.scenery && stage.scenery.people) stage.scenery.people((list || []).filter(p => p.on !== false && !(p.seat >= 0) && !p.tv).map(p => ({ id: p.id, name: p.name, side: p.side, you: !!p.you }))); if (tab === 'men') paintTab(); }

    /* 打つところ。盤の下の1行（chat）と、場所が無い時のシート（弾幕ボタン）の両方で同じ部品を使う */
    const cs = { color: '#ffffff', size: 'm', pos: 'flow' };
    function composer(done, wide) {
      const inp = el('input', { type: 'text', maxlength: '60', placeholder: wide ? 'コメントを流す' : 'コメント', enterkeyhint: 'send', autocomplete: 'off', 'aria-label': 'コメント' });
      const send = () => { const c = StDanmaku.parse(inp.value, cs); if (!c.text) return; if (post(c)) { inp.value = ''; if (done) done(); } };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); } });
      return { inp, box: el('div.grow', null, inp), go: btn('流す', send, { cls: 'small main', snd: 'ui_pick' }) };
    }
    function buildChat() {
      const c = composer(null, !player), pal = el('button.btn.small.icon', { type: 'button', 'aria-label': '色と位置', on: { click: () => sheet({ title: 'コメントの見た目', body: looks(k => { pal.firstChild.style.background = k; }) }) } }, el('span.pal', { style: { background: cs.color } }));
      fill(chat, live, pal, c.box, btn('スタンプ', () => stamps(), { cls: 'small' }), c.go);
      chat.inp = c.inp;
    }
    function chatSheet() {
      const c = composer(() => h.close(), false), h = sheet({ title: '弾幕を飛ばす', body: el('div.col', null, el('div.row', { style: { flexWrap: 'nowrap', gap: '6px' } }, c.box, c.go), el('div.stamps', null, stampBtns(() => h.close())), looks()) });
    }
    function post(c) {
      const now = performance.now();
      if (now - stampAt < 350) return false;                          // 連打で自分の画面を埋めん
      stampAt = now; S.say(c); return true;
    }
    function looks(onCol) {
      const mk = () => StDanmaku.COLORS.map(c => el('button.pick.tap', { type: 'button', title: c.label, 'aria-label': c.label, cls: cs.color === c.col ? 'on' : '', style: { background: c.col }, on: { click: () => { cs.color = c.col; if (onCol) onCol(c.col); fill(grid, mk()); ui('ui_tab'); } } }));
      const grid = el('div.picks', null, mk());
      return el('div.col', null, grid,
        seg([{ v: 'flow', label: '流れる' }, { v: 'top', label: '上に止める' }, { v: 'bottom', label: '下に止める' }], cs.pos, v => { cs.pos = v; }),
        seg([{ v: 's', label: '小さい' }, { v: 'm', label: 'ふつう' }, { v: 'l', label: '大きい' }], cs.size, v => { cs.size = v; }),
        el('p.small.dim', null, '文の先頭に「ue」「shita」「red」「big」などと書いても変えられます。例：ue red big うおおお'));
    }
    const stampBtns = done => StDanmaku.STAMPS.map(s => el('button.stamp.tap', { type: 'button', style: { color: s.c.color }, on: { click: () => { if (post({ ...(StDanmaku.stamp ? StDanmaku.stamp(s.k, ++stampK) : s.c), stamp: s.k })) done && done(); } } }, s.label));
    let stampK = 0;
    function stamps() { const h = sheet({ title: 'スタンプ', body: el('div.stamps', null, stampBtns(() => h.close())) }); }

    /* ---------- 盤（命令・応援・待ち・結果） ---------- */
    /* 演出のあいだ、盤は消さんで暗くするだけ（毎ターン消えたり出たりすると目が疲れるし、高さも跳ねる） */
    function closeBoard() {
      cmd = null; clearTimeout(waitT); if (stage) { stage.pickEnd(); stage.focus([]); }
      if (!player) { watch(); return; }
      cmdBox.classList.add('busy'); cmdBox.inert = true; skipB.hidden = false;
    }

    const wakeBoard = (cls) => { clearTimeout(waitT); cmdBox.className = 'bt-cmd' + (cls ? ' ' + cls : ''); cmdBox.inert = false; skipB.hidden = true; };
    function openBoard() {
      if (dead || playing || over) return;
      const need = StEngine.needs(view).filter(i => S.me.includes(i) && sentN[i] !== shownN);
      if (!player) { watch(); return; }
      /* 出し終わった直後は、すぐ結果が届くことが多い。「待っています」は、ほんとに待つ時だけ出す */
      if (!need.length) { if (hot) together(); clearTimeout(waitT); cmdBox.classList.add('busy'); cmdBox.inert = true; waitT = setTimeout(() => { if (!dead && !playing && !over && !cmd) waiting(); }, 260); return; }
      if (autoAll) { need.forEach(auto); return; }
      const seat = need[0];
      if (hot && handed !== seat) { handover(seat); return; }
      begin(seat);
    }
    /* 1台を渡し合う時：次の人が見る前に、前の人の手を隠す */
    function handover(seat) {
      const p = P.seats[seat];
      wakeBoard(); stage.set(view);                                  // 前の人の目のまま渡すと、前の人の子の体力の数が見えてしまう
      stage.say((p.name || SIDE[p.side].jp) + 'さんの　番です');
      fill(cmdBox, el('div.bt-hand', { style: { '--c': StKit.sideCol(p.side) } }, el('div.big', null, (p.name || SIDE[p.side].jp + 'の人') + ' の番'), el('p.small.dim', null, '端末を渡してください。前の人が選んだ手は見えません'),
        btn('わたしが ' + (p.name || SIDE[p.side].jp) + ' です', () => { handed = seat; stage.pov = p.side; begin(seat); }, { cls: 'big main', snd: 'ui_order' })));
    }
    /* 全員の手がそろった。ここからは同じ画面をいっしょに見るけん、最後の人の盤を伏せる（うすく残すだけでは、隣の人に技の名前が読める） */
    function together() {
      stage.set(view);
      fill(cmdBox, el('div.bt-hand', { style: { '--c': 'var(--gold)' } }, el('div.big', null, '全員の手が決まりました'), el('p.small.dim', null, 'ここからは、' + (S.me.length > 2 ? 'みんなで' : 'ふたりで') + '画面を見てください')));
    }
    /* その席の人の目。1台を渡し合う時の画面（view）はどっちの手も隠してあるけん、盤を開く間だけ本人の見え方を借りる */
    const eye = seat => (hot && S.look ? S.look(seat) : { view, pack: P });
    function begin(seat) {
      const E = eye(seat), L = StEngine.legal(E.view, seat);
      if (!L.slots.length) { waiting(); return; }
      cmd = { seat, L, v: E.view, p: E.pack, k: 0, picks: {}, shout: null, page: L.phase === 'replace' ? 'switch' : 'move' };
      if (hot) stage.set(E.view);
      if (L.phase === 'replace') ui('ui_swap'); else ui('ui_drawer');
      paint();
    }
    const slotNow = () => cmd.L.slots[cmd.k], monNow = () => cmd.v.mons[slotNow().m];
    const taken = () => Object.values(cmd.picks).filter(x => x.a === 'switch').map(x => x.m);

    function pick(c) {
      const s = slotNow();
      cmd.picks[s.slot] = c; stage.pickEnd();
      if (cmd.shout && c.a === 'switch' && s.m === cmd.shout.m) { cmd.shout = null; toast('引っこむ子には号令を出せないので、号令は取り消しました'); }
      if (cmd.k < cmd.L.slots.length - 1) { cmd.k++; cmd.page = cmd.L.phase === 'replace' ? 'switch' : 'move'; paint(); return; }
      submit();
    }
    function submit() {
      const { seat, picks, shout } = cmd, r = S.submit(seat, { slots: picks, shout });
      if (!r.ok) { toast(r.msg || 'その手は出せません', 'bad'); if (cmd) { cmd.k = 0; cmd.picks = {}; paint(); } return; }
      ui('ui_order'); sentN[seat] = shownN; cmd = null;
      if (hot) handed = -1;
      if (!playing) openBoard();
    }
    /* 舞台の「情報の枠」がいまある所。弾幕はその上だけ薄くなる */
    const frames = () => (stage ? stage.actors.filter(a => a.card && a.card.u > 0.01 && a.L) : []).map(a => { const [x, y, w, h] = a.L.box; return { x: x / 384, y: y / 216, w: w / 384, h: h / 216 }; })
      .concat((stage && stage.words || []).map(([x, y, w, h]) => ({ x: x / 384, y: y / 216, w: w / 384, h: h / 216 })));      // 「読み勝ち！」や技の名前も守る
    function auto(seat) {
      const v = eye(seat).view, ms = P.seats[seat].mons.map(i => v.mons[i]).filter(m => m.slot >= 0), iq = ms.length ? ms.reduce((x, m) => x + m.stats.int, 0) / ms.length : 50;
      const o = { level: iq >= 75 ? 2 : iq >= 35 ? 1 : 0, rng: new RNG((shownN * 7919 + seat * 131 + 5) >>> 0) };
      const r = v.phase === 'replace' ? StAI.replace(v, seat, o) : StAI.choose(v, seat, o), q = S.submit(seat, r.cmd);
      if (!q.ok) { toast(q.msg || '動けませんでした', 'bad'); autoAll = false; return; }
      sentN[seat] = shownN; cmd = null; if (hot) handed = -1;
      if (!playing) openBoard();
    }

    function waiting() {
      wakeBoard();
      const L = waitInfo && waitInfo.seats || StEngine.needs(view).filter(i => P.seats[i].cpu == null && sentN[i] !== shownN);
      const names = L.filter(i => !S.me.includes(i)).map(i => P.seats[i].name || SIDE[P.seats[i].side].jp);
      stage.focus([]); stage.say(names.length ? names.join('・') + 'を　待っています' : '結果を　待っています');
      fill(cmdBox, timerRow('待っています'), el('div.bt-wait', null, el('div', null, names.length ? names.join('、') + ' が考えています…' : 'まもなく始まります…'),
        S.me.some(i => sentN[i] === shownN) ? btn('決めなおす', () => { for (const i of S.me) if (sentN[i] === shownN && S.undo(i)) delete sentN[i]; openBoard(); }, { cls: 'ghost' }) : null, stampRow()));
    }
    const stampRow = () => el('div.stamps', null, stampBtns());

    /* 残り時間（通信の時だけ） */
    const clock = el('div.bt-clock', { hidden: true }, el('i')), clockN = el('b.num', { hidden: true });
    let left = null, leftMax = 45;
    function onWait(w) { waitInfo = w; if (w.left != null) { left = w.left; leftMax = Math.max(leftMax, w.left); } else left = null; tickClock(0); if (!playing && !cmd && player && !over) openBoard(); if (tab === 'men') paintTab(); }
    function tickClock(dt) {
      if (left != null) left = Math.max(0, left - dt);
      const on = left != null && !playing && !over;
      clock.hidden = clockN.hidden = !on;
      if (!on) return;
      clock.firstChild.style.width = Math.min(100, left / leftMax * 100) + '%'; clock.classList.toggle('hurry', left <= 10);
      const t = String(Math.ceil(left)); if (clockN.textContent !== t) { clockN.textContent = t; if (left <= 5 && left > 0 && cmd) ui('ui_tab'); }
    }
    const timerRow = (title, more) => el('div.bt-head', null, el('div.grow.cut', null, title), more || null, clockN, clock);

    /* ---------- 命令の盤 ---------- */
    function paint() {
      if (!cmd) return;
      wakeBoard(); stage.pickEnd();
      if (cmd.page === 'switch') return paintSwitch();
      if (cmd.page === 'target') return paintTarget();
      if (cmd.page === 'shout') return paintShout();
      paintMoves();
    }
    function head(title) {
      const back = cmd.k > 0 || cmd.page !== 'move' && !(cmd.page === 'switch' && cmd.L.phase === 'replace');
      return timerRow(el('span.cut', null, back ? el('button.bt-back.tap', { type: 'button', 'aria-label': 'もどる', on: { click: goBack } }, '◀') : null, title), cmd.L.phase === 'replace' ? null : legend());
    }
    /* 三すくみの覚え書き。決まりを思い出すだけの札で、相手の手については何も言わん。押すと理由が出る */
    const legend = () => el('button.bt-legend.tap', { type: 'button', 'aria-label': '三すくみ：近接は遠隔に、遠隔は遠距離に、遠距離は近接に勝つ', on: { click: () => { ui('ui_drawer'); sheet({ title: '三すくみ', body: triangle() }); } } }, CATS.concat('melee').map((c, i) => [i ? el('i', null, '▶') : null, StKit.rangeChip(c)]));
    function goBack() {
      if (!cmd) return false;
      if (cmd.page !== 'move' && !(cmd.page === 'switch' && cmd.L.phase === 'replace')) { cmd.page = 'move'; cmd.want = null; ui('ui_tab'); paint(); return true; }
      if (cmd.k > 0) { cmd.k--; delete cmd.picks[slotNow().slot]; ui('ui_tab'); paint(); return true; }
      return false;
    }
    const faces = new Map();
    /* 同じ顔を何十回も描き直さんように、作った絵は取っておく。1枚の絵は画面の1か所にしか置けんけん、渡すのは必ず写し
       （前は「まだ置いとらんなら本体を渡す」にしとって、結果の表彰で同じ子が2つ選ばれると片方の顔が消えた） */
    function face(m, size) {
      const k = m + ':' + size;
      if (!faces.has(k)) faces.set(k, icon(P.mons[m], size));
      const src = faces.get(k);
      if (src.dataset.wait === '1') return icon(P.mons[m], size);                 // 写真の読み込みがまだ。写しても白紙になる
      const c = mkCv(src.width, src.height); c.className = src.className; c.style.cssText = src.style.cssText; c.getContext('2d').drawImage(src, 0, 0); return c;
    }

    function paintMoves() {
      const s = slotNow(), m = monNow(), many = cmd.L.slots.length > 1;
      stage.focus([m.id]); stage.say(m.name + 'は　どうする？');
      const grid = el('div.bt-moves', null, s.moves.map(mv => moveBtn(m, mv)));
      const sh = cmd.shout, canShout = cmd.L.shout.ok;
      const low = el('div.bt-subs', null,
        sub('間をとる', '守って休む', () => pick({ a: 'hold' }), { key: '5' }),
        sub('交代', s.trapped ? 'とらわれている' : s.switches.length ? '控え' + s.switches.filter(x => !taken().includes(x)).length + '体' : '控えなし', () => { cmd.page = 'switch'; paint(); }, { off: s.trapped || !s.switches.some(x => !taken().includes(x)), key: '6' }),
        sub(sh ? '「' + SH[sh.k].label + '」' : '号令', sh ? cmd.v.mons[sh.m].name + 'へ' : canShout ? 'まだ使える' : '次のQで', () => { cmd.page = 'shout'; paint(); }, { off: !canShout, cls: sh ? 'on' : canShout ? 'glow' : '', key: '7' }),
        sub('おまかせ', '考えて動く', () => { if (cmd) auto(cmd.seat); }, { key: '8' }));      // 同じ瞬間に2回押されると、2回目にはもう命令が終わっとる
      fill(cmdBox, head([many ? [el('span.chip', { style: { '--c': StKit.sideCol(m.side) } }, (cmd.k + 1) + '/' + cmd.L.slots.length), ' '] : null, m.name]), grid, low);
    }
    const sub = (label, note, fn, o) => el('button.btn.small.bt-sub', { type: 'button', cls: (o.cls || ''), disabled: !!o.off, on: { click: () => { ui('ui_tab'); fn(); } } }, el('span', null, label, el('span.sub', null, note)));

    function moveBtn(m, L) {
      const mv = m.moves[L.i], cat = StKit.catOf(mv), def = cmd.p.mons[m.id].moves[L.i], atk = mv.kind !== 'support';
      const b = el('button.mv.tap', { type: 'button', disabled: !L.ok, style: { '--c': StKit.TYPE_COL(mv.type), '--r': RANGE_COL[cat] }, 'aria-label': mv.name + ' ' + RANGE_JP[cat] + (atk ? ' 威力' + Math.round(mv.power) : '') + (L.cd ? ' あと' + L.cd + 'ターン' : '') },
        el('span.mv-1', null, StKit.rangeChip(cat), el('b.cut', null, mv.name)),
        el('span.mv-2', null, el('span.ty', null, mv.type), atk ? el('span', null, '威', el('i.x2', null, '力'), el('b.num', null, String(Math.round(mv.power)))) : null, mv.pri > 0 ? el('span.pr', null, '先', el('i.x1', null, '制')) : mv.pri < 0 ? el('span.po', null, '後', el('i.x1', null, '手')) : null, mv.wait ? el('span.dim', null, '休', el('i.x1', null, 'み'), String(mv.wait)) : null),
        el('span.mv-3', null, el('span.cut', null, StKit.moveNote(def) || RANGE_JP[cat] + 'の技')),
        L.cd > 0 ? el('span.mv-cd', null, 'あと', el('b.num', null, String(L.cd)), 'ターン') : null, el('kbd', null, String(L.i + 1)));
      /* 長押し（PCは右クリック）で詳しく。押し間違いで技が出んように、長押しした時の click は捨てる */
      let t = 0, held = false;
      const off = () => { clearTimeout(t); };
      const more = () => { held = true; ui('ui_drawer'); sheet({ title: mv.name, body: el('div.col', null, StKit.moveInfo(def), triangle(cat)) }); };
      b.addEventListener('pointerdown', () => { held = false; off(); t = setTimeout(more, 460); });
      for (const n of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(n, off);
      b.addEventListener('contextmenu', e => { e.preventDefault(); if (!held) { off(); more(); } });
      b.addEventListener('click', () => { if (held) { held = false; return; } if (!L.ok) return; ui('ui_pick'); b.classList.add('chosen'); choose(L); });
      b.go = () => { if (L.ok) { ui('ui_pick'); b.classList.add('chosen'); choose(L); } };
      return b;
    }
    function choose(L) {
      if (L.mode === 'one' && L.targets.length > 1) { cmd.want = L; cmd.page = 'target'; paint(); return; }
      pick({ a: 'move', i: L.i, to: L.mode === 'one' && L.targets[0] ? { side: L.targets[0].side, slot: L.targets[0].slot } : undefined });
    }

    function paintTarget() {
      const m = monNow(), L = cmd.want, mv = m.moves[L.i], go = id => { const t = L.targets.find(x => x.m === id); if (t) { ui('ui_pick'); pick({ a: 'move', i: L.i, to: { side: t.side, slot: t.slot } }); } };
      stage.say(mv.name + '　だれを　ねらう？'); stage.pick(L.targets.map(t => t.m), go);
      fill(cmdBox, head(mv.name), el('div.bt-moves', null, L.targets.map((t, i) => {
        const d = cmd.v.mons[t.m];
        const b = el('button.mv.tg.tap', { type: 'button', style: { '--c': StKit.sideCol(d.side), '--r': StKit.sideCol(d.side) }, on: { click: () => go(t.m) } }, face(t.m, 40),
          el('span.tg-n', null, el('b.cut', null, d.name), hpBar(d)),
          el('span.mv-3', null, StKit.typeChips(d.types), d.st ? StKit.statusChip(d.st.k) : null, d.side === m.side ? el('span.small.dim', null, '味方') : null), el('kbd', null, String(i + 1)));
        b.go = () => go(t.m);
        return b;
      })));
    }
    const hpBar = d => el('span.hp', null, el('span.meter', null, el('i', { style: { width: Math.max(0, d.hp / d.maxHp * 100) + '%', '--c': StKit.hpColor(d.hp / d.maxHp) } })), d.hid ? null : el('span.num.small', null, d.hp + '/' + d.maxHp));      // 相手はバーだけ。数は出さん

    function paintSwitch() {
      const s = slotNow(), rep = cmd.L.phase === 'replace', gone = taken(), L = P.seats[cmd.seat].mons.map(i => cmd.v.mons[i]);
      stage.focus(s.m >= 0 ? [s.m] : []); stage.say(rep ? '次は　だれを　出す？' : 'だれと　交代する？');
      fill(cmdBox, head(rep ? '次に出す子' : '交代'), el('div.bt-bench', null, L.map(m => {
        const ok = s.switches.includes(m.id) && !gone.includes(m.id);
        const b = el('button.mv.tg.tap', { type: 'button', disabled: !ok, style: { '--c': StKit.TYPE_COL(m.types[0]), '--r': StKit.sideCol(m.side) }, on: { click: () => { ui('ui_swap'); pick({ a: 'switch', m: m.id }); } } }, el('span.tg-f', null, face(m.id, 40), P.rule.cost ? el('i.num', { title: 'コスト' }, '◆' + m.cost) : null),
          el('span.tg-n', null, el('b.cut', null, m.name), hpBar(m)),
          el('span.mv-3', null, ok ? StKit.typeChips(m.types) : el('span.dim', null, m.dead ? 'たおれた' : m.slot >= 0 ? 'いま場にいる' : gone.includes(m.id) ? 'もうえらんだ' : 'いまは出せない'), m.st && !m.dead ? StKit.statusChip(m.st.k) : null));      // 出せん子は、タイプより理由
        b.go = () => { if (ok) { ui('ui_swap'); pick({ a: 'switch', m: m.id }); } };
        return b;
      })), rep ? null : el('p.small.dim', { style: { margin: '6px 4px 0' } }, '交代は技より先に起きます。出てきたターンは、受けるダメージが半分です'));
    }

    function paintShout() {
      const L = cmd.L.shout; let who = cmd.shout ? cmd.shout.m : L.mons.includes(slotNow().m) ? slotNow().m : L.mons[0];
      const draw = () => {
        const ob = StEngine.obedience(cmd.v, who);
        stage.focus([who]);
        fill(cmdBox, head('号令'),
          L.mons.length > 1 ? seg(L.mons.map(i => ({ v: i, label: cmd.v.mons[i].name })), who, v => { who = +v; draw(); }) : null,
          el('div.bt-shouts', null, L.kinds.map((k, i) => { const b = el('button.sh.tap', { type: 'button', cls: cmd.shout && cmd.shout.k === k && cmd.shout.m === who ? 'on' : '', style: { '--c': SH[k].col }, on: { click: () => set(k) } }, el('b', null, SH[k].label), el('span.small', null, SH[k].note)); b.go = () => set(k); return b; })),
          el('div.row.small', null, el('span.dim', null, cmd.v.mons[who].name + 'は'), el('span', { style: { color: ob >= 0.7 ? 'var(--ok)' : ob >= 0.4 ? 'var(--gold)' : 'var(--hot)' } }, StText.heed(ob)[1]),
            cmd.shout ? btn('やめる', () => { cmd.shout = null; cmd.page = 'move'; paint(); }, { cls: 'small ghost' }) : null));
      };
      const set = k => { cmd.shout = { m: who, k }; ui('ui_order'); cmd.page = 'move'; paint(); };
      stage.say('なんと　叫ぶ？　（このクォーターで　1回だけ）'); draw();
    }

    /* 三すくみの図。勝ち負けの理由も一緒に見せる */
    function triangle(cat) {
      return el('div.bt-tri', null, el('div.row', { style: { justifyContent: 'center', gap: '6px' } }, CATS.concat('melee').map((c, i) => [i ? el('span.dim', null, '▶') : null, el('span', { style: { opacity: !cat || cat === 'support' || c === cat || BEATS[cat] === c || BEATS[c] === cat ? 1 : 0.4 } }, StKit.rangeChip(c), ' ', el('span.small', { style: { color: c === cat ? 'var(--gold)' : '' } }, RANGE_JP[c]))])),
        el('div.small.dim', { style: { marginTop: '8px' } }, CATS.map(c => el('div', null, '・', StText.readReason(c)))));
    }

    /* ---------- 応援の盤（観客・CPU観戦） ---------- */
    const cheerBox = el('div.bt-cheer');
    function watch() {
      if (over || cmdBox.dataset.k === 'watch') { paintCheer(); return; }
      cmdBox.dataset.k = 'watch'; wakeBoard('watch');
      fill(cmdBox, cheerBox, el('div.stamps', null, stampBtns())); paintCheer();
    }
    function paintCheer() {
      if (!cheerBox.isConnected && player) return;
      const net = S.kind === 'net', open = net && bets && bets.open, tot = P.sides.reduce((x, s) => x + (cheerN[s.id] || 0), 0);
      fill(cheerBox, el('div.row.small', { style: { justifyContent: 'space-between' } }, el('b.gold', null, open ? 'どっちが勝つ？ 予想して応援しよう' : S.replay ? 'リプレイ' : '観客席から応援しよう'), waitInfo && !playing && waitInfo.seats.length ? el('span.dim.cut', null, waitInfo.seats.map(i => P.seats[i].name).join('・') + ' が考え中') : null, clockN),
        el('div.bt-cheers', { style: { gridTemplateColumns: 'repeat(' + (two ? 2 : 4) + ',1fr)' } }, P.sides.map(s => {
          const n = cheerN[s.id] || 0, b = bets && bets.n ? bets.n[s.id] || 0 : 0;
          return el('div.col', { style: { gap: '4px' } }, btn((two ? s.name || SIDE[s.id].jp : SIDE[s.id].jp) + 'を応援', () => { S.cheer(s.id); }, { cls: 'small ch', sub: n ? '応援 ' + n : ' ' }),
            net && bets ? btn(betMine === s.id || bets.mine === s.id ? '予想した！' : '勝つと予想', () => { betMine = s.id; S.bet(s.id); }, { cls: 'small ghost' + (bets.mine === s.id ? ' on' : ''), disabled: !open, sub: b + '人' }) : null);
        })), tot ? el('div.bt-tug', null, P.sides.map(s => el('i', { style: { flexGrow: String((cheerN[s.id] || 0) + 0.2), background: StKit.sideCol(s.id) } }))) : null);
      [...cheerBox.querySelectorAll('.ch')].forEach((b, i) => { b.style.setProperty('--f', SIDE[i].dark); });
    }

    /* ---------- 横の窓（記録・手の内・CPUの考え・みんな） ---------- */
    const TABS = [{ v: 'log', label: '記録' }, { v: 'hand', label: '手の内' }, { v: 'think', label: 'CPUの考え' }];
    if (S.kind === 'net') TABS.push({ v: 'men', label: 'みんな' });
    if (!P.seats.some(p => p.cpu != null)) TABS.splice(2, 1);
    const tabSeg = seg(TABS, tab, v => { tab = v; paintTab(); }), tabBody = el('div.bt-tabbody');
    put(tabs, tabSeg, tabBody);
    function paintTab(target) {
      const t = target || tabBody;
      if (tab === 'log') { fill(t, logBox); logBox.scrollTop = logBox.scrollHeight; t.scrollTop = t.scrollHeight; }
      else if (tab === 'think') { fill(t, thinkBox); t.scrollTop = 0; }
      else if (tab === 'men') fill(t, men());
      else fill(t, hands());
    }
    /* 手の内。味方は全部、相手は**ここまでに使った技だけ**が残っていく（メモを取る代わり）。考えるのは人 */
    const now = () => (cmd ? cmd.v : view);
    /* 見せ合いの顔ぶれから、もう出てきた子を引いた残り。この中の誰かが控えにおる */
    const maybe = i => { const p = P.seats[i], L = (p.roster || []).slice(); for (const id of p.mons) { const d = P.mons[id], k = d.anon ? -1 : L.findIndex(r => r.name === d.name); if (k >= 0) L.splice(k, 1); } return L; };
    function hands() {
      const v = now();
      const shut = p => { const n = p.mons.filter(i => v.mons[i].anon); return n.length ? el('button.hd.tap', { type: 'button', style: { '--c': StKit.sideCol(p.side) }, on: { click: () => { ui('ui_drawer'); detail(n[0]); } } }, face(n[0], 34),
        el('span.grow', null, el('span.cut', null, 'まだ出ていない子', el('span.dim.small', null, '　あと' + n.length + '体')), el('span.hd-q', null, maybe(p.id).map(d => icon(d, 26))))) : null; };
      return el('div.bt-hands', null, P.sides.map(s => [v.mons.filter(m => m.side === s.id && !m.dead && !m.anon).sort((x, y) => (y.slot >= 0) - (x.slot >= 0)).map(m => {
        const un = m.moves.filter(x => x.hid).length;
        return el('button.hd.tap', { type: 'button', cls: m.slot >= 0 ? 'on' : '', style: { '--c': StKit.sideCol(s.id) }, on: { click: () => { ui('ui_drawer'); detail(m.id); } } },
          face(m.id, 34), el('span.grow', null, el('span.hd-t', null, el('span.cut', null, m.name), hpBar(m)),
            el('span.hd-m', null, m.moves.map((x, i) => (x.hid ? null : el('span.cut', { cls: m.cd[i] ? 'cd' : '' }, StKit.rangeChip(StKit.catOf(x), { off: !!m.cd[i] }), x.name, m.cd[i] ? el('b.num', null, ' ' + m.cd[i]) : null))),
              un ? el('span.dim', null, un === m.moves.length ? '技はまだ分からない' : 'ほかに' + un + 'つ') : null)));
      }), P.seats.filter(p => p.side === s.id).map(shut)]));
    }
    const men = () => el('div.col', { style: { gap: '2px' } }, talk.slice().reverse().map(c => el('div.small', null, el('span', { style: { color: 'var(--cool)' } }, (c.name || '') + ' '), el('span', null, c.text))), talk.length ? null : el('div.small.dim', null, 'まだコメントがありません'));

    /* 記録は、画面で起きた順に1行ずつ書く。まとめて先に書くと、絵が始まる前に「だれが倒れたか」が横の窓で分かってしまう */
    function note(e, v) {
      if (noted.has(e)) return;
      noted.add(e);
      const x = StText.log(e, v), t = e.t;
      if (!x) return;
      logBox.append(el('div', { cls: t === 'turn' ? 'tn' : t === 'faint' || t === 'out' || t === 'end' ? 'hotl' : '' }, x));
      while (logBox.childElementCount > 400) logBox.firstChild.remove();
      const p = logBox.parentElement; if (p) { logBox.scrollTop = logBox.scrollHeight; p.scrollTop = p.scrollHeight; }
    }
    /* 流し終わった後の片付け。絵を飛ばして書けとらん分と、CPUの考え（これも先に見えたら手がばれる） */
    function record(b) {
      for (const e of b.ev) note(e, b.view);
      if (b.think) {
        for (const k in b.think) for (const t of b.think[k]) {
          const m = view.mons[t.m];
          thinkBox.prepend(el('div.th', { style: { '--c': StKit.sideCol(P.seats[k].side) } }, el('div', null, el('b', null, m ? m.name : P.seats[k].name), el('span.small.dim', null, ' ' + (t.note || ''))),
            t.picks.slice(0, 5).map((p, i) => el('div.th-p', { cls: p.win ? 'win' : '' }, el('span.th-n.cut', null, (p.icon ? p.icon + ' ' : '') + p.label), el('span.num', null, pct(p.p)), el('span.th-t.small', null, p.odds ? el('span.gold', null, '勝ち目' + pct(p.odds) + ' ') : null, (p.terms || []).map(q => el('span', { cls: 'k' + q[0] }, q[1] + (q[2] > 0 ? '+' : '') + (Math.round(q[2] * 10) / 10) + ' ')))))));
        }
        while (thinkBox.childElementCount > 40) thinkBox.lastChild.remove();
      }
      if (tab !== 'men') paintTab();
    }

    function detail(id) {
      const v = now(), m = v.mons[id], def = (cmd ? cmd.p : P).mons[id];
      if (m.anon) { sheet({ title: 'まだ出ていない子', body: StKit.monInfo(def, { maybe: maybe(m.seat) }) }); return; }
      sheet({ title: m.name, body: StKit.monInfo(def, { buffs: m.buffs, extra: el('div.col', { style: { gap: '4px' } }, hpBar(m), el('div.row.small', { style: { gap: '6px' } }, m.st ? StKit.statusChip(m.st.k) : null, m.trap ? el('span.chip.line', null, '交代できない') : null,
          m.hid ? Object.keys(m.buffs).map(k => el('span.chip.line', null, StCfg.STAT_JP[k] + (m.buffs[k].d > 0 ? '↑' : '↓'))) : el('span.dim', null, '号令は' + StText.heed(StEngine.obedience(v, id))[1]))),
        move: (mv, i) => el('div.box.line', { style: { padding: '8px 10px', opacity: m.cd[i] ? 0.6 : 1 } }, StKit.moveInfo(mv, { extra: m.cd[i] ? el('span.chip.line', null, 'あと' + m.cd[i]) : null })) }) });
    }

    /* ---------- メニュー ---------- */
    function setSpeed(v) { opt.speed = v; if (stage) stage.speed = v; score.sp.textContent = '×' + v; ui('ui_tab'); StSave.save(); }
    function menu() {
      const h = sheet({ title: 'メニュー', body: el('div.col', null,
        el('div', null, el('div.small.dim', null, '演出の速さ'), seg(SPEEDS.map(v => ({ v, label: '×' + v })), opt.speed, v => setSpeed(+v))),
        toggle('弾幕を出す', opt.dm, v => { opt.dm = v; applyDm(); StSave.save(); }), toggle('にぎやかしの観客', opt.npc, v => { opt.npc = v; applyDm(); StSave.save(); }),
        toggle('画面のゆれと光', opt.shake, v => { opt.shake = v; if (stage) stage.shake = v; StSave.save(); }),
        slider('音量', { min: 0, max: 1, step: 0.05, val: opt.vol, fmt: pct }, v => { opt.vol = v; SND.setMaster(v); StSave.save(); }),
        toggle('BGM', opt.bgm, v => { opt.bgm = v; try { StSound.apply(opt); } catch (e) { /* 音が無い環境 */ } if (v && tune) play(tune); StSave.save(); }),
        player && !S.replay ? toggle('ずっとおまかせ', autoAll, v => { autoAll = v; if (v && !playing) { h.close(); openBoard(); } }, '四皇モンが自分で考えて戦います') : null,
        root.dataset.tabs === '0' ? el('div', null, el('div.small.dim', null, '試合のようす'), el('div.row', null, TABS.map(t => btn(t.label, () => { h.close(); tab = t.v; const b = el('div.bt-tabbody'); sheet({ title: t.label, body: b, onClose: () => paintTab() }); paintTab(b); }, { cls: 'small' })))) : null,
        triangle(),
        el('div.row', null, player && !over && !S.replay ? arm('降参する', '本当に降参する？', () => { h.close(); for (const i of S.me.slice(0, 1)) S.giveUp(i); }, { cls: 'hot grow' }) : null,
          S.kind === 'net' ? arm('部屋を出る', '試合の途中でも出る？', () => { h.close(); leave(true); }, { cls: 'ghost grow' }) : over || !player ? btn('終わる', () => { h.close(); leave(); }, { cls: 'ghost grow' }) : arm('やめて戻る', '記録には残りません。戻る？', () => { h.close(); leave(); }, { cls: 'ghost grow' }))) });
    }
    function leave(out) { if (a.onLeave) a.onLeave(out); else StApp.back(); }
    function closed(e) { toast(e && e.msg || 'サーバーとの線が切れました。つなぎ直しています…', 'bad'); }

    /* ---------- 結果 ---------- */
    function finish() { over = { win: view.winner, why: view.why }; if (!playing && !queue.length) result(); }
    function result() {
      if (cmdBox.dataset.k === 'result') return;
      const w = view.winner, mine = mySides.length === 1 ? (w < 0 ? null : w === mySides[0]) : null, one = mySides.length === 1;
      cmdBox.dataset.k = 'result'; root.dataset.res = '1'; wakeBoard('result'); cmd = null; stage.pickEnd(); stage.focus([]);
      left = null; tickClock(0);
      const say2 = info.talk && one ? (mine === true ? info.talk.lose : mine === false ? info.talk.win : '') : '';
      if (say2) { say(say2); talkT = 8; }
      if (one && !S.replay) {
        const R = StSave.d.record, my = view.mons.filter(m => m.side === mySides[0]);
        R.games++; if (mine === true) R.win++; else if (mine === false) R.lose++; else R.draw++;
        R.run = mine === true ? Math.max(0, R.run) + 1 : mine === false ? Math.min(0, R.run) - 1 : R.run;
        R.kos += my.reduce((x, m) => x + m.tally.ko, 0); R.reads += my.reduce((x, m) => x + m.tally.read, 0); StSave.save();
      }
      const val = m => m.tally.dealt + m.tally.ko * 40 + m.tally.read * 12 + m.tally.clash * 12 + m.tally.dodge * 12, L = view.mons.slice().sort((x, y) => val(y) - val(x)), mvp = L.find(m => w < 0 || m.side === w) || L[0];
      const top1 = (k, label, unit) => { const m = view.mons.slice().sort((x, y) => y.tally[k] - x.tally[k])[0]; return m && m.tally[k] > 0 ? el('div.aw', null, face(m.id, 30), el('span.grow', null, el('span.small.dim', null, label), el('span.cut', null, m.name)), el('b.num.gold', null, m.tally[k] + unit)) : null; };
      const title = w < 0 ? '引き分け' : one ? (mine ? '勝利！' : '敗北…') : (view.sides[w].name || SIDE[w].jp) + 'の勝ち！', four = view.sides.length > 2;
      /* 尽きたのは、負けたほうの所持コスト。四つ巴は最後に消えた人の話になるけん、自分の順位だけ言う */
      const why = [four && mine === false ? view.sides[mySides[0]].rank + '位' : '', { cost: four ? '' : (mine === false ? '' : '相手の') + '所持コストが尽きた', giveup: '降参', judge: '時間いっぱい・判定' }[view.why]].filter(Boolean).join(' ・ ');
      const res = { win: w, why: view.why, mine, view, ranks: view.sides.slice().sort((x, y) => x.rank - y.rank).map(s => s.id) };
      let next = a.next;
      if (a.onOver) { const r = a.onOver(res); if (r && r.next) next = r.next; }
      fill(cmdBox, el('div.rs-t', { cls: w < 0 ? '' : mine === false ? 'lose' : 'win', style: { '--c': w >= 0 ? StKit.sideCol(w) : 'var(--dim)' } }, el('b', null, title), el('span.small.dim', null, [view.turn + 'ターン', why].filter(Boolean).join(' ・ '))),
        el('div.rs-m', null, face(mvp.id, 72), el('div.grow', null, el('div.small.gold', null, 'MVP'), el('div.big.cut', null, mvp.name), el('div.small.dim', null, '与えた ' + mvp.tally.dealt + ' ・ たおした ' + mvp.tally.ko + ' ・ 読み勝ち ' + mvp.tally.read))),
        el('div.rs-a', null, top1('dealt', 'いちばん与えた', ''), top1('taken', 'いちばん耐えた', ''), top1('read', '読み勝ち王', '回'), top1('dodge', 'かわし王', '回')),
        best ? el('div.small.center', null, el('span.dim', null, '最大の一撃　'), view.mons[best.by] ? view.mons[best.by].name : '', 'の ', best.name, ' → ', view.mons[best.m].name, ' の体力を ', el('b.num.gold', null, pct(best.p)), ' けずった') : null,
        au && opt.npc && S.kind !== 'net' ? el('div.small.center', null, el('span.dim', null, '来場　'), el('b.num.gold', null, au.people.toLocaleString('ja-JP')), ' 人', el('span.dim', null, '　コメント　'), el('b.num.gold', null, au.count.toLocaleString('ja-JP')), ' 件') : null,
        el('div.rs-b', null, next ? btn(next.label, next.fn, { cls: 'main big wide', snd: 'ui_order' }) : null, a.again ? btn('もう一度', a.again, { cls: next ? '' : 'main big' }) : null,
          replay && !S.replay ? btn('リプレイ', () => StApp.go('battle', { session: StLocal.replay(replay, { ...info, talk: null }) })) : null,
          one && !S.replay && S.kind === 'local' ? btn('編成をなおす', () => StApp.go('teams', { n: F.mons })) : null, btn(S.kind === 'net' ? '部屋へもどる' : 'もどる', () => leave(), { cls: 'ghost' })));
      if (dm && au) dm.showNpc = opt.npc;
    }

    /* ---------- 大きさ ---------- */
    function fit() {
      const W = box.clientWidth, H = box.clientHeight;
      if (!W || !H) return;
      const BOARD = 292, CHAT = 54;                                   // 命令の盤が要る高さ・コメントの1行
      let lay, sw, tb = 1, ch = 1, bw;
      if (W >= 900 && H >= 540) { lay = 'wide'; const side = Math.min(500, Math.max(372, W * 0.31)); sw = Math.min(W - side - 26, (H - 52 - 62) * 4 / 3); bw = W - sw - 38; }
      else if (W > H * 1.1) { lay = 'flat'; sw = Math.min(W - Math.max(310, W * 0.42), (H - 40) * 4 / 3); tb = 0; ch = player ? 0 : 1; bw = W - sw; }
      else {
        lay = 'tall'; ch = !player || H - 48 - BOARD - CHAT >= 210 ? 1 : 0;
        const need = BOARD + (ch ? CHAT : 0);
        sw = Math.min(W, Math.max(240, (H - 48 - need) * 4 / 3)); tb = H - 48 - sw * 0.75 - need >= 110 ? 1 : 0; bw = W;
      }
      sw = Math.floor(sw); const d = root.dataset; d.lay = lay; d.tabs = String(tb); d.chat = String(ch); d.tight = String(bw < 372 ? 2 : bw < 470 ? 1 : 0);
      root.style.setProperty('--sw', sw + 'px');
      if (stage) stage.resize(sw); if (dm) dm.resize();
    }

    /* ---------- 指・キー ---------- */
    let press = 0;
    cv.addEventListener('pointerdown', () => { if (playing && stage) { press = 1; stage.hurry(true); } });
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
    function up() { if (press && stage) { press = 0; stage.hurry(false); } }
    cv.addEventListener('click', e => { if (playing || !stage || over || cmd && cmd.page === 'target') return; const m = stage.hit(e.clientX, e.clientY); if (m >= 0) { ui('ui_drawer'); detail(m); } });

    buildChat(); closeBoard(); paintTab(); syncTop(view);
    if (!player) { badge.textContent = S.replay ? 'リプレイ' : S.kind === 'net' ? '観戦中' : 'CPU観戦'; badge.hidden = false; }
    start();

    return {
      get stage() { return stage; }, get dm() { return dm; }, get state() { return { playing, cmd, over, shownN, view, queue: queue.length, tab, ready }; }, session: S,
      tick(dt) {
        if (stage) { stage.update(dt); stage.draw(); }
        if (dm) { if (au && ready) npc(au.tick(dt, playing ? null : view)); dm.soft = frames(); dm.update(dt); dm.draw(); }
        if (talkT > 0 && (talkT -= dt) <= 0) bubble.hidden = true;
        paintLive(dt);
        tickClock(dt);
        /* 万が一、舞台が終わりを返さんかったら、絵を飛ばしてでも試合を進める */
        if (playing && (playT += dt) > 75) { console.error('[舞台] 終わりが来んけん飛ばした'); playT = 0; stage.skip(); }
      },
      onResize: fit,
      onBack() { if (goBack()) return true; if (over || S.replay || !player && S.kind === 'local') { leave(); return true; } menu(); return true; },
      onKey(e) {
        if (e.key === 'Enter') { e.preventDefault(); if (root.dataset.chat === '1') chat.inp.focus(); else chatSheet(); return; }
        if (e.key === ' ' && playing) { e.preventDefault(); stage.skip(); return; }
        if (!cmd || playing) return;
        if (e.key === 'Backspace' || e.key === 'ArrowLeft') { goBack(); return; }
        const n = +e.key;
        if (!(n >= 1 && n <= 9)) return;
        const items = [...cmdBox.querySelectorAll('.mv,.sh')];
        if (n <= 4 || cmd.page !== 'move') { if (items[n - 1] && items[n - 1].go) items[n - 1].go(); return; }
        const s = cmdBox.querySelectorAll('.bt-sub')[n - 5]; if (s && !s.disabled) s.click();
      },
      unmount() {
        dead = true; clearTimeout(waitT); for (const f of offs) f(); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        try { StSound.bgm.stop(); } catch (e) { /* 鳴っとらんなら何もせん */ }
        if (stage) stage.close(); if (dm) dm.clear();
        if (S.kind === 'local') S.close();                             // 通信は部屋の画面が持っとる線やけん、ここでは切らん
      }
    };
  }

  StKit.css('battle', `
    .bt{position:absolute;inset:0;display:grid;gap:0;background:#060913;overflow:hidden;padding-top:var(--safe-t);}
    .bt[data-lay=tall]{grid-template:"top" auto "stage" auto "cmd" auto "tabs" minmax(0,1fr) "chat" auto / 100%;}
    .bt[data-lay=tall][data-tabs="0"]{grid-template:"top" auto "stage" auto "cmd" minmax(0,1fr) "chat" auto / 100%;}
    .bt[data-lay=wide]{grid-template:"top top" auto "stage cmd" auto "stage tabs" minmax(0,1fr) "chat tabs" auto / var(--sw) minmax(0,1fr);column-gap:14px;padding-left:12px;padding-right:12px;padding-bottom:8px;}
    .bt[data-lay=flat]{grid-template:"top top" auto "stage cmd" minmax(0,1fr) "stage chat" auto / var(--sw) minmax(0,1fr);}
    .bt[data-lay=tall][data-res="1"]{grid-template:"top" auto "stage" auto "cmd" minmax(0,1fr) "chat" auto / 100%;}.bt[data-lay=tall][data-res="1"] .bt-tabs{display:none;}
    .bt[data-tabs="0"] .bt-tabs,.bt[data-chat="0"] .bt-chat,.bt[data-chat="1"] .bt-mini{display:none;}
    .bt-mini{position:absolute;left:5px;top:calc(75% - 41px);z-index:3;min-width:52px;height:36px;border:0;background:rgba(10,17,38,.78);color:var(--text);font-size:14px;cursor:pointer;box-shadow:inset 0 0 0 2px rgba(255,255,255,.3);}
    .bt-top{grid-area:top;display:grid;grid-template-columns:44px minmax(0,1fr) 74px minmax(0,1fr) 48px;align-items:center;gap:6px;height:48px;padding:0 4px;background:#0a1126;box-shadow:inset 0 -3px 0 #02040c;}
    .bt-top.four{grid-template-columns:40px repeat(2,minmax(0,1fr)) 58px repeat(2,minmax(0,1fr)) 40px;gap:4px;}
    .bt[data-lay=flat] .bt-top{height:40px;grid-template-columns:44px minmax(0,1fr) 128px minmax(0,1fr) 48px;}
    .bt[data-lay=flat] .bt-top.four{grid-template-columns:40px repeat(2,minmax(0,1fr)) 100px repeat(2,minmax(0,1fr)) 40px;}
    .bt[data-lay=flat] .sb{display:flex;align-items:center;gap:8px;}.bt[data-lay=flat] .sb-n{flex:0 1 auto;}.bt[data-lay=flat] .sb-o{flex:1 1 30px;}.bt[data-lay=flat] .sb-mid{display:flex;align-items:baseline;justify-content:center;gap:8px;white-space:nowrap;}
    .bt[data-lay=flat] .bt-top.four .sb-n{display:none;}
    .bt-menu{height:40px;min-width:40px;border:0;background:#1c284f;color:var(--text);font-size:18px;cursor:pointer;box-shadow:inset 0 2px 0 rgba(255,255,255,.14),inset 0 -3px 0 rgba(0,0,0,.35);}
    .bt-menu.num{font-size:14px;}
    .sb{position:relative;min-width:0;padding:1px 6px 2px;border:0;border-left:4px solid var(--c);line-height:1.25;background:none;color:inherit;font:inherit;text-align:left;}button.sb{cursor:pointer;}
    .sb.out{opacity:.4;filter:grayscale(1);}
    .sb-n{display:flex;gap:5px;font-size:13px;min-width:0;}.sb-s{color:var(--c);flex:none;}
    .sb-d{display:flex;gap:3px;height:9px;align-items:center;margin:1px 0 2px;}
    .dot{width:8px;height:8px;background:#3d4c7c;box-shadow:inset 0 0 0 1px #02040c;}.dot.on{background:var(--c);box-shadow:0 0 0 1px #fff;}.dot.dead{background:#0a1024;box-shadow:inset 0 0 0 1px #46527c;position:relative;}
    .dot.dead::after{content:"";position:absolute;left:1px;right:1px;top:3px;height:2px;background:#7e8bb5;transform:rotate(45deg);}
    .sb-o{display:flex;align-items:center;gap:6px;font-size:12px;}.sb-o .meter{flex:1;height:7px;}.sb-o .meter i{transition:width .5s;}.sb-o b{font-weight:400;min-width:24px;text-align:right;}.sb-o b.over{color:var(--gold);}
    .sb-o .meter u,.sb-key{background:repeating-linear-gradient(120deg,rgba(4,8,22,.72) 0 2px,rgba(4,8,22,.28) 2px 5px);}.sb-o .meter u{position:absolute;top:0;bottom:0;transition:left .5s,width .5s;}
    .sb-key{display:inline-block;width:30px;height:9px;margin:0 4px;background-color:var(--p1,#ff5a5a);}
    .sb.danger .sb-o .meter{box-shadow:0 0 0 2px var(--hot);}
    .sb.danger .sb-o b{color:var(--hot);animation:armed .6s steps(2) infinite;}
    .sb-pop{position:absolute;right:4px;top:100%;z-index:5;padding:0 6px;font-size:15px;background:#0a1126;animation:pop 1.3s forwards;}.sb-pop.up{color:var(--ok);}.sb-pop.down{color:var(--hot);}
    @keyframes pop{0%{transform:translateY(-6px);opacity:0;}15%{transform:none;opacity:1;}75%{opacity:1;}100%{opacity:0;transform:translateY(8px);}}
    .sb-mid{text-align:center;line-height:1.25;}.sb-mid b{font-weight:400;font-size:18px;color:var(--gold);}
    .four .sb{padding:1px 3px 2px;border-left-width:3px;}.four .sb-n{font-size:12px;gap:3px;}.four .sb-n .sb-s{display:none;}
    .bt-stage{grid-area:stage;position:relative;width:var(--sw);margin:0 auto;aspect-ratio:4/3;background:#000;align-self:start;overflow:hidden;}.bt[data-lay=wide] .bt-stage{align-self:center;}
    .bt-cv{width:100%;height:100%;touch-action:manipulation;}
    .bt-dm{position:absolute;left:0;top:0;width:100%;height:75%;}
    .bt-talk{position:absolute;left:3%;top:19%;max-width:min(58%,420px);z-index:4;display:flex;flex-direction:column;padding:7px 12px 8px;background:rgba(8,12,30,.92);font-size:15px;line-height:1.4;box-shadow:0 0 0 3px var(--gold),0 0 0 6px #02040c;animation:sheet .16s;}
    .bt-badge{position:absolute;right:6px;top:6px;padding:2px 9px;font-size:12px;background:rgba(200,40,30,.9);color:#fff;}
    .bt-cw{grid-area:cmd;position:relative;min-width:0;min-height:0;display:flex;flex-direction:column;}
    .bt-cmd{flex:1 1 auto;min-width:0;min-height:0;padding:6px 7px 4px;display:flex;flex-direction:column;gap:6px;overflow-y:auto;}
    .bt-cmd.busy{opacity:.34;filter:saturate(.5);}
    .bt-skip{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:3;min-width:132px;--f:#1c284f;}
    .bt[data-lay=tall][data-tabs="1"] .bt-cw{min-height:292px;}.bt[data-lay=wide] .bt-cw{min-height:300px;}
    .bt-head{position:relative;display:flex;align-items:center;gap:8px;min-height:38px;padding:0 4px 5px;font-size:16px;}
    .bt-head>b.num{font-size:19px;font-weight:400;color:var(--gold);min-width:26px;text-align:right;}
    .bt-clock{position:absolute;left:0;right:0;bottom:0;height:4px;background:#0a1024;}.bt-clock i{position:absolute;left:0;top:0;bottom:0;background:var(--gold);}.bt-clock.hurry i{background:var(--hot);animation:armed .5s steps(2) infinite;}
    .bt-back{border:0;background:#1c284f;color:var(--text);min-width:44px;height:34px;margin-right:8px;cursor:pointer;}
    .bt-legend{display:flex;align-items:center;gap:2px;flex:none;min-height:34px;padding:0 6px;border:0;background:#0a1024;cursor:pointer;color:var(--dim);}.bt-legend i{font-style:normal;font-size:9px;}.bt-legend .chip.rng{width:19px;min-width:19px;height:19px;font-size:12px;opacity:.85;}
    .bt-moves{display:grid;grid-template-columns:1fr 1fr;gap:9px;padding:3px;}
    .mv{position:relative;display:flex;flex-direction:column;justify-content:space-between;gap:3px;min-width:0;min-height:80px;padding:8px 9px 8px 14px;border:0;text-align:left;cursor:pointer;color:var(--text);background:#121a36;background:linear-gradient(90deg,color-mix(in srgb,var(--c) 34%,#121a36),#121a36 88%);
      box-shadow:0 -3px 0 0 #02040c,0 3px 0 0 #02040c,-3px 0 0 0 #02040c,3px 0 0 0 #02040c,inset 6px 0 0 0 var(--c),inset 0 2px 0 rgba(255,255,255,.14),inset 0 -4px 0 rgba(0,0,0,.3);}
    .mv.chosen{outline:3px solid var(--gold);outline-offset:1px;}.mv:hover:not(:disabled){filter:brightness(1.18);}.mv:active:not(:disabled){transform:translateY(2px);}
    .mv:disabled{cursor:default;color:#8794bd;filter:saturate(.35) brightness(.72);}
    .mv-1{display:flex;align-items:center;gap:7px;min-width:0;}.mv-1 b{font-weight:400;font-size:17px;line-height:1.2;}
    .mv i{font-style:normal;}.bt[data-tight="1"] .x1,.bt[data-tight="2"] .x1,.bt[data-tight="2"] .x2{display:none;}
    .mv-2{display:flex;align-items:center;gap:4px 8px;font-size:12px;line-height:1.3;white-space:nowrap;overflow:hidden;}.bt[data-tight="1"] .mv-2,.bt[data-tight="2"] .mv-2{gap:6px;}.mv-2 b{font-weight:400;font-size:15px;margin-left:2px;}.ty{padding:0 5px;background:var(--c);color:#fff;text-shadow:0 1px 0 rgba(0,0,0,.6);}
    .pr{color:#7fe0ff;}.po{color:#ffb27f;}
    .mv-3{display:flex;align-items:center;gap:5px;font-size:13px;line-height:1.25;min-width:0;}
    .mv-3 .cut{color:#b9c4e8;}.mv-3 .chip{font-size:11px;}.est{margin-left:auto;font-size:13px;white-space:nowrap;}
    .mv-cd{position:absolute;right:8px;top:8px;padding:1px 7px;background:#02040c;color:var(--gold);font-size:13px;}.mv-cd b{font-size:17px;font-weight:400;margin:0 2px;}
    .mv kbd{display:none;position:absolute;right:5px;top:4px;font:inherit;font-size:11px;line-height:1;color:#7f8dbb;}
    .bt-subs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3px;}.bt-sub{min-height:48px;padding:3px 2px 5px;font-size:14px;line-height:1.2;min-width:0;}.bt-sub>span{min-width:0;max-width:100%;}.bt-sub .sub{font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
    .bt[data-tight="2"] .bt-sub{font-size:13px;letter-spacing:-.4px;white-space:nowrap;}.bt[data-tight="2"] .bt-sub .sub{font-size:10px;letter-spacing:-.8px;overflow:visible;text-overflow:clip;}
    .bt[data-tight="2"] .mv-2 .ty{font-size:10px;padding:0 3px;letter-spacing:-.5px;}.bt[data-tight="2"] .mv-2{gap:4px;letter-spacing:-.4px;}.bt[data-tight="2"] .mv-1 b{font-size:14px;letter-spacing:-.8px;}
    .bt-sub.glow{--f:#7a3d0a;--b:#2a1200;}.bt-sub.on{--f:#c8641a;}
    .tg{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;align-content:center;gap:5px 9px;}.tg b{font-weight:400;font-size:16px;}.tg-n{display:flex;flex-direction:column;gap:3px;min-width:0;}.tg .mv-3{grid-column:1/3;flex-wrap:wrap;gap:3px 5px;}
    .tg-f{position:relative;display:block;}.tg-f i{position:absolute;left:-4px;bottom:-5px;padding:0 3px;background:#02040c;color:var(--gold);font-size:11px;line-height:1.35;font-style:normal;}.bt[data-tight="2"] .tg b{font-size:14px;letter-spacing:-.8px;}
    .bt[data-tight="2"] .hp .num{font-size:11px;}
    .hp{display:flex;align-items:center;gap:7px;}.hp .meter{flex:1;height:8px;}.hp .num{font-size:12px;}
    .bt-bench{display:grid;grid-template-columns:1fr 1fr;gap:9px;padding:3px;}.bt-bench .chip.rng{width:20px;min-width:20px;height:20px;font-size:12px;}
    .bt-shouts{display:grid;gap:9px;padding:3px;}.sh{display:flex;align-items:center;gap:12px;min-height:54px;padding:6px 14px;border:0;color:var(--text);text-align:left;cursor:pointer;background:linear-gradient(100deg,var(--c) 0 104px,#121a36 105px);box-shadow:0 -3px 0 0 #02040c,0 3px 0 0 #02040c,-3px 0 0 0 #02040c,3px 0 0 0 #02040c,inset 0 -4px 0 rgba(0,0,0,.3);}
    .sh b{flex:none;width:92px;font-weight:400;font-size:18px;color:#1c0f00;}.sh.on{outline:3px solid var(--gold);}
    .bt-hand{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;background:var(--panel);box-shadow:inset 0 0 0 3px var(--c);padding:18px;}
    .bt-wait{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;}
    .bt-tri{padding:10px;background:#0a1024;}
    .bt-tabs{grid-area:tabs;min-height:0;display:flex;flex-direction:column;padding:4px 7px 0;}
    .bt-tabbody{flex:1 1 auto;min-height:0;overflow-y:auto;padding:6px 8px;background:#0a1024;font-size:13px;line-height:1.6;}
    .bt-tabs .seg button{min-height:34px;font-size:13px;padding:2px 4px 4px;}
    .bt-log .tn{color:var(--gold);margin-top:4px;}.bt-log .hotl{color:#ffb4a8;}
    .th{border-left:4px solid var(--c);padding:2px 0 4px 8px;margin-bottom:6px;}.th b{font-weight:400;}
    .th-p{display:grid;grid-template-columns:minmax(0,1fr) 40px;gap:0 8px;color:var(--dim);}.th-p.win{color:var(--text);}.th-p.win .th-n::before{content:"▶";color:var(--gold);}.th-t{grid-column:1/3;font-size:11px;line-height:1.4;opacity:.8;}
    .kR{text-decoration:underline dotted;}.kP{font-style:italic;}
    .bt-hands{display:grid;gap:5px;}.hd{display:flex;align-items:flex-start;gap:8px;width:100%;padding:4px 6px;border:0;border-left:4px solid var(--c);background:transparent;color:var(--text);text-align:left;cursor:pointer;opacity:.72;}.hd.on{background:#16204a;opacity:1;}
    .hd-q{display:flex;flex-wrap:wrap;gap:3px;margin-top:2px;opacity:.75;}
    .hd-t{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);align-items:center;gap:10px;}
    .hd-m{display:grid;grid-template-columns:1fr 1fr;gap:2px 8px;font-size:12px;}.hd-m .chip.rng{width:18px;min-width:18px;height:18px;font-size:11px;margin-right:4px;}.hd-m .cd{color:#7180ac;}.hd-m b{font-weight:400;color:var(--gold);}
    .bt-chat{grid-area:chat;display:flex;align-items:center;gap:4px;padding:5px 5px calc(5px + var(--safe-b));background:#0a1126;box-shadow:inset 0 3px 0 #02040c;}
    .bt-live{display:flex;gap:14px;font-size:12px;line-height:14px;color:#8a99c4;white-space:nowrap;}.bt-live[hidden]{display:none;}.bt-live b{margin-left:5px;font-weight:400;color:#dfe6ff;}
    .bt[data-lay=tall] .bt-chat{flex-wrap:wrap;}.bt[data-lay=tall] .bt-live{flex:1 0 100%;padding:0 4px 1px;}.bt[data-lay=wide] .bt-live{flex-direction:column;gap:3px;padding:0 6px 0 4px;}
    .bt[data-lay=flat] .bt-live,.bt[data-lay=tall][data-tabs="0"] .bt-live{display:none;}
    .bt-chat .btn{min-height:42px;}.pal{display:block;width:20px;height:20px;box-shadow:0 0 0 2px #02040c;}
    .picks{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));gap:8px;}.pick{height:44px;border:0;cursor:pointer;box-shadow:inset 0 0 0 2px #02040c;}.pick.on{outline:3px solid var(--gold);outline-offset:2px;}
    .stamps{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;}.stamp{min-height:44px;padding:4px 2px;border:0;background:#131c3a;font-size:14px;cursor:pointer;box-shadow:inset 0 2px 0 rgba(255,255,255,.12),inset 0 -3px 0 rgba(0,0,0,.35);}.stamp:active{transform:translateY(2px);filter:brightness(1.5);}
    .bt-cmd.watch{justify-content:flex-start;gap:10px;}
    .bt-cheers{display:grid;gap:6px;margin-top:4px;}.bt-tug{display:flex;height:10px;gap:2px;margin-top:8px;}.bt-tug i{transition:flex-grow .3s;}
    .rs-t{display:flex;align-items:baseline;justify-content:center;gap:14px;padding:6px 0 4px;box-shadow:inset 0 -3px 0 var(--c);}.rs-t b{font-weight:400;font-size:32px;line-height:1.2;color:var(--gold);}.rs-t.lose b{color:#9fb0e0;}
    .rs-m{display:flex;align-items:center;gap:14px;padding:6px 10px;background:linear-gradient(90deg,rgba(255,200,58,.18),transparent);}
    .rs-a{display:grid;grid-template-columns:1fr 1fr;gap:6px;}.aw{display:flex;align-items:center;gap:8px;min-width:0;padding:4px 8px;background:#0a1024;}.aw .grow{display:flex;flex-direction:column;line-height:1.25;}.aw b{font-weight:400;}
    .bt[data-tight="2"] .aw .mon{display:none;}.bt[data-lay=flat] .rs-t{order:-2;}.bt[data-lay=flat] .rs-b{order:-1;}
    .rs-b{display:flex;flex-wrap:wrap;gap:4px;}.rs-b .btn{flex:1 1 40%;}.rs-b .btn.wide{flex:1 1 100%;}
    .bt[data-lay=flat] .mv{min-height:58px;padding:5px 8px 6px 13px;}.bt[data-lay=flat] .mv-1 b{font-size:15px;}.bt[data-lay=flat] .bt-head{min-height:32px;}.bt[data-lay=flat] .bt-sub{min-height:44px;}.bt[data-lay=flat] .bt-cmd{padding:4px 6px;}
    .bt[data-lay=wide] .bt-cmd{min-height:300px;max-height:64vh;padding-top:12px;}.bt[data-lay=wide] .bt-stage{margin-top:8px;}
    @media (hover:hover) and (pointer:fine){.mv kbd{display:block;}.tg kbd{bottom:auto;top:6px;}}
    @media (max-width:374px){.mv-1 b{font-size:15px;}.mv-2{gap:3px 6px;}}
  `);

  return { screens: { battle: mount } };
})();

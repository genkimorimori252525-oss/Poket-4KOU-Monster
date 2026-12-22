/* ============================================================
   四皇スタジアム：みんなで遊ぶ画面（入口・部屋・テレビ用）

   screens.multi … 入口。名前を決めて「部屋を作る」か「合言葉で入る」。
                   HTML をじかに開いとる時は、サーバーの起こし方を絵つきで見せる
   screens.room  … 部屋（待合室）。?tv=1 で開いたら、同じ部屋を大きい画面用に見せる

   決まりごと
     - 線（StNet）は1本だけ。編成をなおしに行っても、対戦画面に居っても切らん。
       切るのは、部屋に入っとらんまま題名へもどった時だけ
     - 試合・見せ合いが始まった知らせは、どの画面に居っても受ける（net() で1回だけ登録する）
     - 「戻る」で部屋を出る時は必ず聞く。指がすべって、試合ごと消えたら悲しい
     - 部屋の形はサーバーが決める。ここは届いた部屋をそのまま描くだけで、先まわりして絵を変えん
   ============================================================ */
const StUIRoom = (() => {
  const { FORMATS, SIDE, CPU_JP, clamp } = StCfg;
  const { el, put, fill, btn, arm, seg, toggle, sheet, toast, icon, ui, css } = StKit;
  const CODE = 4;                                        // 合言葉の長さ
  const NEXT = 12;                                       // 勝ち残りで、結果を見せてから次へ進むまで（秒）
  const LINGER = 7;                                      // みんなが部屋へもどった後、まだ結果を映しとく長さ（テレビ・勝ち残り）
  const COUNT = 4;                                       // 全員の準備ができてから、ひとりでに始まるまで（勝ち残りの2試合めから）
  const TALK = 40;
  const SHOW = { label: '見せ合いをする', on: '試合の前に顔ぶれを見せ合って、だれを出すかえらぶ', off: 'すぐ始まる。チームの先頭から順に出る' };
  const MODE = {
    free: { label: '毎回えらぶ', note: '1試合ごとに、出たい人が席にすわります' },
    king: { label: '勝ち残り', note: '勝った人は席にのこり、負けた人は順番待ちの先頭と交代します' }
  };
  const TIMERS = [20, 30, 45, 60, 90, 120];

  /* ---------- 0. 状態（画面が替わっても残るもの） ---------- */
  let line = null, beat = 0;                             // つないどる線と、その見張り
  let live = null;                                       // 対戦画面に出しとる試合 {s, seen:結果の表が出た時刻|0}
  let goAt = 0;                                          // 勝ち残りで、ひとりでに始まる時刻（0＝まだ）
  let passing = false;                                   // 部屋の画面を通りぬけるだけ（作らん）
  let moving = false;                                    // 入口⇔部屋の行き来。この間は線を切らん
  let left = false, lost = '';                           // 自分から出た／追い出された時の言葉
  let sent = '';                                         // 部屋へ渡したチームの印。同じ物を何度も送らん
  let before = null, turnedAt = 0;                       // ひとつ前の部屋の姿／部屋の状態が変わった時刻
  let asked = false;                                     // 名前を聞いたか（1回だけ）
  let rules = null;                                      // 前に作った部屋の決まり。次の部屋もそこから始める
  let errHook = null;                                    // 断られた時、いまの画面が自分で見せるなら true を返す
  let house = null;                                      // 会場。焼くのに0.1秒かかるけん、画面を行き来しても使い回す
  let inviteOf = { code: '', url: '', tv: '' };
  let saidAt = 0, stampK = 0;
  const talk = [], look = { color: '#ffffff', size: 'm', pos: 'flow' }, used = new WeakSet();

  const now = () => performance.now();
  const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches;
  const song = n => { try { StSound.bgm.play(n); } catch (e) { /* 曲が無くても遊べる */ } };
  const jingle = n => { try { StSound.ev(n); } catch (e) { /* 同上 */ } };
  /* 中身が変わった時だけ作り直す。だれかが来るたびに全部作り直すと、押しよる途中のボタンが消えて、押したのに効かん */
  const redraw = (box, key, make) => { key = JSON.stringify(key); if (box._key === key) return false; box._key = key; fill(box, make()); return true; };
  const sceneName = id => (StScenery.KINDS.find(k => k.id === id) || StScenery.KINDS[0]).label;

  /* ============================================================
     1. 線と、画面の行き来
     ============================================================ */
  function net() {
    const c = StNet.open();
    if (line === c) return c;
    line = c; sent = ''; before = null; talk.length = 0; live = null;
    c.hello(StSave.d.name);
    c.on('match', enter);
    c.on('gone', () => { if (StApp.screen === 'battle') toRoom(); });          // 切れとるあいだに終わっとった（言葉は対戦画面が出す）
    c.on('pick', () => { if (StApp.screen !== 'room') toRoom(); });            // 結果を見よる・編成をなおしよるうちに、次の見せ合いが始まった
    c.on('room', moved);
    c.on('say', m => { talk.push(m); if (talk.length > TALK) talk.shift(); });
    c.on('err', e => { if (StApp.screen !== 'battle' && !(errHook && errHook(e))) toast(e.code === 'kicked' ? '部屋主が席を空けました。観客席から楽しめます' : e.msg, 'bad'); });
    clearInterval(beat); beat = setInterval(watch, 500);
    return c;
  }
  function hang() { if (!line) return; clearInterval(beat); line.close(); line = null; live = null; address(); }

  /* 部屋の画面まで巻きもどす。編成・対戦・リプレイの、どこに居っても同じ */
  function toRoom() {
    for (let i = 0; i < 8 && StApp.screen !== 'room' && StApp.screen !== 'title'; i++) StApp.back();
    if (StApp.screen !== 'room') StApp.go('room', {});
  }
  const through = fn => { passing = true; try { toRoom(); } finally { passing = false; } fn(); };
  function gate(a) { moving = true; try { StApp.swap('multi', a || {}); } finally { moving = false; } }
  function lobby(a) { moving = true; try { StApp.swap('room', a || {}); } finally { moving = false; } }
  function quit() { left = true; line.leave(); through(() => gate()); }

  /* 試合が始まった・途中から入った。その場で対戦画面へ */
  function enter(s) {
    const c = line, r = c && c.room;
    if (!r || r.state === 'result') return;              // もう結果が出とる試合。次を部屋で待ったほうがよい
    live = { s, seen: 0 };
    const onLeave = out => {
      if (out) { quit(); return; }
      if (c.isHost && c.room && c.room.state === 'result') c.again();
      toRoom();
    };
    /* 勝ち残りは放っといても次へ進む。急に画面が替わったと思わせんように、先に言うておく */
    const onOver = () => {
      if (!c.room || c.room.opt.mode !== 'king') return null;
      toast('このあと、次の対戦へ進みます', 'good', 4000);
      return c.isHost ? { next: { label: '次の対戦へ', fn: () => onLeave() } } : null;
    };
    through(() => StApp.go('battle', { session: s, room: c, tv: isTV(r), onLeave, onOver }));
  }
  const isTV = r => { const me = r && r.people.find(p => p.you); return !!(me && me.tv); };

  /* 部屋が動くたび（どの画面に居っても）。席についたら、使うチームを渡しておく */
  function moved(r) {
    address(); goAt = r && autoGo(r) ? goAt || now() + COUNT * 1000 : 0;
    if (!r) { before = null; sent = ''; if (!left) lost = lost || '部屋がなくなりました'; return; }
    lost = '';
    const was = before && before.code === r.code ? before : null, seat = line.seat, home = StApp.screen === 'room';
    before = { code: r.code, state: r.state, seat, ids: new Set(r.people.map(p => p.id)), ready: r.seats.map(s => !!s.who && s.ready), host: r.host };
    if (!was || was.state !== r.state) turnedAt = now();
    if (line.isHost) rules = { ...r.opt };
    if (seat >= 0) offer();
    if (!was) return;
    if (home && r.people.some(p => !was.ids.has(p.id) && !p.you)) jingle('join');
    if (home && r.seats.some((s, i) => s.who && s.ready && !was.ready[i])) jingle('ready');
    if (seat >= 0 && was.seat < 0 && r.opt.mode === 'king' && r.state === 'lobby') toast('あなたの番です！ 席につきました', 'good', 4000);
    /* 結果をゆっくり見よる人に、部屋が先へ進んだことを知らせる（画面は勝手に替えん） */
    else if (was.state === 'result' && r.state === 'lobby' && StApp.screen === 'battle' && seat >= 0 && r.opt.mode !== 'king' && !line.isHost) toast('みんなが部屋にもどりました。次の試合の準備ができます');
  }

  /* 半秒ごとの見張り。だれも押さんでも進む所（テレビ・勝ち残り）と、迷子の拾い上げ */
  function watch() {
    const c = line, r = c && c.room;
    if (!r) return;
    const s = c.session, cur = StApp.current, on = StApp.screen === 'battle' && !!live && !!cur && cur.session === live.s, king = r.opt.mode === 'king', q = on && cur.state;
    /* 結果は、最後の演出を見終わってから数える（サーバーの「終わった」は、それより何秒も先に届く） */
    if (q && q.over && !q.playing && !q.queue && !live.seen) live.seen = now();
    const seen = live && live.seen ? (now() - live.seen) / 1000 : 0, turned = (now() - turnedAt) / 1000;
    if (goAt && now() >= goAt && c.isHost && c.online) { goAt = now() + 4000; c.start(); return; }
    if (StApp.screen === 'room' && r.state === 'battle' && s && turned > 1) { enter(s); return; }
    if (r.state === 'result' && king && c.isHost && (on ? seen > NEXT : turned > NEXT)) { turnedAt = now(); c.again(); return; }
    /* 演出を見終わる前に部屋がもどっても、結果までは見せる。結果が届かんまま残った時だけ、時間で切りあげる */
    if (on && r.state === 'lobby' && (king || isTV(r)) && turned > 1.5 && (seen > LINGER || !seen && turned > 30)) toRoom();
  }

  /* 読み直しても同じ部屋へ戻れるように、住所に合言葉を書いておく。住所をそのまま友達に送ってもよい */
  function address() {
    if (typeof history === 'undefined' || !/^http/.test(location.protocol)) return;
    const u = new URL(location.href), r = line && line.room;
    if (r) { u.searchParams.set('room', r.code); if (isTV(r)) u.searchParams.set('tv', '1'); else u.searchParams.delete('tv'); }
    else if (left || !line || StApp.screen === 'multi') { u.searchParams.delete('room'); u.searchParams.delete('tv'); }
    if (u.href !== location.href) try { history.replaceState(history.state, '', u.href); } catch (e) { /* 使えん環境なら諦める */ }
  }

  /* ---------- 使うチーム ---------- */
  /* 連れていける分だけ渡す（どの形式でも足りるように6体まで）。出す数に足りん分だけ、助っ人が入る */
  function squad(r) { const t = StDex.ensureTeam(); return StDex.teamDefs(t, clamp(t.mons.filter(m => StDex.build(m)).length, r.opt.mons, 6)); }
  function offer() {
    const c = line, r = c && c.room;
    if (!r || c.seat < 0) return Promise.resolve(false);
    const D = squad(r), key = c.id + '|' + D.map(d => [d.uid, d.style || '', d.moves.map(m => m.id).join()].join('/')).join('|');
    if (key === sent) return Promise.resolve(true);
    const again = !!sent && r.seats[c.seat].ready;
    sent = key;
    return c.team(D).then(ok => { if (!ok) { if (sent === key) sent = ''; } else if (again) toast('チームを変えたので、もう一度「準備OK」を押してください'); return ok; });
  }
  function chooseTeam() {
    const r = line.room; if (!r) return;
    StUITeam.chooser({ n: r.opt.mons, title: '使うチームをえらぶ', ok: 'このチームにする', onOk: () => { offer(); refresh(); } });
  }
  let refresh = () => {};

  /* ---------- コメント ---------- */
  function say(x) {
    const t = now();
    if (!line || !line.room || t - saidAt < 350) return false;                 // 連打で自分の画面を埋めん
    saidAt = t; line.say(x); return true;
  }
  const stampRow = done => StDanmaku.STAMPS.map(s => el('button.stamp.tap', { type: 'button', style: { color: s.c.color }, on: { click: () => { if (say({ ...(StDanmaku.stamp ? StDanmaku.stamp(s.k, ++stampK) : s.c), stamp: s.k }) && done) done(); } } }, s.label));
  /* 打つところ1行。色と位置・文字・スタンプ・流す */
  function composer() {
    const dot = el('span.pal', { style: { background: look.color } });
    const inp = el('input', { type: 'text', maxlength: '60', placeholder: 'コメントを流す', enterkeyhint: 'send', autocomplete: 'off', 'aria-label': 'コメント' });
    const send = () => { const x = StDanmaku.parse(inp.value, look); if (x.text && say(x)) inp.value = ''; };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); } });
    const colors = () => {
      const grid = el('div.picks'), paint = () => fill(grid, StDanmaku.COLORS.map(k => el('button.pick.tap', { type: 'button', title: k.label, 'aria-label': k.label, cls: look.color === k.col ? 'on' : '', style: { background: k.col }, on: { click: () => { look.color = dot.style.background = k.col; ui('ui_tab'); paint(); } } })));
      paint();
      sheet({ title: 'コメントの見た目', body: el('div.col', null, grid, seg([{ v: 'flow', label: '流れる' }, { v: 'top', label: '上に止める' }, { v: 'bottom', label: '下に止める' }], look.pos, v => { look.pos = v; }), seg([{ v: 's', label: '小さい' }, { v: 'm', label: 'ふつう' }, { v: 'l', label: '大きい' }], look.size, v => { look.size = v; }),
        el('p.small.dim', null, '文の先頭に「ue」「shita」「red」「big」などと書いても変えられます。例：ue red big うおおお')) });
    };
    const stamps = () => { const h = sheet({ title: 'スタンプ', body: el('div.stamps', null, stampRow(() => h.close())) }); };
    const box = el('div.rm-say', null, el('button.btn.small.icon', { type: 'button', 'aria-label': '色と位置', on: { click: () => { ui('ui_drawer'); colors(); } } }, dot), el('div.grow', null, inp), btn('スタンプ', stamps, { cls: 'small', snd: 'ui_drawer' }), btn('流す', send, { cls: 'small main', snd: 'ui_pick' }));
    box.inp = inp;
    return box;
  }

  /* ---------- 名前 ---------- */
  function setName(v) { StSave.d.name = StParty.text(v, 10); StSave.save(true); if (line) line.hello(StSave.d.name); }
  function askName(first) {
    asked = true;
    const c = line, inp = el('input', { type: 'text', maxlength: '20', value: StSave.d.name, placeholder: '10文字まで', 'aria-label': '名前', autocomplete: 'off', enterkeyhint: 'done' });
    /* 閉じ方を選ばん。打ったのに「とじる」で消えたら腹が立つ */
    const h = sheet({ title: first ? 'なんて呼べばいい？' : '名前', body: el('div.col', null, el('p.small.dim', null, first ? 'みんなの画面に出る名前です。あとからでも変えられます' : 'みんなの画面に出る名前です'), inp, c && c.name && StSave.d.name && c.name !== StSave.d.name ? el('p.small.dim', null, '同じ名前の人がいるので、この部屋では「' + c.name + '」と出ています') : null),
      footer: [btn('これで決まり', () => h.close(), { cls: 'main', snd: 'ui_order' })], onClose: () => { if (StParty.text(inp.value, 10) !== StSave.d.name) setName(inp.value); } });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); h.close(); } });
    inp.focus();
  }

  /* ---------- 招待 ---------- */
  function invite(code, then) {
    if (inviteOf.code === code && inviteOf.url) then(inviteOf);
    const plain = location.origin + '/?room=' + code;
    Promise.all([StNet.invite(code), StNet.invite(code, { tv: true })]).catch(() => [plain, plain + '&tv=1']).then(([url, tv]) => { inviteOf = { code, url, tv }; then(inviteOf); });
  }
  const onlyHere = url => /^https?:\/\/(localhost|127\.|\[::1\])/.test(url);
  /* 写し取る。http で開いとるスマホでは navigator.clipboard が使えんけん、昔のやり方も試して、だめなら選んだ状態にして見せる */
  async function copy(text, box) {
    try { await navigator.clipboard.writeText(text); toast('コピーしました', 'good'); return; } catch (e) { /* 次の手 */ }
    const t = el('textarea', { readonly: true, style: { position: 'fixed', left: '0', top: '0', opacity: '0', width: '10px' } }); t.value = text;
    (box && box.closest('.sheet') || document.body).append(t); t.select(); t.setSelectionRange(0, text.length);
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } t.remove();
    if (ok) { toast('コピーしました', 'good'); return; }
    if (box) { box.focus(); box.select(); }
    toast('この画面ではコピーできません。文字を長押しして、コピーしてください', 'bad');
  }
  function addressBox(url) {
    const t = el('input.rm-url', { type: 'text', readonly: true, value: url, 'aria-label': '住所', on: { click: () => t.select() } });
    return el('div.rm-ur', null, t, btn('コピー', () => copy(url, t), { cls: 'small' }));
  }
  const noLan = () => el('p.small.rm-warn', null, 'スマホで開ける住所が見つかりません。サーバーを動かしているパソコンを、Wi-Fiにつないでください');
  function qr(url, size) {
    const d = Math.min(3, devicePixelRatio || 1), n = StQR.encode(url, {}).size + 8, c = StQR.canvas(url, { px: Math.max(1, Math.round(size * d / n)) });
    c.className = 'rm-qr'; c.style.width = c.style.height = c.width / d + 'px'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', '部屋に入るQRコード');
    return c;
  }
  function inviteSheet() {
    const r = line && line.room; if (!r) return;
    const body = el('div.col.rm-inv');
    const h = sheet({ title: '友達をよぶ', body });
    invite(r.code, v => {
      if (!h.live) return;
      fill(body, el('p.center', null, '同じWi-Fiのスマホで、カメラから読みとってください'), onlyHere(v.url) ? noLan() : null, el('div.center', null, qr(v.url, 230)),
        el('div.center', null, el('div.small.dim', null, '合言葉'), el('div.rm-big', null, r.code)), addressBox(v.url),
        typeof navigator.share === 'function' ? btn('ほかのアプリで送る', () => navigator.share({ title: '四皇スタジアム', url: v.url }).catch(() => {}), { cls: 'wide' }) : null,
        el('div.rm-tvn', null, el('div.small.dim', null, 'テレビや大きい画面に映す時は、その画面でこちらを開きます'), addressBox(v.tv)));
    });
  }

  /* ============================================================
     2. 会場の絵。客席に本物の観客が座り、芝生に出番の四皇モンが並ぶ
     ============================================================ */
  /* 立ち位置（論理 384×216。[x, 足もと, 大きさ]）。席の番号順、1席が2体出すダブルだけ2つ */
  const SPOT = {
    single: [[[104, 199, 108]], [[280, 199, 108]]],
    double: [[[56, 188, 84], [134, 203, 94]], [[328, 188, 84], [250, 203, 94]]],
    tag: [[[56, 188, 84]], [[134, 203, 94]], [[250, 203, 94]], [[328, 188, 84]]],
    royal: [[[50, 192, 80]], [[145, 204, 86]], [[239, 204, 86]], [[334, 192, 80]]]
  };
  class Hall {
    constructor() { this.cv = el('canvas.rm-cv', { 'aria-hidden': 'true' }); this.sc = house || (house = new StScenery()); this.base = mkCv(384, 216); this.men = new Map(); this.t = 0; this.k = 0; this.heat = 0; this.idle = 0.2; }
    scene(kind, code) { this.sc.set(kind || 'stadium', 22); if (code) this.sc.board('合言葉', code); return this; }
    fit() {
      const w = this.cv.clientWidth, h = this.cv.clientHeight; if (!w || !h) return;
      this.k = clamp(Math.ceil(Math.max(w / 384, h / 216) * Math.min(2, devicePixelRatio || 1) - 0.15), 1, 5);
      if (this.cv.width !== 384 * this.k) { this.cv.width = 384 * this.k; this.cv.height = 216 * this.k; }
    }
    /* L = [{key, def|null, side, x, y, s, ok, text}] */
    set(L) {
      const old = this.men; this.men = new Map();
      for (const m of L) {
        const was = old.get(m.key), id = m.def ? m.def.name + (m.def.art || m.def.pic || '') : '', o = was && was.id === id ? Object.assign(was, m) : { ...m, id, im: null, u: 0, act: m.def ? 'jump' : '' };
        if (was && was.id === id && m.ok && !was.was) { o.act = 'jump'; o.u = 0; }
        o.was = m.ok; this.men.set(m.key, o);
        if (m.def && !o.im) StDex.images(m.def).then(im => { o.im = im; });
      }
    }
    /* 名前や応援の色が変わった人は名札を焼き直す。前の置き場所が残ったままやと、となりの名札を置く時に scenery が転ぶけん、一緒に忘れさせる */
    crowd(L) { this.sc.people(L); for (const f of this.sc.folk) if (!f.tag) f.tx = null; }
    warm(v) { this.heat = Math.max(this.heat, v); }
    update(dt) {
      this.t += dt; this.heat = Math.max(this.idle, this.heat - dt * 0.22); this.sc.hype(this.heat); this.sc.update(dt);
      for (const m of this.men.values()) if (m.act && m.im && (m.u += dt / ANIMS[m.act].dur) >= 1) { m.act = ''; m.u = 0; }
    }
    draw() {
      if (!this.k) { this.fit(); if (!this.k) return; }
      const g = this.cv.getContext('2d'), b = this.base.getContext('2d'), k = this.k, L = [...this.men.values()].sort((p, q) => p.y - q.y);
      this.sc.draw(b);
      g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false; g.drawImage(this.base, 0, 0, 384 * k, 216 * k);
      g.setTransform(k, 0, 0, k, 0, 0);
      for (const m of L) this.sc.platform(g, m.x, m.y - 2, m.s * 0.42, m.s * 0.12, m.side);
      this.sc.signs(g);
      for (const m of L) if (m.im) this.one(g, m); else if (!m.def && m.text) this.word(g, m);
      this.sc.front(g);
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    /* 動きは戦闘と同じ ANIMS を使う（ここだけの動きは作らん） */
    one(g, m) {
      const A = ANIMS[m.act || 'idle'], p = sampleAnim(A, m.act ? clamp(m.u, 0, 1) : calm() ? 0 : ((this.t + m.x * 0.013) / A.dur) % 1), im = m.im[p.img] || m.im.normal, w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, q = Math.min(m.s / w, m.s / h), z = m.s / 104, up = Math.min(0, p.dy) * z * 0.62;
      g.fillStyle = 'rgba(0,12,10,.32)'; g.beginPath(); g.ellipse(m.x, m.y, m.s * 0.32 * clamp(1 + up / 160, 0.45, 1), m.s * 0.08, 0, 0, Math.PI * 2); g.fill();
      g.save(); g.translate(m.x + p.dx * z * 0.5, m.y + up); g.rotate(p.rot); g.scale(p.sx, p.sy);
      g.imageSmoothingEnabled = !m.im.dot || q * this.k < 1; g.imageSmoothingQuality = 'high'; g.drawImage(im, -w * q / 2, -h * q * 0.97, w * q, h * q); g.restore();
    }
    word(g, m) {
      g.font = '13px "DotGothic16","MS Gothic",monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      g.lineWidth = 3; g.strokeStyle = '#02040c'; g.strokeText(m.text, m.x, m.y - 3); g.fillStyle = '#dfe6ff'; g.fillText(m.text, m.x, m.y - 3);
    }
  }
  /* 部屋の姿から、芝生に立たせる子を決める */
  function castOf(r) {
    const L = [];
    (SPOT[r.opt.fmt] || []).forEach((spots, i) => spots.forEach(([x, y, s], j) => {
      const q = r.seats[i]; if (!q) return;
      const def = q.who && q.team ? q.team[j] || null : null;
      L.push({ key: i + ':' + j, def, side: q.side, x, y, s, ok: okSeat(q, r), text: def ? '' : q.cpu != null ? 'CPU' : q.who ? '…' : j ? '' : '空席' });
    }));
    return L;
  }
  const crowdOf = r => r.people.filter(p => p.on && p.seat < 0 && !p.tv);

  /* 弾幕。字の大きさは板の高さで決まるけん、板ごとに倍率を渡す */
  function screenOf(cv, scale) {
    const o = StSave.d.opt, d = new StDanmaku(cv);
    d.enabled = o.dm; d.opacity = o.dmOpacity; d.scale = o.dmScale * (scale || 1); d.showNpc = o.npc; d.showName = true;
    return d;
  }
  const throwIn = (dm, m) => dm.push({ ...m, kind: m.stamp ? 'stamp' : 'say' });

  /* ============================================================
     3. 部屋の読みとり（だれの準備がまだか・自分に何ができるか）
     ============================================================ */
  /* 部屋主は「試合開始」を押した時点で準備できとるとみなす（サーバーと同じ決まり） */
  const okSeat = (s, r) => s.cpu != null || !!s.who && s.who.on && !!s.team && (s.ready || s.who.id === r.host);
  /* 始められん訳。空なら始められる */
  function lacks(r) {
    const out = [], names = f => r.seats.filter(s => s.who && f(s)).map(s => s.who.name + 'さん').join('、');
    const off = names(s => !s.who.on), team = names(s => s.who.on && !s.team), wait = names(s => s.who.on && s.team && !okSeat(s, r));
    if (off) out.push(off + 'の通信が切れています');
    if (team) out.push(team + 'がチームをえらんでいます');
    if (wait) out.push(wait + 'の準備を待っています');
    return out;
  }
  /* 勝ち残りの2試合めから：全員が「準備OK」なら、ひとりでに始まる */
  const autoGo = r => r.state === 'lobby' && r.opt.mode === 'king' && r.games > 0 && r.seats.some(s => s.who) && r.seats.every(s => s.cpu != null || s.who && s.who.on && s.team && s.ready);

  const ruleWords = o => [FORMATS[o.fmt].label, o.timer + '秒', MODE[o.mode].label, sceneName(o.scenery), o.show ? '見せ合いあり' : '見せ合いなし', o.cost ? '所持コストあり' : '所持コストなし'];
  const chip = (text, col) => el('span.chip', { style: { '--c': col } }, text);

  /* ---------- 決まり（部屋主は変えられる・ほかの人は見るだけ） ---------- */
  function ruleSheet() {
    const c = line, field = (label, body, note) => el('div.rm-f', null, el('div.rm-fl', null, label), body, note || null);
    let off = null;
    const body = el('div.rm-rules'), h = sheet({ title: '部屋の決まり', cls: 'rm-rs', body, onClose: () => off && off() });
    const paint = () => {
      const r = c.room; if (!r || !h.live) return;
      const o = r.opt, F = FORMATS[o.fmt], can = c.isHost && r.state === 'lobby';
      redraw(body, [o, can, c.isHost, r.state], () => {
        const set = x => c.opt(x), lock = b => { b.inert = !can; return b; };
        const times = TIMERS.includes(o.timer) ? TIMERS : TIMERS.concat(o.timer).sort((x, y) => x - y);
        return [can ? null : el('p.rm-lock', null, c.isHost ? '決まりは、部屋にいる時だけ変えられます' : '部屋主が決めています'),
          field('形式', lock(seg(Object.values(FORMATS).map(f => ({ v: f.id, label: f.label })), o.fmt, v => set({ fmt: v }))), el('p.small.dim', null, F.note + '。' + (o.show ? F.maxMons + '体から' : '') + o.mons + '体を出します')),
          field('遊び方', lock(seg(['free', 'king'].map(v => ({ v, label: MODE[v].label })), o.mode, v => set({ mode: v }))), el('p.small.dim', null, MODE[o.mode].note)),
          field('1ターンの持ち時間', lock(seg(times.map(v => ({ v, label: v + '秒' })), o.timer, v => set({ timer: v })))),
          field('会場', lock(choices(StScenery.KINDS.map(k => ({ v: k.id, label: k.label })), o.scenery, v => set({ scenery: v })))),
          lock(toggle(SHOW.label, o.show, v => set({ show: v }), o.show ? SHOW.on : SHOW.off)),
          lock(toggle('所持コストのルール', o.cost, v => set({ cost: v }), '倒れた子のコストだけチームの体力が減る。0になったら負け'))];
      });
    };
    off = c.on('room', paint); paint();
  }
  function choices(items, val, fn) {
    const bs = items.map(it => el('button.rm-k', { type: 'button', role: 'radio', cls: it.v === val ? 'on' : '', 'aria-checked': String(it.v === val), on: { click: () => { ui('ui_tab'); fn(it.v); } } }, it.label));
    return el('div.rm-ks', { role: 'radiogroup' }, bs);
  }

  /* 席の世話（部屋主だけ）。空席とCPUの席には強さ、人の席には「空けてもらう」 */
  function seatSheet(i) {
    const c = line, s = c.room && c.room.seats[i]; if (!s) return;
    const side = SIDE[s.side].jp + 'の席';
    if (s.who) {
      const h = sheet({ title: s.who.name, body: el('p', null, side + 'にすわっています。空けてもらうと、観客席にもどります（部屋からは出ません）'), footer: [arm('席を空けてもらう', 'もう一度押すと、空けます', () => { h.close(); c.kick(s.who.id); }, { cls: 'hot' })] });
      return;
    }
    const h = sheet({ title: side, body: el('div.col', null, el('p.small.dim', null, 'CPUの強さ'), el('div.rm-lv', null, CPU_JP.map((label, v) => btn(label, () => { h.close(); c.cpu(i, v); }, { cls: s.cpu === v ? 'on' : '' })))), footer: s.cpu != null ? [btn('CPUを外して、空席にする', () => { h.close(); c.cpu(i, null); }, { cls: 'ghost' })] : null });
  }

  /* 席の札。big＝テレビ用（押す所なし） */
  function seatCard(s, r, big) {
    const c = line, mine = !!s.who && s.who.you, host = !big && c.isHost && r.state === 'lobby', free = r.state === 'lobby' && !big && !s.who && !isTV(r), ok = okSeat(s, r), wait = r.queue.filter(id => id !== c.id).length;
    const team = (s.team || []), box = el('section.rm-s', { style: { '--s': SIDE[s.side].col, '--d': SIDE[s.side].dark }, cls: [mine ? 'mine' : '', !s.who && s.cpu == null ? 'empty' : '', s.who && !s.who.on ? 'off' : ''].join(' '), 'aria-label': SIDE[s.side].jp + 'の席' });
    const mark = s.cpu != null ? null : !s.who ? null : !s.who.on ? chip('切断中', '#8c1f1a') : r.state === 'result' ? null : ok ? chip('準備OK', '#1f7a38') : chip('準備中', '#4a567e');
    put(box, el('div.rm-sh', null, el('b.rm-sd', null, SIDE[s.side].jp), el('span.cut.grow.rm-sn', null, s.who ? s.who.name : s.cpu != null ? 'CPU（' + CPU_JP[s.cpu] + '）' : '空席')),
      s.who ? el('div.rm-sc', null, mark, s.who.id === r.host ? el('span.rm-hs', null, '部屋主') : null, mine ? el('span.small.gold', null, 'あなた') : null) : null);
    if (s.who) put(box, team.length ? el('div.rm-sf', { cls: team.length > 3 ? 'six' : '' }, team.map(m => { const x = icon(m, big ? 120 : 56); x.title = m.name; return x; })) : el('div.rm-sm.small.dim', null, 'チームをえらんでいます'));
    else put(box, el('div.rm-sm.small', null, s.cpu != null ? 'だれが出てくるかは、見せ合いのお楽しみ' : r.opt.mode === 'king' && wait ? '順番待ちの先頭の人がすわります' : big ? 'スマホから、すわれます' : r.state === 'lobby' ? 'このまま始めると、CPUが入ります' : ''));
    const acts = [
      free && s.cpu == null && !(r.opt.mode === 'king' && wait) ? btn('すわる', () => c.sit(s.id), { cls: 'small cool grow', snd: 'ui_pick' }) : null,
      host && !s.who ? btn('CPU', () => seatSheet(s.id), { cls: 'small' + (s.cpu != null ? ' grow' : ''), snd: 'ui_drawer', aria: SIDE[s.side].jp + 'の席のCPU' }) : null,
      mine && r.state === 'lobby' && !big ? btn('席を立つ', () => c.stand(), { cls: 'small ghost grow' }) : null,
      host && s.who && !mine ? btn('席を空けてもらう', () => seatSheet(s.id), { cls: 'small ghost grow', snd: 'ui_drawer' }) : null
    ].filter(Boolean);
    if (!big) put(box, el('div.rm-sa', null, acts));
    return box;
  }
  const seatKey = (s, r) => [s.who && [s.who.id, s.who.name, s.who.on, s.who.you], s.cpu, s.ready, (s.team || []).map(m => m.name + (m.art || '') + (m.look.images.normal ? m.pic : '')), r.host, r.state, r.opt.mode, r.opt.fmt, r.queue, line.isHost];

  /* 予想の当たり数と、連勝 */
  const ranking = r => r.people.filter(p => p.hit > 0).sort((a, b) => b.hit - a.hit).slice(0, 5);
  const streakOf = r => (r.streak && r.streak.n > 1 ? r.streak.name + '　' + r.streak.n + '連勝中！' : '');

  /* ============================================================
     4. 入口
     ============================================================ */
  const back = fn => btn('←', fn, { cls: 'icon ghost', aria: 'もどる' });

  function multi(box) {
    let dead = false, offs = [], tick = null, resize = null;
    const main = el('div.rm-gate', null, el('p.center.dim.rm-load', null, 'サーバーをさがしています…'));
    put(box, el('div.bar', null, back(() => StApp.back()), el('h1.grow.cut', null, 'みんなで遊ぶ')), main);
    box.classList.add('rm-scr');
    song('lobby');
    StNet.info().then(i => { if (!dead) { if (i) door(); else guide(); } });

    /* ---------- サーバーから開いとる時 ---------- */
    function door() {
      const c = net(), hall = new Hall().scene('night'), net1 = strip(c); let warned = false, busy = '';
      address(); hall.sc.board('四皇', 'スタジアム'); hall.crowd([]);
      const name = el('input', { type: 'text', maxlength: '20', value: StSave.d.name, placeholder: '10文字まで', 'aria-label': 'あなたの名前', autocomplete: 'off', enterkeyhint: 'done' }), nameNote = el('p.small.rm-warn', { hidden: true }), note = el('p.small.rm-warn', { hidden: true, role: 'alert' });
      const keep = () => { if (StParty.text(name.value, 10) !== StSave.d.name) setName(name.value); };
      name.addEventListener('change', keep);
      name.addEventListener('input', () => { nameNote.hidden = true; });
      name.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); name.blur(); } });
      /* 名前なしでも入れる。ただ、全員「ゲスト」やと誰の声か分からんけん、1回だけ聞く */
      const named = () => {
        keep();
        if (StSave.d.name || warned) return true;
        warned = asked = true; nameNote.textContent = '名前を入れておくと、だれのコメントか分かります。「ゲスト」のままでよければ、もう一度押してください'; nameNote.hidden = false; name.focus(); return false;
      };
      const wait = t => { busy = t; make.disabled = !!t; make.classList.toggle('off', !!t); code.lock(!!t); note.hidden = true; paint(); };
      const make = btn('部屋を作る', () => { if (!named()) return; wait('部屋を作っています…'); c.make({ timer: StSave.d.opt.timer, ...rules }); }, { cls: 'main big wide', sub: '合言葉とQRコードが出ます', snd: 'ui_order' });
      const join = v => { if (!named()) return false; wait('部屋「' + v + '」に入っています…'); c.join(v); return true; };
      const code = codeBox(join), rooms = el('div.rm-rooms'), state = el('p.small.dim.center', { hidden: true });
      const paint = () => { state.hidden = !busy; state.textContent = busy; redraw(rooms, [c.rooms, busy], () => (!c.rooms.length ? null : [el('h2.rm-h', null, 'いま開いている部屋'), c.rooms.map(r => roomRow(r, () => join(r.code), !!busy))])); };
      errHook = e => { if (e.re !== 'join' && e.re !== 'make' && !(busy && e.code === 'offline')) return false; wait(''); note.textContent = e.msg; note.hidden = false; code.bad(); return true; };
      offs = [c.on('rooms', paint), c.on('room', r => { if (r) lobby(); }), () => { errHook = null; }];
      const top = el('div.rm-hero', null, hall.cv, el('div.rm-hero-t', null, el('b', null, '友達と、同じスタジアムへ'), el('span.small', null, '戦わない人は、客席からコメントを飛ばせます')));
      fill(main, net1.el, top, el('div.rm-door', null,
        el('div.rm-c1', null, el('label.rm-f', null, el('div.rm-fl', null, 'あなたの名前'), name), nameNote, make),
        el('div.rm-c2', null, el('div.rm-f', null, el('div.rm-fl', null, '合言葉で入る'), code.el), note, state),
        rooms, el('div.rm-c3', null, btn('この画面を、テレビ用にする', () => { left = false; lobby({ tv: true }); }, { cls: 'ghost wide', sub: '大きい画面に出しっぱなしにして、みんなで見られます' }))));
      paint(); hall.fit();
      if (c.room) offs.push(() => {});                   // もう部屋に居る。描きはじめてから移る（作りよる最中に画面は替えられん）
      tick = dt => { if (c.room) { lobby(); return; } hall.update(dt); hall.draw(); net1.tick(); };
      resize = () => hall.fit();
      kick();
    }
    const roomRow = (r, fn, off) => el('button.rm-row', { type: 'button', disabled: off, on: { click: () => { ui('ui_pick'); fn(); } } }, el('b.rm-rc', null, r.code), el('span.grow.cut', null, r.host ? r.host + 'さんの部屋' : 'テレビの部屋', el('span.small.dim.cut', null, FORMATS[r.fmt].label + '・' + r.n + '人')), el('span.chip', { style: { '--c': r.state === 'lobby' ? '#1f7a38' : '#a9500f' } }, { lobby: '受付中', pick: '見せ合い中', battle: '試合中', result: '結果発表' }[r.state]));

    /* ---------- HTML をじかに開いとる時：サーバーの起こし方 ---------- */
    function guide() {
      const step = (n, title, draw, ...text) => el('section.rm-step', null, pixel(draw), el('div.rm-st', null, el('h2', null, el('b', null, String(n)), title), text));
      fill(main, el('div.rm-guide', null,
        el('p.center', null, 'みんなで遊ぶ時は、パソコン1台が「サーバー」になります。用意するのはその1台だけです'),
        el('div.rm-steps', null,
          step(1, 'パソコンで、サーバーを起こす', drawPC, el('p', null, 'このゲームのフォルダで、つぎの1行を打ちます'), el('div.rm-ur', null, el('code', null, 'npm run arena'), btn('コピー', () => copy('npm run arena'), { cls: 'small' })), el('p.small.dim', null, 'Windowsなら、server フォルダの arena.cmd をダブルクリックでも起こせます')),
          step(2, '同じWi-Fiのスマホで、QRを読む', drawPhone, el('p', null, '黒い画面にQRコードが出ます。スマホのカメラを向けるだけで、アプリは要りません')),
          step(3, '部屋を作って、合言葉でそろう', drawCrowd, el('p', null, 'ひとりが「部屋を作る」を押すと、4文字の合言葉が出ます。席につかない人は、客席からコメントを飛ばせます'))),
        el('p.small.dim.center', null, 'もうサーバーが動いている時は、そのQRコードか、黒い画面に出ている住所から開きなおしてください'),
        el('div.rm-alt', null, el('h2.rm-h', null, 'この1台だけでも、みんなで遊べます'), btn('ひとつの画面で対戦', () => StApp.go('solo'), { cls: 'main big wide', sub: '「ひとりで」の中にあります。1台を渡しあって2〜4人で' }))));
    }
    /* kick は「輪を起こす」。はじめ tick を返しとかんと、あとから動かせん */
    const kick = () => {};
    return {
      tick(dt) { if (tick) tick(dt); }, onResize() { if (resize) resize(); },
      unmount() { dead = true; for (const f of offs) f(); if (!moving && line && !line.room) hang(); }
    };
  }

  /* 合言葉の4マス。見えん入力欄を上に重ねとる（マスごとに欄を分けると、消す時や貼りつけの時に指が迷う） */
  function codeBox(done) {
    const cells = Array.from({ length: CODE }, () => el('i')), inp = el('input', { type: 'text', inputmode: 'email', autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', lang: 'en', enterkeyhint: 'go', 'aria-label': '合言葉（4文字）' });
    const go = btn('入る', () => send(), { cls: 'cool', snd: 'ui_order' }), wrap = el('div.rm-code', null, cells, inp), box = el('div.rm-cr', null, wrap, go);
    let v = '';
    /* 全角や小文字で打っても通す。QRの住所をまるごと貼られた時は、合言葉だけ抜く */
    const clean = s => { s = String(s).normalize('NFKC'); const m = /room=([a-z0-9]{4})/i.exec(s); return (m ? m[1] : s).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE); };
    const paint = () => { cells.forEach((x, i) => { x.textContent = v[i] || ''; x.classList.toggle('now', document.activeElement === inp && i === Math.min(v.length, CODE - 1)); }); go.disabled = v.length < CODE || inp.disabled; };
    const send = () => { if (v.length < CODE) { inp.focus(); return; } if (done(v)) inp.blur(); };
    const take = () => { const n = clean(inp.value), full = n.length === CODE && n !== v; v = n; inp.value = n; wrap.classList.remove('bad'); paint(); if (full) send(); };
    inp.addEventListener('input', e => { if (!e.isComposing) take(); });
    inp.addEventListener('compositionend', take);
    inp.addEventListener('focus', () => { inp.setSelectionRange(9, 9); paint(); }); inp.addEventListener('blur', paint);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); } });
    paint();
    return { el: box, lock(on) { inp.disabled = on; paint(); }, bad() { if (!v) return; wrap.classList.add('bad'); v = ''; inp.value = ''; paint(); inp.focus({ preventScroll: true }); } };
  }

  /* ---------- 手順の絵（96×64 の点） ---------- */
  function pixel(draw) { const c = mkCv(96, 64), g = c.getContext('2d'); c.className = 'rm-px'; c.setAttribute('aria-hidden', 'true'); g.fillStyle = '#0a1024'; g.fillRect(0, 0, 96, 64); draw(g, (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); }); return c; }
  const fakeQR = (r, x, y, n, s) => { r(x - s, y - s, (n + 2) * s, (n + 2) * s, '#ffffff'); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const eye = (a, b) => i >= a && i < a + 3 && j >= b && j < b + 3 && !(i === a + 1 && j === b + 1), corner = i < 4 && j < 4 || i >= n - 4 && j < 4 || i < 4 && j >= n - 4; if (eye(0, 0) || eye(n - 3, 0) || eye(0, n - 3) || !corner && hash3(i, j, 7) > 0.5) r(x + i * s, y + j * s, s, s, '#0a1024'); } };
  function drawPC(g, r) {
    r(0, 52, 96, 12, '#1c284f'); r(0, 52, 96, 1, '#33457a');
    r(14, 6, 68, 42, '#5872bd'); r(15, 7, 66, 40, '#2b3b74'); r(18, 10, 60, 33, '#02040c');
    r(22, 14, 3, 1, '#4fd06a'); r(23, 15, 3, 1, '#4fd06a'); r(22, 16, 3, 1, '#4fd06a');
    [6, 4, 8].reduce((x, w) => { r(x, 14, w, 3, '#eef3ff'); return x + w + 2; }, 28); r(22, 21, 20, 2, '#5872bd'); r(22, 25, 14, 2, '#5872bd'); r(22, 29, 17, 2, '#5872bd');
    fakeQR(r, 50, 17, 11, 2); r(44, 48, 8, 4, '#2b3b74'); r(36, 52, 24, 3, '#5872bd'); r(20, 57, 56, 4, '#33457a'); for (let i = 0; i < 13; i++) r(22 + i * 4, 58, 3, 1, '#9dadd8');
  }
  function drawPhone(g, r) {
    fakeQR(r, 10, 20, 11, 2);
    for (let i = 0; i < 3; i++) pxArc(g, 48, 15, 4 + i * 4, -Math.PI * 0.78, -Math.PI * 0.22, 2, '#ffc83a'); r(47, 14, 3, 3, '#ffc83a');
    r(58, 8, 28, 52, '#02040c'); r(59, 9, 26, 50, '#5872bd'); r(61, 13, 22, 41, '#0c1430'); r(69, 56, 6, 2, '#02040c');
    fakeQR(r, 66, 25, 11, 1); for (const [x, y, a, b] of [[63, 21, 1, 1], [80, 21, -1, 1], [63, 39, 1, -1], [80, 39, -1, -1]]) { r(a > 0 ? x : x - 3, y, 4, 1, '#4fd06a'); r(x, b > 0 ? y : y - 3, 1, 4, '#4fd06a'); }
    r(36, 30, 16, 1, '#ffc83a'); r(36, 32, 16, 1, '#ffc83a'); r(52, 28, 1, 7, '#ffc83a'); r(53, 29, 1, 5, '#ffc83a'); r(54, 30, 1, 3, '#ffc83a');
  }
  function drawCrowd(g, r) {
    r(0, 0, 96, 34, '#101a3c'); r(0, 34, 96, 3, '#33457a'); r(0, 37, 96, 27, '#1c6a30'); r(0, 37, 96, 1, '#4fd06a');
    for (let i = 0; i < 15; i++) { const x = 4 + i * 6, y = 25 + (i % 2) * 3 - (hash3(i, 2, 9) > 0.7 ? 3 : 0), c = SIDE[Math.floor(hash3(i, 1, 9) * 4)].col; r(x, y, 5, 8, c); r(x + 1, y - 4, 3, 4, '#f2c9a0'); if (hash3(i, 2, 9) > 0.7) { r(x - 1, y - 3, 1, 4, '#f2c9a0'); r(x + 5, y - 3, 1, 4, '#f2c9a0'); } }
    for (const [x, c, d] of [[22, '#ff5a4a', 1], [66, '#4a9cff', -1]]) { pxDisc(g, x + 4, 57, 12, 'rgba(0,0,0,.25)'); r(x - 2, 42, 13, 13, c); r(x, 39, 3, 4, c); r(x + 6, 39, 3, 4, c); r(x + (d > 0 ? 4 : 0), 46, 2, 3, '#02040c'); r(x + (d > 0 ? 8 : 4), 46, 2, 3, '#02040c'); r(x - 1, 55, 3, 3, c); r(x + 7, 55, 3, 3, c); }
    g.font = '9px "DotGothic16","MS Gothic",monospace'; g.textBaseline = 'top'; for (const [s, x, y, c] of [['8888', 6, 3, '#ffffff'], ['いけー！', 48, 9, '#ffc83a']]) { g.fillStyle = '#02040c'; g.fillText(s, x + 1, y + 1); g.fillStyle = c; g.fillText(s, x, y); }
  }

  /* ---------- 線の具合を知らせる帯 ---------- */
  function strip(c) {
    const text = el('span.grow'), go = btn('いますぐ', () => c.retry(), { cls: 'small' }), e = el('div.rm-net', { hidden: true, role: 'status' }, text, go);
    let was = '', off = 0;
    return { el: e, tick() {
      const s = c.status, n = Math.ceil(c.retryIn), k = s + n;
      if (s === 'online') { off = 0; if (was) { e.hidden = true; was = ''; } return; }
      off = off || now();
      /* 一瞬の切れ目では騒がん。はじめてつなぐ時も、1秒かかって初めて言う */
      if (k === was || now() - off < 900) return;
      was = k; e.hidden = s === 'closed' || s === 'stopped'; go.hidden = s !== 'retry' || n < 1;
      text.textContent = s === 'retry' ? '通信が切れました。' + (n > 0 ? n + '秒後につなぎ直します' : 'つなぎ直しています…') : 'つないでいます…';
    } };
  }

  /* ============================================================
     5. 部屋
     ============================================================ */
  function room(box, a) {
    if (passing) return {};
    /* 0. 状態（描画の輪・知らせが読むものは全部ここ） */
    const c = net(), tv = !!a.tv || isTV(c.room);
    let dead = false, offs = [], want = '', fail = '', tvWait = tv ? 1.6 : 0, B = null, board = null, dm = null, count = -1, sum = -1, seenG = '', half = false, soundOff = tv, wake = null;
    left = false; box.classList.add('rm-scr'); if (tv) box.classList.add('rm-tvs');
    const root = el('div.rm', { cls: tv ? 'tv' : '' }), hall = new Hall(), net1 = strip(c), V = tv ? wallView() : handView();
    box.append(root); put(root, V.nodes);
    const panel = el('div.rm-panel', { hidden: true }); root.append(panel);

    /* ---------- はじまり ---------- */
    if (a.code && !used.has(a)) { used.add(a); if (!c.room || c.room.code !== a.code) { want = a.code; c.join(a.code, { tv }); } }
    else if (!c.room) { if (!tv) fail = lost || '部屋に入っていません'; }
    lost = '';
    song('lobby');

    errHook = e => {
      if (!c.room && (e.re === 'join' || e.re === 'make' || e.code === 'no_room')) { fail = e.msg; paint(); return true; }
      if (e.re === 'pick') { table(true); toast(e.msg, 'bad'); return true; }
      return false;
    };
    offs = [c.on('room', r => { if (r) { want = fail = ''; } else if (!left) fail = fail || '部屋がなくなりました'; if (!left) paint(); }), c.on('close', () => paint()), c.on('open', () => paint()),
      c.on('pick', () => table(true)), c.on('picked', marks), c.on('say', heard), c.on('name', () => paint()), c.on('rooms', () => { if (tv) { tvWait = Math.min(tvWait, 0.05); paint(); } }), () => { errHook = null; refresh = () => {}; }];
    refresh = () => { if (!dead) paint(); };

    function heard(m) {
      if (dm) throwIn(dm, m);
      if (m.id) { hall.sc.jump(m.id); hall.warm(0.62); jingle('comment'); }
      V.log();
    }

    /* ---------- 描く ---------- */
    function paint() {
      if (dead) return;
      const r = c.room;
      root.classList.toggle('in', !!r);
      if (c.status === 'stopped') { stop('別の画面で開かれています', 'この部屋は、いま別のタブか画面で開かれています。こちらで続けることもできます', [btn('この画面で続ける', () => { c.retry(); paint(); }, { cls: 'main big' })]); return; }
      if (!r) { alone(); return; }
      panel.hidden = true; panel._key = '';
      if (r.state === 'pick') { if (!B) table(); V.bar(r); return; }
      if (B) table(false);
      hall.scene(r.opt.scenery, r.code); hall.crowd(crowdOf(r).map(p => ({ id: p.id, name: p.name, side: p.side, you: !!p.you })));
      if (!tv) hall.set(castOf(r));
      hall.idle = 0.14 + Math.min(0.2, crowdOf(r).length * 0.02);
      const ok = r.seats.filter(s => okSeat(s, r)).length; if (sum >= 0 && ok > sum) hall.warm(ok === r.seats.length ? 1 : 0.7); sum = ok;
      V.bar(r); V.paint(r);
      /* QRから入った人は、まず入ってもらう。名前を聞くのは、入ったあとに1回だけ */
      if (!tv && !asked && !StSave.d.name && !StKit.topSheet()) askName(true);
    }
    const stop = (title, text, acts, extra) => { panel.hidden = false; redraw(panel, [title, text, !!extra && extra.key], () => el('div.box.gold.rm-pn', null, el('h2', null, title), text ? el('p', null, text) : null, extra ? extra.el() : null, acts && acts.length ? el('div.rm-pa', null, acts) : null)); };
    /* 部屋に入っとらん時：入りよる途中・入れんかった・無くなった・テレビの部屋えらび */
    function alone() {
      if (B) table(false);
      if (tv && !want && !fail && c.online && tvWait <= 0) { tvPick(); return; }
      if (!fail) { stop(want ? '部屋「' + want + '」に入っています…' : tv ? '部屋をさがしています…' : 'つないでいます…', c.online || !want ? '' : 'サーバーの返事を待っています'); return; }
      if (tv) { tvPick(); return; }
      const code = want || a.code;
      stop(fail, code && /見つかりません|満員/.test(fail) ? '合言葉「' + code + '」' : '', [btn('入口へ', () => gate(), { cls: 'main big' }), /満員/.test(fail) ? btn('もう一度ためす', () => { fail = ''; c.join(code); paint(); }, { cls: 'big' }) : null].filter(Boolean));
    }
    /* テレビは押す人がおらん。開いとる部屋が1つならそこへ、1つも無ければ自分で作る。何個もある時だけ選んでもらう */
    function tvPick() {
      const L = c.rooms;
      if (!fail && L.length < 2) { want = L[0] ? L[0].code : '新しい部屋'; if (L[0]) c.join(L[0].code, { tv }); else c.make({ timer: StSave.d.opt.timer, ...rules }, { tv }); paint(); return; }
      const same = L.find(x => x.code === a.code);
      if (fail && same) { fail = ''; want = same.code; c.join(same.code, { tv }); paint(); return; }         // さがしとった部屋ができた
      stop(fail || 'どの部屋を映しますか？', fail && a.code ? '合言葉「' + a.code + '」の部屋ができたら、ひとりでに映ります' : '', [btn('新しい部屋を作って映す', () => { fail = ''; want = '新しい部屋'; c.make({ timer: StSave.d.opt.timer, ...rules }, { tv }); paint(); }, { cls: 'big' + (L.length ? '' : ' main') })],
        { key: L.map(x => x.code + x.n + x.state + x.host), el: () => el('div.rm-rooms', null, L.map(x => el('button.rm-row', { type: 'button', on: { click: () => { fail = ''; want = x.code; c.join(x.code, { tv }); paint(); } } }, el('b.rm-rc', null, x.code), el('span.grow.cut', null, (x.host || 'テレビ') + 'さんの部屋'), el('span.small.dim', null, x.n + '人')))) });
    }

    /* ---------- 見せ合いの卓 ---------- */
    /* fresh: true＝新しい卓／false＝片付ける／無し＝いまの卓を出す */
    function table(fresh) {
      const p = c.picking;
      if (fresh === false || !p) { if (B) { B = null; seenG = ''; fill(V.main, V.body); swapDm(V.dcv); V.fit(); } return; }
      if (B && !fresh && p.g === seenG) return;
      seenG = p.g; half = false; StKit.closeAll();
      const me = p.seats[p.me], others = p.seats.filter(s => s.seat !== p.me);
      B = StUIPick.board({ n: p.n, slots: p.slots, mine: me ? { name: me.name, side: me.side, mons: p.mine } : null,
        others: others.map(s => ({ name: s.name, side: s.side, mate: !!me && s.side === me.side, mons: s.mons })), ok: order => { c.pick(order); told(); } });
      board = { ids: others.map(s => s.seat), dcv: el('canvas.pk-dm', { 'aria-hidden': 'true' }), au: StSave.d.opt.npc && StSave.d.opt.dm && crowdOf(c.room).length < 6 ? new StAudience(turnedAt | 1) : null,
        foes: others.flatMap(s => s.mons.map(m => m.name)), mine: me ? p.mine.map(m => m.name) : [] };
      if (board.au) board.au.volume = 0.35;
      B.el.firstChild.append(board.dcv);
      if (tv) B.el.querySelector('.pk-body').style.zoom = String(clamp(Math.min(innerWidth / 1230, innerHeight / 600), 1, 3));   // 卓は手もとの画面の寸法で作ってある。部屋の向こうから読める大きさへ
      fill(V.main, B.el, me || tv ? null : V.say); swapDm(board.dcv, true);
      if (board.au) for (const x of board.au.lineup('see', { foes: board.foes, mine: board.mine })) dm.push(x.c, x.after);
      if (p.order) told();
      marks(); V.bar(c.room);
      if (me) jingle('vs');
    }
    /* 決めた後。読み直して戻った時にも、自分が何を選んだかを字で残す */
    function told(why) { const p = c.picking; if (p && p.order && B) B.done((why || '決めました') + '：' + p.order.map((k, i) => (i + 1) + ' ' + p.mine[k].name).join('　') + (p.seats.some(s => !s.done && s.seat !== p.me) ? '　（ほかの人を待っています）' : '')); }
    function marks() { const p = c.picking; if (!B || !p) return; for (const s of p.seats) { const i = board.ids.indexOf(s.seat); if (i >= 0) B.state(i, s.done ? '決まった' : 'えらんでいます'); } }
    function ticking() {
      const p = c.picking; if (!p) return;
      B.left(p.left, p.total); V.left(p.left);
      /* 時間切れの手前で、選びかけがあれば足して出す。だまっとると、選んだ分まで無かったことになって先頭の子が出る */
      if (p.mine && !p.order && !half && p.left < 1.6 && B.order.length && B.order.length < p.n) {
        half = true; const L = B.order; for (let i = 0; L.length < p.n && i < p.mine.length; i++) if (!L.includes(i)) L.push(i);
        c.pick(L); told('時間なので、残りは先頭から入れました');
      }
    }
    function swapDm(cv, pick) { if (dm) dm.clear(); dm = screenOf(cv, tv ? 0.6 : 1); if (pick) { dm.opacity *= 0.7; dm.scale = StSave.d.opt.dmScale * (innerWidth < 760 ? 24 : tv ? 44 : 30) / Math.max(15, cv.clientHeight / 11.25); } else if (tv) dm.inset = { top: 0.1, bottom: 0.5 }; dm.resize(); }

    /* 戻る＝部屋を出る。かならず聞く */
    function ask() {
      if (!c.room) { left = true; if (want) c.leave(); gate(); return; }
      const r = c.room, only = r.people.filter(p => p.on).length < 2, h = sheet({ title: '部屋を出ますか？', body: el('p', null, r.state === 'pick' && c.seat >= 0 ? '見せ合いの途中です。出ると、みんなも部屋にもどります' : only ? 'ほかにだれもいないので、この部屋はなくなります' : c.isHost ? '部屋主は、いちばん長くいる人に代わります' : '合言葉「' + r.code + '」で、また入れます'),
        footer: [btn('部屋を出る', () => { h.close(); quit(); }, { cls: 'hot' }), btn('のこる', () => h.close(), { cls: 'main' })] });
    }

    /* ============================================================
       手もとの画面（スマホ・PC）
       ============================================================ */
    function handView() {
      const dcv = el('canvas.rm-dm', { 'aria-hidden': 'true' }), run = el('div.rm-run', { hidden: true }), num = el('div.rm-count', { hidden: true }), stage = el('div.rm-stage', null, hall.cv, dcv, run, num), sayBox = composer();
      const codeB = el('button.rm-cd', { type: 'button', 'aria-label': '友達をよぶ', on: { click: () => { ui('ui_drawer'); inviteSheet(); } } }, el('span.small.dim', null, '合言葉'), el('b')), ttl = el('h1.cut', { hidden: true }, '見せ合い'), clock = el('span.num.rm-left', { hidden: true }), call = btn('よぶ', inviteSheet, { cls: 'small', snd: 'ui_drawer', aria: '友達をよぶ' });
      const bar = el('div.bar', null, back(ask), codeB, ttl, el('span.grow'), clock, call);
      const inv = el('div.rm-in'), seats = el('div.rm-seats'), rule = el('button.rm-rule', { type: 'button', on: { click: () => { ui('ui_drawer'); ruleSheet(); } } }), crowd = el('div.rm-crowd'), log = el('div.rm-log'), foot = el('div.rm-foot');
      const low = el('div.rm-low'), list = el('div.rm-list', null, inv, seats, rule, crowd, log), body = [stage, sayBox, low, list, foot], main = el('div.rm-main', null, body), cards = [];
      let logN = -1;
      function fitLay() {
        const W = box.clientWidth, H = box.clientHeight; if (!W || !H) return;
        const lay = W >= 900 && H >= 540 ? 'wide' : W > H * 1.1 ? 'flat' : 'tall';
        if (root.dataset.lay !== lay) { root.dataset.lay = lay; (lay === 'wide' ? low : list).append(crowd, log); }
        root.style.setProperty('--sh', Math.round(lay === 'tall' ? Math.min(W * 0.5625, Math.max(132, H * (W > 600 ? 0.4 : H < 700 ? 0.24 : 0.26))) : 0) + 'px');
        hall.fit(); if (dm) dm.resize();
      }
      return {
        nodes: [bar, net1.el, main], main, body, dcv, say: sayBox, fit: fitLay, inp: sayBox.inp,
        left(sec) { clock.textContent = Math.ceil(sec) + '秒'; clock.classList.toggle('hurry', sec <= 5); },
        bar(r) { const p = r.state === 'pick'; codeB.lastChild.textContent = r.code; codeB.hidden = p; ttl.hidden = clock.hidden = !p; ttl.textContent = c.seat >= 0 ? 'だれを出す？' : '見せ合い中'; call.hidden = p; },
        paint(r) {
          const alone = r.people.filter(p => p.on && !p.tv).length < 2, wide = root.dataset.lay === 'wide', st = streakOf(r);
          run.hidden = !st; run.textContent = st;
          if (alone || wide) invite(r.code, v => { if (!dead && c.room && c.room.code === r.code) redraw(inv, [v.url, alone], () => el('div.rm-ic.box.line', null, onlyHere(v.url) ? noLan() : qr(v.url, 132), el('div.grow', null, el('div.gold', null, alone ? '友達をよぼう' : '友達をよぶ'), el('div.small', null, '同じWi-Fiのスマホのカメラで読みとるか、合言葉で入れます'), el('div.rm-mid', null, r.code), btn('大きく出す', inviteSheet, { cls: 'small', snd: 'ui_drawer' })))); }); else redraw(inv, 0, () => null);
          while (cards.length < r.seats.length) { const e = el('div'); cards.push(e); seats.append(e); }
          while (cards.length > r.seats.length) cards.pop().remove();
          seats.dataset.n = String(r.seats.length); seats.dataset.fmt = r.opt.fmt;
          r.seats.forEach((s, i) => redraw(cards[i], seatKey(s, r), () => seatCard(s, r)));
          redraw(rule, [r.opt, c.isHost, r.state], () => [el('span.rm-rw', null, ruleWords(r.opt).map(w => el('span', null, w))), el('span.gold.nowrap', null, c.isHost && r.state === 'lobby' ? '決まりを変える' : '決まりを見る')]);
          redraw(crowd, [r.people.map(p => [p.id, p.name, p.on, p.seat < 0, p.hit, p.tv]), r.queue, r.host, r.opt.mode, r.streak], () => crowdBox(r));
          this.log(); redraw(foot, [r.state, r.seats.map(s => [okSeat(s, r), s.ready, s.who && [s.who.id, s.who.name, s.who.on], s.cpu, !!s.team]), r.queue, r.host, r.opt.mode, r.games, StSave.d.use, (StDex.ensureTeam() || {}).name, !!c.session], () => footer(r));
        },
        log() {
          const L = talk.slice(-14), k = L.length + (L.length ? L[L.length - 1].text + talk.length : ''); if (k === logN) return; logN = k;
          const end = log.scrollHeight - log.scrollTop - log.clientHeight < 30;
          fill(log, el('h2.rm-h', null, 'さっきのコメント'), L.length ? L.map(m => el('div.rm-ln', { cls: m.sys ? 'sys' : m.own ? 'own' : '' }, m.name ? el('b', null, m.name) : null, el('span', null, m.text))) : el('p.small.dim', null, 'まだありません。最初のひとことをどうぞ'));
          if (end) log.scrollTop = log.scrollHeight;
        },
        tick() {
          /* 勝ち残りは、みんなが準備したら数えて始まる。始めるのは watch()（部屋主の画面） */
          const n = goAt ? clamp(Math.ceil((goAt - now()) / 1000), 0, COUNT) : -1;
          if (n === count) return;
          count = n; num.hidden = n < 0; num.textContent = n > 0 ? 'まもなく試合開始　' + n : '試合開始！'; if (n > 0) jingle('countdown');
        }
      };

      function crowdBox(r) {
        const rank = p => (p.tv ? 200 : !p.on ? 100 : r.queue.indexOf(p.id) + 1 || 99);     // 順番待ちが先、テレビと切れとる人は後ろ
        const L = r.people.filter(p => p.seat < 0).sort((x, y) => rank(x) - rank(y)), top = ranking(r), n = L.filter(p => p.on && !p.tv).length;
        return [el('h2.rm-h', null, '観客席　' + n + '人', el('span.small.dim', null, '　部屋ぜんぶで' + r.people.filter(p => p.on && !p.tv).length + '人')),
          el('div.rm-ps', null, L.length ? L.map(p => { const q = r.queue.indexOf(p.id), t = [p.id === r.host ? el('span.rm-hs', { title: '部屋主' }, '主') : null, el('span.cut', null, p.tv ? 'テレビ' : p.name), p.you ? el('span.small.gold.nowrap', null, 'あなた') : null, !p.on ? el('span.small.nowrap', null, '切断中') : q >= 0 ? el('span.small.gold.nowrap', null, q + 1 + '番目') : null];
            return p.you ? el('button.rm-p.you', { type: 'button', title: '名前を変える', on: { click: () => { ui('ui_drawer'); askName(); } } }, t) : el('span.rm-p', { cls: p.on ? '' : 'off' }, t); }) : el('p.small.dim', null, '席についていない人が、ここに座ります')),
          top.length ? el('div.rm-rank', null, el('span.small.dim', null, '予想の当たり'), top.map(p => el('span.nowrap', null, el('b.gold.num', null, top.filter(x => x.hit > p.hit).length + 1 + '位 '), p.name, el('span.dim', null, ' ' + p.hit + '回')))) : null,
          c.seat >= 0 ? el('p.small.dim', null, 'あなたの名前　', el('button.rm-link', { type: 'button', on: { click: () => { ui('ui_drawer'); askName(); } } }, c.name + '（変える）')) : null];
      }

      /* 下の帯。いま押せばよいもの1つを金色にして、足りんものは字で言う */
      function footer(r) {
        const i = c.seat, me = i >= 0 ? r.seats[i] : null, host = c.isHost, king = r.opt.mode === 'king', L = lacks(r).filter(Boolean), team = StDex.ensureTeam(), hollow = r.seats.every(s => !s.who && s.cpu == null), empty = r.seats.filter(s => !s.who && s.cpu == null).length, q = r.queue.indexOf(c.id);
        const note = t => el('p.small.center.rm-note', { cls: L.length && host ? 'warn' : '' }, t), hostName = (r.people.find(p => p.id === r.host) || {}).name || '部屋主';
        const teamB = btn('チーム', chooseTeam, { sub: team ? team.name : '', aria: '使うチームをえらぶ', snd: 'ui_drawer' });
        if (r.state === 'battle') return [note('試合中です'), c.session ? btn('試合の画面へ', () => enter(c.session), { cls: 'main big wide' }) : null];
        if (r.state === 'result') return [note(host ? '試合が終わりました。準備ができたら、次へ進みましょう' : hostName + 'さんが次へ進めるのを待っています'), el('div.rm-fb', null, me ? teamB : null, host ? btn('次の試合へ', () => c.again(), { cls: 'main big grow', snd: 'ui_order' }) : null)];
        const start = btn('試合開始', () => c.start(), { cls: 'main big grow', disabled: L.length > 0, snd: 'ui_order' });
        const ready = !me ? null : me.ready ? btn('準備をやめる', () => c.ready(false), { cls: 'ghost' }) : btn('準備OK！', () => { offer(); c.ready(true); }, { cls: 'main big grow', snd: 'ui_order' });
        const fillNote = empty ? '空いている席には、CPU（' + CPU_JP[1] + '）が入ります' : '全員の準備ができました';
        if (host) {
          const auto = king && r.games > 0 && me;
          if (hollow) return [note('対戦するなら、席にすわってください。CPUどうしの試合を、みんなで見ることもできます'), el('div.rm-fb', null, btn('CPU戦を見る', () => c.start(), { cls: 'ghost', snd: 'ui_order' }), btn('席にすわる', () => c.sit(r.seats[0].id), { cls: 'main big grow', snd: 'ui_pick' }))];
          return [note(L.length ? L.join('。') : auto && !me.ready ? '全員が「準備OK」を押すと、ひとりでに始まります' : fillNote),
            el('div.rm-fb', null, me ? teamB : king ? lineB(q) : null, auto ? ready : null, auto && !me.ready ? null : start)];
        }
        if (me) return [note(!me.ready ? 'チームを決めて、「準備OK」を押してください' : L.length ? L.join('。') : hostName + 'さんが始めるのを待っています'), el('div.rm-fb', null, teamB, ready)];
        const seat = r.seats.find(s => !s.who && s.cpu == null);
        if (king) return [note(q >= 0 ? q + 1 + '番目に並んでいます。席が空くと、自動ですわります' : '並ぶと、負けた人と交代で席につけます'), el('div.rm-fb', null, seat && !r.queue.length ? btn('席にすわる', () => c.sit(seat.id), { cls: 'main big grow', snd: 'ui_pick' }) : lineB(q, true))];
        return [note(seat ? '席が空いています。見るだけなら、このままコメントで盛り上げましょう' : '席はうまっています。コメントで盛り上げましょう'), seat ? el('div.rm-fb', null, btn('席にすわる', () => c.sit(seat.id), { cls: 'main big grow', snd: 'ui_pick' })) : null];
      }
      function lineB(q, big) { return btn(q >= 0 ? '列からぬける' : '順番にならぶ', () => c.queue(q < 0), { cls: (q >= 0 ? 'ghost' : big ? 'main' : 'cool') + (big ? ' big grow' : ''), snd: 'ui_pick' }); }
    }

    /* ============================================================
       大きい画面（?tv=1）。出しっぱなしで、だれも触らん
       ============================================================ */
    function wallView() {
      const dcv = el('canvas.rm-dm', { 'aria-hidden': 'true' }), run = el('div.tv-run', { hidden: true }), ttl = el('b.tv-t', null, '四皇スタジアム'), rule = el('div.tv-rule'), clock = el('span.num.rm-left', { hidden: true }), cd = el('span.tv-c');
      const qrBox = el('section.tv-qr'), seats = el('div.tv-seats'), side = el('section.tv-side'), hint = el('div.tv-hint'), cards = [];
      const top = el('div.tv-top', null, ttl, cd, clock, el('span.grow'), rule), low = el('div.tv-low', null, qrBox, seats, side), body = [el('div.tv-sky', null, run), low, hint], main = el('div.rm-main', null, body);
      const sound = el('div.tv-snd', null, '音を出すには、画面を1回押してください');
      return {
        nodes: [hall.cv, dcv, net1.el, top, main, sound], main, body, dcv, say: null, inp: null, sound,
        fit() { root.dataset.lay = box.clientWidth < box.clientHeight ? 'tall' : 'wide'; hall.fit(); if (dm) dm.resize(); },
        left(sec) { clock.textContent = 'のこり' + Math.ceil(sec) + '秒'; clock.classList.toggle('hurry', sec <= 5); },
        bar(r) { const p = r.state === 'pick'; clock.hidden = !p; root.classList.toggle('pick', p); ttl.textContent = p ? '見せ合い中　だれを出す？' : '四皇スタジアム'; fill(cd, '合言葉 ', el('b', null, r.code)); redraw(rule, r.opt, () => ruleWords(r.opt).slice(0, 4).map(w => el('span', null, w))); },
        paint(r) {
          const st = streakOf(r), n = r.people.filter(p => p.on && !p.tv).length; run.hidden = !st; run.textContent = st;
          invite(r.code, v => { if (!dead) redraw(qrBox, [v.url], () => [onlyHere(v.url) ? noLan() : qr(v.url, Math.min(560, innerHeight * 0.34)), el('div.tv-qt', null, el('div', null, 'スマホのカメラで', el('br'), '読みとって参加'), el('div.tv-cl', null, '合言葉'), el('div.tv-code', null, r.code), el('div.tv-url', null, new URL(v.url).host))]); });
          while (cards.length < r.seats.length) { const e = el('div'); cards.push(e); seats.append(e); }
          while (cards.length > r.seats.length) cards.pop().remove();
          seats.dataset.n = String(r.seats.length);
          r.seats.forEach((s, i) => redraw(cards[i], seatKey(s, r), () => seatCard(s, r, true)));
          redraw(side, [r.people.map(p => [p.name, p.on, p.seat < 0, p.hit, p.tv]), r.queue], () => {
            const L = crowdOf(r), top5 = ranking(r), line1 = r.queue.map(id => r.people.find(p => p.id === id)).filter(Boolean);
            return [line1.length ? [el('h2', null, '順番待ち'), el('div.tv-ps', null, line1.slice(0, 6).map((p, i) => el('span', null, el('b.gold.num', null, i + 1 + ' '), p.name)))] : null,
              el('h2', null, '観客席　' + L.length + '人'), el('div.tv-ps', null, L.length ? L.slice(0, 18).map(p => el('span', null, p.name)) : el('span.dim', null, 'あなたの席が空いています'), L.length > 18 ? el('span.dim', null, 'ほか' + (L.length - 18) + '人') : null),
              top5.length ? [el('h2', null, '予想の当たり'), el('div.tv-ps', null, top5.map(p => el('span', null, el('b.gold.num', null, top5.filter(x => x.hit > p.hit).length + 1 + '位 '), p.name, el('span.dim', null, ' ' + p.hit + '回'))))] : null];
          });
          const L = lacks(r); hint.textContent = !n ? 'QRコードを読みとった人が、この部屋に入ってきます。最初の人が部屋主になります' : r.state === 'result' ? '結果が出ました。次の試合を待っています' : autoGo(r) ? '全員の準備ができました。まもなく始まります' : L.length ? L.join('。') : r.seats.some(s => s.who) ? '部屋主が「試合開始」を押すと、ここに試合が映ります' : 'スマホで「すわる」を押すと、対戦に出られます';
        },
        log() {}, tick() {}
      };
    }

    /* 映しっぱなしの画面が、とちゅうで暗くならんように（使えるブラウザだけ） */
    function awake() { if (!tv || wake || !navigator.wakeLock || document.hidden) return; wake = 1; navigator.wakeLock.request('screen').then(w => { wake = w; if (dead) w.release(); else w.addEventListener('release', () => { wake = null; }); }, () => { wake = 1; }); }

    V.fit(); swapDm(V.dcv); paint(); awake();
    if (c.room && c.room.state === 'pick') table();
    let slow = 0;
    return {
      get hall() { return hall; }, get dm() { return dm; }, get board() { return B; },
      tick(dt) {
        const r = c.room;
        if (tvWait > 0 && c.online) { tvWait -= dt; if (tvWait <= 0) paint(); }
        if (r) { const show = !B; if (show || tv) { hall.update(dt); if (show || !root.classList.contains('pick')) hall.draw(); } }
        if (B) { ticking(); if (board.au && c.picking) for (const x of board.au.lineup('think', { foes: board.foes, mine: board.mine }, dt)) dm.push(x.c, x.after); }
        else V.tick();
        if (dm) { dm.update(dt); dm.draw(); }
        net1.tick();
        if ((slow += dt) > 1) { slow = 0; address(); if (tv) { awake(); if (soundOff && StSound.unlocked) { soundOff = false; V.sound.hidden = true; } } if (c.status === 'stopped' && panel.hidden) paint(); }
      },
      onResize() { V.fit(); if (c.room && !B) V.paint(c.room); },
      onBack() { ask(); return true; },
      onKey(e) { if (B) { B.key(e); if (B.el.querySelector('.pk-card.mine')) return; } if (e.key === 'Enter' && V.inp && document.activeElement === document.body) { e.preventDefault(); V.inp.focus(); } },
      unmount() { dead = true; for (const f of offs) f(); if (dm) dm.clear(); if (wake && wake.release) wake.release().catch(() => {}); if (!moving && line && !line.room && !want) hang(); }
    };
  }

  css('room', `
    .rm-scr{background:#0a1024;} .rm-scr p,.rm-ic .small,.rm-sm,.rm-hero-t span,.tv-hint{text-wrap:balance;word-break:auto-phrase;}
    .rm-h{display:flex;align-items:baseline;font-size:15px;color:var(--gold);letter-spacing:1px;margin:0 0 5px;}
    .rm-warn{color:#ffb27f;}
    .rm-fl{color:var(--gold);font-size:14px;letter-spacing:1px;margin:0 3px 3px;}
    .rm-f{display:block;}
    .rm-net{display:flex;align-items:center;gap:8px;min-height:44px;padding:3px 12px;background:#5a3405;color:#fff;font-size:14px;}
    .rm-net .btn{min-height:36px;}
    .rm-hs{flex:none;padding:0 4px;background:var(--gold);color:#2c1a00;font-size:12px;line-height:18px;}
    .rm-qr{flex:none;margin:0 auto;}
    .picks{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));gap:8px;} .pick{height:44px;border:0;cursor:pointer;box-shadow:inset 0 0 0 2px #02040c;} .pick.on{outline:3px solid var(--gold);outline-offset:2px;}
    .stamps{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;} .stamp{min-height:44px;padding:4px 2px;border:0;background:#131c3a;font-size:14px;cursor:pointer;box-shadow:inset 0 2px 0 rgba(255,255,255,.12),inset 0 -3px 0 rgba(0,0,0,.35);} .stamp:active{transform:translateY(2px);filter:brightness(1.5);}
    .pal{display:block;width:20px;height:20px;box-shadow:0 0 0 2px #02040c;}

    /* ---- 入口 ---- */
    .rm-gate{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding-bottom:calc(22px + var(--safe-b));}
    .rm-load{padding:60px 20px;}
    .rm-hero{position:relative;height:clamp(110px,22vh,230px);overflow:hidden;border-bottom:3px solid #02040c;background:#070b18;}
    .rm-hero .rm-cv{width:100%;height:100%;object-fit:cover;object-position:50% 14%;}
    .rm-hero-t{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;align-items:center;padding:26px 12px 9px;text-align:center;background:linear-gradient(transparent,rgba(4,7,18,.88) 58%);}
    .rm-hero-t b{font-weight:400;font-size:clamp(19px,2.6vw,26px);letter-spacing:1px;text-shadow:0 2px 0 #02040c;}
    .rm-door{display:grid;gap:16px;max-width:920px;margin:0 auto;padding:14px 14px 0;}
    .rm-c1,.rm-c2{display:flex;flex-direction:column;gap:9px;min-width:0;}
    .rm-c1 .btn.big{margin-top:5px;}
    .rm-cr{display:flex;align-items:stretch;gap:10px;}
    .rm-code{position:relative;flex:1 1 auto;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin:var(--px);max-width:360px;}
    .rm-code i{display:flex;align-items:center;justify-content:center;height:62px;background:#0a1024;font-style:normal;font-size:38px;line-height:1;color:var(--gold);box-shadow:0 -3px 0 0 var(--line),0 3px 0 0 var(--line),-3px 0 0 0 var(--line),3px 0 0 0 var(--line);}
    .rm-code i.now{box-shadow:0 -3px 0 0 var(--gold),0 3px 0 0 var(--gold),-3px 0 0 0 var(--gold),3px 0 0 0 var(--gold);background:#141d40;}
    .rm-code.bad i{box-shadow:0 -3px 0 0 var(--hot),0 3px 0 0 var(--hot),-3px 0 0 0 var(--hot),3px 0 0 0 var(--hot);}
    .rm-code input[type=text]{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;background:transparent;color:transparent;caret-color:transparent;box-shadow:none;outline:none;font-size:38px;letter-spacing:40px;cursor:text;}
    .rm-code input::selection{background:transparent;}
    .rm-cr .btn{min-width:74px;}
    .rm-rooms{display:flex;flex-direction:column;gap:9px;} .rm-rooms:empty{display:none;}
    .rm-row{display:flex;align-items:center;gap:12px;width:calc(100% - 6px);min-height:54px;margin:var(--px);padding:5px 12px;border:0;background:var(--panel);text-align:left;cursor:pointer;box-shadow:0 -3px 0 0 var(--line),0 3px 0 0 var(--line),-3px 0 0 0 var(--line),3px 0 0 0 var(--line);}
    .rm-row:hover{filter:brightness(1.15);} .rm-row:active{transform:translateY(2px);} .rm-row:disabled{opacity:.5;}
    .rm-row .small{display:block;} .rm-rc{font-weight:400;font-size:23px;letter-spacing:2px;color:var(--gold);}
    @media (min-width:760px){.rm-door{grid-template-columns:1fr 1fr;gap:20px 34px;padding-top:22px;} .rm-rooms,.rm-c3{grid-column:1/-1;} .rm-c3 .btn{max-width:440px;margin:0 auto;display:flex;}}
    @media (max-height:460px){.rm-hero{height:84px;} .rm-hero-t .small{display:none;}}

    /* ---- サーバーの起こし方 ---- */
    .rm-guide{max-width:1080px;margin:0 auto;padding:14px 14px 0;display:flex;flex-direction:column;gap:14px;}
    .rm-steps{display:grid;gap:13px;}
    .rm-step{display:grid;grid-template-columns:120px minmax(0,1fr);gap:12px;align-items:start;margin:var(--px);padding:10px;background:var(--panel);box-shadow:0 -3px 0 0 var(--line),0 3px 0 0 var(--line),-3px 0 0 0 var(--line),3px 0 0 0 var(--line);}
    .rm-px{width:100%;height:auto;box-shadow:0 0 0 2px #02040c;}
    .rm-st{display:flex;flex-direction:column;gap:7px;min-width:0;font-size:15px;}
    .rm-st h2{display:flex;align-items:center;gap:8px;font-size:17px;line-height:1.35;color:var(--gold);}
    .rm-st h2 b{flex:none;width:26px;height:26px;font-weight:400;line-height:25px;text-align:center;background:var(--gold);color:#2c1a00;}
    .rm-ur{display:flex;align-items:center;gap:8px;} .rm-ur code{flex:1 1 auto;min-width:0;padding:8px 10px;background:#02040c;color:#4fd06a;font:inherit;white-space:nowrap;} .rm-ur input[type=text]{flex:1 1 auto;width:auto;min-width:0;font-size:14px;} .rm-ur .btn{flex:none;min-height:44px;}
    .rm-alt{max-width:560px;width:100%;margin:4px auto 0;} .rm-alt .rm-h{justify-content:center;}
    @media (min-width:900px){.rm-steps{grid-template-columns:repeat(3,1fr);gap:18px;} .rm-step{grid-template-columns:1fr;align-content:start;} .rm-guide{padding-top:22px;gap:18px;}}
    @media (max-width:380px){.rm-step{grid-template-columns:90px minmax(0,1fr);}}

    /* ---- 部屋（手もと） ---- */
    .rm{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;position:relative;}
    .rm-main{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;}
    .rm:not(.in) .rm-main{visibility:hidden;}
    .rm-cd{display:flex;align-items:baseline;gap:8px;min-height:44px;padding:0 6px;border:0;background:none;cursor:pointer;} .rm-cd b{font-weight:400;font-size:26px;line-height:44px;letter-spacing:4px;color:var(--gold);}
    .rm-left{font-size:20px;color:var(--gold);} .rm-left.hurry{color:var(--hot);}
    .rm-stage{position:relative;flex:none;height:var(--sh);overflow:hidden;background:#070b18;}
    .rm-stage .rm-cv{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 100%;}
    .rm-dm{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}
    .rm-run{position:absolute;left:0;right:0;bottom:0;padding:2px 10px;background:rgba(74,44,2,.86);color:var(--gold);text-align:center;font-size:14px;}
    .rm-count{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:8px 20px;background:rgba(2,4,12,.86);box-shadow:0 0 0 3px var(--gold);color:var(--gold);font-size:20px;white-space:nowrap;}
    .rm-say{flex:none;display:flex;align-items:center;gap:4px;padding:5px 6px;background:#0b1230;border-top:3px solid #02040c;border-bottom:3px solid #02040c;}
    .rm-say .btn,.rm .bar .btn,.rm-ic .btn{min-height:44px;} .rm-say .btn{flex:none;} .rm-sa .btn,.rm .bar .btn{min-width:46px;}
    .rm-low{display:none;}
    .rm-list{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:12px;padding:10px 10px 16px;}
    .rm-list>*{flex:none;} .rm-in:empty{display:none;}
    .rm-ic{display:flex;align-items:center;gap:14px;padding:10px 12px;} .rm-ic .rm-qr{margin:0;} .rm-mid{font-size:30px;line-height:1.35;letter-spacing:6px;color:var(--gold);}
    .rm-seats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;} .rm-seats[data-fmt=tag]{grid-auto-flow:column;grid-template-rows:auto auto;}
    .rm-seats>div{display:flex;min-width:0;}
    .rm-s{--b:#02040c;position:relative;flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:5px;margin:var(--px);padding:6px 7px 5px;background:linear-gradient(160deg,color-mix(in srgb,var(--d) 62%,#0c1430),#0f1734 74%);box-shadow:0 -3px 0 0 var(--b),0 3px 0 0 var(--b),-3px 0 0 0 var(--b),3px 0 0 0 var(--b),inset 0 3px 0 0 var(--s);}
    .rm-s.mine{--b:var(--gold);} .rm-s.off{filter:saturate(.45) brightness(.8);} .rm-s.empty{background:#0c1430;}
    .rm-sh{display:flex;align-items:center;gap:6px;min-height:26px;padding-top:3px;} .rm-sc{display:flex;align-items:center;gap:6px;min-height:22px;white-space:nowrap;} .rm-sc .chip{padding:0 6px 1px;}
    .rm-sd{flex:none;min-width:22px;padding:0 4px;font-weight:400;font-size:14px;line-height:21px;text-align:center;background:var(--s);color:#0a1024;}
    .rm-sn{flex:1 1 0;font-size:15px;} .rm-s.empty .rm-sn{color:var(--dim);}
    .rm-sf{display:flex;justify-content:center;gap:2px;min-height:48px;align-items:flex-end;} .rm-sf .mon{flex:0 1 56px;min-width:0;width:auto!important;height:auto!important;max-width:56px;aspect-ratio:1;}
    .rm-sf.six{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 2px;} .rm-sf.six .mon{max-width:56px;width:100%!important;margin:0 auto;}
    .rm-sm{display:flex;align-items:center;justify-content:center;min-height:48px;text-align:center;color:var(--dim);line-height:1.45;}
    .rm-sa{display:flex;gap:6px;margin-top:auto;} .rm-sa:empty{display:none;} .rm-sa .btn{min-height:44px;padding-left:8px;padding-right:8px;}
    .rm-rule{display:flex;align-items:center;gap:10px;width:calc(100% - 6px);min-height:48px;margin:var(--px);padding:6px 10px;border:0;background:var(--panel);text-align:left;cursor:pointer;box-shadow:0 -3px 0 0 #02040c,0 3px 0 0 #02040c,-3px 0 0 0 #02040c,3px 0 0 0 #02040c,inset 0 2px 0 rgba(255,255,255,.1);}
    .rm-rule:hover{filter:brightness(1.15);} .rm-rule .gold{font-size:14px;} .rm-rw{flex:1 1 0;display:flex;flex-wrap:wrap;gap:0 12px;font-size:14px;line-height:1.5;}
    .rm-ps{display:flex;flex-wrap:wrap;gap:6px;}
    .rm-p{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-height:30px;padding:2px 9px;border:0;background:var(--panel);font-size:14px;line-height:1.4;box-shadow:inset 0 0 0 2px #02040c;} button.rm-p{min-height:44px;cursor:pointer;background:#2b3b74;box-shadow:inset 0 0 0 2px var(--gold);} .rm-p.off{opacity:.55;}
    .rm-rank{display:flex;flex-wrap:wrap;gap:2px 14px;margin-top:8px;font-size:14px;} .rm-rank b{font-weight:400;}
    .rm-link{min-height:44px;padding:0 4px;border:0;background:none;color:var(--text);text-decoration:underline;cursor:pointer;}
    .rm-ln{font-size:14px;line-height:1.55;overflow-wrap:anywhere;} .rm-ln b{font-weight:400;color:var(--dim);margin-right:9px;} .rm-ln.own b{color:var(--gold);} .rm-ln.sys{color:var(--gold);}
    .rm-foot{flex:none;padding:5px 8px calc(7px + var(--safe-b));background:#0b1230;border-top:3px solid #02040c;}
    .rm-note{padding:0 4px 3px;} .rm-note.warn{color:#ffb27f;}
    .rm-fb{display:flex;gap:6px;max-width:640px;margin:0 auto;} .rm-fb .btn{min-width:0;} .rm-fb .btn>span{min-width:0;} .rm-fb .sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:110px;}
    .rm-foot>.btn.wide{display:flex;max-width:640px;margin:3px auto;}
    .rm-panel{position:absolute;inset:56px 0 0;z-index:12;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(7,11,24,.9);}
    .rm-pn{width:100%;max-width:460px;display:flex;flex-direction:column;gap:12px;text-align:center;} .rm-pn h2{margin:0;font-size:19px;line-height:1.5;} .rm-pa{display:flex;flex-direction:column;gap:9px;}
    .rm-main>.pk{flex:1 1 auto;min-height:0;}

    /* 小さい窓（よこ向きのスマホ）：左に会場、右に席 */
    .rm[data-lay=flat] .rm-main{display:grid;grid-template:minmax(0,1fr) auto auto/minmax(0,.82fr) minmax(0,1fr);}
    .rm[data-lay=flat] .rm-stage{grid-area:1/1;height:auto;} .rm[data-lay=flat] .rm-say{grid-area:2/1/4/2;} .rm[data-lay=flat] .rm-list{grid-area:1/2;} .rm[data-lay=flat] .rm-foot{grid-area:2/2/4/3;border-left:3px solid #02040c;}
    .rm[data-lay=flat] .bar{min-height:48px;padding-top:2px;padding-bottom:2px;} .rm[data-lay=flat] .rm-panel{top:48px;}
    .rm[data-lay=flat] .rm-main:has(>.pk),.rm[data-lay=wide] .rm-main:has(>.pk){display:flex;}
    /* PC：左に会場とコメント、右に席と決まり */
    .rm[data-lay=wide] .rm-main{display:grid;grid-template:auto auto minmax(0,1fr) auto/minmax(0,1.22fr) minmax(400px,1fr);width:100%;max-width:1480px;margin:0 auto;}
    .rm[data-lay=wide] .rm-stage{grid-area:1/1;height:min(52vh,34vw);} .rm[data-lay=wide] .rm-say{grid-area:2/1;}
    .rm[data-lay=wide] .rm-low{grid-area:3/1/5/2;display:grid;grid-template-columns:1fr 1fr;min-height:0;} .rm-low>*{min-height:0;overflow-y:auto;padding:10px 12px;} .rm-low>.rm-log{border-left:3px solid #02040c;}
    .rm[data-lay=wide] .rm-list{grid-area:1/2/4/3;padding:12px 14px;gap:16px;border-left:3px solid #02040c;} .rm[data-lay=wide] .rm-foot{grid-area:4/2;border-left:3px solid #02040c;padding:8px 12px 12px;}
    .rm[data-lay=wide] .rm-seats{gap:14px;} .rm[data-lay=wide] .rm-s{padding:8px 10px;gap:7px;} .rm[data-lay=wide] .rm-sf{min-height:60px;} .rm[data-lay=wide] .rm-sf .mon{flex-basis:72px;max-width:72px;} .rm[data-lay=wide] .rm-sn{font-size:18px;}
    @media (min-width:600px){.rm-sf .mon{flex-basis:72px;max-width:72px;} .rm-sf.six .mon{max-width:72px;}}
    .rm-main>.pk+.rm-say{border-bottom:0;padding-bottom:calc(5px + var(--safe-b));}
    @media (max-width:380px){.rm-say .btn{padding-left:8px;padding-right:8px;} .rm-list{padding-left:7px;padding-right:7px;} .rm-seats{gap:8px;} .rm-fb .btn.big{font-size:18px;padding-left:12px;padding-right:12px;} .rm-ic{gap:10px;padding:8px;}}

    /* ---- 決まりの窓 ---- */
    .rm-rules{display:flex;flex-direction:column;gap:13px;} .rm-rules .rm-f>.small{margin:5px 3px 0;}
    .rm-rs .seg button{min-height:44px;} .rm-rules [inert]{opacity:.72;cursor:default;}
    .rm-lock{padding:7px 12px;background:#0a1024;color:var(--gold);text-align:center;}
    .rm-ks{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:9px;margin:var(--px);} .rm-k{min-height:44px;padding:4px 6px;border:0;background:#0a1024;color:var(--dim);font-size:14px;cursor:pointer;box-shadow:0 -3px 0 0 var(--line),0 3px 0 0 var(--line),-3px 0 0 0 var(--line),3px 0 0 0 var(--line);} .rm-k.on{background:var(--gold);color:#2c1a00;}
    .rm-lv{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;} .rm-lv .btn{padding-left:4px;padding-right:4px;}
    .rm-big{font-size:44px;line-height:1.2;letter-spacing:10px;text-indent:10px;color:var(--gold);}
    .rm-inv{gap:12px;} .rm-tvn{margin-top:4px;padding-top:10px;border-top:2px solid #02040c;}

    /* ---- テレビ。3m 先のソファから読む大きさ ---- */
    .rm-tvs{background:#050813;}
    .rm.tv{font-size:clamp(15px,2.15vh,34px);line-height:1.4;overflow:hidden;}
    .rm.tv>.rm-cv{position:absolute;left:0;right:0;top:2.6em;width:100%;height:100%;object-fit:cover;object-position:50% 0;} .rm.tv>*{position:relative;} .rm.tv>.rm-dm{position:absolute;z-index:3;} .rm.tv.pick>.rm-cv,.rm.tv.pick>.rm-dm{visibility:hidden;}
    .rm.tv .rm-net{position:absolute;left:0;right:0;top:0;z-index:20;justify-content:center;font-size:1em;}
    .tv-top{z-index:4;display:flex;align-items:center;gap:1.2em;flex:none;padding:.5em 1.2em;background:rgba(5,8,19,.82);border-bottom:3px solid #02040c;} .tv-t{font-weight:400;font-size:1.35em;color:var(--gold);letter-spacing:.1em;white-space:nowrap;}
    .tv-c b{font-weight:400;font-size:1.35em;color:var(--gold);letter-spacing:.14em;} .rm.tv:not(.pick) .tv-c{display:none;} .tv-top .rm-left{font-size:1.4em;}
    .tv-rule{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:0 1.2em;font-size:.9em;}
    .tv-sky{flex:1 1 0;min-height:0;position:relative;} .tv-run{position:absolute;left:50%;bottom:.5em;transform:translateX(-50%);padding:.15em 1em;background:rgba(74,44,2,.92);box-shadow:0 0 0 3px var(--gold);color:var(--gold);font-size:1.5em;white-space:nowrap;}
    .tv-low{flex:none;z-index:4;display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,.46fr);gap:1em;padding:1em 1.2em .6em;background:linear-gradient(transparent,rgba(5,8,19,.86) 9%);}
    .tv-qr{display:flex;align-items:center;gap:1em;padding:.8em;background:#0c1430;box-shadow:0 0 0 3px var(--gold);} .tv-qt{text-align:center;} .tv-cl{margin-top:.7em;color:var(--dim);} .tv-code{font-size:3.3em;line-height:1.15;letter-spacing:.1em;text-indent:.1em;color:var(--gold);} .tv-url{font-size:.78em;color:var(--dim);}
    .tv-seats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.7em;align-content:stretch;} .tv-seats>div{display:flex;min-width:0;} .rm.tv .rm-s{padding:.55em .7em;justify-content:center;} 
    .rm.tv .rm-sn{font-size:1.2em;} .rm.tv .rm-sd,.rm.tv .rm-hs{font-size:.95em;line-height:1.5;padding:0 .4em;} .rm.tv .rm-s .chip{font-size:.85em;padding:.1em .6em;} .rm.tv .rm-sm{font-size:.95em;min-height:3em;}
    .rm.tv .rm-sf{min-height:0;} .rm.tv .rm-sf .mon{flex-basis:7vh;max-width:11vh;flex-grow:1;} .tv-seats[data-n="4"] .rm-sf .mon{max-width:7.5vh;} .tv-seats[data-n="4"] .rm-sf.six{grid-template-columns:repeat(6,minmax(0,1fr));} .tv-seats[data-n="4"] .rm-sf.six .mon{max-width:5vh;} .rm.tv .rm-sc{justify-content:center;font-size:.95em;gap:.6em;} .rm.tv .rm-sc .small{font-size:1em;} .rm.tv .rm-sh{justify-content:center;} .rm.tv .rm-sn{flex:0 1 auto;}
    .tv-side{display:flex;flex-direction:column;gap:.25em;min-width:0;max-height:38vh;overflow:hidden;padding:.6em .8em;background:rgba(12,20,48,.92);box-shadow:0 0 0 3px #02040c;} .tv-side h2{font-size:1em;color:var(--gold);} .tv-ps{display:flex;flex-wrap:wrap;gap:0 1em;} .tv-ps b{font-weight:400;}
    .tv-hint{flex:none;z-index:4;padding:.35em 1em .6em;text-align:center;font-size:1.1em;background:rgba(5,8,19,.86);}
    .tv-snd{position:absolute!important;right:1em;top:4.2em;z-index:6;padding:.3em .9em;background:rgba(5,8,19,.86);color:var(--dim);font-size:.85em;}
    .rm.tv .rm-panel{inset:0;} .rm.tv .rm-pn{max-width:30em;} .rm.tv .rm-pn h2{font-size:1.4em;}
    .rm.tv .rm-main:has(>.pk){z-index:4;} .rm.tv[data-lay=wide] .rm-main{display:flex;max-width:none;}
    .rm.tv[data-lay=tall] .tv-low{grid-template-columns:1fr;} .rm.tv[data-lay=tall]{font-size:clamp(14px,2.4vw,30px);} .rm.tv[data-lay=tall] .tv-qr{justify-content:center;} .rm.tv[data-lay=tall] .tv-rule{display:none;}
  `);

  return { screens: { multi, room } };
})();

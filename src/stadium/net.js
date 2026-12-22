/* ============================================================
   四皇スタジアム：みんなで遊ぶ時の線（docs/設計_四皇スタジアム.md §5.11・§6）

   審判はサーバー。ここがするのは、頼みごとを送ることと、届いた物を対戦画面の「試合の口」の形で渡すことだけ。

   スマホの線はしょっちゅう切れる（画面を消した・別のアプリを見た・Wi-Fi のすき間）。
   切れるのは普通のことやけん、黙ってつなぎ直して、席と試合へ戻す。そのための約束:
     - 本人の証は token。sessionStorage に置く（タブごとに別の人になれる。1台で2人ぶん開いて試せる）
     - 届いた番号 n を覚えとって、戻る時に言う。サーバーは足りん分だけくれる
     - 出した手は、結果が来るまで覚えとく。送る途中で切れとったら、戻った時にもう1回出す

     const c = StNet.open();  c.hello('にーくら');  c.join('H7KT');
     c.on('room', r => …);  c.on('match', session => StApp.go('battle', { session }));
   ============================================================ */
const StNet = (() => {
  const VER = 1, KEY = 'shioumon_arena_token';
  const WAITS = [500, 1000, 2000, 4000, 8000];         // つなぎ直すまで。続けて失敗するほど間をあける
  const T = {                                          // ミリ秒
    hand: 8000,                                        // つないでから返事が来るまで待つ長さ
    quiet: 12000, pong: 8000,                          // これだけ静かなら「おる？」と聞く／聞いてから待つ長さ
    wake: 3000,                                        // 画面が戻った直後は短く見切る（寝とるあいだに切れとることが多い）
    hold: 5000,                                        // 切れとるあいだの頼みごとを、つながるまで預かる長さ
    calm: 10000                                        // これだけ続いたら、つなぎ直しの間隔を最初に戻す
  };
  const HEAVY = 1.9e6, PIC = 60 * 1024;                // 1通の上限2MBの手前／これより重い写真は送る前に縮める
  const now = () => performance.now();
  const onWeb = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
  const hidden = () => typeof document !== 'undefined' && !!document.hidden;

  /* ---------- この画面はどこから来たか ---------- */
  /* → {ok, name, ver, urls:[スマホで開ける住所…], …} ／ サーバーから配られとらんなら null */
  let asked = null, known = null;
  function info() {
    if (!onWeb()) return Promise.resolve(null);
    if (!asked) asked = fetch('./arena/info', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(x => (x && x.ok === true ? x : null)).catch(() => null)
      .then(x => { if (x) known = x; else asked = null; return x; });
    return asked;
  }
  /* 友達に見せる住所（QRにする）。localhost のまま見せると、読んだスマホは自分自身を開こうとする */
  async function invite(code, o) {
    asked = null;                                      // 聞き直す。Wi-Fi をつなぎ替えると住所が変わる
    const i = await info() || known, self = /^(localhost|127\.|\[::1\])/.test(location.hostname);
    return (self && i && i.urls[0] || location.origin + '/') + '?room=' + code + (o && o.tv ? '&tv=1' : '');
  }

  /* ---------- 本人の証 ---------- */
  let memo = '';                                       // sessionStorage が使えん環境（プライベート等）の控え
  const token = {
    get() { try { return sessionStorage.getItem(KEY) || memo; } catch (e) { return memo; } },
    set(v) { memo = v; try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch (e) { /* 控えがある */ } }
  };
  /* 「タブを複製」すると証まで写って、2つのタブが同じ人になろうとして蹴り合う。
     先に開いとるタブが居らんか声をかけて、居ったら新しい人として入る。
     読み直しただけなら前の自分はもう居らんけん、待つのは短くてよい */
  const reloaded = () => { try { return performance.getEntriesByType('navigation')[0].type === 'reload'; } catch (e) { return false; } };
  function channel(mine) {
    if (typeof BroadcastChannel === 'undefined') return { claim: () => Promise.resolve(), close() {} };
    const ch = new BroadcastChannel(KEY);
    let wait = null;
    ch.onmessage = e => {
      const m = e.data || {};
      if (m.ask && mine() === m.ask) ch.postMessage({ used: m.ask });
      if (m.used && wait && wait.t === m.used) { token.set(''); wait.ok(); }
    };
    return {
      async claim() {
        const t = token.get();
        if (!t) return;
        /* 目覚ましを2回に分ける。画面を作っとる最中で固まっとると、返事より先に目覚ましが鳴ってしまうけん */
        await new Promise(ok => { wait = { t, ok }; ch.postMessage({ ask: t }); setTimeout(() => setTimeout(ok, 60), reloaded() ? 60 : 500); });
        wait = null;
      },
      close() { ch.close(); }
    };
  }

  /* ---------- 送る前に軽くする ---------- */
  const picture = src => new Promise(ok => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src; });
  async function shrink(uri, px) {
    const im = await picture(uri);
    if (!im || !im.naturalWidth) return uri;
    const k = Math.min(1, px / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
    g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/webp', 0.92);
    return out.length < uri.length ? out : uri;
  }
  /* 試合では手前でも100px少ししか使わん。大きい写真は、見た目が変わらん所まで縮めて送る。元のデータには触らん */
  async function pack(mons, say) {
    const L = mons.map(m => ({ ...m, look: { ...m.look, images: { ...(m.look && m.look.images) } } })), size = () => JSON.stringify(L).length;
    const slim = async (over, px) => { for (const m of L) for (const k in m.look.images) if (m.look.images[k].length > over) m.look.images[k] = await shrink(m.look.images[k], px); };
    if (typeof document !== 'undefined' && document.createElement) { await slim(PIC, 192); if (size() > HEAVY) await slim(8 * 1024, 128); }
    const cut = [];
    while (size() > HEAVY) {
      const m = L.filter(x => x.look.cry && x.look.cry.data).sort((a, b) => b.look.cry.data.length - a.look.cry.data.length)[0];
      if (!m) return null;
      m.look = { ...m.look, cry: { ...m.look.cry, data: null } }; cut.push(m.name);
    }
    if (cut.length) say('データが大きいため、' + cut.join('、') + ' の鳴き声は省いて送りました');
    return L;
  }

  /* ============================================================
     線
     ============================================================ */
  let live = null;
  function open() { return live || (live = connect()); }

  function connect() {
    /* 0. 状態 */
    const B = StLocal.bus(), faces = new Map(), looks = new Map();
    let ws = null, up = false, dead = false, stopped = '', armed = false, ever = false, link = 0;   // armed: 証の確かめが済んだ／link: 何本目の線か
    let tries = 0, upAt = 0, heard = 0, probe = 0, slow = 0, told = false, dueAt = 0;
    let handT = 0, retryT = 0, probeT = 0;
    let id = null, name = '', typed = '', room = null, rooms = [], cur = null;             // name: サーバーが決めた名前（かぶると番号が付く）／typed: 本人が打った名前
    let picking = null, mind = null;                                                       // picking: いまの見せ合い／mind: そこで「この順で出す」と決めた物
    let want = null, tv = false, left = null, strayed = false;                             // want: 入っとるつもりの部屋／left: 出たつもりの部屋／strayed: 名簿から消えとって、入り直しよる最中
    let held = [], job = Promise.resolve();

    const tabs = channel(() => (dead || stopped ? '' : token.get()));
    const beat = setInterval(() => { if (up && !probe && now() - heard > T.quiet) ask(T.pong); }, 3000);
    /* 画面が戻ってきた。線があやしければすぐ確かめ、無ければ待たずにつなぐ */
    const wake = () => { if (hidden() || dead || stopped) return; if (up) ask(now() - heard > 2000 ? T.wake : T.pong, true); else if (!ws) { tries = 0; dial(); } };
    const HOOKS = [];
    if (typeof document !== 'undefined') HOOKS.push([document, 'visibilitychange']);
    if (typeof window !== 'undefined') HOOKS.push([window, 'pageshow'], [window, 'online'], [window, 'focus']);
    for (const [on, k] of HOOKS) on.addEventListener(k, wake);

    const both = (k, v) => { B.emit(k, v); if (cur) cur._emit(k, v); };
    const oops = (code, msg, more) => both('err', { ...more, code, msg });

    /* ---------- つなぐ・切れる ---------- */
    function dial() {
      clearTimeout(retryT); retryT = 0; dueAt = 0;
      if (dead || stopped || ws || !armed) return;
      let s;
      try { s = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/arena'); }
      catch (e) { lost(0); return; }
      ws = s; link++; probe = 0;
      handT = setTimeout(() => { if (ws === s && !up) cut(); }, T.hand);
      s.onopen = () => { if (ws === s) raw({ t: 'hello', ver: VER, token: token.get() || undefined, name: typed || undefined, ...(cur && { g: cur.g, n: cur._got() }) }); };
      s.onmessage = e => {
        if (ws !== s) return;
        heard = now(); probe = 0; clearTimeout(probeT);
        let m;
        try { m = JSON.parse(e.data); } catch (x) { return; }
        const fn = TAKE[m.t];
        if (fn) try { fn(m); } catch (x) { console.error('[通信] ' + m.t, x); }
      };
      s.onclose = e => { if (ws === s) lost(e.code, e.reason); };
      s.onerror = () => {};                            // すぐあとに必ず close が来る
    }
    const raw = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
    /* 死んどる線は、閉じても「閉じた」がなかなか返ってこん。待たずに見限って次へ行く */
    function cut() { const s = ws; if (!s) return; ws = null; s.onmessage = s.onclose = s.onopen = null; try { s.close(); } catch (e) { /* もう閉じとる */ } lost(0); }
    function ask(ms, here) { probe = now(); raw({ t: 'ping', c: link, here }); clearTimeout(probeT); probeT = setTimeout(() => { if (probe) { slow = Math.min(4, slow + 1); cut(); } }, ms + slow * 4000); }

    function lost(code, reason) {
      ws = null; clearTimeout(handT); clearTimeout(probeT); probe = 0;
      const was = up; up = false;
      if (dead) return;
      if (code === 4001) {
        stopped = '別の画面で開かれたため、この画面の通信を止めました';
        both('close', { msg: stopped, stopped: true }); return;
      }
      if (was && now() - upAt > T.calm) { tries = 0; slow = 0; }
      if (code === 1008) tries = WAITS.length;
      const ms = WAITS[Math.min(tries++, WAITS.length - 1)];
      dueAt = now() + ms; retryT = setTimeout(dial, ms);
      if (was || !told) { told = true; both('close', { msg: code === 1001 ? 'サーバーが閉じられました。もう一度立ち上がるのを待っています…' : was ? '通信が切れました。つなぎ直しています…' : 'サーバーに届きません。つなぎ直しています…' }); }
      B.emit('retry', { in: ms / 1000, tries });
    }

    const NOW = new Set(['cheer', 'seen', 'join', 'leave']);       // 預からんもの。出入りは want と left が覚えとる
    /* 頼みごと。切れとるあいだは少しだけ預かって、つながったら出す。長く切れとったら「送れんかった」と言う
       （何分も前に押したボタンが、忘れたころに効くほうがこわい） */
    function post(m) {
      if (up) { raw(m); return; }
      if (dead || NOW.has(m.t)) return;
      const h = { m, t: 0 };
      if (ever) h.t = setTimeout(() => { held = held.filter(x => x !== h); oops('offline', '通信が切れていて送れませんでした', { re: m.t }); }, T.hold);
      held.push(h);
    }

    /* ---------- 届いた物 ---------- */
    /* 札に顔を付けて、StKit.icon() にそのまま渡せる形にする。同じ顔には同じ look を使い回す（変えると、部屋が動くたびに絵を読み直す） */
    function dress(x) {
      const uri = faces.get(x.pic), k = (x.art || '') + '|' + (uri ? x.pic : '');
      if (!looks.has(k)) looks.set(k, { images: uri ? { normal: uri } : {}, art: x.art || null });
      x.look = looks.get(k);
      return x;
    }
    /* 残り秒は、いつ読んでも今の値になるようにしておく（画面は毎コマ読むだけでよい） */
    const clock = (x, sec) => { const end = now() + sec * 1000; Object.defineProperty(x, 'left', { configurable: true, enumerable: true, get: () => Math.max(0, (end - now()) / 1000) }); };

    const TAKE = {
      welcome(m) {
        id = m.id; name = m.name; token.set(m.token);
        if (up) { B.emit('name', name); return; }      // 名前を変えただけ。線はそのまま
        clearTimeout(handT);
        up = true; upAt = now(); told = false;
        if (m.ver !== VER) oops('ver', 'サーバーとゲーム画面の版がちがいます。ページを開きなおしてください');
        const mail = held; held = []; for (const h of mail) clearTimeout(h.t);
        strayed = !m.room && !!room;                                                   // 長く切れて名簿から消えた・サーバーが立て直された
        if (m.room && m.room === left) raw({ t: 'leave' });                            // 切れとるあいだに「出る」を押しとった
        else if (want && m.room !== want) raw({ t: 'join', code: want, tv });         // 観客として入り直す
        left = null;
        for (const h of mail) raw(h.m);
        const back = ever; ever = true;
        if (cur) cur._back();
        both('open', { back });
      },
      rooms(m) { rooms = m.list; B.emit('rooms', rooms); },
      pics(m) { for (const k in m.list) faces.set(k, m.list[k]); },
      room(m) {
        if (m.code === left) return;                   // 「出る」を押したのと行き違いになった知らせ
        for (const s of m.seats) { if (s.who) s.who.you = s.who.id === id; (s.team || []).forEach(dress); }
        for (const p of m.people) p.you = p.id === id;
        room = m; want = m.code; strayed = false;
        if (m.state !== 'pick') picking = null;
        if (cur && (m.state === 'lobby' || m.state === 'pick')) cur._end('切れているあいだに、試合が終わっていました');
        B.emit('room', room); both('people', room.people);
      },
      /* 見せ合い。札は StUIPick.board() にそのまま渡せる形にする。
         つなぎ直した時にも同じ卓が届くけど、そこで「新しい卓が来た」と言うたら、画面が作り直されて選びかけが消える。
         いまの卓に書き足して、だれが決まったかだけ言い直す */
      pick(m) {
        if (!room) return;
        const again = !!picking && picking.g === m.g, p = again ? picking : m;
        if (again) { for (const s of p.seats) s.done = m.seats[s.seat].done; p.order = m.order; }
        else {
          for (const s of m.seats) for (const x of s.mons) Object.assign(dress(x), { hid: true, moves: [] });
          (m.mine || []).forEach(dress);
          picking = m; mind = null;
        }
        clock(p, m.left);
        if (mind && p.mine && String(p.order) !== String(mind)) raw({ t: 'pick', order: p.order = mind });     // 決めた順が届いとらん（選び直しも）＝送る途中で線が切れとった
        if (again) B.emit('picked', { seats: p.seats.filter(s => s.done).map(s => s.seat), left: p.left }); else B.emit('pick', p);
      },
      picked(m) {
        if (!picking) return;
        for (const s of picking.seats) s.done = m.seats.includes(s.seat);
        clock(picking, m.left);
        B.emit('picked', m);
      },
      match(m) {
        if (!room) return;                             // もう部屋を出た
        if (!m.pack) { if (cur && cur.g === m.g) cur._sync(m); return; }
        const L = m.pack.looks, put = d => { d.look = L[d.look]; };                    // 絵は1か所にまとめて届く。元の形へ戻す
        m.pack.mons.forEach(put); for (const s of m.pack.seats) (s.roster || []).forEach(put); delete m.pack.looks;
        if (cur) cur._end();
        cur = session(m);
        B.emit('match', cur);
      },
      me(m) { if (cur) { cur.me.splice(0, 9, ...m.me); both('me', { me: cur.me }); } },
      batch(m) { if (cur) cur._batch(m); B.emit('batch', m); },
      wait(m) { if (cur) cur._wait(m); B.emit('wait', m); },
      bets(m) { if (cur) cur._keep('bets', m); B.emit('bets', m); },
      cheer(m) {
        for (const [by, side] of m.more || []) both('cheer', { side, n: m.n, by });
        if (cur) cur._keep('cheer', { side: m.side, n: m.n, by: m.by }); B.emit('cheer', { side: m.side, n: m.n, by: m.by });
      },
      result(m) { if (cur) cur._result(m); B.emit('result', m); },
      say(m) { m.own = !!m.id && m.id === id; both('say', m); },
      err(m) {
        if (m.re === 'join') {                         // 入れんかった。もとの部屋に居るままなら、そのまま
          if (strayed) {
            strayed = false; if (m.code === 'no_room') m.msg = 'つないでいた部屋は、もうありません';
            if (cur) cur._end(m.msg);
            room = null; cur = null; B.emit('room', null);
          }
          want = room ? room.code : null;
        }
        if (m.re === 'pick' && picking) picking.order = mind = null;                   // 通らんかった。まだ決めとらん扱いにもどす
        if ((m.re === 'cmd' || m.re === 'undo') && m.code === 'slow' && cur) cur._slow();
        both('err', m);
      },
      pong() {}
    };

    /* ============================================================
       試合の口（形は local.js と同じ）
       ============================================================ */
    function session(m) {
      const E = StLocal.bus(), sent = {}, kept = {};
      let got = m.n, shown = 0, on = false, over = null, said = false, box = [], wait = null, waitAt = 0, gone = false, slowT = 0;

      const S = {
        kind: 'net', g: m.g, pack: m.pack, view: m.view, n: m.n, me: m.me, info: m.info, live: m.live, on: E.on,
        get room() { return room; },
        look: () => ({ view: S.view, pack: S.pack }),
        /* 残り秒。wait を取りこぼしても、ここを見ればいつでも分かる */
        get left() { return wait && wait.left != null ? Math.max(0, wait.left - (now() - waitAt) / 1000) : null; },

        /* 画面の用意ができた。溜めとった分を流す。画面を作り直した時は、もう1回呼んでよい（その時は live になっとる） */
        start() {
          on = true; said = false;
          for (const b of box.splice(0)) deliver(b);
          for (const k in kept) E.emit(k, kept[k]);
          if (room) E.emit('people', room.people);
          if (wait) E.emit('wait', { seats: wait.seats, left: S.left });
        },
        submit(seat, cmd) {
          if (gone || over || S.view.phase === 'over') return { ok: false, msg: '試合はもう終わっています' };
          if (!S.me.includes(seat)) return { ok: false, msg: 'この席は、もう動かせません' };
          const r = StEngine.check(S.view, seat, cmd);          // 審判はサーバー。ここでは、明らかに通らん手を先に教えるだけ
          if (!r.ok) return { ok: false, msg: r.msg };
          sent[seat] = { n: S.n, cmd: r.cmd, link };
          if (up) raw({ t: 'cmd', n: S.n, seat, cmd: r.cmd });
          return { ok: true, msg: '' };
        },
        undo(seat) {
          const x = sent[seat];
          if (!x || x.n !== S.n || over) return false;
          delete sent[seat]; if (up) raw({ t: 'undo', n: S.n, seat });
          return true;
        },
        seen(n) { if (n > shown) { shown = n; if (n === got && !gone) post({ t: 'seen', n }); } finish(); },
        giveUp(seat) { if (!over && !gone) post({ t: 'giveup', seat }); },
        say: c.say, cheer(side) { if (!gone) c.cheer(side); }, bet(side) { if (!gone) c.bet(side); },
        hold() {}, close() { E.clear(); },

        /* ここから下は線の側だけが使う */
        _emit: E.emit, _got: () => got,
        _batch(b) {
          if (b.n <= got) return;                      // つなぎ直した時の重なり
          got = b.n; wait = null;
          if (on) deliver(b);
          else if (S.live) apply(b);                   // 途中から来た人は、画面ができるまで「いま」を追いかけるだけでよい
          else { box.push(b); if (box.length > 2) { for (const x of box.splice(0)) apply(x); S.live = true; } }   // 用意に手間取って置いていかれた。途中参加と同じ扱いにする
          /* 画面が隠れとると演出は進まん。みんなを待たせんように、見たことにして先へ */
          if (hidden()) post({ t: 'seen', n: b.n });
        },
        /* 寝とるあいだに何ターンも進んどった。演出は飛ばして、いまの盤面だけ渡す */
        _sync(x) {
          got = x.n; wait = null; box = [];
          S.me.splice(0, 9, ...x.me);
          const b = { n: x.n, ev: [], view: x.view, think: null, fresh: x.fresh, sync: true };
          if (on) deliver(b); else { apply(b); S.live = true; }
        },
        _wait(w) {
          wait = w; waitAt = now();
          for (const s of w.seats) if (sent[s] && sent[s].n === w.n && sent[s].link !== link) again(s);      // 出したはずの手がサーバーに無い＝送る途中で線が切れとった
          if (on) E.emit('wait', { seats: w.seats, left: w.left });
        },
        /* 「決める」「やめる」を連打しすぎて断られた。ひと呼吸おいて、いま画面に出とるとおりに言い直す */
        _slow() {
          clearTimeout(slowT);
          slowT = setTimeout(() => { if (up && !over && !gone) for (const s of S.me) if (sent[s] && sent[s].n === S.n) again(s); else raw({ t: 'undo', n: S.n, seat: s }); }, 1000);
        },
        _keep(k, v) { kept[k] = v; if (on) E.emit(k, v); },
        _result(r) { over = r; finish(); },
        _back() { if (shown === got && got) post({ t: 'seen', n: got }); },
        /* もうこの試合は無い。結果まで届いとるなら、画面は最後まで見せてよい（部屋主が先に「部屋へもどる」を押しただけ）。
           届いとらんなら、切れとるあいだに終わっとった。続きは永久に来んけん、そう言う */
        _end(why) {
          if (gone) return;
          gone = true; wait = null;
          if (why && !over) { E.emit('close', { msg: why, gone: true }); B.emit('gone', { session: S, msg: why }); }
        }
      };
      function again(s) { const x = sent[s]; x.link = link; raw({ t: 'cmd', n: x.n, seat: +s, cmd: x.cmd }); }
      /* 新しく見えた技を持ち物へ書き足してから渡す（書き足さんと、画面が絵を描けん） */
      function apply(b) { S.n = b.n; S.view = b.view; StMatch.reveal(S.pack, b.fresh); }
      function deliver(b) { apply(b); E.emit('batch', b); S.live = true; }
      /* 最後の演出を見終わって、結果も届いとったら終わり。隠しとった手の内を足して、リプレイの形にして渡す */
      function finish() {
        if (!on || said || !over || shown < over.n) return;
        said = true;
        const full = { ...S.pack, mons: S.pack.mons.map((d, i) => ({ ...over.mons[i], look: d.look })) };
        E.emit('over', { replay: StLocal.fromPack(full, over), result: over });
      }
      return S;
    }

    /* ============================================================
       部屋の画面が使う口
       ============================================================ */
    const c = {
      on: B.on,
      get id() { return id; }, get name() { return name; }, get room() { return room; }, get rooms() { return rooms; }, get online() { return up; },
      /* 'online' ／ 'connecting' つなぎよる ／ 'retry' 切れて次を待ちよる ／ 'stopped' 別の画面へ移った ／ 'closed' */
      get status() { return dead ? 'closed' : stopped ? 'stopped' : up ? 'online' : ws ? 'connecting' : 'retry'; },
      get retryIn() { return dueAt ? Math.max(0, (dueAt - now()) / 1000) : 0; },
      get session() { return cur && room && (room.state === 'battle' || room.state === 'result') ? cur : null; },
      get picking() { return room ? picking : null; },                                 // 見せ合いの最中だけ
      get seat() { return room ? room.seats.findIndex(s => s.who && s.who.id === id) : -1; },
      get isHost() { return !!room && room.host === id; },

      hello(n) { n = String(n == null ? '' : n); if (n === typed) return; typed = n; if (up) raw({ t: 'hello', name: n }); },
      make(opt, o) { left = null; want = null; tv = !!(o && o.tv); post({ t: 'make', opt, tv }); },
      join(code, o) { left = null; want = String(code || '').toUpperCase(); tv = !!(o && o.tv); post({ t: 'join', code: want, tv }); },
      leave() { left = room ? room.code : want; want = null; room = null; picking = null; if (cur) cur._end(); cur = null; post({ t: 'leave' }); B.emit('room', null); },

      sit(seat) { post({ t: 'sit', seat }); }, stand() { post({ t: 'stand' }); }, queue(on) { post({ t: 'queue', on: on !== false }); },
      /* 使う四皇モンを渡す。重い写真は縮めてから送るけん、少し後になる。続けて ready() を呼んでも順番は守る */
      team(mons) {
        job = job.then(() => pack(mons.filter(Boolean), t => oops('heavy', t))).then(L => {
          if (!L) { oops('heavy', 'データが大きすぎて送れませんでした。写真か鳴き声を軽くしてください'); return false; }
          post({ t: 'team', mons: L }); return true;
        }).catch(e => { console.error('[通信] 四皇モン', e); oops('heavy', '四皇モンを送れませんでした'); return false; });
        return job;
      },
      ready(on) { job.then(() => post({ t: 'ready', on: on !== false })); },
      opt(o) { post({ t: 'opt', opt: o }); }, cpu(seat, level) { post({ t: 'cpu', seat, level: level == null ? null : level }); }, kick(who) { post({ t: 'kick', id: who }); },
      start() { job.then(() => post({ t: 'start' })); }, again() { post({ t: 'again' }); },
      /* 見せ合いで、出す子を順番に。全員がそろうまでは選び直せる。切れとったら、つながった時に pick() が出し直す */
      pick(order) { if (!picking || !picking.mine) return; picking.order = mind = order.slice(); if (up) raw({ t: 'pick', order: mind }); },
      say(x) { post({ t: 'say', text: x.text, color: x.color, size: x.size, pos: x.pos, stamp: x.stamp }); },
      cheer(side) { post({ t: 'cheer', side }); }, bet(side) { post({ t: 'bet', side }); },

      /* 「この画面で続ける」。別の画面に取られた線を取り返す */
      retry() { stopped = ''; tries = 0; if (!ws) dial(); },
      close() {
        if (dead) return;
        dead = true; up = false; if (live === c) live = null;
        clearInterval(beat); clearTimeout(handT); clearTimeout(retryT); clearTimeout(probeT);
        for (const h of held) clearTimeout(h.t);
        for (const [on, k] of HOOKS) on.removeEventListener(k, wake);
        const s = ws; ws = null; if (s) { s.onclose = s.onmessage = s.onopen = null; try { s.close(1000); } catch (e) { /* もう閉じとる */ } }
        tabs.close(); B.clear();
      }
    };
    tabs.claim().then(() => { armed = true; dial(); });
    return c;
  }

  return { info, invite, open, get current() { return live; }, VER };
})();

/* ============================================================
   四皇スタジアム：チーム編成（docs/設計_四皇スタジアム.md §5.10）

   画面は1枚だけ。上に「舞台に並んだ6体」、下（PCなら右）に「四皇モンの一覧」。
   くわしい中身・技えらび・読み込みは全部、上に重ねるシートで出す。
   画面を分けて行き来させると「何番目に入れとったか」を見失うけん、
   並びの見える舞台は、一覧をどれだけ下っても上に残しとく。

   編成に持つのは「だれ（key）」と「育て方」と「技の指定」だけ。能力も絵も毎回 StDex から引く。
   直したらその場で保存する。保存ボタンは無い（押し忘れて消えるのが一番つらい）。

   並びは  1 小物 / 2 出し入れ / 3 診断 / 4 見た目の部品 / 5 舞台の絵 /
           6 技えらび / 7 くわしく / 8 読み込み / 9 画面 / 10 チームを選ぶ / 11 CSS
   ============================================================ */
const StUITeam = (() => {
  const { el, put, fill, btn, arm, seg, sheet, toast, ui, icon, waitOf, catOf, priOf } = StKit;
  const { STAT, STAT_JP, RANGE_JP, BEATS, FORMATS, RULE, STYLES, clamp } = StCfg;
  const SIZE = 6, NAME_MAX = 12;
  const TRIO = ['melee', 'remote', 'ranged'];               // 三すくみの並び（左が右に勝つ。端はつながっとる）

  /* ============================================================
     1. 小物
     ============================================================ */
  const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dpr = () => Math.max(1, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  const cut = (s, n) => Array.from(s).slice(0, n).join('');
  const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
  const tint = (t, a) => 'rgba(' + hexRGB(TYPES[t] || '#667799').join() + ',' + a + ')';
  /* 探す時の文字あわせ。「ろっつぉ」でも「ロッツォ」でも、全角の数字でも当たるようにする */
  const norm = s => String(s).normalize('NFKC').toLowerCase().replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s+/g, '');

  /* 壊れた個体が1体混ざっただけで一覧ごと出んくなるのは困る。読めん子は「居らん子」と同じ扱いにする */
  function defOf(slot) {
    try { return grown(StDex.build(slot)); } catch (e) { console.warn('[編成] 読めない個体', slot && slot.key, e); return null; }
  }
  /* def.stats は育てる前のまま（コストを数える元やけん）。そのまま見せると「速攻にしたのに素早さが変わらん」になる。
     この画面で見せる・比べる数字は、ぜんぶ試合に出る時の値にそろえる。もう乗せた印に style は空にして、
     何を乗せたかは grew に持つ（style を残すと、StKit がもう1回乗せて倍になる）。この写しはファイルの外へ出さん。
     絵は育てる前の子の物を使い回す（押すたびに写真を読み直して、ちらつかんように） */
  const raisedDefs = new WeakMap();
  function grown(d) {
    if (!d || !d.style) return d;
    if (!raisedDefs.has(d)) raisedDefs.set(d, { ...d, stats: StParty.raised(d.stats, d.style), style: '', grew: d.style, look: (StDex.build({ key: d.uid, moves: [] }) || d).look });
    return raisedDefs.get(d);
  }
  const plain = key => defOf({ key, moves: [] });
  const lostName = key => (/^rental:/.test(key) ? 'レンタルの子' : String(key).replace(/^[a-z]+:/, '').replace(/#\d+$/, '') || 'ななし');

  /* 開いとる画面とシートの描き直し。編成が変わったら全部に知らせる
     （くわしい画面で技を変えたのに、うしろの舞台が古いまま、を作らんため） */
  const views = new Set();
  function changed() { StSave.save(); for (const f of [...views]) f(); }

  /* ============================================================
     2. 出し入れ
     ============================================================ */
  const cur = () => StDex.ensureTeam();
  const memo = new Map();                                   // 外した子の枠。入れ直した時に、育て方と技がもどる
  /* 枠はまるごと写す。技のほかに何か増えても、複製や入れかえで落とさんように */
  const copyOf = m => ({ ...m, moves: m.moves.slice() }), slotFor = key => (memo.has(key) ? copyOf(memo.get(key)) : { key, style: '', moves: [] });
  const lots = new Map();                                   // おまかせを何回押したか（key → 回）

  /* 同じ名前では上書きせん。数字で終わる名前に続けて数字を付けると「チーム12」に見えるけん、間に線を入れる */
  function freeName(want, self) {
    const used = new Set(StSave.d.teams.filter(t => t !== self).map(t => t.name));
    if (!used.has(want)) return want;
    const base = want.replace(/-\d+$/, ''), bar = /[0-9０-９]$/.test(base) ? '-' : '';
    for (let n = 2; ; n++) { const tail = bar + n, s = cut(base, NAME_MAX - tail.length) + tail; if (!used.has(s)) return s; }
  }
  function newName() {
    const used = new Set(StSave.d.teams.map(t => t.name));
    for (let n = 1; ; n++) if (!used.has('チーム' + n)) return 'チーム' + n;
  }
  const full = () => StSave.d.teams.length >= StSave.TEAMS_MAX;
  const fullMsg = () => 'チームは' + StSave.TEAMS_MAX + 'つまでです。どれかを消すと、また作れます';

  const placeOf = key => cur().mons.findIndex(m => m.key === key);
  /* 入れる。入れられん時は、だまって何もせんのやのうて理由か次の道を出す */
  function join(key) {
    const t = cur(), x = StDex.get(key), at = placeOf(key);
    if (!x) return false;
    if (at >= 0) { toast('「' + x.name + '」はもう' + (at + 1) + '番目に入っています。同じ子は1チームに1体までです', 'bad'); return false; }
    if (t.mons.length >= SIZE) { swapSheet(key); return false; }
    t.mons.push(slotFor(key));
    ui('ui_pick'); changed();
    return true;
  }
  const keep = m => memo.set(m.key, copyOf(m));
  function leave(i) { const t = cur(), m = t.mons[i]; if (!m) return; keep(m); t.mons.splice(i, 1); ui('ui_swap'); changed(); }
  function swapIn(i, key) { const t = cur(); if (!t.mons[i] || placeOf(key) >= 0) return; keep(t.mons[i]); t.mons[i] = slotFor(key); ui('ui_swap'); changed(); }
  function shift(i, j) {
    const t = cur(); j = clamp(j, 0, t.mons.length - 1);
    if (i === j || !t.mons[i]) return i;
    t.mons.splice(j, 0, t.mons.splice(i, 1)[0]); ui('ui_swap'); changed();
    return j;
  }
  /* 制作ツールで保存し直すと、指しとった key だけが消えて、同じ名前の子は居る、ということが起きる */
  const twinOf = m => { const n = lostName(m.key), t = cur(); return StDex.list.find(x => x.name === n && !t.mons.some(o => o.key === x.key)) || null; };

  /* 空きを埋める。何組か引いてみて、三すくみの手と足の速さがそろった組を採る
     （ただのくじ引きやと「遠距離しか撃てん6体」みたいな、組んだ人がつまらん組が出る） */
  function luckyPick(k, seed) {
    const t = cur(), avoid = t.mons.map(m => m.key), have = t.mons.map(defOf).filter(Boolean);
    let best = [], bs = -1;
    for (let i = 0; i < 12; i++) {
      const got = StDex.random(k, (hash3(seed, i, 41) * 4294967295) >>> 0, { avoid }).filter((d, j, a) => a.findIndex(o => o.uid === d.uid) === j && !avoid.includes(d.uid));
      const all = have.concat(got), s = got.length * 4 + sum(TRIO, r => Math.min(3, all.filter(d => can(d, r)).length)) + (all.some(d => d.stats.spd >= 75) ? 2 : 0) + new Set(all.map(d => d.types[0])).size * 0.5;
      if (s > bs) { bs = s; best = got; }
    }
    return best.map(d => d.uid);
  }

  /* ============================================================
     3. 診断：点数は付けん。気づきを短い言葉で出すだけ
     ============================================================ */
  const attacks = d => d.moves.filter(m => catOf(m) !== 'support');
  const can = (d, r) => attacks(d).some(m => m.range === r);
  const names = (ds, n) => ds.slice(0, n || 2).map(d => d.name).join('・') + (ds.length > (n || 2) ? ' ほか' + (ds.length - (n || 2)) + '体' : '');

  /* fight＝1回の対戦に出す数（決まっとらん時は、いちばん基本のシングルで考える） */
  function advice(defs, fight) {
    const out = [], say = (ok, text) => out.push({ ok, text }), N = defs.length;
    if (!N) return out;
    const noHit = defs.filter(d => !attacks(d).length);
    if (noHit.length === N) { say(false, '攻撃の技が1つもありません。このままだと相手を倒せないので、攻撃の技を入れましょう'); return out; }
    if (noHit.length) say(false, names(noHit) + 'は、攻撃の技を持っていません');
    const miss = TRIO.filter(r => !defs.some(d => can(d, r)));
    if (!miss.length) say(true, '近接・遠隔・遠距離がそろっていて、どんな相手にも読み勝つ手があります');
    else for (const r of miss) say(false, RANGE_JP[r] + 'の技がありません。' + RANGE_JP[BEATS[r]] + 'の技に読み勝てないので、1つあると安心です');

    const slow = defs.filter(d => !noHit.includes(d) && !attacks(d).some(m => waitOf(m) === 0));
    if (slow.length) say(false, names(slow) + 'は、毎ターン撃てる技がありません。休みの間は次の手を読まれやすくなります');
    const heavy = defs.filter(d => !noHit.includes(d) && d.moves.filter(m => waitOf(m) >= 2).length >= 3 && !slow.includes(d));
    if (heavy.length) say(false, names(heavy) + 'は、重い技が多めです。休みは控えにいる間も進むので、交代でつなぐか、軽い技を足すと手が止まりません');

    const top = defs.slice().sort((a, b) => b.stats.spd - a.stats.spd)[0], fast = defs.filter(d => d.moves.some(m => priOf(m) > 0));
    const quick = STYLES.find(x => x.d.spd > 0 && !defs.some(d => d.grew === x.k));
    if (top.stats.spd < 60) say(!!fast.length, fast.length ? '足は遅めですが、' + names(fast) + 'に先制の技があります' : '足の速い子がいません。先制の技' + (quick ? 'か、育て方の「' + quick.label + '」があると' : 'が1つあると') + '、先に動けます');
    else if (fast.length) say(true, names(fast) + 'は先制の技を持っています。遅い子でも先に動けます');

    /* 所持コストは「手持ち1体につき50」。強い子ばかり並べると、全員が倒れる前にチームの体力が先に尽きる
       （相手を倒せば少し戻るけん、必ず負けるとは言わん）。数えるのは、試合に出した子のぶんだけ */
    const go = Math.min(N, fight || FORMATS.single.mons), own = RULE.ownPerMon * go, cost = defs.map(d => d.cost).sort((a, b) => b - a).slice(0, go);
    let left = own, k = 0; while (k < go && left > 0) left -= cost[k++];
    if (go > 1 && k < go) say(false, (fight ? '' : 'シングルで') + 'コストの高い' + go + '体を出すと、' + k + '体目で負けることもあります（コストの合計' + sum(cost, x => x) + '／所持コスト' + own + '）');

    const wide = new Set(); for (const d of defs) for (const m of d.moves) { const e = StExtra.of(m.name); if (e && e.spread === 'all') wide.add(m.name); }
    if (wide.size) say(false, '「' + [...wide].join('」「') + '」は、ダブルとタッグでは味方にも当たります');
    return out;
  }

  /* ============================================================
     4. 見た目の部品
     ============================================================ */
  /* 小さく出す時は顔だけ。レンタルには 40ドットの顔がある（写真の子は全身のまま）。
     ちょうど何倍かならそのまま、半端な大きさなら、いったん大きく写してから縮める。
     じかに半端な倍率で広げると、ドットの太さがまだらになって汚い */
  function face(def, size) {
    let src = null;
    try { src = def && def.look.art && typeof StSprites !== 'undefined' && StSprites.icon ? StSprites.icon(def.look.art) : null; } catch (e) { src = null; }
    if (!src) return icon(def, size);
    const want = size * dpr(), near = Math.round(want / src.width), sharp = near >= 1 && Math.abs(want - near * src.width) <= want * 0.07;
    const k = sharp ? near : Math.ceil(want / src.width) + 1, big = mkCv(src.width * k, src.height * k), g = big.getContext('2d');
    g.imageSmoothingEnabled = false; g.drawImage(src, 0, 0, big.width, big.height);
    let c = big;
    if (!sharp) { c = mkCv(Math.round(want), Math.round(want)); const h = c.getContext('2d'); h.imageSmoothingQuality = 'high'; h.drawImage(big, 0, 0, c.width, c.height); }
    c.className = 'mon smooth'; c.style.width = c.style.height = size + 'px'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', def.name);
    return c;
  }
  /* 舞台の名札は2行まで。入らん名前は、うしろを残してまん中を縮める（かぶった時の番号は、うしろに付くけん） */
  function nameTag(e, name) {
    const a = Array.from(name); e.textContent = name;
    if (a.length > 7) for (let k = a.length - 4; k > 1 && e.scrollHeight > e.clientHeight + 3; k--) e.textContent = a.slice(0, k).join('') + '…' + a.slice(-3).join('');
  }
  const cell = (def, size, cls) => el('span.tm-face', { cls: cls || '', style: { width: size + 'px', height: size + 'px', background: def ? tint(def.types[0], 0.26) : '' } }, def ? face(def, size) : el('b', null, '？'));

  /* 三すくみ。数字は「その分類の技を持つ子の数」 */
  function trio(defs, o) {
    const n = r => defs.filter(d => can(d, r)).length;
    return el('span.tm-trio', { cls: o && o.cls || '', role: 'img', 'aria-label': TRIO.map(r => RANGE_JP[r] + n(r) + '体').join('、') },
      TRIO.map((r, i) => [StKit.rangeChip(r, { off: !n(r) }), el('b.num', { cls: n(r) ? '' : 'zero' }, String(n(r)))]));
  }

  /* 6つの能力を小さい棒で。形を見ただけで「速い子」「かたい子」が分かる */
  const bars = d => el('span.tm-bars', { role: 'img', 'aria-label': STAT.map(k => STAT_JP[k] + d.stats[k]).join('、') },
    STAT.map(k => el('i', { style: { height: Math.max(6, d.stats[k]) + '%', background: StKit.STAT_COL[k] } })));

  /* ほかの画面が使う「先頭 n 体の顔」。試合に出る顔ぶれと必ず同じものを出す（足りん分に入る助っ人も） */
  function strip(team, n, o) {
    o = o || {};
    const size = o.size || 40, mine = new Set((team ? team.mons : []).map(m => m.key));
    let defs = [];
    try { defs = StDex.teamDefs(team, n || 3); } catch (e) { console.warn('[編成] 顔を並べられない', e); }
    return el('span.tm-strip', null, defs.map(d => { const c = cell(d, size, mine.has(d.uid) ? '' : 'help'); c.title = d.name + (mine.has(d.uid) ? '' : '（助っ人）'); return c; }));
  }

  /* 文字で探す箱。× は文字がある時だけ出す */
  function finder(hint, name, fn) {
    const i = el('input', { type: 'text', placeholder: hint, 'aria-label': name, enterkeyhint: 'search', autocomplete: 'off', on: { input: () => put1(i.value), keydown: e => { if (e.key === 'Enter' && !e.isComposing) i.blur(); } } });
    const x = el('button.tm-x', { type: 'button', hidden: true, 'aria-label': 'さがす文字を消す', on: { click: () => { ui('ui_tab'); i.value = ''; put1(''); } } }, '×'), b = el('div.tm-word', null, i, x);
    const put1 = v => { x.hidden = !v; b.classList.toggle('has', !!v); fn(norm(v)); };
    b.clear = () => { i.value = ''; x.hidden = true; b.classList.remove('has'); };
    return b;
  }

  /* 絞りこみや並べ替えの札。押すと選択肢の窓が出て、選んだら札の文字が変わる */
  function picker(o) {
    const text = el('span.cut'), b = el('button.tm-pick', { type: 'button', on: { click: () => { ui('ui_drawer'); open(); } } }, text, el('i', null, '▼'));
    function paint() { const it = o.items().find(x => x.v === o.get()) || o.items()[0]; text.textContent = it.v === o.items()[0].v ? o.label : it.short || it.label; b.classList.toggle('on', it.v !== o.items()[0].v); b.setAttribute('aria-label', o.title + '：' + it.label); }
    function open() {
      const h = sheet({ title: o.title, cls: 'tm-s tm-one', body: el('div.tm-grid', { style: { '--n': o.cols || 3 } }, o.items().map(it =>
        el('button.tm-opt', { type: 'button', cls: it.v === o.get() ? 'on' : '', style: it.col ? { '--c': it.col } : null, on: { click: () => { ui('ui_pick'); h.close(); o.set(it.v); paint(); } } },
          el('span', null, it.label), it.note ? el('span.small.dim', null, it.note) : null))) });
    }
    b.paint = paint; paint();
    return b;
  }

  /* ============================================================
     5. 舞台の絵：ナイターの客席の前に、6つの足場
     ============================================================ */
  /* 客席を焼くのに 0.1〜0.3秒かかる。画面が出たあとに1回だけ焼いて、次からは使い回す */
  let night = null;
  function bakeNight() {
    if (night) return night;
    night = { cv: null, sc: null };
    try {
      const sc = new StScenery(), c = mkCv(400, 232), g = c.getContext('2d');
      sc.names = false; sc.set('night', 7); g.translate(8, 8); sc.draw(g);
      night = { cv: c, sc };
    } catch (e) { console.warn('[編成] 背景を描けない', e); }
    return night;
  }
  const FOOT = 40, PAD = 4;                                 // 足場の高さ（舞台の下から何px）と、左右の余白（端の子のしっぽが切れんように）
  function drawStage(cv, w, h, o) {
    const k = w > 470 ? 2 : 1, W = Math.min(400, Math.round(w / k)), H = Math.round(h / k), foot = H - Math.round(FOOT / k), pad = PAD / k, cw = (W - pad * 2) / SIZE, at = n => Math.round(pad + cw * n);
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    if (o.night.cv) g.drawImage(o.night.cv, Math.round((400 - W) / 2), (k > 1 ? 118 : 134) - foot, W, H, 0, 0, W, H);
    else { g.fillStyle = '#0c1532'; g.fillRect(0, 0, W, H); g.fillStyle = '#17483c'; g.fillRect(0, foot - Math.round(30 / k), W, H); }
    /* いつもの順で出る n 体をいちばん明るく、選べば出せる子はうっすら暗く、この対戦には連れていけん子は暗く */
    if (o.n) { g.fillStyle = 'rgba(4,7,22,.32)'; g.fillRect(at(o.n), 0, W, H); if (o.far < SIZE) { g.fillStyle = 'rgba(4,7,22,.5)'; g.fillRect(at(o.far), 0, W, H); } }
    for (let i = 0; i < SIZE; i++) {
      const x = at(i + 0.5), lit = i < o.count && (!o.n || i < o.n), rx = Math.min(26, Math.floor(cw / 2) - 3), ry = Math.max(4, Math.round(rx * 0.26));
      if (lit) for (const [r, a] of [[1, 0.10], [0.62, 0.10]]) fillPolyPx(g, [[x - 3, 0], [x + 3, 0], [x + rx * r, foot], [x - rx * r, foot]], 'rgba(255,238,180,' + a + ')');
      if (o.night.sc) { g.globalAlpha = i < o.count ? 1 : 0.55; o.night.sc.platform(g, x, foot, rx, ry, i === o.sel || (o.n && i < o.n) ? '#ffc83a' : undefined); g.globalAlpha = 1; }
      else { g.fillStyle = lit ? '#ffc83a' : '#33457a'; g.fillRect(x - rx, foot, rx * 2, 3); }
    }
    g.fillStyle = 'rgba(5,8,22,.74)'; g.fillRect(0, H - Math.round(31 / k), W, H);
    /* 形式ごとの区切り線。下の物差しの色とそろえて、線と言葉がつながって見えるように */
    for (const x of LINES) { g.fillStyle = o.n === x.n ? '#ffc83a' : x.col; for (let y = 0; y < H; y += 6) g.fillRect(at(x.n) - 1, y, 1, 3); }
  }

  /* 形式ごとの「先頭から何体」。同じ数の形式は1本にまとめる */
  const LINES = (() => {
    const by = {}; for (const f of Object.values(FORMATS)) (by[f.mons] = by[f.mons] || []).push(f.label);
    return Object.keys(by).map(Number).sort((a, b) => a - b).map((n, i) => ({ n, text: by[n].join('・'), col: ['#6fb2ff', '#ff9a5a', '#7fe08f', '#d9a0ff'][i % 4] }));
  })();
  /* 試合の前の見せ合い（docs §2.16）では、先頭から bring 体を見せて、その中から n 体を選んで出す。
     並びが決めるのは「いつもの順」やけん、枠の説明でも「必ず出る」とは言い切らん */
  function bring(n) {
    const f = Object.values(FORMATS).filter(x => x.mons === n);
    return f.length ? clamp(Math.max(...f.map(x => x.maxMons || 0)), n, SIZE) : SIZE;      // 部屋で決めた半端な数の時は、暗くせん（選べる子を「出られん」と見せるほうが悪い）
  }
  function role(i) {
    const f = Object.values(FORMATS), by = k => f.filter(x => x[k] > i), say = L => L.map(x => x.label).join('・'), on = by('mons'), may = by('maxMons');
    return on.length === f.length ? 'この順なら、どの形式でも出ます' : on.length ? 'この順なら、' + say(on) + 'で出ます' : may.length ? say(may) + 'の見せ合いで選べます' : 'いまの形式では出番がありません';
  }
  function ruler(n) {
    const L = LINES.map(x => ({ ...x, now: x.n === n }));
    if (n && !L.some(x => x.now)) L.push({ n, text: '今回の対戦', col: 'var(--gold)', now: true });
    return L.sort((a, b) => a.n - b.n).map(x => el('div', { cls: (x.now ? 'now' : '') + (x.n > 4 ? ' in' : ''), style: { '--n': x.n, '--c': x.now ? 'var(--gold)' : x.col } }, el('i'), el('span', null, x.text + 'は先頭' + x.n + '体')));
  }

  /* ============================================================
     6. 技えらび
     ============================================================ */
  /* 大技は、試合が始まってすぐには撃てん決まり。組む時に知らんと、本番で「なぜか押せん」になる */
  const LATE = RULE.bigFirst > 0 ? (RULE.bigFirst === 1 ? '試合の1ターン目は撃てません' : '試合のはじめの' + RULE.bigFirst + 'ターンは撃てません') : '';
  const late = m => (LATE && waitOf(m) >= RULE.bigWait ? el('span.tm-late.small', null, LATE) : null);
  const brief = m => (m.kind === 'support' ? '補助' : '威力' + Math.round(m.power)) + '・' + (waitOf(m) ? '休み' + waitOf(m) : '毎ターン');
  const FROM = { own: 'の技', builtin: 'はじめからある技', library: '技棚の技' };
  /* おまかせ。0回目は StParty の補完そのまま（指定を空にしとけば、制作ツールで技を足した時にも付いてくる）。
     続けて押したら別の組み合わせ。補完の種は名前から作られとるけん、名前に印を足すだけで違う答えが出る */
  function lot(key) {
    const s = cur().mons[placeOf(key)], d = plain(key);
    if (!s || !d) return;
    const k = lots.has(key) ? (lots.get(key) + 1) % 6 : s.moves.length ? 0 : 1, own = d.moves.filter(m => !m.auto);
    lots.set(key, k);
    s.moves = k ? StParty.autoFill({ name: d.name + '+' + k, types: d.types, stats: d.stats, per: d.per }, own.slice(0, own.length > 3 ? 2 : own.length)).map(m => m.id) : [];
    ui('ui_order'); changed();
    toast(k ? 'おまかせで4つ選びました。もう一度押すと、別の組み合わせになります' : 'この子のいつもの4つにしました。もう一度押すと、別の組み合わせになります', 'good');
  }

  /* 形のこわれた保存でも、はじめからある技と技棚の技は選べるようにする（だまって窓が開かん、が一番困る） */
  function poolOf(key) { try { return StDex.pool(key); } catch (e) { console.warn('[編成] 技の一覧', key, e); return StParty.pool(null); } }

  function pickMove(key, at) {
    const slot = () => cur().mons[placeOf(key)], def = () => defOf(slot());
    if (!slot() || !def()) return;
    const me = def(), pool = poolOf(key), f = { cat: 'all', type: null, wait: null, pri: null, text: '' };
    /* 押すたびに替わる物（今の4つ・分類）だけ上に貼りつける。ほかのしぼりこみは一覧といっしょに流す
       （全部貼りつけると、小さいスマホで技が2本しか見えん）。技棚は60本ある。タイプが合う技（威力が1.25倍）を先に出しておけば、たいてい上の方で決まる */
    const rank = x => (x.from === 'library' && !me.types.includes(x.move.type) ? 1 : 0);
    const list = pool.map((x, i) => ({ ...x, i })).sort((a, b) => ['own', 'builtin', 'library'].indexOf(a.from) - ['own', 'builtin', 'library'].indexOf(b.from) || rank(a) - rank(b) || a.i - b.i);

    const four = el('div.tm-four'), note = el('div.tm-did.small', { role: 'status' }), rows = el('div.tm-moves');
    const none = el('div.tm-none', { hidden: true }, el('p', null, '当てはまる技がありません'), btn('しぼりこみをやめる', () => { f.cat = 'all'; f.type = f.wait = f.pri = null; f.text = ''; word.clear(); cats.set('all'); for (const p of picks) p.paint(); sift(); }, { cls: 'small' }));
    const word = finder('技の名前で検索', '技の名前でさがす', v => { f.text = v; sift(); });
    const cats = seg([{ v: 'all', label: 'すべて' }].concat(TRIO.concat('support').map(r => ({ v: r, label: RANGE_JP[r] }))), 'all', v => { f.cat = v; sift(); });
    const opt = (k, title, label, items, cols) => picker({ title, label, cols, items: () => items, get: () => f[k], set: v => { f[k] = v; sift(); } });
    const kinds = TYPE_LIST.filter(t => list.some(x => x.move.type === t));
    const picks = [
      opt('type', '技のタイプ', 'タイプ', [{ v: null, label: 'すべて' }].concat(kinds.map(t => ({ v: t, label: t, col: TYPES[t] })))),
      opt('wait', '撃ったあとの休み', '休み', [{ v: null, label: 'すべて' }, { v: 0, label: '毎ターン撃てる', short: '毎ターン' }].concat([1, 2, 3].map(w => ({ v: w, label: w + 'ターン休み', short: w + '休み', note: LATE && w >= RULE.bigWait ? LATE : null }))), 1),
      opt('pri', '動く順番', '順番', [{ v: null, label: 'すべて' }, { v: 1, label: '先制', note: '素早さに関係なく先に動く' }, { v: 0, label: 'ふつう', note: '素早さの順' }, { v: -1, label: '後手', note: 'あとから動く大技' }], 1)
    ];

    const made = list.map(x => {
      const m = x.move, tag = el('span.tm-has.small');
      const e = el('button.tm-mv', { type: 'button', on: { click: () => choose(x) } }, StKit.moveInfo(m, { extra: catOf(m) !== 'support' && me.types.includes(m.type) ? el('span.tm-stab', { title: 'この子とタイプが同じ技は、威力が1.25倍' }, '一致') : null }), late(m), tag);
      return { x, e, tag, find: norm(m.name + ' ' + m.type) };
    });
    let was = '';
    for (const r of made) { if (r.x.from !== was) { was = r.x.from; r.head = el('h3.tm-h', null, was === 'own' ? me.name + FROM.own : FROM[was]); put(rows, r.head); } put(rows, r.e); }

    function sift() {
      let n = 0; const seen = {};
      for (const r of made) {
        const m = r.x.move, on = (f.cat === 'all' || catOf(m) === f.cat) && (f.type == null || m.type === f.type) && (f.wait == null || waitOf(m) === f.wait) && (f.pri == null || Math.sign(priOf(m)) === f.pri) && (!f.text || r.find.includes(f.text));
        r.e.hidden = !on; if (on) { n++; seen[r.x.from] = 1; }
      }
      for (const r of made) if (r.head) r.head.hidden = !seen[r.x.from];
      none.hidden = n > 0; if (rows.parentNode) rows.parentNode.scrollTop = 0;
    }
    function choose(x) {
      const ms = def().moves, has = ms.findIndex(m => m.name === x.move.name);
      if (has >= 0) { toast('「' + x.move.name + '」はもう' + (has + 1) + 'つ目に入っています。同じ技は2つ入りません', 'bad'); return; }
      const refs = ms.map(m => m.id), old = ms[at];
      refs[at] = x.ref; slot().moves = refs.filter(Boolean); lots.delete(key);
      ui('ui_pick'); changed();
      note.textContent = (old ? '「' + old.name + '」を' : '') + '「' + x.move.name + '」に変えました'; note.classList.add('on');
      const c = four.children[at]; if (c && c.animate && !calm()) c.animate([{ filter: 'brightness(2.2)' }, { filter: 'none' }], { duration: 260 });
    }
    function paint() {
      const d = def();
      if (!d) { h.close(); return; }
      fill(four, d.moves.map((m, i) => el('button.tm-now', { type: 'button', cls: i === at ? 'on' : '', 'aria-pressed': String(i === at), 'aria-label': (i + 1) + 'つ目 ' + m.name + (i === at ? '（入れかえる技）' : ''),
        on: { click: () => { at = i; ui('ui_tab'); note.classList.remove('on'); note.textContent = tip(); paint(); } } }, StKit.rangeChip(catOf(m)), el('span.tm-nw', null, el('span', null, m.name), el('span.small.dim', null, brief(m))))));
      for (const r of made) { const k = d.moves.findIndex(m => m.name === r.x.move.name); r.e.classList.toggle('has', k >= 0); r.tag.textContent = k >= 0 ? (k + 1) + 'つ目に入っています' : ''; }
    }
    const tip = () => '光っている技が、えらんだ技と入れかわります';
    note.textContent = tip();
    const h = sheet({ title: me.name + 'の技', cls: 'tm-s tm-picksheet', onClose: () => views.delete(paint), footer: [btn('おまかせで4つ', () => lot(key)), btn('できた', () => h.close(), { cls: 'main' })],
      body: [el('div.tm-ptop', null, four, note, cats), el('div.tm-plist', null, el('div.tm-picks', null, word, picks), rows, none)] });
    views.add(paint); paint(); sift();
    return h;
  }

  /* ============================================================
     7. くわしく（チームの子でも、一覧の子でも同じ窓）
     ============================================================ */
  function cry(def) {
    const c = def.look.cry, id = c && (c.data ? 'st:' + def.uid : c.id), go = () => SND.play(id, { vol: c.vol, rate: c.rate });
    try { if (c.data && !SND.custom[id]) SND.addCustom(id, def.name + 'の声', c.data).then(go, () => toast('鳴き声を鳴らせませんでした', 'bad')); else go(); }
    catch (e) { console.warn('[編成] 鳴き声', e); toast('鳴き声を鳴らせませんでした', 'bad'); }
  }

  /* 育て方。レベル上げやのうて、いつでもただで選び直せる1回押し。7つの効き目を先に全部見せとく
     （1つずつ押して確かめさせると、くらべるだけで手間になる）。押したら、すぐ上の棒が動く */
  const ONE = { atk: '攻', def: '防', hp: '体', spd: '速', eva: '避', int: '賢' };
  function growBox(slot, pick) {
    const now = StParty.styleOf(slot.style);
    return el('div.tm-grow', null,
      el('div.tm-gh', null, el('h3', null, '育て方'), el('span.small.dim', null, '相手には見えません。いつでも変えられます')),
      el('div.tm-gs', { role: 'radiogroup', 'aria-label': '育て方' }, STYLES.map(x => el('button.tm-g', { type: 'button', role: 'radio', cls: x === now ? 'on' : '', 'aria-checked': String(x === now), 'aria-label': x.label + '。' + x.note, on: { click: () => { if (x !== now) pick(x.k); } } },
        el('span', null, x.label), el('span.tm-gd', null, Object.keys(x.d).map(k => el('i', { cls: x.d[k] > 0 ? 'up' : 'dn' }, ONE[k] + (x.d[k] > 0 ? '+' : '') + x.d[k])))))),
      el('p.small', { role: 'status' }, now.note));
  }
  function openMon(key) {
    if (!StDex.get(key) || !plain(key)) return null;
    let from = null;                                         // 育て方を押す前の棒の長さ。押した時だけ、そこから動かして見せる
    const nav = el('div.tm-nav'), main = el('div'), foot = el('div');
    const h = sheet({ title: 'くわしく', cls: 'tm-s tm-monsheet', body: [nav, main], footer: [foot], onClose: () => views.delete(paint) });
    const sticks = () => [...main.querySelectorAll('.stbar .meter i')];
    function paint() {
      const x = StDex.get(key), t = cur(), at = placeOf(key), d = x && defOf(at >= 0 ? t.mons[at] : { key, moves: [] });
      if (!d) { h.close(); return; }
      const top = h.body.scrollTop, src = StDex.SRC_JP[x.src] + (x.raw.role ? '・' + x.raw.role : '');
      /* チームの子どうしは、窓を閉じんでも行き来できる。6体の技を続けて見なおす時に効く */
      nav.hidden = at < 0 || t.mons.length < 2;
      fill(nav, t.mons.map((m, i) => { const o = defOf(m); return o ? el('button.tm-n', { type: 'button', cls: i === at ? 'on' : '', 'aria-label': (i + 1) + '番目 ' + o.name, 'aria-pressed': String(i === at), on: { click: () => { if (key === m.key) return; key = m.key; ui('ui_tab'); h.body.scrollTop = 0; paint(); } } }, cell(o, 44)) : null; }));
      fill(main, StKit.monInfo(d, {
        extra: d.look.cry ? btn('鳴き声', () => cry(d), { cls: 'small ghost tm-cry' + (d.say ? '' : ' fly') }) : null,
        move: (m, i) => (at >= 0 ? el('button.tm-mv.edit', { type: 'button', 'aria-label': (i + 1) + 'つ目の技 ' + m.name + 'を変える', on: { click: () => { ui('ui_drawer'); pickMove(key, i); } } }, StKit.moveInfo(m), late(m), el('span.tm-go', null, '変える'))
          : el('div.tm-mv.flat', null, StKit.moveInfo(m), late(m)))
      }));
      const miss = TRIO.filter(r => !can(d, r));
      const info = main.firstChild, moves = info.lastChild, st = info.querySelector('.stbars'), price = info.querySelector('.gold.num');
      if (price) put(price.parentNode, el('span.dim', null, '　' + src));      // 1行に1つずつ並べると、背の低いスマホで技が画面の下へ隠れる
      if (d.grew && st) st.replaceWith(StKit.statBars(plain(key).stats, { style: d.grew }));      // ▲▼ は対戦中の窓と同じ印
      if (from) sticks().forEach((e, i) => { if (e.animate && from[i] !== e.style.width) e.animate([{ width: from[i], filter: 'brightness(1.6)' }, { width: e.style.width, filter: 'none' }], { duration: 260, easing: 'ease-out' }); });
      from = null;
      if (at >= 0) info.insertBefore(growBox(t.mons[at], k => {
        from = calm() ? null : sticks().map(e => e.style.width); cur().mons[placeOf(key)].style = k; ui('ui_pick'); changed();
        const b = main.querySelector('.tm-g.on'); if (b) b.focus({ preventScroll: true });      // 描き直しで消えたボタンの代わりに、今の札へ（キーボードの人が迷子にならんように）
      }), moves);
      info.insertBefore(el('div.tm-mh', null, el('h3', null, '技'), trio([d], { cls: 'mini' }), el('span.small.dim.grow', null, miss.length ? miss.map(r => RANGE_JP[r]).join('・') + 'なし' : ''),
        at >= 0 ? btn('おまかせ', () => lot(key), { cls: 'small' }) : null), moves);
      if (at < 0) put(main, el('p.small.dim', { style: { marginTop: '10px' } }, '育て方と技は、チームに入れてから変えられます'));
      else put(main, el('p.small.dim', { style: { marginTop: '10px' } }, '能力と、まだ使っていない技も、相手には見えません'));
      if (x.src === 'import') put(main, el('div.row', { style: { marginTop: '12px' } }, el('span.small.dim.grow', null, 'この画面に読み込んだ子です'), dropBtn(key, () => h.close())));
      fill(foot, at >= 0 ? [btn('チームから外す', () => { h.close(); leave(placeOf(key)); }), btn('できた', () => h.close(), { cls: 'main' })]
        : [btn(t.mons.length < SIZE ? 'チームに入れる' : 'だれかと入れかえる', () => { h.close(); join(key); }, { cls: 'main', snd: 'ui_tab' })]);
      h.body.scrollTop = top;
    }
    foot.className = 'tm-foot';
    views.add(paint); paint();
    return h;
  }
  const dropBtn = (key, then) => arm('読み込みを消す', placeOf(key) >= 0 ? 'チームからも消す？' : '本当に消す？', () => {
    const x = StDex.get(key); if (!x || !StDex.remove(key)) return;
    for (const t of StSave.d.teams) t.mons = t.mons.filter(m => m.key !== key);
    then && then(); changed(); toast('「' + x.name + '」の読み込みを消しました');
  }, { cls: 'small' });

  /* 6体うまっとる時。「いっぱいです」で終わらせず、その場で入れかえられるようにする */
  function swapSheet(key) {
    const x = StDex.get(key), t = cur(); if (!x) return;
    const h = sheet({ title: 'だれと入れかえますか？', cls: 'tm-s tm-one', body: [
      el('div.row', { style: { flexWrap: 'nowrap', marginBottom: '12px' } }, cell(plain(key), 56), el('p.grow', null, '「' + x.name + '」を入れます。チームは6体までなので、交代する子をえらんでください')),
      el('div.tm-grid', { style: { '--n': 3 } }, t.mons.map((m, i) => { const d = defOf(m); return el('button.tm-opt', { type: 'button', on: { click: () => { h.close(); swapIn(i, key); toast('「' + (d ? d.name : lostName(m.key)) + '」と入れかえました', 'good'); } } }, cell(d, 56), el('span.small', { style: { overflowWrap: 'anywhere' } }, (i + 1) + ' ' + (d ? d.name : lostName(m.key)))); }))] });
  }

  /* ============================================================
     8. 読み込み
     ============================================================ */
  const BIG = 16 * 1024 * 1024;
  /* 個体ひとつ・草むらの束・保存まるごと。どの形で来ても、中に居る子を全部ひろう */
  function dig(x, out, deep) {
    if (x == null || deep > 5 || out.length >= 40) return out;
    if (typeof x === 'string') { if (/^\s*[[{]/.test(x)) try { dig(JSON.parse(x), out, deep + 1); } catch (e) { /* ただの文章やった */ } return out; }
    if (typeof x !== 'object') return out;
    if (!Array.isArray(x) && x.stats && typeof x.stats === 'object' && x.types) { out.push(x); return out; }
    for (const v of Array.isArray(x) ? x : Object.values(x)) dig(v, out, deep + 1);
    return out;
  }
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}), arr = v => (Array.isArray(v) ? v : []);
  /* 開発シェルで書き出した JSON は、写真と声が中身やのうて置き場所（URL）で入っとる。取りに行けるなら中身に直す。
     行ってよいのは、この画面と同じ所だけ。人からもらったファイルに書いてある、よその住所へは行かん */
  async function pull(u) {
    if (typeof u !== 'string' || !u) return null;
    if (u.startsWith('data:')) return u;
    try {
      if (!/^https?:/.test(u) || new URL(u).origin !== location.origin) return null;
      const r = await fetch(u); if (!r.ok) return null;
      const b = await r.blob();
      return await new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => ok(null); f.readAsDataURL(b); });
    } catch (e) { return null; }
  }
  /* StParty は「制作ツールが書いた形」を信じて読む。手で直したファイルや古いファイルは、配列のはずの所に
     別の物が入っとることがあって、そのまま渡すと一覧ごと落ちる。技の絵も桁を丸めてから入れる（大きすぎる数で固まらんように） */
  async function tidy(r) {
    const images = {}, im = obj(r.images), c = obj(r.cry);
    await Promise.all(StParty.SLOTS.map(async k => { const u = await pull(im[k]); if (u && u.startsWith('data:image/')) images[k] = u; }));
    const sound = await pull(c.data);
    const mine = arr(r.customMoves).filter(m => m && typeof m === 'object' && (m.id || m.name)).slice(0, 40)
      .map(m => ({ ...m, id: String(m.id || m.name), fx: StParty.sanitizeFx(m.fx || obj(m.battle).fx), audio: arr(m.audio) }));
    return { ...r, types: Array.isArray(r.types) ? r.types : [r.types], stats: obj(r.stats), per: obj(r.per), moves: arr(r.moves).slice(0, 60), customMoves: mine, excludeBuiltin: arr(r.excludeBuiltin),
      images, img: obj(r.img), shadow: obj(r.shadow), summon: obj(r.summon), cry: c.id ? { ...c, data: sound && sound.startsWith('data:audio/') ? sound : null } : null };
  }

  async function readText(s, who) {
    let x; try { x = JSON.parse(String(s).replace(/^\ufeff/, '').trim()); } catch (e) { return [{ ok: false, text: who + 'は読めませんでした。途中で切れているか、四皇モンのデータではないようです' }]; }
    const raws = dig(x, [], 0), out = [];
    if (!raws.length) return [{ ok: false, text: who + 'に四皇モンが見つかりませんでした。制作ツールの「JSON」で書き出したものを入れてください' }];
    for (const raw of raws) {
      let r; try { r = StDex.add(await tidy(raw)); } catch (e) { console.warn('[編成] 読み込み', e); r = { ok: false, msg: '中身を読み取れませんでした' }; }
      if (r.ok && !plain(r.key)) { StDex.remove(r.key); r = { ok: false, msg: '「' + r.name + '」は中身がこわれていて、読み込めませんでした' }; }
      if (r.ok) { const d = plain(r.key); out.push({ ok: true, key: r.key, text: r.msg + (Object.keys(d.look.images).length ? '' : '。写真が入っていないので、仮の姿で出ます') }); }
      else { out.push({ ok: false, text: r.msg }); if (StSave.d.imports.length >= StSave.IMPORTS_MAX) break; }
    }
    return out;
  }
  async function readFiles(files) {
    const out = [], kind = { image: '写真', audio: '音', video: '動画' };
    for (const f of files.slice(0, 20)) {
      const who = '「' + (StParty.text(f.name, 40) || 'ファイル') + '」', k = kind[String(f.type).split('/')[0]];
      if (k) { out.push({ ok: false, text: who + 'は' + k + 'のファイルです。制作ツールの「JSON」で書き出したファイルを入れてください' }); continue; }
      if (f.size > BIG) { out.push({ ok: false, text: who + 'は大きすぎて読めません' }); continue; }
      let s = null; try { s = await f.text(); } catch (e) { s = null; }
      out.push(...(s == null ? [{ ok: false, text: who + 'を開けませんでした' }] : await readText(s, who)));
    }
    if (files.length > 20) out.push({ ok: false, text: '一度に読めるのは20個までです。残りはもう一度入れてください' });
    return out;
  }

  let importer = null;                                      // 開いとる読み込みの窓。画面へ投げ込まれた物も、結果はここに出す
  function importSheet(files) {
    if (importer && importer.h.live) { if (files) importer.take(readFiles(files)); return importer.h; }
    const inp = el('input', { type: 'file', multiple: true, accept: '.json,.txt,application/json,text/plain,application/octet-stream', hidden: true });
    const area = el('textarea', { rows: '3', placeholder: 'コピーした文字をここに貼り付け', 'aria-label': 'コピーした文字' }), res = el('div.tm-res', { role: 'status' }), mine = el('div');
    /* 値を消すのは読み終わってから。先に消すと、端末によっては中身への道が切れて「選んだのに何も起きん」になる */
    inp.addEventListener('change', async () => { const fs = Array.from(inp.files || []); if (!fs.length) return; await take(readFiles(fs)); inp.value = ''; });
    async function take(p) {
      fill(res, el('p.dim', null, '読み込んでいます…'));
      let out; try { out = await p; } catch (e) { console.error('[編成] 読み込み', e); out = [{ ok: false, text: '読み込めませんでした' }]; }
      const good = out.filter(x => x.ok);
      fill(res, out.map(x => el('div.tm-re', { cls: x.ok ? 'ok' : 'ng' }, x.key ? cell(plain(x.key), 44) : el('b', null, '×'), el('span.grow', null, x.text),
        x.key && StDex.get(x.key) ? btn('入れる', (e, b) => { if (placeOf(x.key) >= 0 || join(x.key)) { b.disabled = true; b.textContent = '入りました'; } }, { cls: 'small main' }) : null)));
      ui(good.length ? 'ui_order' : 'ui_tab'); changed();
      res.scrollIntoView({ block: 'nearest' });
      return good.length;
    }
    function paint() {
      const L = StDex.list.filter(x => x.src === 'import');
      fill(mine, L.length ? [el('h3.tm-h', null, '読み込んだ子（' + L.length + '／' + StSave.IMPORTS_MAX + '）'), L.map(x => el('div.tm-re', null, cell(plain(x.key), 44), el('span.grow', null, x.name), dropBtn(x.key)))] : null);
    }
    const h = sheet({ title: '四皇モンを読み込む', cls: 'tm-s tm-imp', onClose: () => { views.delete(paint); importer = null; }, body: [
      inp, btn('ファイルをえらぶ', () => inp.click(), { cls: 'main big wide' }),
      el('p.small.dim.center', { style: { margin: '6px 0 12px' } }, 'パソコンなら、画面のどこに落としても読み込めます'),
      res, area, btn('貼り付けた文字を読み込む', async () => { if (!area.value.trim()) { toast('文字がまだ貼り付けられていません', 'bad'); return; } if (await take(readText(area.value, '貼り付けた文字'))) area.value = ''; }, { cls: 'wide' }),
      el('div.box.line.tm-guide', null, el('h3', null, '作った子が一覧に出ない時'),
        el('p.small', null, '保存した子は、制作ツールとこの画面を同じ開き方で開いた時だけ見えます。見えない時は、ファイルで運べます。'),
        el('ol.small', null, el('li', null, '制作ツールで、その子を読み込む'), el('li', null, '「■ JSON」を開いて「.json」を押す'), el('li', null, '保存されたファイルを、ここでえらぶ'))), mine] });
    importer = { h, take };
    views.add(paint); paint();
    if (files) take(readFiles(files));
    return h;
  }

  /* ============================================================
     9. 画面
     ============================================================ */
  const SORTS = [{ v: 'dex', label: '図鑑の順' }].concat(['spd', 'atk', 'def', 'hp', 'eva', 'int'].map(k => ({ v: k, label: STAT_JP[k] + 'が高い順', short: STAT_JP[k] + '順' })),
    [{ v: 'cheap', label: 'コストが低い順', short: '低コスト順' }, { v: 'dear', label: 'コストが高い順', short: '高コスト順' }, { v: 'name', label: '名前の順' }]);

  function teams(box, args) {
    /* 0. 状態 */
    const n = clamp(Math.round(+args.n || 0), 0, SIZE), far = bring(n), q = { text: '', type: null, src: null, sort: 'dex' };
    let hinted = false, sel = -1, drag = null, keys = [], shown = null, dead = false, seed = (Date.now() >>> 0) || 1, offs = [], mark = '', pour = 0;
    let open = box.clientWidth >= 760 && box.clientHeight >= 600;   // 場所がある画面では、診断ははじめから開いとく
    const rows = new Map();                                  // 一覧の1行（key → {x, d, e, …}）。作った行は使い回す。毎回作り直すと顔がちらつく

    /* ---------- 骨組み ---------- */
    const bar = el('div.bar', null, btn('←', () => StApp.back(), { cls: 'small ghost tm-back', aria: 'もどる' }), el('h1.grow.cut', null, 'チーム編成'), btn([el('span.tm-wide', null, '四皇モンを'), '読み込む'], () => importSheet(), { cls: 'small', aria: '四皇モンを読み込む', snd: 'ui_drawer' }));
    const tabs = el('div.tm-tabs', { role: 'tablist', 'aria-label': 'チーム' }), head = el('div.tm-head');
    const cv = el('canvas', { 'aria-hidden': 'true' }), slotBox = el('div.tm-slots');
    /* 番号は席に付ける。子といっしょに動かすと、引いとる途中に「2・3・4・1」と並んで、どこへ入るのか分からん */
    const nos = el('div.tm-nos', { 'aria-hidden': 'true' }, Array.from({ length: SIZE }, (_, i) => el('b.num', { cls: n && i < n ? 'use' : '' }, String(i + 1))));
    const stage = el('div.tm-stage', null, cv, slotBox, nos), pop = el('div.tm-pop', { hidden: true, role: 'group' });
    const dock = el('div.tm-dock', null, stage, pop, el('div.tm-rule', { 'aria-label': '形式ごとに使う数' }, ruler(n)));
    const more = el('div.tm-more'), diag = el('div.tm-diag');
    const slots = Array.from({ length: SIZE }, (_, i) => el('button.tm-slot', { type: 'button', data: { i: String(i) }, style: { '--i': i } }));
    put(slotBox, slots);

    const word = finder('名前・技で検索', '名前や技でさがす', v => { q.text = v; sift(); });
    const byType = picker({ title: 'タイプでしぼる', label: 'タイプ', items: () => [{ v: null, label: 'すべて' }].concat(TYPE_LIST.map(t => ({ v: t, label: t, col: TYPES[t] }))), get: () => q.type, set: v => { q.type = v; sift(); } });
    const bySort = picker({ title: '並べ方', label: '並べ方', cols: 2, items: () => SORTS, get: () => q.sort, set: v => { q.sort = v; sift(); } });
    const srcs = el('div.tm-srcs', { role: 'tablist', 'aria-label': 'どこの子か' }), list = el('div.tm-rows'), none = el('div.tm-none', { hidden: true }), count = el('span.small.dim');
    const listHead = el('div.tm-lh', null, el('h2.grow', null, '四皇モンをえらぶ'), count);
    const A = el('div.tm-a', null, tabs, head, dock, more, diag);
    const B = el('div.tm-b', null, el('div.tm-lt', null, listHead, el('div.tm-find', null, word, byType, bySort), srcs), list, none,
      el('button.tm-link', { type: 'button', on: { click: () => { ui('ui_drawer'); importSheet(); } } }, '作った子が一覧に出ない時は、こちら'));
    box.classList.add('tm');
    const body = el('div.tm-body', null, A, B);
    put(box, bar, body);

    /* ---------- チームの切りかえ ---------- */
    function paintTabs() {
      const S = StSave.d;
      fill(tabs, S.teams.map((t, i) => el('button.tm-tab', { type: 'button', role: 'tab', cls: i === S.use ? 'on' : '', 'aria-selected': String(i === S.use), 'aria-label': t.name + '（' + t.mons.length + '体）', on: { click: () => use(i) } },
        el('span.cut', null, t.name), el('span.tm-dots', null, Array.from({ length: SIZE }, (_, k) => el('i', { cls: k < t.mons.length ? 'on' : '' }))))),
        el('button.tm-tab.add', { type: 'button', cls: full() ? 'off' : '', on: { click: addTeam } }, el('span', null, '＋ 新しいチーム'), el('span.small', null, S.teams.length + '／' + StSave.TEAMS_MAX)));
    }
    const seeTab = () => { const b = tabs.querySelector('.tm-tab.on'); if (b) b.scrollIntoView({ block: 'nearest', inline: 'center' }); };
    function use(i) { if (StSave.d.use === i) return; StSave.d.use = i; sel = -1; ui('ui_tab'); changed(); seeTab(); }
    function addTeam() {
      if (full()) { toast(fullMsg(), 'bad'); return; }
      const S = StSave.d;
      S.teams.push({ name: newName(), mons: [] }); S.use = S.teams.length - 1; sel = -1; ui('ui_pick'); changed(); seeTab();
    }
    function copyTeam() {
      if (full()) { toast(fullMsg(), 'bad'); return; }
      const S = StSave.d, t = cur(), nm = freeName(t.name, null);
      S.teams.splice(S.use + 1, 0, { name: nm, mons: t.mons.map(copyOf) }); S.use++; sel = -1; changed(); seeTab();
      toast('同じ中身の「' + nm + '」を作りました', 'good');
    }
    function dropTeam() {
      const S = StSave.d, t = cur(), last = S.teams.length === 1;
      S.teams.splice(S.teams.indexOf(t), 1); S.use = clamp(S.use, 0, Math.max(0, S.teams.length - 1)); cur(); sel = -1; changed(); seeTab();
      toast('「' + t.name + '」を消しました' + (last ? '。はじめのチームを入れ直しました' : ''));
    }
    function rename(input) {
      const t = cur(), all = StParty.text(input.value, 99), want = cut(all, NAME_MAX);
      if (!want) { input.value = t.name; toast('名前が空だったので、「' + t.name + '」にもどしました', 'bad'); return; }
      const nm = freeName(want, t); input.value = nm;
      if (nm === t.name) return;
      t.name = nm; changed();
      toast(nm !== want ? '同じ名前のチームがあるので、「' + nm + '」にしました' : all !== want ? '名前は' + NAME_MAX + '文字までなので、「' + nm + '」にしました' : 'チームの名前を「' + nm + '」にしました', nm !== want ? '' : 'good');
    }
    function paintHead() {
      const t = cur();
      if (shown === t) { const i = head.querySelector('input'); if (i && document.activeElement !== i) i.value = t.name; return; }
      /* チームが替わったら作り直す。「消す？」に変わったままのボタンが次のチームへ残ると、1回で消えてしまう */
      const inp = el('input', { type: 'text', 'aria-label': 'チームの名前', autocomplete: 'off', enterkeyhint: 'done', on: { change: () => rename(inp), keydown: e => { if (e.key === 'Enter' && !e.isComposing) inp.blur(); }, focus: () => inp.select() } });
      inp.value = t.name;
      fill(head, el('label.tm-name', null, el('span.small.dim', null, '名前'), inp), btn('複製', copyTeam, { cls: 'small', aria: 'このチームを複製する', title: '同じ中身のチームをもう1つ作ります' }), arm('消す', '消す？', dropTeam, { cls: 'small' }));
    }

    /* ---------- 舞台 ---------- */
    let pic = 72, W = 0, H = 0;
    function fit() {
      const w = stage.clientWidth; if (!w) return;
      const p = w >= 350 ? 72 : 48, h = p + 60;
      if (w === W && h === H && p === pic) return;
      W = w; H = h; if (p !== pic) { pic = p; slots.forEach(b => { b._sig = null; }); }
      stage.style.height = h + 'px'; stage.style.setProperty('--nf', w < 400 ? '11px' : w < 480 ? '12px' : '13px'); paintSlots();
    }
    const scene = () => { if (W) drawStage(cv, W, H, { night: night || { cv: null, sc: null }, n, far, count: cur().mons.length, sel }); };
    function paintSlots() {
      const t = cur(), same = shown === t, before = keys;
      keys = t.mons.map(m => m.key);
      slots.forEach((b, i) => {
        const m = t.mons[i], d = m && defOf(m), sig = m ? m.key + (d ? '' : '?') : '-', nm = m ? (d ? d.name : lostName(m.key)) : '';
        if (b._sig !== sig) {
          b._sig = sig; b._nm = null;
          fill(b, el('span.pic', { style: { width: pic + 'px', height: pic + 'px' } }, m ? (d ? icon(d, pic) : el('b.lost', null, '？')) : el('b.plus', null, '＋')), el('span.nm', null, el('span')), el('span.tm-sb', { hidden: true }));
          if (m && same && !before.includes(m.key)) b.classList.add('in'); else b.classList.remove('in');
        }
        if (b._nm !== nm + W) { b._nm = nm + W; nameTag(b.querySelector('.nm>span'), nm); }
        const sty = d ? StParty.styleOf(m.style) : null, tag = b.lastChild; tag.hidden = !(sty && sty.k); tag.textContent = sty && sty.k ? sty.label : '';
        b.classList.toggle('sel', i === sel); b.classList.toggle('rest', !!n && i >= n && i < far); b.classList.toggle('out', i >= far); b.classList.toggle('empty', !m); b.classList.toggle('gone', !!m && !d);
        b.setAttribute('aria-label', (i + 1) + '番目 ' + (m ? nm + (d ? (sty.k ? '、育て方は' + sty.label : '') : '（見つかりません）') : 'あき')); b.setAttribute('aria-pressed', String(i === sel));
        /* 並びが変わった時は、元の場所からすべらせる。どの子がどこへ行ったかを目で追えるように */
        const from = m ? before.indexOf(m.key) : -1;
        if (same && from >= 0 && from !== i && b.animate && !calm()) b.animate([{ transform: 'translateX(' + (from - i) * 100 + '%)' }, { transform: 'none' }], { duration: 170, easing: 'cubic-bezier(.2,.9,.3,1)' });
      });
      scene();
    }
    function pickSlot(i) {
      const t = cur();
      if (i >= t.mons.length) { sel = -1; paintSlots(); paintPop(); toList(); return; }
      if (sel === i) { const d = defOf(t.mons[i]); if (d) { sel = -1; paintSlots(); paintPop(); ui('ui_drawer'); openMon(t.mons[i].key); return; } sel = -1; } else sel = i;
      ui('ui_tab'); paintSlots(); paintPop();
      if (sel === i && slots[i].firstChild && !calm()) { const p = slots[i].querySelector('.pic'); if (p.animate) p.animate([{ transform: 'translateX(-50%)' }, { transform: 'translate(-50%,-9px)' }, { transform: 'translateX(-50%)' }], { duration: 220, easing: 'ease-out' }); }
    }
    function toList() {
      ui('ui_tab');
      /* 一覧の頭を、貼りついとる舞台のすぐ下へ。となりに並んどる時（PC）は動かさんでも見えとる */
      if (!B.clientHeight) body.scrollBy({ top: listHead.getBoundingClientRect().top - (getComputedStyle(dock).position === 'sticky' ? dock : bar).getBoundingClientRect().bottom - 4, behavior: calm() ? 'auto' : 'smooth' });
      if (list.animate && !calm()) list.animate([{ filter: 'brightness(1.5)' }, { filter: 'none' }], { duration: 420 });
      toast('一覧から、入れたい子の「入れる」を押してください');
    }

    /* 選んだ子の道具。舞台のすぐ下に、その子を指して出る。下の物に**重ねて**出す
       （押し広げると、閉じた瞬間に一覧がずれて、押そうとした子の隣を押してしまう） */
    function paintPop() {
      const t = cur(), m = t.mons[sel], was = pop.hidden;
      pop.hidden = !m; if (!m) return;
      if (!hinted) { hinted = true; paintMore(); }
      const d = defOf(m), i = sel, last = t.mons.length - 1, go = j => { sel = shift(sel, j); paintSlots(); paintPop(); };
      pop.style.setProperty('--x', (i + 0.5) / SIZE * 100 + '%'); pop.setAttribute('aria-label', d ? d.name : lostName(m.key));
      const move = el('div.tm-tools', null, btn('← 左へ', () => go(sel - 1), { cls: 'small', disabled: i <= 0 }), btn('右へ →', () => go(sel + 1), { cls: 'small', disabled: i >= last }), btn('先頭へ', () => go(0), { cls: 'small', disabled: i <= 0 }));
      const out = btn('外す', () => { const k = sel; sel = -1; leave(k); }, { cls: 'small' }), where = el('p.small.dim', null, el('b.gold', null, (i + 1) + '番目'), '　' + role(i));
      if (d) fill(pop, el('div.tm-ph', null, el('span.tm-pn', null, d.name), el('span.tm-two', null, StKit.typeChips(d.types)), el('span.small.dim.nowrap', null, '育て方 ', el('b', null, StParty.styleOf(m.style).label))), where, move,
        el('div.tm-tools', null, btn('育て方・技をかえる', () => { sel = -1; paintSlots(); paintPop(); openMon(m.key); }, { cls: 'small main', snd: 'ui_drawer' }), out));
      else {
        const tw = twinOf(m);
        fill(pop, el('p.small', null, '「' + lostName(m.key) + '」が見つかりません。制作ツールで消したか、別の開き方で保存した子のようです。対戦では、ほかの子が代わりに出ます'), move,
          el('div.tm-tools', null, tw ? btn('同じ名前の子に入れかえる', () => { t.mons[sel] = { ...copyOf(m), key: tw.key }; ui('ui_swap'); changed(); }, { cls: 'small main' }) : null, out));
      }
      if (was) seePop();
    }
    /* 横に持ったスマホでは下へはみ出す。出た時と持ち替えた時だけ、見える所まで送る */
    function seePop() {
      if (pop.hidden) return;
      const sc = A.clientHeight ? A : body, over = pop.getBoundingClientRect().bottom + 8 - sc.getBoundingClientRect().bottom;
      if (over > 0) sc.scrollTop += over;
    }

    /* 指で横へ引いて並べ替え。縦に動かしたら画面のスクロールにゆずる（CSS の touch-action: pan-y） */
    slotBox.addEventListener('pointerdown', e => {
      const b = e.target.closest('.tm-slot'), i = b ? +b.dataset.i : 9;
      if (e.button || i >= cur().mons.length) return;
      drag = { i, b, x: e.clientX, y: e.clientY, id: e.pointerId, on: false, to: i };
    });
    slotBox.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.on) {
        if (Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
        drag.on = true; sel = -1; paintPop(); slots.forEach(b => b.classList.remove('sel')); drag.b.classList.add('drag');
        try { slotBox.setPointerCapture(drag.id); } catch (x) { /* もう離れとった */ }
      }
      const w = (W - PAD * 2) / SIZE, max = cur().mons.length - 1, x = clamp(dx, -drag.i * w - 12, (max - drag.i) * w + 12);
      const to = clamp(Math.round(drag.i + x / w), 0, max);
      if (to !== drag.to) { drag.to = to; ui('ui_tab'); }
      slots.forEach((b, i) => { b.style.transform = i === drag.i ? 'translateX(' + x + 'px)' : i > drag.i && i <= to ? 'translateX(-100%)' : i < drag.i && i >= to ? 'translateX(100%)' : ''; b.style.transition = i === drag.i ? 'none' : calm() ? 'none' : 'transform .12s'; });
    });
    const drop = e => {
      if (!drag || e.pointerId !== drag.id) return;
      const g = drag; drag = null; if (!g.on) return;
      g.b.classList.remove('drag'); slots.forEach(b => { b.style.transform = b.style.transition = ''; });
      slotBox._drag = e.timeStamp;                           // 引いたあとの click を「押した」に数えん
      if (e.type === 'pointerup' && g.to !== g.i) { const t = cur(); keys = t.mons.map(m => m.key); keys.splice(g.to, 0, keys.splice(g.i, 1)[0]); shift(g.i, g.to); } else paintSlots();
    };
    slotBox.addEventListener('pointerup', drop); slotBox.addEventListener('pointercancel', drop);
    slotBox.addEventListener('click', e => { const b = e.target.closest('.tm-slot'); if (b && !(e.timeStamp - (slotBox._drag || -1e9) < 350)) pickSlot(+b.dataset.i); });

    /* ---------- 空き・見つからん子・診断 ---------- */
    function paintMore() {
      const t = cur(), left = SIZE - t.mons.length, lost = t.mons.filter(m => !defOf(m)), twins = lost.filter(twinOf), ok = t.mons.length - lost.length;
      fill(more,
        lost.length ? el('div.tm-note.bad', null, el('span.grow', null, '見つからない子が' + lost.length + '体います（？の枠）'),
          twins.length ? btn('同じ名前の子に入れかえる', () => { for (const m of twins) { const w = twinOf(m), i = cur().mons.indexOf(m); if (w && i >= 0) cur().mons[i] = { ...copyOf(m), key: w.key }; } ui('ui_order'); changed(); toast('同じ名前の子に入れかえました', 'good'); }, { cls: 'small' }) : null) : null,
        left ? el('div.tm-note', null, el('span.grow', null, !t.mons.length ? 'まだだれもいません。一覧の「入れる」で、先頭から順に入ります' : n > ok ? 'この対戦は' + n + '体で戦います。このままだと、助っ人が' + (n - ok) + '体入ります' : 'あと' + left + '体入ります'),
          btn('おまかせで埋める', () => { const got = luckyPick(left, seed++); for (const k of got) t.mons.push(slotFor(k)); changed(); if (!got.length) toast('入れられる子がもういません', 'bad'); }, { cls: 'small', snd: 'ui_order' })) : null);
      /* 押せることが伝わったら、同じ場所で次のことを言う。6体そろえる意味が分からんと、4番目からが空いたままになる */
      const tip = !t.mons.length ? '' : !hinted || n >= far ? '舞台の子を押すと、順番・育て方・技を変えられます' : '試合の前の見せ合いで、' + (far < SIZE ? '先頭' + far + '体から' : '') + '出す子を選べます';
      if (tip) put(more, el('p.tm-tip.small.dim', null, tip));
      more.hidden = !more.firstChild;
    }
    function paintDiag() {
      const t = cur(), defs = t.mons.map(defOf).filter(Boolean).slice(0, far), tips = advice(defs, n), bad = tips.filter(x => !x.ok).length;
      diag.hidden = !defs.length; if (!defs.length) return;
      const wide = el('div.tm-tips', null,
        tips.map(x => el('p.small', { cls: x.ok ? 'ok' : 'ng' }, el('b', null, x.ok ? '○' : '！'), el('span', null, x.text))),
        el('div.tm-ring.small.dim', null, TRIO.concat('melee').map((r, i) => [i ? el('i.tm-tri') : null, StKit.rangeChip(r)]), el('span', null, 'の順に強い三すくみです')),
        el('p.small.dim.plain', null, '数字は、その技を持つ子の数です。気づきを出しているだけなので、このまま戦ってもかまいません'));
      fill(diag, el('button.tm-dh', { type: 'button', 'aria-expanded': String(open), on: { click: () => { open = !open; ui('ui_tab'); diag.classList.toggle('open', open); diag.firstChild.setAttribute('aria-expanded', String(open)); } } },
        el('span.tm-dt', null, far < SIZE ? '先頭' + defs.length + '体の診断' : 'チームの診断'), trio(defs), el('span.tm-more-b', null, bad ? '気づき' + bad : 'くわしく', el('i', null, '▼'))), wide);
      diag.classList.toggle('open', open);
    }

    /* ---------- 一覧 ---------- */
    const stateOf = r => {
      const t = cur(), at = t.mons.findIndex(m => m.key === r.x.key), room = t.mons.length < SIZE;
      r.e.classList.toggle('in', at >= 0); r.add.classList.toggle('on', at >= 0); r.add.textContent = at >= 0 ? (at + 1) + '番目' : room ? '入れる' : '交代';
      r.add.setAttribute('aria-label', r.d.name + (at >= 0 ? 'は' + (at + 1) + '番目に入っています' : room ? 'をチームに入れる' : 'をだれかと入れかえる'));
    };
    /* 1行。見える番が来るまで作らん（顔を描くのがいちばん重い。全員ぶんを先に描くと、遅いスマホで開くのに半秒かかる） */
    function dress(r) {
      if (!r.e) {
        const { x, d } = r, wide = box.clientWidth >= 760 && dpr() < 1.5;
        r.stat = el('span.small.nowrap');
        r.add = el('button.btn.small.tm-add', { type: 'button', on: { click: () => { if (placeOf(x.key) >= 0) ui('ui_tab'); join(x.key); } } });
        r.e = el('div.tm-row', { style: { '--t': tint(d.types[0], 0.30), '--c': TYPES[d.types[0]] } },
          el('button.tm-main', { type: 'button', 'aria-label': d.name + 'をくわしく見る', on: { click: () => { ui('ui_drawer'); openMon(x.key); } } },
            cell(d, wide ? 80 : 66), el('span.tm-txt', null, el('span.tm-nm', null, d.name), el('span.tm-ty', null, StKit.typeChips(d.types)), el('span.tm-st', null, r.stat, el('span.small.dim.nowrap', null, 'コスト ', el('b.num', null, String(d.cost))))), bars(d)), r.add);
      }
      const sorted = STAT.includes(q.sort), k = sorted ? q.sort : 'spd';
      fill(r.stat, STAT_JP[k] + ' ', el('b.num', { cls: sorted ? 'gold' : '' }, String(r.d.stats[k]))); stateOf(r);
      return r.e;
    }
    function makeRows() {
      rows.clear(); let ng = 0;
      for (const x of StDex.list) { const d = plain(x.key); if (d) rows.set(x.key, { x, d, e: null, find: norm([d.name, d.types.filter(Boolean).join(), d.moves.map(m => m.name).join(), x.raw.role || ''].join(' ')) }); else ng++; }
      const has = [...new Set(StDex.list.map(x => x.src))], tab = (v, label, k) => el('button.tm-src', { type: 'button', role: 'tab', data: { v: v || '' }, on: { click: () => { if (q.src === v) return; q.src = v; ui('ui_tab'); sift(); } } }, label, el('b.num', null, String(k)));
      if (q.src && !has.includes(q.src)) q.src = null;
      fill(srcs, tab(null, 'すべて', rows.size), Object.keys(StDex.SRC_JP).filter(s => has.includes(s)).map(s => tab(s, StDex.SRC_JP[s], [...rows.values()].filter(r => r.x.src === s).length)));
      if (ng) toast('読めない四皇モンが' + ng + '体いたので、一覧から外しています', 'bad');
      mark = StDex.list.map(x => x.key).join('\n'); sift();
    }
    function sift() {
      const val = { cheap: r => r.d.cost, dear: r => -r.d.cost }[q.sort] || (STAT.includes(q.sort) ? r => -r.d.stats[q.sort] : null), all = [...rows.values()];
      const hit = all.filter(r => (!q.src || r.x.src === q.src) && (!q.type || r.d.types.includes(q.type)) && (!q.text || r.find.includes(q.text)));
      if (val) hit.sort((a, b) => val(a) - val(b) || all.indexOf(a) - all.indexOf(b)); else if (q.sort === 'name') hit.sort((a, b) => a.d.name.localeCompare(b.d.name, 'ja'));
      /* 画面に入るぶんだけすぐ出して、残りは合間に少しずつ足す */
      let i = Math.ceil(box.clientHeight / 85) * (box.clientWidth >= 1100 ? 2 : 1);
      fill(list, hit.slice(0, i).map(dress)); clearTimeout(pour);
      const rest = () => { if (dead) return; for (const end = performance.now() + 7; i < hit.length && performance.now() < end;) list.append(dress(hit[i++])); if (i < hit.length) pour = setTimeout(rest, 12); };
      if (i < hit.length) pour = setTimeout(rest, 30);
      count.textContent = hit.length + '体';
      for (const b of srcs.children) { const on = b.dataset.v === (q.src || ''); b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
      none.hidden = hit.length > 0;
      if (!hit.length) fill(none, el('p', null, '当てはまる四皇モンがいません'), btn('しぼりこみをやめる', () => { word.clear(); q.text = ''; q.type = q.src = null; byType.paint(); sift(); }, { cls: 'small' }));
    }
    function paintRows() {
      if (mark !== StDex.list.map(x => x.key).join('\n')) makeRows();
      else for (const r of rows.values()) if (r.e) stateOf(r);
    }

    function paint() {
      if (dead) return;
      if (sel >= cur().mons.length) sel = -1;
      paintSlots(); paintHead(); shown = cur(); paintTabs(); paintPop(); paintMore(); paintDiag(); paintRows();
    }

    /* ---------- 投げ込み・貼り付け・ほかの画面での保存 ---------- */
    const on = (t, k, f, o) => { t.addEventListener(k, f, o); offs.push(() => t.removeEventListener(k, f, o)); };
    const veil = el('div.tm-drop', { hidden: true }, el('div', null, 'ここに落とすと読み込みます'));
    document.body.append(veil); offs.push(() => veil.remove());
    const filey = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    let deep = 0;
    /* 受けとらん場所が1つでもあると、ブラウザがそのファイルを開いてしまってゲームごと消える。画面ぜんぶで受ける */
    on(document, 'dragenter', e => { if (filey(e)) { e.preventDefault(); deep++; veil.hidden = false; } });
    on(document, 'dragover', e => { if (filey(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    on(document, 'dragleave', e => { if (filey(e) && --deep <= 0) { deep = 0; veil.hidden = true; } });
    on(document, 'drop', e => { deep = 0; veil.hidden = true; if (!e.dataTransfer) return; const fs = Array.from(e.dataTransfer.files || []); if (fs.length || filey(e)) e.preventDefault(); if (fs.length) importSheet(fs); });
    on(document, 'paste', e => {
      if (/^(INPUT|TEXTAREA)$/.test((e.target || {}).tagName || '') || !e.clipboardData) return;
      const fs = Array.from(e.clipboardData.files || []), s = e.clipboardData.getData('text');
      if (fs.length) { e.preventDefault(); importSheet(fs); } else if (/^\s*[[{]/.test(s || '')) { e.preventDefault(); importSheet(); importer.take(readText(s, '貼り付けた文字')); }
    });
    on(box, 'pointerdown', e => { if (sel >= 0 && !dock.contains(e.target)) { sel = -1; paintSlots(); paintPop(); } });
    /* となりのタブの制作ツールで保存してもどって来たら、そのまま一覧に出る */
    let seen = null; const peek = () => { try { return localStorage.getItem('shioumon_creator_slots') || ''; } catch (e) { return ''; } };
    seen = peek();
    const fresh = async () => { if (dead || document.hidden) return; const s = peek(); if (s === seen) return; seen = s; try { await StDex.load(); } catch (e) { console.warn('[編成] 読み直し', e); } if (!dead) { mark = ''; for (const b of slots) b._sig = null; paint(); toast('制作ツールの保存を読み直しました'); } };
    on(document, 'visibilitychange', fresh); on(window, 'focus', fresh); on(window, 'storage', fresh);

    views.add(paint); paint(); fit(); seeTab();
    const t0 = setTimeout(() => { if (dead) return; bakeNight(); scene(); stage.classList.add('lit'); }, night ? 0 : 320);        // 一覧を出し終えてから
    try { StSound.bgm.play('lobby'); } catch (e) { /* 曲が無くても組める */ }

    return {
      onResize() { fit(); seePop(); },
      onBack() { if (sel < 0) return false; sel = -1; paintSlots(); paintPop(); return true; },
      onKey(e) {
        const t = cur(), d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (d && t.mons.length) { e.preventDefault(); if (e.shiftKey && sel >= 0) sel = shift(sel, sel + d); else sel = sel < 0 ? (d > 0 ? 0 : t.mons.length - 1) : (sel + d + t.mons.length) % t.mons.length; paintSlots(); paintPop(); }
        else if (e.key === 'Delete' && sel >= 0) { const i = sel; sel = -1; leave(i); }
      },
      unmount() { dead = true; clearTimeout(t0); clearTimeout(pour); views.delete(paint); for (const f of offs) f(); offs = []; }
    };
  }

  /* ============================================================
     10. 使うチームを選ぶ窓（ソロの準備・みんなの部屋から呼ばれる）
     ============================================================ */
  function chooser(o) {
    o = o || {};
    const n = clamp(Math.round(+o.n || 3), 1, SIZE); cur();
    let at = clamp(StSave.d.use, 0, StSave.d.teams.length - 1), h = null;
    const cards = StSave.d.teams.map((t, i) => {
      const all = t.mons.map(defOf).filter(Boolean), mine = all.slice(0, n), rest = all.slice(n), lack = n - mine.length, defs = StDex.teamDefs(t, n).map(grown);
      return el('button.tm-card', { type: 'button', role: 'radio', on: { click: () => { at = i; ui('ui_tab'); paint(); } } },
        el('span.tm-ch', null, el('i.tm-radio'), el('span.tm-cn', null, t.name), lack > 0 ? el('span.small.tm-lack', null, '助っ人' + lack + '体') : null),
        el('span.tm-cs', null, strip(t, n, { size: n > 4 ? 44 : 54 }), rest.length ? el('span.tm-rest', null, el('span.small.dim', null, 'ほか' + rest.length + '体'), el('span', null, rest.map(d => cell(d, 26)))) : null),
        el('span.tm-cf', null, trio(defs)));
    });
    const lead = el('p.tm-tip.small.dim', null, n < SIZE ? 'この中から' + n + '体をえらんで戦います。足りない分は、助っ人が入ります' : n + '体で戦います。足りない分は、助っ人が入ります');
    function paint() { cards.forEach((c, i) => { c.classList.toggle('on', i === at); c.setAttribute('aria-checked', String(i === at)); }); }
    h = sheet({ title: o.title || '使うチームをえらぶ', cls: 'tm-s tm-choose', body: [lead, el('div.tm-cards', { role: 'radiogroup' }, cards)], footer: [
      btn('編成をなおす', () => { StSave.d.use = at; StSave.save(); h.close(); StApp.go('teams', { n }); }),
      btn(o.ok || 'このチームで戦う', () => { StSave.d.use = at; StSave.save(); const t = StSave.d.teams[at]; h.close(); if (o.onOk) o.onOk(t); }, { cls: 'main', snd: 'ui_order' })] });
    paint();
    const c = cards[at]; if (c) c.scrollIntoView({ block: 'nearest' });
    return h;
  }

  /* ============================================================
     11. CSS
     ============================================================ */
  StKit.css('team', `
    .tm{background:#080c1c linear-gradient(#101a3c,#080c1c 460px) no-repeat;}
    .tm .bar{padding-top:calc(3px + var(--safe-t));padding-bottom:3px;}
    .tm .bar .btn{min-height:44px;}
    .tm .bar .tm-back{min-width:46px;font-size:19px;}
    .tm-body{flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;padding-bottom:calc(24px + var(--safe-b));}
    .tm-a,.tm-b{display:contents;}
    .tm-tab,.tm-pop,.tm-diag,.tm-row,.tm-mv,.tm-now,.tm-opt,.tm-pick,.tm-src,.tm-card,.tm-re,.tm-n,.tm-note,.tm-g{--b:#02040c;border:0;margin:3px;color:var(--text);
      box-shadow:0 -3px 0 0 var(--b),0 3px 0 0 var(--b),-3px 0 0 0 var(--b),3px 0 0 0 var(--b);}
    .tm button{cursor:pointer;}
    .tm-tab:focus-visible,.tm-row button:focus-visible,.tm-slot:focus-visible,.tm-mv:focus-visible,.tm-now:focus-visible,.tm-opt:focus-visible,.tm-pick:focus-visible,.tm-src:focus-visible,.tm-card:focus-visible,.tm-n:focus-visible,.tm-g:focus-visible,.tm-dh:focus-visible,.tm-link:focus-visible,.tm-x:focus-visible{outline:3px solid var(--gold);outline-offset:1px;}
    .tm-tri{flex:none;display:inline-block;width:0;height:0;border:5px solid transparent;border-left:7px solid var(--dim);border-right:0;}
    .tm b,.tm-s b{font-weight:400;}
    /* 言葉の途中で行が変わると読みにくい。使えんブラウザでは、ふつうの折り返しになるだけ */
    .tm p,.tm-s p,.tm-note .grow{overflow-wrap:anywhere;word-break:auto-phrase;text-wrap:pretty;}
    .tm .tm-tip,.tm-s .tm-tip{text-wrap:balance;}
    .tm-s>header .btn{min-height:44px;}
    .tm-s>header{padding-top:6px;padding-bottom:4px;}
    .tm-wide{display:none;}

    /* チームの札 */
    .tm-tabs{display:flex;gap:7px;overflow-x:auto;padding:9px 10px 6px;scrollbar-width:none;}
    .tm-tabs::-webkit-scrollbar,.tm-srcs::-webkit-scrollbar,.tm-nav::-webkit-scrollbar{display:none;}
    .tm-tab{flex:none;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:5px;min-width:92px;max-width:212px;min-height:48px;padding:4px 11px 5px;background:#16204a;font-size:15px;line-height:1.25;color:var(--dim);}
    .tm-tab.on{--b:var(--gold);background:#2c3878;color:var(--text);}
    .tm-tab .cut{max-width:100%;}
    .tm-tab.add{background:transparent;--b:var(--line);align-items:center;gap:0;color:var(--text);}
    .tm-tab.add .small{color:var(--dim);line-height:1.2;}
    .tm-tab.add.off{opacity:.5;}
    .tm-dots{display:flex;gap:3px;}
    .tm-dots i{width:7px;height:7px;background:#060a1a;box-shadow:inset 0 0 0 1px #3a4c86;}
    .tm-dots i.on{background:#8fa4e0;box-shadow:none;}
    .tm-tab.on .tm-dots i.on{background:var(--gold);}
    .tm-head{display:flex;align-items:center;gap:4px;padding:2px 8px 8px;}
    .tm-head .btn{min-height:44px;}
    .tm-name{flex:1;min-width:0;display:flex;align-items:center;gap:6px;}
    .tm-name .small{flex:none;}
    .tm-name input{flex:1;min-width:0;font-size:18px;}

    /* 舞台 */
    .tm-dock{position:sticky;top:0;z-index:15;background:#0a1027;border-top:3px solid #02040c;border-bottom:3px solid #02040c;}
    .tm-stage{position:relative;overflow:hidden;background:#0c1532;}
    .tm-stage canvas{position:absolute;left:0;top:0;width:100%;height:100%;}
    .tm-stage.lit>canvas{animation:tmlit .25s;}
    @keyframes tmlit{from{filter:brightness(2.4) saturate(.4);}}
    .tm-slots,.tm-nos{position:absolute;inset:0 4px;display:grid;grid-template-columns:repeat(6,1fr);}
    .tm-slots{touch-action:pan-y;}
    .tm-nos{z-index:6;align-items:start;justify-items:center;pointer-events:none;}
    .tm-nos b{margin-top:5px;min-width:21px;height:18px;padding:0 5px;font-size:13px;line-height:18px;text-align:center;background:#0b1230;color:var(--dim);box-shadow:0 0 0 2px #02040c;}
    .tm-nos b.use{background:var(--gold);color:#2c1a00;}
    .tm-slot{position:relative;min-width:0;border:0;padding:0;margin:0;background:transparent;color:var(--text);user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;}
    .tm-slot .pic{position:absolute;left:50%;bottom:36px;transform:translateX(-50%);display:flex;align-items:flex-end;justify-content:center;pointer-events:none;}
    .tm-slot .nm{position:absolute;left:1px;right:1px;bottom:0;height:31px;display:flex;align-items:center;justify-content:center;font-size:var(--nf,12px);line-height:14px;text-align:center;}
    .tm-slot .nm>span{max-height:28px;overflow:hidden;word-break:break-all;text-wrap:balance;}
    .tm-slot .tm-sb{position:absolute;left:50%;bottom:31px;transform:translateX(-50%);z-index:1;padding:0 4px;font-size:11px;line-height:14px;white-space:nowrap;background:#0b1230;color:var(--gold);box-shadow:0 0 0 1px #02040c;pointer-events:none;}
    .tm-slot.rest .pic{opacity:.86;}
    .tm-slot.out .pic,.tm-slot.out .tm-sb{opacity:.5;}
    .tm-slot.rest .nm,.tm-slot.out .nm{color:var(--dim);}
    .tm-slot .plus{font-size:30px;line-height:50px;color:#cfdcff;text-shadow:0 2px 0 #02040c,2px 0 0 #02040c,-2px 0 0 #02040c,0 -2px 0 #02040c;}
    .tm-slot .lost{width:44px;height:44px;margin-bottom:8px;font-size:26px;line-height:42px;background:#2a1020;color:#ff9a8a;box-shadow:0 0 0 3px #ff5a4a;}
    .tm-slot.gone .nm{color:#ff9a8a;}
    .tm-slot.sel::before{content:"";position:absolute;inset:2px 1px 1px;box-shadow:inset 0 0 0 3px var(--gold);background:linear-gradient(rgba(255,200,58,.22),rgba(255,200,58,0));}
    .tm-slot.drag{z-index:5;}
    .tm-slot.drag .pic{filter:brightness(1.25);transform:translate(-50%,-6px);}
    .tm-slot .mon{animation:tmbob 1.5s steps(1) infinite;animation-delay:calc(var(--i)*-.37s);}
    @keyframes tmbob{50%{transform:translateY(-2px);}}
    .tm-slot.in .pic{animation:tmin .22s ease-out;}
    @keyframes tmin{from{transform:translate(-50%,-34px);opacity:0;}70%{transform:translate(-50%,3px);}}
    .tm-rule{padding:3px 0 5px;}
    .tm-rule>div{display:flex;align-items:center;height:17px;font-size:13px;line-height:17px;color:var(--c);}
    .tm-rule i{flex:none;position:relative;width:calc(4px + (100% - 8px)/6*var(--n));height:5px;background:var(--c);opacity:.85;}
    .tm-rule i::after{content:"";position:absolute;right:0;top:-6px;width:3px;height:11px;background:var(--c);}
    .tm-rule span{padding-left:7px;white-space:nowrap;}
    .tm-rule .in{position:relative;}
    .tm-rule .in span{position:absolute;right:8px;padding:0 6px;background:#0a1027;}
    .tm-rule .now{font-size:14px;}
    .tm-rule .now i{height:7px;opacity:1;}

    .tm-pop{--b:var(--gold);position:absolute;z-index:3;left:0;right:0;margin:6px 11px 0;padding:8px 6px 6px;background:#1a2654;animation:tmpop .13s ease-out;}
    .tm-pop::after{content:"";position:absolute;left:-3px;right:-3px;top:100%;height:12px;margin-top:3px;background:rgba(2,4,12,.5);}
    @keyframes tmpop{from{transform:translateY(-7px);opacity:.3;}}
    .tm-pop::before{content:"";position:absolute;left:var(--x);top:-12px;margin-left:-9px;border:9px solid transparent;border-bottom-color:var(--gold);border-top:0;}
    .tm-pop p{padding:0 6px 4px;}
    .tm-ph{display:flex;flex-wrap:wrap;align-items:center;gap:3px 6px;padding:0 6px 4px;min-width:0;}
    .tm-pn{font-size:18px;flex:0 1 auto;}
    .tm-two{display:inline-flex;gap:5px;}
    .tm-ph .dim{margin-left:auto;}
    .tm-tools{display:flex;gap:2px;}
    .tm-tools .btn{flex:1 1 auto;min-height:44px;padding-left:8px;padding-right:8px;}
    .tm-tools .btn.main{flex-grow:3;}

    /* 空き・診断 */
    .tm-more{padding:7px 8px 0;}
    .tm-tip{padding:7px 6px 0;}
    .tm-note{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:4px 5px 4px 12px;background:#121b40;--b:var(--line);font-size:14px;line-height:1.4;}
    .tm-note+.tm-note{margin-top:10px;}
    .tm-note.bad{--b:var(--hot);background:#3a1420;}
    .tm-note .grow{flex-basis:130px;padding:5px 0;}
    .tm-note .btn{min-height:44px;}
    .tm-diag{margin:10px 11px 3px;background:#121b40;}
    .tm-dh{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;width:100%;min-height:48px;padding:7px 11px;border:0;background:transparent;color:var(--text);text-align:left;}
    .tm-dt{color:var(--gold);font-size:15px;}
    .tm-more-b{margin-left:auto;font-size:14px;color:var(--text);white-space:nowrap;}
    .tm-more-b i{display:inline-block;font-style:normal;margin-left:5px;font-size:11px;color:var(--gold);}
    .tm-diag.open .tm-more-b i{transform:rotate(180deg);}
    .tm-tips{display:none;padding:2px 11px 11px;}
    .tm-diag.open .tm-tips{display:block;}
    .tm-tips p{display:flex;gap:8px;padding:5px 0;border-top:2px solid rgba(255,255,255,.06);}
    .tm-tips p.plain{border:0;padding:2px 0 0;}
    .tm-tips p b{flex:none;width:20px;height:20px;line-height:20px;text-align:center;background:#274a8a;}
    .tm-tips p.ok b{background:#1f7a3c;}
    .tm-tips p.ng b{background:#8f5408;}
    .tm-trio{display:inline-flex;align-items:center;gap:4px;font-size:15px;}
    .tm-trio b{margin-right:6px;}
    .tm-ring{display:flex;align-items:center;flex-wrap:wrap;gap:5px;padding:9px 0 2px;border-top:2px solid rgba(255,255,255,.06);}
    .tm-trio b.zero{color:#ff9a8a;}
    .tm-face{position:relative;display:inline-flex;align-items:flex-end;justify-content:center;flex:none;overflow:hidden;background:#1b2550;box-shadow:inset 0 0 0 2px rgba(255,255,255,.09);}
    .tm-face>b{align-self:center;color:#ff9a8a;font-size:20px;}

    /* 一覧 */
    .tm-lh{display:flex;align-items:center;gap:8px;padding:16px 13px 5px;}
    .tm-lh h2{font-size:18px;color:var(--gold);letter-spacing:1px;}
    .tm-find{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px;padding:0 9px 4px;}
    .tm-word{position:relative;min-width:0;}
    .tm-word.has input{padding-right:42px;}
    .tm-x{position:absolute;right:3px;top:3px;width:42px;height:44px;border:0;background:transparent;color:var(--dim);font-size:20px;}
    .tm-pick{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;min-height:44px;max-width:112px;padding:4px 10px;background:#0a1024;--b:var(--line);font-size:14px;line-height:1.2;}
    .tm-pick i{flex:none;font-style:normal;font-size:10px;color:var(--dim);}
    .tm-pick.on{--b:var(--gold);color:var(--gold);}
    .tm-srcs{display:flex;gap:7px;overflow-x:auto;padding:5px 10px 8px;scrollbar-width:none;}
    .tm-src{flex:none;min-height:44px;padding:4px 11px;background:#131c3e;font-size:14px;color:var(--dim);}
    .tm-src b{margin-left:6px;font-size:13px;}
    .tm-src.on{--b:var(--gold);color:var(--text);background:#2c3878;}
    .tm-rows{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,370px),1fr));gap:9px;padding:2px 10px;}      /* 370px ＝ 顔・コスト3けた・棒・ボタンが重ならん幅 */
    .tm-row{position:relative;display:flex;align-items:center;min-width:0;background:linear-gradient(90deg,var(--t),rgba(20,30,66,0) 62%),#141e42;}
    .tm-row::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--c);z-index:1;}
    .tm-main{flex:1;min-width:0;display:flex;align-items:center;gap:9px;padding:0 6px 0 4px;border:0;background:transparent;color:inherit;text-align:left;}
    .tm-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;padding:5px 0;}
    /* 名前は切らずに折る。かぶった時の番号（◯◯2・◯◯3）は名前のうしろに付くけん、「…」で切ると見分けがつかん */
    .tm-nm,.tm-pn,.tm-nw>span,.tm-re .grow,.tm-monsheet .moninfo .big,.tm-mv .minfo .cut,.tm-picksheet>header h2{white-space:normal;overflow-wrap:anywhere;}
    .tm-nm{font-size:17px;line-height:1.3;}
    .tm-ty{display:flex;gap:4px;}
    .tm-ty .chip{min-height:18px;padding:0 6px;font-size:12px;}
    .tm-st{display:flex;gap:11px;}
    .tm-bars{flex:none;display:flex;align-items:flex-end;gap:2px;height:42px;padding:0 2px;border-bottom:2px solid rgba(255,255,255,.16);}
    .tm-bars i{width:4px;}
    .tm-row .tm-add{flex:none;min-width:66px;min-height:48px;margin-right:9px;padding:4px 6px 6px;--f:#2a69bf;--b:#071c3c;}
    .tm-row.in{background:linear-gradient(90deg,var(--t),rgba(20,30,66,0) 62%),#2a2a44;--b:#7c5c14;}
    .tm-row .tm-add.on{--f:#3a2c08;--b:var(--gold);color:var(--gold);--hi:transparent;--lo:transparent;}
    .tm-none{padding:26px 16px;text-align:center;color:var(--dim);}
    .tm-link{display:block;min-height:48px;margin:12px auto 0;padding:8px 14px;border:0;background:transparent;color:#a9bdf6;font-size:14px;text-decoration:underline;text-underline-offset:4px;}
    .tm-drop{position:fixed;inset:0;z-index:95;display:flex;align-items:center;justify-content:center;background:rgba(6,10,30,.84);pointer-events:none;}
    .tm-drop>div{padding:34px 40px;border:4px dashed var(--gold);color:var(--gold);font-size:22px;}

    /* 選ぶ小窓 */
    .tm-one{max-width:560px;}
    .tm-grid{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:8px;}
    .tm-opt{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:0;min-height:48px;padding:6px 8px;background:linear-gradient(90deg,var(--c,transparent) 0 8px,transparent 8px),#1c2856;font-size:15px;line-height:1.25;text-align:center;}
    .tm-opt.on{--b:var(--gold);color:var(--gold);}

    /* くわしく */
    .tm-nav{display:flex;gap:7px;overflow-x:auto;margin:-3px 0 10px;scrollbar-width:none;}
    .tm-n{flex:none;padding:0;line-height:0;background:#0c1430;--b:var(--line);opacity:.75;}
    .tm-n.on{--b:var(--gold);opacity:1;}
    .tm-monsheet .moninfo>:first-child{position:relative;}
    .tm-monsheet .btn.small{min-height:44px;}
    .tm-cry{align-self:flex-start;}
    .tm-cry.fly{position:absolute;right:0;bottom:-3px;}
    .tm-gh{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 10px;margin-top:4px;}
    .tm-gh h3{font-size:16px;color:var(--gold);}
    .tm-gs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;margin:5px 0 4px;}
    .tm-g{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;min-width:0;min-height:46px;padding:3px 2px 5px;background:#1b2652;--b:var(--line);font-size:15px;line-height:1.25;}
    .tm-g:first-child{grid-column:span 2;}
    .tm-g.on{--b:var(--gold);background:#4a380c;color:var(--gold);}
    .tm-gd{display:flex;gap:5px;font-size:12px;white-space:nowrap;}
    .tm-gd:empty{display:none;}
    .tm-gd i{font-style:normal;}
    .tm-grow>p{padding:2px 3px 0;min-height:21px;}
    .tm-gd .up{color:#8ff0a4;}
    .tm-gd .dn{color:#ff9a8a;}
    .tm-mh{display:flex;align-items:center;gap:8px;min-height:44px;margin-top:4px;}
    .tm-mh h3{font-size:16px;color:var(--gold);}
    .tm-trio.mini b{display:none;}
    .tm-trio.mini{gap:3px;}
    .tm-mv{position:relative;display:block;width:calc(100% - 6px);padding:7px 11px 8px;background:#1b2652;font-size:16px;line-height:1.5;text-align:left;}
    .tm-mv.edit{--b:var(--line);}
    .tm-mv.edit .minfo>:not(:first-child){padding-right:58px;}
    .tm-mv.flat{background:#121a38;--b:#0a0f22;}
    .tm-go{position:absolute;right:9px;bottom:8px;padding:2px 7px 3px;font-size:13px;line-height:1.3;color:#cfe0ff;background:#2f56a8;}
    .tm-foot{flex:1;display:flex;gap:8px;}

    /* 技えらび */
    .tm-picksheet{height:92%;}
    .tm-picksheet>.body{display:flex;flex-direction:column;padding:0;overflow:hidden;}
    .tm-ptop{flex:none;padding:9px 11px 8px;background:#0e1633;border-bottom:3px solid #02040c;}
    .tm-ptop .seg button{min-height:44px;padding:4px 2px 6px;font-size:14px;}
    .tm-four{display:grid;grid-template-columns:1fr 1fr;gap:6px;}
    .tm-now{display:flex;align-items:center;gap:7px;min-width:0;min-height:44px;padding:4px 9px;background:#0b1230;--b:var(--line);font-size:15px;text-align:left;}
    .tm-now.on{--b:var(--gold);background:#4a380c;}
    .tm-nw{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.3;}
    .tm-nw .small{font-size:12px;line-height:1.3;}
    .tm-now.on .dim{color:#e6cf95;}
    .tm-did{min-height:21px;margin:5px 4px 3px;color:var(--dim);}
    .tm-did.on{color:#8ff0a4;}
    .tm-picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;padding:9px 0 2px;}
    .tm-picks .tm-word{grid-column:1/-1;}
    .tm-picks .tm-pick{max-width:none;}
    .tm-plist{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:0 10px 18px;}
    .tm-moves{display:grid;grid-template-columns:minmax(0,1fr);gap:9px;}
    .tm-h{grid-column:1/-1;position:sticky;top:0;z-index:3;margin:0 -10px;padding:9px 14px 6px;background:var(--panel);color:var(--gold);font-size:15px;}
    .tm-mv.has{--b:#8a6a1c;background:#2b2410;padding-top:5px;padding-bottom:5px;}
    .tm-mv.has .minfo>:not(:first-child){display:none;}
    .tm-late{display:block;color:#ffb27f;line-height:1.4;}
    .tm-mv.edit .tm-late{padding-right:58px;}
    .tm-mv.has .tm-late{display:none;}
    .tm-has{display:block;color:var(--gold);line-height:1.35;}
    .tm-has:empty{display:none;}
    .tm-stab{flex:none;padding:1px 6px 2px;font-size:12px;line-height:1.3;color:#2c1a00;background:var(--gold);}

    /* 読み込み */
    .tm-imp .wide{margin-bottom:4px;}
    .tm-re{display:flex;align-items:center;gap:9px;margin:9px 3px;padding:4px 6px 4px 8px;min-height:50px;background:#121b40;--b:var(--line);font-size:14px;line-height:1.45;}
    .tm-re.ok{--b:var(--ok);}
    .tm-re.ng{--b:var(--hot);background:#3a1420;padding:8px 10px;}
    .tm-re.ng>b{flex:none;width:24px;height:24px;line-height:23px;text-align:center;background:var(--hot);}
    .tm-re .btn{min-height:44px;}
    .tm-imp .tm-h{position:static;margin:14px 0 0;padding:0 3px;background:none;}
    .tm-guide{margin-top:18px;}
    .tm-guide ol{margin:7px 0 0;padding-left:22px;}

    /* チームを選ぶ */
    .tm-choose>footer .btn{flex:1 1 auto;padding-left:12px;padding-right:12px;text-wrap:balance;}
    .tm-cards{display:grid;grid-template-columns:minmax(0,1fr);gap:11px;margin-top:9px;}
    .tm-card{display:flex;flex-direction:column;gap:8px;min-width:0;padding:9px 12px 10px;background:#17224c;text-align:left;}
    .tm-card.on{--b:var(--gold);background:#2c3878;}
    .tm-ch,.tm-cf{display:flex;align-items:center;gap:9px;min-width:0;}
    .tm-cf{flex-wrap:wrap;gap:4px 14px;}
    .tm-cn{flex:1;min-width:0;font-size:18px;line-height:1.3;overflow-wrap:anywhere;}
    .tm-radio{flex:none;width:18px;height:18px;background:#0a1024;box-shadow:0 0 0 3px var(--line2);}
    .tm-card.on .tm-radio{background:var(--gold);box-shadow:0 0 0 3px var(--gold),inset 0 0 0 4px #2c1a00;}
    .tm-lack{flex:none;color:#ffc98a;}
    .tm-strip{display:inline-flex;gap:5px;min-width:0;}
    .tm-cs{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:6px 10px;min-width:0;}
    .tm-rest{display:inline-flex;flex-direction:column;align-items:flex-end;gap:2px;}
    .tm-rest>span:last-child{display:flex;gap:3px;opacity:.8;}
    .tm-face.help{opacity:.62;outline:2px dashed #ffc98a;outline-offset:-2px;}

    /* せまい所では、はじめから2段に決めとく。なりゆきで折れると「気づき」だけ下へ落ちて散らかる */
    @media (max-width:759px){
      .tm-dh{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 12px;}
      .tm-dh .tm-more-b{justify-self:end;}
    }
    /* 背の低いスマホ（ブラウザの帯が出とると、たいていここに入る）。窓を上いっぱいまで使って、技の頭が見えるようにする */
    @media (max-width:759px) and (max-height:760px){
      .veil>.tm-monsheet{max-height:calc(100% - 6px);}
      .tm-monsheet .moninfo{gap:9px;}
      .tm-monsheet .tm-nav{margin-bottom:7px;}
    }
    @media (max-width:380px){
      .tm-ty .chip{padding:0 4px;font-size:11px;}
      .tm-main{gap:7px;}
      .tm-bars i{width:3px;}
      .tm-row .tm-add{min-width:60px;margin-right:7px;}
      .tm-pick{padding:4px 8px;gap:3px;}
      .tm-nav{gap:5px;}
      .tm-picksheet>header h2{font-size:17px;line-height:1.25;}
    }
    @media (max-width:350px){
      .tm-row .tm-bars{display:none;}
    }
    @media (min-width:760px){
      .tm-body{display:grid;grid-template-columns:minmax(370px,39%) minmax(0,1fr);width:100%;max-width:1500px;margin:0 auto;padding:0;overflow:hidden;}
      .tm-a,.tm-b{display:block;min-height:0;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;padding-bottom:calc(20px + var(--safe-b));}
      .tm-b{border-left:3px solid #02040c;}
      .tm-wide{display:inline;}
      .tm-pick{max-width:none;}
      .tm-monsheet{max-width:880px;}
      .tm-monsheet .moninfo{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);grid-template-rows:auto auto auto 1fr;gap:12px 20px;}
      .tm-monsheet .moninfo>:nth-child(1){grid-area:1/1;}
      .tm-monsheet .moninfo>:nth-child(2){grid-area:2/1;}
      .tm-monsheet .moninfo>:nth-child(3){grid-area:3/1;align-content:flex-start;}
      .tm-monsheet .moninfo>.tm-grow{grid-area:4/1;}
      .tm-monsheet .tm-mh{grid-area:1/2;align-self:start;margin:0;}
      .tm-monsheet .moninfo>:last-child{grid-area:1/2/5/2;margin-top:50px;}
      .tm-picksheet{max-width:940px;}
      .tm-picks{grid-template-columns:minmax(0,1.6fr) repeat(3,minmax(0,1fr));}
      .tm-picks .tm-word{grid-column:auto;}
      .tm-four{grid-template-columns:repeat(4,1fr);}
      .tm-moves{grid-template-columns:repeat(2,minmax(0,1fr));}
      .tm-choose{max-width:860px;}
      .tm-cards{grid-template-columns:repeat(2,minmax(0,1fr));}
    }
    @media (min-width:760px) and (min-height:600px){
      .tm-tabs{flex-wrap:wrap;overflow:visible;}
      .tm-lt{position:sticky;top:0;z-index:10;background:#0e1735;padding-bottom:2px;box-shadow:0 3px 0 #02040c;}
      .tm-rows{padding-top:11px;}
    }
    @media (min-width:1510px){.tm-body{border:solid #02040c;border-width:0 3px;}}
    /* 横に持ったスマホ。高さが無いけん、技えらびは左右に割る */
    @media (max-height:520px) and (min-width:560px){
      .veil>.tm-monsheet,.veil>.tm-picksheet,.veil>.tm-choose,.veil>.tm-imp{max-width:none;}
      .tm-picksheet{height:96%;max-height:96%;}
      .tm-picksheet>.body{flex-direction:row;}
      .tm-ptop{width:46%;overflow-y:auto;border-bottom:0;border-right:3px solid #02040c;}
      .tm-four{grid-template-columns:1fr 1fr;}
      .tm-now{font-size:13px;padding-left:5px;padding-right:4px;gap:5px;}
      .tm-moves{grid-template-columns:minmax(0,1fr);}
      .tm-picks{grid-template-columns:repeat(3,minmax(0,1fr));}
      .tm-picks .tm-word{grid-column:1/-1;}
    }
    @media (max-width:350px),(min-width:760px) and (max-width:790px){.tm-cry.fly{position:static;}}      /* タイプの札とぶつかる幅だけ、下の段へおろす */
    /* 小さいスマホを横に持った時。舞台を貼りつけたままやと、一覧が1行半しか見えん */
    @media (max-height:520px) and (max-width:759px){.tm-dock{position:relative;}}
    @media (max-height:520px) and (min-width:636px) and (max-width:759px){.tm-rows{grid-template-columns:repeat(2,minmax(0,1fr));}.tm-row .tm-bars{display:none;}}
    /* 横に持つと高さが無い。押して選ぶ物を先に、見るだけの棒はその下に */
    @media (max-height:520px) and (min-width:760px){
      .veil>.tm-monsheet{max-height:calc(100% - 6px);}
      .tm-monsheet .moninfo>.tm-grow{grid-area:2/1;}
      .tm-monsheet .moninfo>:nth-child(2){grid-area:3/1;}
      .tm-monsheet .moninfo>:nth-child(3){grid-area:4/1;}
    }
    @media (prefers-reduced-motion:reduce){.tm-pop,.tm-slot .mon,.tm-slot.in .pic,.tm-stage.lit>canvas{animation:none;}}
  `);

  return { screens: { teams }, chooser, strip };
})();

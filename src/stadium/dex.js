/* ============================================================
   四皇スタジアム：使える四皇モンの一覧（図鑑）

   出どころは4つ。上にあるほど先に並べる。
     saved   … 制作ツールの「名前を付けて保存」。同じ開き方（オリジン）のときだけ見える
     baked   … data/monsters/ の個体。ビルドの時に HTML へ焼き込んである
     import  … この画面へ JSON を投げ込んだもの
     rental  … はじめから使えるレンタル
   どれも読むだけ。技の入れかえや並びは、この画面の編成データ（StSave）だけに書く。

   個体は `key`（"baked:ロッツォ" など）で指す。編成には key と技の指定しか入れん
   （写真ごと写すと、制作ツールで直しても古い姿のまま残る）。
   ============================================================ */
const StDex = (() => {
  const SRC_JP = { saved: '制作ツール', baked: '四皇モン', import: '読み込み', rental: 'レンタル' };
  let list = [], byKey = new Map();

  const nameOf = raw => StParty.text((raw && (raw.name || raw._slot || raw.id)) || 'ななし', 12) || 'ななし';

  /* 開発シェル越しやと写真と声がファイルの URL で入っとる。人へ送る時に困るけん、先に data URI へ直す */
  const urls = new Map();
  function toURI(u) {
    if (!u || typeof u !== 'string' || u.startsWith('data:')) return Promise.resolve(u || null);
    if (!urls.has(u)) urls.set(u, fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
      .then(b => new Promise((ok, ng) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = ng; f.readAsDataURL(b); }))
      .catch(() => null));
    return urls.get(u);
  }
  async function inline(raw) {
    const m = { ...raw, images: { ...(raw.images || {}) } };
    await Promise.all(Object.keys(m.images).map(async k => { const v = await toURI(m.images[k]); if (v) m.images[k] = v; else delete m.images[k]; }));
    if (m.cry && m.cry.data) { const v = await toURI(m.cry.data); m.cry = { ...m.cry, data: v }; }
    return m;
  }

  function rebuild(saved) {
    const out = [], names = new Set();
    const add = (src, id, raw, name) => {
      let key = src + ':' + id, n = 2;
      while (out.some(x => x.key === key)) key = src + ':' + id + '#' + n++;
      out.push({ key, src, raw, name: name || nameOf(raw) });
    };
    for (const m of saved) { add('saved', m._slot || nameOf(m), m); names.add(nameOf(m)); }
    /* 同じ名前が制作ツール側に居るなら、そっちが新しい。焼き込みは出さん */
    for (const m of (typeof ST_BAKED !== 'undefined' ? ST_BAKED : [])) if (!names.has(nameOf(m))) add('baked', nameOf(m), m);
    for (const m of StSave.d.imports) add('import', nameOf(m), m);
    for (const r of (typeof StRental !== 'undefined' ? StRental.LIST : [])) add('rental', r.id, r, r.name);
    list = out; byKey = new Map(out.map(x => [x.key, x]));
    cache.clear(); follow();
  }
  /* 制作ツールで保存し直すと、同じ子の指し先が baked:○○ から saved:○○ に替わる（消したら逆へ戻る）。
     そのままやと編成で「見つかりません」になって、試合から黙って抜ける。同じ名前の子が居るなら、そっちを指し直す */
  function follow() {
    for (const t of StSave.d.teams) for (const m of t.mons) {
      if (byKey.has(m.key)) continue;
      const n = String(m.key).replace(/^[a-z]+:/, '').replace(/#\d+$/, ''), e = list.find(x => x.src !== 'rental' && x.name === n);
      if (e && !t.mons.some(o => o.key === e.key)) m.key = e.key;
    }
  }

  async function load() {
    let saved = [];
    try { saved = ROSTER.saved().filter(m => m && typeof m === 'object' && !Array.isArray(m)); } catch (e) { saved = []; }      // 置き場の中身が1つこわれとるだけで、画面ごと立ち上がらんようにはせん
    rebuild(saved);                                 // まず出す。URL を直すのは後から
    if (saved.some(m => Object.values(m.images || {}).concat(m.cry && m.cry.data || []).some(u => typeof u === 'string' && !u.startsWith('data:'))))
      rebuild(await Promise.all(saved.map(inline)));
    return list;
  }

  /* 編成の1枠 {key, moves, style} → 試合用データ。居らん key は null（制作ツールで消した等） */
  const cache = new Map();
  function build(slot) {
    const e = slot && byKey.get(slot.key);
    if (!e) return null;
    const refs = slot.moves && slot.moves.length ? slot.moves : null, id = e.key + '|' + (slot.style || '') + '|' + (refs || []).join('|');
    if (!cache.has(id)) {
      const o = { uid: e.key, refs, src: e.src, style: slot.style };
      let d = null;
      try { d = e.src === 'rental' ? StParty.fromRental(e.raw, o) : StParty.fromMaker(e.raw, o); }
      catch (x) { console.warn('[図鑑] 読めん個体', e.key, x); }                    // 1体こわれとるだけで、全員が出られんくなったら困る
      cache.set(id, d);
    }
    return cache.get(id);
  }

  /* この子が使える技ぜんぶ（編成の「技をえらぶ」） */
  function pool(key) {
    const e = byKey.get(key);
    if (!e) return [];
    if (e.src !== 'rental') return StParty.pool(e.raw);
    /* レンタルは自分の4本を先に。その下は技棚ぜんぶ */
    const mine = (e.raw.moves || []).map(n => ({ ref: 'l:' + n, from: 'own', move: StParty.byName(n) })).filter(x => x.move);
    const seen = new Set(mine.map(x => x.move.name));
    return mine.concat(StParty.pool(null).filter(x => !seen.has(x.move.name)));
  }
  /* 今その子に付いとる技の指定。編成をいじり始める時の出発点 */
  function refsOf(slot) {
    const m = build(slot);
    return m ? m.moves.map(x => x.id) : [];
  }

  /* ---------- 読み込み（制作ツールの「■ JSON」） ---------- */
  function add(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, msg: '四皇モンの JSON ではないようです' };
    if (raw.mon && typeof raw.mon === 'object') raw = raw.mon;           // 草むら（Wild Pool）の形でも受ける
    if (!raw.stats || !raw.types) return { ok: false, msg: '能力かタイプが入っていません。制作ツールの「JSON」で書き出したファイルを入れてください' };
    if (StSave.d.imports.length >= StSave.IMPORTS_MAX) return { ok: false, msg: '読み込めるのは' + StSave.IMPORTS_MAX + '体までです。先にどれかを消してください' };
    /* 同じ名前でも上書きせん。番号を振って、かぶったことを伝える */
    const want = nameOf(raw), used = new Set(StSave.d.imports.map(nameOf));
    let name = want, n = 2;
    while (used.has(name)) name = Array.from(want).slice(0, 10).join('') + n++;
    const keep = { name, types: raw.types, stats: raw.stats, per: raw.per, moves: raw.moves, customMoves: raw.customMoves, excludeBuiltin: raw.excludeBuiltin,
      images: {}, img: raw.img, scale: raw.scale, dy: raw.dy, shadow: raw.shadow, summon: raw.summon, cry: raw.cry, idleMotion: raw.idleMotion };
    for (const k of StParty.SLOTS) { const v = raw.images && raw.images[k]; if (typeof v === 'string' && v.startsWith('data:image/')) keep.images[k] = v; }
    StSave.d.imports.push(keep);
    const ok = StSave.save(true);
    refresh();
    return { ok: true, key: 'import:' + name, name, msg: (name !== want ? '同じ名前がいたので「' + name + '」として' : '「' + name + '」を') + '読み込みました' + (ok ? '' : '（保存はできていません）') };
  }
  function remove(key) {
    const e = byKey.get(key);
    if (!e || e.src !== 'import') return false;
    StSave.d.imports = StSave.d.imports.filter(m => m !== e.raw);
    StSave.save(true); refresh();
    return true;
  }
  /* saved は読み直さんで、読み込み分だけ差し替える */
  function refresh() { rebuild(list.filter(x => x.src === 'saved').map(x => x.raw)); }

  /* ---------- 絵 ---------- */
  const pics = new WeakMap();
  const loadImg = src => new Promise(ok => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src; });

  /* 写真が1枚も無い子の仮の姿。タイプの色で、名前から毎回同じ形になる */
  function blob(def, face) {
    const S = 96, N = 24, px = S / N, c = mkCv(S, S), g = c.getContext('2d');
    const seed = Array.from(def.name).reduce((a, ch) => (a * 33 + ch.codePointAt(0)) | 0, 11), rng = new RNG(seed >>> 0 || 1);
    const col = TYPES[def.types[0]] || '#8899aa', rgb = hexRGB(col), sh = k => 'rgb(' + rgb.map(v => Math.round(StCfg.clamp(v * k, 0, 255))).join() + ')';
    const pal = [sh(1.25), sh(1), sh(0.7)];
    for (let y = 0; y < N; y++) for (let x = 0; x < N / 2; x++) {
      const dx = (x - N / 4) / (N / 4), dy = (y - N / 2) / (N / 2), d = Math.sqrt(dx * dx + dy * dy * 0.8);
      const r = rng.next(), k = rng.int(0, 2);
      if (r >= 1 - d * 0.85) continue;
      g.fillStyle = pal[k]; g.fillRect(x * px, y * px, px, px); g.fillRect((N - 1 - x) * px, y * px, px, px);
    }
    if (face === 'back') return c;
    const ey = 9, ex = 6, rx = N - 3 - ex;
    for (const x of [ex, rx]) {
      g.fillStyle = face === 'hurt' ? '#101018' : '#ffffff'; g.fillRect(x * px, ey * px, px * 3, face === 'hurt' ? px : px * 3);
      if (face !== 'hurt') { g.fillStyle = '#101018'; g.fillRect((x + 1) * px, (ey + 1) * px, px * 1.5, px * 1.5); }
      if (face === 'attack') { g.fillStyle = '#101018'; g.fillRect(x * px, (ey - 1) * px, px * 3, px); }
    }
    return c;
  }

  /* → {normal, attack, hurt, back, summon}（canvas か Image）。足りん枠は通常の写真で埋める。
     制作ツールの「通常を入れたら残りへ写す」と同じ決まり */
  function images(def) {
    const L = def.look;
    if (pics.has(L)) return pics.get(L);
    const p = (async () => {
      const o = {}, src = L.images || {};
      if (!Object.keys(src).length && L.art && typeof StSprites !== 'undefined') Object.assign(o, StSprites.images(L.art) || {});
      await Promise.all(Object.keys(src).map(async k => { const im = await loadImg(src[k]); if (im) o[k] = im; }));
      if (!o.normal) o.normal = o.back || o.attack || o.summon || o.hurt || blob(def, 'normal');
      if (!Object.keys(src).length && !L.art) for (const k of ['attack', 'hurt', 'back']) o[k] = blob(def, k);
      for (const k of StParty.SLOTS) if (!o[k]) o[k] = o.normal;
      o.dot = !Object.keys(src).length;               // ドット絵か写真か（縮め方を変える）
      return o;
    })();
    pics.set(L, p);
    return p;
  }

  /* ---------- 編成 ---------- */
  /* はじめて開いた人のチーム：四皇モンを先に、足りん分はレンタル */
  function starter() {
    const mine = list.filter(x => x.src !== 'rental'), ren = list.filter(x => x.src === 'rental');
    return { name: 'チーム1', mons: mine.concat(ren).slice(0, 6).map(x => ({ key: x.key, moves: [] })) };
  }
  function ensureTeam() {
    const S = StSave.d;
    if (!S.teams.length) { S.teams.push(starter()); S.use = 0; StSave.save(); }
    return S.teams[S.use] || S.teams[0];
  }
  /* 編成 → 先頭から n 体の試合用データ。消えた子は飛ばして、足りん分はレンタルで埋める */
  function teamDefs(team, n) {
    const out = (team ? team.mons : []).map(build).filter(Boolean).slice(0, n);
    for (const x of list) { if (out.length >= n) break; if (!out.some(d => d.uid === x.key)) take(out, x.key); }
    return out;
  }

  const take = (out, key, style) => { const d = build({ key, moves: [], style }); if (d) out.push(d); };
  /* CPU も、育てて出してくる（持ち味を伸ばすことが多い）。どう育てたかは相手には見せんけん、
     「思ったより速い、これは速攻やな」と戦いながら読むのは、人が相手の時と同じ */
  function habit(key, rng) {
    const d = build({ key, moves: [] }), S = StCfg.STYLES, w = S.map(x => { const up = Object.keys(x.d).find(k => x.d[k] > 0); return !up ? 1 : d ? 0.4 + (d.stats[up] / 60) ** 2 : 0; });
    let r = rng.next() * w.reduce((a, b) => a + b, 0), i = 0;
    while (i < S.length - 1 && (r -= w[i]) > 0) i++;
    return S[i].k;
  }
  /* CPU の手持ち。種から決めるけん、同じ種なら同じ顔ぶれ・同じ育ち */
  function random(n, seed, o) {
    o = o || {};
    const rng = new RNG(seed >>> 0 || 1), bag = list.filter(x => (o.src ? o.src.includes(x.src) : true) && !(o.avoid || []).includes(x.key)), out = [];
    const draw = key => take(out, key, habit(key, rng));
    while (bag.length && out.length < n) draw(bag.splice(rng.int(0, bag.length - 1), 1)[0].key);
    for (let i = 0; out.length < n && list.length && i < 999; i++) draw(list[(rng.int(0, 999) + i) % list.length].key);
    return out;
  }

  return { SRC_JP, load, refresh, get list() { return list; }, get: k => byKey.get(k) || null, build, pool, refsOf, add, remove, images, blob, starter, ensureTeam, teamDefs, random, nameOf };
})();

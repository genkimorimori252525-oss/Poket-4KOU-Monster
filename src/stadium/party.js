/* ============================================================
   四皇スタジアム：個体 → 試合用データ（MonDef）

   制作ツールの個体・レンタル・人から届いた個体を、同じ1つの形に揃える。
   **元のデータには一切書き戻さん**（にーくらの保存個体と自作技に指1本触れん）。

   人から届いた個体は必ず sanitize() を通す。技の絵（fx）は全員の画面で動く
   データやけん、数を盛られると全員の画面が固まる。だから桁を全部ここで丸める。
   ============================================================ */
const StParty = (() => {
  const { clamp, STAT, PER, RULE } = StCfg;
  const SLOTS = ['normal', 'attack', 'hurt', 'back', 'summon'], RANGES = Object.keys(StCfg.BEATS);
  const MOVES_MAX = 4;
  /* 1本の技しか持っとらん個体の空きを埋めるときに、勝手に配らん技（その子専用のつもりで作られたもの） */
  const NO_AUTO = { '亜空切断': 1, '灼熱弾': 1, '爆撃': 1, '斎藤尻隠れ': 1, 'ときのほうこう': 1, 'ビック尻ドロップ': 1, '２ボルト': 1 };

  const num = (v, d) => { const n = typeof v === 'number' || typeof v === 'string' ? +v : NaN; return Number.isFinite(n) ? n : d; };
  const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
  const int = (v, a, b, d) => Math.round(clamp(num(v, d), a, b));
  const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));

  /* 制御文字・向きを変える文字・結合文字の積み上げを落とす。名前が画面を壊さんように。
     文字と数だけ通す。箱が入っとるのをそのまま String() に渡したら「[object Obje」という名前の子ができるし、toString を書きかえた箱なら転ぶ */
  function text(s, max) {
    s = (typeof s === 'string' || typeof s === 'number' ? String(s) : '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
      .replace(/([\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u20d0-\u20ff\ufe20-\ufe2f]{2})[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u20d0-\u20ff\ufe20-\ufe2f]+/g, '$1')
      .trim();
    return Array.from(s).slice(0, max || 16).join('');
  }

  const typeOf = t => (own(TYPES, t) ? t : null);

  /* ---------- 技 ---------- */
  /* どこから来た技でも MoveDef に揃える。fx は必ず写しを持つ（元の技を触らん） */
  function move(o, id) {
    o = o || {};
    const b = o.battle && typeof o.battle === 'object' ? { ...o.battle, name: o.name, fx: o.fx, audio: o.audio } : o;
    const kind = b.kind === 'support' ? 'support' : 'attack';
    const fx = b.fx && typeof b.fx.generator === 'string' && b.fx.generator ? clone(b.fx) : makeSpec('projectile', 918273, String(b.name || '技'), '炎');
    const e = b.effect && typeof b.effect === 'object' ? b.effect : null;
    const m = {
      id: String(id || text(b.id || b.name, 40) || 'mv'),
      name: text(b.name || b.id || '技', 16) || '技',
      type: typeOf(b.type) || 'ノーマル',
      power: kind === 'support' ? 0 : clamp(num(b.power, 20), 1, RULE.powerMax),
      cast: clamp(num(b.cast, 0.3), 0, RULE.castMax),
      cooldown: clamp(num(b.cooldown, 2.4), 0, RULE.cooldownMax),
      range: MOVE_RANGE.rangeOf({ range: RANGES.includes(b.range) ? b.range : null, fx }),
      kind,
      effect: kind === 'support' ? {
        stat: ['atk', 'def', 'eva', 'spd'].includes(e && e.stat) ? e.stat : null,
        delta: clamp(num(e && e.delta, 20), -25, 25),
        dur: clamp(num(e && e.dur, 15), 3, 20),
        target: (e && e.target === 'foe') ? 'foe' : 'self'
      } : null,
      fx, audio: Array.isArray(b.audio) ? clone(b.audio) : []
    };
    return m;
  }

  const library = () => (typeof STARTER_MOVES !== 'undefined' ? STARTER_MOVES : []);
  const arr = v => (Array.isArray(v) ? v : []);          // 手で直した JSON は、並びのはずの所に別の物が入っとることがある
  /* 名前で技棚を引く。同じ名前が2つあったら先に書いてあるほう */
  function byName(name) {
    const r = library().find(x => x.name === name);
    return r ? move(r, 'l:' + name) : null;
  }
  /* 技の指定: 'c:自作技ID' 'b:内蔵技ID' 'l:技棚の名前' */
  function byRef(raw, ref) {
    const k = String(ref).slice(0, 2), v = String(ref).slice(2);
    if (k === 'l:') return byName(v);
    if (k === 'b:') return own(MOVES, v) && !/^st:/.test(v) ? move({ ...MOVES[v], audio: null }, 'b:' + v) : null;
    if (k === 'c:') { const c = arr(raw && raw.customMoves).find(x => x && x.id === v); return c ? move(c, 'c:' + v) : null; }
    return null;
  }

  /* その子が使える技ぜんぶ。編成画面の「技をえらぶ」に出す順 */
  function pool(raw) {
    const out = [], seen = {};
    const add = (ref, from) => {
      const m = byRef(raw, ref);
      if (!m || seen[m.name]) return;
      seen[m.name] = 1; out.push({ ref, from, move: m });
    };
    const ex = arr(raw && raw.excludeBuiltin);
    for (const c of arr(raw && raw.customMoves)) if (c && c.id && typeof c.id === 'string') add('c:' + c.id, 'own');
    for (const id of arr(raw && raw.moves)) if (own(MOVES, id)) add('b:' + id, 'own');
    for (const id of ['shakunetsu', 'suidan', 'beam', 'slash', 'bolt', 'akuu'])
      if (MOVES[id] && !ex.includes(id)) add('b:' + id, 'builtin');
    for (const r of library()) add('l:' + r.name, 'library');
    return out;
  }

  /* 制作ツールで選んどる「覚える技」。無い技は飛ばす */
  function ownRefs(raw) {
    const out = [];
    for (const id of arr(raw && raw.moves)) {
      const key = typeof id === 'string' ? id : (id && id.id);
      if (!key) continue;
      if (arr(raw && raw.customMoves).some(c => c && c.id === key)) out.push('c:' + key);
      else if (own(MOVES, key)) out.push('b:' + key);
    }
    return out.slice(0, MOVES_MAX);
  }

  const waitOf = cd => { for (const [lim, w] of RULE.waits) if (cd <= lim) return w; return 3; };
  const catOf = m => (m.kind === 'support' ? 'support' : m.range);

  /* 4本に足りん分を、その子のタイプと性格から選んで埋める。
     乱数は名前から決めるけん、同じ子にはいつも同じ技が付く。 */
  function autoFill(mon, have) {
    const out = have.slice();
    const names = new Set(out.map(m => m.name));
    const seed = Array.from(mon.name + '/' + mon.types.join()).reduce((a, c) => (a * 31 + c.codePointAt(0)) | 0, 7);
    const wantSupport = (mon.stats.int + mon.per.caut - mon.per.aggr) > 45;
    let turn = 0;
    while (out.length < MOVES_MAX) {
      const cats = {}; let light = 0, heavy = 0, stab = 0, sup = 0;
      for (const m of out) {
        cats[catOf(m)] = (cats[catOf(m)] || 0) + 1;
        if (m.kind === 'support') sup++; else if (waitOf(m.cooldown) === 0) light++;
        if (waitOf(m.cooldown) >= 3) heavy++;
        if (mon.types.includes(m.type)) stab++;
      }
      let best = null, bs = -Infinity, i = 0;
      for (const r of library()) {
        i++;
        if (NO_AUTO[r.name] || names.has(r.name)) continue;
        const m = move(r, 'l:' + r.name), w = waitOf(m.cooldown);
        let s = hash3(seed, i, turn) * 16;
        if (m.kind === 'support') s += (wantSupport && !sup) ? 16 : -30;
        else {
          s += m.power * 0.35;
          if (mon.types.includes(m.type)) s += stab < 2 ? 26 : 6;
          if (!cats[m.range]) s += 18;                      // 三すくみの手を揃える
          if (!light) s += w === 0 ? 20 : 0;                // 毎ターン撃てる技が1本も無いと手が止まる
          if (w >= 3) s += heavy ? -40 : -6;
          if (out.some(x => x.type === m.type)) s -= 5;
        }
        if (s > bs) { bs = s; best = m; }
      }
      if (!best) break;
      best.auto = true; names.add(best.name); out.push(best); turn++;
    }
    return out;
  }

  /* 使う4本を決めてから、その4本でコストを出す（今の CostCalculator をそのまま通す） */
  function costOfMon(stats, moves) {
    const ids = moves.map((m, i) => { const id = 'st:cost:' + i; MOVES[id] = m; return id; });
    const c = costOf({ stats, moves: ids }).cost;
    for (const id of ids) delete MOVES[id];
    return c;
  }

  /* 育て方を乗せた能力。def.stats は育てる前のまま持っておき、試合を作る時に StEngine がここを通す */
  const styleOf = k => StCfg.STYLES.find(x => x.k === k) || StCfg.STYLES[0];
  function raised(stats, k) {
    const d = styleOf(k).d, r = {};
    for (const s of STAT) r[s] = clamp(Math.round(stats[s] + (d[s] || 0)), 1, 100);
    return r;
  }

  function look(raw) {
    const img = {}, src = raw.images || {}, images = {};
    for (const k of SLOTS) {
      const c = (raw.img && raw.img[k]) || {};
      img[k] = { scale: clamp(num(c.scale, 1), 0.2, 4), dy: clamp(num(c.dy, 0), -120, 120) };
      if (typeof src[k] === 'string' && src[k]) images[k] = src[k];
    }
    const sh = raw.shadow || {}, su = raw.summon || {}, cr = raw.cry || {}, cid = text(cr.id, 40);
    return {
      images, img, scale: clamp(num(raw.scale, 1), 0.2, 4), dy: clamp(num(raw.dy, 0), -120, 120),
      idleMotion: raw.idleMotion !== false,
      shadow: { scale: clamp(num(sh.scale, 1), 0, 4), flat: clamp(num(sh.flat, 1), 0, 4), dx: clamp(num(sh.dx, 0), -120, 120),
                dy: clamp(num(sh.dy, 0), -120, 120), alpha: clamp(num(sh.alpha, 0.24), 0, 1), follow: clamp(num(sh.follow, 0), 0, 1) },
      summon: { style: su.style === 'wild' ? 'wild' : 'trainer', cryDelay: clamp(num(su.cryDelay, 0.5), 0, 2),
                land: (Array.isArray(su.land) ? su.land : []).slice(0, 24).map(x => ({
                  img: SLOTS.includes(x && x.img) ? x.img : 'normal', dur: clamp(num(x && x.dur, 0.2), 0.01, 0.5), shake: clamp(num(x && x.shake, 0), 0, 12) })) },
      cry: cid ? { id: cid, vol: clamp(num(cr.vol, 1), 0, 2), rate: clamp(num(cr.rate, 1), 0.3, 3),
                     data: typeof cr.data === 'string' ? cr.data : null, label: text(cr.label || '', 24) } : null,
      art: null
    };
  }

  function stats(o) { const r = {}; for (const k of STAT) r[k] = int(o && o[k], 1, 100, 50); return r; }
  function per(o) { const r = {}; for (const k of PER) r[k] = int(o && o[k], 0, 100, 50); return r; }
  function types(a) {
    const t1 = typeOf(a && a[0]) || 'ノーマル', t2 = typeOf(a && a[1]);
    return [t1, t2 && t2 !== t1 ? t2 : null];
  }

  /* 制作ツールの個体（snapshot の形）→ MonDef。refs を渡せばその技、無ければ「覚える技」＋補完 */
  function fromMaker(raw, o) {
    raw = raw || {}; o = o || {};
    const m = {
      uid: String(o.uid || text(raw.id || raw.name, 40) || 'mon'),
      name: text(raw.name || raw._slot || raw.id || 'ななし', 12) || 'ななし',
      types: types(raw.types), stats: stats(raw.stats), per: per(raw.per), style: styleOf(o.style).k, cost: 1, src: o.src || 'saved', moves: [], look: look(raw)
    };
    const refs = Array.isArray(o.refs) && o.refs.length ? o.refs : ownRefs(raw);
    for (const r of refs) { const mv = byRef(raw, r); if (mv && m.moves.length < MOVES_MAX && !m.moves.some(x => x.name === mv.name)) m.moves.push(mv); }
    m.moves = autoFill(m, m.moves);
    m.cost = costOfMon(m.stats, m.moves);
    return m;
  }

  /* レンタル（StRental の1件）→ MonDef */
  function fromRental(r, o) {
    o = o || {};
    const m = {
      uid: String(o.uid || r.id), name: r.name, types: types(r.types), stats: stats(r.stats), per: per(r.per),
      style: styleOf(o.style).k, cost: 1, src: 'rental', moves: [], look: look({ img: r.img, shadow: r.shadow, summon: r.summon, cry: r.cry }), say: r.say || ''
    };
    m.look.art = r.art || r.id;
    const refs = Array.isArray(o.refs) && o.refs.length ? o.refs : (r.moves || []).map(n => 'l:' + n);
    for (const x of refs) { const mv = byRef(null, x); if (mv && m.moves.length < MOVES_MAX) m.moves.push(mv); }
    m.moves = autoFill(m, m.moves);
    m.cost = costOfMon(m.stats, m.moves);
    return m;
  }

  /* ---------- 消毒：人から届いたデータ ---------- */
  const CAP = {   // [最小, 最大]。ここに無い数値は ±400 に丸める
    seed: [0, 4294967295], size: [0.5, 260], width: [1, 160], height: [1, 200], arcDeg: [0, 360], thickness: [1, 60], reach: [0, 160],
    cage: [10, 160], fieldSize: [10, 260], duration: [0.15, 6], dur: [0.01, 6], lockTarget: [0, 5], off: [0, 3], charge: [0, 1.6],
    fire: [0, 0.6], sustain: [0, 1.6], fade: [0, 1.6], burst: [0, 1.6], interval: [0.02, 1], timeScale: [0.25, 3], hitAt: [0.05, 0.98],
    dropAt: [0.05, 0.95], strength: [0, 1], power: [0, 30], times: [1, 8], speed: [40, 700], rate: [0, 3],
    frames: [1, 16], shards: [0, 40], cracks: [0, 60], dust: [0, 90], specks: [0, 40], amount: [1, 40], count: [1, 10], hits: [1, 14],
    particles: [1, 90], flames: [0, 90], embers: [0, 90], rings: [0, 12], segments: [1, 24], branches: [0, 10], bolts: [0, 16], steps: [1, 14],
    columns: [1, 24], crowns: [1, 28], dots: [1, 16], hops: [1, 16], bubbles: [0, 40], echoes: [0, 10], blocks: [1, 30], sunRays: [0, 30],
    leaves: [0, 50], orbitals: [0, 12], grips: [1, 20], debris: [0, 50], timeRings: [1, 30], voltage: [0, 12], pressure: [0, 24],
    squeeze: [0, 1.5], jag: [0, 4], spin: [-20, 20], length: [0, 60]
  };
  const COLOR = /^#[0-9a-fA-F]{3,8}$/, WORD = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
  function fxNode(o, depth, left) {
    if (depth > 6 || !o || typeof o !== 'object') return null;
    if (Array.isArray(o)) {
      const a = [];
      for (const v of o.slice(0, 12)) {
        if (--left.n < 0) break;
        if (typeof v === 'number') a.push(clamp(num(v, 1), -400, 400));
        else if (typeof v === 'string') { if (COLOR.test(v)) a.push(v); }
        else if (v && typeof v === 'object') { const c = fxNode(v, depth + 1, left); if (c) a.push(c); }
      }
      return a;
    }
    const r = {};
    for (const k of Object.keys(o).slice(0, 60)) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,24}$/.test(k) || k in Object.prototype || k === 'prototype' || --left.n < 0) continue;      // toString などの名前で数を入れられると、CAP の表から関数が返って NaN になる
      const v = o[k];
      if (typeof v === 'number') { const c = CAP[k] || [-400, 400]; r[k] = clamp(num(v, c[0]), c[0], c[1]); }
      else if (typeof v === 'boolean' || v === null) r[k] = v;
      else if (typeof v === 'string') {
        if (k === 'name' || k === 'palKey') r[k] = text(v, 24);
        else if (COLOR.test(v) || WORD.test(v)) r[k] = v;
      } else if (v && typeof v === 'object') { const c = fxNode(v, depth + 1, left); if (c) r[k] = c; }
    }
    return r;
  }
  const knownGen = g => typeof g === 'string' && WORD.test(g) && (own(DEFAULTS, g) || own(globalThis.REBUILT_MOVE_META || {}, g));
  function sanitizeFx(fx) {
    const safe = fx && typeof fx === 'object' && knownGen(fx.generator) ? fxNode(fx, 1, { n: 500 }) : null;
    if (!safe) return makeSpec('projectile', 918273, '技', '炎');
    /* 一番多い枝で足りんキーは既定値で埋める（欠けたまま渡すと描画の中で NaN になる） */
    const base = own(DEFAULTS, safe.generator) ? clone(DEFAULTS[safe.generator]) : {};
    const f = { ...base, ...safe };
    const pal = (Array.isArray(f.palette) ? f.palette : []).filter(c => COLOR.test(c)).slice(0, 8);
    while (pal.length < 4) pal.push(['#ffffff', '#ffd44a', '#ff7a18', '#c8260c'][pal.length]);
    f.palette = pal;
    if (f.impact && !(Array.isArray(f.impact.palette) && f.impact.palette.length >= 4)) f.impact.palette = pal.slice(0, 4);
    f.screen = f.screen && typeof f.screen === 'object' && !Array.isArray(f.screen) ? f.screen : {};
    const AT = ['cast', 'fire', 'impact'];
    f.motions = (Array.isArray(f.motions) ? f.motions : []).slice(0, 8)
      .filter(x => x && WORD.test(x.anim || '') && (typeof ANIMS === 'undefined' || Object.prototype.hasOwnProperty.call(ANIMS, x.anim)))
      .map(x => ({ anim: x.anim, at: AT.includes(x.at) ? x.at : 'fire', off: clamp(num(x.off, 0), 0, 2), dur: clamp(num(x.dur, 0.75), 0.05, 5) }));
    f.parts = (Array.isArray(f.parts) ? f.parts : []).slice(0, 6).filter(x => x && knownGen(x.generator)).map(x => ({ ...clone(DEFAULTS[x.generator] || {}), ...x, palette: Array.isArray(x.palette) && x.palette.length >= 4 ? x.palette : pal.slice(0, 4) }));
    if (f.shatter && typeof f.shatter !== 'object') delete f.shatter;
    f.timeScale = clamp(num(f.timeScale, 1), 0.25, 3);
    f.seed = Math.round(clamp(num(f.seed, 1), 1, 4294967295));
    f.id = text(f.id, 40) || 'fx'; f.name = text(f.name, 24) || '技';
    return f;
  }

  const IMG_URI = /^data:image\/(png|webp|jpeg|gif);base64,[A-Za-z0-9+/=]+$/;
  const SND_URI = /^data:audio\/[a-z0-9.+-]+(;codecs=[a-z0-9.,"' -]+)?;base64,[A-Za-z0-9+/=]+$/i;
  const LIMIT = { image: 400 * 1024, images: 1200 * 1024, cry: 400 * 1024 };

  /* 届いた MonDef を、信じてよい形に組み直す。読めんかったら null */
  function sanitize(x) {
    if (!x || typeof x !== 'object') return null;
    const L = x.look && typeof x.look === 'object' ? x.look : {};
    const m = {
      uid: text(x.uid, 40) || 'mon', name: text(x.name, 12) || 'ななし',
      types: types(x.types), stats: stats(x.stats), per: per(x.per), style: styleOf(x.style).k, cost: 1,
      src: ['saved', 'baked', 'rental', 'import', 'guest'].includes(x.src) ? x.src : 'guest', moves: [], look: look({ ...L })
    };
    let total = 0;
    for (const k of SLOTS) {
      const s = m.look.images[k];
      if (!s) continue;
      total += s.length;
      if (s.length > LIMIT.image || total > LIMIT.images || !IMG_URI.test(s)) delete m.look.images[k];
    }
    const c = m.look.cry;
    if (c && c.data && (c.data.length > LIMIT.cry || !SND_URI.test(c.data))) c.data = null;
    m.look.art = typeof L.art === 'string' && /^[a-z0-9_]{1,16}$/.test(L.art) ? L.art : null;
    for (const v of (Array.isArray(x.moves) ? x.moves : []).slice(0, MOVES_MAX)) {
      if (!v || typeof v !== 'object') continue;
      const mv = move({ ...v, battle: null, fx: sanitizeFx(v.fx) }, text(v.id, 40) || 'mv');
      if (m.moves.some(q => q.name === mv.name)) continue;      // 同じ技を4つ持たせたら、休みを待たずに大技を撃ち続けられる
      mv.audio = (Array.isArray(v.audio) ? v.audio : []).slice(0, 8).filter(a => a && typeof a.id === 'string' && WORD.test(a.id))
        .map(a => ({ id: a.id, at: ['cast', 'fire', 'impact'].includes(a.at) ? a.at : 'fire', off: clamp(num(a.off, 0), 0, 3), vol: clamp(num(a.vol, 1), 0, 1.5), rate: clamp(num(a.rate, 1), 0.3, 3) }));
      m.moves.push(mv);
    }
    m.moves = autoFill(m, m.moves);
    m.cost = costOfMon(m.stats, m.moves);
    return m;
  }

  return { SLOTS, MOVES_MAX, LIMIT, text, move, byName, byRef, pool, ownRefs, autoFill, costOfMon, styleOf, raised, waitOf, catOf, fromMaker, fromRental, sanitize, sanitizeFx, clone };
})();

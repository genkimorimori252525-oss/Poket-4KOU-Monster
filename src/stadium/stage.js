/* ============================================================
   四皇スタジアム：舞台（docs/設計_四皇スタジアム.md §5.4）

   イベント列を順番に絵にする。勝ち負けはもう決まっとって、ここは見せるだけ。

   ・時計は update(dt) だけ。待ちは全部「進行」（ジェネレータ）の yield で数える。
     setTimeout で待つと、早送りも「とばす」も効かんくなる
   ・どのイベントも「見せる（show）」と「数字を合わせる（apply）」に分けとる。
     見せる方が途中で転んでも、飛ばされても、合わせる方は必ず通る＝試合が止まらん
   ・play() の最後は必ず batch.view に合わせ直す（sync）。だから途中の絵は思いきり遊んでよい
   ・絵は既存の spawnFX / spawnSubFX / ANIMS / drawSummon をそのまま使う。技ごとのコードは書かん（掟3）
   ・揺らぎは hash3 だけ。素の乱数は使わん（掟1）

   並びは  1 数字と小道具 / 2 字 / 3 四皇モンの絵 / 4 体 / 5 舞台の骨 / 6 イベントの見せ方 /
           7 技 / 8 相殺 / 9 大きな幕 / 10 描く
   ============================================================ */
const StStage = (() => {

  /* ============================================================
     1. 数字と小道具
     ============================================================ */
  const { SIDE, RANGE_ICON, RANGE_COL, BEATS, SHOUT, STATUS, STAT_JP, clamp } = StCfg;
  const W = 384, H = 216, FULL = 288;      // 舞台は上の 216。下の 72 は会話の枠
  const PAD = 8;                           // 背景のはみ出し。画面を揺らしても端に隙間が出ん幅
  const TAU = Math.PI * 2;
  const FACE = 'px "DotGothic16","MS Gothic","Hiragino Kaku Gothic ProN",monospace';
  const NAVY = '#0b1024', GOLD = '#ffc83a';
  const CATS = ['melee', 'ranged', 'remote', 'support'];

  /* 演出の秒（速さ×1 の時）。手ざわりを変えたい時はここだけ見ればよい */
  const SEC = {
    call: 0.42, callTight: 0.24,             // 名乗り。技の名前を読むまでの間（2体以上並ぶ形は、手数が多いぶん短く）
    prep: 0.27, prepMax: 0.30, big: 0.16, bigTight: 0.08,    // 構え（溜めの長い技ほど少し長い） ／ 大技は、さらにこれだけ溜める
    hush: 0.13, freeze: 0.08,                // 大技だけ：放つ直前の、息をのむ間 ／ 放つ瞬間の時間止め
    dash: 0.15, close: 0.42,                 // 近接：相手の目の前まで踏みこむ ／ 着いてから当たるまでの上限
    reach: 0.92, shot: 0.7, beam: 0.38, aid: 0.75, wide: 1.12,   // 発射から当たるまでの上限（遠隔 ／ 弾 ／ 光線 ／ 補助 ／ 画面いっぱいの技）。遅い技は早回しして収める
    touch: 0.9,                              // 弾は、体の真ん中まで進む前に当てる。最後まで進めると、相手の顔の前で弾がもたつく
    after: 0.95, afterTight: 0.6, savor: 0.3, savorTight: 0.12, afterShort: 0.36,   // 当たった後の余韻。体力の棒が減り終わるまでは、次の子を動かさん。savor＝読み勝ち・連携・こらえた時は、もう少し味わわせる
    chain: 0.16, cue: 0.5,                   // 軽い合図：続く時のずらし ／ 最後の1つを見せる時間
    send: 0.3, sendEnd: 1.0, landMax: 1.4,   // 続けて出す時のずらし ／ 最後の1体が降りて鳴くまで ／ 着地のコマ割りが長い子を待つ上限
    begin: 1.75, shout: 1.15,                // 号令は1人なら大きく1.15秒。続いたら帯を重ねて、1人ふえるごとに少しだけ伸ばす
    shoutMore: 1.0, shoutStep: 0.17, quarter: 1.0, out: 0.55, outRoyal: 1.15, end: 2.3
  };
  const HURRY = 3.5;                         // 押しとる間の早送り
  /* 続いたら重ねて流す軽い合図。1つずつ待っとったら、毒2体と能力変化だけで3秒たつ */
  const LIGHT = { buff: 1, unbuff: 1, status: 1, cure: 1, trap: 1, tick: 1, recoil: 1, heal: 1, flinch: 1, own: 1, hold: 1, cover: 1 };
  /* 画面いっぱいに描く技。的が何体でも1回だけ撃つ（重ねると画面が埋まって何も見えん） */
  const WIDE = { earthquake_move: 1, bombing_move: 1 };

  const BUFF = {
    atk: { ch: '攻', col: '#e0402a' }, def: { ch: '防', col: '#3070d8' }, spd: { ch: '速', col: '#d8a010' },
    eva: { ch: '避', col: '#3f9a3a' }, hp: { ch: '体', col: '#c04a90' }, int: { ch: '賢', col: '#7a50c8' }
  };

  /* 置き場所。box は情報の枠 [x, y, 幅, 高さ]。
     奥の枠は頭の上か左上、手前の枠は右下。顔に重ならん場所を画面で見て決めた。
     fz＝技の絵の縮め。体を小さくした形では、技も同じだけ小さくせんと画面が技で埋まる */
  const PLACE = {
    single: {
      fz: 1,
      near: [{ cx: 120, y: 198, s: 104, rx: 78, ry: 22, box: [226, 157, 152, 49] }],
      far: [{ cx: 258, y: 111, s: 80, rx: 60, ry: 17, box: [6, 6, 146, 49] }]
    },
    double: {
      fz: 0.84,
      near: [{ cx: 74, y: 199, s: 84, rx: 54, ry: 15, box: [226, 131, 152, 40] }, { cx: 166, y: 206, s: 84, rx: 54, ry: 15, box: [226, 173, 152, 40] }],
      far: [{ cx: 214, y: 109, s: 64, rx: 42, ry: 12, box: [150, 2, 112, 40] }, { cx: 316, y: 118, s: 64, rx: 42, ry: 12, box: [266, 2, 112, 40] }]
    },
    royal: {
      fz: 0.8,
      near: [{ cx: 78, y: 200, s: 96, rx: 62, ry: 17, box: [226, 166, 152, 40] }],
      far: [{ cx: 156, y: 113, s: 58, rx: 37, ry: 10, box: [104, 2, 90, 40] }, { cx: 246, y: 119, s: 58, rx: 37, ry: 10, box: [198, 2, 90, 40] }, { cx: 337, y: 113, s: 58, rx: 37, ry: 10, box: [292, 2, 90, 40] }]
    }
  };
  const BASE = { near: 104, far: 80 };       // 戦闘画面（battle.tpl.html の LAY_A / LAY_E）の大きさ。個体の dy はこの大きさで調整してある
  const DEEP = 350;                          // 画面いっぱいの技を描く紙の高さ。持ち上げても下に隙間が出ん長さ
  const LINE = 138;                          // 突進系 ANIMS の dx が前提にしとる、手前と奥の横の距離（258−120）

  const sat = v => clamp(v, 0, 1);
  const seg = (t, a, b) => sat((t - a) / (b - a));
  const out3 = t => 1 - Math.pow(1 - sat(t), 3);
  const in2 = t => sat(t) * sat(t);
  const pop = t => { t = sat(t); return 1 + 2.9 * Math.pow(t - 1, 3) + 1.9 * Math.pow(t - 1, 2); };   // 行きすぎて戻る
  const rgba = (hex, a) => { const c = hexRGB(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; };
  const mix = (a, b, t) => { const p = hexRGB(a), q = hexRGB(b); return '#' + p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  /* 技を1色で言うなら。パレットのうち、いちばん鮮やかな色（白い芯や暗い縁は、光らせても技の色に見えん） */
  const vivid = pal => { let b = '#ffffff', s = -1; for (const c of pal) { if (!/^#[0-9a-f]{6}$/i.test(c)) continue; const p = hexRGB(c), hi = Math.max(...p), v = hi - Math.min(...p) + hi * 0.7; if (v > s) { s = v; b = c; } } return b; };
  const quiet = fn => { try { return fn(); } catch (e) { return undefined; } };
  const hpCols = r => r > 0.5 ? ['#33b855', '#8cf0a0'] : r > 0.2 ? ['#e0a810', '#ffe480'] : ['#e04040', '#ff9a90'];

  /* 角を1段落としたドットの枠 */
  function panel(g, x, y, w, h, fill, edge, e) {
    e = e || 1.5;
    const c = e;
    g.fillStyle = edge;
    g.fillRect(x + c, y, w - c * 2, h); g.fillRect(x, y + c, w, h - c * 2);
    g.fillStyle = fill;
    g.fillRect(x + e + c, y + e, w - (e + c) * 2, h - e * 2); g.fillRect(x + e, y + e + c, w - e * 2, h - (e + c) * 2);
  }
  function poly(g, pts, fill) { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } }

  /* 進行：yield 秒 ／ yield 条件の関数 ／ yield（次の1こまへ）。
     秒の端数は次へ持ち越す。持ち越さんと、早送りした時だけ全体の長さがずれる */
  class Flow {
    constructor(gen) { this.g = gen; this.w = 0; this.f = null; this.done = false; }
    go(dt) {
      let left = dt;
      for (let n = 0; n < 2000 && !this.done; n++) {
        if (this.f) { if (!this.f()) return; this.f = null; }
        if (this.w > left) { this.w -= left; return; }
        left -= this.w; this.w = 0;
        const r = this.g.next();
        if (r.done) { this.done = true; return; }
        if (typeof r.value === 'function') this.f = r.value;
        else if (r.value == null) return;
        else this.w = Math.max(0, +r.value || 0);
      }
    }
  }

  /* 技が弾か光線か。戦闘画面の isBullet / isBeam と同じ見分け方 */
  const isBeam = fx => fx instanceof BeamFX || fx.clashKind === 'beam';

  /* ---- 相殺で押し合う間だけ、技の先っぽを線の上の x（0〜1）に置く ---- */
  function pin(fx) {
    fx.blocked = true;
    if (fx instanceof ProjectileFX) fx.dur = 1e9;                       // 自分では進まんようにして、位置はこっちで決める
    else if (!(fx instanceof BeamFX)) fx.limit = isBeam(fx) ? 0 : 9;    // 弾は limit に着くと消える決まりやけん、届かん値にしとく
  }
  function setFront(fx, x) {
    if (fx instanceof BeamFX) {
      const s = fx.sp, a = s.charge + s.fire, b = a + s.sustain * 0.75;
      fx.limit = x; if (fx.time < a) fx.time = a; else if (fx.time > b) fx.time = a + (fx.time - b) % 0.2;
    } else if (fx instanceof RebuiltMoveFX) {
      const hit = fx.hitRatio * fx.duration;
      if (isBeam(fx)) { const b = hit + (fx.duration * 0.92 - hit) * 0.7; fx.limit = x; if (fx.time < hit) fx.time = hit; else if (fx.time > b) fx.time = hit + (fx.time - b) % 0.2; }
      else { fx.time = x * hit; fx.p = x; }
    } else fx.p = x;
  }
  /* 避けられた技。弾は通り抜けて、ほかは「当たった光」も揺れも出さん */
  function whiff(fx) {
    fx.passThrough = true;
    fx.doHit = function () { if (!this.hit) { this.hit = true; if (this.onHit) this.onHit(); } };
  }

  /* ============================================================
     2. 字：1回焼いたら使い回す。毎こま縁取りしながら書くと、それだけで重い
     ============================================================ */
  const INK = {
    white: { fill: '#ffffff', edge: NAVY, w: 2 },
    soft: { fill: '#dfe6ff', edge: NAVY, w: 1.6 },
    gold: { fill: ['#fffbe0', '#ffc021'], edge: '#3a2205', w: 2.2 },
    ko: { fill: ['#fff7c0', '#ff7a1e'], edge: '#45060c', w: 2.6 },
    dim: { fill: '#aab4d6', edge: NAVY, w: 1.6 },
    red: { fill: ['#ffe0d8', '#ff5a4a'], edge: '#3a0608', w: 2.2 },
    ink: { fill: '#20242e', edge: null, w: 0 }
  };
  class Ink {
    constructor() { this.m = new Map(); this.k = 2; this.ver = 0; this.q = mkCv(4, 4).getContext('2d'); this.log = null; }
    clear() { this.m.clear(); this.ver++; }
    width(text, px) { this.q.font = px + FACE; return this.q.measureText(text).width; }
    /* st は INK の名前か {fill, edge, w}。色を変えたい時は毎回同じ形で渡す */
    get(text, px, st) {
      const s = typeof st === 'string' ? INK[st] : st, key = px + '|' + (typeof st === 'string' ? st : [s.fill, s.edge, s.w].join()) + '|' + text;
      let o = this.m.get(key);
      if (o) { this.m.delete(key); this.m.set(key, o); return o; }
      const k = this.k, p = s.w + 1, w = Math.max(1, this.width(text, px)) + p * 2, h = px * 1.16 + p * 2;
      const cv = mkCv(Math.max(1, Math.ceil(w * k)), Math.max(1, Math.ceil(h * k))), g = cv.getContext('2d');
      g.setTransform(k, 0, 0, k, 0, 0); g.font = px + FACE; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
      const y = p + px * 0.94;
      if (s.edge) { g.strokeStyle = s.edge; g.lineWidth = s.w * 2; g.strokeText(text, p, y); }
      if (Array.isArray(s.fill)) { const gr = g.createLinearGradient(0, p + px * 0.1, 0, y); gr.addColorStop(0, s.fill[0]); gr.addColorStop(0.45, s.fill[0]); gr.addColorStop(1, s.fill[1]); g.fillStyle = gr; } else g.fillStyle = s.fill;
      g.fillText(text, p, y);
      o = { cv, w: cv.width / k, h: cv.height / k };
      this.m.set(key, o);
      if (this.m.size > 320) this.m.delete(this.m.keys().next().value);
      return o;
    }
    /* x,y は字の真ん中（a:0 で左端、1 で右端）。max で横幅を押し込む */
    put(g, text, x, y, px, st, o) {
      const c = this.get(text, px, st), a = o && o.a != null ? o.a : 0.5;
      let sx = o && o.s != null ? o.s : 1; const sy = sx;
      if (o && o.max && c.w * sx > o.max) sx = o.max / c.w;
      if (!(sx > 0.01)) return;
      const al = o && o.al != null ? o.al : 1;
      if (al <= 0.01) return;
      const pre = g.globalAlpha; g.globalAlpha = pre * al;
      if (this.log && pre * al > 0.3) {                // 札の字がいま画面のどこにあるか（words）。覚えるのは読ませる字だけ
        const m = g.getTransform(), k = this.k, z = m.a / k, w = c.w * sx * z, h = c.h * sy * z, X = x + c.w * sx * (0.5 - a);
        this.log.push([(m.a * X + m.c * y + m.e) / k - w / 2, (m.b * X + m.d * y + m.f) / k - h / 2, w, h]);
      }
      if (o && (o.r || o.sk)) { g.save(); g.translate(x, y); if (o.r) g.rotate(o.r); if (o.sk) g.transform(1, 0, o.sk, 1, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(c.cv, -c.w * sx * a, -c.h * sy / 2, c.w * sx, c.h * sy); g.restore(); }
      else if (sx === 1 && sy === 1) { const k = this.k; g.drawImage(c.cv, Math.round((x - c.w * a) * k) / k, Math.round((y - c.h / 2) * k) / k, c.w, c.h); }
      else { const sm = g.imageSmoothingEnabled; g.imageSmoothingEnabled = true; g.drawImage(c.cv, x - c.w * sx * a, y - c.h * sy / 2, c.w * sx, c.h * sy); g.imageSmoothingEnabled = sm; }
      g.globalAlpha = pre;
    }
  }

  /* ============================================================
     3. 四皇モンの絵
     ============================================================ */
  /* 1枚の絵に、縁・見えとる範囲・顔のあたりを付けて覚える。
     写真は背景が抜いてあるだけで縁が無いけん、紺の線と、その外に明るい線をまわす（黒っぽい写真は、紺の線だけやと客席に沈む）。
     x0〜y1 は元の絵の中の割合。戦闘画面と同じく「正方形に引き伸ばす」決まりなので、割合で持つのが一番ずれん */
  const dressed = new WeakMap();
  function dress(im, photo) {
    let o = dressed.get(im);
    if (o) return o;
    const sw = im.naturalWidth || im.width || 1, sh = im.naturalHeight || im.height || 1, N = 48;
    const c = mkCv(N, N), q = c.getContext('2d', { willReadFrequently: true });
    q.drawImage(im, 0, 0, N, N);
    const d = q.getImageData(0, 0, N, N).data;
    let x0 = N, y0 = N, x1 = -1, y1 = -1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (d[(y * N + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) { x0 = y0 = 0; x1 = y1 = N - 1; }
    /* 顔のあたり＝見えとる範囲の上4割の重心 */
    let fx = 0, n = 0; const yc = y0 + (y1 - y0) * 0.4;
    for (let y = y0; y <= yc; y++) for (let x = x0; x <= x1; x++) if (d[(y * N + x) * 4 + 3] > 40) { fx += x; n++; }
    const pad = photo ? 4 : 0;
    const ax = Math.max(0, Math.floor(x0 / N * sw) - 1), ay = Math.max(0, Math.floor(y0 / N * sh) - 1);
    const bx = Math.min(sw, Math.ceil((x1 + 1) / N * sw) + 1), by = Math.min(sh, Math.ceil((y1 + 1) / N * sh) + 1);
    const cv = mkCv(bx - ax + pad * 2, by - ay + pad * 2), g = cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    const body = () => g.drawImage(im, ax, ay, bx - ax, by - ay, pad, pad, bx - ax, by - ay);
    if (photo) {
      const ring = (col, r, n) => { const s = paintOver(im, col); for (let i = 0; i < n; i++) { const an = i / n * TAU; g.drawImage(s, ax, ay, bx - ax, by - ay, pad + Math.cos(an) * r, pad + Math.sin(an) * r, bx - ax, by - ay); } };
      ring('#eef3ff', 2.9, 16); ring('#10183a', 1.5, 12);
    }
    body();
    o = {
      cv, photo, x0: (ax - pad) / sw, y0: (ay - pad) / sh, x1: (bx + pad) / sw, y1: (by + pad) / sh,
      fx: (n ? fx / n + 0.5 : (x0 + x1) / 2) / N, vy0: y0 / N, vy1: (y1 + 1) / N, vx0: x0 / N, vx1: (x1 + 1) / N, col: {}
    };
    dressed.set(im, o);
    return o;
  }
  function paintOver(im, col) {
    const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, c = mkCv(w, h), g = c.getContext('2d');
    g.drawImage(im, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = col; g.fillRect(0, 0, w, h);
    return c;
  }
  /* 1色に塗った影絵（点滅・狙いの光・召喚） */
  const shade = (p, col) => p.col[col] || (p.col[col] = paintOver(p.cv, col));
  const ONE = { scale: 1, dy: 0 };

  /* ============================================================
     4. 体
     動かし方は戦闘画面（battle.tpl.html の Fighter）と同じ：ANIMS の変形・着地のコマ割り・残像・影。
     同じ個体が画面によって違う大きさ・違う立ち位置に見えたら、制作ツールで調整した意味がなくなる
     ============================================================ */
  /* 後ろへ大きく下がる動き（回避・吹っとび・飛行）は、突進みたいに標的へ向け直さん */
  const rawAnim = {};
  const isRaw = n => { if (!(n in rawAnim)) { const d = ANIMS[n]; rawAnim[n] = !d || Math.min(...d.keys.map(k => k.dx)) < -30; } return rawAnim[n]; };

  class Actor {
    constructor(id, def, side, seat) {
      this.id = id; this.side = side; this.seat = seat;
      this.masked = !!def.anon;                                       // 選出で伏せとる子。出てくるまで、だれか分からん
      this.late = false; this.debut = false;
      const s = def.stats || {};
      this.power = clamp((+s.atk || 50) / 100, 0, 1);                 // 技の絵の大きさ（fx.powerVisual）に使う
      this.shotScale = 0.60 + (+s.spd || 50) / 100 * 0.90;            // 弾の速さは撃った子の素早さから（戦闘画面と同じ式）
      this.L = null; this.near = false; this.dir = -1; this.mv = 1; this.fit = 1; this.body = null;
      /* 見せとる数字。最後は必ず batch.view と揃う */
      this.slot = -1; this.dead = false; this.hp = 0; this.max = 1; this.st = null; this.buffs = {}; this.trap = 0; this.cd = []; this.moves = []; this.hid = false; this.told = null;
      this.bar = 0; this.tail = 0; this.wait = 0;                     // HPの棒（減った分は白く残して、少し待ってから消す）
      this.pang = 0; this.shy = 0;                                    // 枠の「いたっ」の赤い縁 ／ 今の技に関係ない子を沈める度合い
      this.card = { key: '', cv: null, u: 0 };                        // 情報の枠（出し入れは u 0〜1）
      this.shout = null;
      this.wear(def, { im: null, voice: null });
      this.rest();
    }
    /* 名前・絵・声を着せる */
    wear(def, o) { this.def = def; this.name = def.name; this.look = def.look || {}; this.im = o.im; this.voice = o.voice; this.card.key = ''; }
    get on() { return this.slot >= 0; }
    /* 体の動きだけを、棒立ちに戻す */
    rest() {
      this.anim = 'idle'; this.t = hash3(this.id, 3, 9); this.durOv = null; this.pend = []; this.trail = []; this.seqT = null; this.cryT = null; this.charging = false;
      this.aim = null; this.run = 0; this.hop = 0; this.face = this.dir; this.flip = false; this.white = 0; this.sink = 0; this.beam = 0; this.small = 0; this.jolt = 0; this.ghost = 0; this.lunge = 0; this.mark = null; this.top = false; this.gone = false; this.joy = false;
      this.shift = null; this.landed = false; this.glow = null; this.stiff = false; this.veil = '';
    }
    put(L, near, tight) {
      this.L = L; this.near = near; this.dir = this.face = near ? 1 : -1; this.mv = L.s / BASE[near ? 'near' : 'far'];
      this.size(tight);
    }
    /* 2体以上並ぶ形では、背の高い子が隣や情報の枠に食い込む。その時だけ背丈に上限を掛ける */
    size(tight) {
      const o = this.pic(this.near ? 'back' : 'normal'), L = this.L;
      this.fit = 1;
      if (!o || !L) return;
      const p = o.p, w0 = L.s * (+this.look.scale || 1) * (+this.cfg(o.key).scale || 1);
      if (tight) this.fit = Math.min(1, L.s * (this.near ? 1.16 : 1.1) / Math.max(1, (p.vy1 - p.vy0) * w0), L.s * 1.34 / Math.max(1, (p.vx1 - p.vx0) * w0));
      const w = w0 * this.fit, y = L.y + 6 * this.mv + this.lift(o.key);
      this.body = { x: L.cx - w / 2 + p.vx0 * w, w: (p.vx1 - p.vx0) * w, y: y - w * (1 - p.vy0), h: (p.vy1 - p.vy0) * w };
    }
    cfg(key) { return (this.look.img && this.look.img[key]) || ONE; }
    lift(key) { return ((+this.look.dy || 0) + (+this.cfg(key).dy || 0)) * this.mv * this.fit; }
    /* 掟4：手前は何をしとっても背面。奥は、自前の写真がある枠だけ使い分ける（無い枠は通常の写真と通常の倍率） */
    pic(key) {
      const im = this.im;
      if (!im) return null;
      if (key !== 'back' && (!im[key] || im[key] === im.normal)) key = 'normal';
      return this.raw(key);
    }
    raw(key) {
      const im = this.im, src = im && (im[key] || im.normal);
      return src ? { p: dress(src, im.dot === false), key } : null;
    }

    /* ---- 動き ---- */
    play(n, dur) { if (!ANIMS[n]) return; this.anim = n; this.t = 0; this.trail.length = 0; this.durOv = +dur > 0 ? +dur : null; }
    /* 技データの motions を、その瞬間ぶんだけ予約する。1つも無かったら false */
    schedule(mv, phase, rate) {
      const sp = mv.fx, list = Array.isArray(sp.motions) ? sp.motions : [], ts = clamp(+sp.timeScale || 1, 0.05, 4) * rate;
      if (!list.length) {
        if (phase !== 'fire') return false;
        const mo = MOVE_RANGE.motionOf({ range: mv.range, fx: sp }); this.play(mo.anim, mo.dur ? mo.dur / rate : 0); return true;
      }
      let any = false;
      for (const m of list) {
        if ((m.at || 'fire') !== phase) continue;
        const d = Math.max(0, +m.off || 0) / ts, dur = (+m.dur || 0.75) / ts; any = true;
        if (d <= 0) this.play(m.anim, dur); else this.pend.push({ t: d, anim: m.anim, dur });
      }
      return any;
    }
    /* やられた時・避ける時は、自分の動きの途中でもそっちが勝つ */
    react(n, dur) { this.pend.length = 0; this.charging = false; this.aim = null; this.run = 0; this.hop = 0; this.lunge = 0; this.face = this.dir; this.flip = false; this.glow = null; this.veil = ''; this.play(n, dur); }

    get lands() { return Array.isArray(this.look.summon && this.look.summon.land) ? this.look.summon.land : []; }
    get landTotal() { return this.lands.reduce((a, s) => a + (+s.dur || 0), 0); }
    landStep() {
      if (this.seqT == null) return null;
      let acc = 0;
      for (const s of this.lands) { acc += +s.dur || 0; if (this.seqT < acc) return s; }
      return null;
    }
    /* 出す。光の柱はトレーナーの出し方だけ。鳴くまでの間のゆらぎは種から決める */
    enter(seed) {
      const s = this.look.summon || {};
      this.rest(); this.play(s.style === 'wild' ? 'appearWild' : 'appear');
      this.cryT = cryDelayWith(s.cryDelay != null ? +s.cryDelay : 0.5, seed);
    }
    cry(rate) {
      const c = this.voice || this.look.cry;
      if (c && c.id) quiet(() => SND.play(c.id, { vol: c.vol == null ? 1 : +c.vol, rate: (c.rate == null ? 1 : +c.rate) * rate }));
    }

    update(h) {
      /* 棒。色の付いた方は当たった瞬間から減って、減った分が白く残る。数字は飛ばさん決まりなので、「どれだけ効いたか」はこの白で読ませる */
      const max = Math.max(1, this.max), d = this.hp - this.bar;
      if (d) { const v = Math.max(Math.abs(d) * 5.5, max * 0.7) * h; this.bar = Math.abs(d) <= v ? this.hp : this.bar + Math.sign(d) * v; }
      if (this.tail > this.bar) { if ((this.wait -= h) <= 0) this.tail = Math.max(this.bar, this.tail - max * 1.7 * h); } else this.tail = this.bar;
      this.card.u += clamp((this.on && !this.gone ? 1 : 0) - this.card.u, -h * 6, h * 6);
      if (this.jolt > 0) this.jolt = Math.max(0, this.jolt - h * 4);
      if (!this.L) return;

      if (this.pend.length) {
        for (const p of this.pend) p.t -= h;
        const due = this.pend.filter(p => p.t <= 0);
        if (due.length) { this.pend = this.pend.filter(p => p.t > 0); for (const p of due) this.play(p.anim, p.dur); }
      }
      const def = ANIMS[this.anim] || ANIMS.idle, was = this.t;
      /* 残り1/3を切ったら待機の動きが重くなる（戦闘画面と同じ） */
      if (!this.stiff) this.t += h * (this.anim === 'idle' && this.hp / max <= 1 / 3 ? 0.85 : 1) / (this.durOv || def.dur);
      if (def.landAt != null && was < def.landAt && this.t >= def.landAt) { this.landed = true; if (this.landTotal > 0) this.seqT = 0; }
      if (this.seqT != null && (this.seqT += h) >= this.landTotal) this.seqT = null;
      if (this.cryT != null && (this.cryT -= h) <= 0) { this.cryT = null; this.cry(1); }
      if (this.t >= 1) {
        if (def.loop || (this.anim === 'charge' && this.charging)) this.t %= 1;
        else if (def.hold) this.t = 1;
        else { this.anim = 'idle'; this.t = 0; this.durOv = null; }
      }
    }

    /* 今この瞬間の姿。描くのと、数字や光を出す場所の両方がこれを見る */
    pose(clock) {
      const L = this.L, def = ANIMS[this.anim] || ANIMS.idle, look = this.look, mv = this.mv;
      const s = sampleAnim(def, this.anim === 'idle' && look.idleMotion === false ? 0 : Math.min(1, this.t));
      /* 着地のコマ割り中だけは、背面の決まりより写真の指定が勝つ */
      const step = this.landStep(), pk = step ? this.raw(step.img || 'normal') : this.pic(this.near ? 'back' : s.img);
      if (!pk || !L) return null;
      const w = L.s * (+look.scale || 1) * (+this.cfg(pk.key).scale || 1) * this.fit, sh = look.shadow || {};
      /* 吹っとびは、そのままの距離やと画面の外まで飛んで行って、誰がやられたか見えん */
      let dx = s.dx * mv * this.face * (this.anim === 'knockback' ? 0.6 : 1), dy = s.dy * mv, gy = 0, big = 1, vx = 0, vy = 0;
      /* 突進：ANIMS の dx は「奥までの横の距離」で作ってある。標的の居る場所へ、奥行きごと向け直す */
      const A = this.aim;
      if (A) {
        let run = this.run;
        if (!isRaw(this.anim)) { run += s.dx / LINE; dx = 0; }
        dx += (A.x - L.cx) * run; gy = (A.y - L.y) * run * (1 - 0.5 * sat(-s.dy / 90)); big = lerp(1, A.s / L.s, sat(run));
      }
      if (this.shift) { dx += this.shift.x; gy += this.shift.y; }
      /* 画面の外まで飛んで行ったら、だれが倒れたのか分からん。体は足もとを軸に傾くけん、傾いてはみ出す分も入れて画面の内に収める */
      if (this.anim === 'knockback') { const lean = Math.sin(s.rot * this.face) * w * 0.42, half = w * 0.47; dx = clamp(L.cx + dx + lean, Math.min(L.cx, half), Math.max(L.cx, W - half)) - lean - L.cx; }
      const hop = this.hop + (this.joy ? Math.abs(Math.sin(clock * 5.2 + this.id * 1.3)) * 13 * mv : 0);
      const amp = (step ? +step.shake || 0 : 0) + this.jolt * 3;
      if (amp > 0) { const tk = Math.floor(clock * 46) + this.id * 7; vx = Math.round((hash3(tk, 17, 1) - 0.5) * 2 * amp); vy = Math.round((hash3(tk, 17, 2) - 0.5) * 1.2 * amp); }
      const lift = this.lift(pk.key), air = sat((-s.dy * mv + hop) / 90), k = this.sink, q = 1 - this.small;
      return {
        p: pk.p, w: w * big, x: L.cx + dx + vx, y: L.y + 6 * mv + lift + gy + dy - hop + vy + k * w * 0.05 - (1 - q) * w * 0.4,
        sx: s.sx * (1 + k * 0.5) * q * (1 + this.lunge * 0.2), sy: s.sy * (1 - k * 0.82) * q * (1 - this.lunge * 0.13), rot: s.rot * this.face - this.lunge * 0.1 * this.face, alpha: s.alpha * (1 - in2(k)), flash: Math.max(s.flash, this.white, k), ghost: Math.max(s.ghost, this.ghost),
        shx: L.cx + (+sh.dx || 0) * mv + dx * (A || this.shift ? 1 : +sh.follow || 0), shy: L.y - 3 * mv + lift + gy + (+sh.dy || 0) * mv,
        shw: w * big * 0.30 * (sh.scale != null ? +sh.scale : 1) * (1 - air * 0.35), shh: w * big * 0.10 * (sh.flat != null ? +sh.flat : 1) * (1 - air * 0.35),
        sha: (sh.alpha != null ? +sh.alpha : 0.24) * (1 - air) * (1 - air * 0.2) * (1 - k) * q * Math.min(1, s.alpha * 1.4)
      };
    }
    draw(g, st, snap) {
      const o = this.pose(st.clock);
      if (!o) return;
      if (snap) { this.blit(g, st, o, shade(o.p, this.pang > 0.5 || this.white > 0 ? '#ffffff' : '#3d4a7a'), 1); return; }
      if (o.sha > 0.01) { g.globalAlpha = o.sha; g.fillStyle = '#000'; g.beginPath(); g.ellipse(o.shx, o.shy, Math.max(0.5, o.shw), Math.max(0.5, o.shh), 0, 0, TAU); g.fill(); g.globalAlpha = 1; }
      if (this.beam > 0) this.light(g, o);
      if (o.ghost > 0.01) {
        const T = this.trail, last = T[T.length - 1];
        if (!last || Math.abs(last.x - o.x) + Math.abs(last.y - o.y) > 5) { T.push(o); if (T.length > 5) T.shift(); }
        T.forEach((q, i) => { if (q !== o) this.blit(g, st, q, this.veil ? shade(q.p, this.veil) : q.p.cv, (i + 1) / T.length * (this.veil ? 0.55 : 0.32) * o.ghost); });
      } else if (this.trail.length) this.trail.length = 0;
      if (this.anim === 'appear') drawSummon(g, this.L.cx, this.L.y - 3, Math.min(o.w, this.L.s * 1.5), Math.min(1, this.t));
      const mark = st.cand && st.cand.set.has(this.id);
      if (mark) this.rim(g, st, o, GOLD, 0.55 + 0.35 * Math.sin(st.clock * 6));
      else if (this.glow) this.rim(g, st, o, this.glow.col, this.glow.a * (0.75 + 0.25 * Math.sin(st.clock * 40)));
      else if (this.shout) this.rim(g, st, o, SHOUT[this.shout].col, 0.35 + 0.2 * Math.sin(st.clock * 9 + this.id));
      this.blit(g, st, o, o.p.cv, o.alpha);
      if (o.flash > 0.01) this.blit(g, st, o, shade(o.p, '#ffffff'), o.alpha * Math.min(1, o.flash * 0.9));
      if (st.cand && !mark) this.blit(g, st, o, shade(o.p, '#060a1c'), o.alpha * 0.55); else if (this.shy > 0.02) this.blit(g, st, o, shade(o.p, '#060a1c'), o.alpha * 0.42 * this.shy);
    }
    blit(g, st, o, cv, alpha) {
      if (alpha <= 0.01) return;
      const p = o.p, w = o.w, dw = (p.x1 - p.x0) * w, dh = (p.y1 - p.y0) * w;
      /* 写真を縮める時だけなめらかに。拡大する時とドット絵は点のまま */
      const fine = p.photo && dw * st.k < cv.width;
      g.save(); g.globalAlpha = alpha; g.imageSmoothingEnabled = fine; if (fine) g.imageSmoothingQuality = 'high';
      g.translate(o.x, o.y); if (o.rot) g.rotate(o.rot); g.scale(o.sx * (this.flip ? -1 : 1), o.sy);
      g.drawImage(cv, -w / 2 + p.x0 * w, -w + p.y0 * w, dw, dh);
      g.restore();
    }
    /* 縁の光。影絵を四方へずらして先に敷く */
    rim(g, st, o, col, a) { const s = shade(o.p, col), r = 1.6; for (const [dx, dy] of [[-r, 0], [r, 0], [0, -r], [0, r]]) this.blit(g, st, { ...o, x: o.x + dx, y: o.y + dy }, s, a * o.alpha); }
    /* もどる時の光の筋 */
    light(g, o) {
      const u = this.beam, w = Math.max(1, o.w * 0.34 * (1 - u)), x = this.L.cx;
      g.globalAlpha = 0.75 * Math.sin(Math.PI * u); g.fillStyle = '#e8f6ff'; g.fillRect(x - w / 2, 0, w, this.L.y);
      g.globalAlpha = 1;
    }
  }

  /* ============================================================
     5. 舞台の骨：時計・再生・今の姿に合わせる・置き場所
     ============================================================ */
  let serial = 0;
  const sound = () => (typeof StSound !== 'undefined' ? StSound : null);
  /* どっちの view が新しいか */
  const stamp = v => v.turn * 2 + (v.phase === 'command' ? 0 : 1);
  /* 絵がどうしても読めんかった子の代わり。何も出らんより、居る場所が分かる方がよい */
  let blank = null;
  function nobody() {
    if (blank) return blank;
    const c = mkCv(48, 48), g = c.getContext('2d');
    pxDisc(g, 24, 28, 18, '#10183a'); pxDisc(g, 24, 28, 16, '#5a6a9c'); g.fillStyle = '#fff'; g.font = 'bold 24px sans-serif'; g.textAlign = 'center'; g.fillText('？', 24, 37);
    blank = { normal: c, attack: c, hurt: c, back: c, summon: c, dot: true };
    return blank;
  }

  class StStage {
    constructor(cv) {
      this.cv = cv; this.g = cv.getContext('2d', { alpha: false });
      this.no = ++serial; this.k = 0; this.ink = new Ink();
      /* 対戦画面がじかに触る値 */
      this.pov = 0; this.speed = 1; this.shake = true;
      this.watch = null;                                 // 勝敗の音。true＝いつも勝ちの音（観戦）、null＝自分で見分ける
      this.scenery = new StScenery();

      this.pack = null; this.view = null; this.fmt = 'single'; this.actors = []; this.shownPov = -1;
      this.tricks = new Map(); this.known = {}; this.same = new Map();
      this.fns = { ev: [], line: [] };
      this.clock = 0; this.now = 0;                      // 止まらん時計（絵のゆらぎ）／ 再生の時計（早送り・時間止めが効く）
      this.job = null; this.main = null; this.fast = false; this.cut = false; this.busy = false; this.dead = false;
      this.sick = false; this.illSet = new Set();        // 描くのにつまずいた所
      this.box = { rows: [], n: 0, len: 0 };
      this.cand = null; this.marks = []; this.omens = []; this.result = null; this.busts = new Map();
      this.outfits = new Map(); this.voices = new Set();                 // 見た目 → 絵と声 ／ 音の部屋に預けた鳴き声
      this.heat = 0.12; this.base = 0.12; this.set0 = 0.12;
      this.bg = mkCv(W + PAD * 2, H + PAD * 2); this.bgT = 9; this.air = null;
      this.clear();

      const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
      this.less = () => !!(mq && mq.matches);
      this.tapFn = e => this.onTap(e); this.moveFn = e => this.onMove(e);
      cv.addEventListener('click', this.tapFn); cv.addEventListener('pointermove', this.moveFn);
      /* 字のデータがあとから届いたら、届く前の字で焼いた分を捨てる */
      this.fontFn = () => this.ink.clear();
      if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', this.fontFn);
      this.resize(W * 0.75);
    }
    /* 画面のゆれと強い光を出さん設定（設定画面の切りかえ・端末の「視差効果を減らす」） */
    get calm() { return this.shake === false || this.less(); }
    get playing() { return !!this.job; }
    /* 今の速さ。絵を進めるのと、技の音の間合いの両方がこれを使う（片方だけ速いと、音が後から付いてくる） */
    get tempo() { return Math.max(0.05, +this.speed || 1) * (this.fast ? HURRY : 1); }

    on(k, fn) { const L = this.fns[k] || (this.fns[k] = []); L.push(fn); return () => { const i = L.indexOf(fn); if (i >= 0) L.splice(i, 1); }; }
    fire(k, v) { for (const fn of (this.fns[k] || []).slice()) { try { fn(v); } catch (e) { console.error('[舞台] 知らせ ' + k, e); } } }
    oops(what, e) { console.error('[舞台] ' + what, e); }

    /* 舞台の上の、出ては消えるものを全部かたづける */
    clear() {
      this.flows = []; this.fxs = []; this.cues = []; this.overs = [];
      this.stop = 0; this.slow = 1; this.snap = 0; this.dim = 0; this.dimTo = 0; this.lead = null; this.stars = null;
      this.cam = { x: W / 2, y: H / 2, z: 1, tx: W / 2, ty: H / 2, tz: 1, v: 7 };
      SCREEN.clear();
    }

    resize(css) {
      const k = clamp(Math.ceil((+css || W) * (window.devicePixelRatio || 1) / W - 0.15), 2, 4);
      if (k === this.k && this.cv.width === W * k) return;
      this.k = k; this.cv.width = W * k; this.cv.height = FULL * k;
      this.ink.k = k; this.ink.clear(); this.busts.clear();
    }

    /* ---- 絵と技の用意 ----
       1体・1技がしくじっても残りは最後まで用意して、それから知らせる（呼んだ側は、そのまま試合を始められる） */
    async load(pack, o) {
      o = o || {};
      const bad = [], no = (what, e) => { bad.push(e); console.warn('[舞台] ' + what, e); };
      this.pack = pack; this.fmt = pack.fmt === 'tag' ? 'double' : PLACE[pack.fmt] ? pack.fmt : 'single';
      this.tight = this.fmt !== 'single';
      this.air = mkCv(Math.ceil(W / PLACE[this.fmt].fz), Math.ceil(H / PLACE[this.fmt].fz)); this.pit = null;
      const seat = {}; pack.seats.forEach(p => p.mons.forEach(m => { seat[m] = p; }));
      this.actors = pack.mons.map((d, id) => new Actor(id, d, seat[id] ? seat[id].side : 0, seat[id] ? seat[id].id : 0));
      this.tricks.clear(); this.busts.clear(); this.outfits.clear(); this.known = {}; this.view = null; this.view0 = false; this.result = null; this.omens = []; this.clear();
      try { this.scenery.set(o.scenery || 'stadium', o.seed); } catch (e) { no('会場', e); }
      this.colors();

      /* 用意のあいだも画面が固まらんように、ときどき手を離す（演出の待ちとは別の話やけん、ここだけ setTimeout） */
      let t0 = performance.now();
      const breathe = async () => { if (performance.now() - t0 > 14) { await new Promise(r => setTimeout(r, 0)); t0 = performance.now(); } };
      for (const a of this.actors) {
        if (a.masked) { a.im = nobody(); continue; }
        a.wear(a.def, await this.outfit(a.def, a.id, no));
        if (this.dead) return;
        if (a.L) a.size(this.tight);
        await breathe();
        if (this.dead) return;
      }
      /* 見せ合いの顔ぶれ。だれが出てくるか分からんけん、出てきうる子の絵と声は全員ぶん先に用意しとく（出てくる瞬間に読み始めたら間に合わん） */
      for (const p of pack.seats) if (p.roster && p.mons.some(m => this.actors[m].masked)) for (let i = 0; i < p.roster.length; i++) {
        await this.outfit(p.roster[i], 's' + p.id + '_' + i, no); await breathe();
        if (this.dead) return;
      }
      for (const a of this.actors) for (let i = 0; i < a.def.moves.length; i++) {
        const mv = a.def.moves[i];
        if (!mv || mv.hid) continue;
        try { this.trick(a.id, i); } catch (e) { no(a.name + ' の技' + (i + 1), e); }
        await breathe();
        if (this.dead) return;
      }
      const words = this.actors.map(a => a.name).join('') + pack.seats.map(s => (s.roster || []).map(d => d.name).join('')).join('') + pack.sides.map(s => s.name).join('') + pack.seats.map(s => s.name).join('') + '第ターンクォーター勝者相殺読み勝ち連携会心近遠隔補';
      if (document.fonts && document.fonts.load) try { await Promise.race([document.fonts.load('16px DotGothic16', words), new Promise(r => setTimeout(r, 1500))]); } catch (e) { /* 控えの字で出る */ }
      this.ink.clear();
      try { for (const _ of this.warm()) { await breathe(); if (this.dead) return; } } catch (e) { no('見せ場の用意', e); }
      if (bad.length) throw bad[0];
    }

    /* 1体ぶんの絵と声。読めんかったら代わりの姿で返す */
    async outfit(def, tag, no) {
      const look = def.look || {}; let o = this.outfits.get(look);
      if (o) return o;
      o = { im: null, voice: null };
      try { o.im = await StDex.images(def); for (const k of ['normal', 'attack', 'hurt', 'back']) if (o.im[k]) dress(o.im[k], o.im.dot === false); } catch (e) { o.im = nobody(); no(def.name + ' の絵', e); }
      /* 自前の鳴き声は、この試合のこの子だけの番号で預ける。個体どうしで番号がかぶっても、別の声で鳴らん */
      const c = look.cry;
      if (c && c.data && !this.dead && typeof SND !== 'undefined' && SND.addCustom) {
        const id = 'cry_st' + this.no + '_' + tag; this.voices.add(id);
        try { await SND.addCustom(id, def.name, c.data); o.voice = { ...c, id }; } catch (e) { no(def.name + ' の鳴き声', e); }
        if (this.dead) this.hush(id);
      }
      this.outfits.set(look, o);
      return o;
    }
    hush(id) { quiet(() => { delete SND.custom[id]; delete SND.buf[id]; }); }
    /* 選出で伏せとった子の正体が分かった。d は届いた中身（at＝見せ合いの何番目の子か）。
       呼んだ側がもう持ち物へ書き足しとったら、そっちをそのまま使う */
    meet(a, d) {
      const own = this.pack.mons[a.id], seat = this.pack.seats.find(p => p.mons.includes(a.id));
      const r = d && d.at >= 0 && seat && seat.roster ? seat.roster[d.at] : null;
      const def = own && !own.anon ? own : d ? { ...d, look: (r && r.look) || d.look || {}, moves: (d.moves || []).slice() } : null;
      if (!def) return;
      const put = o => { a.wear(def, o); for (const k of [...this.busts.keys()]) if (k.startsWith(a.id + ',')) this.busts.delete(k); if (a.L) a.size(this.tight); };
      a.masked = false;
      const o = this.outfits.get(def.look);
      put(o || { im: nobody(), voice: null });
      if (o) return;
      a.late = true;                                     // 顔ぶれに無い子やった時だけ、今から読む（登場の演出が少しだけ待つ）
      this.outfit(def, 'm' + a.id, (w, e) => this.oops(w, e)).then(x => { a.late = false; if (!this.dead && a.def === def) put(x); });
    }

    /* 撃つ用意。音にも絵にも、この試合のこの技だけの番号を付ける。
       技データの id をそのまま使うと、内蔵技や同じ id の別の技と、音も絵も入れ替わることがある */
    trick(m, i, e) {
      const id = m + ':' + i;
      let t = this.tricks.get(id);
      if (t) return t;
      const a = this.actors[m]; let def = this.known[id] || (a && a.def.moves[i]);
      if (!def || def.hid) def = this.guess(e || {});
      const key = 'st' + this.no + ':' + id, raw = def.fx || makeSpec('projectile', 1), code = JSON.stringify(raw);
      let one = this.same.get(code);
      if (!one) {
        const fx = { ...raw, id: key };
        one = { fx, built: buildEffect(fx) };
        for (const p of fx.parts || []) if (p) builtPart(p);
        this.same.set(code, one);
      }
      const fx = one.fx, mo = (Array.isArray(fx.motions) ? fx.motions : []).filter(x => x && ANIMS[x.anim]), pal = Array.isArray(fx.palette) ? fx.palette : [];
      t = {
        key, def, fx, built: one.built, range: def.range, kind: def.kind === 'support' ? 'support' : 'attack', wide: !!WIDE[fx.generator], beam: fx.generator === 'beam' || fx.clashKind === 'beam', power: +def.power || 0,
        /* 体ごと突っこむ動きを持っとる技か（ANIMS の dx が、奥までの距離ぶんある） */
        rush: mo.some(x => (x.at || 'fire') !== 'impact' && !isRaw(x.anim) && Math.max(...ANIMS[x.anim].keys.map(k => k.dx)) > 60),
        cast: mo.some(x => x.at === 'cast'), fire: mo.some(x => (x.at || 'fire') === 'fire'), col: vivid(pal)
      };
      const S = sound();
      if (S && S.registerMove) quiet(() => S.registerMove(key, def));
      else if (typeof AUDIO_CFG !== 'undefined') quiet(() => { AUDIO_CFG.moves[key] = Array.isArray(def.audio) ? def.audio : []; });
      this.tricks.set(id, t);
      return t;
    }
    /* 中身がまだ届いとらん技。名前で探して、無ければ分類どおりの素の絵で撃つ（撃ったのに何も出らん、よりはよい） */
    guess(e) {
      const all = (typeof STARTER_MOVES !== 'undefined' ? STARTER_MOVES : []).concat(typeof MOVES !== 'undefined' ? Object.values(MOVES) : []), hit = all.find(x => x && x.name === e.name && x.fx);
      if (hit) return { name: e.name, type: e.type || hit.type, range: e.range || hit.range || 'ranged', kind: e.kind || 'attack', power: 40, fx: hit.fx, audio: [] };
      const gen = e.kind === 'support' ? 'aura' : e.range === 'melee' ? 'slash' : e.range === 'remote' ? 'lightning' : 'projectile';
      return { name: e.name || '技', type: e.type || 'ノーマル', range: e.range || 'ranged', kind: e.kind || 'attack', power: 40, fx: makeSpec(gen, 7), audio: [] };
    }

    /* ---- 再生 ---- */
    play(batch, o) {
      if (this.dead || !batch || !batch.view) return Promise.resolve();
      if (this.job) this.finish(true);
      if (o && +o.speed > 0) this.speed = +o.speed;
      const ev = Array.isArray(batch.ev) ? batch.ev : [];
      for (const x of batch.fresh || []) {
        if (!x || !x.def) continue;
        if (x.i < 0) { const a = this.actors[x.m]; if (a && a.masked) try { this.meet(a, x.def); a.debut = true; } catch (e) { this.oops('正体', e); } continue; }
        const id = x.m + ':' + x.i; if (!this.known[id]) { this.known[id] = x.def; this.tricks.delete(id); }
      }
      /* 初めて見る技の絵は、撃つ瞬間やのうて再生の頭で作っとく（見せ場の真っ最中に引っかからんように） */
      for (const e of ev) for (const x of e.t === 'clash' ? [e.a, e.b] : e.t === 'act' || e.t === 'foresee' ? [e] : []) try { this.trick(x.m, x.i, x === e ? e : { ...x, range: 'ranged' }); } catch (err) { this.oops('技の用意', err); }
      try { this.open(batch, ev); } catch (e) { this.oops('始める', e); quiet(() => this.sync(this.view || batch.view, true)); }
      return new Promise(ok => {
        const job = this.job = { v: batch.view, ev, ok, i: 0, told: new Set(), done: new WeakSet() };
        this.main = new Flow(this.run(job));
      });
    }
    /* 再生の出発点。前の姿があればそのまま続ける。無ければ、最初の登場から始めるか、終わりの姿から始める */
    open(batch, ev) {
      this.pickEnd();
      if (this.view && this.shownPov === this.pov) return;
      const fresh = ev.some(e => e.t === 'begin' || (e.t === 'send' && e.why === 'first'));
      const v = this.view || batch.view;
      this.sync(v, true);
      if (!this.view0 && fresh) { for (const a of this.actors) { a.slot = -1; a.card.u = 0; } this.result = null; this.omens = []; }
      this.view0 = true;
    }
    *run(job) {
      const { ev, v } = job;
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i], f = this['on_' + e.t];
        job.i = i;
        if (f) try { yield* f.call(this, e, v, ev, i); } catch (x) { this.oops('演出 ' + e.t, x); this.calmDown(); }
        this.tell1(i); this.apply(e, v);
      }
      /* 動きと体力の棒が落ち着くのを少しだけ待つ */
      const t0 = this.now;
      yield () => this.now - t0 > 0.7 || (!this.flows.length && this.actors.every(a => !a.on || (a.anim === 'idle' && a.bar === a.hp && a.tail === a.bar)));
    }
    /* 転んだ演出のあとしまつ。体が途中の姿勢のまま固まらんように */
    calmDown() { this.flows = []; this.fxs = []; this.slow = 1; this.stop = 0; this.dimTo = 0; this.lead = null; this.stars = null; this.home(); for (const a of this.actors) if (a.on) a.rest(); }

    /* i 番目が「画面に出た」と知らせる。1つにつき1回だけ */
    tell1(i, skip) {
      const j = this.job;
      if (!j || i == null || j.told.has(i)) return;
      j.told.add(i);
      this.fire('ev', skip ? { e: j.ev[i], view: j.v, skip: true } : { e: j.ev[i], view: j.v });
    }
    finish(hard) {
      const j = this.job;
      if (!j) return;
      this.main = null;
      try { this.sync(j.v, hard); } catch (e) { this.oops('合わせる', e); quiet(() => this.sync(j.v, true)); }   // 途中でつまずいたら、飾りを全部捨てて数字だけは必ず合わせる
      for (let i = 0; i < j.ev.length; i++) this.tell1(i, true);
      if (hard) { const L = this.lastLine(j); if (L) this.talk([L], false, true); }
      this.job = null; this.fast = false; this.cut = false;
      j.ok();
    }
    /* 飛ばした時も、会話の枠には「結局どうなったか」を1行残す */
    lastLine(j) {
      for (let i = j.ev.length - 1; i >= 0; i--) { const e = j.ev[i], r = e.res && e.res.length ? e.res[e.res.length - 1] : null, L = quiet(() => (r ? StText.lines(r, j.v) : []).concat(StText.lines(e, j.v))) || []; if (L.length) return L[L.length - 1]; }
      return '';
    }
    skip() { if (!this.job) return; if (this.busy) this.cut = true; else this.finish(true); }
    hurry(on) { this.fast = !!on && !!this.job; }

    /* 演出なしで、この姿に合わせる。再生の途中なら打ち切る（渡された view が古かったら、再生しとった方の終わりに合わせる） */
    set(view) {
      if (this.dead || !view) return;
      if (this.job) { if (stamp(view) >= stamp(this.job.v)) this.job.v = view; this.finish(true); return; }
      this.sync(view, true); this.view0 = true;
    }
    sync(v, hard) {
      const turn = this.shownPov !== this.pov;
      this.view = v;
      if (hard) this.clear(); else { this.flows = []; this.slow = 1; this.stop = 0; this.dimTo = 0; this.lead = null; this.stars = null; this.home(); }
      if (turn) { this.shownPov = this.pov; this.colors(); }
      for (const a of this.actors) {
        const m = v.mons[a.id];
        if (!m) continue;
        a.debut = false;
        if (a.masked && this.pack && !(this.pack.mons[a.id] || {}).anon) quiet(() => this.meet(a, null));      // つなぎ直した時など、演出なしで正体だけ届いとる
        const was = a.slot, L0 = a.L;
        a.hp = a.bar = a.tail = m.hp; a.max = Math.max(1, m.maxHp); a.dead = !!m.dead; a.slot = m.dead ? -1 : m.slot;
        a.st = m.st ? { k: m.st.k, t: m.st.t } : null; a.trap = m.trap | 0; a.cd = Array.isArray(m.cd) ? m.cd.slice() : [];
        a.buffs = {}; for (const k in m.buffs || {}) a.buffs[k] = { d: m.buffs[k].d, t: m.buffs[k].t };
        a.hid = !!m.hid; a.moves = m.moves || []; a.shout = null;
        if (a.on) quiet(() => this.seat(a));             // 1体の置き場所でつまずいても、ほかの子の数字は合わせる
        /* 棒立ちの子は呼吸の続きから。毎ターン頭に戻すと、ターンの変わり目でぴくっとなる */
        const same = was === a.slot && L0 === a.L, t = a.anim === 'idle' && same ? a.t : null, land = same && !hard ? a.seqT : null, cry = same && !hard ? a.cryT : null;
        a.rest(); if (t != null) a.t = t; a.seqT = land; a.cryT = cry;      // 着地のコマ割りと、これから鳴く声は、命令の画面に変わっても続ける
        if (hard) a.card.u = a.on ? 1 : 0;
      }
      this.omens = (v.delayed || []).map(x => ({ at: x.at, side: x.side, slot: x.slot }));
      this.turnNo = v.turn;
      this.base = clamp(0.1 + 0.05 * (v.quarter || 0), 0.1, 0.42);
      if (v.phase === 'over') { this.crown(v); this.dimTo = 0.26; } else this.result = null;
      this.sign(v);
    }
    /* 決着のあとの姿。演出の終わりと、途中から開いた時の両方がここを通る */
    crown(v) {
      this.result = { win: v.winner, why: v.why, t: this.result ? this.result.t : 0 };
      for (const a of this.actors) a.joy = a.on && a.side === v.winner;
    }

    /* 見せとる数字へ、イベント1つぶんを足しこむ。演出の途中で呼んでも、終わってからまとめて呼んでも、効くのは1回だけ */
    apply(e, v) {
      const j = this.job, done = j ? j.done : null;
      if (done) { if (done.has(e)) return; done.add(e); }
      const a = e.m >= 0 ? this.actors[e.m] : null;
      switch (e.t) {
        case 'send': if (a) { for (const x of this.actors) if (x !== a && x.on && x.side === e.side && x.slot === e.slot) x.slot = -1; a.slot = e.slot; a.dead = false; a.hp = e.hp; a.max = Math.max(1, e.max); a.buffs = {}; a.trap = 0; a.shout = null; this.seat(a); } break;
        case 'recall': if (a) { a.slot = -1; a.buffs = {}; a.trap = 0; a.shout = null; } break;
        case 'turn': this.turnNo = e.n; for (const x of this.actors) { const m = v.mons[x.id]; if (m) { x.cd = Array.isArray(m.cd) ? m.cd.slice() : []; x.moves = m.moves || []; } x.shout = null; } this.sign(v, e); break;
        case 'act': case 'clash': for (const r of e.res || []) this.apply(r, v); break;
        case 'hit': case 'tick': case 'recoil': case 'heal': if (a) { if (e.hp < a.hp) { a.wait = 0.46; a.pang = 1; } a.hp = e.hp; a.max = Math.max(1, e.max); } break;
        case 'buff': if (a) {
          const b = a.buffs[e.stat];
          if (b && Math.sign(b.d) === Math.sign(e.d)) { if (!e.ext) b.d = e.d; b.t = Math.max(b.t, e.turns); }
          else { const n = (b ? b.d : 0) + e.d; if (n) a.buffs[e.stat] = { d: n, t: e.turns }; else delete a.buffs[e.stat]; }
        } break;
        case 'unbuff': if (a) delete a.buffs[e.stat]; break;
        case 'status': if (a) a.st = { k: e.k, t: e.turns }; break;
        case 'cure': if (a) a.st = null; break;
        case 'trap': if (a) a.trap = e.turns + 1; break;
        case 'foresee': this.omens.push({ at: (this.turnNo || v.turn) + e.turns, side: e.side, slot: e.slot }); break;
        case 'faint': if (a) { a.dead = true; a.hp = 0; a.slot = -1; a.st = null; a.buffs = {}; a.trap = 0; a.shout = null; } break;
        case 'out': for (const x of this.actors) if (x.side === e.side) x.slot = -1; this.omens = this.omens.filter(o => o.side !== e.side); break;
        case 'end': this.result = { win: e.win, why: e.why, t: 0 }; break;
      }
    }

    /* ---- 時計 ---- */
    update(dt) {
      if (this.dead) return;
      dt = clamp(+dt || 0, 0, 0.25);
      this.clock += dt; this.bgT += dt;
      quiet(() => this.crowd(dt));                       // 客席のことで試合を止めん
      let left = dt * (this.job ? this.tempo : 1);
      const h = left > 0.07 ? 1 / 30 : 1 / 60;
      this.busy = true;
      while (left > 1e-6 && !this.cut) { const s = Math.min(left, h); left -= s; try { this.step(s); } catch (e) { this.oops('進める', e); if (this.job) this.cut = true; break; } }
      this.busy = false;
      if (this.cut) { this.cut = false; this.finish(true); }
    }
    step(h) {
      /* 札・数字・幕は、時間止めの間も動く（止まるのは体と技だけ。全部止めると、固まったように見える） */
      const read = this.job ? Math.min(1, 1.7 / this.tempo) : 1;          // 読ませる札は、早送りでも目に入る長さだけ残す（×3 で同じだけ縮めると0.3秒しか出とらん）
      for (const c of this.cues) if (c.free) c.t += c.say ? h * read : h;
      for (const a of this.actors) {
        if (a.jolt > 0) a.jolt = Math.max(0, a.jolt - h * 4);
        if (a.mark) a.mark.t += h;
        if (a.pang > 0) a.pang = Math.max(0, a.pang - h * 1.9);
        const s = this.stars && !this.stars.has(a.id) ? 1 : 0; if (a.shy !== s) a.shy += clamp(s - a.shy, -h * 6, h * 6);
      }
      if (this.snap > 0) this.snap -= h;
      this.type(h);
      SCREEN.update(h);                                  // 光とゆれは、止まっとる間も・ゆっくりの間も普通の速さで引かせる（決めの一瞬が、白いもやに隠れたまま終わる）
      if (this.stop > 0) { const u = Math.min(this.stop, h); this.stop -= u; h -= u; if (h <= 1e-6) return; }
      const s = h * this.slow; this.now += s;
      for (let i = this.flows.length - 1; i >= 0; i--) { const f = this.flows[i]; try { f.go(s); } catch (e) { f.done = true; this.oops('演出の枝', e); } }
      if (this.flows.some(f => f.done)) this.flows = this.flows.filter(f => !f.done);
      if (this.main) {
        try { this.main.go(s); } catch (e) { this.oops('再生', e); this.cut = true; return; }
        if (this.main && this.main.done) { this.finish(false); return; }
      }
      for (const a of this.actors) if (a.L) a.update(s);
      for (const x of this.fxs) {
        try { x.fx.update(this.gait(x, s)); if (x.front) x.front(x.fx); } catch (e) { x.fx.state = 'dead'; this.oops('技の絵', e); }
      }
      if (this.fxs.some(x => x.fx.state === 'dead')) this.fxs = this.fxs.filter(x => x.fx.state !== 'dead');
      if (this.calm) SCREEN.evs = SCREEN.evs.filter(e => e.k !== 'shake' && e.k !== 'flash' && e.k !== 'blink' && e.k !== 'lines');
      /* 技が出す白い光は、当たった瞬間の絵を隠さん強さまで。点滅は、目に強すぎん強さまで（技のデータは変えん。ここで見せる時だけ） */
      for (const e of SCREEN.evs) if (!e.eased) { e.eased = true; const top = e.k === 'flash' ? 0.7 : e.k === 'blink' ? 0.36 : 1; if (e.c.strength > top) e.c = { ...e.c, strength: top }; }
      for (const c of this.cues) if (!c.free) c.t += s;
      if (this.cues.some(c => c.t >= c.d)) this.cues = this.cues.filter(c => c.t < c.d);
      for (const c of this.overs) c.t += h;
      if (this.overs.some(c => c.t >= c.d)) this.overs = this.overs.filter(c => c.t < c.d);
      this.dim += clamp(this.dimTo - this.dim, -s * 3.2, s * 5);
      if (this.result) this.result.t += h;
      const C = this.cam, q = 1 - Math.exp(-C.v * h);
      C.x += (C.tx - C.x) * q; C.y += (C.ty - C.y) * q; C.z += (C.tz - C.z) * q;
    }
    /* 技の絵を進める秒。p>1 の技は、はじめゆっくり・当たるほど速い（合計の長さは同じ）。
       真っすぐ同じ速さやと、大きい弾が相手の顔の前でもたついて、当たった瞬間がぼやける */
    gait(x, s) {
      if (!(x.p > 1) || x.t >= x.T) return s * x.rate;
      const u = x.t / x.T; x.t += s;
      const w = Math.min(1, x.t / x.T);
      return (Math.pow(w, x.p) - Math.pow(u, x.p)) * x.T * x.rate + Math.max(0, x.t - x.T) * x.rate;
    }
    par(gen) { this.flows.push(new Flow(gen)); }
    /* 0→1 を毎こま渡す */
    *ease(sec, fn) { const t0 = this.now; for (;;) { const u = sat((this.now - t0) / sec); fn(u); if (u >= 1) return; yield; } }
    /* 2体以上並ぶ形では、寄りを浅くする。大きく寄ると、奥の子の顔が情報の枠の下へもぐって、端の子は画面の外へ出る */
    look(x, y, z, v) {
      const C = this.cam, t = this.tight; C.tz = this.less() ? 1 : Math.max(1, t ? 1 + (z - 1) * 0.45 : z);
      C.tx = t ? lerp(W / 2, x, 0.6) : x; C.ty = t ? Math.min(y, 46 + 66 / C.tz) : y; C.v = v || 7;
    }
    home(v) { this.look(W / 2, H / 2, 1, v || 6); }

    /* ---- 客席の熱 ----
       出来事のたびに熱を上げて、あとは勝手に冷める。対戦画面の応援ボタンも同じ客席へ hype() を呼んでくるけん、
       自分が置いた値より上がっとったら取りこむ（上書きして消すと、押しても沸かん） */
    crowd(dt) {
      const sc = this.scenery;
      if (sc.goal > this.set0 + 0.02) this.heat = Math.max(this.heat, sc.goal);
      this.heat += (this.base - this.heat) * (1 - Math.exp(-dt * (this.heat > this.base ? 0.34 : 2)));
      this.set0 = this.result ? Math.max(this.heat, 0.62) : this.heat;
      quiet(() => sc.hype(this.set0)); quiet(() => sc.update(dt));
      const S = sound();
      if (S && S.crowd && this.view0) S.crowd.level(clamp(this.set0, 0.08, 1));
    }
    roar(v, o) {
      this.heat = Math.max(this.heat, v);
      const sc = this.scenery, S = sound();
      if (o && o.wave) quiet(() => sc.wave());
      if (o && o.flash) quiet(() => sc.flash(o.flash));
      if (o && o.cheer && S && S.crowd) quiet(() => S.crowd.cheer(o.cheer));
      if (o && o.gasp && S && S.crowd) quiet(() => S.crowd.gasp());
    }
    /* 音。IDは書かん。「何が起きたか」だけ伝える（掟8） */
    ring(name, o) { const S = sound(); if (S && S.ev) quiet(() => S.ev(name, o)); }
    sys(name) { quiet(() => playSys(name)); }
    duck(sec, depth) { const S = sound(); if (S && S.bgm && S.bgm.duck) quiet(() => S.bgm.duck(sec / Math.max(0.5, this.speed), depth)); }

    /* ---- 置き場所 ---- */
    spot(side, slot) {
      const P = PLACE[this.fmt];
      if (side === this.pov) return { L: P.near[slot] || P.near[0], near: true };
      const n = this.pack ? this.pack.sides.length : 2;
      if (n <= 2) return { L: P.far[slot] || P.far[0], near: false };
      const far = this.pack.sides.map(s => s.id).filter(s => s !== this.pov);
      return { L: P.far[Math.max(0, far.indexOf(side))] || P.far[0], near: false };
    }
    seat(a) { const s = this.spot(a.side, a.slot); if (a.L !== s.L || a.near !== s.near) a.put(s.L, s.near, this.tight); }
    /* 今の技に関係ある子だけを明るく残す。3体以上おる形では、これが無いと「だれがだれに」が追えん */
    only(list) { this.stars = list && this.tight ? new Set(list.map(a => a.id)) : null; }
    onStage(side) { return this.actors.filter(a => a.on && (side == null || a.side === side)); }
    colors() {
      if (!this.pack) return;
      const ids = this.pack.sides.map(s => s.id), row = [this.pov].concat(ids.filter(s => s !== this.pov)), key = row.join();
      if (this.rowKey === key) return;
      this.rowKey = key; quiet(() => this.scenery.teams(row));
    }
    /* 電光掲示板 */
    sign(v, e) {
      const t = e ? e.n : v.turn, q = e ? e.q : v.quarter;
      quiet(() => (this.result ? this.scenery.board(this.result.win < 0 ? '引き分け' : '勝者', this.result.win < 0 ? '' : StText.side(v, this.result.win)) : this.scenery.board('第' + Math.max(1, q || 1) + 'クォーター', 'ターン ' + Math.max(1, t || 1))));
    }

    /* 撃てる分類。対戦画面が tell() で渡してきたらそれ、無ければ見えとる技から自分で数える。
       相手のまだ見とらん技は「？」のまま出す。そこを読むのがこの試合の駆け引きやけん */
    cats(a) {
      if (a.told) return CATS.map(c => ((a.told.ready || []).includes(c) ? 2 : (a.told.wait || []).includes(c) ? 1 : (a.told.unknown || []).includes(c) ? 3 : 0));
      let dark = false; const s = { melee: 0, ranged: 0, remote: 0, support: 0 };
      a.moves.forEach((mv, i) => {
        if (!mv || mv.hid) { dark = true; return; }
        const c = mv.kind === 'support' ? 'support' : mv.range;
        s[c] = Math.max(s[c] || 0, (a.cd[i] || 0) > 0 ? 1 : 2);
      });
      return CATS.map(c => s[c] || (dark ? 3 : 0));
    }
    tell(map) { for (const a of this.actors) a.told = map && map[a.id] ? map[a.id] : null; }

    /* ---- 印と、狙い ---- */
    focus(list) { this.marks = (list || []).slice(); }
    pick(list, fn) {
      const set = new Set((list || []).filter(m => this.actors[m] && this.actors[m].on));
      this.cand = set.size ? { set, fn, hot: -1, t: this.clock } : null;
      this.cv.style.cursor = '';
    }
    pickEnd() { if (this.cand) { this.cand = null; this.cv.style.cursor = ''; } }
    hit(cx, cy) { const p = this.at(cx, cy); return p ? this.find(p.x, p.y, null) : -1; }
    at(cx, cy) { const r = this.cv.getBoundingClientRect(); return r.width && r.height ? { x: (cx - r.left) / r.width * W, y: (cy - r.top) / r.height * FULL, per: W / r.width } : null; }
    /* 絵と情報の枠のどっちでも押せる。体は指の幅（44px）より小さくならんように広げる */
    find(x, y, set) {
      let best = -1, bd = 1e9;
      const pad = set ? 10 : 5;
      for (const a of this.actors) {
        if (!a.on || !a.L || !a.body || (set && !set.has(a.id))) continue;
        const b = a.L.box, o = a.body, cx = o.x + o.w / 2, cy = o.y + o.h / 2, hw = Math.max(26, o.w / 2) + pad, hh = Math.max(26, o.h / 2) + pad;
        if (x >= b[0] - 3 && x <= b[0] + b[2] + 3 && y >= b[1] - 3 && y <= b[1] + b[3] + 3) return a.id;
        if (Math.abs(x - cx) <= hw && Math.abs(y - cy) <= hh && y < H) { const d = Math.hypot((x - cx) / hw, (y - cy) / hh); if (d < bd) { bd = d; best = a.id; } }
      }
      return best;
    }
    onTap(e) {
      const c = this.cand;
      if (!c) return;
      const p = this.at(e.clientX, e.clientY), m = p ? this.find(p.x, p.y, c.set) : -1;
      if (m < 0) return;
      e.stopImmediatePropagation(); e.preventDefault();
      try { c.fn(m); } catch (x) { this.oops('狙い', x); }
    }
    onMove(e) {
      const c = this.cand;
      if (!c || e.pointerType === 'touch') return;
      const p = this.at(e.clientX, e.clientY); c.hot = p ? this.find(p.x, p.y, c.set) : -1;
      this.cv.style.cursor = c.hot >= 0 ? 'pointer' : '';
    }

    /* ---- 会話の枠 ---- */
    say(text) { if (!this.job && !this.dead) { const s = String(text == null ? '' : text); if (s) this.talk([s], false); else this.box = { rows: [], n: 0, len: 0 }; } }
    /* add＝前の行を残して下に足す。now＝一気に出す。cat＝1行目の頭に付ける分類の印（読み合いの材料やけん、技の名前と並べて見せる） */
    talk(list, add, now, cat) {
      const B = this.box; list = (list || []).filter(s => s != null && s !== '');
      if (!list.length) return;
      if (add) B.n = B.len; else { B.rows = []; B.n = B.len = 0; }
      list.forEach((s, i) => { this.fold(s, cat && !i ? 19 : 0).forEach((r, j) => { B.rows.push({ s: r, cat: cat && !i && !j ? cat : '' }); B.len += r.length; }); if (this.job) this.fire('line', s); });
      while (B.rows.length > 2) { const r = B.rows.shift(); B.len -= r.s.length; B.n = Math.max(0, B.n - r.s.length); }
      if (now) B.n = B.len;
    }
    /* 枠の幅（全角21字）で折る。言葉の途中で切れんように、まず空白と「！」の後ろで折る */
    fold(s, less) {
      const w = t => this.ink.width(t.replace(/[　 ]+$/, ''), 16);
      let max = 347 - (less || 0);
      if (w(s) <= max) return [s];
      const out = []; let line = '';
      const cut = () => { out.push(line.replace(/[　 ]+$/, '')); line = ''; max = 347; };
      for (const part of s.split(/(?<=[　 。！])/)) {
        if (line && w(line + part) > max) cut();
        line += part;
        while (w(line) > max) { let n = line.length; while (n > 1 && w(line.slice(0, n)) > max) n--; const rest = line.slice(n); line = line.slice(0, n); cut(); line = rest; }
      }
      if (line) cut();
      return out;
    }
    type(h) { const B = this.box; if (B.n < B.len) B.n = Math.min(B.len, B.n + h * 62); }

    /* ---- かたづけ ---- */
    close() {
      if (this.dead) return;
      const j = this.job; this.job = null; this.main = null; this.dead = true;
      this.clear();
      this.cv.removeEventListener('click', this.tapFn); this.cv.removeEventListener('pointermove', this.moveFn); this.cv.style.cursor = '';
      if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', this.fontFn);
      const S = sound();
      if (S && S.crowd) quiet(() => S.crowd.stop());
      if (S && S.clearMoves) quiet(() => S.clearMoves()); else if (typeof AUDIO_CFG !== 'undefined') for (const t of this.tricks.values()) quiet(() => { delete AUDIO_CFG.moves[t.key]; });
      for (const id of this.voices) this.hush(id);
      this.tricks.clear(); this.outfits.clear(); this.same.clear(); this.ink.clear(); this.busts.clear(); this.fns = { ev: [], line: [] };
      if (j) j.ok();
    }

    /* ============================================================
       6. イベントの見せ方（合図と小さい出来事）

       on_◯◯ はイベントの種類ごとに1つ。大事なのは3つだけ：
         tell1(i) … 画面に出た瞬間に呼ぶ（弾幕や上の帯がこれに合わせて動く）
         apply(e) … 数字が変わる瞬間に呼ぶ（呼び忘れても、終わったら必ず通る）
         yield    … 次のイベントへ進むまでの間
       ============================================================ */
    /* 出ては消える絵。lay：back＝体の後ろ／front＝体の前／top＝情報の枠より上（カメラの影響も受けん）。
       free＝時間止めの間も動く。say＝読ませる物（早送りの時も、縮めすぎん） */
    cue(d, draw, o) { const c = { t: 0, d, draw, lay: 'front', free: false, ...(o || {}) }; if (this.cues.length > 90) this.cues.shift(); this.cues.push(c); return c; }
    get seq() { return this.nn = ((this.nn || 0) + 1) % 100000; }

    /* 体の上の点。技の行き先・数字・札は全部ここを基準にする */
    heart(a) { const p = this.heart0(a); if (a.shift) { p.x += a.shift.x; p.y += a.shift.y; } return p; }
    heart0(a) { const L = a.L, b = a.body, h = clamp(b ? b.h : L.s, L.s * 0.55, L.s * 1.2); return { x: b ? clamp(b.x + b.w / 2, L.cx - 16, L.cx + 16) : L.cx, y: L.y - h * 0.46 }; }
    mouth(a) { const L = a.L, b = a.body, h = clamp(b ? b.h : L.s, L.s * 0.6, L.s * 1.15); return { x: L.cx + a.face * clamp(b ? b.w * 0.36 : L.s * 0.33, L.s * 0.24, L.s * 0.42), y: L.y - h * 0.6 }; }
    crownY(a) { const L = a.L, b = a.body; return L.y - clamp(b ? b.h : L.s, L.s * 0.6, L.s * 1.2); }

    /* 飛び散る点。場所は時刻から直に計算する（粒を1つずつ覚えん） */
    burst(x, y, o) {
      const n = o.n || 12, cols = o.cols || ['#ffffff'], sp = o.sp || 160, size = o.size || 4, s = this.seq, grav = o.grav || 0, up = o.up || 0, k = o.k || 5;
      return this.cue(o.d || 0.45, (g, u, t) => {
        for (let i = 0; i < n; i++) {
          const an = hash3(i, s, 1) * TAU, v = sp * (0.35 + 0.65 * hash3(i, s, 2)), d = v * (1 - Math.exp(-k * t)) / k, z = size * (0.5 + hash3(i, s, 3) * 0.7) * (1 - u * u);
          if (z < 0.4) continue;
          g.fillStyle = cols[i % cols.length]; g.fillRect(x + Math.cos(an) * d * (o.wide || 1) - z / 2, y + Math.sin(an) * d * (o.flat || 0.85) - up * d + grav * t * t / 2 - z / 2, z, z);
        }
      }, { lay: o.lay || 'front', free: !!o.free });
    }
    /* 地面に広がる輪 */
    ripple(x, y, r, col, o) { o = o || {}; return this.cue(o.d || 0.42, (g, u) => { g.globalAlpha = (1 - u) * (o.a || 0.9); g.strokeStyle = col; g.lineWidth = Math.max(0.6, (o.w || 3) * (1 - u)); const q = r * (0.25 + 0.75 * out3(u)); g.beginPath(); g.ellipse(x, y, q, q * (o.flat || 0.3), 0, 0, TAU); g.stroke(); g.globalAlpha = 1; }, { lay: o.lay || 'back' }); }
    /* 当たった瞬間のギザギザ */
    spike(x, y, r, col, o) {
      o = o || {}; const s = this.seq, n = o.n || 11;
      return this.cue(o.d || 0.2, (g, u) => {
        const q = r * (0.45 + 0.75 * out3(u * 1.4)), pts = [], pi = [];
        for (let i = 0; i < n * 2; i++) { const an = i / n * Math.PI + s, k = i & 1 ? 0.42 : 0.8 + 0.35 * hash3(i, s, 5); pts.push([x + Math.cos(an) * q * k, y + Math.sin(an) * q * k]); pi.push([x + Math.cos(an) * q * k * 0.62, y + Math.sin(an) * q * k * 0.62]); }
        g.globalAlpha = u < 0.55 ? 1 : 1 - (u - 0.55) / 0.45; poly(g, pts, col); poly(g, pi, '#ffffff'); g.globalAlpha = 1;
      }, { lay: 'front', free: true });
    }

    /* 足もとの棒。ダメージの数字は飛ばさん決まりやけん、効いた分は「見とる所のすぐそば」の棒の減り方で見せる。
       2体以上並ぶ形の奥の子は、頭のすぐ上に情報の枠があるけん要らん */
    meter(a) {
      if (!a.L || (this.tight && !a.near)) return;
      const old = this.cues.find(c => c.meter === a.id && c.L === a.L);
      if (old) { old.d = old.t + 1.25; return; }
      const L = a.L, w = a.near ? (this.tight ? 66 : 80) : 68, h = a.near && !this.tight ? 8 : 7, x = clamp(this.heart(a).x, w / 2 + 6, W - w / 2 - 6), y = a.near ? Math.min(H - 9, L.y + 9) - (this.tags ? 15 : 0) : L.y + 15;
      const c = this.cue(1.25, (g, u, t) => {
        const m = Math.max(1, a.max), r = clamp(a.bar / m, 0, 1), q = clamp(a.tail / m, 0, 1), z = clamp(a.hp / m, 0, 1), C = hpCols(r), px = v => (v > 0 ? Math.max(1.4, w * v) : 0), f = a.pang, s = pop(t / 0.12);
        g.globalAlpha = 1 - seg(t, c.d - 0.18, c.d); g.translate(x + (f > 0.4 ? Math.sin(t * 90) * 2.2 * f : 0), y); g.scale(1, s);
        panel(g, -w / 2 - 3, -h / 2 - 3, w + 6, h + 6, f > 0.5 ? '#6a1018' : NAVY, '#ffffff', 1.2); g.fillStyle = '#434b66'; g.fillRect(-w / 2, -h / 2, w, h);
        if (q > r) { g.fillStyle = '#ffffff'; g.fillRect(-w / 2, -h / 2, px(q), h); }
        if (z > r) { g.fillStyle = '#d4ffe0'; g.fillRect(-w / 2, -h / 2, px(z), h); }
        g.fillStyle = C[0]; g.fillRect(-w / 2, -h / 2, px(r), h); g.fillStyle = C[1]; g.fillRect(-w / 2, -h / 2, px(r), h * 0.4);
      }, { free: true, say: true, lay: 'over', meter: a.id, L, ax: x, ay: y, hw: w / 2 + 3, hh: h / 2 + 3 });
    }

    /* 札の置き場。体の前や情報の枠にかぶせん所を、形ごとに決めとく。
       2体以上並ぶ形の奥の子は、頭の上がすぐ枠やけん、足もとへ */
    perch(a, w, h) {
      const far = this.tight && !a.near, p = this.heart(a);
      let l = 4, r = W - 4; if (!this.tight && !a.near) l = Math.min(238, W - 4 - w); else if (this.fmt === 'double' && a.near) r = Math.max(w + 8, 196);
      return { x: clamp(p.x, l + w / 2, r - w / 2), y: far ? a.L.y - 5 : Math.max(this.tight ? 51 : h / 2 + 3, this.crownY(a) - 6), up: far ? 1 : -1 };
    }
    /* 札。同じ子に続けて出たら積む */
    plate(a, text, o) {
      o = o || {};
      if (!a || !a.L) return;
      if (typeof text === 'string') { const c = this.cues.find(c => c.who === a.id && c.text === text && c.t < c.d * 0.8); if (c) { c.t = Math.min(c.t, 0.16); return; } }      // 同じ言葉が続いたら、積まずに出し直す
      const n = this.cues.filter(c => c.who === a.id && c.t < c.d * 0.8).reduce((m, c) => m + c.hh * 2 - 1, 0), px = Math.round((o.px || 13) * (this.tight ? 0.9 : 1)), str = typeof text === 'function' ? text : () => text;
      const w = this.ink.width(str(), px) + 14, h = px + 7, P = this.perch(a, w, h), x = P.x;
      let y = P.y + P.up * n; if (P.up < 0 && y < h / 2 + 2) y = P.y + n; if (o.y != null) y = o.y;
      const col = o.col || GOLD;
      this.cue(o.d || 0.95, (g, u, t) => {
        const s = pop(t / 0.16), al = 1 - seg(u, 0.8, 1), yy = y - out3(u) * 4;
        g.globalAlpha = al; g.translate(x, yy); g.scale(s, s);
        poly(g, [[-w / 2 - 1, -h / 2 - 1], [w / 2 + 4, -h / 2 - 1], [w / 2 + 1, h / 2 + 1], [-w / 2 - 4, h / 2 + 1]], col);
        poly(g, [[-w / 2 + 0.6, -h / 2 + 0.7], [w / 2 + 2, -h / 2 + 0.7], [w / 2 - 0.6, h / 2 - 0.7], [-w / 2 - 2, h / 2 - 0.7]], NAVY);
        this.ink.put(g, str(), 0, 0.4, px, o.st || 'white');
      }, { who: a.id, text: typeof text === 'string' ? text : null, free: true, say: true, lay: 'over', ax: x, ay: y, hw: w / 2 + 4, hh: h / 2 + 1 });
    }

    /* 読みの勝ち負け。札を出すんは、いつも「読み勝った子」の方。
       やられた子の上に出すと、どっちが読み勝ったのか分からん。何が何に勝ったかは、分類の印を並べてそのまま見せる */
    verdict(a, win, lose) {
      if (!a || !a.L || !a.on || this.cues.some(c => c.verdict === a.id && c.t < 0.4)) return;      // まとめて何体に読み勝っても、祝うのは1回
      const z = this.tight ? 0.84 : a.near ? 1 : 0.86, px = 19, ic = 17, text = '読み勝ち！', tw = this.ink.width(text, px), w = tw + ic * 2 + 36, h = 27, P = this.perch(a, w * z + 6, h * z), S = SIDE[a.side] || SIDE[0], d = a.near ? -1 : 1, x = P.x, dark = mix(S.dark, '#04060f', 0.35);
      let y = this.tight ? P.y + (a.near ? -5 : 0) : a.near ? Math.max(72, this.crownY(a) - 15) : 17;
      for (const c of this.cues) if (c.verdict != null && c.t >= 0.4 && c.d > c.t + 0.14) c.d = c.t + 0.14;      // 前の手の帯が残っとったら引っこめる。2本ならぶと、いまどっちが読み勝ったのか分からん
      /* まとめて当てる技で、片方には読み勝ち、片方には読まれることがある。帯どうしが重なったら、後から来た方がずれる。
         手前の子は背中が見えとるだけやけん、頭にかぶっても顔は隠れん */
      const o = this.cues.find(c => c.verdict != null && c.t < c.d * 0.86 && Math.abs(c.ax - x) < c.hw + w * z / 2 + 6 && Math.abs(c.ay - y) < c.hh + h * z / 2 + 3);
      if (o) y = o.ay + (a.near ? 1 : -1) * (o.hh + h * z / 2 + 4);
      this.cue(1.35, (g, u, t) => {
        const s = z * (0.6 + 0.4 * pop(t / 0.17) + 0.5 * (1 - seg(t, 0, 0.09))), al = 1 - seg(u, 0.86, 1), band = m => [[-w / 2 - m + 5, -h / 2 - m], [w / 2 + m + 5, -h / 2 - m], [w / 2 + m - 5, h / 2 + m], [-w / 2 - m - 5, h / 2 + m]];
        g.globalAlpha = al; g.translate(x + d * 60 * (1 - out3(t / 0.13)), y); g.scale(s, s);
        for (let i = 0; i < 12; i++) { const an = i / 12 * TAU + 0.2, q = out3(t / 0.4), r0 = 20 + q * 58, r1 = r0 + 20 * (1 - q); if (q >= 1) break; g.strokeStyle = i & 1 ? '#fff6c8' : GOLD; g.lineWidth = 2.6 * (1 - q); g.beginPath(); g.moveTo(Math.cos(an) * r0 * 1.5, Math.sin(an) * r0 * 0.7); g.lineTo(Math.cos(an) * r1 * 1.5, Math.sin(an) * r1 * 0.7); g.stroke(); }
        poly(g, band(3.4), NAVY); poly(g, band(2), GOLD); poly(g, band(0), dark);
        g.save(); poly(g, band(0)); g.clip(); poly(g, [[-w / 2 - 6, -h / 2], [-w / 2 + ic * 2 + 28, -h / 2], [-w / 2 + ic * 2 + 18, h / 2], [-w / 2 - 6, h / 2]], S.col);
        const gl = -w / 2 - 30 + seg(t, 0.16, 0.5) * (w + 70); g.globalAlpha = al * 0.55; poly(g, [[gl, h / 2], [gl + 12, h / 2], [gl + 26, -h / 2], [gl + 14, -h / 2]], '#ffffff'); g.restore(); g.globalAlpha = al;
        const l = -w / 2 + 4 + ic / 2; this.chip(g, l, 0, ic, win, 2); poly(g, [[l + ic / 2 + 2.4, -4.4], [l + ic / 2 + 8.4, 0], [l + ic / 2 + 2.4, 4.4]], '#ffffff'); this.chip(g, l + ic + 11, 0, ic - 2, lose, 1);
        this.ink.put(g, text, w / 2 - tw / 2 - 5, 0.6, px, 'gold');
      }, { who: a.id, verdict: a.id, free: true, say: true, lay: 'over', ax: x, ay: y, hw: w * z / 2 + 6, hh: h * z / 2 + 3 });
      this.par(this.proud(a)); this.ring('read');
      this.roar(0.92, { cheer: 0.7, wave: true, flash: 5 });
    }
    /* 読み勝った子が、金色に光って胸を張る */
    *proud(a) {
      const o = a.glow = { col: GOLD, a: 1 }; this.sparkle(a, 10, ['#fff7c0', GOLD], 0.8); this.ripple(a.L.cx, a.L.y - 2, a.L.s * 0.8, GOLD, { d: 0.5 });
      yield 0.34;
      if (!a.aim && a.glow === o) { yield* this.ease(0.3, u => { a.hop = Math.sin(u * Math.PI) * 9 * a.mv; }); a.hop = 0; } else yield 0.3;
      yield* this.ease(0.4, u => { o.a = 1 - u; }); if (a.glow === o) a.glow = null;
    }
    /* 分類の印（近・遠・隔・補）。mode 2＝撃てる 1＝撃てん */
    chip(g, x, y, s, cat, mode) {
      const col = RANGE_COL[cat] || '#8890a8';
      g.fillStyle = mode === 2 ? mix(col, '#000000', 0.45) : '#2a3044'; g.fillRect(x - s / 2, y - s / 2, s, s);
      g.fillStyle = mode === 2 ? col : '#4a5268'; g.fillRect(x - s / 2 + 1, y - s / 2 + 1, s - 2, s - 2);
      this.ink.put(g, RANGE_ICON[cat] || '？', x, y + 0.2, s - 2, mode === 2 ? { fill: '#ffffff', edge: mix(col, '#000000', 0.55), w: 0.9 } : { fill: '#a8b0c8', edge: '#20263a', w: 0.8 });
    }

    /* ---- 合図の絵 ---- */
    arrows(a, col, up) {
      const p = this.heart(a), b = a.L.s, s = this.seq;
      this.cue(0.7, (g, u, t) => {
        for (let i = 0; i < 6; i++) {
          const q = (t - i * 0.055) / 0.46; if (q <= 0 || q >= 1) continue;
          const x = p.x + (hash3(i, s, 1) - 0.5) * b * 0.8, y = p.y + b * 0.3 * (up ? 1 : -1.6) - (up ? 1 : -1) * out3(q) * b * 0.78, z = b * 0.085, d = up ? -1 : 1;
          g.globalAlpha = Math.sin(q * Math.PI);
          const A = (m, c) => poly(g, [[x, y + d * (z + m)], [x + z + m, y - d * m * 0.4], [x + z * 0.45 + m * 0.6, y - d * m * 0.4], [x + z * 0.45 + m * 0.6, y - d * (z * 1.3 + m)], [x - z * 0.45 - m * 0.6, y - d * (z * 1.3 + m)], [x - z * 0.45 - m * 0.6, y - d * m * 0.4], [x - z - m, y - d * m * 0.4]], c);
          A(1.3, NAVY); A(0, col); g.globalAlpha = 1;
        }
      });
      this.ripple(a.L.cx, a.L.y - 2, b * 0.55, col, { d: 0.5 });
    }
    flames(a, n, d) {
      const p = this.heart(a), b = a.L.s, s = this.seq;
      this.cue(d || 0.6, (g, u, t) => {
        for (let i = 0; i < n; i++) {
          const q = (t - i * 0.03) / 0.42; if (q <= 0 || q >= 1) continue;
          const x = p.x + (hash3(i, s, 1) - 0.5) * b * 0.72 + Math.sin(t * 14 + i) * 2, y = a.L.y - b * 0.05 - out3(q) * b * (0.35 + 0.55 * hash3(i, s, 2)), r = b * 0.10 * Math.sin(Math.min(1, q * 1.3) * Math.PI * 0.9);
          if (r < 0.7) continue;
          pxDisc(g, x, y, r, '#c8260c'); pxDisc(g, x, y + r * 0.2, r * 0.7, '#ff8a1e'); pxDisc(g, x, y + r * 0.4, r * 0.36, '#ffe65a'); g.fillStyle = '#ff8a1e'; g.fillRect(x - r * 0.25, y - r * 1.7, r * 0.5, r);
        }
      });
    }
    bubbles(a, n, cols, d) {
      const p = this.heart(a), b = a.L.s, s = this.seq;
      this.cue(d || 0.7, (g, u, t) => {
        for (let i = 0; i < n; i++) {
          const q = (t - i * 0.045) / 0.5; if (q <= 0 || q >= 1) continue;
          const x = p.x + (hash3(i, s, 1) - 0.5) * b * 0.78 + Math.sin(q * 6 + i) * 2.5, y = a.L.y - b * 0.08 - q * b * (0.4 + 0.5 * hash3(i, s, 2)), r = b * (0.045 + 0.05 * hash3(i, s, 3));
          if (q > 0.84) { g.fillStyle = cols[0]; for (let k = 0; k < 4; k++) g.fillRect(x + Math.cos(k * 1.57 + 0.7) * r * 1.5 - 0.7, y + Math.sin(k * 1.57 + 0.7) * r * 1.5 - 0.7, 1.5, 1.5); continue; }
          pxDisc(g, x, y, r + 0.8, cols[2]); pxDisc(g, x, y, r, cols[1]); g.fillStyle = cols[0]; g.fillRect(x - r * 0.5, y - r * 0.55, Math.max(1, r * 0.4), Math.max(1, r * 0.4));
        }
      });
    }
    zaps(a, n, d) {
      const p = this.heart(a), b = a.L.s, s = this.seq;
      this.cue(d || 0.55, (g, u, t) => {
        const f = Math.floor(t * 22);
        for (let i = 0; i < n; i++) {
          if (hash3(i, f, s) < 0.35) continue;
          const an = hash3(i, f, s + 1) * TAU; let x = p.x + Math.cos(an) * b * 0.22, y = p.y + Math.sin(an) * b * 0.26; const pts = [[x, y]];
          for (let k = 1; k < 4; k++) { x += Math.cos(an) * b * 0.12 + (hash3(k, f + i, s) - 0.5) * b * 0.2; y += Math.sin(an) * b * 0.12 + (hash3(k, f + i, s + 2) - 0.5) * b * 0.2; pts.push([x, y]); }
          for (const [w, c] of [[4, '#5a4200'], [2.4, '#ffd22a'], [1, '#ffffff']]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); pts.forEach((q, k) => (k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.stroke(); }
        }
      });
    }
    sweat(a, n) {
      const p = this.heart(a), b = a.L.s, y0 = this.crownY(a) + b * 0.14, s = this.seq;
      this.cue(0.6, (g, u, t) => {
        for (let i = 0; i < n; i++) {
          const q = (t - i * 0.07) / 0.42; if (q <= 0 || q >= 1) continue;
          const d = i & 1 ? 1 : -1, x = p.x + d * (b * 0.2 + out3(q) * b * (0.2 + 0.14 * hash3(i, s, 1))), y = y0 - Math.sin(q * Math.PI) * b * 0.16 + q * q * b * 0.18, r = b * 0.045;
          pxDisc(g, x, y, r + 1, NAVY); pxDisc(g, x, y, r, '#8adcff'); g.fillStyle = '#8adcff'; g.fillRect(x - r * 0.35, y - r * 1.9, r * 0.7, r * 1.3); g.fillStyle = '#ffffff'; g.fillRect(x - r * 0.5, y - r * 0.4, 1.2, 1.2);
        }
      }, { lay: 'front' });
    }
    sparkle(a, n, cols, d) {
      const p = this.heart(a), b = a.L.s, s = this.seq;
      this.cue(d || 0.7, (g, u, t) => {
        for (let i = 0; i < n; i++) {
          const q = (t - i * 0.04) / 0.42; if (q <= 0 || q >= 1) continue;
          const x = p.x + (hash3(i, s, 1) - 0.5) * b * 0.9, y = p.y + (hash3(i, s, 2) - 0.5) * b * 0.8 - q * b * 0.22, r = b * 0.075 * Math.sin(q * Math.PI);
          g.fillStyle = cols[i % cols.length]; g.fillRect(x - r, y - r * 0.22, r * 2, r * 0.44 + 0.4); g.fillRect(x - r * 0.22, y - r, r * 0.44 + 0.4, r * 2);
        }
      });
    }
    /* 足元の渦。k は強さ（続いとる間の薄い渦も、かかった瞬間の濃い渦も同じ絵） */
    whirl(g, a, k, t) {
      const L = a.L, r = L.s * 0.52;
      g.save(); g.translate(L.cx, L.y - 2); g.scale(1, 0.32); g.lineCap = 'butt';
      for (let i = 0; i < 3; i++) { const q = r * (0.5 + i * 0.27), s = t * (5 - i) + i * 2; g.globalAlpha = k * (0.9 - i * 0.2); g.strokeStyle = i === 1 ? '#e8fbff' : '#3aa8e8'; g.lineWidth = 5 - i; g.beginPath(); g.arc(0, 0, q, s, s + 4.1); g.stroke(); }
      g.restore();
    }
    /* 時計の印（みらいよち） */
    dial(g, x, y, r, t, col) {
      pxDisc(g, x, y, r + 1.4, NAVY); pxDisc(g, x, y, r, '#f0e4ff'); pxRing(g, x, y, r, r, Math.max(1, r * 0.2), col || '#8a4ad8');
      g.strokeStyle = '#3a1a6a'; g.lineWidth = Math.max(1, r * 0.16); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(t * 7) * r * 0.66, y - Math.cos(t * 7) * r * 0.66); g.moveTo(x, y); g.lineTo(x + Math.sin(t * 0.9) * r * 0.44, y - Math.cos(t * 0.9) * r * 0.44); g.stroke();
    }
    shield(a, col, d) {
      const p = this.heart(a), b = a.L.s, x = p.x + a.dir * b * 0.3;
      this.cue(d || 0.6, (g, u, t) => {
        const s = pop(t / 0.18) * b * 0.36, y = p.y;
        const S = (m, c) => poly(g, [[x, y - s * 0.95 - m], [x + s * 0.72 + m, y - s * 0.62 - m * 0.6], [x + s * 0.66 + m, y + s * 0.3], [x, y + s * 0.98 + m * 1.2], [x - s * 0.66 - m, y + s * 0.3], [x - s * 0.72 - m, y - s * 0.62 - m * 0.6]], c);
        const al = 1 - seg(u, 0.6, 1), rim = (m, c, w) => { g.strokeStyle = c; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); [[x, y - s * 0.95 - m], [x + s * 0.72 + m, y - s * 0.62 - m * 0.6], [x + s * 0.66 + m, y + s * 0.3], [x, y + s * 0.98 + m * 1.2], [x - s * 0.66 - m, y + s * 0.3], [x - s * 0.72 - m, y - s * 0.62 - m * 0.6]].forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.stroke(); };
        g.globalAlpha = al * 0.34; S(0, col); g.globalAlpha = al; rim(0, NAVY, 6); rim(0, '#ffffff', 3.6); rim(0, col, 1.8); g.globalAlpha = al * 0.6;
        const gq = seg(t, 0.12, 0.42), gl = gq * 0.9 - 0.55; g.globalAlpha *= Math.sin(gq * Math.PI); poly(g, [[x + gl * s - 3, y + s * 0.4], [x + gl * s + 2, y + s * 0.4], [x + gl * s + 7, y - s * 0.5], [x + gl * s + 2, y - s * 0.5]], '#ffffff'); g.globalAlpha = 1;
      });
    }
    /* 状態異常の合図。かかった時と、毎ターン減る時の両方 */
    ail(a, k, hard) {
      if (k === 'burn') this.flames(a, hard ? 11 : 6); else if (k === 'para') this.zaps(a, hard ? 6 : 4); else this.bubbles(a, hard ? 11 : 6, k === 'toxic' ? ['#f0b8ff', '#8a2ac0', '#3a0a5a'] : ['#ffe0ff', '#c06ae8', '#5a2080']);
    }

    /* ---- 小さい出来事 ---- */
    /* 続きも軽い合図なら重ねて流す。最後の1つだけ、ちゃんと見せる */
    *beat(ev, i, sec) { const n = ev[i + 1]; yield n && LIGHT[n.t] ? SEC.chain : n && n.t === 'faint' ? 0.3 : sec || SEC.cue; }
    lines(e, v) { return quiet(() => StText.lines(e, v)) || []; }
    who(e) { const a = this.actors[e.m]; return a && a.L && a.on ? a : null; }

    *on_begin(e, v, ev, i) {
      this.tell1(i); this.talk(this.lines(e, v));
      this.ring('vs'); this.roar(0.85, { cheer: 0.85, flash: 14, wave: true });
      const C = this.cam; if (!this.less()) { C.z = 1.42; C.y = 80; } this.home(2.2);
      this.versus(v, SEC.begin);
      yield SEC.begin - 0.22;
    }
    *on_send(e, v, ev, i) {
      const a = this.actors[e.m], next = ev[i + 1], more = next && next.t === 'send', prev = ev[i - 1];
      if (!a) return;
      if (a.late) { const t0 = this.now; yield () => !a.late || this.now - t0 > 1.2; }
      this.apply(e, v); this.tell1(i);
      this.talk(this.lines(e, v), !!(prev && prev.t === 'send'));
      a.enter((a.id * 7919 + (this.turnNo || 0) * 131 + 17) | 0); a.card.u = a.debut ? -3 : -1.2; a.bar = a.tail = a.hp;      // 名前の枠は、姿が見えてから出す（空の台に枠だけ先に出ると、だれが来たか先に読めてしまう）
      this.ring('send');
      this.par(this.landing(a));
      /* 見せ合いで伏せとった子の初登場。「だれが来るか」をずっと考えとった答えが出る瞬間やけん、客席もどよめく */
      if (a.debut) this.roar(0.8, { gasp: true, cheer: 0.5, flash: 10 }); else if (e.why !== 'first') this.roar(0.5, { cheer: 0.3 });
      const wild = a.look.summon && a.look.summon.style === 'wild', tail = Math.min(SEC.landMax, (wild ? 0.64 : 0.53) + a.landTotal + 0.1);
      yield more ? SEC.send : Math.max(SEC.sendEnd, tail);
    }
    *landing(a) {
      const L = a.L, wild = a.anim === 'appearWild';
      if (wild) this.grass(a);
      yield () => a.landed || a.anim !== (wild ? 'appearWild' : 'appear');
      if (!a.landed) return;
      a.landed = false;
      this.ripple(L.cx, L.y - 2, L.s * 0.7, wild ? '#dff0c0' : '#ffffff', { d: 0.4, w: 2.4 });
      this.burst(L.cx, L.y - 3, { n: 12, cols: wild ? ['#7ac84a', '#4a9a2e', '#c8f08a'] : ['#e8eeff', '#b8c4e8', '#8a98c4'], sp: L.s * 2.1, size: L.s * 0.055, flat: 0.28, up: 0.16, d: 0.45 });
      if (!this.calm) SCREEN.trigger({ shake: { power: clamp(L.s / 40, 1, 2.6), dur: 0.16 } }, 'impact');
      if (a.debut) { a.debut = false; this.plate(a, a.name, { col: (SIDE[a.side] || SIDE[0]).col, px: 15, y: L.y + (a.near ? 6 : 16) }); }
    }
    /* 草むらから飛び出す時の、割れる草 */
    grass(a) {
      const L = a.L, s = this.seq, n = 13;
      this.cue(0.85, (g, u, t) => {
        for (let i = 0; i < n; i++) {
          const x = L.cx + (i / (n - 1) - 0.5) * L.s * 1.15, h = L.s * (0.2 + 0.2 * hash3(i, s, 1)) * (1 - seg(u, 0.62, 1)), lean = (t < 0.22 ? Math.sin(t * 60 + i) * 3 : (x - L.cx) * 0.28 * Math.exp(-(t - 0.22) * 4));
          poly(g, [[x - 3.4, L.y + 2], [x + 3.4, L.y + 2], [x + lean, L.y + 2 - h]], ['#2f7a2a', '#4aa83a', '#7ad05a'][i % 3]);
        }
        for (let i = 0; i < 9; i++) { const q = t - 0.2; if (q <= 0) break; const an = -Math.PI * (0.15 + 0.7 * hash3(i, s, 3)), v = L.s * (1.4 + hash3(i, s, 4)), x = L.cx + Math.cos(an) * v * q, y = L.y - 8 + Math.sin(an) * v * q + 190 * q * q; g.fillStyle = i & 1 ? '#8ae06a' : '#4aa83a'; g.save(); g.translate(x, y); g.rotate(q * 9 + i); g.fillRect(-3, -1, 6, 2); g.restore(); }
      });
    }
    *on_recall(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.talk(this.lines(e, v)); this.ring('recall');
      if (!a) return;
      a.react('idle');
      yield* this.ease(0.14, u => { a.white = u; });
      this.sparkle(a, 8, ['#ffffff', '#bfe6ff'], 0.5);
      yield* this.ease(0.24, u => { a.white = 1; a.small = in2(u); a.beam = clamp(u, 0.01, 0.999); });
      this.apply(e, v); a.rest();
      yield 0.06;
    }
    *on_turn(e, v, ev, i) {
      this.apply(e, v); this.tell1(i); this.ring('turn');
      /* 1対1は会場の掲示板が見えとるけん、掲示板そのものを光らせる（下にもう1枚出すと、同じ字が2つならぶ）。
         2体以上ならぶ形では掲示板が枠に隠れるけん、あいとる左上に出す。真ん中には奥の子の顔がある */
      const one = this.fmt === 'single', text = 'ターン ' + e.n, px = one ? 18 : 14, x = one ? 193 : this.fmt === 'double' ? 74 : 52, y = one ? 18 : 22, h = one ? 32 : 20;
      this.cue(0.95, (g, u, t) => {
        const w = one ? 82 : this.ink.width(text, px) + 26, s = out3(t / 0.16), al = 1 - seg(u, 0.78, 1), k = one ? 1 + 0.22 * (1 - seg(t, 0, 0.2)) : 1;
        g.globalAlpha = al; panel(g, x - w * s / 2, y - h * k / 2, w * s, h * k, NAVY, GOLD, 1.3); g.globalAlpha = 1;
        if (s > 0.8) this.ink.put(g, text, x, y + 0.3, px, 'gold', { al, s: k });
      }, { lay: 'top', free: true, say: true });
      yield 0.18;
    }
    *on_need(e, v, ev, i) { this.tell1(i); }
    *on_hold(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.talk(this.lines(e, v), !!(ev[i - 1] && ev[i - 1].t === 'hold')); this.ring('hold');
      if (!a) return;
      const p = this.heart(a), b = a.L.s; a.play('charge', 0.55);
      this.cue(0.62, (g, u, t) => {
        const q = b * (0.62 - 0.16 * out3(t / 0.2)), al = 1 - seg(u, 0.7, 1);
        g.globalAlpha = al; for (const [w, c] of [[5, NAVY], [2.4, '#8ae0ff']]) { g.strokeStyle = c; g.lineWidth = w; for (const d of [-1, 1]) { g.beginPath(); g.moveTo(p.x + d * (q - 7), p.y - q * 0.72); g.lineTo(p.x + d * q, p.y - q * 0.72); g.lineTo(p.x + d * q, p.y + q * 0.72); g.lineTo(p.x + d * (q - 7), p.y + q * 0.72); g.stroke(); } } g.globalAlpha = 1;
      });
      this.plate(a, '間をとる', { col: '#8ae0ff', px: 12 });
      yield* this.beat(ev, i, 0.5);
    }
    *on_cover(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.talk(this.lines(e, v), true); this.ring('cover');
      if (a) { this.shield(a, '#4a9cff', 0.7); this.plate(a, '味方をかばう', { col: '#8ac4ff', px: 12 }); }
      yield* this.beat(ev, i, 0.55);
    }
    *on_buff(e, v, ev, i) {
      const a = this.who(e), B = BUFF[e.stat] || BUFF.atk, up = e.d > 0;
      this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), true); this.ring(up ? 'buff_up' : 'buff_down');
      if (a) { this.arrows(a, up ? B.col : mix(B.col, '#5a78c8', 0.55), up); this.plate(a, (STAT_JP[e.stat] || '') + (up ? '▲' : '▼'), { col: B.col, px: 12, st: up ? 'white' : 'soft' }); if (up && a.anim === 'idle') this.par(this.puff(a)); }
      yield* this.beat(ev, i);
    }
    /* ぐっと胸を張る */
    *puff(a) { yield* this.ease(0.34, u => { a.hop = Math.sin(u * Math.PI) * 5 * a.mv; }); a.hop = 0; }
    *on_unbuff(e, v, ev, i) {
      const a = this.who(e), B = BUFF[e.stat] || BUFF.atk;
      this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), true);
      if (a) this.burst(this.heart(a).x, this.heart(a).y, { n: 10, cols: [B.col, '#ffffff'], sp: 60, size: 3, grav: 60, d: 0.5 });
      yield* this.beat(ev, i, 0.35);
    }
    *on_status(e, v, ev, i) {
      const a = this.who(e), S = STATUS[e.k] || STATUS.burn;
      this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), true); this.ring('status');
      if (a) { this.ail(a, e.k, true); this.plate(a, S.jp, { col: S.col }); if (e.k === 'para') a.jolt = 0.9; this.roar(0.45); }
      yield* this.beat(ev, i, 0.6);
    }
    *on_cure(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), true); this.ring('cure');
      if (a) this.sparkle(a, 9, ['#ffffff', '#bfffd8']);
      yield* this.beat(ev, i, 0.4);
    }
    *on_trap(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), true); this.ring('trap');
      if (a) { this.cue(0.8, (g, u, t) => this.whirl(g, a, Math.sin(u * Math.PI), t * 1.6)); this.plate(a, '交代できない！', { col: '#4ac8ff', px: 12 }); }
      yield* this.beat(ev, i, 0.6);
    }
    *on_flinch(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.sys('flinch');
      if (a) { this.sweat(a, 4); this.plate(a, 'ひるんだ！', { col: '#c8d0e8', px: 12 }); a.jolt = 0.7; }
      yield* this.beat(ev, i, 0.42);
    }
    *on_tick(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), !!(ev[i - 1] && ev[i - 1].t === 'tick')); this.ring('tick');
      if (a) { const S = STATUS[e.k] || STATUS.burn; this.ail(a, e.k, false); a.jolt = 0.6; a.white = 0.7; this.par(this.fade(a, 0.16)); this.meter(a); this.plate(a, S.jp, { col: S.col, px: 12 }); }
      yield* this.beat(ev, i);
    }
    *fade(a, sec) { const w = a.white; yield* this.ease(sec, u => { a.white = w * (1 - u); }); }
    *on_recoil(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), true); this.sys('hurt');
      if (a) { const p = this.heart(a); this.spike(p.x, p.y, a.L.s * 0.26, '#ff8a5a'); a.react('hurt', 0.5); this.meter(a); this.plate(a, '反動', { col: '#ff8a5a', px: 12 }); }
      yield* this.beat(ev, i, 0.5);
    }
    *on_heal(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.apply(e, v); this.talk(this.lines(e, v), true); this.ring('heal');
      if (a) { this.sparkle(a, 12, ['#ffffff', '#8affa8', '#4fd06a']); this.meter(a); this.plate(a, '回復', { col: '#4fd06a', px: 12 }); }
      yield* this.beat(ev, i, 0.55);
    }
    *on_fail(e, v, ev, i) {
      const a = this.who(e); this.tell1(i); this.talk(this.lines(e, v)); this.ring('fail');
      if (!a) { yield 0.35; return; }
      if (e.why === 'para') { this.zaps(a, 7, 0.7); a.jolt = 1.4; this.plate(a, 'しびれて動けない！', { col: '#ffd22a' }); }
      else if (e.why === 'flinch') { this.sweat(a, 6); a.react('hurt', 0.5); this.plate(a, 'ひるんで動けない！', { col: '#c8d0e8' }); }
      else { this.plate(a, '相手がいない…', { col: '#8890b0', st: 'soft' }); this.sweat(a, 2); }
      yield 0.62;
    }
    /* 未来を見た。的の足元に時計が残って、当たる日まで消えん（情報の枠にも印が出る） */
    *on_foresee(e, v, ev, i) {
      const a = this.who(e), s = this.spot(e.side, e.slot), t = this.trick(e.m, e.i, e);
      this.talk(this.lines(e, v)); this.lead = a;
      this.say2(t, 'cast');
      if (a) { a.play('charge', 0.6); this.look(a.L.cx, a.L.y - a.L.s * 0.5, 1.12); this.dimTo = 0.35; const p = this.mouth(a); this.cue(0.8, (g, u, tt) => { g.globalAlpha = Math.sin(u * Math.PI); for (let k = 0; k < 3; k++) pxRing(g, p.x, p.y, 8 + k * 9 + tt * 14, 8 + k * 9 + tt * 14, 1.6, k & 1 ? '#ffb6dc' : '#b48aff'); g.globalAlpha = 1; }); }
      yield 0.42;
      this.tell1(i); this.apply(e, v); this.say2(t, 'fire'); this.roar(0.5, { gasp: true });
      const L = s.L, y = L.y - L.s * 0.5; this.look(L.cx, y, 1.08);
      this.cue(0.95, (g, u, tt) => { const q = pop(tt / 0.2); g.globalAlpha = 1 - seg(u, 0.75, 1); this.dial(g, L.cx, y, L.s * 0.3 * q, tt * 2.4); g.globalAlpha = 1; });
      this.ripple(L.cx, L.y - 2, L.s * 0.6, '#b48aff', { d: 0.6 });
      yield 0.6;
      this.dimTo = 0; this.home(); this.lead = null;
    }
    /* 所持コスト（陣営の体力）。たおれた子の足もとで、棒が減るところまで見せる。
       0になって負けが決まる時は、真ん中に大きく出す。控えが元気なまま試合が終わるけん、何で終わったか分からんのがいちばん困る */
    *on_own(e, v, ev, i) {
      let end = false;
      if (e.d < 0 && e.own <= 0) for (let k = i + 1; k < ev.length && (ev[k].t === 'own' || ev[k].t === 'out'); k++) if (ev[k].t === 'out' && ev[k].side === e.side && ev[k].why === 'cost') end = true;
      this.tell1(i);
      if (e.d > 0 && ev.slice(i + 1, i + 9).some((x, k, l) => x.t === 'out' && l.slice(0, k).every(y => y.t === 'own' || y.t === 'faint'))) return;      // このあとすぐ脱落の帯が出る。重ねて出しても読めん（数字は上の得点板に出とる）
      this.ring(e.d < 0 ? 'own_down' : 'own_up');
      if (e.d > 0) this.talk(this.lines(e, v), true);
      this.purse(e, end);
      if (!end) { yield 0.12; return; }
      yield 0.62; this.roar(0.9, { gasp: true }); if (!this.calm) SCREEN.trigger({ shake: { power: 5, dur: 0.24 } }, 'impact');
      yield 0.34;
    }
    purse(e, big) {
      const S = SIDE[e.side] || SIDE[0], full = Math.max(1, (e.max || 100) / (StCfg.RULE.ownMaxMul || 2)), from = e.own - e.d, val = (c, t) => lerp(c.from, c.to, out3(seg(t - c.t0, 0.14, 0.56)));
      const old = this.cues.find(c => c.purse === e.side && !c.big && c.t < c.d - 0.25);
      if (old && !big) { old.from = val(old, old.t); old.to = e.own; old.t0 = old.t - 0.1; old.d = old.t + 1.1; return; }      // 1つの技で2体たおれた時は、同じ棒が続けて減る
      if (old) old.d = old.t + 0.1;
      const fell = e.d < 0 && this.fell && this.fell.side === e.side ? this.fell.L : null, L = fell || this.spot(e.side, 0).L, near = L.y > 150;
      const w = big ? 208 : 116, h = big ? 44 : 19, x = big ? W / 2 : clamp(L.cx, w / 2 + 5, W - w / 2 - 5), y = big ? (near ? 104 : 128) : Math.min(H - 11, L.y + (e.d > 0 ? 12 : 5));
      const c = this.cue(big ? 1.25 : 1.15, (g, u, t) => {
        const n = val(c, t), al = 1 - seg(t, c.d - 0.2, c.d), out = big && t > 0.6, sh = out && !this.calm ? 3 * Math.max(0, 1 - (t - 0.6) / 0.3) : 0, k = pop(t / 0.16), z = clamp(n / full, 0, 1), a0 = clamp(c.from / full, 0, 1), b0 = clamp(c.to / full, 0, 1);
        g.globalAlpha = al; g.translate(x + Math.sin(t * 95) * sh, y); g.scale(k, k);
        panel(g, -w / 2, -h / 2, w, h, out ? '#3a0a14' : NAVY, out ? '#ff5a5a' : S.col, big ? 2 : 1.2);
        const bx = big ? -w / 2 + 11 : -w / 2 + 38, bw = big ? w - 22 : 48, bh = big ? 11 : 7, by = big ? 5 : -bh / 2;
        g.fillStyle = '#02040c'; g.fillRect(bx - 1.2, by - 1.2, bw + 2.4, bh + 2.4); g.fillStyle = '#39415e'; g.fillRect(bx, by, bw, bh);
        if (c.to < c.from) { g.fillStyle = '#ffffff'; g.fillRect(bx, by, bw * z, bh); g.fillStyle = S.col; g.fillRect(bx, by, bw * Math.min(z, b0), bh); }
        else { g.fillStyle = '#fff3b0'; g.fillRect(bx, by, bw * z, bh); g.fillStyle = S.col; g.fillRect(bx, by, bw * Math.min(z, a0), bh); }
        g.fillStyle = 'rgba(255,255,255,.34)'; g.fillRect(bx, by, bw * z, bh * 0.38);
        if (out) { g.strokeStyle = '#ff8a7a'; g.lineWidth = 1.4; g.beginPath(); for (let i = 0; i < 9; i++) { const q = i / 8, px = bx + bw * q, py = by + (i & 1 ? bh + 1 : -1); if (i) g.lineTo(px, py); else g.moveTo(px, py); } g.stroke(); }
        if (big) { this.ink.put(g, '所持コスト', -w / 2 + 11 + this.ink.width('所持コスト', 14) / 2, -9, 14, 'white'); this.ink.put(g, String(Math.round(n)), w / 2 - 28, -9, 22, out ? 'red' : 'white', { s: out ? 1 + 0.5 * (1 - seg(t, 0.6, 0.78)) : 1 }); }
        else { this.ink.put(g, 'コスト', -w / 2 + 20, 0.3, 10, 'soft'); this.ink.put(g, String(Math.round(n)), w / 2 - 15, 0.3, 13, c.to < c.from ? 'white' : 'gold'); }
      }, { lay: 'top', free: true, say: true, purse: e.side, big: !!big, ax: x, ay: y, hw: w / 2, hh: h / 2 });
      c.from = from; c.to = e.own; c.t0 = 0;
    }

    /* ============================================================
       7. 技：名乗り → 構え → 発射 → 着弾 → 余韻
       絵は技データ（fx）のまま。ここが決めるのは「いつ・どこへ・どのくらい派手に見せるか」だけ
       ============================================================ */
    /* 撃つ人の攻撃が高いほど大きく、素早いほど弾が速い（戦闘画面と同じ）。dull＝画面全体の演出を抜いた写し（的が2体目からの分） */
    spec(t, a, dull, flat) {
      const sp = { ...t.fx, powerLevel: a.power };
      if (sp.travel) sp.travel = { ...sp.travel, speed: Math.max(20, Math.round(sp.travel.speed * a.shotScale)), arc: flat ? 0 : sp.travel.arc };
      if (flat) sp.arc = 0;
      if (dull) sp.screen = null;
      return sp;
    }
    /* 持ち上げてから当てる絵（蹴りの脚など）は、画面の上に残っとる高さまでしか上げん。
       奥の子のそばで撃つと、上げた分がそのまま画面の外へ出て、脚の先が切れて見える */
    low(sp, A, B) { if (sp.lift > 0) sp.lift = Math.min(sp.lift, Math.max(6, (Math.min(A.y, B.y) - 34) * 0.6)); return sp; }
    /* 技の絵は専用の小さい画面に描いてから広げる（ドットの大きさが技によって変わらんように）。その画面の上の座標 */
    fz(p) { const z = PLACE[this.fmt].fz; return { x: p.x / z, y: p.y / z }; }
    pts(a, D, to, from) { return { from: this.fz(from || this.mouth(a)), to: this.fz(to || this.heart(D)), center: this.fz({ x: W / 2, y: 100 }) }; }
    sub(t, phase, pts, rate) { for (const fx of spawnSubFX(t.fx, phase, pts)) this.fxs.push({ fx, rate: rate || 1 }); }
    say2(t, phase, rate) { quiet(() => playMovePhase(t.key, phase, this.tempo * (rate || 1))); }
    /* 発射から当たるまでの秒。式を写すと技ごとにずれるけん、同じ物を1つ空回しして測る */
    reach(t, sp, from, to) {
      const evs = SCREEN.evs; SCREEN.evs = [];
      let T = 0;
      try { const fx = spawnFX(sp, from, to, t.built, null); this.primed(fx); while (!fx.hit && T < 6 && fx.state !== 'dead') { fx.update(1 / 60); T += 1 / 60; } } finally { SCREEN.evs = evs; }
      return T;
    }
    /* 光線の絵は、頭に自分の溜めを持っとる。溜めは構えの間に見せ終わっとるけん、そこは飛ばして「放つ」から始める。
       飛ばさんと、放った後にもう1回溜めが来て、いちばん気持ちいい所がぬるくなる */
    primed(fx) { if (fx instanceof BeamFX) for (let n = 0; n < 240 && fx.time < fx.sp.charge - 0.001; n++) fx.update(1 / 60); return fx; }
    /* この攻撃で、相手の陣営が最後の1体まで落ちるか（先のイベントに書いてある） */
    lastBlow(ev, i) {
      for (let k = i + 1; k < ev.length; k++) { const t = ev[k].t; if (t === 'out') return ev[k].why !== 'giveup'; if (t === 'act' || t === 'clash' || t === 'turn' || t === 'send' || t === 'tick' || t === 'hit') return false; }
      return false;
    }

    /* 力をためる光。技の色が口元へ集まる */
    gather(a, t, sec, hard) {
      const p = this.mouth(a), s = this.seq, n = hard ? 18 : 9, r = a.L.s * (hard ? 0.8 : 0.55);
      this.cue(sec + 0.06, (g, u, tt) => {
        for (let i = 0; i < n; i++) {
          const q = (tt / sec * 1.6 + hash3(i, s, 4)) % 1, an = hash3(i, s, 1) * TAU + q * 0.9, d = r * (1 - q) * (0.6 + 0.4 * hash3(i, s, 2)), z = (hard ? 3.2 : 2.4) * (0.4 + q * 0.8);
          g.globalAlpha = Math.min(1, q * 2.4) * Math.min(1, u * 5); g.fillStyle = i % 3 ? t.col : '#ffffff'; g.fillRect(p.x + Math.cos(an) * d - z / 2, p.y + Math.sin(an) * d * 0.8 - z / 2, z, z);
        }
        g.globalAlpha = 1;
        const k = (hard ? 7 : 4.5) * u * (0.85 + 0.15 * Math.sin(tt * 50)); if (k > 1) { pxDisc(g, p.x, p.y, k + 1.6, t.col); pxDisc(g, p.x, p.y, k * 0.7, '#ffffff'); }
      });
    }
    /* 構えの間、体のふちが技の色で明るくなっていく */
    *heatUp(a, col, sec, top) { const o = a.glow = { col, a: 0 }; yield* this.ease(sec, u => { o.a = top * u; }); yield 0.12; if (a.glow === o) a.glow = null; }
    /* 奥どうしの撃ち合い（四つ巴）。右におる相手には、右を向いて撃つ */
    turnTo(a, x) { a.flip = !a.near && x > a.L.cx + 6; a.face = a.flip ? 1 : a.dir; }
    ahead(a) { a.flip = false; a.face = a.dir; }
    /* 技の名乗り。アニメで技の名前を叫ぶところ。撃つ子の情報の枠のすぐ隣から、帯で滑りこませる（枠も光るけん、だれの技か迷わん）。
       大技は大きく、いつもの技は小さく。先っぽの色は陣営の色 */
    /* 新しく出す物の場所に、前の手の札が残っとったら引っこめる。重なったら、新しい方も古い方も読めん */
    shoo(x, y, hw, hh) { for (const c of this.cues) if (c.say && c.ax != null && !c.meter && !c.purse && c.t > 0.3 && c.d > c.t + 0.14 && Math.abs(c.ax - x) < c.hw + hw && Math.abs(c.ay - y) < c.hh + hh) c.d = c.t + 0.14; }
    uncall() { for (const c of this.cues) if (c.call && c.d > c.t + 0.13) c.d = c.t + 0.13; }
    callout(a, e, t, d, hard, row) {
      const royal = this.fmt === 'royal', right = a.near || royal, col = TYPES[e.type] || t.col, name = e.name || '', px = hard ? 21 : 14, ic = hard ? 16 : 13, h = hard ? 13 : 9.5, w = Math.min(hard ? 178 : 132, this.ink.width(name, px) + 6), L = w + ic + (hard ? 32 : 26), side = (SIDE[a.side] || SIDE[0]).col;
      const y = (royal ? 148 : a.near ? (this.tight ? 116 : hard ? 140 : 144) : this.tight ? 58 : hard ? 74 : 68) + (row ? (right ? -25 : 25) : 0), dark = mix(col, '#060814', 0.74), cat = e.kind === 'support' ? 'support' : e.range;
      this.shoo(right ? W - L / 2 : L / 2, y, L / 2, h + 1);
      const me = this.cue(d, (g, u, tt) => {
        const q = 1 - out3(tt / 0.13) + in2(seg(tt, me.d - 0.12, me.d)), x = right ? W + 4 - L + q * (L + 24) : -4 - q * (L + 24), k = h * 0.9;
        const band = (m, a0, b0) => { const A = a0 == null ? -400 : a0, B = b0 == null ? 0 : b0; return right ? [[x + B - m, y + h + m], [x + B + k - m, y - h - m], [x + L - A, y - h - m], [x + L - A, y + h + m]] : [[x + L - B + m, y - h - m], [x + L - B - k + m, y + h + m], [x + A, y + h + m], [x + A, y - h - m]]; };
        poly(g, band(hard ? 3.4 : 2.6), col); poly(g, band(1.1), '#ffffff'); poly(g, band(0), side); poly(g, band(0, null, hard ? 7 : 5), dark);
        const x0 = right ? x + k + (hard ? 9 : 7) : x + 9; this.chip(g, x0 + ic / 2, y, ic, cat, 2); this.ink.put(g, name, x0 + ic + 3, y + 0.4, px, 'white', { a: 0, max: w });
      }, { lay: 'top', free: true, say: true, call: true });
    }
    /* 溜めの終わり。まわりの光が、撃つ口へ吸いこまれる */
    suck(a, col) {
      const p = this.mouth(a), s = this.seq, b = a.L.s;
      this.cue(SEC.hush + SEC.freeze, (g, u) => {
        const r = b * 0.95 * (1 - in2(u)); g.globalAlpha = 0.95; g.strokeStyle = '#ffffff'; g.lineWidth = 1.4 + 2.6 * u; g.beginPath(); g.arc(p.x, p.y, Math.max(0.5, r), 0, TAU); g.stroke();
        for (let i = 0; i < 14; i++) { const an = hash3(i, s, 1) * TAU, d0 = b * (0.35 + 1.1 * hash3(i, s, 2)) * (1 - u), l = 10 + 14 * u; g.strokeStyle = i & 1 ? '#ffffff' : col; g.lineWidth = 1.6; g.beginPath(); g.moveTo(p.x + Math.cos(an) * d0, p.y + Math.sin(an) * d0); g.lineTo(p.x + Math.cos(an) * (d0 + l), p.y + Math.sin(an) * (d0 + l)); g.stroke(); }
        const k = b * 0.12 * (1 + 0.8 * u); pxDisc(g, p.x, p.y, k + 1.8, col); pxDisc(g, p.x, p.y, k * 0.74, '#ffffff'); g.globalAlpha = 1;
      }, { free: true });
    }
    /* 大きい一撃の集中線。時間止めの間だけ、当たった所へ目を集める */
    rays(p, d) {
      if (this.calm) return;
      const s = this.seq;
      this.cue(d, (g, u) => { g.globalAlpha = 0.85 * (1 - u * u); for (let i = 0; i < 30; i++) { const an = (i + hash3(i, s, 1)) / 30 * TAU, r = 56 + hash3(i, s, 2) * 44 + u * 46, w = 0.01 + 0.02 * hash3(i, s, 3); poly(g, [[p.x + Math.cos(an) * r, p.y + Math.sin(an) * r], [p.x + Math.cos(an - w) * 460, p.y + Math.sin(an - w) * 460], [p.x + Math.cos(an + w) * 460, p.y + Math.sin(an + w) * 460]], '#ffffff'); } g.globalAlpha = 1; }, { free: true });
    }
    /* 近接（突進の動きを持っとらん技）は、技を出す前に相手の目の前まで踏みこむ。
       技の絵が先で体が後やと、見えん相手に殴られたあとで本人が走ってくる絵になる */
    *dash(a, D, to) {
      a.aim = { x: to.x - a.face * (D.L.s * 0.36 + a.L.s * 0.17), y: D.L.y + (a.near ? 5 : -3), s: D.L.s }; a.ghost = 1;
      const x0 = a.L.cx, y0 = a.L.y, s = this.seq;
      this.cue(0.26, (g, u) => { g.globalAlpha = 0.7 * (1 - u); g.fillStyle = '#ffffff'; for (let k = 0; k < 7; k++) { const q = hash3(k, s, 1), h = a.L.s * (0.1 + 0.7 * hash3(k, s, 2)), X = lerp(x0, a.aim ? a.aim.x : to.x, q * 0.8), Y = lerp(y0, D.L.y, q * 0.8) - h, l = a.L.s * (0.3 + 0.3 * hash3(k, s, 3)); g.fillRect(a.face > 0 ? X - l : X, Y, l, 1.6); } g.globalAlpha = 1; }, { lay: 'back' });
      yield* this.ease(SEC.dash, u => { a.run = 0.88 * (1 - (1 - u) * (1 - u)); a.lunge = Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.8); });
      a.ghost = 0; a.lunge = 0;
    }
    /* 当てたら、跳んでもどる */
    *bounce(a, S) {
      const t0 = this.now; yield () => S.landed || S.left <= 0 || this.now - t0 > 2.5;
      yield 0.13;
      const r0 = a.run; a.ghost = 0.6;
      yield* this.ease(0.25, u => { a.run = r0 * (1 - out3(u)); a.hop = Math.sin(u * Math.PI) * 12 * a.mv; });
      a.run = 0; a.hop = 0; a.ghost = 0; a.aim = null;
    }

    *on_act(e, v, ev, i) {
      const a = this.who(e), t = this.trick(e.m, e.i, e), cat = e.kind === 'support' ? 'support' : e.range;
      this.talk(this.lines(e, v), false, false, cat);
      { const m = v.mons[e.m]; if (m && this.actors[e.m]) { this.actors[e.m].moves = m.moves || []; if (m.cd) this.actors[e.m].cd[e.i] = m.cd[e.i]; } }   // 使った技の印は、この場で暗くなる
      if (!a) { this.tell1(i); yield 0.3; return; }
      const to = (e.to || []).map(id => this.actors[id]).filter(x => x && x.L && x.on), D0 = to[0] || a, foe = D0 !== a && !(D0.side === a.side && cat === 'support');
      const res = {}; for (const r of e.res || []) res[r.m] = r;
      const fin = this.lastBlow(ev, i), hard = cat !== 'support' && (t.power >= 52 || t.wide || fin), step = cat === 'melee' && !t.rush && foe;
      const S = { e, a, t, hard, fin, i, left: 1, rate: 1, lim: t.wide ? SEC.wide : cat === 'support' ? SEC.aid : step ? SEC.close : t.beam ? SEC.beam : cat === 'ranged' && !t.rush ? SEC.shot : SEC.reach, first: true, from: null, landed: false }, old = this.fxs.slice();
      const call = this.tight ? SEC.callTight : SEC.call, cast = +t.def.cast || 0, prep = SEC.prep + Math.min(SEC.prepMax, cast * 0.4) * (hard ? 1 : 0.7) + (hard ? (this.tight ? SEC.bigTight : SEC.big) : 0);

      /* だれが・なにを・だれに。撃つ子の枠が光って技の名前が出て、狙われた子の足もとに輪が閉じる */
      this.lead = a; a.top = true; if (foe) this.turnTo(a, D0.L.cx);
      this.only([a].concat(to));
      if (this.tight && foe) for (const D of to) if (D !== a) D.mark = { t: 0, col: (SIDE[a.side] || SIDE[0]).col };
      this.callout(a, e, t, call + prep + (hard ? 0.5 : 0.36), hard);
      yield call;

      /* かばう子は、撃たれる前に味方の前へ出とく */
      if (e.cover && D0.side !== a.side) { const mate = this.actors.find(x => x.on && x.side === D0.side && x !== D0); if (mate) { D0.goal = { x: (mate.L.cx - D0.L.cx) * 0.86 + D0.dir * 8, y: (mate.L.y - D0.L.y) * 0.86 + (D0.near ? 3 : 5) }; this.par(this.stepUp(D0, a)); } }
      const goal = (D) => { const p = this.heart(D); if (e.cover && D.goal) { p.x = this.heart0(D).x + D.goal.x; p.y = this.heart0(D).y + D.goal.y; } return p; };

      const P0 = goal(D0), at = this.mouth(a); if (step) S.from = { x: P0.x - a.face * (D0.L.s * 0.44 + 5), y: P0.y + 2 };
      const hitT = this.reach(t, this.spec(t, a), this.fz(S.from || at), this.fz(P0)), rate = S.rate = clamp(hitT / S.lim, 1, 3.4), T = Math.min(hitT / rate, S.lim), hush = hard && foe ? SEC.hush : 0;

      /* 構え。溜めの動きは「当たる瞬間」が合うように縮める（尻から落ちてくる技は、落ちた所と爆発がずれたら台無し） */
      if (t.rush && foe) a.aim = { x: P0.x - a.face * D0.L.s * 0.1, y: D0.L.y, s: D0.L.s };
      this.say2(t, 'cast'); this.sub(t, 'cast', this.pts(a, D0, P0), rate);
      a.charging = true;
      if (!a.schedule(t.def, 'cast', Math.max(0.8, (cast + hitT) / (prep + hush + T)))) a.play('charge', Math.max(0.42, prep + hush));
      this.gather(a, t, prep, hard); this.par(this.heatUp(a, t.col, prep, hard ? 0.95 : 0.55));
      if (hard) this.ripple(a.L.cx, a.L.y - 2, a.L.s * 0.75, t.col, { d: prep });
      this.dimTo = hard ? 0.52 : 0.2;
      if (hard) { this.look(lerp(W / 2, a.L.cx, 0.55), lerp(H / 2, a.L.y - a.L.s * 0.5, 0.6), 1.18, 6); this.roar(0.55); }
      yield prep;

      /* 大技だけ：息をのむ間 → 全部止まる → 放つ。溜めと解放の落差が、技の重さに見える */
      if (hush) { this.suck(a, t.col); this.dimTo = 0.66; this.look(lerp(W / 2, a.L.cx, 0.62), lerp(H / 2, a.L.y - a.L.s * 0.5, 0.66), 1.24, 9); yield hush; this.stop = Math.max(this.stop, SEC.freeze); yield; }
      a.charging = false;

      /* 発射 */
      if (step) { this.par(this.bounce(a, S)); yield* this.dash(a, D0, P0); }
      this.say2(t, 'fire', rate); this.sub(t, 'fire', this.pts(a, D0, P0, S.from), rate);
      if (step && !t.fire) this.par(this.later(Math.max(0, T - 0.17), () => a.play('attack', 0.52))); else a.schedule(t.def, 'fire', rate);      // 突き出す所と、当たる所を合わせる
      if (hush) {
        this.look(lerp(W / 2, P0.x, 0.62), lerp(H / 2, P0.y, 0.62), 1.15, 12);
        if (!step && !t.rush && !t.wide) { this.spike(at.x, at.y, a.L.s * 0.4, t.col, { d: 0.16 }); this.glow(at.x, a.L.y - 2, a.L.s * 1.4, t.col, 0.4, 0.8); this.par(this.shove(a, 7)); }
        if (!this.calm) SCREEN.trigger({ shake: { power: 3, dur: 0.14 } }, 'impact');
      }
      const list = t.wide || !to.length ? [D0] : to;
      S.left = list.length;
      list.forEach((D, n) => this.par(this.shot(S, D, goal(D), res, n, t.wide ? to : [D])));
      const t0 = this.now;
      yield () => S.left <= 0 || this.now - t0 > 3;

      const n = ev[i + 1], note = (e.res || []).some(r => r.read || r.lost || r.combo || r.endure);
      yield cat === 'support' ? 0.16 : n && (LIGHT[n.t] || n.t === 'faint') ? SEC.afterShort : (this.tight ? SEC.afterTight : SEC.after) + (note ? (this.tight ? SEC.savorTight : SEC.savor) : 0);
      for (const x of this.fxs) if (!old.includes(x)) x.rate *= 1.7;                              // 残り火は早めに片づける。次の子の見せ場にかぶる
      for (const D of to) D.mark = null;
      this.dimTo = 0; this.home(); a.top = false; this.lead = null; this.only(null); this.ahead(a);
    }

    /* 画面いっぱいの技の絵を、どれだけ持ち上げるか（場の px）。元の絵の地面は、紙の高さの何割目かで決まっとる */
    under0(t, D) { return Math.round((t.fx.generator === 'bombing_move' ? 0.78 : 0.72) * DEEP - (D.near ? D.L.y - 26 : D.L.y + 7)); }
    /* 1体へ向けた1発。all＝この1発を受ける子たち（画面いっぱいの技は全員） */
    *shot(S, D, to, res, n, all) {
      const { a, t, rate } = S;
      try {
        if (n) yield n * 0.09;
        /* 画面いっぱいの技は、的の足もとを地面にする（元の絵は手前の足もとに合わせてあって、奥を撃っても手前だけが割れる） */
        const deep = t.wide ? this.under0(t, D) : null;
        const A = this.fz(S.from || this.mouth(a)), B = this.fz({ x: to.x, y: to.y + (deep || 0) }), sp = this.low(this.spec(t, a, n > 0), A, B), bolt = t.range === 'ranged' && !t.rush && !t.beam && t.kind !== 'support', T = Math.min(this.reach(t, sp, A, B) / rate, S.lim) * (bolt ? SEC.touch : 1);
        let done = false;
        const fx = this.primed(spawnFX(sp, A, B, t.built, () => { done = true; })), t0 = this.now, x = { fx, rate, t: 0, T, p: bolt ? 1.2 : 1, deep };
        this.fxs.push(x); if (!t.wide) this.shine(fx, t, D);
        /* 避ける子は、当たる少し前に跳ぶ。画面いっぱいの技は、当たる瞬間に1人だけ跳ぶ */
        const only = all.length === 1 ? res[D.id] : null;
        if (only && only.t === 'dodge') {
          yield Math.max(0, T - 0.17);
          whiff(fx); this.dodge(D); this.told(S); this.apply(only); D.mark = null; this.uncall();
          yield 0.34;
          return;
        }
        yield () => done || this.now - t0 >= T;
        if (!done) fx.doHit();                        // 絵が長い技は、絵の途中でも時間で当てる
        x.rate = Math.min(x.rate, 1.25);              // 早回しは届くまで。当たった後の絵まで早送りしたら、当たりが軽く見える
        this.touch(S, D, to, n);
        for (let k = 0; k < all.length; k++) {
          const r = res[all[k].id];
          if (k) yield 0.07;
          if (r && r.t === 'dodge') { this.dodge(all[k]); this.apply(r); } else if (r) yield* this.blow(S, all[k], r);
        }
      } finally { S.left--; }
    }
    told(S) { if (S.first) { S.first = false; this.tell1(S.i); } }
    /* 当たった瞬間の、技のほうの出来事 */
    touch(S, D, to, n) {
      const { a, t, rate } = S;
      this.told(S); S.landed = true; D.mark = null; this.uncall();
      if (!n) { this.say2(t, 'impact', rate); a.schedule(t.def, 'impact', rate); }
      this.sub(t, 'impact', this.pts(a, D, to, S.from), rate);
      this.glow(to.x, D.L.y - 2, D.L.s * 1.5, t.col, 0.5, S.hard ? 0.75 : 0.5);
    }

    /* 技の色が場に照り返す。飛んどる間は足元を追いかけ、当たった所で広がる */
    lamp(col) {
      const M = this.lamps || (this.lamps = new Map()); let c = M.get(col);
      if (!c) { c = mkCv(64, 64); const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, rgba(col, 0.9)); r.addColorStop(0.45, rgba(col, 0.35)); r.addColorStop(1, rgba(col, 0)); g.fillStyle = r; g.fillRect(0, 0, 64, 64); if (M.size > 40) M.clear(); M.set(col, c); }
      return c;
    }
    light(g, x, y, r, col, al) { if (al <= 0.02) return; const c = this.lamp(col); g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = al; g.imageSmoothingEnabled = true; g.drawImage(c, x - r, y - r * 0.4, r * 2, r * 0.8); g.restore(); }
    glow(x, y, r, col, d, al) { this.cue(d, (g, u) => this.light(g, x, y, r * (0.7 + 0.5 * out3(u)), col, al * (1 - u)), { lay: 'floor' }); }
    shine(fx, t, D) {
      const z = PLACE[this.fmt].fz;
      this.cue(2.4, g => {
        if (fx.state === 'dead' || fx.hit) return;
        const p = isBeam(fx) && fx.endPoint ? fx.endPoint() : fx.pos ? fx.pos() : null; if (!p) return;
        const q = sat((p.x * z - W / 2) / 90 * 0.5 + 0.5), fy = lerp(196, 112, q);
        this.light(g, p.x * z, fy, 54, t.col, 0.4);
      }, { lay: 'floor' });
    }

    /* 1体に入った一撃。連続技は1発ずつ刻んで、棒もそのたびに減る */
    *blow(S, D, r) {
      if (r.hits && r.hits.length > 1) {
        const h0 = D.hp, all = r.hits.reduce((m, x) => m + x, 0) || 1, N = r.hits.length, cnt = { n: 0 }; let sum = 0;
        this.plate(D, () => cnt.n + '回', { col: '#ffd23a', px: 14, d: N * 0.11 + 0.1 });
        for (let k = 0; k < N; k++) {
          sum += r.hits[k]; cnt.n = k + 1;
          if (k < N - 1) { D.hp = Math.max(r.hp, h0 - (h0 - r.hp) * sum / all); D.wait = 0.4; D.pang = 0.8; } else this.apply(r);
          const p = this.heart(D), dx = (hash3(k, D.id, 3) - 0.5) * D.L.s * 0.6, dy = (hash3(k, D.id, 4) - 0.5) * D.L.s * 0.4;
          this.spike(p.x + dx, p.y + dy, D.L.s * 0.24, S.t.col); this.meter(D);
          D.react('hurt', 0.4); D.white = 0.8; D.jolt = 0.6; this.par(this.fade(D, 0.09)); this.sys('hurt'); this.stop = 0.035;
          yield 0.1;
        }
      }
      this.pain(S, D, r);
    }
    pain(S, D, r) {
      this.apply(r);
      const k = clamp((r.real || 0) / Math.max(1, D.max), 0, 1), ko = r.hp <= 0, p = this.heart(D), big = k >= 0.42 || ko, multi = r.hits && r.hits.length > 1;
      /* 時間止め。大きいほど長い。ここが「当たった」の手ごたえそのもの */
      this.stop = Math.max(this.stop, 0.055 + 0.085 * Math.min(1, k / 0.5)); D.jolt = 0.6 + k * 1.6;
      D.react(big ? 'knockback' : 'hurt', big ? 0 : 0.62); D.white = 1; this.par(this.fade(D, 0.13));
      if (!D.near && S.a.on && S.a !== D && S.a.L.cx > D.L.cx + 6 && !S.a.near) D.face = 1;      // 右から撃たれたら、左へのけぞる
      if (big) { this.rays(p, 0.24); this.dim = Math.max(this.dim, 0.62); if (!this.calm) this.snap = 0.05; }      // 一瞬まわりを落として、当たった所だけを見せる
      this.sys('hurt'); this.meter(D);
      this.spike(p.x, p.y, D.L.s * (0.3 + 0.36 * Math.min(1, k * 1.8)), S.t.col, { d: 0.16 + 0.1 * k });
      this.burst(p.x, p.y, { n: 8 + Math.round(k * 26), cols: [S.t.col, '#ffffff', mix(S.t.col, '#ffffff', 0.5)], sp: 120 + 240 * k, size: 3 + 4 * k, grav: 160, d: 0.5 });
      if (k >= 0.2 && !this.calm) SCREEN.trigger({ shake: { power: clamp(2 + k * 10, 2, 8), dur: 0.18 + k * 0.24 } }, 'impact');
      if (k >= 0.2 && !this.less()) this.cam.z += 0.03 + 0.06 * Math.min(1, k);
      if (S.fin && !this.less()) this.par(this.linger());

      if (r.cover) { this.shield(D, '#4a9cff', 0.6); this.plate(D, 'かばった！', { col: '#8ac4ff', px: 13 }); }
      if (multi) this.plate(D, r.hits.length + '回　当たった！', { col: '#ffd23a', px: 13 });
      else if (!r.read && !r.lost && !r.combo && r.feel === 'big') this.plate(D, '会心！', { col: '#ff8a3a', px: 16, st: 'gold' });
      else if (!r.read && !r.lost && !r.combo && r.feel === 'small') this.plate(D, '浅い…', { col: '#7a86a8', px: 12, st: 'dim' });
      /* 三すくみの勝ち負け。読み勝った子を祝って、読まれた子は冷や汗 */
      const mine = S.e.range || S.t.range;
      /* 「読まれた…」は、自分の上に「読み勝ち！」が出とる子には重ねん。まとめて撃つと片方に勝って片方に負けることがあるけど、負けは相手の側の帯で分かる */
      const lost = x => { if (!this.cues.some(c => c.verdict === x.id)) this.plate(x, '読まれた…', { col: '#6f7fb0', px: 12, st: 'dim', d: 0.9 }); };
      if (r.read) { this.verdict(S.a, mine, BEATS[mine]); if (!ko) this.par(this.later(0.3, () => { this.sweat(D, 3); lost(D); })); }
      if (r.lost) { this.shield(D, GOLD, 0.5); this.verdict(D, Object.keys(BEATS).find(x => BEATS[x] === mine), mine); this.sweat(S.a, 4); this.par(this.later(0.3, () => lost(S.a))); }
      if (r.combo) { this.plate(D, '連携！', { col: '#ff7ad0', px: 16, d: 1.05 }); this.ring('combo', { n: 2 }); this.ripple(D.L.cx, D.L.y - 2, D.L.s * 0.9, '#ff9ae0', { d: 0.5 }); }
      if (r.endure) { this.shield(D, '#ffd23a', 0.7); this.plate(D, 'ふんばった！', { col: '#ffd23a', px: 16, st: 'gold', d: 1.15 }); this.ring('endure'); }
      const L = this.lines(r, this.job ? this.job.v : this.view).filter(s => !(r.hits && /回　当たった/.test(s)) && !(r.delayed && /^予知して/.test(s))); if (L.length) this.talk([L.join('　')], true);

      if (r.endure) this.roar(0.95, { cheer: 0.8, flash: 5 });
      else if (ko) this.roar(0.8, { gasp: true });
      else if (S.hard || k > 0.34 || r.combo) this.roar(0.78, { cheer: 0.3 + k * 0.6, flash: S.hard ? 4 : 0 });
      else this.roar(0.42 + k * 0.6);
    }
    /* とどめの一撃は、当たった所で時間がのびる */
    *linger() { this.slow = 0.28; this.look(this.cam.tx, this.cam.ty, 1.26, 12); this.duck(1.1, 0.25); yield 0.1; this.slow = 1; }
    dodge(D) {
      D.react('dodge', 0.62); D.veil = '#8adcff'; this.sys('dodge'); this.plate(D, 'ひらり！', { col: '#4ac8ff', px: 15 }); this.par(this.leap(D));
      const p = this.heart(D), d = -D.dir, s = this.seq;
      this.cue(0.34, (g, u) => { g.globalAlpha = 1 - u; g.fillStyle = '#d8f4ff'; for (let k = 0; k < 6; k++) { const y = p.y + (hash3(k, s, 1) - 0.5) * D.L.s * 0.8, w = D.L.s * (0.3 + 0.5 * hash3(k, s, 2)) * (1 - u * 0.5), x = p.x + d * out3(u) * D.L.s * 0.55; g.fillRect(d > 0 ? x - w : x, y, w, 1.6); } g.globalAlpha = 1; });
      this.roar(0.6, { cheer: 0.35 });
    }
    /* 横っ跳びに、高さと横幅を足す。技が「さっきまで居った所」を通りすぎるのが見えんと、当たったように見える */
    *leap(D) {
      const x = -D.dir * (this.tight ? 6 : 24), y = D.L.s * 0.24;
      yield* this.ease(0.15, u => { D.shift = { x: x * out3(u), y: 0 }; D.hop = y * out3(u); });
      yield 0.12;
      yield* this.ease(0.26, u => { const q = 1 - u * u; D.shift = { x: x * q, y: 0 }; D.hop = y * q; });
      D.shift = null; D.hop = 0;
    }
    /* かばう：味方と技のあいだへ体を入れる。技が当たるまで居って、もどる */
    *stepUp(D, a) {
      const to = D.goal;
      D.ghost = 0.9; D.top = true;
      yield* this.ease(0.2, u => { const q = out3(u); D.shift = { x: to.x * q, y: to.y * q }; });
      D.ghost = 0;
      const t0 = this.now; yield () => this.now - t0 > 2.6 || this.lead !== a;
      yield* this.ease(0.24, u => { const q = 1 - u; D.shift = { x: to.x * q, y: to.y * q }; });
      D.shift = null; D.goal = null; D.top = false;
    }

    /* 予知しとった一撃。撃った子はもう居らんかもしれんけん、空から来る */
    *on_hit(e, v, ev, i) {
      const D = this.who(e), a = this.actors[e.by] || D, t = this.trick(e.by, e.i, { range: 'ranged' });
      if (!D) { this.tell1(i); this.apply(e, v); yield 0.2; return; }
      this.talk([this.lines(e, v)[0] || '']);
      const now = this.turnNo || 0, L = D.L, y = L.y - L.s * 0.5; this.dimTo = 0.5; this.look(lerp(W / 2, L.cx, 0.5), lerp(H / 2, y, 0.5), 1.1);
      this.say2(t, 'cast');
      this.cue(0.62, (g, u, tt) => { g.globalAlpha = 1 - seg(u, 0.7, 1); this.dial(g, L.cx, y, L.s * 0.34 * pop(tt / 0.2), 2 + tt * 9); g.globalAlpha = 1; }, { lay: 'back' });
      yield 0.42;
      this.omens = this.omens.filter(o => !(o.side === D.side && o.slot === D.slot && o.at <= now));
      const to = this.heart(D), sp = this.spec(t, a, false, true), A = this.fz({ x: to.x + (D.near ? 60 : -60), y: -24 }), B = this.fz(to), T0 = this.reach(t, sp, A, B), rate = clamp(T0 / 0.7, 1, 2.4), T = Math.min(T0 / rate, 0.8);
      const S = { e: { ...e, range: 'ranged' }, a, t, hard: true, fin: this.lastBlow(ev, i), i, left: 1, rate, lim: 1, first: true, from: null, landed: false };
      let done = false; const fx = spawnFX(sp, A, B, t.built, () => { done = true; }), t0 = this.now;
      this.say2(t, 'fire', rate); this.fxs.push({ fx, rate, t: 0, T, p: 1.6 }); this.shine(fx, t, D);
      yield () => done || this.now - t0 >= T;
      if (!done) fx.doHit();
      this.told(S); this.say2(t, 'impact', rate); this.sub(t, 'impact', { from: A, to: B, center: this.fz({ x: W / 2, y: 100 }) }, rate); this.glow(to.x, L.y - 2, L.s * 1.5, t.col, 0.5, 0.75);
      yield* this.blow(S, D, e);
      yield 0.45;
      this.dimTo = 0; this.home();
    }

    /* ============================================================
       8. 相殺：1本の線の上で、技と技がぶつかる
       ============================================================ */
    *on_clash(e, v, ev, i) {
      const A = this.actors[e.a.m], B = this.actors[e.b.m], ta = this.trick(e.a.m, e.a.i, { ...e.a, range: 'ranged' }), tb = this.trick(e.b.m, e.b.i, { ...e.b, range: 'ranged' });
      const act = x => this.lines({ t: 'act', m: x.m, name: x.name, res: [] }, v);
      this.talk(act(e.a).concat(act(e.b)));
      for (const x of [e.a, e.b]) { const m = v.mons[x.m], q = this.actors[x.m]; if (m && q) { q.moves = m.moves || []; if (m.cd) q.cd[x.i] = m.cd[x.i]; } }
      if (!A || !B || !A.on || !B.on) { this.tell1(i); yield 0.4; return; }

      this.dimTo = 0.5; A.top = B.top = true; this.lead = A; this.only([A, B]); this.turnTo(A, B.L.cx); this.turnTo(B, A.L.cx);
      const same = A.near === B.near || this.fmt === 'royal';
      [[A, e.a, ta], [B, e.b, tb]].forEach(([q, x, t], n) => this.callout(q, { name: x.name, type: x.type || t.def.type, range: 'ranged' }, t, 0.95, false, same ? n : 0));
      const mid0 = { x: (A.L.cx + B.L.cx) / 2, y: (this.mouth(A).y + this.mouth(B).y) / 2 }; this.look(lerp(W / 2, mid0.x, 0.5), lerp(H / 2, mid0.y, 0.6), 1.1, 5);
      yield 0.2;
      this.say2(ta, 'cast'); this.say2(tb, 'cast');
      for (const [a, t] of [[A, ta], [B, tb]]) { a.charging = true; a.play('charge', 0.46); this.gather(a, t, 0.36, true); this.par(this.heatUp(a, t.col, 0.36, 0.9)); }
      yield 0.36;

      /* 両方の口元を結ぶ、まっすぐな1本の線。山なりの技もここだけは平らに飛ばす（そろわんと、ぶつかって見えん） */
      const PA = this.mouth(A), PB = this.mouth(B), at = x => ({ x: lerp(PA.x, PB.x, x), y: lerp(PA.y, PB.y, x) });
      const make = (a, t, p, q) => { a.charging = false; const f = a === A ? B : A; if (t.rush) a.aim = { x: f.L.cx, y: f.L.y, s: f.L.s }; else a.schedule(t.def, 'fire', 1); const fx = spawnFX(this.spec(t, a, true, true), this.fz(p), this.fz(q), t.built, null), o = { fx, rate: 1, x: 0, a, t }; pin(fx); o.front = () => { setFront(fx, o.x); if (t.rush && a.aim) a.run = o.x < 0.55 ? o.x * 0.56 : lerp(0.31, 1, (o.x - 0.55) / 0.45); }; this.fxs.push(o); return o; };
      const fa = make(A, ta, PA, PB), fb = make(B, tb, PB, PA);
      this.say2(ta, 'fire'); this.say2(tb, 'fire');
      yield* this.ease(0.3, u => { fa.x = fb.x = 0.49 * Math.pow(u, 1.7); });

      /* ぶつかった */
      this.tell1(i); this.sys('clash'); this.roar(1, { cheer: 0.8, flash: 10, wave: true }); this.duck(0.8, 0.4);
      let m = at(0.5); this.stop = 0.1; if (!this.calm) this.snap = 0.05;
      this.boom(m, 0.9, [ta.col, tb.col]);
      const beams = e.kind === 'beam', hold = beams ? 0.72 : 0.36, win = e.win >= 0 ? (e.win === e.a.m ? 1 : -1) : 0;
      const part = sat(e.a.score / Math.max(1, e.a.score + e.b.score)); this.gauge(A, B, part, hold + 0.1, m);
      this.par(this.grind(at, () => fa.x, hold, [ta.col, tb.col]));
      yield* this.ease(hold, u => { const q = 0.49 + Math.sin(u * (beams ? 19 : 26)) * (beams ? 0.035 : 0.018) * (1 - u * 0.4) + win * (beams ? 0.14 : 0.05) * u * u; fa.x = q; fb.x = 0.98 - q; });

      const end = o => { o.fx.state = 'dead'; };
      if (e.out === 'cancel' || !win) {
        m = at(0.5); end(fa); end(fb); this.stop = 0.05;
        this.boom(m, 1.5, [ta.col, tb.col, '#ffffff']); this.banner('相殺！', clamp(m.x, 80, W - 80), this.under(m), 32, 'gold', 1);
        this.talk(this.lines(e, v)); for (const q of [A, B]) { q.aim = null; q.run = 0; q.jolt = 0.6; this.par(this.shove(q, 13)); }
        yield 0.72;
      } else {
        /* 勝った方がそのまま押し通る。負けた方の技は、押されて消える */
        const w = win > 0 ? fa : fb, l = win > 0 ? fb : fa, D = l.a, r = (e.res || [])[0], x0 = w.x, y0 = l.x;
        if (!isBeam(l.fx)) { end(l); this.burst(at(fa.x).x, at(fa.x).y, { n: 16, cols: [l.t.col, '#ffffff'], sp: 220, size: 5, d: 0.4 }); }
        this.sys(e.out === 'pierce' ? 'pierce' : 'clash'); this.talk(this.lines(e, v));
        { const q = at(0.5), wx = w.a.L.cx; this.banner(e.out === 'pierce' ? '貫通！' : '押し勝った！', clamp(lerp(q.x, wx, this.tight ? 0.3 : 0.75), 92, W - 92), this.under(q), 27, 'gold', 0.9); }      // 一言は、勝った子の側へ寄せる
        l.a.aim = null; l.a.run = 0;
        yield* this.ease(e.out === 'pierce' ? 0.15 : 0.22, u => { w.x = lerp(x0, 1, u * u); l.x = Math.max(0, lerp(y0, 0, u * u)); });
        end(l); this.free(w.fx); w.front = null;
        const S = { e: { range: 'ranged' }, a: w.a, t: w.t, hard: true, fin: this.lastBlow(ev, i), i, left: 1, rate: 1, first: false };
        this.touch(S, D, this.heart(D), 0);
        if (r) yield* this.blow(S, D, r);
        yield* this.ease(0.2, u => { if (w.a.aim) w.a.run = 1 - out3(u); });
        w.a.aim = null; w.a.run = 0;
        yield { faint: 0.16 }[(ev[i + 1] || {}).t] || 0.36;
      }
      A.top = B.top = false; this.lead = null; this.only(null); this.dimTo = 0; this.home(); this.ahead(A); this.ahead(B);
    }
    /* ぶつかった所のすぐ下。押し合いの間は力くらべの棒、決まったら同じ所に大きな一言（目を動かさんで済む） */
    under(m) { return clamp(m.y + 34, 112, this.tight ? 128 : 142); }
    /* 衝撃で半歩さがる（当たってはおらん） */
    *shove(a, px) { const f = a.face; yield* this.ease(0.09, u => { a.shift = { x: -f * px * out3(u), y: 0 }; }); yield* this.ease(0.3, u => { a.shift = { x: -f * px * (1 - u) * (1 - u), y: 0 }; }); a.shift = null; }
    /* 止めとった技を放す。ここから先は、いつもの「当たった」の絵に入る */
    free(fx) {
      fx.blocked = false; fx.limit = 1;
      if (fx instanceof BeamFX) fx.time = Math.max(fx.time, fx.sp.charge + fx.sp.fire);
      else if (fx instanceof RebuiltMoveFX) fx.time = Math.max(fx.time, fx.hitRatio * fx.duration);
      else fx.p = 1;
      if (!fx.hit) fx.doHit();
    }
    boom(p, k, cols) {
      this.spike(p.x, p.y, 34 * k, cols[0], { d: 0.24, n: 13 }); this.burst(p.x, p.y, { n: Math.round(22 * k), cols: cols.concat('#ffffff'), sp: 260 * k, size: 5, d: 0.5 });
      this.cue(0.3, (g, u) => { g.globalAlpha = 1 - u; g.strokeStyle = '#ffffff'; g.lineWidth = 4 * (1 - u) + 0.5; g.beginPath(); g.arc(p.x, p.y, 12 + 62 * k * out3(u), 0, TAU); g.stroke(); g.globalAlpha = 1; });
      if (!this.calm) SCREEN.trigger({ shake: { power: 4 + 3 * k, dur: 0.26 }, flash: { color: '#ffffff', strength: 0.3 + 0.12 * k, dur: 0.12 } }, 'impact');
    }
    /* 押し合いの間、ぶつかっとる所から火花を出し続ける */
    *grind(at, x, sec, cols) { const t0 = this.now; while (this.now - t0 < sec) { const p = at(x()); this.burst(p.x, p.y, { n: 6, cols: cols.concat('#ffffff'), sp: 230, size: 4.5, d: 0.26 }); this.spike(p.x, p.y, 15 + 6 * Math.sin(this.now * 40), cols[0], { d: 0.09, n: 9 }); if (!this.calm) SCREEN.trigger({ shake: { power: 2.2, dur: 0.08 } }, 'impact'); yield 0.055; } }
    /* 力くらべの棒。どっちが押しとるかを、ぶつかっとる間だけ出す。強さの数は書かん（相手の力は、数では見えん決まり） */
    gauge(A, B, part, d, m) {
      const left = A.L.cx <= B.L.cx, L = left ? A : B, R = left ? B : A, q = clamp(left ? part : 1 - part, 0.12, 0.88), w = 176, h = 12, x = clamp(m.x, w / 2 + 12, W - w / 2 - 12), y = this.under(m), c = SIDE[L.side] || SIDE[0], e = L.side === R.side ? { col: '#c8d0e8', dark: '#5a6484' } : SIDE[R.side] || SIDE[1];
      this.cue(d, (g, u, t) => {
        const al = Math.min(1, t / 0.05) * (1 - seg(t, d - 0.08, d)), wob = this.calm ? 0 : Math.sin(t * 74) * 0.012, k = lerp(0.5, q, in2(seg(t, 0.04, d * 0.8))) + wob, X = -w / 2 + w * k;
        g.globalAlpha = al; g.translate(x, y + (this.calm ? 0 : Math.sin(t * 90) * 0.8)); g.scale(0.8 + 0.2 * pop(t / 0.12), 0.8 + 0.2 * pop(t / 0.12));
        panel(g, -w / 2 - 4, -h / 2 - 4, w + 8, h + 8, NAVY, '#ffffff', 1.5);
        g.fillStyle = c.dark; g.fillRect(-w / 2, -h / 2, w * k, h); g.fillStyle = c.col; g.fillRect(-w / 2, -h / 2, w * k, h * 0.62); g.fillStyle = e.dark; g.fillRect(X, -h / 2, w * (1 - k), h); g.fillStyle = e.col; g.fillRect(X, -h / 2, w * (1 - k), h * 0.62);
        const z = 11 + 3 * Math.sin(t * 60); poly(g, [[X, -z * 1.3], [X + z * 0.32, -z * 0.32], [X + z, 0], [X + z * 0.32, z * 0.32], [X, z * 1.3], [X - z * 0.32, z * 0.32], [X - z, 0], [X - z * 0.32, -z * 0.32]], '#ffffff'); g.globalAlpha = 1;
      }, { lay: 'over', free: true, ax: x, ay: y, hw: w / 2 + 6, hh: h / 2 + 6 });
    }
    /* 場の真ん中へ出す大きな一言 */
    banner(text, x, y, px, st, d) { this.cue(d, (g, u, t) => { this.ink.put(g, text, x, y - out3(u) * 4, px, st, { s: 0.4 + 0.6 * pop(t / 0.18) + 0.5 * (1 - seg(t, 0, 0.1)), al: 1 - seg(u, 0.78, 1), sk: -0.14, r: -0.04 }); }, { lay: 'over', free: true, say: true, ax: x, ay: y, hw: this.ink.width(text, px) / 2 + 6, hh: px * 0.6 }); }

    /* ============================================================
       9. 大きな幕：VS・号令・クォーター・KO・決着
       ============================================================ */
    curtain(d, draw) { const c = { t: 0, d, draw }; this.overs.push(c); return c; }
    /* 幕の下絵。広い面は等倍で塗ってから1回だけ広げる。じかに塗ると、VS と号令の間だけ画面が重くなる */
    sheet() {
      const q = this.slate || (this.slate = mkCv(W + 24, H + PAD * 2).getContext('2d'));
      q.setTransform(1, 0, 0, 1, 12, PAD); q.globalAlpha = 1; q.clearRect(-12, -PAD, W + 24, H + PAD * 2);
      return q;
    }
    spread(g) { g.imageSmoothingEnabled = false; g.drawImage(this.slate.canvas, -12, -PAD); }

    /* 顔見せ用の大きい絵。場に立っとる絵やのうて「肖像」やけん、手前の子でも正面を向く（掟4は場の絵の話）。
       出す大きさで影ごと1枚に焼いとく（写真を毎こま滑らかに広げ直すのが、幕の重さのほとんどやった） */
    bust(a, h, o) {
      const im = a && a.im; if (!im) return null;
      const key = [a.id, h, o.maxW, o.back, o.bx, this.k].join(); let b = this.busts.get(key);
      if (b) return b;
      const p = dress(im.normal, im.dot === false), vh = Math.max(0.05, p.vy1 - p.vy0), vw = Math.max(0.05, p.vx1 - p.vx0), k = this.k, s = Math.min(h / vh, (o.maxW || 1e9) / vw), bx = o.bx || 0;
      const dw = (p.x1 - p.x0) * s, dh = (p.y1 - p.y0) * s, l = Math.max(0, -bx) + 1, cv = mkCv(Math.ceil((dw + Math.abs(bx) + 2) * k), Math.ceil((dh + 5) * k)), g = cv.getContext('2d');
      g.setTransform(k, 0, 0, k, 0, 0); g.imageSmoothingEnabled = false;
      if (o.back) { g.globalAlpha = 0.9; g.drawImage(shade(p, o.back), l + bx, 4, dw, dh); g.globalAlpha = 1; }
      g.imageSmoothingEnabled = p.photo; if (p.photo) g.imageSmoothingQuality = 'high';
      g.drawImage(p.cv, l, 1, dw, dh);
      b = { cv, col: {}, x: (p.x0 - (p.vx0 + p.vx1) / 2) * s - l, y: (p.y0 - p.vy1) * s - 1, w: cv.width / k, h: cv.height / k };
      if (this.busts.size > 15) this.busts.delete(this.busts.keys().next().value);
      this.busts.set(key, b);
      return b;
    }
    /* (x,y)＝足元の真ん中、h＝見えとる背の高さ */
    portrait(g, a, x, y, h, o) {
      const b = this.bust(a, h, o), k = this.k, al = o.al != null ? o.al : 1; if (!b || al <= 0.01) return;
      g.save(); g.translate(Math.round(x * k) / k, Math.round(y * k) / k); if (o.rot) g.rotate(o.rot); g.scale(o.flip ? -1 : 1, o.sy || 1);
      g.imageSmoothingEnabled = false; g.globalAlpha = al; g.drawImage(b.cv, b.x, b.y, b.w, b.h);
      if (o.tint) { g.globalAlpha = al * (o.ta || 0.4); g.drawImage(shade(b, o.tint), b.x, b.y, b.w, b.h); }
      g.restore();
    }
    /* 肖像の中の、顔のあたりの場所（光らせる・汗を出す） */
    facePos(a, x, y, h, o) { const p = dress(a.im.normal, a.im.dot === false), s0 = h / Math.max(0.05, p.vy1 - p.vy0), s = o && o.maxW ? Math.min(s0, o.maxW / Math.max(0.05, p.vx1 - p.vx0)) : s0; return { x: x + (p.fx - (p.vx0 + p.vx1) / 2) * s * (o && o.flip ? -1 : 1), y: y - (p.vy1 - p.vy0) * s * 0.8, s: (p.vy1 - p.vy0) * s }; }

    /* 流れる線。dir 1＝右へ */
    streaks(g, x, y, w, h, t, dir, col, n, sp) {
      g.fillStyle = col;
      for (let i = 0; i < n; i++) {
        const v = sp * (0.6 + 0.8 * hash3(i, 7, 3)), len = w * (0.12 + 0.3 * hash3(i, 7, 4)), q = ((t * v + hash3(i, 7, 5) * (w + len)) % (w + len)), xx = dir > 0 ? x - len + q : x + w - q, yy = y + hash3(i, 7, 6) * h;
        g.fillRect(xx, yy, len, 0.7 + 1.6 * hash3(i, 7, 8));
      }
    }

    /* ---- 対戦カード ---- */
    leads(v, side) {
      const F = this.pack.seats.filter(s => s.side === side), n = this.fmt === 'double' ? 2 : 1, out = [];
      for (const s of F) for (const m of s.mons.slice(0, F.length > 1 ? 1 : n)) if (this.actors[m] && !this.actors[m].masked) out.push(this.actors[m]);
      return out.slice(0, n);
    }
    /* 対戦カードの中身。用意の間に肖像を焼いとくのにも使う（開幕の1こま目で引っかからんように） */
    cards(v) {
      const n = this.pack.sides.length, four = n > 2, ids = [this.pov].concat(this.pack.sides.map(s => s.id).filter(s => s !== this.pov));
      return ids.map((id, k) => {
        const S = SIDE[id] || SIDE[0], side = k < n / 2 ? -1 : 1, L = this.leads(v, id), o = { flip: side < 0, back: mix(S.dark, '#000000', 0.4), bx: 6 }, w = W / n;
        /* 2体の時は、斜めの境目に沿って前と後ろに立たせる。横に並べると上半分ががら空きになる */
        const P = L.map((a, i) => (four ? { a, h: 104, x: (k + 0.5) * w, y: 158, o: { ...o, maxW: 92 } }
          : L.length < 2 ? { a, h: 142, x: k ? W * 0.76 : W * 0.24, y: 172, o: { ...o, maxW: 158 } }
            : i ? { a, h: 100, x: k ? 332 : 124, y: 121, o: { ...o, maxW: 90 } } : { a, h: 124, x: k ? 262 : 60, y: 177, o: { ...o, maxW: 108 } }));
        return { S, P, side, name: StText.side(v, id) };
      });
    }
    versus(v, d) {
      const cards = this.cards(v), n = cards.length, four = n > 2, hit = four ? 0.34 : 0.24, open = d - 0.36, w = W / n, sk = four ? 20 : 46; let bang = false;
      this.curtain(d, (g, t) => {
        if (!bang && t >= hit) { bang = true; if (!this.calm) SCREEN.trigger({ shake: { power: 6, dur: 0.3 }, flash: { color: '#ffffff', strength: 0.5, dur: 0.16 } }, 'impact'); }
        const inn = out3(t / hit), out = in2(seg(t, open, d)), away = (1 - inn) + out;
        g.globalAlpha = Math.min(1, t / 0.12) * (1 - out) * 0.6; g.fillStyle = '#050814'; g.fillRect(-PAD, -PAD, W + PAD * 2, H + PAD * 2); g.globalAlpha = 1;
        const at = cards.map((c, k) => ({ x: four ? 0 : c.side * away * (W * 0.72), y: four ? (k & 1 ? 1 : -1) * away * (H + 40) : 0, l: k ? k * w : -60, r: k === n - 1 ? W + 60 : (k + 1) * w, a: k ? sk : 0, b: k === n - 1 ? 0 : sk }));

        /* 陣営の色の面 */
        const q = this.sheet();
        cards.forEach((c, k) => {
          const A = at[k]; q.save(); q.translate(A.x, A.y); poly(q, [[A.l + A.a, -10], [A.r + A.b, -10], [A.r - A.b, H + 10], [A.l - A.a, H + 10]]); q.clip();
          const gr = q.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, mix(c.S.dark, '#05070f', 0.25)); gr.addColorStop(0.62, c.S.col); gr.addColorStop(1, c.S.dark); q.fillStyle = gr; q.fillRect(A.l - 60, -10, A.r - A.l + 120, H + 20);
          q.globalAlpha = 0.28; this.streaks(q, A.l - 50, 0, A.r - A.l + 100, H, t, -c.side, '#ffffff', four ? 9 : 16, 520); q.restore();
        });
        this.spread(g);
        g.strokeStyle = '#ffffff'; g.lineWidth = four ? 3 : 5;
        at.forEach((A, k) => { if (four && k === n - 1) return; const X = k === 0 || four ? A.r : A.l; g.beginPath(); g.moveTo(X + sk + A.x, -10 + A.y); g.lineTo(X - sk + A.x, H + 10 + A.y); g.stroke(); });

        /* 肖像は境目の線より手前。枠から飛び出しとる方が、勢いが出る */
        cards.forEach((c, k) => { for (let i = c.P.length - 1; i >= 0; i--) { const p = c.P[i]; this.portrait(g, p.a, p.x + c.side * ((1 - out3((t - hit * 0.6 - i * 0.06) / 0.35)) * 46 - t * (i ? 3 : 5)) + at[k].x, p.y + at[k].y, p.h, p.o); } });

        if (t <= hit) return;
        const px = four ? 13 : 20, ny = four ? 178 : 188, s = pop((t - hit) / 0.2);
        cards.forEach((c, k) => {
          const A = at[k], nw = four ? w - 6 : k ? 214 : 156, nx = (four ? (k + 0.5) * w - nw / 2 : k ? 180 : -10) + A.x, y = ny + A.y;      // 斜めの境目にかからん幅
          poly(g, [[nx + 6, y - px * 0.8], [nx + nw + 6, y - px * 0.8], [nx + nw - 6, y + px * 0.8], [nx - 6, y + px * 0.8]], 'rgba(8,12,30,.88)'); g.fillStyle = c.S.col; g.fillRect(nx, y + px * 0.8, nw - 4, 2);
          this.ink.put(g, c.name, (four ? (k + 0.5) * w : k ? 282 : 72) + A.x, y, px, 'white', { s: 0.7 + 0.3 * s, max: four ? nw - 10 : k ? 186 : 136 });
        });
        if (t > hit + 0.06 && t < open + 0.2) {
          const s = t - hit - 0.06, al = 1 - seg(t, open, open + 0.18), z = 0.55 + 0.45 * pop(s / 0.2) + 1.4 * (1 - seg(s, 0, 0.12)) + seg(t, open, open + 0.18) * 0.8;
          this.ink.put(g, four ? '四つ巴' : 'VS', W / 2, four ? 27 : 92, four ? 36 : 62, 'gold', { s: z, al, sk: -0.12 });
        }
      });
    }

    /* ---- 号令 ----
       アニメなら、ここがいちばん絵になる所。叫んだ言葉と、言われた子の顔だけを見せる。
       何人も続けて叫んだ時は、帯を重ねて一度に見せる（四つ巴で1人ずつ順番に待つと、それだけで4秒たつ） */
    *on_shout(e, v, ev, i) {
      if (i && ev[i - 1].t === 'shout') return;                       // 前の号令と一緒に見せた
      const list = [];
      for (let k = i; k < ev.length && ev[k].t === 'shout'; k++) { const a = this.actors[ev[k].m]; if (a && a.im) list.push({ e: ev[k], i: k, a }); }
      if (!list.length) { this.talk(this.lines(e, v)); yield 0.4; return; }
      const n = list.length, d = n > 1 ? SEC.shoutMore + SEC.shoutStep * (n - 1) : SEC.shout;
      this.bands(list, v);
      list.forEach((c, k) => this.par(this.later(c.start, () => {
        this.tell1(c.i); this.ring('shout_' + c.e.k); this.roar(0.88, { cheer: 0.55, flash: 6 });
        const L = this.lines(c.e, v); if (n > 1) this.talk(L.slice(0, 1), k > 0); else this.talk(L);
      })));
      this.duck(0.7, 0.35);
      this.curtain(d, (g, t) => {
        const out = in2(seg(t, d - 0.14, d)), f = Math.floor(t * 24), q = this.sheet();
        g.globalAlpha = 0.62 * out3(t / 0.13) * (1 - out); g.fillStyle = '#04060f'; g.fillRect(-PAD, -PAD, W + PAD * 2, H + PAD * 2); g.globalAlpha = 1;
        const on = list.filter(c => { c.u = t - c.start; c.h = c.hw * out3(c.u / 0.13) * (1 - out); return c.u > 0 && c.h >= 1; });
        for (const c of on) this.bandBack(q, c, f);
        this.spread(g);
        for (const c of on) this.bandFront(g, c, f, out);
      });
      yield d - 0.1;
      /* 聞いてくれた子は、このターンの間だけ縁が光る */
      for (const c of list) if (c.e.pow >= 0.4 && c.a.on) { c.a.shout = c.e.k; this.ripple(c.a.L.cx, c.a.L.y - 2, c.a.L.s * 0.8, c.C.col, { d: 0.45 }); this.sparkle(c.a, 8, [c.C.col, '#ffffff'], 0.5); }
      yield 0.06;
    }
    /* 帯の置き方。1本なら画面いっぱい、増えたら細くして積む。手前の陣営はいつも一番下 */
    bands(list, v) {
      const n = list.length, z = n === 1 ? { hw: 58, hh: 188, mw: 206, big: 60, wide: 208, sm: 13, mk: 30 } : n === 2 ? { hw: 41, hh: 156, mw: 176, big: 46, wide: 200, sm: 12, mk: 23 } : n === 3 ? { hw: 30, hh: 124, mw: 140, big: 36, wide: 186, sm: 11, mk: 18 } : { hw: 23, hh: 104, mw: 126, big: 29, wide: 176, sm: 10, mk: 15 };
      const row = list.slice().sort((a, b) => (a.e.side === this.pov) - (b.e.side === this.pov) || a.i - b.i);
      row.forEach((c, k) => {
        const e = c.e, C = c.C = SHOUT[e.k] || SHOUT.blast, S = c.S = SIDE[e.side] || SIDE[0], left = n === 1 ? e.side === this.pov : (n - 1 - k) % 2 === 0, dir = c.dir = left ? 1 : -1;
        Object.assign(c, z, { n, left, start: 0, y0: n === 1 ? 104 : n === 2 ? [58, 157][k] : H * (k + 0.5) / n, sl: n === 1 ? 26 * dir : [0, 0, 18, 13, 11][Math.min(4, n)], mood: e.pow >= 0.75 ? 2 : e.pow >= 0.4 ? 1 : 0, back: mix(S.dark, '#000000', 0.45), popd: false });
        c.px = n === 1 ? (left ? 96 : W - 96) : left ? 82 : W - 82; c.tx = n === 1 ? (left ? W - 106 : 106) : left ? W - 126 : 126; c.opt = { flip: left, maxW: z.mw };
        c.big = this.bigness(C.label, z.big, z.wide); c.caller = v.seats[e.seat] && v.seats[e.seat].name;
        c.slope = x => (n === 1 ? 0 : c.sl * (1 - 2 * x / W)); c.bar = (a, b) => [[-12, c.y0 + a + c.sl], [W + 12, c.y0 + a - c.sl], [W + 12, c.y0 + b - c.sl], [-12, c.y0 + b + c.sl]];
        /* 頭は帯の上へ飛び出させて、足もとは帯で切る。3本からは飛び出す隙間がないけん、頭のてっぺんを少し切って顔を真ん中へ寄せる */
        c.over = n === 1 ? 200 : n === 2 ? 13 : 0; const tall = this.facePos(c.a, c.px, 0, z.hh, c.opt).s, top = n === 1 ? 33 : c.y0 - z.hw + c.slope(c.px) - (n === 2 ? 9 : tall * (n === 3 ? 0.05 : 0.08));
        c.foot = Math.max(top + tall, n === 1 ? 180 : c.y0 + z.hw + c.slope(c.px) + 3);
      });
      list.forEach((c, k) => { c.start = k * SEC.shoutStep; });
    }
    /* 帯の地：陣営の色・顔へ集まる集中線・流れる線（等倍の下絵に） */
    bandBack(q, c, f) {
      const { S, h, px, y0, dir, n } = c, m = n === 1 ? 40 : 24, r = c.u - (n > 1 ? 0.34 : 0.42);
      q.save(); poly(q, c.bar(-h - 2, h + 2)); q.clip();
      const gr = q.createLinearGradient(c.left ? 0 : W, 0, c.left ? W : 0, 0); gr.addColorStop(0, S.col); gr.addColorStop(0.55, S.dark); gr.addColorStop(1, mix(S.dark, '#04060f', 0.55)); q.fillStyle = gr; q.fillRect(-12, -PAD, W + 24, H + PAD * 2);
      q.fillStyle = 'rgba(255,255,255,.30)';
      for (let k = 0; k < m; k++) { const an = (k + hash3(k, f, 2) * 0.8) / m * TAU, r0 = 78 + hash3(k, f, 3) * 34; poly(q, [[px + Math.cos(an) * r0, y0 + Math.sin(an) * r0], [px + Math.cos(an - 0.022) * 420, y0 + Math.sin(an - 0.022) * 420], [px + Math.cos(an + 0.022) * 420, y0 + Math.sin(an + 0.022) * 420]]); q.fill(); }
      q.globalAlpha = 0.35; this.streaks(q, -12, y0 - c.hw - 32, W + 24, c.hw * 2 + 64, c.u, -dir, '#ffffff', n === 1 ? 14 : 9, 900);
      if (c.mood === 2 && !this.calm && r > 0 && r < 0.1) { q.globalAlpha = 0.5; q.fillStyle = c.C.col; q.fillRect(-12, -PAD, W + 24, H + PAD * 2); }
      q.restore();
    }
    /* 帯の上：縁・顔・返事・叫んだ言葉 */
    bandFront(g, c, f, out) {
      const { a, C, h, px, y0, dir, mood, left, n, hh, opt } = c, t = c.u, r = t - (n > 1 ? 0.34 : 0.42), k = n === 1 ? 1 : 0.62;
      for (const d of [-1, 1]) { poly(g, c.bar(d * (h + 3 * k), d * (h + 8 * k)), C.col); poly(g, c.bar(d * h, d * (h + 3.5 * k)), '#ffffff'); }

      /* 顔。聞いてくれた度合いで、返事のしかたが変わる */
      const nod = r > 0 ? sat(r / 0.3) : 0, x = px - dir * (1 - out3(t / 0.2)) * 150 + dir * t * 6 - dir * out * 190;
      let yy = c.foot, flip = left, sy = 1, rot = 0, tint = null;
      if (r > 0) {
        if (mood === 2) sy = 1 + 0.06 * Math.sin(sat(r / 0.18) * Math.PI);
        else if (mood === 1) yy += Math.sin(nod * Math.PI) * 9 * k;
        else { flip = !left; rot = dir * -0.04 * nod; tint = '#0a1030'; }
      }
      g.save(); poly(g, c.bar(-h - c.over, h)); g.clip();
      this.portrait(g, a, x, yy, hh, { ...opt, flip, sy, rot, tint, ta: 0.34, back: c.back, bx: -7, al: 1 - out });
      const fp = this.facePos(a, x, yy, hh, { ...opt, flip }), q = hh / 188;
      if (mood === 2 && r > 0 && r < 0.5) { const z = Math.sin(sat(r / 0.42) * Math.PI) * 36 * q; g.save(); g.translate(fp.x + dir * 8, fp.y); g.rotate(r * 2.4); poly(g, [[0, -z], [z * 0.13, -z * 0.13], [z, 0], [z * 0.13, z * 0.13], [0, z], [-z * 0.13, z * 0.13], [-z, 0], [-z * 0.13, -z * 0.13]], '#ffffff'); g.restore(); }
      if (mood === 0 && r > 0.02) { const s = sat(r / 0.5), dx = fp.x - dir * 28 * q, dy = fp.y - 14 * q + s * 24 * q, z = 6.5 * Math.max(0.6, q); pxDisc(g, dx, dy, z + 1.5, NAVY); poly(g, [[dx - z * 0.8, dy - z * 0.4], [dx, dy - z * 2.5], [dx + z * 0.8, dy - z * 0.4]], '#8adcff'); pxDisc(g, dx, dy, z, '#8adcff'); g.fillStyle = '#ffffff'; g.fillRect(dx - 3, dy - 2, 2.4, 2.4); }
      g.restore();
      if (r > 0.1) this.mark(g, clamp(fp.x + dir * 50 * Math.max(0.7, q), 26, W - 26), n === 1 ? Math.max(26, fp.y - 20) : Math.max(y0 - h + c.slope(px) + c.mk * 0.62, fp.y - 12), c.mk * pop((r - 0.1) / 0.14), mood, dir, 1 - out);

      const s = t - 0.13;
      if (s <= 0) return;
      if (!c.popd) { c.popd = true; if (!this.calm) SCREEN.trigger({ shake: { power: n === 1 ? 5 : 3.4, dur: 0.22 } }, 'impact'); }
      const wob = this.calm ? 0 : Math.max(0, 0.24 - s) * 20 * k, tilt = -0.06 * (n === 1 ? dir : 1), ty = y0 + c.slope(c.tx) + (n === 1 ? 7 : c.big * (n > 2 ? 0.25 : 0.2));
      this.ink.put(g, C.label, c.tx + (hash3(f, 3, 1) - 0.5) * wob, ty + (hash3(f, 3, 2) - 0.5) * wob, c.big, this.roarInk(C, n), { s: 0.5 + 0.5 * pop(s / 0.16) + 1.1 * (1 - seg(s, 0, 0.09)), sk: -0.16, r: tilt, al: 1 - out, max: 226 });
      if (c.caller) this.ink.put(g, c.caller + 'の号令', c.tx - dir * 6, n === 1 ? y0 - c.big * 0.5 - 11 : ty - c.big * 0.5 - c.sm * (n === 2 ? 0.95 : 0.74), c.sm, 'white', { r: tilt, al: seg(s, 0.05, 0.16) * (1 - out), max: 170 });
    }

    /* 頭の横の「!!」「!」「…」。字やのうて形で描く（この書体の「！」は細すぎて、棒が2本浮いとるようにしか見えん） */
    mark(g, x, y, z, mood, dir, al) {
      if (z < 1) return;
      const bang = (m, c) => { poly(g, [[-0.17 * z - m, -0.56 * z - m], [0.17 * z + m, -0.56 * z - m], [0.09 * z + m, 0.2 * z + m], [-0.09 * z - m, 0.2 * z + m]], c); g.fillRect(-0.11 * z - m, 0.32 * z - m, 0.22 * z + m * 2, 0.2 * z + m * 2); };
      g.save(); g.globalAlpha = al; g.translate(x, y);
      if (mood) for (const i of mood === 2 ? [-1, 1] : [0]) { g.save(); g.translate(i * z * 0.27, i * dir * -z * 0.05); g.rotate(dir * 0.16 + i * 0.07); bang(2.6, NAVY); bang(1.1, '#ffffff'); bang(0, GOLD); g.restore(); }
      else for (const i of [-1, 0, 1]) { pxDisc(g, i * z * 0.36, 0, z * 0.13 + 1.8, NAVY); pxDisc(g, i * z * 0.36, 0, z * 0.13, '#dfe6ff'); }
      g.restore();
    }
    bigness(label, px, wide) { return Math.min(px, Math.floor(wide / [...label].length)); }
    roarInk(C, n) { return { fill: ['#ffffff', C.col], edge: '#150a1c', w: n > 2 ? 2.4 : n > 1 ? 3 : 4 }; }
    /* 見せ場の大きい字と肖像は、用意の間に焼いとく */
    *warm() {
      for (const c of this.cards(this.pack)) { for (const p of c.P) { this.bust(p.a, p.h, p.o); yield; } this.ink.get(c.name, this.pack.sides.length > 2 ? 13 : 20, 'white'); this.ink.get(c.name, 30, 'gold'); }
      this.ink.get(this.pack.sides.length > 2 ? '四つ巴' : 'VS', this.pack.sides.length > 2 ? 36 : 62, 'gold'); yield;
      for (const k in SHOUT) { this.ink.get(SHOUT[k].label, this.bigness(SHOUT[k].label, 60, 208), this.roarInk(SHOUT[k], 1)); yield; }
      this.ink.get('KO！', this.tight ? 30 : 36, 'ko'); this.ink.get('KO！', 46, 'ko'); this.ink.get('読み勝ち！', 19, 'gold');
    }

    /* ---- クォーターの変わり目 ---- */
    *on_quarter(e, v, ev, i) {
      const d = SEC.quarter, up = e.bonus > 1, main = '第' + e.q + 'クォーター', sub = up ? '全員の威力 ×' + e.bonus.toFixed(2) : '号令が また使える！';
      this.tell1(i); this.talk(this.lines(e, v)); this.sys('q_end'); this.par(this.later(0.34, () => this.sys('q_start'))); this.roar(0.8, { cheer: 0.6, wave: true });
      this.curtain(d + 0.15, (g, t) => {
        const T = d + 0.15, h = 31 * out3(t / 0.14) * (1 - in2(seg(t, T - 0.16, T))), y = 104, x = W / 2 + (1 - out3(t / 0.3)) * -230 + in2(seg(t, T - 0.24, T)) * 300 + (t - 0.4) * 9;
        if (h < 0.6) return;
        g.globalAlpha = 0.9; g.fillStyle = NAVY; g.fillRect(-PAD, y - h, W + PAD * 2, h * 2); g.globalAlpha = 1;
        g.save(); g.beginPath(); g.rect(-PAD, y - h, W + PAD * 2, h * 2); g.clip(); g.globalAlpha = 0.22; this.streaks(g, -PAD, y - 32, W + PAD * 2, 64, t, 1, up ? '#ff8a3a' : '#7ab0ff', 18, 760); g.globalAlpha = 1;
        this.ink.put(g, main, x, y - 8, 29, 'gold', { sk: -0.12 }); this.ink.put(g, sub, W / 2 - (x - W / 2) * 0.5, y + 17, 13, up ? 'red' : 'soft', { al: seg(t, 0.2, 0.34) });
        g.restore();
        g.fillStyle = up ? '#ff7a2a' : GOLD; g.fillRect(-PAD, y - h - 3, W + PAD * 2, 3); g.fillRect(-PAD, y + h, W + PAD * 2, 3);
      });
      yield d;
    }
    *later(sec, fn) { yield sec; fn(); }

    /* ---- 戦闘不能 ---- */
    *on_faint(e, v, ev, i) {
      const a = this.actors[e.m]; let more = false, out = false;
      /* 1つの技で何体も倒れることがある。劇的に見せるんは、陣営が落ちる時の最後の1体だけ */
      for (let k = i + 1; k < ev.length && (ev[k].t === 'own' || ev[k].t === 'faint' || ev[k].t === 'out'); k++) { if (ev[k].t === 'faint') more = true; else if (ev[k].t === 'out' && ev[k].why !== 'giveup') out = true; }
      const last = out && !more, broke = last && ev.slice(i + 1).some(x => x.t === 'out' && x.why === 'cost' && x.side === (a ? a.side : -1));
      this.talk(this.lines(e, v), true);
      if (!a || !a.L || !a.on) { this.tell1(i); this.apply(e, v); yield 0.1; return; }
      const L = a.L, w = a.pose(this.clock) || { x: L.cx, y: L.y }; a.pend.length = 0; a.shift = null; a.charging = false; a.top = true;
      this.fell = { L, side: a.side }; this.only([a]);
      if (last) { this.slow = 0.5; this.dimTo = 0.6; this.look(lerp(W / 2, w.x, 0.62), lerp(H / 2, L.y - L.s * 0.4, 0.62), 1.24, 9); this.duck(1.4, 0.2); this.roar(0.9, { gasp: true }); }
      a.jolt = 1.3; yield 0.1;
      a.stiff = true;                                   // 地面に落ちた姿勢のまま固まる。起き上がりながら消えたら、倒れたように見えん
      /* 「KO！」は、倒れた体の上にたたきつける。消えてから出すと、空の台に字だけが浮く */
      const o = a.pose(this.clock) || w;
      this.tell1(i); this.sys('faint'); a.cry(0.7); this.stop = last ? 0.13 : 0.08; this.koMark(o.x, L, last); this.roar(1, { cheer: last ? 1 : 0.85, wave: true, flash: last ? 16 : 8 });
      if (!this.calm) { SCREEN.trigger({ shake: { power: last ? 7 : 4.5, dur: 0.24 }, flash: { color: '#ffffff', strength: last ? 0.6 : 0.26, dur: last ? 0.1 : 0.12 } }, 'impact'); if (last) this.snap = 0.06; }
      yield* this.ease(0.12, u => { a.white = u; });
      this.ripple(o.x, L.y - 2, L.s * 0.9, '#ffffff', { d: 0.5 }); this.soul(a, o.x);
      yield* this.ease(0.38, u => { a.white = 1; a.sink = u; });
      this.apply(e, v); a.rest();
      this.slow = 1; this.dimTo = 0; this.only(null);
      if (!last) this.home();
      yield last ? (broke ? 0.1 : 0.5) : more ? 0.1 : 0.22;             // 空いた台を、ひと呼吸だけ見せる
      if (last) this.home(4);
    }
    /* 抜けていく光 */
    soul(a, x0) {
      const b = a.L.s, s = this.seq;
      this.cue(0.8, (g, u, t) => { for (let i = 0; i < 16; i++) { const q = t / 0.8 * (0.7 + 0.5 * hash3(i, s, 1)); if (q >= 1) continue; const x = x0 + (hash3(i, s, 2) - 0.5) * b * 0.8 + Math.sin(t * 7 + i) * 3, y = a.L.y - 6 - out3(q) * b * (0.5 + 0.8 * hash3(i, s, 3)), z = b * 0.05 * (1 - q); g.globalAlpha = 1 - q; g.fillStyle = i & 1 ? '#ffffff' : '#bfe0ff'; g.fillRect(x - z / 2, y - z / 2, z, z); } g.globalAlpha = 1; });
    }
    koMark(x0, L, last) {
      const px = last ? 46 : this.tight ? 30 : 36, x = clamp(x0, px * 1.5, W - px * 1.5), y = Math.max(L.y - L.s * 0.66, this.tight ? 62 : px * 0.7), s0 = this.seq;
      this.shoo(x, y, px * 1.5, px * 0.9);
      this.cue(last ? 1.35 : 1.05, (g, u, t) => {
        const al = 1 - seg(u, 0.8, 1), s = 0.5 + 0.5 * pop(t / 0.16) + 1.5 * (1 - seg(t, 0, 0.09)), pts = [], q = px * 1.62 * pop(t / 0.2);
        for (let i = 0; i < 26; i++) { const an = i / 26 * TAU - 0.1, k = i & 1 ? 0.6 : 0.86 + 0.3 * hash3(i, s0, 2); pts.push([x + Math.cos(an) * q * k, y + Math.sin(an) * q * k * 0.56]); }
        g.globalAlpha = al * 0.82; poly(g, pts, '#2a0512'); g.globalAlpha = 1;
        this.ink.put(g, 'KO！', x + px * 0.1, y, px, 'ko', { s, al, sk: -0.14, r: -0.08 });
      }, { lay: 'over', free: true, say: true, ax: x, ay: y, hw: px * 1.4, hh: px * 0.7 });
    }

    /* ---- 陣営が落ちた ---- */
    *on_out(e, v, ev, i) {
      const S = SIDE[e.side] || SIDE[0], four = this.pack && this.pack.sides.length > 2, name = StText.side(v, e.side), d = four ? SEC.outRoyal : SEC.out + 0.35;
      const left = this.actors.filter(x => x.on && x.side === e.side);
      this.tell1(i); this.talk(this.lines(e, v)); this.ring('eliminated'); this.roar(0.95, { cheer: four ? 0.8 : 0.6, gasp: e.why === 'giveup' });
      const why = e.why === 'cost' ? 'コストぎれ' : e.why === 'giveup' ? '降参' : '全滅', near = e.side === this.pov, y = near ? 140 : 78;
      this.curtain(d, (g, t) => {
        const q = out3(t / 0.16) * (1 - in2(seg(t, d - 0.16, d))), h = 25 * q; if (h < 0.6) return;
        const x = near ? -1 : 1, off = (1 - out3(t / 0.22)) * 260 * x, band = m => [[-12, y - h - m + 12], [W + 12, y - h - m - 12], [W + 12, y + h + m - 12], [-12, y + h + m + 12]];
        poly(g, band(3), S.col); poly(g, band(0), mix(S.dark, '#04060f', 0.55)); g.save(); poly(g, band(0)); g.clip(); g.globalAlpha = 0.2; this.streaks(g, -12, y - 40, W + 24, 80, t, -x, '#ffffff', 12, 420); g.globalAlpha = 1; g.restore();
        if (four && e.rank) this.ink.put(g, e.rank + '位', 58 + off, y + 9, 30, 'dim', { r: -0.06 });
        this.ink.put(g, name, (four ? 196 : W / 2 - 44) + off, y + (four ? 1 : 3), 20, 'white', { max: four ? 170 : 200, r: -0.062 }); this.ink.put(g, four ? '脱落' : why, (four ? 322 : W / 2 + 104) + off, y - (four ? 7 : 6), four ? 22 : 22, 'red', { s: pop((t - 0.14) / 0.18), r: -0.062, max: 110 });
      });
      for (const a of left) this.par(this.slink(a));
      yield left.length ? 0.45 : 0.3;
      this.apply(e, v);
      yield Math.max(0.05, (four ? SEC.outRoyal : SEC.out) - (left.length ? 0.45 : 0.3));
    }
    /* 残っとる子が、しょんぼり引っこむ */
    *slink(a) { this.sweat(a, 3); a.react('idle'); yield* this.ease(0.4, u => { a.white = u * 0.8; a.small = in2(u) * 0.96; a.beam = clamp(u, 0.01, 0.99); }); a.rest(); a.gone = true; }

    /* ---- 決着 ---- */
    *on_end(e, v, ev, i) {
      this.apply(e, v); this.tell1(i); this.talk(this.lines(e, v)); this.sign(v);
      /* 負けの音は、自分の陣営を応援しとる人にだけ。観戦・CPUどうし・1台を渡し合う時は、勝った方をみんなで祝う */
      const mine = this.pack.seats.some(s => s.cpu == null) && !this.actors.some(a => a.side === this.pov && a.def.hid), good = this.watch === true || !mine || e.win === this.pov;
      if (e.win < 0) { this.ring('rank'); this.roar(0.8, { cheer: 0.6 }); }
      else { this.sys(good ? 'win' : 'lose'); this.duck(2.2, 0.15); this.roar(1, { cheer: 1, wave: true, flash: 26 }); quiet(() => this.scenery.confetti(e.win)); }
      this.crown(v); this.home(3); this.dimTo = 0.26;
      const w = this.onStage(e.win)[0]; if (w) { this.look(lerp(W / 2, w.L.cx, 0.3), lerp(H / 2, w.L.y - w.L.s * 0.5, 0.35), 1.1, 3); this.par(this.later(0.5, () => w.cry(1))); }
      yield 0.8; if (e.win >= 0) { this.roar(1, { flash: 14, cheer: 0.8 }); }
      yield SEC.end - 0.8 - 0.3;
      this.home(3); yield 0.3;
    }
    /* 花火。粒を覚えんで、時計から直に計算する */
    works(g) {
      const R = this.result; if (!R || R.win < 0 || this.calm) return;
      const S = SIDE[R.win] || SIDE[0];
      for (let i = 0; i < 5; i++) {
        const per = 1.5 + i * 0.21, z = R.t - 0.25 + i * 0.31, k = Math.floor(z / per), q = z / per - k;
        if (z < 0) continue;
        const x = 22 + hash3(k, i, 1) * (W - 44), y = 14 + hash3(k, i, 2) * 40, r = 24 + hash3(k, i, 3) * 20, c = [S.col, GOLD, '#ffffff', S.soft][(k + i) % 4];
        if (q < 0.2) { const u = q / 0.2; g.globalAlpha = 0.9; g.fillStyle = '#fff2c0'; g.fillRect(x - 0.8, lerp(y + 62, y, out3(u)), 1.6, 9 * (1 - u) + 2); continue; }
        const u = (q - 0.2) / 0.8, n = 20; g.globalAlpha = 1 - u * u;
        for (let j = 0; j < n * 2; j++) { const an = (j + (j < n ? 0 : 0.5)) / n * TAU, d = r * out3(u) * (j < n ? 1 : 0.58), s = (j < n ? 2.6 : 2) * (1 - u * 0.6); g.fillStyle = j % 3 ? c : '#ffffff'; g.fillRect(x + Math.cos(an) * d - s / 2, y + Math.sin(an) * d * 0.94 + 12 * u * u - s / 2, s, s); }
      }
      g.globalAlpha = 1;
    }
    /* 決着のあと、ずっと出しとく帯。勝った子の顔に重ならん高さに置く */
    drawCrown(g) {
      const R = this.result; if (!R || !this.view) return;
      const t = this.job || R.t < 2 ? R.t : 9, near = R.win === this.pov, y = R.win < 0 ? 96 : near ? (this.tight ? 66 : 52) : 160, S = SIDE[R.win] || { col: '#8890b0', dark: '#2a3050' }, h = 24 * out3((t - 0.1) / 0.2); if (h < 0.6) return;
      const band = m => [[-12, y - h - m + 8], [W + 12, y - h - m - 8], [W + 12, y + h + m - 8], [-12, y + h + m + 8]];
      g.globalAlpha = 0.94; poly(g, band(5), GOLD); poly(g, band(2.6), S.dark); const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, mix(S.dark, '#04060f', 0.35)); gr.addColorStop(0.5, mix(S.dark, S.col, 0.55)); gr.addColorStop(1, mix(S.dark, '#04060f', 0.35)); poly(g, band(0), gr); g.globalAlpha = 1;
      g.save(); poly(g, band(0)); g.clip(); const gl = ((this.clock * 0.42) % 1.6) * (W + 160) - 100; g.globalAlpha = 0.3; poly(g, [[gl, y + 40], [gl + 26, y + 40], [gl + 60, y - 40], [gl + 34, y - 40]], '#ffffff'); g.restore();
      const name = R.win < 0 ? '引き分け' : StText.side(this.view, R.win), s = 0.5 + 0.5 * pop((t - 0.22) / 0.22) + 0.9 * (1 - seg(t, 0.22, 0.34));
      if (t < 0.22) return;
      if (R.win < 0) { this.ink.put(g, name, W / 2, y, 32, 'white', { s, r: -0.04 }); return; }
      this.ink.put(g, '勝者', 52, y + 5, 20, 'white', { r: -0.04, s: pop((t - 0.16) / 0.2) }); this.ink.put(g, name, 210, y + 0.5, 30, 'gold', { s, r: -0.04, max: 240 });
      if (R.why === 'judge') this.ink.put(g, '判定', W - 26, y - 6, 13, 'soft', { r: -0.04 });
    }

    /* ============================================================
       10. 描く
       ============================================================ */
    draw() {
      if (this.dead) return;
      if (this.sick) { this.sick = false; this.cv.width = W * this.k; }          // 前のこまで転んどったら、積み残した切り抜きごと捨ててから描く
      try { this.paint(this.g, this.k); } catch (e) { this.ill('全体', e); }
    }
    /* 描くのに失敗した所。毎こま同じ失敗を書き続けんように、記録は同じ所につき1回だけ */
    ill(what, e) { this.sick = true; if (!this.illSet.has(what)) { this.illSet.add(what); this.oops('描く ' + what, e); } }
    /* 1体の絵でつまずいても、ほかの子と枠と会話は出す */
    part(g, what, fn) { try { fn(); } catch (e) { this.ill(what, e); } g.globalAlpha = 1; }
    /* 場の座標 → 画面の座標 */
    proj(x, y) { const c = this.eye; return { x: (x - c.x) * c.z + W / 2 + c.sx, y: (y - c.y) * c.z + H / 2 + c.sy }; }
    paint(g, k) {
      const flat = () => { g.setTransform(k, 0, 0, k, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.imageSmoothingEnabled = false; };
      this.back(); this.said = [];
      const C = this.cam, z = Math.max(1, C.z), hw = W / 2 / z, hh = H / 2 / z, o = this.calm ? { x: 0, y: 0 } : SCREEN.offset();
      const eye = this.eye = { x: clamp(C.x, hw, W - hw), y: clamp(C.y, hh, H - hh), z, sx: clamp(o.x, -PAD, PAD) * z, sy: clamp(o.y, -PAD, PAD) * z };
      const world = () => { flat(); g.setTransform(k * z, 0, 0, k * z, k * (W / 2 - eye.x * z + eye.sx), k * (H / 2 - eye.y * z + eye.sy)); };

      world();
      g.drawImage(this.bg, -PAD, -PAD);
      quiet(() => this.scenery.signs(g)); g.globalAlpha = 1;          // 看板の字だけは、下絵やのうて画面の細かさで
      if (this.dim > 0.01) { g.globalAlpha = Math.min(0.7, this.dim); g.fillStyle = '#04060f'; g.fillRect(-PAD, -PAD, W + PAD * 2, H + PAD * 2); g.globalAlpha = 1; }
      /* 決めの一瞬（3こま）だけ、まわりを闇に落として体を影絵にする。アニメの「当たった」の1枚 */
      const snap = this.snap > 0 && !this.calm;
      if (snap) { g.globalAlpha = 0.94; g.fillStyle = '#0a0d22'; g.fillRect(-PAD, -PAD, W + PAD * 2, H + PAD * 2); g.globalAlpha = 1; }
      else this.drape(g, flat, world);
      if (this.result) this.works(g);
      this.play1(g, 'floor');
      const row = this.actors.filter(a => a.L && a.im && a.on).sort((a, b) => (a.near - b.near) || (a.top - b.top) || a.L.y - b.L.y);
      for (const a of row) { if (a.trap > 0) this.whirl(g, a, 0.4, this.clock); if (a.mark) this.locked(g, a); if (this.marks.includes(a.id)) this.foot(g, a); }
      this.play1(g, 'back');
      /* 奥の子 → 画面いっぱいの技 → 手前の子 → いつもの技 → 避けとる子（技が後ろを通りすぎて見えるように） */
      const leap = a => a.anim === 'dodge' && a.veil !== '', one = a => this.part(g, a.name, () => { a.draw(g, this, snap); g.globalAlpha = 1; if (!snap) this.aura(g, a); });
      for (const a of row) if (!a.near && !leap(a)) one(a);
      this.drawFx(g, true); g.globalAlpha = 1;
      for (const a of row) if (a.near && !leap(a)) one(a);
      world();
      quiet(() => this.scenery.front(g)); g.globalAlpha = 1;
      if (!snap) this.drawFx(g, false); g.globalAlpha = 1;
      for (const a of row) if (leap(a)) one(a);
      this.play1(g, 'front');

      flat(); if (!snap) this.film(g, false); flat();
      if (this.tags) this.owners(g, row);
      for (const a of this.actors) if (a.card.u > 0.01 && a.L) { this.part(g, a.name + ' の枠', () => this.card(g, a)); flat(); }
      this.pointers(g, row); flat();
      this.play1(g, 'over', true); flat();
      if (this.overs.length) { g.setTransform(k, 0, 0, k, k * eye.sx, k * eye.sy); this.ink.log = this.said; for (const c of this.overs) { g.save(); try { c.draw(g, c.t); } catch (e) { c.t = c.d; this.oops('幕', e); } g.restore(); g.globalAlpha = 1; } this.ink.log = null; flat(); }
      if (this.result) { this.part(g, '決着', () => this.drawCrown(g)); flat(); }
      this.play1(g, 'top'); flat();
      this.part(g, '会話', () => this.drawBox(g));
    }
    /* 技が持っとる画面の効果。暗転と流れる線は背景だけにかける。体と技まで暗くしたら、いちばん見せたい物が沈む。
       光と色づけは、上から全部にかける */
    film(g, under) { const all = SCREEN.evs, A = all.filter(e => (e.k === 'darken' || e.k === 'lines') === under); if (!A.length) return; SCREEN.evs = A; try { SCREEN.drawOver(g, W, H); } finally { SCREEN.evs = all; } }
    drape(g, flat, world) { if (SCREEN.evs.length) { flat(); this.film(g, true); world(); } }
    /* いま場に出とる札の字の四角 [x,y,w,h]（論理座標）。対戦画面はここを弾幕から守る。
       「読み勝ち！」や技の名前に弾幕がかぶると、いちばん見せたい瞬間だけ読めん */
    get words() { return this.said || []; }
    play1(g, lay, shift) {
      const loud = lay === 'front' || lay === 'over' || lay === 'top';
      this.ink.log = loud ? this.said : null;
      try { this.cues1(g, lay, shift); } finally { this.ink.log = null; }
    }
    cues1(g, lay, shift) {
      for (const c of this.cues) {
        if (c.lay !== lay) continue;
        g.save();
        /* 札は場の動きについて行くけど、画面の外へは出さん */
        if (shift && c.ax != null) { const p = this.proj(c.ax, c.ay); g.translate(clamp(p.x, c.hw + 3, W - c.hw - 3) - c.ax, clamp(p.y, c.hh + 2, H - c.hh - 2) - c.ay); }
        try { c.draw(g, Math.min(1, c.t / c.d), c.t); } catch (e) { c.t = c.d; this.oops('合図', e); }
        g.restore(); g.globalAlpha = 1;
      }
    }

    /* 背景は等倍の下絵に描いてから広げる。会場の動きは毎秒30こまで足りるけん、半分は前の絵を使い回す */
    back() {
      if (this.bgT < 1 / 32) return;
      this.bgT = 0;
      const b = this.bgc || (this.bgc = this.bg.getContext('2d', { alpha: false }));
      b.setTransform(1, 0, 0, 1, PAD, PAD); b.globalAlpha = 1; b.globalCompositeOperation = 'source-over'; b.imageSmoothingEnabled = false;
      quiet(() => this.scenery.cover(this.actors.filter(a => a.on && a.body).map(a => a.body)));   // 四皇モンの陰の席には、本物の観客を座らせん
      this.scenery.draw(b);
      if (!this.pack) return;
      const P = PLACE[this.fmt], far = this.pack.sides.map(s => s.id).filter(s => s !== this.pov);
      P.far.forEach((L, i) => this.scenery.platform(b, L.cx, L.y, L.rx, L.ry, far.length > 1 ? far[i] : far[0]));
      P.near.forEach(L => this.scenery.platform(b, L.cx, L.y, L.rx, L.ry, this.pov));
    }
    /* 技の絵。wide＝画面いっぱいの技だけを、手前の子の後ろへ描く（前に描くと、手前の子がまるごと隠れる） */
    drawFx(g, wide) {
      const list = this.fxs.filter(x => (x.deep != null) === !!wide);
      if (!list.length || !this.air) return;
      const z = PLACE[this.fmt].fz, c = wide ? this.pit || (this.pit = mkCv(this.air.width, Math.ceil(DEEP / z))) : this.air, q = c.getContext('2d');
      q.setTransform(1, 0, 0, 1, 0, 0); q.globalAlpha = 1; q.globalCompositeOperation = 'source-over'; q.imageSmoothingEnabled = false; q.clearRect(0, 0, c.width, c.height);
      for (const x of list) { q.save(); try { x.fx.draw(q); } catch (e) { x.fx.state = 'dead'; this.oops('技を描く', e); } q.restore(); q.globalAlpha = 1; }
      g.drawImage(c, 0, wide ? -list[0].deep : 0, c.width * z, c.height * z);
    }

    /* 続いとる間ずっと出とる印。能力変化と状態異常。枠の札を読まんでも、体を見れば分かるように */
    aura(g, a) {
      if (a.sink > 0 || a.small > 0) return;
      const L = a.L, b = L.s, t = this.clock, p = this.heart(a);
      let n = 0;
      for (const k in a.buffs) {
        const B = BUFF[k], up = a.buffs[k].d > 0; if (!B || n > 1) continue;
        g.fillStyle = B.col;
        for (let i = 0; i < 4; i++) { const q = (t * 0.7 + i / 4 + n * 0.13) % 1, x = p.x + (hash3(i, a.id + n * 7, 5) - 0.5) * b * 0.95, y = up ? L.y - q * b * 0.85 : L.y - (1 - q) * b * 0.85, z = b * 0.075; g.globalAlpha = 0.85 * Math.sin(q * Math.PI); g.fillRect(x - 0.8, y - z, 1.6, z * 2); g.fillRect(x - 2.2, up ? y - z : y + z - 1.6, 4.4, 1.6); }
        n++;
      }
      g.globalAlpha = 1;
      if (!a.st) return;
      if (a.st.k === 'para') {
        const f = Math.floor(t * 14); if (Math.floor(t * 1.1 + a.id * 0.37) % 2 || f % 14 > 7) return;
        for (let i = 0; i < 2; i++) { let x = p.x + (hash3(i, f, 1) - 0.5) * b * 0.8, y = p.y + (hash3(i, f, 2) - 0.5) * b * 0.8; g.strokeStyle = i ? '#fff6b0' : '#ffd22a'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y); for (let j = 0; j < 3; j++) { x += (hash3(i, f, 3 + j) - 0.5) * b * 0.24; y += b * 0.07; g.lineTo(x, y); } g.stroke(); }
        return;
      }
      for (let i = 0; i < 3; i++) {
        const q = (t * 0.62 + i / 3 + a.id * 0.21) % 1, x = p.x + (hash3(i, a.id, 8) - 0.5) * b * 0.85, y = L.y - 3 - q * b * 0.55, r = b * 0.05 * Math.sin(q * Math.PI);
        if (r < 0.5) continue;
        if (a.st.k === 'burn') { pxDisc(g, x, y, r, '#ff6a1e'); pxDisc(g, x, y + r * 0.3, r * 0.5, '#ffe65a'); g.fillStyle = '#ff6a1e'; g.fillRect(x - r * 0.25, y - r * 1.8, r * 0.5, r); }
        else { pxDisc(g, x, y, r, a.st.k === 'toxic' ? '#8a2ac0' : '#c06ae8'); g.fillStyle = '#ffe8ff'; g.fillRect(x - r * 0.5, y - r * 0.5, 1, 1); }
      }
    }

    /* 命令中の子の足元。矢印は pointers() */
    foot(g, a) {
      const L = a.L, t = this.clock, r = L.rx * 0.74;
      g.save(); g.translate(L.cx, L.y - 1); g.scale(1, L.ry / L.rx * 1.15); g.lineWidth = 3.4; g.globalAlpha = 0.85 + 0.15 * Math.sin(t * 6);
      for (const [c, w] of [[NAVY, 6], [GOLD, 3]]) { g.strokeStyle = c; g.lineWidth = w; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(0, 0, r, t * 0.9 + i * TAU / 4, t * 0.9 + i * TAU / 4 + 1.0); g.stroke(); } }
      g.restore();
    }
    /* 今の技に狙われとる子の足もと。輪がぎゅっと閉じて、当たるまで光っとる。色は撃つ側の陣営の色 */
    locked(g, a) {
      const L = a.L, m = a.mark, q = 1 + 1.1 * (1 - out3(m.t / 0.18)), r = L.rx * 0.92 * q;
      g.save(); g.translate(L.cx, L.y - 1); g.scale(1, L.ry / L.rx * 1.1); g.globalAlpha = Math.min(1, m.t / 0.08);
      for (const [c, w] of [[NAVY, 7.5], ['#ffffff', 4.6], [m.col, 3]]) { g.strokeStyle = c; g.lineWidth = w; for (let i = 0; i < 4; i++) { const an = i * TAU / 4 + 0.42 - m.t * 1.1; g.beginPath(); g.arc(0, 0, r, an, an + 0.74); g.stroke(); } }
      g.restore();
    }
    /* 命令中の矢印と、狙いの照準。情報の枠より上に描く（枠にかくれたら印の意味がない） */
    pointers(g, row) {
      const t = this.clock;
      const arrow = (x, y, s, c) => { poly(g, [[x - s - 1.6, y - s - 1.4], [x + s + 1.6, y - s - 1.4], [x, y + s * 0.7 + 1.8]], NAVY); poly(g, [[x - s, y - s], [x + s, y - s], [x, y + s * 0.7]], c); };
      if (!this.cand) {
        for (const a of row) if (this.marks.includes(a.id)) { const p = this.proj(this.heart(a).x, this.crownY(a)), low = this.fmt === 'single' ? 14 : a.near ? 14 : 50; arrow(p.x, Math.max(low, p.y - 6 + Math.sin(t * 5) * 2.4), 6.5, GOLD); }
        return;
      }
      for (const a of row) {
        if (!this.cand.set.has(a.id)) continue;
        const b = a.body, hot = this.cand.hot === a.id, c = this.proj(b.x + b.w / 2, b.y + b.h / 2), q = hot ? 3 : 5 + Math.sin(t * 5) * 2.6, hw = Math.max(24, b.w / 2) + q, hh = Math.max(24, b.h / 2) + q, x0 = Math.max(3, c.x - hw), x1 = Math.min(W - 3, c.x + hw), y0 = Math.max(this.fmt === 'single' || a.near ? 3 : 44, c.y - hh), y1 = Math.min(H - 3, c.y + hh), l = 11;
        for (const [col, w] of [[NAVY, 5.4], [hot ? '#ffffff' : GOLD, 2.8]]) {
          g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'square';
          for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) { g.beginPath(); g.moveTo(x + dx * l, y); g.lineTo(x, y); g.lineTo(x, y + dy * l); g.stroke(); }
        }
        const p = this.proj(this.heart(a).x, this.heart(a).y), r = 9;
        g.globalAlpha = 0.9; for (const [col, w] of [[NAVY, 4], [hot ? '#ffffff' : GOLD, 2]]) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); for (let i = 0; i < 4; i++) { const n = i * TAU / 4 + t * 1.4; g.moveTo(p.x + Math.cos(n) * (r - 4), p.y + Math.sin(n) * (r - 4)); g.lineTo(p.x + Math.cos(n) * (r + 4), p.y + Math.sin(n) * (r + 4)); } g.stroke(); } g.globalAlpha = 1;
      }
    }
    get tags() { return this.pack && (this.pack.sides.length > 2 || this.pack.fmt === 'tag'); }
    /* 誰の子か。何人も居る形の時だけ、足元に持ち主の名前を出す */
    owners(g, row) {
      for (const a of row) {
        const s = this.pack.seats[a.seat], name = s && s.name; if (!name || a.sink > 0) continue;
        const S = SIDE[a.side] || SIDE[0], L = a.L, q = this.proj(L.cx, L.y + (a.near ? 7 : 9)), p = { x: q.x, y: Math.min(H - 7.5, q.y) }, w = Math.min(L.rx * 2 + 8, this.ink.width(name, 10) + 10);
        g.globalAlpha = 0.86; g.fillStyle = NAVY; g.fillRect(p.x - w / 2, p.y - 6.5, w, 13); g.fillStyle = S.col; g.fillRect(p.x - w / 2, p.y - 6.5, 3, 13); g.globalAlpha = 1;
        this.ink.put(g, name, p.x + 1.5, p.y + 0.2, 10, { fill: S.soft, edge: NAVY, w: 0.8 }, { max: w - 6 });
      }
    }

    /* ---- 情報の枠 ----
       字と印は中身が変わった時だけ自分の下絵に焼く。毎こま描くのは体力の棒と数字だけ */
    card(g, a) {
      const c = a.card, [x, y, w, h] = a.L.box, u = out3(c.u), lit = this.lead === a, marked = this.marks.includes(a.id), aim = this.cand ? (this.cand.set.has(a.id) ? 2 : 1) : 0;
      const cats = this.cats(a), om = this.omens.filter(o => o.side === a.side && o.slot === a.slot).reduce((m, o) => Math.min(m, Math.max(1, o.at - (this.turnNo || 0) + 1)), 99);
      const key = [a.name, a.side, a.near, a.hid, w, h, this.k, this.ink.ver, a.st ? a.st.k : '', a.trap > 0, om, cats.join(''), Object.keys(a.buffs).map(k => k + (a.buffs[k].d > 0 ? '+' : '-')).join(), lit || marked || aim === 2].join('|');
      if (c.key !== key) { this.cardArt(a, c, w, h, cats, om, lit || marked || aim === 2); c.key = key; }      // 印は焼けてから。先に付けると、1回しくじった枠が二度と出てこん
      /* やられた枠は、いっしょに揺れて赤く光る。2体並んだ時に、どっちが受けたかを枠の側でも分からせる */
      const pang = a.pang, jig = pang > 0.4 && !this.calm ? Math.sin(this.clock * 85) * 2.6 * pang : 0;
      const ox = (1 - u) * (a.near ? 40 : 0) + jig, oy = (1 - u) * (a.near ? 0 : -30), X = x + ox, Y = y + oy;
      g.globalAlpha = u;
      g.drawImage(c.cv, X, Y, w, h);
      const rim = (col, al, lw) => { g.globalAlpha = u * al; g.strokeStyle = col; g.lineWidth = lw; g.strokeRect(X + lw / 2, Y + lw / 2, w - 1.6 - lw, h - 1.6 - lw); g.globalAlpha = u; };
      if (aim === 2) rim('#ffffff', 0.5 + 0.5 * Math.sin(this.clock * 6), 1.4);
      if (a.mark) rim(a.mark.col, 0.55 + 0.45 * Math.sin(a.mark.t * 22), 2.6);
      /* 体力の棒。白＝今の一撃で減った分 */
      const B = c.bar, bw = B.w, m = Math.max(1, a.max), r = clamp(a.bar / m, 0, 1), q = clamp(a.tail / m, 0, 1), z = clamp(a.hp / m, 0, 1), C = hpCols(r), bx = X + B.x, by = Y + B.y, px = v => (v > 0 ? Math.max(1.2, bw * v) : 0);
      if (q > r) { g.fillStyle = '#ffffff'; g.fillRect(bx, by, px(q), B.h); }
      if (z > r) { g.fillStyle = '#d4ffe0'; g.fillRect(bx, by, px(z), B.h); }
      g.fillStyle = C[0]; g.fillRect(bx, by, px(r), B.h); g.fillStyle = C[1]; g.fillRect(bx, by, px(r), B.h * 0.42);
      if (r > 0 && r <= 0.2 && Math.sin(this.clock * 9) > 0.2) { g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(bx, by, px(r), B.h); }
      if (a.near && !a.hid) this.digits(g, Math.round(a.bar) + '/' + a.max, X + w - 7, Y + B.ny, B.np, r <= 0.2 ? '#c42a20' : '#20242e');      // 実数は自分の子だけ。相手の子は棒しか見えん決まり
      if (pang > 0.02) rim('#ff2f22', Math.min(1, pang * 1.5), 2.6);
      const dusk = aim === 1 ? 0.55 : a.shy * 0.38; if (dusk > 0.01) { g.globalAlpha = u * dusk; g.fillStyle = '#060a1c'; g.fillRect(X, Y, w - 1.6, h - 1.6); }      // 関係ない子の枠は沈める。透かすと後ろの観客と混ざって汚い
      g.globalAlpha = 1;
    }
    /* 右づめの数字。字は1つずつ使い回す（体力が動く間、毎こま新しい字を焼かんで済む） */
    digits(g, s, x, y, px, col) { const st = { fill: col, edge: null, w: 0 }; for (let i = s.length - 1; i >= 0; i--) { const w = this.ink.width(s[i], px); this.ink.put(g, s[i], x - w / 2, y, px, st); x -= w; } }
    cardArt(a, c, w, h, cats, om, lit) {
      const k = this.k, W1 = Math.ceil(w * k), H1 = Math.ceil(h * k);
      if (!c.cv || c.cv.width !== W1 || c.cv.height !== H1) c.cv = mkCv(W1, H1);
      const g = c.cv.getContext('2d'), S = SIDE[a.side] || SIDE[0], big = h >= 44, slim = w < 100, I = this.ink, e = w - 1.6, f = h - 1.6;
      g.setTransform(k, 0, 0, k, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, w, h);
      g.fillStyle = 'rgba(8,12,28,.5)'; g.fillRect(2.4, 2.4, w - 2.4, h - 2.4);
      panel(g, 0, 0, e, f, '#f4f2e4', lit ? '#e8940a' : '#2f3648', lit ? 2 : 1.6);
      const L = lit ? 2 : 1.6; g.fillStyle = S.col; g.fillRect(L, L + 1.4, 5, f - L * 2 - 2.8); g.fillStyle = S.dark; g.fillRect(L + 5, L, 1, f - L * 2);
      const ny = big ? 11.2 : 9.3, np = big ? 13 : slim ? 10.5 : 11.5, bp = big ? 11.5 : 10, x0 = 11, room = w - x0 - 7 - (a.near && !a.hid ? this.ink.width('888/888', bp) + 5 : 0);
      I.put(g, a.name, x0 - 1, ny, np, 'ink', { a: 0, max: room });
      const by = big ? 20.2 : 16.6, bh = big ? 6.8 : 5.6; g.fillStyle = '#4a5162'; g.fillRect(x0 - 1.4, by - 1.4, w - x0 - 5.8, bh + 2.8); g.fillStyle = '#7d8496'; g.fillRect(x0, by, w - x0 - 8.6, bh);
      c.bar = { x: x0, y: by, w: w - x0 - 8.6, h: bh, ny: ny + 0.4, np: bp };

      /* 分類の札：明るい＝いま撃てる／暗い＋斜線＝間があく／「？」＝まだ見とらん技がある／点＝持っとらん */
      const s = big ? 16 : slim ? 12.4 : 13.2, cy = big ? 37.8 : 30.5; let x = x0 + s / 2 - 1.2;
      CATS.forEach((n, i) => {
        const m = cats[i], col = RANGE_COL[n], l = x - s / 2, t = cy - s / 2;
        if (m === 2) { g.fillStyle = mix(col, '#000000', 0.5); g.fillRect(l, t, s, s); g.fillStyle = mix(col, '#000000', 0.12); g.fillRect(l + 1, t + 1, s - 2, s - 2); I.put(g, RANGE_ICON[n], x, cy + 0.2, s - 2.2, { fill: '#ffffff', edge: mix(col, '#000000', 0.6), w: 0.9 }); }
        else if (m === 1) { g.fillStyle = '#3a4052'; g.fillRect(l, t, s, s); g.fillStyle = '#6a7186'; g.fillRect(l + 1, t + 1, s - 2, s - 2); I.put(g, RANGE_ICON[n], x, cy + 0.2, s - 2.2, { fill: '#c4cadb', edge: '#3a4052', w: 0.8 }); g.strokeStyle = '#1c2130'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(l + 1, t + s - 1); g.lineTo(l + s - 1, t + 1); g.stroke(); }
        else if (m === 3) { g.fillStyle = mix(col, '#8a90a0', 0.45); g.fillRect(l, t, s, s); g.fillStyle = '#f4f2e4'; g.fillRect(l + 1.2, t + 1.2, s - 2.4, s - 2.4); I.put(g, '？', x, cy + 0.2, s - 2.6, { fill: mix(col, '#20242e', 0.55), edge: null, w: 0 }); }
        else { g.fillStyle = '#c9c7ba'; g.fillRect(x - 1.2, cy - 1.2, 2.4, 2.4); }
        x += s + (slim ? 0.9 : 1.4);
      });
      x += slim ? 0.8 : 1.6;
      const seal = (ch, col, more) => { const wd = s + (more ? 6 : 0); if (x - s / 2 + wd > w - 5) return; g.fillStyle = mix(col, '#000000', 0.55); g.fillRect(x - s / 2, cy - s / 2, wd, s); g.fillStyle = col; g.fillRect(x - s / 2 + 1, cy - s / 2 + 1, wd - 2, s - 2); I.put(g, ch, x, cy + 0.2, s - 2, { fill: '#ffffff', edge: mix(col, '#000000', 0.6), w: 1 }); if (more) I.put(g, more, x + s / 2 + 1.4, cy + 0.2, s - 3, { fill: '#ffffff', edge: mix(col, '#000000', 0.6), w: 1 }); x += wd + 1.6; };
      if (a.st) seal(STATUS[a.st.k].icon, STATUS[a.st.k].col);
      if (om < 99) seal('予', '#8a4ad8', slim ? '' : String(om));
      if (a.trap > 0) seal('渦', '#2a8ac8');
      const list = Object.keys(a.buffs).filter(n => BUFF[n]), tri = (tx, up, col, z) => poly(g, up ? [[tx - z, cy + z * 0.8], [tx + z, cy + z * 0.8], [tx, cy - z]] : [[tx - z, cy - z * 0.8], [tx + z, cy - z * 0.8], [tx, cy + z]], col);
      if (slim) { const up = list.some(n => a.buffs[n].d > 0), dn = list.some(n => a.buffs[n].d < 0), tx = w - 7.6; if (up) poly(g, [[tx - 3.4, cy - 1], [tx + 3.4, cy - 1], [tx, cy - 6.4]], '#e0402a'); if (dn) poly(g, [[tx - 3.4, cy + 1], [tx + 3.4, cy + 1], [tx, cy + 6.4]], '#3070d8'); return; }      // 幅が無い枠では、上がった・下がったの印を縦に積む
      x -= s / 2;
      for (const n of list) { const B = BUFF[n], up = a.buffs[n].d > 0, wd = s + 5; if (x + wd > w - 4) { I.put(g, '…', x + 3, cy, 9, 'ink'); break; } I.put(g, B.ch, x + s / 2 - 1, cy + 0.2, s - 2, { fill: B.col, edge: null, w: 0 }); tri(x + s + 1, up, B.col, 3); x += wd; }
    }

    /* ---- 会話の枠 ---- */
    drawBox(g) {
      const B = this.box, y0 = H;
      g.fillStyle = '#0a0f20'; g.fillRect(0, y0, W, FULL - y0); g.fillStyle = '#26304f'; g.fillRect(0, y0, W, 1.4);
      panel(g, 6, 221, W - 12, 62, '#f7f5e8', '#2b3040', 3); g.strokeStyle = '#8b93a8'; g.lineWidth = 1; g.strokeRect(11.5, 226.5, W - 23, 51);
      let n = B.n; const two = B.rows.length > 1;
      B.rows.forEach((r, i) => {
        const len = r.s.length, m = Math.min(len, Math.floor(n + 0.001)); n -= len;
        if (m <= 0) return;
        const y = two ? 241 + i * 22 : 252, x = r.cat ? 38 : 19;
        if (r.cat) this.chip(g, 27, y, 15, r.cat, 2);
        const o = this.ink.get(r.s, 16, 'ink'), w = m >= len ? o.w : Math.min(o.w, this.ink.width(r.s.slice(0, m), 16) + 1), k = this.k;
        g.drawImage(o.cv, 0, 0, Math.max(1, Math.round(w * k)), o.cv.height, x, Math.round((y - o.h / 2) * k) / k, Math.max(1, Math.round(w * k)) / k, o.h);
      });
      if (this.fast && this.job && this.clock * 4 % 2 < 1.4) this.ink.put(g, '▶▶', W - 24, 272, 10, { fill: '#8b93a8', edge: null, w: 0 });
    }

    /* いま見えとる姿を数字で返す（検査用。view と突き合わせる） */
    snapshot() {
      return this.actors.map(a => ({ m: a.id, slot: a.slot, dead: a.dead, hp: a.hp, bar: a.bar, tail: a.tail, max: a.max, st: a.st ? a.st.k : null, stT: a.st ? a.st.t : 0, buffs: JSON.parse(JSON.stringify(a.buffs)), trap: a.trap, cd: a.cd.slice(), cats: this.cats(a), hid: !!a.hid, name: a.name, masked: a.masked, anim: a.anim, seen: a.on && !!a.L,
        still: a.run === 0 && a.hop === 0 && a.sink === 0 && a.small === 0 && a.white === 0 && !a.aim && !a.shift && !a.flip && a.beam === 0 }));
    }
  }

  return StStage;
})();

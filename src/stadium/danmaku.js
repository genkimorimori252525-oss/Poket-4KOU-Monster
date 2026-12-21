/* ============================================================
   四皇スタジアム：弾幕（StDanmaku）と、ひとりの時のにぎやかし（StAudience）
   約束は docs/設計_四皇スタジアム.md §5.6

   戦っとらん人のコメントを、ニコニコと同じ手ざわりで戦闘の絵の上へ流す。
   - 流れるコメントは、長さに関係なく4秒で渡りきる（＝長いほど速い）
   - 上から順に「空いとる高さ」を探す。どこも空いとらんかったら重ねる（弾幕）
   - 1コメント＝1枚の絵に焼いとく。毎フレーム文字を描いたら、140個でスマホが止まる
   - 時計は update(dt) だけ。setTimeout で消したら、止めとる画面でも勝手に消えていく
   ============================================================ */
const StDanmaku = (() => {

  const FONT = '"Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans JP","IPAPGothic",sans-serif';
  const FLOW = 4, STAY = 3;                  // 秒。流れるコメント／止まるコメント
  const CAP = 140, WAIT_CAP = 240;           // 画面に出す上限／出番待ちの上限
  const NPC_CAP = 24;                        // そのうち、にぎやかしの席（出番待ちも数える）
  const CHARS = 75, ROWS = 3, NAME_CHARS = 12;
  const NPC_SIZE = 0.86, NPC_ALPHA = 0.75;   // にぎやかしは一歩さがる（主役は本物の人の声）

  /* ここから下は「文字の大きさ＝1」とした寸法 */
  const LINE = 1.25;                         // 行の高さ。画面の高さ÷9 が、ちょうど「ふつう」の1段になる
  const GAP = 0.4;                           // 同じ段で前のコメントと空ける幅
  const EDGE = 0.13;                         // ふちの太さ（外に見えるのは半分）
  const PAD = 0.14, OWN_PAD = 0.28;
  const NAME = 0.52, NAME_GAP = 0.22;
  const BASE = 0.37;                         // 行のまん中から字の足もとまで。漢字の中心が行の中心に来る
  const INK = EDGE / 2 + 0.02, SPILL = 0.8;  // 字の外にふちが要る分／はみ出しを許す上限

  const EPS = 0.5;                           // 1段のとなり合わせを「かぶり」と数えんための遊び（px）
  const BM_W = 4096, BM_AREA = 1.6e6;        // 焼く絵の上限。古いスマホは 4096px より横長の絵を持てん
  const FUEL = 30;                           // 1コマで焼く文字数。いっぺんに焼くと絵が一瞬つっかかる
  const KEEP = 24;                           // 使い終わった絵を取っとく枚数（8888 は何べんでも来る）

  /* ---------- コマンドと色（ニコニコと同じ綴り） ---------- */
  const COLORS = [
    { id: 'white',  label: '白',       col: '#ffffff' }, { id: 'red',    label: '赤',       col: '#ff0000' },
    { id: 'pink',   label: 'ピンク',   col: '#ff8080' }, { id: 'orange', label: 'オレンジ', col: '#ffc000' },
    { id: 'yellow', label: '黄',       col: '#ffff00' }, { id: 'green',  label: '緑',       col: '#00ff00' },
    { id: 'cyan',   label: '水色',     col: '#00ffff' }, { id: 'blue',   label: '青',       col: '#0000ff' },
    { id: 'purple', label: '紫',       col: '#c000ff' }, { id: 'black',  label: '黒',       col: '#000000' },
    /* more: 本家のプレミアム色。せまい画面では畳んでよい */
    { id: 'white2',         label: 'きなり',     col: '#cccc99', more: true }, { id: 'truered',      label: '真紅',       col: '#cc0033', more: true },
    { id: 'passionorange',  label: '朱色',       col: '#ff6600', more: true }, { id: 'madyellow',    label: 'からし',     col: '#999900', more: true },
    { id: 'elementalgreen', label: 'エメラルド', col: '#00cc66', more: true }, { id: 'marineblue',   label: '海の青',     col: '#3399ff', more: true },
    { id: 'nobleviolet',    label: 'すみれ',     col: '#6633cc', more: true }
  ];
  /* ただの {} で引くと「constructor」と打っただけで何か返ってくるけん Map */
  const CMD = new Map([
    ['ue', ['pos', 'top']], ['shita', ['pos', 'bottom']], ['naka', ['pos', 'flow']],
    ['big', ['size', 'l']], ['medium', ['size', 'm']], ['small', ['size', 's']],
    ['red2', ['color', '#cc0033']], ['orange2', ['color', '#ff6600']], ['yellow2', ['color', '#999900']],
    ['green2', ['color', '#00cc66']], ['blue2', ['color', '#3399ff']], ['purple2', ['color', '#6633cc']],
    ['niconicowhite', ['color', '#cccc99']]
  ].concat(COLORS.map(c => [c.id, ['color', c.col]])));

  /* ワンタップの反応。文字を打つひまが無い瞬間に使うもんやけん、短くて強い言葉だけ */
  const S = (k, label, text, color, size, pos) => ({ k, label, c: { text, color, size: size || 'm', pos: pos || 'flow' } });
  const STAMPS = [
    S('clap',  '8888',       '8888888',        '#ffffff'),
    S('uoo',   'うおおお',   'うおおおお',     '#ffc000', 'l'),
    S('kita',  'きたああ',   'きたああああ',   '#ffff00', 'l'),
    S('www',   'ｗｗｗ',     'ｗｗｗｗｗ',     '#ffffff'),
    S('go',    'いけえええ', 'いけええええ',   '#ff6600', 'l'),
    S('dodge', 'かわせー！', 'かわせー！',     '#00ffff'),
    S('hold',  '耐えろー！', '耐えろー！',     '#ffff00'),
    S('still', 'まだいける', 'まだいける！',   '#00ff00'),
    S('umai',  'うますぎる', 'うますぎる',     '#ff8080'),
    S('yabai', 'やばい',     'やばいやばい',   '#ff0000'),
    S('eh',    'えっ',       'えっ',           '#ffffff', 's'),
    S('kami',  '神',         '神',             '#ffff00', 'l'),
    S('cute',  'かわいい',   'かわいい',       '#ff8080'),
    S('doki',  'ドキドキ',   'ﾄﾞｷﾄﾞｷ…',        '#ff8080', 's'),
    S('gg',    'GG',         'GG',             '#ffff00', 'm', 'top'),
    S('otsu',  'おつ！',     'おつかれさま！', '#ffffff', 'm', 'bottom')
  ];

  /* ---------- 文字の消毒 ----------
     見えん文字・文字の向きをひっくり返す文字は捨てる（後ろの表示まで巻きこまれるけん）。
     上下に伸びる飾りは2つまで（「あ゙」は残す）。改行は2つまで＝3行のAAは通す */
  function clean(s, max, rows) {
    max = max || CHARS; rows = rows || ROWS;
    s = String(s == null ? '' : s).slice(0, max * 40).normalize('NFC')
      .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n').replace(/\t/g, ' ')
      .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/gu, ch => (ch === '\n' || ch === '\u200d' ? ch : ''))
      .replace(/[\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180d\u3164\uffa0]/g, '')
      .replace(/\u200d{2,}/g, '\u200d')
      .replace(/(\p{M}{2})\p{M}+/gu, '$1');
    let L = s.split('\n').map(l => l.replace(/[\s\u2800]+$/, ''));
    while (L.length && !L[0]) L.shift();
    while (L.length && !L[L.length - 1]) L.pop();
    if (L.length > rows) L = L.slice(0, rows - 1).concat(L.slice(rows - 1).filter(Boolean).map(l => l.trim()).join(' '));
    s = L.length === 1 ? L[0].trim() : L.join('\n');
    s = Array.from(s).slice(0, max).join('').replace(/[\s\u200d]+$/, '');
    return /[^\s\u2800\u200d\p{M}]/u.test(s) ? s : '';
  }

  /* 「ue red big うおおお」。base は画面の色えらび等で選んである分（コマンドが勝つ）。
     全部がコマンドやったら、それは文字として打ったもんとみなす（「red」と言いたい人もおる） */
  function parse(input, base) {
    base = base || {};
    const src = String(input == null ? '' : input), got = {};
    let rest = src.replace(/^[ \u3000\u00a0\t\n]+/, '');
    for (;;) {
      const t = /^([^ \u3000\u00a0\t\n]+)([ \u3000\u00a0\t]*)/.exec(rest);
      if (!t) break;
      const w = t[1].normalize('NFKC').toLowerCase();          // 全角で「ｕｅ」と打っても通す
      const c = /^#[0-9a-f]{6}$/.test(w) ? ['color', w] : CMD.get(w);
      if (!c || got[c[0]]) break;                              // 同じ種類の2つめからは本文
      if (!clean(rest.slice(t[0].length))) { rest = src; for (const k in got) delete got[k]; break; }
      got[c[0]] = c[1];
      rest = rest.slice(t[0].length);
    }
    return { text: clean(rest), color: got.color || base.color || undefined, size: got.size || base.size || 'm', pos: got.pos || base.pos || 'flow' };
  }

  /* 同じスタンプを連打しても、伸ばすところの長さが毎回ちがう。
     同じ長さやと全部同じ速さで並んで、機械が流しとるように見えるけん */
  function stamp(k, n) {
    const s = STAMPS.find(x => x.k === k);
    if (!s) return null;
    const text = s.c.text.replace(/(.)\1{2,}/u, (m, ch) => ch.repeat(Math.max(3, m.length - 2 + Math.floor(hash3(n | 0, m.length, 31) * 7))));
    return Object.assign({ kind: 'stamp' }, s.c, { text });
  }

  /* ---------- 焼く ---------- */
  let ruler = null;                                            // 寸法を測るだけの画用紙
  function sizeOf(s) {                                         // 文字の大きさを1とした、送り幅 w と、墨の付くところ（左 l・右 r・上 a・下 d）
    if (!ruler) ruler = mkCv(1, 1).getContext('2d');
    ruler.font = 'bold 100px ' + FONT;                         // 毎回入れる。スマホで裏に回ると画用紙が初期化されて、10pxに戻っとることがある
    const m = ruler.measureText(s), v = k => (m[k] || 0) / 100;
    return { w: m.width / 100, l: v('actualBoundingBoxLeft'), r: v('actualBoundingBoxRight'), a: v('actualBoundingBoxAscent'), d: v('actualBoundingBoxDescent') };
  }
  /* 黒い字に黒いふちやと読めん。ほぼ黒の時だけ白でふちどる（青や紫は本家どおり黒ふち） */
  const nearBlack = col => Math.max.apply(null, hexRGB(col)) < 84;

  function paint(c, res) {
    const f = c.f, cv = mkCv(Math.max(1, Math.ceil(c.bw * res)), Math.max(1, Math.ceil(c.bh * res))), g = cv.getContext('2d');
    g.scale(cv.width / c.bw, cv.height / c.bh);
    g.translate(c.ox, c.oy);
    g.textBaseline = 'alphabetic'; g.lineJoin = 'round'; g.lineCap = 'round';
    /* room＝使ってよい幅。端末によっては1文字の幅が整数に丸められて、75文字も並ぶと測った幅をはみ出す。
       はみ出す時だけ縮めてもらう（そのままやと右端の字が切れる） */
    const write = (s, x, y, size, col, room) => {
      g.font = 'bold ' + size + 'px ' + FONT;
      g.lineWidth = Math.max(1.6, size * EDGE);
      g.strokeStyle = nearBlack(col) ? 'rgba(255,255,255,.92)' : 'rgba(0,0,0,.86)';
      g.strokeText(s, x, y, room);
      g.fillStyle = col; g.fillText(s, x, y, room);
    };
    const base = i => ((i + 0.5) * LINE + BASE) * f;
    let x = (c.own ? OWN_PAD : PAD) * f;
    if (c.name) { write(c.name, x, base(0) - 0.07 * f, f * NAME, c.ncol, (c.nem + NAME_GAP * 0.6) * f); x += (c.nem + NAME_GAP) * f; }
    c.rows.forEach((s, i) => write(s, x, base(i), f, c.col, (c.ems[i] + PAD * 0.6) * f));
    if (c.own) {                                               // 自分のコメントは黄色い枠（本家の作法）
      const lw = Math.max(1, f * 0.055);
      g.lineJoin = 'miter'; g.lineWidth = lw; g.strokeStyle = '#ffff00';
      g.strokeRect(lw / 2, lw / 2, c.w - lw, c.h - lw);
    }
    return cv;
  }

  class StDanmaku {
    constructor(canvas) {
      this.cv = canvas;
      this.g = canvas.getContext('2d');
      canvas.style.pointerEvents = 'none';                     // 下の戦闘画面を押せんくなったら困る
      canvas.style.imageRendering = 'auto';                    // この画面の canvas はドット絵用に全部「くっきり」指定。字まで効くと、端数の倍率で線が欠ける
      this.W = 0; this.H = 0; this.dpr = 1;
      this.list = [];                                          // 出とるコメント。重なり順（後ろほど手前）
      this.wait = [];                                          // 出番待ち
      this.cache = new Map(); this._idle = 0;
      this._seq = 0; this._todo = false; this._blank = true;
      this._scale = 1; this._npc = true;
      this.enabled = true; this.opacity = 1; this.showName = false; this.npcMax = NPC_CAP;
      /* 流したくない帯（高さに対する割合）。メッセージ欄まで覆う置き方をした時に使う */
      this.inset = { top: 0, bottom: 0 };
      this.resize();
    }

    get count() { return this.list.length; }
    get scale() { return this._scale; }
    set scale(v) { v = Math.max(0.4, Math.min(2.5, +v || 1)); if (v !== this._scale) { this._scale = v; this._relay(1); } }
    get showNpc() { return this._npc; }
    set showNpc(v) {
      this._npc = !!v;
      if (!v) { this._drop(c => c.kind === 'npc'); this.wait = this.wait.filter(w => w.c.kind !== 'npc'); }
    }

    resize() {
      const cv = this.cv, W = cv.clientWidth, H = cv.clientHeight;
      if (!W || !H) return;                                    // 隠れとる間は触らん。出てきた時に合わせる
      const d = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      /* 置き場所はよく 219.4px みたいな半端になる。clientHeight は丸めた数やけん、それで作ると出す時に伸び縮みして字がにじむ */
      const R = cv.getBoundingClientRect(), px = (real, n) => Math.round((Math.abs(real - n) < 1 ? real : n) * d);
      const pw = px(R.width, W), ph = px(R.height, H);
      if (W === this.W && H === this.H && d === this.dpr && pw === cv.width && ph === cv.height) return;
      cv.width = pw; cv.height = ph;
      if (Math.abs(cv.clientWidth - W) > 2 || Math.abs(cv.clientHeight - H) > 2) {
        cv.style.width = W + 'px'; cv.style.height = H + 'px'; // CSSで大きさが決まっとらんと、実画素を増やした途端に見た目まで膨らむ
      }
      const k = this.H ? H / this.H : 1;
      this.W = W; this.H = H; this.dpr = d; this._blank = true;
      this._relay(k);
      this.draw();                                             // 大きさを変えた瞬間にキャンバスは真っ白になる。次のコマまで待つとチラつく
    }

    /* after 秒たってから出す（省けばすぐ）。StAudience の {after,c} をそのまま渡せる */
    push(c, after) {
      if (!c) return false;
      const npc = c.kind === 'npc';
      if (npc && !this._npc) return false;
      /* 裏に回っとる間は時計が止まっとる。溜めると、戻った瞬間に何分も前のコメントが津波で来る */
      if (typeof document !== 'undefined' && document.hidden) return false;
      if (npc && !this._seat()) return false;
      if (after > 0) {
        if (this.wait.length >= WAIT_CAP) {                    // 満員。譲るのはにぎやかしから
          if (npc) return false;
          this.wait.splice(Math.max(0, this.wait.findIndex(w => w.c.kind === 'npc')), 1);
        }
        this.wait.push({ left: +after, c });
        return true;
      }
      const text = clean(c.text);
      if (!text) return false;
      if (!this.W) this.resize();
      if (!this.W) return false;
      if (!this._room(npc)) return false;

      const pos = c.pos === 'top' || c.pos === 'bottom' ? c.pos : 'flow';
      const side = StCfg.SIDE[c.side], name = this.showName ? clean(c.name, NAME_CHARS, 1) : '';
      const o = {
        seq: ++this._seq, text, rows: text.split('\n'), pos, own: !!c.own, name,
        kind: npc ? 'npc' : c.kind === 'stamp' ? 'stamp' : 'say',
        col: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color.toLowerCase() : '#ffffff',
        ncol: side ? side.soft : '#d8e0ec',
        k: (c.size === 's' ? 0.68 : c.size === 'l' ? 1.55 : 1) * (npc ? NPC_SIZE : 1),
        t: 0, dur: pos === 'flow' ? FLOW : STAY, y: 0, over: false, bm: null, stale: false
      };
      const size = o.rows.map(sizeOf), pad = o.own ? OWN_PAD : PAD;
      o.nem = name ? sizeOf(name).w * NAME : 0; o.ems = size.map(m => m.w);
      o.em = Math.max.apply(null, o.ems) + (name ? o.nem + NAME_GAP : 0) + 2 * pad;
      o.sp = this._spill(o, size, pad + (name ? o.nem + NAME_GAP : 0));
      o.z = (o.own ? 4 : npc ? 0 : 2) + (pos === 'flow' ? 0 : 1);
      this._fit(o); this._place(o, npc);
      /* 本家は、止まる声と流れる声が重なっても気にせん。ただ、にぎやかしどうしで読めんくなるのは損なだけやけん、置けん時は流れる側へ回す */
      if (npc && pos !== 'flow' && this.list.some(c => c.pos === 'flow' && this._touch(c, o) && this._cross(c, o))) {
        o.pos = 'flow'; o.dur = FLOW; o.z--; this._fit(o); this._place(o, true);
      }
      this._insert(o);
      this._todo = true;
      return true;
    }

    clear() { this.wait = []; this._drop(() => true); this._sweep(0); this.draw(); }

    update(dt) {
      dt = dt > 0 ? dt : 0;
      if (!this.W) this.resize();
      if (this.wait.length) {
        const due = [];
        for (const w of this.wait) if ((w.left -= dt) <= 0) due.push(w);
        if (due.length) {
          this.wait = this.wait.filter(w => w.left > 0);
          due.sort((a, b) => a.left - b.left).forEach(w => this.push(w.c));
        }
      }
      let old = false;
      for (const c of this.list) {
        /* 焼けるまでは画面の外で待たせる。先に動かすと、途中からパッと現れる */
        if (c.t > 0 || c.bm || !this.enabled) c.t += dt;
        if (c.t >= c.dur) old = true;
      }
      if (old) this._drop(c => c.t >= c.dur);
      if (this._todo && this.enabled) this._bakeSome();
    }

    draw() {
      const g = this.g, cv = this.cv, on = this.enabled && this.opacity > 0 && this.list.length > 0;
      if (!on && this._blank) return;                          // 何も出とらん時は1画素も触らん
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.clearRect(0, 0, cv.width, cv.height);
      this._blank = !on;
      if (!on) return;
      const d = this.dpr, W = cv.width, full = Math.min(1, this.opacity);
      /* 整数の画素に寄せるとくっきりするし軽い。ただ、せまい画面は1コマに2画素ほどしか進まんけん、寄せるとカクついて見える */
      const snap = W >= 720;
      let alpha = 1;
      for (const c of this.list) {
        const b = c.bm;
        if (!b) continue;
        let x = (this._x(c) - c.ox) * d;
        if (x >= W || x + c.bw * d <= 0) continue;
        const a = c.kind === 'npc' ? full * NPC_ALPHA : full;
        if (a !== alpha) g.globalAlpha = alpha = a;
        if (snap) x = Math.round(x);
        const y = Math.round((c.y - c.oy) * d);
        if (b.res === d && !c.stale) g.drawImage(b.cv, x, y); else g.drawImage(b.cv, x, y, c.bw * d, c.bh * d);
      }
    }

    /* 検査用。lane は「上から（bottom は下から）何段目か」。重ねて出した分は -1 */
    rects() {
      const tops = {};
      for (const p of ['flow', 'top', 'bottom']) {
        tops[p] = [...new Set(this.list.filter(c => c.pos === p && !c.over).map(c => Math.round(this._from(c))))].sort((a, b) => a - b);
      }
      return this.list.map(c => ({
        x: this._x(c), y: c.y, w: c.w, h: c.h, lane: c.over ? -1 : tops[c.pos].indexOf(Math.round(this._from(c))),
        kind: c.kind, pos: c.pos, own: c.own, over: c.over, text: c.text, font: c.f, t: c.t, seq: c.seq, ready: !!c.bm && !c.stale
      }));
    }

    /* ---------- 中身 ---------- */
    /* 大きさを決める。全部「文字の大きさ」に比例するけん、1つ掛けるだけで済む */
    _fit(c) {
      let f = Math.max(15, this.H / 9 / LINE) * this._scale * c.k;
      f = Math.min(f, this.H * 0.5 / (c.rows.length * LINE));  // 3行の大文字でも、画面の半分は残す
      if (c.pos !== 'flow') f = Math.min(f, this.W * 0.96 / c.em);
      c.f = f; c.w = c.em * f; c.h = c.rows.length * LINE * f;
      /* 焼く絵は箱より広い（ox,oy＝箱の左上から絵の左上まで）。字も飾りも1つずつ画素に丸めて置かれるけん、
         小さい字ほど測った寸法より外へ出る。飾りが2つ積もると実測で3画素。その分のゆとりを足しとく */
      const d = this.dpr, up = v => Math.max(1, Math.ceil(v * f * d + 4.5)) / d;
      c.ox = up(c.sp.l); c.oy = up(c.sp.t);
      c.bw = c.w + c.ox + up(c.sp.r); c.bh = c.h + c.oy + up(c.sp.b);
    }
    /* 行の箱からはみ出す分（g や y のしっぽ・半角カナのカッコ・タイ文字の積み重ね）。
       絵だけ広げて、段の高さは変えん。広げんとふちがスパッと切れるし、段まで広げると1文字のために列がガタつく */
    _spill(c, size, x) {
      const o = { l: -1, r: -1, t: -1, b: -1 }, lim = v => Math.min(SPILL, v);   // マイナス＝箱の内がわにまだ余りがある
      size.forEach((m, i) => {
        const y = (i + 0.5) * LINE + BASE;
        o.l = Math.max(o.l, lim(m.l + INK - x)); o.r = Math.max(o.r, lim(x + m.r + INK - c.em));
        o.t = Math.max(o.t, lim(m.a + INK - y)); o.b = Math.max(o.b, lim(y + m.d + INK - size.length * LINE));
      });
      return o;
    }
    _x(c) { return c.pos === 'flow' ? this.W - c.t / c.dur * (this.W + c.w) : (this.W - c.w) / 2; }
    _span() { const t = this.H * this.inset.top; return [t, Math.max(t + 1, this.H * (1 - this.inset.bottom))]; }
    _from(c, pos) { const [lo, hi] = this._span(); return (pos || c.pos) === 'bottom' ? hi - c.y - c.h : c.y - lo; }
    _touch(a, b) { return a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS; }   // 高さが重なっとるか

    /* 同じ高さに置いたらぶつかるか。
       どっちも等速やけん、「いま」と「先に消えるほうが消える瞬間」の2点だけ見れば足りる。
       いま＝前のコメントが全部入りきっとるか。あと＝速いほうが追いつかんか */
    _meet(a, b) {
      const W = this.W, gap = GAP * Math.min(a.f, b.f);
      const left = Math.min(a.dur - a.t, b.dur - b.t), va = (W + a.w) / a.dur, vb = (W + b.w) / b.dur;
      const xa = W - va * a.t, xb = W - vb * b.t, xa2 = xa - va * left, xb2 = xb - vb * left;
      const clear = (p, pw, q) => q - (p + pw) >= gap - 0.01;
      return !((clear(xa, a.w, xb) && clear(xa2, a.w, xb2)) || (clear(xb, b.w, xa) && clear(xb2, b.w, xa2)));
    }
    /* 流れる a が、止まっとる b の前を通るか（b が消えるまでに） */
    _cross(a, b) {
      const v = (this.W + a.w) / a.dur, x = (this.W - b.w) / 2;
      return (this.W + a.w - x) / v > a.t && (this.W - x - b.w) / v - a.t < b.dur - b.t;
    }
    /* shy＝流れる時に、止まっとる声もよける（にぎやかしだけ。人の声は本家どおり、いちばん上の段） */
    _rivals(c, shy) {
      return this.list.filter(o => o !== c && (o.pos === c.pos ? c.pos !== 'flow' || this._meet(o, c) : shy && c.pos === 'flow' && this._cross(c, o)));
    }

    /* 本家と同じ探し方：端から見て、ぶつかる相手がおったらその相手のすぐ先へずらす。を繰り返す */
    _place(c, shy) {
      const [lo, hi] = this._span(), room = hi - lo, R = this._rivals(c, shy).map(o => [this._from(o, c.pos), o.h]);
      let y = 0, moved = true;
      while (moved) {
        moved = false;
        for (const [oy, oh] of R) if (y < oy + oh - EPS && oy < y + c.h - EPS) { y = oy + oh; moved = true; }
      }
      c.over = y + c.h > room + EPS;
      if (c.over) {
        /* 満員。重ねるしかないけん、でたらめに何か所か見て、いちばん空いとる高さに置く */
        const span = Math.max(0, room - c.h);
        let best = Infinity;
        for (let i = 0; i < 8; i++) {
          const cy = hash3(c.seq, i, 5) * span;
          let jam = 0;
          for (const [oy, oh] of R) jam += Math.max(0, Math.min(cy + c.h, oy + oh) - Math.max(cy, oy));
          if (jam < best) { best = jam; y = cy; }
        }
      }
      c.y = c.pos === 'bottom' ? hi - y - c.h : lo + y;
    }
    _insert(c) { let i = this.list.length; while (i > 0 && this.list[i - 1].z > c.z) i--; this.list.splice(i, 0, c); }

    /* 画面の大きさが変わった。進み具合（t）はそのまま、今おる段もできるだけそのまま */
    _relay(k) {
      if (!this.W) return;
      const all = this.list.slice().sort((a, b) => a.seq - b.seq);
      this.list = [];
      for (const c of all) {
        this._fit(c);
        const [lo, hi] = this._span();
        c.y = Math.max(lo, Math.min(hi - c.h, c.y * k));
        if (!c.over && this._rivals(c).some(o => this._touch(c, o))) this._place(c);
        c.stale = !!c.bm;                                      // 焼き直しは少しずつ。それまでは伸び縮みさせて見せる
        this._insert(c);
      }
      this._sweep(0);
      this._todo = true;
    }

    /* にぎやかしの席。演出をとばすと1ターン分の声がいっぺんに来て、全部出したら戦いが見えん。
       譲るのは、いちばん前から出番を待っとる声（とばした場面への反応やけん、もう古い）。字を大きくしとる時は席も減らす */
    _seat() {
      const npc = c => c.kind === 'npc', max = this.npcMax / Math.max(1, this._scale * this._scale);
      if (this.list.filter(npc).length + this.wait.filter(w => npc(w.c)).length < max) return true;
      const i = this.wait.findIndex(w => npc(w.c));
      if (i >= 0) this.wait.splice(i, 1);
      return i >= 0;
    }
    /* 満員の時の席ゆずり：にぎやかしの古い順 → 人のコメントの古い順。自分のは最後まで残す */
    _room(npc) {
      if (this.list.length < CAP) return true;
      const oldest = f => this.list.reduce((a, c) => (f(c) && (!a || c.seq < a.seq) ? c : a), null);
      const v = oldest(c => c.kind === 'npc') || (npc ? null : oldest(c => !c.own) || oldest(() => true));
      if (!v) return false;
      this._drop(c => c === v);
      return true;
    }
    _drop(f) { this.list = this.list.filter(c => { if (!f(c)) return true; if (c.bm) this._let(c.bm); c.bm = null; return false; }); }

    _bakeSome() {
      let fuel = FUEL, left = false;
      const rank = c => (!c.bm ? (c.own ? 0 : 1) : c.stale ? 2 : 9);
      for (let r = 0; r < 3; r++) for (const c of this.list) {
        if (rank(c) !== r) continue;
        if (fuel <= 0) { left = true; continue; }
        if (!this._bake(c)) fuel -= c.text.length + c.name.length + 4;
      }
      this._todo = left;
    }
    /* 戻り値＝前に焼いたのを使い回せたか */
    _bake(c) {
      const res = Math.min(this.dpr, BM_W / c.bw, Math.sqrt(BM_AREA / (c.bw * c.bh)));
      const key = [c.text, c.col, c.own ? 1 : 0, c.name, c.ncol, c.f.toFixed(2), res.toFixed(3)].join('\u0001');
      const old = c.bm, had = this.cache.get(key), b = had || { cv: paint(c, res), res, ref: 0 };
      if (!had) this.cache.set(key, b); else if (!b.ref) this._idle--;
      b.ref++; c.bm = b; c.stale = false;
      if (old) this._let(old);
      return !!had;
    }
    _let(b) { if (--b.ref <= 0) { this._idle++; this._sweep(KEEP); } }
    /* 使い終わった絵を捨てる。大きさを0にせんと、iPhone は画用紙の場所をなかなか返してくれん */
    _sweep(keep) {
      if (this._idle <= keep) return;
      for (const [k, b] of this.cache) {
        if (b.ref > 0) continue;
        b.cv.width = b.cv.height = 0; this.cache.delete(k);
        if (--this._idle <= keep) return;
      }
    }
  }

  return Object.assign(StDanmaku, { parse, clean, stamp, COLORS, STAMPS, FONT, CAP });
})();

/* ============================================================
   にぎやかし：ひとりで遊ぶ時の、架空の観客

   ひとりの対戦が「誰も見とらん試合」に見えたら寂しいけん、出来事に合わせて声を出す。
   - 乱数は自分の種だけ。戦闘の乱数には触らん（声を消しても試合の結果は変わらん）
   - 出すか出さんか・いつ流すかは呼ぶ側が決める。ここは言葉と間合いを返すだけ
   - 四皇モンの写真は本物の友達かもしれん。見た目や腕前をけなす言葉は1つも入れん
   - **渡される view は「ひとまとまりの出来事が全部終わった後」の写し。** そこから体力や生き死にを読むと、
     まだ画面で起きとらんことを先に言うてしまう。流れの中のことは、聞いた出来事だけで覚える（mem）
   ============================================================ */
const StAudience = (() => {

  /* {m}＝その子 {t}＝技を受けた子 {k}＝倒した子 {v}＝技 {w}＝相手の技 {p}＝動かしとる人 {s}＝その子の陣営の色 {o}＝向かいの陣営の色
     {st}＝能力 {q}＝クォーター {n}＝数。**埋められん言葉がある行は選ばれん。**
     場面に合わん行もこれで外す: {two}＝「どっち」（四つ巴では空） {sw}＝「交代」（控えが居らんと空）
     {?札}＝札が立っとる時だけ {!札}＝立っとらん時だけの行（字にはならん）。札は _scene と、それぞれの場面で立てる
     「~」は手前の1文字をのばす印（~~ は長め）。のばす長さは毎回ちがう */
  const LINES = {
    begin: ['わこつ', 'わこつです', 'うぽつ', '待ってた', '待ってました！', 'はじまった！', 'きたあ~！', 'wktk', 'わくわく', '間に合った',
      'おじゃまします', '初見です', '1コメ', '最前列いただき', '正座して待ってた', 'ドキドキしてきた', 'いい顔ぶれだ', '{two}が勝つと思う？', '今日は誰が勝つんだ',
      '{s}応援します', '{p}見にきた', '{s}に全部かけた', 'さあ始まるぞ', '音量よし、画面よし', '今日も見にきた',
      '{?single}サシの勝負だ', '{?single}1対1きた', '{?double}2体ずつか！', '{?double}忙しくなるぞ', '{?tag}タッグ戦だ！', '{?tag}息あわせてけー',
      '{?royal}四つ巴だ！', '{?royal}全員てきｗ', '{?royal}目が4つほしい'],
    sendFirst: ['{m}きた！', '{m}だ！', '{m}かわいい', '{m}つよそう', '{m}推しです', '先発{m}か', 'いい面構え', '目つきがいい', '{?strong}強者の風格',
      'その子すき', '見た目で応援決めた', '{m}に会いにきた', '{m}、たのむぞ', '{?strong}最初から飛ばしてくるな', '{?strong}いきなり大物だ', '一番手{m}'],
    send: ['ここで{m}か', '{m}たのんだ！', '交代はやい', '交代きた', '流れ変わるか？', '{?fresh}満を持して{m}', '引き出し多いな', 'ここで出すのか…', '相手はいやだろうな',
      '選手交代！', '{?fresh}温存してたのか', '{p}いい判断', '{m}に代えてきた', '{!fresh}{m}おかえり', '{!fresh}また{m}か！', '{!fresh}{m}ふたたび'],
    replace: ['次は{m}か', '{m}に託した', 'かたきうちだ！', '{?sw}まだ控えがいるぞ', '出番だ{m}', '{m}たのむ！', 'ここから{m}の時間', '{m}待ってた', '{!more}切り札？', '{!more}真打ち登場',
      '{!more}最後は{m}か', '{m}いけるか…', '{!fresh}{m}もどってきた'],
    recall: ['{m}おつかれ', 'いったん休んで', '引くのも勇気', '戻るのか', 'すっと引いた', 'その判断すき', '{m}ひっこんだ', '{m}また後でな'],
    turn: ['{?late}もう{n}ターン目', '{n}ターン目突入', '{?late}あっという間だ', '{?open}まだわからん', '次の一手が大事', 'テンポいいな', 'このターン大事', 'どうくる？'],
    quarter: ['{q}Qきた', '第{q}クォーター！', 'ここからが本番', '空気が変わった', '{?yelled}号令また使えるぞ', 'ギア上げてけ', '仕切り直し', '{?yelled}号令ふっかつ'],
    quarterHot: ['火力あがるぞ', 'ここから痛いぞ', '一発で終わるやつ', '最終局面', 'そろそろ決まるか？', '後半戦だ', 'もう誰も止まらない', '守ってる場合じゃない'],

    shoutBlast: ['今だあ~！', 'いけえ~！', '声でかいｗ', '号令きた！', '燃えてきた', 'ここで号令か', '叫んだｗ', '{m}いけー！', 'ここで使うのか！', '聞こえたか{m}！', '全力でいけー！', '{p}さけんだｗ',
      '決めてくれー！', 'ぶちかませー！', '出し惜しみなし！', 'ここが勝負どころ', 'いっけえ~！'],
    shoutDodge: ['かわせー！', 'よけてー！', '跳べ！', 'よけろよけろ', '右！いや左！', '見切れ{m}！', '{m}あぶない！', 'くるぞくるぞ', 'しゃがめ！', '全力で逃げろｗ', '{m}よけてー！', 'ジャンプだ{m}！',
      '目をそらすな！', '足うごかせー！'],
    shoutGuard: ['ふんばれー！', 'たえてー！', '根性だ！', '耐えろお~！', '守れ守れ', '気合いだ{m}！', '腹に力いれろ！', 'ここは我慢だ', '踏んばれ{m}！', '歯くいしばれ！', '倒れるなー！', 'しのげしのげ',
      'まだ倒れるな！', '{m}もちこたえろ！', '一発だけ耐えて'],
    shoutNg: ['聞いてないｗ', '言うこと聞いてｗｗ', '{m}マイペースｗ', '無視されたｗ', 'そういう子です', '反抗期かな？', '自由すぎるｗ', '{m}「やだ」', '目が合わないｗ', '返事は？ｗ'],
    shoutHit: ['号令きいてる！', '声とどいた！', '言ったとおりだｗ', '{m}ちゃんと聞いてた', '{m}いい子だ', '信頼関係だ…', '叫んだかいあった', '{p}の声とどいた', '以心伝心', '号令うまい'],
    hold: ['様子見か', '間をとった', '一呼吸', '落ち着いてる', '何か待ってるな', '深呼吸', 'じらしてくるｗ', '冷静だ', 'これは罠', 'あえての待ち', '息を整えてる', '力をためてる？'],

    hitBig: ['今のは痛い', 'いったあ~', 'うわあ~', 'つっっよ', '火力おかしいｗ', '{?deep}ごっそり減ったｗ', 'えぐい', '入ったあ~！', '効いてる効いてる', 'ドンピシャ',
      'きもちいい', '{v}つよすぎ', '{v}えぐい', '{v}きたあ~！', 'いい音した', '今の見た？', 'ひええ', '{?deep}減りすぎｗ', '画面ゆれたｗ', '芯くった', '直撃だ',
      '{?weak}これは立てないだろ…', '当たりどころｗ', '{s}つよい', '{?weak}やったか！？'],
    hit: ['ナイス{v}', '{v}きた', 'いい当たり', 'ナイス！', 'いいね', 'おお', '痛そう', 'よし', '効いてる', 'まだまだ', 'じわじわ来てる', 'いい感じ',
      '{m}いい動き', '{v}すき', '{v}の見た目すき', 'もう一発！', 'その調子', '{?lead}押してる押してる', 'よしよし', 'どんどんいこう'],
    finish: ['とどめ！', '{v}でとどめ', '仕留めた', '決め技{v}', '{!more}これで決まりか', 'きっちり落とした', '最後までもっていった'],
    friendly: ['味方にも当たってるｗ', '味方ーｗ', '巻きこみ事故ｗ', 'そっち味方ｗ', '{t}とばっちり'],
    hitSmall: ['かたい！', 'かったｗ', '浅い', 'あれ？ｗ', '{?ok}ほぼ無傷ｗ', '効いてない？', '{t}かたすぎる', '{?ok}鉄壁', '{?ok}びくともしないｗ', 'かすり傷', 'いま何か当たった？', '{?ok}{t}余裕の顔', 'さすがの守り'],
    hitShallow: ['浅いか', 'ちょっと浅い', '芯はずした？', 'もっと出るはず', '軽くてよかった', '当たりどころよかったな', '{?ok}これくらいなら平気', '{?ok}{t}まだ余裕ある'],
    read: ['読んでた！', '読み勝ち', '読みきった', '三すくみ勝った', '三すくみわかってる', 'うまい', '完璧な読み', '賢い子だ', '後出しかと思った', '心読んでる？', '読みがするどい', '{s}うまいな', '今の読みはすごい', '{p}さすが', '{p}読みするどいな'],
    /* 読み負けた攻撃が当たった時。ほめるのは受けたほう */
    readLost: ['読まれてたか', '三すくみで不利だった', '{s}うまく受けた', 'いなした', '{m}読んでたな', '{p}読んでたな', 'そこに合わせてくるか', '威力そがれてる'],
    combo: ['連携うまい', '息ぴったり', 'コンビ技だ', 'ナイス連携', '合わせてきた！', '打ち合わせ済みｗ', '二人ならもっと強い'],
    multi: ['連打連打', '何発いくのｗ', '多段きもちいい', '全部入った？', 'ドドドドド', 'まだ続くのかｗ', '数えてたら見失った'],
    endure: ['耐えたあ~！', '耐えた！？', '残った！？', 'まじか', '残り1ｗｗ', '根性すごい', '泣いた', '主人公かな', 'なんで立ってるのｗ', '{t}すごい！', '鳥肌たった',
      'うそだろｗ', 'ド根性', '{t}ー！！', 'ここで耐えるのは熱い', '執念だ', '立ってるう~！'],
    low: ['あと少し！', '{t}あぶない', 'やばいやばい', 'ギリギリだ', '心臓に悪い', '{!more}もう後がない', '押せ押せ', '次で落ちる…', '耐えてくれ～', '真っ赤だ…', '{t}ふんばって', '{?more}ここ落とすと痛いぞ'],
    cover: ['かばった！', 'かばったあ~！', 'かっこよすぎる', '尊い', '仲間思い', '泣ける', '盾になった', '体張ってるなあ', '{t}いいやつ', '友情だ…'],
    dodge: ['かわしたｗｗ', 'よけた！', '当たらないｗ', 'ひらり', '残像だ', '今のよけるの！？', '{t}すばしっこい', '反射神経どうなってるの', '見切った', 'スカったｗ',
      'ぬるっとよけたｗ', '{t}はやい', 'ナイス回避', '蝶のように舞う', '当たる気がしないｗ'],
    dodgeBig: ['よけたあ~！', 'かわしたあ~！！', 'うそだろｗｗｗ', 'これをよける！？', '神回避', '神回避きた', 'えええ~', '大技スカったｗｗ', '今日イチ', 'もう一回見たい',
      '切り抜き確定', '心臓とまるかと', '{v}が当たらないｗ', '{t}やばすぎ', '今の無傷なの！？', 'スロー再生たのむ'],
    support: ['積んできた', '準備してる', '仕込みだ', 'これは怖いぞ', '先を見てる', 'ここで{v}か', '渋い選択', '次が本命だな', 'じっくりくるタイプか'],
    supportFoe: ['いやな技きた', '搦め手だ', '地味だけど強い', '崩しかたうまいｗ', '相手こまってる', '{v}しぶい', 'じわじわ攻めるタイプか'],
    spread: ['全体きた！', 'まとめていった', 'みんな巻きこまれてるｗ', '派手！', '画面がうるさいｗ', '{two}にも当たるやつ', '{?royal}全員いったｗ'],

    clash: ['ぶつかったあ~！', '相殺！？', 'うおお~！', '技と技が！', 'これが見たかった', '撃ち合いだあ~！', '熱すぎる', '花火みたい', 'まぶしいｗ', '{v}対{w}！',
      '同時に撃った！', '{two}が勝つ！？', '考えること同じｗ', '画面まっしろｗ'],
    clashCancel: ['両方消えたｗ', '互角！', '相打ち！', '五分だ', 'ゆずらないなあ', '{two}も無傷ｗ', '引き分けか～'],
    clashPrevail: ['押し勝った！', '{m}が押し勝った！', '押しきったあ~！', 'じりじり押してた', '最後に伸びたな', '力くらべ勝った'],
    clashPierce: ['貫通した！', 'つきぬけたｗ', 'まるごと貫いた', '止まらないｗ', '{v}が止まらない', '撃ち合いにならないｗ'],

    delayed: ['予知きたぞ', '忘れてたｗ', '伏線回収', '時間差！', '予言どおり', '過去からの一撃', 'ちゃんと当たったｗ', 'このタイミングか！', '仕込んでたやつだ'],
    foresee: ['未来が見えてる', '伏線はったな', 'あとで来るぞ', '忘れたころに来るやつ', '時間差のやつだ', '覚えとこう', '{v}こわい'],
    para: ['動けない！', 'しびれてる…', '{m}がんばれ', 'うごけー！', 'ビリビリだ', 'ここで止まるかー'],
    stuck: ['動けなかった', '出番とばされた', '先に動いた者勝ち', '一歩おそかった'],
    noTarget: ['空振りｗ', '誰もいないｗ', 'どこ見てるのｗ', '相手がいない！', 'もう居なかったｗ'],
    coverOn: ['かばう気だ', '前に出た！', '盾になるのか', '守りにいった', '体で止める気だ', 'たのもしい'],

    buffUp: ['{st}上がった', '強くなってる…', '{m}育ってきた', '手がつけられなくなるぞ', '{?again}どんどん上がるｗ', '盛ってきた', '仕上がってきた', '{st}もりもり'],
    buffDown: ['{st}下げられた', '地味にきつい', 'これは地味に効く', 'いい仕事', 'じわっと効くやつ', '{m}やりづらそう', '{st}さがるの痛い'],
    buffSelf: ['反動きつい', '代償でかいｗ', '{st}さがるのか', '次が心配', '全力出しすぎｗ'],
    buffExt: ['まだ続くのか', '切れる前にもう一回', '念には念を', 'かけ直した', '長引くぞ'],
    unbuff: ['効果きれた', '元に戻った', '切れたか', '魔法がとけた'],
    burn: ['燃えてるｗ', 'やけどした！', 'あちちち', '火力下がるやつ', '消火して！', 'こんがり'],
    poison: ['どくだ', '毒はやばい', 'じわじわ来るぞ', '早めに決めないと', '毒は地味に効くぞ', '解毒たのむ'],
    toxic: ['もうどくはまずい', 'どんどん痛くなるやつ', '時間との勝負だ', '長引くとやばい'],
    paraOn: ['しびれた！', 'ビリビリきてる', '足止まった', 'これは遅くなる', '順番ひっくり返るぞ'],
    cure: ['なおった！', '復活！', 'よかった～', '元気になった', 'すっきり'],
    trap: ['つかまった！', '逃げられない', '交代できないのか', '閉じこめられたｗ', '出してあげてｗ'],
    flinch: ['ひるんだ！', 'びっくりしてるｗ', '固まったｗ', '今のうち！'],
    tick: ['じわじわくる', '地味に痛い', '削れてる', '塵も積もれば', 'ちくちく減る', 'これが効いてくる'],
    recoil: ['反動いたい', '自分も痛いｗ', '捨て身だ', '体張りすぎｗ', '諸刃の剣', '無茶するなあ'],
    heal: ['吸ったｗ', '回復した！', '元気もらった', 'おいしそう', '吸われてるｗ', '生き返る～'],

    /* 倒れた時は「faint（誰が倒しても言えること）」＋「倒れ方ごとの声」。
       自分の反動で倒れたのに「倒したあ！ {o}つよい」と言わせん */
    faint: ['{m}ー！！', '{m}ナイスファイト', '{m}よくやった', '落ちたあ~', '8~', 'これは痛い', '{s}まだいける！', 'いい戦いだった', 'ここで落ちるかー', '8~~', 'ゆっくり休んで{m}', '{m}ありがとう', '{m}かっこよかった'],
    faintBy: ['KO！', '倒したあ~！', '決まったあ~！', 'やったあ~！', 'つよすぎる', '流れきてる', '{o}つよい', '大きい一本', '一本！', 'きまった…', '{k}つよい', '{k}ナイス！', '{k}やったあ~！'],
    faintSelf: ['自滅！？', '反動で落ちたｗ', '捨て身すぎた…', '最後まで全力だった', 'あとちょっとだったのに', 'あっ…'],
    faintMate: ['味方ーー！！', '事故だ…', '巻きこまれた…', 'そんなのありｗ', '味方に落とされたｗ', 'あっ…'],
    faintTick: ['じわじわ効いてたか', '{?pois}毒で落ちた！', '{?pois}最後は毒か', '{?burn}燃えつきた…', '{?burn}やけどで落ちた！', '塵も積もったな', 'ここで力つきたか', '計算どおり？'],
    upset: ['大金星！', '大物くった！', '下剋上だあ~！', '番狂わせｗ', 'コスト差ひっくり返した'],
    streak: ['{n}体目！', '{k}止まらない', '{k}無双きた', '誰か{k}止めてｗ', 'もう{k}の試合だ', '{k}ひとりで{n}体ｗ'],
    last: ['ラスト1体', '最後の1体…', 'ここから逆転たのむ', '背水の陣', '逆転あるぞ', '崖っぷちだ', '全部まかせた', '{s}あきらめるな！', 'ここからが主人公', '{s}まだ終わってない', '奇跡みせて'],
    lastBoth: ['お互いラスト1体！', '最後の一騎打ちだ', '次で決まる…', 'もう{two}も後がない', '最終決戦きた', '最高の展開', '息できない', 'ここが今日の山場'],
    ownKo: ['{s}のコスト減ったな', '{?low}コストやばい', '財布が軽くなったｗ', '{?dear}高い子だったからなあ', '{?low}{s}のコストもう無いぞ'],
    ownGain: ['稼いだｗ', 'コストおいしい', '{s}の懐があったまった'],
    out: ['{s}おつかれ！', '{s}ナイスファイト', 'よくがんばった', '{?close}惜しかった', 'いいチームだった', '{s}次はリベンジだ', '{s}も強かった'],
    need: ['次だれ出す？', '誰でくる？', 'ここ大事', '次の子だれだ', '悩むところ', '選択むずかしい…', '控えの子、出番だぞ'],
    end: ['GG', '8~~', 'おつ', '乙', 'おつかれさま～', 'もう一戦！', 'アンコール！', '録画した', 'また来ます', 'おもしろかった', 'いいもの見た', '興奮して寝れない', 'コメント打つひまなかった', '拍手！', 'MVPは{m}',
      '{!sweep}いい試合だった', '{!sweep}感動した', '{!sweep}はい神回', '{!sweep}{two}もつよかった', '{!sweep}みんなつよかった', '{!sweep}時間とけた',
      '{?close}名勝負', '{?close}神試合', '{?close}手汗やばい', '{?close}最後までわからなかった', '{?close}心臓もたない', '{?close}あと一発の差だった',
      '{?back}逆転したあ~！', '{?back}まさかの逆転', '{?back}あそこから勝つのか', '{?sweep}圧勝だった', '{?sweep}つけいる隙がなかった', '{?sweep}完封…！',
      '{?judge}判定か～', '{?judge}時間いっぱいだ', '{?cost}コスト切れか', '{?cost}コスト管理だいじ', '{?late}長い戦いだった'],
    endQuit: ['おつかれさま～', '引き際も大事', 'また次がんばろう', '次の試合も見にくる', 'GG', 'おつ', '乙', 'ドンマイ！', 'もう一戦！', 'また来ます', 'ここまでか～', '次はリベンジだ', 'いい顔ぶれだった'],
    endWin: ['{s}おめでとう！', '{s}の勝ち！', '{s}つよかった', '{s}しか勝たん', '{s}応援しててよかった', '{s}やったあ~！', '{p}おめでとう！', '{p}つよすぎる'],
    endDraw: ['引き分け！？', '{two}も勝ちでいい', '決着つかず！', 'もう一回やって！'],

    /* 場面を問わん声（使い分けは MOOD） */
    any: ['おおお~', 'おー', 'いいぞ', 'いいね！', '！？', 'ひゅ～', 'いい！', 'おっ', 'きたきた', 'ふむ', 'ほう', 'おお！'],
    hot: ['すげえ', 'やばい', '最高', '熱い', '胸熱', 'ktkr', 'これはすごい', '声でたｗ', 'しびれる～', 'うますぎる', 'すごい', 'まってまってｗ', '盛り上がってきた', 'うおお~', 'つよい', 'ひゃあ~', 'えぐ', 'おおお~！'],
    fun: ['ｗ~', '草', '草生えた', 'ちょｗｗ', 'ｗｗｗｗｗ~', 'まってｗ', 'えっｗ', '腹いたいｗ', 'なんでｗ', 'こらｗ'],

    idle: ['考えてるな', '長考だ', '読み合いだ', 'ここは{sw}かな', '俺なら{sw}', '次なに来る？', 'この間がいい', '静かだ…', '嵐の前の静けさ', 'お茶いれてきた', 'トイレいってた',
      'ただいま', '今北', '{?open}今{two}が有利？', 'わからん', 'なるほどわからん', 'ふむふむ', '雰囲気すき', '背景きれい',
      'ドットがいい', '実況ほしい', '解説たのむ', '初見さんいらっしゃい', 'ごはん食べながら見てる', 'カップ麺のびた', '作業用にしてたのに見入ってた', '心の準備がｗ', '{two}もがんばれ', 'みんながんばれ',
      '目が離せない', 'まばたき忘れてた', '{?mid}手に汗', '深呼吸しよう', '{?ready}そろそろ大技くる？', '速さが正義', '待ち時間みて！', '{?shout}号令のこってる？', '{?shout}号令とっといて', 'コスト計算してる',
      'こっちの主役は俺', '{?two}右の子かわいい', '{?two}左の子の背中すき', '{?two}奥の子つよそう', '{?mid}ここ切り抜いて', '友達よんできた', '宿題おわらない', '風呂はいりそびれた', '犬も見てる',
      '画面に近づいちゃう', '{?mid}俺の心拍数がｗ', '{?mid}息するの忘れてた', '三すくみ覚えた', '近接くるかな', '遠距離に合わせてくる？', '遠隔よみで近接？',
      '技名みてるだけで楽しい', '賢い子はブレないね', '明日はやいのに見てる', 'あと1戦だけ見る', '{?mid}いま来た人、いいとこだよ', 'ポテチあけた', '布団の中から見てる', '{?mid}コメントまにあわない'],
    idleEven: ['五分五分', '互角だな', '{two}も譲らないな', 'ここまで互角', '一進一退', 'いい勝負', '読みの差で決まりそう', 'これ最後までわからんぞ'],
    idleGap: ['{s}押してるな', '流れは{s}', '{o}ここから巻き返せる', '{o}ふんばりどころ', 'まだ逆転ある', 'あきらめるのは早い', '{s}このまま行けるか', '逆転みたい'],
    idleName: ['{m}推せる', '{m}の動きすき', '{m}なに考えてるんだろ', '{m}いい顔してる', '{m}の{v}見たい', 'そろそろ{v}くる？', '{v}には気をつけて', '{m}作った人すごい',
      '{w}はまだ撃てないな', '{w}まであと{n}ターン', '{s}がんばれ', '{s}応援中', '{s}いけるぞ', '{s}ファイト！', '{m}の待ち姿すき', '{m}ー、こっち見て', '{m}みてると元気でる',
      '{p}がんばれ', '{p}どう出る？', '{p}の采配すき', '{p}考えてるな'],
    idleLow: ['{m}がんばれ…', '{m}もう少しだけ耐えて', '{m}あと一発で落ちそう', '{m}の体力みてられない', '{m}は{sw}したほうが…', '{m}まだ立ってる'],

    echo: ['それな', 'わかる', 'ほんそれ', 'たしかに', 'なるほど', 'ほう', 'いいこと言う', 'よく言った', '俺も思った'],
    echoLaugh: ['ｗｗｗ~', '笑ったｗ', 'ツボったｗ', 'つられたｗ', 'やめろｗ'],
    echoClap: ['888~', '拍手', '8888~~', 'パチパチ'],
    echoAsk: ['どうだろ', 'それ気になる', '誰かおしえて', 'たぶんそう', 'わからん', 'いい質問だ'],
    echoHere: ['ノ', 'いるよ', 'いるぞ～', 'みてるよ', 'ここにいる', 'いるいるｗ', 'ノシ'],
    echoHi: ['わこつ', 'いらっしゃい', 'ようこそ', 'よろしく～', 'きたきた', 'まってたよ', 'ゆっくりしてって'],
    echoBye: ['おつ～', 'おつかれさま～', 'おつおつ', 'またね', 'ノシ', 'また来てね', '楽しかった'],
    echoGo: ['いけー！', 'いけいけ！', 'のった！', '届けー！', 'その意気だ', 'みんなで応援しよ', 'もっと声だせー！', 'がんばれー！'],
    echoSad: ['まだいける', 'あきらめるな', '大丈夫だ', 'ここからここから', '信じてる', 'どんまい', 'まだ終わってない'],
    echoYes: ['わかる', 'それな', 'ほんとそれ', '同意しかない', '激しく同意', '推せるよな', 'いいよな'],
    echoCalm: ['まあまあｗ', '落ちつこうｗ', '仲よくいこう', 'お茶でもどうぞ', '深呼吸しよ']
  };

  /* 大勢が喋る時、4人に1人は場面を問わん声を打つ。その場の空気に合わせる（書いとらん場面は hot）。
     '' は混ぜん：始まる前や終わった後に「うますぎる」は変 */
  const MOOD = { begin: '', end: '', endQuit: '', faintSelf: 'fun', faintMate: 'fun', faintTick: 'any' };

  /* 自分のコメントへの返事。上から順に、最初に当たったもの */
  const ECHO = [
    /* 悪口に「それな」と返したら、客席ごと感じが悪くなる */
    ['echoCalm', /死ね|しね[！!]|殺[すせさし]|消えろ|うざ|ウザ|きもい|きもっ|キモ|ブス|デブ|ハゲ|クズ|カス|ゴミ|無能|バカ|ばか(?!り)|馬鹿|アホ|あほ|ざこ|ザコ|雑魚|下手|へたくそ|つまら[んな]|つまんな/],
    ['echoLaugh', /(?:ｗ|ww|[^a-z]w|草|笑[)）]?)\s*$/i],
    ['echoClap', /[8８]{3,}|拍手|ぱちぱち|パチパチ/],
    ['echoHere', /(?:誰か|だれか|みんな|人).*(?:いる|おる|居る|見て|みて)/],
    ['echoAsk', /[?？]\s*$/],
    ['echoBye', /おつ|お疲れ|乙|またね|ばいばい|バイバイ|おやすみ|^(?:gg|ＧＧ)/i],
    ['echoHi', /こんにち|こんばん|おはよ|はじめまして|初見|わこつ|よろしく|うぽつ|ただいま/],
    ['echoSad', /やば|負け|まけ|つら|辛|くやし|悔し|だめだ|ダメだ|無理|むり|終わった|おわった|こわい|怖/],
    ['echoGo', /がんば|頑張|いけ|行け|耐え|たえ|ふんば|かわせ|よけ|勝て|勝つ|たの[むん]|頼む|うお|おお|きた|キタ|ああ|まだいける/],
    ['echoYes', /すご|すげ|かっこ|カッコ|かわい|可愛|うま|つよ|強|神|最高|好き|すき|推し|ﾄﾞｷ|ドキ/]
  ];

  const COLS = ['#ff0000', '#ff8080', '#ffc000', '#ffff00', '#00ff00', '#00ffff', '#c000ff'];
  const MEMORY = 48;                                         // これだけの間は同じ言葉を出さん（流す順は前後するけん40より少し長め）
  const NAME_MAX = 12;                                       // 長すぎる名前は、流れるコメントでは誰も打たん
  const BUSY = 4;                                            // 出来事の途中とみなす秒数
  const short = s => { const t = StDanmaku.clean(s, 40, 1); return t && Array.from(t).length <= NAME_MAX ? t : ''; };
  /* 名前を決めとらん人を「あなたがんばれ」と呼ばん */
  const person = s => (/^(あなた|じぶん|自分|プレイヤー|ゲスト|名無し|ななし|player|guest|cpu|p?\d+$)/i.test(String(s || '')) ? '' : short(s));
  const color = i => { const S = StCfg.SIDE[i]; return !S ? '' : S.jp === '黄' ? '黄色' : S.jp; };   // 「黄がんばれ」とは打たん
  const list = a => (Array.isArray(a) ? a : []);
  const tidy = v => Object.assign({}, v, { mons: list(v && v.mons), sides: list(v && v.sides), seats: list(v && v.seats) });

  class StAudience {
    constructor(seed) {
      this.rng = new RNG((seed >>> 0) || 1);
      this.volume = 0.7;                                     // 0〜1。0で黙る
      this.recent = [];
      this.load = 0;                                         // 今どれだけ喋っとるか。立てこんどる時に小さい出来事を流すため
      this._next = 1.5;
      this.scene = {};
      this._forget();
    }
    /* この試合で見たもの：gone 倒れた子／met 出てきたことのある子／ko 倒した数／up 上がった回数／order このターンに聞いてもらえた号令／behind いちばん負けとった時の差 */
    _forget() { this.mem = { gone: new Set(), met: new Set(), ko: {}, up: {}, order: {}, behind: {}, busy: 0, yelled: false, prev: {}, cost: 0, end: null }; }

    /* 出来事への反応。after は「その出来事が画面に見えた瞬間」から数えた秒 */
    react(ev, view) {
      const out = [];
      if (!ev || !ev.t) return out;
      /* 観客の不具合で試合を止めるわけにはいかん。黙って握りつぶさず、記録には残す */
      try { view = tidy(view); if (ev.t === 'begin') this._forget(); this._scene(view); this._hear(ev, view, out); this._note(ev, view); } catch (e) { console.warn('にぎやかしが転んだ', ev.t, e); }
      return out.sort((a, b) => a.after - b.after);
    }

    /* みんなが考えとる間のおしゃべり。毎コマ呼ぶ */
    tick(dt, view) {
      const out = [];
      if (!(dt > 0)) return out;
      this.load = Math.max(0, this.load - dt * 1.5);
      if ((this.mem.busy -= dt) > 0) return out;             // 出来事の途中。ここで喋ると、まだ見えとらん結末を言うてしまう
      if (!(this.volume > 0) || (this._next -= dt) > 0) return out;
      this._next = this.rng.range(1.4, 5.2) / (0.3 + 0.7 * Math.min(1, this.volume));
      try { view = tidy(view); this._settle(view); this._scene(view); this._chat(view, out); } catch (e) { console.warn('にぎやかしが転んだ', 'tick', e); }
      return out;
    }

    /* ひとりの時に自分で打ったコメントへの相づち（呼ばんでもよい）。打っても誰も返さんのが、いちばん寂しい */
    echo(text) {
      const out = [], s = StDanmaku.clean(text);
      if (!s || !(this.volume > 0)) return out;
      this._crowd(out, (ECHO.find(e => e[1].test(s)) || ['echo'])[0], 1.6, {}, 1.4, 0.4);
      return out.sort((a, b) => a.after - b.after);
    }

    /* ---------- 中身 ---------- */
    _who(view, id, o) {                                      // 言葉に埋める名札
      const m = view.mons[id], c = Object.assign({}, o);
      if (!m) return c;
      const seat = view.seats[m.seat];
      return Object.assign(this._team(view, m.side), { m: short(m.name), p: person(seat && seat.name), sw: this._bench(view, m.seat) ? '交代' : '',
        strong: m.cost >= 65, fresh: !this.mem.met.has(m.id), more: this._alive(view, m.side, m.id) > 0 }, c);
    }
    _team(view, i) { return { side: i, s: color(i), o: view.sides.length === 2 ? color(1 - i) : '' }; }   // 四つ巴に「向かい」は無い
    /* その陣営の代表ひとりの名前まで入れた名札 */
    _crew(view, i) {
      const P = view.seats.filter(p => p && p.side === i);
      return Object.assign(this._team(view, i), { p: P.length ? person(P[this.rng.int(0, P.length - 1)].name) : '' });
    }
    /* 控えの数。タッグの控えは席ごとに別やけん、陣営でまとめて数えん。負けた陣営の分も数えん */
    _bench(view, seat) { return view.mons.filter(m => m && !m.dead && m.slot < 0 && (seat == null || m.seat === seat) && !(view.sides[m.side] || {}).out).length; }
    /* 倒れたのを見とらん子の数 */
    _alive(view, side, but) { return view.mons.filter(m => m && m.side === side && m.id !== but && !this.mem.gone.has(m.id)).length; }
    /* 1体しか残っとらんのに「誰でくる？」は変 */
    _choice(view, seats) { return (Array.isArray(seats) ? seats : view.seats.map(p => p && p.id)).some(i => this._bench(view, i) > 1); }

    /* どの行にも効く、場面そのものの言葉と札 */
    _scene(view) {
      const S = this.scene = { two: view.sides.length === 2 || !view.sides.length ? 'どっち' : '', sw: this._bench(view) ? '交代' : '', yelled: this.mem.yelled };
      if (view.fmt) S[view.fmt] = true;
      S.mid = view.turn > 2; S.late = view.turn > 7;
      S.shout = view.seats.some(p => p && p.shoutQ !== view.quarter);
      const L = this._lead(view); S.top = L.gap > 0.15 ? L.side : -1;   // 押しとる陣営
    }

    /* 聞いた出来事を覚える */
    _note(ev, view) {
      const M = this.mem;
      M.prev = ev;
      if (ev.t === 'send') M.met.add(ev.m);
      if (ev.t === 'turn' || ev.t === 'need' || ev.t === 'end') this._settle(view); else M.busy = BUSY;
    }
    /* ひと区切り。ここでは view が画面と同じになっとるけん、覚え違いを直しとく（とばされた出来事もここで追いつく） */
    _settle(view) {
      const M = this.mem;
      M.busy = 0; M.order = {};
      M.gone = new Set(view.mons.filter(m => m && m.dead).map(m => m.id));
      for (const m of view.mons) if (m && (m.slot >= 0 || m.dead)) M.met.add(m.id);
      const L = this._lead(view);
      if (view.sides.length === 2 && view.phase !== 'over') M.behind[1 - L.side] = Math.max(M.behind[1 - L.side] || 0, L.gap);
    }

    _hear(ev, view, out) {
      const say = (cat, n, ctx, span, from) => this._crowd(out, cat, n, ctx || {}, span, from);
      const who = (id, o) => this._who(view, id, o), mon = id => view.mons[id] || null;
      const r = this.rng, M = this.mem, res = list(ev.res).filter(Boolean);
      /* 体力が0になったのは、もう見えとる。2体いっぺんに倒れた時に「あと1体いる」と勘ちがいせんように、先に覚える */
      for (const x of [ev].concat(res)) if (x.hp <= 0 && x.m >= 0 && x.t !== 'send') M.gone.add(x.m);
      switch (ev.t) {
        case 'begin': say('begin', 7, this._crew(view, r.int(0, Math.max(1, view.sides.length - 1))), 3.2); break;
        case 'send': say(ev.why === 'first' ? 'sendFirst' : ev.why === 'replace' ? 'replace' : 'send', ev.why === 'first' ? 1.1 : 1.7, who(ev.m), 1.6); break;
        case 'recall': say('recall', 0.6, who(ev.m)); break;
        case 'turn': {
          const gap = this._lead(view).gap;
          this.load *= 0.35;
          if (ev.n > 2) say(gap < 0.12 && ev.n > 3 && r.next() < 0.3 ? 'idleEven' : 'turn', 0.35, { n: ev.n, open: gap < 0.3 });
          break;
        }
        case 'quarter': say('quarter', 2.2, { q: ev.q }, 1.8); if (ev.bonus > 1) say('quarterHot', 1.8, {}, 2.2); break;
        case 'shout': {
          say(ev.k === 'dodge' ? 'shoutDodge' : ev.k === 'guard' ? 'shoutGuard' : 'shoutBlast', 2.6, who(ev.m), 1.4);
          M.yelled = true;
          if (ev.ok === false) say('shoutNg', 2, who(ev.m), 1.4, 0.7); else M.order[ev.m] = ev.k;
          break;
        }
        case 'hold': say('hold', 0.8, who(ev.m)); break;
        case 'act': this._act(ev, res, say, who, mon); break;
        case 'clash': {
          const a = ev.a || {}, b = ev.b || {};
          say('clash', 5, { v: short(a.name), w: short(b.name) }, 1.6);
          if (ev.out === 'cancel') say('clashCancel', 2, {}, 1.4, 0.5);
          else say(ev.out === 'pierce' ? 'clashPierce' : 'clashPrevail', 2, who(ev.win, { v: short(ev.win === b.m ? b.name : a.name) }), 1.4, 0.5);
          for (const x of res) this._result(x, say, who, '', true);
          break;
        }
        case 'hit': if (ev.delayed) say('delayed', 2.6, {}, 1.5); this._result(ev, say, who, this._move(mon(ev.by), ev.i)); break;
        case 'dodge': this._result(ev, say, who, this._move(mon(ev.by), ev.i)); break;
        case 'fail': say(ev.why === 'para' ? 'para' : ev.why === 'flinch' ? 'stuck' : 'noTarget', 1.3, who(ev.m)); break;
        case 'foresee': say('foresee', 1.8, who(ev.m, { v: short(ev.name) }), 1.8); break;
        case 'cover': say('coverOn', 1.6, who(ev.m)); break;
        case 'buff': {
          const up = ev.d >= 0, c = who(ev.m, { st: StCfg.STAT_JP[ev.stat], again: up && M.up[ev.m] > 0 });
          say(ev.ext ? 'buffExt' : up ? 'buffUp' : ev.by === ev.m ? 'buffSelf' : 'buffDown', ev.ext ? 0.4 : 0.8, c);
          if (up && !ev.ext) M.up[ev.m] = (M.up[ev.m] || 0) + 1;
          break;
        }
        case 'unbuff': say('unbuff', 0.15, who(ev.m)); break;
        case 'status': say(ev.k === 'para' ? 'paraOn' : ev.k === 'toxic' ? 'toxic' : ev.k === 'poison' ? 'poison' : ev.k === 'burn' ? 'burn' : 'any', 1.4, who(ev.m)); break;
        case 'cure': say('cure', 0.8, who(ev.m)); break;
        case 'trap': say('trap', 1.3, who(ev.m)); break;
        case 'flinch': say('flinch', 1.2, who(ev.m)); break;
        case 'tick': if (!(ev.hp <= 0)) say('tick', 0.5, who(ev.m)); break;
        case 'recoil': if (!(ev.hp <= 0)) say('recoil', 0.9, who(ev.m)); break;
        case 'heal': say('heal', 0.7, who(ev.m)); break;
        case 'faint': this._faint(ev, view, say, who, mon); break;
        case 'own':
          say(ev.why === 'gain' ? 'ownGain' : 'ownKo', 0.35, Object.assign(this._team(view, ev.side), { low: ev.max > 0 && ev.own / ev.max < 0.15, dear: M.cost >= 60 }));
          break;
        case 'out': say('out', view.sides.length > 2 ? 3.4 : 1, Object.assign(this._team(view, ev.side), { close: view.sides.length === 2 && this._bare(view, 1 - ev.side) }), 2.2, 0.4); break;
        case 'need': if (this._choice(view, ev.seats)) say('need', 0.8); break;
        case 'end': {
          M.end = this._ending(ev, view);
          if (ev.why === 'giveup') say('endQuit', 6, {}, 4); else say('end', 12, M.end, 5.5);   // 降参に「神試合」は嫌味になる
          if (ev.win >= 0) say('endWin', 3.4, this._crew(view, ev.win), 3); else say('endDraw', 3, {}, 3);
          break;
        }
        default: break;                                      // 知らん出来事には黙っとく
      }
    }

    _move(m, i) { const v = m && m.moves && m.moves[i]; return v ? short(v.name) : ''; }

    _act(ev, res, say, who, mon) {
      const A = mon(ev.m), mv = (A && A.moves && A.moves[ev.i]) || {}, v = short(ev.name), hits = res.filter(x => x.t === 'hit').length;
      const heavy = ev.pri < 0 || mv.power >= 42;
      if (ev.kind === 'support' && !(mv.ex && mv.ex.cover)) {  // かばう技は、すぐ後の「cover」のほうで喋る
        if (!list(ev.to).some(id => id !== ev.m)) say('support', 0.9, who(ev.m, { v }));
        else if (res.length < list(ev.to).length) say('supportFoe', 0.9, who(ev.m, { v }));   // 全員によけられたら「相手こまってる」は変
      }
      if (ev.spread && hits > 1) say('spread', 1.4, {});
      res.forEach((x, i) => this._result(x, i ? (c, n, a, b, d) => say(c, n * 0.6, a, b, d) : say, who, v, false, heavy));
    }

    /* 当たった・かわした。大きい瞬間ほど人数が増える */
    _result(x, say, who, v, quiet, heavy) {
      const M = this.mem, D = who(x.m), left = x.max > 0 ? x.hp / x.max : 0.4, cut = x.max > 0 && x.dmg >= 0 ? x.dmg / x.max : 0.25;
      const c = who(x.by, { v, t: D.m, ok: left >= 0.5, weak: left < 0.3, deep: cut >= 0.35, more: D.more });
      c.lead = c.side === this.scene.top;
      if (x.t === 'dodge') {
        say(heavy ? 'dodgeBig' : 'dodge', heavy ? 6 : 2.4, c, heavy ? 2.2 : 1.3);
        if (M.order[x.m] === 'dodge') say('shoutHit', 2, D, 1.6, 0.6);
        return;
      }
      if (x.t !== 'hit') return;
      if (x.cover) say('cover', 2, c, 1.6);
      if (x.endure) { say('endure', 7, c, 2.6); say('shoutHit', 1.4, D, 1.8, 0.8); return; }   // 耐えるのは「ふんばれ！」を聞いた時だけ
      const down = x.hp <= 0;                                // 倒れたら「faint」のほうで叫ぶ
      if (c.side != null && c.side === D.side && x.by !== x.m) { say('friendly', 1.8, c, 1.4); return; }
      if (x.read) say('read', 1.4, c, 1.5, 0.2);
      else if (x.lost && !down) say('readLost', 1, D, 1.5, 0.2);
      if (x.combo) say('combo', 1.4, c, 1.5, 0.2);
      if (x.hits && x.hits.length > 2) say('multi', 1, c);
      /* feel は「当たりの良し悪し」で、減った量やない。4割減っとるのに「ほぼ無傷ｗ」と言わせん */
      const k = cut >= 0.4 || (x.feel === 'big' && cut >= 0.18) ? 'hitBig' : cut < 0.12 ? 'hitSmall' : x.feel === 'small' ? 'hitShallow' : 'hit';
      if (down) say('finish', 0.8, c, 0.9);
      else if (!quiet) say(k, k === 'hitBig' ? 2.8 : 1.2, c, 1.4);
      if (M.order[x.by] === 'blast' && (down || k === 'hitBig')) say('shoutHit', 1.4, c, 1.6, 0.6);
      if (!down && left < 0.25) say('low', 1.3, c, 1.6, 0.5);
    }

    _faint(ev, view, say, who, mon) {
      const M = this.mem, D = mon(ev.m), A = mon(ev.by), foe = D && A && A.side !== D.side, t = M.prev;
      M.gone.add(ev.m); M.cost = (D && D.cost) || 0;
      const left = D ? this._alive(view, D.side) : 0, lost = !left || (view.sides[D.side] || {}).out;
      const c = who(ev.m, { k: foe ? short(A.name) : '', burn: t.k === 'burn', pois: t.k === 'poison' || t.k === 'toxic' });
      if (lost) c.s = '';                                    // もう負けとる陣営に「まだいける」と言わせん
      say(['faint', t.t === 'tick' && t.m === ev.m ? 'faintTick' : foe ? 'faintBy' : A && A !== D ? 'faintMate' : 'faintSelf'], 7.5, c, 2.4);
      if (foe) {
        const n = M.ko[ev.by] = (M.ko[ev.by] || 0) + 1;
        if (A.cost <= D.cost - 12) say('upset', 1.6, who(ev.by), 1.6, 0.6);
        if (n > 1) say('streak', 1.6, { k: short(A.name), n, side: A.side }, 1.8, 0.8);
      }
      if (left === 1 && !lost) say(view.sides.length === 2 && this._alive(view, 1 - D.side) === 1 ? 'lastBoth' : 'last', 2.6, c, 2.2, 1);
    }

    /* 勝ったほうも虫の息やったか */
    _bare(view, side) { const up = view.mons.filter(m => m && m.side === side && !m.dead); return up.length === 1 && up[0].hp / up[0].maxHp < 0.5; }
    /* どんな終わり方やったか。一方的に終わった試合に「名勝負」と言わせん */
    _ending(ev, view) {
      const mine = view.mons.filter(m => m && m.side === ev.win);
      /* 結果の画面に出る MVP と同じ式（ui_battle.js）。違う子を「MVP」と呼んだら話が食い違う */
      const val = m => { const y = m.tally || {}; return (y.dealt || 0) + ((y.ko || 0) * 40) + ((y.read || 0) + (y.clash || 0) + (y.dodge || 0)) * 12; };
      const best = view.mons.filter(m => m && (!(ev.win >= 0) || m.side === ev.win)).sort((a, b) => val(b) - val(a))[0];
      return {
        m: best ? short(best.name) : '', judge: ev.why === 'judge', cost: ev.why === 'cost', late: view.turn > 14,
        sweep: ev.why === 'wipe' && mine.length > 0 && !mine.some(m => m.dead),
        close: ev.why === 'judge' ? this._lead(view).gap < 0.12 : this._bare(view, ev.win),
        back: this.mem.behind[ev.win] > 0.3
      };
    }

    _chat(view, out) {
      const r = this.rng, on = view.mons.filter(m => m && m.slot >= 0 && !m.dead);
      if (this.load > 7) return;                             // 盛り上がっとる最中に世間話はせん
      const weak = on.filter(m => m.maxHp > 0 && m.hp / m.maxHp < 0.3), d = r.next(), L = this._lead(view);
      /* 見せたことのある攻撃技を、強い順に（cd＝あと何ターンで撃てるか）。まだ出しとらん技の名前を客席が呼んだら、手の内をばらしてしまう */
      const arms = m => list(m.moves).map((v, i) => ({ v, cd: list(m.cd)[i] || 0, seen: !m.seen || m.seen[i] })).filter(x => x.v && x.seen && x.v.kind !== 'support').sort((a, b) => b.v.power - a.v.power);
      let cat = 'idle', ctx = { open: L.gap < 0.3, ready: on.some(m => { const a = arms(m)[0]; return a && !a.cd && a.v.power >= 42; }) };
      if (view.phase === 'over') { cat = view.why === 'giveup' ? 'endQuit' : 'end'; ctx = this.mem.end || {}; }   // 終わった後の余韻
      else if (d > 0.88 && L.gap < 0.12 && view.turn > 3) cat = 'idleEven';   // ぼろ負けしとる時に「互角だな」と言わせん
      else if (d > 0.88 && L.gap > 0.3) { cat = 'idleGap'; ctx = this._team(view, L.side); }
      else if (view.phase === 'replace' && d < 0.5 && this._choice(view)) cat = 'need';
      else if (weak.length && d < 0.28) { cat = 'idleLow'; ctx = this._who(view, weak[r.int(0, weak.length - 1)].id); }
      else if (on.length && d < 0.5) {
        const m = on[r.int(0, on.length - 1)], A = arms(m), can = A.find(x => !x.cd), top = A[0] && A[0].cd ? A[0] : null;
        cat = 'idleName'; ctx = this._who(view, m.id, { v: can ? short(can.v.name) : '', w: top ? short(top.v.name) : '', n: top ? top.cd : '' });
      }
      this._put(out, cat, ctx, r.range(0, 0.6), true);
    }

    /* いちばん押しとる陣営と、2番手との差（残り体力と所持コストの割合で見る） */
    _lead(view) {
      const rate = s => {
        const ms = view.mons.filter(m => m && m.side === s.id && m.maxHp > 0);
        const hp = ms.reduce((a, m) => a + (m.dead ? 0 : m.hp / m.maxHp), 0) / Math.max(1, ms.length);
        return hp * 0.65 + (s.ownMax > 0 ? Math.min(1, s.own / s.ownMax * 2) : 1) * 0.35;
      };
      const v = view.sides.filter(s => s && !s.out).map(s => ({ side: s.id, v: rate(s) })).sort((a, b) => b.v - a.v);
      return v.length > 1 ? { side: v[0].side, gap: v[0].v - v[1].v } : { side: 0, gap: 0.2 };
    }

    /* n 人ぶんの声を、span 秒に散らす。人の反応は早い側に固まるけん、前のめりに配る */
    _crowd(out, cat, n, ctx, span, from) {
      const r = this.rng, last = [].concat(cat).pop(), mood = last in MOOD ? MOOD[last] : 'hot';
      n *= Math.max(0, Math.min(1, this.volume));
      if (n < 2) n /= 1 + this.load / 14;
      const k = Math.floor(n) + (r.next() < n % 1 ? 1 : 0);
      for (let i = 0; i < k; i++) {
        const u = r.next();
        this._put(out, i % 4 === 3 && mood ? mood : cat, ctx, (from || 0) + 0.2 + (span || 1.2) * u * Math.sqrt(u));
      }
    }
    _put(out, cat, ctx, after, calm) {
      const l = this._line(cat, ctx) || this._line('any', ctx);
      if (!l) return;
      const r = this.rng, c = { text: l.text, size: 'm', pos: 'flow', kind: 'npc' }, side = l.raw.includes('{s}') && StCfg.SIDE[ctx.side];
      /* 陣営の応援は、その色で打つ人がまあまあおる */
      if (r.next() < (side ? 0.3 : 0.09)) c.color = side ? side.col : COLS[r.int(0, COLS.length - 1)];
      /* 世間話を大文字や真ん中どめで打つ人はおらん */
      if (r.next() < 0.045 && !calm) c.size = 'l';
      /* 流れる声は上の段から埋まる。止まる声まで上に置くと、重なって両方読めんくなるけん、下を多めに */
      if (r.next() < 0.045 && !calm) c.pos = r.next() < 0.3 ? 'top' : 'bottom';
      this.load++;
      /* 長い文ほど打つのに時間がかかる。これを入れんと、16文字が0.2秒で出てきて人に見えん */
      out.push({ after: Math.round((after + Math.min(0.8, l.text.length * 0.04)) * 100) / 100, c });
    }

    /* 最近出とらん1行を選んで埋める。のばす言葉と名前入りは、長さや名前が違えばもう少し許す。
       ただし続けては出さん（3人のうち2人が「倒したあ！」やと機械に見える）。揃って当たり前の 888 と ｗｗｗ は別 */
    _line(cat, ctx) {
      const all = Object.assign({}, this.scene, ctx), R = this.recent, seen = raw => R.reduce((a, x) => a + (x.raw === raw ? 1 : 0), 0);
      const fits = raw => (raw.match(/\{[?!]?\w+\}/g) || []).every(k => !!all[k.replace(/\W/g, '')] === (k[1] !== '!'));
      const fresh = raw => seen(raw) < (raw.includes('~') ? 3 : /\{\w/.test(raw) ? 2 : 1) && (/^[8ｗ]/.test(raw) || !R.slice(-8).some(x => x.raw === raw));
      const ok = [].concat(cat).flatMap(k => LINES[k]).filter(raw => fits(raw) && fresh(raw));
      for (let t = 0; t < 6 && ok.length; t++) {
        const raw = ok.splice(this.rng.int(0, ok.length - 1), 1)[0];
        /* のばすのが先。名前に「~」が入っとる子を勝手に引きのばさん */
        const text = raw.replace(/\{[?!]\w+\}/g, '').replace(/(.)(~+)/gu, (_, ch, w) => ch.repeat(1 + (w.length > 1 ? this.rng.int(5, 13) : this.rng.int(1, 5))))
          .replace(/\{(\w+)\}/g, (_, k) => all[k]);
        if (R.some(x => x.text === text)) continue;
        R.push({ raw, text });
        if (R.length > MEMORY) R.shift();
        return { raw, text };
      }
      return null;
    }
  }

  return Object.assign(StAudience, { LINES });
})();

/* ============================================================
   四皇スタジアム：弾幕（StDanmaku）
   約束は docs/設計_四皇スタジアム.md §5.6。何を流すかは決めん。ひとりの時の客席の声は audience.js、本物の人の声は net.js から来る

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
  const SOFT = 0.78;                         // 体力の枠（soft）の上で、どれだけ薄くするか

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
      /* ここへかかった分だけ薄くする所 [{x,y,w,h}]（幅と高さに対する割合）。体力の枠は読み合いの材料やけん、声で埋まったら勝負にならん */
      this.soft = [];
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
      if (this.soft.length) {
        g.globalCompositeOperation = 'destination-out'; g.globalAlpha = SOFT;
        for (const r of this.soft) g.fillRect(Math.round(r.x * W), Math.round(r.y * cv.height), Math.round(r.w * W), Math.round(r.h * cv.height));
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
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

/* ============================================================
   四皇スタジアム：QRコード（docs/設計_四皇スタジアム.md §3）

   「スマホで参加」の入口。カメラを向けるだけで部屋に入れるようにする。
   外のライブラリも、ウェブのQR作成サービスも使わん（部屋の住所を外へ漏らさんため）。

   JIS X 0510 の「8ビットバイト」だけ。URLは小文字と記号が混ざるけん、これ1つで足りる。
   DOM にも Node にも頼らん。サーバーの端末に出すほう（server/lan.js）も同じこれを使う。

     StQR.encode(text, {ecl:'M'})                       → { size, version, ecl, mask, get(x,y) }
     StQR.draw(ctx, x, y, px, text, {fg,bg,quiet,ecl})  → 描いた一辺（px は1マスの大きさ）
     StQR.canvas(text, {px,fg,bg,quiet,ecl})            → 描き終わった canvas（画面側だけ）
   ============================================================ */
const StQR = (() => {

  /* 規格の表。添字は「バージョン−1」。ECC＝1ブロックの訂正バイト数、BLK＝ブロックの数 */
  const ECC = {
    L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28,
      28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
      26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30,
      28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28,
      30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  };
  const BLK = {
    L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8,
      8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
      17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20,
      23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25,
      25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  };
  const LEVEL = ['L', 'M', 'Q', 'H'];              // 汚れに強い順（右ほど強い）
  const LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };   // 形式情報に書く番号。並びが飛んどるのは規格どおり

  /* ---- 訂正符号の計算台（GF(256)、x^8+x^4+x^3+x^2+1） ---- */
  const EXP = new Uint8Array(510), LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = EXP[i + 255] = x; LOG[x] = i;
    x <<= 1; if (x & 256) x ^= 0x11D;
  }
  const mul = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0;

  function generator(n) {                          // (x−α^0)(x−α^1)… の係数。先頭の1は省く
    let g = [1];
    for (let i = 0; i < n; i++) {
      const h = g.concat(0);
      for (let j = 0; j < g.length; j++) h[j + 1] ^= mul(g[j], EXP[i]);
      g = h;
    }
    return g.slice(1);
  }
  function remainder(data, gen) {
    const r = new Array(gen.length).fill(0);
    for (const b of data) {
      const k = b ^ r.shift(); r.push(0);
      if (k) for (let i = 0; i < r.length; i++) r[i] ^= mul(gen[i], k);
    }
    return r;
  }

  /* TextEncoder は使わん。サーバーが素の vm の中でこれを動かすと、そこには無いけん */
  function utf8(text) {
    const o = [];
    for (const ch of text) {
      let c = ch.codePointAt(0);
      if (c >= 0xD800 && c <= 0xDFFF) c = 0xFFFD;  // 絵文字の片割れ。そのまま書くと全体が文字化けする
      if (c < 0x80) o.push(c);
      else if (c < 0x800) o.push(192 | c >> 6, 128 | c & 63);
      else if (c < 0x10000) o.push(224 | c >> 12, 128 | c >> 6 & 63, 128 | c & 63);
      else o.push(240 | c >> 18, 128 | c >> 12 & 63, 128 | c >> 6 & 63, 128 | c & 63);
    }
    return o;
  }

  /* 目印（すみの四角・点線・形式情報）を引いた残りに入るバイト数 */
  function rawBytes(v) {
    let n = (16 * v + 128) * v + 64;
    if (v > 1) { const a = Math.floor(v / 7) + 2; n -= (25 * a - 10) * a - 55; }
    if (v > 6) n -= 36;
    return n >> 3;
  }
  const dataBytes = (v, e) => rawBytes(v) - ECC[e][v - 1] * BLK[e][v - 1];
  const room = (v, e) => dataBytes(v, e) - (v < 10 ? 2 : 3);   // 頭の「種類と長さ」のぶんを引く

  /* 文字列 → 訂正符号つきのバイト列（ブロックごとに混ぜ合わせたもの） */
  function codewords(bytes, v, e) {
    const cap = dataBytes(v, e), d = [];
    let acc = 4, bits = 4;                         // 4＝バイトモード
    const put = (val, n) => {
      acc = acc << n | val; bits += n;
      while (bits >= 8) { bits -= 8; d.push(acc >> bits & 255); }
      acc &= (1 << bits) - 1;
    };
    put(bytes.length, v < 10 ? 8 : 16);
    for (const b of bytes) put(b, 8);
    put(0, 4);                                     // 終わりの印。バイトモードは必ず4ビット余る
    for (let p = 0xEC; d.length < cap; p ^= 0xEC ^ 0x11) d.push(p);

    /* 汚れが1か所に固まっても1ブロックに集中せんよう、ばらして並べる */
    const nb = BLK[e][v - 1], ne = ECC[e][v - 1], gen = generator(ne);
    const short = Math.floor(cap / nb), longs = cap % nb, blocks = [];
    for (let i = 0, p = 0; i < nb; i++) {
      const n = short + (i >= nb - longs ? 1 : 0), part = d.slice(p, p + n);
      blocks.push({ part, ecc: remainder(part, gen) }); p += n;
    }
    const out = [];
    for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.part.length) out.push(b.part[i]);
    for (let i = 0; i < ne; i++) for (const b of blocks) out.push(b.ecc[i]);
    return out;
  }

  /* 小さい四角（位置合わせ）の中心。端は決まっとって、間は均等・必ず偶数 */
  function alignAt(v) {
    if (v < 2) return [];
    const a = Math.floor(v / 7) + 2, step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (a * 2 - 2)) * 2;
    const o = [6];
    for (let i = 0, p = v * 4 + 10; i < a - 1; i++, p -= step) o.splice(1, 0, p);
    return o;
  }

  function bch(val, poly, n) {                     // 形式・型番情報に付ける短い訂正符号
    let r = val << n;
    for (let i = 31 - Math.clz32(r); i >= n; i--) if (r >> i & 1) r ^= poly << (i - n);
    return val << n | r;
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x, y) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
    (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0
  ];

  /* 読みにくさの点数。同じ色の続き・2×2のかたまり・すみの四角に似た並び・白黒の偏り */
  function penalty(m, n) {
    let s = 0, dark = 0;
    for (let k = 0; k < 2; k++) for (let i = 0; i < n; i++) {
      let run = 0, last = -1, win = 0;
      for (let j = 0; j < n + 4; j++) {            // 4つ先まで＝外の余白も「白」として見る
        const c = j >= n ? 0 : k ? m[j * n + i] : m[i * n + j];
        win = (win << 1 | c) & 0xFFF;
        if (win === 0x5D0 || win === 0x0BA) s += 40;
        if (j >= n) continue;
        if (c === last) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else { last = c; run = 1; }
        if (!k) dark += c;
      }
    }
    for (let y = 1; y < n; y++) for (let x = 1; x < n; x++) {
      const i = y * n + x, c = m[i];
      if (c === m[i - 1] && c === m[i - n] && c === m[i - n - 1]) s += 3;
    }
    return s + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  }

  function build(bytes, v, e) {
    const n = v * 4 + 17, m = new Uint8Array(n * n), fix = new Uint8Array(n * n);
    const set = (x, y, c) => { if (x >= 0 && y >= 0 && x < n && y < n) { m[y * n + x] = c ? 1 : 0; fix[y * n + x] = 1; } };
    const square = (cx, cy, r, white) => {
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) set(cx + x, cy + y, !white.includes(Math.max(Math.abs(x), Math.abs(y))));
    };
    for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const at = alignAt(v), z = at.length - 1;
    at.forEach((x, i) => at.forEach((y, j) => {
      if (!(i === 0 && j === 0 || i === 0 && j === z || i === z && j === 0)) square(x, y, 2, [1]);
    }));
    square(3, 3, 4, [2, 4]); square(n - 4, 3, 4, [2, 4]); square(3, n - 4, 4, [2, 4]);
    const format = mask => {
      const f = bch(LEVEL_BITS[e] << 3 | mask, 0x537, 10) ^ 0x5412, bit = i => f >> i & 1;
      for (let i = 0; i < 6; i++) { set(8, i, bit(i)); set(14 - i - 9, 8, bit(i + 9)); }
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
      set(8, n - 8, 1);
    };
    format(0);                                     // 先に場所だけ押さえる（中身は柄が決まってから）
    if (v > 6) {
      const f = bch(v, 0x1F25, 12);
      for (let i = 0; i < 18; i++) {
        const a = n - 11 + i % 3, b = Math.floor(i / 3), c = f >> i & 1;
        set(a, b, c); set(b, a, c);
      }
    }

    /* 右下から2列ずつ、上がって下がってを繰り返して置く。縦の点線（6列目）はまたぐ */
    const code = codewords(bytes, v, e);
    let k = 0, up = true;
    for (let r = n - 1; r > 0; r -= 2, up = !up) {
      if (r === 6) r = 5;
      for (let j = 0; j < n; j++) for (let x = r; x > r - 2; x--) {
        const i = (up ? n - 1 - j : j) * n + x;
        if (fix[i]) continue;
        m[i] = k < code.length * 8 ? code[k >> 3] >> (7 - (k & 7)) & 1 : 0; k++;
      }
    }

    /* 8通りの柄を全部試して、いちばん読みやすいのを採る */
    const flip = mask => { const f = MASKS[mask]; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fix[y * n + x] && f(x, y)) m[y * n + x] ^= 1; };
    let best = 0, low = Infinity;
    for (let i = 0; i < 8; i++) {
      flip(i); format(i);
      const p = penalty(m, n); if (p < low) { low = p; best = i; }
      flip(i);                                     // もう一度かければ元に戻る
    }
    flip(best); format(best);
    return { size: n, version: v, ecl: e, mask: best, get: (x, y) => x >= 0 && y >= 0 && x < n && y < n && m[y * n + x] === 1 };
  }

  /* 毎フレーム draw しても作り直さんように、直近のぶんは取っておく */
  const cache = new Map();

  function encode(text, opt) {
    text = String(text);
    let e = String(opt && opt.ecl || 'M').toUpperCase();
    if (!ECC[e]) e = 'M';
    const key = e + text, hit = cache.get(key);
    if (hit) return hit;
    const bytes = utf8(text);
    let v = 1;
    while (v <= 40 && room(v, e) < bytes.length) v++;
    if (v > 40) throw new RangeError('QRコードに入りきらない長さです');
    /* 大きさが変わらんなら、訂正を強いほうへ上げとく。指や反射で欠けても読める */
    for (const s of LEVEL.slice(LEVEL.indexOf(e) + 1)) if (room(v, s) >= bytes.length) e = s;
    const q = build(bytes, v, e);
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    cache.set(key, q);
    return q;
  }

  /* fg は bg より暗くすること。白黒が逆やと読めんスマホがある */
  function draw(ctx, x, y, px, text, opt) {
    const o = opt || {}, q = encode(text, o), z = o.quiet == null ? 4 : o.quiet, w = (q.size + z * 2) * px;
    if (o.bg !== null) { ctx.fillStyle = o.bg || '#fff'; ctx.fillRect(x, y, w, w); }
    ctx.fillStyle = o.fg || '#000';
    for (let j = 0; j < q.size; j++) for (let i = 0; i < q.size; i++) {
      if (!q.get(i, j)) continue;
      const from = i; while (q.get(i + 1, j)) i++;   // 横につながったマスは1本で塗る（継ぎ目の線も出らん）
      ctx.fillRect(x + (z + from) * px, y + (z + j) * px, (i - from + 1) * px, px);
    }
    return w;
  }

  function canvas(text, opt) {
    const o = opt || {}, px = o.px || 6, c = document.createElement('canvas');
    c.width = c.height = (encode(text, o).size + (o.quiet == null ? 4 : o.quiet) * 2) * px;
    draw(c.getContext('2d'), 0, 0, px, text, o);
    return c;
  }

  return { encode, draw, canvas };
})();

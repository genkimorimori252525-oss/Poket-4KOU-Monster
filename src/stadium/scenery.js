/* ============================================================
   四皇スタジアム：背景・観客席・足場（docs/設計_四皇スタジアム.md §5.5）

   画像は1枚も使わん。論理 384×216 の点を全部ここで描く。
   ・動かんもの（空・客席の骨組み・地面）は set() で1回だけ焼く
   ・客席の群衆も「コマの束」にして焼いとく。毎フレームは切って貼るだけ
   ・揺らぎは hash3 か自分の RNG。素の乱数は使わん（掟1）
   ・時計は update(dt) だけ。ブラウザのタイマーは使わん
   ・draw() は 384×216 のまわりに 8px だけはみ出して描く。技で画面を揺らしても端が切れんようにするため

   並びは  1 色と焼き台 / 2 景色の部品 / 3 名もない観客 / 4 本物の観戦者 /
           5 掲示板の文字 / 6 足場 / 7 会場ごとの絵 / 8 本体
   ============================================================ */
const StScenery = (() => {

  const W = 384, H = 216;
  const B = 8;                  // はみ出して焼く幅。技で画面が揺れても端に隙間を出さんため
  const WALL = 81, FLOOR = 91;  // 客席の前の壁の上端／地面の始まり
  const TAU = Math.PI * 2;
  const FACE = 'px "DotGothic16","MS Gothic","Hiragino Kaku Gothic ProN",monospace';

  const cl = (v, a, b) => v < a ? a : v > b ? b : v;
  const R = Math.round, fl = Math.floor;

  /* ============================================================
     1. 色と焼き台
     ============================================================ */

  /* 色は 0xRRGGBB の整数で持つ（混ぜる計算が多いけん、文字列のままやと重い） */
  const hx = s => typeof s === 'string' ? parseInt(s.slice(1), 16) : s;
  const mix = (a, b, t) => {
    const ar = a >> 16, ag = a >> 8 & 255, ab = a & 255;
    return (R(ar + ((b >> 16) - ar) * t) << 16) | (R(ag + ((b >> 8 & 255) - ag) * t) << 8) | R(ab + ((b & 255) - ab) * t);
  };
  const css = c => '#' + (0x1000000 + c).toString(16).slice(1);
  const rgba = (c, a) => 'rgba(' + (c >> 16) + ',' + (c >> 8 & 255) + ',' + (c & 255) + ',' + a + ')';
  const lerpN = (cols, t) => {
    const n = cols.length - 1, u = cl(t, 0, 1) * n, i = Math.min(n - 1, fl(u)); return mix(cols[i], cols[i + 1], u - i);
  };
  /* パレットは '#rrggbb' で書いて、ここで一括して整数にする */
  const pal = o => {
    const r = {};
    for (const k in o) r[k] = Array.isArray(o[k]) ? o[k].map(hx) : typeof o[k] === 'string' && o[k][0] === '#' ? hx(o[k]) : o[k]; return r;
  };

  /* 陣営の色。番号（0〜3）でも '#rrggbb' でも受ける */
  const sideCol = c => {
    const S = typeof c === 'number' && typeof StCfg !== 'undefined' && StCfg.SIDE[c]; return S ? hx(S.col) : c == null ? undefined : hx(c);
  };

  /* 網点のしきい値。色の境目を「にじみ」やのうて「点の混ざり」にする */
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const dith = (x, y) => (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;

  /* なめらかなむら（地面の色むら・星雲） */
  function noise(x, y, s) {
    const i = fl(x), j = fl(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
    return (hash3(i, j, s) * (1 - a) + hash3(i + 1, j, s) * a) * (1 - b) + (hash3(i, j + 1, s) * (1 - a) + hash3(i + 1, j + 1, s) * a) * b;
  }
  /* ひび割れ模様。戻り値＝境目までの遠さ（0が境目）。id は CELL.id */
  const CELL = { id: 0 };
  function cells(x, y, s) {
    const i = fl(x), j = fl(y); let f1 = 9, f2 = 9;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const dx = i + a + 0.15 + 0.7 * hash3(i + a, j + b, s) - x, dy = j + b + 0.15 + 0.7 * hash3(i + a, j + b, s + 1) - y,
        d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) { f2 = f1; f1 = d; CELL.id = (i + a) * 57 + (j + b) * 131; } else if (d < f2) f2 = d;
    }
    return f2 - f1;
  }

  /* 焼き台。canvas の図形はふちがぼけるけん、点を自分で置く。(ox,oy) は原点のずらし */
  class Px {
    constructor(w, h, ox, oy) { this.w = w; this.h = h; this.ox = ox || 0; this.oy = oy || 0; this.d = new Uint32Array(w * h); }
    p(x, y, c, al) {
      x += this.ox; y += this.oy;
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
      const i = y * this.w + x;
      if (al === undefined || al >= 1) { this.d[i] = (0xff000000 | (c & 255) << 16 | (c & 0xff00) | c >> 16) >>> 0; return; }
      if (!(al > 0)) return;
      const o = this.d[i], oa = (o >>> 24) / 255, na = al + oa * (1 - al), k = al / na, r = o & 255, g = o >> 8 & 255, b = o >> 16 & 255;
      this.d[i] = (
        R(na * 255) << 24 | R(b + ((c & 255) - b) * k) << 16 | R(g + ((c >> 8 & 255) - g) * k) << 8 | R(r + ((c >> 16) - r) * k)
      ) >>> 0;
    }
    get(x, y) {
      x += this.ox; y += this.oy; if (x < 0 || y < 0 || x >= this.w || y >= this.h) return -1;
      const o = this.d[y * this.w + x]; return o >>> 24 ? (o & 255) << 16 | (o & 0xff00) | o >> 16 & 255 : -1;
    }
    /* 今ある色へ混ぜる（影・照り） */
    mul(x, y, c, t) { const o = this.get(x, y); if (o >= 0) this.p(x, y, mix(o, c, t)); }
    row(x0, x1, y, c, al) { for (let x = x0; x <= x1; x++) this.p(x, y, c, al); }
    col(x, y0, y1, c, al) { for (let y = y0; y <= y1; y++) this.p(x, y, c, al); }
    r(x, y, w, h, c, al) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.p(x + i, y + j, c, al); }
    ell(cx, cy, rx, ry, c, al) {
      for (let y = fl(cy - ry); y <= Math.ceil(cy + ry); y++) {
        const v = (y + 0.5 - cy) / ry; if (v <= -1 || v >= 1) continue;
        const s = rx * Math.sqrt(1 - v * v); this.row(R(cx - s), R(cx + s) - 1, y, c, al);
      }
    }
    line(x0, y0, x1, y1, c, al) {
      const n = Math.max(1, Math.abs(R(x1 - x0)), Math.abs(R(y1 - y0)));
      for (let i = 0; i <= n; i++) this.p(R(x0 + (x1 - x0) * i / n), R(y0 + (y1 - y0) * i / n), c, al);
    }
    poly(pts, c, al) {
      let a = 1e9, b = -1e9; for (const q of pts) { a = Math.min(a, q[1]); b = Math.max(b, q[1]); }
      for (let y = fl(a); y <= Math.ceil(b); y++) {
        const yy = y + 0.5, xs = [];
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          if ((p[1] <= yy) !== (q[1] <= yy)) xs.push(p[0] + (yy - p[1]) / (q[1] - p[1]) * (q[0] - p[0]));
        }
        xs.sort((m, n) => m - n);
        for (let i = 0; i + 1 < xs.length; i += 2) this.row(R(xs[i]), R(xs[i + 1]) - 1, y, c, al);
      }
    }
    /* 文字で書いた絵を置く。map に無い文字は透明 */
    art(x, y, rows, map) {
      for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
        const c = map[rows[j][i]]; if (c !== undefined) this.p(x + i, y + j, c);
      }
    }
    /* 空：平らな帯。帯と帯の境目だけ網点で混ぜる */
    sky(cols, y0, y1, k) {
      const n = cols.length - 1; k = k === undefined ? 0.3 : k;
      for (let y = -this.oy; y < this.h - this.oy; y++) {
        const t = cl((y - y0) / (y1 - y0), 0, 0.9999) * n, i = fl(t), f = t - i, m = f > 1 - k ? (f - 1 + k) / k : 0;
        for (let x = -this.ox; x < this.w - this.ox; x++) this.p(x, y, m > dith(x, y) ? cols[i + 1] : cols[i]);
      }
    }
    /* 別の焼き台を貼る（透明なところは抜く） */
    put(o, x, y) {
      for (let j = 0; j < o.h; j++) for (let i = 0; i < o.w; i++) {
        const v = o.d[j * o.w + i], a = v >>> 24;
        if (a) this.p(x + i, y + j, (v & 255) << 16 | (v & 0xff00) | v >> 16 & 255, a === 255 ? undefined : a / 255);
      }
    }
    /* 不透明なところのふちを取る */
    outline(c, al) {
      const s = this.d.slice(), w = this.w, h = this.h, A = (x, y) => x >= 0 && y >= 0 && x < w && y < h && s[y * w + x] >>> 24 > 200;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!A(x, y) && (A(x - 1, y) || A(x + 1, y) || A(x, y - 1) || A(x, y + 1)))
        this.p(x - this.ox, y - this.oy, c, al);
    }
    cv() {
      const c = mkCv(this.w, this.h), g = c.getContext('2d'), im = g.createImageData(this.w, this.h);
      new Uint32Array(im.data.buffer).set(this.d); g.putImageData(im, 0, 0); return c;
    }
  }
  /* 画面いっぱい（はみ出しぶん込み）の焼き台 */
  const full = (y0, y1) => new Px(W + 2 * B, y1 - y0, B, -y0);
  /* 焼き台を、置き場所つきの絵にする。u は「何に乗っとるか」（船や浮き台の番号。-1 は動かん） */
  const prop = (p, u) => ({ cv: p.cv(), x: -p.ox, y: -p.oy, u: u === undefined ? -1 : u });

  /* ============================================================
     2. 景色の部品
     ============================================================ */

  /* 雲：大きい玉から順に、外へ向かって小さくしながら並べる。同じ大きさの玉を並べると、巻いた布団に見える。
     光はならした高さから当てる（玉1つずつに影をつけると、ひび割れた岩に見える）。
     smoke を立てると「下から照らされる煙」になる（底が平らやと煙に見えんけん、形も変える） */
  const cloud = (seed, w, h, c, smoke) => cloudPx(seed, w, h, c, smoke).cv();
  function cloudPx(seed, w, h, c, smoke) {
    const r = new RNG(seed), p = new Px(w, h), D = [], base = h - 1;
    const add = (x, y, q, z) => { q = Math.min(q, x - 0.5, w - x - 0.5, y - 0.2); if (q > 1.2) D.push([x, y, q, z || 0]); };
    if (smoke) {
      for (let i = 0; i < 12; i++) {
        const a = i * 2.4, k = Math.sqrt((i + 0.5) / 12), q = h * r.range(0.20, 0.30) * (1.25 - k * 0.45);
        D.push([w / 2 + Math.cos(a) * k * (w / 2 - q - 1), h / 2 + Math.sin(a) * k * (h / 2 - q - 1), q, (1 - k) * 3]);
      }
    } else {
      const heap = (cx, top, span) => {  // こんもり1つぶん
        const q = top * 0.47; add(cx, base - top + q, q); add(cx - q * 0.55, base - q * 0.75, q * 0.82, 1);
        add(cx + q * 0.6, base - q * 0.7, q * 0.78, 1); add(cx, base - q * 0.42, q * 0.7, 1);
        for (let i = 0; i < 4; i++) {  // 肩ともくもく
          const a = -Math.PI * (0.14 + 0.24 * i + r.range(-0.04, 0.04)), e = q * r.range(0.42, 0.60);
          add(cx + Math.cos(a) * q * 0.86, base - top + q + Math.sin(a) * q * 0.62, e, -1);
        }
        for (const d of [-1, 1]) for (let x = q * 1.0, e = q * r.range(0.66, 0.8); x < span && e > 1.6;) {  // すそ
          add(cx + d * x, base - e * 0.62, e, 2); if (r.next() < 0.6) add(cx + d * (x + e * 0.2), base - e * 1.25, e * 0.6, 0);
          x += e * r.range(0.95, 1.25); e *= r.range(0.70, 0.88);
        }
      };
      const f = r.next() < 0.5 ? 1 : -1, m = w / 2 + f * w * r.range(0.04, 0.12), wide = w / h > 3.1;
      heap(m, h - 1.5, w / 2); if (wide || w > 100) heap(w / 2 - f * w * r.range(0.24, 0.30), h * r.range(0.52, 0.66), w * 0.24);
    }
    const Z = new Float32Array(w * h).fill(-1);
    for (const [cx, cy, q, z0] of D) for (let y = Math.max(0, fl(cy - q)); y <= Math.min(base, cy + q); y++)
      for (let x = Math.max(0, fl(cx - q)); x < Math.min(w, cx + q + 1); x++) {
      const dx = (x + 0.5 - cx) / q, dy = (y + 0.5 - cy) / q, e = dx * dx + dy * dy;
      if (e < 1) Z[y * w + x] = Math.max(Z[y * w + x], z0 + Math.sqrt(1 - e) * q + 2);
    }
    /* 高さをならす（縦横1回ずつ） */
    const rr = Math.max(1, R(h / 20)), at = (A, x, y) => Math.max(0, A[cl(y, 0, base) * w + cl(x, 0, w - 1)]);
    const pass = (A, a, b) => Float32Array.from(A, (_, i) => {
      let m = 0; for (let e = -rr; e <= rr; e++) m += at(A, i % w + e * a, fl(i / w) + e * b); return m / (rr * 2 + 1);
    });
    const Q = pass(pass(Z, 1, 0), 0, 1);
    for (let y = 0; y <= base; y++) for (let x = 0; x < w; x++) {
      if (Z[y * w + x] < 0) continue;
      const gx = (at(Q, x + 1, y) - at(Q, x - 1, y)) / 2, gy = (at(Q, x, y + 1) - at(Q, x, y - 1)) / 2,
        n = 1 / Math.sqrt(gx * gx + gy * gy + 1), u = y / base;
      const L = smoke ? (-gy * 0.75 - gx * 0.25 + 0.1) * n + (u - 0.5) * 0.9
        : (gx * 0.46 + gy * 0.74 + 0.42) * n - Math.pow(u, 3) * 0.42 + (1 - u) * 0.12;
      p.p(x, y, L > 0.40 ? c[0] : L > 0.06 ? c[1] : L > -0.30 ? c[2] : c[3]);
    }
    return p;
  }

  /* 山ひとつ。左が日なた、右が日かげ。c=[明,暗,雪の明,雪の暗]、snow は雪の深さ 0〜1。
     尾根の面は、上で細く下で広い帯にする（細い線で入れると、ひび割れに見える） */
  function peak(p, seed, cx, top, base, lw, rw, c, snow) {
    const r = new RNG(seed), o = r.range(0, 1); let m = 0, a = 0, b = 0;
    for (let y = top; y < base; y++) {
      const u = (y - top) / (base - top), k = Math.pow(u, 0.84), d = y - top;
      a = cl(a + r.range(-1.2, 1.2), -2.5, 2.5); b = cl(b + r.range(-1.2, 1.2), -2.5, 2.5);
      m = cl(m + r.range(-1.9, 1.8), -3 - u * 9, 3 + u * 7);
      const x0 = R(cx - lw * k + a * k), x1 = R(cx + rw * k + b * k), mid = R(cx + m);
      for (let x = x0; x <= x1; x++) {
        const zig = Math.abs(((x * 0.13 + seed * 0.37) % 1 + 1) % 1 - 0.5) * 2,
          s = snow > 0 && u < snow * (0.62 + zig * 0.55) + (dith(x, y) - 0.5) * 0.04;
        const left = x < mid, e = left ? mid - x : x - mid, q = ((e - d * (left ? 0.62 : 0.70)) / (left ? 21 : 24) + o + 40) % 1,
          w = 0.06 + u * 0.30, rib = e > 2 && q < w + (dith(x, y) - 0.5) * 0.06;
        const hi = s ? c[2] : c[0], lo = s ? c[3] : c[1]; p.p(x, y, left ? (rib ? mix(hi, lo, 0.62) : hi) : (rib ? mix(lo, hi, 0.42) : lo));
      }
    }
  }
  /* もみの木。c=[明,暗,幹,雪] */
  function fir(p, x, y, h, c, snow) {
    p.col(x, y - 2, y, c[2]);
    for (let j = 0; j < h - 1; j++) {
      const yy = y - h + 1 + j, k = j % 4, w = R(j * 0.26 + k * 0.55);
      for (let i = -w; i <= w; i++)
        p.p(
          x + i, yy,
          snow && (k === 0 || (k === 1 && i < 0)) ? (i <= 0 ? c[3] : mix(c[3], c[1], 0.4)) : i < 0 || (i === 0 && k < 2) ? c[0] : c[1]
        );
    }
  }
  /* 丸い木。c=[明,中,暗,幹] */
  function tree(p, seed, x, y, s, c) {
    const D = [[-0.62, -0.9, 0.62], [0.6, -0.92, 0.60], [0, -1.42, 0.74], [-0.1, -0.78, 0.66]];
    p.r(x - 1, y - R(s * 0.6), 2, R(s * 0.6) + 1, c[3]);
    for (let yy = R(y - s * 2.3); yy < y; yy++) for (let xx = R(x - s * 1.4); xx <= x + s * 1.4; xx++) {
      let z = -9, L = 0;
      for (const [a, b, q] of D) {
        const dx = (xx + 0.5 - x - a * s) / (q * s), dy = (yy + 0.5 - y - b * s) / (q * s), e = dx * dx + dy * dy; if (e >= 1) continue;
        const n = Math.sqrt(1 - e) * q; if (n > z) { z = n; L = -dx * 0.5 - dy * 0.75 + (hash3(xx, yy, seed) - 0.5) * 0.45; }
      }
      if (z > -9) p.p(xx, yy, L > 0.32 ? c[0] : L > -0.22 ? c[1] : c[2]);
    }
  }

  /* 王冠（会場の印）。旗・芝・掲示板に使う。帯の宝石が4つ＝四皇 */
  const CROWN = ['#...#...#', '##.###.##', '#########', '#########', '.#######.'];
  const CROWN_POLY = [[-0.95, -0.44], [-0.46, 0.12], [0, -0.80], [0.46, 0.12], [0.95, -0.44], [0.78, 0.76], [-0.78, 0.76]];
  function inCrown(u, v) {
    for (const [a, b] of [[-0.95, -0.52], [0, -0.92], [0.95, -0.52]]) if ((u - a) * (u - a) + (v - b) * (v - b) < 0.022) return true;
    let c = false;
    for (let i = 0, j = CROWN_POLY.length - 1; i < CROWN_POLY.length; j = i++) {
      const a = CROWN_POLY[i], b = CROWN_POLY[j];
      if ((a[1] > v) !== (b[1] > v) && u < (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    if (!c || (v > 0.25 && v < 0.33)) return false;
    /* 帯の宝石は丸く抜く（四角やと家の窓に見える） */
    const q = Math.abs(u) < 0.4 ? 0.2 : 0.58; return Math.hypot(Math.abs(u) - q, v - 0.545) > 0.095;
  }
  /* 地面に寝かせた王冠。真上から見た比のままやと潰れて読めんけん、奥行きを伸ばして描く */
  const floorCrown = (X, Z) => inCrown(X / 47, -(Z - 4) / 66);

  /* なびく旗（8コマ）。w×h の布が竿の右へ流れる */
  function flagFrames(w, h, paint) {
    const N = 8, cloth = new Px(w, h); paint(cloth);
    const p = new Px((w + 3) * N, h + 6);
    for (let f = 0; f < N; f++) for (let x = 0; x < w; x++) {
      const a = x / w * 5.2 - f / N * TAU, dy = R(Math.sin(a) * (0.3 + x / w * 1.7)), sh = Math.cos(a);
      for (let y = 0; y < h; y++) {
        const c = cloth.get(x, y);
        if (c >= 0) p.p(f * (w + 3) + 1 + x, y + 3 + dy, sh > 0.35 ? mix(c, 0xffffff, 0.18) : sh < -0.35 ? mix(c, 0x101830, 0.24) : c);
      }
    }
    return { cv: p.cv(), w: w + 3, h: h + 6, n: N };
  }
  const crownFlag = (w, h, c, haze) => flagFrames(w, h, p => {
    p.r(0, 0, w, h, haze ? mix(c, haze[0], haze[1]) : c); p.row(0, w - 1, 0, mix(c, 0xffffff, 0.35));
    p.row(0, w - 1, h - 1, mix(c, 0x101830, 0.3)); if (w > 12) p.art((w - 9) >> 1, (h - 5) >> 1, CROWN, { '#': 0xffffff });
  });
  const pennant = (c) => flagFrames(7, 5, p => {
    p.row(0, 5, 0, c); p.row(0, 6, 1, c); p.row(0, 5, 2, c); p.row(0, 3, 3, c); p.row(0, 1, 4, c);
  });

  /* 地面をすべる雲の影。立つ場所に絵は足せんけん、動きはこれで付ける */
  function cloudShade(c, a) {
    const p = new Px(150, 34);
    for (let y = 0; y < 34; y++) for (let x = 0; x < 150; x++) {
      const q = Math.hypot((x - 75) / 75, (y - 17) / 17) + (noise(x * 0.09, y * 0.16, 5) - 0.5) * 0.5;
      if (q < 0.9 && dith(x, y) > q * 0.9 - 0.25) p.p(x, y, c, a);
    }
    return p.cv();
  }
  const drawShade = (sc, g) => {
    for (const [a, y] of [[0, 108], [250, 168]]) g.drawImage(sc.shade, R((sc.t * 6 + a) % (W + 170)) - 160, y);
  };

  /* 光の筋。1段ずつ整数の幅で塗る（斜めの線をぼかさんため）。同じ幅が続く段はまとめて1回で塗る */
  function beam(g, x0, y0, w0, x1, y1, w1, style) {
    g.fillStyle = style;
    const n = R(Math.abs(y1 - y0)), d = y1 > y0 ? 1 : -1, lean = Math.abs(x1 - x0) / n; let px = 0, pw = 0, py = 0, run = 0;
    for (let i = 0; i <= n; i++) {
      const t = i / n, w = Math.max(lean, w0 + (w1 - w0) * t),  // 寝た線は、1段の幅を傾きより細くすると切れる
        x = R(x0 + (x1 - x0) * t - w / 2), ww = Math.max(1, R(w)), y = y0 + i * d;
      if (run && x === px && ww === pw) run++;
      else { if (run) g.fillRect(px, d > 0 ? py : py - run + 1, pw, run); px = x; pw = ww; py = y; run = 1; }
    }
    if (run) g.fillRect(px, d > 0 ? py : py - run + 1, pw, run);
  }
  /* 灯りのにじみ。網点でぼかした光の玉を1枚焼く（毎回だ円を重ねて塗ると、ふちが輪に見える） */
  function halo(rx, ry, c, a) {
    const p = new Px(rx * 2, ry * 2, rx, ry);
    for (let y = -ry; y < ry; y++) for (let x = -rx; x < rx; x++) {
      const d = Math.hypot((x + 0.5) / rx, (y + 0.5) / ry), k = fl(Math.pow(cl(1 - d, 0, 1), 1.5) * 6 + (dith(x, y) - 0.5) * 0.95) / 6;
      if (k > 0) p.p(x, y, c, k * a);
    }
    return Object.assign(prop(p), { px: p });
  }
  const glowAt = (g, o, x, y, a) => { g.globalAlpha = cl(a, 0, 1); g.drawImage(o.cv, x + o.x, y + o.y); g.globalAlpha = 1; };
  /* 点で塗るだ円（動く灯り用） */
  function spot(g, cx, cy, rx, ry, style) {
    g.fillStyle = style;
    for (let y = -ry; y < ry; y++) {
      const v = (y + 0.5) / ry, s = R(rx * Math.sqrt(1 - v * v)); if (s > 0) g.fillRect(cx - s, cy + y, s * 2, 1);
    }
  }

  /* ============================================================
     3. 名もない観客
     ============================================================ */

  /* 大きさ3種（上の段ほど小さい＝遠い）。(x,y) は左下。
     k = {h髪 s肌 b服 d服の影 o境目の影 it手に持つもの ic その色}、arms＝0おろす 1片手 2両手 3両手をV字に。
     上げた手は必ず頭より上へ出す。頭と同じ高さで止めると、手と顔がつながって「色の四角」に見える */
  const SZ = [4, 5, 7], TALL = [5, 7, 9];
  function folk(p, x, y, s, k, lift, arms, sw) {
    const w = SZ[s], o = k.o, up = 0.34;
    if (lift > 1) p.r(x + 1, y - lift, w - 2, lift, o, 0.75);  // 立ち上がったぶんの足
    y -= lift;
    /* まわりの影。うしろの段の人と色が混ざらんように切り分ける */
    p.row(x + 1, x + w - 2, y - TALL[s] - 1, o, up); p.col(x - 1, y - 3, y - 1, o, up * 0.7);
    p.col(x, y - TALL[s], y - 4, o, up); p.col(x + w - 1, y - TALL[s], y - 4, o, up);
    if (s === 0) {  // 幅4・高さ5
      p.r(x, y - 3, 4, 3, k.b); p.p(x + 3, y - 2, k.d); p.p(x + 3, y - 1, k.d);
      p.row(x + 1, x + 2, y - 5, k.h); p.row(x + 1, x + 2, y - 4, k.s);
    } else if (s === 1) {  // 幅5・高さ7
      p.r(x, y - 3, 5, 3, k.b); p.col(x + 4, y - 3, y - 1, k.d); p.row(x + 1, x + 3, y - 4, k.b);
      p.row(x + 1, x + 3, y - 7, k.h); p.p(x + 1, y - 6, k.h); p.row(x + 2, x + 3, y - 6, k.s); p.row(x + 1, x + 3, y - 5, k.s);
    } else {  // 幅7・高さ9
      p.r(x, y - 3, 7, 3, k.b); p.row(x + 1, x + 5, y - 4, k.b); p.col(x + 6, y - 3, y - 1, k.d); p.col(x + 1, y - 2, y - 1, k.d);
      p.row(x + 2, x + 4, y - 9, k.h); p.row(x + 1, x + 5, y - 8, k.h); p.p(x + 1, y - 7, k.h); p.p(x + 5, y - 7, k.h);
      p.row(x + 2, x + 4, y - 7, k.s); p.row(x + 1, x + 5, y - 6, k.s); p.row(x + 2, x + 4, y - 5, k.s);
      p.p(x + 2, y - 6, k.e); p.p(x + 4, y - 6, k.e); if (arms > 1) p.p(x + 3, y - 5, k.m);  // 目と、叫んどる口
    }
    if (!arms) return;
    const v = arms === 3 ? 1 : 0, a = [1, 2, 3][s], h = y - 4 - a, n = [0, 1, 2][s];  // a＝そでの長さ、n＝手の長さ
    const arm = (ax, d) => {
      p.col(ax, h + 1, y - 4, k.b); p.col(ax + d * v, h - n, h, k.s); p.p(ax + d * v, h - n - 1, o, up);
    };
    arm(x + w - 1, 1); if (arms > 1) arm(x, -1);
    if (k.it) hold(p, x + w - 1 + v, h - n - 1, k, s, sw, x - v);
  }
  /* 手に持つもの。1光る棒 2小旗 3うちわ 4頭の上に広げたタオル（x0＝左手の位置） */
  function hold(p, x, y, k, s, sw, x0) {
    if (k.it === 1) {
      /* 根もとは手、先だけ左右に振れる。芯は白く、両わきに色をにじませると「光っとる」ように見える */
      const n = s + 2, hot = mix(k.ic, 0xffffff, 0.72);
      for (let i = 0; i < n; i++) {
        const a = x + R(sw * i / (n - 1) * (0.7 + s * 0.5)), b = y + 1 - i; p.p(a - 1, b, k.ic, 0.42); p.p(a + 1, b, k.ic, 0.42);
        p.p(a, b, i ? hot : k.ic);
        if (i === n - 1) { p.p(a, b - 1, k.ic, 0.5); if (s) { p.p(a - 1, b - 1, k.ic, 0.2); p.p(a + 1, b - 1, k.ic, 0.2); } }
      }
    } else if (k.it === 2) {
      p.col(x, y - 4, y, 0xd8d0c0); p.r(x + 1, y - 4 + (sw > 0 ? 1 : 0), s ? 4 : 3, s ? 3 : 2, k.ic);
      if (s) p.row(x + 1, x + 4, y - 4 + (sw > 0 ? 1 : 0), mix(k.ic, 0xffffff, 0.3));
    } else if (k.it === 3) { x += sw; p.p(x, y, 0xc8b890); p.r(x - 1, y - 3, 3, 3, k.ic); p.p(x - 1, y - 3, mix(k.ic, 0xffffff, 0.5)); }
    else for (let i = x0; i <= x; i++) {
      p.p(i, y, (i - x0) % 4 < 2 ? k.ic : 0xffffff); if (s) p.p(i, y + 1, mix((i - x0) % 4 < 2 ? k.ic : 0xffffff, 0x101830, 0.18));
    }
  }

  /* 観客の番号。hash3 は「等間隔の数」を入れると似た値が続くけん（同じ服が10人並ぶ）、先に混ぜておく */
  const crowdId = (a, b) => {
    let h = Math.imul(a ^ b << 15, 0x5bd1e995); h ^= h >>> 15; h = Math.imul(h, 0x27d4eb2d); return h ^ h >>> 13;
  };

  const SKIN = [0xffd9b8, 0xf2c198, 0xd9a074, 0xa9734c];
  const HAIR = [0x1c1a22, 0x2a2028, 0x3b2a22, 0x4e3626, 0x6e4a2c, 0x23262e, 0xb98a48, 0x8a8e98];
  const WEAR = [0xe9eef4, 0xd24f45, 0x3f74bd, 0xe0b545, 0x54a363, 0x33446b, 0xd585a0, 0xdb8440, 0x8b98aa, 0x4aa4a8, 0x9067b8, 0x2d3038];

  /* その場所の応援の色。大旗はこれで選ぶけん、4陣営の試合なら4色が左から並ぶ */
  const teamAt = (sc, x) => sc.team[cl(fl(x / W * sc.team.length), 0, sc.team.length - 1)];
  /* 応援の大旗。list＝[x, 足元y, 出てくる盛り上がり, 何に乗っとるか]、k＝遠さのかすみ */
  const bigFlags = (sc, P, k, h, list) => list.map(
    ([x, y, v, u]) => ({ x, y, v, h, a: sc.v >= v ? 1 : 0, u: u === undefined ? -1 : u, fr: crownFlag(17, 11, teamAt(sc, x), [P.haze, k]) })
  );

  /* 観客の見た目。陣営の色の服が左右に固まるけん、客席が「応援団」に見える（色も散らからん）。
     haze＝遠さのかすみ。ここを薄くすると奥の四皇モンが人混みに埋もれる。奥の子が立つ右側は、もう一段かすませる */
  function crowdLook(sc, P, haze, it) {
    const n = sc.team.length, zone = x => cl(fl(x / W * n), 0, n - 1), sep = P.sep === undefined ? mix(P.haze, 0x080c20, 0.78) : P.sep;
    const look = (id, x) => {
      const hz = haze + (P.dim || 0) * cl((x - 196) / 26, 0, 1) * cl((372 - x) / 26, 0, 1), T = c => mix(c, P.haze, hz);
      const tc = sc.team[cl(fl(x / W * n + (hash3(id, 3, 8) - 0.5) * 0.24), 0, n - 1)], v = hash3(id, 10, 1), q = hash3(id, 12, 1);
      const b = hash3(id, 6, 1) < P.fan ? mix(tc, hash3(id, 7, 1) < 0.5 ? 0xffffff : 0x101428, hash3(id, 8, 1) * 0.32)
        : WEAR[fl(hash3(id, 9, 1) * WEAR.length)];
      const item = v < it[0] ? 1 : v < it[0] + it[1] ? 2 : v < it[0] + it[1] + it[2] ? 3 : 0;
      /* 光る棒は応援の色が主役。となりの色と白を少しだけ混ぜる（虹色にすると、ただのざらざらに見える） */
      const ic = item === 1 ? (P.flame ? P.light[fl(q * P.light.length)] : q < 0.42 ? tc : q < 0.66 ? mix(tc, 0xffffff, 0.42)
        : q < 0.86 ? mix(tc, P.light[fl(hash3(id, 13, 1) * P.light.length)], 0.55) : P.light[fl(hash3(id, 13, 1) * P.light.length)])
        : mix(tc, P.haze, hz * 0.5);
      const sk = SKIN[fl(hash3(id, 5, 1) * SKIN.length)]; let h = T(HAIR[fl(hash3(id, 4, 1) * HAIR.length)]);
      if (P.rim2) h = mix(h, P.rim2, P.rimK || 0.38);  // 頭のてっぺんに当たる灯り
      return {
        h, s: T(sk), b: T(b), d: T(mix(b, 0x101830, 0.30)), o: sep, e: T(mix(sk, 0x1c1220, 0.7)), m: T(mix(sk, 0x701c24, 0.75)), it: item,
        ic,
        tw: !item && hash3(id, 14, 1) < 0.5 ? mix(tc, P.haze, hz * 0.4) : 0
      };
    };
    look.odd = x => zone(x) & 1; return look;
  }

  /* コマの並び：静か4・わいわい6・大騒ぎ6・ウェーブの立ちかけ1・てっぺん1 */
  const CALM = 4, LIVE = 6, WILD = 6, RISE = 16, TOP = 17, FR = 18;
  const B1 = [0, 1, 1, 0, 0, 0], B2 = [[0, 1, 1, 2, 1, 0], [0, 1, 2, 3, 2, 0], [0, 1, 3, 4, 2, 0]], SW = [-1, -1, 0, 1, 1, 0],
    SW2 = [-2, -1, 1, 2, 1, -1];
  const PADL = 4, PADR = 8;   // 手や旗がはみ出すぶんの余白。無いと隣の束へ食い込んで切れる
  const HEAD = [14, 19, 25];  // 頭の上の余白（跳んで、手を上げて、物を持った高さ）

  function bakeUnits(units) {
    let w = 0, h = 0; for (const u of units) { u.sx = w; u.sw = u.w + PADL + PADR; w += u.sw; h = Math.max(h, u.h); }
    const p = new Px(Math.max(1, w), Math.max(1, h * FR));
    for (let f = 0; f < FR; f++) for (const u of units) {
      p.ox = u.sx + PADL - u.x; p.oy = f * h - u.y;
      for (const q of u.folk) {
        /* となりどうしは、ほぼそろって跳ぶ。1人ずつ勝手に動かすと、応援やのうて砂嵐に見える */
        const a = hash3(q.id, 11, 3), z = hash3(q.id, 5, 9), ph = fl(z * 6), j = z < 0.7 ? 0 : 1,
          li = q.k.it === 1 && hash3(q.id, 15, 3) < (f < CALM ? 0.42 : f < CALM + LIVE ? 0.75 : 1);  // 光る棒は、盛り上がるほど増える
        let lift = 0, arms = 0, sw = 0, k = q.k;
        if (f < CALM) {
          const v = hash3(q.id, f, 21); lift = v < 0.08 ? 1 : 0;
          if (li) { arms = 1; sw = [0, 1, 0, -1][(f + ph) & 3]; } else arms = v > 0.985 ? 1 : 0;
        } else if (f < CALM + LIVE) {
          const i = (f - CALM + (j ? ph : 0)) % 6; lift = a < 0.75 ? B1[i] : 0; sw = SW[(f - CALM + j) % 6];
          arms = li ? 1 : a < 0.42 && i < 4 ? (a < 0.16 ? 2 : 1) : k.it && i < 4 ? 1 : 0;
        } else if (f < RISE) {
          const i = (f - CALM - LIVE + j) % 6; lift = li ? B2[q.s][i] >> 1 : B2[q.s][i]; sw = SW2[i];
          arms = li || k.it ? (a < 0.3 ? 2 : 1) : i > 1 && i < 5 ? 3 : 2;
          if (k.tw && a < 0.3) { k = Object.assign({}, k, { it: 4, ic: k.tw }); arms = 2; }
        } else if (f === RISE) { lift = q.s ? 2 : 1; arms = 1; }
        else {  // ウェーブのてっぺん。立って、タオルを広げて、灯りを浴びる
          lift = 3 + q.s; arms = 2; const L = (c, t) => mix(c, 0xffffff, t);
          k = Object.assign(
            {}, k, { b: L(k.b, 0.24), d: L(k.d, 0.14), h: L(k.h, 0.08), s: L(k.s, 0.22) }, k.tw ? { it: 4, ic: k.tw } : null
          );
        }
        folk(p, q.x, q.y, q.s, k, lift, arms, sw);
      }
    }
    return { cv: p.cv(), h, units };
  }

  /* 段（row）ごとに人を並べて、横に切り分ける。切った束ごとに別のコマを出すけん、
     安いのに客席がうねって見え、ウェーブも走らせられる。
     o.xs(段)＝並べる場所を自分で決める時。o.seat＝本物の席と同じ列（そこに本物が座ったら、この人は描かん） */
  function stand(rows, o) {
    const sz = SZ[o.s], cw = o.cw, uw = cw * o.per, X0 = o.x0 === undefined ? -12 : o.x0, xe = o.x1 === undefined ? W + 12 : o.x1,
      U = new Map();
    rows.forEach((f, ri) => {
      const xs = o.xs ? o.xs(ri) : Array.from({ length: Math.ceil((xe - X0) / cw) }, (_, c) => X0 + c * cw + (ri & 1) * (cw >> 1));
      xs.forEach((x, c) => {
        const id = crowdId(o.seed + ri * 977, c); x += fl(hash3(id, 1, 1) * (cw - sz + 0.99));
        if (x + sz > xe || (o.skip && o.skip(c, ri, x + (sz >> 1)))) return;
        const y = f(x), i = fl((x - X0) / uw); if (!U.has(i)) U.set(i, { top: 1e9, bot: -1e9, folk: [] });
        const u = U.get(i); u.folk.push({ x, y, s: o.s, id, k: o.look(id, x, ri) }); u.top = Math.min(u.top, y); u.bot = Math.max(u.bot, y);
      });
    });
    const out = [...U.keys()].sort((a, b) => a - b).map(i => {
      const u = U.get(i), x = X0 + i * uw, ph = hash3(o.seed, i, 77);
      /* bt＝拍のずれ。左から右へうねり、となりの応援団とは裏拍で跳ねる（掛け合いに見える） */
      return {
        x, y: u.top - HEAD[o.s], w: uw, h: u.bot - u.top + HEAD[o.s] + 1, folk: u.folk, ph, bt: 60 + x / 44 + o.look.odd(x) * 3 + ph * 0.9,
        u: o.u === undefined ? -1 : o.u, hide: false
      };
    });
    return Object.assign(bakeUnits(out), { seat: o.seat || 0 });
  }

  /* ============================================================
     4. 本物の観戦者（1人 9×12 くらい）
     見た目は id から決めるけん、いつ来ても同じ顔・同じ服
     ============================================================ */
  const idNum = id => {
    let h = 0x811c9dc5; const s = String(id); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return h | 0;
  };

  const PHAIR = [0x2a2430, 0x3a2a24, 0x5a3a26, 0x8a5a30, 0xe0b050, 0xd8583c, 0xf090b0, 0x4a78d0, 0xb8c4d8, 0x3f9a6a, 0x7a50b0, 0x20283c];
  const PWEAR = [0xf4f6fa, 0xe8493c, 0x3c82e0, 0xf6c338, 0x48b860, 0xf080a8, 0xf08838, 0x8a5cd0, 0x36c0c8, 0x3a4668, 0x2c2c38, 0xb8e060];
  /* 髪と帽子。横11×縦10、頭は (2,2)〜(8,7)。h髪 Hつや a帽子 A帽子のつや w白 */
  const HEADS = [
    /* みじかい */
    [
      '', '...hhhhh...', '..hHHhhhh..', '..hhhhhhh..', '..h.h.h.h..'
    ],
    /* つんつん */
    [
      '...h.h.h...', '..hhhhhhhh.', '.hhHHhhhh..', '..hhhhhhh..', '..h..h..h..'
    ],
    /* ロング */
    [
      '', '...hhhhh...', '..hHHhhhh..', '.hhhhhhhhh.', '.hhh...hhh.', '.hh.....hh.', '.hh.....hh.', '.hh.....hh.', '.hh.....hh.',
      '.h.......h.'
    ],
    /* ボブ */
    [
      '', '...hhhhh...', '..hHHhhhh..', '.hhhhhhhhh.', '.hhhhhhhhh.', '.hh.....hh.', '.hh.....hh.', '..h.....h..'
    ],
    /* ポニーテール */
    [
      '', '...hhhhh...', '..hHHhhhhh.', '..hhhhhhhhh', '..hh.hh.hhh', '..h......hh', '..........h', '.........hh'
    ],
    /* ふたつ結び */
    [
      '', '...hhhhh...', '..hHHhhhh..', 'hhhhhhhhhhh', 'hhhh.h.hhhh', 'hhh.....hhh', 'hh.......hh', 'hh.......hh', '.h.......h.'
    ],
    /* アフロ */
    [
      '..hhhhhhh..', '.hhHHhhhhh.', '.hHHhhhhhh.', '.hhhhhhhhh.', '.hhhhhhhhh.', '.hh.....hh.'
    ],
    /* キャップ */
    [
      '', '...aaaaa...', '..aAAaaaa..', '..aaaaaaa..', '.bbbbbbbb..', '..h.....h..'
    ],
    /* ニット帽 */
    [
      '.....w.....', '....www....', '...aaaaa...', '..aAaaaaa..', '..wwwwwww..', '..h.....h..'
    ],
    /* はちまき */
    [
      '', '...hhhhh...', '..hHhhhhh..', '..wwaaaww.w', '..h.....hw.', '..........w'
    ],
    /* ねこ耳フード */
    [
      '..a.....a..', '..aa...aa..', '..aAaaaaa..', '.aaaaaaaaa.', '.aa.....aa.', '.aa.....aa.', '.aa.....aa.', '..aa...aa..'
    ],
    /* おだんご */
    [
      '..hh...hh..', '..hhhhhhh..', '..hHHhhhh..', '.hhhhhhhhh.', '..h.hhh.h..'
    ],
    /* かたかけ前髪 */
    [
      '', '...hhhhh...', '..hHHhhhh..', '..hhhhhhhh.', '..hhhhh.hh.', '..hh.....h.', '..h........'
    ],
    /* ぼうず */
    ['', '', '...hhhhh...', '..h.....h..']
  ];
  const PW = 17, PH = 22, PX = 3, PY = 6;  // 1コマの大きさと、体を置く位置（手と持ち物がはみ出すぶん）
  const PIDLE = 0, PBLINK = 1, PWAVE = 2, PCHEER = 3, PJUMP = 4, PN = 5;

  function bakePerson(q, amb) {
    const n = idNum(q.id), h = k => hash3(n, k, 4177), pick = (a, k) => a[fl(h(k) * a.length)], T = c => amb ? mix(c, amb.c, amb.a) : c;
    const wear = pick(PWEAR, 3), style = fl(h(4) * HEADS.length), hat = pick(PWEAR, 5), face = h(6), top = fl(h(7) * 5),
      item = fl(h(8) * 5);
    const side = q.side == null ? pick([0xffe066, 0x7ef0ff, 0xff9ad0, 0xb8ff8a], 9) : sideCol(q.side);
    const skin = T(pick(SKIN, 1)), hair = T(pick(PHAIR, 2)), b = T(wear), bd = T(mix(wear, 0x181830, 0.28)), sd = mix(skin, 0x903828, 0.25),
      eye = 0x1a1420, white = T(0xf6f8fc), gold = T(0xffe066);
    const pants = T(pick([0x2c3a5c, 0x4a4a56, 0x6a4a34, 0x33333f, 0x7888a0], 10)),
      M = { h: hair, H: mix(hair, 0xffffff, 0.35), a: T(hat), A: T(mix(hat, 0xffffff, 0.4)), b: T(mix(hat, 0x101020, 0.35)), w: white };
    const p = new Px(PW * PN, PH);
    for (let f = 0; f < PN; f++) {
      const up = f >= PCHEER, j = f === PJUMP ? 1 : 0; p.ox = f * PW + PX; p.oy = PY;
      p.r(3, 12, 2, 1, pants); p.r(6, 12, 2, 1, pants); p.r(3 - j, 13, 2, 1, 0x20202a); p.r(6 + j, 13, 2, 1, 0x20202a);  // 足
      p.r(2, 8, 7, 1, b); p.r(3, 9, 5, 3, b); p.col(7, 9, 11, bd);  // 胴
      if (top === 1) p.row(3, 7, 10, white); else if (top === 2) p.col(5, 8, 11, white);
      else if (top === 3) { p.p(5, 9, gold); p.row(4, 6, 10, gold); }
      const armU = x => { p.col(x, 6, 8, b); p.col(x, 4, 5, skin); };  // 腕
      if (up) { armU(1); armU(9); } else {
        p.p(1, 9, b); p.p(1, 10, skin); if (f === PWAVE) armU(9); else { p.p(9, 9, bd); p.p(9, 10, skin); }
      }
      p.r(3, 2, 5, 6, skin); p.r(2, 3, 7, 4, skin); p.row(3, 7, 7, sd);  // 頭
      p.p(3, 5, f === PBLINK ? sd : eye); p.p(7, 5, f === PBLINK ? sd : eye);
      if (f >= PWAVE) p.row(4, 6, 6, 0x9a2a30); else p.p(5, 6, sd);
      p.art(0, 0, HEADS[style], M);
      /* サングラス */
      if (face < 0.10) { p.row(2, 8, 5, 0x15151d); p.p(5, 5, skin); }
      /* めがね */
      else if (face < 0.22) for (const x of [2, 4, 6, 8]) p.p(x, 5, 0x30364a);
      else if (face < 0.30) p.r(3, 6, 5, 2, white);  // マスク
      /* ヘッドホン */
      else if (face < 0.40) { p.col(1, 4, 6, T(0xe8493c)); p.col(9, 4, 6, T(0xe8493c)); p.row(3, 7, 1, 0x2a2f3c); }
      /* マフラー（応援しとる側の色） */
      else if (face < 0.54) { p.row(2, 8, 8, side); p.p(8, 9, side); p.p(8, 10, mix(side, 0x101020, 0.25)); }
      /* ここから応援の道具 */
      if (f < PWAVE) continue;
      if (item === 0) { p.col(9, -2, 3, side); p.p(9, -2, 0xffffff); p.col(8, -2, 2, side, 0.35); p.col(10, -2, 2, side, 0.35); }
      else if (item === 1) { p.col(9, -3, 3, 0xefe6d0); p.r(10, -3, 4, 4, side); p.p(13, -3 + (f & 1) * 3, mix(side, 0xffffff, 0.4)); }
      else if (item === 2) { p.p(9, 3, 0xe0c890); p.r(8, -1, 4, 4, side); p.p(9, 0, 0xffffff); p.p(10, 1, 0xffffff); }
      else if (item === 3 && up) { p.row(1, 9, 3, side); p.row(1, 9, 2, mix(side, 0xffffff, 0.4)); }
    }
    p.ox = p.oy = 0;
    if (q.you) { p.outline(0xffd83a); p.outline(0x241a08, 0.85); } else p.outline(0x0c0f18, 0.88);
    return p.cv();
  }

  /* 吹き出し（コメントを打った印）：… ！ ♪ ww */
  const MARKS = [
    ['.........', '.........', '.k..k..k.'], ['....k....', '....k....', '.........', '....k....'],
    ['....kk...', '....k.k..', '...kk....', '...kk....'], ['.........', '.k.k.k.k.', '.kkk.kkk.', '..k...k..']
  ];
  const memo = {};
  function marks() {
    if (memo.marks) return memo.marks;
    const p = new Px(13 * MARKS.length, 11);
    MARKS.forEach((m, i) => {
      p.ox = i * 13; p.r(1, 0, 11, 8, 0x141824); p.r(0, 1, 13, 6, 0x141824); p.r(1, 1, 11, 6, 0xffffff); p.p(11, 6, 0xc8d4e4);
      p.row(5, 7, 7, 0xffffff); p.p(4, 7, 0x141824); p.p(8, 7, 0x141824); p.p(5, 8, 0x141824); p.p(7, 8, 0x141824); p.p(6, 8, 0xffffff);
      p.p(6, 9, 0x141824); p.art(2, 2, m, { k: 0x2a3448 });
    });
    return memo.marks = p.cv();
  }
  function youMark() {
    if (memo.you) return memo.you;
    const p = new Px(9, 7, 1, 1); p.row(0, 6, 0, 0xffe27a); p.row(0, 6, 1, 0xffd02a); p.row(1, 5, 2, 0xffd02a); p.row(2, 4, 3, 0xf0b010);
    p.p(3, 4, 0xf0b010); p.outline(0x241a08);
    return memo.you = p.cv();
  }

  /* 風船（昼の会場の勝利の合図）。4色ならべて焼く */
  function balloonArt(c) {
    const cs = [c, 0xffffff, 0xffd84a, mix(c, 0xffffff, 0.45)], p = new Px(8 * 4, 14);
    cs.forEach((k, i) => {
      p.ox = i * 8 + 1; p.oy = 1; p.ell(3, 3.5, 3, 3.6, k); p.p(1, 2, 0xffffff); p.p(2, 1, 0xffffff); p.p(4, 5, mix(k, 0x101830, 0.28));
      p.p(3, 6, mix(k, 0x101830, 0.28)); p.p(3, 7, mix(k, 0x101830, 0.4)); p.p(2, 8, 0xe8edf4, 0.8); p.p(2, 9, 0xe8edf4, 0.8);
      p.p(3, 10, 0xe8edf4, 0.8); p.p(3, 11, 0xe8edf4, 0.6);
    });
    return p.cv();
  }

  /* ============================================================
     5. 掲示板の文字
     DotGothic16 は16ドットの字。実画素で16の倍数の大きさに焼いた時だけ、字の点と画面の点がぴったり合う。
     舞台の解像度は端末で変わる（論理1点＝実2〜4画素）けん、そのつど合う大きさで焼き直す
     ============================================================ */
  const fontOK = s => { try { return !document.fonts || document.fonts.check('16' + FACE, s || 'あ'); } catch (e) { return true; } };
  /* 論理8pxで書いた時の幅 */
  const meas = s => {
    const m = memo.m || (memo.m = mkCv(1, 1).getContext('2d')); m.font = '16' + FACE; return m.measureText(s).width / 2;
  };
  /* 論理1点が実画素でいくつ分か。技の寄り（カメラ）で少し大きくなっただけなら、今の k のまま。寄るたびに焼き直すと、そこで引っかかる */
  const dots = (g, k) => {
    const m = g.getTransform && g.getTransform(); if (!m) return 2;
    const z = cl(Math.hypot(m.a, m.b), 1, 4); return Math.abs(z - k) > Math.min(0.9, 0.1 + k * 0.3) ? R(z) : k;
  };
  /* 等倍（論理1点＝1画素）では、8ドットに縮めた漢字は線が足らんで読めん。題字と、掲示板の1行目に出る字だけは手で打っておく */
  const GLYPH = {
    '四': '#######|#.#.#.#|#.#.#.#|#.#.#.#|##..###|#.....#|#######',
    '皇': '...#...|.#####.|.#...#.|.#####.|...#...|.#####.|...#...|#######',
    'ス': '.#####.|.....#.|....#..|...##..|..#..#.|.#....#|#......', 'タ': '..#....|..#####|.#....#|#.##.#.|....##.|...##..|.##....',
    'ジ': '.#..#.#|..#....|#.....#|.#...#.|....##.|..##...|##.....', 'ア': '#######|......#|...#.#.|...##..|...#...|..#....|.#.....',
    'ム': '...#...|...#...|..#....|..#.#..|.#...#.|#.####.|###...#',
    '第': '.#...#.|.##..##|#..#...|.#####.|...#.#.|.#####.|.#.#..#|##.#.#.', 'ク': '..#....|..#####|.#....#|#....#.|....#..|..##...|##.....',
    'ォ': '......|...#..|#####.|..##..|.#.#..|#..#..|..##..', 'ー': '.......|.......|.......|#######',
    'ン': '#......|.##...#|......#|.....#.|....#..|..##...|##.....',
    '0': '.###.|#...#|#...#|#...#|#...#|#...#|.###.', '1': '..#|.##|..#|..#|..#|..#|..#',
    '2': '.###.|#...#|....#|...#.|..#..|.#...|#####', '3': '.###.|#...#|....#|..##.|....#|#...#|.###.',
    '4': '...#.|..##.|.#.#.|#..#.|#####|...#.|...#.', '5': '#####|#....|####.|....#|....#|#...#|.###.',
    '6': '..##.|.#...|#....|####.|#...#|#...#|.###.', '7': '#####|....#|...#.|...#.|..#..|..#..|..#..',
    '8': '.###.|#...#|#...#|.###.|#...#|#...#|.###.', '9': '.###.|#...#|#...#|.####|....#|...#.|.##..', ' ': '...'
  };
  for (const c in GLYPH) GLYPH[c] = GLYPH[c].split('|');
  const typed = s => [...s].every(c => GLYPH[c]), typeW = s => [...s].reduce((a, c) => a + GLYPH[c][0].length + 1, 0);
  const type = (p, x, s, c) => { for (const q of s) { p.art(x, 0, GLYPH[q], { '#': c }); x += GLYPH[q][0].length + 1; } };
  /* 等倍の電光掲示。王冠・名前・矢羽根のくり返し。矢羽根は流れる向き（左）を指す */
  function tickArt(c) {
    const s = '四皇スタジアム', p = new Px(172, 8), x = 14; p.art(0, 1, CROWN, { '#': 0xffd24a }); type(p, x, s, c);
    p.art(x + 60, 1, CROWN, { '#': 0xffd24a });
    for (let i = 0; i < 8; i++) for (let y = 0; y < 7; y++) {
      const q = 88 + i * 9 + Math.abs(y - 3); p.row(q, q + 2, y, mix(c, 0x0a1020, 0.3 + (i & 1) * 0.35));
    }
    return p.cv();
  }
  /* px＝論理の大きさ（8か16）、k＝論理1点の実画素数 */
  function textCv(str, px, col, k) {
    if (k < 2 && px === 8 && typed(str)) {
      const p = new Px(typeW(str), 8); type(p, 0, str, parseInt(col.slice(1), 16)); return p.cv();
    }
    const f = px * k, w = Math.max(2, Math.ceil(meas(str) * f / 8)), c = mkCv(w, f), g = c.getContext('2d', { willReadFrequently: true });
    g.font = f + FACE; g.textBaseline = 'middle'; g.fillStyle = col; g.fillText(str, 0, f / 2 + fl(f / 32));
    /* 点がそろわん大きさは、ふちのなめらかさに頼る（切り捨てると線が欠ける）。細くて暗く見えるけん、重ねて濃くする */
    if (f % 16) { g.fillText(str, 0, f / 2 + fl(f / 32)); return c; }
    const im = g.getImageData(0, 0, w, f), d = im.data;
    for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 110 ? 255 : 0;  // ふちのぼけを切り捨てて、電球の並びに見せる
    g.putImageData(im, 0, 0); return c;
  }

  /* 人の書いた文字は、改行をならしてから先頭だけ使う。絵文字は2つぶんで1字やけん、まん中で切らんように配列にして切る */
  const cut = (s, n) => [...String(s == null ? '' : s).replace(/\s+/g, ' ').trim()].slice(0, n).join('');

  /* 名札。だれがコメントしたか・だれが来たかが分かるように、足元の壁に少しのあいだ出す */
  function nameTag(q, k) {
    const px = k < 2 ? 12 : 8, h = px + 3, t = textCv(cut(q.name, 8) || '？', px, '#ffffff', k), w = Math.ceil(t.width / k) + 8,
      c = mkCv(w * k, h * k), g = c.getContext('2d');
    g.fillStyle = '#0c1020'; g.fillRect(k, 0, (w - 2) * k, h * k); g.fillRect(0, k, w * k, (h - 2) * k);
    g.fillStyle = c.col = q.you ? '#ffd83a' : css(q.side == null ? 0x9fb0c8 : sideCol(q.side)); g.fillRect(k, k, 2 * k, (h - 2) * k);
    g.drawImage(t, 5 * k, R(1.5 * k)); c.lw = w; c.lh = h; c.k = k; return c;
  }

  /* ============================================================
     6. 足場。影・厚み・天面を重ねる。u,v は天面の中での位置（-1〜1）
     ============================================================ */
  function pad(rx, ry, th, o) {
    const mx = rx + 8, p = new Px(mx * 2, ry * 2 + th + 16, mx, ry + 6);
    if (o.under) o.under(p, rx, ry, th);
    else { p.ell(0, th + 3, rx + 3, ry + 1, o.shade, 0.22); p.ell(0, th + 1, rx + 1, ry, o.shade, 0.26); }
    for (let i = th; i > 0; i--) p.ell(0, i, rx, ry, o.side[Math.min(o.side.length - 1, fl((i - 1) / th * o.side.length))]);
    if (o.edge) o.edge(p, rx, ry, th);
    for (let y = -ry; y < ry; y++) {
      const v = (y + 0.5) / ry, s = R(rx * Math.sqrt(1 - v * v));
      for (let x = -s; x < s; x++) {
        const u = (x + 0.5) / rx, c = o.top(u, v, Math.sqrt(u * u + v * v), x, y, rx, ry); if (c !== undefined) p.p(x, y, c);
      }
    }
    return p;
  }
  /* だ円のふちから内側への近さ（点の数）。d だけで見ると奥と手前のふち取りが細って消えるけん、こっちで足す */
  const inset = (u, v, rx, ry) => {
    const d = Math.sqrt(u * u + v * v) || 1e-6; return Math.sqrt(u * u * rx * rx + v * v * ry * ry) * (1 - d) / d;
  };

  /* ============================================================
     7. 会場ごとの絵
     ============================================================ */

  /* 本物の席（ふつうの会場）。前に書いた席から埋める。0番は「あなた」の指定席。
     左の上は相手のHPの枠、まん中から右は奥の四皇モンに隠れるけん、左の前列から。右のはしは、左が四皇モンの陰に入った時の逃げ場 */
  function standSeats() {
    const a = [], put = (y, xs) => { for (const x of xs) a.push({ x, y, u: -1 }); };
    put(84, [188, 176, 200, 164, 152, 140, 128, 116, 104, 92, 80, 68, 56, 44, 32, 20, 8]);
    put(74, [182, 194, 170, 158, 146, 134, 122, 110, 98, 86, 74, 62, 50, 38, 26, 14]);
    put(84, [340, 352, 328, 364, 316, 376, 304]); put(74, [346, 334, 358, 322, 370, 310]);
    return a;
  }
  /* C＝四皇モンの体 [左, 上, 右, 下] の並び。席の見え方は、0＝よく見える ／ 1＝足元の名札だけ隠れる ／ 2＝顔が隠れる */
  const inBox = (C, x, y) => C.some(r => x >= r[0] && x < r[2] && y >= r[1] && y < r[3]);
  const shade = (C, q, ty) => [-3, 0, 3].filter(d => inBox(C, q.x + d, q.y - 7)).length > 1 ? 2 : inBox(C, q.x, ty) ? 1 : 0;
  const still = (a, b) => !!b && a.length === b.length && a.every((r, i) => r.every((v, j) => Math.abs(v - b[i][j]) <= 2));

  /* 掲示板の枠。c=[外, 明, 暗, 画面の地] */
  function boardFrame(c, o) {
    const p = new Px(W, 60, 0, 12);
    if (o && o.behind) o.behind(p);
    p.r(150, 6, 84, 29, c[2]); p.r(151, 7, 82, 27, c[0]); p.row(151, 232, 6, c[1]); p.col(150, 7, 33, c[1]); p.r(152, 8, 80, 25, c[3]);
    for (let y = 8; y < 33; y += 2) p.row(152, 231, y, mix(c[3], 0xffffff, 0.04));  // 電球の段
    if (o && o.over) o.over(p);
    return prop(p);
  }

  /* ---- スタジアム（昼と夜は同じ造り。色と灯りだけ違う） ---- */
  const bow = x => { const c = (x - 192) / 200; return c * c; };
  const rowAt = yc => x => R(yc - 12 * (WALL - yc) / 44 * bow(x));  // 上の段ほど端がせり上がる（すり鉢）
  /* 客席の階段。まん中へ向かって集まる線が何本も入ると、平らな帯が「すり鉢」に見える。戻り値＝その高さでの横位置 */
  const fan = (x, yc) => 192 + (x - 192) * (1 + (WALL - yc) * 0.0038);
  /* 上の段／下の段 */
  const STAIR = [[-52, -8, 36, 80, 124, 168, 216, 260, 304, 348, 392, 436], [-28, 18, 64, 110, 156, 228, 274, 320, 366, 412]];
  /* 階段と階段のあいだに、つめて座らせる */
  const between2 = (yc, lv, cw) => {
    const xs = [], S = STAIR[lv];
    for (let i = 0; i + 1 < S.length; i++) {
      const a = fan(S[i], yc) + 2.5, b = fan(S[i + 1], yc) - 1.5, n = fl((b - a) / cw), o = (b - a - n * cw) / 2;
      for (let j = 0; j < n; j++) { const x = R(a + o + j * cw); if (x > -14 && x < W + 12) xs.push(x); }
    }
    return xs;
  };

  function arenaStand(p, P) {
    for (let x = -B; x < W + B; x++) {
      const rim = rowAt(37)(x), r0 = rowAt(52)(x), r1 = rowAt(57)(x);
      p.p(x, rim - 1, P.rim[0]); p.p(x, rim, P.rim[1]); p.p(x, rim + 1, P.rim[2]); p.col(x, rim + 2, r0 - 1, P.seat[0]);
      p.p(x, r0, P.band[0]); p.col(x, r0 + 1, r1 - 2, P.band[1]); p.p(x, r1 - 1, P.band[2]); p.col(x, r1, WALL + 2, P.seat[1]);
      for (const yc of [42, 46.5, 51]) p.p(x, rowAt(yc)(x), P.step[0]);
      for (const yc of [64, 71, 78]) { const y = rowAt(yc)(x); p.p(x, y, P.step[1]); p.p(x, y + 1, P.seat[2]); }
    }
    for (const [lv, y0, y1, hw] of [[0, 39, 52, 1], [1, 58, WALL + 1, 1.5]]) for (const sx of STAIR[lv])
      for (let yc = y0; yc < y1; yc += 0.25) {
      const x = fan(sx, yc), y = rowAt(yc)(x);
      for (let i = R(x - hw); i < R(x + hw); i++) p.p(i, y, P.stair[y & 1]);
      p.p(R(x - hw) - 1, y, P.stair[2]); p.p(R(x + hw), y, P.stair[2]);
    }
    /* 上の段の床が落とす影。段の重なりがいちばんよく分かる所 */
    for (let x = -B; x < W + B; x++) {
      const r1 = rowAt(57)(x); for (let j = 0; j < 9; j++) if (0.95 - j / 10 > dith(x, r1 + j)) p.mul(x, r1 + j, P.shade, 0.5);
    }
  }
  function arenaCrowd(sc, P) {
    const s = sc.seed & 0xffff, L = i => crowdLook(sc, P, P.hz[i], P.it[i]), few = q => (c, ri) => hash3(s + ri * 5, c, 1) < q;
    sc.groups = [
      stand(
        [42, 46.5, 51].map(rowAt),
        { cw: 5, per: 3, s: 0, seed: s + 100, look: L(0), xs: i => between2([42, 46.5, 51][i], 0, 5), skip: few(0.05) }
      ),
      stand([64, 71].map(rowAt), { cw: 6, per: 2, s: 1, seed: s + 200, look: L(1), xs: i => between2([64, 71][i], 1, 6), skip: few(0.04) }),
      stand([rowAt(78)], { cw: 8, per: 1, s: 2, seed: s + 300, look: L(2), xs: () => between2(78, 1, 8), skip: few(0.03), seat: 74 }),
      stand([() => 85], { cw: 8, per: 1, s: 2, seed: s + 400, look: L(3), xs: () => between2(82, 1, 8), skip: few(0.03), seat: 84 })
    ];
    const n = sc.team.length, tm = i => sc.team[i % n];
    sc.flags = bigFlags(
      sc, P, P.hz[2] * 0.7, 20,
      [[4, 62, 0.40], [160, 64, 0.22], [206, 62, 0.45], [350, 58, 0.15], [372, 66, 0.55], [140, 70, 0.75], [226, 66, 0.80]]
    );
    const cs = [0, 1, 2, 3].map(i => pennant(mix(tm(i), P.haze, P.hz[2] * 0.5)));
    for (let i = 0; i < 17; i++) {
      const x = 4 + i * 23; if (x > 140 && x < 240) continue; sc.flags.push({ x, y: rowAt(37)(x) - 1, v: -1, h: 8, fr: cs[i & 3] });
    }
    sc.ribbon = ribbon(sc, P);
  }
  /* 上の段のへりを走る光の帯。応援の色の矢じりが、まん中へ向かって流れる（8コマ） */
  function ribbon(sc, P) {
    const N = 8, h = 22, p = new Px(W + 2 * B, h * N);
    for (let f = 0; f < N; f++) for (let x = -B; x < W + B; x++) {
      const y0 = rowAt(52)(x) + 1, y1 = rowAt(57)(x) - 1, tc = teamAt(sc, x), d = x < 192 ? 1 : -1, m = (y0 + y1) / 2;
      for (let y = y0; y < y1; y++) {
        const q = (((x * d - f * 2 + Math.abs(y + 0.5 - m) * 1.3) % 16) + 16) % 16, c = q < 3 ? mix(tc, 0xffffff, 0.35) : q < 8 ? tc : -1;
        if (c >= 0) p.p(x + B, y - 38 + f * h, mix(c, P.band[1], P.lit ? 0.12 : 0.42));
      }
    }
    return { cv: p.cv(), h, y: 38, n: N };
  }

  /* 地面の遠近：s＝その段の縮尺（y=143 で1倍）、Z＝奥行き。円や紋章はここで一緒に寝る */
  const VAN = 24, GS = y => (y - VAN) / 119, GZ = s => 424 * (1 / s - 1);

  function turf(p, P) {
    const Y1 = H + B, w = W + 2 * B, chalk = new Float32Array(w * (H + 2 * B)), put = (x, y, a) => {
      x = R(x) + B; y = R(y) + B; if (x >= 0 && x < w && y >= 0 && y < H + 2 * B) chalk[y * w + x] = Math.max(chalk[y * w + x], a);
    };
    const mark = (X, Z, a) => {
      const s = 1 / (1 + Z / 424), x = 192 + X * s, y = VAN + 119 * s; put(x, y, a); if (s > 0.9) put(x + 1, y, a);
      if (s > 1.12) put(x, y + 1, a * 0.8);
    };
    for (let i = 0; i < 2400; i++) mark(92 * Math.cos(i / 2400 * TAU), 92 * Math.sin(i / 2400 * TAU), 1);
    for (let Z = 92; Z < 330; Z += 0.4) mark(0, Z, 0.8); for (let Z = -92; Z > -190; Z -= 0.2) mark(0, Z, 0.8);
    for (let x = -B; x < W + B; x++) put(x, FLOOR + 4, 0.8);
    for (let Z = -190; Z < 296; Z += 0.4) { mark(246, Z, 0.7); mark(-246, Z, 0.7); }
    for (let y = FLOOR; y < Y1; y++) {
      const t = (y - FLOOR) / (Y1 - FLOOR), s = GS(y), Z = GZ(s), st = fl(Z / 44 + 100) & 1;
      for (let x = -B; x < W + B; x++) {
        const X = (x - 192) / s, q = fl(t * 6 + (dith(x, y) - 0.5) * 0.5) / 6;  // 縞の差はうんと小さい。立つ場所が騒がしくなるけん
        let c = lerpN(st ? P.ga : P.gb, q); if (fl((X + 1000) / 46) & 1) c = mix(c, P.lane, 0.05);
        if (floorCrown(X, Z)) c = mix(c, P.chalk, 0.17);
        const k = chalk[(y + B) * w + x + B]; if (k) c = mix(c, P.chalk, k * P.ca);
        /* 灯りの届く丸 */
        if (P.pool)
          c = mix(c, P.dark, cl(fl((Math.hypot((x - 192) / 215, (y - 150) / 74) - 0.55 + (dith(x, y) - 0.5) * 0.12) * 9) / 9, 0, 0.62));
        p.p(x, y, c);
      }
    }
    const r = new RNG(11);
    for (let i = 0; i < 420; i++) {
      const t = r.next(), y = FLOOR + 6 + fl(t * t * (Y1 - FLOOR - 8)), x = fl(r.range(-B, W + B)), k = r.next() < 0.6;
      for (let j = 0; j <= (t > 0.62 ? 1 : 0); j++) p.mul(x, y + j, k ? P.dark : 0xffffff, k ? 0.16 : 0.13);
    }
    for (let x = -B; x < W + B; x++) {
      p.mul(x, FLOOR, P.dark, 0.45); p.mul(x, FLOOR + 1, P.dark, 0.22);
      if (P.pool) for (let j = 0; j < 5; j++) p.mul(x, FLOOR + j, P.wall[0], 0.20 - j * 0.04);
    }
  }

  /* 照明塔 */
  function tower(p, x, y, P) {
    p.r(x + 12, y + 12, 3, 60, P.steel[1]); p.col(x + 12, y + 12, y + 72, P.steel[0]);
    for (let i = 0; i < 6; i++) p.line(x + 10, y + 14 + i * 6, x + 17, y + 18 + i * 6, P.steel[1]);
    p.r(x, y, 28, 13, P.steel[2]); p.row(x, x + 27, y, P.steel[0]); p.col(x, y, y + 12, P.steel[0]);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 6; i++) {
      const a = x + 2 + i * 4 + (i > 2 ? 1 : 0), b = y + 2 + j * 4; p.r(a, b, 3, 3, P.lamp[1]); if (P.lit) p.r(a, b, 2, 2, P.lamp[0]);
      else p.p(a, b, P.lamp[0]);
    }
  }

  /* 前の壁。人の足元を隠す。c=[上の光, 上端, 地, 下端] */
  function ledWall(c) {
    const p = new Px(W + 2 * B, FLOOR - WALL + 1, B, 1 - WALL);
    for (let x = -B; x < W + B; x++) {
      p.p(x, WALL - 1, c[0]); p.p(x, WALL, c[1]); p.col(x, WALL + 1, FLOOR - 2, c[2]); p.p(x, FLOOR - 1, c[3]);
    }
    return prop(p);
  }

  function arenaPad(P, rx, ry, col, f) {
    const c = col === undefined ? P.ring[0] : mix(col, 0xffffff, 0.22), k = P.lit ? [0, 0.12, 0.26, 0.12][f] : 0,
      ring = mix(c, 0xffffff, k), dk = mix(c, P.dark, 0.45);
    return pad(rx, ry, 4, {
      shade: P.dark, side: P.lit ? [mix(ring, 0x10204a, 0.55), mix(ring, 0x10204a, 0.1), P.padSide[2], P.padSide[3]] : P.padSide,
      top(u, v, d, x, y) {
        const e = inset(u, v, rx, ry), w = (1 - d) * rx;
        if (w < 3.2 || e < 1.4) return e < 0.9 && v < 0 ? mix(ring, 0xffffff, 0.5) : ring;
        if (w < 4.8 || e < 2.2) return dk;
        const q = fl((y + ry) / Math.max(2, ry / 5)) & 1; let g = mix(q ? P.top[0] : P.top[1], 0xffffff, v < -0.2 ? 0.06 : 0);
        if (Math.abs((1 - d) * rx - rx * 0.36) < 0.9) g = mix(g, P.chalk, 0.32);
        return g;
      }
    });
  }

  const DAY = pal({
    sky: ['#2f97e2', '#45a6e8', '#60b6ee', '#80c8f3', '#a3d9f7', '#c4e9fb'], cloud: ['#ffffff', '#ecf6fd', '#cbe2f2', '#a9cbe4'],
    rim: ['#ffffff', '#d3deeb', '#8fa3c2'], seat: ['#5c7ab4', '#5876b0', '#4a669e'], step: ['#7794cb', '#7693ca'],
    band: ['#e4ecf6', '#1b2a4e', '#6d83ad'], stair: ['#dfe7f0', '#b4c2d6', '#4d6699'], shade: '#1c2c5c', dim: 0.14,
    haze: '#93abd2', hz: [0.40, 0.26, 0.14, 0.06], fan: 0.62, it: [[0, 0.02, 0], [0, 0.06, 0.04], [0, 0.08, 0.05], [0, 0.08, 0.05]],
    light: [0xffffff],
    ga: ['#4f9a4c', '#58a452', '#62ae59', '#6bb760', '#74bf67'], gb: ['#4a9348', '#529d4e', '#5ca755', '#65b05c', '#6eb863'],
    lane: '#204020', chalk: '#f4fbf0', ca: 0.62, dark: '#1f4a2c',
    steel: ['#f2f6fa', '#a9b7c9', '#6b7b93'], lamp: ['#ffffff', '#d3deea'], wall: ['#dfe8f2', '#7f92b0', '#14203c', '#0c1426'],
    tick: '#c98f3c', board: ['#2a3752', '#c9d6e6', '#4a5a78', '#0a1326'],
    ring: ['#f4f8fb'], padSide: ['#dbe5ec', '#a9b9c8', '#8496aa', '#6b7d93'], top: ['#8fd07a', '#86c871']
  });
  const NIGHT = pal({
    sky: ['#060a1e', '#0a1130', '#101a42', '#1a2656', '#2b3269', '#443f7c'], lit: 1,
    rim: ['#a9bdf0', '#4e5c94', '#2a3364'], seat: ['#10163a', '#131a42', '#0d1332'], step: ['#1d2652', '#212b5c'],
    band: ['#4a5ca0', '#080d26', '#1f2958'], stair: ['#3d4a86', '#2c376c', '#0c1230'], shade: '#04071c',
    haze: '#141b48', hz: [0.74, 0.66, 0.58, 0.46], fan: 0.55, rim2: '#8fa8f0', rimK: 0.30, sep: '#050820',
    it: [[0.66, 0, 0], [0.74, 0, 0], [0.72, 0, 0.01], [0.68, 0.01, 0.02]],
    light: ['#5cf0ff', '#ff6ad0', '#ffe860', '#7cff8a', '#ff9a4a', '#c08aff'],
    ga: ['#2c7a56', '#34875c', '#3c9463', '#449f69', '#4ba96e'], gb: ['#287151', '#2f7d57', '#378a5d', '#3f9563', '#469f69'],
    lane: '#0c2030', chalk: '#e6fff4', ca: 0.55, dark: '#0b1f3a', pool: 1,
    steel: ['#8fa0d0', '#434f80', '#252d56'], lamp: ['#ffffff', '#ffefb8'], wall: ['#8ea6ee', '#36427a', '#0a0f26', '#060a1a'],
    tick: '#e09a38', board: ['#141b38', '#6f86c8', '#262f58', '#060b1c'],
    ring: ['#8fe8ff'], padSide: ['#3a78b0', '#26406e', '#1c2c54', '#141f40'], top: ['#58b07c', '#50a675']
  });

  function bakeArena(sc, r, P) {
    const sky = full(-B, 64), land = full(-B, H + B);
    sky.sky(P.sky, -B, 40);
    if (P.lit) for (let i = 0; i < 110; i++)
      sky.p(fl(r.range(-B, W + B)), fl(r.range(-B, 38)), [0x5a6aa8, 0x8fa0dc, 0xffffff][fl(r.next() * 3)], r.range(0.3, 1));
    tower(land, 350, 3, P); tower(land, 6, 3, P); arenaStand(land, P); turf(land, P); if (P.lit) towerLight(land);
    land.r(166, 34, 4, 5, P.steel[2]); land.r(214, 34, 4, 5, P.steel[2]);
    sc.sky = sky; sc.land = land; sc.rails = [ledWall(P.wall)]; sc.tick = { c: P.tick, y: WALL + 1 };
    sc.boardP = boardFrame(P.board, { over: p => p.art(187, 1, CROWN, { '#': 0xffd24a }) });
  }

  /* 照明塔のにじみと、塔から芝へ落ちる光。動かんけん、地面の絵へ直に焼き込む */
  function towerLight(p) {
    for (const [cx, d] of [[20, 1], [364, -1]]) {
      const o = halo(44, 27, 0xbcd4ff, 0.62), q = halo(24, 13, 0xffffff, 0.55);
      for (const h of [o, q]) p.put(h.px, cx - h.px.ox, 9 - h.px.oy);
      for (let y = FLOOR; y < 190; y++) {
        const t = (y - 16) / 174, m = cx + d * t * 158, hw = 14 + t * 96;
        for (let x = R(m - hw); x < m + hw; x++) {
          const e = 1 - Math.abs(x + 0.5 - m) / hw, k = fl(e * 5 + (dith(x, y) - 0.5) * 0.8) / 5;
          if (k > 0) p.mul(x, y, 0xd4f4e4, k * 0.13 * (1.25 - t));
        }
      }
    }
  }

  /* 会場ごとの口（bake・crowd・pad のほかは無くてよい）。奥から順に
     back＝空のすぐ手前 / under＝地面の上 / shine＝ウェーブを追う灯り / lit＝客席を照らす灯り（本物の人より奥）
     / mid＝前の壁より手前 / front＝四皇モンより手前。pf は足場のコマ数、amb は本物の人にかける色 */
  const KIND = {
    stadium: {
      label: '昼のスタジアム', amb: null, shine: [0xffe8b0, 0.045],
      bake(sc, r) {
        bakeArena(sc, r, DAY); sc.shade = cloudShade(DAY.dark, 0.11);
        [[-30, 12, 70, 22], [96, 20, 52, 15], [236, 3, 88, 26], [336, 19, 58, 16]].forEach(
          ([x, y, w, h], i) => sc.clouds.push({ cv: cloud(sc.seed * 13 + i, w, h, DAY.cloud), x, y, v: 1.4 + i * 0.4 })
        );
      },
      crowd: sc => arenaCrowd(sc, DAY), under: drawShade,
      pad: (rx, ry, col, f) => arenaPad(DAY, rx, ry, col, f), pf: 1
    },
    night: {
      label: 'ナイター', dark: 1, amb: { c: 0x5a70c8, a: 0.12 }, shine: [0x7088c0, 0.08],
      bake(sc, r) { bakeArena(sc, r, NIGHT); sc.pool = halo(24, 12, 0xfff0c8, 0.62); },
      crowd(sc) {
        arenaCrowd(sc, NIGHT); const n = sc.team.length, w = R(W / n * 0.62);
        sc.glows = sc.team.map((c, i) => ({ o: halo(w, 30, mix(c, 0x203060, 0.25), 0.5), x: R((i + 0.5) * W / n) }));
      },
      pad: (rx, ry, col, f) => arenaPad(NIGHT, rx, ry, col, f), pf: 4,
      /* 客席の裏から空へ振る光。左右そろえて振ると、行き当たりばったりやのうて「ショー」に見える */
      back(sc, g) {
        const T = sc.t, v = sc.v, tm = sc.team, n = 2 + R(v * 2);
        g.globalCompositeOperation = 'lighter';
        for (let i = 0; i < n; i++) for (const d of [-1, 1]) {
          const x0 = 192 + d * (58 + i * 42), a = Math.sin(T * (0.5 + v * 0.7) + i * 0.9) * 46 - 16 + i * 10, k = 0.13 + v * 0.17,
            c = i & 1 ? 0x9fd8ff : mix(d < 0 ? tm[0] : tm[tm.length - 1], 0xffffff, 0.12);
          beam(g, x0, 46, 5, x0 + d * a, -10, 26, rgba(c, k * 0.55));
          beam(g, x0, 46, 2, x0 + d * a, -10, 11, rgba(mix(c, 0xffffff, 0.3), k));
        }
        g.globalCompositeOperation = 'source-over';
      },
      lit(sc, g) {  // 客席をなめる丸い灯りと、応援の色の照り返し。本物の人より奥に置く（顔の色が飛ぶけん）
        const T = sc.t, v = sc.v, beat = 0.6 + 0.4 * Math.abs(Math.sin(T * 4.7)); g.globalCompositeOperation = 'lighter';
        for (const q of sc.glows) glowAt(g, q.o, q.x, 64, 0.10 + v * 0.42 * beat);
        for (let i = 0; i < 2; i++) {
          const l = i ? 364 : 20, a = T * (0.42 + v * 0.35) + i * Math.PI, x = R(192 + Math.sin(a) * 150),
            y = R(62 + Math.sin(a * 2 + 1) * 9);
          beam(g, l, 11, 5, x, y, 30, rgba(0xbcd8ff, 0.07 + v * 0.05)); glowAt(g, sc.pool, x, y, 0.55 + v * 0.35);
        }
        g.globalCompositeOperation = 'source-over';
      }
    }
  };

  /* ---- 海上：大漁旗の漁船3隻（本物の席）と、奥の客船（名もない観客） ---- */
  const SEA = pal({
    sky: ['#1f86dc', '#3b9be6', '#5eb3ee', '#88cbf4', '#b4e1f9', '#daf1fb'], cloud: ['#ffffff', '#f0f8fd', '#d0e5f3', '#afcfe6'],
    far: ['#d2ecfa', '#bfe3f7', '#a8d7f2', '#93caec'],
    water: ['#1b66ae', '#1f71ba', '#267ec5', '#2d8bce', '#3799d6', '#44a8dd', '#54b6e2', '#62c0e6'], deep: '#0f4684', foam: '#eafaff',
    haze: '#8fb4d6', hz: [0.40, 0.30, 0.12, 0.05], fan: 0.5, it: [[0, 0.08, 0.03], [0, 0.08, 0.03], [0, 0.10, 0.05], [0, 0.10, 0.05]],
    light: [0xffffff],
    ship: ['#e3ebf3', '#b9cadb', '#8fa6bf', '#48618a', '#3a5178'], hull: ['#3a5c92', '#2f4c7d', '#263e69'], red: '#c24a40',
    board: ['#33435e', '#eef4fa', '#7d8fa8', '#0a1a30'], bunt: ['#e8493c', '#f8f8f8', '#3c82e0', '#f6c338', '#48b860'],
    wood: ['#e2c294', '#d8b585', '#a9825a'], rim: ['#ffffff', '#c6d3de', '#e04a3c', '#a83028']
  });
  const BOATS = [[138, '#2f6fc0'], [70, '#d8483c'], [2, '#2f9a5c']];  // よく見える船から順

  /* 小旗をつないだ綱（たるみつき） */
  function bunting(p, x0, y0, x1, y1, sag, cs, step) {
    const n = Math.max(1, Math.abs(R(x1 - x0))), Y = i => R(y0 + (y1 - y0) * i / n + Math.sin(i / n * Math.PI) * sag), d = x1 > x0 ? 1 : -1;
    for (let i = 0; i <= n; i++) p.p(R(x0 + d * i), Y(i), 0xe8eef4);
    for (let i = 3, k = 0; i < n - 3; i += step, k++) {
      const c = cs[k % cs.length], y = Y(i + 1) + 1; p.row(R(x0 + d * i), R(x0 + d * i) + 2, y, c);
      p.row(R(x0 + d * i), R(x0 + d * i) + 2, y + 1, mix(c, 0x202840, 0.12)); p.p(R(x0 + d * i) + 1, y + 2, c);
    }
  }
  /* 大漁旗：波の上ではねる鯛 */
  const TAI = ['....fff.....', '..ffffff..f.', '.fkffffffff.', 'fffffffffff.', '.ffffffffff.', '..ggggg...g.', '...g.g......'];
  const tairyo = (w, h, c) => flagFrames(w, h, p => {
    p.r(0, 0, w, h, c); p.r(0, 1, w, 2, mix(c, 0xffffff, 0.22));
    p.art(R((w - 12) / 2) + 1, 3, TAI, { f: 0xfff2d8, g: 0xf0c890, k: 0x201828 });
    for (let x = 0; x < w; x++) {
      const s = R(Math.abs(Math.sin(x * 0.75)) * 1.6); p.col(x, h - 2 - s, h - 1, 0x2456a4); p.p(x, h - 2 - s, s ? 0xffffff : 0x6fb4ea);
    }
    p.row(0, w - 1, 0, 0xf6c338); p.col(0, 0, h - 1, 0xf6c338);
  });

  function boat(P, x, band) {
    const bk = new Px(84, 62, 7 - x, -36), fr = new Px(84, 24, 7 - x, -72), white = 0xf2f6f9;
    bk.r(x + 25, 40, 2, 36, 0x8a6a48); bk.col(x + 25, 40, 75, 0xb08a60);  // 帆柱
    bunting(bk, x + 26, 42, x + 67, 74, 3, P.bunt, 5); bunting(bk, x + 25, 42, x - 4, 70, 3, P.bunt, 5);
    bk.r(x + 2, 75, 54, 12, 0xe6edf3); bk.r(x + 50, 75, 6, 12, 0xc2d0dd);  // 船室
    for (let i = 0; i < 4; i++) { bk.r(x + 6 + i * 11, 78, 7, 5, 0x31597e); bk.row(x + 6 + i * 11, x + 9 + i * 11, 78, 0x8fc2e0); }
    bk.r(x, 73, 58, 2, hx(band)); bk.row(x, x + 57, 73, mix(hx(band), 0xffffff, 0.35)); bk.row(x + 1, x + 56, 75, 0x8a9db0);
    bk.poly([[x + 52, 82], [x + 68, 76], [x + 62, 88], [x + 52, 88]], 0x7f93a6);
    fr.poly([[x - 1, 81], [x + 54, 81], [x + 69, 75], [x + 62, 92], [x + 5, 92]], white);
    for (let y = 75; y < 92; y++) for (let i = x - 4; i < x + 74; i++) {
      if (fr.get(i, y) < 0) continue; const up = fr.get(i, y - 1) < 0;
      let c = up ? 0xffffff : y < 85 ? white : y < 89 ? hx(band) : y < 90 ? white : P.red;
      if (!up && i > x + 55) c = mix(c, 0x1a3050, 0.10 + (i - x - 55) * 0.012); if (y > 84 && y < 86 && !up) c = mix(c, 0xffffff, 0.25);
      fr.p(i, y, c);
    }
    /* 古タイヤ */
    for (const i of [10, 27, 44]) { fr.ell(x + i, 85.5, 2.6, 2.6, 0x262c38); fr.p(x + i - 1, 84, 0x5a6474); fr.p(x + i, 85, white); }
    fr.r(x + 60, 80, 3, 1, 0x3a4a60); fr.p(x + 61, 81, 0x3a4a60); fr.p(x + 61, 82, 0x3a4a60);  // いかり
    for (let i = x + 2; i < x + 66; i++) if (hash3(i, 3, 1) < 0.75) {
      fr.p(i, 92, P.foam); if (hash3(i, 4, 1) < 0.5) fr.p(i, 93, P.foam, 0.6);
    }
    return [bk, fr];
  }

  function ferry(P) {
    const p = new Px(192, 80, -204, -14), S = P.ship, rl = new Px(192, 80, -204, -14);
    p.poly([[210, 71], [398, 71], [398, 92], [225, 92]], P.hull[1]);
    for (let y = 71; y < 92; y++) for (let x = 206; x < 396; x++) if (p.get(x, y) >= 0)
      p.p(
        x, y, y < 73 ? S[0] : y === 73 ? S[2] : y === 77 ? 0xd8e2ee : y > 89 ? P.red : y > 82 ? P.hull[2] : y < 76 ? P.hull[0] : P.hull[1]
      );
    for (let x = 236; x < 394; x += 11) { p.r(x, 80, 2, 2, 0x9fc4e0); }  // 丸窓
    const deck = (x0, x1, y, k) => {
      p.r(x0, y - 9, x1 - x0, 9, S[3]); p.r(x0, y - 9, x1 - x0, 2, S[4]); p.r(x0 - 3, y, x1 - x0 + 6, 1, S[0]);
      p.r(x0 - 3, y + 1, x1 - x0 + 6, 1, S[1]); for (let x = x0 + 4; x < x1; x += 30) p.col(x, y - 9, y - 1, S[1]);
      if (k) { p.row(x0 - 2, x1 + 2, y - 10, S[0]); p.row(x0 - 2, x1 + 2, y - 9, S[2]); }
      for (let x = x0 - 2; x < x1 + 2; x++) { rl.p(x, y - 4, S[0], 0.85); if ((x - x0 + 60) % 5 === 0) rl.col(x, y - 3, y - 1, S[1], 0.7); }
    };
    p.poly([[326, 40], [329, 17], [348, 17], [350, 40]], 0xcf4a3e);
    for (let y = 17; y < 40; y++) for (let x = 324; x < 352; x++) if (p.get(x, y) >= 0)
      p.p(x, y, y < 20 ? 0x2a3048 : y > 33 ? S[1] : mix(0xcf4a3e, 0x1a2040, x > 342 ? 0.28 : x < 331 ? -0.0 : 0.08));
    p.art(334, 23, CROWN, { '#': 0xf6f8fa });
    p.r(262, 30, 32, 10, S[0]); p.r(262, 38, 32, 2, S[1]); p.r(264, 32, 28, 4, 0x2f5478); p.row(264, 291, 32, 0x7fb2d4);
    for (let x = 270; x < 291; x += 7) p.col(x, 32, 35, S[0]); p.row(260, 295, 30, 0xffffff);
    p.col(277, 20, 29, S[2]); p.row(273, 281, 23, S[2]); p.row(275, 279, 20, 0xe04a3c);
    deck(250, 384, 50, 1); deck(238, 396, 60); deck(226, 396, 70);
    /* 救命ボート */
    for (const x of [300, 360]) { p.r(x, 38, 12, 3, 0xf08838); p.row(x + 1, x + 10, 37, 0xf8b070); p.row(x + 1, x + 10, 41, 0x9a5420); }
    return [p, rl];
  }

  function bakeSea(sc, r, P) {
    const sky = full(-B, 80), land = full(70, H + B), Y0 = 74, Y1 = H + B;
    sky.sky(P.sky, -B, 74);
    /* 船も帆も白いけん、うしろの入道雲は空の色へ寄せる。同じ白やと、船の形が雲に溶ける */
    sky.put(cloudPx(sc.seed + 3, 132, 44, P.far), 262, 14); sky.put(cloudPx(sc.seed + 4, 118, 36, P.far), -22, 30);
    sky.put(cloudPx(sc.seed + 8, 84, 22, P.far), 128, 43);
    /* 水平線のもや */
    for (let x = -B; x < W + B; x++) for (let y = 66; y < 75; y++) sky.mul(x, y, 0xd8eef8, 0.10 + (y - 66) * 0.05);
    peak(sky, 5, 190, 63, 75, 26, 20, [0x8fb8c8, 0x74a0b6], 0); peak(sky, 9, 214, 67, 75, 18, 24, [0x9cc2d0, 0x82acc0], 0);
    for (let y = Y0; y < Y1; y++) {
      const t = Math.pow((y - Y0) / (Y1 - Y0), 0.85);
      for (let x = -B; x < W + B; x++) land.p(x, y, P.water[cl(fl(t * 8 + (dith(x, y) - 0.5) * 0.55), 0, 7)]);
    }
    land.row(-B, W + B, Y0, mix(P.deep, P.water[0], 0.4));
    /* うねりの筋（奥ほど細かい） */
    for (let i = 0; i < 330; i++) {
      const t = r.next(), y = Y0 + 2 + fl(t * t * (Y1 - Y0 - 4)), x = fl(r.range(-20, W + B)), n = fl(3 + t * 20 * r.range(0.5, 1.2)),
        k = r.next() < 0.5;
      for (let j = 0; j < n; j++) land.mul(x + j, y, k ? P.deep : 0xffffff, k ? 0.13 : 0.12 + t * 0.05);
      if (t > 0.6) for (let j = 2; j < n - 3; j++) land.mul(x + j + 2, y + 1, k ? P.deep : 0xffffff, 0.08);
    }
    for (const [x] of BOATS) for (let y = 92; y < 99; y++) for (let i = x + 4 + (y - 92); i < x + 64 - (y - 92); i++)
      if (dith(i, y) > (y - 92) / 8) land.mul(i, y, P.deep, 0.42);
    for (let y = 91; y < 98; y++) for (let i = 222 + (y - 91); i < W + B; i++) if (dith(i, y) > (y - 91) / 8) land.mul(i, y, P.deep, 0.40);
    sc.sky = sky; sc.land = land;
    sc.bobs = BOATS.map((_, i) => [1.4, 1.15 + i * 0.13, i * 2.1]).concat([[1.2, 0.55, 1], [1.5, 0.7, 0]]);
    const [f, frl] = ferry(P); sc.props.push(prop(f, 3)); sc.rails.push(prop(frl, 3));
    sc.seats = [];
    BOATS.forEach(([x, c], i) => {
      const [bk, fr] = boat(P, x, c); sc.props.push(prop(bk, i)); sc.rails.push(prop(fr, i));
      for (const k of [3, 4, 2, 1, 0]) sc.seats.push({ x: x + 10 + k * 11, y: 85, u: i });
      for (const k of [3, 2, 4, 1, 0]) sc.seats.push({ x: x + 6 + k * 11, y: 74, u: i });
    });
    for (const x of [340, 352, 328, 364, 316, 376, 304]) sc.seats.push({ x, y: 70, u: 3 });  // 客船の甲板
    /* 掲示板は飛行船にぶら下げる */
    sc.bu = 4;
    sc.boardP = boardFrame(P.board, { behind(p) {
      p.poly([[246, 14], [266, 0], [272, 0], [264, 20]], 0xd8483c); p.poly([[246, 26], [266, 40], [272, 40], [264, 20]], 0xb03a32);
      p.r(258, 19, 14, 3, 0xe8604f);
      for (let y = 0; y < 41; y++) for (let x = 122; x < 266; x++) {
        const u = (x + 0.5 - 194) / 68, v = (y + 0.5 - 20.5) / 20, q = u * u + v * v; if (q >= 1) continue;
        const L = -v * 0.9 - u * 0.12 + (dith(x, y) - 0.5) * 0.14;
        p.p(
          x, y,
          Math.abs(v + 0.02) < 0.16 ? (L > 0 ? 0xe85a4a : 0xc84438) : L > 0.45 ? 0xffffff : L > -0.1 ? 0xe9f0f6 : L > -0.5 ? 0xc4d2e0
          : 0x9fb3c8
        );
      }
      p.r(182, 40, 22, 4, 0x4a5f80); p.r(184, 41, 18, 2, 0xa8d4ec); for (let x = 188; x < 202; x += 5) p.col(x, 41, 42, 0x4a5f80);
      p.row(184, 201, 44, 0x32435e);
    } });
  }
  function seaCrowd(sc, P) {
    const s = sc.seed & 0xffff, D = [[252, 382], [240, 396], [228, 297]], look = crowdLook(sc, P, P.hz[1], P.it[1]);
    sc.groups = [
      stand(
        [() => 50, () => 60, () => 70],
        {
          cw: 6, per: 4, s: 1, seed: s + 400, look, x0: 226, x1: 392, u: 3,
          skip: (c, ri, x) => x < D[ri][0] || x > D[ri][1] || c % 9 === 7
        }
      ), stand([() => 70], { cw: 6, per: 1, s: 1, seed: s + 450, look, x0: 298, x1: 392, u: 3, skip: c => c % 9 === 7, seat: 70 })
    ];
    BOATS.forEach(
      ([x], i) => sc.groups.push(
        stand(
          [() => 73],
          { cw: 6, per: 1, s: 1, seed: s + 500 + i, look: crowdLook(sc, P, P.hz[2], P.it[2]), x0: x + 1, x1: x + 56, u: i, seat: 74 }
        ),
        stand(
          [() => 85],
          { cw: 9, per: 1, s: 2, seed: s + 600 + i, look: crowdLook(sc, P, P.hz[3], P.it[3]), x0: x + 3, x1: x + 58, u: i, seat: 85 }
        )
      )
    );
    const n = sc.team.length;
    sc.flags = BOATS.map(([x], i) => ({ x: x + 27, y: 64, v: -1, h: 22, u: i, fr: tairyo(22, 14, sc.team[i % n]) }));
    sc.flags.push(...bigFlags(sc, P, 0.15, 18, [[352, 40, 0.20, 3], [302, 40, 0.55, 3]]));
  }

  /* 木の浮き台。ふちは赤白の浮き輪、水ぎわに泡 */
  function seaPad(P, rx, ry, col, f) {
    const red = col === undefined ? P.rim[2] : col, rd = mix(red, 0x101830, 0.28);
    return pad(rx, ry, 6, {
      side: [P.rim[0]],
      under(p, rx, ry, th) {
        p.ell(0, th + 4, rx + 4, ry + 1, P.deep, 0.30);
        for (let a = 0; a < 420; a++) {
          const t = a / 420 * TAU, k = Math.sin(t * 9 + f * TAU / 4) + Math.sin(t * 5 - f * TAU / 4) * 0.6; if (k < -0.35) continue;
          const w = 2 + (k > 0.6 ? 1 : 0);
          p.r(R(Math.cos(t) * (rx + 2)) - 1, R(th + Math.sin(t) * (ry + 1)), w, 1, P.foam, k > 0.5 ? 0.9 : 0.55);
        }
      },
      edge(p, rx, ry, th) {
        for (let y = 0; y < ry + th; y++) for (let x = -rx; x < rx; x++) {
          const v = (y + 0.5) / ry, inTop = (x + 0.5) * (x + 0.5) / rx / rx + v * v < 1; let i = 0;
          if (!inTop) for (let k = 1; k <= th; k++) {
            const w = (y + 0.5 - k) / ry; if ((x + 0.5) * (x + 0.5) / rx / rx + w * w < 1) { i = k; break; }
          }
          if (!i) continue; const sg = fl((Math.asin(cl((x + 0.5) / rx, -1, 1)) / Math.PI + 0.5) * 11) & 1;
          p.p(x, y, sg ? (i > 4 ? rd : i < 2 ? mix(red, 0xffffff, 0.3) : red) : i > 4 ? P.rim[1] : P.rim[0]);
        }
      },
      top(u, v, d, x, y) {
        const w = (1 - d) * rx, e = inset(u, v, rx, ry); if (w < 2.6 || e < 1.2) return P.rim[0]; if (w < 4 || e < 2.1) return P.wood[2];
        const q = fl((y + ry) / 4), j = (y + ry) % 4 === 3 || (x + 900 + (q & 1) * 23) % 46 === 0;
        return j ? mix(P.wood[2], P.wood[1], 0.45) : mix(P.wood[q & 1], 0xffffff, hash3(x >> 3, y, 3) < 0.14 ? 0.12 : 0);
      }
    });
  }

  KIND.sea = {
    label: '海上', amb: null,
    bake(sc, r) {
      bakeSea(sc, r, SEA);
      sc.clouds = [[40, 6, 46, 13], [300, 4, 40, 11]].map(
        ([x, y, w, h], i) => ({ cv: cloud(sc.seed + 20 + i, w, h, SEA.cloud), x, y, v: 2.2 + i })
      );
      sc.puff = [0, 1, 2].map(i => cloud(sc.seed + 30 + i, 16 + i * 5, 9 + i * 2, [0xffffff, 0xf0f4f8, 0xd6e0ea, 0xbccbda]));
      sc.rip = Array.from({ length: 54 }, () => {
        const t = r.next();
        return {
          y: 100 + fl(t * t * (H - 104)), x: r.range(0, W + 40), n: fl(5 + t * 17), v: (2 + t * 5) * (r.next() < 0.5 ? 1 : -1),
          p: r.next() * 9, t
        };
      }).sort((a, b) => a.t - b.t);
    },
    crowd: sc => seaCrowd(sc, SEA), pad: (rx, ry, col, f) => seaPad(SEA, rx, ry, col, f), pf: 4,
    back(sc, g) {
      const T = sc.t;
      /* 煙突の煙 */
      for (let i = 0; i < 4; i++) {
        const a = (T * 0.10 + i / 4) % 1, c = sc.puff[fl(a * 2.99)]; g.globalAlpha = 0.75 * (1 - a);
        g.drawImage(c, R(330 + a * 34 + i), R(10 - a * 20) + sc.off(3));
      }
      g.globalAlpha = 1;
      /* かもめ */
      for (let i = 0; i < 4; i++) {
        const x = R((T * (9 + i * 2) + i * 97) % (W + 40) - 20), y = R(18 + i * 7 + Math.sin(T * 0.9 + i * 2) * 4), k = fl(T * 5 + i) & 3;
        g.fillStyle = i & 1 ? '#ffffff' : '#f4f8fc';
        if (k === 0) {
          g.fillRect(x - 3, y - 2, 1, 1); g.fillRect(x - 2, y - 1, 2, 1); g.fillRect(x + 3, y - 2, 1, 1); g.fillRect(x + 1, y - 1, 2, 1);
        } else if (k === 2) {
          g.fillRect(x - 3, y + 1, 1, 1); g.fillRect(x - 2, y, 2, 1); g.fillRect(x + 3, y + 1, 1, 1); g.fillRect(x + 1, y, 2, 1);
        } else g.fillRect(x - 3, y, 7, 1);
        g.fillStyle = '#5a6a7c'; g.fillRect(x, y, 1, 1);
      }
    },
    /* 動くさざ波と、きらめき */
    under(sc, g) {
      const T = sc.t; let last = '';
      for (const q of sc.rip) {
        const a = Math.sin(T * 1.3 + q.p); if (a < -0.1) continue; const st = a > 0.6 ? 'rgba(255,255,255,.5)' : 'rgba(214,244,255,.3)';
        if (st !== last) g.fillStyle = last = st;
        const n = R(q.n * (0.55 + a * 0.45)), x = R(((q.x + q.v * T) % (W + 40) + W + 40) % (W + 40) - 20 - n / 2);
        g.fillRect(x, q.y, n, 1); if (q.t > 0.75) g.fillRect(x + 3, q.y + 1, n - 5 > 0 ? n - 5 : 1, 1);
      }
      g.fillStyle = '#ffffff';
      for (let i = 0; i < 16; i++) {
        const k = fl(T * 1.4 + i * 0.37), a = (T * 1.4 + i * 0.37) % 1; if (a > 0.42) continue;
        const x = fl(hash3(i, k, 5) * W), y = 99 + fl(Math.pow(hash3(i, k, 6), 1.6) * (H - 104)); g.fillRect(x, y, 1, 1);
        if (a > 0.1 && a < 0.3) { g.fillRect(x - 1, y, 3, 1); g.fillRect(x, y - 1, 1, 3); }
      }
    }
  };

  /* ---- 草原：丘の斜面がそのまま客席。木の柵ごしに観る ---- */
  const FIELD = pal({
    sky: ['#45a9e6', '#63bbec', '#86cdf1', '#aaddf5', '#cdecf9', '#e8f6f8'], cloud: ['#ffffff', '#f3fafd', '#d8eaf4', '#b9d6e8'],
    far: ['#a5c9e2', '#86b0d0', '#f7fcff', '#cfe3f1'],
    slope: ['#a4dc7e', '#8ccc6a', '#7abd5e', '#6aae54', '#5b9e4b'], tree: ['#8ccb62', '#5fa04a', '#3f7a3e', '#7a5638'],
    haze: '#b4d8c4', hz: [0.40, 0.25, 0.08], sep: '#1d3a2c', fan: 0.42, it: [[0, 0.03, 0.03], [0, 0.07, 0.04], [0, 0.08, 0.05]],
    light: [0xffffff],
    ga: ['#62aa50', '#6cb457', '#79bf60', '#86c969', '#92d273', '#9bd97b'], dark: '#2f6b34',
    soil: ['#c89a62', '#a87a48', '#8a6038', '#6e4a2c'],
    wood: ['#d8ac74', '#b98650', '#8f6238', '#6a4628'], board: ['#8f6238', '#d8ac74', '#6a4628', '#20301f'],
    bunt: ['#e8493c', '#f8f4e8', '#3c82e0', '#f6c338', '#f080a8'],
    flower: ['#ffffff', '#ffe25a', '#ffa4c4', '#c8b4ff']
  });
  const hillY = x => R(53 + 3.2 * Math.sin(x * 0.021 + 1) + 1.8 * Math.sin(x * 0.057 + 2) - 9 * Math.exp(-Math.pow((x - 364) / 34, 2)));
  const slopeY = k => x => R(hillY(x) + (86 - hillY(x)) * k);

  /* 風車の羽根。90度で元に戻るけん、その間を24コマに割って焼いとく */
  function millFrames() {
    const N = 24, S = 45, p = new Px(S * N, S);
    for (let f = 0; f < N; f++) for (let b = 0; b < 4; b++) {
      const a = (f / N + b) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a); p.ox = f * S + 22; p.oy = 22;
      for (let r = 5; r < 21; r += 0.5) for (let w = 0; w < 5; w += 0.5)
        p.p(R(c * r - s * w), R(s * r + c * w), (fl(r / 3) + fl(w / 2.4)) & 1 ? 0xf6f0e2 : 0xe4d8c0);
      p.line(0, 0, R(c * 21), R(s * 21), 0x7a5232);
    }
    for (let f = 0; f < N; f++) { p.ox = f * S + 22; p.oy = 22; p.ell(0.5, 0.5, 2.6, 2.6, 0x5a3a24); p.p(0, 0, 0xc89a62); }
    return { cv: p.cv(), S, N };
  }
  function stall(p, x, y, a, b) {  // 屋台
    p.r(x + 1, y - 9, 20, 9, 0x6a4a34); p.r(x + 1, y - 4, 20, 4, 0xd0a068); p.row(x + 1, x + 20, y - 4, 0xf0cc94);
    p.col(x + 1, y - 9, y, 0x8a6240); p.col(x + 20, y - 9, y, 0x8a6240);
    for (let i = 0; i < 24; i++) {
      const c = (i >> 2) & 1 ? b : a, k = i < 2 || i > 21 ? 1 : 0; p.col(x - 1 + i, y - 15 + k, y - 9, c);
      p.p(x - 1 + i, y - 15 + k, mix(c, 0xffffff, 0.4)); if ((i & 3) === 1 || (i & 3) === 2) p.p(x - 1 + i, y - 8, mix(c, 0x203040, 0.15));
    }
  }

  function bakeField(sc, r, P) {
    const sky = full(-B, 92), land = full(30, H + B);
    sky.sky(P.sky, -B, 62);
    const M = [
      [18, 34, 62, 60], [74, 26, 70, 62], [128, 40, 50, 56], [246, 30, 58, 60], [292, 17, 70, 66], [344, 8, 74, 70], [394, 26, 56, 40]
    ];
    M.forEach(([x, y, a, b], i) => peak(sky, 31 + i, x, y, 78, a, b, P.far, 0.34));
    /* 山すそのかすみ */
    for (let x = -B; x < W + B; x++) for (let y = 40; y < 78; y++) sky.mul(x, y, 0xdceff5, cl((y - 40) / 38, 0, 1) * 0.55);
    for (let x = -B; x < W + B; x++) {
      const y0 = R(58 + 5 * Math.sin(x * 0.03 + 4) + 3 * Math.sin(x * 0.071));
      for (let y = y0; y < 80; y++) sky.p(x, y, y === y0 ? 0xa4d0a8 : dith(x, y) > (y - y0) / 14 ? 0x8fc098 : 0x7fb48a);
      if (hash3(x, 1, 7) < 0.30) { sky.col(x, y0 - 2 - (x & 1), y0, 0x7fb08a); sky.p(x + 1, y0 - 1, 0x6fa27c); }
    }
    // 丘の斜面
    for (let x = -B; x < W + B; x++) {
      const y0 = hillY(x);
      for (let y = y0; y < 92; y++) {
        const t = (y - y0) / (92 - y0) + (noise(x * 0.05, y * 0.12, 9) - 0.5) * 0.35;
        land.p(x, y, y === y0 ? P.slope[0] : P.slope[cl(1 + fl(t * 4 + (dith(x, y) - 0.5) * 0.7), 1, 4)]);
      }
      if (hash3(x, 2, 8) < 0.35) land.p(x, y0 - 1, P.slope[1]);
    }
    tree(land, 1, 212, hillY(212) + 2, 9, P.tree); tree(land, 2, 226, hillY(226) + 1, 7, P.tree);
    tree(land, 3, 384, hillY(384) + 3, 10, P.tree); tree(land, 4, 6, hillY(6) + 2, 10, P.tree);
    tree(land, 5, 322, hillY(322) + 1, 7, P.tree); tree(land, 6, 140, hillY(140) + 2, 8, P.tree);
    stall(land, 236, hillY(246) + 3, 0xe8584a, 0xfaf4ea); stall(land, 292, hillY(300) + 3, 0x4a90dc, 0xfaf4ea);
    stall(land, 162, hillY(172) + 3, 0xf0b83a, 0xfaf4ea); stall(land, 40, hillY(50) + 3, 0xe8584a, 0xfaf4ea);
    // 風車の塔
    {
      const x = 362, y = hillY(362) + 2;
      for (let j = 0; j < 27; j++) {
        const w = 4 + R(j * 0.13);
        for (let i = -w; i <= w; i++)
          land.p(x + i, y - 26 + j, i < -w + 2 ? 0xfffaf0 : i > w - 3 ? 0xc4b8a4 : j > 21 ? 0xa89c8c : 0xece2d0);
      }
      land.poly([[x - 6, y - 25], [x, y - 33], [x + 7, y - 25]], 0xb8493c); land.row(x - 6, x + 6, y - 26, 0x8c3228);
      land.r(x - 1, y - 6, 4, 6, 0x6a4628); land.r(x - 1, y - 15, 3, 3, 0x4a5f78);
      sc.mill = Object.assign(millFrames(), { x: x - 22, y: y - 25 - 22 });
    }
    // 敷物
    for (let i = 0; i < 22; i++) {
      const x = fl(r.range(-4, W - 8)), y = slopeY(r.range(0.34, 0.82))(x), n = 12 + fl(r.next() * 8), c = P.bunt[fl(r.next() * 5)];
      for (let j = 0; j < 4; j++) for (let k = 0; k < n; k++)
        land.p(x + k - j, y + j, ((k >> 1) + j) & 1 ? mix(c, 0xffffff, 0.45) : mix(c, P.haze, 0.2));
    }
    // 草地。色むらは大きく、差は小さく
    const Y1 = H + B;
    for (let y = FLOOR; y < Y1; y++) for (let x = -B; x < W + B; x++) {
      const t = (y - FLOOR) / (Y1 - FLOOR), s = GS(y), X = (x - 192) / s, Z = GZ(s),
        n = noise(X * 0.018 + 40, Z * 0.030 + 40, 21) * 0.65 + noise(X * 0.05 + 9, Z * 0.08 + 9, 22) * 0.35;
      let c = P.ga[cl(fl(t * 5.4 + (dith(x, y) - 0.5) * 0.6), 0, 5)]; const q = fl(n * 6 + (dith(x, y) - 0.5) * 0.4) / 6;
      c = mix(c, q > 0.5 ? 0xf0ff9a : P.dark, Math.abs(q - 0.5) * (q > 0.5 ? 0.30 : 0.34)); land.p(x, y, c);
    }
    for (let i = 0; i < 520; i++) {
      const t = r.next(), y = FLOOR + 5 + fl(t * t * (Y1 - FLOOR - 7)), x = fl(r.range(-B, W + B)), h = 1 + fl(t * 2.4),
        k = r.next() < 0.62;
      for (let j = 0; j < h; j++) land.mul(x, y - j, k ? P.dark : 0xf4ffb0, k ? 0.26 : 0.26);
      if (t > 0.5) land.mul(x + 1, y, k ? P.dark : 0xf4ffb0, 0.16);
    }
    for (let i = 0; i < 74; i++) {  // 花。立つ場所のまん中には少なめ
      const t = r.next(), y = FLOOR + 8 + fl(t * (Y1 - FLOOR - 14)), x = fl(r.range(-B, W + B)), c = P.flower[fl(r.next() * 4)];
      if (Math.hypot((x - 200) / 130, (y - 140) / 34) < 1) continue;
      if (y < 125) land.p(x, y, c);
      else {
        land.mul(x, y + 2, P.dark, 0.3); land.p(x, y - 1, c); land.p(x - 1, y, c); land.p(x + 1, y, c); land.p(x, y + 1, c);
        land.p(x, y, 0xf0b030);
      }
    }
    for (let x = -B; x < W + B; x++) {
      land.mul(x, FLOOR, P.dark, 0.5); land.mul(x, FLOOR + 1, P.dark, 0.3); if (hash3(x, 5, 5) < 0.5) land.mul(x, FLOOR + 2, P.dark, 0.25);
    }
    sc.sky = sky; sc.land = land;
    // 柵
    const f = new Px(W + 2 * B, 16, B, -77), w = P.wood;
    for (const y of [82, 87]) { f.row(-B, W + B - 1, y, w[0]); f.row(-B, W + B - 1, y + 1, w[1]); f.row(-B, W + B - 1, y + 2, w[3]); }
    for (let x = -4; x < W + B; x += 19) {
      f.r(x, 79, 4, 13, w[1]); f.col(x, 79, 91, w[0]); f.col(x + 3, 79, 91, w[2]); f.row(x, x + 3, 78, w[0]); f.p(x + 1, 83, w[3]);
      f.p(x + 1, 88, w[3]);
    }
    for (let i = 0; i < 90; i++) {
      const x = fl(hash3(i, 1, 44) * (W + 2 * B)) - B; f.col(x, 90 - fl(hash3(i, 2, 44) * 3), 92, i & 1 ? 0x6fb454 : 0x57994a);
    }
    sc.rails = [prop(f)];
    // 木の看板
    sc.boardP = boardFrame(P.board, {
      behind(p) {
        for (const x of [160, 220]) {
          p.r(x, 30, 5, 30, w[1]); p.col(x, 30, 59, w[0]); p.col(x + 4, 30, 59, w[3]);
        } p.poly(
          [[142, 6], [150, -3], [234, -3], [242, 6]], 0xb8493c
        ); p.row(150, 233, -4, 0xe07a5c); for (let y = -2; y < 6; y += 3) for (
          let x = 142 + ((y & 1) * 4); x < 242; x += 8
        ) if (p.get(x, y) >= 0) p.p(x, y, 0x8c3228); p.row(142, 241, 5, 0x8c3228);
      },
      over(p) {
        p.r(150, 6, 84, 2, w[1]); p.r(150, 33, 84, 2, w[1]); p.r(150, 6, 2, 29, w[1]); p.r(232, 6, 2, 29, w[1]); p.row(150, 233, 6, w[0]);
        p.col(150, 6, 34, w[0]); p.row(150, 233, 34, w[3]); p.col(233, 6, 34, w[3]);
        for (const [x, y] of [[151, 7], [231, 7], [151, 32], [231, 32]]) p.p(x, y, 0xf0d8a8);
      }
    });
  }
  function fieldCrowd(sc, P) {
    const s = sc.seed & 0xffff;
    /* 芝生席はびっしりやのうて、何人かずつのかたまり */
    const loose = (q, m) => (c, ri) => hash3(s + ri * 7, fl(c / 3), m) < q, L = i => crowdLook(sc, P, P.hz[i], P.it[i]);
    sc.groups = [
      stand([slopeY(0.20), slopeY(0.36)], { cw: 5, per: 3, s: 0, seed: s + 100, look: L(0), skip: loose(0.52, 1) }),
      stand([slopeY(0.52), slopeY(0.66)], { cw: 6, per: 2, s: 1, seed: s + 200, look: L(1), skip: loose(0.34, 2) }),
      stand([() => 78], { cw: 8, per: 1, s: 2, seed: s + 300, look: L(2), skip: loose(0.16, 3), seat: 74 }),
      stand([() => 86], { cw: 8, per: 1, s: 2, seed: s + 400, look: L(2), x0: -8, skip: loose(0.12, 4), seat: 84 })
    ];
    sc.flags = bigFlags(sc, P, 0.1, 20, [[4, 66, 0.35], [208, 64, 0.45], [348, 60, 0.15], [376, 64, 0.55], [146, 66, 0.25]]);
  }
  function moundPad(P, rx, ry, col) {
    const ring = col === undefined ? null : col;
    return pad(rx, ry, 6, {
      shade: P.dark, side: P.soil,
      edge(p) {
        for (let x = -rx; x < rx; x++) {
          const v = Math.sqrt(1 - Math.pow((x + 0.5) / rx, 2)) * ry, n = 1 + fl(hash3(x, rx, 6) * 3.2);
          for (let j = 0; j < n; j++) p.p(x, R(v) + j, j === n - 1 ? 0x4f9444 : 0x68ad50);
          if (hash3(x, rx, 7) < 0.06) p.p(x, R(v) + 4, 0xe0b880);
        }
      },
      top(u, v, d, x, y) {
        const w = (1 - d) * rx, e = inset(u, v, rx, ry); if (w < 2 || e < 1.1) return v < 0 ? 0xc8f296 : 0xa8e07c;
        if (ring !== null && (w < 5 && w > 3)) return ring;
        const k = noise((x + 300) * 0.09, (y + 100) * 0.22, rx) + (dith(x, y) - 0.5) * 0.12;
        let c = k > 0.56 ? 0xa2dc7a : k > 0.34 ? 0x96d470 : 0x8bc968;
        const h = hash3(x, y, rx + 5); if (h < 0.020) c = 0x72b456; else if (d > 0.62 && h > 0.994) c = P.flower[(x & 3)]; return c;
      }
    });
  }

  KIND.field = {
    label: '草原', amb: null,
    bake(sc, r) {
      bakeField(sc, r, FIELD);
      sc.clouds = [[-10, 6, 78, 24], [104, 18, 48, 14], [226, 1, 70, 20], [322, 12, 54, 15]].map(
        ([x, y, w, h], i) => ({ cv: cloud(sc.seed + 40 + i, w, h, FIELD.cloud), x, y, v: 1.8 + i * 0.4 })
      );
      sc.shade = cloudShade(FIELD.dark, 0.13);
      const tf = new Px(27, 8);
      [[-2, -1], [0, 0], [1, 2]].forEach(([a, b], f) => {
        tf.ox = f * 9 + 4; tf.oy = 7; tf.line(-1, 0, -3 + a, -4, 0x4b9145); tf.line(0, 0, a, -6, 0x62ac52);
        tf.line(1, 0, 3 + b, -4, 0x4b9145); tf.p(a, -7, 0xc4ee8a);
      });
      sc.tuft = tf.cv();
      sc.tufts = Array.from({ length: 34 }, (_, i) => {
        const y = 104 + fl(Math.pow(r.next(), 0.8) * (H - 100)), e = r.next() < 0.6;
        return { x: fl(e ? (r.next() < 0.5 ? r.range(-4, 60) : r.range(300, W)) : r.range(0, W)), y };
      }).sort((a, b) => a.y - b.y);
    },
    crowd: sc => fieldCrowd(sc, FIELD), pad: (rx, ry, col) => moundPad(FIELD, rx, ry, col), pf: 1,
    under(sc, g) {
      const T = sc.t, M = sc.mill, f = fl(T * (7 + sc.v * 9)) % M.N; g.drawImage(M.cv, f * M.S, 0, M.S, M.S, M.x, M.y, M.S, M.S);
      drawShade(sc, g);
      for (const q of sc.tufts) {
        const k = Math.sin(T * 1.7 - q.x * 0.045 + q.y * 0.02), n = k > 0.35 ? 2 : k < -0.55 ? 0 : 1;
        g.drawImage(sc.tuft, n * 9, 0, 9, 8, q.x, q.y, 9, 8);
      }
    },
    front(sc, g) {  // 風に乗る綿毛と花びら
      const T = sc.t;
      for (let i = 0; i < 16; i++) {
        const v = 10 + hash3(i, 1, 9) * 14, x = R((hash3(i, 2, 9) * W + T * v) % (W + 20) - 10),
          y = R(40 + hash3(i, 3, 9) * 160 + Math.sin(T * 1.1 + i * 1.7) * 7);
        g.fillStyle = i % 3 === 0 ? '#ffc4d8' : '#ffffff'; g.fillRect(x, y, i % 3 === 0 && fl(T * 4 + i) & 1 ? 2 : 1, 1);
        if (i % 3) { g.fillStyle = 'rgba(255,255,255,.45)'; g.fillRect(x - 1, y - 1, 3, 1); }
      }
    }
  };

  /* ---- 火山：岩だなの客席と、手前を流れる溶岩の川 ----
     岩は冷たい紫黒、光っとるもんは全部だいだい。この2色だけに絞ると、溶岩がいちばん熱く見える */
  const VOLC = pal({
    sky: ['#12071c', '#210a26', '#3d0f2c', '#66182c', '#9c2c28', '#d65426', '#f58c34', '#ffc05a'],
    smoke: ['#c8502c', '#7c2c34', '#40203a', '#22122a'],
    cone: ['#4a2434', '#26142a', '#c85a34'], lava: ['#fff6b8', '#ffd044', '#ff8a1e', '#ea4a18', '#8c2020'],
    rock: ['#e07a3c', '#6c3c44', '#432a3c', '#321f32', '#231628'], haze: '#4a2838', hz: [0.56, 0.44, 0.30, 0.16], dim: 0.06, fan: 0.52,
    rim2: '#ffa050', rimK: 0.55,
    sep: '#1a0c1c', it: [[0.16, 0.02, 0], [0.24, 0.03, 0.02], [0.22, 0.05, 0.04], [0.20, 0.05, 0.05]],
    light: ['#ffb02e', '#ff8a22', '#ffd45a'], flame: 1,
    ga: ['#352a3e', '#3d3046', '#46374d', '#4f3f55', '#58475c'], dark: '#150d1c', steel: ['#e8b088', '#8a6a74', '#443648', '#221a2a'],
    haz: ['#ffb82c', '#1c1420'],
    board: ['#33242e', '#b08078', '#1a1018', '#170a10'], stone: ['#a88084', '#745a66', '#4e3c4c', '#33263a'],
      top: ['#8c7c8a', '#807080', '#746676']
  });
  const ledge = (yc, k) => x => R(yc + Math.sin(x * 0.043 + k * 2.1) * 1.6 + Math.sin(x * 0.11 + k) * 1.1 - 7 * (WALL - yc) / 30 * bow(x));
  const LEDGES = [ledge(54, 1), ledge(63, 2), ledge(72, 3)];
  const CRX = 322, CRY = 13;  // 火口

  function bakeVolcano(sc, r, P) {
    const sky = full(-B, 92), land = full(-B, H + B);
    sky.sky(P.sky, -B, 62, 0.5);
    /* 遠くの尾根。空の明るさに向かって黒く抜く */
    for (const [y0, a, f, c] of [[46, 6, 0.045, 0x6a1e30], [53, 5, 0.07, 0x3a1630]]) for (let x = -B; x < W + B; x++) {
      const y1 = R(y0 + Math.sin(x * f + y0) * a * 0.6 + Math.sin(x * f * 2.7 + 1) * a * 0.35 + hash3(x >> 1, y0, 4) * 1.6);
      sky.p(x, y1, mix(c, 0xff8a40, 0.45)); sky.col(x, y1 + 1, 74, c);
    }
    // 火口の山。すそを引いた、ひとつだけ大きい三角
    let j1 = 0, j2 = 0; sc.flow = [[-9, -0.60, 0.30, []], [-2, -0.13, 0.92, []], [5, 0.34, 0.66, []], [10, 0.74, 0.42, []]];
    const cone = y => { const u = (y - CRY) / 66; return Math.pow(cl(u, 0, 1), 1.32); };
    for (let y = CRY; y < 86; y++) {
      const u = (y - CRY) / 66, k = cone(y); j1 = cl(j1 + r.range(-1.1, 1.1), -2, 2); j2 = cl(j2 + r.range(-1.1, 1.1), -2, 2);
      const x0 = R(CRX - 17 - k * 112 + j1), x1 = R(CRX + 17 + k * 96 + j2);
      for (let x = x0; x <= x1; x++) {
        /* 山はだのひだ。火口から放射状に落ちる */
        const q = (x - CRX) / (17 + k * 104), rib = noise(q * 9 + 40, u * 1.6 + 3, 71) + (dith(x, y) - 0.5) * 0.14, lit = rib > 0.56,
          hot = cl(1 - u * 2.6, 0, 1);
        let c = lit ? P.cone[0] : P.cone[1]; if (hot > dith(x, y)) c = mix(c, P.cone[2], lit ? 0.62 : 0.26);
        sky.p(x, y, x === x0 || x === x1 ? mix(c, P.cone[2], 0.55 * (1 - u)) : c);
      }
      for (const f of sc.flow) if (u < f[2]) {
        const x = CRX + f[0] + f[1] * k * 100 + Math.sin(y * 0.24 + f[0]) * 1.8,
          w = 1 + R((1 - u / f[2]) * 1.7 + Math.sin(y * 0.4 + f[0]) * 0.5);
        f[3].push([R(x), y, w]); for (let i = -w - 2; i <= w + 2; i++) sky.mul(R(x) + i, y, P.lava[3], Math.abs(i) > w ? 0.30 : 1);
        sky.row(R(x) - w + 1, R(x) + w - 1, y, P.lava[2]);
      }
    }
    sky.ell(CRX, CRY + 1, 18, 3.2, P.cone[2]); sky.ell(CRX, CRY + 1, 16, 2.4, P.lava[2]); sky.ell(CRX, CRY + 1, 12, 1.6, P.lava[0]);
    for (
      const [x, h, w] of [
        [196, 16, 24], [228, 24, 20], [262, 18, 22], [386, 30, 26], [-4, 26, 26], [40, 17, 26], [128, 22, 26], [84, 13, 22]
      ]
    )
      peak(sky, 60 + x, x, 82 - h, 88, w, w, [0x34182c, 0x1f1024], 0);
    /* 手前の岩山に隠れたぶんは光らせん */
    for (const f of sc.flow) f[3] = f[3].filter(q => sky.get(q[0], q[1]) === P.lava[2]);
    for (let x = -B; x < W + B; x++) for (let y = 46; y < 84; y++) sky.mul(x, y, 0xf08038, cl((y - 46) / 60, 0, 1) * 0.36);
    sc.fire = halo(64, 38, 0xff7a24, 0.8); sc.core = halo(30, 13, 0xffdc80, 1);
    // 岩だな。上の面だけが溶岩に照らされる
    LEDGES.concat([() => 84]).forEach((f, i) => {
      for (let x = -B; x < W + B; x++) {
        const y0 = f(x) - (i === 0 ? 5 : 0), e = noise(x * 0.11, i * 3, 36) > 0.34;
        for (let y = y0; y < 92; y++) {
          const n = noise(x * 0.15, y * 0.20, 30 + i) + (dith(x, y) - 0.5) * 0.16 - (y - y0) * 0.012;
          land.p(
            x, y,
            y === y0 ? (e ? P.rock[0] : P.rock[1]) : y === y0 + 1 ? P.rock[1] : n > 0.60 ? P.rock[2] : n > 0.34 ? P.rock[3] : P.rock[4]
          );
        }
      }
    });
    for (const [x, h] of [[212, 26], [386, 36], [-4, 32], [126, 20], [300, 16]]) {
      const b = ledge(54, 1)(cl(x, 0, W));
      for (let y = b - h; y < b + 2; y++) {
        const w = 1 + R((y - b + h) * 0.24 + hash3(y, x, 3) * 1.4), d = x > 250 ? -1 : 1;  // 火口に向いた面が光る
        for (let i = -w; i <= w; i++)
          land.p(x + i, y, i * d === w ? P.rock[0] : i * d > w * 0.4 ? P.rock[1] : i * d < -w * 0.4 ? P.rock[4] : P.rock[3]);
      }
    }
    // 玄武岩の床。ひびは暗く、光るひびは端と奥だけ（立つ場所を静かに保つ）
    const Y1 = H + B, glow = full(FLOOR + 6, Y1);
    for (let y = FLOOR; y < Y1; y++) for (let x = -B; x < W + B; x++) {
      const t = (y - FLOOR) / (Y1 - FLOOR), s = GS(y), X = (x - 192) / s, Z = GZ(s), e = cells(X / 40 + 20, Z / 52 + 20, 77), id = CELL.id;
      const far = Math.max(Math.abs(x - 192) / 176, (y - 150) / 62), hot = cl((far - 0.80) * 2.6, 0, 1), cr = 0.055 / Math.max(0.6, s);
      let c = lerpN(P.ga, fl(t * 5 + (dith(x, y) - 0.5) * 0.6) / 5);
      c = mix(c, hash3(id, 1, 2) < 0.5 ? P.dark : 0x9a86a4, hash3(id, 2, 2) * 0.14);
      if (e < cr) {
        c = mix(c, P.dark, 0.60);
        if (hot > 0 && y > FLOOR + 8) {
          glow.p(x, y, e < cr * 0.5 ? P.lava[1] : P.lava[2], cl(hot * 1.2, 0, 1)); glow.p(x, y - 1, P.lava[3], hot * 0.42);
          glow.p(x, y + 1, P.lava[3], hot * 0.42);
        }
      }
      else if (e < 0.10 / Math.max(0.6, s)) c = mix(c, 0xb8a0bc, 0.16);
      if (hot > 0 && e < 0.34 && (0.34 - e) * 2.2 * hot > dith(x, y) * 0.9) c = mix(c, 0xd84a20, 0.30);  // 光るひびのまわりは熱い
      /* 川の照り返し */
      const g = 1 - (y - FLOOR - 5) / 24; if (g > dith(x, y)) c = mix(c, 0xff6a24, 0.10 + g * 0.30);
      land.p(x, y, c);
    }
    for (let i = 0; i < 220; i++) {
      const t = r.next(), y = FLOOR + 9 + fl(t * t * (Y1 - FLOOR - 11)), x = fl(r.range(-B, W + B));
      land.mul(x, y, r.next() < 0.5 ? P.dark : 0xd8b8d0, 0.18); if (t > 0.6) land.mul(x + 1, y, P.dark, 0.2);
    }
    sc.sky = sky; sc.land = land; sc.glow = prop(glow);
    // 溶岩の川：つなぎ目の無い帯を横に流す
    const L = 192, rv = new Px(L, 8);
    for (let y = 0; y < 8; y++) for (let x = 0; x < L; x++) {
      const a = x / L * TAU,
        n = noise(Math.cos(a) * 4 + 20, Math.sin(a) * 4 + y * 0.42, 88) * 0.68
        + noise(Math.cos(a) * 9 + 50, Math.sin(a) * 9 + y * 0.8, 89) * 0.32;
      rv.p(
        x, y,
          y === 0 ? P.lava[4] : y === 1 ? P.lava[3] : y === 7 ? P.lava[3] : n > 0.62 ? P.lava[0] : n > 0.46 ? P.lava[1] : n > 0.31
          ? P.lava[2] : P.lava[3]
      );
    }
    sc.river = rv.cv();
    // 鉄の柵。しま模様の注意板つき
    const f = new Px(W + 2 * B, 14, B, -78), S = P.steel; f.r(-B, 80, W + 2 * B, 10, S[2]); f.row(-B, W + B, 80, S[1]);
    f.row(-B, W + B, 81, S[2]);
    for (let x = -B; x < W + B; x++) {
      for (let y = 83; y < 88; y++) f.p(x, y, ((x + y + 400) % 14) < 7 ? mix(P.haz[0], P.dark, y > 86 ? 0.36 : 0.16) : P.haz[1]);
      f.p(x, 89, mix(S[3], 0xff6a24, 0.5)); f.p(x, 90, P.dark);
    }
    for (let x = 2; x < W + B; x += 38) {
      f.r(x, 79, 5, 12, S[1]); f.col(x, 79, 90, S[0]); f.col(x + 4, 79, 90, S[3]); f.p(x + 2, 82, S[3]); f.p(x + 2, 88, S[3]);
      f.row(x, x + 4, 89, mix(S[1], 0xff7a30, 0.6));
    }
    sc.rails = [prop(f)];
    // 石板を鎖で吊る
    sc.boardP = boardFrame(P.board, {
      behind(p) {
        for (const x of [164, 218]) for (let y = -12; y < 6; y += 4) {
          p.r(x, y, 3, 3, 0xb09aa0); p.p(x + 1, y + 1, 0x2a1c24); p.p(x + 1, y + 3, 0x7a666c);
        }
        for (let y = 0; y < 42; y++) for (let x = 142; x < 243; x++) {
          const dx = Math.max(0, Math.abs(x + 0.5 - 192) - 40), dy = Math.max(0, Math.abs(y + 0.5 - 20.5) - 12),
            w = 5.4 + noise(x * 0.18, y * 0.18, 50) * 3.6;
          if (Math.hypot(dx, dy) > w) continue; const n = noise(x * 0.3, y * 0.3, 51) + (20.5 - y) * 0.022 + (x - 192) * 0.004;
          p.p(x, y, n > 0.80 ? P.stone[0] : n > 0.5 ? P.stone[1] : n > 0.25 ? P.stone[2] : P.stone[3]);
        }
      }
    });
  }
  function volcanoCrowd(sc, P) {
    const s = sc.seed & 0xffff, L = i => crowdLook(sc, P, P.hz[i], P.it[i]), few = (n, q) => (c, i) => hash3(s + i * 3, fl(c / n), 1) < q;
    sc.groups = [
      stand([x => LEDGES[0](x) + 1], { cw: 5, per: 3, s: 0, seed: s + 100, look: L(0), skip: few(3, 0.12) }),
      stand([x => LEDGES[1](x) + 1, x => LEDGES[2](x) + 1], { cw: 6, per: 2, s: 1, seed: s + 200, look: L(1), skip: few(4, 0.08) }),
      stand([() => 77], { cw: 8, per: 1, s: 2, seed: s + 300, look: L(2), skip: few(1, 0.08), seat: 74 }),
      stand([() => 85], { cw: 8, per: 1, s: 2, seed: s + 400, look: L(3), x0: -8, skip: few(1, 0.06), seat: 84 })
    ];
    sc.flags = bigFlags(sc, P, 0.18, 20, [[4, 62, 0.35], [160, 64, 0.18], [206, 62, 0.45], [356, 60, 0.12], [374, 66, 0.55]]);
  }
  function slabPad(P, rx, ry, col, f) {
    const hot = col === undefined ? P.lava[2] : col, k = [0, 0.18, 0.34, 0.18][f], ring = mix(hot, 0xfff0b0, k);
    return pad(rx, ry, 7, {
      shade: P.dark, side: [mix(ring, P.dark, 0.25), 0x4a3c50, 0x3e3246, 0x33283b, 0x291f31, 0x211828],
      edge(p) {
        for (let i = 0; i < 26; i++) {
          const a = hash3(i, rx, 1) * Math.PI, x = R(Math.cos(a) * rx * 0.98), y = R(Math.sin(a) * ry), n = 2 + fl(hash3(i, rx, 2) * 4);
          for (let j = 1; j <= n; j++) p.p(x + (hash3(i, j, 3) < 0.3 ? 1 : 0), y + j, mix(ring, P.dark, j / n * 0.6));
        }
      },
      top(u, v, d, x, y) {
        const w = (1 - d) * rx, e = inset(u, v, rx, ry); if (w < 1.8 || e < 1) return mix(ring, 0xffffff, v < 0 ? 0.35 : 0.1);
        if (w < 4.2 || e < 2) return ring;
        const q = cells(x / 17 + 60, y / 6.5 + 60, rx + 9), id = CELL.id; if (w < 6 || e < 3) return mix(P.top[2], P.dark, 0.35);
        return q < 0.07 ? mix(P.top[2], P.dark, 0.30) : mix(P.top[fl(hash3(id, 3, 3) * 3)], 0xffffff, v < -0.3 ? 0.10 : 0.02);
      }
    });
  }

  KIND.volcano = {
    label: '火山', dark: 1, amb: { c: 0xff7a30, a: 0.10 }, led: ['#ffb468', '#ffe690'],
    bake(sc, r) {
      bakeVolcano(sc, r, VOLC); sc.puff = [0, 1, 2, 3].map(i => cloud(sc.seed + 50 + i, 30 + i * 12, 15 + i * 5, VOLC.smoke, 1));
    },
    crowd: sc => volcanoCrowd(sc, VOLC), pad: (rx, ry, col, f) => slabPad(VOLC, rx, ry, col, f), pf: 4,
    back(sc, g) {
      const T = sc.t, v = sc.v;
      /* 噴煙 */
      for (let i = 7; i >= 0; i--) {
        const a = (T * 0.055 + i / 8) % 1, c = sc.puff[Math.min(3, fl(a * 4.4))];
        g.globalAlpha = 0.92 * cl(a * 8, 0, 1) * cl((1 - a) * 3, 0, 1);
        g.drawImage(
          c, R(CRX - a * 200 + Math.sin(i * 2.3) * 5 - c.width / 2),
            R(CRY - 4 - Math.pow(a, 0.6) * 15 - c.height / 2 + Math.sin(i * 1.7) * 3)
        );
      }
      g.globalAlpha = 1;
      const k = 0.5 + Math.sin(T * 2.1) * 0.12 + Math.sin(T * 5.3) * 0.06 + v * 0.2; g.globalCompositeOperation = 'lighter';
      glowAt(g, sc.fire, CRX, CRY + 1, k * 0.8); glowAt(g, sc.core, CRX, CRY + 1, k * 1.1); g.globalCompositeOperation = 'source-over';
      /* 山はだを下る溶岩 */
      for (const [, , , pts] of sc.flow) for (const [x, y, w] of pts) {
        const q = ((y * 0.8 - T * 13) % 9 + 9) % 9;
        if (q < 3.4) { g.fillStyle = q < 1.6 ? '#fff0a0' : '#ffb838'; g.fillRect(x - w + 1, y, Math.max(1, w * 2 - 1), 1); }
      }
      /* 火の玉 */
      const N = 4 + R(v * 8), per = 3.4 - v * 1.6, n = fl(T / per), t = T - n * per;
      if (t < 2) for (let i = 0; i < N; i++) {
        const vx = (hash3(n, i, 1) - 0.5) * 74, vy = 22 + hash3(n, i, 2) * 22, y = CRY + 1 - vy * t + 21 * t * t; if (y > 70) continue;
        g.fillStyle = t < 0.5 ? '#fff0a0' : t < 1.1 ? '#ffa030' : '#d84a20';
        g.fillRect(R(CRX + vx * t), R(y), t < 1 ? 2 : 1, t < 1 ? 2 : 1);
      }
    },
    under(sc, g) {
      const T = sc.t, w = 192, x = -(T * 9 % w); for (let i = x; i < W; i += w) g.drawImage(sc.river, R(i), FLOOR);
      g.globalAlpha = 0.62 + Math.sin(T * 1.6) * 0.26; g.drawImage(sc.glow.cv, sc.glow.x, sc.glow.y); g.globalAlpha = 1;
      /* 川のしぶき */
      g.fillStyle = '#fff4b8';
      for (let i = 0; i < 7; i++) {
        const k = fl(T * 1.2 + i * 0.4), a = (T * 1.2 + i * 0.4) % 1;
        if (a < 0.5) g.fillRect(fl(hash3(i, k, 8) * W), FLOOR + 1 - R(Math.sin(a * TAU) * 4), 1 + (a < 0.25 ? 1 : 0), 1);
      }
    },
    /* 火の粉 */
    front(sc, g) {
      const T = sc.t, N = 30 + R(sc.v * 26); let last = '';
      for (let i = 0; i < N; i++) {
        const v = 13 + hash3(i, 1, 9) * 24, a = (hash3(i, 2, 9) + T * v / 240) % 1, y = R(H + 6 - a * 240),
          x = R(hash3(i, fl(hash3(i, 2, 9) + T * v / 240), 3) * W + Math.sin(T * (1 + hash3(i, 4, 9)) + i) * 9),
          c = a < 0.35 ? '#ffe07a' : a < 0.7 ? '#ff9436' : '#d2502a';
        if (c !== last) g.fillStyle = last = c; if (y < H - 1 && (T * 3 + i) % 1 < 0.82) g.fillRect(x, y, i % 4 ? 1 : 2, i % 4 ? 1 : 2);
      }
    }
  };

  /* ---- 雪原：夕やみのオーロラの下。かまくらと雪の段が客席 ---- */
  const SNOW = pal({
    sky: ['#0c1a3e', '#13295a', '#1c4074', '#2b5e8c', '#4b86a8', '#86b6c8', '#c2dde2'],
    far: ['#5b7ba2', '#42608a', '#dfeefa', '#8fb0d2'], mid: ['#4c6c94', '#38557e', '#eef7fd', '#9dbddb'],
    fir1: ['#2e5d70', '#244b60', '#2a3a4a', '#bcd8e8'], fir2: ['#3a7a6c', '#285a56', '#4a3a34', '#f0f8fd'],
    bank: ['#ffffff', '#e2f0f8', '#c6ddec', '#abc9e0', '#93b6d3'], haze: '#9fbfd8', hz: [0.36, 0.24, 0.08], sep: '#16284a', fan: 0.48,
    it: [[0.05, 0.02, 0], [0.07, 0.06, 0.02], [0.06, 0.08, 0.03]], light: ['#ffd070', '#ffb050'],
    ga: ['#8fb4d2', '#98bcd8', '#a3c5df', '#aecee5', '#bad8eb', '#c6e1f0'], dark: '#5b87b4',
    wood: ['#c89a68', '#a87848', '#7c5632', '#583c24'], board: ['#7c5632', '#c89a68', '#583c24', '#14233c'],
    ice: ['#f4fbff', '#d4ecf8', '#bfe0f2', '#8cc0e0', '#5f9cc8', '#437fb0']
  });
  const bankY = (yc, k) => x => R(yc + Math.sin(x * 0.030 + k * 1.7) * 1.8 + Math.sin(x * 0.083 + k) * 0.9 - 7 * (WALL - yc) / 30 * bow(x));
  const BANKS = [bankY(58, 1), bankY(66, 2), bankY(74, 3)];

  function kamakura(p, x, y, s) {  // かまくら
    for (let j = -s; j < 1; j++) for (let i = -R(s * 1.25); i <= s * 1.25; i++) {
      const u = i / (s * 1.25), v = j / s, q = u * u + v * v; if (q > 1) continue; const L = -u * 0.45 - v * 0.75 + Math.sqrt(1 - q) * 0.2;
      p.p(x + i, y + j, L > 0.72 ? 0xffffff : L > 0.42 ? 0xe6f3fa : L > 0.12 ? 0xc8dfee : 0xa6c6de);
    }
    const a = R(s * 0.46), h = R(s * 0.68);
    for (let j = -h; j < 1; j++) for (let i = -a; i <= a; i++) {
      const u = i / (a + 0.5), v = cl((j + h * 0.45) / (h * 0.55), -1, 0); if (u * u + v * v > 1) continue; const t = (j + h) / h;
      p.p(x + i, y + j, Math.abs(u) > 0.7 ? 0xe88a3a : t < 0.35 ? 0xffd27a : t < 0.7 ? 0xffb652 : 0xffe6a8);
    }
    p.r(x - 1, y - 3, 3, 3, 0x7a4a2c); p.p(x, y - 4, 0xfff6d0);
  }

  function bakeSnow(sc, r, P) {
    const sky = full(-B, 92), land = full(-B, H + B);
    sky.sky(P.sky, -B, 66, 0.45);
    for (let i = 0; i < 80; i++)
      sky.p(
        fl(r.range(-B, W + B)), fl(Math.pow(r.next(), 1.4) * 44) - B, [0x7a9cd0, 0xb8d4f4, 0xffffff][fl(r.next() * 3)], r.range(0.35, 1)
      );
    const M = [[10, 34, 60, 66], [66, 24, 62, 60], [120, 36, 56, 50], [236, 28, 60, 62], [286, 22, 60, 60]];
    M.forEach(([x, y, a, b], i) => peak(land, 41 + i, x, y, 80, a, b, P.far, 0.74));
    peak(land, 71, 338, 9, 82, 88, 76, P.mid, 0.70);
    for (let x = -B; x < W + B; x++) for (let y = 44; y < 80; y++) if (land.get(x, y) >= 0)
      land.mul(x, y, 0xb4d2de, cl((y - 44) / 40, 0, 1) * 0.5);
    for (let i = 0; i < 74; i++) {
      const x = -10 + i * 5.6 + r.range(-2, 2); fir(land, fl(x), fl(64 + r.range(-2, 3) - 5 * bow(x)), fl(r.range(10, 17)), P.fir1, 0);
    }
    // 雪の段
    BANKS.concat([() => 83]).forEach((f, i) => {
      for (let x = -B; x < W + B; x++) {
        const y0 = f(x) - 1;
        for (let y = y0; y < 92; y++) {
          const n = (y - y0) / 9 + (noise(x * 0.09, y * 0.2, 60 + i) - 0.5) * 0.7 + (dith(x, y) - 0.5) * 0.3;
          land.p(x, y, y <= y0 + 1 ? P.bank[0] : P.bank[cl(1 + fl(n * 3), 1, 4)]);
        }
      }
      if (i === 0) {
        kamakura(land, 222, BANKS[0](222) + 1, 13); kamakura(land, 366, BANKS[0](366) + 1, 14); kamakura(land, 26, BANKS[0](26) + 1, 13);
        kamakura(land, 122, BANKS[0](122) + 1, 11);
      }
    });
    for (const [x, h, k] of [[204, 26, 0], [244, 22, 0], [342, 24, 0], [388, 34, 0], [2, 32, 0], [146, 22, 0], [296, 20, 0]])
      fir(land, x, BANKS[k](cl(x, 0, W)) + 1, h, P.fir2, 1);
    // 雪の地面。吹きだまりの起伏に、左奥からの光を当てる。白い四皇モンが沈まんよう、地は少し暗めの青
    const Y1 = H + B, hill = (X, Z) => noise(X / 128 + 20, Z / 58 + 20, 71) + noise(X / 52 + 40, Z / 26 + 40, 72) * 0.30;
    for (let y = FLOOR; y < Y1; y++) for (let x = -B; x < W + B; x++) {
      const t = (y - FLOOR) / (Y1 - FLOOR), s = GS(y), X = (x - 192) / s, Z = GZ(s),
        c = P.ga[cl(fl(t * 5.6 + (dith(x, y) - 0.5) * 0.7), 0, 5)];
      const L = (hill(X, Z) - hill(X - 9, Z + 11)) * 7.5 + (dith(x, y) - 0.5) * 0.55;
      land.p(
        x, y,
        t < 0.30 && (0.30 - t) * 2.6 > dith(x, y) ? mix(c, 0x58c8bc, 0.20) : L > 1.5 ? mix(c, 0xffffff, 0.46) : L > 0.85
          ? mix(c, 0xffffff, 0.24) : L < -1.5 ? mix(c, P.dark, 0.24) : L < -0.8
        ? mix(c, P.dark, 0.11) : c
      );
    }
    /* そりの跡 */
    for (let Z = -200; Z < 330; Z += 0.5) {
      const s = 1 / (1 + Z / 424), y = R(VAN + 119 * s);
      for (const k of [0, 9]) {
        const x = R(192 + (150 + k + Math.sin(Z * 0.012) * 46 - Z * 0.16) * s); land.mul(x, y, P.dark, 0.12);
        if (s > 0.95) land.mul(x + 1, y, 0xffffff, 0.14);
      }
    }
    for (let i = 0; i < 150; i++) {
      const t = r.next(), y = FLOOR + 6 + fl(t * (Y1 - FLOOR - 8)), x = fl(r.range(-B, W + B)); land.mul(x, y, 0xffffff, 0.6);
    }
    for (let x = -B; x < W + B; x++) { land.mul(x, FLOOR, P.dark, 0.5); land.mul(x, FLOOR + 1, P.dark, 0.26); }
    sc.sky = sky; sc.land = land;
    // 雪のブロックを積んだ壁と、灯籠
    const f = new Px(W + 2 * B, 18, B, -75); sc.lamps = [];
    for (let x = -B; x < W + B; x++) {
      const y0 = 80 + (hash3(fl((x + 400) / 9), 1, 3) < 0.4 ? 1 : 0);
      for (let y = y0; y < 91; y++) {
        const q = fl((y - 80) / 5), j = (x + 400 + (q & 1) * 11) % 22;
        f.p(
          x, y,
          y === y0 ? P.bank[0] : y > 89 ? P.dark : (y - 80) % 5 === 4 || j === 0 ? P.bank[4] : j === 1 || (y - 80) % 5 === 0 ? P.bank[1]
          : P.bank[2]
        );
      }
    }
    /* 人にかぶらんよう、灯りは壁のくぼみに置く */
    for (let x = 16; x < W; x += 44) {
      f.art(
        x, 82, ['..ooo..', '.oyyyo.', 'oyywyyo', 'oywwwyo', 'oywwwyo', 'oyywyyo', 'ooooooo'], { o: 0xc8743a, y: 0xffc25a, w: 0xfff4c8 }
      );
      f.row(x - 1, x + 7, 81, 0xffffff); sc.lamps.push(x + 3);
    }
    sc.lamp = halo(20, 11, 0xffb040, 0.75);
    sc.rails = [prop(f)];
    // 丸太の看板。雪がつもって、つららが下がる
    const w = P.wood;
    sc.boardP = boardFrame(P.board, {
      behind(p) { for (const x of [158, 221]) { p.r(x, 28, 6, 36, w[1]); p.col(x, 28, 63, w[0]); p.col(x + 5, 28, 63, w[3]); } },
      over(p) {
        p.r(148, 4, 88, 4, w[1]); p.row(148, 235, 4, w[0]); p.row(148, 235, 7, w[3]); p.r(148, 32, 88, 4, w[1]); p.row(148, 235, 32, w[0]);
        p.row(148, 235, 35, w[3]); p.r(149, 6, 3, 28, w[1]); p.r(232, 6, 3, 28, w[2]); p.ell(148, 6, 2.6, 2.6, w[0]);
        p.ell(236, 6, 2.6, 2.6, w[2]); p.ell(148, 34, 2.6, 2.6, w[0]); p.ell(236, 34, 2.6, 2.6, w[2]);
        for (let x = 146; x < 239; x++) {
          const h = 2 + R(noise(x * 0.13, 1, 81) * 4); for (let j = 0; j < h; j++) p.p(x, 4 - j, j === 0 ? 0xc6ddec : 0xffffff);
          if (hash3(x, 2, 81) < 0.3) p.p(x, 5, 0xffffff);
        }
        for (let x = 150; x < 235; x++) if (hash3(x, 5, 82) < 0.34) {
          const n = 1 + fl(hash3(x, 6, 82) * 5); for (let j = 0; j < n; j++) p.p(x, 36 + j, j < n - 1 ? 0xd8eefa : 0xffffff);
        }
      }
    });
    // オーロラ：縦の光の筋が並んだ幕を2枚焼いて、逆向きにすべらせる（つなぎ目が出らんよう、横は1周で元へ戻る波だけで作る）
    const L = 480; sc.aur = [0, 1].map(q => {
      const p = new Px(L, 62),
        wv = (x, a, b, c) => Math.sin(x / L * TAU * a + 1.3 + q) * 0.5 + Math.sin(x / L * TAU * b + q * 2) * 0.32
        + Math.sin(x / L * TAU * c + 4) * 0.18;
      for (let x = 0; x < L; x++) {
        const y0 = 47 + wv(x, 2, 5, 9) * 9, h = 30 + wv(x, 3, 7, 13) * 13,
          ray = cl(0.62 + wv(x, 4, 11, 31) * 0.55 + (hash3(x >> 1, q, 91) - 0.5) * 0.42, 0.10, 1);
        for (let y = 0; y < 62; y++) {
          const t = (y0 - y) / h; if (t < -0.07 || t > 1) continue;
          const a = (t < 0.05 ? cl((t + 0.07) / 0.12, 0, 1) : Math.pow(1 - t, 1.25)) * ray, k = fl(a * 7 + (dith(x, y) - 0.5) * 0.9) / 7;
          if (k > 0) p.p(x, y, t < 0.22 ? 0x8dffc4 : t < 0.5 ? 0x4fe0c4 : t < 0.74 ? 0x6fa0f0 : 0xb67af0, k * (q ? 0.62 : 0.80));
        }
      }
      return p.cv();
    });
  }
  function snowCrowd(sc, P) {
    const s = sc.seed & 0xffff, L = i => crowdLook(sc, P, P.hz[i], P.it[i]), hut = x => [26, 122, 222, 366].some(q => Math.abs(x - q) < 17);
    sc.groups = [
      stand([BANKS[0]], { cw: 5, per: 3, s: 0, seed: s + 100, look: L(0), skip: (c, i, x) => hut(x) || hash3(s, fl(c / 3), 1) < 0.16 }),
      stand([BANKS[1], BANKS[2]], { cw: 6, per: 2, s: 1, seed: s + 200, look: L(1), skip: (c, i) => hash3(s + i, fl(c / 4), 2) < 0.12 }),
      stand([() => 78], { cw: 8, per: 1, s: 2, seed: s + 300, look: L(2), skip: c => hash3(s, c, 5) < 0.08, seat: 74 }),
      stand([() => 86], { cw: 8, per: 1, s: 2, seed: s + 400, look: L(2), x0: -8, skip: c => hash3(s, c, 6) < 0.06, seat: 84 })
    ];
    sc.flags = bigFlags(sc, P, 0.12, 20, [[4, 64, 0.35], [160, 66, 0.18], [208, 64, 0.45], [350, 62, 0.12], [374, 68, 0.55]]);
  }
  function icePad(P, rx, ry, col) {
    const I = P.ice, ring = col === undefined ? I[0] : mix(col, 0xffffff, 0.25);
    return pad(rx, ry, 7, {
      shade: P.dark, side: [I[2], I[3], I[3], I[4], I[4], I[5]],
      edge(p) {
        for (let x = -rx; x < rx; x++) {
          const v = Math.sqrt(1 - Math.pow((x + 0.5) / rx, 2)) * ry, h = hash3(x, rx, 21);
          if (h < 0.22) for (let j = 1; j < 2 + h * 22; j++) p.p(x, R(v) + j, I[1]); else if (h > 0.9) p.p(x, R(v) + 3, 0xffffff);
        }
      },
      top(u, v, d, x, y) {
        const w = (1 - d) * rx, e = inset(u, v, rx, ry); if (w < 3 || e < 1.3) return ring; if (w < 4.4 || e < 2.2) return I[3];
        const q = (x * 0.8 + y * 3 + 900) % 62, c = cells(x / 30 + 80, y / 10 + 80, rx + 3) < 0.035;
        return c ? mix(I[2], 0xffffff, 0.55) : q < 7 || (q > 11 && q < 13) ? mix(I[1], 0xffffff, 0.55)
          : fl(d * 5 + (dith(x, y) - 0.5) * 0.5) & 1 ? I[1] : mix(I[1], I[2], 0.45);
      }
    });
  }

  KIND.snow = {
    label: '雪原', dark: 1, amb: { c: 0x8fb8e8, a: 0.08 }, led: ['#a8e0ff', '#ffe28a'],
    bake(sc, r) { bakeSnow(sc, r, SNOW); }, crowd: sc => snowCrowd(sc, SNOW), pad: (rx, ry, col) => icePad(SNOW, rx, ry, col), pf: 1,
    /* ゆれるオーロラ */
    back(sc, g) {
      const T = sc.t, v = sc.v, put = (c, x, y, a) => {
        g.globalAlpha = a; x = -(((x % 480) + 480) % 480); for (; x < W; x += 480) g.drawImage(c, R(x), R(y));
      };
      put(sc.aur[1], -T * 3.1, -13 + Math.sin(T * 0.23) * 3, 0.62 + Math.sin(T * 0.6) * 0.16 + v * 0.2);
      put(sc.aur[0], T * 4.3 + 150, -10 + Math.sin(T * 0.31 + 2) * 3, 0.74 + Math.sin(T * 0.43 + 1) * 0.16 + v * 0.1); g.globalAlpha = 1;
    },
    /* 灯籠のまたたき・地面のきらめき */
    mid(sc, g) {
      const T = sc.t;
      for (let i = 0; i < sc.lamps.length; i++) glowAt(g, sc.lamp, sc.lamps[i], 87, 0.62 + 0.16 * Math.sin(T * (5 + i) + i * 2));
      g.fillStyle = '#ffffff';
      for (let i = 0; i < 12; i++) {
        const k = fl(T * 0.9 + i * 0.31), a = (T * 0.9 + i * 0.31) % 1; if (a > 0.4) continue;
        const x = fl(hash3(i, k, 5) * W), y = 98 + fl(hash3(i, k, 6) * (H - 104)); g.fillRect(x, y, 1, 1);
        if (a > 0.1 && a < 0.3) { g.fillRect(x - 1, y, 3, 1); g.fillRect(x, y - 1, 1, 3); }
      }
    },
    /* 降る雪。手前ほど大きく速い */
    front(sc, g) {
      const T = sc.t; let last = '';
      for (let i = 0; i < 84; i++) {
        const z = i % 3, v = [13, 21, 33][z] * (0.85 + hash3(i, 1, 9) * 0.3), y = (hash3(i, 2, 9) * 224 + T * v) % 224 - 9,
          x = (hash3(i, 3, 9) * (W + 20) + Math.sin(T * (0.6 + hash3(i, 4, 9)) + i) * (4 + z * 3) + T * (3 + z * 3)) % (W + 20) - 10,
          c = z === 0 ? 'rgba(232,244,255,.62)' : '#ffffff';
        if (c !== last) g.fillStyle = last = c; g.fillRect(R(x), R(y), z === 2 ? 2 : 1, z === 2 ? 2 : 1);
      }
    }
  };

  /* ---- 銀河：王者決定戦。宇宙に浮かぶガラスの床と、浮き台の客席 ---- */
  const SPACE = pal({
    sky: ['#05061a', '#0a0a28', '#110f38', '#1a1448', '#271a5a', '#36226a'], neb: ['#7a2a9a', '#c0408c', '#2a5ab8', '#38b0d0'],
    planet: ['#fbe0a4', '#f0b870', '#d88850', '#b45c46', '#f6cc88'], ring: ['#f2dcb8', '#c8a0a0', '#8a6a9a'],
    haze: '#2c2a6a', hz: [0.46, 0.36, 0.20], fan: 0.55, rim2: '#8ae8ff', sep: '#0a0c2a',
    it: [[0.62, 0, 0], [0.70, 0, 0.01], [0.64, 0.01, 0.02]],
    light: ['#5cf0ff', '#ff6ad8', '#fff07a', '#a08aff'],
    metal: ['#8a96d8', '#4a5498', '#2e3670', '#1f2550', '#151a3a'], neon: ['#5cf4ff', '#ff5ad0'],
    floor: ['#10123a', '#161a4a', '#1d235c', '#252d6e', '#2d3780'], dark: '#080a22',
    board: ['#1a3a6a', '#8ff6ff', '#2a6aa0', '#071430'], top: ['#3c4c9c', '#46599f', '#5670b8']
  });

  function bakeSpace(sc, r, P) {
    const sky = full(-B, 94), land = full(FLOOR - 2, H + B);
    sky.sky(P.sky, -B, 92, 0.6);
    /* まっすぐ重ねると四角いむらが出るけん、ゆがめてから重ねる */
    const fbm = (x, y, s) => {
      const u = x + noise(x * 1.3 + 7, y * 1.3, s + 5) * 1.2 + y * 0.35, w = y + noise(x * 1.3, y * 1.3 + 7, s + 6) * 1.2 - x * 0.22;
      return noise(u, w, s) * 0.52 + noise(u * 2.1, w * 2.1, s + 1) * 0.30 + noise(u * 4.3, w * 4.3, s + 2) * 0.18;
    };
    for (let y = -B; y < 94; y++) for (let x = -B; x < W + B; x++) {  // 星雲
      const d = (dith(x, y) - 0.5) * 0.08, z = 101 + (sc.seed & 7), a = fbm(x * 0.013 + 3, y * 0.024 + 9, z) + d,
        b = fbm(x * 0.015 + 40, y * 0.026 + 2, z + 10) + d;
      if (b > 0.50) sky.mul(x, y, b > 0.66 ? P.neb[3] : P.neb[2], b > 0.70 ? 0.42 : b > 0.63 ? 0.32 : b > 0.57 ? 0.22 : 0.12);
      if (a > 0.43) sky.mul(x, y, a > 0.60 ? P.neb[1] : P.neb[0], a > 0.67 ? 0.60 : a > 0.59 ? 0.46 : a > 0.51 ? 0.32 : 0.16);
    }
    for (let i = 0; i < 230; i++) {
      const x = fl(r.range(-B, W + B)), y = fl(r.range(-B, 92)), k = r.next(),
        c = [0xffffff, 0xbcd8ff, 0xffd8f0, 0xfff0c0][fl(r.next() * 4)];
      sky.p(x, y, c, 0.3 + k * 0.7);
      if (k > 0.95) { sky.p(x - 1, y, c, 0.5); sky.p(x + 1, y, c, 0.5); sky.p(x, y - 1, c, 0.5); sky.p(x, y + 1, c, 0.5); }
    }
    const mir = sky.d.slice();  // 床に映す空。惑星まで映すと、右下に汚れのような影が出るけん、ここで控えておく
    // 輪のある惑星
    const cx = 334, cy = 29, rad = 35, ca = Math.cos(-0.36), sa = Math.sin(-0.36);
    const ring = front => {
      for (let y = -B; y < 92; y++) for (let x = 230; x < W + B; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy, X = dx * ca + dy * sa, Y = (-dx * sa + dy * ca) / 0.23,
          q = Math.sqrt(X * X + Y * Y) / rad;
        if ((Y > 0) !== front || q < 1.32 || q > 1.98 || (q > 1.60 && q < 1.65)) continue;
        const sh = !front && X > -6 && Math.abs(Y) < rad * 1.5 && X < rad * 1.2;
        sky.p(
          x, y,
          mix(
            q < 1.42 ? P.ring[2] : q < 1.60 ? P.ring[0] : q < 1.82 ? P.ring[1] : P.ring[2], 0x120a30,
            sh ? 0.62 : hash3(fl(q * 60), 1, 3) * 0.16
          ), q > 1.9 ? 0.55 : 0.92
        );
      }
    };
    for (const [k, a] of [[1.24, 0.07], [1.14, 0.09], [1.06, 0.13]]) sky.ell(cx, cy, rad * k, rad * k, 0xffc890, a);
    ring(false);
    for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++) {
      const u = (x + 0.5 - cx) / rad, v = (y + 0.5 - cy) / rad, q = u * u + v * v; if (q >= 1) continue;
      const nz = Math.sqrt(1 - q), la = -u * sa + v * ca, lo = u * ca + v * sa, n = noise(lo * 2.4 + 9, la * 9 + 9, 33) * 0.24,
        bd = fl((la + n * 0.6 + 1.2) * 6.2), L = -u * 0.62 - v * 0.50 + nz * 0.42 + (dith(x, y) - 0.5) * 0.16;
      let c = P.planet[((bd * 3) % 5 + 5) % 5]; if (Math.hypot(lo + 0.30, (la - 0.32) * 2) < 0.20) c = 0xc04a3c;
      c = L > 0.62 ? mix(c, 0xffffff, 0.28) : L > 0.22 ? c : L > -0.05 ? mix(c, 0x3a1450, 0.36) : L > -0.3 ? mix(c, 0x1c0c3c, 0.66)
        : mix(c, 0x0c0828, 0.86);
      sky.p(x, y, c);
    }
    ring(true);
    for (let y = 5; y < 16; y++) for (let x = 242; x < 256; x++) {
      const u = (x + 0.5 - 249) / 5.4, v = (y + 0.5 - 10.5) / 5.4; if (u * u + v * v >= 1) continue;
      const L = -u * 0.6 - v * 0.5 + (dith(x, y) - 0.5) * 0.2; sky.p(x, y, L > 0.3 ? 0xe8f4ff : L > -0.15 ? 0xa8c0e8 : 0x4a5490);
    }
    // ガラスの床：上の空を映す。升目は控えめ
    const Y1 = H + B;
    for (let y = FLOOR; y < Y1; y++) for (let x = -B; x < W + B; x++) {
      const t = (y - FLOOR) / (Y1 - FLOOR), s = GS(y), X = (x - 192) / s; let c = lerpN(P.floor, fl(t * 7 + (dith(x, y) - 0.5) * 0.7) / 7);
      const mx = cl(x + R(Math.sin(y * 0.9) * (0.5 + t)), -B, W + B - 1) + B, my = R(FLOOR - 1 - (y - FLOOR) * 0.74) + B,
        o = my < 0 ? 0 : mir[my * sky.w + mx];
      if (o) c = mix(c, (o & 255) << 16 | (o & 0xff00) | o >> 16 & 255, 0.34 * (1 - t * 0.75));
      /* 惑星の照り返しは、奥の床にほんのり乗せるだけ */
      const wm = 1 - Math.hypot((x - 334) / 92, (y - FLOOR) / 34);
      if (wm > 0 && wm * 0.9 > dith(x, y)) c = mix(c, 0xd89060, 0.05 + wm * 0.16);
      const k = X / 46, e = Math.abs(k - R(k)) * 46 * s; if (e < 0.62) c = mix(c, P.neon[0], 0.10 + t * 0.10);
      const pool = Math.hypot((x - 192) / 200, (y - 148) / 62);
      c = pool < 0.62 ? mix(c, 0x6a86ff, 0.10) : pool < 0.82 && dith(x, y) > (pool - 0.62) * 5 ? mix(c, 0x6a86ff, 0.10) : c;
      land.p(x, y, c);
    }
    for (let i = 0; i < 2400; i++) {
      const a = i / 2400 * TAU;
      for (const [q, al] of [[92, 0.42], [86, 0.18]]) {
        const s = 1 / (1 + q * Math.sin(a) / 424), x = R(192 + q * Math.cos(a) * s), y = R(VAN + 119 * s);
        if (y >= FLOOR) { const o = land.get(x, y); land.p(x, y, mix(o, P.neon[q > 90 ? 0 : 1], al * 0.5)); }
      }
    }
    const inC = (x, y) => { const s = GS(y); return floorCrown((x - 192) / s, GZ(s)); };
    for (let y = 116; y < 174; y++) for (let x = 100; x < 284; x++) {
      if (!inC(x, y)) continue; const e = !(inC(x - 1, y) && inC(x + 1, y) && inC(x, y - 1) && inC(x, y + 1));
      land.mul(x, y, e ? P.neon[0] : 0x7a96ff, e ? 0.46 : 0.13);
    }
    for (let x = -B; x < W + B; x++) {
      land.p(x, FLOOR - 1, 0xd8fcff); land.p(x, FLOOR, P.neon[0]); land.p(x, FLOOR + 1, mix(P.neon[0], P.floor[0], 0.45));
      land.mul(x, FLOOR + 2, P.neon[0], 0.28); land.mul(x, FLOOR + 3, P.neon[0], 0.14);
    }
    sc.sky = sky; sc.land = land;
    // 浮き台：左に3つ（本物の席）、右に大きいの1つ
    sc.bobs = [0, 1, 2].map(i => [1.5, 0.9 + i * 0.11, i * 2.2]).concat([[1.3, 0.6, 1]]); sc.seats = [];
    [138, 70, 2].forEach((x, i) => {
      const nz = P.neon[i & 1], bk = new Px(76, 42, 5 - x, -56), fr = new Px(76, 20, 5 - x, -79);
      bk.r(x, 60, 64, 24, P.metal[3], 0.86); for (let k = 0; k < 64; k += 8) bk.col(x + k, 60, 83, P.metal[1], 0.5);
      bk.row(x, x + 63, 59, nz); bk.row(x + 1, x + 62, 60, mix(nz, P.metal[3], 0.6)); bk.r(x + 1, 75, 62, 11, P.metal[2]);
      bk.row(x + 1, x + 62, 75, P.metal[0]); bk.r(x - 2, 60, 3, 25, P.metal[1]); bk.r(x + 63, 60, 3, 25, P.metal[1]);
      bk.col(x - 2, 60, 84, P.metal[0]); bk.p(x - 1, 58, nz); bk.p(x + 64, 58, nz);
      fr.poly([[x - 3, 82], [x + 67, 82], [x + 60, 91], [x + 4, 91]], P.metal[2]); fr.row(x - 3, x + 66, 81, P.metal[0]);
      fr.row(x - 3, x + 66, 82, P.metal[1]); fr.r(x + 2, 85, 60, 2, nz); fr.row(x + 2, x + 61, 85, mix(nz, 0xffffff, 0.5));
      fr.row(x + 4, x + 59, 90, P.metal[4]); fr.r(x + 28, 83, 9, 7, P.metal[3]); fr.art(x + 28, 84, CROWN, { '#': 0xffd84a });
      sc.props.push(prop(bk, i)); sc.rails.push(prop(fr, i));
      for (const k of [4, 3, 2, 1, 0]) sc.seats.push({ x: x + 8 + k * 12, y: 85, u: i });
      for (const k of [3, 4, 2, 1, 0]) sc.seats.push({ x: x + 8 + k * 12, y: 74, u: i });
    });
    for (const x of [340, 352, 328, 364, 316, 376, 304]) sc.seats.push({ x, y: 84, u: 3 });
    { const x = 212, w = 190, bk = new Px(204, 58, 6 - x, -40), fr = new Px(204, 20, 6 - x, -79);
      for (const [y, k] of [[46, 14], [55, 8], [64, 3]]) {
        bk.r(x + k, y, w - k * 2, 88 - y, P.metal[y === 46 ? 4 : 3]); bk.row(x + k, x + w - k, y + 9, P.metal[1]);
        bk.row(x + k, x + w - k, y + 10, P.metal[2]);
      }
      bk.row(x + 14, x + w - 14, 45, P.neon[1]); bk.row(x + 14, x + w - 14, 46, mix(P.neon[1], P.metal[4], 0.6));
      for (let k = 30; k < w; k += 34) bk.col(x + k, 47, 82, P.metal[2]);
      fr.poly([[x - 4, 82], [x + w, 82], [x + w, 91], [x + 6, 91]], P.metal[2]); fr.row(x - 4, x + w, 81, P.metal[0]);
      fr.row(x - 3, x + w, 82, P.metal[1]); fr.r(x + 4, 85, w, 2, P.neon[0]); fr.row(x + 4, x + w, 85, 0xd0fcff);
      fr.row(x + 6, x + w, 90, P.metal[4]); sc.props.push(prop(bk, 3)); sc.rails.push(prop(fr, 3)); }
    sc.pod = [[138, 64], [70, 64], [2, 64], [214, 180]];
    // 立体映像の掲示板
    sc.boardP = boardFrame(P.board, {
      /* 下の投影機から光が広がって、板を結ぶ */
      behind(p) {
        for (let y = 35; y < 45; y++) {
          const k = (y - 35) / 10, a = 41 - k * 33;
          for (let x = R(192 - a); x < 192 + a; x++)
            p.p(x, y, P.neon[0], 0.34 - (1 - k) * 0.14 + (((x - 192) / a * 6 + 60) % 1 < 0.24 ? 0.16 : 0));
        }
        p.row(185, 198, 44, 0xffffff); p.r(183, 45, 18, 2, P.metal[0]); p.r(182, 47, 20, 2, P.metal[1]); p.r(185, 49, 14, 2, P.metal[2]);
        p.r(189, 51, 6, 2, P.neon[1]); p.p(182, 45, P.neon[0]); p.p(201, 45, P.neon[0]);
      },
      over(p) {
        for (const [x, y, a, b] of [[147, 3, 1, 1], [236, 3, -1, 1], [147, 37, 1, -1], [236, 37, -1, -1]]) {
          for (let i = 0; i < 9; i++) p.p(x + i * a, y, P.neon[0]); for (let i = 0; i < 7; i++) p.p(x, y + i * b, P.neon[0]);
          p.p(x + a, y + b, 0xffffff);
        }
        p.row(162, 221, 3, P.neon[1], 0.6); p.row(162, 221, 37, P.neon[1], 0.6);
      }
    });
  }
  function spaceCrowd(sc, P) {
    const s = sc.seed & 0xffff, L = i => crowdLook(sc, P, P.hz[i], P.it[i]);
    /* 浮き台ごとの照り返し。[光, x, y, 何に乗っとるか] */
    sc.glows = [[170, 40, 0], [102, 40, 1], [34, 40, 2], [270, 62, 3], [344, 62, 3]].map(
      ([x, w, u]) => ({ o: halo(w, 26, mix(teamAt(sc, x), 0x4030a0, 0.22), 0.55), x, u })
    );
    sc.groups = [
      stand(
        [() => 55, () => 64, () => 73],
        {
          cw: 6, per: 4, s: 1, seed: s + 100, look: L(1), x0: 216, x1: 392, u: 3, skip: (c, i, x) => x < [230, 224, 218][i] || c % 13 === 6
        }
      ), stand([() => 85], { cw: 8, per: 3, s: 2, seed: s + 200, look: L(2), x0: 214, x1: 296, u: 3 }),
      stand([() => 85], { cw: 8, per: 1, s: 2, seed: s + 250, look: L(2), x0: 296, x1: 392, u: 3, seat: 84 })
    ];
    [138, 70, 2].forEach(
      (x, i) => sc.groups.push(
        stand([() => 74], { cw: 6, per: 1, s: 1, seed: s + 300 + i, look: L(1), x0: x + 2, x1: x + 63, u: i, seat: 74 }),
        stand([() => 86], { cw: 9, per: 1, s: 2, seed: s + 400 + i, look: L(2), x0: x + 1, x1: x + 64, u: i, seat: 85 })
      )
    );
    sc.flags = bigFlags(
      sc, P, 0.12, 18, [[4, 60, 0.35, 2], [142, 60, 0.18, 0], [226, 46, 0.50, 3], [352, 46, 0.12, 3], [374, 46, 0.55, 3]]
    );
  }
  function holoPad(P, rx, ry, col, f) {
    const nz = col === undefined ? P.neon[0] : mix(col, 0xffffff, 0.15), k = [0, 0.16, 0.34, 0.16][f];
    return pad(rx, ry, 5, {
      under(p, rx, ry, th) {
        for (const [q, a] of [[7, 0.10], [5, 0.13], [3, 0.18]])
          p.ell(0, th + 1, rx + q, ry + q * 0.5, nz, a); p.ell(0, th + 2, rx, ry, P.dark, 0.5);
      },
      side: [mix(nz, 0xffffff, k), mix(nz, P.dark, 0.45), P.metal[2], P.metal[3], P.metal[4]],
      top(u, v, d, x, y) {
        const w = (1 - d) * rx, e = inset(u, v, rx, ry); if (w < 1.6 || e < 1) return mix(nz, 0xffffff, 0.55 + k * 0.6);
        if (w < 3.4 || e < 1.8) return nz; if (w < 5 || e < 2.6) return P.metal[3];
        const q = (d * 4 + 4 - f / 4) % 1, a = Math.atan2(v, u) / TAU * 12;
        let c = fl((1 - d) * 5 + (dith(x, y) - 0.5) * 0.7) > 1 ? P.top[2] : fl((1 - d) * 5 + (dith(x, y) - 0.5) * 0.7) > 0 ? P.top[1]
          : P.top[0];
        if (Math.abs((1 - d) * rx - rx * 0.30) < 0.8) c = mix(c, nz, 0.55);
        else if (d > 0.72 && Math.abs(a - R(a)) < 0.05) c = mix(c, nz, 0.45); else if (q < 0.06 && d < 0.68) c = mix(c, 0xffffff, 0.12);
        return c;
      }
    });
  }

  KIND.space = {
    lit(sc, g) {
      const T = sc.t, v = sc.v, beat = 0.6 + 0.4 * Math.abs(Math.sin(T * 4.7)); g.globalCompositeOperation = 'lighter';
      for (const q of sc.glows) glowAt(g, q.o, q.x, 70 + sc.off(q.u), 0.18 + v * 0.42 * beat);
      g.globalCompositeOperation = 'source-over';
    },
    label: '銀河', dark: 1, amb: { c: 0x7a6aff, a: 0.12 }, led: ['#7ef4ff', '#ffffff'],
    bake(sc, r) { bakeSpace(sc, r, SPACE); }, crowd: sc => spaceCrowd(sc, SPACE), pad: (rx, ry, col, f) => holoPad(SPACE, rx, ry, col, f),
    pf: 4,
    back(sc, g) {
      const T = sc.t;
      for (let i = 0; i < 18; i++) {
        const a = Math.sin(T * (1.1 + hash3(i, 3, 7)) + i * 1.9); if (a < 0.2) continue;
        const x = fl(hash3(i, 1, 7) * W), y = fl(hash3(i, 2, 7) * 60); g.fillStyle = a > 0.75 ? '#ffffff' : 'rgba(200,225,255,.8)';
        g.fillRect(x, y, 1, 1); if (a > 0.86) { g.fillRect(x - 1, y, 3, 1); g.fillRect(x, y - 1, 1, 3); }
      }
      /* 盛り上がると、浮き台の裏からレーザーが扇に開く */
      const L = cl((sc.v - 0.3) / 0.3, 0, 1);
      if (L > 0) {
        g.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
          const x0 = [36, 104, 236, 372][i],
            a = Math.sin(T * (0.7 + sc.v * 0.5) + i * 1.4) * 0.5 + (j - 1.5) * (0.18 + 0.11 * Math.sin(T * 1.3 + i)),
            c = (i + j) & 1 ? 0x5cf4ff : 0xff5ad0;
          const q = Math.tan(a), x1 = x0 + q * 71; beam(g, x0, 62, 1.2, x1, -9, 2.2, rgba(c, 0.38 * L));
          /* まわりのにじみは薄いけん、段々にせんで1回で塗る（段ごとに塗ると重い） */
          g.fillStyle = rgba(c, 0.10 * L); g.beginPath(); g.moveTo(x0 - 1, 63); g.lineTo(x1 - 4, -9); g.lineTo(x1 + 4, -9);
          g.lineTo(x0 + 1, 63); g.fill();
        }
        g.globalCompositeOperation = 'source-over';
      }
      /* 流れ星 */
      const per = 3.8 - sc.v * 2, n = fl(T / per), t = (T - n * per) / 0.7;
      if (t < 1) {
        const x = 60 + hash3(n, 1, 8) * 300, y = hash3(n, 2, 8) * 22 - 4;
        for (let i = 0; i < 16; i++) {
          const q = t * 90 - i * 2.2; if (q < 0) break; g.fillStyle = rgba(i < 3 ? 0xffffff : 0xa8dcff, (1 - i / 16) * (1 - t * 0.6));
          g.fillRect(R(x - q), R(y + q * 0.42), 2, 1);
        }
      }
    },
    under(sc, g) {
      /* こっちへ流れてくる升目 */
      const T = sc.t, v = sc.v;
      for (let i = 0; i < 11; i++) {
        const Z = i * 46 - 180 + 46 - (T * (16 + v * 34)) % 46, y = R(VAN + 119 / (1 + Z / 424)); if (y <= FLOOR + 3 || y >= H) continue;
        g.fillStyle = rgba(0x5cf4ff, 0.10 + (y - FLOOR) / 125 * 0.14); g.fillRect(0, y, W, 1);
      }
      /* 浮き台の下の光 */
      sc.pod.forEach(([x, w], i) => {
        const y = 91 + sc.off(i), k = 0.5 + 0.5 * Math.sin(T * 7 + i * 2), c = i === 1 ? 0xff5ad0 : 0x5cf4ff;
        for (const [d, h, a] of [[8, 5, 0.18], [14, 9, 0.12]]) { g.fillStyle = rgba(c, a + k * 0.06); g.fillRect(x + d, y, w - d * 2, h); }
      });
    }
  };

  /* ============================================================
     8. 本体
     ============================================================ */
  const TICK = '四皇スタジアム　　速いほうが先に動く。　でも、読んだほうが勝つ。　　';

  /* 毎コマの順番：update(dt) → draw(g) → 足場 platform() → 四皇モン → front(g)
     呼ばんでも動くけど、呼ぶと良うなるもの
     ・cover(体の四角)  本物の観戦者が、四皇モンの陰に座らんようになる
     ・signs(g)         等倍の下絵に draw() する舞台で、字だけ画面の細かさになる（下絵を貼った直後に呼ぶ）
     ・teams(色)        客席の応援の色と旗を、陣営にそろえる（焼き直すけん、試合の前に） */
  class StScenery {
    constructor() {
      this.kind = null; this.seed = 0; this.t = 0;
      this.team = [0xff5a4a, 0x4a9cff];  // 客席の応援の色（左から順）。teams() で変えられる
      this.goal = 0; this.v = 0;         // 盛り上がり（目標と、今の値）
      this.want = []; this.folk = []; this.n = 0;
      this.names = true;  // コメントした人・来た人の名札を出すか
      this.flashes = []; this.conf = []; this.wv = -1; this.wx = -999; this.rest = 6;
      this.txt = ['', '']; this.lines = null; this.chg = 9;
      this.tk = null; this.fontT = 0; this.fx = this.sg = false; this.k = 2;
      this.party = 0; this.up = [];                         // 勝利の合図の残り秒と、風船の出どころ
      /* 四皇モンの陰。cov＝教えてもらった体の大きさ、hid＝席決めに使っとる陰、see＝落ちつくのを待っとる陰、next＝奥の足場の左はし */
      this.cov = this.hid = this.see = null; this.seeT = 0; this.next = W; this.order = [];
    }

    /* ---- 会場を決めて焼く ---- */
    set(kind, seed) {
      if (!KIND[kind]) kind = 'stadium';
      seed = (seed === undefined ? 918273 : +seed || 0) | 0;
      if (this.kind === kind && this.seed === seed) return this;
      const K = this.K = KIND[kind]; this.kind = kind; this.seed = seed;
      this.clouds = []; this.props = []; this.groups = []; this.flags = []; this.rails = []; this.bobs = []; this.bu = -1;
      this.tick = null; this.tk = null; this.ribbon = null; this.tagY = 80; this.pads = new Map(); this.seats = standSeats();
      K.bake(this, new RNG(seed ^ 0x51ad)); K.crowd(this); this.see = null; this.next = W; this.plan(this.cov);
      this.skyP = prop(this.sky); this.landP = prop(this.land); this.sky = this.land = null;
      this.dy = this.bobs.map(() => 0);
      this.people(this.want);
      return this;
    }

    /* 客席の応援の色。左から順に、陣営の番号か '#rrggbb' を並べる */
    teams(cols) {
      this.team = cols && cols.length ? cols.map(sideCol) : [0xff5a4a, 0x4a9cff]; if (this.kind) { this.K.crowd(this); this.giveSeats(); }
      return this;
    }

    /* ---- 本物の観戦者 ----
       席は1回決めたら動かさん（誰かが抜けても、残りの人が横すべりせんように） */
    people(list) {
      const seen = new Set(); this.want = (list || []).filter(q => q && !seen.has(String(q.id)) && seen.add(String(q.id))).slice(0, 60);
      if (!this.kind) return this;
      const old = new Map(this.folk.map(f => [String(f.q.id), f])), first = !old.size, used = new Set(), out = [], rest = [];
      const put = (q, seat) => {
        let f = old.get(String(q.id)); used.add(seat);
        /* 途中から来た人は、来た合図に跳ねて名札を出す */
        if (!f) f = { hop: first ? -1 : 0, mk: -1, nt: first ? 0 : 2.6, ph: hash3(idNum(q.id), 3, 3) };
        const key = [this.kind, q.side, !!q.you, q.name].join('|');
        if (f.key !== key) { f.key = key; f.cv = bakePerson(q, this.K.amb); f.tag = null; }
        if (f.seat !== seat) { f.tx = null; if (f.seat === -1) { f.hop = 0; f.mk = -1; } }  // 席を移った人は、1回跳ねて居場所を知らせる
        f.q = q; f.seat = seat; out.push(f);
      };
      const O = this.order, my = O[0];
      for (const q of this.want) {
        const o = old.get(String(q.id)); if (q.you && !used.has(my)) put(q, my);
        else if (o && o.seat >= 0 && o.seat !== my && o.seat < O.length && !used.has(o.seat)) put(q, o.seat); else rest.push(q);
      }
      /* 指定席は、満員で「あなた」がおらん時だけ譲る */
      let i = 1;
      for (const q of rest) {
        while (used.has(O[i])) i++;
        if (i < O.length) put(q, O[i]); else if (!used.has(my)) put(q, my); else break;
      }
      const S = this.seats; this.folk = out.sort((a, b) => S[a.seat].y - S[b.seat].y || S[a.seat].x - S[b.seat].x);
      this.giveSeats();
      return this;
    }

    /* 四皇モンが客席のどこを隠しとるか。rects＝棒立ちの体の [{x,y,w,h}]（論理座標）。立つ子が替わるたびに教えてもらう。
       写真の子は画面の半分をふさぐことがあって、足場の位置だけでは分からん。null で、足場からの見当に戻る */
    cover(rects) {
      const n = v => +v || 0, L = Array.isArray(rects) ? rects.filter(r => r) : [],
        C = L.map(r => [n(r.x), n(r.y), n(r.x) + n(r.w), n(r.y) + n(r.h)]);
      this.cov = C.length ? C : null;
      if (this.kind && !this.folk.length) this.plan(this.cov);  // まだだれも座っとらんなら、待たんでよい
      return this;
    }
    /* 座る順番。よく見える席から先に埋める。order[0] が「あなた」の指定席。戻り値＝顔が見える席か */
    plan(C) {
      this.hid = C; const lv = this.seats.map(q => C ? shade(C, q, this.tagY + 5) : 0), ok = lv.map(v => v < 2),
        O = lv.map((_, i) => i).sort((a, b) => lv[a] - lv[b] || a - b), me = this.folk.find(f => f.q.you),
        held = new Set(this.folk.filter(f => ok[f.seat]).map(f => f.seat)), free = O.find(i => !held.has(i));
      if (C) {  // 見えとる人には、あなたの指定席のためでもどいてもらわん
        const my = me && ok[me.seat] ? me.seat : free !== undefined && (ok[free] || !me) ? free : O[0];
        O.splice(O.indexOf(my), 1); O.unshift(my);
      }
      this.order = O; return ok;
    }
    /* 顔が隠れた人だけ、見える席へ移す。見えとる人は動かさん */
    reseat(C) {
      const ok = this.plan(C); let n = 0; if (!ok.includes(true)) return;
      for (const f of this.folk) { f.tx = null; if (!ok[f.seat]) { f.seat = -1; n++; } }
      if (n) this.people(this.want);
    }

    /* 本物の人が座った席は、名もない人にどいてもらう（重なると、だれが本物か分からんくなる） */
    giveSeats() {
      for (const G of this.groups) if (G.seat) for (const u of G.units)
        u.hide = this.folk.some(f => {
          const s = this.seats[f.seat]; return s.y === G.seat && s.u === u.u && Math.abs(s.x - u.x - u.w / 2 + 0.5) < u.w / 2 + 5;
        });
    }

    /* ---- 盛り上げ ---- */
    jump(id) {
      const f = this.folk.find(o => String(o.q.id) === String(id)); if (!f) return false; f.hop = 0; f.nt = 1.9;
      f.mk = fl(hash3(++this.n, 5, 5) * MARKS.length); return true;
    }
    /* その場所（論理座標）に座っとる人。さわって名前を見たい時に使う。見つかったら名札も出す */
    who(x, y) {
      const f = this.folk.find(o => { const s = this.seats[o.seat]; return Math.abs(x - s.x) < 7 && y > s.y - 16 && y < s.y + 4; });
      if (!f) return null; f.nt = 2.6; return f.q;
    }
    hype(v) { this.goal = cl(+v || 0, 0, 1); }
    wave() { this.wv = 0; this.wx = -60; this.rest = 8 + hash3(++this.n, 7, 7) * 6; }
    /* 客席のだれか1人の居場所。カメラの光や風船が、人のおらん空中から出んように使う */
    someone(k) {
      const G = this.groups[fl(hash3(k, 1, 6) * this.groups.length)], u = G.units[fl(hash3(k, 2, 6) * G.units.length)],
        q = u.folk[fl(hash3(k, 3, 6) * u.folk.length)];
      return { x: q.x + 2, y: q.y - 5 };
    }
    flash(n) {
      if (!this.kind) return;
      n = Math.min(40, n === undefined ? 1 : +n || 0);
      for (let i = 0; i < n; i++) { const k = ++this.n; this.flashes.push({ ...this.someone(k), t: -hash3(k, 4, 6) * 0.8 }); }
    }
    confetti(col) {
      const S = col == null ? 0xffd24a : sideCol(col);
      const P = [], s = ++this.n * 97, dk = c => mix(c, 0x000000, 0.28);
      /* うら・おもて・照り */
      const cs = [S, S, mix(S, 0xffffff, 0.45), 0xffffff, 0xffd84a, dk(S)].map(c => [css(dk(c)), css(c), css(mix(c, 0xffffff, 0.25))]);
      for (let i = 0; i < 260; i++) {
        /* 手前の紙ほど大きい。n は紙テープの長さ */
        const h = k => hash3(s, i, k), gun = i < 120, z = h(8), n = i % 20 === 7 ? 11 : 0, c = cs[fl(h(6) * cs.length)],
          w = z < 0.24 ? 5 : z < 0.62 ? 4 : 3;
        /* 前半は左右の筒から打ち上げ、残りは空から降らす */
        P.push(gun
          ? {
            t: -h(1) * 0.35, x: i & 1 ? W + 2 : -2, y: 124, vx: (i & 1 ? -1 : 1) * (40 + h(2) * 370), vy: -(60 + h(3) * 190),
            vt: 22 + h(4) * 14 + w * 2, k: 1.9, ph: h(5) * 9, c, w, n
          }
          : { t: -h(1) * 2.6, x: h(2) * W, y: -6, vx: (h(3) - 0.5) * 16, vy: 40, vt: 30 + h(4) * 20 + w * 4, k: 3, ph: h(5) * 9, c, w, n });
      }
      this.conf.push({ t: 0, P }); if (this.conf.length > 3) this.conf.shift();
      this.party = 6; this.ps = s; this.pc = S; this.bal = balloonArt(S); this.fg = halo(46, 30, mix(S, 0xffffff, 0.35), 0.7);
      this.up = []; if (this.kind) for (let i = 0; i < 46; i++) this.up.push(this.someone(s * 50 + i));
    }
    board(a, b) {
      const n = [cut(a, 60), cut(b, 60)]; if (n[0] === this.txt[0] && n[1] === this.txt[1]) return; this.txt = n; this.lines = null;
      this.chg = 0;
    }

    /* ---- 1こま進める ---- */
    update(dt) {
      dt = cl(+dt || 0, 0, 0.1); this.t += dt; if (!this.kind) return;
      this.v += (this.goal - this.v) * Math.min(1, dt * (this.goal > this.v ? 4 : 1.2));  // 沸くのは速く、冷めるのはゆっくり
      this.chg += dt; if (this.party > 0) this.party -= dt;
      /* 登場や攻撃で動いとるあいだは席を変えん。0.4秒とまったら決める */
      const C = this.cov || (this.next < W ? [[this.next, 0, W, H]] : null); this.next = W;
      if (C) {
        if (!still(C, this.see)) { this.see = C; this.seeT = 0; }
        else if (this.seeT < 0.4 && (this.seeT += dt) >= 0.4 && !still(C, this.hid)) this.reseat(C);
      }
      if (this.wv >= 0) { if ((this.wv += dt / 3) > 1) this.wv = -1; this.wx = -60 + this.wv * (W + 120); }
      if (this.v > 0.85 && this.wv < 0 && (this.rest -= dt) < 0) this.wave();  // 熱いあいだは、ときどき勝手に波が起きる
      for (const f of this.folk) { if (f.nt > 0) f.nt -= dt; if (f.hop >= 0 && (f.hop += dt) > 1.05) { f.hop = -1; f.mk = -1; } }
      for (const f of this.flags) if (f.a !== undefined && (this.v >= f.v || this.v < f.v - 0.04))
        f.a = cl(f.a + (this.v >= f.v ? 2.4 : -1.6) * dt, 0, 1);
      for (const c of this.clouds) { c.x += c.v * dt; if (c.x > W + B) c.x = -c.cv.width - B; }
      for (const f of this.flashes) f.t += dt; if (this.flashes.length) this.flashes = this.flashes.filter(f => f.t < 0.22);
      for (const c of this.conf) c.t += dt; if (this.conf.length && this.conf[0].t > 7) this.conf.shift();
      for (let i = 0; i < this.bobs.length; i++) { const b = this.bobs[i]; this.dy[i] = R(b[0] * Math.sin(this.t * b[1] + b[2])); }
      if (this.v > 0.93 && fl(this.t * 1.5) !== fl((this.t - dt) * 1.5)) this.flash(1);  // 最高潮のあいだは勝手にカメラが光る
      /* 字のデータがまだ届いとらんうちに焼いた文字は、届いたら焼き直す */
      this.fontT += dt;
      if (this.fontT > 0.5) {
        this.fontT = 0; if (this.lines && this.lines.ok === false && fontOK(this.txt.join(''))) this.lines = null;
        if (this.tk && this.tk.ok === false && fontOK(TICK)) this.tk = null;
      }
    }

    /* 客席のどのコマを出すか */
    frameOf(u) {
      const q = this.wv >= 0 ? Math.abs(u.x + u.w / 2 - this.wx) : 999; if (q < 25) return TOP; if (q < 38) return RISE;
      /* 波の前後は座って待つ。まわりまで跳ねとったら、せっかくの波が見えん */
      const v = q < 112 ? Math.min(this.v, 0.2) : this.v, e = v + (u.ph - 0.5) * 0.36 * (v > 0.02 && v < 0.98 ? 1 : 0);
      if (e < 0.28) return fl(this.t * 1.8 + u.ph * 4) & 3;
      return e < 0.66 ? CALM + fl(this.t * 6.5 + u.bt) % LIVE : CALM + LIVE + fl(this.t * 9 + u.bt) % WILD;
    }
    off(u) { return u < 0 ? 0 : this.dy[u]; }
    /* ウェーブのてっぺんに近いほど高く（なめらかな山にする） */
    crest(x, n) {
      if (this.wv < 0) return 0; const q = Math.abs(x - this.wx) / 34; return q < 1 ? R(n * (0.5 + 0.5 * Math.cos(q * Math.PI))) : 0;
    }

    draw(g) {
      if (!this.kind) this.set('stadium');
      const K = this.K, own = !this.sg, put = o => g.drawImage(o.cv, o.x, o.y + this.off(o.u));
      this.sg = false; if (own) this.fit(g);
      g.save(); g.imageSmoothingEnabled = false;  // 拡大でぼかさん
      put(this.skyP); for (const c of this.clouds) g.drawImage(c.cv, R(c.x), c.y);
      if (K.back) K.back(this, g);
      if (this.party > 0 && K.dark) this.drawFireworks(g);
      put(this.landP); if (K.under) K.under(this, g);
      for (const o of this.props) put(o);
      for (const G of this.groups) for (const u of G.units) if (!u.hide)
        g.drawImage(
          G.cv, u.sx, this.frameOf(u) * G.h, u.sw, G.h, u.x - PADL, u.y + this.off(u.u) - this.crest(u.x + u.w / 2, 3), u.sw, G.h
        );
      if (this.wv >= 0 && K.shine) {  // 波のてっぺんを追いかける場内の灯り。野外の会場には照明が無いけん出さん
        g.globalCompositeOperation = 'lighter';
        for (const w of [62, 40, 20]) beam(g, this.wx + 5, 34, w, this.wx - 5, WALL - 1, w, rgba(K.shine[0], K.shine[1]));
        g.globalCompositeOperation = 'source-over';
      }
      if (K.lit) K.lit(this, g);
      if (this.ribbon) {
        const q = this.ribbon; g.drawImage(q.cv, 0, (fl(this.t * (3 + this.v * 7)) & 7) * q.h, q.cv.width, q.h, -B, q.y, q.cv.width, q.h);
      }
      this.drawFlags(g); this.drawFolk(g);
      if (this.party > 0 && !K.dark) this.drawBalloons(g);  // 壁より奥。客席から上がったように見せる
      for (const o of this.rails) put(o);
      if (own && this.tick) this.drawTick(g);
      if (K.mid) K.mid(this, g);
      if (own && this.names) this.drawNames(g);
      this.drawBoard(g, own); this.drawFlash(g); this.drawMarks(g);
      g.restore();
      if (!this.fx) this.front(g);
      this.fx = false;
    }

    /* 字だけ（電光掲示・名札・掲示板）を描く。draw() を小さな下絵に描いて引きのばす舞台は、下絵を貼ったあと・四皇モンの前に
       これを呼ぶと、字だけ画面の細かさでくっきり出る。呼ばんかったら draw() が下絵の大きさなりの字を描く */
    signs(g) {
      this.sg = true; if (!this.kind) return;
      this.fit(g); g.save(); g.imageSmoothingEnabled = false;
      if (this.tick) this.drawTick(g); if (this.names) this.drawNames(g); this.drawText(g); g.restore();
    }
    /* 画面の細かさが変わったら、字だけ焼き直す */
    fit(g) { const k = dots(g, this.k); if (k !== this.k) { this.k = k; this.lines = this.tk = null; } }

    /* 四皇モンより手前に降るもの（雪・火の粉・紙ふぶき）。
       四皇モンを描いたあとに front(g) を呼ぶと、そっちで描く。呼ばんかったら draw() が全部描く */
    front(g) {
      this.fx = true;
      g.save(); if (this.K && this.K.front) this.K.front(this, g);
      for (const c of this.conf) for (const p of c.P) {
        const t = c.t + p.t; if (t < 0) continue;
        const e = (1 - Math.exp(-p.k * t)) / p.k, y = p.y + (p.vy - p.vt) * e + p.vt * t; if (y > H - 2) continue;
        /* ひらひら返る：薄い→広い→薄い */
        const x = p.x + p.vx * e + Math.sin(t * 3 + p.ph) * 5, s = Math.sin(t * 9 + p.ph), q = s < -0.55 ? 0 : s < 0 ? 1 : s < 0.6 ? 2 : 3;
        g.globalAlpha = c.t > 5.4 ? cl(1 - (c.t - 5.4) / 1.2, 0, 1) : 1;
        if (p.n) {
          for (let i = 0; i < p.n; i++) {
            const a = i * 0.8 - t * 7 + p.ph, yy = R(y) - i * 2; if (yy > H - 2) continue; g.fillStyle = p.c[Math.cos(a) > 0 ? 1 : 0];
            g.fillRect(R(x + Math.sin(a) * 2.6), yy, 2, 2);
          }
          continue;
        }
        g.fillStyle = p.c[q === 0 ? 0 : q === 3 ? 2 : 1];
        g.fillRect(R(x) + (q & 1), R(y), q & 1 ? p.w - 2 : p.w, q === 0 || q === 2 ? (p.w > 3 ? 2 : 1) : p.w - 1);
      }
      g.restore();
    }

    /* 勝利の合図：暗い空の会場は花火、明るい空の会場は風船 */
    drawFireworks(g) {
      const T = 6 - this.party, cols = [this.pc, 0xffd84a, 0x7af0ff, 0xff8ae0, this.pc, 0xb8ff8a], S = this.ps;
      for (let i = 0; i < 26; i++) {
        /* 掲示板のうしろで開いても見えんけん、左右へ振り分ける */
        const h = k => hash3(S, i, k), t = T - i * 0.19 - h(1) * 0.25; if (t < 0 || t > 1.95) continue;
        const x = i & 1 ? 246 + h(2) * 122 : 14 + h(2) * 126, y = 4 + h(3) * 22;
        if (t < 0.38) {  // 昇る玉と、その尾
          const k = 1 - t / 0.38, yy = y + 46 * k * k; g.fillStyle = '#fff6d0'; g.fillRect(R(x), R(yy), 1, 2);
          g.fillStyle = 'rgba(255,200,120,.5)'; g.fillRect(R(x + Math.sin(t * 40) * 0.7), R(yy + 2), 1, 5); continue;
        }
        const u = t - 0.38, big = i % 4 === 0, r = big ? 30 : 17 + h(4) * 9, c = cols[fl(h(6) * 6)], a = cl(1.5 - u, 0, 1),
          at = v => r * (1 - Math.exp(-v * 4.6)), n = big ? 24 : 16 + 2 * fl(h(5) * 3);
        /* 開いた瞬間は、まわりの空ごと明るくなる */
        g.globalCompositeOperation = 'lighter'; if (u < 0.55) glowAt(g, this.fg, R(x), R(y), (0.55 - u) * 1.7);
        g.globalCompositeOperation = 'source-over';
        if (u < 0.08) spot(g, R(x), R(y), 7, 6, '#ffffff');
        /* 尾は「少し前に居た所」まで続く線。点を離して置くと、花やのうて車輪に見える */
        const ring = (n, q, col, ph) => {
          const d = at(u) * q, L = Math.min(9, Math.ceil((d - at(Math.max(0, u - 0.17)) * q) / 1.3)), fall = u * u * 9;
          for (let k = L; k >= 0; k--) {
            const z = k < 2 && u < 0.6 ? 2 : 1, e = d - k * 1.3; g.globalAlpha = a * (k ? 0.75 * (1 - k / (L + 1)) : 1);
            g.fillStyle = css(k ? col : mix(col, 0xffffff, u < 0.4 ? 0.8 : 0.45));
            for (let j = 0; j < n; j++) {
              /* 消えぎわはちらつかせる */
              if (u > 0.7 && hash3(j, fl(T * 15) + k, i) < (u - 0.7) * 1.1) continue;
              const w = (j + ph) / n * TAU; g.fillRect(R(x + Math.cos(w) * e), R(y + Math.sin(w) * e * 0.94 + fall), z, z);
            }
          }
        };
        ring(n, 1, c, h(7)); ring(n >> 1, 0.58, big ? 0xffffff : mix(c, 0xffffff, 0.5), h(8)); if (big) ring(12, 0.32, 0xffd84a, h(9));
        g.globalAlpha = 1;
      }
    }
    drawBalloons(g) {
      const T = 6 - this.party;
      this.up.forEach((q, i) => {
        const h = k => hash3(this.ps, i, k + 20), t = T - h(1) * 1.7; if (t < 0) return;
        const y = R(q.y - 6 - t * (15 + h(2) * 15) - t * t * 1.6); if (y < -14) return;
        g.drawImage(this.bal, (i & 3) * 8, 0, 8, 14, R(q.x + Math.sin(t * 2.1) * 3) - 4, y, 8, 14);
      });
    }

    drawFlags(g) {
      const e = 0.5 + this.v * 0.9;
      for (const f of this.flags) {
        const up = f.a === undefined ? 1 : f.a; if (up <= 0) continue;
        const F = f.fr, u = up * (2 - up), h = R(f.h * u), ph = R((F.h + 3) * Math.min(1, u * 1.2)),
          y = f.y + this.off(f.u === undefined ? -1 : f.u) - (f.v < 0 ? 0 : R(Math.abs(Math.sin(this.t * 4 + f.x)) * 3 * this.v * u));
        g.fillStyle = '#b9a98c'; g.fillRect(f.x, y - h, 1, h);
        /* 上がりきるまでは、下が人混みに隠れとる */
        const n = Math.min(F.h, h + 3, ph);
        if (n > 0) g.drawImage(F.cv, (fl(this.t * 9 * e + f.x) % F.n) * F.w, 0, F.w, n, f.x, y - h - 3, F.w, n);
      }
    }

    drawFolk(g) {
      const T = this.t, wx = this.wv >= 0 ? this.wx : -999;
      for (const f of this.folk) {
        const s = this.seats[f.seat]; let y = 0, fr = PIDLE;
        if (f.hop >= 0) {
          const a = Math.abs(Math.sin(f.hop * 2.9 * Math.PI)); y = -R(a * 8 * (1 - f.hop * 0.45)); fr = a > 0.35 ? PJUMP : PCHEER;
        }
        else if (Math.abs(s.x - wx) < 28) { y = -1 - this.crest(s.x, 6); fr = PJUMP; }
        else {
          const e = this.v + (f.ph - 0.5) * 0.3, b = Math.abs(Math.sin(T * (3.6 + f.ph * 1.4) + f.ph * 9));
          if (e > 0.62) {
            y = -R(b * 3); fr = b > 0.5 ? PCHEER : PWAVE;
          } else if (e > 0.32) {
            y = -R(b * 1.4); fr = (T * 0.8 + f.ph * 5) % 2 < 1 ? PWAVE : PIDLE;
          } else if ((T + f.ph * 4) % 3.7 < 0.16) fr = PBLINK;
        }
        f.y = s.y + y + this.off(s.u); g.drawImage(f.cv, fr * PW, 0, PW, PH, s.x - 5 - PX, f.y - 14 - PY, PW, PH);
      }
    }
    drawMarks(g) {
      for (const f of this.folk) {
        const s = this.seats[f.seat];
        if (f.q.you && f.mk < 0) g.drawImage(youMark(), s.x - 4, f.y - 21 - (this.t * 1.6 % 1 < 0.5 ? 0 : 1));
        /* 上はHPの枠に隠れるけん、そこより上へは出さん（左の枠は下まで長い） */
        if (f.mk >= 0) g.drawImage(marks(), f.mk * 13, 0, 13, 11, s.x - 6, Math.max(s.x < 160 ? 61 : 42, f.y - 24), 13, 11);
      }
    }

    /* 名札の置き場所。となりと重なるなら横へずらす。ずらす場所も無かったら、古いほうに閉じてもらう */
    tagSpot(f, w) {
      /* 四皇モンの陰に入らん所まで寄せる（席そのものが陰の人は、席の近くに出す） */
      const sx = this.seats[f.seat].x, y = this.tagY + 5, C = this.hid && !inBox(this.hid, sx, y) ? this.hid : [];
      let lo = 1, hi = W - 1;
      for (const r of C) if (y >= r[1] && y < r[3]) {
        if (r[2] <= sx) lo = Math.max(lo, Math.ceil(r[2])); else hi = Math.min(hi, fl(r[0]));
      }
      if (hi - lo < w) { lo = cl(lo, 1, Math.max(1, W - 1 - w)); hi = lo + w; }  // せまくて入らんでも、画面の外へは出さん
      const x0 = cl(sx + 1 - (w >> 1), lo, hi - w), O = this.folk.filter(o => o !== f && o.nt > 0 && o.tx != null);
      const hit = x => O.filter(o => x < o.tx + o.tag.lw + 1 && x + w + 1 > o.tx);
      const at = [x0]; for (const o of O) at.push(o.tx - w - 1, o.tx + o.tag.lw + 1);
      const ok = at.filter(
        x => x >= lo && x + w <= hi && Math.abs(x - x0) <= 24 && !hit(x).length
      ).sort((p, q) => Math.abs(p - x0) - Math.abs(q - x0));
      if (ok.length) return ok[0];
      for (const o of hit(x0)) { o.nt = 0; o.tx = null; }
      return x0;
    }
    drawNames(g) {
      /* 先に全員ぶんの場所を決める。描きながら決めたら、場所をゆずる名札まで1こま描いてしまう */
      for (const f of this.folk) {
        if (!(f.nt > 0)) { f.tx = null; continue; }
        /* 字があとから届いたら焼き直す */
        if (!f.tag || f.tag.k !== this.k || (!f.tag.ok && fontOK(f.q.name))) {
          f.tag = nameTag(f.q, this.k); f.tag.ok = fontOK(f.q.name); f.tx = null;
        }
        if (f.tx == null) f.tx = this.tagSpot(f, f.tag.lw);
      }
      for (const f of this.folk) {
        if (!(f.nt > 0)) continue;
        /* 消える時は縦に閉じる */
        const w = f.tag.lw, H = f.tag.lh, k = Math.min(1, f.nt * 9), h = Math.max(1, R(H * k)), y = this.tagY + ((H - h) >> 1),
          x = cl(this.seats[f.seat].x + 1, f.tx + 3, f.tx + w - 4);
        g.drawImage(f.tag, f.tx, y, w, h);
        /* だれの名札か指すツノ */
        if (k === 1) {
          g.fillStyle = '#0c1020'; g.fillRect(x - 2, y - 1, 5, 1); g.fillRect(x - 1, y - 2, 3, 1); g.fillStyle = f.tag.col;
          g.fillRect(x - 1, y - 1, 3, 1); g.fillRect(x, y - 2, 1, 1);
        }
      }
    }

    drawTick(g) {
      const k = this.k, c = this.tick.c;
      if (!this.tk) this.tk = k < 2 ? { cv: tickArt(c), ok: true } : { cv: textCv(TICK, 8, css(c), k), ok: fontOK(TICK) };
      const cv = this.tk.cv, w = cv.width / k;
      for (let x = -(this.t * 14 % w); x < W + B; x += w) g.drawImage(cv, R(x * k) / k, this.tick.y, w, 8);
    }

    drawBoard(g, own) {
      const o = this.off(this.bu); g.drawImage(this.boardP.cv, this.boardP.x, this.boardP.y + o); if (own) this.drawText(g);
      const s = this.t % 7;
      if (s < 0.7) {
        g.fillStyle = 'rgba(255,255,255,.10)'; const x = R(152 + s / 0.7 * 92) - 12;
        for (let i = 0; i < 25; i++) {
          const a = Math.max(152, x + 6 - (i >> 1)), b = Math.min(232, a + 6); if (b > a) g.fillRect(a, 8 + o + i, b - a, 1);
        }
      }
    }
    drawText(g) {
      const o = this.off(this.bu), k = this.k;
      if (!this.lines) {
        let [a, b] = this.txt; if (!a && !b) { a = '四皇'; b = 'スタジアム'; }
        const c = this.K.led || ['#8fd6ff', '#ffe28a'], fit = s => meas(s) * 2 <= 81, big = s => k < 2 || fit(s),
          one = (s, col) => ({ cv: textCv(s, big(s) ? 16 : 8, col, k), y: big(s) ? 12 : 16 });
        if (!a || !b) this.lines = [one(b || a, c[1])];
        else if (k < 2 && !typed(a)) {  // 等倍では小さい字が読めん。大きい字で1行ずつ、代わりばんこに出す
          this.lines = [one(a, c[0]), one(b, c[1])];
          this.lines.turn = [a, b].map(s => fit(s) ? 2.6 : (meas(s) * 2 + 26) / 22);
        } else {
          const B = big(b);
          this.lines = [{ cv: textCv(a, 8, c[0], k), y: B ? 8 : 10 }, { cv: textCv(b, B ? 16 : 8, c[1], k), y: B ? 16 : 22 }];
        }
        this.lines.ok = fontOK(a + b);
      }
      let L = this.lines, at = this.chg; const N = L.turn;
      if (N) { at %= N[0] + N[1]; const u = at < N[0] ? 0 : 1; at -= u * N[0]; L = [L[u]]; }
      const open = cl(at / 0.22, 0, 1);  // 書き換わる時は、まん中から上下に開く
      for (const l of L) {
        const w = l.cv.width / k, h = l.cv.height / k, hh = Math.max(1, R(h * open)), y = l.y + o + fl((h - hh) / 2);
        if (w <= 81) g.drawImage(l.cv, 0, (h - hh) / 2 * k, l.cv.width, hh * k, 152 + fl((80 - w) / 2), y, w, hh);
        else {  // 長い文字は流す
          const span = w + 26, x = (at * 22 - 12 + span * 9) % span, x0 = Math.max(0, at < 0.6 ? 0 : x);
          for (const q of [-x0, span - x0]) {
            const s0 = Math.max(0, -q), s1 = Math.min(w, 80 - q);
            if (s1 > s0)
              g.drawImage(l.cv, R(s0 * k), 0, R((s1 - s0) * k), l.cv.height, 152 + R((q + s0) * k) / k, l.y + o, R((s1 - s0) * k) / k, h);
          }
        }
      }
    }

    drawFlash(g) {
      for (const f of this.flashes) {
        if (f.t < 0) continue; const k = f.t < 0.05 ? 1 : f.t < 0.12 ? 4 : 2;
        g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(f.x - k, f.y - k, k * 2 + 1, k * 2 + 1);
        g.fillStyle = '#fff'; g.fillRect(f.x - k - 1, f.y, k * 2 + 3, 1); g.fillRect(f.x, f.y - k - 1, 1, k * 2 + 3);
        if (k > 1) g.fillRect(f.x - 1, f.y - 1, 3, 3);
      }
    }

    /* ---- 足場 ----
       col（省略可）に陣営の番号か '#rrggbb' を渡すと、ふちがその色になる */
    platform(g, cx, cy, rx, ry, col) {
      if (!this.kind) this.set('stadium');
      if (cy < 150) this.next = Math.min(this.next, cx - rx * 0.9);  // 奥の足場＝そこから右の席は見えんとみなす
      const K = this.K, f = K.pf > 1 ? fl(this.t * 4) % K.pf : 0, k = [R(rx), R(ry), col == null ? '' : col, f].join();
      let o = this.pads.get(k);
      if (!o) {
        if (this.pads.size > 48) this.pads.delete(this.pads.keys().next().value);
        o = prop(K.pad(Math.max(6, R(rx)), Math.max(3, R(ry)), sideCol(col), f)); this.pads.set(k, o);
      }
      g.save(); g.imageSmoothingEnabled = false; g.drawImage(o.cv, R(cx) + o.x, R(cy) + o.y); g.restore();
    }
  }
  StScenery.KINDS = Object.keys(KIND).map(id => ({ id, label: KIND[id].label }));
  return StScenery;
})();

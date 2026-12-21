/* ============================================================
   四皇スタジアム：レンタル四皇モンのドット絵（設計 §5.8）

   画像ファイルは1枚も持たん（掟4）。1体ごとに「形の表」ART を書くだけで、
   塗り・影・重なりの線・輪郭は下の raster() 1つが全員ぶんやる。
   体ごとの描画コードは書かん —— 足したいときは表に1体ぶん足せばよい。

   ・下絵は 72×72 ドット。2倍に広げて 144×144 の canvas にする（足もとは一番下の行）
   ・正面の絵は左向き、背面は右奥を向いた後ろ姿。手前に立つ側は背面しか見えん
   ・形を「ふくらませて」から左上の光を当てとる。丸を並べただけの絵にならんのはこのおかげ

   images(id) → {normal, attack, hurt, back}   image(id, pose) → 1枚だけ   icon(id) → 一覧の顔（40×40）
   placeholder(seed, 色) → 写真が1枚も無い子の仮の姿（images と同じ形）   warm(ms) → 先に少しずつ描いておく
   ============================================================ */
const StSprites = (() => {

  const N = 72, UP = 2, SIZE = N * UP, ICON = 40;
  const POSES = ['normal', 'attack', 'hurt', 'back'];
  const cl = (v, a, b) => v < a ? a : v > b ? b : v;
  const RAD = Math.PI / 180;

  /* ============================================================
     色：1色から「線・深い影・影・地・明るい・照り」の6段を作る。
     明るさを見た目どおりに動かせる OKLCH で計算し、影は青紫へ・光は黄へ色相を寄せる
     （黒や白を混ぜるだけやと、ドット絵がにごって見えるけん）
     ============================================================ */
  const toLin = c => (c /= 255, c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const toGam = c => Math.round(255 * cl(c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055, 0, 1));
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const pack = h => parseInt(h.slice(1), 16);
  function lch(hex) {
    const [r, g, b] = rgb(hex).map(toLin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    return { L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, C: Math.hypot(A, B), h: (Math.atan2(B, A) / RAD + 360) % 360 };
  }
  function unLch(L, C, h) {
    for (;;) {
      const a = C * Math.cos(h * RAD), b = C * Math.sin(h * RAD);
      const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
      const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
      const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
      const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
      if (C < 0.004 || c.every(v => v > -0.002 && v < 1.002)) return c.map(toGam);
      C *= 0.94;                                   /* 色域の外なら彩度だけ落とす（色相は守る） */
    }
  }
  const hueTo = (h, t, k) => h + (((t - h + 540) % 360) - 180) * k;
  function ramp(v) {
    if (Array.isArray(v)) return v.map(rgb);
    const q = lch(v), L = q.L, C = q.C, h = C < 0.025 ? 285 : q.h;
    return [
      unLch(0.17 + 0.13 * L, Math.min(C * 0.55 + 0.022, 0.10), hueTo(h, 285, 0.34)),
      unLch(L * 0.58 + 0.01, C * 0.92 + 0.018, hueTo(h, 285, 0.24)),
      unLch(L * 0.785 + 0.01, C * 0.98 + 0.014, hueTo(h, 285, 0.13)),
      rgb(v),
      unLch(L + (1 - L) * 0.45, C * 0.84, hueTo(h, 95, 0.12)),
      unLch(L + (1 - L) * 0.84, C * 0.42, hueTo(h, 95, 0.22))
    ];
  }

  const ramps = new Map();                           /* 同じ色が4枚の絵で何度も出る。計算は1回でよい */
  const rampOf = v => { const k = String(v); if (!ramps.has(k)) ramps.set(k, ramp(v)); return ramps.get(k); };

  /* ---------- 2×3 行列 [a,b,c,d,e,f] ---------- */
  const mul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
    A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
  const at = (A, x, y) => [A[0] * x + A[2] * y + A[4], A[1] * x + A[3] * y + A[5]];
  function around(ox, oy, r, dx, dy, sx, sy) {
    const c = Math.cos((r || 0) * RAD), s = Math.sin((r || 0) * RAD);
    sx = sx == null ? 1 : sx; sy = sy == null ? sx : sy;
    const a = c * sx, b = s * sx, d = -s * sy, e = c * sy;
    return [a, b, d, e, ox + (dx || 0) - a * ox - d * oy, oy + (dy || 0) - b * ox - e * oy];
  }

  /* 点の列 → なめらかな線。点の3つめが1なら、そこは角のまま残す */
  function smooth(pts, closed) {
    const n = pts.length, out = [], seg = closed ? n : n - 1;
    for (let i = 0; i < seg; i++) {
      const p1 = pts[i], p2 = pts[(i + 1) % n];
      const p0 = closed ? pts[(i + n - 1) % n] : pts[i - 1], p3 = closed ? pts[(i + 2) % n] : pts[i + 2];
      const d = [p2[0] - p1[0], p2[1] - p1[1]], L = Math.hypot(d[0], d[1]) || 1e-6;
      const lim = (x, y) => { const q = Math.hypot(x, y), k = q > L * 1.25 ? L * 1.25 / q : 1; return [x * k, y * k]; };
      let m1 = p1[2] || !p0 ? null : lim((p2[0] - p0[0]) / 2, (p2[1] - p0[1]) / 2);
      let m2 = p2[2] || !p3 ? null : lim((p3[0] - p1[0]) / 2, (p3[1] - p1[1]) / 2);
      if (!m1 && !m2) { m1 = d; m2 = d; }
      else if (!m1) m1 = [1.5 * d[0] - 0.5 * m2[0], 1.5 * d[1] - 0.5 * m2[1]];
      else if (!m2) m2 = [1.5 * d[0] - 0.5 * m1[0], 1.5 * d[1] - 0.5 * m1[1]];
      const k = Math.max(2, Math.ceil(L / 0.8));
      for (let j = 0; j < k; j++) {
        const t = j / k, t2 = t * t, t3 = t2 * t, h1 = 2 * t3 - 3 * t2 + 1, h2 = t3 - 2 * t2 + t, h3 = 3 * t2 - 2 * t3, h4 = t3 - t2;
        out.push([h1 * p1[0] + h2 * m1[0] + h3 * p2[0] + h4 * m2[0], h1 * p1[1] + h2 * m1[1] + h3 * p2[1] + h4 * m2[1],
          (p1[3] || 0) * (1 - t) + (p2[3] || 0) * t]);
      }
    }
    if (!closed) { const p = pts[n - 1]; out.push([p[0], p[1], p[3] || 0]); }
    return out;
  }

  /* ============================================================
     形 → 72×72 のマス目
       e: 楕円 [x,y,横,縦,傾き]    t: 管 [[x,y,太さ],…]（手足・しっぽ）
       p: なめらかな閉じた線 [[x,y,角なら1],…]    q: まっすぐな多角形 [[x,y],…]
     ============================================================ */
  const MASK = new Uint8Array(N * N);                /* 使い回す。塗った範囲だけ X0〜Y1 に覚えて、そこだけ消す（スマホで効く） */
  let X0, Y0, X1, Y1;
  const boxClear = () => { X0 = N; Y0 = N; X1 = -1; Y1 = -1; };
  const boxWipe = () => { for (let y = Y0; y <= Y1; y++) MASK.fill(0, y * N + X0, y * N + X1 + 1); };
  function span(y, a, b, v) {                        /* 横1列を塗る。形は全部ここを通る */
    a = Math.max(0, Math.ceil(a)); b = Math.min(N - 1, Math.floor(b));
    if (a > b) return;
    if (a < X0) X0 = a; if (b > X1) X1 = b; if (y < Y0) Y0 = y; if (y > Y1) Y1 = y;
    MASK.fill(v, y * N + a, y * N + b + 1);
  }
  const PMAX = 64, CN = new Uint8Array(N), CX = new Float64Array(N * PMAX), CW = new Int8Array(N * PMAX);      /* 横1列ごとの交点：数・x・上り下り */
  function addPoly(pts, v) {
    const n = pts.length;
    for (let i = 0; i < n; i++) {                    /* 辺がまたぐ列にだけ交点を置く。x の小さい順になるよう差しこむ */
      const a = pts[i], b = pts[i + 1 < n ? i + 1 : 0], up = b[1] > a[1];
      for (let y = Math.max(0, Math.ceil(up ? a[1] : b[1])), e = Math.min(N, Math.ceil(up ? b[1] : a[1])); y < e; y++) {
        if (CN[y] >= PMAX) continue;
        const x = a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), o = y * PMAX;
        let q = o + CN[y]++;
        while (q > o && CX[q - 1] > x) { CX[q] = CX[q - 1]; CW[q] = CW[q - 1]; q--; }
        CX[q] = x; CW[q] = up ? 1 : -1;
      }
    }
    for (let y = 0; y < N; y++) {
      for (let q = y * PMAX, e = q + CN[y] - 1, w = 0; q < e; q++) { w += CW[q]; if (w) span(y, CX[q], CX[q + 1], v); }
      CN[y] = 0;
    }
  }
  function addEll(M, e, v) {
    const r = (e[4] || 0) * RAD, c = Math.cos(r), s = Math.sin(r);
    const A = mul(M, [c * e[2], s * e[2], -s * e[3], c * e[3], e[0], e[1]]);
    const det = A[0] * A[3] - A[1] * A[2], hy = Math.hypot(A[1], A[3]);
    if (Math.abs(det) < 1e-6) return;
    for (let y = Math.max(0, Math.ceil(A[5] - hy)); y <= Math.min(N - 1, Math.floor(A[5] + hy)); y++) {
      /* 逆行列で |(u,w)|≦1 を x の2次式に直して、両端をいっぺんに出す */
      const dy = y - A[5], a = (A[3] * A[3] + A[1] * A[1]) / (det * det), b = -(A[3] * A[2] + A[1] * A[0]) * dy / (det * det), k = (A[2] * A[2] + A[0] * A[0]) * dy * dy / (det * det) - 1;
      const D = b * b - a * k;
      if (D >= 0) { const q = Math.sqrt(D); span(y, A[4] + (-b - q) / a, A[4] + (-b + q) / a, v); }
    }
  }
  function addTube(M, t, v) {
    const k = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2]));
    let lx = 1e9, ly = 0;
    const pts = smooth(t.map(p => { const a = at(M, p[0], p[1]); return [a[0], a[1], 0, p[2] * k]; }), false);
    pts.forEach((q, i) => {
      const r = q[2];
      if (i && i < pts.length - 1 && Math.hypot(q[0] - lx, q[1] - ly) < r * 0.3) return;      /* 太い管ほど間引いてよい */
      lx = q[0]; ly = q[1];
      for (let y = Math.max(0, Math.ceil(q[1] - r)); y <= Math.min(N - 1, Math.floor(q[1] + r)); y++) {
        const w = Math.sqrt(Math.max(0, r * r - (y - q[1]) * (y - q[1])));
        span(y, q[0] - w, q[0] + w, v);
      }
    });
  }
  function addShapes(M, s, v) {
    const mv = q => { const a = at(M, q[0], q[1]); return [a[0], a[1], q[2]]; };
    for (const e of s.e || []) addEll(M, e, v);
    for (const t of s.t || []) addTube(M, t, v);
    for (const p of s.p || []) addPoly(smooth(p.map(mv), true), v);
    for (const q of s.q || []) addPoly(q.map(mv), v);
  }

  /* 平たい形を「ふくらませる」。ポアソン方程式の解を使うと、円ならちょうど半球、
     いびつな形でもなめらかな丸みになる。手足と胴を1つの部品にすれば、つなぎ目も出らん。
     0 から解くと大きい形で60回ほどならさんといけん。横の帯・縦の帯それぞれの答えを合わせた下書き
     （円と帯ならこれだけで正解）から始めれば、12回で見た目が変わらんところまで落ちつく */
  const HGT = new Float32Array((N + 2) * (N + 2)), ROW = new Float32Array((N + 2) * (N + 2)), IDX = new Int32Array(N * N);      /* 作業場は使い回す。部品ごとに new すると、片づけ（GC）でスマホが引っかかる */
  /* 高さは HGT へ、中の点の番号は IDX へ。戻り値は点の数 */
  function inflate() {
    const W = X1 - X0 + 3, H = Y1 - Y0 + 3, h = HGT, idx = IDX;
    h.fill(0, 0, W * H);
    let n = 0;
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
      if (!MASK[y * N + x]) continue;
      let e = x; while (e < X1 && MASK[y * N + e + 1]) e++;
      for (let i = (y - Y0 + 1) * W + x - X0 + 1, a = 1, b = e - x + 1; b > 0; a++, b--) { ROW[i] = 2 * a * b; idx[n++] = i++; }
      x = e;
    }
    for (let x = X0; x <= X1; x++) for (let y = Y0; y <= Y1; y++) {
      if (!MASK[y * N + x]) continue;
      let e = y; while (e < Y1 && MASK[(e + 1) * N + x]) e++;
      for (let i = (y - Y0 + 1) * W + x - X0 + 1, a = 1, b = e - y + 1; b > 0; a++, b--, i += W) { const r = ROW[i], c = 2 * a * b; h[i] = r * c / (r + c); }
      y = e;
    }
    for (let k = 0; k < 12; k++) for (let q = 0; q < n; q++) {
      const i = idx[q], c = h[i];
      h[i] = c + 1.6 * ((h[i - 1] + h[i + 1] + h[i - W] + h[i + W]) * 0.25 + 1 - c);
    }
    return n;
  }

  /* 水晶1本を面に分ける（cr:[根もとx,y,長さ,半分の幅,傾き]）。面の明るさは向きで決め打ち */
  function crystal(s) {
    const [x, y, L, w, a] = s.cr, c = Math.cos((a || 0) * RAD), n = Math.sin((a || 0) * RAD);
    const P = (u, v) => [x + c * u * w + n * v * L, y + n * u * w - c * v * L];
    const F = (fl, ...q) => Object.assign({}, s, { cr: null, fl, q: [q] });
    return [
      F(4, P(-1, 0), P(-0.25, -0.05), P(-0.25, 0.70), P(-1, 0.76)),
      F(3, P(-0.25, -0.05), P(0.45, -0.05), P(0.45, 0.70), P(-0.25, 0.70)),
      F(2, P(0.45, -0.05), P(1, 0), P(1, 0.76), P(0.45, 0.70)),
      F(5, P(-1, 0.76), P(-0.25, 0.70), P(0.1, 1)),
      F(4, P(-0.25, 0.70), P(0.45, 0.70), P(0.1, 1)),
      F(3, P(0.45, 0.70), P(1, 0.76), P(0.1, 1))
    ];
  }

  const LX = -0.47, LY = -0.62, LZ = 0.63;          /* 光は左上の手前から */
  const INK = '#1c1830';                            /* 目や口に使う、いちばん濃い色（真っ黒は使わん） */

  const dot32 = (r, g, b) => (255 << 24 | b << 16 | g << 8 | r) >>> 0;               /* 画素1つぶんを1つの数に（並びは R,G,B,A の順） */
  const NN = N * N, P = new Int16Array(NN), T = new Int8Array(NN), Mt = new Uint8Array(NN), X = new Int32Array(NN), SEEN = new Uint8Array(NN);
  /* ふくらんだ形に光を当てて、1ドットごとに明るさの段（1〜5）を決める。
     gw=灯り kz=平たさ d=明るさの上げ下げ e4,e5=明るい段・照りの境目 top=一番明るい段 */
  function shade(si, mi, gw, kz, d, e4, e5, top) {
    const n = inflate(), h = HGT, W = X1 - X0 + 3;
    let hm = 0;
    if (gw) for (let q = 0; q < n; q++) if (h[IDX[q]] > hm) hm = h[IDX[q]];
    for (let q = 0; q < n; q++) {
      const j = IDX[q], y = (j / W | 0) + Y0 - 1, i = y * N + j % W + X0 - 1;
      P[i] = si; Mt[i] = mi; X[i] = -1;
      if (gw) { const v = Math.sqrt(h[j] / hm) / gw; T[i] = v < 0.36 ? 2 : v < 0.62 ? 3 : v < 0.86 ? 4 : 5; continue; }   /* 炎・灯り：芯ほど明るい */
      const nx = (h[j - 1] - h[j + 1]) / 4, ny = (h[j - W] - h[j + W]) / 4, nz = Math.sqrt(Math.max(0, h[j])) * kz;
      const v = (nx * LX + ny * LY + nz * LZ) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1) + d + Math.min(0.02, (30 - y) / N * 0.18);
      T[i] = v < 0.0 ? 1 : v < 0.44 ? 2 : v < e4 ? 3 : v < e5 ? 4 : top;
    }
  }

  /* ============================================================
     1枚を塗る。pose ごとに
       def.pose[pose].all  … 体ぜんぶ（傾き・つぶれ）
       def.pose[pose].関節 … [回す角度, dx, dy, 横倍, 縦倍]（回る中心は def.bn）
     部品の書き方は ART のすぐ上の説明を見ること
     ============================================================ */
  function raster(def, pose) {
    P.fill(-1); T.fill(0); Mt.fill(0);               /* どの部品か・明るさ・色の番号。前の絵の残りを必ず消す */
    X.fill(-1);                                      /* 直に置いた色。-2以下は「地の色の何段目」 */
    const mats = [], matIx = {};
    const mat = k => { if (matIx[k] == null) { matIx[k] = mats.length; mats.push(rampOf(def.col[k] || k)); } return matIx[k]; };
    const colOf = c => typeof c === 'number' ? -2 - c : c[0] === '#' ? pack(c)
      : (v => v[0] << 16 | v[1] << 8 | v[2])(mats[mat(c[0])][+c[1]]);
    const face = pose === 'back' ? 'b' : pose[0];
    const ps = (def.pose || {})[pose] || {}, A = ps.all || {};
    const whole = mul(around(36, 71, A.rot, A.dx, A.dy, A.sx, A.sy), [1, 0, -(A.lean || 0), 1, 71 * (A.lean || 0), 0]);
    const bone = names => {
      let M = whole;
      for (const n of (names || '').split(' ').filter(Boolean).reverse()) {
        const v = ps[n], o = (def.bn || {})[n];
        if (v && o) M = mul(M, around(o[0], o[1], v[0], v[1], v[2], v[3], v[4]));
      }
      return M;
    };
    const list = [];
    for (const s of pose === 'back' ? def.back : def.front) {
      if (s.f && s.f.indexOf(face) < 0) continue;
      if (s.cr) list.push(...crystal(s));
      else if (s.rep) for (let k = 0; k < s.rep[2]; k++) list.push(Object.assign({}, s, { g: s.i + k, rm: [s.rep[0], s.rep[1], (s.rep[4] || 0) + k * s.rep[3]] }));   /* 花びらのように、回して並べる */
      else list.push(s);
    }
    /* 1ドットごとに名前を比べると遅いけん、先に番号と印にしておく */
    const names = list.map((s, i) => s.g || s.i || '#' + i), grp = names.map(n => names.indexOf(n)), noLn = list.map(s => !!s.nl);
    let onto = null;                                 /* on: この部品を乗せてよい相手か、を部品の番号で引く表 */
    const over = i => !onto || (P[i] >= 0 && onto[P[i]]);

    list.forEach((s, si) => {
      const on = s.on && s.on.split(' ');
      onto = on ? list.map(q => on.includes(q.i)) : null;
      const M = s.rm ? mul(bone(s.b), around(s.rm[0], s.rm[1], s.rm[2])) : bone(s.b);
      if (s.eye) return eye(s, M, si);
      if (s.ln) return stroke(s, M, si);
      if (s.px) return stamp(s, M, si);
      boxClear();
      addShapes(M, s, 1);
      if (s.cut) { const k = [X0, Y0, X1, Y1]; addShapes(M, s.cut, 0); [X0, Y0, X1, Y1] = k; }
      if (X1 < 0) return;
      const mi = s.m ? mat(s.m) : -1;
      if (s.on) {                                    /* 模様：下の形の陰影をそのまま借りる */
        for (let y = Y0; y <= Y1; y++) for (let x = X0, i = y * N + x; x <= X1; x++, i++) if (MASK[i] && over(i)) { if (mi >= 0) { Mt[i] = mi; X[i] = -1; } if (s.d) T[i] = cl(T[i] + s.d, 1, 5); }
      } else if (s.fl) {
        for (let y = Y0; y <= Y1; y++) for (let x = X0, i = y * N + x; x <= X1; x++, i++) if (MASK[i]) { P[i] = si; Mt[i] = mi; T[i] = s.fl; X[i] = -1; }
      } else {
        shade(si, mi, s.gw || 0, s.k == null ? 1 : s.k, (s.d || 0) * 0.3, s.gl ? 0.78 : 0.86, s.gl ? 0.94 : 0.985, s.mt ? 4 : 5);
      }
      boxWipe();
    });

    function stroke(s, M, si) {
      const mv = q => { const a = at(M, q[0], q[1]); return [a[0], a[1], q[2]]; };
      const p = s.st ? s.ln.map(mv) : smooth(s.ln.map(mv), false), c = colOf(s.c), w = s.w || 1;
      const dot = (x, y) => {
        for (let j = 0; j < w; j++) for (let k = 0; k < w; k++) {
          const xx = Math.round(x) + k, yy = Math.round(y) + j, i = yy * N + xx;
          if (xx < 0 || yy < 0 || xx >= N || yy >= N || !over(i)) continue;
          if (P[i] < 0) { if (c < 0) continue; P[i] = si; }
          X[i] = c;
        }
      };
      for (let i = 0; i + 1 < p.length; i++) {
        const a = p[i], b = p[i + 1], n = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))));
        for (let k = 0; k <= n; k++) dot(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n);
      }
    }
    /* 点描の判子（マークや飾り）。at は左上 */
    function stamp(s, M, si) {
      const o = at(M, s.at[0], s.at[1]), ox = Math.round(o[0]), oy = Math.round(o[1]);
      s.px.forEach((row, j) => [...row].forEach((ch, k) => {
        const x = ox + k, y = oy + j, i = y * N + x;
        if (ch === '.' || x < 0 || y < 0 || x >= N || y >= N || !over(i)) return;
        if (P[i] < 0) P[i] = si;
        X[i] = colOf(s.c[ch]);
      }));
    }
    /* 目。1つ書けば3つの表情になる（ふつう／怒り＝まぶたが内側へ下がる／痛い＝ぎゅっと閉じる）。
       sd は画面の左の目が -1、右の目が 1。これで「内側」がどっちか分かる */
    function eye(s, M, si) {
      const [cx, cy] = at(M, s.eye[0], s.eye[1]), rx = s.eye[2], ry = s.eye[3], sd = s.sd || 1;
      const c = Object.assign({ k: INK, x: INK, b: '#3b3358', w: '#ffffff', s: '#c3cce8', a: '#3a2a6a', i: '#7a5ad0', l: '#b49af0', p: '#141020', h: '#ffffff' }, def.eye || {}, s.c || {});
      const K = {}; for (const k of Object.keys(c)) K[k] = colOf(c[k]);
      const snap = (v, r) => Math.round(r * 2) % 2 ? Math.floor(v) + 0.5 : Math.round(v);   /* 幅の偶奇に中心を合わせる。ずれると左右がいびつになる */
      const fx = snap(cx, rx), fy = snap(cy, ry);
      const own = (x, y, v) => { x = Math.round(x); y = Math.round(y); const i = y * N + x; if (x < 0 || y < 0 || x >= N || y >= N || P[i] < 0) return; P[i] = si; X[i] = v; };
      const mode = s.fc || face;
      if (mode === 'h') {                            /* 「＞＜」。頂点は鼻の側へ */
        const w = Math.max(3, Math.round(rx * 1.35)), h = Math.max(2, Math.round(ry * 0.62)), x0 = Math.round(fx - sd * w / 2);
        for (let k = 0; k <= h; k++) for (const e of [-1, 1]) for (let q = 0; q < 2; q++)
          own(x0 + sd * Math.round(k / h * w) + sd * q, Math.round(fy) + e * k, K.x);
        return;
      }
      const inE = (x, y) => { const u = (x - fx) / rx, v = (y - fy) / ry; return u * u + v * v <= 1; };
      const lid = mode === 'a' ? (s.la || (sd > 0 ? [-ry * 0.15, -ry * 0.90] : [-ry * 0.90, -ry * 0.15])) : s.lid;
      const lidY = x => lid ? Math.round(fy + lid[0] + (lid[1] - lid[0]) * cl((x - (fx - rx + 0.5)) / (2 * rx - 1), 0, 1)) : -99;
      const lk = s.look || [-0.8, 0.4], ix = fx + lk[0], iy = fy + lk[1], ir = s.ir || rx * 0.70, iv = s.iv || ry * 0.76;
      for (let y = Math.floor(fy - ry) - 1; y <= fy + ry + 1; y++) for (let x = Math.floor(fx - rx) - 1; x <= fx + rx + 1; x++) {
        if (!inE(x, y) || x < 0 || y < 0 || x >= N || y >= N) continue;
        const i = y * N + x, ly = lidY(x);
        if (y < ly - 1) continue;
        P[i] = si;
        if (y <= ly || !inE(x, y - 1) || !inE(x - 1, y) || !inE(x + 1, y)) { X[i] = K.k; continue; }
        if (!inE(x, y + 1)) { X[i] = K.b; continue; }
        const u = (x - ix) / ir, v = (y - iy) / iv, r = u * u + v * v, q = s.slit ? u * u / 0.10 + v * v / 0.8 : (u * u + v * v) / (s.pp || 0.30);
        X[i] = r > 1 ? (!inE(x, y - 2) ? K.s : K.w) : q <= 1 ? K.p : v < 0.02 ? K.a : v < 0.62 ? K.i : K.l;
      }
      const lit = (x, y) => { x = Math.round(x); y = Math.round(y); if (inE(x - 1, y) && inE(x + 1, y) && inE(x, y - 1) && inE(x, y + 1) && y > lidY(x)) own(x, y, K.h); };
      let hx = Math.round(ix - ir * 0.66), hy = Math.round(iy - iv * 0.60);
      while (hx < fx && !inE(hx - 1, hy)) hx++;      /* 細い目でも光が枠の外へ出んように */
      for (const q of (s.hl || (rx >= 3.5 ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0], [0, 1]]))) lit(hx + q[0], hy + q[1]);
      if (rx >= 4 && !s.slit) lit(ix + ir * 0.62, iy + iv * 0.55);
    }

    /* ---------- 仕上げ：重なりの線と影・照り返し・外の輪郭 ---------- */
    const out = new Uint32Array(NN), pal = mats.map(r => r.map(c => dot32(c[0], c[1], c[2])));
    const front = (i, j) => { const a = P[i], b = P[j]; return b > a && X[j] === -1 && !noLn[b] && grp[b] !== grp[a]; };
    const none = (x, y) => x < 0 || y < 0 || x >= N || y >= N || P[y * N + x] < 0;
    const ink = dot32(...rgb(INK));
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      if (P[i] < 0) {
        const k = !none(x, y - 1) ? i - N : !none(x - 1, y) ? i - 1 : !none(x + 1, y) ? i + 1 : !none(x, y + 1) ? i + N : -1;
        if (k >= 0) out[i] = X[k] >= 0 ? ink : pal[Mt[k]][0];
        continue;
      }
      const v = X[i], r = pal[Mt[i]];
      if (v >= 0) { out[i] = dot32(v >> 16 & 255, v >> 8 & 255, v & 255); continue; }
      if (v <= -2) { out[i] = r[-2 - v]; continue; }
      let t = T[i];
      if ((x > 0 && front(i, i - 1)) || (y > 0 && front(i, i - N))) { out[i] = r[0]; continue; }                 /* 影になる側の線は濃く */
      if ((x < N - 1 && front(i, i + 1)) || (y < N - 1 && front(i, i + N))) { out[i] = r[1]; continue; }          /* 光の当たる側は細う見せる */
      if (!list[P[i]].gw) {
        if ((x > 0 && y > 0 && front(i, i - N - 1)) || (y > 1 && front(i, i - 2 * N)) || (x > 1 && front(i, i - 2))) t = Math.max(1, t - 1);   /* 上の部品が落とす影 */
        else if (t <= 2 && (none(x + 1, y) || none(x + 1, y + 1) || none(x, y + 1))) t++;                        /* 影側のふちの照り返し。夜の背景でも形が沈まん */
      }
      out[i] = r[t];
    }
    /* すき間にあいた1〜4ドットの穴は線で埋める（ゴミに見えるけん） */
    SEEN.fill(0);
    for (let i = 0; i < NN; i++) {
      if (out[i] || SEEN[i]) continue;
      let n = 0, edge = false;
      const go = k => { if (!SEEN[k] && !out[k]) { SEEN[k] = 1; IDX[n++] = k; } };
      go(i);
      for (let q = 0; q < n; q++) {
        const j = IDX[q], x = j % N, y = j / N | 0;
        if (!x || !y || x === N - 1 || y === N - 1) edge = true;
        if (x) go(j - 1);
        if (x < N - 1) go(j + 1);
        if (y) go(j - N);
        if (y < N - 1) go(j + N);
      }
      if (!edge && n <= 4) for (let q = 0; q < n; q++) out[IDX[q]] = ink;
    }
    return new Uint8ClampedArray(out.buffer);
  }

  /* ============================================================
     形の表。上から順に塗り重ねる（先に書いたもんほど奥）
       i 名前  g 同じ名前どうしは間に線を引かん  m 色  b 動く関節（内側から順に）
       f 出す場面（n ふつう／a 攻撃／h 被弾。書かんなら全部）
       d 明るさの上げ下げ  k 平たさ（大きいほど平ら）  fl 明るさ固定（1〜5）
       gl つやあり  mt つや無し  gw 光るもの（芯が明るい）  nl この部品の周りに線を引かん
       on 指定した部品の上にだけ乗せる模様（m を省けば明るさだけ変える）
       rep [中心x,中心y,枚数,何度ずつ,はじめの角度] 回して並べる  cr 水晶 [x,y,長さ,半分の幅,傾き]
       eye 目 [x,y,横,縦]  ln 線（c は色か、地の色の段 0〜5）  px 判子  cut くり抜き
     1体の箱： ic 一覧の顔を切り出す左上  col 色（1色から6段を作る。6色の並びも可）
              bn 関節の中心  eye 目の色（x は「＞＜」の線の色）  pose 表情ごとの傾きと関節
     ============================================================ */
  const ART = {
    /* ヒヨドラ：たまごのからを王冠のつもりでかぶっとる、子どもの竜。
       羽はまだ飾りやけど、攻撃のときだけはせいいっぱい広げて火をふく */
    r01: {
      ic: [6, 1],
      col: { a: '#4fc0a8', b: '#fbeac0', h: '#f0b04a', w: '#ee6f63', c: '#fff8e4', q: '#f58f88', m: '#7a1c34', t: '#f27a80', e: '#f6efe2', o: '#e0a86a', f: ['#8a2a10', '#e8501e', '#ff8a1e', '#ffc038', '#fff0a4', '#ffffff'] },
      bn: { head: [36, 34], arm: [42, 45], far: [26, 44], tail: [46, 62], wing: [44, 44], wing2: [28, 44] },
      eye: { a: '#5a2a12', i: '#d8782a', l: '#ffb84a' },
      pose: {
        attack: { all: { lean: 0.05, dx: -0.8, sx: 0.98 }, head: [-7, 1, 0], tail: [-8, -1, 0] },
        hurt: { all: { lean: -0.13, sy: 0.96, dx: 1 }, head: [12, 1, 1], arm: [-36, 0, 0], far: [-38, 0, 0], wing: [22, -2, 3], wing2: [-20, 0, 4], tail: [10, -2, 0] }
      },
      front: [
        { i: 'wing2', b: 'wing2', m: 'w', d: -0.9, k: 1.6, f: 'nh', p: [[[28, 46, 1], [18, 36], [5, 33, 1], [10, 41], [6, 49, 1], [16, 48], [20, 54, 1], [28, 52]]] },
        { i: 'wing', b: 'wing', m: 'w', k: 1.6, f: 'nh', p: [[[43, 46, 1], [49, 30], [60, 15, 1], [69, 23, 1], [63, 29], [69, 38, 1], [61, 39], [60, 48, 1], [52, 48]]] },
        { i: 'wingb', b: 'wing', m: 'a', f: 'nh', t: [[[44, 45, 2.8], [50, 30, 2.2], [60, 16, 1.2]]] },
        { ln: [[51, 31], [63, 30]], c: 2, b: 'wing', on: 'wing', f: 'nh' }, { ln: [[49, 36], [60, 40]], c: 2, b: 'wing', on: 'wing', f: 'nh' },
        { i: 'wing', m: 'w', k: 1.6, f: 'a', p: [[[42, 48, 1], [47, 27], [53, 4, 1], [62, 6.4], [68, 3, 1], [65.4, 13], [69.6, 21, 1], [64, 27.6], [68.4, 38, 1], [59.6, 41], [57.6, 50, 1], [50, 50]]] },
        { ln: [[52, 10], [64, 13]], c: 1, on: 'wing', f: 'a' }, { ln: [[51, 16], [62, 27]], c: 1, on: 'wing', f: 'a' }, { ln: [[49, 24], [58, 40]], c: 1, on: 'wing', f: 'a' },
        { i: 'wingb', m: 'a', f: 'a', t: [[[42, 47, 3], [47, 28, 2.5], [53, 6, 1.6]]] },
        { i: 'tail', b: 'tail', m: 'a', t: [[[43, 62, 7.5], [53, 66, 4.8], [61, 65, 3.6], [65, 58, 2]]] },
        { i: 'tip', b: 'tail', m: 'h', p: [[[64, 60], [59, 54], [64, 45, 1], [68.6, 53], [67, 59]]] },
        { i: 'legf', m: 'a', d: -0.9, e: [[27, 61, 6, 7], [23, 67.2, 7, 3.3]] },
        { i: 'armf', b: 'far', m: 'a', d: -0.7, f: 'nh', t: [[[28, 43, 3.4], [21, 47, 3], [15, 45, 2.8]]] },
        { i: 'armf', m: 'a', d: -0.7, f: 'a', t: [[[27, 47, 3.4], [18, 55, 3.2], [11, 54, 3]], [[9, 52.4, 1.9], [5.6, 50.4, 1.5]], [[8.6, 55, 1.9], [4.6, 55.6, 1.5]], [[10, 57, 1.9], [7.4, 60, 1.5]]] }, { px: ['c.', '.c'], c: { c: 'c4' }, at: [3, 48], f: 'a' }, { px: ['cc'], c: { c: 'c4' }, at: [2, 55], f: 'a' }, { px: ['.c', 'c.'], c: { c: 'c4' }, at: [5, 61], f: 'a' },
        { i: 'body', m: 'a', p: [[[34, 34], [45, 38], [49, 52], [46, 64], [36, 68], [26, 65], [22, 52], [26, 38]]] },
        { on: 'body', m: 'b', p: [[[28, 36], [36, 42], [38, 54], [34, 67], [24, 65], [18, 50]]] },
        { ln: [[20, 48], [28, 50], [38, 48]], c: 2, on: 'body' },
        { ln: [[20, 54], [28, 56], [38, 54]], c: 2, on: 'body' },
        { ln: [[20, 60], [28, 62], [38, 60]], c: 2, on: 'body' },
        { i: 'leg', m: 'a', e: [[45, 60, 8, 7.5], [41, 67, 9, 3.6]] },
        { i: 'claw', m: 'c', e: [[33.6, 68, 1.7, 2], [37.6, 68.8, 1.7, 1.7], [17.6, 68, 1.5, 1.8], [21.2, 68.8, 1.5, 1.6]] },
        { i: 'arm', b: 'arm', m: 'a', f: 'nh', t: [[[43, 45, 3.9], [38, 51, 3.5], [31, 52, 3.3]]] }, { i: 'arm', m: 'a', f: 'a', t: [[[43, 48, 3.9], [38, 56, 3.5], [30, 55, 3.3]]] },
        { i: 'horn2', b: 'head', m: 'h', d: -0.7, t: [[[26, 15, 2.8], [21.4, 11.4, 2.2], [17.4, 5, 0.9]]] },
        { i: 'ear', b: 'head', m: 'w', p: [[[43, 19, 1], [54, 15, 1], [53, 21], [57, 26, 1], [51, 28], [43, 29, 1]]] },
        { i: 'jaw', b: 'head', m: 'b', f: 'ah', p: [[[12, 32], [30, 29], [34, 35], [27, 43], [18, 43], [12, 38]]] },
        { i: 'mouth', b: 'head', m: 'm', f: 'ah', nl: 1, p: [[[13, 30], [31, 28], [30, 35], [24, 39], [17, 39], [13, 35]]] },
        { on: 'mouth', b: 'head', m: 't', f: 'h', e: [[22, 38, 6, 3.6]] }, { i: 'fire', b: 'head', m: 'f', gw: 0.9, nl: 1, f: 'a', p: [[[27, 33], [19, 31.4], [13, 32.6], [9, 28.6, 1], [8.4, 33.4], [1.6, 32.6, 1], [4.4, 37.4], [1, 43, 1], [8.4, 41.6], [10, 46.6, 1], [15, 41], [22, 38.6]]] },
        { i: 'head', b: 'head', m: 'a', f: 'n', p: [[[34, 8], [43, 11], [48, 20], [46, 30], [38, 35], [28, 36], [18, 36], [11, 33], [9, 28], [13, 23], [19, 19], [24, 12]]] },
        { i: 'head', b: 'head', m: 'a', f: 'ah', p: [[[34, 8], [43, 11], [48, 20], [46, 30], [39, 35], [33, 34], [30, 30], [20, 32], [11, 32], [8, 27], [13, 22], [19, 18], [24, 12]]] },
        { on: 'head', b: 'head', m: 'b', d: 1, f: 'n', p: [[[8, 31], [18, 33], [28, 31], [31, 36], [20, 40], [8, 38]]] },
        { ln: [[10, 31], [17, 33], [25, 32], [30, 29]], c: '#173c44', b: 'head', f: 'n' }, { i: 'fgn', b: 'head', m: 'c', fl: 5, nl: 1, f: 'n', q: [[[14, 32.6], [17.4, 33], [16, 36.6]]] },
        { q: [[[13, 32], [16, 32], [14.4, 36]], [[24, 31], [27, 30], [26.4, 34.4]]], i: 'fang', m: 'c', fl: 5, nl: 1, b: 'head', f: 'ah' },
        { i: 'crown', b: 'head', m: 'e', k: 1.3, p: [[[24.6, 14.6], [23.6, 7, 1], [28, 9.4, 1], [30.6, 3, 1], [34.4, 7.6, 1], [38, 2.2, 1], [40.6, 7.4, 1], [45, 5.4, 1], [44, 14], [34, 16.6]]] }, { on: 'crown', b: 'head', m: 'o', e: [[29, 12, 1.5, 1.2], [37, 9, 1.6, 1.3], [40.4, 13, 1.3, 1]] },
        { i: 'horn', b: 'head', m: 'h', t: [[[44, 15, 3.4], [50, 10, 2.6], [58, 8.6, 0.9]]] },
        { eye: [34, 23, 5, 6], b: 'head' },
        { eye: [20.6, 22, 3.5, 5.5], sd: -1, b: 'head' },
        { ln: [[11, 27], [12, 26]], c: '#173c44', b: 'head' },
        { on: 'head', b: 'head', m: 'q', e: [[40, 29, 3, 1.6]] }
      ],
      back: [
        { i: 'wingL', m: 'w', k: 1.6, p: [[[30, 40, 1], [22, 26], [8, 13, 1], [2, 24, 1], [9, 28], [3, 38, 1], [13, 39], [14, 47, 1], [24, 45]]] },
        { i: 'wingLb', m: 'a', t: [[[30, 40, 2.6], [21, 26, 2], [9, 14, 1.1]]] },
        { ln: [[21, 27], [9, 28]], c: 2, on: 'wingL' },
        { ln: [[23, 32], [13, 38]], c: 2, on: 'wingL' },
        { i: 'wingR', m: 'w', d: -0.4, k: 1.6, p: [[[46, 40, 1], [54, 28], [64, 18, 1], [70, 28, 1], [64, 32], [69, 41, 1], [60, 42], [59, 49, 1], [50, 46]]] },
        { i: 'wingRb', m: 'a', d: -0.4, t: [[[46, 40, 2.4], [54, 28, 1.8], [64, 19, 1]]] },
        { i: 'fR', m: 'a', d: -0.5, e: [[50, 67, 7, 3.6]] },
        { i: 'fL', m: 'a', e: [[29, 67, 7, 3.6]] },
        { i: 'claw', m: 'c', e: [[55, 68.4, 1.6, 1.6], [51.6, 69, 1.6, 1.4]] },
        { i: 'horn2', m: 'h', d: -0.5, t: [[[53, 14, 2.8], [58, 9.4, 2.1], [63, 7, 0.9]]] },
        { i: 'body', m: 'a', p: [[[38, 32], [49, 38], [54, 52], [51, 64], [40, 69], [28, 65], [25, 52], [29, 38]]] },
        { i: 'tail', m: 'a', t: [[[39, 60, 8.5], [28, 66, 6], [17, 66, 4.4], [9, 60, 3], [8, 52, 2]]] },
        { i: 'tip', m: 'h', p: [[[8, 55], [3, 49], [7, 39, 1], [13, 47], [12, 54]]] },
        { i: 'ear', m: 'w', p: [[[32, 19, 1], [19, 15, 1], [21, 21], [17, 27, 1], [24, 29], [33, 28, 1]]] },
        { i: 'head', m: 'a', p: [[[42, 7], [53, 10], [59, 18], [65.4, 24], [65.6, 30], [57, 34.6], [43, 36], [32, 33], [28, 23], [32, 12]]] }, { on: 'head', m: 'b', d: 1, p: [[[70, 28], [63, 30], [56, 32], [52, 37], [70, 38]]] }, { px: ['n'], c: { n: 'a0' }, at: [63, 25] },
        { i: 'crown', m: 'e', k: 1.3, p: [[[32, 14], [30.6, 6, 1], [35, 8, 1], [38, 2.2, 1], [41.4, 7.4, 1], [45.6, 3, 1], [48, 8.4, 1], [52.6, 6, 1], [52, 14], [42, 17]]] }, { on: 'crown', m: 'o', e: [[36.4, 12, 1.5, 1.2], [44, 10, 1.7, 1.3], [48.4, 13.4, 1.3, 1]] },
        { i: 'horn', m: 'h', t: [[[32, 14, 3.4], [25.6, 10, 2.6], [18, 9.6, 0.9]]] },
        { i: 'ridge', m: 'h', nl: 1, p: [[[42, 19], [45.4, 23], [42, 27.6], [38.8, 23]], [[41, 29], [45, 34], [41, 39], [38, 33]], [[40, 41], [44, 47], [39, 52], [36, 46]], [[35, 54], [39, 60], [33, 63], [30, 58]]] }
      ]
    },

    /* ヨミズク：本を手放さん、もの知りのフクロウ。
       攻撃は、羽をいっぱいに広げて本の中の星を呼び出す */
    r02: {
      ic: [12, 1],
      col: { a: '#6a63c4', d: '#4a4498', f: '#ddd6f7', c: '#f0e4cc', y: '#f3b03a', r: '#c8475a', p: '#fff6de', m: '#8a2440', s: '#ffdf70' },
      bn: { wing: [52, 34], wing2: [19, 40], book: [14, 54], tuft: [36, 16], beak: [32, 31] },
      eye: { a: '#b8641a', i: '#f2a322', l: '#ffe068', w: '#fff3c0', s: '#f0cf80' },
      pose: {
        attack: { book: [-10, 2, 1, 1.12] },
        hurt: { all: { lean: -0.12, dx: 2, sx: 0.95 }, wing: [-22, -2, 0], wing2: [34, 0, 0], book: [-46, 0, 7], tuft: [4, 1, 3, 1.05, 0.8] }
      },
      front: [
        { i: 'tail', m: 'd', d: -0.4, p: [[[46, 58], [58, 60], [67, 69, 1], [55, 70], [44, 68]]] },
        { i: 'tuft', b: 'tuft', g: 'body', m: 'a', p: [[[17, 22, 1], [10, 10], [7, 2, 1], [18, 6], [30, 12, 1], [28, 22, 1]], [[42, 12, 1], [54, 5], [65, 2, 1], [61, 12], [53, 24, 1], [44, 22, 1]]] },
        { i: 'foot', m: 'y', e: [[28, 68.4, 4.6, 2.2], [43, 68.4, 4.6, 2.2]] },
        { i: 'body', m: 'a', p: [[[34, 8], [48, 12], [56, 27], [57, 46], [50, 62], [36, 68], [22, 62], [15, 46], [13, 28], [20, 13]]] },
        { on: 'body', m: 'c', d: 1, p: [[[18, 40], [32, 43], [46, 40], [48, 54], [36, 67], [22, 60]]] },
        { ln: [[23, 47], [25, 49], [27, 47]], c: 'a3', on: 'body' }, { ln: [[31, 48], [33, 50], [35, 48]], c: 'a3', on: 'body' }, { ln: [[39, 47], [41, 49], [43, 47]], c: 'a3', on: 'body' },
        { ln: [[27, 53], [29, 55], [31, 53]], c: 'a3', on: 'body' }, { ln: [[35, 53], [37, 55], [39, 53]], c: 'a3', on: 'body' }, { ln: [[31, 59], [33, 61], [35, 59]], c: 'a3', on: 'body' },
        { i: 'disc', m: 'f', nl: 1, mt: 1, k: 1.5, e: [[23, 27, 9, 10.5], [41, 27, 11, 11]] },
        { i: 'brow', m: 'a', nl: 1, p: [[[20, 11], [32, 26, 1], [45, 11], [32, 8]]] },
        { eye: [41, 27, 6.5, 7], pp: 0.36, look: [-0.8, 0.2] },
        { eye: [24, 27, 5, 7], sd: -1, pp: 0.36, look: [-0.8, 0.2] },
        { i: 'mouth', m: 'm', fl: 3, f: 'ah', p: [[[29, 33], [36, 33], [35, 40], [31, 42, 1]]] },
        { i: 'beak', m: 'y', gl: 1, p: [[[29, 31], [32, 29], [36, 31], [32, 38, 1]]] },
        { i: 'wing', m: 'd', d: 0.2, k: 1.4, f: 'a', p: [[[47, 47, 1], [52, 31], [59, 15], [68.6, 3.6, 1], [68, 13], [70.4, 21, 1], [66, 25.6], [69.8, 35, 1], [64, 37.6], [66, 47, 1], [58.6, 47], [57.6, 55, 1], [50, 53]]] }, { on: 'wing', m: 'a', f: 'a', p: [[[44, 50], [51, 30], [58, 16], [62, 12], [60, 24], [58, 36], [53, 48]]] },
        { ln: [[66, 25], [58, 28]], c: 1, f: 'a', on: 'wing' }, { ln: [[64, 37], [55, 38]], c: 1, f: 'a', on: 'wing' }, { ln: [[58, 47], [53, 46]], c: 1, f: 'a', on: 'wing' },
        { px: ['.s.', 'sSs', '.s.'], c: { s: 's3', S: '#ffffff' }, at: [62, 18], f: 'a' }, { px: ['s'], c: { s: 's3' }, at: [62, 31], f: 'a' }, { px: ['s'], c: { s: 's3' }, at: [60, 43], f: 'a' }, { px: ['s'], c: { s: 's3' }, at: [66, 9], f: 'a' },
        { i: 'wing', b: 'wing', m: 'd', f: 'nh', p: [[[50, 31], [57, 36], [63, 48], [64, 60], [59, 68, 1], [56, 62], [52, 64, 1], [50, 57], [46, 58, 1], [45, 42]]] },
        { ln: [[56, 61], [55, 52]], c: 1, b: 'wing', f: 'nh', on: 'wing' }, { ln: [[50, 57], [50, 49]], c: 1, b: 'wing', f: 'nh', on: 'wing' },
        { px: ['.s.', 'sSs', '.s.'], c: { s: 's3', S: '#ffffff' }, at: [54, 40], b: 'wing', f: 'nh' }, { px: ['s'], c: { s: 's3' }, at: [51, 46], b: 'wing', f: 'nh' }, { px: ['s'], c: { s: 's3' }, at: [59, 50], b: 'wing', f: 'nh' },
        { i: 'wing2', m: 'd', k: 1.4, f: 'a', p: [[[23, 49, 1], [16, 33], [10, 17], [2, 5.6, 1], [2.4, 15], [1.4, 23, 1], [5, 27.6], [1.6, 36, 1], [7, 39], [5, 48, 1], [12, 48], [14, 56, 1], [22, 53]]] }, { on: 'wing2', m: 'a', f: 'a', p: [[[26, 50], [17, 32], [11, 18], [8, 15], [10, 26], [12, 38], [17, 49]]] },
        { ln: [[5, 27], [12, 29]], c: 1, f: 'a', on: 'wing2' }, { ln: [[7, 39], [14, 39]], c: 1, f: 'a', on: 'wing2' }, { px: ['s'], c: { s: 's3' }, at: [5, 19], f: 'a' }, { px: ['s'], c: { s: 's3' }, at: [6, 33], f: 'a' },
        { i: 'wing2', b: 'wing2', m: 'd', f: 'nh', p: [[[18, 36], [25, 42], [25, 52], [20, 58, 1], [14, 52], [13, 46]]] },
        { i: 'cover', b: 'book', m: 'r', q: [[[2, 45], [13, 49], [25, 44], [26, 58], [14, 63], [3, 59]]], fl: 3 },
        { i: 'page', b: 'book', m: 'p', q: [[[4, 45], [13, 48.5], [13, 60], [4, 57]]], fl: 3 },
        { i: 'page2', b: 'book', g: 'page', m: 'p', q: [[[14, 48.5], [23.4, 44], [23.4, 56], [14, 60]]], fl: 5 },
        { ln: [[6, 49], [11, 51]], c: 'a2', b: 'book' }, { ln: [[6, 52], [11, 54]], c: 'a2', b: 'book' }, { ln: [[6, 55], [9, 56]], c: 'a2', b: 'book' },
        { ln: [[16, 51], [21, 49]], c: 'a2', b: 'book' }, { ln: [[16, 54], [21, 52]], c: 'a2', b: 'book' }, { ln: [[13, 49], [13, 60]], c: 'p2', b: 'book' },
        { i: 'thumb', b: 'book', m: 'd', f: 'nh', p: [[[28, 50], [23, 51.4], [20, 55, 1], [23, 56], [21, 60, 1], [28, 60]]] },
        { px: ['...s...', '...s...', '..sSs..', 'ssSSSss', '..sSs..', '...s...', '...s...'], c: { s: 's3', S: '#ffffff' }, at: [10, 37], f: 'a' }, { px: ['..s..', '.sSs.', 'sSSSs', '.sSs.', '..s..'], c: { s: 's3', S: '#ffffff' }, at: [20, 44], f: 'a' }, { px: ['.s.', 'sSs', '.s.'], c: { s: 's3', S: '#ffffff' }, at: [3, 44], f: 'a' }, { px: ['.s.', 'sSs', '.s.'], c: { s: 's3', S: '#ffffff' }, at: [27, 40], f: 'a' }
      ],
      back: [
        { i: 'foot', m: 'y', e: [[29, 68.4, 4.6, 2.2], [44, 68.4, 4.6, 2.2]] },
        { i: 'tuft', g: 'body', m: 'a', p: [[[19, 22, 1], [11, 11], [7, 2, 1], [19, 5], [30, 12, 1], [28, 22, 1]], [[42, 12, 1], [54, 5], [64, 2, 1], [61, 12], [55, 24, 1], [44, 22, 1]]] },
        { i: 'book', m: 'r', fl: 3, q: [[[56, 44], [69, 40], [70, 54], [57, 59]]] },
        { i: 'page', m: 'p', fl: 4, q: [[[56, 42.4], [67.6, 38.8], [68, 41], [56, 45]]] },
        { i: 'body', m: 'a', mt: 1, k: 1.5, d: -0.25, p: [[[38, 8], [51, 12], [58, 27], [57, 46], [51, 62], [37, 68], [23, 62], [16, 46], [16, 28], [24, 13]]] },
        { on: 'body', m: 'd', p: [[[22, 9], [37, 5], [54, 9], [49, 20], [38, 34, 1], [27, 20]]] }, { on: 'body', d: -1, p: [[[14, 33], [36, 39], [60, 33], [60, 38], [36, 44], [14, 38]]] },
        { i: 'tail', m: 'd', d: -0.3, p: [[[28, 56], [46, 56], [49, 69, 1], [42, 67], [38, 70, 1], [33, 67], [26, 69, 1]]] },
        { ln: [[34, 67], [34, 60]], c: 1, on: 'tail' }, { ln: [[42, 67], [41, 60]], c: 1, on: 'tail' },
        /* たたんだ羽。先のほうには、ひしゃくの形につながる星もよう */
        { i: 'wL', m: 'd', mt: 1, k: 1.3, p: [[[19, 31], [31, 37], [37, 51], [31, 67, 1], [27.6, 60], [22.6, 65, 1], [19, 57.6], [12.6, 60, 1], [12.4, 44]]] },
        { i: 'wR', m: 'd', mt: 1, k: 1.3, p: [[[56, 31], [44, 37], [38, 51], [44, 67, 1], [47.4, 60], [52.4, 65, 1], [56, 57.6], [62.4, 60, 1], [62.6, 44]]] },
        { on: 'wL', m: 'a', p: [[[8, 46], [18, 29], [33, 36], [36, 47, 1], [32, 44.6], [29, 48.6, 1], [25.6, 45], [21.6, 48.4, 1], [18.6, 44.6], [13.6, 47, 1]]] }, { on: 'wR', m: 'a', p: [[[67, 46], [57, 29], [42, 36], [39, 47, 1], [43, 44.6], [46, 48.6, 1], [49.4, 45], [53.4, 48.4, 1], [56.4, 44.6], [61.4, 47, 1]]] },
        { ln: [[36, 47, 1], [32, 44.6], [29, 48.6, 1], [25.6, 45], [21.6, 48.4, 1], [18.6, 44.6], [13.6, 47, 1]], c: 'd1', on: 'wL' }, { ln: [[39, 47, 1], [43, 44.6], [46, 48.6, 1], [49.4, 45], [53.4, 48.4, 1], [56.4, 44.6], [61.4, 47, 1]], c: 'd1', on: 'wR' },
        { ln: [[27.6, 61], [27, 57]], c: 1, on: 'wL' }, { ln: [[19, 59], [19.4, 56]], c: 1, on: 'wL' }, { ln: [[47.4, 61], [48, 57]], c: 1, on: 'wR' }, { ln: [[56, 59], [55.4, 56]], c: 1, on: 'wR' },
        { ln: [[15, 50, 1], [21, 53, 1], [28, 52, 1], [43, 52, 1], [46, 58, 1], [54, 57, 1], [57, 50, 1], [43, 52, 1]], st: 1, c: 'a4', on: 'wL wR' },
        { px: ['s'], c: { s: 's4' }, at: [15, 50] }, { px: ['.s.', 'sSs', '.s.'], c: { s: 's3', S: '#ffffff' }, at: [20, 52] }, { px: ['s'], c: { s: 's4' }, at: [28, 52] },
        { px: ['s'], c: { s: 's4' }, at: [43, 52] }, { px: ['s'], c: { s: 's4' }, at: [46, 58] }, { px: ['s'], c: { s: 's4' }, at: [54, 57] }, { px: ['.s.', 'sSs', '.s.'], c: { s: 's3', S: '#ffffff' }, at: [56, 49] },
        { ln: [[33, 14], [36, 17], [39, 14]], c: 4, on: 'body' }, { ln: [[39, 20], [42, 23], [45, 20]], c: 4, on: 'body' }, { ln: [[31, 20], [34, 23], [37, 20]], c: 4, on: 'body' }, { ln: [[19, 25], [22, 28], [25, 25]], c: 1, on: 'body' }, { ln: [[25, 30], [28, 33], [31, 30]], c: 1, on: 'body' }, { ln: [[50, 25], [53, 28], [56, 25]], c: 1, on: 'body' }, { ln: [[44, 30], [47, 33], [50, 30]], c: 1, on: 'body' }
      ]
    },

    /* トロビン：薬びんに住みついて、口からあふれとる粘液。
       攻撃のときは中身がびんから身をのり出してくる（残ったびんは、ほとんどからっぽ） */
    r03: {
      ic: [16, 29],
      col: { g: '#cbe8f6', s: '#b45ce0', k: '#c98d52', v: '#6d38b0', l: '#fff3d8', m: '#5a1a6a', t: '#ff8fa8', c: '#ffffff' },
      bn: { cork: [36, 7], armL: [27, 14], armR: [45, 14], goo: [36, 18] },
      eye: { a: '#2c5410', i: '#84c41c', l: '#dcf65c' },
      pose: {
        normal: { all: { sx: 0.97 } }, back: { all: { sx: 0.97 } },
        attack: { cork: [34, 17, 2], goo: [0, 0, 0] },
        hurt: { all: { rot: 7, dx: -7.3, sx: 0.98, sy: 0.94 }, cork: [-38, -15, 5], goo: [0, 0, 1, 1.1, 0.7], armR: [6, -1, 3, 0.95] }
      },
      front: [
        { i: 'armL', g: 'goo', m: 's', gl: 1, f: 'n', t: [[[31, 13, 4], [22, 13, 3.8], [15, 18, 3.6], [12.6, 26, 5]], [[10, 29, 2.4], [8.6, 33, 1.7]], [[14, 30, 2.4], [14.2, 34.6, 1.7]]] },
        { i: 'armL', g: 'goo', m: 's', gl: 1, f: 'h', t: [[[31, 15, 4], [22, 18, 3.8], [14, 15, 3.6], [10, 9.4, 4.6]], [[13, 7, 2.2], [15, 3, 1.6]], [[8.6, 6, 2.2], [8, 2, 1.6]], [[6, 9, 2.2], [2.4, 7, 1.6]]] },
        { i: 'armR', b: 'armR', g: 'goo', m: 's', gl: 1, t: [[[41, 13, 4], [50, 15, 3.8], [57, 13, 3.6], [60, 8.4, 4.8]], [[57, 6, 2.2], [55, 2.6, 1.6]], [[61.4, 5, 2.2], [61.8, 1.6, 1.6]], [[64, 8, 2.2], [67.4, 5.4, 1.6]]] },
        { i: 'dome', b: 'goo', g: 'goo', m: 's', gl: 1, p: [[[25, 19], [25, 10], [31, 5.4], [41, 5.4], [47, 10], [47, 19]]] },
        { i: 'flask', m: 'g', gl: 1, k: 1.25, e: [[36, 50, 21.5, 20]], q: [[[27, 37], [27, 18], [45, 18], [45, 37]], [[23, 64], [49, 64], [51, 72], [21, 72]]] },
        { on: 'flask', m: 's', f: 'a', p: [[[14, 61], [25, 59.4], [33, 62], [34.6, 40], [33, 16, 1], [40, 16, 1], [39.6, 40], [40, 62], [48, 59.4], [60, 61], [57, 74], [15, 74]]] }, { ln: [[16, 61], [25, 59.4], [32, 62]], c: 's5', on: 'flask', f: 'a' }, { ln: [[41, 62], [48, 59.4], [56, 61]], c: 's5', on: 'flask', f: 'a' },
        { on: 'flask', m: 's', f: 'nh', p: [[[14, 46], [21, 44], [27, 46], [32, 40], [33, 32], [33, 16, 1], [40, 16, 1], [40, 32], [41, 40], [46, 46], [52, 44], [60, 46], [57, 59], [51, 74], [21, 74], [15, 59]]] },
        { ln: [[15, 46], [21, 44], [27, 46]], c: 's5', on: 'flask', f: 'nh' }, { ln: [[46, 46], [52, 44], [57, 46]], c: 's5', on: 'flask', f: 'nh' },
        { ln: [[24, 63], [23, 64], [24, 65], [25, 64], [24, 63]], c: 's5' }, { ln: [[52, 59], [51, 60], [51, 61], [52, 62], [53, 61], [53, 60], [52, 59]], c: 's5' }, { px: ['s'], c: { s: 's5' }, at: [47, 65] }, { px: ['ss', 'ss'], c: { s: 's5' }, at: [35, 38] }, { px: ['s'], c: { s: 's5' }, at: [38, 33] }, { px: ['s'], c: { s: 's5' }, at: [35, 27] },
        { ln: [[29, 23], [29, 33]], c: '#ffffff', w: 2, on: 'flask' },
        { i: 'lip', m: 'g', gl: 1, d: 0.6, e: [[36, 18.6, 12.4, 3.4]] },
        { i: 'drip', b: 'goo', m: 's', gl: 1, p: [[[40, 14], [48, 14], [48, 19], [45.6, 22], [40, 19]]], t: [[[44, 17, 3], [44.4, 24, 2.2], [44.4, 28, 3]]] },
        { i: 'cork', b: 'cork', m: 'k', q: [[[31, 0], [42, 1.4], [40.6, 9], [32, 8]]], k: 1.4 },
        { px: ['k..k', '.k..', '...k'], c: { k: 'k1' }, at: [34, 3], b: 'cork' },

        { eye: [43, 52, 4.5, 5.5], f: 'nh' }, { eye: [28, 52, 4, 5.5], sd: -1, f: 'nh' },
        { ln: [[32, 59], [35, 61], [38, 59]], c: 'm0', f: 'n' },
        { ln: [[30, 62], [33, 59], [36, 62], [39, 59], [42, 62]], c: 'm0', f: 'h' },
        { on: 'flask', m: 't', f: 'nh', e: [[21.6, 58, 2.4, 1.4], [50, 58, 2.4, 1.4]] },
        { ln: [[21, 41], [18, 47], [18, 53]], c: '#ffffff', w: 2, on: 'flask' }, { px: ['ww'], c: { w: '#ffffff' }, at: [20, 56] },
        { ln: [[56, 41, 1], [51, 41, 1], [54, 46, 1], [50, 49, 1]], st: 1, c: 'g0', on: 'flask', f: 'h' }, { ln: [[51, 41], [47, 37], [48, 33]], st: 1, c: 'g0', on: 'flask', f: 'h' }, { ln: [[54, 46], [57, 49]], c: 'g0', on: 'flask', f: 'h' },
        /* ---- 攻撃：身をのり出した本体 ---- */
        { i: 'hand', g: 'go2', m: 's', gl: 1, f: 'a', t: [[[25, 30, 4], [18, 41, 3.6], [9, 45, 4]], [[6.4, 42.6, 2.2], [2.4, 39.6, 1.3]], [[5.6, 46, 2.2], [1.8, 47.4, 1.3]], [[8, 48.6, 2.2], [6, 53.4, 1.3]]] },
        { i: 'face', g: 'go2', m: 's', gl: 1, f: 'a', p: [[[41, 19], [42, 10], [37, 3.4], [27, 1.4], [15, 2.6], [6, 8.6], [2.4, 18], [3.6, 28], [10, 35], [19, 37], [28, 33], [33, 25]]], t: [[[13, 34, 2.6], [12.4, 38, 1.8]], [[24, 34, 2.4], [24.4, 41, 1.7], [24.4, 44, 2.3]]] },
        { eye: [24, 17, 4.5, 5.5], f: 'a' }, { eye: [10.6, 17, 3.6, 5.5], sd: -1, f: 'a' },
        { i: 'mouth', m: 'm', fl: 1, nl: 1, f: 'a', p: [[[5, 25, 1], [15, 26.4], [28, 24, 1], [25, 32], [16, 35], [8, 31.6]]] }, { on: 'mouth', m: 't', fl: 3, f: 'a', e: [[17, 34.6, 5, 3]] },
        { i: 'fg', m: 'c', fl: 5, nl: 1, f: 'a', q: [[[8, 25.6], [12, 26.2], [10, 30.6]], [[20.6, 26], [24.8, 25], [23.2, 30.4]]] },
        { on: 'face', m: 't', fl: 3, f: 'a', e: [[29.6, 23.6, 2.4, 1.5]] },
        { i: 'spl', m: 's', gl: 1, f: 'a', e: [[46, 27, 1.7, 2], [50, 33, 1.3, 1.6], [4, 60, 1.6, 1.4], [66, 24, 1.4, 1.8]] }
      ],
      back: [
        { i: 'armL', g: 'goo', m: 's', gl: 1, t: [[[31, 13, 4], [22, 15, 3.8], [15, 13, 3.6], [12, 8.4, 4.8]], [[15, 6, 2.2], [17, 2.6, 1.6]], [[10.6, 5, 2.2], [10.2, 1.6, 1.6]], [[8, 8, 2.2], [4.6, 5.4, 1.6]]] },
        { i: 'armR', g: 'goo', m: 's', gl: 1, t: [[[41, 13, 4], [50, 13, 3.8], [57, 18, 3.6], [59.4, 26, 5]], [[62, 29, 2.4], [63.4, 33, 1.7]], [[58, 30, 2.4], [57.8, 34.6, 1.7]]] },
        { i: 'dome', g: 'goo', m: 's', gl: 1, p: [[[25, 19], [25, 10], [31, 5.4], [41, 5.4], [47, 10], [47, 19]]] },
        { i: 'flask', m: 'g', gl: 1, k: 1.25, e: [[36, 50, 21.5, 20]], q: [[[27, 37], [27, 18], [45, 18], [45, 37]], [[23, 64], [49, 64], [51, 72], [21, 72]]] },
        { on: 'flask', m: 's', p: [[[14, 46], [21, 44], [27, 46], [32, 40], [33, 32], [33, 16, 1], [40, 16, 1], [40, 32], [41, 40], [46, 46], [52, 44], [60, 46], [57, 59], [51, 74], [21, 74], [15, 59]]] },
        { ln: [[15, 46], [21, 44], [27, 46]], c: 's5', on: 'flask' }, { ln: [[46, 46], [52, 44], [57, 46]], c: 's5', on: 'flask' },
        { px: ['ss', 'ss'], c: { s: 's5' }, at: [36, 37] }, { px: ['s'], c: { s: 's5' }, at: [35, 32] }, { px: ['s'], c: { s: 's5' }, at: [38, 27] },
        { ln: [[29, 23], [29, 33]], c: '#ffffff', w: 2, on: 'flask' },
        { i: 'lip', m: 'g', gl: 1, d: 0.6, e: [[36, 18.6, 12.4, 3.4]] },
        { i: 'drip', m: 's', gl: 1, p: [[[25, 14], [33, 14], [32, 19], [27, 22], [25, 19]]], t: [[[28.6, 17, 3], [28.4, 26, 2.2], [28.4, 30, 3]]] },
        { i: 'cork', m: 'k', q: [[[30, 1.4], [41, 0], [40, 8], [31.4, 9]]], k: 1.4 }, { px: ['k..k', '.k..', '...k'], c: { k: 'k1' }, at: [33, 3] },
        { i: 'label', m: 'l', q: [[[25, 46], [48, 45], [49, 62], [26, 63]]], fl: 3 },
        { on: 'label', m: 'l', d: -1, q: [[[25, 60], [49, 59], [49, 63], [25, 64]]] },
        { px: ['..kkkkk..', '.kkkkkkk.', '.k..k..k.', '.k..k..k.', '.kkk.kkk.', '..kkkkk..', '..k.k.k..', 'k.......k', '.kk...kk.', '...kkk...', '.kk...kk.', 'k.......k'], c: { k: 'v1' }, at: [32, 48] },
        { ln: [[17, 43], [15, 49], [16, 55]], c: '#ffffff', w: 2, on: 'flask' }
      ]
    },

    /* コケゴロウ：苔むした大岩。肩の小鳥とは長いつきあい（あばれると飛んで逃げる） */
    r04: {
      ic: [12, 1],
      col: { a: '#aba08c', m: '#7fb84a', e: '#ffd24a', d: '#3a3142', f: '#ff93b4', y: '#ffe07a', g: '#4f8a3a', b: '#4fa8ea', w: '#fff1d6', o: '#ff9a3a' },
      bn: { head: [30, 30], arm: [58, 28], far: [14, 32] },
      pose: {
        normal: { all: { sx: 0.96, dx: 0.4 } }, back: { all: { sx: 0.96, dx: 0.4 } },
        attack: { all: { lean: 0.10, dx: -3.3, sx: 0.95 }, head: [-7, -2, -1] },
        hurt: { all: { lean: -0.12, sx: 0.89, sy: 0.95, dx: 0.5 }, head: [12, 3, 0], arm: [-11, -2, 0], far: [8, 2, 0] }
      },
      front: [
        { i: 'farA', b: 'far', m: 'a', d: -0.8, k: 1.7, f: 'nh', p: [[[9, 27], [18, 26], [21, 36], [18, 45], [9, 44], [5, 35]]] },
        { i: 'farF', b: 'far', m: 'a', d: -0.6, k: 1.7, f: 'nh', p: [[[4, 46], [15, 44], [20, 54], [19, 66], [12, 70], [4, 68], [1, 57]]] },
        { i: 'legF', m: 'a', d: -0.7, k: 1.8, p: [[[21, 55], [34, 56], [35, 69], [20, 70], [18, 63]]] },
        { i: 'leg', m: 'a', k: 1.8, p: [[[39, 55], [54, 54], [57, 69], [39, 70], [37, 62]]] },
        { i: 'body', m: 'a', k: 1.8, p: [[[20, 23], [32, 17], [48, 17], [59, 24], [62, 40], [55, 55], [40, 61], [23, 57], [14, 42]]] },
        { ln: [[28, 44], [33, 48], [31, 53], [36, 57]], c: 1, on: 'body' }, { ln: [[33, 48], [39, 47]], c: 1, on: 'body' }, { ln: [[48, 45], [51, 50], [49, 54]], c: 1, on: 'body' },
        { on: 'body', d: 1, p: [[[20, 40], [27, 38], [25, 45], [19, 46]]] }, { on: 'body', d: -1, p: [[[42, 50], [47, 48], [47, 55], [41, 56]]] },
        { i: 'head', b: 'head', m: 'a', k: 1.6, p: [[[17, 14], [25, 8], [38, 8], [45, 15], [44, 28], [35, 35], [21, 34], [13, 27]]] },
        { i: 'rec', b: 'head', m: 'd', fl: 2, nl: 1, p: [[[14, 19], [28, 18], [42, 18], [42, 25], [28, 26], [15, 25]]] },
        { q: [[[17, 20], [22, 20], [22, 24], [17, 24]], [[31, 20], [38, 20], [38, 24], [31, 24]]], i: 'glow', m: 'e', fl: 4, nl: 1, b: 'head', f: 'n' },
        { q: [[[16, 20], [23, 23], [22, 25], [16, 24]], [[31, 23], [40, 19], [39, 24], [32, 25]]], i: 'glow', m: 'e', fl: 5, nl: 1, b: 'head', f: 'a' },
        { ln: [[17, 20], [21, 22], [17, 24]], c: 'e4', w: 1, b: 'head', f: 'h' }, { ln: [[38, 19], [32, 22], [38, 25]], c: 'e4', w: 1, b: 'head', f: 'h' },
        { ln: [[20, 30], [26, 31], [34, 30]], c: 0, b: 'head', on: 'head', f: 'n' },
        { i: 'mouth', m: 'd', fl: 1, nl: 1, b: 'head', f: 'ah', p: [[[19, 29], [35, 28], [33, 33], [22, 34]]] },
        { i: 'moss', b: 'head', m: 'm', mt: 1, p: [[[14, 18], [17, 9], [27, 4], [39, 5], [47, 13], [47, 21], [42, 15], [38, 17.4], [33, 15], [27, 17.4], [21, 14.6]]] },
        { i: 'stem', b: 'head', m: 'g', t: [[[33, 6, 1], [34, 3, 1]]] },
        { i: 'flw', b: 'head', m: 'f', nl: 1, fl: 4, e: [[31, 3, 2, 2], [35, 1.6, 2, 2], [38, 4, 2, 2], [34.6, 6, 2, 2]] }, { px: ['yy', 'yy'], c: { y: 'y3' }, at: [34, 3], b: 'head' },
        { i: 'arm', b: 'arm', m: 'a', k: 1.7, f: 'nh', p: [[[51, 22], [62, 20], [69, 29], [67, 42], [55, 43], [49, 33]]] },
        { i: 'mossa', b: 'arm', m: 'm', mt: 1, f: 'nh', p: [[[49, 25], [54, 17], [64, 17], [70, 27], [68, 33], [64, 27], [60, 30], [56, 26], [52, 30]]] },
        { i: 'fist', b: 'arm', m: 'a', k: 1.7, f: 'nh', p: [[[53, 45], [67, 43], [70, 55], [69, 67], [60, 70], [51, 68], [49, 56]]] },
        { ln: [[53, 61], [57, 62], [57, 69]], c: 1, b: 'arm', on: 'fist', f: 'nh' }, { ln: [[57, 62], [62, 61], [62, 69]], c: 1, b: 'arm', on: 'fist', f: 'nh' },
        { i: 'arm', m: 'a', k: 1.7, f: 'a', p: [[[52, 22], [64, 23], [68, 34], [60, 47], [44, 55], [30, 56], [28, 45], [41, 41], [49, 34]]] },
        { ln: [[44, 42], [47, 48], [45, 54]], c: 1, on: 'arm', f: 'a' },
        { i: 'mossa', m: 'm', mt: 1, f: 'a', p: [[[49, 28], [56, 18], [66, 20], [70, 31], [67, 38], [62, 31], [58, 36], [54, 30]]] },
        { i: 'fist', m: 'a', k: 1.5, d: 0.3, f: 'a', p: [[[8, 40], [18, 37], [29, 39], [34, 48], [32, 60], [22, 65], [10, 63], [4, 53]]] },
        { ln: [[14, 38], [15, 46], [14, 55], [16, 64]], c: 1, on: 'fist', f: 'a' }, { ln: [[5, 47], [15, 46]], c: 1, on: 'fist', f: 'a' }, { ln: [[4, 55], [14, 55]], c: 1, on: 'fist', f: 'a' }, { ln: [[20, 52], [28, 53], [33, 51]], c: 1, on: 'fist', f: 'a' }, { ln: [[20, 52], [19, 58], [26, 60], [32, 58]], c: 1, on: 'fist', f: 'a' },
        /* 肩の小鳥 */
        { px: ['...kkkk....', '..kBBbbk...', '.kBbbbbbk..', 'ookbebbbk..', '.okwbbbbbk.', '.kwwwbbddkk', '.kwwwbdddbk', '..kwwwbdkk.', '...kkkkk...'], c: { k: 'b0', B: 'b4', b: 'b3', d: 'b2', w: 'w4', o: 'o3', e: 'b0' }, at: [54, 9], f: 'n' },
        { px: ['..........kk.', '.kk......kBk.', '.kBkk...kBbk.', '.kBbbk.kBbbk.', '..kbbbkkbbk..', '..kkbbbbbbk..', '.kBbbbbbbk...', 'ookbebbbdk...', '.okwbbbbdkkk.', '..kwwbbddbbk.', '...kwwbddkk..', '....kkkkk....'], c: { k: 'b0', B: 'b4', b: 'b3', d: 'b2', w: 'w4', o: 'o3', e: 'b0' }, at: [57, 1], f: 'a' },
        { px: ['..........kk.', '.kk......kBk.', '.kBkk...kBbk.', '.kBbbk.kBbbk.', '..kbbbkkbbk..', '..kkbbbbbbk..', '.kBbbbbbbk...', 'ookbebbbdk...', '.okwbbbbdkkk.', '..kwwbbddbbk.', '...kwwbddkk..', '....kkkkk....'], c: { k: 'b0', B: 'b4', b: 'b3', d: 'b2', w: 'w4', o: 'o3', e: 'b0' }, at: [54, 0], f: 'h' }
      ],
      back: [
        { i: 'legF', m: 'a', d: -0.5, k: 1.8, p: [[[40, 55], [54, 55], [56, 69], [40, 70], [38, 63]]] },
        { i: 'leg', m: 'a', k: 1.8, p: [[[20, 54], [35, 55], [36, 69], [19, 70], [17, 62]]] },
        { i: 'head', m: 'a', k: 1.6, p: [[[30, 13], [38, 7], [50, 8], [57, 16], [55, 28], [46, 34], [33, 33], [27, 24]]] },
        { i: 'moss', m: 'm', mt: 1, p: [[[26, 21], [30, 9], [41, 3], [52, 5], [60, 15], [58, 23], [53, 19], [49, 24], [43, 20], [37, 24], [32, 19]]] },
        { i: 'farA', m: 'a', d: -0.4, k: 1.7, p: [[[56, 26], [66, 27], [70, 38], [66, 47], [57, 46], [53, 36]]] },
        { i: 'farF', m: 'a', d: -0.4, k: 1.7, p: [[[56, 48], [67, 48], [70, 58], [69, 68], [58, 70], [53, 60]]] },
        { i: 'body', m: 'a', k: 1.8, p: [[[16, 26], [27, 19], [44, 18], [57, 25], [60, 41], [52, 56], [36, 61], [19, 57], [11, 42]]] },
        { i: 'mossb', m: 'm', mt: 1, p: [[[14, 30], [20, 20], [33, 15], [48, 17], [59, 26], [60, 36], [55, 33], [51, 40], [45, 34], [40, 46], [35, 49], [31, 38], [26, 36], [22, 42], [17, 36]]] },
        { ln: [[24, 48], [29, 52], [27, 57]], c: 1, on: 'body' }, { ln: [[46, 46], [44, 51], [48, 55]], c: 1, on: 'body' }, { ln: [[44, 51], [39, 53]], c: 1, on: 'body' },
        { i: 'arm', m: 'a', k: 1.7, p: [[[7, 24], [18, 23], [23, 34], [19, 45], [7, 45], [2, 34]]] },
        { i: 'mossa', m: 'm', mt: 1, p: [[[2, 33], [6, 21], [16, 19], [24, 28], [24, 36], [19, 31], [14, 35], [9, 30], [5, 36]]] },
        { i: 'fist', m: 'a', k: 1.7, p: [[[4, 47], [19, 46], [24, 57], [21, 68], [11, 70], [3, 68], [1, 57]]] },
        { i: 'stem', m: 'g', t: [[[41, 6, 1], [40, 3, 1]]] }, { i: 'flw', m: 'f', nl: 1, fl: 4, e: [[43, 3, 2, 2], [39, 1.6, 2, 2], [36, 4, 2, 2], [39.4, 6, 2, 2]] }, { px: ['yy', 'yy'], c: { y: 'y3' }, at: [39, 3] },
        { i: 'fl2', m: 'f', nl: 1, fl: 4, e: [[48, 26, 1.8, 1.8], [51.5, 25, 1.8, 1.8], [50, 28.4, 1.8, 1.8]] }, { px: ['y'], c: { y: 'y4' }, at: [50, 26] },
        { px: ['....kkkk...', '...kBBbbk..', '..kBbbbbbk.', '..kbbbbkbkoo', '.kbbbbbbwko.', 'kkBBbbbwwwk.', 'kbbbbbdwwwk.', '.kkdddkwwk..', '...kkkkkk...'], c: { k: 'b0', B: 'b4', b: 'b3', d: 'b2', w: 'w4', o: 'o3' }, at: [7, 12] }
      ]
    },

    /* ユラメシ：ごはん茶わんを手放さん食いしんぼうの幽霊。
       人魂は、おはしでつまんで投げる（食べてしまうこともある） */
    r05: {
      ic: [14, 6],
      col: { a: '#ece9fb', t: '#f2708c', m: '#5a2348', b: '#7f9be8', w: '#ffffff', r: '#cf4a48', q: '#f7b3cf', k: '#c23a44', h: ['#1b2a6a', '#2a58c0', '#3f8cf0', '#66c4ff', '#b4efff', '#ffffff'] },
      bn: { arm: [51, 38], far: [15, 42], bowl: [10, 48], f1: [64, 22], f2: [5, 26], tri: [30, 16] },
      eye: { a: '#23306e', i: '#4a62c8', l: '#8fb0ff' },
      pose: {
        normal: { all: { sx: 0.97, dy: 1 } }, back: { all: { sx: 0.96, dy: 1 } },
        attack: { all: { lean: 0.05, sx: 0.94, dy: 1, sy: 0.97 }, far: [58, 1, -1], bowl: [0, 0, 0], f1: [0, -3, -4, 1.12], f2: [8, 2, -5, 1.1], tri: [-6, 0, 0] },
        hurt: { all: { lean: -0.13, sx: 0.97, sy: 0.93, dx: 2 }, arm: [34, 1, 1], far: [-26, 0, 2], f1: [24, -2, 4, 0.8], f2: [-30, 5, 2, 0.8], tri: [12, 1, 1] }
      },
      front: [
        { i: 'f1', b: 'f1', m: 'h', gw: 1, p: [[[62, 8, 1], [68, 17], [70, 24], [65, 30], [59, 26], [60, 18]]] },
        { i: 'f2', b: 'f2', m: 'h', gw: 1, p: [[[7, 13, 1], [9, 21], [9, 27], [5, 30], [1, 26], [3, 20]]] },
        { i: 'body', m: 'a', k: 1.15, p: [[[34, 6], [47, 10], [55, 22], [57, 36], [58, 48], [63, 55], [70, 53, 1], [68, 63], [59, 66], [50, 63], [44, 70], [37, 64], [29, 70], [22, 64], [14, 67], [11, 56], [13, 42], [13, 24], [21, 11]]] },
        { on: 'body', m: 'b', p: [[[12, 17], [32, 13], [56, 18], [57, 22], [32, 17], [11, 21]]] },
        { i: 'tri', b: 'tri', m: 'w', k: 2, p: [[[22, 17, 1], [28, 2, 1], [38, 16, 1], [30, 19]]] },
        { ln: [[28, 7, 1], [26, 15, 1], [34, 14, 1], [28, 7, 1]], st: 1, c: 'b3', b: 'tri' },
        { on: 'body', m: 'q', e: [[17, 34, 3, 1.8], [46, 35, 3.6, 2]] },
        { eye: [38, 28, 5, 6.5], look: [-0.8, 0.6] }, { eye: [22, 28, 4, 6.5], sd: -1, look: [-0.8, 0.6] },
        { i: 'mouth', m: 'm', fl: 2, nl: 1, f: 'n', p: [[[24, 37, 1], [30, 36], [36, 37, 1], [34, 42], [27, 42]]] },
        { i: 'tng', m: 't', nl: 1, f: 'n', t: [[[30, 40, 2.4], [30, 45, 2.7], [27, 50, 2.4]]] },
        { ln: [[30, 40], [30, 45], [28, 49]], c: 2, on: 'tng', f: 'n' },
        { i: 'mouth', m: 'm', fl: 2, nl: 1, f: 'a', p: [[[20, 37, 1], [30, 36], [42, 36, 1], [41, 46], [33, 51], [24, 48]]] },
        { i: 'tng', m: 't', nl: 1, f: 'a', t: [[[33, 45, 3.6], [28, 51, 3.4], [29, 58, 3], [23, 62, 2]]] },
        { i: 'fg', m: 'w', fl: 5, nl: 1, f: 'a', q: [[[22, 37], [26, 36.6], [24.4, 41]], [[36, 36.6], [40, 36.6], [38.6, 41]]] },
        { ln: [[23, 40], [26, 38], [29, 41], [32, 38], [35, 41], [38, 39]], c: 'm1', f: 'h' },
        { i: 'arm', b: 'arm', m: 'a', f: 'nh', t: [[[51, 38, 4.6], [48, 46, 4.4], [41, 48, 3.8], [37, 52, 2.8]]] },
        { i: 'hs1', m: 'k', f: 'a', t: [[[61, 46, 1.2], [57, 22, 0.9]]] }, { i: 'hs2', m: 'k', f: 'a', t: [[[63, 46, 1.2], [66, 22, 0.9]]] }, { i: 'arm', m: 'a', f: 'a', t: [[[50, 44, 4.8], [57, 47, 4.4], [62.6, 44, 4]]] },
        { i: 'rice', b: 'far bowl', m: 'w', p: [[[3, 47], [6, 40], [11, 38], [16, 41], [19, 47], [11, 49]]] },
        { px: ['.a...a.', '...a...', 'a....a.'], c: { a: 'a2' }, at: [8, 41], b: 'far bowl' },
        { i: 'bowl', b: 'far bowl', m: 'r', gl: 1, p: [[[1, 47, 1], [20, 47, 1], [17, 54], [13, 57], [8, 57], [4, 54]]] },
        { ln: [[3, 50], [18, 50]], c: 'r5', b: 'far bowl', on: 'bowl' },
        { i: 'far', b: 'far', m: 'a', t: [[[17, 42, 3.6], [19, 50, 3.6], [15, 56, 3.2], [10, 57, 2.4]]] }
      ],
      back: [
        { i: 'f1', m: 'h', gw: 1, p: [[[8, 8, 1], [12, 17], [12, 25], [7, 30], [2, 25], [4, 17]]] },
        { i: 'f2', m: 'h', gw: 1, p: [[[66, 13, 1], [69, 20], [70, 26], [66, 30], [62, 27], [64, 20]]] },
        { i: 'rice', m: 'w', p: [[[54, 44], [57, 37], [62, 35], [67, 38], [70, 44], [62, 46]]] },
        { i: 'bowl', m: 'r', gl: 1, p: [[[52, 44, 1], [71, 44, 1], [68, 51], [64, 54], [59, 54], [55, 51]]] },
        { i: 'body', m: 'a', k: 1.15, p: [[[38, 6], [51, 11], [59, 24], [59, 42], [61, 56], [58, 67], [50, 63], [43, 70], [35, 64], [27, 70], [21, 63], [12, 66], [4, 63], [2, 53, 1], [9, 55], [14, 48], [15, 36], [17, 22], [25, 10]]] },
        { on: 'body', m: 'b', p: [[[14, 20], [38, 15], [60, 19], [61, 23], [38, 20], [14, 25]]] },
        { i: 'rib', m: 'w', p: [[[38, 18, 1], [30, 26], [27, 34, 1], [33, 32], [37, 24]], [[39, 18, 1], [45, 27], [50, 32, 1], [43, 33], [39, 25]]] },
        { i: 'knot', m: 'w', e: [[38.5, 18.5, 3.4, 2.8]] },
        { i: 'arm', m: 'a', g: 'body', p: [[[25, 35], [17, 38], [9, 45], [4.6, 54, 1], [11, 54], [17, 52], [25, 48], [29, 42]]] }, { ln: [[5, 54], [12, 54], [19, 51.6], [26, 47]], c: 1, on: 'arm body' }, { ln: [[16, 38], [9, 45], [5, 53]], c: 1, on: 'arm body' },
        { on: 'body', d: -1, p: [[[30, 44], [34, 56], [30, 66], [26, 56]], [[46, 42], [50, 54], [48, 62], [44, 52]]] }
      ]
    },

    /* ネコソギ：唐草の大ぶろしきを背負った抜き足さし足の猫。
       攻撃は、ぬすんだ荷物ごと大ぶろしきを頭の上から振りおろす */
    r06: {
      ic: [3, 1],
      col: { a: '#4d4a78', c: '#f4ead8', g: '#3fae6a', t: '#eef4fb', d: '#5a8ad8', n: '#f58fa0', m: '#7a1f3c', w: '#ffffff', y: '#ffd24a' },
      bn: { head: [30, 36], arm: [39, 42], far: [27, 42], bag: [50, 40], tail: [44, 58], ear: [28, 12] },
      eye: { a: '#c88a14', i: '#ffc92e', l: '#fff08a', w: '#fff6c8', s: '#e8c860', x: '#fff08a' },
      pose: {
        normal: { all: { sx: 0.96, dx: -0.6 } }, back: { all: { sx: 0.96, dx: 0.4 } },
        attack: { all: { sx: 0.98, dx: 0.6 }, head: [-6, -2, 10], bag: [-55, 3.6, -9], tail: [-14, 0, -1] },
        hurt: { all: { lean: -0.12, sx: 0.97, sy: 0.96 }, head: [14, 2, 1], arm: [-40, 0, 0], far: [-46, 0, 0], bag: [-14, 0, 4], ear: [0, 0, 2, 1.05, 0.8] }
      },
      front: [
        { i: 'tail', b: 'tail', m: 'a', f: 'na', t: [[[43, 60, 3], [54, 66, 3], [65, 63, 2.8], [69, 54, 2.6], [66, 48, 2]]] },
        { i: 'tip', b: 'tail', m: 'c', f: 'na', t: [[[69, 53, 2.6], [66, 47, 1.8]]], g: 'tail' },
        { i: 'tail', m: 'a', f: 'h', p: [[[42, 58, 1], [51, 63], [57, 61], [59, 56.6, 1], [61.4, 58], [63.4, 53, 1], [65, 55], [68.4, 51, 1], [68, 57], [70, 60, 1], [66.6, 61], [67, 65.6, 1], [62.4, 64.6], [61, 69, 1], [57, 67], [53, 70.4, 1], [48, 67], [41, 64, 1]]] },
        { on: 'tail', m: 'c', f: 'h', p: [[[62, 57], [63.4, 52], [70, 50], [71, 61], [66, 60]]] },
        { i: 'knot2', m: 'g', f: 'a', q: [[[40, 10], [30, 5], [18, 8], [17, 13], [30, 11], [39, 15]], [[40, 11], [44, 2], [50, 4], [44, 14]]] },
        { i: 'knot2', b: 'bag', m: 'g', f: 'nh', q: [[[54, 16], [45, 5], [41, 11], [51, 18]], [[56, 17], [68, 12], [66, 5], [55, 14]]] },
        { i: 'bag', b: 'bag', m: 'g', k: 1.15, p: [[[41, 40], [42, 28], [51, 18], [59, 17], [68, 25], [70, 37], [65, 48], [53, 52], [44, 48]]] },
        { ln: [[52, 19], [46, 25]], c: 2, b: 'bag', on: 'bag' }, { ln: [[58, 19], [64, 23]], c: 2, b: 'bag', on: 'bag' },
        { i: 'knot3', b: 'bag', m: 'g', e: [[55, 16.4, 4.6, 3.4]] },
        { ln: [[54, 26], [57, 23], [61, 25], [61, 30], [57, 31], [56, 28], [58, 27]], c: 'g5', b: 'bag', on: 'bag' }, { ln: [[54, 26], [50, 24], [49, 21]], c: 'g5', b: 'bag', on: 'bag' },
        { ln: [[52, 40], [55, 36], [60, 37], [61, 42], [57, 44], [55, 41], [57, 40]], c: 'g5', b: 'bag', on: 'bag' }, { ln: [[61, 37], [65, 34], [67, 36]], c: 'g5', b: 'bag', on: 'bag' },
        { ln: [[45, 34], [47, 31], [50, 32], [50, 35], [48, 36]], c: 'g5', b: 'bag', on: 'bag' }, { ln: [[65, 24], [64, 28], [67, 30]], c: 'g5', b: 'bag', on: 'bag' },
        { i: 'legF', m: 'a', d: -0.8, f: 'a', t: [[[30, 56, 4.8], [20, 59, 4], [14, 65, 3]]], e: [[10.6, 68, 5.6, 2.6]] },
        { i: 'legF', m: 'a', d: -0.8, f: 'nh', t: [[[31, 55, 4.4], [25, 60, 3.6], [23, 66, 2.8]]], e: [[19.5, 68, 5, 2.5]] },
        { i: 'armF', b: 'far', m: 'a', d: -0.7, f: 'nh', t: [[[27, 42, 3.4], [18, 46, 3], [13, 42, 2.8]]] },
        { i: 'pawF', b: 'far', m: 'c', d: -0.5, f: 'nh', e: [[11.5, 43, 3.4, 3.4]] },
        { i: 'armF', m: 'a', d: -0.7, f: 'a', t: [[[22, 34, 3.6], [19, 22, 3.4], [20, 13, 3]]] }, { i: 'pawF', m: 'c', d: -0.3, f: 'a', e: [[20.4, 9.6, 4, 3.8]] },
        { i: 'arm', m: 'a', f: 'a', t: [[[36, 38, 4], [32, 24, 3.8], [31, 15, 3.4]]] }, { i: 'paw', m: 'c', f: 'a', e: [[31, 10, 4.4, 4.2]] },
        { ln: [[29, 7], [29, 10]], c: 'c1', on: 'paw', f: 'a' }, { ln: [[32, 7], [32, 10]], c: 'c1', on: 'paw', f: 'a' }, { ln: [[19, 7], [19, 9]], c: 'c1', on: 'pawF', f: 'a' }, { ln: [[22, 7], [22, 9]], c: 'c1', on: 'pawF', f: 'a' },
        { i: 'body', m: 'a', p: [[[30, 34], [41, 35], [46, 47], [43, 60], [33, 62], [25, 52], [25, 40]]] },
        { on: 'body', m: 'c', p: [[[25, 38], [32, 40], [34, 50], [31, 60], [24, 52]]] },
        { i: 'leg', m: 'a', f: 'nh', t: [[[39, 55, 6.4], [45, 61, 4.2], [42, 66, 3]]] }, { i: 'foot', m: 'c', f: 'nh', e: [[37, 68, 6, 2.6]] },
        { i: 'leg', m: 'a', f: 'a', t: [[[38, 57, 6.4], [48, 60, 4.4], [51, 66, 3.2]]] }, { i: 'foot', m: 'c', f: 'a', e: [[48, 68, 6.4, 2.6]] },
        { i: 'strap', m: 'g', f: 'nh', t: [[[45, 34, 2.4], [36, 42, 2.4], [27, 44, 2.2]]] },
        { i: 'arm', b: 'arm', m: 'a', f: 'nh', t: [[[40, 42, 3.8], [33, 50, 3.4], [25, 50, 3]]] },
        { i: 'paw', b: 'arm', m: 'c', f: 'nh', e: [[23, 51, 3.8, 3.6]] },
        { i: 'ear', b: 'head ear', g: 'head', m: 'a', p: [[[9, 22, 1], [7, 3, 1], [21, 12, 1], [20, 22, 1]], [[29, 12, 1], [42, 1, 1], [44, 22, 1], [34, 22, 1]]] },
        { i: 'earin', b: 'head ear', m: 'n', d: -0.4, nl: 1, p: [[[11, 17, 1], [9.4, 7, 1], [17, 12, 1]], [[33, 12, 1], [40, 5, 1], [41.6, 17, 1]]] },
        { i: 'head', b: 'head', m: 'a', p: [[[26, 10], [38, 14], [43, 24], [39, 34], [26, 38], [13, 35], [7, 26], [11, 15]]] },
        { i: 'towel', b: 'head', m: 't', nl: 0, p: [[[8, 21, 1], [11, 13], [25, 8], [39, 12], [45, 24], [42, 34], [34, 40], [26, 42, 1], [35, 34], [38, 24], [34, 18], [25, 16], [14, 17]]] },
        { px: ['d...d....d', '..........', '...d...d..', '..........'], c: { d: 'd3' }, at: [16, 11], b: 'head' }, { px: ['d..', '...', '..d', '...', 'd..', '...', 'd..'], c: { d: 'd3' }, at: [40, 22], b: 'head', on: 'towel' }, { px: ['d'], c: { d: 'd3' }, at: [37, 15], b: 'head' },
        { i: 'tknot', b: 'head', m: 't', p: [[[27, 40, 1], [21, 38], [17, 42, 1], [21, 45], [27, 42, 1], [31, 47, 1], [32, 41]]] },
        { on: 'head', b: 'head', m: 'c', d: 1.4, e: [[19, 32, 7.4, 4]] },
        { eye: [30, 25, 4.5, 4.5], b: 'head', slit: 1, lid: [-2, -3], look: [-0.6, 0.2] }, { eye: [15, 25, 3.5, 4.5], sd: -1, b: 'head', slit: 1, lid: [-3, -2], look: [-0.6, 0.2] },
        { px: ['nnn', '.n.'], c: { n: 'n3' }, at: [17, 28], b: 'head' },
        { ln: [[13, 31], [15, 33], [18, 31], [21, 33], [24, 31]], c: 'c0', b: 'head', f: 'n' },
        { i: 'mouth', b: 'head', m: 'm', fl: 3, nl: 1, f: 'ah', p: [[[13, 32], [18, 31], [25, 31], [22, 37], [17, 38]]] },
        { i: 'fg', b: 'head', m: 'w', fl: 5, nl: 1, f: 'a', q: [[[14, 32], [17, 31.6], [15.4, 35]], [[21, 31.6], [24, 31.6], [22.6, 35]]] }
      ],
      back: [
        { i: 'ear', m: 'a', g: 'head', p: [[[29, 22, 1], [28, 2, 1], [41, 11, 1], [40, 22, 1]], [[48, 11, 1], [61, 2, 1], [62, 21, 1], [52, 22, 1]]] },
        { i: 'head', m: 'a', p: [[[45, 9], [57, 13], [62, 23], [58, 33], [45, 37], [32, 34], [27, 24], [32, 14]]] },
        { i: 'towel', m: 't', mt: 1, k: 1.4, p: [[[28, 21, 1], [31, 13], [45, 8], [58, 12], [63, 22], [61, 31], [54, 33], [46, 38, 1], [38, 34], [30, 31]]] },
        { px: ['..d.....d.....d..', '.................', '.................', '.....d.....d.....d', '.................', '.................', '..d.....d.....d..', '.................', '.................', '.....d.....d.....d'], c: { d: 'd3' }, at: [40, 12], on: 'towel' },
        { ln: [[62, 27], [54, 29], [46, 33], [40, 31]], c: 'd3', on: 'towel' }, { ln: [[46, 9], [48, 18], [46, 28]], c: 2, on: 'towel' },
        { i: 'armR', m: 'a', d: -0.4, t: [[[54, 42, 3.4], [62, 44, 3], [66, 40, 2.8]]] }, { i: 'pawR', m: 'c', d: -0.3, e: [[67, 39, 3.2, 3.2]] },
        { i: 'legR', m: 'a', d: -0.5, t: [[[44, 56, 5], [50, 62, 3.6], [51, 66, 3]]], e: [[54, 68, 5.4, 2.5]] },
        { i: 'body', m: 'a', p: [[[36, 34], [47, 36], [52, 48], [48, 61], [36, 63], [28, 54], [29, 40]]] },
        { i: 'leg', m: 'a', t: [[[33, 57, 6], [29, 63, 4], [31, 66, 3]]] }, { i: 'foot', m: 'c', e: [[34, 68, 6, 2.6]] },
        { i: 'tail', m: 'a', t: [[[32, 60, 3.2], [20, 66, 3.2], [8, 64, 3], [3, 55, 2.6], [6, 49, 2]]] }, { i: 'tip', g: 'tail', m: 'c', t: [[[3, 54, 2.6], [6, 48, 1.8]]] },
        { i: 'strap', m: 'g', t: [[[30, 36, 2.6], [42, 34, 2.6], [54, 40, 2.4]]] },
        { i: 'knot2', m: 'g', q: [[[27, 22], [14, 17], [16, 10], [29, 19]], [[27, 20], [34, 8], [39, 13], [30, 23]]] },
        { i: 'bag', m: 'g', k: 1.1, p: [[[28, 20], [39, 25], [44, 38], [40, 52], [27, 58], [13, 54], [6, 42], [9, 28], [18, 21]]] },
        { ln: [[24, 23], [16, 28]], c: 2, on: 'bag' }, { ln: [[31, 23], [38, 30]], c: 2, on: 'bag' },
        { i: 'knot3', m: 'g', e: [[27.6, 21, 4.8, 3.4]] },
        { ln: [[18, 34], [21, 30], [26, 31], [27, 37], [22, 39], [20, 36], [23, 34]], c: 'g5', on: 'bag' }, { ln: [[18, 34], [13, 32], [12, 28]], c: 'g5', on: 'bag' },
        { ln: [[27, 50], [30, 45], [36, 46], [37, 51], [32, 53], [30, 50], [33, 49]], c: 'g5', on: 'bag' }, { ln: [[37, 47], [41, 43]], c: 'g5', on: 'bag' },
        { ln: [[33, 32], [35, 28], [39, 30], [39, 35], [35, 36]], c: 'g5', on: 'bag' }, { ln: [[12, 46], [14, 43], [18, 44], [18, 48], [15, 49]], c: 'g5', on: 'bag' }, { ln: [[18, 47], [22, 45]], c: 'g5', on: 'bag' }
      ]
    },

    /* ノンクジラ：のんき者のクジラ。陸でも平気なように、自分の水たまりごとやってくる。
       口をあけたら、のんきな顔から想像できんくらい大きい */
    r07: {
      ic: [13, 24],
      col: { a: '#3f7ad0', b: '#f4f8fc', s: '#ff9d3c', w: '#bfeafc', m: '#7a1f3c', t: '#f27a90', q: '#f79ab4' },
      bn: { tail: [60, 40], fin: [44, 56], spout: [31, 22], bod: [40, 66], star: [22, 27] },
      eye: { a: '#14306a', i: '#2f7ad8', l: '#8fd0ff' },
      pose: {
        normal: { bod: [0, -1, 0], tail: [0, -0.6, 0] },
        attack: { all: { sx: 0.95, dx: -1.2 }, bod: [5, 1, -2], tail: [-16, -2, 1], fin: [-52, 0, -1] },
        hurt: { bod: [-4, 1, 2, 1, 0.95], tail: [14, -7, 2], fin: [20, 0, 0], star: [-24, -5, -13] }
      },
      front: [
        { i: 'jet', b: 'bod spout', m: 'w', f: 'n', p: [[[28, 25, 1], [27, 15], [20, 9], [13, 12], [11, 7], [18, 3], [27, 6], [30, 10], [34, 5], [43, 4], [47, 9], [44, 13], [38, 10], [33, 16], [33, 25, 1]]] }, { i: 'drop', b: 'bod spout', m: 'w', f: 'n', e: [[8, 16, 1.6, 2], [49, 16.4, 1.6, 2]] },
        { i: 'jet', m: 'w', f: 'a', p: [[[27, 24, 1], [25, 13], [16, 6], [7, 9], [5, 4], [14, 1.4], [24, 3], [30, 8], [36, 2.4], [46, 1.4], [52, 6], [49, 10.4], [41, 7.6], [35, 13], [34, 24, 1]]] }, { i: 'drop', m: 'w', f: 'a', e: [[3.4, 13, 1.7, 2.2], [55, 13, 1.7, 2.2]] },
        { i: 'jet', b: 'bod', m: 'w', f: 'h', p: [[[29, 26, 1], [28, 21], [24, 20], [25, 17], [30, 18], [32, 20], [35, 17], [39, 18], [38, 21], [34, 22], [33, 26, 1]]] },
        { i: 'fluke', b: 'bod tail', m: 'a', k: 1.5, g: 'body', p: [[[62, 25], [55, 20.6], [45, 18.6, 1], [47, 12], [55, 10.4], [62.6, 16, 1], [65, 9], [70, 4.4, 1], [70.6, 14], [68, 25]]] },
        { i: 'body', b: 'bod', m: 'a', p: [[[4, 46], [8, 32], [19, 23], [33, 21], [46, 25], [55, 34], [59.6, 32], [61.4, 23], [68, 23], [69, 36], [65, 52], [55, 64], [38, 70], [20, 69], [7, 60]]], f: 'nh' },
        { i: 'body', b: 'bod', m: 'a', p: [[[3, 30], [9, 21], [21, 15.6], [35, 18], [47, 25], [55, 34], [59.6, 32], [61.4, 23], [68, 23], [69, 36], [65, 52], [55, 64], [38, 70], [24, 69], [14, 66], [24, 56], [36, 44], [22, 36], [9, 36]]], f: 'a' },
        { ln: [[62, 17], [64, 24]], c: 2, b: 'bod tail', on: 'fluke body' },
        { on: 'body', b: 'bod', m: 'b', f: 'nh', p: [[[0, 48], [17, 51], [32, 50.4], [44, 56], [48, 70], [20, 74], [2, 64]]] },
        { ln: [[7, 55], [22, 57], [36, 56], [43, 59]], c: 1, b: 'bod', on: 'body', f: 'nh' }, { ln: [[8, 59], [22, 61.4], [36, 60.6], [44, 63.4]], c: 1, b: 'bod', on: 'body', f: 'nh' }, { ln: [[11, 63.4], [22, 65.4], [34, 65]], c: 1, b: 'bod', on: 'body', f: 'nh' },
        { ln: [[4, 47], [15, 50], [28, 50.6], [36, 48], [40, 43]], c: 'a0', b: 'bod', on: 'body', f: 'n' },
        { i: 'mo', b: 'bod', m: 'm', fl: 3, nl: 1, f: 'h', p: [[[6, 49, 1], [16, 47], [27, 48.6, 1], [24, 55], [13, 56]]] }, { on: 'mo', b: 'bod', m: 't', fl: 3, f: 'h', e: [[18, 55, 5, 2.6]] },
        { ln: [[27, 48.6], [34, 50], [39, 53]], c: 'a0', b: 'bod', on: 'body', f: 'h' },
        { i: 'jawl', b: 'bod', m: 'b', f: 'a', p: [[[1.6, 57], [12, 61], [26, 57], [38, 45], [47, 51], [48, 64], [36, 70], [18, 71], [4, 67]]] },
        { ln: [[5, 62], [22, 64], [40, 54]], c: 1, b: 'bod', on: 'jawl', f: 'a' }, { ln: [[9, 66], [26, 67], [44, 58]], c: 1, b: 'bod', on: 'jawl', f: 'a' },
        { i: 'mouth', b: 'bod', m: 'm', nl: 1, f: 'a', p: [[[4, 34], [20, 35], [34, 39], [40, 45], [30, 55], [16, 61], [4, 58], [0.6, 46]]] },
        { on: 'mouth', b: 'bod', m: 't', f: 'a', e: [[18, 57, 14, 7, -14]] }, { ln: [[8, 58], [18, 55], [27, 52]], c: 't2', b: 'bod', on: 'mouth', f: 'a' },
        { i: 'baleen', b: 'bod', m: 'b', fl: 4, nl: 1, f: 'a', p: [[[3, 33, 1], [18, 33], [36, 38.6, 1], [33, 43.4], [24, 42], [13, 41], [5, 42, 1]]] },
        { ln: [[7.6, 33], [8, 43]], c: 'b2', b: 'bod', on: 'baleen', f: 'a' }, { ln: [[12, 33], [12, 43]], c: 'b2', b: 'bod', on: 'baleen', f: 'a' }, { ln: [[16.4, 33], [16, 43]], c: 'b2', b: 'bod', on: 'baleen', f: 'a' }, { ln: [[20.6, 33], [20, 43]], c: 'b2', b: 'bod', on: 'baleen', f: 'a' }, { ln: [[24.8, 34], [24, 44]], c: 'b2', b: 'bod', on: 'baleen', f: 'a' }, { ln: [[29, 35], [28, 44]], c: 'b2', b: 'bod', on: 'baleen', f: 'a' }, { ln: [[33, 36], [32, 45]], c: 'b2', b: 'bod', on: 'baleen', f: 'a' },
        { eye: [42.6, 39, 4.6, 5.5], b: 'bod', look: [-1, 0.9], lid: [-2.6, -1.4], f: 'nh' }, { eye: [44, 36.6, 4.6, 5.5], b: 'bod', look: [-0.8, 0.8], f: 'a' },
        { on: 'body', b: 'bod', m: 'q', fl: 3, f: 'nh', e: [[49.4, 46.4, 3.4, 1.9]] }, { on: 'body', b: 'bod', m: 'q', fl: 3, f: 'a', e: [[51.6, 43.6, 3.4, 1.9]] },
        { on: 'body', b: 'bod', d: 1, f: 'nh', e: [[33, 28, 2, 1.4], [38, 31, 1.4, 1], [55, 41, 1.8, 1.4], [59, 46, 1.3, 1]] }, { on: 'body', b: 'bod', d: 1, f: 'a', e: [[33, 23, 2, 1.4], [38, 26, 1.4, 1], [57, 41, 1.8, 1.4], [60, 46, 1.3, 1]] },
        { i: 'star', b: 'bod star', m: 's', f: 'nh', p: [[[20, 25], [22, 20.4, 1], [24, 25], [28.6, 25, 1], [25, 28], [27, 32.6, 1], [22, 30], [17.6, 33, 1], [19, 28], [15.6, 25.4, 1]]] }, { px: ['o.o', '...', 'ooo'], c: { o: 's0' }, at: [21, 26], b: 'bod star', f: 'n' }, { px: ['oo.oo'], c: { o: 's0' }, at: [20, 27], b: 'bod star', f: 'h' },
        { i: 'star', b: 'bod', m: 's', f: 'a', p: [[[20, 20], [22, 15.4, 1], [24, 20], [28.6, 20, 1], [25, 23], [27, 27.6, 1], [22, 25], [17.6, 28, 1], [19, 23], [15.6, 20.4, 1]]] }, { px: ['o.o', '...', 'ooo'], c: { o: 's0' }, at: [21, 21], b: 'bod', f: 'a' },
        { i: 'tear', b: 'bod', m: 'w', gl: 1, f: 'h', p: [[[54, 38], [57.4, 42], [56, 46], [51.6, 45.4], [51.4, 41.6]]] },
        { i: 'fin', b: 'bod fin', m: 'a', d: 0.2, p: [[[40, 54], [49, 52.6], [58, 59], [64, 68.6, 1], [54, 68], [44, 63]]] },
        /* ---- 自分の水たまり ---- */
        { i: 'wave', m: 'w', k: 1.5, f: 'n', p: [[[1.6, 72, 1], [3, 67], [8, 65.4], [13, 68], [20, 66.4], [27, 69], [36, 67.4], [44, 69.4], [52, 67], [59, 69], [64, 66.4], [68.6, 68.4], [69.6, 72, 1]]] },
        { i: 'wave', m: 'w', k: 1.5, f: 'a', p: [[[1.4, 72, 1], [2, 64], [6, 58.6, 1], [9, 65], [15, 64], [21, 68], [31, 66.4], [41, 68.6], [50, 65.6], [57, 67], [62, 60], [67.6, 53.6, 1], [67, 61], [70.6, 66], [70.6, 72, 1]]] }, { i: 'drop', m: 'w', f: 'a', e: [[63, 52, 1.5, 1.9], [69.4, 47, 1.2, 1.6]] },
        { i: 'wave', m: 'w', k: 1.5, f: 'h', p: [[[1.4, 72, 1], [4, 69], [10, 68], [16, 70], [26, 68.6], [36, 70], [46, 68.6], [56, 70], [63, 68.4], [68.6, 70], [69.6, 72, 1]]] }
      ],
      back: [
        { i: 'jet', m: 'w', p: [[[45, 28, 1], [45, 17], [39, 10], [32, 12], [30, 7], [38, 3], [45, 7], [48, 11], [52, 5], [60, 4], [64, 9], [61, 13], [55, 10], [50, 18], [50, 28, 1]]] }, { i: 'drop', m: 'w', e: [[67, 17, 1.6, 2]] },
        { i: 'body', m: 'a', p: [[[20, 68], [16, 54], [19, 41], [30, 30], [45, 25.4], [58, 29.6], [66.6, 41], [68.6, 54], [63, 66], [50, 70.6], [30, 70.6]]] },
        { on: 'body', m: 'b', p: [[[76, 46], [67, 53], [61, 61], [57, 74], [76, 74]]] }, { ln: [[68, 55], [64, 62], [62, 69]], c: 1, on: 'body' },
        { ln: [[45, 28], [40, 34], [37, 42]], c: 2, on: 'body' },
        { on: 'body', d: 1, e: [[56, 36, 2.4, 1.6], [61, 42, 1.6, 1.2], [52, 43, 1.5, 1.1]] },
        { i: 'star', m: 's', p: [[[57, 26], [59, 21.4, 1], [61, 26], [65.6, 26, 1], [62, 29], [64, 33.6, 1], [59, 31], [54.6, 34, 1], [56, 29], [52.6, 26.4, 1]]] },
        { i: 'fin', m: 'a', d: 0.25, p: [[[44, 52], [53, 50.6], [62, 57], [68, 67, 1], [58, 66.6], [48, 62]]] },
        { i: 'fluke', m: 'a', k: 1.5, g: 'body', p: [[[11, 31], [4.6, 25], [1.6, 13, 1], [9, 14.6], [14, 20.6, 1], [20, 12.6], [32, 9, 1], [28.6, 20], [21, 27], [17, 31]]] },
        { i: 'stem', m: 'a', g: 'body', t: [[[34, 64, 8.6], [22, 62, 8.4], [13, 52, 6.8], [11.4, 40, 4.8], [14, 28, 3.8]]] },
        { ln: [[14, 21], [13.6, 30], [11, 40]], c: 1, on: 'fluke stem' }, { ln: [[17, 36], [18, 45], [22, 52], [29, 55], [38, 56]], c: 'a0', on: 'stem body' }, { ln: [[10, 26], [6, 20]], c: 2, on: 'fluke' }, { ln: [[18, 25], [26, 16]], c: 2, on: 'fluke' },
        { on: 'stem', d: 1, e: [[13, 50, 1.6, 1.3], [18, 57, 1.3, 1.1], [26, 60, 1.6, 1.2]] },
        { i: 'wave', m: 'w', k: 1.5, p: [[[1.6, 72, 1], [3, 67], [8, 65.4], [13, 68], [20, 66.4], [27, 69], [36, 67.4], [44, 69.4], [52, 67], [59, 69], [64, 66.4], [68.6, 68.4], [69.6, 72, 1]]] }
      ]
    },

    /* ケラタケ：指をさしてケラケラ笑うきのこ。笑いすぎると、かさのてっぺんから胞子がふき出す。
       背中には、いっしょに笑っとる子きのこがおる */
    r08: {
      ic: [6, 28],
      col: { a: '#e2468f', s: '#ffefc0', b: '#fbeacb', r: '#ffce74', u: '#8c2f76', p: '#b9ee58', m: '#7a1240', t: '#f27a90', q: '#f5899a', o: '#ff9a3c', w: '#ffffff', v: '#9fe4ff' },
      bn: { cap: [36, 44], up: [35, 68], arm: [50, 54], far: [20, 54] },
      eye: { a: '#175a3c', i: '#37a85c', l: '#c2f584' },
      pose: {
        attack: { up: [4, 0, 0] },
        hurt: { up: [5, 1, 0], cap: [6, -5, 2, 0.98, 0.94] }
      },
      front: [
        { i: 'ftF', m: 'b', d: -0.4, e: [[26, 69, 5.6, 2.5]] }, { i: 'ft', m: 'b', e: [[43, 69, 6, 2.6]] },
        { i: 'arF', b: 'up far', m: 'b', d: -0.3, f: 'n', t: [[[21, 54, 3.2], [13, 57, 2.9], [7.6, 54.6, 2.7]], [[6.6, 54, 1.5], [2.4, 52.6, 1.2]]] },
        { i: 'arF', b: 'up far', m: 'b', d: -0.3, f: 'a', t: [[[21, 56, 3.2], [11, 55, 2.9], [5.4, 48.6, 2.8]]] },
        { i: 'arF', b: 'up far', m: 'b', d: -0.3, f: 'h', t: [[[21, 54, 3.2], [12, 54, 2.8], [9, 47, 2.8]]] },
        { i: 'body', b: 'up', m: 'b', p: [[[21, 42], [49, 42], [53, 53], [51.6, 63], [44, 68.6], [28, 68.6], [18.6, 63], [17.6, 53]]] },
        { on: 'body', b: 'up', m: 'q', fl: 3, e: [[20.4, 60.4, 2.4, 1.6], [47, 60.4, 3.2, 1.8]] },
        { eye: [40, 54.4, 4, 5], b: 'up', f: 'n' }, { eye: [26, 54.4, 3.5, 5], sd: -1, b: 'up', f: 'n' }, { eye: [40, 57, 4, 5], b: 'up', f: 'h' }, { eye: [26, 57, 3.5, 5], sd: -1, b: 'up', f: 'h' }, { eye: [40.6, 55.4, 4, 4.5], b: 'up', f: 'a' }, { eye: [26, 55.4, 3.5, 4.5], sd: -1, b: 'up', f: 'a' },
        { i: 'mo', b: 'up', m: 'm', fl: 3, nl: 1, f: 'n', p: [[[25.6, 60.4, 1], [33, 61.6], [41, 60, 1], [39, 65.6], [33, 67.4], [28, 65.8]]] }, { on: 'mo', b: 'up', m: 't', fl: 3, f: 'n', e: [[34, 67, 4.4, 2]] }, { px: ['ww'], c: { w: '#ffffff' }, at: [35, 61], b: 'up', f: 'n' },
        { i: 'mo', b: 'up', m: 'm', fl: 3, nl: 1, f: 'a', p: [[[23.4, 60, 1], [33, 61.4], [43.6, 59.6, 1], [42, 67], [33, 70], [25.6, 67]]] }, { on: 'mo', b: 'up', m: 't', fl: 3, f: 'a', e: [[34, 69.4, 6, 3]] }, { px: ['ww.....ww', 'w.......w'], c: { w: '#ffffff' }, at: [29, 61], b: 'up', f: 'a' },
        { ln: [[27, 66.4], [30, 64], [33, 66], [36, 64], [39, 66.4]], c: 'm1', b: 'up', f: 'h' },
        { i: 'tear', m: 'v', gl: 1, f: 'n', b: 'up', p: [[[19.8, 52.6], [21.8, 56.4], [19.6, 58.8], [17.4, 56.4]]] },   /* 笑いすぎの涙 */
        { i: 'tear', m: 'v', gl: 1, f: 'h', b: 'up', p: [[[14, 57], [17, 61.6], [14.4, 65], [11.4, 62]]] },
        /* ---- かさのうら・えり・かさ ---- */
        { i: 'gill', b: 'up cap', m: 'u', d: -0.2, f: 'nh', e: [[35, 42.6, 27, 5.4]] }, { ln: [[14, 40], [19, 46]], c: 'u1', b: 'up cap', on: 'gill', f: 'nh' }, { ln: [[22, 41], [26, 47.4]], c: 'u1', b: 'up cap', on: 'gill', f: 'nh' }, { ln: [[31, 42], [33, 48]], c: 'u1', b: 'up cap', on: 'gill', f: 'nh' }, { ln: [[40, 42], [39, 48]], c: 'u1', b: 'up cap', on: 'gill', f: 'nh' }, { ln: [[49, 41], [46, 47.4]], c: 'u1', b: 'up cap', on: 'gill', f: 'nh' }, { ln: [[57, 40], [52, 46]], c: 'u1', b: 'up cap', on: 'gill', f: 'nh' },
        { i: 'gill', b: 'up', m: 'u', d: -0.2, f: 'a', e: [[36, 45, 29, 5.4]] }, { ln: [[13, 42], [18, 48]], c: 'u1', b: 'up', on: 'gill', f: 'a' }, { ln: [[22, 43], [26, 50]], c: 'u1', b: 'up', on: 'gill', f: 'a' }, { ln: [[31, 44], [33, 50]], c: 'u1', b: 'up', on: 'gill', f: 'a' }, { ln: [[41, 44], [40, 50]], c: 'u1', b: 'up', on: 'gill', f: 'a' }, { ln: [[50, 43], [47, 50]], c: 'u1', b: 'up', on: 'gill', f: 'a' }, { ln: [[59, 42], [54, 48]], c: 'u1', b: 'up', on: 'gill', f: 'a' },
        { i: 'cap', b: 'up cap', m: 'a', mt: 1, f: 'nh', p: [[[2.6, 35], [7, 27], [16, 17.6], [28, 9], [40, 4], [52, 3], [61, 7], [66, 15.6, 1], [58, 13.4], [54, 17], [58, 25], [65, 32], [67, 37.4], [58, 42], [36, 44], [13, 42]]] },
        { on: 'cap', b: 'up cap', m: 's', f: 'nh', e: [[13, 34, 4.4, 4.6, 20], [33, 31, 6, 5.4], [53, 33.4, 4.6, 5.4, -14], [26, 17.6, 4.2, 3.4, -34], [43, 15.6, 4, 3.8], [22, 41.6, 3.6, 2.4], [44, 42.6, 4, 2.2], [57, 7.4, 2.6, 2]] },
        { i: 'drop', b: 'up cap', m: 'p', gl: 1, f: 'nh', p: [[[66, 17, 1], [68.6, 21.4], [66, 24.4], [63.4, 21.4]]] },
        { i: 'pf1', m: 'p', d: 0.2, f: 'a', e: [[22, 11, 6.2, 5.6]] }, { i: 'pf3', m: 'p', d: 0.2, f: 'a', e: [[59, 11.4, 6, 5.4]] }, { i: 'pf2', m: 'p', d: 0.2, f: 'a', e: [[41, 7, 7.4, 5.8]] },
        { i: 'cap', b: 'up', m: 'a', mt: 1, f: 'a', p: [[[1.6, 40], [5, 31.6], [15, 24.6], [28, 20.4], [33.6, 13.4, 1], [46, 12.6, 1], [51, 19], [60, 24], [67, 32], [68.4, 39.6], [60, 45.4], [36, 47], [11, 45.6]]] },
        { i: 'hole', b: 'up', m: 'u', fl: 1, nl: 1, f: 'a', e: [[39.8, 13.4, 5.4, 1.7]] },
        { on: 'cap', b: 'up', m: 's', f: 'a', e: [[12, 36, 4.6, 5, 20], [33, 33, 6.4, 5.8], [55, 34, 5, 5.4, -14], [23, 25.6, 4, 2.8, -20], [46, 22.6, 4, 3.6], [22, 44.6, 3.8, 2.4], [45, 45.4, 4.2, 2.2], [64.6, 40, 2.4, 3]] },
        { px: ['o..o', '....', 'oooo', '.oo.'], c: { o: 'p0' }, at: [19, 9], f: 'a' }, { px: ['o..o', '....', 'oooo', '.oo.'], c: { o: 'p0' }, at: [57, 9], f: 'a' }, { px: ['o...o', '.....', 'ooooo', '.ooo.'], c: { o: 'p0' }, at: [38, 5], f: 'a' },
        { i: 'sp', m: 'p', nl: 1, f: 'a', e: [[8, 16, 2.4, 2.2], [3.4, 25, 1.5, 1.5], [11, 5, 1.6, 1.5], [67, 22, 1.8, 1.8], [30, 2.6, 1.4, 1.3], [52, 3, 1.5, 1.4], [68, 4, 1.4, 1.4], [2.6, 60, 1.4, 1.4]] },
        { i: 'ruf', b: 'up', m: 'r', f: 'nh', p: [[[18, 44], [34, 47], [51, 43.4], [53.6, 49.6, 1], [48.4, 47.6], [45, 52, 1], [40, 48.6], [34, 52.4, 1], [29, 48.8], [23.4, 51.6, 1], [21, 47.6], [15.6, 49, 1]]] }, { i: 'ruf', b: 'up', m: 'r', f: 'a', p: [[[18, 47.6], [34, 50], [51, 47], [54, 52, 1], [48.4, 50.4], [45, 53.6, 1], [40, 51], [34, 54, 1], [29, 51], [23.4, 53.4, 1], [21, 50], [15, 52, 1]]] },
        { i: 'arN', b: 'up arm', m: 'b', f: 'n', t: [[[50, 54, 3.3], [55, 61, 3], [48, 64.6, 2.8]]] }, { i: 'arN', b: 'up arm', m: 'b', f: 'a', t: [[[50, 56, 3.3], [60, 56, 3], [65, 49, 2.9]]] }, { i: 'arN', b: 'up arm', m: 'b', f: 'h', t: [[[50, 55, 3.3], [58, 53, 3], [57, 45.6, 2.9]]] }
      ],
      back: [
        { i: 'ftF', m: 'b', d: -0.4, e: [[46, 69, 5.6, 2.5]] }, { i: 'ft', m: 'b', e: [[29, 69, 6, 2.6]] },
        { i: 'arF', m: 'b', d: -0.3, t: [[[51, 54, 3.2], [59, 57, 2.9], [63.6, 54.6, 2.7]], [[65, 54, 1.5], [68.6, 52.6, 1.2]]] },
        { i: 'body', m: 'b', p: [[[23, 42], [51, 42], [54.4, 53], [53, 63], [44, 68.6], [28, 68.6], [20.4, 63], [19, 53]]] }, { ln: [[27, 52], [25.6, 63]], c: 2, on: 'body' }, { ln: [[33, 53], [32.6, 58]], c: 2, on: 'body' }, { ln: [[47, 51], [48.4, 60]], c: 2, on: 'body' }, { ln: [[42, 62], [42.6, 67]], c: 2, on: 'body' },
        { i: 'gill', m: 'u', d: -0.2, e: [[37, 42.6, 27, 5.4]] }, { ln: [[15, 40], [20, 46]], c: 'u1', on: 'gill' }, { ln: [[23, 41], [26, 47.4]], c: 'u1', on: 'gill' }, { ln: [[32, 42], [33, 48]], c: 'u1', on: 'gill' }, { ln: [[41, 42], [41, 48]], c: 'u1', on: 'gill' }, { ln: [[50, 41], [48, 47.4]], c: 'u1', on: 'gill' }, { ln: [[58, 40], [53, 46]], c: 'u1', on: 'gill' },
        { i: 'cap', m: 'a', mt: 1, p: [[[69.4, 35], [65, 27], [56, 17.6], [44, 9], [32, 4], [20, 3], [11, 7], [6, 15.6, 1], [14, 13.4], [18, 17], [14, 25], [7, 32], [5, 37.4], [14, 42], [36, 44], [59, 42]]] },
        { on: 'cap', m: 's', e: [[57, 33, 4.6, 5, -20], [38, 28, 6.4, 5.8], [19, 34, 4.8, 5.2, 14], [46, 15.6, 4.2, 3.4, 34], [29, 14.6, 4, 3.8], [49, 42, 3.8, 2.4], [28, 42.4, 4, 2.2], [15, 7.4, 2.6, 2]] },
        { i: 'drop', m: 'p', gl: 1, p: [[[6, 17, 1], [8.6, 21.4], [6, 24.4], [3.4, 21.4]]] },
        { i: 'ruf', m: 'r', p: [[[20, 44], [37, 47], [53, 43.4], [56, 49.6, 1], [52.6, 48], [51, 52, 1], [47.4, 48.6], [45, 53, 1], [41.4, 49], [38, 54, 1], [34.6, 49], [31, 53, 1], [28, 48.6], [24.6, 52, 1], [22, 48], [18, 49.6, 1]]] },
        { i: 'ks2', m: 'b', d: 0.3, t: [[[36, 65, 1.6], [34, 61, 1.6]]] }, { i: 'kc2', m: 'o', p: [[[29.6, 60.6], [30.6, 57], [34, 55.6], [38, 57.4], [38.6, 60.6], [34, 61.6]]] },
        { i: 'kst', m: 'b', d: 0.3, p: [[[43.6, 58], [49, 57.6], [49.6, 64], [46, 66.4], [42.4, 64.6]]] }, { i: 'kcp', m: 'o', p: [[[38, 60], [40.4, 54.6], [46, 51.6], [51.6, 53.6], [54.4, 58.4], [46.6, 61]]] }, { on: 'kcp', m: 's', e: [[43.6, 56, 1.8, 1.5], [49.6, 56.6, 1.5, 1.6]] },
        { i: 'arN', m: 'b', t: [[[21.6, 54, 3.3], [13, 57, 3], [8, 51.6, 2.8]]] }
      ]
    },

    /* カタコト：ゼンマイで動くブリキのロボット。攻撃は、くるみ割り人形みたいにあごがガコンと落ちる */
    r09: {
      ic: [10, 0],
      col: { a: '#8cc4d2', r: '#dc5a4c', y: '#ffd23a', g: '#9aa5bc', k: '#e6b04c', d: '#2c3350', w: '#f7f4e6', e: '#ff7a3a' },
      bn: { head: [36, 34], arm: [50, 41], far: [18, 42], key: [58, 44] },
      eye: { a: '#d87a1a', i: '#ffae2a', l: '#ffe07a', w: '#fff6c4', s: '#f3d88a' },
      pose: {
        normal: { all: { sx: 0.97, sy: 0.98, dy: 1 } }, back: { all: { sx: 0.96, sy: 0.98, dx: -1, dy: 1 } },
        attack: { all: { lean: 0.08, dx: -1, dy: 1, sy: 1, sx: 0.97 }, head: [-5, -2, 1], arm: [-134, -1, -1], far: [-52, 1, 4], key: [45, -3, 0] },
        hurt: { all: { lean: -0.08, sy: 0.96, dy: 1 }, head: [17, 4, -4], arm: [34, 0, 0], far: [60, 0, 0], key: [-30, -1, 0] }
      },
      front: [
        { i: 'key', b: 'key', m: 'k', gl: 1, t: [[[54, 44, 1.8], [62, 43, 1.8]]], e: [[65, 37.5, 4.6, 5.4], [65, 49, 4.6, 5.4]], cut: { e: [[65, 37.5, 1.7, 2.3], [65, 49, 1.7, 2.3]] } },
        { i: 'far', b: 'far', m: 'g', d: -0.5, t: [[[19, 42, 3], [11, 48, 2.7], [7, 42, 2.7]]] },
        { ln: [[14, 43], [16, 47]], c: 1, b: 'far', on: 'far' }, { ln: [[11, 45], [12, 50]], c: 1, b: 'far', on: 'far' }, { ln: [[6, 46], [10, 45]], c: 1, b: 'far', on: 'far' },
        { i: 'clawF', b: 'far', m: 'r', d: -0.3, p: [[[4, 41], [2, 34], [5, 28, 1], [6, 35], [9, 35], [11, 28, 1], [13, 35], [10, 41]]] },
        { i: 'legF', m: 'g', d: -0.7, q: [[[23, 57], [30, 57], [30, 65], [23, 65]]] },
        { i: 'footF', m: 'r', d: -0.6, k: 1.6, p: [[[17, 70, 1], [17, 66], [21, 63], [30, 63], [32, 66], [32, 70, 1]]] },
        { i: 'leg', m: 'g', q: [[[38, 56], [46, 56], [46, 64], [38, 64]]] }, { ln: [[38, 60], [46, 60]], c: 1, on: 'leg' },
        { i: 'foot', m: 'r', k: 1.6, p: [[[33, 70, 1], [33, 66], [38, 62], [47, 62], [50, 66], [50, 70, 1]]] },
        { i: 'spr', m: 'g', d: -0.2, t: [[[35, 40, 4], [36, 34, 4], [38, 29, 4]]], f: 'h' }, { ln: [[31, 38], [40, 36], [32, 34], [41, 32], [34, 30]], c: 1, on: 'spr', f: 'h' },
        { i: 'neck', m: 'g', d: -0.8, q: [[[29, 32], [44, 32], [44, 38], [29, 38]]], f: 'na' },
        { i: 'bside', m: 'r', d: -0.9, k: 2.4, p: [[[43, 37, 1], [54, 35], [56, 38], [56, 53], [53, 56], [43, 59, 1]]] },
        { i: 'body', m: 'r', k: 2.6, p: [[[18, 39], [21, 37], [43, 36], [46, 39], [46, 56], [43, 59], [21, 60], [18, 57]]] },
        { on: 'body', m: 'w', p: [[[21, 41], [42, 40], [43, 43], [43, 53], [41, 56], [22, 57], [21, 54]]] },
        { i: 'dial', m: 'd', fl: 3, nl: 1, e: [[28, 48, 5, 5]] }, { on: 'dial', m: 'a', fl: 4, e: [[28, 48, 3.7, 3.7]] },
        { ln: [[28, 48], [30, 45]], c: 'r3' }, { px: ['rr', 'rr'], c: { r: 'r3' }, at: [36, 44] }, { px: ['yy', 'yy'], c: { y: 'k3' }, at: [39, 44] }, { ln: [[35, 49], [41, 49]], c: 'd4' }, { ln: [[35, 52], [41, 52]], c: 'd4' },
        { i: 'ant', b: 'head', m: 'g', t: [[[38, 10, 1.2], [38, 5, 1.2]]] }, { i: 'bulb', b: 'head', m: 'e', gw: 0.9, e: [[38, 3.6, 3, 3]] },
        { i: 'hside', b: 'head', m: 'a', d: -0.9, k: 2.2, p: [[[41, 11, 1], [52, 9], [55, 12], [55, 28], [52, 31], [41, 34, 1]]] },
        { i: 'bolt', b: 'head', m: 'k', e: [[50, 20, 3, 4]] },
        { i: 'head', b: 'head', m: 'a', k: 2.4, p: [[[12, 15], [15, 12], [41, 10], [44, 13], [44, 31], [41, 34], [16, 35], [13, 32]]] },
        { i: 'ring', b: 'head', m: 'g', nl: 1, e: [[34, 20, 6.8, 6.8], [20, 21, 5.6, 5.6]] },
        { eye: [34, 20, 5.5, 5.5], b: 'head', look: [-0.8, 0.2], pp: 0.22 }, { eye: [20, 21, 4.5, 4.5], sd: -1, b: 'head', look: [-0.8, 0.2], pp: 0.24 },
        { i: 'gr', b: 'head', m: 'd', fl: 2, nl: 1, f: 'nh', q: [[[18, 28.4], [38, 27.4], [38, 32], [18, 33]]] },
        { ln: [[21, 29], [21, 32]], c: 'g4', b: 'head', on: 'gr' }, { ln: [[25, 29], [25, 32]], c: 'g4', b: 'head', on: 'gr' }, { ln: [[29, 28], [29, 32]], c: 'g4', b: 'head', on: 'gr' }, { ln: [[33, 28], [33, 31]], c: 'g4', b: 'head', on: 'gr' },
        { i: 'gr', b: 'head', m: 'd', fl: 1, nl: 1, f: 'a', q: [[[15, 28], [41, 27], [41, 41], [15, 42]]] },
        { i: 'jaw', b: 'head', m: 'a', k: 2.2, d: 0.3, f: 'a', p: [[[13, 39, 1], [17, 39.4, 1], [18, 41, 1], [38, 40, 1], [39, 38.4, 1], [43, 38, 1], [43, 44], [40, 46], [17, 47], [13, 45]]] }, { px: ['g'], c: { g: 'g1' }, at: [15, 42], b: 'head', f: 'a' }, { px: ['g'], c: { g: 'g1' }, at: [40, 41], b: 'head', f: 'a' },
        { i: 'th', b: 'head', m: 'w', fl: 4, nl: 1, f: 'a', q: [[[16, 28], [40, 27], [40, 30.6], [36, 32.4], [33, 30.6], [30, 32.8], [27, 31], [24, 33], [21, 31.2], [18, 33.2], [16, 32]], [[18, 41.4], [18, 38.6], [21, 37], [24, 39], [27, 36.8], [30, 38.6], [33, 36.4], [36, 38.4], [38, 37.4], [38, 40.4]]] },
        { i: 'arm', b: 'arm', m: 'g', t: [[[51, 41, 3.2], [60, 47, 2.9], [58, 55, 2.9]]] },
        { ln: [[55, 41], [53, 46]], c: 1, b: 'arm', on: 'arm' }, { ln: [[59, 43], [56, 48]], c: 1, b: 'arm', on: 'arm' }, { ln: [[57, 50], [63, 51]], c: 1, b: 'arm', on: 'arm' }, { ln: [[56, 53], [61, 54]], c: 1, b: 'arm', on: 'arm' },
        { i: 'claw', b: 'arm', m: 'r', p: [[[54, 56], [62, 57], [64, 63], [60, 69, 1], [59, 62], [55, 61], [53, 68, 1], [50, 61]]] }
      ],
      back: [
        { i: 'legF', m: 'g', d: -0.5, q: [[[42, 56], [50, 56], [50, 64], [42, 64]]] }, { i: 'footF', m: 'r', d: -0.5, k: 1.6, p: [[[40, 70, 1], [40, 66], [43, 63], [53, 63], [56, 66], [56, 70, 1]]] },
        { i: 'leg', m: 'g', q: [[[26, 57], [34, 57], [34, 65], [26, 65]]] }, { i: 'foot', m: 'r', k: 1.6, p: [[[21, 70, 1], [21, 66], [25, 63], [35, 63], [38, 66], [38, 70, 1]]] },
        { i: 'far', m: 'g', d: -0.4, t: [[[56, 42, 3], [64, 47, 2.7], [66, 40, 2.7]]] }, { i: 'clawF', m: 'r', d: -0.3, p: [[[63, 40], [61, 33], [63, 27, 1], [65, 34], [68, 34], [70, 27, 1], [71, 35], [69, 40]]] },
        { i: 'neck', m: 'g', d: -0.8, q: [[[30, 32], [46, 32], [46, 38], [30, 38]]] },
        { i: 'bside', m: 'r', d: -0.9, k: 2.4, p: [[[48, 37, 1], [57, 35], [59, 38], [59, 53], [56, 56], [48, 59, 1]]] },
        { i: 'body', m: 'r', k: 2.6, p: [[[21, 39], [24, 37], [48, 36], [51, 39], [51, 56], [48, 59], [24, 60], [21, 57]]] },
        { i: 'plate', m: 'g', k: 2.4, p: [[[26, 42], [45, 41], [46, 43], [46, 54], [45, 55], [27, 56], [26, 54]]] },
        { px: ['g'], c: { g: 'g1' }, at: [28, 44] }, { px: ['g'], c: { g: 'g1' }, at: [44, 43] }, { px: ['g'], c: { g: 'g1' }, at: [28, 54] }, { px: ['g'], c: { g: 'g1' }, at: [44, 53] },
        { i: 'ant', m: 'g', t: [[[32, 10, 1.2], [32, 5, 1.2]]] }, { i: 'bulb', m: 'e', gw: 0.9, e: [[32, 3.6, 3, 3]] },
        { i: 'hside', m: 'a', d: -0.9, k: 2.2, p: [[[48, 11, 1], [58, 9], [61, 12], [61, 28], [58, 31], [48, 34, 1]]] }, { i: 'bolt', m: 'k', e: [[55, 20, 2.6, 4]] },
        { i: 'head', m: 'a', k: 2.4, p: [[[18, 15], [21, 12], [48, 10], [51, 13], [51, 31], [48, 34], [22, 35], [19, 32]]] },
        { ln: [[22, 17], [47, 15.4]], c: 2, on: 'head' }, { ln: [[23, 30], [47, 29]], c: 2, on: 'head' },
        { i: 'vent', m: 'd', fl: 2, nl: 1, q: [[[28, 20], [41, 19], [41, 26], [28, 27]]] }, { ln: [[29, 22], [40, 21]], c: 'g3' }, { ln: [[29, 25], [40, 24]], c: 'g3' },
        { i: 'arm', m: 'g', t: [[[20, 42, 3.2], [11, 47, 2.9], [12, 55, 2.9]]] }, { ln: [[16, 41], [18, 47]], c: 1, on: 'arm' }, { ln: [[12, 43], [15, 49]], c: 1, on: 'arm' }, { ln: [[8, 51], [15, 51]], c: 1, on: 'arm' },
        { i: 'claw', m: 'r', p: [[[16, 56], [8, 57], [6, 63], [10, 69, 1], [11, 62], [15, 61], [17, 68, 1], [20, 61]]] },
        /* ゼンマイ：真正面から描くとゴーグルに見えるけん、かたむけて軸を見せる */
        { i: 'sock', m: 'd', fl: 2, nl: 1, e: [[41, 47.4, 3.6, 3.8]] }, { on: 'sock', m: 'd', fl: 1, e: [[40.6, 47.8, 2.4, 2.6]] },
        { on: 'plate', d: -1.6, p: [[[31, 44], [42, 50], [44, 57], [36, 58], [30, 54]]] },
        { i: 'shaft', m: 'k', d: -0.6, t: [[[41, 47.4, 2], [33, 49, 2.2]]] },
        { i: 'key', m: 'k', gl: 1, t: [[[30.4, 45, 2.4], [32.6, 53, 2.4]]], e: [[28.4, 40.4, 6, 6.8, -14], [34.4, 58, 6, 6.8, -14]], cut: { e: [[28, 39.6, 2.6, 3.2, -14], [34.8, 58.8, 2.6, 3.2, -14]] } }
      ]
    },

    /* キラドカリ：水晶の殻を背負ったヤドカリ。ひろった宝石をだいじに抱えとる */
    r10: {
      ic: [4, 26],
      col: { a: '#ee6a48', c: '#8fe4f2', v: '#a894f4', p: '#f58fd0', r: '#6c6a94', l: '#d9d0f8', d: '#2e2650', w: '#fff6e6', m: '#7a1f2c', b: '#ffdcae', q: '#f7909a', t: '#f27a80', z: '#8fd6ff' },
      bn: { eyeN: [31, 50], eyeF: [19, 50], shell: [48, 60], face: [24, 66] },
      eye: { a: '#1a3a5a', i: '#2f8ab0', l: '#7ad8ea' },
      pose: {
        attack: { shell: [-2, 1, 1, 1, 0.97], eyeN: [-6, 0, 0], eyeF: [-8, 0, 0], face: [-4, 0, 0] },
        hurt: { shell: [5, -2, 1, 0.98, 0.97] }
      },
      front: [
        { i: 'c1', b: 'shell', m: 'v', cr: [58, 47, 14, 4.2, 44] }, { i: 'c2', b: 'shell', m: 'c', cr: [54, 46, 34, 5.8, 20] }, { i: 'c3', b: 'shell', m: 'v', cr: [38, 45, 28, 5.2, -18] },
        { i: 'c4', b: 'shell', m: 'c', cr: [47, 46, 44, 7, 1] },
        { i: 'rock', b: 'shell', m: 'r', k: 1.4, p: [[[24, 50], [31, 40], [44, 40], [56, 38], [66, 46], [69, 57], [64, 66], [44, 68], [28, 66]]] },
        { i: 'c5', b: 'shell', m: 'p', cr: [45, 50, 15, 3.6, -6] }, { i: 'c6', b: 'shell', m: 'c', cr: [60, 54, 14, 3.8, 34] }, { i: 'c7', b: 'shell', m: 'v', cr: [53, 53, 17, 4.2, 12] },
        { on: 'rock', b: 'shell', d: 1, e: [[60, 45, 3, 1.8]] }, { ln: [[58, 58], [64, 55]], c: 1, b: 'shell', on: 'rock' },
        /* 殻の口：めのうみたいな白い輪と、暗い穴 */
        { i: 'rim', b: 'shell', m: 'l', k: 1.2, f: 'na', e: [[34.6, 57, 12.8, 13.6]] }, { i: 'hole', b: 'shell', m: 'd', fl: 3, nl: 1, f: 'na', e: [[33.6, 57.8, 10.6, 11.4]] }, { i: 'rim', b: 'shell', m: 'l', k: 1.2, f: 'h', e: [[29, 56, 14.4, 14.4]] }, { i: 'hole', b: 'shell', m: 'd', fl: 3, nl: 1, f: 'h', e: [[28.4, 56.8, 12, 12]] },
        /* 歩く足。ひざを高く */
        { i: 'l3', m: 'a', d: -0.5, t: [[[58, 63, 2.8], [63, 58, 2.5], [67.6, 64, 2], [68, 70, 1.1]]] }, { i: 'l2', m: 'a', d: -0.2, t: [[[50, 63, 3], [55, 58, 2.7], [59, 64, 2.2], [59.4, 70, 1.2]]] }, { i: 'l1', m: 'a', t: [[[41, 64, 3.2], [46, 58, 2.9], [50, 64, 2.4], [50, 70, 1.3]]] },
        { on: 'l1', m: 'b', e: [[50, 65.4, 3.4, 1.2]] }, { on: 'l2', m: 'b', e: [[59, 65.4, 3.4, 1.2]] }, { on: 'l3', m: 'b', e: [[67.6, 65.4, 3.4, 1.2]] },
        /* 攻撃の大きいはさみ：頭の上まで振りかぶる */
        { i: 'ca', m: 'a', d: -0.2, f: 'a', t: [[[15, 64, 3], [6, 59, 3], [5, 48, 2.8], [9, 38, 2.8], [13, 32, 2.8]]] },
        { i: 'claw', m: 'a', gl: 1, f: 'a', p: [[[16, 35], [23, 28], [25, 17], [20, 7], [10, 1, 1], [13.6, 9], [13, 16.4, 1], [8, 13], [1, 13.4, 1], [2, 23], [8, 32]]] },
        { on: 'claw', m: 'w', f: 'a', p: [[[8, 0], [17, 2], [16, 8.6], [11, 8]], [[0, 11], [7, 11.6], [6, 17.4], [0, 19]]] },
        { i: 'chip', m: 'c', cr: [13, 28.4, 8, 2.4, 14], f: 'a' },
        /* 顔 */
        { i: 'stF', b: 'eyeF face', m: 'a', d: -0.3, f: 'na', t: [[[20, 53, 2.2], [18.6, 43, 2]]] }, { i: 'ebF', b: 'eyeF face', m: 'a', f: 'na', e: [[18, 39, 4.8, 5.6]] },
        { i: 'body', b: 'face', m: 'a', f: 'na', p: [[[10, 60], [14, 52], [23, 49], [32, 50.6], [37, 58], [35, 67], [24, 70.4], [13, 68]]] },
        { on: 'body', b: 'face', m: 'b', f: 'na', p: [[[9, 60], [13, 56.4], [18, 57], [23, 55.4], [29, 56.6], [35, 56], [39, 60], [36, 72], [12, 72]]] },
        { i: 'st', b: 'eyeN face', m: 'a', f: 'na', t: [[[29, 53, 2.4], [31, 43, 2.2]]] }, { i: 'eb', b: 'eyeN face', m: 'a', f: 'na', e: [[31.5, 38, 5.8, 6.6]] },
        { eye: [31, 38, 4.5, 5.5], b: 'eyeN face', f: 'na' }, { eye: [17.4, 39, 3.5, 4.5], sd: -1, b: 'eyeF face', f: 'na' },
        { on: 'body', b: 'face', m: 'q', f: 'na', fl: 3, e: [[15, 63, 2.2, 1.5], [31.6, 62, 2.4, 1.5]] },
        { ln: [[19, 60, 1], [21, 62.4], [23.4, 60.6, 1], [25.6, 62.4], [28, 60, 1]], c: 'm1', b: 'face', f: 'n' },
        { i: 'mouth', b: 'face', m: 'm', fl: 2, nl: 1, f: 'a', p: [[[17.6, 58.6, 1], [23, 60], [30, 58, 1], [28.6, 65], [23, 67.4], [19, 65]]] }, { on: 'mouth', b: 'face', m: 't', fl: 3, f: 'a', e: [[23.8, 66.6, 3.6, 2]] },
        /* 抱えた宝石と小さいはさみ */
        { i: 'gem', m: 'p', fl: 4, f: 'na', q: [[[32, 56], [35, 52.6], [43, 52.6], [46, 56], [39, 64]]] }, { i: 'gem2', g: 'gem', m: 'p', fl: 5, nl: 1, f: 'na', q: [[[35, 52.6], [43, 52.6], [41.4, 55.4], [36.6, 55.4]]] }, { i: 'gem3', g: 'gem', m: 'p', fl: 3, nl: 1, f: 'na', q: [[[41.6, 56], [46, 56], [39, 64]]] },
        { i: 'arm', m: 'a', f: 'na', t: [[[31, 67, 2.8], [36, 68, 2.8], [39, 67, 2.6]]] }, { i: 'cs', g: 'arm', m: 'a', f: 'na', p: [[[36, 70.6], [33.4, 65], [33.6, 59.4, 1], [36.8, 62], [39, 64.6], [42, 62], [45, 59.4, 1], [45, 65], [42, 70.6]]] },
        /* 大きいはさみ：ふつうは立ててにらみをきかす */
        { i: 'ca', m: 'a', d: -0.2, f: 'n', t: [[[14, 66, 2.8], [7.4, 66, 2.7], [6, 59, 2.6]]] },
        { i: 'claw', m: 'a', gl: 1, f: 'n', p: [[[4.4, 59], [1.4, 53], [1, 45], [2.4, 38], [6, 32.6, 1], [6.4, 39], [8, 44.4, 1], [10, 40], [10.6, 35, 1], [13.6, 41], [13.8, 50], [11, 57]]] },
        { on: 'claw', m: 'w', f: 'n', p: [[[0, 38], [6, 30], [7, 37], [4, 40]], [[9, 33], [14, 35], [14.4, 40.6], [9.4, 40]]] },
        { i: 'chip', m: 'c', cr: [6.6, 55, 7, 2.2, 8], f: 'n' },
        /* 被弾：殻の奥へ引っこんで、大きいはさみでふた。宝石は落とした */
        { ln: [[20, 48], [23, 50, 1], [20, 52]], c: 'w3', f: 'h' }, { ln: [[34, 47], [30, 49.4, 1], [34, 52]], c: 'w3', f: 'h' },
        { i: 'claw', m: 'a', gl: 1, f: 'h', p: [[[37, 71], [39, 64], [36, 57], [28.6, 53, 1], [29, 58], [26.4, 61, 1], [23.4, 58], [21.6, 53.6, 1], [15, 58], [14, 65], [17, 71]]] },
        { on: 'claw', m: 'w', f: 'h', p: [[[27, 51], [36, 53], [34, 58.6], [27.4, 57.4]], [[22.6, 51], [23.4, 57.4], [16, 60], [14, 56]]] },
        { i: 'chip', m: 'c', cr: [27, 69, 7, 2.2, 8], f: 'h' },
        { i: 'gem', m: 'p', fl: 4, f: 'h', q: [[[2, 65], [5, 62], [11, 62], [14, 65], [8, 71.4]]] }, { i: 'gem2', g: 'gem', m: 'p', fl: 5, nl: 1, f: 'h', q: [[[5, 62], [11, 62], [9.6, 64.6], [6.4, 64.6]]] }, { i: 'gem3', g: 'gem', m: 'p', fl: 3, nl: 1, f: 'h', q: [[[10, 65], [14, 65], [8.4, 71]]] },
        { i: 'sw', m: 'z', fl: 4, f: 'h', p: [[[14, 33, 1], [17, 38], [14, 41], [11, 38]], [[24, 27, 1], [26.4, 31], [24, 33.6], [21.6, 31]]] }
      ],
      back: [
        { i: 'ca', m: 'a', d: -0.3, t: [[[56, 61, 2.8], [63, 63, 2.7], [65, 57, 2.6]]] },
        { i: 'claw', m: 'a', gl: 1, d: -0.1, p: [[[66.6, 58], [69.6, 52], [70, 44], [68.6, 37], [65, 31.6, 1], [64.6, 38], [63, 43.4, 1], [61, 39], [60.4, 34, 1], [57.4, 40], [57.2, 49], [60, 56]]] },
        { on: 'claw', m: 'w', p: [[[71, 37], [65, 29], [64, 36], [67, 39]], [[62, 32], [57, 34], [56.6, 39.6], [61.6, 39]]] },
        { i: 'l3', m: 'a', d: -0.4, t: [[[52, 62, 3], [58, 59, 2.6], [62, 65, 2], [62.6, 70, 1.2]]] }, { on: 'l3', m: 'b', e: [[62, 66, 3.4, 1.1]] },
        { i: 'c1', m: 'v', cr: [16, 47, 18, 4.8, -44] }, { i: 'c2', m: 'c', cr: [22, 46, 36, 6.4, -22] }, { i: 'c3', m: 'v', cr: [43, 46, 29, 5.4, 20] }, { i: 'c4', m: 'c', cr: [32, 47, 45, 7.4, 0] },
        { i: 'rock', m: 'r', k: 1.4, p: [[[5, 54], [12, 43], [24, 40], [38, 41], [50, 43], [56, 52], [53, 63], [35, 69], [13, 66]]] },
        { i: 'c5', m: 'p', cr: [27, 57, 21, 4.6, -8] }, { i: 'c6', m: 'c', cr: [43, 57, 19, 4.4, 20] }, { i: 'c7', m: 'v', cr: [15, 58, 18, 4.2, -30] }, { i: 'c8', m: 'v', cr: [35, 62, 13, 3.6, 8] },
        { on: 'rock', d: 1, e: [[12, 56, 3, 2], [49, 52, 2.4, 1.6]] }, { ln: [[18, 63], [26, 64], [30, 61]], c: 1, on: 'rock' }, { ln: [[41, 63], [47, 61]], c: 1, on: 'rock' },
        { i: 'l1', m: 'a', t: [[[14, 63, 3.2], [8, 59, 2.8], [4, 65, 2.2], [3.6, 70, 1.2]]] }, { i: 'l2', m: 'a', t: [[[24, 66, 3], [18, 62, 2.7], [14.6, 67, 2.1], [14, 70, 1.3]]] }, { i: 'l4', m: 'a', d: -0.2, t: [[[42, 66, 3], [48, 62, 2.7], [51.4, 67, 2.1], [52, 70, 1.3]]] },
        { on: 'l1', m: 'b', e: [[4, 66, 3.4, 1.2]] }, { on: 'l2', m: 'b', e: [[14.6, 67, 3.4, 1.1]] }, { on: 'l4', m: 'b', e: [[51.4, 67, 3.4, 1.1]] }
      ]
    },

    /* ガラリュウ：砂漠の竜。しっぽの先のガラガラを鳴らして「ここはおれの場所」と知らせる。
       とぐろから胸を張って立ちあがり、舌をぺろぺろ出す。攻撃だけ、えりのひれを全開にして大口でおそいかかる */
    r11: {
      ic: [2, 1],
      col: { a: '#e9ad45', b: '#fff0c8', f: '#2fb3a8', d: '#a4502c', h: '#fff6dc', m: '#7a1530', t: '#f4607a', s: '#f6d9a0', r: '#d8452f', w: '#ffe9b0' },
      bn: { neck: [40, 56], head: [36, 28], tail: [58, 60], frill: [38, 26], arm: [41, 45], arf: [27, 45], jaw: [34, 27] },
      eye: { a: '#8a2414', i: '#f0702a', l: '#ffd060', w: '#fff6d4', s: '#e6cf9a' },
      pose: {
        attack: { all: { dy: 0 } },
        hurt: { all: { sx: 0.98 }, neck: [8, 0, 1], head: [13, -2, 1], frill: [8, -1, 3, 0.92, 0.86] }
      },
      front: [
        /* ---- しっぽとガラガラ（いちばん奥） ---- */
        { i: 'tail', m: 'a', d: -0.3, f: 'n', t: [[[52, 62, 6], [63, 58, 4.8], [66.6, 48, 3.6], [64, 38, 2.8]]] },
        { i: 'g1', m: 's', f: 'n', e: [[63.4, 36, 4.2, 2.9, -10]] }, { i: 'g2', m: 'r', f: 'n', e: [[62.4, 31.4, 3.9, 2.8, -10]] }, { i: 'g3', m: 's', f: 'n', e: [[61.2, 27, 3.4, 2.6, -12]] }, { i: 'g4', m: 'r', f: 'n', e: [[60, 23, 2.9, 2.4, -12]] }, { i: 'g5', m: 's', f: 'n', e: [[58.8, 19.4, 2.2, 2.2, -14]] },
        { i: 'tail', m: 'a', d: -0.3, f: 'a', t: [[[52, 62, 6], [64, 58, 4.8], [67, 46, 3.8], [66, 33, 3]]] },
        { i: 'g1', m: 's', f: 'a', e: [[65.4, 30.6, 4.2, 2.9, -8]] }, { i: 'g2', m: 'r', f: 'a', e: [[64.6, 26, 3.9, 2.8, -10]] }, { i: 'g3', m: 's', f: 'a', e: [[63.4, 21.6, 3.4, 2.6, -14]] }, { i: 'g4', m: 'r', f: 'a', e: [[62, 17.6, 2.9, 2.4, -16]] }, { i: 'g5', m: 's', f: 'a', e: [[60.4, 14.2, 2.3, 2.2, -20]] },
        { i: 'tail', m: 'a', d: -0.3, f: 'h', t: [[[52, 60, 6], [62, 54, 4.6], [68, 56, 3.2], [68, 62, 2.4]]] },
        /* ---- えりのひれ ---- */
        { i: 'frill', b: 'neck head frill', m: 'f', k: 1.5, f: 'nh', p: [[[30, 12, 1], [37, 4, 1], [42, 9], [52, 7, 1], [50.4, 15], [59, 19.6, 1], [52.6, 25], [55.6, 34, 1], [49, 35], [48.4, 45, 1], [40, 42], [34, 32, 1]]] },
        { ln: [[36, 20], [38, 7]], c: 1, b: 'neck head frill', on: 'frill', f: 'nh' }, { ln: [[38, 21], [50, 9]], c: 1, b: 'neck head frill', on: 'frill', f: 'nh' }, { ln: [[38, 24], [56, 20]], c: 1, b: 'neck head frill', on: 'frill', f: 'nh' }, { ln: [[38, 27], [54, 33]], c: 1, b: 'neck head frill', on: 'frill', f: 'nh' }, { ln: [[37, 29], [47, 43]], c: 1, b: 'neck head frill', on: 'frill', f: 'nh' },
        { i: 'frill', m: 'f', k: 1.5, f: 'a', p: [[[24, 9, 1], [28, 1.4, 1], [34, 6], [43, 1.4, 1], [45, 8.6], [56, 7, 1], [53.4, 15.6], [62, 21, 1], [55, 26.4], [59, 36, 1], [51, 37], [50.4, 48, 1], [42, 44], [34, 32, 1]]] },
        { ln: [[33, 18], [29, 4]], c: 1, on: 'frill', f: 'a' }, { ln: [[36, 18], [43, 4]], c: 1, on: 'frill', f: 'a' }, { ln: [[38, 20], [54, 9]], c: 1, on: 'frill', f: 'a' }, { ln: [[38, 23], [59, 21]], c: 1, on: 'frill', f: 'a' }, { ln: [[38, 26], [57, 35]], c: 1, on: 'frill', f: 'a' }, { ln: [[37, 29], [49.6, 46]], c: 1, on: 'frill', f: 'a' },
        /* ---- とぐろの奥側 → 胸 → とぐろの手前 ---- */
        { i: 'cb', m: 'a', d: -0.8, t: [[[13, 60, 7], [24, 54.6, 7], [44, 54, 7.4], [58, 59, 7.4]]] },
        { i: 'arf', b: 'neck arf', m: 'a', d: -0.5, f: 'n', t: [[[27, 45, 3.4], [18, 49.6, 3.1], [11.6, 46, 2.8]]] }, { i: 'cwf', b: 'neck arf', m: 'h', nl: 1, f: 'n', t: [[[10, 44.4, 1.4], [6.6, 43, 0.7]], [[11, 43.6, 1.4], [9.4, 39.8, 0.7]], [[13, 43.6, 1.4], [13.4, 39.6, 0.7]]] },
        { i: 'arf', m: 'a', d: -0.5, f: 'a', t: [[[26, 48, 3.6], [15, 55, 3.3], [7.4, 52.4, 3]]] }, { i: 'cwf', m: 'h', nl: 1, f: 'a', t: [[[6, 50.6, 1.6], [1.8, 48.6, 0.7]], [[7, 50, 1.6], [6, 45.6, 0.7]], [[9, 50, 1.6], [10.6, 45.8, 0.7]]] },
        { i: 'arf', b: 'neck arf', m: 'a', d: -0.5, f: 'h', t: [[[28, 45, 3.4], [19, 43, 3.1], [14, 36, 2.8]]] }, { i: 'cwf', b: 'neck arf', m: 'h', nl: 1, f: 'h', t: [[[12.6, 34.6, 1.4], [9.4, 33, 0.7]], [[13.6, 33.8, 1.4], [12.4, 30, 0.7]], [[15.4, 34, 1.4], [16.4, 30.4, 0.7]]] },
        { i: 'body', b: 'neck', m: 'a', f: 'nh', p: [[[25, 62], [21, 52], [22, 43], [27, 35], [28, 27], [42, 24], [47, 33], [50, 45], [52, 62]]] },
        { on: 'body', b: 'neck', m: 'b', f: 'nh', p: [[[18, 64], [18, 50], [20, 42], [25, 34], [26, 26], [35, 27], [35, 36], [33, 45], [33, 54], [35, 64]]] },
        { ln: [[20, 57], [34, 58]], c: 2, b: 'neck', on: 'body', f: 'nh' }, { ln: [[20, 52], [33, 53]], c: 2, b: 'neck', on: 'body', f: 'nh' }, { ln: [[20, 47], [33, 48]], c: 2, b: 'neck', on: 'body', f: 'nh' }, { ln: [[21, 42], [34, 43]], c: 2, b: 'neck', on: 'body', f: 'nh' }, { ln: [[24, 37], [35, 38]], c: 2, b: 'neck', on: 'body', f: 'nh' },
        { on: 'body', b: 'neck', m: 'd', f: 'nh', p: [[[43, 36, 1], [48, 33, 1], [50, 41, 1], [46, 43, 1]], [[46, 48, 1], [51, 45, 1], [54, 53, 1], [48, 56, 1]]] },
        { i: 'body', m: 'a', f: 'a', p: [[[26, 63], [21, 54], [20, 44], [24, 35], [30, 26], [43, 24], [49, 34], [52, 47], [53, 63]]] },
        { on: 'body', m: 'b', f: 'a', p: [[[18, 66], [17, 52], [17, 43], [21, 34], [28, 26], [36, 27], [35, 38], [33, 47], [34, 56], [36, 66]]] },
        { ln: [[20, 59], [35, 60]], c: 2, on: 'body', f: 'a' }, { ln: [[19, 54], [34, 55]], c: 2, on: 'body', f: 'a' }, { ln: [[18, 49], [34, 50]], c: 2, on: 'body', f: 'a' },
        { on: 'body', m: 'd', f: 'a', p: [[[45, 36, 1], [50, 33, 1], [52, 42, 1], [48, 44, 1]], [[48, 49, 1], [53, 46, 1], [55, 54, 1], [50, 57, 1]]] },
        { i: 'cf', m: 'a', t: [[[11.4, 60.6, 7], [22, 64.2, 6.9], [38, 65, 6.6], [54, 64, 7], [61, 59, 7]]] },
        { on: 'cf', m: 'd', p: [[[14, 58, 1], [21, 55, 1], [26, 60, 1], [20, 64, 1]], [[32, 61, 1], [39, 56, 1], [45, 61, 1], [39, 65, 1]], [[51, 60, 1], [57, 54, 1], [63, 57, 1], [58, 63, 1]]] },
        { ln: [[6, 65], [22, 69.6], [40, 70.4], [56, 69], [67, 63]], c: 'b2', w: 2, on: 'cf' },
        { i: 'g1', m: 's', f: 'h', e: [[66.6, 62.6, 2.6, 3.6, 24]] }, { i: 'g2', m: 'r', f: 'h', e: [[63.2, 65.4, 2.6, 3.6, 40]] }, { i: 'g3', m: 's', f: 'h', e: [[59.4, 67.4, 2.5, 3.2, 60]] }, { i: 'g4', m: 'r', f: 'h', e: [[55.6, 68.4, 2.3, 2.6, 80]] },
        /* ---- 頭（ふつう・被弾：口は閉じぎみ） ---- */
        { i: 'hnf', b: 'neck head', m: 'h', d: -0.4, f: 'nh', t: [[[21, 11, 2.6], [23, 6, 2.1], [28.6, 2.6, 1]]] },
        { i: 'head', b: 'neck head', m: 'a', f: 'nh', p: [[[13, 13], [21, 7.4], [31, 7.4], [39, 13], [41, 22], [37, 30], [27, 34], [14, 34.6], [5.4, 31.4], [2.6, 25.6], [5, 20.4], [10, 18]]] },
        { on: 'head', b: 'neck head', m: 'b', d: 1, f: 'nh', p: [[[1, 28], [10, 31], [22, 30.4], [33, 25.4], [39, 27], [33, 36], [16, 38], [2, 36]]] },
        { on: 'head', b: 'neck head', d: 1, f: 'nh', e: [[8.4, 22.6, 3.4, 1.6, -20]] },
        { eye: [27, 19.6, 4.6, 5], b: 'neck head', slit: 1, look: [-0.7, 0.3], lid: [-2.4, -4], f: 'nh' }, { eye: [14, 19, 3, 4.6], sd: -1, b: 'neck head', slit: 1, look: [-0.5, 0.3], lid: [-4, -2.6], f: 'nh' },
        { i: 'brow', b: 'neck head', m: 'd', nl: 0, f: 'nh', p: [[[19.6, 15.4, 1], [24, 11, 1], [31, 9.4], [37.4, 14, 1], [33, 15], [27, 13.8]], [[9.6, 15.6, 1], [13, 11, 1], [18, 12.4], [18.6, 15.4, 1], [14.4, 13.8]]] },
        { ln: [[4, 29], [11, 31.4], [21, 30.6], [29, 28], [34, 23.4]], c: 'd0', b: 'neck head', f: 'n' },
        { i: 'fg', b: 'neck head', m: 'h', fl: 5, nl: 1, f: 'n', q: [[[11, 31.4], [15, 31.4], [13.4, 36]], [[22.4, 30.4], [25.8, 29.4], [25, 34]]] },
        { px: ['nn'], c: { n: 'd0' }, at: [5, 23], b: 'neck head', f: 'nh' },
        { i: 'mo', b: 'neck head', m: 'm', fl: 3, nl: 1, f: 'h', p: [[[6, 30, 1], [14, 29], [25, 29, 1], [22, 34.6], [12, 35.6]]] }, { i: 'fg', b: 'neck head', m: 'h', fl: 5, nl: 1, f: 'h', q: [[[9, 29.4], [12.6, 29], [11, 33]], [[20, 28.8], [23.4, 28.8], [22, 32.6]]] },
        { i: 'hnn', b: 'neck head', m: 'h', f: 'nh', t: [[[33, 11, 3.2], [40, 7.4, 2.8], [48, 7, 2.1], [55, 3, 0.9]]] }, { ln: [[37, 6], [39, 11]], c: 2, b: 'neck head', on: 'hnn', f: 'nh' }, { ln: [[42, 5], [43, 10]], c: 2, b: 'neck head', on: 'hnn', f: 'nh' }, { ln: [[47, 5], [48, 9]], c: 2, b: 'neck head', on: 'hnn', f: 'nh' },
        { i: 'tng', b: 'neck head', m: 't', f: 'n', t: [[[7, 31, 1.4], [4, 34, 1.3], [4.4, 38, 1.1]], [[4.4, 38, 1], [2, 41.4, 0.7]], [[4.4, 38, 1], [7, 41.4, 0.7]]] }, { i: 'tng', b: 'neck head', m: 't', f: 'h', t: [[[15, 33, 1.8], [9, 36, 1.6], [6, 41, 1.2]], [[6, 41, 1], [3, 43, 0.7]], [[6, 41, 1], [7, 45, 0.7]]] },
        /* ---- 頭（攻撃：上あご・口の中・下あご） ---- */
        { i: 'jaw', m: 'b', d: -0.2, f: 'a', p: [[[4, 41, 1], [9, 38], [22, 39], [31, 32], [38, 27], [40, 33], [33, 43], [23, 48.6], [11, 48.6], [5, 45.6]]] },
        { i: 'mo', m: 'm', d: -0.2, f: 'a', p: [[[4, 22], [16, 23], [30, 24], [36, 29], [29, 38], [20, 42.6], [9, 42], [7, 36], [9, 30]]] },
        { i: 'tng', m: 't', nl: 1, f: 'a', t: [[[29, 33, 2.4], [20, 37, 2.4], [11, 35.4, 1.7], [4.6, 37.4, 1]]] },
        { i: 'fg', m: 'h', fl: 5, nl: 1, f: 'a', q: [[[10.4, 43], [14, 43.6], [11.6, 36.6]], [[20.6, 43], [24.4, 41.6], [21.6, 36.6]]] },
        { i: 'hnf', m: 'h', d: -0.4, f: 'a', t: [[[19, 8, 2.6], [20, 4.4, 1.9], [23, 1.6, 0.8]]] },
        { i: 'head', m: 'a', f: 'a', p: [[[12, 10], [20, 5], [31, 5.4], [39, 12], [41, 21], [38, 29], [31, 27.6], [23, 25.4], [13, 25.6], [4.6, 25], [1.6, 20], [3.4, 15.4], [8, 14]]] },
        { on: 'head', d: 1, f: 'a', e: [[7, 17.6, 3.4, 1.6, -16]] },
        { i: 'fg2', m: 'h', fl: 5, nl: 1, f: 'a', q: [[[4, 24.4], [8.6, 25.2], [6.6, 33.6]], [[17, 25], [21.6, 24.6], [19.4, 32.6]]] },
        { eye: [27, 16.4, 4.6, 5], slit: 1, look: [-0.9, 0.7], f: 'a' }, { eye: [14, 15.6, 3, 4.6], sd: -1, slit: 1, look: [-0.7, 0.7], f: 'a' },
        { i: 'brow', m: 'd', f: 'a', p: [[[19, 15.6, 1], [24, 9.4, 1], [31, 6.4], [38.4, 9, 1], [33, 11.6], [26, 13.4]], [[8.4, 11, 1], [12.4, 8, 1], [18, 11], [18.4, 15.4, 1], [13.4, 12.2]]] },
        { px: ['nn'], c: { n: 'd0' }, at: [4, 17], f: 'a' },
        { i: 'hnn', m: 'h', f: 'a', t: [[[33, 8.4, 3.2], [40, 7, 2.8], [48, 9, 2.1], [56, 8, 0.9]]] }, { ln: [[37, 4], [38, 10]], c: 2, on: 'hnn', f: 'a' }, { ln: [[42, 4], [42, 10]], c: 2, on: 'hnn', f: 'a' }, { ln: [[47, 6], [46, 11]], c: 2, on: 'hnn', f: 'a' },
        /* ---- 手前の腕 ---- */
        { i: 'arm', b: 'neck arm', m: 'a', f: 'n', t: [[[42, 45, 4], [39, 54, 3.6], [29, 54.6, 3.1]]] }, { i: 'cw', b: 'neck arm', m: 'h', f: 'n', t: [[[27, 53, 1.5], [22.6, 51.4, 0.7]], [[26.6, 55, 1.5], [21.6, 55.4, 0.7]], [[27.4, 57, 1.5], [23.4, 59.6, 0.7]]] },
        { i: 'arm', m: 'a', f: 'a', t: [[[44, 47, 4.4], [44, 57, 4], [32, 58, 3.4]]] }, { i: 'cw', m: 'h', f: 'a', t: [[[29.6, 56, 1.8], [23, 53.4, 0.8]], [[29, 58.4, 1.8], [21.4, 59, 0.8]], [[30, 60.6, 1.8], [24, 64.4, 0.8]]] },
        { i: 'arm', b: 'neck arm', m: 'a', f: 'h', t: [[[42, 45, 4], [34, 50, 3.6], [27, 44, 3.1]]] }, { i: 'cw', b: 'neck arm', m: 'h', f: 'h', t: [[[25, 42.6, 1.5], [21.4, 40, 0.7]], [[26.4, 41.6, 1.5], [25, 37, 0.7]], [[28.6, 41.8, 1.5], [29.4, 37.6, 0.7]]] }
      ],
      back: [
        { i: 'arf', m: 'a', d: -0.5, t: [[[46, 45, 3.4], [55, 49, 3.1], [61, 44.6, 2.8]]] }, { i: 'cwf', m: 'h', nl: 1, t: [[[62.4, 43, 1.4], [66, 41.6, 0.7]], [[61.6, 42.4, 1.4], [62.8, 38.4, 0.7]], [[59.8, 42.4, 1.4], [59, 38.6, 0.7]]] },
        { i: 'cb', m: 'a', d: -0.8, t: [[[60, 60, 7], [48, 54.6, 7], [28, 54, 7.4], [14, 59, 7.4]]] },
        { i: 'hnf', m: 'h', d: -0.2, t: [[[49, 10, 2.8], [55, 6, 2.2], [63, 6, 1]]] },
        { i: 'jaw', m: 'b', d: -0.3, p: [[[46, 24], [58, 22], [66.6, 23], [65.6, 29], [58, 32], [46, 32]]] },
        { i: 'head', m: 'a', p: [[[29, 14], [36, 7], [46, 6], [54, 10.4], [58, 15], [65, 17.4], [68.4, 21.4], [65, 25.4], [54, 27], [46, 32], [34, 32], [28, 23]]] },
        { on: 'head', m: 'd', p: [[[49, 8, 1], [56, 10, 1], [60, 15.4, 1], [54, 15]]] }, { px: ['nn'], c: { n: 'd0' }, at: [64, 19] },
        { i: 'body', m: 'a', p: [[[23, 62], [23, 49], [27, 39], [31, 27], [48, 27], [50, 39], [53, 49], [52, 62]]] },
        { on: 'body', m: 'd', p: [[[22, 52, 1], [28, 47, 1], [32, 54, 1], [26, 60, 1]], [[45, 53, 1], [50, 47, 1], [55, 52, 1], [50, 60, 1]]] },
        { i: 'frill', m: 'f', k: 1.5, p: [[[31, 14, 1], [22, 11], [14, 4, 1], [13.6, 13.6], [3, 16, 1], [9.6, 23.4], [4, 33, 1], [14, 33.4], [15, 43, 1], [24, 40], [30, 49, 1], [37, 42], [45, 49, 1], [49, 40], [58, 42, 1], [55, 32], [53, 24], [48, 16], [39, 19]]] },
        { ln: [[33, 21], [16, 7]], c: 1, on: 'frill' }, { ln: [[32, 23], [6, 17]], c: 1, on: 'frill' }, { ln: [[32, 25], [7, 31.6]], c: 1, on: 'frill' }, { ln: [[33, 27], [16.4, 41]], c: 1, on: 'frill' }, { ln: [[36, 28], [30.4, 46.6]], c: 1, on: 'frill' }, { ln: [[42, 28], [44.6, 46.6]], c: 1, on: 'frill' }, { ln: [[46, 26], [56, 40]], c: 1, on: 'frill' },
        { i: 'hnn', m: 'h', t: [[[33, 12, 3.2], [26, 8.4, 2.8], [18, 9.4, 2], [11, 6, 0.9]]] }, { ln: [[30, 6], [28, 12]], c: 2, on: 'hnn' }, { ln: [[25, 5], [23, 11]], c: 2, on: 'hnn' }, { ln: [[20, 7], [19, 11]], c: 2, on: 'hnn' },
        { i: 's5', m: 'h', p: [[[36, 60, 1], [32, 53, 1], [38, 50.6], [43, 54, 1], [40, 60, 1]]] }, { i: 's4', m: 'h', p: [[[36, 52, 1], [30.6, 44, 1], [38, 41], [44, 45, 1], [41, 52, 1]]] }, { i: 's3', m: 'h', p: [[[36, 43, 1], [30.6, 34, 1], [38, 31], [45, 35, 1], [41, 43, 1]]] }, { i: 's2', m: 'h', p: [[[36.4, 33, 1], [31.6, 24, 1], [38.4, 21.4], [45, 25, 1], [41.4, 33, 1]]] }, { i: 's1', m: 'h', p: [[[37.4, 23, 1], [33.6, 14.6, 1], [39.4, 12], [45, 15.6, 1], [42, 23, 1]]] },
        { i: 'cf', m: 'a', t: [[[61, 60.6, 7], [50, 64.2, 6.9], [34, 65, 6.6], [18, 64, 7], [11, 59, 7]]] },
        { on: 'cf', m: 'd', p: [[[58, 58, 1], [51, 55, 1], [46, 60, 1], [52, 64, 1]], [[40, 61, 1], [33, 56, 1], [27, 61, 1], [33, 65, 1]], [[21, 60, 1], [15, 54, 1], [9, 57, 1], [14, 63, 1]]] },
        { ln: [[66, 65], [50, 69.6], [32, 70.4], [16, 69], [5, 63]], c: 'b2', w: 2, on: 'cf' },
        { i: 'tail', m: 'a', t: [[[20, 62, 6], [10, 60, 4.8], [6, 50, 3.6], [7.4, 42, 2.8]]] },
        { i: 'g1', m: 's', e: [[7.6, 40, 4.2, 2.9, 10]] }, { i: 'g2', m: 'r', e: [[8.6, 35.4, 3.9, 2.8, 10]] }, { i: 'g3', m: 's', e: [[9.8, 31, 3.4, 2.6, 12]] }, { i: 'g4', m: 'r', e: [[11, 27, 2.9, 2.4, 12]] }, { i: 'g5', m: 's', e: [[12.2, 23.4, 2.2, 2.2, 14]] }
      ]
    },

    /* モフガ：もふもふの蛾。灯りが好きすぎて、自分でちょうちんを持ち歩いとる。
       ふだんは羽をたたんで横向き。攻撃のときだけ、目玉もようをいっぱいに広げておどかす */
    r12: {
      ic: [4, 6],
      col: { a: ['#6e3f3c', '#d09a5e', '#f3c983', '#ffe7a4', '#fff5cf', '#fffef2'], w: '#f792bf', b: '#fffaf4', s: '#6fdcc8', n: '#3b3f86', y: '#ffd24a', q: '#f58fa4', r: '#d9568c', g: '#f2b23e', o: '#f0a850', m: '#7a2444', t: '#f27a80', l: ['#8a3a12', '#e8801c', '#ffb030', '#ffd860', '#fff2a8', '#ffffff'], k: '#a8323c', z: '#fff0a0' },
      bn: { wu: [37, 45], wl: [39, 48], fu: [32, 42], ant: [31, 18], anf: [21, 19], head: [27, 38], hb: [36, 40] },
      eye: { a: '#3a2a7a', i: '#6a50c8', l: '#b8a0ff' },
      pose: {
        attack: { all: { dy: 0 }, hb: [0, 0, 0] },
        hurt: { all: { lean: -0.05, dx: -1 }, wu: [44, -6.4, 3, 0.84, 0.82], wl: [22, -4, 1, 0.86], fu: [20, 0, 4, 0.8], ant: [-44, 2, 2], anf: [-40, 1, 3], head: [8, 1, 2] }
      },
      front: [
        /* ---- ふつう・被弾：羽を背中でたたむ ---- */
        { i: 'fu', b: 'fu', m: 'w', d: -0.7, k: 1.7, f: 'nh', p: [[[31, 42, 1], [30, 28], [34, 14], [42, 5], [51, 2, 1], [52, 12], [48, 26], [40, 42, 1]]] }, { on: 'fu', b: 'fu', m: 'b', d: 0, f: 'nh', p: [[[40, 2], [53, 0], [54, 14], [49, 14], [49, 7], [41, 9]]] },
        { i: 'wl', b: 'wl', m: 'w', d: -0.3, k: 1.7, f: 'nh', p: [[[38, 46, 1], [50, 43], [62, 41], [69, 47], [68, 56], [62, 60], [65, 69, 1], [56, 65], [47, 61], [39, 55, 1]]] },
        { on: 'wl', b: 'wl', m: 'b', f: 'nh', p: [[[62, 38], [72, 46], [71, 58], [65, 61], [68, 71], [55, 67], [57, 62], [61, 64], [59, 58], [65, 55], [66, 48], [60, 44]]] },
        { on: 'wl', b: 'wl', m: 's', f: 'nh', e: [[55, 52, 3.8, 3.8]] }, { on: 'wl', b: 'wl', m: 'n', f: 'nh', e: [[55, 52, 1.8, 2]] },
        { i: 'wu', b: 'wu', m: 'w', k: 1.7, f: 'nh', p: [[[35, 46, 1], [37, 31], [44, 18], [55, 8], [68, 3, 1], [70.4, 14], [68.6, 27], [62, 38], [51, 45], [39, 49, 1]]] },
        { on: 'wu', b: 'wu', m: 'b', f: 'nh', p: [[[56, 4], [72, 0], [73, 16], [71, 30], [63, 41], [54, 47], [53, 42], [60, 36], [65, 26], [66, 14], [65, 8], [57, 11]]] },
        { on: 'wu', b: 'wu', m: 's', f: 'nh', e: [[55, 24, 6.8, 7.6, 20]] }, { on: 'wu', b: 'wu', m: 'n', f: 'nh', e: [[55, 24, 4.3, 5, 20]] }, { on: 'wu', b: 'wu', m: 'y', f: 'nh', e: [[54.6, 24, 1.9, 2.4]] }, { px: ['w'], c: { w: '#ffffff' }, at: [53, 21], b: 'wu', f: 'nh' },
        { ln: [[38, 44], [44, 32], [49, 26]], c: 2, b: 'wu', on: 'wu', f: 'nh' }, { ln: [[40, 46], [50, 39], [57, 32]], c: 2, b: 'wu', on: 'wu', f: 'nh' },
        { i: 'lf', m: 'r', d: -0.4, f: 'nh', t: [[[27, 62, 2.3], [24, 68, 2]]], e: [[22.4, 69, 3, 1.6]] }, { i: 'ln_', m: 'r', f: 'nh', t: [[[36, 63, 2.3], [36, 68, 2]]], e: [[35, 69, 3.4, 1.6]] },
        { i: 'body', m: 'a', f: 'nh', p: [[[22, 46], [36, 45], [45, 52], [50, 61], [49, 66, 1], [42, 66.6], [32, 66.4], [24, 63], [21, 54]]] },
        { on: 'body', m: 'o', f: 'nh', p: [[[37, 44], [40, 44], [36, 57], [35, 69], [31, 69], [32, 56]], [[43, 47], [46, 49], [43, 58], [42, 70], [38.6, 70], [39.4, 57]]] },
        { i: 'arm', m: 'r', f: 'nh', t: [[[31, 53, 2], [35, 57, 1.8], [31, 59.4, 1.8]]] },
        /* ---- 攻撃：正面を向いて、いっぱいに広げる ---- */
        { i: 'fl', m: 'w', d: -0.4, k: 1.7, f: 'a', p: [[[32, 44, 1], [18, 42], [6, 44], [2, 52], [6, 60], [4, 67, 1], [14, 65], [24, 60], [33, 53, 1]]] }, { on: 'fl', m: 'b', f: 'a', p: [[[8, 40], [-1, 46], [-1, 56], [3, 61], [0, 70], [16, 67], [14, 62], [8, 63], [10, 58], [6, 52], [9, 46]]] },
        { i: 'wl', m: 'w', d: -0.2, k: 1.7, f: 'a', p: [[[40, 44, 1], [54, 42], [66, 44], [70, 52], [66, 60], [68, 67, 1], [58, 65], [48, 60], [39, 53, 1]]] }, { on: 'wl', m: 'b', f: 'a', p: [[[64, 40], [73, 46], [73, 56], [69, 61], [72, 70], [56, 67], [58, 62], [64, 63], [62, 58], [66, 52], [63, 46]]] },
                { i: 'fu', m: 'w', d: -0.1, k: 1.7, f: 'a', p: [[[32, 42, 1], [27, 28], [19, 14], [4, 3, 1], [1.4, 15], [2, 28], [7, 38], [18, 44], [32, 47, 1]]] }, { on: 'fu', m: 'b', f: 'a', p: [[[7, 0], [0, 0], [-1, 30], [5, 41], [14, 46], [16, 41], [10, 35], [6, 26], [6, 14], [8, 9]]] },
        { on: 'fu', m: 's', f: 'a', e: [[15.4, 25, 7, 8, -12]] }, { on: 'fu', m: 'n', f: 'a', e: [[15.4, 25, 4.5, 5.4, -12]] }, { on: 'fu', m: 'y', f: 'a', e: [[15.4, 25, 2.1, 2.7]] }, { px: ['w'], c: { w: '#ffffff' }, at: [13, 22], f: 'a' },
        { i: 'wu', m: 'w', k: 1.7, f: 'a', p: [[[40, 42, 1], [45, 28], [53, 14], [68, 3, 1], [70.6, 15], [70, 28], [65, 38], [54, 44], [40, 47, 1]]] }, { on: 'wu', m: 'b', f: 'a', p: [[[65, 0], [72, 0], [73, 30], [67, 41], [58, 46], [56, 41], [62, 35], [66, 26], [66, 14], [64, 9]]] },
        { on: 'wu', m: 's', f: 'a', e: [[56.6, 25, 7, 8, 12]] }, { on: 'wu', m: 'n', f: 'a', e: [[56.6, 25, 4.5, 5.4, 12]] }, { on: 'wu', m: 'y', f: 'a', e: [[56.6, 25, 2.1, 2.7]] }, { px: ['w'], c: { w: '#ffffff' }, at: [54, 22], f: 'a' },
        { i: 'lf', m: 'r', d: -0.4, f: 'a', t: [[[32, 62, 2.3], [28, 68, 2]]], e: [[26.4, 69, 3, 1.6]] }, { i: 'ln_', m: 'r', f: 'a', t: [[[41, 62, 2.3], [44, 68, 2]]], e: [[43.4, 69, 3.4, 1.6]] },
        { i: 'body', m: 'a', f: 'a', p: [[[29, 44], [44, 44], [47, 53], [44, 62], [36, 66.4], [29, 62], [26, 53]]] }, { on: 'body', m: 'o', f: 'a', p: [[[20, 54], [36, 57], [52, 54], [52, 57], [36, 60], [20, 57]], [[20, 60], [36, 62.6], [52, 60], [52, 63], [36, 65.6], [20, 63]]] },
        /* ---- 頭（攻撃は b:hb で右へずらす） ---- */
        { i: 'anf', b: 'head anf', m: 'g', d: -0.3, f: 'nh', q: [[[19.5, 20], [20.9, 15.9], [20, 17.1], [19.3, 12.1], [17.7, 13.6], [15.3, 8.7], [14, 10.8], [9.9, 7.3], [9.1, 9.4], [4.7, 7.4], [4.6, 8.9], [3, 9.4], [4.1, 10.7], [3.5, 12.1], [8.3, 12.5], [7.6, 14.6], [12.3, 14.3], [10.7, 16.1], [15, 16.3], [13.2, 17.5], [17.7, 18.8], [16.4, 19.4], [21.5, 20]]] }, { ln: [[20, 19], [14, 12], [5, 10]], c: 1, b: 'head anf', on: 'anf', f: 'nh' },
        { i: 'ant', b: 'head ant', m: 'g', f: 'nh', q: [[[30, 19], [33.3, 15.3], [31.8, 16], [33.1, 10.8], [30.8, 11.7], [29.7, 5.7], [27.5, 7.5], [23.5, 2.5], [21.8, 4.4], [17, 1.2], [16.1, 2.4], [14, 2.4], [15.2, 4.2], [14.5, 5.8], [20.1, 7.6], [19.2, 10], [24.8, 11], [22.7, 12.7], [27, 13.7], [24.6, 14.3], [28.7, 16.9], [27.1, 17], [32, 19]]] }, { ln: [[30, 17], [25, 8], [16, 3]], c: 1, b: 'head ant', on: 'ant', f: 'nh' },
        { i: 'anf', m: 'g', d: -0.2, f: 'a', q: [[[31, 18.5], [34.3, 14.7], [32.8, 15.3], [34.1, 10], [31.8, 10.8], [30.8, 4.7], [28.6, 6.6], [24.7, 1.7], [23.2, 3.8], [18.7, 1.2], [18, 2.2], [16, 2.4], [17.1, 4.1], [16.3, 5.7], [21.6, 7.1], [20.6, 9.4], [25.8, 10], [23.6, 11.7], [27.9, 12.7], [25.5, 13.3], [29.6, 16.2], [28, 16.3], [33, 18.5]]] }, { ln: [[31, 17], [27, 8], [19, 3]], c: 1, on: 'anf', f: 'a' },
        { i: 'ant', m: 'g', f: 'a', q: [[[40, 18.5], [45, 16.3], [43.4, 16.2], [47.5, 13.3], [45.1, 12.7], [49.4, 11.7], [47.2, 10], [52.4, 9.4], [51.4, 7.1], [56.7, 5.7], [55.9, 4.1], [57, 2.4], [55, 2.2], [54.3, 1.2], [49.8, 3.8], [48.3, 1.7], [44.4, 6.6], [42.2, 4.7], [41.2, 10.8], [38.9, 10], [40.2, 15.3], [38.7, 14.7], [42, 18.5]]] }, { ln: [[42, 17], [46, 8], [54, 3]], c: 1, on: 'ant', f: 'a' },
        { i: 'head', b: 'head', m: 'a', f: 'nh', p: [[[22, 15.4, 1], [21.6, 11.6, 1], [26, 13.6, 1], [28, 9.6, 1], [30.6, 14, 1], [34.6, 12, 1], [35, 16.6, 1], [39.6, 21], [42, 29], [40, 36], [32, 41], [22, 41], [14, 37], [11, 29], [13.6, 21], [18, 16.6]]] },
        { on: 'head', b: 'head', m: 'q', fl: 3, f: 'nh', e: [[14.6, 35.4, 2, 1.4], [35.6, 35.4, 2.8, 1.6]] },
        { eye: [31, 29, 4.5, 6], b: 'head', ir: 3.8, iv: 5.2, pp: 0.34, f: 'nh' }, { eye: [18, 29, 3.5, 6], sd: -1, b: 'head', ir: 3, iv: 5.2, pp: 0.34, f: 'nh' },
        { ln: [[21, 36, 1], [22.6, 37.6], [24, 36.4, 1], [25.6, 37.6], [27, 36, 1]], c: 'm1', b: 'head', f: 'n' },
        { i: 'mouth', b: 'head', m: 'm', fl: 3, nl: 1, f: 'h', p: [[[19.6, 40, 1], [21, 36.6], [24, 35], [27, 36.6], [28.4, 40, 1], [24, 38.8]]] },
        { i: 'head', m: 'a', f: 'a', p: [[[32, 15, 1], [31, 11.4, 1], [35.4, 13.4, 1], [37.4, 9, 1], [39.6, 13.8, 1], [43, 11.6, 1], [42.6, 16, 1], [48.4, 21], [51, 29], [48, 37], [41, 41.4], [32, 41.4], [25, 37], [22, 29], [24.6, 21], [28.6, 17]]] },
        { on: 'head', m: 'q', fl: 3, f: 'a', e: [[25.6, 35.4, 2.2, 1.4], [47, 35.4, 2.4, 1.5]] },
        { eye: [42, 29, 4.5, 6], ir: 3.8, iv: 5.2, pp: 0.34, f: 'a' }, { eye: [30, 29, 4, 6], sd: -1, ir: 3.4, iv: 5.2, pp: 0.34, f: 'a' },
        { i: 'mouth', m: 'm', fl: 3, nl: 1, f: 'a', p: [[[31, 35, 1], [36, 36.2], [41.4, 35, 1], [40, 40], [36, 42], [32.4, 40]]] }, { on: 'mouth', m: 't', fl: 3, f: 'a', e: [[36, 41.4, 2.8, 1.5]] }, { i: 'fg', m: 'b', fl: 5, nl: 1, f: 'a', q: [[[32, 35], [34, 35.6], [33, 37.6]], [[38.4, 35.6], [40.4, 35], [39.6, 37.6]]] },
        /* ---- えりまき ---- */
        { i: 'fur', m: 'b', f: 'nh', p: [[[12, 40, 1], [14, 45], [11, 48, 1], [17, 48.6], [17, 53, 1], [22, 51], [25, 55.4, 1], [29, 51], [35, 54, 1], [36, 49], [43, 50, 1], [41, 44.6], [45, 41, 1], [38, 38], [28, 41], [18, 40.6]]] },
        { ln: [[19, 44], [21, 47]], c: 2, on: 'fur', f: 'nh' }, { ln: [[27, 45], [28, 49]], c: 2, on: 'fur', f: 'nh' }, { ln: [[35, 43], [35, 47]], c: 2, on: 'fur', f: 'nh' },
        { i: 'fur', m: 'b', f: 'a', p: [[[20, 40, 1], [23, 45], [19, 48, 1], [26, 48.6], [26, 53, 1], [32, 50.6], [36, 55.4, 1], [40, 50.6], [46, 53, 1], [46, 48.6], [53, 48, 1], [49.6, 45], [52, 40, 1], [45, 38.6], [36, 41], [27, 38.6]]] },
        { ln: [[29, 44], [31, 47]], c: 2, on: 'fur', f: 'a' }, { ln: [[36, 45], [36, 50]], c: 2, on: 'fur', f: 'a' }, { ln: [[43, 44], [42, 47]], c: 2, on: 'fur', f: 'a' },
        /* ---- ちょうちん ---- */
        { i: 'stk', m: 'o', f: 'n', t: [[[22, 57, 1], [10, 48, 0.9]]] }, { i: 'lan', m: 'l', gw: 1.1, f: 'n', p: [[[7, 52, 1], [13, 52, 1], [16, 56], [16, 60], [13, 64, 1], [7, 64, 1], [4, 60], [4, 56]]] }, { ln: [[4, 56], [16, 56]], c: 'l1', on: 'lan', f: 'n' }, { ln: [[4, 60], [16, 60]], c: 'l1', on: 'lan', f: 'n' }, { i: 'lc', m: 'k', f: 'n', q: [[[7, 50.4], [13, 50.4], [13, 52], [7, 52]], [[7, 64], [13, 64], [13, 65.4], [7, 65.4]]] },
        { i: 'arF', m: 'r', f: 'n', t: [[[25, 55, 2.1], [21, 57, 2]]] },
        { i: 'arF', m: 'r', d: -0.1, f: 'a', t: [[[28, 51, 2.3], [20, 51, 2.1], [15, 43, 2.3]], [[13.6, 41.6, 1.3], [10, 40.6, 1]], [[14.6, 41, 1.3], [13, 37.4, 1]], [[16, 41, 1.3], [17.6, 37.6, 1]]] },
        { i: 'arm', m: 'r', f: 'a', t: [[[45, 51, 2.3], [53, 51, 2.1], [58, 43, 2.3]], [[56.8, 41, 1.3], [55.4, 37.6, 1]], [[58.4, 41, 1.3], [59.8, 37.4, 1]], [[59.6, 41.6, 1.3], [63, 40.6, 1]]] },
        { i: 'arF', m: 'r', d: -0.1, f: 'h', t: [[[22, 54, 2], [16, 52, 1.9], [13, 47, 1.8]]] },
        { i: 'lan', m: 'y', d: -0.9, f: 'h', p: [[[4, 61, 1], [8, 60], [12, 61], [16, 62, 1], [16, 69, 1], [12, 70], [8, 70.4], [4, 69, 1]]] }, { ln: [[8, 60], [8, 71]], c: 'l1', on: 'lan', f: 'h' }, { ln: [[12, 60], [12, 71]], c: 'l1', on: 'lan', f: 'h' }, { ln: [[9, 63], [11, 65], [9.6, 67]], c: '#5a2a1c', on: 'lan', f: 'h' }, { i: 'lc', m: 'k', f: 'h', q: [[[2, 62], [4, 62], [4, 69], [2, 69]], [[16, 62.6], [17.6, 62.6], [17.6, 69], [16, 69]]] }
      ],
      back: [
        { i: 'stk', m: 'o', t: [[[50, 57, 1], [62, 50, 0.9]]] },
        { i: 'fl', m: 'w', d: -0.4, k: 1.7, p: [[[45, 45, 1], [57, 43], [66, 45], [69, 52], [65, 58], [67, 66, 1], [58, 63], [50, 59], [44, 54, 1]]] }, { on: 'fl', m: 'b', p: [[[64, 41], [72, 46], [72, 55], [68, 59], [71, 69], [56, 65], [58, 60], [63, 62], [61, 57], [65, 52], [62, 47]]] },
        { i: 'lan', m: 'l', gw: 1.1, p: [[[59, 53, 1], [65, 53, 1], [68, 57], [68, 61], [65, 65, 1], [59, 65, 1], [56, 61], [56, 57]]] }, { ln: [[56, 57], [68, 57]], c: 'l1', on: 'lan' }, { ln: [[56, 61], [68, 61]], c: 'l1', on: 'lan' }, { i: 'lc', m: 'k', q: [[[59, 51.4], [65, 51.4], [65, 53], [59, 53]], [[59, 65], [65, 65], [65, 66.4], [59, 66.4]]] },
        { i: 'wl', m: 'w', k: 1.7, p: [[[31, 45, 1], [18, 43], [7, 45], [3, 53], [7, 60], [5, 67, 1], [15, 65], [25, 60], [32, 54, 1]]] }, { on: 'wl', m: 'b', p: [[[9, 41], [0, 46], [0, 56], [4, 61], [1, 70], [17, 67], [15, 62], [9, 63], [11, 58], [7, 53], [10, 47]]] }, { on: 'wl', m: 's', e: [[17, 53, 3.8, 3.8]] }, { on: 'wl', m: 'n', e: [[17, 53, 1.8, 2]] },
        { i: 'lf', m: 'r', d: -0.4, t: [[[42, 62, 2.3], [44, 68, 2]]], e: [[45.6, 69, 3, 1.6]] }, { i: 'ln_', m: 'r', t: [[[33, 62, 2.3], [32, 68, 2]]], e: [[33, 69, 3.4, 1.6]] },
        { i: 'body', m: 'a', p: [[[30, 44], [46, 44], [50, 53], [47, 62], [38, 68], [30, 62], [27, 53]]] }, { on: 'body', m: 'o', p: [[[20, 53], [38, 56], [56, 53], [56, 56], [38, 59], [20, 56]], [[20, 59], [38, 61.8], [56, 59], [56, 62], [38, 64.8], [20, 62]]] },
        { i: 'ant', m: 'g', q: [[[32, 18], [34.8, 14], [33.5, 14.8], [34.2, 9.4], [32, 10.5], [30.5, 4.5], [28.4, 6.5], [24.2, 1.7], [22.7, 3.8], [17.8, 1.2], [17.1, 2.2], [15, 2.4], [16.2, 4.1], [15.6, 5.7], [21.1, 7.1], [20.3, 9.5], [25.9, 10.1], [23.9, 12], [28.3, 12.7], [26.1, 13.6], [30.4, 16], [28.8, 16.3], [34, 18]]] }, { ln: [[32, 16], [26, 8], [16, 3]], c: 1, on: 'ant' },
        { i: 'anf', m: 'g', d: -0.2, q: [[[42, 18], [47.2, 16.3], [45.6, 16], [49.9, 13.6], [47.7, 12.7], [52.1, 12], [50.1, 10.1], [55.7, 9.5], [54.9, 7.1], [60.4, 5.7], [59.8, 4.1], [61, 2.4], [58.9, 2.2], [58.2, 1.2], [53.3, 3.8], [51.8, 1.7], [47.6, 6.5], [45.5, 4.5], [44, 10.5], [41.8, 9.4], [42.5, 14.8], [41.2, 14], [44, 18]]] }, { ln: [[44, 16], [50, 8], [59, 3]], c: 1, on: 'anf' },
        { i: 'fu', m: 'w', k: 1.7, d: -0.2, p: [[[42, 42, 1], [48, 28], [56, 15], [69, 5, 1], [70.6, 16], [69, 29], [64, 38], [54, 44], [43, 47, 1]]] }, { on: 'fu', m: 'b', p: [[[65, 2], [72, 2], [73, 31], [67, 41], [58, 46], [56, 41], [62, 35], [65.4, 27], [66, 16], [64, 11]]] },
        { on: 'fu', m: 's', e: [[58, 26, 6, 7, 12]] }, { on: 'fu', m: 'n', e: [[58, 26, 3.8, 4.7, 12]] }, { on: 'fu', m: 'y', e: [[58, 26, 1.8, 2.3]] },
        { i: 'wu', m: 'w', k: 1.7, p: [[[35, 42, 1], [28, 28], [18, 14], [3, 4, 1], [1.4, 16], [2, 29], [7, 39], [19, 45], [34, 48, 1]]] }, { on: 'wu', m: 'b', p: [[[7, 1], [0, 1], [-1, 31], [5, 42], [15, 47], [17, 42], [10, 36], [6, 27], [6, 15], [8, 10]]] },
        { on: 'wu', m: 's', e: [[15.6, 26, 7, 8, -12]] }, { on: 'wu', m: 'n', e: [[15.6, 26, 4.5, 5.4, -12]] }, { on: 'wu', m: 'y', e: [[15.6, 26, 2.1, 2.7]] },
        { i: 'head', m: 'a', p: [[[42.6, 15.4, 1], [43, 11.6, 1], [39.4, 13.6, 1], [37.4, 9, 1], [35.2, 13.6, 1], [31, 11.6, 1], [31.8, 16, 1], [27, 20], [25, 27], [27, 35], [34, 40], [43, 40], [50, 35], [52, 27], [50, 20], [46, 16.6]]] }, { ln: [[33, 21], [35, 25]], c: 2, on: 'head' }, { ln: [[42, 20], [42, 24]], c: 2, on: 'head' }, { ln: [[38, 27], [39, 31]], c: 2, on: 'head' },
        { i: 'fur', m: 'b', p: [[[23, 39, 1], [26, 44], [22, 47, 1], [28, 47.6], [28, 52, 1], [34, 49.6], [38, 55, 1], [42, 49.6], [48, 52, 1], [48.4, 47.6], [55, 47, 1], [51, 44], [54, 39, 1], [47, 36], [38, 38.6], [30, 36]]] }, { ln: [[31, 42], [33, 46]], c: 2, on: 'fur' }, { ln: [[38, 43], [38, 49]], c: 2, on: 'fur' }, { ln: [[46, 42], [45, 46]], c: 2, on: 'fur' }
      ]
    },

    /* マントモリ：翼をマントのようにまとう、きざなコウモリ。
       ふだんは片翼をさっとかざして気どる。攻撃は赤い裏地を見せて、両翼いっぱいに広げる */
    r13: {
      ic: [11, 1],
      col: { a: '#9c88de', b: '#e9e0fa', k: '#503490', r: '#e2324e', w: '#fdf8ff', c: '#ffffff', m: '#5a1230', t: '#f2647c', y: '#ffc83a', n: '#3c2668', p: '#ff93a8' },
      bn: { head: [33, 38], earN: [43, 18], earF: [22, 17], wN: [44, 44], wF: [26, 44], cape: [36, 42] },
      eye: { a: '#a83a12', i: '#f58a1e', l: '#ffd23a', w: '#fffaf0', s: '#ddd2ea' },
      pose: {
        attack: { all: { sx: 0.98, dx: 0.4 }, head: [-7, -6, 5] },
        hurt: { all: { lean: -0.07, dx: 1 }, head: [11, 0, 3], earN: [44, 0, 3], earF: [-34, 0, 4] },
        back: { all: { dx: -1 } }
      },
      front: [
        /* ---- 攻撃：広げた両翼（裏地） ---- */
        { i: 'wF', m: 'r', d: -0.35, k: 1.6, f: 'a', p: [[[26, 46, 1], [14, 46], [4, 41, 1], [1.6, 56, 1], [7.6, 56.6], [8.6, 68.6, 1], [15.6, 62], [23, 69.6, 1], [31, 60, 1]]] },
        { i: 'bF', m: 'k', f: 'a', t: [[[26, 47, 2.4], [14, 47.4, 2.1], [5, 43, 1.8]]] }, { i: 'bF2', m: 'k', nl: 1, f: 'a', t: [[[5, 43, 1.3], [3, 49, 1.1], [2.4, 55, 0.8]], [[5, 43, 1.3], [8.6, 54, 1.1], [9, 67, 0.8]], [[6, 43.4, 1.3], [16, 54, 1.1], [22.6, 68, 0.8]]] },
        { i: 'thF', m: 'w', nl: 1, f: 'a', q: [[[2.6, 42.4], [6.4, 41], [2, 35.6]]] },
        { i: 'wN', m: 'r', k: 1.6, f: 'a', p: [[[37, 47, 1], [47, 33], [48.4, 9, 1], [57, 3.4], [67.6, 2.4, 1], [65, 11.6], [70.6, 20, 1], [64.6, 27.6], [70, 39, 1], [61.6, 43], [61.6, 57, 1], [53, 54], [45, 63, 1]]] },
        { ln: [[49, 11], [65, 12]], c: 1, on: 'wN', f: 'a' }, { ln: [[50, 14], [64, 27]], c: 1, on: 'wN', f: 'a' }, { ln: [[50, 18], [61, 43]], c: 1, on: 'wN', f: 'a' }, { ln: [[49, 24], [53, 54]], c: 1, on: 'wN', f: 'a' },
        { i: 'bN2', m: 'k', nl: 1, f: 'a', t: [[[48.6, 10, 1.7], [58, 5, 1.3], [66.6, 3.2, 0.8]], [[49, 11, 1.7], [60, 14, 1.3], [69.8, 19.8, 0.8]], [[49, 12, 1.7], [60, 23, 1.3], [69.2, 38, 0.8]], [[49, 13, 1.7], [57, 32, 1.3], [61, 56, 0.8]]] }, { i: 'bN', m: 'k', f: 'a', t: [[[37, 47, 3], [47, 33, 2.6], [48.6, 10, 2.2]]] },
        { i: 'thN', m: 'w', nl: 1, f: 'a', q: [[[46.6, 9], [50.4, 8.6], [46, 2.4]]] },
        /* ---- ふつう：えりと、手前にたれたマント ---- */
        { i: 'colR', b: 'cape', m: 'r', d: -0.3, f: 'nh', p: [[[40, 33, 1], [50, 29], [61, 24, 1], [60, 36], [54, 46], [40, 48, 1]]] }, { i: 'colL', b: 'cape', m: 'r', d: -0.5, f: 'nh', p: [[[24, 34, 1], [14, 31], [4.6, 27.6, 1], [7, 38], [15, 46], [28, 47, 1]]] },
        { i: 'ftF', m: 'n', d: 0.3, f: 'nh', e: [[26, 69, 4.4, 1.9]] }, { i: 'ft', m: 'n', d: 0.3, f: 'nh', e: [[39, 69, 4.8, 1.9]] },
        { i: 'body', m: 'a', f: 'nh', p: [[[27, 40], [42, 40], [46, 52], [43, 65], [34, 68], [26, 65], [23, 52]]] },
        { i: 'wN', b: 'wN', m: 'k', k: 1.2, f: 'n', p: [[[38, 42, 1], [50, 38], [57, 41], [62, 52], [70, 64, 1], [62.6, 64], [58.6, 70.4, 1], [51, 65.6], [45, 70.4, 1], [40.6, 62], [40, 52]]] },
        { on: 'wN', b: 'wN', m: 'r', f: 'n', p: [[[37, 42, 1], [42, 42, 1], [44, 54], [46, 72, 1], [38, 72, 1]]] },
        { ln: [[50, 40], [55, 52], [58, 68]], c: 1, b: 'wN', on: 'wN', f: 'n' }, { ln: [[55, 42], [61, 54], [67, 63]], c: 1, b: 'wN', on: 'wN', f: 'n' },
        { i: 'wF', b: 'wF', m: 'k', k: 1.2, f: 'n', p: [[[30, 43, 1], [20, 40], [9, 33.4, 1], [4.6, 44], [1.6, 58, 1], [8.6, 56], [11.6, 66, 1], [19.6, 60], [26, 69.4, 1], [31.4, 60], [38, 62, 1], [38, 50]]] },
        { ln: [[11, 36], [9, 55]], c: 1, b: 'wF', on: 'wF', f: 'n' }, { ln: [[14, 38], [19, 59]], c: 1, b: 'wF', on: 'wF', f: 'n' }, { ln: [[18, 40], [31, 59]], c: 1, b: 'wF', on: 'wF', f: 'n' },
        { on: 'wF', b: 'wF', m: 'r', f: 'n', p: [[[0, 61], [2, 55, 1], [8.6, 53], [12, 62.6, 1], [19.6, 57], [26, 66, 1], [31.6, 57], [40, 59, 1], [40, 64], [31.4, 61], [26, 72], [19, 62], [11, 69], [8, 58]]] },
        { i: 'thF', b: 'wF', m: 'w', nl: 1, f: 'n', q: [[[7.4, 34.4], [11, 33.4], [8, 27.6]]] },
        /* ---- 被弾：マントはへなへなと地面へ ---- */
        { i: 'wN', m: 'k', k: 1.2, f: 'h', p: [[[40, 43, 1], [50, 42], [57, 48], [63, 60], [70, 70.4, 1], [60, 68.6], [52, 70.6, 1], [45, 64], [41, 54]]] }, { ln: [[49, 44], [56, 56], [60, 68]], c: 1, on: 'wN', f: 'h' }, { on: 'wN', m: 'r', f: 'h', p: [[[38, 44], [43, 44], [46, 58], [54, 72], [46, 72], [40, 58]]] },
        { i: 'wF', m: 'r', d: -0.2, k: 1.3, f: 'h', p: [[[30, 44, 1], [20, 46], [13, 53], [8, 62], [1.6, 70.4, 1], [12, 68.4], [20, 70.6, 1], [27, 64], [31, 54]]] }, { ln: [[21, 48], [15, 58], [12, 67]], c: 1, on: 'wF', f: 'h' }, { ln: [[25, 48], [22, 60], [20, 69]], c: 1, on: 'wF', f: 'h' }, { i: 'bF', m: 'k', f: 'h', t: [[[30, 44, 2.4], [20, 46.6, 2.1], [12, 54, 1.8], [7, 63, 1.4], [2.6, 69.4, 0.9]]] },
        /* ---- 攻撃の体：前へとびだす ---- */
        { i: 'ftF', m: 'n', d: 0.3, f: 'a', e: [[31, 69, 4.6, 1.9]] }, { i: 'ft', m: 'n', d: 0.3, f: 'a', e: [[45, 69, 5, 1.9]] },
        { i: 'body', m: 'a', f: 'a', p: [[[24, 46], [40, 46], [48, 54], [48, 64], [41, 68.4], [31, 67.4], [24, 59]]] }, { on: 'body', m: 'b', f: 'a', e: [[32, 58, 6.4, 8.6, -14]] },
        /* ---- 頭 ---- */
        { i: 'earF', b: 'head earF', m: 'a', d: -0.3, p: [[[16, 22, 1], [11.6, 12], [10, 1.6, 1], [20.4, 7], [28.4, 15, 1], [26, 22, 1]]] }, { i: 'eiF', b: 'head earF', m: 'p', d: -0.4, nl: 1, p: [[[17, 18, 1], [14, 11], [13, 5.6, 1], [19, 9.4], [24, 15, 1]]] },
        { i: 'earN', b: 'head earN', m: 'a', p: [[[36, 14.6, 1], [45, 6], [58, 1.4, 1], [56.6, 13], [49, 24, 1], [41, 23, 1]]] }, { i: 'eiN', b: 'head earN', m: 'p', d: -0.2, nl: 1, p: [[[42, 15, 1], [48, 8], [55, 4.6, 1], [53.4, 12], [48, 19.4, 1]]] },
        { i: 'head', b: 'head', m: 'a', g: 'hd', p: [[[32, 11.4], [43, 14.6], [49.6, 23], [51.6, 30.6, 1], [47, 31.4], [48, 36, 1], [41, 36.6], [32, 39.4], [22, 37], [16, 34.4, 1], [16, 30.4], [12.6, 28, 1], [15, 20], [22, 13.4]]] },
        { on: 'head', b: 'head', m: 'b', p: [[[31, 19.4, 1], [37, 17], [44, 20], [45.4, 27.6], [41, 34], [32, 38.4], [23, 35], [17, 28.4], [18.4, 20.4], [25, 17]]] },
        { i: 'hair', b: 'head', m: 'n', d: 0.25, p: [[[21, 14.6, 1], [27, 8.4], [36, 7.4], [44, 12.4, 1], [38, 14.6], [32, 21.4, 1], [30, 16], [25.4, 18, 1], [25.6, 14.6]]] },
        { eye: [38.6, 26, 4.5, 5], b: 'head', lid: [-1.6, -2.8], look: [-1, 0.5], f: 'nh' }, { eye: [24, 26, 3.5, 5], sd: -1, b: 'head', lid: [-2.8, -1.6], look: [-0.8, 0.5], f: 'nh' },
        { eye: [38.6, 25.4, 4.5, 5.5], b: 'head', look: [-0.6, 0.6], f: 'a' }, { eye: [24, 25.4, 3.5, 5.5], sd: -1, b: 'head', look: [-0.4, 0.6], f: 'a' },
        { px: ['nnn', '.n.'], c: { n: 'n0' }, at: [28, 30], b: 'head', f: 'nh' }, { px: ['nnn', '.n.'], c: { n: 'n0' }, at: [28, 29], b: 'head', f: 'a' },
        { ln: [[22, 32.4], [27, 34.6], [33, 34.6], [38, 33], [41, 30.6]], c: 'n0', b: 'head', f: 'n' }, { px: ['ccc', 'cc.', '.c.'], c: { c: '#ffffff' }, at: [34, 35], b: 'head', f: 'n' },
        { i: 'mouth', b: 'head', m: 'm', fl: 3, nl: 1, f: 'h', p: [[[23, 36.6, 1], [25, 33.6], [31, 33], [36, 33.4], [38, 36.6, 1], [31, 36]]] }, { i: 'fg', b: 'head', m: 'c', fl: 5, nl: 1, f: 'h', q: [[[33, 33.4], [36, 33.6], [35, 36.6]]] },
        { i: 'mouth', b: 'head', m: 'm', fl: 3, f: 'a', p: [[[21, 32.4, 1], [31, 33], [41.4, 31, 1], [40, 40], [32, 45.4], [24, 41]]] }, { on: 'mouth', b: 'head', m: 't', fl: 3, f: 'a', e: [[32, 44, 5, 3]] },
        { i: 'fg', b: 'head', m: 'c', fl: 5, nl: 1, f: 'a', q: [[[22.6, 32.6], [27, 33], [25, 39.4]], [[35.6, 33], [40, 31.8], [38.4, 39]]] },
        /* ---- 胸もとの白いフリルと、こはくのブローチ ---- */
        { i: 'ruff', b: 'cape', m: 'w', f: 'nh', p: [[[22, 38.6, 1], [32, 40.4], [44, 37.6, 1], [47, 42], [41, 45, 1], [40, 49], [35, 49, 1], [33, 54, 1], [30, 49, 1], [25, 48], [25, 44.6, 1], [19.4, 42]]] }, { ln: [[27, 42], [28, 46]], c: 2, b: 'cape', on: 'ruff', f: 'nh' }, { ln: [[38, 42], [37, 46]], c: 2, b: 'cape', on: 'ruff', f: 'nh' },
        { i: 'gem', b: 'cape', m: 'y', gl: 1, f: 'nh', e: [[32.6, 43, 2.5, 2.7]] },
        { i: 'ruff', m: 'w', f: 'a', p: [[[20, 47, 1], [30, 50], [40, 44, 1], [45, 47], [41, 50.6, 1], [40, 55], [35.4, 55, 1], [33, 61, 1], [30, 55.4, 1], [25, 56], [24, 52, 1], [18.4, 50.4]]] }, { i: 'gem', m: 'y', gl: 1, f: 'a', e: [[31.6, 51.6, 2.5, 2.7]] }
      ],
      back: [
        { i: 'ftF', m: 'n', d: 0.3, e: [[45, 69, 4.6, 1.9]] }, { i: 'ft', m: 'n', d: 0.3, e: [[32, 69, 5, 1.9]] },
        { i: 'earF', m: 'a', d: -0.2, p: [[[59, 23, 1], [64, 12], [66, 1.6, 1], [55, 6], [46, 15, 1], [50, 23, 1]]] },
        { i: 'earN', m: 'a', p: [[[38, 14.6, 1], [29, 6], [16, 1.4, 1], [17.6, 13], [25, 24, 1], [33, 23, 1]]] }, { ln: [[20, 5], [27, 14], [31, 21]], c: 2, on: 'earN' }, { ln: [[62, 6], [57, 13], [55, 20]], c: 2, on: 'earF' },
        { i: 'head', m: 'a', p: [[[42, 11.4], [53, 14], [59, 21], [62.6, 29, 1], [58.6, 31], [58.6, 36, 1], [52, 37], [42, 40], [31, 37], [25, 34, 1], [25.4, 29.6], [22, 27, 1], [25, 19], [32, 13]]] },
        { i: 'hair', m: 'n', d: 0.25, p: [[[32, 13.4, 1], [38, 7.6], [47, 8], [54, 14, 1], [51, 19], [47, 28, 1], [44, 23], [40, 31, 1], [37, 23], [33, 24, 1], [33, 18]]] },
        { i: 'colR', m: 'k', d: 0.1, p: [[[44, 38, 1], [56, 33], [67, 25, 1], [67, 38], [58, 49], [44, 50]]] }, { i: 'colL', m: 'k', d: 0.1, p: [[[42, 38, 1], [28, 33], [13, 24.6, 1], [14, 38], [24, 50], [42, 50]]] }, { ln: [[66, 27], [56, 35], [46, 40]], c: 'r3', on: 'colR' }, { ln: [[14, 27], [28, 35], [40, 40]], c: 'r3', on: 'colL' },
        { i: 'cape', m: 'k', k: 1.1, p: [[[24, 44], [33, 41], [43, 43], [54, 41], [60, 46], [63, 56], [70.6, 66, 1], [63, 64.6], [57, 70.6, 1], [48.6, 65], [40, 70.6, 1], [31, 65], [22, 70.6, 1], [14.6, 64], [5, 68, 1], [12, 56], [17, 47]]] },
        { ln: [[43, 44], [41, 56], [40, 69]], c: 1, on: 'cape' }, { ln: [[49, 44], [54, 56], [57, 69]], c: 1, on: 'cape' }, { ln: [[56, 44], [62, 55], [67, 64]], c: 1, on: 'cape' }, { ln: [[36, 43], [27, 56], [22, 69]], c: 1, on: 'cape' }, { ln: [[27, 45], [17, 57], [9, 66]], c: 1, on: 'cape' },
        { on: 'cape', m: 'r', p: [[[74, 70], [70, 63, 1], [63, 62], [57, 67.6, 1], [48.6, 62.4], [40, 67.6, 1], [31, 62.4], [22, 67.6, 1], [14.6, 61.6], [3, 66, 1], [3, 74], [74, 74]]] },
        { i: 'thF', m: 'w', nl: 1, q: [[[22, 45], [26, 43.4], [20.6, 38.6]], [[55, 42], [59, 44.4], [61, 38]]] },
        { i: 'gem', m: 'y', gl: 1, e: [[43, 43.4, 2.4, 2.4]] }
      ]
    },

    /* ペンノヤマ：まわし姿の力士ペンギン */
    r14: {
      ic: [12, 1],
      col: { a: '#4d6b9e', w: '#f6f7fb', o: '#f59a3a', r: '#c93a52', k: '#2c2a40', g: '#f2c04a', q: '#f7a3a8', m: '#7a1f3c', t: '#f27a80' },
      bn: { head: [34, 32], arm: [52, 36], far: [16, 36], leg: [46, 62], legF: [26, 62] },
      eye: { a: '#1c2240', i: '#3a4a80', l: '#7a90c8' },
      pose: {
        normal: { all: { sx: 0.98, dy: 1 } }, back: { all: { sx: 0.97, sy: 0.98, dy: 1 } },
        attack: { all: { lean: 0.10, dx: 2, dy: 1 }, head: [-5, 0, -1] },
        hurt: { all: { lean: -0.12, sy: 0.95, sx: 0.92, dx: 1.8 }, head: [12, 1, 2], arm: [-48, -3, -1, 0.95], far: [38, 4, 0, 0.88] }
      },
      front: [
        { i: 'far', b: 'far', m: 'a', d: -0.5, f: 'nh', p: [[[20, 33], [12, 38], [5, 48], [3, 56], [9, 57], [17, 50], [22, 44]]] },
        { i: 'legF', b: 'legF', m: 'a', d: -0.5, e: [[26, 60, 9, 8]] }, { i: 'ftF', b: 'legF', m: 'o', d: -0.3, p: [[[17, 70, 1], [15, 67], [20, 64], [30, 64], [34, 70, 1]]] },
        { i: 'body', m: 'a', p: [[[34, 24], [48, 28], [57, 42], [58, 55], [50, 65], [36, 68], [21, 65], [12, 55], [13, 41], [21, 28]]] },
        { on: 'body', m: 'w', p: [[[28, 28], [42, 31], [50, 43], [49, 56], [38, 68], [22, 66], [11, 56], [13, 42], [20, 32]]] },
        { ln: [[28, 52], [29, 53]], c: 2, on: 'body' },
        { i: 'leg', b: 'leg', m: 'a', e: [[48, 60, 9.6, 8]] }, { i: 'ft', b: 'leg', m: 'o', p: [[[37, 70, 1], [35, 67], [41, 64], [52, 64], [57, 70, 1]]] },
        { i: 'belt', m: 'r', k: 1.5, p: [[[11, 53], [24, 58], [40, 58], [59, 51], [60, 57], [54, 62], [40, 65], [24, 65], [12, 60]]] },
        { ln: [[12, 57], [24, 61], [40, 61], [58, 55]], c: 1, on: 'belt' },
        { i: 'apr', m: 'r', k: 2, p: [[[23, 58, 1], [38, 58, 1], [37, 69, 1], [25, 69, 1]]] }, { ln: [[24, 66], [37, 66]], c: 'g3', on: 'apr' }, { ln: [[24, 68], [37, 68]], c: 'g3', on: 'apr' },
        { px: ['..g..', '.ggg.', 'ggggg', '.ggg.', '..g..'], c: { g: 'g3' }, at: [28, 59] },
        { i: 'arm', b: 'arm', m: 'a', f: 'nh', p: [[[48, 32], [57, 36], [66, 46], [69, 55], [63, 57], [55, 50], [49, 43]]] },
        { i: 'knob', b: 'head', m: 'k', p: [[[32, 11], [31, 5], [37, 2], [45, 2], [47, 6], [41, 7], [39, 11]]] }, { ln: [[33, 8], [39, 8]], c: '#ffffff', b: 'head', on: 'knob' },
        { i: 'head', b: 'head', m: 'a', p: [[[34, 8], [45, 12], [50, 22], [46, 31], [34, 35], [21, 32], [16, 23], [21, 12]]] },
        { on: 'head', b: 'head', m: 'k', p: [[[34, 5], [46, 9], [50, 18], [42, 14], [34, 13], [26, 14], [17, 19], [20, 9]]] },
        { on: 'head', b: 'head', m: 'w', p: [[[17, 23], [22, 17], [30, 20], [38, 17], [45, 22], [44, 31], [34, 36], [20, 33]]] },
        { on: 'head', b: 'head', m: 'q', e: [[20, 29, 2.6, 1.6], [42, 29, 3, 1.7]] },
        { eye: [40, 23, 3.5, 4.5], b: 'head' }, { eye: [21.5, 23, 2.5, 4.5], sd: -1, b: 'head' },
        { ln: [[37, 16], [43, 16]], c: 'k1', w: 2, b: 'head', f: 'nh' }, { ln: [[19, 17], [24, 17]], c: 'k1', w: 2, b: 'head', f: 'nh' }, { ln: [[34, 19], [42, 15]], c: 'k1', w: 2, b: 'head', f: 'a' }, { ln: [[19, 16], [26, 19]], c: 'k1', w: 2, b: 'head', f: 'a' },
        { i: 'bkm', b: 'head', m: 'm', fl: 3, f: 'ah', p: [[[24, 28], [36, 28], [33, 35], [27, 35]]] },
        { i: 'beak', b: 'head', m: 'o', gl: 1, p: [[[24, 27.6], [29.6, 24.4], [36, 27.6], [33.6, 30], [28, 31]]] }, { ln: [[25, 28], [29, 29], [34, 28]], c: 1, b: 'head', on: 'beak', f: 'n' },
        { i: 'arm', m: 'a', f: 'a', p: [[[52, 32], [56, 42], [46, 48], [30, 47], [18, 50], [6, 47], [3, 38], [8, 32], [20, 33], [34, 34], [44, 30]]] },
        { on: 'arm', m: 'w', f: 'a', p: [[[4, 38], [10, 34], [18, 38], [20, 46], [10, 48], [2, 46]]] }, { ln: [[9, 36], [13, 40]], c: 2, on: 'arm', f: 'a' }, { ln: [[6, 42], [12, 44]], c: 2, on: 'arm', f: 'a' }
      ],
      back: [
        { i: 'far', m: 'a', d: -0.4, p: [[[54, 33], [63, 38], [69, 48], [70, 56], [64, 57], [57, 50], [52, 44]]] },
        { i: 'ftF', m: 'o', d: -0.3, p: [[[38, 70, 1], [40, 65], [50, 64], [58, 67], [58, 70, 1]]] }, { i: 'ft', m: 'o', p: [[[16, 70, 1], [17, 66], [26, 64], [35, 66], [36, 70, 1]]] },
        { i: 'body', m: 'a', p: [[[38, 24], [52, 28], [61, 42], [61, 55], [54, 64], [38, 68], [22, 65], [14, 55], [15, 41], [24, 28]]] },
        { on: 'body', d: -1, p: [[[37, 30], [39, 42], [38, 54], [35, 42]]] },
        { i: 'butt', m: 'a', e: [[29, 60, 11, 8], [47, 60, 11, 8]] , d: 0.1 },
        { i: 'belt', m: 'r', k: 1.5, p: [[[13, 50], [28, 53], [46, 53], [62, 49], [62, 55], [46, 59], [28, 59], [13, 56]]] }, { ln: [[14, 53], [28, 56], [46, 56], [61, 52]], c: 1, on: 'belt' },
        { i: 'mit', m: 'r', k: 1.6, p: [[[34, 54, 1], [41, 54, 1], [40, 68, 1], [35, 68, 1]]] },
        { i: 'knot', m: 'r', k: 1.3, p: [[[28, 47], [37, 50], [47, 46], [50, 50], [40, 57], [35, 57], [26, 52]]] }, { ln: [[36, 51], [38, 56]], c: 1, on: 'knot' },
        { i: 'tail', m: 'a', d: -0.4, p: [[[33, 65], [38, 63], [43, 65], [38, 70, 1]]] },
        { i: 'arm', m: 'a', p: [[[22, 33], [13, 38], [6, 47], [3, 56], [9, 58], [18, 51], [24, 44]]] },
        { i: 'knob', m: 'k', p: [[[34, 11], [32, 5], [36, 1], [41, 1], [44, 5], [42, 11]]] }, { ln: [[34, 8], [42, 8]], c: '#ffffff', on: 'knob' },
        { i: 'head', m: 'a', p: [[[39, 8], [50, 12], [55, 22], [51, 31], [39, 35], [26, 32], [22, 23], [27, 12]]] },
        { on: 'head', m: 'k', p: [[[39, 5], [51, 9], [56, 18], [54, 22], [47, 20], [39, 23], [31, 20], [23, 22], [21, 16], [29, 8]]] },
        { ln: [[33, 11], [28, 19]], c: 'k1', on: 'head' }, { ln: [[38, 10], [38, 21]], c: 'k1', on: 'head' }, { ln: [[43, 11], [49, 19]], c: 'k1', on: 'head' }
      ]
    },

    /* エリマワリ：ひまわりのえりを持つトカゲの拳士。太いまゆ毛と白い道着がじまん。
       ふだんはえりを首に寝かせとって、けりを出す瞬間だけ満開にひらく */
    r15: {
      ic: [3, 2],
      col: { a: '#86d23e', b: '#fff4c4', y: '#ffc424', k: '#80461f', g: '#f7f5ff', d: '#30345c', l: '#3f9f4c', n: '#3a4a1c', m: '#7a1f3c', t: '#f27a80', q: '#f79a72', w: '#ffffff', o: '#ff8a2a' },
      bn: { head: [32, 36], tail: [46, 60], arm: [43, 43], far: [26, 44], up: [36, 58] },
      eye: { a: '#6a2410', i: '#d8642a', l: '#ffb45e' },
      pose: {
        attack: { all: { sy: 0.985 } },
        hurt: { up: [9, 2, 0], head: [9, 0, 1], tail: [12, -6, 1] }
      },
      front: [
        { i: 'tail', b: 'tail', m: 'a', d: -0.2, f: 'nh', t: [[[42, 60, 6], [54, 65, 4.8], [63.6, 60, 3.6], [66, 50, 2.6], [62, 42, 1.7]]] },
        { i: 'lf1', b: 'tail', m: 'l', f: 'nh', p: [[[62, 43, 1], [54, 41], [50, 33, 1], [59, 33.4], [63, 38]]] }, { i: 'lf2', b: 'tail', m: 'l', d: 0.3, f: 'nh', p: [[[62, 43, 1], [62, 35], [67.6, 29.6, 1], [69.4, 37], [66, 42]]] },
        { i: 'tail', m: 'a', d: -0.2, f: 'a', t: [[[48, 57, 5.6], [58, 63, 4.4], [66, 59, 3.2], [68, 51, 2]]] }, { i: 'lf1', m: 'l', f: 'a', p: [[[68, 53, 1], [61.6, 50], [59, 44, 1], [66, 44.4], [69, 48]]] },
        /* ---- 攻撃：満開のえり ---- */
        { i: 'pt2', m: 'y', d: -0.8, k: 2, f: 'a', rep: [46, 23, 13, 27.7, 14], p: [[[42.8, 9, 1], [42.4, 4.6], [46, 0.6, 1], [49.6, 4.6], [49.2, 9, 1]]] },
        { i: 'pt', m: 'y', d: 0.2, k: 2, f: 'a', rep: [46, 23, 13, 27.7, 0], p: [[[42.6, 10, 1], [41.6, 5], [46, 0, 1], [50.4, 5], [49.4, 10, 1]]] },
        { i: 'disc', m: 'k', k: 1.6, f: 'a', e: [[46, 23, 15.4, 15.4]] },
        /* ---- ふつう・被弾：首に寝かせたえり ---- */
        { i: 'pt2', b: 'up head', m: 'y', d: -0.8, k: 2, f: 'nh', rep: [33, 27, 8, 25, 58], p: [[[29.4, 12, 1], [29, 7.6], [33, 3, 1], [37, 7.6], [36.6, 12, 1]]] },
        { i: 'pt', b: 'up head', m: 'y', d: 0.1, k: 2, f: 'n', rep: [33, 27, 9, 25, 45], p: [[[29, 14, 1], [28, 8.6], [33, 4, 1], [38, 8.6], [37, 14, 1]]] },
        { i: 'pt', b: 'up head', m: 'y', d: -0.1, k: 2, f: 'h', rep: [33, 27, 5, 39, 58], p: [[[29, 14, 1], [28, 8.6], [33, 5, 1], [38, 8.6], [37, 14, 1]]] },
        { i: 'fall', m: 'y', f: 'h', k: 2, p: [[[6, 14, 1], [10, 11], [14, 14, 1], [10, 17]], [[60, 22, 1], [62, 17], [66, 20, 1], [65, 24]], [[52, 8, 1], [56, 6], [59, 10, 1], [55, 11]]] },
        /* ---- 足 ---- */
        { i: 'ffF', m: 'a', d: -0.4, f: 'nh', p: [[[13, 71, 1], [13, 67.6], [18, 66], [22, 62], [29, 64], [28, 71, 1]]] }, { i: 'lgF', m: 'g', d: -0.5, f: 'nh', p: [[[24, 54], [35, 56], [33, 64], [28, 67], [18, 64.6, 1], [20, 58]]] },
        { i: 'ff', m: 'a', f: 'nh', p: [[[36, 71, 1], [35.6, 67.4], [40, 65], [44, 62], [51, 64], [51, 71, 1]]] }, { i: 'lg', m: 'g', d: -0.1, f: 'nh', p: [[[34, 54], [47, 53], [52, 60], [51.6, 67, 1], [44, 67], [39.6, 66, 1], [36, 61]]] },
        { ln: [[17, 68], [17, 71]], c: 1, on: 'ffF' }, { ln: [[21, 68], [21, 71]], c: 1, on: 'ffF' }, { ln: [[40, 68], [40, 71]], c: 1, on: 'ff' }, { ln: [[44, 68], [44, 71]], c: 1, on: 'ff' },
        { i: 'ffF', m: 'a', d: -0.2, f: 'a', p: [[[36, 71, 1], [36, 67.4], [42, 65], [45, 60], [51, 62], [51, 71, 1]]] }, { i: 'lgF', m: 'g', d: -0.4, f: 'a', p: [[[40, 50], [51, 48], [54, 56], [52.6, 66, 1], [43, 65, 1], [41, 58]]] }, { ln: [[40, 68], [40, 71]], c: 1, on: 'ffF', f: 'a' }, { ln: [[44, 68], [44, 71]], c: 1, on: 'ffF', f: 'a' },
        /* ---- 腕（奥） ---- */
        { i: 'faF', b: 'up far', m: 'a', d: -0.4, f: 'nh', t: [[[21, 47, 3], [13.6, 43, 2.8]]], e: [[11, 41, 4.4, 4.2]] }, { i: 'slF', b: 'up far', m: 'g', d: -0.5, f: 'nh', t: [[[28, 44, 4.4], [21, 47, 4]]] }, { ln: [[8, 40], [11, 40]], c: 1, b: 'up far', on: 'faF', f: 'nh' }, { ln: [[8, 42.4], [11, 42.4]], c: 1, b: 'up far', on: 'faF', f: 'nh' },
        { i: 'faF', m: 'a', d: -0.3, f: 'a', t: [[[28, 38, 3], [21, 34, 2.8]]], e: [[18.6, 31.6, 4.4, 4.2]] }, { i: 'slF', m: 'g', d: -0.4, f: 'a', t: [[[37, 39, 4.4], [29, 38.6, 4]]] },
        /* ---- 道着の胴 ---- */
        { i: 'body', b: 'up', m: 'g', f: 'nh', p: [[[25, 38], [42, 37], [48, 46], [48, 58], [36, 61], [23, 58], [21, 47]]] },
        { on: 'body', b: 'up', m: 'b', f: 'nh', p: [[[22, 34, 1], [38, 34, 1], [36, 42], [29, 52, 1], [24, 44]]] }, { ln: [[37, 37], [35, 44], [28, 53]], c: 'g1', b: 'up', on: 'body', f: 'nh' }, { ln: [[23, 41], [26, 48], [30, 52]], c: 'g1', b: 'up', on: 'body', f: 'nh' },
        { i: 'belt', b: 'up', m: 'd', k: 1.4, f: 'nh', p: [[[21.6, 53], [34, 56], [49, 52.6], [49.4, 57.4], [35, 61], [21.4, 57.6]]] }, { i: 'obi', b: 'up', m: 'd', d: 0.2, f: 'nh', q: [[[27, 57], [19, 63], [22.6, 67], [31, 60]], [[29.6, 58], [31.6, 68], [36, 66.6], [33.4, 57]]] }, { i: 'obk', b: 'up', m: 'd', d: 0.6, f: 'nh', e: [[30, 57.4, 3.4, 2.7]] },
        { i: 'body', m: 'g', f: 'a', p: [[[35, 35], [50, 34], [55, 44], [53, 54], [42, 56], [34, 51], [32, 42]]] }, { on: 'body', m: 'b', f: 'a', p: [[[33, 32, 1], [48, 32, 1], [45, 41], [37, 49, 1], [33, 41]]] }, { ln: [[46, 34], [44, 42], [36, 50]], c: 'g1', on: 'body', f: 'a' },
        /* ---- 攻撃：前へつき出すけり ---- */
        { i: 'kf', m: 'a', f: 'a', t: [[[18, 50, 4.4], [12, 48, 4.4]]], p: [[[13, 41, 1], [7, 37], [2, 38], [1.6, 46], [3, 55], [8, 58.4], [14, 55, 1]]] }, { on: 'kf', m: 'b', f: 'a', p: [[[1, 38], [5, 39], [6, 47], [6.6, 57], [1, 57]]] }, { ln: [[1, 42], [5, 42.6]], c: 1, on: 'kf', f: 'a' }, { ln: [[1, 46], [5, 46.6]], c: 1, on: 'kf', f: 'a' },
        { i: 'kl', m: 'g', f: 'a', p: [[[43, 45], [50, 50], [46, 59], [34, 59], [18, 57.6, 1], [17, 44, 1], [32, 45]]] }, { ln: [[40, 49], [30, 50], [24, 49]], c: 2, on: 'kl', f: 'a' },
        { i: 'belt', m: 'd', k: 1.4, f: 'a', p: [[[33, 47], [43, 53], [55, 50], [55, 54.6], [43, 58], [32, 51.6]]] }, { i: 'obi', m: 'd', d: 0.2, f: 'a', q: [[[41, 55], [47, 65], [51, 63], [45, 54]], [[43, 54], [57, 59.6], [58.6, 55.4], [46, 52]]] }, { i: 'obk', m: 'd', d: 0.6, f: 'a', e: [[43, 55, 3.2, 2.6]] },
        /* ---- 頭 ---- */
        { i: 'head', b: 'up head', m: 'a', f: 'nh', e: [[35, 14, 7.6, 6.4], [18, 14, 5.6, 6]], p: [[[18, 11], [26, 10.6], [37, 11], [45, 17], [46.6, 25], [42, 33], [32, 37], [18, 36.4], [8.6, 33], [4.6, 27.6], [7, 22], [12, 18]]] },
        { on: 'head', b: 'up head', m: 'b', d: 1, f: 'nh', p: [[[2, 28], [14, 31], [27, 31], [38, 26.6], [44, 30], [38, 40], [14, 40], [3, 34]]] },
        { on: 'head', b: 'up head', m: 'l', f: 'nh', p: [[[40, 12, 1], [46, 15], [47, 21, 1], [42, 18]], [[44, 23, 1], [49, 25], [45, 30, 1], [42, 26]]] },
        { eye: [34.4, 19, 5.5, 6.5], b: 'up head', ir: 4.2, iv: 5.2, f: 'nh' }, { eye: [17.4, 19, 4, 6.5], sd: -1, b: 'up head', ir: 3, iv: 5.2, f: 'nh' },
        { i: 'brow', b: 'up head', m: 'n', fl: 3, nl: 1, f: 'n', p: [[[28, 11.4, 1], [32, 7.6], [39, 8.4], [41, 12, 1], [36, 11], [31, 12.6]], [[12, 12.4, 1], [14, 8.6], [19, 7.6], [22, 11.4, 1], [18, 11]]] },
        { i: 'brow', b: 'up head', m: 'n', fl: 3, nl: 1, f: 'h', p: [[[29, 9.4, 1], [33, 8.4], [41, 13, 1], [39, 15.6, 1], [33, 12]], [[22, 9.4, 1], [18, 8.4], [11, 12.6, 1], [13, 15, 1], [18, 12]]] },
        { ln: [[6, 29.6], [14, 32.4], [25, 32.4], [33, 30], [38, 25.4]], c: 'l0', b: 'up head', f: 'n' }, { i: 'fg', b: 'up head', m: 'w', fl: 5, nl: 1, f: 'n', q: [[[23, 32.6], [27, 32], [25.6, 36.4]]] },
        { i: 'mo', b: 'up head', m: 'm', fl: 3, nl: 1, f: 'h', p: [[[9, 32, 1], [18, 30], [29, 31, 1], [27, 36.4], [18, 37.4], [12, 36]]] }, { on: 'mo', b: 'up head', m: 't', fl: 3, f: 'h', e: [[19, 37, 5, 2.4]] },
        { px: ['nn'], c: { n: 'l0' }, at: [8, 24], b: 'up head', f: 'nh' }, { on: 'head', b: 'up head', m: 'q', fl: 3, f: 'nh', e: [[40, 27, 3, 1.7]] },
        { i: 'head', m: 'a', f: 'a', e: [[48, 11, 7.6, 6.4], [31, 11, 5.6, 6]], p: [[[31, 8], [39, 7.6], [50, 8], [58, 14], [59.6, 22], [55, 31], [45, 36.6], [32, 37], [22.6, 33], [18.4, 26], [20, 19], [25, 15]]] },
        { on: 'head', m: 'b', d: 1, f: 'a', p: [[[15, 24], [28, 25], [42, 25], [51, 22], [58, 27], [52, 40], [28, 41], [17, 34]]] }, { on: 'head', m: 'l', f: 'a', p: [[[53, 9, 1], [59, 12], [60, 18, 1], [55, 15]], [[57, 20, 1], [62, 22], [58, 27, 1], [55, 23]]] },
        { eye: [47.4, 16, 5.5, 6.5], ir: 4, iv: 5, f: 'a' }, { eye: [30.4, 16, 4, 6.5], sd: -1, ir: 2.8, iv: 5, f: 'a' },
        { i: 'brow', m: 'n', fl: 3, nl: 1, f: 'a', p: [[[39, 14, 1], [46, 8], [54, 4.6, 1], [55, 8.6, 1], [48, 11], [40.6, 17, 1]], [[37, 14, 1], [31, 9], [24, 6, 1], [23.4, 9.6, 1], [30, 11.6], [35.6, 17, 1]]] },
        { i: 'mo', m: 'm', fl: 3, nl: 0, f: 'a', p: [[[21, 25.4, 1], [33, 26], [48, 23, 1], [46, 31], [37, 35.6], [27, 34]]] }, { on: 'mo', m: 't', fl: 3, f: 'a', e: [[35, 35, 7, 3.4]] }, { i: 'fg', m: 'w', fl: 5, nl: 1, f: 'a', q: [[[24, 26], [28, 26.4], [26, 30.4]], [[41, 25.4], [45, 24.4], [43.6, 29.4]]] },
        { px: ['nn'], c: { n: 'l0' }, at: [22, 20], f: 'a' }, { on: 'head', m: 'q', fl: 3, f: 'a', e: [[53, 24.6, 3, 1.7]] },
        /* ---- 腕（手前） ---- */
        { i: 'fa', b: 'up arm', m: 'a', f: 'n', t: [[[43, 50, 3.3], [33, 48.6, 3.2]]], e: [[29, 47, 5, 4.7]] }, { i: 'sl', b: 'up arm', m: 'g', f: 'n', t: [[[43, 42, 4.6], [45, 48.4, 4.6]]] }, { ln: [[25, 45], [28.6, 45]], c: 1, b: 'up arm', on: 'fa', f: 'n' }, { ln: [[25, 48], [28.6, 48]], c: 1, b: 'up arm', on: 'fa', f: 'n' },
        { i: 'fa', b: 'up arm', m: 'a', f: 'h', t: [[[40, 48, 3.3], [30, 42, 3.2]]], e: [[26.6, 40, 4.8, 4.6]] }, { i: 'sl', b: 'up arm', m: 'g', f: 'h', t: [[[43, 42, 4.6], [41, 48, 4.4]]] },
        { i: 'fa', m: 'a', f: 'a', t: [[[60, 46, 3.3], [54, 41, 3.2]]], e: [[51, 39, 4.8, 4.6]] }, { i: 'sl', m: 'g', f: 'a', t: [[[52, 38, 4.4], [60, 45, 4.4]]] }, { i: 'fa2', m: 'a', f: 'a', t: [[[59, 48.6, 3.2], [52, 45, 3]]], e: [[49, 43.6, 4.6, 4.4]] }, { ln: [[45.4, 42], [48.6, 42]], c: 1, on: 'fa2', f: 'a' }, { ln: [[45.4, 45], [48.6, 45]], c: 1, on: 'fa2', f: 'a' }
      ],
      back: [
        { i: 'ffF', m: 'a', d: -0.4, p: [[[45, 71, 1], [44, 64], [51, 62], [55, 66], [60, 67.6], [60, 71, 1]]] }, { i: 'lgF', m: 'g', d: -0.4, p: [[[38, 54], [50, 53], [55, 60], [55, 66.6, 1], [44, 67, 1]]] },
        { i: 'ff', m: 'a', p: [[[22, 71, 1], [22, 64], [30, 62], [35, 66], [39, 67.6], [39, 71, 1]]] }, { i: 'lg', m: 'g', d: -0.1, p: [[[26, 53], [40, 55], [38, 62], [36, 67, 1], [21, 66.6, 1], [21, 59]]] },
        { i: 'faF', m: 'a', d: -0.3, t: [[[54, 48, 3], [61, 43, 2.8]]], e: [[63.4, 40.6, 4.4, 4.2]] }, { i: 'slF', m: 'g', d: -0.3, t: [[[47, 44, 4.4], [54, 48, 4]]] },
        { i: 'body', m: 'g', p: [[[30, 36], [46, 36], [51, 46], [50, 58], [37, 61], [25, 58], [24, 46]]] }, { ln: [[38, 40], [37.6, 54]], c: 2, on: 'body' }, { ln: [[45, 46], [47, 53]], c: 2, on: 'body' }, { ln: [[30, 46], [28, 53]], c: 2, on: 'body' },
        { i: 'belt', m: 'd', k: 1.4, p: [[[24.4, 53], [37, 56], [51.6, 52.6], [51.6, 57.4], [37, 61], [24, 57.6]]] },
        { i: 'fa', m: 'a', t: [[[22, 50, 3.3], [15, 45, 3.2]]], e: [[12.6, 42, 4.8, 4.6]] }, { i: 'sl', m: 'g', t: [[[30, 43, 4.6], [22, 49, 4.6]]] },
        { i: 'pt2', m: 'y', d: -0.7, k: 2, rep: [38, 27, 9, 25, 80], p: [[[34.4, 9, 1], [34, 4.6], [38, 0.6, 1], [42, 4.6], [41.6, 9, 1]]] },
        { i: 'pt', m: 'y', d: 0.1, k: 2, rep: [38, 27, 8, 25, 92.5], p: [[[34, 11, 1], [33, 5], [38, 0.6, 1], [43, 5], [42, 11, 1]]] },
        { i: 'sep', m: 'l', d: 0.2, k: 1.8, rep: [38, 25, 6, 30, 105], p: [[[33.6, 14, 1], [33, 9], [38, 4, 1], [43, 9], [42.4, 14, 1]]] },
        { i: 'head', m: 'a', e: [[29, 13, 7.6, 6.4], [48, 13, 6.4, 6.2]], p: [[[27, 10.6], [40, 9.4], [51, 11.4], [57, 17], [64, 21.4], [67.4, 26.4], [64, 31], [54, 34], [38, 36.4], [25, 32.6], [20, 24], [21, 16]]] },
        { on: 'head', m: 'l', p: [[[38, 10, 1], [42.6, 14.6], [38.4, 20, 1], [34, 15]], [[38.4, 21, 1], [42.4, 25.6], [38.4, 31, 1], [34.6, 26]], [[51, 12, 1], [56, 15], [56, 21, 1], [52, 18]], [[24, 14, 1], [27, 19], [24, 25, 1], [21, 20]]] },
        { on: 'head', m: 'b', d: 1, p: [[[70, 25], [62, 29], [54, 31], [48, 36], [70, 38]]] }, { ln: [[66, 27], [60, 30], [55, 30.6]], c: 'l0', on: 'head' }, { px: ['nn'], c: { n: 'l0' }, at: [63, 23] },
        { i: 'tail', m: 'a', t: [[[38, 60, 5.8], [27, 66, 4.8], [15, 65, 3.6], [7.4, 57, 2.6], [8, 48, 1.7]]] },
        { i: 'lf1', m: 'l', p: [[[8, 50, 1], [14, 47], [18, 40, 1], [9.4, 40], [6, 45]]] }, { i: 'lf2', m: 'l', d: 0.3, p: [[[8, 50, 1], [7, 42], [2, 37, 1], [1.4, 45], [4, 49]]] }
      ]
    },

    /* カメノユ：甲羅が露天ぶろの、のぼせ気味なカメ。
       攻撃は間欠泉。湯ぶねのアヒルがてっぺんまで打ちあがる */
    r16: {
      ic: [1, 20],
      col: { a: '#f0b183', s: '#8b6242', w: '#5fd0dc', r: '#a9a3b4', t: '#fbfbff', v: ['#8fa8d0', '#b9cbe8', '#d6e2f5', '#eef4fd', '#ffffff', '#ffffff'], b: '#6a8ad8', q: '#f0706a', m: '#7a1f3c', y: '#ffd23a', o: '#f0803a', c: '#ffe9c4' },
      bn: { head: [24, 46], st: [44, 30], leg: [28, 58], legF: [16, 60] },
      eye: { a: '#4a2416', i: '#8a4a2a', l: '#c88a5a' },
      pose: {
        normal: { all: { sx: 0.98 } }, back: { all: { sx: 0.96 } },
        attack: { all: { rot: 3, dx: -1, sx: 0.96 }, head: [-10, -1, -4], leg: [24, -1, -3] },
        hurt: { all: { sy: 0.95, sx: 0.95, dx: 0 }, head: [16, 4, 3, 0.96], st: [16, 0, 2, 0.9, 0.62], leg: [-10, 0, 0] }
      },
      front: [
        { i: 'stm', b: 'st', m: 'v', f: 'nh', t: [[[33, 31, 3.4], [30, 26, 3.2], [34.4, 21, 2.9], [31, 15.6, 2.3], [34, 11, 1.4]], [[44, 31, 3.8], [40.4, 25, 3.6], [46, 18.6, 3.3], [42, 12, 2.7], [46, 6, 1.6]], [[55, 31, 3.4], [52.4, 26, 3.2], [57, 21, 2.9], [54, 15.6, 2.3], [57.4, 11, 1.4]]] },
        { i: 'tail', m: 'a', d: -0.4, p: [[[62, 54], [70, 57, 1], [65, 62], [60, 61]]] },
        { i: 'legF', b: 'legF', m: 'a', d: -0.8, t: [[[20, 58, 4.6], [18, 65, 4.4]]] , e: [[17, 68, 5, 2.4]] }, { i: 'legF2', m: 'a', d: -0.8, t: [[[48, 60, 4.6], [47, 66, 4.4]]], e: [[46, 68, 5, 2.4]] },
        { i: 'pl', m: 'c', d: -0.4, p: [[[20, 52], [44, 58], [66, 52], [62, 63], [44, 66], [24, 63]]] },
        { i: 'shell', m: 's', k: 1.1, p: [[[18, 48], [20, 38], [30, 32], [44, 31], [58, 32], [67, 39], [69, 49], [64, 58], [44, 62], [24, 58]]] },
        { ln: [[22, 41], [30, 45], [44, 47], [58, 45], [67, 41]], c: 1, on: 'shell' }, { ln: [[30, 45], [27, 58]], c: 1, on: 'shell' }, { ln: [[58, 45], [61, 58]], c: 1, on: 'shell' }, { ln: [[21, 53], [27, 52]], c: 1, on: 'shell' }, { ln: [[61, 52], [67, 51]], c: 1, on: 'shell' },
        { i: 'mark', m: 'c', fl: 4, nl: 1, e: [[44, 53, 9, 7]] },
        { px: ['.r..r..r.', 'r..r..r..', '.r..r..r.', '..r..r..r', '.r..r..r.', 'r.......r', 'rr.....rr', '.rrrrrrr.'], c: { r: 'q2' }, at: [40, 49] },
        { i: 'rk', m: 'r', g: 'rk', d: -0.3, e: [[30, 32, 5, 3], [38, 30, 5, 2.8], [48, 29.6, 5, 2.8], [57, 31, 5, 3]] },
        { i: 'wat', m: 'w', fl: 3, nl: 1, e: [[44, 35, 20, 4.4]] }, { ln: [[30, 34], [36, 33], [42, 34]], c: 'w5', on: 'wat' }, { ln: [[46, 37], [53, 36], [59, 36]], c: 'w5', on: 'wat' }, { ln: [[34, 37], [38, 37]], c: 'w4', on: 'wat' },
        { px: ['..yy.', 'oyky.', '.yyy.', 'yyyyy', '.yyy.'], c: { y: 'y3', o: 'o3', k: '#1c1830' }, at: [50, 30], f: 'nh' },
        { i: 'gys', m: 'w', d: 0.3, k: 1.2, f: 'a', p: [[[36, 38, 1], [39.6, 25], [37, 17], [29, 15.6], [22, 21, 1], [20.6, 14], [25, 8.6], [33, 9.4], [38, 6.6], [47, 6.6], [52, 9], [60, 8], [66, 14], [66, 22, 1], [59, 16.4], [52, 17.6], [50.4, 25], [54, 38, 1]]] },
        { ln: [[43, 36], [43.6, 24], [42, 13]], c: 'w5', w: 2, on: 'gys', f: 'a' }, { ln: [[48, 35], [47.6, 25], [50, 14]], c: 'w5', on: 'gys', f: 'a' }, { ln: [[40, 33], [40.6, 27]], c: 'w2', on: 'gys', f: 'a' }, { ln: [[38, 11], [30, 11.6], [25, 14]], c: 'w5', on: 'gys', f: 'a' }, { ln: [[54, 12], [60, 12], [63.6, 16]], c: 'w5', on: 'gys', f: 'a' },
        { i: 'foam', m: 't', k: 1.4, f: 'a', e: [[36, 36.6, 4, 2.6], [43, 38, 4.4, 2.8], [51, 37, 4.4, 2.6]] }, { i: 'dr', m: 'w', gl: 1, f: 'a', e: [[17, 25, 1.7, 2.2], [24.6, 27, 1.3, 1.7], [68.4, 28, 1.6, 2.1], [30, 4, 1.4, 1.5], [59, 3.4, 1.5, 1.6]] },
        { px: ['...yyy..', '..yykyy.', 'ooyyyyy.', '.ooyyy..', '.yyyyyyy', '.yyyyyy.'], c: { y: 'y3', o: 'o3', k: '#1c1830' }, at: [40, 1], f: 'a' },
        { i: 'rk1', m: 'r', e: [[24, 37, 5.4, 4]] }, { i: 'rk2', m: 'r', e: [[33, 40, 5.6, 3.8]] }, { i: 'rk3', m: 'r', e: [[43.6, 41, 6, 3.8]] }, { i: 'rk4', m: 'r', e: [[54, 40, 5.8, 3.8]] }, { i: 'rk5', m: 'r', e: [[63.4, 37, 5, 4]] },
        { i: 'leg', b: 'leg', m: 'a', t: [[[30, 58, 5], [28, 65, 4.8]]], e: [[26.6, 68, 5.8, 2.5]] }, { i: 'leg2', m: 'a', t: [[[58, 58, 5.2], [59, 65, 4.8]]], e: [[57.6, 68, 5.8, 2.5]] },
        { i: 'head', b: 'head', m: 'a', p: [[[24, 58], [27, 50], [30, 40], [26, 31], [16, 28], [6, 32], [2, 41], [5, 49], [13, 53], [18, 58]]] },
        { i: 'twl', b: 'head', m: 't', k: 1.8, p: [[[7, 30, 1], [9, 24, 1], [24, 21, 1], [28, 27, 1], [26, 32, 1], [16, 29]]] }, { ln: [[9, 27], [26, 24]], c: 't2', b: 'head', on: 'twl' }, { ln: [[12, 23], [13, 29]], c: 'b3', b: 'head', on: 'twl' }, { ln: [[14, 23], [15, 29]], c: 'b3', b: 'head', on: 'twl' },
        { on: 'head', b: 'head', m: 'q', e: [[21, 44, 3.4, 2], [6, 44, 2, 1.8]] },
        { ln: [[15, 39], [17, 37], [19, 37], [21, 39]], c: '#1c1830', w: 1, b: 'head', f: 'n' }, { ln: [[15, 40], [17, 38], [19, 38], [21, 40]], c: '#1c1830', w: 1, b: 'head', f: 'n' }, { ln: [[5, 39], [7, 37], [9, 39]], c: '#1c1830', b: 'head', f: 'n' }, { ln: [[5, 40], [7, 38], [9, 40]], c: '#1c1830', b: 'head', f: 'n' },
        { eye: [18, 38, 3.5, 4.5], b: 'head', f: 'ah' }, { eye: [7, 38, 2.5, 4], sd: -1, b: 'head', f: 'ah' },
        { ln: [[7, 46], [10, 48], [14, 47], [17, 44]], c: 'a0', b: 'head', f: 'n' },
        { i: 'mouth', b: 'head', m: 'm', fl: 3, nl: 1, f: 'ah', p: [[[5, 44], [11, 44], [18, 43], [16, 50], [9, 51]]] }, { on: 'mouth', b: 'head', m: 'q', fl: 3, f: 'ah', e: [[12, 51, 3.6, 2]] }
      ],
      back: [
        { i: 'stm', m: 'v', t: [[[23, 31, 3.4], [20, 26, 3.2], [24.4, 21, 2.9], [21, 15.6, 2.3], [24, 11, 1.4]], [[34, 31, 3.8], [30.4, 25, 3.6], [36, 18.6, 3.3], [32, 12, 2.7], [36, 6, 1.6]], [[45, 31, 3.4], [42.4, 26, 3.2], [47, 21, 2.9], [44, 15.6, 2.3], [47.4, 11, 1.4]]] },
        { i: 'head', m: 'a', p: [[[46, 46], [48, 34], [54, 26], [64, 26], [70, 33], [69, 43], [60, 50]]] },
        { i: 'twl', m: 't', k: 1.8, p: [[[49, 28, 1], [53, 21, 1], [66, 21, 1], [70, 28, 1], [66, 31, 1], [56, 29]]] }, { ln: [[52, 25], [67, 25]], c: 't2', on: 'twl' }, { ln: [[63, 21], [64, 28]], c: 'b3', on: 'twl' }, { ln: [[61, 21], [62, 28]], c: 'b3', on: 'twl' },
        { i: 'legF', m: 'a', d: -0.7, t: [[[58, 56, 4.6], [60, 64, 4.4]]], e: [[61.6, 67, 5, 2.4]] }, { i: 'legF2', m: 'a', d: -0.7, t: [[[12, 56, 4.4], [9, 64, 4.2]]], e: [[8, 67, 5, 2.4]] },
        { i: 'shell', m: 's', k: 1.1, p: [[[6, 48], [9, 37], [20, 32], [34, 31], [50, 33], [60, 40], [62, 50], [56, 60], [36, 65], [14, 60]]] },
        { ln: [[9, 42], [20, 47], [35, 49], [50, 47], [61, 42]], c: 1, on: 'shell' }, { ln: [[20, 47], [16, 61]], c: 1, on: 'shell' }, { ln: [[50, 47], [53, 61]], c: 1, on: 'shell' }, { ln: [[8, 55], [18, 55]], c: 1, on: 'shell' }, { ln: [[52, 55], [61, 53]], c: 1, on: 'shell' },
        { i: 'mark', m: 'c', fl: 4, nl: 1, e: [[35, 56, 9, 7]] },
        { px: ['.r..r..r.', 'r..r..r..', '.r..r..r.', '..r..r..r', '.r..r..r.', 'r.......r', 'rr.....rr', '.rrrrrrr.'], c: { r: 'q2' }, at: [31, 52] },
        { i: 'rk', m: 'r', d: -0.3, e: [[20, 32, 5, 3], [28, 30, 5, 2.8], [38, 29.6, 5, 2.8], [47, 31, 5, 3]] },
        { i: 'wat', m: 'w', fl: 3, nl: 1, e: [[34, 35, 21, 4.6]] }, { ln: [[20, 34], [26, 33], [32, 34]], c: 'w5', on: 'wat' }, { ln: [[38, 37], [45, 36], [51, 36]], c: 'w5', on: 'wat' },
        { px: ['.yy..', '.ykyo', '.yyy.', 'yyyyy', '.yyy.'], c: { y: 'y3', o: 'o3', k: 'y3' }, at: [22, 30] },
        { i: 'rk1', m: 'r', e: [[13, 37, 5.4, 4]] }, { i: 'rk2', m: 'r', e: [[23, 41, 5.6, 3.8]] }, { i: 'rk3', m: 'r', e: [[34, 42, 6, 3.8]] }, { i: 'rk4', m: 'r', e: [[45, 41, 5.8, 3.8]] }, { i: 'rk5', m: 'r', e: [[55, 37.6, 5.2, 4]] },
        { i: 'leg', m: 'a', t: [[[20, 61, 5], [18, 66, 4.6]]], e: [[17, 68, 5.8, 2.5]] }, { i: 'leg2', m: 'a', d: -0.2, t: [[[49, 61, 5], [51, 66, 4.6]]], e: [[52, 68, 5.8, 2.5]] },
        { i: 'tail', m: 'a', p: [[[30, 63], [35, 62], [40, 63], [36, 70, 1]]] }
      ]
    },

    /* パチマキ：ねじりはちまきの、たき火の精。焼きマシュマロを片時もはなさん。
       攻撃は火柱があがって、マシュマロまで燃える */
    r17: {
      ic: [16, 21],
      col: { a: ['#6e1a1e', '#b8282a', '#e8501e', '#ff8a1e', '#ffc038', '#fff0a4'], b: ['#8a3a10', '#e8701e', '#ffa428', '#ffcf4a', '#ffe98a', '#fffbe0'], k: '#8a5a38', c: '#ecc890', t: '#f6f7fb', u: '#4a78d0', m: '#7a1420', w: '#ffffff', q: '#ff7a3a', s: '#b9b4c6', g: '#5c4634' },
      bn: { fl: [36, 62], stick: [62, 48], far: [14, 48], band: [36, 30] },
      eye: { a: '#4a1016', i: '#8a2a20', l: '#d8602a', k: '#4a0f18', b: '#7a2418' },
      pose: {
        normal: { all: { sx: 0.96 } }, back: { all: { sx: 0.96 } },
        attack: { stick: [0, -1.4, -5], far: [52, -1, -5] },
        hurt: { all: { lean: -0.05, sx: 0.96, dx: -0.7 }, fl: [9, 1, 0, 0.92, 0.80], stick: [14, -4, 5], far: [-40, 2, 4] }
      },
      front: [
        { i: 'sm', m: 's', f: 'h', p: [[[24, 20], [20, 14], [24, 9], [22, 4], [28, 2, 1], [30, 8], [28, 13], [31, 18]]] },
        { i: 'twF', b: 'far', m: 'g', t: [[[17, 50, 1.6], [10, 47, 1.4], [6, 40, 1.2]], [[8, 44, 1.2], [3, 43, 1]], [[6, 41, 1.1], [8, 36, 0.9]]] },
        { i: 'log2', m: 'k', d: -0.4, t: [[[60, 60, 4.6], [16, 66, 4.6]]] }, { i: 'cut2', m: 'c', d: -0.2, e: [[60.6, 60, 4, 4.8]] }, { ln: [[60, 57], [58, 60], [60, 63], [63, 60], [60, 57]], c: 'c2', on: 'cut2' },
        { i: 'fire', b: 'fl', m: 'a', gw: 1.0, f: 'nh', p: [[[37, 3, 1], [44, 13], [50, 20], [55, 11, 1], [61, 26], [63, 42], [57, 56], [46, 64], [28, 64], [15, 56], [9, 42], [12, 27], [18, 14, 1], [23, 24], [29, 16]]] },
        { i: 'core', b: 'fl', m: 'b', gw: 1.0, nl: 1, f: 'nh', p: [[[36, 24, 1], [43, 32], [52, 34], [54, 46], [47, 58], [36, 62], [25, 58], [18, 46], [20, 34], [29, 32]]] },
        { i: 'fire', m: 'a', gw: 0.98, f: 'a', p: [[[12, 5, 1], [21, 12], [27, 17], [34, 1.6, 1], [42, 11], [47, 17], [55, 6, 1], [59.6, 21], [63, 31], [63, 45], [57, 57], [46, 64], [28, 64], [13, 57], [6, 45], [1.6, 28, 1], [9, 31], [9.6, 18]]] },
        { i: 'core', m: 'b', gw: 1.0, nl: 1, f: 'a', p: [[[18, 17, 1], [27, 26], [35, 13, 1], [42, 24], [52, 18, 1], [55, 32], [56, 46], [48, 59], [36, 62], [24, 59], [15, 47], [11, 37, 1], [17, 33]]] },
        { i: 'sp', b: 'fl', m: 'b', fl: 4, nl: 1, f: 'nh', e: [[10, 14, 1.3, 1.6], [63, 12, 1.4, 1.8], [30, 6, 1, 1.4]] }, { i: 'sp', m: 'b', fl: 4, nl: 1, f: 'a', e: [[4, 16, 1.4, 1.8], [23, 5, 1.2, 1.6], [46, 4, 1.3, 1.7], [66, 32, 1.2, 1.5], [2.6, 7, 1, 1.3]] },
        { eye: [44, 45, 4, 5.5], b: 'fl', ir: 3.4, iv: 5, pp: 0.34 }, { eye: [28, 45, 3.5, 5.5], sd: -1, b: 'fl', ir: 2.9, iv: 5, pp: 0.34 },
        { on: 'core', b: 'fl', m: 'q', e: [[49, 52, 2.8, 1.6], [23, 52, 2.6, 1.6]] },
        { i: 'mouth', b: 'fl', m: 'm', fl: 3, nl: 1, f: 'n', p: [[[31, 51, 1], [36, 52], [42, 51, 1], [40, 55], [36, 57], [32, 55]]] },
        { i: 'mouth', b: 'fl', m: 'm', fl: 3, nl: 1, f: 'a', p: [[[26, 50.6, 1], [36, 52], [47, 49.6, 1], [44.6, 58], [36, 62], [28.6, 58]]] }, { on: 'mouth', b: 'fl', m: 'q', fl: 3, f: 'a', e: [[37, 61, 5, 3]] }, { i: 'fg', m: 'w', fl: 5, nl: 1, f: 'a', q: [[[29, 51], [33, 51.6], [31.4, 55]], [[40, 51.6], [44, 50.6], [42.4, 55]]] },
        { ln: [[30, 54], [33, 52], [36, 54], [39, 52], [42, 54]], c: 'm3', b: 'fl', f: 'h' },
        { i: 'tie', b: 'fl band', m: 't', f: 'nh', p: [[[57, 31, 1], [63, 25], [69, 25, 1], [65, 30]], [[57, 32, 1], [64, 34], [68, 40, 1], [60, 38]]] },
        { i: 'band', b: 'fl band', m: 't', f: 'nh', t: [[[13, 35, 2.8], [24, 32, 3], [36, 31, 3.1], [48, 31, 3], [59, 32, 2.8]]] }, { i: 'band', m: 't', f: 'a', t: [[[9.6, 35.6, 2.8], [22, 33, 3], [36, 32, 3.1], [49, 32, 3], [61, 33.6, 2.8]]] }, { ln: [[10, 39], [14, 31]], c: 'u3', w: 2, on: 'band', f: 'a' },
        { ln: [[15, 38], [19, 30]], c: 'u3', w: 2, b: 'fl band', on: 'band' }, { ln: [[23, 36], [27, 28]], c: 'u3', w: 2, b: 'fl band', on: 'band' }, { ln: [[32, 35], [36, 27]], c: 'u3', w: 2, b: 'fl band', on: 'band' }, { ln: [[41, 35], [45, 27]], c: 'u3', w: 2, b: 'fl band', on: 'band' }, { ln: [[50, 35], [54, 28]], c: 'u3', w: 2, b: 'fl band', on: 'band' },
        { i: 'log1', m: 'k', t: [[[14, 61, 5], [56, 66, 5]]] }, { ln: [[20, 60], [32, 61]], c: 1, on: 'log1' }, { ln: [[28, 64], [44, 66]], c: 1, on: 'log1' }, { ln: [[42, 63], [52, 64]], c: 1, on: 'log1' },
        { i: 'cut1', m: 'c', e: [[13.4, 61, 4.4, 5.2]] }, { ln: [[13, 58], [11, 61], [13, 64], [16, 61], [13, 58]], c: 'c2', on: 'cut1' }, { px: ['c'], c: { c: 'c1' }, at: [13, 61] },
        { i: 'twN', b: 'stick', m: 'g', t: [[[55, 50, 1.8], [62, 48, 1.6], [67, 42, 1.4]]] }, { ln: [[68, 45], [65, 18]], c: 'g1', b: 'stick' }, { ln: [[69, 45], [66, 18]], c: 'g3', b: 'stick' },
        { i: 'mfr', b: 'stick', m: 'a', gw: 0.95, f: 'a', p: [[[59, 21], [57.6, 13], [60, 7.6, 1], [63, 10], [65, 5.4, 1], [68, 10], [69.4, 7.6, 1], [69.6, 19], [65, 23]]] }, { i: 'msh', b: 'stick', m: 'w', f: 'nh', p: [[[61, 11], [69, 10], [70, 19], [62, 20]]], k: 1.4 }, { i: 'msh', b: 'stick', m: 'c', d: -0.6, f: 'a', p: [[[61.6, 13], [67.6, 12.4], [68, 19], [62, 20]]], k: 1.4 }, { on: 'msh', b: 'stick', m: 'c', f: 'nh', p: [[[60, 16], [71, 14], [71, 22], [61, 22]]] }
      ],
      back: [
        { i: 'log2', m: 'k', d: -0.4, t: [[[14, 60, 4.6], [58, 66, 4.6]]] }, { i: 'cut2', m: 'c', d: -0.2, e: [[13.4, 60, 4, 4.8]] }, { ln: [[13, 57], [11, 60], [13, 63], [16, 60], [13, 57]], c: 'c2', on: 'cut2' },
        { ln: [[62, 43], [66, 18]], c: 'g1' }, { ln: [[63, 43], [67, 18]], c: 'g3' }, { i: 'msh', m: 'w', k: 1.4, p: [[[62, 10], [70, 11], [70, 20], [62, 19]]] }, { on: 'msh', m: 'c', p: [[[61, 14], [71, 16], [71, 22], [61, 22]]] },
        { i: 'twN', m: 'g', t: [[[56, 50, 1.8], [62, 47, 1.6], [64, 41, 1.4]]] },
        { i: 'fire', m: 'a', gw: 1.0, p: [[[36, 3, 1], [29, 13], [22, 20], [17, 11, 1], [11, 26], [9, 42], [15, 56], [26, 64], [44, 64], [57, 56], [63, 42], [60, 27], [54, 14, 1], [49, 24], [43, 16]]] },
        { i: 'core', m: 'b', gw: 1.1, nl: 1, p: [[[37, 36, 1], [43, 42], [48, 50], [44, 60], [36, 62], [28, 60], [24, 50], [30, 43]]] },
        { i: 'band', m: 't', t: [[[13, 32, 2.8], [24, 34, 3], [36, 34.6, 3.1], [48, 34, 3], [59, 32, 2.8]]] },
        { ln: [[15, 35], [19, 28]], c: 'u3', w: 2, on: 'band' }, { ln: [[23, 38], [27, 30]], c: 'u3', w: 2, on: 'band' }, { ln: [[45, 38], [49, 30]], c: 'u3', w: 2, on: 'band' }, { ln: [[53, 37], [57, 29]], c: 'u3', w: 2, on: 'band' },
        { i: 'tie', m: 't', p: [[[36, 34, 1], [28, 25], [20, 25, 1], [26, 32]], [[37, 34, 1], [44, 24], [52, 24, 1], [47, 31]], [[35, 36, 1], [29, 42], [28, 50, 1], [34, 45]], [[38, 36, 1], [44, 41], [47, 48, 1], [40, 45]]] }, { i: 'knot', m: 't', e: [[36.6, 34.6, 4, 3.6]] }, { ln: [[35, 33], [38, 36]], c: 'u3', w: 1, on: 'knot' },
        { i: 'log1', m: 'k', t: [[[58, 61, 5], [16, 66, 5]]] }, { ln: [[52, 60], [40, 61]], c: 1, on: 'log1' }, { ln: [[44, 64], [28, 66]], c: 1, on: 'log1' }, { i: 'cut1', m: 'c', e: [[58.6, 61, 4.4, 5.2]] }, { ln: [[59, 58], [57, 61], [59, 64], [62, 61], [59, 58]], c: 'c2', on: 'cut1' },
        { i: 'twF', m: 'g', t: [[[17, 50, 1.6], [10, 47, 1.4], [6, 40, 1.2]], [[8, 44, 1.2], [3, 43, 1]], [[6, 41, 1.1], [8, 36, 0.9]]] }
      ]
    },

    /* モクメェ：入道雲の毛皮で居ねむりするヒツジ。三日月がしっぽ */
    r18: {
      ic: [1, 14],
      col: { a: ['#474a86', '#8d95d2', '#b7c0ee', '#e4e9fd', '#fafbff', '#ffffff'], d: '#4c5192', h: '#f2b94c', y: '#ffe06a', p: '#f7a6c6', m: '#7a1f4c', t: '#f27a9a', w: '#8fd6ff', n: '#363a6a', v: '#c9a4ff' },
      bn: { head: [29, 42], moon: [58, 32], wool: [46, 56] },
      eye: { a: '#a83a7a', i: '#e86aa8', l: '#ffb4d8', k: '#23264e', b: '#5a5f9c', x: '#ffffff' },
      pose: {
        attack: { all: { sx: 0.98 }, wool: [-9, 3, -4, 0.96, 0.92], head: [-17, 3, 5, 0.98], moon: [20, 0, 0] },
        hurt: { all: { lean: -0.06, dx: -2 }, head: [16, 3, 0], moon: [16, -4, 2], wool: [0, 0, 1, 1.0, 0.92] },
        back: { all: { dx: -1 } }
      },
      front: [
        { i: 'moon', b: 'moon wool', m: 'y', gl: 1, f: 'nh', p: [[[53, 5, 1], [63, 8], [69, 17], [67, 28], [58, 36], [50, 36, 1], [58, 29], [61, 20], [59, 11]]] },
        { i: 'moon', b: 'moon wool', m: 'y', gl: 1, f: 'a', p: [[[55, 7, 1], [63, 9], [68, 17], [66, 27], [58, 34], [50, 34, 1], [57, 28], [60, 20], [59, 12]]] },
        /* 奥の足 */
        { i: 'lF', m: 'd', d: -0.6, f: 'nh', t: [[[26, 58, 3.6], [24, 66, 3.2]], [[51, 58, 3.6], [50, 66, 3.2]]] }, { i: 'hfF', m: 'n', d: -0.6, f: 'nh', e: [[23, 68.6, 4, 2], [49, 68.6, 4, 2]] },
        { i: 'lF', m: 'd', d: -0.6, f: 'a', t: [[[34, 53, 3.6], [25, 58, 3.4], [15, 62, 3]], [[54, 52, 3.6], [58, 59, 3.4], [56, 66, 3]]] }, { i: 'hfF', m: 'n', d: -0.6, f: 'a', e: [[11.4, 63.4, 2.4, 3.4, 30], [55, 69, 4, 1.9]] },
        /* 攻撃のとき、けりあげた砂けむり */
        { i: 'dst', m: 'a', d: -0.4, f: 'a', e: [[47, 67.6, 3.4, 3], [42, 69, 2.6, 1.9]] }, { i: 'dst2', m: 'a', d: -0.4, f: 'a', e: [[36, 69.4, 2, 1.4]] },
        /* 雲の毛 */
        { i: 'w0', b: 'wool', g: 'w', m: 'a', e: [[36, 30, 10, 9.4], [59, 35, 10, 10]] }, { i: 'w9', b: 'wool', g: 'w', m: 'a', e: [[48, 26, 11, 10.4]] },
        { i: 'w1', b: 'wool', g: 'w', m: 'a', e: [[46, 44, 20, 15]] },
        { i: 'w2', b: 'wool', g: 'w', m: 'a', e: [[62.6, 48, 7.8, 8.6]] }, { i: 'w3', b: 'wool', g: 'w', m: 'a', e: [[29, 53, 9.4, 8.6]] }, { i: 'w4', b: 'wool', g: 'w', m: 'a', e: [[54, 55.4, 9.4, 8]] }, { i: 'w5', b: 'wool', g: 'w', m: 'a', e: [[41, 57, 9.6, 8]] },
        { ln: [[45, 38], [48, 35], [52, 36], [54, 40]], c: 2, b: 'wool', on: 'w0 w1 w9' }, { ln: [[49, 48], [52, 45], [56, 46], [57, 50]], c: 2, b: 'wool', on: 'w1 w2 w4' }, { ln: [[37, 49], [40, 47], [43, 49]], c: 2, b: 'wool', on: 'w1 w5' },
        { ln: [[53, 6], [52, 9]], c: 'y1', b: 'moon wool', f: 'nh' }, { px: ['..s..', '..s..', 'sssss', '.sss.', '.s.s.'], c: { s: 'y3' }, at: [50, 9], b: 'moon wool', f: 'nh' },
        /* 手前の足 */
        { i: 'lH', m: 'd', f: 'nh', t: [[[58, 60, 4], [59, 66, 3.6]]] }, { i: 'hfH', m: 'n', f: 'nh', e: [[58, 68.6, 4.6, 2]] }, { i: 'lN', m: 'd', f: 'nh', t: [[[35, 60, 4], [34, 66, 3.6]]] }, { i: 'hfN', m: 'n', f: 'nh', e: [[33, 68.6, 4.6, 2]] },
        { i: 'lH', m: 'd', f: 'a', t: [[[61, 51, 4.4], [66, 57, 4], [65.4, 65, 3.4]]] }, { i: 'hfH', m: 'n', f: 'a', e: [[65, 69, 4.6, 1.9]] }, { i: 'lN', m: 'd', f: 'a', t: [[[43, 54, 4.4], [36, 61, 3.9], [28, 66, 3.4]]] }, { i: 'hfN', m: 'n', f: 'a', e: [[24.4, 68.6, 4.6, 2.2]] },
        /* 頭 */
        { i: 'hF', b: 'head', m: 'h', d: -0.4, t: [[[14, 27, 2.8], [7, 23.6, 2.7], [2.8, 28, 2.4], [5, 33.4, 1.6]]] },
        { i: 'ear', b: 'head', m: 'd', p: [[[30, 33, 1], [39, 33], [46, 40, 1], [37, 43], [30, 39, 1]]] },
        { i: 'head', b: 'head', m: 'd', p: [[[18, 24], [28, 26], [33, 34], [31, 44], [24, 51.6], [14, 52], [6.6, 46], [6, 36], [10, 27]]] },
        { on: 'head', b: 'head', d: 1, p: [[[5, 45], [12, 41.6], [20, 43.4], [23, 48], [18, 54], [8, 52]]] },
        { i: 'hN', b: 'head', m: 'h', gl: 1, t: [[[27, 26, 3.4], [35, 20, 3.5], [43, 24, 3.2], [43, 32, 2.6], [37, 32.6, 1.8], [36.4, 28.6, 1]]] }, { ln: [[33, 17], [34, 24]], c: 1, b: 'head', on: 'hN' }, { ln: [[40, 18], [38, 25]], c: 1, b: 'head', on: 'hN' }, { ln: [[47, 26], [41, 28]], c: 1, b: 'head', on: 'hN' },
        { i: 'top', b: 'head', g: 'top', m: 'a', e: [[12.6, 25, 5, 4.6], [27, 25.4, 5, 4.6]] }, { i: 'top2', b: 'head', g: 'top', m: 'a', e: [[20, 22.6, 6.8, 6.2]] },
        { on: 'head', b: 'head', m: 'p', fl: 3, e: [[26.4, 43, 2.6, 1.6], [8.4, 42, 1.4, 1.4]] },
        { px: ['w.....w', 'ww...ww', '.wwwww.'], c: { w: 'a4' }, at: [19, 37], b: 'head', f: 'n' }, { px: ['w...w', 'ww.ww', '.www.'], c: { w: 'a4' }, at: [8, 37], b: 'head', f: 'n' },
        { eye: [23, 37, 4.5, 5], b: 'head', f: 'ah' }, { eye: [11, 37, 3, 5], sd: -1, b: 'head', f: 'ah' },
        { px: ['n..n'], c: { n: 'n0' }, at: [11, 44], b: 'head' },
        { ln: [[11, 47], [13, 48.4], [15, 47], [17, 48.4], [19, 47]], c: 'n0', b: 'head', f: 'n' },
        { i: 'mouth', b: 'head', m: 'm', fl: 3, nl: 1, f: 'ah', p: [[[9.6, 46, 1], [14, 47], [20, 46, 1], [18.6, 51], [12, 51]]] }, { on: 'mouth', b: 'head', m: 't', fl: 3, f: 'ah', e: [[15, 51, 3, 1.4]] },
        /* はなちょうちん */
        { i: 'bub', b: 'head', m: 'w', fl: 4, f: 'n', e: [[6, 49.6, 4.8, 4.8]] }, { px: ['.ww', 'ww.', 'w..'], c: { w: '#ffffff' }, at: [3, 46], b: 'head', f: 'n' },
        { i: 'tear', m: 'w', fl: 4, f: 'h', p: [[[12, 7, 1], [15, 12.4], [12, 15.6], [9, 12.4]], [[39, 6, 1], [41.6, 11], [39, 14], [36.4, 11]]] }
      ],
      back: [
        { i: 'ear', m: 'd', d: -0.3, p: [[[46, 33, 1], [37, 31], [30, 37, 1], [38, 40], [46, 38, 1]]] },
        { i: 'head', m: 'd', p: [[[54, 24], [63, 27], [67, 35], [66, 44], [60, 50], [51, 49], [44, 42], [44, 32]]] },
        { i: 'hF', m: 'h', d: -0.3, t: [[[60, 26, 2.8], [66, 23, 2.6], [69, 28, 2.2], [67, 32, 1.4]]] },
        { i: 'hN', m: 'h', gl: 1, t: [[[48, 26, 3.4], [40, 20, 3.5], [32, 24, 3.2], [32, 32, 2.6], [38, 32, 1.8]]] }, { ln: [[42, 17], [41, 24]], c: 1, on: 'hN' }, { ln: [[35, 18], [37, 25]], c: 1, on: 'hN' }, { ln: [[28, 26], [34, 28]], c: 1, on: 'hN' },
        { i: 'top', g: 'top', m: 'a', e: [[47.4, 25, 5, 4.6], [61, 25, 5, 4.6]] }, { i: 'top2', g: 'top', m: 'a', e: [[54, 22.6, 6.8, 6.2]] },
        { i: 'lF', m: 'd', d: -0.5, t: [[[52, 58, 3.6], [53, 66, 3.2]], [[14, 58, 3.6], [13, 66, 3.2]]] }, { i: 'hfF', m: 'n', d: -0.5, e: [[54, 68.6, 4, 2], [12, 68.6, 4, 2]] },
        { i: 'w0', g: 'w', m: 'a', e: [[14, 36, 9.6, 9.6], [38, 32, 10, 9.4]] }, { i: 'w9', g: 'w', m: 'a', e: [[26, 28, 11, 10]] }, { i: 'w1', g: 'w', m: 'a', e: [[27, 45, 20, 15]] }, { i: 'w2', g: 'w', m: 'a', e: [[10.4, 49, 8, 8.8]] }, { i: 'w3', g: 'w', m: 'a', e: [[45, 51, 9.6, 9]] }, { i: 'w4', g: 'w', m: 'a', e: [[19, 56.4, 9.4, 8]] }, { i: 'w5', g: 'w', m: 'a', e: [[34, 57, 9.8, 8]] },
        { ln: [[33, 38], [36, 35], [40, 36], [42, 40]], c: 2, on: 'w0 w1' }, { ln: [[37, 51], [40, 48], [44, 49]], c: 2, on: 'w1 w3' }, { ln: [[11, 48], [14, 45], [17, 47]], c: 2, on: 'w1 w2' },
        /* 三日月のしっぽはこっち側に生えとる */
        { i: 'moon', m: 'y', gl: 1, p: [[[29, 49, 1], [18, 47], [9, 37], [8, 22], [15, 9], [26, 5, 1], [18, 16], [16, 27], [20, 39]]] }, { ln: [[26, 6], [27, 11]], c: 'y1' }, { px: ['..s..', '..s..', 'sssss', '.sss.', '.s.s.'], c: { s: 'y3' }, at: [25, 12] },
        { i: 'puf', g: 'w', m: 'a', e: [[29, 50, 5, 4.4]] },
        { i: 'lH', m: 'd', t: [[[22, 62, 4], [21, 66, 3.6]]] }, { i: 'hfH', m: 'n', e: [[20.6, 68.6, 4.6, 2]] }, { i: 'lN', m: 'd', t: [[[41, 62, 4], [42, 66, 3.6]]] }, { i: 'hfN', m: 'n', e: [[42.4, 68.6, 4.6, 2]] }
      ]
    },

    /* デンキュラゲ：電球のかさをかぶったクラゲ。足の先はコンセント */
    r19: {
      ic: [15, 1],
      col: { b: ['#7a4a14', '#e09a28', '#f7c23e', '#ffdf6a', '#fff0a8', '#ffffff'], v: ['#8a4a10', '#f0a828', '#ffd040', '#ffee86', '#fffbd2', '#ffffff'], o: ['#3a4260', '#5c6a88', '#8696b0', '#a9b8cc', '#c9d6e4', '#eef4fa'], s: '#aab4cc', a: '#3fc0d2', p: '#9a84ee', r: '#f58cc4', w: '#f6efe0', g: '#ccd4e6', f: '#e8702a', m: '#7a2a14', t: '#f27a80', q: '#ff9a5a', z: ['#c86a10', '#ffc93a', '#ffe06a', '#fff3a0', '#fffbd8', '#ffffff'], k: '#d8433a' },
      bn: { bulb: [35, 44], rib: [35, 54] },
      eye: { a: '#1d4f7a', i: '#2f8fc0', l: '#7ad8ee', k: '#4a2a10', b: '#8a5a1a' },
      pose: {
        normal: { bulb: [-5, 0, 0] }, back: { bulb: [5, 0, 0] },
        attack: { all: { sy: 0.98 }, bulb: [-7, 6, 0, 0.94] },
        hurt: { all: { lean: -0.06, sy: 0.96, dx: -1 }, bulb: [15, 1, 2] }
      },
      front: [
        /* 奥のリボン足 */
        { i: 'r5', m: 'p', d: -0.4, f: 'nh', t: [[[46, 53, 3.2], [52, 59, 3], [54, 65, 2.6], [61, 69, 1.7]]] },
        { i: 'r1', m: 'p', d: -0.4, f: 'nh', t: [[[24, 53, 3.2], [19, 59, 3], [17, 65, 2.6], [10, 69, 1.7]]] },
        { i: 'r5', m: 'p', d: -0.4, f: 'a', t: [[[50, 52, 3.2], [58, 55, 3], [62, 62, 2.6], [69, 64, 1.7]]] },
        { i: 'r1', m: 'p', d: -0.4, f: 'a', t: [[[32, 54, 3.2], [30, 61, 3], [26, 65, 2.6], [22, 69, 1.7]]] },
        /* コードの腕。左は「ひらめいた！」の指さし */
        { i: 'cr', m: 'a', d: -0.2, f: 'n', t: [[[46, 51, 2.6], [56, 55, 2.3], [64, 58, 2.1], [66.4, 52, 2], [64, 47, 1.8]]] },
        { i: 'cl', m: 'a', f: 'n', t: [[[25, 51, 2.6], [14, 57, 2.3], [6.4, 54, 2.1], [6, 47, 2], [6.4, 41, 1.8]]] },
        { i: 'pr', m: 'g', fl: 4, f: 'n', q: [[[60, 32], [61, 32], [61, 39], [60, 39]], [[66, 32], [67, 32], [67, 39], [66, 39]]] },
        { i: 'pw', m: 'w', gl: 1, f: 'n', p: [[[58, 38, 1], [69, 38, 1], [69, 42], [66, 47, 1], [61, 47, 1], [58, 42]]] },
        { i: 'pr2', m: 'g', fl: 4, f: 'n', q: [[[3, 25], [4, 25], [4, 32], [3, 32]], [[9, 25], [10, 25], [10, 32], [9, 32]]] },
        { i: 'pw2', m: 'w', gl: 1, f: 'n', p: [[[1, 31, 1], [12, 31, 1], [12, 35], [9, 40, 1], [4, 40, 1], [1, 35]]] },
        /* 被弾：コードがだらりと落ちて、コンセントが抜けとる */
        { i: 'cr', m: 'a', d: -0.2, f: 'h', t: [[[46, 51, 2.6], [56, 48, 2.3], [63, 52, 2.1], [64, 58, 1.8]]] },
        { i: 'cl', m: 'a', f: 'h', t: [[[25, 51, 2.6], [16, 48, 2.3], [10, 52, 2.1], [10, 58, 1.8]]] },
        { i: 'pr', m: 'g', fl: 4, f: 'h', q: [[[61, 65], [62, 65], [62, 70.4], [61, 70.4]], [[66, 65], [67, 65], [67, 70.4], [66, 70.4]]] },
        { i: 'pw', m: 'w', gl: 1, f: 'h', p: [[[62, 57, 1], [66, 57, 1], [69, 61], [69, 66, 1], [59, 66, 1], [59, 61]]] },
        { i: 'pr2', m: 'g', fl: 4, f: 'h', q: [[[7, 65], [8, 65], [8, 70.4], [7, 70.4]], [[12, 65], [13, 65], [13, 70.4], [12, 70.4]]] },
        { i: 'pw2', m: 'w', gl: 1, f: 'h', p: [[[8, 57, 1], [12, 57, 1], [15, 61], [15, 66, 1], [5, 66, 1], [5, 61]]] },
        /* 手前のリボン足 */
        { i: 'r2', m: 'a', d: -0.2, f: 'nh', t: [[[29, 54, 3], [26, 60, 2.9], [27, 66, 2.4], [23, 70, 1.6]]] },
        { i: 'r4', m: 'a', d: -0.2, f: 'nh', t: [[[42, 54, 3], [45, 60, 2.9], [44, 66, 2.4], [49, 70, 1.6]]] },
        { i: 'r3', m: 'r', f: 'nh', t: [[[35, 55, 3.2], [37, 61, 3], [34, 66, 2.6], [37, 70, 1.7]]] },
        { i: 'r2', m: 'a', d: -0.2, f: 'a', t: [[[37, 54, 3], [36, 61, 2.9], [39, 66, 2.4], [35, 70, 1.6]]] },
        { i: 'r4', m: 'a', d: -0.2, f: 'a', t: [[[48, 54, 3], [52, 60, 2.9], [52, 66, 2.4], [59, 70, 1.6]]] },
        { i: 'r3', m: 'r', f: 'a', t: [[[42, 55, 3.2], [45, 61, 3], [44, 66, 2.6], [48, 70, 1.7]]] },
        { i: 'skirt', m: 'a', gl: 1, f: 'nh', p: [[[25, 45], [45, 45], [52, 49], [57, 56, 1], [51, 55], [47, 60, 1], [41, 56], [35, 61, 1], [29, 56], [23, 60, 1], [19, 55], [13, 56, 1], [18, 49]]] },
        { on: 'skirt', m: 'r', f: 'nh', p: [[[13, 53], [25, 53], [35, 55], [45, 53], [57, 53], [58, 62], [12, 62]]] },
        { ln: [[30, 48], [28, 54]], c: 2, on: 'skirt', f: 'nh' }, { ln: [[40, 48], [42, 54]], c: 2, on: 'skirt', f: 'nh' }, { ln: [[22, 49], [19, 53]], c: 2, on: 'skirt', f: 'nh' }, { ln: [[48, 49], [51, 53]], c: 2, on: 'skirt', f: 'nh' },
        /* 攻撃：かさがふくらんで、両手のコンセントを突き出す */
        { i: 'cr', m: 'a', d: -0.2, f: 'a', t: [[[50, 51, 2.6], [60, 50, 2.3], [66, 43, 2.1], [67, 33, 2], [65, 24, 1.8]]] },
        { i: 'skirt', m: 'a', gl: 1, f: 'a', p: [[[32, 45], [52, 45], [60, 48], [67, 53, 1], [59, 54], [56, 60, 1], [49, 56], [42, 61, 1], [36, 56], [29, 60, 1], [25, 55], [18, 56, 1], [24, 49]]] },
        { on: 'skirt', m: 'r', f: 'a', p: [[[18, 53], [32, 53], [42, 55], [52, 53], [68, 50], [68, 62], [16, 62]]] },
        { ln: [[37, 48], [35, 54]], c: 2, on: 'skirt', f: 'a' }, { ln: [[47, 48], [50, 54]], c: 2, on: 'skirt', f: 'a' }, { ln: [[29, 49], [25, 53]], c: 2, on: 'skirt', f: 'a' },
        { i: 'sock', b: 'bulb', m: 's', gl: 1, p: [[[25, 40], [45, 40], [46, 44], [43, 48], [27, 48], [24, 44]]] }, { ln: [[24, 43], [46, 42]], c: 1, b: 'bulb', on: 'sock' }, { ln: [[25, 46], [45, 45]], c: 1, b: 'bulb', on: 'sock' },
        { i: 'bulb', b: 'bulb', m: 'b', gw: 1.2, f: 'n', p: [[[35, 1], [48, 4], [56, 15], [55, 26], [49, 34], [44, 40], [26, 40], [21, 34], [15, 26], [14, 15], [22, 4]]] },
        { i: 'bulb', b: 'bulb', m: 'v', gw: 1.2, f: 'a', p: [[[35, 1], [48, 4], [56, 15], [55, 26], [49, 34], [44, 40], [26, 40], [21, 34], [15, 26], [14, 15], [22, 4]]] },
        { i: 'bulb', b: 'bulb', m: 'o', gl: 1, f: 'h', p: [[[35, 1], [48, 4], [56, 15], [55, 26], [49, 34], [44, 40], [26, 40], [21, 34], [15, 26], [14, 15], [22, 4]]] },
        { ln: [[26, 15, 1], [28, 8, 1], [32, 13, 1], [35, 6, 1], [38, 13, 1], [42, 8, 1], [44, 15, 1]], st: 1, c: 'f3', b: 'bulb', f: 'na' },
        { ln: [[20, 10], [17.6, 16], [18, 22]], c: '#ffffff', w: 2, b: 'bulb', on: 'bulb' }, { px: ['ww'], c: { w: '#ffffff' }, at: [19, 26], b: 'bulb' }, { ln: [[52, 26], [48, 32]], c: '#ffffff', b: 'bulb', on: 'bulb', f: 'na' },
        { ln: [[47, 3, 1], [43, 8, 1], [48, 12, 1], [45, 17, 1]], st: 1, c: 'o0', b: 'bulb', on: 'bulb', f: 'h' }, { ln: [[43, 8], [38, 7]], c: 'o0', b: 'bulb', on: 'bulb', f: 'h' }, { ln: [[48, 12], [53, 13]], c: 'o0', b: 'bulb', on: 'bulb', f: 'h' },
        { eye: [42, 23, 4.5, 6], b: 'bulb' }, { eye: [27, 23, 4, 6], sd: -1, b: 'bulb' },
        { on: 'bulb', b: 'bulb', m: 'q', f: 'na', fl: 3, e: [[48, 30, 2.6, 1.6], [21.6, 30, 2.4, 1.6]] },
        { i: 'mouth', b: 'bulb', m: 'm', fl: 3, nl: 1, f: 'n', p: [[[30, 29.6, 1], [34, 30.6], [39, 29.6, 1], [37, 34], [32, 34]]] }, { on: 'mouth', b: 'bulb', m: 't', fl: 3, f: 'n', e: [[34.6, 34, 2.4, 1.4]] },
        { i: 'mouth', b: 'bulb', m: 'm', fl: 3, nl: 1, f: 'a', p: [[[27, 30, 1], [34, 31.4], [42, 30, 1], [40, 36], [34, 38.4], [29, 36]]] }, { on: 'mouth', b: 'bulb', m: 't', fl: 3, f: 'a', e: [[35, 37.4, 4, 2]] },
        { ln: [[30, 34], [33, 32], [36, 34], [39, 32]], c: 'm1', b: 'bulb', f: 'h' },
        /* 攻撃の両手と、ほとばしる電気 */
        { i: 'pr', m: 'g', fl: 4, f: 'a', q: [[[58, 7], [59, 7], [60.6, 14], [59.6, 14]], [[64, 6], [65, 6], [66.6, 13], [65.6, 13]]] },
        { i: 'pw', m: 'w', gl: 1, f: 'a', p: [[[57, 14, 1], [68, 11.6, 1], [69, 16], [67, 21.6, 1], [62.4, 22.6, 1], [58.6, 18.4]]] },
        { i: 'zp2', m: 'z', fl: 4, f: 'a', q: [[[66, 0], [59.6, 5], [62, 5.6], [60, 11], [66.6, 4.8], [64, 4]]] },
        { i: 'ca', m: 'a', f: 'a', t: [[[30, 52, 2.8], [24, 56, 2.5], [19, 52, 2.3], [18, 46, 2.1]]] },
        { i: 'pra', m: 'g', fl: 4, f: 'a', q: [[[4, 37], [12, 38], [12, 39.4], [4, 38.4]], [[3, 44], [11, 45], [11, 46.4], [3, 45.4]]] },
        { i: 'pwa', m: 'w', gl: 1, f: 'a', p: [[[11, 35, 1], [17, 37], [22, 41, 1], [21, 46, 1], [16, 48], [10, 49, 1]]] },
        { i: 'zp', m: 'z', fl: 4, f: 'a', q: [[[1, 41], [6, 33], [4.6, 32], [9, 24], [5.6, 24.4], [12, 13], [10.6, 21], [14, 21], [9.4, 29], [11.6, 30]]] }
      ],
      back: [
        { i: 'r5', m: 'p', d: -0.4, t: [[[48, 53, 3.2], [54, 59, 3], [56, 65, 2.6], [62, 69, 1.7]]] },
        { i: 'r1', m: 'p', d: -0.4, t: [[[26, 53, 3.2], [21, 59, 3], [19, 65, 2.6], [12, 69, 1.7]]] },
        { i: 'cl', m: 'a', d: -0.2, t: [[[26, 51, 2.6], [16, 55, 2.3], [8, 58, 2.1], [5.6, 52, 2], [8, 47, 1.8]]] },
        { i: 'cr', m: 'a', t: [[[47, 51, 2.6], [58, 57, 2.3], [65.6, 54, 2.1], [66, 47, 2], [65.6, 41, 1.8]]] },
        { i: 'pr', m: 'g', fl: 4, q: [[[5, 32], [6, 32], [6, 39], [5, 39]], [[11, 32], [12, 32], [12, 39], [11, 39]]] },
        { i: 'pw', m: 'w', gl: 1, p: [[[3, 38, 1], [14, 38, 1], [14, 42], [11, 47, 1], [6, 47, 1], [3, 42]]] },
        { i: 'pr2', m: 'g', fl: 4, q: [[[62, 25], [63, 25], [63, 32], [62, 32]], [[68, 25], [69, 25], [69, 32], [68, 32]]] },
        { i: 'pw2', m: 'w', gl: 1, p: [[[60, 31, 1], [70, 31, 1], [70, 35], [68, 40, 1], [63, 40, 1], [60, 35]]] },
        { i: 'r2', m: 'a', d: -0.2, t: [[[31, 54, 3], [28, 60, 2.9], [29, 66, 2.4], [25, 70, 1.6]]] },
        { i: 'r4', m: 'a', d: -0.2, t: [[[44, 54, 3], [47, 60, 2.9], [46, 66, 2.4], [51, 70, 1.6]]] },
        { i: 'r3', m: 'r', t: [[[37, 55, 3.2], [35, 61, 3], [38, 66, 2.6], [36, 70, 1.7]]] },
        { i: 'skirt', m: 'a', gl: 1, p: [[[27, 45], [47, 45], [54, 49], [59, 56, 1], [53, 55], [49, 60, 1], [43, 56], [37, 61, 1], [31, 56], [25, 60, 1], [21, 55], [15, 56, 1], [20, 49]]] },
        { on: 'skirt', m: 'r', p: [[[15, 53], [27, 53], [37, 55], [47, 53], [59, 53], [60, 62], [14, 62]]] },
        { ln: [[32, 48], [30, 54]], c: 2, on: 'skirt' }, { ln: [[42, 48], [44, 54]], c: 2, on: 'skirt' }, { ln: [[24, 49], [21, 53]], c: 2, on: 'skirt' }, { ln: [[50, 49], [53, 53]], c: 2, on: 'skirt' },
        { i: 'sock', b: 'bulb', m: 's', gl: 1, p: [[[27, 40], [47, 40], [48, 44], [45, 48], [29, 48], [26, 44]]] }, { ln: [[26, 42], [48, 43]], c: 1, b: 'bulb', on: 'sock' }, { ln: [[27, 45], [47, 46]], c: 1, b: 'bulb', on: 'sock' },
        { i: 'bulb', b: 'bulb', m: 'b', gw: 1.2, p: [[[37, 1], [50, 4], [58, 15], [57, 26], [51, 34], [46, 40], [28, 40], [23, 34], [17, 26], [16, 15], [24, 4]]] },
        { ln: [[33, 40], [31, 30], [27, 18], [27, 13, 1], [31, 18, 1], [34, 11, 1], [37, 18, 1], [40, 11, 1], [43, 18, 1], [47, 13, 1], [47, 18], [43, 30], [41, 40]], st: 1, c: 'f3', b: 'bulb' },
        { ln: [[22, 10], [19.6, 16], [20, 22]], c: '#ffffff', w: 2, b: 'bulb', on: 'bulb' }, { px: ['ww'], c: { w: '#ffffff' }, at: [21, 26], b: 'bulb' }, { ln: [[54, 26], [50, 32]], c: '#ffffff', b: 'bulb', on: 'bulb' }
      ]
    },

    /* ムシャブト：赤備えの武者カブトムシ。角がそのまま兜の前立て */
    r20: {
      ic: [12, 12],
      col: { r: '#d43a42', k: '#463c66', d: '#4b5a9c', g: '#f2bc3e', w: '#eef0fb', b: '#a5623a', c: '#f8ecd2', n: '#4a62ae', m: '#8a1f38', t: '#f27a80', q: '#e0607a', v: '#c4ecf6', z: ['#4aa0c8', '#8fd8f0', '#bdeefa', '#dcf7ff', '#f2fdff', '#ffffff'] },
      bn: { head: [36, 42], sw: [17, 56], body: [36, 62] },
      eye: { a: '#7a3a0a', i: '#e8901c', l: '#ffd25a', w: '#fff6dc', s: '#d8c0a8', x: '#ffd98a' },
      pose: {
        attack: { all: { sx: 0.98 }, body: [-8, 1, 0], head: [-5, 1, 0] },
        hurt: { body: [6, 1, 3], head: [8, 0, 1] }
      },
      front: [
        /* 攻撃：羽を開いて飛びこみ、太刀すじが残る */
        { i: 'arc', m: 'z', fl: 4, f: 'a', p: [[[33, 2, 1], [17, 8], [5, 24], [1.4, 44], [4, 65, 1], [7.4, 48], [11, 31], [20, 14]]] }, { on: 'arc', d: 1, f: 'a', p: [[[24, 4], [8, 22], [2, 44], [4, 60], [4.6, 44], [10, 25]]] },
        { i: 'hw', m: 'v', k: 1.6, f: 'a', p: [[[46, 44], [56, 34], [68, 32], [71, 40], [66, 50], [54, 54]]] }, { ln: [[48, 45], [60, 40], [69, 39]], c: 2, on: 'hw', f: 'a' }, { ln: [[50, 48], [60, 46], [66, 46]], c: 2, on: 'hw', f: 'a' },
        { i: 'el2', m: 'b', gl: 1, d: -0.4, f: 'a', p: [[[42, 38], [42, 24], [50, 10], [57, 5, 1], [59, 16], [56, 30], [50, 42]]] },
        { i: 'el1', m: 'b', gl: 1, f: 'a', p: [[[46, 42], [52, 27], [62, 16], [70, 14, 1], [70, 26], [63, 38], [53, 46]]] }, { ln: [[52, 38], [60, 27], [67, 18]], c: 4, on: 'el1', f: 'a' },
        /* 羽の殻 */
        { i: 'ely', m: 'b', gl: 1, f: 'nh', p: [[[44, 40], [55, 42], [65, 51], [69, 61], [67, 68, 1], [57, 66], [47, 62]]] }, { ln: [[51, 43], [59, 51], [64, 64]], c: 1, on: 'ely', f: 'nh' }, { ln: [[58, 46], [64, 53], [66.4, 60]], c: 4, on: 'ely', f: 'nh' },
        /* 足 */
        { i: 'legR', m: 'k', f: 'n', t: [[[44, 60, 4], [46, 65, 3.6]]] }, { i: 'shR', m: 'r', f: 'n', p: [[[41, 63], [49, 62], [51, 68], [42, 69]]] }, { i: 'ftR', m: 'k', f: 'n', p: [[[39, 71, 1], [40, 67.4], [47, 66.4], [52, 71, 1]]] },
        { i: 'legL', m: 'k', d: -0.3, f: 'n', t: [[[30, 60, 4], [27, 65, 3.6]]] }, { i: 'shL', m: 'r', d: -0.2, f: 'n', p: [[[23, 63], [31, 63], [31, 69], [23, 68]]] }, { i: 'ftL', m: 'k', d: -0.2, f: 'n', p: [[[20, 71, 1], [21, 67.4], [28, 66.4], [33, 71, 1]]] },
        { i: 'legR', m: 'k', f: 'a', t: [[[43, 60, 4.2], [51, 62, 3.8], [57, 66, 3.4]]] }, { i: 'shR', m: 'r', f: 'a', p: [[[49, 58], [55, 58], [61, 65], [54, 69]]] }, { i: 'ftR', m: 'k', f: 'a', p: [[[54, 71, 1], [56, 67], [62, 65.4], [67, 71, 1]]] },
        { i: 'legL', m: 'k', d: -0.3, f: 'a', t: [[[30, 60, 4.2], [22, 62, 3.8], [18, 66, 3.4]]] }, { i: 'shL', m: 'r', d: -0.1, f: 'a', p: [[[15, 62], [23, 59], [24, 67], [16, 69]]] }, { i: 'ftL', m: 'k', d: -0.2, f: 'a', p: [[[10, 71, 1], [12, 67], [19, 66], [25, 71, 1]]] },
        { i: 'legR', m: 'k', f: 'h', t: [[[42, 62, 4.2], [46, 66, 4], [54, 68, 3]]] }, { i: 'shR', m: 'r', f: 'h', p: [[[41, 65], [49, 63], [52, 70.4, 1], [42, 70.4, 1]]] },
        { i: 'legL', m: 'k', d: -0.3, f: 'h', t: [[[32, 62, 4], [23, 61, 3.8], [22, 66, 3.4]]] }, { i: 'shL', m: 'r', d: -0.1, f: 'h', p: [[[18, 62], [26, 61], [27, 68], [19, 69]]] }, { i: 'ftL', m: 'k', d: -0.2, f: 'h', p: [[[15, 71, 1], [16, 67.4], [24, 66.4], [29, 71, 1]]] },
        /* 草摺・胴・帯 */
        { i: 'ksC', b: 'body', m: 'r', d: -0.5, k: 1.4, p: [[[30, 56, 1], [43, 56, 1], [44, 65, 1], [29, 65, 1]]] },
        { i: 'ksL', b: 'body', m: 'r', k: 1.4, p: [[[24, 56, 1], [33, 58, 1], [31, 67, 1], [17, 64, 1]]] }, { i: 'ksR', b: 'body', m: 'r', k: 1.4, p: [[[40, 58, 1], [49, 56, 1], [57, 64, 1], [43, 67, 1]]] },
        { ln: [[17, 63], [31, 66]], c: 'g3', b: 'body', on: 'ksL' }, { ln: [[43, 66], [57, 63]], c: 'g3', b: 'body', on: 'ksR' },
        { i: 'do', b: 'body', m: 'd', p: [[[25, 42], [48, 42], [51, 50], [48, 58], [36, 60], [25, 58], [22, 50]]] }, { ln: [[24, 51], [36, 53.6], [50, 51]], c: 0, b: 'body', on: 'do' },
        { i: 'obi', b: 'body', m: 'c', k: 1.4, p: [[[23, 54, 1], [36, 57], [50, 54, 1], [49, 58, 1], [36, 61], [24, 58, 1]]] }, { i: 'obk', b: 'body', m: 'c', p: [[[30, 57], [34, 56], [38, 57], [37, 61], [31, 61]]] },
        /* 頭 */
        { i: 'shkR', b: 'head body', m: 'r', d: -0.3, k: 1.3, p: [[[46, 20], [56, 28], [66, 40, 1], [62, 44, 1], [50, 42], [46, 34]]] }, { ln: [[50, 27], [56, 34], [63, 43]], c: 0, b: 'head body', on: 'shkR' }, { ln: [[52, 23], [59, 31], [66, 40]], c: 'g3', b: 'head body', on: 'shkR' },
        { i: 'shkL', b: 'head body', m: 'r', d: -0.4, k: 1.3, p: [[[25, 22], [16, 30], [8, 40, 1], [11, 43.6, 1], [22, 41], [26, 33]]] }, { ln: [[21, 24], [14, 31], [8, 40]], c: 'g3', b: 'head body', on: 'shkL' },
        { i: 'head', b: 'head body', m: 'k', p: [[[35, 22], [48, 26], [51.6, 36], [47, 44], [35, 47], [23, 44], [18.6, 36], [23, 26]]] },
        { eye: [42.5, 37, 4.5, 5.5], b: 'head body', lid: [-3.4, -4.2], look: [-0.8, 0.8] }, { eye: [27, 37, 4, 5.5], sd: -1, b: 'head body', lid: [-4.2, -3.4], look: [-0.8, 0.8] },
        { on: 'head', b: 'head body', m: 'q', fl: 3, e: [[48.6, 42, 1.8, 1.3], [21.4, 42, 1.6, 1.3]] },
        { ln: [[32, 42], [34, 43.4], [36, 42.4], [38, 43.4]], c: 'c3', b: 'head body', f: 'n' },
        { i: 'mouth', b: 'head body', m: 'm', fl: 3, nl: 1, f: 'a', p: [[[29.6, 41, 1], [35, 42.4], [41, 41, 1], [39, 46], [31.6, 46]]] }, { i: 'fg', b: 'head body', m: 'w', fl: 5, nl: 1, f: 'a', q: [[[30.6, 41], [33, 41.4], [32, 43.8]], [[37.6, 41.6], [40, 41], [39, 43.8]]] },
        { ln: [[31, 44], [33, 42], [35, 44], [37, 42], [39, 44]], c: 'c3', b: 'head body', f: 'h' },
        { i: 'cap', b: 'head body', m: 'r', gl: 1, p: [[[18, 30, 1], [19, 21], [26, 13], [37, 10.6], [47, 14], [52, 22], [53, 30, 1], [36, 32]]] },
        { ln: [[25, 14], [22, 21], [21, 30]], c: 1, b: 'head body', on: 'cap' }, { ln: [[43, 13], [46, 21], [46, 30]], c: 1, b: 'head body', on: 'cap' },
        { i: 'rim', b: 'head body', m: 'g', k: 1.4, p: [[[17, 28.6, 1], [27, 30.6], [36, 31.4], [45, 30.4], [54, 28, 1], [54, 30.6, 1], [45, 33], [36, 34], [27, 33.4], [17, 31.4, 1]]] },
        { i: 'hornB', b: 'head body', g: 'horn', m: 'g', gl: 1, t: [[[32, 14, 2.8], [35, 8, 2.3], [40, 4.6, 1.8], [41, 1.4, 0.8]]] },
        { i: 'horn', b: 'head body', m: 'g', gl: 1, t: [[[37, 26, 4.2], [34, 18, 3.6], [29, 11.6, 3], [21, 9, 2.3], [15, 6.4, 1.7], [13, 2, 0.8]]] },
        /* 緒 */
        { i: 'cord', b: 'body', m: 'c', p: [[[35.4, 49], [30, 46], [27.6, 48.4], [29.6, 52], [35.4, 50.4], [41, 52], [43.2, 48.4], [41, 46]]] }, { i: 'cord2', g: 'cord', b: 'body', m: 'c', t: [[[34.6, 51, 1.2], [32.4, 55.6, 1.1]], [[36.4, 51, 1.2], [38.6, 55.6, 1.1]]] },
        /* 大袖と腕 */
        { i: 'arL', b: 'body', m: 'k', d: -0.2, f: 'nh', t: [[[22, 48, 3.2], [17, 54, 3]]] }, { i: 'arL', b: 'body', m: 'k', d: -0.2, f: 'a', t: [[[23, 48, 3.2], [18, 53, 3]]] },
        { i: 'sdL', b: 'body', m: 'r', k: 1.4, d: -0.1, p: [[[25, 42, 1], [14, 41], [7, 52, 1], [20, 56, 1]]] }, { ln: [[7, 51], [20, 55]], c: 'g3', b: 'body', on: 'sdL' }, { ln: [[10, 47], [22, 50]], c: 'c4', b: 'body', on: 'sdL' },
        { i: 'arR', b: 'body', m: 'k', f: 'nh', t: [[[50, 48, 3.2], [55, 55, 3], [49, 58, 2.8]]] }, { i: 'arR', b: 'body', m: 'k', f: 'a', t: [[[50, 48, 3.2], [46, 55, 3], [36, 55, 2.8], [27, 53, 2.8]]] },
        { i: 'sdR', b: 'body', m: 'r', k: 1.4, p: [[[46, 42, 1], [57, 41], [65, 52, 1], [51, 56, 1]]] }, { ln: [[51, 55], [65, 51]], c: 'g3', b: 'body', on: 'sdR' }, { ln: [[49, 50], [62, 47]], c: 'c4', b: 'body', on: 'sdR' },
        /* 刀 */
        { i: 'bl', b: 'sw', m: 'w', fl: 5, f: 'n', q: [[[13.6, 52], [18, 50.4], [4.6, 15], [3, 19]]] }, { i: 'bl2', b: 'sw', g: 'bl', m: 'w', fl: 2, nl: 1, f: 'n', q: [[[16.6, 51], [18.4, 50.4], [4.6, 15]]] },
        { i: 'tsu', b: 'sw', m: 'g', f: 'n', t: [[[11, 54.4, 1.6], [21, 50.6, 1.6]]] }, { i: 'hil', b: 'sw', m: 'n', f: 'n', t: [[[17, 54, 1.8], [20.6, 63, 1.7]]] }, { i: 'haL', m: 'k', f: 'n', e: [[17.6, 57, 3.6, 3.3]] },
        { i: 'bl', m: 'w', fl: 5, f: 'a', q: [[[20, 54.6], [21.4, 59], [3, 67], [1, 66]]] }, { i: 'bl2', g: 'bl', m: 'w', fl: 2, nl: 1, f: 'a', q: [[[21, 57.6], [21.4, 59], [3, 67]]] },
        { i: 'tsu', m: 'g', f: 'a', t: [[[20.6, 52.6, 1.6], [23.4, 60.4, 1.6]]] }, { i: 'hil', m: 'n', f: 'a', t: [[[23.4, 55.6, 1.9], [31, 52.6, 1.8]]] }, { i: 'haL', m: 'k', f: 'a', e: [[26, 54.4, 3.5, 3.3]] },
        { i: 'bl', m: 'w', fl: 5, f: 'h', q: [[[7.4, 46], [11.4, 46], [11.4, 71], [7.4, 71]]] }, { i: 'bl2', g: 'bl', m: 'w', fl: 2, nl: 1, f: 'h', q: [[[10.4, 46], [11.4, 46], [11.4, 71], [10.4, 71]]] },
        { i: 'tsu', m: 'g', f: 'h', t: [[[4.6, 46, 1.6], [14.4, 46, 1.6]]] }, { i: 'hil', m: 'n', f: 'h', t: [[[9.4, 44, 1.9], [9.4, 35, 1.8]]] }, { i: 'arS', m: 'k', f: 'h', t: [[[18, 54, 3], [15, 46, 2.8], [10.4, 41, 2.8]]] }, { i: 'haL', g: 'arS', m: 'k', f: 'h', e: [[10, 41, 3.5, 3.4]] }
      ],
      back: [
        /* 刀と角は体の向こう側 */
        { i: 'bl', m: 'w', fl: 5, q: [[[56, 50], [60, 51.6], [70, 18.6], [68.6, 15]]] }, { i: 'bl2', g: 'bl', m: 'w', fl: 2, nl: 1, q: [[[58.6, 51], [60, 51.6], [70, 18.6]]] }, { i: 'tsu', m: 'g', t: [[[53.6, 51, 1.6], [63, 54.4, 1.6]]] }, { i: 'hil', m: 'n', t: [[[57, 54, 1.8], [54.6, 62, 1.7]]] },
        { i: 'hornB', g: 'horn', m: 'g', gl: 1, d: -0.2, t: [[[41, 9.6, 2.4], [36, 7, 2], [31, 5.4, 1.6], [29.4, 1.6, 0.8]]] }, { i: 'horn', m: 'g', gl: 1, d: -0.1, t: [[[37, 20, 3.4], [39.4, 13, 3], [44, 8.6, 2.5], [51, 7.4, 1.9], [55, 2.4, 0.8]]] },
        { i: 'legL', m: 'k', t: [[[28, 60, 4], [26, 65, 3.6]]] }, { i: 'ftL', m: 'k', p: [[[19, 71, 1], [20, 67], [27, 65.4], [32, 71, 1]]] }, { i: 'legR', m: 'k', d: -0.2, t: [[[44, 60, 4], [46, 65, 3.6]]] }, { i: 'ftR', m: 'k', d: -0.2, p: [[[40, 71, 1], [41, 67], [48, 65.4], [53, 71, 1]]] },
        { i: 'arR', m: 'k', d: -0.2, t: [[[52, 46, 3.2], [58, 53, 3], [58, 57, 3]]] }, { i: 'arL', m: 'k', t: [[[20, 46, 3.2], [13, 53, 3], [13, 59, 3]]] },
        { i: 'sdL', m: 'r', k: 1.4, p: [[[24, 40, 1], [13, 41], [5, 53, 1], [18, 58, 1]]] }, { ln: [[5, 52], [18, 57]], c: 'g3', on: 'sdL' }, { ln: [[8, 48], [20, 52]], c: 'c4', on: 'sdL' },
        { i: 'sdR', m: 'r', k: 1.4, d: -0.2, p: [[[48, 40, 1], [59, 41], [67, 53, 1], [54, 58, 1]]] }, { ln: [[54, 57], [67, 52]], c: 'g3', on: 'sdR' }, { ln: [[52, 52], [64, 48]], c: 'c4', on: 'sdR' },
        /* つやのある羽の殻。まん中の合わせ目 */
        { i: 'ely', m: 'b', gl: 1, p: [[[36, 38], [50, 41], [54, 51], [51, 61], [44, 66.6], [37, 69, 1], [29, 66.6], [21, 61], [18, 51], [22, 41]]] }, { ln: [[36, 38], [37, 69]], c: 0, on: 'ely' },
        { ln: [[26, 44], [23, 52], [26, 60]], c: 4, on: 'ely' }, { ln: [[43, 45], [46, 53], [43, 61]], c: 2, on: 'ely' },
        /* 兜の後ろ：しころ3段 */
        { i: 'shk', m: 'r', k: 1.2, p: [[[21, 24, 1], [51, 24, 1], [57, 33], [63, 42, 1], [50, 45], [36, 46], [22, 45], [9, 42, 1], [15, 33]]] },
        { ln: [[17, 31], [36, 34.6], [55, 31]], c: 'g3', on: 'shk' }, { ln: [[13, 36.6], [36, 40.4], [59, 36.6]], c: 'g3', on: 'shk' }, { ln: [[9, 41], [22, 44], [36, 45], [50, 44], [63, 41]], c: 'g3', on: 'shk' },
        { i: 'cap', m: 'r', gl: 1, p: [[[19, 29, 1], [20, 21], [27, 13.4], [36, 11.4], [45, 13.4], [52, 21], [53, 29, 1], [36, 32]]] }, { ln: [[30, 12], [25, 20], [24, 30]], c: 1, on: 'cap' }, { ln: [[36, 11], [36, 32]], c: 1, on: 'cap' }, { ln: [[42, 12], [47, 20], [48, 30]], c: 1, on: 'cap' },
        { i: 'knob', m: 'g', e: [[35, 13.4, 2.6, 2]] },
        /* 総角（あげまき）の結び */
        { i: 'ag', m: 'c', p: [[[36, 48.6], [29, 44.6], [26, 48], [29, 52.4], [36, 49.6], [43, 52.4], [46, 48], [43, 44.6]]] }, { i: 'agt', m: 'c', t: [[[35, 50, 1.7], [32, 56, 1.6], [32.4, 61, 1.8]], [[37, 50, 1.7], [40, 56, 1.6], [39.6, 61, 1.8]]] }, { i: 'agk', m: 'c', e: [[36, 49, 2.6, 2.4]] }
      ]
    }
  };

  /* ============================================================
     写真が1枚も無い子の仮の姿：段ボール箱をかぶった「だれか」。
     箱の色・テープ・中の子の色・印刷・頭の飾りが種で変わる（同じ種なら毎回同じ子）。
     v が付いた部品は、その飾り／印刷を引いた子だけに出す
     ============================================================ */
  const BOX = {
    pick: {
      f: ['#d6a86e', '#e6dcc4', '#c08f60', '#c9b48e'],
      s: ['#f08a5a', '#5aa9e6', '#7cc46a', '#b48ae6', '#f2c14a', '#f08fb0', '#5fcabc', '#8e98c4'],
      t: ['#e85a4c', '#3f9ad8', '#52b36a', '#f0b83a', '#9a6ad0'],
      top: ['ears', 'sprout', 'bow', 'horn', 'bulb'],
      mark: ['glass', 'arrow', 'heart', 'star']
    },
    iris: [{ a: '#a85a10', i: '#f0a020', l: '#ffe27a', x: '#ffe88a' }, { a: '#1c5a8a', i: '#2f9ade', l: '#a8e6ff', x: '#c4f0ff' }, { a: '#2c6a1c', i: '#5cc03a', l: '#d8f68a', x: '#e4ffa0' }, { a: '#8a2450', i: '#e8508a', l: '#ffc0d8', x: '#ffd4e4' }],
    col: { d: '#3a2c48', w: '#fffdf4', k: '#5a3a30', r: '#e8607a', g: '#6cc04a', y: '#ffd23a', p: '#ffb0b8' },
    bn: { box: [38, 64], top: [38, 25], eyes: [28, 44] },
    pose: {
      normal: { all: { dy: 1 } }, back: { all: { dy: 1 } },
      attack: { all: { lean: 0.08, dx: -1, sx: 0.96, sy: 1 }, box: [-5, -1, -3], top: [-6, 0, 1], eyes: [0, 0, -4] },
      hurt: { all: { lean: -0.06, dx: 1, dy: 1 }, box: [3, 0, 0], top: [16, 3, 5] }
    },
    front: [
      { i: 'armL', m: 's', d: -0.3, f: 'n', t: [[[13, 46, 3.4], [7, 51, 3.4], [6, 56, 4]]] },
      { i: 'armL', m: 's', d: -0.3, f: 'a', t: [[[13, 47, 3.6], [7.4, 41, 3.6], [8.4, 31, 4.6]]] },
      { i: 'armL', m: 's', d: -0.3, f: 'h', t: [[[15, 48, 3.4], [9, 45, 3.4], [7.4, 39, 4]]] },
      { i: 'footF', m: 's', d: -0.4, k: 1.4, p: [[[14, 70, 1], [14, 66], [18, 61], [28, 61], [31, 66], [31, 70, 1]]] },
      { i: 'foot', m: 's', k: 1.4, p: [[[36, 70, 1], [36, 66], [40, 61], [51, 61], [54, 66], [54, 70, 1]]] },

      { i: 'top', v: 'ears', b: 'top', m: 's', d: -0.2, p: [[[17, 27, 1], [19, 9, 1], [33, 24, 1]]] }, { v: 'ears', b: 'top', on: 'top', m: 'p', p: [[[20, 25, 1], [21, 14, 1], [29, 24, 1]]] },
      { i: 'top2', v: 'ears', b: 'top', m: 's', p: [[[42, 27, 1], [51, 7, 1], [59, 26, 1]]] }, { v: 'ears', b: 'top', on: 'top2', m: 'p', p: [[[46, 26, 1], [51, 12, 1], [55, 25, 1]]] },
      { i: 'top', v: 'sprout', b: 'top', m: 'g', t: [[[39, 27, 1.8], [38, 20, 1.5], [36, 14, 1.4]]] },
      { i: 'leaf', v: 'sprout', b: 'top', m: 'g', d: 0.2, p: [[[37, 14, 1], [31, 5], [20, 5, 1], [25, 14]]] }, { i: 'leaf2', v: 'sprout', b: 'top', m: 'g', p: [[[36, 14, 1], [42, 3], [54, 2, 1], [48, 13]]] },
      { v: 'sprout', b: 'top', ln: [[35, 13], [29, 9], [24, 7]], c: 2, on: 'leaf' }, { v: 'sprout', b: 'top', ln: [[38, 12], [44, 7], [50, 4]], c: 2, on: 'leaf2' },
      { i: 'horn', v: 'horn', b: 'top', m: 'w', p: [[[30, 27, 1], [34, 14], [46, 3, 1], [46, 16], [46, 27, 1]]] },
      { v: 'horn', b: 'top', ln: [[32, 21], [38, 23], [46, 20]], c: 2, on: 'horn' }, { v: 'horn', b: 'top', ln: [[35, 14], [40, 16], [46, 13]], c: 2, on: 'horn' },
      { i: 'stem', v: 'bulb', b: 'top', m: 'k', t: [[[38, 27, 1.3], [40, 18, 1.2], [38, 11, 1.2]]] }, { i: 'lamp', v: 'bulb', b: 'top', m: 't', gl: 1, e: [[38, 7, 5.4, 5.4]] },

      { i: 'lidH', b: 'box', m: 'f', d: -0.2, f: 'h', q: [[[45, 31], [61, 28], [68, 17], [55, 17]]] },
      { i: 'side', b: 'box', m: 'f', d: -1.0, k: 2.4, f: 'na', q: [[[44, 28], [62, 25], [65, 60], [46, 65]]] },
      { i: 'side', b: 'box', m: 'f', d: -1.0, k: 2.4, f: 'h', q: [[[44, 31], [61, 28], [58, 44], [66, 60], [46, 65], [43, 46]]] },
      { i: 'topf', b: 'box', m: 'f', d: 0.5, k: 2.4, f: 'na', q: [[[13, 27], [31, 22], [62, 25], [45, 29]]] },
      { i: 'topf', b: 'box', m: 'f', d: 0.5, k: 2.4, f: 'h', q: [[[14, 30], [31, 25], [61, 28], [45, 32], [30, 35]]] },
      { i: 'face', b: 'box', m: 'f', k: 2.6, f: 'na', q: [[[13, 27], [45, 29], [47, 65], [9, 62]]] },
      { i: 'face', b: 'box', m: 'f', k: 2.6, f: 'h', q: [[[14, 30], [30, 35], [45, 32], [44, 47], [47, 65], [30, 61], [8, 62], [12, 48]]] },
      { b: 'box', on: 'topf', m: 't', q: [[[25, 28], [32, 29], [49, 24], [42, 22]]] }, { b: 'box', on: 'face', m: 't', f: 'na', q: [[[25, 27], [32, 27], [32, 32], [30, 31], [28, 33], [26, 31], [25, 32]]] }, { b: 'box', on: 'face', m: 't', f: 'h', q: [[[25, 27], [33, 27], [33, 38], [30, 36], [28, 39], [25, 36]]] },
      { ln: [[14, 38], [19, 36]], c: 1, b: 'box', on: 'face', f: 'h' }, { ln: [[37, 53], [42, 50], [47, 51]], c: 1, b: 'box', on: 'face', f: 'h' }, { ln: [[52, 38], [56, 42], [55, 48]], c: 1, b: 'box', on: 'side', f: 'h' }, { ln: [[10, 55], [15, 53], [18, 56]], c: 1, b: 'box', on: 'face', f: 'h' },
      { ln: [[50, 33], [58, 31.6]], c: 1, b: 'box', on: 'side', f: 'na' }, { ln: [[50, 34], [58, 32.6]], c: 1, b: 'box', on: 'side', f: 'na' },

      { i: 'hole', b: 'eyes box', m: 'd', fl: 1, p: [[[13, 41], [17, 36], [38, 37], [42, 41], [42, 48], [38, 52], [17, 51], [13, 47]]] },
      { eye: [34, 44, 5, 6], b: 'eyes box' }, { eye: [21, 43.4, 4.5, 6], sd: -1, b: 'eyes box' },
      { i: 'mouth', b: 'box', m: 'd', fl: 1, f: 'a', q: [[[12, 53], [17, 50], [21, 54], [25, 50], [29, 54], [33, 51], [37, 55], [42, 52], [43, 62], [39, 60], [36, 64], [32, 60], [28, 63], [24, 59], [20, 62], [16, 59], [12, 61]]] },
      { b: 'box', on: 'mouth', m: 'r', fl: 3, f: 'a', e: [[29, 60, 6, 3]] },

      { v: 'glass', f: 'nh', b: 'box', px: ['kkkkkkk', 'kkkkkkk', '.kkkkk.', '..kkk..', '...k...', '...k...', '.kkkkk.'], c: { k: 'k1' }, at: [34, 54], on: 'face' },
      { v: 'arrow', f: 'nh', b: 'box', px: ['...k...', '..kkk..', '.kkkkk.', '..kkk..', '..kkk..', '.......', 'kkkkkkk'], c: { k: 'k1' }, at: [34, 54], on: 'face' },
      { v: 'heart', f: 'nh', b: 'box', px: ['.rr.rr.', 'rrrrrrr', 'rrrrrrr', '.rrrrr.', '..rrr..', '...r...'], c: { r: 'r3' }, at: [34, 55], on: 'face' },
      { v: 'star', f: 'nh', b: 'box', px: ['...k...', '...k...', 'kkkkkkk', '.kkkkk.', '..kkk..', '.kk.kk.', '.k...k.'], c: { k: 't3' }, at: [34, 54], on: 'face' },

      { i: 'top', v: 'bow', b: 'top', m: 't', p: [[[38, 21, 1], [27, 10], [20, 14], [22, 26], [30, 27]], [[38, 21, 1], [48, 9], [57, 12], [56, 24], [48, 26]]] }, { i: 'knot', v: 'bow', b: 'top', m: 't', d: 0.3, e: [[38, 21, 4.6, 5]] },
      { v: 'bow', b: 'top', ln: [[33, 20], [27, 18]], c: 1, on: 'top' }, { v: 'bow', b: 'top', ln: [[43, 20], [50, 17]], c: 1, on: 'top' },

      { i: 'armR', m: 's', f: 'n', t: [[[58, 45, 3.6], [64, 50, 3.6], [64, 56, 4.2]]] },
      { i: 'armR', m: 's', f: 'a', t: [[[58, 46, 3.8], [64, 40, 3.6], [62.6, 30, 4.8]]] },
      { i: 'armR', m: 's', f: 'h', t: [[[57, 47, 3.6], [64, 44, 3.6], [66, 38, 4.2]]] },
      { i: 'fgR', g: 'armR', m: 's', f: 'a', t: [[[59.4, 28, 2], [57.6, 22.6, 1.7]], [[62.8, 26.6, 2], [63, 20.6, 1.7]], [[66, 28, 2], [68, 23, 1.7]]] },
      { i: 'fgL', g: 'armL', m: 's', d: -0.3, f: 'a', t: [[[5, 29, 2], [3.2, 23.6, 1.7]], [[8.4, 27.6, 2], [8.6, 21.6, 1.7]], [[11.6, 29, 2], [13.6, 24, 1.7]]] }
    ],
    back: [
      { i: 'footF', m: 's', d: -0.4, k: 1.4, p: [[[42, 70, 1], [42, 66], [46, 61], [56, 61], [59, 66], [59, 70, 1]]] },
      { i: 'foot', m: 's', k: 1.4, p: [[[20, 70, 1], [20, 66], [24, 61], [35, 61], [38, 66], [38, 70, 1]]] },
      { i: 'armR', m: 's', d: -0.3, t: [[[59, 45, 3.4], [65, 50, 3.2], [65, 55, 3.8]]] },
      { i: 'top2', v: 'ears', m: 's', d: -0.2, p: [[[42, 24, 1], [54, 9, 1], [59, 26, 1]]] }, { i: 'top', v: 'ears', m: 's', p: [[[18, 27, 1], [24, 7, 1], [36, 25, 1]]] },
      { i: 'top', v: 'sprout', m: 'g', t: [[[39, 27, 1.8], [40, 20, 1.5], [42, 14, 1.4]]] },
      { i: 'leaf2', v: 'sprout', m: 'g', p: [[[41, 14, 1], [47, 5], [58, 5, 1], [53, 14]]] }, { i: 'leaf', v: 'sprout', m: 'g', d: 0.2, p: [[[42, 14, 1], [36, 3], [24, 2, 1], [30, 13]]] },
      { v: 'sprout', ln: [[40, 12], [34, 7], [28, 4]], c: 2, on: 'leaf' }, { v: 'sprout', ln: [[43, 13], [49, 9], [54, 7]], c: 2, on: 'leaf2' },
      { i: 'horn', v: 'horn', m: 'w', p: [[[48, 27, 1], [44, 14], [32, 3, 1], [32, 16], [32, 27, 1]]] }, { v: 'horn', ln: [[46, 21], [40, 23], [32, 20]], c: 2, on: 'horn' }, { v: 'horn', ln: [[43, 14], [38, 16], [32, 13]], c: 2, on: 'horn' },
      { i: 'stem', v: 'bulb', m: 'k', t: [[[40, 27, 1.3], [38, 18, 1.2], [40, 11, 1.2]]] }, { i: 'lamp', v: 'bulb', m: 't', gl: 1, e: [[40, 7, 5.4, 5.4]] },
      { i: 'side', m: 'f', d: -1.0, k: 2.4, q: [[[46, 29], [62, 25], [64, 60], [48, 65]]] },
      { i: 'topf', m: 'f', d: 0.5, k: 2.4, q: [[[14, 27], [32, 22], [62, 25], [46, 30]]] },
      { i: 'face', m: 'f', k: 2.6, q: [[[14, 27], [46, 29], [48, 65], [10, 62]]] },
      { on: 'topf', m: 't', q: [[[26, 28], [33, 29], [50, 24], [43, 22]]] }, { on: 'face', m: 't', q: [[[26, 27], [33, 27], [33, 34], [31, 32.6], [29.4, 34.6], [27.6, 32.6], [26, 34]]] },
      { i: 'label', m: 'w', fl: 4, nl: 1, q: [[[17, 38], [42, 39], [43, 56], [16, 55]]] },
      { on: 'label', m: 't', fl: 3, q: [[[17, 38], [42, 39], [42, 42], [17, 41]]] },
      { px: ['.kkk.', 'k...k', '....k', '...k.', '..k..', '..k..', '.....', '..k..'], c: { k: 'k2' }, at: [20, 45] }, { ln: [[29, 46], [39, 46.4]], c: 'k3' }, { ln: [[29, 49], [36, 49.2]], c: 'k3' }, { ln: [[29, 52], [39, 52.4]], c: 'k3' },
      { ln: [[51, 34], [59, 32]], c: 1, on: 'side' }, { ln: [[51, 35], [59, 33]], c: 1, on: 'side' },
      { i: 'tail', m: 's', t: [[[17, 62, 3.4], [7, 62, 3.2], [4.6, 54, 2.8], [8, 47, 3.4]]] },
      { i: 'top', v: 'bow', m: 't', p: [[[40, 21, 1], [29, 10], [22, 14], [23, 26], [32, 27]], [[40, 21, 1], [50, 9], [58, 12], [57, 24], [50, 26]]] }, { i: 'knot', v: 'bow', m: 't', d: 0.3, e: [[40, 21, 4.6, 5]] }, { v: 'bow', ln: [[35, 20], [29, 18]], c: 1, on: 'top' }, { v: 'bow', ln: [[45, 20], [52, 17]], c: 1, on: 'top' },
      { i: 'armL', m: 's', t: [[[13, 45, 3.6], [6.6, 40, 3.4], [6, 34, 4]]], f: 'x' }
    ]
  };
  function boxDef(seed, hex) {
    const pick = (a, k) => a[Math.floor(hash3(seed, k, 77) * a.length)], K = BOX.pick;
    const v = [pick(K.top, 1), pick(K.mark, 2)], mine = l => l.filter(s => !s.v || v.includes(s.v));
    return { col: Object.assign({}, BOX.col, { f: pick(K.f, 3), s: hex || pick(K.s, 4), t: pick(K.t, 5) }), eye: pick(BOX.iris, 6), bn: BOX.bn, pose: BOX.pose, front: mine(BOX.front), back: mine(BOX.back) };
  }

  /* ---------- canvas にする（UP 倍に広げる。ぼかさん） ---------- */
  let big = null;                                   /* 広げる作業場も1つを使い回す */
  function toCanvas(px) {
    const c = mkCv(SIZE, SIZE), g = c.getContext('2d'), s = new Uint32Array(px.buffer);
    big = big || g.createImageData(SIZE, SIZE);
    const d = new Uint32Array(big.data.buffer);
    for (let y = 0; y < N; y++) {
      const o = y * UP * SIZE;
      for (let x = 0; x < SIZE; x++) d[o + x] = s[y * N + (x / UP | 0)];
      for (let k = 1; k < UP; k++) d.copyWithin(o + k * SIZE, o, o + SIZE);
    }
    g.putImageData(big, 0, 0);
    return c;
  }
  const once = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key); };
  /* 絵の名前は通信でも届く。'constructor' みたいな名前で表の外を引かんように、自分の持ち物かだけを見る */
  const has = id => Object.prototype.hasOwnProperty.call(ART, id);

  const cells = new Map(), sets = new Map(), icons = new Map(), boxes = new Map();
  const cell = (id, p) => once(cells, id + ' ' + p, () => toCanvas(raster(ART[id], p)));
  /* 1枚だけ欲しい時はこっち。4枚とも作るより早い */
  const image = (id, pose) => (has(id) && POSES.includes(pose) ? cell(id, pose) : null);
  /* 1体ぶん4枚。同じ id には必ず同じ canvas を返す（描くのは最初の1回だけ）。知らん id は null */
  const images = id => (has(id) ? once(sets, id, () => { const o = {}; for (const p of POSES) o[p] = cell(id, p); return o; }) : null);
  /* 一覧に出す顔。通常の絵の ART[id].ic から 40×40 ドットを、広げずに切り出す */
  const icon = id => (has(id) ? once(icons, id, () => {
    const c = mkCv(ICON, ICON), g = c.getContext('2d'), [x, y] = ART[id].ic;
    g.imageSmoothingEnabled = false;
    g.drawImage(cell(id, 'normal'), x * UP, y * UP, ICON * UP, ICON * UP, 0, 0, ICON, ICON);
    return c;
  }) : null);
  /* 全員ぶんを少しずつ先に描いておく。題名の画面などで毎フレーム warm(4) と呼んでおけば、
     編成を開いた時に待たせん。1回に最低1枚は進める。戻り値は残りの枚数（0 で終わり） */
  function warm(ms) {
    const end = performance.now() + (ms || 0);
    let left = 0, n = 0;
    for (const p of ['normal', 'back', 'attack', 'hurt']) for (const id of Object.keys(ART)) {
      if (cells.has(id + ' ' + p)) continue;
      if (!n || performance.now() < end) { cell(id, p); n++; } else left++;
    }
    return left;
  }
  /* 仮の姿。seed は数でも文字でもよい。hex を渡せば中の子がその色になる（タイプの色など） */
  function placeholder(seed, hex) {
    const n = typeof seed === 'number' ? seed | 0 : Array.from(String(seed)).reduce((a, c) => (Math.imul(a, 33) + c.codePointAt(0)) | 0, 11);
    const col = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex : null;
    return once(boxes, n + (col || ''), () => { const d = boxDef(n, col), o = {}; for (const p of POSES) o[p] = toCanvas(raster(d, p)); return o; });
  }

  return {
    N, SIZE, ICON, POSES, ids: () => Object.keys(ART), images, image, icon, placeholder, warm,
    /* canvas の要らん検査用（Node でも動く）。{w,h,data} の生の画素 */
    rgba: (id, pose) => (has(id) ? { w: N, h: N, data: raster(ART[id], pose) } : null),
    boxRgba: (seed, pose, hex) => ({ w: N, h: N, data: raster(boxDef(seed | 0, hex), pose) }),
    ART
  };
})();

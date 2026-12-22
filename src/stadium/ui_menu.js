/* ============================================================
   四皇スタジアム：タイトル・ひとりで・四皇チャレンジ・せってい・あそびかた

   ここがやるのは「試合の支度」まで。支度ができたら StLocal で試合の口を作って、対戦画面へ渡す。
   - 描画の輪は StApp の1本だけ。画面ごとの動きは、返した tick(dt,t) の中だけで進める
   - 数字（倍率・ターン数）は StCfg.RULE から作る。直書きすると、ルールを直した時に説明だけ嘘になる
   - 音は名前で頼むだけ。音ラボの割り当てには指1本触れん（掟8）
   ============================================================ */
const StUIMenu = (() => {
  const { FORMATS, CPU_JP, RULE, SIDE, RANGE_JP, RANGE_ICON, RANGE_COL, BEATS, SHOUT, clamp } = StCfg;
  const { el, put, fill, btn, arm, seg, toggle, slider, toast, icon, ui } = StKit;

  /* ============================================================
     0. 小道具
     ============================================================ */
  const TAU = Math.PI * 2;
  const opt = () => StSave.d.opt;
  const myName = () => StSave.d.name || 'あなた';
  const pct = v => Math.round(v * 100) + '%';
  const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches;
  const DPR = () => clamp(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, 1, 2);        // 3倍のスマホでも2倍で描く。目には同じで、塗る量は半分以下
  const ease = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const pop = t => (t <= 0 ? 0 : t >= 1 ? 1 : 1 + 0.35 * Math.sin(t * Math.PI) * (1 - t) - Math.pow(1 - t, 3));      // ぽんっと出て、少し行きすぎて戻る
  const seg01 = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
  const FONT = '"DotGothic16","MS Gothic","Hiragino Kaku Gothic ProN",monospace';
  const LOSES = Object.fromEntries(Object.entries(BEATS).map(([a, b]) => [b, a]));                    // その分類に撃ち勝つ分類

  /* 2度タップよけ。次の画面や札の大ボタンは、たいてい今押した所と同じ場所に出る。「対戦スタート」の2度めで見せ合いが丸ごと飛び、
     あそびかたを連打でめくると勝手に試合が始まった。出た直後は透明な板で受けとめて、指が止まったら外す（長くても1秒ちょっと）。
     数え始めは、新しい画面が1枚描けてから。画面づくりに手間どる端末では、描く前に時間が切れて素通りする */
  let braced = null;
  function brace() {
    if (braced) braced();
    const d = el('div.mn-brace'); let tm = 0, t0 = 0;
    const end = () => { clearTimeout(tm); d.remove(); if (braced === end) braced = null; }, wait = () => { clearTimeout(tm); tm = setTimeout(end, 320); };
    d.addEventListener('pointerdown', () => { if (!t0 || performance.now() - t0 < 1000) wait(); });
    braced = end; document.body.append(d); tm = setTimeout(end, 1500);      // 画面が裏に回って絵が出ん時も、必ず外れる
    requestAnimationFrame(() => requestAnimationFrame(() => { if (braced === end) { t0 = performance.now(); wait(); } }));
  }
  const sheet = o => { const h = StKit.sheet({ ...o, onClose: v => { if (o.onClose) o.onClose(v); brace(); } }); brace(); return h; };

  /* 試合の種。毎回ちがう試合にするためだけに時計を見る（試合の中では一切使わん） */
  let nth = 0;
  const newSeed = () => (Math.imul(StSave.d.record.games + 1, 2654435761) ^ Math.floor(Date.now()) ^ Math.imul(++nth, 40503)) >>> 0 || 1;

  const song = name => { try { StSound.bgm.play(name); } catch (e) { /* 曲が無くても遊べる */ } };
  const jingle = name => { try { StSound.ev(name); } catch (e) { /* 同上 */ } };
  const hasSong = id => { try { return (StSound.TRACKS || []).some(t => t.id === id); } catch (e) { return false; } };
  const songFor = (fmt, boss) => [boss ? 'champion' : { double: 'battle2', tag: 'battle2', royal: 'royal' }[fmt], 'battle'].find(id => id && hasSong(id)) || 'battle';

  /* 前に選んだ支度。保存が捨てても（別の版の保存・初期化）、既定値で必ず動く */
  function mem(k, def) {
    const o = opt(), all = o.solo && typeof o.solo === 'object' ? o.solo : (o.solo = {}), was = all[k] && typeof all[k] === 'object' ? all[k] : {}, out = all[k] = {};
    for (const n in def) out[n] = typeof was[n] === typeof def[n] && Array.isArray(was[n]) === Array.isArray(def[n]) ? was[n] : def[n];
    if ('fmt' in def && !FORMATS[out.fmt]) out.fmt = def.fmt;
    if ('level' in def) out.level = clamp(Math.round(out.level) || 0, 0, CPU_JP.length - 1);
    return out;
  }

  /* 大画面では中身ごと CSS の zoom で大きくする。その分、キャンバスも細かく描かんとぼやける */
  const zoomOf = e => e.currentCSSZoom || 1;
  /* canvas を置き場所の大きさに合わせる。変わった時だけ作り直す（毎コマ width を書くと絵が消える） */
  function fitCv(cv, R) {
    R *= zoomOf(cv);
    const w = cv.clientWidth, h = cv.clientHeight, W = Math.round(w * R), H = Math.round(h * R);
    if (!w || !h) return null;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d'); g.setTransform(R, 0, 0, R, 0, 0);
    return { g, w, h };
  }

  const head = (title, ...right) => el('div.bar', null, el('button.btn.small.ghost.mn-back', { type: 'button', 'aria-label': 'もどる', on: { click: () => { ui('ui_tab'); StApp.back(); } } }, '←'), el('h1.grow.cut', null, title), right);

  /* canvas に字を書く。背景が明るくても読めるように、必ずふちを付ける */
  function tx(g, str, x, y, size, col, o) {
    o = o || {};
    g.font = size + 'px ' + FONT; g.textAlign = o.al || 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    if (o.edge !== 0) { g.lineWidth = o.edge || Math.max(3, size * 0.26); g.strokeStyle = o.ec || '#04060f'; g.strokeText(str, x, y); }
    g.fillStyle = col || '#eef3ff'; g.fillText(str, x, y);
  }
  /* ドット枠の札 */
  function plate(g, x, y, w, h, bg, bd) {
    x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
    g.fillStyle = bd || '#02040c'; g.fillRect(x, y - 2, w, h + 4); g.fillRect(x - 2, y, w + 4, h); g.fillStyle = bg; g.fillRect(x, y, w, h);
  }

  /* ============================================================
     1. ロゴ

     字は自前の太いドット文字。Web のフォントに頼ると、届くまでの間と、届かん場所（オフライン）で別の顔になる。
     塗る形 → 切り抜く形 → 重ねる形 の順。座標は1字ごとのドット。
     ============================================================ */
  const box4 = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const GLYPH = {
    '四': { w: 58, a: [[[1, 3], [57, 3], [56, 50], [2, 50]]], x: [[[9, 11], [49, 11], [48, 42], [10, 42]]],
      b: [[[17, 9], [25, 9], [25, 22], [21, 32], [14, 37], [9, 37], [9, 30], [14, 26], [17, 19]], [[32, 9], [40, 9], [40, 24], [42, 27], [50, 27], [49, 36], [37, 36], [32, 30]]] },
    '皇': { w: 60, a: [[[25, 0], [36, 0], [33, 7], [22, 7]], box4(10, 6, 40, 21)], x: [box4(18, 11, 24, 4), box4(18, 19, 24, 4)],
      b: [box4(5, 30, 50, 7), box4(25, 30, 10, 18), box4(9, 40, 42, 5), [[1, 48], [59, 48], [60, 56], [0, 56]]] },
    'ス': { w: 30, a: [box4(2, 1, 24, 7), [[19, 3], [28, 3], [24, 13], [18, 21], [6, 30], [0, 25], [10, 18], [16, 10]], [[14, 18], [20, 13], [31, 24], [25, 30]]] },
    'タ': { w: 30, a: [[[9, 0], [16, 0], [13, 8], [5, 17], [0, 12], [6, 6]], box4(10, 3, 18, 6), [[21, 3], [29, 3], [27, 13], [20, 22], [9, 30], [4, 25], [14, 18], [20, 10]], [[9, 15], [13, 10], [23, 17], [19, 22]]] },
    'ジ': { w: 31, a: [[[3, 6], [7, 1], [15, 6], [11, 11]], [[0, 14], [4, 9], [12, 14], [8, 19]], [[1, 23], [11, 21], [19, 16], [23, 9], [29, 12], [24, 21], [14, 28], [2, 30]], [[19, 2], [23, 0], [26, 5], [22, 7]], [[26, 0], [30, -2], [33, 3], [29, 5]]] },
    'ア': { w: 30, a: [box4(1, 2, 28, 7), [[21, 2], [29, 2], [29, 8], [20, 16], [16, 11], [21, 7]], [[11, 11], [18, 11], [17, 20], [9, 30], [3, 25], [11, 18]]] },
    'ム': { w: 31, a: [[[11, 0], [19, 1], [11, 21], [3, 21]], [[1, 20], [23, 18], [24, 25], [2, 28]], [[18, 12], [24, 9], [31, 25], [24, 29]]] }
  };
  const LW = 192, LH = 128;
  const logoArt = {};

  /* crown: 冠だけを焼く（殿堂の間・王者の札） */
  function bakeLogo(crown) {
    if (logoArt[!!crown]) return logoArt[!!crown];
    const N = LW * LH, poly = (g, p, ox, oy) => { g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(ox + q[0], oy + q[1]) : g.moveTo(ox + q[0], oy + q[1]))); g.closePath(); g.fill(); };
    /* 描いた形を、ドットの有る無しに直す（ふちの半透明を残すと、拡大した時にぼやけて見える） */
    const mask = draw => { const c = mkCv(LW, LH), g = c.getContext('2d'); g.fillStyle = '#fff'; draw(g); const d = g.getImageData(0, 0, LW, LH).data, m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = d[i * 4 + 3] > 127 ? 1 : 0; return m; };
    const write = (str, y, gap) => g => {
      let x = Math.round((LW - Array.from(str).reduce((a, c) => a + GLYPH[c].w + gap, -gap)) / 2);
      for (const ch of str) {
        const L = GLYPH[ch];
        for (const p of L.a) poly(g, p, x, y);
        g.globalCompositeOperation = 'destination-out'; for (const p of L.x || []) poly(g, p, x, y);
        g.globalCompositeOperation = 'source-over'; for (const p of L.b || []) poly(g, p, x, y);
        x += L.w + gap;
      }
    };
    const grow = (m, r) => { const o = new Uint8Array(N), rr = r * r + r * 0.6; for (let y = 0; y < LH; y++) for (let x = 0; x < LW; x++) if (m[y * LW + x]) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const X = x + i, Y = y + j; if (i * i + j * j <= rr && X >= 0 && X < LW && Y >= 0 && Y < LH) o[Y * LW + X] = 1; } return o; };
    const drop = (m, n) => { const o = m.slice(); for (let i = N - 1; i >= 0; i--) for (let k = 1; k <= n && !o[i]; k++) if (i - k * LW >= 0 && m[i - k * LW]) o[i] = 1; return o; };
    const edge = (m, up) => { const o = new Uint8Array(N), d = up ? -LW : LW; for (let i = 0; i < N; i++) if (m[i] && !m[i + d]) o[i] = 1; return o; };
    const any = (...ms) => { const o = new Uint8Array(N); for (const m of ms) for (let i = 0; i < N; i++) o[i] |= m[i]; return o; };
    const out = mkCv(LW, LH), G = out.getContext('2d'), im = G.createImageData(LW, LH);
    /* col は1色か、[割合, 色] の並び（上から下へ）。同じ割合を2つ続けると、金属の映り込みの段になる */
    const paint = (m, col, y0, y1) => { for (let y = 0; y < LH; y++) {
      let c = null;
      if (typeof col === 'string') c = hexRGB(col);
      else { const t = clamp((y - y0) / (y1 - y0), 0, 1); let i = 1; while (i < col.length - 1 && t > col[i][0]) i++; const a = col[i - 1], b = col[i], k = (t - a[0]) / (b[0] - a[0] || 1), A = hexRGB(a[1]), B = hexRGB(b[1]); c = A.map((v, j) => v + (B[j] - v) * clamp(k, 0, 1)); }
      for (let x = 0; x < LW; x++) if (m[y * LW + x]) { const i = (y * LW + x) * 4; im.data[i] = c[0]; im.data[i + 1] = c[1]; im.data[i + 2] = c[2]; im.data[i + 3] = 255; }
    } };
    const CX = LW / 2, CY = 8, Y1 = 30, Y2 = 90, GEMS = [[-32, 5, 0], [-11, 1, 1], [11, 1, 2], [32, 5, 3]];
    const none = () => {}, A = mask(crown ? none : write('四皇', Y1, 6)), B = mask(crown ? none : write('スタジアム', Y2, 5));
    const C = mask(g => { poly(g, [[-28, 24], [-32, 6], [-20, 14], [-11, 1], [0, 12], [11, 1], [20, 14], [32, 6], [28, 24]], CX, CY); for (const [x, y] of GEMS) { g.beginPath(); g.arc(CX + x, CY + y, 4.2, 0, TAU); g.fill(); } });
    const face = any(A, B, C), rim = grow(face, 4), inner = grow(face, 2);
    paint(drop(grow(face, 5), 4), '#04060f'); paint(drop(rim, 3), '#5a2a06');
    paint(rim, [[0, '#ffe9a0'], [0.5, '#ffc83a'], [1, '#c97a10']], 0, LH);
    /* 字の中の穴にまで金のふちが回ると、読みにくくなる。外から届かん所は紺で埋める */
    const reach = new Uint8Array(N), stack = [0]; reach[0] = 1;
    while (stack.length) { const i = stack.pop(), x = i % LW; for (const j of [x ? i - 1 : -1, x < LW - 1 ? i + 1 : -1, i - LW, i + LW]) if (j >= 0 && j < N && !reach[j] && !inner[j]) { reach[j] = 1; stack.push(j); } }
    paint(reach.map(v => 1 - v), '#101a46');
    paint(drop(A, 1), '#7a3a04'); paint(A, [[0, '#fffbe2'], [0.46, '#ffd84f'], [0.46, '#f2960f'], [1, '#ffd257']], Y1, Y1 + 56); paint(edge(A, true), '#ffffff'); paint(edge(A), '#b85c06');
    paint(B, [[0, '#ffffff'], [0.5, '#d8ecff'], [0.5, '#7db8f5'], [1, '#e6f5ff']], Y2, Y2 + 30); paint(edge(B, true), '#ffffff'); paint(edge(B), '#3a6cc0');
    paint(C, [[0, '#fff3b8'], [0.5, '#ffcf42'], [1, '#e08a12']], CY, CY + 24); paint(edge(C, true), '#fffbe0');
    G.putImageData(im, 0, 0);
    G.fillStyle = '#b85c06'; G.fillRect(CX - 28, CY + 17, 56, 1); G.fillStyle = '#ffe27a'; G.fillRect(CX - 28, CY + 18, 56, 1);
    for (let k = -2; k <= 2; k++) { G.fillStyle = '#7a3a04'; G.fillRect(CX + k * 11 - 2, CY + 20, 4, 3); G.fillStyle = '#ffffff'; G.fillRect(CX + k * 11 - 2, CY + 20, 1, 1); }
    /* 冠の玉は4つの陣営の色。黄は金に埋もれるけん、少し赤くしとく */
    for (const [x, y, s] of GEMS) { const X = CX + x, Y = CY + y, col = s === 3 ? '#ff9a1a' : SIDE[s].col; pxDisc(G, X, Y, 3, '#5a2a06'); pxDisc(G, X, Y, 2, col); G.fillStyle = SIDE[s].soft; G.fillRect(X - 1, Y - 2, 2, 1); G.fillStyle = '#ffffff'; G.fillRect(X - 1, Y - 1, 1, 1); }
    const shine = mkCv(LW, LH), S = shine.getContext('2d'), sm = S.createImageData(LW, LH); for (let i = 0; i < N; i++) if (face[i]) { sm.data[i * 4] = sm.data[i * 4 + 1] = sm.data[i * 4 + 2] = 255; sm.data[i * 4 + 3] = 255; } S.putImageData(sm, 0, 0);
    if (crown) { const c = mkCv(82, 38); c.getContext('2d').drawImage(out, CX - 41, 0, 82, 38, 0, 0, 82, 38); return logoArt.true = { art: c }; }
    return logoArt.false = { art: out, face: shine, gems: GEMS.map(q => [CX + q[0], CY + q[1]]) };
  }

  /* 時々、字の上を光が横ぎる。tick(t) を呼ばんなら、ただの絵として置ける */
  function logo() {
    const L = bakeLogo(), cv = mkCv(LW, LH), g = cv.getContext('2d'), tmp = mkCv(LW, LH), q = tmp.getContext('2d');
    cv.className = 'mn-logo'; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', '四皇スタジアム');
    g.drawImage(L.art, 0, 0);
    let was = -1;
    cv.tick = t => {
      const u = (t % 5.2) / 0.9, k = Math.floor(t * 30);
      if (k === was) return; was = k;
      g.clearRect(0, 0, LW, LH); g.drawImage(L.art, 0, 0);
      if (u < 1) {
        q.globalCompositeOperation = 'source-over'; q.clearRect(0, 0, LW, LH); q.drawImage(L.face, 0, 0); q.globalCompositeOperation = 'source-in';
        const x = -60 + u * (LW + 90), w = 26, sl = 34; q.fillStyle = 'rgba(255,255,255,.62)'; q.beginPath(); q.moveTo(x + sl, 0); q.lineTo(x + sl + w, 0); q.lineTo(x + w, LH); q.lineTo(x, LH); q.closePath(); q.fill();
        g.drawImage(tmp, 0, 0);
      }
      const i = Math.floor(t / 1.3) % 4, v = (t % 1.3) / 0.45;                         // 玉が順にきらっと光る
      if (v < 1) { const [x, y] = L.gems[i], r = Math.round(Math.sin(v * Math.PI) * 5); g.fillStyle = '#ffffff'; g.fillRect(x - r, y - 1, r * 2 + 1, 1); g.fillRect(x, y - 1 - r, 1, r * 2 + 1); }
    };
    return cv;
  }


  /* ============================================================
     2. 会場の絵

     焼くのに0.1秒かかるけん、最近の3つは取っておく（タイトルへ戻るたびに引っかかるのを防ぐ）。
     ============================================================ */
  const SC = new Map();
  function venue(kind) {
    let s = SC.get(kind);
    if (s) SC.delete(kind); else { s = new StScenery(); s.set(kind, 22); }
    SC.set(kind, s); s.board('四皇', 'スタジアム'); s.hype(0.25);
    if (SC.size > 3) SC.delete(SC.keys().next().value);
    return s;
  }
  let shot = null;
  /* 札の下敷きに使う、止まった夜の会場 */
  function still() {
    if (!shot) { shot = mkCv(384, 216); const g = shot.getContext('2d'); g.imageSmoothingEnabled = false; const s = venue('night'); for (let i = 0; i < 24; i++) s.update(0.08); s.draw(g); }        // 得点板の字が出そろうまで進めてから焼く
    return shot;
  }

  /* 生きた背景。縦長の画面では会場の左右がはみ出すけん、ゆっくり首を振って見せる。
     canvas は論理ドットのまま小さく持って、CSS で引きのばす。スマホでも塗る量がほとんど増えん */
  class Back {
    constructor(kind) {
      this.cv = el('canvas.mn-bg'); this.box = el('div.mn-bgs', null, this.cv); this.sc = venue(kind);      // 首を振る分だけ画面より大きい。枠で切らんと、画面が横に2pxはみ出す
      this.k = 2; this.sky = 0; this.t = 0; this.W = this.H = 0; this.stars = null;
    }
    /* sky: 会場の上に足す夜空（画面の px）。縦持ちのロゴを、観客に重ねんで置くため。
       room: 夜空の下から、メニューの上までの高さ。低い画面では会場ごと小さくして、芝生を必ず見せる */
    fit(sky, room) {
      const p = this.cv.parentNode; if (!p) return;
      const W = p.clientWidth, H = p.clientHeight; if (!W || !H) return;
      const tall = H > W * 1.1; this.k = Math.max(W / 384, tall ? Math.min(3, Math.max(2, W / 260), room ? Math.max(1.25, (room - 84) / 91) : 9) : (H - 90) / 216, tall && room ? (room + 80) / 216 : 0);
      this.sky = Math.max(Math.round((sky || 0) / this.k), tall ? 0 : Math.ceil(H / this.k) - 216, 0);
      this.W = Math.min(384, Math.ceil(W / this.k) + 1); this.H = Math.ceil(H / this.k);
      this.cv.width = this.W; this.cv.height = this.H; this.cv.style.width = this.W * this.k + 'px'; this.cv.style.height = this.H * this.k + 'px';
      const n = Math.max(0, this.sky), s = this.stars = mkCv(this.W, n + 14), g = s.getContext('2d'), a = g.createLinearGradient(0, 0, 0, n + 14);
      a.addColorStop(0, '#040713'); a.addColorStop(1, 'rgba(10,17,48,1)'); g.fillStyle = a; g.fillRect(0, 0, s.width, n);
      const b = g.createLinearGradient(0, n, 0, n + 14); b.addColorStop(0, 'rgba(10,17,48,1)'); b.addColorStop(1, 'rgba(10,17,48,0)'); g.fillStyle = b; g.fillRect(0, n, s.width, 14);
      for (let i = 0; i < this.W * n / 260; i++) { g.fillStyle = ['#8fa0d8', '#5a6aa8', '#ffffff', '#3d4c86'][Math.floor(hash3(i, 3, 1) * 4)]; g.fillRect(Math.floor(hash3(i, 1, 9) * this.W), Math.floor(hash3(i, 2, 9) * n), 1, 1); }
    }
    get floor() { return (this.sky + 91) * this.k; }                      // 芝生が始まる高さ（画面の px）
    update(dt) { this.t += dt; this.sc.update(dt); }
    draw() {
      if (!this.W) return;
      const g = this.cv.getContext('2d'), room = 384 - this.W, x = calm() ? room / 2 : room / 2 + Math.sin(this.t * 0.055) * room * 0.46, xi = Math.floor(x);
      /* 1ドットずつ動かすと、ゆっくりの首振りがカクつく。端数は CSS でずらす */
      this.cv.style.transform = 'translate3d(' + (-(x - xi) * this.k).toFixed(2) + 'px,0,0)';
      g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false; g.fillStyle = '#0a1130'; g.fillRect(0, 0, this.W, this.H);
      g.setTransform(1, 0, 0, 1, -xi, this.sky); this.sc.draw(g); g.setTransform(1, 0, 0, 1, 0, 0);
      if (this.sky > 0) g.drawImage(this.stars, 0, 0);
      if (this.sky > 40) this.beams(g);
    }
    /* 夜空をなでる照明 */
    beams(g) {
      const base = this.sky + 30, cols = ['255,220,140', '120,190,255', '255,140,120'];
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 3; i++) {
        const x = this.W * [0.12, 0.5, 0.9][i], a = Math.sin(this.t * [0.32, 0.23, 0.29][i] + i * 2.1) * 0.42 + [0.2, 0, -0.2][i], tx = x + Math.sin(a) * (base + 26), w = 17, gr = g.createLinearGradient(x, base, tx, 0);
        gr.addColorStop(0, 'rgba(' + cols[i] + ',.17)'); gr.addColorStop(1, 'rgba(' + cols[i] + ',0)'); g.fillStyle = gr;
        g.beginPath(); g.moveTo(x - 2, base); g.lineTo(tx - w, 0); g.lineTo(tx + w, 0); g.lineTo(x + 2, base); g.closePath(); g.fill();
      }
      g.restore();
    }
  }

  /* ============================================================
     3. 四皇モンを置く。変形は戦闘と同じ ANIMS を使う（ここだけの動きは作らん）
     ============================================================ */
  const wh = im => [im.naturalWidth || im.width, im.naturalHeight || im.height];
  /* 影絵。だれが来るか分からん相手・まだ勝っとらん相手の切り札に使う */
  const SIL = new WeakMap();
  function sil(im, col) {
    let m = SIL.get(im); if (!m) SIL.set(im, m = {});
    if (!m[col]) { const [w, h] = wh(im), c = m[col] = mkCv(w, h), g = c.getContext('2d'); g.drawImage(im, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = col; g.fillRect(0, 0, w, h); }
    return m[col];
  }
  /* o = {x, y:足もと, s:大きさ, anim, u, back:背中を見せる, flip, a:濃さ, hide:影絵のふちの色, k:動きの大きさ, shadow, lift} → 描いた箱 */
  function puppet(g, im, o) {
    const A = ANIMS[o.anim || 'idle'], p = sampleAnim(A, clamp(o.u || 0, 0, 1)), k = o.s / 104 * (o.k == null ? 1 : o.k), dir = o.flip ? -1 : 1, src = im[o.back ? 'back' : o.anim ? p.img : 'normal'] || im.normal;
    const [iw, ih] = wh(src), q = Math.min(o.s / iw, o.s / ih), W = iw * q, H = ih * q, up = Math.min(0, p.dy) * k * 0.62 - (o.lift || 0), a = (o.a == null ? 1 : o.a) * (p.alpha == null ? 1 : p.alpha);
    if (a <= 0) return null;
    if (o.shadow !== 0) { const z = clamp(1 + up / 160, 0.45, 1); g.fillStyle = 'rgba(0,12,10,' + (0.34 * a * z).toFixed(3) + ')'; g.beginPath(); g.ellipse(o.x, o.y, o.s * 0.33 * z, o.s * 0.085 * z, 0, 0, TAU); g.fill(); }
    g.save(); g.globalAlpha = a; g.translate(o.x + p.dx * k * 0.5 * dir, o.y + (p.dy > 0 ? p.dy * k * 0.4 : 0) + up); g.rotate(p.rot * dir); g.scale(p.sx * dir, p.sy);
    g.imageSmoothingEnabled = !im.dot || q < 1; g.imageSmoothingQuality = 'high';
    const put1 = (c, dx, dy) => g.drawImage(c, -W / 2 + dx, -H * 0.97 + dy, W, H);
    if (o.hide) { const r = Math.max(1, o.s / 52), e = sil(src, o.hide); for (const [x, y] of [[-r, 0], [r, 0], [0, -r], [0, r]]) put1(e, x, y); put1(sil(src, '#0a0f24'), 0, 0); }
    else { put1(src, 0, 0); if (p.flash > 0.02) { g.globalAlpha = a * clamp(p.flash, 0, 1) * 0.8; put1(sil(src, '#ffffff'), 0, 0); } }
    g.restore();
    return [o.x - W / 2, o.y - H, W, H];
  }

  /* 芝生に並ぶ、うちのチーム。さわると跳ねる */
  class Parade {
    constructor(o) { this.o = o || {}; this.cv = el('canvas.mn-par'); this.list = []; this.t = 0; this.next = 1.6; this.rng = new RNG(this.o.seed || 7); this.cv.addEventListener('click', e => this.tap(e)); }
    set(defs) {
      this.list = defs.map((d, i) => ({ d, im: null, ph: hash3(i, 4, 2) * 2.6, act: null, u: 0, born: this.t + 0.12 * i }));
      for (const m of this.list) StDex.images(m.d).then(im => { m.im = im; });
    }
    hop(m, a) { if (!m.act) { m.act = a || 'jump'; m.u = 0; } }
    tap(e) {
      const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const hit = this.list.filter(m => m.box && x > m.box[0] && x < m.box[0] + m.box[2] && y > m.box[1] && y < m.box[1] + m.box[3]).pop();
      if (hit) { this.hop(hit); if (this.o.onTap) this.o.onTap(hit.d); }
    }
    update(dt) {
      this.t += dt; this.next -= dt;
      if (this.next <= 0 && this.list.length && !calm()) { this.next = this.rng.range(0.9, 2.6); this.hop(this.list[this.rng.int(0, this.list.length - 1)], this.rng.next() < 0.7 ? 'jump' : 'attack'); }
      for (const m of this.list) if (m.act && (m.u += dt / ANIMS[m.act].dur) >= 1) m.act = null;
    }
    /* at(何番め, 何体, 幅, 高さ) → {x, y:足もと, s:大きさ, flip} か null（出さん）。画面の px */
    draw(at) {
      const c = fitCv(this.cv, DPR()); if (!c) return;
      const { g, w, h } = c, n = this.list.length; g.clearRect(0, 0, w, h);
      const L = this.list.map((m, i) => ({ m, p: at(i, n, w, h) })).filter(q => (q.m.box = null, q.p && q.m.im)).sort((a, b) => a.p.y - b.p.y);
      for (const { m, p } of L) {
        const born = clamp((this.t - m.born) / 0.35, 0, 1);
        m.box = puppet(g, m.im, { ...p, anim: m.act || 'idle', u: m.act ? m.u : calm() ? 0 : ((this.t + m.ph) / ANIMS.idle.dur) % 1, a: born, lift: -(1 - ease(born)) * -26 });
      }
    }
  }

  /* 会場の小さい見本（支度の窓・対戦カード・せってい）。論理は舞台と同じ 384×216 */
  const SPOT = {
    single: [[[104, 206, 118]], [[282, 134, 88]]],
    double: [[[66, 200, 98], [150, 212, 102]], [[238, 130, 74], [320, 140, 80]]],
    royal: [[[92, 210, 106]], [[304, 206, 94]], [[122, 124, 66]], [[262, 124, 66]]]
  };
  SPOT.tag = SPOT.double;
  class Ring {
    constructor() { this.cv = el('canvas.mn-ring'); this.sc = null; this.L = []; this.t = 0; this.over = null; }
    scene(kind) { this.sc = venue(kind || 'night'); this.sc.people([]); return this; }
    /* L = [{d, x, y, s, back, hide, col:足場のふち, from:横から入ってくる向き}]。同じ所に同じ子が居る間は、出し直さん */
    set(L) {
      const was = this.L;
      this.L = L.map((o, i) => { const k = was[i], same = k && k.d.uid === o.d.uid && !!k.back === !!o.back && k.x === o.x; return { ...o, im: same ? k.im : null, born: same ? k.born : this.t + 0.05 * i }; });
      for (const m of this.L) if (!m.im) StDex.images(m.d).then(im => { m.im = im; m.born = Math.max(m.born, this.t); });
    }
    update(dt) { this.t += dt; if (this.sc) this.sc.update(dt); }
    draw() {
      const w = this.cv.clientWidth; if (!w || !this.sc) return;
      const R = clamp(Math.ceil(w * DPR() * zoomOf(this.cv) / 384 - 0.15), 1, 3); if (this.cv.width !== 384 * R) { this.cv.width = 384 * R; this.cv.height = 216 * R; }
      const g = this.cv.getContext('2d'); g.setTransform(R, 0, 0, R, 0, 0); g.imageSmoothingEnabled = false; this.sc.draw(g);
      const L = this.L.slice().sort((a, b) => a.y - b.y);
      for (const m of L) this.sc.platform(g, m.x, m.y - 2, m.s * 0.44, m.s * 0.12, m.col);
      L.forEach((m, i) => {
        if (!m.im) return;
        const u = ease((this.t - m.born) / 0.4), o = m.act ? m.act(this.t) : { anim: 'idle', u: calm() ? 0 : ((this.t + i * 0.7) / ANIMS.idle.dur) % 1 };
        if (u > 0) puppet(g, m.im, { ...m, ...o, x: m.x + (1 - u) * (m.from || 0) * 150, a: clamp(u * 2, 0, 1) });
      });
      if (this.over) this.over(g, this.t);
    }
  }
  /* 形式どおりに、手前へうちのチーム・奥へ相手を立たせる */
  function lineup(fmt, near, far) {
    const S = SPOT[fmt] || SPOT.single, L = [];
    S.forEach((slots, side) => slots.forEach(([x, y, s], i) => {
      const src = side === 0 ? near : far, d = src.defs[side === 0 ? i : fmt === 'royal' ? side - 1 : i];
      if (d) L.push({ d, x, y, s, back: side === 0 || (fmt === 'royal' && side === 1), hide: src.hide, col: side, from: side === 0 || (fmt === 'royal' && side === 2) ? -1 : 1 });
    }));
    return L;
  }


  /* ============================================================
     4. 四皇チャレンジの相手の似顔（32×32のドット。画像ファイルは増やさん）
     実在の人には似せん。肩書きの小道具（帽子・まげ・日輪…）だけで見分けがつくようにする
     ============================================================ */
  const BUST = {};
  function bust(id) {
    if (BUST[id]) return BUST[id];
    const N = 32, c = mkCv(N, N), g = c.getContext('2d');
    const r = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
    const m = (x, y, w, h, col) => { r(x, y, w, h, col); r(N - x - w, y, w, h, col); };               // 左右に同じもの
    const rows = (y, hs, col) => hs.forEach((h, i) => { if (h) r(16 - h, y + i, h * 2, 1, col); });       // 中心から h ずつ
    const eyes = { dot: () => { m(11, 14, 3, 3, '#20182a'); m(11, 14, 1, 1, '#ffffff'); }, sleep: () => { m(10, 15, 4, 1, '#20182a'); m(11, 16, 2, 1, '#20182a'); }, joy: () => { m(11, 14, 2, 1, '#20182a'); m(10, 15, 1, 1, '#20182a'); m(13, 15, 1, 1, '#20182a'); },
      keen: () => { m(10, 13, 4, 1, '#20182a'); m(11, 14, 3, 2, '#20182a'); m(12, 14, 1, 1, '#ffffff'); }, shade: () => { r(9, 13, 14, 1, '#14101c'); m(9, 14, 6, 3, '#14101c'); m(10, 14, 2, 1, '#ff9a5a'); m(10, 15, 1, 1, '#ff5a3a'); } };
    const man = o => {
      rows(24, o.wide ? [7, 10, 12, 13, 14, 14, 15, 15] : [5, 8, 10, 11, 11, 12, 12, 12], o.cloth); rows(29, o.wide ? [14, 15, 15] : [12, 12, 12], o.dark);
      rows(20, [3, 3, 3, 3, 4, 3, 2], o.shade);
      rows(8, o.wide ? [5, 7, 8, 8, 8, 8, 8, 8, 9, 9, 9, 8, 7, 5] : [4, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 6, 5, 3], o.skin); m(o.wide ? 7 : 8, 14, 1, 3, o.skin); rows(o.wide ? 20 : 19, [o.wide ? 5 : 4, o.wide ? 4 : 2], o.shade);
    };
    const S = { skin: '#f2c9a0', shade: '#d09a70' };
    const F = {
      q1() {   // ナイトキャップと、とじた目
        man({ ...S, cloth: '#f4f0e0', dark: '#cfc8b0' }); m(9, 25, 2, 7, '#4a78c8'); r(11, 28, 10, 4, '#4a78c8'); r(14, 29, 4, 2, '#35589a');
        m(8, 11, 1, 5, '#8a5a30'); m(9, 10, 2, 2, '#8a5a30'); eyes.sleep(); r(15, 19, 3, 1, '#a05a4a'); m(9, 17, 2, 1, '#f0a890');
        rows(8, [7, 8, 8], '#ffffff'); rows(3, [3, 5, 6, 7, 7], '#5aa84a'); r(18, 2, 4, 2, '#5aa84a'); r(21, 3, 4, 2, '#5aa84a'); r(24, 5, 3, 4, '#478a3a'); r(24, 9, 4, 4, '#ffffff'); m(9, 6, 3, 1, '#7ac86a');
      },
      q2() {   // ねじり鉢巻と前かけ
        man({ ...S, cloth: '#2c3e6a', dark: '#1e2c50' }); r(11, 26, 10, 6, '#d8402f'); r(14, 27, 4, 3, '#ffffff');
        m(8, 10, 2, 4, '#2a2230'); rows(4, [4, 6, 7, 7, 7], '#2a2230'); rows(9, [8, 8], '#ffffff'); for (let x = 9; x < 24; x += 3) r(x, 9, 1, 2, '#4a78c8'); r(23, 6, 3, 3, '#ffffff'); r(25, 9, 2, 3, '#ffffff'); r(24, 8, 1, 1, '#4a78c8');
        m(10, 12, 4, 1, '#2a2230'); eyes.joy(); r(12, 18, 8, 2, '#7a2a20'); r(12, 18, 8, 1, '#ffffff'); m(10, 19, 1, 1, '#c89068');
      },
      q3() {   // 黄色いヘルメットと口ひげ
        man({ skin: '#e0a878', shade: '#b87e54', cloth: '#7a8498', dark: '#5a6478' }); m(8, 25, 3, 7, '#ff8a2a'); m(9, 27, 1, 5, '#ffe14a'); r(14, 25, 4, 3, '#e8ecf4');
        eyes.dot(); m(9, 12, 5, 2, '#3a2a20'); m(9, 18, 7, 2, '#3a2a20'); m(8, 19, 3, 1, '#3a2a20'); r(14, 17, 4, 1, '#b87e54'); r(14, 20, 4, 1, '#8a3a2a');
        rows(2, [3, 5, 6, 7, 8, 8, 8], '#ffd21a'); rows(9, [10, 10], '#ffe978'); r(14, 1, 4, 8, '#fff2a0'); m(9, 5, 2, 3, '#e0a800'); r(14, 4, 4, 4, '#2f9a4a'); r(15, 3, 2, 6, '#2f9a4a');
      },
      east() {   // 日輪と長い髪、細い目
        m(6, 8, 3, 18, '#23305e'); man({ skin: '#f7dcc0', shade: '#d4a888', cloth: '#1f6ab0', dark: '#164e86' }); r(13, 24, 6, 3, '#f7dcc0'); m(11, 24, 3, 3, '#ffd35a'); m(12, 27, 3, 5, '#ffd35a'); r(15, 27, 2, 5, '#0f3c68');
        rows(5, [4, 6, 7, 8, 8, 8], '#23305e'); m(8, 11, 2, 8, '#23305e'); r(15, 11, 1, 2, '#23305e'); m(10, 11, 2, 1, '#23305e'); r(14, 1, 4, 4, '#23305e'); r(12, 4, 8, 1, '#ff5a4a'); r(13, 2, 1, 2, '#3b4c86');
        m(10, 15, 4, 1, '#20182a'); m(13, 14, 1, 1, '#20182a'); m(10, 16, 3, 1, '#5aa8e0'); r(15, 19, 2, 1, '#c0584a'); r(15, 9, 2, 1, '#ffd35a'); r(14, 10, 4, 1, '#ff5a4a');
      },
      west() {   // つば広の帽子と、口をおおう布
        man({ skin: '#d8a074', shade: '#b07a50', cloth: '#8a5a34', dark: '#6a4226' }); m(8, 26, 2, 6, '#5a3820'); r(20, 27, 3, 3, '#ffd35a'); r(21, 26, 1, 5, '#ffd35a');
        m(8, 9, 2, 6, '#5a3a22'); eyes.keen(); m(10, 12, 4, 1, '#3a2414'); rows(17, [8, 8, 7, 6, 5, 4, 2], '#d8402f'); m(9, 18, 2, 1, '#ff8a6a'); r(13, 20, 2, 1, '#ff8a6a'); r(18, 19, 1, 1, '#ff8a6a');
        rows(2, [3, 6, 7, 7, 7], '#a8703c'); r(15, 2, 2, 3, '#7a4c26'); rows(7, [7, 7], '#4a2c14'); rows(9, [13, 14, 12], '#a8703c'); r(2, 8, 4, 1, '#a8703c'); r(26, 8, 4, 1, '#a8703c'); rows(11, [9], '#7a4c26');
      },
      south() {   // 炎の髪とサングラス
        man({ skin: '#c8885a', shade: '#a06840', cloth: '#ffb020', dark: '#e08a10' }); for (const [x, y] of [[8, 27], [22, 26], [6, 30], [25, 29], [11, 30], [20, 30]]) { r(x, y, 3, 1, '#ff5f8a'); r(x + 1, y - 1, 1, 3, '#ff5f8a'); } r(13, 24, 6, 4, '#c8885a'); r(14, 28, 4, 2, '#c8885a');
        rows(6, [7, 8, 8, 8, 8], '#e8401f'); for (const [x, y, h] of [[8, 1, 6], [11, 0, 7], [15, -1, 8], [19, 0, 7], [22, 2, 6], [6, 5, 5], [25, 5, 5]]) { r(x, y + 1, 3, h, '#e8401f'); r(x + 1, y, 1, h, '#e8401f'); r(x + 1, y + 3, 1, h - 2, '#ff9a2a'); } m(10, 9, 3, 2, '#ff9a2a'); r(14, 8, 4, 2, '#ffe14a');
        eyes.shade(); r(11, 18, 10, 3, '#ffffff'); r(11, 18, 10, 1, '#7a2a20'); for (let x = 13; x < 21; x += 2) r(x, 19, 1, 2, '#d8c8c0'); m(8, 11, 1, 4, '#e8401f');
      },
      north() {   // まげと、にこにこ
        man({ skin: '#f5d0ac', shade: '#dba880', cloth: '#f5d0ac', dark: '#e6b890', wide: true }); m(3, 26, 5, 1, '#dba880'); r(15, 27, 2, 3, '#dba880'); rows(29, [11, 13, 13], '#ffffff'); for (let x = 4; x < 28; x += 4) r(x, 30, 2, 1, '#c8d4ea'); m(9, 31, 2, 1, '#ffd35a');
        rows(5, [5, 7, 8, 8], '#1e1a28'); m(7, 9, 2, 4, '#1e1a28'); m(9, 9, 2, 1, '#1e1a28'); rows(1, [3, 4, 3], '#1e1a28'); r(13, 4, 6, 1, '#ffffff'); r(12, 1, 8, 1, '#1e1a28'); m(10, 6, 2, 1, '#4a4560');
        eyes.joy(); m(9, 12, 4, 1, '#1e1a28'); m(8, 17, 3, 2, '#f09a8a'); r(14, 16, 4, 1, '#dba880'); r(13, 19, 6, 1, '#8a3a2a'); m(12, 18, 1, 1, '#8a3a2a');
      },
      champ() {   // 影になった顔、光る目、毛皮のマント
        man({ skin: '#3a3460', shade: '#2a2448', cloth: '#6a2ac0', dark: '#4a1a90', wide: true }); rows(23, [10, 12, 13, 12, 9], '#ffffff'); for (let x = 5; x < 28; x += 4) r(x, 25 + (x % 8 ? 0 : 1), 1, 1, '#20182a'); r(14, 26, 4, 4, '#ffd35a'); r(15, 27, 2, 2, '#ff5a4a');
        m(7, 9, 2, 12, '#1a1630'); rows(8, [6, 8, 8], '#1a1630'); m(9, 11, 2, 2, '#1a1630'); m(11, 14, 3, 2, '#ffe978'); m(10, 13, 2, 1, '#ffe978'); m(11, 14, 1, 1, '#ffffff'); r(14, 19, 4, 1, '#8a7ad0'); r(17, 18, 2, 1, '#8a7ad0');
        rows(6, [8, 8, 8], '#ffc83a'); rows(8, [8], '#b07010'); m(8, 2, 3, 4, '#ffc83a'); m(9, 1, 1, 1, '#ffc83a'); r(14, 1, 4, 5, '#ffc83a'); r(15, 0, 2, 1, '#ffc83a'); m(12, 4, 2, 2, '#ffc83a'); m(8, 3, 1, 4, '#fff2b0'); r(14, 2, 1, 4, '#fff2b0'); r(15, 6, 2, 2, '#ff5a4a'); m(10, 6, 2, 1, '#4a9cff');
      }
    };
    if (!F[id]) return null;
    F[id]();
    /* ふちどり。背景が明るくても暗くても、同じ見え方にする */
    const im = g.getImageData(0, 0, N, N), a = im.data, o = mkCv(N + 2, N + 1), G = o.getContext('2d'); G.fillStyle = '#0a0d1c';
    for (let y = -1; y < N; y++) for (let x = -1; x <= N; x++) { const on = (i, j) => i >= 0 && j >= 0 && i < N && j < N && a[(j * N + i) * 4 + 3]; if (!on(x, y) && (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1))) G.fillRect(x + 1, y + 1, 1, 1); }
    G.drawImage(c, 1, 1); return BUST[id] = o;
  }
  const bustEl = (t, k) => { const src = bust(t.id), c = mkCv(34, 33); if (src) c.getContext('2d').drawImage(src, 0, 0); c.className = 'mn-bust'; c.style.width = 34 * k + 'px'; c.style.height = 33 * k + 'px'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', t.name); return c; };
  /* 紋。相手を1文字で見分ける印 */
  const crest = (t, cls) => el('span.mn-cr', { cls: (t.boss ? 'king ' : '') + (cls || ''), style: { '--c': t.col }, 'aria-hidden': 'true' }, el('i', null, t.mark));


  /* ============================================================
     5. 観客席のおしゃべり（タイトル・殿堂・せっていの見本だけの分。試合中は StAudience が喋る）
     ============================================================ */
  const CHAT = ['待ってました！', 'きた！', '今日は誰が勝つ？', 'ナイター最高', '{m}推しです', '{m}かわいい', '{m}〜！', 'いい席とれた', 'ポップコーン買ってきた', '8888888', '王者つよすぎ問題', '四皇！ 四皇！', '読み合いが熱い', '初見です', '友だちと来た', 'のりこめー^^', '「ふんばれ！」って叫びたい', '近・隔・遠 覚えた', 'わくわくしてきた', 'キターーーー', 'チャレンジ全部勝った人いる？', 'この芝生いいな', '相殺の瞬間が好き', '今日こそ勝つ', '早く始まれー', '{m}に勝ってほしい', 'wktk', 'わこつ', '後ろの人見えてる？', '売店ならんでる'];
  const PARTY = ['8888888', 'おめでとう！！', 'おめでとう！', '王者ｷﾀ━━━━━━!!', 'うおおおお', '{m}最高！', '{m}〜〜〜！', '泣いた', 'すごすぎる', '伝説を見た', '四皇を超えた', '新王者ばんざい！', '88888888888', '感動した', 'ありがとう{m}', '見に来てよかった', '鳥肌やばい', '冠にあうｗ'];
  /* 客席の言葉の山（data/comments）から、その場面の分も混ぜる。穴埋めや会話の行は、試合が無いと意味が通らんけん使わん */
  const crowd = (base, ...keys) => { const C = typeof ST_COMMENTS === 'undefined' ? {} : ST_COMMENTS; return base.concat(keys.flatMap(k => (C[k] || '').split('\n').filter(s => s && !/[{>~]/.test(s)))); };
  const hourKey = () => { const h = new Date().getHours(); return 'join.' + (h < 5 ? 'midnight' : h < 11 ? 'morning' : h < 17 ? 'noon' : h < 21 ? 'evening' : 'night'); };
  class Chat {
    /* px: 字の大きさ（画面の px）。弾幕は置き場所の高さから字を決めるけん、全画面に敷くと巨大になる */
    constructor(cv, lines, seed, names, px) { this.dm = new StDanmaku(cv); this.lines = lines; this.names = names || []; this.i = 0; this.seed = seed; this.wait = 0.5; this.rate = 1; this.px = px; this.apply(); }
    apply() { const o = opt(), d = this.dm; d.enabled = o.dm && o.npc; d.showNpc = o.npc; d.opacity = o.dmOpacity; d.scale = o.dmScale * (this.px && d.H ? this.px / (Math.max(15, d.H / 11.25) * 0.86) : 1); }
    fit() { this.dm.resize(); this.apply(); }
    line() {
      const i = this.i++, L = this.lines, n = L.length;
      /* 山札を1周ずつ切る。たまたま同じ言葉が続くと、機械が喋っとるのがばれる */
      const lap = Math.floor(i / n), s = L.map((x, j) => [hash3(this.seed + lap, j, 5), x]).sort((a, b) => a[0] - b[0])[i % n][1], c = hash3(this.seed, i, 8);
      return { text: s.replace('{m}', this.names.length ? this.names[Math.floor(hash3(this.seed, i, 2) * this.names.length)] : '四皇モン'), color: c < 0.72 ? '#ffffff' : c < 0.82 ? '#ffff00' : c < 0.91 ? '#00ffff' : '#ff8080', size: hash3(this.seed, i, 3) < 0.12 ? 'l' : 'm', pos: 'flow', kind: 'npc' };
    }
    push(text, color) { this.dm.push({ text, color: color || '#ffffff', size: 'm', pos: 'flow', kind: 'npc' }); }
    update(dt) { if ((this.wait -= dt) <= 0) { this.wait = (0.9 + hash3(this.seed, this.i, 6) * 1.9) / this.rate; this.dm.push(this.line()); } this.dm.update(dt); this.dm.draw(); }
  }

  /* ============================================================
     6. 試合を始める
     ============================================================ */
  /* 通りすがりの相手。強さの段ごとに、名前とひとこと（始め・勝ち・負け） */
  const GUEST = [
    [['うたた寝コーチ', 'ん、試合？ 起きてる起きてる', 'あれ、勝ってた', '夢でも負けた気がする'], ['ひよっこ応援団', '応援は得意です！ 戦うのは…', '勝っちゃった！？', '応援に戻ります！'],
      ['道に迷った観光客', 'すみません、駅はどっちですか？', '勝ちました。で、駅は？', '負けました。で、駅は？'], ['おつかいの途中の子', '牛乳がぬるくなる前にね！', 'やった！ 牛乳も無事！', '牛乳、もうぬるい…'],
      ['はじめての審判', 'ルールは今朝おぼえました！', '勝者、わたし！ …合ってます？', '公正に見て、わたしの負けです！'], ['売店の看板娘', 'お客さんが来るまでね！', 'はい、おつりです！', 'まいど！ また来てね！']],
    [['放課後の挑戦者', '部活ぬけてきた！ 1本勝負！', 'よし、宿題やってくる！', '明日もここにいるから！'], ['昼休みのエース', 'チャイムまでに決める！', '5分前行動、完了！', '続きは次の休み時間で！'],
      ['となりの席の物知り', 'その手は本で読みました', '第3章のとおりです', '本に載ってない手だった…'], ['出前の途中の人', 'そばがのびる前に終わらせる！', 'まだ熱い！ 行ってきます！', 'のびた……'],
      ['雨やどりの釣り人', '雨がやむまで、付き合うよ', '今日は大漁だ', '大物ほど、逃げるもんさ'], ['筋トレ中の先輩', 'あと10回…よし、来い！', 'いい汗かいた！', 'おまえ、仕上がってるな']],
    [['となり町の優勝候補', 'うわさは聞いてるよ。本当かな？', 'うわさほどじゃないね', 'うわさ以上だったよ…'], ['常連席のヌシ', 'その席、わしの特等席なんだが', '年季がちがうわい', '席、ゆずってやろう'],
      ['三十手先の師範', 'もう、終わりまで見えておる', '読みどおり', '三十一手目で負けたか'], ['眠らない研究者', 'データは、ぜんぶそろった', '誤差の範囲だね', 'きみを研究したい！'],
      ['無口な料理長', '…仕込みは、すんでる', '…お粗末さま', '…おかわり、いいか'], ['帰ってきた先代', '引退？ 1日で飽きたよ', 'まだまだ現役だな', 'これで安心して引退できる']],
    [['正体不明の覆面', '名乗るほどの者ではない', '覆面の下は、笑顔だ', '覆面が…ずれた…'], ['地下闘技場の主', '光はまぶしいな。さあ、来い', '地下で待っている', '地上にも、いたか…'],
      ['月から来た棋士', 'この星の重さには、もう慣れた', '月は静かでいいぞ', '帰りの便を、のがしたな…'], ['しゃべる石像', '千年ぶりに、動くとしよう', 'また千年、眠れる', '苔が…はがれた…'],
      ['深夜三時の怪物', 'この時間に、まだ起きてるのか？', '早く寝なさい', '今夜は、眠れそうにない…']]
  ];
  /* 同じ相手が続くと飽きるけん、すぐ前の試合に出た人は後ろへ回す */
  let lastGuests = [];
  const guests = (lv, seed, n) => { const L = GUEST[clamp(lv, 0, 3)], at = Math.floor(hash3(seed, 11, 4) * L.length), all = L.map((_, i) => L[(at + i) % L.length]), old = g => lastGuests.includes(g[0]), out = all.filter(g => !old(g)).concat(all.filter(old)).slice(0, n); lastGuests = out.map(g => g[0]); return out; };
  const pickScene = (id, seed) => { const K = StScenery.KINDS; return K.some(k => k.id === id) ? id : K[Math.floor(hash3(seed, 6, 1) * K.length)].id; };

  /* 連れていく顔ぶれ。編成の全員（最大 max 体）。出す n 体に足りん時だけ、助っ人が入る */
  const squad = (t, n, max) => StDex.teamDefs(t, clamp(t.mons.filter(m => StDex.build(m)).length, n, max || n));
  /* 席の表から試合を組む。seats = [{name, cpu:null|段, team:編成|null}]（席の番号順。team が無い席は、種から選んだ顔ぶれ）。
     bring: 1人が連れてくる数。見せ合いをする試合は多めに連れてきて、その中から選ぶ */
  function plan(o) {
    const F = FORMATS[o.fmt], bring = o.bring || F.mons, sides = [], used = o.seats.filter(p => p.team).flatMap(p => squad(p.team, F.mons, bring).map(d => d.uid)), seen = {};
    o.seats.forEach((p, k) => {
      const mons = p.team ? squad(p.team, F.mons, bring) : StDex.random(bring, (o.seed ^ Math.imul(k + 1, 73856093)) >>> 0 || 1, { avoid: used });
      if (!p.team) for (const d of mons) used.push(d.uid);
      seen[p.name] = (seen[p.name] || 0) + 1;
      const s = Math.floor(k / F.seatsPerSide);
      (sides[s] = sides[s] || { name: '', seats: [] }).seats.push({ name: seen[p.name] > 1 ? p.name + seen[p.name] + '号' : p.name, cpu: p.cpu, mons });
    });
    /* 2人組の名前は、人が居ればその人のチーム。居らんなら色で呼ぶ */
    sides.forEach((s, i) => { const who = s.seats.find((p, j) => o.seats[i * F.seatsPerSide + j].team) || (s.seats.length < 2 ? s.seats[0] : null); s.name = s.seats.length < 2 ? s.seats[0].name : who ? who.name + 'たち' : SIDE[i].jp + 'チーム'; });
    return { fmt: o.fmt, seed: o.seed, sides, rule: { cost: o.cost !== false } };
  }
  function launch(cfg, info, args, swap) {
    let session = null;
    try { session = StLocal.create({ ...cfg, info: { audience: true, seed: cfg.seed, ...info } }); }
    catch (e) { console.error('[支度] 試合を作れん', e); toast('試合を始められませんでした。チームを変えて、もう一度ためしてください', 'bad'); return; }
    StApp[swap ? 'swap' : 'go']('battle', { session, ...args }); brace();
  }
  /* 試合の前の見せ合い（docs 2.16・5.10）。席の mons に「連れてきた全員」を入れて渡すと、出す n 体だけに絞って始める。
     CPUも、人と同じ物（名前・タイプ・コスト）だけを見て選ぶ。相手の技まで見て選ばれたら、読み合いにならん。
     人が居らん試合（観戦）は、画面を出さずに自分らで選ぶ。人が何人も居る時（1台を渡しあう）は、1人ずつ幕をはさんで順に選ぶ。
     champ（四皇チャレンジの相手）がある時だけ、CPUは決まった順で出す。切り札を最後に見せるためと、勝率を測った時と同じ強さにするため */
  function meet(cfg, n, info, args, swap, champ) {
    const F = FORMATS[cfg.fmt], slots = F.slots / F.seatsPerSide, P = cfg.sides.flatMap((s, side) => s.seats.map(p => { const set = champ && p.cpu != null, all = set ? shelf(p.mons) : p.mons; return { p, side, all, order: set ? p.mons.map(d => all.indexOf(d)) : null }; })), men = P.filter(x => x.p.cpu == null);
    const cpu = (x, i) => StAI.roster({ mine: x.all, foes: P.filter(y => y.side !== x.side).flatMap(y => y.all.map(d => ({ name: d.name, types: d.types, cost: d.cost }))), n, slots, cost: cfg.rule.cost, level: x.p.cpu, rng: new RNG((cfg.seed ^ Math.imul(i + 1, 2246822519)) >>> 0 || 1) }).order;
    const start = () => { P.forEach((x, i) => { x.p.mons = (x.order || cpu(x, i)).map(k => x.all[k]); x.p.roster = x.all; }); launch(cfg, info, args, swap || men.length > 0); };
    const ask = k => {
      if (k >= men.length) { start(); return; }
      const me = men[k];
      StApp[k || swap ? 'swap' : 'go']('pick', { title: '見せ合い', sub: info.sub, n, slots, seed: cfg.seed, scenery: info.scenery, cover: men.length > 1,
        mine: { name: me.p.name, side: me.side, mons: me.all }, others: P.filter(x => x !== me).map(x => ({ name: x.p.name, side: x.side, mate: x.side === me.side, say: x.p.cpu == null || !champ ? '' : champ.lines.meet, mons: x.all.map(StUIPick.veil) })),
        ok(order) { me.order = order; ask(k + 1); } }); brace();
    };
    if (men.length) song('lobby');
    ask(0);
  }
  /* フリー対戦と観戦。「もう一度」は、同じ決まりで別の相手。quick: 1回押すだけで始まる約束やけん、見せ合いを挟まん */
  function play(o, swap) {
    const F = FORMATS[o.fmt], watch = o.mode === 'watch', seed = newSeed(), team = watch && !o.mine ? null : StDex.ensureTeam(), n = F.sides * F.seatsPerSide, G = guests(o.level, seed, n);
    const seats = Array.from({ length: n }, (_, k) => {
      if (!k && team) return { name: watch ? team.name : myName(), cpu: watch ? o.level : null, team };
      return { name: G[k][0], cpu: o.level, team: null };
    });
    const cfg = plan({ fmt: o.fmt, seed, seats, cost: o.cost, bring: o.quick ? F.mons : F.maxMons }), g = n === 2 && !watch ? G[1] : null, again = () => play(o, true);
    const info = { title: watch ? 'CPU観戦' : 'フリー対戦', kind: watch ? 'watch' : 'free', level: o.level, again: !!swap, sub: F.label + '・' + CPU_JP[o.level], scenery: pickScene(o.scn, seed), bgm: songFor(o.fmt), talk: g ? { side: 1, name: g[0], start: g[1], ace: '', win: g[2], lose: g[3] } : null };
    if (o.quick) launch(cfg, info, { again }, swap); else meet(cfg, F.mons, info, watch ? { next: { label: '次の試合を見る', fn: again } } : { again }, swap);
  }

  /* ============================================================
     7. タイトル
     ============================================================ */
  function title(box) {
    const S = StSave.d, team = StDex.ensureTeam(), defs = StDex.teamDefs(team, 6), T = StTrainers.progress(S.clear), fresh = !S.seenHelp && !S.record.games;
    const back = new Back('night'), L = logo(), dmCv = el('canvas.mn-dm'), shade = el('div.tt-shade');
    const chat = new Chat(dmCv, crowd(CHAT, 'join', hourKey()), 31 + S.record.games, defs.map(d => d.name), 20);
    const par = new Parade({ seed: 5, onTap: d => { chat.push(d.name + '！！', '#ffff00'); back.sc.hype(1); hot = 2.5; ui('ui_pick'); } });
    let cheer = 5, hot = 0, at = () => null;
    const b = (label, sub, cls, fn, o) => btn(label, fn, { sub, cls, ...o });
    const help = b('あそびかた', null, fresh ? 'on' : '', () => StApp.go('help'));
    const menu = el('div.tt-menu', null,
      b('すぐ対戦', '「' + team.name + '」で、' + CPU_JP[1] + 'のCPUと1対1', 'main big tt-go', () => play({ fmt: 'single', level: 1, scn: '', cost: true, quick: true }), { snd: 'ui_order' }),
      b('ひとりで', T.complete ? '四皇チャレンジ 制覇！' : '四皇チャレンジ ' + T.done + '/' + T.all, 'cool', () => StApp.go('solo')),
      b('みんなで', '通信で対戦・観戦', 'hot', () => StApp.go('multi')),
      b('チーム編成', null, 'tt-s', () => StApp.go('teams', { n: FORMATS.single.mons })),
      el('div.tt-help.tt-s', null, help, fresh ? el('span.tt-tip', { 'aria-hidden': 'true' }, 'はじめての人はこちら') : null),
      b('せってい', null, 'tt-s', () => StApp.go('opt')));
    if (fresh) menu.classList.add('fresh');
    const R = S.record, who = el('span.cut'), tag = el('button.tt-tag', { type: 'button', on: { click: () => { ui('ui_drawer'); askName(name); } } });
    function name() { fill(tag, el('i', null, T.complete ? '王者' : '挑戦者'), who, R.games ? el('span.num.tt-rec', null, R.win + '勝' + R.lose + '敗', R.run > 1 ? el('b.gold', null, '　' + R.run + '連勝中！') : null) : null); who.textContent = S.name || '名前をつける'; tag.setAttribute('aria-label', S.name ? '名前を変える。いまは' + S.name : '名前をつける'); }
    name();
    box.classList.add('tt'); put(box, back.box, shade, par.cv, dmCv, el('div.tt-head', null, L), menu, tag);
    par.set(defs);
    song('title');

    function fit() {
      const W = box.clientWidth, H = box.clientHeight, tall = H > W * 1.1, low = !tall && H < 460;
      box.dataset.lay = tall ? 'tall' : 'wide'; box.classList.toggle('low', low);      // 並べ方を先に決める。メニューの高さは、そのあとでないと測れん
      const mh = low ? 0 : menu.offsetHeight, k = tall ? Math.min((W - 6) / LW, (H - mh) * 0.47 / LH, 3.4) : low ? Math.min(W * 0.4 / LW, H * 0.52 / LH) : Math.min(W * 0.52 / LW, (H - mh) * 0.6 / LH, 5);
      L.style.width = LW * k + 'px'; L.style.height = LH * k + 'px';
      const top = tall ? 40 : low ? 12 : Math.max(10, H * 0.025), sky = tall ? top + LH * k - 6 : 0;                     // 得点板は、ロゴのすぐ下に丸ごと見せる
      back.fit(sky, H - mh - sky); box.style.setProperty('--top', top + 'px');
      /* 横長では得点板がロゴの真後ろへ来る。字が半分だけのぞくと汚いけん、点にしておく（空やと会場の名前が出る） */
      if (!tall && !low) back.sc.board('・', '・'); else if (R.games) back.sc.board('通算 ' + R.games + '試合', R.win + '勝 ' + R.lose + '敗'); else back.sc.board('今夜の主役は', 'あなたです');
      const floor = back.floor, base = tall ? H - mh - 20 : low ? H - 20 : H - mh - 12;
      dmCv.style.top = (low ? 0 : 42) + 'px'; dmCv.style.height = Math.round(tall ? floor - 32 : H * 0.6 - 42) + 'px';
      at = (i, n, w, h) => {
        const m = Math.min(n, tall && W < 560 ? 4 : 6); if (i >= m) return null;
        const s = tall ? clamp(Math.min(base - floor + 60, W / (m - 0.35)), 52, 160) : low ? clamp((h - floor) * 0.52, 60, 120) : clamp((base - floor) * 0.92, 70, Math.min(230, w * 0.8 / m)), row = i % 2, x0 = low ? w * 0.27 : w * 0.5, wide = tall ? w * 0.84 : low ? w * 0.45 : Math.min(w * 0.78, s * m * 1.02), z = row ? s : s * 0.9;
        const x = x0 + (m > 1 ? (i / (m - 1) - 0.5) * wide : 0);
        return { x: clamp(x, z * 0.5 + 4, w - z * 0.5 - 4), y: base - (row ? 0 : s * (low ? 0.4 : tall ? 0.14 : 0.18)), s: z, flip: x > x0 + 1 };
      };
      chat.px = clamp(Math.min(W, H) / 18, 17, 26); chat.fit();
    }
    fit();
    return {
      tick(dt, t) {
        if ((cheer -= dt) <= 0) { cheer = 7 + hash3(Math.floor(t), 2, 2) * 6; if (!calm()) back.sc.wave(); }
        if (hot > 0 && (hot -= dt) <= 0) back.sc.hype(0.25);
        back.update(dt); back.draw(); par.update(dt); par.draw(at); if (!calm()) L.tick(t); chat.update(dt);
      },
      onResize: fit, onKey(e) { if (e.key === 'Enter' && !e.repeat && document.activeElement === document.body) menu.firstChild.click(); },
      unmount() { chat.dm.clear(); back.sc.hype(0.25); }
    };
  }

  /* 名前。弾幕と得点板に出る。付けんでも遊べる */
  function askName(done) {
    const inp = el('input', { type: 'text', maxlength: '10', value: StSave.d.name, placeholder: '10文字まで', 'aria-label': '名前', autocomplete: 'off', enterkeyhint: 'done' });
    const go = () => { StSave.d.name = StParty.text(inp.value, 10); StSave.save(true); h.close(); if (done) done(); };
    const h = sheet({ title: '名前', body: el('div.col', null, el('p.small.dim', null, '得点板と、みんなで遊ぶ時のコメントに出ます。あとから何度でも変えられます。'), inp), footer: [btn('これで決まり', go, { cls: 'main', snd: 'ui_order' })] });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } });        // 止めんと、閉じたあと焦点が戻ったボタンまで押されて、また開く
    inp.focus();
  }

  /* 保存しとる音の設定を、音の部品へ渡す（起動のすぐ後と、設定を変えた時） */
  function applySound() { try { if (StSound.apply) StSound.apply(opt()); else { SND.setMaster(opt().vol); StSound.setSettings({ provisional: opt().se, bgm: opt().bgm, bgmVol: opt().bgmVol }); } } catch (e) { console.warn('[音] 設定を渡せん', e); } }


  /* ============================================================
     8. ひとりで
     ============================================================ */
  /* 絵のついた大きい札。絵は draw(g, 幅, 高さ, 秒) で、右側に寄せて描く（左は字の場所） */
  function poster(o) {
    const cv = el('canvas.po-cv'), b = el('button.po', { type: 'button', cls: o.cls || '', style: { '--f': o.col }, on: { click: () => { ui('ui_drawer'); o.fn(); } } }, cv,
      el('span.po-t', null, el('b', null, o.title), el('span.po-n', null, o.note), o.more || null));
    return { b, draw(t) { const c = fitCv(cv, DPR()); if (c) { c.g.clearRect(0, 0, c.w, c.h); o.draw(c.g, c.w, c.h, t); } } };
  }
  /* 夜の会場を下敷きにして、色をかぶせる。x は会場のどの辺を見せるか（0〜1） */
  function under(g, w, h, x, tint) {
    const im = still(), k = Math.max(w / 384, h / 150), sw = w / k, sh = h / k, sx = (384 - sw) * x, sy = Math.min(216 - sh, 50);
    g.imageSmoothingEnabled = false; g.drawImage(im, sx, sy, sw, sh, 0, 0, w, h);
    g.fillStyle = tint; g.fillRect(0, 0, w, h);
  }
  const bob = (t, i) => ({ anim: 'idle', u: calm() ? 0 : ((t + i * 0.8) / ANIMS.idle.dur) % 1 });

  function solo(box) {
    const S = StSave.d, T = StTrainers.progress(S.clear), team = StDex.ensureTeam(), mine = StDex.teamDefs(team, 2), other = StDex.random(3, 7 + S.record.games, { avoid: mine.map(d => d.uid) }), im = {};
    const pics = (d, k) => { if (d) StDex.images(d).then(x => { im[k] = x; }); };
    pics(mine[0], 'me'); other.forEach((d, i) => pics(d, 'o' + i));
    const next = T.next || StTrainers.LIST[StTrainers.LIST.length - 1], say = ['8888', 'いけー！', 'かわした！？', 'うおおお', 'どっちだ'];
    const pips = el('span.po-pips', null, StTrainers.LIST.map(t => crest(t, StTrainers.won(S.clear, t) ? 'done' : t === T.next ? 'now' : 'yet')));
    const P = [
      poster({ cls: 'hero', col: '#7a4a08', title: '四皇チャレンジ', note: T.complete ? '制覇しました！ 何度でも挑めます' : '予選から王者まで、8人を勝ちぬけ', more: [pips, el('span.po-s', null, T.complete ? '殿堂入り' : 'つぎの相手　' + next.title)], fn: () => StApp.go('challenge'),
        draw(g, w, h, t) {
          under(g, w, h, 0.5, 'rgba(70,34,4,.52)');
          const tall = h > w * 0.72, k = tall ? Math.min(h * 0.62 / 33, w * 0.7 / 34) : Math.min(h * 0.94 / 33, w * 0.43 / 34), src = bust(next.id), r = h * 0.9, cx = tall ? w / 2 : w - 17 * k - 6, foot = tall ? h * 0.77 : h;
          g.save(); g.translate(cx, foot - 17 * k); g.rotate(calm() ? 0.2 : t * 0.12); g.fillStyle = 'rgba(255,200,58,.16)'; for (let i = 0; i < 12; i++) { g.rotate(TAU / 12); g.beginPath(); g.moveTo(0, 0); g.lineTo(-r * 0.13, -r * 1.5); g.lineTo(r * 0.13, -r * 1.5); g.fill(); } g.restore();
          if (src) {
            g.imageSmoothingEnabled = false; const W = Math.round(34 * k), H = Math.round(33 * k), x = Math.round(cx - W / 2), y = Math.round(foot) - H + Math.round(calm() ? 0 : Math.sin(t * 1.7) * 1.5) + 2;
            if (tall) g.drawImage(src, 0, 32, 34, 1, x, y + H - 1, W, h - y - H + 1);           // 字の裏まで体を伸ばす（胸の下で切れて見えるのを防ぐ）
            g.drawImage(src, x, y, W, H);
          }
        } }),
      poster({ col: '#1f4f98', title: 'フリー対戦', note: '形式も強さも会場も自由', fn: () => prepare('free'),
        draw(g, w, h, t) {
          under(g, w, h, 0.1, 'rgba(14,44,104,.62)'); const s = h * 0.82, y = h - 8;
          if (im.o0) puppet(g, im.o0, { x: w - s * 0.52, y: y - h * 0.1, s: s * 0.84, hide: '#4a9cff', ...bob(t, 1) }); if (im.me) puppet(g, im.me, { x: w - s * 1.42, y, s, back: true, ...bob(t, 0) });
          tx(g, 'VS', w - s * 0.98, h * 0.3, Math.round(h * 0.2), '#ffc83a');
        } }),
      poster({ col: '#1c6a48', title: 'CPU観戦', note: '観客席で、弾幕といっしょに', fn: () => prepare('watch'),
        draw(g, w, h, t) {
          under(g, w, h, 0.9, 'rgba(8,60,44,.62)'); const s = h * 0.78, y = h - 8;
          if (im.o1) puppet(g, im.o1, { x: w - s * 0.5, y, s, ...bob(t, 0) }); if (im.o2) puppet(g, im.o2, { x: w - s * 1.42, y, s, flip: true, ...bob(t, 1) });
          if (opt().dm) for (let i = 0; i < 4; i++) { const u = calm() ? 0.2 + i * 0.16 : ((t * 0.16 + i * 0.27) % 1), z = Math.max(12, h * 0.13), x = w * 1.1 - u * w * 0.8; g.globalAlpha = clamp((x - w * 0.42) / (w * 0.14), 0, 1); tx(g, say[(i + Math.floor(t * 0.16 + i * 0.27)) % say.length], x, h * (0.16 + (i % 3) * 0.17), z, i === 1 ? '#ffff00' : '#ffffff', { al: 'left', edge: 3 }); g.globalAlpha = 1; }
        } }),
      poster({ col: '#6a2a7a', title: 'ひとつの画面で対戦', note: '1台を渡しあって、2〜4人で', fn: () => hotSeat(),
        draw(g, w, h, t) {
          under(g, w, h, 0.45, 'rgba(66,20,84,.66)');
          const z = Math.max(2, Math.round(h / 38)), d = Math.min(h * 0.62, w * 0.135), cx = w - d - z * 8, q = calm() ? 0 : Math.sin(t * 1.6), e = Math.sign(q) * Math.pow(Math.abs(q), 0.35), y = h * 0.54;
          [[-1, SIDE[0]], [1, SIDE[1]]].forEach(([k, c], i) => { const x = cx + k * d; g.fillStyle = c.dark; g.fillRect(x - z * 6, y + z * 3, z * 12, z * 8); g.fillStyle = c.col; g.fillRect(x - z * 5, y + z * 3, z * 10, z * 7); pxDisc(g, x, y - z * 2, z * 4.4, '#04060f'); pxDisc(g, x, y - z * 2, z * 3.7, '#f2c9a0'); g.fillStyle = '#20182a'; g.fillRect(x - z * 2, y - z * 2, z, z * 1.5); g.fillRect(x + z, y - z * 2, z, z * 1.5); tx(g, i + 1 + 'P', x, y - z * 10, Math.max(13, h * 0.13), c.soft); });
          const x = cx + e * d * 0.42, ty = y + z * 3 - Math.abs(Math.cos(t * 1.6)) * z * 2; g.fillStyle = '#04060f'; g.fillRect(x - z * 4, ty - z * 7, z * 8, z * 13); g.fillStyle = '#2b3b74'; g.fillRect(x - z * 3, ty - z * 6, z * 6, z * 11); g.fillStyle = '#ffc83a'; g.fillRect(x - z * 2, ty - z * 4, z * 4, z * 3); g.fillStyle = '#4fd06a'; g.fillRect(x - z * 2, ty, z * 4, z);
        } })
    ];
    const R = S.record;
    put(box, head('ひとりで'), el('div.so', null, el('div.so-g', null, P.map(p => p.b)),
      el('p.small.dim.center.so-r', null, R.games ? ['通算 ', el('b.num', null, String(R.games)), '試合　', el('b.num', null, String(R.win)), '勝 ', el('b.num', null, String(R.lose)), '敗', R.draw ? [' ', el('b.num', null, String(R.draw)), '分'] : null, '　読み勝ち ', el('b.num', null, String(R.reads)), '回', R.run > 1 ? el('b.gold', null, '　' + R.run + '連勝中！') : null] : 'まだ試合をしていません。まずは予選の一回戦から！')));
    song('lobby');
    return { tick(dt, t) { for (const p of P) p.draw(t); if (live) live(dt); }, unmount() { live = null; } };
  }

  /* 支度の窓。会場の見本が、選んだとおりにすぐ変わる */
  let live = null;                                                        // 窓が開いとる間だけ、画面の tick から呼ばれる
  const field = (label, body, note) => el('div.fm', null, el('div.fm-l', null, label), body, note || null);
  function picks(items, val, fn) {
    const bs = items.map(it => el('button.su-k', { type: 'button', role: 'radio', on: { click: () => { ui('ui_tab'); set(it.v); fn(it.v); } } }, it.label)), box = el('div.su-ks', { role: 'radiogroup' }, bs);
    function set(v) { bs.forEach((b, i) => { const on = items[i].v === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); }
    set(val); return box;
  }
  const scenes = () => [{ v: '', label: 'おまかせ' }].concat(StScenery.KINDS.map(k => ({ v: k.id, label: k.label })));
  const LEVEL_NOTE = ['のんびり屋。ルールを覚えるのに', '読みはそこそこ。肩ならしに', '何手か先まで読んでくる。技の休みも覚えている', '手加減なし。こちらの手を読んだうえで来る'];
  const AURA = ['#7fd0a0', '#7fb8ff', '#ffb04a', '#ff5a4a'];                 // 影絵のふちの色。強いほど赤い

  /* うちのチームを見せて、えらび直せる1段。n: 出す数、max: 連れていける数 */
  function teamLine(n, max, fn) {
    const box = el('div.tl');
    const paint = () => { const t = StDex.ensureTeam(); fill(box, el('div.tl-t', null, el('span.cut', null, t.name), btn('かえる', () => StUITeam.chooser({ n: n(), title: '使うチームをえらぶ', ok: 'このチームにする', onOk: () => { paint(); fn(); } }), { cls: 'small', aria: 'チームをかえる' })), StUITeam.strip(t, squad(t, n(), max()).length)); };
    paint(); box.paint = paint; return box;
  }

  function prepare(mode) {
    const watch = mode === 'watch', m = mem(mode, watch ? { fmt: 'double', level: 2, scn: '', mine: false } : { fmt: 'single', level: 1, scn: '', cost: true });
    if (m.scn && !StScenery.KINDS.some(k => k.id === m.scn)) m.scn = '';
    const ring = new Ring(), badge = el('div.rg-b'), fNote = el('p.small.dim'), lNote = el('p.small.dim');
    let spin = 0, k = 0;
    const show = () => {
      const F = FORMATS[m.fmt], me = !watch || m.mine ? StDex.teamDefs(StDex.ensureTeam(), F.mons) : null, foes = StDex.random(6, 1000 + k * 31, { avoid: me ? me.map(d => d.uid) : [] });
      ring.scene(m.scn || 'night'); ring.set(lineup(m.fmt, me ? { defs: me } : { defs: foes.slice(3), hide: AURA[m.level] }, { defs: foes, hide: AURA[m.level] }));
      fNote.textContent = F.note + '。' + F.maxMons + '体から' + F.mons + '体を' + (watch ? 'CPUが' : '') + 'えらびます'; lNote.textContent = LEVEL_NOTE[m.level] || '';
      badge.textContent = m.scn ? StScenery.KINDS.find(q => q.id === m.scn).label : '会場はおまかせ';
    };
    const line = teamLine(() => FORMATS[m.fmt].mons, () => FORMATS[m.fmt].maxMons, show), wrapLine = field('自分のチーム', line);
    const redo = () => { line.paint(); show(); if (watch) wrapLine.hidden = !m.mine; };
    const go = () => { StSave.save(); live = null; play({ ...m, mode, cost: watch ? true : m.cost }); };
    sheet({ title: watch ? 'CPU観戦' : 'フリー対戦', cls: 'su', onClose: () => { live = null; },
      body: el('div.su-g', null, el('div.su-l', null, el('div.rg', null, ring.cv, badge), el('div.su-t', { cls: watch ? 'late' : '' }, watch ? toggle('自分のチームも出す', m.mine, v => { m.mine = v; redo(); }, 'CPUが、かわりに動かします') : null, wrapLine)), el('div.su-f', null,
        field('形式', seg(Object.values(FORMATS).map(F => ({ v: F.id, label: F.label })), m.fmt, v => { m.fmt = v; redo(); }), fNote),
        field('CPUの強さ', seg(CPU_JP.map((label, v) => ({ v, label })), m.level, v => { m.level = v; show(); }), lNote),
        field('会場', picks(scenes(), m.scn, v => { m.scn = v; show(); })),
        watch ? null : toggle('所持コストのルール', m.cost, v => { m.cost = v; }, '倒れた子のコストだけチームの体力が減る。0になったら負け'))),
      footer: [btn(watch ? '観戦をはじめる' : '対戦スタート', go, { cls: 'main big', snd: 'ui_order' })] });
    redo();
    live = dt => { if ((spin += dt) > 1.1) { spin = 0; k++; if (!calm()) show(); } ring.update(dt); ring.draw(); };
  }

  /* 1台を渡しあう対戦。席ごとに 名前・人かCPUか・使うチーム */
  const seatName = ['', '', '', ''];                                      // 打った名前は、この画面を開いとる間は覚えとく
  function hotSeat() {
    const m = mem('hot', { fmt: 'single', level: 1, scn: '', cost: true, cpu: [false, false, true, true], team: [0, -1, -1, -1] });
    if (!['single', 'double', 'tag', 'royal'].includes(m.fmt)) m.fmt = 'single';
    seatName[0] = seatName[0] || StSave.d.name;
    const ring = new Ring(), badge = el('div.rg-b'), rows = el('div.hs'), note = el('p.small.dim'), lv = field('CPUの強さ', seg(CPU_JP.map((label, v) => ({ v, label })), m.level, v => { m.level = v; show(); })), err = el('p.small.hs-e', { hidden: true });
    const sideOf = i => Math.floor(i / FORMATS[m.fmt].seatsPerSide), count = () => FORMATS[m.fmt].sides * FORMATS[m.fmt].seatsPerSide, free = () => count() > 2, isCpu = i => free() && !!m.cpu[i];
    const faces = (t, size) => el('span.hs-n', null, el('span.cut', null, t.name), StUITeam.strip(t, squad(t, FORMATS[m.fmt].mons, FORMATS[m.fmt].maxMons).length, { size }));
    const teamOf = i => { const T = StSave.d.teams; return m.team[i] >= 0 && T.length ? T[Math.min(m.team[i], T.length - 1)] : null; };
    function show() {
      const F = FORMATS[m.fmt], n = count(), D = Array.from({ length: n }, (_, i) => (teamOf(i) && !isCpu(i) ? { defs: StDex.teamDefs(teamOf(i), F.mons) } : { defs: StDex.random(F.mons, 60 + i), hide: SIDE[sideOf(i)].col }));
      const L = []; (SPOT[m.fmt] || []).forEach((slots, s) => slots.forEach(([x, y, z], j) => { const q = m.fmt === 'tag' ? s * 2 + j : s, d = D[q].defs[m.fmt === 'tag' ? 0 : j]; if (d) L.push({ d, x, y, s: z, hide: D[q].hide, back: s === 0 || (m.fmt === 'royal' && s === 1), col: s, from: x < 192 ? -1 : 1 }); }));
      ring.scene(m.scn || 'stadium'); ring.set(L); badge.textContent = m.scn ? StScenery.KINDS.find(q => q.id === m.scn).label : '会場はおまかせ';
      note.textContent = { single: '2人で、1体ずつ出して対戦', double: '2人で、2体ずつ出して対戦', tag: '2人組どうし。2人で組んで、CPUの2人組に挑むのもおすすめ', royal: '全員が敵。最後まで残った人の勝ち' }[m.fmt] + '。' + F.maxMons + '体から' + F.mons + '体をえらびます';
      lv.hidden = !Array.from({ length: n }, (_, i) => isCpu(i)).some(Boolean); err.hidden = true;
    }
    function paint() {
      const n = count();
      fill(rows, Array.from({ length: n }, (_, i) => {
        const c = SIDE[sideOf(i)], cpu = isCpu(i), t = teamOf(i), inp = el('input', { type: 'text', maxlength: '10', value: seatName[i], placeholder: cpu ? 'CPU' : i + 1 + '人め', disabled: cpu, 'aria-label': i + 1 + '人めの名前', autocomplete: 'off' });
        inp.addEventListener('input', () => { seatName[i] = inp.value; });
        return el('div.hs-r', { style: { '--c': c.col } }, el('span.hs-k', null, el('b', null, i + 1 + 'P'), c.jp), el('div.hs-m', null,
          el('div.hs-a', null, inp, free() ? seg([{ v: 0, label: '人' }, { v: 1, label: 'CPU' }], cpu ? 1 : 0, v => { m.cpu[i] = !!v; paint(); show(); }) : null),
          cpu ? null : el('button.hs-t', { type: 'button', on: { click: () => { ui('ui_tab'); pickTeam(i); } } }, t ? faces(t, 28) : el('span.grow', null, 'おまかせ', el('span.hs-o', null, 'だれが来るかは、えらぶ時のお楽しみ')), el('span.gold', null, 'かえる'))));
      }));
    }
    function pickTeam(i) {
      const T = StSave.d.teams, set = v => { m.team[i] = v; h.close(); paint(); show(); };
      const h = sheet({ title: i + 1 + 'Pの使うチーム', body: el('div.col', null, btn('おまかせ', () => set(-1), { cls: 'wide' + (m.team[i] < 0 ? ' on' : ''), sub: 'レンタルもふくめて、くじ引きで決まります' }),
        T.map((t, k) => el('button.hs-t.hs-p', { type: 'button', cls: m.team[i] === k ? 'on' : '', on: { click: () => { ui('ui_pick'); set(k); } } }, faces(t, 40)))) });
    }
    const go = () => {
      const n = count(), F = FORMATS[m.fmt], ppl = Array.from({ length: n }, (_, i) => i).filter(i => !isCpu(i));
      if (!ppl.length) { err.textContent = '1人は「人」にしてください。全員CPUで見るなら「CPU観戦」へどうぞ'; err.hidden = false; return; }
      StSave.save(); live = null;
      const start = swap => {
        const seed = newSeed(), used = new Set(), G = guests(m.level, seed, n), seats = Array.from({ length: n }, (_, i) => {
          if (isCpu(i)) return { name: G[i][0], cpu: m.level, team: null };
          let nm = StParty.text(seatName[i], 10) || i + 1 + '人め'; while (used.has(nm)) nm = Array.from(nm).slice(0, 8).join('') + '(' + (i + 1) + ')'; used.add(nm);
          return { name: nm, cpu: null, team: teamOf(i) };
        });
        meet(plan({ fmt: m.fmt, seed, seats, cost: m.cost, bring: F.maxMons }), F.mons, { title: 'ひとつの画面で対戦', kind: 'free', again: !!swap, sub: F.label + '・' + ppl.length + '人', scenery: pickScene(m.scn, seed), bgm: songFor(m.fmt), talk: null }, { again: () => start(true) }, swap);
      };
      start(false);
    };
    sheet({ title: 'ひとつの画面で対戦', cls: 'su', onClose: () => { live = null; },
      body: el('div.su-g', null, el('div.su-l', null, el('div.rg', null, ring.cv, badge)), el('div.su-f', null,
        field('形式', seg(Object.values(FORMATS).map(F => ({ v: F.id, label: F.label })), m.fmt, v => { m.fmt = v; paint(); show(); }), note),
        field('出る人', rows, el('p.small.dim', null, '番が来た人に、この端末を渡してください。だれを出すかも、えらんだ手も、相手には見えません')), lv,
        field('会場', picks(scenes(), m.scn, v => { m.scn = v; show(); })), toggle('所持コストのルール', m.cost, v => { m.cost = v; }, '倒れた子のコストだけチームの体力が減る。0になったら負け'))),
      footer: [el('div.col.grow', { style: { gap: '4px' } }, err, btn('対戦スタート', go, { cls: 'main big wide', snd: 'ui_order' }))] });
    paint(); show();
    live = dt => { ring.update(dt); ring.draw(); };
  }


  /* ============================================================
     9. 四皇チャレンジ
     ============================================================ */
  let goNext = '';                                                        // 勝って戻ってきた時に、続けて開く相手
  /* 錠前。絵文字やと端末ごとに顔が変わるけん、ドットで描く */
  function lockEl() {
    const c = mkCv(9, 11), g = c.getContext('2d'); g.fillStyle = '#c3cdea'; g.fillRect(2, 0, 5, 1); g.fillRect(1, 1, 2, 4); g.fillRect(6, 1, 2, 4); g.fillRect(0, 5, 9, 6); g.fillStyle = '#1a2346'; g.fillRect(4, 7, 1, 2);
    c.className = 'ch-s off'; return c;
  }
  const foesOf = t => StTrainers.team(t, StDex.list, StDex.build);
  /* 見せる時の並びはコストの高い順。出してくる順のまま並べたら、いちばん左が先頭やと分かってしまう */
  const shelf = L => L.slice().sort((a, b) => b.cost - a.cost || (a.name < b.name ? -1 : 1));

  function challenge(box, a) {
    if (a.hall) return hall(box, a);
    const S = StSave.d, P = StTrainers.progress(S.clear), LIST = StTrainers.LIST, cards = {}, arts = [];
    const card = t => {
      const won = StTrainers.won(S.clear, t), open = StTrainers.isOpen(S.clear, t), st = won ? 'won' : P.next === t ? 'next' : open ? 'open' : 'lock', cv = el('canvas.ch-cv'), n = S.clear[t.id] || 0, face = bust(t.id), foe = foesOf(t), star = foe[foe.length - 1];
      const low = t.stage === '予選', mark = won ? el('span.ch-s', null, '突破' + (n > 1 ? ' ×' + n : '')) : st === 'next' ? el('span.ch-s.now', null, low ? 'つぎ' : 'つぎの相手') : null;      // 予選の札は細いけん、印は名前のすぐ上に出す
      const b = cards[t.id] = el('button.ch-c', { type: 'button', cls: t.boss ? 'boss' : '', data: { st }, style: { '--c': t.col }, 'aria-label': t.title + '、' + t.name + '、' + FORMATS[t.fmt].label + '、' + CPU_JP[t.level] + (won ? '、突破ずみ' : open ? '' : '、まだ挑めません'),
        on: { click: () => { if (st === 'lock') { ui('ui_tab'); toast('「' + LIST[LIST.indexOf(t) - 1].title + '」に勝つと挑めます'); return; } ui('ui_drawer'); versus(t); } } }, cv,
        el('span.ch-h', null, crest(t), el('span.cut.ch-t', null, t.title)), el('span.ch-n', null, st === 'lock' ? '？？？' : t.name, low ? mark : null), el('span.ch-f', null, FORMATS[t.fmt].label + '・' + CPU_JP[t.level]),
        st === 'lock' ? lockEl() : low ? null : mark);
      let im = null; if (star) StDex.images(star).then(x => { im = x; paint(); });
      function paint() {
        const c = fitCv(cv, DPR()); if (!c) return;
        const { g, w, h } = c; g.clearRect(0, 0, w, h);
        const k = Math.max(1, Math.floor(Math.min(h * (t.boss ? 0.94 : 0.72), w * 0.62) / 33 * 2) / 2), W = 34 * k, H = 33 * k, fx = t.boss ? w * 0.5 - W / 2 : t.stage === '予選' ? w / 2 - W / 2 : 4, s = Math.min(h * (t.boss ? 0.86 : 0.62), w * 0.46);
        if (im && t.stage !== '予選') { if (t.boss) { puppet(g, im, { x: w - s * 0.58, y: h - 8, s, hide: won ? null : t.col, u: 0.2, anim: 'idle' }); } else puppet(g, im, { x: w - s * 0.54, y: h - 8, s, hide: won ? null : t.col, u: 0.2, anim: 'idle' }); }
        if (face) { g.imageSmoothingEnabled = false; if (st === 'lock') g.drawImage(sil(face, '#28345f'), fx, h - H + k, W, H); else g.drawImage(face, fx, h - H + k, W, H); }
      }
      arts.push(paint); return b;
    };
    const tier = (cls, L) => el('div.ch-tier.' + cls, null, L.map(card)), up = L => el('div.ch-up', { cls: L.every(t => StTrainers.won(S.clear, t)) ? 'lit' : '', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
    const q = LIST.filter(t => t.stage === '予選'), k4 = LIST.filter(t => t.stage === '四皇'), top = LIST.filter(t => t.boss), nx = P.next, has = P.complete;
    const main = has ? [btn('殿堂の間', () => StApp.go('challenge', { hall: true }), { cls: 'big' }), btn('王者と再戦', () => versus(top[0]), { cls: 'main big' })] : [btn('つぎは ' + nx.title, () => versus(nx), { cls: 'main big wide', sub: nx.name + '（' + FORMATS[nx.fmt].label + '・' + CPU_JP[nx.level] + '）' })];
    const body = el('div.ch-w', null, el('div.ch-g', null, tier('t1', top), up(k4), tier('t4', k4), up(q), tier('t3', q)));
    put(box, head('四皇チャレンジ', el('span.ch-p.num', null, el('b.gold', null, String(P.done)), '/' + P.all + ' 突破')), body, el('div.ch-b', null, main));
    song('lobby');
    const paintAll = () => arts.forEach(f => f());
    paintAll();
    const focus = goNext ? StTrainers.byId(goNext) : null, at = cards[(focus || nx || top[0]).id]; goNext = '';
    if (at) { const r = at.getBoundingClientRect(), b = body.getBoundingClientRect(); body.scrollTop += r.top - b.top - (b.height - r.height) / 2; }
    let wait = focus && StTrainers.isOpen(S.clear, focus) ? 0.45 : 0;
    if (wait) { at.classList.add('fresh'); jingle('ready'); }
    return { tick(dt) { if (wait && (wait -= dt) <= 0) { wait = 0; if (!StKit.topSheet()) versus(focus); } if (live) live(dt); }, onResize: paintAll, onKey(e) { if (e.key === 'Enter' && !e.repeat && document.activeElement === document.body) (has ? main[1] : main[0]).click(); }, unmount() { live = null; } };
  }

  /* 対戦カード。相手の顔ぶれは、試合が始まれば見えるものだけ（名前・タイプ・コスト）を出す。得意技は「うわさ」として1つだけ */
  function versus(t) {
    const team = foesOf(t), star = team[team.length - 1], foe = shelf(team), n = foe.length, F = FORMATS[t.fmt], ring = new Ring(), tricks = [].concat(t.trick || []).map(n => StParty.byName(n)).filter(Boolean), trick = tricks.length === 1 ? tricks[0] : null, anti = trick && trick.kind === 'attack' ? LOSES[trick.range] : null;
    ring.scene(t.scenery);
    const show = () => ring.set(lineup(t.fmt, { defs: StDex.teamDefs(StDex.ensureTeam(), n) }, { defs: [star, ...foe.filter(d => d !== star)] }));
    ring.over = (g, s) => {                                                // 「VS」の判こ
      const u = calm() ? 1 : seg01(s, 0.35, 0.6), out = calm() ? 0 : seg01(s, 1.3, 1.6); if (u <= 0 || out >= 1 || calm()) return;
      g.save(); g.globalAlpha = 1 - out; g.translate(192, 118); g.scale(1 + (1 - u) * 1.6, 1 + (1 - u) * 1.6); g.rotate(-0.09); tx(g, 'VS', 0, 0, 58, '#ffc83a', { edge: 12 }); g.restore();
    };
    const line = teamLine(() => n, () => F.maxMons, show);
    const h = sheet({ title: null, cls: 'su vs', onClose: () => { live = null; },
      body: el('div.su-g', null, el('div.su-l', null, el('div.rg', null, ring.cv, el('div.rg-b', null, StScenery.KINDS.find(k => k.id === t.scenery).label)), el('div.su-t.late', null, field('自分のチーム', line, el('p.small.dim', null, n < F.maxMons ? '顔ぶれを見せ合ってから、' + n + '体をえらびます' : '顔ぶれを見せ合ってから、出す順をえらびます')))), el('div.su-f', null,
        el('div.vs-h', { style: { '--c': t.col } }, bustEl(t, 2.5), el('div.grow', null, el('div.row', { style: { gap: '8px', flexWrap: 'nowrap' } }, crest(t), el('b.big.cut', null, t.title)), el('div.vs-n', null, t.name), el('div.small.dim', null, F.label + '・CPU ' + CPU_JP[t.level]))),
        el('div.paper.box.vs-w', null, '「' + t.lines.start + '」'),
        field('相手の' + n + '体', el('div.vs-f', { style: { '--n': n > 4 ? 3 : n } }, foe.map(d => el('div.vs-m', null, icon(d, 52, { pose: 'normal' }), el('span.cut', null, d.name), el('span.vs-ty', null, StKit.typeChips(d.types)), el('span.small.dim', null, 'コスト ', el('span.num.gold', null, String(d.cost))))))),
        el('div.box.line.vs-r', null, el('h3', null, 'うわさ'), el('p', null, t.rumor), trick ? el('div.vs-tr', null, StKit.moveInfo(trick), anti ? el('div.small.vs-an', null, StKit.rangeChip(anti), el('span', null, RANGE_JP[anti] + 'の技なら撃ち勝てる')) : null) : tricks.length ? el('div.vs-tr.many', null, tricks.map(m => el('span.vs-tk', null, StKit.rangeChip(StKit.catOf(m)), el('span.cut', null, m.name)))) : null,
          el('p.small', null, t.habit), el('p.small.gold', null, 'ヒント：' + t.tip)))),
      footer: [btn('やめておく', () => h.close(), { cls: 'ghost' }), btn('挑む！', () => { live = null; fight(t); }, { cls: 'main big', snd: 'ui_order' })] });
    show(); jingle('vs');
    live = dt => { ring.update(dt); ring.draw(); };
  }

  function fight(t, swap) {
    const foe = foesOf(t), team = StDex.ensureTeam(), cfg = StTrainers.match(t, { seed: newSeed(), name: myName(), mons: squad(team, foe.length, FORMATS[t.fmt].maxMons), foe, cpu: null }), me = cfg.sides[0].seats[0];
    meet(cfg, foe.length, { title: '四皇チャレンジ', kind: t.boss ? 'king' : t.stage === '四皇' ? 'boss' : 'trial', level: t.level, again: !!swap, sub: t.title + '・' + t.name, scenery: t.scenery, bgm: songFor(t.fmt, t.boss), talk: { side: 1, name: t.name, ...t.lines } },
      { again: () => fight(t, true), onOver: r => (r.mine === true ? cleared(t, me.mons) : null) }, swap, t);
  }
  /* 勝った印を付ける。強くなるものは何も渡さん（掟7。印と、次の相手だけ） */
  function cleared(t, mine) {
    const S = StSave.d, first = !StTrainers.won(S.clear, t);
    S.clear[t.id] = (S.clear[t.id] || 0) + 1;
    if (t.boss) {
      const d = new Date(), H = mem('hall', { mons: [], name: '', day: '', games: 0 });
      Object.assign(H, { mons: mine.map(x => ({ key: x.uid, style: x.style, moves: x.moves.map(m => m.id) })), name: S.name, day: d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日', games: S.record.games });
    }
    StSave.save(true);
    if (t.boss) return { next: { label: first ? '殿堂の間へ' : '殿堂の間を見る', fn: () => StApp.swap('challenge', { hall: true, fresh: true }) } };
    const nx = StTrainers.progress(S.clear).next;
    return { next: { label: first && nx ? 'つぎは ' + nx.title : 'チャレンジへもどる', fn: () => { goNext = first && nx ? nx.id : ''; StApp.back(); } } };
  }

  /* 殿堂の間。王者を倒したチームが並ぶ */
  function hall(box, a) {
    const S = StSave.d, H = mem('hall', { mons: [], name: '', day: '', games: 0 }), won = H.mons.map(m => StDex.build(m)).filter(Boolean), team = StDex.ensureTeam(), defs = won.length ? won : StDex.teamDefs(team, 6), champ = StTrainers.LIST[StTrainers.LIST.length - 1];
    const back = new Back('night'), crown = mkCv(82, 38), dmCv = el('canvas.mn-dm'), par = new Parade({ seed: 9, onTap: d => { chat.push(d.name + '！！', '#ffff00'); ui('ui_pick'); } }), chat = new Chat(dmCv, crowd(PARTY, 'end.king'), 77 + S.record.games, defs.map(d => d.name), 20);
    crown.getContext('2d').drawImage(bakeLogo(true).art, 0, 0); crown.className = 'hl-cr'; chat.rate = 2.6; par.next = 0.8;
    const foot = el('div.hl-b', null,
      el('div.box.gold.hl-c', null, el('div.hl-w', null, bustEl(champ, 1.5), el('p.small.grow', null, '「' + champ.lines.lose + '」')),
        el('div.hl-m', null, defs.map(d => el('span.cut', null, d.name))), el('p.small.dim.center', null, won.length ? [H.day, '　通算' + H.games + '試合め'].join('') : '王者を倒した、あなたのチーム')),
      el('div.row', { style: { flexWrap: 'nowrap' } }, btn('タイトルへ', () => StApp.home(), { cls: 'grow' }), btn('王者と再戦', () => { versus(champ); }, { cls: 'main grow' })));
    const top = el('div.hl-t', null, crown, el('b', null, '殿堂入り'), el('span', null, (StParty.text(H.name, 10) || S.name || 'あなた') + 'は、新しい王者になった！'));
    box.classList.add('hl'); put(box, back.box, el('div.hl-s'), par.cv, dmCv, top, foot, el('button.btn.small.ghost.mn-back.hl-x', { type: 'button', 'aria-label': 'もどる', on: { click: () => { ui('ui_tab'); StApp.back(); } } }, '←'));
    par.set(defs); back.sc.board('新王者', H.name || S.name || '誕生！'); back.sc.hype(1);
    song('win'); if (a.fresh) jingle('rank');
    let next = 0.2, k = 0, at = () => null;
    function fit() {
      const W = box.clientWidth, Hh = box.clientHeight, tall = Hh > W * 1.1, low = !tall && Hh < 460; box.dataset.lay = tall ? 'tall' : 'wide'; box.classList.toggle('low', low);
      const fh = foot.offsetHeight, sky = low ? 0 : top.offsetTop + top.offsetHeight - (tall ? 10 : 0);
      back.fit(sky, Hh - fh - sky - 70); const floor = back.floor;
      dmCv.style.height = Math.round(tall ? floor + 10 : Hh * 0.6) + 'px';
      /* 表彰台：まん中が1番、左右へ下がっていく */
      at = (i, n, w, h) => {
        const ord = [0, -1, 1, -2, 2, 3], x0 = tall ? w / 2 : w * 0.33, area = tall ? w : w * 0.62, base = tall ? h - fh - 16 : h - 22, two = n > 4 && tall, row = two && i > 2 ? 1 : 0, cnt = two ? (row ? n - 3 : 3) : n, j = two ? (row ? i - 3 : i) : i, s = clamp(Math.min(area / (tall ? cnt + 0.15 : cnt * 0.82 + 0.2), (base - floor) * (two ? 0.5 : 0.62) + 30), 54, Math.max(190, Hh * 0.23));
        const p = two || n <= 4 ? (cnt % 2 ? ord[j] : [-0.5, 0.5, -1.5, 1.5][j]) : ord[j] - (n % 2 ? 0 : 0.5);
        const x = clamp(x0 + p * area / Math.max(cnt, 1) * 0.94, s * 0.45, w - s * 0.45);
        return { x, y: two ? (row ? base : base - s * 0.94) : base - (j === 0 ? s * 0.16 : 0), s: two && !row ? s * 0.94 : s, flip: x > x0 + 2 };
      };
      chat.px = clamp(Math.min(W, Hh) / 17, 17, 28); chat.fit();
    }
    fit();
    return {
      tick(dt, t) {
        if ((next -= dt) <= 0) { next = 5.5; if (!calm()) { back.sc.confetti(['#ffd24a', '#ff5a4a', '#4a9cff', '#4fd06a'][k % 4]); back.sc.flash(16); back.sc.wave(); } k++; }
        back.update(dt); back.draw(); par.update(dt); par.draw(at); chat.update(dt); if (live) live(dt);
      },
      onResize: fit, unmount() { live = null; chat.dm.clear(); back.sc.hype(0.25); }
    };
  }


  /* ============================================================
     10. せってい。上の見本が、変えたとおりに動く（文字で説明するより早い）
     ============================================================ */
  function options(box) {
    const o = opt(), S = StSave.d, ring = new Ring(), dmCv = el('canvas.mn-dm'), mine = StDex.teamDefs(StDex.ensureTeam(), 1)[0], foe = StDex.random(1, 5, { avoid: [mine.uid] })[0];
    const chat = new Chat(dmCv, CHAT, 5, [mine.name, foe.name]), view = el('div.op-v', null, ring.cv, dmCv, el('span.rg-b', null, '見本'));
    let clock = 0, tune = '';
    const save = () => { StSave.save(); chat.apply(); }, sound = () => { applySound(); StSave.save(); };
    ring.scene('night');
    /* 手前の子が技を出して、奥の子が受ける。速さ・ゆれ・見込みが、この1往復で全部分かる */
    const LOOP = 2.6, hitAt = 0.52;
    ring.set([{ d: mine, x: 104, y: 206, s: 118, back: true, col: 0, act: () => (clock < 0.75 ? { anim: 'attack', u: clock / 0.75 } : { anim: 'idle', u: (clock / 2.6) % 1 }) },
      { d: foe, x: 282, y: 134, s: 88, col: 1, act: () => (clock > hitAt && clock < hitAt + 0.62 ? { anim: 'hurt', u: (clock - hitAt) / 0.62 } : { anim: 'idle', u: ((clock + 1) / 2.6) % 1 }) }]);
    ring.over = g => {
      const u = (clock - hitAt) / 0.4; if (u > 0 && u < 1) { const r = 10 + u * 34; for (let i = 0; i < 9; i++) { const a = i * TAU / 9 + 0.3; pxLine(g, 282 + Math.cos(a) * r, 92 + Math.sin(a) * r, 282 + Math.cos(a) * (r + 13 * (1 - u)), 92 + Math.sin(a) * (r + 13 * (1 - u)), 3, i % 2 ? '#ffffff' : '#ffd23a'); } if (o.shake && u < 0.2) { g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(0, 0, 384, 216); } }
      if (o.guess === true) { plate(g, 224, 146, 118, 20, '#0b1230', '#33457a'); tx(g, '見込み 32〜41', 283, 157, 14, '#ffc83a', { edge: 0 }); }
    };
    const name = el('input', { type: 'text', maxlength: '10', value: S.name, placeholder: '10文字まで', 'aria-label': '名前', autocomplete: 'off', on: { change: () => { S.name = StParty.text(name.value, 10); name.value = S.name; StSave.save(true); } } });
    const card = (t, ...k) => el('section.box.line.op-c', null, el('h3', null, t), k);
    const slide = (label, key, min, max, step, fn, done) => slider(label, { min, max, step, val: o[key], fmt: pct, done }, v => { o[key] = v; fn(); });
    const songs = (() => { try { return StSound.TRACKS || []; } catch (e) { return []; } })(), canFile = typeof StSound !== 'undefined' && !!StSound.useFile;

    /* 自分の曲。読むのはこの端末の中だけで、保存はせん（1曲で何MBもあって、置き場がすぐ埋まる） */
    function mySong() {
      if (!songs.length || !canFile) return null;
      let id = tune || songs[0].id;
      const sel = el('select', { 'aria-label': '場面', on: { change: () => { id = sel.value; hear(); } } }, songs.map(x => el('option', { value: x.id }, x.label))), msg = el('p.small.dim'), back = btn('仮の曲にもどす', () => { StSound.useFile(id, null).then(r => { hear(); tell(r); }); }, { cls: 'small ghost' });
      const tell = r => { msg.textContent = r ? r.msg : StSound.fileOf(id) ? '自分の曲が入っています' : ''; msg.classList.toggle('op-ng', !!(r && !r.ok)); back.hidden = !StSound.fileOf(id); };
      const hear = () => { tune = id; tell(); song(id); };
      const file = el('input', { type: 'file', accept: 'audio/*', hidden: true, on: { change: () => { const f = file.files[0]; if (!f) return; msg.textContent = '読みこみ中…'; f.arrayBuffer().then(b => StSound.useFile(id, b)).then(r => { tell(r.ok ? { ok: true, msg: '「' + StParty.text(f.name, 24) + '」に変えました' } : r); if (r.ok) song(id); }, () => tell({ ok: false, msg: 'ファイルを読めませんでした' })); file.value = ''; } } });
      const drop = el('div.col.op-f', { on: { dragover: e => { e.preventDefault(); drop.classList.add('over'); }, dragleave: () => drop.classList.remove('over'), drop: e => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) f.arrayBuffer().then(b => StSound.useFile(id, b)).then(r => { tell(r.ok ? { ok: true, msg: '「' + StParty.text(f.name, 24) + '」に変えました' } : r); if (r.ok) song(id); }, () => tell({ ok: false, msg: 'ファイルを読めませんでした' })); } } },
        el('div.op-l', null, '自分の曲を流す'), el('div.row', { style: { flexWrap: 'nowrap' } }, el('div.grow', null, sel), btn('聴く', hear, { cls: 'small' })), el('div.row', null, btn('ファイルをえらぶ', () => file.click(), { cls: 'small' }), back, file), msg, el('p.small.dim', null, '場面ごとに、好きな曲に変えられます。覚えておくのは、この画面を閉じるまでです'));
      tell(); return drop;
    }
    const wipe = () => { name.value = ''; const d = StSave.d; for (const k in d) delete d[k]; Object.assign(d, StSave.base()); const ok = StSave.save(true); StDex.refresh(); StDex.ensureTeam(); applySound(); StApp.home(); if (ok) toast('はじめの状態にもどしました', 'good'); };

    const L = [
      card('対戦の見せ方', el('div.op-l', null, '演出の速さ'), seg([1, 1.5, 2, 3].map(v => ({ v, label: '×' + v })), o.speed, v => { o.speed = v; clock = 0; save(); }), toggle('画面のゆれと光', o.shake, v => { o.shake = v; save(); }), typeof o.guess === 'boolean' ? toggle('威力の見込みを出す', o.guess, v => { o.guess = v; save(); }, '技をえらぶ時に、どのくらい効くかの目安が出ます') : null),
      card('弾幕', toggle('コメントを流す', o.dm, v => { o.dm = v; save(); }), toggle('観客のにぎやかし', o.npc, v => { o.npc = v; save(); }, 'ひとりで遊ぶ時も、客席からコメントが飛んできます'), slide('こさ', 'dmOpacity', 0.2, 1, 0.05, save), slide('大きさ', 'dmScale', 0.7, 1.6, 0.1, save)),
      card('音', slide('全体の音量', 'vol', 0, 1, 0.05, sound, () => ui('ui_order')), toggle('BGM', o.bgm, v => { o.bgm = v; sound(); }), slide('BGMの音量', 'bgmVol', 0, 1, 0.05, sound), toggle('音の無い技に、仮の音をつける', o.se, v => { o.se = v; sound(); }, '音ラボで割り当てた音が、いつでも優先です'), el('p.small.dim', null, 'どの技でどの音が鳴るかは、音ラボで変えられます。この画面から割り当てを変えることはありません'), mySong()),
      card('名前', name, el('p.small.dim', null, '得点板と、みんなで遊ぶ時のコメントに出ます')),
      card('記録をまっさらにする', el('p.small.dim', null, '消えるのは、このゲームのチーム・四皇チャレンジの印・戦績・設定・読み込んだ四皇モンです。制作ツールの四皇モンと、音ラボの割り当ては消えません'), el('div.row', null, arm('保存をぜんぶ消す', 'もう一度押すと、本当に消えます', wipe, { cls: 'hot' })))
    ];
    const right = el('div.op-r', null, L);
    put(box, head('せってい'), el('div.op', null, view, right));
    song('lobby');
    const fit = () => chat.fit(); fit();
    return {
      tick(dt) { clock += dt * o.speed; if (clock > LOOP) clock = 0; const s = o.shake && clock > hitAt && clock < hitAt + 0.25 ? 1 : 0; ring.cv.style.transform = s ? 'translate(' + Math.round((hash3(Math.floor(clock * 40), 1, 1) - 0.5) * 9) + 'px,' + Math.round((hash3(Math.floor(clock * 40), 2, 1) - 0.5) * 7) + 'px)' : ''; ring.update(dt); ring.draw(); chat.update(dt); },
      onResize: fit, unmount() { chat.dm.clear(); if (name.value !== S.name && S.name !== undefined) { S.name = StParty.text(name.value, 10); } StSave.save(true); }
    };
  }


  /* ============================================================
     11. あそびかた。小さい試合を動かして見せる。数字は必ず StCfg.RULE から作る

     図の論理は舞台と同じ 384×288（上 216 が会場、下 72 が会話の枠）。
     1ページ＝{ title, lines, draw(g, t, X) }。t は開いてからの秒、X は会場と四皇モン
     ============================================================ */
  const x2 = v => '×' + (Math.round(v * 100) / 100);
  /* 撃ち勝った時の伸び。式は engine.js の readBonus と同じ（賢さ0の子と100の子） */
  const WIN = [0, 1].map(k => 1 + RULE.read * ((RULE.readMin || 0) + (1 - (RULE.readMin || 0)) * k)), LONG = RULE.waits[RULE.waits.length - 1][1];
  const NEAR = { x: 104, y: 206, s: 116 }, FAR = { x: 284, y: 136, s: 88 };

  /* 会話の枠。戦闘と同じ場所・同じ色 */
  function say(g, s, t) {
    g.fillStyle = '#02040c'; g.fillRect(0, 216, 384, 72); g.fillStyle = '#5872bd'; g.fillRect(4, 220, 376, 64); g.fillStyle = '#f6f4e6'; g.fillRect(7, 223, 370, 58);
    const L = s.split('\n'), n = calm() || t == null ? 999 : Math.floor(t * 40); let k = 0;
    L.forEach((l, i) => { const c = Array.from(l); tx(g, c.slice(0, Math.max(0, n - k)).join(''), 20, L.length > 1 ? 240 + i * 24 : 252, 17, '#1c2333', { al: 'left', edge: 0 }); k += c.length; });
  }
  /* 段の区切り。[1段の秒数, 段の数] → [何段め, その段に入ってからの秒] */
  const step = (t, sec, n) => (calm() ? [0, sec * 0.62] : [Math.floor(t / sec) % n, t % sec]);
  const acts = (anim, t, at) => (t >= at && t < at + ANIMS[anim].dur ? { anim, u: (t - at) / ANIMS[anim].dur } : { anim: 'idle', u: (t / ANIMS.idle.dur) % 1 });
  function boom(g, x, y, u, col, r) {
    if (u <= 0 || u >= 1) return; r = r || 34;
    for (let i = 0; i < 10; i++) { const a = i * TAU / 10 + 0.2, q = r * (0.25 + u * 0.85); pxLine(g, x + Math.cos(a) * q, y + Math.sin(a) * q, x + Math.cos(a) * (q + r * 0.45 * (1 - u)), y + Math.sin(a) * (q + r * 0.45 * (1 - u)), 3, i % 2 ? '#ffffff' : col); }
    if (u < 0.35) pxDisc(g, x, y, r * 0.42 * (1 - u), '#ffffff');
  }
  /* 弾。尾を引く */
  function shotAt(g, x, y, vx, vy, col, r) { for (let i = 5; i >= 0; i--) pxDisc(g, x - vx * i * 7, y - vy * i * 7, r * (1 - i * 0.14), i ? col : '#ffffff'); pxDisc(g, x, y, r * 0.55, '#ffffff'); }
  const label = (g, s, x, y, bg, col) => { g.font = '15px ' + FONT; const w = Math.ceil(g.measureText(s).width) + 14; plate(g, x - w / 2, y - 11, w, 22, bg, '#02040c'); tx(g, s, x, y + 1, 15, col || '#ffffff', { edge: 0 }); };
  function chipR(g, r, x, y, s, dim) { plate(g, x - s / 2, y - s / 2, s, s, dim ? '#3a4366' : RANGE_COL[r], '#02040c'); g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x - s / 2, y - s / 2, s, Math.max(2, s * 0.08)); tx(g, RANGE_ICON[r], x, y + 1, Math.round(s * 0.7), dim ? '#8a96bf' : '#0b1024', { edge: 0 }); }
  function medal(g, n, x, y, u) { const k = pop(u); if (k <= 0) return; g.save(); g.translate(x, y); g.scale(k, k); pxDisc(g, 0, 0, 15, '#02040c'); pxDisc(g, 0, 0, 13, n === 1 ? '#ffc83a' : '#c3cdea'); tx(g, String(n), 0, 1, 20, '#2c1a00', { edge: 0 }); g.restore(); }
  function floorPlan(g) { g.fillStyle = '#0c1430'; g.fillRect(0, 0, 384, 216); g.fillStyle = '#121d42'; for (let x = 0; x < 384; x += 24) g.fillRect(x, 0, 1, 216); for (let y = 0; y < 216; y += 24) g.fillRect(0, y, 384, 1); }
  function arena(g, X) { g.imageSmoothingEnabled = false; g.drawImage(still(), 0, 0); for (const q of [FAR, NEAR]) venue('night').platform(g, q.x, q.y - 2, q.s * 0.44, q.s * 0.12, q === NEAR ? 0 : 1); }
  const me = (g, X, o) => X.me && puppet(g, X.me, { ...NEAR, back: true, ...o }), foe = (g, X, o) => X.foe && puppet(g, X.foe, { ...FAR, ...o });

  const PAGES = [
    { title: '速いほうが、先に動く', lines: ['1ターンに1手ずつ、全員が同時にえらびます。', '動く順番は「先制の技 → ふつうの技 → 後手の大技」。同じ段なら、素早さが高い子から。'],
      draw(g, t, X) {
        const [k, u] = step(t, 3.6, 3), mine1 = k !== 1 && k !== 2, A = mine1 ? 0.9 : 1.9, B = mine1 ? 1.9 : 0.9, big = k === 2;
        arena(g, X); foe(g, X, u > A + 0.3 && u < A + 0.92 ? acts('hurt', u, A + 0.3) : acts('attack', u, B)); me(g, X, u > B + 0.3 && u < B + 0.92 ? acts('hurt', u, B + 0.3) : acts('attack', u, A));
        boom(g, FAR.x, FAR.y - 44, (u - A - 0.28) / 0.4, '#ffd23a', big ? 58 : 34); boom(g, NEAR.x, NEAR.y - 54, (u - B - 0.28) / 0.4, '#ffd23a');
        label(g, '素早さ 82', 206, 184, '#1c284f'); label(g, '素早さ 45', 330, 156, '#1c284f');
        if (k === 1) label(g, '先制の技', 284, 34, '#1a6f8f'); if (big) label(g, '後手の大技', 104, 78, '#9a4a18');
        medal(g, mine1 ? 1 : 2, 44, 106, (u - 0.35) / 0.25); medal(g, mine1 ? 2 : 1, 344, 60, (u - 0.5) / 0.25);
        say(g, ['素早さが高い子から動く', '「先制」の技なら\nおそい子でも先に出せる！', '「後手」の大技は、あとまわし\nそのぶん、うんと痛い！'][k], u);
      } },
    { title: '三すくみで、撃ち勝つ', lines: ['相手がこのターンにえらんだ技に、分類で勝つと威力 ' + x2(WIN[0]) + '〜' + x2(WIN[1]) + '。賢い子ほど大きく伸びます。', '負けると ' + x2(RULE.readLose) + '。タイプは関係ありません。'],
      draw(g, t) {
        const [k, u] = step(t, 2.8, 3), P = { melee: [192, 44], remote: [300, 160], ranged: [84, 160] }, from = ['melee', 'remote', 'ranged'][k], to = BEATS[from], hit = seg01(u, 0.35, 0.75);
        floorPlan(g);
        for (const a of ['melee', 'remote', 'ranged']) {
          const b = BEATS[a], [x0, y0] = P[a], [x1, y1] = P[b], d = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / d, uy = (y1 - y0) / d, on = a === from, n = Math.floor((d - 84) / 15);
          for (let i = 0; i <= n; i++) { const q = 42 + i * 15 + (on && !calm() ? (t * 34) % 15 : 0); if (q > d - 40) continue; const x = x0 + ux * q, y = y0 + uy * q, c = on ? RANGE_COL[a] : '#33457a'; for (let j = 0; j < 5; j++) { g.fillStyle = c; const w = (4 - j) * 1.4; pxLine(g, x + ux * j - uy * w, y + uy * j + ux * w, x + ux * j + uy * w, y + uy * j - ux * w, 2, c); } }
        }
        for (const r of ['melee', 'remote', 'ranged']) {
          const [x, y] = P[r], w = r === from, l = r === to && hit > 0.6, [bx, by] = P[to], m = w ? Math.sin(hit * Math.PI) * 0.22 : 0, sh = l && u < 1.4 && !calm() ? Math.round(Math.sin(u * 60) * 3) : 0;
          chipR(g, r, x + (bx - x) * m + sh, y + (by - y) * m, w ? 54 : l ? 40 : 48, l); tx(g, RANGE_JP[r], x + (r === 'melee' ? 64 : 0), y + (r === 'melee' ? 0 : 41), 16, w ? '#ffc83a' : '#c3cdea');
        }
        boom(g, P[to][0], P[to][1], (u - 0.6) / 0.45, RANGE_COL[from], 40);
        tx(g, '勝つと', 192, 104, 14, '#9dadd8'); tx(g, x2(WIN[0]) + '〜' + x2(WIN[1]), 192, 124, 20, '#ffc83a');
        say(g, { melee: '「近接」は「遠隔」に勝つ\n力をためた相手の、ふところへ飛びこむ！', remote: '「遠隔」は「遠距離」に勝つ\n構えた相手の、足もとや頭上に出る！', ranged: '「遠距離」は「近接」に勝つ\n近づいてくる前に、撃ち落とす！' }[from], u);
      } },
    { title: '相手の手は、試合の中で読む', lines: ['だれが来るか、どんな技かは、出てからのお楽しみ。能力と育て方は、さいごまで秘密。', '強い技ほど長く休みます（最長' + LONG + 'ターン）。来そうな時は、交代か「間をとる」で受けると、ダメージが' + (RULE.switchTaken !== RULE.holdTaken ? '減ります。' : RULE.holdTaken === 0.5 ? '半分に。' : x2(RULE.holdTaken) + 'に。')],
      draw(g, t, X) {
        const [k, u] = step(t, 2.6, 5), left = k === 0 ? null : LONG + 1 - k, open = k > 0;
        floorPlan(g); if (X.foe) puppet(g, X.foe, { x: 304, y: 178, s: 132, ...(k === 1 ? acts('attack', u, 0.15) : acts('idle', t, 99)) });
        if (k === 1) boom(g, 214, 150, (u - 0.45) / 0.45, '#ffd23a', 46);
        tx(g, '相手の技', 24, 22, 15, '#9dadd8', { al: 'left' });
        for (let i = 0; i < 4; i++) {
          const y = 38 + i * 42, shown = open && i === 1, ready = shown && left <= 0; plate(g, 22, y, 176, 34, shown ? (ready ? '#8c1f1a' : '#1c284f') : '#141c38', ready ? '#ff5a4a' : '#33457a');
          if (shown) { chipR(g, X.bigCat, 42, y + 17, 24, !ready); tx(g, X.big, 60, y + 18, 15, ready ? '#ffffff' : '#9dadd8', { al: 'left', edge: 0 }); if (left > 0) { plate(g, 154, y + 6, 38, 22, '#0a1024', '#02040c'); tx(g, 'あと' + left, 173, y + 18, 13, '#ffc83a', { edge: 0 }); } else tx(g, '!', 184, y + 18, 20, '#ffd23a', { edge: 0 }); }
          else tx(g, '？？？', 110, y + 18, 16, '#5a6aa0', { edge: 0 });
        }
        say(g, ['相手が何を持っているか\n使われるまで分からない……', '大技が来た！ これで正体が分かった\nしばらく休みに入るぞ', 'まだ休み中。いまは大技が来ない！\n攻めるチャンスだ', 'もうすぐ休みが明ける……', '休みが明けた！ きっと来るぞ……\n交代して受ければ、痛さは減る'][k], u);
      } },
    { title: '遠距離どうしは、ぶつかる', lines: ['おたがいを狙った遠距離の技は、空中でぶつかって消えます（相殺）。', '力に差があると、強いほうが押し勝ちます。光線は弾より ' + x2(RULE.clashBeam) + ' 強い！'],
      draw(g, t, X) {
        const [k, u] = step(t, 3.4, 2), a = { x: 134, y: 148 }, b = { x: 258, y: 98 }, m = { x: 196, y: 123 }, f = seg01(u, 0.55, 1.05), d = Math.hypot(b.x - a.x, b.y - a.y), vx = (b.x - a.x) / d, vy = (b.y - a.y) / d, push2 = k === 1 ? seg01(u, 1.15, 1.6) : 0;
        arena(g, X); foe(g, X, k === 1 && u > 1.6 ? acts('hurt', u, 1.6) : acts('attack', u, 0.35)); me(g, X, acts('attack', u, 0.35));
        if (k === 0) { if (u > 0.55 && u < 1.05) { shotAt(g, a.x + (m.x - a.x) * f, a.y + (m.y - a.y) * f, vx, vy, '#ff7a2a', 9); shotAt(g, b.x + (m.x - b.x) * f, b.y + (m.y - b.y) * f, -vx, -vy, '#4ab4ff', 9); } boom(g, m.x, m.y, (u - 1.05) / 0.6, '#ffd23a', 52); if (u > 1.1) { const z = pop((u - 1.1) / 0.25); g.save(); g.translate(m.x, 66); g.scale(z, z); tx(g, '相殺！', 0, 0, 34, '#ffc83a', { edge: 9 }); g.restore(); } }
        else {
          const tip = { x: a.x + (m.x - a.x) * f + (b.x + 16 - m.x) * push2, y: a.y + (m.y - a.y) * f + (b.y - 6 - m.y) * push2 }, w = 7 + (calm() ? 0 : Math.sin(u * 40) * 1.5);
          if (u > 0.55 && u < 2) { g.globalAlpha = 1 - seg01(u, 1.75, 2); pxLine(g, a.x, a.y, tip.x, tip.y, w * 2 + 4, '#ff7a2a'); pxLine(g, a.x, a.y, tip.x, tip.y, w * 1.5, '#ffd23a'); pxLine(g, a.x, a.y, tip.x, tip.y, w * 0.8, '#ffffff'); g.globalAlpha = 1; }
          if (u > 0.55 && u < 1.05) shotAt(g, b.x + (m.x - b.x) * f, b.y + (m.y - b.y) * f, -vx, -vy, '#4ab4ff', 9); boom(g, m.x, m.y, (u - 1.02) / 0.35, '#4ab4ff', 34); boom(g, FAR.x, FAR.y - 44, (u - 1.58) / 0.45, '#ffd23a', 44);
          if (u > 1.2) { const z = pop((u - 1.2) / 0.25); g.save(); g.translate(m.x - 10, 60); g.scale(z, z); tx(g, '押し勝ち！', 0, 0, 30, '#ffc83a', { edge: 9 }); g.restore(); }
        }
        say(g, ['遠距離どうしが、ぶつかった！\nどちらも届かない', '光線は、弾より強い！\nそのまま押しこんだ！'][k], u);
      } },
    { title: 'ここぞで、叫べ！', lines: ['号令は' + RULE.quarterTurns + 'ターン（1クォーター）に1回だけ。使わなくても、次へは持ちこせません。', '聞くかどうかは、その子しだい。忠実な子ほど、よく聞いてくれます。'],
      draw(g, t, X) {
        const [k, u] = step(t, 3.2, 3), s = SHOUT[['blast', 'dodge', 'guard'][k]], z = pop(u / 0.25), H = RULE.shout;
        arena(g, X);
        const f = seg01(u, 0.95, 1.35), a = { x: 262, y: 92 }, b = { x: 118, y: 150 };
        foe(g, X, k === 0 ? (u > 1.35 ? acts('hurt', u, 1.35) : acts('idle', t, 99)) : acts('attack', u, 0.75));
        if (k === 0 && u > 0.5 && u < 2.2) for (let i = 0; i < 14; i++) { const q = (u * 1.6 + i / 14) % 1, x = NEAR.x + (hash3(i, 1, 4) - 0.5) * 96; g.globalAlpha = 1 - q; pxDisc(g, x, NEAR.y - 6 - q * 104, 5 * (1 - q * 0.5), i % 2 ? '#ff7a2a' : '#ffd23a'); g.globalAlpha = 1; }
        me(g, X, k === 0 ? acts('attack', u, 1.05) : k === 1 ? acts('dodge', u, 1.05) : u > 1.35 && u < 1.75 ? { anim: 'hold', u: 0.4 } : acts('idle', t, 99));
        if (k === 0) boom(g, FAR.x, FAR.y - 46, (u - 1.33) / 0.5, s.col, 62);
        else if (u > 0.95 && u < (k === 1 ? 1.65 : 1.35)) { const q = k === 1 ? seg01(u, 0.95, 1.65) * 1.75 : f; shotAt(g, a.x + (b.x - a.x) * q, a.y + (b.y - a.y) * q, -0.92, 0.38, '#b07aff', 9); }
        if (k === 2 && u > 0.6) { const r = 62 + (calm() ? 0 : Math.sin(u * 9) * 2), hit = seg01(u, 1.35, 1.6); g.globalAlpha = 0.85; pxRing(g, NEAR.x, NEAR.y - 52, r, r * 0.94, 3, hit > 0 && hit < 1 ? '#ffffff' : s.col); g.globalAlpha = 1; boom(g, 146, 132, (u - 1.35) / 0.4, s.col, 30); }
        if (z > 0) { g.save(); g.translate(128, 44); g.scale(z, z); g.rotate(-0.05); g.font = '34px ' + FONT; const w = g.measureText(s.label).width + 34; plate(g, -w / 2, -26, w, 50, '#ffffff', '#02040c'); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(-14, 22); g.lineTo(-26, 44); g.lineTo(6, 22); g.fill(); tx(g, s.label, 0, 1, 34, s.col, { edge: 5, ec: '#2a0f0a' }); g.restore(); }
        if (u > 1.4) label(g, ['威力 +' + pct(H.blast), 'よけやすさ +' + pct(H.dodge), 'ダメージ −' + pct(H.guard)][k], 262, 184, '#0b1230', s.col);
        say(g, ['「今だ！」と叫ぶと\nこのターンの威力が上がる', '「かわせ！」と叫ぶと\nこのターンは、よけやすくなる', '「ふんばれ！」と叫ぶと\nダメージが減り、倒れる一撃も耐えるかも'][k], u);
      } },
    { title: 'コストは、チームの体力', lines: ['チームの体力は、試合に出す1体につき' + RULE.ownPerMon + '。倒れた子のコストだけ減り、倒したほうは少し取り返します。',
        X => '0になっても、全員が倒れても負け。' + (X.dear < FORMATS.single.mons ? 'コストの高い子ばかりだと、' + X.dear + '体で負けることも！' : '強い子ほどコストが高く、倒れた時に痛い！')],
      draw(g, t, X) {
        const [k, u] = step(t, 5.4, 2), full = RULE.ownPerMon * FORMATS.single.mons, gain = (a, b) => { try { return Math.round(COST.gainOn(a, b)); } catch (e) { return 6; } }, cm = X.meCost, cf = X.foeCost, hit = 2.4, f = seg01(u, hit + 0.45, hit + 0.95);
        const own = k === 0 ? [full + gain(cm, cf) * f, full - cf * f] : [full + gain(cm, cf) - cm * f, full - cf + gain(cf, cm) * f];
        arena(g, X);
        foe(g, X, k === 0 ? (u > hit ? { anim: 'faint', u: seg01(u, hit, hit + 1.1) } : acts('idle', t, 99)) : acts('attack', u, hit - 0.35)); me(g, X, k === 1 ? (u > hit ? { anim: 'faint', u: seg01(u, hit, hit + 1.1) } : acts('idle', t, 99)) : acts('attack', u, hit - 0.35));
        boom(g, k ? NEAR.x : FAR.x, k ? NEAR.y - 54 : FAR.y - 44, (u - hit + 0.05) / 0.45, '#ffd23a', 46);
        label(g, 'コスト ' + cm, 206, 184, '#1c284f', '#ffc83a'); label(g, 'コスト ' + cf, 330, 156, '#1c284f', '#ffc83a');
        [0, 1].forEach(i => {
          const x = i ? 200 : 8, w = 176, v = Math.max(0, own[i]), c = SIDE[i], down = i !== k, at = q => Math.round(142 * clamp(q / full, 0, 1)), risk = down && u > hit ? v : v - (i ? cf : cm);
          plate(g, x, 6, w, 34, '#0b1230', '#02040c'); g.fillStyle = c.col; g.fillRect(x, 6, 22, 34); tx(g, c.jp, x + 11, 24, 16, '#ffffff', { edge: 3 }); g.fillStyle = '#02040c'; g.fillRect(x + 28, 28, 142, 8); g.fillStyle = c.col; g.fillRect(x + 28, 28, at(v), 8);
          /* いまいる子が倒れたら減る分。対戦画面の得点板と同じ、ななめのしま */
          g.fillStyle = 'rgba(4,8,22,.66)'; for (let q = 0; q < 8; q++) for (let z = at(risk); z < at(v); z++) if ((z + q) % 5 < 2) g.fillRect(x + 28 + z, 28 + q, 1, 1);
          tx(g, String(Math.round(v)), x + 170, 18, 17, '#ffffff', { al: 'right', edge: 0 }); tx(g, 'チームの体力', x + 28, 18, 12, '#9dadd8', { al: 'left', edge: 0 });
          const val = down ? (k ? cm : cf) : k ? gain(cf, cm) : gain(cm, cf); if (u > hit + 0.4 && u < hit + 2.3) tx(g, (down ? '−' : '+') + val, x + 120, 58 - ease((u - hit - 0.4) / 0.4) * 4, 24, down ? '#ff8a7a' : '#7fe07f', { edge: 6 });
        });
        if (u < hit) say(g, 'しまの分は、いまいる子が倒れたら減る\n棒がぜんぶしまになったら、次で終わり！', u); else say(g, ['相手の子が倒れた！\n相手チームの体力が、コストのぶん減る', 'うちの子が倒れた……\n今度は、こちらが減る番'][k], u - hit);
      } },
    { title: 'みんなで遊ぶ', lines: [null, '席につかない人は観客席へ。打ったコメントが、試合の上を流れます。'],
      cmd: 'npm run arena',
      draw(g, t, X) {
        floorPlan(g); const flow = (t * 46) % 260, wave = calm() ? 1 : Math.floor(t * 2) % 3;
        /* 1人のPC（親機）。画面に QR と、流れるコメント */
        plate(g, 26, 34, 176, 118, '#02040c', '#5872bd'); g.save(); g.beginPath(); g.rect(30, 38, 168, 110); g.clip(); g.imageSmoothingEnabled = false; g.drawImage(still(), 90, 40, 230, 150, 30, 38, 168, 110); g.fillStyle = 'rgba(5,9,24,.45)'; g.fillRect(30, 38, 168, 110);
        if (!calm()) { tx(g, '8888888', 206 - flow, 52, 14, '#ffffff', { al: 'left', edge: 3 }); tx(g, 'いけー！', 270 - flow, 70, 15, '#ffff00', { al: 'left', edge: 3 }); tx(g, 'かわした！', 330 - flow, 132, 14, '#00ffff', { al: 'left', edge: 3 }); } g.restore();
        g.fillStyle = '#5872bd'; g.fillRect(104, 154, 20, 12); g.fillRect(74, 166, 80, 6);
        const q = 116 - 33, r = 60; g.fillStyle = '#ffffff'; g.fillRect(q - 5, r - 5, 71, 71); g.fillStyle = '#0b1024'; for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) { const c = (a, b) => x >= a && x < a + 5 && y >= b && y < b + 5, f = [[0, 0], [10, 0], [0, 10]].find(p => c(p[0], p[1])); let on = hash3(x, y, 21) < 0.5; if (f) { const i = x - f[0], j = y - f[1]; on = i === 0 || j === 0 || i === 4 || j === 4 || (i === 2 && j === 2); } if (on) g.fillRect(q + x * 4 + 0.5, r + y * 4 + 0.5, 4, 4); }
        /* 同じWi-Fiのスマホ */
        [[268, 60, 'A', 0], [322, 100, 'B', 1], [262, 134, '観', 3]].forEach(([x, y, n, s], i) => { plate(g, x, y, 34, 56, '#0b1230', '#c3cdea'); g.fillStyle = SIDE[s].dark; g.fillRect(x + 3, y + 5, 28, 40); g.fillStyle = SIDE[s].col; g.fillRect(x + 3, y + 5, 28, 14); tx(g, n === '観' ? '弾幕' : i + 1 + 'P', x + 17, y + 32, 13, '#ffffff', { edge: 3 }); g.fillStyle = '#5872bd'; g.fillRect(x + 13, y + 49, 8, 2); });
        for (let i = 0; i < 3; i++) { const a = 12 + i * 11; g.globalAlpha = i <= wave ? 1 : 0.2; pxArc(g, 214, 92, a, -0.75, 0.75, 3, '#4fd06a'); g.globalAlpha = 1; } pxDisc(g, 215, 92, 4, '#4fd06a');
        say(g, 'QRを、スマホのカメラで読むだけ！\n友だちはアプリもいらない', t);
      } }
  ];

  function help(box) {
    const S = StSave.d, cv = el('canvas.hp-cv'), fig = el('div.hp-f', null, cv), tt = el('h2'), tb = el('div.hp-x'), n = PAGES.length, X = { me: null, foe: null, meCost: 40, foeCost: 52, big: '大技', bigCat: 'ranged', dear: 99 };
    let i = 0, t = 0, x0 = null;
    S.seenHelp = true; StSave.save();
    const mine = StDex.teamDefs(StDex.ensureTeam(), 1)[0], other = StDex.random(1, 3, { avoid: [mine.uid], src: ['rental'] })[0];
    X.meCost = mine.cost; X.foeCost = other.cost; StDex.images(mine).then(m => { X.me = m; }); StDex.images(other).then(m => { X.foe = m; });
    /* いちばん長く休む技を、実物の中から見本に使う */
    const big = StDex.list.filter(e => e.src === 'rental').map(e => StDex.build({ key: e.key, moves: [] })).filter(Boolean).flatMap(d => d.moves).filter(m => m.kind === 'attack' && StKit.waitOf(m) === LONG && Array.from(m.name).length < 7).sort((a, b) => b.power - a.power)[0]; if (big) { X.big = big.name; X.bigCat = StKit.catOf(big); }
    /* コストの高い子ばかり並べたら、何体たおれた所で体力が尽きるか。実物のコストから数える */
    let left = RULE.ownPerMon * FORMATS.single.mons; X.dear = StDex.list.map(e => StDex.build({ key: e.key, moves: [] })).filter(Boolean).map(d => d.cost).sort((a, b) => b - a).findIndex(c => (left -= c) <= 0) + 1 || 99;
    const dots = PAGES.map((p, k) => el('button.hp-d', { type: 'button', 'aria-label': k + 1 + 'ページめ ' + p.title, on: { click: () => { ui('ui_tab'); turn(k); } } }));
    const prev = btn('まえ', () => turn(i - 1), { cls: 'hp-n' }), next = btn('つぎ', () => (i < n - 1 ? turn(i + 1) : play({ fmt: 'single', level: 0, scn: '', cost: true, quick: true })), { cls: 'main hp-n' });
    function turn(k, quiet) {
      k = clamp(k, 0, n - 1); const d = Math.sign(k - i), p = PAGES[k]; i = k; t = 0; if (d && k === n - 1) brace();
      tt.textContent = p.title; fill(tb, p.cmd ? el('p', null, '1人のPCで ', el('code', null, p.cmd), ' を実行。出てきたQRを、同じWi-Fiのスマホで読みます。') : null, p.lines.filter(Boolean).map(l => el('p', null, typeof l === 'function' ? l(X) : l)));
      dots.forEach((b, j) => { b.classList.toggle('on', j === k); if (j === k) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
      prev.disabled = !k; const s = next.querySelector('span'); s.textContent = k === n - 1 ? 'よわいCPUと戦ってみる' : 'つぎ';
      if (d && !quiet && !calm() && body.animate) body.animate([{ transform: 'translateX(' + d * 40 + 'px)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 170, easing: 'cubic-bezier(.2,.9,.3,1)' });
      cnt.textContent = k + 1 + '/' + n;
    }
    const cnt = el('span.num.dim'), body = el('div.hp-p', null, fig, el('div.hp-t', null, tt, tb));
    body.addEventListener('pointerdown', e => { x0 = [e.clientX, e.clientY]; });
    body.addEventListener('pointerup', e => { if (!x0) return; const dx = e.clientX - x0[0], dy = e.clientY - x0[1]; x0 = null; if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.5) { const k = i - Math.sign(dx); if (k >= 0 && k < n) { ui('ui_tab'); turn(k); } } });
    body.addEventListener('pointercancel', () => { x0 = null; });
    put(box, head('あそびかた', cnt), el('div.hp-s', null, body), el('div.hp-b', null, prev, el('div.hp-ds', null, dots), next));
    turn(0, true); song('lobby');
    return {
      tick(dt) {
        t += dt; const w = cv.clientWidth; if (!w) return;
        const R = clamp(Math.ceil(w * DPR() / 384 - 0.15), 1, 4); if (cv.width !== 384 * R) { cv.width = 384 * R; cv.height = 288 * R; }
        const g = cv.getContext('2d'); g.setTransform(R, 0, 0, R, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, 384, 288); PAGES[i].draw(g, t, X);
      },
      onKey(e) { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const k = i + (e.key === 'ArrowRight' ? 1 : -1); if (k >= 0 && k < n) { ui('ui_tab'); turn(k); } } }
    };
  }

  /* ============================================================
     12. 見た目。スマホの縦持ちが基準で、横長と低い画面（横持ち）だけ組み替える。
     どの画面のCSSも同じ1枚に載る。.hp や .ch のような短い名前は対戦画面と取り合いになって
     両方が化けたけん、よその部品が使っとる名前には必ず前後を付ける
     ============================================================ */
  StKit.css('menu', `
    .scr[data-screen=solo],.scr[data-screen=challenge],.scr[data-screen=opt],.scr[data-screen=help]{background:#080c1c linear-gradient(#101a3c,#080c1c 460px) no-repeat;}
    .btn.mn-back{min-width:46px;min-height:44px;font-size:19px;}
    .mn-brace{position:fixed;inset:0;z-index:9000;touch-action:none;}
    .mn-bgs{position:absolute;inset:0;overflow:hidden;} .mn-bg{position:absolute;left:0;top:0;}
    .mn-par,.mn-dm{position:absolute;left:0;top:0;width:100%;height:100%;}
    .mn-dm{pointer-events:none;}
    .mn-par,.mn-ring,.po-cv,.ch-cv,.hp-cv{image-rendering:auto;}
    .mn-logo{max-width:none;}
    .mn-ring{width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;object-position:50% 78%;}
    .mn-bust{flex:none;}
    .mn-cr{flex:none;position:relative;display:inline-grid;place-items:center;width:24px;height:24px;background:var(--c);box-shadow:0 0 0 2px #02040c,inset 0 2px 0 rgba(255,255,255,.42),inset 0 -2px 0 rgba(0,0,0,.28);font-size:15px;line-height:1;color:#0b1024;text-shadow:none;}
    .mn-cr i{font-style:normal;}
    .mn-cr.yet{background:#1c284f;color:#8090c4;}
    .mn-cr.now{animation:mnnow 1s steps(2) infinite;box-shadow:0 0 0 2px #02040c,0 0 0 4px var(--gold),inset 0 2px 0 rgba(255,255,255,.42);}
    @keyframes mnnow{50%{filter:brightness(1.35);}}
    .mn-cr.done::after{content:"";position:absolute;right:-5px;bottom:-4px;width:10px;height:10px;background:linear-gradient(#ffc83a,#ffc83a) 1px 4px/2px 3px,linear-gradient(#ffc83a,#ffc83a) 3px 6px/2px 3px,linear-gradient(#ffc83a,#ffc83a) 5px 4px/2px 3px,linear-gradient(#ffc83a,#ffc83a) 7px 1px/2px 4px,#02040c;background-repeat:no-repeat;}

    /* --- タイトル --- */
    .tt{background:#0a1130;}
    .tt-head{position:absolute;left:4%;right:4%;top:calc(var(--top,40px) + var(--safe-t));display:flex;justify-content:center;pointer-events:none;animation:ttlogo .5s cubic-bezier(.2,1.4,.4,1);}
    @keyframes ttlogo{from{transform:translateY(-30px) scale(.86);opacity:0;}}
    .tt-shade{position:absolute;inset:0;pointer-events:none;}
    .tt[data-lay=tall] .tt-shade{background:linear-gradient(transparent 58%,rgba(5,9,24,.42) 70%,rgba(5,9,24,.9) 82%,#070b18);}
    .tt[data-lay=wide] .tt-shade{background:linear-gradient(transparent 66%,rgba(5,9,24,.5) 80%,rgba(5,9,24,.86));}
    .tt.low .tt-shade{background:linear-gradient(90deg,transparent 46%,rgba(5,9,24,.66) 66%,rgba(5,9,24,.88));}
    .tt-menu{position:absolute;z-index:2;display:grid;grid-template-columns:repeat(6,1fr);gap:8px;}
    .tt[data-lay=tall] .tt-menu{left:0;right:0;bottom:0;margin:0 auto;max-width:560px;padding:0 12px calc(14px + var(--safe-b));}
    .tt-menu.fresh{row-gap:19px;}
    .tt-menu>*{grid-column:span 3;}
    .tt-menu>.tt-go{grid-column:1/-1;min-height:72px;font-size:25px;letter-spacing:2px;}
    .tt-menu>.cool,.tt-menu>.hot{min-height:62px;font-size:20px;}
    .tt-menu>.tt-s{grid-column:span 2;}
    .tt-s{padding-left:4px;padding-right:4px;}
    .tt-menu .btn .sub{margin-top:1px;letter-spacing:0;}
    .tt-help{position:relative;padding:0;display:flex;}
    .tt-help .btn{flex:1;padding-left:4px;padding-right:4px;}
    .tt-tip{position:absolute;left:50%;bottom:calc(100% - 3px);transform:translateX(-50%);padding:2px 9px 3px;background:var(--gold);color:#2c1a00;font-size:12px;line-height:1.3;white-space:nowrap;pointer-events:none;box-shadow:0 0 0 2px #02040c;animation:tttip 1.4s steps(2) infinite;}
    .tt-tip::after{content:"";position:absolute;left:50%;top:100%;margin-left:-5px;border:5px solid transparent;border-top-color:var(--gold);}
    @keyframes tttip{50%{transform:translate(-50%,-3px);}}
    .tt-tag{position:absolute;z-index:3;left:4px;top:var(--safe-t);display:flex;gap:8px;align-items:center;max-width:calc(100% - 8px);min-height:44px;padding:0 10px;border:0;background:transparent;color:var(--text);font-size:15px;cursor:pointer;text-shadow:0 2px 0 #02040c,2px 0 0 #02040c,-2px 0 0 #02040c,0 -2px 0 #02040c;}
    .tt-tag>i{flex:none;font-style:normal;padding:1px 7px 2px;background:var(--gold);color:#2c1a00;font-size:12px;text-shadow:none;}
    .tt-tag>span:not(.tt-rec){text-decoration:underline dotted var(--dim) 2px;text-underline-offset:4px;}
    .tt-rec{flex:none;color:var(--dim);font-size:13px;}
    .tt-tag:focus-visible{outline:3px solid var(--gold);outline-offset:-3px;}
    .tt[data-lay=wide]:not(.low) .tt-menu{left:0;right:0;bottom:0;margin:0 auto;width:min(1000px,94vw);grid-template-columns:1fr 1.3fr 1fr;gap:12px 16px;padding-bottom:18px;}
    .tt[data-lay=wide]:not(.low) .tt-menu>*{grid-column:auto;grid-row:1;}
    .tt[data-lay=wide]:not(.low) .tt-menu>.tt-go{grid-column:2;min-height:88px;font-size:30px;}
    .tt[data-lay=wide]:not(.low) .tt-menu>.cool{grid-column:1;font-size:24px;}
    .tt[data-lay=wide]:not(.low) .tt-menu>.hot{grid-column:3;font-size:24px;}
    .tt[data-lay=wide]:not(.low) .tt-menu>.tt-s{grid-row:2;}
    /* 横長では、名札の後ろに投光器の白が来ることがある。下地を敷かんと名前が読めん */
    .tt[data-lay=wide]:not(.low) .tt-tag{left:10px;top:calc(var(--safe-t) + 8px);background:rgba(5,9,24,.8);}
    @media (min-width:1600px) and (min-height:900px){
      .tt[data-lay=wide] .tt-menu{width:1320px!important;gap:16px 20px!important;}
      .tt[data-lay=wide] .tt-menu>.tt-go{min-height:112px!important;font-size:40px!important;}
      .tt[data-lay=wide] .tt-menu>.cool,.tt[data-lay=wide] .tt-menu>.hot{font-size:32px!important;}
      .tt[data-lay=wide] .tt-menu .tt-s,.tt[data-lay=wide] .tt-help .btn{font-size:22px;min-height:58px;}
      .tt[data-lay=wide] .tt-menu .sub{font-size:17px;}
      .tt[data-lay=wide] .tt-tip{font-size:16px;}
      .tt[data-lay=wide] .tt-tag{font-size:26px;min-height:56px;gap:12px;padding:0 16px;}
      .tt[data-lay=wide] .tt-tag>i{font-size:20px;}
      .tt[data-lay=wide] .tt-rec{font-size:21px;}
    }
    .tt.low .tt-head{left:0;right:46%;}
    .tt.low .tt-menu{right:0;top:0;bottom:0;width:46%;gap:8px 7px;margin-right:12px;align-content:center;}
    .tt.low .tt-menu.fresh{row-gap:20px;}
    .tt.low .tt-menu>*{min-height:52px;}
    .tt.low .tt-menu>.tt-go{min-height:64px;font-size:23px;}
    .tt.low .tt-menu>.cool,.tt.low .tt-menu>.hot{min-height:56px;font-size:18px;}
    .tt.low .tt-menu .tt-s,.tt.low .tt-menu .tt-help .btn{font-size:15px;}
    .tt.low .tt-tag{top:auto;bottom:var(--safe-b);}

    /* --- ひとりで --- */
    .so{flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;padding:12px 11px calc(8px + var(--safe-b));}
    .so-g{flex:1 1 auto;display:grid;grid-template-rows:1.55fr 1fr 1fr 1fr;gap:12px;min-height:430px;max-height:900px;width:100%;max-width:1140px;margin:0 auto;}
    .so-r{padding:10px 0 2px;}
    .so-r b,button.po b{font-weight:400;}
    button.po{position:relative;display:block;margin:3px;padding:0;border:0;background:var(--f);color:var(--text);text-align:left;cursor:pointer;box-shadow:0 -3px 0 0 #02040c,0 3px 0 0 #02040c,-3px 0 0 0 #02040c,3px 0 0 0 #02040c;transition:filter .12s;}
    button.po::after{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 3px 0 rgba(255,255,255,.24),inset 0 -4px 0 rgba(0,0,0,.36);}
    button.po:hover{filter:brightness(1.12);}
    button.po:active{transform:translateY(2px);}
    button.po:focus-visible,.ch-c:focus-visible,.su-k:focus-visible,.hs-t:focus-visible,.hp-d:focus-visible{outline:3px solid var(--gold);outline-offset:3px;}
    button.po.hero{box-shadow:0 -3px 0 0 var(--gold),0 3px 0 0 var(--gold),-3px 0 0 0 var(--gold),3px 0 0 0 var(--gold);}
    .po-cv{position:absolute;inset:0;width:100%;height:100%;}
    .po-t{position:absolute;left:0;top:0;bottom:0;width:70%;display:flex;flex-direction:column;justify-content:center;gap:2px;padding:8px 0 11px 15px;background:linear-gradient(90deg,var(--f) 30%,transparent);text-shadow:0 2px 0 rgba(2,4,12,.75);}
    .po-t>b{font-size:21px;line-height:1.3;letter-spacing:1px;}
    .po-n{font-size:13px;line-height:1.45;color:#dfe6ff;}
    button.po.hero .po-t>b{font-size:27px;color:#ffe08a;}
    button.po.hero .po-t{width:74%;}
    .po-pips{display:flex;gap:6px;margin:9px 0 8px 2px;text-shadow:none;}
    .po-pips .mn-cr{width:22px;height:22px;font-size:14px;}
    .po-s{align-self:flex-start;padding:2px 9px 3px;background:rgba(2,4,12,.62);color:var(--gold);font-size:14px;}
    @media (max-width:379px){ .po-pips{gap:4px;} .po-pips .mn-cr{width:20px;height:20px;font-size:13px;} .po-n{font-size:12px;} button.po.hero .po-t>b{font-size:25px;} }
    @media (min-width:680px) and (orientation:landscape){
      .so{padding:14px 18px calc(8px + var(--safe-b));}
      .so-g{grid-template-columns:1.25fr 1fr;grid-template-rows:repeat(3,1fr);min-height:264px;max-height:640px;margin:auto;}
      .so-g>.hero{grid-row:1/-1;}
      button.po.hero .po-t{justify-content:flex-end;width:100%;padding:0 16px 20px 20px;background:linear-gradient(transparent 56%,rgba(40,20,2,.78) 78%,rgba(40,20,2,.94));}
      button.po.hero .po-t>b{font-size:34px;}
      .po-pips{gap:9px;}
      .po-pips .mn-cr{width:26px;height:26px;font-size:16px;}
    }
    @media (min-width:680px) and (orientation:landscape) and (max-height:480px){
      .so{padding:8px 12px calc(4px + var(--safe-b));}
      .so-g{gap:9px;}
      .so-r{padding:5px 0 0;}
      button.po.hero .po-t{padding-bottom:12px;background:linear-gradient(90deg,rgba(40,20,2,.9) 34%,transparent 74%);}
      button.po.hero .po-t>b{font-size:27px;}
      .po-t>b{font-size:19px;}
      .po-pips{margin:5px 0 6px 2px;}
    }

    /* --- 支度の窓 --- */
    /* 縦持ちは1列。見本 → チーム → えらぶ所の順（late は、チームをいちばん下へ） */
    .su-g{display:flex;flex-direction:column;gap:14px;}
    .su-l{display:contents;}
    .su-f{order:1;display:flex;flex-direction:column;gap:14px;}
    .su-t.late{order:2;}
    .rg{position:sticky;top:-12px;z-index:3;margin:-12px -14px 0;box-shadow:0 3px 0 #02040c;background:#0a1130;overflow:hidden;}
    .rg .mn-ring{aspect-ratio:auto;height:min(56vw,27vh);}
    .rg-b{position:absolute;left:8px;top:8px;padding:2px 10px 3px;background:rgba(4,7,20,.82);color:var(--text);font-size:13px;line-height:1.4;}
    .fm-l{color:var(--gold);font-size:15px;margin-bottom:2px;}
    .fm>.small{margin:3px 4px 0;}
    .su-ks{display:flex;flex-wrap:wrap;gap:9px;padding:3px;}
    .su-k{min-height:44px;padding:5px 13px 7px;border:0;background:#0a1024;color:var(--dim);cursor:pointer;font-size:15px;line-height:1.2;box-shadow:0 -3px 0 0 var(--line),0 3px 0 0 var(--line),-3px 0 0 0 var(--line),3px 0 0 0 var(--line);}
    .su-k.on{background:var(--gold);color:#2c1a00;box-shadow:0 -3px 0 0 #4a2c02,0 3px 0 0 #4a2c02,-3px 0 0 0 #4a2c02,3px 0 0 0 #4a2c02,inset 0 3px 0 rgba(255,255,255,.5),inset 0 -3px 0 rgba(140,80,0,.4);}
    .tl{margin:3px;padding:6px 6px 8px 12px;background:#0f1733;box-shadow:0 -3px 0 0 var(--line),0 3px 0 0 var(--line),-3px 0 0 0 var(--line),3px 0 0 0 var(--line);}
    .tl-t{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:3px;font-size:17px;}
    .tl-t .btn{flex:none;min-height:44px;padding-left:16px;padding-right:16px;}
    .hs{display:flex;flex-direction:column;gap:12px;}
    .hs-r{display:flex;margin:3px;background:#0f1733;box-shadow:0 -3px 0 0 var(--c),0 3px 0 0 var(--c),-3px 0 0 0 var(--c),3px 0 0 0 var(--c);}
    .hs-k{flex:none;width:42px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--c);color:#0b1024;font-size:14px;line-height:1.3;}
    .hs-k b{font-weight:400;font-size:20px;}
    .hs-m{flex:1 1 0;min-width:0;padding:7px 9px 8px;display:flex;flex-direction:column;gap:7px;}
    .hs-a{display:flex;gap:8px;align-items:center;}
    .hs-a input{flex:1 1 0;min-width:0;}
    .hs-a .seg{flex:none;width:118px;}
    .hs-t{display:flex;align-items:center;gap:8px;width:calc(100% - 6px);min-height:48px;margin:3px;padding:4px 9px;border:0;background:#0a1024;color:var(--text);text-align:left;cursor:pointer;font-size:14px;line-height:1.35;box-shadow:0 0 0 2px #26346a;}
    .hs-n{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:3px;}
    .hs-t>.gold{flex:none;font-size:13px;}
    .hs-o{display:block;color:var(--dim);font-size:12px;}
    .sheet.su>header .btn{min-height:44px;}
    .sheet.su>header{padding-top:7px;padding-bottom:5px;}
    .hs-t.hs-p{min-height:58px;font-size:16px;}
    .hs-t.hs-p.on{box-shadow:0 0 0 3px var(--gold);background:#2a2208;}
    .hs-e{color:#ffb0a4;}
    @media (min-width:760px) and (min-height:560px){
      .sheet.su{max-width:1000px;}
      .su-g{display:grid;grid-template-columns:47% 1fr;gap:18px;}
      .su-l{display:flex;flex-direction:column;gap:14px;position:sticky;top:0;align-self:start;}
      .rg{position:relative;top:0;margin:3px;box-shadow:0 -3px 0 0 #02040c,0 3px 0 0 #02040c,-3px 0 0 0 #02040c,3px 0 0 0 #02040c;}
      .rg .mn-ring{height:auto;aspect-ratio:16/10;}
      .sheet.su>footer{justify-content:flex-end;}
      .sheet.su>footer>*{flex:0 1 380px;}
      .sheet.su>footer>.btn.ghost{flex:0 0 150px;}
    }
    @media (orientation:landscape) and (max-height:559px){
      .sheet.su{max-width:none;height:100%;max-height:100%;box-shadow:none;}
      .sheet.su>header{padding:3px 8px 3px 14px;}
      .sheet.su>.body{padding:8px 12px;}
      .sheet.su>footer{padding:4px 10px calc(5px + var(--safe-b));}
      .sheet.su>footer .btn{min-height:50px;}
      .su-g{display:grid;grid-template-columns:42% 1fr;gap:14px;}
      .su-l{display:flex;flex-direction:column;gap:12px;position:sticky;top:0;align-self:start;}
      .rg{position:relative;top:0;margin:3px;}
      .rg .mn-ring{height:32vh;aspect-ratio:auto;}
    }

    /* --- 四皇チャレンジ --- */
    .ch-w{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;}
    .ch-p{flex:none;font-size:15px;color:var(--dim);padding-right:6px;}
    .ch-p b{font-weight:400;font-size:20px;}
    .ch-g{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:100%;max-width:1000px;margin:0 auto;padding:10px 10px 12px;}
    .ch-tier{display:grid;gap:12px;width:100%;}
    .ch-tier.t1{grid-template-columns:minmax(0,330px);justify-content:center;}
    .ch-tier.t4{grid-template-columns:repeat(2,minmax(0,1fr));}
    .ch-tier.t3{grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;}
    .ch-up{display:flex;flex-direction:column;align-items:center;gap:2px;padding:3px 0;}
    .ch-up i{width:0;height:0;border:9px solid transparent;border-top:0;border-bottom:6px solid #2a3868;}
    .ch-up.lit i{border-bottom-color:var(--gold);}
    .ch-c{position:relative;display:flex;flex-direction:column;justify-content:flex-end;min-width:0;height:136px;margin:3px;padding:0;border:0;overflow:hidden;clip-path:inset(-4px);color:var(--text);text-align:left;cursor:pointer;background:#0f1733 linear-gradient(color-mix(in srgb,var(--c) 46%,#0b1230),#0b1230 88%);--b:#02040c;box-shadow:0 -3px 0 0 var(--b),0 3px 0 0 var(--b),-3px 0 0 0 var(--b),3px 0 0 0 var(--b);transition:filter .12s;}
    .ch-tier.t3 .ch-c{height:140px;}
    .ch-c.boss{height:154px;}
    .ch-c:hover{filter:brightness(1.12);}
    .ch-c:active{transform:translateY(2px);}
    .ch-c[data-st=won]{--b:var(--gold);}
    .ch-c[data-st=next]{--b:#fff;animation:chnext 1.1s steps(2) infinite;}
    @keyframes chnext{50%{--b:var(--gold);filter:brightness(1.12);}}
    .ch-c[data-st=lock]{background:#0c1228;}
    .ch-c.fresh{animation:chfresh .45s cubic-bezier(.2,1.6,.4,1);}
    @keyframes chfresh{from{transform:scale(.8);filter:brightness(2.4);}}
    .ch-cv{position:absolute;left:0;top:0;width:100%;height:calc(100% - 38px);}
    .ch-h{position:absolute;left:7px;top:7px;right:7px;display:flex;align-items:center;gap:7px;font-size:15px;line-height:1.3;text-shadow:0 2px 0 #02040c,2px 0 0 #02040c,-2px 0 0 #02040c;}
    .ch-n{position:relative;padding:4px 8px 0;background:rgba(5,8,22,.88);font-size:14px;line-height:1.3;}
    .ch-f{position:relative;padding:0 8px 6px;background:rgba(5,8,22,.88);color:var(--dim);font-size:12px;line-height:1.35;}
    .ch-tier.t3 .ch-n{font-size:12px;}
    .ch-tier.t3 .ch-h{left:5px;right:2px;font-size:12px;gap:5px;}
    .ch-tier.t3 .mn-cr{width:20px;height:20px;font-size:13px;}
    .ch-tier.t3 .ch-n{padding:4px 6px 0;}
    .ch-tier.t3 .ch-f{padding:0 6px 6px;font-size:11px;}
    .ch-c.boss .ch-h{font-size:19px;}
    .ch-c.boss .ch-n{font-size:17px;}
    .ch-s{position:absolute;right:0;top:0;padding:2px 8px 3px;background:var(--gold);color:#2c1a00;font-size:12px;line-height:1.3;}
    .ch-s.now{background:#fff;}
    canvas.ch-s.off{right:9px;top:9px;width:18px;height:22px;padding:0;background:none;}
    .ch-tier.t3 .ch-s:not(.off){top:auto;bottom:100%;right:0;}
    .ch-b{flex:none;display:flex;gap:10px;justify-content:center;padding:8px 10px calc(10px + var(--safe-b));background:#0e1630;border-top:3px solid #02040c;}
    .ch-b .btn{flex:1 1 0;max-width:460px;}
    @media (max-width:679px){ .ch-tier.t3 canvas.ch-s.off{top:32px;right:7px;} }
    @media (max-width:379px){ .ch-s:not(.off){padding:2px 6px 3px;font-size:11px;} .ch-tier.t4 .ch-n{padding:4px 6px 0;font-size:13px;} .ch-tier.t4 .ch-f{padding:0 6px 6px;} }
    @media (min-width:680px){
      .ch-tier.t4{grid-template-columns:repeat(4,minmax(0,1fr));}
      .ch-tier.t3{gap:12px;max-width:760px;}
      .ch-tier.t3 .ch-n{font-size:14px;}
      .ch-tier.t3 .ch-h{left:7px;right:7px;font-size:15px;gap:7px;}
      .ch-tier.t3 .mn-cr{width:24px;height:24px;font-size:15px;}
      .ch-tier.t3 .ch-n{padding:4px 8px 0;}
      .ch-tier.t3 .ch-f{padding:0 8px 6px;font-size:12px;}
      .ch-c,.ch-tier.t3 .ch-c{height:clamp(104px,19vh,190px);}
      .ch-c.boss{height:clamp(112px,22vh,220px);}
      .ch-tier.t1{grid-template-columns:minmax(0,430px);}
    }
    /* 縦持ちのタブレット。4つ横に並べると1枚が小さすぎるけん、スマホと同じ2列のまま大きくする */
    @media (min-width:680px) and (orientation:portrait){
      .ch-g{max-width:760px;gap:8px;}
      .ch-tier{gap:16px;}
      .ch-tier.t4{grid-template-columns:repeat(2,minmax(0,1fr));}
      .ch-tier.t1{grid-template-columns:minmax(0,560px);}
      .ch-c,.ch-tier.t3 .ch-c{height:clamp(136px,17vh,230px);}
      .ch-c.boss{height:clamp(160px,21vh,270px);}
      .ch-h{font-size:19px;} .ch-n{font-size:17px;} .ch-f{font-size:14px;} .ch-cv{height:calc(100% - 48px);} .ch-c.boss .ch-h{font-size:23px;} .ch-c.boss .ch-n{font-size:20px;}
    }
    @media (orientation:landscape) and (max-height:480px){
      .scr[data-screen=challenge] .bar{min-height:48px;padding-top:var(--safe-t);padding-bottom:0;}
      .ch-b{padding:3px 10px calc(4px + var(--safe-b));}
      .ch-b .btn{min-height:48px;padding-top:3px;padding-bottom:5px;font-size:18px;}
      .ch-b .btn .sub{display:inline;margin-left:10px;}
      .ch-g{padding:6px 10px;}
    }

    /* --- 対戦カード --- */
    .vs-h{display:flex;align-items:center;gap:12px;padding:6px 10px 0 4px;background:linear-gradient(90deg,color-mix(in srgb,var(--c) 52%,#0b1230),transparent 92%);}
    .vs-h b{font-weight:400;}
    .vs-h .mn-bust{align-self:flex-end;}
    .vs-n{font-size:16px;line-height:1.35;color:#fff;}
    .vs-w{margin-top:-11px;padding:10px 14px 11px;font-size:17px;line-height:1.5;}
    .vs-f{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:8px;}
    .vs-m{display:flex;flex-direction:column;align-items:center;gap:3px;min-width:0;padding:8px 2px 7px;background:#0f1733;font-size:14px;line-height:1.35;}
    .vs-m>.cut{max-width:100%;}
    .vs-ty{display:flex;flex-wrap:wrap;justify-content:center;gap:3px;}
    .vs-ty .chip{min-height:19px;padding:0 5px 1px;font-size:11px;}
    .vs-r{display:flex;flex-direction:column;gap:7px;padding:10px 12px;}
    .vs-r h3{margin:0;font-size:15px;}
    .vs-tr{padding:8px 10px;background:#0c1330;}
    .vs-tr.many{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px;}
    .vs-tk{display:flex;align-items:center;gap:7px;min-width:0;font-size:15px;}
    .vs-an{display:flex;align-items:center;gap:7px;margin-top:6px;color:var(--gold);}
    @media (orientation:landscape) and (max-height:559px){ .vs-w{font-size:16px;} }

    /* --- 殿堂の間 --- */
    .hl{background:#0a1130;}
    .hl-s{position:absolute;inset:0;pointer-events:none;background:linear-gradient(transparent 60%,rgba(5,9,24,.5) 76%,rgba(5,9,24,.92));}
    .hl[data-lay=wide] .hl-s{background:linear-gradient(90deg,transparent 58%,rgba(5,9,24,.72) 78%,rgba(5,9,24,.9));}
    .hl-x{position:absolute;left:4px;top:calc(4px + var(--safe-t));z-index:4;background:rgba(5,9,24,.6);}
    .hl-t{position:absolute;left:0;right:0;top:calc(16px + var(--safe-t));display:flex;flex-direction:column;align-items:center;gap:2px;padding:0 16px;text-align:center;pointer-events:none;text-shadow:0 3px 0 #02040c,3px 0 0 #02040c,-3px 0 0 #02040c,0 -3px 0 #02040c;}
    .hl-t b{font-weight:400;font-size:42px;line-height:1.2;letter-spacing:6px;color:var(--gold);animation:hlpop .5s cubic-bezier(.2,1.6,.4,1);}
    .hl-t span{font-size:16px;}
    .hl-cr{width:164px;height:76px;animation:hlcr .6s cubic-bezier(.2,1.6,.4,1);}
    @keyframes hlcr{from{transform:translateY(-60px) rotate(-12deg);opacity:0;}}
    @keyframes hlpop{from{transform:scale(1.7);opacity:0;}}
    .hl-b{position:absolute;left:0;right:0;bottom:0;z-index:2;max-width:560px;margin:0 auto;padding:0 10px calc(12px + var(--safe-b));}
    .hl-c{padding:9px 12px 8px;margin-bottom:9px;}
    .hl-w{display:flex;align-items:center;gap:10px;}
    .hl-m{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px 8px;margin:6px 0 4px;text-align:center;font-size:15px;color:var(--gold);}
    .hl-b .btn{padding-left:6px;padding-right:6px;}
    .hl.low .hl-t{right:36%;top:3%;}
    .hl.low .hl-b .btn,.hl[data-lay=tall] .hl-b .btn{font-size:16px;}
    .hl[data-lay=wide] .hl-b{left:auto;right:max(16px,2.5vw);top:0;bottom:0;width:34%;max-width:440px;display:flex;flex-direction:column;justify-content:center;}
    @media (min-width:1100px) and (min-height:640px){ .hl-c{padding:14px 18px 12px;} .hl-c .small{font-size:16px;} .hl-m{font-size:18px;gap:6px 8px;margin:10px 0 8px;} .hl .hl-b .btn{min-height:56px;font-size:19px;} }
    @media (min-width:1600px) and (min-height:900px){ .hl-t{top:26px;} .hl-t b{font-size:68px;} .hl-t span{font-size:26px;} .hl-cr{width:250px;height:116px;} .hl .hl-b{width:30%;} .hl-c .small{font-size:21px;} .hl-m{font-size:24px;} .hl .hl-b .btn{min-height:74px;font-size:26px;} }
    .hl.low .hl-b{width:41%;}
    .hl.low .hl-cr{width:82px;height:38px;}
    .hl.low .hl-t b{font-size:30px;}

    /* --- せってい --- */
    .op{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;}
    .op-v{flex:none;position:relative;overflow:hidden;height:min(50vw,25vh);background:#0a1130;border-bottom:3px solid #02040c;}
    .op-v .mn-ring{height:100%;aspect-ratio:auto;}
    .op-r{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:12px;padding:12px 11px calc(24px + var(--safe-b));}
    .op-c{display:flex;flex-direction:column;gap:9px;flex:none;}
    .op-c h3{margin:0;}
    .op-l{color:var(--dim);font-size:15px;}
    .op-f{gap:8px;margin-top:4px;padding:10px 2px 0;border-top:2px dashed var(--line);}
    .op-f .btn.small{min-height:44px;}
    .op-f.over{background:#2a2208;outline:3px dashed var(--gold);}
    .op-ng{color:#ffb0a4;}
    @media (min-width:680px) and (orientation:landscape){
      .op{flex-direction:row;max-width:1240px;width:100%;margin:0 auto;}
      .op-v{width:46%;height:auto;aspect-ratio:16/10;align-self:flex-start;margin:15px 0 0 15px;border:0;box-shadow:0 -3px 0 0 #02040c,0 3px 0 0 #02040c,-3px 0 0 0 #02040c,3px 0 0 0 #02040c;}
      .op-r{padding-left:18px;}
    }

    /* --- あそびかた --- */
    .hp-s{flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto;}
    .hp-p{min-height:100%;display:flex;flex-direction:column;align-items:center;gap:14px;padding:max(10px,calc(50vh - 372px)) 10px 8px;touch-action:pan-y;user-select:none;-webkit-user-select:none;}
    .hp-f{flex:none;width:min(100%,560px,calc((100vh - 318px)*1.3334));margin:3px;box-shadow:0 -3px 0 0 var(--line2),0 3px 0 0 var(--line2),-3px 0 0 0 var(--line2),3px 0 0 0 var(--line2);background:#0c1430;}
    .hp-cv{width:100%;height:auto;aspect-ratio:4/3;}
    .hp-t{width:100%;max-width:560px;padding:0 6px;}
    .hp-t h2{font-size:23px;line-height:1.35;color:var(--gold);letter-spacing:1px;margin-bottom:5px;}
    .hp-x{display:flex;flex-direction:column;gap:6px;font-size:15px;line-height:1.6;}
    @media (min-height:740px) and (max-width:679px){ .hp-x{font-size:16px;line-height:1.65;gap:9px;} }
    .hp-x code{padding:1px 8px 2px;background:#02040c;color:var(--gold);font-family:inherit;font-size:16px;white-space:nowrap;user-select:text;-webkit-user-select:text;}
    .hp-b{flex:none;display:grid;grid-template-columns:104px 1fr;gap:0 10px;padding:0 10px calc(10px + var(--safe-b));background:#0e1630;border-top:3px solid #02040c;}
    .hp-ds{grid-column:1/-1;grid-row:1;display:flex;justify-content:center;}
    .hp-d{width:44px;height:44px;padding:0;border:0;background:transparent;cursor:pointer;display:grid;place-items:center;}
    .hp-d::before{content:"";width:12px;height:12px;background:#33457a;box-shadow:0 0 0 2px #02040c;}
    .hp-d.on::before{width:18px;height:18px;background:var(--gold);}
    .hp-n{min-height:54px;}
    @media (min-width:680px){
      .hp-b{grid-template-columns:130px 1fr minmax(130px,260px);align-items:center;max-width:none;padding-top:4px;padding-bottom:calc(6px + var(--safe-b));}
      .hp-ds{grid-column:2;}
      .hp-b .hp-n.main{grid-column:3;grid-row:1;}
    }
    @media (min-width:680px) and (orientation:landscape){
      .hp-p{flex-direction:row;justify-content:center;gap:26px;max-width:1240px;margin:0 auto;padding:14px 24px;}
      .hp-f{width:min(58%,calc((100vh - 172px)*1.3334));}
      .hp-t{flex:1 1 0;max-width:460px;}
      .hp-t h2{font-size:27px;margin-bottom:12px;}
      .hp-x{font-size:17px;line-height:1.75;gap:14px;}
    }
    @media (min-width:1100px) and (min-height:640px){ .hp-t h2{font-size:32px;} .hp-x{font-size:19px;} .hp-x code{font-size:20px;} }
    @media (orientation:landscape) and (max-height:480px){
      .scr[data-screen=help] .bar{min-height:46px;padding-top:var(--safe-t);padding-bottom:0;}
      .hp-p{gap:16px;padding:7px 12px;}
      .hp-f{width:min(54%,calc((100vh - 133px)*1.3334));}
      .hp-t h2{font-size:21px;margin-bottom:6px;}
      .hp-x{font-size:14px;line-height:1.55;gap:6px;min-height:0;}
      .hp-b{padding-top:0;padding-bottom:calc(2px + var(--safe-b));}
      .hp-n{min-height:46px;}
    }
    /* テレビや大きなモニタ。離れて見ても読めるように、中身ごと大きくする（キャンバスの細かさは zoomOf が合わせる） */
    @media (min-width:1600px) and (min-height:900px){ .so,.op,.sheet.su{zoom:1.4;} .ch-w,.ch-b{zoom:1.2;} .sheet.su.vs{zoom:1.08;} .so-g{flex:0 1 620px;margin:auto;} }
    /* 約束の360より狭い端末。並びは変えず、字が半端な所で折れるんだけ止める */
    @media (max-width:340px){
      .tt-menu>.tt-s,.tt-help .btn{font-size:15px;padding-left:0;padding-right:0;}
      .su .seg button,.op .seg button{padding-left:1px;padding-right:1px;font-size:14px;}
      .po-t>b{font-size:19px;letter-spacing:0;}
      .ch-tier.t3 .mn-cr{display:none;}
      .ch-c[data-st=next] .mn-cr{display:none;}
      .ch-tier.t3 .ch-n{font-size:11px;}
      .ch-tier.t3 .ch-f{word-break:keep-all;}
      .hp-f{width:min(100%,calc((100vh - 368px)*1.3334));} .hp-t h2{font-size:20px;margin-bottom:3px;} .hp-x{font-size:14px;line-height:1.5;gap:4px;}
    }
    @media (prefers-reduced-motion:reduce){.tt-head,.tt-tip,.mn-cr.now,.ch-c,.ch-c.fresh,.hl-t b,.hl-cr{animation:none!important;}}
  `);

  const calmly = f => (box, a) => { if (StApp.ready) brace(); return f(box, a); };      // 起動した直後だけは、すぐ押せるほうがよい
  return { screens: { title: calmly(title), solo: calmly(solo), challenge: calmly(challenge), opt: calmly(options), help: calmly(help) }, logo, face: bust };
})();

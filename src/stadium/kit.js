/* ============================================================
   四皇スタジアム：画面の部品（DOM）

   - 人の書いた文字は必ず文字として入れる（el() の子は全部 textContent 扱い。innerHTML は使わん）
   - 消す・降参みたいな戻れん操作は arm()（二度押し）。confirm() はブラウザに黙って false にされる
   - 画面ごとの見た目は css('名前', `…`) で足す。土台の色とボタンは stadium.tpl.html にある
   ============================================================ */
const StKit = (() => {
  const { STAT, STAT_JP, PER, PER_JP, RANGE_JP, RANGE_ICON, RANGE_COL, SIDE, STATUS } = StCfg;

  const styled = {};
  function css(name, text) {
    if (styled[name]) return;
    styled[name] = 1;
    const s = document.createElement('style'); s.dataset.st = name; s.textContent = text; document.head.appendChild(s);
  }

  /* el('div.row.small', {on:{click}, style:{}, title, hidden, …}, 子…)。子は文字・Node・配列・null */
  function el(spec, props, ...kids) {
    const [tag, ...cls] = spec.split('.'), e = document.createElement(tag || 'div');
    if (cls.length) e.className = cls.join(' ');
    if (props && (typeof props !== 'object' || props.nodeType || Array.isArray(props))) { kids.unshift(props); props = null; }
    for (const k in props || {}) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'on') for (const n in v) e.addEventListener(n, v[n]);
      else if (k === 'style') for (const n in v) n.startsWith('--') ? e.style.setProperty(n, v[n]) : (e.style[n] = v[n]);
      else if (k === 'cls') String(v).split(/\s+/).filter(Boolean).forEach(c => e.classList.add(c));
      else if (k === 'data') Object.assign(e.dataset, v);
      else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    put(e, kids);
    return e;
  }
  function put(e, ...kids) { for (const k of kids.flat(5)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k))); return e; }
  function fill(e, ...kids) { e.textContent = ''; return put(e, kids); }

  /* 音はコードにIDを書かん。必ずイベント名で頼む（掟8） */
  function ui(ev) { try { playSys(ev); } catch (e) { /* 音が鳴らんでも遊びは止めん */ } }

  function btn(label, fn, o) {
    o = o || {};
    const b = el('button.btn', { type: 'button', cls: o.cls || '', disabled: !!o.disabled, title: o.title, 'aria-label': o.aria },
      o.icon || null, el('span', null, label, o.sub ? el('span.sub', null, o.sub) : null));
    if (fn) b.addEventListener('click', e => { if (!b.disabled) { ui(o.snd || 'ui_tab'); fn(e, b); } });
    return b;
  }

  /* 二度押し。1回目で文が変わって、2.6秒以内にもう1回押したら本番 */
  function arm(label, ask, fn, o) {
    o = o || {};
    const text = el('span', null, label), b = el('button.btn', { type: 'button', cls: o.cls || '' }, text);
    let t = 0;
    const off = () => { clearTimeout(t); t = 0; b.classList.remove('armed'); text.textContent = label; };
    b.addEventListener('click', e => {
      if (!t) { ui('ui_tab'); b.classList.add('armed'); text.textContent = ask; t = setTimeout(off, 2600); return; }
      off(); ui('ui_order'); fn(e, b);
    });
    return b;
  }

  function seg(items, val, fn) {
    const box = el('div.seg', { role: 'tablist' }), bs = {};
    for (const it of items) {
      const o = typeof it === 'object' ? it : { v: it, label: String(it) };
      const b = el('button', { type: 'button', role: 'tab', disabled: !!o.disabled, title: o.title }, o.label);
      b.addEventListener('click', () => { if (b.disabled || box.val === o.v) return; ui('ui_tab'); box.set(o.v); fn && fn(o.v); });
      bs[o.v] = b; box.append(b);
    }
    box.set = v => { box.val = v; for (const k in bs) { const on = String(k) === String(v); bs[k].classList.toggle('on', on); bs[k].setAttribute('aria-selected', String(on)); } };
    box.btns = bs; box.set(val);
    return box;
  }

  function toggle(label, val, fn, note) {
    const b = el('div.tog.tap', { role: 'switch', tabindex: '0' }, el('i'), el('div.grow', null, label, note ? el('div.small.dim', null, note) : null));
    b.set = v => { b.val = !!v; b.classList.toggle('on', b.val); b.setAttribute('aria-checked', String(b.val)); };
    b.set(val);
    const flip = () => { b.set(!b.val); ui('ui_tab'); fn && fn(b.val); };
    b.addEventListener('click', flip);
    b.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } });
    return b;
  }

  function slider(label, o, fn) {
    const f = o.fmt || (v => String(v)), v = el('span.num.gold', null, f(o.val));
    const r = el('input', { type: 'range', min: String(o.min), max: String(o.max), step: String(o.step || 1), 'aria-label': label });
    r.value = String(o.val);
    r.addEventListener('input', () => { v.textContent = f(+r.value); fn && fn(+r.value); });
    if (o.done) r.addEventListener('change', () => o.done(+r.value));
    const box = el('label.col', { style: { gap: '2px' } }, el('span.row', { style: { justifyContent: 'space-between' } }, el('span', null, label), v), r);
    box.set = x => { r.value = String(x); v.textContent = f(+r.value); };
    return box;
  }

  /* ---------- 下から出るシート ---------- */
  const open = [];
  function sheet(o) {
    const body = el('div.body', null, o.body || null), foot = o.footer ? el('footer', null, o.footer) : null;
    const box = el('section.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title || '', cls: o.cls || '' },
      o.title === null ? null : el('header', null, el('h2.cut', null, o.title || ''), o.head || null, o.stay ? null : btn('とじる', () => close(), { cls: 'small ghost' })), body, foot);
    const veil = el('div.veil', null, box);
    /* シートの中で押し始めて外で離した時に閉じんように、押し始めが外やった時だけ閉じる */
    veil.addEventListener('pointerdown', e => { veil._out = e.target === veil; });
    veil.addEventListener('click', e => { if (e.target === veil && veil._out && !o.stay) close(); });
    const before = document.activeElement;
    let live = true;
    function close(v) {
      if (!live) return;
      live = false; veil.remove(); const i = open.indexOf(h); if (i >= 0) open.splice(i, 1);
      if (before && before.isConnected && before.focus) before.focus({ preventScroll: true });
      if (o.onClose) o.onClose(v);
    }
    const h = { el: box, body, foot, close, stay: !!o.stay, get live() { return live; } };
    open.push(h); document.body.append(veil);
    return h;
  }
  const topSheet = () => open[open.length - 1] || null;
  const closeAll = () => { for (const h of open.slice().reverse()) h.close(); };

  /* ---------- 知らせ ---------- */
  function toast(msg, kind, ms) {
    const box = document.getElementById('toasts');
    if (!box) { console.warn('[知らせ]', msg); return; }
    for (const t of [...box.children]) if (t.textContent === msg) t.remove();
    while (box.children.length > 2) box.firstChild.remove();
    const t = el('div.toast', { cls: kind || '' }, msg);
    box.append(t); setTimeout(() => t.remove(), ms || (kind === 'bad' ? 4200 : 2400));
  }

  /* ---------- 四皇モンの小さい絵 ---------- */
  /* size は CSS の px。写真もドット絵も、足元をそろえて枠いっぱいに入れる */
  function icon(def, size, o) {
    o = o || {};
    const R = Math.min(3, Math.max(1, Math.round(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1))), c = mkCv(size * R, size * R);
    c.style.width = c.style.height = size + 'px'; c.className = 'mon smooth'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', def ? def.name : 'なし');
    if (!def) return c;
    if (def.anon) {                                        // だれか分からん子。見せ合いの時に隠れとる札のつもり
      const g = c.getContext('2d'), s = c.width;
      g.fillStyle = '#0a1024'; g.fillRect(0, 0, s, s); g.strokeStyle = '#33457a'; g.lineWidth = Math.max(1, Math.round(s / 24)); g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, s - g.lineWidth, s - g.lineWidth);
      g.fillStyle = '#9dadd8'; g.font = Math.round(s * 0.62) + 'px "DotGothic16","MS Gothic",monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('？', s / 2, s * 0.53);
      return c;
    }
    c.dataset.wait = '1';                                  // まだ描けとらん印（写しを取る側が、白紙を写さんように見る）
    StDex.images(def).then(im => {
      const p = im[o.pose || 'normal'] || im.normal, w = p.naturalWidth || p.width, h = p.naturalHeight || p.height, g = c.getContext('2d');
      if (!w || !h) return;
      const k = Math.min(c.width / w, c.height / h), W = w * k, H = h * k;
      g.imageSmoothingEnabled = !im.dot || k < 1; g.imageSmoothingQuality = 'high';
      if (o.flip) { g.translate(c.width, 0); g.scale(-1, 1); }
      g.drawImage(p, (c.width - W) / 2, c.height - H, W, H); delete c.dataset.wait;
    });
    return c;
  }

  /* ---------- 札 ---------- */
  const TYPE_COL = t => TYPES[t] || '#667799';
  const typeChip = t => el('span.chip', { style: { '--c': TYPE_COL(t) } }, t);
  const typeChips = ts => ts.filter(Boolean).map(typeChip);
  const rangeChip = (r, o) => el('span.chip.rng', { cls: o && o.off ? 'off' : '', style: { '--c': RANGE_COL[r] }, title: RANGE_JP[r] }, RANGE_ICON[r]);
  const statusChip = k => (STATUS[k] ? el('span.chip', { style: { '--c': STATUS[k].col }, title: STATUS[k].note }, STATUS[k].jp) : null);
  const waitText = w => (w === 0 ? '毎ターン撃てる' : '撃ったら' + w + 'ターン休み');
  const catOf = m => (m.kind === 'support' ? 'support' : m.range);
  /* エンジンの技（pri/wait あり）でも、編成の技（cast/cooldown のまま）でも同じに読む */
  const waitOf = m => (m.wait != null ? m.wait : StParty.waitOf(m.cooldown));
  function priOf(m) {
    if (m.pri != null) return m.pri;
    const ex = StExtra.of(m.name);
    return ex && ex.pri != null ? ex.pri : m.cast <= StCfg.RULE.fastCast ? 1 : m.cast >= StCfg.RULE.slowCast ? -1 : 0;
  }
  function moveNote(m) {
    const e = m.effect, ex = StExtra.lines(m.ex || StExtra.of(m.name) || {});
    const sup = m.kind === 'support' && e && e.stat ? (e.target === 'foe' ? '相手の' : '自分の') + STAT_JP[e.stat] + (e.delta > 0 ? 'を上げる' : 'を下げる') : '';
    return [sup].concat(ex).filter(Boolean).join('／');
  }

  /* 技1つの説明。バトルでも編成でも同じ見せ方 */
  function moveInfo(m, o) {
    o = o || {};
    const pri = priOf(m), note = moveNote(m);
    return el('div.minfo', { cls: o.cls || '' },
      el('div.row', { style: { gap: '6px', flexWrap: 'nowrap' } }, rangeChip(catOf(m)), el('b.grow.cut', null, m.name), o.extra || null, typeChip(m.type)),
      el('div.row.small.dim', { style: { gap: '2px 12px', marginTop: '3px' } },
        m.kind === 'support' ? el('span', null, '補助技') : el('span', null, '威力 ', el('b.num', { style: { color: 'var(--text)', fontSize: 'inherit' } }, String(Math.round(m.power)))),
        el('span', null, waitText(waitOf(m))),
        pri > 0 ? el('span', { style: { color: '#7fe0ff' } }, '先制') : pri < 0 ? el('span', { style: { color: '#ffb27f' } }, '後手') : null),
      note ? el('div.small', { style: { marginTop: '2px' } }, note) : null);
  }

  const STAT_COL = { atk: '#ff6a4a', def: '#4a90ff', hp: '#4fd06a', spd: '#ffd23a', eva: '#7ae0c0', int: '#c08aff' };
  /* o.style を渡すと、育て方で上がった・下がった所に印が付く。o.buffs は試合中の能力変化 */
  function statBars(stats, o) {
    o = o || {};
    const S = StParty.raised(stats, o.style), D = StParty.styleOf(o.style).d, tint = d => ({ style: { color: d > 0 ? '#7fe07f' : '#ff8a7a' } });
    return el('div.stbars', null, STAT.map(k => {
      const v = S[k], b = o.buffs && o.buffs[k] ? o.buffs[k].d : 0, d = D[k] || 0;
      return el('div.stbar', null, el('span.dim', null, STAT_JP[k]), el('div.meter', null, el('i', { style: { width: Math.min(100, v) + '%', '--c': STAT_COL[k] } })),
        el('span.num', null, d ? el('span', tint(d), d > 0 ? '▲' : '▼') : null, String(v), b ? el('span', tint(b), (b > 0 ? '+' : '') + b) : null));
    }));
  }
  const perLine = per => el('div.row.small.dim', { style: { gap: '4px 14px' } }, PER.map(k => el('span', null, PER_JP[k] + ' ', el('b.num', { style: { color: 'var(--text)', fontWeight: 400 } }, String(per[k])))));

  /* 1体ぶんの詳しい中身（編成でも、試合中に相手を叩いた時でも同じ）。def.hid の子（相手）は、分かっとることだけ出す。
     o.move(m,i) を渡すと技の段を差し替えられる / o.extra は名前の下に足す行 / o.buffs は能力変化 */
  function monInfo(def, o) {
    o = o || {};
    /* まだ出てきとらん、選出の子。分かるのは「見せ合いのうちの、残りの誰か」だけ */
    if (def.anon) return el('div.col', null, el('div.row', { style: { flexWrap: 'nowrap', alignItems: 'flex-start' } }, icon(def, 72), el('p.grow', null, 'まだ出てきていません。だれなのかは、場に出るまで分かりません')),
      o.maybe && o.maybe.length ? el('div', null, el('div.small.dim', { style: { marginBottom: '6px' } }, '見せ合いで見た子のうち、このなかのだれかです'), el('div.row', { style: { gap: '6px 12px' } }, o.maybe.map(d => el('span.row', { style: { gap: '6px', flexWrap: 'nowrap' } }, icon(d, 40), el('span.cut', null, d.name))))) : null);
    return el('div.col.moninfo', null,
      el('div.row', { style: { flexWrap: 'nowrap', alignItems: 'flex-start' } }, icon(def, 96),
        el('div.col.grow', { style: { gap: '4px' } }, el('div.big.cut', null, def.name), el('div.row', { style: { gap: '6px' } }, typeChips(def.types)),
          el('div.small', null, 'コスト ', el('b.gold.num', { style: { fontWeight: 400 } }, String(def.cost))), def.say ? el('div.small.dim', null, '「' + def.say + '」') : null, o.extra || null)),
      def.hid ? el('p.small.dim', null, '能力も育て方も、相手には見せない決まりです。先に動いたか、どのくらい痛かったかで見ぬきましょう')
        : [def.style ? el('div.row.small', { style: { gap: '6px' } }, el('span.chip', { style: { '--c': '#c8641a' } }, StParty.styleOf(def.style).label), el('span.dim', null, StParty.styleOf(def.style).note)) : null,
          statBars(def.stats, { ...o, style: def.style }), perLine(def.per)],
      el('div.col', { style: { gap: '8px' } }, def.moves.map((m, i) => (m.hid ? null : o.move ? o.move(m, i) : el('div.box.line', { style: { padding: '8px 10px' } }, moveInfo(m)))),
        def.hid && def.moves.some(m => m.hid) ? el('div.box.line.small.dim', { style: { padding: '8px 10px' } }, 'まだ見ていない技が ' + def.moves.filter(m => m.hid).length + 'つ') : null));
  }

  const hpColor = r => (r > 0.5 ? 'var(--ok)' : r > 0.2 ? 'var(--gold)' : 'var(--hot)');
  const sideCol = i => (SIDE[i] ? SIDE[i].col : '#99aabb');

  css('kit', `
    .mon{flex:none;}
    .minfo b{font-weight:400;font-size:17px;}
    .stbars{display:grid;grid-template-columns:1fr 1fr;gap:5px 18px;}
    .stbar{display:grid;grid-template-columns:52px 1fr 52px;align-items:center;gap:8px;font-size:13px;}
    .stbar .num{text-align:right;}
    @media (max-width:420px){.stbars{gap:5px 12px;}.stbar{grid-template-columns:44px 1fr 40px;gap:6px;font-size:12px;}}
  `);

  return { css, el, put, fill, btn, arm, seg, toggle, slider, sheet, topSheet, closeAll, toast, ui, icon, typeChip, typeChips, rangeChip, statusChip,
    waitText, waitOf, priOf, catOf, moveNote, moveInfo, statBars, perLine, monInfo, hpColor, sideCol, TYPE_COL, STAT_COL };
})();

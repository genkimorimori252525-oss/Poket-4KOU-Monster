/* ============================================================
   四皇スタジアム：見せ合いと選出

   試合の前に、お互いのチームの**顔だけ**を見せ合って、だれを・どの順で出すかを決める。
   見えるのは名前・タイプ・コスト。育て方と技は、ここでも見せん。
   「あの子を出してきそうやけん、先頭はこいつ」——読み合いはここから始まっとる。
   （CPUどうしで測ったら、選び方が上手いだけで勝率が63〜70%まで動いた）

   テンポを殺さんのが約束。迷うのが面倒な人は「いつもの順で行く」のひと押しで始まる。
   ソロ（screens.pick）と、みんなで遊ぶ部屋（board() を部屋の画面が使う）の両方がこれを使う。
   ============================================================ */
const StUIPick = (() => {
  const { el, put, fill, btn, icon, typeChips, rangeChip, catOf, ui, css, toast, sheet, monInfo, sideCol } = StKit;

  /* 1体ぶんの札。o = {tap, info, badge} */
  function card(def, o) {
    const kinds = def.hid ? null : ['melee', 'remote', 'ranged', 'support'].filter(r => def.moves.some(m => catOf(m) === r));
    const b = el(o.tap ? 'button.pk-card.tap' : 'div.pk-card', { type: o.tap ? 'button' : null, cls: o.tap ? 'mine' : '' },
      el('i.pk-no'), icon(def, 96), el('span.pk-name.cut', null, def.name), el('span.pk-types', null, typeChips(def.types)),
      kinds ? el('span.pk-kinds', null, def.style ? el('span.chip', { style: { '--c': '#c8641a' } }, StParty.styleOf(def.style).label) : null, kinds.map(r => rangeChip(r))) : el('span.pk-cost', null, 'コスト ' + def.cost));
    if (o.tap) b.addEventListener('click', () => o.tap(b));
    return b;
  }
  const more = def => sheet({ title: 'くわしく', body: monInfo(def) });

  /* o = { n:出す数, slots:場に並ぶ数, mine:{name, side, mons:[MonDef], note}|null（観客）,
           others:[{name, side, say, mate, mons:[見える分だけの MonDef], state}], ok(order) }
     → { el, order, tick(dt), left(秒, 全部で), state(i, 文字), done(文字), key(e) } */
  function board(o) {
    const M = o.mine, n = M ? Math.min(o.n, M.mons.length) : 0, picks = [], cards = [], states = [];
    let locked = false;
    const foot = el('div.pk-foot'), clock = el('div.pk-clock', { hidden: true }, el('i')), hint = el('div.small.dim.center.pk-hint');

    const group = (g, i) => {
      const st = states[i] = el('span.pk-state.small', null, g.state || '');
      return el('section.pk-side', { cls: g.mate ? 'mate' : '', style: { '--s': sideCol(g.side) } },
        el('div.pk-head', null, el('b.cut', null, g.name), g.mate ? el('span.chip', { style: { '--c': '#2f9a4a' } }, 'みかた') : null, st, el('span.small.dim.nowrap', null, g.mons.length > o.n ? g.mons.length + '体から' + o.n + '体' : '')),
        g.say ? el('p.pk-say.paper.box', null, '「' + g.say + '」') : null,
        el('div.pk-grid', { cls: 'c' + Math.min(6, g.mons.length) }, g.mons.map(d => card(d, {}))));
    };

    const lead = () => (o.slots > 1 ? '1・2番目が最初に出ます' : '1番目が最初に出ます');
    function draw() {
      cards.forEach((c, i) => { const k = picks.indexOf(i); c.classList.toggle('on', k >= 0); c.classList.toggle('lead', k >= 0 && k < o.slots); c.firstChild.textContent = k >= 0 ? k + 1 : ''; c.setAttribute('aria-pressed', String(k >= 0)); c.classList.toggle('off', picks.length >= n && k < 0); });
      const all = picks.length === n;
      hint.textContent = locked ? '' : !picks.length ? 'だれを出すか、出したい順にタップ（' + lead() + '）' : all ? '押し直すと外れます。' + lead() : 'あと' + (n - picks.length) + '体えらんでください';
      if (locked) return;
      fill(foot, picks.length ? btn('えらび直す', () => { picks.length = 0; draw(); }, { cls: 'ghost' }) : null,
        picks.length ? btn(all ? 'これで行く！' : 'あと' + (n - picks.length) + '体', () => send(picks.slice()), { cls: 'main big grow', disabled: !all, snd: 'ui_order' })
          : btn('いつもの順で行く', () => send(M.mons.map((_, i) => i).slice(0, n)), { cls: 'main big grow', sub: 'チームの先頭から' + n + '体', snd: 'ui_order' }));
    }
    function tap(i) {
      if (locked) return;
      const k = picks.indexOf(i);
      ui('ui_tab');
      if (k >= 0) picks.splice(k, 1);
      else if (picks.length < n) picks.push(i);
      else { toast('出せるのは' + n + '体までです。外したい子を、もう一度押してください'); return; }
      draw();
    }
    function send(order) { if (locked) return; const r = o.ok(order); if (r === false) return; done(''); }
    /* 決めた後。みんながそろうのを待っとる間も、自分が何を選んだかは見えとく */
    function done(text) { locked = true; box.classList.add('locked'); draw(); fill(foot, text ? el('div.pk-wait.center.grow', null, text) : null); }

    const mine = M ? el('section.pk-side.own', { style: { '--s': sideCol(M.side) } },
      el('div.pk-head', null, el('b.cut', null, M.name), el('span.small.dim.nowrap', null, M.mons.length > n ? M.mons.length + '体から' + n + '体' : ''), el('span.grow'), btn('技を見る', () => peek(), { cls: 'small ghost' })),
      el('div.pk-grid', { cls: 'c' + Math.min(6, M.mons.length) }, M.mons.map((d, i) => (cards[i] = card(d, { tap: () => tap(i) }))))) : null;
    /* 自分の子の技と能力。覚えきれん人のために、ここから見られる */
    function peek() { sheet({ title: 'チームの中身', body: el('div.col', { style: { gap: '18px' } }, M.mons.map(d => monInfo(d))) }); }

    const box = el('div.pk', { cls: (M ? '' : 'watch ') + 'g' + o.others.length }, el('div.pk-body', null, el('div.pk-foes', null, o.others.map(group)), el('div.pk-vs', { 'aria-hidden': 'true' }, el('span', null, 'VS')), mine),
      M ? el('div.pk-bar', null, clock, hint, foot) : null);
    if (M) draw();

    return {
      el: box, get order() { return picks.slice(); }, done, state: (i, t) => { if (states[i]) states[i].textContent = t || ''; },
      /* 残り時間（みんなで遊ぶ時だけ）。5秒を切ったら赤くなる */
      left(sec, all) { clock.hidden = sec == null; if (sec == null) return; clock.firstChild.style.width = Math.max(0, Math.min(100, sec / all * 100)) + '%'; clock.classList.toggle('hurry', sec <= 5); clock.title = 'のこり' + Math.ceil(sec) + '秒'; },
      key(e) {
        if (!M || locked) return;
        const k = '123456'.indexOf(e.key);
        if (k >= 0 && k < M.mons.length) { e.preventDefault(); tap(k); }
        else if (e.key === 'Enter' && !(document.activeElement && document.activeElement.tagName === 'BUTTON')) { const b = foot.querySelector('.main'); if (b && !b.disabled) { e.preventDefault(); b.click(); } }
        else if (e.key === 'Backspace' && picks.length) { e.preventDefault(); picks.pop(); draw(); }
      }
    };
  }

  /* 見える分だけの写し。相手の札には、名前・タイプ・見た目・コストしか入れん */
  const veil = d => ({ hid: true, uid: d.uid, name: d.name, types: d.types, cost: d.cost, src: d.src, look: d.look, moves: [] });

  /* ---------- ソロの見せ合い ----------
     渡すもの = { title, sub, n, slots, mine, others, seed, audience, scenery, ok(order), back }。客席もここから喋りはじめる */
  function pick(box, a) {
    const dcv = el('canvas.pk-dm', { 'aria-hidden': 'true' }), top = el('div.bar', null, btn('←', () => (a.back ? a.back() : StApp.back()), { cls: 'icon ghost', aria: 'もどる' }), el('h1.cut', null, a.title || '見せ合い'), el('span.grow'), el('span.small.dim.cut', null, a.sub || ''));
    const B = board({ ...a, ok: order => { if (au) crowd(au.lineup('go', { foes: names, mine: own })); wait = au ? 0.5 : 0; go = () => a.ok(order); return true; } });
    put(box, top, B.el, dcv);
    const O = StSave.d.opt, dm = O.dm ? new StDanmaku(dcv) : null, au = dm && O.npc && a.audience !== false ? new StAudience((a.seed || 1) ^ 0x5a17) : null;
    let wait = 0, go = null;
    const names = [].concat(...a.others.map(g => g.mons.map(d => d.name))), own = a.mine ? a.mine.mons.map(d => d.name) : [];
    const crowd = l => { for (const x of l) dm.push(x.c, x.after); };
    if (dm) { dm.opacity = O.dmOpacity; dm.scale = O.dmScale; dm.npcMax = 14; }
    if (au) { au.volume = 0.6; crowd(au.lineup('see', { foes: names, mine: own })); }
    return {
      tick(dt) {
        if (go && (wait -= dt) <= 0) { const f = go; go = null; f(); return; }
        if (!dm) return;
        if (au && !go) crowd(au.lineup('think', { foes: names, mine: own }, dt));
        dm.update(dt); dm.draw();
      },
      onResize() { if (dm) dm.resize(); }, onKey: e => B.key(e), onBack() { if (a.back) { a.back(); return true; } return false; }
    };
  }

  css('pick', `
    .pk{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;--ic:clamp(46px,9.4vh,84px);background:linear-gradient(#0e1838,#070b18);}
    .pk-body{flex:1 1 auto;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;width:100%;max-width:1120px;margin:0 auto;}
    .pk-foes{display:flex;flex-direction:column;}
    .pk-side{position:relative;padding:8px 10px 10px;background:linear-gradient(100deg,color-mix(in srgb,var(--s) 26%,transparent),transparent 70%);}
    .pk-side.own{background:linear-gradient(80deg,color-mix(in srgb,var(--s) 26%,transparent),transparent 70%);}
    .pk-head{display:flex;align-items:center;gap:8px;min-height:30px;padding:0 2px 4px;}
    .pk-head b{font-weight:400;font-size:18px;color:color-mix(in srgb,var(--s) 72%,#fff);}
    .pk-head .btn{min-height:44px;margin-top:0;margin-bottom:0;}
    .pk-state{color:var(--gold);}
    .pk-say{padding:4px 10px 5px;font-size:14px;margin:0 3px 8px;}
    .pk-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:3px;}
    .pk-grid.c1,.pk-grid.c2{grid-template-columns:repeat(2,minmax(0,1fr));}
    .pk-grid.c4{grid-template-columns:repeat(4,minmax(0,1fr));}
    .pk-card{--b:#02040c;position:relative;display:flex;flex-direction:column;align-items:center;gap:2px;min-width:0;padding:4px 4px 6px;border:0;background:rgba(20,30,66,.82);color:var(--text);text-align:center;
      box-shadow:0 -3px 0 0 var(--b),0 3px 0 0 var(--b),-3px 0 0 0 var(--b),3px 0 0 0 var(--b),inset 0 2px 0 rgba(255,255,255,.08);}
    .pk-card.mine{cursor:pointer;transition:transform .08s;}
    .pk-card.mine:active{transform:translateY(2px);}
    .pk-card.on{--b:var(--gold);background:#3a2f0c;}
    .pk-card.off{filter:brightness(.58) saturate(.6);}
    .pk-card .mon{width:var(--ic)!important;height:var(--ic)!important;}
    .pk-name{max-width:100%;font-size:14px;line-height:1.3;}
    .pk-types,.pk-kinds{display:flex;justify-content:center;gap:3px;max-width:100%;min-height:18px;}
    .pk-types .chip,.pk-kinds .chip:not(.rng){min-height:18px;padding:0 5px 1px;font-size:11px;}
    .pk-kinds .chip.rng{width:18px;min-width:18px;height:18px;font-size:12px;}
    .pk-cost{font-size:12px;line-height:18px;color:var(--dim);}
    .pk-no{position:absolute;left:0;top:0;min-width:26px;height:26px;display:none;align-items:center;justify-content:center;background:var(--gold);color:#2c1a00;font-style:normal;font-size:18px;line-height:1;}
    .pk-card.on .pk-no{display:flex;}
    .pk-card.lead .pk-no{background:var(--hot);color:#fff;}
    .pk-vs{position:relative;height:26px;flex:none;}
    .pk-vs::before{content:"";position:absolute;left:0;right:0;top:11px;height:3px;background:linear-gradient(90deg,transparent,var(--gold),transparent);}
    .pk-vs span{position:absolute;left:50%;top:0;transform:translateX(-50%);padding:0 14px;background:#0a1024;color:var(--gold);font-size:19px;line-height:26px;letter-spacing:3px;}
    .pk-bar{flex:none;padding:6px 10px calc(10px + var(--safe-b));background:#0b1230;border-top:3px solid #02040c;}
    .pk-hint{min-height:20px;margin-bottom:4px;}
    .pk-foot{display:flex;gap:8px;min-height:68px;width:100%;max-width:620px;margin:0 auto;align-items:center;}
    .pk-foot:empty::after{content:"";}
    .pk-clock{height:8px;margin:0 3px 6px;background:#0a1024;box-shadow:0 0 0 2px #02040c;}
    .pk-clock i{display:block;height:100%;width:100%;background:var(--ok);transition:width .25s linear;}
    .pk-clock.hurry i{background:var(--hot);}
    .pk-wait{color:var(--gold);}
    .pk-dm{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:30;}
    .pk.g3 .pk-foes .pk-grid,.pk.g2 .pk-foes .pk-grid{gap:7px;}
    .pk.g3{--ic:clamp(38px,6.6vh,72px);}
    .pk.g2{--ic:clamp(42px,7.6vh,76px);}
    @media (min-width:760px){
      .pk-body{flex-direction:row;align-items:center;gap:0;padding:0 10px;}
      .pk{--ic:clamp(54px,13vh,96px);}
      .pk-foes{order:3;flex:1 1 0;min-width:0;} .pk-side.own{order:1;flex:1 1 0;min-width:0;}
      .pk-vs{order:2;width:74px;height:64px;} .pk-vs::before{left:36px;right:auto;top:-90px;bottom:-90px;width:3px;height:auto;background:linear-gradient(transparent,var(--gold),transparent);} .pk-vs span{top:18px;padding:4px 8px;}
      .pk.g3{--ic:clamp(40px,8vh,72px);} .pk-name{font-size:15px;}
      .pk.watch .pk-body{flex-wrap:wrap;justify-content:center;} .pk.watch .pk-vs{display:none;} .pk.watch .pk-foes{flex-direction:row;flex-wrap:wrap;} .pk.watch .pk-side{flex:1 1 360px;}
    }
    @media (max-height:430px){ .pk{--ic:clamp(38px,15vh,64px);} .pk-foot{min-height:52px;} .pk-foot .btn.big{min-height:46px;font-size:17px;padding:4px 14px 7px;} .pk-hint{display:none;} .pk-say{display:none;} }
  `);

  return { screens: { pick }, board, veil };
})();

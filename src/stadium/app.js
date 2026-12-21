/* ============================================================
   四皇スタジアム：起動と画面の行き来

   画面は「名前 → 作る関数」。関数は mount(置き場所, 渡すもの) → {tick(dt,t), unmount(), onBack(), onKey(e)} を返す。
   （返さんでもよい。毎フレームの描画が要る画面だけ tick を返す）
   描画の輪は1本だけ。画面ごとに requestAnimationFrame を回すと、抜けた画面の輪が残って重くなる。
   ============================================================ */
const StApp = (() => {
  /* 0. 状態（描画の輪が読むものは必ずここで宣言する） */
  let root = null, cur = null, name = '', args = null, box = null;
  let last = 0, clock = 0, failed = '', unlocked = false, leaving = false, turning = false, awake = false;
  const trail = [], screens = {};

  function register() {
    for (const u of [StUIMenu, StUITeam, StUIPick, StUIRoom, StUIBattle]) Object.assign(screens, u.screens);
  }

  /* ---------- 行き来 ---------- */
  function show(n, a) {
    if (!screens[n]) { console.error('[画面] 無い名前:', n); n = 'title'; a = null; }
    StKit.closeAll();
    const old = cur, oldBox = box;
    cur = null;
    if (old && old.unmount) try { old.unmount(); } catch (e) { console.error('[画面] 片付け', name, e); }
    if (oldBox) oldBox.remove();
    name = n; args = a || null; failed = '';
    box = StKit.el('div.scr', { data: { screen: n } });
    root.append(box);
    try { cur = screens[n](box, args || {}) || {}; }
    catch (e) {
      console.error('[画面] ' + n, e);
      cur = {};
      StKit.fill(box, StKit.el('div.wrap.col', null, StKit.el('div.box', null, StKit.el('h2', null, 'この画面を開けませんでした'), StKit.el('p.small', null, String(e && e.message || e))), StKit.btn('タイトルへ', () => home(), { cls: 'main' })));
    }
    if (typeof scrollTo === 'function') scrollTo(0, 0);
    spin();
  }
  function go(n, a) { if (name) trail.push([name, args]); if (trail.length > 30) trail.shift(); mark(); show(n, a); }
  function swap(n, a) { show(n, a); }
  function back() { const p = trail.pop(); if (p) show(p[0], p[1]); else show('title'); }
  function home() { trail.length = 0; show('title'); }

  /* スマホの「戻る」で試合ごと消えんように、戻るは全部この中で受ける */
  function mark() { try { history.pushState({ st: 1 }, ''); } catch (e) { /* 使えん環境なら諦める */ } }
  function onPop() {
    if (leaving) return;
    mark();
    const s = StKit.topSheet();
    if (s) { if (!s.stay) s.close(); return; }
    if (cur && cur.onBack && cur.onBack()) return;
    if (name !== 'title') back();
  }

  /* ---------- 描画の輪 ----------
     動くものが無い画面（編成など）では止める。空回りでもスマホの電池は減る */
  function spin() { if (awake && !turning && cur && cur.tick) { turning = true; last = performance.now(); requestAnimationFrame(loop); } }
  function loop(now) {
    if (!cur || !cur.tick) { turning = false; return; }
    requestAnimationFrame(loop);                 // 先に予約する。下で落ちても輪は止まらん
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now; clock += dt;
    try { cur.tick(dt, clock); }
    catch (e) {
      const m = String(e && e.message || e);
      if (m !== failed) { failed = m; console.error('[描画] ' + name, e); }   // 同じ失敗を毎フレーム書かん
    }
  }

  /* ---------- 音 ---------- */
  /* ブラウザは、触られるまで音を出させてくれん。最初の1回で起こす */
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    try { SND.setMaster(StSave.d.opt.vol); SND.resume(); } catch (e) { console.warn('[音] 出せん環境', e); }
    try { StSound.unlock && StSound.unlock(); } catch (e) { console.warn('[音] BGM', e); }
  }

  /* ---------- 起動 ---------- */
  async function boot() {
    root = document.getElementById('app');
    try {
      StSave.load();
      try { audioLoadSaved(); } catch (e) { /* 音の設定が読めんでも遊べる */ }
      try { StSound.apply(StSave.d.opt); } catch (e) { console.warn('[音] 設定', e); }
      await StDex.load();
      StDex.ensureTeam();
      register();
    } catch (e) {
      console.error('[起動]', e);
      root.textContent = '起動できませんでした: ' + (e && e.message || e);
      return;
    }
    const m = document.getElementById('bootmsg'); if (m) m.remove();
    addEventListener('pointerdown', unlock, { capture: true });
    addEventListener('keydown', e => {
      unlock();
      const s = StKit.topSheet();
      if (e.key === 'Escape') { if (s) { if (!s.stay) s.close(); } else if (!(cur && cur.onBack && cur.onBack()) && name !== 'title') back(); return; }
      if (!s && cur && cur.onKey && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '')) cur.onKey(e);
    });
    addEventListener('popstate', onPop);
    addEventListener('resize', () => { if (cur && cur.onResize) cur.onResize(); });
    mark();
    const q = new URLSearchParams(location.search), room = (q.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    show('title');
    if (room || q.get('tv')) go('room', { code: room, tv: !!q.get('tv') });
    awake = true; spin();
    api.ready = true;
  }

  const api = { boot, go, swap, back, home, screens, ready: false, get screen() { return name; }, get current() { return cur; } };
  return api;
})();

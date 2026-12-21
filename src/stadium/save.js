/* ============================================================
   四皇スタジアム：保存（docs/設計_四皇スタジアム.md §7）

   触るのは `shioumon_stadium_v1` の1つだけ。制作ツールの箱は読むだけで、ここからは書かん。
   保存に失敗したら必ず画面に出す（黙って失敗するのが一番たちが悪い）。
   ============================================================ */
const StSave = (() => {
  const KEY = 'shioumon_stadium_v1';
  const { clamp } = StCfg;
  const TEAMS_MAX = 8, IMPORTS_MAX = 12;

  const base = () => ({
    v: 1,
    name: '',
    teams: [],                      // [{name, mons:[{key, moves:[技の指定], style:育て方}]}]
    use: 0,                         // いま使っとるチーム
    opt: {
      speed: 1.5,                   // 演出の速さ（1 / 1.5 / 2 / 3）
      shake: true,                  // 画面のゆれ・光
      dm: true, dmOpacity: 0.92, dmScale: 1, npc: true,   // 弾幕
      vol: 0.55,                    // 全体の音量。音ラボの音量とは別に、この画面だけで持つ
      se: true,                     // 音の無い技に仮の音を当てる
      bgm: true, bgmVol: 0.45,
      timer: 45                     // みんなで遊ぶ時の持ち時間（部屋を作る時の既定）
    },
    clear: {},                      // 四皇チャレンジで勝った相手 {id: 回数}
    record: { games: 0, win: 0, lose: 0, draw: 0, kos: 0, reads: 0, run: 0 },   // run＝いまの連勝（負けが続いとる時はマイナス）
    imports: [],                    // 読み込んだ個体（制作ツールの JSON そのまま）
    seenHelp: false
  });

  let d = base(), timer = 0, warned = false;

  const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const num = (v, a, b, def) => { const n = +v; return Number.isFinite(n) ? clamp(n, a, b) : def; };

  /* 古い形・壊れた形を読んでも、必ず今の形にして返す */
  function shape(x) {
    const b = base(), s = obj(x), o = obj(s.opt), r = obj(s.record);
    b.name = StParty.text(s.name, 10);
    b.teams = (Array.isArray(s.teams) ? s.teams : []).slice(0, TEAMS_MAX).map((t, i) => ({
      name: StParty.text(obj(t).name, 12) || 'チーム' + (i + 1),
      mons: (Array.isArray(obj(t).mons) ? t.mons : []).slice(0, 6).filter(m => m && typeof m.key === 'string')
        .map(m => ({ key: m.key.slice(0, 80), style: StParty.styleOf(m.style).k, moves: (Array.isArray(m.moves) ? m.moves : []).filter(v => typeof v === 'string').slice(0, StParty.MOVES_MAX) }))
    }));
    b.use = Math.round(num(s.use, 0, Math.max(0, b.teams.length - 1), 0));
    for (const k of Object.keys(b.opt)) {
      const v = b.opt[k];
      if (typeof v === 'boolean') { if (typeof o[k] === 'boolean') b.opt[k] = o[k]; }
      else b.opt[k] = num(o[k], ...({ speed: [1, 3], dmOpacity: [0.2, 1], dmScale: [0.7, 1.6], vol: [0, 1], bgmVol: [0, 1], timer: [15, 180] }[k] || [0, 9999]), v);
    }
    const c = obj(s.clear);
    for (const k of Object.keys(c).slice(0, 60)) b.clear[k.slice(0, 30)] = Math.round(num(c[k], 0, 99999, 0));
    for (const k of Object.keys(b.record)) b.record[k] = Math.round(num(r[k], k === 'run' ? -9999 : 0, 1e7, 0));
    b.imports = (Array.isArray(s.imports) ? s.imports : []).filter(m => m && typeof m === 'object').slice(0, IMPORTS_MAX);
    b.seenHelp = !!s.seenHelp;
    return b;
  }

  function load() {
    try { d = shape(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { d = base(); }
    api.d = d;
    return d;
  }
  /* 入力のたびに書くと、読み込んだ個体の写真ごと毎回 stringify して引っかかる。少し待ってまとめる */
  function save(now) {
    clearTimeout(timer);
    if (now) return write();
    timer = setTimeout(write, 300);
    return true;
  }
  function write() {
    try { localStorage.setItem(KEY, JSON.stringify(d)); warned = false; return true; }
    catch (e) {
      if (!warned) { warned = true; StKit.toast('保存できませんでした（ブラウザの置き場がいっぱいかもしれません）。この画面を開いている間は使えます', 'bad', 5000); }
      return false;
    }
  }
  if (typeof addEventListener === 'function') addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); write(); } });

  const api = { KEY, TEAMS_MAX, IMPORTS_MAX, d, load, save, base };
  return api;
})();

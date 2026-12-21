/* ============================================================
   四皇スタジアム：技の追加効果（docs/設計_四皇スタジアム.md §2.13）

   技データ（library.json・保存個体）には何も書き足さん。**技の名前**で引くだけ。
   ここに無い技は、素のまま（威力・溜め・待ちだけ）で動く。にーくらの自作技には付けとらん。

   st     : [状態, 確率]                     当たったら状態にする
   foe    : {stat, d, turns, p}              当たった相手の能力を下げる
   self   : {stat, d, turns, p}              撃った後、自分の能力が変わる
   flinch : 確率                             まだ動いとらん相手をひるませる
   recoil : 割合                             与えたダメージの何割かが自分に返る
   drain  : 割合                             与えたダメージの何割かを回復
   spread : 'foes'|'all'                     相手全員／味方も含めて全員
   multi  : [最少, 最多]                     連続で当たる（合計はだいたい同じ）
   sure   : true                             必ず当たる
   delay  : ターン                           その場で当たらず、後で着弾する
   pierce : true                             「間をとる」「ふんばれ！」を突き破る
   speedy : 割合                             相手より速いほど威力が上がる（最大この割合）
   sharp  : true                             当たりが浅くならん
   trap   : ターン                           交代できんくする
   pri    : 段                               動く段を上書きする
   cover  : true                             このターン、味方への攻撃を引き受ける
   ============================================================ */
const StExtra = (() => {
  const T = {
    'ひのこ':           { st: ['burn', 0.15] },
    'かえんほうしゃ':   { st: ['burn', 0.15] },
    'だいもんじ':       { st: ['burn', 0.25] },
    'おにび':           { st: ['burn', 1] },
    'はっぱカッター':   { sharp: true },
    'タネマシンガン':   { multi: [3, 5] },
    'つららばり':       { multi: [3, 5] },
    'ミサイルばり':     { multi: [3, 5] },
    '10まんボルト':     { st: ['para', 0.15] },
    '１００万ボルト':   { st: ['para', 0.35] },
    'かみなりパンチ':   { st: ['para', 0.20] },
    'エレキボール':     { speedy: 0.45 },
    'じしん':           { spread: 'all' },
    'いわなだれ':       { spread: 'foes', flinch: 0.15 },
    'マジカルシャイン': { spread: 'foes' },
    '爆撃':             { spread: 'foes' },          // 絵が画面全体に落ちる技やけん、当たりも全体
    'だいちのちから':   { foe: { stat: 'def', d: -15, turns: 3, p: 0.25 } },
    'すなかけ':         {},
    'トライアタック':   { st: ['any', 0.25] },
    'みらいよち':       { delay: 2 },
    'サイコキネシス':   { foe: { stat: 'eva', d: -20, turns: 3, p: 0.30 } },
    'サイコカッター':   { sharp: true },
    'つばめがえし':     { sure: true },
    'エアスラッシュ':   { flinch: 0.25 },
    'ブレイブバード':   { recoil: 0.25 },
    'れいとうビーム':   { foe: { stat: 'spd', d: -25, turns: 3, p: 0.30 } },
    'インファイト':     { self: { stat: 'def', d: -20, turns: 2, p: 1 } },
    'きあいだま':       { foe: { stat: 'def', d: -15, turns: 3, p: 0.25 } },
    'ヘドロばくだん':   { st: ['poison', 0.30] },
    'どくどく':         { st: ['toxic', 1] },
    'シザークロス':     { sharp: true },
    'ストーンエッジ':   { sharp: true },
    'シャドーボール':   { foe: { stat: 'def', d: -15, turns: 3, p: 0.30 } },
    'つじぎり':         { sharp: true },
    'かみくだく':       { foe: { stat: 'def', d: -15, turns: 3, p: 0.30 } },
    'ラスターカノン':   { foe: { stat: 'def', d: -15, turns: 3, p: 0.25 } },
    'メタルクロー':     { self: { stat: 'atk', d: 15, turns: 3, p: 0.25 } },
    'ムーンフォース':   { foe: { stat: 'atk', d: -15, turns: 3, p: 0.30 } },
    'ドリルライナー':   { pierce: true },
    'げきりん':         { self: { stat: 'eva', d: -25, turns: 2, p: 1 } },
    'うずしお':         { trap: 3 },
    '斎藤尻隠れ':       { pri: 2, cover: true }
  };

  const STAT = { atk: '攻撃', def: '防御', hp: '体力', spd: '素早さ', eva: '回避', int: '賢さ' };
  const ST = { burn: 'やけど', poison: 'どく', toxic: 'もうどく', para: 'しびれ', any: 'やけど・どく・しびれのどれか' };
  const pc = p => p >= 1 ? '必ず' : Math.round(p * 100) + '%で';

  /* 追加効果を人が読める1行ずつにする。画面に出す説明はここだけから作る（数字の食い違いを防ぐ） */
  function lines(ex) {
    const o = [];
    if (!ex) return o;
    if (ex.pri >= 2) o.push('必ず先に動く');
    if (ex.sure) o.push('必ず当たる');
    if (ex.multi) o.push(ex.multi[0] + '〜' + ex.multi[1] + '回つづけて当たる');
    if (ex.spread === 'foes') o.push('相手全員に当たる');
    if (ex.spread === 'all') o.push('味方もふくめて全員に当たる');
    if (ex.delay) o.push(ex.delay + 'ターン後に当たる。避けられない');
    if (ex.pierce) o.push('「間をとる」「ふんばれ！」を突き破る');
    if (ex.sharp) o.push('当たりが浅くならない');
    if (ex.speedy) o.push('相手より速いほど強い（最大+' + Math.round(ex.speedy * 100) + '%）');
    if (ex.st) o.push(pc(ex.st[1]) + ST[ex.st[0]] + 'にする');
    if (ex.flinch) o.push(pc(ex.flinch) + 'ひるませる');
    if (ex.foe) o.push(pc(ex.foe.p) + '相手の' + STAT[ex.foe.stat] + (ex.foe.d > 0 ? '+' : '') + ex.foe.d);
    if (ex.self) o.push(pc(ex.self.p) + '自分の' + STAT[ex.self.stat] + (ex.self.d > 0 ? '+' : '') + ex.self.d);
    if (ex.recoil) o.push('与えたダメージの' + Math.round(ex.recoil * 100) + '%が自分に返る');
    if (ex.drain) o.push('与えたダメージの' + Math.round(ex.drain * 100) + '%を回復');
    if (ex.trap) o.push(ex.trap + 'ターンのあいだ交代させない');
    if (ex.cover) o.push('このターン、味方への攻撃を引き受ける');
    return o;
  }

  return { TABLE: T, of: name => T[name] || null, lines };
})();

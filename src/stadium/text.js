/* ============================================================
   四皇スタジアム：イベント → 日本語

   画面のメッセージ欄・戦いの記録・観戦画面が、全部この1か所の言葉を使う。
   ここは文字を作るだけ。出すか出さんか、いつ出すかは呼ぶ側が決める。
   ============================================================ */
const StText = (() => {
  const { STAT_JP, SHOUT, STATUS, SIDE, BEATS, RANGE_JP } = StCfg;
  const nm = (v, id) => (v && v.mons[id] ? v.mons[id].name : 'だれか');
  const side = (v, i) => (v && v.sides[i] && v.sides[i].name) || (SIDE[i] ? SIDE[i].jp + 'チーム' : 'チーム');
  const seatName = (v, m) => { const x = v && v.mons[m]; const s = x && v.seats[x.seat]; return (s && s.name) || side(v, x ? x.side : 0); };

  /* 能力変化の強さで言い方を変える */
  const much = d => { const a = Math.abs(d); return a >= 30 ? 'ぐーんと ' : a <= 15 ? 'すこし ' : ''; };

  /* 1件 → 行の配列（0行のこともある）。res は act / clash の中の結果も同じ関数で作る */
  function lines(e, v) {
    const N = id => nm(v, id);
    switch (e.t) {
      case 'begin': return ['バトル スタート！'];
      case 'send':
        return [e.why === 'first' ? seatName(v, e.m) + 'は　' + N(e.m) + 'を　くりだした！'
              : e.why === 'switch' ? 'ゆけっ！　' + N(e.m) + '！' : seatName(v, e.m) + 'は　' + N(e.m) + 'を　くりだした！'];
      case 'recall': return [N(e.m) + '　もどれ！'];
      case 'turn': return [];
      case 'quarter': return ['第' + e.q + 'クォーター！' + (e.bonus > 1 ? '　全員の威力が ' + e.bonus.toFixed(2) + '倍！' : '　号令が　また使える！')];
      case 'shout': return ['「' + N(e.m) + '、' + SHOUT[e.k].label + '」', e.pow >= 0.75 ? N(e.m) + 'の　目つきが変わった！' : e.pow >= 0.4 ? N(e.m) + 'は　うなずいた' : N(e.m) + 'は　そっぽを向いている…'];
      case 'hold': return [N(e.m) + 'は　間をとって　様子を見ている'];
      case 'act': return [N(e.m) + 'の　' + e.name + '！'];
      case 'cover': return [N(e.m) + 'が　味方の前に　立ちはだかった！'];
      case 'clash':
        return e.out === 'cancel' ? ['技と技が　ぶつかって　はじけた！']
             : e.out === 'prevail' ? [N(e.win) + 'が　押し切った！'] : [N(e.win) + 'の技が　つらぬいた！'];
      case 'hit': {
        const o = [];
        if (e.delayed) o.push('予知していた攻撃が　' + N(e.m) + 'を　おそう！');
        if (e.cover) o.push(N(e.m) + 'が　かばった！');
        if (e.read) o.push('読み勝った！');
        else if (e.lost) o.push('読まれていた…');
        if (e.combo) o.push('連携が　決まった！');
        if (e.hits) o.push(e.hits.length + '回　当たった！');
        else if (e.feel === 'big') o.push('会心の　手ごたえ！');
        else if (e.feel === 'small') o.push('当たりが　浅い…');
        if (e.endure) o.push(N(e.m) + 'は　ふんばって　こらえた！');
        return o;
      }
      case 'dodge': return [N(e.m) + 'は　ひらりと　かわした！'];
      case 'fail': return [e.why === 'flinch' ? N(e.m) + 'は　ひるんで　動けない！' : e.why === 'para' ? N(e.m) + 'は　体がしびれて　動けない！' : 'しかし　相手がいない！'];
      case 'flinch': return [];
      case 'foresee': return [N(e.m) + 'は　' + e.turns + 'ターン先の　未来を　見た…'];
      case 'buff': return [N(e.m) + 'の　' + STAT_JP[e.stat] + 'が　' + (e.ext ? 'つづいている！' : much(e.d) + (e.d > 0 ? 'あがった！' : 'さがった！'))];
      case 'unbuff': return [N(e.m) + 'の　' + STAT_JP[e.stat] + 'が　もとにもどった'];
      case 'status': return [N(e.m) + 'は　' + STATUS[e.k].jp + (e.k === 'para' ? 'を　あびた！' : 'に　なった！')];
      case 'cure': return [N(e.m) + 'の　' + STATUS[e.k].jp + 'が　なおった'];
      case 'trap': return [N(e.m) + 'は　うずに　とらわれた！'];
      case 'tick': return [N(e.m) + 'は　' + STATUS[e.k].jp + 'で　くるしんでいる'];
      case 'recoil': return [N(e.m) + 'も　反動を　うけた！'];
      case 'heal': return [N(e.m) + 'は　体力を　吸いとった'];
      case 'faint': return [N(e.m) + 'は　たおれた！'];
      case 'own': return e.why === 'gain' ? [side(v, e.side) + 'の　勢いが　増した！（+' + e.d + '）'] : [];
      case 'out': return [side(v, e.side) + (e.why === 'cost' ? 'は　もう戦う力が　のこっていない！' : e.why === 'giveup' ? 'は　降参した' : 'は　全員たおれた！')];
      case 'need': return [];
      case 'end': return [e.win < 0 ? '引き分け！' : side(v, e.win) + 'の　勝ち！' + (e.why === 'judge' ? '（判定）' : '')];
      default: return [];
    }
  }

  /* 戦いの記録（1行）。自分の子は数で書く。相手の子の体力は**棒でしか見えん**決まりやけん、数も割合も書かず、減り方の言葉だけ。
     （数を書いたら、棒を見て「あと1発かな」と読む所が無うなる） */
  const DENT = [[60, 'とても大きなダメージ'], [35, '大きなダメージ'], [14, 'ダメージ'], [0, '小さなダメージ']];
  function log(e, v) {
    const N = id => nm(v, id), dark = id => !!(v && v.mons[id] && v.mons[id].hid), veil = !!(v && v.mons.some(m => m.hid));
    const hp = x => (dark(x.m) ? '' : '（のこり' + x.hp + '/' + x.max + '）'), dent = x => (dark(x.m) ? DENT.find(d => x.dmg >= d[0])[1] : x.dmg + 'ダメージ');
    const one = r => r.t === 'dodge' ? N(r.m) + 'は かわした' :
      N(r.m) + 'に ' + dent(r) + hp(r) + [r.read ? '読み勝ち' : r.lost ? '読み負け' : '', r.combo ? '連携' : '', r.cover ? 'かばう' : '', r.endure ? '耐えた' : '',
        r.hits ? r.hits.length + '連' : '', !r.hits && r.feel === 'big' ? '会心' : '', !r.hits && r.feel === 'small' ? '浅い' : ''].filter(Boolean).map(s => '〔' + s + '〕').join('');
    switch (e.t) {
      case 'turn': return '── ターン' + e.n + '（第' + e.q + 'クォーター）──';
      case 'act': return N(e.m) + 'の ' + e.name + (e.res.length ? '：' + e.res.map(one).join('、') : '');
      case 'clash': return '相殺：' + N(e.a.m) + 'の' + e.a.name + (veil ? '' : '(' + e.a.score + ')') + ' × ' + N(e.b.m) + 'の' + e.b.name + (veil ? '' : '(' + e.b.score + ')') + ' → ' +
        (e.out === 'cancel' ? '両方消えた' : N(e.win) + (e.out === 'prevail' ? 'の押し勝ち' : 'が貫通')) + (e.res.length ? '：' + e.res.map(one).join('、') : '');
      case 'hit': return '（予知）' + one(e);
      case 'tick': return N(e.m) + ' ' + STATUS[e.k].jp + 'で ' + dent(e) + hp(e);
      case 'recoil': return N(e.m) + ' 反動で ' + dent(e) + hp(e);
      case 'own': return side(v, e.side) + ' 所持コスト ' + (e.d > 0 ? '+' : '') + e.d + ' → ' + e.own;
      case 'buff': return N(e.m) + ' ' + STAT_JP[e.stat] + (e.d > 0 ? '+' : '') + e.d + '（' + e.turns + 'ターン' + (e.ext ? '・延長' : '') + '）';
      case 'shout': return '号令「' + SHOUT[e.k].label + '」→ ' + N(e.m) + '（' + heed(e.pow)[0] + '）';
      case 'begin': case 'need': case 'flinch': return '';
      default: return lines(e, v).join(' ').replace(/　/g, ' ');
    }
  }

  /* 号令をどのくらい聞くか。数字やのうて様子で伝える。[起きたことの言い方, これから聞いてくれそうか] */
  function heed(p) { return p >= 0.75 ? ['しっかり聞いた', 'よく聞いてくれそう'] : p >= 0.4 ? ['うなずいた', '聞いてはくれそう'] : ['そっぽを向いた', '言うことを聞かないかも']; }

  /* 三すくみの説明文。画面の「なぜ勝った」はここから */
  function readReason(r) {
    return { melee: '近接は、溜めている遠隔の懐へ飛び込める', remote: '遠隔は、弾の届かない足元から出る', ranged: '遠距離は、近づかれる前に撃ち落とせる' }[r] || (RANGE_JP[r] + '▶' + RANGE_JP[BEATS[r]]);
  }

  return { lines, log, readReason, side, heed };
})();

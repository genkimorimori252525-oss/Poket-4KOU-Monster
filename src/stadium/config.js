/* ============================================================
   四皇スタジアム：数字と表（docs/設計_四皇スタジアム.md §2）

   ルールの数字は全部ここ。エンジンの中に直書きせん（禁止事項3）。
   触って遊びの手ざわりを変えたいときは、このファイルだけ見ればよい。
   ============================================================ */
const StCfg = (() => {

  /* 試合の形。mons は「1席あたりの手持ち」の既定。
     k は威力の倍率にさらに掛ける数。何体もから同時に狙われる形では、動く前に落ちる子が増えるけん少し下げる */
  const FORMATS = {
    single: { id: 'single', label: 'シングル', note: '1対1。読み合いの基本',            sides: 2, slots: 1, seatsPerSide: 1, mons: 3, maxMons: 6, k: 1 },
    double: { id: 'double', label: 'ダブル',   note: '2体ずつ出して、1人で2体を動かす', sides: 2, slots: 2, seatsPerSide: 1, mons: 4, maxMons: 6, k: 0.85 },
    tag:    { id: 'tag',    label: 'タッグ',   note: '2人組どうし。1人1体ずつ動かす',   sides: 2, slots: 2, seatsPerSide: 2, mons: 2, maxMons: 3, k: 0.85 },
    royal:  { id: 'royal',  label: '四つ巴',   note: '4人が全員てき。最後まで残れば勝ち', sides: 4, slots: 1, seatsPerSide: 1, mons: 2, maxMons: 3, k: 0.90 }
  };

  const RULE = {
    statMax: 140,            // 能力変化が乗った後の天井（素の値は1〜100）
    hpBase: 40, hpMul: 1.6,  // 最大HP。今の戦闘と同じ式
    K: 1.7,                  // ダメージ全体の倍率。1体が3〜4発で倒れるあたり（1試合11ターン前後）。
                             // 2.0 やと2試合に1回は一撃で倒れる子が出て、相手の育て方を読む前に終わっとった
    stab: 1.25,

    /* 動く順番（cast＝溜め秒 から段を決める） */
    fastCast: 0.12, slowCast: 0.85,

    /* 次に撃てるまで。[cooldown 秒の上限, 待ちターン] */
    waits: [[2.6, 0], [4.2, 1], [6.2, 2], [Infinity, 3]],
    /* 待ちがこれ以上の大技は、試合が始まって最初の何ターンかは撃てん。
       相手の技が見えん決まりで、1ターン目にいきなり大技で落とされたら、読みも何も無いけん */
    bigWait: 3, bigFirst: 1,

    /* 賢さが低いほど振れ幅が大きい（大当たりも大はずれも出る） */
    rollBase: 0.05, rollInt: 0.20,
    bigRoll: 1.13, smallRoll: 0.87,      // 「会心の手ごたえ」「当たりが浅い」と言う境目（強さには関係せん）

    /* 三すくみ。勝てば伸び、負ければ縮む。ここが小さいと、どの技を選んでも同じになって読み合いにならん */
    read: 1.0, readMin: 0.1,             // 勝った時の伸び。賢さ0で+10%、40で+46%、100で+100%。
                                         // 前は35〜75%の幅で、賢さを20上げても勝率が動かんかった（育てる意味が無い能力になっとった）
    readLose: 0.70,                      // 負けた時 ×これ

    /* 相殺 */
    clashTiming: 0.25, clashBeam: 1.35, clashCancel: 0.88, clashPrevail: 0.50, clashPrevailPower: 0.60,

    /* 回避 */
    dodgeEva: 0.20, dodgeInt: 0.08, dodgeRead: 0.04, dodgeSlow: 1.5, dodgeFast: 0.7,
    dodgeHold: 0.10, dodgeMax: 0.75,

    /* 間をとる ・ 出てきたターン。どっちも「受けるダメージ半分」。
       交代の割引が小さいと（0.75で測った）、攻めるより得な場面が6回に1回しか無うて、誰も交代せん。
       半分にすると4回に1回は交代が正解になる。「引くか、押すか」が読み合いになるのはこのへんから */
    holdTaken: 0.5, switchTaken: 0.5,

    /* 号令 */
    shout: { blast: 0.35, dodge: 0.35, guard: 0.40, endureHp: 0.20 },

    /* 範囲技（当たる敵が 1体・2体・3体の時の倍率）・連携。
       四つ巴は3体に当たる。0.75 のままやと1発で2.25人前になって、「じしん」を持っとる子の勝率が倍になった */
    spread: [1, 0.75, 0.55], combo: 1.20,

    /* 補助技 */
    supportMul: 1.8, supportTurnSec: 5, supportTurnMin: 2, supportTurnMax: 4,

    /* 状態 */
    burn:   { turns: 4, tick: 0.06, dealt: 0.90 },
    poison: { turns: 4, tick: 0.08 },
    toxic:  { turns: 4, tick: 0.05 },    // 5% → 10% → 15% → 20%
    para:   { turns: 3, spd: 0.5, stop: 0.15 },

    /* クォーター */
    quarterTurns: 3,
    quarterBonus: [[4, 1.0], [6, 1.10], [Infinity, 1.25]],   // [そのQまで, 倍率]
    judgeAfter: 8,                                            // 8Q終わったら判定

    /* 所持コスト：試合に出す1体につき。開発計画18章の「6体で150」と同じ割合。
       50 にしとった時は、300試合やって1回もコストで決まらんかった（上の帯がただの飾りになっとった）。
       25 やと半分がコストで決まって、強い子ばかりの組と安い子の組が五分になる。
       強い組は「2体たおれたら終わり」、安い組は「3体とも使える」。18章の芯（強い側は守り・弱い側は攻め）がこれで出る */
    ownPerMon: 25, ownMaxMul: 2,

    /* 入力できる数値の範囲（人から届いた個体を丸めるときに使う） */
    powerMax: 84, castMax: 1.2, cooldownMax: 12
  };

  const SIDE = [
    { id: 0, jp: '赤', col: '#ff5a4a', dark: '#8c1f1a', soft: '#ffd0c8' },
    { id: 1, jp: '青', col: '#4a9cff', dark: '#1a4a8c', soft: '#c8e0ff' },
    { id: 2, jp: '緑', col: '#4fd06a', dark: '#1c6a30', soft: '#ccf5d4' },
    { id: 3, jp: '黄', col: '#ffc83a', dark: '#86600c', soft: '#fff0c4' }
  ];

  const STAT = ['atk', 'def', 'hp', 'spd', 'eva', 'int'];
  const STAT_JP = { atk: '攻撃', def: '防御', hp: '体力', spd: '素早さ', eva: '回避', int: '賢さ' };
  const PER = ['aggr', 'caut', 'loyal', 'self'];
  const PER_JP = { aggr: '好戦', caut: '慎重', loyal: '忠実', self: '自己保存' };

  const RANGE_JP = { melee: '近接', ranged: '遠距離', remote: '遠隔', support: '補助' };
  const RANGE_ICON = { melee: '近', ranged: '遠', remote: '隔', support: '補' };
  const RANGE_COL = { melee: '#ff7a4a', ranged: '#4ab4ff', remote: '#b07aff', support: '#5ad08a' };
  /* 三すくみ：キーが勝つ相手 */
  const BEATS = { melee: 'remote', remote: 'ranged', ranged: 'melee' };

  const SHOUT = {
    blast: { id: 'blast', label: '今だ！',     note: 'このターンの威力が上がる',                       col: '#ff7a2a' },
    dodge: { id: 'dodge', label: 'かわせ！',   note: 'このターン避けやすくなる',                       col: '#4ac8ff' },
    guard: { id: 'guard', label: 'ふんばれ！', note: '受けるダメージが減る。倒れる一撃を耐えることも', col: '#ffd23a' }
  };

  /* 育て方。同じ四皇モンでも、速さに振った子と硬さに振った子は別物になる。相手には**絶対に見せん**
     （動く順番や受けた痛さから見ぬくのが、このゲームの読み合い）。
     レベル上げやのうて、いつでもただで選び直せる一押しにしとる（掟7：プレイヤーの時間を奪わん）。
     コストは育てる前の能力で数える。コストは相手に見えるけん、そこから育て方がバレたら意味がない。

     数字は「全員にそれを付けた側の勝率が、何も付けん側と五分になる」ように測って決めた。
     組み合わせにも意味がある：遅い子は豪腕かタフ、軽い一発は速攻か鉄壁。1つ分かると、もう1つが読める */
  const STYLES = [
    { k: '',       label: 'そのまま', note: 'その子がもともと持っている能力のまま',               d: {} },
    { k: 'swift',  label: '速攻',     note: '先に動いてペースをにぎる。一発は軽い',         d: { spd: 20, atk: -14 } },
    { k: 'power',  label: '豪腕',     note: '一発が重い。そのぶん先に動かれやすい',         d: { atk: 16, spd: -15 } },
    { k: 'tough',  label: 'タフ',     note: 'なかなか倒れない。動きはおそい',               d: { hp: 16, spd: -15 } },
    { k: 'wall',   label: '鉄壁',     note: 'かたい。押しきる力は落ちる',                   d: { def: 22, atk: -12 } },
    { k: 'nimble', label: '身軽',     note: 'ひらりとかわす。当たると痛い',                 d: { eva: 25, def: -10 } },
    { k: 'sharp',  label: '切れ者',   note: '読み勝った時に大きく伸びる。号令は聞きにくい', d: { int: 25, eva: -10 } }
  ];

  const STATUS = {
    burn:   { jp: 'やけど',   icon: '火', col: '#ff6a2a', note: '毎ターン体力が減り、与えるダメージが1割下がる' },
    poison: { jp: 'どく',     icon: '毒', col: '#b45ad8', note: '毎ターン体力が減る' },
    toxic:  { jp: 'もうどく', icon: '猛', col: '#8a2ac0', note: '毎ターン減る量が増えていく' },
    para:   { jp: 'しびれ',   icon: '痺', col: '#ffd22a', note: '素早さが半分。たまに動けない' }
  };

  const CPU_JP = ['よわい', 'ふつう', 'つよい', '鬼'];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  return { FORMATS, RULE, SIDE, STAT, STAT_JP, PER, PER_JP, RANGE_JP, RANGE_ICON, RANGE_COL, BEATS, SHOUT, STATUS, STYLES, CPU_JP, clamp };
})();

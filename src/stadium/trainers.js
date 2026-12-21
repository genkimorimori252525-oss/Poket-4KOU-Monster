/* ============================================================
   四皇スタジアム：四皇チャレンジの相手（docs/設計_四皇スタジアム.md §5.10）

   予選3人 → 東・西・南・北の四皇 → 王者 の8戦。データと、データだけで決まる関数しか置かん
   （画面・時計・保存に触らんけん Node でも動く。勝率は Node で測って並べてある）。

   - レベル上げは無い（掟7・禁止事項18）。勝てば次が開いて、印が付くだけ
   - 切り札はにーくらの保存個体。居らん時（別の開き方・消した等）は art のレンタルが代わる
   - 能力を裏で盛ったりはせん。強さの違いは、CPUの段と、顔ぶれと、技の選び方だけで付ける
   ============================================================ */
const StTrainers = (() => {

  /* team の1体: {key:'baked:名前', art:代わりのレンタル, moves?} か {art:レンタル, moves?}。moves は技棚の名前（省くとその子の素の技）。
     trick = 得意技。相手の技は使うまで見えん決まりやけん、「うわさ」として先に1つだけ教えて、読み合いのとっかかりにする。
     どの分類で撃ち勝てるかは書かん（技データから画面が出す。書くと、技を直した時に嘘になる） */
  const LIST = [
    { id: 'q1', stage: '予選', title: '予選 一回戦', name: '二度寝の牧場主', mark: '一', col: '#9ed36a',
      fmt: 'single', level: 0, scenery: 'field', seed: 11, trick: 'はかいこうせん',
      habit: 'のんびり屋。大技が出るのを、ひたすら待っている', rumor: '寝言で「はかいこうせん」と言っていた', tip: '大技のあとは、しばらく動けない技がふえる。そこで一気に攻めよう',
      team: [{ art: 'r18' }, { art: 'r03' }, { art: 'r12' }],
      lines: {
        start: 'ふぁ〜……。あれ、もう試合？',
        ace: 'むにゃ……。最後の1体、起こすね',
        win: '勝っちゃった。じゃあ、三度寝してくる',
        lose: '負けたけど、いい夢が見られたよ' } },

    { id: 'q2', stage: '予選', title: '予選 二回戦', name: '真夜中の屋台番', mark: '二', col: '#ffb45a',
      fmt: 'single', level: 1, scenery: 'night', seed: 22, trick: 'どくどく',
      habit: 'ひらりとかわしながら、じわじわ体力をけずる', rumor: '隠し味は「どくどく」らしい', tip: 'もうどくは長引くほど痛くなる。のんびりせずに決めよう',
      team: [{ art: 'r05', moves: ['サイコキネシス', 'ストーンエッジ', 'どくどく', 'おにび'] }, { art: 'r08', moves: ['どくどく', 'だいちのちから', 'サイコキネシス', 'ヘドロばくだん'] }, { art: 'r12', moves: ['どくどく', 'ミサイルばり', 'ムーンフォース', 'エアスラッシュ'] }],
      lines: {
        start: 'へい、らっしゃい！ 今夜のおすすめは「敗北」だよ！',
        ace: 'ラストオーダーだ！ 腹いっぱい食っていきな！',
        win: '毎度あり！ またのご来店を！',
        lose: 'ごちそうさま……は、こっちのセリフか' } },

    { id: 'q3', stage: '予選', title: '予選 決勝', name: '猫の手も借りたい監督', mark: '三', col: '#ffe14a',
      fmt: 'double', level: 1, scenery: 'stadium', seed: 33, trick: 'いわなだれ',
      habit: '2体ならべて、まとめて当たる技を連発', rumor: '現場の全員が「いわなだれ」を使えるらしい', tip: 'はじめてのダブル。同じ相手を、2体がちがう分類の技でねらうと「連携」で威力が上がる',
      team: [{ art: 'r09', moves: ['メタルクロー', 'いわなだれ', '１００万ボルト', 'ドリルライナー'] }, { art: 'r10', moves: ['いわなだれ', 'メタルクロー', 'つららばり', 'シザークロス'] }, { art: 'r03', moves: ['いわなだれ', 'だいちのちから', 'じしん', 'ヘドロばくだん'] }, { art: 'r06', moves: ['いわなだれ', 'でんこうせっか', 'すなかけ', 'ドリルライナー'] }],
      lines: {
        start: 'ヘルメットはかぶったか？ 今から荒れるぞ！',
        ace: '残業だ！ こいつで現場を終わらせる！',
        win: '本日の作業、無事に終了！',
        lose: 'いい仕事するじゃねえか……。うちで働かない？' } },

    { id: 'east', stage: '四皇', title: '東の皇', name: 'あしたを見てきた竜使い', mark: '東', col: '#4fc8ff',
      fmt: 'single', level: 2, scenery: 'sea', seed: 44, trick: 'みらいよち',
      habit: '先の先まで読んでいて、忘れたころに攻撃が降ってくる', rumor: 'きみの2ターン後を、もう「みらいよち」で狙っている', tip: '降ってくる場所に、体力のある子を立たせておこう',
      team: [{ art: 'r02', moves: ['みらいよち', 'エアスラッシュ', 'でんこうせっか', 'トライアタック'] }, { art: 'r19', moves: ['みらいよち', 'うずしお', '２ボルト', 'エレキボール'] }, { key: 'baked:パルキア', art: 'r01' }],
      lines: {
        start: '知っているよ。きみは今日、いい顔で負ける',
        ace: 'ここから先は、まだ見ていない。……いくぞ！',
        win: 'ほら、見たとおりだ。……いい顔だよ',
        lose: 'この未来は、見逃していたな……。まぶしいわけだ' } },

    { id: 'west', stage: '四皇', title: '西の皇', name: '夕陽の早撃ち', mark: '西', col: '#ff9d4a',
      fmt: 'double', level: 2, scenery: 'field', seed: 55, trick: 'でんこうせっか',
      habit: 'とにかく先に撃つ。気づいた時には、もう当たっている', rumor: '全員が「でんこうせっか」を抜けるらしい', tip: '先に撃たれても、あわてない。分類で勝っていれば、威力では負けない',
      team: [{ art: 'r06', moves: ['でんこうせっか', 'ブラックショット', 'ブラックキック', 'トライアタック'] }, { art: 'r13', moves: ['でんこうせっか', 'すなかけ', 'シャドーボール', 'ブラックキック'] }, { art: 'r12', moves: ['でんこうせっか', 'ムーンフォース', 'エアスラッシュ', 'ミサイルばり'] }, { key: 'baked:ロッツォ', art: 'r01' }],
      lines: {
        start: 'この町に、早撃ちは2人もいらないぜ',
        ace: '最後の1発ってのは、外したことがねえんだ',
        win: '遅い。あくびが3回できたぜ',
        lose: '抜く前に負けてた……。カッコつけすぎたか' } },

    { id: 'south', stage: '四皇', title: '南の皇', name: '真夏の大噴火', mark: '南', col: '#ff5f4a',
      fmt: 'single', level: 2, scenery: 'volcano', seed: 66, trick: 'ソーラービーム',
      habit: '守りは考えない。火力だけで押し切ってくる', rumor: '全員が「ソーラービーム」で日焼けしているらしい', tip: '構えはおそい。撃たれる前に、先にけずってしまおう',
      team: [{ art: 'r17', moves: ['ひのこ', 'おにび', 'ソーラービーム', 'はかいこうせん'] }, { art: 'r15', moves: ['タネマシンガン', 'ソーラービーム', 'はっぱカッター', 'りゅうのまい'] }, { key: 'baked:バゼルギウス', art: 'r20', moves: ['c:shakunetsu', '爆撃', 'ソーラービーム', 'はかいこうせん'] }],
      lines: {
        start: '暑いか？ まだ始まってもいないぞ！',
        ace: '冷房は切った！ 最後まで汗かいていけ！',
        win: '燃えた燃えた！ かき氷おごってやる！',
        lose: 'ふう……。ひさしぶりに、涼しい風が吹いたな' } },

    { id: 'north', stage: '四皇', title: '北の皇', name: '氷上の大横綱', mark: '北', col: '#a9c4ff',
      fmt: 'double', level: 2, scenery: 'snow', seed: 77, trick: 'すなかけ',
      habit: 'どっしり受けて、足をとめてから投げとばす', rumor: '清めの塩だと言って「すなかけ」をまいてくる', tip: '塩をまかれた子は、よけにくくなる。引っこめると元に戻る',
      team: [{ art: 'r14', moves: ['すなかけ', 'ビック尻ドロップ', 'アクアジェット', 'ブラックパンチ'] }, { art: 'r10', moves: ['つららばり', 'すなかけ', 'シザークロス', 'メタルクロー'] }, { art: 'r12', moves: ['つららばり', 'すなかけ', 'サイコキネシス', 'ミサイルばり'] }, { key: 'baked:ちんすけ', art: 'r04', moves: ['c:Punch', 'ミサイルばり', 'きあいだま', 'ビック尻ドロップ'] }],
      lines: {
        start: 'まずは塩をまく。……食べるでないぞ',
        ace: '千秋楽じゃ。どすこいの本気、見せてやる！',
        win: 'ごっつぁんです！ ちゃんこ、食べてく？',
        lose: '土俵の外は……冷たいのう……' } },

    { id: 'champ', stage: '王者', title: '王者', name: '玉座で待つ者', mark: '王', col: '#ffd35a',
      fmt: 'double', level: 3, scenery: 'space', seed: 88, boss: true, trick: 'りゅうのまい',
      habit: '読みの深さは別格。同じ手は二度と通じない', rumor: '四皇の得意技を、ぜんぶ使えるらしい。……1つだけ、だれも知らない技も', tip: '撃ってきた技と、その休みを覚えておく。次の手は、そこから読める',
      team: [{ art: 'r02' }, { art: 'r20' }, { art: 'r19' }, { art: 'r11' }, { art: 'r05' }, { key: 'baked:かまきり', art: 'r12' }],
      lines: {
        start: '遅かったな。玉座は冷えるんだ、早く来い',
        ace: '王冠の重さ、教えてやる！',
        win: '楽しかったぞ。……え、もう帰るのか？',
        lose: 'この王冠、やるよ。……大きいから、詰め物しろ' } }
  ];

  const ids = new Map(LIST.map((t, i) => [t.id, i]));
  const byId = id => (ids.has(id) ? LIST[ids.get(id)] : null);

  /* ---------- 進みぐあい（clear は {id: 勝った回数}） ---------- */
  const won = (clear, t) => !!(clear && clear[t.id] > 0);
  /* 1つ前に勝っとったら開く。順番を後で入れかえても、もう勝った相手が閉じることは無い */
  const isOpen = (clear, t) => { const i = ids.get(t.id); return i === 0 || won(clear, t) || won(clear, LIST[i - 1]); };
  function progress(clear) {
    const done = LIST.filter(t => won(clear, t)).length, next = LIST.find(t => !won(clear, t) && isOpen(clear, t)) || null;
    return { done, all: LIST.length, next, complete: done === LIST.length };
  }

  /* ---------- 手持ち ---------- */
  const lib = a => (a || []).map(n => (/^[lbc]:/.test(n) ? n : 'l:' + n));
  const nameIn = key => String(key).replace(/^[a-z]+:/, '');

  /* list=[{key,src,name,raw}]（図鑑）、build({key,moves})→試合用データ|null。
     名前でも探すんは、制作ツールに同じ名前の子が居ると、図鑑が焼き込みのほうを隠すけん */
  function pick(m, list, build, used) {
    const { key, art, moves, ...more } = m;                                // more は編成の1枠にそのまま渡す（ここが知らん決まりが増えても落とさん）
    const lend = a => a && list.find(x => x.src === 'rental' && x.raw && (x.raw.art === a || x.raw.id === a));
    const star = key ? [list.find(x => x.key === key), list.find(x => x.src !== 'rental' && x.name === nameIn(key))] : [lend(art)];
    /* 誰も居らん時の最後の頼みまで並べとく。試合だけは必ず成り立たせる */
    for (const x of star.concat(lend(art), list.filter(x => x.src === 'rental'), list)) {
      if (!x || used.has(x.key)) continue;
      /* 技の指定は、頼んだ子が来た時だけ。切り札の代わりに来たレンタルへ「その子の自作技」を頼んでも持っとらん */
      const d = build({ ...more, key: x.key, moves: star.includes(x) ? lib(moves) : [] });
      if (d) { used.add(x.key); return d; }
    }
    return null;
  }
  function team(t, list, build) {
    const used = new Set();
    return t.team.map(m => pick(m, list, build, used)).filter(Boolean);
  }

  /* 試合の形。画面も勝率の測定も、必ずここを通す（別々に組むと、測った強さと遊ぶ強さがずれる） */
  function match(t, o) {
    return {
      fmt: t.fmt, seed: o.seed >>> 0 || 1, rule: { cost: true },
      sides: [
        { name: o.name || 'あなた', seats: [{ name: o.name || 'あなた', cpu: o.cpu == null ? null : o.cpu, mons: o.mons }] },
        { name: t.title, seats: [{ name: t.name, cpu: t.level, mons: o.foe }] }
      ]
    };
  }

  return { LIST, byId, isOpen, won, progress, team, match };
})();

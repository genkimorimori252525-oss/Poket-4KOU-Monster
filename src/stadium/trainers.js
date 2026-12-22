/* ============================================================
   四皇スタジアム：四皇チャレンジの相手（docs/設計_四皇スタジアム.md §5.10）

   予選3人 → 東・西・南・北の四皇 → 王者 の8戦。データと、データだけで決まる関数しか置かん
   （画面・時計・保存に触らんけん Node でも動く）。
   並びは Node で測った勝率で決めとる。見せ合いでちゃんと選ぶ人と、いつもの順で出す人では
   勝率がまるで違うけん、**どちらの遊び方でも**奥へ行くほど下がるように組んである

   - レベル上げは無い（掟7・禁止事項18）。勝てば次が開いて、印が付くだけ
   - 切り札はにーくらの保存個体。居らん時（別の開き方・消した等）は art のレンタルが代わる
   - 能力を裏で盛ったりはせん。強さの違いは、CPUの段と、顔ぶれと、技の選び方だけで付ける
   ============================================================ */
const StTrainers = (() => {

  /* team の1体: {key:'baked:名前', art:代わりのレンタル, moves?} か {art:レンタル, moves?}。moves は技棚の名前（省くとその子の素の技）。
     team の並びは、出してくる順（切り札が最後）。この順で勝率を測っとるけん、画面の側も必ずこの順で出す。
     lines.meet は見せ合いの時のひとこと。trick = 得意技（王者だけは四皇の4つ）。相手の技は使うまで見えん決まりやけん、「うわさ」として先に1つだけ教えて、読み合いのとっかかりにする。
     どの分類で撃ち勝てるかは書かん（技データから画面が出す。書くと、技を直した時に嘘になる） */
  const LIST = [
    { id: 'q1', stage: '予選', title: '予選 一回戦', name: '二度寝の牧場主', mark: '一', col: '#9ed36a',
      fmt: 'single', level: 0, scenery: 'field', seed: 11, trick: 'はかいこうせん',
      habit: 'のんびり屋。大技が出るのを、ひたすら待っている', rumor: '寝言で「はかいこうせん」と言っていた', tip: '大技は、いちど撃つとしばらく休みになる。そのすきに一気に攻めよう',
      team: [
        { art: 'r18' },
        { art: 'r03', moves: ['はかいこうせん', 'アクアジェット', 'どくどく', 'すなかけ'] },
        { art: 'r12', moves: ['はかいこうせん', 'ミサイルばり', 'すなかけ', 'エアスラッシュ'] }],
      lines: {
        meet: '全員つれてきたよ。……みんな寝てるけど',
        start: 'ふぁ〜……。あれ、もう試合？',
        ace: 'むにゃ……。最後の1体、起こすね',
        win: '勝っちゃった。じゃあ、三度寝してくる',
        lose: '負けたけど、いい夢が見られたよ' } },

    { id: 'q2', stage: '予選', title: '予選 二回戦', name: '真夜中の屋台番', mark: '二', col: '#ffb45a',
      fmt: 'single', level: 1, scenery: 'night', seed: 22, trick: 'どくどく',
      habit: 'ひらりとかわしながら、じわじわ体力をけずる', rumor: '隠し味は「どくどく」らしい', tip: 'もうどくは長引くほど痛くなる。いちど引っこめると、痛さは最初に戻る',
      team: [
        { art: 'r05', style: 'nimble', moves: ['どくどく', 'おにび', 'マジカルシャイン', 'すなかけ'] },
        { art: 'r08', style: 'nimble', moves: ['どくどく', 'すなかけ', 'はっぱカッター', 'シャドーボール'] },
        { art: 'r12', style: 'nimble', moves: ['どくどく', 'ミサイルばり', 'サイコカッター', 'エアスラッシュ'] }],
      lines: {
        meet: 'ネタは全部ならべた！ さあ、どいつで勝負する？',
        start: 'へい、らっしゃい！ 今夜のおすすめは「敗北」だよ！',
        ace: 'ラストオーダーだ！ 腹いっぱい食っていきな！',
        win: '毎度あり！ またのご来店を！',
        lose: 'ごちそうさま……は、こっちのセリフか' } },

    { id: 'q3', stage: '予選', title: '予選 決勝', name: '猫の手も借りたい監督', mark: '三', col: '#ffe14a',
      fmt: 'double', level: 1, scenery: 'stadium', seed: 33, trick: 'いわなだれ',
      habit: '足をとめておいて、2体まとめて当たる技を落としてくる', rumor: 'あの現場では、しょっちゅう「いわなだれ」が起きるらしい', tip: 'はじめてのダブル。同じ相手を、2体がちがう分類の技でねらうと「連携」で威力が上がる',
      team: [
        { art: 'r06', style: 'swift', moves: ['すなかけ', 'でんこうせっか', 'ブラックキック', 'ドリルライナー'] },
        { art: 'r10', moves: ['いわなだれ', 'すなかけ', 'つららばり', '斎藤尻隠れ'] },
        { art: 'r18', moves: ['いわなだれ', 'サイコキネシス', '２ボルト', 'すなかけ'] },
        { art: 'r09', style: 'wall', moves: ['いわなだれ', 'メタルクロー', '１００万ボルト', 'トライアタック'] }],
      lines: {
        meet: 'うちは全員フル出勤だ！ そっちの人手は足りてるか？',
        start: 'ヘルメットはかぶったか？ 今から荒れるぞ！',
        ace: '残業だ！ こいつで現場を終わらせる！',
        win: '本日の作業、無事に終了！',
        lose: 'いい仕事するじゃねえか……。うちで働かない？' } },

    { id: 'east', stage: '四皇', title: '東の皇', name: 'あしたを見てきた竜使い', mark: '東', col: '#4fc8ff',
      fmt: 'single', level: 2, scenery: 'sea', seed: 44, trick: 'みらいよち',
      habit: '先の先まで読んでいて、忘れたころに攻撃が降ってくる', rumor: 'きみの2ターン後を、もう「みらいよち」で狙っている', tip: '降ってくるターンに「間をとる」と、痛さがぐっと減る',
      team: [
        { art: 'r19', style: 'sharp', moves: ['みらいよち', '10まんボルト', 'うずしお', 'サイコカッター'] },
        { art: 'r01', style: 'sharp', moves: ['みらいよち', 'ひのこ', 'エアスラッシュ', 'でんこうせっか'] },
        { key: 'baked:パルキア', art: 'r11', style: 'swift' }],
      lines: {
        meet: 'きみがだれを選ぶかも、もう見てきたよ',
        start: '知っているよ。きみは今日、いい顔で負ける',
        ace: 'ここから先は、まだ見ていない。……いくぞ！',
        win: 'ほら、見たとおりだ。……いい顔だよ',
        lose: 'この未来は、見逃していたな……。まぶしいわけだ' } },

    { id: 'west', stage: '四皇', title: '西の皇', name: '夕陽の早撃ち', mark: '西', col: '#ff9d4a',
      fmt: 'double', level: 2, scenery: 'field', seed: 55, trick: 'でんこうせっか',
      habit: 'とにかく先に撃つ。気づいた時には、もう当たっている', rumor: '全員が「でんこうせっか」を抜けるらしい', tip: '先に撃たれても、あわてない。分類で勝っていれば、威力では負けない',
      team: [
        { art: 'r06', style: 'power', moves: ['でんこうせっか', 'つじぎり', 'いわなだれ', 'トライアタック'] },
        { art: 'r13', style: 'swift', moves: ['でんこうせっか', 'ブラックキック', 'シャドーボール', 'つばめがえし'] },
        { art: 'r15', style: 'swift', moves: ['でんこうせっか', 'インファイト', 'ストーンエッジ', 'かみなりパンチ'] },
        { key: 'baked:ロッツォ', art: 'r01', style: 'power' }],
      lines: {
        meet: '早く選びな。日が沈んじまうぜ',
        start: 'この町に、早撃ちは2人もいらないぜ',
        ace: '最後の1発ってのは、外したことがねえんだ',
        win: '遅い。あくびが3回できたぜ',
        lose: '抜く前に負けてた……。カッコつけすぎたか' } },

    { id: 'south', stage: '四皇', title: '南の皇', name: '真夏の大噴火', mark: '南', col: '#ff5f4a',
      fmt: 'single', level: 2, scenery: 'volcano', seed: 66, trick: 'ソーラービーム',
      habit: '守りは考えない。火力だけで押し切ってくる。夏の虫まで燃えている', rumor: '全員が「ソーラービーム」で日焼けしているらしい', tip: '休みが明けるターンを数えておこう。そこで「間をとる」か、交代で受ける',
      team: [
        { art: 'r12', style: 'nimble', moves: ['ソーラービーム', 'ひのこ', 'エアスラッシュ', 'かえんほうしゃ'] },
        { art: 'r17', style: 'power', moves: ['ソーラービーム', 'かえんほうしゃ', 'だいもんじ', 'シャドーボール'] },
        { key: 'baked:バゼルギウス', art: 'r15' }],
      lines: {
        meet: '迷うな！ いちばん熱いやつを出せ！',
        start: '暑いか？ まだ始まってもいないぞ！',
        ace: '冷房は切った！ 最後まで汗かいていけ！',
        win: '燃えた燃えた！ かき氷おごってやる！',
        lose: 'ふう……。ひさしぶりに、涼しい風が吹いたな' } },

    { id: 'north', stage: '四皇', title: '北の皇', name: '氷上の大横綱', mark: '北', col: '#a9c4ff',
      fmt: 'double', level: 2, scenery: 'snow', seed: 77, trick: 'すなかけ',
      habit: 'どっしり受けて、足をとめてから投げとばす', rumor: '清めの塩だと言って「すなかけ」をまいてくる', tip: '塩をまかれた子は、よけにくくなる。引っこめると元に戻る',
      team: [
        { art: 'r10', style: 'wall', moves: ['すなかけ', 'つららばり', 'シザークロス', '斎藤尻隠れ'] },
        { art: 'r14', style: 'tough', moves: ['すなかけ', 'ビック尻ドロップ', 'アクアジェット', 'ブラックパンチ'] },
        { art: 'r12', style: 'tough', moves: ['すなかけ', 'つららばり', 'エアスラッシュ', 'ミサイルばり'] },
        { key: 'baked:ちんすけ', art: 'r04', style: 'wall' }],
      lines: {
        meet: '土俵に上がるのは、だれじゃ？',
        start: 'まずは塩をまく。……食べるでないぞ',
        ace: '千秋楽じゃ。どすこいの本気、見せてやる！',
        win: 'ごっつぁんです！ ちゃんこ、食べてく？',
        lose: '土俵の外は……冷たいのう……' } },

    { id: 'champ', stage: '王者', title: '王者', name: '玉座で待つ者', mark: '王', col: '#ffd35a',
      fmt: 'double', level: 3, scenery: 'space', seed: 88, boss: true, trick: ['みらいよち', 'でんこうせっか', 'ソーラービーム', 'すなかけ'],
      habit: '読みの深さは別格。同じ手は二度と通じない', rumor: '四皇の得意技を、ぜんぶ使えるらしい。……1つだけ、だれも知らない技も', tip: '撃ってきた技と、その休みを覚えておく。次の手は、そこから読める',
      team: [
        { art: 'r02', style: 'sharp', moves: ['みらいよち', 'エアスラッシュ', 'でんこうせっか', '10まんボルト'] },
        { art: 'r20', style: 'tough', moves: ['りゅうのまい', 'シザークロス', 'メタルクロー', 'ミサイルばり'] },
        { art: 'r19', style: 'sharp', moves: ['ソーラービーム', 'うずしお', '10まんボルト', 'エレキボール'] },
        { art: 'r11', style: 'tough', moves: ['げきりん', 'つばめがえし', 'だいちのちから', 'ミサイルばり'] },
        { art: 'r05', style: 'nimble', moves: ['すなかけ', 'おにび', 'サイコカッター', 'マジカルシャイン'] },
        { key: 'baked:かまきり', art: 'r12', style: 'swift' }],
      lines: {
        meet: '全員で来い。茶なら、人数分わかしてある',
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

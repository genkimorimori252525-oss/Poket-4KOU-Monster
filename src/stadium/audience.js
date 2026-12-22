/* ============================================================
   四皇スタジアム：ひとりの時の客席（StAudience）

   誰も見とらん試合ほど寂しいもんはない。ひとりで遊んどっても、客席に人がおるように見せる。
   **言葉はここには1つも書かん。** data/comments/*.txt に1万件あまりあって、build.js が ST_COMMENTS へ焼き込む。
   ここが決めるのは「いま何が起きたか（場面）」「何人が打つか」「いつ打つか」だけ。

   守っとること
   - **短い声が先、うまい一言はあと。** 本物の弾幕は「うおお」「え」「つっよ」が3割で、気の利いた一言はその中に混ざるけん光る。
     見せ場では短い声（snap.*）がいっぺんに重なって（_burst）、考えとる間は会話がぽつぽつ流れる
   - **長い言葉は、その場面でしか打たんものを使う。** 細かい場面（この技・この子・読み勝ち3連続）から順に重みを付けて、
     どこでも使える声（any.*）は1割ほど。ここが逆転すると、何を見ても同じことしか言わん客席になる
   - **見えとるものだけで喋る。** 相手の能力や未公開の技は view に入っとらん。客席がうっかり教えたら駆け引きが壊れる
   - **嘘をつかん・先ばらしをせん。** 渡される view は「この1回ぶんが全部終わった後」の姿。そのまま読むと、まだ画面に出とらん
     結末を客席が喋ってしまう。体力も場の顔ぶれも出来事から自分で数えて（this.mem.b）、view とは区切りでだけ合わせる
   - **同じ言葉を続けて出さん。** 場面ごとに山札を切っといて、1周するまで同じ札は出てこん
   - 打つのには時間がかかる。長い言葉ほど遅れて出る（これが無いと機械に見える）

   乱数は試合の種から作る自分専用のもの。戦闘の抽選（state.rng）には触らん。
   ============================================================ */
const StAudience = (() => {
  const { SIDE, STAT_JP, RANGE_JP, FORMATS, RULE } = StCfg;

  const COLS = ['#ff0000', '#ff8080', '#ffc000', '#ffff00', '#00ff00', '#00ffff', '#c000ff'];
  const COMMON = 0.12;                                   // どの場面でも使える声を混ぜる割合
  const HEAVY = 42;                                      // これ以上の威力は「大技」と呼ぶ
  const NAME_MAX = 12;                                   // 長すぎる名前は、流れるコメントでは誰も打たん
  const RECENT = 70;                                     // 別の場面にたまたま同じ言葉があっても、これだけの間は出さん
  /* 「孫が〜」「猫が〜」が1分のうちに3回来たら、1人が全部打っとるのがバレる。同じ小道具は、これだけ間をあける */
  const PROP = /孫|猫|犬|ばあ|じい|母|おかん|父|親|妹|弟|ポテチ|ポップコーン|せんべい|唐揚げ|から揚げ|カレー|麺|ラーメン|茶|ごはん|飯|箸|電車|会議|上司|宿題|テスト|風呂|布団|椅子|スマホ|画面|初見|腹筋|正座|隣|となり/g, PROP_GAP = 60;

  /* ---------- 言葉の山札 ----------
     試合をまたいで持ち越す。毎試合切り直すと、よう出る場面（試合開始・交代）で前の試合と同じ言葉に当たる */
  const SRC = typeof ST_COMMENTS === 'undefined' ? {} : ST_COMMENTS;
  const DECK = new Map(), SAID = [], USED = {};
  let drawn = 0;                                         // これまでに引いた札の数（小道具の間をあけるのに使う）
  function deck(key, rng) {
    let d = DECK.get(key);
    if (!d) {
      if (!SRC[key]) return null;
      d = { a: shuffle(SRC[key].split('\n'), rng), i: 0 };
      DECK.set(key, d);
    }
    return d;
  }
  function shuffle(a, rng) { for (let i = a.length - 1; i > 0; i--) { const j = rng.int(0, i), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  const has = key => !!SRC[key];

  /* ---------- 言葉に埋める名札 ---------- */
  const list = a => (Array.isArray(a) ? a : []);
  const plain = s => String(s == null ? '' : s).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();
  /* まだ出てきとらん子は「？？？」で渡ってくる。名前が要る言葉は飛ばす（「？？？いけー！」とは打たん） */
  const short = s => { const t = plain(s); return Array.from(t).length <= NAME_MAX && !/^？+$/.test(t) ? t : ''; };
  /* 名前を決めとらん人を「あなたがんばれ」と呼ばん */
  const person = s => (/^(あなた|きみ|じぶん|自分|相手|あいて|プレイヤー|ゲスト|名無し|ななし|挑戦者|player|guest|cpu|p?\d+$)/i.test(plain(s)) ? '' : short(s));
  const color = i => { const S = SIDE[i]; return !S ? '' : S.jp === '黄' ? '黄色' : S.jp; };     // 「黄がんばれ」とは打たん
  const tidy = v => Object.assign({}, v, { mons: list(v && v.mons), sides: list(v && v.sides), seats: list(v && v.seats) });

  /* 場面の頭文字 → どの気分の声を混ぜるか。'' は混ぜん（始まる前や、しんみりした所に「うますぎる」は変） */
  const MOOD = [
    [/^(join|pick|scene|idle|after|need|chain|echo|turn|train|cost|recall|tick|cure|unbuff|debuff|out|end\.(lose|bosslose|quit|draw|judge|cost))/, ''],
    [/^(end|wave|ko\.(chain|revenge|upset)|begin|quarter|send\.last)/, ['any.hype', 'any.hype', 'any.kao']],
    [/^(ko|last|flow\.turn|clash|shout)/, ['any.hype', 'any.wow', 'any.tense']],
    [/^(endure|sliver|low|flow\.even|need)/, ['any.tense', 'any.tense', 'any.hype']],
    [/^(dodge|hit\.(huge|ohko|big)|speed|move\.first|foresee)/, ['any.wow', 'any.wow', 'any.kao', 'any.hype']],
    [/^send/, ['any.good', 'any.wow', 'any.hype']],       // 写真は本物の友達かもしれん。出てきた所に「わろた」は、姿を笑ったように読める
    [/^(read\.lose|switch\.bad|st\.|flow\.behind)/, ['any.sad', 'any.tense']],      // 負けとる側・読まれた側は笑わん
    [/^(shout\.(ng|dodge\.fail)|para|flinch|recoil|trap)/, ['any.sad', 'any.laugh']],
    [/^(hit\.(tiny|friendly|shallow)|fail|hold|move\.fast)/, ['any.laugh', 'any.kao']],
    [/^(read|switch\.good|hit\.(combo|crit|finish)|cover|heal|buff|flow\.lead)/, ['any.good', 'any.good', 'any.hype']]
  ];
  const moodOf = key => { const m = MOOD.find(x => x[0].test(key)); return m ? m[1] : ['any.good', 'any.wow', 'any.laugh']; };

  /* 場面の頭文字 → 考えるより先に出る短い声の山と、その場面の声のうち何割をそっちへ回すか。無い場面では混ぜん */
  const SNAP = [
    [/^begin/, 'snap.begin', 0.14], [/^(send|mon\.)/, 'snap.send', 0.19],
    [/^move\.first/, 'snap.know', 0.19], [/^move\.(self|foe)/, 'snap.good', 0.12], [/^move\.heavy/, 'snap.heavy', 0.19], [/^move/, 'snap.act', 0.15],
    [/^(speed|train\.fast)/, 'snap.fast', 0.19], [/^train$/, 'snap.know', 0.12], [/^(train\.hard|hit\.(tiny|shallow))/, 'snap.tiny', 0.19], [/^train\.dodge/, 'snap.dodge', 0.12],
    [/^hit\.ohko/, 'snap.ohko', 0.22], [/^(hit\.(huge|big)|train\.heavy)/, 'snap.big', 0.22], [/^hit\.(finish|friendly)/, '', 0], [/^hit/, 'snap.hit', 0.19],
    [/^(read\.lose|switch\.bad)/, 'snap.lost', 0.19], [/^(read|hold\.good|switch\.good)/, 'snap.read', 0.19],
    [/^(dodge|shout\.dodge\.ok)/, 'snap.dodge', 0.22], [/^clash/, 'snap.clash', 0.19], [/^endure/, 'snap.endure', 0.22], [/^(sliver|low|last|cost\.low)/, 'snap.tense', 0.17],
    [/^(shout\.(ng|dodge\.fail)|para|flinch|fail|recoil)/, 'snap.slip', 0.19], [/^shout\.(blast\.hit)/, 'snap.heavy', 0.19], [/^shout\.guard\.ok/, 'snap.good', 0.15], [/^shout\.keep/, '', 0], [/^shout/, 'snap.shout', 0.17],
    [/^(st\.|trap|debuff)/, 'snap.st', 0.19], [/^(buff\.cost|unbuff)/, '', 0], [/^(buff|heal|cure|cover)/, 'snap.good', 0.17],
    [/^flow\.turn/, 'snap.turn', 0.22], [/^(ko\.self)/, '', 0], [/^(ko|out)/, 'snap.ko', 0.19],
    [/^end\.(quit|bosslose|draw|judge)/, '', 0], [/^end\.lose/, 'snap.end', 0.07], [/^end/, 'snap.end', 0.17]
  ];
  const snapOf = (key, calm) => { if (calm) return MURMUR.test(key) ? ['snap.idle', 0.14] : null; const m = SNAP.find(x => x[0].test(key)); return m && m[1] ? [m[1], m[2]] : null; };
  const MURMUR = /^(idle$|idle\.(think|long|advice|low|edge)|need|pick\.(think|long))/;      // 考えとる間の「うーん」

  /* 自分が打ったコメントへの返事。上から順に、最初に当たったもの */
  const ECHO = [
    /* 「下手でごめん」「俺弱い」は悪口やのうて、しょげとる声 */
    ['sad', /(?:俺|私|僕|自分|おれ|わたし|ぼく).{0,6}(?:下手|へた|弱|よわ|ざこ|雑魚|ダメ|だめ)|(?:下手|へた|弱|ざこ|雑魚).{0,6}(?:ごめん|すまん|でも)|^くっ?そ[ぉおっーー〜~！!…]*$|くっ?そ.{0,3}(?:負け|まけ|悔し|くやし)/],
    ['hush', /うるさ|うるせ|黙れ|だまれ|静かに|しずかに|(?:前|画面|試合|文字).{0,6}(?:見え[なん]|みえ[なん]|じゃま|邪魔)|コメ.{0,8}(?:多すぎ|おおすぎ|邪魔|じゃま)/],
    /* 悪口に「それな」と返したら、客席ごと感じが悪うなる */
    ['calm', /死ね|しね[！!]|殺[すせさし]|消えろ|うざ|ウザ|きもい|きもっ|キモ|ブス|デブ|ハゲ|クズ|カス|ゴミ|無能|バカ|ばか(?!り)|馬鹿|アホ|あほ|ざこ|ザコ|雑魚|下手|へたくそ|つまら[んな]|つまんね|くそ|クソ|弱[いすっ]|よっ?わ(?:[いっすｗw！!]|$)|いらな|いらん|要らん|きらい|嫌い|最悪|ふざけ|チート|ずる[いす]|卑怯|しょぼ|ださ[いっ]|ダサ|帰れ(?![なまる])|\b(?:fuck|shit|noob|stupid|idiot|trash|suck)/i],
    ['bye', /お疲れ|おつ(?:かれ|[ー〜~。！!]*$)|(?:^|\s)乙|またね|またな|ばいばい|バイバイ|おやすみ|そろそろ落ち|落ちる(?:わ|ね)|落ちます|寝る(?:わ|ね)|寝ます|^(?:gg|ＧＧ|good ?game|bye)/i],
    ['thanks', /あり(?:がと|がてぇ)|有難|感謝|さんきゅ|サンキュ|あざ[すっまー]|^(?:thx|thanks|thank you)/i],
    ['sorry', /ごめ[んー]|すま[んぬ]|すいません|すみません|申し訳|めんご/],
    ['clap', /[8８]{3,}|拍手|ぱちぱち|パチパチ/],
    ['here', /(?:誰か|だれか|みんな|人).*(?:いる|おる|居る|見て|みて)/],
    ['greet', /こんにち|こんばん|おはよ|はじめまして|初見|わこつ|よろしく|うぽつ|ただいま|きたよ|来たよ|やっほ|ヤッホ|どうも|おひさ|^(?:hello|hi|hey)\b/i],
    /* 「負けるな」「負けたくない」は、しょげとるんやのうて気合い */
    ['cheer', /負け(?:る?な(?!い)|ない|たくな|てない|てたま|られ)|まけ(?:る?な|ない|たくな|られ)/],
    ['huh', /^(?:[えあおんはへう]|まじ|マジ|まじか|マジか|まじで|マジで|うそ|嘘|ほんと|ほんま|なんと|おい|ちょ)[っッぇぁぉーｰ〜~！!？?…。、 ]*$|^[！!？?…。・、.\s]+$/],
    ['ask', /[?？]\s*$|(?:なに|何|どう|どこ|いつ|なんで|教えて|おしえて)(?:[かなの]*)$|(?:かな[あぁー]?|だろう?|でしょう?)$|(?:どの|どれ|どっち|どう|何|なに|誰|だれ).{0,14}(?:思う|いい|べき|すれば|の$)/],
    ['cheer', /当た[れっ]|外れろ|はずれろ|当たるな|倒れろ|決まれ|しびれろ/],
    ['brag', /勝った|かった[！!]|俺つよ|つよい俺|余裕(?!が?な)|楽勝|天才|見たか|どや|ドヤ|計算どおり|計画どおり|読みどおり|完璧/],
    ['sad', /かわいそ|可哀|うまくいか/],
    ['praise', /かっこ|カッコ|かわい|可愛|好き(?!じゃ)|すき(?!じゃ)|最高|感動|えらい|ナイス|推し|やば.{0,4}(?:強|つよ|うま|きれ)|神(?![経様話社])/],      // 「やばい、かっこよすぎ」は悲鳴やのうてほめ言葉
    ['tense', /緊張|ドキドキ|どきどき|ハラハラ|はらはら|手汗|心臓|ふるえ|震え/],
    ['sad', /やば|負け|まけ|つら|辛|くやし|悔し|だめだ|ダメだ|無理|むり|終わった|おわった|こわい|怖|泣|しんど|助けて|死んだ|死ぬか|殺す気か|降参|あきらめ|諦め|さみし|さびし|寂し|ぼっち|友達いな|ミス|やらかし|まちがえ|間違え|読まれ|しまった/],
    ['cheer', /がんば|頑張|いけ|行け|耐え|たえ|ふんば|かわせ|よけ|避け|勝て|勝つ|勝ちたい|たの[むん]|頼む|まだいける|今だ|応援して|倒せ|倒そ|やれ[ー〜！!]|落とせ|攻めろ|守れ/],
    ['praise', /すご|すげ|うま|つよ|強い|神/],
    ['laugh', /(?:ｗ|ww|[^a-z]w|草|笑[)）]?)\s*$|草(?:生え|はえ|原|不可避)|わろ|ワロ|笑[っうえい]|うける|ウケ|^(?:w+$|lol|lmao|haha)/i],
    ['roar', /([ぁ-んァ-ヶーｰ])\1{2}|うお|うぉ|きた[ーぁあっ！!]|キタ|ｷﾀ|やった|よっしゃ|わーい|いえーい|はじまた|始まった|はじまった|開幕|wktk|ktkr/],
    ['life', /腹|おなか|お腹|空いた|ねむ|眠|寒|暑|あつい|トイレ|バイト|仕事|会社|残業|学校|授業|宿題|テスト|課題|レポート|ご飯|ごはん|飯|朝食|昼食|夕食|夜食|食べ|食った|飲み|ラーメン|カレー|コーヒー|お茶|おやつ|風呂|暇|ひま|雨|天気|電車|部活|休み|明日|昨日|今日/],
    ['english', /^(?=.*[a-z]{2})[\x20-\x7e]+$/i],
    ['face', /^[^\p{L}\p{N}]+$/u]
  ];
  /* 悪口の字が入っとるだけで、悪口やないもの。先に抜いてから見る（「ばかうまい」「クソ強い」「ゴミ拾い」） */
  const MILD = /キモかわ\S*|キモ[ノチ]|(?:ばか|バカ|馬鹿|くそ|クソ|あほ|アホ)(?:み?たい?に|ほど)?(?=うま|つよ|強|かっこ|かわ|でか|速|はや|おもろ|面白|勝ち|好き|すき)|バカンス|アホ毛|ゴミ(?:拾|箱|出し|捨|の日)|カス[タミ]|サブスク|デブリ|ハゲ[タワ]|殺す気か|弱点|弱気|死ぬほど/g;
  /* いま書かれた技の名前。誰が持っとるかは見らん（返事から相手の持ち技がもれるけん） */
  const TRICKS = Object.keys(SRC).filter(k => k.startsWith('move.name.')).map(k => k.slice(10)).sort((a, b) => b.length - a.length);

  class StAudience {
    constructor(seed) {
      this.rng = new RNG((seed >>> 0) || 1);
      this.volume = 0.7;                                 // 0〜1。0で黙る
      this.info = {};
      this.count = 0;                                    // この試合で流れたコメントの数（自分の分も足してよい）
      this.people = 0;                                   // 来場の数。最初の出来事で決まって、見せ場のたびに増える
      this._door = new RNG(((seed >>> 0) ^ 0x5d00) || 1); // 言葉の乱数とは分ける。人数のせいで流れる言葉が変わったら、直す時に訳が分からんくなる
      this.load = 0;                                     // 今どれだけ喋っとるか。立てこんどる時に小さい出来事を流すため
      this._bag = [];
      this._next = 1.2; this._calm = 0; this._think = 0; this._over = 0;
      this._forget();
    }

    /* 試合の外の事情。知らんことは渡さんでよい（渡さんかった分は喋らんだけ）
       {kind:'free'|'trial'|'boss'|'king'|'watch'|'replay', level:0〜3, streak:連勝, losing:連敗, first, again, scenery, hour:0〜23, dow:0〜6, me:[席]} */
    setup(o) { this.info = Object.assign({}, this.info, o); return this; }

    /* この試合で見たもの。b＝いま画面に出とる盤（1体ごとの 場に居るか・体力の割合・しびれ・能力変化） */
    _forget() {
      this.mem = {
        b: null, own: {}, gone: {}, turn: 0, q: 1, mid: false,
        used: {}, last: {}, ko: {}, koBy: {}, up: {}, dodge: {}, reads: {}, fast: {}, met: {}, cameOn: {}, swaps: [], worst: {}, told: {},
        lead: 0, dead: 0, act: null, cause: '', end: null
      };
      this._turnStart();
    }
    /* ターンごとに忘れるもの */
    _turnStart() { Object.assign(this.mem, { order: {}, hold: {}, fresh: {}, acted: [], hitBy: {}, kos: [], recalled: {}, wasHit: {} }); }
    /* 盤を view に合わせる。合わせてよいのは、view と画面がそろっとる区切りだけ（ターンの頭・入れ替え待ち・決着・考え中） */
    _sync(view, start) {
      const M = this.mem;
      M.b = view.mons.map(m => (start || !m ? { on: false, hp: 1, dead: false, para: false, buf: {} }
        : { on: m.slot >= 0, hp: m.maxHp > 0 ? m.hp / m.maxHp : 1, dead: !!m.dead, para: !!(m.st && m.st.k === 'para'), buf: Object.assign({}, m.buffs) }));
      for (const s of view.sides) { M.own[s.id] = start ? s.ownMax / RULE.ownMaxMul : s.own; M.gone[s.id] = !start && !!s.out; }
      if (!start) { M.turn = view.turn || M.turn; M.q = view.quarter || M.q; view.mons.forEach((m, i) => { if (m && (m.slot >= 0 || m.dead)) M.met[i] = 1; }); M.dead = M.b.filter(x => x.dead).length; }
    }
    /* 人が集まってくる。強い相手・連勝中・いい時間ほど最初から多くて、盛り上がるほど増える。
       画面の隅に出す数だけの話で、試合には何も起きん */
    _arrive(ev) {
      const I = this.info, r = this._door;
      if (!this.people) {
        const base = { free: 420, trial: 980, boss: 2900, king: 11000, watch: 560, replay: 380 }[I.kind] || 420, late = I.hour >= 19 || I.hour < 2;
        this.people = Math.round(base * (0.75 + r.next() * 0.6) * (1 + (I.level || 0) * 0.2) * (1 + Math.min(10, I.streak || 0) * 0.12) * (late ? 1.25 : 1));
        return;
      }
      const up = { turn: 0.022, faint: 0.075, clash: 0.03, quarter: 0.03, out: 0.05, end: 0.06 }[ev.t];
      if (up) this.people += 1 + Math.round(this.people * up * (0.4 + r.next() * 1.2));
    }
    /* 1試合に1回しか言わんこと */
    _once(k) { const T = this.mem.told; if (T[k]) return false; T[k] = 1; return true; }

    /* 出来事への反応。返すのは [{after:秒, c}]。after は「その出来事が画面に見えた瞬間」から数える */
    react(ev, view) {
      if (!ev || !ev.t) return [];
      this._bag = []; this._calm = 0; this._think = 0;
      /* 観客の不具合で試合を止めるわけにはいかん。黙って握りつぶさず、記録には残す */
      try {
        view = tidy(view);
        if (ev.t === 'begin') this._forget();
        const rest = ev.t === 'turn' || ev.t === 'need' || ev.t === 'end';
        if (rest || !this.mem.b) this._sync(view, ev.t === 'begin');
        this.mem.mid = !rest;
        this._arrive(ev);
        this._hear(ev, view);
      } catch (e) { console.warn('客席が転んだ', ev.t, e); }
      return this._flush(ev.t === 'end' ? 24 : ev.t === 'faint' || ev.t === 'begin' ? 13 : 9);
    }

    /* みんなが考えとる間と、試合が終わった後のおしゃべり。毎コマ呼ぶ。
       演出を流しとる最中は view に null を渡す（興奮だけ冷まして、世間話はせん） */
    tick(dt, view) {
      if (!(dt > 0) || !(this.volume > 0)) return [];
      this.load = Math.max(0, this.load - dt * 1.6);
      if (!view) return [];
      this._think += dt;
      if (view.phase === 'over') this._over += dt;
      if ((this._next -= dt) > 0) return [];
      if (this.mem.mid && this._think < 6) return [];    // 出来事の途中。ここで喋ると、まだ見えとらん結末を言うてしまう
      this._bag = [];
      try { this._sync(tidy(view)); this._next = this._chat(tidy(view)) / (0.35 + 0.65 * Math.min(1, this.volume)); } catch (e) { this._next = 3; console.warn('客席が転んだ', 'tick', e); }
      return this._flush(9);
    }

    /* ひとりの時に自分で打ったコメントへの返事。打っても誰も返さんのが、いちばん寂しい */
    echo(text, view) {
      const s = plain(text);
      this.count++;
      if (!s || !(this.volume > 0)) return [];
      this._bag = [];
      const r = this.rng, on = view ? tidy(view).mons.filter(m => m && m.slot >= 0 && short(m.name)) : [], who = on.find(m => s.includes(m.name)), v = TRICKS.find(x => s.includes(x) && short(x));
      /* 名前の中の字では決めん（「つららばり」の「つら」を、つらいと読まん） */
      const t = [who && who.name, v].reduce((a, x) => (x ? a.split(x).join('　') : a), s), mild = t.replace(MILD, ''), hit = t.trim() ? ECHO.find(e => e[1].test(e[0] === 'calm' ? mild : t)) : null, k = hit && !(hit[0] === 'huh' && (who || v)) ? hit[0] : '';      // 「◯◯！」の残りの「！」を、おどろいた声と読まん
      /* 叱る所・あやまる所・応援は、名前が入っとっても話をそらさん（「◯◯倒せ！」に「◯◯推しです」は変） */
      const firm = /^(calm|hush|thanks|sorry|bye|here|sad|cheer)$/.test(k) && !(who && /やば|こわ|怖/.test(s)) && !(v && k === 'cheer');
      const key = firm ? k : who && (!k || r.next() < 0.6) ? 'mon' : v && (!k || /^(cheer|roar|life|ask)$/.test(k)) ? 'move' : s.length > 30 && k !== 'ask' ? 'long' : k || 'any';
      const n = key === 'ask' || key === 'here' ? 2.6 : key === 'calm' ? 1 : key === 'any' ? 1.3 : 2, K = has('echo.' + key) ? 'echo.' + key : 'echo.any', c = { m: who ? short(who.name) : '', v: v || '' };
      /* どんなに立てこんどっても、ひとりは必ず返す */
      this._say(K, 1, c, { from: 0.5, span: 1.2, sure: true });
      this._say(K, n - 1, c, { from: 0.8, span: 1.6 });
      this._next = Math.max(this._next, 2.2);
      return this._flush(5);
    }

    /* 試合の前の見せ合い（ui_pick.js）。まだ試合の view は無いけん、名前だけもらって喋る。
       stage＝'see'（顔ぶれが並んだ）/ 'think'（選んどる間。毎コマ呼ぶ）/ 'go'（決まった）　o = {foes:[相手の名前], mine:[自分の子の名前], name} */
    lineup(stage, o, dt) {
      if (!(this.volume > 0)) return [];
      const r = this.rng, foes = list(o.foes).map(short), mine = list(o.mine).map(short), any = a => (a.length ? a[r.int(0, a.length - 1)] : ''), c = () => ({ p: person(o.name), t: any(foes), m: any(mine) });
      const about = k => [...foes.map(t => ['pick.foe', k / foes.length, { ...c(), t }]), ...mine.map(m => ['pick.mine', k * 0.7 / mine.length, { ...c(), m }])];
      this._bag = []; this._scene = {};
      if (stage === 'see') { this._think = 0; this._next = 1.6; this._say([['pick.see', 5], ...about(3)], 5, c(), { span: 2.4 }); }
      else if (stage === 'go') this._say('pick.go', 5, c(), { span: 0.8 });
      else {
        this._think += dt;
        if ((this._next -= dt) > 0) return [];
        this._next = r.range(0.9, 2.4) * (this._think > 30 ? 1.7 : 1) / (0.35 + 0.65 * Math.min(1, this.volume));
        if (this._think > 3 && r.next() < 0.13 && this._chain('chain.pick', c(), 0.2)) this._next = 7;
        else this._say([['pick.think', 5], ['pick.see', this._think < 6 ? 2 : 0.5], ['pick.long', this._think > 20 ? 7 : 0], ...about(4)], 1, c(), { sure: true, span: 0.5, calm: true });
      }
      return this._flush(9);
    }

    /* ============================================================
       起きたことを、場面に直す
       ============================================================ */
    _hear(ev, view) {
      const M = this.mem, B = M.b, r = this.rng, mon = id => view.mons[id] || null, two = view.sides.length === 2;
      const say = (k, n, c, o) => this._say(k, n, c, o), who = (id, o) => this._who(view, id, o), on = f => view.mons.filter((m, i) => m && B[i] && B[i].on && (!f || f(m)));
      if (ev.t === 'turn') M.turn = ev.n;
      if (ev.t === 'quarter') M.q = ev.q;
      this._stage(view);

      switch (ev.t) {
        case 'begin': this._begin(view); break;

        case 'send': {
          const m = mon(ev.m), c = who(ev.m), first = ev.why === 'first', back = M.met[ev.m], left = m ? this._alive(view, m.side) : 9;
          B[ev.m] = { on: true, hp: ev.max > 0 ? ev.hp / ev.max : 1, dead: false, para: !!(B[ev.m] && B[ev.m].para), buf: {} };
          M.cameOn[ev.m] = M.turn; M.met[ev.m] = 1; delete M.up[ev.m];
          if (ev.why === 'switch') M.fresh[ev.m] = 1;
          const n = first ? (two && view.sides[0].slots.length < 2 ? 2.2 : 1.1) : ev.why === 'replace' ? 2.2 : 1.8;
          this._burst('snap.send', first ? 0.8 : left === 1 ? 3 : 1, c, 0, 0.7);
          const K = [[first ? 'send.first' : ev.why === 'replace' ? 'send.replace' : 'send.switch', 3]];
          if (m) {
            K.push(['mon.' + m.name, back && !first ? 2 : 6]);
            for (const t of list(m.types)) K.push(['send.type.' + t, 1.2]);
            if (back && ev.why === 'switch') K.push(['send.back', 6]);
          }
          if (left === 1 && !first) { say([['send.last', 6], ['mon.' + (m ? m.name : ''), 1]], n + 1.2, c, { span: 2 }); if (r.next() < 0.3) this._wave('wave.name', 6, c, 1.4); }
          else say(K, n, c, { span: 1.8 });
          /* 2体ならんだ所 */
          if (first && m && on(x => x.side === m.side).length > 1 && this._once('dual' + ev.side)) say('send.dual', 0.8, c, { from: 0.6 });
          break;
        }

        case 'recall': {
          const S = B[ev.m] || {}, quick = M.turn - (M.cameOn[ev.m] || 0) <= 1;
          say([['recall', 3], S.hp < 0.35 ? ['recall.hurt', 7] : null, quick ? ['recall.quick', 5] : null], 1, who(ev.m), { span: 0.9 });
          S.on = false; S.buf = {};
          M.recalled[ev.side] = 1;
          if (M.swaps[M.swaps.length - 1] !== M.turn) M.swaps.push(M.turn);
          if (two && M.recalled[0] && M.recalled[1] && !M.recalled.both) { M.recalled.both = 1; say('switch.both', 2, who(ev.m), { from: 0.5 }); }
          else if (M.swaps.length > 2 && M.swaps[M.swaps.length - 3] >= M.turn - 3 && this._once('many' + Math.floor(M.turn / 4))) say('switch.many', 1.2, who(ev.m), { from: 0.4 });
          break;
        }

        case 'turn': this._turn(ev, view); break;

        case 'quarter':
          say([['quarter', 3], ev.bonus > 1 ? ['quarter.hot', 5] : null, ev.q >= RULE.judgeAfter ? ['quarter.last', 7] : null], ev.bonus > 1 ? 3 : 2, { q: ev.q }, { span: 2 });
          break;

        case 'shout': {
          const c = who(ev.m, { v: '' });
          say('shout.' + ev.k, 2.6, c, { span: 1.1 });
          this._burst('snap.shout', 1.3, c, 0, 0.6);
          if (r.next() < 0.22) this._wave('wave.shout', 5, c, 0.3);
          if (ev.ok === false) say('shout.ng', 3, c, { from: 0.9, span: 1.6 });
          else { M.order[ev.m] = ev.k; say('shout.ok', 0.9, c, { from: 0.8 }); }
          break;
        }

        case 'hold': {
          M.hold[ev.m] = 1;
          const all = on();
          if (two && all.length === 2 && all.every(m => M.hold[m.id])) say('hold.both', 2.4, who(ev.m), { span: 1.6 });
          else say('hold', 1.1, who(ev.m));
          break;
        }

        case 'act': this._act(ev, view); break;
        case 'clash': this._clash(ev, view); break;

        case 'hit': case 'dodge': {                       // みらいよちが届いた時など、技の外で来るもの
          const A = mon(ev.by), v = this._move(A, ev.i);
          if (ev.delayed) say('foresee.hit', 3.4, who(ev.by, { v, t: this._name(mon(ev.m)) }), { span: 1.8 });
          this._result(ev, view, v, null, false);
          break;
        }

        case 'fail': {
          const A = mon(ev.m), c = who(ev.m, { v: this._move(A, ev.i) });
          M.acted.push({ m: ev.m });
          if (ev.why === 'para') say('para.stop', 2, c, { span: 1.6 });
          else if (ev.why === 'flinch') say('flinch', 1.4, { ...this._who(view, ev.m), t: this._name(A), m: this._name(mon(M.act)) });
          else say('fail.target', 1.6, c);
          break;
        }

        case 'foresee': say([['foresee', 5], ['move.name.' + ev.name, 3]], 1.8, who(ev.m, { v: short(ev.name) }), { span: 1.8 }); this._using(ev, view); break;
        case 'cover': if (on(x => view.mons[ev.m] && x.side === view.mons[ev.m].side).length > 1) say([['cover.on', 5]], 1.5, who(ev.m, { v: 'かばう' })); break;      // 守る相手がおらん時は黙る

        case 'buff': {
          const up = ev.d >= 0;
          if (B[ev.m]) B[ev.m].buf[ev.stat] = 1;
          const c = who(ev.m, { st: STAT_JP[ev.stat] || '', v: M.act === ev.m ? this._move(mon(ev.m), this._lastI(ev.m)) : '' });
          if (up) {
            if (ev.ext) break;
            const n = M.up[ev.m] = (M.up[ev.m] || 0) + 1;
            say([['buff.' + ev.stat, 4], n > 1 ? ['buff.stack', 7] : null], n > 1 ? 1.6 : 0.9, c);
          } else if (ev.by === ev.m) say([['buff.cost', 5]], 1, c, { from: 0.3 });
          else say([['debuff.' + ev.stat, 5]], ev.ext ? 0.4 : 1, { ...c, t: this._name(mon(ev.m)), m: this._name(mon(ev.by)) });
          break;
        }
        case 'unbuff': if (B[ev.m]) delete B[ev.m].buf[ev.stat]; say('unbuff', 0.18, who(ev.m, { st: STAT_JP[ev.stat] || '' })); break;

        case 'status': if (B[ev.m] && ev.k === 'para') B[ev.m].para = true; say('st.' + ev.k, 1.7, { ...who(ev.by), sw: who(ev.m).sw, t: this._name(mon(ev.m)), m: this._name(mon(ev.by)) }, { span: 1.6 }); break;
        case 'cure': if (B[ev.m]) B[ev.m].para = false; say('cure', 0.7, who(ev.m)); break;
        case 'trap': say('trap', 1.6, { ...who(ev.by), t: this._name(mon(ev.m)) }); break;
        case 'flinch': say('flinch', 1.6, { ...who(ev.m), t: this._name(mon(ev.m)), m: this._name(mon(M.act)) }); break;

        case 'tick': {
          const was = this._hurt(ev);
          if (ev.hp > 0) { say('tick.' + ev.k, 0.7, who(ev.m)); this._thin(ev, view, 0.5, was); } else M.cause = 'tick';
          break;
        }
        case 'recoil': {
          const was = this._hurt(ev);
          if (ev.hp > 0) { say('recoil', 1, who(ev.m, { v: this._move(mon(ev.m), this._lastI(ev.m)) })); this._thin(ev, view, 0.6, was); } else M.cause = 'recoil';
          break;
        }
        case 'heal': this._hurt(ev); say('heal', 0.9, who(ev.m)); break;

        case 'faint': this._faint(ev, view); break;

        case 'own': {
          const c = this._team(view, ev.side), n = this._alive(view, ev.side);
          M.own[ev.side] = ev.own;
          if (!n || ev.own <= 0) break;                    // もう負けが決まった陣営の数字に、今さら何も言わん
          if (ev.why === 'gain') say('cost.up', 0.35, c);
          else if (n > 1 && ev.own <= this._cheap(view, ev.side)) say('cost.low', this._once('low' + ev.side) ? 2.4 : 0.8, c, { from: 1 });
          else say('cost.down', 0.4, c, { from: 0.8 });
          break;
        }

        case 'out': {
          M.gone[ev.side] = true; M.lost = ev.side;
          for (const m of view.mons) if (m && m.side === ev.side && B[m.id]) B[m.id].on = false;
          if (two) break;                                 // 2陣営なら、このすぐ後に「end」が来る
          say('out', 3.6, this._crew(view, ev.side), { from: 0.3, span: 2.4 });
          if (view.sides.filter(s => !M.gone[s.id]).length === 2) say('royal.two', 2.6, {}, { from: 1.6, span: 2 });
          break;
        }

        case 'need': {
          M.need = list(ev.seats);
          const seats = list(ev.seats).filter(i => view.mons.filter(m => m && m.seat === i && !B[m.id].dead && !B[m.id].on).length > 1);   // 1体しか残っとらんのに「誰でくる？」は変
          if (seats.length) { const p = view.seats[seats[r.int(0, seats.length - 1)]]; say('need', 1.2, { ...this._team(view, p.side), p: person(p.name) }, { from: 0.6 }); }
          break;
        }

        case 'end': this._end(ev, view); break;
        default: break;                                  // 知らん出来事には黙っとく
      }
    }

    /* ---------- 開場 ---------- */
    _begin(view) {
      const I = this.info, r = this.rng, say = (k, n, c, o) => this._say(k, n, c, o), mine = this._mine(view), c = { p: mine ? person(mine.name) : '', s: color(r.int(0, Math.max(0, view.sides.length - 1))), x: I.streak };
      const h = I.hour, time = h == null ? '' : h < 5 ? 'midnight' : h < 11 ? 'morning' : h < 17 ? 'noon' : h < 21 ? 'evening' : 'night';
      /* 先に入って待っとった人 */
      if (I.kind !== 'replay') say([['join', 4], time ? ['join.' + time, 4] : null, I.dow === 0 || I.dow === 6 ? ['join.weekend', 2.4] : null, I.dow === 1 ? ['join.monday', 2.4] : null, I.dow === 5 && h >= 17 ? ['join.friday', 3] : null], 3.4, c, { from: 0, span: 1.8 });
      const K = [['begin', I.kind === 'replay' ? 1 : 4], ['begin.' + view.fmt, 2.4], ['scene.' + I.scenery, 1.6]];
      if (I.kind === 'trial' || I.kind === 'boss' || I.kind === 'king') K.push(['begin.' + I.kind, 6]);
      if (I.kind === 'watch' || I.kind === 'replay') K.push(['begin.' + I.kind, 7]);
      if (I.kind === 'free' && I.level != null && I.level !== 1) K.push(['begin.' + ['weak', '', 'strong', 'oni'][I.level], 3.4]);
      if (mine) {
        if (I.first) K.push(['begin.first', 9]);
        if (I.streak > 1) K.push(['begin.win', 5]);
        if (I.losing > 1) K.push(['begin.lose', 5]);
        if (I.again) K.push(['begin.again', 3.4]);
      }
      say(K, 7, c, { from: 0.9, span: 3 });
      this._burst('snap.begin', 4, c, 0.8, 1.4);
      if (r.next() < (I.kind === 'king' || I.kind === 'boss' ? 0.7 : 0.35)) this._wave('wave.start', 6, c, 1.4);
      if (I.kind !== 'replay' && r.next() < 0.3) this._chain('chain.join', c, 1.6);
    }

    /* ---------- 手番の頭 ---------- */
    _turn(ev, view) {
      const M = this.mem, r = this.rng, L = this._lead(view), two = view.sides.length === 2;
      /* 前のターン、構えとったのに誰も来んかった */
      const held = Object.keys(M.hold).map(Number), idle = held.filter(id => !M.wasHit[id] && M.b[id] && !M.b[id].dead);
      if (held.length === 1 && idle.length && r.next() < 0.6) this._say('hold.bad', 1.2, this._who(view, idle[0]));
      this._turnStart();
      this.load *= 0.4;
      /* 流れ。差は「残り体力」と「所持コスト」で見る。小さい揺れで「逆転！」と言わせんように、はっきり裏返った時だけ */
      const now = L.gap < 0.06 ? 0 : (L.side + 1) * 1;
      if (two) M.worst[1 - L.side] = Math.max(M.worst[1 - L.side] || 0, L.gap);
      if (two && M.lead && now && now !== M.lead && L.gap > 0.08 && (M.worst[L.side] || 0) > 0.16) {
        this._say('flow.turn', 3.2, this._pair(view, L.side), { span: 2.2 });
        this._burst('snap.turn', 5, {}, 0.1, 1);
        M.lead = now; M.worst[L.side] = 0; return;
      }
      if (now && L.gap > 0.12) M.lead = now;
      const K = this._flow(view, L);
      K.push([ev.n <= 4 ? 'turn.early' : ev.n >= 15 ? 'turn.late' : 'turn.mid', 2.4]);
      if (ev.n > 1) this._say(K, ev.n < 3 ? 0.4 : 0.8, { n: ev.n }, { span: 2 });
    }
    /* いまの流れに合う場面。[場面, 重み, 名札] */
    _flow(view, L) {
      if (view.sides.length !== 2) return [];
      if (L.gap < 0.09) return this.mem.turn > 3 ? [['flow.even', 3, { s: color(this.rng.int(0, 1)) }]] : [];
      if (L.gap < 0.26) return [];
      return [['flow.lead', 1.6, this._pair(view, L.side)], ['flow.behind', 2, this._pair(view, 1 - L.side)]];
    }

    /* ---------- 技 ---------- */
    /* 使ったことを覚えて、「この子のこの技は何回目か」を返す */
    _using(ev, view) {
      const M = this.mem, u = M.used[ev.m] || (M.used[ev.m] = {}), kinds = Object.keys(u).length, was = M.last[ev.m];
      u[ev.i] = (u[ev.i] || 0) + 1; M.last[ev.m] = { i: ev.i, r: ev.range, kind: ev.kind };
      const A = view.mons[ev.m], all = Object.keys(u).length;
      const R = M.told['r' + ev.m] || (M.told['r' + ev.m] = {}); if (ev.kind !== 'support' && ev.range) R[ev.range] = 1;
      return { fresh: u[ev.i] === 1, kinds, again: !!was && was.i === ev.i, all: u[ev.i] === 1 && A && all === list(A.moves).length && all > 3, tri: u[ev.i] === 1 && Object.keys(R).length === 3 };
    }
    _lastI(id) { const l = this.mem.last[id]; return l ? l.i : -1; }

    _act(ev, view) {
      const M = this.mem, A = view.mons[ev.m], res = list(ev.res).filter(Boolean), say = (k, n, c, o) => this._say(k, n, c, o);
      const mv = (A && list(A.moves)[ev.i]) || {}, v = short(ev.name), c = this._who(view, ev.m, { v }), dark = A && A.hid, U = this._using(ev, view);
      const heavy = ev.pri < 0 || mv.power >= HEAVY, type = ev.type || mv.type;
      M.act = ev.m;
      this._speed(ev, view, c);
      if (heavy && ev.kind !== 'support') this._burst('snap.heavy', 1.6, c, 0, 0.6);
      const K = [['move.name.' + ev.name, U.fresh ? 7 : 3.6], ['move.type.' + type, 1.6]];
      if (ev.kind === 'support') {
        const foe = list(ev.to).some(id => view.mons[id] && A && view.mons[id].side !== A.side);
        const e = !foe && mv.effect && mv.effect.stat; K.push([foe ? 'move.foe' : 'move.self', 2.4, { ...c, st: e ? STAT_JP[e] : '' }]);
      } else {
        K.push(['move.' + ev.range, 1.1]);
        if (heavy) K.push(['move.heavy', 3]);
        if (ev.pri > 0) K.push(['move.fast', 3]);
      }
      if (U.again) K.push(['move.again', 3]);
      say(K, ev.kind === 'support' ? 1.3 : heavy ? 2 : U.fresh ? 1.5 : 0.9, c, { span: 1 });
      /* 隠しとった技。出てきてすぐは全部が初見やけん、もう手の内を1つ以上見せとる子が、あとから別の技を抜いた時だけ騒ぐ */
      if (U.fresh && U.kinds > 0 && M.turn > 2 && (dark || !this._mine(view))) say([['move.first', 5], ['train', 1]], U.kinds > 1 ? 2.2 : 1.6, c, { from: 0.4, span: 1.6 });
      if (U.all && this._once('all' + ev.m)) say('move.all', 1.6, c, { from: 0.9 });
      else if (U.tri && this._once('tri' + ev.m)) say('move.tri', 1.1, c, { from: 0.8 });

      const hits = res.filter(x => x.t === 'hit');
      if (hits.length > 1) say('hit.spread', 1.4, c, { from: 0.4 });
      for (const x of res) this._result(x, view, v, ev, heavy);
      if (M.order[ev.m] === 'blast' && hits.some(x => x.max > 0 && x.dmg / x.max >= 0.2)) say('shout.blast.hit', 2, c, { from: 0.6, span: 1.6 });
      const b = M.b[ev.m] || {};
      M.acted.push({ m: ev.m, side: A ? A.side : -1, pri: ev.pri | 0, odd: !!b.para || !!(b.buf && b.buf.spd) });
    }

    /* どっちが先に動いたか。能力は隠れとるけん、はじめて順番が分かる瞬間は事件になる。
       先制技や大技の「段」がちがう時、しびれとる時は、速さの証拠にならんけん数えん */
    _speed(ev, view, c) {
      const M = this.mem, X = view.mons[ev.m], b = M.b[ev.m];
      if (!X || !b || b.para || b.buf.spd) return;
      const f = M.acted.find(x => x.side != null && x.side !== X.side && x.pri === (ev.pri | 0) && !x.odd && M.b[x.m] && !M.b[x.m].dead);
      if (!f) return;
      const k = Math.min(f.m, ev.m) + ':' + Math.max(f.m, ev.m), was = M.fast[k], who = this._who(view, f.m);
      M.fast[k] = f.m;
      if (was == null) { if (this._once('spd' + k)) this._say([['speed.first', 6], ['train.fast', 3]], M.turn < 3 ? 1.8 : 2.4, who, { from: 0.1, span: 1.4 }); }
      else if (was !== f.m) this._say('speed.flip', 2, who, { from: 0.1 });
    }

    /* 当たった・かわした。大きい瞬間ほど人数が増える */
    _result(x, view, v, act, heavy) {
      const M = this.mem, D = view.mons[x.m], A = view.mons[x.by], t = this._name(D), d = this._who(view, x.m, { v, t }), c = this._who(view, x.by, { v, t, sw: d.sw }), say = (k, n, q, o) => this._say(k, n, q || c, o);
      const was = M.b[x.m] ? M.b[x.m].hp : 1, friend = A && D && A.side === D.side && A !== D;
      M.wasHit[x.m] = 1;

      if (x.t === 'dodge') {
        const n = M.dodge[x.m] = (M.dodge[x.m] || 0) + 1, low = was < 0.25;
        say([['dodge', heavy ? 2 : 5], heavy ? ['dodge.big', 7] : null, low ? ['dodge.pinch', 6] : null, n > 1 ? ['dodge.chain', 5, { ...d, x: n }] : null, n > 1 ? ['train.dodge', 3, d] : null], heavy ? 5 : low || n > 1 ? 3.4 : 2.2, { ...c, p: d.p }, { span: heavy ? 2 : 1.3 });
        this._burst('snap.dodge', heavy ? 6 : low || n > 1 ? 3 : 1.4, c, 0, 0.8);
        if (M.order[x.m] === 'dodge') say('shout.dodge.ok', 3, { ...d, m: d.m }, { from: 0.6, span: 1.6 });
        if (M.fresh[x.m]) say('switch.good', 1.8, d, { from: 0.5 });
        if (heavy && this.rng.next() < 0.22) this._chain('chain.dodge', { t, v }, 1.4);
        return;
      }
      if (x.t !== 'hit') return;
      M.dodge[x.m] = 0;
      const cut = x.max > 0 ? x.dmg / x.max : 0.2, left = x.max > 0 ? x.hp / x.max : 0.5, down = x.hp <= 0;
      this._hurt(x);
      if (friend) { say('hit.friendly', 2.6, c, { span: 1.6 }); if (down) return; }
      if (x.cover) say('cover', 2.4, { ...c, t }, { span: 1.6 });
      if (x.endure) {
        say([['endure', 8], ['shout.guard.ok', 3]], 7.5, d, { span: 2.4 });
        this._burst('snap.endure', 8, d, 0, 1);
        if (this.rng.next() < 0.4) this._wave('wave.name', 7, d, 1.1);
        return;
      }
      /* 誰かに集中してねらわれとる */
      const by = M.hitBy[x.m] || (M.hitBy[x.m] = []); if (A && !by.includes(A.id)) by.push(A.id);
      const foes = by.filter(id => view.mons[id] && D && view.mons[id].side !== D.side);
      if (x.combo) say('hit.combo', 2, c, { from: 0.2 });
      else if (foes.length > 1 && view.sides.length > 2) say([['royal.gang', 5, this._team(view, D.side)], ['hit.gang', 4]], 1.5, { t });
      else if (foes.length > 1) say('hit.gang', 0.8, { t });

      /* 読み合い。続けて勝っとる時は回数を言う */
      if (A) {
        if (x.read) {
          const n = M.reads[A.side] = (M.reads[A.side] || 0) + 1, R = act && act.range;
          say([['read.win', 5], R ? ['read.' + R, 2.4] : null, n > 1 ? ['read.chain', 4] : null], down ? 1.4 : n > 1 ? 2.8 : 2.2, { ...c, x: n, c: RANGE_JP[R] || '' }, { from: 0.2, span: 1.6 });
          if (n > 2) this._burst('snap.read', 2.5, {}, 0.1, 0.8);
        } else if (x.lost) { M.reads[A.side] = 0; if (!down) say('read.lose', 1.7, c, { from: 0.2, span: 1.5 }); }
      }

      /* 当たりの大きさ。言うことは1つに絞る */
      if (down) {
        const one = was > 0.985;
        say(one ? 'hit.ohko' : 'hit.finish', one ? 5 : 1.7, c, { span: one ? 2 : 1.1 });
        if (one) this._burst('snap.ohko', 5, {}, 0, 0.7);
        if (one && this.rng.next() < 0.35) this._wave('wave.big', 6, c, 0.4);
      } else {
        const k = cut >= 0.7 ? 'huge' : cut >= 0.4 ? 'big' : cut >= 0.2 ? 'mid' : cut >= 0.1 ? 'small' : 'tiny';
        const many = list(x.hits).length > 2, K = [['hit.' + k, 5]];
        if (many) K.push(['hit.multi', 4]);
        else if (x.feel === 'big' && cut >= 0.2) K.push(['hit.crit', 4]);
        else if (x.feel === 'small' && cut < 0.25) K.push(['hit.shallow', 4]);
        say(K, { huge: 5, big: 3.2, mid: 1.3, small: 0.9, tiny: 1.1 }[k], c, { span: k === 'huge' ? 2 : 1.4 });
        this._burst(k === 'tiny' ? 'snap.tiny' : cut >= 0.4 ? 'snap.big' : 'snap.hit', { huge: 7, big: 3.5, mid: 0.8, small: 0.2, tiny: 0.6 }[k], c, 0, 0.8);
        if (cut >= 0.5) { const z = this.rng.next(); if (z < 0.2) this._chain('chain.big', c, 1.6); else if (z < 0.42) this._wave('wave.big', 5, c, 0.5); }

        /* 交代・間・号令の答え合わせ */
        if (M.fresh[x.m]) {
          if (cut < 0.13) say('switch.good', 2, d, { from: 0.5 });
          else if (cut >= 0.28) say([['switch.bad', 4, d], ['read.switch', heavy ? 6 : 1.5, c]], 2.4, c, { from: 0.4, span: 1.6 });
        }
        if (M.hold[x.m] && heavy && cut < 0.24) say('hold.good', 2.2, d, { from: 0.5, span: 1.6 });
        if (M.order[x.m] === 'dodge') say('shout.dodge.fail', 1.7, d, { from: 0.5 });
        if (M.order[x.m] === 'guard' && was >= 0.4 && (cut >= 0.35 || left < 0.25)) say('shout.guard.ok', 1.8, d, { from: 0.6 });
        this._train(x, view, act, cut, c, d);
        this._thin(x, view, 1, was);
      }
    }

    /* 「思ったより痛い・かたい」。能力のまんなかで当てたら何割減るかを出して、大きくずれとったら育て方の話になる。
       読み勝ち・号令・構え・交代の補正が乗っとる一発では分からんけん、すなおな一発だけで見る */
    _train(x, view, act, cut, c, d) {
      const M = this.mem, A = view.mons[x.by], mv = A && list(A.moves)[x.i];
      if (!mv || !mv.power || x.read || x.lost || x.combo || x.cover || x.delayed || list(x.hits).length || M.hold[x.m] || M.fresh[x.m] || M.order[x.m] || M.order[x.by]) return;
      if (!M.b[x.by] || M.b[x.by].buf.atk || M.b[x.m].buf.def || (act && act.spread) || (mv.ex && mv.ex.speedy)) return;
      const F = FORMATS[view.fmt] || { k: 1 }, usual = mv.power * 100 / 150 * RULE.K * F.k * (list(A.types).includes(mv.type) ? RULE.stab : 1) / (RULE.hpBase + 50 * RULE.hpMul), q = cut / usual;
      if (q > 1.75 && cut >= 0.3) this._say([['train.heavy', 5], ['train', 1.5]], 1.7, c, { from: 0.9, span: 1.6 });
      else if (q < 0.5 && mv.power >= 26) this._say([['train.hard', 5], ['train', 1.5]], 1.6, d, { from: 0.9, span: 1.6 });
    }

    /* 残りわずか */
    _thin(x, view, k, was) {
      const left = x.max > 0 ? x.hp / x.max : 1, D = view.mons[x.m];
      if (!D || left <= 0 || left >= 0.25) return;
      const c = this._who(view, x.m, { t: this._name(D) });
      if (left <= 0.055 && this._once('sl' + x.m)) this._say([['sliver', 6], ['low', 1]], 4.2 * k, c, { from: 0.3, span: 2 });
      else if (was == null || was >= 0.25) this._say('low', 2.2 * k, c, { from: 0.5, span: 1.8 });
      else return;
      this._burst('snap.tense', (left <= 0.055 ? 4 : 1.5) * k, c, 0.3, 1);
    }
    /* 体力を書きかえて、その前の割合を返す */
    _hurt(x) { const b = this.mem.b[x.m], was = b ? b.hp : 1; if (b && x.max > 0 && x.hp != null) b.hp = x.hp / x.max; return was; }

    _clash(ev, view) {
      const M = this.mem, a = ev.a || {}, b = ev.b || {}, W = ev.win === b.m ? b : a, Z = W === a ? b : a, c = { v: short(a.name), w: short(b.name) }, say = (k, n, q, o) => this._say(k, n, q, o);
      for (const x of [a, b]) { const m = view.mons[x.m]; if (m) this._using({ m: x.m, i: x.i, range: 'ranged', kind: 'attack' }, view); M.acted.push({ m: x.m }); }
      M.act = ev.win >= 0 ? ev.win : a.m;
      say([['clash', 5], ev.kind === 'beam' ? ['clash.beam', 5] : null], 4, c, { span: 1.5 });
      this._burst('snap.clash', 4.5, c, 0, 0.8);
      if (ev.out === 'cancel') { say('clash.cancel', 3, c, { from: 0.9, span: 1.6 }); return; }
      const w = this._who(view, ev.win, { v: short(W.name), w: short(Z.name) });
      say(ev.out === 'pierce' && ev.kind === 'cross' ? 'clash.pierce' : 'clash.prevail', 3, w, { from: 0.9, span: 1.6 });
      const A = view.mons[W.m], mv = A && list(A.moves)[W.i];
      for (const x of list(ev.res)) this._result(x, view, short(W.name), null, !!mv && mv.power >= HEAVY);
    }

    /* ---------- 倒れた ---------- */
    _faint(ev, view) {
      const M = this.mem, D = view.mons[ev.m], A = view.mons[ev.by], foe = D && A && A.side !== D.side, two = view.sides.length === 2, say = (k, n, c, o) => this._say(k, n, c, o);
      if (!D) return;
      M.b[ev.m] = { on: false, hp: 0, dead: true, para: false, buf: {} }; M.dead++;
      const left = this._alive(view, D.side), lost = !left || ((view.rule || {}).cost !== false && M.own[D.side] - D.cost <= 0);   // 所持コストが尽きるのも負け
      const c = this._who(view, ev.m, { o: foe ? color(A.side) : '' }), k = foe ? this._who(view, ev.by) : null;
      const n = foe ? M.ko[ev.by] = (M.ko[ev.by] || 0) + 1 : 0, first = M.dead === 1, trade = M.kos.some(s => s !== D.side);
      const tick = M.cause === 'tick', self = M.cause === 'recoil' || !!(A && A !== D && A.side === D.side);      // 反動か、味方の技。誰の手柄でもないけん「倒した！」とは言わん
      M.cause = ''; M.kos.push(D.side);
      const K = [[self ? 'ko.self' : 'ko', 6], first && !self ? ['ko.first', 5] : null, trade ? ['ko.trade', self ? 3 : 8] : null, tick ? ['ko.tick', 6] : null];
      if (foe) {
        if (D.cost - A.cost >= 12) K.push(['ko.upset', 4, k]);
        if (M.koBy[A.side] === ev.m) K.push(['ko.revenge', 6, k]);
        if (n > 2) K.push(['ko.chain3', 8, k]); else if (n > 1) K.push(['ko.chain2', 6, k]);
        M.koBy[D.side] = ev.by;                          // この陣営の仇
      }
      /* もう負けとる陣営に「まだいける」と言わせん */
      say(K, lost ? 5 : 7.5, lost ? { ...c, s: '' } : c, { span: 2.4 });
      this._burst('snap.ko', self ? 4 : 8, c, 0, 1);
      const z = this.rng.next();
      if (n > 1 && z < 0.4) this._wave('wave.name', 7, k, 0.6);      // 続けて倒した子は、客席に名前を呼ばれる
      else if (z < 0.3 && !self) this._wave('wave.ko', 6, k || c, 0.5); else if (z < 0.52 && !lost) this._chain('chain.ko', c, 1.8);
      if (left === 1 && !lost) {
        const L = view.mons.find(m => m && m.side === D.side && this._live(m)), other = two ? this._alive(view, 1 - D.side) : 0;
        if (other === 1) { say('last.both', 3.4, this._who(view, L.id), { from: 1.4, span: 2.4 }); if (this.rng.next() < 0.5) this._wave('wave.last', 6, this._who(view, L.id), 2); }
        else say('last', 3, this._who(view, L.id), { from: 1.3, span: 2.4 });
      }
    }

    /* ---------- 決着 ---------- */
    _end(ev, view) {
      const M = this.mem, I = this.info, win = ev.win, mine = this._mine(view), won = mine && win >= 0 ? mine.side === win : null, say = (k, n, c, o) => this._say(k, n, c, o);
      const E = M.end = this._ending(ev, view), w = win >= 0 ? this._crew(view, win) : { s: '', p: '' }, c = { ...w, m: E.mvp, n: view.turn }, me = { p: mine ? person(mine.name) : '', m: E.mine };
      this._over = 0; this._next = 5;
      if (ev.why === 'giveup') { say('end.quit', 6, me, { span: 3.6 }); return; }       // 降参に「神試合」は嫌味になる
      if (win < 0) { say([['end.draw', 6], ['end', 3]], 11, c, { span: 4.5 }); return; }
      this._burst('snap.end', 11, {}, 0, 1.6);
      const K = [['end', 4.4], ['end.side', 2.2]];
      if (E.close) K.push(['end.close', 5]);
      if (E.perfect) K.push(['end.perfect', 5]);
      if (E.back) K.push(['end.comeback', 8]);
      if (view.turn <= 5) K.push(['end.fast', 4]); else if (view.turn >= 18) K.push(['end.long', 4]);
      if (ev.why === 'judge') K.push(['end.judge', 5]); if (ev.why === 'cost') K.push(['end.cost', 6, this._team(view, M.lost == null ? 1 - win : M.lost)]);
      if (view.sides.length > 2) K.push(['end.royal', 5]);
      say(K, 11, c, { span: 4.5 });
      if (won != null) {
        const boss = I.kind === 'king' || I.kind === 'boss';
        say([[won ? 'end.win' : 'end.lose', 4], boss ? [won ? (I.kind === 'king' ? 'end.king' : 'end.boss') : 'end.bosslose', 8] : null, won && I.streak > 0 ? ['end.streak', 4, { ...me, x: I.streak + 1 }] : null], won ? 7 : 6, me, { from: 0.8, span: 4.2 });
        if (won || !mine) this._wave('wave.win', I.kind === 'king' ? 12 : 7, { ...c, p: me.p }, 0.9);
      } else if (this.rng.next() < 0.7) this._wave('wave.win', 7, c, 0.9);
      if (E.mvp) say('end.mvp', 1.8, { m: E.mvp }, { from: 3.6, span: 2 });
      /* 最後は拍手で画面が埋まる。勝った側だけやのうて、ええ試合をした両方へ。打ち方は人それぞれやけん、何種類かを重ねる */
      for (let i = 0; i < 4; i++) this._wave('wave.clap', 4, {}, 2.2 + i * 0.45);
      this._chain('chain.end', { m: E.mvp, p: won === false ? '' : me.p }, 4.2);
    }
    /* どんな終わり方やったか */
    _ending(ev, view) {
      const M = this.mem, mine = view.mons.filter(m => m && m.side === ev.win), up = mine.filter(m => !m.dead), hero = this._mine(view);
      /* 結果の画面に出る MVP と同じ式（ui_battle.js）。違う子を「MVP」と呼んだら話が食い違う */
      const val = m => { const y = m.tally || {}; return (y.dealt || 0) + (y.ko || 0) * 40 + ((y.read || 0) + (y.clash || 0) + (y.dodge || 0)) * 12; };
      const best = view.mons.filter(m => m && (ev.win < 0 || m.side === ev.win)).sort((a, b) => val(b) - val(a))[0], own = hero ? view.mons.filter(m => m && m.seat === hero.id).sort((a, b) => val(b) - val(a))[0] : null;
      return {
        mvp: best ? short(best.name) : '', mine: own ? short(own.name) : '',
        perfect: (ev.why === 'wipe' || ev.why === 'cost') && up.length > 0 && up.length === mine.length,
        /* 勝ったほうも、次に倒れたら終わりやった */
        close: ev.why === 'judge' ? this._lead(view).gap < 0.12 : view.sides.length === 2 && up.some(m => m.slot >= 0 && m.hp / m.maxHp < 0.5) && (up.length === 1 || (this._costly(view) && M.own[ev.win] <= this._cheap(view, ev.win))),
        back: (M.worst[ev.win] || 0) > 0.28
      };
    }

    /* ============================================================
       何も起きとらん時のおしゃべり。次に喋るまでの秒を返す
       ============================================================ */
    _chat(view) {
      const r = this.rng, I = this.info, M = this.mem, mine = this._mine(view), T = this._think;
      this._stage(view);
      if (this.load > 8) return 1;                       // 盛り上がっとる最中に世間話はせん
      const me = mine ? { p: person(mine.name), sw: this._bench(view, m => m.seat === mine.id) } : { p: '' }, one = (K, c) => this._say(K, 1, c || {}, { sure: true, span: 0.5, calm: true });

      if (view.phase === 'over') {                       // 余韻。だんだん人が減っていく
        const o = this._over, e = M.end || {};
        if (o > 75) return 30;
        const mine2 = { ...me, m: e.mvp || '' };
        if (o < 14 && r.next() < 0.12 && this._chain('chain.end', mine2, 0.3)) return 7;
        one([['after', 6], o > 8 ? ['after.again', 3] : null, o > 16 ? ['after.bye', 1 + o / 12] : null], mine2);
        return r.range(1, 2.6) * (1 + o / 26);
      }

      const on = view.mons.filter(m => m && m.slot >= 0 && !m.dead), low = on.filter(m => m.maxHp > 0 && m.hp / m.maxHp < 0.25), foes = on.filter(m => m.hid && list(m.moves).some(v => v && v.hid)), pick = a => a[r.int(0, a.length - 1)];
      if (T > 2 && r.next() < 0.11 && this._chain(r.next() < 0.75 ? 'chain.idle' : 'chain.lore', { ...me, m: on.length ? this._name(pick(on)) : '' }, 0.2)) return 7.5;
      const K = [['idle', 5], ['idle.life', 2.6], ['idle.meta', 1.6], ['idle.lore', 1.1], ['scene.' + I.scenery, 0.7]];
      if (mine && view.phase !== 'replace') {
        K.push(['idle.advice', 2.4], T > 3 && T < 15 ? ['idle.think', 2.6] : null, T > 20 ? ['idle.long', 4.5] : null, T > 60 ? ['idle.sleep', 7] : null);
        if (mine.shoutQ !== view.quarter && view.turn > 1 && T < 12) K.push(['shout.keep', 1]);
      }
      if (I.kind === 'watch') K.push(['idle.cpu', 4, { m: on.length ? this._name(pick(on)) : '' }]);
      if (view.phase === 'replace') { const w = list(M.need).map(i => view.seats[i]).filter(Boolean), p = w.length ? w[r.int(0, w.length - 1)] : null; if (p) K.push(['need', 6, { ...this._team(view, p.side), p: person(p.name) }]); }
      /* 相手の育て方や残りの技をあれこれ言う。まだ見せとらん技がある相手が、場におる時だけ */
      if (foes.length) { const f = pick(foes); K.push(['idle.guess', view.turn > 1 ? 4 : 2.2, this._who(view, f.id)]); }
      if (on.length) { const m = pick(on), seen = list(m.moves).filter((v, i) => v && !v.hid && v.name && list(m.seen)[i]); K.push(['idle.mon', 2.8, this._who(view, m.id, { v: seen.length ? short(pick(seen).name) : '' })], has('mon.' + m.name) ? ['mon.' + m.name, 1.2, this._who(view, m.id)] : null); }
      if (low.length) K.push(['idle.low', 3.6, this._who(view, pick(low).id)]);
      /* 控えはおるのに、場の子が倒れたら所持コストが尽きる。守るか攻めるか、いちばん悩む所 */
      const edge = this._costly(view) && view.phase !== 'replace' ? on.filter(m => M.own[m.side] <= m.cost && this._alive(view, m.side) > 1) : [];
      if (edge.length) K.push(['idle.edge', 5, this._who(view, pick(edge).id)]);
      for (const f of this._flow(view, this._lead(view))) K.push([f[0], f[1] * 0.7, f[2]]);
      one(K, me);
      return r.range(0.9, 3) * (T > 25 ? 1.5 : 1);
    }

    /* ============================================================
       道具
       ============================================================ */
    _name(m) { return m ? short(m.name) : ''; }
    _move(m, i) { const v = m && list(m.moves)[i]; return v && !v.hid ? short(v.name) : ''; }
    _mine(view) { const a = list(this.info.me).map(i => view.seats[i]).filter(Boolean); return a.length && a.every(p => p.side === a[0].side) ? a[0] : null; }   // 1台を渡し合う試合は、どっちの味方もせん
    /* 全体技で2体いっぺんに倒れる時、体力は同時に0になるのに「たおれた」は1体ずつ来る。体力0の子はもう数えん */
    _live(m) { const b = m && this.mem.b[m.id]; return !!b && !b.dead && b.hp > 0; }
    _costly(view) { return (view.rule || {}).cost !== false; }
    /* 残っとる子のうち、いちばん安い子のコスト。まだ出とらん子は、見せ合いの顔ぶれの中でいちばん安いと見ておく（大げさに言わんため） */
    _cheap(view, side) {
      const L = view.mons.filter(m => m && m.side === side && this._live(m)), met = new Set(view.mons.filter(m => m && m.side === side && m.met !== false).map(m => m.name));
      return Math.min(...L.map(m => { const p = view.seats[m.seat], R = m.cost ? null : p && p.roster; return m.cost || (R ? Math.min(...R.filter(d => !met.has(d.name)).map(d => d.cost)) : 0); }));
    }
    _alive(view, side) { return view.mons.filter(m => m && m.side === side && this._live(m)).length; }
    /* どの言葉にも効く、場そのものの名札 */
    _stage(view) {
      const M = this.mem;
      this._scene = { two: view.sides.length === 2 ? 'どっち' : '', sw: this._bench(view, () => true), n: Math.max(1, M.turn), q: Math.max(1, M.q) };
    }
    /* 代わりに出せる子がおるか。おらん子や、うずにとらわれとる子に「交代しろー」とは言わん */
    _bench(view, f) { const M = this.mem; return M.b.some((x, i) => !x.dead && !x.on && x.hp > 0 && view.mons[i] && !M.gone[view.mons[i].side] && f(view.mons[i])) ? '交代' : ''; }
    _who(view, id, o) {
      const m = view.mons[id];
      if (!m) return Object.assign({}, o);
      const seat = view.seats[m.seat];
      return Object.assign(this._team(view, m.side), { m: this._name(m), p: person(seat && seat.name), sw: m.trap > 0 ? '' : this._bench(view, z => z.seat === m.seat) }, o);
    }
    _team(view, i) { return { s: color(i), o: view.sides.length === 2 ? color(1 - i) : '', side: i, sw: this._bench(view, z => z.side === i) }; }      // 四つ巴に「向かい」は無い
    /* その陣営の代表ひとりの名前まで入れた名札 */
    _crew(view, i) { const P = view.seats.filter(p => p && p.side === i); return Object.assign(this._team(view, i), { p: P.length ? person(P[this.rng.int(0, P.length - 1)].name) : '' }); }
    _pair(view, i) { return this._crew(view, i); }

    /* いちばん押しとる陣営と、2番手との差（残り体力と所持コストの割合で見る） */
    _lead(view) {
      const rate = s => {
        const ms = view.mons.filter(m => m && m.side === s.id && m.maxHp > 0);
        const hp = ms.reduce((a, m) => a + (m.dead ? 0 : m.hp / m.maxHp), 0) / Math.max(1, ms.length);
        return hp * 0.7 + (s.ownMax > 0 ? Math.min(1, s.own / s.ownMax * 2) : 1) * 0.3;
      };
      const v = view.sides.filter(s => s && !s.out).map(s => ({ side: s.id, v: rate(s) })).sort((a, b) => b.v - a.v);
      return v.length > 1 ? { side: v[0].side, gap: v[0].v - v[1].v } : { side: v.length ? v[0].side : 0, gap: 0.2 };
    }

    /* ---------- 打つ ---------- */
    /* K＝場面、または [[場面, 重み, 名札], …]。n 人が、重みに応じて別々の場面を選んで打つ */
    _say(K, n, ctx, o) {
      const a = (Array.isArray(K) ? K : [[K, 1]]).filter(x => x && x[1] > 0 && has(x[0]));
      if (a.length && n > 0) this._bag.push({ K: a, n, ctx: ctx || {}, o: o || {} });
    }
    /* 考えるより先に、同じ瞬間に何人もが打つ短い声。2〜3種類の声を、何人かずつが重ねる */
    _burst(key, n, ctx, from, span) { if (has(key) && n > 0) this._bag.push({ burst: key, n, ctx: ctx || {}, o: { from: from || 0, span: span || 0.8 } }); }
    /* 1つの言葉を大勢でいっせいに流す（弾幕）。のばす長さだけが人によって違う */
    _wave(key, n, ctx, from) { if (has(key)) this._bag.push({ wave: key, n, ctx: ctx || {}, o: { from: from || 0 } }); }
    /* 会話。1つずつ間をあけて流れる */
    _chain(key, ctx, from) {
      const l = this._draw(key, ctx || {});
      if (!l) return false;
      this._bag.push({ chain: l.split(' > '), ctx: ctx || {}, o: { from: from || 0 } });
      return true;
    }

    /* 溜めた分を、実際に流すコメントに直す。cap＝1つの出来事で喋ってよい人数 */
    _flush(cap) {
      const r = this.rng, vol = Math.max(0, Math.min(1, this.volume)), out = [];
      if (!vol) { this._bag = []; return out; }
      let sum = 0;
      for (const b of this._bag) if (!b.burst) sum += b.n || 0;
      const k = vol * Math.min(1, cap / Math.max(1, sum));
      for (const b of this._bag) {
        const from = b.o.from || 0;
        if (b.chain) {
          let t = from + 0.3;
          for (const p of b.chain) { const s = this._fill(p, b.ctx); if (!s) break; t += Math.min(1.6, s.length * 0.07) + r.range(0.5, 1.1); this._put(out, s, t, b.ctx, true); }
          continue;
        }
        if (b.burst) {
          const f = b.n * vol / (b.n < 6 ? 1 + this.load / 24 : 1 + Math.max(0, this.load - 20) / 30), n = Math.floor(f) + (r.next() < f % 1 ? 1 : 0), said = [];
          for (let i = 0; i < n; i++) {
            /* のばす声（うおおお）は長さがまちまちやけん、何人重なっても人に見える。「やば」がそっくり並ぶと機械に見える */
            const old = said.length ? said[r.int(0, said.length - 1)] : '', raw = old && r.next() < (old.includes('~') ? 0.45 : 0.12) ? old : this._draw(b.burst, b.ctx, true), u = r.next();
            if (!raw) break;
            said.push(raw); this._put(out, this._fill(raw, b.ctx), from + 0.1 + b.o.span * u * Math.sqrt(u), b.ctx);
          }
          continue;
        }
        if (b.wave) {
          const raw = this._draw(b.wave, b.ctx), n = Math.max(3, Math.round(b.n * vol));
          for (let i = 0; raw && i < n; i++) { const u = r.next(); this._put(out, this._fill(raw, b.ctx), from + u * 1.5, b.ctx, false, true); }
          continue;
        }
        /* 立てこんどる時は、小さい出来事ほど黙る。大きい出来事も、画面に入りきらん分は打たん（×3や観戦で、打ったそばから捨てられる） */
        let n = b.o.sure ? 1 : b.n * k / (b.n < 2 ? 1 + this.load / 16 : 1 + Math.max(0, this.load - 24) / 36);
        n = Math.floor(n) + (r.next() < n % 1 ? 1 : 0);
        for (let i = 0; i < n; i++) {
          const x = this._pick(b.K), mood = b.o.calm ? '' : moodOf(x[0]), sn = snapOf(x[0], b.o.calm);
          let ctx = x[2] || b.ctx, raw = sn && r.next() < sn[1] ? this._draw(sn[0], ctx, true) : null;
          if (!raw && mood && r.next() < COMMON) raw = this._draw(mood[r.int(0, mood.length - 1)], ctx);
          /* 名札が足りんでその場面から引けん時は、残りの場面へ回す */
          if (!raw) raw = this._draw(x[0], ctx);
          if (!raw) for (const y of b.K) { ctx = y[2] || b.ctx; if (y !== x && (raw = this._draw(y[0], ctx))) break; }
          if (!raw) continue;
          /* 人の反応は早い側に固まるけん、前のめりに配る */
          const u = r.next();
          this._put(out, this._fill(raw, ctx), from + 0.15 + (b.o.span || 1.2) * u * Math.sqrt(u), ctx, b.o.calm);
        }
      }
      this._bag = [];
      this.count += out.length;
      return out.sort((a, b) => a.after - b.after);
    }
    _pick(K) { let s = 0; for (const x of K) s += x[1]; let u = this.rng.next() * s; for (const x of K) if ((u -= x[1]) < 0) return x; return K[K.length - 1]; }

    _put(out, text, after, ctx, calm, wave) {
      if (!text) return;
      const r = this.rng, c = { text, size: 'm', pos: 'flow', kind: 'npc' }, side = ctx.s && text.includes(ctx.s) && SIDE[ctx.side];
      /* 陣営の応援は、その色で打つ人がまあまあおる */
      if (r.next() < (side ? 0.4 : wave ? 0.22 : 0.09)) c.color = side ? side.col : COLS[r.int(0, COLS.length - 1)];
      /* 世間話を大文字や真ん中どめで打つ人はおらん */
      if (!calm && r.next() < (wave ? 0.14 : 0.045)) c.size = 'l'; else if (calm && r.next() < 0.05) c.size = 's';
      if (!calm && r.next() < 0.045) c.pos = r.next() < 0.3 ? 'top' : 'bottom';
      this.load++;
      /* 長い文ほど打つのに時間がかかる。これを入れんと、16文字が0.2秒で出てきて人に見えん */
      out.push({ after: Math.round((after + Math.min(1.3, text.length * 0.06)) * 100) / 100, c });
    }

    /* 山札から1枚。埋められん札は飛ばして、山に残しとく。quick＝短い声（「え」や「うおお」は、続けて流れるほうが本物らしい） */
    _draw(key, ctx, quick) {
      const d = deck(key, this.rng);
      if (!d) return null;
      const all = Object.assign({}, this._scene, ctx), fits = raw => (raw.match(/\{\w+\}/g) || []).every(k => { const v = all[k.slice(1, -1)]; return v != null && v !== ''; });
      for (let lap = 0; lap < 2; lap++) {
        for (let j = d.i; j < d.a.length; j++) {
          const raw = d.a[j];
          if (!fits(raw) || (!quick && SAID.includes(raw))) continue;
          const props = quick ? null : raw.match(PROP);
          if (props && !lap && props.some(w => drawn - USED[w] < PROP_GAP)) continue;
          d.a[j] = d.a[d.i]; d.a[d.i++] = raw;
          if (quick) return raw;
          drawn++; if (props) for (const w of props) USED[w] = drawn;
          SAID.push(raw); if (SAID.length > RECENT) SAID.shift();
          return raw;
        }
        if (!d.i) return null;
        /* 1周した。使った分だけ切り直す。最近のものほど後ろに置く */
        const h = Math.ceil(d.i / 2), a = d.a.slice(0, h), b = d.a.slice(h, d.i), rest = d.a.slice(d.i);
        d.a = shuffle(a, this.rng).concat(shuffle(rest.concat(b), this.rng)); d.i = 0;
      }
      return null;
    }
    /* のばすのが先。名前に「~」が入っとる子を勝手に引きのばさん */
    _fill(raw, ctx) {
      const all = Object.assign({}, this._scene, ctx), r = this.rng;
      return raw.replace(/(.)(~+)/gu, (_, ch, w) => ch.repeat(1 + (w.length > 1 ? r.int(5, 13) : r.int(1, 5)))).replace(/\{(\w+)\}/g, (_, k) => (all[k] == null ? '' : all[k]));
    }

    static get size() { return Object.keys(SRC).reduce((a, k) => a + SRC[k].split('\n').length, 0); }
    static get keys() { return Object.keys(SRC); }
  }

  return StAudience;
})();

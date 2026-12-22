/* ============================================================
   観客のコメント（弾幕の「にぎやかし」）を data/comments/*.txt から組み立てる

   言葉は全部 data/comments/ のテキストにある。1行＝1件。足すのも消すのもそこだけでよい
   （書き方は data/comments/README.md、場面の一覧は data/comments/keys.tsv）。
   build.js がここを呼んで、対戦画面の HTML に焼き込む。

     node tools/gen_comments.js              … 全部を点検して、件数を出す（問題があれば非ゼロで落ちる）
     node tools/gen_comments.js 05           … ファイル名が 05 で始まるものだけ点検する
   ============================================================ */
const fs = require('fs'), path = require('path');
const STADIUM = require('./stadium_files.js');
const DIR = 'data/comments';
const LONG = 28;                                       // 流れるコメントで読める長さ。これより長いと、読み終わる前に消える
const SNAP = 6;                                        // 反射の声（snap.*）の長さ。名前の穴埋めは数えん
const SLOT_LEN = { m: 5, t: 5, v: 6, w: 6, p: 4, s: 1, o: 1, st: 2, q: 1, n: 2, x: 1, c: 3, two: 3, sw: 2 };

/* 観客に言わせん言葉。四皇モンの写真は本物の友達かもしれんけん、人を傷つける言葉は1つも流さん。
   （「倒せ」「KO」は勝負の言葉やけん通す） */
const NG = [/死ね|しね[！!。ｗw]|殺(せ|す|し|さ)|ころせ|自殺|キチガイ|きちがい|基地外|ガイジ|池沼|知障|障害者|身障|土人|チョン|シナ人|朝鮮|在日|ナチス|テロ|戦争|原爆|津波|地震で/,
  /ブス|デブ|ハゲ|チビ|きもい|キモい|キモイ|きもち悪|気持ち悪|くさい奴|不細工|ゴミカス|カス野郎|クズ|無能|消えろ|帰れ[！!。]|うざい|ウザい/,
  /セックス|エロ|えっち|エッチ|ちんこ|チンコ|まんこ|おっぱい|パンツ見|裸に|ホモ|レズ|淫夢|野獣先輩|ﾔｼﾞｭｳ|アッー|アッ―|おホモ|変態/,
  /安倍|岸田|石破|トランプ|プーチン|自民|共産党|創価|幸福の科学|オウム/,
  /https?:|www\.|[@＠][A-Za-z0-9_]{2,}|\d{2,4}-\d{3,4}-\d{4}/];
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}]/u;
const EMOJI_OK = /[★☆♪♫♡♥✨]/gu;                         // ニコニコでも昔から打たれとる記号
/* 語尾の「！」「ｗ」「ー」だけ違うものは、同じ言葉として数える（水増しを見つける） */
const bone = s => s.normalize('NFKC').toLowerCase().replace(/[!?wｗ~〜～ー…・。、.,\s「」()（）♪★☆]/g, '').replace(/(.)\1+/gu, '$1');

function keys(root) {
  return fs.readFileSync(path.join(root, DIR, 'keys.tsv'), 'utf8').split(/\r?\n/).filter(l => l && l[0] !== '#').map(l => {
    const [file, key, n, slots, desc] = l.split('\t');
    return { file, key, n: +n, slots: new Set((slots || '').split(' ').filter(Boolean)), desc };
  });
}

/* {場面: [行…]}。行の中の「 > 」は会話のつなぎ目 */
function readComments(root) {
  const K = new Map(keys(root).map(k => [k.key, k])), out = {}, bad = [];
  for (const f of fs.readdirSync(path.join(root, DIR)).filter(f => /^\d.*\.txt$/.test(f)).sort()) {
    let key = null;
    fs.readFileSync(path.join(root, DIR, f), 'utf8').split(/\r?\n/).forEach((raw, i) => {
      const l = raw.trim(), at = f + ':' + (i + 1);
      if (!l || l.startsWith('//')) return;
      const h = /^##\s*(\S+)/.exec(l);
      if (h) { key = h[1]; if (!K.has(key)) bad.push([at, '知らない場面', key]); else if (K.get(key).file + '.txt' !== f) bad.push([at, '別のファイルの場面', key]); out[key] = out[key] || []; return; }
      if (!key) { bad.push([at, '場面の見出し（## 場面）より前に書いてある', l]); return; }
      out[key].push(l);
      const k = K.get(key); if (!k) return;
      for (const s of l.match(/\{[^}]*\}/g) || []) if (!k.slots.has(s.slice(1, -1))) bad.push([at, 'この場面では使えない穴埋め ' + s, l]);
      if (key.startsWith('chain.') !== / > /.test(l)) bad.push([at, key.startsWith('chain.') ? '会話なのに「 > 」が無い' : '会話でないのに「 > 」がある', l]);
      for (const p of l.split(' > ')) {
        const n = Array.from(p.replace(/\{(\w+)\}/g, (_, s) => '＿'.repeat(SLOT_LEN[s] || 4)).replace(/~+/g, '＿＿')).length;
        if (n > LONG) bad.push([at, n + '文字は長い（' + LONG + 'まで）', p]);
        const quick = key.startsWith('snap.') ? Array.from(p.replace(/\{\w+\}|~/g, '')).length : 0;
        if (quick > SNAP) bad.push([at, '反射の声は' + SNAP + '文字まで（いま' + quick + '）', p]);
        if (!p.trim()) bad.push([at, '空のコメント', l]);
      }
      for (const r of NG) { const m = r.exec(l); if (m) bad.push([at, '流せない言葉「' + m[0] + '」', l]); }
      if (l.includes('。')) bad.push([at, '句点「。」は打たない', l]);
      if (EMOJI.test(l.replace(EMOJI_OK, ''))) bad.push([at, '絵文字は使わない', l]);
    });
  }
  return { lines: out, bad, keys: K };
}

/* 同じ場面の中で、語尾だけ違う行 */
function twins(lines) {
  const out = [];
  for (const k in lines) {
    if (k === 'wave.clap') continue;                     // 拍手だけは「同じ物の打ち方ちがい」をそろえるのが目的の場面
    /* 反射の声は「え」と「ええーっ！？」が別の声。まったく同じ物だけを見つける */
    const seen = new Map(), quick = k.startsWith('snap.');
    for (const l of lines[k]) { const b = quick ? l : bone(l) || l; if (seen.has(b)) out.push([k, seen.get(b), l]); else seen.set(b, l); }
  }
  return out;
}
/* 言葉は書いてあるのに、客席（audience.js）が一度も名前を呼んどらん場面。並べただけでは1件も流れん。
   'hit.' + 大きさ のように組み立てて呼ぶ所は、うしろの半分がどこかの部品に出てくる言葉なら呼んどると見る。
   mon.◯◯ と move.name.◯◯ は本物の名前と突き合わせんと分からんけん、verify_stadium_crowd.js のほうで見る */
function uncalled(root, K) {
  const all = ['moves.js'].concat(STADIUM.ALL.map(f => 'stadium/' + f)).map(f => fs.readFileSync(path.join(root, 'src', f), 'utf8')).join('\n');
  const src = fs.readFileSync(path.join(root, 'src/stadium/audience.js'), 'utf8'), head = [...src.matchAll(/'([a-z.]+\.)' \+/g)].map(m => m[1]);
  const word = w => /^[\w-]+$/.test(w) ? new RegExp("['\"]" + w + "['\"]|\\b" + w + '\\s*:').test(all) : all.includes(w);
  return [...K.keys()].filter(k => !/^(mon|move\.name)\./.test(k) && !src.includes("'" + k + "'") && !head.some(h => k.startsWith(h) && (h === 'move.' ? /^(melee|ranged|remote)$/.test(k.slice(5)) : word(k.slice(h.length))) && (h !== 'echo.' || src.includes("'" + k.slice(5) + "'"))));
}
const pieces = lines => Object.values(lines).flat().flatMap(l => l.split(' > '));

function commentsSource(root) {
  const { lines } = readComments(root), o = {};
  for (const k in lines) o[k] = lines[k].join('\n');
  return '/* 自動生成（tools/gen_comments.js）。言葉の元は data/comments/*.txt */\nconst ST_COMMENTS=' + JSON.stringify(o).replace(/<\//g, '<\\/') + ';\n';
}

module.exports = { readComments, commentsSource, keys, twins, uncalled, pieces, bone };

if (require.main === module) {
  const root = path.join(__dirname, '..'), only = process.argv[2], R = readComments(root);
  const mine = k => !only || (R.keys.get(k) || { file: '' }).file.startsWith(only);
  const bad = R.bad.filter(b => !only || b[0].startsWith(only)), tw = twins(R.lines).filter(t => mine(t[0])), mute = uncalled(root, R.keys).filter(mine);
  const by = {}; let few = 0;
  for (const [k, d] of R.keys) {
    if (!mine(k)) continue;
    const n = (R.lines[k] || []).length; by[d.file] = by[d.file] || [0, 0]; by[d.file][0] += n; by[d.file][1] += d.n;
    if (n < d.n * 0.8) { few++; console.log('  足りない', k, n + '件（めやす ' + d.n + '）', d.desc || ''); }
  }
  for (const b of bad.slice(0, 60)) console.log('  直す', b.join(' ｜ '));
  for (const t of tw.slice(0, 40)) console.log('  語尾だけ違う', t.join(' ｜ '));
  for (const k of mute) console.log('  流れない場面 ' + k + ' ｜ src/stadium/audience.js がこの場面を呼んでいない（data/comments/README.md の「場面を足す」）');
  for (const f in by) console.log(f, by[f][0] + '件（めやす ' + by[f][1] + '）');
  const all = pieces(Object.fromEntries(Object.entries(R.lines).filter(([k]) => mine(k)))), uniq = new Set(all);
  console.log('合計 ' + all.length + '件・ちがう言葉 ' + uniq.size + '件・直すところ ' + bad.length + '・語尾だけ違う ' + tw.length + '・足りない場面 ' + few + '・流れない場面 ' + mute.length);
  process.exit(bad.length || tw.length || few || mute.length ? 1 : 0);
}

/* ============================================================
   四皇スタジアム：画面と同じ部品を、サーバーの中で動かす口

   審判を2つ書いたら「ひとりでは起きんのに、みんなで遊ぶと起きるズレ」が必ず出る。
   やけん src/ のファイルを1文字も変えず、build.js が <script> へ流し込むのと同じ順につないで動かす。

     const { loadShared } = require('./shared.js');
     const S = loadShared();     // { StCfg, StParty, StEngine, StAI, StMatch, StText, …, RNG, hash3, MOVES }
     S.trace(err)                // つないだ後の行番号を、元のファイルの行番号に直した文字

   部品の並びは tools/stadium_files.js の PURE が正。表に足せば、ここは何も直さんでよい。
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const TAG = 'stadium-shared';

/* 画面のほうは stadium.tpl.html の印の順。ここは音と画面だけの部品を抜いたもの */
const BASE = ['fx_core.js', 'fx_rebuilt_moves.js', 'move_range.js', 'moves.js', 'cost.js', 'anims.js', 'anims_rebuilt_moves.js'];
const MUST = ['config.js', 'extra.js', 'party.js', 'engine.js', 'ai.js', 'match.js'];      // 無いと試合ができんもの。ほかは無くても立ち上がる
const ALSO = ['RNG', 'hash3', 'TYPES', 'MOVES', 'STARTER_MOVES', 'COST', 'costOf', 'MOVE_RANGE', 'ANIMS'];

/* つなぐ材料。[見せる名前, 中身] の並び */
function parts(root) {
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  const { PURE } = require(path.join(root, 'tools', 'stadium_files.js'));
  const { genStarterSource } = require(path.join(root, 'tools', 'gen_starter.js'));
  const here = PURE.filter(f => fs.existsSync(path.join(root, 'src', 'stadium', f))), lost = MUST.filter(f => !here.includes(f));
  if (lost.length) throw new Error('試合に要る部品がありません: ' + lost.map(f => 'src/stadium/' + f).join(' '));
  return BASE.map(f => ['src/' + f, read('src/' + f)])
    .concat([['data/moves/library.json', genStarterSource(JSON.parse(read('data/moves/library.json')))]])
    .concat(here.map(f => ['src/stadium/' + f, read('src/stadium/' + f)]));
}

function loadShared(root) {
  const list = parts(root || ROOT), from = [];
  let line = 1, code = '';
  for (const [name, text] of list) { from.push([line, name]); code += text + '\n'; line += text.split('\n').length; }

  const trace = e => String(e && e.stack || e).replace(new RegExp(TAG + ':(\\d+)', 'g'), (all, n) => {
    const hit = from.filter(x => x[0] <= +n).pop();
    return hit ? hit[1] + ':' + (n - hit[0] + 1) : all;
  });

  /* 部品がいちばん外で作った名前（St〜）を拾って返す。PURE に部品が増えても、ここの表を直し忘れて undefined、が起きん */
  const names = ALSO.concat(list.flatMap(([, text]) => [...text.matchAll(/^(?:const|let|var|class|function)\s+(St[A-Z]\w*)/gm)].map(m => m[1])));
  code += 'return {' + [...new Set(names)].map(n => n + ': typeof ' + n + ' === "undefined" ? undefined : ' + n).join(', ') + '};';

  /* globalThis を身代わりにすり替える。部品どうしは globalThis.REBUILT_MOVE_META で受け渡しをしとるけん、
     そのまま動かすとサーバー全体（と、検査で一緒に動くほかの物）に名前が漏れる */
  const own = {};
  try {
    const out = vm.compileFunction(code, ['globalThis'], { filename: TAG }).call(own, own);
    return Object.assign(out, { trace });
  } catch (e) {
    const err = new Error('部品を読み込めませんでした\n' + trace(e));
    err.cause = e;
    throw err;
  }
}

module.exports = { loadShared, parts, ROOT };

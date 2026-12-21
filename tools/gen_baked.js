/* data/monsters/ の保存個体を、写真と鳴き声ごと1つのテキストにまとめる。
   使う所: build.js（スタジアムの HTML へ焼き込む）・server/arena.js（読むだけの口で配る）。

   **読むだけ。data/ には1文字も書かん。**
   写真と鳴き声は data URI にする —— dist/ は file:// で単体で開ける掟やけん、外のファイルを指せん。 */
const fs = require('fs');
const path = require('path');

const DATA_URI = (dir, m) => {
  const f = path.join(dir, m.file);
  if (!path.resolve(f).startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(f)) return null;
  return 'data:' + (m.mime || 'application/octet-stream') + ';base64,' + fs.readFileSync(f).toString('base64');
};

/* → [制作ツールの個体の形（images と cry.data が data URI）] 。並びはファイル名順で毎回同じ */
function readMonsters(root) {
  const dir = path.join(root, 'data', 'monsters');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    let m;
    try { m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { console.warn('[baked] 読めん個体を飛ばした:', f, e.message); continue; }
    const images = {};
    for (const k of Object.keys(m.images || {})) {
      const v = m.images[k];
      if (typeof v === 'string') images[k] = v;
      else if (v && v.file) { const u = DATA_URI(dir, v); if (u) images[k] = u; }
    }
    m.images = images;
    if (m.cry && m.cry.file) {
      const c = { ...m.cry, data: DATA_URI(dir, m.cry) };
      delete c.file; delete c.mime;
      m.cry = c.data ? c : null;
    }
    out.push(m);
  }
  return out;
}

/* <script> の中へそのまま置ける文字列。名前に </script> と書かれても HTML が切れんように < を逃がす */
const bakedSource = root => 'const ST_BAKED = ' + JSON.stringify(readMonsters(root)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + ';';

module.exports = { readMonsters, bakedSource };

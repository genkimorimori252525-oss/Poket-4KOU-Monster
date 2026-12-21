/* ============================================================
   四皇スタジアム：画面のファイルの配り口

   スマホはここから dist/ の HTML を読み込む。
   家のLANに口を開けるけん、「root の中のファイル以外は、どう頼まれても出さん」を第一にしとる。

     const { makeStatic } = require('./static.js');
     const serve = makeStatic({ root: 'dist', index: 'shioumon_stadium.html',
                                extra: { '/info': (req, res, query) => { … } } });
     http.createServer(serve)
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { pipeline } = require('stream');
const gzip = require('util').promisify(require('zlib').gzip);
const fsp = fs.promises;

const TYPE = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webm': 'video/webm', '.woff2': 'font/woff2'
};
const SHRINK = /^(text\/|application\/json|image\/svg)/;   // 縮む物だけ縮める。音と絵はもう縮んどる
const BIG = 16 * 1024 * 1024;          // これより大きいファイルは覚えず、読みながら流す
const CACHE_MAX = 64 * 1024 * 1024;    // 覚えておく量の合計

/* 通さん名前。. で始まる（.. も .git も）／\ と :（Windowsの区切り・ドライブ・隠れストリーム）／
   末尾の . と空白（Windowsは黙って同じファイルとみなす）／機器の名前（nul を開くと帰ってこんことがある） */
const DIRTY = /^\.|[\\:*?"<>|]|[. ]$|^(con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³]|conin\$|conout\$)(\.|$)/i;

/* URLの道を部品に割る。断るときは HTTP の番号を返す。
   「危ない形を直して通す」はせん。きれいな形しか通さん（直そうとすると、直し方の裏をかかれる） */
function split(raw) {
  let p;
  try { p = decodeURIComponent(raw); } catch (e) { return 400; }   // ほどくのは1回だけ。二重に包んだものは「そういう名前」のまま＝無い
  if (p[0] !== '/' || /[\x00-\x1f\x7f]/.test(p)) return 400;
  const seg = p.slice(1).split('/');
  if (seg.some(s => DIRTY.test(s))) return 403;
  return seg.includes('') ? 404 : seg;
}

const PAGE = {
  400: ['アドレスの形がおかしいようです', 'QRコードをもう一度読み取ってみてください。'],
  403: ['ここは開けません', 'QRコードをもう一度読み取ってみてください。'],
  404: ['ページが見つかりません', 'アドレスが少しちがうようです。QRコードをもう一度読み取るか、下のボタンから入ってください。'],
  405: ['その操作はできません', 'ページを開きなおしてください。'],
  416: ['ファイルの続きがありません', 'ページを開きなおしてください。'],
  500: ['サーバーで問題が起きました', '少し待ってから、もう一度開いてみてください。'],
  none: ['ゲームの画面がまだできていません', 'サーバーを動かしているパソコンで npm run build を実行してから、もう一度開いてください。']
};

/* 断りの1枚。スマホで開く人が見るけん、字は大きく、戻る道も付ける。
   アドレスの文字は載せん（載せると、細工したURLで好きな文字を出される） */
function sorry(req, res, code, extra, which) {
  const [title, text] = PAGE[which || code];
  const html = /text\/html/.test(req.headers.accept || '');
  const body = Buffer.from(!html ? title + '。' + text + '\n' :
    '<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>' +
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#12151c;color:#dfe6f0;font-family:"DotGothic16","Hiragino Kaku Gothic ProN","MS Gothic",sans-serif;line-height:1.9}' +
    'main{max-width:22em;padding:24px;word-break:auto-phrase;text-wrap:pretty}h1{font-size:22px;color:#ffc83a;margin:0 0 12px}p{margin:0 0 24px}code{font:inherit;color:#9fd0ff;white-space:nowrap}' +
    'a{display:inline-block;padding:10px 22px;border:2px solid #4a9cff;border-radius:6px;color:#fff;text-decoration:none}</style></head>' +
    '<body><main><h1>' + title + '</h1><p>' + text.replace('npm run build', '<code>$&</code>') + '</p>' + (which ? '' : '<a href="/">入口へもどる</a>') + '</main></body></html>');
  res.writeHead(code, Object.assign({
    'Content-Type': html ? TYPE['.html'] : TYPE['.txt'], 'Content-Length': body.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
  }, extra));
  res.end(req.method === 'HEAD' ? undefined : body);
}

const wantsGzip = h => String(h || '').split(',').some(t => { const m = /^\s*gzip\s*(?:;\s*q=([\d.]+))?\s*$/i.exec(t); return !!m && (m[1] === undefined || +m[1] > 0); });
const sameTag = (h, tag) => String(h || '').split(',').some(t => t.trim() === '*' || t.trim().replace(/^W\//, '') === tag.replace(/^W\//, ''));

function makeStatic(options) {
  const root = path.resolve(options.root), index = options.index || 'index.html';
  const extra = new Map(Object.entries(options.extra || {}));
  const onError = options.onError || (e => console.error('[static]', e));
  const cache = new Map();             // 実際の場所 → {stamp, size, job}。後ろほど最近使った
  let kept = 0;

  /* 近道（シンボリックリンク等）を全部たどった先で、root の中かどうかを見る。見た目の道だけでは分からんけん */
  async function find(seg) {
    try {
      const base = await fsp.realpath(root), real = await fsp.realpath(path.join(base, ...seg));
      const rel = path.relative(base, real);
      if (path.isAbsolute(rel) || rel.split(path.sep).some(s => !s || s[0] === '.')) return null;
      const st = await fsp.stat(real);
      return st.isFile() ? { real, st } : null;
    } catch (e) { return null; }
  }

  function forget(real) { const c = cache.get(real); if (c) { kept -= c.size; cache.delete(real); } }

  /* 読んで縮めるのは1回だけ。同時に何人来ても同じ1つの仕事を待つ（QRを出した瞬間に全員いっぺんに来るけん）。
     ビルドし直したら日付か大きさが変わるけん、立てたままでも新しいのが出る */
  function load(real, st, type) {
    const stamp = st.mtimeMs + '-' + st.size, hit = cache.get(real);
    if (hit && hit.stamp === stamp) { cache.delete(real); cache.set(real, hit); return hit.job; }
    forget(real);
    const job = (async () => {
      const body = await fsp.readFile(real);
      const gz = SHRINK.test(type) && body.length > 1024 ? await gzip(body) : null;
      return { body, gz, tag: '"' + createHash('sha1').update(body).digest('base64').slice(0, 20) + '"' };
    })();
    cache.set(real, { stamp, size: st.size * 2, job });
    kept += st.size * 2;
    job.catch(() => forget(real));
    for (const k of cache.keys()) { if (kept <= CACHE_MAX || k === real) break; forget(k); }
    return job;
  }

  async function handle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sorry(req, res, 405, { Allow: 'GET, HEAD', Connection: 'close' });
    const q = req.url.search(/[?#]/), raw = q < 0 ? req.url : req.url.slice(0, q);
    const fn = extra.get(raw);
    if (fn) return fn(req, res, new URLSearchParams(q < 0 ? '' : req.url.slice(q + 1)));

    const seg = raw === '/' ? index.split('/') : split(raw);
    if (typeof seg === 'number') return sorry(req, res, seg);
    const hit = await find(seg);
    if (!hit) {
      if (raw === '/favicon.ico') { res.writeHead(204, { 'Cache-Control': 'max-age=86400' }); return res.end(); }   // ブラウザが勝手に取りに来るだけ。404にするとコンソールが赤くなる
      return sorry(req, res, 404, null, raw === '/' ? 'none' : '');
    }

    const { real, st } = hit, type = TYPE[path.extname(real).toLowerCase()] || 'application/octet-stream';
    const small = st.size <= BIG, file = small ? await load(real, st, type) : { tag: 'W/"' + st.mtimeMs.toString(36) + '-' + st.size.toString(36) + '"' };
    const shrinks = SHRINK.test(type), zip = file.gz && wantsGzip(req.headers['accept-encoding']);
    const tag = shrinks ? 'W/' + file.tag.replace(/^W\//, '') : file.tag;     // 縮めた版と元の版で中身のバイトは違うけん、「意味は同じ」の印にする
    const head = { 'ETag': tag, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };   // 毎回「変わった？」と聞かせる。変わっとらんなら304で済む
    if (shrinks) head.Vary = 'Accept-Encoding';
    if (req.headers['if-none-match'] !== undefined && sameTag(req.headers['if-none-match'], tag)) { res.writeHead(304, head); return res.end(); }

    head['Content-Type'] = type;
    const size = zip ? file.gz.length : small ? file.body.length : st.size;
    let from = 0, to = size - 1, code = 200;
    if (!shrinks) {                    // 音は「途中から」を頼まれる。答えんと iPhone は鳴らさん
      head['Accept-Ranges'] = 'bytes';
      const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''), same = req.headers['if-range'];
      const sane = r && (r[1] || r[2]) && !(r[1] && r[2] && +r[1] > +r[2]);      // 形が変な頼みは、無かったことにして全部渡す（規格どおり）
      if (sane && (same === undefined || same === tag && tag[0] === '"')) {
        from = r[1] ? +r[1] : Math.max(0, size - r[2]);
        to = r[1] && r[2] ? Math.min(+r[2], size - 1) : size - 1;
        if (from >= size) return sorry(req, res, 416, { 'Content-Range': 'bytes */' + size });
        code = 206; head['Content-Range'] = 'bytes ' + from + '-' + to + '/' + size;
      }
    }
    if (zip) head['Content-Encoding'] = 'gzip';
    head['Content-Length'] = to - from + 1;
    res.writeHead(code, head);
    if (req.method === 'HEAD') return res.end();
    if (small) return res.end(zip ? file.gz : code === 206 ? file.body.subarray(from, to + 1) : file.body);
    pipeline(fs.createReadStream(real, { start: from, end: to }), res, () => {});   // 途中で帰られても騒がん
  }

  /* 何が起きても投げ返さん。1人の変な頼みごとで、試合ごとサーバーが落ちたらいかんけん */
  return async function serve(req, res) {
    res.on('error', () => {});
    try { await handle(req, res); }
    catch (e) {
      try { onError(e); if (res.headersSent) res.destroy(); else sorry(req, res, 500); } catch (e2) { res.destroy(); }
    }
  };
}

module.exports = { makeStatic };

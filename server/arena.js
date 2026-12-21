#!/usr/bin/env node
/* ============================================================
   四皇スタジアム：みんなで遊ぶためのサーバー（npm run arena）

   このPCで立てて、友達は同じWi-FiのスマホでQRコードを読むだけ。
   配るのは dist/ の中と、読むだけの口2つ（/arena/info・/arena/monsters.json）。**ファイルには何も書かん。**

     node server/arena.js                 … ポート 8787（ふさがっとったら次の番号を順に試す）
     node server/arena.js --port 9000     … PORT=9000 でも同じ

   検査からは startArena() で呼ぶ（tools/verify_stadium_net.js）。
     const a = await startArena({ port: 0, clock });   …   await a.close();
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { createHash } = require('crypto');
const gzip = require('util').promisify(require('zlib').gzip);
const { attach } = require('./ws.js');
const { makeStatic } = require('./static.js');
const { lanUrls, terminalQR } = require('./lan.js');
const { loadShared, ROOT } = require('./shared.js');
const { Arena, VER } = require('./rooms.js');
const { readMonsters } = require('../tools/gen_baked.js');

const NAME = '四皇スタジアム', PORT = 8787, TRIES = 20, PAGE = 'shioumon_stadium.html';

/* ---------- data/monsters ---------- */
/* 名前・大きさ・日付が1つでも変わったら読み直す。にーくらが制作ツールで直した子が、立てたままのサーバーにも出てくる */
function monsterShelf(root, S, warn) {
  const dir = path.join(root, 'data', 'monsters');
  let mark = null, raw = [], pool = [], body = null;
  const stamp = () => {
    try { return fs.readdirSync(dir, { recursive: true }).map(String).sort().map(f => { const s = fs.statSync(path.join(dir, f)); return f + s.size + '/' + s.mtimeMs; }).join('\n'); }
    catch (e) { return ''; }
  };
  function fresh() {
    const now = stamp();
    if (now === mark) return;
    try { raw = readMonsters(root); } catch (e) { warn('data/monsters を読めませんでした: ' + e.message); }
    mark = now; body = null;
    const rent = S.StRental ? S.StRental.LIST.map(r => S.StParty.fromRental(r, { uid: 'rental:' + r.id })) : [];
    pool = rent.concat(raw.map(m => S.StParty.fromMaker(m, { uid: 'baked:' + (m.name || m.id), src: 'baked' })));
  }
  fresh();
  return {
    pool() { fresh(); return pool; },
    /* 絵ごとで数百KBになるけん、縮めるのは中身が変わった時の1回だけ */
    page() {
      fresh();
      if (!body) { const b = Buffer.from(JSON.stringify(raw)); body = gzip(b).then(gz => ({ b, gz, tag: 'W/"' + createHash('sha1').update(b).digest('base64url').slice(0, 20) + '"' })); }
      return body;
    }
  };
}

/* ---------- 画面のファイルが新しいか ---------- */
/* 日付で見ると、git で取ってきただけで「古い」と騒ぐ。build.js は部品をそのままの文字で埋め込むけん、
   いまの部品が HTML の中にそっくり入っとるかを見れば確実に分かる。→ {state:'ok'|'none'|'old', files:[違うもの]} */
function checkPage(root, file) {
  const lf = s => s.replace(/\r\n/g, '\n');            // Windows の git は、取ってくる時に改行を書きかえることがある
  let html;
  try { html = lf(fs.readFileSync(file, 'utf8')); } catch (e) { return { state: 'none', files: [] }; }
  const read = f => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { return null; } };
  const tpl = read('src/stadium.tpl.html') || '', files = [];
  const see = (name, text) => { if (text && text.trim() && !html.includes(lf(text))) files.push(name); };
  try {
    for (const f of require(path.join(root, 'tools', 'stadium_files.js')).ALL) see('src/stadium/' + f, read('src/stadium/' + f));
    if (tpl.includes('/*__BAKED__*/')) see('data/monsters', require(path.join(root, 'tools', 'gen_baked.js')).bakedSource(root));
    if (tpl.includes('/*__COMMENTS__*/')) see('data/comments', require(path.join(root, 'tools', 'gen_comments.js')).commentsSource(root));
    if (tpl.includes('/*__STARTER__*/')) see('data/moves/library.json', require(path.join(root, 'tools', 'gen_starter.js')).genStarterSource(JSON.parse(read('data/moves/library.json'))));
    for (const f of ['store_bridge.js', 'fx_core.js', 'fx_rebuilt_moves.js', 'roster.js', 'sfx_bank.js', 'move_range.js', 'moves.js', 'cost.js', 'anims.js', 'anims_rebuilt_moves.js', 'audio_ui.js']) see('src/' + f, read('src/' + f));
    if (lf(tpl).split(/\/\*__[A-Z_]+__\*\//).some(x => x.trim() && !html.includes(x))) files.push('src/stadium.tpl.html');
  } catch (e) { /* 確かめる側が転んだだけ。そこまでに分かった分で答える */ }
  return { state: files.length ? 'old' : 'ok', files };
}

/* ---------- 立てる ---------- */
function listen(server, port, tries, onSkip) {
  return new Promise((ok, ng) => {
    const go = () => {
      const bad = e => {
        /* EACCES は Windows でよくある（Hyper-V が番号をまとめて押さえとる）。どっちも「次を試す」でよい */
        if ((e.code === 'EADDRINUSE' || e.code === 'EACCES') && port && tries-- > 1 && port < 65535) { onSkip(port); port++; go(); } else ng(e);
      };
      server.once('error', bad);
      server.listen(port, () => { server.removeListener('error', bad); ok(server.address().port); });
    };
    go();
  });
}

/* o = {port, tries, root, dist, page, clock, seed, log, warn, wsOptions}。返り値の close() で全部片付く */
async function startArena(o) {
  o = o || {};
  const root = o.root || ROOT, dist = o.dist || path.join(root, 'dist'), page = o.page || PAGE;
  const log = o.log || (() => {}), warn = o.warn || (m => console.warn('[arena]', m));
  const S = loadShared(root), shelf = monsterShelf(root, S, warn);

  /* 同じ失敗で端末を埋めん。相手がわざと転ばせに来とる時もある。中身（誰が・何を）は書かん */
  const told = new Map();
  const onError = e => {
    const k = String(e && e.message || e).slice(0, 120), n = (told.get(k) || 0) + 1;
    if (told.size > 200) told.clear();
    told.set(k, n);
    if (n <= 3 || n % 1000 === 0) warn((n > 1 ? '(' + n + '回目) ' : '') + S.trace(e));
  };

  const arena = new Arena({ S, clock: o.clock, seed: o.seed, pool: () => shelf.pool(), log, onError });
  let port = 0;
  const json = (res, code, x) => { const b = Buffer.from(JSON.stringify(x)); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(b); };
  const serve = makeStatic({
    root: dist, index: page, onError,
    extra: {
      /* 画面は開く時に「制作ツールの保存の口はあるか」をここへ聞く（src/store_bridge.js）。無い、と静かに答える */
      '/__shell/data-index': (req, res) => { res.writeHead(204, { 'Cache-Control': 'no-store' }); res.end(); },
      /* 画面が「みんなで遊ぶサーバーから配られとるか」を確かめる口。urls はスマホで開ける住所（いちばん届きそうな順） */
      '/arena/info': (req, res) => {
        const L = lanUrls(port);
        json(res, 200, { ok: true, name: NAME, ver: VER, urls: L.map(p => p.url), places: L.map(p => ({ url: p.url, kind: p.kind, label: p.label })), ...arena.info() });
      },
      '/arena/monsters.json': async (req, res) => {
        const f = await shelf.page(), zip = /\bgzip\b/.test(req.headers['accept-encoding'] || ''), b = zip ? f.gz : f.b;
        const head = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', 'ETag': f.tag, 'Vary': 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff' };
        if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, head); res.end(); return; }
        if (zip) head['Content-Encoding'] = 'gzip';
        head['Content-Length'] = b.length;
        res.writeHead(200, head); res.end(req.method === 'HEAD' ? undefined : b);
      }
    }
  });
  const server = http.createServer(serve);
  const wss = attach(server, { ...o.wsOptions, path: '/arena', onConnect: conn => arena.connect(conn), onError });
  try { port = await listen(server, o.port == null ? PORT : o.port, o.tries || TRIES, p => warn('ポート ' + p + ' は使えませんでした。次の番号を試します')); }
  catch (e) { arena.close(); await wss.close(); throw e; }
  server.on('error', onError);

  let closing = null;
  return {
    port, url: 'http://localhost:' + port + '/', get urls() { return lanUrls(port); },
    arena, http: server, wss, S, page: () => checkPage(root, path.join(dist, page)),
    close() {
      return closing = closing || (async () => {
        arena.close();
        const done = new Promise(ok => server.close(ok));    // 新しい客を止めてから、
        await wss.close(1001, 'サーバーを終了しました');     // 居る人に告げて、
        if (server.closeAllConnections) server.closeAllConnections();   // 画面を開いたままのブラウザの線を切る（待つと何十秒も終わらん）
        await done;
      })();
    }
  };
}

/* ---------- 端末から使うとき ---------- */
function portOf(argv, env) {
  const i = argv.findIndex(a => a === '--port' || a === '-p'), eq = argv.find(a => a.startsWith('--port='));
  const v = i >= 0 ? argv[i + 1] : eq ? eq.slice(7) : env.PORT;
  if (v === undefined || v === '') return PORT;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
}

async function main() {
  const port = portOf(process.argv.slice(2), process.env), out = s => console.log(s), clock = () => new Date().toTimeString().slice(0, 5);
  if (port === null) { console.error('ポートの番号は 1〜65535 で指定してください（例: node server/arena.js --port 9000）'); process.exitCode = 1; return; }
  let a;
  try { a = await startArena({ port, log: m => out('  ' + clock() + '  ' + m), warn: m => console.warn('  [注意] ' + m) }); }
  catch (e) {
    console.error('サーバーを立てられませんでした。\n' + (e.code === 'EADDRINUSE' || e.code === 'EACCES' ? 'ポート ' + port + ' から ' + TRIES + ' 個ぶん、どれも使えません。--port で別の番号を指定してください。' : e.message));
    process.exitCode = 1; return;
  }

  /* 最後の砦。ここまで漏れてくるのは不具合やけど、1つ転んだだけで全員の試合を消さん */
  process.on('uncaughtException', e => console.error('  [問題]', a.S.trace(e)));
  process.on('unhandledRejection', e => console.error('  [問題]', a.S.trace(e)));

  const urls = a.urls, near = urls.filter(p => p.kind !== 'tailscale'), wide = s => out('\n' + s);
  wide('  ' + NAME + '：みんなで遊ぶサーバー');
  wide('  このパソコンで開く   ' + a.url);
  if (urls.length) {
    out('  スマホで開く         ' + urls.map(p => p.url + '  （' + p.label + '）').join('\n                       '));
    wide(terminalQR(urls[0].url).split('\n').map(l => '  ' + l).join('\n'));
    wide('  スマホのカメラでQRコードを読み取ってください。');
    if (near.length) out('  このパソコンと同じWi-Fiにつないでおく必要があります。');
    out('  開かないときは、パソコンのファイアウォールで Node.js の通信を許可してください。');
  } else wide('  スマホ用の住所が見つかりませんでした。パソコンをWi-FiかLANにつないでから、もう一度起動してください。');

  const p = a.page();
  if (p.state === 'none') wide('  [注意] ゲームの画面（dist/' + PAGE + '）がまだありません。\n         別の端末で npm run build を実行してください。サーバーはこのままで大丈夫です。');
  if (p.state === 'old') wide('  [注意] ゲームの画面（dist/' + PAGE + '）が古いようです。\n         変わったもの: ' + p.files.slice(0, 4).join('、') + (p.files.length > 4 ? ' など' + p.files.length + '個' : '') + '\n         npm run build を実行してから、画面を開きなおしてください。');
  wide('  終わるときは Ctrl + C を押してください。\n');

  let bye = false;
  const stop = () => {
    if (bye) process.exit(1);                          // 2回押された。待たずに終わる
    bye = true;
    out('\n  サーバーを閉じています…');
    setTimeout(() => process.exit(0), 4000).unref();   // 返事をせん線が残っとっても、ここまでには必ず終わる
    a.close().then(() => { out('  閉じました。おつかれさまでした。'); process.exit(0); }, e => { console.error(e); process.exit(1); });
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, stop);
}

if (require.main === module) main();
module.exports = { startArena, checkPage, portOf };

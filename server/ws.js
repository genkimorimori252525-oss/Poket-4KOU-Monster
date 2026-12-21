/* ============================================================
   四皇スタジアム：WebSocket の口（RFC 6455 のサーバー側だけ）

   外の部品を入れん決まりやけん、要るぶんだけ自前で持つ。
   文字だけ・圧縮なし。スマホのブラウザが必ず話せる、いちばん小さい形。
   部屋や試合のことは何も知らん（それは上に乗る arena.js の仕事）。

     const { attach, prepare } = require('./ws.js');
     const wss = attach(httpServer, { path: '/arena', onConnect(conn, req) {
       conn.on('message', text => …);  conn.on('close', (code, reason) => …);  conn.send({ t: 'welcome' });
     } });

   ここの約束は1つ: **よそから何が届いても、プロセスは落とさん。**
   1人の変な通信で全員の試合が消えるのが、いちばん白けるけん。
   ============================================================ */
'use strict';
const { createHash } = require('crypto');
const { STATUS_CODES } = require('http');

const DEFAULTS = {
  path: '/arena',
  maxPayload: 2 * 1024 * 1024,    // 1通の上限。分割で届いたぶんは合計で見る
  maxBuffered: 16 * 1024 * 1024,  // 送り残しの上限。絵入りの持ち物は4人ぶんで8MBになりうるけん、その倍は待つ
  maxClients: 200,
  maxPerIp: 32,
  checkOrigin: true,              // true / false / (origin, req) => bool
  pingEvery: 15000,               // 0 で止まる
  onConnect: null,                // (conn, req)
  onError: null                   // (err, conn) 上に乗っとる側のバグ。既定は console.error
};

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';   // 規格で決まっとる合言葉
const SLICE = 64 * 1024;      // ソケットへ1回に渡す量
const KEEP = 64 * 1024;       // 受け皿がこれより大きく育ったら、使い終わりに手放す
const HEFT = 128;             // 送り待ち1個につく入れ物の重さ（だいたい）
const LINGER = 3000;          // 閉じると決めてから、相手の返事を待つ上限
const MISS = 2;               // 続けてこれだけ返事が無かったら、もうおらんとみなす
const BEAT = Symbol('beat');  // 見回りの入口。上に乗っとる側から見えんように名前を隠す

const TEXT = 1, BINARY = 2, CLOSE = 8, PING = 9, PONG = 10;

/* ---- 送る側の1フレーム（サーバーからは覆いをかけん） ---- */
function frame(op, len, fill) {
  const h = len < 126 ? 2 : len < 65536 ? 4 : 10, f = Buffer.allocUnsafe(h + len);
  f[0] = 0x80 | op;
  if (h === 2) f[1] = len;
  else if (h === 4) { f[1] = 126; f.writeUInt16BE(len, 2); }
  else { f[1] = 127; f.writeUInt32BE(Math.floor(len / 4294967296), 2); f.writeUInt32BE(len >>> 0, 6); }
  fill(f, h);
  return f;
}
const textFrame = s => frame(TEXT, Buffer.byteLength(s), (f, at) => f.write(s, at));
const asText = x => typeof x === 'string' ? x : JSON.stringify(x);
const PING_FRAME = frame(PING, 0, () => {});

/* 同じ中身を大勢へ配るとき用。先に1回だけ組み立てて使い回す
   （観戦者20人に同じ絵入りデータを20回 JSON.stringify すると、その間ずっと全員が止まる） */
class Prepared { constructor(x) { this.frame = textFrame(asText(x)); } }
const prepare = x => x instanceof Prepared ? x : new Prepared(x);

/* 壊れた文字は直さず断る。頭の BOM も消さん（送られた通りに渡す） */
const newDecoder = () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
let utf8 = newDecoder();
function decode(buf) {
  try { return utf8.decode(buf); }
  catch (e) { utf8 = newDecoder(); return null; }      // 失敗のあと中に状態が残る Node があるけん、作り直す
}

/* 相手に送ってよい／相手から来てよい終了番号。1005・1006・1015 は「線の上に書いたらいかん」番号 */
const okCode = c => c >= 1000 && c <= 1014 && c !== 1004 && c !== 1005 && c !== 1006 || c >= 3000 && c <= 4999;

/* ============================================================
   1本の接続
   ============================================================ */
class Conn {
  #hub; #sock; #ip; #on = { message: [], close: [] };
  #alive = true;            // false ＝ どちらかが「閉じる」と言った後
  #deaf = false;            // true ＝ もう読まん（届いたぶんは捨てる）
  #code = 1006; #reason = '';
  #timer = null; #over = false;

  /* 受ける側 */
  #head = Buffer.alloc(14); #got = 0; #need = 2;       // いま集めとるヘッダ
  #op = 0; #fin = false; #left = 0; #mask = Buffer.alloc(4); #turn = 0;   // いま読んどるフレーム
  #ctl = Buffer.alloc(125); #ctlLen = 0;               // 制御フレームは分割の途中に割り込んでくるけん、器を分ける
  #msg = null; #msgLen = 0; #inMsg = false;            // 組み立て中の1通

  /* 送る側 */
  #queue = []; #out = 0; #busy = false; #last = false;
  #sent = 0;                                           // これまでに流し終わった量
  #mark = 0; #heard = 0; #miss = 0;                    // 前の見回りのとき／最後に何か届いたとき の #sent と、返事が無かった回数

  constructor(hub, sock, id, ip) {
    this.#hub = hub; this.#sock = sock; this.#ip = ip;
    this.id = id; this.ip = ip;                        // 外に見せる写し。書き換えられても数えは狂わん
    sock.on('data', b => {
      this.#miss = 0; this.#heard = this.#sent;
      if (this.#deaf) return;
      try { this.#feed(b); } catch (e) { hub.oops(e, this); this.#drop(1011, 'サーバーの中で問題が起きました'); }
    });
    sock.on('end', () => { if (this.#alive) this.#drop(1006, ''); else this.#bye(); });
    sock.on('close', () => this.#gone());
  }

  get alive() { return this.#alive; }
  get bufferedAmount() { return this.#out; }

  on(ev, fn) {
    if (!this.#on[ev]) throw new TypeError('知らないイベントです: ' + ev);
    this.#on[ev].push(fn); return this;
  }
  off(ev, fn) { if (this.#on[ev]) this.#on[ev] = this.#on[ev].filter(f => f !== fn); return this; }

  /* 文字列か、JSONにできる物か、prepare() したもの。もう送れん相手なら false */
  send(x) {
    if (!this.#alive) return false;
    return this.#put(x instanceof Prepared ? x.frame : textFrame(asText(x)));
  }

  /* 行儀よく閉じる。溜まっとるぶんを流してから「閉じる」を送り、相手の返事を少しだけ待つ */
  close(code, reason) {
    if (!this.#alive) return;
    const r = [...String(reason == null ? '' : reason).slice(0, 200)];
    while (Buffer.byteLength(r.join('')) > 123) r.pop();   // 規格の上限。文字の途中では切らん
    this.#farewell(okCode(code) ? code : 1000, r.join(''));
  }

  /* 返事を待たずに切る */
  terminate() { this.#drop(1006, ''); }

  /* ---- 受ける ---- */

  /* 届いたぶんを頭から順に食う。1フレームが何個に割れて来ても、何個まとめて来ても、通る道は同じ */
  #feed(b) {
    let p = 0;
    while (p < b.length && !this.#deaf) {
      if (this.#left) { p = this.#body(b, p); continue; }
      const n = Math.min(this.#need - this.#got, b.length - p);
      b.copy(this.#head, this.#got, p, p + n);
      this.#got += n; p += n;
      if (this.#got === this.#need) this.#header();
    }
  }

  #header() {
    const h = this.#head, len7 = h[1] & 127;
    if (this.#need === 2) {                            // 最初の2バイトだけで断れるものは、中身を待たずに断る
      const op = h[0] & 15, fin = h[0] > 127;
      if (h[0] & 0x70) return this.#fail(1002, '約束していない拡張です');
      if (h[1] < 128) return this.#fail(1002, '覆いのないデータです');
      if (op === BINARY) return this.#fail(1003, '文字だけ送れます');
      if (op > PONG || op > BINARY && op < CLOSE) return this.#fail(1002, '知らない種類のデータです');
      if (op >= CLOSE && (!fin || len7 > 125)) return this.#fail(1002, '制御フレームの形が変です');
      if (op < CLOSE && (op === 0) !== this.#inMsg) return this.#fail(1002, '分割の順番が変です');
      this.#op = op; this.#fin = fin;
      this.#need = 6 + (len7 === 126 ? 2 : len7 === 127 ? 8 : 0);
      return;
    }
    let len = len7, at = 2;
    if (len7 === 126) { len = h.readUInt16BE(2); at = 4; }
    if (len7 === 127) { len = h.readUInt32BE(2) * 4294967296 + h.readUInt32BE(6); at = 10; }
    if (len7 === 126 && len < 126 || len7 === 127 && (len < 65536 || h[2] > 127)) return this.#fail(1002, '長さの書き方が変です');
    h.copy(this.#mask, 0, at, at + 4);
    this.#got = 0; this.#need = 2; this.#turn = 0; this.#left = len;
    if (this.#op < CLOSE) {
      if (this.#msgLen + len > this.#hub.opt.maxPayload) return this.#fail(1009, 'データが大きすぎます');
      this.#inMsg = true;
    }
    if (!len) this.#frameEnd();
  }

  #body(b, p) {
    const n = Math.min(this.#left, b.length - p), m = this.#mask, t = this.#turn;
    if (this.#op >= CLOSE) {
      for (let i = 0; i < n; i++) this.#ctl[this.#ctlLen + i] = b[p + i] ^ m[t + i & 3];
      this.#ctlLen += n;
    } else if (this.#alive) {                          // 閉じると言った後の本文は、数だけ数えて捨てる
      this.#grow(this.#msgLen + n);
      const d = this.#msg, o = this.#msgLen;
      for (let i = 0; i < n; i++) d[o + i] = b[p + i] ^ m[t + i & 3];
      this.#msgLen += n;
    }
    this.#turn = t + n & 3; this.#left -= n;
    if (!this.#left) this.#frameEnd();
    return p + n;
  }

  /* 受け皿は「届いた量」に合わせて倍々に育てる。
     相手が名乗った長さを信じて先に確保すると、口だけの接続に空のメモリを食いつぶされる */
  #grow(want) {
    const have = this.#msg ? this.#msg.length : 0;
    if (want <= have) return;
    const d = Buffer.allocUnsafe(Math.min(Math.max(want, have * 2, 1024), Math.max(want, this.#hub.opt.maxPayload)));
    if (this.#msgLen) this.#msg.copy(d, 0, 0, this.#msgLen);
    this.#msg = d;
  }

  #frameEnd() {
    if (this.#op >= CLOSE) return this.#control();
    if (!this.#fin) return;
    const d = this.#msg, n = this.#msgLen;
    this.#inMsg = false; this.#msgLen = 0;
    if (d && d.length > KEEP) this.#msg = null;
    if (!this.#alive) return;
    const text = n ? decode(d.subarray(0, n)) : '';
    if (text === null) return this.#fail(1007, '文字コードが壊れています');
    this.#emit('message', text);
  }

  #control() {
    const d = this.#ctl.subarray(0, this.#ctlLen); this.#ctlLen = 0;
    if (this.#op === PING && this.#alive) this.#put(frame(PONG, d.length, (f, at) => d.copy(f, at)));
    if (this.#op !== CLOSE) return;                    // PONG は「何か届いた」だけで役目が済んどる
    let code = 1005, reason = '';
    if (d.length) {
      code = d.length > 1 ? d.readUInt16BE(0) : 0;
      if (!okCode(code)) return this.#fail(1002, '終了番号が変です');
      reason = decode(d.subarray(2));
      if (reason === null) return this.#fail(1007, '文字コードが壊れています');
    }
    this.#deaf = true;
    if (this.#alive) { this.#farewell(code, ''); this.#reason = reason; }   // 同じ番号を返すのが決まり
    this.#bye();
  }

  /* ---- 閉じる ---- */

  #farewell(code, reason) {
    this.#alive = false; this.#code = code; this.#reason = reason;
    const r = Buffer.from(reason), body = code === 1005 ? 0 : 2 + r.length;
    this.#queueUp(frame(CLOSE, body, (f, at) => { if (body) { f.writeUInt16BE(code, at); r.copy(f, at + 2); } }));
    this.#timer = setTimeout(() => this.#sock.destroy(), LINGER);
    this.#timer.unref();
  }

  /* 約束を破った相手。理由を告げて、あとは読まずに閉じる。
     すぐ壊すと、読み残しのせいで理由ごと消える（RSTになる）けん、少し流しながら待つ */
  #fail(code, reason) {
    this.#deaf = true;
    if (this.#alive) this.#farewell(code, reason);
    this.#bye();
  }

  #bye() { this.#last = true; this.#pump(); }

  #drop(code, reason) {
    if (this.#over) return;
    if (this.#alive) { this.#alive = false; this.#code = code; this.#reason = reason; }
    this.#deaf = true;
    this.#sock.destroy();
  }

  #gone() {
    if (this.#over) return;
    this.#over = true; this.#alive = false; this.#deaf = true;
    clearTimeout(this.#timer);
    this.#queue = []; this.#out = 0; this.#msg = null;
    this.#hub.leave(this, this.#ip);                   // 先に名簿から消す。close を聞いた側が数えたとき、もうおらんように
    this.#emit('close', this.#code, this.#reason);
  }

  /* ---- 送る ---- */

  #put(f) {
    /* 1通の大きさやのうて「溜めた量」で見る（大きい1通は、元気な相手にも送るけん）。
       細かいのが山ほど溜まった時は中身より入れ物のほうが重い。それも数える */
    if (this.#out + this.#queue.length * HEFT > this.#hub.opt.maxBuffered) {
      this.#drop(1006, '受け取りが追いついていません');
      return false;
    }
    this.#queueUp(f);
    return true;
  }
  #queueUp(f) { this.#queue.push(f); this.#out += f.length; this.#pump(); }

  /* 1かたまり流れ切ったのを見てから、次を渡す。
     まとめて渡すと途中が見えんで、「回線が遅い人」と「もうおらん人」の見分けがつかん */
  #pump() {
    if (this.#busy || this.#over) return;
    const q = this.#queue;
    if (!q.length) { if (this.#last) this.#sock.end(); return; }
    let b = q[0];
    if (b.length > SLICE) { q[0] = b.subarray(SLICE); b = b.subarray(0, SLICE); }
    else {                                             // 細かいのは束ねる。弾幕は小さいのが山ほど来るけん
      let k = 1, n = b.length;
      while (k < q.length && n + q[k].length <= SLICE) n += q[k++].length;
      const take = q.splice(0, k);
      if (k > 1) b = Buffer.concat(take, n);
    }
    this.#busy = true;
    this.#sock.write(b, err => {
      this.#busy = false;
      if (err || this.#over) return;
      this.#out -= b.length; this.#sent += b.length;
      this.#pump();
    });
  }

  /* 見回り（hub が pingEvery ごとに呼ぶ）。
     「何秒たったか」やのうて「何回返事が無かったか」で数える。
     時計で見ると、PCがスリープから戻った瞬間に全員まとめて切ってしまうけん */
  [BEAT]() {
    if (!this.#alive) return;
    const slow = this.#out > SLICE && this.#sent !== this.#mark;   // 溜まっとるのが減りよる＝遅いだけで、おる
    this.#mark = this.#sent;
    if (slow) { this.#miss = 0; return; }
    /* こっちの手を離れても、OSの中にまだ数MB溜まっとることがある（ping はその後ろに並ぶ）。
       大きいのを送った直後は、1MBにつき1回ぶん長く待つ */
    const extra = Math.min(4, Math.floor((this.#sent - this.#heard) / 1048576));
    if (this.#miss >= MISS + extra) return this.#drop(1006, '反応がありません');
    this.#miss++;
    if (this.#out <= SLICE) this.#queueUp(PING_FRAME);
  }

  #emit(ev, ...args) { for (const fn of this.#on[ev]) this.#hub.call(fn, this, args); }
}

/* ============================================================
   受付
   ============================================================ */

/* ブラウザは Origin（どのページから来たか）を必ず付けてくる。自分が配ったページ以外は断る。
   これが無いと、よそのサイトを開いただけで、その裏から部屋を操作される */
function sameOrigin(origin, host) {
  try {
    const u = new URL(origin);
    return /^https?:$/.test(u.protocol) && !!host && u.host === new URL(u.protocol + '//' + host).host;
  } catch (e) { return false; }
}

function refuse(sock, code, text, extra) {
  const body = Buffer.from(text + '\n');
  sock.end(Buffer.concat([Buffer.from('HTTP/1.1 ' + code + ' ' + STATUS_CODES[code] + '\r\nConnection: close\r\n' +
    'Content-Type: text/plain; charset=utf-8\r\nContent-Length: ' + body.length + '\r\n' + (extra || '') + '\r\n'), body]));
  sock.resume();                                       // 読み残しがあると、断った理由が相手に届く前に線が切れる
  const t = setTimeout(() => sock.destroy(), 1000); t.unref();
  sock.on('close', () => clearTimeout(t));
}

function attach(server, options) {
  const opt = Object.assign({}, DEFAULTS);
  for (const k in options) if (options[k] !== undefined) opt[k] = options[k];   // 設定の書き漏れ（undefined）で上限が消えたらいかん
  const clients = new Set(), perIp = new Map();
  let nextId = 1, closing = null, whenEmpty = null;

  const hub = {
    opt,
    oops(err, conn) {
      try { (opt.onError || (e => console.error('[ws]', e)))(err, conn); } catch (e) { console.error('[ws]', e); }
    },
    /* 上に乗っとる側が投げても、ここで受け止めて次へ進む。async の失敗も拾う（拾わんとプロセスが落ちる） */
    call(fn, conn, args) {
      try {
        const r = fn.apply(conn, args);
        if (r && typeof r.then === 'function') r.then(null, e => hub.oops(e, conn));
        return true;
      } catch (e) { hub.oops(e, conn); return false; }
    },
    leave(conn, ip) {
      if (!clients.delete(conn)) return;
      const n = perIp.get(ip) - 1;
      if (n > 0) perIp.set(ip, n); else perIp.delete(ip);
      if (whenEmpty && !clients.size) whenEmpty();
    }
  };

  function onUpgrade(req, sock, head) {
    sock.on('error', () => {});                        // このあと必ず close が来る。受け手がおらんと、これだけでプロセスが落ちる
    const h = req.headers, key = h['sec-websocket-key'] || '', ip = String(sock.remoteAddress || '').replace(/^::ffff:(?=\d+\.)/i, '');
    if (!ip) return sock.destroy();                    // 名乗り終わる前におらんくなった
    if (closing) return refuse(sock, 503, 'サーバーを終了しています');
    if (req.url.split('?')[0] !== opt.path) return refuse(sock, 404, 'ここには何もありません');
    if (req.method !== 'GET' || req.httpVersion !== '1.1' || !/(^|,)\s*websocket\s*(,|$)/i.test(h.upgrade || '')) return refuse(sock, 400, 'WebSocket の接続ではありません');
    if (h['sec-websocket-version'] !== '13') return refuse(sock, 426, 'WebSocket のバージョンが違います', 'Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\n');
    if (!/^[A-Za-z0-9+/]{22}==$/.test(key)) return refuse(sock, 400, 'WebSocket の鍵が変です');
    if (opt.checkOrigin && h.origin !== undefined) {
      let ok = false;
      try { ok = typeof opt.checkOrigin === 'function' ? opt.checkOrigin(h.origin, req) : sameOrigin(h.origin, h.host); } catch (e) { hub.oops(e, null); }
      if (!ok) return refuse(sock, 403, 'このページからは接続できません');
    }
    if (clients.size >= opt.maxClients) return refuse(sock, 503, 'いっぱいです。少し待ってからもう一度どうぞ');
    if ((perIp.get(ip) || 0) >= opt.maxPerIp) return refuse(sock, 503, '同じ場所からの接続が多すぎます');

    sock.setTimeout(0);
    sock.setNoDelay(true);                             // 小さい1通を溜め込まれると、弾幕も入力も一拍遅れる
    sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      createHash('sha1').update(key + GUID).digest('base64') + '\r\n\r\n');
    if (head && head.length) sock.unshift(head);       // 握手と一緒に届いとった最初の1通を、流れの頭へ戻す
    const conn = new Conn(hub, sock, nextId++, ip);
    clients.add(conn); perIp.set(ip, (perIp.get(ip) || 0) + 1);
    if (opt.onConnect && !hub.call(opt.onConnect, conn, [conn, req])) conn.close(1011, 'サーバーの中で問題が起きました');
  }

  server.on('upgrade', onUpgrade);
  const timer = opt.pingEvery > 0 ? setInterval(() => { for (const c of clients) c[BEAT](); }, opt.pingEvery) : null;
  if (timer) timer.unref();

  return {
    clients,
    get size() { return clients.size; },
    /* 全員（filter があれば当てはまる人だけ）へ同じものを送る。送った人数を返す */
    broadcast(x, filter) {
      const p = prepare(x);
      let n = 0;
      for (const c of clients) if (c.alive && (!filter || filter(c)) && c.send(p)) n++;
      return n;
    },
    /* 店じまい。全員に告げて、線が全部切れたら終わる */
    close(code, reason) {
      if (closing) return closing;
      closing = new Promise(done => { whenEmpty = done; });
      clearInterval(timer);
      for (const c of clients) c.close(code || 1001, reason == null ? 'サーバーを終了しました' : reason);
      if (!clients.size) whenEmpty();
      return closing.then(() => { server.removeListener('upgrade', onUpgrade); });
    }
  };
}

module.exports = { attach, prepare };

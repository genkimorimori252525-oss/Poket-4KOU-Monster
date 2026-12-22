/* ============================================================
   四皇スタジアム：届いた物の検問

   友人の家のLANでも、口を開けたら何でも届く。ありえん形・多すぎる・長すぎるは全部ここでふるい落として、
   部屋と試合（rooms.js・duel.js）は「きれいな物しか来ん」つもりで書けるようにする。

   四皇モンだけは StParty.sanitize()（画面と同じもの）に任せる。
   ============================================================ */
'use strict';

/* 断る時に投げる。msg はそのまま相手の画面に出る言葉 */
class Refuse extends Error {
  constructor(code, msg, more) { super(msg); this.code = code; this.more = more || null; }
}
const refuse = (code, msg, more) => { throw new Refuse(code, msg, more); };

/* ただの {} を届いた名前で引くと「constructor」で何か返ってくるけん、必ずこれを通す */
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
/* 0〜max-1 の整数。ほかは全部 -1 */
const index = (v, max) => (Number.isInteger(v) && v >= 0 && v < max ? v : -1);

/* ---------- 頻度 ---------- */
/* [続けて何回まで, そのあと1秒に何回]。ここに無い種類は etc */
const RATE = {
  all: [150, 50], etc: [20, 5],
  say: [5, 1], cheer: [24, 8], seen: [30, 10], cmd: [12, 4], undo: [12, 4],
  team: [4, 0.5], hello: [6, 0.5], make: [4, 0.2], join: [8, 1], ping: [12, 2],
  scold: [6, 1]                                  // 断りの返事。変な物を千通送られても、千通は返さん
};
const WEIGHT = [8e6, 1e6];                       // 文字数の合計。大きいのを何通も続けて送られると、読むだけで全員が止まる
const PATIENCE = 400;                            // 上限を超えて捨てた数がここまで来たら、線ごと切る

class Bucket {
  constructor(now, burst, rate) { this.burst = burst; this.rate = rate; this.left = burst; this.at = now; }
  take(now, n) {
    this.left = Math.min(this.burst, this.left + Math.max(0, now - this.at) / 1000 * this.rate); this.at = now;
    if (this.left < n) return false;
    this.left -= n;
    return true;
  }
}

/* 1人ぶんの頻度の番。線やのうて人に付ける（つなぎ直すたびに元へ戻ったら、番の意味が無い） */
class Gate {
  constructor(now) { this.b = new Map(); this.lost = 0; this.weight = new Bucket(now, ...WEIGHT); }
  pass(now, kind) {
    if (!this.b.has(kind)) this.b.set(kind, new Bucket(now, ...(RATE[kind] || RATE.etc)));
    return this.b.get(kind).take(now, 1);
  }
  /* 'ok' ／ 'drop' 黙って捨てる ／ 'cut' もう切る */
  weigh(now, chars) {
    if (this.pass(now, 'all') && this.weight.take(now, chars)) { this.lost = Math.max(0, this.lost - 1); return 'ok'; }
    return ++this.lost > PATIENCE ? 'cut' : 'drop';
  }
}

/* ---------- 文字 ---------- */
const NAME = 10, SAY = 60, ROWS = 3;

const name = (S, s) => (typeof s === 'string' ? S.StParty.text(s.slice(0, 400), NAME) : '') || 'ゲスト';

/* 弾幕の1通。見えん文字・向きをひっくり返す文字は捨て、上下に伸びる飾りは2つまで、3行まで（AA は通す）。
   画面のほう（StDanmaku.clean）でも同じ考えでもう1回洗う。ここは全員へ配る前の1回目 */
function comment(s) {
  if (typeof s !== 'string') return '';
  s = s.slice(0, SAY * 40).normalize('NFC')
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n').replace(/\t/g, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, c => (c === '\n' || c === '\u200d' ? c : ''))
    .replace(/[\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180d\u3164\uffa0]/g, '')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1');
  const rows = s.split('\n').map(x => x.trimEnd());
  while (rows.length && !rows[0]) rows.shift();
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  s = Array.from(rows.length > ROWS ? rows.slice(0, ROWS).join('\n') : rows.join('\n')).slice(0, SAY).join('').trimEnd();
  if (!s.includes('\n')) s = s.trim();
  return /[^\s\u2800\u200d\p{M}]/u.test(s) ? s : '';
}
const color = c => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : undefined);
const oneOf = (v, list) => (list.includes(v) ? v : list[0]);
const stamp = k => (typeof k === 'string' && /^[a-z0-9_]{1,12}$/.test(k) ? k : undefined);

/* ---------- 部屋の合言葉 ---------- */
/* 0とO、1とI、2とZ、5とS、6とG、8とB、UとV、MとN は、片方も入れんか片方だけ。
   母音も抜く（4文字でも、たまたま嫌な言葉になることがある） */
const LETTERS = 'CFHJKMPRTWXY3479', CODE = 4;
const code = s => (typeof s === 'string' ? s.slice(0, 40).normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : '');

/* ---------- 部屋の決まり ---------- */
const DEFAULT_OPT = { fmt: 'single', timer: 45, mode: 'free', scenery: 'stadium', cost: true, show: true, mons: 3 };

/* 分かる所だけ受けとって、あとは今までのまま。was が無ければ既定 */
function options(S, x, was) {
  const o = isObj(x) ? x : {}, w = was || DEFAULT_OPT, { FORMATS, clamp } = S.StCfg;
  const num = (v, a, b, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, a, b)) : d);
  const fmt = own(FORMATS, o.fmt) ? o.fmt : w.fmt, F = FORMATS[fmt];
  return {
    fmt, timer: num(o.timer, 15, 180, w.timer), mode: o.mode === 'king' || o.mode === 'free' ? o.mode : w.mode,
    scenery: typeof o.scenery === 'string' && /^[a-z0-9_]{1,16}$/.test(o.scenery) ? o.scenery : w.scenery,
    cost: typeof o.cost === 'boolean' ? o.cost : w.cost, show: typeof o.show === 'boolean' ? o.show : w.show,      // show＝始める前に、見せ合いをするか
    /* 1席が連れていく数。1人で2体出す形は、2体おらんと枠が空く */
    mons: num(o.mons, F.seatsPerSide > 1 ? 1 : F.slots, F.maxMons, fmt === w.fmt ? w.mons : F.mons)
  };
}

/* 見せ合いで出す子と順番。n体ちょうど・重なり無し・手持ちの中から。ちがえば null */
function order(x, n, max) {
  return Array.isArray(x) && x.length === n && x.every(k => index(k, max) >= 0) && new Set(x).size === n ? x.slice() : null;
}

/* ---------- 入力 ---------- */
/* 知っとる形だけを写し取る。中身が正しいか（撃てる技か・狙える相手か）は StEngine.check が見る。
   号令の種類だけは、ここで「本当に表にある名前か」まで見る（表を素の {} で引いとるけん、'constructor' が通ってしまう） */
function command(S, x) {
  if (!isObj(x) || !isObj(x.slots)) return null;
  const slots = {};
  for (const k of ['0', '1', '2', '3']) {
    const a = own(x.slots, k) ? x.slots[k] : null;
    if (!isObj(a)) continue;
    if (a.a === 'hold') slots[k] = { a: 'hold' };
    else if (a.a === 'switch') slots[k] = { a: 'switch', m: index(a.m, 99) };
    else if (a.a === 'move') {
      slots[k] = { a: 'move', i: index(a.i, 9) };
      if (isObj(a.to)) slots[k].to = { side: index(a.to.side, 9), slot: index(a.to.slot, 9) };
    } else slots[k] = { a: '?' };
  }
  const h = x.shout;
  return { slots, shout: h == null || h === false ? null : { k: isObj(h) && own(S.StCfg.SHOUT, h.k) ? h.k : '?', m: isObj(h) ? index(h.m, 99) : -1 } };
}

module.exports = { Refuse, refuse, own, isObj, index, Bucket, Gate, name, comment, color, oneOf, stamp, LETTERS, CODE, code, options, order, command, NAME, SAY };

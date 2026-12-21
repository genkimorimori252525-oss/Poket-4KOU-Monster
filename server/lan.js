/* ============================================================
   四皇スタジアム：家のLANでの住所と、端末に出すQRコード

   「スマホで開く住所はどれ？」を人に選ばせんための部品。
   WindowsのPCは WSL や VirtualBox が作った偽物の住所をいくつも持っとって、
   それを案内すると「QRは読めたのに開かん」になる。本物を先頭に出す。

     const { lanUrls, terminalQR } = require('./lan.js');
     lanUrls(8787)     → [{ url:'http://192.168.11.23:8787/', ip, name:'Wi-Fi', kind:'lan', label:'Wi-Fi' }, …]
                         （いちばん届きそうな順。つながっとらんなら空。文字列として足せば url になる）
     terminalQR(text)  → console.log すればスマホで読める文字列
   ============================================================ */
'use strict';
const os = require('os');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* 仮想アダプタの見分け。名前だけやと足りん ——
   VirtualBox や VPN は「イーサネット 2」みたいな普通の名前で出てくるけん、MACの頭でも見る */
const FAKE_NAME = /vethernet|hyper-?v|wsl|docker|virtualbox|vbox|vmware|vmnet|virbr|podman|flannel|zerotier|hamachi|radmin|wireguard|openvpn|nordlynx|vpn|warp|npcap|loopback|bluetooth|tap-|utun|^(veth|br-|lxc|lxd|cni|cali|zt|wg|tun|tap|awdl|llw|bridge)/i;
const FAKE_MAC = /^(0a:00:27|08:00:27|00:50:56|00:0c:29|00:05:69|00:1c:14|00:15:5d|00:1c:42|52:54:00|00:ff:|02:42:)/i;

const LABEL = {
  hotspot: 'このパソコンのモバイル ホットスポット',
  virtual: '仮想ネットワーク（スマホからは届かないかもしれません）',
  public: 'インターネット側の住所（外からも見えます）',
  tailscale: 'Tailscale（同じ Tailscale に入っている人だけ）'
};

/* 家庭でよく使う順。172 は最後（WSLやDockerが好んで使う場所やけん、見分けに漏れたときの保険） */
function range(ip) {
  const [a, b] = ip.split('.').map(Number);
  if (a === 192 && b === 168) return 0;
  if (a === 10) return 1;
  if (a === 172 && b >= 16 && b < 32) return 2;
  return -1;
}
function kindOf(name, ip, mac) {
  const [a, b] = ip.split('.').map(Number);
  if (a === 127 || a === 0 || a === 169 && b === 254) return null;        // 自分専用／DHCPに失敗した印
  if (/tailscale/i.test(name) || a === 100 && b >= 64 && b < 128) return 'tailscale';
  if (/^192\.168\.137\.1$/.test(ip)) return 'hotspot';                    // Windowsの「モバイル ホットスポット」は必ずこの番号
  if (FAKE_NAME.test(name) || FAKE_MAC.test(mac || '')) return 'virtual';
  return range(ip) < 0 ? 'public' : 'lan';
}

class Place {
  constructor(o) { Object.assign(this, o); }
  toString() { return this.url; }
}

function lanUrls(port, opt) {
  const table = opt && opt.interfaces || os.networkInterfaces(), all = [];
  for (const [name, list] of Object.entries(table)) for (const a of list || []) {
    if (a.internal || a.family !== 'IPv4' && a.family !== 4) continue;    // Node 18 の最初のころは数字の 4 で来る
    const kind = kindOf(name, a.address, a.mac);
    if (!kind || all.some(p => p.ip === a.address)) continue;
    all.push(new Place({ url: 'http://' + a.address + (+port === 80 ? '' : ':' + port) + '/', ip: a.address, name, kind, label: LABEL[kind] || name }));
  }
  const pick = kind => all.filter(p => p.kind === kind)
    /* 末尾 .1 は「配る側」の番号。PCがそれを持っとるなら、たいてい仮想の網やけん後ろへ */
    .sort((p, q) => /\.1$/.test(p.ip) - /\.1$/.test(q.ip) || range(p.ip) - range(q.ip));
  let near = pick('lan').concat(pick('hotspot'));
  if (!near.length) near = pick('virtual');
  if (!near.length) near = pick('public');
  return near.concat(pick('tailscale'));
}

/* 画面側と同じ qr.js をそのまま動かす。QRの作り方が2つあると、片方だけ直して食い違うけん */
let QR = null;
function qr() {
  if (!QR) {
    const file = path.join(__dirname, '..', 'src', 'stadium', 'qr.js');
    QR = vm.runInThisContext('(() => {' + fs.readFileSync(file, 'utf8') + '\nreturn StQR; })()', { filename: file });
  }
  return QR;
}

/* 1文字で縦2マス。文字の枠はだいたい縦長2:1やけん、これで正方形になる。
   色は白地に黒と決めて出す（任せると、背景の黒い端末で白黒が逆になって読めんスマホがある）。
   色を使えん場所（ファイルへ流したとき等）は、黒い背景と見なして白いほうを塗る */
function terminalQR(text, opt) {
  const o = opt || {}, q = qr().encode(text, o), z = o.quiet == null ? 4 : o.quiet;
  const color = o.color == null ? !!process.stdout.isTTY && !process.env.NO_COLOR : o.color;
  const glyph = color ? [' ', '▄', '▀', '█'] : ['█', '▀', '▄', ' '], rows = [];
  for (let y = -z; y < q.size + z; y += 2) {
    let s = '';
    for (let x = -z; x < q.size + z; x++) s += glyph[(q.get(x, y) ? 2 : 0) + (q.get(x, y + 1) ? 1 : 0)];
    rows.push(color ? '\x1b[38;5;16;48;5;231m' + s + '\x1b[0m' : s);
  }
  return rows.join('\n');
}

module.exports = { lanUrls, terminalQR };

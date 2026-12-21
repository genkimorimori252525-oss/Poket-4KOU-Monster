/* 四皇スタジアムの部品表。**並び順＝読み込み順**。
   build.js（HTMLへ焼き込む）・server/shared.js（サーバーで同じ中身を動かす）・
   tools/verify_stadium_*.js（検査）が全部この1つの表を見る。
   表が2つあると、片方だけ足して「画面では動くのにサーバーで落ちる」が起きるけん。 */
const PURE = [            /* Node でも動く。DOM・canvas・音・時計に触らん */
  'config.js', 'extra.js', 'party.js', 'engine.js', 'ai.js', 'text.js', 'match.js',
  'rental.js', 'trainers.js', 'qr.js'
];
const BROWSER = [         /* 画面だけ */
  'sprites.js', 'scenery.js', 'danmaku.js', 'audience.js', 'sound.js',
  'save.js', 'dex.js', 'kit.js', 'stage.js', 'local.js', 'net.js',
  'ui_battle.js', 'ui_pick.js', 'ui_team.js', 'ui_menu.js', 'ui_room.js', 'app.js'
];
module.exports = { PURE, BROWSER, ALL: PURE.concat(BROWSER) };

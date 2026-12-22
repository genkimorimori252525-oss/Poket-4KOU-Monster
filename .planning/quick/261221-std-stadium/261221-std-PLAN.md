---
phase: quick-261221-std
plan: 1
type: execute
wave: 1
depends_on: []
files_modified:
  - src/stadium.tpl.html
  - src/stadium/*.js
  - server/*.js
  - data/comments/*
  - tools/stadium_files.js
  - tools/gen_comments.js
  - tools/verify_stadium_*.js
  - build.js
  - package.json
  - devshell/shell.config.json
  - docs/設計_四皇スタジアム.md
  - docs/調査_完成に足りないもの.md
autonomous: true
requirements: [STD-SURVEY, STD-TURN, STD-SOLO, STD-MULTI, STD-WATCH, STD-DOUBLE, STD-MIND, STD-CROWD, STD-GATE]

estimate:
  tasks: 9
  confidence: low

must_haves:
  truths:
    - "本編を完成させるのに足りんものが、演出から順に1枚の文書になっとる"
    - "ターン制・技4つ・素早さで動く順番が決まる対戦が、ひとりでも最後まで遊べる（シングル・ダブル・タッグ・四つ巴）"
    - "友達のスマホをつないで対戦できて、戦っとらん人のコメントが弾幕になって全員の画面を流れる"
    - "動く順・有利不利の印・ダメージの見込み・相手の体力の数字は、どこにも出ん（鴨川の指示）"
    - "相手の能力・育て方・使っとらん技・控えの正体は、見せられるまで画面にも通信にもCPUにも渡らん"
    - "ひとりの時も客席のコメントが場面どおりに流れる（1万件以上・場面と食い違う言葉が0件）"
    - "今ある4画面は1バイトも変わっとらん（npm run check:untouched）"
    - "鴨川の保存個体と自作技のデータには書き込まん"
  artifacts:
    - dist/shioumon_stadium.html（単体で開ける）
    - server/arena.js（npm run arena。ファイルには何も書かん）
    - docs/設計_四皇スタジアム.md（正典）
    - docs/調査_完成に足りないもの.md
    - data/comments/*.txt（1行1件）
    - tools/verify_stadium_{engine,crowd,net,ui}.js
  key_links:
    - "tools/stadium_files.js の1つの表 ← build.js・server/shared.js・検査が全部これを読む。表が2つになると片方だけ動く"
    - "StEngine.viewFor()/eventsFor() ← 画面・通信・CPU・客席が全部ここを通る。隠すのは渡す前の1か所だけ"
    - "match.js（StMatch） ← ソロは local.js、通信は server/duel.js。進行役を2つ書かん"
---

<objective>
2026-12-21 の鴨川の発注（ターン制・技4つ・ソロとマルチ・弾幕・ダブル）と、同じ日の追伸
（お助け表示は要らん・育成の駆け引きと読み合い・客席のコメント約1万件）を、
**本編を1行も触らず、5つめの画面として**実装する。

Purpose: 四皇モンを作る道具は揃っとるのに、始まりと終わりがあって「もう1回」と言いたくなる遊びが無かった。

Output: `dist/shioumon_stadium.html` と `npm run arena`。決まりは `docs/設計_四皇スタジアム.md` が正典。
</objective>

<notes>
GSD のコマンドがこの環境には入っとらんけん、手で書いた記録。
`docs/開発計画_v6.md` 禁止事項 7・8 を上書きしとるのは、この画面の中だけ（発注者本人の指示）。
</notes>

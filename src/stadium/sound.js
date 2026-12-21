/* ============================================================
   四皇スタジアムの音 —— 仮の音とBGM（docs/設計_四皇スタジアム.md §5.7）

   音を決めるのは100%にーくら（掟8・禁止事項25）。ここが鳴らすのは全部「仮」。
     ・にーくらが割り当てた技や出来事には、いっさい口を出さん（割り当てが常に勝つ）
     ・AUDIO_CFG の保存にも localStorage にも、何も書かん
     ・「仮の音」を切れば、技と出来事は割り当てたものだけになる（BGMと観客の声は、それぞれ別に切れる）
   ここから試合へ返す値は無い（禁止事項26）。音が出せん端末でも、黙って動き続けること。
   ============================================================ */
const StSound = (() => {

  /* ============================================================
     1. 設定と配線
     ============================================================ */
  const SET = { sfx: true, provisional: true, bgm: true, crowd: true, bgmVol: 0.5, sfxVol: 1 };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const num = (v, a, b, d) => { v = v == null || v === '' ? NaN : +v; return v === v ? clamp(v, a, b) : d; };      // 数やないもんが来ても壊れん
  const quiet = f => { try { return f(); } catch (e) { return undefined; } };                 // 音のせいで試合を止めん
  const bank = () => typeof SND !== 'undefined' ? SND : null;
  const table = () => typeof AUDIO_CFG !== 'undefined' ? AUDIO_CFG : null;
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  let unlocked = false, G = null;

  /* すぐ要らん支度は、少しずつ間をあけてやる。いっぺんにやると、スマホの画面が一瞬止まる */
  const jobs = []; let jobT = 0;
  function later(f) { jobs.push(f); if (!jobT) jobT = setTimeout(work, 25); }
  function work() { jobT = 0; quiet(jobs.shift()); if (jobs.length && !jobT) jobT = setTimeout(work, 25); }

  /* 音の出口は1本に束ねて、最後に頭打ちを1つ入れる。
     大技とBGMと歓声が重なっても、割れた音にならんようにするだけで、ふだんは素通り */
  function graph() {
    const S = bank(), c = S && S.ctx;
    if (!c) return null;
    if (G && G.ctx === c) return G;
    const node = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    G = { ctx: c };
    const out = node(0.82, c.destination);                 // 頭打ちの部品が勝手に足す分（約1.7dB）を戻す
    const lim = c.createDynamicsCompressor();
    for (const [k, v] of [['threshold', -3], ['knee', 0], ['ratio', 20], ['attack', 0.002], ['release', 0.15]]) lim[k].value = v;
    lim.connect(out);
    const cut = c.createBiquadFilter(); cut.type = 'highpass'; cut.frequency.value = 140; cut.connect(lim);      // 歓声の低いうなりは、曲の低音をにごらせるだけ
    G.lim = lim; G.sfx = node(0, lim); G.bgm = node(0, lim); G.duck = node(1, G.bgm); G.crowd = node(0, cut);
    quiet(() => { S.gain.disconnect(); S.gain.connect(G.sfx); });
    /* 「全体の音量」のつまみ（SND.setMaster）に、曲と観客の声も付いていかせる。0にしたのに曲だけ鳴りよる、を無くすため */
    const set = S.setMaster; S.setMaster = v => { set.call(S, v); applyVol(0.05); };
    applyVol(0);
    return G;
  }
  /* 効果音・曲・観客の大きさ。全体の音量は読むだけで、ここからは変えん */
  function applyVol(sec) {
    const S = bank();
    if (!G || !S) return;
    /* 曲とのつり合いは、全体の音量が 0.55（音ラボの初期値）の時に取ってある。それより上は、曲が割れんようにゆるく上げる */
    const m = num(S.master, 0, 2, 0.55) / 0.55, all = m < 1 ? m : 1 + (m - 1) * 0.4;
    const to = (g, v) => quiet(() => { const t = G.ctx.currentTime; g.gain.cancelScheduledValues(t); if (sec) g.gain.setTargetAtTime(v, t, sec / 3); else g.gain.value = v; });
    to(G.sfx, SET.sfx ? SET.sfxVol : 0);
    to(G.bgm, SET.bgm ? SET.bgmVol * all : 0);
    to(G.crowd, SET.sfx && SET.crowd ? SET.sfxVol * all : 0);
  }

  function getSettings() { return Object.assign({}, SET); }
  function setSettings(p) {
    p = p || {};
    const was = SET.provisional;
    for (const k of ['sfx', 'provisional', 'bgm', 'crowd']) if (typeof p[k] === 'boolean') SET[k] = p[k];
    SET.bgmVol = num(p.bgmVol, 0, 1, SET.bgmVol); SET.sfxVol = num(p.sfxVol, 0, 1, SET.sfxVol);
    applyVol(0.15);
    if (was !== SET.provisional) refreshMoves();
    bgmSync(); crowdSync();
    return getSettings();
  }
  /* 保存しとる設定（StSave の opt）を、そのまま渡せる口。vol＝全体の音量  se＝仮の音  bgm・bgmVol＝曲 */
  function apply(o) {
    o = o || {};
    const S = bank();
    if (S && o.vol != null) quiet(() => S.setMaster(num(o.vol, 0, 1, S.master)));
    return setSettings(Object.assign({}, o, o.se == null ? null : { provisional: o.se }));
  }

  /* 止まっとる時計を起こす。まだ許してもらえん時は、だまって次の機会を待つ */
  function wake() {
    const c = G && G.ctx;
    if (c && c.state !== 'running' && !hidden()) quiet(() => { const p = c.resume(); if (p && p.catch) p.catch(() => {}); });
  }
  /* 最初の指で呼ぶ（ブラウザは、触られるまで音を出させてくれん）。何回呼んでもよい */
  function unlock() {
    const S = bank();
    let p = null;
    if (S) p = quiet(() => S.resume());
    const g = quiet(graph);
    wake();
    if (g && !unlocked) {
      unlocked = true;
      /* スマホは「押した瞬間」ではまだ音を許してくれん（指を離した時に許す）。電話がかかってきた後のiPhoneも、勝手には起きん。
         やけん、触られるたびに見て、止まっとったら起こす */
      if (typeof addEventListener === 'function') for (const t of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(t, wake, { capture: true, passive: true });
      /* 画面を隠したら時計ごと止める。スマホで別のアプリへ移った後も鳴り続けるのは迷惑やけん */
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) quiet(() => g.ctx.suspend()); else wake(); });
      applyVol(0); refreshMoves(); bgmSync(); crowdSync();
    }
    return Promise.resolve(p).then(() => !!g, () => false);
  }

  /* ============================================================
     2. 技の仮の音

     SHEET は「技の形 → 音」の表。1行の読み方:
       'c:音ID*速さ@大きさ'    c＝構え  f＝発射  i＝着弾 （playMovePhase の cast / fire / impact）
       'f+.12:…'              発射の0.12秒あと     'h-.2:…'  着弾の0.2秒まえ（発射から数えて鳴らす）
     大きさは「耳に届く大きさ」で書く。素材は元の大きさが30倍ちがうけん、LEVEL で割って音量に直す。
     重たい音（boom_far・exp_low・warp）はスマホのスピーカーからほとんど出らん。必ず中くらいの音と重ねること。
     ============================================================ */
  const LEVEL = {
    shot_light: .25, shot_mid: .079, shot_heavy: .272, shot_pop: .427, shot_air: .17, shot_whistle: .482,
    laser_small: .18, laser_large: .328, laser_retro: .624, laser_deep: .239, laser_sharp: .136, laser_wide: .688, beam_charge: .265,
    cannon1: .28, cannon2: .353, missile: .334, boom_far: .51,
    exp_short: .388, exp_mid: .423, exp_long: .501, exp_double: .259, exp_cluster: .233, exp_odd: .303, exp_crunch: .238, exp_low: .434, exp_retro: .128,
    slash1: .48, slash2: .487, slash3: .394, slash_wpn: .476, slash_chop: .33, clash1: 1.017, clash2: .612, clash3: .473, metal_hit: .18, shield: .581,
    punch1: .125, punch2: .162, impact1: .253, impact2: .203, hurt1: .246, hurt2: .23, hurt3: .199, hurt_retro: .101, hurt_mon: .399,
    faint_mon: .334, faint_alien: .141, faint_robot: .32, faint_android: .134,
    magic1: .116, zap1: .563, zap2: .723, powerup: .329, phase: .342, warp: .404,
    ui_click: .056, ui_select: .17, ui_confirm: .407, ui_back: .084, ui_open: .129, ui_close: .284, ui_switch: .119, ui_error: .249, ui_pluck: .161,
    ui_bong: .165, ui_question: .525, ui_maximize: .219, ui_minimize: .222, ui_scroll: .106,
    jingle_win: .485, jingle_lose: .375, jingle_up: .246, jingle_down: .384
  };
  const SHEET = {
    ember_move:            'c:shot_air*1.6@.12 f:shot_light*1.15@.2 h-.12:exp_retro*1.7@.15 i:exp_short*1.45@.3',
    flamethrower:          'c:shot_air*1.05@.14 h-.12:cannon1*.85@.34 i:exp_short*.75@.34 i+.22:cannon1*1.1@.22',
    fire_blast_move:       'c:beam_charge*.55@.16 f:missile*.7@.3 i:exp_long*1.35@.42 i+.08:boom_far*1@.36',
    bombing_move:          'c:missile*.5@.16 f+1.2:exp_cluster*1@.3 f+2.6:exp_double*.8@.36 i:exp_long*.65@.56',

    aqua_jet_move:         'f:shot_air*1.7@.24 f:slash3*1.6@.14 i:exp_crunch*1.7@.3',
    hydro_pump:            'c:beam_charge*.6@.16 h-.09:cannon1*1.3@.34 h:shot_air*.7@.22 i:exp_crunch*.8@.44',
    whirlpool_move:        'c:shot_air*.8@.13 f:warp*1.6@.2 f+.45:shot_air*1.15@.15 i:phase*1.35@.2',

    two_volt:              'f:ui_click*1.7@.07 i:ui_pluck*1.9@.1',
    electro_ball:          'c:zap1*1.2@.11 f:laser_retro*.9@.22 i:exp_short*1.15@.34 i+.04:laser_sharp*.8@.2',
    thunder_punch_move:    'c:zap1*1.9@.09 h-.17:slash1*1.2@.2 i:cannon1*1.6@.36 i:laser_retro*.7@.22',
    ten_thousand_volt:     'c:zap1*1.5@.12 f:laser_sharp*.6@.2 i:shot_heavy*1.5@.36 i+.03:zap2*1.3@.2',
    million_volt:          'c:beam_charge*.8@.2 f:laser_retro*.5@.28 i:exp_long*1.1@.5 i+.1:boom_far*.8@.46',

    razor_leaf_move:       'f:slash3*1.5@.16 f+.12:slash3*1.75@.15 h-.06:slash_wpn*1.6@.18 i:impact1*1.3@.3',
    seed_machine_gun_move: 'f:shot_light*1.6@.18 f+.13:shot_light*1.8@.18 f+.26:shot_light*1.7@.18 i:exp_cluster*1.6@.26',
    solar_beam:            'c:beam_charge*.65@.2 f+.1:magic1*1.25@.16 h-.14:laser_wide*.55@.4 i:exp_long*1@.5',

    icicle_spear_move:     'f:laser_sharp*1.5@.15 f+.14:laser_sharp*1.7@.15 i:impact1*1.7@.26 i:clash3*1.9@.2',
    ice_beam_move:         'c:beam_charge*1.35@.15 f:laser_large*1.25@.28 i:exp_crunch*1.5@.32 i:clash3*1.6@.2',

    close_combat:          'f:punch1*1.2@.2 f+.1:punch1*1.05@.22 f+.2:punch2*1.1@.26 i:cannon1*1.5@.46',
    focus_blast_move:      'c:beam_charge*.7@.18 f:shot_air*.7@.28 i:exp_mid*.85@.42 i+.05:boom_far*1.1@.3',

    sludge_bomb_move:      'c:shot_air*.6@.15 f:shot_pop*.6@.26 i:exp_odd*.85@.34 i+.07:shot_pop*.5@.22',
    toxic_move:            'c:shot_air*.5@.14 f:shot_pop*.75@.18 f+.45:shot_pop*.6@.18 i:jingle_down*.6@.24',

    drill_run_move:        'f:laser_deep*1.6@.18 f+.13:laser_deep*1.85@.18 h-.1:exp_cluster*1.7@.2 i:exp_crunch*.95@.4',
    earth_power_move:      'c:boom_far*1.5@.16 f:warp*.6@.22 h-.3:boom_far*.9@.3 i:exp_mid*.7@.42',
    earthquake_move:       'c:warp*.55@.22 f:boom_far*.65@.42 h-.5:cannon1*.6@.3 i:exp_crunch*.55@.48',
    sand_attack_move:      'c:shot_air*1.25@.11 f:shot_heavy*1.9@.15 i:shot_heavy*2.2@.14',

    air_slash_move:        'f:shot_air*1.9@.18 h-.16:slash1*1.7@.24 i:slash_wpn*1.6@.28',
    aerial_ace_move:       'f:slash1*1.45@.26 h-.2:slash3*1.5@.22 i:slash_wpn*1.3@.2 i:impact1*1.2@.3',
    brave_bird_move:       'c:jingle_up*.8@.15 f:missile*1.2@.28 h-.2:slash2*1.1@.26 i:exp_mid*.62@.48',

    psycho_cut_move:       'f:phase*1.7@.13 h-.14:slash3*1.6@.22 i:slash_wpn*1.2@.28',
    psychokinesis:         'c:magic1*.78@.15 f:phase*.55@.16 i:exp_odd*.95@.34 i:ui_bong*.55@.22',
    future_sight_move:     'c:magic1*.65@.15 f:warp*1.2@.26 h-.35:phase*.7@.2 i:exp_odd*.7@.42',

    pin_missile_move:      'f:missile*1.9@.14 f+.12:laser_small*1.9@.13 h-.1:impact1*1.8@.2 i:impact1*1.45@.26',
    x_scissor_move:        'f:slash_wpn*1.1@.2 f+.16:slash_wpn*1.35@.2 i:slash_chop*1.15@.32 i:impact2*1.2@.28',

    rock_slide_move:       'c:warp*.7@.18 h-.5:exp_crunch*1.35@.22 h-.22:exp_crunch*1.1@.28 i:exp_crunch*.72@.42',
    stone_edge_move:       'c:boom_far*1.35@.2 h-.4:slash_chop*.7@.26 i:exp_crunch*1@.4 i:clash2*.7@.24',

    will_o_wisp_move:      'c:magic1*.55@.11 f:shot_air*1.35@.14 h-.4:phase*1.25@.09 i:exp_retro*1.1@.2',
    shadow_ball_move:      'c:warp*1.2@.18 f:laser_deep*.7@.26 i:exp_odd*.65@.38 i+.04:phase*.6@.16',

    dragon_dance_move:     'c:hurt_mon*.75@.14 f:slash2*.75@.2 f+.5:slash2*.9@.2 i:powerup*.85@.24',
    dragon_pulse_move:     'c:hurt_mon*.7@.16 f:laser_deep*.5@.32 i:exp_short*.6@.38 i+.05:boom_far*1.25@.24',
    outrage_move:          'f:hurt_mon*.55@.32 f+.3:slash2*.8@.28 h-.12:punch2*.8@.34 i:exp_mid*.55@.52',
    roar_time:             'c:warp*.45@.24 h-.3:faint_mon*.55@.38 h-.17:laser_wide*.45@.36 i:exp_long*.7@.58',

    night_slash_move:      'f:slash2*1.35@.28 i:slash_wpn*.8@.24 i:impact2*.9@.32',
    crunch_move:           'f:hurt_mon*1.35@.2 h-.04:slash_chop*1.4@.24 i+.05:slash_chop*.85@.34 i:exp_crunch*1.45@.34',
    black_kick:            'f:slash1*1@.2 i:punch2*.75@.34 i:shield*1.35@.18',
    black_punch:           'c:warp*1.5@.13 f:slash3*1.3@.17 i:punch2*.6@.36 i:cannon1*.9@.28',
    black_shot:            'c:warp*1.4@.15 f:cannon1*1.15@.3 i:exp_short*.65@.38 i+.06:boom_far*1.2@.24',

    metal_claw_move:       'h-.16:slash1*1.5@.2 i:clash2*1.25@.32 i+.07:clash3*1.2@.2',
    flash_cannon_move:     'c:beam_charge*1@.18 f:laser_large*.7@.34 i:exp_mid*1.05@.38 i:metal_hit*.65@.3',

    dazzling_gleam_move:   'c:powerup*1.3@.13 f:magic1*1.5@.22 i:laser_wide*1.3@.22 i:exp_short*1.25@.32',
    moon_force_move:       'c:magic1*1@.18 f:phase*.8@.22 i:ui_bong*.8@.26 i:exp_mid*1.3@.34',

    quick_attack_move:     'f:slash3*2@.22 i:impact1*1.5@.28 i:punch2*1.3@.2',
    tri_attack_move:       'c:powerup*1.2@.12 f:laser_small*1@.2 f+.07:laser_small*1.26@.2 i:exp_odd*1.25@.34',
    hyper_beam_move:       'c:beam_charge*.5@.22 f:laser_large*.5@.4 i:exp_long*.9@.54 i:cannon2*1.3@.3',
    big_butt_drop:         'c:jingle_up*1.3@.14 f:jingle_down*1.5@.18 i:cannon1*.7@.46 i:boom_far*.95@.4',
    saito_butt_hide_move:  'c:ui_question*1.3@.1 f+.1:shot_pop*1.3@.15 i:shield*.9@.22'
  };

  /* 表に無い形（自作技の 弾・光線・斬撃・雷・気・割れる）は、タイプの持ち味から組み立てる。
     [ 構え, 撃ち出し, 当たり, そえもの ] */
  const TASTE = {
    'ノーマル': ['powerup*.95', 'laser_small*.8', 'exp_short*1.15', 'impact2*1'],
    'ほのお':   ['shot_air*1.1', 'missile*1', 'exp_short*.85', 'exp_retro*1.2'],
    'みず':     ['shot_air*.8', 'cannon1*1.45', 'exp_crunch*1.15', 'shot_air*1.2'],
    'でんき':   ['zap1*1.4', 'laser_retro*.8', 'shot_heavy*1.4', 'laser_sharp*.8'],
    'くさ':     ['magic1*1.3', 'slash3*1.4', 'impact1*1.15', 'exp_cluster*1.5'],
    'こおり':   ['beam_charge*1.4', 'laser_sharp*1.4', 'exp_crunch*1.6', 'clash3*1.7'],
    'かくとう': ['warp*1.8', 'shot_air*.9', 'cannon1*1.6', 'punch2*.8'],
    'どく':     ['shot_air*.6', 'shot_pop*.6', 'exp_odd*.9', 'shot_pop*.5'],
    'じめん':   ['boom_far*1.5', 'cannon1*.8', 'exp_crunch*.75', 'boom_far*1'],
    'ひこう':   ['jingle_up*1', 'slash1*1.4', 'slash_wpn*1.4', 'shot_air*1.8'],
    'エスパー': ['magic1*.8', 'phase*.7', 'exp_odd*1.1', 'ui_bong*.6'],
    'むし':     ['laser_small*1.8', 'laser_small*1.5', 'impact1*1.5', 'slash_chop*1.3'],
    'いわ':     ['boom_far*1.3', 'slash_chop*.7', 'exp_crunch*.9', 'exp_crunch*1.3'],
    'ゴースト': ['warp*1.2', 'laser_deep*.75', 'exp_odd*.7', 'phase*.65'],
    'ドラゴン': ['hurt_mon*.75', 'laser_deep*.55', 'exp_short*.65', 'boom_far*1.2'],
    'あく':     ['warp*1.5', 'slash2*.95', 'cannon1*1.1', 'shield*1.3'],
    'はがね':   ['beam_charge*.95', 'metal_hit*1.1', 'exp_mid*1.1', 'clash2*1'],
    'フェアリー': ['magic1*1.2', 'magic1*1.6', 'exp_short*1.3', 'ui_pluck*.8']
  };
  function compose(def, hard, wait) {
    const [c, f, i, x] = TASTE[def.type] || TASTE['ノーマル'], g = (def.fx || {}).generator;
    const L = [.28, .35, .42, .5][hard], shift = [1.15, 1, .9, .8][hard];       // 重い技ほど低く・大きく
    const low = (s, k) => s.replace(/\*([\d.]+)/, (_, r) => '*' + (r * shift * (k || 1)).toFixed(2));
    if (def.kind === 'support') {
      const up = !def.effect || !(def.effect.delta < 0);
      return 'c:' + c + '@.13 f:' + (up ? 'magic1*1.4' : 'phase*.75') + '@.18 f+.2:' + x + '@.12 i:' + (up ? 'powerup*1' : 'jingle_down*.75') + '@.22';
    }
    const cast = wait ? 'c:' + c + '@.16 ' : '', boom = hard > 1 ? ' i+.06:' + (hard > 2 ? 'boom_far*.8@.44' : 'boom_far*1@.34') : ' i:' + low(x) + '@.2';
    const near = def.range === 'melee' || g === 'slash';
    if (g === 'beam') return cast + 'h-.1:laser_large*' + [1.35, 1.1, .8, .55][hard] + '@' + (L * .85) + ' i:' + low(i) + '@' + L + boom;
    if (g === 'lightning') return cast + 'f:laser_retro*' + [1.1, .85, .7, .55][hard] + '@.24 i:' + (def.type === 'でんき' ? low(i) : 'shot_heavy*' + (1.4 * shift).toFixed(2)) + '@' + L + (hard > 1 ? boom : ' i:' + low(i) + '@.22');
    if (g === 'shatter') return cast + 'f:' + low(f) + '@.24 i:' + low(i) + '@' + L + ' i:clash3*1.4@.24';
    if (near) return (wait && hard > 1 ? cast : '') + 'h-.16:' + (hard > 1 ? 'slash2*1' : 'slash1*1.3') + '@.22 i:' + low(i) + '@' + L + (hard > 1 ? ' i:punch2*.7@.34' : ' i:' + low(x) + '@.2');
    return cast + 'f:' + low(f) + '@.25 i:' + low(i) + '@' + L + boom;
  }

  /* 発射から着弾までの秒。技の設計データから数える */
  const FLY = { projectile: .8, slash: .2, lightning: .15, aura: .4, shatter: .05, two_volt: 1.1, black_shot: .58, electro_ball: .67, psychokinesis: .4 };
  function hitTime(fx) {
    const g = fx.generator, n = k => +fx[k];
    let t = FLY[g];
    if (fx.charge != null && fx.fire != null) t = n('charge') + n('fire');
    else if (fx.interval != null && fx.hits != null) t = n('interval') * (n('hits') - 1) + .08;
    else if (fx.dropAt != null) t = n('dropAt');
    else if (fx.duration != null && fx.hitAt != null) t = /_move$/.test(g) ? n('duration') * n('hitAt') : n('hitAt');
    return num(t, 0, 8, .6) / num(fx.timeScale, .25, 3, 1);
  }
  const PHASE = { c: 'cast', f: 'fire', i: 'impact', h: 'fire' }, AT = ['cast', 'fire', 'impact'];
  const r2 = v => Math.round(v * 100) / 100;
  function provisionalFor(def) {
    def = def || {};
    const fx = def.fx || {}, ts = num(fx.timeScale, .25, 3, 1), pow = num(def.power, 0, 200, 0), wait = num(def.cast, 0, 9, .3) >= .28;
    const hard = pow >= 48 ? 3 : pow >= 38 ? 2 : pow >= 26 ? 1 : 0;
    const hand = SHEET[fx.generator], src = hand || compose(def, hard, wait);
    /* 自作技は同じ形・同じタイプがかぶりやすい。名前から決まる分だけ、ほんの少し高さをずらして聞き分けられるようにする */
    let h = 7; for (const ch of String(def.name || '')) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const tw = hand ? 1 : 0.94 + 0.12 * hash3(h & 0xffff, 5, 11), hit = hitTime(fx), out = [];
    for (const tok of src.split(/\s+/)) {
      const m = /^([cfih])([+-][\d.]+)?:(\w+)\*([\d.]+)@([\d.]+)$/.exec(tok);
      if (!m || out.length >= 4) continue;
      const d = +(m[2] || 0), off = m[1] === 'h' ? hit + d : m[1] === 'c' ? d : d / ts;
      out.push({ id: m[3], at: PHASE[m[1]], off: r2(Math.max(0, off)), vol: r2(clamp(m[5] / (LEVEL[m[3]] || .3), .04, 2.4)), rate: r2(m[4] * tw) });
    }
    return out;
  }

  /* 使える割り当てだけ残す。中身（音・大きさ・高さ）は書きかえん */
  function clean(list) {
    const S = bank(), out = [];
    if (Array.isArray(list)) for (const e of list) {
      if (!e || typeof e.id !== 'string' || !AT.includes(e.at) || (S && !S.meta(e.id))) continue;
      out.push({ id: e.id, at: e.at, off: num(e.off, 0, 5, 0), vol: num(e.vol, 0, 2.5, 1), rate: num(e.rate, .2, 4, 1) });
      if (out.length >= 12) break;
    }
    return out;
  }
  /* 音ラボの割り当てを、その技の「もとの番号」で探す。
     編成側で頭に付けた印（b: 内蔵 / l: 技棚 / c: 自作）は外して見る。
     自作技の番号（mv1, mv2…）は四皇モンごとに使い回されとって、別の子の別の技と重なる。やけん番号では引かん */
  function owned(def) {
    const A = table(), T = (A && A.moves) || {}, id = String(def.id == null ? '' : def.id), p = /^([a-z]):(.*)$/.exec(id), bare = p ? p[2] : id, fid = String((def.fx || {}).id || '');
    const builtin = typeof MOVES !== 'undefined' && !!MOVES[bare], keys = [id];
    if (!p || p[1] !== 'c' || builtin) keys.push(bare);
    if (fid && !/^mv\d+$/.test(fid) && !(p && p[1] === 'c')) keys.push(fid);
    for (const k of keys) if (k && !regs.has(k) && Object.prototype.hasOwnProperty.call(T, k)) { const l = clean(T[k]); if (l.length) return l; }
    return [];
  }

  const regs = new Map();                                    // 試合用の番号 → 技
  function place(key, def) {
    const A = table();
    let l = clean(def.audio);
    if (!l.length) l = owned(def);
    if (!l.length && SET.provisional) l = provisionalFor(def);
    /* 数え上げに出てこん形で置く。にーくらの設定を保存するとき（audioSave）に、仮の音がまぎれ込まんように */
    if (A && A.moves) quiet(() => Object.defineProperty(A.moves, key, { value: l, enumerable: false, configurable: true, writable: true }));
    return l;
  }
  function registerMove(key, def) {
    if (key == null || !def) return [];
    key = String(key);
    if (!regs.has(key) && typeof MOVES !== 'undefined' && MOVES[key]) return [];      // 内蔵技の番号は上書きさせん
    regs.set(key, def);
    return quiet(() => place(key, def)) || [];
  }
  function refreshMoves() { for (const [k, d] of regs) quiet(() => place(k, d)); }
  function clearMoves() { const A = table(); for (const k of regs.keys()) quiet(() => { delete A.moves[k]; }); regs.clear(); }

  /* ============================================================
     3. スタジアムだけの音

     被弾・ひるみ・戦闘不能・回避・相殺・貫通・勝敗・クォーターは、もう席がある（playSys）。ここは、席の無い出来事だけ。
     def が仮の音の芯、more はいっしょに鳴らすそえもの。差しかえたら、そえものは鳴らさず選んだ音だけが鳴る。
     gap ＝続けて鳴らすときの最短の間（秒）。コメントが一気に流れても、うるさくならんように
     ============================================================ */
  const S1 = (id, rate, level, off) => { const e = { id, vol: Math.round(clamp(level / (LEVEL[id] || .3), .03, 2.4) * 100) / 100, rate }; if (off) e.off = off; return e; };
  const EVENTS = [
    { id: 'decide',      label: '決定',                     def: S1('ui_confirm', 1.2, .17) },
    { id: 'cancel',      label: 'もどる',                   def: S1('ui_back', 1, .15) },
    { id: 'cursor',      label: 'えらぶ場所を動かす',       def: S1('ui_click', 1.25, .08), gap: .03 },
    { id: 'turn',        label: 'ターンの始まり',           def: S1('ui_open', .9, .13) },
    { id: 'send',        label: 'くり出す',                 def: S1('jingle_up', 1.35, .24), more: [S1('shot_pop', 1.25, .2, .08)] },
    { id: 'recall',      label: 'もどす',                   def: S1('jingle_down', 1.45, .2), more: [S1('shot_air', 1.6, .1)] },
    { id: 'shout_blast', label: '号令「全力で撃て」',       def: S1('powerup', .85, .3), more: [S1('cannon1', 1.3, .28), S1('boom_far', 1.2, .24, .04)] },
    { id: 'shout_dodge', label: '号令「かわせ」',           def: S1('phase', 1.5, .26), more: [S1('slash3', 1.7, .22, .05)] },
    { id: 'shout_guard', label: '号令「ふんばれ」',         def: S1('shield', 1, .3), more: [S1('metal_hit', .7, .2), S1('clash2', .8, .2)] },
    { id: 'read',        label: '読み勝ち（三すくみ）',     def: S1('ui_pluck', 1, .22), more: [S1('ui_pluck', 1.335, .22, .07), S1('ui_pluck', 2, .1, .14)] },
    { id: 'combo',       label: '連携',                     def: S1('ui_pluck', .75, .2), more: [S1('ui_pluck', .945, .2, .08), S1('ui_pluck', 1.125, .22, .16), S1('clash3', 1.7, .12, .16)] },
    { id: 'endure',      label: 'ふんばった',               def: S1('shield', 1.3, .3), more: [S1('powerup', 1.3, .22, .1)] },
    { id: 'status',      label: 'やけど・どく・しびれ',     def: S1('ui_question', .8, .2), more: [S1('shot_pop', .7, .14)] },
    { id: 'cure',        label: '状態がなおった',           def: S1('ui_maximize', 1.3, .15), more: [S1('ui_pluck', 1.5, .1, .1)] },
    { id: 'tick',        label: '状態で体力がへる',         def: S1('hurt_retro', 1.2, .17), gap: .05 },
    { id: 'buff_up',     label: '能力が上がった',           def: S1('jingle_up', 1.7, .2), gap: .06 },
    { id: 'buff_down',   label: '能力が下がった',           def: S1('jingle_down', 1.7, .18), gap: .06 },
    { id: 'cover',       label: 'かばった',                 def: S1('clash2', 1.1, .22), more: [S1('metal_hit', .85, .2), S1('shield', 1.5, .14)] },
    { id: 'hold',        label: '間をとる',                 def: S1('shot_air', 1, .16), more: [S1('ui_bong', .95, .1, .1)] },
    { id: 'heal',        label: '体力がもどる',             def: S1('ui_maximize', 1.15, .15), more: [S1('ui_pluck', 1, .12, .08), S1('ui_pluck', 1.26, .12, .16), S1('ui_pluck', 1.5, .12, .24)], gap: .06 },
    { id: 'fail',        label: '技が出せなかった',         def: S1('shot_pop', .75, .17), more: [S1('ui_back', .75, .15, .06)] },
    { id: 'trap',        label: '交代できなくなった',       def: S1('clash3', .6, .22), more: [S1('shield', .8, .16, .05)] },
    { id: 'own_down',    label: '持ち点がへる',             def: S1('ui_minimize', .7, .22), more: [S1('exp_short', .6, .2)], gap: .05 },
    { id: 'own_up',      label: '持ち点がふえる',           def: S1('ui_maximize', 1, .18), more: [S1('ui_pluck', 1.2, .14, .12)] },
    { id: 'eliminated',  label: '脱落',                     def: S1('cannon2', 1.2, .34), more: [S1('jingle_down', .55, .3, .1), S1('boom_far', .7, .4)] },
    { id: 'countdown',   label: '残り時間（1秒ごと）',      def: S1('ui_pluck', .7, .13), gap: .2 },
    { id: 'timeup',      label: '時間切れ',                 def: S1('ui_error', .8, .26), more: [S1('ui_error', .8, .26, .16)] },
    { id: 'comment',     label: 'コメントが流れる（とても小さく）', def: S1('ui_pluck', 1.2, .024), gap: .09 },
    { id: 'cheer',       label: '応援',                     def: S1('shot_pop', 1.9, .08), more: [S1('ui_pluck', 1.5, .07, .05)], gap: .06 },
    { id: 'join',        label: 'だれかが入ってきた',       def: S1('ui_pluck', .8, .16), more: [S1('ui_pluck', 1.2, .16, .09)] },
    { id: 'ready',       label: '準備よし',                 def: S1('ui_select', 1.2, .2), more: [S1('ui_confirm', 1.5, .16, .05)] },
    { id: 'vs',          label: '対戦カード',               def: S1('cannon1', .7, .42), more: [S1('boom_far', .75, .42), S1('clash1', .9, .34), S1('cannon2', 1.4, .22, .1)] },
    { id: 'rank',        label: '順位の発表',               def: S1('ui_bong', .9, .28), more: [S1('clash3', 1.35, .2), S1('cannon1', 1.2, .2)] }
  ];
  const EV = Object.create(null); for (const e of EVENTS) EV[e.id] = e;
  const over = {}, lastAt = {}; let nth = 0;

  function setOverride(id, e) {
    if (!EV[id]) return false;
    const S = bank();
    if (!e || typeof e.id !== 'string' || (S && !S.meta(e.id))) { delete over[id]; return !e; }
    over[id] = { id: e.id, vol: num(e.vol, 0, 2.5, 1), rate: num(e.rate, .2, 4, 1) };
    if (e.off) over[id].off = num(e.off, 0, 5, 0);
    return true;
  }
  function getOverrides() { return JSON.parse(JSON.stringify(over)); }

  /* opt: {vol, rate, off} はかけ算と足し算。countdown には {n: 残り秒} を渡すと、最後の3秒だけ高くなる */
  function ev(name, opt) {
    const S = bank(), E = EV[name], o = opt || {};
    if (!E || !S || !S.ctx || !SET.sfx || hidden()) return false;
    if (S.ctx.state !== 'running') { wake(); return false; }            // 止まっとる間に頼まれた音を溜めん。起きた時にまとめて鳴ってしまう
    const list = over[name] ? [over[name]] : SET.provisional ? [E.def].concat(E.more || []) : [];
    if (!list.length) return false;
    const now = S.ctx.currentTime;
    if (E.gap && now - (lastAt[name] == null ? -9 : lastAt[name]) < E.gap && now >= lastAt[name]) return false;
    lastAt[name] = now;
    let rate = num(o.rate, .2, 4, 1);
    if (name === 'comment') rate *= [1, 1.125, 1.265, 1.5, 1.688][Math.floor(hash3(nth++, 3, 17) * 5)];       // 5音音階で散らす。同じ音の連打は耳につく
    if (name === 'countdown' && o.n != null && o.n <= 3) rate *= 1.5;
    if (name === 'combo' && o.n > 2) rate *= Math.pow(1.0595, Math.min(7, 2 * (o.n - 2)));
    for (const e of list) quiet(() => playAt({ id: e.id, vol: e.vol * num(o.vol, 0, 3, 1), rate: clamp(e.rate * rate, .2, 4), off: (e.off || 0) + num(o.off, 0, 5, 0) }, 1));
    return true;
  }

  /* ============================================================
     4. BGM の楽譜を読む（ここは計算だけ。Node でも動く）

     曲は「節（A・B…）」の並び。1つの節は、和音・主旋律・相の手・低音・太鼓を文字で書く。

     主旋律（MML）: c d e f g a b ＋/−＝半音  数字＝長さ(4＝四分)  .＝付点  ^＝のばす  r＝休み
                   o5＝高さ  > <＝1オクターブ上げ下げ  l8＝長さの既定  v12＝強さ  q7＝切れ味(8で切れ目なし)
                   @1＝音色  !＝強く  /＝下からしゃくる  |＝小節の区切り（飾り。検算に使う）
     相の手（#で始まる）: '#b3@4 1.3.5.3.|…'  b3 から上の和音の音に下から番号を振って、番号で書く
                   数字＝その音  X＝和音まるごと  .＝休み  -＝のばす。小節は使い回す
     低音（#で始まる）: '#e2 1-1-5-8-|…'  1＝根音 3 5 7＝和音の3・5・7番目 8＝1オクターブ上 0＝下の5度
                   n＝次の和音の根音へ半音下から  u＝上から
     はもり（~）: 主旋律の下に和音の音を付ける
     太鼓: 'aaab' 1文字＝1小節。中身は曲ごとの drum の表（k大太鼓 s小太鼓 h金物 c大きい金物 t m l 太鼓の高中低 …）
     key: 移調（半音）。曲ぜんぶ・節ごと、どっちにも書ける。相の手と低音は高さを保ったまま和音だけ変わる
     like: 別の節をそのまま借りて、書いた所だけ変える（2周目に音色と太鼓を変えて、飽きんようにする）
     ============================================================ */
  const BEAT = 48, BAR = BEAT * 4;                     // 1拍＝48刻み。16分も3連符も割り切れる
  const PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const CHORD = {
    '': [0, 4, 7], m: [0, 3, 7], 5: [0, 7], 7: [0, 4, 7, 10], M7: [0, 4, 7, 11], m7: [0, 3, 7, 10], mM7: [0, 3, 7, 11],
    6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 9: [0, 4, 7, 10, 14], M9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14],
    '7b9': [0, 4, 7, 10, 13], '7#9': [0, 4, 7, 10, 15], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14],
    sus4: [0, 5, 7], sus2: [0, 2, 7], '7sus4': [0, 5, 7, 10], dim: [0, 3, 6], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], aug: [0, 4, 8]
  };
  const mod12 = n => ((n % 12) + 12) % 12;
  const pcOf = (l, a) => mod12(PC[l.toLowerCase()] + (a === '#' || a === '+' ? 1 : a === 'b' || a === '-' ? -1 : 0));
  const midiOf = (l, a, o) => 12 * (o + 1) + PC[l] + (a === '+' ? 1 : a === '-' ? -1 : 0);

  function chordOf(s, tr) {
    const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(s);
    const iv = m && CHORD[m[3]];
    if (!iv) return null;
    const root = mod12(pcOf(m[1], m[2]) + tr);
    return { s, root, bass: m[4] ? mod12(pcOf(m[4], m[5]) + tr) : root, iv, pcs: iv.map(i => mod12(root + i)) };
  }
  /* 'Em|C D|…' → 刻みつきの和音の列。小節の中は空白で等分 */
  function chordLine(src, tr, warn) {
    const out = []; let t = 0;
    for (const bar of src.split('|')) {
      const w = bar.trim().split(/\s+/), d = BAR / w.length;
      for (const s of w) {
        const c = s === '.' ? out[out.length - 1].c : chordOf(s, tr);
        if (!c) warn.push('和音が読めん: ' + s);
        else if (s === '.') out[out.length - 1].d += d;
        else out.push({ t, d, c });
        t += d;
      }
    }
    return { list: out, len: t, at: x => { let r = out[0]; for (const e of out) if (e.t <= x) r = e; return r; } };
  }

  function mml(src, ins, tr, warn, name) {
    const out = [], re = /([a-g][+-]?|r|\^)(\d*)(\.*)|o(\d)|l(\d+)(\.*)|v(\d+)|q(\d)|@(\d+)|([<>!\/|])|\s+|(.)/g;
    let t = 0, o = 4, l = BEAT / 2, v = 12, q = 7, i = ins, acc = false, sl = false, last = null, m;
    const len = (n, dots) => { let d = n ? BAR / +n : l, a = d / 2; for (let k = 0; k < dots.length; k++, a /= 2) d += a; return d; };
    while ((m = re.exec(src))) {
      if (m[1]) {
        const d = len(m[2], m[3]);
        if (m[1] === '^') { if (last) last.d += d; }
        else if (m[1] === 'r') last = null;
        else { last = { t, d, n: midiOf(m[1][0], m[1][1], o) + tr, v: v / 12 * (acc ? 1.22 : 1), i, q: q / 8, sl }; out.push(last); acc = sl = false; }
        t += d;
      } else if (m[4]) o = +m[4];
      else if (m[5]) l = len(m[5], m[6]);
      else if (m[7]) v = +m[7];
      else if (m[8]) q = +m[8];
      else if (m[9]) i = +m[9];
      else if (m[10] === '>') o++;
      else if (m[10] === '<') o--;
      else if (m[10] === '!') acc = true;
      else if (m[10] === '/') sl = true;
      else if (m[10] === '|') { if (t % BAR) warn.push(name + ': 小節がずれとる（' + (Math.floor(t / BAR) + 1) + '小節目まで ' + (t % BAR) + '刻み余り）'); }
      else if (m[11]) warn.push(name + ': 読めん文字 ' + m[11]);
    }
    return { ev: out, len: t };
  }

  /* 和音まるごと（X）の積み方。根音は低音がもう鳴らしとるけん、4音以上の和音では抜く。半音でくっつく並びは濁るけん避ける */
  function voicing(C, lo) {
    const iv = C.iv.length > 3 ? C.iv.filter((x, i) => i && !(C.iv.length > 4 && i === 2)) : C.iv, pcs = iv.map(x => mod12(C.root + x));
    let best = null, bs = 1e9;
    for (let k = 0; k < pcs.length; k++) {
      let n = lo - 4 + mod12(pcs[k] - lo + 4); const v = [n];
      const rest = pcs.filter((_, i) => i !== k).map(p => n + mod12(p - n)).sort((a, b) => a - b); v.push(...rest);
      let sc = Math.abs(n - lo) + (n < lo ? 0.5 : 0);
      for (let i = 1; i < v.length; i++) if (v[i] - v[i - 1] < 2) sc += 50;
      if (sc < bs) { bs = sc; best = v; }
    }
    return best;
  }

  const HEAD = /^#([a-g][+-]?)(\d)(?:@(\d+))?(?:v(\d+))?(?:q(\d))?\s+/;
  /* 和音の音に番号を振る譜（相の手・低音で共用） */
  function pattern(src, ch, len, ins, bass, warn, name) {
    const h = HEAD.exec(src);
    if (!h) { warn.push(name + ': 頭が読めん'); return []; }
    const lo = midiOf(h[1][0], h[1][1], +h[2]), i = h[3] ? +h[3] : ins, v = (h[4] ? +h[4] : 12) / 12, q = (h[5] ? +h[5] : 7) / 8;
    const bars = src.slice(h[0].length).split('|').map(s => s.replace(/\s+/g, '')), out = [];
    const up = pc => lo + mod12(pc - lo);                               // lo 以上でいちばん低い、その音
    const got = new Map(), memo = (key, f) => { let v = got.get(key); if (!v) got.set(key, v = f()); return v; };      // 同じ和音で何度も同じ計算をせん
    const low = (c, cur, C) => {
      const iv = C.iv, pick = (d, ...x) => { const n = iv.find(y => x.includes(y)); return n == null ? d : n; };
      const r = up(C.bass), rr = up(C.root), at = x => { const n = rr + x; return n < r - 7 ? n + 12 : n; }, five = at(pick(7, 6, 7, 8));
      if (c === '1') return r;
      if (c === '8') return r + 12;
      if (c === '3') return at(pick(7, 3, 4));
      if (c === '5') return five;
      if (c === '7') return at(pick(10, 9, 10, 11));
      if (c === '0') return five - 12 < lo - 5 ? five : five - 12;
      const nx = up(ch.at((cur.t + cur.d) % ch.len).c.bass);
      if (c === 'n') return nx - 1;
      if (c === 'u') return nx + (C.pcs.includes(mod12(nx + 2)) || !C.pcs.includes(mod12(nx + 1)) ? 2 : 1);
      warn.push(name + ': 低音に無い印 ' + c);
      return r;
    };
    /* 長7度の和音は、根音と7度が半音でぶつかる。分散して弾くときも根音を抜く */
    const tones = C => { const pcs = C.iv.includes(11) ? C.pcs.slice(1) : C.pcs, l = []; for (let n = lo; l.length < 9; n++) if (pcs.includes(mod12(n))) l.push(n); return l; };
    for (let b = 0; b * BAR < len; b++) {
      const p = bars[b % bars.length], step = BAR / p.length;
      if (!Number.isInteger(step)) warn.push(name + ': ' + (b + 1) + '小節目の数が割り切れん');
      let last = 0;                                                     // いま伸ばしとる音の数（out のおしりから）
      for (let k = 0; k < p.length; k++) {
        const c = p[k], t = b * BAR + k * step;
        if (c === '.') { last = 0; continue; }
        if (c === '-') { for (let i = out.length - last; i < out.length; i++) out[i].d += step; continue; }
        const cur = ch.at(t), C = cur.c;
        let ns;
        if (bass) ns = memo(cur.t + c, () => [low(c, cur, C)]);
        else if (c === 'X') ns = memo(C.s + 'X', () => voicing(C, lo));
        else if (c >= '1' && c <= '9') ns = [memo(C.s, () => tones(C))[+c - 1]];
        else { warn.push(name + ': 相の手に無い印 ' + c); ns = []; }
        const a = t % BEAT === 0 ? 1 : t % (BEAT / 2) === 0 ? 0.88 : 0.78;   // 拍の頭を少し強く。平らやと機械くさい
        for (const n of ns) out.push({ t, d: step, n, v: v * a * (ns.length > 1 ? 0.62 : 1), i, q, sl: false });
        last = ns.length;
      }
    }
    return out;
  }

  /* 主旋律の下に、和音の音ではもりを付ける。動く音の下では動かんほうが濁らん */
  function harmony(src, lead, ch, ins) {
    const m = /^~(?:@(\d+))?(?:v(\d+))?/.exec(src), out = [];
    for (const e of lead) {
      const C = ch.at(e.t).c; let n = e.n - 3;
      while (!C.pcs.slice(0, 4).includes(mod12(n))) n--;
      out.push({ t: e.t, d: e.d, n, v: e.v * (m[2] ? +m[2] : 7) / 12, i: m[1] ? +m[1] : ins, q: e.q, sl: false });
    }
    return out;
  }

  /* 太鼓の文字 → [音, 強さ] */
  const HIT = {
    k: ['kick', 0.82], K: ['kick', 1], s: ['snare', 0.8], S: ['snare', 1], z: ['snare', 0.26], h: ['hat', 0.5], H: ['hat', 0.85],
    o: ['open', 0.55], O: ['open', 0.8], c: ['crash', 0.7], C: ['crash', 1], t: ['tomH', 0.85], m: ['tomM', 0.9], l: ['tomL', 1],
    r: ['rim', 0.7], p: ['clap', 0.8], x: ['shake', 0.6], X: ['shake', 1]
  };

  const cache = {};
  /* 曲を開く。中身は more() を呼ぶたびに1節ずつ読む（1曲いっぺんに読むと、スマホでは画面が0.1秒止まる） */
  function openSong(name) {
    if (cache[name]) return cache[name];
    const S0 = SONGS[name], left = S0 ? S0.seq.split(/\s+/) : [], ins = Object.assign({ p1: 1, p2: 4, p3: 6, ba: 8 }, S0 && S0.ins);
    if (!S0) return null;
    const S = { name, bpm: S0.bpm, gain: S0.gain || 1, lp: S0.lp || 7000, mix: S0.mix || {}, echo: S0.echo == null ? 1 : S0.echo, ev: [], warn: [], marks: [], bars: 0, loopT: 0, loopI: 0, end: 0 };
    let k = 0;
    S.more = () => {
      if (!left.length) return false;
      const id = left.shift();
      if (k++ === (S0.loop || 0)) { S.loopT = S.end; S.loopI = S.ev.length; }
      if (S0.parts[id]) section(S, S0, id, ins); else S.warn.push('節が無い: ' + id);
      return true;
    };
    return (cache[name] = S);
  }
  /* 1曲ぜんぶ読む（検査用） */
  function compile(name) { const S = openSong(name); while (S && S.more()); return S; }

  function section(S, S0, id, ins0) {
    let P = S0.parts[id];
    if (P.like) P = Object.assign({}, S0.parts[P.like], P);            // 同じ節を、音色や太鼓だけ変えてもう1回
    const warn = S.warn, ins = Object.assign({}, ins0, P.ins), here = S.name + '.' + id, sec = S.end, tick0 = S.bars * BAR;
    const spt = 60 / S0.bpm / BEAT, sw = S0.swing || 0.5;
    /* はねるリズム：拍の前半と後半の長さの比だけ変える。3連符はもともとはねとるけん、そのまま */
    const at = t => { const b = Math.floor(t / BEAT), f = (t - b * BEAT) / BEAT; return (b + (t % 12 ? f : f < 0.5 ? f * 2 * sw : sw + (f - 0.5) * 2 * (1 - sw))) * BEAT * spt; };
    const tr = (S0.key || 0) + (P.key || 0), ch = chordLine(P.ch, tr, warn), len = ch.len, mine = [];
    const put = (v, list) => { for (const e of list) { const a = at(e.t), b = at(e.t + e.d); mine.push({ k: v, t: sec + a, d: b - a, g: Math.max(0.03, (b - a) * e.q), n: e.n, v: e.v, i: e.i, sl: e.sl, tick: e.t + tick0, td: e.d, sec: id }); } };
    let lead = null;
    for (const v of ['p1', 'p2', 'p3', 'ba']) {
      const src = P[v];
      if (!src) continue;
      if (src[0] === '#') put(v, pattern(src, ch, len, ins[v], v === 'ba', warn, here + '.' + v));
      else if (src[0] === '~') { if (lead) put(v, harmony(src, lead, ch, ins[v])); }
      else {
        const r = mml(src, ins[v], tr, warn, here + '.' + v);
        if (r.len !== len) warn.push(here + '.' + v + ': 長さが合わん ' + r.len / BAR + '小節 / 和音は ' + len / BAR + '小節');
        if (v === 'p1') lead = r.ev;
        put(v, r.ev);
      }
    }
    if (P.dr) for (let b = 0; b * BAR < len; b++) {
      const f = P.dr[b % P.dr.length], pat = S0.drum[f];
      if (!pat) { if (f !== '.') warn.push(here + ': 太鼓に無い字 ' + f); continue; }
      for (const row of pat.split('/')) {
        const r = row.replace(/\s+/g, ''), step = BAR / r.length;
        for (let i = 0; i < r.length; i++) {
          const h = HIT[r[i]];
          if (h) { const t = b * BAR + i * step; mine.push({ k: 'dr', t: sec + at(t), d: 0.1, s: h[0], v: h[1], tick: t + tick0, td: step, sec: id }); }
          else if (r[i] !== '.') warn.push(here + ': 太鼓に無い印 ' + r[i]);
        }
      }
    }
    mine.sort((a, b) => a.t - b.t);
    for (const e of mine) S.ev.push(e);
    S.marks.push({ id, bar: S.bars, bars: len / BAR, t: sec, ch: ch.list.map(e => ({ tick: e.t + tick0, d: e.d, s: e.c.s, pcs: e.c.pcs, bass: e.c.bass })) });
    S.end += at(len); S.bars += len / BAR;
  }

  /* ============================================================
     5. BGM を鳴らす（本番の AudioContext でも、検査用の OfflineAudioContext でも同じコード）
     ============================================================ */
  /* n番目の倍音の強さ。高い倍音ほど削る＝何分聞いても耳に刺さらんように */
  const pulse = w => n => Math.sin(Math.PI * n * w) * 2 / (Math.PI * n) / (1 + (n / 12) * (n / 12));
  const WAVE = {
    p50: pulse(0.5), p25: pulse(0.25), p12: pulse(0.125),
    flute: n => [0, 1, 0.20, 0.13, 0.04, 0.03][n] || 0,
    bell: n => [0, 1, 0.05, 0.28, 0.03, 0.10, 0, 0.04][n] || 0,
    /* 三角波に奇数倍音をちょっと足す。スマホの小さいスピーカーは低い音そのものが出らんけん、倍音で聞かせる */
    tri: n => (n % 2 ? (n % 4 === 1 ? 1 : -1) / Math.pow(n, 1.55) : 0.10 / n) / (1 + (n / 16) * (n / 16)),
    fat: n => 1 / Math.pow(n, 1.25) * (n % 2 ? 1 : 0.55) / (1 + (n / 11) * (n / 11))
  };
  /* 音色。w波形 g大きさ a立ち上がり d落ちつくまで s落ちついた後の強さ r余韻 vibゆれ(セント) */
  const INS = {
    1: { w: 'p25', g: 0.30, a: 0.005, d: 0.10, s: 0.70, r: 0.045, vib: 11 },   // 主役・細めの四角
    2: { w: 'p50', g: 0.25, a: 0.008, d: 0.14, s: 0.78, r: 0.060, vib: 9 },    // 主役・まるい四角
    3: { w: 'p12', g: 0.36, a: 0.004, d: 0.08, s: 0.58, r: 0.030, vib: 7 },    // 鼻にかかった細い音
    4: { w: 'p25', g: 0.27, a: 0.003, d: 0.09, s: 0.24, r: 0.035 },            // つまびき
    5: { w: 'p50', g: 0.24, a: 0.003, d: 0.05, s: 0.08, r: 0.025 },            // 短い刻み
    6: { w: 'p50', g: 0.17, a: 0.030, d: 0.25, s: 0.80, r: 0.110 },            // 敷き
    7: { w: 'flute', g: 0.46, a: 0.020, d: 0.16, s: 0.80, r: 0.090, vib: 9 },  // 笛
    8: { w: 'tri', g: 0.34, a: 0.004, d: 0.16, s: 0.76, r: 0.028 },            // 低音
    9: { w: 'fat', g: 0.50, a: 0.004, d: 0.12, s: 0.62, r: 0.028 },            // 太い低音
    10: { w: 'bell', g: 0.42, a: 0.003, d: 0.22, s: 0.12, r: 0.200 }           // 鈴
  };
  const PAN = { p1: -0.08, p2: 0.30, p3: -0.32, ba: 0, dr: 0.04 };
  const MIXV = { p1: 1, p2: 0.82, p3: 0.78, ba: 1, dr: 0.44 };

  /* 太鼓は雑音と「下がる音」だけで作る（素材は使わん）。[秒, 作り方]。1つずつ、要る時に作って使い回す。
     drop＝高さが f0 から f1 へ落ちる音  hiss＝消えていく雑音  noise(粗さ, 低いところを捨てる量)。粗くするとゲーム機の雑音らしくなる */
  const DSR = 32000;
  const drop = (x, f0, f1, fall, amp, len) => {
    const kf = Math.exp(-fall / DSR), ka = Math.exp(-len / DSR);
    for (let i = 0, ph = 0, f = f0 - f1, a = amp; i < x.length; i++, f *= kf, a *= ka) { ph += (f1 + f) / DSR * Math.PI * 2; x[i] += Math.sin(ph) * a; }
  };
  const noise = (rng, hold, hp) => { let v = 0, c = 0, lo = 0; return () => { if (c-- <= 0) { v = rng.next() * 2 - 1; c = hold - 1; } lo += (v - lo) * hp; return v - lo; }; };
  const hiss = (x, nz, amp, len) => { const k = Math.exp(-len / DSR); for (let i = 0, a = amp; i < x.length; i++, a *= k) x[i] += nz() * a; };
  const drive = (x, k, g) => { for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k) * g; };
  const DRUM = {
    kick:  [0.24, (x, r) => { drop(x, 230, 47, 36, 1.3, 13); hiss(x, noise(r, 2, 0.12), 0.5, 260); drive(x, 1.5, 0.86); }],
    snare: [0.22, (x, r) => { drop(x, 260, 178, 30, 0.55, 27); hiss(x, noise(r, 3, 0.10), 0.85, 19); drive(x, 1.3, 0.72); }],
    hat:   [0.07, (x, r) => hiss(x, noise(r, 1, 0.72), 0.75, 62)],
    open:  [0.26, (x, r) => hiss(x, noise(r, 1, 0.70), 0.62, 13)],
    shake: [0.09, (x, r) => { hiss(x, noise(r, 1, 0.60), 0.8, 34); for (let i = 0; i < 500; i++) x[i] *= i / 500; }],
    crash: [1.25, (x, r) => { hiss(x, noise(r, 2, 0.42), 0.50, 3.4); hiss(x, noise(r, 1, 0.65), 0.35, 9); }],
    rim:   [0.05, (x, r) => { drop(x, 1750, 1650, 10, 0.5, 95); drop(x, 820, 800, 10, 0.4, 80); hiss(x, noise(r, 1, 0.4), 0.25, 160); }],
    clap:  [0.20, (x, r) => { const nz = noise(r, 2, 0.22), f = DSR * 0.011; for (let i = 0; i < x.length; i++) x[i] = nz() * 0.75 * (i < f * 3 ? Math.exp(-(i % f) / DSR * 230) : Math.exp(-(i - f * 3) / DSR * 24)); }],
    tomH:  [0.26, (x, r) => { drop(x, 330, 176, 17, 0.9, 12); hiss(x, noise(r, 3, 0.1), 0.25, 60); drive(x, 1.3, 0.75); }],
    tomM:  [0.30, (x, r) => { drop(x, 255, 128, 15, 0.95, 11); hiss(x, noise(r, 3, 0.1), 0.25, 55); drive(x, 1.3, 0.78); }],
    tomL:  [0.34, (x, r) => { drop(x, 200, 92, 13, 1.0, 10); hiss(x, noise(r, 3, 0.1), 0.25, 50); drive(x, 1.3, 0.82); }]
  };
  const shape = {}, skins = {};
  /* 波の形だけなら、音を出してよか時になる前から作っておける */
  function drumShape(id) {
    if (shape[id]) return shape[id];
    const x = new Float32Array(Math.floor(DRUM[id][0] * DSR)), n = x.length;
    DRUM[id][1](x, new RNG(4004 + Object.keys(DRUM).indexOf(id)));
    for (let i = 0; i < 160; i++) x[n - 1 - i] *= i / 160;           // おしりを0にして、ぷつっと言わせん
    return (shape[id] = x);
  }
  function drum(ctx, id) {
    if (!skins[id]) { const x = drumShape(id); skins[id] = ctx.createBuffer(1, x.length, DSR); skins[id].getChannelData(0).set(x); }
    return skins[id];
  }

  const AHEAD = 0.7;                                   // 何秒先まで予約しとくか

  class Player {
    constructor(ctx, dest, song, only) {
      const G = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
      const place = (n, p) => { if (!ctx.createStereoPanner) return n; const s = ctx.createStereoPanner(); s.pan.value = p; n.connect(s); return s; };
      this.ctx = ctx; this.song = song; this.i = 0; this.t0 = 0; this.turn = -1; this.only = only || null; this.live = true;
      this.out = G(song.gain);
      const top = ctx.createBiquadFilter(); top.type = 'lowpass'; top.frequency.value = song.lp; top.Q.value = 0.3;
      top.connect(this.out); this.out.connect(dest);
      this.bus = {};
      for (const k in PAN) { const b = G(MIXV[k] * (song.mix[k] == null ? 1 : song.mix[k])); place(b, PAN[k]).connect(top); this.bus[k] = b; }
      /* やまびこ：付点8分おくれて、だんだん丸くなって消える */
      const dl = ctx.createDelay(1.5), fb = G(0.30), soft = ctx.createBiquadFilter();
      dl.delayTime.value = 45 / song.bpm; soft.type = 'lowpass'; soft.frequency.value = 2300; soft.Q.value = 0.2;
      for (const [k, v] of [['p1', 0.20], ['p2', 0.10], ['p3', 0.10]]) { const s = G(v * song.echo); this.bus[k].connect(s); s.connect(dl); }
      dl.connect(soft); soft.connect(fb); fb.connect(dl); place(soft, 0.25).connect(top);
      /* 長い音のゆれは1つの元を全員で分け合う（音ごとに作ると端末が苦しい） */
      this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 5.6;
      this.waves = {};
    }
    wave(id) {
      if (this.waves[id]) return this.waves[id];
      const N = 40, re = new Float32Array(N), im = new Float32Array(N);
      for (let n = 1; n < N; n++) re[n] = WAVE[id](n);
      return (this.waves[id] = this.ctx.createPeriodicWave(re, im));
    }
    start(at) { this.t0 = at; this.i = 0; this.lfo.start(Math.max(0, at)); }
    /* 次の音。節の終わりまで来たら次の節を読み、曲の終わりまで来たら折り返す */
    peek() {
      const S = this.song;
      while (this.i >= S.ev.length) if (!S.more()) { this.i = S.loopI; this.turn = this.t0 + S.end; this.t0 += S.end - S.loopT; break; }
      return S.ev[this.i];
    }
    /* until（音の時計の秒）までに鳴る分を先に予約しておく。画面が一瞬固まっても音は途切れん */
    pump(until) {
      if (!this.live) return;
      const now = this.ctx.currentTime;
      let e = this.peek();
      /* 端末が寝とった等で大きく遅れたら、溜まった音を一気に鳴らさんで、続きからやり直す */
      const late = e ? now - (this.t0 + e.t) : 0;
      if (late > 0.25) this.t0 += late + 0.05;
      for (; e && this.t0 + e.t < until; this.i++, e = this.peek()) if (!this.only || this.only.includes(e.k)) this.hit(e, this.t0 + e.t, now);
    }
    hit(e, t, now) {
      const c = this.ctx;
      if (t < now) { if (now - t > 0.06) return; t = now; }
      if (e.k === 'dr') {
        const b = c.createBufferSource(), g = c.createGain();
        b.buffer = drum(c, e.s); g.gain.value = e.v;
        b.connect(g); g.connect(this.bus.dr); b.start(t);
        b.onended = () => g.disconnect();
        return;
      }
      const I = INS[e.i] || INS[1], o = c.createOscillator(), g = c.createGain(), pk = I.g * e.v, end = t + e.g;
      o.setPeriodicWave(this.wave(I.w));
      o.frequency.value = 440 * Math.pow(2, (e.n - 69) / 12);
      if (e.sl) { o.detune.setValueAtTime(-180, t); o.detune.linearRampToValueAtTime(0, t + 0.055); }
      let vg = null;
      if (I.vib && e.g > 0.34) {
        vg = c.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.setValueAtTime(0, t + 0.18); vg.gain.linearRampToValueAtTime(I.vib, t + 0.42);
        this.lfo.connect(vg); vg.connect(o.detune);
      }
      const a = Math.min(I.a, e.g * 0.4);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(pk, t + a);
      g.gain.setTargetAtTime(pk * I.s, t + a, I.d);
      g.gain.setTargetAtTime(0, end, I.r);
      o.connect(g); g.connect(this.bus[e.k]);
      o.start(t); o.stop(end + I.r * 7);
      o.onended = () => { g.disconnect(); if (vg) { try { this.lfo.disconnect(vg); } catch (x) {} } };
    }
    /* いま曲のどこか（拍）。予約は少し先を行っとるけん、折り返しを耳が越えるまでは前の周で数える */
    beat() {
      const S = this.song, n = this.ctx.currentTime;
      return Math.max(0, n - this.t0 + (n < this.turn ? S.end - S.loopT : 0)) * S.bpm / 60;
    }
    fade(sec) {
      const g = this.out.gain, n = this.ctx.currentTime;
      this.live = false;
      g.cancelScheduledValues(n); g.setValueAtTime(this.song.gain, n); g.linearRampToValueAtTime(0, n + Math.max(0.02, sec));
      return n + sec + 0.05;
    }
    kill() { try { this.lfo.stop(); } catch (e) {} this.out.disconnect(); }
  }

  /* 検査用：曲を実時間を待たずに描く。本番と同じく、少しずつ先を予約しながら進める */
  function render(name, sec, o) {
    o = o || {};
    const sr = o.rate || 44100, song = Object.assign({}, compile(name), o.song || {});
    const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const c = new OC(2, Math.ceil(sec * sr), sr), p = new Player(c, c.destination, song, o.only);
    p.start(0); p.pump(AHEAD);
    if (c.suspend) for (let t = 0.25; t < sec; t += 0.25) c.suspend(t).then(() => { p.pump(c.currentTime + AHEAD); c.resume(); });
    else p.pump(sec);
    return c.startRendering();
  }

  /* ============================================================
     6. 曲（全部この場で書いた自前の曲。仮のBGM）

     どの曲も「四皇の4音」（その調の 1度・2度・5度・3度）でできとる。
     タイトルでは堂々と、戦闘では短調で、チャンピオン戦では長く引きのばして出てくる。
     主旋律は高くしすぎん（何分も聞くけん、耳に刺さる高さを避ける）。
     ============================================================ */
  const SONGS = {

    /* 開幕。堂々と、行進の足どり */
    title: {
      label: 'タイトル', bpm: 116, key: -4, seq: 'I A A2 B C', loop: 1, gain: 0.707, mix: { p2: 1.17, ba: 0.8, dr: 1.12 },
      ins: { p1: 1, p2: 4, p3: 6, ba: 8 },
      drum: {
        i: 'C..z k.z. K..z k.zz / ....s.......s...', j: 'K... s.zz K.k. s.ss',
        a: 'k... s..z k.k. s.z. / h.h. h.h. h.h. h.h.', b: 'k..k s..z k.k. s.zz / h.h. h.hh h.h. h.h.',
        c: 'C... s..z k.k. s.z. / ..h. h.h. h.h. h.h.', f: 'k..k s.zz tt mm ss SS / h.h. h.h. .... ....',
        d: 'k... r... k.k. r... / x.x. x.x. x.x. x.x.', D: 'C... r... k.k. r... / ..x. x.x. x.x. x.x.', e: 'k... r... k.k. s.zs / x.x. x.x. x.x. x...',
        r: 'k.zz s.zz k.zz s.zz / h... h... h... h...', R: 'k.ss k.ss ssss SSSS'
      },
      parts: {
        I: {
          ch: 'D|Bb|C|A7sus4 A7',
          p1: `o5 d4. <a16a16 >d4 f+4 | f4. d16d16 f4 b-4 | g4. e16e16 g4 >c4 | <a2 r4 <a8 b8`,
          p2: '#d4@4 1..1 1.2. 3..3 3.2.|1..1 1.2. 3..3 3.2.|1..1 1.2. 3..3 3.2.|3.2. 1.2. 3.4. 3.2.',
          p3: '#f3@6v9q8 X--- ---- X--- ----',
          ba: '#d2 1--- ..1. 1--- 5---|1--- ..1. 1--- 5---|1--- ..1. 1--- 5---|1--- 5--- 1--- 3---', dr: 'iiij'
        },
        A: {
          ch: 'D|G|Em7 A7|D|Bm7|G|Em7|A7sus4 A7',
          p1: `o5 d4. e8 a4 f+4 | g4. f+8 g8. a16 b4 | a4 g8 f+8 e4 c+8 e8 | f+4. e8 d4 <a8 b8 |
               >d4. e8 b4 a4 | g8. a16 b8 g8 d4 g8. f+16 | e4. f+8 g4 b8 a8 | ^4. g8 e4 c+4`,
          p2: '#a3@4 1.3. 2.3. 1.3. 2.3.|1.3. 2.3. 1.3. 2.34|1.3. 2.3. 1.3. 2.3.|1.3. 2.3. 1.34 5432',
          ba: '#d2 1--. ..1. 5--. ..5.|1--. ..1. 5--. 5.n.', dr: 'caabaaaf'
        },
        A2: {
          ch: 'D|G|Em7 A7|F#7|Bm7|G|Bb C|D',
          p1: `o5 d4. e8 a8. g16 f+4 | g4. a8 b8. a16 b8 >d8 | <b4 a8 g8 a4 e8 g8 | f+4. g+8 a+4 >c+4 |
               d4. c+8 <b4 f+4 | g8. a16 b8 >d8 <b4 g4 | f4 b-4 g4 >c4 | d2 r8 <a8 f+8 d8`,
          p3: '~@6v8', p2: '#a3@4 1232 1232 1232 1232',
          ba: '#d2 1-1- 5-1- 1-1- 5-8-|1-1- 5-1- 1-1- 5-n-', dr: 'cbabcbaf'
        },
        B: {
          ch: 'GM7|A|F#m7|Bm7|Gadd9|A|D/F#|B7',
          p1: `@2 o5 b2 a8 g8 f+8 g8 | a4. e8 e2 | a2 g8 f+8 e8 f+8 | f+4. d8 d2 |
               r8 g8 b4 >d4 <b8 g8 | >c+4. <b8 a4 e4 | f+4 a8 >d8 <a4 f+4 | b4. a8 f+4 d+4`,
          p2: '#b3@4 1.2. 3.4. 3.2. 3.2.', p3: '#e3@6v7q8 X--- ---- ---- ----',
          ba: '#d2 1--- ---- 5--- ..5.|1--- ---- 5--- 8---|1--- ---- 5--- ..5.|1--- ---- 5--- n---', dr: 'DddeDddf'
        },
        C: {
          ch: 'Em7|F#m7|G|A|Bb|Bb|C|A7',
          p1: `@1 o5 e8 e8 r8 e8 g4 b4 | f+8 f+8 r8 f+8 a4 >c+4 | <g8 g8 r8 g8 b4 >d4 | <a8 a8 r8 b8 >c+4 <a4 |
               b-4. a8 b-4 >d4 | <f4. g8 a8 b-8 a8 f8 | g4 >c4 e4. d8 | c+4. <a8 e8 g8 f+8 e8`,
          p2: '#b3@4 1212 3232 1212 3232',
          ba: '#d2 1.1. 1.1. 1.1. 1.1.', dr: 'rrrRcbbf'
        }
      }
    },

    /* ひかえ室。のんびり、はねるリズム */
    lobby: {
      label: 'ひかえ室', bpm: 106, swing: 0.62, seq: 'A A2 B C A3 A2 B2 C', loop: 0, gain: 0.551, mix: { p2: 1.8, p3: 2, ba: 1.12, dr: 1.25 }, lp: 6000,
      ins: { p1: 2, p2: 5, p3: 6, ba: 8 },
      drum: {
        a: 'k... r... k..k r... / x.x. x.x. x.x. x.x.', b: 'k..k r... k.k. r..z / x.x. x.x. x.x. x.x.',
        f: 'k... r... k.t. m.l. / x.x. x.x. x... ....', s: '.... .... .... r... / x... x... x... x...', o: 'k... r... k..k r... / h.o. h.h. h.o. h.h.', c: 'c... r... k..k r... / ..x. x.x. x.x. x.x.'
      },
      parts: {
        A: {
          ch: 'FM7|D7|Gm7|C7|Am7|Dm7|Gm7 C7|F6',
          p1: `o4 f8 g8 >c4. <a8 r4 | f+8. a16 >c4 r8 <a8 f+8 d8 | g8 a8 >d4. <b-8 r4 | l12 >c<b-a l8 g4 e4 r8 g8 |
               a8 b-8 >e4. c8 r4 | d8. c16 <a4 ^8 f8 r8 >c8 | d8 <b-8 >d8 f8 e8. d16 c8 <b-8 | a4 l12 fga l8 f4 r4`,
          p2: '#a3@5 .... X.X. .... X...', ba: '#c2q5 1..5 8... 1..5 3...|1..5 8... 5..3 n...', dr: 'caabaaaf'
        },
        A2: {
          ch: 'FM7|D7|Gm7|C7|Am7 D7|Gm7 C7|F6|Cm7 F7',
          p1: `o4 f8 g8 >c4. <a8 r8 >c8 | d8. c16 <a4 r8 f+8 a8 >c8 | d4. <b-8 r8 b-8 >d8 f8 | l12 ec<b- l8 g4 e4 r8 g8 |
               a8 >c8 e4 f+8. e16 d4 | l12 fd<b- l8 g8 b-8 >c4 e4 | f4. c8 <a4 r8 a8 | b-8. >c16 e-4 r8 c8 <a4`,
          p2: '#a3@5 ..X. X.X. ..X. X...', p3: '#c4@10v7 1... .... 3... ....|2... .... 4... ....', ba: '#c2q5 1..5 8... 1..5 3...|1..5 8... 5..3 n...', dr: 'cababaaf'
        },
        B: {
          ch: 'BbM7|Bbm6|Am7|D7|Gm7|C7|FM7|Cm7 F7',
          p1: `@7 o5 d4. c8 d4 f4 | d-4. c8 d-8. f16 g4 | e4 d8. c16 <a2 | f+8 a8 >c8 d8 r8 c8 <a8 f+8 |
               b-4. a8 b-8 >d8 r8 f8 | e4. d8 l12 c<b-g l8 e4 | a4. >c8 r8 <a8 g8 f8 | g4 b-8 >e-8 r8 e-8 c8 <a8`,
          p2: '#a3@5 .... X... ..X. X...', ba: '#c2q7 1--- 5--- 8--- 5---|1--- 5--- 3--- n---', dr: 'oooooobf'
        },
        C: {
          ch: 'BbM7|Bdim7|F/C|D7|Gm7|C7|F6 Dm7|Gm7 C7',
          p1: `@7 o5 f4. d8 r8 <b-8 >d8 f8 | f4. d8 r8 <b8 >d8 f8 | a4 l12 gaf l8 c4 <a4 | >c4 <a8 f+8 r8 a8 >c8 d8 |
               @2 <b-8 a8 b-8 >d8 g4. f8 | e8. d16 e8 g8 b-4 l12 agf l8 | a4 f8 c8 d4 <a4 | b-8 >d8 g8. f16 e4 c4`,
          p2: '#a3@5 ..X. X.X. ..X. X...', p3: '#c4@10v7 1... 3... 4... 3...', ba: '#c2q5 1..5 8... 1..5 3...|1..5 8... 5..3 n...', dr: 'oooboobf'
        },
        /* 2周目：太鼓をへらして鈴が歌う → 笛のところは四角い音で */
        A3: { like: 'A', ch: 'F6|D7|Gm7|C7|Am7|Dm7|Gm7 C7|F6', ins: { p1: 10 }, p3: '#a3@6v5q8 X--- ---- ---- ----', dr: 'ssssaaaf' },
        B2: {
          like: 'B', p1: `@2 o5 d4 l12 c<b-a l8 b-4 >f4 | d-4 l12 c<b-a l8 b-4 >g4 | e8. d16 c8 <b8 >c4 <a4 | f+8 a8 >c8 d8 r8 c8 <a8 f+8 |
               g8 a8 b-8 >d8 f4 d4 | e8 d8 c8 <b-8 g4 e4 | f8 a8 >c8 e8 r8 c8 <a8 f8 | g8 b-8 >e-4 r8 e-8 c8 <a8`
        }
      }
    },

    /* 戦闘。短調で前へ前へ。真ん中で低く構えて、最後に開ける */
    battle: {
      label: '戦闘', bpm: 152, key: -4, seq: 'I A A2 B C C2 A3 A4 B C C2', loop: 1, gain: 0.668, mix: { p3: 1.12 },
      ins: { p1: 1, p2: 4, p3: 6, ba: 8 },
      drum: {
        i: 'C..k ..k. K..k ..k. / ....S... ....S...', j: 'k.k. s.zz tttt mmll / H... H... .... ....',
        a: 'k... s..k k.k. s... / h.h. h.h. h.h. h.h.', b: 'k..k s..k k.k. s.zz / h.h. h.h. h.h. h...', c: 'C... s..k k.k. s... / ..h. h.h. h.h. h.h.',
        f: 'k..k s.zz s.tt mmll / h.h. h.h. .... ....', o: 'k..k s... ..k. s..z / h.o. h.o. h.o. h.o.', O: 'C..k s... ..k. s..z / ..o. h.o. h.o. h.o.',
        t: 'k..k ..t. k..k ..m. / h... h... h... h...', T: 'C..k ..t. k..k ..m. / .... h... h... h...', u: 'k..k ..t. s.zz s.ss / h... h... h... ....',
        R: 'k.zz s.zz k.zz s.zz / h.h. h.h. h.h. h.h.', F: 'ssss SSSS tttt mmll / K... K... K... K...',
        g: 'k... .... k... .... / h.h. h.h. h.h. h.h.', G: 'k... .... k... ..k. / h.h. h.h. h.h. h.o.'
      },
      parts: {
        I: {
          ch: 'Em|C D|Em|B7sus4 B7',
          p1: `o5 e8.d8.<b8 >e8.d8.<b8 | >c8.<b8.g8 >d8.<a8.f+8 | >e2^8 r8 <b16>d16e16g16 | f+8.e8.d+8 <b8.a8.f+8`,
          p2: '#g3@4 X..X ..X. X..X ..X.|X..X ..X. X..X ..X.|1231 2312 3123 1231|X..X ..X. X..X ..X.',
          ba: '#e2 1..1 ..1. 1..1 ..1.', dr: 'iiaj'
        },
        A: {
          ch: 'Em|C|D|Bm7|Em|C|Am7|B7',
          p1: `o5 !e4. f+8 b4 g4 | g8 e4 d8 e4 r8 d8 | ^4. e8 a4 f+4 | f+8 d4 <b8 >d4 r8 e8 |
               ^4. f+8 b4 >d4 | c8 <b4 a8 g8 b8 >c8 <b8 | a4 r8 a8 b8 >c8 <b8 a8 | b4 a8 f+8 d+8 f+8 a8 f+8`,
          p2: '#b3@4 1.3. 2.3. 1.3. 2.3.|1.3. 2.3. 1.34 5432|1.3. 2.3. 1.3. 2.3.|1.3. 2.3. 1.23 4565',
          ba: '#e2 1.1. 1.1. 1.1. 5.8.|1.1. 1.1. 1.1. 5.n.', dr: 'cabacabf'
        },
        A2: {
          ch: 'Em|C|D|G D/F#|Em|C|D B7|Em',
          p1: `o5 !e4. f+8 b8. a16 g4 | g8 e4 d8 e8 g8 >c8 <d8 | ^4. e8 a8. g16 f+4 | g8 b4 g8 a8 f+4 e8 |
               ^4. f+8 b4 >d8 <b8 | >c8 <b4 g8 e8 g8 b8 a8 | ^4. f+8 d+8 f+8 a8 b8 | g8 f+8 e4 r8 <b8 >d8 e8`,
          p3: '~@6v8', p2: '#b3@4 1231 2312 3123 1232', ba: '#e2 1.8. 1.8. 1.8. 1.8.|1.8. 1.8. 1.8. 5.n.', dr: 'cabacabf'
        },
        B: {
          ch: 'Em|F|Em|F|Em|F|F#m7b5|B7',
          p1: `@3 o4 l16 e8re g8re a8g8 e8d8 | f8rf a8rf >c8<a8 f8e8 | e8re g8re b8a8 g8a8 | >c4 <a4 f4 r8 d8 |
               e8re g8re a8g8 e8d8 | f8rf a8rf >c8<a8 >f8e8 | @1 <a4. >c8 e4 c4 | d+4. <b8 >f+4 a4`,
          p2: '#e4@5 .... .... ..3. 2.1.|.... .... ..3. 4.3.|.... .... ..3. 2.1.|.... 1.2. 3.4. 5.6.', p3: '#b3@6v7q8 .... .... .... ....|.... .... .... ....|.... .... .... ....|.... .... .... ....|X--- ---- ---- ----',
          ba: '#e2 1..1 ..1. 1..1 ..1.', dr: 'TttuttRF'
        },
        C: {
          ch: 'CM7|D|Bm7|Em|CM7|D|G|B7',
          p1: `@2 o5 !g4. a8 b4 e8 a8 | ^4. g8 f+4 d8 f+8 | ^4. e8 d4 <b4 | >e2 r8 e8 f+8 g8 |
               ^8 a8 b4 >e4 d8 <b8 | >d4. c8 <a4 f+4 | b4. a8 g4 d4 | d+4 f+8 a8 b8 a8 f+8 d+8`,
          p2: '#b3@4 1234 3212 3432 1232', ba: '#e2 1..1 ..1. 5..5 ..8.|1..1 ..1. 5..5 ..n.', dr: 'OoooOoob'
        },
        C2: {
          ch: 'CM7|D|Bm7|Em7|Am7|Bm7|C D|B7',
          p1: `@1 o5 !g4. a8 b4 e8 a8 | ^4. g8 f+4 d8 f+8 | ^4. e8 d4 f+4 | g8 f+8 e8 <b8 >e4 r8 e8 |
               c8 <a8 >c8 e8 g4 e4 | d8 <b8 >d8 f+8 a4 f+4 | e8 g8 >c4 <f+8 a8 >d4 | <b4. a8 f+8 d+8 <b8 a8`,
          p3: '~@6v8', p2: '#b3@4 1234 3212 3432 1232', ba: '#e2 1.1. 1.1. 5.5. 8.5.|1.1. 1.1. 5.5. 8.n.', dr: 'OoooRRRF'
        },
        /* 2周目：いったん引いて（太鼓は刻みだけ・まるい音）、また積み上げる */
        A3: { like: 'A', ins: { p1: 2 }, p2: '#e4@5 1.3. 2.3. 1.3. 2.3.', p3: '#b2@6v7q8 X--- ---- ---- ----', ba: '#e2 1--- ---- 1--- 5.8.|1--- ---- 1--- 5.n.', dr: 'gGgGacbf' },
        A4: { like: 'A2', ins: { p1: 3 }, p2: '#b3@4 1.3. 2.3. 1.34 5432', dr: 'cabacabf' }
      }
    },

    /* ダブル・タッグ。速くて弾む。Cの節は2つの主旋律が代わりばんこに話す＝相棒どうし */
    battle2: {
      label: 'ダブル・タッグ', bpm: 164, seq: 'I A A2 B C D A3 A2 B C D', loop: 1, gain: 0.697, mix: { p2: 1.12, p3: 1.1 },
      ins: { p1: 1, p2: 5, p3: 6, ba: 9 },
      drum: {
        i: 'k..k s... .k.. s... / h.hh h.hh h.hh h.hh', j: 'k..k s... s.zz mmll / h.hh h.hh .... ....',
        a: 'k..k s..k .k.. s..z / h.hh h.hh h.hh h.hh', c: 'C..k s..k .k.. s..z / ..hh h.hh h.hh h.hh', b: 'k..k s..k .k.k s.zs / h.hh h.hh h.hh h.o.',
        d: 'k... k... k... k... / ..o. s.o. ..o. s.o.', D: 'C... k... k... k... / ..o. s.o. ..o. s.o.', e: 'k... k... k.k. k.k. / ..o. s.o. ..o. s.ss',
        f: 'k..k s.zz s.tt mmll / h.hh h.hh .... ....', x: 'K.k. ..k. ..k. ..k. / ....p... ....p...', y: 'K... K... K... K.kk / ....p... ....p.pp',
        r: 'k.zz s.zz k.zz s.zz / h.h. h.h. h.h. h.h.', F: 'ssss SSSS tttt mmll / K... K... K... K...',
        q: 'k... p... .... p... / h... h... h... h...', Q: 'k... p... .... p.pp / h... h... h... h.o.'
      },
      parts: {
        I: {
          ch: 'Am7|D9', p1: 'r1 | r2 r8 o5 e16g16 a8 g8', p2: '#c4@5 .... .... .... ....|..X. ...X ..X. ....',
          ba: `o2 a8r16a16 r16g16a8 >c8d8d+8e8 | d8r16d16 r16c16d8 f+8e8d8c8`, dr: 'ij'
        },
        A: {
          ch: 'Am7|D9|Am7|D9|FM7|G|Am7|E7#9',
          p1: `o4 a8.b16^8 >e4 c8 r8 <a8 | >d8.c16^8 <a4 f+8 a8 >c8 | e8.d16^8 c4 <a8 r8 >e8 | f+8.e16^8 d8 c8 <a8 g8 f+8 |
               a8.b16^8 >e4 c8 r8 <a8 | g8.a16^8 >d4 <b8 r8 >d8 | c8.d16^8 a4 e8 g8 a8 | g+8.e16^8 d4 <b8 >d8 e8`,
          p2: '#c4@5 ..X. ...X ..X. ..X.',
          ba: `o2 a8r16a16 r16g16a8 >c8d8d+8e8 | d8r16d16 r16c16d8 f+8e8d8c8 | <a8r16a16 r16g16a8 >c8d8d+8e8 | d8r16d16 r16c16d8 c8<b8a8g8 |
               f8r16f16 r16>c16<f8 a8>c8<f8f+8 | g8r16g16 r16>d16<g8 b8>d8<g8g+8 | a8r16a16 r16g16a8 >c8d8d+8e8 | <e8r16e16 r16e16g+8 b8>d8<b8g+8`, dr: 'cabacabf'
        },
        /* 2周目の頭：太鼓は手拍子だけ。低音と主旋律のかけ合いを聞かせる */
        A3: { like: 'A', ins: { p1: 3 }, dr: 'qqqQcabf' },
        A2: {
          ch: 'Am7|D9|Am7|D9|FM7|G|Am7|E7#9',
          p1: `o4 a8.b16^8 >e4 g8 r8 e8 | f+8.e16^8 d4 c8 <a8 >c8 | e8.g16^8 a4 g8 r8 e8 | f+8.a16^8 >c4 <a8 f+8 d8 |
               e8.c16^8 <a4 >c8 e8 a8 | d8.<b16^8 g4 b8 >d8 g8 | a8.g16^8 e4 d8 c8 <a8 | b8.>d16^8 g+4 r8 e8 g+8`,
          p2: '#c4@5 ..X. ...X ..X. ..X.', p3: '~@6v7',
          ba: `o2 a8r16a16 r16g16a8 >c8d8d+8e8 | d8r16d16 r16c16d8 f+8e8d8c8 | <a8r16a16 r16g16a8 >c8d8d+8e8 | d8r16d16 r16c16d8 c8<b8a8g8 |
               f8r16f16 r16>c16<f8 a8>c8<f8f+8 | g8r16g16 r16>d16<g8 b8>d8<g8g+8 | a8r16a16 r16g16a8 >c8d8d+8e8 | <e8r16e16 r16e16g+8 b8>d8<b8g+8`, dr: 'cabacabf'
        },
        B: {
          ch: 'Dm7|G7|CM7|FM7|Bm7b5|E7|Am7|A7',
          p1: `@2 o5 f4. e8 d4 f4 | d4. c8 <b4 >d4 | e4. d8 c4 e8 g8 | a4. g8 e8 c8 <a8 >c8 |
               d4. c8 <b4 >d4 | g+4. f8 e8 d8 <b8 >e8 | c4 <a8 >c8 e8 g8 e8 c8 | c+4 e8 g8 a4 g8 e8`,
          p2: '#c4@4 1.3. 2.4. 1.3. 2.4.|1.3. 2.4. 3.4. 5.4.', ba: '#d2q5 1.18 1.18 1.18 1.18|1.18 1.18 5.5. 8.n.', dr: 'DdddDdde'
        },
        C: {
          ch: 'Am7|Am7|F9|F9|Am7|Am7|D9|E7',
          p1: `@1 o5 a8g8 e8.g16 a8r8 e16d16c16d16 | e8c8 <a8.b16 >c8r8 <a8>c8 | r1 | r1 |
               c8d8 e8.g16 a8r8 g16e16d16c16 | d8e8 g8.a16 >c8<a8 g8e8 | r1 | e8d8 <b8g+8 b8>d8 e8g+8`,
          p2: `@3 r1 | r1 | o5 a8g8 f8.g16 a8r8 e-16d16c16d16 | e-8c8 <a8.>c16 d8r8 <a8>c8 |
               r1 | r1 | f+8e8 d8.e16 f+8r8 a16f+16e16d16 | <b8g+8 e8d8 e8g+8 b8>d8`,
          p3: '#c4@5v11 ..X. ...X ..X. ....',
          ba: `o2 a8r16a16 r16g16a8 >c8d8d+8e8 | <a8r16a16 r16g16a8 >c8d8<a8g8 | f8r16f16 r16f16f8 a8>c8d8d+8 | <f8r16f16 r16f16f8 >c8<b8a+8a8 |
               a8r16a16 r16g16a8 >c8d8d+8e8 | <a8r16a16 r16g16a8 >c8d8<a8g8 | >d8r16d16 r16c16d8 f+8e8d8c8 | <e8r16e16 r16e16g+8 b8>d8<b8g+8`, dr: 'caabcabf'
        },
        D: {
          ch: 'Am7|C D|Am7|C D|F|G|E7sus4|E7',
          p1: `@1 o4 a8a16r16 >c8d8 r8e8 r8g8 | e8g8 e8r8 f+8a8 f+8r8 | a8a16r16 g8e8 r8d8 r8c8 | c8e8 g8r8 d8f+8 a8r8 |
               >c4. <a8 f4 a4 | b4. g8 d4 g4 | a4 e8 a8 b4 a4 | g+2 r8 <e8 g8 g+8`,
          p3: '~@6v8', p2: '#c4@5 X.X. ..X. .X.X ..X.|X.X. X... X.X. X...|X.X. ..X. .X.X ..X.|X.X. X... X.X. X...|1231 2312 3123 1232|1231 2312 3123 1232|1231 2312 3123 1232|1234 5654 3212 3456',
          ba: '#d2 1.1. ..1. .1.1 ..5.|1.1. 1... 1.1. 1.n.|1.1. ..1. .1.1 ..5.|1.1. 1... 1.1. 1.n.|1.1. 1.1. 5.5. 8.5.|1.1. 1.1. 5.5. 8.n.|1.1. 1.1. 1.1. 1.1.|1.1. 1.1. 5.3. 1.n.', dr: 'xyxyrrrF'
        }
      }
    },

    /* 四つ巴。同じ節が短3度ずつ上の調へ移って、4つでひと回り＝4人が順に名乗る */
    royal: {
      label: '四つ巴', bpm: 160, key: -5, seq: 'A1 A2 A3 A4 B C C2 A5 A6 A7 A8 B C C2', loop: 0, gain: 0.711, mix: { ba: 1.19 },
      ins: { p1: 1, p2: 4, p3: 6, ba: 9 },
      drum: {
        a: 'k..k ..s. k... s... / h.h. h.h. h.h. h.h.', c: 'C..k ..s. k... s... / ..h. h.h. h.h. h.h.', b: 'k..k ..s. k.s. s.zz / h.h. h.h. h.h. h...',
        t: 'k..t ..k. t..k ..m. / h... h... h... h...', T: 'C..t ..k. t..k ..m. / .... h... h... h...', u: 'k..t ..k. ttmm llSS / h... h... .... ....',
        o: 'k... s.k. k... s... / h.o. h.o. h.o. h.o.', O: 'C... s.k. k... s... / ..o. h.o. h.o. h.o.', p: 'k... s.k. k.k. s.zz / h.o. h.o. h.o. h...', F: 'k.ss s.ss tttt mmll / h... h... .... ....',
        q: 'k..k ..p. k... p... / h... h... h... h...', Q: 'k..k ..p. k.p. p.pp / h... h... h... h...'
      },
      parts: {
        A1: {
          ch: 'Am|F|Dm|G7', p1: `@1 o4 !a8. a16 b8 >e8 r8 c8 <b8 a8 | >c4 <a8 f8 r8 a16 b16 >c8 <a8 | >d4. <a8 >f8 e8 d4 | <b8 >d8 g8. f16 d8 <b8 g8 b8`,
          p2: '#c4@4 1.3. .2.3 1.3. 2.3.', ba: '#e2 1..1 ..1. 1..5 ..8.', dr: 'caab'
        },
        A2: {
          ch: 'Cm|Ab|Fm|Bb7', p1: `@3 o5 !c8. c16 d8 g8 r8 e-8 d8 c8 | e-4 c8 <a-8 r8 >c16 d16 e-8 c8 | f4. c8 a-8 g8 f4 | d8 f8 b-8. a-16 f8 d8 <b-8 >d8`,
          p2: '#c4@4 1.3. .2.3 1.3. 2.3.', ba: '#e2 1..1 ..1. 1..5 ..8.', dr: 'aaab'
        },
        A3: {
          ch: 'Ebm|B|Abm|Db7', p1: `@2 o5 !e-4. f8 b-4 g-4 | d+4. f+8 b8. a+16 f+4 | a-4. g-8 e-8 <b8 >e-4 | d-8. f16 a-8 b8 r8 a-8 f8 d-8`,
          p2: '#c4@4 1231 2312 3123 1232', ba: '#e2 1.1. 5.1. 1.1. 5.8.', dr: 'cbab'
        },
        A4: {
          ch: 'F#m|D|Bm|E7', p1: `@1 o5 !f+8. f+16 g+8 >c+8 r8 <a8 g+8 f+8 | a4 f+8 d8 r8 f+16 g+16 a8 >d8 | <b4. f+8 >d8 c+8 <b4 | g+16a16b8 >e8 d8 <b8 g+8 e8 g+8`,
          p3: '~@6v8', p2: '#c4@4 1231 2312 3123 1232', ba: '#e2 1.1. 5.1. 1.1. 5.8.|1.1. 5.1. 1.1. 5.n.', dr: 'cabF'
        },
        B: {
          ch: 'Am7|Am7|Fadd9|Fadd9|Dm7|Dm7|E7|E7',
          p1: `@1 o4 a16b16>e8c8<a8 r2 | >c16d16g8e8c8 r2 | <f16g16>c8<a8f8 r2 | a16b16>e8c8<a8 r2 |
               >d16e16a8f8d8 r2 | f16g16>c8<a8f8 r2 | e16f+16b8g+8e8 r2 | e8 g+8 b8 >e8 d8 <b8 g+8 e8`,
          p2: `@3 r2 o5 g16e16c8<a8>e8 | r2 e16c16<a8g8>c8 | r2 a16g16e8c8e8 | r2 e16c16<a8f8a8 |
               r2 >c16<a16f8d8f8 | r2 >f16d16c8<a8>c8 | r2 d16<b16g+8e8g+8 | r2 >g+16e16d8<b8>d8`,
          p3: '#c4@6v7q8 X--- ---- ---- ----', ba: '#e2 1..1 ..1. 1..1 ..1.', dr: 'TtttttuF'
        },
        C: {
          ch: 'C|G/B|Am7|Em7|F|C/E|Dm7|G7 E7',
          p1: `@1 o5 !c8 d8 g4. e8 r8 c8 | d8. <b16^8 g8 >d4 r8 d16e16 | e8 c8 a4. g8 e8 g8 | g4 e8. d16 <b4 r8 b8 |
               >c8 <a8 >f4. e8 c8 <a8 | >e8. c16^8 <g8 >g4 e8 c8 | f8 d8 f8 a8 >c4 <a8 f8 | d8 f8 <b8 >d8 <g+8 b8 >d8 e8`,
          p2: '#c4@4 1.3. 2.3. 1.3. 2.3.|1.3. 2.3. 1.23 4543', ba: '#e2 1.1. 5.1. 1.1. 5.8.', dr: 'OoopOoop'
        },
        C2: {
          ch: 'Eb|Bb/D|Cm7|Gm7|Ab|Eb/G|Fm7|E7sus4 E7',
          p1: `@1 o5 !e-8 f8 b-4. g8 r8 e-8 | f8. d16^8 <b-8 >f4 r8 f16g16 | g8 e-8 >c4. <b-8 g8 b-8 | b-4 g8. f16 d4 r8 d8 |
               e-8 c8 a-4. g8 e-8 c8 | g8. e-16^8 <b-8 >b-4 g8 e-8 | a-8 f8 a-8 >c8 e-4 c8 <a-8 | a4 e8 b8 g+8 e8 d8 <b8`,
          p3: '~@6v8', p2: '#c4@4 1231 2312 3123 1232', ba: '#e2 1.1. 5.1. 1.1. 5.8.', dr: 'OoopOooF'
        },
        /* 2周目は名乗る順の音色を入れかえる。頭は手拍子だけ */
        A5: { like: 'A1', ins: { p1: 2 }, p1: `@2 o4 !a8. a16 b8 >e8 r8 c8 <b8 a8 | >c4 <a8 f8 r8 a16 b16 >c8 <a8 | >d4. <a8 >f8 e8 d4 | <b8 >d8 g8. f16 d8 <b8 g8 b8`, dr: 'qqqQ' },
        A6: { like: 'A2', dr: 'qqqQ' }, A7: { like: 'A3', p3: '#c4@6v7q8 X--- ---- ---- ----' }, A8: { like: 'A4' }
      }
    },

    /* 最後の1体。せき立てる。でも途中で一度だけ光が差す（B） */
    pinch: {
      label: '最後の1体', bpm: 172, key: -2, seq: 'I A B C D', loop: 1, gain: 0.687, mix: { p2: 0.9 },
      ins: { p1: 1, p2: 5, p3: 6, ba: 8 },
      drum: {
        h: 'K..k .... K..k .... / h.h. h.h. h.h. h.h.', a: 'k..k s... k..k s... / h.h. h.h. h.h. h.h.', c: 'C..k s... k..k s... / ..h. h.h. h.h. h.h.', b: 'k..k s... k..k s.zz / h.h. h.h. h.h. h...',
        o: 'k... s... k.k. s... / h.o. h.o. h.o. h.o.', O: 'C... s... k.k. s... / ..o. h.o. h.o. h.o.', p: 'k... s... k.k. s.ss / h.o. h.o. h.o. ....',
        t: 'K..k ..t. K..k ..m. / h.h. h.h. h.h. h.h.', r: 'k.zz k.zz k.zz k.zz / h.h. h.h. h.h. h.h.', R: 'k.ss k.ss k.ss k.ss / h.h. h.h. h.h. h.h.', f: 'k..k s.zz tttt mmll / h.h. h.h. .... ....', F: 'ssss ssss SSSS SSSS / k... k... K... K...'
      },
      parts: {
        I: { ch: 'Dm|Dm', p1: 'r1 | r2 o5 d8 f8 a8 >d8', p2: '#a3@5 1213 1213 1213 1213', ba: '#d2 1..1 .... 1..1 ....', dr: 'hf' },
        A: {
          ch: 'Dm|Dm/C|Bb|A7|Dm|F/C|Bb C|A7',
          p1: `o5 !d8 d16e16 a4 r8 f8 e8 d8 | f8 f16e16 d4 r8 <a8 >d8 f8 | b-4. a8 f8 d8 f8 g8 | a4 g8. e16 c+4 r8 <a8 |
               !>d8 d16e16 a4 r8 a8 g8 f8 | a8 a16g16 f4 r8 c8 f8 a8 | b-4 f8. a16 g4 >c4 | <a4. g8 e8 c+8 <a8 >c+8`,
          p2: '#a3@5 1213 1213 1213 1213', ba: '#c2 1.1. 1.1. 1.1. 1.1.|1.1. 1.1. 1.1. 1.n.', dr: 'cabacabf'
        },
        B: {
          ch: 'Bb|C|Dm|Dm|Bb|C|F|A7',
          p1: `@2 o5 f4. g8 b-4 >d4 | c4 <b-8. a16 g4 e4 | f4. e8 d4 a4 | ^4 r8 d16e16 f8 a8 g8 f8 |
               b-4. a8 g8 f8 d8 f8 | g8. a16^8 g8 e4 c8 e8 | f8 g8 >c4. <a8 f8 c8 | c+4 e8 a8 g8 e8 c+8 <a8`,
          p2: '#a3@4 1234 3212 3432 1232', p3: '#e3@6v7q8 X--- ---- ---- ----', ba: '#c2 1..1 ..1. 5..5 ..8.|1..1 ..1. 5..5 ..n.', dr: 'OoopOoof'
        },
        C: {
          ch: 'Dm|A7/C#|Dm/C|Bm7b5|Bb|Dm/A|Gm6|A7',
          p1: `@3 o5 d8 r8 d8 e8 f8 r8 d8 r8 | c+8 r8 c+8 e8 g8 r8 e8 r8 | d8 r8 d8 f8 a8 r8 f8 r8 | d8 r8 d8 f16a16 b8 r8 a8 r8 |
               @1 b-4. a8 f4 d4 | a4. f8 d4 <a4 | b-8 >d8 e8 g8 b-4 g4 | a4 c+8 e8 g8 e8 c+8 <a8`,
          p2: '#a3@5 1.2. 3.2. 1.2. 3.2.', ba: '#a1 1..1 ..1. 1..1 ..1.', dr: 'ttttrrRf'
        },
        D: {
          ch: 'Gm|A7|Dm|Dm/C|Bb|Gm|A7sus4|A7',
          p1: `@1 o5 g4. a8 b-4 >d4 | c+4. <a8 e8. f16 g4 | f4. g8 a4 >d4 | <a8. g16 f4 d8 f8 a4 |
               b-4. a8 b-8 >c8 d8 <b-8 | g4. f8 g8 a8 b-8 g8 | a4 d8 e8 a4 >d4 | c+8 <a8 g8 e8 c+8 e8 g8 a8`,
          p3: '~@6v8', p2: '#a3@5 1213 1213 1213 1213', ba: '#c2 1.1. 1.1. 1.1. 1.1.|1.1. 1.1. 5.5. 8.n.', dr: 'cabbcaRF'
        }
      }
    },

    /* チャンピオン戦。Cの節で「四皇の4音」を1小節に1音まで引きのばして歌う */
    champion: {
      label: 'チャンピオン戦', bpm: 146, key: -2, seq: 'I A A2 B C C2 A3 A4 B C C2', loop: 1, gain: 0.713, mix: { dr: 0.87 },
      ins: { p1: 1, p2: 4, p3: 6, ba: 9 },
      drum: {
        i: 'C... l.l. m... l.l. / k... .... k... ....', j: 'K... l.l. t.t. mmll / k... .... .... ....',
        a: 'k.kk s.kk k.kk s.kk / h.h. h.h. h.h. h.h.', c: 'C.kk s.kk k.kk s.kk / ..h. h.h. h.h. h.h.', b: 'k.kk s.kk k.kk s.ss / h.h. h.h. h.h. h...',
        m: 'k... ..l. k... l.l. / h... h... h... h...', M: 'C... ..l. k... l.l. / .... h... h... h...', n: 'k... ..l. k.t. mmll / h... h... h... ....',
        o: 'k..k s... k.k. s... / h.o. h.o. h.o. h.o.', O: 'C..k s... k.k. s... / ..o. h.o. h.o. h.o.', p: 'k..k s... k.k. s.zz / h.o. h.o. h.o. h...',
        f: 'k..k s.zz s.tt mmll / h.h. h.h. .... ....', F: 'ssss SSSS tttt mmll / K... K... K... K...'
      },
      parts: {
        I: {
          ch: 'Em D|Em|F|B7', p1: `@2 o4 e2 f+2 | b2. g4 | >c2 <a4 f4 | b4 a4 f+4 d+4`,
          p2: '#e4@5v10 1.1. 2.2. 3.3. 2.2.', p3: '#b2@6v8q8 X--- ---- ---- ----', ba: '#e2 1--- 1.1. 1--- 1.1.', dr: 'iiij'
        },
        A: {
          ch: 'Em|C|Am|B7|Em|C|F|B7',
          p1: `@1 o5 !e4. f+8 b2 | g4. a8 g4 e4 | >c4. <b8 a4 >c8 <b8 | ^4. a8 f+4 d+4 |
               !e4. f+8 b4 >e4 | d8 c8 <b8 g8 e4 r8 g8 | a4. >c8 <a4 f4 | f+4. a8 d+8 f+8 a8 b8`,
          p2: '#b3@4 1.11 2.22 3.33 2.22', ba: '#e2 1.11 1.11 1.11 1.11|1.11 1.11 1.11 5.n.', dr: 'cabacabf'
        },
        A2: {
          ch: 'Em|G/D|C|B7|Am|Em/G|F#m7b5|B7',
          p1: `o5 !b4. a8 g4 e4 | b4. >d8 <b4 g4 | g4. a8 g8 e8 c8 e8 | f+4. g8 f+4 d+4 |
               a4. b8 >c4 <a4 | b4. g8 e4 b8 a8 | ^4 >c4 <a4 f+4 | d+8 f+8 a8 b8 >c8 <b8 a8 f+8`,
          p3: '~@6v8', p2: '#b3@4 1.11 2.22 3.33 2.22', ba: '#e2 1.11 1.11 1.11 1.11', dr: 'cabacabF'
        },
        B: {
          ch: 'Em|Cm|Em|Cm|Am|Fm|B7sus4|B7',
          p1: `@3 o4 g4. e8 b4 g4 | g4. e-8 >c4 <g4 | b4. g8 >e4 <b4 | >c4. <g8 >e-4 c4 |
               @2 e4. c8 <a4 >e4 | f4. c8 <a-4 >f4 | f+4. e8 <b4 >e4 | d+4 f+4 a4 b4`,
          p2: '#e4@5 1.3. ..2. 1.3. ..2.', p3: '#b2@6v7q8 X--- ---- ---- ----', ba: '#e2 1--- ..1. 1--- 1.1.', dr: 'MmmnMmbF'
        },
        C: {
          ch: 'C|D|Bm7|Em|Am7|D|G|B7',
          p1: `@1 o5 !e2. e8 d8 | f+2. f+8 e8 | b2. b8 a8 | g2 r8 e8 f+8 g8 |
               a2 b4 >c4 | <a4. f+8 d4 f+4 | b2 >d4 <b4 | a4. f+8 d+4 <b4`,
          p2: '#b3@4 1234 3212 3432 1232', ba: '#e2 1.11 1.11 5.55 8.55|1.11 1.11 5.55 8.n.', dr: 'OoopOoop'
        },
        C2: {
          ch: 'Eb|F|Dm7|Gm|Cm7|F|Bb|B7',
          p1: `@1 o5 !g2. g8 f8 | a2. a8 g8 | >d2. d8 c8 | <b-2 r8 g8 a8 b-8 |
               >c2 d4 e-4 | c4. <a8 f4 a4 | b-4. a8 b-4 >d4 | d+4. <b8 a8 f+8 d+8 f+8`,
          p3: '~@6v8', p2: '#b3@4 1234 3212 3432 1232', ba: '#e2 1.11 1.11 5.55 8.55|1.11 1.11 5.55 8.n.', dr: 'OoopOooF'
        },
        /* 2周目：太鼓を遠くへ下げて、低い声で同じ節を歌う → 元の重さへ戻る */
        A3: { like: 'A', ins: { p1: 2 }, p2: '#e4@5v10 1.1. 2.2. 3.3. 2.2.', p3: '#b2@6v7q8 X--- ---- ---- ----', ba: '#e2 1--- ---- 1--- 1.1.|1--- ---- 1--- 5.n.', dr: 'MmMnMmMF' },
        A4: { like: 'A2', ins: { p1: 1 } }
      }
    },

    /* 勝った。はじめの4小節だけ「ばんざい」、あとは明るく回る */
    win: {
      label: '勝利', bpm: 132, key: -3, seq: 'I A B', loop: 1, gain: 0.645, mix: { p2: 1.4, ba: 0.92, dr: 1.25 },
      ins: { p1: 1, p2: 4, p3: 6, ba: 8 },
      drum: {
        i: 'C..k s... k... s... / .... .... ....', j: 'k... s... k... s... / .... .... .... ....', e: 'C... .... S.zz S... / k... .... k... k...',
        a: 'k... p... k.k. p... / h.h. h.h. h.h. h.h.', b: 'k... p... k.k. p.zz / h.h. h.hh h.h. h.h.', c: 'c... p... k.k. p... / ..h. h.h. h.h. h.h.', f: 'k... p... k.t. m.l. / h.h. h.h. h... ....'
      },
      parts: {
        I: {
          ch: 'D|G A|Bm7 G|D', p1: `o5 !d16d16r16d16 e8a4 f+8 a8 r8 | b8.a16 g8b8 a8.g16 e8a8 | f+8.g16 a8>d8 <b8.>c+16 d8e8 | !d4 <a8f+8 d4 r4`,
          p3: '~@6v9', p2: '#a3@4 X.X. X.XX .X.X X...|X..X X.X. X..X X.X.|X..X X.X. X..X X.X.|X... 3.2. 1... ....', ba: '#d2 1.1. 1.11 .1.1 5...|1..1 1.1. 1..1 1.1.|1..1 1.1. 1..1 1.1.|1--- 5.3. 1--- ....', dr: 'cjje'
        },
        A: {
          ch: 'D|F#m7|G|A7|Bm7|F#m7|G A|D',
          p1: `@2 o5 d8 e8 a4 f+8 a8 f+8 e8 | c+8 e8 a4 r8 a8 g+8 a8 | b4 a8 g8 r8 g8 a8 b8 | >c+4 <b8 a8 e4 r8 a8 |
               >d4. <b8 f+4 b4 | a4. f+8 c+4 e8 f+8 | g4 b4 a4 >c+4 | d4 <a8 f+8 d4 r4`,
          p2: '#a3@5 ..X. ..X. ..X. ..X.', ba: '#d2 1--. 5.1. 1--. 5.8.|1--. 5.1. 1--. 5.n.', dr: 'cabacabf'
        },
        B: {
          ch: 'G|A|F#m7|Bm7|Em7|A7|D Bm7|Em7 A7',
          p1: `o5 b4. a8 g8 a8 b8 >d8 | c+4. <b8 a4 r4 | a4. g8 f+8 e8 f+8 a8 | b4. f+8 d4 r4 |
               e8 f+8 g8 b8 r8 g8 b8 >d8 | c+8 <b8 a8 g8 r8 e8 g8 a8 | f+4 d8 f+8 b4 a8 f+8 | g4 e8 g8 a4 c+4`,
          p2: '#a3@4 1.3. 2.3. 1.3. 2.3.', p3: '#e3@6v7q8 X--- ---- ---- ----', ba: '#d2 1--- 5.1. 8--- 5.n.', dr: 'cabbabaf'
        }
      }
    },

    /* 負けた。静かに。最後は長調で終わる＝また来ればよか */
    lose: {
      label: '敗北', bpm: 84, key: -2, seq: 'A B', loop: 0, gain: 0.534, mix: { p3: 1.12, dr: 1.6 }, lp: 5000,
      ins: { p1: 7, p2: 10, p3: 6, ba: 8 },
      drum: { a: '.... .... .... .... / x... x... x... x...', b: 'k... .... k... .... / x.x. X.x. x.x. X.x.' },
      parts: {
        A: {
          ch: 'Bm7|GM7|D|A|Bm7|GM7|Em7|A7sus4 A7',
          p1: `o5 d4. c+8 <f+4 a4 | b2 r8 b8 >c+8 d8 | f+4. e8 d4 <a4 | >e2 r4 <a8 b8 |
               >d4. c+8 <f+4 a4 | b4. >d8 g4 f+8 e8 | g4. f+8 e4 <b4 | >d4. e8 c+4 <a4`,
          p2: '#f+3@10 1... 3... 4... 3...|1... 3... 4... 5...', p3: '#c+3@6v6q8 X--- ---- ---- ----', ba: '#d2 1--- ---- 5--- ----', dr: 'a'
        },
        B: {
          ch: 'GM7|A/G|F#m7|Bm7|Em7|A7|D|D',
          p1: `o5 d8 g8 b4. a8 g8 f+8 | e4. a8 >c+4 <a4 | a4. g8 f+8 e8 c+8 e8 | f+2 r8 d8 e8 f+8 |
               g4. f+8 e8 d8 <b8 >d8 | c+4. d8 e4 g4 | f+2. e8 d8 | d2 r2`,
          p2: '#f+3@10 1.3. 4.3. 2.3. 4.3.', p3: '#c+3@6v6q8 X--- ---- ---- ----', ba: '#d2 1--- ..1. 5--- ----', dr: 'bbbbbbaa'
        }
      }
    }
  };

  /* ============================================================
     7. BGMの口。曲を頼む・止める・ちょっと下げる
     ============================================================ */
  const TRACKS = Object.keys(SONGS).map(id => ({ id, label: SONGS[id].label }));
  const known = name => Object.prototype.hasOwnProperty.call(SONGS, name);
  const files = {};                                          // にーくらの曲。名前 → {data, buf, k, a, b, dur}
  let want = null, cur = null, timer = 0;                    // want＝頼まれとる曲  cur＝いま鳴っとる {name, p}
  const leaving = [];

  /* 持ちこみの曲を回す。口は Player とそろえとく */
  class Tape {
    constructor(ctx, dest, f) {
      this.ctx = ctx; this.k = f.k; this.live = true;
      this.out = ctx.createGain(); this.out.gain.value = f.k; this.out.connect(dest);
      const s = this.src = ctx.createBufferSource(); s.buffer = f.buf; s.loop = true; s.loopStart = f.a; s.loopEnd = f.b; s.connect(this.out);
      this.a = f.a;
    }
    start(at) { this.src.start(at, this.a); }
    pump() {}
    beat() { return null; }
    fade(sec) {
      const g = this.out.gain, n = this.ctx.currentTime;
      this.live = false; g.cancelScheduledValues(n); g.setValueAtTime(this.k, n); g.linearRampToValueAtTime(0, n + Math.max(0.02, sec));
      return n + sec + 0.05;
    }
    kill() { quiet(() => this.src.stop()); this.out.disconnect(); }
  }

  /* 0.12秒ごとに、少し先までの音を予約する。音は試合へ何も返さんけん、ここは普通のタイマーでよい */
  function tick() {
    if (!G) return;
    const n = G.ctx.currentTime;
    if (cur) quiet(() => cur.p.pump(n + AHEAD));
    for (let i = leaving.length - 1; i >= 0; i--) if (n >= leaving[i].end) { quiet(() => leaving[i].p.kill()); leaving.splice(i, 1); }
    if (!cur && !leaving.length) { clearInterval(timer); timer = 0; }
  }
  function bgmSync(o) {
    if (!G || !unlocked) return;                             // まだ音を出してよか時やない。頼まれた名前だけ覚えとく
    const name = SET.bgm ? want : null, sec = num(o && o.fade, 0, 10, 0.4);
    if (cur && cur.name === name && !(o && o.restart)) return;
    const had = cur;
    if (cur) { const p = cur.p; quiet(() => leaving.push({ p, end: p.fade(sec) })); cur = null; }
    if (name) quiet(() => {
      const f = files[name];
      if (f && !f.buf) { openFile(f).then(() => bgmSync(), () => { delete files[name]; bgmSync(); }); return; }      // 読み終わったら、まだ頼まれとるか確かめて鳴らす
      if (f) for (const k in files) if (files[k] !== f) files[k].buf = null;               // ほどいた曲は1曲80MBになる。鳴らす分だけ持つ
      const p = f ? new Tape(G.ctx, G.duck, f) : new Player(G.ctx, G.duck, openSong(name));
      p.start(G.ctx.currentTime + Math.max(had ? Math.min(0.5, sec * 0.6) : 0.06, num(o && o.wait, 0, 10, 0)));
      p.pump(G.ctx.currentTime + AHEAD);
      cur = { name, p };
    });
    if (!timer && (cur || leaving.length)) timer = setInterval(tick, 120);
  }

  /* 曲の残りの節と太鼓を、手のあいた時に先に作っておく。触られる前から始められる */
  const ready = {};
  function prepare(name) {
    if (ready[name] || files[name]) return;
    ready[name] = true;
    if (!ready.drums) { ready.drums = true; for (const id in DRUM) later(() => drumShape(id)); }
    const next = () => { const S = openSong(name); if (S.more()) later(next); };
    later(next);
  }

  const bgm = {
    /* o: {fade: 前の曲が消えるまでの秒, wait: 鳴り出すまで待つ秒（勝ち負けの短い音を先に聞かせたい時）, restart}
       同じ曲をもう一度頼んでも、頭には戻らん（restart:true で戻る） */
    play(name, o) {
      if (!known(name)) return false;
      want = name; prepare(name); quiet(() => bgmSync(o));
      return true;
    },
    setVol(v) { setSettings({ bgmVol: v }); },
    stop(sec) { want = null; quiet(() => bgmSync({ fade: num(sec, 0, 10, 0.8) })); },
    /* 大技・決着の瞬間に、曲だけ sec 秒さげる */
    duck(sec, depth) {
      if (!G) return;
      quiet(() => {
        const g = G.duck.gain, n = G.ctx.currentTime, d = num(sec, 0, 20, 1.2);
        g.cancelScheduledValues(n); g.setTargetAtTime(num(depth, 0, 1, 0.3), n, 0.04); g.setTargetAtTime(1, n + Math.max(0.1, d), 0.35);
      });
    },
    /* 曲が始まってから何拍めか（小数）。観客や看板を曲に合わせて動かすのに使う。鳴っとらんときは null */
    beat() { return cur && G && G.ctx.state === 'running' ? quiet(() => cur.p.beat()) : null; },
    get current() { return want; },
    get playing() { return !!(cur && G && G.ctx.state === 'running'); }
  };

  /* 持ちこみの曲を読む。大きさをほかの曲にそろえて、前後の無音は回すときに飛ばす */
  function openFile(f) {
    const S = bank(), OC = window.OfflineAudioContext || window.webkitOfflineAudioContext, c = (S && S.ctx) || new OC(2, 1, 44100), ab = f.data.slice(0);
    return new Promise((ok, ng) => { const p = c.decodeAudioData(ab, ok, ng); if (p && p.catch) p.catch(ng); }).then(b => {
      const x = b.getChannelData(0), n = x.length;
      let e = 0, c2 = 0, pk = 0, a = 0, z = n - 1;
      while (a < n && Math.abs(x[a]) < 0.002) a++;
      while (z > a && Math.abs(x[z]) < 0.002) z--;
      if (z - a < b.sampleRate * 0.5) throw new Error('短すぎる');
      for (let i = a; i < z; i += 7) { const v = Math.abs(x[i]); e += v * v; c2++; if (v > pk) pk = v; }
      f.buf = b; f.a = a / b.sampleRate; f.b = z / b.sampleRate; f.dur = b.duration;
      f.k = clamp(Math.min(0.12 / Math.sqrt(e / c2 + 1e-9), 0.9 / (pk + 1e-6)), 0.05, 4);
      return f;
    });
  }
  function useFile(name, data) {
    const fail = msg => Promise.resolve({ ok: false, msg, dur: 0 });
    if (!known(name)) return fail('その名前の曲はありません');
    const swap = () => { if (cur && cur.name === name) bgmSync({ restart: true }); };
    if (data == null) { const had = !!files[name]; delete files[name]; if (had) swap(); return Promise.resolve({ ok: true, msg: '仮の曲に戻しました', dur: 0 }); }
    const ab = data instanceof ArrayBuffer ? data : data.buffer instanceof ArrayBuffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : null;
    if (!ab || !ab.byteLength) return fail('音楽ファイルを読めませんでした');
    if (ab.byteLength > 40e6) return fail('ファイルが大きすぎます（40MBまで）');
    const f = { data: ab.slice(0) };                         // 読むと元が空になるけん、写しを持っとく
    return Promise.resolve().then(() => openFile(f)).then(() => { files[name] = f; swap(); return { ok: true, msg: '曲を入れかえました', dur: f.dur }; }, () => fail('この形式の音楽は読めませんでした'));
  }
  const fileOf = name => files[name] ? { dur: files[name].dur } : null;

  /* ============================================================
     8. 観客の声（素材は使わん。人の声の形を計算で作る）

     ざわめき＝ばらばらのおしゃべりの重なり。歓声＝「おおー」「わあー」の重なりと拍手。
     最初に1回だけ裏で作って、あとは回すだけ。にぎやかさは大きさと明るさで変える。
     ============================================================ */
  const VOWEL = { a: [820, 1250, 2600], o: [500, 880, 2500], e: [520, 1850, 2600], i: [310, 2250, 3000], u: [350, 1200, 2350] };
  let CR = null, making = null, level = 0, loops = null, shouts = 0, nCheer = 0;

  /* 1人ぶんの声。のど（倍音のある音）→ 口の形（3つの山）→ 強さ */
  function singer(c, wave) {
    const o = c.createOscillator(), amp = c.createGain(), fs = [];
    o.setPeriodicWave(wave); amp.gain.value = 0;
    for (let i = 0; i < 3; i++) { const f = c.createBiquadFilter(), g = c.createGain(); f.type = 'bandpass'; f.Q.value = [5, 9, 9][i]; g.gain.value = [1, 0.55, 0.22][i]; o.connect(f); f.connect(g); g.connect(amp); fs.push(f); }
    amp.connect(c.destination); o.start(0);
    return {
      say(t, d, v, f0, f1, vol) {
        for (let i = 0; i < 3; i++) fs[i].frequency.setTargetAtTime(VOWEL[v][i], t, 0.02);
        o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f1, t + d);
        amp.gain.setTargetAtTime(vol, t, Math.min(0.05, d * 0.2)); amp.gain.setTargetAtTime(0, t + d * 0.72, d * 0.12);
      }
    };
  }
  /* 場内の空気の音 */
  function air(c, freq, q, vol, rng) {
    const n = Math.min(c.length, c.sampleRate * 2), b = c.createBuffer(1, n, c.sampleRate), x = b.getChannelData(0), s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    for (let i = 0; i < n; i++) x[i] = rng.next() * 2 - 1;
    s.buffer = b; s.loop = true; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol; s.connect(f); f.connect(g); g.connect(c.destination); s.start(0);
    return g;
  }
  const nap = () => new Promise(r => setTimeout(r, 4));      // ひと息おいて、画面に番をゆずる
  /* n人ぶんを裏の時計で描く。tail 秒ぶん余分に描いて頭に重ね、つなぎ目を消す */
  async function bake(sec, tail, n, one, rest) {
    const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext, sr = 22050;
    const c = new OC(1, Math.ceil((sec + tail) * sr), sr), re = new Float32Array(26), im = new Float32Array(26);
    for (let k = 1; k < 26; k++) im[k] = 1 / Math.pow(k, 1.05);
    const w = c.createPeriodicWave(re, im);
    for (let k = 0; k < n; k++) { one(singer(c, w), k); await nap(); }
    rest(c);
    const x = (await c.startRendering()).getChannelData(0), len = Math.floor(sec * sr), t = Math.floor(tail * sr), out = x.slice(0, len);
    await nap();
    for (let i = 0; i < t; i++) { const a = i / t; out[i] = x[i] * Math.sqrt(a) + x[len + i] * Math.sqrt(1 - a); }
    let e = 0; for (let i = 0; i < len; i++) e += out[i] * out[i];
    const k = 0.1 / Math.sqrt(e / len + 1e-9); for (let i = 0; i < len; i++) out[i] *= k;    // どれも同じ大きさにそろえとく
    return buffer(out, sr);
  }
  function buffer(x, sr) { const b = G.ctx.createBuffer(1, x.length, sr); b.getChannelData(0).set(x); return b; }
  async function crowdMake() {
    const rng = new RNG(7711), R = (a, b) => a + (b - a) * rng.next(), pick = s => s[Math.floor(rng.next() * s.length)];
    const talk = await bake(6.5, 1.5, 24, (s, k) => {
      const base = [R(95, 150), R(175, 250), R(240, 330)][k % 3], loud = R(0.25, 1);
      for (let t = R(0, 1.2); t < 7.7;) {
        const n = Math.floor(R(4, 13));
        for (let i = 0; i < n && t < 7.8; i++) { const d = R(0.09, 0.21), f = base * (1.14 - 0.26 * i / n) * R(0.94, 1.07); s.say(t, d, pick('aaoeiuo'), f, f * R(0.93, 1.05), loud * R(0.5, 1)); t += d + R(0, 0.05); }
        t += R(0.25, 1.6);
      }
    }, c => air(c, 420, 0.5, 0.05, rng));
    const roar = await bake(4.2, 1.2, 34, (s, k) => {
      const base = R(170, 300) * (k % 4 === 0 ? 1.5 : 1), v = pick('aaaooe'), loud = R(0.35, 1);
      /* 出だしを大きくばらす。そろうと、全員の息つぎが重なって歓声に穴があく */
      for (let t = R(-1.9, 0); t < 5.2;) { const d = R(0.7, 1.9), t0 = Math.max(0, t), f = base * R(0.93, 1.1); if (t + d > 0.15) s.say(t0, t + d - t0, v, f * 0.94, f * R(0.86, 1.03), loud); t += d + R(0.03, 0.2); }
    }, c => air(c, 950, 0.55, 0.32, rng));
    const gasp = await bake(1.1, 0, 26, s => { const f = R(170, 380); s.say(R(0, 0.09), R(0.55, 0.85), pick('ooou'), f * 1.12, f * 0.78, R(0.4, 1)); },
      c => { const g = air(c, 1500, 0.7, 0, rng); g.gain.setTargetAtTime(0.22, 0, 0.02); g.gain.setTargetAtTime(0, 0.12, 0.09); });
    /* 拍手：短い雑音の粒を何種類か作って、ばらまく。はじめは密に、だんだんまばらに */
    const sr = 22050, clap = new Float32Array(Math.floor(2.8 * sr)), grain = [];
    for (let k = 0; k < 14; k++) {
      const g = new Float32Array(560), c = 1.8 * Math.cos(2 * Math.PI * R(800, 1900) / sr);
      for (let i = 0, y1 = 0, y2 = 0; i < g.length; i++) { const y = (rng.next() * 2 - 1) * Math.exp(-i / 90) + c * y1 - 0.81 * y2; y2 = y1; y1 = y; g[i] = y * 0.16; }
      grain.push(g);
    }
    for (let k = 0; k < 230; k++) { const g = grain[k % 14], at = Math.floor(Math.pow(rng.next(), 1.5) * 2.6 * sr), v = R(0.15, 0.6); for (let i = 0; i < g.length && at + i < clap.length; i++) clap[at + i] += g[i] * v; }
    CR = { talk, roar, gasp, clap: buffer(clap, sr) };
  }

  const crowdOk = () => !!(G && unlocked && SET.sfx && SET.crowd);
  function crowdReady() {                                    // できとらんなら作りはじめる（待たん。できた時に level が効く）
    if (CR) return true;
    if (!making && crowdOk()) making = crowdMake().then(crowdSync, () => {});
    return false;
  }
  function loopOf(buf, rate, from, pan, dest) {
    const c = G.ctx, s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    let o = s; if (c.createStereoPanner) { o = c.createStereoPanner(); o.pan.value = pan; s.connect(o); }
    o.connect(dest); s.start(0, from);
    return s;
  }
  function crowdSync() {
    if (!crowdOk() || level <= 0) { hush(0.6); return; }
    if (!crowdReady()) return;
    const c = G.ctx, t = c.currentTime;
    if (!loops) {
      const G1 = v => { const g = c.createGain(); g.gain.value = v; return g; }, talk = G1(0), roar = G1(0), lp = c.createBiquadFilter(), dip = G1(1);
      lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.3; talk.connect(lp); roar.connect(lp); lp.connect(dip); dip.connect(G.crowd);
      /* 同じ声を、速さと場所を変えて2枚重ねる。人数が倍に聞こえて、くり返しにも気づきにくい */
      loops = { talk, roar, lp, dip, src: [loopOf(CR.talk, 0.93, 0, -0.55, talk), loopOf(CR.talk, 1.07, 2.9, 0.55, talk), loopOf(CR.roar, 0.96, 0.7, -0.35, roar), loopOf(CR.roar, 1.05, 2.3, 0.4, roar)] };
    }
    loops.talk.gain.setTargetAtTime(0.05 + 0.16 * level, t, 0.5);
    loops.roar.gain.setTargetAtTime(0.16 * Math.pow(Math.max(0, (level - 0.35) / 0.65), 1.6), t, 0.4);
    loops.lp.frequency.setTargetAtTime(700 + 2600 * level, t, 0.5);
  }
  function hush(sec) {
    if (!loops || !G) { loops = null; return; }
    const L = loops, t = G.ctx.currentTime; loops = null;
    quiet(() => { L.dip.gain.cancelScheduledValues(t); L.dip.gain.setTargetAtTime(0, t, sec / 4); });
    for (const s of L.src) quiet(() => { s.onended = () => quiet(() => L.dip.disconnect()); s.stop(t + sec + 0.1); });
  }
  /* 1発だけ鳴らす。env: [立ち上がり, のばし, 消えるまで] */
  function once(buf, o) {
    const c = G.ctx, t = c.currentTime + (o.at || 0), s = c.createBufferSource(), g = c.createGain(), lp = c.createBiquadFilter();
    s.buffer = buf; s.loop = !!o.loop; s.playbackRate.value = o.rate || 1; lp.type = 'lowpass'; lp.frequency.value = o.lp || 5000; lp.Q.value = 0.3;
    const [a, h, d] = o.env;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(o.vol, t + a); g.gain.setTargetAtTime(0, t + a + h, d / 3);
    s.connect(lp); lp.connect(g); g.connect(G.crowd); s.start(t, o.from || 0); s.stop(t + a + h + d * 2);
    shouts++; s.onended = () => { shouts--; g.disconnect(); };
  }
  const crowd = {
    /* v＝にぎやかさ 0〜1。毎フレーム呼んでもよい（変わった時だけ動く） */
    level(v) {
      v = num(v, 0, 1, 0);
      if (Math.abs(v - level) < 0.02 && (v > 0) === (level > 0)) return;
      level = v; quiet(crowdSync);
    },
    /* わあっと沸く。strength 0〜1 */
    cheer(strength) {
      const s = num(strength, 0, 1, 0.6);
      if (s <= 0 || !crowdOk() || hidden() || shouts > 5) return;
      quiet(() => {
        if (!crowdReady()) return;
        const k = nCheer++, r = hash3(k, 5, 9);
        once(CR.roar, { loop: true, from: r * 4, rate: 0.94 + 0.14 * hash3(k, 2, 4), vol: 0.08 + 0.40 * s, lp: 1500 + 3200 * s, env: [0.10 + 0.12 * (1 - s), 0.25 + 0.9 * s, 0.9 + 1.3 * s] });
        if (s > 0.35) once(CR.clap, { at: 0.12, rate: 0.95 + 0.1 * r, vol: 0.42 * s, env: [0.15, 0.6 + s, 1.2] });
      });
    },
    /* 息をのむ。そのあと一瞬、会場が静まる */
    gasp() {
      if (!crowdOk() || hidden() || shouts > 5) return;
      quiet(() => {
        if (!crowdReady()) return;
        once(CR.gasp, { vol: 0.34, lp: 3200, env: [0.02, 0.5, 0.5] });
        if (loops) { const g = loops.dip.gain, t = G.ctx.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(0.25, t + 0.15, 0.12); g.setTargetAtTime(1, t + 1.3, 0.5); }
      });
    },
    stop() { level = 0; quiet(() => hush(0.6)); }
  };

  return {
    getSettings, setSettings, apply, unlock,
    registerMove, provisionalFor, clearMoves,
    EVENTS, ev, setOverride, getOverrides,
    bgm, TRACKS, useFile, fileOf,
    crowd,
    get unlocked() { return unlocked; },
    /* 検査用（tools から曲を描いて測る・表を出す）。画面からは使わん */
    _dev: { compile, render, SONGS, SHEET, LEVEL, TASTE, hitTime, get graph() { return G; }, get voices() { return CR; } }
  };
})();

/* Lightline sound, round 2: "casino slot machine, highly energetic, techno" (review round 1).
   Voices for the review page, built on the same engine as sound.js (LLS): each takes (E, ...args).
   The palette: FM bells and coin pings (the slot machine), a techno kick, supersaw stabs, acid
   blips, risers, and a tempo-synced echo so everything rings at 132 bpm. Bright major pentatonic. */
(function () {
  'use strict';
  var rnd = LLS.rnd;
  var BPM = 132, STEP = 60 / BPM / 4; // a sixteenth: 0.114 s
  var ROOT = 261.63, PENT = [0, 2, 4, 7, 9]; // C major pentatonic
  function pent(i) { i = Math.max(0, Math.min(24, Math.floor(i))); return ROOT * Math.pow(2, (PENT[i % 5] + 12 * Math.floor(i / 5)) / 12); }
  function st(n) { return Math.pow(2, n / 12); }
  function at(E, d, fn) { var b = E.base; E.base = b + d; try { fn(); } finally { E.base = b; } }
  function out(E) { return E.dry; }

  /** The echo: a dotted-eighth delay with feedback, so hits ring in tempo. */
  function echo(E) {
    if (E._echo) return E._echo;
    var c = E.ctx, input = c.createGain(), d = c.createDelay(1), fb = c.createGain(), lp = c.createBiquadFilter(), wet = c.createGain();
    d.delayTime.value = STEP * 3; fb.gain.value = 0.34; lp.type = 'lowpass'; lp.frequency.value = 4200; wet.gain.value = 0.5;
    input.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(wet); wet.connect(out(E));
    E._echo = input;
    return input;
  }
  /** One enveloped oscillator into the dry bus, and optionally the echo. */
  function osc(E, o) {
    var c = E.ctx, t0 = E.t(o.delay), dur = o.dur || 0.2, g = o.gain == null ? 0.1 : o.gain;
    if (!isFinite(t0) || !isFinite(o.freq) || !isFinite(dur)) return;
    var os = c.createOscillator(), env = c.createGain(), node = os, lp = null;
    os.type = o.type || 'sine'; os.detune.value = o.detune || 0;
    os.frequency.setValueAtTime(Math.max(o.freq, 1), t0);
    if (o.freqEnd) os.frequency.exponentialRampToValueAtTime(Math.max(o.freqEnd, 1), t0 + (o.glide || dur));
    if (o.lp) {
      lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = o.q || 0.8;
      lp.frequency.setValueAtTime(o.lp, t0);
      if (o.lpEnd) lp.frequency.exponentialRampToValueAtTime(o.lpEnd, t0 + (o.sweep || dur));
      os.connect(lp); node = lp;
    }
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(Math.max(g, 0.0002), t0 + (o.attack || 0.003));
    if (o.hold) env.gain.setValueAtTime(Math.max(g, 0.0002), t0 + (o.attack || 0.003) + o.hold);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    node.connect(env); env.connect(out(E));
    if (o.echo) { var s = c.createGain(); s.gain.value = o.echo; env.connect(s); s.connect(echo(E)); }
    os.start(t0); os.stop(t0 + dur + 0.05);
    os.onended = function () { os.disconnect(); env.disconnect(); if (lp) lp.disconnect(); };
    return os;
  }
  /** An FM bell: the slot machine's ding. */
  function bell(E, o) {
    var c = E.ctx, t0 = E.t(o.delay), dur = o.dur || 0.5, g = o.gain == null ? 0.12 : o.gain, f = o.freq;
    if (!isFinite(t0) || !isFinite(f)) return;
    var car = c.createOscillator(), mod = c.createOscillator(), mg = c.createGain(), env = c.createGain();
    car.frequency.value = f; mod.frequency.value = f * (o.ratio || 3.5);
    mg.gain.setValueAtTime(f * (o.index == null ? 2.2 : o.index), t0);
    mg.gain.exponentialRampToValueAtTime(Math.max(f * 0.05, 1), t0 + dur * 0.6);
    mod.connect(mg); mg.connect(car.frequency);
    env.gain.setValueAtTime(0.0001, t0); env.gain.exponentialRampToValueAtTime(g, t0 + 0.002); env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    car.connect(env); env.connect(out(E));
    if (o.echo !== 0) { var s = c.createGain(); s.gain.value = o.echo == null ? 0.35 : o.echo; env.connect(s); s.connect(echo(E)); }
    car.start(t0); mod.start(t0); car.stop(t0 + dur + 0.05); mod.stop(t0 + dur + 0.05);
    car.onended = function () { car.disconnect(); mod.disconnect(); mg.disconnect(); env.disconnect(); };
  }
  /** A supersaw stab: seven detuned saws through a closing filter. */
  function stab(E, o) {
    var det = [-22, -13, -5, 0, 6, 14, 23];
    (o.notes || [o.freq]).forEach(function (f) {
      det.forEach(function (d) { osc(E, { type: 'sawtooth', freq: f, detune: d, dur: o.dur || 0.3, gain: (o.gain || 0.1) / 5, lp: o.lp || 6000, lpEnd: o.lpEnd || 900, q: 1.2, attack: o.attack || 0.004, hold: o.hold, delay: o.delay, echo: o.echo == null ? 0.25 : o.echo }); });
    });
  }
  /** The techno kick: a fast sine drop with a click, and harmonics a phone can play. */
  function kick(E, o) {
    o = o || {};
    E.thump({ freq: 190, freqEnd: 46, dur: 0.22, gain: (o.gain || 0.42), harm: 0.9, delay: o.delay, dry: true });
    E.noise({ dur: 0.012, gain: 0.16 * (o.gain || 0.42) / 0.42, filter: 'highpass', freq: 3000, q: 0.7, attack: 0.0008, delay: o.delay, dry: true });
  }
  function hat(E, o) { o = o || {}; E.noise({ dur: o.open ? 0.16 : 0.035, gain: o.gain || 0.07, filter: 'highpass', freq: 8500, q: 0.7, attack: 0.001, delay: o.delay, dry: true }); }
  function clap(E, o) { o = o || {}; [0, 0.011, 0.023].forEach(function (d) { E.noise({ dur: 0.05, gain: (o.gain || 0.16), filter: 'bandpass', freq: 1500, q: 1.1, attack: 0.001, delay: (o.delay || 0) + d, dry: true }); }); }
  function riser(E, o) {
    o = o || {}; var dur = o.dur || 0.4;
    E.noise({ dur: dur, gain: o.gain || 0.12, filter: 'bandpass', freq: 500, freqEnd: 9000, q: 1.6, attack: dur * 0.9, delay: o.delay, dry: true });
    osc(E, { type: 'sawtooth', freq: 220, freqEnd: 1760, dur: dur, gain: (o.gain || 0.12) * 0.35, lp: 3000, attack: dur * 0.85, delay: o.delay });
  }
  /** Jackpot bells: two notes trilled fast. */
  function trill(E, o) {
    var n = o.n || 8, gap = o.gap || 0.045;
    for (var k = 0; k < n; k++) bell(E, { freq: (k % 2 ? o.hi : o.lo), dur: 0.16, gain: (o.gain || 0.08) * (1 - k / (n * 1.6)), delay: (o.delay || 0) + k * gap, echo: 0.2, index: 3 });
  }
  function coinPing(E, o) {
    o = o || {}; var f = (o.freq || 2800) * rnd(120);
    bell(E, { freq: f, ratio: 2.76, index: 1.4, dur: 0.12, gain: o.gain || 0.07, delay: o.delay, echo: 0.15 });
    bell(E, { freq: f * 1.34, ratio: 3.1, index: 1, dur: 0.09, gain: (o.gain || 0.07) * 0.6, delay: (o.delay || 0) + 0.018, echo: 0 });
  }

  var C = {};
  C.at = at;

  /* ------------------------------ the shot ------------------------------ */
  C.strike = function (E, p) {
    if (p == null) p = 1;
    kick(E, { gain: 0.26 + 0.24 * p });
    osc(E, { type: 'sawtooth', freq: 2200 + 1400 * p, freqEnd: 180, dur: 0.07 + 0.06 * p, gain: 0.07 + 0.08 * p, lp: 7000, lpEnd: 1200, q: 4 });
    hat(E, { gain: 0.05 + 0.05 * p });
    if (p > 0.7) { hat(E, { open: true, gain: 0.07, delay: 0.02 }); stab(E, { freq: pent(5), dur: 0.16, gain: 0.07 * p, lpEnd: 1400, echo: 0.3 }); }
    LLS.haptic(p > 0.9 ? 24 : 12);
  };
  C.max = function (E) {
    riser(E, { dur: 0.22, gain: 0.08 });
    at(E, 0.22, function () { bell(E, { freq: pent(10), dur: 0.3, gain: 0.12 }); bell(E, { freq: pent(12), dur: 0.4, gain: 0.12, delay: 0.06 }); kick(E, { gain: 0.3 }); });
    LLS.haptic([10, 40, 14]);
  };
  C.contact = function (E, i, n) {
    if (!E.cap('k-contact', 4, 0.05)) return;
    n = n || 0;
    var f = pent(10 + n) * rnd(8);
    osc(E, { type: 'square', freq: f, dur: 0.06 + 0.04 * i, gain: 0.08 + 0.1 * i, lp: 6000, attack: 0.001, echo: 0.35 });
    bell(E, { freq: f * 2, dur: 0.12, gain: 0.03 + 0.05 * i, index: 1.6, echo: 0.2 });
    E.noise({ dur: 0.008, gain: 0.1 + 0.2 * i, filter: 'bandpass', freq: 3600, q: 0.9, attack: 0.0008 });
    if (i > 0.6) kick(E, { gain: 0.16 + 0.1 * i });
    LLS.haptic(i > 0.6 ? 10 : 0);
  };
  C.rail = function (E, i) {
    if (!E.cap('k-rail', 3, 0.05)) return;
    // an acid blip: a saw through a resonant filter that snaps open
    osc(E, { type: 'sawtooth', freq: 196 * rnd(20), dur: 0.1 + 0.05 * i, gain: 0.2 + 0.26 * i, lp: 350, lpEnd: 2600 + 2600 * i, sweep: 0.05, q: 9, attack: 0.002, echo: 0.3 });
    hat(E, { gain: 0.05 + 0.05 * i });
    E.thump({ freq: 180, freqEnd: 110, dur: 0.06, gain: 0.08 + 0.12 * i, harm: 0.8 });
  };
  C.pot = function (E, n) {
    n = n || 0;
    kick(E, { gain: 0.36 });
    clap(E, { gain: 0.1, delay: 0.005 });
    // ding-ding-ding: a major triad up from the pot's note, a step higher for each pot in the stroke
    [0, 2, 4].forEach(function (d, k) { bell(E, { freq: pent(5 + n + d), dur: 0.34, gain: 0.13, delay: 0.03 + k * 0.062 }); });
    [0, 1, 2, 3].forEach(function (k) { coinPing(E, { delay: 0.2 + k * 0.045, gain: 0.04 }); });
    LLS.haptic(18);
  };

  /* ------------------------------ scoring ------------------------------- */
  C.note = function (E, i, bucket) {
    if (bucket === 'mult') {
      stab(E, { freq: pent(5 + i) * 1.5, dur: 0.2, gain: 0.3, lp: 7000, lpEnd: 1600 });
      clap(E, { gain: 0.12 });
    } else {
      bell(E, { freq: pent(5 + i), dur: 0.3, gain: 0.26 });
      bell(E, { freq: pent(5 + i) * 2, dur: 0.16, gain: 0.1, echo: 0.1 });
      coinPing(E, { gain: 0.06, delay: 0.02 });
    }
  };
  C.thud = function (E) { kick(E, { gain: 0.22 }); };
  C.lock = function (E) {
    // a reel stopping: clunk, then its bell
    E.thump({ freq: 150, freqEnd: 70, dur: 0.12, gain: 0.3, dry: true });
    E.noise({ dur: 0.02, gain: 0.2, filter: 'bandpass', freq: 2200, q: 1, attack: 0.001, dry: true });
    bell(E, { freq: pent(10), dur: 0.36, gain: 0.2, delay: 0.03 });
    bell(E, { freq: pent(12), dur: 0.4, gain: 0.17, delay: 0.09 });
  };
  C.slam = function (E) {
    E.duck(0.25, 0, 0.07, 0.02);
    at(E, 0.09, function () {
      E.duck(0.65, 0, 0.05, 0.3);
      kick(E, { gain: 0.5 });
      clap(E, { gain: 0.16 });
      E.noise({ dur: 0.7, gain: 0.07, filter: 'highpass', freq: 6000, q: 0.7, attack: 0.002, dry: true });
      stab(E, { notes: [pent(5), pent(7), pent(8), pent(10)], dur: 0.5, gain: 0.26, lp: 9000, lpEnd: 700, hold: 0.06 });
      trill(E, { lo: pent(15), hi: pent(17), n: 8, gain: 0.07, delay: 0.05 });
    });
    LLS.haptic([0, 90, 40]);
  };
  C.tally = function (E, k, last) {
    // the payout counter: a fast two-note tick that creeps up, a bell every fourth
    var f = pent(10 + Math.floor(k / 3)) * (k % 2 ? st(7) : 1);
    osc(E, { type: 'square', freq: f, dur: 0.05, gain: 0.16, lp: 5000, attack: 0.001 });
    if (k % 4 === 0) bell(E, { freq: pent(15), dur: 0.12, gain: 0.1, echo: 0.1 });
    if (last) { [0, 2, 4, 5].forEach(function (d, j) { bell(E, { freq: pent(10 + d), dur: 0.5, gain: 0.12, delay: 0.06 + j * 0.05 }); }); kick(E, { gain: 0.34, delay: 0.06 }); }
  };
  C.coin = function (E, k, falling) {
    if (!E.cap('k-coin', 3, 0.06)) return;
    var s = Math.min(k || 0, 12), r = st(falling ? -s : s);
    bell(E, { freq: 1976 * r, ratio: 2.76, index: 1.2, dur: 0.1, gain: 0.17, echo: 0.1 });
    bell(E, { freq: 2637 * r, ratio: 2.76, index: 1.2, dur: 0.2, gain: 0.17, delay: 0.05, echo: 0.2 });
  };
  C.kaching = function (E) {
    E.noise({ dur: 0.03, gain: 0.2, filter: 'bandpass', freq: 2400, q: 1, attack: 0.001, dry: true });
    E.thump({ freq: 170, freqEnd: 90, dur: 0.1, gain: 0.24, delay: 0.04, dry: true });
    [0, 2, 4].forEach(function (d, j) { bell(E, { freq: pent(15 + d), dur: 0.6, gain: 0.09, delay: 0.07 + j * 0.02 }); });
    for (var k = 0; k < 6; k++) coinPing(E, { delay: 0.12 + k * 0.05, gain: 0.05 });
  };

  /* ------------------------------ big wins ------------------------------ */
  C.combo = function (E) {
    stab(E, { notes: [pent(7), pent(9), pent(12)], dur: 0.26, gain: 0.2, lpEnd: 1800 });
    bell(E, { freq: pent(12), dur: 0.3, gain: 0.1 }); bell(E, { freq: pent(14), dur: 0.4, gain: 0.1, delay: STEP });
    kick(E, { gain: 0.34 }); clap(E, { gain: 0.12 });
  };
  C.last = function (E) {
    // the table hushes, a riser pulls in, then the drop
    E.duck(0.25, 0, 0.3, 0.05);
    riser(E, { dur: 0.42, gain: 0.14 });
    at(E, 0.44, function () {
      kick(E, { gain: 0.55 }); clap(E, { gain: 0.18 });
      stab(E, { notes: [pent(5), pent(7), pent(10), pent(12)], dur: 0.8, gain: 0.3, lp: 10000, lpEnd: 600, hold: 0.12 });
      trill(E, { lo: pent(15), hi: pent(19), n: 14, gain: 0.08, delay: 0.04 });
      E.noise({ dur: 1.1, gain: 0.08, filter: 'highpass', freq: 6000, q: 0.7, attack: 0.002, dry: true });
      for (var k = 0; k < 8; k++) coinPing(E, { delay: 0.3 + k * 0.06, gain: 0.05 });
    });
    LLS.haptic([10, 380, 60]);
  };
  C.clear = function (E) {
    // the jackpot: four on the floor, an arpeggio racing up two octaves, bells on top
    E.duck(0.3, 0, 0.06, 0.02);
    at(E, 0.08, function () {
      for (var b = 0; b < 4; b++) { kick(E, { gain: 0.46, delay: b * STEP * 2 }); hat(E, { open: true, gain: 0.06, delay: b * STEP * 2 + STEP }); }
      clap(E, { gain: 0.14, delay: STEP * 2 }); clap(E, { gain: 0.14, delay: STEP * 6 });
      for (var k = 0; k < 12; k++) bell(E, { freq: pent(5 + k), dur: 0.22, gain: 0.1, delay: k * (STEP / 2) });
      stab(E, { notes: [pent(5), pent(7), pent(10)], dur: 0.22, gain: 0.22, lpEnd: 1500 });
      stab(E, { notes: [pent(8), pent(10), pent(13)], dur: 0.22, gain: 0.22, lpEnd: 1500, delay: STEP * 3 });
      stab(E, { notes: [pent(10), pent(12), pent(15), pent(17)], dur: 0.9, gain: 0.3, lp: 10000, lpEnd: 700, hold: 0.2, delay: STEP * 6 });
      trill(E, { lo: pent(17), hi: pent(19), n: 16, gain: 0.07, delay: STEP * 6 });
      E.noise({ dur: 1.2, gain: 0.07, filter: 'highpass', freq: 6500, q: 0.7, attack: 0.002, delay: STEP * 6, dry: true });
    });
    LLS.haptic([0, 80, 30, 30, 30, 30, 60]);
  };
  C.runwin = function (E) {
    C.clear(E);
    at(E, 0.08 + STEP * 12, function () {
      [[5, 7, 10], [8, 10, 13], [9, 12, 14], [10, 12, 15, 17]].forEach(function (ch, j) {
        stab(E, { notes: ch.map(pent), dur: j === 3 ? 1.4 : 0.3, gain: 0.26, lpEnd: j === 3 ? 600 : 1500, hold: j === 3 ? 0.4 : 0, delay: j * STEP * 4 });
        kick(E, { gain: 0.46, delay: j * STEP * 4 }); kick(E, { gain: 0.4, delay: j * STEP * 4 + STEP * 2 });
        for (var k = 0; k < 4; k++) bell(E, { freq: pent(15 + ((j + k) % 5)), dur: 0.2, gain: 0.08, delay: j * STEP * 4 + k * STEP });
      });
      trill(E, { lo: pent(17), hi: pent(20), n: 24, gain: 0.07, delay: STEP * 12 });
    });
  };

  /* ------------------------------ mistakes ------------------------------ */
  C.scratch = function (E) {
    E.duck(0.5, 0, 0.05, 0.3);
    // the slot machine's "no win": four steps down, then a low buzz
    [0, -1, -3, -6].forEach(function (d, k) { osc(E, { type: 'square', freq: pent(7) * st(d), dur: 0.09, gain: 0.16, lp: 2600, delay: k * 0.075 }); });
    osc(E, { type: 'sawtooth', freq: 82, dur: 0.3, gain: 0.12, lp: 600, delay: 0.3 });
    osc(E, { type: 'sawtooth', freq: 87, dur: 0.3, gain: 0.12, lp: 600, delay: 0.3 });
    E.thump({ freq: 130, freqEnd: 45, dur: 0.3, gain: 0.34 });
    LLS.haptic([30, 30, 30]);
  };
  C.respawn = function (E) {
    riser(E, { dur: 0.26, gain: 0.07 });
    at(E, 0.27, function () { bell(E, { freq: pent(10), dur: 0.2, gain: 0.1 }); osc(E, { type: 'square', freq: pent(5), dur: 0.05, gain: 0.06, lp: 4000 }); });
  };
  C.foul = function (E) {
    [0, 0.17].forEach(function (d) { osc(E, { type: 'square', freq: 110, dur: 0.13, gain: 0.11, lp: 1800, delay: d }); osc(E, { type: 'square', freq: 117, dur: 0.13, gain: 0.11, lp: 1800, delay: d }); });
    at(E, 0.36, function () { osc(E, { type: 'square', freq: pent(5), freqEnd: pent(10), dur: 0.14, gain: 0.07, lp: 4000, echo: 0.3 }); });
    LLS.haptic([40, 40, 40]);
  };
  C.fail = function (E) {
    [7, 5, 4, 2].forEach(function (d, k) { stab(E, { freq: pent(d) * (k === 3 ? st(-1) : 1), dur: k === 3 ? 0.7 : 0.2, gain: 0.16, lp: 3000, lpEnd: 500, delay: k * STEP * 2, echo: 0.2 }); });
    E.thump({ freq: 110, freqEnd: 40, dur: 0.6, gain: 0.34, harm: 1, delay: STEP * 6, dry: true });
    LLS.haptic([60, 40, 30]);
  };
  C.heart = function (E) {
    E.noise({ dur: 0.1, gain: 0.2, filter: 'highpass', freq: 3500, q: 0.7, dry: true });
    bell(E, { freq: 1400, ratio: 1.41, index: 4, dur: 0.3, gain: 0.08 });
    E.thump({ freq: 120, freqEnd: 50, dur: 0.4, gain: 0.3, harm: 1, dry: true });
    LLS.haptic([50]);
  };
  C.runover = function (E) {
    [10, 8, 7, 5].forEach(function (d, k) { stab(E, { freq: pent(d) * (k % 2 ? st(-1) : 1), dur: 0.5, gain: 0.16, lp: 2600, lpEnd: 400, delay: k * 0.24, echo: 0.3 }); });
    E.thump({ freq: 100, freqEnd: 36, dur: 1, gain: 0.3, harm: 1, delay: 0.96, dry: true });
  };

  /* -------------------------- things on the table ----------------------- */
  C.x2 = function (E) {
    stab(E, { freq: pent(7) * 1.5, dur: 0.12, gain: 0.3, lpEnd: 2500 });
    stab(E, { freq: pent(7) * 3, dur: 0.34, gain: 0.34, lp: 9000, lpEnd: 1500, delay: STEP });
    bell(E, { freq: pent(12) * 1.5, dur: 0.4, gain: 0.16, delay: STEP }); clap(E, { gain: 0.12, delay: STEP }); kick(E, { gain: 0.3, delay: STEP });
    LLS.haptic(16);
  };
  C.mine = function (E) {
    E.duck(0.5, 0, 0.08, 0.35);
    E.noise({ dur: 0.5, gain: 0.4, filter: 'lowpass', freq: 3500, freqEnd: 140, q: 0.9 });
    E.thump({ freq: 110, freqEnd: 35, dur: 0.5, gain: 0.4, harm: 1.1 });
    [0, 0.09, 0.18].forEach(function (d) { osc(E, { type: 'square', freq: 1480, dur: 0.05, gain: 0.07, lp: 4000, delay: 0.05 + d }); });
    LLS.haptic([60]);
  };
  C.kicker = function (E) { kick(E, { gain: 0.34 }); osc(E, { type: 'square', freq: 220, freqEnd: 880, dur: 0.09, gain: 0.1, lp: 5000, echo: 0.3 }); osc(E, { type: 'square', freq: 880, freqEnd: 330, dur: 0.14, gain: 0.07, lp: 4000, delay: 0.09 }); LLS.haptic(30); };
  C.ice = function (E) { [15, 17, 19, 22].forEach(function (d, k) { bell(E, { freq: pent(d), ratio: 2.76, index: 1.2, dur: 0.5, gain: 0.07, delay: k * 0.035 }); }); E.noise({ dur: 0.35, gain: 0.04, filter: 'highpass', freq: 7000, q: 0.7, dry: true }); };
  C.freezeOn = function (E) {
    E.duck(0.45, 0.16, 0.1, 0.4);
    riser(E, { dur: 0.18, gain: 0.1 });
    at(E, 0.18, function () { kick(E, { gain: 0.44 }); [10, 12, 15].forEach(function (d, k) { bell(E, { freq: pent(d), ratio: 2.76, index: 1.5, dur: 0.9, gain: 0.08, delay: k * 0.012 }); }); osc(E, { type: 'sawtooth', freq: 440, freqEnd: 110, dur: 0.5, gain: 0.07, lp: 1600 }); });
    LLS.haptic([10, 160, 30]);
  };
  C.freezeOff = function (E) { E.noise({ dur: 0.18, gain: 0.2, filter: 'highpass', freq: 3000, freqEnd: 7000, q: 0.6, dry: true }); for (var k = 0; k < 5; k++) coinPing(E, { delay: k * 0.02, gain: 0.05, freq: 3600 + k * 300 }); osc(E, { type: 'sawtooth', freq: 110, freqEnd: 440, dur: 0.24, gain: 0.08, lp: 2400 }); kick(E, { gain: 0.3, delay: 0.24 }); };
  C.portal = function (E) { for (var k = 0; k < 4; k++) osc(E, { type: 'square', freq: pent(10 + k), dur: 0.05, gain: 0.16, lp: 5000, delay: k * 0.03, echo: 0.3 }); for (var j = 0; j < 4; j++) osc(E, { type: 'square', freq: pent(13 - j), dur: 0.05, gain: 0.16, lp: 5000, delay: 0.16 + j * 0.03, echo: 0.3 }); E.noise({ dur: 0.3, gain: 0.07, filter: 'bandpass', freq: 600, freqEnd: 4000, q: 2.5 }); };
  C.bumper = function (E) { var v = rnd(40); kick(E, { gain: 0.3 }); bell(E, { freq: 1175 * v, ratio: 2, index: 2.5, dur: 0.3, gain: 0.13 }); bell(E, { freq: 1568 * v, ratio: 2, index: 2, dur: 0.2, gain: 0.08, delay: 0.03 }); LLS.haptic(14); };
  C.plus = function (E) { [10, 12, 14].forEach(function (d, k) { bell(E, { freq: pent(d), dur: 0.2, gain: 0.11, delay: k * 0.06 }); }); at(E, 0.55, function () { kick(E, { gain: 0.28 }); bell(E, { freq: pent(15), dur: 0.25, gain: 0.1 }); }); };
  C.upgrade = function (E) { for (var k = 0; k < 6; k++) bell(E, { freq: pent(5 + k * 2), dur: 0.25, gain: 0.09, delay: k * 0.045 }); stab(E, { notes: [pent(10), pent(12), pent(15)], dur: 0.5, gain: 0.18, lpEnd: 1200, delay: 0.27 }); kick(E, { gain: 0.3, delay: 0.27 }); };
  C.bomb = function (E) {
    E.duck(0.4, 0, 0.12, 0.5);
    E.thump({ freq: 80, freqEnd: 28, dur: 1, gain: 0.5, harm: 1.2 });
    E.noise({ dur: 0.9, gain: 0.42, filter: 'lowpass', freq: 5000, freqEnd: 120, q: 0.9 });
    E.noise({ dur: 0.08, gain: 0.3, filter: 'highpass', freq: 2500, q: 0.7 });
    for (var k = 0; k < 8; k++) coinPing(E, { delay: 0.08 + Math.random() * 0.5, gain: 0.04, freq: 2000 + Math.random() * 3000 });
    LLS.haptic([80]);
  };
  C.cutin = function (E) { riser(E, { dur: 0.16, gain: 0.1 }); at(E, 0.17, function () { kick(E, { gain: 0.4 }); clap(E, { gain: 0.12 }); stab(E, { notes: [pent(5), pent(8)], dur: 0.18, gain: 0.16, lpEnd: 1600 }); }); };

  /* ------------------------------ menus, shop --------------------------- */
  C.tap = function (E) { osc(E, { type: 'square', freq: pent(15) * rnd(10), dur: 0.04, gain: 0.16, lp: 6000, attack: 0.001, echo: 0.15 }); };
  C.back = function (E) { osc(E, { type: 'square', freq: pent(10), dur: 0.05, gain: 0.16, lp: 4000, attack: 0.001 }); };
  C.card = function (E) { riser(E, { dur: 0.2, gain: 0.08 }); at(E, 0.2, function () { kick(E, { gain: 0.34 }); bell(E, { freq: pent(10), dur: 0.3, gain: 0.09 }); }); };
  C.reroll = function (E) {
    // the reels: fast ticks slowing to a stop, then the bell
    for (var k = 0; k < 14; k++) { var d = 0.5 * (1 - Math.pow(1 - k / 14, 1.8)); osc(E, { type: 'square', freq: pent(10 + (k % 5)), dur: 0.03, gain: 0.05, lp: 5000, attack: 0.001, delay: d }); }
    at(E, 0.54, function () { C.lock(E); });
  };
  C.sell = function (E) { [0, 1, 2].forEach(function (k) { at(E, k * 0.07, function () { C.coin(E, 4 - k * 2, true); }); }); };
  C.ach = function (E) { [10, 12, 14, 17].forEach(function (d, k) { bell(E, { freq: pent(d), dur: 0.4, gain: 0.17, delay: k * STEP / 2 }); }); hat(E, { open: true, gain: 0.05, delay: STEP * 1.5 }); };
  C.derez = function (E) { E.noise({ dur: 0.35, gain: 0.12, freq: 3000, freqEnd: 300, q: 1.2, dry: true }); for (var k = 0; k < 5; k++) osc(E, { type: 'square', freq: pent(14 - k * 2), dur: 0.04, gain: 0.12, lp: 4000, delay: k * 0.05 }); };
  C.boot = function (E) { riser(E, { dur: 0.36, gain: 0.08 }); for (var k = 0; k < 4; k++) osc(E, { type: 'square', freq: pent(5 + k * 2), dur: 0.05, gain: 0.06, lp: 5000, delay: 0.06 + k * 0.07, echo: 0.2 }); kick(E, { gain: 0.32, delay: 0.38 }); bell(E, { freq: pent(12), dur: 0.3, gain: 0.08, delay: 0.38 }); };
  C.aimIn = function (E) { E.noise({ dur: 0.2, gain: 0.12, filter: 'lowpass', freq: 1400, freqEnd: 350, q: 0.7, dry: true }); };
  C.aimCancel = function (E) { osc(E, { type: 'square', freq: pent(7), freqEnd: pent(5), dur: 0.08, gain: 0.1, lp: 3000 }); };
  C.rezTick = function (E, k) { bell(E, { freq: pent(10 + Math.max(0, Math.min(9, k || 0))), dur: 0.14, gain: 0.18, echo: 0.2 }); osc(E, { type: 'square', freq: pent(5 + (k || 0)), dur: 0.03, gain: 0.1, lp: 4000 }); };
  C.rezRun = function (E) { for (var k = 0; k < 5; k++) (function (k) { at(E, k * 0.11, function () { C.rezTick(E, k); }); })(k); };
  C.target = function (E) { clap(E, { gain: 0.1 }); bell(E, { freq: pent(10), dur: 0.2, gain: 0.12 }); bell(E, { freq: pent(12), dur: 0.2, gain: 0.12, delay: STEP / 2 }); bell(E, { freq: pent(15), dur: 0.5, gain: 0.12, delay: STEP }); kick(E, { gain: 0.3, delay: STEP }); };
  C.menuBoot = function (E) { for (var k = 0; k < 9; k++) osc(E, { type: 'square', freq: pent(10 + (k % 5)), dur: 0.03, gain: 0.04, lp: 5000, delay: 0.06 + k * 0.045 }); riser(E, { dur: 0.4, gain: 0.05, delay: 0.38 }); at(E, 0.82, function () { kick(E, { gain: 0.3 }); stab(E, { notes: [pent(5), pent(7), pent(10)], dur: 0.5, gain: 0.14, lpEnd: 900 }); }); };

  /* ---------------------- whole moments, in sequence -------------------- */
  function seq(list) { return function (E) { list.forEach(function (s) { at(E, s[0], function () { s[1](E); }); }); }; }
  function range(n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }
  var M = {};
  M.shot = seq([[0, function (E) { C.strike(E, 0.7); }], [0.9, function (E) { C.contact(E, 0.8, 0); }], [1.15, function (E) { C.rail(E, 0.5); }], [1.9, function (E) { C.pot(E, 0); }], [2.4, function (E) { C.note(E, 0, 'points'); }], [2.7, function (E) { C.note(E, 1, 'points'); }], [3.0, function (E) { C.note(E, 0, 'mult'); }], [3.5, C.slam]].concat(range(10).map(function (k) { return [4.4 + k * 0.07, function (E) { C.tally(E, k, k === 9); }]; })).concat(range(5).map(function (k) { return [5.4 + k * 0.08, function (E) { C.coin(E, k); }]; })).concat([[5.85, C.kaching]]));
  M.brk = function (E) { [0, 0.04, 0.05, 0.07, 0.08, 0.1].forEach(function (d, k) { at(E, d, function () { k === 3 || k === 5 ? C.rail(E, 0.9) : C.contact(E, 1 - k * 0.1, k); }); }); };
  M.scratch = seq([[0, function (E) { C.rail(E, 0.95); }], [0.13, C.scratch], [1.4, C.respawn]]);
  M.clear = seq([[0, C.last], [1.5, C.slam], [2.5, C.clear]].concat(range(10).map(function (k) { return [4.2 + k * 0.07, function (E) { C.tally(E, k, k === 9); }]; })).concat(range(6).map(function (k) { return [5.3 + k * 0.08, function (E) { C.coin(E, k); }]; })).concat([[5.85, C.kaching]]));
  M.fail = seq([[0, C.fail], [1.6, C.heart]]);
  M.freeze = seq([[0, C.freezeOn], [1.4, C.freezeOff]]);
  M.scratchFull = M.scratch;
  M.notesPts = function (E) { [0, 1, 2].forEach(function (k) { at(E, k * 0.28, function () { C.note(E, k, 'points'); }); }); };
  M.notesMult = function (E) { [0, 1, 2].forEach(function (k) { at(E, k * 0.28, function () { C.note(E, k, 'mult'); }); }); };
  M.tally = function (E) { for (var k = 0; k < 12; k++) (function (k) { at(E, k * 0.07, function () { C.tally(E, k, k === 11); }); })(k); };
  M.coins = function (E) { for (var k = 0; k < 6; k++) (function (k) { at(E, k * 0.08, function () { C.coin(E, k); }); })(k); at(E, 0.55, function () { C.kaching(E); }); };
  M.pots3 = function (E) { [0, 0.5, 1].forEach(function (d, k) { at(E, d, function () { C.pot(E, k * 2); }); }); };
  M.contacts4 = function (E) { [0, 0.06, 0.13, 0.19].forEach(function (d, k) { at(E, d, function () { C.contact(E, 0.9 - k * 0.15, k); }); }); };
  M.taps = seq([[0, C.tap], [0.3, C.tap], [0.6, C.back]]);
  M.tables = seq([[0, C.derez], [0.7, C.boot]]);
  M.aim = seq([[0, C.aimIn], [0.6, C.aimCancel]]);
  M.strike = function (E) { C.strike(E, 0.65); };
  M.strikeFull = function (E) { C.strike(E, 1); };
  M.rail = function (E) { C.rail(E, 0.9); };
  M.buy = C.kaching;

  /* --------------------- second and third versions of the key moments --------------------- */
  // STRIKE B: laser. No kick; a zap, a clap and an echoing blip.
  C.strikeB = function (E, p) {
    if (p == null) p = 1;
    osc(E, { type: 'square', freq: 3200 + 1600 * p, freqEnd: 240, dur: 0.09 + 0.07 * p, gain: 0.2 + 0.16 * p, lp: 8000, lpEnd: 900, q: 6, echo: 0.4 });
    clap(E, { gain: 0.14 + 0.1 * p });
    bell(E, { freq: pent(10), dur: 0.18, gain: 0.1 + 0.08 * p, delay: 0.02 });
    LLS.haptic(p > 0.9 ? 24 : 12);
  };
  // STRIKE C: club. A heavy kick, an off-beat open hat, a low acid note.
  C.strikeC = function (E, p) {
    if (p == null) p = 1;
    kick(E, { gain: 0.34 + 0.24 * p });
    hat(E, { open: true, gain: 0.05 + 0.05 * p, delay: STEP });
    osc(E, { type: 'sawtooth', freq: 65.4, dur: 0.16 + 0.1 * p, gain: 0.1 + 0.1 * p, lp: 300, lpEnd: 1800 + 2400 * p, sweep: 0.08, q: 10 });
    LLS.haptic(p > 0.9 ? 24 : 12);
  };
  // POT B: coin cascade. The drop, then coins pouring into the tray.
  C.potB = function (E, n) {
    n = n || 0;
    kick(E, { gain: 0.34 });
    bell(E, { freq: pent(10 + n), dur: 0.4, gain: 0.13, delay: 0.02 });
    for (var k = 0; k < 10; k++) coinPing(E, { delay: 0.08 + k * 0.038 + Math.random() * 0.012, gain: 0.06 - k * 0.003, freq: 2400 + n * 150 });
    LLS.haptic(18);
  };
  // POT C: reel stop. A clunk, the reel's bell, and a stab that climbs with each pot.
  C.potC = function (E, n) {
    n = n || 0;
    E.thump({ freq: 160, freqEnd: 60, dur: 0.16, gain: 0.36, dry: true });
    E.noise({ dur: 0.02, gain: 0.22, filter: 'bandpass', freq: 2000, q: 1, attack: 0.001, dry: true });
    stab(E, { notes: [pent(5 + n), pent(7 + n), pent(9 + n)], dur: 0.2, gain: 0.2, lpEnd: 1800, delay: 0.03 });
    bell(E, { freq: pent(12 + n), dur: 0.4, gain: 0.11, delay: 0.03 + STEP });
    LLS.haptic(18);
  };
  // SLAM B: jackpot siren. The hit, then a two-note siren and coins.
  C.slamB = function (E) {
    E.duck(0.25, 0, 0.07, 0.02);
    at(E, 0.09, function () {
      E.duck(0.65, 0, 0.05, 0.3);
      kick(E, { gain: 0.5 }); clap(E, { gain: 0.16 });
      for (var k = 0; k < 6; k++) osc(E, { type: 'sawtooth', freq: k % 2 ? pent(12) : pent(10), dur: STEP * 0.95, gain: 0.09, lp: 5000, lpEnd: 2000, q: 2, delay: k * STEP, echo: 0.2 });
      for (var j = 0; j < 10; j++) coinPing(E, { delay: 0.1 + j * 0.05, gain: 0.05 });
      kick(E, { gain: 0.4, delay: STEP * 2 }); kick(E, { gain: 0.4, delay: STEP * 4 });
    });
    LLS.haptic([0, 90, 40]);
  };
  // SLAM C: the drop. A sub hit and one long chord through a closing filter; no bells.
  C.slamC = function (E) {
    E.duck(0.2, 0, 0.09, 0.02);
    at(E, 0.11, function () {
      E.duck(0.6, 0, 0.06, 0.4);
      E.thump({ freq: 150, freqEnd: 34, dur: 0.7, gain: 0.55, harm: 1, dry: true });
      E.noise({ dur: 0.9, gain: 0.09, filter: 'highpass', freq: 5000, q: 0.7, attack: 0.002, dry: true });
      stab(E, { notes: [pent(0), pent(5), pent(7), pent(10)], dur: 0.9, gain: 0.34, lp: 11000, lpEnd: 350, hold: 0.1, echo: 0.35 });
    });
    LLS.haptic([0, 110, 60]);
  };
  // CLEAR B: payout. A long coin waterfall under a rising run of bells, a siren on top.
  C.clearB = function (E) {
    E.duck(0.3, 0, 0.06, 0.02);
    at(E, 0.08, function () {
      kick(E, { gain: 0.5 }); clap(E, { gain: 0.16 });
      for (var k = 0; k < 26; k++) coinPing(E, { delay: k * 0.045 + Math.random() * 0.015, gain: 0.06, freq: 2200 + (k % 6) * 180 });
      for (var j = 0; j < 8; j++) bell(E, { freq: pent(10 + j), dur: 0.3, gain: 0.1, delay: j * STEP });
      for (var q = 0; q < 8; q++) osc(E, { type: 'sawtooth', freq: q % 2 ? pent(17) : pent(15), dur: STEP * 0.9, gain: 0.05, lp: 5000, delay: STEP * 4 + q * STEP, echo: 0.2 });
      stab(E, { notes: [pent(10), pent(12), pent(15)], dur: 0.9, gain: 0.26, lpEnd: 700, hold: 0.2, delay: STEP * 8 });
      kick(E, { gain: 0.5, delay: STEP * 8 });
    });
    LLS.haptic([0, 80, 30, 30, 30, 30, 60]);
  };
  // CLEAR C: anthem. Three stabbed chords and the kick on every beat; a rave riff, few bells.
  C.clearC = function (E) {
    E.duck(0.3, 0, 0.06, 0.02);
    at(E, 0.08, function () {
      var riff = [[5, 7, 10], [5, 7, 10], [8, 10, 13], [7, 9, 12], [10, 12, 15, 17]];
      var when = [0, 1.5, 3, 4.5, 6];
      riff.forEach(function (ch, j) { stab(E, { notes: ch.map(pent), dur: j === 4 ? 1.1 : 0.16, gain: 0.3, lp: 10000, lpEnd: j === 4 ? 600 : 2200, hold: j === 4 ? 0.25 : 0, delay: when[j] * STEP * 2 }); });
      for (var b = 0; b < 7; b++) { kick(E, { gain: 0.48, delay: b * STEP * 2 }); hat(E, { open: true, gain: 0.06, delay: b * STEP * 2 + STEP }); }
      clap(E, { gain: 0.15, delay: STEP * 2 }); clap(E, { gain: 0.15, delay: STEP * 6 }); clap(E, { gain: 0.15, delay: STEP * 10 });
      trill(E, { lo: pent(15), hi: pent(17), n: 10, gain: 0.06, delay: STEP * 12 });
    });
    LLS.haptic([0, 80, 30, 30, 30, 30, 60]);
  };
  M.strikeB = function (E) { C.strikeB(E, 0.65); };
  M.strikeC = function (E) { C.strikeC(E, 0.65); };
  M.strikeFullB = function (E) { C.strikeB(E, 1); };
  M.strikeFullC = function (E) { C.strikeC(E, 1); };
  M.pots3B = function (E) { [0, 0.5, 1].forEach(function (d, k) { at(E, d, function () { C.potB(E, k * 2); }); }); };
  M.pots3C = function (E) { [0, 0.5, 1].forEach(function (d, k) { at(E, d, function () { C.potC(E, k * 2); }); }); };

  window.LLK = { C: C, M: M };
})();

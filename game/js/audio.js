(function () {
  'use strict';

  // TumbleAudio: all sound effects are synthesized with WebAudio. No audio
  // files, no network. Every play() call is safe before init() and never
  // throws, so the game loop can fire sounds freely.
  var audioCtx = null;
  var masterGain = null;
  var mutedFlag = false;

  function ensureContext() {
    if (audioCtx) { return audioCtx; }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { return null; }
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.5;
      masterGain.connect(audioCtx.destination);
    } catch (e) {
      audioCtx = null;
    }
    return audioCtx;
  }

  function init() {
    var ctx = ensureContext();
    if (ctx && ctx.state === 'suspended') {
      try { ctx.resume(); } catch (e) { /* ignore */ }
    }
    return ctx;
  }

  function setMuted(m) {
    mutedFlag = !!m;
    if (masterGain && audioCtx) {
      try { masterGain.gain.value = mutedFlag ? 0 : 0.5; } catch (e) { /* ignore */ }
    }
  }

  function makeNoiseBuffer(ctx, seconds) {
    var len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  // Short oscillator blip with an exponential decay envelope.
  function tone(ctx, opts) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    var t = ctx.currentTime + (opts.delay || 0);
    var dur = opts.duration || 0.15;
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(opts.freq || 440, t);
    if (opts.freqEnd && opts.freqEnd !== opts.freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.freqEnd), t + dur);
    }
    if (opts.wobble) {
      var lfo = ctx.createOscillator();
      var lfoGain = ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.value = opts.wobble.rate || 9;
      lfoGain.gain.value = opts.wobble.amount || 18;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.05);
    }
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(opts.volume || 0.4, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // Filtered noise burst.
  function noise(ctx, opts) {
    var dur = opts.duration || 0.2;
    var t = ctx.currentTime + (opts.delay || 0);
    var src = ctx.createBufferSource();
    src.buffer = makeNoiseBuffer(ctx, dur + 0.05);
    var filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'bandpass';
    filter.frequency.setValueAtTime(opts.freq || 1000, t);
    if (opts.freqEnd && opts.freqEnd !== opts.freq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(10, opts.freqEnd), t + dur);
    }
    filter.Q.value = opts.q || 1;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(opts.volume || 0.4, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  var SOUNDS = {
    click: function (ctx, o) {
      tone(ctx, { type: 'square', freq: 760, freqEnd: 620, duration: 0.05, volume: 0.16 });
    },
    snap: function (ctx, o) {
      noise(ctx, { filterType: 'bandpass', freq: 1500, q: 1.4, duration: 0.08, volume: 0.5 });
      tone(ctx, { type: 'square', freq: 190, duration: 0.05, volume: 0.25 });
    },
    break: function (ctx, o) {
      noise(ctx, { filterType: 'lowpass', freq: 900, duration: 0.18, volume: 0.55 });
      noise(ctx, { filterType: 'bandpass', freq: 2400, q: 2, duration: 0.06, volume: 0.35 });
      tone(ctx, { type: 'triangle', freq: 130, freqEnd: 70, duration: 0.12, volume: 0.3 });
    },
    boom: function (ctx, o) {
      tone(ctx, { type: 'sine', freq: 120, freqEnd: 30, duration: 0.7, volume: 0.85 });
      noise(ctx, { filterType: 'lowpass', freq: 500, freqEnd: 90, duration: 0.65, volume: 0.6 });
    },
    pop: function (ctx, o) {
      tone(ctx, { type: 'sine', freq: 320, freqEnd: 740, duration: 0.12, volume: 0.4 });
    },
    thud: function (ctx, o) {
      tone(ctx, { type: 'sine', freq: 95, freqEnd: 48, duration: 0.16, volume: 0.55 });
      noise(ctx, { filterType: 'lowpass', freq: 300, duration: 0.08, volume: 0.25 });
    },
    clank: function (ctx, o) {
      tone(ctx, { type: 'square', freq: 1180, duration: 0.07, volume: 0.16 });
      tone(ctx, { type: 'square', freq: 1730, duration: 0.09, volume: 0.12 });
      tone(ctx, { type: 'triangle', freq: 240, freqEnd: 180, duration: 0.1, volume: 0.3 });
    },
    creak: function (ctx, o) {
      tone(ctx, {
        type: 'sawtooth', freq: 150, freqEnd: 110, duration: 0.32, volume: 0.14,
        wobble: { rate: 11, amount: 26 }
      });
    },
    win: function (ctx, o) {
      var notes = [523.25, 659.25, 783.99, 1046.5];
      for (var i = 0; i < notes.length; i++) {
        tone(ctx, { type: 'sine', freq: notes[i], duration: 0.22, volume: 0.32, delay: i * 0.11 });
        tone(ctx, { type: 'triangle', freq: notes[i] / 2, duration: 0.2, volume: 0.12, delay: i * 0.11 });
      }
    },
    launch: function (ctx, o) {
      noise(ctx, { filterType: 'bandpass', freq: 400, freqEnd: 3200, q: 1.2, duration: 0.5, volume: 0.4 });
      tone(ctx, { type: 'sine', freq: 180, freqEnd: 520, duration: 0.45, volume: 0.18 });
    },
    quake: function (ctx, o) {
      noise(ctx, { filterType: 'lowpass', freq: 140, duration: 1.0, volume: 0.6 });
      tone(ctx, { type: 'sine', freq: 42, freqEnd: 30, duration: 1.0, volume: 0.5 });
      noise(ctx, { filterType: 'bandpass', freq: 300, duration: 0.4, volume: 0.2, delay: 0.15 });
    }
  };

  function play(name, opts) {
    try {
      if (mutedFlag) { return; }
      if (!audioCtx) { return; }
      if (audioCtx.state === 'suspended') {
        try { audioCtx.resume(); } catch (e) { /* ignore */ }
      }
      var fn = SOUNDS[name];
      if (!fn) { return; }
      var o = opts || {};
      var volScale = (typeof o.volume === 'number') ? o.volume : 1;
      if (volScale !== 1 && masterGain) {
        var saved = masterGain.gain.value;
        try { masterGain.gain.value = saved * volScale; } catch (e) { /* ignore */ }
        fn(audioCtx, o);
        try { masterGain.gain.value = saved; } catch (e) { /* ignore */ }
      } else {
        fn(audioCtx, o);
      }
    } catch (e) {
      // Sound must never break the game.
    }
  }

  var api = {
    init: init,
    play: play,
    setMuted: setMuted
  };
  Object.defineProperty(api, 'muted', {
    get: function () { return mutedFlag; },
    set: function (m) { setMuted(m); },
    enumerable: true,
    configurable: true
  });

  window.TumbleAudio = api;
})();

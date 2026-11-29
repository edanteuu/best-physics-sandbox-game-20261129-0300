// audio.js — every sound in Tumbleworks is synthesized live with WebAudio:
// oscillator tones plus filtered noise, no audio files, nothing to
// download, nothing to license. Wood knocks, steel pings, rope creaks,
// glass shatters, TNT booms and a little fanfare when a challenge is won.
//
// The AudioContext is created lazily inside ensureAudio(), which the game
// calls from a user gesture. Every play function is a safe no-op until
// then, and also a no-op in a headless environment with no AudioContext
// at all — importing this module must never throw.

let ctx = null;
let master = null;
let muted = false;
let noiseBuf = null;

export function ensureAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return true;
  }
  try {
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    // One second of white noise, reused by every noise-based sound.
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return true;
  } catch {
    return false;
  }
}

export function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.5;
}
export function isMuted() { return muted; }

// One oscillator blip with an exponential decay. slideTo bends the pitch
// down (or up) across the note; delay schedules it in the future.
function tone(freq, dur, type = 'sine', vol = 0.3, slideTo = null, delay = 0) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g);
  g.connect(master);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

// A burst of filtered noise — the body of thuds, snaps and explosions.
function noise(dur, vol = 0.3, freq = 1200, delay = 0, type = 'lowpass') {
  if (!ctx || muted || !noiseBuf) return;
  const t0 = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  src.connect(f);
  f.connect(g);
  g.connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

// Thuds and snaps fire constantly during a collapse, so both are
// rate-limited: at most one every 70 / 90 ms, whatever the physics says.
let lastThud = 0;
export function playThud(mag = 0.5) {
  const now = performance.now();
  if (now - lastThud < 70) return;
  lastThud = now;
  tone(90 + Math.random() * 40, 0.12, 'sine', 0.25 * mag, 45);
  noise(0.08, 0.15 * mag, 500);
}

let lastSnap = 0;
export function playSnap(mag = 0.6) {
  const now = performance.now();
  if (now - lastSnap < 90) return;
  lastSnap = now;
  noise(0.09, 0.3 * mag, 3200, 0, 'highpass');
  tone(420 + Math.random() * 180, 0.07, 'square', 0.10 * mag, 140);
}

export function playCreak() {
  tone(160 + Math.random() * 60, 0.35, 'sawtooth', 0.05, 90);
}

export function playBoom() {
  tone(70, 0.9, 'sine', 0.7, 28);
  noise(0.7, 0.5, 300);
  noise(0.25, 0.3, 2400, 0, 'highpass');
}

export function playPop() {
  tone(500, 0.09, 'sine', 0.25, 900);
}

export function playClick() {
  tone(660, 0.05, 'square', 0.08, 520);
}

export function playPlace() {
  tone(220, 0.07, 'triangle', 0.16, 180);
  noise(0.04, 0.08, 1800, 0, 'highpass');
}

// Rising C-major arpeggio; more stars, more notes.
export function playWin(stars = 1) {
  const notes = [523, 659, 784, 1047];
  const n = stars >= 3 ? 4 : stars === 2 ? 3 : 2;
  for (let i = 0; i < n; i++) tone(notes[i], 0.22, 'triangle', 0.22, null, i * 0.11);
  if (stars >= 3) tone(1319, 0.4, 'triangle', 0.18, null, 0.48);
}

export function playLose() {
  tone(220, 0.3, 'sawtooth', 0.12, 110);
  tone(165, 0.4, 'sawtooth', 0.10, 82, 0.12);
}

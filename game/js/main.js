// main.js — TUMBLEWORKS boot, input handling and the game loop.
//
// This file is the wiring layer: it connects the physics engine
// (physics.js), the part catalogue (parts.js), the challenges
// (levels.js), the canvas renderer (render.js), the sound effects
// (audio.js), the save system (save.js) and the DOM HUD (ui.js) into
// one playable game. It also owns the ?shot= presets used for
// screenshots: each preset stages a scene, steps the simulation
// forward, and leaves it frozen mid-action.

import {
  createWorld, stepWorld, fastForward, explode, startQuake, addPopup,
  addPoint, addStick, addStatic, removePoint, removeStick, findPointNear,
  circleNear, stickNear, worldCounts, GROUND_Y, WORLD_W, WORLD_H,
} from './physics.js';
import {
  PARTS, DRAG_TOOLS, placeDragPart, placeClickPart, snapPoint,
  tieToNearestJoint, buildCost, loadStarterRig, baseStatics,
} from './parts.js';
import { CHALLENGES, getChallenge } from './levels.js';
import { drawWorld } from './render.js';
import * as audio from './audio.js';
import * as saves from './save.js';
import * as ui from './ui.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// Everything the loop and the handlers share lives in one object so the
// current mode, tool, drag and test state are always in a single place.
const game = {
  world: createWorld(),
  mode: 'sandbox', // 'sandbox' or one of the challenge ids
  challenge: null,
  tool: 'beamWood',
  running: false,
  testing: false, // a challenge test is being judged at the moment
  testT: 0,
  testResult: null,
  budget: 99999,
  score: 0,
  drag: null, // { x1, y1 } world coords while a drag part is being drawn
  ghost: null, // preview shape handed to the renderer
  mouse: { x: 0, y: 0, down: false },
  keys: new Set(),
  view: { scale: 1, ox: 0, oy: 0, w: 1280, h: 800 },
  dpr: 1,
  shot: null,
  lastFrame: 0,
  acc: 0,
};

// ---------------------------------------------------------------------------
// View: fit the 1600 x 900 world into whatever box the canvas has.
// ---------------------------------------------------------------------------

function resize() {
  const rect = canvas.getBoundingClientRect();
  game.dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(rect.width * game.dpr));
  canvas.height = Math.max(1, Math.round(rect.height * game.dpr));
  game.view.w = rect.width;
  game.view.h = rect.height;
  const s = Math.min(rect.width / WORLD_W, rect.height / WORLD_H);
  game.view.scale = s;
  game.view.ox = (rect.width - WORLD_W * s) / 2;
  game.view.oy = (rect.height - WORLD_H * s) / 2;
}

// Convert a client (mouse) position into world coordinates.
function toWorld(cx, cy) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (cx - rect.left - game.view.ox) / game.view.scale,
    y: (cy - rect.top - game.view.oy) / game.view.scale,
  };
}

// ---------------------------------------------------------------------------
// Modes, reset and challenge testing.
// ---------------------------------------------------------------------------

function resetWorld() {
  game.world = createWorld();
  game.testing = false;
  game.testT = 0;
  game.testResult = null;
  game.score = 0;
  game.drag = null;
  game.ghost = null;
}

function loadMode(mode) {
  resetWorld();
  game.mode = mode;
  if (mode === 'sandbox') {
    game.challenge = null;
    game.budget = 99999;
    baseStatics(game.world);
    loadStarterRig(game.world);
    ui.showChallenge(null);
    ui.toast('Free Sandbox — the starter rig is yours to crash. Press ▶ Play, or pick a challenge above.');
  } else {
    game.challenge = getChallenge(mode);
    game.budget = game.challenge.budget;
    game.challenge.setup(game.world);
    ui.showChallenge({
      n: game.challenge.n,
      name: game.challenge.name,
      goal: game.challenge.goal,
      hint: game.challenge.hint,
      stars: saves.getStars()[mode] ?? 0,
    });
    ui.toast(`Challenge ${game.challenge.n}/8: ${game.challenge.name} — budget ${game.budget} scrap. Build, then press TEST.`);
  }
  setRunning(false);
  updateHUD();
}

function setRunning(r) {
  game.running = r;
  game.world.running = r;
  ui.setRunning(r);
}

function startTest() {
  if (game.mode === 'sandbox') {
    ui.toast('Pick a challenge first — TEST judges a challenge build.');
    return;
  }
  if (buildCost(game.world) > game.budget) {
    ui.toast(`Over budget! ${buildCost(game.world)} / ${game.budget} scrap — erase something first.`);
    return;
  }
  game.testing = true;
  game.testT = 0;
  game.testResult = null;
  setRunning(true);
  ui.toast('Testing… the challenge judges your build live.');
}

function finishTest(result) {
  game.testing = false;
  setRunning(false);
  game.testResult = result;
  game.score = result.score;
  if (result.stars > 0) {
    saves.setStars(game.mode, result.stars);
    audio.playWin(result.stars);
    addPopup(game.world, WORLD_W / 2, 300, `${'★'.repeat(result.stars)} CHALLENGE COMPLETE`, '#ffd23c');
  } else {
    audio.playLose();
  }
  updateHUD();
}

// A sandbox with ground only — no starter rig — used to stage screenshots.
function loadCleanSandbox() {
  resetWorld();
  game.mode = 'sandbox';
  game.challenge = null;
  game.budget = 99999;
  baseStatics(game.world);
  ui.showChallenge(null);
  setRunning(false);
}

// ---------------------------------------------------------------------------
// Placing and erasing parts.
// ---------------------------------------------------------------------------

function toolCost(tool) {
  return PARTS[tool]?.cost ?? 0;
}

function tryPlaceDrag(x1, y1, x2, y2) {
  const part = placeDragPart(game.world, game.tool, x1, y1, x2, y2);
  if (!part) return;
  if (buildCost(game.world) > game.budget) {
    removeStick(game.world, part);
    ui.toast(`Over budget — that ${PARTS[game.tool].name} costs too much scrap.`);
    return;
  }
  audio.playPlace();
  updateHUD();
}

function tryPlaceClick(x, y, angle) {
  const body = placeClickPart(game.world, game.tool, x, y, angle);
  if (!body) return;
  if (game.tool === 'wheel' || game.tool === 'balloon' || game.tool === 'rocket') {
    tieToNearestJoint(game.world, body);
  }
  if (buildCost(game.world) > game.budget) {
    removePoint(game.world, body);
    ui.toast('Over budget — that part costs too much scrap.');
    return;
  }
  audio.playPlace();
  updateHUD();
}

function eraseAt(x, y) {
  const w = game.world;
  const body = circleNear(w, x, y, 10);
  if (body) {
    if (body.role === 'tnt') {
      explode(w, body.x, body.y, 190, 2600);
      body.dead = true;
    } else {
      removePoint(w, body);
    }
    audio.playSnap(0.5);
    updateHUD();
    return;
  }
  const stick = stickNear(w, x, y, 12);
  if (stick) {
    removeStick(w, stick);
    updateHUD();
    return;
  }
  const joint = findPointNear(w, x, y, 14, 'joint');
  if (joint) {
    removePoint(w, joint);
    updateHUD();
  }
}

// ---------------------------------------------------------------------------
// Pointer input.
// ---------------------------------------------------------------------------

canvas.addEventListener('mousedown', (e) => {
  audio.ensureAudio();
  const { x, y } = toWorld(e.clientX, e.clientY);
  game.mouse.down = true;
  game.mouse.x = x;
  game.mouse.y = y;
  // Right-click abandons whatever drag is in progress.
  if (e.button === 2) {
    game.drag = null;
    game.ghost = null;
    return;
  }
  if (game.tool === 'grab') {
    const p = findPointNear(game.world, x, y, 26) ?? circleNear(game.world, x, y, 8);
    if (p && !p.fixed) game.world.grab = { point: p, tx: x, ty: y };
    return;
  }
  if (game.tool === 'erase') {
    eraseAt(x, y);
    return;
  }
  if (DRAG_TOOLS.has(game.tool)) {
    const s = snapPoint(game.world, x, y, game.keys.has('Shift'));
    game.drag = { x1: s.x, y1: s.y };
    game.ghost = { kind: 'drag', x1: s.x, y1: s.y, x2: s.x, y2: s.y };
    return;
  }
  // Click-to-place tools: aim from the previous mouse position, and point
  // rockets straight up unless the drag direction says otherwise.
  const angle = Math.atan2(y - (game.mouse.py ?? y), x - (game.mouse.px ?? x));
  const snapped = snapPoint(game.world, x, y, true);
  tryPlaceClick(snapped.x, snapped.y, game.tool === 'rocket' ? -Math.PI / 2 : angle);
});

canvas.addEventListener('mousemove', (e) => {
  const { x, y } = toWorld(e.clientX, e.clientY);
  game.mouse.px = game.mouse.x;
  game.mouse.py = game.mouse.y;
  game.mouse.x = x;
  game.mouse.y = y;
  if (game.world.grab) {
    game.world.grab.tx = x;
    game.world.grab.ty = y;
  }
  if (game.drag) {
    const s = snapPoint(game.world, x, y, game.keys.has('Shift'));
    game.ghost = { kind: 'drag', x1: game.drag.x1, y1: game.drag.y1, x2: s.x, y2: s.y };
  } else if (!DRAG_TOOLS.has(game.tool) && game.tool !== 'grab' && game.tool !== 'erase') {
    const s = snapPoint(game.world, x, y, true);
    const r = game.tool === 'block' ? 32
      : game.tool === 'wheel' ? 18
      : game.tool === 'ball' ? 17
      : game.tool === 'crate' ? 20
      : 16;
    game.ghost = { kind: 'place', tool: game.tool, x: s.x, y: s.y, r, angle: -Math.PI / 2 };
  } else {
    game.ghost = null;
  }
});

window.addEventListener('mouseup', (e) => {
  game.mouse.down = false;
  if (game.world.grab) game.world.grab = null;
  if (game.drag) {
    const { x, y } = toWorld(e.clientX, e.clientY);
    const s = snapPoint(game.world, x, y, game.keys.has('Shift'));
    tryPlaceDrag(game.drag.x1, game.drag.y1, s.x, s.y);
    game.drag = null;
    game.ghost = null;
  }
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------------------
// Keyboard input.
// ---------------------------------------------------------------------------

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
  // Ignore auto-repeat: holding Space would otherwise toggle play/pause
  // on every repeat, and holding R/T would reset or detonate repeatedly.
  // Drive keys are unaffected — they are tracked in the keys set, which
  // already deduplicates repeats.
  if (e.repeat) return;
  game.keys.add(e.key);
  audio.ensureAudio();
  // Number keys and letter keys bound to a part select that part.
  const byKey = Object.entries(PARTS).find(([, p]) => p.key.toLowerCase() === e.key.toLowerCase());
  if (byKey) {
    setTool(byKey[0]);
    return;
  }
  if (e.key === ' ') {
    e.preventDefault();
    setRunning(!game.running);
  } else if (e.key === 'r' || e.key === 'R') {
    loadMode(game.mode);
  } else if (e.key === 't' || e.key === 'T') {
    detonateAll();
  } else if (e.key === 'm' || e.key === 'M') {
    toggleMute();
  } else if (e.key === 'Escape') {
    game.drag = null;
    game.ghost = null;
  }
  updateDrive();
});

window.addEventListener('keyup', (e) => {
  game.keys.delete(e.key);
  updateDrive();
});

// A/D (or the arrow keys) steer wheels; W (or Up) lights the rockets.
// Space is play/pause, never thrust.
function updateDrive() {
  const left = game.keys.has('a') || game.keys.has('A') || game.keys.has('ArrowLeft');
  const right = game.keys.has('d') || game.keys.has('D') || game.keys.has('ArrowRight');
  game.world.input.drive = (right ? 1 : 0) - (left ? 1 : 0);
  game.world.input.ignite = game.keys.has('w') || game.keys.has('W') || game.keys.has('ArrowUp');
}

function detonateAll() {
  let n = 0;
  for (const p of game.world.points) {
    if (!p.dead && p.role === 'tnt') {
      game.world.pendingBooms.push({
        x: p.x, y: p.y, r: 190, power: 2600,
        at: game.world.time + n * 0.12,
      });
      p.dead = true;
      n++;
    }
  }
  if (n) ui.toast(`Detonated ${n} barrel${n > 1 ? 's' : ''}!`);
  else ui.toast('No TNT on the field. Place some with the 0 key.');
}

function toggleMute() {
  audio.setMuted(!audio.isMuted());
  ui.setMuted(audio.isMuted());
}

function setTool(id) {
  game.tool = id;
  game.drag = null;
  game.ghost = null;
  ui.setTool(id);
}

// ---------------------------------------------------------------------------
// HUD and the audio event pump.
// ---------------------------------------------------------------------------

function updateHUD() {
  const c = worldCounts(game.world);
  let progress = 0;
  let detail = '';
  if (game.testing && game.challenge) {
    const ev = game.challenge.evaluate(game.world, game.testT);
    progress = ev.progress;
    detail = ev.detail ?? '';
  }
  ui.updateHUD({
    joints: c.joints,
    sticks: c.sticks,
    bodies: c.bodies,
    cost: buildCost(game.world),
    budget: game.budget,
    stars: 0,
    totalStars: saves.totalStars(),
    score: game.score,
    progress,
    detail,
    testing: game.testing,
    result: game.testResult,
    gravity: game.world.gravityScale,
    wind: game.world.wind,
    timeScale: game.world.timeScale,
    running: game.running,
  });
}

// Drain the physics engine's event queue into sound effects, then clear it.
function pumpAudio() {
  for (const ev of game.world.events) {
    if (ev.type === 'snap') audio.playSnap(ev.mag);
    else if (ev.type === 'boom') audio.playBoom();
    else if (ev.type === 'thud') audio.playThud(ev.mag);
    else if (ev.type === 'pop') audio.playPop();
  }
  game.world.events.length = 0;
}

// ---------------------------------------------------------------------------
// Main loop: fixed 1/60 steps, at most five per frame, scaled by timeScale.
// ---------------------------------------------------------------------------

function frame(t) {
  requestAnimationFrame(frame);
  const dtMs = Math.min(50, t - (game.lastFrame || t));
  game.lastFrame = t;
  // The canvas size follows its box; re-fit if the layout has moved.
  const rect = canvas.getBoundingClientRect();
  if (Math.abs(rect.width - game.view.w) > 1 || Math.abs(rect.height - game.view.h) > 1) resize();
  if (game.running) {
    game.acc += (dtMs / 1000) * game.world.timeScale;
    const step = 1 / 60;
    let n = 0;
    while (game.acc >= step && n < 5) {
      stepWorld(game.world, step);
      game.acc -= step;
      n++;
      if (game.testing) {
        game.testT += step;
        const ev = game.challenge.evaluate(game.world, game.testT);
        game.score = ev.score;
        if (ev.done) {
          finishTest({ won: ev.stars > 0, stars: ev.stars, score: ev.score, detail: ev.detail });
        }
      }
    }
    pumpAudio();
  }
  ctx.setTransform(game.dpr, 0, 0, game.dpr, 0, 0);
  ctx.clearRect(0, 0, game.view.w, game.view.h);
  drawWorld(ctx, game.world, game.view, { ghost: game.ghost });
  updateHUD();
}

// ---------------------------------------------------------------------------
// Scene builders shared by the screenshot presets.
// ---------------------------------------------------------------------------

function buildTowerAt(world, x, baseY, rows, mat = 'wood') {
  const joint = (px, py) => addPoint(world, px, py, { role: 'joint' });
  const cols = [];
  for (let r = 0; r < rows; r++) {
    cols.push([joint(x, baseY - r * 58), joint(x + 70, baseY - r * 58)]);
  }
  for (let r = 0; r < rows; r++) {
    const [a, b] = cols[r];
    if (r > 0) {
      addStick(world, cols[r - 1][0], a, { type: 'beam', material: mat });
      addStick(world, cols[r - 1][1], b, { type: 'beam', material: mat });
      addStick(world, cols[r - 1][0], b, { type: 'beam', material: mat });
      addStick(world, cols[r - 1][1], a, { type: 'beam', material: mat });
    }
    addStick(world, a, b, { type: 'beam', material: mat });
  }
  return cols;
}

function buildRoverAt(world, x, y) {
  const c1 = addPoint(world, x, y, { role: 'joint' });
  const c2 = addPoint(world, x + 90, y, { role: 'joint' });
  addStick(world, c1, c2, { type: 'beam', material: 'steel' });
  const w1 = addPoint(world, x - 5, y + 42, { r: 18, role: 'wheel', mass: 2.2 });
  const w2 = addPoint(world, x + 95, y + 42, { r: 18, role: 'wheel', mass: 2.2 });
  addStick(world, c1, w1, { type: 'beam', material: 'steel' });
  addStick(world, c2, w2, { type: 'beam', material: 'steel' });
  // A rigid diagonal here: a soft spring would let the frame shear and
  // tumble while the rover is in flight.
  addStick(world, c1, w2, { type: 'beam', material: 'steel' });
  const r = addPoint(world, x + 45, y - 6, { r: 13, role: 'rocket', mass: 1.6, angle: -Math.PI / 2, fuel: 3 });
  addStick(world, r, c1, { type: 'beam', material: 'steel' });
  addStick(world, r, c2, { type: 'beam', material: 'steel' });
  return { c1, c2, w1, w2, rocket: r };
}

// ---------------------------------------------------------------------------
// Screenshot presets (?shot=1..4).
// ---------------------------------------------------------------------------

function applyShot(n) {
  game.shot = n;
  document.getElementById('helpOverlay').classList.add('hidden');
  document.getElementById('toast').style.display = 'none';
  if (n === 1) {
    // COVER: a busy sandbox — tower, bridge, rover, balloons, ball mid-roll.
    loadMode('sandbox');
    const w = game.world;
    // The starter rig's balloon would wheelie the cart, so lift it off for
    // a clean driving shot (the balloon stays on the crate, left).
    for (const p of [...w.points]) {
      if (p.role === 'balloon' && p.x > 700) removePoint(w, p);
    }
    buildTowerAt(w, 1150, GROUND_Y, 5, 'wood');
    addPoint(w, 1185, 480, { r: 17, role: 'ball', mass: 6 });
    const bal = addPoint(w, 500, 420, { r: 16, role: 'balloon', mass: 0.4 });
    const bj = addPoint(w, 500, 560, { role: 'joint' });
    addStick(w, bal, bj, { type: 'rope', material: 'rope' });
    addPoint(w, 540, 560, { r: 20, role: 'crate', mass: 3 });
    addStick(w, bj, addPoint(w, 560, 560, { role: 'joint' }), { type: 'beam', material: 'wood' });
    // Drive the starter rig's own cart (no second rover: two carts tangle).
    w.input.drive = 1;
    fastForward(w, 60);
    w.input.drive = 0;
    setRunning(false);
  } else if (n === 2) {
    // Rover mid-flight off a ramp, rocket lit, crates stacked to smash.
    loadCleanSandbox();
    const w = game.world;
    addStatic(w, 120, 700, 560, 700, 'platform', 7);
    addStatic(w, 560, 700, 660, 630, 'platform', 7);
    // Crate pyramid on the landing side.
    addPoint(w, 1080, 780, { r: 20, role: 'crate', mass: 3 });
    addPoint(w, 1120, 780, { r: 20, role: 'crate', mass: 3 });
    addPoint(w, 1100, 740, { r: 20, role: 'crate', mass: 3 });
    const rover = buildRoverAt(w, 560, 560);
    // Launch velocity: right and slightly up, so the frame catches it
    // airborne. No rocket ignition here: thrust on the roof flips the
    // rover end over end. 26 steps keeps the tilt near 45 degrees —
    // any longer and the frame has tumbled past vertical.
    for (const p of [rover.c1, rover.c2, rover.w1, rover.w2, rover.rocket]) {
      p.ox = p.x - 9;
      p.oy = p.y + 2;
    }
    fastForward(w, 26);
    setRunning(false);
  } else if (n === 3) {
    // Tower mid-collapse: a wrecking ball cracks the base, then a TNT
    // blast at the foot blows the tower's top section tumbling through
    // the air.
    loadMode('wrecking');
    const w = game.world;
    addPoint(w, 1115, 780, { r: 16, role: 'tnt', mass: 1.4 });
    const ball = addPoint(w, 950, 520, { r: 17, role: 'ball', mass: 6 });
    ball.ox = ball.x - 6; // swinging in toward the tower
    fastForward(w, 50);
    explode(w, 1115, 790, 130, 1300);
    fastForward(w, 14);
    setRunning(false);
  } else if (n === 4) {
    // Bridge challenge: ball mid-span on an arch bridge — the deck is the
    // topmost member and stays clear for the ball, the arch hangs below
    // it and carries the load. Anchored to the cliff bolts.
    loadMode('span');
    const w = game.world;
    const j = (x, y) => addPoint(w, x, y, { role: 'joint' });
    const anchorAt = (x, y) => w.points.find((p) => p.fixed && p.x === x && p.y === y);
    const deck = [];
    for (let i = 0; i <= 4; i++) {
      deck.push(i === 0 ? anchorAt(560, GROUND_Y) : i === 4 ? anchorAt(880, GROUND_Y) : j(560 + i * 80, GROUND_Y));
    }
    for (let i = 0; i < 4; i++) addStick(w, deck[i], deck[i + 1], { type: 'beam', material: 'wood' });
    const a1 = j(640, GROUND_Y + 65);
    const a2 = j(720, GROUND_Y + 85);
    const a3 = j(800, GROUND_Y + 65);
    for (const [p, q] of [[deck[0], a1], [a1, a2], [a2, a3], [a3, deck[4]], [a1, deck[1]], [a2, deck[2]], [a3, deck[3]]]) {
      addStick(w, p, q, { type: 'beam', material: 'wood' });
    }
    const ball = w.points.find((p) => !p.dead && p.role === 'ball');
    if (ball) {
      // Gentle push: the ball should be caught mid-span, not fired off it.
      ball.x = 600;
      ball.y = GROUND_Y - 60;
      ball.ox = 597;
      ball.oy = GROUND_Y - 60;
    }
    game.testing = true;
    game.testT = 0;
    setRunning(true);
    fastForward(w, 95);
    setRunning(false);
    game.testing = false;
  }
  updateHUD();
  window.__tumbleworks_ready = true;
}

// ---------------------------------------------------------------------------
// Boot.
// ---------------------------------------------------------------------------

const params = new URLSearchParams(location.search);
const shotParam = Number(params.get('shot') ?? 0);

window.addEventListener('resize', resize);
resize();

ui.initUI({
  onTool: setTool,
  onPlay: () => setRunning(!game.running),
  onTest: startTest,
  onReset: () => loadMode(game.mode),
  onClear: () => {
    resetWorld();
    if (game.mode === 'sandbox') baseStatics(game.world);
    else game.challenge.setup(game.world);
    updateHUD();
    ui.toast('Cleared. Build something new.');
  },
  onChallenge: (id) => loadMode(id),
  onGravity: (v) => { game.world.gravityScale = v; },
  onWind: (v) => { game.world.wind = v; },
  onTime: (v) => { game.world.timeScale = v; },
  onQuake: () => {
    startQuake(game.world, 7, 2.5);
    ui.toast('Magnitude-7 quake!');
  },
  onDetonate: detonateAll,
  onMute: toggleMute,
  onSave: (name) => {
    if (!name) {
      ui.toast('Name the build first.');
      return;
    }
    if (saves.saveBuild(name, game.world)) {
      ui.refreshSaveList();
      ui.toast(`Saved “${name}”.`);
    } else {
      ui.toast('Could not save — browser storage is full.');
    }
  },
  onLoad: (name) => {
    if (!name) {
      ui.toast('No saved build selected.');
      return;
    }
    resetWorld();
    if (game.mode === 'sandbox') baseStatics(game.world);
    else game.challenge.setup(game.world);
    const n = saves.loadSave(name, game.world);
    ui.toast(n ? `Loaded “${name}” (${n} beams).` : `Could not load “${name}”.`);
    updateHUD();
  },
  onDelete: (name) => {
    if (!name) return;
    saves.deleteSave(name);
    ui.refreshSaveList();
    ui.toast(`Deleted “${name}”.`);
  },
  onShare: () => {
    const code = saves.encodeShare(game.world);
    document.getElementById('shareOut').value = code;
    ui.toast('Share code ready — copy it and send it to a friend.');
  },
  listSaves: saves.listSaves,
});

if (shotParam >= 1 && shotParam <= 4) {
  setTool('beamWood');
  applyShot(shotParam);
} else {
  loadMode('sandbox');
  setTool('beamWood');
}
requestAnimationFrame(frame);
window.__tumbleworks_ready = true;

// levels.js — Tumbleworks' eight build challenges.
//
// Every challenge does two things: setup() drops its scenery into a fresh
// world (ground, red anchor bolts, a test ball or crate, a target marker),
// and evaluate() watches the run and scores it live. A challenge is won
// by construction — the build does the work, the player just presses TEST.
// Stars: one for finishing at all, two for finishing well, three for a
// build that looks engineered.

import {
  addAnchor, addPoint, addStatic, addStick, startQuake, GROUND_Y, WORLD_W,
} from './physics.js';

// A red bolt a player can tie beams to: a physics anchor with a fixed
// joint sitting exactly on it, so the first drag snaps straight on.
function bolt(world, x, y) {
  const a = addAnchor(world, x, y);
  addPoint(world, x, y, { fixed: true, role: 'joint' });
  return a;
}

// A raised slab the player can stand things on (a ledge, a shelf).
function slab(world, x1, y1, x2, y2) {
  return addStatic(world, x1, y1, x2, y2, 'platform', 7);
}

// Flat ground with a hole in it: two cliffs and nothing underneath the
// gap, so only a genuine bridge gets the ball across. The ground line
// itself is still drawn under everything for the renderer.
function cliffsWithGap(world, leftEdge, rightEdge) {
  addStatic(world, 0, GROUND_Y, leftEdge, GROUND_Y, 'ground', 0);
  addStatic(world, rightEdge, GROUND_Y, WORLD_W, GROUND_Y, 'ground', 0);
  world.groundGap = { x1: leftEdge, x2: rightEdge };
}

function flatGround(world) {
  addStatic(world, 0, GROUND_Y, WORLD_W, GROUND_Y, 'ground', 0);
}

// The heavy steel test ball every throwing / rolling challenge shares.
function testBall(world, x = 300, y = 780) {
  addPoint(world, x, y, { r: 17, role: 'ball', mass: 6 });
  world.ballSpawn = { x, y };
}

function findBall(world) {
  return world.points.find((p) => !p.dead && p.role === 'ball');
}

// Clamp a number into the 0..1 progress range.
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export const CHALLENGES = [
  {
    id: 'span',
    n: 1,
    name: 'FIRST SPAN',
    goal: 'Bridge the 320 px gap and roll the test ball across it.',
    budget: 600,
    hint: 'Anchor beams to the red bolts. An arch below the deck carries the load — keep the deck itself clear for the ball.',
    setup(world) {
      cliffsWithGap(world, 560, 880);
      bolt(world, 560, GROUND_Y);
      bolt(world, 560, GROUND_Y - 90);
      bolt(world, 880, GROUND_Y);
      bolt(world, 880, GROUND_Y - 90);
      testBall(world);
      world.target = { kind: 'zone', x1: 1000, y1: GROUND_Y - 130, x2: 1140, y2: GROUND_Y, label: 'FAR SIDE' };
    },
    evaluate(world, t) {
      const ball = findBall(world);
      if (!ball) return { progress: 0, done: false, score: 0, stars: 0, detail: 'Ball lost' };
      const crossed = ball.x > 1000;
      const progress = clamp01((ball.x - 300) / 700);
      const stars = crossed ? (t < 14 ? 3 : t < 22 ? 2 : 1) : 0;
      return {
        progress, done: crossed, score: Math.round(progress * 1000), stars,
        detail: `Ball at ${Math.round(ball.x)} px`,
      };
    },
  },
  {
    id: 'tower',
    n: 2,
    name: 'SKY TOWER',
    goal: 'Build the tallest tower you can. It must stand for 5 seconds.',
    budget: 800,
    hint: 'Wide base, cross-bracing, steel at the bottom, wood on top.',
    setup(world) {
      flatGround(world);
      world.target = { kind: 'line', y: 300, label: '300 px — 3 STARS ABOVE THIS LINE' };
    },
    evaluate(world, t) {
      // Highest free joint in the world is the tower's top. Fixed joints
      // (bolts, anchors) and bodies don't count — only the build itself.
      let top = GROUND_Y;
      let alive = 0;
      for (const p of world.points) {
        if (p.dead || p.fixed || p.role !== 'joint') continue;
        top = Math.min(top, p.y);
        alive++;
      }
      const height = Math.max(0, GROUND_Y - top);
      const progress = clamp01(height / 520);
      const standing = t > 5;
      const done = standing && height >= 120;
      let stars = 0;
      if (standing && height > 0) stars = height >= 520 ? 3 : height >= 380 ? 2 : 1;
      return {
        progress, done, score: Math.round(height), stars,
        detail: `${Math.round(height)} px tall`,
      };
    },
  },
  {
    id: 'rover',
    n: 3,
    name: 'ROVER RUN',
    goal: 'Build a vehicle and drive it as far right as you can in 20 seconds.',
    budget: 700,
    hint: 'Wheels drive with A / D. Low, wide and sprung beats tall and tippy.',
    setup(world) {
      flatGround(world);
      slab(world, 1180, 700, 1420, 700);
      addPoint(world, 1300, 660, { r: 20, role: 'crate', mass: 3 });
      world.target = { kind: 'flag', x: 1500, label: 'FINISH 1500 px' };
    },
    evaluate(world, t) {
      // How far the vehicle got = the rightmost wheel or joint still alive.
      let far = 0;
      for (const p of world.points) {
        if (!p.dead && (p.role === 'wheel' || p.role === 'joint')) far = Math.max(far, p.x);
      }
      const progress = clamp01((far - 200) / 1300);
      const done = t >= 20 || far >= 1500;
      let stars = 0;
      if (done) stars = far >= 1500 ? 3 : far >= 1100 ? 2 : 1;
      return {
        progress, done, score: Math.round(far), stars,
        detail: `${Math.round(far)} px travelled`,
      };
    },
  },
  {
    id: 'catapult',
    n: 4,
    name: 'CATAPULT STRIKE',
    goal: 'Launch the test ball into the target zone, 900 px away.',
    budget: 500,
    hint: 'Springs store the throw. Aim high — the ball flies in an arc.',
    setup(world) {
      flatGround(world);
      bolt(world, 240, GROUND_Y);
      bolt(world, 240, GROUND_Y - 110);
      testBall(world);
      world.target = { kind: 'zone', x1: 1120, y1: GROUND_Y - 120, x2: 1420, y2: GROUND_Y, label: 'TARGET' };
    },
    evaluate(world, t) {
      const ball = findBall(world);
      if (!ball) return { progress: 0, done: false, score: 0, stars: 0, detail: 'Ball lost' };
      const inZone = ball.x > 1120 && ball.x < 1420 && ball.y > GROUND_Y - 130;
      const progress = clamp01((ball.x - 300) / 880);
      return {
        progress, done: inZone, score: Math.round(ball.x),
        stars: inZone ? (t < 10 ? 3 : 2) : 0,
        detail: `Ball at ${Math.round(ball.x)} px`,
      };
    },
  },
  {
    id: 'wrecking',
    n: 5,
    name: 'WRECKING CREW',
    goal: 'Smash the old tower: break 80% of its beams in 15 seconds.',
    budget: 400,
    hint: 'TNT, wrecking balls and tall drops all count. Aim for the base.',
    setup(world) {
      flatGround(world);
      // The condemned tower, centre-right: five storeys of wooden frame.
      const j = (x, y) => addPoint(world, x, y, { role: 'joint' });
      const storeys = [];
      for (let row = 0; row < 5; row++) {
        storeys.push([j(1080, 780 - row * 58), j(1150, 780 - row * 58)]);
      }
      for (let row = 0; row < 5; row++) {
        const [a, b] = storeys[row];
        if (row > 0) {
          addStick(world, storeys[row - 1][0], a, { type: 'beam', material: 'wood' });
          addStick(world, storeys[row - 1][1], b, { type: 'beam', material: 'wood' });
          addStick(world, storeys[row - 1][0], b, { type: 'beam', material: 'wood' });
        }
        addStick(world, a, b, { type: 'beam', material: 'wood' });
      }
      addPoint(world, 300, 700, { r: 20, role: 'crate', mass: 3 });
      world.target = { kind: 'note', label: 'SMASH THE TOWER' };
      // Snapshot the tower's own sticks. evaluate() must count only these:
      // the player's build sticks live in the same world.sticks array, and
      // counting every dead stick would let breaking your own beams inflate
      // the destruction score.
      world.challengeSticks = world.sticks.filter((s) => !s.dead);
      world.challengeTotal = world.challengeSticks.length;
    },
    evaluate(world, t) {
      const tower = world.challengeSticks ?? world.sticks;
      const total = tower.length || 1;
      const broken = tower.filter((s) => s.dead).length;
      const pct = broken / total;
      const progress = clamp01(pct / 0.8);
      const done = t >= 15 || pct >= 0.8;
      let stars = 0;
      if (done) stars = pct >= 0.95 ? 3 : pct >= 0.8 ? 2 : 1;
      return {
        progress, done, score: Math.round(pct * 100), stars,
        detail: `${Math.round(pct * 100)}% destroyed`,
      };
    },
  },
  {
    id: 'balloon',
    n: 6,
    name: 'BALLOON LIFT',
    goal: 'Lift the cargo crate above the sky hook (y < 220) and hold it 3 s.',
    budget: 500,
    hint: 'One balloon lifts one crate. Two balloons lift it faster. Tie on tight.',
    setup(world) {
      flatGround(world);
      addPoint(world, 800, 780, { r: 20, role: 'crate', mass: 3 });
      world.target = { kind: 'line', y: 220, label: 'SKY HOOK — LIFT THE CRATE ABOVE THIS LINE' };
      world.challengeHold = 0;
    },
    evaluate(world, t) {
      const crate = world.points.find((p) => !p.dead && p.role === 'crate');
      if (!crate) return { progress: 0, done: false, score: 0, stars: 0, detail: 'Crate lost' };
      const above = crate.y < 220;
      // Hold time accumulates only while the crate stays above the line;
      // one dip resets it. evaluate() runs once per physics step (60/s).
      world.challengeHold = above ? (world.challengeHold ?? 0) + 1 / 60 : 0;
      const lift = clamp01((GROUND_Y - 40 - crate.y) / 560);
      const progress = clamp01(lift * 0.7 + Math.min(0.3, (world.challengeHold ?? 0) / 10));
      const done = (world.challengeHold ?? 0) >= 3;
      return {
        progress, done, score: Math.round(Math.max(0, GROUND_Y - crate.y)),
        stars: done ? (t < 16 ? 3 : 2) : 0,
        detail: `Crate at ${Math.round(crate.y)} px`,
      };
    },
  },
  {
    id: 'quake',
    n: 7,
    name: 'QUAKE-PROOF',
    goal: 'Build a house that survives a magnitude-7 quake: 80% of it intact.',
    budget: 600,
    hint: 'Triangles and springs ride a quake. Rigid boxes snap. Test, then rebuild.',
    setup(world) {
      flatGround(world);
      world.target = { kind: 'note', label: 'QUAKE HITS AT 3 SECONDS' };
      world.challengeQuaked = false;
    },
    evaluate(world, t) {
      // The quake fires once, three seconds into the test.
      if (t >= 3 && !world.challengeQuaked) {
        world.challengeQuaked = true;
        startQuake(world, 7, 2.5);
      }
      const total = world.sticks.length;
      const alive = world.sticks.filter((s) => !s.dead).length;
      const pct = total ? alive / total : 1;
      const done = t >= 8;
      let stars = 0;
      if (done) stars = pct >= 0.95 ? 3 : pct >= 0.8 ? 2 : pct >= 0.6 ? 1 : 0;
      return {
        progress: done ? 1 : clamp01(t / 8), done, score: Math.round(pct * 100), stars,
        detail: `${Math.round(pct * 100)}% intact`,
      };
    },
  },
  {
    id: 'domino',
    n: 8,
    name: 'DOMINO CASCADE',
    goal: 'Topple all 8 dominoes with a single push. One ball, one shove.',
    budget: 300,
    hint: 'Dominoes are crates on edge. Space them one crate-width apart.',
    setup(world) {
      flatGround(world);
      // Each domino is a little triangle: heavy feet, light top, so it
      // stands on its own until something shoves it, then it topples
      // instead of sliding across the floor.
      world.dominoes = [];
      for (let i = 0; i < 8; i++) {
        const x = 620 + i * 64;
        const footL = addPoint(world, x - 5, GROUND_Y - 4, { role: 'joint', mass: 1.5 });
        const footR = addPoint(world, x + 5, GROUND_Y - 4, { role: 'joint', mass: 1.5 });
        const top = addPoint(world, x, GROUND_Y - 96, { role: 'joint', mass: 2, r: 6 });
        addStick(world, footL, footR, { type: 'beam', material: 'wood' });
        addStick(world, footL, top, { type: 'beam', material: 'wood' });
        addStick(world, footR, top, { type: 'beam', material: 'wood' });
        world.dominoes.push({ baseX: x, top });
      }
      testBall(world);
      world.target = { kind: 'note', label: 'TOPPLE ALL 8 DOMINOES' };
    },
    evaluate(world, t) {
      let fallen = 0;
      for (const d of world.dominoes ?? []) {
        if (Math.abs(d.top.x - d.baseX) > 30) fallen++;
      }
      const progress = clamp01(fallen / 8);
      const done = fallen >= 8 || t >= 20;
      return {
        progress, done, score: fallen,
        stars: fallen >= 8 ? (t < 12 ? 3 : 2) : 0,
        detail: `${fallen}/8 dominoes down`,
      };
    },
  },
];

export function getChallenge(id) {
  return CHALLENGES.find((c) => c.id === id) ?? null;
}

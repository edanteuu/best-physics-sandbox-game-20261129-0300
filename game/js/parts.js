// parts.js — the build parts of Tumbleworks, v2 rewrite.
//
// Every part is built from the engine's points and sticks (physics.js), so
// anything the player builds is one connected, breakable machine. This file
// owns the catalogue (what each part is, what it costs in scrap, which key
// selects it), how a drag or a click turns into points and sticks in the
// world, and the two ready-made setups: the starter rig and the shared
// ground/cliffs. Nothing here touches the DOM — placement is pure world
// math, so the ghost preview and the tests can call the same functions.

import {
  MATERIALS, addPoint, addStick, addStatic, GROUND_Y, WORLD_W,
} from './physics.js';

export const SCRAP_START = 99999; // free sandbox; challenges set their own budget

// tool id -> catalogue entry. `cost` is scrap; `key` is the hotkey; `blurb`
// is the one-line help the HUD shows for the selected tool.
export const PARTS = {
  grab:     { name: 'Grab',       key: 'V', cost: 0,  blurb: 'Drag any joint or body. Hold a build and shake it.' },
  beamWood: { name: 'Wood Beam',  key: '1', cost: 10, blurb: 'Drag between two joints. Light, cheap, snaps under strain.' },
  beamSteel:{ name: 'Steel Beam', key: '2', cost: 26, blurb: 'Drag between two joints. Heavy and strong, but brittle under squash.' },
  rope:     { name: 'Rope',       key: '3', cost: 6,  blurb: 'Drag between two joints. Holds only when pulled tight.' },
  spring:   { name: 'Spring',     key: '4', cost: 14, blurb: 'Drag between two joints. Stretchy — catapults and suspension.' },
  wheel:    { name: 'Wheel',      key: '5', cost: 30, blurb: 'Click to place. Rolls, and drives with A / D or arrow keys.' },
  balloon:  { name: 'Balloon',    key: '6', cost: 22, blurb: 'Click to place. Lifts whatever it is tied to. Leaks after a while.' },
  rocket:   { name: 'Rocket',     key: '7', cost: 40, blurb: 'Click to place, aim with the mouse. Hold W to ignite.' },
  block:    { name: 'Wood Block', key: '8', cost: 24, blurb: 'Click to place a solid 46 px block. Stacks into walls and houses.' },
  glass:    { name: 'Glass Pane', key: '9', cost: 12, blurb: 'Drag between two joints. Beautiful, shatters at a touch.' },
  tnt:      { name: 'TNT Barrel', key: '0', cost: 35, blurb: 'Click to place. Click it again (or press T) to detonate.' },
  ball:     { name: 'Test Ball',  key: 'B', cost: 0,  blurb: 'Click to drop a heavy steel ball — the load test.' },
  crate:    { name: 'Crate',      key: 'C', cost: 0,  blurb: 'Click to drop a wooden crate. Cargo, counterweight, domino.' },
  erase:    { name: 'Erase',      key: 'X', cost: 0,  blurb: 'Click a joint, beam or body to remove it. Refunds nothing.' },
};

export const TOOL_ORDER = [
  'grab', 'beamWood', 'beamSteel', 'rope', 'spring', 'wheel',
  'balloon', 'rocket', 'block', 'glass', 'tnt', 'ball', 'crate', 'erase',
];

// Tools placed by dragging from one joint to another (rather than clicking).
export const DRAG_TOOLS = new Set(['beamWood', 'beamSteel', 'rope', 'spring', 'glass']);

const GRID = 20;        // build grid pitch in px
const SNAP_JOINT = 26;  // how close the cursor must be to snap to a joint
const MIN_DRAG = 18;    // shortest drag that makes a stick

// What stick each drag tool creates.
const DRAG_MATERIAL = {
  beamWood: 'wood', beamSteel: 'steel', rope: 'rope', spring: 'spring', glass: 'glass',
};
const DRAG_TYPE = {
  beamWood: 'beam', beamSteel: 'beam', rope: 'rope', spring: 'spring', glass: 'beam',
};

// Fixed scrap price of each placed body, by role (joints are free; a wood
// block's price lives in its sticks, so it is not listed here).
const BODY_COST = { wheel: 30, balloon: 22, rocket: 40, tnt: 35 };

// ---------------------------------------------------------------------------
// Snapping
// ---------------------------------------------------------------------------

// Snap a build point: prefer an existing joint, then a level anchor, then
// the grid — unless `free` (Shift held) asks for the raw cursor position.
export function snapPoint(world, x, y, free = false) {
  let best = null, bestD = SNAP_JOINT;
  for (const p of world.points) {
    if (p.dead || p.role !== 'joint' || p.fixed) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) { bestD = d; best = p; }
  }
  if (best) return { point: best, x: best.x, y: best.y, snapped: 'joint' };
  for (const a of world.anchors) {
    const d = Math.hypot(a.x - x, a.y - y);
    if (d < bestD) {
      bestD = d;
      return { anchor: a, x: a.x, y: a.y, snapped: 'anchor' };
    }
  }
  if (free) return { x, y, snapped: null };
  return { x: Math.round(x / GRID) * GRID, y: Math.round(y / GRID) * GRID, snapped: 'grid' };
}

// The joint a drag endpoint lands on: reuse a snapped joint, pin a fixed
// joint onto a snapped anchor, or create a fresh joint on the grid.
function jointAt(world, x, y) {
  const s = snapPoint(world, x, y);
  if (s.point) return s.point;
  if (s.anchor) {
    const p = addPoint(world, s.x, s.y, { fixed: true, role: 'joint' });
    p.anchorId = s.anchor.id;
    return p;
  }
  return addPoint(world, s.x, s.y, { role: 'joint' });
}

// ---------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------

// Create the part a drag tool makes between two world positions. Returns the
// new stick, or null when the drag is too short, lands on one joint, or
// would duplicate an existing stick between the same pair.
export function placeDragPart(world, tool, x1, y1, x2, y2) {
  if (Math.hypot(x2 - x1, y2 - y1) < MIN_DRAG) return null;
  const a = jointAt(world, x1, y1);
  const b = jointAt(world, x2, y2);
  if (a === b) return null;
  for (const s of world.sticks) {
    if (!s.dead && ((s.a === a && s.b === b) || (s.a === b && s.b === a))) return null;
  }
  return addStick(world, a, b, { type: DRAG_TYPE[tool], material: DRAG_MATERIAL[tool] });
}

// Click-to-place parts. `angle` aims the rocket (default straight up).
// Returns the created point (for a block, its first corner joint), or null
// for an unknown tool.
export function placeClickPart(world, tool, x, y, angle = -Math.PI / 2) {
  if (tool === 'wheel') {
    return addPoint(world, x, y, { r: 18, role: 'wheel', mass: 2.2 });
  }
  if (tool === 'balloon') {
    return addPoint(world, x, y, { r: 16, role: 'balloon', mass: 0.4 });
  }
  if (tool === 'rocket') {
    return addPoint(world, x, y, { r: 13, role: 'rocket', mass: 1.6, angle, fuel: 3 });
  }
  if (tool === 'block') {
    // A solid block is four corner joints with edge sticks plus both
    // diagonals, so it holds its square shape under load.
    const s = 23;
    const corners = [
      addPoint(world, x - s, y - s, { role: 'joint', mass: 0.8 }),
      addPoint(world, x + s, y - s, { role: 'joint', mass: 0.8 }),
      addPoint(world, x + s, y + s, { role: 'joint', mass: 0.8 }),
      addPoint(world, x - s, y + s, { role: 'joint', mass: 0.8 }),
    ];
    const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [0, 2], [1, 3]];
    for (const [i, j] of edges) {
      addStick(world, corners[i], corners[j], { type: 'beam', material: 'wood' });
    }
    return corners[0];
  }
  if (tool === 'tnt') {
    return addPoint(world, x, y, { r: 16, role: 'tnt', mass: 1.4 });
  }
  if (tool === 'ball') {
    return addPoint(world, x, y, { r: 17, role: 'ball', mass: 6 });
  }
  if (tool === 'crate') {
    return addPoint(world, x, y, { r: 20, role: 'crate', mass: 3 });
  }
  return null;
}

// Tie a placed body (wheel, balloon, rocket) to the nearest joint with a
// short stick, so it becomes part of the build instead of a loose toy.
// Balloons hang from rope; anything else is bolted on with a steel beam.
export function tieToNearestJoint(world, body, maxDist = 90) {
  let best = null, bestD = maxDist;
  for (const p of world.points) {
    if (p.dead || p === body || p.role !== 'joint' || p.fixed) continue;
    const d = Math.hypot(p.x - body.x, p.y - body.y);
    if (d < bestD) { bestD = d; best = p; }
  }
  if (!best) return null;
  const mat = body.role === 'balloon' ? 'rope' : 'steel';
  return addStick(world, body, best, {
    type: mat === 'rope' ? 'rope' : 'beam', material: mat,
  });
}

// ---------------------------------------------------------------------------
// Cost
// ---------------------------------------------------------------------------

// Scrap cost of everything currently built. Sticks cost by material and by
// length (one material unit per started 60 px); bodies cost their catalogue
// price. Joints, statics, test balls and crates are free.
export function buildCost(world) {
  let cost = 0;
  for (const s of world.sticks) {
    if (s.dead) continue;
    const mat = MATERIALS[s.material];
    cost += (mat?.cost ?? 1) * Math.max(1, Math.round(s.rest / 60));
  }
  for (const p of world.points) {
    if (p.dead || p.role === 'joint') continue;
    cost += BODY_COST[p.role] ?? 0;
  }
  return cost;
}

// ---------------------------------------------------------------------------
// Save / share: a build is just its points and sticks, as JSON
// ---------------------------------------------------------------------------

export function serializeBuild(world) {
  const ids = new Map();
  const points = [];
  for (const p of world.points) {
    if (p.dead) continue;
    ids.set(p.id, points.length);
    points.push({
      x: Math.round(p.x), y: Math.round(p.y), fixed: p.fixed, r: p.r,
      role: p.role, angle: p.angle, fuel: p.fuel,
    });
  }
  const sticks = [];
  for (const s of world.sticks) {
    if (s.dead || !ids.has(s.a.id) || !ids.has(s.b.id)) continue;
    sticks.push({ a: ids.get(s.a.id), b: ids.get(s.b.id), type: s.type, material: s.material });
  }
  return { v: 1, points, sticks };
}

export function deserializeBuild(world, data) {
  if (!data || data.v !== 1 || !Array.isArray(data.points)) return 0;
  const pts = data.points.map((q) => addPoint(world, q.x, q.y, {
    fixed: q.fixed, r: q.r ?? 0, role: q.role ?? 'joint',
    angle: q.angle ?? 0, fuel: q.fuel ?? 0,
  }));
  let n = 0;
  for (const s of data.sticks ?? []) {
    const a = pts[s.a], b = pts[s.b];
    if (a && b && a !== b) {
      addStick(world, a, b, { type: s.type, material: s.material });
      n++;
    }
  }
  return n;
}

// ---------------------------------------------------------------------------
// Ready-made setups
// ---------------------------------------------------------------------------

// A small starter rig so the sandbox is never an empty field on first paint:
// a wooden tower, a two-wheel cart and a balloon, already built.
export function loadStarterRig(world) {
  const j = (x, y) => addPoint(world, x, y, { role: 'joint' });
  // Tower, left side: four storeys of cross-braced squares, steel on top.
  const t = [];
  for (let row = 0; row < 4; row++) {
    t.push([j(300, 780 - row * 62), j(370, 780 - row * 62)]);
  }
  for (let row = 0; row < 4; row++) {
    const [a, b] = t[row];
    if (row > 0) {
      addStick(world, t[row - 1][0], a, { type: 'beam', material: 'wood' });
      addStick(world, t[row - 1][1], b, { type: 'beam', material: 'wood' });
      addStick(world, t[row - 1][0], b, { type: 'beam', material: 'wood' });
      addStick(world, t[row - 1][1], a, { type: 'beam', material: 'wood' });
    }
    addStick(world, a, b, { type: 'beam', material: 'wood' });
  }
  addStick(world, t[3][0], t[3][1], { type: 'beam', material: 'steel' });
  // Cart with two wheels, middle: a steel axle, wheel struts, one spring.
  const c1 = j(760, 740), c2 = j(850, 740);
  addStick(world, c1, c2, { type: 'beam', material: 'steel' });
  const w1 = addPoint(world, 755, 782, { r: 18, role: 'wheel', mass: 2.2 });
  const w2 = addPoint(world, 855, 782, { r: 18, role: 'wheel', mass: 2.2 });
  addStick(world, c1, w1, { type: 'beam', material: 'steel' });
  addStick(world, c2, w2, { type: 'beam', material: 'steel' });
  addStick(world, c1, w2, { type: 'spring', material: 'spring' });
  // Balloon tied to the cart by a rope.
  const bal = addPoint(world, 805, 640, { r: 16, role: 'balloon', mass: 0.4 });
  addStick(world, bal, c1, { type: 'rope', material: 'rope' });
  // A test ball resting on the tower's roof.
  addPoint(world, 335, 500, { r: 17, role: 'ball', mass: 6 });
  return { tower: t, cart: [c1, c2], wheels: [w1, w2] };
}

// Flat ground plus the two cliffs every level shares.
export function baseStatics(world) {
  addStatic(world, 0, GROUND_Y, WORLD_W, GROUND_Y, 'ground', 0);
}

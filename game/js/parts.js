// TUMBLEWORKS — parts catalogue (game/js/parts.js)
//
// The twelve build parts of the Tumbleworks sandbox, written fresh for the
// v3 entry. Every part is built through the TumblePhysics world API only:
// joints are plain points, beams/ropes/springs are sticks, and blocks,
// wheels, balloons, rockets, TNT, balls and crates are single bodies.
// A part's `group` (a unique 'p' + counter string) tags everything it
// creates, so the erase tool can remove a whole part with one
// world.removeGroup() call.
//
// Cost model (scrap): beams, rope and spring charge per 100 px of length
// (wood 6, steel 14, rope 4, spring 9), with a minimum charge of one
// 100 px unit, rounded up to whole scrap. Everything else is a flat fee.
//
// No window/document references: this file also loads in Node via the
// module.exports guard at the bottom.

var TumbleParts = (function () {
  'use strict';

  var GRID = 20;
  var JOINT_SNAP = 16;
  var WORLD_W = 1600;
  var WORLD_H = 900;

  // Length-priced parts carry their per-100px rate in `cost`; the rest
  // carry their flat fee.
  var PARTS = [
    { id: 'wood-beam',  name: 'Wood Beam',  cost: 6,  desc: 'Cheap structural beam. Snaps under heavy strain.', color: '#b07a3a' },
    { id: 'steel-beam', name: 'Steel Beam', cost: 14, desc: 'Strong beam — holds far more strain than wood.', color: '#8fa3b8' },
    { id: 'rope',       name: 'Rope',       cost: 4,  desc: 'Pulls only, goes slack when pushed. Great for hanging loads.', color: '#d8c690' },
    { id: 'spring',     name: 'Spring',     cost: 9,  desc: 'Stretchy connector. Stores energy — the heart of any catapult.', color: '#f2c14e' },
    { id: 'wheel',      name: 'Wheel',      cost: 25, desc: 'Motorised wheel. Bolt it to a chassis and drive.', color: '#3a3f44' },
    { id: 'balloon',    name: 'Balloon',    cost: 18, desc: 'Lifts whatever you rope it to. Mind the wind.', color: '#e2574c' },
    { id: 'rocket',     name: 'Rocket',     cost: 28, desc: 'Four seconds of thrust. Point it somewhere useful.', color: '#d8dee6' },
    { id: 'wood-block', name: 'Wood Block', cost: 20, desc: 'Solid 70x46 block. Stack it, stand on it, drop it.', color: '#a9713a' },
    { id: 'glass-pane', name: 'Glass Pane', cost: 14, desc: 'Wide, flat and fragile. Shatters at the slightest strain.', color: '#bfe3ea' },
    { id: 'tnt',        name: 'TNT Barrel', cost: 22, desc: 'Explodes on Test. Chain several for a bigger bang.', color: '#c0392b' },
    { id: 'test-ball',  name: 'Test Ball',  cost: 5,  desc: 'A plain ball for testing bridges, ramps and drops.', color: '#e8e8e8' },
    { id: 'crate',      name: 'Crate',      cost: 15, desc: 'Heavy 56x56 crate. Lift it, push it, drop it on things.', color: '#9c6b30' }
  ];

  var LENGTH_PARTS = { 'wood-beam': true, 'steel-beam': true, 'rope': true, 'spring': true };

  var partCounter = 0;

  function defById(type) {
    for (var i = 0; i < PARTS.length; i++) {
      if (PARTS[i].id === type) return PARTS[i];
    }
    return null;
  }

  function nextGroup() {
    partCounter += 1;
    return 'p' + partCounter;
  }

  function inBounds(x, y) {
    return x >= 0 && x <= WORLD_W && y >= 0 && y <= WORLD_H;
  }

  // Scrap cost of a part. Length parts charge rate * max(1, length/100),
  // rounded up to whole scrap; everything else is its flat fee.
  function partCost(type, x0, y0, x1, y1) {
    var def = defById(type);
    if (!def) return 0;
    if (LENGTH_PARTS[type]) {
      var len = Math.hypot((x1 || 0) - (x0 || 0), (y1 || 0) - (y0 || 0));
      return Math.ceil(def.cost * Math.max(1, len / 100));
    }
    return def.cost;
  }

  // Find or make the joint at (x, y): reuse an existing point within
  // JOINT_SNAP so beams snap together, otherwise create a fresh joint.
  function jointAt(world, x, y, group) {
    var p = null;
    if (world.pointNear) p = world.pointNear(x, y, JOINT_SNAP);
    if (p) return p;
    return world.addPoint(x, y, { radius: 4, kind: 'joint', group: group });
  }

  // Beams, rope and spring: two endpoint joints joined by one stick.
  function buildBeam(world, type, x0, y0, x1, y1, group) {
    var len = Math.hypot(x1 - x0, y1 - y0);
    if (!(len > 1)) return null;
    var a = jointAt(world, x0, y0, group);
    var b = jointAt(world, x1, y1, group);
    if (!a || !b || a === b) return null;
    var kind = 'beam';
    var material = 'wood';
    if (type === 'steel-beam') material = 'steel';
    else if (type === 'rope') { kind = 'rope'; material = 'rope'; }
    else if (type === 'spring') { kind = 'spring'; material = 'spring'; }
    var stick = world.addStick(a, b, { kind: kind, material: material, group: group });
    if (!stick) return null;
    return { points: [a.id, b.id], sticks: [stick.id], bodies: [] };
  }

  // Single-body parts: wheel, balloon, rocket, blocks, TNT, ball, crate.
  function buildBody(world, type, x0, y0, group) {
    var body = null;
    if (type === 'wheel') {
      body = world.addBall(x0, y0, 26, { kind: 'wheel', group: group, motor: true, friction: 0.25 });
    } else if (type === 'balloon') {
      body = world.addBall(x0, y0, 18, { kind: 'balloon', group: group, lift: 1500 });
    } else if (type === 'rocket') {
      body = world.addBall(x0, y0, 16, { kind: 'rocket', group: group, thrust: 2600, fuel: 4 });
    } else if (type === 'wood-block') {
      body = world.addRect(x0, y0, 70, 46, { kind: 'block', group: group, material: 'wood', mass: 1 });
    } else if (type === 'glass-pane') {
      body = world.addRect(x0, y0, 90, 14, { kind: 'glass', group: group, material: 'glass', mass: 1 });
    } else if (type === 'tnt') {
      body = world.addBall(x0, y0, 18, { kind: 'tnt', group: group, tnt: true });
    } else if (type === 'test-ball') {
      body = world.addBall(x0, y0, 14, { kind: 'ball', group: group, friction: 0.3 });
    } else if (type === 'crate') {
      body = world.addRect(x0, y0, 56, 56, { kind: 'crate', group: group, material: 'wood', mass: 2 });
    }
    if (!body) return null;
    var pointIds = [];
    var stickIds = [];
    var i;
    if (body.points) for (i = 0; i < body.points.length; i++) pointIds.push(body.points[i].id);
    if (body.sticks) for (i = 0; i < body.sticks.length; i++) stickIds.push(body.sticks[i].id);
    return { points: pointIds, sticks: stickIds, bodies: [body.id] };
  }

  // Build one part in the world. Returns a record describing everything
  // it created, or null when the part is invalid (unknown type, zero
  // length beam, or placed outside the world bounds).
  function buildPart(world, type, x0, y0, x1, y1) {
    if (!world || !defById(type)) return null;
    if (!isFinite(x0) || !isFinite(y0)) return null;
    var group = nextGroup();
    var built = null;
    if (LENGTH_PARTS[type]) {
      if (!isFinite(x1) || !isFinite(y1)) return null;
      if (!inBounds(x0, y0) || !inBounds(x1, y1)) return null;
      built = buildBeam(world, type, x0, y0, x1, y1, group);
    } else {
      if (!inBounds(x0, y0)) return null;
      built = buildBody(world, type, x0, y0, group);
    }
    if (!built) return null;
    return {
      type: type,
      x0: x0, y0: y0, x1: x1, y1: y1,
      group: group,
      points: built.points,
      sticks: built.sticks,
      bodies: built.bodies,
      cost: partCost(type, x0, y0, x1, y1)
    };
  }

  // Erase a part: everything it created shares its group, so one call
  // removes the whole part.
  function removePart(world, record) {
    if (!world || !record || !record.group) return false;
    if (world.removeGroup) {
      world.removeGroup(record.group);
      return true;
    }
    return false;
  }

  return {
    GRID: GRID,
    JOINT_SNAP: JOINT_SNAP,
    PARTS: PARTS,
    partCost: partCost,
    buildPart: buildPart,
    removePart: removePart
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TumbleParts;
}

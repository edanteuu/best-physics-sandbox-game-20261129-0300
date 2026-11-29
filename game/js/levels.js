// TUMBLEWORKS — challenge levels (game/js/levels.js)
//
// The eight judged challenges plus the Free Sandbox, written fresh for the
// v3 entry. Each challenge is built from the TumblePhysics world API only.
//
// How a challenge works:
//   - createChallenge(id) returns { id, name, short, desc, budget, hint,
//     setup(world), judge(world, dt), test(world), reset() }.
//   - setup(world) runs once when the challenge is selected. It always
//     starts by clearing the previous level scene (world.removeGroup('level')
//     + world.resetGround()), then builds this level's static scene with
//     group 'level' and snapshots which points/sticks belong to the level,
//     so judging can tell player-built things apart from level things
//     without depending on how the engine propagates `group` onto sticks.
//   - judge(world, dt) runs every frame and returns
//     { stars: 0..3, progress: 0..1, detail: string, done: boolean }.
//     Judges track their best values over time, are robust to the player
//     doing nothing (0 stars, no crash), and set done once the run's
//     outcome is settled.
//   - test(world) runs when the player presses Test: it fires the
//     challenge's one-off action (release a ball, start the motors,
//     detonate TNT, start a quake, shove a domino).
//   - reset() clears the judge's closure state.
//
// No window/document references: this file also loads in Node via the
// module.exports guard at the bottom.

var TumbleLevels = (function () {
  'use strict';

  var DT = 1 / 60;
  var GROUND_Y = 760;
  var RAVINE_X0 = 620;
  var RAVINE_X1 = 980;

  var CHALLENGES = [
    { id: 'span', name: 'First Span', short: 'Bridge the ravine',
      desc: 'Build a bridge across the ravine and roll the test ball over it. The ball must cross without falling in — and the bridge must still be standing afterwards.',
      budget: 260, hint: 'Triangulate! A flat beam sags — add a top chord and diagonals.' },
    { id: 'tower', name: 'Sky Tower', short: 'Build the tallest tower',
      desc: 'Build the tallest free-standing tower you can. Around 520 px tall earns three stars.',
      budget: 300, hint: 'Cross-brace every level, or it will sway and fold.' },
    { id: 'rover', name: 'Rover Run', short: 'Drive as far as you can',
      desc: 'Build a wheeled vehicle and drive it. A good rover covers about 1,500 px.',
      budget: 320, hint: 'Bolt the wheels to a stiff chassis with short struts.' },
    { id: 'catapult', name: 'Catapult Strike', short: 'Launch the ball into the zone',
      desc: 'Fling the test ball into the target zone, roughly x 1120–1420. Dead centre earns three stars. The range provides a pivot mount and two anchor bolts — build your lever on the mount and your springs to the bolts.',
      budget: 280, hint: 'Build a lever on the pivot mount, cock the arm back against a spring, then let go.' },
    { id: 'wrecking', name: 'Wrecking Crew', short: 'Flatten the target tower',
      desc: 'Destroy as much of the target tower as you can. One well-placed TNT takes about 65% of it.',
      budget: 200, hint: 'One TNT at the base does most of the work.' },
    { id: 'balloon', name: 'Balloon Lift', short: 'Lift the crate sky-high',
      desc: 'Lift the heavy crate with balloons. The higher it floats, the more stars.',
      budget: 260, hint: 'Rope a balloon to every corner of the crate.' },
    { id: 'quake', name: 'Quake-Proof', short: 'Survive the quake intact',
      desc: 'Build a structure, then press Test Quake. Keep 100% of your sticks unbroken for three stars.',
      budget: 300, hint: 'Low and triangulated beats tall and proud.' },
    { id: 'domino', name: 'Domino Cascade', short: 'Topple all 8 dominoes',
      desc: 'Knock the first domino and watch the chain fall. All eight down earns three stars.',
      budget: 160, hint: 'A firm shove on the first domino is all it takes.' },
    { id: 'sandbox', name: 'Free Sandbox', short: 'Build anything',
      desc: 'No budget pressure, no judging — just build, break and play.',
      budget: 9999, hint: 'Try the wildest machine you can imagine.' }
  ];

  // ---------------------------------------------------------------- helpers

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function findDef(id) {
    for (var i = 0; i < CHALLENGES.length; i++) {
      if (CHALLENGES[i].id === id) return CHALLENGES[i];
    }
    return null;
  }

  function speedOf(p, dt) {
    var d = dt || DT;
    if (!d) d = DT;
    return Math.hypot((p.x - p.px) / d, (p.y - p.py) / d);
  }

  // A stick endpoint may be a point object or a point id, depending on
  // the engine build; resolve either way.
  function resolvePoint(world, ref) {
    if (!ref) return null;
    if (typeof ref === 'object') return ref;
    if (typeof ref === 'number' && world.points) {
      for (var i = 0; i < world.points.length; i++) {
        if (world.points[i].id === ref) return world.points[i];
      }
    }
    return null;
  }

  function stickEnds(world, s) {
    if (!s) return [null, null];
    return [resolvePoint(world, s.a), resolvePoint(world, s.b)];
  }

  // A stick is intact when it is neither flagged broken nor gone from
  // the world's stick list (engines report breakage either way).
  function stickAlive(world, s) {
    if (!s) return false;
    if (s.broken) return false;
    if (world.sticks && world.sticks.indexOf(s) === -1) return false;
    return true;
  }

  function isPlayerGroup(g) { return !!g && g !== 'level'; }

  // Player-built points/sticks are the ones that did not exist when the
  // level scene was set up. Falls back to the group tag when no snapshot
  // was taken (e.g. judge called before setup).
  function playerSticks(world, S) {
    if (S && S.levelSticks) {
      return world.sticks.filter(function (s) { return S.levelSticks.indexOf(s) === -1; });
    }
    return world.sticks.filter(function (s) { return isPlayerGroup(s.group); });
  }

  function playerPoints(world, S) {
    if (S && S.levelPoints) {
      return world.points.filter(function (p) { return S.levelPoints.indexOf(p) === -1; });
    }
    return world.points.filter(function (p) { return isPlayerGroup(p.group); });
  }

  function clearLevel(world) {
    if (world.removeGroup) world.removeGroup('level');
    if (world.resetGround) world.resetGround();
  }

  // Snapshot the level scene right after setup built it.
  function snapshotLevel(S, world) {
    S.levelSticks = world.sticks.slice();
    S.levelPoints = world.points.slice();
  }

  function makeChallenge(def, setup, judge, test, reset) {
    return {
      id: def.id, name: def.name, short: def.short, desc: def.desc,
      budget: def.budget, hint: def.hint,
      setup: setup, judge: judge, test: test, reset: reset
    };
  }

  function result(stars, progress, detail, done) {
    return { stars: stars, progress: clamp(progress, 0, 1), detail: detail, done: !!done };
  }

  // Fraction of the ravine [620, 980] covered by player stick spans.
  function gapCoverage(world, S) {
    var sticks = playerSticks(world, S);
    var ivs = [];
    for (var i = 0; i < sticks.length; i++) {
      var ends = stickEnds(world, sticks[i]);
      if (!ends[0] || !ends[1]) continue;
      var a = Math.min(ends[0].x, ends[1].x);
      var b = Math.max(ends[0].x, ends[1].x);
      if (b < RAVINE_X0 || a > RAVINE_X1) continue;
      ivs.push([Math.max(a, RAVINE_X0), Math.min(b, RAVINE_X1)]);
    }
    if (!ivs.length) return 0;
    ivs.sort(function (u, v) { return u[0] - v[0]; });
    var covered = 0;
    var cur0 = ivs[0][0];
    var cur1 = ivs[0][1];
    for (var j = 1; j < ivs.length; j++) {
      if (ivs[j][0] <= cur1 + 40) {
        if (ivs[j][1] > cur1) cur1 = ivs[j][1];
      } else {
        covered += cur1 - cur0;
        cur0 = ivs[j][0];
        cur1 = ivs[j][1];
      }
    }
    covered += cur1 - cur0;
    return clamp(covered / (RAVINE_X1 - RAVINE_X0), 0, 1);
  }

  // ------------------------------------------------------------ 1. First Span
  // 3 stars: the ball crosses from x < 620 to x > 980 while staying above
  // the ravine, with >= 85% of the bridge sticks still intact.
  // 2 stars: the ball crosses but the bridge took damage, or it ends up
  // resting on the bridge deck without falling in.
  // 1 star: a bridge spans the whole gap.
  function buildSpan(def) {
    var S = null;
    function resetState() {
      S = { ball: null, tested: false, testT: 0, time: 0, crossed: false,
        fell: false, onDeck: false, baseline: null, maxStars: 0,
        levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      S.ball = world.addBall(560, 700, 14, { kind: 'ball', group: 'level', friction: 0.3 });
      snapshotLevel(S, world);
    }

    function test(world) {
      var p = S.ball && S.ball.points && S.ball.points[0];
      if (p) { p.px = p.x - 350 * DT; p.py = p.y; }
      S.tested = true;
      S.testT = S.time;
      S.baseline = playerSticks(world, S).slice();
    }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var p = S.ball && S.ball.points && S.ball.points[0];
      var cov = gapCoverage(world, S);
      if (p) {
        if (!S.fell && p.x > RAVINE_X0 && p.x < RAVINE_X1 && p.y > GROUND_Y + 5) S.fell = true;
        if (!S.fell && p.x > RAVINE_X1) S.crossed = true;
        if (!S.fell && !S.crossed && p.x > RAVINE_X0 && p.x < RAVINE_X1 &&
            p.y < GROUND_Y + 5 && speedOf(p, dt) < 30) S.onDeck = true;
      }
      var intact = 1;
      if (S.baseline && S.baseline.length > 0) {
        var alive = 0;
        for (var i = 0; i < S.baseline.length; i++) {
          if (stickAlive(world, S.baseline[i])) alive++;
        }
        intact = alive / S.baseline.length;
      }
      var stars = 0;
      var detail = '';
      if (S.crossed && intact >= 0.85) {
        stars = 3;
        detail = 'Ball crossed — bridge held (' + Math.round(intact * 100) + '% intact).';
      } else if (S.crossed) {
        stars = 2;
        detail = 'Ball crossed, but the bridge took damage (' + Math.round(intact * 100) + '% intact).';
      } else if (S.onDeck) {
        stars = 2;
        detail = 'Ball is resting on your bridge deck.';
      } else if (S.fell) {
        stars = 0;
        detail = 'The ball fell into the ravine.';
      } else if (cov >= 1) {
        stars = 1;
        detail = 'Bridge spans the gap — press Test to roll the ball.';
      } else if (cov > 0) {
        stars = 0;
        detail = 'Bridge covers ' + Math.round(cov * 100) + '% of the gap.';
      } else {
        stars = 0;
        detail = 'Build a bridge across the ravine.';
      }
      // Crossing is a momentary event: once earned, stars stick.
      if (stars > S.maxStars) S.maxStars = stars;
      stars = S.maxStars;
      var progress;
      if (S.crossed) progress = 1;
      else if (S.fell) progress = 0.25;
      else if (cov >= 1 && p) progress = 0.5 + 0.4 * clamp((p.x - 560) / 420, 0, 1);
      else progress = cov * 0.5;
      var done = stars >= 3 || (S.tested && (S.fell || S.time - S.testT > 8));
      return result(stars, progress, detail, done);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // ------------------------------------------------------------- 2. Sky Tower
  // Height = ground line minus the highest nearly-still player point.
  // Stars at >= 280 / >= 400 / >= 520 px.
  function buildTower(def) {
    var S = null;
    function resetState() {
      S = { time: 0, best: 0, levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      snapshotLevel(S, world);
    }

    function test(world) { /* judged continuously; nothing to fire */ }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var pts = playerPoints(world, S);
      var best = 0;
      for (var i = 0; i < pts.length; i++) {
        if (speedOf(pts[i], dt) < 40) {
          var h = GROUND_Y - pts[i].y;
          if (h > best) best = h;
        }
      }
      if (best > S.best) S.best = best;
      var stars = S.best >= 520 ? 3 : S.best >= 400 ? 2 : S.best >= 280 ? 1 : 0;
      var detail = 'Tower height: ' + Math.round(S.best) + ' px' +
        (stars >= 3 ? ' — three stars!' :
         stars === 2 ? ' — 520 px for three stars.' :
         stars === 1 ? ' — 400 px for two stars.' :
         ' — 280 px for one star.');
      return result(stars, S.best / 520, detail, stars >= 3);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // -------------------------------------------------------------- 3. Rover Run
  // Setup bridges the ravine with a flat test-track segment (this challenge
  // only — every other setup() calls resetGround() first, so it never leaks).
  // Stars by the furthest distance any wheel point travels from its start:
  // >= 500 / >= 1000 / >= 1400 px.
  function buildRover(def) {
    var S = null;
    function resetState() {
      S = { time: 0, testT: 0, tested: false, starts: {}, best: 0,
        levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      world.ground.push({ x0: RAVINE_X0, x1: RAVINE_X1, y: GROUND_Y });
      snapshotLevel(S, world);
    }

    function test(world) {
      world.motorsOn = true;
      S.tested = true;
      S.testT = S.time;
    }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var pts = world.points;
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        if (p.kind !== 'wheel') continue;
        if (!(p.id in S.starts)) S.starts[p.id] = p.x;
        var d = p.x - S.starts[p.id];
        if (d > S.best) S.best = d;
      }
      var stars = S.best >= 1400 ? 3 : S.best >= 1000 ? 2 : S.best >= 500 ? 1 : 0;
      var detail = S.tested
        ? 'Rover distance: ' + Math.round(S.best) + ' px' + (stars >= 3 ? ' — three stars!' : ' — 1,400 px for three stars.')
        : 'Build a wheeled vehicle, then press Test to drive.';
      var done = stars >= 3 || (S.tested && S.time - S.testT > 12);
      return result(stars, S.best / 1400, detail, done);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // --------------------------------------------------------- 4. Catapult Strike
  // The ball starts at (300, 700). Its FIRST ground contact after it has
  // been airborne decides the stars: [1050, 1490] -> 1, [1120, 1420] -> 2,
  // [1180, 1360] -> 3. test() does nothing special — the player launches
  // with a grab-built catapult.
  function buildCatapult(def) {
    var S = null;
    function resetState() {
      S = { ball: null, time: 0, airborne: false, landed: false, landingX: 0,
        levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      // The ball spawns above the catapult's cup (the arm tip sits near
      // x 280–300 at about y 640), so a sensible arm catches it instead
      // of the ball rolling away under the lever.
      S.ball = world.addBall(300, 600, 14, { kind: 'ball', group: 'level', friction: 0.3 });
      // The range provides a fixed pivot mount and two fixed anchor
      // bolts. A lever pinned only by loose joints cannot hold a ball:
      // the pivot creeps under the ball's weight, the arm swings away
      // and the ball falls through. A fixed mount makes the challenge
      // winnable with a sensible build, for the player as well as here.
      // The mount sits LEFT of the ball (x 200): the cup arm reaches
      // right to the ball and the throw arm reaches left, so cocking
      // the throw arm up whips the cup up-RIGHT, toward the target
      // zone. (A mount right of the ball would fling it up-left,
      // away from the target.)
      world.addPoint(200, 580, { fixed: true, radius: 6, kind: 'joint', group: 'level' });
      world.addPoint(150, 760, { fixed: true, radius: 6, kind: 'joint', group: 'level' });
      world.addPoint(130, 760, { fixed: true, radius: 6, kind: 'joint', group: 'level' });
      snapshotLevel(S, world);
    }

    function test(world) { /* the player launches with their catapult */ }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var p = S.ball && S.ball.points && S.ball.points[0];
      var stars = 0;
      var detail = 'Build a catapult and launch the ball.';
      var progress = 0;
      if (p) {
        // Airborne means genuinely launched: the ball sits in the cup
        // around y 620 and drops to ~690 while cocked, so it must rise
        // above y 550 to count as a launch.
        if (!S.airborne && p.y < 550) S.airborne = true;
        if (S.airborne && !S.landed && p.y >= 740) {
          S.landed = true;
          S.landingX = p.x;
        }
        if (S.landed) {
          var x = S.landingX;
          stars = (x >= 1180 && x <= 1360) ? 3 : (x >= 1120 && x <= 1420) ? 2 : (x >= 1050 && x <= 1490) ? 1 : 0;
          detail = 'Ball landed at x ' + Math.round(x) +
            (stars >= 3 ? ' — dead centre, three stars!' :
             stars === 2 ? ' — inside the zone.' :
             stars === 1 ? ' — just inside the outer zone.' :
             ' — outside the target zone.');
          progress = stars / 3;
        } else if (S.airborne) {
          progress = 0.6;
          detail = 'Ball is flying!';
        } else {
          progress = clamp((p.x - 300) / 900, 0, 0.4);
        }
      }
      return result(stars, progress, detail, S.landed);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // ---------------------------------------------------------- 5. Wrecking Crew
  // Target tower at x ~1250: three stacked wood blocks + a glass roof.
  // Stars by the fraction of tower points displaced > 50 px from their
  // start, or whose sticks broke: >= 0.40 / >= 0.65 / >= 0.90.
  // test() detonates every player TNT barrel.
  function buildWrecking(def) {
    var S = null;
    function resetState() {
      S = { towerPoints: [], time: 0, testT: 0, tested: false, frac: 0,
        levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      var bodies = [
        world.addRect(1250, 714, 70, 46, { kind: 'block', group: 'level', material: 'wood', mass: 1 }),
        world.addRect(1250, 668, 70, 46, { kind: 'block', group: 'level', material: 'wood', mass: 1 }),
        world.addRect(1250, 622, 70, 46, { kind: 'block', group: 'level', material: 'wood', mass: 1 }),
        world.addRect(1250, 608, 90, 14, { kind: 'glass', group: 'level', material: 'glass', mass: 1 })
      ];
      var towerSticks = [];
      var b, i, j;
      for (b = 0; b < bodies.length; b++) {
        var body = bodies[b];
        if (body.points) {
          for (i = 0; i < body.points.length; i++) {
            S.towerPoints.push({ p: body.points[i], x: body.points[i].x, y: body.points[i].y, sticks: [] });
          }
        }
        if (body.sticks) {
          for (i = 0; i < body.sticks.length; i++) towerSticks.push(body.sticks[i]);
        }
      }
      // Link each tower stick to the tower points it touches, so a broken
      // stick counts against its points even if they barely moved.
      for (i = 0; i < towerSticks.length; i++) {
        var ends = stickEnds(world, towerSticks[i]);
        for (j = 0; j < S.towerPoints.length; j++) {
          if (S.towerPoints[j].p === ends[0] || S.towerPoints[j].p === ends[1]) {
            S.towerPoints[j].sticks.push(towerSticks[i]);
          }
        }
      }
      snapshotLevel(S, world);
    }

    function test(world) {
      S.tested = true;
      S.testT = S.time;
      var tnts = world.points.filter(function (p) { return p.kind === 'tnt' && p.group !== 'level'; });
      for (var i = 0; i < tnts.length; i++) {
        world.explode(tnts[i].x, tnts[i].y, 220, 1200);
      }
    }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var total = S.towerPoints.length;
      var hit = 0;
      for (var i = 0; i < total; i++) {
        var tp = S.towerPoints[i];
        var moved = Math.hypot(tp.p.x - tp.x, tp.p.y - tp.y) > 50;
        var broken = false;
        for (var k = 0; k < tp.sticks.length; k++) {
          if (!stickAlive(world, tp.sticks[k])) { broken = true; break; }
        }
        if (moved || broken) hit++;
      }
      S.frac = total ? hit / total : 0;
      var stars = S.frac >= 0.90 ? 3 : S.frac >= 0.65 ? 2 : S.frac >= 0.40 ? 1 : 0;
      var detail = S.tested
        ? 'Tower destroyed: ' + Math.round(S.frac * 100) + '%' + (stars >= 3 ? ' — flattened!' : '')
        : 'Build your wrecker, then press Test to detonate.';
      var done = stars >= 3 || (S.tested && S.time - S.testT > 6);
      return result(stars, S.frac, detail, done);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // ------------------------------------------------------------ 6. Balloon Lift
  // A crate (the load) spawns at (400, 700). Stars by the highest the
  // crate centre ever floats: y < 580 -> 1, y < 480 -> 2, y < 380 -> 3.
  function buildBalloon(def) {
    var S = null;
    function resetState() {
      S = { crate: null, time: 0, best: 700, levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      S.crate = world.addRect(400, 700, 56, 56, { kind: 'crate', group: 'level', material: 'wood', mass: 2 });
      snapshotLevel(S, world);
    }

    function test(world) { /* judged continuously; nothing to fire */ }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var c = S.crate && world.bodyCenter ? world.bodyCenter(S.crate) : null;
      if (c && c.y < S.best) S.best = c.y;
      var stars = S.best < 380 ? 3 : S.best < 480 ? 2 : S.best < 580 ? 1 : 0;
      var detail = 'Load height: ' + Math.round(700 - S.best) + ' px up' +
        (stars >= 3 ? ' — three stars!' : stars === 2 ? ' — 320 px up for three stars.' : '');
      return result(stars, (700 - S.best) / 320, detail, stars >= 3);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // ------------------------------------------------------------- 7. Quake-Proof
  // Stars by the fraction of player sticks still unbroken once the quake
  // has run: >= 0.70 -> 1, >= 0.90 -> 2, 1.00 -> 3. Before any quake the
  // judge shows 0 with a prompt to build and press Test Quake.
  function buildQuake(def) {
    var S = null;
    function resetState() {
      S = { time: 0, testT: 0, tested: false, quakeActive: false,
        quakeRan: false, baseline: null, frac: 1,
        levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      snapshotLevel(S, world);
    }

    function test(world) {
      world.startQuake(1.0, 3);
      S.tested = true;
      S.testT = S.time;
      S.baseline = playerSticks(world, S).slice();
    }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var quakeT = world.quakeT || 0;
      if (quakeT > 0) S.quakeActive = true;
      if (S.quakeActive && !(quakeT > 0)) S.quakeRan = true;
      if (S.baseline && S.baseline.length > 0) {
        var alive = 0;
        for (var i = 0; i < S.baseline.length; i++) {
          if (stickAlive(world, S.baseline[i])) alive++;
        }
        S.frac = alive / S.baseline.length;
      }
      var stars = 0;
      var detail = '';
      var progress = 0;
      if (!S.tested) {
        detail = 'Build, then press Test Quake.';
      } else if (!S.quakeRan) {
        detail = 'Quake running… hold on.';
        progress = 0.25;
      } else {
        stars = S.frac >= 1 ? 3 : S.frac >= 0.90 ? 2 : S.frac >= 0.70 ? 1 : 0;
        detail = 'Intact after quake: ' + Math.round(S.frac * 100) + '%' +
          (stars >= 3 ? ' — nothing broke!' : '');
        progress = S.frac;
      }
      var done = S.quakeRan && (stars >= 3 || S.time - S.testT > 5);
      return result(stars, progress, detail, done);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // ---------------------------------------------------------- 8. Domino Cascade
  // Eight dominoes (12 x 70) standing at x = 150, 200, …, 500.
  // test() shoves the first domino. A domino counts as fallen when its
  // body angle exceeds 0.7 rad or its centre moved > 40 px.
  // Stars: 4–5 -> 1, 6–7 -> 2, 8 -> 3.
  function buildDomino(def) {
    var S = null;
    function resetState() {
      S = { bodies: [], centres: [], time: 0, testT: 0, tested: false, fallen: 0,
        levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      for (var i = 0; i < 8; i++) {
        var x = 150 + i * 50;
        // Dominoes stand ON the ground: 70 tall, so the top is at 690
        // and the bottom corners rest at the ground line (760).
        var b = world.addRect(x, 690, 12, 70, { kind: 'domino', group: 'level', material: 'wood', mass: 1 });
        S.bodies.push(b);
        var c = world.bodyCenter(b);
        S.centres.push({ x: c ? c.x : x, y: c ? c.y : 725 });
      }
      snapshotLevel(S, world);
    }

    function test(world) {
      S.tested = true;
      S.testT = S.time;
      var b0 = S.bodies[0];
      if (b0 && b0.points) {
        for (var i = 0; i < b0.points.length; i++) {
          b0.points[i].px -= 6;
        }
      }
    }

    function judge(world, dt) {
      dt = dt || DT;
      S.time += dt;
      var fallen = 0;
      for (var i = 0; i < S.bodies.length; i++) {
        var b = S.bodies[i];
        var ang = 0;
        try { ang = Math.abs(world.bodyAngle(b)); } catch (e) { ang = 0; }
        var c = world.bodyCenter ? world.bodyCenter(b) : null;
        var dc = c ? Math.hypot(c.x - S.centres[i].x, c.y - S.centres[i].y) : 0;
        if (ang > 0.7 || dc > 40) fallen++;
      }
      S.fallen = fallen;
      var stars = fallen >= 8 ? 3 : fallen >= 6 ? 2 : fallen >= 4 ? 1 : 0;
      var detail = fallen + ' / 8 dominoes down' + (stars >= 3 ? ' — full cascade!' : '');
      var done = fallen >= 8 || (S.tested && S.time - S.testT > 6);
      return result(stars, fallen / 8, detail, done);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // ------------------------------------------------------------- Free Sandbox
  // No scene, no judging — setup only clears the previous level.
  function buildSandbox(def) {
    var S = null;
    function resetState() {
      S = { levelSticks: null, levelPoints: null };
    }
    resetState();

    function setup(world) {
      resetState();
      clearLevel(world);
      snapshotLevel(S, world);
    }

    function test(world) { /* free play */ }

    function judge(world, dt) {
      return result(0, 0, 'Free play — no judging.', false);
    }

    return makeChallenge(def, setup, judge, test, resetState);
  }

  // ------------------------------------------------------------------- factory

  function createChallenge(id) {
    var def = findDef(id);
    if (!def) return null;
    switch (id) {
      case 'span': return buildSpan(def);
      case 'tower': return buildTower(def);
      case 'rover': return buildRover(def);
      case 'catapult': return buildCatapult(def);
      case 'wrecking': return buildWrecking(def);
      case 'balloon': return buildBalloon(def);
      case 'quake': return buildQuake(def);
      case 'domino': return buildDomino(def);
      default: return buildSandbox(def);
    }
  }

  return {
    CHALLENGES: CHALLENGES,
    createChallenge: createChallenge
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = TumbleLevels;
}

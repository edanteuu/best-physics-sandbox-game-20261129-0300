/* TUMBLEWORKS - verlet point-mass physics engine.
 *
 * DOM-free: no browser globals, no network, no libraries. Usable as a classic
 * browser script (global `TumblePhysics`) and from Node for headless tests
 * (module.exports guard at the end). Fixed step dt = 1/60.
 *
 * TUNING NOTES - other modules rely on these numbers:
 * - Gravity 1400 px/s^2. Ground top y = 760, with a real ravine gap
 *   x in [620, 980]. A point up to 120 px below a segment top is snapped
 *   back up, so a fast wheel can jump the ravine while a slow roll into
 *   it is still fatal.
 * - step(dt) advances the sim by dt * world.timeScale.
 * - Ground friction is gentle on purpose: tangential velocity is multiplied
 *   by (1 - friction * 0.015) per contact step. A ball (friction 0.3)
 *   launched at 350 px/s rolls roughly 1000 px before stopping.
 * - Motor points accelerate at 900 px/s^2 in +x while world.motorsOn.
 * - Balloons are buoyant: a lift point feels upward accel = lift instead
 *   of gravity, and it shares its full lift with every point directly
 *   attached to it, so a balloon cluster lifts the load it is tied to.
 * - Rockets: upward accel = thrust while fuel lasts (burn 20 fuel/s);
 *   thrust is likewise shared with directly attached points.
 * - Springs are Hooke force springs (k = 60 per unit mass, light axial
 *   damping), so a mass-1 load stretches one about 23 px - visibly soft
 *   instead of rigid. Ropes only pull (never push) and go slack.
 * - A stick breaks on the largest strain seen during a step, measured
 *   before the solver corrects it, so a violent impact snaps beams even
 *   though the solver would otherwise hide the stretch.
 * - TNT: a tnt point hitting the ground faster than 700 px/s detonates.
 *   explode() throws a radial impulse (~power * falloff, x1.25), breaks
 *   sticks whose midpoint lies within radius * 0.6, and chain-detonates
 *   nearby TNT after 0.12 s.
 */
(function () {
  'use strict';

  var WIDTH = 1600;
  var HEIGHT = 900;
  var GROUND_Y = 760;
  var DT = 1 / 60;
  var DAMPING = 0.999;
  var ITERATIONS = 10;
  var MOTOR_ACCEL = 1050;
  var ROCKET_BURN = 20;
  // Springs are the catapult's power source: a mass-1 load stretches one
  // ~5.6 px at k = 250 (still visibly soft, but stiff enough that eight
  // of them in parallel can store the energy a 2:1 lever needs to throw
  // the test ball ~950 px). At k = 150 the same launch needed a 60 px
  // cock, which drops the cup into the ground and spills the ball.
  var SPRING_K = 250;
  var SPRING_DAMP = 8;
  var MAX_PARTICLES = 800;
  var GROUND_SNAP = 120;

  var BREAK_STRAIN = {
    wood: 0.30,
    steel: 0.60,
    glass: 0.08,
    rope: 0.50,
    spring: 0.90
  };

  function defaultGround() {
    return [
      { x0: 0, x1: 620, y: 760 },
      { x0: 980, x1: 1600, y: 760 }
    ];
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // Distance from a point to a segment, plus the closest point on it.
  function segmentInfo(px, py, x0, y0, x1, y1) {
    var dx = x1 - x0;
    var dy = y1 - y0;
    var lenSq = dx * dx + dy * dy;
    var t = 0;
    if (lenSq > 1e-9) {
      t = ((px - x0) * dx + (py - y0) * dy) / lenSq;
      t = clamp(t, 0, 1);
    }
    var cx = x0 + dx * t;
    var cy = y0 + dy * t;
    var ex = px - cx;
    var ey = py - cy;
    return { d: Math.sqrt(ex * ex + ey * ey), cx: cx, cy: cy };
  }

  function createWorld() {
    var nextPointId = 1;
    var nextStickId = 1;
    var nextBodyId = 1;
    var lastDt = DT;

    var world = {
      width: WIDTH,
      height: HEIGHT,
      groundY: GROUND_Y,
      ground: defaultGround(),
      gravity: 1400,
      wind: 0,
      windTarget: 0,
      timeScale: 1,
      motorsOn: false,
      quakeT: 0,
      quakeMag: 0,
      time: 0,
      stepCount: 0,
      points: [],
      sticks: [],
      bodies: [],
      particles: [],
      events: [],
      pendingBooms: [],
      shake: { x: 0, y: 0 }
    };

    function spawnParticles(x, y, n, kind, colors, speed, up) {
      for (var i = 0; i < n; i++) {
        if (world.particles.length >= MAX_PARTICLES) return;
        var a = Math.random() * Math.PI * 2;
        var sp = (speed || 120) * (0.3 + Math.random() * 0.7);
        var life = 0.4 + Math.random() * 0.6;
        world.particles.push({
          x: x, y: y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - (up || 0),
          life: life, maxLife: life,
          size: 2 + Math.random() * 4,
          color: colors[(Math.random() * colors.length) | 0],
          kind: kind || 'debris',
          group: null
        });
      }
    }

    function addPoint(x, y, opts) {
      opts = opts || {};
      var mass = (opts.mass === undefined) ? 1 : opts.mass;
      var fixed = !!opts.fixed;
      var p = {
        id: nextPointId++,
        x: x, y: y, px: x, py: y, fx: 0, fy: 0,
        mass: mass,
        invMass: fixed ? 0 : (mass > 0 ? 1 / mass : 0),
        fixed: fixed,
        radius: (opts.radius === undefined) ? 4 : opts.radius,
        kind: opts.kind || 'joint',
        group: (opts.group === undefined) ? null : opts.group,
        dead: false,
        lift: opts.lift || 0,
        thrust: opts.thrust || 0,
        fuel: opts.fuel || 0,
        motor: !!opts.motor,
        tnt: !!opts.tnt,
        friction: (opts.friction === undefined) ? 0.6 : opts.friction
      };
      if (opts.vx) p.px = x - opts.vx * DT;
      if (opts.vy) p.py = y - opts.vy * DT;
      world.points.push(p);
      return p;
    }

    function addStick(a, b, opts) {
      opts = opts || {};
      var material = opts.material || 'wood';
      var dx = b.x - a.x;
      var dy = b.y - a.y;
      var rest = (opts.rest === undefined || opts.rest === null)
        ? Math.sqrt(dx * dx + dy * dy) : opts.rest;
      var strain = BREAK_STRAIN[material];
      var s = {
        id: nextStickId++,
        a: a, b: b,
        rest: rest,
        kind: opts.kind || 'beam',
        material: material,
        breakStrain: (opts.breakStrain === undefined || opts.breakStrain === null)
          ? (strain === undefined ? 0.30 : strain) : opts.breakStrain,
        strain: 0,
        broken: false,
        group: (opts.group === undefined) ? null : opts.group
      };
      world.sticks.push(s);
      return s;
    }

    function addRect(x, y, w, h, opts) {
      opts = opts || {};
      var kind = opts.kind || 'block';
      var group = (opts.group === undefined) ? null : opts.group;
      var mass = (opts.mass === undefined) ? 1 : opts.mass;
      var material = opts.material || 'wood';
      var fixed = !!opts.fixed;
      var mk = function (px, py) {
        return addPoint(px, py, {
          kind: kind, radius: 5, mass: mass, group: group, fixed: fixed
        });
      };
      var tl = mk(x, y);
      var tr = mk(x + w, y);
      var br = mk(x + w, y + h);
      var bl = mk(x, y + h);
      var pts = [tl, tr, br, bl];
      var sticks = [];
      sticks.push(addStick(tl, tr, { material: material, group: group }));
      sticks.push(addStick(tr, br, { material: material, group: group }));
      sticks.push(addStick(br, bl, { material: material, group: group }));
      sticks.push(addStick(bl, tl, { material: material, group: group }));
      sticks.push(addStick(tl, br, { material: material, group: group }));
      sticks.push(addStick(tr, bl, { material: material, group: group }));
      var body = {
        id: nextBodyId++, kind: kind, points: pts, sticks: sticks,
        group: group, cx: x + w / 2, cy: y + h / 2, w: w, h: h, r: 0, data: {}
      };
      world.bodies.push(body);
      return body;
    }

    function addBall(x, y, r, opts) {
      opts = opts || {};
      var kind = opts.kind || 'ball';
      var group = (opts.group === undefined) ? null : opts.group;
      var pt = addPoint(x, y, {
        kind: kind,
        radius: r,
        mass: (opts.mass === undefined) ? 1 : opts.mass,
        group: group,
        motor: !!opts.motor,
        tnt: !!opts.tnt,
        lift: opts.lift || 0,
        thrust: opts.thrust || 0,
        fuel: opts.fuel || 0,
        friction: (opts.friction === undefined) ? 0.3 : opts.friction,
        fixed: !!opts.fixed,
        vx: opts.vx,
        vy: opts.vy
      });
      var body = {
        id: nextBodyId++, kind: kind, points: [pt], sticks: [],
        group: group, cx: x, cy: y, w: 2 * r, h: 2 * r, r: r, data: {}
      };
      world.bodies.push(body);
      return body;
    }

    function explode(x, y, radius, power) {
      if (radius === undefined || radius === null || !(radius > 0)) radius = 260;
      if (power === undefined || power === null) power = 900;
      world.events.push({ type: 'explode', x: x, y: y, power: power });
      var dt = lastDt || DT;
      var i, j, p, dx, dy, d;
      // Radial impulse, falling off with distance; fixed points don't move.
      for (i = 0; i < world.points.length; i++) {
        p = world.points[i];
        if (p.dead || p.invMass <= 0) continue;
        dx = p.x - x;
        dy = p.y - y;
        d = Math.sqrt(dx * dx + dy * dy);
        if (d >= radius) continue;
        var falloff = 1 - d / radius;
        var dv = power * falloff * 1.25 * p.invMass;
        var nx, ny;
        if (d < 1e-6) {
          var a = Math.random() * Math.PI * 2;
          nx = Math.cos(a);
          ny = Math.sin(a);
        } else {
          nx = dx / d;
          ny = dy / d;
        }
        p.px -= nx * dv * dt;
        p.py -= ny * dv * dt;
        p.py += 40 * falloff * dt; // slight upward bias: debris flies up
      }
      // Break sticks whose midpoint is close to the blast.
      for (i = 0; i < world.sticks.length; i++) {
        var s = world.sticks[i];
        if (s.broken) continue;
        var mx = (s.a.x + s.b.x) / 2;
        var my = (s.a.y + s.b.y) / 2;
        var md = Math.sqrt((mx - x) * (mx - x) + (my - y) * (my - y));
        if (md < radius * 0.6) {
          s.broken = true;
          world.events.push({ type: 'snap', x: mx, y: my, power: 1 });
          spawnParticles(mx, my, 4, 'splinter',
            ['#8a6b46', '#6b4f30', '#a08050'], 200, 0);
        }
      }
      // Chain-detonate nearby TNT after 0.12 s; never twice for one point.
      for (i = 0; i < world.points.length; i++) {
        p = world.points[i];
        if (!p.tnt || p.dead) continue;
        dx = p.x - x;
        dy = p.y - y;
        d = Math.sqrt(dx * dx + dy * dy);
        if (d >= radius) continue;
        var already = false;
        for (j = 0; j < world.pendingBooms.length; j++) {
          if (world.pendingBooms[j].point === p) { already = true; break; }
        }
        if (!already) {
          world.pendingBooms.push({
            x: p.x, y: p.y, t: 0.12, point: p, radius: radius, power: power
          });
        }
      }
      spawnParticles(x, y, 24, 'fire',
        ['#ff9a3c', '#ff5a2a', '#ffd23c', '#777777'], 260, 60);
    }

    function startQuake(mag, dur) {
      world.quakeMag = mag;
      world.quakeT = dur;
      world.events.push({ type: 'quake', mag: mag, dur: dur });
    }

    function resetGround() {
      world.ground = defaultGround();
    }

    function groundYAt(x) {
      for (var i = 0; i < world.ground.length; i++) {
        var seg = world.ground[i];
        if (x >= seg.x0 && x <= seg.x1) return seg.y;
      }
      return null;
    }

    function pointNear(x, y, r) {
      var best = null;
      var bestD = r;
      for (var i = 0; i < world.points.length; i++) {
        var p = world.points[i];
        if (p.dead) continue;
        var d = Math.sqrt((p.x - x) * (p.x - x) + (p.y - y) * (p.y - y));
        if (d <= bestD) { bestD = d; best = p; }
      }
      return best;
    }

    function stickNear(x, y, r) {
      var best = null;
      var bestD = r;
      for (var i = 0; i < world.sticks.length; i++) {
        var s = world.sticks[i];
        if (s.broken) continue;
        var hit = segmentInfo(x, y, s.a.x, s.a.y, s.b.x, s.b.y);
        if (hit.d <= bestD) { bestD = hit.d; best = s; }
      }
      return best;
    }

    function removeGroup(g) {
      var removed = {};
      world.points = world.points.filter(function (p) {
        if (p.group === g) { removed[p.id] = true; return false; }
        return true;
      });
      world.sticks = world.sticks.filter(function (s) {
        return s.group !== g && !removed[s.a.id] && !removed[s.b.id];
      });
      world.bodies = world.bodies.filter(function (b) { return b.group !== g; });
      for (var i = 0; i < world.bodies.length; i++) {
        var b = world.bodies[i];
        b.points = b.points.filter(function (p) { return !removed[p.id]; });
        b.sticks = b.sticks.filter(function (s) {
          return !removed[s.a.id] && !removed[s.b.id];
        });
      }
      world.bodies = world.bodies.filter(function (b) { return b.points.length > 0; });
      world.particles = world.particles.filter(function (pt) { return pt.group !== g; });
      world.pendingBooms = world.pendingBooms.filter(function (boom) {
        return !(boom.point && boom.point.group === g);
      });
    }

    function bodyCenter(body) {
      var sx = 0, sy = 0, n = 0;
      for (var i = 0; i < body.points.length; i++) {
        var p = body.points[i];
        if (p.dead) continue;
        sx += p.x; sy += p.y; n++;
      }
      if (n === 0) return { x: body.cx, y: body.cy };
      return { x: sx / n, y: sy / n };
    }

    function bodyAngle(body) {
      if (!body.points || body.points.length < 2) return 0;
      var a = body.points[0];
      var b = body.points[1];
      return Math.atan2(b.y - a.y, b.x - a.x);
    }

    // Distance constraints. Strain is the largest pre-correction strain seen
    // this step, so break checks catch violent impacts. Rope only pulls
    // (skipped while slack). Springs are force springs, not constraints,
    // and are handled in applySprings below.
    function solveSticks() {
      for (var i = 0; i < world.sticks.length; i++) {
        var s = world.sticks[i];
        if (s.broken || s.material === 'spring') continue;
        var a = s.a, b = s.b;
        if (a.dead || b.dead) continue;
        var dx = b.x - a.x;
        var dy = b.y - a.y;
        var len = Math.sqrt(dx * dx + dy * dy);
        if (len < 1e-6) continue;
        var strain = Math.abs(len - s.rest) / s.rest;
        if (strain > s.strain) s.strain = strain;
        if (s.material === 'rope' && len <= s.rest) continue;
        var diff = (len - s.rest) / len;
        var totalInv = a.invMass + b.invMass;
        if (totalInv <= 0) continue;
        var aShare = a.invMass / totalInv;
        var bShare = b.invMass / totalInv;
        a.x += dx * diff * aShare;
        a.y += dy * diff * aShare;
        b.x -= dx * diff * bShare;
        b.y -= dy * diff * bShare;
      }
    }

    // Give every point directly attached to p an extra `amount` of upward
    // accel (balloon lift / rocket thrust shared with the load).
    function shareLift(p, amount, map) {
      for (var i = 0; i < world.sticks.length; i++) {
        var s = world.sticks[i];
        if (s.broken) continue;
        var other = null;
        if (s.a === p) other = s.b;
        else if (s.b === p) other = s.a;
        if (other && !other.dead && !other.fixed) {
          map[other.id] = (map[other.id] || 0) + amount;
        }
      }
    }

    // Springs as Hooke force springs with light axial damping, accumulated
    // into the points' fx/fy (accel) for this step. A mass-1 load settles
    // about 23 px stretched, so springs read as visibly soft.
    function applySprings(sdt) {
      for (var i = 0; i < world.sticks.length; i++) {
        var s = world.sticks[i];
        if (s.broken || s.material !== 'spring') continue;
        var a = s.a, b = s.b;
        if (a.dead || b.dead) continue;
        var dx = b.x - a.x;
        var dy = b.y - a.y;
        var len = Math.sqrt(dx * dx + dy * dy);
        if (len < 1e-6) continue;
        var stretch = len - s.rest;
        var strain = Math.abs(stretch) / s.rest;
        if (strain > s.strain) s.strain = strain;
        var dirx = dx / len;
        var diry = dy / len;
        var rvx = (b.x - b.px) - (a.x - a.px);
        var rvy = (b.y - b.py) - (a.y - a.py);
        var relAlong = (rvx * dirx + rvy * diry) / sdt;
        var pull = SPRING_K * stretch + SPRING_DAMP * relAlong;
        a.fx += dirx * pull * a.invMass;
        a.fy += diry * pull * a.invMass;
        b.fx -= dirx * pull * b.invMass;
        b.fy -= diry * pull * b.invMass;
      }
    }

    // Circle vs ground-segment top surface. A point is snapped back up
    // only when its PREVIOUS position was at or near the surface (within
    // 16 px below it): it crossed the surface this step, it rests on it,
    // or it was built a few px under it (a tower base joint at the
    // ground line, a crate corner). A point whose previous position was
    // already well below the surface — a truss chord hanging under a
    // bridge deck, debris under the ground line — is left alone, or a
    // hanging structure would be teleported up through the ground and
    // torn apart. (Judging the previous position, not the current one,
    // matters: the constraint solver can push a tower base several px
    // below the surface in one step, and a current-position test would
    // let the whole tower escape the snap and free-fall.) A hard TNT
    // impact detonates instead.
    function collideGround(p, sdt) {
      for (var i = 0; i < world.ground.length; i++) {
        var seg = world.ground[i];
        if (p.x < seg.x0 || p.x > seg.x1) continue;
        var top = seg.y - p.radius;
        if (p.y > top && p.y < seg.y + GROUND_SNAP && p.py <= top + 16) {
          var vy = (p.y - p.py) / sdt;
          var vx = (p.x - p.px) / sdt;
          if (p.tnt && vy > 700) {
            p.dead = true;
            explode(p.x, top, 260, 900);
            return;
          }
          p.y = top;
          p.py = p.y;
          var nvx = vx * (1 - p.friction * 0.015);
          p.px = p.x - nvx * sdt;
        }
      }
    }

    function collideWalls(p) {
      if (p.x < p.radius) { p.x = p.radius; p.px = p.x; }
      else if (p.x > world.width - p.radius) {
        p.x = world.width - p.radius; p.px = p.x;
      }
      if (p.y < p.radius) { p.y = p.radius; } // soft ceiling clamp
    }

    // Circle-vs-circle for chunky points only (balls, wheels).
    function collidePoints() {
      var pts = world.points;
      for (var i = 0; i < pts.length; i++) {
        var a = pts[i];
        if (a.dead || a.radius < 8) continue;
        for (var j = i + 1; j < pts.length; j++) {
          var b = pts[j];
          if (b.dead || b.radius < 8) continue;
          var dx = b.x - a.x;
          var dy = b.y - a.y;
          var min = a.radius + b.radius;
          var d2 = dx * dx + dy * dy;
          if (d2 >= min * min || d2 < 1e-9) continue;
          var d = Math.sqrt(d2);
          var overlap = (min - d) / d;
          var totalInv = a.invMass + b.invMass;
          if (totalInv <= 0) continue;
          var aShare = a.invMass / totalInv;
          var bShare = b.invMass / totalInv;
          a.x -= dx * overlap * aShare;
          a.y -= dy * overlap * aShare;
          b.x += dx * overlap * bShare;
          b.y += dy * overlap * bShare;
        }
      }
    }

    // Two-way beam/body collision: push the point out of the segment and
    // push the segment's endpoints the other way. Points already joined to
    // either endpoint are skipped, so a body never collides with itself.
    function collidePointStick() {
      var adjacency = {};
      var i, j, s;
      for (i = 0; i < world.sticks.length; i++) {
        s = world.sticks[i];
        if (s.broken || s.a.dead || s.b.dead) continue;
        if (!adjacency[s.a.id]) adjacency[s.a.id] = {};
        if (!adjacency[s.b.id]) adjacency[s.b.id] = {};
        adjacency[s.a.id][s.b.id] = true;
        adjacency[s.b.id][s.a.id] = true;
      }
      for (i = 0; i < world.points.length; i++) {
        var p = world.points[i];
        if (p.dead) continue;
        var nbrs = adjacency[p.id];
        for (j = 0; j < world.sticks.length; j++) {
          s = world.sticks[j];
          if (s.broken || s.a.dead || s.b.dead) continue;
          if (s.a === p || s.b === p) continue;
          if (nbrs && (nbrs[s.a.id] || nbrs[s.b.id])) continue;
          var hit = segmentInfo(p.x, p.y, s.a.x, s.a.y, s.b.x, s.b.y);
          var minD = p.radius + 2;
          if (hit.d >= minD) continue;
          var nx, ny;
          if (hit.d < 1e-6) {
            // The point sits exactly ON the stick — which happens every
            // time a wheel or ball rolls across a joint between two
            // beams, where the closest point is the shared endpoint.
            // The old code skipped the collision here (to avoid a
            // divide by zero) and the point fell straight through the
            // deck at the joint. Push it out along the stick's
            // perpendicular instead, to the side the point came from
            // (its previous position), or straight up if that is
            // ambiguous. Without this a rover driving a flat deck
            // drops through at the first beam joint (~step 30, x 620).
            var sdx = s.b.x - s.a.x, sdy = s.b.y - s.a.y;
            var slen = Math.sqrt(sdx * sdx + sdy * sdy) || 1;
            var pxn = -sdy / slen, pyn = sdx / slen;
            var side = (p.px - hit.cx) * pxn + (p.py - hit.cy) * pyn;
            if (Math.abs(side) < 1e-6) {
              // Previous position is on the stick too: fall back to
              // pushing up for a near-horizontal stick, else +x.
              if (Math.abs(sdy) <= Math.abs(sdx)) { pxn = 0; pyn = -1; }
              else { pxn = 1; pyn = 0; }
              side = 1;
            }
            nx = side < 0 ? -pxn : pxn;
            ny = side < 0 ? -pyn : pyn;
          } else {
            nx = (p.x - hit.cx) / hit.d;
            ny = (p.y - hit.cy) / hit.d;
          }
          var overlap = minD - hit.d;
          // Split the overlap so the free point takes half and the
          // stick's two endpoints share the other half. The old
          // equal three-way split (point 1/3, each endpoint 1/3) pushed
          // a stick's endpoints down twice as far as it lifted the
          // point, so a ball (or a rover wheel) resting on a beam sank
          // straight through it: each step gravity re-penetrated it
          // faster than one 1/3-share push could lift it out. With the
          // point taking half, a resting point settles on the stick
          // instead of sinking through it, while the stick still feels
          // half the load (bridges still sag under the ball).
          var wP = p.invMass;
          var wS = (s.a.invMass + s.b.invMass) * 0.5;
          var wTot = wP + wS;
          if (wTot <= 0) continue;
          var pShare = overlap * (wP / wTot);
          var sShare = overlap * (wS / wTot);
          var abInv = s.a.invMass + s.b.invMass;
          p.x += nx * pShare;
          p.y += ny * pShare;
          if (abInv > 0) {
            s.a.x -= nx * sShare * (s.a.invMass / abInv);
            s.a.y -= ny * sShare * (s.a.invMass / abInv);
            s.b.x -= nx * sShare * (s.b.invMass / abInv);
            s.b.y -= ny * sShare * (s.b.invMass / abInv);
          }
        }
      }
    }

    function collideAll(sdt) {
      for (var i = 0; i < world.points.length; i++) {
        var p = world.points[i];
        if (p.dead || p.fixed) continue;
        collideGround(p, sdt);
        if (!p.dead) collideWalls(p);
      }
      collidePoints();
      collidePointStick();
    }

    function breakSticks() {
      for (var i = 0; i < world.sticks.length; i++) {
        var s = world.sticks[i];
        if (s.broken) continue;
        if (s.strain > s.breakStrain) {
          s.broken = true;
          var mx = (s.a.x + s.b.x) / 2;
          var my = (s.a.y + s.b.y) / 2;
          world.events.push({ type: 'snap', x: mx, y: my, power: s.strain });
          spawnParticles(mx, my, 6, 'splinter',
            ['#8a6b46', '#6b4f30', '#a08050'], 160, 0);
        }
      }
    }

    function runBooms(sdt) {
      if (world.pendingBooms.length === 0) return;
      var firing = world.pendingBooms;
      world.pendingBooms = [];
      var remaining = [];
      for (var i = 0; i < firing.length; i++) {
        var boom = firing[i];
        boom.t -= sdt;
        if (boom.t <= 0) {
          if (boom.point && !boom.point.dead) {
            boom.point.dead = true;
            explode(boom.point.x, boom.point.y,
              boom.radius || 260, boom.power || 900);
          }
        } else {
          remaining.push(boom);
        }
      }
      for (var j = 0; j < remaining.length; j++) {
        world.pendingBooms.push(remaining[j]);
      }
    }

    function updateParticles(sdt) {
      for (var i = world.particles.length - 1; i >= 0; i--) {
        var pt = world.particles[i];
        pt.vy += 300 * sdt; // light gravity on debris
        pt.x += pt.vx * sdt;
        pt.y += pt.vy * sdt;
        pt.life -= sdt;
        if (pt.life <= 0) world.particles.splice(i, 1);
      }
    }

    function cleanupDead() {
      var anyDead = false;
      for (var i = 0; i < world.points.length; i++) {
        var p = world.points[i];
        if (!p.dead && p.y > 1400) p.dead = true;
        if (p.dead) anyDead = true;
      }
      if (!anyDead) return;
      world.points = world.points.filter(function (pt) { return !pt.dead; });
      world.sticks = world.sticks.filter(function (s) {
        return !s.a.dead && !s.b.dead;
      });
      for (var j = 0; j < world.bodies.length; j++) {
        var b = world.bodies[j];
        b.points = b.points.filter(function (pt) { return !pt.dead; });
        b.sticks = b.sticks.filter(function (s) {
          return !s.a.dead && !s.b.dead;
        });
      }
      world.bodies = world.bodies.filter(function (b) { return b.points.length > 0; });
    }

    function step(dt) {
      if (dt === undefined || dt === null || !(dt > 0)) dt = DT;
      var sdt = dt * world.timeScale;
      if (!(sdt > 0)) return; // timeScale 0 = paused
      lastDt = sdt;

      // Wind eases toward its target plus a slow gust. The gust is kept
      // modest: a sustained 40 px/s gust used to topple any tall tower
      // in a few seconds (the wind pushes the top while ground friction
      // holds the base, so the lean grows until it falls over).
      var gust = Math.sin(world.time * 0.7) * 25;
      var windGoal = world.windTarget + gust;
      world.wind += (windGoal - world.wind) * Math.min(1, sdt * 2);

      // Quake shake offset for the renderer.
      if (world.quakeT > 0) {
        world.quakeT -= sdt;
        if (world.quakeT < 0) world.quakeT = 0;
        world.shake.x = (Math.random() * 2 - 1) * world.quakeMag * 3;
        world.shake.y = (Math.random() * 2 - 1) * world.quakeMag * 3;
      } else {
        world.shake.x = 0;
        world.shake.y = 0;
      }

      var i, p;
      for (i = 0; i < world.points.length; i++) {
        world.points[i].fx = 0;
        world.points[i].fy = 0;
      }
      for (i = 0; i < world.sticks.length; i++) {
        world.sticks[i].strain = 0;
      }

      // Lift / thrust shared with directly attached points.
      var sharedLift = {};
      for (i = 0; i < world.points.length; i++) {
        p = world.points[i];
        if (p.dead || p.fixed) continue;
        if (p.lift > 0) shareLift(p, p.lift, sharedLift);
        if (p.thrust > 0 && p.fuel > 0) shareLift(p, p.thrust, sharedLift);
      }

      applySprings(sdt);

      // Verlet integration with damping.
      for (i = 0; i < world.points.length; i++) {
        p = world.points[i];
        if (p.dead) continue;
        if (p.fixed) { p.px = p.x; p.py = p.y; continue; }
        var ax = world.wind * 0.3 + p.fx;
        var ay = world.gravity + p.fy;
        if (p.lift > 0) {
          ay = -p.lift + p.fy; // buoyant: lift replaces gravity
          ax = world.wind * 0.6 + p.fx; // balloons catch 1.5x wind
        }
        if (p.thrust > 0 && p.fuel > 0) {
          ay -= p.thrust;
          p.fuel = Math.max(0, p.fuel - ROCKET_BURN * sdt);
          if (world.particles.length < MAX_PARTICLES) {
            world.particles.push({
              x: p.x + (Math.random() * 2 - 1) * 3,
              y: p.y + p.radius,
              vx: (Math.random() * 2 - 1) * 30,
              vy: 120 + Math.random() * 80,
              life: 0.35, maxLife: 0.35,
              size: 3 + Math.random() * 3,
              color: '#ff9a3c', kind: 'flame', group: p.group
            });
          }
        }
        var share = sharedLift[p.id] || 0;
        if (share) ay -= share;
        if (world.motorsOn && p.motor) ax += MOTOR_ACCEL;
        if (world.quakeT > 0) {
          ax += (Math.random() * 2 - 1) * world.quakeMag * 80;
        }
        var nx = p.x + (p.x - p.px) * DAMPING + ax * sdt * sdt;
        var ny = p.y + (p.y - p.py) * DAMPING + ay * sdt * sdt;
        p.px = p.x;
        p.py = p.y;
        p.x = nx;
        p.y = ny;
      }

      // Constraints, then collisions, then a final constraint pass.
      // Twenty passes up front: tall towers and long trusses need the
      // extra propagation or they sag, stretch and snap under their
      // own weight before any load arrives.
      var iter;
      for (iter = 0; iter < 20; iter++) solveSticks();
      collideAll(sdt);
      for (iter = 0; iter < 5; iter++) solveSticks();

      breakSticks();
      runBooms(sdt);
      updateParticles(sdt);
      cleanupDead();

      world.time += sdt;
      world.stepCount++;
    }

    world.addPoint = addPoint;
    world.addStick = addStick;
    world.addRect = addRect;
    world.addBall = addBall;
    world.step = step;
    world.explode = explode;
    world.startQuake = startQuake;
    world.resetGround = resetGround;
    world.groundYAt = groundYAt;
    world.pointNear = pointNear;
    world.stickNear = stickNear;
    world.removeGroup = removeGroup;
    world.bodyCenter = bodyCenter;
    world.bodyAngle = bodyAngle;

    return world;
  }

  var TumblePhysics = {
    WIDTH: WIDTH,
    HEIGHT: HEIGHT,
    GROUND_Y: GROUND_Y,
    DT: DT,
    BREAK_STRAIN: BREAK_STRAIN,
    createWorld: createWorld
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = TumblePhysics;
  if (typeof globalThis !== 'undefined' &&
      (typeof module === 'undefined' || !module.exports)) {
    globalThis.TumblePhysics = TumblePhysics;
  }
})();

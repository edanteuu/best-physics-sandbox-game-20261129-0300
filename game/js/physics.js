// physics.js — Tumbleworks verlet engine, v2 rewrite.
//
// The world is a bag of points joined by sticks. A point is a joint, a
// wheel, a balloon, a rocket, a ball, a crate or a TNT barrel; a stick is a
// beam, rope or spring made of wood, steel, rope, spring or glass. Each
// fixed timestep the engine pushes points with gravity / wind / thrust /
// lift, moves them with verlet integration (current minus previous position
// is the velocity), then repeatedly pulls sticks back to their rest length
// and pushes points out of the ground, platforms and each other. A stick
// whose stretch or squash passes its material limit snaps, which is how
// towers fall, bridges fail and vehicles come apart. No dependencies, no
// network, no eval — just arithmetic.

export const WORLD_W = 1600;
export const WORLD_H = 900;
export const GROUND_Y = 820;
export const STEP_DT = 1 / 60;

// Strain limits are fractions of rest length: how far a stick may stretch
// (tension) or compress (squash) before it breaks. Stiffness is how much of
// the length error each solver pass corrects; springs are soft on purpose.
export const MATERIALS = {
  wood:   { density: 1.0, breakTension: 0.10, breakSquash: 0.16, stiffness: 1.0,  cost: 1, label: 'Wood' },
  steel:  { density: 2.4, breakTension: 0.16, breakSquash: 0.20, stiffness: 1.0,  cost: 3, label: 'Steel' },
  rope:   { density: 0.3, breakTension: 0.16, breakSquash: 99,   stiffness: 1.0,  cost: 1, label: 'Rope' },
  spring: { density: 0.8, breakTension: 0.60, breakSquash: 0.60, stiffness: 0.16, cost: 2, label: 'Spring' },
  glass:  { density: 0.9, breakTension: 0.025, breakSquash: 0.05, stiffness: 1.0, cost: 2, label: 'Glass' },
  rubber: { density: 0.7, breakTension: 0.30, breakSquash: 0.40, stiffness: 0.35, cost: 1, label: 'Rubber' },
};

const SOLVER_PASSES = 6;   // constraint relaxations per substep
const SUBSTEPS = 2;        // substeps per fixed step
const GRAVITY = 900;       // px/s^2 at gravityScale 1
const MAX_PARTICLES = 900;

export function createWorld() {
  return {
    points: [],       // {id,x,y,ox,oy,ax,ay,invMass,fixed,r,role,angle,spin,fuel,lift,contact,contactNx,contactNy,dead,group,born}
    sticks: [],       // {id,a,b,rest,type,material,breakTension,breakSquash,stiffness,strain,dead}
    statics: [],      // {x1,y1,x2,y2,kind,half} — line-segment platforms / ground / walls
    anchors: [],      // {x,y,id} fixed build bolts supplied by a level
    particles: [],    // {x,y,vx,vy,life,max,size,color,grav,kind}
    popups: [],       // {x,y,text,life,color}
    events: [],       // {type,x,y,mag} — 'snap' | 'boom' | 'pop' | 'thud' | 'creak' | 'quake', read by audio
    shake: 0,         // screen shake, decays to 0
    time: 0,
    stepCount: 0,
    gravityScale: 1,
    wind: 0,          // steady sideways acceleration, -100..100
    windGust: 0,      // slowly wandering extra wind, recomputed each step
    timeScale: 1,
    running: false,
    quake: null,      // {t,dur,mag} while an earthquake is shaking the world
    groundGap: null,  // {x1,x2} — a stretch of x with no ground line (the ravine)
    ballSpawn: null,  // {x,y} where a test ball lost to the ravine respawns
    pendingBooms: [], // {x,y,r,power,at} — chained TNT due to go off
    grab: null,       // {point,tx,ty} — point the mouse is dragging
    input: { drive: 0, ignite: false },
    stats: { breaks: 0, booms: 0, peakStrain: 0 },
    nextId: 1,
  };
}

// ---------------------------------------------------------------------------
// Construction helpers
// ---------------------------------------------------------------------------

export function addPoint(world, x, y, opts = {}) {
  const mass = opts.mass ?? 1;
  const p = {
    id: world.nextId++,
    x, y,
    ox: x, oy: y,           // previous position — verlet velocity is (x - ox)
    ax: 0, ay: 0,           // acceleration accumulated this step
    invMass: opts.fixed ? 0 : 1 / mass,
    fixed: !!opts.fixed,
    r: opts.r ?? 0,
    role: opts.role ?? 'joint',
    angle: opts.angle ?? 0,
    spin: 0,
    fuel: opts.fuel ?? 0,
    lift: opts.lift ?? 0,
    contact: 0,             // 0 air, 1 resting on something, 2 touching a wall
    contactNx: 0, contactNy: -1,
    dead: false,
    group: opts.group ?? 0,
    born: world.time,
  };
  world.points.push(p);
  return p;
}

export function addStick(world, a, b, opts = {}) {
  const mat = MATERIALS[opts.material ?? 'wood'] ?? MATERIALS.wood;
  const dx = b.x - a.x, dy = b.y - a.y;
  const s = {
    id: world.nextId++,
    a, b,
    rest: opts.rest ?? Math.hypot(dx, dy),
    type: opts.type ?? 'beam',      // 'beam' | 'rope' | 'spring' | 'glass'
    material: opts.material ?? 'wood',
    breakTension: opts.breakTension ?? mat.breakTension,
    breakSquash: opts.breakSquash ?? mat.breakSquash,
    stiffness: opts.stiffness ?? mat.stiffness,
    strain: 0,
    dead: false,
  };
  world.sticks.push(s);
  // A stick adds real weight to its endpoints, so a steel frame sags and a
  // wooden one does not. The added mass is split between the two ends.
  const added = mat.density * Math.max(20, s.rest) / 120;
  for (const end of [a, b]) {
    if (!end.fixed) end.invMass = 1 / (1 / end.invMass + added / 2);
  }
  return s;
}

export function addStatic(world, x1, y1, x2, y2, kind = 'platform', half = 6) {
  const s = { x1, y1, x2, y2, kind, half };
  world.statics.push(s);
  return s;
}

export function addAnchor(world, x, y) {
  const a = { x, y, id: world.nextId++ };
  world.anchors.push(a);
  return a;
}

// ---------------------------------------------------------------------------
// Queries / removal
// ---------------------------------------------------------------------------

export function findPointNear(world, x, y, radius, role = null) {
  let best = null, bestD = radius;
  for (const p of world.points) {
    if (p.dead || p.fixed) continue;
    if (role && p.role !== role) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

export function findAnchorNear(world, x, y, radius) {
  let best = null, bestD = radius;
  for (const a of world.anchors) {
    const d = Math.hypot(a.x - x, a.y - y);
    if (d < bestD) { bestD = d; best = a; }
  }
  return best;
}

export function stickNear(world, x, y, radius) {
  let best = null, bestD = radius;
  for (const s of world.sticks) {
    if (s.dead) continue;
    const d = distToSegment(x, y, s.a.x, s.a.y, s.b.x, s.b.y);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

export function circleNear(world, x, y, radius) {
  let best = null, bestD = radius;
  for (const p of world.points) {
    if (p.dead || p.r <= 0 || p.role === 'joint') continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < p.r + bestD) { bestD = d; best = p; }
  }
  return best;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function removePoint(world, p) {
  p.dead = true;
  for (const s of world.sticks) {
    if (!s.dead && (s.a === p || s.b === p)) s.dead = true;
  }
  spawnParticles(world, p.x, p.y, 6, '#c9a06a', 'splinter', 120);
}

export function removeStick(world, s) {
  s.dead = true;
  const mx = (s.a.x + s.b.x) / 2, my = (s.a.y + s.b.y) / 2;
  spawnParticles(world, mx, my, 5, '#d8b98a', 'splinter', 90);
  world.events.push({ type: 'snap', x: mx, y: my, mag: 0.4 });
}

export function addPopup(world, x, y, text, color = '#ffd23c') {
  world.popups.push({ x, y, text, life: 0, color });
}

export function worldCounts(world) {
  let joints = 0, sticks = 0, bodies = 0;
  for (const p of world.points) {
    if (!p.dead) (p.role === 'joint' ? joints++ : bodies++);
  }
  for (const s of world.sticks) if (!s.dead) sticks++;
  return { joints, sticks, bodies, particles: world.particles.length };
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

export function spawnParticles(world, x, y, n, color, kind, speed = 160) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.3 + Math.random() * 0.7);
    world.particles.push({
      x, y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40,
      life: 0, max: 0.5 + Math.random() * 0.7,
      size: 2 + Math.random() * 4,
      color, grav: kind === 'smoke' ? -60 : 500, kind,
    });
  }
  if (world.particles.length > MAX_PARTICLES) {
    world.particles.splice(0, world.particles.length - MAX_PARTICLES);
  }
}

// ---------------------------------------------------------------------------
// Explosions, quakes
// ---------------------------------------------------------------------------

export function explode(world, x, y, radius = 190, power = 2600) {
  world.events.push({ type: 'boom', x, y, mag: 1 });
  world.shake = Math.max(world.shake, 16);
  world.stats.booms++;
  spawnParticles(world, x, y, 26, '#ff9a3c', 'spark', 420);
  spawnParticles(world, x, y, 18, '#5a5a5a', 'smoke', 160);
  spawnParticles(world, x, y, 10, '#ffd23c', 'flame', 260);

  // Radial impulse, falling off with distance. In verlet terms an impulse
  // is a shove of the previous position, so the point flies away next step.
  for (const p of world.points) {
    if (p.dead || p.fixed) continue;
    const dx = p.x - x, dy = p.y - y;
    const d = Math.hypot(dx, dy);
    if (d < radius && d > 1) {
      const mass = Math.max(1, 1 / p.invMass);
      const f = power * (1 - d / radius) / mass;
      p.ox -= (dx / d) * f * STEP_DT;
      p.oy -= (dy / d) * f * STEP_DT;
    }
  }
  // Sticks near the blast are shredded outright.
  for (const s of world.sticks) {
    if (s.dead) continue;
    const mx = (s.a.x + s.b.x) / 2, my = (s.a.y + s.b.y) / 2;
    if (Math.hypot(mx - x, my - y) < radius * 0.7) {
      s.dead = true;
      world.stats.breaks++;
    }
  }
  // Nearby barrels do not go off instantly — they are queued a beat later,
  // which is what makes a chain of barrels walk across a build.
  for (const p of world.points) {
    if (p.dead || p.role !== 'tnt') continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < radius * 1.15 && d > 1) {
      p.dead = true;
      world.pendingBooms.push({ x: p.x, y: p.y, r: 170, power: 2200, at: world.time + 0.18 });
      spawnParticles(world, p.x, p.y, 8, '#ff5a3c', 'spark', 200);
    }
  }
}

export function startQuake(world, mag = 7, dur = 2.5) {
  world.quake = { t: 0, dur, mag };
  world.events.push({ type: 'quake', x: WORLD_W / 2, y: GROUND_Y, mag: mag / 10 });
}

// ---------------------------------------------------------------------------
// Forces
// ---------------------------------------------------------------------------

function applyForces(world, dt) {
  const g = GRAVITY * world.gravityScale;
  // Gusts wander on two slow sine waves so flags, smoke and balloons sway.
  world.windGust = Math.sin(world.time * 0.7) * 22 + Math.sin(world.time * 1.9) * 10;
  const windAcc = world.wind + world.windGust;
  const quakeAx = world.quake ? Math.sin(world.quake.t * 26) * world.quake.mag * 55 : 0;

  for (const p of world.points) {
    if (p.dead || p.fixed) continue;
    p.ax = windAcc * 0.35 + quakeAx;
    p.ay = g;

    if (p.role === 'balloon') {
      // Lift fades as the balloon ages (it leaks) and near the ceiling.
      const age = world.time - p.born;
      const leak = Math.max(0.35, 1 - Math.max(0, age - 18) * 0.06);
      const ceiling = Math.max(0, 1 - Math.max(0, 170 - p.y) / 170);
      const liftAcc = 1250 * leak * (0.25 + 0.75 * ceiling);
      p.ay -= liftAcc;
      p.ax += Math.sin(world.time * 2 + p.id) * 14;
      // Lift belongs to the whole assembly, not just the balloon: a balloon
      // tied to a crate has to lift the crate too, so the lift is shared
      // with every point directly tied to this balloon.
      shareWithNeighbours(world, p, (other) => {
        if (other.role !== 'balloon') other.ay -= liftAcc;
      });
    }

    if (p.role === 'rocket' && p.fuel > 0 && world.input.ignite) {
      const thrust = 1500;
      const cx = Math.cos(p.angle), cy = Math.sin(p.angle);
      p.ax += cx * thrust;
      p.ay += cy * thrust;
      p.fuel -= dt;
      // Half the thrust goes to everything the rocket is bolted to, so the
      // mount carries the build instead of tearing straight off.
      shareWithNeighbours(world, p, (other) => {
        other.ax += cx * thrust * 0.5;
        other.ay += cy * thrust * 0.5;
      });
      if (Math.random() < 0.7) {
        world.particles.push({
          x: p.x - cx * 16, y: p.y - cy * 16,
          vx: -cx * 120 + (Math.random() - 0.5) * 60,
          vy: -cy * 120 + (Math.random() - 0.5) * 60,
          life: 0, max: 0.35, size: 3 + Math.random() * 3,
          color: '#ffb03c', grav: 0, kind: 'flame',
        });
      }
    }

    // A wheel only drives while it is actually touching something.
    if (p.role === 'wheel' && world.input.drive !== 0 && p.contact === 1) {
      p.ax += world.input.drive * 900;
    }
  }
}

// Call fn(other) for every live, non-fixed point directly stick-joined to p.
function shareWithNeighbours(world, p, fn) {
  for (const s of world.sticks) {
    if (s.dead) continue;
    const other = s.a === p ? s.b : s.b === p ? s.a : null;
    if (other && !other.fixed) fn(other);
  }
}

// ---------------------------------------------------------------------------
// Integration + constraints
// ---------------------------------------------------------------------------

function integrate(world, dt) {
  const damp = 0.999; // tiny air drag so nothing oscillates forever
  for (const p of world.points) {
    if (p.dead || p.fixed) continue;
    const nx = p.x + (p.x - p.ox) * damp + p.ax * dt * dt;
    const ny = p.y + (p.y - p.oy) * damp + p.ay * dt * dt;
    p.ox = p.x; p.oy = p.y;
    p.x = nx; p.y = ny;
    p.ax = 0; p.ay = 0;
    if (p.role === 'wheel' && p.contact === 1) {
      p.spin += ((p.x - p.ox) / Math.max(10, p.r)) * 0.9;
    }
  }
}

function solveSticks(world) {
  for (const s of world.sticks) {
    if (s.dead) continue;
    const a = s.a, b = s.b;
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 0.0001;
    const diff = (d - s.rest) / d;
    // A rope only pulls — slack rope does nothing and carries no strain.
    if (s.type === 'rope' && diff <= 0) { s.strain = 0; continue; }
    const w = a.invMass + b.invMass;
    if (w === 0) continue;
    const offx = dx * diff * s.stiffness, offy = dy * diff * s.stiffness;
    const wa = a.invMass / w, wb = b.invMass / w;
    if (!a.fixed) { a.x += offx * wa; a.y += offy * wa; }
    if (!b.fixed) { b.x -= offx * wb; b.y -= offy * wb; }
    s.strain = (d - s.rest) / s.rest;
  }
}

function applyFriction(p) {
  // Rolling things keep their speed; crates and joints scrub it off. These
  // are small per-substep factors, applied once per collision pass.
  const mu = p.role === 'wheel' ? 0.008 : p.role === 'ball' ? 0.006
    : p.role === 'crate' ? 0.25 : 0.2;
  const vx = p.x - p.ox;
  p.ox = p.x - vx * (1 - mu);
}

function collideStatics(world) {
  for (const p of world.points) {
    if (p.dead || p.fixed) continue;
    const r = Math.max(2, p.r);
    p.contact = 0;

    // The ground line — except over the ravine gap, where there is nothing.
    const inGap = world.groundGap
      && p.x > world.groundGap.x1 && p.x < world.groundGap.x2;
    if (!inGap && p.y + r > GROUND_Y) {
      // NOTE (v2 fix): measure the impact speed BEFORE clamping the
      // position. The original measured it after the clamp, so vy was
      // always ~0 — the bounce below was dead code, 'thud' events never
      // fired, and a resting wheel lost contact in the gravity-free second
      // substep, so a lone wheel could never drive.
      const vy = p.y - p.oy; // px per substep; *120 (substeps/s) gives px/s
      p.y = GROUND_Y - r;
      if (vy * 120 > 260) {
        world.events.push({ type: 'thud', x: p.x, y: GROUND_Y, mag: Math.min(1, (vy * 120) / 900) });
      }
      p.oy = p.y + vy * -0.25; // small bounce
      p.contact = 1;
      applyFriction(p);
    }

    // A test ball that falls into the ravine comes back at its spawn point.
    if (p.role === 'ball' && world.ballSpawn && p.y > 1000) {
      p.x = world.ballSpawn.x; p.y = world.ballSpawn.y;
      p.ox = p.x; p.oy = p.y;
      addPopup(world, p.x, p.y - 40, 'Ball lost to the ravine!', '#ff9a8a');
    }
    // Pit floor far below the visible world: nothing falls forever.
    if (p.y + r > 1080) {
      p.y = 1080 - r;
      p.oy = p.y;
    }

    // Platforms / ground segments / walls: circle vs line segment.
    for (const s of world.statics) {
      const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
      const len2 = dx * dx + dy * dy || 1;
      let t = ((p.x - s.x1) * dx + (p.y - s.y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const cx = s.x1 + t * dx, cy = s.y1 + t * dy;
      let nx = p.x - cx, ny = p.y - cy;
      const d = Math.hypot(nx, ny);
      const minD = r + s.half;
      if (d < minD && d > 0.001) {
        nx /= d; ny /= d;
        p.x = cx + nx * minD;
        p.y = cy + ny * minD;
        const vx = p.x - p.ox, vy = p.y - p.oy;
        const vn = vx * nx + vy * ny;
        if (vn < 0) {
          p.ox = p.x - (vx - vn * nx * 0.3);
          p.oy = p.y - (vy - vn * ny * 0.3);
        }
        p.contact = 1; p.contactNx = nx; p.contactNy = ny;
        applyFriction(p);
      }
    }

    // Bodies rest and roll on beams: a bridge deck is a floor and a tower
    // roof is a shelf. The push is two-way — the body presses the beam's
    // ends down and the beam shoves the body aside — so a wrecking ball
    // really smashes a tower and a bridge really sags under its load.
    // Plain joints (r < 5) skip this: they ARE the structure and must not
    // fight their own sticks.
    if (p.r >= 5) {
      for (const s of world.sticks) {
        if (s.dead || s.a === p || s.b === p) continue;
        const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
        const len2 = dx * dx + dy * dy || 1;
        let t = ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        const cx = s.a.x + t * dx, cy = s.a.y + t * dy;
        let nx = p.x - cx, ny = p.y - cy;
        const d = Math.hypot(nx, ny);
        const minD = p.r + 5;
        if (d < minD && d > 0.001) {
          nx /= d; ny /= d;
          const overlap = minD - d;
          // Mass-weighted split: the body moves most, and each beam end
          // takes a share sized by how close the hit is to that end.
          const wa = s.a.invMass * (1 - t), wb = s.b.invMass * t;
          const wSum = p.invMass + wa + wb;
          if (wSum > 0) {
            p.x += nx * overlap * (p.invMass / wSum);
            p.y += ny * overlap * (p.invMass / wSum);
            if (!s.a.fixed) {
              const pa = overlap * (wa / wSum);
              s.a.x -= nx * pa; s.a.y -= ny * pa;
            }
            if (!s.b.fixed) {
              const pb = overlap * (wb / wSum);
              s.b.x -= nx * pb; s.b.y -= ny * pb;
            }
          }
          const vx = p.x - p.ox, vy = p.y - p.oy;
          const vn = vx * nx + vy * ny;
          if (vn < 0) {
            p.ox = p.x - (vx - vn * nx * 0.3);
            p.oy = p.y - (vy - vn * ny * 0.3);
          }
          p.contact = 1; p.contactNx = nx; p.contactNy = ny;
          applyFriction(p);
        }
      }
    }

    // Side walls and ceiling.
    if (p.x - r < 4) { p.x = 4 + r; p.contact = 2; }
    if (p.x + r > WORLD_W - 4) { p.x = WORLD_W - 4 - r; p.contact = 2; }
    if (p.y - r < 4) { p.y = 4 + r; }
  }
}

function collideCircles(world) {
  const pts = world.points;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    if (a.dead || a.r <= 0) continue;
    for (let j = i + 1; j < pts.length; j++) {
      const b = pts[j];
      if (b.dead || b.r <= 0) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const minD = a.r + b.r;
      const d2 = dx * dx + dy * dy;
      if (d2 < minD * minD && d2 > 0.01) {
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        const overlap = (minD - d) / 2;
        const w = a.invMass + b.invMass || 1;
        const wa = a.invMass / w, wb = b.invMass / w;
        if (!a.fixed) { a.x -= nx * overlap * wa * 2; a.y -= ny * overlap * wa * 2; }
        if (!b.fixed) { b.x += nx * overlap * wb * 2; b.y += ny * overlap * wb * 2; }
      }
    }
  }
}

function breakSticks(world) {
  for (const s of world.sticks) {
    if (s.dead) continue;
    const strain = Math.abs(s.strain);
    world.stats.peakStrain = Math.max(world.stats.peakStrain, strain);
    const limit = s.strain >= 0 ? s.breakTension : s.breakSquash;
    if (strain > limit) {
      s.dead = true;
      world.stats.breaks++;
      const mx = (s.a.x + s.b.x) / 2, my = (s.a.y + s.b.y) / 2;
      world.events.push({ type: 'snap', x: mx, y: my, mag: Math.min(1, 0.4 + strain) });
      const col = s.material === 'steel' ? '#9fb2cc'
        : s.material === 'glass' ? '#bfe8ff' : '#d8b98a';
      spawnParticles(world, mx, my, s.material === 'glass' ? 14 : 7, col, 'splinter', 150);
      if (s.material === 'glass') {
        spawnParticles(world, mx, my, 8, '#dff4ff', 'spark', 120);
      }
    }
  }
}

function updateParticles(world, dt) {
  for (const pt of world.particles) {
    pt.life += dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += pt.grav * dt;
    pt.vx *= 0.99;
  }
  world.particles = world.particles.filter((pt) => pt.life < pt.max && pt.y < WORLD_H + 40);
  for (const pp of world.popups) pp.life += dt;
  world.popups = world.popups.filter((pp) => pp.life < 1.6);
  world.shake = Math.max(0, world.shake - dt * 26);
}

// ---------------------------------------------------------------------------
// Stepping
// ---------------------------------------------------------------------------

export function stepWorld(world, dt = STEP_DT) {
  world.time += dt;
  world.stepCount++;
  if (world.quake) {
    world.quake.t += dt;
    if (world.quake.t >= world.quake.dur) world.quake = null;
  }
  // Fire any chained explosions whose time has come.
  for (const b of world.pendingBooms) {
    if (world.time >= b.at) explode(world, b.x, b.y, b.r, b.power);
  }
  world.pendingBooms = world.pendingBooms.filter((b) => world.time < b.at);

  applyForces(world, dt);
  // Mouse grab: drag the grabbed point toward the cursor like a bungee.
  if (world.grab && !world.grab.point.dead) {
    const p = world.grab.point;
    p.x += (world.grab.tx - p.x) * 0.35;
    p.y += (world.grab.ty - p.y) * 0.35;
  }
  const sdt = dt / SUBSTEPS;
  for (let i = 0; i < SUBSTEPS; i++) {
    integrate(world, sdt);
    for (let k = 0; k < SOLVER_PASSES; k++) solveSticks(world);
    collideStatics(world);
    collideCircles(world);
  }
  breakSticks(world);
  updateParticles(world, dt);
}

export function fastForward(world, steps) {
  const wasRunning = world.running;
  world.running = true;
  for (let i = 0; i < steps; i++) stepWorld(world, STEP_DT);
  world.running = wasRunning;
}

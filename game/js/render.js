(function () {
  'use strict';

  // TumbleRender: every pixel of the game world. Warm dusk sky, dirt ground
  // with a real ravine pit, material-drawn sticks with red strain glow, and
  // a distinct drawing for each of the 12 part kinds. Defensive throughout:
  // dead points, broken sticks and missing bodies are skipped, never drawn.
  var VIEW_DEFAULT = { scale: 0.8, ox: 0, oy: 40 };

  var wheelSpin = new WeakMap();

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function screenToWorld(view, sx, sy) {
    var v = view || VIEW_DEFAULT;
    return { x: (sx - v.ox) / v.scale, y: (sy - v.oy) / v.scale };
  }

  function worldToScreen(view, wx, wy) {
    var v = view || VIEW_DEFAULT;
    return { x: wx * v.scale + v.ox, y: wy * v.scale + v.oy };
  }

  function pointById(world, id) {
    if (!world || !world.points) { return null; }
    // Sticks store their endpoints as point objects (the engine's
    // addStick keeps the references); older saves may store numeric ids.
    if (id && typeof id === 'object') { return id; }
    for (var i = 0; i < world.points.length; i++) {
      if (world.points[i].id === id) { return world.points[i]; }
    }
    return null;
  }

  function bodyAngle(world, body) {
    if (!body) { return 0; }
    try {
      if (world && typeof world.bodyAngle === 'function') {
        return world.bodyAngle(body) || 0;
      }
    } catch (e) { /* fall through */ }
    if (body.points && body.points.length >= 2) {
      var a = body.points[0];
      var b = body.points[1];
      if (a && b) { return Math.atan2(b.y - a.y, b.x - a.x); }
    }
    return 0;
  }

  function bodyCenter(world, body) {
    if (!body) { return { x: 0, y: 0 }; }
    try {
      if (world && typeof world.bodyCenter === 'function') {
        var c = world.bodyCenter(body);
        if (c) { return c; }
      }
    } catch (e) { /* fall through */ }
    if (typeof body.cx === 'number' && typeof body.cy === 'number') {
      return { x: body.cx, y: body.cy };
    }
    var sx = 0, sy = 0, n = 0;
    if (body.points) {
      for (var i = 0; i < body.points.length; i++) {
        var p = body.points[i];
        if (p && !p.dead) { sx += p.x; sy += p.y; n++; }
      }
    }
    return n ? { x: sx / n, y: sy / n } : { x: 0, y: 0 };
  }

  function drawSky(ctx, view, world) {
    var w = 1600, h = 900;
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#2e4a7a');
    g.addColorStop(0.45, '#7a9cc6');
    g.addColorStop(0.75, '#e8c9a0');
    g.addColorStop(1, '#f4ddb0');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Low sun, upper right.
    var sg = ctx.createRadialGradient(1330, 150, 8, 1330, 150, 150);
    sg.addColorStop(0, 'rgba(255, 236, 170, 0.95)');
    sg.addColorStop(0.35, 'rgba(255, 214, 130, 0.55)');
    sg.addColorStop(1, 'rgba(255, 214, 130, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(1330, 150, 150, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.arc(1330, 150, 46, 0, Math.PI * 2);
    ctx.fill();

    // Soft clouds drifting slowly with world time.
    var t = (world && world.time) || 0;
    ctx.fillStyle = 'rgba(255, 250, 240, 0.75)';
    var clouds = [
      { x: 220, y: 110, s: 1.0 },
      { x: 640, y: 70, s: 0.7 },
      { x: 1050, y: 190, s: 0.85 },
      { x: 1480, y: 90, s: 0.6 }
    ];
    for (var i = 0; i < clouds.length; i++) {
      var c = clouds[i];
      var cx = ((c.x + t * 6) % 1750) - 80;
      drawCloud(ctx, cx, c.y, c.s);
    }

    // Distant hills silhouette.
    ctx.fillStyle = '#5d7396';
    ctx.beginPath();
    ctx.moveTo(0, 760);
    ctx.quadraticCurveTo(260, 620, 520, 720);
    ctx.quadraticCurveTo(760, 800, 980, 700);
    ctx.quadraticCurveTo(1240, 600, 1600, 730);
    ctx.lineTo(1600, 900);
    ctx.lineTo(0, 900);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4a5f83';
    ctx.beginPath();
    ctx.moveTo(0, 760);
    ctx.quadraticCurveTo(400, 680, 820, 745);
    ctx.quadraticCurveTo(1200, 800, 1600, 740);
    ctx.lineTo(1600, 900);
    ctx.lineTo(0, 900);
    ctx.closePath();
    ctx.fill();
  }

  function drawCloud(ctx, x, y, s) {
    ctx.beginPath();
    ctx.arc(x, y, 26 * s, 0, Math.PI * 2);
    ctx.arc(x + 28 * s, y - 8 * s, 22 * s, 0, Math.PI * 2);
    ctx.arc(x + 56 * s, y, 24 * s, 0, Math.PI * 2);
    ctx.arc(x + 28 * s, y + 8 * s, 22 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawGrid(ctx) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var x = 0; x <= 1600; x += 40) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 900);
    }
    for (var y = 0; y <= 900; y += 40) {
      ctx.moveTo(0, y);
      ctx.lineTo(1600, y);
    }
    ctx.stroke();
  }

  function drawGround(ctx, world) {
    var ground = (world && world.ground) || [];
    var groundY = (world && world.groundY) || 760;
    // Ravine pit: dark interior walls dropping below the gap, so the hole
    // reads as a real pit rather than a flat missing strip.
    ctx.fillStyle = '#241a12';
    ctx.fillRect(620, groundY, 360, 140);
    ctx.fillStyle = '#31241a';
    ctx.beginPath();
    ctx.moveTo(620, groundY);
    ctx.lineTo(660, groundY);
    ctx.lineTo(648, 900);
    ctx.lineTo(620, 900);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(980, groundY);
    ctx.lineTo(940, groundY);
    ctx.lineTo(952, 900);
    ctx.lineTo(980, 900);
    ctx.closePath();
    ctx.fill();
    // Faint glow at the pit bottom: lava-hot hazard light.
    var pg = ctx.createLinearGradient(0, groundY, 0, 900);
    pg.addColorStop(0, 'rgba(255, 90, 30, 0)');
    pg.addColorStop(1, 'rgba(255, 90, 30, 0.35)');
    ctx.fillStyle = pg;
    ctx.fillRect(620, groundY, 360, 140);

    for (var i = 0; i < ground.length; i++) {
      var seg = ground[i];
      if (!seg) { continue; }
      var x0 = seg.x0, x1 = seg.x1, y = seg.y;
      // A ground segment spanning the gap is a test-track plank.
      if (x0 <= 620 && x1 >= 980) {
        ctx.fillStyle = '#a97e4f';
        ctx.fillRect(x0, y - 10, x1 - x0, 10);
        ctx.fillStyle = '#c49a68';
        ctx.fillRect(x0, y - 10, x1 - x0, 3);
        ctx.strokeStyle = 'rgba(60, 35, 15, 0.5)';
        ctx.lineWidth = 1;
        for (var px = x0 + 30; px < x1; px += 60) {
          ctx.beginPath();
          ctx.moveTo(px, y - 10);
          ctx.lineTo(px, y);
          ctx.stroke();
        }
        continue;
      }
      // Dirt block with grass top.
      ctx.fillStyle = '#7a5230';
      ctx.fillRect(x0, y, x1 - x0, 140);
      ctx.fillStyle = '#5d3d22';
      for (var dx = x0 + 18; dx < x1; dx += 46) {
        ctx.beginPath();
        ctx.arc(dx, y + 52, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(dx + 22, y + 96, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#69a84f';
      ctx.fillRect(x0, y - 8, x1 - x0, 10);
      ctx.fillStyle = '#8bc06a';
      ctx.fillRect(x0, y - 8, x1 - x0, 4);
      // Grass tufts.
      ctx.strokeStyle = '#4e7d3a';
      ctx.lineWidth = 2;
      for (var gx = x0 + 12; gx < x1; gx += 34) {
        ctx.beginPath();
        ctx.moveTo(gx, y - 8);
        ctx.lineTo(gx - 3, y - 18);
        ctx.moveTo(gx + 4, y - 8);
        ctx.lineTo(gx + 5, y - 17);
        ctx.stroke();
      }
    }
  }

  function drawTargetZone(ctx, zone) {
    if (!zone) { return; }
    var x0 = zone.x0, y0 = zone.y0, x1 = zone.x1, y1 = zone.y1;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 176, 32, 0.14)';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = '#ffb020';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffb020';
    ctx.font = 'bold 22px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(zone.label || 'TARGET', (x0 + x1) / 2, y0 - 10);
    ctx.restore();
  }

  function drawStick(ctx, world, stick) {
    if (!stick || stick.broken) { return; }
    var a = pointById(world, stick.a);
    var b = pointById(world, stick.b);
    if (!a || !b || a.dead || b.dead) { return; }
    var kind = stick.kind || 'beam';
    var mat = stick.material || 'wood';
    var strain = stick.strain || 0;
    var brk = stick.breakStrain || 1;
    var ratio = brk > 0 ? strain / brk : 0;

    if (kind === 'rope') {
      drawRope(ctx, a, b);
    } else if (kind === 'spring') {
      drawSpring(ctx, a, b);
    } else if (mat === 'glass') {
      ctx.strokeStyle = 'rgba(200, 230, 255, 0.75)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y - 2);
      ctx.lineTo(b.x, b.y - 2);
      ctx.stroke();
    } else if (mat === 'steel') {
      ctx.strokeStyle = '#8fa3b8';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = '#c7d5e4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y - 2);
      ctx.lineTo(b.x, b.y - 2);
      ctx.stroke();
      ctx.fillStyle = '#5d6f83';
      ctx.beginPath();
      ctx.arc(a.x, a.y, 3.5, 0, Math.PI * 2);
      ctx.arc(b.x, b.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Wood beam with a grain line.
      ctx.strokeStyle = '#9c6b3c';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = '#7a4e26';
      ctx.lineWidth = 1.5;
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      var dx = b.x - a.x, dy = b.y - a.y;
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var nx = -dy / len * 1.5, ny = dx / len * 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x + nx, a.y + ny);
      ctx.lineTo(b.x + nx, b.y + ny);
      ctx.stroke();
      ctx.fillStyle = '#5d3a1a';
      ctx.beginPath();
      ctx.arc(a.x, a.y, 2.5, 0, Math.PI * 2);
      ctx.arc(b.x, b.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Strain glow: red overlay that grows as the stick nears breaking.
    if (ratio > 0.45) {
      var alpha = clamp((ratio - 0.45) / 0.55, 0, 1);
      ctx.save();
      ctx.globalAlpha = 0.25 + 0.65 * alpha;
      ctx.strokeStyle = '#ff2a1a';
      ctx.lineWidth = 3 + 6 * alpha;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawRope(ctx, a, b) {
    // Slight sag: wavy tan line.
    var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    var sag = Math.min(14, len * 0.08) + 3;
    var cx = mx - (dy / len) * sag * 0.4;
    var cy = my + Math.abs(dx) / len * sag;
    ctx.strokeStyle = '#c8a06a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cx, cy, b.x, b.y);
    ctx.stroke();
  }

  function drawSpring(ctx, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    var ux = dx / len, uy = dy / len;
    var nx = -uy, ny = ux;
    var coils = 7;
    ctx.strokeStyle = '#b8c4d0';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    for (var i = 1; i < coils; i++) {
      var t = i / coils;
      var off = (i % 2 === 0 ? -1 : 1) * 7;
      ctx.lineTo(a.x + dx * t + nx * off, a.y + dy * t + ny * off);
    }
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  function drawBody(ctx, world, body) {
    if (!body || !body.points) { return; }
    var alive = body.points.some(function (p) { return p && !p.dead; });
    if (!alive) { return; }
    var c = bodyCenter(world, body);
    var ang = bodyAngle(world, body);
    var w = body.w || 60, h = body.h || 60, r = body.r || 0;
    var kind = body.kind || '';

    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(ang);

    if (kind === 'wheel') {
      drawWheel(ctx, world, body, r || w / 2 || 22);
    } else if (kind === 'balloon') {
      drawBalloon(ctx, world, body, w, h);
    } else if (kind === 'rocket') {
      drawRocket(ctx, world, body, w, h);
    } else if (kind === 'tnt') {
      drawTnt(ctx, world, body, w, h);
    } else if (kind === 'ball') {
      drawBall(ctx, r || w / 2 || 18);
    } else if (kind === 'crate') {
      drawCrate(ctx, w, h);
    } else if (kind === 'glass') {
      drawGlassPane(ctx, w, h);
    } else if (kind === 'domino') {
      drawDomino(ctx, w, h);
    } else {
      drawWoodBlock(ctx, w, h);
    }
    ctx.restore();
  }

  function drawWheel(ctx, world, body, radius) {
    var c = bodyCenter(world, body);
    var spin = wheelSpin.get(body) || 0;
    var lastX = body._lastCx;
    if (typeof lastX === 'number' && radius > 0) {
      spin += (c.x - lastX) / radius;
      wheelSpin.set(body, spin);
    }
    body._lastCx = c.x;
    ctx.rotate(spin);
    ctx.fillStyle = '#23262b';
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3a3f46';
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9aa4b0';
    ctx.lineWidth = 3;
    for (var i = 0; i < 5; i++) {
      var a = (i / 5) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * radius * 0.58, Math.sin(a) * radius * 0.58);
      ctx.stroke();
    }
    ctx.fillStyle = '#d7dde4';
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawBalloon(ctx, world, body, w, h) {
    // Fixed envelope proportions: the body is a single lift point, so the
    // drawing size comes from the design, not the point radius.
    var bw = 52, bh = 64;
    // String down to the anchor point, then a little basket.
    ctx.strokeStyle = '#5b4632';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, bh * 0.32);
    ctx.lineTo(0, bh * 0.62);
    ctx.stroke();
    ctx.fillStyle = '#8a6a45';
    ctx.fillRect(-11, bh * 0.62, 22, 16);
    ctx.strokeStyle = '#5b4632';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-11, bh * 0.62, 22, 16);
    // Bright envelope.
    var g = ctx.createLinearGradient(-bw / 2, -bh / 2, bw / 2, bh / 2);
    g.addColorStop(0, '#ff7a7a');
    g.addColorStop(0.6, '#e83e3e');
    g.addColorStop(1, '#b81f1f');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, -bh * 0.08, bw / 2, bh * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.beginPath();
    ctx.ellipse(-bw * 0.18, -bh * 0.22, bw * 0.1, bh * 0.14, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#8f1d1d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -bh * 0.5);
    ctx.lineTo(0, bh * 0.32);
    ctx.stroke();
  }

  function drawRocket(ctx, world, body, w, h) {
    // Fixed rocket proportions: the body is a single thrust point.
    var rw = 30, rh = 64;
    var thrusting = false;
    if (body.points) {
      for (var i = 0; i < body.points.length; i++) {
        var p = body.points[i];
        if (p && (p.thrust > 0 || p.lift > 0)) { thrusting = true; }
      }
    }
    if (body.data && (body.data.thrusting || body.data.thrust > 0)) { thrusting = true; }
    // Flame when thrusting.
    if (thrusting) {
      var t = (world && world.time) || 0;
      var flick = 26 + Math.sin(t * 40) * 8 + Math.random() * 8;
      var fg = ctx.createLinearGradient(0, rh / 2, 0, rh / 2 + flick);
      fg.addColorStop(0, 'rgba(255, 220, 90, 0.95)');
      fg.addColorStop(0.5, 'rgba(255, 120, 30, 0.85)');
      fg.addColorStop(1, 'rgba(255, 60, 10, 0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(-rw * 0.32, rh / 2);
      ctx.lineTo(0, rh / 2 + flick);
      ctx.lineTo(rw * 0.32, rh / 2);
      ctx.closePath();
      ctx.fill();
    }
    // White body, red nose cone, fins.
    ctx.fillStyle = '#e8e8ea';
    ctx.beginPath();
    ctx.moveTo(-rw / 2, -rh * 0.1);
    ctx.lineTo(-rw / 2, rh / 2);
    ctx.lineTo(rw / 2, rh / 2);
    ctx.lineTo(rw / 2, -rh * 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#d9382b';
    ctx.beginPath();
    ctx.moveTo(-rw / 2, -rh * 0.1);
    ctx.quadraticCurveTo(0, -rh / 2 - 8, rw / 2, -rh * 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#d9382b';
    ctx.beginPath();
    ctx.moveTo(-rw / 2, rh * 0.28);
    ctx.lineTo(-rw / 2 - 10, rh / 2);
    ctx.lineTo(-rw / 2, rh / 2);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(rw / 2, rh * 0.28);
    ctx.lineTo(rw / 2 + 10, rh / 2);
    ctx.lineTo(rw / 2, rh / 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#7fb3d9';
    ctx.beginPath();
    ctx.arc(0, 0, rw * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#9aa0a8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-rw / 2, -rh * 0.1, rw, rh * 0.6);
  }

  function drawTnt(ctx, world, body, w, h) {
    var tw = 40, th = 48;
    var t = (world && world.time) || 0;
    ctx.fillStyle = '#c0271f';
    ctx.beginPath();
    ctx.arc(0, -th / 2 + 6, tw / 2, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(-tw / 2, -th / 2 + 6, tw, th - 12);
    ctx.beginPath();
    ctx.arc(0, th / 2 - 6, tw / 2, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = '#8f1a14';
    ctx.fillRect(-tw / 2, -6, tw, 12);
    ctx.fillStyle = '#f5e9d0';
    ctx.font = 'bold 15px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TNT', 0, 1);
    // Sparking fuse.
    ctx.strokeStyle = '#3a2a18';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, -th / 2 - 2);
    ctx.quadraticCurveTo(10, -th / 2 - 12, 16, -th / 2 - 8);
    ctx.stroke();
    var sx = 16 + Math.sin(t * 23) * 2;
    var sy = -th / 2 - 8 + Math.cos(t * 29) * 2;
    ctx.fillStyle = '#ffd23e';
    ctx.beginPath();
    ctx.arc(sx, sy, 3.5 + Math.sin(t * 31) * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 120, 30, 0.8)';
    ctx.beginPath();
    ctx.arc(sx, sy, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawBall(ctx, radius) {
    var g = ctx.createRadialGradient(-radius * 0.35, -radius * 0.35, radius * 0.1, 0, 0, radius);
    g.addColorStop(0, '#ffb35c');
    g.addColorStop(0.6, '#f07f1a');
    g.addColorStop(1, '#c85a08');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.beginPath();
    ctx.arc(-radius * 0.35, -radius * 0.4, radius * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(120, 50, 0, 0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawCrate(ctx, w, h) {
    ctx.fillStyle = '#c49a5e';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = '#8a6a35';
    ctx.lineWidth = 3;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2);
    ctx.lineTo(w / 2, h / 2);
    ctx.moveTo(w / 2, -h / 2);
    ctx.lineTo(-w / 2, h / 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(138, 106, 53, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 6);
    ctx.lineTo(w / 2, -h / 6);
    ctx.moveTo(-w / 2, h / 6);
    ctx.lineTo(w / 2, h / 6);
    ctx.stroke();
  }

  function drawGlassPane(ctx, w, h) {
    ctx.fillStyle = 'rgba(190, 225, 250, 0.45)';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = 'rgba(240, 250, 255, 0.95)';
    ctx.lineWidth = 2;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 8, h / 2 - 6);
    ctx.lineTo(-w / 6, -h / 2 + 6);
    ctx.stroke();
  }

  function drawDomino(ctx, w, h) {
    var dw = w || 26, dh = h || 64;
    ctx.fillStyle = '#f3ead2';
    ctx.beginPath();
    ctx.roundRect(-dw / 2, -dh / 2, dw, dh, 5);
    ctx.fill();
    ctx.strokeStyle = '#8a7a55';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-dw / 2 + 3, 0);
    ctx.lineTo(dw / 2 - 3, 0);
    ctx.stroke();
    ctx.fillStyle = '#2b2b2b';
    var dots = [[-6, -16], [6, -16], [0, -8], [-6, 10], [6, 10], [0, 18]];
    for (var i = 0; i < dots.length; i++) {
      ctx.beginPath();
      ctx.arc(dots[i][0] * (dw / 26), dots[i][1] * (dh / 64), 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawWoodBlock(ctx, w, h) {
    ctx.fillStyle = '#a9743f';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = '#6e451f';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    // Plank seams.
    ctx.strokeStyle = 'rgba(110, 69, 31, 0.7)';
    ctx.lineWidth = 1.5;
    var thirds = h / 3;
    ctx.beginPath();
    ctx.moveTo(-w / 2, -h / 2 + thirds);
    ctx.lineTo(w / 2, -h / 2 + thirds);
    ctx.moveTo(-w / 2, -h / 2 + thirds * 2);
    ctx.lineTo(w / 2, -h / 2 + thirds * 2);
    ctx.stroke();
    // Nails.
    ctx.fillStyle = '#4a3018';
    var nx = w / 2 - 8, ny = h / 2 - 8;
    var nails = [[-nx, -ny], [nx, -ny], [-nx, ny], [nx, ny]];
    for (var i = 0; i < nails.length; i++) {
      ctx.beginPath();
      ctx.arc(nails[i][0], nails[i][1], 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawJoints(ctx, world) {
    if (!world || !world.points) { return; }
    ctx.fillStyle = '#2a2118';
    for (var i = 0; i < world.points.length; i++) {
      var p = world.points[i];
      if (!p || p.dead) { continue; }
      if (p.kind !== 'joint') { continue; }
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.beginPath();
      ctx.arc(p.x - 1.5, p.y - 1.5, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2a2118';
    }
  }

  function drawParticles(ctx, world) {
    if (!world || !world.particles) { return; }
    for (var i = 0; i < world.particles.length; i++) {
      var pt = world.particles[i];
      if (!pt || pt.life <= 0) { continue; }
      var frac = clamp(pt.life / (pt.maxLife || 1), 0, 1);
      var kind = pt.kind || 'dust';
      if (kind === 'fire') {
        ctx.fillStyle = 'rgba(255, ' + Math.floor(120 + 100 * frac) + ', 30, ' + frac + ')';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (pt.size || 6) * frac + 1, 0, Math.PI * 2);
        ctx.fill();
      } else if (kind === 'smoke') {
        ctx.fillStyle = 'rgba(120, 120, 120, ' + (frac * 0.45) + ')';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (pt.size || 8) * (1.6 - frac * 0.6), 0, Math.PI * 2);
        ctx.fill();
      } else if (kind === 'splinter') {
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.vx * 0.01 + pt.vy * 0.01);
        ctx.strokeStyle = 'rgba(140, 95, 50, ' + frac + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-(pt.size || 5), 0);
        ctx.lineTo(pt.size || 5, 0);
        ctx.stroke();
        ctx.restore();
      } else {
        // Dust.
        ctx.fillStyle = 'rgba(200, 180, 150, ' + (frac * 0.6) + ')';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, (pt.size || 4) * frac + 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawWind(ctx, world) {
    var wind = (world && world.wind) || 0;
    if (Math.abs(wind) <= 30) { return; }
    var count = Math.floor(Math.abs(wind) / 12);
    var dir = wind > 0 ? 1 : -1;
    var t = (world && world.time) || 0;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (var i = 0; i < count; i++) {
      var seed = i * 197.3;
      var x = ((seed + t * wind * 0.6) % 1700 + 1700) % 1700 - 50;
      var y = 60 + ((seed * 1.7) % 620);
      var len = 30 + (seed % 40);
      ctx.moveTo(x, y);
      ctx.lineTo(x + len * dir, y);
    }
    ctx.stroke();
  }

  function drawGhost(ctx, ghost) {
    if (!ghost) { return; }
    var len = Math.hypot(ghost.x1 - ghost.x0, ghost.y1 - ghost.y0);
    ctx.save();
    ctx.strokeStyle = ghost.valid === false ? '#ff5040' : '#ffe27a';
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 7]);
    ctx.beginPath();
    ctx.moveTo(ghost.x0, ghost.y0);
    ctx.lineTo(ghost.x1, ghost.y1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = ghost.valid === false ? '#ff5040' : '#ffe27a';
    ctx.beginPath();
    ctx.arc(ghost.x0, ghost.y0, 5, 0, Math.PI * 2);
    ctx.arc(ghost.x1, ghost.y1, 5, 0, Math.PI * 2);
    ctx.fill();
    var label = Math.round(len) + ' px';
    if (typeof ghost.cost === 'number') { label += '  -  ' + ghost.cost + ' scrap'; }
    ctx.font = 'bold 16px system-ui, -apple-system, "Segoe UI", sans-serif';
    var tw = ctx.measureText(label).width;
    var lx = (ghost.x0 + ghost.x1) / 2;
    var ly = (ghost.y0 + ghost.y1) / 2 - 16;
    ctx.fillStyle = 'rgba(20, 16, 10, 0.75)';
    ctx.fillRect(lx - tw / 2 - 8, ly - 18, tw + 16, 24);
    ctx.fillStyle = '#ffe27a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx, ly - 5);
    ctx.restore();
  }

  function drawLabels(ctx, opts) {
    if (!opts) { return; }
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    var y = 34;
    if (opts.challengeName) {
      ctx.font = 'bold 24px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillStyle = 'rgba(20, 16, 10, 0.55)';
      ctx.fillRect(16, 10, ctx.measureText(opts.challengeName).width + 24, 34);
      ctx.fillStyle = '#ffe9b0';
      ctx.fillText(opts.challengeName, 28, y);
      y += 34;
    }
    if (opts.challengeResult) {
      var res = opts.challengeResult;
      var stars = '';
      var earned = res.stars || 0;
      for (var i = 0; i < 3; i++) { stars += (i < earned ? '★' : '☆'); }
      ctx.font = 'bold 22px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillStyle = '#ffd23e';
      ctx.fillText(stars, 28, y);
      y += 28;
      if (res.detail) {
        ctx.font = '15px system-ui, -apple-system, "Segoe UI", sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(res.detail, 28, y);
        y += 26;
      }
    }
    if (typeof opts.scrap === 'number') {
      ctx.font = 'bold 18px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillStyle = '#bfe3a0';
      ctx.fillText('Scrap: ' + opts.scrap, 28, y);
    }
    ctx.restore();
  }

  function draw(ctx, world, view, opts) {
    if (!ctx || !world) { return; }
    var v = view || VIEW_DEFAULT;
    var o = opts || {};
    ctx.save();
    ctx.clearRect(0, 0, 1280, 800);
    // World transform: scale + offset, plus screen shake.
    var shx = 0, shy = 0;
    if (world.shake) { shx = world.shake.x || 0; shy = world.shake.y || 0; }
    if (o.shake) { shx += o.shake.x || 0; shy += o.shake.y || 0; }
    ctx.translate(v.ox + shx, v.oy + shy);
    ctx.scale(v.scale, v.scale);

    drawSky(ctx, v, world);
    drawGrid(ctx);
    drawGround(ctx, world);
    if (o.targetZone) { drawTargetZone(ctx, o.targetZone); }

    if (world.sticks) {
      for (var i = 0; i < world.sticks.length; i++) {
        drawStick(ctx, world, world.sticks[i]);
      }
    }
    if (world.bodies) {
      for (var j = 0; j < world.bodies.length; j++) {
        drawBody(ctx, world, world.bodies[j]);
      }
    }
    drawJoints(ctx, world);
    drawParticles(ctx, world);
    drawWind(ctx, world);
    if (o.ghost) { drawGhost(ctx, o.ghost); }
    if (o.hoverPoint) {
      ctx.strokeStyle = 'rgba(255, 226, 122, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(o.hoverPoint.x, o.hoverPoint.y, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    drawLabels(ctx, o);
    ctx.restore();
  }

  window.TumbleRender = {
    screenToWorld: screenToWorld,
    worldToScreen: worldToScreen,
    draw: draw
  };
})();
